// The reads the MULTI-抖音号 creation form of a 商品乘方 plan makes before it builds the request (create-body-overall.mjs), and the checks the page makes with them. Not a command: it exports no `run`.
// The account's facts (user/info's A/B parameters, get-whitelist's flags), the product detail, the submit gates and the name checks are the 全域 create's own reads (create-reads.mjs); this file
// holds what differs: the account's flags the multi form decides by, the 抖音号 list as the multi form asks it, check-product-delivery-type, the ROI suggestion of the multi form, and the two
// switches only some accounts have. Every request goes through readJson; every answer is checked against the shape the page's code reads or a live read showed (cited where it is read) and a
// changed answer is SCHEMA_MISMATCH — never a default, never "nothing found".
//
// WHAT THE PAGE READS (CRE = the saved uni-creation bundle of qianchuan, `…/qc/uni-creation/static/js/`; overall-inv-create-verify.md F.2.5-F.2.6 traced it; "R3" / "R5" / "R7" are the live reads of
// 2026-10-09, overall-flags-live.md, made with the project's own transport on an approved free product):
//   get-aweme-list-v2  — the multi form asks for the pair's 抖音号 with { marGoal 1, entry 1, action 11 (CreateOverallMarketingMultiAweme, index~69.b64ad3b6.js @98330), page, pageSize, needCanApply "0",
//                        awemeUids, productId } (index~101.3f084509.js @44069-45450) and drops a row whose isProductUniPromDisabled is true (module 31153, @63845); the drawer does not let a row with
//                        productDisableReasons be picked (index~100 @67449). R3: one row; for a free pair neither of the two keys, for a pair a 全域 plan holds productDisableReasons [] (NOT refused),
//                        for a pair a 乘方 plan holds isProductUniPromDisabled true and productDisableReasons [10]. The row had NO productInfo.channel and no multiAwemeUniPromAuthStatus.
//   check-product-delivery-type?productIds=<ids>&checkAll=true — used by MultiProductAwemeMaterialValidator (index~95 @68144; a result with CreateRoi2Limit for a 商城-only product is an error). R7:
//                        data { results: { <id>: [] }, extra: {}, desc: { <id>: [] } } for a free product, for one a 全域 plan holds and for one a 乘方 plan holds — nothing flagged in any of the three.
//   roi2-goal/batch-get-suggestion — the multi form's input is module 99067's (index~103 @3808-8966): authorId "0", adId 0, scene 1, the cost items, productID2AwemeUIDList, the graph flag; TWO POSTs
//                        whatever the account (the baseline, then — with the graph flag — the inputs built from its answer and the typed goal, else the baseline again: @6836 `U ? M : N`), the cap
//                        being the SECOND answer's roi2UpperBound (R5, made with the graph flag).
//   GetSmartShippingInsuranceSwitch?MarGoal=1 — only with inSmartShippingInsuranceWhiteList: data.EnableOpen sets the field to ACTIVATED 2 or DISABLED 1 (index~95 @30788-30850).

import { objectField, readJson, rowsField, schemaMismatch, totalField } from '../../read.mjs';
import { SITES } from '../../sites.mjs';
import { ADLAB_SCENE_OVERALL, accountGet } from './common.mjs';
import { EXTERNAL_ACTION_PURE_PAY_ROI, MAR_GOAL_PRODUCT, awemeIneligibleReason } from './create-body.mjs';
import { COST_ITEMS, groupPairs } from './create-body-overall.mjs';
import { PATHS } from './create-reads.mjs';
import { REDIRECT_AB_VARIABLE, REDIRECT_FLAGS, abVariableIs, tableOfTests } from './overall-table.mjs';
import { graphGoalOverrides, readRoiSuggestion } from './create-shop-roi.mjs';

const site = SITES.qianchuan;

export const OVERALL_PATHS = Object.freeze({
    deliveryType: '/ad/api/creation/v1/product/check-product-delivery-type',
    shippingSwitch: '/ad/api/creation/agw/GetSmartShippingInsuranceSwitch',
});

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const kind = (v) => (v === undefined ? 'missing' : v === null ? 'null' : Array.isArray(v) ? 'a list' : typeof v === 'object' ? 'an object' : `a ${typeof v}`);

