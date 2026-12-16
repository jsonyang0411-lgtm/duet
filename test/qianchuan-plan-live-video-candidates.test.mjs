import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SITE_COMMANDS, main } from '../src/cli.mjs';
import * as planLiveVideoAdd from '../src/commands/qianchuan/plan-live-video-add.mjs';
import * as planLiveVideoCommon from '../src/commands/qianchuan/plan-live-video-common.mjs';
import * as planLiveVideoCandidates from '../src/commands/qianchuan/plan-live-video-candidates.mjs';
import {
    UNAVAILABLE_FIELDS,
    parseCreateTimeSeconds,
    projectCandidateRow,
    sortVideosNewestFirst,
} from '../src/commands/qianchuan/plan-live-video-candidates.mjs';
import {
    PICKER_PAGE_SIZE,
    USAGE_PATH,
    VIDEOS_PATH,
    parseMaterialUsage,
    videosPage,
    videosQuery,
} from '../src/commands/qianchuan/plan-live-video-common.mjs';
import { MATERIAL_LIST_PATH } from '../src/commands/qianchuan/plan-live-videos.mjs';
import { DETAIL_PATH, detailOf, plan } from './qianchuan-plan-helpers.mjs';
import { AAVID, OTHER_SHOP, SHOP, identityAnswer, pageFactory, raw, seenOf } from './qianchuan-write-helpers.mjs';

// 离线测试 `qianchuan plan-live-video-candidates`（只读）与共用读模块 `plan-live-video-common.mjs`。
// 全部计划 ID、抖音号 ID、素材 ID、视频 ID、标题均为编造假数据。

const LIVE_CUSTOM = '1000000000000000501';
const LIVE_NOBID = '1000000000000000502';
const LIVE_OVERALL = '1000000000000000503';
const LIVE_DELETED = '1000000000000000504';
const PRODUCT_PLAN = '1000000000000000505';
const UID = '3500000000000000031';
const ITEM_1 = '7700000000000001123';
const ITEM_2 = '7700000000000001456';
const ITEM_3 = '7700000000000001789';
const ITEM_4 = '7700000000000001999';
const LEGO_1 = '7800000000000001201';
const LEGO_2 = '7800000000000001202';
const VID_1 = 'v0200fg10000cand0001';
const VID_2 = 'v0200fg10000cand0002';
const VID_3 = 'v0200fg10000cand0003';
const VID_4 = 'v0200fg10000cand0004';
const FAKE_COVER_URL = 'https://p3-sign.example.invalid/signed-cover-never-output?x-signature=secret123';
const FAKE_VIDEO_URL = 'https://v5-default.example.invalid/signed-video-never-output?x-signature=secret456';
const FIXED_NOW = Date.parse('2026-12-08T04:00:00Z'); // 北京时间 2026-12-08 12:00:00

const ok = (data = {}) => ({ status_code: 0, message: 'success', data });

function availableVideo(itemId, {
    videoId = VID_1,
    title = `测试候选视频${itemId.slice(-3)}`,
    createTime = '1796097600',
    duration = 28.5,
    width = 1080,
    height = 1920,
    ...over
} = {}) {
    return {
        itemId,
        videoId,
        title,
        createTime,
        authorUid: UID,
        duration,
        width,
        height,
        imageUrl: { uri: `tos-cn-i-test/cover${itemId.slice(-3)}`, urlList: [FAKE_COVER_URL] },
        videoUrl: { urlList: [FAKE_VIDEO_URL] },
        ...over,
    };
}

