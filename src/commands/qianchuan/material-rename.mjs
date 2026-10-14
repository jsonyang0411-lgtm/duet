// `qianchuan material-rename` (WRITE: a preview unless --execute): rename one video, one image or one 图文 of the account's 素材库 (QC-10), the way the
// 素材库 detail drawer's pencil does.
//
// AVAILABILITY, in the four levels: (1) registered and previewable — yes; (2) the execution path is implemented and verified OFFLINE against a fake platform that answers only in shapes the page's code reads;
// (3) real execution authorized — per batch only, never standing: the operator approved the second acceptance batch (acceptance run 2, tools/acceptance-qc-run2.mjs, 2026-10-01: objects the run made itself, named
// 「DY验收…」, all removed by it), and any other real run needs a new written agreement (object, change, way back), as every write does; (4) really executed and read back — YES, once, in that batch (invocation 4 of the batch's eleven, in start order;
// identity MATCH): an image that the batch had uploaded itself, renamed (`--type image --id <the image> --from <its name> --to <a new name>`), ONE write — ACCEPTED_UNVERIFIED: the rename was applied, but the read-back
// made at once still showed the old name; an independent read later showed the new name (see STATE and READ-BACK below). The patient read-back was added after that run and has NOT been run on the real platform
// since. A video and an atlas were never renamed for real.
// EVIDENCE: the request is built from the page's own front-end code (grade B, cited below). For an IMAGE the real run recorded, through the command's own record, the request that was sent and the SHAPE of the
// answer (grade A, masked): POST update-image-info with `images_update_list: [{ image_uri, file_name, skip_empty_tags }]` (+ `aavid`; the image had no tags then, so none were sent), answered with data.results,
// a list of 1 (`materialId`, `statusCode`). The video and atlas forms stand on the page's code alone. The 图文 list this command reads (before and after) answered on the real account in the atlas run of the same batch
// (its rows carry an `images` list of `webUri` entries; the name was compared), but no atlas was renamed, so the atlas form is still the least evidenced of the three (see material-state.mjs).
//
// THE REQUEST, as the page's own front-end code builds it (bundle store qianchuan, `…/qc_main_mono/tools/static/js/`, read 2026-09-29):
//   POST /ad/api/tool/v1/material/update-video-info    Content-Type: application/json
//        body { "video_update_list": [ { "video_id": <row.itemId>, "file_name": <new name>, "skip_empty_tags": false, "tags": <row.tags> } ], "aavid" }
//   POST /ad/api/tool/v1/material/update-image-info    Content-Type: application/json
//        body { "images_update_list": [ { "image_uri": <row.imageUris[0]>, "file_name": <new name>, "skip_empty_tags": false, "tags": <row.tags> } ], "aavid" }
//   POST /ad/api/tool/v1/material/update-atlas-info    Content-Type: application/json
//        body { "carousel_update_list": [ { "material_id": <row.materialId>, "file_name": <new name>, "tags": <row.tags> } ], "aavid" }   (no skip_empty_tags)
//   query aavid, gfversion (the axios request interceptor, 公共请求层 index~89.4feef388.js @7294); `aavid` in the body is written by the
//   `tk` helper (index~89 @11683). One element per request: that is all the page ever sends for a rename, so that is all this command sends.
// Citations:
//   - the three builders: 素材页 index~22.57a197b6.js @16574
//       `request:async()=>(0,y.g9)([{video_id:S.value.itemId,file_name:$.value,skip_empty_tags:!1,tags:S.value.tags}])` (video),
//       `(0,y.vG)([{image_uri:…imageUris?.[0],file_name:$.value,skip_empty_tags:!1,tags:S.value.tags}])` (image) and, @16984,
//       `request:async()=>(0,y.M$)([{material_id:S.value.materialId,file_name:$.value,tags:S.value.tags}])` (图文); the same three sit in the row-level material-info
//     component (same file @22884 `D=…{video_id:e.info.itemId,file_name:x.value,skip_empty_tags:!1,tags:e.info.tags}…{image_uri:…e.info.imageUris…[0],…}…{material_id:e.info.materialId,…}`),
//     where `e.info` IS the listing row — so the ids and `tags` come straight from the row this command reads;
//   - the paths and the list keys: 接口表 index~100.a8a2bbe6.js @31072-31435
//       `c=e=>(0,i.tk)("/ad/api/tool/v1/material/update-video-info","POST",{video_update_list:e})`, `m=…update-image-info…{images_update_list:e}`,
//       `v=e=>(0,i.tk)("/ad/api/tool/v1/material/update-atlas-info","POST",{carousel_update_list:e})`;
//   - which answer field is the NAME: a video's table row is `{…e,id:e.itemId,fileName:e.title}` (index~19.38bc54e1.js @30298), an image row and an atlas
//     row are the raw row whose `fileName` is the name — so the read-back compares `title` (video) and `fileName` (image, 图文);
//   - the input limit: the rename input has `maxLength:50` (index~22 @21196 and @26335), which is checked here as a length of at most 50 for
//     a name TYPED with --to. It is the input widget's limit, not a validation of the request: the handler (`q`) sends whatever the
//     input holds, an empty name and an untouched original name longer than 50 included. So an agreement — the caller's written approval,
//     and the shape of a restore — is not limited (the way back to a 60-character original name must be writable), and the platform decides;
//   - the answer: the page reads `status_code` only (0 = "标题修改成功，2s 后将自动刷新") — so nothing is attributed to the target from `data`
//     and the read-back decides. (For an image, the answer's data was seen on 2026-10-01: `results`, a list of 1 with `materialId` and `statusCode`; this command still attributes
//     nothing from it. A video's and an atlas's answer were not seen.)
// `tags` is handed back exactly as the row carried it (absent when it was absent), because `skip_empty_tags: false` may mean "an empty
// tags list clears the tags": this command never sends a tags value the row did not have. A listing answer with tags in it was seen once, on 2026-10-01 (an image row, after material-tags-set): a row without tags has
// no `tags` key at all and a tagged row carries `tags: ["<tag name>"]` (names, not ids); for video and atlas rows that is not known. The command's treatment is unchanged: a row WITHOUT a `tags` key is renamed
// without tags (as the page's own request would for that row), and what the platform does with a tagged material's tags when a rename carries none has not been seen (the one real rename was of an untagged image) —
// a run that is about to send such a rename says so once, in a preview as well (stderr, and `tagsKeyNote` in the result: what has been seen of tags in a listing — that one image row —
// and that what the platform does with a tagged material's tags then is not known).
//
// RESTORE: the run's `restore` is { targetId, to: <the name it read>, from: <the new name> }, written as an agreement with "id" for the
// same command. Two names have no usable restore entry: a name written in parentheses (the write base reads `(…)` as "no value" — its
// spelling of an unknown state — so it keeps no entry: this command says so in `restoreNote`), and — for the flag path only — an empty
// one; an agreement takes an empty "to" (the way back to a nameless material) together with the approved current name ("from").
//
// STATE and READ-BACK: the same listing `qianchuan materials` (or `material-atlases`) reads, until the material is found (material-state.mjs). The listing lags behind a
// write — the page itself waits 2 s before it refreshes its own list, and the real run of this command on record (2026-10-01, an image) was applied while the read-back made at
// once still showed the previous name, ACCEPTED_UNVERIFIED, though the library showed the new name when it was read again. So a read-back that still shows the name from BEFORE the
// write is read again after 2.5 s, 4 s and 6 s (read-back.mjs patientVerify; READS ONLY — the rename is never repeated, and one the platform REFUSED, which applied nothing, is
// not waited for). A read-back that shows the requested name, or any other name, or could not judge the material (it is not among the rows read), ends it at once. A material
// found in a window that did not reach the end of the listing IS judged (the walk stops at the material, so in a library of more than one page the window does not reach the end
// unless the material is on the last page); only one missing from the rows read is not. The result's readBack says how many reads it took (`reads`, only when it took more than
// one). A name that still reads as before after the last wait ends ACCEPTED_UNVERIFIED when the platform acknowledged the rename, and INDETERMINATE when its answer was lost, empty
// or unreadable (the write may not have applied): either way, read the material again (`qianchuan material-detail`) before acting. Units: none. Not seen: a rename of a tagged material, a name
// the platform refuses, several elements in one request, the HTTP form, a video or an atlas renamed, the patient read-back against the real platform.

