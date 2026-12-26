// 大促长周期报名 / 托管 (the platform calls a long-term plan a "delegate" plan): enrolling SKUs once so that every later 大促 round takes them at a preset price, editing the preset
// prices, and withdrawing the hosting. Request builders, strict readers and the judgement before a write. Pure — no browser, no network.
//
// What it is (page code, activityark async/7739 `Index`, async/1689 `RegisteredRecords` / `LongTermPriceEditModal` / `LongTermWithdrawConfirmModal`; nothing was ever sent by this tool):
//   enrol       long task batch_create_delegate_items {planId, items: [{newItemId, targetType: 1, targetId: <sku>, presetPromotionPrice?, presetDetailPrice?}]}  (prices in 分)
//               a STANDING instruction: from now on the platform enrols the SKU into every later 大促 round at the preset price (or, with no preset, at the 「大促准入门槛价格」 — the
//               lower of the original price × the round's discount and the lowest 商详到手价 of the last 30 days). The price only applies during each promotion.
//   edit price  POST campaign/delegate/price/edit {delegatePlanId, items: [{recordId, targetId, targetType, presetPromotionPrice?, presetDetailPrice?}]}    (transform:false, camelCase)
//               changes the presets of FUTURE rounds only; what is already registered does not move.
//   withdraw    POST campaign/delegate/withdraw {delegatePlanId, recordIds}                     (transform:false, camelCase; one record) — leaves ALL later 大促 rounds for that SKU;
//               long task batch_cancel_delegate_item {planId, recordIds} for a selection. A round that is already running is withdrawn separately on its own registered list.
//   records     POST campaign/delegate/enroll/record/list {planId, subActivityId?, targetId?, delegateState?, filterPriceWarning?, pageNum, pageSize}   (camelCase) → {records, total}
//               (`pageNum` and `pageSize`, not page / perPage; the empty answer was seen live: {records: [], total: 0, pageNum, pageSize}; no row has been seen on a real account).
//
// Units: the typed presets are 元 with at most 2 decimals (the page: 仅支持两位小数, above 0); the request carries them in 分 (Math.round(100 × yuan)). The record list is read in 元 as far
// as the page code shows (the edit modal prefills it and multiplies by 100 on submit); that is page code only — no record has been seen.

import { XhsError } from '../errors.mjs';
import { longTaskBody } from './long-task.mjs';
import { DELEGATE_STATE, yuanNumberToFen } from './activity-enroll-common.mjs';
import { PLAN_PATHS } from './activity-plans.mjs';

export const DELEGATE_ENROLL_WRITE_ID = 'activity.delegate.enroll';
export const DELEGATE_PRICE_EDIT_WRITE_ID = 'activity.delegate.price_edit';
export const DELEGATE_WITHDRAW_WRITE_ID = 'activity.delegate.withdraw';
export const DELEGATE_WITHDRAW_BATCH_WRITE_ID = 'activity.delegate.withdraw_batch';

export const RECORD_LIST_PATH = 'edith:/campaign/delegate/enroll/record/list';
export const PRICE_EDIT_PATH = 'edith:/campaign/delegate/price/edit';
export const WITHDRAW_PATH = 'edith:/campaign/delegate/withdraw';
export const PLAN_POOL_PATH = PLAN_PATHS.planPool;

export const ENROLL_TASK = Object.freeze({ taskName: 'batch_create_delegate_items', moduleName: 'campaign' });
export const WITHDRAW_TASK = Object.freeze({ taskName: 'batch_cancel_delegate_item', moduleName: 'campaign' });

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const changed = (message) => new XhsError('SCHEMA_MISMATCH', message, { hint: 'The answer has a shape the page code (and the real answers seen so far) do not describe — capture the page and compare. Nothing was assumed.' });

// ── the requests ──

/** The page's record-list body, in its key order (camelCase on the wire). `state` is 1 / 2 / 3 (托管成功 / 撤销托管 / 托管驳回). */
export function recordListBody({ planId, subActivityId, targetId, state, page = 1, pageSize = 10 }) {
    return {
        planId, ...(subActivityId ? { subActivityId } : {}), ...(targetId ? { targetId } : {}), ...(state ? { delegateState: state } : {}), pageNum: page, pageSize,
    };
}

/** The plan's registrable pool, looked up by keyword the way the page's search box does (camelCase; sceneType 1 is the registrable scene). */
export const planPoolLookupBody = ({ planId, itemId }) => ({ planId, page: 1, perPage: 5, sceneType: 1, keyword: itemId });

