// 定向计划 (买手 → 商品合作 → 定向计划; 创建页 /app-distribution/plan/create?type=direct&handleType=create, 列表 /app-distribution/create-promotion?type=direct) of the frontend
// ark-distribution (md5, launcher 4.1.3, src/sign.mjs): the plan group a seller makes for designated buyers — a name, 1..200 buyers, a window and 1..80 items with a commission each.
// Pure: the requests the page sends (page code, index.146d73ee.js of app 1.10.67, identical in 1.10.69), the page's own checks with its own words, a strict reading of each answer
// and the judgement of a read-back. The spec read from the bundle is in the evidence directory (specs-round22/direct-plan.md).
//
// What a caller must know:
//   * the wire is snake_case (the page's `transform`) and the page asks two base paths of one host: /api/edith/… (with Authorization) and /app_api/edith/… (without) — each endpoint
//     is asked on the path the page uses;
//   * commission: every write sends a PERCENT TEXT ("12.5", the page's String(number)); an answer's `rate` is the same number in BASIS POINTS as text ("1250") and `percent_rate` the
//     one-decimal text — read live 2026-10-16 on the six plans of the account, both agree on every row. The page's input has one decimal, minimum 1 for an account on the new
//     commission rules (commoncheck/byuser commission_rate) else 0, maximum 80;
//   * create, batch_create_plan and batch_update_plan answer a TASK ID only; the page then reads get_task every 1000 ms until its status is 2 (all done), 3 (part done: the page
//     toasts a failure, the plan exists in part), 4 (failed) or 5 (timed out). create answers no group id: the new group is found by its name in query_group_list;
//   * stop / delete are update_group with plan_status 3 / 4 — the page offers 终止 for 待开始 and 推广中 groups and 删除 only for 已结束 / 已关闭 ones; no call re-opens a group;
//   * reads (probed 2026-10-16, HTTP, the six running plans of the account were only READ): query_group_list {total, plan_group_infos[]} (the list is present as [] when total is 0),
//     query_group {data: null} for an unknown group, query_plan_list {result:{success}, total, plan_infos[]}, get_task {data: null} for an unknown task, distributors/list an ARRAY
//     ([] for an unknown id), distributor/search an array or code 50070001 "未找到该主播，请检查姓名是否正确", the picker's rows carry no validate_info unless the item is not selectable;
//   * the buyers of a group are THIRD-PARTY individuals (nickname, avatar, fans): their ids are counted and compared by a digest, never printed — --raw only.
//
// Exclusive coupons (专属券, batch-create-coupons) are built for ONE item at a time, in the one shape captured from the page (2026-11-27, see couponBody below); operate/coupon (editing or
// ending a coupon) and coupons inside plan_infos are not.
// Not built (each is its own agreement): operate/coupon, 锁价锁库存 (lock_tag), 口播亮点 (selling_point),
// 运费宝 (carriage_insurance enable / disable — it costs money per order), save_seller_view_to_expire_group, the coupon templates, the Excel import. The guard (src/write-guard.mjs)
// refuses a body that carries any of their keys.

import { createHash } from 'node:crypto';
import { XhsError, usageError } from '../errors.mjs';
import { beijingDayStart, beijingTimeMs, isCalendarDate, todayInShanghai } from '../dates.mjs';
import { BUYER_APP } from './buyer-coop.mjs';

const changed = (message) => new XhsError('SCHEMA_MISMATCH', message, { hint: 'The response shape may have changed — capture the page and compare. Nothing was returned.' });
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const wholeNumber = (v) => typeof v === 'number' && Number.isInteger(v);
const nonEmptyText = (v) => typeof v === 'string' && v !== '';

export const DIRECT_APP = BUYER_APP;

/** The endpoints, each on the base path the page names. */
export const DIRECT_PATHS = Object.freeze({
    create: '/api/edith/distribution/plans/create_group_with_plan',
    updateGroup: '/api/edith/distribution/plans/update_group',
    itemsAdd: '/app_api/edith/distribution/plans/batch_create_plan',
    itemsUpdate: '/app_api/edith/distribution/plans/batch_update_plan',
    groupList: '/api/edith/distribution/plans/query_group_list',
    group: '/api/edith/distribution/plans/query_group',
    planList: '/app_api/edith/distribution/plans/query_plan_list',
    task: '/app_api/edith/distribution/plans/get_task',
    buyersById: '/api/edith/distributors/list',
    buyerSearch: '/api/edith/distributor/search',
    picker: '/app_api/edith/buyer/ark/plans/query_seller_item_list',
    groupBuyers: '/api/edith/distribution/plans/query_plan_group_distributor_list',
    // 专属券设置 → 确认: the page asks it on /api/edith/ (with Authorization), not /app_api/ (captured 2026-11-27)
    coupons: '/api/edith/distribution/plans/batch-create-coupons',
});

/** The registered writes (src/write-guard.mjs), one per page action. */
export const DIRECT_WRITES = Object.freeze({
    create: 'direct.plan.create',
    update: 'direct.plan.group.update',
    stop: 'direct.plan.group.stop',
    delete: 'direct.plan.group.delete',
    'item-add': 'direct.plan.items.add',
    'item-rate': 'direct.plan.items.rate',
    'item-remove': 'direct.plan.items.remove',
    coupon: 'direct.plan.coupon.create',
});

/** 3000-01-01 00:00:00 Beijing: the page's 长期有效 end (page code @1604896). */
export const LONG_TERM_END_MS = 32503651200000;
export const PLAN_TYPE = 3;
export const BUSINESS_CODE = 5;
export const NAME_MAX = 35;
export const BUYERS_MAX = 200;
export const ITEMS_MAX = 80;
export const RATE_MAX = 80;
export const GROUP_PAGE_SIZE = 20;
export const PLAN_PAGE_SIZE = 100;

/** A group's status (page code @144288) and the page's labels. */
export const GROUP_STATUS = Object.freeze({ 1: 'Ready', 2: 'Doing', 3: 'Finished', 4: 'Deleted', 5: 'Paused' });
export const GROUP_STATUS_LABELS = Object.freeze({ 1: '待开始', 2: '推广中', 3: '已结束', 4: '已删除', 5: '已关闭' });
export const STATUS_FINISHED = 3;
export const STATUS_CLOSED = 5;
export const STATUS_DELETED = 4;
/** The list filter's choices (the page's tabs: 全部 is no filter). */
export const STATUS_OPTIONS = Object.freeze({ ready: 1, doing: 2, finished: 3, closed: 5 });
/** A group's / an item's lock status (page code @121366). */
export const LOCK_STATUS = Object.freeze({ 1: 'LOCKING', 2: 'PRE_LOCKING', 3: 'NON_LOCKABLE', 4: 'LOCKABLE', 5: 'LOCKED_OVER' });
/** The task's status (page code @1600761). */
export const TASK_STATUS = Object.freeze({ 0: 'NOT_EXECUTE', 1: 'EXECUTING', 2: 'ALL_SUCCESS', 3: 'PART_SUCCESS', 4: 'FAIL', 5: 'TIME_OUT' });

const ID24 = /^[A-Za-z0-9]{24}$/;
/** An id of the platform (group, plan, item, buyer): 24 letters or digits on every id seen. */
export const isId = (v) => typeof v === 'string' && ID24.test(v);

