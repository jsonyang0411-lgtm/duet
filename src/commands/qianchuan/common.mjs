// The plan-list answer contract and the plan row with its status, shared by the 千川 commands (and, for one command that asks for
// them, the plan table's per-plan figures of the same answer), plus the account option and the helpers the commands share. The request context (the advertiser account and the page's gfversion:
// qianchuanContext, accountQuery, checkAccountOption) lives in src/qianchuan-account.mjs, because the identity precheck
// needs it too; it is re-exported here so the commands import everything from one place.

import { DyError, usageError } from '../../errors.mjs';
import { beijingTime, objectField, rowsField, totalField } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { accountQuery, checkAccountOption, qianchuanContext } from '../../qianchuan-account.mjs';

export const ACCOUNT_OPTIONS = { aavid: { type: 'string' } };
export const ACCOUNT_HELP = `  --aavid <id>         advertiser account (default: the aavid in the open 千川 tab's URL; with --transport http, the one
                       saved in the session). With 千川 tabs open on several accounts the default is the first tab the
                       browser lists: a read says so on stderr, a write is refused unless --aavid names the account
`;

export { accountQuery, checkAccountOption, qianchuanContext };

/**
 * One plan-list answer (list-required, list-optional, list_ads_required), checked against the shape seen live
 * on 2026-09-28: { data: { adInfos: [plan…], adGoodsMap: {}, pagination: { page, pageSize, totalNum? },
 * moduleErrors: {}, sessionId }, status_code, message }. An empty list answers adInfos: [] with the same keys.
 * `totalRequired`: the 全域 flat body answered totalNum on every page, "0" when empty; the 标准推广 body sends
 * discardTotalNum and was seen without it.
 * Each plan comes back with its goods from adGoodsMap (null when the map has no entry for it).
 *
 * `stats` (optional, off by default: a caller that passes none gets exactly the object above, and the answer's adStatsMap is not
 * looked at, so it cannot make such a caller fail): `{ metrics: [request metric names], raw: boolean }` adds the plan table's
 * figures — see planStatsCells. Each plan then also carries `stats` (its figures keyed by metric name, null when the answer's
 * adStatsMap has no entry for it; with `raw` the platform's entry itself, whole, null likewise) and the page carries
 * `statsMapMissing` (true when the answer has no adStatsMap at all although it lists plans). The entry is checked the same
 * way with and without `raw`: --raw changes what is returned, never whether the answer is checked. (A platform row that itself had a
 * key named `stats` would be overwritten by it, as one named `goods` is; no captured row has either.)
 */
export function planPage(json, what, { totalRequired, stats = null }) {
    const data = objectField(json, 'data', what);
    const ads = rowsField(data, 'adInfos', what, { id: 'id' });
    const pagination = objectField(data, 'pagination', what);
    const total = totalField(pagination, 'totalNum', what, { required: totalRequired });
    const goodsMap = objectField(data, 'adGoodsMap', what);
    const moduleErrors = data.moduleErrors && typeof data.moduleErrors === 'object' && Object.keys(data.moduleErrors).length
        ? data.moduleErrors : null;
    const page = {
        list: ads.map((ad) => ({ ...ad, goods: Array.isArray(goodsMap[ad.id]) ? goodsMap[ad.id] : null })),
        total,
        sessionId: typeof data.sessionId === 'string' && data.sessionId ? data.sessionId : null,
        moduleErrors,
    };
    return stats === null ? page : withPlanStats(page, data, what, stats);
}

