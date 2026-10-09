// Native Tools forms (QC-12 / QC-17). One object, one POST, independent reads; no automatic retry or cleanup.
//
// AVAILABILITY of the audience-package writes made here (audience-package-create / -update / -delete; audience-package-copy is tools2-copy.mjs), the four levels kept apart: (1) registered and previewable — yes; (2) the
// execution path is implemented and verified OFFLINE against a fake platform; (3) real execution authorized — per batch only, never standing: the operator approved the second acceptance batch of 2026-10-01
// (acceptance run 2, tools/acceptance-qc-run2.mjs: objects the run made itself, named 「DY验收…」, all removed by it), and any other real run needs a new written agreement (object, change, read-back, way back);
// (4) really executed and read back — YES, for create, update and delete of standalone basic packages (two independent packages on 2026-09-30, the last with all three steps VERIFIED_SUCCESS), and again on 2026-10-01 for create and delete:
//   - audience-package-create (invocation 1 of the batch's eleven, in start order; identity NOT_CHECKED): one basic package from a --spec file of values already verified live (district all, gender 2, age codes 3 and 4, no smart
//     extension), VERIFIED_SUCCESS. The request as sent was not archived (request details not recorded), so it adds nothing to the verified values listed in the help.
//   - audience-package-delete: VERIFIED_SUCCESS (invocation 2, identity NOT_CHECKED; the absence read back from the complete list) — POST /ad/ecom/marketing/api/v1/audience/del, body keys pkgId and aavid (the native
//     package-delete capture's, see the ZP note below). Its first try (invocation 1) was refused LOCALLY, STATE_CONFLICT with 0 writes, while the page transport's tab was the 千川 home, and it went through after a tool-opened
//     background tab on the native 定向包管理 page had become the first 千川 tab. A write on a /ad/ecom/marketing/api/ path needs a native Tools page (定向包管理 or 自动规则) loaded in the tab the page transport uses (requireQianchuanToolsSdk; the first ready 千川
//     tab of the debugged Chrome; the order of tabs follows recent activity and is not stable, so check it right before such a write); the upgraded /ad/api/ writes do not check it (create and copy ran in invocation 1, before the delete
//     was refused; which tab the page transport used for the material, tag and report writes was not recorded). The cause of the first refusal was NOT recorded (the runner kept no whole answers yet): a missing Tools page in that tab is consistent with it, not proven by it.
//   Not run for real: audience-package-update on 2026-10-01, the legacy API, linked-plan propagation, a spec with a key or value beyond the verified ones (fieldEvidence says which), and every auto-rule write (offline only, grade B).
import { usageError } from '../../errors.mjs';
import { TRANSPORT_HELP } from '../../transports.mjs';
import { SITES } from '../../sites.mjs';
import { WRITE_OPTIONS, WRITE_HELP, finishWrite, identityAdvice, makeWriteTransport } from '../../write-command.mjs';
import { runWritePlan, parseWriteResponse, sendWrite, writeAttempts } from '../../write-plan.mjs';
import { ACCOUNT_HELP, checkAccountOption, mismatch } from './common.mjs';
import { reportedTotal } from '../../paging.mjs';
import { qianchuanWriteContext, requireQianchuanToolsSdk } from '../../qianchuan-account.mjs';
import { planWriteParts, buildPlanWrite } from './plan-common.mjs';
import { readSpec, id as inputId, fingerprint, object } from './tools-spec.mjs';
import { RULE_BASE, audiencePaths, toolsList, toolState, rowName, rowId, ruleMatches, ruleComparison, audienceMatches, audienceComparison, ruleDefinition, answerId, get } from './tools-state.mjs';
import { AUDIENCE_PLATFORM_CODES } from './tools2-audience-refusals.mjs';
import { audienceFieldEvidence, audienceWriteEvidence } from './tools2-audience-form.mjs';
import { applyReport } from './tools2-rule-results.mjs';
import { audienceSpecFromStored, ruleSpecFromDetail } from './tools2-as-spec.mjs';

