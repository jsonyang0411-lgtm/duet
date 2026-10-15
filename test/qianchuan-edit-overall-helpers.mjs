// Shared by the tests of the 乘方 branch of the 千川 whole-form edit commands (plan-edit-detail, plan-edit-qcpx, plan-edit-form-aigc, plan-edit-start, plan-edit-products and the form route of
// plan-edit-schedule; not a test file: no ".test." in the name). The fake 千川 platform of the 全域 edit tests (qianchuan-edit-form-helpers.mjs) with the endpoints and answers of the MULTI-抖音号
// 乘方 edit page on top: the edit page's own detail read (POST adDetailSectional) in the shape of the live read of 2026-10-10 (keys and kinds only: scratchpad shape files, never a value), the
// first GET adDetail that tells the scene, the 抖音号 lookup of the edit fill (get-aweme-list-v2, action 20) and of a pair being added (action 11 with the product), the ROI suggestion
// (roi2-goal/batch-get-suggestion) and check-product-delivery-type. The update endpoint APPLIES the body it is sent to the plan it holds, the way a platform that keeps what it is told would, so a
// read-back sees what the request said. Every id, name and number here is made up.
import assert from 'node:assert/strict';
import * as base from './qianchuan-edit-form-helpers.mjs';
import { editDetailOf, editPlan } from './qianchuan-plan-edit-helpers.mjs';
import { AAVID, SHOP, USER, lostConnection, pageFactory, raw, seenOf } from './qianchuan-write-helpers.mjs';

export * from './qianchuan-edit-form-helpers.mjs';

export const AWEME2 = '9200000000000012';
export const AWEME3 = '9200000000000013';
/** A 全域 放量 plan that a 乘方 plan's detail names as its brother (roi2BrotherAdInfo.adId). */
export const BROTHER_AD = '1000000000000000007';
/** A product that is in the catalog of the picker only by a plan elsewhere: held by another plan. */
export const FAR_END = '1924991999';

/** The plan table's detail read (ad-detail-plus), which plan-edit-schedule starts from. */
export const DETAIL_PLUS_PATH = '/ad/api/creation/v1/ad/ad-detail-plus';
export const DETAIL_PLUS = `GET ${DETAIL_PLUS_PATH}`;
export const SCHEDULE_PATH = '/ad/api/pmc/v1/batch_update_schedule_type';

export const PO = Object.freeze({
    sectional: '/ad/api/creation/v1/ad/adDetailSectional',
    awemeList: '/ad/api/creation/v1/aweme/get-aweme-list-v2',
    suggestion: '/ad/api/creation/v1/roi2-goal/batch-get-suggestion',
    deliveryType: '/ad/api/creation/v1/product/check-product-delivery-type',
});
export const P = Object.freeze({ ...base.P, ...PO });

/** The requests of a 乘方 run in the names `seen` uses. */
export const FIRST = `GET ${P.adDetail}`;
export const SECTIONAL = `POST ${P.sectional}`;
export const AWEMES = `GET ${P.awemeList}`;
export const SUGGEST = `POST ${P.suggestion}`;
export const DELIVERY = `GET ${P.deliveryType}`;
export const UPDATE = `POST ${P.update}`;
export const BLOCKS = `GET ${P.blocks}`;
export const PICK = `GET ${P.listProducts}`;
/** The reads of a run that can build the 乘方 form, in order (no added pair, no brother, ROI suggestion with the graph flag off: two POSTs of the baseline). */
export const OVERALL_READS = [
    FIRST, SECTIONAL, `GET ${P.userInfo}`, `GET ${P.whitelist}`, `POST ${P.preCheck}`, `GET ${P.shopLimit}`, `GET ${P.risk}`, AWEMES, BLOCKS, `GET ${P.checkText}`, SUGGEST, SUGGEST,
];

export const catalog = base.catalog;
export const { PLAN, OTHER_PLAN, ORDER, AWEME, NICK, P1, P2, P3, P4, P5, P6, CHANNEL, NOW, TODAY, bj, awemeInfo, pickerRow } = base;

