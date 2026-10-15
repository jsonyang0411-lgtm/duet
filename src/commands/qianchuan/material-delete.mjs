// `qianchuan material-delete` (WRITE: a preview unless --execute): delete videos, images or 图文 from the account's 素材库 (QC-10), the way the library pages' 「删除」
// does (one row's, or the batch's). THE PAGE'S OWN WORDS: "确认要删除该素材吗？ 删除后不影响已使用该视频的在投创意和计划，素材库中不再展示该视频" — after it the
// material is no longer listed in the library; creatives and plans that already use it are not affected. The platform's request is called UNBIND (`unbind-video`,
// `unbind-image`) for video and image and `delete-image-aggregate` for 图文: this command drives what the button drives, under the page's own name for it (删除), and
// says in its help what the request is called. THIS CANNOT BE UNDONE by this tool (`restorable: false`, no restore): the page has no way to bring a material back.
// The upload flow's `bind-video-to-owner` / `bind-image-to-owner` could re-attach a file that is still on the platform's side; that has not been seen and is not offered.
//
// AVAILABILITY, in the four levels: (1) registered and previewable — yes; (2) the execution path is implemented and verified OFFLINE against a fake platform that answers only in shapes the page's code reads or a real
// run showed; (3) real execution authorized — per batch only, never standing: the operator approved the second acceptance batch (acceptance run 2, tools/acceptance-qc-run2.mjs, 2026-10-01: objects the run made itself,
// all removed by it), and any other real run needs a new written agreement (the materials; there is no way back); (4) really executed and read back — YES for an atlas and for images, NOT for a video, in that batch
// (identity MATCH each time):
//   - atlas, invocation 6 of the batch's eleven, in start order: `--type atlas --id <the atlas> --from <its name>`, ONE write — VERIFIED_SUCCESS after 3 reads.
//   - image, invocations 6, 8 and 10 (three deletes, three writes): OBSERVED_DESIRED_STATE each — the image was gone in the read-back, but the answer could not be attributed to the material, because this command's parser
//     then read the image answer wrongly (see PARSE). The parser was corrected afterwards from a capture of the real answer (a passive `capture --with-values` on the same tab during invocation 10) and has NOT been run
//     on the real platform since. Two of the three image deletes belong to image 1: the second is a consequence of the resume mistake of the agent that drove the batch (Claude) in invocation 7 (the image was uploaded a second time, see
//     asset-upload-image.mjs), so that one write is among the 3 extra of the batch's 24 write requests (22 were planned, 21 needed) — all on tool-made objects of the approved name, all deleted.
//   A video delete was not run.
// EVIDENCE: the requests are built from the page's own front-end code (grade B, cited below). What the real runs recorded — the command's own record of the requests sent and of the SHAPE of the atlas answer, masked, and a passive capture of the
// image answer on the same tab — is grade A: atlas: POST delete-image-aggregate with the body key `materialIds` (+ `aavid`), answered with data.updateResults, a list of 1 (`statusCode`, a `carousel` object, one more list);
// image: GET unbind-image with the query `image_id_list=<uri>`, answered with data `{ successUris: { "<advertiser id>": ["<uri>"] }, failUris: {} }` — keyed by the ADVERTISER's id (the owner), with the uris in the lists
// (the page's code had suggested that the keys were the ids, and an intermediate guess, keys = materialId, was wrong too). Still unseen: a failure entry of failUris or of updateResults, the answer of a video delete (failList / successList), a refusal,
// a material used by a running plan, the HTTP form. A per-material attribution is made only from elements that are the id text itself (see PARSE).
//
// THE REQUESTS, as the page's own front-end code builds them (bundle store qianchuan, `…/qc_main_mono/tools/static/js/`, read 2026-09-29):
//   video  GET  /ad/api/creation/material/unbind-video?video_id_list=<itemId>[,<itemId>…]        (query: video_id_list, aavid, gfversion)
//   image  GET  /ad/api/creation/material/unbind-image?image_id_list=<imageUris[0]>[,…]          (query: image_id_list, aavid, gfversion)
//   图文   POST /ad/api/tool/agw/bff/delete-image-aggregate   Content-Type: application/json     body { "materialIds": [ <materialId>, … ], "aavid" }
// Citations:
//   - the wrappers: index~100.a8a2bbe6.js @33943 `$=e=>(0,i.tk)("/ad/api/creation/material/unbind-video","GET",e).then(e=>e&&e.data||{})`, @34386
//     `M=e=>(0,i.tk)("/ad/api/creation/material/unbind-image","GET",e)…` and @31072 `u=e=>(0,i.tk)("/ad/api/tool/agw/bff/delete-image-aggregate","POST",e).then(e=>e&&e.data||{})`
//     (`tk` puts a GET's data in the query and a POST's in the body with `aavid` last: index~89.4feef388.js @11300); export aliases lw / Yp / dH @29300;
//   - the 「删除」 of one row and the drawer: index~100 @4140 (module 6857) `video:{…request:async e=>{let{failList:t}=await (0,l.lw)({video_id_list:e.join(",")})||{};o((null==t?void 0:t.length)===0,…)}}`,
//     `image:{…let{failUris:t}=await (0,l.Yp)({image_id_list:e.join(",")})||{};o(0===Object.keys(t||{}).length,…)}`,
//     `atlas:{…let{updateResults:a}=await (0,l.dH)({materialIds:e})||{};o((null==a?void 0:…a[0]…statusCode)===0,…)}` and the confirm
//     `title:"确认要删除该素材吗？",body:`删除后不影响已使用该${n}的在投创意和计划，素材库中不再展示该${n}``; the ids the rows pass: video `materialIds:[itemId]`,
//     image `materialIds:[imageUris[0]]` (index~101.e3ff06b5.js @17044 and @10506), atlas the row's `materialId`;
//   - the batch 「删除」: video index~19.38bc54e1.js @27019 `let{failList:a,successList:t}=await (0,D.lw)({video_id_list:er.value.join(",")})||{}`, with `er.value` the selected rows' `itemId`
//     (@25528 `er.value.includes(e.itemId)`); image @7286 `let{failUris:o,successUris:r}=await (0,D.Yp)({image_id_list:ea.value.join(",")})||{}`, with the selection holding
//     `imageUris[0]` (@5578 `ea.value.includes(…e.imageUris…[0])`); atlas index~17.75579972.js @53560 `let{updateResults:e}=await (0,V.dH)({materialIds:O.value})||{}` with `every(e=>e.statusCode===0)`.
//     The tables take 10, 20 or 50 rows a page, so 50 is the most one selection holds (the `maxTargets` here).
// What the page reads from an answer (the wrapper hands `data` over): video `failList` (a list; success iff its length is 0) and `successList`; image `failUris` and `successUris` (objects;
// success iff `failUris` has no keys; a missing one counts as none); 图文 `updateResults` (a list of { statusCode, … }; success iff every statusCode is 0). The page waits 2 s before it
// refreshes its list ("2s 后将自动刷新", "为避免数据延迟"), so a read-back made at once may still show the material: the read-back of this command is patient (STATE and READ-BACK, below).
//
// PARSE (what is attributed to a material from the answer): only what names the material by its request id. video: `failList` must be a list; an element that is a text is that id, and
// is a failure; the ids in `successList` are acknowledgements (an element is an id text, or an object holding lists of id texts, the real answer's form: see videoDoneIds). image: `failUris` / `successUris` are objects keyed by the ADVERTISER id whose values are LISTS of the uris (the first real answer, 2026-10-01:
// successUris { "<advertiser id>": ["<uri>"] }, failUris {}; the page's code reads only the keys of failUris): the uris in the lists are the ids, the keys are not (a failure has not been seen). 图文: an element of
// `updateResults` is about the material named by its own `materialId` (or, when the run has ONE target and the answer ONE element, about that target): statusCode 0 acknowledges, any other
// number fails it. Anything else — an element that is not an id text, a list that is not a list, an EMPTY `updateResults` (it names no material, and the page's own row-level reading,
// `updateResults[0].statusCode`, calls it a failed delete), an id that was not a target, a target that appears nowhere in an enumerating list — makes the
// whole answer untrustworthy (every target INDETERMINATE) and the read-back speaks: gone = OBSERVED_DESIRED_STATE. The real answers of an image delete and of an atlas delete are described above (the atlas element of 2026-10-01 carried a statusCode, a `carousel` object and one more list; with ONE target and ONE element it is
// the target's); that of a video delete (2026-10-14) was `failList` an empty list and `successList` a LIST OF ONE OBJECT with one key holding a list of one element (kinds only were recorded; the first run read the element
// as an id text, found none, and ended OBSERVED_DESIRED_STATE with the read-back showing the row gone).
//
// STATE and READ-BACK: the materials are found by reading the listing pages (material-state.mjs; a material that is not in the pages read is not sent: "not found" in a listing read to its end,
// blocked in one read only in part); the print shows each one's name before anything is sent. After the write the listing is read again (at most --max-pages pages): a material is GONE
// only in a listing that ENDED without it; one that is still there reads its name (ACCEPTED_UNVERIFIED / INDETERMINATE by the answer). A listing not read to its end proves nothing: the material
// is then "not returned" by the read-back — and the result says so (`readBack`: how far it read, `cut: true` when it did not reach its end and a material was
// not judged; `readBackNote`), because in a library of more than --max-pages pages of 50 a delete that DID happen reads as one that did not. A listing that
// repeats rows (it shifted while it was read) has not reached its end either. --from is the name a material is approved to have NOW: one that reads otherwise is not deleted —
// checked against the name read before, and again by ONE re-read of the listing just before the send that serves every target of the batch that carries a name (an agreement of
// 50 named targets costs one more scan of the listing, not fifty).
// THE READ-BACK IS PATIENT (read-back.mjs). The 千川 素材库 lists lag behind a write (the page itself waits 2 s before it refreshes its own; the first real runs of the image upload and of the rename,
// 2026-10-01, read back at once and were told the old state; the real deletes of the same day, an atlas and images, needed 3 reads each). So while a material of the batch that was sent is STILL LISTED, the read-back is repeated after
// 2.5 s, 4 s and 6 s (READ_BACK_WAITS_MS: at most four reads, each looking through the same at most --max-pages pages). READS ONLY: the delete is final and is never repeated, nothing else is sent.
// WHAT IS WAITED FOR is a material that is still listed, and nothing else. NOT waited for: a material the read shows gone (the change is visible); one the read could not judge (a listing that did not
// reach its end: waiting does not change that); one the delete's answer names as failed (the page reads failList / failUris / a statusCode other than 0 as a failure: it is listed because the platform
// said no, not because the list is slow — also when the same answer carries something unreadable: what it names is named); and every material of a delete the platform REFUSED (nothing was applied: the
// send's failure of kind 'refused'). The read-back therefore ends at once when no material is waited for, and goes ON while ANY is: a batch that mixes a material that is still listed with one that is
// gone, named as failed or not judged is read again, through every wait if that one stays. The last read is the answer, for every material; when the listing was read more than once the result says how
// many reads completed (`readBack.reads`; the block describes the last of them), and a run that needed one read prints exactly what it always did.
// A READ THAT FAILS (a wall or a login ends the run there, 76 / 77; a listing that changed shape fails the read) ends the read-back there, and every material keeps just what the delete's answer gave it:
// the write base judges from the ONE result verify() hands back and a read that failed hands back none, so what a read that had completed showed (a material gone) is kept for no material — the old
// single read-back would have judged it; that is the price of the reads that come after it, and it is never kinder than the evidence. `readBack` still describes the last read that COMPLETED; the
// items' own words ("verification read stopped / failed") say that the read-back did not finish (their "not yet re-read" is the base's wording: no read-back result is used for them). Keeping the
// last completed result needs verify() to hand it back together with the stop — a change of write-plan.mjs / read-back.mjs, shared by every write command, and not made here.
// Not seen: what the key and the list element of a video delete's successList hold (read as the image answer's owner → ids; the first real run recorded kinds only), a failure in any answer (failList, failUris, updateResults), a material used by a running plan, the HTTP form.
// Seen: a video row deleted (2026-10-14; the row this tool's upload had made; the read-back showed it gone).

