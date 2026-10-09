// `qianchuan material-tag-delete` (WRITE: a preview unless --execute): delete tags from the account's 素材标签 library (QC-10), the way the 标签管理 page's
// 「删除」 (one row) and its batch delete do. THE PLATFORM'S OWN WORDS: "删除后，已使用该标签的素材不会被删除，仅删除该标签" — the tag goes, the materials
// that used it stay. This command cannot undo it (`restorable: false`): a tag made again with the same name is a NEW tag, and whether materials that carried
// the deleted one show it again has not been seen.
//
// AVAILABILITY, in the four levels: (1) registered and previewable — yes; (2) the execution path is implemented and verified OFFLINE against a fake platform that answers only in shapes the page's code reads or a real
// run showed; (3) real execution authorized — per batch only, never standing: the operator approved the first acceptance run (2026-09-30) and the second acceptance batch (acceptance run 2,
// tools/acceptance-qc-run2.mjs, 2026-10-01: objects the run made itself, all removed by it), and any other real run needs a new written agreement (the tag names; there is no way back); (4) really executed and read back — YES, twice: on 2026-09-30, in the first acceptance run (an empty test tag, VERIFIED_SUCCESS;
// the run's answers are not described in this repository), and on 2026-10-01 in the second acceptance batch (invocation 11 of the batch's eleven, in start order; identity MATCH): the tag `dy-验收-1001` that the batch had made, VERIFIED_SUCCESS after ONE read (no
// lag was seen for this list). No material carried either tag when it was deleted (the first was empty; the batch had deleted the image it had tagged before), so the delete of a tag that is still attached to materials has
// not been seen.
// EVIDENCE: the request is built from the page's own front-end code (grade B, cited below). What the run of 2026-10-01 recorded — the command's own record of the request sent and the SHAPE of the answer, masked — is grade A:
// POST delete-material-tags with the body key `tagIDs` (+ `aavid`), answered with an EMPTY data (`{}`), which is what the page counts as a success. A tag row has been read on the real account (the delete found the tag
// by its `tagName` in the library listing and sent the `tagId` of that row, and the platform acted on it); the type of `tagId` was not recorded. Still unseen: the answer of a failed delete, a tag that is attached to materials, the HTTP form (a write never goes over it).
//
// THE REQUEST, as the page's own front-end code builds it (bundle store qianchuan, `…/qc_main_mono/tools/static/js/`, read 2026-09-29):
//   POST /ad/api/tool/v1/tag-library/delete-material-tags    Content-Type: application/json
//   query aavid, gfversion (公共请求层 index~89.4feef388.js @7294)      body { "tagIDs": [ <tagId>, … ], "aavid" } (`aavid` written by the `tk` helper, @11683)
// Citations:
//   - the wrapper and path: index~100.a8a2bbe6.js @38401
//       `o=e=>(0,n.tk)("/ad/api/tool/v1/tag-library/delete-material-tags","POST",e).then(e=>e&&e.data||[])`;
//   - one row's 「删除」: 标签管理 page index~19.38bc54e1.js @16616 (the "operation" cell, given `tagId:[t]` by the columns, index~101.e3ff06b5.js @14039
//       `renderCell:e=>{let{tagId:t}=e||{};return(0,l.h)(r.Z,{info:e,tagId:[t]})}`)
//       `title:"确定要删除标签吗？",body:"删除后，已使用该标签的素材不会被删除，仅删除该标签",…onClick:async()=>{let a=await (0,i.Ei)({tagIDs:e.tagId});(0,n.Z)(a)?…success…:…danger("删除失败，请稍后重试")}`
//     — so `tagIDs` is a LIST of the rows' `tagId` values exactly as the list answer carries them; the page calls it a success when the answer's `data` is EMPTY
//     (`(0,n.Z)` is lodash isEmpty, module 59574): it reads nothing else from the answer, and anything in `data` is, to the page, a failure of unknown shape;
//   - the batch 「删除」 (checkbox selection): index~19 @18585 `title:"确认要删除该标签吗？",body:`已选择 ${t.value.length} 个标签，…`…(0,v.Ei)({tagIDs:t.value})`;
//     the selection is the rows' `id`, which the page sets to `e.tagId` (@18288 `w.value.list=(t||[]).map(e=>({...e,id:e.tagId}))`); the table takes 10, 20 or 50
//     rows a page, so 50 tags is the most one selection holds (the `maxTargets` here);
//   - the listing the names are resolved from and read back with: the tag list request (`qianchuan material-tags`, all pages), rows { tagId, tagName, createTime }
//     as the columns read them (index~101 @14039: `dataProp:"tagName"`, `createTime` as unix seconds, `tagId`).
//
// A NAME WITH A COMMA CANNOT BE GIVEN: `--name a,b` is the tags "a" and "b". A tag whose name really is "a,b" (the page allows it; `material-tag-create` refuses to make one) is
// therefore out of this command's reach — and it must not be confused with the two: when the library holds a tag whose NAME is the comma-joined text of consecutive entries of
// `--name`, those entries are BLOCKED (nothing is sent for them, in a preview too: the reason says so). This run cannot tell whether one tag or several were meant, and a delete
// cannot be undone. Entries outside such a run, one tag at a time, and a run that is no tag's name are not held back.
//
// STATE and READ-BACK: a tag is found by its exact `tagName` in the library; a name that is not in a library read to its end is "not found" (nothing is sent for
// it); one not found in a library read only in part is blocked. After the write the library is read again: the tag is GONE when a library read to its end no longer
// has a row with that name; one that is still there reads its `tagId` (the same one after every read: the write did not show). An answer whose `data` is not empty
// cannot be tied to any tag: every target is INDETERMINATE until the read-back has spoken. The page waits 2 s before it refreshes its list, so a read-back at once may still
// show the tag: while ANY asked tag is still there under the tagId the plan read before the write, the library is read again after 2.5 s, 4 s and 6 s (read-back.mjs, patientVerify).
// READS ONLY: the delete is never repeated and nothing else is sent. Not waited for: a delete the platform REFUSED (nothing was applied), a tag the read could not judge (see below:
// it has no entry in the read-back), and a tag seen under another tagId or gone. When more than one read was needed the result says how many (`readBack.reads`); a run that needed
// one read prints nothing more than it always did (the real delete of 2026-10-01 needed one read). A tag that is still there after the last read is not confirmed gone, and the run ends as it would after one read-back that showed it there:
// ACCEPTED_UNVERIFIED after a clean answer, INDETERMINATE when the answer was lost or unusable (an empty body, or a `data` that is not empty), FAILED after a refusal. Read the library again
// before acting.
// A library whose pages REPEAT a row (its order is not stable) has not been read to its end however its total reads — a tag missing from
// it is not proven gone — and one read only in part (this command reads at most 1000 tags) proves nothing either: the result's `readBack` says how far it read (`cut: true`
// when it did not reach a clean end and a tag was not judged) and `readBackNote` why the generic "re-read did not return this target" says nothing about the delete. That library is
// not waited for either (it cannot show the tag gone); a tag that IS seen in it, still there, is waited for like any other.
// Not seen: the type of tagId (not recorded), the answer of a failed delete, a tag that is attached to materials, the HTTP form.

