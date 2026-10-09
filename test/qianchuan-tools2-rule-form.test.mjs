import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ruleSpec } from '../src/commands/qianchuan/tools-spec.mjs';
import { RULE_TEMPLATES, actionItem, actionsFromForm, conditionsFromForm, effectiveNotice, emptyRuleForm, ruleFromForm, templateForm, timeFromForm } from '../src/commands/qianchuan/tools2-rule-form.mjs';

// The page's rule form, ported (tools2-rule-form.mjs), against the typed spec: the six templates, what the page's converter sends for every state of the
// notice fields, and — the one place where a typed validator is most easily wrong — the numbers of the budget actions, swept on a grid against an independent
// port of the page's own validators. All ids, names and numbers are made up.
const PLAN = '9400000000000101';
const usageCode = (fn) => { try { fn(); return null; } catch (e) { return e.code === 'USAGE' ? e.message : `other: ${e.message}`; } };
const accepts = (fn) => usageCode(fn) === null;

// ---------------------------------------------------------------------------------------------------------------------
// the templates

test('the six templates are the page\'s: three cards of two, with the object type and the 执行 choice each preset holds', () => {
    assert.deepEqual(Object.keys(RULE_TEMPLATES), ['1', '2', '3', '4', '5', '6']);
    assert.deepEqual(Object.values(RULE_TEMPLATES).map((t) => [t.NameFragment, t.ObjectType, t.actions.Status]), [
        ['提升竞价日预算', 1, 1], ['提升优质计划预算', 3, 1], ['超成本计划关停', 3, 2], ['低效计划关停', 3, 2], ['自动盯盘通知', 3, 6], ['账户余额不足预警', 1, 6],
    ]);
    // the 投放调控 cards raise a budget by 10 percent five times a day; the two stop cards stop; the two 通知预警 cards only notify
    assert.deepEqual(actionItem(RULE_TEMPLATES[1].actions.DayBudget), { Subject: 1, ActionType: 1, Value: '10', ValueType: 1, LimitType: 0, FrequencyScope: 1, FrequencyCount: 5 });
    assert.deepEqual(actionItem(RULE_TEMPLATES[2].actions.TotalBudget, 2), { Subject: 2, ActionType: 1, Value: '10', ValueType: 1, LimitType: 0, FrequencyScope: 1, FrequencyCount: 5 });
});

test('template 1 (提升竞价日预算) is complete as the page opens it: an account rule, spend at least 80 percent of the budget, raise the bidding daily budget by 10 percent', () => {
    const body = ruleFromForm(templateForm(1), { templateIndex: 1 });
    assert.deepEqual(body, {
        Name: '提升竞价日预算', ObjectType: 1, ExecuteLogic: 1,
        Conditions: [{ Subject: 1, TimeScope: 1, ConditionType: 1, Value: '80', Options: 1, ValueType: 1 }],
        actions: [{ Subject: 1, ActionType: 1, Value: '10', ValueType: 1, LimitType: 0, FrequencyScope: 1, FrequencyCount: 5 }],
        ExecuteTime: { ExecuteTimeType: 1, ExecuteWeek: [1, 2, 3, 4, 5, 6, 0], PeriodTime: ['00:00', '23:59'] },
        NoticeType: 1, NoticeTerminals: [1, 2], NoticeFrequencyRule: 0,
    });
    assert.deepEqual(ruleSpec(body), body);
});

