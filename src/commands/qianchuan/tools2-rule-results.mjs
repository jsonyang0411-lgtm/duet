// What the page's own code proves about the auto-rule side (QC-17), as pure functions. Front-end code, grade B, read 2026-09-30; no answer of these
// shapes was ever seen non-empty on the real platform (the account cannot create rules and has none).
//
//   - the per-object result of a rule write: the page requires `data.objectApplyResult` to exist (it throws the answer's message otherwise) and, for a rule that
//     is not account-wide, lists it in a modal whose rows show `objectName` and `applySuccess` (with `failedReason` when it is false), counting successes and failures
//     (async_RuleDetail.f55d90a8.js @34811 columns, @37543 counts, `createRule` @141512). Account rules (ObjectType 1) show "应用成功" straight away. A row with an
//     `objectId` is what the tests of an earlier round assumed; the page itself only shows the name. `applyReport` reads a row for the fields the page reads and, when
//     there is an id, the id.
//   - a run record row as the record tables read it: the account-wide list (async_RunRecord.cb601838.js @10656) reads ruleId, ruleName, runTime, objectType (the
//     label map of the object type), objectName, conditions, actions (with the object type) and status + message; the per-rule list (async_RuleRunRecord.d012d753.js
//     @7447) has no rule and no object type column. The status enum is Success 1, Failed 2, NotRun 3 (8928.6955771d.js @7157) and the page words it as "执行成功[，message]",
//     "执行失败，message", "未执行，message", anything else "未知".
//   - the decoding of a stored rule for the form (`resolveConditions` @143004, `resolveActions` @143276 and `setDetailToFormValue` @142241, async_RuleDetail): the page reads a stored condition's
//     subject, timeScope, conditionType, value, options and turns externalAction + deepExternalAction + deepBidType into its own ROI option (`Y` of module 47860).

import { roiTarget } from './tools-spec.mjs';

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const idText = (v) => ((typeof v === 'string' && /^[1-9]\d{0,31}$/.test(v)) || (Number.isSafeInteger(v) && v > 0) ? String(v) : null);
const text = (v) => (typeof v === 'string' ? v : null);
const int = (v) => (Number.isSafeInteger(v) ? v : null);

/** The object types of a rule (module 47860 `L`): the labels the page shows in the record list (`y.Ah`) are the platform's; here the code keeps its name. */
export const OBJECT_TYPES = Object.freeze({ 1: 'Adv', 2: 'Campaign', 3: 'Ad' });
/** The record status enum and the page's wording. */
export const RECORD_STATUS = Object.freeze({ 1: 'Success', 2: 'Failed', 3: 'NotRun' });

/**
 * The per-object result of a rule write, read the way the page reads it. `expected` is the number of objects the spec bound (null for an account rule,
 * which binds none). `problem` is null only when the answer is usable and complete: an array, every row an object whose applySuccess is exactly true or false, no failure,
 * and (when `expected` is given) as many rows as objects. Otherwise it says what is wrong, with the platform's own failure words (bounded).
 * @returns {{ received: number|null, succeeded: number, failed: {objectId: string|null, objectName: string|null, failedReason: string|null}[], expected: number|null, problem: string|null }}
 */
export function applyReport(applyResults, expected) {
    if (!Array.isArray(applyResults)) {
        return { received: null, succeeded: 0, failed: [], expected, problem: 'objectApplyResult is missing or not a list; inspect the independent binding read-back' };
    }
    const failed = [];
    let succeeded = 0;
    const odd = [];
    for (const row of applyResults) {
        if (!isObj(row) || typeof row.applySuccess !== 'boolean') { odd.push(row); continue; }
        if (row.applySuccess) succeeded += 1;
        else failed.push({ objectId: idText(row.objectId), objectName: text(row.objectName), failedReason: text(row.failedReason) });
    }
    const words = (r) => `${r.objectId ?? r.objectName ?? 'an object'}: ${r.failedReason ?? 'no reason given'}`;
    const problems = [];
    if (odd.length > 0) problems.push(`${odd.length} row(s) of objectApplyResult have no true/false applySuccess`);
    if (failed.length > 0) {
        problems.push(`${failed.length} of ${applyResults.length} object(s) were not applied (${failed.slice(0, 5).map(words).join('; ')}${failed.length > 5 ? `; +${failed.length - 5} more` : ''})`);
    }
    if (expected !== null && applyResults.length !== expected) problems.push(`${applyResults.length} object result(s) for ${expected} bound object(s)`);
    return { received: applyResults.length, succeeded, failed, expected, problem: problems.length ? `objectApplyResult: ${problems.join('; ')}; the rule's bindings must be checked in the independent read-back` : null };
}

/** The fields the page's record tables read (a row of a record list carries at least one of them). */
export const RECORD_FIELDS = Object.freeze(['ruleId', 'ruleName', 'runTime', 'objectType', 'objectName', 'conditions', 'actions', 'status', 'message']);

