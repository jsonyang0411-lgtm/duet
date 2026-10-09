// `buyin plan-stepped-delete`: DELETE a stopped 阶梯计划 — 删除 (WRITE: a preview unless --execute). Function BY-03.12 (delete). IRREVERSIBLE.
//
// The page function: the 阶梯计划 page (/dashboard/activity/tiered-plan), a stopped plan's row action 删除 (the confirm says 「删除后将无法继续查看该佣金率下的合作达人信息，确认删除？」);
// the platform function is api_ladder_delLadderPlan (POST /api/ladder/delLadderPlan, body { plan_id }). What changes on the platform: the plan is REMOVED and, as the page says, the
// cooperating creators of that commission can no longer be viewed. This cannot be undone and no restore is promised (restorable: false); the plan would have to be created again, which
// is outside this command. The page has no other way to end a stepped plan: a plan that is still delivering has no 删除 (and no stop) there, so it is blocked here as it is on the page.
// The request, the answer and the page's rules: see plan-stepped-common.mjs (evidence grade B, from the page's own code). One plan a run: the endpoint takes one plan_id.
//
// The read-back proves the delete only by reading the WHOLE stepped-plan list without the plan (and with no product hiding plans behind "load more"); a list that could not be read completely
// proves nothing, and the plan is then ACCEPTED_UNVERIFIED, never a success.
//
// Availability, by level: preview — verified OFFLINE through main() with this module injected (registering it in src/cli.mjs, a shared file, is the main agent's job: see the handoff); execution path — implemented and verified OFFLINE against a fake platform that answers only shapes the page's code shows; real execution NOT authorized; never
// executed on a real object; the plan list's rows have never been seen on a non-empty answer.

import { AGREEMENT_HELP, AGREEMENT_OPTIONS, OUTCOME_HELP, TRANSPORT_NOTE, TRANSPORT_OPTIONS, WRITE_HELP, WRITE_OPTIONS, WRITE_TRANSPORT_HELP, readTargets, withBlocks } from './coop-common.mjs';
import { COMMON_OPTIONS, LIST_HELP, MAX_TARGETS, commonBlocks, delRequest, describePlan, maxPagesOption, runStepped, stateWord } from './plan-stepped-common.mjs';
import { usageError } from '../../errors.mjs';

export const options = { ...COMMON_OPTIONS, ...AGREEMENT_OPTIONS, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

const STATES = ['delivering', 'stopped'];

export const help = `dy buyin plan-stepped-delete — DELETE a stopped 阶梯计划, 删除 — CANNOT BE UNDONE (WRITE: a preview unless --execute)

  --id <plan id>       the plan id (plan_id, as "buyin stepped-plans" lists it): ONE plan a run — the endpoint takes one
  --from <state>       the state you approved: ${STATES.join(' | ')} (the words a preview prints); a plan that no longer reads it is not deleted
${AGREEMENT_HELP}${LIST_HELP}
${WRITE_HELP}${WRITE_TRANSPORT_HELP}  --no-open            do not open a background tab when no 百应 tab is open
  --out <file>         write the JSON result to a file

Page function: a stopped plan's 删除 on the 阶梯计划 page; platform function api_ladder_delLadderPlan. What it changes: the plan is REMOVED, and, as the page says, the cooperating creators of
that commission can no longer be viewed. This cannot be undone and no restore is promised (the result's restore is empty on purpose). Only a STOPPED plan can be deleted (the page offers
删除 for no other and has no stop for a stepped plan): a plan that is delivering is blocked. A plan migrated to the new version (migrate_status not 2) is blocked too.
The read-back proves a delete only by reading the whole plan list without the plan; otherwise the plan is ACCEPTED_UNVERIFIED.
Not verified: the real answer (the page reads only code 0) and the plan list's rows.
${TRANSPORT_NOTE}
${OUTCOME_HELP}`;

const fromState = (raw, where) => {
    if (typeof raw !== 'string' || !STATES.includes(raw)) throw usageError(`${where === '--from' ? '--from' : `target ${where}: "from"`} must be one of ${STATES.join(', ')} (the state a preview printed)`);
    return raw;
};

export async function run(opts, ctx) {
    // --- usage checks: everything is decided before any transport exists ---
    const targets = readTargets(opts, { max: MAX_TARGETS, words: ['deleted'], fromOf: fromState });
    const maxPages = maxPagesOption(opts);
    return runStepped({
        command: 'plan-stepped-delete', endpointName: 'ladder/delLadderPlan', targets, maxPages,
        evaluate(state) {
            const word = stateWord(state);
            const blocked = commonBlocks(state);
            if (word !== 'stopped') blocked.push(`the page offers 删除 only for a stopped plan (this one is ${word}); a stepped plan has no stop on the page`);
            return { current: word, desired: 'deleted', noChange: false, blocked, previewDetail: withBlocks(`${describePlan(state)}; deleting it cannot be undone`, blocked) };
        },
        request: (accepted) => delRequest(accepted[0].plan.id),
        readValue: (state) => stateWord(state),
    }, opts, ctx);
}