// ---------------------------------------------------------------------------------------------------------------------
// The account's flags

/** A/B 变量名：/create-ad/overall-product 的「含达人佣金出价」默认开启与 ROI 警戒线（async__384 mod 4275）。 */
export const ALLIANCE_ROI_GUARD_AB_VARIABLE = 'qianchuan-alliance-roi-guard';

/** The whitelist flags the multi form decides by (get-whitelist's names): the route to the form, the keys of the body, the ROI suggestion, the words of the dialog. */
const FLAG_NAMES = Object.freeze([...new Set([
    'inMultiAwemeWhiteList', 'create_ad_migrate_product', 'Hit24PurPayROI', 'inGoodsPaymentQcpx', 'uni_live_migration', 'inFrozenStarWhiteList', 'inStarWhiteList', 'inStarOrAllianceWhiteList', 'isHitCofundedAdWhiteList',
    'inAutoAwemeMaterial', 'isAutoPullAwemeDefaultOn', 'uni_material_unlimited', 'overall_product_multi_material_pair_relaxation', 'overall_product_multi_unlimit_material',
    'inSmartShippingInsuranceWhiteList', 'inSmartInstallmentWhiteList', 'smart_installment_default_on_white_list', 'hitCommissionFreeUpgrade', 'HitOverallMarketingSuggestRoiGraph',
    'hitLiveNobidAllowList', 'NotDeletedParentGray', 'inOverallMarketingWhiteList',
    // the six flags the Vue host's redirect to the React 乘方 page tests (overall-table.mjs REDIRECT_FLAGS): they say which table's 新建 button opens the form
    ...REDIRECT_FLAGS,
])]);

/**
 * The flags of get-whitelist's data (the object `readAccountFacts(…, keep)` hands over as keep.white), as booleans, a flag the account's map does not hold being false as the page reads
 * `window.whiteList.x`; a value that is neither a boolean nor absent is a changed answer. `graph` is the page's graph flag for the ROI suggestion: HitOverallMarketingSuggestRoiGraph ||
 * hitCommissionFreeUpgrade (index~103.c9aeb40a.js @37331, module 85988). `table` is the 乘方 table the account works in: 'react' when ANY of the SEVEN tests the Vue host's redirect makes is true
 * — the six whitelist flags (overall-table.mjs REDIRECT_FLAGS) or the A/B variable qianchuan-chengfang-education-survey on version 1 (`educationSurvey`, read from `info`, user/info's data, which the
 * caller has read: PMC index~45.9779748b.js @20700; overall-table.mjs abVariableIs reads it, tableOfTests decides — plan-switch, plan-budget, plan-roi and plan-delete decide through the same two,
 * overall-table.mjs readOverallTable) — else 'vue': the table whose 新建 button the operator would press, so how the form is opened (create-body-overall.mjs entryTagOf).
 */
export function overallFlagsOf(white, info) {
    if (info === null || typeof info !== 'object' || Array.isArray(info)) {
        throw new TypeError('overallFlagsOf: info (the data of user/info, which holds the A/B variable the page\'s redirect also tests) is required');
    }
    const what = '千川功能白名单 get-whitelist';
    const flags = {};
    for (const name of FLAG_NAMES) {
        const v = white?.[name];
        if (v === undefined || v === null) flags[name] = false;
        else if (typeof v !== 'boolean') throw schemaMismatch(what, `"${name}" is ${kind(v)}, not a boolean`);
        else flags[name] = v;
    }
    flags.graph = flags.HitOverallMarketingSuggestRoiGraph || flags.hitCommissionFreeUpgrade;
    flags.educationSurvey = abVariableIs(info, REDIRECT_AB_VARIABLE, 1);
    flags.table = tableOfTests(REDIRECT_FLAGS.some((name) => flags[name]), flags.educationSurvey);
    // 新版创建页 /create-ad/overall-product 的达人佣金默认勾选与 >110% 建议值软警戒（async__384 mod 4275）
    flags.allianceRoiGuardV1 = abVariableIs(info, ALLIANCE_ROI_GUARD_AB_VARIABLE, 1);
    flags.allianceRoiGuardV2 = abVariableIs(info, ALLIANCE_ROI_GUARD_AB_VARIABLE, 2);
    flags.allianceDefaultEnabled = flags.allianceRoiGuardV1 || flags.allianceRoiGuardV2;
    return Object.freeze(flags);
}

