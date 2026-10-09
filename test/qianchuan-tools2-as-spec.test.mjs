import { test } from 'node:test';
import assert from 'node:assert/strict';
import { audienceSpec, ruleSpec } from '../src/commands/qianchuan/tools-spec.mjs';
import { audienceSpecFromStored, ruleSpecFromDetail } from '../src/commands/qianchuan/tools2-as-spec.mjs';
import { RULE_TEMPLATES, ruleFromForm, templateForm } from '../src/commands/qianchuan/tools2-rule-form.mjs';
import { represent } from './qianchuan-tools2-helpers.mjs';

// A stored object as the spec that saves it unchanged: the inverse of the rule converter and of the audience converter, tested as a round trip over every shape the
// tests of the write side use, then on what the page's form does to a stored object (hides, clears, rewrites), then on what cannot be read. All ids and numbers are made up.
const PLAN = '9400000000000101', PLAN2 = '9400000000000102';
const lower = (v) => Object.fromEntries(Object.entries(v).map(([k, x]) => [k[0].toLowerCase() + k.slice(1), x]));
/** The stored spelling the read-back comparison assumes: the spec's keys with a lower-case first letter. */
const storedOf = (spec, extra = {}) => ({
    ruleId: '9300000000000201', ruleName: spec.Name, objectType: spec.ObjectType, executeLogic: spec.ExecuteLogic, conditions: spec.Conditions.map(lower), actions: spec.actions.map(lower),
    executeTime: lower(spec.ExecuteTime), noticeType: spec.NoticeType, noticeTerminals: spec.NoticeTerminals, noticeFrequencyRule: spec.NoticeFrequencyRule, ...extra,
});
const stateOf = (spec, detailExtra = {}) => ({ detail: storedOf(spec, detailExtra), linkedIds: [...(spec.ObjectIds ?? [])] }); // in the order the spec lists them: the reader sorts
const plan = (over = {}) => ({
    Name: 'Fixture-rule', ObjectType: 3, ObjectIds: [PLAN], ExecuteLogic: 1, Conditions: [{ Subject: 1, Options: 2, TimeScope: 1, ConditionType: 1, Value: '300', ValueType: 0 }],
    actions: [{ Subject: 3, ActionType: 4 }], ExecuteTime: { ExecuteTimeType: 1, ExecuteWeek: [1, 2, 3, 4, 5, 6, 0], PeriodTime: ['00:00', '23:59'] }, NoticeType: 0, NoticeTerminals: [], NoticeFrequencyRule: 0, ...over,
});
const account = (over = {}) => ({
    Name: 'Fixture-account', ObjectType: 1, ExecuteLogic: 1, Conditions: [{ Subject: 15, TimeScope: 1, ConditionType: 1, Value: '1', ValueType: 0 }], actions: [{ Subject: 4, ActionType: 4 }],
    ExecuteTime: { ExecuteTimeType: 3, ExecuteWeek: [1], FixedTime: ['10:30'] }, NoticeType: 1, NoticeTerminals: [1, 2], NoticeFrequencyRule: 0, ...over,
});
const conversion = (target) => ({ Subject: 6, TimeScope: 2, ConditionType: 1, Value: '5', ValueType: 0, ...target });
const budget = (over = {}) => ({ Subject: 1, ActionType: 1, Value: '150', ValueType: 0, LimitType: 1, LimitValue: '900', FrequencyScope: 1, FrequencyCount: 3, ...over });