test('templates 2..6 leave out what only the operator knows; completed, each becomes a spec the validator accepts', () => {
    const plans = { ObjectIds: [{ id: PLAN }] };
    const cases = {
        2: { add: (f) => ({ ...f, ...plans, Conditions: [f.Conditions[0], { ...f.Conditions[1], Value: '2.5' }] }), options: { templateIndex: 2, showDayBudget: true, showTotalBudget: true }, missing: /ObjectIds/ },
        3: { add: (f) => ({ ...f, ...plans, Conditions: [f.Conditions[0], { ...f.Conditions[1], Value: '2' }] }), options: { templateIndex: 3 }, missing: /ObjectIds/ },
        4: { add: (f) => ({ ...f, ...plans, Conditions: [{ ...f.Conditions[0], Value: '100' }, { ...f.Conditions[1], Value: '1', ExternalAction: 96 }] }), options: { templateIndex: 4 }, missing: /ObjectIds/ },
        5: { add: (f) => ({ ...f, ...plans, Conditions: [{ Subject: 1, TimeScope: 1, ConditionType: 1, Value: '300', Options: 2 }] }), options: { templateIndex: 5 }, missing: /ObjectIds/ },
        6: { add: (f) => ({ ...f, Conditions: [{ ...f.Conditions[0], Value: '500' }] }), options: { templateIndex: 6 }, missing: /Value/ },
    };
    for (const [n, c] of Object.entries(cases)) {
        const preset = ruleFromForm(templateForm(Number(n)), c.options);
        assert.match(usageCode(() => ruleSpec(preset)) ?? 'accepted', c.missing, `template ${n} as the page opens it`);
        const body = ruleFromForm(c.add(templateForm(Number(n))), c.options);
        assert.deepEqual(ruleSpec(body), body, `template ${n} completed`);
    }
    // what the completed ones send (the page's own converter): the 总预算 card stops at the two budgets, the stop cards carry one stop action and keep their two conditions,
    // the notify cards ask for a channel (the page's default [1, 2]) and send NoticeType 0, template 6 always reads "今日" and has no unit choice
    const two = ruleFromForm(cases[2].add(templateForm(2)), cases[2].options);
    assert.deepEqual(two.actions.map((a) => a.Subject), [1, 2]); assert.deepEqual(two.Conditions[1], { Subject: 11, TimeScope: 2, ConditionType: 1, Value: '2.5', ValueType: 0 });
    const three = ruleFromForm(cases[3].add(templateForm(3)), cases[3].options);
    assert.deepEqual(three.actions, [{ Subject: 3, ActionType: 4 }]); assert.deepEqual(three.Conditions[1], { Subject: 8, TimeScope: 2, ConditionType: 1, Value: '2', ExternalAction: 96, ValueType: 0 });
    assert.equal(three.NoticeType, 1); assert.deepEqual(three.ObjectIds, [PLAN]);
    const four = ruleFromForm(cases[4].add(templateForm(4)), cases[4].options);
    assert.deepEqual(four.ExecuteTime, { ExecuteTimeType: 2, ExecuteWeek: [1, 2, 3, 4, 5, 6, 0], PeriodTime: ['00:00', '23:59'] }); assert.equal(four.NoticeType, 0);
    assert.deepEqual(four.Conditions[0], { Subject: 1, TimeScope: 3, ConditionType: 2, Options: 2, Value: '100', ValueType: 0 });
    const five = ruleFromForm(cases[5].add(templateForm(5)), cases[5].options);
    assert.deepEqual(five.actions, [{ Subject: 5, ActionType: 0 }]); assert.equal(five.NoticeType, 0); assert.deepEqual(five.NoticeTerminals, [1, 2]);
    const six = ruleFromForm(cases[6].add(templateForm(6)), cases[6].options);
    assert.deepEqual(six.Conditions, [{ Subject: 16, ConditionType: 2, Value: '500', TimeScope: 1, ValueType: 0 }]); assert.equal('ObjectIds' in six, false);
});

// ---------------------------------------------------------------------------------------------------------------------
// the converter