/**
 * Why the page would NOT use the form this command builds for this account, or would build it differently than this command can (empty: it does). All of them are blocks, with the page-code
 * place: the router guard and the 新建 button (CRE index~107.3efcb64e.js @38997 / @39136 / @40027, PMC index~144.5409ecb1.js @13226), the cost items and the star creative (CRE index~102 @44008,
 * index~98 @14284), the 抖音号 list (index~101 @44069-45450).
 */
export function routeProblems(flags) {
    const reasons = [];
    if (!flags.inMultiAwemeWhiteList) {
        reasons.push('the account is not in the multi-抖音号 whitelist (inMultiAwemeWhiteList is not true): the page\'s 新建 button opens the SINGLE-抖音号 form /uni-creation/overall-product for such an account, '
            + 'whose body this command does not build (it builds the multi form\'s), so it sends nothing for it');
    }
    // /create-ad/overall-product（create_ad_migrate_product 为 true）已按 2026-12-03 @qianchuan-vmok/qc-main-mono-uni-creation
    // 页面打包 JS 建模（Evidence Grade B）；但 Hit24PurPayROI（24h 净成交口径 deepExternalAction=606）和 inGoodsPaymentQcpx（货款 QCPX）尚未建模，继续阻断。
    if (flags.Hit24PurPayROI) {
        reasons.push('the account has Hit24PurPayROI: /create-ad/overall-product enables the 24h net GMV period switch (deepExternalAction 606, async__384 mod 12093), which this command does not build');
    }
    if (flags.inGoodsPaymentQcpx) {
        reasons.push('the account has inGoodsPaymentQcpx: /create-ad/overall-product enables 货款 QCPX (PCGoodsPaymentQcpxCreateOrderTransformer emits goodsPaymentQcpxMode / goodsPaymentQcpxRatio, async__384 mod 84330), which this command does not build');
    }
    if (!flags.uni_live_migration && !flags.inFrozenStarWhiteList) {
        reasons.push('the page\'s router guard sends this account to the legacy creation app /creation/uni-prom-live (neither uni_live_migration nor inFrozenStarWhiteList is true), whose code is not in the saved bundles');
    }
    if (flags.inStarWhiteList) {
        reasons.push('the account has inStarWhiteList: its new 乘方 plans default to the cost items [1, 3, 4] and the form may switch 星选素材 on (the 千川星选功能协议 dialog), which this command does not build');
    }
    if (flags.isHitCofundedAdWhiteList) {
        reasons.push('the account has isHitCofundedAdWhiteList: the page adds onlyCofundedAd to the 抖音号 list request, a parameter this command does not know the value of');
    }
    return reasons;
}

// ---------------------------------------------------------------------------------------------------------------------
// The 抖音号 list of the multi form

const boolField = (obj, name, what) => {
    if (typeof obj[name] !== 'boolean') throw schemaMismatch(what, `"${name}" is ${kind(obj[name])}, not true/false`);
    return obj[name];
};
const optionalBool = (obj, name, what) => {
    const v = obj[name];
    if (v === undefined || v === null) return null;
    if (typeof v !== 'boolean') throw schemaMismatch(what, `"${name}" is ${kind(v)}, not true/false`);
    return v;
};
const intList = (obj, name, what, { optional = false } = {}) => {
    const v = obj[name];
    if (optional && (v === undefined || v === null)) return null;
    if (!Array.isArray(v)) throw schemaMismatch(what, `"${name}" is ${kind(v)}, not a list`);
    v.forEach((n, i) => {
        if (!Number.isSafeInteger(n)) throw schemaMismatch(what, `"${name}[${i}]" is ${kind(n)}, not an integer`);
    });
    return v;
};

