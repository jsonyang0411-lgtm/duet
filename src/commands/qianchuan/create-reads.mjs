// The reads a plan-create command makes before it sends and after: the account's facts the page reads at start, the chosen 抖音号, the chosen
// products, the page's own name checks, and the created plan read back. Not a command: it exports no `run`. Every request goes through
// readJson; every answer is checked against the shape it has been seen to have (a capture) or that the page's own code reads (marked).
//
// WHAT THE PAGE READS AT START (bundle store qianchuan, `…/qc/uni-creation/static/js/`, read 2026-09-29):
//   GET /ad/api/v1/account/user/info    — module 82817 (index~101…): `abInfo.parameters` is a JSON text of the account's A/B parameters and becomes the
//                                          page's feature configuration; the AIGC default reads `qianchuan-product-roi2-aigc-default-open`.version === 1
//                                          (module 60321 `JX`, index~96.c258eb5f.js @66863). Answer seen (create-uni-product capture, 2026-09-29): data.abInfo.parameters
//                                          a JSON text of 130 keys, that key present with {version: 1}.
//   GET /ad/api/v1/account/user/get-whitelist — module 8886: `window.whiteList = Object.assign({}, window.whiteList, answer.data)`; the page reads flags from it
//                                          (hitProductNobidAllowList, uni_material_unlimited, …). Answer seen: data an object of 622 keys, all booleans but one number.
//   GET /ad/api/creation/v1/aweme/get-aweme-list-v2 — the picker's list (the captured request of `qianchuan aweme-accounts`; the chosen row checked by awemeRow).
//   POST /ad/api/creation/v1/product/get-product-detail — how the page turns product ids into rows (index~94.902dbf29.js, function A → module 88089 `jn`):
//                                          body { productIds, userId, aavid, scene:"", bizScene:"create_update", sceneSource:1, campaignTypeView:1, campaignScene:0,
//                                          isAdlab:false, adlabMode:1, getInfoByQueryScene:true, needProductActivity:true, needProductAggActivity:true,
//                                          needCosRatio:true, needRelatedStarTask:false }; the rows are data.productInfos[id], data.productChannelInfos[id] (its `channel`),
//                                          data.desc[id] (the reasons a product cannot be delivered). Initially code-only answer evidence; a real read on
//                                          2026-09-30 returned a product with desc[id]: [] (the page's Object.keys check permits an empty list).
//   POST /ad/api/creation/agw/ad/name/isOrderNameExist { name } → data.isExisted, and GET /ad/api/creation/v1/material/check-text?text= → data.dangerWords
//                                          (the page's name validator, module 99359 class A). The ordinary no-duplicate/no-danger case also passed a real
//                                          create preview on 2026-09-30; refused-name and changed-shape cases remain offline only.
//   GET /ad/api/creation/material/enable-nobid-aigc — module 11781 `Jl` (index~99.427dcbb9.js @41018): { status_code, data: <boolean> } — the AIGC switch of a 放量 plan
//                                          may be on only when it answers true. Answer seen (create-uni-product capture): data a boolean.
//   GET /ad/api/creation/v1/uni_prom/get-suggested-budget and GET …/get-suggested-estimate — what a 放量 plan's budget check and 权益预估 read (index~95 @13627, index~102
//                                          @35478). Requests from the page's code (B); GRADE C for both ANSWERS: no capture holds them. The estimate's fields go into the create body
//                                          (deliveryExtra), so its answer is read strictly.
//   GET /ad/api/v1/account/shop/get-shop-limit-status and GET /ad/api/creation/v1/aweme/get-account-risk-defense?event=order_create&advInfo= — the two reads behind the
//                                          page's disabled 发布计划 button (module 69043, index~105.85ebdcd0.js @49115; requests in module 70758 @16537). Both answers were
//                                          CAPTURED on the create page (2026-09-29) for the ordinary case: shop-limit-status data { score, shopLimitStatus 1 (Normal), reason "" };
//                                          risk-defense data { decision { reject false, extra, baseResp { statusMessage, statusCode } } }. What a LIMITED shop or a REJECTING decision
//                                          answers was not captured: `reason` and `decision.rejectShowMsg` are the names the page's code reads (grade C for those fields).
// WHAT THE CAPTURES SAY OF THESE REQUESTS (checked field by field with the capture tool, 2026-09-30): the page's request layer (`hj`) adds aavid and gfversion to the query of
// the requests it makes — get-aweme-list-v2, get-shop-limit-status, get-account-risk-defense, enable-nobid-aigc and ad-detail-plus were captured with both — but its two
// START-UP requests, user/info and get-whitelist, were captured with aavid ALONE, and are sent so here. Other differences from the captures, all deliberate: the 抖音号 list asks
// 10 rows a page where the page's own request asked for 1 (aweme-accounts.mjs documents it); no read carries the page's app headers (X-CSRFToken, qc-sid — the captured GETs had
// them, the platform answers reads without); the page SDK's signature parameters (a_bogus, fp, verifyFp) are added by the page transport. Five reads have NO capture at all
// (get-product-detail, isOrderNameExist, check-text, get-suggested-budget, get-suggested-estimate): their requests follow the page's code.
// The page's `hj` layer also signs every POST (create-signing.mjs); the POST reads here are signed the same way: a correct signature costs nothing and the page always sends one.

