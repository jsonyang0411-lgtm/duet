// 活动报名的后续动作 — 撤销报名、修改设置、价格反馈、一键延期（activityark, /app-promotion/activity-registeredV2/:id）: the requests, the page's own rules for when each is
// offered, and what a registered row must look like afterwards. Pure — no browser, no network.
//
// Page code (the public bundles, activityark; offsets are raw characters of the named chunk). Nothing here was ever CAPTURED: the account has no registered row (every counter of every
// sub-activity it can see is 0, read 2026-10-13), so the row shape below is the page's, not the platform's — a row that is not that shape is SCHEMA_MISMATCH, never a guess.
//
//   撤销报名  DELETE campaign/sub_activity/<sub>/target/<target>?item_id=<item>      chunk 4665 module 36864 `U` (@4939): del("CANCEL_REGISTERED", {params: {itemId}, resourceParams});
//             the V2 list's row link (chunk 7520 module 42410 @69000-69800) calls cancelTarget(sub, {…, skuId: row.targetId}); button rule `showCancelButton`, chunk 5250 module 33064
//             (@1761): (type ≠ 29 || status ≠ 3) && Z2(status, type) && subActivityEndTime in the future && !row.pendingCancel; Z2 (chunk 1371 module 97630 @4142): status in
//             {2 待审核, 3 活动中, 5 报名失败, 8 审核中} plus {12, 13, 15, 17} for type 31. The page's answer is not read; it re-reads the list 800 ms later.
//   修改设置  PUT campaign/v2/sub_activity/<sub>/target/<target>                      chunk 4665 module 36864 `b` (@1651); the drawer EditTargetByFormily, chunk 1075 module 76394
//             (@17493-19700): submit → LB({subActivityId, targetId, ...pI(S(form values))}); transform:true → snake_case. Button rule `showEdit`, chunk 5250 module 21188 (@2962):
//             (type in {1,5,10,11,16,22,26,32} || lock_stock) && status in {2, 3} && sub-activity end in the future. After approval (status 3): 活动价 only down, 活动库存 only up
//             (chunk 3313 module 76701: validateEditedActivityPrice @… 仅支持下调活动价格, validateEditedActivityStock 仅支持上调活动库存); 活动价 ≥ 0.1 (活动价需高于0.1).
//   价格反馈  POST campaign/enroll/item_price_appeal                                  chunk 3283 module 54447 (@3815, transform:true): {subActivityId, targetId: <item id>,
//             appealParam: {reasonText, reasonImages: [{uploaderInfoModel: {url}}], appealOuterSkuInfo: {itemId, outerShopName, outerShopUrl, outerProductLink, platform: 2}}}; the link
//             shows for type 31 rows in status 13 / 15 / 16 (chunk 7520 @67400-69200); every text ≤ 200 characters, reason ≥ 20, 1 to 9 uploaded images.
//   一键延期  POST campaign/item/carry {originSubActivityId} behind POST is_enrolled {subActivityId}   chunk 5696 module 30449 (@54593-55630): the ActivityEnroll:AfterSubmit hook,
//             only for the two sub-activity ids written into it (the 2024 双十一 单品直降 / 跨店满减); is_enrolled's `isEnrolled` false → the confirm "一键延期" → carry.
//
// Wire casing: all four are transform:true (the app's default), so the page's camelCase is snake_case on the wire (src/ark/wire-case.mjs does the conversion, the page's own function).
// Units: 活动价 is 元 with at most 2 decimals (the form's InputNumber, minimum 0.01 in the schema, `validateCurrency`), 活动库存 is pieces. Times: the sub-activity's end_time is epoch SECONDS
// (read live 2026-10-13: a 10-digit number; the page reads it with moment.unix).
//
// What the real platform said when this was written (2026-10-13, read only): GET sub_activity/<id> answers lock_stock (a boolean), activity_type, end_time, form_config (JSON text:
// {schema: an ArrayTable of columns, extends: {primary: "sku_id" | "item_id", formList: [...]}}); POST is_enrolled answered HTTP 500 «java.lang.IllegalArgumentException: pls set
// activity or subActivity id» to the page's body for both hard-coded ids, for a current sub-activity id, for an activity id, and for the camelCase spelling — the page's request is
// what was sent and the answer is the platform's; the cause is not known (the hook may be dead code of a past campaign). An unreadable is_enrolled is a stop, not a guess.

import { XhsError, usageError } from '../errors.mjs';
import { ACTIVITIES_APP, assertId } from './marketing.mjs';
import { fromWire, toWire } from './wire-case.mjs';

/** The front end that owns these pages (src/sign.mjs SIGN_PROFILES: md5, X-S-Common x3 = activityark). */
export const ACTIVITY_WRITE_APP = ACTIVITIES_APP;

