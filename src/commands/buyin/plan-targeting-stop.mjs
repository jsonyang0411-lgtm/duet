// `buyin plan-targeting-stop`: stop 定向计划 (WRITE: a preview unless --execute). Function BY-03.09 (the Stop half of the v2 control).
//
// The page function: the 定向计划 page (/dashboard/activity/orientation-plan), a row's 停止 and the batch button 批量停止; the platform function is ctrlOrienPlan with
// action Stop (POST /api/orien/v2/ctrlOrienPlan). What changes on the platform: the plan is scheduled to stop at 00:00 of the NEXT day (until then it still reads
// plan_status 1, with plan_sub_status 1 and a countdown: this command calls that state "stopping"); the page states that the creators receive a notice that the plan
// stops, and that once it has taken effect the creators' sales of the product no longer follow the plan's commission. A stop is not a delete: the plan stays (as
// "stopped") and can be deleted afterwards (`plan-targeting-delete`); until the stop takes effect it can be taken back (`plan-targeting-resume`).
//
// The request, the answer, the read-back and the page's rules for which plan may be stopped: see plan-targeting-common.mjs (evidence grade B, from the page's own code).
//
// THE PAGE'S OWN CONFIRM for the BATCH stop speaks of more than the plans it sends: 「即将停止所选商品的所有定向计划」 (all the selected PRODUCTS' targeting plans; the single row's confirm says
// "the plan"). The request names plan ids only, so whether the platform stops the other plans of a named plan's product is not known. This command therefore reads those other plans (the
// ones --id does not name), prints them in the preview and watches them: one that moved is CHANGED_WITH_SIDE_EFFECT, never a clean success (plan-targeting-common.mjs has the citation).
//
// Availability, by level: preview — verified OFFLINE through main() with this module injected (registering it in src/cli.mjs, a shared file, is the main agent's job: see the handoff); execution path — implemented and verified OFFLINE against a fake platform that answers only shapes the page's code shows; real execution NOT
// authorized; never executed on a real object; the plan list's rows have never been seen on a non-empty answer (the fields read are the ones the page reads).

import { AGREEMENT_HELP, AGREEMENT_OPTIONS, OUTCOME_HELP, TRANSPORT_NOTE, TRANSPORT_OPTIONS, WRITE_HELP, WRITE_OPTIONS, WRITE_TRANSPORT_HELP, readTargets, withBlocks } from './coop-common.mjs';
import {
    ACTION, COMMON_OPTIONS, LIST_HELP, MAGPIE, MAX_TARGETS, PLAN_SOURCE, STATE_WORDS, STOP_PAGE_WORDS, approvedFor, commonBlocks, ctrlRequest, describePlan, fromWord, maxPagesOption,
    runTargeting, siblingSentence, stateWord,
} from './plan-targeting-common.mjs';

export const options = { ...COMMON_OPTIONS, ...AGREEMENT_OPTIONS, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy buyin plan-targeting-stop — stop 定向计划 at 00:00 of the next day (WRITE: a preview unless --execute)

  --id <plan ids>      plan ids (plan_id, as "buyin targeting-plans" lists them), at most ${MAX_TARGETS}
  --from <state>       the state you approved for every plan given with --id: ${STATE_WORDS.join(' | ')} (the words a preview prints); a plan that no longer reads it is not stopped
${AGREEMENT_HELP}${LIST_HELP}
${WRITE_HELP}${WRITE_TRANSPORT_HELP}  --no-open            do not open a background tab when no 百应 tab is open
  --out <file>         write the JSON result to a file

Page function: the row's 停止 / the batch 批量停止 of the 定向计划 page; platform function ctrlOrienPlan, action Stop. What it changes: the plan is scheduled to stop at
00:00 of the next day (it reads "stopping" until then, then "stopped"); the page says the creators of the plan are notified and that afterwards their sales no longer
follow the plan's commission. It is not a delete. Undo it with plan-targeting-resume while it reads "stopping" (the result's restore is an agreement for that); once
stopped, the plan can only be deleted. The page's own rules are mirrored as blocks: a plan a 鹊桥 activity made cannot be stopped here, and a plan migrated to the new
version (migrate_status not 2) is not operated. A plan already stopping or stopped needs no change. One request carries all the plans given.
Scope: the page's own confirm for the BATCH stop says 「${STOP_PAGE_WORDS}」 — it speaks of the selected PRODUCTS' plans — while the request names plan ids only, so it is not known whether the
platform stops the other plans of a named plan's product too. The product's other plans (those --id does not name) are read, listed in the preview and watched: one whose state or
end time moved is CHANGED_WITH_SIDE_EFFECT (name them with --id if they are meant too).
Not verified: the real answer (the page reads data.failed_plan_id, a list of plan ids, and nothing else), the plan list's rows, and that a plan reads "stopping" straight
after the write (the read-back accepts "stopping" or "stopped").
${TRANSPORT_NOTE}
${OUTCOME_HELP}`;

export async function run(opts, ctx) {
    // --- usage checks: everything is decided before any transport exists ---
    const targets = readTargets(opts, { max: MAX_TARGETS, words: ['stopped', 'stopping'], fromOf: fromWord });
    const maxPages = maxPagesOption(opts);
    return runTargeting({
        command: 'plan-targeting-stop', endpointName: 'orien/v2/ctrlOrienPlan (Stop)', targets, maxPages, restorable: true,
        evaluate(state, target) {
            const word = stateWord(state);
            const blocked = commonBlocks(state);
            if (state.planSource === PLAN_SOURCE.MagpieCreate) blocked.push(MAGPIE);
            if (!STATE_WORDS.includes(word)) blocked.push(`plan_status is ${state.planStatus}, a value this command does not know`);
            const already = word === 'stopping' || word === 'stopped';
            const note = word === 'delivering' ? '; the stop takes effect at 00:00 of the next day and the platform notifies the plan\'s creators' : '';
            const noChange = blocked.length === 0 && already;
            const reach = blocked.length === 0 && !noChange ? siblingSentence(state, STOP_PAGE_WORDS) : '';
            return {
                current: word, desired: 'stopped', matches: (v) => v === 'stopping' || v === 'stopped', noChange, blocked,
                previewDetail: withBlocks(`${describePlan(state)}${note}${reach ? `; ${reach}` : ''}`, blocked), approvedCurrent: approvedFor(target.from, word),
                watched: { cosRatio: state.cosRatio, applyType: state.applyType, restrictedType: state.restrictedType, authorLevel: state.authorLevel, auditType: state.auditType, endTime: state.endTime, closeLeftTime: state.closeLeftTime, planSubStatus: state.planSubStatus, siblings: state.siblings },
            };
        },
        request: (accepted) => ctrlRequest(ACTION.Stop, accepted.map((x) => x.plan.id)),
        readValue: (state) => stateWord(state),
        watchFields: ['cosRatio', 'applyType', 'restrictedType', 'authorLevel', 'auditType', 'siblings'],
        expectFields: ['endTime', 'closeLeftTime', 'planSubStatus'],
        siblings: true,
    }, opts, ctx);
}