// ---------------------------------------------------------------------------------------------------------------------
// The plan table's figures: `data.adStatsMap` of the list-required answer (qianchuan uni-campaigns)
//
// WHERE THEY ARE. The answer of POST /ad/api/pmc/v1/uni-promotion/ad/list-required (module AdStats, 10, of the request's
// listModules) carries, next to adInfos and adGoodsMap, `adStatsMap`: { <plan id>: { metrics: { <camelCase metric>:
// { value, controlType, valueStr } } } } — a cell for each metric the request's `metrics` list asked for. Captured 2026-09-28
// (qianchuan/uni-prom-click.json, the page's own flat request with 16 metrics — the size of the 全店托管 set, not of the 28 of
// 商品自选 — and one plan in the answer): the entry is { metrics } and the cells seen had exactly those three keys — value and
// controlType whole numbers, valueStr text. Shapes only: no value of the capture was read, and the shape view of a capture folds
// long metric names into one key, so the three keys were seen on two cells, not on sixteen. An empty answer carries `adStatsMap: {}`.
// The page's list loader attaches the entry to the row as `row.metrics = get(adStatsMap, "<id>.metrics") || {}` (qc/uni-pmc
// index~160.46a67148.js @35402; a plan with no entry gets {}) and its metric cell shows `metrics.<camelCase(metric)>.valueStr`, else
// `.value` (index~31.06859b53.js @57710); the 基础 line under it is the cell of the column's `basic_metric` (@59026), and the page's
// request builder adds each column's `basic_metric` to the metric list beside the column's own metric (index~160 @35402) — which is
// taken to be where the `…_primary` entries of the 商品自选 request come from. The page also reads
// `row.metrics.statCostForOverallRoi2Primary.value` (index~159.10f8498b.js @9510). So a `…Primary` key is what the answer is expected
// to carry for each `…_primary` metric; none has been seen on the wire (the only flat answer captured is the 16-metric one, and
// the 16 metrics of the 全店托管 set include no `_primary`).
//
// THE KEYS. The request names a metric in snake_case (stat_cost_for_roi2), the answer in camelCase (statCostForRoi2). Where
// digits meet letters the platform capitalises (the page reads `…Roi21H` for total_prepay_and_pay_settle_roi2_1h, async-
// inefficient-plans.mjs), so a requested metric is looked up by what the two spellings share — the name without underscores,
// lower-cased — and the figures stay keyed by the REQUEST's name, in the request's order.
//
// WHAT A MISSING THING IS. A plan with no entry in the map: stats null (the page shows its cells empty; no figure is made up). An
// entry without a cell for a metric: null for that metric. A cell without value / valueStr / controlType: null for that field. Never
// a zero made up here: a cell the platform does send is passed on as sent, a value 0 included (a cell the page would show as a dash
// may carry one; what the platform sends for a plan without a figure has not been read). An entry, a `metrics` or a cell of another
// type, a cell field of another type, or a metric answered under two keys is SCHEMA_MISMATCH naming the plan and the field — and
// naming the KIND of a wrong value only (a number, a boolean), never the value: a number in the wrong place can be the account's
// spend. No `adStatsMap` at all (never seen: even an empty answer has it) is not an error — every plan reads null and the page says
// so (statsMapMissing) — but one of another type is.
// ---------------------------------------------------------------------------------------------------------------------

const statsKind = (v) => {
    if (v === undefined) return 'missing';
    if (v === null) return 'null';
    if (Array.isArray(v)) return 'a list';
    if (typeof v === 'object') return 'an object';
    if (typeof v === 'string') return 'text';
    return `a ${typeof v}`; // a number or a boolean: its kind, never its value (a figure of the account is business data)
};
const isStatsObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** What the request's snake_case name and the answer's camelCase key of one metric have in common: the name without underscores, lower-cased. */
export const metricToken = (name) => String(name).replaceAll('_', '').toLowerCase();

/** One cell { value, controlType, valueStr } as { value, valueStr, controlType }: what the platform gave, null for what it did not. `key` is the answer's own key. */
function statsCell(cell, key, what, planId) {
    if (cell === undefined || cell === null) return null;
    if (!isStatsObject(cell)) throw mismatch(what, `plan ${planId}: metric ${key} is ${statsKind(cell)}, not a cell { value, valueStr, controlType }`);
    const { value, valueStr, controlType } = cell;
    if (valueStr !== undefined && valueStr !== null && typeof valueStr !== 'string') throw mismatch(what, `plan ${planId}: ${key}.valueStr is ${statsKind(valueStr)}, not text`);
    if (value !== undefined && value !== null && typeof value !== 'number' && typeof value !== 'string') throw mismatch(what, `plan ${planId}: ${key}.value is ${statsKind(value)}, not a number or text`);
    if (controlType !== undefined && controlType !== null && !Number.isSafeInteger(controlType)) throw mismatch(what, `plan ${planId}: ${key}.controlType is ${statsKind(controlType)}, not a whole number`);
    return { value: value ?? null, valueStr: valueStr ?? null, controlType: controlType ?? null };
}

