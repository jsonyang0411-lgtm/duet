// The read the MULTI-抖音号 商品乘方 EDIT form starts from — POST /ad/api/creation/v1/ad/adDetailSectional, as that page sends it — the facts the edit flow works with, and how a plan is
// recognised as a 乘方 plan BEFORE that read. Not a command: it exports no `run` (the read command is plan-edit-detail.mjs; the whole-form write commands read through it).
// BUILT OFFLINE from the saved page code, NOT RUN FOR REAL: no request of this file has ever been sent by this tool to a platform except the three read-only reads of 2026-10-10 (a live
// read of the detail request on three of the account's 乘方 plans, keys and kinds only: the shape the fake platform of the tests copies).
//
// WHICH PAGE (bundle store qianchuan, app `qc/uni-creation`, `…/qc/uni-creation/static/js/`, read 2026-10-10 by two independent readers whose runnable sketches give byte-identical bodies on a
// real plan's saved detail; citations are "chunk @offset (module)"): the edit page of a 乘方 plan on an account in the multi-抖音号 whitelist is /uni-creation/overall-product-multi?adId=<id>
// &type=edit&aavid=<id>, component OverallProductMulti (module 41708, index~19 @50932), form module 16482 (index~106 @58139-77063). Its form's initialFn in edit mode is `initialSectionalFnLoad`
// (module 43531 export `t`, index~95 @49150-50100) — NOT the `initialFnLoad` (GET adDetail) the 全域 edit form uses (edit-form-detail.mjs); every field initializer of the multi page names the sectional
// one, so the request is made ONCE and its whole `data` (adDetailInfo, goodsInfos, boundUser, roomInfos, userInfoMap, orderKeywordInfo) is what the initializers read.
//
// THE REQUEST: POST /ad/api/creation/v1/ad/adDetailSectional?aavid&gfversion, body (JSON.stringify of the object; the undefined member is dropped)
//   { aavid, deliveryScene: 2 (Deliverying: isCreate ? BeforeDelivery 1 : Deliverying 2, enum i4 index~95 @58094), adId, need4Sectional: false, getAdModules: [255] (AdDetailModule.All, index~95 @62422),
//     checkUniPromAuthDowngrade: undefined (it is "1" only on /uni-creation/product and /uni-creation/overall-product, not on -multi), needRelatedStarTask: "1" (pathname is the multi page and edit),
//     needCanDeliveryVerticalImage: "1" }
// signed as the page's request layer signs every POST (qc-date / qc-key / qc-auth over the JSON text, create-signing.mjs buildSignedPost; the layer puts aavid and gfversion in the QUERY).
// Grade B (the page's code), and the answer's shape A (the live read of 2026-10-10: `status_code` 0, data keys adDetailInfo / goodsInfos / roomInfos / boundUser / orderKeywordInfo / userInfoMap).
//
// HOW A 乘方 PLAN IS RECOGNISED, with the fewest requests and no guess: the first read of every whole-form command is the 全域 GET adDetail (edit-form-detail.mjs), unchanged byte for byte, and its answer
// carries the scene (adDetailInfo.autoManageCmd.adlabScene, and adlabScene — the same two places formFacts reads, in the same order, the first non-zero deciding; the plan table's own kind test reads
// these two among its four, common.mjs sceneOf). Only an answer that says 1 sends the sectional read as the second request. An answer whose scene cannot be read (a place that is not a whole
// number) or is another number than 0 and 1 takes no 乘方 branch: it goes to formFacts, which judges it as ever. A 全域 plan therefore costs the one GET it always cost.
//
// THE ANSWER'S FACTS (overallFacts): the same names formFacts gives a 全域 plan (so the projection, the read-back and the validators of edit-form-body.mjs work on both) and, for the multi form, the
// pairs: ONE creative entry per (product, 抖音号) — `awemeUid`, `awemeSource` (Normal 0, System 1: an auto-pulled one), `channelInfo`, no `isUserEdit` — the multi marker (isMultiAwemeUid), the 商城-only
// marker (autoManageCmd.noAwemeUid), the auto-pull flag (autoAwemeMaterial) and list (blockAwemeUidList), the brother plan the page names in its 编辑计划 modal (roi2BrotherAdInfo.adId, index~101
// @68814-69238) and the goods rows' hasRelatedStarTask. What is REQUIRED (a missing key or another type is SCHEMA_MISMATCH, never a default) is what the live shape carried AND the body or
// the read-back needs; everything else is passed through to the read-back's comparison unread.