const SPECS = {
    'a plan rule that pauses': plan(),
    'an account rule stopping low-efficiency plans at a fixed time': account(),
    'a plan rule with a plain conversion target and another distinct metric': plan({ Conditions: [conversion({ ExternalAction: 96 }), { Subject: 4, TimeScope: 3, ConditionType: 2, Value: '2.5', ValueType: 1 }], ExecuteLogic: 2 }),
    'a plan rule with a conversion target of "unlimited"': plan({ Conditions: [conversion({ ExternalAction: 0 })] }),
    'a plan rule with each ROI option': plan({ ExecuteLogic: 2, Conditions: [conversion({ ExternalAction: 169, DeepExternalAction: 326 }), { ...conversion({ ExternalAction: 96, DeepExternalAction: 326 }), Subject: 7, ValueType: 1 }, { ...conversion({ ExternalAction: 169, DeepExternalAction: 326, DeepBidType: 21 }), Subject: 8 }] }),
    'a plan rule with the 结算ROI option': plan({ Conditions: [conversion({ ExternalAction: 481, DeepExternalAction: 326, DeepBidType: 1 })] }),
    'a raise by yuan with a limit': plan({ actions: [budget()] }),
    'a cut by percent without a limit': plan({ ObjectType: 2, actions: [budget({ ActionType: 2, ValueType: 1, Value: '10', LimitType: 0, LimitValue: undefined })] }),
    'a cut with a floor': plan({ actions: [budget({ ActionType: 2, LimitType: 2, LimitValue: '400' })] }),
    'a set-to daily budget and a set-to total budget': plan({ actions: [{ Subject: 1, ActionType: 3, Value: '500', ValueType: 0 }, { Subject: 2, ActionType: 3, Value: '800', ValueType: 0 }] }),
    'an account rule raising the bidding daily budget': account({ Conditions: [{ Subject: 16, TimeScope: 1, ConditionType: 2, Value: '500', ValueType: 0 }], actions: [budget({ LimitValue: '1000' })], NoticeType: 0 }),
    'a notification-only plan rule with a channel and the frequency rule': plan({ actions: [{ Subject: 5, ActionType: 0 }], NoticeTerminals: [2], NoticeFrequencyRule: 1 }),
    'a rule with the notice boxes as booleans': plan({ NoticeType: true, NoticeTerminals: [1], NoticeFrequencyRule: true }),
    'an every-ten-minutes rule and an hourly one': plan({ ExecuteTime: { ExecuteTimeType: 4, ExecuteWeek: [2, 4], PeriodTime: ['09:00', '21:00'] } }),
    'a plan-group rule with two plan groups': plan({ ObjectType: 2, ObjectIds: [PLAN2, PLAN] }),
};

test('the spec that saves a stored rule unchanged is the spec it was stored from (a round trip over every shape the write side uses)', () => {
    for (const [label, spec] of Object.entries(SPECS)) {
        const s = JSON.parse(JSON.stringify(ruleSpec(spec))); // the spec itself is valid; as a file holds it (a key set to undefined is not there)
        const back = ruleSpecFromDetail(stateOf(s));
        assert.deepEqual(back.problems, [], label); assert.deepEqual(back.ignored, [], label); assert.deepEqual(back.rewrites, [], label);
        assert.deepEqual(back.spec, { ...s, ...(s.ObjectIds ? { ObjectIds: [...s.ObjectIds].sort() } : {}) }, label);
        assert.equal(back.comparison.equal, true, label); assert.deepEqual(back.comparison.differences, [], label);
    }
});

test('the page\'s templates, completed, round-trip too (through the converter and back)', () => {
    const plans = { ObjectIds: [{ id: PLAN }] };
    const made = [
        ruleFromForm(templateForm(1), { templateIndex: 1 }),
        ruleFromForm({ ...templateForm(3), ...plans, Conditions: [templateForm(3).Conditions[0], { ...templateForm(3).Conditions[1], Value: '2' }] }, { templateIndex: 3 }),
        ruleFromForm({ ...templateForm(6), Conditions: [{ ...RULE_TEMPLATES[6].Conditions[0], Value: '500' }] }, { templateIndex: 6 }),
    ];
    for (const body of made) { const back = ruleSpecFromDetail(stateOf(ruleSpec(body))); assert.deepEqual(back.problems, []); assert.deepEqual(back.spec, body); }
});