import { positiveInt } from '../../args.mjs';
import { usageError } from '../../errors.mjs';
import { TRANSPORT_OPTIONS } from '../../transports.mjs';
import { SITES } from '../../sites.mjs';
import {
    AGREEMENT_HELP, AGREEMENT_OPTIONS, WRITE_HELP, WRITE_OPTIONS, finishWrite, identityAdvice, makeWriteTransport, mapLimit, parseIdList, readAgreement,
} from '../../write-command.mjs';
import { parseWriteResponse, runWritePlan, sendWrite, writeAttempts } from '../../write-plan.mjs';
import { ACCOUNT_HELP, ACCOUNT_OPTIONS, checkAccountOption, qianchuanContext } from './common.mjs';
import { MATERIAL_TYPES, MAX_PAGE_SIZE, absentFromListing, findMaterial, materialFacts, readBackReport } from './material-state.mjs';
import { audioTypeRefusal } from './audio-library.mjs';
import { RESTORE_HELP, WRITE_TAIL_HELP, WRITE_TRANSPORT_HELP, buildCall, checkOutOption, maskingNote, postParts, shapeOf } from './material-write-common.mjs';
import { patientVerify, watchRefusal } from './read-back.mjs';

/** The write endpoint, the list key and the id key of each material type (the paths of the page's own API wrappers); a 图文 element has no skip_empty_tags. */
export const WRITES = Object.freeze({
    video: { path: '/ad/api/tool/v1/material/update-video-info', listKey: 'video_update_list', idKey: 'video_id', skipEmptyTags: true },
    image: { path: '/ad/api/tool/v1/material/update-image-info', listKey: 'images_update_list', idKey: 'image_uri', skipEmptyTags: true },
    atlas: { path: '/ad/api/tool/v1/material/update-atlas-info', listKey: 'carousel_update_list', idKey: 'material_id', skipEmptyTags: false },
});
/** The rename input's own limit (`maxLength:50`): applied to a name typed with --to, not to an agreement (see targetOf). */
export const MAX_NAME_LENGTH = 50;
/** The write base's own test for "this is not a value" (an unknown state is spelled `(…)`): a name written that way keeps no restore entry. */
const READS_AS_NO_VALUE = /^\(.*\)$/;