/**
 * The figures of ONE plan from its adStatsMap entry: an object with one key for each name in `metrics`, in that order — the cell
 * { value, valueStr, controlType } as the platform sent it, or null for a metric the entry has no cell for (see the header above).
 * `entry` must be an object (the caller passes no entry — a plan the map does not mention — as null figures, without calling this).
 */
export function planStatsCells(entry, metrics, what, planId) {
    if (!isStatsObject(entry)) throw mismatch(what, `plan ${planId}: its adStatsMap entry is ${statsKind(entry)}, not an object`);
    const bag = entry.metrics;
    if (bag !== undefined && bag !== null && !isStatsObject(bag)) throw mismatch(what, `plan ${planId}: its adStatsMap entry's "metrics" is ${statsKind(bag)}, not an object`);
    const keysOf = new Map();
    for (const key of bag ? Object.keys(bag) : []) keysOf.set(metricToken(key), [...(keysOf.get(metricToken(key)) ?? []), key]);
    const cells = {};
    for (const metric of metrics) {
        const keys = keysOf.get(metricToken(metric)) ?? [];
        if (keys.length > 1) throw mismatch(what, `plan ${planId}: metric ${metric} is answered under ${keys.length} keys (${keys.join(', ')})`);
        cells[metric] = keys.length === 0 ? null : statsCell(bag[keys[0]], keys[0], what, planId);
    }
    return cells;
}

/** `planPage` with the figures: see its header. The map may be absent (null / missing), never of another type. */
function withPlanStats(page, data, what, { metrics, raw = false }) {
    const map = data.adStatsMap;
    if (map !== undefined && map !== null && !isStatsObject(map)) throw mismatch(what, `"adStatsMap" is ${statsKind(map)}, not an object`);
    const list = page.list.map((ad) => {
        const id = String(ad.id);
        const entry = map && Object.hasOwn(map, id) ? map[id] : null;
        const figures = entry === null || entry === undefined ? null : planStatsCells(entry, metrics, what, id);
        return { ...ad, stats: raw ? (entry ?? null) : figures };
    });
    return { ...page, list, statsMapMissing: (map === undefined || map === null) && list.length > 0 };
}

// Plan status, as the 千川 front end reads it (uni-pmc bundle, 2026-09-28):
// - the row's on/off switch shows `adOptType === 0` as on ("计划开启中，点击暂停" / "计划已暂停，点击开启"), and is
//   locked when operation.optStatusOperation.editable is false (its msg says why). Enum: -1 Unknown, 0 Enable, 1 Disable.
// - the 计划状态 column is adDeliveryType / adDeliveryName: the platform's delivery state, which folds in the switch,
//   review, freezing, budget and schedule (enum AdDeliveryType below).
// - roi2EffectiveDelivery, answered by list-optional only, is the delivery diagnosis tag (有效投放中 / 未有效投放).
// None of these is derived from budget or spend here.
const SWITCH = { 0: 'on', 1: 'off' };
export const DELIVERY_TYPES = Object.freeze({
    0: 'DeliveryOk', 2: 'Audit', 3: 'Reaudit', 4: 'Delete', 5: 'Disable', 6: 'CampaignDisable',
    7: 'CampaignOfflineBudget', 8: 'CampaignPreOfflineBudget', 9: 'Draft', 11: 'TimeNoReach', 12: 'TimeDone',
    13: 'NoSchedule', 14: 'DailyDeliverySecondsDone', 21: 'Create', 41: 'OfflineAudit', 42: 'OfflineBudget',
    43: 'OfflineBalance', 44: 'PreOfflineBudget', 45: 'PreOnline', 51: 'Frozen', 52: 'SystemDisable',
    53: 'QuotaDisable', 54: 'UniPromDisable', 55: 'UniPromPrimaryDisable', 56: 'NoMaterials', 57: 'OfflineSharedBudget',
    100: 'Error', 101: 'AuditStatusError', 110: 'AdvertiserOfflineBudget', 111: 'AdvertiserPreOfflineBudget',
    113: 'ExternalUrlDisable', 114: 'LiveRoomOff', 118: 'AwemeAccountDisabled',
});
const EFFECTIVE_DELIVERY = { 0: '未知状态', 1: '有效投放中', 2: '未有效投放', 3: '未投放' };

