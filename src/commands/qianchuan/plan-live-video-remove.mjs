// `qianchuan plan-live-video-remove` (WRITE: a preview unless --execute): remove ONE video from a 全域推广 · 推直播间 plan — the plan detail's 「素材」 tab → 视频 → 删除,
// paired with `qianchuan plan-live-video-add` (QC-16).
//
// AVAILABILITY, in the four levels: (1) registered and previewable; (2) the execution path is implemented and verified OFFLINE against a fake platform that answers in the captured shapes;
// (3) real execution authorized — NO; (4) really executed and read back BY THIS COMMAND — NO. EVIDENCE GRADE A: the page's own three-step delete flow was captured on 2026-12-03
// (531-video-del-shipin.json), the plan video list on 2026-12-02 (07-add-video-confirm-requests.json) and 2026-12-03 (read-only), and the usage check on 2026-12-02.
//
// THE THREE STEPS (exact captured order & bodies):
//   1. Delete notice (READ — run in preview and execute alike):
//        POST /ad/api/pmc/v1/batch_get_uni_porm_material_delete_notice
//        { "objectID": "<抖音号 uid>", "objectType": 1, "legoMidList": ["<legoMid>"], "materialType": 3, "smartBidType": 0|7 }
//        → data.uniPormMaterialDeleteNoticeInfos { "0": [...], ... }
//   2. Operation log (WRITE step 1 — --execute only, strictly before step 3):
//        POST /ad/api/pmc/agw/bff/uni-promotion/material/send-opt-log
//        { "AggregateAid": "<plan id>", "Entry": 2, "MaterialLogInfos": [{ "MaterialId": "<legoMid>", "AuditStatus": <int>, "VideoSelectedType": <int> }], "ObjectId": "<抖音号 uid>", "ObjectType": 1, "OptType": 12 }
//        → { "data": {}, "status_code": 0, "message": "" }
//   3. Delete material (WRITE step 2 — --execute only, strictly after step 2 succeeds):
//        POST /ad/api/pmc/v1/uni-promotion/material/set-opt
//        { "optType": "delete", "params": { "AdID": "<plan id>", "Vids": ["<videoId>"], "LegoMids": ["<legoMid>"], "UseLegoMid": true } }
//        → { "data": {}, "status_code": 0, "message": "success" }
//
// READ-BACK: reuses plan-live-video-add.mjs `readInUse` (GET /ad/api/pmc/v1/uni-promotion/material/check-ad-material-usage), patiently after 2.5, 4 and 6 s while it still says true;
// VERIFIED_SUCCESS only when it then reads false (not in the plan). Way back: `qianchuan plan-live-video-add --id <plan> --item <itemId>`.

import { usageError } from '../../errors.mjs';
import { OUTCOME } from '../../outcome.mjs';
import { qianchuanContext } from '../../qianchuan-account.mjs';
import { beijingDate, objectField, readJson } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_OPTIONS } from '../../transports.mjs';
import { WRITE_HELP, WRITE_OPTIONS, finishWrite, identityAdvice, makeWriteTransport, parseIdList } from '../../write-command.mjs';
import { runWritePlan, sendWrite, summarize, writeAttempts } from '../../write-plan.mjs';
import { ACCOUNT_OPTIONS, accountQuery, checkAccountOption, mismatch } from './common.mjs';
import { parseCreateAnswer } from './heat-start.mjs';
import { planFacts, readHeatPlan } from './heat-tasks-common.mjs';
import { ID_HINT, OUTCOMES_HELP, WRITE_ACCOUNT_HELP, WRITE_TRANSPORT_HELP, buildPlanWrite, planWriteParts } from './plan-common.mjs';
import { DEFAULT_MAX_PAGES, IN_PLAN, NOT_IN_PLAN, findVideo, readInUse } from './plan-live-video-add.mjs';
import { patientVerify, watchRefusal } from './read-back.mjs';

export const MATERIAL_LIST_PATH = '/ad/api/pmc/v1/uni-promotion/material/list-required';
export const MATERIAL_OPTIONAL_PATH = '/ad/api/pmc/v1/uni-promotion/material/list-optional';
export const DELETE_NOTICE_PATH = '/ad/api/pmc/v1/batch_get_uni_porm_material_delete_notice';
export const SEND_OPT_LOG_PATH = '/ad/api/pmc/agw/bff/uni-promotion/material/send-opt-log';
export const SET_OPT_PATH = '/ad/api/pmc/v1/uni-promotion/material/set-opt';
export const CREATIVE_TAB_REQ_FROM = 'uni-prom-creative-tab-list';
export const MATERIAL_LIST_PAGE_SIZE = 50;
export const NOT_FOUND = '(not listed among the plan\'s videos)';

