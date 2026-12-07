// `qianchuan plan-live-video-add` (WRITE: a preview unless --execute): put ONE video of the plan's 抖音号 on a 全域推广 · 推直播间 plan as a material — the plan detail's 「素材」 tab, 视频,
// 「添加视频」: pick the video in the picker, 「确定」. The plan then delivers the video beside the live-room picture, and qianchuan heat-start can 追投 it.
//
// AVAILABILITY, in the four levels: (1) registered and previewable; (2) the execution path is implemented and verified OFFLINE against a fake platform that answers in the captured shapes;
// (3) real execution authorized — NO; (4) really executed and read back BY THIS COMMAND — NO. EVIDENCE GRADE A for the request and for both reads: the PAGE's own were captured on
// 2026-12-02 (docs/VALIDATION.md section 85): the add once (accepted, the video then delivered in the plan), the picker's two reads once (after the broadcast).
//
// THE READS (the picker, as it opens):
//   GET /ad/api/creation/material/get-available-video ?cursor=&userId=<the plan's 抖音号 uid>&sortType=2&orderBy=2&field=create_time&analysisType=&pageSize=30 (+ the account)
//       → data { hasMore, cursor, videoList[{ itemId, title, imageUrl { uri, urlList[] }, width, height, videoId, videoUrl { urlList[] }, … }] }, newest first; the next page is asked
//         with the answer's cursor (the first page's request and answer were seen; a second page was not asked by the capture — the cursor is sent back as the answer gave it).
//   GET /ad/api/pmc/v1/uni-promotion/material/check-ad-material-usage ?adId=<plan id>&materialObjectIds=<videoId,videoId,…> (+ the account)
//       → data.inUseMaterialMap { <videoId>: true | false }: whether the plan already carries the video (the picker greys those out). Read after the broadcast it said true for exactly
//         the five videos the plan carried.
// The `userId`: in the capture it is the uid of the plan's 抖音号 — the same number the plan's live-room row carries as its anchor. This command takes the plan detail's `boundUser[0].id`
// (plan-state.mjs awemeId); a plan whose detail carries none is BLOCKED.
//
// THE REQUEST (the picker's 「确定」), as captured:
//   POST /ad/api/pmc/v1/uni-promotion/material/add-uni-prom-materials
//   { "aggregateAID": "<plan id>", "proceduralCreative": { "videoMaterial": [ { "coverImage": { "webUrl", "webUri", "width", "height" }, "videoId", "awemeItemId", "itemSource": 1,
//     "imageMode": 15, "title", "productId": "2", "teaParams": { "uri" } } ] } }      → { "data": {}, "status_code": 0, "message": "success" }
// From the picker's row: webUri = imageUrl.uri, width / height, videoId, awemeItemId = itemId, title — each equal, in the capture, to the row read later for the same video.
// webUrl is one of imageUrl.urlList and teaParams.uri one of videoUrl.urlList without its "https://" (signed addresses that differ on every read; WHICH entry the page takes was not
// determined — this command takes the first). itemSource 1, imageMode 15 and productId "2" are sent as captured: the capture was a vertical video (1080 × 1920) of the plan's own 抖音号,
// and what the page sends for a horizontal one is not known — a video that is not taller than wide is BLOCKED. ONE video per run: the page sends a list, but only a list of one was seen.
//
// STATE AND READ-BACK: check-ad-material-usage. A video the plan already carries needs nothing (NO_CHANGE_NEEDED); after the write the same read again (patient: 2.5, 4 and 6 s while
// it still says false); VERIFIED_SUCCESS only when it then says true. Never retried. The way back (removing a material from the plan) is not built here: do it in the page.

import { usageError } from '../../errors.mjs';
import { OUTCOME } from '../../outcome.mjs';
import { qianchuanContext } from '../../qianchuan-account.mjs';
import { readJson } from '../../read.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_OPTIONS } from '../../transports.mjs';
import { WRITE_HELP, WRITE_OPTIONS, finishWrite, identityAdvice, makeWriteTransport, parseIdList } from '../../write-command.mjs';
import { runWritePlan, sendWrite, writeAttempts } from '../../write-plan.mjs';
import { ACCOUNT_OPTIONS, accountGet, checkAccountOption, mismatch } from './common.mjs';
import { parseCreateAnswer } from './heat-start.mjs';
import { planFacts, readHeatPlan } from './heat-tasks-common.mjs';
import { ID_HINT, OUTCOMES_HELP, WRITE_ACCOUNT_HELP, WRITE_TRANSPORT_HELP, buildPlanWrite, planWriteParts } from './plan-common.mjs';
import { patientVerify, watchRefusal } from './read-back.mjs';

