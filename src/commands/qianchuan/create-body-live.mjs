// The body of the 千川 全域推广 · 推直播间 plan-create request (the page /uni-creation/live, route UniCreationLive, marGoal 2), built the way the front end
// builds it. Not a command: it exports no `run`. Pure. It shares the engine, the merge and the checks with create-body.mjs (read its header first: how the
// page's form engine merges the transformers' outputs with lodash `merge` and POSTs the merged object as it is); only what differs on this page is here.
//
// WHAT DIFFERS FROM 推商品 (bundle store qianchuan, `…/qc/uni-creation/static/js/`, read 2026-09-29; citations are "file @offset"):
//  - the form-level transformers are three: `live-r2-create-order` (index~106.a43cc659.js @31967), `OrderNameAutoGenTransformerForNormal` (index~95 @53371) and
//    the UTM transformer; the list is `[rE, v.$$, f.Yf]` (@34073). `live-r2-create-order` puts NO aavid in the body (the request layer puts the account in the query
//    only) and carries `orderChannel` and an `orderSourceTag`; it also puts `deepExternalAction: LivePayROI` (326), which the ROI-type field overrides later.
//  - THERE IS NO NAME FIELD: the page names the plan itself, "<YYYY-MM-DD>_直播全域投放_<HH:mm:ss>" (the auto-name transformer, from the browser's clock).
//  - the fields: 抖音号 (the same transformer), 深度转化目标 (module 727), 投放方式, 成本优化范围 (basic, cost items []), 日预算, 整体支付ROI目标 (控成本 only),
//    ROI 类型 (净成交ROI 576 for 控成本), 投放时间, 每日投放时长 (放量 only: display none for 控成本), 智能优惠券, 素材类型, 自选素材 block (its transformer runs with the
//    default empty selection and puts the live room: roomMaterial.anchor.ID), 抖音主页可见性, AIGC 动态创意 (no feature flag on this page).
//  - materials are the page's default: the 直播间 (LiveRoom) and, on an account with the whitelist flag default_open_material_type, 智能优选 too — except for a 合作达人-直播
//    抖音号 (authTypes contains 5), where the page forces the live room alone (liveMaterialTypes below); no self-selected video, image or title, none excluded. An account
//    that has the 千川星选素材 block on this page (whitelist inFrozenStarWhiteList) has fields this file does not model: the command blocks it rather than send a request the
//    page would not.
//
// GRADE OF THE EVIDENCE: B — built from the page's own front-end code, read and cited; not seen on the wire. Assumptions the code alone does not settle, said here so
// that the first real run can be checked against them: (1) orderChannel is Local (1): the resolver (module 26911; uni-creation as served 2026-11-25: index~111.8c6922b0.js
// @66644, its test @66790) answers another value only for a session whose user/info userInfo.enterFrom or loginFrom is "buyin" — since 2026-11-25 no longer assumed: the
// command checks it on the user/info answer it reads and blocks such a session (create-reads-live.mjs liveOrderChannel); (2) orderSourceTag.Extension.SelfCreateAdTrace is
// JSON.stringify of the create page's URL query, taken as { aavid } (the page's
// URL carries the account); (3) the browser's clock is Beijing time for the plan name; (4) the account has no whitelist flag that adds a field to the live form beyond
// the ones read (default_open_material_type, inFrozenStarWhiteList).

import {
    BUDGET_MODE_PERDAY, CAMPAIGN_SCENE_NON_SCENE, CAMPAIGN_TYPE_FEED, EXTERNAL_ACTION_PURE_PAY_ROI, SMART_BID_TYPES, fragmentAweme, fragmentBudget, fragmentQcpx,
    fragmentRoiGoal, fragmentSchedule, fragmentSmartBidType, fragmentUtm, mergeFragments,
} from './create-body.mjs';