/** One (product, 抖音号) pair of a 乘方 plan as the platform holds it (a manual entry, awemeSource 0, no material). */
export const pair = (productId, awemeUid = AWEME, over = {}) => ({
    productId, awemeUid, awemeSource: 0, hideInAweme: true, channelInfo: { channelType: '0', channelId: '0' }, creativeSource: NICK, ...over,
});

/** One 乘方 plan the platform holds: 商品乘方 · 商品自选 · 控成本, dated, QCPX on, AIGC off, cost items [3, 4], one pair. */
export const overallPlan = (over = {}) => ({
    name: '测试乘方计划A', marGoal: 1, smartBidType: 0, adlabScene: 1, deepExternalAction: 576, budget: '30000000', ecpRoi2Goal: 2.5,
    scheduleType: 2, startTime: String(bj('2026-10-10')), endTime: String(bj('2026-10-30', '23:59:59')), qcpxMode: 2, aigc: false, star: false, costItems: [3, 4],
    adOptType: 1, adDeliveryType: 5, adDeliveryName: '已暂停', modifyTime: '1789500000', pairs: [pair(P1, AWEME)],
    editable: true, editMsg: '', qcpxAllowed: true, aigcEditable: true,
    // the plan-level creativeSetting.iesCoreUserId of the detail: stored as the plan was made (the first 抖音号), NOT re-derived by an update unless the platform mode 'planuid' says so
    planIes: (over.pairs ?? [pair(P1, AWEME)])[0]?.awemeUid ?? '0',
    ...over,
});

const productsOf = (plan) => plan.products ?? [...new Set(plan.pairs.map((p) => p.productId))];
const awemesOf = (plan) => plan.boundUsers ?? [...new Set(plan.pairs.map((p) => p.awemeUid))];

const profile = (id) => ({
    id, shortId: '123456', isPreferentialPrice: false, isAwemePostPunish: false, isExcellentLiveRoom: false, isAwemeC: false, name: base.NICK,
    smallAvatar: { imageMode: 1, uri: 'tos-ceshi/a', urlList: ['https://example.invalid/a1.png', 'https://example.invalid/a2.png'] }, uniqueId: 'ceshi_unique_a',
});

/** A goodsInfos row of the 乘方 detail: the keys of the live read (hasRelatedStarTask there, no `channel`), made-up values. */
const goodsRow = (id, cat) => ({
    id, price: '1990', sellNum: '12', shopId: SHOP, priceHigher: '1990', priceLower: '1990', discountPrice: '1890', stockNum: '50', isDepositPresale: false, auditTime: '1780000000',
    doudianInPool: true, isProductNew: false, isRecommended: false, commentNum: '3', commentGood: '3', commentPercent: '100', isBlueSea: false, payType: '1', purchasableStockNum: '50',
    channelEndTime: '0', promotionId: `5${id.slice(1)}`, checkStatus: '3', status: '0', putStatus: '1', canNewProductBoostForMall: false, isHighSalesPotential: false, isKeyExplosivePool: false,
    isDiscountedPool: false, canDeliveryInContentDomain: true, isDouMarketCrossSupplierProduct: false, isNewProductToGrow: false, isTrendProduct: false, isMac: false, isExtraTrendProduct: false,
    createTime: '1770000000', hasRelatedStarTask: false, canDeliveryVerticalImage: true, name: cat?.name ?? '测试商品', image: { uri: 'tos-ceshi/p', urlList: ['https://example.invalid/p.png'] },
    categoryDetail: { firstCid: '1', secondCid: '2', thirdCid: '3', fourthCid: '0', isLeaf: true, firstCname: '类一', secondCname: '类二', thirdCname: '类三', fourthCname: '' },
    productType: 0, checkCategoryType: 0, productPreSellType: 0, mainImageUrl: 'https://example.invalid/m.png', rtbSaleScoreLimitStatus: 0, brandSaleScoreLimitStatus: 0,
    squareImageList: [{ height: '800', width: '800', webUri: 'tos-ceshi/s', webUrl: 'https://example.invalid/s.png', productPicType: 1 }],
    recommendReasons: ['测试'], boostReason: '', recommendRemark: '', checkTotalPreSellType: 0, shopName: '测试店铺', url: 'https://example.invalid/d', priceLevel: 1,
    ...(cat?.tags ? { ecpProductTagList: cat.tags, ecpProductTagText: cat.tags.map((v) => ({ label: '标签', desc: '', value: v })) } : {}),
    activityTagConfig: {},
});