import { common, apiOptions, apiHelp, apiOf, toolEvidence } from './tools-options.mjs';
import { ruleAvailability } from './rule-availability.mjs';

const RESTORE_NOTE = 'what the object was before this update: "before" holds its stored definition and restoreSpec the --spec that would save it unchanged (spec null: see its problems); '
    + 'the "currentValue" of an item is only a fingerprint. Running this command again with that spec is an ordinary update, not a rollback: the platform may have synchronised the new definition to '
    + 'linked plans or run rules in between, and the engine\'s restore list stays empty on purpose.';
/** The stored object as the spec that saves it unchanged; informational, so anything that goes wrong is reported in `problems`, never thrown into the write's result. */
async function restoreSpecOf(kind, state) {
    try { return kind === 'rule' ? ruleSpecFromDetail(state) : await audienceSpecFromStored(state); } catch (err) {
        return { spec: null, problems: [`the stored object could not be turned into a spec: ${String(err?.message ?? err).slice(0, 200)}`] };
    }
}

/** The help of a delete command: what it does, that it cannot be undone and how to keep a copy first — none of the create or update text. */
function deleteHelp(kind, command) {
    const rule = kind === 'rule';
    return `dy qianchuan ${command} — delete one ${kind} (WRITE: preview unless --execute)

  --id <id>            exact ${rule ? 'rule' : 'package'} ID
  --from <sha256>      optional fingerprint from detail/preview; reject if the approved definition or bindings changed
${apiHelp(kind)}${ACCOUNT_HELP}${WRITE_HELP}${TRANSPORT_HELP}  --no-open            do not open a background tab
  --out <file>         save the full result

${rule ? `Platform function: 规则列表 › 删除 (POST automaticRules/deleteRule { ruleId }). Deleting a rule stops its objects from applying it.
IRREVERSIBLE: the page has no undelete and this tool cannot recreate the rule identically (restorable false). Keep its definition first — auto-rule-detail --as-spec prints the spec that saves it
unchanged — and create it again with auto-rule-create as a NEW rule (a new id). Deleting is not gated by the create availability: the page's code gates only the 新建 button and the goal choice
(see auto-rule-availability). The preview reads the rule, its complete bindings and the rule list and writes nothing.
Source B: native frontend code (the rule list's delete confirmation: deleteRule { ruleId }); real rule writes remain unverified.`
    : `Platform function: 定向包管理 › 删除 (POST audience/del { pkgId }). The page's words: 删除后会自动解除和已关联计划的关联关系，但不影响计划中已有的定向设置 — the linked plans are
detached and keep their own targeting as it is; the preview lists them.
IRREVERSIBLE: the page has no undelete and this tool cannot recreate the package identically (restorable false). Keep its definition first — audience-package-detail --as-spec prints the spec
that saves it unchanged — and create it again with audience-package-create as a NEW package (a new id); the plans it was linked to are not linked again by that (audience-package-bind).
The preview reads the package, its complete links and the package list and writes nothing; --from pins the fingerprint (definition and links) it printed.
Source A+B: native code, and the request was sent and the package's absence read back on real standalone upgraded packages (2026-09-30); linked-plan propagation and the legacy API remain unverified.
Again on 2026-10-01, in the second acceptance batch: a basic package that batch had made was deleted, VERIFIED_SUCCESS (POST /ad/ecom/marketing/api/v1/audience/del with the body keys pkgId and aavid). The write needs a native Tools page
(定向包管理 or 自动规则) loaded in the tab the page transport uses (the first ready 千川 tab of the debugged Chrome): while that tab was the 千川 home the same delete was refused locally, STATE_CONFLICT with 0 writes, and it went through once a
tool-opened background tab on that page had become the first 千川 tab (the cause of the first refusal was not recorded; the tab order follows recent activity, so check it right before such a write). Real execution is agreed
beforehand, per batch (objects, changes, read-back, way back): there is no standing authorization.`}
Before any write, re-read the object definition/bindings. One POST only; independent list/detail/binding reads decide the outcome (for a delete: the object's absence from the complete list).
No automatic retry, rollback or cleanup. HTTP writes are unsupported. A missing or unknown response shape is not silently accepted.
Legacy Tools endpoints require a loaded native Tools tab; the home app has no CSRF configuration for them.
`;
}

/**
 * @param {object} [hooks]  for a command that is a variant of a definition write (audience-package-copy): `options` (added), `help` (replaces the
 *   generated text), `check(opts)` (usage checks, before any transport) and `resolveSpec({ opts, t, account, api, list })` -> { spec, info } (the spec is
 *   built after the transport exists, from reads; it must be validated by the caller with the same typed spec the file form uses).
 */
export function writeTool(kind, operation, command, hooks = {}) {
    const definition = ['create', 'update'].includes(operation), creating = operation === 'create', deleting = operation === 'delete';
    return {
        options: { ...common, ...apiOptions(kind), ...WRITE_OPTIONS,
            ...(!creating ? { id: { type: 'string' }, from: { type: 'string' } } : {}),
            ...(definition && !hooks.resolveSpec ? { spec: { type: 'string' } } : {}), ...(operation === 'switch' ? { to: { type: 'string' } } : {}), ...(hooks.options ?? {}) },
        help: hooks.help ?? (deleting ? deleteHelp(kind, command) : `dy qianchuan ${command} — ${operation} one ${kind} (WRITE: preview unless --execute)

${!creating ? '  --id <id>            exact rule/package ID\n  --from <sha256>      optional fingerprint from detail/preview; reject if the approved definition or bindings changed\n' : ''}${definition ? '  --spec <file>        typed JSON definition; see docs/QIANCHUAN-TOOLS.md and docs/examples/qianchuan-*-spec.json\n' : ''}${operation === 'switch' ? '  --to <on|off>        native rule status 1 / 2\n' : ''}${apiHelp(kind)}${ACCOUNT_HELP}${WRITE_HELP}${TRANSPORT_HELP}  --no-open            do not open a background tab
  --out <file>         save the full result

${kind === 'audience' ? `Source A+B: native code and real standalone upgraded-package CRUD/read-back (2026-09-30); legacy and linked-plan propagation remain unverified.
audience-package-create and audience-package-delete were run again on 2026-10-01, in the second acceptance batch: one basic package from a --spec file made of the verified values below, VERIFIED_SUCCESS, deleted afterwards (the request
as sent was not archived, so it extends nothing below); audience-package-copy was refused by the platform on its one real run (see its help). Real execution is agreed beforehand, per batch (objects, changes, read-back, way back): there is no standing authorization.
Only these values of these keys were written and read back on the real platform: audienceType 0, district all (with qcLimitedRegion 1), gender 1 or 2, age codes 3 and 4, autoExtendEnabled 0.
Every other key of a spec, and these keys with another value (regions with locationType and city lists, reversed regions, qcLimitedRegion 2, smart extension, other age codes, manual
behaviour/interest, author fans, system crowd flags, ecomGuestType, custom crowds), is built from the page's converter (grade B) and was never answered: the result's fieldEvidence says which
keys of THIS spec are which, its evidence drops to grade B with liveWriteVerified false as soon as one key or value is not among the verified ones (a copy always has it so), and readBack
lists every difference and every representation the comparison treated as the same. Author-fan behaviours and awemeFanTimeScope are not cross-checked (the page's picker is not among the
saved scripts): a pair whose codes belong to another window is accepted and named in fieldEvidence.warnings. A description, like a name, may not hold an emoji (the page refuses it).
Names and descriptions are counted the page's way (a CJK character 1, any other 0.5, rounded up). Link plans with audience-package-bind / -unbind; copy with audience-package-copy.
Creating or copying is refused, in the preview and again before the send, when the account already holds as many packages as its upperLimit (the page disables 新建定向包 and 复制 then; an upperLimit the answer does not give as a whole number blocks nothing and the result says so).` : `Source B: native frontend form code; real rule writes remain unverified, and on an account whose native page forbids creating rules (see auto-rule-availability) creation is offline-only. Creation checks the native standard-rollout availability and the
account's rule ceiling (allowMaxCount; the page disables 新建 at that number) before the preview and again before sending. The page's per-goal greying (auto-rule-availability: perGoal,
restrictedGoals) is reported but not enforced: creation is refused only when the page's whole 新建 button would be disabled (canCreate false); this command does not read the goal of the chosen plans
or plan groups, so a rule for plans of a restricted goal is previewed and sent, and the platform answers per object (applyReport).
The spec is checked with the page's own form rules (async_RuleDetail): the metrics and the actions each object type offers (an account rule has no pause and no switch-on; the total budget is a plan action), the budget numbers (set-to 1000 / 300..10000000, percent, at least 100 yuan,
limits 1000 / 300..9999999.99, 1..20 changes a day), the conversion target (required on 转化数 / 转化率 / 转化成本 of plan rules) and the four ROI deep-bid triples, one condition per metric, at most 100 plans or plan groups, and the notice fields the page hides (NoticeType on a notification-only rule,
NoticeFrequencyRule on account rules or without a channel). The platform's own per-object rules (which budget action a plan accepts by its budget mode, which metrics a role may use) are answered per object: applyReport lists which object failed, with the platform's words.
auto-rule-detail decodes a stored rule the page's way; the result's readBack lists every difference the independent read-back found (an update's preview lists what would change).`}
Creation can activate a rule immediately. This command does not invent an initial paused flag.
Update replaces the supplied definition (including conditions/targeting and bindings), not a partial patch.
${kind === 'audience' ? `Package edits propagate to linked plans (the page: 本次更新的内容将自动同步至已关联计划中); deletion detaches them and leaves their own targeting as it is (the page: 删除后会自动解除和已关联计划的关联关系，但不影响计划中已有的定向设置). Linked plans are shown in the preview;
their individual targeting fields are not independently verified. Read the impact and verification limits.`
        : `A rule's object type cannot be changed by an update (the page disables that choice when it edits): create a new rule for another type. The page's own confirmation of an update says the executions the applied objects already made in the period still count
(remaining executions = executions set for the period - executions already made). The platform pauses a rule that had no object to run on for 30 days after its creation (the page's banner). Deleting a rule stops its objects from applying it.`}
Before any write, re-read the object definition/bindings (or the complete name set for creation).
One POST only; independent list/detail/binding reads decide the outcome. No automatic retry, rollback or cleanup.
HTTP writes are unsupported. A missing or unknown response shape is not silently accepted.
Legacy Tools endpoints require a loaded native Tools tab; the home app has no CSRF configuration for them.
`),
        async run(opts, ctx) {
            checkAccountOption(opts);
            const api = apiOf(opts, kind), id = creating ? 'new-object' : inputId(opts.id);
            hooks.check?.(opts);
            let spec = definition && !hooks.resolveSpec ? readSpec(opts.spec, kind) : null;
            if (opts.from !== undefined && !/^[a-f0-9]{64}$/.test(opts.from)) throw usageError('--from must be the SHA-256 fingerprint printed by detail/preview');
            if (operation === 'switch' && !['on', 'off'].includes(opts.to)) throw usageError('--to must be on or off');
            const t = await makeWriteTransport(SITES.qianchuan, opts, ctx);
            try {
                identityAdvice(opts, ctx, t);
                const account = await qianchuanWriteContext(t, opts);
                const initialList = await toolsList(t, account, kind, api);
                const resolved = hooks.resolveSpec ? await hooks.resolveSpec({ opts, t, account, api, list: initialList }) : null;
                if (resolved) spec = resolved.spec;
                const name = spec?.[kind === 'rule' ? 'Name' : 'name'];
                const availability = kind === 'rule' && creating ? await ruleAvailability(t, account) : null;
                const before = creating ? null : await toolState(t, account, kind, id, api, initialList);
                const matcher = kind === 'rule' ? ruleMatches : audienceMatches;
                const matches = (state) => deleting ? state === null
                    : operation === 'switch' ? state?.status === (opts.to === 'on' ? 1 : 2)
                        : matcher(state, spec);
                const initialIds = new Set(initialList.map((x) => rowId(kind, x)));
                const duplicate = () => initialList.some((x) => rowName(kind, x) === name && rowId(kind, x) !== id);
                // The page's own rule (RuleManage createBtnDisabled): 新建 is disabled when the account's rule count has reached the allowed number.
                const countersOf = (rows) => (kind === 'rule' && creating && rows.counters ? rows.counters : null);
                const limitReason = (counters) => (counters && Number(counters.advRuleCount) >= Number(counters.allowMaxCount)
                    ? `the account already has ${counters.advRuleCount} of the ${counters.allowMaxCount} automatic rules it may have (the page disables 新建 at that point)` : null);
                // The page's own rule (PkgManage getPkgList): 新建定向包 and 复制 are disabled when the account's package count has reached its upperLimit (Number(totalNum) >= Number(upperLimit)).
                // An upperLimit the answer does not give as a whole number is not evidence of a limit: nothing is blocked on it, and the result says it was not known.
                const packageLimitOf = (rows) => {
                    if (!(kind === 'audience' && creating)) return null;
                    const upperLimit = reportedTotal(rows.upperLimit);
                    return { upperLimit, count: rows.length, known: upperLimit !== null, reached: upperLimit !== null && rows.length >= upperLimit };
                };
                const packageLimitReason = (limit) => (limit?.reached
                    ? `the account already has ${limit.count} of the ${limit.upperLimit} audience packages it may have (the page disables 新建定向包 and 复制 at that point)` : null);
                const blocked = availability?.canCreate === false ? availability.reason
                    : limitReason(countersOf(initialList)) ? limitReason(countersOf(initialList))
                    : packageLimitReason(packageLimitOf(initialList)) ? packageLimitReason(packageLimitOf(initialList))
                    : creating && duplicate() ? 'a same-name object already exists; creation is not idempotently retried'
                    : !creating && !before ? 'object absent from the complete list'
                        : kind === 'rule' && !creating && ![1, 2].includes(before?.status) && !deleting ? 'rule is deleted, suspended or has an unknown state; cannot safely change it'
                            // The page disables the object-type choice when a rule is edited (async_RuleDetail @148026, `disabled:e.isTemplateType||e.isEditType`): a rule keeps its type.
                            : kind === 'rule' && operation === 'update' && spec.ObjectType !== before.detail.objectType
                                ? `the page does not let a rule's object type be changed when editing it (stored ${before.detail.objectType}, the spec says ${spec.ObjectType}); create a new rule instead` : null;
                const current = before?.fingerprint ?? null;
                const desired = deleting ? 'deleted' : operation === 'switch' ? opts.to : fingerprint(spec);
                const plan = { id, current, desired, blocked: blocked ?? false, noChange: !blocked && !creating && matches(before),
                    approvedCurrent: opts.from, conflictCheck: async () => (await toolState(t, account, kind, id, api))?.fingerprint,
                    matches: (v) => deleting ? v === null || v === undefined || v === desired : v === desired,
                    previewDetail: kind === 'audience' && before?.linkedIds.length ? `affects ${before.linkedIds.length} linked plans; per-plan targeting read-back is unavailable` : '',
                };
                // Switch changes only status. Definition and complete binding membership must remain unchanged.
                if (operation === 'switch' && before) plan.watched = { definition: fingerprint(ruleDefinition(before)) };
                if (operation === 'update' && before) plan.watched = kind === 'rule' ? { status: before.status }
                    : { bindings: fingerprint(before.linkedIds) };
                let path, body;
                if (kind === 'rule') {
                    path = RULE_BASE + ({ create: 'createRule', update: 'updateRuleInfo', switch: 'updateRuleStatus', delete: 'deleteRule' })[operation];
                    body = creating ? spec : operation === 'update' ? { RuleId: id, ...spec }
                        : operation === 'switch' ? { ruleId: id, status: opts.to === 'on' ? 1 : 2 } : { ruleId: id };
                } else {
                    path = audiencePaths(api)[operation];
                    body = creating ? { ...spec, marGoal: 0, campaignType: 1 } : deleting ? { pkgId: id } : { ...spec, pkgId: id };
                }
                // Tools uses module 3449's ZP wrapper, which appends aavid to POST
                // data before the interceptors sign it. This differs from the plan
                // table app. Confirmed by the native package-delete capture.
                const request = () => planWriteParts(account, path, { ...body, aavid: account.aavid });
                let after = null, createdId = null, reportedCreatedId = null, applyResults = null, comparison = null, report = null;
                const run = await runWritePlan({
                    execute: opts.execute, plans: [plan], idKind: kind === 'rule' ? 'ruleId' : 'pkgId', endpointName: path,
                    maxTargets: 1, restorable: false, attempts: () => writeAttempts(t), describeRequest: request,
                    preSendCheck: async () => {
                        await requireQianchuanToolsSdk(t, path);
                        if (kind === 'rule' && creating) {
                            const fresh = await ruleAvailability(t, account);
                            if (!fresh.canCreate) return { reason: fresh.reason };
                        }
                        if (creating) {
                            const fresh = await toolsList(t, account, kind, api);
                            if (limitReason(countersOf(fresh))) return { reason: limitReason(countersOf(fresh)) };
                            if (packageLimitReason(packageLimitOf(fresh))) return { reason: packageLimitReason(packageLimitOf(fresh)) };
                            if (fresh.some((x) => rowName(kind, x) === name)) return { reason: 'same-name object appeared before creation' };
                        } else {
                            const fresh = await toolState(t, account, kind, id, api);
                            if (!fresh || fresh.fingerprint !== current) return { reason: 'definition/status/bindings changed after the preview snapshot' };
                        }
                        if (kind === 'rule' && definition && (creating || name !== before.detail.ruleName)) {
                            const check = await get(t, account, `${RULE_BASE}isRuleNameExist`, { Name: name });
                            if (typeof check?.data?.isExisted !== 'boolean') throw mismatch('isRuleNameExist', 'missing boolean isExisted');
                            if (check.data.isExisted) return { reason: 'platform reports an existing rule name' };
                        }
                        return null;
                    },
                    send: () => sendWrite(t, SITES.qianchuan, buildPlanWrite(request())),
                    parse: (data, parseOpts) => {
                        const parsed = parseWriteResponse(data, parseOpts);
                        if (kind === 'audience' && creating) {
                            try { reportedCreatedId = answerId(data?.audiencePackageId, 'createAudiencePackage.audiencePackageId'); }
                            catch { return { ...parsed, trustworthy: false, anomalies: [...parsed.anomalies, 'missing or malformed audiencePackageId in creation response'] }; }
                        }
                        if (kind !== 'rule' || !definition) return parsed;
                        applyResults = data?.objectApplyResult ?? null;
                        // The page's own reading of the per-object result (applyReport): a failure names its object and the platform's words; anything unusable is an anomaly too.
                        report = applyReport(applyResults, spec.ObjectType === 1 ? null : spec.ObjectIds.length);
                        if (report.problem !== null) return { ...parsed, trustworthy: false, anomalies: [...parsed.anomalies, report.problem] };
                        return parsed;
                    },
                    verify: async () => {
                        const list = await toolsList(t, account, kind, api);
                        if (creating) {
                            const candidates = list.filter((x) => rowName(kind, x) === name && !initialIds.has(rowId(kind, x)));
                            if (candidates.length !== 1) throw mismatch('create read-back', 'expected exactly one new same-name object; do not retry creation');
                            if (reportedCreatedId && rowId(kind, candidates[0]) !== reportedCreatedId) throw mismatch('create read-back', 'returned creation ID does not match the new same-name object');
                            createdId = rowId(kind, candidates[0]);
                        }
                        after = await toolState(t, account, kind, createdId ?? id, api, list);
                        if (definition) comparison = kind === 'audience' ? audienceComparison(after, spec) : ruleComparison(after, spec);
                        const observed = { value: matches(after) ? desired : after?.fingerprint ?? null,
                            definition: after && kind === 'rule' ? fingerprint(ruleDefinition(after)) : null,
                            status: after?.status, bindings: after ? fingerprint(after.linkedIds) : null };
                        // Preserve absence semantics of the shared write engine for deletion only.
                        return new Map([[id, deleting && after === null ? null : observed]]);
                    },
                    readValue: (observed) => observed?.value,
                    watchFields: operation === 'switch' ? ['definition'] : operation === 'update' ? [kind === 'rule' ? 'status' : 'bindings'] : [],
                });
                return finishWrite({ site: SITES.qianchuan, command, execute: opts.execute, run, ctx, extra: {
                    // The evidence of an audience definition write follows its spec (audienceWriteEvidence): the spec of the live runs keeps the live evidence, anything no real write carried is grade B.
                    evidence: kind === 'audience' && definition ? audienceWriteEvidence(toolEvidence(kind, api), spec.audience, { copy: Boolean(hooks.resolveSpec) }) : toolEvidence(kind, api),
                    availability, requested: spec ?? body, before, after, createdId, reportedCreatedId, objectApplyResult: applyResults, ...(report ? { applyReport: report } : {}),
                    ...(resolved?.info ? { copy: resolved.info } : {}),
                    ...(countersOf(initialList) ? { ruleLimit: countersOf(initialList) } : {}),
                    ...(packageLimitOf(initialList) ? { packageLimit: packageLimitOf(initialList) } : {}),
                    // What the read-back compared and which representations it treated as the same (each with its evidence grade); a preview of an update
                    // shows what differs between the stored package and the spec.
                    ...(kind === 'audience' && definition ? { fieldEvidence: audienceFieldEvidence(spec.audience), readBack: comparison === null ? null : { equal: comparison.equal, differences: comparison.differences, normalizations: comparison.normalizations },
                        ...(operation === 'update' && before ? { changes: audienceComparison(before, spec).differences } : {}), platformCodes: AUDIENCE_PLATFORM_CODES } : {}),
                    // The same for a rule: what the stored rule differs in (an update's preview shows what would change), and after a write what the read-back found different.
                    ...(kind === 'rule' && definition ? { readBack: comparison === null ? null : { equal: comparison.equal, differences: comparison.differences, normalizations: comparison.normalizations },
                        ...(operation === 'update' && before ? { changes: ruleComparison(before, spec).differences } : {}) } : {}),
                    // What there is to go back to after an update: the object as it was, as the spec that would save it unchanged. The shared engine's `restore` stays empty and its note points at
                    // `currentValue`, which is only a fingerprint; `before` holds the stored object.
                    ...(operation === 'update' && before ? { restoreSpec: await restoreSpecOf(kind, before), restoreNote: RESTORE_NOTE } : {}),
                    impact: kind === 'audience' ? { linkedPlanIds: before?.linkedIds ?? [], perPlanTargetingVerified: false,
                        effect: creating ? 'create a standalone package; no plan binding is submitted' : deleting ? 'delete package and detach its linked plans' : 'update package definition; native page propagates edits to linked plans' }
                        : { executionMayStartImmediately: creating || (operation === 'switch' && opts.to === 'on') },
                    cleanup: createdId ? `dy qianchuan ${kind === 'rule' ? 'auto-rule' : 'audience-package'}-delete --id ${createdId}${kind === 'audience' ? ` --api ${api}` : ''}` : null,
                } });
            } finally { t.close(); }
        },
    };
}
