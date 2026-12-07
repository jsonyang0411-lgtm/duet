// The product picker of the 全域推广 · 推商品 create page (/uni-creation/product, its 「添加商品」 drawer): the request it sends to list the products, the
// answer as its code reads it, and the page's own rules for which product can be picked and what the page writes under a product that cannot. Not a
// command: it exports no `run` (the command is plan-product-candidates.mjs). Pure functions plus one read of the account facts.
//
// WHERE IT COMES FROM (bundle store qianchuan, `…/qc/uni-creation/static/js/`, read 2026-10-08; "file @offset" points at the code):
//   the product field of the 推商品 page   index~107.3efcb64e.js @32521 (`tn`): data { maxSize 30, enableRoi2ProductNobid true, enableDualCommissionGuide true,
//                                          enableRecommendProduct !o, enableLimitProductFilter !o } with o = whiteList.supermarket_supplier_adv ||
//                                          whiteList.supermarket_brand_shop_supplier_adv; its initializer puts isNeedRelatedStarTask = whiteList.inStarWhiteList
//                                          (module 82355, index~94.902dbf29.js @34127).
//   the field component                    module 50921 (index~5.739f5daf.js @70903): the drawer's tabs — 「全部」 is All4Fxg (1) for a 抖店 account
//                                          (userInfo.accountInfo.ecpAccountType === Fxg 1), All4Daren (101) otherwise, and the single tab AllianceTalent (26) for a
//                                          抖音号 that is only a 联盟达人 (not 官方 / 自运营 / 合作达人) (@72356, @72734).
//   the drawer                             module 80932 (index~6.bd7ed744.js @15095, 「添加商品」): isSingleAuth = authTypes has 4 (module 64646 `As`, index~101
//                                          @55614); isSupportCosRatio / isShowDualCommission = the 抖音号 is a 联盟达人 and the whitelist has
//                                          inStarOrAllianceWhiteList / dualCommissionCreationDeliveryLogic (@18858); tab All4Fxg renders module 28165, the
//                                          two 达人 tabs (All4Daren, AllianceTalent) module 10507 (another request: cursor paging; not modelled).
//   the 「全部」 tab of a 抖店 account      module 28165 (index~7.3ad5837a.js @15323, `all-fxg`): first fetch { keyword "", sortField "audit_time", sortType "desc",
//                                          page 1, pageSize 30 } (@17399); 「只看未投放商品」 starts as enableLimitProductFilter (@17459) and is sent as
//                                          createRoi2LimitProduct; needCosRatio = isSupportCosRatio || isShowDualCommission (@19162).
//   the fetch                              module 7485 (index~94.902dbf29.js @17194) → module 88089 `pv` (@48916): GET /ad/api/creation/v1/product/list-products (@50052)
//                                          with the query built at @50630 (pickerQuery below, in the same key order); the request layer (module 71176) appends aavid
//                                          and gfversion. The answer: status_code 0 → data { productListInfos [{ productInfo, channel?, grayOutCheckResults? }],
//                                          pagination { page, pageSize, totalPage, totalNum, cursor, hasMore }, productTagDescs, extra, searchProductCheckResults,
//                                          overCreateRoi2LimitProduct } (`p` / `v` / `g` @51700-52300; `f` copies id ↔ productId and hangs the row's
//                                          grayOutCheckResults on the product and on its channel).
//   the table                              module 40227 (index~6.bd7ed744.js @71897): page-number paging over totalNum, page sizes 10 / 20 / 30.
//   which row is disabled                  module 83501 `getDisabled` (index~94.902dbf29.js @16144, rule @16841): a gray-out text (module 94401) || isCreateRoi2Limit ||
//                                          isRoi2Limit || already chosen || the 30-product limit || channel.putStatus === "1" (W7.Unavailable, @16535) ||
//                                          roi2ShopAuthStatus set and not Authorized (module 39349 `B`, @61104). For a plan being created nothing is chosen yet and the
//                                          plan has no products of its own, so "already chosen" and the limit do not apply (availability below).
//   what the page writes under a row       module 65380 `disabled-reason` (index~6.bd7ed744.js @32965): (1) a selectable row in a 全店托管 plan (isInUniPromShop)
//                                          gets the notice 「该商品已创建「全店托管」计划。当前计划成功创建后，全店托管计划将停止投放该商品」 (@37907); else (2) the
//                                          text of module 39349 `U` (existing 全域 plan under this 抖音号, or the shop's 全域 authorization; @60983); else (3) the
//                                          gray-out text of module 94401 (@58114): the page's own words for grayOutCheckResults[0].type (table `pe` of module
//                                          63558, @22571) or else the platform's grayOutCheckResults[0].desc.
//
// GRADE OF THE EVIDENCE: B for everything about list-products — the request, the answer and every field are what the page's code builds and reads; no capture
// holds this request (the drawer was never opened during a capture). The account facts it rests on are A where marked (user/info, get-whitelist and
// get-aweme-list-v2 answers were captured on the create page).

import { DyError } from '../../errors.mjs';
import { beijingTime, objectField, readJson, rowsField, schemaMismatch, totalField } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { accountGet, accountQuery, enumName } from './common.mjs';
import { PATHS as CREATE_PATHS } from './create-reads.mjs';

const site = SITES.qianchuan;

export const PATHS = Object.freeze({
    listProducts: '/ad/api/creation/v1/product/list-products',
    userInfo: CREATE_PATHS.userInfo,
    whitelist: CREATE_PATHS.whitelist,
    awemeList: CREATE_PATHS.awemeList,
});