function planVideoEntry({
    legoMid = LEGO_1,
    itemId = ITEM_1,
    videoId = VID_1,
    title = '测试已挂视频',
    uploadTime = '2026-12-01 10:00:00',
    createTime = '2026-12-01 10:05:00',
} = {}) {
    const playInfo = `{"VideoId":${JSON.stringify(videoId)},"AwemeItemId":${itemId},"CoverImage":{"WebUri":"tos-fake/cover","Height":1920,"Width":1080,"WebUrl":${JSON.stringify(FAKE_COVER_URL)}},"VideoDuration":25,"Title":${JSON.stringify(title)},"CreateTime":${JSON.stringify(createTime)}}`;
    return {
        dimensions: {
            materialId: { value: legoMid, valueStr: legoMid },
            roi2MaterialStatus: { value: '1', valueStr: '投放中' },
            roi2MaterialVideoType: { value: '2', valueStr: '自选投放视频' },
            roi2MaterialVideoName: { value: title, valueStr: title },
            roi2MaterialVideoPlayInfo: { value: playInfo, valueStr: playInfo },
            materialTagList: { value: '[]', valueStr: '[]' },
            roi2MaterialShowStatus: { value: '1', valueStr: '1' },
            roi2MaterialShowStatusReason: { value: 'null', valueStr: 'null' },
            roi2MaterialUploadTime: { value: uploadTime, valueStr: uploadTime },
        },
        metrics: {
            statCostForRoi2: { value: 0, valueStr: '0.00' },
        },
    };
}

function fresh(over = {}) {
    return {
        plans: {
            [LIVE_CUSTOM]: plan({ name: '测试直播控成本计划', marGoal: 2, smartBidType: 0, budget: '50000000' }),
            [LIVE_NOBID]: plan({ name: '测试直播放量计划', marGoal: 2, smartBidType: 7, budget: '30000000' }),
            [LIVE_OVERALL]: plan({ name: '测试乘方直播计划', marGoal: 2, smartBidType: 0 }),
            [LIVE_DELETED]: plan({ name: '测试已删直播计划', marGoal: 2, smartBidType: 0, adDeliveryType: 4 }),
            [PRODUCT_PLAN]: plan({ name: '测试推商品计划', marGoal: 1, smartBidType: 0 }),
        },
        scenes: { [LIVE_CUSTOM]: 0, [LIVE_NOBID]: 0, [LIVE_OVERALL]: 1, [LIVE_DELETED]: 0, [PRODUCT_PLAN]: 0 },
        bound: { [LIVE_CUSTOM]: UID, [LIVE_NOBID]: UID, [LIVE_OVERALL]: UID, [LIVE_DELETED]: UID, [PRODUCT_PLAN]: UID },
        planVideoPages: [[planVideoEntry({ legoMid: LEGO_1, itemId: ITEM_1, videoId: VID_1 })]],
        planVideoTotal: '1',
        // 故意乱序放 3 条（时间：ITEM_2 最新、ITEM_1 次之、ITEM_3 最早且横版），验证默认按发布时间倒序
        availablePages: [[
            availableVideo(ITEM_3, { videoId: VID_3, title: '较早横版视频', createTime: '1796083200', width: 1920, height: 1080 }),
            availableVideo(ITEM_2, { videoId: VID_2, title: '最新未挂视频', createTime: '1796097600' }),
            availableVideo(ITEM_1, { videoId: VID_1, title: '已挂视频A', createTime: '1796094000' }),
        ]],
        availableHasMore: null,
        inUse: new Set([VID_1]),
        availableOverride: null,
        usageOverride: null,
        planVideosOverride: null,
        shop: SHOP,
        sentAvailable: [],
        sentUsages: [],
        sentPlanVideos: [],
        ...over,
    };
}