// ════════ the inputs, with the page's own words ════════

/** 计划名称: the page's rule is a non-empty text of at most 35 UTF-16 units; a blank one is refused here too (the page lets it through). Trimmed. */
export function checkPlanName(text) {
    const name = String(text ?? '').trim();
    if (name === '') throw usageError('请填写计划名称 (--name)');
    if (name.length > NAME_MAX) throw usageError(`计划名称不能超过${NAME_MAX}个字 (the name has ${name.length})`);
    if (/[\u0000-\u001f\u007f]/.test(name)) throw usageError('the plan name carries a control character');
    return name;
}

/** 定向买手: 1..200 user ids of 24 letters or digits, none twice. The ids come from the buyer search (`xhs direct-plans --find-buyer … --raw`). */
export function checkBuyerIds(values) {
    const ids = (values ?? []).map((v) => String(v).trim()).filter(Boolean);
    if (ids.length === 0) throw usageError('请添加定向买手 (--buyer-id <userId,userId,…>; "xhs direct-plans --find-buyer <昵称或小红书ID> --raw" finds a buyer\'s id)');
    if (ids.length > BUYERS_MAX) throw usageError(`单个定向计划最多添加${BUYERS_MAX}个买手，请减少再试 (got ${ids.length})`);
    const bad = ids.find((id) => !isId(id));
    if (bad !== undefined) throw usageError(`--buyer-id "${bad}": a buyer's user id is 24 letters or digits`);
    const twice = ids.find((id, i) => ids.indexOf(id) !== i);
    if (twice !== undefined) throw usageError(`--buyer-id lists "${twice}" twice`);
    return ids;
}

/** 推广佣金率 as the page's input takes it: a percentage with at most one decimal, above 0 (a zero is refused: 最低佣金率不能为0) and at most 80. Returned as the page sends it, String(number). */
export function checkRate(text) {
    const s = String(text ?? '').trim();
    if (!/^\d{1,3}(\.\d)?$/.test(s)) throw usageError(`推广佣金率 "${s}": a percentage with at most one decimal (the page's input has precision 1), for example 12 or 12.5`);
    const n = Number(s);
    if (n === 0) throw usageError('最低佣金率不能为0');
    if (n > RATE_MAX) throw usageError(`最高佣金率不得高于${RATE_MAX}%`);
    return String(n);
}

/** The rate in basis points, the unit of an answer's `rate`. */
export const rateToBasisPoints = (rate) => Math.round(Number(rate) * 100);

/**
 * The items: `<itemId>:<rate>` each (with a rate) or `<itemId>` (withRate false), 1..80, none twice.
 * @returns {{ itemId: string, rate?: string }[]}
 */
export function parseItemSpecs(values, { withRate = true, max = ITEMS_MAX } = {}) {
    const entries = (values ?? []).map((v) => String(v).trim()).filter(Boolean);
    if (entries.length === 0) throw usageError(withRate ? '请添加商品！ (--item <itemId>:<rate>,<itemId>:<rate>,…)' : '请选择商品 (--item <itemId>,<itemId>,…)');
    if (entries.length > max) throw usageError(`商品数量超出上限: at most ${max} items (got ${entries.length})`);
    const seen = new Set();
    return entries.map((entry) => {
        const parts = entry.split(':');
        const [itemId, rate] = parts;
        if (parts.length > (withRate ? 2 : 1)) throw usageError(`--item "${entry}": write ${withRate ? '<itemId>:<rate>' : 'the item id alone'}`);
        if (!isId(itemId)) throw usageError(`--item "${entry}": an item id is 24 letters or digits`);
        if (withRate && rate === undefined) throw usageError(`--item "${entry}": give the commission (the page's new row starts at the lowest legal rate; this tool always sends an explicit one): <itemId>:<rate>`);
        if (seen.has(itemId)) throw usageError(`商品已被添加在当前计划中: --item lists ${itemId} twice`);
        seen.add(itemId);
        return withRate ? { itemId, rate: checkRate(rate) } : { itemId };
    });
}

function timeOf(text, edge, flag) {
    const t = String(text ?? '').trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(t)) {
        if (!isCalendarDate(t)) throw usageError(`--${flag} "${t}" is not a day that exists`);
        return beijingTimeMs(`${t} ${edge === 'start' ? '00:00:00' : '23:59:59'}`);
    }
    const ms = beijingTimeMs(t);
    if (ms === null) throw usageError(`--${flag} "${t}": write "YYYY-MM-DD HH:mm:ss" (Beijing time) or a day YYYY-MM-DD (a start is its 00:00:00, an end its 23:59:59)`);
    return ms;
}

/** The page's window rules, in its order and words (page code @185141). */
function windowRules({ startMs, endMs, nowMs }) {
    if (startMs === endMs) throw usageError('推广开始时间与结束时间不能相同');
    if (endMs < startMs) throw usageError('推广结束时间不能早于开始时间');
    if (endMs < nowMs) throw usageError('推广结束时间不能早于当前时间');
}

/**
 * 推广时间 of a new plan: 长期有效 (the default, like the page) starts now at second precision and ends at LONG_TERM_END_MS; 指定时间 needs both ends. The page's date picker offers
 * no day before today, so a start before today (Beijing) is refused.
 * @returns {{ longTerm: boolean, startMs: number, endMs: number }}
 */
export function parseWindow({ longTerm = false, start, end } = {}, nowMs) {
    const given = start !== undefined || end !== undefined;
    if (longTerm && given) throw usageError('--long-term is the 长期有效 window: give it alone, or --start and --end');
    if (!given) return { longTerm: true, startMs: Math.floor(nowMs / 1000) * 1000, endMs: LONG_TERM_END_MS };
    if (start === undefined || end === undefined) throw usageError('请完善推广时间: give both --start and --end (or --long-term)');
    const startMs = timeOf(start, 'start', 'start');
    const endMs = timeOf(end, 'end', 'end');
    windowRules({ startMs, endMs, nowMs });
    if (startMs < beijingDayStart(todayInShanghai(new Date(nowMs)))) throw usageError('--start is before today: the page\'s date picker offers no earlier day');
    return { longTerm: endMs === LONG_TERM_END_MS, startMs, endMs };
}

/**
 * The window of an edit: what was not given stays as the group has it. --long-term sets the end to LONG_TERM_END_MS; a given start or end is checked like a new plan's.
 * @returns {{ startMs: number, endMs: number, startChanged: boolean, endChanged: boolean }}
 */
export function changeWindow({ longTerm = false, start, end } = {}, current, nowMs) {
    if (longTerm && (start !== undefined || end !== undefined)) throw usageError('--long-term is the 长期有效 window: give it alone, or --start / --end');
    const startMs = start === undefined ? current.startTime : timeOf(start, 'start', 'start');
    const endMs = longTerm ? LONG_TERM_END_MS : end === undefined ? current.endTime : timeOf(end, 'end', 'end');
    const startChanged = startMs !== current.startTime;
    const endChanged = endMs !== current.endTime;
    if (startChanged || endChanged) windowRules({ startMs, endMs, nowMs });
    if (startChanged && startMs < beijingDayStart(todayInShanghai(new Date(nowMs)))) throw usageError('--start is before today: the page\'s date picker offers no earlier day');
    return { startMs, endMs, startChanged, endChanged };
}

