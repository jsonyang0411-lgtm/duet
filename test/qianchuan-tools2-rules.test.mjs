import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { main } from '../src/cli.mjs';
import { pageFactory, AAVID } from './qianchuan-write-helpers.mjs';
import { RULE_BASE } from '../src/commands/qianchuan/tools-state.mjs';
import { AVAILABILITY_PATH } from '../src/commands/qianchuan/rule-availability.mjs';
import { MAX_BOUND_OBJECTS, RULE_ACTION_SUBJECTS, RULE_EXTERNAL_ACTIONS, RULE_ROI_TARGETS, roiTarget, ruleSpec, uiExternalAction } from '../src/commands/qianchuan/tools-spec.mjs';
import { applyReport, decodeRuleDetail, projectRecord, recordActionsText, recordConditionsText } from '../src/commands/qianchuan/tools2-rule-results.mjs';

// The auto-rule side of the tools domain: the spec rules the page's own form has (and this tool used not to), complex ROI conditions, the per-object result
// of a rule write, the record rows and the availability per goal. The platform is a fake; every id, name and number is made up. Rule creation is OFFLINE-ONLY:
// the real account's native page forbids it.
const R = '9300000000000201', NEW = '9300000000000401';
const PLANS = ['9300000000000101', '9300000000000102', '9300000000000103'];
const open = { isForbid: false, isHitLiveR1GrayList: false, isHitLiveR1UgWhiteList: false, isHitLiveR1AwemeWhiteList: false };
const ok = (data) => ({ status_code: 0, message: 'success', data });
const throwsUsage = (fn, re) => assert.throws(fn, (e) => e.code === 'USAGE' && (re === undefined || re.test(e.message)), String(re));

const plan = (over = {}) => ({
    Name: 'Fixture-rule', ObjectType: 3, ObjectIds: [PLANS[0]], ExecuteLogic: 1,
    Conditions: [{ Subject: 1, Options: 2, TimeScope: 1, ConditionType: 1, Value: '300', ValueType: 0 }],
    actions: [{ Subject: 3, ActionType: 4 }],
    ExecuteTime: { ExecuteTimeType: 1, ExecuteWeek: [1, 2, 3, 4, 5, 6, 0], PeriodTime: ['00:00', '23:59'] },
    NoticeType: 0, NoticeTerminals: [], NoticeFrequencyRule: 0, ...over,
});
const account = (over = {}) => ({
    Name: 'Fixture-account-rule', ObjectType: 1, ExecuteLogic: 1,
    Conditions: [{ Subject: 15, TimeScope: 1, ConditionType: 1, Value: '1', ValueType: 0 }], actions: [{ Subject: 4, ActionType: 4 }],
    ExecuteTime: { ExecuteTimeType: 2, ExecuteWeek: [1], PeriodTime: ['09:00', '18:00'] }, NoticeType: 1, NoticeTerminals: [1, 2], NoticeFrequencyRule: 0, ...over,
});
const conversion = (target, extra = {}) => ({ Subject: 6, TimeScope: 2, ConditionType: 1, Value: '5', ValueType: 0, ...target, ...extra });
const budget = (over = {}) => ({ Subject: 1, ActionType: 1, Value: '100', ValueType: 0, LimitType: 1, LimitValue: '1000', FrequencyScope: 1, FrequencyCount: 2, ...over });

test('the ROI targets are exactly the page\'s four (module 47860 J) and are read back the way the page reads them (Y)', () => {
    assert.deepEqual(RULE_ROI_TARGETS.map((t) => [t.external, t.deep, t.bid, t.ui]), [[169, 326, undefined, 10326], [96, 326, undefined, 12326], [169, 326, 21, 14326], [481, 326, 1, 15326]]);
    assert.equal(roiTarget(169, 326, 21).ui, 14326); assert.equal(roiTarget(481, 326, 1).ui, 15326);
    assert.equal(roiTarget(96, 326, undefined).ui, 12326); assert.equal(roiTarget(169, 326, undefined).ui, 10326);
    assert.equal(roiTarget(169, 326, 7).ui, 10326, 'the page reads any other bid type of 169/326 as 支付ROI');
    assert.equal(roiTarget(481, 326, undefined), null); assert.equal(roiTarget(169, undefined, undefined), null); assert.equal(roiTarget(96, 1, undefined), null);
    assert.equal(uiExternalAction({ ExternalAction: 169 }), 169); assert.equal(uiExternalAction({ ExternalAction: 169, DeepExternalAction: 326 }), 10326);
    assert.deepEqual(RULE_EXTERNAL_ACTIONS, [0, 96, 269, 270, 171, 167, 172, 169, 187, 164, 476, 482, 492, 326]);
});

test('conversion targets: only plan rules on the conversion metrics carry them; every plain code and the four ROI triples are accepted, nothing else', () => {
    for (const code of RULE_EXTERNAL_ACTIONS) ruleSpec(plan({ Conditions: [conversion({ ExternalAction: code })] }));
    for (const subject of [6, 7, 8]) ruleSpec(plan({ Conditions: [conversion({ ExternalAction: 96 }, { Subject: subject, ValueType: subject === 7 ? 1 : 0 })] }));
    for (const t of RULE_ROI_TARGETS) ruleSpec(plan({ Conditions: [conversion({ ExternalAction: t.external, DeepExternalAction: t.deep, ...(t.bid === undefined ? {} : { DeepBidType: t.bid }) })] }));
    // not where the page shows the field
    throwsUsage(() => ruleSpec(plan({ Conditions: [{ Subject: 1, Options: 2, TimeScope: 1, ConditionType: 1, Value: '300', ValueType: 0, ExternalAction: 96 }] })), /conversion target/);
    throwsUsage(() => ruleSpec(plan({ ObjectType: 2, Conditions: [conversion({ ExternalAction: 96 })] })), /conversion target/);
    throwsUsage(() => ruleSpec(account({ Conditions: [conversion({ ExternalAction: 96 })], actions: [{ Subject: 3, ActionType: 4 }] })), /conversion target/);
    // a code the page does not offer
    for (const code of [481, 999, '96', -1, null, 10326, 12326]) throwsUsage(() => ruleSpec(plan({ Conditions: [conversion({ ExternalAction: code })] })), /ExternalAction/);
    // deep-bid combinations that are not one of the four
    for (const bad of [{ ExternalAction: 169, DeepExternalAction: 326, DeepBidType: 1 }, { ExternalAction: 96, DeepExternalAction: 326, DeepBidType: 21 }, { ExternalAction: 96, DeepExternalAction: 325 },
        { ExternalAction: 481, DeepExternalAction: 326 }, { ExternalAction: 481, DeepExternalAction: 326, DeepBidType: 21 }, { DeepExternalAction: 326 }, { DeepBidType: 21 },
        { ExternalAction: 169, DeepBidType: 21 }, { ExternalAction: 169, DeepExternalAction: '326' }]) {
        throwsUsage(() => ruleSpec(plan({ Conditions: [conversion(bad)] })), /deep-bid|ExternalAction/);
    }
});

test('"all conditions" with several DIFFERENT conversion targets is refused (the page\'s validateConditionsActions); the same target twice, or "any", is fine', () => {
    const two = (a, b, logic) => plan({ ExecuteLogic: logic, Conditions: [conversion(a), conversion(b, { Subject: 8, Value: '2.5' })] });
    throwsUsage(() => ruleSpec(two({ ExternalAction: 96 }, { ExternalAction: 169 }, 1)), /several different conversion targets/);
    throwsUsage(() => ruleSpec(two({ ExternalAction: 169 }, { ExternalAction: 169, DeepExternalAction: 326 }, 1)), /several different/); // 169 and 支付ROI are two options of the form
    throwsUsage(() => ruleSpec(two({ ExternalAction: 169, DeepExternalAction: 326 }, { ExternalAction: 169, DeepExternalAction: 326, DeepBidType: 21 }, 1)), /several different/);
    ruleSpec(two({ ExternalAction: 96 }, { ExternalAction: 96 }, 1));
    ruleSpec(two({ ExternalAction: 96 }, { ExternalAction: 169 }, 2));
    ruleSpec(plan({ ExecuteLogic: 1, Conditions: [conversion({ ExternalAction: 96 }), { Subject: 1, Options: 2, TimeScope: 1, ConditionType: 1, Value: '300', ValueType: 0 }] }));
    const three = plan({ ExecuteLogic: 1, Conditions: [conversion({ ExternalAction: 96 }), conversion({ ExternalAction: 96 }, { Subject: 8, Value: '2' }), conversion({ ExternalAction: 169 }, { Subject: 7, ValueType: 1 })] });
    ruleSpec(three); // three targets, two distinct: the page only refuses when they are ALL different
});