test('ValueType is the page\'s unit test: a percent for spend as a share of the budget, 点击率 and 转化率, never for spend in money or for any other metric', () => {
    const rows = Array.from({ length: 16 }, (_, i) => i + 1).flatMap((Subject) => (Subject === 1 ? [{ Subject, Options: 1 }, { Subject, Options: 2 }] : [{ Subject }]));
    const out = conditionsFromForm(rows.map((r) => ({ TimeScope: 1, ConditionType: 1, Value: '1', ...r })), { objectType: 1 });
    assert.deepEqual(out.map((c) => [c.Subject, c.Options ?? null, c.ValueType]), rows.map((r) => [r.Subject, r.Options ?? null, r.Subject === 1 ? (r.Options === 1 ? 1 : 0) : [4, 7].includes(r.Subject) ? 1 : 0]));
    // the unit choice exists only on spend; the target only on the conversion metrics of a plan rule; a stray value there is cleared by the page
    const stray = conditionsFromForm([{ Subject: 16, TimeScope: 1, ConditionType: 2, Value: '1', Options: 2, ExternalAction: 96 }], { objectType: 1 });
    assert.deepEqual(stray, [{ Subject: 16, TimeScope: 1, ConditionType: 2, Value: '1', ValueType: 0, ExternalAction: undefined }]);
    const plan = conditionsFromForm([{ Subject: 6, TimeScope: 1, ConditionType: 1, Value: '1', ExternalAction: 96 }, { Subject: 8, TimeScope: 1, ConditionType: 1, Value: '1', ExternalAction: 10326 }], { objectType: 3 });
    assert.deepEqual(plan.map((c) => [c.ExternalAction, c.DeepExternalAction ?? null, c.DeepBidType ?? null]), [[96, null, null], [169, 326, null]]);
    const group = conditionsFromForm([{ Subject: 6, TimeScope: 1, ConditionType: 1, Value: '1', ExternalAction: 96 }], { objectType: 2 });
    assert.equal(group[0].ExternalAction, undefined);
    for (const [form, triple] of [[10326, [169, 326, undefined]], [12326, [96, 326, undefined]], [14326, [169, 326, 21]], [15326, [481, 326, 1]]]) {
        const c = conditionsFromForm([{ Subject: 6, TimeScope: 1, ConditionType: 1, Value: '1', ExternalAction: form }], { objectType: 3 })[0];
        assert.deepEqual([c.ExternalAction, c.DeepExternalAction, c.DeepBidType], triple);
    }
});