/**
 * One row of the multi form's 抖音号 list for the pair (productId, awemeUid), checked against what the live read showed (R3) and the page reads: userId a string of digits and the 抖音号 asked
 * for, awemeUserInfo.id the same (the page builds every id from it), hasShopPermission, authTypes, the apply block { applyType, canApply, canControl, hasApplied } and allianceInfo.isAllianceTalent
 * (the 全域 rule of the 抖音号 reads them, create-body.mjs awemeIneligibleReason), and — when present — isProductUniPromDisabled (true/false), productDisableReasons (a list of integers) and
 * productInfo (an object; its `channel` goes into the plan's entry as it is — an explicit null too, undefined when the row has none). Nothing else is required: the live row had no multiAwemeUniPromAuthStatus.
 * @returns {{ userId: string, authTypes: number[], official: boolean, self: boolean, officialOrSelf: boolean, allianceTalent: boolean, disabled: boolean, disableReasons: number[], channel: any, ineligible: string|null }}
 */
export function multiAwemeRow(row, at, { awemeUid }) {
    if (typeof row.userId !== 'string' || !/^\d+$/.test(row.userId)) throw schemaMismatch(at, `"userId" is ${kind(row.userId)}, not a string of digits`);
    if (row.userId !== awemeUid) throw schemaMismatch(at, 'the row\'s userId is not the 抖音号 asked for');
    const info = objectField(row, 'awemeUserInfo', at);
    if (info.id !== row.userId) throw schemaMismatch(at, '"awemeUserInfo.id" is not the row\'s userId (the page sends awemeUserInfo.id; they were equal in every read)');
    // 新版创建页 /create-ad/overall-product 的 creativeSource 取自 e.awemeInfo?.awemeUserInfo?.name ?? ""（async__384 mod 47428）
    const rawName = info.name;
    if (rawName !== undefined && rawName !== null && typeof rawName !== 'string') throw schemaMismatch(at, `"awemeUserInfo.name" is ${kind(rawName)}, not a string`);
    const awemeName = rawName ?? '';
    boolField(row, 'hasShopPermission', at);
    const authTypes = intList(row, 'authTypes', at);
    const apply = objectField(row, 'productUniPromApplyInfo', at);
    const applyAt = `${at} productUniPromApplyInfo`;
    for (const name of ['canApply', 'canControl', 'hasApplied']) boolField(apply, name, applyAt);
    if (!Number.isSafeInteger(apply.applyType)) throw schemaMismatch(applyAt, `"applyType" is ${kind(apply.applyType)}, not an integer`);
    optionalBool(apply, 'authInitialized', applyAt);
    const alliance = objectField(row, 'allianceInfo', at);
    const allianceTalent = boolField(alliance, 'isAllianceTalent', `${at} allianceInfo`);
    const disabled = optionalBool(row, 'isProductUniPromDisabled', at);
    const reasons = intList(row, 'productDisableReasons', at, { optional: true });
    const productInfo = row.productInfo;
    if (productInfo !== undefined && productInfo !== null && !isObject(productInfo)) throw schemaMismatch(at, `"productInfo" is ${kind(productInfo)}, not an object`);
    // the page hands `row?.productInfo?.channel` to the entry as it is (CRE index~98.ff8538f0.js @27290): a missing link is undefined (no key), an explicit null stays a null and is sent as one
    const channel = productInfo?.channel;
    const official = authTypes.includes(1);
    const self = authTypes.includes(2);
    return {
        userId: row.userId, awemeName, authTypes, official, self, officialOrSelf: official || self, allianceTalent, disabled: disabled === true, disableReasons: reasons ?? [], channel,
        ineligible: awemeIneligibleReason(row),
    };
}

/**
 * The multi form's 抖音号 list for ONE pair (the request of the live read R3): GET get-aweme-list-v2 { page 1, pageSize 1, marGoal 1, entry 1, action 11, needCanApply "0", awemeUids, productId }. The
 * row of the pair, if the list offers it, is checked (multiAwemeRow) and returned with its raw form (`row`, for the rules that read it); a list that does not offer it is `found: false`.
 */
