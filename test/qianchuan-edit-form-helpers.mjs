// Shared by the tests of the 千川 whole-form edit commands (plan-edit-detail, plan-edit-products, plan-edit-form-aigc, plan-edit-qcpx, plan-edit-start; not a test
// file: no ".test." in the name). A fake 千川 platform behind the REAL page transport (qianchuan-write-helpers.mjs): it answers adDetail in the STRUCTURE of the one
// real answer seen (every key of it, with made-up values), and every other request in the shape the edit page's own code reads (user/info with abInfo.parameters,
// get-whitelist, preCheckOperation, the two submit gates, get-aweme-info-by-id with a get-aweme-list-v2 row, blockVideoMaterial, check-text, get-product-detail,
// list-products (the product picker's rows for a product being added: one row per product of the catalog, available unless a test marks it), batch-get-brother-ad, ad/update). The update endpoint APPLIES the body it is sent to the plan it holds, the way a platform that keeps what it is told would, so a
// read-back sees what the request said. Every id, name and number here is made up.
import assert from 'node:assert/strict';
import { main } from '../src/cli.mjs';
import { AAVID, GFVERSION, OTHER_AAVID, OTHER_SHOP, SHOP, USER, lostConnection, pageFactory, raw, seenOf } from './qianchuan-write-helpers.mjs';

export { AAVID, GFVERSION, OTHER_AAVID, OTHER_SHOP, SHOP, USER, lostConnection, pageFactory, raw, seenOf };

export const PLAN = '1000000000000000001';
export const OTHER_PLAN = '1000000000000000002';
export const BROTHER = '1000000000000000003';
export const ORDER = '1100000000000000001';
export const AWEME = '9200000000000011';
export const NICK = '测试昵称甲';
export const P1 = '3600000000000000011';
export const P2 = '3600000000000000012';
export const P3 = '3600000000000000013';
/** In the catalog but marked undeliverable by get-product-detail (desc). */
export const P4 = '3600000000000000014';
/** In the catalog without channel and without tags. */
export const P5 = '3600000000000000015';
/** Not in the catalog at all. */
export const P6 = '3600000000000000016';
/**
 * A product channel as the page keeps it: `channelInfo.channel`, an object (the product card prints `channel.channelId`; index~5, index~13, index~19), sent as it is in
 * orderInfo.productChannelMap[id]. Only `channelId` is the page's; `channelType` stands for whatever else such an object carries.
 */
export const CHANNEL = Object.freeze({ channelId: '4100000000000000002', channelType: 1 });

export const P = Object.freeze({
    adDetail: '/ad/api/creation/v1/ad/adDetail',
    userInfo: '/ad/api/v1/account/user/info',
    whitelist: '/ad/api/v1/account/user/get-whitelist',
    preCheck: '/ad/api/creation/v1/ad/preCheckOperation',
    shopLimit: '/ad/api/v1/account/shop/get-shop-limit-status',
    risk: '/ad/api/creation/v1/aweme/get-account-risk-defense',
    aweme: '/ad/api/creation/v1/aweme/get-aweme-info-by-id',
    blocks: '/ad/api/creation/v1/ad/blockVideoMaterial',
    checkText: '/ad/api/creation/v1/material/check-text',
    productDetail: '/ad/api/creation/v1/product/get-product-detail',
    listProducts: '/ad/api/creation/v1/product/list-products',
    brother: '/ad/api/creation/agw/batch-get-brother-ad',
    update: '/ad/api/creation/v1/ad/update',
});
/** The reads of a run that can build the form, in order (no identity precheck, no added product, no brother). */
export const FORM_READS = [
    `GET ${P.adDetail}`, `GET ${P.userInfo}`, `GET ${P.whitelist}`, `POST ${P.preCheck}`, `GET ${P.shopLimit}`, `GET ${P.risk}`, `GET ${P.aweme}`, `GET ${P.blocks}`, `GET ${P.checkText}`,
];
export const UPDATE = `POST ${P.update}`;
/** One lookup of the product picker (list-products, the product's id as the keyword): a run that ADDS products makes one per added product, after get-product-detail and again just before the send. */
export const PICK = `GET ${P.listProducts}`;
export const DETAIL = `GET ${P.adDetail}`;
export const BLOCKS = `GET ${P.blocks}`;
/** Every write path of the 千川 plan commands: a whole-form command reaches none of them but ad/update. */
export const OTHER_WRITE_PATHS = ['/ad/api/pmc/v1/batch_update_operation', '/ad/api/data/v1/creation/batch_update_budget', '/ad/api/pmc/v1/ad/name/update',
    '/ad/api/pmc/v1/uni-promotion/ad/update_uni_promotion_roi', '/ad/api/pmc/v1/batch_update_schedule_type', '/ad/api/creation/agw/batchUpdateAdDailyDeliverySeconds',
    '/ad/api/creation/uni-prom/batch-update-aigc-creative-status', '/ad/api/creation/v1/ad/create'];