// ---------------------------------------------------------------------------------------------------------------------
// The page's enumerations (module 7408, index~94.902dbf29.js @53212, unless said otherwise)

/** The drawer's tabs (`lZ`, @54039). Only All4Fxg is modelled; the list request's `tab` is the tab itself except the 达人 tabs (module 15598 `n$`). */
export const TABS = Object.freeze({ All4Fxg: 1, NewProduct: 2, Suggest: 5, TrendProduct: 14, Mac: 15, SuggestByEstimateGrowth: 16, SelfServiceSuggest: 21, AllianceTalent: 26, All4Daren: 101 });
/** ecpAccountType (`P6`): Unknown 0, Fxg 1 (抖店), BuyinEcDaren 2, BuyinNormalDaren 3, BuyinInst 4. */
export const ACCOUNT_TYPES = Object.freeze({ 0: 'Unknown', 1: 'Fxg', 2: 'BuyinEcDaren', 3: 'BuyinNormalDaren', 4: 'BuyinInst' });
export const ACCOUNT_TYPE_FXG = 1;
/**
 * The product delivery problems (`cN`, @54473): the codes the page looks up its gray-out texts by (grayOutCheckResults[].type, module 94401) and the keys of
 * get-product-detail's desc map (the transfer initializer of module 82355 deletes CreateRoi2Limit from it).
 */
export const GRAY_OUT_TYPES = Object.freeze({
    3: 'DepositPresellAndVirtualProduct', 6: 'NotShopAdDeliveryCategory', 7: 'LimitedCategory', 8: 'LowRTBShopLimitScore', 10: 'HasNoProductName', 11: 'HasNoProductDesc',
    12: 'HasNoProductImg', 15: 'OfflineCategory', 16: 'UnsupportedProductBiz', 18: 'NoAuthForChannel', 22: 'ClosedPromotion', 23: 'Roi2Limit', 24: 'CreateRoi2Limit',
    25: 'OfflineChannel', 26: 'NotDouMarketProduct',
});
/**
 * The page's own words for a gray-out type (`pe` of module 63558, index~94.902dbf29.js @22571; a rich text is joined as it is shown — the link words inline, the
 * links left out). A type that is not here is shown with the platform's own grayOutCheckResults[0].desc; with no desc the page shows nothing and does not
 * disable the row for it.
 */
export const GRAY_OUT_TEXTS = Object.freeze({
    25: '渠道品信息异常，可能是渠道品已失效/下架/过期或渠道品状态更新，请重新选择商品或联系商家到「抖店-商品管理」 中进行修改和配置',
    3: '商品不符合投放要求，该虚拟商品目前在定金预售活动期间，暂时无法进行投放',
    7: '商品不符合投放要求，该类目禁止/限制投放，了解商品投放要求详见巨量千川准入&管控规则指引 ，具体咨询可联系您的销售或客服同学',
    26: '商品不符合投放要求，该商品为跨供应商组套商品，暂不支持进行千川投放',
    23: '该商品正在使用商品全域投放，当前计划受互斥影响，暂不支持创建',
    8: '绑定的店铺体验分低于60分，现已无法创建推商品计划，相关指标改善后可恢复投放',
    15: '商品类目非上线状态，暂不支持投放，详情可前往「抖店后台」确认',
    6: '商品类目暂不支持投放，请根据规则进行排查，点击查看详情',
});
/** roi2ShopAuthStatus (`K6`, @55188) — the enum module 39349 compares this row field with (`!== K6.Authorized`, `=== K6.Waiting`). */
export const SHOP_AUTH_STATUSES = Object.freeze({ '-1': 'NoAuthorization', 0: 'All', 1: 'Authorized', 2: 'Expire', 3: 'Waiting', 4: 'ApplyExpire' });
const AUTHORIZED = 1;
const WAITING = 3;
/** roi2ShopAuthInitStatus (`r8`, @55374). */
export const SHOP_AUTH_INIT_STATUSES = Object.freeze({ 1: 'OfficialAuthInitialized', 2: 'OfficialAuthUninitialized', 3: 'UnofficialAuth' });
/**
 * The authorization actions of module 39349 (`eA`, @53800: Apply 0, Applying 1, Dismiss 2, UnInitialized 3), each with the page's sentence (before its
 * 「（商品所属店铺：…）」 suffix, which this tool does not print) and the label of its link (@61379).
 */
export const AUTH_ACTIONS = Object.freeze({
    Apply: { text: '暂无权限，可向所选抖音号申请商品全域投放权限', label: '点此申请' },
    Applying: { text: '暂无权限，已提交的商品全域投放授权申请待处理', label: '查看如何处理' },
    Dismiss: { text: '暂无权限，所选抖音号已授权给其他账户，如需投放需先解除对其他账户的授权', label: '点此解除' },
    UnInitialized: { text: '暂无使用所选抖音号投放商品所属店铺的全域投放权限，请耐心等待权限配置生效', label: '' },
});
/** roi2ShopAuthInitStatus → the action the page offers for it (module 39349, the map inside `U`). */
const INIT_ACTION = Object.freeze({ 1: 'Dismiss', 2: 'UnInitialized', 3: 'Apply' });
/** The existing-plan sentences of module 39349 `U` (index~94.902dbf29.js @62100-62700), for a page with enableRoi2ProductNobid (the 推商品 page sets it). */
export const PLAN_TEXTS = Object.freeze({
    nobid: '当前商品在该抖音号下已存在全域推商品-放量投放计划',
    overall: '当前商品在该抖音号下已存在商品乘方计划',
    custom: '当前商品在该抖音号下已存在全域推商品-控成本投放计划',
    customWithoutNobid: '当前商品在该抖音号下已存在全域推商品，暂不支持重复添加',
    customAndNobid: '当前商品在该抖音号下已存在商品全域投放',
    overallAndNobid: '当前商品在该抖音号下已存在商品乘方和全域投放-放量投放计划',
});
/** The notice of module 65380 for a selectable row in a 全店托管 plan (qianchuan theme, index~6.bd7ed744.js @37907). */
export const SHOP_PLAN_NOTICE = '该商品已创建「全店托管」计划。当前计划成功创建后，全店托管计划将停止投放该商品';
/** Channel types (module 63558 `MV`, @22407: ChannelType_SelfSell 3, ChannelType_Kol 4). */
export const CHANNEL_TYPES = Object.freeze({ 3: '商家自卖', 4: '达人自播' });
/** channel.putStatus Unavailable (`W7`, @57520: Listing "0", Unavailable "1"): a STRING compared with ===. */
const PUT_STATUS_UNAVAILABLE = '1';

