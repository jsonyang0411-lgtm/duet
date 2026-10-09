// Typed specifications for QC-12 / QC-17. Not a generic JSON-to-endpoint escape hatch.
// Evidence: docs/QIANCHUAN-TOOLS.md (native form builders and exact field casing); the audience groups added in round 4 and the page's own
// validators are cited in tools2-audience-form.mjs (audience) and next to each rule check below (async_RuleDetail.f55d90a8.js,
// 7860.54a0d702.js module 47860; front-end code, grade B).
import fs from 'node:fs';
import crypto from 'node:crypto';
import { usageError } from '../../errors.mjs';
import { findRepeatedKey } from './create-plan-file.mjs';
import { EXTRA_AUDIENCE_FIELDS, crowdSystemCount, validateExtras, weightedLength } from './tools2-audience-form.mjs';

export const object = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
// A field named like an option ("--name") is reported as that option; every other field is a field of the spec file.
const fail = (field, why) => { throw usageError(field.startsWith('--') ? `${field}: ${why}` : `--spec ${field}: ${why}`); };
export function keys(v, allowed, field) {
    if (!object(v)) fail(field, 'must be an object');
    if (Object.keys(v).some((k) => !allowed.includes(k))) fail(field, 'contains an unsupported field');
}
function choice(v, allowed, field) { if (!allowed.includes(v)) fail(field, `must be one of ${allowed.join(', ')}`); }
function array(v, field, min = 0, max = 500) {
    if (!Array.isArray(v) || v.length < min || v.length > max) fail(field, `needs ${min}..${max} entries`);
    if (new Set(v.map(canonical)).size !== v.length) fail(field, 'duplicate entries');
}
function choices(v, allowed, field, min = 0) { array(v, field, min); v.forEach((x) => choice(x, allowed, field)); }
export function id(v, field = 'id') {
    if (typeof v !== 'string' || !/^[1-9]\d{0,31}$/.test(v)) fail(field, 'must be a canonical positive digit STRING');
    return v;
}
function ids(v, field, min = 0, max = 500) { array(v, field, min, max); v.forEach((x) => id(x, field)); }
/** Trimmed text without control characters, at most `max` UTF-16 units. */
function text(v, field, max, empty = false) {
    if (typeof v !== 'string' || (!empty && !v.length) || v !== v.trim() || v.length > max || /[\x00-\x1f\x7f]/.test(v)) fail(field, `must be trimmed text, at most ${max} UTF-16 units`);
}
/**
 * Trimmed text without control characters, at most `max` characters by the PAGE's own count (`E_`, see weightedLength: a CJK character counts
 * for one, other characters for half, rounded up as a whole). The package name (20), its description (50) and the rule name (50) use it.
 */