const changed = (message) => new XhsError('SCHEMA_MISMATCH', message, { hint: 'The answer has a shape the page code (activityark) does not describe — capture the 已报名商品 page and compare. Nothing was sent.' });
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const cut = (text, n = 120) => ([...String(text)].length > n ? `${[...String(text)].slice(0, n).join('')}…` : String(text));

// ── ids ──

export const checkSubActivityId = (v) => assertId(String(v ?? '').trim(), 'sub-activity-id');
export const checkTargetId = (v) => assertId(String(v ?? '').trim(), 'target-id');
export const checkItemId = (v) => assertId(String(v ?? '').trim(), 'item-id');

// ── paths (on the page's origin, "edith:/…") ──

export const ACTIVITY_WRITE_PATHS = Object.freeze({
    subActivity: (id) => `edith:/campaign/sub_activity/${checkSubActivityId(id)}`,
    signupTargets: 'edith:/campaign/search-signup-target',
    withdraw: (sub, target) => `edith:/campaign/sub_activity/${checkSubActivityId(sub)}/target/${checkTargetId(target)}`,
    edit: (sub, target) => `edith:/campaign/v2/sub_activity/${checkSubActivityId(sub)}/target/${checkTargetId(target)}`,
    appeal: 'edith:/campaign/enroll/item_price_appeal',
    carry: 'edith:/campaign/item/carry',
    isEnrolled: 'edith:/is_enrolled',
});

// ── the page's enumerations (chunk 9208 module 3238 `m8`, module 4366 `MT`) ──

export const STATUS = Object.freeze({
    WAIT_AUDIT: 2, PASS_AUDIT: 3, FAIL_AUDIT: 4, FAIL_CONFIG: 5, CANCELLED: 6, CANCELLING: 7, AUDITING: 8, STATE_REMOVED: 9,
    PENDING_COMPARE_PRICE: 12, COMPARE_PRICE_FAILED: 13, PRICE_FEEDBACK_IN_PROGRESS: 14, PRICE_FEEDBACK_FAILED: 15, NEED_ADJUST_PRICE: 16, PENDING_PROCESS: 17,
});
/** Status 1 (ALL) is a filter value of the page's status select, not a state a row is in. */
export const STATUS_NAMES = Object.freeze({
    2: '待审核', 3: '活动中', 4: '审核驳回', 5: '报名失败，请重试', 6: '撤销报名', 7: '撤销审核中', 8: '审核中', 9: '已清退',
    12: '待价格审核', 13: '价格审核失败', 14: '价格反馈中', 15: '价格反馈失败', 16: '需调整价格', 17: '待处理 / 报名异常',
});
export const ACTIVITY_TYPE = Object.freeze({ DEPOSIT_PRE_SALE: 16, STARLIGHT_PRIZE: 29, MIXED_INVESTMENT_ACTIVITY: 31 });
/** The sub-activity types whose registration has a 活动价 (`WV` of module 4366): the edit drawer's 修改设置 needs one of these or lock_stock. */
export const PRICE_ACTIVITY_TYPES = Object.freeze([1, 5, 10, 11, 16, 22, 26, 32]);
const CANCELABLE = Object.freeze([2, 3, 5, 8]);
const CANCELABLE_MIXED = Object.freeze([12, 13, 15, 17]);
const EDITABLE_STATUSES = Object.freeze([2, 3]);
const APPEALABLE_STATUSES = Object.freeze([13, 15, 16]);
const statusText = (status) => `${status} ${STATUS_NAMES[status] ?? '?'}`;

// ── the sub-activity (GET campaign/sub_activity/<id>) ──

function epochSeconds(value, name) {
    if (!Number.isSafeInteger(value) || value <= 0) throw changed(`the sub-activity's ${name} is not a time in epoch seconds`);
    if (value >= 1e11) throw changed(`the sub-activity's ${name} (${value}) is not epoch SECONDS (a 13-digit number is milliseconds): the page reads it with moment.unix`);
    return value;
}

/**
 * The editable field keys of a sub-activity's form schema — the page's `wh()` (chunk 1536 module 73268): for the ArrayTable layout the fields under each ArrayTable.Column, for the
 * FormLayout layout the direct children; a field of type "void" (a column, an index, a remove button) or whose component is a Preview* (read-only display) is not editable. null when
 * the schema is not a layout the page reads (the page throws there).
 */