/** The creative entry of a pair in the detail: the keys of the live read (no isUserEdit, no deleteProductMaterials). */
const entryOf = (p, nick) => ({
    productId: p.productId, awemeUid: p.awemeUid,
    createCreativeInfo: {
        creativeType: 2,
        creativeSetting: {
            iesCoreUserId: p.awemeUid, hideInAweme: p.hideInAweme, enableComment: true, enableCreativeAutoGenerate: false,
            creativeCategory: { categoryFirst: '1', categorySecond: '2', categoryThird: '3' }, creativeSource: p.creativeSource ?? nick,
        },
        proceduralCreative: p.proceduralCreative ?? {},
    },
    ...(p.channelInfo === undefined ? {} : { channelInfo: p.channelInfo }), awemeSource: p.awemeSource ?? 0,
});

/** The adDetailSectional answer (the shape of the live read of 2026-10-10: 66 adDetailInfo keys, goodsInfos with hasRelatedStarTask, roomInfos empty) for a plan, with made-up values. */
export function sectionalOf(id, plan, cat = catalog()) {
    const uids = awemesOf(plan);
    const entries = plan.pairs.map((p) => entryOf(p, ''));
    return {
        status_code: 0, message: 'success',
        data: {
            adDetailInfo: {
                id, orderId: ORDER, startTime: plan.startTime, endTime: plan.endTime, deliverySeconds: '0', budget: plan.budget, compensationConvert: '0', createTime: '1789000000',
                modifyTime: plan.modifyTime, ...(plan.ecpRoi2Goal === undefined ? {} : { ecpRoi2Goal: plan.ecpRoi2Goal }), productNewOpen: false, isProductNewOpened: false,
                existSeparateNewProductBoost: false, isShopOfficialUser: false, hasRebateRedPacket: false, hitPureOrderPayActivity: false, hitRefundUpgradeActivity: false,
                authorHitPureOrderPayGray: false, authorPureBlockHitGray: false, shopOfficialUserId: '9400000000000001', isMultiAwemeUid: plan.multi ?? true, autoAwemeMaterial: plan.autoAweme ?? false,
                loadAutoPairQuota: '0', name: plan.name, marGoal: plan.marGoal, promWay: 0, scheduleType: plan.scheduleType, externalAction: 96, externalActionName: '商品购买',
                deepExternalAction: plan.deepExternalAction, deepExternalActionName: '净成交ROI', budgetMode: 0, pricingType: 9, smartBidType: plan.smartBidType, flowControlMode: 0,
                adDeliveryType: plan.adDeliveryType, adDeliveryName: plan.adDeliveryName, adOptType: plan.adOptType, creativeType: 2,
                creativeSetting: {
                    iesCoreUserId: plan.planIes ?? uids[0] ?? '0', hideInAweme: true, enableComment: true, enableCreativeAutoGenerate: false, dynamicCreative: false,
                    creativeCategory: { categoryFirst: '1', categorySecond: '2', categoryThird: '3' }, creativeSource: plan.planSource ?? NICK,
                    ...(plan.derivedKeys ? { creativeKeywords: [] } : {}),
                },
                proceduralCreative: {}, adLimits: [],
                campaignInfo: { id: '1200000000000000001', name: '测试广告组', marGoal: plan.marGoal, campaignStatusType: 1, budgetMode: -1, campaignType: 1, campaignScene: 0, campaignTypeView: 1 },
                labAdType: 0,
                autoManageCmd: {
                    enableAutoManage: true, enableFollowMaterial: false, enableAutoPause: false, primaryAid: '0', enableAigcCreative: plan.aigc, enableStarCreative: plan.star,
                    isMultiAwemeUid: plan.multi ?? true, noAwemeUid: plan.noAweme ?? false, enableCrossMargoalCreative: false, autoManageStrategyCmd: 0, adlabMode: 1, adlabScene: plan.adlabScene,
                },
                highlightCheckbox: 0, creativeCombineType: plan.creativeCombineType ?? 0,
                createMultiProductsCreative: entries.concat(plan.extraEntries ?? []),
                operation: {
                    ecpRoiGoalEdit: true,
                    copyOperation: { copyable: true, msg: '' },
                    editOperation: { editable: plan.editable, code: 0, msg: plan.editMsg },
                    bidEditOperation: { editable: false, msg: '计划不支持修改出价' },
                    budgetEditOperation: { editable: true, msg: '' },
                    reviveOperation: { revivable: false, msg: '' },
                    qcpxOperation: { allowQcpx: plan.qcpxAllowed, msg: plan.qcpxAllowed ? '' : '暂不支持智能优惠券' },
                    deepCpaBidEditOperation: { editable: false, msg: '' },
                    roi2GoalOperation: { editable: true, msg: '' },
                    optStatusOperation: { editable: true, hasUniPromInvalidMaterial: false, msg: '' },
                    transferOperation: { transferable: false, msg: '' },
                    dailyDeliverySecondsOperation: { editable: false, msg: '' },
                    aigcCreativeEditOperation: { editable: plan.aigcEditable, msg: plan.aigcEditable ? '' : '暂不支持AIGC' },
                    upgradeUniShopMultiAwemeOperation: { editable: false, msg: '' },
                    smartShippingInsuranceOperation: { allowSmartShippingInsurance: false, msg: '' },
                    smartInstallmentOperation: { allowSmartInstallment: false, msg: '' },
                },
                deepBidType: 0, adCostProtectStatus: 0, qcpxMode: plan.qcpxMode,
                compensateStatusInfo: { success: false, firstSend: false, compensateStatus: 0, reason: '', url: '' },
                ecpCustomerType: 0, productIdAndYuntuBrandId: {}, deliveryRange: 3, smartInventoryType: 0, budgetModeView: 0, externalActionShowName: '商品购买',
                adDeliveryHints: [], overallRoiCostItems: plan.costItems, roi2EffectiveDelivery: 3,
                awemeUidCntMap: Object.fromEntries(uids.map((u) => [u, { autoCnt: '0', manualCnt: String(plan.pairs.filter((p) => p.awemeUid === u).length) }])),
                smartShippingInsuranceCalStatus: 0, deliveryCofundedAdStatus: 0, weekSchedule: [[], [], [], [], [], [], []],
                ...(plan.derivedKeys ? { audienceCoverageCount: '1234567' } : {}),
                ...(plan.brother === undefined ? {} : { roi2BrotherAdInfo: { adId: plan.brother } }),
                ...(plan.uniPromShopId === undefined ? {} : { uniPromShopId: plan.uniPromShopId }),
                ...(plan.blockAwemeUidList === undefined ? {} : { blockAwemeUidList: plan.blockAwemeUidList }),
                ...(plan.shippingMode === undefined ? {} : { smartShippingInsuranceMode: plan.shippingMode }),
                ...(plan.installmentMode === undefined ? {} : { smartInstallmentMode: plan.installmentMode }),
                ...(plan.extraInfo ?? {}),
            },
            goodsInfos: productsOf(plan).map((p) => goodsRow(p, cat[p])),
            roomInfos: [],
            boundUser: uids.map(profile),
            orderKeywordInfo: { isIntelligent: false, wordCount: '0', keywordList: [] },
            userInfoMap: Object.fromEntries(uids.map((u) => [u, profile(u)])),
        },
    };
}