test('actionItem, actionsFromForm and timeFromForm are the page\'s transformActionItem / transformActions / transformTime', () => {
    const b = (before, after, value, extra = {}) => ({ Value: { beforeSelectValue: before, afterSelectValue: after, value }, LimitType: 0, FrequencyScope: { beforeSelectValue: 1, value: '3' }, ...extra });
    // set-to keeps four fields only, whatever else the form holds
    assert.deepEqual(actionItem(b(3, 0, '500', { LimitType: 1, LimitValue: '900' })), { Subject: 1, ActionType: 3, Value: '500', ValueType: 0, LimitType: 3 });
    assert.deepEqual(actionItem(b(3, 0, '500')), { Subject: 1, ActionType: 3, Value: '500', ValueType: 0 });
    // a limit takes the action's own type; no limit drops the value; the count is a number
    assert.deepEqual(actionItem(b(1, 0, '150', { LimitType: 1, LimitValue: '900' })), { Subject: 1, ActionType: 1, Value: '150', ValueType: 0, LimitType: 1, LimitValue: '900', FrequencyScope: 1, FrequencyCount: 3 });
    assert.deepEqual(actionItem(b(2, 1, '5', { LimitType: 2, LimitValue: '400' }), 2), { Subject: 2, ActionType: 2, Value: '5', ValueType: 1, LimitType: 2, LimitValue: '400', FrequencyScope: 1, FrequencyCount: 3 });
    assert.deepEqual(actionItem(b(1, 0, '150', { LimitValue: '900' })), { Subject: 1, ActionType: 1, Value: '150', ValueType: 0, LimitType: 0, FrequencyScope: 1, FrequencyCount: 3 });
    assert.equal(typeof actionItem(b(1, 0, '150')).FrequencyCount, 'number');
    // the 执行 choice
    const day = b(1, 1, '10'), total = b(2, 1, '20');
    assert.deepEqual(actionsFromForm({ Status: 2 }), [{ Subject: 3, ActionType: 4 }]);
    assert.deepEqual(actionsFromForm({ Status: 4 }), [{ Subject: 4, ActionType: 4 }]);
    assert.deepEqual(actionsFromForm({ Status: 5 }), [{ Subject: 3, ActionType: 6 }]);
    assert.deepEqual(actionsFromForm({ Status: 6 }), [{ Subject: 5, ActionType: 0 }]);
    assert.deepEqual(actionsFromForm({ Status: 1, DayBudget: day, TotalBudget: total }).map((a) => a.Subject), [1]);
    assert.deepEqual(actionsFromForm({ Status: 1, DayBudget: day, TotalBudget: total }, { showDayBudget: false, showTotalBudget: true }).map((a) => a.Subject), [2]);
    assert.deepEqual(actionsFromForm({ Status: 1, DayBudget: day, TotalBudget: total }, { showTotalBudget: true }).map((a) => a.Subject), [1, 2]);
    // the two budgets keep their own values (every field of the two fixtures differs: raise 10 percent / cut 20 percent, other limits, other counts)
    const day2 = b(1, 1, '10', { LimitType: 1, LimitValue: '900', FrequencyScope: { beforeSelectValue: 1, value: '3' } }), total2 = b(2, 0, '250', { LimitType: 2, LimitValue: '400', FrequencyScope: { beforeSelectValue: 1, value: '7' } });
    assert.deepEqual(actionsFromForm({ Status: 1, DayBudget: day2, TotalBudget: total2 }, { showTotalBudget: true }), [
        { Subject: 1, ActionType: 1, Value: '10', ValueType: 1, LimitType: 1, LimitValue: '900', FrequencyScope: 1, FrequencyCount: 3 },
        { Subject: 2, ActionType: 2, Value: '250', ValueType: 0, LimitType: 2, LimitValue: '400', FrequencyScope: 1, FrequencyCount: 7 },
    ]);
    // time: a fixed time is FixedTime, every other frequency PeriodTime; a single picker value is wrapped
    assert.deepEqual(timeFromForm({ ExecuteTimeType: 3, ExecuteWeek: [1], PeriodTime: '10:30' }), { ExecuteTimeType: 3, ExecuteWeek: [1], FixedTime: ['10:30'] });
    assert.deepEqual(timeFromForm({ ExecuteTimeType: 4, ExecuteWeek: [0], PeriodTime: ['09:00', '18:00'] }), { ExecuteTimeType: 4, ExecuteWeek: [0], PeriodTime: ['09:00', '18:00'] });
});

