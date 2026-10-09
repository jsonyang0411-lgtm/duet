// The 千川 Tools auto-rule FORM as the page holds it: its six 常用规则模版, and the converter that turns the form into the request body (`onSubmit`,
// `transformConditions`, `transformActions`, `transformActionItem`, `transformTime` of async_RuleDetail.f55d90a8.js). Pure functions, no I/O.
// Evidence grade B: read from the page's own front-end code (public scripts, read 2026-09-30); no rule has ever been created or read back on the real platform
// (the account's native page forbids creating one), so nothing here was seen on the wire. Offsets are character offsets in the raw script named (CJK is stored as \uXXXX there).
//
// What it is for: a test can prove that every body the page's converter can emit from a form the page's own validators accept is one the typed spec
// (tools-spec.mjs ruleSpec) accepts, and that the six templates, completed with the values the page leaves to the operator, become valid specs.
// The command files do not call it: a spec IS the wire body, this module is how its shape is checked against the page.
//
// The form model (Formily values; the fields from @147663 `ObjectType` to @169536 `Name`, the reactions @125300-128000, the methods @129400-146000):
//   Name, ObjectType (1 账户, 2 计划组, 3 投放计划), ObjectIds [{ id, budgetMode }] (plans) or CompaignObjectIds [{ id }] (plan groups), ExecuteLogic (1 all, 2 any),
//   Conditions [{ Subject, TimeScope, ConditionType, Value, Options, ExternalAction }],
//   actions { Status, DayBudget, TotalBudget } where a budget is { Value: { beforeSelectValue: 1|2|3, afterSelectValue: 0|1, value }, LimitType, LimitValue, FrequencyScope: { beforeSelectValue: 1, value } },
//   ExecuteTimeType, ExecuteWeek, PeriodTime, SendMessage (1 send, 2 not), NoticeTerminals, NoticeType, NoticeFrequencyRule.
// `Status` is the 执行 choice (module 47860 `g`): 1 修改预算, 2 暂停, 3 DeleteLowEfficient, 4 暂停低效计划, 5 开启, 6 发送通知.

import { RULE_ROI_TARGETS } from './tools-spec.mjs';

/**
 * The unit of a condition's value per metric (module 47860 `z`, the `type` of each entry): "%" for 消耗 (as a share of the budget), 点击率 (4) and 转化率 (7), "" (no unit)
 * for the ROI metrics and for 低效计划数, yuan / times / count for the rest. Only the test "is it a percent" matters to the body: ValueType is 1 for a percent and 0 otherwise
 * (`transformConditions` @138734: `"%"===y.bh[i]?.type?1:0`), where the spend metric in MONEY mode (Options 2) is looked up as metric 0 (元).
 */
const PERCENT_METRICS = new Set([1, 4, 7]);

/** The form value of a condition's target (ExternalAction) as the page's `J` turns it into the body's fields: the four ROI options become a deep bid. */
function targetFields(formValue) {
    const roi = RULE_ROI_TARGETS.find((t) => t.ui === formValue);
    if (roi) return { ExternalAction: roi.external, DeepExternalAction: roi.deep, ...(roi.bid === undefined ? {} : { DeepBidType: roi.bid }) };
    return { ExternalAction: formValue };
}

/**
 * The page's `transformActionItem` @137214: a budget field as a body action. A "修改为" (3) action keeps only Subject, ActionType, Value, ValueType; the others add the limit
 * (LimitType is set to the ActionType when the operator chose a limit, and LimitValue is dropped when there is none) and the daily count.
 */
export function actionItem(item, subject = 1) {
    const { Value, LimitType, LimitValue, FrequencyScope } = item;
    const { beforeSelectValue: actionType, afterSelectValue: valueType, value } = Value;
    const count = Number(FrequencyScope.value);
    let out = actionType === 3
        ? { Subject: subject, ActionType: actionType, Value: value, ValueType: valueType }
        : { Subject: subject, ActionType: actionType, Value: value, ValueType: valueType, LimitType, LimitValue, FrequencyScope: FrequencyScope.beforeSelectValue, FrequencyCount: count };
    if (LimitType) out = { ...out, LimitType: actionType };
    if (out.LimitType === 0) { out = { ...out }; delete out.LimitValue; }
    return out;
}

/** The page's `transformActions` @137703: the 执行 choice and the budget fields that are shown (`showDayBudget` / `showTotalBudget` are the page's visibility of the two budget fields). */
export function actionsFromForm(actions, { showDayBudget = true, showTotalBudget = false } = {}) {
    switch (actions.Status) {
        case 2: return [{ Subject: 3, ActionType: 4 }];
        case 4: return [{ Subject: 4, ActionType: 4 }];
        case 5: return [{ Subject: 3, ActionType: 6 }];
        case 6: return [{ Subject: 5, ActionType: 0 }];
        default: {
            const out = [];
            if (showDayBudget) out.push(actionItem(actions.DayBudget));
            if (showTotalBudget) out.push(actionItem(actions.TotalBudget, 2));
            return out;
        }
    }
}

