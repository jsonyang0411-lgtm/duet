import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SITE_COMMANDS, main } from '../src/cli.mjs';
import * as planLiveVideos from '../src/commands/qianchuan/plan-live-videos.mjs';
import {
    CAPTURED_METRICS, CREATIVE_TAB_REQ_FROM, DATASET_KEY, DEFAULT_DIMENSIONS, DEFAULT_METRICS, DEFAULT_PAGE_SIZE,
    LIVE_ROOM_CAPTURED_METRICS, LIVE_ROOM_DATASET_KEY, LIVE_ROOM_DIMENSIONS, LIVE_ROOM_METRIC_CATALOG,
    MATERIAL_LIST_PATH, METRIC_CATALOG, ORDER_TYPES, STATUS_FILTERS, UNAVAILABLE_BASIC_METRICS, VIDEO_TYPE_FILTERS,
    parseMetricCell, parseTagList, parseVideoPlayInfo, planLiveRoomBody, planLiveRoomPage, planLiveVideosBody,
    planLiveVideosPage, reconcileBasicCost,
} from '../src/commands/qianchuan/plan-live-videos.mjs';
import { LIST_PATH as LIVE_PLAN_LIST_PATH } from '../src/commands/qianchuan/live-common.mjs';
import { DETAIL_PATH, detailOf, plan } from './qianchuan-plan-helpers.mjs';
import { AAVID, OTHER_SHOP, SHOP, identityAnswer, lostConnection, pageFactory, raw, seenOf } from './qianchuan-write-helpers.mjs';

// 离线测试 `qianchuan plan-live-videos`（只读）：假平台严格模拟 2026-12-02 抓包结构（site_promotion_post_data_video），
// 全部计划 ID、抖音号 ID、素材 ID、视频 ID、标题、经营数字均为编造假数据。

const LIVE_CUSTOM = '1000000000000000401';
const LIVE_NOBID = '1000000000000000402';
const LIVE_OVERALL = '1000000000000000403';
const LIVE_DELETED = '1000000000000000404';
const PRODUCT_PLAN = '1000000000000000405';
const UID = '3500000000000000021';
// 19 位且末三位非 0（超出 Number.MAX_SAFE_INTEGER），验证原始文本提取不会丢失精度
const ITEM_1 = '7700000000000000123';
const ITEM_2 = '7700000000000000456';
const ITEM_3 = '7700000000000000789';
const LEGO_1 = '7800000000000000201';
const LEGO_2 = '7800000000000000202';
const LEGO_3 = '7800000000000000203';
const VID_1 = 'v0200fg10000fake0001';
const VID_2 = 'v0200fg10000fake0002';
const VID_3 = 'v0200fg10000fake0003';
const FAKE_COVER_URL = 'https://example.invalid/signed-cover-never-output?x-orig-sign=secret';
const FAKE_AVATAR_URL = 'https://example.invalid/signed-avatar-never-output?from=999999';
const FAKE_CID = '1900000000000000888';
const FAKE_SHOW_ID = '9988776655';
const FIXED_NOW = Date.parse('2026-12-07T04:00:00Z'); // 北京时间 2026-12-07 12:00:00

function cell(value, valueStr, extra = {}) {
    return { value, valueStr, shortValueStr: valueStr, shortValueUnit: '', ...extra };
}

function defaultMetricsBag(over = {}) {
    return {
        statCostForRoi2: cell(520.5, '520.50'),
        totalPayOrderCountForRoi2: cell(26, '26'),
        totalPayOrderGmvIncludeCouponForRoi2: cell(2860.4, '2,860.40'),
        totalPayOrderGmvForRoi2: cell(2710.0, '2,710.00'),
        totalPrepayAndPayOrderRoi2: cell(5.5, '5.50'),
        totalPrepayAndPaySettleRoi21H: cell(4.62, '4.62'),
        totalOrderSettleAmountForRoi21H: cell(2404.71, '2,404.71'),
        totalOrderSettleCountForRoi21H: cell(22, '22'),
        totalCostPerPayOrderForRoi2: cell(20.02, '20.02'),
        liveShowCountForRoi2V2: cell(15200, '15,200'),
        liveWatchCountForRoi2V2: cell(1840, '1,840'),
        totalRefundOrderGmvForRoi21HRate: cell(12.35, '12.35%'),
        basicStatCostForRoi2V2: cell(310.25, '310.25'),
        additionalDeliveryStatCostForRoi2Assist: cell(210.25, '210.25'),
        additionalDeliveryTotalPayOrderCountForRoi2Assist: cell(10, '10'),
        additionalDeliveryTotalPayOrderGmvIncludeCouponForRoi2Assist: cell(1100.0, '1,100.00'),
        additionalDeliveryTotalPrepayAndPayOrderRoi2Assist: cell(5.23, '5.23'),
        additionalDeliveryTotalPrepayAndPaySettleRoi21HAssist: cell(4.15, '4.15'),
        additionalDeliveryTotalOrderSettleAmountForRoi21HAssist: cell(872.54, '872.54'),
        ...over,
    };
}

function allCapturedMetricsBag(over = {}) {
    const out = {};
    for (const name of CAPTURED_METRICS) {
        const meta = METRIC_CATALOG[name];
        if (meta.caliber === 'overall-roi2') {
            out[meta.key] = cell(0, '-');
        } else if (meta.unit === 'percent') {
            out[meta.key] = cell(0, '0.00%');
        } else if (meta.unit === 'count') {
            out[meta.key] = cell(0, '0');
        } else {
            out[meta.key] = cell(0, '0.00');
        }
    }
    return { ...out, ...over };
}

function videoRow({
    legoMid = LEGO_1,
    itemId = ITEM_1,
    videoId = VID_1,
    title = '测试短视频A',
    duration = 18,
    width = 1080,
    height = 1920,
    statusCode = '1',
    statusText = '投放中',
    videoTypeCode = '2',
    videoTypeText = '自选投放视频',
    showStatus = '1',
    showReason = 'null',
    uploadTime = '2026-12-07 10:00:00',
    createTime = '2026-12-07 09:58:00',
    tags = '["高转化","新品"]',
    metrics = defaultMetricsBag(),
    omitMetrics = false,
    rawPlayInfo = null,
} = {}) {
    const playInfo = rawPlayInfo ?? `{"VideoId":${JSON.stringify(videoId)},"AwemeItemId":${itemId},"CoverImage":{"WebUri":"tos-fake/cover","Height":${height},"Width":${width},"WebUrl":${JSON.stringify(FAKE_COVER_URL)},"Ratio":0.56},"VideoDuration":${duration},"Title":${JSON.stringify(title)},"LegoSource":27,"CreateTime":${JSON.stringify(createTime)}}`;
    const row = {
        dimensions: {
            materialId: { value: legoMid, valueStr: legoMid },
            roi2MaterialStatus: { value: statusCode, valueStr: statusText },
            roi2MaterialVideoType: { value: videoTypeCode, valueStr: videoTypeText },
            roi2MaterialVideoName: { value: title, valueStr: title },
            roi2MaterialVideoPlayInfo: { value: playInfo, valueStr: playInfo },
            materialTagList: { value: tags, valueStr: tags },
            roi2MaterialShowStatus: { value: showStatus, valueStr: showStatus },
            roi2MaterialShowStatusReason: { value: showReason, valueStr: showReason },
            roi2MaterialUploadTime: { value: uploadTime, valueStr: uploadTime },
        },
    };
    if (!omitMetrics) row.metrics = metrics;
    return row;
}