test('the notice fields: what each state of the form leaves in them, and that the typed validator accepts every state the page can send', () => {
    const base = (over) => ({ ...emptyRuleForm(), ...over, actions: { Status: 1, ...(over.actions ?? {}) } });
    // the reactions
    assert.deepEqual(effectiveNotice(base({ ObjectType: 1, NoticeType: true, NoticeFrequencyRule: true })), { SendMessage: 1, NoticeType: true, NoticeTerminals: [1, 2], NoticeFrequencyRule: undefined });
    assert.deepEqual(effectiveNotice(base({ ObjectType: 3, SendMessage: 2, NoticeType: true, NoticeFrequencyRule: true })), { SendMessage: 2, NoticeType: true, NoticeTerminals: undefined, NoticeFrequencyRule: undefined });
    assert.deepEqual(effectiveNotice(base({ ObjectType: 3, SendMessage: 2, actions: { Status: 6 }, NoticeType: true, NoticeFrequencyRule: true })), { SendMessage: 1, NoticeType: undefined, NoticeTerminals: [1, 2], NoticeFrequencyRule: true });
    // every state of every field, for every object type and every 执行 choice the page offers that type
    const statuses = { 1: [1, 4, 6], 2: [1, 2, 5, 6], 3: [1, 2, 5, 6] };
    const conditions = { 1: [{ Subject: 16, TimeScope: 1, ConditionType: 2, Value: '5' }], 2: [{ Subject: 1, TimeScope: 1, ConditionType: 1, Value: '300', Options: 2 }], 3: [{ Subject: 1, TimeScope: 1, ConditionType: 1, Value: '300', Options: 2 }] };
    let swept = 0;
    for (const ObjectType of [1, 2, 3]) for (const Status of statuses[ObjectType]) {
        const Conditions = Status === 4 ? [{ Subject: 15, TimeScope: 1, ConditionType: 1, Value: '1' }] : conditions[ObjectType];
        for (const SendMessage of [1, 2]) for (const terminals of [[1], [2], [1, 2]]) for (const NoticeType of [undefined, 0, 1, true, false]) for (const NoticeFrequencyRule of [undefined, 0, 1, true, false]) {
            const form = { ...base({ ObjectType, SendMessage, NoticeTerminals: terminals, NoticeType, NoticeFrequencyRule, Name: 'swept', Conditions, ExecuteWeek: [1], PeriodTime: ['00:00', '23:59'] }),
                actions: { Status, DayBudget: { Value: { beforeSelectValue: 1, afterSelectValue: 1, value: '10' }, LimitType: 0, FrequencyScope: { beforeSelectValue: 1, value: 5 } } },
                ...(ObjectType === 3 ? { ObjectIds: [{ id: PLAN }] } : ObjectType === 2 ? { CompaignObjectIds: [{ id: PLAN }] } : {}) };
            const body = ruleFromForm(form);
            assert.equal(usageCode(() => ruleSpec(body)), null, JSON.stringify({ ObjectType, Status, SendMessage, terminals, NoticeType, NoticeFrequencyRule }));
            swept += 1;
        }
    }
    assert.ok(swept > 1000, `${swept} states swept`);
});

// ---------------------------------------------------------------------------------------------------------------------
// the budget numbers: the typed validator against an independent port of the page's own

/** The page's numeric validator `le` (async_RuleDetail @39733): '' when the text passes, else the page's message. */
function pageLe({ value, precision = 0, max, min, minN }) {
    const p8 = (x) => { const n = x.toString(); const t = n.indexOf('.'); return t === -1 ? 0 : n.length - t - 1; };
    const u = typeof value === 'string' ? value : value?.value;
    if (!u) return 'required';
    if (Number.isNaN(Number(u))) return 'not a number';
    if (Number(u).toString().includes('e+')) return 'range';
    const d = Number(u);
    if ((!precision && !max && d <= min) || (!precision && (u.includes('.') || p8(d) > precision))) return 'integer';
    if (!max && minN && (p8(d) > precision || d < minN)) return `at least ${minN}`;
    if (!max && (p8(d) > precision || d <= min)) return 'greater than';
    if (d < 0) return 'negative';
    if (p8(d) > precision) return 'decimals';
    if (max && d > max) return 'max';
    if (min && d < min) return 'min';
    return '';
}

/** What the page's budget fields say about one action (Value, LimitValue, count), for a rule of `objectType`; [] when the page lets it through. `total` is the 总预算 field. */
function pageBudgetErrors(objectType, f, total = false) {
    const errors = [];
    const floor = objectType === 1 ? 1000 : 300;
    const set = f.before === 3, percent = f.after === 1;
    let e;
    if (set && !percent) e = pageLe({ value: f.value, precision: 2, max: 1e7, min: total ? 300 : floor });
    else if (percent) e = pageLe({ value: f.value, precision: 2, max: 100, min: 0 });
    else {
        e = pageLe({ value: f.value, precision: 2, max: null, min: null, minN: 100 });
        if (!e && f.before === 1 && Number(f.limitValue ?? '') && Number(f.value) && Number(f.limitValue) < Number(f.value)) e = 'limit below amount'; // validateBudgetValue
    }
    if (e) errors.push(`Value: ${e}`);
    if (!set) {
        if (f.limitType !== 0) { const l = pageLe({ value: f.limitValue, precision: 2, max: 9999999.99, min: floor }); if (l) errors.push(`LimitValue: ${l}`); }
        const c = pageLe({ value: String(f.count), precision: 0, max: 20, min: total ? 0 : 1 });
        if (c) errors.push(`count: ${c}`);
    }
    return errors;
}