function platform(state) {
    return ({ url, body }) => {
        const p = url.pathname;
        if (p === '/ad/api/v1/account/user/info') return identityAnswer({ shop: state.shop, aavid: url.searchParams.get('aavid') });
        if (p === DETAIL_PATH) {
            const id = url.searchParams.get('adid');
            if (!Object.hasOwn(state.plans, id)) return { status_code: 40004, message: '计划不存在' };
            const out = detailOf(id, state.plans[id]);
            out.data.adDetailInfo.adlabScene = state.scenes[id] ?? 0;
            if (state.bound[id]) out.data.boundUser = [{ id: state.bound[id], name: '测试抖音号' }];
            return out;
        }
        if (p === MATERIAL_LIST_PATH) {
            state.sentPlanVideos.push({ query: Object.fromEntries(url.searchParams.entries()), body });
            if (typeof state.planVideosOverride === 'function') return state.planVideosOverride({ url, body });
            if (state.planVideosOverride !== null) return state.planVideosOverride;
            const offset = body?.PageParams?.Offset ?? 0;
            const limit = body?.PageParams?.Limit ?? 50;
            const pageIdx = Math.floor(offset / limit);
            const rows = state.planVideoPages[pageIdx] ?? [];
            return ok({
                statsData: {
                    rows,
                    ...(state.planVideoTotal !== undefined ? { totalCount: state.planVideoTotal } : {}),
                },
            });
        }
        if (p === VIDEOS_PATH) {
            const q = Object.fromEntries(url.searchParams.entries());
            state.sentAvailable.push(q);
            if (typeof state.availableOverride === 'function') return state.availableOverride({ url, q });
            if (state.availableOverride !== null) return state.availableOverride;
            const i = q.cursor === '' ? 0 : Number(q.cursor);
            const page = state.availablePages[i] ?? [];
            const hasMore = state.availableHasMore !== null ? Boolean(state.availableHasMore[i]) : i + 1 < state.availablePages.length;
            return ok({ hasMore, cursor: hasMore ? String(i + 1) : '', videoList: structuredClone(page) });
        }
        if (p === USAGE_PATH) {
            const q = Object.fromEntries(url.searchParams.entries());
            state.sentUsages.push(q);
            if (typeof state.usageOverride === 'function') return state.usageOverride({ url, q });
            if (state.usageOverride !== null) return state.usageOverride;
            const ids = (q.materialObjectIds ?? '').split(',').filter(Boolean);
            return ok({ inUseMaterialMap: Object.fromEntries(ids.map((id) => [id, state.inUse.has(id)])) });
        }
        return { status_code: 999, message: `unexpected ${p}` };
    };
}

async function runCli(argv, state, { env = {}, now = () => FIXED_NOW } = {}) {
    const factory = pageFactory(platform(state));
    const out = [];
    const err = [];
    const code = await main(['qianchuan', 'plan-live-video-candidates', ...argv], {
        stdout: { write: (s, cb) => { out.push(s); cb?.(null); return true; } },
        stderr: { write: (s) => { err.push(s); return true; } },
        env: { DY_CDP_ENDPOINT: 'http://127.0.0.1:9', ...env },
        now,
        makeTransport: factory.make,
    });
    assert.equal(factory.closed, factory.made, `transports closed (${argv.join(' ')})`);
    const outText = out.join('');
    const errText = err.join('');
    return {
        code,
        out: outText,
        err: errText,
        json: () => JSON.parse(outText),
        factory,
        seen: seenOf(factory),
        state,
    };
}

test('已注册到 SITE_COMMANDS，help 首行与只读/列表/口径说明完整，且 plan-live-video-add 复用共用读模块', () => {
    assert.equal(SITE_COMMANDS.qianchuan['plan-live-video-candidates'], planLiveVideoCandidates);
    const { help } = planLiveVideoCandidates;
    assert.match(help.split('\n')[0], /^dy qianchuan plan-live-video-candidates — .+ \(read only\)$/);
    for (const flag of ['--id', '--page-size', '--limit', '--max-pages', '--raw', '--fields', '--format', '--aavid', '--out']) {
        assert.ok(help.includes(flag), `help 包含 ${flag}`);
    }
    assert.match(help, /ndjson/);
    assert.match(help, /usedByOtherPlan/);
    assert.match(help, /createTime/);

    // 校验 plan-live-video-add 与 plan-live-video-common 共享同一组读函数（无重复复制）
    assert.equal(planLiveVideoAdd.VIDEOS_PATH, planLiveVideoCommon.VIDEOS_PATH);
    assert.equal(planLiveVideoAdd.USAGE_PATH, planLiveVideoCommon.USAGE_PATH);
    assert.equal(planLiveVideoAdd.videosQuery, planLiveVideoCommon.videosQuery);
    assert.equal(planLiveVideoAdd.videosPage, planLiveVideoCommon.videosPage);
    assert.equal(planLiveVideoAdd.findVideo, planLiveVideoCommon.findVideo);
    assert.equal(planLiveVideoAdd.readInUse, planLiveVideoCommon.readInUse);
});