/** The long-task body (wire) of enrolling ONE SKU; the page's keys are camelCase and the task call is transform:true → snake_case. */
export function delegateEnrollBody({ planId, itemId, skuId, promotionFen, detailFen }) {
    return longTaskBody({
        ...ENROLL_TASK,
        extra: {
            planId, items: [{
                newItemId: itemId, targetType: 1, targetId: skuId,
                ...(promotionFen !== undefined ? { presetPromotionPrice: promotionFen } : {}), ...(detailFen !== undefined ? { presetDetailPrice: detailFen } : {}),
            }],
        },
    });
}

/** The page's edit body (camelCase, transform:false): one record; a preset left out is not sent. */
export function priceEditBody({ planId, record, promotionFen, detailFen }) {
    return {
        delegatePlanId: planId,
        items: [{
            recordId: record.recordId, targetId: record.targetId, targetType: record.targetType,
            ...(promotionFen !== undefined ? { presetPromotionPrice: promotionFen } : {}), ...(detailFen !== undefined ? { presetDetailPrice: detailFen } : {}),
        }],
    };
}

/** The single withdraw body (camelCase, transform:false) and the batch long task (wire snake_case). */
export const withdrawBody = ({ planId, recordId }) => ({ delegatePlanId: planId, recordIds: [recordId] });
export const withdrawBatchBody = ({ planId, recordIds }) => longTaskBody({ ...WITHDRAW_TASK, extra: { planId, recordIds: [...recordIds] } });

// ── strict readers ──

/**
 * The plan pool's answer (`data`: {total, items}) → the item row with its SKUs, or null when the keyword search lists no such item. A SKU's `price` is a text in 元 ("250"), `signUp` is
 * the page's "already hosted" flag (the page disables the row: 该规格已托管，暂无法再次报名).
 */
export function parsePlanPoolItem(data, itemId) {
    if (!isObject(data)) throw changed('the plan pool-item answer has no data object');
    if (!Number.isSafeInteger(data.total) || data.total < 0) throw changed('the plan pool-item answer has no total');
    if (data.items === undefined || data.items === null) {
        if (data.total === 0) return null;
        throw changed(`the plan pool-item answer has no items list although its total is ${data.total}`);
    }
    if (!Array.isArray(data.items)) throw changed('the plan pool-item answer\'s items is not a list');
    const row = data.items.find((i) => isObject(i) && i.itemId === itemId);
    if (!row) return null;
    if (!Array.isArray(row.skuList)) throw changed(`the plan pool item ${itemId} has no skuList`);
    return {
        itemId,
        skus: row.skuList.map((s) => {
            if (!isObject(s) || typeof s.skuId !== 'string' || s.skuId === '') throw changed('a plan pool SKU has no skuId');
            if (typeof s.signUp !== 'boolean') throw changed(`the plan pool SKU ${s.skuId} has no signUp true / false`);
            const price = typeof s.price === 'string' && /^\d+(\.\d+)?$/.test(s.price) ? Number(s.price) : typeof s.price === 'number' && Number.isFinite(s.price) ? s.price : null;
            return { skuId: s.skuId, price, signUp: s.signUp };
        }),
    };
}

/**
 * The record list's answer (`data`) → { total, rows }. Strict where the page is strict (recordId, targetId, a delegateState of 1 / 2 / 3 — the page maps anything else to "success", which
 * this does not copy); every other field is read when present and left null otherwise. No record has been seen on a real account: the fields are the page code's.
 */
export function parseDelegateRecords(data) {
    if (!isObject(data)) throw changed('the record list answer has no data object');
    if (!Number.isSafeInteger(data.total) || data.total < 0) throw changed('the record list answer has no total');
    if (data.records === undefined || data.records === null) {
        if (data.total === 0) return { total: 0, rows: [] };
        throw changed(`the record list answer has no records list although its total is ${data.total}`);
    }
    if (!Array.isArray(data.records)) throw changed('the record list answer\'s records is not a list');
    const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
    const rows = data.records.map((r) => {
        if (!isObject(r)) throw changed('a record is not an object');
        if (typeof r.recordId !== 'string' || r.recordId === '') throw changed('a record has no recordId');
        const target = typeof r.targetId === 'string' && r.targetId !== '' ? r.targetId : typeof r.skuId === 'string' && r.skuId !== '' ? r.skuId : null;
        if (target === null) throw changed(`the record ${r.recordId} has no targetId`);
        if (![1, 2, 3].includes(r.delegateState)) throw changed(`the record ${r.recordId} has delegateState ${JSON.stringify(r.delegateState)}: the page knows 1 (托管成功), 2 (撤销托管), 3 (托管驳回) only`);
        return {
            recordId: r.recordId, targetId: target, skuId: typeof r.skuId === 'string' ? r.skuId : null, itemId: typeof r.newItemId === 'string' ? r.newItemId : null,
            targetType: Number.isSafeInteger(r.targetType) ? r.targetType : null, state: r.delegateState, stateName: DELEGATE_STATE[r.delegateState],
            stateReason: typeof r.delegateStateReason === 'string' && r.delegateStateReason.trim() && r.delegateStateReason.trim() !== '0' ? r.delegateStateReason.trim() : null,
            presetPromotionPrice: num(r.presetPromotionPrice), presetDetailPrice: num(r.presetDetailPrice), submitPrice: num(r.submitPrice), estimatedDetailPrice: num(r.estimatedDetailPrice),
            price: num(r.price), signupState: isObject(r.enrollStateItem) && Number.isSafeInteger(r.enrollStateItem.enrollState) ? r.enrollStateItem.enrollState : null,
        };
    });
    return { total: data.total, rows };
}