const shell = (objectType, actions) => (objectType === 1
    ? { Name: 'grid', ObjectType: 1, ExecuteLogic: 1, Conditions: [{ Subject: 16, TimeScope: 1, ConditionType: 2, Value: '5', ValueType: 0 }], actions,
        ExecuteTime: { ExecuteTimeType: 1, ExecuteWeek: [1], PeriodTime: ['00:00', '23:59'] }, NoticeType: 0, NoticeTerminals: [], NoticeFrequencyRule: 0 }
    : { Name: 'grid', ObjectType: objectType, ObjectIds: [PLAN], ExecuteLogic: 1, Conditions: [{ Subject: 1, Options: 2, TimeScope: 1, ConditionType: 1, Value: '300', ValueType: 0 }], actions,
        ExecuteTime: { ExecuteTimeType: 1, ExecuteWeek: [1], PeriodTime: ['00:00', '23:59'] }, NoticeType: 0, NoticeTerminals: [], NoticeFrequencyRule: 0 });
const wire = (subject, f) => (f.before === 3
    ? { Subject: subject, ActionType: 3, Value: f.value, ValueType: 0 }
    : { Subject: subject, ActionType: f.before, Value: f.value, ValueType: f.after, LimitType: f.limitType, ...(f.limitType === 0 ? {} : { LimitValue: f.limitValue }), FrequencyScope: 1, FrequencyCount: f.count });

const VALUES = ['0.01', '1', '50', '99.99', '100', '100.01', '250', '299.99', '300', '500', '999.99', '1000', '5000', '9999999.99', '10000000', '10000000.01'];
const PERCENT_ZERO = { Value: '0' }; // the page lets a percent of 0 through, this tool does not (see budgetAction)

test('budget numbers: for every object type, action, unit and value on the grid the typed validator says what the page\'s own validators say', () => {
    let cells = 0;
    const check = (objectType, subject, f) => {
        const total = subject === 2;
        const page = pageBudgetErrors(objectType, f, total);
        const tool = usageCode(() => ruleSpec(shell(objectType, [wire(subject, f)])));
        const label = JSON.stringify({ objectType, subject, ...f });
        assert.equal(tool === null, page.length === 0, `${label}: the page says ${JSON.stringify(page)}, the tool says ${tool}`);
        cells += 1;
    };
    for (const objectType of [1, 2, 3]) for (const subject of objectType === 3 ? [1, 2] : [1]) {
        for (const before of [1, 2, 3]) for (const after of before === 3 ? [0] : [0, 1]) for (const value of [...VALUES, '0']) {
            if (after === 1 && value === PERCENT_ZERO.Value) continue; // the one deliberate difference
            check(objectType, subject, { before, after, value, limitType: 0, limitValue: undefined, count: 5 });
            if (before !== 3) for (const limitValue of VALUES) check(objectType, subject, { before, after, value: after === 1 ? '10' : '100', limitType: before, limitValue, count: 5 });
        }
        for (const before of [1, 2]) for (const count of [1, 2, 19, 20, 21, 99]) check(objectType, subject, { before, after: 1, value: '10', limitType: 0, limitValue: undefined, count });
        // a raise by yuan against its limit, at the edge on both sides
        for (const [value, limitValue] of [['100', '300'], ['1000', '1000'], ['1000.01', '1000'], ['5000', '4999.99'], ['9999999.99', '9999999.99']]) {
            check(objectType, subject, { before: 1, after: 0, value, limitType: 1, limitValue, count: 5 });
        }
    }
    assert.ok(cells > 4000, `${cells} cells compared`);
});

