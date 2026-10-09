// `buyin coop-crm-tag-delete`: DELETE a tag of the shop's 达人库 — 标签管理 › the tag's delete icon (WRITE: a preview unless --execute). Function BY-12.04. IRREVERSIBLE here.
//
// The page function: 我的达人库 (/dashboard/daren-manager/list) › 标签管理, the delete icon of a saved tag (the page asks 「确认要删除该标签吗？」: 「删除该标签会影响到达人库中所有已打标达人，请谨慎操作。」);
// the platform function is DeleteTag (POST /alliance_crm_api/pc/tag/delete, JSON { tag_ids: [id] } — the page sends one id at a time). What changes on the platform: the tag is REMOVED from the shop and
// from every creator that carries it. This tool cannot bring it back (restorable: false, the result's restore is empty on purpose): a tag made again with the same name is a new tag with a new id and
// no creators. It is not a rename (coop-crm-tag-rename keeps the tag and its creators) and not a removal of creators from the 达人库 (which this tool does not do). The request, the answer, the
// read-back and the page's rules: see coop-crm-common.mjs (evidence grade B, from the page's own code). ONE tag a run.
//
// The tag is found by its id in the tag list (ids are shown by crm-tags; --from is the exact current name you approved, the guard against deleting the wrong tag). The read-back proves the delete
// only by reading the tag list to its total without the tag, and checks that every other tag is unchanged; a list that could not be read that far proves nothing, and the tag is then
// ACCEPTED_UNVERIFIED, never a success.
//
// Availability, by level: preview — verified OFFLINE through main() with this module injected (registering it in src/cli.mjs, a shared file, is the main agent's job: see the handoff); execution path — implemented and verified OFFLINE against a fake platform that answers only shapes the page's code or the capture shows; real execution NOT authorized;
// never executed on a real account; the write was never captured (the tag list's empty shape was); a sub-account may not be allowed to delete (the page says so; nothing here checks it).

import {
    AGREEMENT_HELP, AGREEMENT_OPTIONS, OUTCOME_HELP, TRANSPORT_NOTE, TRANSPORT_OPTIONS, WRITE_HELP, WRITE_OPTIONS, WRITE_TRANSPORT_HELP, readTargets, runCoopWrite,
} from './coop-common.mjs';
import { approvedName, keptCount, parseCodeOnly, readTagList, tagDeleteRequest } from './coop-crm-common.mjs';

export const options = { id: { type: 'string' }, from: { type: 'string' }, ...AGREEMENT_OPTIONS, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy buyin coop-crm-tag-delete — DELETE a tag of the shop's 达人库, 标签管理 — CANNOT BE UNDONE here (WRITE: a preview unless --execute)

  --id <tag id>        the tag (its id as crm-tags shows it): ONE tag a run — the page deletes one at a time
  --from <text>        the name you approved (its exact current name); a tag that no longer reads it is not deleted
${AGREEMENT_HELP}  (one target: "to" must be "deleted", "from" the approved current name)
${WRITE_HELP}${WRITE_TRANSPORT_HELP}  --no-open            do not open a background tab when no 百应 tab is open
  --out <file>         write the JSON result to a file

Page function: the delete icon of a saved tag in 标签管理 (the page: 删除该标签会影响到达人库中所有已打标达人，请谨慎操作); platform function DeleteTag. What it changes: the tag is REMOVED from the
shop and from every creator that carries it. This tool cannot bring it back (the result's restore is empty on purpose): a tag made again with the same name is a new tag with a new id and no
creators. It is not a rename (use coop-crm-tag-rename to keep the tag and its creators) and it does not remove creators from the 达人库. A tag that is not in the list is "not found" and nothing is
sent for it. The read-back proves a delete only by reading the tag list to its total without the tag (and checks that no other tag changed); otherwise the tag is ACCEPTED_UNVERIFIED.
Not verified: the write's real answer, that a sub-account may delete (the page says a sub-account may only add tags), and that the read-back shows the tag gone straight away.
${TRANSPORT_NOTE}
${OUTCOME_HELP}`;

export async function run(opts, ctx) {
    // --- usage checks: everything is decided before any transport exists ---
    const targets = readTargets(opts, { max: 1, words: ['deleted'], fromOf: (raw, id) => approvedName(raw, id === '--from' ? '--from' : `target ${id}: "from"`) });
    const ids = new Set(targets.map((t) => t.id));
    let baseline = [];
    return runCoopWrite({
        command: 'coop-crm-tag-delete', endpointName: 'alliance_crm_api/tag/delete', idKind: 'tag_id', targets, maxTargets: 1, restorable: false,
        parse: parseCodeOnly, watchFields: ['kept'],
        async read(t, asked, { phase }) {
            const list = await readTagList(t, `达人库标签 (${phase})`);
            if (phase === 'plan') baseline = list.rows;
            const kept = keptCount(baseline, list.rows, ids);
            const states = new Map();
            const why = new Map();
            for (const id of asked) {
                const row = list.rows.find((r) => r.id === id);
                if (row) states.set(id, { ...row, kept, absent: false });
                // After the send a proven absence is a ROW (so that the other tags can be checked against the first read), which reads as no value; before it, it is "not found".
                else if (list.complete) { states.set(id, phase === 'verify' ? { id, rawId: id, name: null, kept, absent: true } : null); why.set(id, `tag ${id} is not in the tag list (${list.rows.length} tags read); nothing would be sent for it`); }
                else why.set(id, `tag ${id} was not found in the tag list, and the list is not complete (${list.rows.length} of ${list.total} rows, has_more ${list.hasMore}); nothing would be sent for it`);
            }
            return { states, why, notes: [], list };
        },
        evaluate(state) {
            return {
                current: state.name, desired: 'deleted', noChange: false, blocked: [], watched: { kept: state.kept },
                previewDetail: `tag ${state.id} is named ${state.name}; deleting it removes it from the shop and from every creator that carries it, and cannot be undone here`,
            };
        },
        request: (accepted) => tagDeleteRequest([accepted[0].state.rawId]),
        readValue: (state) => (state.absent ? null : state.name),
    }, opts, ctx);
}