import { DyError, riskStop } from '../../errors.mjs';
import { objectField, readJson, rowsField, schemaMismatch, totalField } from '../../read.mjs';
import { SITES } from '../../sites.mjs';
import { awemeRow } from './aweme-accounts.mjs';
import { planDetail } from './campaign-detail.mjs';
import { accountGet, accountQuery } from './common.mjs';
import { ADVERTISER_ROLE_INTERNAL_ACCOUNT, SCHEDULE_TYPES } from './create-body.mjs';
import { buildSignedPost } from './create-signing.mjs';
import { buildRequest } from '../../request.mjs';
import { uniBody } from './uni-campaigns.mjs';

const site = SITES.qianchuan;

export const PATHS = Object.freeze({
    userInfo: '/ad/api/v1/account/user/info',
    whitelist: '/ad/api/v1/account/user/get-whitelist',
    shopLimitStatus: '/ad/api/v1/account/shop/get-shop-limit-status',
    riskDefense: '/ad/api/creation/v1/aweme/get-account-risk-defense',
    awemeList: '/ad/api/creation/v1/aweme/get-aweme-list-v2',
    productDetail: '/ad/api/creation/v1/product/get-product-detail',
    nameExists: '/ad/api/creation/agw/ad/name/isOrderNameExist',
    checkText: '/ad/api/creation/v1/material/check-text',
    planDetail: '/ad/api/creation/v1/ad/ad-detail-plus',
    suggestedBudget: '/ad/api/creation/v1/uni_prom/get-suggested-budget',
    suggestedEstimate: '/ad/api/creation/v1/uni_prom/get-suggested-estimate',
    nobidAigc: '/ad/api/creation/material/enable-nobid-aigc',
    create: '/ad/api/creation/v1/ad/create',
    listRequired: '/ad/api/pmc/v1/uni-promotion/ad/list-required',
});

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const kind = (v) => (v === undefined ? 'missing' : v === null ? 'null' : Array.isArray(v) ? 'a list' : typeof v === 'object' ? 'an object' : `a ${typeof v}`);
/** A flag the page reads with `window.whiteList.x`: absent is false, a boolean is itself, anything else is a changed answer. (Exported for create-reads-live.mjs, which reads one more flag of the same answer.) */
export function flagOf(obj, name, what) {
    const v = obj[name];
    if (v === undefined || v === null) return false;
    if (typeof v !== 'boolean') throw schemaMismatch(what, `"${name}" is ${kind(v)}, not a boolean`);
    return v;
}

/** The A/B parameter the AIGC default reads (module 60321): its `version` is 1 when the feature is on. */
export const AIGC_PARAMETER = 'qianchuan-product-roi2-aigc-default-open';

/**
 * GET user/info: the creation app's start-up request (the account alone in the query, no gfversion; see the header; the plan-table app sends aavid + gfversion for it, and the platform answers both forms
 * with the same abInfo text — captures of 2026-09-28: uni-prom-overall.json and create-uni-product.json hold both forms, and the abInfo.parameters of the readable answers are one text) — the `data` object.
 * The form asked here is a choice of this tool, not something the decision depends on. The creation reads it for the account's facts (readAccountFacts)
 * and the plan writes read it, when a 乘方 plan is involved and none of the six whitelist flags decides the table, for the A/B variable the page's redirect also tests (overall-table.mjs).
 * @returns {Promise<object>}
 */
export async function readUserInfo(t, account) {
    const what = '千川账号信息 user/info';
    return objectField(await readJson(t, site, accountGet(site, { aavid: account.aavid }, PATHS.userInfo), { what }), 'data', what);
}

/**
 * user/info + get-whitelist: what the page knows about the account before it builds a request. Both are the page's own START-UP requests, captured with the account in the
 * query and no gfversion (see the header), and are asked so.
 * `dualCommissionCreationDeliveryLogic` is a whitelist flag the page reads for its ROI-goal check (index~103.c9aeb40a.js @58800: on an account with it, the page holds the ROI goal below a
 * server-given cap, `roi2UpperBound` of POST roi2-goal/batch-get-suggestion, and refuses a higher one); this run does not read that suggestion, so it only says whether the cap applies.
 * `advertiserRole` and `isDouyinRetail` are the two fields of user/info's `accountInfo` the page's submit gate reads (module 69043: the shop-limit check is skipped for an internal account,
 * role 104, and does not disable the button for a `isDouyinRetail` account); each is null when the answer does not carry it, as the page reads an absent field.
 * `keep`, when given, receives the two answers' data objects as read (`keep.info`, `keep.white`) so that a caller that needs more of them (the product picker's account type
 * and flags, product-precheck.mjs) does not ask the platform for the same two answers again; nothing about the facts or the requests changes.
 * @returns {Promise<{ aigcFeature: boolean, hitProductNobidAllowList: boolean, uniMaterialUnlimited: boolean, defaultOpenMaterialType: boolean, inFrozenStarWhiteList: boolean,
 *            dualCommissionCreationDeliveryLogic: boolean, advertiserRole: number|null, isDouyinRetail: boolean|null }>}
 */