test('纯函数：videosQuery 键序保真、parseMaterialUsage 严格校验、sortVideosNewestFirst 默认倒序且稳定', () => {
    assert.deepEqual(
        Object.keys(videosQuery(UID, '')),
        ['cursor', 'userId', 'sortType', 'orderBy', 'field', 'analysisType', 'pageSize'],
    );
    assert.deepEqual(videosQuery(UID, '123', 15), {
        cursor: '123',
        userId: UID,
        sortType: '2',
        orderBy: '2',
        field: 'create_time',
        analysisType: '',
        pageSize: '15',
    });

    const parsedPage = videosPage(ok({ hasMore: false, cursor: '', videoList: [availableVideo(ITEM_1)] }), 'test');
    assert.equal(parsedPage.videos.length, 1);
    assert.equal(parsedPage.hasMore, false);
    assert.throws(() => videosPage(ok({ videoList: [{ itemId: 'bad' }] }), 'test'), /itemId/);

    const usageMap = parseMaterialUsage(ok({ inUseMaterialMap: { [VID_1]: true, [VID_2]: false } }), [VID_1, VID_2, VID_3], 'test');
    assert.equal(usageMap.get(VID_1), true);
    assert.equal(usageMap.get(VID_2), false);
    assert.equal(usageMap.get(VID_3), null);
    assert.throws(() => parseMaterialUsage(ok({ inUseMaterialMap: { [VID_1]: 'yes' } }), [VID_1], 'test'), /true\/false/);

    assert.equal(parseCreateTimeSeconds('1796097600'), 1796097600);
    assert.equal(parseCreateTimeSeconds(0), null);
    assert.equal(parseCreateTimeSeconds('bad'), null);

    const sorted = sortVideosNewestFirst([
        { itemId: 'a', createTime: '1796083200' },
        { itemId: 'b', createTime: null },
        { itemId: 'c', createTime: '1796097600' },
        { itemId: 'd', createTime: '1796097600' },
        { itemId: 'e', createTime: '1796090400' },
    ]);
    assert.deepEqual(sorted.map((v) => v.itemId), ['c', 'd', 'e', 'a', 'b']);

    const row = projectCandidateRow(availableVideo(ITEM_1, { videoId: VID_1, createTime: '1796097600' }), {
        planVideos: { byItemId: new Map(), byVideoId: new Map(), complete: true },
        usageMap: new Map([[VID_1, false]]),
    });
    assert.equal(row.itemId, ITEM_1);
    assert.equal(row.publishTime, '2026-12-01 12:00:00');
    assert.equal(row.inThisPlan, false);
    assert.equal(row.materialInUse, false);
    assert.equal(row.usedByOtherPlan, null);
    assert.equal(row.vertical, true);
    assert.doesNotMatch(JSON.stringify(row), /example\.invalid|x-signature/);
});

test('参数校验在创建 transport 之前拦截并返回退出码 2（0 次请求）', async () => {
    const cases = [
        [[], /--id is required/],
        [['--id', `${LIVE_CUSTOM},${LIVE_NOBID}`], /at most 1|one/i],
        [['--id', 'abc'], /digits/i],
        [['--id', LIVE_CUSTOM, '--page-size', String(PICKER_PAGE_SIZE + 1)], /--page-size must be at most/],
        [['--id', LIVE_CUSTOM, '--limit', '0'], /--limit/],
        [['--id', LIVE_CUSTOM, '--max-pages', '0'], /--max-pages/],
    ];
    for (const [argv, pattern] of cases) {
        const r = await runCli(argv, fresh());
        assert.equal(r.code, 2, argv.join(' '));
        assert.match(r.err, pattern, argv.join(' '));
        assert.equal(r.factory.made, 0, '参数错误不应创建 transport');
        assert.deepEqual(r.seen, []);
    }
});

