// A stored rule or package as the SPEC that would save it unchanged: the starting point of an update. The page's edit form is filled from the stored object and
// re-saved from the form; an `--as-spec` read does the same on the tool's side, so that an operator can change one field of a spec instead of writing a whole one.
// Pure functions, no I/O. Evidence grade B: the page's own readers of a stored object (async_RuleDetail `setDetailToFormValue` @142241, `resolveConditions` @143004,
// `resolveActions` @143276; the audience modules' `data2model`, 8145.471ddc12.js @541000-556000) and its converters (see tools2-rule-form.mjs, tools2-audience-form.mjs).
// No rule has ever been read back live (the account cannot create one) and no complex package exists, so the stored spelling this assumes — the spec's keys with a lower-case first
// letter — is the one the read-back comparison already assumes; a stored object that does not fit is reported in `problems`, never forced.
//
// Nothing is dropped silently. `ignored` lists (by path, no values) what the stored object carries that the page's form does not read, and `rewrites` what the page's save
// would change on its own (a hidden field cleared, a deep bid that is not one of the four ROI options written back as the plain target).

import { audienceSpec, ruleSpec, roiTarget } from './tools-spec.mjs';
import { ruleComparison } from './tools-state.mjs';
import { audienceFromForm, compareAudience, formFromAudience } from './tools2-audience-form.mjs';

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const CONDITION_KEYS = ['subject', 'timeScope', 'conditionType', 'value', 'valueType', 'options', 'externalAction', 'deepExternalAction', 'deepBidType'];
const ACTION_KEYS = ['subject', 'actionType', 'value', 'valueType', 'limitType', 'limitValue', 'frequencyScope', 'frequencyCount'];
const TIME_KEYS = ['executeTimeType', 'executeWeek', 'periodTime', 'fixedTime'];
const TARGET_SUBJECTS = [6, 7, 8];
const DIGITS = /^\d+$/;

/**
 * The spec that would save the stored rule `state` (as `toolState` reads it: `detail` = the answer's ruleInfo, `linkedIds` = the bound objects) unchanged.
 * @returns {{ spec: object|null, candidate: object, problems: string[], ignored: string[], rewrites: string[], comparison: {equal: boolean, differences: object[], normalizations: string[]}|null }}
 *   `spec` is null when the validator refuses the candidate (its words are in `problems`); `comparison` is the read-back comparison of the stored rule with the spec.
 */