/** One row of get-aweme-list-v2 (the shape of the live read of 2026-10-10, action 20): the keys of it, made-up values; official (authTypes [1]) by default. */
export const awemeRow = (uid, over = {}) => ({
    hasShopPermission: true, startTime: '1780000000', endTime: '1900000000', isAwemeC: false, isCancellationProgress: false, userId: uid, authorHitPureOrderPayGray: false, authorPureBlockHitGray: false,
    awemeUserInfo: { id: uid, shortId: '123456', name: base.NICK, smallAvatar: { imageMode: 1, uri: 'tos-ceshi/a', urlList: ['https://example.invalid/a1.png'] }, uniqueId: 'ceshi_unique_a', showId: 'ceshi_show_a' },
    authTypes: [1], highestAuthType: 5,
    productUniPromApplyInfo: { canApply: false, canControl: false, hasApplied: false, advBindShopId: SHOP, hasAuthorized: true, applyType: 0, terminateType: 0 },
    productUniPromInfo: { isAllowMall: true }, authStatus: 2,
    allianceInfo: { isAllianceTalent: false, allowAllianceTalentAutoAuth: false }, multiAwemeUniPromAuthStatus: 1,
    ...over,
});

const ok = (data) => ({ status_code: 0, message: 'success', data });

/** The plan table's ad-detail-plus answer for a plan of this fake (a 乘方 plan says adlabScene 1, a 全域 one 0): the fields plan-edit-schedule reads. */
function adDetailPlusOf(id, plan) {
    const p = editPlan({
        name: plan.name, budget: plan.budget, ecpRoi2Goal: plan.ecpRoi2Goal, smartBidType: plan.smartBidType, marGoal: plan.marGoal, deepExternalAction: plan.deepExternalAction,
        overallRoiCostItems: plan.costItems, adOptType: plan.adOptType, adDeliveryType: plan.adDeliveryType, adDeliveryName: plan.adDeliveryName, modifyTime: plan.modifyTime,
        scheduleType: plan.scheduleType, startTime: plan.startTime, endTime: plan.endTime, enableAigc: plan.aigc, editEditable: plan.editable, editMessage: plan.editMsg,
    });
    const answer = editDetailOf(id, p);
    answer.data.adDetailInfo.autoManageCmd.adlabScene = plan.adlabScene ?? 0;
    return answer;
}

