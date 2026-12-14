// 全域推广 · 推直播间计划视频选片与素材占用共用只读逻辑（QC-16）。
// 供 `plan-live-video-add`、`plan-live-video-remove`、`plan-live-video-candidates` 与 `heating-common` 复用，避免重复维护。
//
// 两个只读接口（证据等级 A，2026-12-02 真实页面抓包 `500-video-picker-open.json`，docs/VALIDATION.md 第八十五节）：
//   1. GET /ad/api/creation/material/get-available-video?cursor=&userId=<抖音号 uid>&sortType=2&orderBy=2&field=create_time&analysisType=&pageSize=30
//      → data { hasMore, cursor, videoList[{ itemId, title, imageUrl, width, height, videoId, videoUrl, createTime, duration, ... }] }
//   2. GET /ad/api/pmc/v1/uni-promotion/material/check-ad-material-usage?adId=<计划ID>&materialObjectIds=<videoId,videoId,...>
//      → data.inUseMaterialMap { <videoId>: true | false }（按 adId 校验该计划是否已占用这些视频素材）

import { readJson } from '../../read.mjs';
import { SITES } from '../../sites.mjs';
import { accountGet, mismatch } from './common.mjs';

export const VIDEOS_PATH = '/ad/api/creation/material/get-available-video';
export const USAGE_PATH = '/ad/api/pmc/v1/uni-promotion/material/check-ad-material-usage';
export const PICKER_PAGE_SIZE = 30;
export const DEFAULT_MAX_PAGES = 10;

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const ITEM = /^[1-9]\d{0,31}$/;

/** 解析单页 `get-available-video` 应答：{ videos: [row…], hasMore, cursor }。保留平台原始行，仅校验 itemId / hasMore / cursor。 */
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

/** 构造 `get-available-video` 查询参数（键序对齐 2026-12-02 抓包；账户参数由 accountGet 追加）。 */
export const videosQuery = (userId, cursor = '', pageSize = PICKER_PAGE_SIZE) => ({
    cursor,
    userId,
    sortType: '2',
    orderBy: '2',
    field: 'create_time',
    analysisType: '',
    pageSize: String(pageSize),
});

/** 读取单页抖音号可用视频列表（GET get-available-video）。 */
export async function readAvailableVideosPage(t, account, userId, { cursor = '', pageSize = PICKER_PAGE_SIZE, what = '抖音号视频列表' } = {}) {
    const site = SITES.qianchuan;
    const json = await readJson(t, site, accountGet(site, account, VIDEOS_PATH, videosQuery(userId, cursor, pageSize)), { what });
    return videosPage(json, what);
}

/** 按游标逐页在抖音号视频列表中查找指定 `itemId`：{ row | null, pages, read, exhausted }。 */
export async function findVideo(t, account, userId, itemId, maxPages) {
    let cursor = '';
    let read = 0;
    const sent = new Set(['']);
    for (let page = 1; page <= maxPages; page += 1) {
        const what = `抖音号视频列表 page ${page}`;
        const answer = await readAvailableVideosPage(t, account, userId, { cursor, pageSize: PICKER_PAGE_SIZE, what });
        read += answer.videos.length;
        const row = answer.videos.find((v) => v.itemId === itemId) ?? null;
        if (row !== null) return { row, pages: page, read, exhausted: false };
        if (!answer.hasMore || answer.cursor === '' || answer.videos.length === 0) return { row: null, pages: page, read, exhausted: true };
        // 游标没有前进（与已发出的某个游标相同）：再读只会把同一页读到 maxPages 次，按应答变形处理。
        if (sent.has(answer.cursor)) throw mismatch(what, 'the answer\'s cursor repeats one already sent: the list is not advancing');
        sent.add(answer.cursor);
        cursor = answer.cursor;
    }
    return { row: null, pages: maxPages, read, exhausted: false };
}

/** 解析 `check-ad-material-usage` 应答中的 `data.inUseMaterialMap`，返回 Map<videoId, boolean | null>。 */
export function parseMaterialUsage(json, videoIds, what) {
    const map = json?.data?.inUseMaterialMap;
    if (!isObject(map)) throw mismatch(what, '"data.inUseMaterialMap" is not an object');
    const result = new Map();
    for (const videoId of videoIds) {
        const v = Object.hasOwn(map, videoId) ? map[videoId] : null;
        if (v !== null && typeof v !== 'boolean') throw mismatch(what, 'an entry of "data.inUseMaterialMap" is not true/false');
        result.set(videoId, v);
    }
    return result;
}

/** 批量读取计划对一组 videoId 的素材占用情况（GET check-ad-material-usage）；空列表不发请求。 */
export async function readMaterialUsageMap(t, account, planId, videoIds, { what = `计划 ${planId} 的素材占用` } = {}) {
    const unique = [...new Set(videoIds.filter((id) => typeof id === 'string' && id !== ''))];
    if (unique.length === 0) return new Map();
    const site = SITES.qianchuan;
    const json = await readJson(t, site, accountGet(site, account, USAGE_PATH, { adId: planId, materialObjectIds: unique.join(',') }), { what });
    return parseMaterialUsage(json, unique, what);
}

/** 读取单条视频在计划中的占用状态：true / false，未返回时为 null。 */
export async function readInUse(t, account, planId, videoId) {
    const map = await readMaterialUsageMap(t, account, planId, [videoId]);
    return map.get(videoId) ?? null;
}