function pageText(v, field, max, empty = false) {
    if (typeof v !== 'string' || (!empty && !v.length) || v !== v.trim() || weightedLength(v) > max || /[\x00-\x1f\x7f]/.test(v)) {
        fail(field, `must be trimmed text of at most ${max} characters by the page's own count (a CJK character counts 1, any other 0.5, rounded up)`);
    }
}
function decimal(v, field, { min = 0, max = Number.MAX_SAFE_INTEGER, precision = 2, above = false } = {}) {
    // String values are intentional: the page's inputs submit decimal strings, never binary-money arithmetic. `above`: the minimum itself is not a value (the page's `le`
    // refuses a value that is not above the minimum when the metric has no upper bound).
    if (typeof v !== 'string' || !/^(0|[1-9]\d*)(\.\d+)?$/.test(v) || (v.split('.')[1]?.length ?? 0) > precision || !Number.isFinite(Number(v)) || Number(v) < min || (above && Number(v) <= min) || Number(v) > max) {
        fail(field, above ? `needs a decimal STRING above ${min} (the page refuses ${min} on a metric without an upper bound), at most ${precision} fractional digits`
            : `needs a decimal STRING in ${min}..${max}, at most ${precision} fractional digits`);
    }
}
export function canonical(v) {
    if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
    if (object(v)) return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}`;
    return JSON.stringify(v);
}
export const fingerprint = (v) => crypto.createHash('sha256').update(canonical(v)).digest('hex');
export function readSpec(file, kind) {
    let raw, value;
    try {
        if (typeof file !== 'string' || !fs.statSync(file).isFile() || fs.statSync(file).size > 100_000) throw Error();
        raw = fs.readFileSync(file, 'utf8'); value = JSON.parse(raw);
        if (findRepeatedKey(raw)) throw Error();
    } catch { throw usageError('--spec needs a regular JSON file of at most 100 KB, without duplicate keys or excessive nesting'); }
    return kind === 'rule' ? ruleSpec(value) : audienceSpec(value);
}

// ---------------------------------------------------------------------------------------------------------------------
// Auto rules

/**
 * The conversion targets a rule condition can carry (the page's option lists, module 47860 `N`, `G`, `Q`, `k`): 0 unlimited; 96 商品购买,
 * 269 粉丝提升, 270 点赞评论, 171 进入直播间, 167 直播间商品点击, 172 直播间下单, 169 直播间成交, 187 直播间粉丝提升, 164 直播间评论; 476 品牌种草,
 * 482 商品加热, 492 直播加热 (these three only on accounts whose whitelist shows them). 326 (LiveROIAction) was accepted by an earlier round and is
 * not one the page's rule form offers; it stays accepted.
 */
export const RULE_EXTERNAL_ACTIONS = Object.freeze([0, 96, 269, 270, 171, 167, 172, 169, 187, 164, 476, 482, 492, 326]);
/**
 * The ROI targets the page turns into a deep bid (module 47860 `J`): [ExternalAction, DeepExternalAction, DeepBidType] and the page's own
 * option that produces it. DeepExternalAction 326 is `roi`; DeepBidType 21 is COMMISSION_ROI and 1 is customBid. 佣金ROI and 结算ROI show only
 * on accounts with the whitelist flags comm_roi_adv / settlement_roi, which this tool cannot see: the platform decides.
 */
export const RULE_ROI_TARGETS = Object.freeze([
    { external: 169, deep: 326, bid: undefined, ui: 10326, label: '支付ROI (Special_ROI)' },
    { external: 96, deep: 326, bid: undefined, ui: 12326, label: '商品支付ROI (Video_ROI)' },
    { external: 169, deep: 326, bid: 21, ui: 14326, label: '佣金ROI (CommissionROI)' },
    { external: 481, deep: 326, bid: 1, ui: 15326, label: '结算ROI (SettleROI)' },
]);
/**
 * The ROI option the page's reader (`Y` of module 47860) makes of a stored ExternalAction + DeepExternalAction + DeepBidType, in the page's own order: 佣金ROI (169, 326, 21),
 * 结算ROI (481, 326, 1), 商品支付ROI (96, 326, any bid), 支付ROI (169, 326, any bid); null for anything else (then the form holds the plain ExternalAction).
 */
export function roiTarget(external, deep, bid) {
    const by = (ui) => RULE_ROI_TARGETS.find((t) => t.ui === ui);
    if (external === 169 && deep === 326 && bid === 21) return by(14326);
    if (external === 481 && deep === 326 && bid === 1) return by(15326);
    if (external === 96 && deep === 326) return by(12326);
    if (external === 169 && deep === 326) return by(10326);
    return null;
}
/** The value the page's form holds for a condition's target: an ROI triple becomes its own option, anything else is the ExternalAction. */
export function uiExternalAction(c) {
    const roi = roiTarget(c.ExternalAction, c.DeepExternalAction, c.DeepBidType);
    return roi ? roi.ui : c.ExternalAction;
}
/**
 * The metrics whose value rule in the page's table (module 47860 `z`, 7860.54a0d702.js @13514) has `max: null` — 展示次数 2, 点击次数 3, 转化数 6, 下单订单金额 9, 下单订单数 10,
 * 成交订单金额 12, 成交订单数 13 — take a value ABOVE 0, not 0 itself: the page's numeric validator `le` (async_RuleDetail @39733) tests `d <= min` whenever there is no maximum
 * (`!n && !i && d <= o` for the whole numbers, `!i && (… || d <= o)` for the amounts), so a 0 is refused there. A metric with a maximum keeps 0 (`o && d < o` does nothing for min 0).
 */
const NO_UPPER_BOUND_SUBJECTS = Object.freeze([2, 3, 6, 9, 10, 12, 13]);
/** The conversion-metric subjects that carry a target: the page shows the field only for 转化数 (6), 转化率 (7) and 转化成本 (8) of PLAN rules (`showConditionTarget`). */
const TARGET_SUBJECTS = [6, 7, 8];
/** The page's FrequencyCount validator: whole 1..20 ("修改次数不得超过20次", "修改次数需大于0"). */
const MAX_FREQUENCY_COUNT = 20;
/**
 * The budget rules of the page's action fields (async_RuleDetail.f55d90a8.js: the 日预算 field `actions.DayBudget` @156008 with its `Value` validator (`minN:100` @157346) and its
 * `LimitValue` rule (`minMsg:2===` @158690), the 总预算 field with `minN:100` @160838 and `minMsg:2===` @162193, and the page's numeric validator `le` @39733): a set-to budget ("修改为", in yuan) is 1000..10000000 for an account rule and 300..10000000
 * for a plan-group or plan rule; a raise or a cut by percent is 0..100; a raise or a cut in yuan is at least 100 ("预算修改幅度需>=100元"); a limit ("上限" / "下限")
 * is 1000..9999999.99 for an account rule and 300..9999999.99 otherwise; every number has at most two decimals.
 */
const budgetFloor = (objectType) => (objectType === 1 ? 1000 : 300);
const MAX_SET_BUDGET = 10_000_000;
const MAX_BUDGET_LIMIT = 9999999.99;
const MIN_ADJUSTMENT_YUAN = 100;
/** The page's object pickers stop at 100 plans ("已达到单次绑定计划上限100个") and at 100 plan groups ("已达到单次绑定计划组上限100个"): `max-length` 100 @111885, `maxLength:100` @118348; the tips @108411 and @117526. */
export const MAX_BOUND_OBJECTS = 100;
/**
 * The 执行 (Status) choices the page offers per object type (`actionsStatusOptions` @130018, `actionsStatusOptionsLowEffect` @130098; module 47860 `x` @3922, `S` @3844, `h` @4000 in 7860.54a0d702.js): plan-group and plan rules
 * may change the daily budget, pause (3/4), switch on (3/6) or notify; an ACCOUNT rule may only change the bidding daily budget, stop low-efficiency plans or notify — it
 * has no "暂停" and no "开启". The total budget is a plan-rule action (shown only when a chosen plan has a total budget).
 */
export const RULE_ACTION_SUBJECTS = Object.freeze({ 1: [1, 4, 5], 2: [1, 3, 5], 3: [1, 2, 3, 5] });

/**
 * A budget action (Subject 1 daily, 2 total) as the page's action fields validate it (see the constants above for the numbers):
 *  - ActionType 3 (修改为): in yuan only (the page fixes the unit and hides the limit and the count), set-to range by object type;
 *  - ActionType 1 / 2 (提高 / 降低): by percent 0..100 (this tool also refuses 0) or by yuan at least 100; an optional limit (LimitType 0, or the action's own type:
 *    "上限" for a raise, "下限" for a cut) of 1000 / 300 .. 9999999.99; for a raise by yuan the limit may not be below the amount ("修改预算不可超过指定限制");
 *    FrequencyScope 1 (每日) and a whole FrequencyCount 1..20 ("修改次数不得超过20次", "修改次数需大于0").
 */
function budgetAction(a, objectType) {
    choice(a.ActionType, [1, 2, 3], 'ActionType'); choice(a.ValueType, [0, 1], 'ValueType');
    const floor = budgetFloor(objectType);
    if (a.ActionType === 3) {
        keys(a, ['Subject', 'ActionType', 'Value', 'ValueType'], 'set-budget action');
        choice(a.ValueType, [0], 'set-budget ValueType');
        decimal(a.Value, 'actions.Value', { min: floor, max: MAX_SET_BUDGET });
        return;
    }
    if (a.ValueType === 1) decimal(a.Value, 'actions.Value', { min: 0.01, max: 100 });
    else decimal(a.Value, 'actions.Value', { min: MIN_ADJUSTMENT_YUAN });
    choice(a.LimitType, [0, a.ActionType], 'LimitType');
    if (a.LimitType === 0) { if (a.LimitValue !== undefined) fail('LimitValue', 'omit it when LimitType is 0'); }
    else {
        decimal(a.LimitValue, 'LimitValue', { min: floor, max: MAX_BUDGET_LIMIT });
        // validateBudgetValue @144937 / the LimitValue reaction @127900 ("修改预算不可超过指定限制"): only a RAISE by yuan is compared with its limit.
        if (a.ActionType === 1 && a.ValueType === 0 && Number(a.LimitValue) < Number(a.Value)) fail('LimitValue', 'the change (Value) must not exceed the limit (the page refuses it)');
    }
    choice(a.FrequencyScope, [1], 'FrequencyScope');
    if (!Number.isSafeInteger(a.FrequencyCount) || a.FrequencyCount < 1 || a.FrequencyCount > MAX_FREQUENCY_COUNT) fail('FrequencyCount', `must be a whole number 1..${MAX_FREQUENCY_COUNT} (the page's own limit; the native converter uses Number)`);
}

