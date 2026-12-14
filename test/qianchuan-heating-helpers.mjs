// 直播加热离线测试共用假平台与夹具（非测试文件：不含 `.test.`）。
// 全部账号、计划、订单、视频、达人、人群包 ID 与名称均为编造数字/文本，严禁包含任何真实业务数据。

import assert from 'node:assert/strict';
import { HEATING_PATHS } from '../src/commands/qianchuan/heating-common.mjs';
import {
    AAVID, GFVERSION, OTHER_SHOP, SHOP, USER, identityAnswer, lostConnection, pageFactory, raw, runCommand, seenOf,
} from './qianchuan-write-helpers.mjs';

export { AAVID, GFVERSION, OTHER_SHOP, SHOP, USER, lostConnection, raw, seenOf };

export const IDENTITY_PATH = '/ad/api/v1/account/user/info';
export const WRITE_PATHS = Object.freeze([
    HEATING_PATHS.create,
    HEATING_PATHS.update,
    HEATING_PATHS.operation,
    HEATING_PATHS.bid,
]);

// 全部为编造 ID
export const CAMPAIGN_ID = '1900000000000000101';
export const CAMPAIGN_ID_2 = '1900000000000000102';
export const AWEME_UID = '3900000000000001';
export const OTHER_AWEME_UID = '3900000000000002';
export const ANCHOR_SHORT = '49000000001';
export const AD_CUSTOM = '1900000000000001001';
export const AD_NOBID = '1900000000000001002';
export const AD_PAUSED = '1900000000000001003';
export const AD_DELETED = '1900000000000001004';
export const AD_OTHER_SCENE = '1900000000000001005';
export const AD_LIVE_CUSTOM = '1900000000000001006';
export const AD_LIVE_NOBID = '1900000000000001007';
export const AD_MISSING = '1900000000000001999';
export const ORDER_CUSTOM = '7900000000000001001';
export const ORDER_NOBID = '7900000000000001002';
export const ORDER_LIVE_CUSTOM = '7900000000000001006';
export const ORDER_LIVE_NOBID = '7900000000000001007';

export const ITEM_1 = '7800000000000001001';
export const ITEM_2 = '7800000000000001002';
export const ITEM_3 = '7800000000000001003';
export const ITEM_NEW = '7800000000000002001';
export const ITEM_MISSING = '7800000000000009999';

export const CREATIVE_1 = '1900000000000008001';
export const CREATIVE_2 = '1900000000000008002';
export const CREATIVE_3 = '1900000000000008003';

export const FAN_IDS = Object.freeze(['5900000000000001', '5900000000000002', '5900000000000003']);
export const EXCLUDE_TAG = '690000001';
export const INCLUDE_TAG = '690000002';

export const get = (path) => `GET ${path}`;
export const post = (path) => `POST ${path}`;

/** 构造一条模拟的抖音号可用视频行（对齐 get-available-video 响应结构）。 */
export function fakePickerVideo(itemId, idx = 1, over = {}) {
    return {
        itemId,
        title: `测试帽子视频标题_${idx}`,
        imageUrl: {
            uri: `tos-cn-i-dy/fake_cover_${idx}`,
            urlList: [`https://p9-fake.example.com/tos-cn-i-dy/fake_cover_${idx}~noop.jpeg`],
        },
        width: 1080,
        height: 1920,
        videoId: `v0200fg10000fakevid00000000000${idx}`,
        videoUrl: {
            urlList: [`https://v9-fake.example.com/video/tos/cn/fake_vid_${idx}/play.mp4`],
        },
        createTime: 1796200000 + idx * 60,
        ...over,
    };
}

/** 构造一条模拟的 adDetail 已有创意对象（对齐 GET /ad/brand_bid/api/v1/ad/adDetail 结构）。 */
export function fakeDetailCreative(creativeId, itemId, idx = 1) {
    return {
        id: creativeId,
        imageMode: 15,
        creativeOptType: 0,
        videoMaterial: {
            videoId: `v0200fg10000fakevid00000000000${idx}`,
            awemeItemId: itemId,
            itemSource: 1,
            coverImage: {
                webUri: `tos-cn-i-dy/fake_cover_${idx}`,
                height: '1920',
                width: '1080',
                webUrl: `https://p0-fake.example.com/tos-cn-i-dy/fake_cover_${idx}~origin.image`,
            },
            imageMode: 15,
            playResource: {
                imageMode: 15,
                uri: '',
                urlList: [`https://v9-fake.example.com/video/tos/cn/fake_vid_${idx}/play.mp4`],
            },
            materialId: `190000000000000700${idx}`,
            videoDuration: 15,
        },
        titleMaterial: {
            title: `测试帽子视频标题_${idx}`,
            isDynamic: false,
            materialId: `190000000000000600${idx}`,
            materialSceneType: 0,
        },
    };
}