/** A short fingerprint of a list of ids (sorted): the third-party ids of a group's buyers are compared by it and never printed. */
export const digestOf = (ids) => `sha1:${createHash('sha1').update([...ids].sort().join(',')).digest('hex').slice(0, 10)}`;

/** Beijing time text of epoch milliseconds, or 长期有效 for the page's sentinel. */
export function windowText(ms) {
    if (!Number.isFinite(ms)) return null;
    if (ms === LONG_TERM_END_MS) return '长期有效 (3000-01-01 00:00:00)';
    return new Date(ms + 8 * 3_600_000).toISOString().replace('T', ' ').slice(0, 19);
}

// ════════ the requests ════════

/** create_group_with_plan, key order as the page builds it (page code @231598): group_info {name, distributor_ids, start_time, end_time, plan_type, business_code}, plan_infos [{distributor_rate, item_id}]. */
export const createBody = ({ name, buyerIds, startMs, endMs, items }) => ({
    group_info: { name, distributor_ids: [...buyerIds], start_time: startMs, end_time: endMs, plan_type: PLAN_TYPE, business_code: BUSINESS_CODE },
    plan_infos: items.map((i) => ({ distributor_rate: i.rate, item_id: i.itemId })),
});

/** update_group, the header's 保存 (page code @191188): all five fields, as the page sends them. */
export const updateGroupBody = ({ groupId, name, buyerIds, startMs, endMs }) => ({
    group_info: { name, distributor_ids: buyerIds === null ? null : [...buyerIds], end_time: endMs, start_time: startMs, group_id: groupId },
});

/** update_group, 终止 (plan_status 3) and 删除 (plan_status 4) (page code @166347). */
export const groupStateBody = ({ groupId, status }) => ({ group_info: { group_id: groupId, plan_status: status } });

/** batch_create_plan, 添加商品 (page code @226660): group_id, plan_infos [{item_id, distributor_rate}]. */
export const itemsAddBody = ({ groupId, items }) => ({ group_id: groupId, plan_infos: items.map((i) => ({ item_id: i.itemId, distributor_rate: i.rate })) });

/** batch_update_plan, 设置佣金率 (page code @225362): group_id, plan_infos [{distributor_rate, plan_id, item_id}]. */
export const itemsRateBody = ({ groupId, rows }) => ({ group_id: groupId, plan_infos: rows.map((r) => ({ distributor_rate: r.rate, plan_id: r.planId, item_id: r.itemId })) });

/** batch_update_plan, 删除商品 (plan_status 4 per row, page code @223930 family): group_id, plan_infos [{plan_id, plan_status, item_id}]. */
export const itemsRemoveBody = ({ groupId, rows }) => ({ group_id: groupId, plan_infos: rows.map((r) => ({ plan_id: r.planId, plan_status: STATUS_DELETED, item_id: r.itemId })) });

// the reads, as the page builds them (key order: page code @165643, @232901, @123743)
export const groupListQuery = ({ page = 1, limit = GROUP_PAGE_SIZE, name, status, nick, itemId } = {}) => ({
    ...(itemId ? { target_id: itemId } : {}), ...(name ? { name_key_word: name } : {}), ...(status !== undefined ? { plan_status: status } : {}),
    ...(nick ? { nick_key_word: nick } : {}), limit, page,
});
export const groupQuery = (groupId) => ({ group_id: groupId });
export const planListBody = ({ groupId, page = 1, limit = PLAN_PAGE_SIZE }) => ({ group_id: groupId, page, limit, plan_type: PLAN_TYPE });
export const taskQuery = (taskId) => ({ task_id: taskId });
/** The paged buyers of a group (the 买手信息 drawer, 20 a page): { total, distributor_infos } — read live 2026-10-19 on a real group. */
export const groupBuyersQuery = (groupId, { page = 1, limit = 20 } = {}) => ({ group_id: groupId, page, limit });
export const buyersByIdBody = (ids) => ({ user_ids: [...ids] });
export const buyerSearchBody = (text) => ({ query: text });
/** The 添加商品 picker's search: one item by id (page default: on-shelf items), for these buyers and this window — the platform decides what is selectable for them. */
export const pickerBody = ({ keyWord = '', page = 1, limit = 50, buyerIds, startMs, endMs, groupId }) => ({
    key_word: keyWord, page, limit,
    param: { distributor_ids: [...buyerIds], start_time: startMs, end_time: endMs, plan_type: PLAN_TYPE, ...(groupId ? { group_id: groupId } : {}) },
    buyable: true,
});

// ════════ the guard's checks (src/write-guard.mjs): the page's body shape, nothing more ════════

function exactKeys(obj, keys, label) {
    if (!isObject(obj)) return `${label} must be an object`;
    const got = Object.keys(obj);
    const stray = got.filter((k) => !keys.includes(k));
    if (stray.length) return `${label} carries ${stray.join(', ')}, which this tool's request does not have (a coupon is its own write, direct-plan --action coupon; lock tags, selling points and carriage insurance are not built)`;
    const missing = keys.filter((k) => !got.includes(k));
    return missing.length ? `${label} lacks ${missing.join(', ')}` : null;
}

const nameProblem = (v) => {
    if (typeof v !== 'string' || v.trim() === '') return '请填写计划名称: name must be a non-blank text';
    return v.length > NAME_MAX ? `计划名称不能超过${NAME_MAX}个字 (name has ${v.length})` : null;
};
const buyersProblem = (v) => {
    if (!Array.isArray(v) || v.length === 0) return '请添加定向买手: distributor_ids must be a non-empty list';
    if (v.length > BUYERS_MAX) return `单个定向计划最多添加${BUYERS_MAX}个买手 (got ${v.length})`;
    if (!v.every(isId)) return 'distributor_ids must be 24-character user ids';
    return new Set(v).size === v.length ? null : 'distributor_ids lists a buyer twice';
};
const timeProblem = (start, end) => {
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start <= 0 || end <= 0) return 'start_time and end_time must be epoch milliseconds';
    return start < end ? null : 'start_time must be before end_time (推广开始时间与结束时间不能相同 / 推广结束时间不能早于开始时间)';
};
const groupIdProblem = (v) => (isId(v) ? null : 'group_id must be a group id of 24 letters or digits');
const rateProblem = (v) => (typeof v === 'string' && /^(0|[1-9]\d?)(\.\d)?$/.test(v) && Number(v) > 0 && Number(v) <= RATE_MAX
    ? null : `distributor_rate must be a percent text with at most one decimal, above 0 and at most ${RATE_MAX} (got ${JSON.stringify(v)})`);
const itemIdProblem = (v) => (isId(v) ? null : 'item_id must be an item id of 24 letters or digits');