export function editableFields(schema) {
    if (!isObject(schema) || schema.type !== 'object' || !isObject(schema.properties)) return null;
    const isPreview = (n) => typeof n['x-component'] === 'string' && n['x-component'].includes('Preview');
    const roots = Object.values(schema.properties).filter(isObject);
    if (roots.length !== 1) return null;
    const root = roots[0];
    const comp = typeof root['x-component'] === 'string' ? root['x-component'] : '';
    const deco = typeof root['x-decorator'] === 'string' ? root['x-decorator'] : '';
    const out = [];
    const collect = (node) => {
        for (const [key, child] of Object.entries(isObject(node.properties) ? node.properties : {})) {
            if (!isObject(child)) continue;
            if (child.type !== 'void' && !isPreview(child)) out.push(key);
            collect(child);
        }
    };
    if (comp.includes('ArrayTable')) {
        const items = root.items;
        if (!isObject(items) || items.type !== 'object' || !isObject(items.properties)) return null;
        for (const column of Object.values(items.properties)) {
            if (isObject(column) && typeof column['x-component'] === 'string' && column['x-component'].includes('ArrayTable.Column')) collect(column);
        }
        return out;
    }
    if (deco.includes('FormLayout')) {
        for (const [key, child] of Object.entries(isObject(root.properties) ? root.properties : {})) {
            if (isObject(child) && !isPreview(child)) out.push(key);
        }
        return out;
    }
    return null;
}

/** form_config (JSON text) → { primary, fields } or null when the platform sent none. A text that is not a form_config is SCHEMA_MISMATCH. */
export function readFormConfig(text) {
    if (text === undefined || text === null || text === '') return null;
    if (typeof text !== 'string') throw changed('the sub-activity\'s form_config is not a text');
    let config;
    try { config = JSON.parse(text); } catch { throw changed('the sub-activity\'s form_config is not JSON'); }
    if (!isObject(config) || !isObject(config.schema)) throw changed('the sub-activity\'s form_config has no schema object');
    const primary = isObject(config.extends) && typeof config.extends.primary === 'string' && config.extends.primary !== '' ? config.extends.primary : null;
    return { primary, fields: editableFields(config.schema) };
}

/**
 * GET sub_activity/<id>'s data → what the registration rules stand on: the type, the end (epoch seconds), lock_stock, the form. The id must be the one asked for.
 */
export function readSubActivity(data, id) {
    if (!isObject(data)) throw changed('the sub-activity answer is not an object');
    const a = fromWire(data);
    if (a.id !== id) throw changed(`the sub-activity answer is for ${typeof a.id === 'string' ? 'another sub-activity' : 'no id'}, not the one asked for (${id})`);
    if (!Number.isInteger(a.activityType)) throw changed(`sub-activity ${id}: activity_type is not a whole number`);
    if (a.lockStock !== undefined && a.lockStock !== null && typeof a.lockStock !== 'boolean') throw changed(`sub-activity ${id}: lock_stock is not a boolean`);
    return {
        id,
        activityId: typeof a.activityId === 'string' ? a.activityId : null,
        activityType: a.activityType,
        endTime: epochSeconds(a.endTime, 'end_time'),
        lockStock: typeof a.lockStock === 'boolean' ? a.lockStock : null,
        form: readFormConfig(a.formConfig),
    };
}

/** The page's `item_id` / `sku_id` keyword type for the registered list: item-level enrolments search by item, SKU-level by SKU (chunk 7520 @73100: the watcher on eU). */
export function keywordTypeOf(sub) {
    if (sub.form?.primary === 'item_id') return 'item';
    if (sub.form?.primary === 'sku_id') return 'sku';
    return null;
}

// ── the registered list (POST campaign/search-signup-target) ──

/** The body of the 已报名商品 list, in the page's key order (chunk 7520 module 42410 tR @72300): {subActivityId, page, perPage, targetStatusList, keyword, keywordType}. */
export function signupBody({ subActivityId, page, perPage, keyword = '', keywordType = 'sku', statuses = [] }) {
    return toWire({ subActivityId: checkSubActivityId(subActivityId), page, perPage, targetStatusList: statuses, keyword: String(keyword), keywordType });
}

function infoOf(value, name, id) {
    if (value === undefined || value === null || value === '') return {};
    if (isObject(value)) return fromWire(value);
    if (typeof value !== 'string') throw changed(`registered row ${id}: ${name} is neither a JSON text nor an object`);
    let parsed;
    try { parsed = JSON.parse(value); } catch { throw changed(`registered row ${id}: ${name} is not JSON`); }
    if (!isObject(parsed)) throw changed(`registered row ${id}: ${name} is not a JSON object`);
    return fromWire(parsed);
}

function numberOf(value, name, id) {
    if (value === undefined || value === null || value === '') return null;
    const n = typeof value === 'string' && /^-?\d+(\.\d+)?$/.test(value.trim()) ? Number(value) : value;
    if (typeof n !== 'number' || !Number.isFinite(n)) throw changed(`registered row ${id}: ${name} is not a number`);
    return n;
}

/**
 * One row of `targets` → the fields the rules and the read-back stand on, read the way the page's own mapping reads them (chunk 4665 module 36864 `R` @3324, chunk 7520 tR): the keys
 * are the page's camelCase of the wire's snake_case, the sku_target_info / item_target_info / form_value texts are JSON. Strict where a decision stands on it (the id, the status,
 * a number that is there); everything the row does not state is null. The name, images and prices of the item are NOT carried: this is for a decision, not a listing.
 */