/**
 * The wording of the record tables' 满足条件 and 执行操作 columns, from the page's own label maps: module 8928 `b` (the metric names, `Av`; `O` the time scopes, `P` the comparisons,
 * `T` the unit choice, `A` the unit, `v` `g` `m` the object types and the action words), module 55959 `M` (`rP`, the conversion-target labels, in 8145.471ddc12.js @67381) and the two
 * text components (`conditionText` in async_RunRecord.cb601838.js @2512, `actionText` in 9068.3ffb58cc.js @8665). The maps are keyed by the codes the request sends: their enums
 * (module 60082, in 8928.6955771d.js @6965) are Today 1, T3 2, T7 3; Gte 1, Lte 2; Val 0, Percent 1; Budget 1, Amount 2. The strings are the page's own, copied exactly
 * (a metric or target the rule form names differently keeps the record tables' spelling here: see RECORD_SUBJECT_NAMES and RECORD_TARGET_NAMES).
 */
const RECORD_TIME_SCOPES = Object.freeze({ 1: '今日', 2: '3天', 3: '7天' });
const RECORD_OPERATORS = Object.freeze({ 1: '>=', 2: '<=' });
const RECORD_OPTIONS = Object.freeze({ 1: '预算', 2: '金额' });
const RECORD_UNITS = Object.freeze({ 0: '', 1: '%' });
const RECORD_ACTION_SUBJECTS = Object.freeze({ 1: '日预算', 2: '总预算', 3: '操作状态', 4: '低效计划', 5: '发送通知' });
const RECORD_ACTION_TYPES = Object.freeze({ 0: '未知', 1: '提高', 2: '降低', 3: '修改为', 4: '暂停', 5: '删除', 6: '开启' });
const OBJECT_LABELS = Object.freeze({ 1: '账户', 2: '计划组', 3: '投放计划' });
const known = (table, code) => (Number.isSafeInteger(code) && Object.hasOwn(table, code) ? table[code] : null);

/**
 * The 满足条件 sentence of a record, built the way the page's text component builds it (same parts, same order, the page's own label maps; never compared with a rendered page):
 * each condition is metric [+ target label] + time scope (not for the balance) + comparison + [unit choice + "的"] + value + unit, joined by "；". Null when there is no list or
 * any part of it is a code the maps do not know (no sentence is guessed; the conditions stay as sent).
 */
export function recordConditionsText(conditions) {
    if (!Array.isArray(conditions) || conditions.length === 0 || !conditions.every(isObj)) return null;
    const parts = conditions.map((c) => {
        const subject = known(RECORD_SUBJECT_NAMES, c.subject);
        const op = known(RECORD_OPERATORS, c.conditionType);
        const unit = known(RECORD_UNITS, c.valueType);
        const scope = c.subject === 16 ? '' : known(RECORD_TIME_SCOPES, c.timeScope);
        const choice = c.options === undefined || c.options === null || c.options === 0 ? '' : known(RECORD_OPTIONS, c.options);
        const value = typeof c.value === 'string' || typeof c.value === 'number' ? String(c.value) : null;
        if ([subject, op, unit, scope, choice, value].includes(null)) return null;
        const roi = roiTarget(c.externalAction, c.deepExternalAction, c.deepBidType);
        const target = roi ? roi.label.replace(/ \(.*\)$/, '') : c.externalAction ? known(RECORD_TARGET_NAMES, c.externalAction) : '';
        if (target === null) return null;
        return `${subject}${target}${scope}${op}${choice === '' ? '' : `${choice}的`}${value}${unit}`;
    });
    return parts.includes(null) ? null : parts.join('；');
}

/**
 * The 执行操作 sentence of a record, built the way the page's text component builds it: 暂停 / 开启 of a plan, group or account reads "暂停投放计划", a set-to budget "日预算修改为300",
 * a notification "发送通知", anything else action type + subject ("提高日预算", "暂停低效计划"); joined by "；". Null when there is no list or any part is a code the maps do not know.
 */
export function recordActionsText(actions, objectType) {
    if (!Array.isArray(actions) || actions.length === 0 || !actions.every(isObj)) return null;
    const parts = actions.map((a) => {
        const type = known(RECORD_ACTION_TYPES, a.actionType), subject = known(RECORD_ACTION_SUBJECTS, a.subject);
        if (type === null || subject === null) return null;
        if ((a.actionType === 4 || a.actionType === 6) && a.subject === 3) { const label = known(OBJECT_LABELS, objectType); return label === null ? null : `${type}${label}`; }
        if (a.actionType === 3 && (a.subject === 1 || a.subject === 2)) return typeof a.value === 'string' || typeof a.value === 'number' ? `${subject}${type}${a.value}` : null;
        if (a.actionType === 0 && a.subject === 5) return subject;
        return `${type}${subject}`;
    });
    return parts.includes(null) ? null : parts.join('；');
}

/**
 * One run-record row projected onto the fields the page's record tables read (each null when absent or of another type; conditions and actions stay as sent), plus the page's
 * own sentences for the two columns (`conditionsText`, `actionsText`; null when the row does not hold what they need — unverified: no row was ever seen non-empty).
 */