export async function readAccountFacts(t, account, keep = null) {
    const startUp = { aavid: account.aavid };
    const infoWhat = '千川账号信息 user/info';
    const info = await readUserInfo(t, account);
    if (keep !== null) keep.info = info;
    let advertiserRole = null;
    let isDouyinRetail = null;
    const accountInfo = info.accountInfo;
    if (accountInfo !== undefined && accountInfo !== null) {
        if (!isObject(accountInfo)) throw schemaMismatch(infoWhat, `"accountInfo" is ${kind(accountInfo)}, not an object`);
        const role = accountInfo.advertiserRole;
        if (role !== undefined && role !== null) {
            if (!Number.isSafeInteger(role)) throw schemaMismatch(infoWhat, `"accountInfo.advertiserRole" is ${kind(role)}, not an integer`);
            advertiserRole = role;
        }
        const retail = accountInfo.isDouyinRetail;
        if (retail !== undefined && retail !== null) {
            if (typeof retail !== 'boolean') throw schemaMismatch(infoWhat, `"accountInfo.isDouyinRetail" is ${kind(retail)}, not a boolean`);
            isDouyinRetail = retail;
        }
    }
    let aigcFeature = false;
    const ab = info.abInfo;
    if (ab !== undefined && ab !== null) {
        if (!isObject(ab)) throw schemaMismatch(infoWhat, `"abInfo" is ${kind(ab)}, not an object`);
        const text = ab.parameters;
        if (text !== undefined && text !== null) {
            if (typeof text !== 'string') throw schemaMismatch(infoWhat, `"abInfo.parameters" is ${kind(text)}, not a JSON text`);
            let parsed;
            try {
                parsed = JSON.parse(text);
            } catch {
                throw schemaMismatch(infoWhat, '"abInfo.parameters" is not valid JSON');
            }
            if (!isObject(parsed)) throw schemaMismatch(infoWhat, '"abInfo.parameters" is not a JSON object');
            const p = Object.hasOwn(parsed, AIGC_PARAMETER) ? parsed[AIGC_PARAMETER] : undefined;
            aigcFeature = isObject(p) && p.version === 1;
        }
    }
    const listWhat = '千川功能白名单 get-whitelist';
    const white = objectField(await readJson(t, site, accountGet(site, startUp, PATHS.whitelist), { what: listWhat }), 'data', listWhat);
    if (keep !== null) keep.white = white;
    return {
        aigcFeature, advertiserRole, isDouyinRetail,
        hitProductNobidAllowList: flagOf(white, 'hitProductNobidAllowList', listWhat),
        uniMaterialUnlimited: flagOf(white, 'uni_material_unlimited', listWhat),
        // the 推直播间 page reads these two (index~97 @… MaterialTypeCreateForUniPromLive, index~106 the star-material block of its layout)
        defaultOpenMaterialType: flagOf(white, 'default_open_material_type', listWhat),
        inFrozenStarWhiteList: flagOf(white, 'inFrozenStarWhiteList', listWhat),
        dualCommissionCreationDeliveryLogic: flagOf(white, 'dualCommissionCreationDeliveryLogic', listWhat),
    };
}

// ---------------------------------------------------------------------------------------------------------------------
// The two reads behind the page's disabled 发布计划 button (module 69043, index~105.85ebdcd0.js @49115, used by the 推商品 page and by the 推直播间 page)

/**
 * GET get-shop-limit-status (module 70758 `xA`, no parameters): the platform's limit on creating 推商品 plans for the shop. The page reads `shopLimitStatus` (ShopLimitStatus, index~69 @85479:
 * Unknown 0, Normal 1, ShopForbid 2, ShopReachUpperLimitToday 3, ShopCategoryForbid 4) and `reason` (text); its answer was captured for a Normal shop. `shopLimitStatus` is the anchor of
 * the shape and must be an integer (a missing or changed one would let the gate pass unseen: SCHEMA_MISMATCH); `reason` is text or absent. The `score` the answer also carries is a
 * business figure the page's gate does not read: it is not returned.
 * @returns {Promise<{ shopLimitStatus: number, reason: string|null }>}
 */
export async function readShopLimitStatus(t, account) {
    const what = '店铺体验分限制 get-shop-limit-status';
    const data = objectField(await readJson(t, site, accountGet(site, account, PATHS.shopLimitStatus), { what }), 'data', what);
    const status = data.shopLimitStatus;
    if (!Number.isSafeInteger(status)) throw schemaMismatch(what, `"shopLimitStatus" is ${kind(status)}, not an integer`);
    const reason = data.reason;
    if (reason !== undefined && reason !== null && typeof reason !== 'string') throw schemaMismatch(what, `"reason" is ${kind(reason)}, not text`);
    return { shopLimitStatus: status, reason: typeof reason === 'string' && reason !== '' ? reason : null };
}