test('正常读取：串联计划详情、已挂视频、候选视频与素材占用，默认按发布时间倒序且不编造跨计划占用', async () => {
    const state = fresh();
    const r = await runCli(['--id', LIVE_CUSTOM], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, [
        `GET ${DETAIL_PATH}`,
        `POST ${MATERIAL_LIST_PATH}`,
        `GET ${VIDEOS_PATH}`,
        `GET ${USAGE_PATH}`,
    ]);

    // 校验 get-available-video 与 check-ad-material-usage 请求参数保真
    const { aavid, gfversion, ...availQuery } = state.sentAvailable[0];
    assert.deepEqual(availQuery, {
        cursor: '',
        userId: UID,
        sortType: '2',
        orderBy: '2',
        field: 'create_time',
        analysisType: '',
        pageSize: String(PICKER_PAGE_SIZE),
    });
    assert.equal(aavid, AAVID);
    assert.equal(typeof gfversion, 'string');
    assert.equal(state.sentUsages[0].adId, LIVE_CUSTOM);
    assert.equal(state.sentUsages[0].materialObjectIds, `${VID_2},${VID_1},${VID_3}`);

    const res = r.json();
    assert.equal(res.command, 'plan-live-video-candidates');
    assert.equal(res.planId, LIVE_CUSTOM);
    assert.equal(res.plan.awemeId, UID);
    assert.deepEqual(res.orderBy, { field: 'create_time', order: 'desc' });
    assert.equal(res.complete, true);
    assert.equal(res.hasMore, false);
    assert.equal(res.total, 3);
    assert.equal(res.returned, 3);
    assert.deepEqual(res.rows.map((row) => row.itemId), [ITEM_2, ITEM_1, ITEM_3]);

    // 最新未挂视频
    assert.equal(res.rows[0].title, '最新未挂视频');
    assert.equal(res.rows[0].publishTime, '2026-12-01 12:00:00');
    assert.equal(res.rows[0].inThisPlan, false);
    assert.equal(res.rows[0].materialInUse, false);
    assert.equal(res.rows[0].usedByOtherPlan, null);
    assert.equal(res.rows[0].planMaterial, null);
    assert.equal(res.rows[0].vertical, true);

    // 已挂视频
    assert.equal(res.rows[1].inThisPlan, true);
    assert.equal(res.rows[1].materialInUse, true);
    assert.equal(res.rows[1].usedByOtherPlan, null);
    assert.equal(res.rows[1].planMaterial.legoMid, LEGO_1);

    // 横版未挂视频
    assert.equal(res.rows[2].inThisPlan, false);
    assert.equal(res.rows[2].vertical, false);

    assert.deepEqual(res.summary, {
        returned: 3,
        inThisPlan: 1,
        notInThisPlan: 2,
        inThisPlanUnknown: 0,
        materialInUse: 1,
        materialNotInUse: 2,
        materialInUseUnknown: 0,
        usageDiscrepancies: 0,
        vertical: 2,
        nonVertical: 1,
    });
    assert.deepEqual(res.unavailableFields, UNAVAILABLE_FIELDS);
    assert.doesNotMatch(r.out + r.err, /example\.invalid|x-signature/);
    assert.doesNotMatch(r.out + r.err, new RegExp(`${AAVID}|${SHOP}|${OTHER_SHOP}`));
});