export async function readPairRow(t, account, { productId, awemeUid }) {
    const what = `抖音号列表（乘方多抖音号）商品 ${productId}`;
    const request = accountGet(site, account, PATHS.awemeList, {
        page: '1', pageSize: '1', marGoal: '1', entry: '1', action: '11', needCanApply: '0', awemeUids: awemeUid, productId,
    });
    const data = objectField(await readJson(t, site, request, { what }), 'data', what);
    const list = rowsField(data, 'bindAwemeUserInfos', what, { id: 'userId' });
    totalField(objectField(data, 'pagination', what), 'totalNum', what);
    const mine = list.filter((r) => String(r.userId) === awemeUid);
    if (mine.length > 1) throw schemaMismatch(what, `the answer lists the 抖音号 ${awemeUid} twice`);
    if (mine.length === 0) {
        return {
            found: false, productId, userId: awemeUid, awemeName: null, row: null, official: null, self: null, officialOrSelf: null, allianceTalent: null, disabled: null, disableReasons: null, channel: undefined, ineligible: null,
        };
    }
    const [row] = mine;
    return { found: true, productId, ...multiAwemeRow(row, `${what} row`, { awemeUid }), userId: awemeUid, row };
}

// ---------------------------------------------------------------------------------------------------------------------
// check-product-delivery-type

/**
 * GET check-product-delivery-type { productIds: <the product>, checkAll: "true" } (the request of R7; the page asks for all the plan's products at once, the single-product form is the one
 * that was read). `flagged` is the list the platform names for the product (empty in all three live cases), `desc` its words (empty); both are passed on as they come.
 * @returns {Promise<{ productId: string, flagged: any[], desc: any[] }>}
 */
export async function readDeliveryType(t, account, productId) {
    const what = `商品投放类型 check-product-delivery-type ${productId}`;
    const data = objectField(await readJson(t, site, accountGet(site, account, OVERALL_PATHS.deliveryType, { productIds: productId, checkAll: 'true' }), { what }), 'data', what);
    const results = objectField(data, 'results', what);
    if (!Object.hasOwn(results, productId)) throw schemaMismatch(what, `"results" does not mention product ${productId}`);
    const flagged = results[productId];
    if (!Array.isArray(flagged)) throw schemaMismatch(what, `results[${productId}] is ${kind(flagged)}, not a list`);
    let desc = [];
    if (data.desc !== undefined && data.desc !== null) {
        const map = objectField(data, 'desc', what);
        const words = Object.hasOwn(map, productId) ? map[productId] : undefined;
        if (words !== undefined && words !== null) {
            if (!Array.isArray(words)) throw schemaMismatch(what, `desc[${productId}] is ${kind(words)}, not a list`);
            desc = words;
        }
    }
    return { productId, flagged, desc };
}

// ---------------------------------------------------------------------------------------------------------------------
// The ROI suggestion of the multi form

/**
 * The BASELINE input of the multi form's suggestion (module 99067, CRE index~103 @4841-6836, `D()`): marGoal 1, authorId "0", adId 0 (a create), the deep conversion goal, scene 1, the cost items,
 * the 抖音号 of each product, and the graph flag in whiteListMap. The goal typed in the field is added only by the graph flow (readPairsRoiSuggestion). (The page sends `productIds` instead of
 * productID2AwemeUIDList in the 商城-only mode, which this command does not build.)
 */
export function pairsSuggestionInput({ pairs, graph, costItems = COST_ITEMS }) {
    const byProduct = {};
    for (const g of groupPairs(pairs)) byProduct[g.productId] = g.awemes.map((a) => a.uid);
    return {
        marGoal: MAR_GOAL_PRODUCT, authorId: '0', adId: 0, deepExternalAction: EXTERNAL_ACTION_PURE_PAY_ROI, adlabScene: ADLAB_SCENE_OVERALL,
        overallROICostItems: [...costItems].sort((a, b) => a - b), productID2AwemeUIDList: byProduct, whiteListMap: { overallMarketingSuggestRoiGraph: graph === true },
    };
}

/** A number the page's graph flow reads with its own zero rule: an absent suggested goal or history goal counts as nothing (pmc index~154 @40730). */
const pageZero = (v) => (v === null || v === undefined ? 0 : v);