/**
 * The status block of a plan. `optional` is the plan's list-optional entry: undefined when list-optional was not
 * asked, null when it was asked and did not answer for this plan — either way the diagnosis stays null (unknown).
 */
export function planStatus(ad, optional) {
    const op = ad.operation?.optStatusOperation;
    const effective = optional?.roi2EffectiveDelivery;
    // Names come from the tables' own entries only (enumName): a code the platform sent as text must not reach Object.prototype.
    return {
        switch: enumName(SWITCH, ad.adOptType) ?? 'unknown',
        adOptType: ad.adOptType ?? null,
        switchEditable: typeof op?.editable === 'boolean' ? op.editable : null,
        switchLockedBecause: op?.editable === false && op.msg ? op.msg : null,
        delivery: ad.adDeliveryName ?? null,
        deliveryType: ad.adDeliveryType ?? null,
        deliveryTypeName: enumName(DELIVERY_TYPES, ad.adDeliveryType),
        frozenReasonType: ad.frozenReasonType ?? null,
        diagnosis: effective === undefined || effective === null ? null : (enumName(EFFECTIVE_DELIVERY, effective) ?? `roi2EffectiveDelivery ${effective}`),
    };
}

/** Budget in yuan: the answers carry 1/100000 yuan (one plan's 每日预算 on the page × 100000 = its budget, 2026-09-28). */
function yuan(v) {
    const n = Number(v);
    return v === undefined || v === null || v === '' || !Number.isFinite(n) ? null : n / 1e5;
}

// ---------------------------------------------------------------------------------------------------------------------
// The scene of a plan: 全域 (adlabScene 0) or 商品乘方 (adlabScene 1)
//
// One advertiser account holds plans of two kinds that live in two different plan tables (read-only investigation of the page code and
// two live reads, 2026-10-09, docs/VALIDATION.md section 36): the 全域推广 table (adlabScene 0 — the four views `qianchuan uni-campaigns`
// reads by default) and the 商品乘方 table (adlabScene 1; route title 综合营销, header 千川乘方, page /uni-prom/overall; read by
// `qianchuan uni-campaigns --scene overall`). The platform's enum is AdlabScene { Default 0, OverallMarketing 1 } (uni-pmc
// index~101.244f3338.js @119104). A plan table row carries a top-level `adlabScene` (a whole number), a plan's detail carries it in
// `autoManageCmd.adlabScene` (seen live: 1 on a 乘方 plan, 0 on a 全域 plan).
//
// THE PAGE'S OWN KIND TEST (uni-pmc index~144.5409ecb1.js @13867, `N`): 1 === (adlabScene || adDetailInfo.autoManageCmd.adlabScene ||
// autoManageCmd.adlabScene || adDetailInfo.adlabScene) — the first of those four values that is not false-ish (a missing one reads 0) is THE
// scene, and the plan is a 乘方 plan when that value is exactly 1. `sceneOf` reads the same four places in the same order: it is the page's
// rule, not a guess. What it reports:
//   adlabScene  the platform's whole number — the first non-zero of the four, else 0 when one of them is 0; null when the platform gave none
//               (no field at all, as in most test details and in a 标准推广 row) or when the deciding value is not a whole number. A number that is
//               neither 0 nor 1 is KEPT as it came;
//   scene       'uni' (0) | 'overall' (1) | null — null for no value and for any other number: never guessed.
// LENIENT (the default — the projection of a listing row, and the plan state the write commands read): a place that is present and is not a whole number reads as nothing, so that a
// display column can never stop a read; `sceneProblem` is that finding as a sentence naming the place and the KIND of the value (never the value), which the plan state carries and
// which plan-edit-schedule, plan-edit-aigc and plan-edit-hours — the writes that are judged by the scene — BLOCK on. STRICT (`what` given — the check of every row of a 乘方 listing, which must provably
// read adlabScene 1): the same finding is a SCHEMA_MISMATCH.
// ---------------------------------------------------------------------------------------------------------------------

