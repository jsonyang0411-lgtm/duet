// `qianchuan plan-live-video-candidates`（只读）：列出一条全域推广 · 推直播间计划关联抖音号下的候选视频，
// 并对照该计划当前已挂视频（复用 `plan-live-videos`）与素材占用检查（复用 `plan-live-video-common`），
// 一键识别开播前/场中哪些新发视频还未挂进本计划（QC-16）。
//
// 只读流程（不发送任何平台写请求）：
//   1. GET /ad/api/creation/v1/ad/ad-detail-plus（复用 `plan-live-videos.mjs` `readLivePlanForVideos`）：
//      校验目标为全域推直播间计划（非乘方）并提取抖音号 `awemeId` 与 `smartBidType`。
//   2. POST /ad/api/pmc/v1/uni-promotion/material/list-required（复用 `plan-live-videos.mjs` `readAllPlanLiveVideos`）：
//      读取本计划当前在投视频素材列表（默认投放中 + 不含 AIGC 成片），建立 `itemId` / `videoId` 索引判断 `inThisPlan`。
//   3. GET /ad/api/creation/material/get-available-video（复用 `plan-live-video-common.mjs` `readAvailableVideosPage`）：
//      按游标分页读取该抖音号下可用视频（`field=create_time&orderBy=2&sortType=2`，默认按发布时间倒序）。
//   4. GET /ad/api/pmc/v1/uni-promotion/material/check-ad-material-usage（复用 `plan-live-video-common.mjs` `readMaterialUsageMap`）：
//      每页批量读取本计划（`adId=<planId>`）对本页视频 `videoId` 的素材占用状态 `materialInUse`。
//
// 口径诚实说明：
//   - `usedByOtherPlan`（是否被其他计划使用）恒为 `null`：2026-12-08 线上只读实测确认 `check-ad-material-usage?adId=<planId>`
//     仅按所传 `adId` 判定该计划的素材占用（以其他计划 `adId` 查询本直播计划在投视频时返回 `false`），并非全账户跨计划占用扫描；
//     上述三个只读接口均不返回「是否被其他计划使用」，绝不编造或把 `materialInUse === false` 误报为 `usedByOtherPlan: false`，
//     并在结果顶层 `unavailableFields` 与 `help` 中写明。

import { usageError } from '../../errors.mjs';
import { LIST_HELP, LIST_OPTIONS, beijingDate, beijingTime, listOptions, readList } from '../../read.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { parseIdList } from '../../write-command.mjs';
import { makeTransport } from '../request-options.mjs';
import { ACCOUNT_HELP, ACCOUNT_OPTIONS, checkAccountOption, mismatch, qianchuanContext } from './common.mjs';
import { planFacts } from './heat-tasks-common.mjs';
import { ID_HINT } from './plan-common.mjs';
import {
    PICKER_PAGE_SIZE,
    USAGE_PATH,
    VIDEOS_PATH,
    readAvailableVideosPage,
    readMaterialUsageMap,
} from './plan-live-video-common.mjs';
import {
    MATERIAL_LIST_PATH,
    readAllPlanLiveVideos,
    readLivePlanForVideos,
} from './plan-live-videos.mjs';

export const DEFAULT_PAGE_SIZE = PICKER_PAGE_SIZE;
export const MAX_PAGE_SIZE = PICKER_PAGE_SIZE;

/** 三个已抓包只读接口不提供的字段清单（恒为 null，绝不编造）。 */
export const UNAVAILABLE_FIELDS = Object.freeze([
    Object.freeze({
        field: 'usedByOtherPlan',
        label: '是否被其他计划使用',
        reason: `GET ${USAGE_PATH} takes adId=<planId> and checks material usage relative to that adId (live-verified 2026-12-08: querying another plan's adId returned false for a video actively attached to this live plan). Neither ${VIDEOS_PATH}, ${USAGE_PATH}, nor ${MATERIAL_LIST_PATH} exposes cross-plan usage; kept null, never fabricated.`,
    }),
]);