/** The page's other words about the picker and its 发布 dialog. Every one is quoted in the command's help (its test holds the help to that); some also in the result. */
export const PAGE_TEXTS = Object.freeze({
    undeliveredOnly: '只看未投放商品', // module 98424 (index~6.bd7ed744.js @78624), sent as createRoi2LimitProduct
    // its hint, shown only with the box ticked AND the answer saying overCreateRoi2LimitProduct (`modelValue && overCreateRoi2LimitProduct`, @78702)
    undeliveredNotFiltered: '由于当前商品数量较多，部分已投放商品可能存在未过滤的情况',
    requirementsFxg: '1、商品状态为审核通过且上架 2、商品类目符合千川可投类目要求：查看类目要求 3、商品所在店铺和当前账号绑定店铺为同一个', // module 63558 `WJ` (index~94 @21883), 「找不到商品」
    // module 17334 (index~6 @51954, list-empty-update), when nothing is listed for a keyword: a 19-digit keyword (module 15598 `DW`) with searchProductCheckResults
    // ({id} is the keyword) / a 19-digit keyword without them / any other keyword
    searchNotFound: '未找到商品(ID：{id})，原因如下：',
    searchNotFoundCheck: '未找到商品，请确认搜索内容是否正确',
    searchNotFoundTryId: '未找到商品，请尝试通过商品ID精确搜索',
    // the 发布 dialog of a create (module 7210 PublishConfirmModal, index~20.f5e03bd8.js @9761, its rich text joined; a 转投 shows other words)
    publishNotice: '全域投放投放时，受到互斥影响的标准投放计划将会暂停，可在全域计划未投放时手动恢复。同时小店随心推订单将被终止，终止后不可恢复。',
});

// ---------------------------------------------------------------------------------------------------------------------
// Field readers. A field that is missing or null is null (the page reads an absent field as nothing); a field of a type the page's code does not handle is
// SCHEMA_MISMATCH naming the row and the field — never a null.

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const absent = (v) => v === undefined || v === null;
function said(v) {
    if (v === undefined) return 'missing';
    if (v === null) return 'null';
    if (Array.isArray(v)) return 'a list';
    if (typeof v === 'object') return 'an object';
    if (typeof v === 'string') return JSON.stringify(v.length > 40 ? `${v.slice(0, 40)}…` : v);
    return `a ${typeof v} (${String(v)})`;
}
const wrong = (at, field, v, expected) => schemaMismatch(at, `"${field}" is ${said(v)}, not ${expected}`);

function optText(obj, field, at) {
    const v = obj[field];
    if (absent(v)) return null;
    if (typeof v !== 'string') throw wrong(at, field, v, 'text');
    return v;
}
function optBool(obj, field, at) {
    const v = obj[field];
    if (absent(v)) return null;
    if (typeof v !== 'boolean') throw wrong(at, field, v, 'true/false');
    return v;
}
function optInt(obj, field, at, { digitsText = false } = {}) {
    const v = obj[field];
    if (absent(v)) return null;
    // only where the caller says the page sends the number as text of digits (seen live 2026-12-03: channel.channelType "4")
    if (digitsText && typeof v === 'string' && /^-?\d{1,15}$/.test(v)) return Number(v);
    if (!Number.isSafeInteger(v)) throw wrong(at, field, v, 'an integer');
    return v;
}
/** An id the platform sends as text of digits; "" reads as none. A JSON number is refused: an id of 19 digits has lost digits as a number. */
function optId(obj, field, at) {
    const v = obj[field];
    if (absent(v) || v === '') return null;
    if (typeof v !== 'string' || !/^\d+$/.test(v)) throw wrong(at, field, v, 'text of digits');
    return v;
}
/** A figure the page prints as it came (sellNum, purchasableStockNum): a number or a text; anything else is a changed answer. */
function optShown(obj, field, at) {
    const v = obj[field];
    if (absent(v)) return null;
    if (typeof v === 'number' ? !Number.isFinite(v) : typeof v !== 'string') throw wrong(at, field, v, 'a number or text');
    return v;
}
/** Unix seconds (a number or text of digits) as Beijing time; 0 / "0" / absent is null (the page prints "-"). */
function optUnix(obj, field, at) {
    const v = obj[field];
    // "-1": seen live 2026-12-03 as a channel item's channelEndTime (a channel without an end): read as no time.
    if (absent(v) || v === '' || v === '0' || v === 0 || v === '-1' || v === -1) return null;
    const n = typeof v === 'number' ? v : typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : NaN;
    if (!Number.isSafeInteger(n) || n < 0) throw wrong(at, field, v, 'Unix seconds');
    try {
        return beijingTime(n);
    } catch (err) {
        if (err instanceof RangeError) throw wrong(at, field, v, 'Unix seconds within the range of a date');
        throw err;
    }
}
/**
 * The price the page prints: `priceLower ? currency(priceLower).divide(100) : "-"` (module 23203) — fen ÷ 100, rounded to the fen; absent, the number 0 or ""
 * (falsy: the page prints "-") is null, while the text "0" is truthy and prints 0.
 */