/**
 * GET get-account-risk-defense with { event: "order_create", advInfo: "" } (module 70758 `xs`; the query of the captured request): the platform's risk decision for creating an order. The
 * page reads `decision.reject` (default false) and `decision.rejectShowMsg`, and disables the button only when BOTH are truthy. `decision.reject` is the anchor of the shape and must be a
 * boolean (captured: false); `rejectShowMsg` — named by the page's code, never captured — is text or absent.
 * @returns {Promise<{ reject: boolean, message: string|null }>}
 */
export async function readRiskDecision(t, account) {
    const what = '下单风控判定 get-account-risk-defense (order_create)';
    const data = objectField(await readJson(t, site, accountGet(site, account, PATHS.riskDefense, { event: 'order_create', advInfo: '' }), { what }), 'data', what);
    const decision = objectField(data, 'decision', what);
    if (typeof decision.reject !== 'boolean') throw schemaMismatch(what, `"reject" is ${kind(decision.reject)}, not a boolean`);
    const message = decision.rejectShowMsg;
    if (message !== undefined && message !== null && typeof message !== 'string') throw schemaMismatch(what, `"rejectShowMsg" is ${kind(message)}, not text`);
    return { reject: decision.reject, message: typeof message === 'string' && message !== '' ? message : null };
}

/**
 * What the page asks before it lets 发布计划 be pressed, in the page's order: the shop-limit status FIRST and only on the 推商品 page (`marGoal === VideoPromGoods`) and for an account whose
 * role is not InternalAccount (104; an absent role is not internal), then the order_create risk decision on both pages. A read that is not asked is `{ asked: false, why }`.
 * A refusal, a login or a wall in either read stops the run (nothing has been sent); so does an answer of another shape.
 * @param {'product'|'live'} page
 * @param {{ advertiserRole: number|null }} facts  readAccountFacts' answer
 * @returns {Promise<{ shopLimit: { asked: boolean, why?: string, shopLimitStatus?: number, reason?: string|null }, risk: { reject: boolean, message: string|null } }>}
 */
export async function readSubmitGates(t, account, { page, facts }) {
    if (page !== 'product' && page !== 'live') throw new TypeError('readSubmitGates: page must be product or live');
    let shopLimit;
    if (page !== 'product') shopLimit = { asked: false, why: 'the page checks the shop limit on the 推商品 page only' };
    else if (facts.advertiserRole === ADVERTISER_ROLE_INTERNAL_ACCOUNT) shopLimit = { asked: false, why: 'the page does not check the shop limit for an internal account (advertiserRole 104)' };
    else shopLimit = { asked: true, ...await readShopLimitStatus(t, account) };
    const risk = await readRiskDecision(t, account);
    // A platform risk rejection is a stop even when its display text is missing. Never continue to create or retry it.
    if (risk.reject) throw riskStop(risk.message || 'the platform rejected order_create (no display message)');
    return { shopLimit, risk };
}

/** The create page disables publishing for ShopForbid (2), except for a Douyin Retail account; other states are reported as sent. */
export function submitGateRefusal(gates, facts) {
    return gates.shopLimit.asked && gates.shopLimit.shopLimitStatus === 2 && facts.isDouyinRetail !== true
        ? gates.shopLimit.reason || '店铺体验分低于60分，无法发布/编辑计划'
        : null;
}

/**
 * The chosen 抖音号 among the account's bound accounts for 推商品 (marGoal 1; `goal: 'live'`: 推直播间, marGoal 2), read the way the picker lists them (10 rows a page, at most
 * `maxPages` pages). The list is checked as a list (rows with a userId, a paging total); only the CHOSEN row is checked in full (awemeRow): another
 * account's odd row is not this run's business. Returns { row (the platform's row as sent, checked), complete (the listing was read to its end) };
 * row is null when the account is not among them.
 */
export async function readAwemeRow(t, account, userId, { maxPages = 20, pageSize = 10, goal = 'product' } = {}) {
    if (goal !== 'product' && goal !== 'live') throw new TypeError(`readAwemeRow: goal must be product or live (got ${String(goal).slice(0, 40)})`);
    const marGoal = goal === 'live' ? '2' : '1';
    let seen = 0;
    for (let page = 1; page <= maxPages; page += 1) {
        const what = `抖音号列表 ${goal === 'live' ? '推直播间' : '推商品'} page ${page}`;
        const request = buildRequest({
            site, path: PATHS.awemeList,
            query: { page: String(page), pageSize: String(pageSize), marGoal, entry: '1', action: '1', needCanApply: '0', ...accountQuery(account) },
        });
        const data = objectField(await readJson(t, site, request, { what }), 'data', what);
        const list = rowsField(data, 'bindAwemeUserInfos', what, { id: 'userId' });
        const total = totalField(objectField(data, 'pagination', what), 'totalNum', what);
        const row = list.find((r) => String(r.userId) === userId);
        if (row) {
            awemeRow(row, goal, `${what} chosen row`);
            // The page builds every id of the request from awemeUserInfo.id (module 64646 `TS`); the wave-1 contract reads userId. They were equal in every capture;
            // a row where they are not is a shape this tool has not seen, and it does not choose between them.
            const same = row.awemeUserInfo?.id;
            if (typeof same !== 'string' || same !== String(row.userId)) throw schemaMismatch(`${what} chosen row`, '"awemeUserInfo.id" is not the row\'s userId (the page sends awemeUserInfo.id; they were equal in every capture)');
            return { row, complete: false };
        }
        seen += list.length;
        if (seen > total) throw schemaMismatch(what, `the page holds ${list.length} row(s) and ${seen} have been read, more than the answer's own total (${total})`);
        if (list.length === 0 || list.length < pageSize || seen >= total) return { row: null, complete: true };
    }
    return { row: null, complete: false };
}

