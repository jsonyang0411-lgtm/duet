// `buyin coop-crm-author-add`: ADD a creator to the shop's 达人库 by its Douyin id — 添加达人 › 单独添加 (WRITE: a preview unless --execute). Function BY-12.01 (the single add). A CREATE.
//
// The page function: 我的达人库 (/dashboard/daren-manager/list) › 添加达人 › 单独添加: type the creator's Douyin id in the selector, pick the row that comes up, optionally fill in tags, followers, a remark and
// 重点关注 (and the creator's phone, WeChat id and address, which this command never sends), and press 添加; the platform function is SavePair (POST /alliance_crm_api/pc/save/pair, JSON { pair: { tags,
// remark?, is_focus?, followers?, author: { uid, aweme_id }, coop_status: 1, sub_coop_status: 0 }, scene: 2 }). What changes on the platform: the creator becomes an entry of the shop's library, in the
// state 待建联 (not connected), with the tags, followers and remark given. The REQUEST carries no invitation, message or contact-request field (it is the page's own form for a private record of the
// shop); what the platform does with a new entry — whether it tells the creator, opens a cooperation record — is NOT known: nothing in the page's code says either way. It is undone by
// removing the creator again (coop-crm-author-remove, with the new pair id that the result's observedValue and `buyin crm-authors` show — not by this command: restorable is false, and the result's restore is
// empty on purpose). The request, the answer, the list it reads and reads back, and the page's rules: see coop-crm-author-common.mjs (evidence grade B, from the page's own code; the write was never
// captured).
//
// HOW THE CREATOR IS NAMED AND FOUND. The page needs the creator's uid, an opaque token that differs from answer to answer, so it can only be had by asking the creator plaza's search for the Douyin id NOW
// (GET seekAuthor: type 1, page 1, an empty search_id and the typed text — what the selector sends; whether the platform keeps a record of a search is not known). Exactly one row of that answer must
// carry exactly this Douyin id (aweme_id); none, or several, blocks the target. The library list is read first, by Douyin id: a creator that is in it already is blocked (the page refuses it too: 「已添加过
// 该达人」) — its tags and followers are changed with coop-crm-author-tags-add / -tags-set and coop-crm-author-follower. The read-back is the library list again: the creator must appear, and carry the tags,
// followers and remark that were asked for; otherwise it is ACCEPTED_UNVERIFIED, never a success. 重点关注 (--focus) is SENT but the library list does not show it (the page's row code never reads
// a focus flag, no captured row carries one, and only a creator's detail shows it): a write that sets it can only end ACCEPTED_UNVERIFIED, unless a row does carry `is_focus: true`.
// Nothing of the creator's name is printed by default (the follower names in the request, the creator's nickname): --names shows the nickname the search answered.
//
// Availability, by level: preview — verified OFFLINE through main() with this module injected (registering it in src/cli.mjs, a shared file, is the main agent's job: see the handoff); execution path —
// implemented and verified OFFLINE against a fake platform that answers only shapes the page's code or the capture shows; real execution NOT authorized; never executed on a real account; the write was
// never captured, and neither was a search answer for a typed text (the captured search is the home page's default one) or a library row that carries a tag or a follower.

import { usageError } from '../../errors.mjs';
import { readJson } from '../../read.mjs';
import { OUTCOME_HELP, TRANSPORT_NOTE, TRANSPORT_OPTIONS, WRITE_HELP, WRITE_OPTIONS, WRITE_TRANSPORT_HELP, SITE, runCoopWrite, withBlocks } from './coop-common.mjs';
import { readTagList } from './coop-crm-common.mjs';
import {
    FOLLOWERS_NONE, MAX_FOLLOWERS, MAX_TAGS, PAGING_HELP, PAGING_OPTIONS, REMARK_MAX, TAGS_NONE, byAweme, describeCrm, idsText, maxPagesOption, pageSizeOption, parseBatch, parseIds, readFollowers,
    saveRequest, scanAuthors, seekRequest, seekRows, sortedIds,
} from './coop-crm-author-common.mjs';