export function readTargetRow(raw) {
    if (!isObject(raw)) throw changed('a registered row is not an object');
    const r = fromWire(raw);
    const id = r.targetId;
    if (typeof id !== 'string' || id === '') throw changed('a registered row has no target_id');
    if (!Number.isInteger(r.status) || STATUS_NAMES[r.status] === undefined) {
        throw changed(`registered row ${id}: status ${JSON.stringify(r.status)} is not one the page knows (${Object.keys(STATUS_NAMES).join(', ')}); nothing is judged on it`);
    }
    if (r.pendingCancel !== undefined && r.pendingCancel !== null && typeof r.pendingCancel !== 'boolean') throw changed(`registered row ${id}: pending_cancel is not a boolean`);
    const sku = infoOf(r.skuTargetInfo, 'sku_target_info', id);
    const item = infoOf(r.itemTargetInfo, 'item_target_info', id);
    for (const [name, v] of [['sku_target_info.item_id', sku.itemId], ['item_target_info.item_id', item.itemId]]) {
        if (v !== undefined && v !== null && typeof v !== 'string') throw changed(`registered row ${id}: ${name} is not a text`);
    }
    if (typeof sku.itemId === 'string' && sku.itemId !== '' && typeof item.itemId === 'string' && item.itemId !== '' && sku.itemId !== item.itemId) {
        throw changed(`registered row ${id}: sku_target_info and item_target_info name different items`);
    }
    let formValue = null;
    if (r.formValue !== undefined && r.formValue !== null && r.formValue !== '') {
        // the form's own keys are kept as written ("__…"): the page camelCases them on read and the schema's keys are compared with them — raw keys are compared here
        const text = isObject(raw) ? raw.form_value ?? raw.formValue : undefined;
        let parsed = text;
        if (typeof text === 'string') {
            try { parsed = JSON.parse(text); } catch { throw changed(`registered row ${id}: form_value is not JSON`); }
        }
        if (!isObject(parsed)) throw changed(`registered row ${id}: form_value is not a JSON object`);
        formValue = parsed;
    }
    return {
        targetId: id,
        status: r.status,
        pendingCancel: typeof r.pendingCancel === 'boolean' ? r.pendingCancel : null,
        itemId: typeof sku.itemId === 'string' && sku.itemId !== '' ? sku.itemId : typeof item.itemId === 'string' && item.itemId !== '' ? item.itemId : null,
        activityPrice: numberOf(r.activityPrice, 'activity_price', id),
        activityStock: numberOf(r.activityStock, 'activity_stock', id),
        sellableStock: numberOf(sku.stock ?? item.stock, 'the sku/item stock', id),
        taxType: numberOf(sku.taxType, 'sku_target_info.tax_type', id),
        formValue,
    };
}

/** The raw row's target_id under either spelling, or null. */
const rawTargetId = (raw) => (isObject(raw) ? raw.target_id ?? raw.targetId ?? null : null);

/**
 * The row of `targetId` among the raw rows of a read (parsed alone: the other rows are only looked at for their id, so a row of a state this tool does not know cannot stop a
 * decision about another one). null when it is not there; two rows for one target are a changed answer.
 */
export function findTarget(rawRows, targetId) {
    const hits = rawRows.filter((raw) => rawTargetId(raw) === targetId);
    if (hits.length > 1) throw changed(`the registered list has ${hits.length} rows for target ${targetId}; one registration per target is what the page's list (keyed by target_id) shows`);
    return hits.length === 0 ? null : readTargetRow(hits[0]);
}

// ── 撤销报名 ──

/**
 * Whether the page offers 撤销报名 for this row now, and what the read-back must show. Returns { conflict } | { atDesired, why } | { ready }. Throws SCHEMA_MISMATCH for what the
 * rule stands on and the row does not state (pending_cancel, the item id).
 *   already withdrawn (6), or a withdrawal under review (7, or pending_cancel true) is the requested state: nothing to send.
 */