function liveRoomMetricsBag(over = {}) {
    const out = {};
    for (const name of LIVE_ROOM_CAPTURED_METRICS) {
        const meta = LIVE_ROOM_METRIC_CATALOG[name];
        if (meta.caliber === 'overall-roi2') {
            out[meta.key] = cell(0, '-');
        } else if (meta.unit === 'percent') {
            out[meta.key] = cell(0, '0.00%');
        } else if (meta.unit === 'count') {
            out[meta.key] = cell(0, '0');
        } else {
            out[meta.key] = cell(0, '0.00');
        }
    }
    return {
        ...out,
        liveShowCountExcludeVideoForRoi2: cell(42000, '42,000'),
        liveWatchCountExcludeVideoForRoi2: cell(5100, '5,100'),
        liveCvrRateExcludeVideoForRoi2: cell(12.14, '12.14%'),
        totalPrepayAndPaySettleRoi21H: cell(12.5, '12.50'),
        liveConvertRateExcludeVideoForRoi2: cell(1.8, '1.80%'),
        totalPayOrderCountForRoi2Fork: cell(92, '92'),
        totalPayOrderGmvIncludeCouponForRoi2Fork: cell(14500.5, '14,500.50'),
        totalPayOrderGmvRateForRoi2Fork: cell(60.2, '60.20%'),
        statCostForRoi2Fork: cell(1020.4, '1,020.40'),
        costRateForRoi2Fork: cell(40.5, '40.50%'),
        basicStatCostForRoi2V2Fork: cell(640.5, '640.50'),
        totalCostPerPayOrderForRoi2Fork: cell(11.09, '11.09'),
        totalPayOrderGmvForRoi2Fork: cell(14100.0, '14,100.00'),
        liveExcludeVideoEcpmForRoi2: cell(24.3, '24.30'),
        liveExcludeVideoCpcForRoi2: cell(0.2, '0.20'),
        totalOrderSettleAmountForRoi21H: cell(12755.0, '12,755.00'),
        totalOrderSettleCountForRoi21H: cell(81, '81'),
        totalCostPerPayOrderSettleForRoi21H: cell(12.6, '12.60'),
        totalOrderSettleAmountRateForRoi21H: cell(87.96, '87.96%'),
        totalRefundOrderGmvForRoi21HRate: cell(12.04, '12.04%'),
        additionalDeliveryStatCostForRoi2Assist: cell(180.2, '180.20'),
        additionalDeliveryTotalPayOrderCountForRoi2Assist: cell(8, '8'),
        additionalDeliveryTotalPayOrderGmvIncludeCouponForRoi2Assist: cell(1260.0, '1,260.00'),
        additionalDeliveryTotalPrepayAndPayOrderRoi2Assist: cell(6.99, '6.99'),
        additionalDeliveryTotalPayOrderGmvForRoi2Assist: cell(1200.0, '1,200.00'),
        additionalDeliveryTotalOrderSettleAmountForRoi21HAssist: cell(1050.0, '1,050.00'),
        additionalDeliveryTotalPrepayAndPaySettleRoi21HAssist: cell(5.83, '5.83'),
        ...over,
    };
}

function liveRoomRow({
    anchorId = UID,
    cid = FAKE_CID,
    anchorName = '测试直播间账号',
    anchorShowId = FAKE_SHOW_ID,
    metrics = liveRoomMetricsBag(),
    omitMetrics = false,
} = {}) {
    const iconJson = JSON.stringify({ ImageMode: 0, Uri: '168x168/fake', UrlList: [FAKE_AVATAR_URL] });
    const row = {
        dimensions: {
            anchorId: { value: anchorId, valueStr: anchorId },
            roi2304Cid: { value: cid, valueStr: cid },
            roi2MaterialAnchorName: { value: anchorName, valueStr: anchorName },
            roi2MaterialAnchorShowId: { value: anchorShowId, valueStr: anchorShowId },
            roi2MaterialAnchorIcon: { value: iconJson, valueStr: iconJson },
        },
    };
    if (!omitMetrics) row.metrics = metrics;
    return row;
}

function planListAnswer(planId, planInfo, basicCostYuan = 950.75, overallCostYuan = 1540.9) {
    const basicStr = basicCostYuan === null ? '-' : basicCostYuan.toFixed(2);
    const overallStr = overallCostYuan === null ? '-' : overallCostYuan.toFixed(2);
    return {
        status_code: 0,
        message: 'success',
        data: {
            adInfos: [{
                id: planId,
                name: planInfo.name,
                marGoal: planInfo.marGoal,
                smartBidType: planInfo.smartBidType,
                adOptType: 0,
                adDeliveryType: planInfo.adDeliveryType ?? 1,
                budget: planInfo.budget ?? '50000000',
                budgetMode: 0,
                operation: {},
            }],
            adRoomInfoMap: {},
            adStatsMap: {
                [planId]: {
                    metrics: {
                        statCostForRoi2: cell(overallCostYuan ?? 0, overallStr),
                        totalPayOrderCountForRoi2: cell(118, '118'),
                        totalPayOrderGmvIncludeCouponForRoi2: cell(17360.9, '17,360.90'),
                        totalPrepayAndPayOrderRoi2: cell(11.27, '11.27'),
                        totalPrepayAndPaySettleRoi21H: cell(9.84, '9.84'),
                        statCostForRoi2Primary: cell(basicCostYuan ?? 0, basicStr),
                        totalPayOrderCountForRoi2Primary: cell(70, '70'),
                        totalPayOrderGmvIncludeCouponForRoi2Primary: cell(11200.0, '11,200.00'),
                        totalPrepayAndPayOrderRoi2Primary: cell(11.78, '11.78'),
                        totalPrepayAndPaySettleRoi21HPrimary: cell(10.12, '10.12'),
                    },
                },
            },
            pagination: { totalNum: 1 },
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
        pages: [[videoRow()]],
        totalCount: '1',
        paginationTotalNum: undefined,
        totals: undefined,
        listOverride: null,
        liveRoomRows: [liveRoomRow()],
        liveRoomTotalCount: '1',
        liveRoomOverride: null,
        planBasicCostYuan: 950.75,
        planListOverride: null,
        shop: SHOP,
        sentBodies: [],
        liveRoomBodies: [],
        planListBodies: [],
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
            if (body?.DataSetKey === LIVE_ROOM_DATASET_KEY || body?.DataSetKey === 'overall_roi_promotion_matrial_tab_live') {
                state.liveRoomBodies.push({ query: Object.fromEntries(url.searchParams.entries()), body });
                if (typeof state.liveRoomOverride === 'function') return state.liveRoomOverride({ url, body });
                if (state.liveRoomOverride !== null) return state.liveRoomOverride;
                return {
                    status_code: 0,
                    message: 'success',
                    data: {
                        statsData: {
                            rows: state.liveRoomRows,
                            ...(state.liveRoomTotalCount !== undefined ? { totalCount: state.liveRoomTotalCount } : {}),
                        },
                    },
                };
            }
            state.sentBodies.push({ query: Object.fromEntries(url.searchParams.entries()), body });
            if (typeof state.listOverride === 'function') return state.listOverride({ url, body });
            if (state.listOverride !== null) return state.listOverride;
            const offset = body?.PageParams?.Offset ?? 0;
            const limit = body?.PageParams?.Limit ?? DEFAULT_PAGE_SIZE;
            const pageIdx = Math.floor(offset / limit);
            const rows = state.pages[pageIdx] ?? [];
            const statsData = {
                rows,
                ...(state.totalCount !== undefined ? { totalCount: state.totalCount } : {}),
                ...(state.totals !== undefined ? { totals: state.totals } : {}),
            };
            const data = {
                statsData,
                ...(state.paginationTotalNum !== undefined ? { pagination: { totalNum: state.paginationTotalNum } } : {}),
            };
            return { status_code: 0, message: 'success', data };
        }
        if (p === LIVE_PLAN_LIST_PATH) {
            state.planListBodies.push({ query: Object.fromEntries(url.searchParams.entries()), body });
            if (typeof state.planListOverride === 'function') return state.planListOverride({ url, body });
            if (state.planListOverride !== null) return state.planListOverride;
            const id = body?.search_keyword;
            const info = id && Object.hasOwn(state.plans, id) ? state.plans[id] : null;
            if (!info) {
                return { status_code: 0, message: 'success', data: { adInfos: [], adRoomInfoMap: {}, adStatsMap: {}, pagination: { totalNum: 0 } } };
            }
            return planListAnswer(id, info, state.planBasicCostYuan);
        }
        return { status_code: 999, message: `unexpected ${p}` };
    };
}