test('metrics: 1..16 (0 is the page\'s "Unknown"); low-efficiency and balance exist only for account rules, and low-efficiency is fixed to ">=" and "1"', () => {
    for (const subject of [0, 17, -1, '1', null]) throwsUsage(() => ruleSpec(plan({ Conditions: [{ Subject: subject, Options: 2, TimeScope: 1, ConditionType: 1, Value: '1', ValueType: 0 }] })), /Subject/);
    throwsUsage(() => ruleSpec(plan({ Conditions: [{ Subject: 15, TimeScope: 1, ConditionType: 1, Value: '1', ValueType: 0 }], actions: [{ Subject: 4, ActionType: 4 }] })), /account rules/);
    throwsUsage(() => ruleSpec(plan({ ObjectType: 2, Conditions: [{ Subject: 16, TimeScope: 1, ConditionType: 2, Value: '100', ValueType: 0 }] })), /account rules/);
    ruleSpec(account());
    ruleSpec(account({ Conditions: [{ Subject: 16, TimeScope: 1, ConditionType: 2, Value: '100.5', ValueType: 0 }], actions: [{ Subject: 5, ActionType: 0 }], NoticeType: 0 }));
    throwsUsage(() => ruleSpec(account({ Conditions: [{ Subject: 15, TimeScope: 1, ConditionType: 2, Value: '1', ValueType: 0 }] })), /ConditionType/);
    throwsUsage(() => ruleSpec(account({ Conditions: [{ Subject: 15, TimeScope: 1, ConditionType: 1, Value: '2', ValueType: 0 }] })), /Value/);
    throwsUsage(() => ruleSpec(account({ Conditions: [{ Subject: 15, TimeScope: 1, ConditionType: 1, Value: '1', ValueType: 0 }], actions: [{ Subject: 3, ActionType: 4 }] })), /pausing and switching on/);
    throwsUsage(() => ruleSpec(account({ Conditions: [{ Subject: 15, TimeScope: 1, ConditionType: 1, Value: '1', ValueType: 0 }], actions: [budget()] })), /low-efficiency condition requires its sole matching action/);
    throwsUsage(() => ruleSpec(account({ Conditions: [{ Subject: 16, TimeScope: 1, ConditionType: 2, Value: '5', ValueType: 0 }], actions: [{ Subject: 4, ActionType: 4 }] })), /low-efficiency condition requires its sole matching action/);
    throwsUsage(() => ruleSpec(account({ Conditions: [{ Subject: 15, TimeScope: 1, ConditionType: 1, Value: '1', ValueType: 0 }, { Subject: 16, TimeScope: 1, ConditionType: 2, Value: '5', ValueType: 0 }] })), /low-efficiency/);
});

test('budget actions: the total budget is a plan-rule action, pause / switch-on are not account actions, the count is the page\'s 1..20', () => {
    ruleSpec(plan({ actions: [budget()] }));
    ruleSpec(plan({ actions: [budget(), budget({ Subject: 2, ActionType: 2, LimitType: 2, LimitValue: '500' })] }));
    ruleSpec(plan({ actions: [{ Subject: 2, ActionType: 3, Value: '800', ValueType: 0 }] }));
    throwsUsage(() => ruleSpec(plan({ ObjectType: 2, ObjectIds: [PLANS[0]], actions: [budget({ Subject: 2, ActionType: 2, LimitType: 2 })] })), /total-budget/);
    throwsUsage(() => ruleSpec(account({ Conditions: [{ Subject: 16, TimeScope: 1, ConditionType: 2, Value: '5', ValueType: 0 }], actions: [{ Subject: 2, ActionType: 3, Value: '1800', ValueType: 0 }] })), /total-budget/);
    ruleSpec(plan({ ObjectType: 2, actions: [budget()] })); ruleSpec(account({ Conditions: [{ Subject: 16, TimeScope: 1, ConditionType: 2, Value: '5', ValueType: 0 }], actions: [budget({ LimitValue: '1000' })] }));
    for (const n of [1, 20]) ruleSpec(plan({ actions: [budget({ FrequencyCount: n })] }));
    for (const n of [0, 21, -1, 2.5, '2', null]) throwsUsage(() => ruleSpec(plan({ actions: [budget({ FrequencyCount: n })] })), /FrequencyCount/);
    for (const n of [0, 21, 2.5, '2', null]) throwsUsage(() => ruleSpec(plan({ actions: [{ Subject: 2, ActionType: 2, Value: '100', ValueType: 0, LimitType: 0, FrequencyScope: 1, FrequencyCount: n }] })), /FrequencyCount/);
    throwsUsage(() => ruleSpec(plan({ actions: [budget({ FrequencyScope: 2 })] })), /FrequencyScope/);
});

test('budget action numbers are the page\'s own (set-to 1000 / 300 .. 10000000, percent, at least 100 yuan, limits 1000 / 300 .. 9999999.99, two decimals)', () => {
    const set = (over, objectType = 3) => (objectType === 1
        ? account({ Conditions: [{ Subject: 16, TimeScope: 1, ConditionType: 2, Value: '5', ValueType: 0 }], actions: [{ Subject: 1, ActionType: 3, Value: '1000', ValueType: 0, ...over }] })
        : plan({ ObjectType: objectType, actions: [{ Subject: 1, ActionType: 3, Value: '300', ValueType: 0, ...over }] }));
    // 修改为 (set to): yuan only, no limit, no count; 1000 for an account rule, 300 for a plan group or a plan, at most 1e7
    for (const type of [2, 3]) { ruleSpec(set({ Value: '300' }, type)); ruleSpec(set({ Value: '10000000' }, type)); ruleSpec(set({ Value: '300.25' }, type)); throwsUsage(() => ruleSpec(set({ Value: '299.99' }, type)), /Value/); throwsUsage(() => ruleSpec(set({ Value: '10000000.01' }, type)), /Value/); }
    ruleSpec(set({ Value: '1000' }, 1)); ruleSpec(set({ Value: '10000000' }, 1));
    for (const v of ['999.99', '300', '0', '100', '10000000.01']) throwsUsage(() => ruleSpec(set({ Value: v }, 1)), /Value/, v);
    throwsUsage(() => ruleSpec(set({ ValueType: 1 })), /set-budget ValueType/);
    for (const extra of [{ LimitType: 0 }, { LimitType: 3, LimitValue: '500' }, { FrequencyScope: 1 }, { FrequencyCount: 2 }]) throwsUsage(() => ruleSpec(set(extra)), /set-budget action/);
    ruleSpec(plan({ actions: [{ Subject: 2, ActionType: 3, Value: '300', ValueType: 0 }] }));
    throwsUsage(() => ruleSpec(plan({ actions: [{ Subject: 2, ActionType: 3, Value: '299', ValueType: 0 }] })), /Value/);
    // 提高 / 降低 by percent: 0..100 (this tool also refuses 0), two decimals
    for (const type of [1, 2]) {
        const pct = (value) => plan({ actions: [budget({ ActionType: type, ValueType: 1, Value: value, LimitType: 0, LimitValue: undefined })] });
        for (const v of ['0.01', '10', '99.99', '100']) ruleSpec(pct(v));
        for (const v of ['0', '100.01', '101', '-1', '5.005', '1e1', ' 5', '5 ', '+5', '']) throwsUsage(() => ruleSpec(pct(v)), /Value/, v);
    }
    // by yuan: at least 100 (the page's "预算修改幅度需>=100元"), two decimals, no upper bound
    for (const type of [1, 2]) {
        const yuan = (value) => plan({ actions: [budget({ ActionType: type, ValueType: 0, Value: value, LimitType: 0, LimitValue: undefined })] });
        for (const v of ['100', '100.5', '99999999']) ruleSpec(yuan(v));
        for (const v of ['99.99', '99', '0.01', '0', '100.001']) throwsUsage(() => ruleSpec(yuan(v)), /Value/, v);
    }
    // limits: 上限 for a raise, 下限 for a cut; 1000 (account) / 300 (others) .. 9999999.99; LimitType is 0 or the action's own type
    const limit = (over, type = 3) => (type === 1
        ? account({ Conditions: [{ Subject: 16, TimeScope: 1, ConditionType: 2, Value: '5', ValueType: 0 }], actions: [budget(over)] })
        : plan({ ObjectType: type, actions: [budget(over)] }));
    for (const type of [2, 3]) { ruleSpec(limit({ LimitValue: '300' }, type)); ruleSpec(limit({ LimitValue: '9999999.99' }, type)); throwsUsage(() => ruleSpec(limit({ LimitValue: '299.99' }, type)), /LimitValue/); throwsUsage(() => ruleSpec(limit({ LimitValue: '10000000' }, type)), /LimitValue/); }
    ruleSpec(limit({ LimitValue: '1000' }, 1)); throwsUsage(() => ruleSpec(limit({ LimitValue: '999.99' }, 1)), /LimitValue/); throwsUsage(() => ruleSpec(limit({ LimitValue: '300' }, 1)), /LimitValue/);
    ruleSpec(limit({ ActionType: 2, LimitType: 2, LimitValue: '300' })); throwsUsage(() => ruleSpec(limit({ ActionType: 2, LimitType: 1, LimitValue: '300' })), /LimitType/); throwsUsage(() => ruleSpec(limit({ LimitType: 2, LimitValue: '300' })), /LimitType/);
    throwsUsage(() => ruleSpec(limit({ LimitType: 0 })), /LimitValue|omit/); // LimitValue 1000 left on a no-limit action
    throwsUsage(() => ruleSpec(limit({ LimitValue: undefined })), /LimitValue/);
    // a raise by yuan may not exceed its limit; a cut, or a percent, is not compared with it (the page compares only the first)
    ruleSpec(limit({ Value: '1000', LimitValue: '1000' })); throwsUsage(() => ruleSpec(limit({ Value: '1000.01', LimitValue: '1000' })), /must not exceed the limit/);
    ruleSpec(limit({ ActionType: 2, LimitType: 2, Value: '1000', LimitValue: '400' })); ruleSpec(limit({ ValueType: 1, Value: '90', LimitValue: '300' }));
    // two decimals at most, digits only
    for (const v of ['300.001', '1e3', ' 300', '+300', '300.']) throwsUsage(() => ruleSpec(limit({ LimitValue: v })), /LimitValue/, v);
    assert.deepEqual([MAX_BOUND_OBJECTS], [100]);
});