// ── what the page checks ──

const conflict = (text) => ({ conflict: text });
const YUAN_RE = /^\d+(\.\d{1,2})?$/;

/**
 * The page's `ew(value, max, label)` for the two presets: blank is fine; else at most 2 decimals, above 0, and not above `max` when there is one. `promotion` and `detail` are the typed
 * texts (or null); `skuPrice` the SKU's price in 元 (the page: the bound applies only when it is above 0). Returns a problem text or null. 预设到手价 may not exceed 预设活动价.
 */
export function presetPriceProblem({ promotion, detail, skuPrice }) {
    const one = (text, max, label) => {
        if (text === null || text === undefined || text === '') return null;
        if (!YUAN_RE.test(String(text))) return `${label}仅支持两位小数`;
        const n = Number(text);
        if (n <= 0) return `${label}需大于 ¥0`;
        if (max !== undefined && n > max) return `${label}需≤ ¥${max}`;
        return null;
    };
    return one(promotion, skuPrice !== null && skuPrice > 0 ? skuPrice : undefined, '预设活动价')
        ?? one(detail, promotion === null || promotion === undefined || promotion === '' ? undefined : Number(promotion), '预设到手价');
}

/**
 * The plan before an enrolment: it exists, the seller may enrol (`canEnroll` — the page opens the requirement drawer instead when it is not true), and the agreement is signed when the
 * plan asks for one (never signed on the way). `check` is protocolRow's result (or null when it was not read).
 */
export function judgeDelegatePlan({ plan, check, want }) {
    if (plan === null) return conflict(`平台没有长周期计划 ${want.planId}（data: null）`);
    if (plan.canEnroll !== true) return conflict('这个计划你现在不能报名（canEnroll 不是 true：页面会弹出要求抽屉而不是进入报名页）');
    if (typeof plan.requireProtocol !== 'boolean') return conflict('计划详情没有答 requireProtocol：不知道它要不要协议，不凭猜测发送');
    if (plan.requireProtocol && !(check && check.signed)) return conflict(`需要先签协议：xhs activity-sign --what delegate-protocol --plan-id ${want.planId} --execute（本命令不替你签，协议签署没有撤销）`);
    return { ok: true };
}

/**
 * The SKU before an enrolment: it is in the plan's registrable pool and not hosted (`signUp`), and no live record of it exists.
 * @param {object} p { pool: parsePlanPoolItem|null, liveRecords: the SKU's records in state 1, want: { planId, itemId, skuId } }
 */
export function judgeDelegateEnroll({ pool, liveRecords, want }) {
    if (!pool) return conflict(`商品 ${want.itemId} 不在计划 ${want.planId} 的「可报名商品」里（按关键词搜索没有这个商品）`);
    const sku = pool.skus.find((s) => s.skuId === want.skuId);
    if (!sku) return conflict(`规格 ${want.skuId} 不在商品 ${want.itemId} 的可报名规格里（计划列出 ${pool.skus.length} 个规格）`);
    if (sku.signUp) return conflict(`规格 ${want.skuId} 已托管（signUp 为 true：页面把它置灰「该规格已托管，暂无法再次报名」）；改预设价是 --action edit-price，撤销是 --action withdraw`);
    if (liveRecords.length) return conflict(`规格 ${want.skuId} 已有托管记录 ${liveRecords[0].recordId}（${liveRecords[0].stateName}）`);
    return { ok: true, sku };
}