/** 经由真正的 CLI `main` 与假 transport 跑 `qianchuan plan-live-videos`。 */
async function goCli(argv, state = fresh(), { expectMade = 1, env = {}, now = FIXED_NOW } = {}) {
    const factory = pageFactory(platform(state));
    const out = [];
    const err = [];
    const code = await main(['qianchuan', 'plan-live-videos', ...argv], {
        stdout: { write: (s, cb) => { out.push(s); cb?.(null); return true; } },
        stderr: { write: (s) => { err.push(s); return true; } },
        env: { DY_CDP_ENDPOINT: 'http://127.0.0.1:9', ...env },
        makeTransport: factory.make,
        now: () => now,
    });
    assert.equal(factory.made, expectMade, `transports made (${argv.join(' ')})`);
    assert.equal(factory.closed, factory.made, `transports closed (${argv.join(' ')})`);
    const stdout = out.join('');
    const stderr = err.join('');
    return { code, out: stdout, err: stderr, json: () => JSON.parse(stdout), factory, seen: seenOf(factory), state };
}

const noSecrets = (r) => {
    assert.doesNotMatch(r.out + r.err, new RegExp(`${AAVID}|${SHOP}|${OTHER_SHOP}`));
    assert.equal(r.out.includes(FAKE_COVER_URL), false, 'signed cover URL must never appear in projected output');
    assert.equal(r.out.includes(FAKE_AVATAR_URL), false, 'signed avatar URL must never appear in projected output');
};

test('已注册到 SITE_COMMANDS，且 --help 首行、选项、缺失基础口径说明与只读契约完整', async () => {
    assert.equal(SITE_COMMANDS.qianchuan['plan-live-videos'], planLiveVideos);
    assert.equal(Object.hasOwn(planLiveVideos.options, 'execute'), false, 'read-only command must not take --execute');
    const r = await goCli(['--help'], fresh(), { expectMade: 0 });
    assert.equal(r.code, 0, r.err);
    assert.match(r.out.split('\n')[0], /^dy qianchuan plan-live-videos — .+ \(read only\)$/);
    for (const token of [
        '--id', '--date', '--start', '--end', '--status', '--video-type', '--sort', '--order', '--metrics',
        '--page-size', '--limit', '--max-pages', '--raw', '--fields', '--format', 'ndjson', '--aavid', '--expect-shop-id', '--out',
        MATERIAL_LIST_PATH, DATASET_KEY, LIVE_ROOM_DATASET_KEY, 'liveRoom', 'basicCostCheck',
        'basic_stat_cost_for_roi2_v2', 'basic.payOrderCount', 'unavailableBasicMetrics',
    ]) {
        assert.ok(r.out.includes(token), `help should mention ${token}`);
    }
});

test('纯函数：parseVideoPlayInfo 保留 19 位 AwemeItemId 精度且不泄露封面签名 URL；parseMetricCell 区分真实 0 与 "-"；请求体保真 2026-12-02 抓包键序', () => {
    const rawPlay = `{"VideoId":"${VID_1}","AwemeItemId":${ITEM_1},"CoverImage":{"WebUri":"u","Height":1920,"Width":1080,"WebUrl":"${FAKE_COVER_URL}"},"VideoDuration":22,"Title":"测试标题","CreateTime":"2026-12-07 08:00:00"}`;
    assert.notEqual(String(JSON.parse(rawPlay).AwemeItemId), ITEM_1, 'JSON.parse 本身会舍入该 19 位整数');
    const play = parseVideoPlayInfo(rawPlay, 'test');
    assert.deepEqual(play, {
        videoId: VID_1, awemeItemId: ITEM_1, title: '测试标题', durationSeconds: 22, width: 1080, height: 1920, createTime: '2026-12-07 08:00:00',
    });
    assert.equal(JSON.stringify(play).includes('WebUrl'), false);

    assert.deepEqual(parseTagList('["标签1","标签2"]', 'test'), ['标签1', '标签2']);
    assert.deepEqual(parseTagList('[{"name":"标签A"}]', 'test'), ['标签A']);
    assert.equal(parseTagList('null', 'test'), null);
    assert.equal(parseTagList('', 'test'), null);
    assert.throws(() => parseTagList('{bad', 'test'), /SCHEMA_MISMATCH/);
    assert.throws(() => parseTagList('{"a":1}', 'test'), /SCHEMA_MISMATCH/);

    const costMeta = METRIC_CATALOG.stat_cost_for_roi2;
    assert.deepEqual(parseMetricCell({ value: 0, valueStr: '0.00' }, costMeta, 'at', 'w'), {
        value: 0, valueStr: '0.00', label: '整体消耗', unit: 'yuan', caliber: 'overall', known: true,
    });
    assert.deepEqual(parseMetricCell({ value: 0, valueStr: '-' }, costMeta, 'at', 'w'), {
        value: null, valueStr: '-', label: '整体消耗', unit: 'yuan', caliber: 'overall', known: false,
    });
    assert.deepEqual(parseMetricCell({ value: '128.45', valueStr: '128.45' }, costMeta, 'at', 'w'), {
        value: 128.45, valueStr: '128.45', label: '整体消耗', unit: 'yuan', caliber: 'overall', known: true,
    });
    assert.deepEqual(parseMetricCell({ value: null, valueStr: '100.00' }, costMeta, 'at', 'w'), {
        value: null, valueStr: '100.00', label: '整体消耗', unit: 'yuan', caliber: 'overall', known: false,
    });
    assert.throws(() => parseMetricCell({ value: true, valueStr: '1' }, costMeta, 'at', 'w'), /SCHEMA_MISMATCH/);

    const body = planLiveVideosBody({ awemeId: UID, smartBidType: 0, start: '2026-12-07', end: '2026-12-07', limit: 10, offset: 0 });
    assert.deepEqual(Object.keys(body), ['DataSetKey', 'Metrics', 'Filters', 'StartTime', 'EndTime', 'PageParams', 'OrderBy', 'Dimensions', 'reqFrom']);
    assert.equal(body.DataSetKey, DATASET_KEY);
    assert.deepEqual(body.Dimensions, DEFAULT_DIMENSIONS);
    assert.deepEqual(body.PageParams, { Limit: 10, Offset: 0 });
    assert.deepEqual(body.OrderBy, [{ Type: ORDER_TYPES.desc, Field: 'stat_cost_for_roi2' }]);
    assert.equal(body.reqFrom, CREATIVE_TAB_REQ_FROM);
    assert.deepEqual(body.Filters, {
        ConditionRelationshipType: 1,
        Conditions: [
            { Field: 'query_type', Operator: 7, Values: ['all'] },
            { Field: 'roi2_material_type_v3', Operator: 7, Values: ['1001'] },
            { Field: 'marketing_goal', Operator: 7, Values: ['2'] },
            { Field: 'aggregate_smart_bid_type', Operator: 7, Values: ['0'] },
            { Field: 'roi2_material_status', Operator: 7, Values: [STATUS_FILTERS.ok.code] },
            { Field: 'anchor_id', Operator: 7, Values: [UID] },
            { Field: 'roi2_material_video_type', Operator: 7, Values: [VIDEO_TYPE_FILTERS['without-aigc'].code] },
        ],
    });
});