test('what the page\'s form does to a stored rule is done here and listed: hidden fields are cleared, a deep bid that is not an ROI option is not written back, absent notice fields are defaults', () => {
    const base = ruleSpec(plan({ Conditions: [{ Subject: 1, Options: 2, TimeScope: 1, ConditionType: 1, Value: '300', ValueType: 0 }, conversion({ ExternalAction: 96 })] }));
    // a platform that states a conversion target, a deep bid and a unit choice on every condition
    const noisy = stateOf(base, { conditions: base.Conditions.map(lower).map((c) => ({ ...c, externalAction: c.externalAction ?? 0, deepExternalAction: 0, deepBidType: 0, options: c.options ?? 0 })) });
    const out = ruleSpecFromDetail(noisy);
    assert.deepEqual(out.problems, []); assert.deepEqual(out.spec, { ...base, ObjectIds: [PLAN] });
    assert.deepEqual(out.rewrites, [], 'zeros are the platform\'s defaults, not something the page rewrites');
    // real values on hidden fields are cleared, and each clearing is listed
    const loud = stateOf(base, { conditions: base.Conditions.map(lower).map((c, i) => (i === 0 ? { ...c, externalAction: 96 } : { ...c, deepExternalAction: 99, deepBidType: 7 })) });
    const l = ruleSpecFromDetail(loud);
    assert.deepEqual(l.problems, []); assert.equal('ExternalAction' in l.spec.Conditions[0], false);
    assert.deepEqual(l.spec.Conditions[1], { Subject: 6, TimeScope: 2, ConditionType: 1, Value: '5', ValueType: 0, ExternalAction: 96 });
    assert.equal(l.rewrites.length, 2); assert.match(l.rewrites[0], /conditions\[0\]'s conversion target is cleared/); assert.match(l.rewrites[1], /conditions\[1\]'s deep bid is not one of the four ROI options/);
    // the stored deep bid of an ROI option that is not the option's own is rewritten to it
    const roi = ruleSpec(plan({ Conditions: [conversion({ ExternalAction: 169, DeepExternalAction: 326 })] }));
    const odd = ruleSpecFromDetail(stateOf(roi, { conditions: [{ ...lower(roi.Conditions[0]), deepBidType: 7 }] }));
    assert.deepEqual(odd.spec.Conditions[0], roi.Conditions[0]); assert.match(odd.rewrites.join(' '), /deepBidType is written back/);
    // hidden notice fields: the frequency rule of an account rule, the type of a notification-only rule
    const acct = ruleSpec(account({ NoticeFrequencyRule: 0 }));
    const a = ruleSpecFromDetail(stateOf(acct, { noticeFrequencyRule: true })); assert.equal(a.spec.NoticeFrequencyRule, 0); assert.match(a.rewrites[0], /noticeFrequencyRule is cleared/);
    const note = ruleSpec(plan({ actions: [{ Subject: 5, ActionType: 0 }], NoticeTerminals: [1] }));
    const n = ruleSpecFromDetail(stateOf(note, { noticeType: 1 })); assert.equal(n.spec.NoticeType, 0); assert.match(n.rewrites[0], /noticeType is cleared/);
    const none = ruleSpec(plan({ NoticeTerminals: [], NoticeFrequencyRule: 0 }));
    assert.equal(ruleSpecFromDetail(stateOf(none, { noticeFrequencyRule: 1 })).spec.NoticeFrequencyRule, 0);
    // absent notice fields are the defaults
    const bare = stateOf(none); delete bare.detail.noticeType; delete bare.detail.noticeTerminals; delete bare.detail.noticeFrequencyRule;
    const b = ruleSpecFromDetail(bare); assert.deepEqual(b.problems, []); assert.deepEqual([b.spec.NoticeType, b.spec.NoticeTerminals, b.spec.NoticeFrequencyRule], [0, [], 0]);
    // a limit of another type than the action's own is written back as the action's own (the page reads any limit as "limited")
    const limited = ruleSpec(plan({ actions: [budget({ LimitType: 1 })] }));
    const lim = ruleSpecFromDetail(stateOf(limited, { actions: [{ ...lower(limited.actions[0]), limitType: 5 }] }));
    assert.equal(lim.spec.actions[0].LimitType, 1);
});

test('what cannot be saved unchanged is reported, never forced: unknown item keys are listed, a value of another type is a problem, nothing is thrown', () => {
    const spec = ruleSpec(plan({ actions: [budget()] }));
    const extra = ruleSpecFromDetail(stateOf(spec, { conditions: spec.Conditions.map(lower).map((c) => ({ ...c, someServerField: 1 })), actions: spec.actions.map(lower).map((a) => ({ ...a, anotherField: 'x' })), executeTime: { ...lower(spec.ExecuteTime), tz: 8 } }));
    assert.deepEqual(extra.ignored, ['conditions[0].someServerField', 'actions[0].anotherField', 'executeTime.tz']); assert.ok(extra.spec, 'the spec is still given, with the ignored keys named');
    for (const [label, detail, re] of [
        ['a number value', { conditions: [{ ...lower(spec.Conditions[0]), value: 300 }] }, /Value/],
        ['a number frequency that is not whole', { actions: [{ ...lower(spec.actions[0]), frequencyCount: 2.5 }] }, /FrequencyCount/],
        ['an unknown metric', { conditions: [{ ...lower(spec.Conditions[0]), subject: 99 }] }, /Subject/],
        ['an unknown object type', { objectType: 9 }, /ObjectType/],
        ['no conversion target where the page requires one', { objectType: 3, conditions: [lower(conversion({ ExternalAction: 96 }))].map(({ externalAction, ...c }) => c) }, /requires a conversion target/],
    ]) {
        const out = ruleSpecFromDetail(stateOf(spec, detail));
        assert.equal(out.spec, null, label); assert.match(out.problems.join(' | '), re, label); assert.equal(out.comparison, null, label); assert.ok(out.candidate, label);
    }
    for (const detail of [{ conditions: 'x' }, { conditions: [null] }, { actions: {} }, { actions: [3] }]) {
        const out = ruleSpecFromDetail(stateOf(spec, detail)); assert.equal(out.spec, null); assert.match(out.problems.join(' | '), /not a list|not an object/);
    }
    const noTime = ruleSpecFromDetail(stateOf(spec, { executeTime: null })); assert.equal(noTime.spec, null);
});