/** A list of rows with exactly `keys`, 1..80, whose `uniqueBy` fields are not repeated, each passing `rowCheck`. */
function rowsProblem(rows, keys, rowCheck, uniqueBy, label = 'plan_infos') {
    if (!Array.isArray(rows) || rows.length === 0) return `${label} must be a non-empty list (请添加商品！)`;
    if (rows.length > ITEMS_MAX) return `${label} has ${rows.length} rows; at most ${ITEMS_MAX} (商品数量超出上限)`;
    for (const [i, r] of rows.entries()) {
        const p = exactKeys(r, keys, `${label}[${i}]`) ?? rowCheck(r);
        if (p) return p;
    }
    for (const k of uniqueBy) if (new Set(rows.map((r) => r[k])).size !== rows.length) return `${label} lists a ${k} twice`;
    return null;
}

/** create_group_with_plan: the body createBody builds. */
export function createProblem(b) {
    const top = exactKeys(b, ['group_info', 'plan_infos'], 'the body');
    if (top) return top;
    const g = b.group_info;
    return exactKeys(g, ['name', 'distributor_ids', 'start_time', 'end_time', 'plan_type', 'business_code'], 'group_info')
        ?? nameProblem(g.name) ?? buyersProblem(g.distributor_ids) ?? timeProblem(g.start_time, g.end_time)
        ?? (g.plan_type === PLAN_TYPE ? null : `plan_type must be ${PLAN_TYPE} (定向计划)`)
        ?? (g.business_code === BUSINESS_CODE ? null : `business_code must be ${BUSINESS_CODE}`)
        ?? rowsProblem(b.plan_infos, ['distributor_rate', 'item_id'], (r) => rateProblem(r.distributor_rate) ?? itemIdProblem(r.item_id), ['item_id']);
}

/** update_group as the header's 保存: all five fields. */
export function updateGroupProblem(b) {
    const top = exactKeys(b, ['group_info'], 'the body');
    if (top) return top;
    const g = b.group_info;
    return exactKeys(g, ['name', 'distributor_ids', 'end_time', 'start_time', 'group_id'], 'group_info')
        ?? groupIdProblem(g.group_id) ?? nameProblem(g.name) ?? buyersProblem(g.distributor_ids) ?? timeProblem(g.start_time, g.end_time);
}

/** update_group as 终止 (status 3) or 删除 (status 4): the group id and the status, nothing else. */
export function groupStateProblem(b, status) {
    const top = exactKeys(b, ['group_info'], 'the body');
    if (top) return top;
    const g = b.group_info;
    return exactKeys(g, ['group_id', 'plan_status'], 'group_info') ?? groupIdProblem(g.group_id)
        ?? (g.plan_status === status ? null : `plan_status must be ${status} (${GROUP_STATUS_LABELS[status]}) for this write (got ${JSON.stringify(g.plan_status)})`);
}

/** batch_create_plan: 添加商品. */
export function itemsAddProblem(b) {
    const top = exactKeys(b, ['group_id', 'plan_infos'], 'the body');
    if (top) return top;
    return groupIdProblem(b.group_id) ?? rowsProblem(b.plan_infos, ['item_id', 'distributor_rate'], (r) => itemIdProblem(r.item_id) ?? rateProblem(r.distributor_rate), ['item_id']);
}

/** batch_update_plan: 设置佣金率 — a rate for each row, not a removal and not a selling point. */
export function itemsRateProblem(b) {
    const top = exactKeys(b, ['group_id', 'plan_infos'], 'the body');
    if (top) return top;
    return groupIdProblem(b.group_id) ?? rowsProblem(b.plan_infos, ['distributor_rate', 'plan_id', 'item_id'],
        (r) => rateProblem(r.distributor_rate) ?? (isId(r.plan_id) ? null : 'plan_id must be a plan id of 24 letters or digits') ?? itemIdProblem(r.item_id), ['plan_id', 'item_id']);
}

/** batch_update_plan: 删除商品 — plan_status 4 for each row, nothing else. */
export function itemsRemoveProblem(b) {
    const top = exactKeys(b, ['group_id', 'plan_infos'], 'the body');
    if (top) return top;
    return groupIdProblem(b.group_id) ?? rowsProblem(b.plan_infos, ['plan_id', 'plan_status', 'item_id'],
        (r) => (isId(r.plan_id) ? null : 'plan_id must be a plan id of 24 letters or digits') ?? (r.plan_status === STATUS_DELETED ? null : `plan_status must be ${STATUS_DELETED} (删除商品) (got ${JSON.stringify(r.plan_status)})`) ?? itemIdProblem(r.item_id),
        ['plan_id', 'item_id']);
}

// ════════ the answers ════════

const count = (v, field, what) => {
    if (!wholeNumber(v) || v < 0) throw changed(`${what}: "${field}" is not a row count (${JSON.stringify(v)})`);
    return v;
};
const listOf = (v, field, what) => {
    if (!Array.isArray(v)) throw changed(`${what}: "${field}" is ${v === undefined ? 'absent' : 'not a list'}; a missing list is not an empty result`);
    return v;
};
const otherKeys = (obj, known) => Object.keys(obj).filter((k) => !known.includes(k)).sort();
const textOrNull = (v) => (typeof v === 'string' && v !== '' ? v : null);
const numberOrNull = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** An inner verdict (`result.success`) that is false is the platform's "no", whatever the outer envelope says. */
function innerVerdict(data, what) {
    const v = data.result;
    if (v === undefined) return;
    if (!isObject(v) || typeof v.success !== 'boolean') throw changed(`${what}: data.result carries no boolean success`);
    if (!v.success) {
        const words = [v.message, v.msg].find((w) => typeof w === 'string' && w.trim());
        throw new XhsError('PLATFORM_ERROR', `${what}: the platform answered result.success false (${words ?? v.code ?? 'no words'})`, { hint: 'The outer answer was ok; nothing was returned for it.', platformStated: true });
    }
}

const GROUP_KNOWN = ['group_id', 'name', 'status', 'plan_type', 'start_time', 'end_time', 'distrbutor_infos', 'part_item_infos', 'all_item_num', 'invite_code', 'create_user_id', 'lock_status'];

/** One group: a row of query_group_list, or query_group's plan_group_info. The buyers' avatars are dropped here; their ids and nicknames stay IN MEMORY (the comparisons and the nickname filter) and no command prints them without --raw. */
export function readGroupRow(r, what = 'plan group') {
    if (!isObject(r)) throw changed(`${what}: a row is not an object`);
    if (!isId(r.group_id)) throw changed(`${what}: a row has no group_id`);
    if (typeof r.name !== 'string') throw changed(`${what}: a row has no name`);
    if (!wholeNumber(r.status)) throw changed(`${what}: a row has no status number`);
    for (const k of ['start_time', 'end_time']) if (!wholeNumber(r[k]) || r[k] < 0) throw changed(`${what}: "${k}" is not a time in milliseconds`);
    let buyerIds = null;
    let buyerNicks = null;
    if (r.distrbutor_infos !== undefined) {
        const buyers = listOf(r.distrbutor_infos, 'distrbutor_infos', what).map((b) => {
            if (!isObject(b) || !isId(b.user_id)) throw changed(`${what}: a buyer of distrbutor_infos has no user_id`);
            return b;
        });
        buyerIds = buyers.map((b) => b.user_id);
        buyerNicks = buyers.map((b) => (typeof b.nick_name === 'string' ? b.nick_name : ''));
    }
    let itemsShown = null;
    if (r.part_item_infos !== undefined) {
        itemsShown = listOf(r.part_item_infos, 'part_item_infos', what).map((p) => {
            if (!isObject(p) || !isId(p.item_id)) throw changed(`${what}: an item of part_item_infos has no item_id`);
            return { itemId: p.item_id, name: typeof p.name === 'string' ? p.name : null };
        });
    }
    return {
        groupId: r.group_id, name: r.name, status: r.status, statusName: GROUP_STATUS[r.status] ?? null, statusLabel: GROUP_STATUS_LABELS[r.status] ?? null,
        startTime: r.start_time, endTime: r.end_time, longTerm: r.end_time === LONG_TERM_END_MS,
        buyerIds, buyerNicks, buyerCount: buyerIds === null ? null : buyerIds.length,
        itemCount: wholeNumber(r.all_item_num) ? r.all_item_num : null, itemsShown,
        lockStatus: wholeNumber(r.lock_status) ? r.lock_status : null, planType: wholeNumber(r.plan_type) ? r.plan_type : null,
        byAgent: nonEmptyText(r.create_user_id), inviteCode: textOrNull(r.invite_code),
        otherFields: otherKeys(r, GROUP_KNOWN),
    };
}

