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

// 2026-12-07 计划内达人主页视频打标（`--plan <planId>`，证据等级 A：rec-video-tag.json 拦截的真实点击请求与同录制列表请求，及 rec-card-video.json 推商品列表请求）：
//   - 不在素材库、仅在计划「素材 → 视频」标签页中的达人主页视频，点击打标弹窗同样请求 POST /ad/api/tool/v1/material/update-video-info，
//     但每个元素携带 `material_id`（计划素材列表中的 legoMid）：`{ video_id, material_id, tags: [name, …], skip_empty_tags: false }`（键序与页面一致，外层追加 `aavid`）。
//   - 写前读取与写后严格读回均通过计划详情（ad-detail-plus）+ 计划素材列表（POST /ad/api/pmc/v1/uni-promotion/material/list-required?reqFrom=uni-prom-creative-tab-list）
//     读取 `dimensions.materialTagList`（JSON 字符串数组，如 "[]" 或 "[\"标签\"]"）与 `dimensions.roi2MaterialVideoPlayInfo`（含 `VideoId`）。
//   - 严格写后读回校验：对计划内视频（尤其刚加进计划的视频），平台可能对 update-video-info 返回无报错但实际未落库；写后经读回核实该视频标签集合仍与目标不符时，
//     绝不判 VERIFIED_SUCCESS，而是如实判为 FAILED（保留 platformWrites: 1、清空 restore、写明平台未报错但读回未落库）。
//   - 若仅提供 --video-id / --material-id 而缺少 --plan，因无法定位计划内读回源，在参数校验阶段即显式拒绝（exit 2）。

import { positiveInt } from '../../args.mjs';
import { sleep } from '../../cdp.mjs';
import { usageError } from '../../errors.mjs';
import { OUTCOME, summarize } from '../../outcome.mjs';
import { reportedTotal } from '../../paging.mjs';
import { beijingDate, objectField, readJson } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { TRANSPORT_OPTIONS } from '../../transports.mjs';
import { SITES } from '../../sites.mjs';
import {
    AGREEMENT_HELP, AGREEMENT_OPTIONS, WRITE_HELP, WRITE_OPTIONS, finishWrite, identityAdvice, makeWriteTransport, parseIdList, readAgreement,
} from '../../write-command.mjs';
import { parseWriteResponse, runWritePlan, sendWrite, writeAttempts } from '../../write-plan.mjs';
import { ACCOUNT_HELP, ACCOUNT_OPTIONS, accountQuery, checkAccountOption, mismatch, qianchuanContext } from './common.mjs';
import { WRITES } from './material-rename.mjs';
import { MATERIAL_TYPES, MAX_PAGE_SIZE, absentFromListing, findMaterials, materialFacts, materialTagNames, readBackReport } from './material-state.mjs';
import { MAR_GOAL_LIVE, MAR_GOAL_PRODUCT, isOverallPlan, readPlanState } from './plan-state.mjs';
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

/** 计划内视频模式在第 4 次等待开始前的 stderr 提示（与素材库路径不同，提醒读取计划素材列表而非素材库 material-detail）。 */
export const PLAN_LONG_WAIT_NOTE = `the write was answered, but after ${READ_BACK_WAITS_MS.length + 1} reads of the plan's material list (${secondsOf(READ_BACK_WAITS_MS)} s of waiting) it still shows, for at least one video, `
    + 'the tags from before (the listing may lag, or the platform may not have persisted tags on this plan video). Reading on — reads only, the write is not sent again: at most '
    + `${TAGS_READ_BACK_WAITS_MS.length - READ_BACK_WAITS_MS.length} more reads and ${secondsOf(TAGS_READ_BACK_WAITS_MS) - secondsOf(READ_BACK_WAITS_MS)} s more of waiting, `
    + `${secondsOf(TAGS_READ_BACK_WAITS_MS)} s in all. Stopped now (Ctrl-C), the run ends with no result: read the plan's video list (qianchuan plan-live-videos) before acting, and do not send the write again.`;

/**
 * How to read a plan's video list again, by the plan's kind: `qianchuan plan-live-videos` reads 全域 · 推直播间 plans ONLY (it refuses every other plan), and no read command of its own exists
 * for a 推商品 plan's list — this command's preview reads it.
 */
const planRereadAdvice = (planId, marGoal) => (marGoal === MAR_GOAL_LIVE
    ? `read qianchuan plan-live-videos --id ${planId}`
    : `run this command again for plan ${planId} without --execute (a preview reads the same list: materials[].tagsBefore is what it shows now; qianchuan plan-live-videos reads 推直播间 plans only)`);

/** PLAN_LONG_WAIT_NOTE for a 推商品 plan: the same words, pointing at this command's preview instead of plan-live-videos (which refuses a plan that is not 推直播间). */
export const PLAN_PRODUCT_LONG_WAIT_NOTE = PLAN_LONG_WAIT_NOTE.replace(
    'read the plan\'s video list (qianchuan plan-live-videos) before acting',
    'read the plan\'s video list (this command again without --execute, a preview: materials[].tagsBefore; qianchuan plan-live-videos reads 推直播间 plans only) before acting',
);

/**
 * The read-back's pause (patientVerify's `pause`), one per run: ctx.sleep where a test gives one, else a real wait (cdp.mjs; a real run has no ctx.sleep). As the first wait past the shared
 * ones begins (the fourth), it says `note` (default LONG_WAIT_NOTE) once through ctx.note — before that wait, so a run stopped in it has said it.
 */
export function readBackPause(ctx, { note = LONG_WAIT_NOTE } = {}) {
    let begun = 0;
    return (ms) => {
        begun += 1;
        if (begun === READ_BACK_WAITS_MS.length + 1) ctx.note?.(`note: ${note}`);
        return (ctx.sleep ?? sleep)(ms);
    };
}
/** The most tags one material carries: the modal's `maxSize` (default 10) and its own words, "单个素材最多添加10个标签". */
export const MAX_TAGS_PER_MATERIAL = 10;
/** The most materials one batch takes: the library tables' largest page size (a selection is of the rows on the page). */
export const MAX_MATERIALS = 50;
const SCAN = Object.freeze({ pageSize: TAG_PAGE_SIZE, maxPages: 10 });