/** The pinned clock of every run: 2026-10-01 12:00:00 Beijing time. */
export const NOW = Date.UTC(2026, 9, 1, 4, 0, 0);
export const TODAY = '2026-10-01';
/** Unix seconds of a Beijing-time wall clock. */
export const bj = (date, time = '00:00:00') => {
    const [y, m, d] = date.split('-').map(Number);
    const [hh, mm, ss] = time.split(':').map(Number);
    return Date.UTC(y, m - 1, d, hh - 8, mm, ss) / 1000;
};

/** One creative of createMultiProductsCreative as the real answer carries it (a 智能优选 creative: no material). */
export const creative = (productId, over = {}) => ({
    productId, isUserEdit: false,
    createCreativeInfo: {
        creativeType: 2,
        creativeSetting: { iesCoreUserId: AWEME, hideInAweme: true, enableComment: true, enableCreativeAutoGenerate: false, creativeCategory: { categoryFirst: '1', categorySecond: '2', categoryThird: '3' }, creativeSource: NICK },
        proceduralCreative: {},
    },
    ...over,
});

/** The catalog of products (what get-product-detail answers and what goodsInfos shows for them). */
export const catalog = () => ({
    [P1]: { name: '测试商品11', tags: [101, 102], channel: 3, desc: undefined },
    [P2]: { name: '测试商品12', tags: [103], channel: CHANNEL, desc: undefined },
    [P3]: { name: '测试商品13', tags: [104], channel: undefined, desc: undefined },
    [P4]: { name: '测试商品14', tags: [105], channel: undefined, desc: { 3: '暂不支持' } },
    [P5]: { name: '测试商品15', tags: undefined, channel: undefined, desc: undefined },
});

/** One plan the platform holds: a 全域 推商品 控成本 plan with dates, 智能优选 only, AIGC on, QCPX on, one product. */
export const formPlan = (over = {}) => ({
    name: '测试计划A', marGoal: 1, smartBidType: 0, adlabScene: 0, deepExternalAction: 576, budget: '30000000', ecpRoi2Goal: 2.5,
    scheduleType: 2, startTime: String(bj('2026-10-10')), endTime: String(bj('2026-10-30', '23:59:59')), qcpxMode: 2, aigc: true, star: false, costItems: [],
    adOptType: 1, adDeliveryType: 5, adDeliveryName: '已暂停', modifyTime: '1789500000', products: [P1], creatives: { [P1]: creative(P1) }, aweme: AWEME, planCreativeUser: AWEME,
    editable: true, editMsg: '', aigcEditable: true, qcpxAllowed: true, goodsChannel: {},
    ...over,
});

/** A goodsInfos row: the product's facts (every key of the real row, made-up values); `channel` only when the test gives the plan one for it. */
const goodsRow = (id, cat, plan) => ({
    id, price: '1990', sellNum: '12', shopId: SHOP, priceHigher: '1990', priceLower: '1990', discountPrice: '1890', stockNum: '50', isDepositPresale: false, auditTime: '1780000000',
    doudianInPool: true, isProductNew: false, isRecommended: false, commentNum: '3', commentGood: '3', commentPercent: '100', isBlueSea: false, payType: '1', purchasableStockNum: '50',
    channelEndTime: '0', promotionId: `5${id.slice(1)}`, checkStatus: '3', status: '0', putStatus: '1', canNewProductBoostForMall: false, isHighSalesPotential: false, isKeyExplosivePool: false,
    isDiscountedPool: false, canDeliveryInContentDomain: true, isDouMarketCrossSupplierProduct: false, isNewProductToGrow: false, isTrendProduct: false, isMac: false, isExtraTrendProduct: false,
    createTime: '1770000000', canDeliveryVerticalImage: true, name: cat?.name ?? '测试商品', image: { uri: 'tos-ceshi/p', urlList: ['https://example.invalid/p.png'] },
    categoryDetail: { firstCid: '1', secondCid: '2', thirdCid: '3', fourthCid: '0', isLeaf: true, firstCname: '类一', secondCname: '类二', thirdCname: '类三', fourthCname: '' },
    productType: 0, checkCategoryType: 0, productPreSellType: 0, mainImageUrl: 'https://example.invalid/m.png', rtbSaleScoreLimitStatus: 0, brandSaleScoreLimitStatus: 0,
    squareImageList: [{ height: '800', width: '800', webUri: 'tos-ceshi/s', webUrl: 'https://example.invalid/s.png', productPicType: 1 }],
    recommendReasons: ['测试'], boostReason: '', recommendRemark: '', checkTotalPreSellType: 0, shopName: '测试店铺', url: 'https://example.invalid/d', priceLevel: 1,
    ...(cat?.tags ? { ecpProductTagList: cat.tags, ecpProductTagText: cat.tags.map((v) => ({ label: '标签', desc: '', value: v })) } : {}),
    activityTagConfig: {},
    ...(Object.hasOwn(plan.goodsChannel, id) ? { channel: plan.goodsChannel[id] } : {}),
});