import { positiveInt } from '../../args.mjs';
import { usageError } from '../../errors.mjs';
import { TRANSPORT_OPTIONS } from '../../transports.mjs';
import { SITES } from '../../sites.mjs';
import {
    AGREEMENT_HELP, AGREEMENT_OPTIONS, WRITE_HELP, WRITE_OPTIONS, finishWrite, identityAdvice, makeWriteTransport, parseIdList, readAgreement,
} from '../../write-command.mjs';
import { parseWriteResponse, runWritePlan, sendWrite, writeAttempts } from '../../write-plan.mjs';
import { ACCOUNT_HELP, ACCOUNT_OPTIONS, checkAccountOption, qianchuanContext } from './common.mjs';
import { MATERIAL_TYPES, MAX_PAGE_SIZE, absentFromListing, findMaterials, materialFacts, readBackReport } from './material-state.mjs';
import { audioTypeRefusal } from './audio-library.mjs';
import { WRITE_TAIL_HELP, WRITE_TRANSPORT_HELP, buildCall, checkOutOption, getParts, postParts, shapeOf } from './material-write-common.mjs';
import { patientVerify, watchRefusal } from './read-back.mjs';

/** The request of each library's delete (the paths of the page's own API wrappers) and the name the platform's own wording gives it. */
export const DELETES = Object.freeze({
    video: { method: 'GET', path: '/ad/api/creation/material/unbind-video', param: 'video_id_list', word: 'unbind-video' },
    image: { method: 'GET', path: '/ad/api/creation/material/unbind-image', param: 'image_id_list', word: 'unbind-image' },
    atlas: { method: 'POST', path: '/ad/api/tool/agw/bff/delete-image-aggregate', key: 'materialIds', word: 'delete-image-aggregate' },
});
/** The most materials one selection of a library table holds (its largest page size). */
export const MAX_MATERIALS = 50;
/** What an agreement's "to" says for a delete (the reader requires one). */
export const DELETED = 'deleted';
/** The plan's matcher for a delete: the requested state is ABSENCE — a re-read that reports a value (the material's name, even one that reads "deleted") is never it. */
const isGone = (value) => value === null || value === undefined;

