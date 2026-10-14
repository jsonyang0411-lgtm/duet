// `qianchuan material-tags-set` (WRITE: a preview unless --execute): put tags on materials of the account's 素材库, or take them off (QC-10) — the
// 「添加标签」 弹窗 of the 视频库 / 图片库 / 图文库 pages (the pencil beside a row's 标签, or the batch button 「添加标签」).
//
// AVAILABILITY, in the four levels: (1) registered and previewable — yes; (2) the execution path is implemented and verified OFFLINE against a fake platform that answers only in shapes the page's code reads or a real
// run showed; (3) real execution authorized — per batch only, never standing: the operator approved the second acceptance batch (acceptance run 2, tools/acceptance-qc-run2.mjs, 2026-10-01: objects the run made itself,
// all removed by it), and any other real run needs a new written agreement (the materials, the tags, the way back); (4) really executed and read back — YES, in that batch, on one image that the batch had uploaded and a tag
// it had made (identity MATCH both times):
//   - invocation 5 of the batch's eleven, in start order: `--type image --id <the image> --add <the tag>`, ONE write — ACCEPTED_UNVERIFIED although it was applied: the read-back then had the
//     shared waits (read-back.mjs: 2.5, 4 and 6 s), used all three (4 reads, 12.5 s in all), and the listing still did not show the tag; an independent raw read later showed the row carrying
//     `tags: ["<tag name>"]` (minutes later; the next invocation, started about four minutes after this one, found the tag on it). A tag showed in the listing later than those waits covered:
//     that is why this command now has its own, longer waits (STATE and READ-BACK below) — added after that run, OFFLINE, not run against the platform yet.
//   - invocation 6: the same command again — NO_CHANGE_NEEDED, 0 writes (the image already carried the tag): the independent confirmation.
//   Not run for real: a video or an atlas, --remove / --set / --clear, several materials in one request, an agreement.
// EVIDENCE: the request is built from the page's own front-end code (grade B, cited below). What the code settles: a tag is attached to a material by NAME — `tags` is the material's WHOLE tag list, a list of tag names
// (texts) — through the same three update requests the rename uses. What the real run recorded — the command's own record of the request sent and the SHAPE of the answer, masked — is grade A for the image form: the same
// endpoint as the image rename (POST update-image-info, list key `images_update_list`), answered with data.results, a list of 1 (`materialId`, `statusCode`). A material row with tags has been seen (an image row, after the
// write): its `tags` is a list of tag names, and a row without tags has no `tags` key at all. Still unseen: a refusal, the video and atlas forms, the HTTP form (a write never goes over it).
//
// THE REQUEST, as the page's own front-end code builds it — the tag modal of the tools app, index~105.4c093340.js @20107 (the same component is in the uni-creation
// and uni-pmc apps; the tools copy is the 素材库's):
//   E=async()=>{ … let t={video:{getParams:e=>g.value?{video_id:e.videoMaterial.videoId,material_id:e.materialId,tags:Array.from(new Set(((null==e?void 0:e.tags)||[]).concat(v.value)))}
//                                                       :{video_id:e.videoMaterial.videoId,material_id:e.materialId,tags:v.value},api:S,key:"video_update_list"},
//                 image:{getParams:e=>g.value?{image_uri:e.imageMaterial.images[0].webUri,tags:Array.from(new Set(…))}:{image_uri:…webUri,tags:v.value},api:_,key:"images_update_list"},
//                 atlas:{getParams:e=>g.value?{material_id:e.materialId,file_name:e.imageMaterial.title,tags:…union}:{material_id:e.materialId||e.showId,file_name:e.imageMaterial.title,tags:v.value},
//                        api:A,key:"carousel_update_list"}}[e.type]; … let e=n.value.map(e=>({...t.getParams(e),skip_empty_tags:!1})); 0===(await t.api({[t.key]:e})).status_code ? success : danger }
//   — `g` is "more than one row was selected" (`g=computed(()=>n.value.length>1)`), `v` the selection (the tag NAMES: the options are `{...tag,label:e.tagName,id:e.tagName}`,
//   @19506), and `v` starts as the row's own `tags` (@21616 `if(1===e.length){let{tags:t}=e[0];v.value=t||[]}else v.value=[]`). So:
//     ONE row  (the pencil): the request carries the row's tags as they are AFTER the user's ticks and unticks — tags is the whole new list; removing every tag sends
//                            `tags: []` with `skip_empty_tags: false` (the modal only skips the request when nothing changed from "no tags", @21349);
//     SEVERAL rows (the batch button): each element carries the union of the row's tags and the selection (nothing is ever removed in a batch);
//   `skip_empty_tags` is always false. In the library pages the row given to the modal has no `materialId` key (`{showId, tags, videoMaterial|imageMaterial}`, index~17.75579972.js
//   @4040 for one row, index~19.38bc54e1.js @27655 / @8030 and index~17 @54490 for a batch), so a video's `material_id` is undefined and is left out of the JSON; an atlas's
//   single-row element takes `material_id` from `showId`. The ids are the rename's: a video's `itemId`, an image's `imageUris[0]`, an atlas's `materialId`.
//   An atlas element carries `file_name` (the row's title — its name, `fileName`); a video's and an image's carry none.
//   Query aavid, gfversion and the body's `aavid`: as in every write (material-write-common.mjs).
// The limits the modal shows: "单个素材最多添加10个标签，批量添加标签时，如已有标签将不再添加" (@21976) and `maxSize` default 10 (@19069): at most 10 tags on a material. The modal offers
// only tags of the library (it lists get-material-tags, @19506), so a tag that is not in the library is not attached here either. The answer: the page reads `status_code` only, so
// nothing is attributed from it and the read-back decides.
// A row's tags as the page shows them: `e.info.tags.join("、")` (index~17 @3991) — a list of texts, which is what this command insists on (anything else is SCHEMA_MISMATCH).
//
// MODES (one per run): --add a,b (put these on, keep the others), --remove a,b (take these off), --add with --remove, --set a,b,c (exactly this list), --clear (no tags), or --agreement.
// Several materials in one run only with a pure --add on videos or images — the shape the page's batch button sends; an atlas, and every other mode, takes ONE material (the
// single-row path is the one whose atlas element the page builds completely).
//
// RESTORE: the run's `restore` is { targetId, to: <the tags it read>, from: <the tags it wrote> } — comma lists in sorted order — written as an agreement with "id" for the same
// command (a "set" of exactly that list). The order of the tags on the material is not restored, only the set. The agreement of this command names ONE material, so a batch's
// restore (one entry per material) is applied one material per run; the result says so (`restoreNote`). An entry exists only for a baseline that was READ (the row carried the
// `tags` key) or that the caller approved (`--from`): for a row with no `tags` key and no `--from`, "no tags" is the listing's silence, not its word, and an entry that says "put
// back: no tags" would clear tags nobody read — so the plan's `current` is spelled as unknown (ASSUMED_CURRENT, a value in parentheses: the write base keeps no restore entry for
// one), the item's `restore` is null, and `restoreNote` names the materials that have none.
//
// A ROW WITHOUT A `tags` KEY. Until 2026-10-01 no listing answer had been seen with tags in it (every captured row lacked the key, and the account's tag library was empty), so a row without the key
// was either an untagged material or a tagged one whose tags the listing leaves out — the page's own modal cannot tell them apart either (`v.value=t||[]`), but this command
// can say so. On 2026-10-01 an image row with tags was seen (a raw read after the real write: `tags: ["<tag name>"]`; rows without tags have no `tags` key at all), which settles it for image rows only — nothing is
// known for video and atlas rows — and the treatment below was not changed by it. What the command reads as "no tags" is therefore NOT taken for something the listing said, and it is used two ways:
//   - --add and --set write the material's WHOLE new list. If the listing leaves the tags out, that REPLACES what the material really has: they go ahead (the list is what was
//     asked for), and the run says so once — in a preview as well — on stderr and as `tagsKeyNote` in the result. A caller who states what the material has (--from) is not told;
//   - --remove and --clear are judged against the current tags, so "nothing to take off" would be a claim the listing did not make: such a target is BLOCKED (never "already at the
//     requested value", never NO_CHANGE_NEEDED, exit 1 when run) unless --from says what it has — "" for none, which then really is nothing to change; a --from the listing does
//     not show is STATE_CONFLICT. E5 (a listing row with tags) ends the doubt: it was answered for an image row on 2026-10-01, and the rules above stay as they are.
//   The write that does go out on an assumed "no tags" has no restore entry (see RESTORE): what the material had is not known, so the way back is not either.
//
// STATE and READ-BACK: the same listings `qianchuan materials` / `material-atlases` read, until the materials are found (material-state.mjs); the tag library
// (`qianchuan material-tags`) when a tag is to be added. After the write the listing is read again: the material's tag SET must be the requested one and its name unchanged
// (a name that moved is CHANGED_WITH_SIDE_EFFECT). The 素材库 lists lag behind a write (the page itself waits 2 s before it refreshes its own list; the first real runs of the image upload
// and the rename, 2026-10-01, read back at once and were told the old state, and the real tag write of the same day was not shown by the listing within the shared waits — 4 reads, 12.5 s in all — though a raw
// read minutes later showed it), so a read-back that still shows, for ANY material of the run, the tag set it had before the write is repeated after each of this command's OWN waits:
// 2.5, 4, 6, 10, 15, 20, 30 and 30 s (TAGS_READ_BACK_WAITS_MS — why these is said where it is defined; read-back.mjs patientVerify with `waits` — every other command keeps 2.5, 4 and 6 s).
// At most 9 reads, 117.5 s of waiting: a tag that shows within about two minutes is verified. These waits were added after the real run, OFFLINE: not run against the platform yet.
// READS ONLY: the write is never repeated and nothing else is sent. A read-back that shows the requested tags, or any other set than the one from before, ends it at once; so does a write the
// platform REFUSED (nothing was applied), and a material the read-back could not find (waiting does not help one the listing did not return). What a row WITHOUT a `tags` key showed before
// is "no tags" (see A ROW WITHOUT A `tags` KEY), so a read-back that still shows none is the state from before too. A material that still shows its old tags after the last wait is
// ACCEPTED_UNVERIFIED: read the material again (`qianchuan material-detail`) before acting, and do not send the write again. The result's `readBack.reads` says how many reads of the listing
// it took — only when it took more than one — and `tagsSeen` says when they were made: `readsAfterSeconds`, per read, the seconds from the end of the write request (its answer in hand, or
// the error that ended the wait for a lost one) to the moment that read's listing was in hand; and, per material asked about, `read` / `afterSeconds` of the FIRST read that showed its
// requested tags (both null when none did); `waitsMs` repeats this command's waits (ms), so a result says which schedule it was read with. The tag appeared between that read and the one
// before it: what the next real run is to measure.
// THE LONG TAIL is said: as the first wait past the shared ones (the fourth) begins, the run says ONCE on stderr (LONG_WAIT_NOTE) that the write was answered, how many more reads and
// seconds may follow (5 and 105 s), and that a run stopped then ends with no result — read the material before acting, do not send the write again. Up to then it waited what every
// patient read-back waits, silently; from then on about two minutes may pass with nothing else said, and an operator or a wrapper's timeout may take it for a hang. A hint, not a hook:
// nothing is registered for it, and the result does not carry it (tagsSeen tells the reads).
// NO BETTER READ of one material's tags right after a write is known (the page's code and the captures were searched for one on 2026-10-08; what follows is grade B unless said otherwise):
//   - the page reads nothing per material after tagging: the modal's `confirmCallback` waits 2 s and emits REFRESH_VIDEO_LIST / REFRESH_IMAGE_LIST / REFRESH_ATLAS_LIST (one row: index~17.75579972.js
//     @4685; the video and image batch: index~19.38bc54e1.js @27961 and @8386; the atlas batch emits at once, index~17 @54798), and the library pages answer those events with their listing
//     request (index~19 @31333 and @11438, index~17 @57378) — the SAME listing this command reads back;
//   - the modal's own per-material requests are previews — get-image-aggregate-info (an atlas's pictures) and get-video-resource (a video's play address), index~105.4c093340.js @9357 and
//     @9511 — their answers were never captured, and nothing in the code reads tags from them;
//   - a library page shows ONE material (its ?materialId= link) by putting the id in the listing's `queryString` (the same places, @31333 / @11438 / @57378): the same listing request again,
//     whose search answer has never been captured — not used, since nothing says it is fresher (or that it matches ids exactly);
//   - the listings also filter by tag: the library pages send the tag filter as the listing's `tags` (the names joined by commas: index~19 @29413 video, @9781 image, index~17 @55452
//     图文; `tags` is a query key of both captured listings) — the same listing request once more, so a read filtered by the new tag is expected to lag alike (INFERRED); not used;
//   - the captured library pages (2026-09-28, grade A for the request names only) send no per-material request: the listing, get_source_list_new, check-copy-material,
//     get-material-source-list, get-material-tags and video_whitelist;
//   - `qianchuan material-detail` sends that same listing request and stops at the page with the material (no by-id endpoint has been seen): it is expected to lag exactly as the read-back
//     does. INFERRED, not measured: the lag is the listing's own, so every read of it lags alike.
// AN INTERRUPT during the waits (Ctrl-C, SIGTERM, SIGHUP, SIGQUIT) is what it is in every patient read-back: the write's interrupt window closed when its answer came (write-plan.mjs), the
// read-back registers no hook, so bin/dy.mjs says its generic [INTERRUPTED] line and exits 130 with no result. The write was answered by then: read the material before anything else.
// Not seen: a refusal, a tag write to a video or an atlas, --remove / --set / --clear, several materials in one request, the HTTP form, an atlas row with tags (an image row with tags was seen: its `tags` is a list
// of tag names, texts).