function optPriceYuan(obj, field, at) {
    const v = obj[field];
    if (absent(v) || v === '' || v === 0) return null;
    const n = typeof v === 'number' ? v : typeof v === 'string' && /^\d+(\.\d+)?$/.test(v) ? Number(v) : NaN;
    if (!Number.isFinite(n) || n < 0) throw wrong(at, field, v, 'an amount in fen');
    return Math.round(n) / 100;
}

/**
 * grayOutCheckResults as the page holds it on a product: a list of { type, desc } (the row's own list, which `f` of module 88089 hangs on the product and on
 * its channel; a product without one keeps whatever it carries itself). Absent or null is none (null); entries must be objects with an integer type (or text
 * of digits: the page looks the type up as a key) and a text desc when there is one.
 */
function checkList(list, at) {
    if (absent(list)) return null;
    if (!Array.isArray(list)) throw wrong(at, 'grayOutCheckResults', list, 'a list');
    list.forEach((c, i) => {
        const of = `${at} grayOutCheckResults[${i}]`;
        if (!isObject(c)) throw schemaMismatch(of, `the entry is ${said(c)}, not an object`);
        const type = c.type;
        if (!absent(type) && !Number.isSafeInteger(type) && !(typeof type === 'string' && /^\d+$/.test(type))) throw wrong(of, 'type', type, 'a type code');
        if (!absent(c.desc) && typeof c.desc !== 'string') throw wrong(of, 'desc', c.desc, 'text');
    });
    return list;
}

// ---------------------------------------------------------------------------------------------------------------------
// The page's rules, as functions of the product object the page holds (productInfo with the row's grayOutCheckResults hung on it). They are written in the
// shape of the page's own expressions so that what the page does with an absent field (undefined) and with null stays the same here.

/** A check's text as the page shows it (module 94401 for one entry): the page's own words for its type, else its desc (an empty one is none); null when it has neither. */
export function checkText(check) {
    if (!isObject(check)) return null;
    const own = absent(check.type) ? null : enumName(GRAY_OUT_TEXTS, check.type);
    if (own) return { text: own, from: 'page' };
    if (check.desc) return { text: check.desc, from: 'platform' };
    return null;
}

/** Module 94401 `l`: the gray-out reason the page shows for a product — the FIRST check only — or null. */
export function grayOutReason(product) {
    const checks = product?.grayOutCheckResults;
    if (!checks || checks.length === 0) return null;
    const shown = checkText(checks[0]);
    if (!shown) return null;
    const type = checks[0].type;
    return { type: absent(type) ? null : type, typeName: absent(type) ? null : enumName(GRAY_OUT_TYPES, type), ...shown };
}

/** Module 39349 `B`: the shop's 全域 authorization keeps the row from being picked — roi2ShopAuthStatus is set (truthy) and is not Authorized. */
export function authBlocks(product) {
    const status = (product || {}).roi2ShopAuthStatus;
    return !!status && status !== AUTHORIZED;
}

/**
 * Module 39349 `U` (index~94.902dbf29.js @61160): the existing-plan or authorization text the page writes under a product, or null for none. `official` is
 * whether the chosen 抖音号 is an 官方 account (module 64646 `FU`: authTypes has 1): without an init status it decides between 「点此解除」 and 「点此申请」.
 * `enableRoi2ProductNobid` is the 推商品 page's own setting (true). The sentence is returned without the page's 「（商品所属店铺：…）」 suffix: the shop's name
 * is not printed (`shopNameOmitted` says whether the page would have added it).
 * @returns {null | { text: string, shopNameOmitted: boolean, existingPlans: { kind: 'custom'|'nobid'|'overall', adId: string }[], action: { kind: string, label: string }|null }}
 */
export function planOrAuthReason(product, { official, enableRoi2ProductNobid = true }) {
    const { isCreateRoi2Limit: limited, createRoi2LimitAdId: custom, createRoi2LimitAdIdByNobid: nobid, roi2ShopAuthStatus: status, roi2ShopAuthInitStatus: init,
        shopName = '', createOverallMarketingLimitAdId: overall } = product;
    let text = '';
    let action = null;
    let fromAuth = false;
    const take = (kind) => {
        // the page's switch: a kind it has no case for (an init status it does not map) sets nothing
        if (!Object.hasOwn(AUTH_ACTIONS, kind ?? '')) return;
        text = AUTH_ACTIONS[kind].text;
        fromAuth = true;
        action = { kind, label: AUTH_ACTIONS[kind].label };
    };
    if (status !== undefined && status !== AUTHORIZED && status !== WAITING) take(init !== undefined ? (Object.hasOwn(INIT_ACTION, init ?? '') ? INIT_ACTION[init] : undefined) : (official ? 'Dismiss' : 'Apply'));
    else if (status === WAITING) take('Applying');
    if (!limited && !action) return null;
    const existingPlans = [];
    if (nobid) { text = PLAN_TEXTS.nobid; fromAuth = false; existingPlans.push({ kind: 'nobid', adId: String(nobid) }); }
    if (custom) {
        if (overall) { text = PLAN_TEXTS.overall; existingPlans.push({ kind: 'overall', adId: String(overall) }); }
        else { text = enableRoi2ProductNobid ? PLAN_TEXTS.custom : PLAN_TEXTS.customWithoutNobid; existingPlans.push({ kind: 'custom', adId: String(custom) }); }
        fromAuth = false;
    }
    if (nobid && custom) text = PLAN_TEXTS.customAndNobid;
    if (overall && nobid) text = PLAN_TEXTS.overallAndNobid;
    return { text, shopNameOmitted: fromAuth && Boolean(shopName), existingPlans, action };
}