export const options = {
    type: { type: 'string' }, id: { type: 'string' }, to: { type: 'string' }, from: { type: 'string' },
    'page-size': { type: 'string' }, 'max-pages': { type: 'string' },
    ...AGREEMENT_OPTIONS, ...ACCOUNT_OPTIONS, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy qianchuan material-rename — rename one video, image or 图文 of the account's 素材库 (WRITE: a preview unless --execute)

Drives the 素材库 detail drawer's rename (the pencil beside the title, on the 视频库 / 图片库 / 图文库 pages): update-video-info / update-image-info /
update-atlas-info. The platform changes the material's name (a video's title; an image's or an atlas's fileName) and nothing else.

  --type <t>           video | image | atlas (required; atlas = 图文)
  --id <materialId>    the material's id (digits; ONE per run) — the "materialId" of a row of qianchuan materials / material-atlases / material-detail
  --to <name>          the new name (at most ${MAX_NAME_LENGTH} characters, the limit of the page's rename input, for a name typed with --to; an agreement is not limited)
  --from <name>        (optional) the name the material is approved to have NOW: one that reads otherwise is not written
${AGREEMENT_HELP}  --page-size <n>      rows per listing request when finding the material (default ${MAX_PAGE_SIZE}, at most ${MAX_PAGE_SIZE})
  --max-pages <n>      look through at most this many listing pages (default 10), before the rename and again for every read of the read-back
${ACCOUNT_HELP}${WRITE_HELP}  --no-open            do not open a background tab when no 千川 tab is open
${WRITE_TRANSPORT_HELP}  --out <file>         write the JSON result to a file (checked before anything is made)

One request per run, one element in it, exactly what the 素材库 detail drawer sends: POST /ad/api/tool/v1/material/update-video-info
{ video_update_list: [{ video_id, file_name, skip_empty_tags: false, tags }] } (image: update-image-info, images_update_list, image_uri; 图文: update-atlas-info,
carousel_update_list, material_id, no skip_empty_tags). The tags are handed back as the material carried them (none when it had none). The name a video shows
is its "title" in the listing, an image's or an atlas's is its "fileName". The page refreshes its own list 2 s after a rename, and the listing lags behind the write: a
read-back that still shows the previous name is read again after 2.5 s, 4 s and 6 s (reads only: the rename is never repeated, and a rename the platform refused is not waited
for); one that shows the new name, or any other name, ends at once, and the result's readBack says how many reads it took ("reads", when more than one). A name that still
reads as before after the last wait ends ACCEPTED_UNVERIFIED when the platform acknowledged the rename, INDETERMINATE when its answer was lost or unreadable (the write may
not have applied): read it again with qianchuan material-detail. The material is found by reading listing pages (newest
first); one that is not in the pages read is not written ("not found"). A name written in parentheses has no restore entry (the write base reads such
a value as "no value"): the run says so in "restoreNote". A digit run of six or more in a name is hidden as <digits> in the printed request
(the result says so in "requestMasking"); the request that is sent carries the name as given.
The 图文 listing this reads answered on the real account on 2026-10-01 (rows with an images list of webUri entries); an answer of another shape ends the run before any write.
A row without a tags key is renamed without tags, as the page's own request would (an image row without tags has no tags key and a tagged one carries tags: [names], seen on 2026-10-01; not known for video and
atlas rows); the run says so once (tagsKeyNote).
The result's readBack says how far the read-back listing read: one that was cut at --max-pages before it found the material (cut: true) proves nothing about the
rename — raise --max-pages, or read it again with qianchuan material-detail.
Really run once, on 2026-10-01 in the second acceptance batch: an image that batch had uploaded was renamed — applied, but the read-back made at once still showed the old name (ACCEPTED_UNVERIFIED), and the new name was
there when the library was read again later. The patient read-back above was added after that run and has not been run on the real platform since; a video and an atlas were never renamed for real.
${WRITE_TAIL_HELP}${RESTORE_HELP}`;

/** What a rename that goes out says about a row that carries no `tags` key (see the header). */
const TAGS_KEY_NOTE = 'the listing row carries no "tags" key (an image row with tags was seen on 2026-10-01, carrying tags: [names]; nothing is known for video and atlas rows): '
    + 'the rename request carries no tags either (as the page\'s own request would for this row), '
    + 'and whether the platform leaves the tags of a tagged material alone when a request carries none has not been seen; the read-back checks the tags only as far as the listing shows them';

/**
 * The one target of this run: { id, to, from }. Every problem is a usage error raised before anything is made. A name is text.
 * With --to it must be given and at most 50 characters (what the page's rename input takes); in an agreement — the caller's written
 * approval, and the shape of a restore — any text goes: an original name longer than 50 characters, or none at all (the way back to a
 * nameless material, which needs the approved current name beside it), must be writable, and the platform decides.
 */
export function targetOf(opts) {
    // the saved page code has no request to read, rename, tag or delete one audio: refused first, in words (audio-library.mjs)
    if (opts.type === 'audio') throw audioTypeRefusal('material-rename');
    if (opts.type === undefined || !MATERIAL_TYPES.includes(opts.type)) throw usageError('--type must be video, image or atlas');
    const text = (value, what) => {
        if (typeof value !== 'string') throw usageError(`${what} must be text (a name)`);
        return value;
    };
    if (opts.agreement !== undefined) {
        if (opts.id !== undefined || opts.to !== undefined || opts.from !== undefined) throw usageError('give --agreement or --id/--to/--from, not both');
        const [agreed] = readAgreement(opts.agreement, { max: 1 });
        const to = text(agreed.to, `agreement target ${agreed.id}: "to"`);
        const from = agreed.from === null ? null : text(agreed.from, `agreement target ${agreed.id}: "from"`);
        if (to === '' && from === null) {
            throw usageError(`agreement target ${agreed.id}: an empty new name ("to": "") is accepted only with the approved current name ("from"): it is the way back to a nameless material, not a value to leave out`);
        }
        return { id: agreed.id, to, from };
    }
    if (opts.id === undefined || opts.id === '') throw usageError('--id is required (or --agreement)', 'The material id is the "materialId" of a row of qianchuan materials / material-atlases.');
    if (opts.to === undefined || opts.to === '') throw usageError('--to is required: the new name');
    const id = parseIdList(opts.id, { name: 'id', max: 1 })[0];
    const from = opts.from === undefined ? null : text(opts.from, '--from');
    if (opts.to.length > MAX_NAME_LENGTH) throw usageError(`the new name is ${opts.to.length} characters; the page's rename input takes at most ${MAX_NAME_LENGTH}`);
    return { id, to: opts.to, from };
}