test('which actions an object type offers: an account rule has no pause and no switch-on, a plan-group rule no total budget, stopping low-efficiency plans is an account action', () => {
    assert.deepEqual(RULE_ACTION_SUBJECTS, { 1: [1, 4, 5], 2: [1, 3, 5], 3: [1, 2, 3, 5] });
    const pause = { Subject: 3, ActionType: 4 }, on = { Subject: 3, ActionType: 6 }, notify = { Subject: 5, ActionType: 0 }, lowStop = { Subject: 4, ActionType: 4 };
    const acct = (actions, over = {}) => account({ Conditions: [{ Subject: 16, TimeScope: 1, ConditionType: 2, Value: '5', ValueType: 0 }], actions, NoticeTerminals: [1], NoticeType: 0, ...over });
    for (const type of [2, 3]) { ruleSpec(plan({ ObjectType: type, actions: [pause] })); ruleSpec(plan({ ObjectType: type, actions: [on] })); ruleSpec(plan({ ObjectType: type, actions: [notify], NoticeTerminals: [1] })); }
    throwsUsage(() => ruleSpec(acct([pause])), /pausing and switching on/); throwsUsage(() => ruleSpec(acct([on])), /pausing and switching on/);
    ruleSpec(acct([notify])); ruleSpec(acct([budget({ LimitValue: '1000' })]));
    for (const type of [2, 3]) throwsUsage(() => ruleSpec(plan({ ObjectType: type, Conditions: [{ Subject: 1, Options: 2, TimeScope: 1, ConditionType: 1, Value: '1', ValueType: 0 }], actions: [lowStop] })), /low-efficiency|account-rule/);
    ruleSpec(account()); // the low-efficiency stop with its own metric
    throwsUsage(() => ruleSpec(plan({ actions: [pause, notify] })), /cannot be combined/);
    throwsUsage(() => ruleSpec(plan({ actions: [budget(), pause] })), /cannot be combined/);
    throwsUsage(() => ruleSpec(plan({ actions: [budget(), budget({ Value: '200' })] })), /duplicate action subject/);
    throwsUsage(() => ruleSpec(plan({ actions: [budget(), budget()] })), /duplicate entries/);
});

test('the conversion target is required where the page shows the field (plan rules on 转化数 / 转化率 / 转化成本), and a metric is used once', () => {
    for (const subject of [6, 7, 8]) {
        const row = { Subject: subject, TimeScope: 2, ConditionType: 1, Value: '5', ValueType: subject === 7 ? 1 : 0 };
        throwsUsage(() => ruleSpec(plan({ Conditions: [row] })), /requires a conversion target/);
        ruleSpec(plan({ Conditions: [{ ...row, ExternalAction: 0 }] }));
        ruleSpec(plan({ ObjectType: 2, Conditions: [row] })); // a plan-group rule has no such field
    }
    const spend = { Subject: 1, Options: 2, TimeScope: 1, ConditionType: 1, Value: '300', ValueType: 0 };
    throwsUsage(() => ruleSpec(plan({ Conditions: [spend, { ...spend, Options: 1, Value: '50', ValueType: 1 }] })), /one condition only/);
    throwsUsage(() => ruleSpec(plan({ Conditions: [{ Subject: 4, TimeScope: 1, ConditionType: 1, Value: '1', ValueType: 1 }, { Subject: 4, TimeScope: 2, ConditionType: 2, Value: '2', ValueType: 1 }] })), /one condition only/);
    ruleSpec(plan({ Conditions: [spend, { Subject: 4, TimeScope: 1, ConditionType: 1, Value: '1', ValueType: 1 }] }));
});

test('at most 100 plans or plan groups are bound to one rule (the page\'s pickers stop there); an account rule binds none', () => {
    const ids = (n) => Array.from({ length: n }, (_, i) => `9400000000${String(i + 1).padStart(6, '0')}`);
    for (const type of [2, 3]) { ruleSpec(plan({ ObjectType: type, ObjectIds: ids(100) })); throwsUsage(() => ruleSpec(plan({ ObjectType: type, ObjectIds: ids(101) })), /ObjectIds/); }
    throwsUsage(() => ruleSpec(plan({ ObjectIds: [] })), /ObjectIds/); throwsUsage(() => ruleSpec(plan({ ObjectIds: undefined })), /ObjectIds/);
    throwsUsage(() => ruleSpec(account({ ObjectIds: [PLANS[0]] })), /ObjectIds/);
});

test('the notice fields the page hides are sent as 0 / []: a spec that sets them is one the page cannot produce', () => {
    const notify = { Subject: 5, ActionType: 0 };
    // NoticeFrequencyRule: hidden for account rules and when no message is sent
    throwsUsage(() => ruleSpec(account({ NoticeFrequencyRule: 1 })), /NoticeFrequencyRule/); throwsUsage(() => ruleSpec(account({ NoticeFrequencyRule: true })), /account rules/);
    ruleSpec(account({ NoticeFrequencyRule: 0 })); ruleSpec(account({ NoticeFrequencyRule: false }));
    throwsUsage(() => ruleSpec(plan({ NoticeTerminals: [], NoticeFrequencyRule: 1 })), /no notification is sent/); ruleSpec(plan({ NoticeTerminals: [], NoticeFrequencyRule: 0 }));
    for (const type of [2, 3]) { ruleSpec(plan({ ObjectType: type, NoticeTerminals: [2], NoticeFrequencyRule: 1 })); ruleSpec(plan({ ObjectType: type, NoticeTerminals: [1, 2], NoticeFrequencyRule: true })); }
    // a notification-only rule: NoticeType hidden (0), at least one channel, for plan, plan-group and account rules alike
    for (const type of [1, 2, 3]) {
        const make = (over) => (type === 1 ? account({ Conditions: [{ Subject: 16, TimeScope: 1, ConditionType: 2, Value: '5', ValueType: 0 }], actions: [notify], NoticeType: 0, NoticeTerminals: [1], NoticeFrequencyRule: 0, ...over })
            : plan({ ObjectType: type, actions: [notify], NoticeType: 0, NoticeTerminals: [1], NoticeFrequencyRule: 0, ...over }));
        ruleSpec(make({})); ruleSpec(make({ NoticeTerminals: [2] })); ruleSpec(make({ NoticeTerminals: [1, 2] })); ruleSpec(make({ NoticeType: false }));
        throwsUsage(() => ruleSpec(make({ NoticeType: 1 })), /notification-only/); throwsUsage(() => ruleSpec(make({ NoticeType: true })), /notification-only/);
        throwsUsage(() => ruleSpec(make({ NoticeTerminals: [] })), /needs a channel/);
    }
    // any other action keeps the choice of NoticeType and of sending nothing
    ruleSpec(plan({ NoticeType: 1, NoticeTerminals: [] })); ruleSpec(plan({ NoticeType: true, NoticeTerminals: [1], NoticeFrequencyRule: 1 }));
});

test('every rule spec the earlier round accepted and the page can still produce is accepted', () => {
    ruleSpec(JSON.parse(fs.readFileSync(path.resolve('docs/examples/qianchuan-rule-spec.json'), 'utf8')));
    ruleSpec(plan({ actions: [{ Subject: 3, ActionType: 6 }] }));
    ruleSpec(plan({ actions: [{ Subject: 5, ActionType: 0 }], NoticeType: false, NoticeTerminals: [2], NoticeFrequencyRule: false }));
    for (const type of [1, 2, 4]) ruleSpec(plan({ ExecuteTime: { ExecuteTimeType: type, ExecuteWeek: [0, 6], PeriodTime: ['00:00', '23:59'] } }));
    ruleSpec(plan({ ExecuteTime: { ExecuteTimeType: 3, ExecuteWeek: [3], FixedTime: ['12:30'] } }));
    ruleSpec(plan({ Conditions: [{ Subject: 4, TimeScope: 3, ConditionType: 2, Value: '2.5', ValueType: 1 }, { Subject: 11, TimeScope: 2, ConditionType: 1, Value: '1.5', ValueType: 0 }] }));
});

// ---------------------------------------------------------------------------------------------------------------------
// through the tool: create, the read-back of deep-bid fields, the per-object result, records, availability, decoding

const lower = (v) => Object.fromEntries(Object.entries(v).map(([k, x]) => [k[0].toLowerCase() + k.slice(1), x]));
const stored = (spec, extra = {}) => ({
    ruleName: spec.Name, objectType: spec.ObjectType, executeLogic: spec.ExecuteLogic, conditions: spec.Conditions.map(lower), actions: spec.actions.map(lower), executeTime: lower(spec.ExecuteTime),
    noticeType: spec.NoticeType, noticeTerminals: spec.NoticeTerminals, noticeFrequencyRule: spec.NoticeFrequencyRule, ...extra,
});