/** GET query_group_list → { total, rows }. The list is present as [] when the total is 0 (seen); a missing list next to a total above 0 is a changed answer. */
export function readGroupList(data) {
    const what = '定向计划列表';
    if (!isObject(data)) throw changed(`${what}: the answer's data is not an object`);
    const total = count(data.total, 'total', what);
    const raw = data.plan_group_infos === undefined && total === 0 ? [] : listOf(data.plan_group_infos, 'plan_group_infos', what);
    const rows = raw.map((r) => readGroupRow(r, what));
    return { total, rows, rawRows: raw, otherFields: [...new Set(rows.flatMap((r) => r.otherFields))].sort() };
}

/** GET query_group → { found, group }: `data: null` is the platform's "no such group" (seen), anything else must be plan_group_info. */
export function readGroupHeader(data) {
    const what = '定向计划详情';
    if (data === null) return { found: false, group: null, raw: null };
    if (!isObject(data) || !isObject(data.plan_group_info)) throw changed(`${what}: the answer has no plan_group_info (and is not the platform's null for an unknown group)`);
    return { found: true, group: readGroupRow(data.plan_group_info, what), raw: data.plan_group_info };
}

const PLAN_KNOWN = ['history_online', 'coupons', 'seller_point', 'target_id', 'target_type', 'end_time', 'business_code', 'group_id', 'status', 'seller_id', 'item_info', 'plan_id', 'plan_type', 'rate', 'start_time', 'percent_rate', 'lock_status', 'item_has_contract'];

function basisPoints(v, what) {
    const n = typeof v === 'number' ? v : typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : NaN;
    if (!Number.isSafeInteger(n) || n < 0) throw changed(`${what}: "rate" is not a whole number of basis points (${JSON.stringify(v)})`);
    return n;
}

/** One item row of query_plan_list. `rate` is basis points as text; percent_rate the one-decimal percent text; a pair that disagrees is listed in `problems`. */
export function readPlanRow(r, what = '定向计划商品') {
    if (!isObject(r)) throw changed(`${what}: a row is not an object`);
    if (!isId(r.plan_id)) throw changed(`${what}: a row has no plan_id`);
    // a product the platform has deleted leaves a row without item_info: the page falls back to target_id, and so does this reader (the row is marked)
    const info = isObject(r.item_info) ? r.item_info : {};
    const itemInfoMissing = !isId(info.item_id);
    const itemId = itemInfoMissing ? r.target_id : info.item_id;
    if (!isId(itemId)) throw changed(`${what}: a row has neither item_info.item_id nor a target_id`);
    if (!wholeNumber(r.status)) throw changed(`${what}: a row has no status number`);
    const rateBp = basisPoints(r.rate, what);
    const problems = [];
    let percentRate = null;
    if (r.percent_rate !== undefined) {
        if (typeof r.percent_rate !== 'string' || !/^\d+(\.\d)?$/.test(r.percent_rate)) throw changed(`${what}: "percent_rate" is not a one-decimal percent text (${JSON.stringify(r.percent_rate)})`);
        percentRate = r.percent_rate;
        if (rateToBasisPoints(percentRate) !== rateBp) problems.push(`row ${r.plan_id}: percent_rate ${percentRate} and rate ${rateBp} (basis points) disagree`);
    }
    return {
        planId: r.plan_id, groupId: typeof r.group_id === 'string' ? r.group_id : null, itemId, itemInfoMissing, itemName: typeof info.name === 'string' ? info.name : null, rateBp, percentRate,
        status: r.status, statusName: GROUP_STATUS[r.status] ?? null, lockStatus: wholeNumber(r.lock_status) ? r.lock_status : null,
        couponCount: Array.isArray(r.coupons) ? r.coupons.length : null, hasSellingPoint: nonEmptyText(r.seller_point),
        businessCode: wholeNumber(r.business_code) ? r.business_code : null, planType: wholeNumber(r.plan_type) ? r.plan_type : null,
        buyable: typeof info.buyable === 'boolean' ? info.buyable : null, hasContract: typeof r.item_has_contract === 'boolean' ? r.item_has_contract : null,
        problems, otherFields: otherKeys(r, PLAN_KNOWN),
    };
}

/** POST query_plan_list → { total, rows }: the inner verdict is checked; the list is present as [] for an unknown or empty group (seen), a missing one needs a total of 0. */
export function readPlanList(data) {
    const what = '定向计划商品列表';
    if (!isObject(data)) throw changed(`${what}: the answer's data is not an object`);
    innerVerdict(data, what);
    const total = count(data.total, 'total', what);
    const raw = data.plan_infos === undefined && total === 0 ? [] : listOf(data.plan_infos, 'plan_infos', what);
    const rows = raw.map((r) => readPlanRow(r, what));
    return { total, rows, rawRows: raw, problems: rows.flatMap((r) => r.problems), otherFields: [...new Set(rows.flatMap((r) => r.otherFields))].sort() };
}

/** The task id of a create / batch answer: `task_id` (the wire), or `taskId`. Text or a positive whole number; absent is null. */
export function taskIdOf(data) {
    if (!isObject(data)) return null;
    const v = data.task_id ?? data.taskId;
    if (nonEmptyText(v)) return v;
    return Number.isSafeInteger(v) && v > 0 ? String(v) : null;
}

/** GET get_task → { found: false } for the platform's null, else the task: status 0..5 and the page's texts and counts (the failure file's link is only reported as present). */
export function readTask(data) {
    const what = 'get_task';
    if (data === null) return { found: false };
    if (!isObject(data) || !isObject(data.result)) throw changed(`${what}: the answer has no result object (and is not the platform's null for an unknown task)`);
    const r = data.result;
    if (!wholeNumber(r.status) || !Object.hasOwn(TASK_STATUS, r.status)) throw changed(`${what}: result.status ${JSON.stringify(r.status)} is not one of 0..5`);
    const doing = isObject(r.doing_content) ? r.doing_content : {};
    const done = isObject(r.result_content) ? r.result_content : {};
    return {
        found: true, status: r.status, statusName: TASK_STATUS[r.status], running: r.status === 0 || r.status === 1,
        doingText: textOrNull(doing.alter_msg), resultText: textOrNull(done.result_msg), total: numberOrNull(done.total), failedCount: numberOrNull(done.failed_count),
        failedFile: nonEmptyText(done.failed_file_url), failedFileError: textOrNull(done.failed_file_error_msg),
    };
}