export const options = {
    id: { type: 'string' },
    ...LIST_OPTIONS,
    ...ACCOUNT_OPTIONS,
    ...TRANSPORT_OPTIONS,
    'no-open': { type: 'boolean' },
    out: { type: 'string' },
};

export const help = `dy qianchuan plan-live-video-candidates — list candidate 抖音号 videos for a 推直播间 plan and whether each is already in the plan (read only)

  --id <id>            the plan (digits; ONE) — the "id" of a row of qianchuan uni-live-campaigns (全域推广 · 推直播间; 千川乘方 · 推直播间 in its overall scene)
${ACCOUNT_HELP}${LIST_HELP}  --no-open            do not open a background tab when no 千川 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Reads the plan detail (GET /ad/api/creation/v1/ad/ad-detail-plus; 全域 推直播间 only, extracting the plan's 抖音号 awemeId and smartBidType), loads the videos
currently attached to the plan via plan-live-videos (POST ${MATERIAL_LIST_PATH}, status=ok, video-type=without-aigc), then pages the 抖音号's available videos
(GET ${VIDEOS_PATH}, field=create_time, orderBy=2, sortType=2, default ${DEFAULT_PAGE_SIZE}/page, newest first) and checks each page's material usage
(GET ${USAGE_PATH}?adId=<planId>&materialObjectIds=...).

Default order: publish time (createTime) descending (newest first).

Each projected row carries (signed cover / video URLs are omitted unless --raw):
  - itemId: 抖音 video item id (digits)
  - videoId: material videoId (or null)
  - title: video title (or null)
  - createTime: publish time Unix seconds as digits text (or null)
  - publishTime: publish time in Beijing time "YYYY-MM-DD HH:mm:ss" (or null)
  - durationSeconds, width, height, vertical (height > width; plan-live-video-add only supports vertical videos)
  - inThisPlan: true if matched in plan-live-videos (by itemId or videoId); false if not matched and the plan's video list was read completely; null if unmatched on an incomplete plan list
  - materialInUse: boolean | null from GET ${USAGE_PATH}?adId=<planId> (inUseMaterialMap[videoId])
  - usedByOtherPlan: ALWAYS null — GET ${USAGE_PATH} is scoped to adId (live-verified 2026-12-08: querying another plan's adId returned false for a video attached to this live plan)
    and none of the three read endpoints exposes cross-plan usage; never fabricated (see unavailableFields in the result)
  - planMaterial: { materialId, legoMid, status, videoType, uploadTime } when matched in plan-live-videos, else null

Evidence: grade A for all three read endpoints (2026-12-02 captures: 07-add-video-confirm-requests.json and 500-video-picker-open.json; live read-only verified). HTTP form: not sampled.
`;

/** 解析发布时间 Unix 秒（正整数或纯数字串，最多 11 位），无效返回 null。12 位以上的值（13 位毫秒时间戳等）不是秒：按无效处理，不猜测换算。 */
export function parseCreateTimeSeconds(value) {
    if (typeof value === 'number') return Number.isSafeInteger(value) && value > 0 && value < 1e11 ? value : null;
    if (typeof value === 'string') {
        const trimmed = value.trim();
        if (!/^[1-9]\d{0,10}$/.test(trimmed)) return null;
        const n = Number(trimmed);
        return Number.isSafeInteger(n) ? n : null;
    }
    return null;
}

/** 按发布时间（createTime）倒序稳定排列；缺失或非数字的排在末尾。 */
export function sortVideosNewestFirst(videos) {
    return videos
        .map((video, index) => ({ video, index, ts: parseCreateTimeSeconds(video?.createTime) }))
        .sort((a, b) => {
            if (a.ts === null && b.ts === null) return a.index - b.index;
            if (a.ts === null) return 1;
            if (b.ts === null) return -1;
            if (b.ts !== a.ts) return b.ts - a.ts;
            return a.index - b.index;
        })
        .map((entry) => entry.video);
}