export function ruleSpec(v) {
    keys(v, ['Name', 'ObjectType', 'ObjectIds', 'ExecuteLogic', 'Conditions', 'actions', 'ExecuteTime', 'NoticeType', 'NoticeTerminals', 'NoticeFrequencyRule'], 'rule');
    pageText(v.Name, 'Name', 50);
    choice(v.ObjectType, [1, 2, 3], 'ObjectType');
    if (v.ObjectType === 1) { if (v.ObjectIds !== undefined) fail('ObjectIds', 'account rules omit this field'); }
    else ids(v.ObjectIds, 'ObjectIds', 1, MAX_BOUND_OBJECTS);
    choice(v.ExecuteLogic, [1, 2], 'ExecuteLogic');
    array(v.Conditions, 'Conditions', 1, 5);
    for (const c of v.Conditions) {
        keys(c, ['Subject', 'TimeScope', 'ConditionType', 'Value', 'ValueType', 'Options', 'ExternalAction', 'DeepExternalAction', 'DeepBidType'], 'Conditions[]');
        // Subject 0 is the front end's "Unknown" (8928.6955771d.js): the page only USES 0 to pick the unit of a spend-in-money condition and never sends it.
        choice(c.Subject, Array.from({ length: 16 }, (_, i) => i + 1), 'Subject');
        // 低效计划数 (15) and 竞价投放账户可用余额 (16) are offered by the page only to ACCOUNT rules (the Subject field's data source).
        if ([15, 16].includes(c.Subject) && v.ObjectType !== 1) fail('Subject', 'the low-efficiency (15) and account-balance (16) metrics exist only for account rules (ObjectType 1)');
        choice(c.TimeScope, [1, 2, 3], 'TimeScope'); choice(c.ConditionType, [1, 2], 'ConditionType');
        if (c.Subject === 15 && c.ConditionType !== 1) fail('ConditionType', 'the low-efficiency metric fixes the comparison to 1 (>=): the page disables the field');
        if (c.Subject === 1) choice(c.Options, [1, 2], 'Options');
        else if (c.Options !== undefined) fail('Options', 'only supported for spend (Subject 1)');
        const percent = (c.Subject === 1 && c.Options === 1) || [4, 7].includes(c.Subject);
        choice(c.ValueType, [percent ? 1 : 0], 'ValueType');
        const whole = [2, 3, 6, 10, 13, 15].includes(c.Subject);
        decimal(c.Value, 'Value', { precision: whole ? 0 : 2, min: c.Subject === 15 ? 1 : [11, 14].includes(c.Subject) ? 0.01 : 0,
            max: percent || [11, 14].includes(c.Subject) ? 100 : [1, 5, 8, 16].includes(c.Subject) ? 9999999.99 : Number.MAX_SAFE_INTEGER,
            above: NO_UPPER_BOUND_SUBJECTS.includes(c.Subject) });
        if (c.Subject === 15) choice(c.Value, ['1'], 'Value'); // the page fixes and disables the value at "1"
        // The conversion target: only plan rules on the conversion metrics, exactly as the page shows the field (it clears the value otherwise).
        if (c.ExternalAction !== undefined || c.DeepExternalAction !== undefined || c.DeepBidType !== undefined) {
            if (v.ObjectType !== 3 || !TARGET_SUBJECTS.includes(c.Subject)) fail('Conditions[]', 'a conversion target belongs to plan rules (ObjectType 3) on the conversion metrics 6, 7 and 8; the page hides and clears it otherwise');
            if (c.DeepExternalAction !== undefined || c.DeepBidType !== undefined) {
                if (!RULE_ROI_TARGETS.some((t) => c.ExternalAction === t.external && c.DeepExternalAction === t.deep && c.DeepBidType === t.bid)) {
                    fail('Conditions[]', `a deep-bid target must be exactly one the page produces: ${RULE_ROI_TARGETS.map((t) => `${t.label} = ExternalAction ${t.external}, DeepExternalAction ${t.deep}${t.bid === undefined ? '' : `, DeepBidType ${t.bid}`}`).join('; ')}`);
                }
            } else choice(c.ExternalAction, RULE_EXTERNAL_ACTIONS, 'ExternalAction');
        } else if (v.ObjectType === 3 && TARGET_SUBJECTS.includes(c.Subject)) {
            // The page declares its ExternalAction field `required:""` (async_RuleDetail @151109, the field itself @150956) — the Vue shorthand for required — wherever it is shown, and it is shown on these
            // metrics of plan rules. Grade B: a read of front-end code; if a real capture shows the platform taking a plan rule without one, this check can be relaxed.
            fail('ExternalAction', 'the page requires a conversion target on 转化数 / 转化率 / 转化成本 of a plan rule (0 means unlimited)');
        }
    }
    // The page disables every metric that another condition row already uses (setSubjectDisabledList @135408 / updateSubjects @136896): a metric is used once. That is the page's own form, not a platform
    // rule that was ever seen; a spec the page cannot produce is refused rather than sent.
    if (new Set(v.Conditions.map((c) => c.Subject)).size !== v.Conditions.length) fail('Conditions', 'a metric can be used by one condition only (the page disables the metrics already chosen)');
    // "All conditions" (ExecuteLogic 1) with two or more DIFFERENT conversion targets is refused by the page ("规则条件设置不合理"): validateConditionsActions.
    if (v.ExecuteLogic === 1 && v.Conditions.length > 1) {
        const targets = v.Conditions.map(uiExternalAction).filter(Boolean);
        if (targets.length > 1 && new Set(targets).size === targets.length) fail('Conditions', 'conditions that must all hold cannot name several different conversion targets (the page refuses it)');
    }
    array(v.actions, 'actions', 1, 2);
    for (const a of v.actions) {
        keys(a, ['Subject', 'ActionType', 'Value', 'ValueType', 'LimitType', 'LimitValue', 'FrequencyScope', 'FrequencyCount'], 'actions[]');
        choice(a.Subject, [1, 2, 3, 4, 5], 'actions.Subject');
        // The total-budget action ("operate-ad2") exists only for plan rules; the daily-budget one for every type, but for a plan rule only when a chosen plan has a daily budget
        // (the platform decides per object). 暂停 / 开启 (3) exist for plan-group and plan rules only, the low-efficiency stop (4) for account rules only.
        if (a.Subject === 2 && v.ObjectType !== 3) fail('actions.Subject', 'the total-budget action exists only for plan rules (ObjectType 3)');
        if (!RULE_ACTION_SUBJECTS[v.ObjectType].includes(a.Subject)) {
            fail('actions.Subject', a.Subject === 3 ? 'pausing and switching on (Subject 3) are offered by the page to plan-group and plan rules only: an account rule may change the bidding daily budget, stop low-efficiency plans or notify'
                : 'stopping low-efficiency plans (Subject 4) is an account-rule action (ObjectType 1)');
        }
        if ([3, 4, 5].includes(a.Subject)) {
            keys(a, ['Subject', 'ActionType'], 'actions[]');
            choice(a.ActionType, a.Subject === 3 ? [4, 6] : a.Subject === 4 ? [4] : [0], 'ActionType');
            if (v.actions.length !== 1) fail('actions', 'status/notification actions cannot be combined');
        } else budgetAction(a, v.ObjectType);
    }
    if (new Set(v.actions.map((a) => a.Subject)).size !== v.actions.length) fail('actions', 'duplicate action subject');
    const low = v.Conditions.some((c) => c.Subject === 15);
    if (low !== (v.actions[0].Subject === 4) || (low && v.Conditions.length !== 1)) fail('Conditions', 'low-efficiency condition requires its sole matching action');
    keys(v.ExecuteTime, ['ExecuteTimeType', 'ExecuteWeek', 'PeriodTime', 'FixedTime'], 'ExecuteTime');
    const t = v.ExecuteTime;
    choice(t.ExecuteTimeType, [1, 2, 3, 4], 'ExecuteTimeType'); choices(t.ExecuteWeek, [0, 1, 2, 3, 4, 5, 6], 'ExecuteWeek', 1);
    const times = t.ExecuteTimeType === 3 ? t.FixedTime : t.PeriodTime;
    if ((t.ExecuteTimeType === 3 && t.PeriodTime !== undefined) || (t.ExecuteTimeType !== 3 && t.FixedTime !== undefined)) fail('ExecuteTime', 'provide only the matching time field');
    array(times, 'times', t.ExecuteTimeType === 3 ? 1 : 2, t.ExecuteTimeType === 3 ? 1 : 2);
    times.forEach((x) => { if (typeof x !== 'string' || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(x)) fail('times', 'use HH:mm'); });
    if (t.ExecuteTimeType !== 3 && times[0] >= times[1]) fail('PeriodTime', 'end must be after start on the same day');
    if (t.ExecuteTimeType !== 3) {
        const minutes = (x) => Number(x.slice(0, 2)) * 60 + Number(x.slice(3));
        const interval = { 1: 30, 2: 60, 4: 10 }[t.ExecuteTimeType];
        let startMinute = minutes(times[0]) % 60, endMinute = minutes(times[1]) % 60;
        if (t.ExecuteTimeType === 4) { startMinute %= 10; endMinute %= 10; if (startMinute > endMinute) endMinute += 10; }
        if (minutes(times[1]) - minutes(times[0]) < interval && !(startMinute < interval && endMinute >= interval)) fail('PeriodTime', 'does not pass the native frequency/time-range validator');
    }
    choice(v.NoticeType, [0, 1, false, true], 'NoticeType'); choices(v.NoticeTerminals, [1, 2], 'NoticeTerminals');
    choice(v.NoticeFrequencyRule, [0, 1, false, true], 'NoticeFrequencyRule');
    // The notice fields the page hides, and what it then sends (async_RuleDetail: the `*(SendMessage,ObjectType)` reaction @126445, the `actions.Status` reaction @154777, the SendMessage field @162840, `onSubmit` @139110:
    // NoticeType ?? 0, NoticeTerminals ?? [], NoticeFrequencyRule ?? 0):
    //  - 发送通知 (only a notification) hides NoticeType and fixes "send" to on, so it needs at least one channel ("请至少选择一个通知方式");
    //  - an account rule, or a rule that sends no message (no channel), hides NoticeFrequencyRule.
    const on = (x) => x === true || x === 1;
    const sends = v.NoticeTerminals.length > 0;
    if (v.actions[0].Subject === 5) {
        if (on(v.NoticeType)) fail('NoticeType', 'a notification-only rule hides this option in the page (it sends 0)');
        if (!sends) fail('NoticeTerminals', 'a notification-only rule needs a channel: the page fixes "send notification" to on and asks for at least one way (1 站内信, 2 App 推送)');
    }
    if ((v.ObjectType === 1 || !sends) && on(v.NoticeFrequencyRule)) {
        fail('NoticeFrequencyRule', `the page hides this option ${v.ObjectType === 1 ? 'for account rules' : 'when no notification is sent (no channel)'} and sends 0`);
    }
    return structuredClone(v);
}

