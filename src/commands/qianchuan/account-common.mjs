// What the 千川 account reads share (QC-01 / QC-14): the enumerations the plan table's own shared enums name for the roles of a login and of an advertiser account, the
// shop-limit states, and small checked-field helpers. Not a command: it exports no `run`. The commands: account-info, account-features, account-admission.
//
// ENUMERATIONS, as the plan table's shared enums name them (bundle store qianchuan, app `qc/uni-pmc`, uni-pmc index~143.0fc3f3f0.js @6369; the Chinese words are its texts):
//   pageRole  (`r1i`)  Unknown 0, Admin 513 "千川管理员", Manager 514 "管理员", Basic 515 "优化师"
//   dataRole  (`yqx`)  Unknown 0, Observer 511 "仅观察", Operator 512 "可操作"
//   advertiserRole (index~143 @6369 `N`)  zhiKe 100, xuKe 102, neiGuang 104 — the create app calls 104 InternalAccount (create-body.mjs); what 直客 / 续客 mean is not
//     shown by the code, so no Chinese label is given
//   shopLimitStatus  Unknown 0, Normal 1, ShopForbid 2, ShopReachUpperLimitToday 3, ShopCategoryForbid 4 (uni-creation index~69 @85479, as create-reads.mjs cites it)
// What the page DOES with a role: a login whose dataRole is Observer gets the dialog "没有操作权限 … 你当前的权限为“仅观察”, 不能对计划进行创建、编辑等操作。如有操作需求，你可以联系千川管理员进行权限调整。"
// when it tries to create or edit a plan (uni-pmc index~162.7d74bb51.js @25517, `Vu`), and the 下载任务 page shows no list to a Basic (优化师) login without asking the platform
// (tools index~100.a8a2bbe6.js @54806). Those two are the only uses of the role codes found; the codes' other effects are not known. A code outside the tables keeps its number with name null.

import { enumName, mismatch } from './common.mjs';

export const PAGE_ROLES = Object.freeze({ 0: 'Unknown', 513: 'Admin', 514: 'Manager', 515: 'Basic' });
export const PAGE_ROLE_LABELS = Object.freeze({ 513: '千川管理员', 514: '管理员', 515: '优化师' });
export const DATA_ROLES = Object.freeze({ 0: 'Unknown', 511: 'Observer', 512: 'Operator' });
export const DATA_ROLE_LABELS = Object.freeze({ 511: '仅观察', 512: '可操作' });
export const ADVERTISER_ROLES = Object.freeze({ 100: 'zhiKe', 102: 'xuKe', 104: 'neiGuang' });
export const SHOP_LIMIT_STATUSES = Object.freeze({ 0: 'Unknown', 1: 'Normal', 2: 'ShopForbid', 3: 'ShopReachUpperLimitToday', 4: 'ShopCategoryForbid' });

export const OBSERVER = 511;

export const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
export const kindOf = (v) => (v === undefined ? 'missing' : v === null ? 'null' : Array.isArray(v) ? 'a list' : typeof v === 'object' ? 'an object' : `a ${typeof v}`);

/** { code, name, label } of an enumeration code: the names come from the tables' own entries only (`enumName`), label from the page's own words where it has some. */
export function codeEntry(names, labels, code) {
    return { code, name: enumName(names, code), label: labels === null ? null : enumName(labels, code) };
}

/** A required field of an object, as a whole number. SCHEMA_MISMATCH otherwise. */
export function needInt(obj, field, what) {
    const v = obj[field];
    if (typeof v !== 'number' || !Number.isSafeInteger(v)) throw mismatch(what, `"${field}" is ${kindOf(v)}, not a whole number`);
    return v;
}

/** A required field of an object, as true / false. */
export function needBool(obj, field, what) {
    const v = obj[field];
    if (typeof v !== 'boolean') throw mismatch(what, `"${field}" is ${kindOf(v)}, not true/false`);
    return v;
}

/** An optional whole number: absent or null is null; anything else that is not a whole number is SCHEMA_MISMATCH. */
export function maybeInt(obj, field, what) {
    const v = obj[field];
    if (v === undefined || v === null) return null;
    if (typeof v !== 'number' || !Number.isSafeInteger(v)) throw mismatch(what, `"${field}" is ${kindOf(v)}, not a whole number`);
    return v;
}

/** An optional true / false: absent or null is null. */
export function maybeBool(obj, field, what) {
    const v = obj[field];
    if (v === undefined || v === null) return null;
    if (typeof v !== 'boolean') throw mismatch(what, `"${field}" is ${kindOf(v)}, not true/false`);
    return v;
}

/** A required id: a string of digits (never a JSON number: above 2^53 it has lost digits already). */
export function needId(obj, field, what) {
    const v = obj[field];
    if (typeof v !== 'string' || !/^\d{1,32}$/.test(v)) throw mismatch(what, `"${field}" is ${kindOf(v)}${typeof v === 'string' ? ' (not a string of digits)' : ''}, not an id`);
    return v;
}