/**
 * Follow a task with reads only, as the page does: wait one interval, read, repeat while the status is 0 or 1. A task the platform says nothing about (null) for `maxMissing` reads
 * in a row ends the wait; so does `maxPolls`. Never sends a write.
 * @param {{ readTask: (id: string) => Promise<*>, taskId: string, sleep: (ms: number) => Promise<void>, maxPolls?: number, intervalMs?: number, maxMissing?: number }} p
 */
export async function followTask({ readTask: read, taskId, sleep, maxPolls = 90, intervalMs = 1000, maxMissing = 10 }) {
    let task = null;
    let missing = 0;
    for (let polls = 1; polls <= maxPolls; polls += 1) {
        await sleep(intervalMs);
        task = readTask(await read(taskId));
        if (!task.found) {
            missing += 1;
            if (missing >= maxMissing) return { task, polls, settled: false };
            continue;
        }
        missing = 0;
        if (!task.running) return { task, polls, settled: true };
    }
    return { task, polls: maxPolls, settled: false };
}

/** What a followed task says: a refusal (status 4, the platform's words), or notes (still running, part done, timed out, no task) that keep the row from being called verified. */
export function taskVerdict(followed) {
    const t = followed?.task;
    if (!t) return { refused: null, notes: ['the task was not followed (no task id in the answer): the plan below is the only evidence'] };
    if (!t.found) return { refused: null, notes: [`the platform answered no task for the id on ${followed.polls} reads (data null): the plan below is the only evidence`] };
    if (!followed.settled) return { refused: null, notes: [`the task was still ${t.statusName} after ${followed.polls} reads: it is not sent again — read the plan again later`] };
    if (t.status === 2) return { refused: null, notes: [] };
    const words = t.resultText ? `: ${t.resultText}` : '';
    if (t.status === 3) {
        return {
            refused: null,
            notes: [`the task finished PART_SUCCESS${t.failedCount !== null && t.total !== null ? ` (${t.failedCount} of ${t.total} failed)` : ''}${words}${t.failedFile ? '; the platform made a failure file (not downloaded)' : ''}${t.failedFileError ? `; ${t.failedFileError}` : ''} — the page shows this as a failure although the plan exists in part`],
        };
    }
    // TIME_OUT says the task did not complete, not that nothing was made: the group list and the plan rows decide, and the operator is told not to send again
    if (t.status === 5) return { refused: null, notes: [`the task finished ${t.statusName}${words} — whether the plan was made or changed is not known; it is not sent again, read it back later`] };
    return { refused: `the task finished ${t.statusName}${words}`, notes: [] };
}

/** distributors/list → the rows (user_id only is kept). The answer IS the array; an unknown id is simply not in it (seen). */
export function readBuyerRows(data, what = '买手') {
    return listOf(data, 'data', what).map((b) => {
        if (!isObject(b) || !isId(b.user_id)) throw changed(`${what}: a row has no user_id`);
        return { userId: b.user_id, fields: Object.keys(b).sort() };
    });
}

/**
 * GET query_plan_group_distributor_list → { total, ids }: the group's own count of its buyers and the user ids on the page asked for. An update re-sends the header's buyers as they were
 * read, so a header that lists fewer than the group has would drop buyers without a word — this count is the second opinion (the page re-sends the header's list too, so a cap is not expected).
 */
export function readGroupBuyers(data, what = '定向计划买手') {
    if (!isObject(data)) throw changed(`${what}: the answer's data is not an object`);
    const total = count(data.total, 'total', what);
    const rows = data.distributor_infos === undefined && total === 0 ? [] : listOf(data.distributor_infos, 'distributor_infos', what);
    const ids = rows.map((b) => {
        if (!isObject(b) || !isId(b.user_id)) throw changed(`${what}: a row has no user_id`);
        return b.user_id;
    });
    return { total, ids };
}

/** The platform's "no such buyer" of distributor/search (HTTP 200, code 50070001, success false, these words: seen 2026-10-16) — the only refusal read as an empty result. */
export const BUYER_SEARCH_REFUSAL = Object.freeze({ code: 50070001, message: '未找到该主播，请检查姓名是否正确', httpStatus: 200 });

/** Ids the answer of distributors/list did not return. */
export const missingBuyers = (requested, rows) => requested.filter((id) => !rows.some((r) => r.userId === id));

const PICK_KNOWN = ['name', 'potential_item', 'buyer_hot_sale', 'price_min', 'item_id', 'image', 'buyable', 'price_max', 'channel_item', 'trending_product', 'target_type', 'category_ids', 'carriage_insurance', 'stock', 'buyer_match_info', 'validate_info'];

/** POST query_seller_item_list → { total, rows }: the item rows with the platform's own eligibility (validate_info appears only on an item that is not selectable, as far as seen). */
export function readPickerPage(data) {
    const what = '添加商品选择器';
    if (!isObject(data)) throw changed(`${what}: the answer's data is not an object`);
    innerVerdict(data, what);
    const total = count(data.total, 'total', what);
    const raw = data.item_infos === undefined && total === 0 ? [] : listOf(data.item_infos, 'item_infos', what);
    const rows = raw.map((r) => {
        if (!isObject(r) || !isId(r.item_id)) throw changed(`${what}: a row has no item_id`);
        let validateMode = null;
        let messages = [];
        if (r.validate_info !== undefined && r.validate_info !== null) {
            const v = r.validate_info;
            if (!isObject(v) || !wholeNumber(v.validate_mode)) throw changed(`${what}: a row's validate_info carries no validate_mode number`);
            validateMode = v.validate_mode;
            messages = [...new Set([...(Array.isArray(v.long_msgs) ? v.long_msgs : []), ...(Array.isArray(v.short_msgs) ? v.short_msgs : [])].filter(nonEmptyText))];
        }
        return { itemId: r.item_id, name: typeof r.name === 'string' ? r.name : null, buyable: typeof r.buyable === 'boolean' ? r.buyable : null, validateMode, messages, otherFields: otherKeys(r, PICK_KNOWN) };
    });
    return { total, rows, otherFields: [...new Set(rows.flatMap((r) => r.otherFields))].sort() };
}

/** May the picker's row for `itemId` be added (validate_mode 2 is not selectable, page code @1951295)? A row the picker does not return is not selectable either. */
export function pickerVerdict(itemId, rows) {
    const row = rows.find((r) => r.itemId === itemId);
    if (!row) return { ok: false, why: 'the 添加商品 picker (on-shelf items) does not offer it for these buyers and this window: not on shelf, not an item of this account, or not found' };
    if (row.buyable === false) return { ok: false, why: '该商品未上架' };
    if (row.validateMode === 2) return { ok: false, why: `the picker marks it not selectable (validate_mode 2)${row.messages.length ? `: ${row.messages.join('；')}` : ''}` };
    return { ok: true, warnings: row.messages };
}

// ════════ what the page itself refuses on an existing group ════════