test('参数校验在创建 transport 之前拦截并返回退出码 2（0 次网络请求）', async () => {
    const cases = [
        [[], /--id is required/],
        [['--id', 'abc'], /digit|not an id/i],
        [['--id', `${LIVE_CUSTOM},${LIVE_NOBID}`], /at most 1|one/i],
        [['--id', LIVE_CUSTOM, '--date', '2026-12-07', '--start', '2026-12-06'], /--date cannot be combined/],
        [['--id', LIVE_CUSTOM, '--date', '2026-12-08'], /--date is after today/],
        [['--id', LIVE_CUSTOM, '--end', '2026-12-08'], /--end is after today/],
        [['--id', LIVE_CUSTOM, '--start', '2026-12-07', '--end', '2026-12-06'], /--start is after --end/],
        [['--id', LIVE_CUSTOM, '--date', '2026-13-40'], /--date must be a date/],
        [['--id', LIVE_CUSTOM, '--status', 'bogus'], /--status must be one of/],
        [['--id', LIVE_CUSTOM, '--video-type', 'bogus'], /--video-type must be one of/],
        [['--id', LIVE_CUSTOM, '--order', 'up'], /--order must be one of/],
        [['--id', LIVE_CUSTOM, '--metrics', ''], /--metrics needs/],
        [['--id', LIVE_CUSTOM, '--metrics', 'all,stat_cost_for_roi2'], /--metrics all stands alone/],
        [['--id', LIVE_CUSTOM, '--metrics', 'stat_cost_for_roi2,stat_cost_for_roi2'], /twice/],
        [['--id', LIVE_CUSTOM, '--metrics', 'basic_pay_order_count_for_roi2'], /only basic_stat_cost_for_roi2_v2 exists for basic caliber/],
        [['--id', LIVE_CUSTOM, '--metrics', 'stat_cost_for_roi2_primary'], /unknown metric stat_cost_for_roi2_primary/],
        [['--id', LIVE_CUSTOM, '--metrics', 'basic_stat_cost_for_roi2_v2', '--sort', 'stat_cost_for_roi2'], /--sort must be one of the requested metrics/],
        [['--id', LIVE_CUSTOM, '--page-size', '101'], /--page-size must be at most 100/],
        [['--id', LIVE_CUSTOM, '--page-size', '0'], /--page-size/],
        [['--id', LIVE_CUSTOM, '--aavid', 'bad'], /--aavid/],
    ];
    for (const [argv, pattern] of cases) {
        const r = await goCli(argv, fresh(), { expectMade: 0 });
        assert.equal(r.code, 2, argv.join(' '));
        assert.match(r.err, pattern, argv.join(' '));
        assert.deepEqual(r.seen, []);
    }
});

test('正常读取：整体/基础/调控三口径解析、1:1 单位准确、不编造缺失基础成交与 ROI 并在结果顶层写明', async () => {
    const state = fresh({ totals: defaultMetricsBag() });
    const r = await goCli(['--id', LIVE_CUSTOM], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, [
        `GET ${DETAIL_PATH}`,
        `POST ${MATERIAL_LIST_PATH}`,
        `POST ${MATERIAL_LIST_PATH}`,
        `POST ${LIVE_PLAN_LIST_PATH}`,
    ]);
    assert.equal(state.sentBodies[0].query.reqFrom, CREATIVE_TAB_REQ_FROM);
    assert.equal(state.sentBodies[0].query.aavid, AAVID);
    assert.equal(state.sentBodies[0].body.StartTime, '2026-12-07 00:00:00');
    assert.equal(state.sentBodies[0].body.EndTime, '2026-12-07 23:59:59');
    assert.deepEqual(state.sentBodies[0].body.Metrics, DEFAULT_METRICS);
    assert.equal(state.liveRoomBodies.length, 1);
    assert.equal(state.liveRoomBodies[0].body.DataSetKey, LIVE_ROOM_DATASET_KEY);
    assert.equal(state.planListBodies.length, 1);
    assert.equal(state.planListBodies[0].body.search_keyword, LIVE_CUSTOM);

    const res = r.json();
    assert.equal(res.site, 'qianchuan');
    assert.equal(res.command, 'plan-live-videos');
    assert.equal(res.planId, LIVE_CUSTOM);
    assert.equal(res.plan.awemeId, UID);
    assert.equal(res.dataSetKey, DATASET_KEY);
    assert.equal(res.total, 1);
    assert.equal(res.totalReported, true);
    assert.equal(res.totalSource, 'statsData.totalCount');
    assert.equal(res.returned, 1);
    assert.equal(res.complete, true);
    assert.equal(res.rowsWithUnknownMetrics, 0);

    // 顶层明确列出缺失的 4 项基础指标
    assert.deepEqual(res.caliberSummary.basic.available, ['costYuan']);
    assert.deepEqual(res.caliberSummary.basic.missing, ['payOrderCount', 'payOrderGmvYuan', 'payRoi', 'netRoi']);
    assert.deepEqual(res.unavailableBasicMetrics.map((m) => m.field), [
        'basic.payOrderCount', 'basic.payOrderGmvYuan', 'basic.payRoi', 'basic.netRoi',
    ]);
    assert.deepEqual(res.unavailableBasicMetrics, UNAVAILABLE_BASIC_METRICS);

    const [row] = res.rows;
    assert.equal(row.materialId, LEGO_1);
    assert.equal(row.legoMid, LEGO_1);
    assert.equal(row.itemId, ITEM_1);
    assert.equal(row.videoId, VID_1);
    assert.equal(row.title, '测试短视频A');
    assert.equal(row.durationSeconds, 18);
    assert.equal(row.width, 1080);
    assert.equal(row.height, 1920);
    assert.deepEqual(row.status, { code: '1', text: '投放中' });
    assert.deepEqual(row.videoType, { code: 2, text: '自选投放视频' });
    assert.equal(row.showStatus, '1');
    assert.equal(row.showStatusReason, null);
    assert.deepEqual(row.tags, ['高转化', '新品']);

    // 整体口径（直接为元 / 笔 / ROI / 百分数，不做 1/100000 缩放）
    assert.deepEqual(row.overall, {
        costYuan: 520.5,
        payOrderCount: 26,
        payOrderGmvYuan: 2860.4,
        payOrderGmvDirectYuan: 2710,
        payRoi: 5.5,
        netRoi: 4.62,
        netOrderAmountYuan: 2404.71,
        netOrderCount: 22,
        costPerPayOrderYuan: 20.02,
        liveShowCount: 15200,
        liveWatchCount: 1840,
        refundRatePercent: 12.35,
    });
    // 基础口径：仅 costYuan 来自 basic_stat_cost_for_roi2_v2；绝不用 overall - assist 反推成交单数(26-10=16)或成交额
    assert.deepEqual(row.basic, {
        costYuan: 310.25,
        payOrderCount: null,
        payOrderGmvYuan: null,
        payRoi: null,
        netRoi: null,
    });
    // 调控/追投口径独立输出
    assert.deepEqual(row.assist, {
        costYuan: 210.25,
        payOrderCount: 10,
        payOrderGmvYuan: 1100,
        payRoi: 5.23,
        netRoi: 4.15,
        netOrderAmountYuan: 872.54,
    });
    assert.equal(row.metricsUnknown, undefined);

    // totals 汇总行也保持同样规则（不编造基础成交）
    assert.equal(res.totals.overall.costYuan, 520.5);
    assert.deepEqual(res.totals.basic, { costYuan: 310.25, payOrderCount: null, payOrderGmvYuan: null, payRoi: null, netRoi: null });

    // 直播间画面行（liveRoom）对齐 overall / basic / assist，不输出签名头像 URL，payRoi 恒为 null
    assert.equal(res.liveRoomDataSetKey, LIVE_ROOM_DATASET_KEY);
    assert.equal(res.liveRoom.rowType, 'live-room');
    assert.equal(res.liveRoom.anchorId, UID);
    assert.equal(res.liveRoom.cid, FAKE_CID);
    assert.equal(res.liveRoom.anchorName, '测试直播间账号');
    assert.equal(res.liveRoom.anchorShowId, FAKE_SHOW_ID);
    assert.deepEqual(res.liveRoom.overall, {
        costYuan: 1020.4,
        payOrderCount: 92,
        payOrderGmvYuan: 14500.5,
        payOrderGmvDirectYuan: 14100,
        payRoi: null,
        netRoi: 12.5,
        netOrderAmountYuan: 12755,
        netOrderCount: 81,
        costPerPayOrderYuan: 11.09,
        liveShowCount: 42000,
        liveWatchCount: 5100,
        refundRatePercent: 12.04,
    });
    assert.deepEqual(res.liveRoom.basic, {
        costYuan: 640.5,
        payOrderCount: null,
        payOrderGmvYuan: null,
        payRoi: null,
        netRoi: null,
    });
    assert.deepEqual(res.liveRoom.assist, {
        costYuan: 180.2,
        payOrderCount: 8,
        payOrderGmvYuan: 1260,
        payRoi: 6.99,
        netRoi: 5.83,
        netOrderAmountYuan: 1050,
    });

    // 基础消耗核对：视频(310.25) + 画面(640.50) = 950.75 vs 大计划(950.75) → 差额 0
    assert.deepEqual(res.basicCostCheck, {
        videosBasicCostYuan: 310.25,
        videosBasicCostSource: 'totals',
        liveRoomBasicCostYuan: 640.5,
        liveRoomRowCount: 1,
        combinedBasicCostYuan: 950.75,
        planBasicCostYuan: 950.75,
        diffYuan: 0,
        diffFormula: 'combinedBasicCostYuan - planBasicCostYuan',
        source: `POST ${LIVE_PLAN_LIST_PATH} (site_promotion_list, stat_cost_for_roi2_primary)`,
    });
    noSecrets(r);
});