test('the deliberate differences from the page on the budget numbers: no 0 percent, no 0 changes a day on the total budget', () => {
    const f = { before: 1, after: 1, value: '0', limitType: 0, count: 5 };
    assert.deepEqual(pageBudgetErrors(3, f), [], 'the page lets 0 percent through');
    assert.match(usageCode(() => ruleSpec(shell(3, [wire(1, f)]))), /Value/);
    const z = { before: 1, after: 1, value: '10', limitType: 0, count: 0 };
    assert.deepEqual(pageBudgetErrors(3, z, true), [], 'the page lets a count of 0 through on the total budget (its validator has min 0)');
    assert.match(usageCode(() => ruleSpec(shell(3, [wire(2, z)]))), /FrequencyCount/);
    assert.deepEqual(pageBudgetErrors(3, z, false), ['count: min']);
});

test('the converter never sends a budget action the page\'s validators would have stopped, for values the page accepts', () => {
    for (const objectType of [1, 2, 3]) for (const Value of ['100', '250.5']) {
        const form = { ...emptyRuleForm(), ObjectType: objectType, Name: 'x', ExecuteWeek: [1], PeriodTime: ['00:00', '23:59'],
            Conditions: objectType === 1 ? [{ Subject: 16, TimeScope: 1, ConditionType: 2, Value: '5' }] : [{ Subject: 1, TimeScope: 1, ConditionType: 1, Value: '300', Options: 2 }],
            actions: { Status: 1, DayBudget: { Value: { beforeSelectValue: 1, afterSelectValue: 0, value: Value }, LimitType: 1, LimitValue: '1000', FrequencyScope: { beforeSelectValue: 1, value: '2' } } },
            ...(objectType === 3 ? { ObjectIds: [{ id: PLAN }] } : objectType === 2 ? { CompaignObjectIds: [{ id: PLAN }] } : {}) };
        assert.deepEqual(pageBudgetErrors(objectType, { before: 1, after: 0, value: Value, limitType: 1, limitValue: '1000', count: 2 }), []);
        assert.ok(accepts(() => ruleSpec(ruleFromForm(form))));
    }
});

// ---------------------------------------------------------------------------------------------------------------------
// the condition values: the typed validator against the page's own per-metric rules

/**
 * The value rules of the page's metrics (module 47860 `z`, 7860.54a0d702.js @13514) as `isNum` (async_RuleDetail @124415) hands them to `le`: an undefined precision / max / min
 * becomes 2 / 9999999.99 / 0, while a null max stays null — no upper bound, and `le` then refuses a value that is not above the minimum (`!i && d <= o`).
 */
const PAGE_CONDITION_RULES = {
    spendBudget: { max: 100, min: 0, precision: 2 }, spendMoney: { max: 9999999.99, min: 0, precision: 2 },
    2: { precision: 0, min: 0, max: null }, 3: { precision: 0, min: 0, max: null }, 4: { precision: 2, min: 0, max: 100 }, 5: { precision: 2, min: 0, max: 9999999.99 },
    6: { precision: 0, min: 0, max: null }, 7: { max: 100, min: 0, precision: 2 }, 8: { precision: 2, min: 0, max: 9999999.99 }, 9: { precision: 2, min: 0, max: null },
    10: { precision: 0, min: 0, max: null }, 11: { precision: 2, min: 0.01, max: 100 }, 12: { precision: 2, min: 0, max: null }, 13: { precision: 0, min: 0, max: null },
    14: { precision: 2, min: 0.01, max: 100 }, 16: { max: 9999999.99, min: 0, precision: 2 },
};
const pageConditionError = (rule, value) => { const { precision = 2, max = 9999999.99, min = 0 } = rule; return pageLe({ value, precision, max, min }); };
const CONDITION_VALUES = ['0', '0.0', '0.00', '0.01', '0.1', '0.001', '0.5', '1', '1.5', '1.55', '1.555', '99.99', '100', '100.01', '1000', '9999999.99', '10000000', '10000000.01', '123456789'];
const accountWith = (condition) => ({ ...shell(1, [{ Subject: 1, ActionType: 3, Value: '1000', ValueType: 0 }]), Conditions: [condition] });