/** 编辑计划 is offered for 待开始 and 推广中 groups only (page code @170813). */
export function editConflict(group) {
    if (group.status === 1 || group.status === 2) return null;
    return `the group is ${group.statusLabel ?? `status ${group.status}`}: the page offers 编辑计划 only for 待开始 and 推广中 groups`;
}

/** The header of a locked group: the buyers and the start cannot be edited and the end only moves later (page code @188183, @190836). */
export function lockedHeaderConflict(group, { buyersChanged, startChanged, endMs }) {
    if (group.lockStatus !== 1 && group.lockStatus !== 2) return null;
    if (buyersChanged) return `the group has 锁价锁库存 (lock status ${LOCK_STATUS[group.lockStatus]}): its buyers cannot be edited`;
    if (startChanged) return `the group has 锁价锁库存 (lock status ${LOCK_STATUS[group.lockStatus]}): its start time cannot be edited`;
    if (endMs < group.endTime) return `the group has 锁价锁库存 (lock status ${LOCK_STATUS[group.lockStatus]}): its end time can only move later`;
    return null;
}

/** 终止 is offered for 待开始 and 推广中 groups, and is disabled while the lock is in force (lock status 1; page code @173149, @173568). */
export function stopConflict(group) {
    if (group.status !== 1 && group.status !== 2) return `the group is ${group.statusLabel ?? `status ${group.status}`}: the page offers 终止 only for 待开始 and 推广中 groups`;
    if (group.lockStatus === 1) return '计划中包含锁价锁库存商品，锁定结束前您不可终止该计划 (lock status LOCKING)';
    return null;
}

/** 删除 is offered for 已结束 and 已关闭 groups only (page code @173907). */
export function deleteConflict(group) {
    if (group.status === 3 || group.status === 5) return null;
    return `the group is ${group.statusLabel ?? `status ${group.status}`}: the page offers 删除 only for 已结束 and 已关闭 groups${group.status === 1 || group.status === 2 ? ' — stop it first (direct-plan --action stop)' : ''}`;
}

/** A locked item cannot be deleted from its plan (page code @148229): lock status 1, 2 or 5. */
export const itemLocked = (row) => row.lockStatus === 1 || row.lockStatus === 2 || row.lockStatus === 5;

// ════════ what was asked, what was read back ════════

/** The flat object a read-back is compared with: the group's header and the live (not deleted) item rows. */
export function observedState({ group, plans, wantItems = [] }) {
    const out = {};
    if (group) {
        out.name = group.name;
        if (group.planType !== null) out.planType = group.planType;
        if (group.buyerIds !== null) { out.buyerCount = group.buyerIds.length; out.buyersDigest = digestOf(group.buyerIds); }
        out.startTime = group.startTime;
        out.endTime = group.endTime;
        out.status = group.status;
    }
    if (plans) {
        const live = plans.filter((p) => p.status !== STATUS_DELETED);
        out.itemIds = live.map((p) => p.itemId).sort();
        const codes = [...new Set(live.map((p) => p.businessCode))];
        if (live.length > 0 && !codes.includes(null)) out.businessCode = codes.length === 1 ? codes[0] : 'mixed';
        for (const p of live) out[`rate:${p.itemId}`] = p.rateBp;
        for (const id of wantItems) out[`item:${id}`] = live.some((p) => p.itemId === id) ? 'present' : 'absent';
    }
    return out;
}

const canon = (v) => (Array.isArray(v) ? v.map(canon) : isObject(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])])) : v);
/** Two observed states are the same state: the keys are rows, and the platform's order of rows (ties especially) is not a difference. */
export const sameState = (a, b) => JSON.stringify(canon(a)) === JSON.stringify(canon(b));

/** What a create asked for, in the same terms. */
export const requestedForCreate = ({ name, buyerIds, startMs, endMs, items }) => ({
    name, planType: PLAN_TYPE, buyerCount: buyerIds.length, buyersDigest: digestOf(buyerIds), startTime: startMs, endTime: endMs,
    itemIds: items.map((i) => i.itemId).sort(), businessCode: BUSINESS_CODE,
    ...Object.fromEntries(items.map((i) => [`rate:${i.itemId}`, rateToBasisPoints(i.rate)])),
});

// ════════ 专属券 (exclusive coupon of one item of a plan group: 专属券设置 drawer → 确认) ════════
//
// The one request seen (captured on the page 2026-11-27, answered {code: 0, success: true, msg: "ok"}, no data):
//   {coupons: [{coupon_type: 200, seller_member_ship_levels: [1], coupon_name, name, channel: 57, use_time_config: {type: 1, start_ts, end_ts}, grads: [{threshold, discount}],
//     limit: [{op: "IN", type: 11, values: [itemId]}], amount_config: {amount: 0, user_amount: 0, user_day_amount: 0}, claim_start_ts, claim_end_ts}], target_id: itemId, distribution_plan_id: planId}
// Amounts are FEN (满 212 减 22 = 21200 / 2200), times SECONDS. distribution_plan_id is the item's row of the group (plan_infos[].plan_id), not the group id.
// channel 57: the page's two boxes 直播 (value 59) and 笔记 (value 58) were both ticked — how the page folds them into 57 is not known; only "both ticked = 57" was seen, so only that is sent.
// amount_config all 0: 发行量 / 每人 / 每日 unlimited (as captured). The claim window and the use window are the same here (the tool sends one window for both).
// Read back: query_plan_list's row carries coupons [{template_id, name (= coupon_name), threshold, discount, claim_start_ts, claim_end_ts}] (read live 2026-11-27); the key is absent when none.

export const COUPON_TYPE = 200;
export const COUPON_CHANNEL_LIVE_AND_NOTE = 57;
export const COUPON_LIMIT_TYPE_ITEM = 11;

/** 元 text with at most two decimals → whole fen, by the digits (no float); above 0. */
export function yuanToFen(text, flag) {
    const s = String(text ?? '').trim();
    const m = /^(\d{1,7})(?:\.(\d{1,2}))?$/.exec(s);
    if (!m) throw usageError(`--${flag} "${s}": an amount in 元 with at most two decimals, for example 212 or 21.5`);
    const fen = Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0'));
    if (fen <= 0) throw usageError(`--${flag} must be above 0`);
    return fen;
}

export const fenText = (fen) => (Number.isSafeInteger(fen) ? `${Math.trunc(fen / 100)}.${String(Math.abs(fen % 100)).padStart(2, '0')}` : null);

/** A coupon text (券面名 / 活动名): non-blank, no control character, trimmed. No length limit is known (none is invented). */
export function checkCouponText(text, flag, words) {
    const v = String(text ?? '').trim();
    if (v === '') throw usageError(`请填写${words} (--${flag})`);
    if (/[\u0000-\u001f\u007f]/.test(v)) throw usageError(`--${flag} carries a control character`);
    return v;
}

/** "YYYY-MM-DD HH:mm" (or with :ss) Beijing time → epoch SECONDS. */
export function couponTimeSeconds(text, flag) {
    const t = String(text ?? '').trim();
    const full = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(t) ? `${t}:00` : t;
    const ms = beijingTimeMs(full);
    if (ms === null) throw usageError(`--${flag} "${t}": write "YYYY-MM-DD HH:mm" (Beijing time)`);
    return ms / 1000;
}