/** 构造一条模拟的 list_ads_required 计划行（含 adDetail 共用核心字段）。 */
export function fakeHeatingPlan(id, over = {}) {
    const isCustom = (over.smartBidType ?? 0) === 0;
    const isOn = (over.adOptType ?? 0) === 0;
    return {
        id,
        orderId: over.orderId ?? `7900000000000${id.slice(-6)}`,
        name: over.name ?? `测试直播加热_${id.slice(-4)}`,
        marGoal: 2,
        promWay: 0,
        externalAction: 492,
        externalActionName: '直播加热',
        smartBidType: isCustom ? 0 : 7,
        budget: '50000000',
        budgetMode: 0,
        budgetModeView: 0,
        ...(isCustom ? { bid: '134000' } : {}),
        startTime: '1796227200',
        endTime: '2111846400',
        createTime: '1796283676',
        modifyTime: '1796283676',
        adOptType: isOn ? 0 : 1,
        adDeliveryType: isOn ? 0 : 5,
        adDeliveryName: isOn ? '投放中' : '已暂停',
        creativeType: 1,
        scheduleType: 1,
        weekSchedule: [[], [], [], [], [], [], []],
        operation: {
            copyOperation: { copyable: true, msg: '' },
            editOperation: { editable: true, msg: '' },
            bidEditOperation: isCustom
                ? { editable: true, msg: '' }
                : { editable: false, msg: '放量投放无法设置出价' },
            budgetEditOperation: { editable: true, msg: '' },
            optStatusOperation: { editable: true, code: 0, msg: '' },
        },
        campaignInfo: {
            id: CAMPAIGN_ID,
            budget: '0',
            name: '测试直播加热组',
            marGoal: 2,
            campaignType: 1,
            campaignScene: 8,
        },
        audience: {
            gender: '2',
            age: [3, 4, 5],
            district: 'all',
            ac: [1, 4, 7],
            locationType: 0,
            awemeFanAccounts: [...FAN_IDS],
            awemeFanBehaviors: [11, 12, 4, 6, 7, 8, 9, 10],
            smartInterestAction: '1',
            awemeFanTimeScope: '1',
            retargetingTagsExclude: [EXCLUDE_TAG],
            retargetingTagsExcludeName: ['高退货人群'],
            customCrowdEnabled: 1,
            qcLimitedRegion: 2,
            ecomGuestType: 1,
            audienceType: 2,
        },
        creativeSetting: {
            iesCoreUserId: AWEME_UID,
            hideInAweme: true,
            enableComment: true,
            enableCreativeAutoGenerate: false,
            creativeCategory: 0,
            creativeSource: '0',
        },
        customCreative: [
            fakeDetailCreative(CREATIVE_1, ITEM_1, 1),
            fakeDetailCreative(CREATIVE_2, ITEM_2, 2),
            fakeDetailCreative(CREATIVE_3, ITEM_3, 3),
        ],
        boundUser: [{ id: AWEME_UID, shortId: ANCHOR_SHORT, uniqueId: ANCHOR_SHORT, name: '测试测试号' }],
        stats: {
            metrics: {
                statCost: { value: 123.45, valueStr: '123.45', controlType: 1 },
                showCnt: { value: 2500, valueStr: '2,500', controlType: 1 },
                ctr: { value: 3.6, valueStr: '3.60%', controlType: 1 },
                clickCnt: { value: 90, valueStr: '90', controlType: 1 },
                cpmPlatform: { value: 49.38, valueStr: '49.38', controlType: 1 },
                brandQianchuanEffectiveViewConvertCount: { value: 45, valueStr: '45', controlType: 1 },
                brandQianchuanEffectiveViewCpaPlatform: { value: 2.74, valueStr: '2.74', controlType: 1 },
                brandQianchuanEffectiveViewConvertRate: { value: 50, valueStr: '50.00%', controlType: 1 },
            },
        },
        ...over,
    };
}