/**
 * The page's `transformConditions` @138734: each row plus its ValueType and its target fields; a template 6 (账户余额不足预警) row always reads "今日". The row is what the form
 * holds after its reactions: the unit choice (Options) exists only on 消耗 and the conversion target only on 转化数 / 转化率 / 转化成本 of a plan rule (the other fields are
 * hidden and their values cleared: `showConditionUnit` and `showConditionTarget` @141319, the fields @150956 and @151979).
 */
export function conditionsFromForm(conditions, { templateIndex = 0, objectType = 3 } = {}) {
    return conditions.map(({ Options, ExternalAction, ...row }) => {
        const metric = row.Subject === 1 && Options === 2 ? 0 : row.Subject;
        const shownTarget = objectType === 3 && [6, 7, 8].includes(row.Subject);
        return {
            ...row, ...(row.Subject === 1 ? { Options } : {}), ValueType: PERCENT_METRICS.has(metric) ? 1 : 0, TimeScope: templateIndex !== 6 ? row.TimeScope : 1,
            ...targetFields(shownTarget ? ExternalAction : undefined),
        };
    });
}

/** The page's `transformTime` @138507: a fixed time (type 3) is sent as FixedTime [time], every other frequency as PeriodTime [from, to]. */
export function timeFromForm({ ExecuteTimeType, ExecuteWeek, PeriodTime }) {
    const times = Array.isArray(PeriodTime) ? PeriodTime : [PeriodTime];
    return ExecuteTimeType === 3 ? { ExecuteTimeType, ExecuteWeek, FixedTime: times } : { ExecuteTimeType, ExecuteWeek, PeriodTime: times };
}

/**
 * What the form's reactions leave in the notice fields (async_RuleDetail: `*(SendMessage,ObjectType)` @126445, `actions.Status` @154777, the SendMessage field @162840):
 *  - 发送通知 (Status 6, only a notification) hides NoticeType (value cleared) and fixes SendMessage to 1;
 *  - SendMessage 2 ("不发送") hides NoticeTerminals (value cleared);
 *  - an account rule (ObjectType 1), or SendMessage 2, hides NoticeFrequencyRule (value cleared).
 * A field the operator never touched is undefined and goes out as its default (see ruleFromForm).
 */
export function effectiveNotice(form) {
    const sendMessage = form.actions.Status === 6 ? 1 : (form.SendMessage ?? 1);
    return {
        SendMessage: sendMessage,
        NoticeType: form.actions.Status === 6 ? undefined : form.NoticeType,
        NoticeTerminals: sendMessage === 2 ? undefined : form.NoticeTerminals,
        NoticeFrequencyRule: form.ObjectType === 1 || sendMessage === 2 ? undefined : form.NoticeFrequencyRule,
    };
}

/**
 * The page's `onSubmit` @139110: the request body of a rule (create: this; edit: `{ RuleId, ...this }`). The notice fields the operator never touched (or the page hid) go out as
 * their defaults: NoticeType 0, NoticeTerminals [], NoticeFrequencyRule 0.
 */
export function ruleFromForm(form, options = {}) {
    const notice = effectiveNotice(form);
    const body = {
        Name: form.Name, ObjectType: form.ObjectType, ExecuteLogic: form.ExecuteLogic,
        Conditions: conditionsFromForm(form.Conditions, { ...options, objectType: form.ObjectType }), actions: actionsFromForm(form.actions, options), ExecuteTime: timeFromForm(form),
        NoticeType: notice.NoticeType ?? 0, NoticeTerminals: notice.NoticeTerminals ?? [], NoticeFrequencyRule: notice.NoticeFrequencyRule ?? 0,
    };
    // The object pickers are shown (and keep a value) only for their own type (the `ObjectType` field's reaction @147663: ObjectIds visible for 3, CompaignObjectIds for 2).
    if (form.ObjectType === 3 && form.ObjectIds) body.ObjectIds = form.ObjectIds.map((o) => o.id);
    if (form.ObjectType === 2 && form.CompaignObjectIds) body.ObjectIds = form.CompaignObjectIds.map((o) => o.id);
    return JSON.parse(JSON.stringify(body)); // what goes on the wire: undefined keys are gone
}

