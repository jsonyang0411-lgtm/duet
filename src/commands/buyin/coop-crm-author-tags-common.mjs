// The one runner behind the two tag commands of the 达人库's creators — `buyin coop-crm-author-tags-add` (批量添加标签: the ticked tags are ADDED to every selected creator) and
// `buyin coop-crm-author-tags-set` (编辑标签 on ONE creator: the ticked tags REPLACE the creator's tags). Both are the page's one tag editor and one platform function, BatchUpdatePairs (POST
// /alliance_crm_api/pc/pair/batch_update); only `is_cover_tag` (false to add, true to replace) and the selection differ, so they are two commands with two meanings and two restore stories.
// This file is a helper module: it has no `run` and is registered nowhere. The page, its requests and the way the list is read: see coop-crm-author-common.mjs (evidence grade B, from the page's
// own code; nothing here has been captured on the wire or sent).
//
// WHAT THE COMMANDS DO. The creators are found by pair id in the library list. The tags are found by id in the tag list (`buyin crm-tags`): the request carries the whole tag rows, as the list gave
// them and in the list's order, exactly as the editor sends them; an id that is not one of the shop's tags is blocked (the request could not be built). The read-back is the library list again:
// for `add` every requested tag must now be among the creator's tags AND every tag the creator had before must still be there (`ownTagsKept`: what the page calls "its own stay" is a claim the
// platform has to keep — the request's `is_cover_tag: false` has never been seen answered — so a creator's own tag that is gone afterwards is CHANGED_WITH_SIDE_EFFECT, not a success); for
// `set` the creator's tags must read exactly as requested. The creator's followers, cooperation status and remark flag must be unchanged (a change is CHANGED_WITH_SIDE_EFFECT). Whether a
// library row shows its tags (`tags`, a list of { id, name }) is known from the page's code only.
// RESTORE: `set` can be undone with `set` (the result's restore is an agreement for it). `add` cannot be undone by this tool: the page has no batch removal of a tag from creators; each
// creator's previous tags are in the result's `previous`, and `coop-crm-author-tags-set` (one creator a run) sets them back.

import { usageError } from '../../errors.mjs';
import { readTagList } from './coop-crm-common.mjs';
import { runCoopWrite, readTargets, withBlocks } from './coop-common.mjs';
import {
    MAX_TAGS, TAGS_NONE, approvedText, describeCreator, describeCrm, idsText, maxPagesOption, pageSizeOption, parseBatch, parseIds, readCreators, sortedIds, tagsRequest, MAX_TARGETS,
} from './coop-crm-author-common.mjs';