/** 构造一条模拟的「直推直播间画面」加热计划（creativeType 1 + imageMode 166 + roomMaterial，无短视频）。 */
export function fakeLiveHeatingPlan(id, over = {}) {
    const base = fakeHeatingPlan(id, over);
    return {
        ...base,
        creativeType: 1,
        creativeSetting: {
            iesCoreUserId: AWEME_UID,
            enableComment: true,
        },
        customCreative: [
            { id: CREATIVE_1, imageMode: 166, roomMaterial: { anchor: { ID: AWEME_UID } } },
        ],
        ...over,
    };
}

/** 假平台把请求体里的一条创意（create / update 的 customCreativeList 条目）存成 adDetail 的 customCreative 形状。 */
function storedCreative(c, idx) {
    if (c?.imageMode === 166 || c?.roomMaterial) {
        return { id: c.id ?? `19000000000000088${idx}`, imageMode: 166, roomMaterial: c.roomMaterial };
    }
    return {
        id: c.id ?? `19000000000000089${idx}`,
        imageMode: c.imageMode,
        creativeOptType: 0,
        videoMaterial: {
            videoId: c.videoMaterial.videoId,
            awemeItemId: c.videoMaterial.awemeItemId,
            itemSource: c.videoMaterial.itemSource,
            coverImage: {
                webUri: c.videoMaterial.coverImage.webUri,
                width: String(c.videoMaterial.coverImage.width),
                height: String(c.videoMaterial.coverImage.height),
                webUrl: c.videoMaterial.coverImage.webUrl,
            },
            imageMode: c.videoMaterial.imageMode,
            playResource: { imageMode: 15, uri: '', urlList: [`https://${c.videoMaterial.teaParams.uri}`] },
            materialId: c.videoMaterial.materialID ?? `19000000000000079${idx}`,
        },
        titleMaterial: {
            title: c.titleMaterial.title,
            isDynamic: c.titleMaterial.isDynamic,
            materialId: c.titleMaterial.materialID ?? `19000000000000069${idx}`,
            materialSceneType: c.titleMaterial.materialSceneType,
        },
    };
}

/** 往假平台里加 n 条编造的历史直播加热计划（用于列表读不完的场景）。 */
export function addHistoryPlans(state, n) {
    for (let i = 0; i < n; i += 1) {
        state.plans.push(fakeHeatingPlan(String(1900000000000100000n + BigInt(i)), { name: `测试历史加热_${i}` }));
    }
    return state;
}

/** 创建全新的假平台状态。 */
export function freshHeating(over = {}) {
    const customPlan = fakeHeatingPlan(AD_CUSTOM, { orderId: ORDER_CUSTOM, name: '测试加热-控成本-1' });
    const nobidPlan = fakeHeatingPlan(AD_NOBID, { orderId: ORDER_NOBID, name: '测试加热-放量-1', smartBidType: 7, bid: undefined, adOptType: 1, adDeliveryType: 5, adDeliveryName: '已暂停' });
    const pausedPlan = fakeHeatingPlan(AD_PAUSED, { name: '测试加热-已暂停-1', adOptType: 1, adDeliveryType: 5, adDeliveryName: '已暂停', bid: '200000' });
    return {
        shop: SHOP,
        aavid: AAVID,
        plans: [customPlan, nobidPlan, pausedPlan],
        adGroups: [{ id: CAMPAIGN_ID, name: '测试直播加热组', campaignScene: 8 }],
        pickerVideos: [
            fakePickerVideo(ITEM_1, 1),
            fakePickerVideo(ITEM_2, 2),
            fakePickerVideo(ITEM_3, 3),
            fakePickerVideo(ITEM_NEW, 4),
        ],
        existingNames: new Set(['测试已存在计划名']),
        statsMapMissing: false,
        listMode: 'ok',
        detailMode: 'ok',
        // ok | refuse | flagFalse | ignore | lost | wall | login | sideEffect | returnId | delay2 | wrongBudget
        // create 专用：liveAsVideo（平台没按直推画面落创意，存成默认短视频）| dropVideos（平台只落下第一条视频）| returnOtherId（应答的 id 不是计划 ID）
        //   | otherAnchor（直推画面落下了，但 roomMaterial.anchor 是另一个抖音号）| noAnchor（直推画面落下了，roomMaterial 是空的）
        writeMode: 'ok',
        // create 专用：给了就让应答带 { adId: answerAdId }（比如一个已有的、另一个名字的计划）
        answerAdId: null,
        delayReadsLeft: 0,
        nextCreatedId: '1900000000000009001',
        nextOrderId: '7900000000000009001',
        pendingMutations: [],
        writes: [],
        ...over,
    };
}