/** A boundUser / userInfoMap entry: the 抖音号's profile. */
const profile = (id) => ({
    id, shortId: '123456', isPreferentialPrice: false, isAwemePostPunish: false, isExcellentLiveRoom: false, isAwemeC: false, name: NICK,
    smallAvatar: { imageMode: 1, uri: 'tos-ceshi/a', urlList: ['https://example.invalid/a1.png', 'https://example.invalid/a2.png'] }, uniqueId: 'ceshi_unique_a',
});

/** The adDetail answer for a plan: EVERY key of the real answer's structure, with made-up values (the settings from `plan`). */
export function adDetailOf(id, plan, cat = catalog()) {
    return {
        status_code: 0, message: 'success',
        data: {
            adDetailInfo: {
                id, orderId: ORDER, startTime: plan.startTime, endTime: plan.endTime, deliverySeconds: '0', budget: plan.budget, compensationConvert: '0', createTime: '1789000000',
                modifyTime: plan.modifyTime, ...(plan.ecpRoi2Goal === undefined ? {} : { ecpRoi2Goal: plan.ecpRoi2Goal }), productNewOpen: false, isProductNewOpened: false,
                existSeparateNewProductBoost: false, isShopOfficialUser: false, hasRebateRedPacket: false, hitPureOrderPayActivity: false, hitRefundUpgradeActivity: false,
                authorHitPureOrderPayGray: false, authorPureBlockHitGray: false, isMultiAwemeUid: false, autoAwemeMaterial: false, loadAutoPairQuota: '0', name: plan.name,
                marGoal: plan.marGoal, promWay: 0, scheduleType: plan.scheduleType, externalAction: 96, externalActionName: '商品购买', deepExternalAction: plan.deepExternalAction,
                deepExternalActionName: '净成交ROI', budgetMode: 0, pricingType: 9, smartBidType: plan.smartBidType, flowControlMode: 0, adDeliveryType: plan.adDeliveryType,
                adDeliveryName: plan.adDeliveryName, adOptType: plan.adOptType, creativeType: 2,
                creativeSetting: {
                    iesCoreUserId: plan.planCreativeUser, hideInAweme: true, enableComment: true, enableCreativeAutoGenerate: false, dynamicCreative: false, creativeCategory: { categoryFirst: '1', categorySecond: '2', categoryThird: '3' }, creativeSource: NICK,
                    ...(plan.derivedKeys ? { creativeKeywords: [] } : {}),
                },
                proceduralCreative: {}, adLimits: [],
                campaignInfo: { id: '1200000000000000001', name: '测试广告组', marGoal: plan.marGoal, campaignStatusType: 1, budgetMode: -1, campaignType: 1, campaignScene: 0, campaignTypeView: 1 },
                labAdType: 0,
                autoManageCmd: {
                    enableAutoManage: true, enableFollowMaterial: false, enableAutoPause: false, primaryAid: '0', enableAigcCreative: plan.aigc, enableStarCreative: plan.star,
                    isMultiAwemeUid: false, noAwemeUid: false, enableCrossMargoalCreative: false, autoManageStrategyCmd: 0, adlabMode: 1, adlabScene: plan.adlabScene,
                },
                highlightCheckbox: 0, creativeCombineType: plan.creativeCombineType ?? 0,
                createMultiProductsCreative: plan.products.filter((p) => plan.creatives[p]).map((p) => plan.creatives[p]).concat(plan.extraCreatives ?? []),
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
                adDeliveryHints: [], overallRoiCostItems: plan.costItems, roi2EffectiveDelivery: 3, awemeUidCntMap: {}, smartShippingInsuranceCalStatus: 0, deliveryCofundedAdStatus: 0,
                weekSchedule: [[], [], [], [], [], [], []],
                ...(plan.derivedKeys ? { audienceCoverageCount: '1234567' } : {}),
                ...(plan.extraInfo ?? {}),
            },
            goodsInfos: plan.products.map((p) => goodsRow(p, cat[p], plan)),
            roomInfos: [{ uniPromDelivering: false, anchor: profile(plan.aweme) }],
            boundUser: plan.boundUsers ? plan.boundUsers.map(profile) : [profile(plan.aweme)],
            orderKeywordInfo: { isIntelligent: false, wordCount: '0', keywordList: [] },
            userInfoMap: { [plan.aweme]: profile(plan.aweme) },
        },
    };
}