import { positiveInt } from '../../args.mjs';
import { sleep } from '../../cdp.mjs';
import { usageError } from '../../errors.mjs';
import { TRANSPORT_OPTIONS } from '../../transports.mjs';
import { SITES } from '../../sites.mjs';
import {
    AGREEMENT_HELP, AGREEMENT_OPTIONS, WRITE_HELP, WRITE_OPTIONS, finishWrite, identityAdvice, makeWriteTransport, parseIdList, readAgreement,
} from '../../write-command.mjs';
import { parseWriteResponse, runWritePlan, sendWrite, writeAttempts } from '../../write-plan.mjs';
import { ACCOUNT_HELP, ACCOUNT_OPTIONS, checkAccountOption, qianchuanContext } from './common.mjs';
import { WRITES } from './material-rename.mjs';
import { MATERIAL_TYPES, MAX_PAGE_SIZE, absentFromListing, findMaterials, materialFacts, materialTagNames, readBackReport } from './material-state.mjs';
import { audioTypeRefusal } from './audio-library.mjs';
import { MAX_PAGE_SIZE as TAG_PAGE_SIZE } from './material-tags.mjs';
import { AGREEMENT_RESTORE_HELP, WRITE_TAIL_HELP, WRITE_TRANSPORT_HELP, buildCall, checkOutOption, maskingNote, postParts, readTagLibrary, shapeOf } from './material-write-common.mjs';
import { READ_BACK_WAITS_MS, patientVerify, watchRefusal } from './read-back.mjs';