/** The request of the product-detail read (the page's own body; see the header). The ids are strings. */
export function productDetailRequest(account, productIds, userId) {
    return buildSignedPost(account, PATHS.productDetail, {
        productIds, userId, aavid: account.aavid, scene: '', bizScene: 'create_update', sceneSource: 1, campaignTypeView: 1, campaignScene: 0, isAdlab: false,
        adlabMode: 1, getInfoByQueryScene: true, needProductActivity: true, needProductAggActivity: true, needCosRatio: true, needRelatedStarTask: false,
    });
}

/**
 * The picker's rows for the chosen products, from get-product-detail. Per product the page reads data.productInfos[id] (the product; its
 * `ecpProductTagList` goes into the request), data.productChannelInfos[id].channel (sent as productChannels[id] when set) and data.desc[id]
 * (any own keys mean the product cannot be delivered: the page's own `l` check, module 15598). The 2026-09-30 real read returned
 * desc[id]: []; an empty array is allowed by the same Object.keys check. Non-empty arrays remain blocked, just like maps.
 * A product the answer has no entry for is
 * `found: false`. Returns one row per requested id, in the order asked.
 * @returns {Promise<{ id: string, found: boolean, channel: number|object|null, tags: any[]|undefined, deliverable: boolean, reasons: string[] }[]>}
 *
 * `objectChannel`: the plan EDIT form keeps `productChannelInfos[id].channel` as `channelInfo.channel` and sends it as it is (an object on the page: the product card prints
 * `channel.channelId`; index~94 @41592, index~5), so plan-edit-products passes `{ objectChannel: true }` and an object is passed through next to an integer; by default
 * (the create command's reading) only an integer is accepted.
 */
export async function readProducts(t, account, productIds, userId, { objectChannel = false } = {}) {
    const what = '商品详情 get-product-detail';
    const data = objectField(await readJson(t, site, productDetailRequest(account, productIds, userId), { what }), 'data', what);
    const infos = objectField(data, 'productInfos', what);
    const channels = data.productChannelInfos === undefined || data.productChannelInfos === null ? {} : objectField(data, 'productChannelInfos', what);
    const desc = data.desc === undefined || data.desc === null ? {} : objectField(data, 'desc', what);
    return productIds.map((id) => {
        const info = Object.hasOwn(infos, id) ? infos[id] : undefined;
        if (info === undefined || info === null) return { id, found: false, channel: null, tags: undefined, deliverable: false, reasons: [] };
        if (!isObject(info)) throw schemaMismatch(what, `productInfos[${id}] is ${kind(info)}, not an object`);
        if (info.id !== undefined && String(info.id) !== id) throw schemaMismatch(what, `productInfos[${id}] describes another product`);
        const channelInfo = Object.hasOwn(channels, id) ? channels[id] : undefined;
        if (channelInfo !== undefined && channelInfo !== null && !isObject(channelInfo)) throw schemaMismatch(what, `productChannelInfos[${id}] is ${kind(channelInfo)}, not an object`);
        const channel = channelInfo?.channel;
        if (channel !== undefined && channel !== null && !Number.isSafeInteger(channel) && !(objectChannel && isObject(channel))) {
            throw schemaMismatch(what, `productChannelInfos[${id}].channel is ${kind(channel)}, not an integer${objectChannel ? ' or an object' : ''}`);
        }
        const tags = info.ecpProductTagList;
        if (tags !== undefined && tags !== null && !Array.isArray(tags)) throw schemaMismatch(what, `productInfos[${id}].ecpProductTagList is ${kind(tags)}, not a list`);
        const map = Object.hasOwn(desc, id) ? desc[id] : undefined;
        if (map !== undefined && map !== null && !isObject(map) && !Array.isArray(map)) throw schemaMismatch(what, `desc[${id}] is ${kind(map)}, not an object or list`);
        const reasons = map ? Object.keys(map) : [];
        return { id, found: true, channel: channel ?? null, tags: tags ?? undefined, deliverable: reasons.length === 0, reasons };
    });
}