export const VIDEOS_PATH = '/ad/api/creation/material/get-available-video';
export const USAGE_PATH = '/ad/api/pmc/v1/uni-promotion/material/check-ad-material-usage';
export const ADD_PATH = '/ad/api/pmc/v1/uni-promotion/material/add-uni-prom-materials';
export const PICKER_PAGE_SIZE = 30;
export const DEFAULT_MAX_PAGES = 10;
export const IN_PLAN = 'in the plan';
export const NOT_IN_PLAN = 'not in the plan';
export const NOT_FOUND = '(not among the 抖音号\'s videos read)';

export const options = {
    id: { type: 'string' }, item: { type: 'string' }, 'max-pages': { type: 'string' },
    ...ACCOUNT_OPTIONS, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy qianchuan plan-live-video-add — put one video of the plan's 抖音号 on a 推直播间 plan as a material (素材 → 视频 → 添加视频) (WRITE: a preview unless --execute)

  --id <id>            the plan (digits; ONE) — the "id" of a row of qianchuan uni-live-campaigns (全域推广 · 推直播间)
  --item <id>          the video (digits; ONE per run): its 抖音 item id — the number at the end of the video's own address, the picker's "itemId"
  --max-pages <n>      how many pages of ${PICKER_PAGE_SIZE} of the 抖音号's videos (newest first) to read while looking for it (default ${DEFAULT_MAX_PAGES})
${WRITE_ACCOUNT_HELP}${WRITE_HELP}  --no-open            do not open a background tab when no 千川 tab is open
${WRITE_TRANSPORT_HELP}  --out <file>         write the JSON result to a file (checked before anything is made)

Platform function: the plan detail's 素材 tab → 视频 → 「添加视频」, one video picked, 「确定」. The plan then delivers the video too (it spends the plan's own budget on it), and
qianchuan heat-start can 追投 it. One request per run: POST ${ADD_PATH}
  { aggregateAID: <plan id>, proceduralCreative: { videoMaterial: [ { coverImage: { webUrl, webUri, width, height }, videoId, awemeItemId, itemSource: 1, imageMode: 15, title,
    productId: "2", teaParams: { uri } } ] } }