/**
 * Module 83501 `getDisabled` for a plan being created (nothing chosen yet, no products of its own, below the 30-product limit): which of the page's terms
 * keep this product from being picked. `channel` is the row's channel item (or null). Available when the list is empty.
 * @returns {{ available: boolean, unavailableBecause: ('gray-out'|'existing-plan'|'roi2-limit'|'channel-unavailable'|'shop-authorization')[] }}
 */
export function availability(product, channel) {
    const because = [];
    if (grayOutReason(product)) because.push('gray-out');
    if (product?.isCreateRoi2Limit) because.push('existing-plan');
    if (product?.isRoi2Limit) because.push('roi2-limit');
    if (channel && channel.putStatus === PUT_STATUS_UNAVAILABLE) because.push('channel-unavailable');
    if (authBlocks(product)) because.push('shop-authorization');
    return { available: because.length === 0, unavailableBecause: because };
}

/**
 * Module 65380: what the page writes under the row, in its order — the 全店托管 notice for a selectable row in a 全店托管 plan, else the existing-plan /
 * authorization text, else the gray-out text — or null for nothing.
 */
export function shownReason(product, { available, official }) {
    if (product.isInUniPromShop && available) return { kind: 'shop-plan', text: SHOP_PLAN_NOTICE, blocks: false };
    const plan = planOrAuthReason(product, { official });
    if (plan && plan.text) {
        return {
            kind: plan.existingPlans.length ? 'existing-plan' : 'shop-authorization', text: plan.text, blocks: !available,
            ...(plan.shopNameOmitted ? { shopNameOmitted: true } : {}),
            ...(plan.existingPlans.length ? { existingPlans: plan.existingPlans } : {}),
            ...(plan.action ? { action: plan.action } : {}),
        };
    }
    const gray = grayOutReason(product);
    if (gray) return { kind: 'gray-out', type: gray.type, typeName: gray.typeName, text: gray.text, from: gray.from, blocks: !available };
    return null;
}

// ---------------------------------------------------------------------------------------------------------------------
// The request

/**
 * The query of the list request (module 88089 `pv` and the tab's fetch params), in the page's key order, without aavid / gfversion (accountQuery adds them,
 * as the request layer appends them). Keys the page leaves undefined (paginationType, sceneSource) are left out, as axios leaves them out.
 */
export function pickerQuery({ page, pageSize, keyword = '', awemeId, singleVideoAuth, undeliveredOnly, needCosRatio, needRelatedStarTask, tab = TABS.All4Fxg }) {
    return {
        keyword, sortField: 'audit_time', sortType: 'desc', page, pageSize,
        awemeId, tab, isAwemeSingleVideoAuth: singleVideoAuth ? '1' : '0',
        createRoi2LimitProduct: undeliveredOnly, filterNotDeliveryProduct: false, needRoi2ShopAuthInitStatus: false, needCosRatio,
        needUniPromShopInfo: Boolean(awemeId), isNeedImageAggregateProduct: true, useProductListInfo: true, needUnadvertisedDays: false,
        campaignTypeView: 1, campaignScene: 0, needRoi2LimitStatus: false, needCreateRoi2LimitStatus: true, adlabMode: 1, needShopLimitStatus: true,
        needRelatedStarTask, needDrivenUsers: false, needCanDeliveryVerticalImage: true,
    };
}

/** The built GET of one page. */
export function pickerRequest(account, input) {
    return buildRequest({ site, path: PATHS.listProducts, query: { ...pickerQuery(input), ...accountQuery(account) } });
}

// ---------------------------------------------------------------------------------------------------------------------
// The answer

/**
 * One row of productListInfos, checked: an object with a productInfo object that names its product (id or productId, text of digits; both present must agree,
 * as the page keys the row by id and prints productId), a channel item when there is one (the 渠道品 the page shows in the product's place: its own figures,
 * its putStatus, its channelEndTime and a nested `channel` { channelId, channelType } — module 23203 reads `channel.channelId` of the item it shows),
 * grayOutCheckResults a list of checks when there is one, and every field the projection reads of the type the page's code handles. Returns the product and
 * the channel item as the page holds them (id ↔ productId filled, the row's checks hung on both — module 88089 `f`), new objects: the platform's row is not
 * changed.
 */