/** marGoal LivePromGoods — module 29745 `$w`: LivePromGoods 2. */
export const MAR_GOAL_LIVE = 2;
/** deepExternalAction LivePayROI (整体支付ROI) — module 58323 `w3I` / module 67892: LivePayROI 326. */
export const EXTERNAL_ACTION_LIVE_PAY_ROI = 326;
/** orderChannel Local — module 49631 `G2v`: Local 1. */
export const ORDER_CHANNEL_LOCAL = 1;
/** creativeType ProgrammaticCreativeType — module 29745 `H6`: 2. */
export const CREATIVE_TYPE_PROGRAMMATIC = 2;
/** Material types — module 98878 `cX`: LiveRoom 1, SmartSelect 2, SelfSelect 3. */
export const LIVE_MATERIAL_TYPES = Object.freeze({ liveRoom: 1, smartSelect: 2, selfSelect: 3 });
/** The page the request was made from (window.location.pathname of the create page). */
export const LIVE_PAGE_PATH = '/uni-creation/live';

const pad = (n) => String(n).padStart(2, '0');

/**
 * The name the page gives a 推直播间 plan (index~95 @53371: moment().format("YYYY-MM-DD") + "_直播全域投放_" + moment().format("HH:mm:ss")), on Beijing time (the
 * browser's local clock, assumed to be Beijing).
 */
export function liveOrderName(nowMs) {
    if (!Number.isSafeInteger(nowMs) || nowMs < 0) throw new TypeError('liveOrderName: nowMs must be a whole number of milliseconds');
    const d = new Date(nowMs + 8 * 3600 * 1000);
    return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}_直播全域投放_${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
}

/** Form-level `live-r2-create-order` (index~106.a43cc659.js @31967): returned as it is (no aavid in the body; not passed through the page's `cA`). */
export function fragmentLiveBase({ aavid, userId, nickName }) {
    return {
        transformer: 'live-r2-create-order', module: 18912,
        data: {
            marGoal: MAR_GOAL_LIVE, campaignScene: CAMPAIGN_SCENE_NON_SCENE, campaignType: CAMPAIGN_TYPE_FEED,
            autoManageCmd: { adlabMode: 1, enableAutoManage: true },
            deliveryCmds: [{
                createCreativeInfo: { creativeType: CREATIVE_TYPE_PROGRAMMATIC, creativeSetting: { iesCoreUserId: userId, creativeSource: nickName, enableComment: true } },
                deliveryStrategyCmd: { deepExternalAction: EXTERNAL_ACTION_LIVE_PAY_ROI },
            }],
            orderChannel: ORDER_CHANNEL_LOCAL,
            // the builder of module 4127 for enterFromInside "" and no template: Platform PC, Category Unknown, Content the page's path, an empty Name, no template
            orderSourceTag: {
                Platform: 1, Category: 0, Content: LIVE_PAGE_PATH, Name: '', CreateTemplate: 0,
                Extension: { SelfCreateAdTrace: JSON.stringify({ aavid }), isFromRoi2: undefined },
            },
        },
    };
}

/** `OrderNameAutoGenTransformerForNormal` (index~95.ad45bf2f.js @53371): the plan name, generated. */
export function fragmentLiveOrderName(name) {
    return { transformer: 'OrderNameAutoGenTransformerForNormal', module: 39754, data: { orderName: name } };
}

/** The deep-conversion field (module 727 `CreateOrderForUniPromLive`, index~102 @6185): its create default is 净成交ROI on an account with uni_net_roi_nobid_adv, else 整体支付ROI. */
export function fragmentLiveDeepExternalAction(value) {
    return { transformer: 'CreateOrderForUniPromLive (deepExternalAction)', module: 727, data: { deliveryCmds: [{ deliveryStrategyCmd: { deepExternalAction: value } }] } };
}

/** `CreateOrderForUniPromLive` of the cost-items field (index~102 @53297): `t||[]`, [] for 成本优化范围 basic. */
export function fragmentLiveCostItems(items = []) {
    return { transformer: 'CreateOrderForUniPromLive (overallROICostItems)', module: 60370, data: { deliveryCmds: [{ deliveryStrategyCmd: { overallROICostItems: items } }] } };
}

