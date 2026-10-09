// `buyin plan-targeting-delete`: DELETE stopped 定向计划 — 删除 (WRITE: a preview unless --execute). Function BY-03.09 (the Del action of the v2 control). IRREVERSIBLE.
//
// The page function: the 定向计划 page (/dashboard/activity/orientation-plan), a stopped plan's row action 删除 and the batch button 批量删除; the platform function is
// ctrlOrienPlan with action Del (POST /api/orien/v2/ctrlOrienPlan). What changes on the platform: the plan is REMOVED. The page's own warning: 「删除后将无法继续查看该佣金率下的
// 合作达人信息」 — after it, the cooperating creators of that commission are no longer visible. Nothing here can bring a deleted plan back (restorable: false, no restore is
// promised): a plan would have to be created again, which names creators and is outside this command. A stop is not a delete: `plan-targeting-stop` keeps the plan.
//
// The page offers 删除 only for a stopped plan (plan_status 2); a plan that is delivering or waiting to stop is blocked here as it is on the page. The request, the answer, the
// read-back and the page's other rules: see plan-targeting-common.mjs (evidence grade B, from the page's own code). The read-back proves the delete only by reading the WHOLE
// plan list without the plan (and with no product hiding plans behind "load more"); a list that could not be read completely proves nothing and the plan is then
// ACCEPTED_UNVERIFIED, never a success.
//
// Availability, by level: preview — verified OFFLINE through main() with this module injected (registering it in src/cli.mjs, a shared file, is the main agent's job: see the handoff); execution path — implemented and verified OFFLINE against a fake platform that answers only shapes the page's code shows; real execution NOT
// authorized; never executed on a real object; the plan list's rows have never been seen on a non-empty answer.

import { AGREEMENT_HELP, AGREEMENT_OPTIONS, OUTCOME_HELP, TRANSPORT_NOTE, TRANSPORT_OPTIONS, WRITE_HELP, WRITE_OPTIONS, WRITE_TRANSPORT_HELP, readTargets, withBlocks } from './coop-common.mjs';
import {
    ACTION, COMMON_OPTIONS, LIST_HELP, MAX_TARGETS, STATE_WORDS, approvedFor, commonBlocks, ctrlRequest, describePlan, fromWord, maxPagesOption, runTargeting, stateWord,
} from './plan-targeting-common.mjs';

export const options = { ...COMMON_OPTIONS, ...AGREEMENT_OPTIONS, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy buyin plan-targeting-delete — DELETE stopped 定向计划, 删除 — CANNOT BE UNDONE (WRITE: a preview unless --execute)

  --id <plan ids>      plan ids (plan_id, as "buyin targeting-plans" lists them), at most ${MAX_TARGETS}
  --from <state>       the state you approved for every plan given with --id: ${STATE_WORDS.join(' | ')} (the words a preview prints); a plan that no longer reads it is not deleted
${AGREEMENT_HELP}${LIST_HELP}
${WRITE_HELP}${WRITE_TRANSPORT_HELP}  --no-open            do not open a background tab when no 百应 tab is open
  --out <file>         write the JSON result to a file

Page function: a stopped plan's 删除 / the batch 批量删除 of the 定向计划 page; platform function ctrlOrienPlan, action Del. What it changes: the plan is REMOVED, and, as the page
says, the cooperating creators of that commission can no longer be viewed. This cannot be undone and no restore is promised (the result's restore is empty on purpose); a
deleted plan can only be created again. Pausing is not deleting: use plan-targeting-stop to keep the plan. Only a STOPPED plan can be deleted (the page offers 删除 for no
other): a plan that is delivering or waiting to stop is blocked. The page's other rule is mirrored too (migrate_status must be 2). One request carries all the plans given.
The read-back proves a delete only by reading the whole plan list without the plan; otherwise the plan is ACCEPTED_UNVERIFIED.
Not verified: the real answer (the page reads data.failed_plan_id, a list of plan ids, and nothing else) and the plan list's rows.
${TRANSPORT_NOTE}
${OUTCOME_HELP}`;

export async function run(opts, ctx) {
    // --- usage checks: everything is decided before any transport exists ---
    const targets = readTargets(opts, { max: MAX_TARGETS, words: ['deleted'], fromOf: fromWord });
    const maxPages = maxPagesOption(opts);
    return runTargeting({
        command: 'plan-targeting-delete', endpointName: 'orien/v2/ctrlOrienPlan (Del)', targets, maxPages, restorable: false,
        evaluate(state, target) {
            const word = stateWord(state);
            const blocked = commonBlocks(state);
            if (word !== 'stopped') blocked.push(`the page offers 删除 only for a stopped plan (this one is ${word}); stop it first with plan-targeting-stop and delete it once it has stopped`);
            return {
                current: word, desired: 'deleted', noChange: false, blocked, previewDetail: withBlocks(`${describePlan(state)}; deleting it cannot be undone`, blocked),
                approvedCurrent: approvedFor(target.from, word),
            };
        },
        request: (accepted) => ctrlRequest(ACTION.Del, accepted.map((x) => x.plan.id)),
        readValue: (state) => stateWord(state),
    }, opts, ctx);
}