export const options = {
    id: { type: 'string' }, item: { type: 'string' }, 'lego-mid': { type: 'string' }, 'max-pages': { type: 'string' },
    ...ACCOUNT_OPTIONS, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy qianchuan plan-live-video-remove — remove one video from a 推直播间 plan (素材 → 视频 → 删除) (WRITE: a preview unless --execute)

  --id <id>            the plan (digits; ONE) — the "id" of a row of qianchuan uni-live-campaigns (全域推广 · 推直播间; 千川乘方 · 推直播间 in its overall scene)
  --item <id>          the video's 抖音 item id (digits; ONE — paired with plan-live-video-add --item). Give --item OR --lego-mid
  --lego-mid <id>      the video's materialId / legoMid in the plan's 素材 list (digits; ONE). Give --item OR --lego-mid
  --max-pages <n>      how many pages of ${MATERIAL_LIST_PAGE_SIZE} of the plan's videos (and the 抖音号's videos for --item fallback) to read (default ${DEFAULT_MAX_PAGES})
${WRITE_ACCOUNT_HELP}${WRITE_HELP}  --no-open            do not open a background tab when no 千川 tab is open
${WRITE_TRANSPORT_HELP}  --out <file>         write the JSON result to a file (checked before anything is made)

Platform function: the plan detail's 素材 tab → 视频 → 删除, paired with qianchuan plan-live-video-add.
Three-step sequence (SEEN ON THE WIRE 2026-12-03, evidence grade A):
  1. Pre-delete notice (READ, preview and execute alike):
       POST ${DELETE_NOTICE_PATH} { objectID: <抖音号 uid>, objectType: 1, legoMidList: [<legoMid>], materialType: 3, smartBidType }
  2. Operation log (--execute only, strictly before step 3):
       POST ${SEND_OPT_LOG_PATH} { AggregateAid: <plan id>, Entry: 2, MaterialLogInfos: [{ MaterialId: <legoMid>, AuditStatus, VideoSelectedType }], ObjectId: <抖音号 uid>, ObjectType: 1, OptType: 12 }
  3. Delete (--execute only, strictly after step 2 succeeds):
       POST ${SET_OPT_PATH} { optType: "delete", params: { AdID: <plan id>, Vids: [<videoId>], LegoMids: [<legoMid>], UseLegoMid: true } }
Before the write (a preview reads the same): the plan's detail, the plan's video material list (${MATERIAL_LIST_PATH}), material audit info (${MATERIAL_OPTIONAL_PATH}),
the usage check (check-ad-material-usage, shared with plan-live-video-add) and the delete notice (${DELETE_NOTICE_PATH}).
BLOCKED, nothing sent: a plan that is not a 全域 推直播间 plan or carries no 抖音号; a video that cannot be located in the plan's video list with both legoMid and videoId;
a delete notice whose aggregateAid names another plan. A video that check-ad-material-usage already reports as not in the plan needs nothing (NO_CHANGE_NEEDED).
Read-back: check-ad-material-usage again — patient after 2.5, 4 and 6 seconds while it still says the plan carries the video (reads only; never retried). VERIFIED_SUCCESS only
when it then reads false (not in the plan). Way back: qianchuan plan-live-video-add --id <plan> --item <itemId>.