/** The ROI-type field's `CreateOrderForUniPromLive` (index~102 @17150): its value only for 控成本 (the page's `a.value===CUSTOM?o:void 0`). */
export function fragmentLiveRoiType(smartBidType, value = EXTERNAL_ACTION_PURE_PAY_ROI) {
    return {
        transformer: 'CreateOrderForUniPromLive (ROI type)', module: 55534,
        data: { deliveryCmds: [{ deliveryStrategyCmd: { deepExternalAction: smartBidType === SMART_BID_TYPES.custom ? value : undefined } }] },
    };
}

/** `MaterialTypeCreateOrderForUniPromLive` (index~98.ff8538f0.js @7266): smart selection on when the list has it, self selection when it has that. */
export function fragmentLiveMaterialType(types) {
    return {
        transformer: 'MaterialTypeCreateOrderForUniPromLive', module: 80701,
        data: { autoManageCmd: { enableSmartSelectMaterial: types.includes(LIVE_MATERIAL_TYPES.smartSelect) }, deliveryCmds: [{ createCreativeInfo: { enableSelfSelectMaterial: types.includes(LIVE_MATERIAL_TYPES.selfSelect) } }] },
    };
}

/** The 自选素材 block's `CreateOrderForUniPromLive` (index~97.8cca5ec6.js @32195) with the default empty selection: no video, image or title, and the live room. */
export function fragmentLiveMaterials({ userId }) {
    return {
        transformer: 'CreateOrderForUniPromLive (MaterialInfo)', module: 46511,
        data: { deliveryCmds: [{ createCreativeInfo: { proceduralCreative: { videoMaterial: [], imageMaterial: [], titleMaterial: [], roomMaterial: { anchor: { ID: userId } } } } }] },
    };
}

/** `HideInAwemeCreateOrder` (index~97 @15339): the create default is true (index~97 @12102). */
export function fragmentLiveHideInAweme(value = true) {
    return { transformer: 'HideInAwemeCreateOrder', module: 58390, data: { deliveryCmds: [{ createCreativeInfo: { creativeSetting: { hideInAweme: value } } }] } };
}

/** `EnableAigcCreativeCreateOrderForUniPromLive` (index~96.c258eb5f.js @64246): always sent on this page (no feature flag). */
export function fragmentLiveAigc(enabled) {
    return { transformer: 'EnableAigcCreativeCreateOrderForUniPromLive', module: 93653, data: { autoManageCmd: { enableAigcCreative: enabled } } };
}

/** The live estimate field's `EstimateCreateOrderForUniPromLive` (current /uni-creation/live chunk index~108, module 67013): NO_BID only. */
export function fragmentLiveEstimate(value) {
    return {
        transformer: 'EstimateCreateOrderForUniPromLive', module: 67013,
        data: {
            deliveryCmds: [{
                deliveryExtra: {
                    roi2IsShowEstimate: value?.isShowEstimate, roi2MinEstimateConvert: value.minEstimateConvert, roi2EstimateConvert: value.estimateConvert,
                    estimateRoi2Goal: value.estimateRoi, minEstimateRoi2Goal: value.minEstimateRoi,
                },
            }],
        },
    };
}

/** The live daily-hours field (current /uni-creation/live chunk index~109, module 78798): create sends seconds as TEXT. */
export function fragmentLiveDailyDeliverySeconds(seconds) {
    return {
        transformer: 'DailyDeliverySecondsModel (CreateOrder)', module: 78798,
        data: { deliveryCmds: [{ deliveryStrategyCmd: { dailyDeliverySeconds: String(seconds) } }] },
    };
}

/**
 * The whole 推直播间 create body for these decisions (CUSTOM and NO_BID), and the fragments it was merged from, in the order the page runs them: the three form-level
 * transformers, then the fields in layout order.
 * @param {object} p
 * @param {string} p.aavid
 * @param {{userId: string, nickName: string}} p.aweme
 * @param {string} p.name          the generated plan name (liveOrderName)
 * @param {string} p.budgetUnits   the day budget in 1/100000 yuan, as text
 * @param {'custom'|'nobid'} [p.bid]  delivery mode (default custom)
 * @param {number|string|null} p.roi  CUSTOM only
 * @param {number} [p.dailyDeliverySeconds]  NO_BID: 1800–86400, in 1800-second steps
 * @param {object} [p.estimate]  NO_BID: the five values read from the live get-suggested-estimate
 * @param {{scheduleType: number, startDate?: number|null, endDate?: number|null}} p.schedule
 * @param {number} p.qcpx          1 or 2
 * @param {boolean} p.aigc
 * @param {number[]} p.materialTypes  [LiveRoom] or [LiveRoom, SmartSelect]
 * @param {number} [p.deepExternalAction]  the DEA field's create default (uni_net_roi_nobid_adv ? 576 : 326)
 */