export function judgeWithdraw({ sub, row, itemId, nowMs }) {
    if (row.status === STATUS.CANCELLED) return { atDesired: true, why: `the registration is already ${statusText(row.status)}` };
    if (row.status === STATUS.CANCELLING || row.pendingCancel === true) return { atDesired: true, why: 'a withdrawal of this registration is already under review (撤销审核中)' };
    const cancelable = CANCELABLE.includes(row.status) || (sub.activityType === ACTIVITY_TYPE.MIXED_INVESTMENT_ACTIVITY && CANCELABLE_MIXED.includes(row.status));
    if (!cancelable) return { conflict: `the page offers 撤销报名 for status 2 待审核, 3 活动中, 5 报名失败, 8 审核中 (and 12, 13, 15, 17 for a 混资活动, type 31); this registration is ${statusText(row.status)} in a type ${sub.activityType} sub-activity` };
    if (sub.activityType === ACTIVITY_TYPE.STARLIGHT_PRIZE && row.status === STATUS.PASS_AUDIT) return { conflict: 'the page does not offer 撤销报名 for a 星光直播间赞助奖品 (type 29) registration that is already 活动中' };
    if (nowMs >= sub.endTime * 1000) return { conflict: 'the sub-activity has ended: the page offers 撤销报名 only while it has not' };
    if (row.pendingCancel === null) throw changed(`registered row ${row.targetId}: pending_cancel is not stated; the page hides 撤销报名 while one is pending and a missing flag is not "none pending"`);
    if (row.itemId === null) throw changed(`registered row ${row.targetId}: neither sku_target_info nor item_target_info states an item id; the request needs it (item_id) and it cannot be taken from the command line unchecked`);
    if (row.itemId !== itemId) return { conflict: `--item-id ${itemId} is not the item of this registration (the row says ${row.itemId}); nothing was sent` };
    return { ready: true, approved: row.status === STATUS.PASS_AUDIT };
}

/** What the list must show after a withdrawal: the row 撤销报名 (6) or 撤销审核中 (7) — or, as the TASK's page behaviour lists, gone from the list. */
export const withdrawRequested = () => ({ withdrawn: true });
export function withdrawObserved(row) {
    if (row === null) return { withdrawn: true };
    return { withdrawn: row.status === STATUS.CANCELLED || row.status === STATUS.CANCELLING || row.pendingCancel === true };
}

// ── 修改设置 ──

const PRICE_RE = /^\d+(\.\d{1,2})?$/;

/** `--price` (元, at most 2 decimals, ≥ 0.1: the page's 活动价需高于0.1; the schema's maximum 99999999) → a number. */
export function parsePrice(text) {
    const t = String(text ?? '').trim();
    if (!PRICE_RE.test(t)) throw usageError(`--price must be a price in 元 with at most 2 decimals (got "${t.slice(0, 40)}")`);
    const n = Number(t);
    if (n < 0.1) throw usageError('--price must be at least 0.1 元 (the page: 活动价需高于0.1)');
    if (n > 99999999) throw usageError('--price must be at most 99999999 元 (the form schema\'s maximum)');
    return n;
}

/** `--stock` (件, a whole number ≥ 1). */
export function parseStock(text) {
    const t = String(text ?? '').trim();
    if (!/^[1-9]\d{0,8}$/.test(t)) throw usageError(`--stock must be a whole number of pieces, 1 or more (got "${t.slice(0, 40)}")`);
    return Number(t);
}

/** `--form-json` → an object whose keys all start with "__" (the page puts exactly those into form_value; the others are top-level fields this command names itself). */
export function parseFormJson(text) {
    let v;
    try { v = JSON.parse(String(text)); } catch { throw usageError('--form-json must be a JSON object'); }
    if (!isObject(v) || Object.keys(v).length === 0) throw usageError('--form-json must be a JSON object with at least one key');
    const bad = Object.keys(v).filter((k) => !k.startsWith('__'));
    if (bad.length) throw usageError(`--form-json keys must start with "__" (the page's form_value fields); not: ${bad.join(', ')}`);
    return v;
}

const SUPPORTED_TOP = Object.freeze(['activityPrice', 'activityStock']);

/**
 * Whether the edit drawer would let this row be changed to `want` ({ price?, stock?, formValue? }), and the whole body it would send. Returns { conflict } | { atDesired } | { ready, body, … }.
 * Reproduced from the page: showEdit (status 2 / 3, a type with a price or lock_stock, the end in the future), the edited-price / edited-stock validators (after approval 活动价 only
 * down and 活动库存 only up; ≥ 0.1; 活动库存 ≤ the SKU's sellable stock, which after approval counts the activity stock back), and the drawer sending the form's WHOLE value set:
 * every editable field of the form goes, the unchanged ones with their current values (a partial update could be read by the platform as clearing the others), so a form with a
 * field this command cannot carry is refused rather than half-sent. Throws SCHEMA_MISMATCH for a value the decision stands on and the row does not state.
 */