/** The page's name check against existing plans (POST isOrderNameExist { name } → data.isExisted). A refusal or another shape is thrown. */
export async function readNameExists(t, account, name) {
    const what = '计划名称查重 isOrderNameExist';
    const data = objectField(await readJson(t, site, buildSignedPost(account, PATHS.nameExists, { name }), { what }), 'data', what);
    if (typeof data.isExisted !== 'boolean') throw schemaMismatch(what, `"isExisted" is ${kind(data.isExisted)}, not a boolean`);
    return data.isExisted;
}

/** The page's word check (GET check-text?text= → data.dangerWords, a list; absent means none). Returns the platform's list of words it objects to. */
export async function readDangerWords(t, account, name) {
    const what = '计划名称敏感词 check-text';
    const data = objectField(await readJson(t, site, accountGet(site, account, PATHS.checkText, { text: name }), { what }), 'data', what);
    if (data.dangerWords === undefined || data.dangerWords === null) return [];
    const words = rowsField(data, 'dangerWords', what);
    if (words.some((w) => typeof w !== 'string')) throw schemaMismatch(what, '"dangerWords" holds something that is not text');
    return words;
}

// ---------------------------------------------------------------------------------------------------------------------
// The created plan, read back

/**
 * Text of a value the platform sends as a number or as text of digits (a budget, a Unix time); null for nothing. Anything that is not a value of that kind — an object, a list, a
 * boolean, a number JSON has rounded (above 2^53) or cannot hold (not finite) — is a changed answer: it would otherwise be compared as "[object Object]" or as a rounded number.
 */
function digitsText(v, what, name) {
    if (v === undefined || v === null || v === '') return null;
    if (typeof v === 'string') return v;
    if (typeof v === 'number') {
        if (Number.isFinite(v) && !(Number.isInteger(v) && !Number.isSafeInteger(v))) return String(v);
        throw schemaMismatch(what, `"${name}" is a number that cannot be read exactly (${Number.isFinite(v) ? 'above 2^53, its digits are lost' : 'not finite'})`);
    }
    throw schemaMismatch(what, `"${name}" is ${kind(v)}, not a number or text of digits`);
}

/** An id the platform names as text, or as a number JSON carries exactly; a number above 2^53 has lost digits and is a changed answer, not an id. */
function idText(v, what, where) {
    if (typeof v === 'string' && v !== '') return v;
    if (typeof v === 'number' && Number.isSafeInteger(v)) return String(v);
    throw schemaMismatch(what, `${where} is ${typeof v === 'number' ? 'a number that cannot be read exactly (above 2^53, its digits are lost)' : kind(v)}, not an id`);
}

/**
 * What the platform holds for plan `id`, from ad-detail-plus (the shape `qianchuan campaign-detail` checks): the fields a create sets. Checked by
 * planDetail first (the plan asked for, a detail at all, goodsInfos a list of rows with an id when present); fields the create sets and a detail should carry are read as they
 * are and a wrong type is a changed answer (boundUser and the ids in it and in goodsInfos included; a budget or a time that is an object, or an id that lost digits). A field
 * the detail does not carry is null — the lists too: a detail without goodsInfos or boundUser has read NOTHING about the products or the 抖音号 (null), which is not the same as
 * a plan with none ([]), and is never "equal to anything".
 * @returns {{ id: string, name: string|null, budget: string|null, budgetMode: number|null, smartBidType: number|null, ecpRoi2Goal: number|null,
 *            deepExternalAction: number|null, scheduleType: number|null, startTime: string|null, endTime: string|null, qcpxMode: number|null,
 *            marGoal: number|null, productIds: string[]|null, awemeUserIds: string[]|null, enableAigcCreative: boolean|null, enableStarCreative: boolean|null,
 *            autoManage: object|null }}
 */