// ---------------------------------------------------------------------------------------------------------------------
// Audience packages

export const AUDIENCE_FIELDS = ['audienceType', 'district', 'locationType', 'city', 'cityDivide', 'areaReverse', 'qcLimitedRegion', 'regionVer', 'gender', 'age', 'platform', 'ac', 'autoExtendEnabled', 'autoExtendTargets', 'customCrowdEnabled', 'retargetingTags', 'retargetingTagsExclude', 'smartInterestAction', ...EXTRA_AUDIENCE_FIELDS];
/** The most region codes one spec may name: a reversed selection is the COMPLEMENT of what the user ticked and can be long (county level). */
const MAX_REGION_CODES = 5000;
/**
 * The test for an emoji in a package name or description. The page tests with `jW` (module 82863, 8145.471ddc12.js @28037), which matches an emoji regular expression built by module
 * 60809 (not among the saved scripts, so the exact pattern is not known), and refuses the name ("不支持输入 emoji 字符") and the description alike (8145 @548704 and @549801:
 * `E_(desc) > 50 ? … : jW(desc) ? "不支持输入 emoji 字符"`). This test is conservative — every pictographic or emoji-presentation character (flags included), and the keycap
 * sequences — so that it refuses a few plain symbols the page may let through rather than let an emoji through.
 */