function rulePlatform(s, hook = () => undefined) {
    return async (request) => {
        const { url, method } = request;
        const custom = await hook(request, s); if (custom !== undefined) return custom;
        const p = url.pathname;
        if (p === AVAILABILITY_PATH) return ok(s.flags ?? open);
        if (p === `${RULE_BASE}ruleList`) {
            const list = s.exists ? [{ ruleId: s.id, ruleName: s.spec.Name, status: s.status, bindObjectCount: String((s.spec.ObjectIds ?? []).length) }] : [];
            return ok({ ruleList: list, pagination: { totalNum: String(list.length) }, allowMaxCount: s.allowMax ?? '100', advRuleCount: s.advCount ?? String(list.length) });
        }
        if (p === `${RULE_BASE}getRuleDetail`) return ok({ ruleInfo: { ruleId: s.id, ...(s.storedOf ? s.storedOf(s.spec) : stored(s.spec)) } });
        if (p === `${RULE_BASE}getRuleBindObjects`) return ok({ objectList: (s.spec.ObjectIds ?? []).map((objectId) => ({ objectId, objectType: s.spec.ObjectType })) });
        if (p === `${RULE_BASE}isRuleNameExist`) return ok({ isExisted: false });
        assert.equal(method, 'POST', p);
        const { aavid, ...body } = request.body;
        assert.equal(aavid, AAVID);
        s.writes.push({ p, body });
        // createRule takes the spec; updateRuleInfo takes { RuleId, ...spec } and keeps the rule's id
        const { RuleId, ...definition } = body;
        s.spec = definition; s.exists = true; if (RuleId === undefined) s.id = NEW;
        return ok({ objectApplyResult: s.apply ? s.apply(body) : (body.ObjectIds ?? []).map((objectId) => ({ objectId, objectName: `plan-${objectId.slice(-3)}`, applySuccess: true })) });
    };
}
async function run(command, argv, factory) {
    let out = '', err = '';
    const code = await main(['qianchuan', command, ...argv], { env: {}, makeTransport: factory.make, stdout: { write: (v) => { out += v; } }, stderr: { write: (v) => { err += v; } } });
    return { code, out, err, json: () => JSON.parse(out) };
}
function withFile(spec, fn) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-tools2-rule-'));
    const file = path.join(dir, 'rule.json');
    fs.writeFileSync(file, JSON.stringify(spec));
    return Promise.resolve(fn(file)).finally(() => fs.rmSync(dir, { recursive: true, force: true }));
}
const fresh = (extra = {}) => ({ exists: false, id: R, status: 1, spec: plan(), writes: [], ...extra });

test('create with a complex ROI condition: the body is the spec (every deep-bid field), the read-back of the stored lowercase fields verifies', async () => {
    const spec = plan({ ObjectIds: [PLANS[0], PLANS[1]], Conditions: [conversion({ ExternalAction: 169, DeepExternalAction: 326, DeepBidType: 21 }), { Subject: 14, TimeScope: 3, ConditionType: 1, Value: '2.5', ValueType: 0 }],
        actions: [budget()] });
    await withFile(spec, async (file) => {
        const s = fresh(); const f = pageFactory(rulePlatform(s));
        const r = await run('auto-rule-create', ['--spec', file, '--execute'], f);
        assert.equal(r.code, 0, r.err + r.out);
        const post = f.sent.find((x) => x.method === 'POST');
        assert.equal(post.body, JSON.stringify({ ...spec, aavid: AAVID }), 'the body is the spec text, then the account');
        const d = r.json();
        assert.equal(d.items[0].outcome, 'VERIFIED_SUCCESS'); assert.equal(d.createdId, NEW);
        assert.deepEqual(d.applyReport, { received: 2, succeeded: 2, failed: [], expected: 2, problem: null });
        assert.equal(f.made, f.closed);
    });
});

test('a stored condition whose deep-bid field differs from the request is not verified, and neither is an active one nobody asked for', async () => {
    const spec = plan({ Conditions: [conversion({ ExternalAction: 169, DeepExternalAction: 326 })] });
    for (const [label, change] of [
        ['another bid type', (c) => ({ ...c, deepBidType: 21 })],
        ['another deep action', (c) => ({ ...c, deepExternalAction: 0 })],
        ['another target', (c) => ({ ...c, externalAction: 96 })],
    ]) {
        await withFile(spec, async (file) => {
            const s = fresh(); s.storedOf = (sp) => stored(sp, { conditions: sp.Conditions.map(lower).map(change) });
            const r = await run('auto-rule-create', ['--spec', file, '--execute'], pageFactory(rulePlatform(s)));
            assert.equal(r.code, 1, label); assert.notEqual(r.json().items[0].outcome, 'VERIFIED_SUCCESS', label); assert.equal(s.writes.length, 1);
        });
    }
    const plain = plan({ Conditions: [conversion({ ExternalAction: 96 })] });
    await withFile(plain, async (file) => {
        const s = fresh(); s.storedOf = (sp) => stored(sp, { conditions: sp.Conditions.map(lower).map((c) => ({ ...c, deepExternalAction: 326 })) });
        const r = await run('auto-rule-create', ['--spec', file, '--execute'], pageFactory(rulePlatform(s)));
        assert.notEqual(r.json().items[0].outcome, 'VERIFIED_SUCCESS', 'a retained deep bid that the request did not set is not ignored');
    });
});

test('a rule spec the page would not accept is refused before any transport', async () => {
    const bads = [
        plan({ Conditions: [{ Subject: 0, Options: 2, TimeScope: 1, ConditionType: 1, Value: '1', ValueType: 0 }] }),
        plan({ Conditions: [conversion({ ExternalAction: 96 }, { Subject: 1, Options: 2 })] }),
        plan({ actions: [budget({ FrequencyCount: 99 })] }),
        plan({ ExecuteLogic: 1, Conditions: [conversion({ ExternalAction: 96 }), conversion({ ExternalAction: 169 }, { Subject: 8 })] }),
        account({ Conditions: [{ Subject: 15, TimeScope: 1, ConditionType: 1, Value: '3', ValueType: 0 }] }),
    ];
    for (const spec of bads) {
        await withFile(spec, async (file) => {
            const f = pageFactory(() => assert.fail('no request'));
            const r = await run('auto-rule-create', ['--spec', file, '--execute'], f);
            assert.equal(r.code, 2, r.err + r.out); assert.equal(f.made, 0);
        });
    }
});

test('partial bind: the failed objects are named with the platform\'s words, the rule is INDETERMINATE (never a success), the created id is kept', async () => {
    const spec = plan({ ObjectIds: PLANS });
    await withFile(spec, async (file) => {
        const s = fresh({ apply: (body) => body.ObjectIds.map((objectId, i) => (i === 1
            ? { objectId, objectName: 'plan-b', applySuccess: false, failedReason: '计划预算模式不支持该操作' } : { objectId, objectName: `plan-${i}`, applySuccess: true })) });
        const f = pageFactory(rulePlatform(s));
        const r = await run('auto-rule-create', ['--spec', file, '--execute'], f);
        assert.equal(r.code, 1, r.err);
        const d = r.json();
        assert.notEqual(d.items[0].outcome, 'VERIFIED_SUCCESS');
        assert.deepEqual(d.applyReport.failed, [{ objectId: PLANS[1], objectName: 'plan-b', failedReason: '计划预算模式不支持该操作' }]);
        assert.equal(d.applyReport.succeeded, 2); assert.equal(d.applyReport.received, 3);
        assert.match(d.items[0].detail, /1 of 3 object\(s\) were not applied/); assert.match(d.items[0].detail, /计划预算模式不支持该操作/);
        assert.equal(d.createdId, NEW, 'the object needed for cleanup is still found'); assert.match(d.cleanup, new RegExp(NEW));
        assert.equal(s.writes.length, 1);
    });
});

test('applyReport: what the page reads, and what it cannot use', () => {
    assert.deepEqual(applyReport([], null), { received: 0, succeeded: 0, failed: [], expected: null, problem: null });
    assert.deepEqual(applyReport([{ applySuccess: true }, { applySuccess: true }], 2), { received: 2, succeeded: 2, failed: [], expected: 2, problem: null });
    let r = applyReport([{ objectName: 'a', applySuccess: false, failedReason: 'why' }, { applySuccess: true }], 2);
    assert.deepEqual(r.failed, [{ objectId: null, objectName: 'a', failedReason: 'why' }]); assert.match(r.problem, /1 of 2/);
    r = applyReport([{ objectId: PLANS[0], applySuccess: false }], 1);
    assert.deepEqual(r.failed, [{ objectId: PLANS[0], objectName: null, failedReason: null }]); assert.match(r.problem, /no reason given/);
    for (const bad of [null, undefined, {}, 'x', 3]) assert.match(applyReport(bad, 1).problem, /missing or not a list/);
    assert.match(applyReport([{ applySuccess: 'true' }], 1).problem, /no true\/false applySuccess/);
    assert.match(applyReport([null], 1).problem, /no true\/false applySuccess/);
    assert.match(applyReport([{ applySuccess: true }], 2).problem, /1 object result\(s\) for 2 bound object\(s\)/);
    const many = applyReport(Array.from({ length: 8 }, (_, i) => ({ objectName: `o${i}`, applySuccess: false, failedReason: 'r' })), null);
    assert.match(many.problem, /\+3 more/); assert.equal(many.failed.length, 8);
    assert.equal(applyReport([{ objectId: 9007199254740993, applySuccess: false }], null).failed[0].objectId, null, 'an id above 2^53 is not an id');
});

test('an account rule takes an empty per-object result (it binds nothing); a missing one is still an anomaly', async () => {
    await withFile(account(), async (file) => {
        const s = fresh({ apply: () => [] });
        const r = await run('auto-rule-create', ['--spec', file, '--execute'], pageFactory(rulePlatform(s)));
        assert.equal(r.code, 0, r.err + r.out); assert.equal(r.json().items[0].outcome, 'VERIFIED_SUCCESS');
        const s2 = fresh({ apply: () => undefined });
        const r2 = await run('auto-rule-create', ['--spec', file, '--execute'], pageFactory(rulePlatform(s2)));
        assert.equal(r2.code, 1); assert.notEqual(r2.json().items[0].outcome, 'VERIFIED_SUCCESS');
    });
});