test('condition values: for every metric and value on the grid the typed validator says what the page\'s per-metric rules say (0 is no value of a metric the page leaves without an upper bound)', () => {
    const cases = [...[2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 16].map((Subject) => ({ Subject, rule: PAGE_CONDITION_RULES[Subject] })),
        { Subject: 1, Options: 1, rule: PAGE_CONDITION_RULES.spendBudget }, { Subject: 1, Options: 2, rule: PAGE_CONDITION_RULES.spendMoney }];
    let cells = 0;
    for (const c of cases) for (const Value of CONDITION_VALUES) {
        const percent = (c.Subject === 1 && c.Options === 1) || [4, 7].includes(c.Subject);
        const condition = { Subject: c.Subject, TimeScope: 1, ConditionType: 1, Value, ValueType: percent ? 1 : 0, ...(c.Subject === 1 ? { Options: c.Options } : {}) };
        const page = pageConditionError(c.rule, Value);
        const tool = usageCode(() => ruleSpec(accountWith(condition)));
        assert.equal(tool === null, page === '', `${JSON.stringify(condition)}: the page says "${page}", the tool says ${tool}`);
        cells += 1;
    }
    assert.ok(cells >= 300, `${cells} cells compared`);
});

test('the metrics the page leaves without an upper bound take no 0: counts and order amounts need a value above 0, the others keep their own minimum', () => {
    for (const Subject of [2, 3, 6, 9, 10, 12, 13]) {
        for (const Value of ['0', '0.0', '0.00']) assert.match(usageCode(() => ruleSpec(accountWith({ Subject, TimeScope: 1, ConditionType: 1, Value, ValueType: 0 }))) ?? 'accepted', /Value/, `metric ${Subject} = ${Value}`);
        assert.ok(accepts(() => ruleSpec(accountWith({ Subject, TimeScope: 1, ConditionType: 1, Value: [9, 12].includes(Subject) ? '0.01' : '1', ValueType: 0 }))), `metric ${Subject} above 0`);
    }
    // a metric with an upper bound keeps 0 (the page's `le` only tests the minimum when there is none), and the ROI metrics their 0.01
    for (const [Subject, ValueType] of [[4, 1], [5, 0], [7, 1], [8, 0], [16, 0]]) assert.ok(accepts(() => ruleSpec(accountWith({ Subject, TimeScope: 1, ConditionType: 1, Value: '0', ValueType }))), `metric ${Subject} = 0`);
    for (const Options of [1, 2]) assert.ok(accepts(() => ruleSpec(accountWith({ Subject: 1, Options, TimeScope: 1, ConditionType: 1, Value: '0', ValueType: Options === 1 ? 1 : 0 }))), `spend option ${Options} = 0`);
    for (const Subject of [11, 14]) assert.match(usageCode(() => ruleSpec(accountWith({ Subject, TimeScope: 1, ConditionType: 1, Value: '0', ValueType: 0 }))) ?? 'accepted', /Value/);
    // the same through the page's converter: a 0 typed in a count field is what the page's own validator stops
    assert.match(pageConditionError(PAGE_CONDITION_RULES[2], '0'), /integer/); assert.match(pageConditionError(PAGE_CONDITION_RULES[9], '0'), /greater than/);
});