export function judgeEdit({ sub, row, want, nowMs }) {
    if (!EDITABLE_STATUSES.includes(row.status)) return { conflict: `the page offers 修改设置 for status 2 待审核 and 3 活动中 only; this registration is ${statusText(row.status)}` };
    if (nowMs >= sub.endTime * 1000) return { conflict: 'the sub-activity has ended: the page offers 修改设置 only while it has not' };
    const hasPrice = PRICE_ACTIVITY_TYPES.includes(sub.activityType);
    if (!hasPrice && sub.lockStock !== true) return { conflict: `a type ${sub.activityType} sub-activity has no 活动价 or 活动库存 to edit (the page offers 修改设置 for types ${PRICE_ACTIVITY_TYPES.join(', ')} or lock_stock)` };
    if (sub.activityType === ACTIVITY_TYPE.DEPOSIT_PRE_SALE) return { conflict: 'a 定金预售 (type 16) registration is edited with its 定金 and 膨胀系数 as well (the page\'s validators for them need the platform\'s advised deposit range): not built' };
    if (sub.form === null) return { conflict: 'the platform sent no form_config for this sub-activity: the page cannot build its edit form, so the fields it would send are not known' };
    if (sub.form.fields === null) throw changed(`sub-activity ${sub.id}: form_config.schema is not a layout the page reads (an ArrayTable or a FormLayout); the edit form cannot be reproduced`);
    const fields = sub.form.fields;
    const unsupported = fields.filter((k) => !SUPPORTED_TOP.includes(k) && !k.startsWith('__'));
    if (unsupported.length) return { conflict: `the edit form has editable fields this command does not carry (${unsupported.join(', ')}): the page sends the whole form, so a partial body is refused` };
    if (fields.length === 0) return { conflict: 'the sub-activity\'s edit form has no editable field' };
    if (row.taxType !== null && row.taxType !== 0 && row.taxType !== -1) return { conflict: `the SKU's tax type is ${row.taxType} (跨境 / 邮政): the drawer shows 税前 / 税后 hints and the typed price's tax basis follows the price type — not built` };

    const wantsPrice = want.price !== undefined;
    const wantsStock = want.stock !== undefined;
    const formKeys = want.formValue === undefined ? [] : Object.keys(want.formValue);
    if (wantsPrice && !hasPrice) return { conflict: `a type ${sub.activityType} sub-activity has no 活动价 (the page: types ${PRICE_ACTIVITY_TYPES.join(', ')})` };
    if (wantsPrice && !fields.includes('activityPrice')) return { conflict: 'the sub-activity\'s edit form has no editable 活动价 field (activityPrice)' };
    if (wantsStock && sub.lockStock !== true) return { conflict: 'the sub-activity does not lock stock (lock_stock is not true): the page has no 活动库存 to edit' };
    if (wantsStock && !fields.includes('activityStock')) return { conflict: 'the sub-activity\'s edit form has no editable 活动库存 field (activityStock)' };
    const unknownKeys = formKeys.filter((k) => !fields.includes(k));
    if (unknownKeys.length) return { conflict: `--form-json names fields the form does not have (${unknownKeys.join(', ')}); its editable form_value fields: ${fields.filter((k) => k.startsWith('__')).join(', ') || '(none)'}` };

    const approved = row.status === STATUS.PASS_AUDIT;
    if (wantsPrice) {
        if (row.activityPrice === null) throw changed(`registered row ${row.targetId}: activity_price is not stated; the one-way rule after approval and the whole-form body need it`);
        if (approved && want.price > row.activityPrice) return { conflict: `the registration is 活动中: the page only lets 活动价 go down (仅支持下调活动价格); ${want.price} is above the current ${row.activityPrice}` };
    }
    if (wantsStock) {
        if (row.activityStock === null) throw changed(`registered row ${row.targetId}: activity_stock is not stated; the one-way rule after approval and the whole-form body need it`);
        if (row.sellableStock === null) throw changed(`registered row ${row.targetId}: the SKU's sellable stock is not stated; the page's bound (活动库存需小于商品总库存) cannot be applied`);
        if (approved && want.stock < row.activityStock) return { conflict: `the registration is 活动中: the page only lets 活动库存 go up (仅支持上调活动库存); ${want.stock} is below the current ${row.activityStock}` };
        const bound = approved ? row.sellableStock + row.activityStock : row.sellableStock;
        if (want.stock > bound) return { conflict: `活动库存 ${want.stock} is above the SKU's sellable stock ${bound} (the page: 活动库存需小于商品总库存)` };
    }

    // the whole form: every editable top-level field, the unchanged ones at their current value
    const send = {};
    if (fields.includes('activityPrice')) {
        const v = wantsPrice ? want.price : row.activityPrice;
        if (v === null) throw changed(`registered row ${row.targetId}: activity_price is not stated; the form's whole value set cannot be built`);
        send.activityPrice = v;
    }
    if (fields.includes('activityStock')) {
        const v = wantsStock ? want.stock : row.activityStock;
        if (v === null) throw changed(`registered row ${row.targetId}: activity_stock is not stated; the form's whole value set cannot be built`);
        send.activityStock = v;
    }
    const current = row.formValue ?? {};
    const sendForm = {};
    for (const k of fields.filter((f) => f.startsWith('__'))) {
        const v = want.formValue !== undefined && Object.hasOwn(want.formValue, k) ? want.formValue[k] : current[k];
        if (v !== undefined) sendForm[k] = v;
    }
    const sameForm = formKeys.every((k) => JSON.stringify(current[k]) === JSON.stringify(want.formValue[k]));
    const samePrice = !wantsPrice || row.activityPrice === want.price;
    const sameStock = !wantsStock || row.activityStock === want.stock;
    if (samePrice && sameStock && sameForm) return { atDesired: true, why: 'the registration already has the requested values' };
    return {
        ready: true, approved, send, sendForm: Object.keys(sendForm).length ? sendForm : null, fields,
        reviewAgain: approved ? 'an approved registration may be reviewed again after a change (not known; read it back)' : null,
    };
}