test('基础消耗缺失 / "-" / 整行缺 metrics 时的处理：绝不补 0，标出 metricsUnknown 与 note', async () => {
    // 1. basic_stat_cost_for_roi2_v2 缺失（响应省略该键，无多余未知键）
    const withoutBasic = defaultMetricsBag();
    delete withoutBasic.basicStatCostForRoi2V2;
    const r1 = await goCli(['--id', LIVE_CUSTOM], fresh({ pages: [[videoRow({ metrics: withoutBasic })]] }));
    assert.equal(r1.code, 0, r1.err);
    const row1 = r1.json().rows[0];
    assert.equal(row1.basic.costYuan, null);
    assert.equal(row1.metrics.basic_stat_cost_for_roi2_v2.known, false);
    assert.equal(row1.metrics.basic_stat_cost_for_roi2_v2.value, null);
    assert.deepEqual(row1.metricsUnknown, ['basic_stat_cost_for_roi2_v2']);
    assert.equal(r1.json().rowsWithUnknownMetrics, 1);

    // 2. basic_stat_cost_for_roi2_v2 返回 "-"（带 value: 0，但 "-" 代表无值）与真实 0（"0.00"）区分开
    const dashBasic = defaultMetricsBag({
        basicStatCostForRoi2V2: cell(0, '-'),
        statCostForRoi2: cell(0, '0.00'),
        totalPayOrderCountForRoi2: cell(0, '0'),
    });
    const r2 = await goCli(['--id', LIVE_CUSTOM], fresh({ pages: [[videoRow({ metrics: dashBasic })]] }));
    assert.equal(r2.code, 0, r2.err);
    const row2 = r2.json().rows[0];
    assert.equal(row2.basic.costYuan, null);
    assert.equal(row2.metrics.basic_stat_cost_for_roi2_v2.valueStr, '-');
    assert.equal(row2.metrics.basic_stat_cost_for_roi2_v2.known, false);
    assert.equal(row2.overall.costYuan, 0, '真实零值 "0.00" 保持 0');
    assert.equal(row2.overall.payOrderCount, 0, '真实零值 "0" 保持 0');
    assert.deepEqual(row2.metricsUnknown, ['basic_stat_cost_for_roi2_v2']);

    // 3. basic_stat_cost_for_roi2_v2 为显式 null
    const nullBasic = defaultMetricsBag({ basicStatCostForRoi2V2: null });
    const rNull = await goCli(['--id', LIVE_CUSTOM], fresh({ pages: [[videoRow({ metrics: nullBasic })]] }));
    assert.equal(rNull.code, 0, rNull.err);
    assert.equal(rNull.json().rows[0].basic.costYuan, null);
    assert.equal(rNull.json().rows[0].metrics.basic_stat_cost_for_roi2_v2.known, false);
    assert.deepEqual(rNull.json().rows[0].metricsUnknown, ['basic_stat_cost_for_roi2_v2']);

    // 4. 整行缺少 metrics 对象
    const r3 = await goCli(['--id', LIVE_CUSTOM], fresh({ pages: [[videoRow({ omitMetrics: true })]] }));
    assert.equal(r3.code, 0, r3.err);
    const row3 = r3.json().rows[0];
    assert.equal(row3.overall.costYuan, null);
    assert.equal(row3.basic.costYuan, null);
    assert.equal(row3.assist.costYuan, null);
    assert.equal(row3.metricsUnknown.length, DEFAULT_METRICS.length);
    assert.ok(r3.json().notes.some((n) => /carried no metrics object/.test(n)));
});

test('多页分页：Offset/Limit 推进、支持 totalCount / pagination.totalNum / 无 total 短页结束、--limit / --max-pages、重复 ID 与超总数', async () => {
    const p1 = [
        videoRow({ legoMid: LEGO_1, itemId: ITEM_1, videoId: VID_1, title: '视频1' }),
        videoRow({ legoMid: LEGO_2, itemId: ITEM_2, videoId: VID_2, title: '视频2' }),
    ];
    const p2 = [
        videoRow({ legoMid: LEGO_3, itemId: ITEM_3, videoId: VID_3, title: '视频3' }),
    ];

    // 1. 正常两页（statsData.totalCount = "3"）
    const st1 = fresh({ pages: [p1, p2], totalCount: '3' });
    const r1 = await goCli(['--id', LIVE_CUSTOM, '--page-size', '2'], st1);
    assert.equal(r1.code, 0, r1.err);
    assert.deepEqual(st1.sentBodies.map((s) => s.body.PageParams), [{ Limit: 2, Offset: 0 }, { Limit: 2, Offset: 2 }]);
    assert.deepEqual(r1.json().rows.map((x) => x.materialId), [LEGO_1, LEGO_2, LEGO_3]);
    assert.equal(r1.json().total, 3);
    assert.equal(r1.json().pages, 2);
    assert.equal(r1.json().complete, true);

    // 2. 无 totalCount、使用 pagination.totalNum
    const st2 = fresh({ pages: [p1, p2], totalCount: undefined, paginationTotalNum: 3 });
    const r2 = await goCli(['--id', LIVE_CUSTOM, '--page-size', '2'], st2);
    assert.equal(r2.code, 0, r2.err);
    assert.equal(r2.json().total, 3);
    assert.equal(r2.json().totalSource, 'pagination.totalNum');
    assert.equal(r2.json().complete, true);

    // 3. 完全不带 total：按短页（p2.length < 2）结束并给出 note
    const st3 = fresh({ pages: [p1, p2], totalCount: undefined, paginationTotalNum: undefined });
    const r3 = await goCli(['--id', LIVE_CUSTOM, '--page-size', '2'], st3);
    assert.equal(r3.code, 0, r3.err);
    assert.equal(r3.json().total, null);
    assert.equal(r3.json().totalReported, false);
    assert.equal(r3.json().returned, 3);
    assert.equal(r3.json().complete, true);
    assert.ok(r3.json().notes.some((n) => /carried no totalCount or pagination\.totalNum/.test(n)));

    // 4. --limit 2 只读 1 页且 complete: false（总数 3）
    const st4 = fresh({ pages: [p1, p2], totalCount: '3' });
    const r4 = await goCli(['--id', LIVE_CUSTOM, '--page-size', '2', '--limit', '2'], st4);
    assert.equal(r4.code, 0, r4.err);
    assert.equal(r4.json().returned, 2);
    assert.equal(r4.json().pages, 1);
    assert.equal(r4.json().complete, false);

    // 5. --max-pages 1 截断
    const st5 = fresh({ pages: [p1, p2], totalCount: '3' });
    const r5 = await goCli(['--id', LIVE_CUSTOM, '--page-size', '2', '--max-pages', '1'], st5);
    assert.equal(r5.code, 0, r5.err);
    assert.equal(r5.json().returned, 2);
    assert.equal(r5.json().complete, false);

    // 6. 跨页重复 materialId → duplicateIds 且 complete: false
    const st6 = fresh({ pages: [p1, [p1[1]]], totalCount: '3' });
    const r6 = await goCli(['--id', LIVE_CUSTOM, '--page-size', '2'], st6);
    assert.equal(r6.code, 0, r6.err);
    assert.deepEqual(r6.json().duplicateIds, [LEGO_2]);
    assert.equal(r6.json().complete, false);

    // 7. 返回行数大于平台报告的 total → totalExceeded 且 complete: false
    const st7 = fresh({ pages: [p1], totalCount: '1' });
    const r7 = await goCli(['--id', LIVE_CUSTOM, '--page-size', '2'], st7);
    assert.equal(r7.code, 0, r7.err);
    assert.deepEqual(r7.json().totalExceeded, { reported: 1, returned: 2 });
    assert.equal(r7.json().complete, false);
});

