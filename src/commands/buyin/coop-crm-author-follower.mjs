// `buyin coop-crm-author-follower`: change the FOLLOWER (跟进人) of creators in the shop's 达人库 — the table's 批量变更跟进人 (WRITE: a preview unless --execute). Function BY-12.02 (the follower half).
//
// The page function: 我的达人库 (/dashboard/daren-manager/list), select rows › 批量变更跟进人, tick at most 5 of the shop's followers, 确定 (the page asks 「确认要为已选的 N位 达人变更跟进人？」 and
// warns 「变更跟进人后，将覆盖达人原有跟进人，请谨慎操作。」); the platform function is BatchUpdatePairs (POST /alliance_crm_api/pc/pair/batch_update, JSON { is_cover_tag: false,
// is_cover_follower: true, pair_ids, followers: [{ id, name }] }, the followers exactly as the follower list gave them). What changes on the platform: the creators' followers are REPLACED by
// the ones given; the page says that once a follower is assigned, only the administrators and the followers can see and edit the creator's information and move the cooperation on. The tags are
// not touched (is_cover_tag false, and no tags in the request). It can be set back with this same command when the creator had a follower before (the result's restore is an agreement for that,
// one creator at a time when their previous followers differ: one request carries one set of followers); a creator nobody followed cannot be set back to "none" — the page cannot clear a
// creator's followers either (it sends nothing unless a follower is ticked). The request, the answer, the read-back and the page's rules: see coop-crm-author-common.mjs (evidence grade B).
//
// The creators are found by pair id in the library list (`buyin crm-authors`); the followers by id in the follower list (`buyin crm-followers`), which also supplies the name each { id, name }
// carries. The read-back is the library list again: the creator's followers must read as the requested set, and its tags, cooperation status and remark flag must be unchanged.
//
// Availability, by level: preview — verified OFFLINE through main() with this module injected (registering it in src/cli.mjs, a shared file, is the main agent's job: see the handoff); execution path —
// implemented and verified OFFLINE against a fake platform that answers only shapes the page's code or the capture shows; real execution NOT authorized; never executed on a real account; the write
// was never captured, and neither was a library row that carries a follower or the follower list's answer.

import { usageError } from '../../errors.mjs';
import {
    AGREEMENT_HELP, AGREEMENT_OPTIONS, OUTCOME_HELP, TRANSPORT_NOTE, TRANSPORT_OPTIONS, WRITE_HELP, WRITE_OPTIONS, WRITE_TRANSPORT_HELP, readTargets, runCoopWrite, withBlocks,
} from './coop-common.mjs';
import {
    FOLLOWERS_NONE, MAX_FOLLOWERS, MAX_TARGETS, PAGING_HELP, PAGING_OPTIONS, approvedText, describeCreator, describeCrm, followerRequest, idsText, maxPagesOption, pageSizeOption, parseBatch, parseIds,
    readCreators, readFollowers, sortedIds,
} from './coop-crm-author-common.mjs';

