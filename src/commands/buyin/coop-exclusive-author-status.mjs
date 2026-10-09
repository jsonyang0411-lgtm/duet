// `buyin coop-exclusive-author-status`: set a creator of the exclusive plans to 可推广 or 不可推广 (WRITE: a preview unless --execute). Function BY-03.02.
//
// The page function: the 专属计划 page (/dashboard/activity/exclusive-plan), the creator list's row actions 设为可推广 / 设为不可推广; the platform function is
// updateExclusivePlanAuthorStatus (POST /api/exclusive/updateExclusivePlanAuthorStatus, a form: user_id, app_id, status). What changes on the platform: whether that creator can see and
// promote ALL the exclusive-plan products of the shop — the page's own words: set to 可推广 「该达人将可以看到和推广店铺中所有专属计划商品」, set to 不可推广 「该达人以后将无法再看到和
// 推广店铺中的专属计划商品」. The creator stays bound to the plan; only the state changes, and it can be set back with this same command (the result's restore is an agreement for that).
// It is not a delete: removing a creator is `coop-exclusive-author-delete`. The request, the answer, the read-back and the page's rules: see coop-exclusive-common.mjs (evidence grade B,
// from the page's own code). One creator a run: the endpoint takes one user_id.
//
// Availability, by level: preview — verified OFFLINE through main() with this module injected (registering it in src/cli.mjs, a shared file, is the main agent's job: see the handoff); execution path — implemented and verified OFFLINE against a fake platform that answers only shapes the page's code shows; real execution NOT authorized; never
// executed on a real object; the creator list has never been captured (its rows are the ones the page's columns read).

import { usageError } from '../../errors.mjs';
import {
    AGREEMENT_HELP, AGREEMENT_OPTIONS, OUTCOME_HELP, TRANSPORT_NOTE, TRANSPORT_OPTIONS, WRITE_HELP, WRITE_OPTIONS, WRITE_TRANSPORT_HELP, readTargets, withBlocks,
} from './coop-common.mjs';
import { APP_HELP, APP_OPTIONS, AUTHOR_STATUS, appIdOption, maxPagesOption, runAuthorWrite, statusRequest } from './coop-exclusive-common.mjs';

export const options = { id: { type: 'string' }, to: { type: 'string' }, from: { type: 'string' }, ...APP_OPTIONS, ...AGREEMENT_OPTIONS, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

const TO = Object.freeze({ promotable: AUTHOR_STATUS.Promotable, 'not-promotable': AUTHOR_STATUS.NotPromotable });
const WORD_LIST = Object.keys(TO);

export const help = `dy buyin coop-exclusive-author-status — set a creator of the exclusive plans to promotable or not (WRITE: a preview unless --execute)

  --id <uid>           the creator's uid (user_id, as the 专属计划 creator list shows it): ONE creator a run — the endpoint takes one
  --to <state>         promotable (可推广) | not-promotable (不可推广)
  --from <state>       the state you approved: ${WORD_LIST.join(' | ')} (the words a preview prints); a creator that no longer reads it is not written
${AGREEMENT_HELP}${APP_HELP}
${WRITE_HELP}${WRITE_TRANSPORT_HELP}  --no-open            do not open a background tab when no 百应 tab is open
  --out <file>         write the JSON result to a file

Page function: the row action 设为可推广 / 设为不可推广 of the exclusive-plan creator list; platform function updateExclusivePlanAuthorStatus. What it changes: whether the creator can see
and promote ALL the exclusive-plan products of the shop (the page: 设为可推广 lets them see and promote them, 设为不可推广 stops that from then on). The creator stays bound; nothing is deleted;
set it back with this command (the result's restore is an agreement for that). It acts on a NAMED creator's cooperation with the shop: the creator is affected (the page's own words are in the
preview), although this tool sends it no message — whether to do that to this creator is the operator's call. The page offers each action for the opposite state only, so a creator that already reads the requested state
needs no change. A creator that is not in the list is "not found" and nothing is sent for it. Adding or deleting a creator is not this command (see coop-exclusive-author-delete).
Not verified: the creator list's request and rows (never captured), the real answer (the page reads nothing from it), and that the read-back shows the new status straight away.
${TRANSPORT_NOTE}
${OUTCOME_HELP}`;

const wordOf = (raw, where) => {
    if (typeof raw !== 'string' || !Object.hasOwn(TO, raw)) throw usageError(`${where}: must be ${WORD_LIST.join(' or ')} (got "${String(raw).slice(0, 40)}")`);
    return raw;
};

export async function run(opts, ctx) {
    // --- usage checks: everything is decided before any transport exists ---
    let targets;
    if (opts.agreement !== undefined) {
        if (opts.to !== undefined) throw usageError('the requested state comes from the agreement: do not give --to with it');
        targets = readTargets(opts, { max: 1, words: WORD_LIST, fromOf: (raw, id) => wordOf(raw, id === '--from' ? '--from' : `target ${id}: "from"`) });
    } else {
        if (opts.to === undefined) throw usageError('--to promotable|not-promotable is required (or --agreement)');
        const to = wordOf(opts.to, '--to');
        targets = readTargets(opts, { max: 1, words: [to], fromOf: (raw, id) => wordOf(raw, id === '--from' ? '--from' : `target ${id}: "from"`) });
    }
    const appId = appIdOption(opts);
    const maxPages = maxPagesOption(opts);
    return runAuthorWrite({
        command: 'coop-exclusive-author-status', endpointName: 'exclusive/updateExclusivePlanAuthorStatus', targets, appId, maxPages, restorable: true,
        evaluate(state, target) {
            const blocked = [];
            if (state.word !== 'promotable' && state.word !== 'not-promotable') blocked.push(`the creator's status is ${state.status}, a code this command does not know`);
            const note = target.to === 'not-promotable' ? '; the creator can no longer see or promote the exclusive-plan products' : '; the creator can see and promote all the exclusive-plan products';
            return {
                current: state.word, desired: target.to, noChange: blocked.length === 0 && state.word === target.to, blocked,
                previewDetail: withBlocks(`creator ${state.userId} (channel ${state.appId}) is ${state.word}${note}`, blocked),
            };
        },
        request: (accepted) => statusRequest(accepted[0].state.userId, accepted[0].state.appId, TO[accepted[0].target.to]),
        readValue: (state) => state.word,
    }, opts, ctx);
}