built from the picker's own row of the video (GET ${VIDEOS_PATH}, the videos of the plan's 抖音号, newest first). Request and reads were SEEN ON THE WIRE (the page's own, 2026-12-02).
Before the write (a preview too): the plan's detail, the 抖音号's videos until the one asked for is found, and GET ${USAGE_PATH} (whether the plan already carries it).
BLOCKED, nothing sent: a plan that is not a 全域 推直播间 plan or whose detail names no 抖音号; a video that is not among the pages read (give --max-pages, or it is not this 抖音号's);
a row without a cover, a video address, a title or sizes; a video that is not taller than wide (only a vertical one was seen: imageMode 15). A video the plan already carries needs
nothing (NO_CHANGE_NEEDED). The read-back is the usage read again — patient: after 2.5, 4 and 6 seconds while it still says the plan does not carry the video (reads only; the write is
never sent again). VERIFIED_SUCCESS only when it then says it does. Taking a material off a plan is not built here: do it in the page.

Availability (four levels): (1) registered and previewable; (2) the execution path is implemented and verified OFFLINE against a fake platform that answers in the captured shapes;
(3) real execution authorized: NO; (4) really run and read back by this command: NO. Evidence grade A (the page's own request, answer and reads were captured; which of a row's
signed cover / video addresses the page takes was not determined — the first is sent).
${OUTCOMES_HELP}`;

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const ITEM = /^[1-9]\d{0,31}$/;

/** One page of the picker's list: { videos: [row…], hasMore, cursor }. A row is kept as the platform sent it; only what this command reads is checked, when it is read. */
export function videosPage(json, what) {
    const data = json?.data;
    if (!isObject(data)) throw mismatch(what, '"data" is not an object');
    const list = data.videoList;
    if (list !== undefined && list !== null && !Array.isArray(list)) throw mismatch(what, '"data.videoList" is not a list');
    const videos = (list ?? []).map((v, i) => {
        if (!isObject(v) || typeof v.itemId !== 'string' || !ITEM.test(v.itemId)) throw mismatch(what, `video ${i}: "itemId" is not a string of digits`);
        return v;
    });
    if (data.hasMore !== undefined && data.hasMore !== null && typeof data.hasMore !== 'boolean') throw mismatch(what, '"data.hasMore" is not true/false');
    if (data.cursor !== undefined && data.cursor !== null && typeof data.cursor !== 'string') throw mismatch(what, '"data.cursor" is not text');
    return { videos, hasMore: data.hasMore === true, cursor: typeof data.cursor === 'string' ? data.cursor : '' };
}

/** The picker's list query, keys in the captured order (the account's are added by accountGet). */
export const videosQuery = (userId, cursor = '') => ({ cursor, userId, sortType: '2', orderBy: '2', field: 'create_time', analysisType: '', pageSize: String(PICKER_PAGE_SIZE) });

/** Look for `itemId` among the 抖音号's videos, page by page: { row | null, pages, read, exhausted } — `exhausted` true when the list ended (hasMore false). */
export async function findVideo(t, account, userId, itemId, maxPages) {
    const site = SITES.qianchuan;
    let cursor = '';
    let read = 0;
    for (let page = 1; page <= maxPages; page += 1) {
        const what = `抖音号视频列表 page ${page}`;
        const answer = videosPage(await readJson(t, site, accountGet(site, account, VIDEOS_PATH, videosQuery(userId, cursor)), { what }), what);
        read += answer.videos.length;
        const row = answer.videos.find((v) => v.itemId === itemId) ?? null;
        if (row !== null) return { row, pages: page, read, exhausted: false };
        if (!answer.hasMore || answer.cursor === '' || answer.videos.length === 0) return { row: null, pages: page, read, exhausted: true };
        cursor = answer.cursor;
    }
    return { row: null, pages: maxPages, read, exhausted: false };
}

/** Whether the plan carries the video: true / false, or null when the answer does not say. */
export async function readInUse(t, account, planId, videoId) {
    const site = SITES.qianchuan;
    const what = `计划 ${planId} 的素材占用`;
    const json = await readJson(t, site, accountGet(site, account, USAGE_PATH, { adId: planId, materialObjectIds: videoId }), { what });
    const map = json?.data?.inUseMaterialMap;
    if (!isObject(map)) throw mismatch(what, '"data.inUseMaterialMap" is not an object');
    const v = Object.hasOwn(map, videoId) ? map[videoId] : null;
    if (v !== null && typeof v !== 'boolean') throw mismatch(what, 'an entry of "data.inUseMaterialMap" is not true/false');
    return v;
}

/** The request's one video from the picker's row: { material } or { problem }. */
export function videoMaterial(row) {
    const text = (v) => typeof v === 'string' && v !== '';
    const cover = row.imageUrl;
    const coverUrl = isObject(cover) && Array.isArray(cover.urlList) ? cover.urlList.find((u) => text(u) && /^https:\/\//.test(u)) : undefined;
    if (!isObject(cover) || !text(cover.uri) || coverUrl === undefined) return { problem: 'its row carries no cover (imageUrl.uri and an https address in imageUrl.urlList)' };
    const videoUrl = isObject(row.videoUrl) && Array.isArray(row.videoUrl.urlList) ? row.videoUrl.urlList.find((u) => text(u) && /^https:\/\//.test(u)) : undefined;
    if (videoUrl === undefined) return { problem: 'its row carries no video address (videoUrl.urlList)' };
    if (!text(row.videoId)) return { problem: 'its row carries no videoId' };
    if (!text(row.title)) return { problem: 'its row carries no title' };
    if (!Number.isSafeInteger(row.width) || !Number.isSafeInteger(row.height) || row.width <= 0 || row.height <= 0) return { problem: 'its row carries no width and height' };
    if (row.height <= row.width) return { problem: `it is ${row.width} × ${row.height}, not taller than wide: only a vertical video was seen added (imageMode 15); what the page sends for this one is not known` };
    return {
        material: {
            coverImage: { webUrl: coverUrl, webUri: cover.uri, width: row.width, height: row.height },
            videoId: row.videoId, awemeItemId: row.itemId, itemSource: 1, imageMode: 15, title: row.title, productId: '2', teaParams: { uri: videoUrl.replace(/^https:\/\//, '') },
        },
    };
}

/** The body of the picker's 「确定」, keys in the captured order. */
export function addBody(planId, material) {
    if (typeof planId !== 'string' || !ITEM.test(planId)) throw new TypeError('addBody: planId must be an id as text');
    if (!isObject(material)) throw new TypeError('addBody: material is videoMaterial()\'s');
    return { aggregateAID: planId, proceduralCreative: { videoMaterial: [material] } };
}

const valueOf = (inUse) => (inUse === true ? IN_PLAN : inUse === false ? NOT_IN_PLAN : 'unknown (the platform\'s answer does not say)');

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    checkAccountOption(opts);
    if (opts.id === undefined || opts.id === '') throw usageError('--id is required: the 推直播间 plan the video goes on', ID_HINT);
    const [planId] = parseIdList(opts.id, { name: 'id', max: 1 });
    if (opts.item === undefined || opts.item === '') throw usageError('--item is required: the 抖音 item id of the video (the number at the end of the video\'s address)');
    const [itemId] = parseIdList(opts.item, { name: 'item', max: 1 });
    let maxPages = DEFAULT_MAX_PAGES;
    if (opts['max-pages'] !== undefined) {
        if (!/^[1-9]\d?$/.test(opts['max-pages'])) throw usageError('--max-pages must be a whole number from 1 to 99');
        maxPages = Number(opts['max-pages']);
    }
    const t = await makeWriteTransport(site, opts, ctx);
    try {
        identityAdvice(opts, ctx, t);
        const account = await qianchuanContext(t, opts);
        const state = await readHeatPlan(t, account, planId);
        const blocked = [];
        let found = null;
        let built = null;
        let before = null;
        if (state.awemeId === null) blocked.push('the plan\'s detail names no 抖音号 (boundUser[0].id): whose videos the picker would list is not known; nothing is sent');
        else {
            found = await findVideo(t, account, state.awemeId, itemId, maxPages);
            if (found.row === null) {
                blocked.push(`video ${itemId} is not among the ${found.read} videos of the plan's 抖音号 read (${found.pages} page(s), newest first${found.exhausted ? '; the list ended' : `; give a larger --max-pages than ${maxPages} to read on`}): nothing is sent`);
            } else {
                built = videoMaterial(found.row);
                if (built.problem) blocked.push(`video ${itemId}: ${built.problem}; nothing is sent`);
                else before = await readInUse(t, account, planId, built.material.videoId);
            }
        }
        const material = built?.material ?? null;
        const noChange = blocked.length === 0 && before === true;
        const body = blocked.length || noChange ? null : addBody(planId, material);
        const current = found?.row == null ? NOT_FOUND : material === null ? '(not judged)' : valueOf(before);
        const plans = [{
            id: itemId, current, desired: IN_PLAN, noChange,
            ...(blocked.length ? { blocked } : {
                previewDetail: noChange ? `plan ${planId} already carries video ${itemId}` : `will add video ${itemId} 「${material.title.slice(0, 30)}」 to plan ${planId} (添加视频)`,
            }),
        }];
        let parts = null;
        const request = () => { parts = planWriteParts(account, ADD_PATH, body); return parts; };
        let reads = 1;
        let after = null;
        const readBackOnce = async () => { after = await readInUse(t, account, planId, material.videoId); return new Map([[itemId, { value: valueOf(after) }]]); };
        const { flag: refusal, send } = watchRefusal(async () => sendWrite(t, site, buildPlanWrite(request())));
        const outcome = await runWritePlan({
            execute: opts.execute, plans, idKind: 'itemId', endpointName: 'add-uni-prom-materials', attempts: () => writeAttempts(t),
            describeRequest: request,
            send,
            parse: parseCreateAnswer,
            verify: patientVerify(readBackOnce, (p, observed) => observed !== undefined && observed.value === p.current, { pause: ctx.sleep, refused: () => refusal.refused, onReads: (n) => { reads = n; } }),
            readValue: (o) => o.value,
            restorable: false, maxTargets: 1,
        });
        const wrote = outcome.platformWrites > 0;
        const unsettled = outcome.items.some((it) => it.outcome !== OUTCOME.VERIFIED_SUCCESS && it.outcome !== OUTCOME.FAILED && it.outcome !== OUTCOME.NO_CHANGE_NEEDED);
        return finishWrite({
            site, command: 'plan-live-video-add', execute: opts.execute, run: outcome, ctx,
            extra: {
                plan: planFacts(state),
                video: found?.row == null ? null : { itemId, videoId: found.row.videoId ?? null, title: found.row.title ?? null, width: found.row.width ?? null, height: found.row.height ?? null, createTime: found.row.createTime ?? null },
                search: found === null ? null : { pages: found.pages, videosRead: found.read, listEnded: found.exhausted },
                inPlanBefore: before,
                ...(after === null ? {} : { readBack: { inPlan: after, ...(reads > 1 ? { reads } : {}) } }),
                evidence: parts === null ? null : {
                    grade: 'A', seenOnTheWire: true, caller: 'the 素材 tab\'s 添加视频 picker',
                    basis: 'the page\'s own add of one vertical video to a 推直播间 plan and the picker\'s two reads were captured on 2026-12-02 (docs/VALIDATION.md section 85); which of the row\'s signed cover / video addresses the page takes was not determined — the first is sent',
                },
                ...(wrote && unsettled ? { next: 'look at the plan\'s 素材 → 视频 tab before anything else: the video may or may not have been added. Nothing was retried' } : {}),
            },
        });
    } finally {
        t.close();
    }
}