test('筛选、时间窗口、排序、--metrics all 与放量/已删直播计划支持', async () => {
    // 1. 放量计划 + --start/--end + --status all + --video-type self-selected + --metrics all + --sort + --order asc
    const st1 = fresh({ pages: [[videoRow({ metrics: allCapturedMetricsBag({ basicStatCostForRoi2V2: cell(88.8, '88.80') }) })]], totalCount: '1' });
    const r1 = await goCli([
        '--id', LIVE_NOBID,
        '--start', '2026-12-01', '--end', '2026-12-06',
        '--status', 'all', '--video-type', 'self-selected',
        '--metrics', 'all', '--sort', 'live_show_count_for_roi2_v2', '--order', 'asc',
    ], st1);
    assert.equal(r1.code, 0, r1.err);
    const req1 = st1.sentBodies[0].body;
    assert.equal(req1.Metrics.length, 40);
    assert.equal(req1.StartTime, '2026-12-01 00:00:00');
    assert.equal(req1.EndTime, '2026-12-06 23:59:59');
    assert.deepEqual(req1.OrderBy, [{ Type: 1, Field: 'live_show_count_for_roi2_v2' }]);
    const condMap = Object.fromEntries(req1.Filters.Conditions.map((c) => [c.Field, c.Values]));
    assert.deepEqual(condMap.aggregate_smart_bid_type, ['7']);
    assert.deepEqual(condMap.roi2_material_status, ['0']);
    assert.deepEqual(condMap.roi2_material_video_type, ['2']);
    const row1 = r1.json().rows[0];
    assert.equal(row1.basic.costYuan, 88.8);
    // 3 项乘方指标在全域计划上返回 "-"，应为 null 且计入 metricsUnknown
    assert.equal(row1.metrics.stat_cost_for_overall_roi2.value, null);
    assert.equal(row1.metrics.stat_cost_for_overall_roi2.known, false);

    // 2. 自定义只查 basic_stat_cost_for_roi2_v2 时，默认排序自动落到所选第一项指标
    const st2 = fresh({ pages: [[videoRow({ metrics: { basicStatCostForRoi2V2: cell(55.5, '55.50') } })]], totalCount: '1' });
    const r2 = await goCli(['--id', LIVE_CUSTOM, '--date', '2026-12-05', '--metrics', 'basic_stat_cost_for_roi2_v2'], st2);
    assert.equal(r2.code, 0, r2.err);
    assert.deepEqual(st2.sentBodies[0].body.OrderBy, [{ Type: 2, Field: 'basic_stat_cost_for_roi2_v2' }]);
    assert.equal(st2.sentBodies[0].body.StartTime, '2026-12-05 00:00:00');
    assert.equal(r2.json().rows[0].basic.costYuan, 55.5);
    assert.equal(r2.json().rows[0].overall.costYuan, null);

    // 3. 已删计划仍可查询历史数据并输出 note
    const r3 = await goCli(['--id', LIVE_DELETED], fresh());
    assert.equal(r3.code, 0, r3.err);
    assert.equal(r3.json().plan.deleted, true);
    assert.ok(r3.json().notes.some((n) => /reads as deleted/.test(n)));
});

test('空列表：rows: [] 与 省略 rows 且 totalCount "0" 均为正常空结果', async () => {
    const r1 = await goCli(['--id', LIVE_CUSTOM], fresh({ pages: [[]], totalCount: '0' }));
    assert.equal(r1.code, 0, r1.err);
    assert.deepEqual(r1.json().rows, []);
    assert.equal(r1.json().total, 0);
    assert.equal(r1.json().complete, true);

    const r2 = await goCli(['--id', LIVE_CUSTOM], fresh({
        listOverride: { status_code: 0, message: 'success', data: { statsData: { totalCount: '0' } } },
    }));
    assert.equal(r2.code, 0, r2.err);
    assert.deepEqual(r2.json().rows, []);
    assert.equal(r2.json().total, 0);
    assert.equal(r2.json().complete, true);
});

test('计划类型拦截、错误响应、墙/登出/身份不符与 SCHEMA_MISMATCH 契约', async () => {
    // 非推直播间计划 → NOT_MODELLED，绝不发 material/list-required
    const prod = await goCli(['--id', PRODUCT_PLAN], fresh());
    assert.equal(prod.code, 1);
    assert.match(prod.err, /NOT_MODELLED.*not a 推直播间 plan/);
    assert.deepEqual(prod.seen, [`GET ${DETAIL_PATH}`]);

    // 乘方直播计划 → 视频读乘方「素材 → 视频」、画面读乘方「素材 → 直播间画面」（2026-12-15 实抓），各 14 项指标；不做基础消耗对账
    const asked = [];
    const overallRoomRow = liveRoomRow({
        metrics: {
            statCostForOverallRoi2: cell(0, '-'),
            totalPrepayAndPaySettleOverallRoi21H: cell(0, '-'),
            totalCostPerPayOrderSettleForOverallRoi21H: cell(0, '-'),
            totalOrderSettleAmountForRoi21H: cell(3156.15, '3,156.15'),
            statCostForRoi2Fork: cell(264.58, '264.58'),
            totalOrderSettleCountForRoi21H: cell(13, '13'),
            totalOrderRealSettleAmountForRoi21H: cell(2977.83, '2,977.83'),
            totalOrderSettleAmountRateForRoi21H: cell(84.96, '84.96%'),
            totalRefundOrderGmvForRoi21HRate: cell(15.04, '15.04%'),
            totalPayOrderGmvIncludeCouponForRoi2Fork: cell(3714.8, '3,714.80'),
            totalPayOrderGmvForRoi2Fork: cell(3491.02, '3,491.02'),
            additionalDeliveryStatCostForOverallRoi2Assist: cell(0, '-'),
            additionalDeliveryTotalPrepayAndPaySettleOverallRoi21HAssist: cell(0, '-'),
            additionalDeliveryTotalCostPerPayOrderSettleForOverallRoi21HAssist: cell(0, '-'),
        },
    });
    const overall = await goCli(['--id', LIVE_OVERALL], fresh({
        listOverride: ({ body }) => { asked.push(body); return { status_code: 0, message: 'success', data: { statsData: { rows: [], totalCount: 0 } } }; },
        liveRoomRows: [overallRoomRow],
    }));
    assert.equal(overall.code, 0, overall.err);
    assert.equal(asked.length, 1);
    assert.equal(asked[0].DataSetKey, 'overall_roi_promotion_matrial_tab_video_live');
    assert.equal(asked[0].Metrics.length, 14);
    assert.deepEqual(asked[0].OrderBy, [{ Type: 2, Field: 'stat_cost_for_overall_roi2' }]);
    assert.equal(overall.json().dataSetKey, 'overall_roi_promotion_matrial_tab_video_live');
    assert.ok(overall.json().basicCostCheck.skipped);
    assert.equal(overall.state.liveRoomBodies.length, 1);
    const roomBody = overall.state.liveRoomBodies[0].body;
    assert.equal(roomBody.DataSetKey, 'overall_roi_promotion_matrial_tab_live');
    assert.deepEqual(roomBody.Metrics, [...planLiveVideos.OVERALL_LIVE_ROOM_METRICS]);
    assert.equal(roomBody.Metrics.length, 14);
    assert.deepEqual(roomBody.Filters.Conditions.find((c) => c.Field === 'roi2_material_type_v3').Values, ['4']);
    assert.deepEqual(roomBody.Filters.Conditions.find((c) => c.Field === 'aggregate_aid').Values, [LIVE_OVERALL]);
    assert.equal(overall.json().liveRoomDataSetKey, 'overall_roi_promotion_matrial_tab_live');
    const room = overall.json().liveRoom;
    assert.equal(room.rowType, 'live-room');
    assert.equal(room.overall.costYuan, 264.58);
    assert.equal(room.overall.payOrderGmvYuan, 3714.8);
    assert.equal(room.overall.netOrderCount, 13);
    assert.equal(room.overall.payRoi, null);
    assert.equal(room.basic.costYuan, null);
    assert.equal(room.metrics.total_order_real_settle_amount_for_roi2_1h.value, 2977.83);
    assert.equal(room.metrics.stat_cost_for_overall_roi2.value, null);

    // 计划缺少抖音号 boundUser[0].id → SCHEMA_MISMATCH
    const noAweme = await goCli(['--id', LIVE_CUSTOM], fresh({ bound: {} }));
    assert.equal(noAweme.code, 1);
    assert.match(noAweme.err, /SCHEMA_MISMATCH.*anchor_id/);

    // 平台业务错误 → PLATFORM_ERROR
    const refused = await goCli(['--id', LIVE_CUSTOM], fresh({ listOverride: { status_code: 40001, message: '无权限查询' } }));
    assert.equal(refused.code, 1);
    assert.match(refused.err, /PLATFORM_ERROR/);

    // 429 限流墙 → 退出 76
    const wall = await goCli(['--id', LIVE_CUSTOM], fresh({ listOverride: () => raw({ sent: true, status: 429, text: '{}', headerNames: [] }) }));
    assert.equal(wall.code, 76);
    assert.match(wall.err, /RISK_CONTROL/);

    // 登录失效 → 退出 77
    const expired = await goCli(['--id', LIVE_CUSTOM], fresh({ listOverride: { status_code: 40100, message: '登录信息已失效，请重新登录' } }));
    assert.equal(expired.code, 77);
    assert.match(expired.err, /SESSION_EXPIRED/);

    // 身份不符 → 退出 79，不发任何业务请求
    const mismatchShop = await goCli(['--id', LIVE_CUSTOM, '--expect-shop-id', OTHER_SHOP], fresh());
    assert.equal(mismatchShop.code, 79);
    assert.deepEqual(mismatchShop.seen, ['GET /ad/api/v1/account/user/info']);
    noSecrets(mismatchShop);

    // 各类 SCHEMA_MISMATCH
    const badAnswers = [
        ['缺 statsData', { status_code: 0, message: 'success', data: {} }],
        ['缺 rows 且无 total 0', { status_code: 0, message: 'success', data: { statsData: {} } }],
        ['rows 为对象', { status_code: 0, message: 'success', data: { statsData: { rows: {} } } }],
        ['total > 0 但 rows 空', { status_code: 0, message: 'success', data: { statsData: { rows: [], totalCount: '3' } } }],
        ['行缺 materialId', { status_code: 0, message: 'success', data: { statsData: { rows: [{ dimensions: {} }] } } }],
        ['playInfo 非合法 JSON', { status_code: 0, message: 'success', data: { statsData: { rows: [videoRow({ rawPlayInfo: '{bad' })] } } }],
        ['指标键改名', { status_code: 0, message: 'success', data: { statsData: { rows: [videoRow({ metrics: { renamedCostKey: cell(10, '10.00') } })] } } }],
    ];
    for (const [label, ans] of badAnswers) {
        const r = await goCli(['--id', LIVE_CUSTOM], fresh({ listOverride: ans }));
        assert.equal(r.code, 1, label);
        assert.match(r.err, /SCHEMA_MISMATCH/, label);
    }

    // planLiveVideosPage 单测：非法 totalCount 触发 SCHEMA_MISMATCH
    assert.throws(
        () => planLiveVideosPage({ data: { statsData: { rows: [], totalCount: 'abc' } } }, DEFAULT_METRICS.map((n) => METRIC_CATALOG[n]), 'w'),
        /SCHEMA_MISMATCH.*totalCount/,
    );
});