import { beijingTime, objectField, readJson } from '../../read.mjs';
import { SITES } from '../../sites.mjs';
import { safeText } from '../../write-plan.mjs';
import { operationsOf } from './campaign-detail.mjs';
import { accountGet, mismatch } from './common.mjs';
import { buildSignedPost } from './create-signing.mjs';
import { ADDETAIL_PATH, READERS, adDetailQuery, formFacts, onOff } from './edit-form-detail.mjs';

export const SECTIONAL_PATH = '/ad/api/creation/v1/ad/adDetailSectional';
/** DeliveryScene Deliverying (edit), AdDetailModule All. */
const DELIVERY_SCENE_EDIT = 2;
const AD_DETAIL_MODULE_ALL = 255;

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** The body of the sectional read for plan `id`, in the page's key order (JSON.stringify drops the one undefined member, so it is left out here). */
export function sectionalBody(account, id) {
    if (typeof id !== 'string' || id === '') throw new TypeError('sectionalBody: the plan id is text');
    if (typeof account?.aavid !== 'string' || account.aavid === '') throw new TypeError('sectionalBody: the account has an aavid');
    return {
        aavid: account.aavid, deliveryScene: DELIVERY_SCENE_EDIT, adId: id, need4Sectional: false, getAdModules: [AD_DETAIL_MODULE_ALL],
        needRelatedStarTask: '1', needCanDeliveryVerticalImage: '1',
    };
}

/** The signed POST of the sectional read. */
export function sectionalRequest(account, id, { now, key } = {}) {
    return buildSignedPost(account, SECTIONAL_PATH, sectionalBody(account, id), { now, key });
}

/**
 * The scene the FIRST read (the 全域 GET adDetail) names, as formFacts reads it: the first non-zero of adDetailInfo.autoManageCmd.adlabScene and adDetailInfo.adlabScene, 0 when neither is set.
 * 'overall' (1), 'uni' (0 or none), null for what places the plan nowhere — a place that holds something other than a whole number, a number that is neither 0 nor 1, an answer that is not
 * the shape. Only 'overall' takes the 乘方 branch; null goes to formFacts, which judges it as it always did.
 */
export function sceneOfFirstRead(json) {
    const info = json?.data?.adDetailInfo;
    if (!isObject(info)) return null;
    const auto = info.autoManageCmd;
    if (!isObject(auto)) return null;
    let decisive = 0;
    for (const value of [auto.adlabScene, info.adlabScene]) {
        if (value === undefined || value === null) continue;
        if (typeof value !== 'number' || !Number.isSafeInteger(value)) return null;
        if (value !== 0) { decisive = value; break; }
    }
    if (decisive === 0) return 'uni';
    return decisive === 1 ? 'overall' : null;
}

/**
 * Why a detail whose scene is PRESENT but is neither 0 (a 全域 plan) nor 1 (a 乘方 plan) is not edited by the whole-form commands, or null. The scene is read from the same two places in the same order
 * as sceneOfFirstRead (the first non-zero decides); only a whole number counts — a place that holds anything else, or no place at all, is not a scene and goes to formFacts as it always did (a detail
 * with NO scene key keeps today's behaviour exactly: nothing is known about real plans without the key). The reason names the key and the number: the plan sits in a table this tool has no form for
 * (plan-edit-schedule and plan-edit-aigc refuse such a plan through plan-state.mjs unplacedReason).
 */
export function unplacedSceneReason(json) {
    const auto = json?.data?.adDetailInfo?.autoManageCmd;
    const info = json?.data?.adDetailInfo;
    if (!isObject(info) || !isObject(auto)) return null;
    for (const [key, value] of [['autoManageCmd.adlabScene', auto.adlabScene], ['adDetailInfo.adlabScene', info.adlabScene]]) {
        if (value === undefined || value === null) continue;
        if (typeof value !== 'number' || !Number.isSafeInteger(value)) return null;
        if (value === 0) continue;
        if (value === 1) return null;
        return `the plan's detail places it in neither the 全域 table (adlabScene 0) nor the 乘方 table (adlabScene 1): ${key} is ${value}; the form this command builds is the 全域 one (or the 乘方 one), and nothing is known of the edit form of a plan in another table — nothing is sent`;
    }
    return null;
}