/** The names of the platform's AdlabScene values (Default 0, OverallMarketing 1). */
export const ADLAB_SCENES = Object.freeze({ 0: 'uni', 1: 'overall' });
/** AdlabScene.OverallMarketing: the 商品乘方 plans. */
export const ADLAB_SCENE_OVERALL = 1;

/** The four places the page's kind test reads, in its order. */
const SCENE_PLACES = Object.freeze([
    ['adlabScene'], ['adDetailInfo', 'autoManageCmd', 'adlabScene'], ['autoManageCmd', 'adlabScene'], ['adDetailInfo', 'adlabScene'],
]);

/** The value at a path of own properties, or undefined when any step is missing or not an object. */
function valueAt(obj, path) {
    let v = obj;
    for (const key of path) {
        if (v === null || typeof v !== 'object' || !Object.hasOwn(v, key)) return undefined;
        v = v[key];
    }
    return v;
}

/**
 * Why the scene of a row cannot be read: the first place of the page's four that is present and holds something other than a whole number, as a sentence naming the place and the
 * KIND of the value (never the value); null when every place that is present is readable (a row with no place at all has no problem: it has no scene).
 */
export function sceneProblem(row) {
    for (const path of SCENE_PLACES) {
        const value = valueAt(row, path);
        if (value !== undefined && value !== null && !Number.isSafeInteger(value)) return `"${path.join('.')}" is ${statsKind(value)}, not a whole number`;
    }
    return null;
}

/**
 * The scene of a plan row or detail by the page's own rule (see above).
 * @param {object} row   a plan-table row, or a plan's `adDetailInfo`
 * @param {{what?: string|null}} [options]  `what` (the read's name) makes a place that holds something other than a whole number a SCHEMA_MISMATCH
 * @returns {{adlabScene: number|null, scene: 'uni'|'overall'|null}}
 */
export function sceneOf(row, { what = null } = {}) {
    if (what !== null) {
        const problem = sceneProblem(row);
        if (problem !== null) throw mismatch(what, problem);
    }
    const places = SCENE_PLACES.map((path) => ({ value: valueAt(row, path) }));
    // `a || b || c || d`: the first value that is not false-ish decides (0, null, undefined, '', false are false-ish); with none, the page reads 0
    const decisive = places.find(({ value }) => Boolean(value));
    let adlabScene;
    if (decisive !== undefined) adlabScene = Number.isSafeInteger(decisive.value) ? decisive.value : null;
    else adlabScene = places.some(({ value }) => value === 0) ? 0 : null;
    return { adlabScene, scene: enumName(ADLAB_SCENES, adlabScene) };
}

/** One plan row from a plan (with its goods attached by planPage) and its list-optional entry. */
export function planRow(ad, optional) {
    const { adlabScene, scene } = sceneOf(ad);
    return {
        id: ad.id,
        name: ad.name ?? null, // a plan without a name is a null, not a missing key: the row keeps its shape
        marGoal: ad.marGoal ?? null,
        smartBidType: ad.smartBidType ?? null,
        adlabScene, // the platform's number (null when it gave none) and the scene it names: see sceneOf
        scene,
        status: planStatus(ad, optional),
        budget: ad.budget ?? null,
        budgetYuan: yuan(ad.budget),
        budgetMode: ad.budgetMode ?? null,
        roi2Goal: ad.ecpRoi2Goal ?? null,
        externalAction: ad.externalActionName ?? null,
        startTime: beijingTime(ad.startTime),
        endTime: beijingTime(ad.endTime),
        createTime: beijingTime(ad.createTime),
        modifyTime: beijingTime(ad.modifyTime),
        products: ad.goods === null || ad.goods === undefined ? null
            : ad.goods.map((g) => ({ id: g.id, name: g.name, promotionId: g.promotionId ?? null })),
    };
}