/** The records of one SKU in a given state (a record list read by targetId), keeping the rows whose target really is the SKU (a keyword search can match other targets). */
export const recordsOfTarget = (rows, targetId) => rows.filter((r) => r.targetId === targetId || r.skuId === targetId);

/**
 * The record to edit: exactly one live (托管成功) record of the SKU. The page offers 修改价格 only on those (`delegateStatus === 'success'`, a recordId present).
 */
export function judgeDelegateEdit({ plan, rows, want }) {
    if (plan === null) return conflict(`平台没有长周期计划 ${want.planId}（data: null）`);
    const mine = recordsOfTarget(rows, want.skuId);
    const live = mine.filter((r) => r.state === 1);
    if (!live.length) return conflict(`规格 ${want.skuId} 在计划 ${want.planId} 里没有「托管成功」的记录（${mine.length ? `只有 ${mine.map((r) => r.stateName).join('、')}` : '一条记录都没有'}）：页面只在托管成功的行上给「修改价格」`);
    if (live.length > 1) return conflict(`规格 ${want.skuId} 有 ${live.length} 条托管成功的记录：不知道改哪一条（用 --action records 看，再逐条处理）`);
    if (live[0].targetType === null) return conflict(`记录 ${live[0].recordId} 没有 targetType：页面的修改价格要它（缺少「修改价格参数不完整」）`);
    return { ok: true, record: live[0] };
}

/** The records to withdraw: each asked-for record id (or the SKU's one live record) must be a live (托管成功) record of the plan. */
export function judgeDelegateWithdraw({ plan, rows, want }) {
    if (plan === null) return conflict(`平台没有长周期计划 ${want.planId}（data: null）`);
    if (want.recordIds.length) {
        const found = want.recordIds.map((id) => rows.find((r) => r.recordId === id) ?? null);
        const missing = want.recordIds.filter((id, i) => !found[i]);
        if (missing.length) return conflict(`计划 ${want.planId} 的记录里读不到 ${missing.join('、')}（或不在读到的页内）`);
        const notLive = found.filter((r) => r.state !== 1);
        if (notLive.length) return conflict(`${notLive.map((r) => `${r.recordId}（${r.stateName}）`).join('、')} 不是「托管成功」：页面只在托管成功的行上给「撤销托管」`);
        return { ok: true, records: found };
    }
    const live = recordsOfTarget(rows, want.skuId).filter((r) => r.state === 1);
    if (!live.length) return conflict(`规格 ${want.skuId} 在计划 ${want.planId} 里没有「托管成功」的记录：没有可撤销的托管`);
    if (live.length > 1) return conflict(`规格 ${want.skuId} 有 ${live.length} 条托管成功的记录：用 --record-id 指定要撤销的记录`);
    return { ok: true, records: live };
}

// ── answers of the writes ──

/**
 * `POST delegate/withdraw` answers `data` with successCount / failureCount (the page reads `data.data ?? data`); one record succeeded only when successCount is 1. Returns the platform's
 * "no" in words, or null when it says yes (or says nothing: the read-back decides).
 */
export function withdrawRefusal(data) {
    const d = isObject(data) && isObject(data.data) ? data.data : data;
    if (!isObject(d)) return null;
    const ok = d.successCount;
    const bad = d.failureCount;
    if (typeof bad === 'number' && bad > 0) return `撤销托管：成功 ${typeof ok === 'number' ? ok : '?'}、失败 ${bad}`;
    if (typeof ok === 'number' && ok < 1) return `撤销托管：成功 ${ok}`;
    return null;
}

/** `POST delegate/price/edit` answers `data` with failureCount and failureReasons (an object of texts): a failure is the first non-empty reason, in the platform's words. */
export function priceEditRefusal(data) {
    if (!isObject(data)) return null;
    if (!(typeof data.failureCount === 'number' && data.failureCount > 0)) return null;
    const reasons = isObject(data.failureReasons) ? Object.values(data.failureReasons).filter((s) => typeof s === 'string' && s.trim()) : [];
    return reasons[0]?.trim() || '部分价格修改失败（平台没有给原因）';
}

/** The comparison terms of a record: whether it is hosted, and its presets in 分 (the record's prices are 元 per the page code; a different unit shows as a mismatch, not a success). */
export function observedRecord(row) {
    if (!row) return { hosted: false };
    const out = { hosted: row.state === 1 };
    if (row.presetPromotionPrice !== null) out.presetPromotionFen = yuanNumberToFen(row.presetPromotionPrice);
    if (row.presetDetailPrice !== null) out.presetDetailFen = yuanNumberToFen(row.presetDetailPrice);
    return out;
}