/**
 * The facts of a 乘方 plan from the sectional answer (checked against the live shape, see the header). Throws SCHEMA_MISMATCH for an answer of another shape, or one that is not the plan asked for.
 * @returns {object} formFacts' names (id, orderId, name, marGoal, smartBidType, adlabScene, isUniPromShop, uniPromShopId, deepExternalAction, budget, ecpRoi2Goal, scheduleType, startTime, endTime,
 *   qcpxMode, enableAigcCreative, enableStarCreative, overallRoiCostItems, creatives, goods, boundUserIds, planCreativeUserId, adOptType, adDeliveryType, adDeliveryName, modifyTime, operations,
 *   editable) and kind 'overall', isMultiAwemeUid, noAwemeUid, autoAwemeMaterial, blockAwemeUidList (a list of ids|null), brotherAdId (text|null), smartShippingInsuranceMode,
 *   smartInstallmentMode (a whole number|null), boundUserNames ({ [uid]: the bound 抖音号's name }), pairs ([{ productId, awemeUid }] in the entries' order); creatives are { productId, awemeUid, awemeSource, hideInAweme, iesCoreUserId, creativeSource,
 *   creativeType, [channelInfo], videoMaterial, imageMaterial, titleMaterial }, goods { id, name, tags, hasRelatedStarTask }
 */