test('CLI 列表输出契约：--raw、--fields、--format ndjson 与 --out 私有文件离线全流程', async () => {
    const p1 = [
        videoRow({ legoMid: LEGO_1, itemId: ITEM_1, videoId: VID_1, title: '视频一' }),
        videoRow({ legoMid: LEGO_2, itemId: ITEM_2, videoId: VID_2, title: '视频二' }),
    ];

    // 1. --raw 保留原始行与 totals
    const rRaw = await goCli(['--id', LIVE_CUSTOM, '--raw'], fresh({ pages: [p1], totalCount: '2', totals: defaultMetricsBag() }));
    assert.equal(rRaw.code, 0, rRaw.err);
    assert.equal(rRaw.json().rows[0].dimensions.materialId.value, LEGO_1);
    assert.equal(rRaw.json().totals.statCostForRoi2.value, 520.5);

    // 2. --fields 点路径投影
    const rFields = await goCli(['--id', LIVE_CUSTOM, '--fields', 'materialId,itemId,overall.costYuan,basic.costYuan,basic.payOrderCount'], fresh({ pages: [p1], totalCount: '2' }));
    assert.equal(rFields.code, 0, rFields.err);
    assert.deepEqual(rFields.json().fields, ['materialId', 'itemId', 'overall.costYuan', 'basic.costYuan', 'basic.payOrderCount']);
    assert.deepEqual(rFields.json().rows[0], {
        materialId: LEGO_1,
        itemId: ITEM_1,
        'overall.costYuan': 520.5,
        'basic.costYuan': 310.25,
        'basic.payOrderCount': null,
    });

    // 3. --format ndjson 流式输出，无 NDJSON_ROWS_NOT_IN_RESULT 警告
    const rNdjson = await goCli(['--id', LIVE_CUSTOM, '--format', 'ndjson', '--fields', 'materialId,overall.payRoi,basic.costYuan'], fresh({ pages: [p1], totalCount: '2' }));
    assert.equal(rNdjson.code, 0, rNdjson.err);
    assert.doesNotMatch(rNdjson.err, /NDJSON_ROWS_NOT_IN_RESULT/);
    const lines = rNdjson.out.trim().split('\n').map((l) => JSON.parse(l));
    assert.equal(lines.length, 3);
    assert.deepEqual(lines[0], { materialId: LEGO_1, 'overall.payRoi': 5.5, 'basic.costYuan': 310.25 });
    assert.deepEqual(lines[1], { materialId: LEGO_2, 'overall.payRoi': 5.5, 'basic.costYuan': 310.25 });
    assert.equal(lines[2]._summary.command, 'plan-live-videos');
    assert.equal(lines[2]._summary.returned, 2);
    assert.equal(lines[2]._summary.complete, true);
    assert.equal(lines[2]._summary.unavailableBasicMetrics.length, 4);

    // 4. --out 写入 JSON 文件
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-plan-live-videos-'));
    const outFile = path.join(dir, 'videos.json');
    try {
        const rOut = await goCli(['--id', LIVE_CUSTOM, '--out', outFile], fresh({ pages: [p1], totalCount: '2' }));
        assert.equal(rOut.code, 0, rOut.err);
        const saved = JSON.parse(fs.readFileSync(outFile, 'utf8'));
        assert.equal(saved.command, 'plan-live-videos');
        assert.equal(saved.rows.length, 2);
        assert.equal(saved.liveRoom.rowType, 'live-room');
        assert.equal(saved.basicCostCheck.videosBasicCostSource, 'rows-sum');
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('直播间画面请求体保真、基础消耗核对边界（差额非 0、无画面行、列表不完整、大计划失败降级与 76/77 穿透）', async () => {
    // 1. planLiveRoomBody 严格保真 2026-12-08 抓包键名、键序（无 OrderBy）、42 项指标与 5 项维度
    const roomBody = planLiveRoomBody({ planId: LIVE_CUSTOM, awemeId: UID, smartBidType: 0, start: '2026-12-07', end: '2026-12-07' });
    assert.deepEqual(Object.keys(roomBody), ['DataSetKey', 'Metrics', 'Filters', 'StartTime', 'EndTime', 'PageParams', 'Dimensions', 'reqFrom']);
    assert.equal(roomBody.DataSetKey, LIVE_ROOM_DATASET_KEY);
    assert.equal(roomBody.Metrics.length, 42);
    assert.deepEqual(roomBody.Metrics, LIVE_ROOM_CAPTURED_METRICS);
    assert.deepEqual(roomBody.Dimensions, LIVE_ROOM_DIMENSIONS);
    assert.deepEqual(roomBody.PageParams, { Limit: 10, Offset: 0 });
    assert.deepEqual(roomBody.Filters, {
        ConditionRelationshipType: 1,
        Conditions: [
            { Field: 'query_type', Operator: 7, Values: ['all'] },
            { Field: 'roi2_material_type_v3', Operator: 7, Values: ['4'] },
            { Field: 'marketing_goal', Operator: 7, Values: ['2'] },
            { Field: 'aggregate_smart_bid_type', Operator: 7, Values: ['0'] },
            { Field: 'anchor_id', Operator: 7, Values: [UID] },
            { Field: 'aggregate_aid', Operator: 7, Values: [LIVE_CUSTOM] },
        ],
    });
    assert.equal(roomBody.reqFrom, CREATIVE_TAB_REQ_FROM);

    // 2. 差额非 0（大计划基础消耗 960.00 vs 合计 950.75 → diffYuan -9.25）
    const rDiff = await goCli(['--id', LIVE_CUSTOM], fresh({ planBasicCostYuan: 960.0 }));
    assert.equal(rDiff.code, 0, rDiff.err);
    assert.equal(rDiff.json().basicCostCheck.videosBasicCostSource, 'rows-sum');
    assert.equal(rDiff.json().basicCostCheck.combinedBasicCostYuan, 950.75);
    assert.equal(rDiff.json().basicCostCheck.planBasicCostYuan, 960);
    assert.equal(rDiff.json().basicCostCheck.diffYuan, -9.25);

    // 3. 无直播间画面行（rows: []）→ liveRoom 为 null，liveRoomBasicCostYuan 为 0
    const rNoRoom = await goCli(['--id', LIVE_CUSTOM], fresh({ liveRoomRows: [], liveRoomTotalCount: '0', planBasicCostYuan: 310.25 }));
    assert.equal(rNoRoom.code, 0, rNoRoom.err);
    assert.equal(rNoRoom.json().liveRoom, null);
    assert.equal(rNoRoom.json().basicCostCheck.liveRoomRowCount, 0);
    assert.equal(rNoRoom.json().basicCostCheck.liveRoomBasicCostYuan, 0);
    assert.equal(rNoRoom.json().basicCostCheck.diffYuan, 0);

    // 4. 大计划列表未命中或业务报错：保留主列表结果，在 basicCostCheck 标明原因/错误，不吞 76/77
    const rMissingPlan = await goCli(['--id', LIVE_CUSTOM], fresh({
        planListOverride: { status_code: 0, message: 'success', data: { adInfos: [], adRoomInfoMap: {}, adStatsMap: {}, pagination: { totalNum: 0 } } },
    }));
    assert.equal(rMissingPlan.code, 0, rMissingPlan.err);
    assert.equal(rMissingPlan.json().basicCostCheck.planBasicCostYuan, null);
    assert.equal(rMissingPlan.json().basicCostCheck.diffYuan, null);
    assert.match(rMissingPlan.json().basicCostCheck.note, /was not returned/);

    const rPlanErr = await goCli(['--id', LIVE_CUSTOM], fresh({ planListOverride: { status_code: 40001, message: '无权限' } }));
    assert.equal(rPlanErr.code, 0, rPlanErr.err);
    assert.equal(rPlanErr.json().basicCostCheck.error.code, 'PLATFORM_ERROR');

    // 大计划接口遇 429 限流墙（76）或登出（77）必须立即终止并透传退出码
    const rPlanWall = await goCli(['--id', LIVE_CUSTOM], fresh({ planListOverride: () => raw({ sent: true, status: 429, text: '{}', headerNames: [] }) }));
    assert.equal(rPlanWall.code, 76);
    const rPlanAuth = await goCli(['--id', LIVE_CUSTOM], fresh({ planListOverride: { status_code: 40100, message: '登录信息已失效，请重新登录' } }));
    assert.equal(rPlanAuth.code, 77);

    // 5. 纯函数：reconcileBasicCost 列表不完整且无 totals 时不强行求和；planLiveRoomPage 校验空行但 total > 0
    const incompleteCheck = reconcileBasicCost({
        videosTotals: null,
        videoBasicCosts: [100],
        listComplete: false,
        liveRoom: { basic: { costYuan: 200 } },
        liveRoomRowCount: 1,
        planBasicCostYuan: 300,
    });
    assert.equal(incompleteCheck.videosBasicCostYuan, null);
    assert.equal(incompleteCheck.diffYuan, null);
    assert.match(incompleteCheck.note, /incomplete/);
    assert.throws(() => planLiveRoomPage({ data: { statsData: { rows: [], totalCount: '1' } } }, 'w'), /SCHEMA_MISMATCH/);
});

test('大计划基础消耗读取：断连上抛（不降级成 basicCostCheck.error），只有业务拒绝 / 应答变形才降级', async () => {
    // 断连是这次运行的最后一个请求：不上抛就再没有别的请求暴露它
    const rLost = await goCli(['--id', LIVE_CUSTOM], fresh({ planListOverride: () => { throw lostConnection(); } }));
    assert.equal(rLost.code, 1);
    assert.match(rLost.err, /CDP_CLOSED/);
    assert.equal(rLost.out, '', '断连时不输出结果');

    // 业务拒绝照旧降级
    const rRefused = await goCli(['--id', LIVE_CUSTOM], fresh({ planListOverride: { status_code: 40001, message: '无权限' } }));
    assert.equal(rRefused.code, 0, rRefused.err);
    assert.equal(rRefused.json().basicCostCheck.error.code, 'PLATFORM_ERROR');
    assert.equal(rRefused.json().basicCostCheck.planBasicCostYuan, null);

    // 应答变形（adInfos 不是列表）照旧降级，主列表结果保留
    const rShape = await goCli(['--id', LIVE_CUSTOM], fresh({ planListOverride: { status_code: 0, message: 'success', data: { adInfos: 'nope' } } }));
    assert.equal(rShape.code, 0, rShape.err);
    assert.equal(rShape.json().basicCostCheck.error.code, 'SCHEMA_MISMATCH');
    assert.ok(rShape.json().rows.length > 0);

    // 墙与登出照旧穿透
    assert.equal((await goCli(['--id', LIVE_CUSTOM], fresh({ planListOverride: () => raw({ sent: true, status: 429, text: '{}', headerNames: [] }) }))).code, 76);
    assert.equal((await goCli(['--id', LIVE_CUSTOM], fresh({ planListOverride: { status_code: 40100, message: '登录信息已失效，请重新登录' } }))).code, 77);
});

test('维度值是数字时：超出安全整数的 materialId 拒读（SCHEMA_MISMATCH），--raw 下数字 materialId 的指标缺失计数与非 --raw 一致', async () => {
    const big = videoRow();
    big.dimensions.materialId = { value: 7800000000000000201, valueStr: LEGO_1 };
    assert.throws(() => planLiveVideos.planVideoRow(big, DEFAULT_METRICS, 0, 'w'), /SCHEMA_MISMATCH[\s\S]*too large to be read exactly|too large to be read exactly/);

    const numeric = () => {
        const row = videoRow({ omitMetrics: true });
        row.dimensions.materialId = { value: 780001, valueStr: '780001' };
        return row;
    };
    const plain = await goCli(['--id', LIVE_CUSTOM], fresh({ pages: [[numeric()]] }));
    assert.equal(plain.code, 0, plain.err);
    assert.equal(plain.json().rows[0].legoMid, '780001');
    const rawRun = await goCli(['--id', LIVE_CUSTOM, '--raw'], fresh({ pages: [[numeric()]] }));
    assert.equal(rawRun.code, 0, rawRun.err);
    assert.equal(rawRun.json().rows[0].dimensions.materialId.value, 780001);
    assert.equal(rawRun.json().rowsWithUnknownMetrics, plain.json().rowsWithUnknownMetrics);
    assert.equal(plain.json().rowsWithUnknownMetrics, 1);
    assert.ok(plain.json().notes.some((n) => /carried no metrics object/.test(n)));
    assert.ok(rawRun.json().notes.some((n) => /carried no metrics object/.test(n)), '--raw 下同样写明整行缺 metrics');
});