export const PLAN_MATERIAL_LIST_PATH = '/ad/api/pmc/v1/uni-promotion/material/list-required';
export const CREATIVE_TAB_REQ_FROM = 'uni-prom-creative-tab-list';
export const PLAN_LIVE_DATASET_KEY = 'site_promotion_post_data_video';
export const PLAN_PRODUCT_DATASET_KEY = 'overall_roi_promotion_matrial_tab_video_product';
const PLAN_VIDEO_DIMENSIONS = Object.freeze([
    'material_id',
    'roi2_material_status',
    'roi2_material_video_type',
    'roi2_material_video_name',
    'roi2_material_video_play_info',
    'material_tag_list',
    'roi2_material_show_status',
    'roi2_material_show_status_reason',
    'roi2_material_upload_time',
]);
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const present = (v) => v !== undefined && v !== null;
const DIGIT_ID = /^[1-9]\d{0,31}$/;
const VIDEO_ID = /^[A-Za-z0-9_-]{4,64}$/;

export const options = {
    type: { type: 'string' }, plan: { type: 'string' }, id: { type: 'string' }, 'material-id': { type: 'string' }, 'video-id': { type: 'string' },
    add: { type: 'string' }, remove: { type: 'string' }, set: { type: 'string' }, clear: { type: 'boolean' }, from: { type: 'string' },
    'page-size': { type: 'string' }, 'max-pages': { type: 'string' },
    ...AGREEMENT_OPTIONS, ...ACCOUNT_OPTIONS, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy qianchuan material-tags-set — put tags on materials of the 素材库, or take them off (WRITE: a preview unless --execute)

Drives the 「添加标签」 弹窗 of the 视频库 / 图片库 / 图文库 pages (a row's 标签 pencil, and the batch button) and of a plan's 素材 → 视频 tab: update-video-info / update-image-info / update-atlas-info
with the material's tags. The platform sets the material's tag list; tags are tag NAMES from the account's 标签库 (qianchuan material-tags); nothing else changes.

  --type <t>           video | image | atlas (required unless --plan is given, which defaults to video; atlas = 图文)
  --plan <planId>      tag video(s) inside a plan's 素材 list (e.g. 达人主页视频 not in 素材库), sending video_id + material_id; pre-read and strict read-back use the plan's material list
  --id <materialId>[,…]  the material(s) — the "materialId" of a row of qianchuan materials / material-atlases (or materialId / legoMid of the plan's 素材 list with --plan). One id, except a pure --add on videos or images (at most ${MAX_MATERIALS})
  --material-id <id>[,…] alias for --id in --plan mode (requires --plan; cannot be combined with --id)
  --video-id <vid>     (requires --plan; one video) VOD video_id (e.g. from the plan's 素材 list). Alone: locates the video in the plan list; with --id / --material-id: cross-checks it matches the row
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
(with --plan, each element also carries material_id from the plan's 素材 list: { video_id, material_id, tags: [name, …], skip_empty_tags: false }; image: update-image-info, images_update_list, image_uri; 图文: update-atlas-info, carousel_update_list, material_id, file_name, tags, skip_empty_tags: false). tags is the material's WHOLE new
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
Plan video mode (--plan <planId>): reads the plan detail (ad-detail-plus) and the plan's 素材 list (POST ${PLAN_MATERIAL_LIST_PATH}?reqFrom=${CREATIVE_TAB_REQ_FROM}) for 推直播间 (marGoal 2) and 推商品 (marGoal 1) plans, sends video_id + material_id to update-video-info (evidence grade A for 推直播间, 2026-12-07), and performs STRICT post-write read-back against the plan's material list: if update-video-info reports no error but read-back still observes old/empty/mismatched tags on the video row, the target is reported as FAILED (never VERIFIED_SUCCESS, exit 1, restore cleared) because the platform can silently drop tag writes on newly added plan videos. --video-id and --material-id require --plan so read-back always has a verified source. A 乘方 推直播间 plan (adlabScene 1) is blocked: its 素材 tab is another module, never captured. The plan's list is read with the page's one captured filter (投放中: roi2_material_status 1, video type 11): a video in another state is not found here. A restore entry of a plan-mode run is applied with --plan <planId> --agreement <file> (without --plan the video is looked for in the 素材库, where a plan-only video is not).
The 图文 listing this reads answered on the real account on 2026-10-01 (rows with an images list of webUri entries); an answer of another shape ends the run before any write.
A row without a tags key reads as "no tags", which this command does not take for the listing's word (an image row without tags was seen to have no tags key and a tagged one to carry tags: [names], 2026-10-01; not
known for video and atlas rows): --add and --set write the whole list anyway and say so
once (a preview too; tagsKeyNote in the result); --remove and --clear are BLOCKED for such a row unless --from says what it has ("" for none). What such a material had before is not
read, so a write to it has NO restore entry (restoreNote names it) unless --from approved a baseline: an entry that says "no tags" would clear tags nobody read.
A batch's restore is one run per material: the agreement of this command names one material (restoreNote in the result).
Really run on 2026-10-01, in the second acceptance batch, on one image that batch had uploaded and a tag it had made: --add of that tag — applied (a raw read later showed the row carrying it) but ACCEPTED_UNVERIFIED,
because the listing did not show the tag within the 2.5, 4 and 6 s waits it had then; the same command again — NO_CHANGE_NEEDED, nothing sent (the image already carried the tag). The request that was sent and the shape of the answer
were recorded by the command (evidence grade A, masked, image form): the source header lists them. Not run for real: a video or an atlas, --remove, --set, --clear, several materials, an agreement, --plan.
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
    let planId = null;
    if (opts.plan !== undefined) {
        if (opts.plan === '') throw usageError('--plan needs a plan id (digits)');
        [planId] = parseIdList(opts.plan, { name: 'plan', max: 1 });
        if (opts.type !== undefined && opts.type !== 'video') throw usageError('--plan is only supported for video materials (--type video)');
    }
    // 达人主页视频不在素材库中，无按单视频 ID 读标签接口；若只给 --video-id / --material-id 而缺少 --plan，无法定位写后读回源，直接显式拒绝。
    if (planId === null && (opts['video-id'] !== undefined || opts['material-id'] !== undefined)) {
        const given = opts['video-id'] !== undefined ? '--video-id' : '--material-id';
        throw usageError(
            `${given} requires --plan <planId>: plan-only creator videos are not in the account's 素材库, so --plan is required to read current tags and perform strict post-write read-back verification`,
            'Pass --plan <planId> (from qianchuan uni-live-campaigns / uni-campaigns), or use --type video --id <materialId> for a video in the 素材库.',
        );
    }
    const type = opts.type ?? (planId !== null ? 'video' : undefined);
    if (type === undefined || !MATERIAL_TYPES.includes(type)) throw usageError('--type must be video, image or atlas');
    const flags = ['id', 'material-id', 'video-id', 'add', 'remove', 'set', 'clear', 'from'].filter((k) => (k === 'clear' ? opts.clear === true : opts[k] !== undefined));
    if (opts.agreement !== undefined) {
        if (flags.length) throw usageError(`give --agreement or --id with --add/--remove/--set/--clear/--from, not both (--${flags[0]} was given with it)`);
        const [agreed] = readAgreement(opts.agreement, { max: 1 });
        if (typeof agreed.to !== 'string') throw usageError(`agreement target ${agreed.id}: "to" must be text (the final tags, "a,b,c")`);
        if (agreed.from !== null && typeof agreed.from !== 'string') throw usageError(`agreement target ${agreed.id}: "from" must be text (the approved current tags, "a,b")`);
        if (agreed.to === '' && agreed.from === null) {
            throw usageError(`agreement target ${agreed.id}: an empty "to" (no tags at all) is accepted only with the approved current tags ("from"): it is the way back to a material with no tags`);
        }
        return {
            type,
            ...(planId === null ? {} : { planId }),
            ids: [agreed.id],
            mode: 'set',
            add: [],
            remove: [],
            set: parseTagList(agreed.to, `agreement target ${agreed.id}: "to"`, { allowEmpty: true }),
            from: agreed.from === null ? null : parseTagList(agreed.from, `agreement target ${agreed.id}: "from"`, { allowEmpty: true, max: Infinity }),
        };
    }
    if (opts.id !== undefined && opts['material-id'] !== undefined) {
        throw usageError('give --id or --material-id, not both');
    }
    let videoId = null;
    if (opts['video-id'] !== undefined) {
        if (typeof opts['video-id'] !== 'string' || !VIDEO_ID.test(opts['video-id'])) {
            throw usageError('--video-id must be a single video id (4-64 letters, digits, _ or -)');
        }
        videoId = opts['video-id'];
    }
    const idFlag = opts['material-id'] !== undefined ? 'material-id' : 'id';
    const rawId = opts['material-id'] !== undefined ? opts['material-id'] : opts.id;
    if ((rawId === undefined || rawId === '') && videoId === null) {
        if (opts['material-id'] === '') throw usageError('--material-id needs at least one material id (digits)');
        if (planId !== null) {
            throw usageError('--id / --material-id or --video-id is required (or --agreement)', 'Give the video\'s materialId (legoMid) and/or videoId from the plan\'s 素材 list (a 推直播间 plan: qianchuan plan-live-videos; a 推商品 plan: the plan page\'s 素材 tab — plan-live-videos reads 推直播间 plans only).');
        }
        throw usageError('--id is required (or --agreement)', 'The material id is the "materialId" of a row of qianchuan materials / material-atlases.');
    }
    if (rawId === '' && videoId !== null) {
        throw usageError(`--${idFlag} needs at least one material id (digits)`);
    }
    const modes = [opts.add !== undefined || opts.remove !== undefined ? 'add/remove' : null, opts.set !== undefined ? 'set' : null, opts.clear ? 'clear' : null].filter(Boolean);
    if (modes.length === 0) throw usageError('say what to do with the tags: --add, --remove, --set or --clear (or --agreement)');
    if (modes.length > 1) throw usageError(`one mode per run: ${modes.join(' and ')} were both given`);
    const ids = rawId === undefined ? [] : parseIdList(rawId, { name: idFlag, max: MAX_MATERIALS });
    if (videoId !== null && ids.length > 1) throw usageError('--video-id can only be used with a single material');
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
    const batch = mode === 'add' && remove.length === 0 && type !== 'atlas';
    if (ids.length > 1 && !batch) {
        throw usageError('several materials in one run are taken only for a pure --add on videos or images (the page\'s batch button); every other mode, and an atlas, takes one material');
    }
    if (opts.from !== undefined && ids.length > 1) throw usageError('--from is for one material; a batch carries no approved baseline');
    const from = opts.from === undefined ? null : parseTagList(opts.from, '--from', { allowEmpty: true, max: Infinity });
    return { type, ...(planId === null ? {} : { planId }), ids, ...(videoId === null ? {} : { videoId }), mode, add, remove, set, from };
}

/** The tags a material should have afterwards, as an ordered list: computed from the list it reads now, the way the modal computes it. */
export function nextTags(current, spec) {
    if (spec.mode === 'set') return [...spec.set];
    if (spec.mode === 'clear') return [];
    // The modal sends the union through a Set (`Array.from(new Set(row.tags.concat(selected)))`): no name twice.
    const kept = [...new Set(current.filter((n) => !spec.remove.includes(n)))];
    return [...kept, ...spec.add.filter((n) => !kept.includes(n))];
}

/** One element of the update list for a material and its new tags, exactly as the modal's `getParams` builds it (see the header and rec-video-tag.json). */
export function tagElement(facts, tags) {
    if (facts.type === 'video') {
        return facts.planVideo
            ? { video_id: facts.apiId, material_id: facts.materialId, tags, skip_empty_tags: false }
            : { video_id: facts.apiId, tags, skip_empty_tags: false };
    }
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

/** 构造计划内视频素材列表请求体（POST /ad/api/pmc/v1/uni-promotion/material/list-required），对齐推直播间与推商品真实抓包。 */
export function planVideosListBody({ planState, day, limit = MAX_PAGE_SIZE, offset = 0 }) {
    if (planState?.marGoal === MAR_GOAL_LIVE) {
        if (typeof planState.awemeId !== 'string' || !DIGIT_ID.test(planState.awemeId)) {
            throw new TypeError('planVideosListBody: awemeId must be a digit id for 推直播间 plans');
        }
        if (!Number.isSafeInteger(planState.smartBidType)) {
            throw new TypeError('planVideosListBody: smartBidType must be an integer for 推直播间 plans');
        }
        return {
            DataSetKey: PLAN_LIVE_DATASET_KEY,
            Metrics: ['stat_cost_for_roi2'],
            Filters: {
                ConditionRelationshipType: 1,
                Conditions: [
                    { Field: 'query_type', Operator: 7, Values: ['all'] },
                    { Field: 'roi2_material_type_v3', Operator: 7, Values: ['1001'] },
                    { Field: 'marketing_goal', Operator: 7, Values: ['2'] },
                    { Field: 'aggregate_smart_bid_type', Operator: 7, Values: [String(planState.smartBidType)] },
                    { Field: 'roi2_material_status', Operator: 7, Values: ['1'] },
                    { Field: 'anchor_id', Operator: 7, Values: [planState.awemeId] },
                    { Field: 'roi2_material_video_type', Operator: 7, Values: ['11'] },
                ],
            },
            StartTime: `${day} 00:00:00`,
            EndTime: `${day} 23:59:59`,
            PageParams: { Limit: limit, Offset: offset },
            OrderBy: [{ Type: 2, Field: 'stat_cost_for_roi2' }],
            Dimensions: [...PLAN_VIDEO_DIMENSIONS],
            reqFrom: CREATIVE_TAB_REQ_FROM,
        };
    }
    if (planState?.marGoal === MAR_GOAL_PRODUCT) {
        if (typeof planState.id !== 'string' || !DIGIT_ID.test(planState.id)) {
            throw new TypeError('planVideosListBody: planState.id must be a digit id for 推商品 plans');
        }
        return {
            DataSetKey: PLAN_PRODUCT_DATASET_KEY,
            Metrics: ['stat_cost_for_overall_roi2'],
            Filters: {
                ConditionRelationshipType: 1,
                Conditions: [
                    { Field: 'query_type', Operator: 7, Values: ['all'] },
                    { Field: 'roi2_material_type_v3', Operator: 7, Values: ['1001'] },
                    { Field: 'marketing_goal', Operator: 7, Values: ['1'] },
                    { Field: 'roi2_material_status', Operator: 7, Values: ['1'] },
                    { Field: 'ad_id', Operator: 7, Values: [planState.id] },
                    { Field: 'roi2_material_video_type', Operator: 7, Values: ['11'] },
                ],
            },
            StartTime: `${day} 00:00:00`,
            EndTime: `${day} 23:59:59`,
            PageParams: { Limit: limit, Offset: offset },
            OrderBy: [{ Type: 2, Field: 'stat_cost_for_overall_roi2' }],
            Dimensions: [...PLAN_VIDEO_DIMENSIONS],
            reqFrom: CREATIVE_TAB_REQ_FROM,
        };
    }
    throw new TypeError(`planVideosListBody: unsupported marGoal "${String(planState?.marGoal).slice(0, 40)}"`);
}

/** 检查计划状态是否支持通过计划素材列表读取与回查视频标签；不支持时返回阻断原因，否则返回 null。 */
export function planStateBlockReason(planState) {
    if (planState.deleted) {
        return `plan ${planState.id} reads as deleted (adDeliveryType ${planState.adDeliveryType}): nothing is sent`;
    }
    if (planState.marGoal === MAR_GOAL_LIVE) {
        // The same refusal as plan-live-videos (readLivePlanForVideos): the list request below is the 全域 · 推直播间 plan's; a 乘方 plan's tab is another module.
        if (isOverallPlan(planState)) {
            return `plan ${planState.id} is a 乘方 plan (adlabScene ${planState.adlabScene}): its 素材 → 视频 tab uses module overallPromLiveMaterialVideo, whose request/answer was never captured; nothing is sent`;
        }
        if (planState.awemeId === null) {
            return `plan ${planState.id}'s detail names no 抖音号 (boundUser[0].id), which the plan video list requires: nothing is sent`;
        }
        if (!Number.isSafeInteger(planState.smartBidType)) {
            return `plan ${planState.id}'s smartBidType reads ${JSON.stringify(planState.smartBidType)}, not an integer: nothing is sent`;
        }
        return null;
    }
    if (planState.marGoal === MAR_GOAL_PRODUCT) return null;
    return `plan ${planState.id} has marGoal ${planState.marGoal} (${planState.kind}); --plan supports 推直播间 (marGoal 2) and 推商品 (marGoal 1) plans only`;
}

/** 解析计划视频行中的 `roi2MaterialVideoPlayInfo.value`：在 JSON.parse 前提取 19 位 `AwemeItemId` 防精度丢失，并取出 `VideoId` 与 `Title`。 */
export function parsePlanVideoPlayInfo(rawText, what) {
    if (rawText === undefined || rawText === null || (typeof rawText === 'string' && rawText.trim() === '')) {
        return { videoId: null, awemeItemId: null, title: null };
    }
    if (typeof rawText !== 'string') throw mismatch(what, '"roi2MaterialVideoPlayInfo.value" is not text');
    const idMatch = /"AwemeItemId"\s*:\s*"?([1-9]\d{0,31})"?/.exec(rawText);
    const awemeItemId = idMatch ? idMatch[1] : null;
    let parsed;
    try {
        parsed = JSON.parse(rawText);
    } catch {
        throw mismatch(what, '"roi2MaterialVideoPlayInfo.value" is not valid JSON');
    }
    if (!isObject(parsed)) throw mismatch(what, '"roi2MaterialVideoPlayInfo.value" is not a JSON object');
    const videoId = typeof parsed.VideoId === 'string' && parsed.VideoId !== '' ? parsed.VideoId : null;
    const title = typeof parsed.Title === 'string' && parsed.Title !== '' ? parsed.Title : null;
    return { videoId, awemeItemId, title };
}

/** 严格解析计划视频行中的 `dimensions.materialTagList`：真实抓包为空 `"[]"` 或 JSON 字符串数组 `'["标签"]'`；异常形态抛 SCHEMA_MISMATCH。 */
export function parsePlanMaterialTags(dim, what) {
    if (!present(dim)) return { hasTags: false, tags: undefined };
    if (!isObject(dim)) throw mismatch(what, '"dimensions.materialTagList" is not an object');
    const raw = dim.value;
    if (!present(raw) || raw === '') return { hasTags: false, tags: undefined };
    if (typeof raw !== 'string') throw mismatch(what, '"dimensions.materialTagList.value" is not text');
    const trimmed = raw.trim();
    if (trimmed === '' || trimmed === 'null') return { hasTags: false, tags: undefined };
    let parsed;
    try {
        parsed = JSON.parse(trimmed);
    } catch {
        throw mismatch(what, '"dimensions.materialTagList.value" is not valid JSON');
    }
    if (!Array.isArray(parsed)) throw mismatch(what, '"dimensions.materialTagList.value" is not a JSON list of tag names');
    parsed.forEach((tag, i) => {
        if (typeof tag !== 'string' || tag === '') throw mismatch(what, `"dimensions.materialTagList" entry ${i} is not a tag name (non-empty text)`);
    });
    return { hasTags: true, tags: [...parsed] };
}

/** 将单行 `material/list-required` 维度投影为与 `materialFacts` 同形的计划视频 facts 对象。 */
export function planVideoFacts(entry, what) {
    if (!isObject(entry) || !isObject(entry.dimensions)) throw mismatch(what, 'missing "dimensions" object');
    const d = entry.dimensions;
    if (!isObject(d.materialId)) throw mismatch(what, '"dimensions.materialId" is missing or not an object');
    const rawMid = d.materialId.value;
    if (typeof rawMid === 'number' && !Number.isSafeInteger(rawMid)) {
        throw mismatch(what, '"dimensions.materialId.value" is a number too large to be read exactly (ids above 2^53 are rounded when parsed)');
    }
    const materialId = typeof rawMid === 'string' ? rawMid : typeof rawMid === 'number' ? String(rawMid) : null;
    if (materialId === null || !DIGIT_ID.test(materialId)) {
        throw mismatch(what, '"dimensions.materialId.value" is not a digit id');
    }
    const playDim = d.roi2MaterialVideoPlayInfo;
    if (present(playDim) && !isObject(playDim)) throw mismatch(what, '"dimensions.roi2MaterialVideoPlayInfo" is not an object');
    const play = parsePlanVideoPlayInfo(playDim?.value, what);
    const nameDim = d.roi2MaterialVideoName;
    if (present(nameDim) && !isObject(nameDim)) throw mismatch(what, '"dimensions.roi2MaterialVideoName" is not an object');
    if (present(nameDim?.value) && typeof nameDim.value !== 'string') throw mismatch(what, '"dimensions.roi2MaterialVideoName.value" is not text');
    const name = (typeof nameDim?.value === 'string' && nameDim.value !== '' ? nameDim.value : play.title) ?? '';
    const tagInfo = Object.hasOwn(d, 'materialTagList') ? parsePlanMaterialTags(d.materialTagList, what) : { hasTags: false, tags: undefined };
    return {
        type: 'video',
        planVideo: true,
        materialId,
        name,
        nameField: 'roi2MaterialVideoName',
        apiId: play.videoId,
        apiIdField: 'roi2MaterialVideoPlayInfo.VideoId',
        awemeItemId: play.awemeItemId,
        hasTags: tagInfo.hasTags,
        tags: tagInfo.tags,
    };
}

/** 解析单页 `POST /ad/api/pmc/v1/uni-promotion/material/list-required` 响应。 */
export function planVideosPage(json, what, { offset = 0 } = {}) {
    const data = objectField(json, 'data', what);
    const statsData = objectField(data, 'statsData', what);
    let total = null;
    for (const [label, raw] of [
        ['data.statsData.totalCount', statsData.totalCount],
        ['data.pagination.totalNum', isObject(data.pagination) ? data.pagination.totalNum : undefined],
        ['data.totalNum', data.totalNum],
    ]) {
        if (!present(raw)) continue;
        const n = reportedTotal(raw);
        if (n === null) throw mismatch(what, `"${label}" is not a row count`);
        if (total === null) total = n;
    }
    if (present(data.pagination) && !isObject(data.pagination)) throw mismatch(what, '"data.pagination" is not an object');
    const rawRows = statsData.rows;
    let rows;
    if (Array.isArray(rawRows)) rows = rawRows;
    else if (!present(rawRows) && total === 0) rows = [];
    else throw mismatch(what, '"data.statsData.rows" is not a list');
    if (rows.length === 0 && total !== null && total > offset) {
        throw mismatch(what, `"data.statsData.rows" is empty although total is ${total}${offset ? ` (offset ${offset})` : ''}`);
    }
    return { list: rows.map((entry, i) => planVideoFacts(entry, `${what} row ${i}`)), total };
}

/** 分页读取计划素材列表，按 materialId（`ids`）或 VOD `videoId` 精确定位视频。 */
export async function findPlanVideos(t, account, planState, { ids = [], videoId = null, day = beijingDate(0), pageSize = MAX_PAGE_SIZE, maxPages = 10 } = {}) {
    const site = SITES.qianchuan;
    const byIds = ids.length > 0;
    const wanted = new Set(ids.map(String));
    const rows = new Map();
    const seen = new Map();
    const shown = new Set();
    const matchedByVideoId = [];
    let repeated = 0;
    let rowsRead = 0;
    let pagesRead = 0;
    let more = true;
    for (let page = 1; page <= maxPages && more; page += 1) {
        const what = `计划 ${planState.id} 视频素材列表 page ${page}`;
        const offset = (page - 1) * pageSize;
        const request = buildRequest({
            site,
            method: 'POST',
            path: PLAN_MATERIAL_LIST_PATH,
            query: { reqFrom: CREATIVE_TAB_REQ_FROM, ...accountQuery(account) },
            body: planVideosListBody({ planState, day, limit: pageSize, offset }),
        });
        const answer = planVideosPage(await readJson(t, site, request, { what }), what, { offset });
        pagesRead += 1;
        rowsRead += answer.list.length;
        if (answer.total !== null && rowsRead > answer.total) {
            throw mismatch(what, `the listing returned ${rowsRead} rows, more than its own total of ${answer.total}`);
        }
        more = answer.total !== null ? rowsRead < answer.total && answer.list.length > 0 : answer.list.length >= pageSize;
        for (const f of answer.list) {
            if (shown.has(f.materialId)) repeated += 1;
            else shown.add(f.materialId);
            if (byIds) {
                if (!wanted.has(f.materialId)) continue;
                seen.set(f.materialId, (seen.get(f.materialId) ?? 0) + 1);
                rows.set(f.materialId, f);
            } else if (videoId !== null && f.apiId === videoId) {
                if (!rows.has(f.materialId)) {
                    rows.set(f.materialId, f);
                    matchedByVideoId.push(f.materialId);
                }
            }
        }
        for (const [id, n] of seen) {
            if (n > 1) throw mismatch(what, `the plan video list shows material ${id} ${n} times`);
        }
        if (byIds && rows.size === wanted.size) break;
    }
    const missing = byIds ? [...wanted].filter((id) => !rows.has(id)) : (matchedByVideoId.length === 0 && videoId !== null ? [videoId] : []);
    return { rows, missing, matchedByVideoId, complete: !more && repeated === 0, pagesRead, rowsRead, repeated };
}

/** What the plan list's fixed filter leaves out, said where a video is not found in it (the request is the captured one; other filter values were never captured). */
export const PLAN_LIST_FILTER_NOTE = "the plan's list is read with the one filter the page was captured sending — 投放中 (roi2_material_status 1), video type 11 — so a video in another state is not found here";

/** 计划模式下找不到视频时的原因构造（与素材库 absentFromListing 对称）。 */
function absentFromPlanListing(found, planId, label, id) {
    if (found.complete) {
        return { located: false, previewDetail: `${label} ${id} is not in plan ${planId}'s video list (${found.rowsRead} rows read; ${PLAN_LIST_FILTER_NOTE}); nothing is sent for it` };
    }
    if (found.repeated > 0) {
        return { blocked: `${label} ${id} was not among the ${found.rowsRead} rows of the ${found.pagesRead} plan listing page(s) read, and that listing repeated ${found.repeated} row(s) (it shifted while it was read), so the pages prove nothing about it: read it again` };
    }
    return { blocked: `${label} ${id} was not among the ${found.rowsRead} rows of the ${found.pagesRead} plan listing page(s) read (the listing has more: raise --max-pages; ${PLAN_LIST_FILTER_NOTE})` };
}

/** 计划模式下读回列表被截断或重复行时的提示（提示复查计划素材列表，不误导去查素材库 material-detail）。 */
function planReadBackReport(read, notReturned, { maxPages, planId, marGoal }) {
    const base = readBackReport(read, notReturned, { maxPages });
    if (!base.readBack.cut) return base;
    const note = read.repeated > 0
        ? `the read-back of plan ${planId}'s video list repeated ${read.repeated} row(s) (it shifted while it was read), so it cannot confirm the tags: ${planRereadAdvice(planId, marGoal)} before acting`
        : `the read-back of plan ${planId}'s video list was cut at --max-pages (${read.pagesRead} page${read.pagesRead === 1 ? '' : 's'}, ${read.rowsRead} rows) without reaching its end: `
            + `raise --max-pages or ${planRereadAdvice(planId, marGoal)} before acting`;
    return { readBack: base.readBack, note };
}

/**
 * 计划内视频严格写后读回校验：若 update-video-info 未报错，但读回已明确拿到该视频行且其标签集合仍不等于期望值
 * （例如刚加进计划的视频平台静默未落库），绝不判 VERIFIED_SUCCESS 或模糊留作 ACCEPTED_UNVERIFIED，而是如实判为 FAILED，
 * 清空该目标的 restore，并在 detail 写明平台未报错但读回未落库。
 */
export function enforcePlanReadBack(outcome, { planId, observedIds, verifyThrew, reads }) {
    if (!outcome.executed || outcome.stop !== null || verifyThrew) return outcome;
    const dropped = new Set();
    const items = outcome.items.map((it) => {
        if (it.outcome !== OUTCOME.ACCEPTED_UNVERIFIED || !observedIds.has(it.targetId)) return it;
        if (String(it.observedValue ?? '') === String(it.desiredValue ?? '')) return it;
        dropped.add(it.targetId);
        const obs = it.observedValue === '' ? '(none)' : String(it.observedValue ?? '(none)');
        const want = it.desiredValue === '' ? '(none)' : String(it.desiredValue ?? '(none)');
        return {
            ...it,
            outcome: OUTCOME.FAILED,
            restore: null,
            detail: `write request returned no error, but strict read-back from plan ${planId}'s material list (${reads} read${reads === 1 ? '' : 's'}) confirmed the tags were NOT saved `
                + `(read back: ${obs}; expected: ${want}) — the platform silently did not persist the tag change. Nothing was retried.`,
        };
    });
    if (dropped.size === 0) return outcome;
    const restore = outcome.restore.filter((r) => !dropped.has(r.targetId));
    return { ...outcome, items, summary: summarize(items), restore };
}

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
    const isPlanMode = spec.planId !== undefined;
    const t = await makeWriteTransport(site, opts, ctx);
    try {
        identityAdvice(opts, ctx, t);
        const account = await qianchuanContext(t, opts);
        const whatOf = (id) => (isPlanMode ? `计划 ${spec.planId} 视频 ${id}` : `素材 ${type} ${id}`);
        const day = isPlanMode ? beijingDate(0) : null;
        const planState = isPlanMode ? await readPlanState(t, account, spec.planId) : null;
        const planBlocked = isPlanMode ? planStateBlockReason(planState) : null;

        // 写前读取与写后读回共用的查询函数：素材库路径读 materials/atlases 列表，计划路径读 material/list-required。
        const read = async (ids, { videoId = null } = {}) => {
            if (isPlanMode) {
                const found = await findPlanVideos(t, account, planState, { ids, videoId, day, pageSize, maxPages });
                return { found, facts: found.rows };
            }
            const found = await findMaterials(t, account, type, ids, { pageSize, maxPages });
            const facts = new Map([...found.rows].map(([id, row]) => [id, materialFacts(row, type, whatOf(id))]));
            return { found, facts };
        };

        let found = null;
        let facts = new Map();
        let targetIds = spec.ids;
        let idKind = 'materialId';
        let ambiguousVideoMatches = null;
        if (planBlocked === null) {
            const initial = await read(spec.ids, { videoId: spec.ids.length === 0 ? spec.videoId ?? null : null });
            found = initial.found;
            facts = initial.facts;
            if (isPlanMode && spec.ids.length === 0 && spec.videoId !== undefined) {
                if (found.matchedByVideoId.length === 1) {
                    targetIds = [found.matchedByVideoId[0]];
                } else {
                    targetIds = [spec.videoId];
                    idKind = 'videoId';
                    if (found.matchedByVideoId.length > 1) ambiguousVideoMatches = found.matchedByVideoId;
                }
            }
        } else if (spec.ids.length === 0 && spec.videoId !== undefined) {
            targetIds = [spec.videoId];
            idKind = 'videoId';
        }

        const currentOf = (id) => materialTagNames(facts.get(id), whatOf(id));
        const targets = new Map(targetIds.filter((id) => facts.has(id)).map((id) => {
            const current = currentOf(id);
            return [id, { current, next: nextTags(current, spec) }];
        }));
        // A tag that is to be ADDED must be in the library (the modal offers only those): read it once, when anything is to be added.
        const adding = [...targets.values()].some((x) => x.next.some((n) => !x.current.includes(n)));
        const library = adding ? await readLibrary(t, account) : null;
        const fallbackDesired = tagsText(spec.mode === 'set' ? spec.set : spec.mode === 'clear' ? [] : spec.add);
        const plans = targetIds.map((id) => {
            if (planBlocked !== null) {
                return { id, current: '(plan unavailable)', desired: fallbackDesired, facts: null, blocked: [planBlocked] };
            }
            if (ambiguousVideoMatches !== null) {
                return {
                    id, current: '(ambiguous)', desired: fallbackDesired, facts: null,
                    blocked: [`video_id "${id}" matched ${ambiguousVideoMatches.length} rows in plan ${spec.planId}'s video list (${ambiguousVideoMatches.join(', ')}): pass --material-id to pick one`],
                };
            }
            const target = targets.get(id);
            if (target === undefined) {
                const absence = isPlanMode
                    ? absentFromPlanListing(found, spec.planId, idKind === 'videoId' ? 'video_id' : 'material', id)
                    : absentFromListing(found, type, id);
                return { id, current: '(not found)', desired: fallbackDesired, facts: null, ...absence };
            }
            const f = facts.get(id);
            const { current, next } = target;
            const reasons = [];
            if (isPlanMode) {
                if (f.apiId === null) {
                    reasons.push(`plan ${spec.planId}'s video ${id} carries no VideoId (roi2MaterialVideoPlayInfo.VideoId is missing), which update-video-info requires`);
                } else if (spec.videoId !== undefined && f.apiId !== spec.videoId) {
                    reasons.push(`--video-id "${spec.videoId}" does not match plan ${spec.planId}'s VideoId "${f.apiId}" for material ${id}; refusing to tag a mismatched video`);
                }
            }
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
                ...(isPlanMode ? { idInRequest: true } : {}),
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
        let lastVerifyObserved = new Map();
        let verifyThrew = false;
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
        const runPatientVerify = patientVerify(async (asked) => {
            const again = await read(asked.map((p) => p.id));
            const afterSeconds = answeredAt === null ? null : Math.round((clock() - answeredAt) / 100) / 10;
            lastReadBack = { read: again.found, notReturned: asked.filter((p) => !again.facts.has(p.id)).length, reads: (lastReadBack?.reads ?? 0) + 1 };
            timing.asked = asked.map((p) => p.id);
            timing.readsAfterSeconds.push(afterSeconds);
            const states = new Map([...again.facts].map(([id, f]) => [id, stateOf(f, whatOf(id))]));
            lastVerifyObserved = states;
            for (const p of asked) {
                if (!timing.seen.has(p.id) && states.get(p.id)?.tagsText === p.desired) timing.seen.set(p.id, { read: lastReadBack.reads, afterSeconds });
            }
            return states;
        }, stillBefore, {
            pause: readBackPause(ctx, isPlanMode ? { note: planState.marGoal === MAR_GOAL_LIVE ? PLAN_LONG_WAIT_NOTE : PLAN_PRODUCT_LONG_WAIT_NOTE } : undefined),
            refused: () => sending.flag.refused,
            waits: TAGS_READ_BACK_WAITS_MS,
        });
        const rawOutcome = await runWritePlan({
            execute: opts.execute, plans, idKind, endpointName: w.path.split('/').at(-1),
            attempts: () => writeAttempts(t),
            describeRequest: request,
            send: sending.send,
            // The page reads status_code only: nothing in `data` is known, so nothing is attributed from it (the read-back decides).
            parse: (data, parseOptions) => parseWriteResponse({}, parseOptions),
            // The 素材库 and plan material lists lag behind a write: while ANY asked material still shows the tags it had before the write, the listing is read again after each of this command's own waits
            // (TAGS_READ_BACK_WAITS_MS: 2.5, 4, 6, 10, 15, 20, 30, 30 s) — reads only, the write is never repeated. Nothing is waited for after a refusal, or for a material the read-back did
            // not find (stillBefore). Each read is timed, and the first read that shows a material with its requested tags is kept for it (tagsSeen). The fourth wait is announced
            // (readBackPause: LONG_WAIT_NOTE / PLAN_LONG_WAIT_NOTE, once).
            verify: async (asked) => {
                lastVerifyObserved = new Map();
                verifyThrew = false;
                try {
                    return await runPatientVerify(asked);
                } catch (err) {
                    verifyThrew = true;
                    throw err;
                }
            },
            readValue: (row) => row.tagsText,
            watchFields: ['name'], expectFields: [],
            restorable: true, maxTargets: targetIds.length,
        });
        const outcome = isPlanMode
            ? enforcePlanReadBack(rawOutcome, { planId: spec.planId, observedIds: new Set(lastVerifyObserved.keys()), verifyThrew, reads: lastReadBack?.reads ?? 0 })
            : rawOutcome;
        const printedNames = [...spec.add, ...spec.remove, ...spec.set, ...[...targets.values()].flatMap((x) => x.current)];
        const report = lastReadBack === null
            ? null
            : (isPlanMode
                ? planReadBackReport(lastReadBack.read, lastReadBack.notReturned, { maxPages, planId: spec.planId, marGoal: planState.marGoal })
                : readBackReport(lastReadBack.read, lastReadBack.notReturned, { maxPages }));
        if (report?.note !== undefined) ctx.note?.(`note: ${report.note}`);
        // A batch has one restore entry per material, and the agreement of this command names ONE material: the way back is one run per entry.
        const batchNote = targetIds.length > 1 && outcome.restore.length > 0
            ? 'a batch cannot be undone in one request: the agreement of this command names ONE material, so the restore is one run per material (one material per run) — write '
                + '{ "targets": [ { "id": <targetId>, "to": <to>, "from": <from> } ] } for each entry of restore and run it once'
            : undefined;
        // A material that was written on an assumed "no tags" has no restore entry (the base keeps none for the unknown baseline): say which, and what to do if it really had none.
        const unrestorable = outcome.items.filter((it) => assumed.has(it.targetId) && it.restore === null && it.outcome !== OUTCOME.FAILED).map((it) => it.targetId);
        const assumedNote = unrestorable.length > 0
            ? `no restore entry is offered for ${unrestorable.join(', ')}: ${unrestorable.length === 1 ? 'its listing row carried' : 'their listing rows carried'} no "tags" key, so what ${unrestorable.length === 1 ? 'the material had' : 'the materials had'} `
                + `before the write was not read (an entry would be a guess) — if ${unrestorable.length === 1 ? 'it' : 'they'} carried no tags, --clear with --from "<the tags this run wrote>" takes the new ones off`
            : undefined;
        // A plan-mode restore entry names a video of THE PLAN: applied without --plan, the agreement is looked for in the 素材库 (or is a usage error), so say which plan to give.
        const planRestoreNote = isPlanMode && outcome.restore.length > 0
            ? `the restore ${outcome.restore.length === 1 ? 'entry is of a video' : 'entries are of videos'} of plan ${spec.planId}: apply ${outcome.restore.length === 1 ? 'it' : 'each'} with --plan ${spec.planId} --agreement <file> `
                + '(without --plan the video is looked for in the 素材库, where a plan-only video is not)'
            : undefined;
        const restoreNote = [batchNote, planRestoreNote, assumedNote].filter((n) => n !== undefined).join('; ') || undefined;
        return finishWrite({
            site, command: 'material-tags-set', execute: opts.execute, run: outcome, ctx,
            extra: {
                type,
                ...(isPlanMode ? { plan: { id: planState.id, marGoal: planState.marGoal, kind: planState.kind, adlabScene: planState.adlabScene, scene: planState.scene, name: planState.name } } : {}),
                mode: spec.mode, ...(spec.add.length ? { add: spec.add } : {}), ...(spec.remove.length ? { remove: spec.remove } : {}), ...(spec.mode === 'set' ? { set: spec.set } : {}),
                materials: targetIds.map((id) => (targets.has(id)
                    ? {
                        id,
                        ...(isPlanMode ? { videoId: facts.get(id).apiId } : {}),
                        name: facts.get(id).name, nameField: facts.get(id).nameField, tagsKey: facts.get(id).hasTags ? 'present' : 'absent',
                        tagsBefore: targets.get(id).current, tagsAfter: targets.get(id).next,
                    }
                    : { id, ...(isPlanMode ? { videoId: idKind === 'videoId' ? id : (spec.videoId ?? null) } : {}), name: null, nameField: null, tagsKey: null, tagsBefore: null, tagsAfter: null })),
                listing: found === null ? null : { found: found.rows.size, missing: found.missing.length, complete: found.complete, pagesRead: found.pagesRead, rowsRead: found.rowsRead, ...(found.repeated > 0 ? { repeatedRows: found.repeated } : {}) },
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
