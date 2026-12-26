// 电子面单 (fulfillmentlogisticsark): the e-waybill application page /app-order/waybill/apply — the account's e-waybill state, the carriers it has applied to,
// and the carriers the platform offers. Pure — no browser, no network. Read only: applying, authorising a carrier, creating templates and printing are not built
// and are not in the read guard's registry.
//
// Requests as captured 2026-09-29 (page app-order/waybill/apply, X-S-Common x3 fulfillmentlogisticsark):
//   POST v1/electronic_bill/switchgray {}                                 → {new_ebill, new_ebill_template, new_ebill_for_over_sea, cainiao_forbidden_*, …}
//   POST v1/electronic_bill/account/info                                  → {need_subscribe, need_template}          (no request body at all)
//   GET  v1/electronic_bill/query_applied_partner_list?channel=partner_subscribe_applied_list   → {cp_list}
//   GET  v1/electronic_bill/delivery_company                              → {cp_info_list}   (20 carriers on the checked account)
//
// THE HEADER. When the shop is on the new e-waybill (switchgray.new_ebill), the page sends `bill-type: xhs` with these requests (its code keeps the switch in
// localStorage and adds the header from it). It matters: WITHOUT it delivery_company answered "ok" with an EMPTY list (0 carriers) where the page's own answer
// had 20 — a silent wrong answer, found by asking both ways. Every other request answered the same either way on the checked account (query_applied_partner_list,
// account/info, switchgray, and the order endpoints order/page, order_stats, order/count, merge/page, pickup/order/list), so the order commands do not send it.
//
// What is known and what is not. The account has NOT enabled e-waybills (need_subscribe and need_template are both true, no carrier applied): the row shape of
// cp_list (an applied carrier) is unknown, so its rows are counted, never shaped — --raw returns them, marked sensitive (they may hold the shop's carrier
// account numbers and sender address). The carrier list is a platform dictionary: its rows are shaped, `waybill_type` and `biz_type` are kept as sent (their
// meaning is not established), the carrier's hotline and icon are not returned.

import { XhsError } from '../errors.mjs';

export const WAYBILL_APP = 'fulfillmentlogisticsark';
export const APPLIED_CHANNEL = 'partner_subscribe_applied_list';
export const WAYBILL_PATHS = Object.freeze({
    gray: 'edith:/v1/electronic_bill/switchgray',
    account: 'edith:/v1/electronic_bill/account/info',
    applied: 'edith:/v1/electronic_bill/query_applied_partner_list',
    companies: 'edith:/v1/electronic_bill/delivery_company',
});
export const appliedPath = () => `${WAYBILL_PATHS.applied}?channel=${APPLIED_CHANNEL}`;

const changed = (message) => new XhsError('SCHEMA_MISMATCH', message, { hint: 'The response shape may have changed — capture the page and compare. Nothing was returned.' });
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** The header the page adds to the e-waybill requests of a shop on the new e-waybill. */
export const BILL_TYPE_HEADER = Object.freeze(['bill-type', 'xhs']);

const GRAY_FLAGS = Object.freeze({
    new_ebill: 'newEbill', new_ebill_template: 'newEbillTemplate', new_ebill_for_over_sea: 'newEbillForOverSea', new_ebill_enable_batch_print: 'newEbillEnableBatchPrint',
    cainiao_forbidden_subscribe: 'cainiaoForbiddenSubscribe', cainiao_forbidden_apply: 'cainiaoForbiddenApply',
});
/** The switches of the e-waybill service. `new_ebill` decides the header and must be a boolean; the others are reported when present (a boolean each). */
export function billSwitch(data) {
    if (!isObject(data) || typeof data.new_ebill !== 'boolean') throw changed('the e-waybill switch answer has no boolean new_ebill; without it the request headers of the e-waybill page cannot be decided');
    const out = {};
    for (const [k, name] of Object.entries(GRAY_FLAGS)) {
        if (data[k] === undefined) continue;
        if (typeof data[k] !== 'boolean') throw changed(`the e-waybill switch answer has a non-boolean ${k}`);
        out[name] = data[k];
    }
    if (typeof data.new_ebill_batch_print_size === 'number' && Number.isFinite(data.new_ebill_batch_print_size)) out.newEbillBatchPrintSize = data.new_ebill_batch_print_size;
    return out;
}
/** The extra headers of the e-waybill requests: the page's own rule, `bill-type: xhs` when the shop is on the new e-waybill. */
export const billHeaders = (gray) => (gray.newEbill ? [[...BILL_TYPE_HEADER]] : []);

/** {need_subscribe, need_template}: whether the account still has to subscribe to the e-waybill service and to create a template. Both must be booleans. */
export function accountInfo(data) {
    if (!isObject(data)) throw changed('the e-waybill account answered without a data object');
    for (const k of ['need_subscribe', 'need_template']) {
        if (typeof data[k] !== 'boolean') throw changed(`the e-waybill account answer has no boolean ${k}; a missing flag is not "false"`);
    }
    return { needSubscribe: data.need_subscribe, needTemplate: data.need_template };
}

/** The carriers the account applied to: the list is required (a missing list is not "none applied"); its rows are counted, not shaped. */
export function appliedPartners(data) {
    if (!isObject(data) || !Array.isArray(data.cp_list)) throw changed('the applied-carrier answer has no cp_list; a missing list is not "no carrier applied"');
    return { total: data.cp_list.length, rows: data.cp_list };
}

const COMPANY_FIELDS = ['cp_code', 'cp_name', 'brand_code', 'brand_name', 'waybill_type', 'biz_type', 'need_verify', 'multi_brand_cp', 'website'];
/** The carrier dictionary: every entry names itself (cp_code, cp_name); shaped to the fields above. */
export function deliveryCompanies(data) {
    if (!isObject(data) || !Array.isArray(data.cp_info_list)) throw changed('the delivery-company answer has no cp_info_list; a missing list is not "no carriers"');
    return data.cp_info_list.map((c, i) => {
        if (!isObject(c) || typeof c.cp_code !== 'string' || c.cp_code === '' || typeof c.cp_name !== 'string' || c.cp_name === '') {
            throw changed(`the delivery-company list: entry ${i + 1} has no cp_code and cp_name; an entry that does not name itself cannot be listed`);
        }
        const out = {};
        for (const k of COMPANY_FIELDS) if (c[k] !== undefined) out[k] = c[k];
        return out;
    });
}

export const WAYBILL_UNITS = Object.freeze({
    gray: 'the shop\'s e-waybill switches; newEbill decides the `bill-type: xhs` header the page adds (without it the carrier list came back empty)',
    account: 'need_subscribe / need_template: true means the shop still has to subscribe to the e-waybill service / create a template (the page\'s own gate)',
    applied: 'the carriers the shop applied to; the row shape is not established (none on the account), so they are counted, not shaped — --raw returns them',
    companies: 'the platform\'s carrier dictionary; waybill_type and biz_type are kept as sent (their meaning is not established), the hotline and the icon are not returned',
});