import { usageError } from '../../errors.mjs';
import { TRANSPORT_OPTIONS } from '../../transports.mjs';
import { SITES } from '../../sites.mjs';
import { WRITE_HELP, WRITE_OPTIONS, finishWrite, identityAdvice, makeWriteTransport } from '../../write-command.mjs';
import { parseWriteResponse, runWritePlan, sendWrite, writeAttempts } from '../../write-plan.mjs';
import { ACCOUNT_HELP, ACCOUNT_OPTIONS, checkAccountOption, mismatch, qianchuanContext } from './common.mjs';
import { MAX_PAGE_SIZE } from './material-tags.mjs';
import { WRITE_TAIL_HELP, WRITE_TRANSPORT_HELP, buildCall, checkOutOption, maskingNote, postParts, readTagLibrary, shapeOf } from './material-write-common.mjs';
import { patientVerify, watchRefusal } from './read-back.mjs';

export const PATH = '/ad/api/tool/v1/tag-library/delete-material-tags';
/** The most tags one selection of the 标签管理 table holds (its largest page size). */
export const MAX_TAGS = 50;
const SCAN = Object.freeze({ pageSize: MAX_PAGE_SIZE, maxPages: 10 });
/** The plan's matcher for a delete: the requested state is ABSENCE — a re-read that reports a value (the tag's id) is never it. */
const isGone = (value) => value === null || value === undefined;
/** What the plan compares after the write: null for a tag the read-back shows gone, else the tagId it still carries. */
const readValue = (row) => (row === null ? null : row.tagId);
/**
 * "Still before" for a delete — what the read-back waits for (see READ-BACK in the header): the tag is still in the library under the tagId the plan read before the write (`current`).
 * `row` is undefined for a tag the read could not judge (not in a library that was not read to its end): it has no entry in the read-back, so it is not waited for. A tag that is there under
 * ANOTHER id is not the state from before, and one that is gone is the change: neither is waited for.
 */