export function ruleSpecFromDetail(state) {
    const d = state.detail;
    const problems = [], ignored = [], rewrites = [];
    const list = (name, value, known) => {
        if (!Array.isArray(value)) { problems.push(`${name} is not a list`); return []; }
        const rows = [];
        value.forEach((row, i) => {
            if (!isObj(row)) { problems.push(`${name}[${i}] is not an object`); return; }
            for (const key of Object.keys(row)) if (!known.includes(key)) ignored.push(`${name}[${i}].${key}`);
            rows.push(row);
        });
        return rows;
    };
    const conditions = list('conditions', d.conditions, CONDITION_KEYS);
    const actions = list('actions', d.actions, ACTION_KEYS);
    if (isObj(d.executeTime)) for (const key of Object.keys(d.executeTime)) if (!TIME_KEYS.includes(key)) ignored.push(`executeTime.${key}`);

    const Conditions = conditions.map((c, i) => {
        const out = { Subject: c.subject, TimeScope: c.timeScope, ConditionType: c.conditionType, Value: c.value, ValueType: c.valueType };
        // The form keeps the unit choice only on spend and the conversion target only on the conversion metrics of a plan rule: the other fields are hidden and cleared.
        if (c.subject === 1) out.Options = c.options;
        else if (c.options !== undefined && c.options !== null && c.options !== 0) rewrites.push(`conditions[${i}].options is cleared (the unit choice exists only on spend)`);
        if (d.objectType === 3 && TARGET_SUBJECTS.includes(c.subject)) {
            // The page reads a stored target through `Y` (the four ROI options, else the plain code) and writes it back through `J`.
            const roi = roiTarget(c.externalAction, c.deepExternalAction, c.deepBidType);
            if (roi) {
                Object.assign(out, { ExternalAction: roi.external, DeepExternalAction: roi.deep, ...(roi.bid === undefined ? {} : { DeepBidType: roi.bid }) });
                if ((c.deepBidType ?? undefined) !== roi.bid) rewrites.push(`conditions[${i}].deepBidType is written back as the ROI option's own value`);
            } else {
                if (c.externalAction !== undefined) out.ExternalAction = c.externalAction;
                if (![undefined, null, 0].includes(c.deepExternalAction) || ![undefined, null, 0].includes(c.deepBidType)) rewrites.push(`conditions[${i}]'s deep bid is not one of the four ROI options and is not written back`);
            }
        } else if (![c.externalAction, c.deepExternalAction, c.deepBidType].every((x) => [undefined, null, 0].includes(x))) {
            rewrites.push(`conditions[${i}]'s conversion target is cleared (it exists only on the conversion metrics of a plan rule)`);
        }
        return out;
    });

    const Actions = actions.map((a) => {
        if ([3, 4, 5].includes(a.subject)) return { Subject: a.subject, ActionType: a.actionType };
        if (a.actionType === 3) return { Subject: a.subject, ActionType: a.actionType, Value: a.value, ValueType: a.valueType };
        const count = (typeof a.frequencyCount === 'string' && DIGITS.test(a.frequencyCount)) ? Number(a.frequencyCount) : a.frequencyCount; // the page's `Number(FrequencyScope.value)`
        const limited = Boolean(a.limitType); // the page reads any limit as "limited" and writes it back as the action's own type
        return { Subject: a.subject, ActionType: a.actionType, Value: a.value, ValueType: a.valueType, LimitType: limited ? a.actionType : 0,
            ...(limited ? { LimitValue: a.limitValue } : {}), FrequencyScope: a.frequencyScope, FrequencyCount: count };
    });

    const et = isObj(d.executeTime) ? d.executeTime : {};
    const ExecuteTime = et.executeTimeType === 3
        ? { ExecuteTimeType: 3, ExecuteWeek: et.executeWeek, FixedTime: [Array.isArray(et.fixedTime) ? et.fixedTime[0] : et.periodTime] }
        : { ExecuteTimeType: et.executeTimeType, ExecuteWeek: et.executeWeek, PeriodTime: et.periodTime };

    // The notice fields: an absent one is its default; one the page hides is cleared (async_RuleDetail @126445, @154777).
    const notify = Actions.length === 1 && Actions[0].Subject === 5;
    const terminals = d.noticeTerminals ?? [];
    let NoticeType = d.noticeType ?? 0, NoticeFrequencyRule = d.noticeFrequencyRule ?? 0;
    const on = (x) => x === true || x === 1;
    if (notify && on(NoticeType)) { NoticeType = 0; rewrites.push('noticeType is cleared (a notification-only rule hides it)'); }
    if ((d.objectType === 1 || (Array.isArray(terminals) && terminals.length === 0)) && on(NoticeFrequencyRule)) {
        NoticeFrequencyRule = 0; rewrites.push('noticeFrequencyRule is cleared (the page hides it for account rules and without a channel)');
    }

    const candidate = { Name: d.ruleName, ObjectType: d.objectType, ...(d.objectType === 1 ? {} : { ObjectIds: [...state.linkedIds].sort() }), ExecuteLogic: d.executeLogic,
        Conditions, actions: Actions, ExecuteTime, NoticeType, NoticeTerminals: terminals, NoticeFrequencyRule };
    let spec = null;
    try { spec = ruleSpec(candidate); } catch (err) { problems.push(String(err?.message ?? err).replace(/^\[USAGE\] /, '')); }
    return { spec, candidate, problems, ignored, rewrites, comparison: spec ? ruleComparison(state, spec) : null };
}

/**
 * The spec that would save the stored package `state` unchanged: the stored audience through the page's own reader and converter (the same conversion audience-package-copy
 * makes), compared with the stored one. `conversion.equal` is false when the page's conversion would not reproduce the stored package (the differences are listed); a shape the
 * page's reader cannot read is a problem, not an exception.
 * @returns {Promise<{ spec: object|null, candidate: object|null, problems: string[], conversion: {equal: boolean, differences: object[], normalizations: string[]}|null }>}
 */
export async function audienceSpecFromStored(state) {
    const problems = [];
    const { name, desc, audience: stored } = state.detail;
    let candidate = null, conversion = null;
    try {
        const form = formFromAudience(stored, { name, desc });
        // A reversed region list stays as stored: the identity "reversal" sends the same list and regionVer again.
        const converted = await audienceFromForm(form, { reverseDistricts: async (codes) => codes, ownAwemeNumber: stored.ownAwemeNumber });
        const { name: _name, desc: _desc, ...audience } = converted;
        candidate = { name, desc, audience };
        conversion = compareAudience(stored, audience);
    } catch (err) {
        problems.push(String(err?.message ?? err).replace(/^\[USAGE\] /, ''));
    }
    let spec = null;
    if (candidate) {
        try { spec = audienceSpec(candidate); } catch (err) { problems.push(String(err?.message ?? err).replace(/^\[USAGE\] /, '')); }
    }
    if (conversion && !conversion.equal) problems.push(`the page's own conversion would not reproduce the stored package: ${conversion.differences.map((x) => x.field).join(', ')} differ`);
    return { spec, candidate, problems, conversion: conversion === null ? null : { equal: conversion.equal, differences: conversion.differences, normalizations: conversion.normalizations } };
}

