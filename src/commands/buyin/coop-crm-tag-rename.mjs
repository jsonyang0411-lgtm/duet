// `buyin coop-crm-tag-rename`: RENAME a tag of the shop's 达人库 — 标签管理 › edit the name of a saved tag (WRITE: a preview unless --execute). Function BY-12.03.
//
// The page function: 我的达人库 (/dashboard/daren-manager/list) › 标签管理, editing the name of a saved tag and pressing 确定 (the page asks 「确认要修改标签吗？」: 「修改标签会影响到达人库中所有已打标
// 达人」); the platform function is BatchSaveTag (POST /alliance_crm_api/pc/tag/save, JSON { tags: [{ name, id }] } — a tag with an id is a rename, one without is a create). What changes on the
// platform: the tag's name, on every creator that carries it (the page: with many creators there is a delay). The tag keeps its id and its creators. It can be set back with this same command (the
// result's restore is an agreement for that). The request, the answer, the read-back and the page's rules: see coop-crm-common.mjs (evidence grade B, from the page's own code). ONE tag a run: the
// answer names no tag, so it is never asked to speak for more than one.
//
// The tag is found by its id in the tag list (ids are shown by crm-tags); a new name that another tag already carries is blocked (the read-back could not tell the two apart). The read-back is the tag
// list again: the tag must read the new name, the number of tags must be unchanged, and the other tags must be unchanged (a change in them is CHANGED_WITH_SIDE_EFFECT).
//
// Availability, by level: preview — verified OFFLINE through main() with this module injected (registering it in src/cli.mjs, a shared file, is the main agent's job: see the handoff); execution path — implemented and verified OFFLINE against a fake platform that answers only shapes the page's code or the capture shows; real execution NOT authorized;
// never executed on a real account; the write was never captured (the tag list's empty shape was); a sub-account may not be allowed to rename (the page says so; nothing here checks it).

import { usageError } from '../../errors.mjs';
import {
    AGREEMENT_HELP, AGREEMENT_OPTIONS, OUTCOME_HELP, TRANSPORT_NOTE, TRANSPORT_OPTIONS, WRITE_HELP, WRITE_OPTIONS, WRITE_TRANSPORT_HELP, readTargets, runCoopWrite, withBlocks,
} from './coop-common.mjs';
import { TAG_NAME_MAX, approvedName, keptCount, parseTagSave, readTagList, tagName, tagSaveRequest } from './coop-crm-common.mjs';

export const options = { id: { type: 'string' }, name: { type: 'string' }, from: { type: 'string' }, ...AGREEMENT_OPTIONS, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy buyin coop-crm-tag-rename — rename a tag of the shop's 达人库, 标签管理 (WRITE: a preview unless --execute)

  --id <tag id>        the tag (its id as crm-tags shows it): ONE tag a run
  --name <text>        the new name: required, at most ${TAG_NAME_MAX} characters (the page: 限${TAG_NAME_MAX}个字), no space at either end
  --from <text>        the name you approved (its exact current name); a tag that no longer reads it is not written
${AGREEMENT_HELP}  (one target: "to" is the new name, "from" the approved current name)
${WRITE_HELP}${WRITE_TRANSPORT_HELP}  --no-open            do not open a background tab when no 百应 tab is open
  --out <file>         write the JSON result to a file

Page function: 标签管理, editing the name of a saved tag (the page's confirmation: 修改标签会影响到达人库中所有已打标达人); platform function BatchSaveTag with the tag's id. What it changes: the tag's
name, on every creator that carries it (the page: with many creators there is a delay). The tag keeps its id and its creators; set it back with this command (the result's restore is an agreement
for that). The tag is found by its id in the tag list; a new name that another tag already carries is blocked; a tag that already has the requested name needs no change; a tag that is not in
the list is "not found" and nothing is sent for it. The read-back checks that the tag reads the new name, that the number of tags is the same and that the other tags are unchanged.
Not verified: the write's real answer, that a sub-account may rename (the page says a sub-account may only add tags), and that the read-back shows the new name straight away.
${TRANSPORT_NOTE}
${OUTCOME_HELP}`;

export async function run(opts, ctx) {
    // --- usage checks: everything is decided before any transport exists ---
    let targets;
    if (opts.agreement !== undefined) {
        if (opts.name !== undefined) throw usageError('the new name comes from the agreement: do not give --name with it');
        targets = readTargets(opts, { max: 1, valueOf: (to, id) => tagName(to, `target ${id}: "to"`), fromOf: (raw, id) => approvedName(raw, id === '--from' ? '--from' : `target ${id}: "from"`) });
    } else {
        if (opts.name === undefined) throw usageError('--name <new name> is required (or --agreement)');
        const to = tagName(opts.name, '--name');
        targets = readTargets(opts, { max: 1, fromOf: (raw, id) => approvedName(raw, id === '--from' ? '--from' : `target ${id}: "from"`) }).map((t) => ({ ...t, to }));
    }
    const ids = new Set(targets.map((t) => t.id));
    let baseline = [];
    return runCoopWrite({
        command: 'coop-crm-tag-rename', endpointName: 'alliance_crm_api/tag/save', idKind: 'tag_id', targets, maxTargets: 1, restorable: true,
        parse: parseTagSave, watchFields: ['tagCount', 'kept'],
        async read(t, asked, { phase }) {
            const list = await readTagList(t, `达人库标签 (${phase})`);
            if (phase === 'plan') baseline = list.rows;
            const kept = keptCount(baseline, list.rows, ids);
            const states = new Map();
            const why = new Map();
            for (const id of asked) {
                const row = list.rows.find((r) => r.id === id);
                if (row) states.set(id, { ...row, tagCount: list.rows.length, kept, others: list.rows.filter((r) => r.id !== id) });
                else if (list.complete) { states.set(id, null); why.set(id, `tag ${id} is not in the tag list (${list.rows.length} tags read); nothing would be sent for it`); }
                else why.set(id, `tag ${id} was not found in the tag list, and the list is not complete (${list.rows.length} of ${list.total} rows, has_more ${list.hasMore}); nothing would be sent for it`);
            }
            return { states, why, notes: [], list };
        },
        evaluate(state, target) {
            const blocked = [];
            const clash = state.others.find((r) => r.name === target.to);
            if (clash) blocked.push(`another tag (id ${clash.id}) already carries the name ${target.to}`);
            return {
                current: state.name, desired: target.to, noChange: blocked.length === 0 && state.name === target.to, blocked, watched: { tagCount: state.tagCount, kept: state.kept },
                previewDetail: withBlocks(`tag ${state.id} is named ${state.name}; it would be renamed to ${target.to}, on every creator that carries it (with many creators there is a delay)`, blocked),
            };
        },
        request: (accepted) => tagSaveRequest([{ name: accepted[0].target.to, id: accepted[0].state.rawId }]),
        readValue: (state) => state.name,
    }, opts, ctx);
}