test('availability per goal: the page\'s own greying of the goals for each flag combination; existing rules are not gated', async () => {
    const both = { isForbid: true, isHitLiveR1GrayList: true, isHitLiveR1UgWhiteList: false, isHitLiveR1AwemeWhiteList: false };
    const cases = [
        [both, false, { product: false, live: false, all: false }],
        [{ ...both, isHitLiveR1GrayList: false }, true, { product: false, live: true, all: false }], // only the product side is forbidden
        [{ ...both, isForbid: false }, true, { product: true, live: false, all: false }], // only the live side
        [{ ...both, isHitLiveR1AwemeWhiteList: true }, true, { product: false, live: true, all: false }],
        [open, true, { product: true, live: true, all: true }],
    ];
    for (const [flags, canCreate, perGoal] of cases) {
        const r = await run('auto-rule-availability', [], pageFactory(() => ok(flags)));
        assert.equal(r.code, 0, r.err);
        const d = r.json();
        assert.equal(d.canCreate, canCreate); assert.deepEqual(d.perGoal, perGoal);
        assert.deepEqual(d.restrictedGoals, Object.entries(perGoal).filter(([, v]) => !v).map(([k]) => k));
        assert.match(d.kinds.existingRules, /not gated/); assert.match(d.kinds.uniPromotion, /no 全域 rule kind is evidenced/);
        assert.equal(d.permissionVerified, false);
    }
});

test('records: the raw rows stay as sent, and the page\'s record fields are projected (a status code is named, an unknown one keeps its code)', async () => {
    const rows = [
        { ruleId: R, ruleName: 'Fixture-rule', runTime: '2026-09-29 10:00:00', objectType: 3, objectName: 'plan-a', conditions: [{ subject: 1 }], actions: [{ subject: 3 }], status: 1, message: '' },
        { ruleId: 930000000000202, ruleName: 'Other', runTime: '2026-09-29 11:00:00', objectType: 1, objectName: 'acct', conditions: [], actions: [], status: 2, message: 'budget too low' },
        { ruleId: R, status: 3, message: 'not run', extra: 1 },
        { ruleId: R, status: 9, objectType: 7 },
    ];
    const f = pageFactory(() => ok({ records: rows, pagination: { totalNum: '4' } }));
    const r = await run('auto-rule-records', [], f);
    assert.equal(r.code, 0, r.err);
    const d = r.json();
    assert.deepEqual(d.rows, rows, 'rows are the platform\'s');
    assert.deepEqual(d.records[0], { ruleId: R, ruleName: 'Fixture-rule', runTime: '2026-09-29 10:00:00', objectType: 3, objectTypeName: 'Ad', objectName: 'plan-a', conditions: [{ subject: 1 }], actions: [{ subject: 3 }], conditionsText: null, actionsText: null, status: 1, statusName: 'Success', message: '' });
    assert.equal(d.records[1].ruleId, '930000000000202', 'a JSON number that is an exact id is read as its text'); assert.equal(d.records[1].statusName, 'Failed'); assert.equal(d.records[1].objectTypeName, 'Adv');
    assert.deepEqual([d.records[2].statusName, d.records[2].ruleName, d.records[2].conditions, d.records[2].objectType], ['NotRun', null, null, null]);
    assert.deepEqual([d.records[3].status, d.records[3].statusName, d.records[3].objectType, d.records[3].objectTypeName], [9, null, 7, null]);
    assert.match(d.recordFields, /never seen non-empty/); assert.equal(d.rowShape, 'unverified');
    // a per-rule list has the same fields minus the rule and the type
    assert.equal(projectRecord({ objectName: 'x', runTime: 't', status: 2, message: 'm' }).statusName, 'Failed');
    for (const row of [{ ruleId: '007' }, { ruleId: 1.5 }, { ruleId: 9007199254740993 }, { status: '1' }, { objectType: '3' }, { runTime: 5 }, { message: null }]) {
        const p = projectRecord(row); for (const k of ['ruleId', 'status', 'objectType', 'runTime', 'message']) if (k in row) assert.equal(p[k], null, JSON.stringify(row));
    }
});

test('record sentences: the page\'s text components, for what the tables know; null (never a guess) for anything they do not', () => {
    // 满足条件: metric [+ target] + time scope (not for the balance) + comparison + [unit choice + 的] + value + unit, joined by ；
    assert.equal(recordConditionsText([{ subject: 1, timeScope: 1, conditionType: 1, options: 1, value: '80', valueType: 1 }]), '消耗今日>=预算的80%');
    assert.equal(recordConditionsText([{ subject: 1, timeScope: 3, conditionType: 2, options: 2, value: '300', valueType: 0 }]), '消耗7天<=金额的300');
    assert.equal(recordConditionsText([{ subject: 8, timeScope: 2, conditionType: 1, value: '2', valueType: 0, externalAction: 96 }]), '转化成本商品购买3天>=2');
    assert.equal(recordConditionsText([{ subject: 6, timeScope: 3, conditionType: 2, value: 5, valueType: 0, externalAction: 169, deepExternalAction: 326 }]), '转化数支付ROI7天<=5');
    assert.equal(recordConditionsText([{ subject: 6, timeScope: 1, conditionType: 1, value: '1', valueType: 0, externalAction: 169, deepExternalAction: 326, deepBidType: 21 }]), '转化数佣金ROI今日>=1');
    assert.equal(recordConditionsText([{ subject: 16, timeScope: 1, conditionType: 2, options: 2, value: '500', valueType: 0 }]), '竞价投放账户可用余额<=金额的500');
    assert.equal(recordConditionsText([{ subject: 4, timeScope: 1, conditionType: 1, value: '2.5', valueType: 1, externalAction: 0 }, { subject: 2, timeScope: 2, conditionType: 2, value: '100', valueType: 0 }]), '点击率今日>=2.5%；展示次数3天<=100');
    // 执行操作
    assert.equal(recordActionsText([{ subject: 1, actionType: 1 }], 3), '提高日预算'); assert.equal(recordActionsText([{ subject: 2, actionType: 2 }], 3), '降低总预算');
    assert.equal(recordActionsText([{ subject: 1, actionType: 3, value: '500' }], 1), '日预算修改为500'); assert.equal(recordActionsText([{ subject: 2, actionType: 3, value: 800 }], 3), '总预算修改为800');
    assert.equal(recordActionsText([{ subject: 3, actionType: 4 }], 3), '暂停投放计划'); assert.equal(recordActionsText([{ subject: 3, actionType: 6 }], 2), '开启计划组');
    assert.equal(recordActionsText([{ subject: 5, actionType: 0 }], 1), '发送通知'); assert.equal(recordActionsText([{ subject: 4, actionType: 4 }], 1), '暂停低效计划');
    assert.equal(recordActionsText([{ subject: 1, actionType: 1 }, { subject: 2, actionType: 2 }], 3), '提高日预算；降低总预算');
    // what is not a sentence: no list, an empty list, a row that is not an object, a code the maps do not know, a missing value
    for (const bad of [undefined, null, {}, 'x', [], [null], [[]], [{ subject: 99, timeScope: 1, conditionType: 1, value: '1', valueType: 0 }], [{ subject: 1, timeScope: 9, conditionType: 1, options: 1, value: '1', valueType: 1 }],
        [{ subject: 1, timeScope: 1, conditionType: 3, options: 1, value: '1', valueType: 1 }], [{ subject: 1, timeScope: 1, conditionType: 1, options: 7, value: '1', valueType: 1 }], [{ subject: 1, timeScope: 1, conditionType: 1, options: 1, valueType: 1 }],
        [{ subject: 1, timeScope: 1, conditionType: 1, options: 1, value: '1', valueType: 5 }], [{ subject: 8, timeScope: 1, conditionType: 1, value: '1', valueType: 0, externalAction: 12345 }],
        [{ subject: 'constructor', timeScope: 1, conditionType: 1, value: '1', valueType: 0 }]]) assert.equal(recordConditionsText(bad), null, JSON.stringify(bad));
    for (const bad of [undefined, null, {}, 'x', [], [null], [{ subject: 1 }], [{ actionType: 1 }], [{ subject: 9, actionType: 1 }], [{ subject: 1, actionType: 9 }], [{ subject: 1, actionType: 3 }], [{ subject: 3, actionType: 4 }, null],
        [{ subject: 'toString', actionType: 'constructor' }]]) assert.equal(recordActionsText(bad, 3), null, JSON.stringify(bad));
    assert.equal(recordActionsText([{ subject: 3, actionType: 4 }], 9), null, 'an unknown object type has no label for the pause');
    // through the projection: a complete row gets its two sentences, the raw columns stay as sent
    const row = { ruleId: R, ruleName: 'r', runTime: 't', objectType: 3, objectName: 'p', conditions: [{ subject: 1, timeScope: 1, conditionType: 1, options: 1, value: '80', valueType: 1 }], actions: [{ subject: 3, actionType: 4 }], status: 1, message: '' };
    const projected = projectRecord(row);
    assert.equal(projected.conditionsText, '消耗今日>=预算的80%'); assert.equal(projected.actionsText, '暂停投放计划'); assert.deepEqual(projected.conditions, row.conditions);
});