export function overallFacts(json, id, what) {
    const {
        idOf, digitsOf, timeOf, laxTimeOf, shopIdOf, intOf, boolOf, textOf, listOf, objOf, optional, materialList, proceduralOther, kind,
    } = READERS;
    const data = objectField(json, 'data', what);
    const info = data.adDetailInfo;
    if (!isObject(info) || Object.keys(info).length === 0) {
        throw mismatch(what, `the answer carries no plan detail (adDetailInfo is ${kind(info)}${isObject(info) ? ', empty' : ''}); the platform said status_code ${json.status_code ?? '(none)'}${typeof json.message === 'string' && json.message ? ` — ${json.message}` : ''}`);
    }
    const planId = idOf(info.id, what, 'adDetailInfo.id');
    if (planId !== id) throw mismatch(what, `adDetailInfo.id is ${planId}, not the plan asked for (${id})`);
    const at = (k) => `adDetailInfo.${k}`;
    const auto = objOf(info.autoManageCmd, what, at('autoManageCmd'));
    const operation = objOf(info.operation, what, at('operation'));
    const operations = operationsOf(operation, what);
    const editOp = operation.editOperation;
    const editable = editOp === undefined || editOp === null
        ? { allowed: null, reason: null }
        : (() => {
            const e = objOf(editOp, what, at('operation.editOperation'));
            const allowed = e.editable === undefined || e.editable === null ? null : boolOf(e.editable, what, at('operation.editOperation.editable'));
            const msg = e.msg === undefined || e.msg === null ? null : textOf(e.msg, what, at('operation.editOperation.msg'));
            return { allowed, reason: msg ? safeText(msg, [id]) : null };
        })();
    const creativesAt = at('createMultiProductsCreative');
    const creatives = listOf(info.createMultiProductsCreative, what, creativesAt).map((c, i) => {
        const where = `${creativesAt}[${i}]`;
        objOf(c, what, where);
        const cci = objOf(c.createCreativeInfo, what, `${where}.createCreativeInfo`);
        const setting = objOf(cci.creativeSetting, what, `${where}.createCreativeInfo.creativeSetting`);
        const proc = cci.proceduralCreative === undefined || cci.proceduralCreative === null ? {} : objOf(cci.proceduralCreative, what, `${where}.createCreativeInfo.proceduralCreative`);
        return {
            productId: idOf(c.productId, what, `${where}.productId`),
            awemeUid: idOf(c.awemeUid, what, `${where}.awemeUid`),
            awemeSource: intOf(c.awemeSource, what, `${where}.awemeSource`),
            hideInAweme: boolOf(setting.hideInAweme, what, `${where}.createCreativeInfo.creativeSetting.hideInAweme`),
            iesCoreUserId: idOf(setting.iesCoreUserId, what, `${where}.createCreativeInfo.creativeSetting.iesCoreUserId`),
            creativeSource: textOf(setting.creativeSource, what, `${where}.createCreativeInfo.creativeSetting.creativeSource`),
            creativeType: intOf(cci.creativeType, what, `${where}.createCreativeInfo.creativeType`),
            ...(c.channelInfo === undefined || c.channelInfo === null ? {} : { channelInfo: objOf(c.channelInfo, what, `${where}.channelInfo`) }),
            videoMaterial: materialList(proc.videoMaterial, what, `${where}.createCreativeInfo.proceduralCreative.videoMaterial`),
            imageMaterial: materialList(proc.imageMaterial, what, `${where}.createCreativeInfo.proceduralCreative.imageMaterial`),
            titleMaterial: materialList(proc.titleMaterial, what, `${where}.createCreativeInfo.proceduralCreative.titleMaterial`),
            proceduralOther: proceduralOther(proc),
        };
    });
    const goods = listOf(data.goodsInfos, what, 'goodsInfos').map((g, i) => {
        const where = `goodsInfos[${i}]`;
        objOf(g, what, where);
        const tags = g.ecpProductTagList === undefined || g.ecpProductTagList === null ? undefined : listOf(g.ecpProductTagList, what, `${where}.ecpProductTagList`);
        return {
            id: idOf(g.id, what, `${where}.id`), name: typeof g.name === 'string' ? g.name : null, tags,
            hasRelatedStarTask: optional(g.hasRelatedStarTask, boolOf, what, `${where}.hasRelatedStarTask`),
        };
    });
    const boundUsers = listOf(data.boundUser, what, 'boundUser').map((b, i) => ({ id: idOf(objOf(b, what, `boundUser[${i}]`).id, what, `boundUser[${i}].id`), name: typeof b.name === 'string' ? b.name : undefined }));
    const boundUserIds = boundUsers.map((b) => b.id);
    // the names of the bound 抖音号 as the detail's boundUser rows give them (what the stored creativeSource of a pair is compared with when the judgement is made from the detail alone)
    const boundUserNames = Object.fromEntries(boundUsers.filter((b) => b.name !== undefined && b.name !== '').map((b) => [b.id, b.name]));
    const planSetting = info.creativeSetting === undefined || info.creativeSetting === null ? null : objOf(info.creativeSetting, what, at('creativeSetting'));
    const scheduleType = intOf(info.scheduleType, what, at('scheduleType'));
    const longTerm = scheduleType === 1; // FROMTIME: the form reads no start or end
    const brother = info.roi2BrotherAdInfo === undefined || info.roi2BrotherAdInfo === null ? null : objOf(info.roi2BrotherAdInfo, what, at('roi2BrotherAdInfo'));
    const blockList = optional(info.blockAwemeUidList, listOf, what, at('blockAwemeUidList'));
    const costItems = listOf(info.overallRoiCostItems, what, at('overallRoiCostItems'));
    costItems.forEach((n, i) => intOf(n, what, `${at('overallRoiCostItems')}[${i}]`));
    return {
        kind: 'overall',
        id: planId,
        orderId: idOf(info.orderId, what, at('orderId')),
        name: textOf(info.name, what, at('name')),
        marGoal: intOf(info.marGoal, what, at('marGoal')),
        smartBidType: intOf(info.smartBidType, what, at('smartBidType')),
        adlabScene: optional(auto.adlabScene, intOf, what, at('autoManageCmd.adlabScene')) || optional(info.adlabScene, intOf, what, at('adlabScene')) || 0,
        isUniPromShop: optional(auto.isUniPromShop, boolOf, what, at('autoManageCmd.isUniPromShop')) === true,
        uniPromShopId: shopIdOf(info.uniPromShopId, what, at('uniPromShopId')),
        isMultiAwemeUid: boolOf(info.isMultiAwemeUid, what, at('isMultiAwemeUid')),
        noAwemeUid: boolOf(auto.noAwemeUid, what, at('autoManageCmd.noAwemeUid')),
        autoAwemeMaterial: boolOf(info.autoAwemeMaterial, what, at('autoAwemeMaterial')),
        blockAwemeUidList: blockList === null ? null : blockList.map((u, i) => idOf(u, what, `${at('blockAwemeUidList')}[${i}]`)),
        brotherAdId: brother === null ? null : shopIdOf(brother.adId, what, at('roi2BrotherAdInfo.adId')),
        deepExternalAction: intOf(info.deepExternalAction, what, at('deepExternalAction')),
        budget: digitsOf(info.budget, what, at('budget')),
        ecpRoi2Goal: info.ecpRoi2Goal === undefined || info.ecpRoi2Goal === null ? null
            : (typeof info.ecpRoi2Goal === 'number' && Number.isFinite(info.ecpRoi2Goal) ? info.ecpRoi2Goal : (() => { throw mismatch(what, `${at('ecpRoi2Goal')} is ${kind(info.ecpRoi2Goal)}, not a number`); })()),
        scheduleType,
        startTime: longTerm ? laxTimeOf(info.startTime) : timeOf(info.startTime, what, at('startTime')),
        endTime: longTerm ? laxTimeOf(info.endTime) : timeOf(info.endTime, what, at('endTime')),
        qcpxMode: intOf(info.qcpxMode, what, at('qcpxMode')),
        enableAigcCreative: boolOf(auto.enableAigcCreative, what, at('autoManageCmd.enableAigcCreative')),
        enableStarCreative: boolOf(auto.enableStarCreative, what, at('autoManageCmd.enableStarCreative')),
        overallRoiCostItems: costItems,
        smartShippingInsuranceMode: optional(info.smartShippingInsuranceMode, intOf, what, at('smartShippingInsuranceMode')),
        smartInstallmentMode: optional(info.smartInstallmentMode, intOf, what, at('smartInstallmentMode')),
        creatives,
        pairs: creatives.map((c) => ({ productId: c.productId, awemeUid: c.awemeUid })),
        goods,
        boundUserIds,
        boundUserNames,
        planCreativeUserId: planSetting === null || planSetting.iesCoreUserId === undefined || planSetting.iesCoreUserId === null ? null : idOf(planSetting.iesCoreUserId, what, at('creativeSetting.iesCoreUserId')),
        adOptType: intOf(info.adOptType, what, at('adOptType')),
        adDeliveryType: intOf(info.adDeliveryType, what, at('adDeliveryType')),
        adDeliveryName: optional(info.adDeliveryName, textOf, what, at('adDeliveryName')),
        modifyTime: timeOf(info.modifyTime, what, at('modifyTime')),
        operations,
        editable,
    };
}