/** The 抖音号 row get-aweme-info-by-id answers (the get-aweme-list-v2 row shape, marGoal 1). */
export const awemeInfo = (over = {}) => ({
    userId: AWEME, hasShopPermission: true,
    awemeUserInfo: { id: over.userId ?? AWEME, name: NICK, uniqueId: 'ceshi_unique_a', showId: 'ceshi_show_a', shortId: 'ceshi_short_a' },
    authTypes: [2], highestAuthType: 5, authStatus: 2, multiAwemeUniPromAuthStatus: 1, startTime: '1780000000', endTime: '1900000000',
    isAwemeC: false, isCancellationProgress: false, authorPureBlockHitGray: false,
    allianceInfo: { isAllianceTalent: false, allowAllianceTalentAutoAuth: false },
    productUniPromApplyInfo: { applyType: 0, canApply: false, canControl: false, hasApplied: false, hasAuthorized: true },
    productUniPromInfo: { isAllowMall: true },
    ...over,
});

const ok = (data) => ({ status_code: 0, message: 'success', data });

/**
 * One row of list-products as the picker's page code reads it (product-picker.mjs pickerRow): { productInfo, channel?, grayOutCheckResults? }, available by default; `info` changes the
 * product (isCreateRoi2Limit, createRoi2LimitAdId, isInUniPromShop, roi2ShopAuthStatus …), `row` the row (grayOutCheckResults, channel). Every value is made up.
 */
export const pickerRow = (id, { info = {}, row = {} } = {}) => ({
    productInfo: {
        id, productId: id, name: `测试商品${id.slice(-2)}`, priceLower: 1990, sellNum: 12, purchasableStockNum: 50, auditTime: '1780000000',
        categoryDetail: { firstCname: '类一', secondCname: '类二', thirdCname: '类三', fourthCname: '' }, ecpProductTagText: [{ label: '测试标签', desc: '' }],
        isInUniPromShop: false, isCreateRoi2Limit: false, hasRelatedStarTask: false, shopName: '测试店铺',
        ...info,
    },
    ...row,
});

/**
 * What the platform makes of the self-selected materials an update body carries (plan-edit-materials): the SAVED shape of a creative's proceduralCreative, as SEEN in the first real run (2026-10-15,
 * one 控成本 test plan, names and kinds): a video is saved as { awemeItemId '0', materialId (a NEW id the platform makes for the plan's reference), videoDuration (text), legoMid (the LIBRARY
 * materialId that was sent as materialID), videoId, itemSource 0, coverImage { height, width (texts), webUri, webUrl }, imageMode, playResource { imageMode 0, uri '', urlList [address] } }, a title as
 * { isDynamic false, materialId (a new id), title }; `{}` when the body carries none (what a smart-only creative holds). What it does when a saved material is SENT AGAIN (the round trip: the page sends the
 * saved materialId as materialID) was not seen: the fake keeps the saved entry as it was (an ASSUMPTION).
 */
export const planMaterialId = (libraryId) => String(BigInt(libraryId) + 6000000000000000000n);
export const titleMaterialId = (text) => String(8000000000000000000n + BigInt([...String(text)].reduce((a, ch) => (a * 31 + ch.codePointAt(0)) % 1000000007, 7)));
export const savedVideoOf = (sent, held = []) => {
    const had = held.find((v) => v.materialId === sent.materialID);
    if (had !== undefined) return JSON.parse(JSON.stringify(had));
    // 抖音号主页视频（itemSource 1）按 2026-12-14 真实计划详情的形状保存（名字与类型照实，值是编的）：awemeItemId、平台新做的 materialId 与 legoMid、作品标题
    if (sent.itemSource === 1) {
        return {
            awemeItemId: sent.awemeItemId, materialId: String(5000000000000000000n + BigInt(sent.awemeItemId) % 1000000000000n), videoDuration: '28', legoMid: String(7000000000000000000n + BigInt(sent.awemeItemId) % 1000000000000n),
            videoId: sent.videoId, itemSource: 1,
            coverImage: { height: String(sent.coverImage.height), width: String(sent.coverImage.width), webUri: sent.coverImage.webUri, webUrl: 'https://example.invalid/private/cover.image?sign=1' },
            imageMode: sent.imageMode, playResource: { imageMode: '0', uri: '', urlList: [`https://${sent.teaParams?.uri ?? 'example.invalid/v'}`] }, title: sent.title,
        };
    }
    return {
        awemeItemId: '0', materialId: planMaterialId(sent.materialID), videoDuration: '20', legoMid: sent.materialID, videoId: sent.videoId, itemSource: 0,
        coverImage: { height: String(sent.coverImage.height), width: String(sent.coverImage.width), webUri: sent.coverImage.webUri, webUrl: sent.coverImage.webUrl },
        imageMode: sent.imageMode, playResource: { imageMode: 0, uri: '', urlList: [`https://${sent.teaParams?.uri ?? 'example.invalid/v'}`] },
        ...(sent.generateMode === undefined ? {} : { generateMode: sent.generateMode }),
    };
};
export const savedTitleOf = (sent) => ({
    isDynamic: false, materialId: sent.materialID ?? titleMaterialId(sent.title), title: sent.title, ...(sent.generateMode === undefined ? {} : { generateMode: sent.generateMode }),
});
export const savedProceduralOf = (p, held = {}) => {
    const videos = (p?.videoMaterial ?? []).map((v) => savedVideoOf(v, held.videoMaterial ?? []));
    const titles = (p?.titleMaterial ?? []).map(savedTitleOf);
    return videos.length || titles.length ? { videoMaterial: videos, titleMaterial: titles } : {};
};
/** Whether a saved proceduralCreative holds a self-selected material (the platform sets the plan's adDetailInfo.creativeCombineType to 2 then, 0 when no creative does: 0 -> 2 was seen; 2 -> 0 is an ASSUMPTION). */
export const holdsMaterials = (proc) => (proc?.videoMaterial?.length ?? 0) + (proc?.titleMaterial?.length ?? 0) > 0;