/** 投影单条候选视频行（不输出带签名的封面/视频 URL）。 */
export function projectCandidateRow(rawRow, { planVideos, usageMap }) {
    const itemId = rawRow.itemId;
    const videoId = typeof rawRow.videoId === 'string' && rawRow.videoId !== '' ? rawRow.videoId : null;
    const title = typeof rawRow.title === 'string' && rawRow.title !== '' ? rawRow.title : null;
    const ts = parseCreateTimeSeconds(rawRow.createTime);
    const createTime = ts === null ? null : String(ts);
    const publishTime = ts === null ? null : beijingTime(ts);
    const durationSeconds = typeof rawRow.duration === 'number' && Number.isFinite(rawRow.duration) ? rawRow.duration : null;
    const width = Number.isSafeInteger(rawRow.width) && rawRow.width > 0 ? rawRow.width : null;
    const height = Number.isSafeInteger(rawRow.height) && rawRow.height > 0 ? rawRow.height : null;
    const vertical = width !== null && height !== null ? height > width : null;

    const matched = planVideos.byItemId.get(itemId) ?? (videoId !== null ? planVideos.byVideoId.get(videoId) : undefined) ?? null;
    const inThisPlan = matched !== null ? true : planVideos.complete ? false : null;
    const materialInUse = videoId !== null && usageMap.has(videoId) ? usageMap.get(videoId) : null;
    const planMaterial = matched === null ? null : {
        materialId: matched.materialId,
        legoMid: matched.legoMid,
        status: matched.status,
        videoType: matched.videoType,
        uploadTime: matched.uploadTime,
    };

    return {
        itemId,
        videoId,
        title,
        createTime,
        publishTime,
        durationSeconds,
        width,
        height,
        vertical,
        inThisPlan,
        materialInUse,
        usedByOtherPlan: null,
        planMaterial,
    };
}