export function projectRecord(row) {
    const status = int(row.status);
    const objectType = int(row.objectType);
    return {
        ruleId: idText(row.ruleId), ruleName: text(row.ruleName), runTime: text(row.runTime),
        objectType, objectTypeName: objectType !== null && Object.hasOwn(OBJECT_TYPES, objectType) ? OBJECT_TYPES[objectType] : null,
        objectName: text(row.objectName), conditions: row.conditions ?? null, actions: row.actions ?? null,
        conditionsText: recordConditionsText(row.conditions), actionsText: recordActionsText(row.actions, objectType),
        status, statusName: status !== null && Object.hasOwn(RECORD_STATUS, status) ? RECORD_STATUS[status] : null, message: text(row.message),
    };
}

/** The labels of the plain conversion targets (module 47860 `N`, `k`; module 8145 enum `w3`). */
export const EXTERNAL_ACTION_NAMES = Object.freeze({
    0: '不限', 96: '商品购买', 269: '粉丝提升', 270: '点赞评论', 171: '进入直播间', 167: '直播间商品点击', 172: '直播间下单', 169: '直播间成交',
    187: '直播间粉丝提升', 164: '直播间评论', 476: '品牌种草', 482: '商品加热', 492: '直播加热', 326: 'LiveROIAction',
});
/** The metrics (Subject 1..16), the page's own names (module 47860 `Z`, `$`). */
export const SUBJECT_NAMES = Object.freeze({
    1: '消耗', 2: '展示次数', 3: '点击次数', 4: '点击率', 5: '平均千次展示费用', 6: '转化数', 7: '转化率', 8: '转化成本', 9: '下单订单金额', 10: '下单订单数', 11: '下单ROI',
    12: '成交订单金额', 13: '成交订单数', 14: '支付ROI', 15: '低效计划数', 16: '竞价投放账户可用余额',
});
/**
 * The metric names of the run-record tables (module 8928 `b`, 8928.6955771d.js @11137): the same as the rule form's, except that metric 14 reads "支付 ROI" (with a space) there,
 * where the rule form's selector (module 47860 `Z`) says "支付ROI".
 */
export const RECORD_SUBJECT_NAMES = Object.freeze({ ...SUBJECT_NAMES, 14: '支付 ROI' });
/**
 * The conversion-target labels of the record text (module 55959 `M`, 8145.471ddc12.js @67381): the same as EXTERNAL_ACTION_NAMES for every code the rule form offers; a plain 326
 * (LiveROIAction) reads "成交\bROI" there — the page's own string holds a backspace (U+0008) between the two words — where EXTERNAL_ACTION_NAMES keeps the enum's name.
 */
export const RECORD_TARGET_NAMES = Object.freeze({ ...EXTERNAL_ACTION_NAMES, 326: '成交\bROI' });
/** The action subjects and types (module 47860 `f`, `b`). */
export const ACTION_SUBJECT_NAMES = Object.freeze({ 1: 'DayBudget', 2: 'TotalBudget', 3: 'OptStatus', 4: 'LowQualityAd', 5: 'OnlyNotification' });
export const ACTION_TYPE_NAMES = Object.freeze({ 0: 'None', 1: 'Improve', 2: 'Lower', 3: 'Set', 4: 'Stop', 5: 'Delete', 6: 'Enable' });

/**
 * A stored rule (`getRuleDetail` → ruleInfo) decoded the way the page decodes it for its form. Nothing is invented: a code the tables do not know keeps its code and
 * a null name; the ROI target is recognised only for the four exact triples the page produces (and named as the page's option), anything else is the plain code.
 */
export function decodeRuleDetail(detail) {
    const conditions = Array.isArray(detail.conditions) ? detail.conditions : [];
    const actions = Array.isArray(detail.actions) ? detail.actions : [];
    const name = (table, code) => (Number.isSafeInteger(code) && Object.hasOwn(table, code) ? table[code] : null);
    return {
        conditions: conditions.map((c) => {
            const roi = roiTarget(c.externalAction, c.deepExternalAction, c.deepBidType);
            return {
                subject: c.subject ?? null, subjectName: name(SUBJECT_NAMES, c.subject), timeScope: c.timeScope ?? null, conditionType: c.conditionType ?? null, value: c.value ?? null, options: c.options ?? null,
                target: roi ? { kind: 'roi', label: roi.label, form: roi.ui } : c.externalAction === undefined || c.externalAction === null ? null : { kind: 'plain', code: c.externalAction, label: name(EXTERNAL_ACTION_NAMES, c.externalAction) },
            };
        }),
        actions: actions.map((a) => ({
            subject: a.subject ?? null, subjectName: name(ACTION_SUBJECT_NAMES, a.subject), actionType: a.actionType ?? null, actionTypeName: name(ACTION_TYPE_NAMES, a.actionType),
            value: a.value ?? null, valueType: a.valueType ?? null, limitType: a.limitType ?? null, limitValue: a.limitValue ?? null, frequencyScope: a.frequencyScope ?? null, frequencyCount: a.frequencyCount ?? null,
        })),
    };
}