test('多页游标翻页（含短页 hasMore: true）、--limit、--max-pages、空列表与重复 ID 判定', async () => {
    // 1. 两页游标翻页（第 1 页仅 2 条但 hasMore: true，验证继续读第 2 页）
    const twoPageState = fresh({
        availablePages: [
            [
                availableVideo(ITEM_2, { videoId: VID_2, createTime: '1796097600' }),
                availableVideo(ITEM_1, { videoId: VID_1, createTime: '1796094000' }),
            ],
            [
                availableVideo(ITEM_3, { videoId: VID_3, createTime: '1796083200' }),
            ],
        ],
    });
    const rTwo = await runCli(['--id', LIVE_CUSTOM], twoPageState);
    assert.equal(rTwo.code, 0, rTwo.err);
    assert.deepEqual(twoPageState.sentAvailable.map((q) => q.cursor), ['', '1']);
    assert.equal(rTwo.json().pages, 2);
    assert.equal(rTwo.json().total, 3);
    assert.equal(rTwo.json().complete, true);
    assert.deepEqual(rTwo.json().rows.map((x) => x.itemId), [ITEM_2, ITEM_1, ITEM_3]);

    // 2. --max-pages 1 截断时 complete: false, total: null, hasMore: true
    const cappedState = fresh({
        availablePages: [
            [availableVideo(ITEM_2, { videoId: VID_2, createTime: '1796097600' })],
            [availableVideo(ITEM_3, { videoId: VID_3, createTime: '1796083200' })],
        ],
    });
    const rCapped = await runCli(['--id', LIVE_CUSTOM, '--max-pages', '1'], cappedState);
    assert.equal(rCapped.code, 0, rCapped.err);
    assert.equal(rCapped.json().complete, false);
    assert.equal(rCapped.json().hasMore, true);
    assert.equal(rCapped.json().total, null);
    assert.equal(rCapped.json().returned, 1);

    // 3. --limit 2 截断且 summary 与 returned 一致
    const rLim = await runCli(['--id', LIVE_CUSTOM, '--limit', '2'], fresh());
    assert.equal(rLim.code, 0, rLim.err);
    assert.equal(rLim.json().returned, 2);
    assert.equal(rLim.json().summary.returned, 2);
    assert.equal(rLim.json().complete, false);

    // 4. 空列表：不发 check-ad-material-usage
    const emptyState = fresh({ availablePages: [[]] });
    const rEmpty = await runCli(['--id', LIVE_CUSTOM], emptyState);
    assert.equal(rEmpty.code, 0, rEmpty.err);
    assert.equal(rEmpty.json().total, 0);
    assert.equal(rEmpty.json().returned, 0);
    assert.equal(rEmpty.json().complete, true);
    assert.deepEqual(rEmpty.json().rows, []);
    assert.equal(emptyState.sentUsages.length, 0);

    // 5. 跨页重复 itemId 标 duplicateIds 且 complete: false
    const dupState = fresh({
        availablePages: [
            [
                availableVideo(ITEM_2, { videoId: VID_2, createTime: '1796097600' }),
                availableVideo(ITEM_1, { videoId: VID_1, createTime: '1796094000' }),
            ],
            [
                availableVideo(ITEM_4, { videoId: VID_4, createTime: '1796086800' }),
                availableVideo(ITEM_1, { videoId: VID_1, createTime: '1796094000' }),
            ],
        ],
    });
    const rDup = await runCli(['--id', LIVE_CUSTOM], dupState);
    assert.equal(rDup.code, 0, rDup.err);
    assert.deepEqual(rDup.json().duplicateIds, [ITEM_1]);
    assert.equal(rDup.json().complete, false);
});

test('边界情形：inThisPlan 与 materialInUse 不一致时标 usageDiscrepancies；已删计划与按 videoId 匹配均如实处理', async () => {
    // 计划列表里某条视频的 AwemeItemId 缺失，但 videoId 一致 → 仍按 videoId 命中 inThisPlan: true；
    // 另一条不在计划活跃列表但 check-ad-material-usage 返回 true → usageDiscrepancies: 1 + note
    const state = fresh({
        planVideoPages: [[planVideoEntry({ legoMid: LEGO_2, itemId: '0', videoId: VID_2 })]],
        inUse: new Set([VID_2, VID_3]),
    });
    const r = await runCli(['--id', LIVE_DELETED], state);
    assert.equal(r.code, 0, r.err);
    const res = r.json();
    const row2 = res.rows.find((x) => x.itemId === ITEM_2);
    const row3 = res.rows.find((x) => x.itemId === ITEM_3);
    assert.equal(row2.inThisPlan, true);
    assert.equal(row2.materialInUse, true);
    assert.equal(row3.inThisPlan, false);
    assert.equal(row3.materialInUse, true);
    assert.equal(row3.usedByOtherPlan, null);
    assert.equal(res.summary.usageDiscrepancies, 1);
    assert.ok(res.notes.some((n) => /reads as deleted/.test(n)));
    assert.ok(res.notes.some((n) => /differed between plan-live-videos/.test(n)));
});

