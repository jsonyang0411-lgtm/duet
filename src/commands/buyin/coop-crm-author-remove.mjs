// `buyin coop-crm-author-remove`: REMOVE creators from the shop's 达人库 — the table's 移除 / 批量移除 (WRITE: a preview unless --execute). Function BY-12.04 (the removal half). IRREVERSIBLE here.
//
// The page function: 我的达人库 (/dashboard/daren-manager/list), a row's 移除 or the header's 批量移除 on the selected rows (the page asks 「确认移除达人？」: 「移除后，达人在达人库中的信息将
// 同步清除，但不影响后续的沟通、样品、合作订单及商品动销」); the platform function is MRemovePair (POST /alliance_crm_api/pc/remove/pairs, JSON { pair_ids: [pair id …] }). What changes on the platform:
// the creators leave the shop's 达人库 and what the library holds about them (tags, follower, remark, contact details the shop entered, cooperation progress) is cleared; chats, samples,
// cooperation orders and product sales are not touched (the page says so). This tool cannot bring a creator back (restorable: false, the result's restore is empty on purpose): adding a
// creator to the library again is a new pair with none of that information, and it is not a thing this tool does. It is not a delete of the creator, and not a removal of a tag
// (coop-crm-tag-delete) or of a follower. The request, the answer, the read-back and the page's rules: see coop-crm-author-common.mjs (evidence grade B, from the page's own code).
//
// A creator is found by its pair id (`buyin crm-authors` lists them; --from is the creator's Douyin id as the library shows it, the guard against removing the wrong one). A pair that is not in
// the list is "not found" and nothing is sent for it. The read-back proves a removal only by reading the WHOLE list, stably, without the pair, and checks that the creators the run was not about
// are all still there (a creator gone besides the targets is CHANGED_WITH_SIDE_EFFECT); a list that could not be read to its end proves nothing, and the creator is then ACCEPTED_UNVERIFIED,
// never a success.
//
// Availability, by level: preview — verified OFFLINE through main() with this module injected (registering it in src/cli.mjs, a shared file, is the main agent's job: see the handoff); execution path —
// implemented and verified OFFLINE against a fake platform that answers only shapes the page's code or the capture shows; real execution NOT authorized; never executed on a real account; the write was
// never captured (the list's shape was, with creators none of whom was tagged or followed).

import { usageError } from '../../errors.mjs';
import {
    AGREEMENT_HELP, AGREEMENT_OPTIONS, OUTCOME_HELP, TRANSPORT_NOTE, TRANSPORT_OPTIONS, WRITE_HELP, WRITE_OPTIONS, WRITE_TRANSPORT_HELP, readTargets, runCoopWrite,
} from './coop-common.mjs';
import { MAX_TARGETS, PAGING_HELP, PAGING_OPTIONS, describeCreator, maxPagesOption, pageSizeOption, parseBatch, readCreators, removeRequest } from './coop-crm-author-common.mjs';

