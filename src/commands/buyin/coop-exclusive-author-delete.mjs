// `buyin coop-exclusive-author-delete`: DELETE a creator from the exclusive plans — 删除 (WRITE: a preview unless --execute). Function BY-03.04. IRREVERSIBLE here.
//
// The page function: the 专属计划 page (/dashboard/activity/exclusive-plan), the creator list's row action 删除 (「确认删除该达人？」), offered only for a creator that is 不可推广; the platform
// function is delExclusivePlanAuthor (POST /api/exclusive/delExclusivePlanAuthor, a form: user_id, app_id). What changes on the platform: the creator is REMOVED from the shop's exclusive-plan
// creators (it no longer counts against the plan's creator limit — the page: 「专属计划绑定达人数上限为5000，如绑定流程受阻，可删除部分达人」). No restore is promised: binding the creator again is the add
// flow (by uid, or by a phone number and an SMS code), which this tool does not do (restorable: false). Setting a creator 不可推广 is not deleting it: that is
// `coop-exclusive-author-status`, which keeps the creator bound and can be undone.
// The request, the answer, the read-back and the page's rules: see coop-exclusive-common.mjs (evidence grade B, from the page's own code). One creator a run: the endpoint takes one user_id.
//
// The read-back proves the delete only by reading the creator list to its total without the creator; a list that could not be read that far proves nothing, and the creator is then
// ACCEPTED_UNVERIFIED, never a success.
//
// Availability, by level: preview — verified OFFLINE through main() with this module injected (registering it in src/cli.mjs, a shared file, is the main agent's job: see the handoff); execution path — implemented and verified OFFLINE against a fake platform that answers only shapes the page's code shows; real execution NOT authorized; never
// executed on a real object; the creator list has never been captured (its rows are the ones the page's columns read).

import { usageError } from '../../errors.mjs';
import { AGREEMENT_HELP, AGREEMENT_OPTIONS, OUTCOME_HELP, TRANSPORT_NOTE, TRANSPORT_OPTIONS, WRITE_HELP, WRITE_OPTIONS, WRITE_TRANSPORT_HELP, readTargets, withBlocks } from './coop-common.mjs';
import { APP_HELP, APP_OPTIONS, AUTHOR_STATUS, WORDS, appIdOption, delRequest, maxPagesOption, runAuthorWrite } from './coop-exclusive-common.mjs';

export const options = { id: { type: 'string' }, from: { type: 'string' }, ...APP_OPTIONS, ...AGREEMENT_OPTIONS, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

const STATES = Object.values(WORDS);

export const help = `dy buyin coop-exclusive-author-delete — DELETE a creator from the exclusive plans, 删除 — CANNOT BE UNDONE here (WRITE: a preview unless --execute)

  --id <uid>           the creator's uid (user_id, as the 专属计划 creator list shows it): ONE creator a run — the endpoint takes one
  --from <state>       the state you approved: ${STATES.join(' | ')} (the words a preview prints); a creator that no longer reads it is not deleted
${AGREEMENT_HELP}${APP_HELP}
${WRITE_HELP}${WRITE_TRANSPORT_HELP}  --no-open            do not open a background tab when no 百应 tab is open
  --out <file>         write the JSON result to a file

Page function: the row action 删除 of the exclusive-plan creator list; platform function delExclusivePlanAuthor. What it changes: the creator is REMOVED from the shop's exclusive-plan
creators. It acts on a NAMED creator's cooperation with the shop: the creator loses its place in the exclusive plans — whether to do that to this creator is the operator's call. This tool cannot bring
it back (the result's restore is empty on purpose): binding a creator again is the platform's add flow (by uid, or a phone number and an SMS code), which this tool does not do. Setting a creator 不可推广 is not deleting it — use coop-exclusive-author-status to keep the creator bound. The page offers 删除 only for a creator that is 不可推广: a creator
that is 可推广 is blocked, as on the page. A creator that is not in the list is "not found" and nothing is sent for it. The read-back proves a delete only by reading the creator list to its total
without the creator; otherwise the creator is ACCEPTED_UNVERIFIED.
Not verified: the creator list's request and rows (never captured) and the real answer (the page reads nothing from it).
${TRANSPORT_NOTE}
${OUTCOME_HELP}`;

const stateOf = (raw, where) => {
    if (typeof raw !== 'string' || !STATES.includes(raw)) throw usageError(`${where}: must be one of ${STATES.join(', ')} (the state a preview printed)`);
    return raw;
};

export async function run(opts, ctx) {
    // --- usage checks: everything is decided before any transport exists ---
    const targets = readTargets(opts, { max: 1, words: ['deleted'], fromOf: (raw, id) => stateOf(raw, id === '--from' ? '--from' : `target ${id}: "from"`) });
    const appId = appIdOption(opts);
    const maxPages = maxPagesOption(opts);
    return runAuthorWrite({
        command: 'coop-exclusive-author-delete', endpointName: 'exclusive/delExclusivePlanAuthor', targets, appId, maxPages, restorable: false,
        evaluate(state) {
            const blocked = [];
            if (state.status !== AUTHOR_STATUS.NotPromotable) blocked.push(`the page offers 删除 only for a creator that is not-promotable (this one is ${state.word}); set it with coop-exclusive-author-status first`);
            return {
                current: state.word, desired: 'deleted', noChange: false, blocked,
                previewDetail: withBlocks(`creator ${state.userId} (channel ${state.appId}) is ${state.word}; deleting it cannot be undone here`, blocked),
            };
        },
        request: (accepted) => delRequest(accepted[0].state.userId, accepted[0].state.appId),
        readValue: (state) => state.word,
    }, opts, ctx);
}
