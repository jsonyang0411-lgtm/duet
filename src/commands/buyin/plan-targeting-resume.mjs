// `buyin plan-targeting-resume`: take back the stop of 定向计划 that are waiting to stop — 恢复投放 (WRITE: a preview unless --execute). Function BY-03.09 (the CancelStop
// half of the v2 control).
//
// The page function: the 定向计划 page (/dashboard/activity/orientation-plan), the row action 恢复投放 (shown, with the time left, only for a plan that is still
// delivering but waiting to stop); the platform function is ctrlOrienPlan with action CancelStop (POST /api/orien/v2/ctrlOrienPlan). What changes on the platform: the
// scheduled stop is cancelled and the plan goes on delivering. It cannot bring back a plan that has already stopped: for a stopped plan the page offers only 删除 and 复制计划.
//
// The request, the answer, the read-back and the page's rules for which plan may be resumed: see plan-targeting-common.mjs (evidence grade B, from the page's own code).
//
// Availability, by level: preview — verified OFFLINE through main() with this module injected (registering it in src/cli.mjs, a shared file, is the main agent's job: see the handoff); execution path — implemented and verified OFFLINE against a fake platform that answers only shapes the page's code shows; real execution NOT
// authorized; never executed on a real object; the plan list's rows have never been seen on a non-empty answer (the fields read are the ones the page reads).

import { AGREEMENT_HELP, AGREEMENT_OPTIONS, OUTCOME_HELP, TRANSPORT_NOTE, TRANSPORT_OPTIONS, WRITE_HELP, WRITE_OPTIONS, WRITE_TRANSPORT_HELP, readTargets, withBlocks } from './coop-common.mjs';
import {
    ACTION, COMMON_OPTIONS, LIST_HELP, MAX_TARGETS, STATE_WORDS, approvedFor, commonBlocks, ctrlRequest, describePlan, fromWord, maxPagesOption, runTargeting, stateWord,
} from './plan-targeting-common.mjs';

export const options = { ...COMMON_OPTIONS, ...AGREEMENT_OPTIONS, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy buyin plan-targeting-resume — cancel the scheduled stop of 定向计划, 恢复投放 (WRITE: a preview unless --execute)

  --id <plan ids>      plan ids (plan_id, as "buyin targeting-plans" lists them), at most ${MAX_TARGETS}
  --from <state>       the state you approved for every plan given with --id: ${STATE_WORDS.join(' | ')} (the words a preview prints); a plan that no longer reads it is not resumed
${AGREEMENT_HELP}${LIST_HELP}
${WRITE_HELP}${WRITE_TRANSPORT_HELP}  --no-open            do not open a background tab when no 百应 tab is open
  --out <file>         write the JSON result to a file

Page function: the row's 恢复投放 of the 定向计划 page; platform function ctrlOrienPlan, action CancelStop. What it changes: a plan that is still delivering but waiting to
stop (it reads "stopping": plan_status 1 with a stop countdown) goes on delivering. A plan that is already "stopped" cannot be resumed: it is blocked (the page offers only
删除 and 复制计划 for it). A plan already "delivering" needs no change. The page's rules are mirrored as blocks (migrate_status must be 2). The result's restore is an
agreement for plan-targeting-stop. One request carries all the plans given.
Not verified: the real answer (the page reads data.failed_plan_id, a list of plan ids, and nothing else) and the plan list's rows.
${TRANSPORT_NOTE}
${OUTCOME_HELP}`;

export async function run(opts, ctx) {
    // --- usage checks: everything is decided before any transport exists ---
    const targets = readTargets(opts, { max: MAX_TARGETS, words: ['delivering'], fromOf: fromWord });
    const maxPages = maxPagesOption(opts);
    return runTargeting({
        command: 'plan-targeting-resume', endpointName: 'orien/v2/ctrlOrienPlan (CancelStop)', targets, maxPages, restorable: true,
        evaluate(state, target) {
            const word = stateWord(state);
            const blocked = commonBlocks(state);
            if (word === 'stopped') blocked.push('a stopped plan cannot be resumed: the page offers only 删除 and 复制计划 for it (恢复投放 is shown only for a plan that is waiting to stop)');
            else if (!STATE_WORDS.includes(word)) blocked.push(`plan_status is ${state.planStatus}, a value this command does not know`);
            return {
                current: word, desired: 'delivering', noChange: blocked.length === 0 && word === 'delivering', blocked,
                previewDetail: withBlocks(describePlan(state), blocked), approvedCurrent: approvedFor(target.from, word),
                watched: { cosRatio: state.cosRatio, applyType: state.applyType, restrictedType: state.restrictedType, authorLevel: state.authorLevel, auditType: state.auditType, endTime: state.endTime, closeLeftTime: state.closeLeftTime, planSubStatus: state.planSubStatus },
            };
        },
        request: (accepted) => ctrlRequest(ACTION.CancelStop, accepted.map((x) => x.plan.id)),
        readValue: (state) => stateWord(state),
        watchFields: ['cosRatio', 'applyType', 'restrictedType', 'authorLevel', 'auditType'],
        expectFields: ['endTime', 'closeLeftTime', 'planSubStatus'],
    }, opts, ctx);
}