/**
 * The suggestion for the pairs and the typed goal, as the multi form asks it (module 99067, CRE index~103.c9aeb40a.js @6836: `getSuggestedRoiGoalInputs: U ? M : N` for its second read, N being the
 * baseline list `[D()]` and M the list the graph flow builds from the baseline's answer). TWO POSTs either way, the cap and the suggested goal being the SECOND answer's: with the graph flag the
 * baseline (the input alone), then the list of inputs the page builds from the baseline's answer and the goal (create-shop-roi.mjs graphGoalOverrides); without it the baseline, then the baseline
 * AGAIN — the goal typed in the field is not an input of the page's read there (the whole-shop form's field is another module and does put it in: create-shop-roi.mjs readShopRoiSuggestion). A refused
 * read is `available: false` (the page swallows it: no cap), a refused baseline ends the read there. @returns {Promise<object>} readRoiSuggestion's answer, with `baseline` (the first answer's goals)
 */
export async function readPairsRoiSuggestion(t, account, { pairs, roi, graph, costItems = COST_ITEMS }) {
    const base = pairsSuggestionInput({ pairs, graph, costItems });
    const baseline = await readRoiSuggestion(t, account, [base]);
    const about = { ecpRoi2Goal: baseline.ecpRoi2Goal, historySetRoi: baseline.historySetRoi };
    if (!baseline.available) return { ...baseline, baseline: about };
    if (graph !== true) return { ...(await readRoiSuggestion(t, account, [base])), baseline: about };
    const inputs = graphGoalOverrides({ roi, suggestedGoal: pageZero(baseline.ecpRoi2Goal), historySetRoi: pageZero(baseline.historySetRoi) }).map((o) => ({ ...base, ...o }));
    return { ...(await readRoiSuggestion(t, account, inputs)), baseline: about };
}

/**
 * The page's ERROR for a goal above the cap on this form: unlike the 全域 form's (which needs whiteListMap.dualCommissionCreationDeliveryLogic), the 乘方 validator makes a goal above
 * `roi2UpperBound` an error whatever the flags (CRE index~103.c9aeb40a.js @48811-49314). No suggestion, or none that names a cap, is no cap: the page then holds the goal to 0.01 ~ 10000.
 */
export function roiCapProblem(roi, suggestion) {
    if (suggestion === null || suggestion === undefined || suggestion.available !== true) return null;
    const cap = suggestion.roi2UpperBound;
    if (!(cap > 0)) return null;
    return roi > cap ? `当前设置过高，为保障基本跑量，最大不超过${cap}` : null;
}

/** The page's WARNING (it does not stop the publish) for a goal above the suggested one: 当前设置偏高 (CRE index~103 @49314); null when there is none to say. */
export function roiWarning(roi, suggestion) {
    if (suggestion === null || suggestion === undefined || suggestion.available !== true) return null;
    const suggested = suggestion.ecpRoi2Goal;
    if (!(suggested > 0)) return null;
    return roi > suggested ? `当前设置偏高：页面对高于建议值（${suggested}）的目标只给警告，不挡发布` : null;
}

// ---------------------------------------------------------------------------------------------------------------------
// The two switches only some accounts have

/** GET GetSmartShippingInsuranceSwitch { MarGoal: 1 } (index~95.ad45bf2f.js @30493-30850): data.EnableOpen, a boolean. */
export async function readShippingInsuranceSwitch(t, account) {
    const what = '智能运费险开关 GetSmartShippingInsuranceSwitch';
    const data = objectField(await readJson(t, site, accountGet(site, account, OVERALL_PATHS.shippingSwitch, { MarGoal: '1' }), { what }), 'data', what);
    if (typeof data.EnableOpen !== 'boolean') throw schemaMismatch(what, `"EnableOpen" is ${kind(data.EnableOpen)}, not true/false`);
    return { enableOpen: data.EnableOpen };
}

/** The mode the field takes from the switch: ACTIVATED 2 when EnableOpen, else DISABLED 1 (SmartShippingInsuranceMode: Undefined 0, DISABLED 1, ACTIVATED 2; index~07b822cc @125288). */
export const shippingInsuranceMode = (enableOpen) => (enableOpen ? 2 : 1);

/** The default of the 智能分期免息 field: ACTIVATED 2 on the default-on whitelist, DISABLED 1 otherwise (index~95 @25328; SmartInstallmentMode: Undefined 0, DISABLED 1, ACTIVATED 2). */
export const installmentMode = (flags) => (flags.smart_installment_default_on_white_list ? 2 : 1);
