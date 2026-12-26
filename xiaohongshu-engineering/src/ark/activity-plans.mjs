// 营销活动 beyond the activity list: 我的待办, 推荐报名 and 大促长周期报名 (the platform calls a long-term plan a "delegate"
// plan). Request builders and row shapes; pure — no browser, no network. Every request here copies one the pages really sent
// (captured 2026-09-29: /app-promotion/activity and /app-promotion/activity/long-term-signup/{plan}, docs/VALIDATION.md §二十三).
//
// What the platform does that a caller must not be fooled by (each was probed with a read, on the real platform):
//   * an UNKNOWN plan id is answered `ok` with `data: null` by delegate/info/detail, and `ok` with `{ total: 0, items: [] }` by
//     delegate/plan/pool-item — an empty list, not an error — while sign/check answers it with an error ("未查询到当前计划").
//     So the plan is read FIRST, and a null plan is NOT_FOUND; the item list is only asked for a plan that exists;
//   * these APIs spell their fields in camelCase (planId, itemId, skuList, signUp) unlike the sub-activity pool (snake_case),
//     and the protocol check is spelled "protocal" in its path — copied as it is;
//   * money is in 元 — pool-item's `price` is a text "起~止" (checked against the item list: ×100 = 分), an SKU's `price` a text
//     as well; `enroll_end_time` of a todo is unix MILLISECONDS, a timeline's subActivity times are unix seconds.

import { XhsError, usageError } from '../errors.mjs';

export const PLAN_PATHS = Object.freeze({
    todolist: 'edith:/campaign/seller/todolist',
    recommended: 'edith:/campaign/recommend/activitylist/arkmain',
    planDetail: 'edith:/campaign/delegate/info/detail',
    protocolCheck: 'edith:/campaign/delegate/protocal/sign/check',
    planPool: 'edith:/campaign/delegate/plan/pool-item',
});

/** A plan id is a number (the pages send it as one). Digits only, so nothing else can ride in a body. */
export function assertPlanId(value, name = 'plan-id') {
    const text = String(value ?? '').trim();
    if (!/^\d{1,15}$/.test(text)) throw usageError(`--${name} must be a plan number such as 700123 (digits only), got "${text.slice(0, 40)}"`);
    const n = Number(text);
    if (n <= 0) throw usageError(`--${name} must be a positive plan number`);
    return n;
}

/** The bodies as the pages send them (key order and all). The todo list takes an empty object; the recommended list takes no body at all. */
export const todoBody = () => ({});
export const planDetailBody = (planId) => ({ planId, needProtocol: true });
export const protocolCheckBody = (planId) => ({ planId });
/** sceneType 1 is the only value the page was seen to send (the registrable items). */
export const planPoolBody = ({ planId, page, perPage }) => ({ planId, page, perPage, sceneType: 1 });

const pick = (row, fields) => {
    const out = {};
    for (const k of fields) if (row && row[k] !== undefined) out[k] = row[k];
    return out;
};

const listAt = (data, field, name) => {
    if (data === null || data === undefined || typeof data !== 'object' || !Array.isArray(data[field])) {
        throw new XhsError('SCHEMA_MISMATCH', `${name} answer has no "${field}" list; nothing was returned`,
            { hint: 'The response shape may have changed — capture the page and compare. (The empty answer of this list has never been seen, so a missing list is not read as empty.)' });
    }
    return data[field];
};

/** seller/todolist → the todos: activity_id, activity_name, pending_enroll_count, enroll_end_time (unix ms), sub_activity_ids (as sent), title, desc. */
export function todoRows(data, name = 'the todo list') {
    return listAt(data, 'data', name).map((t) => pick(t, ['activity_id', 'activity_name', 'pending_enroll_count', 'enroll_end_time', 'sub_activity_ids', 'title', 'desc']));
}