/** A row of the 视频库 listing as the picker's converter reads it (grade A shape: qianchuan materials --type video --raw), with made-up values. */
export const libraryRow = (n, over = {}) => ({
    itemId: `v0200fg10000cabcdefg${n}hijklmnopqrstuv${n}`, materialId: String(1000000000000000100n + BigInt(n)), title: `测试视频${n}.mp4`, imageMode: 15, duration: 12.5, width: 720, height: 1280,
    ratio: 0.56, size: '1611380', md5: 'c'.repeat(32), source: 45, createTime: '2026-10-14T15:01:18+08:00', auditStatus: 1, materialDeliveryStatus: 2, aigc: false,
    videoUrl: { uri: '', urlList: [`https://example.invalid/play/${n}.mp4?sign=abc${n}`, `https://example.invalid/play2/${n}.mp4`] },
    imageUrl: { uri: `tos-cn-p-0000/cover${n}`, imageMode: 15, urlList: [`https://example.invalid/cover/${n}.jpeg`], width: 720, height: 1280 },
    ...over,
});
/** The 视频库 listing (GET video-list) over a handler: `state.library` is the list of rows; every other request goes to the handler. */
export const withLibrary = (handler, state) => (req) => {
    if (req.url.pathname !== '/ad/api/creation/material/video-list') return handler(req);
    const page = Number(req.url.searchParams.get('page'));
    const size = Number(req.url.searchParams.get('pageSize'));
    state.libraryReads = (state.libraryReads ?? 0) + 1;
    const rows = state.library ?? [];
    return { status_code: 0, message: 'success', data: { personalVideos: rows.slice((page - 1) * size, page * size), total: String(rows.length), hasMore: page * size < rows.length, isHitWhiteList: false } };
};

/** 商品挂车视频列表（GET get-items-by-product）的一行，形状照 2026-12-14 真实应答（名字与类型），值是编的。 */
export const awemeItemRow = (n, over = {}) => ({
    itemId: String(7719000000000000000n + BigInt(n)), title: `测试主页视频标题${n} #测试`, imageUrl: { uri: `tos-cn-i-dy/aweme${n}`, urlList: [`https://example.invalid/aweme/${n}.jpeg?x-signature=s${n}`] },
    itemOption: { firstGoodsInner: true }, createTime: '1797226783', authorUid: '9200000000000011', duration: 28.885, width: 1080, height: 1920, videoId: `v0200fg10000aweme${n}abcdefghijklmn`,
    statistics: { viewCnt: '0', likeCnt: '0', shareCnt: '0', commentCnt: '0' }, reasonCode: '', lowEfficiency: false, firstPublish: true, similarRisk: false, highQuality: false, aigc: false, poorQuality: false,
    ownerCopy: false, commissionInfo: { commissionStatus: 0, commissionRatio: 13, commissionName: '投放期', commissionValid: true }, isDarkWatermark: false, isExtremelySimilar: false,
    videoUrl: { urlList: [`https://example.invalid/aweme-play/${n}/?sign=p${n}`] }, auditSuggestions: { ad: [], content: [] }, auditRecords: [],
    ...over,
});
/** 商品挂车视频列表（GET get-items-by-product）over a handler: `state.items` 是行；`state.itemsQueries` 记下每次的查询。 */
export const withItems = (handler, state) => (req) => {
    if (req.url.pathname !== '/ad/api/creation/material/get-items-by-product') return handler(req);
    (state.itemsQueries ??= []).push(Object.fromEntries(req.url.searchParams));
    return { status_code: 0, message: 'success', data: { videoList: state.items ?? [], cursor: '', hasMore: state.itemsHasMore === true, isHitWhiteList: false } };
};