export const stillThere = (plan, row) => row !== undefined && row !== null && readValue(row) === plan.current;

export const options = {
    name: { type: 'string' }, 'tag-id': { type: 'string' },
    ...ACCOUNT_OPTIONS, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy qianchuan material-tag-delete — delete tags from the account's 素材标签 library (WRITE: a preview unless --execute)

Drives the 标签管理 page's 「删除」 and its batch delete (创意 › 素材管理 › 标签管理): delete-material-tags. The platform deletes the tag; in the page's own words
"已使用该标签的素材不会被删除，仅删除该标签" (materials that used the tag are not deleted, only the tag). THIS CANNOT BE UNDONE by this tool (no restore): a tag made again with
the same name (qianchuan material-tag-create) is a new tag, and whether materials that carried the deleted one show it again has not been seen.

  --name <n>[,<n>…]    the tags' names, exactly as in the library (at most ${MAX_TAGS}, separated by commas: a name with a comma cannot be given). Required. If the library holds a
                       tag whose name is the comma-joined text of consecutive entries (a tag named "a,b" next to "a" and "b"), those entries are blocked: this run cannot tell
                       which was meant, and a delete cannot be undone (name one tag at a time, or delete the comma-named tag in the page).
  --tag-id <id>[,<id>…]  (optional) the tag ids the preview showed, one per name and in the same order: a tag that reads another id now is not deleted (STATE_CONFLICT)
${ACCOUNT_HELP}${WRITE_HELP}  --no-open            do not open a background tab when no 千川 tab is open
${WRITE_TRANSPORT_HELP}  --out <file>         write the JSON result to a file (checked before anything is made)

One request per run, exactly what the 标签管理 page sends: POST ${PATH} { tagIDs: [tagId, …], aavid } — the tagId of each row as the tag list carries it. Each
name is looked up in the library (read to its end, at most 1000 tags): one that is not there is not sent ("not found"); one not found in a library that was read
only in part is blocked. Afterwards the library is read again and each tag is judged by it: gone = VERIFIED_SUCCESS (the platform answered cleanly) or
OBSERVED_DESIRED_STATE; still there = ACCEPTED_UNVERIFIED after a clean answer, INDETERMINATE when the answer was lost or unusable (a non-empty data is one), FAILED after a refusal.
The page waits 2 s before it refreshes its list, so while any tag is still there under the id read before the write, the
library is read again after 2.5 s, 4 s and 6 s: reads only, the delete is never repeated, and a delete the platform refused is not waited for. When more than one read was needed the
result says how many (readBack.reads). The real delete of 2026-10-01 needed one read. A tag that is still there after the last read may be gone a moment later: read qianchuan material-tags again before acting.
The platform's answer carries nothing per tag (the page calls it a success when data is empty); a non-empty data cannot be
tied to a tag, so every target is INDETERMINATE until the read-back shows it. A library whose pages repeat rows, or that this command could not read to its end (at most
${MAX_PAGE_SIZE * SCAN.maxPages} tags), does not show a tag gone: the result's readBack says how far the read-back read (cut: true) and readBackNote why. A digit run of six or more
in a name is hidden as <digits> in the printed request.
Really run twice: on 2026-09-30 in the first acceptance run (an empty test tag, VERIFIED_SUCCESS) and on 2026-10-01 in the second acceptance batch (the tag dy-验收-1001, made by that batch, deleted — VERIFIED_SUCCESS after
one read); no material carried either tag then. The request that was sent on 2026-10-01 and the shape of the answer (an empty data) were recorded by the command (evidence grade A, masked): the source header lists them.
Not seen yet: the type of tagId, the answer of a failed delete, a tag that is attached to materials, the HTTP form.
${WRITE_TAIL_HELP}`;

/** lodash's isEmpty for the answers this endpoint could carry: nothing, an empty list or an empty object. Anything else is NOT empty (a scalar included: unknown to the page's reading, and not a clean answer here). */
function isEmptyData(v) {
    if (v === undefined || v === null) return true;
    if (Array.isArray(v)) return v.length === 0;
    return typeof v === 'object' && Object.keys(v).length === 0;
}

/**
 * What the platform answered, in the structure runWritePlan attributes from. The page reads only whether the answer's `data` is empty, so nothing is ever
 * attributed to a tag from it: an empty `data` is an acknowledgement of the batch (each target ACCEPTED_UNVERIFIED until it is read back), anything else is
 * an answer nobody can read per tag (untrustworthy: every target INDETERMINATE).
 */
export function parseDeleteTagsAnswer(data, parseOptions) {
    const parsed = parseWriteResponse({}, parseOptions);
    if (isEmptyData(parseOptions.envelope?.data)) return parsed;
    return { ...parsed, anomalies: [...parsed.anomalies, 'the answer\'s data is not empty (the page reads that as a failed delete) and nothing in it can be tied to a tag'], trustworthy: false };
}

/** A comma-separated list of texts (names or ids): non-empty entries only, no duplicates, at most `max`. */
function parseList(text, name, { max, pattern = null }) {
    if (typeof text !== 'string' || text === '') throw usageError(`--${name} is required`);
    const items = text.split(',');
    if (items.some((s) => s === '')) throw usageError(`--${name}: an empty entry (a comma at an end, or two in a row); a name with a comma cannot be given`);
    if (new Set(items).size !== items.length) throw usageError(`--${name} names the same entry twice`);
    if (items.length > max) throw usageError(`--${name} names ${items.length} entries; this delete takes at most ${max} at a time`);
    if (pattern) for (const s of items) if (!pattern.test(s)) throw usageError(`--${name}: "${s.slice(0, 40)}" is not a tag id`);
    return items;
}

/**
 * The library as it reads now (every page up to the scan bound): rows with a text tagName, the platform's total, whether it was read to its end (a library whose pages repeat
 * rows was not) and how many rows came twice.
 */
function readLibrary(t, account) {
    return readTagLibrary(t, account, SCAN);
}

/** What a read-back library covered, for the result; `notReturned` is how many of the tags asked about it could not judge. `cut`: it did not reach a clean end and some tag was not judged. */
function readBackOf(again, notReturned) {
    const cut = !again.complete && notReturned > 0;
    const readBack = { complete: again.complete, returned: again.returned, total: again.total, pages: again.pages, notReturned, cut, ...(again.repeated > 0 ? { repeatedRows: again.repeated } : {}) };
    if (!cut) return { readBack, note: undefined };
    const pages = `${again.pages} page${again.pages === 1 ? '' : 's'}`;
    const note = again.repeated > 0
        ? `the read-back library repeated ${again.repeated} row(s) (its pages shifted while they were read), so it cannot show a tag gone: read it again with qianchuan material-tags before acting`
        : `the read-back library was cut (${again.returned} of ${again.total ?? 'an unknown number of'} tags, ${pages}) without reaching its end, so a tag missing from it is not proven gone: `
            + `read it again with qianchuan material-tags (this command reads at most ${MAX_PAGE_SIZE * SCAN.maxPages} tags)`;
    return { readBack, note };
}

/** Why a name is not among the rows of a library that was not read to its end: the bound, or pages that repeated rows (reading on would not settle it). */
function incompleteReason(library, name) {
    const of = `${library.returned} of ${library.total ?? 'an unknown number of'} tags read (${library.pages} page(s))`;
    return library.repeated > 0
        ? `tag "${name}" was not among the ${of}; the library repeated ${library.repeated} row(s) (its pages shifted while they were read), so it was not read to its end`
        : `tag "${name}" was not among the ${of}; the library was not read to its end`;
}

/**
 * The entries of `--name` that a library tag with a comma in its name makes ambiguous: its name is the comma-joined text of a run of two or more consecutive entries (the
 * tag "a,b" and `--name a,b`). Index → the tag name that the run spells. Empty when no library tag carries a comma (the common case).
 * @returns {Map<number, {joined: string, run: string[]}>}
 */
export function ambiguousEntries(names, library) {
    const commaNames = new Set(library.rows.map((r) => r.tagName).filter((n) => n.includes(',')));
    const out = new Map();
    if (commaNames.size === 0) return out;
    for (let i = 0; i < names.length; i += 1) {
        for (let j = i + 1; j < names.length; j += 1) {
            const run = names.slice(i, j + 1);
            const joined = run.join(',');
            if (!commaNames.has(joined)) continue;
            for (let k = i; k <= j; k += 1) if (!out.has(k)) out.set(k, { joined, run });
        }
    }
    return out;
}

/** Why an entry is held back although its tag was found (see ambiguousEntries): the comma-named tag it may have been meant to spell. */
function ambiguityReason({ joined, run }) {
    const quoted = run.map((n) => `"${n.slice(0, 20)}"`);
    const spelled = quoted.length === 2 ? `${quoted[0]} and ${quoted[1]}` : `${quoted.slice(0, -1).join(', ')} and ${quoted.at(-1)}`;
    return `the library also holds a tag NAMED "${joined.slice(0, 40)}" (--name reads a comma as a separator, so this run cannot tell whether that one tag or the tags ${spelled} were meant); a delete cannot be undone — `
        + 'name one tag at a time, or delete the comma-named tag in the page';
}

/** The library row named `name`: the row, or null. The same name twice is SCHEMA_MISMATCH: a tag could not be told from its twin. */
function rowNamed(library, name) {
    const hits = library.rows.filter((r) => r.tagName === name);
    if (hits.length > 1) throw mismatch('素材标签', `the library shows the tag "${name.slice(0, 20)}" ${hits.length} times`);
    return hits[0] ?? null;
}

/** The tagId of a library row as the platform sent it: a non-empty text, or a whole number JSON could carry exactly. Anything else cannot be sent back. */
function tagIdOf(row, name) {
    const v = row.tagId;
    if (typeof v === 'string' && v !== '') return v;
    if (typeof v === 'number' && Number.isInteger(v)) {
        if (!Number.isSafeInteger(v)) throw mismatch('素材标签', `the tag "${name.slice(0, 20)}": "tagId" is a number too large to be read exactly (ids above 2^53 are rounded when parsed)`);
        return v;
    }
    throw mismatch('素材标签', `the tag "${name.slice(0, 20)}": "tagId" is missing or is neither text nor a whole number (the delete cannot name the tag)`);
}

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    // Every check of the arguments comes before a transport exists: nothing is opened, nothing is asked.
    checkAccountOption(opts);
    const names = parseList(opts.name, 'name', { max: MAX_TAGS });
    let approvedIds = null;
    if (opts['tag-id'] !== undefined) {
        approvedIds = parseList(opts['tag-id'], 'tag-id', { max: MAX_TAGS, pattern: /^[A-Za-z0-9_-]{1,64}$/ });
        if (approvedIds.length !== names.length) throw usageError(`--tag-id names ${approvedIds.length} ids for ${names.length} names: give one per name, in the same order`);
    }
    checkOutOption(opts);
    const t = await makeWriteTransport(site, opts, ctx);
    try {
        identityAdvice(opts, ctx, t);
        const account = await qianchuanContext(t, opts);
        const library = await readLibrary(t, account);
        // One re-read of the library serves every compare-and-set of the batch (they all run in the same moment, just before the send).
        let reread = null;
        const rereadLibrary = () => { reread ??= readLibrary(t, account); return reread; };
        const rows = new Map();
        const ambiguous = ambiguousEntries(names, library);
        const plans = names.map((name, i) => {
            const row = rowNamed(library, name);
            if (row === null) {
                return {
                    id: name, current: '(not found)', desired: 'deleted', matches: isGone,
                    ...(library.complete
                        ? { located: false, previewDetail: `tag "${name}" is not in the library (${library.returned} tags read); nothing is sent for it` }
                        : { blocked: incompleteReason(library, name) }),
                };
            }
            const tagId = tagIdOf(row, name);
            rows.set(name, { tagId });
            return {
                id: name, current: String(tagId), desired: 'deleted', matches: isGone,
                approvedCurrent: approvedIds === null ? undefined : approvedIds[i],
                conflictCheck: async () => {
                    const again = rowNamed(await rereadLibrary(), name);
                    return again === null ? null : String(tagIdOf(again, name));
                },
                // A previewDetail would hide the reason of a blocked target: only a target that goes carries one.
                ...(ambiguous.has(i) ? { blocked: ambiguityReason(ambiguous.get(i)) } : { previewDetail: `will delete the tag "${name}" (tagId ${String(tagId)})` }),
            };
        });
        const request = (accepted) => postParts(account, PATH, { tagIDs: accepted.map((p) => rows.get(p.id).tagId) });
        const answers = []; // the structure (never the values) of the answer, for the result
        let lastReadBack = null; // the last read-back library: what it covered, and how many of the asked tags it could not judge
        let reads = 0; // how many times the library was read to judge the write (0: no read-back was made)
        // Whether the platform REFUSED the write (nothing was applied) is remembered for the read-back: a refusal is not waited for, every other end of the send is (READ-BACK, see the header).
        const sending = watchRefusal(async (accepted) => { const sent = await sendWrite(t, site, buildCall(request(accepted))); answers.push(shapeOf(sent.envelope)); return sent; });
        const outcome = await runWritePlan({
            execute: opts.execute, plans, idKind: 'tagName', endpointName: 'delete-material-tags',
            // The id the PLATFORM uses for a tag is its tagId (a plan is keyed by the name): it is a target's id, so the printed request shows it.
            platformIdOf: (id) => (rows.has(id) ? String(rows.get(id).tagId) : id),
            attempts: () => writeAttempts(t),
            describeRequest: request,
            send: sending.send,
            parse: parseDeleteTagsAnswer,
            // The library, read again — after the waits, while an asked tag is still there under the id it had (reads only, the delete is never repeated): a tag is GONE only in a
            // library read to its end; one that is still there reads its tagId. The result speaks for the LAST read; a read that failed leaves nothing of its own.
            verify: patientVerify(async (asked) => {
                lastReadBack = null;
                const again = await readLibrary(t, account);
                const map = new Map();
                for (const p of asked) {
                    const row = rowNamed(again, p.id);
                    if (row !== null) map.set(p.id, { tagId: String(tagIdOf(row, p.id)) });
                    else if (again.complete) map.set(p.id, null);
                }
                lastReadBack = readBackOf(again, asked.filter((p) => !map.has(p.id)).length);
                return map;
            }, stillThere, { pause: ctx.sleep, refused: () => sending.flag.refused, onReads: (n) => { reads = n; } }),
            readValue,
            restorable: false, maxTargets: MAX_TAGS,
        });
        if (lastReadBack?.note !== undefined) ctx.note?.(`note: ${lastReadBack.note}`);
        return finishWrite({
            site, command: 'material-tag-delete', execute: opts.execute, run: outcome, ctx,
            extra: {
                tags: names.map((name) => ({ name, tagId: rows.has(name) ? String(rows.get(name).tagId) : null, found: rows.has(name) })),
                library: { total: library.total, returned: library.returned, complete: library.complete, pages: library.pages, ...(library.repeated > 0 ? { repeatedRows: library.repeated } : {}) },
                // `reads` only when the read-back was repeated (a tag was still there at once): a run that needed one read prints what it always did
                ...(lastReadBack === null ? {} : { readBack: { ...lastReadBack.readBack, ...(reads > 1 ? { reads } : {}) } }),
                ...(lastReadBack?.note === undefined ? {} : { readBackNote: lastReadBack.note }),
                ...(answers.length ? { answerShape: answers[0] } : {}),
                undo: 'none: a tag made again with the same name (qianchuan material-tag-create) is a new tag; whether materials that carried the deleted one show it again has not been seen',
                ...(maskingNote(...names) === undefined ? {} : { requestMasking: maskingNote(...names) }),
            },
        });
    } finally {
        t.close();
    }
}