export function buildUniLiveBody(p) {
    const bid = p.bid ?? 'custom';
    if (bid !== 'custom' && bid !== 'nobid') throw new TypeError(`buildUniLiveBody: bid must be custom or nobid (got ${String(bid).slice(0, 40)})`);
    if (bid === 'custom' && (p.roi === null || p.roi === undefined)) throw new TypeError('buildUniLiveBody: a 控成本 plan needs its ROI goal');
    if (bid === 'nobid' && p.roi !== null && p.roi !== undefined) throw new TypeError('buildUniLiveBody: a 放量 plan has no ROI goal (its field is hidden on the page)');
    if (bid === 'nobid' && (!Number.isSafeInteger(p.dailyDeliverySeconds) || p.dailyDeliverySeconds < 1800 || p.dailyDeliverySeconds > 86400 || p.dailyDeliverySeconds % 1800 !== 0)) {
        throw new TypeError('buildUniLiveBody: a 放量 plan needs dailyDeliverySeconds in whole half-hours, 0.5 to 24 hours');
    }
    if (bid === 'nobid' && (p.estimate === null || p.estimate === undefined)) throw new TypeError('buildUniLiveBody: a 放量 plan needs its 权益预估');
    const { userId, nickName } = p.aweme;
    const smartBidType = SMART_BID_TYPES[bid];
    const fragments = [
        fragmentLiveBase({ aavid: p.aavid, userId, nickName }),
        fragmentLiveOrderName(p.name),
        fragmentUtm(),
        fragmentAweme({ userId }),
        fragmentLiveDeepExternalAction(p.deepExternalAction ?? EXTERNAL_ACTION_LIVE_PAY_ROI),
        fragmentSmartBidType(smartBidType),
        fragmentLiveCostItems([]),
        fragmentBudget(p.budgetUnits),
        ...(bid === 'nobid' ? [fragmentLiveEstimate(p.estimate)] : []),
        ...(bid === 'custom' ? [fragmentRoiGoal(p.roi)] : []),
        fragmentLiveRoiType(smartBidType),
        fragmentSchedule(p.schedule),
        ...(bid === 'nobid' ? [fragmentLiveDailyDeliverySeconds(p.dailyDeliverySeconds)] : []),
        fragmentQcpx(p.qcpx),
        fragmentLiveMaterialType(p.materialTypes),
        fragmentLiveMaterials({ userId }),
        fragmentLiveHideInAweme(true),
        fragmentLiveAigc(p.aigc),
    ];
    return { body: mergeFragments(fragments), fragments };
}

// ---------------------------------------------------------------------------------------------------------------------
// The page's checks that differ from 推商品

const HIGHEST_ACCOUNT_AUTH_AND_CREATE = 5;
/** AuthType AwemeCooperatorLiveRoom (合作达人-直播) — aweme-accounts.mjs AUTH_TYPES 5; the page's test is `authTypes.includes(...)` (module 64646 `jX`, index~101.3f084509.js @55585). */
export const AUTH_TYPE_COOPERATOR_LIVE_ROOM = 5;

/**
 * The 素材类型 value the page holds for the chosen 抖音号 on a NEW 推直播间 plan (qianchuan uni-creation, index~97.8cca5ec6.js). The create initializer `MaterialTypeCreateForUniPromLive`
 * (@53992) starts from [LiveRoom, SmartSelect] on an account with the whitelist flag default_open_material_type, else [LiveRoom]. Then the reaction
 * `MaterialTypeValueChangeByAwemeInfoForUniPromLive` (@63272) — it runs when the page is ready and on EVERY change of the 抖音号 — calls the function at @56715, which for a
 * 合作达人-直播 抖音号 (`_.jX(a)`, @57328: authTypes contains 5) disables 智能优选 and 自选素材 ("合作达人-直播仅支持选择投放直播间画面") and does `e.setValue([LiveRoom])`. So such an
 * 抖音号 is sent with the live room alone (enableSmartSelectMaterial false) whatever the account's whitelist says — the reaction runs after the initializer.
 * @param {{ authTypes?: number[], defaultOpenMaterialType: boolean }} p
 * @returns {number[]}
 */