test('rule detail decoding: metric and target names, the ROI option of a deep-bid target, unknown codes keep their code', async () => {
    const spec = plan({ Conditions: [conversion({ ExternalAction: 169, DeepExternalAction: 326, DeepBidType: 21 }), conversion({ ExternalAction: 96 }, { Subject: 8, Value: '2' }), { Subject: 1, Options: 2, TimeScope: 1, ConditionType: 1, Value: '300', ValueType: 0 }],
        ExecuteLogic: 2, actions: [budget()] });
    const s = fresh({ exists: true, spec, status: 2 });
    s.storedOf = (sp) => stored(sp, { conditions: [...sp.Conditions.map(lower), { subject: 99, externalAction: 12345 }] });
    const r = await run('auto-rule-detail', ['--id', R], pageFactory(rulePlatform(s)));
    assert.equal(r.code, 0, r.err);
    const d = r.json().decoded;
    assert.deepEqual(d.conditions[0].target, { kind: 'roi', label: '佣金ROI (CommissionROI)', form: 14326 }); assert.equal(d.conditions[0].subjectName, '转化数');
    assert.deepEqual(d.conditions[1].target, { kind: 'plain', code: 96, label: '商品购买' }); assert.equal(d.conditions[1].subjectName, '转化成本');
    assert.equal(d.conditions[2].target, null); assert.equal(d.conditions[2].subjectName, '消耗');
    assert.deepEqual(d.conditions[3].target, { kind: 'plain', code: 12345, label: null }); assert.equal(d.conditions[3].subjectName, null);
    assert.deepEqual([d.actions[0].subjectName, d.actions[0].actionTypeName, d.actions[0].frequencyCount], ['DayBudget', 'Improve', 2]);
    assert.equal(r.json().state.fingerprint.length, 64);
    assert.deepEqual(decodeRuleDetail({}), { conditions: [], actions: [] });
});

test('records: an empty object is not a record; prototype-like and unexpected values never become names', async () => {
    for (const records of [[{}], [{ unknownOnly: 1 }], [[]]]) {
        const r = await run('auto-rule-records', [], pageFactory(() => ok({ records, pagination: { totalNum: '1' } })));
        assert.equal(r.code, 1, JSON.stringify(records)); assert.match(r.err, /SCHEMA_MISMATCH/);
    }
    for (const key of ['constructor', '__proto__', 'toString', 'hasOwnProperty']) {
        const p = projectRecord({ status: key, objectType: key, ruleId: key });
        assert.deepEqual([p.status, p.statusName, p.objectType, p.objectTypeName, p.ruleId], [null, null, null, null, null], key);
        const d = decodeRuleDetail({ conditions: [{ subject: key, externalAction: key }], actions: [{ subject: key, actionType: key }] });
        assert.equal(d.conditions[0].subjectName, null); assert.equal(d.actions[0].subjectName, null); assert.equal(d.actions[0].actionTypeName, null);
        assert.deepEqual(d.conditions[0].target, { kind: 'plain', code: key, label: null });
    }
    const one = await run('auto-rule-records', [], pageFactory(() => ok({ records: [{ status: 2 }], pagination: { totalNum: '1' } })));
    assert.equal(one.code, 0, one.err);
});

test('numbers are the page\'s decimals: no exponent, no padding, no sign; the boundary values are exact', () => {
    for (const value of [' 100 ', '1e3', '+500', '-500', '1_00', '0x100', '', '.5', '500.', '0500', 100, null]) throwsUsage(() => ruleSpec(plan({ actions: [budget({ Value: value })] })), /Value/);
    for (const value of ['100', '100.5', '100.55', '9999999.99']) ruleSpec(plan({ actions: [budget({ Value: value, LimitValue: '9999999.99' })] }));
    throwsUsage(() => ruleSpec(plan({ actions: [budget({ Value: '100.555' })] })), /Value/);
    throwsUsage(() => ruleSpec(plan({ actions: [budget({ LimitValue: '1e3' })] })), /LimitValue/);
    throwsUsage(() => ruleSpec(plan({ Conditions: [{ Subject: 4, TimeScope: 1, ConditionType: 1, Value: '100.01', ValueType: 1 }] })), /Value/);
    ruleSpec(plan({ Conditions: [{ Subject: 4, TimeScope: 1, ConditionType: 1, Value: '100', ValueType: 1 }] }));
    throwsUsage(() => ruleSpec(plan({ Conditions: [{ Subject: 11, TimeScope: 1, ConditionType: 1, Value: '0', ValueType: 0 }] })), /Value/);
    ruleSpec(plan({ Conditions: [{ Subject: 11, TimeScope: 1, ConditionType: 1, Value: '0.01', ValueType: 0 }] }));
});

test('the account\'s rule count: at the allowed number creation is refused exactly as the page disables 新建; below it, and for every other write, it goes on', async () => {
    await withFile(plan(), async (file) => {
        for (const execute of [false, true]) {
            const s = fresh({ allowMax: '3', advCount: '3' });
            const r = await run('auto-rule-create', ['--spec', file, ...(execute ? ['--execute'] : [])], pageFactory(rulePlatform(s)));
            assert.equal(r.code, execute ? 1 : 0, r.err);
            const d = r.json();
            assert.equal(s.writes.length, 0); assert.equal(d.platformWrites, 0);
            assert.equal(d.items[0].blocked, true); assert.match(d.items[0].detail, /already has 3 of the 3 automatic rules/);
            // Numbers: the list reader (auto-rules.mjs `counter`) turns the platform's strings of digits into whole numbers, and the page itself reads both
            // with Number() (RuleManage: createBtnDisabled = Number(advRuleCount) >= Number(allowMaxCount); allowMaxCount = Number(u) || 0).
            assert.deepEqual(d.ruleLimit, { allowMaxCount: 3, advRuleCount: 3 });
            if (execute) { assert.equal(d.items[0].outcome, 'FAILED'); assert.equal(d.items[0].notSent, true); }
        }
        const below = fresh({ allowMax: '3', advCount: '2' });
        const ok2 = await run('auto-rule-create', ['--spec', file, '--execute'], pageFactory(rulePlatform(below)));
        assert.equal(ok2.code, 0, ok2.err + ok2.out); assert.equal(below.writes.length, 1);
        assert.deepEqual(ok2.json().ruleLimit, { allowMaxCount: 3, advRuleCount: 2 });
        // the limit is for creation only: deleting at the limit is not held back
        const full = fresh({ allowMax: '1', advCount: '1', exists: true, spec: plan() });
        const del = await run('auto-rule-delete', ['--id', R], pageFactory(rulePlatform(full)));
        assert.equal(del.code, 0, del.err); assert.equal(del.json().ruleLimit, undefined);
    });
});

test('the limit is checked again at the send: a rule that appeared in between and reached the limit stops the write', async () => {
    await withFile(plan(), async (file) => {
        let lists = 0;
        const s = fresh({ allowMax: '2', advCount: '1' });
        const f = pageFactory(rulePlatform(s, ({ url }) => { if (url.pathname.endsWith('/ruleList') && (lists += 1) >= 2) s.advCount = '2'; return undefined; }));
        const r = await run('auto-rule-create', ['--spec', file, '--execute'], f);
        assert.equal(r.code, 1); assert.equal(s.writes.length, 0);
        assert.equal(r.json().items[0].outcome, 'STATE_CONFLICT'); assert.match(r.json().items[0].detail, /already has 2 of the 2/);
    });
});

// ---------------------------------------------------------------------------------------------------------------------
// update, the read-back and what differs

test('an update cannot change a rule\'s object type (the page disables the choice when it edits): blocked, nothing sent; the same type goes through', async () => {
    const stored = plan({ Name: 'Old-name' });
    const other = plan({ ObjectType: 2, ObjectIds: [PLANS[0]], Name: 'New-name' });
    await withFile(other, async (file) => {
        for (const execute of [false, true]) {
            const s = fresh({ exists: true, spec: stored, status: 1 }); const f = pageFactory(rulePlatform(s));
            const r = await run('auto-rule-update', ['--id', R, '--spec', file, ...(execute ? ['--execute'] : [])], f);
            assert.equal(r.code, execute ? 1 : 0, r.err);
            const d = r.json();
            assert.equal(d.items[0].blocked, true); assert.match(d.items[0].detail, /object type be changed when editing it \(stored 3, the spec says 2\)/);
            assert.equal(s.writes.length, 0); assert.equal(d.platformWrites, 0);
            if (execute) { assert.equal(d.items[0].outcome, 'FAILED'); assert.equal(d.items[0].notSent, true); }
        }
    });
    await withFile(plan({ Name: 'New-name', ObjectIds: [PLANS[0], PLANS[1]] }), async (file) => {
        const s = fresh({ exists: true, spec: stored, status: 1 }); const f = pageFactory(rulePlatform(s));
        const preview = await run('auto-rule-update', ['--id', R, '--spec', file], f);
        assert.equal(preview.code, 0, preview.err);
        assert.deepEqual(preview.json().changes.map((x) => x.field).sort(), ['ObjectIds', 'Name'].sort(), 'the preview lists what would change');
        const r = await run('auto-rule-update', ['--id', R, '--spec', file, '--execute'], pageFactory(rulePlatform(s)));
        assert.equal(r.code, 0, r.err + r.out); assert.equal(r.json().items[0].outcome, 'VERIFIED_SUCCESS');
        assert.deepEqual(r.json().readBack, { equal: true, differences: [], normalizations: [] });
        assert.equal(s.writes.length, 1); assert.equal(s.writes[0].body.RuleId, R);
    });
});