test('计划类型拦截、墙（76）、登出（77）、身份不符（79）与 SCHEMA_MISMATCH 契约', async () => {
    // 推商品计划拦截（不发素材或视频请求）
    const rProd = await runCli(['--id', PRODUCT_PLAN], fresh());
    assert.equal(rProd.code, 1);
    assert.match(rProd.err, /\[NOT_MODELLED\]/);
    assert.deepEqual(rProd.seen, [`GET ${DETAIL_PATH}`]);

    // 乘方直播计划：不再拦截，计划视频改读乘方「素材 → 视频」数据集
    const rOverall = await runCli(['--id', LIVE_OVERALL], fresh());
    assert.doesNotMatch(rOverall.err, /\[NOT_MODELLED\]/);
    const overallLists = rOverall.factory.sent.filter((s) => s.path.endsWith('/material/list-required')).map((s) => JSON.parse(s.body));
    assert.ok(overallLists.length >= 1);
    assert.equal(overallLists[0].DataSetKey, 'overall_roi_promotion_matrial_tab_video_live');

    // 缺抖音号拦截
    const rNoUid = await runCli(['--id', LIVE_CUSTOM], fresh({ bound: {} }));
    assert.equal(rNoUid.code, 1);
    assert.match(rNoUid.err, /\[SCHEMA_MISMATCH\]/);

    // 429 撞墙 → 76
    const rWall = await runCli(['--id', LIVE_CUSTOM], fresh({ availableOverride: raw({ sent: true, status: 429, text: '{}', headerNames: [] }) }));
    assert.equal(rWall.code, 76);

    // 登录失效 → 77
    const rLogin = await runCli(['--id', LIVE_CUSTOM], fresh({ availableOverride: { status_code: 40100, message: '登录信息已失效，请重新登录' } }));
    assert.equal(rLogin.code, 77);
    assert.match(rLogin.err, /SESSION_EXPIRED/);

    // 身份不符 → 79（只发 identity 请求）
    const rId = await runCli(['--id', LIVE_CUSTOM, '--expect-shop-id', OTHER_SHOP], fresh());
    assert.equal(rId.code, 79);
    assert.deepEqual(rId.seen, ['GET /ad/api/v1/account/user/info']);

    // 响应结构异常 → SCHEMA_MISMATCH
    const rBad = await runCli(['--id', LIVE_CUSTOM], fresh({ usageOverride: ok({ inUseMaterialMap: 'not-an-object' }) }));
    assert.equal(rBad.code, 1);
    assert.match(rBad.err, /\[SCHEMA_MISMATCH\]/);
});