/** recommend/activitylist/arkmain → the recommended activities: delegate_plan_id (0 when it is not a long-term plan), title, desc, benefit, link. */
export function recommendedRows(data, name = 'the recommended list') {
    return listAt(data, 'activities', name).map((a) => pick(a, ['delegate_plan_id', 'title', 'desc', 'benefit', 'link']));
}

const TIMELINE_FIELDS = ['activityShowName', 'activityShowStartTime', 'activityShowEndTime', 'subActivityId'];

/**
 * The plan in a delegate/info/detail ANSWER — the whole body, not its `data` — or null when the platform has none under that id.
 * It says "no such plan" in one way only: an explicit `data: null` (probed). A body with no `data` field at all is a changed
 * answer and is refused as one (SCHEMA_MISMATCH); it must never be read as "no such plan", or a broken answer would look like
 * an id that does not exist. The rules text (`detail`, HTML) is left out of planRow; --raw returns the plan whole.
 */
export function planFromAnswer(body, planId, name = 'the plan detail') {
    if (body === null || body === undefined || typeof body !== 'object' || Array.isArray(body)) {
        throw new XhsError('SCHEMA_MISMATCH', `${name} answered without a JSON object; nothing was returned`, { hint: 'The response shape may have changed.' });
    }
    if (!Object.prototype.hasOwnProperty.call(body, 'data') || body.data === undefined) {
        throw new XhsError('SCHEMA_MISMATCH', `${name} answer has no "data" field; only an explicit data: null means "no such plan", a missing field is a changed answer`,
            { hint: 'The response shape may have changed — capture the page and compare. Nothing was returned.' });
    }
    const data = body.data;
    if (data === null) return null;
    if (typeof data !== 'object' || Array.isArray(data)) throw new XhsError('SCHEMA_MISMATCH', `${name} is not an object; nothing was returned`, { hint: 'The response shape may have changed.' });
    if (data.id !== planId) throw new XhsError('SCHEMA_MISMATCH', `${name} answered for plan ${data.id ?? '(no id)'}, not the plan asked for (${planId}); nothing was returned`);
    return data;
}

export function planRow(p) {
    return {
        ...pick(p, ['id', 'planName', 'planDesc', 'planState', 'requireProtocol', 'canEnroll', 'showPoolId', 'submitPoolId', 'itemPoolId', 'protocolContent']),
        timelineConfigs: (Array.isArray(p.timelineConfigs) ? p.timelineConfigs : []).map((t) => ({ ...pick(t, TIMELINE_FIELDS), subActivity: pick(t.subActivity, ['startTime', 'endTime']) })),
    };
}

/** delegate/protocal/sign/check → { signed, url }. `signed` must be a boolean: anything else is a changed answer, not "not signed". */
export function protocolRow(data, name = 'the protocol check') {
    if (data === null || data === undefined || typeof data !== 'object' || typeof data.signed !== 'boolean') {
        throw new XhsError('SCHEMA_MISMATCH', `${name} answered without a boolean "signed"; nothing was returned`, { hint: 'The response shape may have changed.' });
    }
    return { signed: data.signed, url: typeof data.content === 'string' && data.content !== '' ? data.content : null };
}

/** An item the plan offers: names as the platform sends them (camelCase); prices are 元 text; images left out. */
export function planItemRow(i) {
    return {
        ...pick(i, ['itemId', 'itemName', 'price', 'stock', 'itemStatus', 'firstCategoryName', 'secondCategoryName']),
        ...(Array.isArray(i?.skuList) ? { skuList: i.skuList.map((s) => pick(s, ['skuId', 'skuName', 'price', 'stock', 'signUp'])) } : {}),
    };
}

export const PLAN_UNITS = Object.freeze({
    amounts: '元',
    fields: 'price (text like "129~159" on items, text like "129" on SKUs)',
    time: 'todo enroll_end_time: unix milliseconds; timeline subActivity startTime/endTime: unix seconds; activityShow*Time: text as displayed',
});