export function pickerRow(row, at) {
    if (!isObject(row)) throw schemaMismatch(at, `the row is ${said(row)}, not an object`);
    const info = row.productInfo;
    if (!isObject(info)) throw wrong(at, 'productInfo', info, 'an object');
    const rowChecks = checkList(row.grayOutCheckResults, at);
    const hold = (item, of, { needsId }) => {
        const id = optId(item, 'id', of);
        const productId = optId(item, 'productId', of);
        if (needsId && id === null && productId === null) throw schemaMismatch(of, 'it names no product ("id" and "productId" are both missing)');
        if (id !== null && productId !== null && id !== productId) throw schemaMismatch(of, '"id" and "productId" name different products');
        const own = rowChecks ? null : checkList(item.grayOutCheckResults, of);
        return { ...item, id: id ?? productId, productId: productId ?? id, grayOutCheckResults: rowChecks ?? own ?? undefined };
    };
    const product = hold(info, `${at} productInfo`, { needsId: true });
    let channel = null;
    if (!absent(row.channel)) {
        if (!isObject(row.channel)) throw wrong(at, 'channel', row.channel, 'an object');
        // the page keys the row by the product's id; the channel item needs none of its own
        channel = hold(row.channel, `${at} channel`, { needsId: false });
    }
    // every field the projection reads, checked here so that --raw (which returns the rows as sent) checks the same
    for (const [item, of] of [[product, `${at} productInfo`], ...(channel ? [[channel, `${at} channel`]] : [])]) {
        optText(item, 'name', of);
        optPriceYuan(item, 'priceLower', of);
        optShown(item, 'sellNum', of);
        optShown(item, 'purchasableStockNum', of);
        optUnix(item, 'auditTime', of);
        categoryOf(item, of);
        tagLabels(item, of);
    }
    for (const f of ['isInUniPromShop', 'isCreateRoi2Limit', 'isRoi2Limit', 'hasRelatedStarTask']) optBool(product, f, `${at} productInfo`);
    for (const f of ['createRoi2LimitAdId', 'createRoi2LimitAdIdByNobid', 'createOverallMarketingLimitAdId']) optId(product, f, `${at} productInfo`);
    for (const f of ['roi2ShopAuthStatus', 'roi2ShopAuthInitStatus']) optInt(product, f, `${at} productInfo`);
    optText(product, 'shopName', `${at} productInfo`);
    if (channel) {
        const of = `${at} channel`;
        const put = channel.putStatus;
        if (!absent(put) && typeof put !== 'string') throw wrong(of, 'putStatus', put, 'text ("0" / "1": the page compares it with the text "1")');
        optUnix(channel, 'channelEndTime', of);
        channelOf(channel, of);
    }
    return { product, channel };
}

/** The nested `channel` { channelId, channelType } of the channel item (module 23203: 「渠道ID」 and 「销售渠道配置」), or null when the item has none. */
function channelOf(item, at) {
    const c = item.channel;
    if (absent(c)) return null;
    if (!isObject(c)) throw wrong(at, 'channel', c, 'an object');
    const of = `${at} channel`;
    const id = c.channelId;
    if (!absent(id) && !(typeof id === 'string' && id !== '') && !Number.isSafeInteger(id)) throw wrong(of, 'channelId', id, 'an id');
    const type = optInt(c, 'channelType', of, { digitsText: true });
    return { channelId: absent(id) ? null : String(id), channelType: type, channelTypeName: enumName(CHANNEL_TYPES, type) };
}

/** Module 15598 `H8`: the category the page prints — the fourth level unless it is exactly "", then the third, the second, the first (an absent level is printed as nothing). */
function categoryOf(item, at) {
    const d = item.categoryDetail;
    if (absent(d)) return null;
    if (!isObject(d)) throw wrong(at, 'categoryDetail', d, 'an object');
    for (const k of ['firstCname', 'secondCname', 'thirdCname', 'fourthCname']) optText(d, k, `${at} categoryDetail`);
    const pickLevel = d.fourthCname !== '' ? d.fourthCname : d.thirdCname !== '' ? d.thirdCname : d.secondCname !== '' ? d.secondCname : d.firstCname;
    return typeof pickLevel === 'string' && pickLevel !== '' ? pickLevel : null;
}

/** ecpProductTagText labels (module 5257: the tags the page shows; a channel product shows none). */
function tagLabels(item, at) {
    const list = item.ecpProductTagText;
    if (absent(list)) return [];
    if (!Array.isArray(list)) throw wrong(at, 'ecpProductTagText', list, 'a list');
    return list.map((t, i) => {
        if (!isObject(t)) throw schemaMismatch(`${at} ecpProductTagText[${i}]`, `the tag is ${said(t)}, not an object`);
        const label = optText(t, 'label', `${at} ecpProductTagText[${i}]`);
        if (label === null) throw schemaMismatch(`${at} ecpProductTagText[${i}]`, 'the tag has no "label"');
        return label;
    });
}

/** The figures the page prints for an item (the product, or the channel item the page shows in its place). */
function shownFigures(item, at) {
    return {
        name: optText(item, 'name', at),
        priceYuan: optPriceYuan(item, 'priceLower', at),
        sellNum: optShown(item, 'sellNum', at),
        stock: optShown(item, 'purchasableStockNum', at),
        firstListedAt: optUnix(item, 'auditTime', at),
    };
}

/** A check as the result shows it: the platform's type, the page's name for it, and the text the page would show for it (or null). */
function checkOut(c) {
    const shown = checkText(c);
    const type = absent(c.type) ? null : c.type;
    return { type, typeName: type === null ? null : enumName(GRAY_OUT_TYPES, type), text: shown?.text ?? null, from: shown?.from ?? null };
}

/**
 * One row as the result shows it. `official` is whether the chosen 抖音号 is 官方 (module 64646 `FU`). The figures and tags are the product's own; when the row
 * has a channel item, the page prints the channel item's figures in their place (module 46055: `channel ?? product`) and no tags for it (module 5257), and
 * the channel item's figures are under `channel`.
 */