export function planFacts(json, id, what) {
    planDetail(json, id, what); // the plan asked for, and a real detail
    const data = json.data;
    const info = data.adDetailInfo;
    const num = (name) => {
        const v = info[name];
        if (v === undefined || v === null) return null;
        if (typeof v === 'number' && Number.isFinite(v)) return v;
        if (typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v)) return Number(v);
        throw schemaMismatch(what, `"${name}" is ${kind(v)}${typeof v === 'string' ? ' (not a number)' : ''}, not a number`);
    };
    const optionalNum = (name) => {
        const v = info[name];
        if (typeof v === 'number' && Number.isFinite(v)) return v;
        if (typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v)) return Number(v);
        return null; // a new, optional projection: legacy reads do not gain a new schema rejection
    };
    // planDetail has already refused a goodsInfos that is not a list of rows with an id
    const productIds = data.goodsInfos === undefined || data.goodsInfos === null ? null : data.goodsInfos.map((g, i) => idText(g.id, what, `goodsInfos[${i}].id`));
    let awemeUserIds = null;
    if (data.boundUser !== undefined && data.boundUser !== null) {
        if (!Array.isArray(data.boundUser)) throw schemaMismatch(what, `"boundUser" is ${kind(data.boundUser)}, not a list`);
        awemeUserIds = data.boundUser.map((b, i) => {
            if (!isObject(b)) throw schemaMismatch(what, `boundUser[${i}] is ${kind(b)}, not an object`);
            // `userId` first (what the 推商品 rows read back with); `id` is what the page itself and every other reader of this list read (`get(e, 'boundUser[0].id')`, plan-state.mjs awemeIdOf)
            return idText(b.userId ?? b.id ?? b.awemeUserInfo?.id, what, `boundUser[${i}].userId`);
        });
    }
    const auto = isObject(info.autoManageCmd) ? info.autoManageCmd : null;
    return {
        id,
        name: typeof info.name === 'string' ? info.name : null,
        budget: digitsText(info.budget, what, 'budget'),
        budgetMode: num('budgetMode'),
        smartBidType: num('smartBidType'),
        smartBidTypeName: typeof info.smartBidTypeName === 'string' ? info.smartBidTypeName : null,
        dailyDeliverySeconds: optionalNum('dailyDeliverySeconds'),
        ecpRoi2Goal: num('ecpRoi2Goal'),
        deepExternalAction: num('deepExternalAction'),
        scheduleType: num('scheduleType'),
        startTime: digitsText(info.startTime, what, 'startTime'),
        endTime: digitsText(info.endTime, what, 'endTime'),
        qcpxMode: num('qcpxMode'),
        marGoal: num('marGoal'),
        productIds: productIds === null ? null : [...productIds].sort(),
        awemeUserIds,
        enableAigcCreative: typeof auto?.enableAigcCreative === 'boolean' ? auto.enableAigcCreative : null,
        enableStarCreative: typeof auto?.enableStarCreative === 'boolean' ? auto.enableStarCreative : null,
        autoManage: auto,
    };
}

/** Ask the platform for the plan and read its facts. One GET. */
export async function readCreatedPlan(t, account, id) {
    const what = `新建计划 ${id} 的详情`;
    const json = await readJson(t, site, accountGet(site, account, PATHS.planDetail, { adid: id }), { what });
    return planFacts(json, id, what);
}

/**
 * Find a plan by its exact name among the 商品自选 plans of one bid type, newest first (the page's own list request, `uniBody`, sorted by create time),
 * reading at most `maxPages` pages of 20. Used only when a create's answer did not say which plan it made. Returns the ids (text) of the plans with that name.
 * The id of a row that carries the name is checked like every other id of this path (idText): text, or a number JSON holds exactly; a number above 2^53 has lost digits and would name a
 * neighbouring plan, so it is SCHEMA_MISMATCH (another row's odd id is not this run's business).
 */
export async function findPlansByName(t, account, name, bid, { day, maxPages = 5, pageSize = 20 } = {}) {
    const found = [];
    for (let page = 1; page <= maxPages; page += 1) {
        const what = `商品自选 ${bid} 计划列表 page ${page}`;
        const request = buildRequest({
            site, path: PATHS.listRequired, method: 'POST', query: accountQuery(account),
            body: uniBody({ aavid: account.aavid, view: 'product', bid, start: day, end: day, page, pageSize }),
        });
        const data = objectField(await readJson(t, site, request, { what }), 'data', what);
        const ads = rowsField(data, 'adInfos', what, { id: 'id' });
        for (const ad of ads) if (ad.name === name) found.push(idText(ad.id, what, 'the "id" of the row that carries the name'));
        if (ads.length < pageSize) break;
    }
    return found;
}

/**
 * What the read-back of a run cannot be sure of, as a sentence for the evidence text (empty when nothing applies). Every captured ad-detail-plus is the same 放量 plan on a long-running
 * schedule (scheduleType 1) and carries no ROI goal, so how the platform holds an ROI goal (`ecpRoi2Goal`, a 控成本 plan) and a start / end time (`startTime` / `endTime`, a STARTEND schedule)
 * has never been seen: the read-back compares them strictly, and a difference there is to be looked at by hand before the plan is judged wrong.
 * @param {{ roiGoal: boolean, schedule: { scheduleType: number }|null }} what  roiGoal: the run asks for an ROI goal (控成本)
 */
export function unseenReadBackNote({ roiGoal, schedule }) {
    const fields = [...(roiGoal ? ['ecpRoi2Goal (the ROI goal of a 控成本 plan)'] : []), ...(schedule?.scheduleType === SCHEDULE_TYPES.startEnd ? ['startTime / endTime (a start and end schedule)'] : [])];
    if (fields.length === 0) return '';
    return `the read-back of ${fields.join(' and ')} has never been seen on a real plan detail (every captured ad-detail-plus is one 放量 plan on a long-running schedule, without an ROI goal), `
        + 'and it is compared strictly here: a difference on those fields is to be checked by hand before the plan is judged wrong';
}

/** Whether an error from a read is the platform speaking (a refusal or a changed answer) rather than the run being stopped (a wall, a login). */
export const isPlatformWord = (err) => err instanceof DyError && (err.code === 'PLATFORM_ERROR' || err.code === 'SCHEMA_MISMATCH');