export const options = { id: { type: 'string' }, follower: { type: 'string' }, from: { type: 'string' }, ...AGREEMENT_OPTIONS, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, ...PAGING_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy buyin coop-crm-author-follower — REPLACE the followers of creators in the shop's 达人库, 批量变更跟进人 (WRITE: a preview unless --execute)

  --id <pair ids>      the creators (pair_id, as "buyin crm-authors" lists them), at most ${MAX_TARGETS}
  --follower <ids>     the followers to set, comma-separated ids as "buyin crm-followers" lists them: at least one, at most ${MAX_FOLLOWERS} (the page's own limit; it cannot clear a follower)
  --from <ids>         the followers you approved for every creator given with --id (a comma-separated set, or "none"): a creator that no longer reads it is not written
${AGREEMENT_HELP}  ("to" is the set of followers, the same for every creator of one run; "from" the approved current set)
${PAGING_HELP}
${WRITE_HELP}${WRITE_TRANSPORT_HELP}  --no-open            do not open a background tab when no 百应 tab is open
  --out <file>         write the JSON result to a file

Page function: 批量变更跟进人 of 我的达人库 (the page: 变更跟进人后，将覆盖达人原有跟进人，请谨慎操作); platform function BatchUpdatePairs with is_cover_follower true. What it changes: the creators'
followers are REPLACED by the ones given (the page: afterwards only the administrators and the followers can see and edit the creator's information); tags are not touched. The follower ids
are looked up in the follower list, which supplies the names the request carries (they are sent, and not printed: the preview shows "<name not printed>"); an id that is not there is blocked. Set it back with this command from the result's restore (a creator
nobody followed before cannot be set back to none: the page cannot do it either, so its restore is null). One request carries one set of followers for all the creators given. A creator
that already reads the requested set needs no change; a pair that is not in the list is "not found" and nothing is sent for it. The read-back checks the creator's followers and that its tags,
cooperation status and remark flag are unchanged.
Not verified: the write's real answer, the follower list's answer (no capture), how a library row with a follower or several looks (follower / follower_list: the page's reading is used), and that
the list shows the new followers straight away.
${TRANSPORT_NOTE}
${OUTCOME_HELP}`;

/** The requested followers as { ids in the order given, text }; the text is the sorted set a preview prints. */
function followerSet(raw, where) {
    const ids = parseIds(raw, { where, max: MAX_FOLLOWERS });
    return { ids, text: idsText(ids, FOLLOWERS_NONE) };
}

export async function run(opts, ctx) {
    // --- usage checks: everything is decided before any transport exists ---
    const pageSize = pageSizeOption(opts);
    const maxPages = maxPagesOption(opts);
    const fromOf = (raw, id) => approvedText(raw, id === '--from' ? '--from' : `target ${id}: "from"`, { none: FOLLOWERS_NONE, word: 'none' });
    let targets;
    let wanted;
    if (opts.agreement !== undefined) {
        if (opts.follower !== undefined) throw usageError('the followers come from the agreement: do not give --follower with it');
        const sets = new Map();
        targets = readTargets(opts, { max: MAX_TARGETS, fromOf, valueOf: (to, id) => { const s = followerSet(to, `target ${id}: "to"`); sets.set(id, s); return s.text; } });
        const texts = new Set([...sets.values()].map((s) => s.text));
        if (texts.size > 1) throw usageError('the agreement asks for different followers for different creators; one request carries one set of followers for all its creators — run one agreement per set');
        wanted = [...sets.values()][0];
    } else {
        if (opts.follower === undefined) throw usageError('--follower <ids> is required (or --agreement)');
        wanted = followerSet(opts.follower, '--follower');
        targets = readTargets(opts, { max: MAX_TARGETS, fromOf }).map((t) => ({ ...t, to: wanted.text }));
    }
    const wantedSet = new Set(wanted.ids);
    let directory = null; // the follower list of the plan-time read
    return runCoopWrite({
        command: 'coop-crm-author-follower', endpointName: 'alliance_crm_api/pair/batch_update (followers)', idKind: 'pair_id', targets, maxTargets: MAX_TARGETS, restorable: true,
        parse: parseBatch, watchFields: ['tags', 'coopStatus', 'hasRemark'],
        async read(t, ids, { phase }) {
            const r = await readCreators(t, ids, { pageSize, maxPages, phase });
            if (phase === 'plan') {
                directory = await readFollowers(t, { wanted: wantedSet });
                r.notes.push(`follower list: ${directory.pages} page(s) read${directory.complete ? '' : ' (stopped before the end)'}`);
            }
            const states = new Map();
            for (const [id, s] of r.states) states.set(id, s === null ? null : { ...s, tags: s.tagsText });
            return { states, why: r.why, notes: r.notes, scan: r.scan };
        },
        evaluate(state) {
            const blocked = [];
            for (const id of wanted.ids) {
                if (directory.rows.has(id)) continue;
                blocked.push(directory.complete ? `follower ${id} is not one of the shop's followers (the follower list, ${directory.pages} page(s), does not have it)`
                    : `follower ${id} was not found in the first ${directory.pages} page(s) of the follower list, and the list has more`);
            }
            const same = state.followersText === wanted.text;
            return {
                current: state.followersText, desired: wanted.text, matches: (v) => v === wanted.text, noChange: blocked.length === 0 && same, blocked,
                previewDetail: withBlocks(`${describeCreator(state)}; its followers would be REPLACED by the ${wanted.ids.length} follower(s) of desiredValue (the page: only administrators and followers can then see and edit the creator)`, blocked),
                watched: { tags: state.tagsText, coopStatus: state.coopStatus, hasRemark: state.hasRemark },
            };
        },
        redact: describeCrm, // the followers' NAMES (members of the shop's staff) are sent, not printed: the ids are in desiredValue
        request: (accepted) => followerRequest(accepted.map((a) => a.state.rawPairId), wanted.ids.map((id) => directory.rows.get(id))),
        readValue: (state) => state.followersText,
        extra: (first) => ({
            library: { pages: first.scan.pages, total: first.scan.total, complete: first.scan.complete, stable: first.scan.stable, pageSize },
            followers: { requested: sortedIds(wanted.ids), listPages: directory.pages, listComplete: directory.complete },
        }),
    }, opts, ctx);
}
