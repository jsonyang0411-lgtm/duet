// `buyin coop-crm-tag-create`: CREATE tags in the shop's 达人库 — 标签管理 › 新增标签 (WRITE: a preview unless --execute). Function BY-12.03.
//
// The page function: 我的达人库 (/dashboard/daren-manager/list) › 标签管理, the drawer's 新增标签; the platform function is BatchSaveTag (POST /alliance_crm_api/pc/tag/save, JSON { tags: [{ name }…] }).
// What changes on the platform: the shop gets the named tags (up to 200 in all; a name is at most 10 characters). A new tag is attached to no creator: putting tags on creators is another function
// (BatchUpdatePairs, not covered). The request, the answer, the read-back and the page's rules: see coop-crm-common.mjs (evidence grade B, from the page's own code).
//
// The command creates only names that no tag carries yet (a name that already exists needs no change: the tag list is read first and compared by exact name), so it is safe to run twice. The
// read-back is the tag list again: exactly the requested tags must be present, and the tags that were there before must still be there with the same names (a change in them is
// CHANGED_WITH_SIDE_EFFECT). There is no restore (restorable: false): a tag created here and not yet put on any creator can be removed with `coop-crm-tag-delete`, which is a separate, irreversible step.
//
// Availability, by level: preview — verified OFFLINE through main() with this module injected (registering it in src/cli.mjs, a shared file, is the main agent's job: see the handoff); execution path — implemented and verified OFFLINE against a fake platform that answers only shapes the page's code or the capture shows; real execution NOT authorized;
// never executed on a real account; the write was never captured (the tag list's empty shape was).

import { usageError } from '../../errors.mjs';
import { OUTCOME_HELP, TRANSPORT_NOTE, TRANSPORT_OPTIONS, WRITE_HELP, WRITE_OPTIONS, WRITE_TRANSPORT_HELP, runCoopWrite, withBlocks } from './coop-common.mjs';
import { TAG_LIMIT, TAG_NAME_MAX, keptCount, parseTagSave, readTagList, tagName, tagSaveRequest } from './coop-crm-common.mjs';

export const MAX_NAMES = 10;

export const options = { name: { type: 'list' }, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy buyin coop-crm-tag-create — create tags in the shop's 达人库, 标签管理 (WRITE: a preview unless --execute)

  --name <text>        the name of a tag to create; repeat it for more (at most ${MAX_NAMES} a run). Required, at most ${TAG_NAME_MAX} characters (the page: 限${TAG_NAME_MAX}个字), no space at either end
${WRITE_HELP}${WRITE_TRANSPORT_HELP}  --no-open            do not open a background tab when no 百应 tab is open
  --out <file>         write the JSON result to a file

Page function: 标签管理 › 新增标签; platform function BatchSaveTag. What it changes: the shop gets the named tags (${TAG_LIMIT} at most in all). A new tag sits on no creator: putting tags on creators is
not this command. The tag list is read first: a name that a tag already carries needs no change (so a second run does nothing); a create that would take the shop past ${TAG_LIMIT} tags is blocked,
as on the page. After the send the tag list is read again: each requested name must be present, and the tags that were there before must be unchanged (otherwise CHANGED_WITH_SIDE_EFFECT).
There is no restore: a tag that no creator carries yet can be removed with coop-crm-tag-delete (a separate, irreversible step). The ids of the tags are shown by crm-tags.
Not verified: the write's real answer (the page reads only its tag_ids), that the platform accepts every name the page accepts, and that the read-back shows the new tags straight away.
${TRANSPORT_NOTE}
${OUTCOME_HELP}`;

export async function run(opts, ctx) {
    // --- usage checks: everything is decided before any transport exists ---
    const given = opts.name ?? [];
    if (given.length === 0) throw usageError('--name <text> is required (repeat it to create several tags)');
    if (given.length > MAX_NAMES) throw usageError(`${given.length} names; this command creates at most ${MAX_NAMES} tags a run`);
    const names = given.map((raw) => tagName(raw, '--name'));
    if (new Set(names).size !== names.length) throw usageError('--name names the same tag twice');
    const targets = names.map((name) => ({ id: name, to: 'present', from: null, note: null }));
    let baseline = [];
    return runCoopWrite({
        command: 'coop-crm-tag-create', endpointName: 'alliance_crm_api/tag/save', idKind: 'name', targets, maxTargets: MAX_NAMES, restorable: false,
        parse: parseTagSave, watchFields: ['kept'],
        async read(t, ids, { phase }) {
            const list = await readTagList(t, `达人库标签 (${phase})`);
            if (phase === 'plan') baseline = list.rows;
            const fresh = names.filter((n) => !list.rows.some((r) => r.name === n)).length;
            const over = list.rows.length + fresh > TAG_LIMIT;
            const kept = keptCount(baseline, list.rows);
            const states = new Map();
            const why = new Map();
            for (const name of ids) {
                const hits = list.rows.filter((r) => r.name === name);
                if (hits.length > 0) states.set(name, { exists: true, id: hits[0].id, copies: hits.length, over: false, kept });
                else if (list.complete) states.set(name, { exists: false, id: null, copies: 0, over, kept });
                else why.set(name, `the tag list is not complete (${list.rows.length} of ${list.total} rows, has_more ${list.hasMore}), so it cannot be told whether a tag with this name exists; nothing would be sent for it`);
            }
            return { states, why, notes: [], list };
        },
        evaluate(state) {
            const blocked = [];
            if (!state.exists && state.over) blocked.push(`the shop would have more than ${TAG_LIMIT} tags (the page's limit)`);
            return {
                current: state.exists ? 'present' : 'absent', desired: 'present', noChange: blocked.length === 0 && state.exists, blocked, watched: { kept: state.kept },
                previewDetail: withBlocks(state.exists
                    ? `a tag with this name already exists (id ${state.id}${state.copies > 1 ? `; ${state.copies} tags carry the name` : ''}); nothing to create`
                    : 'no tag carries this name; it would be created, on no creator', blocked),
            };
        },
        request: (accepted) => tagSaveRequest(accepted.map((a) => ({ name: a.target.id }))),
        readValue: (state) => (state.exists ? 'present' : 'absent'),
    }, opts, ctx);
}