/** The request body for one material's rename, exactly the page's: the list of one element, then `aavid` (added by postParts). */
export function bodyFor(facts, to) {
    if (typeof facts?.type !== 'string' || !Object.hasOwn(WRITES, facts.type)) throw new TypeError(`material-rename: no write for type "${String(facts?.type).slice(0, 40)}"`);
    const w = WRITES[facts.type];
    return {
        [w.listKey]: [{ [w.idKey]: facts.apiId, file_name: to, ...(w.skipEmptyTags ? { skip_empty_tags: false } : {}), ...(facts.hasTags ? { tags: facts.tags } : {}) }],
    };
}

/** What the read-back compares: the name, and the tags as text (a change in them is a side effect of the rename). */
const stateOf = (facts) => ({ name: facts.name, tags: facts.hasTags ? JSON.stringify(facts.tags) : null });

/**
 * Whether a read-back still shows the state from BEFORE the write, so that it is read again after a wait (read-back.mjs patientVerify): the name it read for the target is the one the plan
 * read before the write — and that is not the name asked for. The two names are compared as whole texts: a name that extends, contains or is contained in the one from before is another
 * name, and so is one that differs in case or in a space; how the name from before and the asked one lie next to each other does not matter (a rename that shortens the name, like one that
 * appends to it, is waited for while the listing still shows the old one). `observed` is undefined for a material the read-back could not judge (it is not among the rows read): waiting does
 * not help that, so it is not "still before". A material found in a window that did not reach the end of the listing IS judged (the walk stops at the material, so in a library of more than
 * one page the window does not reach the end unless the material is on the last page); only one missing from the rows read is not. A name that is the requested one, or any other, is not
 * "still before" either. The tags are not part of it: they are a watched field, not what the rename changes, and the listing that lags shows the row as it was as a whole.
 * @param {{current: string, desired: string}} plan the plan as the base hands it to verify
 * @param {{name: string}|undefined} observed what verify read for it (stateOf)
 */