Availability (four levels): (1) registered and previewable; (2) the execution path is implemented and verified OFFLINE against a fake platform that answers in the captured shapes;
(3) real execution authorized: NO; (4) really run and read back by this command: NO. Evidence grade A (all three steps captured on the real platform on 2026-12-03).
${OUTCOMES_HELP}`;

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const ID = /^[1-9]\d{0,31}$/;

/**
 * Extract AwemeItemId from the raw JSON text of `roi2MaterialVideoPlayInfo` BEFORE JSON.parse:
 * on the wire it is a 19-digit JSON number (above Number.MAX_SAFE_INTEGER), which JSON.parse rounds.
 */
export function parsePlayInfo(rawText, what) {
    if (typeof rawText !== 'string' || rawText.trim() === '') return { videoId: null, awemeItemId: null, title: null };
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

/** Body of the plan's video material list (captured 2026-12-02, verified read-only 2026-12-03). */
export function planVideosListBody({ awemeId, smartBidType, day, limit = MATERIAL_LIST_PAGE_SIZE, offset = 0, overall = false }) {
    return {
        // 乘方推直播间计划：素材 → 视频 的数据集（2026-12-15 实抓；同样的过滤条件，stat_cost_for_roi2 在其中）
        DataSetKey: overall ? 'overall_roi_promotion_matrial_tab_video_live' : 'site_promotion_post_data_video',
        Metrics: ['stat_cost_for_roi2'],
        Filters: {
            ConditionRelationshipType: 1,
            Conditions: [
                { Field: 'query_type', Operator: 7, Values: ['all'] },
                { Field: 'roi2_material_type_v3', Operator: 7, Values: ['1001'] },
                { Field: 'marketing_goal', Operator: 7, Values: ['2'] },
                { Field: 'aggregate_smart_bid_type', Operator: 7, Values: [String(smartBidType)] },
                { Field: 'roi2_material_status', Operator: 7, Values: ['1'] },
                { Field: 'anchor_id', Operator: 7, Values: [awemeId] },
                { Field: 'roi2_material_video_type', Operator: 7, Values: ['11'] },
            ],
        },
        StartTime: `${day} 00:00:00`,
        EndTime: `${day} 23:59:59`,
        PageParams: { Limit: limit, Offset: offset },
        OrderBy: [{ Type: 2, Field: 'stat_cost_for_roi2' }],
        Dimensions: ['material_id', 'roi2_material_status', 'roi2_material_video_type', 'roi2_material_video_name', 'roi2_material_video_play_info', 'roi2_material_show_status'],
        reqFrom: CREATIVE_TAB_REQ_FROM,
    };
}

/** Parse one page of `uni-promotion/material/list-required` rows into normalized video entries. */
export function planVideosPage(json, what) {
    const data = objectField(json, 'data', what);
    const statsData = objectField(data, 'statsData', what);
    const list = statsData.rows;
    if (list !== undefined && list !== null && !Array.isArray(list)) throw mismatch(what, '"data.statsData.rows" is not a list');
    return (list ?? []).map((entry, i) => {
        if (!isObject(entry) || !isObject(entry.dimensions)) throw mismatch(what, `row ${i}: missing "dimensions" object`);
        const d = entry.dimensions;
        const legoMid = d.materialId?.value;
        if (typeof legoMid !== 'string' || !ID.test(legoMid)) throw mismatch(what, `row ${i}: "dimensions.materialId.value" is not a digit id`);
        const play = parsePlayInfo(d.roi2MaterialVideoPlayInfo?.value, `${what} row ${i}`);
        const typeRaw = d.roi2MaterialVideoType?.value;
        const videoSelectedType = typeof typeRaw === 'string' && /^\d+$/.test(typeRaw) ? Number(typeRaw) : Number.isSafeInteger(typeRaw) ? typeRaw : null;
        const title = (typeof d.roi2MaterialVideoName?.value === 'string' && d.roi2MaterialVideoName.value !== '' ? d.roi2MaterialVideoName.value : play.title) ?? null;
        return { legoMid, videoId: play.videoId, awemeItemId: play.awemeItemId, videoSelectedType, title };
    });
}

/** Read up to `maxPages` pages of the plan's video materials to locate the target by `--lego-mid`, `--item`, or `videoId`. */
export async function findPlanVideo(t, account, { awemeId, smartBidType, day, legoMid = null, itemId = null, videoId = null, maxPages = DEFAULT_MAX_PAGES, overall = false }) {
    const site = SITES.qianchuan;
    let read = 0;
    for (let page = 1; page <= maxPages; page += 1) {
        const what = `计划视频素材列表 page ${page}`;
        const offset = (page - 1) * MATERIAL_LIST_PAGE_SIZE;
        const req = buildRequest({
            site, method: 'POST', path: MATERIAL_LIST_PATH,
            query: { reqFrom: CREATIVE_TAB_REQ_FROM, ...accountQuery(account) },
            body: planVideosListBody({ awemeId, smartBidType, day, limit: MATERIAL_LIST_PAGE_SIZE, offset, overall }),
        });
        const rows = planVideosPage(await readJson(t, site, req, { what }), what);
        read += rows.length;
        const hit = rows.find((r) => (legoMid !== null && r.legoMid === legoMid)
            || (itemId !== null && r.awemeItemId === itemId)
            || (videoId !== null && r.videoId === videoId)) ?? null;
        if (hit !== null) return { row: hit, pages: page, read, exhausted: false };
        if (rows.length < MATERIAL_LIST_PAGE_SIZE) return { row: null, pages: page, read, exhausted: true };
    }
    return { row: null, pages: maxPages, read, exhausted: false };
}

/** Read `materialAuditStatus` from `uni-promotion/material/list-optional` (seen on the wire 2026-12-03: integer 1). Returns integer or null. */
export async function readMaterialAuditStatus(t, account, { planId, awemeId, legoMid, day }) {
    const site = SITES.qianchuan;
    const what = '计划视频审核状态 material list-optional';
    const body = {
        ObjectType: 1, ObjectID: awemeId, LegoMidList: [legoMid],
        OptionalModules: ['audit_info_module', 'roi2_material_show_status'],
        MaterialType: 3, MarGoal: 2, AggregateAid: planId,
        StartTime: `${day} 00:00:00`, EndTime: `${day} 23:59:59`,
    };
    const json = await readJson(t, site, buildRequest({
        site, method: 'POST', path: MATERIAL_OPTIONAL_PATH,
        query: { reqFrom: CREATIVE_TAB_REQ_FROM, ...accountQuery(account) }, body,
    }), { what });
    const map = objectField(objectField(json, 'data', what), 'materialInfoMap', what);
    const entry = Object.hasOwn(map, legoMid) ? map[legoMid] : null;
    if (entry === null) return null;
    if (!isObject(entry)) throw mismatch(what, 'materialInfoMap entry is not an object');
    const st = entry.materialAuditStatus;
    if (st === undefined || st === null) return null;
    if (!Number.isSafeInteger(st)) throw mismatch(what, '"materialAuditStatus" is not an integer');
    return st;
}

/** Step 1 body (delete notice — captured 2026-12-03, keys in captured order). */
export function deleteNoticeBody({ awemeId, legoMid, smartBidType }) {
    if (typeof awemeId !== 'string' || !ID.test(awemeId)) throw new TypeError('deleteNoticeBody: awemeId must be a digit id');
    if (typeof legoMid !== 'string' || !ID.test(legoMid)) throw new TypeError('deleteNoticeBody: legoMid must be a digit id');
    if (!Number.isSafeInteger(smartBidType)) throw new TypeError('deleteNoticeBody: smartBidType must be an integer');
    return { objectID: awemeId, objectType: 1, legoMidList: [legoMid], materialType: 3, smartBidType };
}

/** Step 1 read: call `batch_get_uni_porm_material_delete_notice` and extract the notice code and plan ownership for `legoMid`. */
export async function readDeleteNotice(t, account, { awemeId, legoMid, smartBidType }) {
    const site = SITES.qianchuan;
    const what = '素材删除前提示 batch_get_uni_porm_material_delete_notice';
    const body = deleteNoticeBody({ awemeId, legoMid, smartBidType });
    const json = await readJson(t, site, buildRequest({ site, method: 'POST', path: DELETE_NOTICE_PATH, query: accountQuery(account), body }), { what });
    const data = objectField(json, 'data', what);
    const infos = data.uniPormMaterialDeleteNoticeInfos;
    if (infos !== undefined && infos !== null && !isObject(infos)) throw mismatch(what, '"data.uniPormMaterialDeleteNoticeInfos" is not an object');
    const codes = [];
    let aggregateAid = null;
    let videoId = null;
    let awemeItemId = null;
    if (isObject(infos)) {
        for (const [code, list] of Object.entries(infos)) {
            if (!Array.isArray(list)) throw mismatch(what, `"uniPormMaterialDeleteNoticeInfos.${code}" is not a list`);
            for (const entry of list) {
                if (!isObject(entry)) throw mismatch(what, `notice entry under "${code}" is not an object`);
                if (String(entry.materialId ?? '') === legoMid) {
                    codes.push(code);
                    if (typeof entry.aggregateAid === 'string' && entry.aggregateAid !== '') aggregateAid = entry.aggregateAid;
                    if (isObject(entry.videoMaterial)) {
                        if (typeof entry.videoMaterial.videoId === 'string' && entry.videoMaterial.videoId !== '') videoId = entry.videoMaterial.videoId;
                        if (typeof entry.videoMaterial.awemeItemId === 'string' && ID.test(entry.videoMaterial.awemeItemId)) awemeItemId = entry.videoMaterial.awemeItemId;
                    }
                }
            }
        }
    }
    return { body, codes, aggregateAid, videoId, awemeItemId };
}

/** Step 2 body (`send-opt-log` — captured 2026-12-03, keys in captured order). */
export function optLogBody({ planId, legoMid, auditStatus, videoSelectedType, awemeId }) {
    if (typeof planId !== 'string' || !ID.test(planId)) throw new TypeError('optLogBody: planId must be a digit id');
    if (typeof legoMid !== 'string' || !ID.test(legoMid)) throw new TypeError('optLogBody: legoMid must be a digit id');
    if (typeof awemeId !== 'string' || !ID.test(awemeId)) throw new TypeError('optLogBody: awemeId must be a digit id');
    if (!Number.isSafeInteger(auditStatus)) throw new TypeError('optLogBody: auditStatus must be an integer');
    if (!Number.isSafeInteger(videoSelectedType)) throw new TypeError('optLogBody: videoSelectedType must be an integer');
    return {
        AggregateAid: planId,
        Entry: 2,
        MaterialLogInfos: [{ MaterialId: legoMid, AuditStatus: auditStatus, VideoSelectedType: videoSelectedType }],
        ObjectId: awemeId,
        ObjectType: 1,
        OptType: 12,
    };
}

/** Step 3 body (`uni-promotion/material/set-opt` — captured 2026-12-03, keys in captured order). */
export function removeBody({ planId, videoId, legoMid }) {
    if (typeof planId !== 'string' || !ID.test(planId)) throw new TypeError('removeBody: planId must be a digit id');
    if (typeof videoId !== 'string' || videoId === '') throw new TypeError('removeBody: videoId must be non-empty text');
    if (typeof legoMid !== 'string' || !ID.test(legoMid)) throw new TypeError('removeBody: legoMid must be a digit id');
    return { optType: 'delete', params: { AdID: planId, Vids: [videoId], LegoMids: [legoMid], UseLegoMid: true } };
}

/** Combine step 2 (`send-opt-log`, no independent read-back) and step 3 (`set-opt`, read back via `readInUse`) into one run object for finishWrite. */
export function combineRemoveRuns(logRun, deleteRun) {
    const [logItem] = logRun.items;
    const [delItem] = deleteRun.items;
    let first = logItem;
    if (logItem.outcome === OUTCOME.ACCEPTED_UNVERIFIED) {
        first = delItem.outcome === OUTCOME.VERIFIED_SUCCESS
            ? { ...logItem, outcome: OUTCOME.VERIFIED_SUCCESS, observedValue: 'logged', detail: 'the operation log was accepted and the subsequent delete was verified (video is no longer in the plan)' }
            : { ...logItem, detail: `${logItem.detail} — see the delete step outcome (${delItem.outcome})` };
    }
    const items = [first, ...deleteRun.items];
    const notes = [...new Set([...(logRun.notes ?? []), ...(deleteRun.notes ?? [])])];
    const sent = [logRun, deleteRun].filter((r) => r.platformWrites > 0).map((r) => r.sentAsDescribed);
    const sentAsDescribed = sent.includes(false) ? false : sent.length > 0 && sent.every((x) => x === true) ? true : undefined;
    return {
        items, summary: summarize(items), executed: true,
        platformWrites: logRun.platformWrites + deleteRun.platformWrites,
        anomalies: [...(logRun.anomalies ?? []), ...(deleteRun.anomalies ?? [])],
        restore: [...(logRun.restore ?? []), ...(deleteRun.restore ?? [])],
        stop: deleteRun.stop ?? logRun.stop ?? null,
        ...(deleteRun.request ? { request: deleteRun.request } : logRun.request ? { request: logRun.request } : {}),
        ...(sentAsDescribed === undefined ? {} : { sentAsDescribed }),
        ...(notes.length ? { notes } : {}),
    };
}

const valueOf = (inUse) => (inUse === true ? IN_PLAN : inUse === false ? NOT_IN_PLAN : 'unknown (the platform\'s answer does not say)');

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    checkAccountOption(opts);
    if (opts.id === undefined || opts.id === '') throw usageError('--id is required: the 推直播间 plan to remove the video from', ID_HINT);
    const [planId] = parseIdList(opts.id, { name: 'id', max: 1 });
    const hasItem = opts.item !== undefined && opts.item !== '';
    const hasLego = opts['lego-mid'] !== undefined && opts['lego-mid'] !== '';
    if (!hasItem && !hasLego) throw usageError('give --item <itemId> or --lego-mid <materialId> to name the video to remove');
    if (hasItem && hasLego) throw usageError('give either --item or --lego-mid, not both');
    const itemOpt = hasItem ? parseIdList(opts.item, { name: 'item', max: 1 })[0] : null;
    const legoOpt = hasLego ? parseIdList(opts['lego-mid'], { name: 'lego-mid', max: 1 })[0] : null;
    let maxPages = DEFAULT_MAX_PAGES;
    if (opts['max-pages'] !== undefined) {
        if (!/^[1-9]\d?$/.test(opts['max-pages'])) throw usageError('--max-pages must be a whole number from 1 to 99');
        maxPages = Number(opts['max-pages']);
    }
    const targetId = itemOpt ?? legoOpt;
    const idKind = itemOpt !== null ? 'itemId' : 'legoMid';
    const t = await makeWriteTransport(site, opts, ctx);
    try {
        identityAdvice(opts, ctx, t);
        const account = await qianchuanContext(t, opts);
        // 乘方推直播间计划：删除三步请求 2026-12-15 在乘方详情页「素材 → 视频 → 删除」实抓（拦截下），与全域构造逐键一致
        const state = await readHeatPlan(t, account, planId, { allowOverall: true });
        const overall = state.adlabScene === 1;
        const day = beijingDate(0, ctx.now?.() ?? Date.now());
        const blocked = [];
        const warnings = [];
        const warn = (w) => { warnings.push(w); ctx.note?.(`note: ${w}`); };

        let found = null;
        let pickerRow = null;
        let inUseBefore = null;
        let auditStatus = null;
        let notice = null;

        if (state.deleted) blocked.push(`the plan reads as deleted (adDeliveryType ${state.adDeliveryType}): nothing is sent`);
        else if (state.awemeId === null) blocked.push('the plan\'s detail names no 抖音号 (boundUser[0].id): the plan\'s video list and delete notice need it; nothing is sent');
        else if (!Number.isSafeInteger(state.smartBidType)) blocked.push(`the plan's smartBidType reads ${JSON.stringify(state.smartBidType)}, not an integer: nothing is sent`);
        else {
            // Locate video in plan's 素材 → 视频 list
            found = await findPlanVideo(t, account, { awemeId: state.awemeId, smartBidType: state.smartBidType, day, legoMid: legoOpt, itemId: itemOpt, maxPages, overall });
            // If --item wasn't directly matched in plan list, look up its videoId in the 抖音号 picker list to check usage (may already be NOT_IN_PLAN, or match by videoId)
            if (found.row === null && itemOpt !== null) {
                const picked = await findVideo(t, account, state.awemeId, itemOpt, maxPages);
                pickerRow = picked.row;
                if (pickerRow !== null && typeof pickerRow.videoId === 'string' && pickerRow.videoId !== '') {
                    inUseBefore = await readInUse(t, account, planId, pickerRow.videoId);
                    if (inUseBefore === true) {
                        found = await findPlanVideo(t, account, { awemeId: state.awemeId, smartBidType: state.smartBidType, day, videoId: pickerRow.videoId, maxPages, overall });
                    }
                }
            }
            if (found.row === null) {
                if (inUseBefore === false) {
                    // Confirmed via check-ad-material-usage that the video is already not in the plan → NO_CHANGE_NEEDED
                } else if (itemOpt !== null && inUseBefore === true) {
                    blocked.push(`video ${itemOpt} is reported in use on plan ${planId}, but its legoMid was not found in the ${found.read} plan video(s) read (${found.pages} page(s)${found.exhausted ? '; list ended' : `; give a larger --max-pages than ${maxPages}`}): nothing is sent`);
                } else {
                    blocked.push(`video ${targetId} is not among the ${found.read} video(s) read from plan ${planId}'s 素材 list (${found.pages} page(s)${found.exhausted ? '; the list ended' : `; give a larger --max-pages than ${maxPages}`}): nothing is sent`);
                }
            } else {
                const row = found.row;
                if (row.videoId === null) blocked.push(`video ${row.legoMid}: the plan's 素材 list row carries no videoId, which set-opt and check-ad-material-usage require; nothing is sent`);
                else {
                    if (inUseBefore === null) inUseBefore = await readInUse(t, account, planId, row.videoId);
                    if (inUseBefore !== false) {
                        // Step 1 (READ): delete notice + audit status (for send-opt-log)
                        auditStatus = await readMaterialAuditStatus(t, account, { planId, awemeId: state.awemeId, legoMid: row.legoMid, day });
                        notice = await readDeleteNotice(t, account, { awemeId: state.awemeId, legoMid: row.legoMid, smartBidType: state.smartBidType });
                        if (notice.aggregateAid !== null && notice.aggregateAid !== planId) {
                            blocked.push(`delete notice names aggregateAid ${notice.aggregateAid}, not plan ${planId}: refusing to remove another plan's material`);
                        }
                        const nonZero = notice.codes.filter((c) => c !== '0');
                        if (nonZero.length > 0) {
                            warn(`batch_get_uni_porm_material_delete_notice returned notice code(s) ${nonZero.join(', ')} (not "0"): the video may have active delivery or assist tasks; check before removing`);
                        }
                        if (auditStatus === null) {
                            auditStatus = 1;
                            warn('material/list-optional did not return materialAuditStatus; send-opt-log will send AuditStatus 1 (the captured value)');
                        }
                        if (row.videoSelectedType === null) {
                            warn('material/list-required did not return roi2MaterialVideoType; send-opt-log will send VideoSelectedType 2 (the captured value)');
                        }
                    }
                }
            }
        }

        const row = found?.row ?? null;
        const legoMid = row?.legoMid ?? null;
        const videoId = row?.videoId ?? pickerRow?.videoId ?? null;
        const awemeItemId = row?.awemeItemId ?? itemOpt ?? notice?.awemeItemId ?? null;
        const videoSelectedType = row?.videoSelectedType ?? 2;
        const noChange = blocked.length === 0 && inUseBefore === false;
        const ready = blocked.length === 0 && !noChange;
        const logPayload = ready ? optLogBody({ planId, legoMid, auditStatus: auditStatus ?? 1, videoSelectedType, awemeId: state.awemeId }) : null;
        const delPayload = ready ? removeBody({ planId, videoId, legoMid }) : null;
        const current = inUseBefore === null && row === null ? NOT_FOUND : valueOf(inUseBefore);
        const title = row?.title ?? pickerRow?.title ?? null;

        const deletePlan = {
            id: targetId, current, desired: NOT_IN_PLAN, noChange,
            ...(blocked.length ? { blocked } : {
                previewDetail: noChange
                    ? `plan ${planId} does not carry video ${targetId}`
                    : `will remove video ${targetId} (legoMid ${legoMid}${title ? `, 「${title.slice(0, 30)}」` : ''}) from plan ${planId} (send-opt-log → set-opt delete)${warnings.length ? ' — see warnings' : ''}`,
            }),
        };

        let delParts = null;
        const describeDelete = () => { delParts = planWriteParts(account, SET_OPT_PATH, delPayload); return delParts; };
        const describeLog = () => planWriteParts(account, SEND_OPT_LOG_PATH, logPayload);

        let finalRun;
        const steps = {
            ...(notice === null ? {} : { deleteNotice: { path: DELETE_NOTICE_PATH, codes: notice.codes, aggregateAid: notice.aggregateAid } }),
        };
        let reads = 1;
        let after = null;

        if (!opts.execute || !ready) {
            // Preview (zero writes) or blocked / NO_CHANGE_NEEDED (zero writes)
            finalRun = await runWritePlan({
                execute: opts.execute, plans: [deletePlan], idKind, endpointName: 'uni-promotion/material/set-opt', attempts: () => writeAttempts(t),
                describeRequest: describeDelete,
                send: async () => sendWrite(t, site, buildPlanWrite(describeDelete())),
                parse: parseCreateAnswer,
                restorable: false, maxTargets: 1,
            });
            if (ready) {
                // What the two steps would send, with the plan id and the 抖音号's uid named by placeholders: `extra` is printed as given (the run's own `request` is masked by the base).
                steps.optLog = { method: 'POST', path: SEND_OPT_LOG_PATH, body: { ...logPayload, AggregateAid: '<the plan id>', ObjectId: '<the uid of the plan\'s 抖音号>' }, note: 'sent first on --execute before set-opt' };
                steps.delete = { method: 'POST', path: SET_OPT_PATH, body: { ...delPayload, params: { ...delPayload.params, AdID: '<the plan id>' } } };
            }
        } else {
            // --execute: strictly serial Step 2 (send-opt-log) → Step 3 (set-opt) → patient readInUse read-back
            const logPlan = { id: targetId, current: '(not logged)', desired: 'logged', previewDetail: `send-opt-log for removing legoMid ${legoMid}` };
            const logRun = await runWritePlan({
                execute: true, plans: [logPlan], idKind, endpointName: 'material/send-opt-log', attempts: () => writeAttempts(t),
                describeRequest: describeLog,
                send: async () => sendWrite(t, site, buildPlanWrite(describeLog())),
                parse: parseCreateAnswer,
                restorable: false, maxTargets: 1,
            });
            steps.optLog = { path: SEND_OPT_LOG_PATH, outcome: logRun.items[0].outcome, platformWrites: logRun.platformWrites, ...(logRun.request ? { request: logRun.request } : {}) };
            const logItem = logRun.items[0];
            if (logRun.stop !== null || logItem.outcome !== OUTCOME.ACCEPTED_UNVERIFIED) {
                const reason = logRun.stop ? `stopped by ${logRun.stop.kind} during send-opt-log` : `send-opt-log ended ${logItem.outcome}`;
                steps.delete = { path: SET_OPT_PATH, sent: false, reason: `${reason}; set-opt was not sent` };
                finalRun = logRun;
            } else {
                const readBackOnce = async () => { after = await readInUse(t, account, planId, videoId); return new Map([[targetId, { value: valueOf(after) }]]); };
                const { flag: refusal, send: sendDelete } = watchRefusal(async () => sendWrite(t, site, buildPlanWrite(describeDelete())));
                const deleteRun = await runWritePlan({
                    execute: true, plans: [deletePlan], idKind, endpointName: 'uni-promotion/material/set-opt', attempts: () => writeAttempts(t),
                    describeRequest: describeDelete,
                    send: sendDelete,
                    parse: parseCreateAnswer,
                    verify: patientVerify(readBackOnce, (p, obs) => obs !== undefined && obs.value !== NOT_IN_PLAN, { pause: ctx.sleep, refused: () => refusal.refused, onReads: (n) => { reads = n; } }),
                    readValue: (o) => o.value,
                    restorable: false, maxTargets: 1,
                });
                steps.delete = { path: SET_OPT_PATH, outcome: deleteRun.items[0].outcome, platformWrites: deleteRun.platformWrites, ...(deleteRun.request ? { request: deleteRun.request } : {}) };
                finalRun = combineRemoveRuns(logRun, deleteRun);
            }
        }

        const wrote = finalRun.platformWrites > 0;
        const unsettled = finalRun.items.some((it) => it.outcome !== OUTCOME.VERIFIED_SUCCESS && it.outcome !== OUTCOME.FAILED && it.outcome !== OUTCOME.NO_CHANGE_NEEDED);
        const undo = wrote && awemeItemId !== null ? `qianchuan plan-live-video-add --id ${planId} --item ${awemeItemId}` : undefined;
        return finishWrite({
            site, command: 'plan-live-video-remove', execute: opts.execute, run: finalRun, ctx,
            extra: {
                plan: planFacts(state),
                video: row === null && pickerRow === null ? null : { legoMid, videoId, itemId: awemeItemId, title, videoSelectedType: row?.videoSelectedType ?? null, auditStatus },
                search: found === null ? null : { pages: found.pages, videosRead: found.read, listEnded: found.exhausted },
                inPlanBefore: inUseBefore,
                ...(warnings.length ? { warnings } : {}),
                ...(Object.keys(steps).length ? { steps } : {}),
                ...(after === null ? {} : { readBack: { inPlan: after, ...(reads > 1 ? { reads } : {}) } }),
                ...(undo === undefined ? {} : { undo }),
                evidence: ready ? {
                    grade: 'A', seenOnTheWire: true, caller: 'the 素材 → 视频 tab delete flow',
                    basis: 'all three steps (batch_get_uni_porm_material_delete_notice → material/send-opt-log → uni-promotion/material/set-opt delete) were captured on the real platform on 2026-12-03 (531-video-del-shipin.json)',
                } : null,
                ...(wrote && unsettled ? { next: 'look at the plan\'s 素材 → 视频 tab before anything else: the video may or may not have been removed. Nothing was retried' } : {}),
            },
        });
    } finally {
        t.close();
    }
}