/** The dated schedule of the default plan (Beijing time): 2026-10-10 00:00:00 to 2026-10-30 23:59:59, in Unix seconds. */
export const DATED_START = bj('2026-10-10');
export const DATED_END = bj('2026-10-30', '23:59:59');

// ---- the hand-built expectation: the page's key order, written out
const LISTS = '"proceduralCreative":{"videoMaterial":[],"imageMaterial":[],"titleMaterial":[],"blockVideoMaterial":[],"blockImageMaterials":[]}';
const CHANNEL_TEXT = '{"channelType":"0","channelId":"0"}';
export const entryText = (pid, uid, { channel = CHANNEL_TEXT, materials = true, hide = true } = {}) => `{"productId":"${pid}","awemeUID":"${uid}"${channel ? `,"channelInfo":${channel}` : ''},"isUserEdit":false${materials ? ',"deleteProductMaterials":false' : ''},`
    + `"createCreativeInfo":{"creativeType":2,"creativeSetting":{"iesCoreUserId":"${uid}","creativeSource":"","hideInAweme":${hide}},${LISTS}}}`;
export const bodyText = ({
    autoPull = true, aigc = false, qcpx = 2, schedule = [2, DATED_START, DATED_END], tags = `{"${P1}":[101,102]}`, entries = [entryText(P1, AWEME)], uids = [AWEME], name = '测试乘方计划A', hide = true, shipping = null, installment = null,
    budget = '30000000', roi = '2.5', star = false,
} = {}) => `{"adId":"${PLAN}","orderId":"${ORDER}","orderInfo":{"adUpdateInfo":{"adlabScene":1,"isMultiAwemeUID":true`
    + `${autoPull ? ',"autoAwemeMaterial":false,"blockAwemeUidList":[]' : ''}${aigc === null ? '' : `,"enableAigcCreative":${aigc}`},"enableStarCreative":${star},"deepExternalAction":576,"overallROICostItems":[3,4],`
    + `"ecpRoi2Goal":${roi},"budget":"${budget}","scheduleType":${schedule[0]}${schedule[0] === 2 ? `,"startTime":"${schedule[1]}","endTime":"${schedule[2]}"` : ''},"QCPXMode":${qcpx}`
    + `${shipping === null ? '' : `,"smartShippingInsuranceMode":${shipping}`}${installment === null ? '' : `,"smartInstallmentMode":${installment}`}},`
    + `"productTagsMap":${tags},"createMultiProductsCreative":[${entries.join(',')}],"creativeSetting":{"hideInAweme":${hide},"iesCoreUserId":"1"}},"boundUserID":${JSON.stringify(uids)},"adName":"${name}"}`;