/** The request body of 修改设置, in the page's order (ids, the form's fields, the primary key echo, form_value), snake_case on the wire. */
export function editBody({ subActivityId, targetId, send, sendForm, primary = null }) {
    const body = { subActivityId: checkSubActivityId(subActivityId), targetId: checkTargetId(targetId) };
    if (send.activityPrice !== undefined) body.activityPrice = send.activityPrice;
    if (send.activityStock !== undefined) body.activityStock = send.activityStock;
    if (primary === 'sku_id') body.skuId = targetId;
    else if (primary === 'item_id') body.itemId = targetId;
    if (sendForm) body.formValue = JSON.stringify(sendForm);
    return toWire(body);
}

/** What the row must show after an edit: each changed field at its requested value (price to the cent: the platform may answer a number or a text). */
export function editRequested(want) {
    const out = {};
    if (want.price !== undefined) out.activityPrice = want.price;
    if (want.stock !== undefined) out.activityStock = want.stock;
    if (want.formValue !== undefined) out.formValue = { ...want.formValue };
    return out;
}
export function editObserved(row, want) {
    const out = {};
    if (want.price !== undefined) out.activityPrice = row.activityPrice === null ? undefined : Math.round(row.activityPrice * 100) / 100;
    if (want.stock !== undefined) out.activityStock = row.activityStock === null ? undefined : row.activityStock;
    if (want.formValue !== undefined) {
        const seen = {};
        for (const k of Object.keys(want.formValue)) if (row.formValue !== null && Object.hasOwn(row.formValue, k)) seen[k] = row.formValue[k];
        out.formValue = Object.keys(seen).length === Object.keys(want.formValue).length ? seen : undefined;
    }
    return out;
}

// ── 价格反馈 ──

export const APPEAL_LIMITS = Object.freeze({ reasonMin: 20, textMax: 200, imagesMin: 1, imagesMax: 9, platform: 2 });
const webUrl = (v) => typeof v === 'string' && /^https?:\/\/[^\s]+$/.test(v) && [...v].length <= 1000;

/** The command line's texts → the page's form values, checked the way the drawer checks them before it sends (chunk 3283 module 54447 @2845-3640). */
export function parseAppeal({ reason, shopName, shopUrl, productLink, imageUrls = [] }) {
    const text = (v) => String(v ?? '').trim();
    const r = text(reason);
    if ([...r].length < APPEAL_LIMITS.reasonMin) throw usageError(`--reason needs at least ${APPEAL_LIMITS.reasonMin} characters (the page: 请输入20字以上反馈原因，以辅助平台核验)`);
    for (const [flag, v] of [['--reason', r], ['--outer-shop-name', text(shopName)], ['--outer-shop-url', text(shopUrl)], ['--outer-product-link', text(productLink)]]) {
        if (v === '') throw usageError(`${flag} is required (the page: all of 站外同店名称 / 站外店铺链接 / 站外同款商品链接 and the reason)`);
        if ([...v].length > APPEAL_LIMITS.textMax) throw usageError(`${flag} is ${[...v].length} characters; the page's input takes at most ${APPEAL_LIMITS.textMax}`);
    }
    const urls = imageUrls.map((u) => String(u).trim()).filter(Boolean);
    if (urls.length > APPEAL_LIMITS.imagesMax) throw usageError(`--image-url lists ${urls.length} images; the page takes ${APPEAL_LIMITS.imagesMin} to ${APPEAL_LIMITS.imagesMax}`);
    for (const u of urls) if (!webUrl(u)) throw usageError(`--image-url takes the http(s) URLs the page's uploader returned (got "${u.slice(0, 60)}")`);
    if (new Set(urls).size !== urls.length) throw usageError('--image-url lists an image twice');
    return { reasonText: r, outerShopName: text(shopName), outerShopUrl: text(shopUrl), outerProductLink: text(productLink), imageUrls: urls };
}