/** Run `add` or `set`; `mode` is 'add' | 'set'. */
export async function runTags(mode, opts, ctx) {
    const SET = mode === 'set';
    const command = SET ? 'coop-crm-author-tags-set' : 'coop-crm-author-tags-add';
    const maxTargets = SET ? 1 : MAX_TARGETS;
    // --- usage checks: everything is decided before any transport exists ---
    const pageSize = pageSizeOption(opts);
    const maxPages = maxPagesOption(opts);
    const noneWord = SET ? 'none' : null;
    const fromOf = (raw, id) => approvedText(raw, id === '--from' ? '--from' : `target ${id}: "from"`, { none: TAGS_NONE, word: 'none' });
    let targets;
    let wantedIds;
    if (opts.agreement !== undefined) {
        if (opts.tag !== undefined) throw usageError('the tags come from the agreement: do not give --tag with it');
        const sets = new Map();
        targets = readTargets(opts, { max: maxTargets, fromOf, valueOf: (to, id) => { const ids = parseIds(to, { where: `target ${id}: "to"`, max: MAX_TAGS, noneWord }); sets.set(id, ids); return idsText(ids, TAGS_NONE); } });
        const texts = new Set([...sets.values()].map((ids) => idsText(ids, TAGS_NONE)));
        if (texts.size > 1) throw usageError('the agreement asks for different tags for different creators; one request carries one set of tags for all its creators — run one agreement per set');
        wantedIds = [...sets.values()][0];
    } else {
        if (opts.tag === undefined) throw usageError(`--tag <tag ids${SET ? ' | none' : ''}> is required (or --agreement)`);
        wantedIds = parseIds(opts.tag, { where: '--tag', max: MAX_TAGS, noneWord });
        const to = idsText(wantedIds, TAGS_NONE);
        targets = readTargets(opts, { max: maxTargets, fromOf }).map((t) => ({ ...t, to }));
    }
    const wantedText = idsText(wantedIds, TAGS_NONE);
    let tags = null; // the tag list of the plan-time read
    const before = new Map(); // pair id -> the tag ids the creator had at the plan-time read (what an `add` must leave in place)
    // The creator's own tags that are still there, as a text: at the plan-time read all of them, at a later read those of them the creator still has.
    const keptText = (s) => idsText(s.tagIds.filter((id) => (before.get(s.pairId) ?? s.tagIds).includes(id)), TAGS_NONE);
    return runCoopWrite({
        command, endpointName: `alliance_crm_api/pair/batch_update (tags, ${SET ? 'replace' : 'add'})`, idKind: 'pair_id', targets, maxTargets, restorable: SET,
        parse: parseBatch, watchFields: ['followers', 'coopStatus', 'hasRemark', ...(SET ? [] : ['ownTagsKept'])],
        async read(t, ids, { phase }) {
            const r = await readCreators(t, ids, { pageSize, maxPages, phase });
            if (phase === 'plan') {
                tags = await readTagList(t, '达人库标签');
                for (const [id, s] of r.states) if (s !== null) before.set(id, s.tagIds);
            }
            const states = new Map();
            for (const [id, s] of r.states) states.set(id, s === null ? null : { ...s, followers: s.followersText, ownTagsKept: keptText(s) });
            return { states, why: r.why, notes: r.notes, scan: r.scan };
        },
        evaluate(state) {
            const blocked = [];
            for (const id of wantedIds) {
                if (tags.rows.some((r) => r.id === id)) continue;
                blocked.push(tags.complete ? `tag ${id} is not one of the shop's tags (buyin crm-tags lists them)` : `tag ${id} was not found in the tag list, and the list is not complete (${tags.rows.length} of ${tags.total} rows)`);
            }
            const has = new Set(state.tagIds);
            const noChange = blocked.length === 0 && (SET ? state.tagsText === wantedText : wantedIds.every((id) => has.has(id)));
            const verb = SET ? `its tags would be REPLACED by the ${wantedIds.length} tag(s) of desiredValue` : `the ${wantedIds.length} tag(s) of desiredValue would be ADDED (its own tags stay)`;
            return {
                current: state.tagsText, desired: wantedText, noChange, blocked, watched: { followers: state.followersText, coopStatus: state.coopStatus, hasRemark: state.hasRemark, ownTagsKept: state.ownTagsKept },
                matches: SET ? (v) => v === wantedText : (v) => v !== TAGS_NONE && wantedIds.every((id) => v.split(',').includes(id)),
                previewDetail: withBlocks(`${describeCreator(state)}; ${verb}`, blocked),
            };
        },
        redact: describeCrm, // a tag row is printed as its id and name; any other key the platform sent with it (a count) is sent, not printed
        request: (accepted) => tagsRequest(accepted.map((a) => a.state.rawPairId), tags.rows.filter((r) => wantedIds.includes(r.id)).map((r) => r.raw), SET),
        readValue: (state) => state.tagsText,
        extra: (first) => ({
            library: { pages: first.scan.pages, total: first.scan.total, complete: first.scan.complete, stable: first.scan.stable, pageSize },
            tags: { requested: sortedIds(wantedIds), listComplete: tags.complete },
            ...(SET ? {} : { previous: Object.fromEntries([...first.states].filter(([, s]) => s !== null).map(([id, s]) => [id, s.tagsText])) }),
        }),
        notesFor: (run) => (SET || run.platformWrites === 0 ? [] : ['the creators\' previous tags are in "previous"; this tool cannot take the added tags off in one step (the page has no batch removal): coop-crm-author-tags-set sets one creator\'s tags back']),
    }, opts, ctx);
}