/** What a platform that keeps what it is told does with an update body of the 乘方 form. */
export function applyOverallUpdate(plan, body) {
    const u = body.orderInfo.adUpdateInfo;
    Object.assign(plan, {
        budget: u.budget, ecpRoi2Goal: u.ecpRoi2Goal, deepExternalAction: u.deepExternalAction, scheduleType: u.scheduleType, qcpxMode: u.QCPXMode, star: u.enableStarCreative, costItems: u.overallROICostItems,
    });
    if (u.scheduleType === 1) plan.endTime = FAR_END;
    else { plan.startTime = u.startTime; plan.endTime = u.endTime; }
    if (Object.hasOwn(u, 'enableAigcCreative')) plan.aigc = u.enableAigcCreative;
    if (body.adName) plan.name = body.adName;
    const old = plan.pairs;
    plan.pairs = body.orderInfo.createMultiProductsCreative.map((c) => {
        const had = old.find((p) => p.productId === c.productId && p.awemeUid === c.awemeUID);
        const proceduralCreative = base.savedProceduralOf(c.createCreativeInfo.proceduralCreative, had?.proceduralCreative);
        return had ? { ...had, hideInAweme: c.createCreativeInfo.creativeSetting.hideInAweme, proceduralCreative } : {
            productId: c.productId, awemeUid: c.awemeUID, awemeSource: 0, hideInAweme: c.createCreativeInfo.creativeSetting.hideInAweme, creativeSource: '', proceduralCreative,
            ...(c.channelInfo === undefined ? {} : { channelInfo: c.channelInfo }),
        };
    });
    plan.creativeCombineType = plan.pairs.some((x) => base.holdsMaterials(x.proceduralCreative)) ? 2 : 0;
    delete plan.products;
    plan.boundUsers = [...(body.boundUserID ?? [])];
    plan.modifyTime = '1789500999';
}

/**
 * The fake platform (a `pageFactory` handler): the 全域 one of qianchuan-edit-form-helpers.mjs, with the 乘方 plans and endpoints on top. A plan with `pairs` is a 乘方 plan: its GET adDetail
 * (the first read, which tells the scene) and its POST adDetailSectional answer in the 乘方 shape, and its ad/update applies the 乘方 body.
 * `state.write` (the modes of the 全域 platform that make sense here): 'ok' | 'nodata' | 'stranger' | 'refuse' | 'login' | 'wall' | 'lost' | 'empty' | 'ignored' | 'sideeffect' (the budget moves too) |
 *   'selfchange' | 'normalize' (the first pair\'s hideInAweme goes off) | 'derived' | 'startshift' | 'endshift' | 'dropped' (the last pair is not kept) | 'longtermmove' (a plan made long-term gets today as its start) | 'sourcecleared' (the stored creativeSource of every pair and of the plan, the 抖音号's nickname, is cleared: a GUESS about the platform) |
 *   'planuid' (the plan-level creativeSetting.iesCoreUserId of the detail follows the first 抖音号 of the plan after an update: an ASSUMPTION about the platform, the default is that it stays)
 * `state.awemes` uid -> the lookup row (null: the lookup does not return it); `state.pairFlags` `${product}:${uid}` -> overrides of the row of the lookup with the product (action 11);
 * `state.suggest` { ecpRoi2Goal, roi2UpperBound }; `state.deliveryTypes` product -> the flagged list;
 * `state.onSectional(id, n)` before the n-th sectional answer; `state.sectionalBroken(id, n)` replaces it; `state.sectionalPatch(data, k)` may change the data of the k-th sectional answer given AFTER the update;
 * `state.firstBroken(id)` replaces the first GET adDetail; `state.awemeBroken(q, n)` replaces an aweme-list answer; `state.suggestBroken(n)` the n-th suggestion; `state.bodies` collects the update bodies,
 * `state.sectionalBodies` the sectional read bodies, `state.awemeQueries`, `state.suggestBodies`, `state.deliveryQueries` the others.
 */