test('the read-back of a rule lists every difference: what was requested and no stored item matches, what is stored and nobody asked for, and each field', async () => {
    const spec = plan({ ObjectIds: [PLANS[0]], actions: [budget()] });
    for (const [label, storedOf, expected] of [
        ['a condition value', (sp) => stored(sp, { conditions: sp.Conditions.map(lower).map((c) => ({ ...c, value: '301' })) }), ['Conditions(requested, no stored item matches)', 'Conditions(stored, not requested)']],
        ['an extra stored action', (sp) => stored(sp, { actions: [...sp.actions.map(lower), { subject: 3, actionType: 4 }] }), ['actions(stored, not requested)']],
        ['the execute time', (sp) => stored(sp, { executeTime: { ...lower(sp.ExecuteTime), executeWeek: [1] } }), ['ExecuteTime.ExecuteWeek']],
        ['the logic', (sp) => stored(sp, { executeLogic: 2 }), ['ExecuteLogic']],
        ['a notice field the platform states differently', (sp) => stored(sp, { noticeTerminals: [1] }), ['NoticeTerminals']],
    ]) {
        await withFile(spec, async (file) => {
            const s = fresh(); s.storedOf = storedOf;
            const r = await run('auto-rule-create', ['--spec', file, '--execute'], pageFactory(rulePlatform(s)));
            assert.equal(r.code, 1, label);
            const d = r.json();
            assert.notEqual(d.items[0].outcome, 'VERIFIED_SUCCESS', label); assert.equal(d.readBack.equal, false, label);
            assert.deepEqual(d.readBack.differences.map((x) => x.field).sort(), expected.sort(), label);
            assert.equal(s.writes.length, 1, `${label}: never re-sent`);
        });
    }
});