/** What a platform that keeps what it is told does with an update body: every setting of the form into the plan, products and creatives from the body. */
export function applyUpdate(plan, body) {
    const u = body.orderInfo.adUpdateInfo;
    Object.assign(plan, {
        budget: u.budget, ecpRoi2Goal: u.ecpRoi2Goal, deepExternalAction: u.deepExternalAction, scheduleType: u.scheduleType, qcpxMode: u.QCPXMode, star: u.enableStarCreative, costItems: u.overallROICostItems,
    });
    if (u.startTime !== undefined) plan.startTime = u.startTime;
    if (u.endTime !== undefined) plan.endTime = u.endTime;
    if (Object.hasOwn(u, 'enableAigcCreative')) plan.aigc = u.enableAigcCreative;
    if (body.adName) plan.name = body.adName;
    const ids = body.orderInfo.createMultiProductsCreative.map((c) => c.productId);
    const creatives = {};
    for (const c of body.orderInfo.createMultiProductsCreative) {
        creatives[c.productId] = plan.creatives[c.productId] ?? creative(c.productId, {
            isUserEdit: c.isUserEdit,
            createCreativeInfo: {
                creativeType: c.createCreativeInfo.creativeType,
                creativeSetting: { iesCoreUserId: c.createCreativeInfo.creativeSetting.iesCoreUserId, hideInAweme: c.createCreativeInfo.creativeSetting.hideInAweme, enableComment: true, enableCreativeAutoGenerate: false, creativeCategory: { categoryFirst: '1', categorySecond: '2', categoryThird: '3' }, creativeSource: c.createCreativeInfo.creativeSetting.creativeSource },
                proceduralCreative: {},
            },
        });
    }
    // the self-selected materials the body carries are kept as the platform would save them; a body that carries none leaves a smart-only creative as it was ({})
    for (const c of body.orderInfo.createMultiProductsCreative) {
        const held = creatives[c.productId].createCreativeInfo.proceduralCreative;
        creatives[c.productId].createCreativeInfo.proceduralCreative = savedProceduralOf(c.createCreativeInfo.proceduralCreative, held);
    }
    plan.creativeCombineType = Object.values(creatives).some((x) => holdsMaterials(x.createCreativeInfo.proceduralCreative)) ? 2 : 0;
    plan.products = ids;
    plan.creatives = creatives;
    plan.goodsChannel = { ...(body.orderInfo.productChannelMap ?? {}) };
    plan.modifyTime = '1789500999';
}

/**
 * The fake platform. `state.plans` holds the plans (by id); `state.write` decides what ad/update does:
 *   'ok' applies the body and answers data { adId }       'nodata' applies it, answers status_code 0 without data      'stranger' applies it, names another adId
 *   'refuse' answers a refusal, applies nothing           'login' / 'wall' answer the platform's login words / a 429   'lost' applies it, then the connection drops
 *   'empty' applies it, answers an empty 200              'ignored' answers ok, applies nothing
 *   'sideeffect' applies it and changes the budget too    'selfchange' applies it and moves only fields that change by themselves (delivery state, a permission flag, a product's sales)
 *   'normalize' applies it and turns hideInAweme of the first creative off (a setting nobody asked for)
 *   'nocreative' applies it but keeps no creative for the last product (the products read right, the creatives do not)
 *   'yuntu' applies it and fills productIdAndYuntuBrandId for every product (a product-keyed map that goes from empty to full)
 *   'startshift' applies it and keeps the plan's start one second after the one it was sent (the day is right, 00:00:00 is not)
 *   'endshift' applies it and moves the plan's end one day later (a setting the request carried unchanged)
 *   'derived' applies it and, from then on, the plan's detail carries the two keys the platform adds once a plan has been saved through the edit form (adDetailInfo.audienceCoverageCount, a string
 *             of digits, and adDetailInfo.creativeSetting.creativeKeywords, an empty list) — in every later read, of this run and of the next (plan.derivedKeys)
 * `state.userInfoPatch(data)` may change the data of the user/info answer before it is given (a shape of the account's start-up answer the page does not read);
 * `state.onDetail(id, n)` runs before the n-th adDetail answer (1-based) and may change the plan (another writer); `state.detailBroken(id, n)` replaces the answer;
 * `state.onBlocks(n)` runs before the n-th excluded-materials answer and may change `state.blocks` (another writer); `state.blocksBroken(n)` replaces that answer.
 * `state.onUpdate(body)` runs when the update request arrives (a test's clock may move there: the write takes time);
 * `state.detailPatch(data, k)` may change the `data` of an adDetail answer given AFTER the update request was handled: k is 1 for the first such answer (the read-back), 2 for the next …
 * (what a platform that adds, changes or takes away keys for a while after a write shows); `state.bodies` collects the update bodies, `state.preChecks` the pre-check bodies,
 * `state.adDetailQueries` the adDetail queries.
 */