function parseOptions(opts) {
    checkAccountOption(opts);
    if (opts.id === undefined || opts.id === '') {
        throw usageError('--id is required: the 全域推广 · 推直播间 plan whose candidate videos to list', ID_HINT);
    }
    const [planId] = parseIdList(opts.id, { name: 'id', max: 1 });
    const paging = listOptions(opts, { defaultPageSize: DEFAULT_PAGE_SIZE, maxPageSize: MAX_PAGE_SIZE });
    return { planId, paging };
}

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    const nowMs = ctx.now?.() ?? Date.now();
    const { planId, paging } = parseOptions(opts);
    const t = await makeTransport(site, opts, ctx);
    try {
        const account = await qianchuanContext(t, opts);
        const state = await readLivePlanForVideos(t, account, planId, { allowOverall: true });
        const today = beijingDate(0, nowMs);
        const planVideos = await readAllPlanLiveVideos(t, account, state, { date: today });

        const notes = [];
        if (state.deleted) {
            notes.push(`plan ${state.id} reads as deleted (adDeliveryType ${state.adDeliveryType}): listing candidate videos for its 抖音号 anyway`);
        }
        if (!planVideos.complete) {
            notes.push(`plan ${state.id}'s attached video list did not finish reading (${planVideos.returned} read across ${planVideos.pages} page(s)): unmatched candidates report inThisPlan as null`);
        }

        const label = `计划 ${planId} 的候选视频`;
        let cursor = '';
        let seen = 0;
        let hasMore = null;
        const sentCursors = new Set(['']);
        const projectedRows = [];

        const list = await readList({
            name: label,
            ...paging,
            firstPage: 1,
            readPage: async (page, pageSize) => {
                const what = `${label} page ${page}`;
                const answer = await readAvailableVideosPage(t, account, state.awemeId, { cursor, pageSize, what });
                const sorted = sortVideosNewestFirst(answer.videos);
                const videoIds = sorted.map((v) => v.videoId).filter((id) => typeof id === 'string' && id !== '');
                const usageMap = await readMaterialUsageMap(t, account, planId, videoIds, { what: `计划 ${planId} 素材占用 page ${page}` });
                const entries = sorted.map((rawRow) => ({
                    itemId: rawRow.itemId,
                    raw: rawRow,
                    projected: projectCandidateRow(rawRow, { planVideos, usageMap }),
                }));
                seen += entries.length;
                const pageHasMore = answer.hasMore && answer.cursor !== '' && entries.length > 0;
                // 游标没有前进（与已发出的某个游标相同）：继续读只会重复或原地打转，按应答变形处理。
                if (pageHasMore && sentCursors.has(answer.cursor)) throw mismatch(what, 'the answer\'s cursor repeats one already sent: the list is not advancing');
                hasMore = pageHasMore;
                cursor = answer.cursor;
                sentCursors.add(cursor);
                // 游标列表没有平台总数：有下一页时每页都报「已读 + 1」（短页、满页都继续翻，且不让上一页报的数残留），末页报已读数；最终结果 total 在下方按 hasMore 收口。
                const total = pageHasMore ? seen + 1 : seen;
                return { list: entries, total };
            },
            rowKey: (entry) => entry.itemId,
            project: (entry) => {
                projectedRows.push(entry.projected);
                return opts.raw ? entry.raw : entry.projected;
            },
        });

        let inThisPlanCount = 0;
        let notInThisPlanCount = 0;
        let inThisPlanUnknownCount = 0;
        let materialInUseCount = 0;
        let materialNotInUseCount = 0;
        let materialInUseUnknownCount = 0;
        let usageDiscrepancies = 0;
        let verticalCount = 0;
        let nonVerticalCount = 0;

        for (const row of projectedRows) {
            if (row.inThisPlan === true) inThisPlanCount += 1;
            else if (row.inThisPlan === false) notInThisPlanCount += 1;
            else inThisPlanUnknownCount += 1;

            if (row.materialInUse === true) materialInUseCount += 1;
            else if (row.materialInUse === false) materialNotInUseCount += 1;
            else materialInUseUnknownCount += 1;

            if (row.inThisPlan !== null && row.materialInUse !== null && row.inThisPlan !== row.materialInUse) {
                usageDiscrepancies += 1;
            }
            if (row.vertical === true) verticalCount += 1;
            else if (row.vertical === false) nonVerticalCount += 1;
        }

        if (usageDiscrepancies > 0) {
            notes.push(`${usageDiscrepancies} candidate video(s) differed between plan-live-videos (status=${planVideos.status.name}, video-type=${planVideos.videoType.name}) and check-ad-material-usage (may be paused/disabled/AIGC in this plan or otherwise marked in-use for this adId)`);
        }

        const complete = list.complete && hasMore === false;
        const total = hasMore === false ? seen : null;

        for (const note of notes) ctx.note?.(`note: ${note}`);

        return {
            result: {
                site: site.id,
                command: 'plan-live-video-candidates',
                planId,
                plan: { ...planFacts(state), awemeId: state.awemeId },
                orderBy: { field: 'create_time', order: 'desc' },
                planVideos: {
                    total: planVideos.total,
                    returned: planVideos.returned,
                    complete: planVideos.complete,
                    pages: planVideos.pages,
                    status: planVideos.status,
                    videoType: planVideos.videoType,
                },
                summary: {
                    returned: list.returned,
                    inThisPlan: inThisPlanCount,
                    notInThisPlan: notInThisPlanCount,
                    inThisPlanUnknown: inThisPlanUnknownCount,
                    materialInUse: materialInUseCount,
                    materialNotInUse: materialNotInUseCount,
                    materialInUseUnknown: materialInUseUnknownCount,
                    usageDiscrepancies,
                    vertical: verticalCount,
                    nonVertical: nonVerticalCount,
                },
                unavailableFields: UNAVAILABLE_FIELDS,
                total,
                returned: list.returned,
                complete,
                hasMore: hasMore === true,
                pages: list.pages,
                ...(list.duplicateIds ? { duplicateIds: list.duplicateIds } : {}),
                ...(notes.length ? { notes } : {}),
                rows: list.rows,
                evidence: {
                    grade: 'A',
                    seenOnTheWire: true,
                    basis: `GET ${VIDEOS_PATH} and GET ${USAGE_PATH} (2026-12-02 capture 500-video-picker-open.json) combined with POST ${MATERIAL_LIST_PATH} (2026-12-02 capture 07-add-video-confirm-requests.json)`,
                },
            },
        };
    } finally {
        t.close();
    }
}