export const options = {
    type: { type: 'string' }, id: { type: 'string' }, from: { type: 'string' },
    'page-size': { type: 'string' }, 'max-pages': { type: 'string' },
    ...AGREEMENT_OPTIONS, ...ACCOUNT_OPTIONS, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy qianchuan material-delete — delete videos, images or 图文 from the account's 素材库 (WRITE: a preview unless --execute)

Drives the 「删除」 of the 视频库 / 图片库 / 图文库 pages (a row's, and the batch's): the requests are unbind-video, unbind-image and delete-image-aggregate. The page's own words:
"删除后不影响已使用该素材的在投创意和计划，素材库中不再展示该素材" — the material is no longer listed in the library; creatives and plans already using it are not affected.
THIS CANNOT BE UNDONE by this tool (no restore): the page has no way to bring a material back.

  --type <t>           video | image | atlas (required; atlas = 图文)
  --id <materialId>[,…]  the materials (digits; at most ${MAX_MATERIALS}) — the "materialId" of a row of qianchuan materials / material-atlases / material-detail
  --from <name>        (one material) the name it is approved to have NOW: one that reads otherwise is not deleted (STATE_CONFLICT)
${AGREEMENT_HELP}  --page-size <n>      rows per listing request when finding the materials (default ${MAX_PAGE_SIZE}, at most ${MAX_PAGE_SIZE})
  --max-pages <n>      look through at most this many listing pages (default 10), before the delete and in each read-back
${ACCOUNT_HELP}${WRITE_HELP}  --no-open            do not open a background tab when no 千川 tab is open
${WRITE_TRANSPORT_HELP}  --out <file>         write the JSON result to a file (checked before anything is made)

An agreement names each material with "to": "deleted" and, optionally, "from": the name it is approved to have now:
{ "targets": [ { "id": "<materialId>", "to": "deleted", "from": "<name>" } ] }.
One request per run, exactly what the library page sends: video GET …/material/unbind-video?video_id_list=<itemId,…>; image GET …/material/unbind-image?image_id_list=<imageUris[0],…>;
图文 POST /ad/api/tool/agw/bff/delete-image-aggregate { materialIds: [materialId, …] }. Each material is found by reading listing pages first and its name is printed before anything is
sent; one that is not in the pages read is not sent ("not found"). Materials with an approved name are compared with it twice — when found, and by one re-read of the listing just before the
write that serves all of them. Afterwards the listing is read again (at most --max-pages pages): a material is gone only in a listing that ended without it. The page
waits 2 s before it refreshes its list, so a read-back made at once may still show a material that is gone: while a material that was sent is still listed, the listing is read
again after 2.5 s, 4 s and 6 s (at most four reads in all). Reads only: the delete is final and is never repeated, and nothing is waited for after a delete the platform refused or for a
material its answer names as failed, nor for one the read could not judge (a listing cut before its end); another material that is still listed keeps the reading going. A material that is
still listed after that is ACCEPTED_UNVERIFIED (INDETERMINATE when the answer could not be tied to the materials): read it again with qianchuan material-detail. readBack.reads in the result
says how many times the listing was read, when it was more than once. A read that fails (a wall or a login ends the run there, 76 / 77) leaves every material at what the delete's answer
gave it, also one that an earlier read had shown gone: no earlier read is kept, and readBack describes the last read that completed.
In a large library raise --max-pages so that the read-back can reach the end: a read-back that was cut before it found the material (readBack.cut in the result, with a note) does
not show the material gone, and "re-read did not return this target" then says nothing about the delete; a listing that repeats rows has not reached its end either.
The platform's answers were seen for two of the three requests (2026-10-01): an image delete answers data { successUris: { "<advertiser id>": [uri, …] }, failUris: {} } — keyed by the advertiser's id, the uris in the
lists (a failure entry has never been seen); an atlas delete answers data.updateResults, a list of 1 (statusCode, a carousel object, one more list). The video delete's answer (failList / successList) was seen once
(2026-10-14): failList an empty list, successList a list of one object holding a list of one element; an element is attributed to a material when it is the id itself or an object whose lists hold the id; anything else leaves the answer untrustworthy and the read-back decides. The 图文 listing this reads answered on the real account on 2026-10-01
(rows with an images list of webUri entries); an answer of another shape ends the run before any write.
Really run on 2026-10-01, in the second acceptance batch, on materials that batch had made: an atlas — VERIFIED_SUCCESS after 3 reads; images, three deletes (one image twice, by the resume mistake of the agent that drove the batch (Claude)) —
OBSERVED_DESIRED_STATE each, because the image answer was then read wrongly (the keys of successUris were taken for ids) and could not be attributed; the parser was corrected from a capture of the real answer and has not been
run on the real platform since. A video delete was never run. The requests that were sent and the shapes of the answers were recorded (evidence grade A, masked): the source header lists them.
${WRITE_TAIL_HELP}`;

/** { type, targets: [{ id, from }] }: the materials this run deletes. Every problem is a usage error raised before anything is made. */
export function targetsOf(opts) {
    // the saved page code has no request to read, rename, tag or delete one audio: refused first, in words (audio-library.mjs)
    if (opts.type === 'audio') throw audioTypeRefusal('material-delete');
    if (opts.type === undefined || !MATERIAL_TYPES.includes(opts.type)) throw usageError('--type must be video, image or atlas');
    if (opts.agreement !== undefined) {
        if (opts.id !== undefined || opts.from !== undefined) throw usageError('give --agreement or --id/--from, not both');
        const targets = readAgreement(opts.agreement, { max: MAX_MATERIALS }).map((a) => {
            if (a.to !== DELETED) throw usageError(`agreement target ${a.id}: "to" must be "${DELETED}" for a delete`);
            if (a.from !== null && typeof a.from !== 'string') throw usageError(`agreement target ${a.id}: "from" must be text (the approved current name)`);
            return { id: a.id, from: a.from };
        });
        return { type: opts.type, targets };
    }
    if (opts.id === undefined || opts.id === '') throw usageError('--id is required (or --agreement)', 'The material id is the "materialId" of a row of qianchuan materials / material-atlases.');
    const ids = parseIdList(opts.id, { name: 'id', max: MAX_MATERIALS });
    if (opts.from !== undefined && ids.length > 1) throw usageError('--from is for one material; use --agreement to approve the current name of each of several');
    return { type: opts.type, targets: ids.map((id) => ({ id, from: opts.from ?? null })) };
}

/**
 * The texts of a list that is meant to hold id texts. `required`: a missing list is an anomaly (the page reads its length). An element that is not a non-empty text is an anomaly
 * and is left out (it cannot be tied to a material). @returns {string[]|null} null when the list is absent or not a list.
 */
function idTexts(value, label, anomalies, { required }) {
    if (value === undefined || value === null) {
        if (required) anomalies.push(`${label} is missing (the page reads it as the failure count)`);
        return null;
    }
    if (!Array.isArray(value)) {
        anomalies.push(`${label} is present but is not a list`);
        return null;
    }
    const out = [];
    for (const x of value) {
        if (typeof x === 'string' && x !== '') out.push(x);
        else anomalies.push(`${label} carries an element that is not an id text, so it cannot be tied to a material`);
    }
    return out;
}

/** The keys of an object that is meant to map ids to something (the page reads only its keys). Absent = none (the page's `t||{}`); present and not an object is an anomaly. */
function idKeys(value, label, anomalies) {
    if (value === undefined || value === null) return [];
    if (typeof value !== 'object' || Array.isArray(value)) {
        anomalies.push(`${label} is present but is not an object`);
        return [];
    }
    return Object.keys(value);
}

/**
 * The uris an image answer names. `data.successUris` / `data.failUris` are objects keyed by the ADVERTISER id (the owner of the images), each holding the LIST of uris (the real answer, 2026-10-01:
 * { successUris: { "<advertiser id>": ["<uri>"] }, failUris: {} }); the page itself reads only whether failUris has keys. Absent = none (the page's `t||{}`); present and not an object, an entry that is not a
 * list of texts, or a text that is not an id, is an anomaly — a failure entry that names no uri still counts as a failure the answer cannot tie to a material.
 * @returns {string[]} the uris listed (empty when the object is absent)
 */
function ownerUris(value, label, anomalies, noun = 'uri') {
    const owners = idKeys(value, label, anomalies);
    const a = /^[aeiou]/.test(noun) ? 'an' : 'a';
    const out = [];
    for (const owner of owners) {
        const uris = value[owner];
        if (!Array.isArray(uris)) { anomalies.push(`${label} has an entry that is not a list of ${noun}s (it is ${kindOf(uris)}), so it cannot be tied to a material`); continue; }
        for (const x of uris) {
            if (typeof x === 'string' && x !== '') out.push(x);
            else anomalies.push(`${label} carries an element that is not ${a} ${noun} text (it is ${kindOf(x)}), so it cannot be tied to a material`);
        }
    }
    return out;
}

/** The KIND of a value — never the value — for the words of an anomaly: the first real video delete (2026-10-14) showed its answer's inner list only as list(1), so the next one says what is in it. */
function kindOf(v) {
    if (v === null) return 'null';
    if (typeof v === 'string') return `text(${v.length})`;
    if (typeof v === 'number') return Number.isInteger(v) ? 'int' : 'number';
    if (Array.isArray(v)) return `list(${v.length})${v.length > 0 ? ` of ${[...new Set(v.slice(0, 3).map(kindOf))].join(' | ')}` : ''}`;
    if (typeof v === 'object') {
        // the NAMES of the keys when they are ordinary field names (never an id or a text): the first real video delete of the library (2026-10-15) had an element with an `object(2 keys)` entry next to a list
        const keys = Object.keys(v);
        return `object(${keys.length} keys${keys.length > 0 ? `: ${keys.slice(0, 8).map((k) => (/^[A-Za-z][A-Za-z0-9_]{0,31}$/.test(k) ? k : '<key>')).join(', ')}${keys.length > 8 ? ', …' : ''}` : ''})`;
    }
    return typeof v;
}

/**
 * The ids a video answer's `successList` names. The page's code reads only the length of `failList`; `successList` was taken to be a list of id texts, and the first real answer (2026-10-14, the unbind of a
 * row this tool's upload had made) was a LIST OF ONE OBJECT with ONE key holding a list of one element (only the kinds were recorded, no id): the form of the image answer, owner → ids, wrapped in a list. So an
 * element is read as an id text, or as an object whose values are lists of id texts (read like the image answer: the texts in the lists are the ids, the keys are not). Anything else — an element that is neither,
 * an entry that is not a list, a list element that is not an id text — is an anomaly: it cannot be tied to a material, and the read-back speaks.
 * @returns {string[]|null} null when the list is absent or not a list
 */
function videoDoneIds(value, label, anomalies) {
    if (value === undefined || value === null) return null;
    if (!Array.isArray(value)) { anomalies.push(`${label} is present but is not a list`); return null; }
    const out = [];
    for (const x of value) {
        if (typeof x === 'string' && x !== '') out.push(x);
        else if (x !== null && typeof x === 'object' && !Array.isArray(x)) out.push(...ownerUris(x, `${label} element`, anomalies, 'id'));
        else anomalies.push(`${label} carries an element that is not an id text, so it cannot be tied to a material`);
    }
    return out;
}

/** The parsed answer in the structure runWritePlan attributes from, from what was found: failures ({ id, msg }), acknowledged ids (null: the answer lists none), anomalies. */
function built({ failed, done }, parseOptions, anomalies) {
    const parsed = parseWriteResponse({
        ...(done === null ? {} : { list: done.map((id) => ({ [parseOptions.idKind]: id })) }),
        errorCount: failed.length,
        errorDetails: failed.map(({ id, msg }) => ({ [parseOptions.idKind]: id, msg })),
    }, parseOptions);
    return anomalies.length ? { ...parsed, anomalies: [...parsed.anomalies, ...anomalies], trustworthy: false } : parsed;
}

/** What the platform said of a failed video, per the words above: only that it listed it. */
const listed = (id, where) => `the platform listed ${id} in ${where}`;

/** The answer parser of a library's delete (see PARSE in the header). */
export function parseDeleteAnswer(type) {
    if (typeof type !== 'string' || !Object.hasOwn(DELETES, type)) throw new TypeError(`material-delete: no delete for type "${String(type).slice(0, 40)}"`);
    return (data, parseOptions) => {
        const anomalies = [];
        if (type === 'video') {
            const failList = idTexts(data.failList, 'failList', anomalies, { required: true }) ?? [];
            const done = videoDoneIds(data.successList, 'successList', anomalies);
            return built({ failed: failList.map((id) => ({ id, msg: listed(id, 'failList') })), done }, parseOptions, anomalies);
        }
        if (type === 'image') {
            const failed = ownerUris(data.failUris, 'failUris', anomalies).map((id) => ({ id, msg: listed(id, 'failUris') }));
            const done = ownerUris(data.successUris, 'successUris', anomalies);
            return built({ failed, done: data.successUris === undefined || data.successUris === null ? null : done }, parseOptions, anomalies);
        }
        // atlas: updateResults[{ statusCode, materialId? }]
        const results = data.updateResults;
        const failed = [];
        const done = [];
        if (!Array.isArray(results)) {
            anomalies.push('updateResults is missing or not a list (the page reads every statusCode in it)');
            return built({ failed, done: null }, parseOptions, anomalies);
        }
        // An EMPTY list is not an acknowledgement: it names no material, and the page itself reads it as a failed delete for a row (`updateResults[0].statusCode` is undefined).
        if (results.length === 0 && parseOptions.expectedIds.length > 0) {
            anomalies.push('updateResults is an empty list (no element says anything about the material asked for; the page reads updateResults[0].statusCode of the row it deletes)');
        }
        const sole = parseOptions.expectedIds.length === 1 && results.length === 1 ? String(parseOptions.expectedIds[0]) : null;
        for (const [i, el] of results.entries()) {
            if (el === null || typeof el !== 'object' || Array.isArray(el)) { anomalies.push(`updateResults element ${i} is not an object`); continue; }
            if (!Number.isInteger(el.statusCode)) { anomalies.push(`updateResults element ${i} has no whole-number statusCode`); continue; }
            let id = null;
            if (typeof el.materialId === 'string' && el.materialId !== '') id = el.materialId;
            else if (typeof el.materialId === 'number' && Number.isSafeInteger(el.materialId)) id = String(el.materialId);
            else if (el.materialId === undefined || el.materialId === null) id = sole;
            if (id === null) { anomalies.push(`updateResults element ${i} names no material, so it cannot be tied to one`); continue; }
            if (el.statusCode === 0) { done.push(id); continue; }
            const words = [el.message, el.msg].find((v) => typeof v === 'string' && v.trim() !== '');
            failed.push({ id, msg: `the platform answered statusCode ${el.statusCode} for it${words ? ` — ${words}` : ''}` });
        }
        return built({ failed, done }, parseOptions, anomalies);
    };
}

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    // Every check of the arguments comes before a transport exists: nothing is opened, nothing is asked.
    checkAccountOption(opts);
    const { type, targets } = targetsOf(opts);
    const pageSize = positiveInt(opts, 'page-size', MAX_PAGE_SIZE);
    if (pageSize > MAX_PAGE_SIZE) throw usageError(`--page-size must be at most ${MAX_PAGE_SIZE}`);
    const maxPages = positiveInt(opts, 'max-pages', 10);
    checkOutOption(opts);
    const d = DELETES[type];
    const ids = targets.map((x) => x.id);
    const t = await makeWriteTransport(site, opts, ctx);
    try {
        identityAdvice(opts, ctx, t);
        const account = await qianchuanContext(t, opts);
        const whatOf = (id) => `素材 ${type} ${id}`;
        const found = await findMaterials(t, account, type, ids, { pageSize, maxPages });
        const facts = new Map([...found.rows].map(([id, row]) => [id, materialFacts(row, type, whatOf(id))]));
        // ONE re-read of the listing serves the compare-and-set of EVERY target that carries an approved name (`from`): they all run in the same moment, just before the send. A re-read
        // per target would read the listing again from page 1 for each of up to 50 of them — hundreds of requests on a page transport that has no pacing, and a burst is what walls are for.
        // It asks for the found targets that have a baseline, so it never reads further than the read before the write did.
        const approvedIds = targets.filter(({ id, from }) => from !== null && facts.has(id)).map(({ id }) => id);
        let reread = null;
        const rereadListing = () => { reread ??= findMaterials(t, account, type, approvedIds, { pageSize, maxPages }); return reread; };
        const plans = targets.map(({ id, from }) => {
            if (!facts.has(id)) return { id, current: '(not found)', desired: DELETED, matches: isGone, facts: null, ...absentFromListing(found, type, id) };
            const f = facts.get(id);
            // An api id with a comma cannot travel in a comma-separated list. (No previewDetail then: it would hide the reason a blocked target shows.)
            const unsendable = d.method === 'GET' && String(f.apiId).includes(',')
                ? { blocked: `its ${f.apiIdField} contains a comma, which the comma-separated ${d.param} cannot carry` }
                : { previewDetail: `will delete the ${type} "${f.name}" (materialId ${id}) from the 素材库` };
            return {
                id, current: f.name, desired: DELETED,
                // A material that is still there reads its name, which is never "deleted": only its absence is the requested state.
                matches: isGone,
                facts: f, approvedCurrent: from ?? undefined,
                conflictCheck: async () => {
                    const again = await rereadListing();
                    return again.rows.has(id) ? materialFacts(again.rows.get(id), type, whatOf(id)).name : null;
                },
                ...unsendable,
            };
        });
        const request = (accepted) => {
            const apiIds = accepted.map((p) => p.facts.apiId);
            return d.method === 'GET' ? getParts(account, d.path, { [d.param]: apiIds.join(',') }) : postParts(account, d.path, { [d.key]: apiIds });
        };
        const answers = []; // the structure (never the values) of the answer, for the result
        let lastReadBack = null; // the last read-back listing: what it covered, and how many of the asked materials it could not judge
        let listingReads = 0; // how many read-back listings were READ (completed): `lastReadBack` is the last of them
        // The id the PLATFORM uses for a material in its answers is the one its request names it by (itemId, imageUris[0], materialId): an image answer LISTS the uris (see PARSE in the header).
        const platformIdOf = (id) => (facts.has(id) ? String(facts.get(id).apiId) : id);
        // What the answer named as failed (by the platform's id): the platform said no to those, so nothing was applied for them.
        const namedFailed = new Set();
        const parseAnswer = parseDeleteAnswer(type);
        // Whether the platform refused the whole write (kind 'refused': nothing was applied), for the read-back to know.
        const { flag: refusal, send } = watchRefusal(async (accepted) => { const sent = await sendWrite(t, site, buildCall(request(accepted))); answers.push(shapeOf(sent.envelope, 0, { plainKeys: true, maxDepth: 7 })); return sent; });
        // The listing, read again (at most --max-pages pages): a material is GONE only in a listing that ENDED without it; one that is still there reads its name.
        const readBackOnce = async (asked) => {
            const again = await findMaterials(t, account, type, asked.map((p) => p.id), { pageSize, maxPages });
            const map = new Map();
            for (const p of asked) {
                if (again.rows.has(p.id)) map.set(p.id, { name: materialFacts(again.rows.get(p.id), type, whatOf(p.id)).name });
                else if (again.complete) map.set(p.id, null);
            }
            lastReadBack = { read: again, notReturned: asked.filter((p) => !map.has(p.id)).length };
            listingReads += 1;
            return map;
        };
        // "Still before the write" for a delete is: the material is STILL LISTED (whatever name it reads: the name is not what a delete changes) — that is what a lagging list shows. Not
        // waited for: a material that is gone (the change is visible), one the read could not judge (no entry: a listing that did not reach its end — waiting does not help it), and one the
        // platform's answer named as failed (it is listed because the platform said no). That is judged per material: the read-back goes on while ANY material of the batch is waited for.
        const stillListed = (p, observed) => observed !== undefined && observed !== null && !namedFailed.has(platformIdOf(p.id));
        const outcome = await runWritePlan({
            execute: opts.execute, plans, idKind: 'materialId', endpointName: d.word,
            platformIdOf,
            attempts: () => writeAttempts(t),
            describeRequest: request,
            send,
            parse: (data, parseOptions) => {
                const parsed = parseAnswer(data, parseOptions);
                // A material the answer NAMES as failed is FAILED whatever else the answer carries (the base's attributeOutcome): it is recorded also when the answer is untrustworthy for other reasons.
                for (const id of parsed.failuresById.keys()) namedFailed.add(id);
                return parsed;
            },
            // READS ONLY, repeated after 2.5 s, 4 s and 6 s while a target is still listed (read-back.mjs); the delete itself is never repeated.
            verify: patientVerify(readBackOnce, stillListed, { pause: ctx.sleep, refused: () => refusal.refused }),
            readValue: (row) => (row === null ? null : row.name),
            restorable: false, maxTargets: MAX_MATERIALS,
        });
        const report = lastReadBack === null ? null : readBackReport(lastReadBack.read, lastReadBack.notReturned, { maxPages });
        if (report?.note !== undefined) ctx.note?.(`note: ${report.note}`);
        return finishWrite({
            site, command: 'material-delete', execute: opts.execute, run: outcome, ctx,
            extra: {
                type,
                materials: targets.map(({ id }) => (facts.has(id) ? { id, name: facts.get(id).name, nameField: facts.get(id).nameField, apiIdField: facts.get(id).apiIdField, apiId: facts.get(id).apiId } : { id, name: null, nameField: null, apiIdField: null, apiId: null })),
                listing: { found: found.rows.size, missing: found.missing.length, complete: found.complete, pagesRead: found.pagesRead, rowsRead: found.rowsRead, ...(found.repeated > 0 ? { repeatedRows: found.repeated } : {}) },
                ...(report === null ? {} : { readBack: { ...report.readBack, ...(listingReads > 1 ? { reads: listingReads } : {}) } }),
                ...(report?.note === undefined ? {} : { readBackNote: report.note }),
                ...(answers.length ? { answerShape: answers[0] } : {}),
                undo: 'none: the page has no way to bring a deleted material back, and this tool offers none',
            },
        });
    } finally {
        t.close();
    }
}