function applyPending(state) {
    if (state.delayReadsLeft > 0) {
        state.delayReadsLeft -= 1;
        return;
    }
    while (state.pendingMutations.length > 0) {
        const fn = state.pendingMutations.shift();
        fn();
    }
}

/** 根据假平台状态构建 pageFactory。 */
export function heatingPlatform(state) {
    return pageFactory(({ method, url, body }) => {
        const pathname = url.pathname;

        if (pathname === IDENTITY_PATH) {
            return identityAnswer({ shop: state.shop, aavid: url.searchParams.get('aavid') ?? state.aavid });
        }

        if (pathname === HEATING_PATHS.adGroups) {
            return {
                status_code: 0,
                message: 'success',
                data: {
                    campaignInfos: state.adGroups,
                    campaignStatsMap: {},
                    pagination: { page: 1, pageSize: 20, totalPage: 1, totalNum: String(state.adGroups.length) },
                },
            };
        }

        if (pathname === HEATING_PATHS.nameExists) {
            const exists = state.existingNames.has(body?.name);
            return { status_code: 0, message: 'ok', data: { isExisted: exists } };
        }

        if (pathname === HEATING_PATHS.videos) {
            const pageSize = Number(url.searchParams.get('pageSize') ?? '30');
            const cursor = Number(url.searchParams.get('cursor') || '0');
            const slice = state.pickerVideos.slice(cursor, cursor + pageSize);
            const nextCursor = cursor + slice.length;
            const hasMore = nextCursor < state.pickerVideos.length;
            return {
                status_code: 0,
                message: 'success',
                data: {
                    videoList: slice,
                    hasMore,
                    cursor: hasMore ? String(nextCursor) : '',
                },
            };
        }

        if (pathname === HEATING_PATHS.list) {
            if (state.listMode === 'wall') return raw({ sent: true, status: 429, responseURL: url.href, contentType: 'application/json', text: '{}', headerNames: ['content-type'] });
            if (state.listMode === 'login') return { status_code: 10008, message: '登录信息已失效，请重新登录' };
            applyPending(state);
            let rows = [...state.plans];
            if (body?.ad_status_filter_type === 0) {
                rows = rows.filter((p) => p.adDeliveryType !== 4);
            }
            if (body?.smart_bid_type === 0 || body?.smart_bid_type === 7) {
                rows = rows.filter((p) => p.smartBidType === body.smart_bid_type);
            }
            if (typeof body?.ad_iDs === 'string' && body.ad_iDs !== '') {
                const want = new Set(body.ad_iDs.split(','));
                rows = rows.filter((p) => want.has(p.id));
            }
            const page = Number(body?.page ?? 1);
            const pageSize = Number(body?.page_size ?? 20);
            const start = (page - 1) * pageSize;
            const slice = rows.slice(start, start + pageSize);
            const adStatsMap = {};
            const adRoomInfoMap = {};
            for (const p of slice) {
                if (p.stats) adStatsMap[p.id] = p.stats;
                adRoomInfoMap[p.id] = [{
                    uniPromDelivering: false,
                    anchor: p.boundUser?.[0] ?? { id: AWEME_UID, shortId: ANCHOR_SHORT, uniqueId: ANCHOR_SHORT, name: '测试测试号' },
                }];
            }
            const data = {
                adInfos: slice.map((p) => {
                    const { stats, audience, creativeSetting, customCreative, boundUser, ...rowFields } = p;
                    return rowFields;
                }),
                adGoodsMap: {},
                adRoomInfoMap,
                pagination: { page, pageSize, totalPage: Math.max(1, Math.ceil(rows.length / pageSize)), totalNum: String(rows.length) },
                moduleErrors: {},
                sessionId: 'fake-session-id',
            };
            if (!state.statsMapMissing) data.adStatsMap = adStatsMap;
            return { status_code: 0, message: 'success', data };
        }

        if (pathname === HEATING_PATHS.detail) {
            if (state.detailMode === 'wall') return raw({ sent: true, status: 429, responseURL: url.href, contentType: 'application/json', text: '{}', headerNames: ['content-type'] });
            if (state.detailMode === 'login') return { status_code: 10008, message: '登录已过期，请重新登录' };
            applyPending(state);
            const adId = url.searchParams.get('adId');
            const p = state.plans.find((x) => x.id === adId);
            if (!p) return { status_code: 0, message: 'success', data: { adDetailInfo: {} } };
            const { stats, boundUser, ...info } = p;
            return {
                status_code: 0,
                message: 'success',
                data: {
                    adDetailInfo: {
                        ...info,
                        // 对齐真实 adDetail 响应：customCreative[].titleMaterial 为单元素数组，customCreativeList[].titleMaterial 为对象
                        customCreative: (info.customCreative ?? []).map((c) => ({
                            ...c,
                            titleMaterial: Array.isArray(c.titleMaterial) ? c.titleMaterial : [c.titleMaterial],
                        })),
                        creativeIDs: (info.customCreative ?? []).map((c) => c.id).filter(Boolean),
                        customCreativeList: info.customCreativeList ?? (info.customCreative ?? []).map(({ id, creativeOptType, titleMaterial, ...rest }) => ({
                            ...rest,
                            titleMaterial: Array.isArray(titleMaterial) ? titleMaterial[0] : titleMaterial,
                        })),
                    },
                    goodsInfos: [],
                    roomInfos: [],
                    boundUser: boundUser ?? [],
                    orderKeywordInfo: {},
                    userInfoMap: {},
                },
            };
        }

        if (WRITE_PATHS.includes(pathname)) {
            state.writes.push({ method, path: pathname, query: Object.fromEntries(url.searchParams), body });
            if (state.writeMode === 'wall') return raw({ sent: true, status: 429, responseURL: url.href, contentType: 'application/json', text: '{}', headerNames: ['content-type'] });
            if (state.writeMode === 'login') return { status_code: 10008, message: '登录信息已失效，请重新登录' };
            if (state.writeMode === 'lost') throw lostConnection();
            if (state.writeMode === 'refuse') return { status_code: 3001, message: `平台拒绝操作 ${state.shop}` };

            if (pathname === HEATING_PATHS.operation) {
                const targetId = body.objects[0].objectID;
                if (state.writeMode === 'flagFalse') {
                    return {
                        status_code: 0,
                        message: 'success',
                        data: { results: [{ object: { type: 1, objectId: targetId }, flag: false, error: { errorMessage: '计划状态不允许操作' } }] },
                    };
                }
                const mutate = () => {
                    const p = state.plans.find((x) => x.id === targetId);
                    if (!p) return;
                    if (body.optType === 1) { p.adOptType = 0; p.adDeliveryType = 0; p.adDeliveryName = '投放中'; }
                    if (body.optType === 2) { p.adOptType = 1; p.adDeliveryType = 5; p.adDeliveryName = '已暂停'; }
                    if (state.writeMode === 'sideEffect') p.budget = '99000000';
                };
                if (state.writeMode !== 'ignore') {
                    if (state.writeMode === 'delay2') { state.delayReadsLeft = 1; state.pendingMutations.push(mutate); }
                    else mutate();
                }
                return { status_code: 0, message: 'success', data: { results: [{ object: { type: 1, objectId: targetId }, flag: true }] } };
            }

            if (pathname === HEATING_PATHS.bid) {
                const targetId = body.updateBidInfos[0].id;
                const value = body.updateBidInfos[0].value;
                if (state.writeMode === 'flagFalse') {
                    return {
                        status_code: 0,
                        message: 'success',
                        data: { results: [{ object: { type: 1, objectId: targetId }, flag: false, error: { errorMessage: '今日修改出价次数已达上限' } }] },
                    };
                }
                const mutate = () => {
                    const p = state.plans.find((x) => x.id === targetId);
                    if (!p) return;
                    p.bid = String(value);
                    if (state.writeMode === 'sideEffect') p.budget = '88000000';
                };
                if (state.writeMode !== 'ignore') {
                    if (state.writeMode === 'delay2') { state.delayReadsLeft = 1; state.pendingMutations.push(mutate); }
                    else mutate();
                }
                return { status_code: 0, message: 'success', data: { results: [{ flag: true, object: { objectId: targetId, type: 1 } }] } };
            }

            if (pathname === HEATING_PATHS.create) {
                const newId = state.nextCreatedId;
                const cmd = body.deliveryCmds[0];
                const ds = cmd.deliveryStrategyCmd;
                const cci = cmd.createCreativeInfo ?? {};
                const isLiveRoom = Array.isArray(cci.customCreativeList) && cci.customCreativeList.some((c) => c?.imageMode === 166 || c?.roomMaterial);
                const mutate = () => {
                    const created = fakeHeatingPlan(newId, {
                        orderId: state.nextOrderId,
                        name: body.orderName,
                        smartBidType: ds.smartBidType,
                        budget: state.writeMode === 'wrongBudget' ? '99900000' : String(ds.budget),
                        bid: ds.smartBidType === 0 ? String(ds.bid) : undefined,
                        adOptType: 0,
                        adDeliveryType: 2,
                        adDeliveryName: '新建审核中',
                        ...(cci.creativeType !== undefined ? { creativeType: cci.creativeType } : {}),
                        ...(cci.creativeSetting ? { creativeSetting: { ...cci.creativeSetting } } : {}),
                        ...(cmd.audience ? { audience: { ...cmd.audience } } : {}),
                        ...(isLiveRoom
                            ? (state.writeMode === 'liveAsVideo' ? {} : {
                                customCreative: cci.customCreativeList.map((c, idx) => {
                                    const stored = { id: `19000000000000088${idx}`, ...c };
                                    if (state.writeMode === 'otherAnchor') stored.roomMaterial = { anchor: { ID: OTHER_AWEME_UID } };
                                    if (state.writeMode === 'noAnchor') stored.roomMaterial = {};
                                    return stored;
                                }),
                            })
                            : (Array.isArray(cci.customCreativeList)
                                ? { customCreative: cci.customCreativeList.slice(0, state.writeMode === 'dropVideos' ? 1 : undefined).map((c, idx) => storedCreative(c, idx)) }
                                : {})),
                        boundUser: [{ id: cci.creativeSetting?.iesCoreUserId ?? AWEME_UID, shortId: ANCHOR_SHORT, uniqueId: ANCHOR_SHORT, name: '测试测试号' }],
                    });
                    state.plans.unshift(created);
                };
                if (state.writeMode !== 'ignore') {
                    if (state.writeMode === 'delay2') { state.delayReadsLeft = 1; state.pendingMutations.push(mutate); }
                    else mutate();
                }
                if (state.answerAdId) return { status_code: 0, message: 'success', data: { adId: state.answerAdId } };
                if (state.writeMode === 'returnOtherId') return { status_code: 0, message: 'success', data: { id: state.nextOrderId } };
                return { status_code: 0, message: 'success', data: state.writeMode === 'returnId' ? { adId: newId } : {} };
            }

            if (pathname === HEATING_PATHS.update) {
                const adId = body.adId;
                const ui = body.orderInfo.adUpdateInfo;
                const cs = body.orderInfo.creativeSetting;
                const list = body.orderInfo.customCreativeList ?? [];
                const mutate = () => {
                    const p = state.plans.find((x) => x.id === adId);
                    if (!p) return;
                    p.budget = String(ui.budget);
                    if (ui.bid !== undefined) p.bid = String(ui.bid);
                    if (body.orderInfo.creativeType !== undefined) p.creativeType = body.orderInfo.creativeType;
                    p.creativeSetting = { ...cs };
                    p.audience = {
                        ...ui.audience,
                        gender: String(ui.audience.gender),
                        smartInterestAction: String(ui.audience.smartInterestAction),
                        awemeFanTimeScope: String(ui.audience.awemeFanTimeScope),
                    };
                    p.customCreative = list.map((c, idx) => storedCreative(c, idx));
                    if (state.writeMode === 'sideEffect') p.orderId = '7900000000000009999';
                    delete p.customCreativeList;
                };
                if (state.writeMode !== 'ignore') {
                    if (state.writeMode === 'delay2') { state.delayReadsLeft = 1; state.pendingMutations.push(mutate); }
                    else mutate();
                }
                return { status_code: 0, message: 'success', data: {} };
            }
        }

        return { status_code: 999, message: `unexpected ${method} ${pathname}` };
    });
}

/** 运行某条直播加热命令（经由真实 CLI 分发器 + 假平台）。 */
export function makeHeatingGo(mod, cmdName) {
    return async (argv, state = freshHeating(), { expectMade, now = () => Date.UTC(2026, 11, 3, 4, 0, 0) } = {}) => {
        const factory = heatingPlatform(state);
        const r = await runCommand(argv, mod, cmdName, factory, { now });
        if (expectMade !== undefined) assert.equal(factory.made, expectMade, `transport made count (${argv.join(' ')})`);
        assert.equal(factory.closed, factory.made, 'every transport was closed');
        return { ...r, factory, seen: seenOf(factory), sent: factory.sent };
    };
}

export const writesOf = (r) => r.sent.filter((s) => WRITE_PATHS.includes(s.path));
export const itemOf = (r) => r.json().items[0];
export const assertNoSecrets = (r) => {
    assert.doesNotMatch(r.out + r.err, new RegExp(`${AAVID}|${SHOP}|${OTHER_SHOP}|${USER}`), 'no account/shop/user id leaked to stdout/stderr');
};