/**
 * The read-back's OWN waits (ms between reads of the listing), longer than the 2.5, 4 and 6 s every other command waits (read-back.mjs READ_BACK_WAITS_MS): the one real tag write
 * (2026-10-01) was not shown by the listing within those (4 reads, 12.5 s), though a raw read minutes later showed it. The first three are the shared ones, so a tag that shows
 * within 12.5 s is seen at the same read as before. After them each wait is at most the time already waited (10 ≤ 12.5, 15 ≤ 22.5, 20 ≤ 37.5, 30 ≤ 57.5, 30 ≤ 87.5 s), so the read at
 * which a tag first shows dates its appearance to within a factor of two (between that read and the one before), and the cap of 30 s keeps the reads few: at most 9, 117.5 s of
 * waiting in all — a tag that shows within about two minutes is seen. Not run against the platform yet.
 */
export const TAGS_READ_BACK_WAITS_MS = Object.freeze([2500, 4000, 6000, 10000, 15000, 20000, 30000, 30000]);
const secondsOf = (waits) => waits.reduce((a, b) => a + b, 0) / 1000;
/**
 * What the run says ONCE on stderr when its read-back goes on past the shared waits — as the first wait of its own (the fourth) begins: up to then it waited what every patient read-back
 * waits, from then on about two minutes may follow in which nothing else is said, and a run stopped in them (Ctrl-C, a wrapper's timeout) ends with no result. A hint, not a hook: it is
 * said before the wait, nothing is registered, and the result does not carry it (its tagsSeen tells the reads).
 */
export const LONG_WAIT_NOTE = `the write was answered, but after ${READ_BACK_WAITS_MS.length + 1} reads of the listing (${secondsOf(READ_BACK_WAITS_MS)} s of waiting) it still shows, for at least one material, `
    + 'the tags from before (the listing lags behind a write). Reading on — reads only, the write is not sent again: at most '
    + `${TAGS_READ_BACK_WAITS_MS.length - READ_BACK_WAITS_MS.length} more reads and ${secondsOf(TAGS_READ_BACK_WAITS_MS) - secondsOf(READ_BACK_WAITS_MS)} s more of waiting, `
    + `${secondsOf(TAGS_READ_BACK_WAITS_MS)} s in all. Stopped now (Ctrl-C), the run ends with no result: read the material (qianchuan material-detail) before acting, and do not send the write again.`;