export function platform(state) {
    const inner = base.platform(state);
    let sectionals = 0;
    let suggests = 0;
    let awemeReads = 0;
    let written = false;
    let sinceWrite = 0;
    const planOf = (id) => (Object.hasOwn(state.plans, id) && Array.isArray(state.plans[id].pairs) ? state.plans[id] : null);
    return async (req) => {
        const { url, body } = req;
        const p = url.pathname;
        const q = Object.fromEntries(url.searchParams);
        if (p === P.adDetail && planOf(q.adId) !== null) {
            state.adDetailQueries.push(url.search);
            const broken = state.firstBroken?.(q.adId);
            if (broken !== undefined) return broken;
            return sectionalOf(q.adId, planOf(q.adId), state.catalog);
        }
        if (p === DETAIL_PLUS_PATH && Object.hasOwn(state.plans, q.adid)) {
            state.detailPlusReads.push(q.adid);
            return adDetailPlusOf(q.adid, state.plans[q.adid]);
        }
        if (p === P.sectional) {
            sectionals += 1;
            state.sectionalBodies.push(body);
            const id = body?.adId;
            state.onSectional?.(id, sectionals);
            const broken = state.sectionalBroken?.(id, sectionals);
            if (broken !== undefined) return broken;
            if (planOf(id) === null) return { status_code: 40004, message: '计划不存在' };
            const answer = sectionalOf(id, planOf(id), state.catalog);
            if (written) {
                sinceWrite += 1;
                state.sectionalPatch?.(answer.data, sinceWrite);
            }
            return answer;
        }
        if (p === P.awemeList) {
            awemeReads += 1;
            state.awemeQueries.push(q);
            const broken = state.awemeBroken?.(q, awemeReads);
            if (broken !== undefined) return broken;
            const uids = String(q.awemeUids ?? '').split(',').filter(Boolean);
            const rows = uids.filter((u) => state.awemes[u] !== null && state.awemes[u] !== undefined).map((u) => {
                const row = state.awemes[u];
                if (q.action !== '11' || !q.productId) return row;
                return { ...row, productInfo: { id: q.productId, price: '1990' }, ...(state.pairFlags[`${q.productId}:${u}`] ?? {}) };
            });
            return ok({ bindAwemeUserInfos: rows, pagination: { page: '1', pageSize: String(uids.length), totalPage: String(rows.length ? 1 : 0), totalNum: String(rows.length) } });
        }
        if (p === P.suggestion) {
            suggests += 1;
            state.suggestBodies.push(body);
            const broken = state.suggestBroken?.(suggests);
            if (broken !== undefined) return broken;
            return ok({ getSuggestedRoiGoalOutputs: [{ ecpRoi2Goal: state.suggest.ecpRoi2Goal, roi2UpperBound: state.suggest.roi2UpperBound, whiteListMap: {} }] });
        }
        if (p === P.deliveryType) {
            state.deliveryQueries.push(q);
            const ids = String(q.productIds ?? '').split(',');
            return ok({ results: Object.fromEntries(ids.map((id) => [id, state.deliveryTypes[id] ?? []])), extra: {}, desc: Object.fromEntries(ids.map((id) => [id, []])) });
        }
        if (p === P.update && planOf(body?.adId) !== null) {
            state.bodies.push(body);
            written = true;
            state.onUpdate?.(body);
            const mode = state.write;
            if (mode === 'wall') return raw({ sent: true, status: 429, text: '{}', headerNames: [] });
            if (mode === 'refuse') return { status_code: 40001, message: `计划状态不允许编辑 ${state.shop ?? SHOP}` };
            if (mode === 'login') return { status_code: 40101, message: '登录信息已失效，请重新登录' };
            const plan = state.plans[body.adId];
            if (mode !== 'ignored') applyOverallUpdate(plan, body);
            if (mode === 'sideeffect') plan.budget = '45600000';
            if (mode === 'selfchange') Object.assign(plan, { adDeliveryType: 2, adDeliveryName: '审核中', editable: false, editMsg: '计划审核中' });
            if (mode === 'normalize') plan.pairs[0] = { ...plan.pairs[0], hideInAweme: false };
            if (mode === 'derived') plan.derivedKeys = true;
            if (mode === 'planuid') plan.planIes = awemesOf(plan)[0] ?? '0';
            if (mode === 'startshift') plan.startTime = String(Number(plan.startTime) + 1);
            if (mode === 'endshift') plan.endTime = String(Number(plan.endTime) + 86400);
            if (mode === 'dropped') plan.pairs = plan.pairs.slice(0, -1);
            if (mode === 'sourcecleared') { plan.pairs = plan.pairs.map((p) => ({ ...p, creativeSource: '' })); plan.planSource = ''; }
            if (mode === 'longtermmove' && plan.scheduleType === 1) plan.startTime = String(bj(TODAY));
            if (mode === 'lost') throw lostConnection();
            if (mode === 'empty') return raw({ sent: true, status: 200, text: '', contentType: 'application/json', headerNames: [] });
            if (mode === 'nodata') return { status_code: 0, message: 'success' };
            if (mode === 'stranger') return ok({ adId: OTHER_PLAN });
            return ok({ adId: body.adId });
        }
        return inner(req);
    };
}