// ---------------------------------------------------------------------------------------------------------------------
// The reads a 放量 (NO_BID) plan needs on top of the ones above. Requests are the page's own (B); the answers of the last two are grade C (the page's code only).

/** Query parameters without the ones the page's request layer would leave out (axios drops undefined and null; an empty string stays). */
const definedOnly = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null));

/** GET enable-nobid-aigc → true when the platform lets a 放量 plan switch AIGC on. The page reads `status_code === 0 && data`; here data must be a boolean. */
export async function readNobidAigc(t, account) {
    const what = '放量AIGC开关 enable-nobid-aigc';
    const json = await readJson(t, site, accountGet(site, account, PATHS.nobidAigc), { what });
    if (typeof json.data !== 'boolean') throw schemaMismatch(what, `"data" is ${kind(json.data)}, not a boolean`);
    return json.data;
}

/** A yuan amount the page coerces with Number(): a finite number of at least 0 or the text of a plain decimal; null for nothing; anything else is a changed answer. */
const yuanNumber = (v, what, name) => {
    if (v === undefined || v === null) return null;
    if (typeof v === 'number') {
        if (Number.isFinite(v) && v >= 0) return v;
        throw schemaMismatch(what, `"${name}" is a number that is ${Number.isFinite(v) ? 'negative' : 'not finite'}`);
    }
    if (typeof v === 'string' && /^\d+(\.\d+)?$/.test(v)) return Number(v);
    throw schemaMismatch(what, `"${name}" is ${kind(v)}${typeof v === 'string' ? ' (not a plain decimal)' : ''}, not a number`);
};

/**
 * GET get-suggested-budget for a 放量 plan (the page's request, index~55446 function P: awemeId, smartBidType, marGoal 1, externalAction 96 (Shopping), productIds, the
 * deep conversion, supportMall; no adId on a create). The page keeps budgetMin / budgetMax (a zero or missing one falls back to its default) for its range check and shows the
 * suggested budget. Returns { budget, budgetMin, budgetMax, budgetDanger } as numbers (yuan) or null.
 */
export async function readSuggestedBudget(t, account, { awemeId, productIds, supportMall, deepExternalAction }) {
    const what = '放量建议预算 get-suggested-budget';
    const request = accountGet(site, account, PATHS.suggestedBudget, definedOnly({
        awemeId, smartBidType: 7, marGoal: 1, externalAction: 96, productIds: productIds.join(','), deepExternalAction, supportMall: supportMall ? '1' : '0',
    }));
    const data = objectField(await readJson(t, site, request, { what }), 'data', what);
    return {
        budget: yuanNumber(data.budget, what, 'budget'), budgetMin: yuanNumber(data.budgetMin, what, 'budgetMin'),
        budgetMax: yuanNumber(data.budgetMax, what, 'budgetMax'), budgetDanger: yuanNumber(data.budgetDanger, what, 'budgetDanger'),
    };
}

/** The scalar the estimate's fields may carry (the page passes them through untouched). */
const scalar = (v) => typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean';

/**
 * GET get-suggested-estimate for a 放量 plan (index~102 @35478: awemeId, marGoal 1, smartBidType 7, budget, productIds, supportMall, the deep conversion, lastProductIds "" on a
 * create). Its `data` is the 权益预估 the page shows AND sends in the create body (deliveryExtra.roi2IsShowEstimate / roi2MinEstimateConvert / roi2EstimateConvert /
 * estimateRoi2Goal / minEstimateRoi2Goal). Read strictly because it feeds the request: `data` an object, isShowEstimate a boolean (the anchor of the shape), the four
 * other fields absent, null or a string / number / boolean. Returned as the page's five values, as they came (an absent one stays undefined and drops out of the JSON).
 */
export async function readSuggestedEstimate(t, account, { awemeId, budgetYuan, productIds, supportMall, deepExternalAction }) {
    const what = '放量权益预估 get-suggested-estimate';
    const request = accountGet(site, account, PATHS.suggestedEstimate, definedOnly({
        awemeId, marGoal: 1, smartBidType: 7, budget: budgetYuan, productIds: productIds.join(','), supportMall: supportMall ? '1' : '0', deepExternalAction, lastProductIds: '',
    }));
    const data = objectField(await readJson(t, site, request, { what }), 'data', what);
    if (typeof data.isShowEstimate !== 'boolean') throw schemaMismatch(what, `"isShowEstimate" is ${kind(data.isShowEstimate)}, not a boolean`);
    for (const name of ['minEstimateConvert', 'estimateConvert', 'estimateRoi', 'minEstimateRoi']) {
        const v = data[name];
        if (v !== undefined && v !== null && !scalar(v)) throw schemaMismatch(what, `"${name}" is ${kind(v)}, not a string, number or boolean`);
    }
    // as the page keeps them: an absent field stays absent (it drops out of the JSON), a null one stays null (lodash merge copies null)
    return { isShowEstimate: data.isShowEstimate, minEstimateConvert: data.minEstimateConvert, estimateConvert: data.estimateConvert, estimateRoi: data.estimateRoi, minEstimateRoi: data.minEstimateRoi };
}