// ---------------------------------------------------------------------------------------------------------------------
// packages

const ids = { tagIn: '9300000000000511', tagOut: '9300000000000512', fan: '9300000000000514' };
const complex = () => ({
    audienceType: 0, locationType: 4, city: ['310000', '440300'], cityDivide: 0, district: 'select', areaReverse: false, qcLimitedRegion: 2, regionVer: 'region-fixture-1',
    gender: 2, age: [3, 4, 6], ecomGuestType: 1, platform: [1], ac: [1, 3, 7], autoExtendEnabled: 1, autoExtendTargets: ['region', 'age'],
    awemeFanCategories: [30051], awemeFanAccounts: [ids.fan], awemeFanBehaviors: [2, 3], awemeFanTimeScope: 2,
    actionScene: [0, 1, 3], actionDays: 90, actionCategories: [30011], actionWords: [30021], interestCategories: [30031], interestWords: [30041], smartInterestAction: 0,
    customCrowdEnabled: 1, filterAwemeFansCount: 1000, filterAwemeAbnormalActive: 1, retargetingTags: [ids.tagIn], retargetingTagsExclude: [ids.tagOut],
});
const basic = () => ({ audienceType: 0, district: 'all', qcLimitedRegion: 1, gender: 2, age: [3, 4], autoExtendEnabled: 0 });
const pkgState = (audience, extra = {}) => ({ detail: { name: 'Fixture-pkg', desc: 'Synthetic', audience, ...extra }, linkedIds: [] });

test('the spec that saves a stored package unchanged is the spec it was stored from (the page\'s reader and converter, as the platform spells it back)', async () => {
    for (const [label, audience] of [['basic', basic()], ['complex', complex()], ['all regions with a network and a platform', { ...basic(), platform: [2], ac: [1, 2] }]]) {
        const spec = audienceSpec({ name: 'Fixture-pkg', desc: 'Synthetic', audience });
        const back = await audienceSpecFromStored(pkgState(represent(audience)));
        assert.deepEqual(back.problems, [], label); assert.equal(back.conversion.equal, true, label);
        assert.deepEqual(back.spec.audience.gender, audience.gender, label);
        assert.deepEqual(back.spec, { ...spec, audience: { ...spec.audience, audienceType: back.spec.audience.audienceType } }, label);
    }
});

test('a stored package the page\'s conversion would not reproduce is reported with the fields that differ; a shape the reader cannot read is a problem, never an exception', async () => {
    const odd = await audienceSpecFromStored(pkgState({ ...represent(complex()), someServerDefault: 7 }));
    assert.equal(odd.conversion.equal, false); assert.ok(odd.conversion.differences.some((x) => x.field === 'someServerDefault')); assert.match(odd.problems.join(' | '), /would not reproduce the stored package: someServerDefault/);
    const manual = await audienceSpecFromStored(pkgState({ ...represent(basic()), smartInterestAction: '0', actionScene: ['0', '1'] }));
    assert.equal(manual.spec, null); assert.match(manual.problems.join(' | '), /smartInterestAction 0 but not every manual behaviour\/interest field/);
    const fans = await audienceSpecFromStored(pkgState({ ...represent(basic()), awemeFanBehaviors: [2] }));
    assert.equal(fans.spec, null); assert.match(fans.problems.join(' | '), /author-fan targeting/);
    const extension = await audienceSpecFromStored(pkgState({ ...represent(basic()), autoExtendEnabled: 1 }));
    assert.equal(extension.spec, null); assert.match(extension.problems.join(' | '), /smart extension without a list/);
});