const EMOJI = /\p{Extended_Pictographic}|\p{Emoji_Presentation}|[#*0-9]\uFE0F?\u20E3/u;
export const hasEmoji = (v) => typeof v === 'string' && EMOJI.test(v);
/** A package name as the page accepts it: trimmed, at most 20 characters by the page's count, no emoji (a conservative emoji test). */
export function packageName(v, field = 'name') {
    pageText(v, field, 20);
    if (hasEmoji(v)) fail(field, 'emoji/symbol names are not supported');
    return v;
}
/** A package description as the page accepts it: trimmed (may be empty), at most 50 characters by the page's count, no emoji (the page: 不支持输入 emoji 字符). */
export function packageDesc(v, field = 'desc') {
    pageText(v, field, 50, true);
    if (hasEmoji(v)) fail(field, 'emoji characters are not supported in a description (the page refuses them: 不支持输入 emoji 字符)');
    return v;
}
export function audienceSpec(v) {
    keys(v, ['name', 'desc', 'audience'], 'package'); packageName(v.name); packageDesc(v.desc);
    const a = v.audience; keys(a, AUDIENCE_FIELDS, 'audience');
    choice(a.audienceType, [0, 2], 'audienceType'); choice(a.district, ['all', 'select', 'county'], 'district');
    choice(a.autoExtendEnabled, [0, 1], 'autoExtendEnabled');
    if (a.district !== 'all') {
        ids(a.city, 'city', 1, MAX_REGION_CODES); choice(a.locationType, [1, 2, 3, 4], 'locationType');
        // A reversed selection is what the page submits after asking the platform for the complement (get-districts-reverse, keyed by regionVer);
        // the spec carries the list AS SENT, and only with a regionVer (without one the page uses a local region table this tool does not have).
        choice(a.areaReverse, [false, true], 'areaReverse');
        if (a.areaReverse === true && (typeof a.regionVer !== 'string' || a.regionVer === '')) fail('areaReverse', 'a reversed region list needs the regionVer it was computed for (see qianchuan audience-districts-reverse)');
        choice(a.cityDivide, [0], 'cityDivide');
        if (a.regionVer !== undefined) text(a.regionVer, 'regionVer', 40);
    } else if (['city', 'locationType', 'cityDivide', 'areaReverse', 'regionVer'].some((k) => a[k] !== undefined)) fail('district', 'all omits the regional fields, as the native converter does');
    if (a.district === 'all' || a.locationType === 4) choice(a.qcLimitedRegion, [1, 2], 'qcLimitedRegion');
    else if (a.qcLimitedRegion !== undefined) fail('qcLimitedRegion', 'regional form includes it only for locationType 4');
    if (a.qcLimitedRegion !== undefined) choice(a.qcLimitedRegion, [1, 2], 'qcLimitedRegion');
    if (a.gender !== undefined) choice(a.gender, [1, 2], 'gender');
    if (a.age !== undefined) choices(a.age, [2, 3, 4, 5, 6], 'age', 1);
    if (a.platform !== undefined) { choices(a.platform, [1, 2], 'platform', 1); if (a.platform.length > 1) fail('platform', 'omit for all platforms'); }
    if (a.ac !== undefined) choices(a.ac, [1, 2, 3, 4, 7], 'ac', 1);
    if (a.autoExtendEnabled === 1) choices(a.autoExtendTargets, ['region', 'gender', 'age', 'interest_action', 'custom_audience'], 'autoExtendTargets', 1);
    else if (a.autoExtendTargets !== undefined) fail('autoExtendTargets', 'omit when disabled');
    if (a.customCrowdEnabled !== undefined) {
        choice(a.customCrowdEnabled, [1], 'customCrowdEnabled'); ids(a.retargetingTags, 'retargetingTags'); ids(a.retargetingTagsExclude, 'retargetingTagsExclude');
        // The page's own rule: enabled with nothing chosen is refused; the three system options (高关注数、高活跃、抖音号粉丝) count as chosen.
        if (!a.retargetingTags.length && !a.retargetingTagsExclude.length && crowdSystemCount(a) === 0) fail('customCrowdEnabled', 'needs a selected crowd');
        if (a.retargetingTags.some((x) => a.retargetingTagsExclude.includes(x))) fail('retargetingTags', 'a crowd cannot be both included and excluded');
    } else if (a.retargetingTags !== undefined || a.retargetingTagsExclude !== undefined) fail('customCrowdEnabled', 'required when setting crowds');
    // smartInterestAction 1 (smart) as before; 0 opens the manual behaviour/interest fields; the rest of the added groups are checked together.
    validateExtras(a);
    return structuredClone(v);
}