/** Ask the platform for the sectional detail of plan `id` the way the multi edit page does, and check the answer. One POST. Returns { json, facts }. */
export async function readSectional(t, account, id) {
    const site = SITES.qianchuan;
    const what = `乘方编辑表单 adDetailSectional ${id}`;
    const json = await readJson(t, site, sectionalRequest(account, id), { what });
    return { json, facts: overallFacts(json, id, what) };
}

/**
 * The first read of a whole-form command: the 全域 GET adDetail, exactly as ever, and — only when its answer says the plan is a 乘方 plan (sceneOfFirstRead) — the sectional read.
 * `lenient` (the READ command only): the creative entries may lack isUserEdit (edit-form-detail.mjs formFacts); a write command never passes it.
 * @returns {Promise<{ kind: 'uni', json: object, facts: object, sceneReason: string|null } | { kind: 'overall', first: object, json: object, facts: object }>}  sceneReason: unplacedSceneReason of the answer
 */
export async function readPlanForEdit(t, account, id, { lenient = false } = {}) {
    const site = SITES.qianchuan;
    const what = `编辑表单 adDetail ${id}`;
    const first = await readJson(t, site, accountGet(site, account, ADDETAIL_PATH, adDetailQuery(id)), { what });
    if (sceneOfFirstRead(first) === 'overall') {
        const { json, facts } = await readSectional(t, account, id);
        return { kind: 'overall', first, json, facts };
    }
    return { kind: 'uni', json: first, facts: formFacts(first, id, what, { lenient }), sceneReason: unplacedSceneReason(first) };
}

/**
 * The same reads as readPlanForEdit, kept as the platform sent them and NEVER judged: the first GET and — only when it names a 乘方 plan — the sectional POST. For `plan-edit-detail --raw`, whose
 * contract is the platform's own answer: a shape the form reader does not know must not stop it. `problem` is what the form reader would have said about the answer (its SCHEMA_MISMATCH words, a
 * message of field names and kinds, never a value), or null when it reads the answer.
 * @returns {Promise<{ kind: 'uni'|'overall', json: object, first: object, problem: string|null }>}
 */
export async function readPlanRaw(t, account, id) {
    const site = SITES.qianchuan;
    const what = `编辑表单 adDetail ${id}`;
    const first = await readJson(t, site, accountGet(site, account, ADDETAIL_PATH, adDetailQuery(id)), { what });
    const judge = (fn) => { try { fn(); return null; } catch (e) { if (e?.code === 'SCHEMA_MISMATCH') return String(e.message).slice(0, 600); throw e; } };
    if (sceneOfFirstRead(first) === 'overall') {
        const sectionalWhat = `乘方编辑表单 adDetailSectional ${id}`;
        const json = await readJson(t, site, sectionalRequest(account, id), { what: sectionalWhat });
        return { kind: 'overall', json, first, problem: judge(() => overallFacts(json, id, sectionalWhat)) };
    }
    return { kind: 'uni', json: first, first, problem: judge(() => formFacts(first, id, what)) };
}