export const options = {
    'aweme-id': { type: 'string' }, tag: { type: 'string' }, follower: { type: 'string' }, remark: { type: 'string' }, focus: { type: 'boolean' }, names: { type: 'boolean' },
    ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, ...PAGING_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy buyin coop-crm-author-add — ADD a creator to the shop's 达人库 by its Douyin id, 添加达人 › 单独添加 (WRITE: a preview unless --execute)

  --aweme-id <id>      the creator's Douyin id (抖音号), letters, digits, _ . -: the search must answer exactly ONE row with exactly this aweme_id
  --tag <tag ids>      tags for the new entry, comma-separated ids as "buyin crm-tags" lists them, at most ${MAX_TAGS}
  --follower <ids>     followers for the new entry, comma-separated ids as "buyin crm-followers" lists them, at most ${MAX_FOLLOWERS}
  --remark <text>      a remark, at most ${REMARK_MAX} characters (the form's own limit)
  --focus              mark the creator 重点关注 (is_focus true). It is sent, but the library list does not show the flag (only a creator's detail does), so a write that sets it cannot be read back:
                       ACCEPTED_UNVERIFIED
  --names              also print the creator's nickname as the search answered it (default: not printed; the follower names in the request are never printed)
${PAGING_HELP}
${WRITE_HELP}${WRITE_TRANSPORT_HELP}  --no-open            do not open a background tab when no 百应 tab is open
  --out <file>         write the JSON result to a file

Page function: 添加达人 › 单独添加 of 我的达人库; platform function SavePair, scene 2 (CRMSingle). What it changes: the creator becomes an entry of the shop's library, in the state 待建联, with the tags,
followers and remark given. The request carries no invitation, IM or contact-request field (the page's own form for it); whether the platform tells the creator about the new entry is not known.
It never sends the creator's phone, WeChat id or address and never looks up contact details.
The creator's uid (an opaque token that differs from answer to answer) is had by asking the creator plaza's search for the Douyin id now (the selector's own request); exactly one row must carry exactly
this Douyin id, and the request carries only that row's uid and aweme_id. A creator already in the library is blocked (the page: 已添加过该达人); use coop-crm-author-tags-add / -tags-set and
coop-crm-author-follower for what is already there. Undo it with coop-crm-author-remove (the new pair id is the result's observedValue; this command's restore is empty on purpose). The read-back is the
library list by Douyin id: the creator must appear with the requested tags, followers and remark (and 重点关注 when it was asked for and a row shows it), else it is ACCEPTED_UNVERIFIED.
Not verified: the write's real answer, a search answer for a typed text (only the home page's default search was captured), whether the platform keeps a record of a search, whether the platform
notifies the creator (or opens a cooperation record) after SavePair, and a library row that carries a tag, a follower or a focus flag (the page's reading is used).
${TRANSPORT_NOTE}
${OUTCOME_HELP}`;

const AWEME_ID = /^[A-Za-z0-9_.-]{2,64}$/;

export async function run(opts, ctx) {
    // --- usage checks: everything is decided before any transport exists ---
    const pageSize = pageSizeOption(opts);
    const maxPages = maxPagesOption(opts);
    if (opts['aweme-id'] === undefined) throw usageError('--aweme-id <Douyin id> is required');
    const awemeId = opts['aweme-id'];
    if (!AWEME_ID.test(awemeId)) throw usageError('--aweme-id must be a Douyin id: 2 to 64 letters, digits, "_", "." or "-"');
    const wantedTags = opts.tag === undefined ? [] : parseIds(opts.tag, { where: '--tag', max: MAX_TAGS });
    const wantedFollowers = opts.follower === undefined ? [] : parseIds(opts.follower, { where: '--follower', max: MAX_FOLLOWERS });
    let remark = null;
    if (opts.remark !== undefined) {
        if (opts.remark === '' || opts.remark !== opts.remark.trim()) throw usageError('--remark must be text without a space at either end');
        if (/[\u0000-\u001f\u007f]/.test(opts.remark)) throw usageError('--remark must not contain a control character');
        if (opts.remark.length > REMARK_MAX) throw usageError(`--remark is at most ${REMARK_MAX} characters (the form's own limit; this one has ${opts.remark.length})`);
        remark = opts.remark;
    }
    const focus = opts.focus === true;
    const showNames = opts.names === true; // the creator's nickname is printed only on request
    const tagsText = idsText(wantedTags, TAGS_NONE);
    const followersText = idsText(wantedFollowers, FOLLOWERS_NONE);
    let resolved = null; // what the creator search said about the Douyin id
    let tags = null; // the tag list of the plan-time read
    let directory = null; // the follower list of the plan-time read
    return runCoopWrite({
        command: 'coop-crm-author-add', endpointName: 'alliance_crm_api/save/pair (add)', idKind: 'aweme_id', targets: [{ id: awemeId, to: 'added', from: null, note: null }], maxTargets: 1, restorable: false,
        parse: parseBatch,
        async read(t, ids, { phase }) {
            const scan = await scanAuthors(t, new Set(), {
                pageSize, maxPages, what: `达人库 (${phase})`, untilFound: true, isDone: (rows) => [...rows.values()].some((r) => r.awemeId === awemeId),
            });
            const hits = byAweme(scan, awemeId);
            const states = new Map();
            const why = new Map();
            if (hits.length > 1) why.set(awemeId, `${hits.length} rows of the 达人库 carry Douyin id ${awemeId}: which one is meant cannot be told; nothing would be sent for it`);
            else if (hits.length === 1) states.set(awemeId, { ...hits[0], present: true });
            else if (scan.complete) states.set(awemeId, { present: false, awemeId });
            else if (!scan.stable) why.set(awemeId, `the 达人库 list changed while it was read (${scan.problems[0]}): it cannot be told whether the creator is in it; nothing would be sent for it`);
            else why.set(awemeId, `the creator was not found in the first ${scan.pages} page(s) of the 达人库 list (total ${scan.total}), so it cannot be told whether it is in it: raise --max-pages or --page-size; nothing would be sent for it`);
            const notes = [`达人库 list: ${scan.pages} page(s) of ${pageSize} read, total ${scan.total}${scan.complete ? '' : scan.stable ? ' (stopped before the end)' : ' (UNSTABLE: it changed while it was read)'}`];
            if (phase === 'plan' && states.get(awemeId)?.present === false) {
                const what = `达人搜索 (${awemeId})`;
                const rows = seekRows(await readJson(t, SITE, seekRequest(awemeId), { what }), what);
                const exact = rows.filter((r) => r.awemeId === awemeId);
                resolved = exact.length === 1 ? { ok: true, uid: exact[0].uid, nickname: exact[0].nickname }
                    : { ok: false, problem: exact.length === 0 ? `the creator search answered ${rows.length} row(s) and none carries exactly the Douyin id ${awemeId}` : `${exact.length} rows of the creator search carry exactly the Douyin id ${awemeId}: which one is meant cannot be told` };
                if (wantedTags.length > 0) tags = await readTagList(t, '达人库标签');
                if (wantedFollowers.length > 0) {
                    directory = await readFollowers(t, { wanted: new Set(wantedFollowers) });
                    notes.push(`follower list: ${directory.pages} page(s) read${directory.complete ? '' : ' (stopped before the end)'}`);
                }
            }
            return { states, why, notes, scan };
        },
        evaluate(state) {
            const blocked = [];
            if (state.present) {
                blocked.push(`the creator is already in the 达人库 (pair ${state.pairId}): the page refuses to add it twice (已添加过该达人); coop-crm-author-tags-add, -tags-set and coop-crm-author-follower change what it carries`);
            } else {
                if (!resolved.ok) blocked.push(resolved.problem);
                for (const id of wantedTags) {
                    if (tags.rows.some((r) => r.id === id)) continue;
                    blocked.push(tags.complete ? `tag ${id} is not one of the shop's tags (buyin crm-tags lists them)` : `tag ${id} was not found in the tag list, and the list is not complete (${tags.rows.length} of ${tags.total} rows)`);
                }
                for (const id of wantedFollowers) {
                    if (directory.rows.has(id)) continue;
                    blocked.push(directory.complete ? `follower ${id} is not one of the shop's followers (the follower list, ${directory.pages} page(s), does not have it)` : `follower ${id} was not found in the first ${directory.pages} page(s) of the follower list, and the list has more`);
                }
            }
            const also = [];
            if (wantedTags.length > 0) also.push({ field: 'tags', desired: tagsText, matches: (row) => wantedTags.every((id) => row.tagIds.includes(id)), observed: (row) => row.tagsText });
            if (wantedFollowers.length > 0) also.push({ field: 'followers', desired: followersText, matches: (row) => row.followersText === followersText, observed: (row) => row.followersText });
            if (remark !== null) also.push({ field: 'remark', desired: 'the requested text', matches: (row) => row.remarkText === remark, observed: (row) => (row.remarkText === remark ? 'as requested' : 'a different text') });
            // 重点关注: sent, but the library list shows no such flag (see the header): a row that carries one decides, otherwise the target cannot be called verified
            if (focus) also.push({ field: 'focus', desired: 'true', matches: (row) => row.isFocus === true, observed: (row) => (row.isFocus === undefined ? 'not shown by the library list' : String(row.isFocus)) });
            const would = state.present ? `creator ${awemeId} is in the 达人库 already (pair ${state.pairId})`
                : `creator ${awemeId}${showNames && resolved.ok && resolved.nickname !== null ? ` (${resolved.nickname})` : ''} would be added to the 达人库 as 待建联${wantedTags.length ? `, with ${wantedTags.length} tag(s)` : ''}${wantedFollowers.length ? `, ${wantedFollowers.length} follower(s)` : ''}${remark !== null ? ', a remark' : ''}${focus ? ', marked 重点关注 (the library list does not show the flag, so this can only end ACCEPTED_UNVERIFIED)' : ''}; the request carries no invitation, message or contact field (what the platform does with a new entry is not known)`;
            return {
                current: state.present ? 'in the library' : 'not in the library', desired: 'added', noChange: false, blocked, alsoRequested: also,
                matches: (v) => typeof v === 'string' && v.startsWith('added'),
                previewDetail: withBlocks(would, blocked),
            };
        },
        redact: describeCrm,
        request: () => saveRequest({
            tagRows: tags === null ? [] : tags.rows.filter((r) => wantedTags.includes(r.id)).map((r) => r.raw), remark, focus,
            followers: wantedFollowers.map((id) => directory.rows.get(id)), uid: resolved.uid, awemeId,
        }),
        readValue: (state) => (state.present ? `added (pair ${state.pairId})` : null),
        extra: (first) => ({
            library: { pages: first.scan.pages, total: first.scan.total, complete: first.scan.complete, stable: first.scan.stable, pageSize },
            creator: { awemeId, ...(showNames && resolved?.ok ? { nickname: resolved.nickname } : {}) },
            ...(wantedTags.length ? { tags: { requested: sortedIds(wantedTags), listComplete: tags?.complete ?? null } } : {}),
            ...(wantedFollowers.length ? { followers: { requested: sortedIds(wantedFollowers), listComplete: directory?.complete ?? null } } : {}),
        }),
        notesFor: (run) => (run.platformWrites > 0 ? [
            'to take the creator out of the library again, coop-crm-author-remove with its pair id (the result\'s observedValue, or buyin crm-authors)',
            ...(focus ? ['重点关注 was sent (is_focus true) and is not read back: the library list does not show the flag, so this run cannot end VERIFIED_SUCCESS unless a row carries it'] : []),
        ] : []),
    }, opts, ctx);
}