// ---------------------------------------------------------------------------------------------------------------------
// Shared by the account / budget / diagnosis / plan-detail / report commands (balance, budget, diagnosis, campaign-detail,
// report). Added after the plan-list helpers above. Two of those were hardened afterwards (independent review): planStatus
// takes its names through enumName below, and planRow gives a plan without a name `name: null` instead of no key.
// ---------------------------------------------------------------------------------------------------------------------

/** SCHEMA_MISMATCH for an answer that is not the shape a command was built on (the words read.mjs uses for its own). */
export function mismatch(what, detail) {
    return new DyError('SCHEMA_MISMATCH', `${what}: ${detail}; the answer's shape is not the one this command was built on`,
        { hint: 'Nothing was concluded from this answer. Capture the page again and compare the answer shape.' });
}

/**
 * The front end's name for a platform code, from an enum table. Only the table's own entries count: a code the platform
 * sends as text ("constructor", "__proto__") must not reach Object.prototype and come back as a function or an object,
 * and an array is not a code. No entry (or no code) is null: the code stays a code with no name.
 */
export function enumName(table, code) {
    if (typeof code !== 'number' && typeof code !== 'string') return null;
    return Object.hasOwn(table, code) ? table[code] : null;
}

/** A GET on the account API: the page's own query fields plus the account's aavid and gfversion (never a_bogus & co). */
export function accountGet(site, account, path, extra = {}) {
    return buildRequest({ site, path, query: { ...extra, ...accountQuery(account) } });
}

/** `--only a,b`: which sections of a multi-request command to run. */
export const ONLY_OPTIONS = { only: { type: 'string' } };
export function onlyHelp(names) {
    return `  --only <s,s>         run only these sections: ${names.join(', ')} (default: all; each section is one request)\n`;
}
/** The requested sections in the command's own order; an unknown or empty name is a usage error (nothing sent). */
export function onlySections(opts, names) {
    if (opts.only === undefined) return [...names];
    const wanted = String(opts.only).split(',').map((s) => s.trim()).filter(Boolean);
    if (wanted.length === 0) throw usageError(`--only needs at least one of: ${names.join(', ')}`);
    const unknown = wanted.filter((w) => !names.includes(w));
    if (unknown.length) throw usageError(`--only: unknown section ${unknown.map((u) => `"${u}"`).join(', ')}; the sections are: ${names.join(', ')}`);
    return names.filter((n) => wanted.includes(n));
}

const describeValue = (v) => (typeof v === 'string' ? JSON.stringify(v) : `a ${v === null ? 'null' : typeof v}`);

/**
 * A field the platform sends as a string of digits (amounts and counts arrive as strings). Missing or null is null
 * (unknown) unless `required`; anything else that is not a string of digits is SCHEMA_MISMATCH. The string is kept
 * as it came: amounts can be longer than a double holds exactly.
 */
export function digitsField(obj, field, what, { required = false } = {}) {
    const v = obj?.[field];
    if (v === undefined || v === null) {
        if (required) throw mismatch(what, `"${field}" is ${v === null ? 'null' : 'missing'}, not a string of digits`);
        return null;
    }
    if (typeof v !== 'string' || !/^\d+$/.test(v)) throw mismatch(what, `"${field}" is ${describeValue(v)}, not a string of digits`);
    return v;
}

/** A count the platform sends as a string of digits, as a number. */
export function countField(obj, field, what, { required = false } = {}) {
    const text = digitsField(obj, field, what, { required });
    if (text === null) return null;
    const n = Number(text);
    if (!Number.isSafeInteger(n)) throw mismatch(what, `"${field}" (${text}) is not a count this tool can hold exactly`);
    return n;
}

