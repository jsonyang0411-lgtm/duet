// `buyin plan-stepped-settings`: change the 推广设置 of a delivering 阶梯计划 — whether creators may apply publicly, and which creators (WRITE: a preview unless --execute).
// Function BY-03.11 (edit).
//
// The page function: the 阶梯计划 page (/dashboard/activity/tiered-plan), a delivering plan's row action 推广设置 (a modal with 申请方式 公开申请 / 不支持申请, and — for a public plan —
// 申请门槛 无限制 / 设置报名门槛 with the 达人等级 ≥LV3 … ≥LV6); the platform function is api_ladder_editPromotion (POST /api/ladder/editPromotion). What changes on the platform: the plan's
// apply_type, restricted_type and author_level (the 审核方式 control is disabled on the page, so audit_type keeps the plan's own value). Making a plan PUBLIC replaces the product's other public
// plan, if it has one — every product shows at most one public-application commission — and the page asks to confirm that; this command asks the same question (checkPromotion) and blocks
// until you add --replace-public. Nothing is deleted. The commission and the schedule are not touched (they are not part of this modal).
//
// The request (evidence grade B, the page's own code), built exactly as the modal builds it — see plan-stepped-common.mjs for the citations:
//   不支持申请 (apply_type 1):        { apply_type: 1, author_level: 2, restricted_type: 1, audit_type: 1, promotion_id, product_id, plan_id }
//   公开申请, 无限制:                 { apply_type: 2, restricted_type: 1, audit_type: <the plan's>, author_level: 2, promotion_id, product_id, plan_id }
//   公开申请, 设置报名门槛:           { apply_type: 2, restricted_type: 2, author_level: 4..7 (≥LV3..≥LV6), audit_type: <the plan's>, promotion_id, product_id, plan_id }
// The ids are the plan's own (from its list row). The read-back compares the fields the request sets (apply_type, restricted_type, author_level as far as they apply); the values the modal
// forces for the others (author_level 2 for an unrestricted plan, audit_type 1 for a plan that takes no applications) are reported when they move, never called a side effect.
//
// Availability, by level: preview — verified OFFLINE through main() with this module injected (registering it in src/cli.mjs, a shared file, is the main agent's job: see the handoff); execution path — implemented and verified OFFLINE against a fake platform that answers only shapes the page's code shows; real execution NOT authorized; never
// executed on a real object; the plan list's rows and the checkPromotion answer have never been seen on the wire.

import { usageError } from '../../errors.mjs';
import { OUTCOME_HELP, TRANSPORT_NOTE, TRANSPORT_OPTIONS, WRITE_HELP, WRITE_OPTIONS, WRITE_TRANSPORT_HELP, parseIdList, withBlocks } from './coop-common.mjs';
import {
    APPLY, AUDIT, AUTHOR_LEVEL, LIST_HELP, MAX_TARGETS, PLAN_FROM, RESTRICT, commonBlocks, describePlan, editRequest, maxPagesOption, runStepped, stateWord,
} from './plan-stepped-common.mjs';