/** A fresh platform: the 全域 one, with a 乘方 plan (PLAN) and a 全域 one (OTHER_PLAN), the account of the live read (A/B version 1 for AIGC, inAutoAwemeMaterial and the materials flags on). */
export const fresh = (over = {}) => {
    const { whitelist, plans, ...rest } = over;
    const state = base.fresh({
        plans: plans ?? { [PLAN]: overallPlan(), [OTHER_PLAN]: base.formPlan({ name: '测试计划B', products: [P2], creatives: { [P2]: base.creative(P2) } }) },
        whitelist: {
            uni_material_unlimited: false, gray_block_material_cancel: false, uni_modify_delivery_date: true, hitProductNobidAllowList: false, inFrozenStarWhiteList: true,
            inAutoAwemeMaterial: true, overall_product_multi_material_pair_relaxation: true, overall_product_multi_unlimit_material: true, inSmartShippingInsuranceWhiteList: false,
            inSmartInstallmentWhiteList: false, isHitCofundedAdWhiteList: false, qcpx_default_open_offline: true, ...(whitelist ?? {}),
        },
        ...rest,
    });
    state.awemes ??= { [AWEME]: awemeRow(AWEME), [AWEME2]: awemeRow(AWEME2, { authTypes: [2] }), [AWEME3]: awemeRow(AWEME3, { authTypes: [3] }) };
    state.pairFlags ??= {};
    state.suggest ??= { ecpRoi2Goal: 2.8, roi2UpperBound: 12 };
    state.deliveryTypes ??= {};
    state.sectionalBodies = [];
    state.detailPlusReads = [];
    state.awemeQueries = [];
    state.suggestBodies = [];
    state.deliveryQueries = [];
    return state;
};

/** `dy qianchuan <name> …argv` through the real dispatch on the 乘方 fake platform (every run asserts its cleanup, as makeGo of the 全域 helpers does). */
export function makeGo(module, name) {
    return async function go(argv, state, { env = {}, context, expectMade = 1, now = NOW, csrf, onSleep } = {}) {
        const factory = pageFactory(platform(state), { ...(context === undefined ? {} : { context }), ...(csrf === undefined ? {} : { csrf }) });
        const r = await base.runAt(argv, module, name, factory, { env, now, onSleep });
        assert.equal(factory.closed, factory.made, `every transport that was made was closed (${argv.join(' ')})`);
        assert.equal(factory.made, expectMade, `transports made (${argv.join(' ')})`);
        return { ...r, factory, seen: seenOf(factory), state };
    };
}

export const item = base.item;
export const updatesOf = base.updatesOf;
export const otherWritesOf = base.otherWritesOf;
export const noSecrets = base.noSecrets;
export { AAVID, USER, pageFactory, raw, seenOf };