export function platform(state) {
    let details = 0;
    let blockReads = 0;
    let written = false;
    let detailsSinceWrite = 0;
    return ({ url, body }) => {
        const p = url.pathname;
        const q = Object.fromEntries(url.searchParams);
        if (p === P.userInfo) {
            const data = {
                shopInfo: { shopId: state.shop ?? SHOP }, accountInfo: { advId: url.searchParams.get('aavid'), ecpAccountType: 1, ...(state.accountInfo ?? {}) }, userInfo: { userId: USER },
                abInfo: { parameters: JSON.stringify(state.abParams) },
            };
            state.userInfoPatch?.(data);
            return ok(data);
        }
        if (p === P.whitelist) return ok(state.whitelist);
        if (p === P.adDetail) {
            details += 1;
            state.adDetailQueries.push(url.search);
            const id = q.adId;
            state.onDetail?.(id, details);
            if (state.detailBroken) {
                const broken = state.detailBroken(id, details);
                if (broken !== undefined) return broken;
            }
            if (!Object.hasOwn(state.plans, id)) return { status_code: 40004, message: '计划不存在' };
            const answer = adDetailOf(id, state.plans[id], state.catalog);
            if (written) {
                detailsSinceWrite += 1;
                state.detailPatch?.(answer.data, detailsSinceWrite);
            }
            return answer;
        }
        if (p === P.preCheck) {
            state.preChecks.push(body);
            if (state.preCheckAnswer) return state.preCheckAnswer;
            return ok(state.preCheck);
        }
        if (p === P.shopLimit) return ok(state.shopLimit);
        if (p === P.risk) return ok(state.risk);
        if (p === P.aweme) return state.awemeAnswer ?? ok({ bindAwemeUserInfo: state.aweme });
        if (p === P.blocks) {
            blockReads += 1;
            state.onBlocks?.(blockReads);
            const broken = state.blocksBroken?.(blockReads);
            if (broken !== undefined) return broken;
            return ok(state.blocks);
        }
        if (p === P.checkText) return ok({ dangerWords: state.dangerWords });
        if (p === P.productDetail) {
            state.productQueries.push(body);
            const infos = {};
            const channels = {};
            const desc = {};
            for (const id of body.productIds) {
                const c = state.catalog[id];
                if (!c) continue;
                infos[id] = { id, name: c.name, ...(c.tags ? { ecpProductTagList: c.tags } : {}) };
                if (c.channel !== undefined) channels[id] = { channel: c.channel };
                if (c.desc !== undefined) desc[id] = c.desc;
            }
            return ok({ productInfos: infos, productChannelInfos: channels, desc });
        }
        if (p === P.listProducts) {
            state.pickerQueries.push(q);
            const keyword = q.keyword;
            if (state.pickerAnswer !== undefined) return typeof state.pickerAnswer === 'function' ? state.pickerAnswer(keyword, q, state.pickerQueries.length) : state.pickerAnswer;
            const rows = state.pickerRows !== undefined
                ? state.pickerRows(keyword)
                : Object.keys(state.catalog).filter((id) => id === keyword && state.picker[id] !== null).map((id) => pickerRow(id, state.picker[id] ?? {}));
            return ok({
                productListInfos: rows, pagination: { page: '1', pageSize: '30', totalPage: String(rows.length === 0 ? 0 : 1), totalNum: String(rows.length), cursor: '', hasMore: false },
                productTagDescs: [], extra: {},
            });
        }
        if (p === P.brother) {
            state.brotherBodies.push(body);
            if (state.brotherAnswer) return state.brotherAnswer;
            return ok({ brotherAdIdMap: state.brother ? { [body.AdIDs[0]]: { adId: state.brother, adName: '测试计划B', smartBidType: 7, adlabScene: 0 } } : {} });
        }
        if (p === P.update) {
            state.bodies.push(body);
            written = true;
            state.onUpdate?.(body);
            const mode = state.write;
            if (mode === 'wall') return raw({ sent: true, status: 429, text: '{}', headerNames: [] });
            if (mode === 'refuse') return { status_code: 40001, message: `计划状态不允许编辑 ${state.shop ?? SHOP}` };
            if (mode === 'login') return { status_code: 40101, message: '登录信息已失效，请重新登录' };
            const plan = state.plans[body.adId];
            if (mode !== 'ignored') applyUpdate(plan, body);
            if (mode === 'sideeffect') plan.budget = '45600000';
            if (mode === 'selfchange') {
                Object.assign(plan, { adDeliveryType: 2, adDeliveryName: '审核中', editable: false, editMsg: '计划审核中' });
                state.catalog[plan.products[0]].name = '测试商品改名';
            }
            if (mode === 'normalize') plan.creatives[plan.products[0]].createCreativeInfo.creativeSetting.hideInAweme = false;
            if (mode === 'nocreative') delete plan.creatives[plan.products.at(-1)];
            if (mode === 'yuntu') plan.extraInfo = { productIdAndYuntuBrandId: Object.fromEntries(plan.products.map((id) => [id, '0'])) };
            if (mode === 'derived') plan.derivedKeys = true;
            if (mode === 'startshift') plan.startTime = String(Number(plan.startTime) + 1);
            if (mode === 'endshift') plan.endTime = String(Number(plan.endTime) + 86400);
            if (mode === 'lost') throw lostConnection();
            if (mode === 'empty') return raw({ sent: true, status: 200, text: '', contentType: 'application/json', headerNames: [] });
            if (mode === 'nodata') return { status_code: 0, message: 'success' };
            if (mode === 'stranger') return ok({ adId: OTHER_PLAN });
            return ok({ adId: body.adId });
        }
        return { status_code: 999, message: `unexpected ${p}` };
    };
}