export const options = { id: { type: 'string' }, 'max-pages': { type: 'string' }, apply: { type: 'string' }, restrict: { type: 'string' }, 'author-level': { type: 'string' }, 'replace-public': { type: 'boolean' }, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy buyin plan-stepped-settings — change the 推广设置 of a delivering 阶梯计划 (WRITE: a preview unless --execute)

  --id <plan id>       the plan id (plan_id, as "buyin stepped-plans" lists it): ONE plan a run — the endpoint takes one
  --apply public|none  申请方式: 公开申请 (creators may apply) or 不支持申请
  --restrict none|threshold   申请门槛 of a public plan: 无限制, or 设置报名门槛
  --author-level <n>   with a threshold: the 达人等级 the creators must have, 3 to 6 (≥LV3 … ≥LV6; the page sends codes 4 to 7)
  --replace-public     allow making this plan public although the product has another public plan: that one stops being public (the page asks the same)
${LIST_HELP}
${WRITE_HELP}${WRITE_TRANSPORT_HELP}  --no-open            do not open a background tab when no 百应 tab is open
  --out <file>         write the JSON result to a file

Page function: the 推广设置 modal of a delivering plan on the 阶梯计划 page; platform function api_ladder_editPromotion. What it changes: the plan's apply_type, restricted_type and
author_level; the 审核方式 (audit_type) keeps the plan's own value (the page's control is disabled), and the plan's commission and dates are not touched. Making a plan public replaces the product's
other public plan: the command asks the page's own question first and blocks until you give --replace-public. --restrict and --author-level only mean something for a public plan; a plan that is
not public (and stays so) is blocked when they are given. The page disables 公开申请 for an exclusive plan (plan_from 2) and offers 推广设置 for a delivering plan only: others are blocked. A plan
migrated to the new version (migrate_status not 2) is blocked. The previous settings are in "previous" of the result: this write cannot be written back with one value, so run it again with them.
Not verified: the real answer (the page reads only code 0), the plan list's rows and the checkPromotion answer.
${TRANSPORT_NOTE}
${OUTCOME_HELP}`;

const word = (opts, name, allowed) => {
    const v = opts[name];
    if (v === undefined) return undefined;
    if (!Object.hasOwn(allowed, v)) throw usageError(`--${name} must be ${Object.keys(allowed).join(' or ')} (got "${String(v).slice(0, 40)}")`);
    return allowed[v];
};

const KEYS = { applyType: 'apply_type', restrictedType: 'restricted_type', authorLevel: 'author_level' };
const textOf = (values, fields) => fields.map((f) => `${KEYS[f]}=${values[f] ?? 'absent'}`).join(' ');

export async function run(opts, ctx) {
    // --- usage checks: everything is decided before any transport exists ---
    const ids = parseIdList(opts.id ?? '', { name: 'id', max: MAX_TARGETS });
    const applyWanted = word(opts, 'apply', { public: APPLY.Can, none: APPLY.None });
    const restrictWanted = word(opts, 'restrict', { none: RESTRICT.None, threshold: RESTRICT.Has });
    let levelWanted;
    if (opts['author-level'] !== undefined) {
        const t = String(opts['author-level']).trim();
        if (!/^[3-6]$/.test(t)) throw usageError(`--author-level must be 3, 4, 5 or 6 (got "${String(opts['author-level']).slice(0, 40)}")`);
        levelWanted = Number(t) + 1; // ≥LV3 is code 4 … ≥LV6 is code 7
    }
    if (applyWanted === undefined && restrictWanted === undefined && levelWanted === undefined) throw usageError('give at least one setting: --apply, --restrict or --author-level');
    if (applyWanted === APPLY.None && (restrictWanted !== undefined || levelWanted !== undefined)) throw usageError('--restrict and --author-level apply to a public plan: use them with --apply public (or without --apply), not with --apply none');
    if (restrictWanted === RESTRICT.None && levelWanted !== undefined) throw usageError('--author-level is the level of a threshold: use it with --restrict threshold (or without --restrict), not with --restrict none');
    const maxPages = maxPagesOption(opts);
    const fieldsOf = new Map(); // plan id -> the fields its request sets (what the read-back compares)

    function settle(state) {
        const blocked = [];
        const applyFinal = applyWanted ?? state.applyType;
        let restrictedFinal = restrictWanted ?? state.restrictedType;
        let levelFinal = levelWanted ?? state.authorLevel;
        let fields = ['applyType'];
        let body = null;
        const ids3 = { promotion_id: state.promotionId, product_id: state.productId, plan_id: state.planId };
        if (state.promotionId === null || state.productId === null) blocked.push('the plan\'s row carries no promotion_id or product_id, which the page\'s request needs');
        if (applyWanted !== undefined && state.planFrom === PLAN_FROM.Exclusive && applyWanted !== state.applyType) blocked.push('the page disables 公开申请 for an exclusive plan (plan_from 2)');
        if (applyFinal === APPLY.None) {
            if (restrictWanted !== undefined || levelWanted !== undefined) blocked.push('the plan is not open to public application, so 申请门槛 do not apply; add --apply public');
            body = { apply_type: APPLY.None, author_level: AUTHOR_LEVEL.L1, restricted_type: RESTRICT.None, audit_type: AUDIT.None, ...ids3 };
        } else if (applyFinal === APPLY.Can) {
            if (state.auditType === null) blocked.push('the plan\'s row carries no audit_type, which the page sends unchanged (its control is disabled)');
            fields = ['applyType', 'restrictedType'];
            if (restrictedFinal === RESTRICT.None) {
                if (levelWanted !== undefined) blocked.push('the plan has no 申请门槛, so there is no 达人等级 to set; add --restrict threshold');
                body = { apply_type: APPLY.Can, restricted_type: RESTRICT.None, audit_type: state.auditType, author_level: AUTHOR_LEVEL.L1, ...ids3 };
            } else if (restrictedFinal === RESTRICT.Has) {
                fields = ['applyType', 'restrictedType', 'authorLevel'];
                if (!(levelFinal >= AUTHOR_LEVEL.L3 && levelFinal <= AUTHOR_LEVEL.L6)) { blocked.push(`the plan's 达人等级 code is ${levelFinal}, not one the page offers (4 to 7); give --author-level 3 to 6`); levelFinal = null; }
                body = { apply_type: APPLY.Can, restricted_type: RESTRICT.Has, author_level: levelFinal, audit_type: state.auditType, ...ids3 };
            } else {
                blocked.push(`the plan's restricted_type is ${restrictedFinal}, a code this command does not know; give --restrict`);
                restrictedFinal = null;
            }
        } else {
            blocked.push(`the plan's apply_type is ${applyFinal}, a code this command does not know; give --apply`);
        }
        return { blocked, body, fields, values: { applyType: applyFinal, restrictedType: restrictedFinal, authorLevel: levelFinal } };
    }

    return runStepped({
        command: 'plan-stepped-settings', endpointName: 'ladder/editPromotion', targets: ids.map((id) => ({ id, to: null, from: null, note: null })), maxPages,
        publicCheck: applyWanted === APPLY.Can,
        evaluate(state) {
            const w = stateWord(state);
            const s = settle(state);
            const blocked = [...commonBlocks(state), ...s.blocked];
            if (w !== 'delivering') blocked.push(`the page offers 推广设置 only for a delivering plan (this one is ${w})`);
            let extra = '';
            if (state.publicCheck?.pop) {
                extra = `; the product already has a public plan (${state.publicCheck.other}): making this one public replaces it`;
                if (!opts['replace-public']) blocked.push(`the product already has ${state.publicCheck.other} open to public application; making this plan public replaces it (the page asks to confirm): add --replace-public`);
            }
            fieldsOf.set(state.planId, s.fields);
            return {
                current: textOf(state, s.fields), desired: textOf(s.values, s.fields),
                noChange: blocked.length === 0 && s.fields.every((f) => state[f] === s.values[f]), blocked, previewDetail: withBlocks(`${describePlan(state)}${extra}`, blocked),
                // a list is kept as its text (a snapshot holds plain values only); the read-back compares String() of both sides
                watched: { planStatus: state.planStatus, cosRatio: state.cosRatio === null ? null : state.cosRatio.join(','), awardBar: state.awardBar === null ? null : state.awardBar.join(','), endTime: state.endTime,
                    restrictedType: state.restrictedType, authorLevel: state.authorLevel, auditType: state.auditType },
            };
        },
        request: (accepted) => editRequest(settle(accepted[0].state).body),
        readValue: (state) => textOf(state, fieldsOf.get(state.planId) ?? ['applyType']),
        watchFields: ['planStatus', 'cosRatio', 'awardBar', 'endTime'],
        expectFields: ['authorLevel', 'restrictedType', 'auditType'],
        extra: (first) => ({
            list: { note: first.notes[0], pages: first.read.pages, complete: first.read.complete, settled: first.read.settled },
            previous: Object.fromEntries([...first.states].filter(([, st]) => st).map(([id, st]) => [id, { apply_type: st.applyType, restricted_type: st.restrictedType, author_level: st.authorLevel, audit_type: st.auditType }])),
        }),
    }, opts, ctx);
}