/** A JSON integer (an enum code, a small count). Missing or null is null unless `required`. */
export function intField(obj, field, what, { required = false } = {}) {
    const v = obj?.[field];
    if (v === undefined || v === null) {
        if (required) throw mismatch(what, `"${field}" is ${v === null ? 'null' : 'missing'}, not an integer`);
        return null;
    }
    if (typeof v !== 'number' || !Number.isSafeInteger(v)) throw mismatch(what, `"${field}" is ${describeValue(v)}, not an integer`);
    return v;
}

/** A JSON object (not a list) that may be absent: missing or null is null; anything else that is not an object is SCHEMA_MISMATCH. */
export function optionalObjectField(obj, field, what) {
    const v = obj?.[field];
    if (v === undefined || v === null) return null;
    if (typeof v !== 'object' || Array.isArray(v)) throw mismatch(what, `"${field}" is ${Array.isArray(v) ? 'a list' : describeValue(v)}, not an object`);
    return v;
}

/** A JSON boolean. Missing or null is null (unknown) unless `required`. */
export function boolField(obj, field, what, { required = false } = {}) {
    const v = obj?.[field];
    if (v === undefined || v === null) {
        if (required) throw mismatch(what, `"${field}" is ${v === null ? 'null' : 'missing'}, not true/false`);
        return null;
    }
    if (typeof v !== 'boolean') throw mismatch(what, `"${field}" is ${describeValue(v)}, not true/false`);
    return v;
}

/**
 * Budget mode, as the 千川 front end names it (enum BudgetMode in the captured bundles, 2026-09-28: INFINITE -1,
 * PERDAY 0, TOTAL 1). Seen in answers: 0 on a plan whose page text says "每日…元", and -1 with a budget of "0" on the
 * account's own budget.
 */
export const BUDGET_MODES = Object.freeze({ '-1': 'INFINITE', 0: 'PERDAY', 1: 'TOTAL' });

/**
 * The key of `ecpWarningNotices` — the front end's ConfigType enum (captured bundles, 2026-09-28): All 0,
 * AdvertiserBalance 1, AdvertiserBudget 2, AdBudget 3, AdNewBrandBudget 4. The balance answer carried key 1 and the
 * account-budget answer key 2; that pairing with the endpoint's subject is the only evidence the enum applies here.
 */
export const CONFIG_TYPES = Object.freeze({ 0: 'All', 1: 'AdvertiserBalance', 2: 'AdvertiserBudget', 3: 'AdBudget', 4: 'AdNewBrandBudget' });

/**
 * `data.ecpWarningNotices` of the balance and account-budget answers: { "<configType>": { hasConfig, hasWarn,
 * advBudgetBalanceInsufficientCounts: "<n>" } }. Absent is unknown (null); present it must be an object of such entries.
 * An EMPTY map is unknown too: every captured answer carried at least one entry, with hasConfig and hasWarn false when
 * nothing was configured, so an empty map is not the platform saying "no warning" — it says nothing, and stays null.
 */
export function warningNotices(data, what) {
    const map = data?.ecpWarningNotices;
    if (map === undefined || map === null) return null;
    if (typeof map !== 'object' || Array.isArray(map)) throw mismatch(what, `"ecpWarningNotices" is ${Array.isArray(map) ? 'a list' : describeValue(map)}, not an object`);
    if (Object.keys(map).length === 0) return null;
    return Object.entries(map).map(([key, n]) => {
        if (!/^\d+$/.test(key)) throw mismatch(what, `ecpWarningNotices key "${key}" is not a config type code`);
        if (!n || typeof n !== 'object' || Array.isArray(n)) throw mismatch(what, `ecpWarningNotices.${key} is not an object`);
        return {
            configType: Number(key), configTypeName: CONFIG_TYPES[key] ?? null,
            hasConfig: boolField(n, 'hasConfig', what), hasWarn: boolField(n, 'hasWarn', what),
            insufficientCount: countField(n, 'advBudgetBalanceInsufficientCounts', what),
        };
    }).sort((a, b) => a.configType - b.configType);
}