/** The form's own initial values (async_RuleDetail field definitions @147663-169536: ObjectType 3, ExecuteLogic 1, Status 1, ExecuteTimeType 1, SendMessage 1, NoticeTerminals [1, 2] = `defaultNoticeTerminals`). */
export function emptyRuleForm() {
    return {
        Name: '', ObjectType: 3, ExecuteLogic: 1, Conditions: [],
        actions: { Status: 1 }, ExecuteTimeType: 1, ExecuteWeek: [], PeriodTime: ['', ''],
        SendMessage: 1, NoticeTerminals: [1, 2],
    };
}

const EVERY_DAY = [1, 2, 3, 4, 5, 6, 0];
const budget = (before, unit, value, limitType = 0) => ({
    Value: { beforeSelectValue: before, afterSelectValue: unit, value }, LimitType: limitType, FrequencyScope: { beforeSelectValue: 1, value: '5' },
});

/**
 * The six 常用规则模版 (async_RuleDetail @29793-31800, `Template_1` … `Template_6`; the list page's cards are module 8928 `y` @9059 in 8928.6955771d.js: 投放调控 = 1 提升竞价日预算 and 2 提升优质计划预算,
 * 计划清理 = 3 超成本计划关停 and 4 低效计划关停, 通知预警 = 5 自动盯盘通知 and 6 账户余额不足预警). Each is what the page puts in the form before the operator edits it:
 * a template leaves out what only the operator knows (the plans to apply to, most thresholds), so a preset is NOT a complete spec. `NameFragment` is the page's name stem
 * (the page names the rule `<date>_<NameFragment>_<time>`). The templates' own fields that the page disables while one is open are not modelled (they do not change the body).
 */
export const RULE_TEMPLATES = Object.freeze({
    1: {
        NameFragment: '提升竞价日预算', ObjectType: 1, ExecuteLogic: 1,
        Conditions: [{ Subject: 1, TimeScope: 1, ConditionType: 1, Value: '80', Options: 1 }],
        actions: { Status: 1, DayBudget: budget(1, 1, '10') }, ExecuteTimeType: 1, ExecuteWeek: EVERY_DAY, PeriodTime: ['00:00', '23:59'], NoticeType: 1,
    },
    2: {
        NameFragment: '提升优质计划预算', ObjectType: 3, ExecuteLogic: 1,
        Conditions: [{ Subject: 1, TimeScope: 1, ConditionType: 1, Value: '80', Options: 1 }, { Subject: 11, TimeScope: 2, ConditionType: 1 }],
        actions: { Status: 1, DayBudget: budget(1, 1, '10'), TotalBudget: budget(1, 1, '10') }, ExecuteTimeType: 1, ExecuteWeek: EVERY_DAY, PeriodTime: ['00:00', '23:59'], NoticeType: 1,
    },
    3: {
        NameFragment: '超成本计划关停', ObjectType: 3, ExecuteLogic: 1,
        Conditions: [{ Subject: 1, TimeScope: 1, ConditionType: 1, Value: '50', Options: 1 }, { Subject: 8, ExternalAction: 96, TimeScope: 2, ConditionType: 1 }],
        actions: { Status: 2 }, ExecuteTimeType: 1, ExecuteWeek: EVERY_DAY, PeriodTime: ['00:00', '23:59'], NoticeType: 1,
    },
    4: {
        NameFragment: '低效计划关停', ObjectType: 3, ExecuteLogic: 1,
        Conditions: [{ Subject: 1, TimeScope: 3, ConditionType: 2, Options: 2 }, { Subject: 6, TimeScope: 3, ConditionType: 2 }],
        actions: { Status: 2 }, ExecuteTimeType: 2, ExecuteWeek: EVERY_DAY, PeriodTime: ['00:00', '23:59'],
    },
    5: { NameFragment: '自动盯盘通知', ObjectType: 3, actions: { Status: 6 }, ExecuteTimeType: 1, ExecuteWeek: EVERY_DAY, PeriodTime: ['00:00', '23:59'] },
    6: {
        NameFragment: '账户余额不足预警', ObjectType: 1, ExecuteLogic: 1, Conditions: [{ Subject: 16, ConditionType: 2, Options: 2 }],
        actions: { Status: 6 }, ExecuteTimeType: 1, ExecuteWeek: EVERY_DAY, PeriodTime: ['00:00', '23:59'],
    },
});

/**
 * A template as the page opens it (`form.setValues(Template)`, async_RuleDetail `mounted` @132937): the form's initial values under the template's own. The name is
 * the page's `<date>_<NameFragment>_<time>`; here it is the fragment alone (the stamp is the operator's clock).
 */
export function templateForm(index) {
    const { NameFragment, ...preset } = RULE_TEMPLATES[index];
    return { ...emptyRuleForm(), ...preset, Name: NameFragment };
}