export const stillBefore = (plan, observed) => observed !== undefined && observed.name === plan.current && observed.name !== plan.desired;

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    // Every check of the arguments comes before a transport exists: nothing is opened, nothing is asked.
    checkAccountOption(opts);
    const target = targetOf(opts);
    const pageSize = positiveInt(opts, 'page-size', MAX_PAGE_SIZE);
    if (pageSize > MAX_PAGE_SIZE) throw usageError(`--page-size must be at most ${MAX_PAGE_SIZE}`);
    const maxPages = positiveInt(opts, 'max-pages', 10);
    checkOutOption(opts);
    const { type } = opts;
    const t = await makeWriteTransport(site, opts, ctx);
    try {
        identityAdvice(opts, ctx, t);
        const account = await qianchuanContext(t, opts);
        const what = `素材 ${type} ${target.id}`;
        // The material as it reads now: the found row's facts, or why nothing can be written to it.
        const read = async () => {
            const found = await findMaterial(t, account, type, target.id, { pageSize, maxPages });
            return { found, facts: found.row === null ? null : materialFacts(found.row, type, what) };
        };
        let lastReadBack = null; // the last read-back listing: what it covered, and whether it judged the material
        const [first] = await mapLimit([target], read);
        const { found, facts } = first;
        const plans = [facts !== null
            ? {
                id: target.id, current: facts.name, desired: target.to, noChange: facts.name === target.to, facts,
                approvedCurrent: target.from ?? undefined,
                conflictCheck: async () => {
                    const again = await read();
                    return again.facts === null ? null : again.facts.name;
                },
                watched: stateOf(facts),
            }
            : { id: target.id, current: '(not found)', desired: target.to, facts: null, ...absentFromListing(found, type, target.id) }];
        const request = (accepted) => postParts(account, WRITES[type].path, bodyFor(accepted[0].facts, target.to));
        const answers = []; // the structure (never the values) of the answer, for the result
        // A rename the platform REFUSED applied nothing: the read-back is not repeated for it (watchRefusal remembers the refusal in `refusal.refused`).
        const { flag: refusal, send } = watchRefusal(async (accepted) => { const sent = await sendWrite(t, site, buildCall(request(accepted))); answers.push(shapeOf(sent.envelope)); return sent; });
        // One read of the read-back: the listing again until the material is found. The listing lags behind the write, so patientVerify repeats it after 2.5 s, 4 s and 6 s while the name
        // still reads as before (reads only: the rename is never sent again); `lastReadBack` is the last of these reads, the one the result reports, and `readBackReads` says how many there were.
        let readBackReads = 0;
        const readBackOnce = async (asked) => {
            const map = new Map();
            for (const p of asked) {
                const again = await read();
                lastReadBack = { read: again.found, notReturned: again.facts === null ? 1 : 0 };
                // facts is null only for a material that is not among the rows read; one the walk stopped at (a window that did not reach the end of a longer listing) has them
                if (again.facts !== null) map.set(p.id, stateOf(again.facts));
            }
            return map;
        };
        // A name in parentheses keeps no restore entry (the base reads it as "no value"): say so, before and after the write.
        const restoreNote = facts !== null && facts.name !== target.to && READS_AS_NO_VALUE.test(facts.name)
            ? `the name it reads now is written in parentheses, which the write base reads as "no value" (its spelling of an unknown state), so no restore entry is offered for it: the name is in currentValue, and the way back is a second run with --to <that name> --from <the new name> (an agreement for a name longer than ${MAX_NAME_LENGTH} characters)`
            : undefined;
        if (restoreNote !== undefined) ctx.note?.(`note: ${restoreNote}`);
        // A row with no `tags` key, and a rename that would really go out (the name changes, and the approved --from, if any, still holds): the request carries no tags — say
        // what is not known (a preview says it too).
        const wouldSend = facts !== null && facts.name !== target.to && (target.from === null || target.from === facts.name);
        const tagsKeyNote = wouldSend && !facts.hasTags ? TAGS_KEY_NOTE : undefined;
        if (tagsKeyNote !== undefined) ctx.note?.(`note: ${tagsKeyNote}`);
        const outcome = await runWritePlan({
            execute: opts.execute, plans, idKind: 'materialId', endpointName: WRITES[type].path.split('/').at(-1),
            attempts: () => writeAttempts(t),
            describeRequest: request,
            send,
            // The page reads status_code only: nothing in `data` is known, so nothing is attributed from it (the read-back decides).
            parse: (data, parseOptions) => parseWriteResponse({}, parseOptions),
            verify: patientVerify(readBackOnce, stillBefore, { pause: ctx.sleep, refused: () => refusal.refused, onReads: (n) => { readBackReads = n; } }),
            readValue: (row) => row.name,
            watchFields: ['tags'], expectFields: [],
            restorable: true, maxTargets: 1,
        });
        const report = lastReadBack === null ? null : readBackReport(lastReadBack.read, lastReadBack.notReturned, { maxPages });
        if (report?.note !== undefined) ctx.note?.(`note: ${report.note}`);
        return finishWrite({
            site, command: 'material-rename', execute: opts.execute, run: outcome, ctx,
            extra: {
                type, to: target.to,
                material: facts === null ? null : { id: target.id, name: facts.name, nameField: facts.nameField, hasTags: facts.hasTags },
                listing: { found: found.found, complete: found.complete, pagesRead: found.pagesRead, rowsRead: found.rowsRead, ...(found.repeated > 0 ? { repeatedRows: found.repeated } : {}) },
                ...(report === null ? {} : { readBack: { ...report.readBack, ...(readBackReads > 1 ? { reads: readBackReads } : {}) } }),
                ...(report?.note === undefined ? {} : { readBackNote: report.note }),
                ...(tagsKeyNote === undefined ? {} : { tagsKeyNote }),
                ...(answers.length ? { answerShape: answers[0] } : {}),
                ...(restoreNote === undefined ? {} : { restoreNote }),
                ...(maskingNote(target.to) === undefined ? {} : { requestMasking: maskingNote(target.to) }),
            },
        });
    } finally {
        t.close();
    }
}