export function projectRow({ product, channel }, { official }, at = 'row') {
    const pAt = `${at} productInfo`;
    const cAt = `${at} channel`;
    const { available, unavailableBecause } = availability(product, channel);
    const authStatus = optInt(product, 'roi2ShopAuthStatus', pAt);
    const initStatus = optInt(product, 'roi2ShopAuthInitStatus', pAt);
    const nested = channel === null ? null : channelOf(channel, cAt);
    return {
        productId: product.id,
        ...shownFigures(product, pAt),
        category: categoryOf(product, pAt),
        tags: tagLabels(product, pAt),
        channel: channel === null ? null : {
            channelId: nested?.channelId ?? null,
            channelType: nested?.channelType ?? null,
            channelTypeName: nested?.channelTypeName ?? null,
            putStatus: absent(channel.putStatus) ? null : channel.putStatus,
            unavailable: channel.putStatus === PUT_STATUS_UNAVAILABLE,
            endsAt: optUnix(channel, 'channelEndTime', cAt),
            ...shownFigures(channel, cAt),
        },
        available,
        unavailableBecause,
        reason: shownReason(product, { available, official }),
        inShopPlan: optBool(product, 'isInUniPromShop', pAt),
        existingPlans: {
            custom: optId(product, 'createRoi2LimitAdId', pAt),
            nobid: optId(product, 'createRoi2LimitAdIdByNobid', pAt),
            overall: optId(product, 'createOverallMarketingLimitAdId', pAt),
        },
        shopAuthorization: authStatus === null && initStatus === null ? null : {
            status: authStatus, statusName: enumName(SHOP_AUTH_STATUSES, authStatus), initStatus, initStatusName: enumName(SHOP_AUTH_INIT_STATUSES, initStatus),
        },
        grayOut: (product.grayOutCheckResults ?? []).map(checkOut),
        flags: { isCreateRoi2Limit: optBool(product, 'isCreateRoi2Limit', pAt), isRoi2Limit: optBool(product, 'isRoi2Limit', pAt) },
        starTask: optBool(product, 'hasRelatedStarTask', pAt),
    };
}

/**
 * One answer of list-products, checked: data an object; productListInfos a list (an empty listing is []: a missing list is not an empty one); pagination an
 * object with totalNum a row count (the page pages over it; a missing total is not 0); every row checked by pickerRow; overCreateRoi2LimitProduct true/false
 * when present; searchProductCheckResults a list of { checkResults: [check…] } when present.
 * @returns {{ list: object[], held: { product: object, channel: object|null }[], total: number, overCreateRoi2LimitProduct: boolean|null, searchChecks: object[]|null }}
 */
export function pickerPage(json, what) {
    const data = objectField(json, 'data', what);
    const list = rowsField(data, 'productListInfos', what);
    const total = totalField(objectField(data, 'pagination', what), 'totalNum', what);
    const held = list.map((row, i) => pickerRow(row, `${what} row ${i}`));
    const over = optBool(data, 'overCreateRoi2LimitProduct', what);
    let searchChecks = null;
    const search = data.searchProductCheckResults;
    if (!absent(search)) {
        if (!Array.isArray(search)) throw wrong(what, 'searchProductCheckResults', search, 'a list');
        searchChecks = search.map((entry, i) => {
            const of = `${what} searchProductCheckResults[${i}]`;
            if (!isObject(entry)) throw schemaMismatch(of, `the entry is ${said(entry)}, not an object`);
            return checkList(entry.checkResults, of) ?? [];
        });
    }
    return { list, held, total, overCreateRoi2LimitProduct: over, searchChecks };
}

/** What the page shows for a 19-digit search that found nothing (module 17334): the first entry's checks, numbered by the page; [] for none. */
export function searchReasons(searchChecks) {
    if (!searchChecks || searchChecks.length === 0) return [];
    return searchChecks[0].map(checkOut);
}

// ---------------------------------------------------------------------------------------------------------------------
// The account facts the drawer is built from

/** A flag the page reads with `window.whiteList.x`: absent is false, a boolean is itself, anything else is a changed answer. */
function flagOf(obj, name, what) {
    const v = obj[name];
    if (absent(v)) return false;
    if (typeof v !== 'boolean') throw wrong(what, name, v, 'true/false');
    return v;
}

/** The whitelist flags the picker reads (each the page's own window.whiteList key; the field config, the drawer and the product initializer). */
export const PICKER_FLAGS = Object.freeze(['supermarket_supplier_adv', 'supermarket_brand_shop_supplier_adv', 'inStarWhiteList', 'inStarOrAllianceWhiteList', 'dualCommissionCreationDeliveryLogic']);

const INFO_WHAT = '千川账号信息 user/info';
const LIST_WHAT = '千川功能白名单 get-whitelist';

/** `accountInfo.ecpAccountType` of user/info's data: REQUIRED (an integer in every capture); it decides the drawer's 「全部」 tab. */
function accountTypeOf(info) {
    const accountInfo = objectField(info, 'accountInfo', INFO_WHAT);
    const type = accountInfo.ecpAccountType;
    if (!Number.isSafeInteger(type)) throw wrong(INFO_WHAT, 'accountInfo.ecpAccountType', type, 'an integer');
    return type;
}

/** The whitelist flags the picker reads, from get-whitelist's data. */
function flagsOf(white) {
    return Object.fromEntries(PICKER_FLAGS.map((name) => [name, flagOf(white, name, LIST_WHAT)]));
}

/**
 * The picker's account facts from the two start-up answers a caller has ALREADY read (user/info's data and get-whitelist's data, each checked as an object): the same
 * checks as readPickerFacts, without asking the platform again — the page reads these two once at start-up and builds every drawer from them.
 */
export function pickerFactsOf(info, white) {
    return { ecpAccountType: accountTypeOf(info), flags: flagsOf(white) };
}