/** Whether the page offers 价格反馈 for this row, and the item id its request names. Returns { conflict } | { ready, itemId }. */
export function judgeAppeal({ sub, row, itemId }) {
    if (sub.activityType !== ACTIVITY_TYPE.MIXED_INVESTMENT_ACTIVITY) return { conflict: `the page offers 价格反馈 for a 混资活动 (type 31) only; this is a type ${sub.activityType} sub-activity` };
    if (!APPEALABLE_STATUSES.includes(row.status)) return { conflict: `the page offers 价格反馈 for status 13 价格审核失败, 15 价格反馈失败 and 16 需调整价格 only; this registration is ${statusText(row.status)}` };
    // the page names the row's itemId, or for an item-level enrolment the row's targetId (chunk 7520 @68900: itemId: c.itemId || (eU.value ? c.targetId : undefined))
    const named = row.itemId ?? (sub.form?.primary === 'item_id' ? row.targetId : null);
    if (named === null) throw changed(`registered row ${row.targetId}: no item id is stated and the enrolment is not item-level; the page would send no item for it`);
    if (itemId !== undefined && itemId !== named) return { conflict: `--item-id ${itemId} is not the item of this registration (the row says ${named}); nothing was sent` };
    return { ready: true, itemId: named };
}

/** The request body of 价格反馈, in the page's key order, snake_case on the wire (reasonImages' uploaderInfoModel → uploader_info_model). */
export function appealBody({ subActivityId, itemId, form }) {
    return toWire({
        subActivityId: checkSubActivityId(subActivityId),
        targetId: checkItemId(itemId),
        appealParam: {
            reasonText: form.reasonText,
            reasonImages: form.imageUrls.map((url) => ({ uploaderInfoModel: { url } })),
            appealOuterSkuInfo: { itemId, outerShopName: form.outerShopName, outerShopUrl: form.outerShopUrl, outerProductLink: form.outerProductLink, platform: APPEAL_LIMITS.platform },
        },
    });
}

/** The status the list shows once the feedback is in: 价格反馈中 (14). The text of the feedback is kept on the platform's side: no list shows it back. */
export const appealRequested = () => ({ status: STATUS.PRICE_FEEDBACK_IN_PROGRESS });
export const appealObserved = (row) => ({ status: row === null ? undefined : row.status });

// ── 一键延期 ──

/** The two sub-activities the page's hook offers 延期 for (chunk 5696 @54811): 2024 双十一 单品直降 and 跨店满减. The ids are written into the page; there is no other. */
export const CARRY_ORIGINS = Object.freeze({
    '66f3f8ca318b980001bc6ba2': '单品直降',
    '66f3f89ae74f1b000109ee6d': '跨店满减',
});

export function checkCarryOrigin(value) {
    const id = checkSubActivityId(value);
    if (CARRY_ORIGINS[id] === undefined) {
        throw usageError(`--sub-activity-id ${id} is not one the page offers 一键延期 for (the page's hook names two: ${Object.entries(CARRY_ORIGINS).map(([k, v]) => `${k} ${v}`).join(', ')})`,
            'Nothing is sent for another id: the request is registered with the page\'s ids only (src/write-guard.mjs activity.item.carry).');
    }
    return id;
}

export const isEnrolledBody = (subActivityId) => toWire({ subActivityId: checkSubActivityId(subActivityId) });
export const carryBody = (originSubActivityId) => toWire({ originSubActivityId: checkSubActivityId(originSubActivityId) });

/** The answer's `isEnrolled` (a boolean; the page reads it as truthy / falsy, here anything else is a changed answer). */
export function readIsEnrolled(data) {
    if (!isObject(data)) throw changed('the is_enrolled answer has no data object');
    const a = fromWire(data);
    if (typeof a.isEnrolled !== 'boolean') throw changed('the is_enrolled answer has no boolean isEnrolled; a missing flag is not "not enrolled"');
    return a.isEnrolled;
}

/** isEnrolled true is the page's "no confirm": the carried registration is there already — nothing to send. */
export function judgeCarry({ isEnrolled }) {
    if (isEnrolled) return { atDesired: true, why: 'is_enrolled says the 返场 registration is already there; the page offers 一键延期 only when it is not' };
    return { ready: true };
}
export const carryRequested = () => ({ isEnrolled: true });
export const carryObserved = (isEnrolled) => ({ isEnrolled });

// ── the answers' own "no" ──

/** An ok answer that still names a failure for this call (a message in data); returns the platform's words or null. */
export function refusalOf(data) {
    if (!isObject(data)) return null;
    if (data.success !== false) return null;
    const words = [data.message, data.msg, data.errorDesc].find((w) => typeof w === 'string' && w !== '');
    return words === undefined ? '(no message)' : cut(words);
}

/** Units of every number a result of these commands carries. */
export const ACTIVITY_WRITE_UNITS = Object.freeze({
    activityPrice: '元（最多两位小数；表单是 InputNumber，schema 的 minimum 0.01 / maximum 99999999；页面再要求 ≥ 0.1）——来源：页面代码与真实的 form_config',
    activityStock: '件',
    time: 'sub-activity end_time: epoch seconds (read live 2026-10-13); registered rows\' times are not read',
});