/**
 * The read-back's pause (patientVerify's `pause`), one per run: ctx.sleep where a test gives one, else a real wait (cdp.mjs; a real run has no ctx.sleep). As the first wait past the shared
 * ones begins (the fourth), it says LONG_WAIT_NOTE once through ctx.note — before that wait, so a run stopped in it has said it.
 */
export function readBackPause(ctx) {
    let begun = 0;
    return (ms) => {
        begun += 1;
        if (begun === READ_BACK_WAITS_MS.length + 1) ctx.note?.(`note: ${LONG_WAIT_NOTE}`);
        return (ctx.sleep ?? sleep)(ms);
    };
}
/** The most tags one material carries: the modal's `maxSize` (default 10) and its own words, "单个素材最多添加10个标签". */
export const MAX_TAGS_PER_MATERIAL = 10;
/** The most materials one batch takes: the library tables' largest page size (a selection is of the rows on the page). */
export const MAX_MATERIALS = 50;
const SCAN = Object.freeze({ pageSize: TAG_PAGE_SIZE, maxPages: 10 });

export const options = {
    type: { type: 'string' }, id: { type: 'string' }, add: { type: 'string' }, remove: { type: 'string' }, set: { type: 'string' }, clear: { type: 'boolean' }, from: { type: 'string' },
    'page-size': { type: 'string' }, 'max-pages': { type: 'string' },
    ...AGREEMENT_OPTIONS, ...ACCOUNT_OPTIONS, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy qianchuan material-tags-set — put tags on materials of the 素材库, or take them off (WRITE: a preview unless --execute)

Drives the 「添加标签」 弹窗 of the 视频库 / 图片库 / 图文库 pages (a row's 标签 pencil, and the batch button): update-video-info / update-image-info / update-atlas-info
with the material's tags. The platform sets the material's tag list; tags are tag NAMES from the account's 标签库 (qianchuan material-tags); nothing else changes.

  --type <t>           video | image | atlas (required; atlas = 图文)
  --id <materialId>[,…]  the material(s) — the "materialId" of a row of qianchuan materials / material-atlases. One id, except a pure --add on videos or images (at most ${MAX_MATERIALS})
  --add <t>[,<t>…]     put these tags on (the others stay); each must exist in the tag library (create it first with qianchuan material-tag-create)
  --remove <t>[,…]     take these tags off (the others stay); with --add: both, in one request. One material.
  --set <t>[,<t>…]     the material's tags become exactly this list (at most ${MAX_TAGS_PER_MATERIAL}). One material.
  --clear              the material has no tags afterwards (the page sends tags: [] for it). One material.
  --from <t>[,…]       (one material) the tags it is approved to have NOW ("" = none): a material that reads otherwise is not written (STATE_CONFLICT)
${AGREEMENT_HELP}  --page-size <n>      rows per listing request when finding the material (default ${MAX_PAGE_SIZE}, at most ${MAX_PAGE_SIZE})
  --max-pages <n>      look through at most this many listing pages (default 10), before the write and again to read it back
${ACCOUNT_HELP}${WRITE_HELP}  --no-open            do not open a background tab when no 千川 tab is open
${WRITE_TRANSPORT_HELP}  --out <file>         write the JSON result to a file (checked before anything is made)

An agreement names ONE material and its final tag list: { "targets": [ { "id": "<materialId>", "to": "a,b,c", "from": "a,b" } ] } ("to": "" clears the tags and needs "from").
Tag names are compared exactly; a name with a comma cannot be given (the lists are comma-separated). At most ${MAX_TAGS_PER_MATERIAL} tags on a material (the page's own limit: 单个素材最多添加10个标签).
One request per run, exactly what the 添加标签 弹窗 sends: POST …/material/update-video-info { video_update_list: [{ video_id, tags: [name, …], skip_empty_tags: false }] }
(image: update-image-info, images_update_list, image_uri; 图文: update-atlas-info, carousel_update_list, material_id, file_name, tags, skip_empty_tags: false). tags is the material's WHOLE new
list, computed from the list it reads now. The lists lag behind a write (the page itself waits 2 s before it refreshes its own), so while the read-back still shows, for any of the
materials, the tags it had before the write, the listing is read again after each of this command's own waits, 2.5, 4, 6, 10, 15, 20, 30 and 30 s (at most 9 reads, 117.5 s of
waiting: a tag that shows within about two minutes is verified; the other commands that read back this way wait 2.5, 4 and 6 s) — reads only: the write is never repeated, and a write the platform
refused is not waited for. A material that still shows its old tags after that is ACCEPTED_UNVERIFIED: read it again with qianchuan material-detail (the same listing: no fresher
read of one material is known) before acting, and do not send the write again. The result's readBack says how far the last read-back listing read (cut: true: it ended before it found
the material, so it proves nothing) and, when it took more than one read, how many (reads); tagsSeen says when the reads were made — readsAfterSeconds: per read, the seconds from the
end of the write request (its answer, or the end of the wait for a lost one) to that read's listing — and, per material, at which read and after how many seconds its requested
tags were first seen (read, afterSeconds; null: not seen); waitsMs repeats this command's waits (ms). An interrupt (Ctrl-C) during the waits ends the run as in any read-back: the
generic [INTERRUPTED] line, exit 130, no result. When the read-back goes on past the first three waits, it says so once on stderr as the fourth begins: the write was answered, how
many more reads and seconds may follow, and what to do if the run is stopped then (read the material before acting; do not send the write again).
The one real tag write (2026-10-01) was read back with the 2.5, 4 and 6 s waits and ended ACCEPTED_UNVERIFIED: the listing did not show its tag within those 4 reads (12.5 s in all;
a raw read minutes after it did). The longer waits came after that run and have not been run against the platform yet.
The 图文 listing this reads answered on the real account on 2026-10-01 (rows with an images list of webUri entries); an answer of another shape ends the run before any write.
A row without a tags key reads as "no tags", which this command does not take for the listing's word (an image row without tags was seen to have no tags key and a tagged one to carry tags: [names], 2026-10-01; not
known for video and atlas rows): --add and --set write the whole list anyway and say so
once (a preview too; tagsKeyNote in the result); --remove and --clear are BLOCKED for such a row unless --from says what it has ("" for none). What such a material had before is not
read, so a write to it has NO restore entry (restoreNote names it) unless --from approved a baseline: an entry that says "no tags" would clear tags nobody read.
A batch's restore is one run per material: the agreement of this command names one material (restoreNote in the result).
Really run on 2026-10-01, in the second acceptance batch, on one image that batch had uploaded and a tag it had made: --add of that tag — applied (a raw read later showed the row carrying it) but ACCEPTED_UNVERIFIED,
because the listing did not show the tag within the 2.5, 4 and 6 s waits it had then; the same command again — NO_CHANGE_NEEDED, nothing sent (the image already carried the tag). The request that was sent and the shape of the answer
were recorded by the command (evidence grade A, masked, image form): the source header lists them. Not run for real: a video or an atlas, --remove, --set, --clear, several materials, an agreement.
${WRITE_TAIL_HELP}${AGREEMENT_RESTORE_HELP}`;

/** A tag set as one canonical text: the distinct names, sorted, joined by commas — what the plan compares and what a restore carries. */
export const tagsText = (names) => [...new Set(names)].sort().join(',');

/** A comma list of tag names: no empty entry, no duplicate, at most `max`; `allowEmpty` lets "" mean the empty list. */
function parseTagList(text, name, { allowEmpty = false, max = MAX_TAGS_PER_MATERIAL } = {}) {
    if (typeof text !== 'string') throw usageError(`${name} needs a list of tag names`);
    if (text === '') {
        if (allowEmpty) return [];
        throw usageError(`${name} needs at least one tag name`);
    }
    const items = text.split(',');
    if (items.some((s) => s === '')) throw usageError(`${name}: an empty entry (a comma at an end, or two in a row); a tag name with a comma cannot be given`);
    if (new Set(items).size !== items.length) throw usageError(`${name} names the same tag twice`);
    if (items.length > max) throw usageError(`${name} names ${items.length} tags; the page allows at most ${MAX_TAGS_PER_MATERIAL} on a material`);
    return items;
}

/**
 * What this run was asked: { type, ids, mode, add, remove, set, from } — mode 'add' (with or without remove), 'remove', 'set' or 'clear'. Every problem is a usage
 * error raised before anything is made.
 */
export function specOf(opts) {
    // the saved page code has no request to read, rename, tag or delete one audio: refused first, in words (audio-library.mjs)
    if (opts.type === 'audio') throw audioTypeRefusal('material-tags-set');
    if (opts.type === undefined || !MATERIAL_TYPES.includes(opts.type)) throw usageError('--type must be video, image or atlas');
    const flags = ['id', 'add', 'remove', 'set', 'clear', 'from'].filter((k) => (k === 'clear' ? opts.clear === true : opts[k] !== undefined));
    if (opts.agreement !== undefined) {
        if (flags.length) throw usageError(`give --agreement or --id with --add/--remove/--set/--clear/--from, not both (--${flags[0]} was given with it)`);
        const [agreed] = readAgreement(opts.agreement, { max: 1 });
        if (typeof agreed.to !== 'string') throw usageError(`agreement target ${agreed.id}: "to" must be text (the final tags, "a,b,c")`);
        if (agreed.from !== null && typeof agreed.from !== 'string') throw usageError(`agreement target ${agreed.id}: "from" must be text (the approved current tags, "a,b")`);
        if (agreed.to === '' && agreed.from === null) {
            throw usageError(`agreement target ${agreed.id}: an empty "to" (no tags at all) is accepted only with the approved current tags ("from"): it is the way back to a material with no tags`);
        }
        return { type: opts.type, ids: [agreed.id], mode: 'set', add: [], remove: [], set: parseTagList(agreed.to, `agreement target ${agreed.id}: "to"`, { allowEmpty: true }), from: agreed.from === null ? null : parseTagList(agreed.from, `agreement target ${agreed.id}: "from"`, { allowEmpty: true, max: Infinity }) };
    }
    if (opts.id === undefined || opts.id === '') throw usageError('--id is required (or --agreement)', 'The material id is the "materialId" of a row of qianchuan materials / material-atlases.');
    const modes = [opts.add !== undefined || opts.remove !== undefined ? 'add/remove' : null, opts.set !== undefined ? 'set' : null, opts.clear ? 'clear' : null].filter(Boolean);
    if (modes.length === 0) throw usageError('say what to do with the tags: --add, --remove, --set or --clear (or --agreement)');
    if (modes.length > 1) throw usageError(`one mode per run: ${modes.join(' and ')} were both given`);
    const ids = parseIdList(opts.id, { name: 'id', max: MAX_MATERIALS });
    const add = opts.add === undefined ? [] : parseTagList(opts.add, '--add');
    const remove = opts.remove === undefined ? [] : parseTagList(opts.remove, '--remove');
    const both = add.filter((n) => remove.includes(n));
    if (both.length) throw usageError(`--add and --remove both name the tag "${both[0].slice(0, 20)}"`);
    let mode = 'add';
    let set = [];
    if (opts.set !== undefined) {
        if (opts.set === '') throw usageError('--set needs at least one tag name (use --clear for no tags)');
        mode = 'set';
        set = parseTagList(opts.set, '--set');
    } else if (opts.clear) mode = 'clear';
    else if (add.length === 0) mode = 'remove';
    const batch = mode === 'add' && remove.length === 0 && opts.type !== 'atlas';
    if (ids.length > 1 && !batch) {
        throw usageError('several materials in one run are taken only for a pure --add on videos or images (the page\'s batch button); every other mode, and an atlas, takes one material');
    }
    if (opts.from !== undefined && ids.length > 1) throw usageError('--from is for one material; a batch carries no approved baseline');
    const from = opts.from === undefined ? null : parseTagList(opts.from, '--from', { allowEmpty: true, max: Infinity });
    return { type: opts.type, ids, mode, add, remove, set, from };
}

/** The tags a material should have afterwards, as an ordered list: computed from the list it reads now, the way the modal computes it. */
export function nextTags(current, spec) {
    if (spec.mode === 'set') return [...spec.set];
    if (spec.mode === 'clear') return [];
    // The modal sends the union through a Set (`Array.from(new Set(row.tags.concat(selected)))`): no name twice.
    const kept = [...new Set(current.filter((n) => !spec.remove.includes(n)))];
    return [...kept, ...spec.add.filter((n) => !kept.includes(n))];
}

/** One element of the update list for a material and its new tags, exactly as the modal's `getParams` builds it (see the header). */
export function tagElement(facts, tags) {
    if (facts.type === 'video') return { video_id: facts.apiId, tags, skip_empty_tags: false };
    if (facts.type === 'image') return { image_uri: facts.apiId, tags, skip_empty_tags: false };
    if (facts.type === 'atlas') return { material_id: facts.apiId, file_name: facts.name, tags, skip_empty_tags: false };
    throw new TypeError(`material-tags-set: no tag write for type "${String(facts?.type).slice(0, 40)}"`);
}

/** The tag library as it reads now: the names in it, the platform's total, whether every page was read (a library whose pages repeat rows was not) and how many rows came twice. */
async function readLibrary(t, account) {
    const list = await readTagLibrary(t, account, SCAN);
    return { names: new Set(list.rows.map((r) => r.tagName)), total: list.total, returned: list.rows.length, complete: list.complete, pages: list.pages, repeated: list.repeated };
}

/** What a run says about a row with no `tags` key whose whole new list it writes (see the header). */
const TAGS_KEY_NOTE = (n) => `${n} material(s) carry no "tags" key in the listing, which is read as "no tags" — an image row with tags was seen on 2026-10-01 (tags: [names]); nothing is known `
    + 'for video and atlas rows — so if this listing leaves them out this write REPLACES the tags the material really has (read it in the page first, or give --from with the tags it is approved to have). '
    + 'What they carried before is not read, so no restore entry is offered for them.';

/**
 * What a plan's `current` says for such a row when nobody approved a baseline (--from): the write base reads a value in parentheses as "not a value" (its spelling of an
 * unknown state) and keeps no restore entry for it — the entry would say "put back: no tags", which nothing read.
 */
export const ASSUMED_CURRENT = '(unknown: the listing row has no "tags" key)';

/** Why --remove / --clear cannot be judged for a row with no `tags` key. */
const KEYLESS_BLOCK = (mode) => 'the listing row carries no "tags" key, so the material\'s current tags are not known (an image row with tags was seen on 2026-10-01, carrying tags: [names]; '
    + `nothing is known for video and atlas rows): ${mode === 'clear' ? '--clear' : '--remove'} `
    + 'cannot tell whether there is anything to take off — give --from with the tags it has now ("" for none) once you have read them in the page';

/** What the read-back compares: the tag set as text, and the name (a rename is a side effect of a tag write). */
const stateOf = (facts, what) => ({ tagsText: tagsText(materialTagNames(facts, what)), name: facts.name });

/**
 * Whether a target's read-back still shows the tag set the listing showed BEFORE the write (`plan.tagsTextBefore`) — what a list that lags behind the write keeps showing for a while
 * (read-back.mjs). Only that is waited for: `observed` is undefined for a material the read-back could not find (waiting does not help one the listing did not return), and a set that
 * is anything else than the one from before — the requested one, or one that moved some other way — is an answer, which ends the wait. A row that had no `tags` key was read as "no
 * tags" (see A ROW WITHOUT A `tags` KEY), so a read-back that still shows none is the state from before as well. A plan whose requested set IS the one from before has nothing to wait for.
 */
export const stillBefore = (plan, observed) => observed !== undefined && observed.tagsText === plan.tagsTextBefore && plan.tagsTextBefore !== plan.desired;

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    // Every check of the arguments comes before a transport exists: nothing is opened, nothing is asked.
    checkAccountOption(opts);
    const spec = specOf(opts);
    const pageSize = positiveInt(opts, 'page-size', MAX_PAGE_SIZE);
    if (pageSize > MAX_PAGE_SIZE) throw usageError(`--page-size must be at most ${MAX_PAGE_SIZE}`);
    const maxPages = positiveInt(opts, 'max-pages', 10);
    checkOutOption(opts);
    const { type } = spec;
    const t = await makeWriteTransport(site, opts, ctx);
    try {
        identityAdvice(opts, ctx, t);
        const account = await qianchuanContext(t, opts);
        const whatOf = (id) => `素材 ${type} ${id}`;
        // The materials as they read now: their facts and tags, or why nothing can be written to them.
        const read = async (ids) => {
            const found = await findMaterials(t, account, type, ids, { pageSize, maxPages });
            const facts = new Map([...found.rows].map(([id, row]) => [id, materialFacts(row, type, whatOf(id))]));
            return { found, facts };
        };
        const { found, facts } = await read(spec.ids);
        const currentOf = (id) => materialTagNames(facts.get(id), whatOf(id));
        const targets = new Map(spec.ids.filter((id) => facts.has(id)).map((id) => {
            const current = currentOf(id);
            return [id, { current, next: nextTags(current, spec) }];
        }));
        // A tag that is to be ADDED must be in the library (the modal offers only those): read it once, when anything is to be added.
        const adding = [...targets.values()].some((x) => x.next.some((n) => !x.current.includes(n)));
        const library = adding ? await readLibrary(t, account) : null;
        const plans = spec.ids.map((id) => {
            const target = targets.get(id);
            if (target === undefined) {
                return { id, current: '(not found)', desired: tagsText(spec.mode === 'set' ? spec.set : spec.add), facts: null, ...absentFromListing(found, type, id) };
            }
            const f = facts.get(id);
            const { current, next } = target;
            const reasons = [];
            const entering = next.filter((n) => !current.includes(n));
            if (library !== null) {
                const absent = entering.filter((n) => !library.names.has(n));
                if (absent.length) {
                    reasons.push(`the tag(s) ${absent.map((n) => `"${n.slice(0, 20)}"`).join(', ')} are not in the library${library.complete ? '' : ` (${library.returned} of ${library.total ?? 'an unknown number of'} tags read, ${library.pages} page(s)${library.repeated > 0 ? `; ${library.repeated} row(s) came twice` : ''})`}: the page attaches only library tags — create ${absent.length > 1 ? 'them' : 'it'} first with qianchuan material-tag-create`);
                }
            }
            if (next.length > MAX_TAGS_PER_MATERIAL) reasons.push(`it would carry ${next.length} tags; the page allows at most ${MAX_TAGS_PER_MATERIAL} on a material`);
            if ([...current, ...next].some((n) => n.includes(','))) reasons.push('a tag name here has a comma, which the comma-separated lists of this command cannot carry');
            if (type === 'atlas' && f.name === '') reasons.push('the atlas has no name (fileName is empty): the page would send "-" as its name when it tags it, which this command does not do');
            const wanted = tagsText(next);
            // A row with no `tags` key does not say what the material carries: "nothing to change" from it is the listing's silence, not its word (see the header). It counts as
            // nothing to change only when the caller vouches for "no tags" (--from ""); otherwise --remove / --clear on it is blocked, and a --from the listing does not show is a conflict.
            const sameAsNow = tagsText(current) === wanted;
            const vouched = spec.from !== null && tagsText(spec.from) === tagsText(current);
            if (!f.hasTags && sameAsNow && spec.from === null) reasons.push(KEYLESS_BLOCK(spec.mode));
            // No tags key and no approved baseline: "no tags" is an assumption, so the plan does not present it as what the material reads (see ASSUMED_CURRENT).
            // `tagsTextBefore` is the tag set, as text, that the listing showed before the write: what the read-back is compared with (stillBefore). For a row with no `tags` key it is "" (how such a
            // row is read), although `current` above does not vouch for it.
            return {
                id, current: !f.hasTags && spec.from === null ? ASSUMED_CURRENT : tagsText(current), desired: wanted, noChange: sameAsNow && (f.hasTags || vouched), facts: f, next,
                tagsTextBefore: tagsText(current),
                approvedCurrent: spec.from === null ? undefined : tagsText(spec.from),
                conflictCheck: async () => {
                    const again = await read([id]);
                    return again.facts.has(id) ? tagsText(materialTagNames(again.facts.get(id), whatOf(id))) : null;
                },
                watched: { name: f.name },
                ...(reasons.length ? { blocked: reasons } : {}),
            };
        });
        // A row with no `tags` key is read as "no tags". Only an image row has been seen with tags (2026-10-01: it carried the key; nothing is known for video and atlas rows), and a missing
        // key is not taken for the listing's word: if the listing leaves the tags out, the write below (the material's WHOLE new list) would replace tags the material really has. Said once, when a write is (or, in a preview, would be)
        // about to go out — unless the caller said what the material has (--from). A --remove / --clear on such a row is blocked above, with its own reason.
        const untagged = plans.filter((p) => p.facts && !p.noChange && p.blocked === undefined && !p.facts.hasTags && spec.from === null).map((p) => p.id);
        const assumed = new Set(plans.filter((p) => p.facts && !p.facts.hasTags && spec.from === null).map((p) => p.id));
        const tagsKeyNote = untagged.length > 0 ? TAGS_KEY_NOTE(untagged.length) : undefined;
        if (tagsKeyNote !== undefined) ctx.note?.(`note: ${tagsKeyNote}`);
        const w = WRITES[type];
        const request = (accepted) => postParts(account, w.path, { [w.listKey]: accepted.map((p) => tagElement(p.facts, p.next)) });
        const answers = []; // the structure (never the values) of the answer, for the result
        let lastReadBack = null; // the last read-back listing: what it covered, how many of the asked materials it could not judge, and how many reads of the listing it took to get there
        // The read-back's clock (tagsSeen in the result): its zero is the moment the write request ended — its answer in hand, or the error that ended the wait for one — and a read is
        // timed when its listing is in hand. ctx.now where a test gives one, else the monotonic clock: only differences are used.
        const clock = typeof ctx.now === 'function' ? ctx.now : () => performance.now();
        let answeredAt = null;
        // the materials the read-back asks about; per read, the seconds since answeredAt; per material, the first read that showed its requested tags
        const timing = { asked: [], readsAfterSeconds: [], seen: new Map() };
        // A write the platform REFUSED applied nothing: its read-back is not waited for (read-back.mjs).
        const sending = watchRefusal(async (accepted) => {
            try {
                const sent = await sendWrite(t, site, buildCall(request(accepted)));
                answers.push(shapeOf(sent.envelope));
                return sent;
            } finally {
                answeredAt = clock();
            }
        });
        const outcome = await runWritePlan({
            execute: opts.execute, plans, idKind: 'materialId', endpointName: w.path.split('/').at(-1),
            attempts: () => writeAttempts(t),
            describeRequest: request,
            send: sending.send,
            // The page reads status_code only: nothing in `data` is known, so nothing is attributed from it (the read-back decides).
            parse: (data, parseOptions) => parseWriteResponse({}, parseOptions),
            // The 素材库 lists lag behind a write: while ANY asked material still shows the tags it had before the write, the listing is read again after each of this command's own waits
            // (TAGS_READ_BACK_WAITS_MS: 2.5, 4, 6, 10, 15, 20, 30, 30 s) — reads only, the write is never repeated. Nothing is waited for after a refusal, or for a material the read-back did
            // not find (stillBefore). Each read is timed, and the first read that shows a material with its requested tags is kept for it (tagsSeen). The fourth wait is announced
            // (readBackPause: LONG_WAIT_NOTE, once).
            verify: patientVerify(async (asked) => {
                const again = await read(asked.map((p) => p.id));
                const afterSeconds = answeredAt === null ? null : Math.round((clock() - answeredAt) / 100) / 10;
                lastReadBack = { read: again.found, notReturned: asked.filter((p) => !again.facts.has(p.id)).length, reads: (lastReadBack?.reads ?? 0) + 1 };
                timing.asked = asked.map((p) => p.id);
                timing.readsAfterSeconds.push(afterSeconds);
                const states = new Map([...again.facts].map(([id, f]) => [id, stateOf(f, whatOf(id))]));
                for (const p of asked) {
                    if (!timing.seen.has(p.id) && states.get(p.id)?.tagsText === p.desired) timing.seen.set(p.id, { read: lastReadBack.reads, afterSeconds });
                }
                return states;
            }, stillBefore, { pause: readBackPause(ctx), refused: () => sending.flag.refused, waits: TAGS_READ_BACK_WAITS_MS }),
            readValue: (row) => row.tagsText,
            watchFields: ['name'], expectFields: [],
            restorable: true, maxTargets: spec.ids.length,
        });
        const printedNames = [...spec.add, ...spec.remove, ...spec.set, ...[...targets.values()].flatMap((x) => x.current)];
        const report = lastReadBack === null ? null : readBackReport(lastReadBack.read, lastReadBack.notReturned, { maxPages });
        if (report?.note !== undefined) ctx.note?.(`note: ${report.note}`);
        // A batch has one restore entry per material, and the agreement of this command names ONE material: the way back is one run per entry.
        const batchNote = spec.ids.length > 1 && outcome.restore.length > 0
            ? 'a batch cannot be undone in one request: the agreement of this command names ONE material, so the restore is one run per material (one material per run) — write '
                + '{ "targets": [ { "id": <targetId>, "to": <to>, "from": <from> } ] } for each entry of restore and run it once'
            : undefined;
        // A material that was written on an assumed "no tags" has no restore entry (the base keeps none for the unknown baseline): say which, and what to do if it really had none.
        const unrestorable = outcome.items.filter((it) => assumed.has(it.targetId) && it.restore === null).map((it) => it.targetId);
        const assumedNote = unrestorable.length > 0
            ? `no restore entry is offered for ${unrestorable.join(', ')}: ${unrestorable.length === 1 ? 'its listing row carried' : 'their listing rows carried'} no "tags" key, so what ${unrestorable.length === 1 ? 'the material had' : 'the materials had'} `
                + `before the write was not read (an entry would be a guess) — if ${unrestorable.length === 1 ? 'it' : 'they'} carried no tags, --clear with --from "<the tags this run wrote>" takes the new ones off`
            : undefined;
        const restoreNote = [batchNote, assumedNote].filter((n) => n !== undefined).join('; ') || undefined;
        return finishWrite({
            site, command: 'material-tags-set', execute: opts.execute, run: outcome, ctx,
            extra: {
                type, mode: spec.mode, ...(spec.add.length ? { add: spec.add } : {}), ...(spec.remove.length ? { remove: spec.remove } : {}), ...(spec.mode === 'set' ? { set: spec.set } : {}),
                materials: spec.ids.map((id) => (targets.has(id)
                    ? { id, name: facts.get(id).name, nameField: facts.get(id).nameField, tagsKey: facts.get(id).hasTags ? 'present' : 'absent', tagsBefore: targets.get(id).current, tagsAfter: targets.get(id).next }
                    : { id, name: null, nameField: null, tagsKey: null, tagsBefore: null, tagsAfter: null })),
                listing: { found: found.rows.size, missing: found.missing.length, complete: found.complete, pagesRead: found.pagesRead, rowsRead: found.rowsRead, ...(found.repeated > 0 ? { repeatedRows: found.repeated } : {}) },
                library: library === null ? null : { total: library.total, returned: library.returned, complete: library.complete, pages: library.pages, ...(library.repeated > 0 ? { repeatedRows: library.repeated } : {}) },
                ...(report === null ? {} : { readBack: lastReadBack.reads > 1 ? { ...report.readBack, reads: lastReadBack.reads } : report.readBack }),
                ...(report?.note === undefined ? {} : { readBackNote: report.note }),
                // When the reads were made and at which read each material first showed its requested tags (null: no read did): what a real run measures the listing's lag by.
                ...(report === null ? {} : {
                    tagsSeen: {
                        waitsMs: [...TAGS_READ_BACK_WAITS_MS],
                        readsAfterSeconds: timing.readsAfterSeconds,
                        materials: timing.asked.map((id) => ({ id, read: timing.seen.get(id)?.read ?? null, afterSeconds: timing.seen.get(id)?.afterSeconds ?? null })),
                    },
                }),
                ...(tagsKeyNote === undefined ? {} : { tagsKeyNote }),
                ...(restoreNote === undefined ? {} : { restoreNote }),
                ...(answers.length ? { answerShape: answers[0] } : {}),
                ...(maskingNote(...printedNames) === undefined ? {} : { requestMasking: maskingNote(...printedNames) }),
            },
        });
    } finally {
        t.close();
    }
}