/** A fresh platform state. */
export const fresh = (over = {}) => ({
    write: 'ok',
    plans: { [PLAN]: formPlan(), [OTHER_PLAN]: formPlan({ name: '测试计划B', products: [P2], creatives: { [P2]: creative(P2) } }) },
    catalog: catalog(),
    abParams: { 'qianchuan-product-roi2-aigc-default-open': { version: 1 } },
    whitelist: { uni_material_unlimited: false, gray_block_material_cancel: false, uni_modify_delivery_date: true, hitProductNobidAllowList: false, inFrozenStarWhiteList: true },
    // (user/info answers ecpAccountType 1 — a 抖店 account, the one whose 「全部」 tab the product picker's lookups model — unless accountInfo says another: `ecpAccountType: undefined` drops it)
    accountInfo: {},
    // the product picker (list-products): by product id, `{ info, row }` changes the row (see pickerRow), null = the picker lists nothing for that id; *Answer, when set, is the platform's whole
    // JSON answer (a function of the keyword, the query and the number of lookups so far, or the answer itself); `pickerRows(keyword)`, when set, gives the rows
    picker: {}, pickerAnswer: undefined, pickerRows: undefined,
    preCheck: { availableType: 1 },
    shopLimit: { shopLimitStatus: 1, reason: '' },
    risk: { decision: { reject: false } },
    aweme: awemeInfo(),
    blocks: { blockVideoMaterial: [], blockImageMaterials: [], grayBlockVideoMaterial: [], grayBlockImageMaterial: [] },
    dangerWords: [],
    brother: null,
    bodies: [], preChecks: [], adDetailQueries: [], productQueries: [], pickerQueries: [], brotherBodies: [],
    ...over,
});

/**
 * `dy qianchuan <name> …argv` through the real dispatch with `module` standing in for the unregistered command, on the pinned clock (`now`: a time, or a function — a test's clock that moves).
 * The waits the run asks for (ctx.sleep: the patient read-back) are recorded in `waits`, never really waited; `onSleep(ms, stderrSoFar)` is told of each, with what the run had said on stderr by then.
 */
export async function runAt(argv, module, name, factory, { env = {}, now = NOW, onSleep } = {}) {
    const out = [];
    const err = [];
    const waits = [];
    const code = await main(['qianchuan', name, ...argv], {
        stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) }, env, now: typeof now === 'function' ? now : () => now,
        sleep: async (ms) => { waits.push(ms); await onSleep?.(ms, err.join('')); },
        makeTransport: factory.make, commands: { qianchuan: { [name]: module } },
    });
    return { code, out: out.join(''), err: err.join(''), json: () => JSON.parse(out.join('')), waits };
}

/** A runner for one command module: every run asserts its cleanup (as many transports closed as made; a usage error made none). */
export function makeGo(module, name) {
    return async function go(argv, state, { env = {}, context, expectMade = 1, now = NOW, csrf, onSleep } = {}) {
        const factory = pageFactory(platform(state), { ...(context === undefined ? {} : { context }), ...(csrf === undefined ? {} : { csrf }) });
        const r = await runAt(argv, module, name, factory, { env, now, onSleep });
        assert.equal(factory.closed, factory.made, `every transport that was made was closed (${argv.join(' ')})`);
        assert.equal(factory.made, expectMade, `transports made (${argv.join(' ')})`);
        return { ...r, factory, seen: seenOf(factory), state };
    };
}

export const item = (r, id = PLAN) => r.json().items.find((it) => it.targetId === id);
export const updatesOf = (r) => r.factory.sent.filter((s) => s.path === P.update);
export const otherWritesOf = (r) => r.factory.sent.filter((s) => OTHER_WRITE_PATHS.includes(s.path));
export const noSecrets = (r) => assert.doesNotMatch(r.out + r.err, new RegExp(`${AAVID}|${SHOP}|${OTHER_SHOP}`));