/**
 * A copy of `value` (strings, arrays and objects, keys included) with every 抖音号 id of `ids` replaced by an index, <抖音号#n> — n counts from 1 in the order of `ids`, which is the order of the
 * distinct 抖音号 in plan-edit-detail's pairs: what a WRITE result prints instead of the id (the project's redaction rule). An id is replaced only where it stands alone (no digit on either side); a
 * short or placeholder id ("0") is never an account id and is left alone.
 */
export function hideAwemeIds(value, ids) {
    const real = [...new Set(ids)].filter((u) => typeof u === 'string' && /^[1-9]\d{5,}$/.test(u));
    if (real.length === 0) return value;
    const pattern = new RegExp(`(?<!\\d)(${real.join('|')})(?!\\d)`, 'g');
    const hideText = (text) => text.replace(pattern, (uid) => `<抖音号#${real.indexOf(uid) + 1}>`);
    const walk = (v) => {
        if (typeof v === 'string') return hideText(v);
        if (Array.isArray(v)) return v.map(walk);
        if (v !== null && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [hideText(k), walk(x)]));
        return v;
    };
    return walk(value);
}

/** A channel binding as the result shows it: the names of its keys, never its values. */
const channelShape = (channel) => (isObject(channel) ? { keys: Object.keys(channel) } : null);

/**
 * The projection the read command prints (and the write commands' `state`): settings and what the platform permits, the pairs, never a value nobody asked for. `names: false` leaves the products'
 * names out and `awemeIds: false` the 抖音号 ids of the pairs (a write command's result prints neither — the project's redaction rule; the read command does print the ids: the operator needs one to name a
 * pair for plan-edit-products --pair); the count of the plan's distinct 抖音号 stands beside the pairs in both. The 抖音号 is printed as its id in a pair, never by name.
 */
export function projectOverallFacts(facts, { names = true, awemeIds = true } = {}) {
    const yuan = Number(facts.budget) / 1e5;
    return {
        scene: 'overall',
        plan: {
            id: facts.id, orderId: facts.orderId, name: facts.name, marGoal: facts.marGoal, smartBidType: facts.smartBidType, adlabScene: facts.adlabScene,
            budget: facts.budget, budgetYuan: Number.isFinite(yuan) ? yuan : null, ecpRoi2Goal: facts.ecpRoi2Goal, deepExternalAction: facts.deepExternalAction,
            schedule: { scheduleType: facts.scheduleType, startTime: beijingTime(facts.startTime), endTime: beijingTime(facts.endTime) },
            qcpxMode: facts.qcpxMode, aigc: onOff(facts.enableAigcCreative), starCreative: onOff(facts.enableStarCreative), overallRoiCostItems: facts.overallRoiCostItems.length,
            adOptType: facts.adOptType, adDeliveryType: facts.adDeliveryType, delivery: facts.adDeliveryName, modifyTime: beijingTime(facts.modifyTime),
        },
        costItems: [...facts.overallRoiCostItems],
        products: facts.goods.map((g) => ({ id: g.id, ...(names ? { name: g.name } : {}), tags: Array.isArray(g.tags) ? g.tags.length : 0, hasRelatedStarTask: g.hasRelatedStarTask })),
        pairs: facts.creatives.map((c) => ({
            productId: c.productId, ...(awemeIds ? { awemeUid: c.awemeUid } : {}), awemeSource: c.awemeSource, hideInAweme: c.hideInAweme,
            materials: { videos: c.videoMaterial.length, images: c.imageMaterial.length, titles: c.titleMaterial.length }, channel: channelShape(c.channelInfo),
        })),
        aweme: {
            bound: facts.boundUserIds.length, distinct: new Set(facts.creatives.map((c) => c.awemeUid).filter((u) => u !== '0')).size,
            multi: facts.isMultiAwemeUid, noAweme: facts.noAwemeUid, autoPull: facts.autoAwemeMaterial, brother: facts.brotherAdId,
        },
        operations: Object.fromEntries(Object.entries(facts.operations ?? {}).map(([name, op]) => [name, { allowed: op.allowed, reason: typeof op.reason === 'string' ? safeText(op.reason, [facts.id]) : op.reason }])),
        editable: facts.editable,
    };
}