export const options = { id: { type: 'string' }, from: { type: 'string' }, ...AGREEMENT_OPTIONS, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, ...PAGING_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy buyin coop-crm-author-remove — REMOVE creators from the shop's 达人库 — CANNOT BE UNDONE here (WRITE: a preview unless --execute)

  --id <pair ids>      the creators (pair_id, as "buyin crm-authors" lists them), at most ${MAX_TARGETS} (the largest page of the page's own table)
  --from <douyin id>   the creator's Douyin id as the library shows it (awemeId in crm-authors): a creator whose pair no longer reads it is not removed. Every id given with --id must
                       have this same Douyin id, so use it with ONE creator (or use --agreement, where each creator has its own)
${AGREEMENT_HELP}  ("to" must be "removed", "from" the approved Douyin id)
${PAGING_HELP}
${WRITE_HELP}${WRITE_TRANSPORT_HELP}  --no-open            do not open a background tab when no 百应 tab is open
  --out <file>         write the JSON result to a file

Page function: the row's 移除 / the header's 批量移除 of 我的达人库 (the page: 移除后，达人在达人库中的信息将同步清除，但不影响后续的沟通、样品、合作订单及商品动销); platform function MRemovePair,
POST { pair_ids }. What it changes: the creators leave the shop's library and what the library holds about them (tags, follower, remark, the contact details the shop entered, cooperation
progress) is cleared; chats, samples, cooperation orders and sales are not touched. This tool cannot bring a creator back (the result's restore is empty on purpose): a creator added again is a
new pair with none of that information. It is not a delete of the creator, not a tag delete (coop-crm-tag-delete) and it never contacts a creator. A pair that is not in the list is "not found"
and nothing is sent for it. The read-back proves a removal only by reading the whole 达人库 list, stably, without the pair (and checks that no other creator went); otherwise the creator is
ACCEPTED_UNVERIFIED. One request carries all the creators given.
Not verified: the write's real answer, a non-empty library row's tags / follower_list (the page's reading is used), and that the list stops showing the creator straight away.
${TRANSPORT_NOTE}
${OUTCOME_HELP}`;

/** --from / an agreement's "from": the Douyin id the library shows (any non-empty text). */
function approvedAweme(raw, where) {
    if (typeof raw !== 'string' && typeof raw !== 'number') throw usageError(`${where}: the approved Douyin id must be text`);
    const text = String(raw).trim();
    if (text === '') throw usageError(`${where}: the approved Douyin id must not be empty`);
    return text;
}

export async function run(opts, ctx) {
    // --- usage checks: everything is decided before any transport exists ---
    const pageSize = pageSizeOption(opts);
    const maxPages = maxPagesOption(opts);
    const targets = readTargets(opts, { max: MAX_TARGETS, words: ['removed'], fromOf: (raw, id) => approvedAweme(raw, id === '--from' ? '--from' : `target ${id}: "from"`) });
    const asked = new Set(targets.map((t) => t.id));
    let baseline = null; // the creators the run is not about that the plan-time read saw
    return runCoopWrite({
        command: 'coop-crm-author-remove', endpointName: 'alliance_crm_api/remove/pairs', idKind: 'pair_id', targets, maxTargets: MAX_TARGETS, restorable: false,
        parse: parseBatch, watchFields: ['kept'],
        async read(t, ids, { phase }) {
            const r = await readCreators(t, ids, { pageSize, maxPages, phase });
            if (phase === 'plan') baseline = new Set([...r.scan.rows.keys()].filter((id) => !asked.has(id)));
            // How many of the baseline are still listed: only a complete read can say (one that stopped at the last target it found would undercount).
            const kept = phase === 'plan' ? baseline.size : r.scan.complete ? [...baseline].filter((id) => r.scan.rows.has(id)).length : undefined;
            const states = new Map();
            for (const [id, s] of r.states) {
                if (s !== null) states.set(id, { ...s, ...(kept === undefined ? {} : { kept }), absent: false });
                // After the send a proven absence is a ROW (so that the other creators can be checked against the first read), which reads as no value; before it, it is "not found".
                else states.set(id, phase === 'verify' ? { pairId: id, awemeId: null, kept, absent: true } : null);
            }
            return { states, why: r.why, notes: r.notes, scan: r.scan };
        },
        evaluate(state) {
            return {
                current: state.awemeId, desired: 'deleted', noChange: false, blocked: [], watched: { kept: state.kept },
                previewDetail: `${describeCreator(state)}; removing it clears what the library holds about the creator (tags, follower, remark, entered contact details, cooperation progress) and cannot be undone here`,
            };
        },
        request: (accepted) => removeRequest(accepted.map((a) => a.state.rawPairId)),
        readValue: (state) => (state.absent ? null : state.awemeId),
        extra: (first) => ({ library: { pages: first.scan.pages, total: first.scan.total, complete: first.scan.complete, stable: first.scan.stable, pageSize } }),
    }, opts, ctx);
}