/**
 * user/info and get-whitelist, as the page's start-up requests (aavid in the query, no gfversion — create-reads.mjs). `accountInfo.ecpAccountType` is REQUIRED
 * (an integer in every capture): it decides the drawer's 「全部」 tab. Returns { ecpAccountType, flags }.
 */
export async function readPickerFacts(t, account) {
    const startUp = { aavid: account.aavid };
    const info = objectField(await readJson(t, site, accountGet(site, startUp, PATHS.userInfo), { what: INFO_WHAT }), 'data', INFO_WHAT);
    const type = accountTypeOf(info);
    const white = objectField(await readJson(t, site, accountGet(site, startUp, PATHS.whitelist), { what: LIST_WHAT }), 'data', LIST_WHAT);
    return { ecpAccountType: type, flags: flagsOf(white) };
}

/**
 * What the drawer decides from the account and the chosen 抖音号 row (the raw get-aweme-list-v2 row, checked by readAwemeRow): which tab it opens, and the
 * values that go into the list request. `modelled` is false, with the reason, where the page would use the other tab component (cursor paging), which this
 * tool does not model.
 */
export function pickerSetup({ ecpAccountType, flags }, awemeRow) {
    const types = Array.isArray(awemeRow.authTypes) ? awemeRow.authTypes : [];
    const official = types.includes(1);
    const self = types.includes(2);
    const cooperator = types.includes(3);
    const alliance = awemeRow.allianceInfo?.isAllianceTalent === true;
    const onlyAlliance = !official && !self && !cooperator && alliance;
    const supermarket = flags.supermarket_supplier_adv || flags.supermarket_brand_shop_supplier_adv;
    let modelled = { ok: true, why: null };
    if (ecpAccountType !== ACCOUNT_TYPE_FXG) {
        modelled = { ok: false, why: `the account is not a 抖店 account (ecpAccountType ${ecpAccountType}${enumName(ACCOUNT_TYPES, ecpAccountType) ? ` ${enumName(ACCOUNT_TYPES, ecpAccountType)}` : ''}): its 「全部」 tab is All4Daren, another request (cursor paging) that this command does not model` };
    } else if (onlyAlliance) {
        modelled = { ok: false, why: 'the chosen 抖音号 is only a 联盟达人 (not 官方 / 自运营 / 合作达人): the page opens its AllianceTalent tab, another request (cursor paging) that this command does not model' };
    }
    return {
        modelled,
        tab: TABS.All4Fxg,
        official,
        singleVideoAuth: types.includes(4),
        needCosRatio: alliance && (flags.inStarOrAllianceWhiteList || flags.dualCommissionCreationDeliveryLogic),
        needRelatedStarTask: flags.inStarWhiteList === true,
        undeliveredFilterOffered: !supermarket,
        undeliveredOnlyDefault: !supermarket,
    };
}

/** Not modelled: the page would use another request for this account or 抖音号. Nothing more is asked. */
export function notModelled(why) {
    return new DyError('NOT_MODELLED', `${why}; no product request was sent`, { hint: 'Nothing was concluded about the products. Open the page\'s 「添加商品」 drawer to see them.' });
}

// ---------------------------------------------------------------------------------------------------------------------
// Evidence, per field of the result (shown by the command)

export const FIELD_EVIDENCE = Object.freeze({
    request: 'B — module 88089 `pv` + module 28165 (index~94.902dbf29.js @50630, index~7.3ad5837a.js @17399); no capture holds list-products',
    answer: 'B — the page code reads data.productListInfos / pagination.totalNum / overCreateRoi2LimitProduct / searchProductCheckResults (module 88089 `p` `v` `g`); never seen on the wire',
    productId: 'B — productInfo.id or productId (module 88089 `f`)',
    'name / priceYuan / sellNum / stock / firstListedAt / category / tags': 'B — module 23203 (name, priceLower ÷ 100), module 46055 (sellNum, purchasableStockNum, auditTime, categoryDetail via 15598 `H8`), module 5257 (ecpProductTagText)',
    channel: 'B — row.channel, the channel item (module 46055 prints its figures; module 23203 reads its nested channel.channelId / channelType and channelEndTime; its putStatus "1" disables the row, module 83501)',
    available: 'B — module 83501 getDisabled, for a plan being created',
    reason: 'B — module 65380 (its order), module 39349 `U`, module 94401 + table `pe` of module 63558',
    inShopPlan: 'B — productInfo.isInUniPromShop (module 65380; asked with needUniPromShopInfo)',
    existingPlans: 'B — productInfo.createRoi2LimitAdId / createRoi2LimitAdIdByNobid / createOverallMarketingLimitAdId (module 39349)',
    shopAuthorization: 'B — productInfo.roi2ShopAuthStatus / roi2ShopAuthInitStatus (module 39349, enums K6 / r8 of module 7408)',
    grayOut: 'B — row.grayOutCheckResults [{ type, desc }] (module 88089 `f`, module 94401)',
    flags: 'B — productInfo.isCreateRoi2Limit (asked with needCreateRoi2LimitStatus) / isRoi2Limit (module 83501)',
    starTask: 'B — productInfo.hasRelatedStarTask (module 23203, 星选素材; asked with needRelatedStarTask)',
    'account type': 'A — user/info data.accountInfo.ecpAccountType, an integer in every capture',
    whitelist: 'A for inStarWhiteList / inStarOrAllianceWhiteList / dualCommissionCreationDeliveryLogic (booleans in the captured answers); B for supermarket_supplier_adv / supermarket_brand_shop_supplier_adv (absent from the captures, read as false like the page)',
    aweme: 'A — the chosen row of get-aweme-list-v2 (marGoal 1), checked in full by the aweme-accounts contract',
});