export function liveMaterialTypes({ authTypes, defaultOpenMaterialType }) {
    if ((authTypes ?? []).includes(AUTH_TYPE_COOPERATOR_LIVE_ROOM)) return [LIVE_MATERIAL_TYPES.liveRoom];
    return defaultOpenMaterialType ? [LIVE_MATERIAL_TYPES.liveRoom, LIVE_MATERIAL_TYPES.smartSelect] : [LIVE_MATERIAL_TYPES.liveRoom];
}

/**
 * The AIGC value the page sets for a NEW 推直播间 plan (index~96.c258eb5f.js @61738, reaction `EnableAigcCreativeValueForUniPromLive`): false for 放量, a 合作达人 (auth type 3), a 合作达人-直播 (5), a 官方 account that is not the create-aweme kind (政媒号); true otherwise.
 */
export function defaultAigcLive({ authTypes, highestAuthType, bid = 'custom' }) {
    if (bid === 'nobid') return false;
    const types = authTypes ?? [];
    if (types.includes(3) || types.includes(5)) return false;
    if (types.includes(1) && highestAuthType !== HIGHEST_ACCOUNT_AUTH_AND_CREATE) return false;
    return true;
}

/**
 * The page's own eligibility rule for the chosen 抖音号 on the 推直播间 page (module 47489, index~101.3f084509.js @59610), from a raw list row of
 * get-aweme-list-v2 (marGoal 2), with the page's words for the PC entry. Returns the reason, or null when the row passes.
 */
export function liveAwemeIneligibleReason(row, bid = 'custom') {
    if (bid !== 'custom' && bid !== 'nobid') throw new TypeError(`liveAwemeIneligibleReason: bid must be custom or nobid (got ${String(bid).slice(0, 40)})`);
    if (!row || !row.userId) return '暂无可投抖音号，不可进行直播全域投放';
    if (row.anchorLimitInfo?.isAnchorLivePermissionLimit) return '该抖音号暂无直播带货权限，该权限不等同于橱窗带货权限，更多开通条件请点击蓝色文字查看';
    const { applyType, canControl } = row.uniPromApplyInfo ?? {};
    // AnchorHold / AnchorIdle: the page says R2AuthApplied when the account has applied and NoR2Auth when it has not — the same words for a live plan.
    if (applyType === 1 || applyType === 2) return '暂无该抖音号直播全域投放权限，不可进行直播全域投放';
    if (canControl) return '暂无该抖音号直播全域投放权限，该抖音号权限已授权给其他账户，不可进行直播全域投放';
    if (row.uniPromLimitInfo?.isOverallMarketingAdCreated) return '该抖音号已经投放了直播乘方计划, 不可进行直播全域投放';
    const limit = row.uniPromLimitInfo;
    // The current page exposes one limit per delivery mode. The aggregate isRoi2GroupCreated is true for either mode, so it cannot
    // block both. Keep its legacy CUSTOM-only fallback only when NO_BID is not the mode that exists (the old row and its tests carry
    // the aggregate without either specific limit).
    if (bid === 'nobid' && limit?.noBid?.isLimitEffective) return '该抖音号已存在直播全域放量投放，不可重复创建';
    if (bid === 'custom' && (limit?.tc?.isLimitEffective || (limit?.isRoi2GroupCreated && !limit?.noBid?.isLimitEffective))) {
        return '该抖音号已存在直播全域投放， 不可进行直播全域投放';
    }
    return null;
}

/** BUDGET_MODE_PERDAY is re-exported for the command's read-back table. */
export { BUDGET_MODE_PERDAY };