/** The coupon's window: one window for claiming and using; the end must be after the start and after now. */
export function parseCouponWindow({ from, to }, nowMs) {
    if (from === undefined || to === undefined) throw usageError('give both --from and --to ("YYYY-MM-DD HH:mm", Beijing time): the coupon can be claimed and used in that window');
    const startTs = couponTimeSeconds(from, 'from');
    const endTs = couponTimeSeconds(to, 'to');
    if (endTs <= startTs) throw usageError('--to must be after --from');
    if (endTs * 1000 <= nowMs) throw usageError('--to is in the past');
    return { startTs, endTs };
}

/** 满 threshold 减 discount, both fen: the discount must be below the threshold. */
export function checkGrad(thresholdFen, discountFen) {
    if (discountFen >= thresholdFen) throw usageError(`the discount (${fenText(discountFen)} 元) must be below the threshold (${fenText(thresholdFen)} 元)`);
    return { threshold: thresholdFen, discount: discountFen };
}

/** batch-create-coupons, key order as captured. */
export const couponBody = ({ itemId, planId, couponName, name, startTs, endTs, threshold, discount }) => ({
    coupons: [{
        coupon_type: COUPON_TYPE, seller_member_ship_levels: [1], coupon_name: couponName, name, channel: COUPON_CHANNEL_LIVE_AND_NOTE,
        use_time_config: { type: 1, start_ts: startTs, end_ts: endTs }, grads: [{ threshold, discount }],
        limit: [{ op: 'IN', type: COUPON_LIMIT_TYPE_ITEM, values: [itemId] }], amount_config: { amount: 0, user_amount: 0, user_day_amount: 0 },
        claim_start_ts: startTs, claim_end_ts: endTs,
    }],
    target_id: itemId, distribution_plan_id: planId,
});

const COUPON_KEYS = ['coupon_type', 'seller_member_ship_levels', 'coupon_name', 'name', 'channel', 'use_time_config', 'grads', 'limit', 'amount_config', 'claim_start_ts', 'claim_end_ts'];
const sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const seconds = (v) => Number.isSafeInteger(v) && v > 1_000_000_000 && v < 100_000_000_000;

/** The guard's check of batch-create-coupons: exactly the captured shape, one coupon, one item, the same window for claim and use. */
export function couponProblem(b) {
    const top = exactKeys(b, ['coupons', 'target_id', 'distribution_plan_id'], 'the body');
    if (top) return top;
    if (!isId(b.target_id)) return 'target_id must be an item id of 24 letters or digits';
    if (!isId(b.distribution_plan_id)) return 'distribution_plan_id must be the item\'s plan id (plan_infos[].plan_id) of 24 letters or digits';
    if (!Array.isArray(b.coupons) || b.coupons.length !== 1) return 'coupons must hold exactly one coupon (this tool makes one at a time)';
    const c = b.coupons[0];
    const k = exactKeys(c, COUPON_KEYS, 'coupons[0]');
    if (k) return k;
    if (c.coupon_type !== COUPON_TYPE) return `coupon_type must be ${COUPON_TYPE} (the only type seen)`;
    if (!sameJson(c.seller_member_ship_levels, [1])) return 'seller_member_ship_levels must be [1] (as captured)';
    if (c.channel !== COUPON_CHANNEL_LIVE_AND_NOTE) return `channel must be ${COUPON_CHANNEL_LIVE_AND_NOTE} (直播 + 笔记 both ticked: the only value seen)`;
    for (const f of ['coupon_name', 'name']) if (typeof c[f] !== 'string' || c[f].trim() === '') return `${f} must be a non-blank text`;
    const u = c.use_time_config;
    if (exactKeys(u, ['type', 'start_ts', 'end_ts'], 'use_time_config')) return exactKeys(u, ['type', 'start_ts', 'end_ts'], 'use_time_config');
    if (u.type !== 1 || !seconds(u.start_ts) || !seconds(u.end_ts) || u.start_ts >= u.end_ts) return 'use_time_config must be {type: 1, start_ts < end_ts} in epoch seconds';
    if (c.claim_start_ts !== u.start_ts || c.claim_end_ts !== u.end_ts) return 'the claim window must be the use window (this tool sends one window)';
    if (!Array.isArray(c.grads) || c.grads.length !== 1) return 'grads must hold exactly one {threshold, discount}';
    const g = c.grads[0];
    const gk = exactKeys(g, ['threshold', 'discount'], 'grads[0]');
    if (gk) return gk;
    if (!Number.isSafeInteger(g.threshold) || !Number.isSafeInteger(g.discount) || g.discount <= 0 || g.discount >= g.threshold) return 'grads[0] must be whole fen with 0 < discount < threshold';
    if (!sameJson(c.limit, [{ op: 'IN', type: COUPON_LIMIT_TYPE_ITEM, values: [b.target_id] }])) return 'limit must be [{op: "IN", type: 11, values: [target_id]}]';
    if (!sameJson(c.amount_config, { amount: 0, user_amount: 0, user_day_amount: 0 })) return 'amount_config must be all 0 (unlimited, the only shape seen)';
    return null;
}

/** The coupons of one raw row of query_plan_list: [] when the key is absent (seen), each strictly read. */
export function readRowCoupons(raw, what = '定向计划专属券') {
    if (!isObject(raw)) throw changed(`${what}: a row is not an object`);
    if (raw.coupons === undefined || raw.coupons === null) return [];
    return listOf(raw.coupons, 'coupons', what).map((c) => {
        if (!isObject(c)) throw changed(`${what}: a coupon is not an object`);
        for (const f of ['threshold', 'discount', 'claim_start_ts', 'claim_end_ts']) if (!wholeNumber(c[f])) throw changed(`${what}: a coupon's "${f}" is not a whole number`);
        return { templateId: textOrNull(c.template_id), couponName: typeof c.name === 'string' ? c.name : null, threshold: c.threshold, discount: c.discount, claimStartTs: c.claim_start_ts, claimEndTs: c.claim_end_ts };
    });
}

/** The item's price of a raw row (item_info.price_min / price_max, 元 text) in fen; null when absent. */
export function rowPriceFen(raw) {
    const info = isObject(raw?.item_info) ? raw.item_info : {};
    const fen = (v) => {
        const m = typeof v === 'string' ? /^(\d+)(?:\.(\d{1,2}))?$/.exec(v) : null;
        return m ? Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0')) : null;
    };
    return { min: fen(info.price_min), max: fen(info.price_max) };
}

/** What the coupon asked for, in the terms of a read-back. */
export const requestedCoupon = ({ couponName, startTs, endTs, threshold, discount }) => ({ couponCount: 1, couponName, threshold, discount, claimStartTs: startTs, claimEndTs: endTs });

/** The read-back of a row's coupons in the same terms (a single coupon's fields; with none or several only the count). */
export function observedCoupon(coupons) {
    if (coupons.length !== 1) return { couponCount: coupons.length };
    const c = coupons[0];
    return { couponCount: 1, couponName: c.couponName, threshold: c.threshold, discount: c.discount, claimStartTs: c.claimStartTs, claimEndTs: c.claimEndTs };
}