test('an absent notice field reads as the page reads it (no channels, unchecked boxes) and the result says so; a stated one is compared as it is', async () => {
    const dropNotices = (sp) => { const st = stored(sp); delete st.noticeType; delete st.noticeTerminals; delete st.noticeFrequencyRule; return st; };
    await withFile(plan({ NoticeType: 0, NoticeTerminals: [], NoticeFrequencyRule: 0 }), async (file) => {
        const s = fresh(); s.storedOf = dropNotices;
        const r = await run('auto-rule-create', ['--spec', file, '--execute'], pageFactory(rulePlatform(s)));
        assert.equal(r.code, 0, r.err + r.out); assert.equal(r.json().items[0].outcome, 'VERIFIED_SUCCESS');
        assert.deepEqual(r.json().readBack.normalizations.map((x) => x.split(' absent reads ')[0]), ['B: noticeFrequencyRule', 'B: noticeTerminals', 'B: noticeType']);
        assert.ok(r.json().readBack.normalizations.every((x) => /the page's/.test(x)));
    });
    // asked for and absent: not verified, and the field is named
    for (const [over, field] of [[{ NoticeType: 1 }, 'NoticeType'], [{ NoticeTerminals: [1] }, 'NoticeTerminals'], [{ NoticeTerminals: [1], NoticeFrequencyRule: 1 }, 'NoticeFrequencyRule']]) {
        await withFile(plan(over), async (file) => {
            const s = fresh(); s.storedOf = dropNotices;
            const r = await run('auto-rule-create', ['--spec', file, '--execute'], pageFactory(rulePlatform(s)));
            assert.equal(r.code, 1); assert.ok(r.json().readBack.differences.some((x) => x.field === field), field);
            assert.notEqual(r.json().items[0].outcome, 'VERIFIED_SUCCESS');
        });
    }
    // a stored one that says something else is never read as the default
    await withFile(plan({ NoticeType: 0, NoticeTerminals: [], NoticeFrequencyRule: 0 }), async (file) => {
        const s = fresh(); s.storedOf = (sp) => stored(sp, { noticeType: 1 });
        const r = await run('auto-rule-create', ['--spec', file, '--execute'], pageFactory(rulePlatform(s)));
        assert.equal(r.code, 1); assert.deepEqual(r.json().readBack.differences.map((x) => x.field), ['NoticeType']);
    });
});

test('the rule write results keep their previous keys (evidence, availability, requested, before, after, createdId, cleanup) and gain readBack', async () => {
    await withFile(plan(), async (file) => {
        const s = fresh(); const r = await run('auto-rule-create', ['--spec', file], pageFactory(rulePlatform(s)));
        const d = r.json();
        for (const key of ['evidence', 'availability', 'requested', 'before', 'after', 'createdId', 'impact', 'note', 'items', 'summary', 'restore']) assert.ok(key in d, key);
        assert.equal(d.readBack, null, 'a preview has no read-back'); assert.equal('changes' in d, false, 'a create has nothing to change from');
    });
});

test('the help of the rule writes states the page rules it applies, what only the platform answers, and that creation is offline-only where the native page forbids it', async () => {
    for (const name of ['auto-rule-create', 'auto-rule-update']) {
        const r = await run(name, ['--help'], { make: () => assert.fail('help is local') });
        assert.equal(r.code, 0, r.err);
        assert.match(r.out, new RegExp(`^dy qianchuan ${name} — `)); assert.match(r.out, /WRITE: preview unless --execute/);
        for (const phrase of [/offline-only/, /allowMaxCount/, /account rule has no pause/, /at least 100 yuan/, /one condition per metric/, /at most 100 plans or plan groups/, /NoticeFrequencyRule/, /object type cannot be changed by an update/,
            /30 days/, /answered per object/, /readBack/]) assert.match(r.out, phrase, String(phrase));
        assert.doesNotMatch(r.out, /Package edits propagate/, 'a rule command does not talk about packages');
    }
});

test('the rule name is counted the page\'s way (E_): a CJK character counts 1, any other character 0.5, at most 50; it is trimmed and not empty', () => {
    const named = (n) => plan({ Name: n });
    ruleSpec(named('规'.repeat(50))); ruleSpec(named('a'.repeat(100))); ruleSpec(named(`${'规'.repeat(25)}${'a'.repeat(50)}`)); ruleSpec(named('规，'.repeat(25)));
    throwsUsage(() => ruleSpec(named('规'.repeat(51))), /Name/); throwsUsage(() => ruleSpec(named('a'.repeat(101))), /Name/); throwsUsage(() => ruleSpec(named(`${'规'.repeat(25)}${'a'.repeat(52)}`)), /Name/);
    for (const bad of ['', ' x', 'x ', 'a\nb', 'a\u0007b', undefined, 5, null]) throwsUsage(() => ruleSpec(named(bad)), /Name/);
});

// ---------------------------------------------------------------------------------------------------------------------
// --as-spec: the stored rule as the spec that saves it unchanged, and the edit loop

test('auto-rule-detail --as-spec prints the spec that saves the stored rule unchanged; without the flag there is no asSpec; the plan-list reader has no such flag', async () => {
    const stored = plan({ Name: 'Old-name', ObjectIds: [PLANS[1], PLANS[0]], actions: [budget()] });
    const s = fresh({ exists: true, spec: stored, status: 1 });
    const d = await run('auto-rule-detail', ['--id', R, '--as-spec'], pageFactory(rulePlatform(s)));
    assert.equal(d.code, 0, d.err);
    const a = d.json().asSpec;
    assert.deepEqual(a.problems, []); assert.deepEqual(a.ignored, []); assert.deepEqual(a.rewrites, []); assert.equal(a.comparison.equal, true);
    assert.deepEqual(a.spec, { ...JSON.parse(JSON.stringify(stored)), ObjectIds: [PLANS[0], PLANS[1]] }, 'the bound objects as a sorted list');
    assert.equal('asSpec' in (await run('auto-rule-detail', ['--id', R], pageFactory(rulePlatform(s)))).json(), false);
    const missing = await run('auto-rule-detail', ['--id', '9300000000000999', '--as-spec'], pageFactory(rulePlatform(fresh({ exists: true, spec: stored }))));
    assert.equal(missing.code, 0); assert.equal(missing.json().found, false); assert.equal('asSpec' in missing.json(), false);
    const bad = pageFactory(() => assert.fail('no request'));
    assert.equal((await main(['qianchuan', 'auto-rule-detail', '--id', R, '--as-spec', '--execute'], { env: {}, makeTransport: bad.make, stdout: { write() {} }, stderr: { write() {} } })), 2);
    assert.equal(bad.made, 0);
    const r = await main(['qianchuan', 'audience-package-ads', '--id', R, '--as-spec'], { env: {}, makeTransport: bad.make, stdout: { write() {} }, stderr: { write() {} } });
    assert.equal(r, 2, 'the linked-plans reader has no --as-spec'); assert.equal(bad.made, 0);
});

test('the edit loop: detail --as-spec, change one field, update — the preview lists exactly that change, the update verifies and keeps the rule\'s type and bindings', async () => {
    const stored = plan({ Name: 'Old-name', ObjectIds: [PLANS[0], PLANS[1]], actions: [budget()] });
    const s = fresh({ exists: true, spec: stored, status: 1 });
    const d = await run('auto-rule-detail', ['--id', R, '--as-spec'], pageFactory(rulePlatform(s)));
    const { spec } = d.json().asSpec;
    const edited = { ...spec, actions: [{ ...spec.actions[0], Value: '200' }] };
    await withFile(edited, async (file) => {
        const preview = await run('auto-rule-update', ['--id', R, '--spec', file], pageFactory(rulePlatform(s)));
        assert.equal(preview.code, 0, preview.err);
        assert.deepEqual(preview.json().changes.map((x) => x.field).sort(), ['actions(requested, no stored item matches)', 'actions(stored, not requested)']);
        assert.equal(s.writes.length, 0);
        const r = await run('auto-rule-update', ['--id', R, '--spec', file, '--execute'], pageFactory(rulePlatform(s)));
        assert.equal(r.code, 0, r.err + r.out); assert.equal(r.json().items[0].outcome, 'VERIFIED_SUCCESS');
        assert.equal(s.writes.length, 1); assert.equal(s.writes[0].body.RuleId, R); assert.equal(s.writes[0].body.actions[0].Value, '200');
        assert.deepEqual(s.writes[0].body.ObjectIds, [PLANS[0], PLANS[1]]);
        // now stored: loading it again gives the edited spec back
        const again = await run('auto-rule-detail', ['--id', R, '--as-spec'], pageFactory(rulePlatform(s)));
        assert.deepEqual(again.json().asSpec.spec, JSON.parse(JSON.stringify(edited)));
    });
});

// ---------------------------------------------------------------------------------------------------------------------
// the fix round after the independent reviews

/** The metric names of the run-record tables (module 8928 `b`, 8928.6955771d.js @11137): the rule form's selector calls metric 14 "支付ROI", these tables "支付 ROI" (with a space). */
const PAGE_RECORD_METRICS = { 1: '消耗', 2: '展示次数', 3: '点击次数', 4: '点击率', 5: '平均千次展示费用', 6: '转化数', 7: '转化率', 8: '转化成本', 9: '下单订单金额', 10: '下单订单数', 11: '下单ROI',
    12: '成交订单金额', 13: '成交订单数', 14: '支付 ROI', 15: '低效计划数', 16: '竞价投放账户可用余额' };
/** The conversion-target labels of the same text (module 55959 `M`, 8145.471ddc12.js @67381): 326 reads "成交\bROI" — the page's own string holds a backspace between the two words. */
const PAGE_TARGET_LABELS = { 96: '商品购买', 269: '粉丝提升', 270: '点赞评论', 171: '进入直播间', 167: '直播间商品点击', 172: '直播间下单', 187: '直播间粉丝提升', 164: '直播间评论', 169: '直播间成交',
    476: '品牌种草', 482: '商品加热', 492: '直播加热', 326: '成交\bROI' };

test('the record sentence is built from the record tables\' own label maps: 支付 ROI has a space there (the rule form\'s selector has none), a plain 326 target reads as the page labels it', () => {
    for (const [subject, name] of Object.entries(PAGE_RECORD_METRICS)) {
        const scope = Number(subject) === 16 ? '' : '今日';
        assert.equal(recordConditionsText([{ subject: Number(subject), timeScope: 1, conditionType: 1, value: '1', valueType: 0 }]), `${name}${scope}>=1`, `metric ${subject}`);
    }
    assert.equal(recordConditionsText([{ subject: 14, timeScope: 2, conditionType: 2, value: '2', valueType: 0 }]), '支付 ROI3天<=2');
    assert.equal(recordConditionsText([{ subject: 14, timeScope: 1, conditionType: 1, value: '2', valueType: 0 }, { subject: 11, timeScope: 1, conditionType: 1, value: '1.5', valueType: 0 }]), '支付 ROI今日>=2；下单ROI今日>=1.5');
    for (const [code, label] of Object.entries(PAGE_TARGET_LABELS)) {
        assert.equal(recordConditionsText([{ subject: 6, timeScope: 1, conditionType: 1, value: '2', valueType: 0, externalAction: Number(code) }]), `转化数${label}今日>=2`, `target ${code}`);
    }
    // the ROI options keep the labels of the same map
    assert.equal(recordConditionsText([{ subject: 6, timeScope: 1, conditionType: 1, value: '1', valueType: 0, externalAction: 96, deepExternalAction: 326 }]), '转化数商品支付ROI今日>=1');
    assert.equal(recordConditionsText([{ subject: 6, timeScope: 1, conditionType: 1, value: '1', valueType: 0, externalAction: 481, deepExternalAction: 326, deepBidType: 1 }]), '转化数结算ROI今日>=1');
    // the rule form's own names are the form's: decoding a stored rule still says 支付ROI
    assert.equal(decodeRuleDetail({ conditions: [{ subject: 14 }], actions: [] }).conditions[0].subjectName, '支付ROI');
});

test('the help of the two delete commands is about deleting: what it does, that it cannot be undone and how to keep a copy first; none of the create or update sentences', async () => {
    const cases = [['auto-rule-delete', /deleteRule/, /NEW rule/, /auto-rule-detail --as-spec/, /deleted rule|stops its objects from applying/],
        ['audience-package-delete', /audience\/del/, /NEW package/, /audience-package-detail --as-spec/, /不影响计划中已有的定向设置/]];
    for (const [name, endpoint, recreate, keep, words] of cases) {
        const r = await run(name, ['--help'], { make: () => assert.fail('help is local') });
        assert.equal(r.code, 0, r.err);
        assert.match(r.out, new RegExp(`^dy qianchuan ${name} — delete one `)); assert.match(r.out, /WRITE: preview unless --execute/);
        for (const phrase of [endpoint, recreate, keep, words, /IRREVERSIBLE/, /restorable false/, /--id <id>/, /--from <sha256>/, /One POST only/]) assert.match(r.out, phrase, `${name}: ${phrase}`);
        for (const gone of [/Creation can activate a rule immediately/, /Update replaces the supplied definition/, /--spec <file>/, /allowMaxCount/, /upperLimit/, /fieldEvidence/, /object type cannot be changed/]) assert.doesNotMatch(r.out, gone, `${name}: ${gone}`);
    }
    // the other write commands keep their own text
    assert.match((await run('auto-rule-create', ['--help'], { make: () => assert.fail('local') })).out, /Creation can activate a rule immediately/);
});

test('per-goal greying is reported, not enforced — and the availability result and the help of the rule writes say so', async () => {
    await withFile(plan(), async (file) => {
        const s = fresh({ flags: { ...open, isForbid: true } });
        const f = pageFactory(rulePlatform(s));
        const r = await run('auto-rule-create', ['--spec', file], f);
        assert.equal(r.code, 0, r.err);
        const d = r.json();
        assert.equal(d.items[0].outcome, 'PREVIEW', 'a rule for any goal is previewed and would be sent');
        assert.deepEqual(d.availability.restrictedGoals, ['product', 'all']); assert.equal(d.availability.canCreate, true);
        const note = d.availability.kinds.perGoalEnforcement;
        assert.match(note, /reported, not enforced/); assert.match(note, /does not read the goal/); assert.match(note, /applyReport/);
    });
    const a = await run('auto-rule-availability', [], pageFactory(() => ok({ ...open, isHitLiveR1GrayList: true, isForbid: true })));
    assert.match(a.json().kinds.perGoalEnforcement, /reported, not enforced/);
    for (const name of ['auto-rule-create', 'auto-rule-update']) {
        const help = (await run(name, ['--help'], { make: () => assert.fail('local') })).out;
        assert.match(help, /per-goal/); assert.match(help, /reported but not enforced/); assert.match(help, /restrictedGoals/);
    }
});

test('a rule update\'s result carries the stored rule as the spec that would save it unchanged (restoreSpec); a create and a delete have none; the shared engine\'s restore list stays empty', async () => {
    const stored = plan({ Name: 'Old-name', ObjectIds: [PLANS[1], PLANS[0]], actions: [budget()] });
    const edited = plan({ Name: 'New-name', ObjectIds: [PLANS[0], PLANS[1]], actions: [budget()] });
    await withFile(edited, async (file) => {
        for (const execute of [false, true]) {
            const s = fresh({ exists: true, spec: stored, status: 1 });
            const r = await run('auto-rule-update', ['--id', R, '--spec', file, ...(execute ? ['--execute'] : [])], pageFactory(rulePlatform(s)));
            assert.equal(r.code, 0, r.err + r.out);
            const d = r.json();
            assert.deepEqual(d.restoreSpec.problems, []); assert.equal(d.restoreSpec.comparison.equal, true);
            assert.deepEqual(d.restoreSpec.spec, { ...JSON.parse(JSON.stringify(stored)), ObjectIds: [PLANS[0], PLANS[1]] }, 'the rule as it was (its bound objects as a sorted list)');
            assert.match(d.restoreNote, /before/); assert.match(d.restoreNote, /not a rollback/); assert.match(d.restoreNote, /fingerprint/);
            assert.deepEqual(d.restore, []); assert.equal(d.before.detail.ruleName, 'Old-name');
            // the way back is a spec the update command takes
            await withFile(d.restoreSpec.spec, async (back) => {
                const s2 = fresh({ exists: true, spec: edited, status: 1 });
                const pv = await run('auto-rule-update', ['--id', R, '--spec', back], pageFactory(rulePlatform(s2)));
                assert.equal(pv.code, 0, pv.err); assert.deepEqual(pv.json().changes.map((c) => c.field), ['Name']);
            });
        }
    });
    await withFile(plan(), async (file) => assert.equal('restoreSpec' in (await run('auto-rule-create', ['--spec', file], pageFactory(rulePlatform(fresh())))).json(), false));
    assert.equal('restoreSpec' in (await run('auto-rule-delete', ['--id', R], pageFactory(rulePlatform(fresh({ exists: true, spec: stored }))))).json(), false);
});