test('CLI 列表输出契约：--raw、--fields、--format ndjson 与 --out 私有文件', async () => {
    // --raw 保留平台原始行（含 imageUrl / videoUrl）
    const rRaw = await runCli(['--id', LIVE_CUSTOM, '--raw'], fresh());
    assert.equal(rRaw.code, 0, rRaw.err);
    assert.equal(rRaw.json().rows[0].imageUrl.urlList[0], FAKE_COVER_URL);
    assert.equal(rRaw.json().summary.inThisPlan, 1);

    // --fields + --format ndjson
    const rNd = await runCli(['--id', LIVE_CUSTOM, '--fields', 'itemId,title,publishTime,inThisPlan,usedByOtherPlan', '--format', 'ndjson'], fresh());
    assert.equal(rNd.code, 0, rNd.err);
    const lines = rNd.out.trim().split('\n').map((l) => JSON.parse(l));
    assert.equal(lines.length, 4); // 3 条行 + 1 条 _summary
    assert.deepEqual(Object.keys(lines[0]), ['itemId', 'title', 'publishTime', 'inThisPlan', 'usedByOtherPlan']);
    assert.equal(lines[0].itemId, ITEM_2);
    assert.equal(lines[0].inThisPlan, false);
    assert.equal(lines[0].usedByOtherPlan, null);
    assert.equal(lines[3]._summary.command, 'plan-live-video-candidates');
    assert.equal(lines[3]._summary.returned, 3);

    // --out 写入私有文件（0600）
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-plan-live-video-candidates-'));
    const outFile = path.join(dir, 'result.json');
    try {
        const rOut = await runCli(['--id', LIVE_CUSTOM, '--out', outFile], fresh());
        assert.equal(rOut.code, 0, rOut.err);
        const stat = fs.statSync(outFile);
        assert.equal(stat.mode & 0o777, 0o600);
        const saved = JSON.parse(fs.readFileSync(outFile, 'utf8'));
        assert.equal(saved.command, 'plan-live-video-candidates');
        assert.equal(saved.rows.length, 3);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

// 短页、满页交错的游标列表：四页的行数由 sizes 给出，hasMore 只有末页为 false。itemId / videoId 都是编的。
function mixedPages(sizes) {
    let n = 0;
    return sizes.map((size) => Array.from({ length: size }, () => {
        n += 1;
        const tail = String(n).padStart(3, '0');
        return availableVideo(`7700000000000001${tail}`, { videoId: `v0200fg10000mixed${tail}`, createTime: String(1796097600 - n) });
    }));
}

test('短页与满页交错（hasMore 一直为真）：读到 hasMore 为 false 的那一页才结束，不因上一短页留下的临时总数提前停', async () => {
    for (const sizes of [[25, 30, 30, 5], [30, 25, 30, 5], [30, 30, 30, 5]]) {
        const state = fresh({ availablePages: mixedPages(sizes) });
        const r = await runCli(['--id', LIVE_CUSTOM], state);
        const sum = sizes.reduce((a, b) => a + b, 0);
        assert.equal(r.code, 0, r.err);
        assert.deepEqual(state.sentAvailable.map((q) => q.cursor), ['', '1', '2', '3'], sizes.join('/'));
        assert.deepEqual([r.json().returned, r.json().total, r.json().complete, r.json().hasMore, r.json().pages], [sum, sum, true, false, 4], sizes.join('/'));
    }
    // --max-pages 截断：如实标不完整，total 不编
    const capped = fresh({ availablePages: mixedPages([25, 30, 30, 5]) });
    const rCapped = await runCli(['--id', LIVE_CUSTOM, '--max-pages', '2'], capped);
    assert.equal(rCapped.code, 0, rCapped.err);
    assert.deepEqual(capped.sentAvailable.map((q) => q.cursor), ['', '1']);
    assert.deepEqual([rCapped.json().returned, rCapped.json().total, rCapped.json().complete, rCapped.json().hasMore], [55, null, false, true]);
});

test('游标不前进（平台每页都回同一个 cursor、行不同）：SCHEMA_MISMATCH，只发 2 次，不读到 --max-pages', async () => {
    let n = 0;
    const state = fresh({
        availableOverride: () => {
            n += 1;
            return ok({ hasMore: true, cursor: 'STUCK', videoList: [availableVideo(`770000000000000200${n}`, { videoId: `v0200fg10000stuck00${n}` })] });
        },
    });
    const r = await runCli(['--id', LIVE_CUSTOM], state);
    assert.equal(r.code, 1);
    assert.match(r.err, /SCHEMA_MISMATCH/);
    assert.match(r.err, /cursor repeats one already sent/);
    assert.deepEqual(state.sentAvailable.map((q) => q.cursor), ['', 'STUCK']);
});

test('createTime 是 13 位毫秒时间戳：按无效处理（不换算），时间为 null 且排在有效行之后', () => {
    assert.equal(parseCreateTimeSeconds('1796097600000'), null);
    assert.equal(parseCreateTimeSeconds(1796097600000), null);
    assert.equal(parseCreateTimeSeconds(1796097600), 1796097600);
    const row = projectCandidateRow(availableVideo(ITEM_1, { videoId: VID_1, createTime: '1796097600000' }), {
        planVideos: { byItemId: new Map(), byVideoId: new Map(), complete: true },
        usageMap: new Map([[VID_1, false]]),
    });
    assert.deepEqual([row.createTime, row.publishTime], [null, null]);
    const sorted = sortVideosNewestFirst([{ itemId: 'ms', createTime: '1796097600000' }, { itemId: 's', createTime: '1796083200' }]);
    assert.deepEqual(sorted.map((v) => v.itemId), ['s', 'ms']);
});
