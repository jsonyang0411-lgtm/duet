// The read the 千川 plan EDIT form starts from: GET /ad/api/creation/v1/ad/adDetail, as the edit page sends it, and the checks of its answer. Not a command:
// it exports no `run` (the read command is plan-edit-detail.mjs; the whole-form write commands read through it).
//
// THE REQUEST (bundle store qianchuan, app `qc/uni-creation`, read 2026-10-08): the form's initialFn `initialFnLoad` (index~95.ad45bf2f.js @48151, module 43531 `o`)
//   httpRequest({ url: "/ad/api/creation/v1/ad/adDetail", method: "GET", params: { deliveryScene: isCreate ? BeforeDelivery 1 : Deliverying 2,
//     adId: context.adId ?? <the URL's adId>, checkUniPromAuthDowngrade: <"1" on /uni-creation/product and /uni-creation/overall-product in edit or transfer>,
//     needRelatedStarTask: <"1" on the two overall-product pages only>, needCanDeliveryVerticalImage: "1" } })
// through the request layer `hj` (module 71176), which adds aavid and gfversion to the query (axios leaves the undefined needRelatedStarTask out). On the
// product page in EDIT mode that is ?deliveryScene=2&adId=<plan>&checkUniPromAuthDowngrade=1&needCanDeliveryVerticalImage=1&aavid=…&gfversion=…, in that
// order (DeliveryScene: module 72255 `i4`, BeforeDelivery 1, Deliverying 2). The answer's `data` is what every edit initializer reads as `adDetail`
// (`{ context, adDetail: m.data ?? {} }`). Grade B (the page's code); the plan table prefetches the same answer when an operator opens the edit page (uni-pmc
// index~144 `k`: `prefetch([{ key: "adDetail", params: { adId, aavid, deliveryScene: 2 } }])`). NOT SEEN: whether /creation/uni-prom-product — where the plan
// table's 编辑 link goes — sends checkUniPromAuthDowngrade (edit-form-body.mjs header).
//
// THE ANSWER: its STRUCTURE was seen once (grade A: names and types only, no value), for a 商品自选 控成本 plan: { data: { adDetailInfo: { id, orderId, startTime,
// endTime, deliverySeconds, budget (texts of digits), ecpRoi2Goal (a number), name, marGoal, promWay, scheduleType, externalAction, deepExternalAction, budgetMode,
// pricingType, smartBidType, flowControlMode, adDeliveryType, adOptType, creativeType, qcpxMode, … (numbers), creativeSetting { iesCoreUserId, hideInAweme, …,
// creativeSource }, proceduralCreative {}, campaignInfo {…}, autoManageCmd { enableAutoManage, …, enableAigcCreative, enableStarCreative, …, adlabMode, adlabScene },
// createMultiProductsCreative [ { productId, isUserEdit, createCreativeInfo { creativeType, creativeSetting { iesCoreUserId, hideInAweme, enableComment,
// enableCreativeAutoGenerate, creativeCategory, creativeSource }, proceduralCreative {} } } ], operation { ecpRoiGoalEdit (boolean), copyOperation, editOperation
// { editable, code, msg }, bidEditOperation, budgetEditOperation, reviveOperation, qcpxOperation { allowQcpx, msg }, deepCpaBidEditOperation, roi2GoalOperation,
// optStatusOperation, transferOperation, dailyDeliverySecondsOperation, aigcCreativeEditOperation, upgradeUniShopMultiAwemeOperation,
// smartShippingInsuranceOperation, smartInstallmentOperation }, overallRoiCostItems [], weekSchedule [7 lists], … 66 keys }, goodsInfos [ { id, …, ecpProductTagList
// [numbers], … } ], roomInfos [ { uniPromDelivering, anchor {…} } ], boundUser [ { id, shortId, …, name, smallAvatar, uniqueId } ], orderKeywordInfo {…},
// userInfoMap { <user id>: {…} } }, status_code, message }. No goodsInfos row carried `channel` (the key the product field's edit initializer reads), and the
// answer has no dailyDeliverySeconds. What is REQUIRED below (a missing key or another type is SCHEMA_MISMATCH, never a null) is what that answer carried AND
// a page initializer or this tool's read-back needs; everything else is passed through to the read-back's comparison unread.
// Not seen: an answer for a plan the platform does not know, a 放量 or 推直播间 plan's answer, a plan with self-selected materials (the elements of
// videoMaterial / imageMaterial / titleMaterial), a goodsInfos row with `channel`, a non-empty overallRoiCostItems, an operation flag that reads false.

import { beijingTime, objectField, readJson } from '../../read.mjs';
import { SITES } from '../../sites.mjs';
import { safeText } from '../../write-plan.mjs';
import { operationsOf } from './campaign-detail.mjs';
import { accountGet, mismatch } from './common.mjs';

export const ADDETAIL_PATH = '/ad/api/creation/v1/ad/adDetail';
/** DeliveryScene (module 72255 `i4`): BeforeDelivery 1 (create), Deliverying 2 (edit). */
export const DELIVERY_SCENE_EDIT = 2;

/** The query of the edit page's adDetail request for plan `id` (before the request layer adds aavid and gfversion), in the page's order. */
export function adDetailQuery(id) {
    return { deliveryScene: String(DELIVERY_SCENE_EDIT), adId: id, checkUniPromAuthDowngrade: '1', needCanDeliveryVerticalImage: '1' };
}

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const kind = (v) => (v === undefined ? 'missing' : v === null ? 'null' : Array.isArray(v) ? 'a list' : typeof v === 'object' ? 'an object' : `a ${typeof v}`);

/** An id the answer carries as text of digits (or a number JSON holds exactly), as text. */
function idOf(v, what, where) {
    if (typeof v === 'string' && /^\d+$/.test(v)) return v;
    if (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0) return String(v);
    throw mismatch(what, `${where} is ${typeof v === 'number' ? 'a number that cannot be read exactly' : kind(v)}, not an id`);
}

/** A field the answer carries as text of digits (a budget, a Unix time), as that text; a safe whole number reads the same. */
function digitsOf(v, what, where) {
    if (typeof v === 'string' && /^\d+$/.test(v)) return v;
    if (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0) return String(v);
    throw mismatch(what, `${where} is ${typeof v === 'string' ? JSON.stringify(v.slice(0, 40)) : kind(v)}, not text of digits`);
}

/** Seconds since 1970 that a Date can still show in Beijing time (what beijingTime does: milliseconds plus 8 hours); the text of digits, or null. */
const showableSeconds = (text) => (!Number.isNaN(new Date(Number(text) * 1000 + 8 * 3600e3).getTime()) ? text : null);

/**
 * A Unix time as text of digits that a date can show: digitsOf, and a time beyond what a Date holds (beijingTime would throw on it, after a write) is a changed answer.
 */
function timeOf(v, what, where) {
    const text = digitsOf(v, what, where);
    if (showableSeconds(text) === null) throw mismatch(what, `${where} is ${JSON.stringify(text.slice(0, 40))}, a time no date can show`);
    return text;
}

/** A long-term plan's start or end: the page never reads them (FROMTIME sets startDate and endDate null, index~104 @7125), so only a time a date can show is kept; anything else is no time. */
function laxTimeOf(v) {
    const text = typeof v === 'string' && /^\d+$/.test(v) ? v : typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? String(v) : null;
    return text === null ? null : showableSeconds(text);
}

/**
 * adDetailInfo.uniPromShopId, the page's own test for a 全店托管 plan (index~105 @33195, module 42275: `m.uniPromShopId && warning(...)`): JavaScript truthiness. Absent, null, ""
 * and 0 are not set; text of digits (even "0", which is truthy) and a positive safe integer are the shop, kept as text of digits and never printed; anything else is a changed answer.
 */
function shopIdOf(v, what, where) {
    if (v === undefined || v === null || v === '' || v === 0) return null;
    if (typeof v === 'string' && /^\d+$/.test(v)) return v;
    if (typeof v === 'number' && Number.isSafeInteger(v) && v > 0) return String(v);
    throw mismatch(what, `${where} is ${typeof v === 'string' ? JSON.stringify(v.slice(0, 40)) : kind(v)}, not an id`);
}

/**
 * A product's channel binding, `channelInfo.channel` of the page: the product card prints `channel.channelId`, so it is an OBJECT there (index~5, index~13, index~19; the picker
 * keeps the list row's `channel` object, index~94 @19585), and productChannelMap[id] sends it as it is (index~94 @41592). An integer is accepted too (the first reading of this tool;
 * never seen either way), passed through as it is. Anything else is a changed answer.
 */
function channelOf(v, what, where) {
    if (typeof v === 'number' && Number.isSafeInteger(v)) return v;
    if (isObject(v)) return v;
    throw mismatch(what, `${where} is ${kind(v)}, not an integer or an object`);
}

const intOf = (v, what, where) => {
    if (typeof v === 'number' && Number.isSafeInteger(v)) return v;
    throw mismatch(what, `${where} is ${kind(v)}, not an integer`);
};
const boolOf = (v, what, where) => {
    if (typeof v === 'boolean') return v;
    throw mismatch(what, `${where} is ${kind(v)}, not true/false`);
};
const textOf = (v, what, where) => {
    if (typeof v === 'string') return v;
    throw mismatch(what, `${where} is ${kind(v)}, not text`);
};
const listOf = (v, what, where) => {
    if (Array.isArray(v)) return v;
    throw mismatch(what, `${where} is ${kind(v)}, not a list`);
};
const objOf = (v, what, where) => {
    if (isObject(v)) return v;
    throw mismatch(what, `${where} is ${kind(v)}, not an object`);
};
/** Absent or null is null; otherwise the checker's verdict. */
const optional = (v, check, what, where) => (v === undefined || v === null ? null : check(v, what, where));

/** The keys of a creative's proceduralCreative that carry something and are not the lists the forms handle (the kinds of material this tool does not know: a promotion card, an atlas …): names, never values. */
const PROCEDURAL_KNOWN = new Set(['videoMaterial', 'imageMaterial', 'titleMaterial', 'blockVideoMaterial', 'blockImageMaterials']);
const proceduralOther = (proc) => Object.entries(proc).filter(([k, v]) => !PROCEDURAL_KNOWN.has(k) && v !== undefined && v !== null && v !== '' && v !== false && v !== 0 && !(Array.isArray(v) && v.length === 0)
    && !(typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length === 0)).map(([k]) => k).sort();

/** A material list of a creative's proceduralCreative: absent or null is an empty list (the page's `a=[]` defaults), a list as it is, anything else SCHEMA_MISMATCH. */
const materialList = (v, what, where) => (v === undefined || v === null ? [] : listOf(v, what, where));

/**
 * The facts an edit form is built from, checked against the structure seen (see the header). Throws SCHEMA_MISMATCH for an answer of another shape, or one that
 * is not the plan asked for.
 * @returns {object} { id, orderId, name, marGoal, smartBidType, adlabScene, isUniPromShop, uniPromShopId (text of digits|null: the page's own 全店托管 test), deepExternalAction,
 *   budget, ecpRoi2Goal (number|null), scheduleType, startTime, endTime (null for a long-term plan that carries none the page could read), qcpxMode, enableAigcCreative,
 *   enableStarCreative, overallRoiCostItems, creatives, goods (channel: null, an integer or an object), boundUserIds, planCreativeUserId, adOptType, adDeliveryType,
 *   adDeliveryName, modifyTime, operations, editable: { allowed, reason } }
 */
export function formFacts(json, id, what, { lenient = false } = {}) {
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
    const creatives = listOf(info.createMultiProductsCreative, what, at('createMultiProductsCreative')).map((c, i) => {
        const where = `${at('createMultiProductsCreative')}[${i}]`;
        objOf(c, what, where);
        const cci = objOf(c.createCreativeInfo, what, `${where}.createCreativeInfo`);
        const setting = objOf(cci.creativeSetting, what, `${where}.createCreativeInfo.creativeSetting`);
        const proc = cci.proceduralCreative === undefined || cci.proceduralCreative === null ? {} : objOf(cci.proceduralCreative, what, `${where}.createCreativeInfo.proceduralCreative`);
        return {
            productId: idOf(c.productId, what, `${where}.productId`),
            // (lenient — the READ command only: a 全店托管 or 放量 plan's entries are { productId, createCreativeInfo } with no isUserEdit; the write commands read the key strictly, as ever, and the gap is a reason, see formGaps)
            isUserEdit: lenient && (c.isUserEdit === undefined || c.isUserEdit === null) ? null : boolOf(c.isUserEdit, what, `${where}.isUserEdit`),
            creativeType: intOf(cci.creativeType, what, `${where}.createCreativeInfo.creativeType`),
            hideInAweme: boolOf(setting.hideInAweme, what, `${where}.createCreativeInfo.creativeSetting.hideInAweme`),
            iesCoreUserId: idOf(setting.iesCoreUserId, what, `${where}.createCreativeInfo.creativeSetting.iesCoreUserId`),
            creativeSource: textOf(setting.creativeSource, what, `${where}.createCreativeInfo.creativeSetting.creativeSource`),
            videoMaterial: materialList(proc.videoMaterial, what, `${where}.createCreativeInfo.proceduralCreative.videoMaterial`),
            imageMaterial: materialList(proc.imageMaterial, what, `${where}.createCreativeInfo.proceduralCreative.imageMaterial`),
            titleMaterial: materialList(proc.titleMaterial, what, `${where}.createCreativeInfo.proceduralCreative.titleMaterial`),
            proceduralOther: proceduralOther(proc),
        };
    });
    const goods = listOf(data.goodsInfos, what, 'goodsInfos').map((g, i) => {
        const where = `goodsInfos[${i}]`;
        objOf(g, what, where);
        const channel = g.channel === undefined || g.channel === null ? null : channelOf(g.channel, what, `${where}.channel`);
        const tags = g.ecpProductTagList === undefined || g.ecpProductTagList === null ? undefined : listOf(g.ecpProductTagList, what, `${where}.ecpProductTagList`);
        return { id: idOf(g.id, what, `${where}.id`), name: typeof g.name === 'string' ? g.name : null, channel, tags };
    });
    const boundUserIds = listOf(data.boundUser, what, 'boundUser').map((b, i) => idOf(objOf(b, what, `boundUser[${i}]`).id, what, `boundUser[${i}].id`));
    const planSetting = info.creativeSetting === undefined || info.creativeSetting === null ? null : objOf(info.creativeSetting, what, at('creativeSetting'));
    const scheduleType = intOf(info.scheduleType, what, at('scheduleType'));
    const longTerm = scheduleType === 1; // FROMTIME: the form reads no start or end
    return {
        id: planId,
        orderId: idOf(info.orderId, what, at('orderId')),
        name: textOf(info.name, what, at('name')),
        marGoal: intOf(info.marGoal, what, at('marGoal')),
        smartBidType: intOf(info.smartBidType, what, at('smartBidType')),
        // the plan table's own test (uni-pmc index~144 `N`): `1 === (adlabScene || adDetailInfo.autoManageCmd.adlabScene || …)` — the first non-zero of the two places
        adlabScene: optional(auto.adlabScene, intOf, what, at('autoManageCmd.adlabScene')) || optional(info.adlabScene, intOf, what, at('adlabScene')) || 0,
        // the 全域-generation 全店托管 form sends autoManageCmd.isUniPromShop true (create app index~95 @52469 `CreateOrderForUniPromShop`); the real 商品自选 answer has no such key
        isUniPromShop: optional(auto.isUniPromShop, boolOf, what, at('autoManageCmd.isUniPromShop')) === true,
        // what the edit page itself tests (index~105 @33195, module 42275): a set adDetailInfo.uniPromShopId makes it say "请求失败，管理全店托管请前往投放管理页面" and leave
        uniPromShopId: shopIdOf(info.uniPromShopId, what, at('uniPromShopId')),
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
        overallRoiCostItems: listOf(info.overallRoiCostItems, what, at('overallRoiCostItems')),
        creatives,
        goods,
        boundUserIds,
        planCreativeUserId: planSetting === null || planSetting.iesCoreUserId === undefined || planSetting.iesCoreUserId === null ? null : idOf(planSetting.iesCoreUserId, what, at('creativeSetting.iesCoreUserId')),
        adOptType: intOf(info.adOptType, what, at('adOptType')),
        adDeliveryType: intOf(info.adDeliveryType, what, at('adDeliveryType')),
        adDeliveryName: optional(info.adDeliveryName, textOf, what, at('adDeliveryName')),
        modifyTime: timeOf(info.modifyTime, what, at('modifyTime')),
        operations,
        editable,
    };
}

/** The form cannot be built for a 控成本 plan without its ROI goal (the ROI field's edit initializer reads Number(ecpRoi2Goal); Number(undefined) is NaN, which JSON sends as null). */
export function formGaps(facts) {
    const gaps = facts.smartBidType === 0 && facts.ecpRoi2Goal === null
        ? ['adDetailInfo.ecpRoi2Goal is missing for a 控成本 plan: the ROI field\'s edit initializer reads Number(ecpRoi2Goal), and the form would send null']
        : [];
    const noEdit = facts.creatives.map((c, i) => (c.isUserEdit === null ? i : -1)).filter((i) => i >= 0);
    if (noEdit.length > 0) {
        gaps.push(`adDetailInfo.createMultiProductsCreative[${noEdit.slice(0, 3).join(', ')}${noEdit.length > 3 ? ', …' : ''}].isUserEdit is missing (${noEdit.length} of ${facts.creatives.length} creative entries): the form's update copies that key into every entry it sends, and a 全店托管 or 放量 plan's entries carry only productId and createCreativeInfo — this answer is not the shape the form is rebuilt from`);
    }
    return gaps;
}

/** Ask the platform for plan `id` the way the edit page does, and check the answer. One GET. Returns { json, facts }. */
export async function readAdDetail(t, account, id) {
    const site = SITES.qianchuan;
    const what = `编辑表单 adDetail ${id}`;
    const json = await readJson(t, site, accountGet(site, account, ADDETAIL_PATH, adDetailQuery(id)), { what });
    const facts = formFacts(json, id, what);
    return { json, facts };
}

/** The 'on' / 'off' of a boolean setting. */
export const onOff = (v) => (v === true ? 'on' : v === false ? 'off' : `(unknown: ${String(v)})`);

/** A product's channel binding as the result shows it: an integer as it is, an object as the names of its keys (never its values), none as null. */
const channelShape = (channel) => (isObject(channel) ? { keys: Object.keys(channel) } : channel);

/**
 * The projection the read command prints (and the write commands' `state`): settings and what the platform permits, never a value nobody asked for. `names: false` leaves
 * the products' names out (a write command's result does not print them; the read command does).
 */
export function projectFacts(facts, { names = true } = {}) {
    const yuan = Number(facts.budget) / 1e5;
    return {
        plan: {
            id: facts.id, orderId: facts.orderId, name: facts.name, marGoal: facts.marGoal, smartBidType: facts.smartBidType, adlabScene: facts.adlabScene,
            budget: facts.budget, budgetYuan: Number.isFinite(yuan) ? yuan : null, ecpRoi2Goal: facts.ecpRoi2Goal, deepExternalAction: facts.deepExternalAction,
            schedule: { scheduleType: facts.scheduleType, startTime: beijingTime(facts.startTime), endTime: beijingTime(facts.endTime) },
            qcpxMode: facts.qcpxMode, aigc: onOff(facts.enableAigcCreative), starCreative: onOff(facts.enableStarCreative), overallRoiCostItems: facts.overallRoiCostItems.length,
            adOptType: facts.adOptType, adDeliveryType: facts.adDeliveryType, delivery: facts.adDeliveryName, modifyTime: beijingTime(facts.modifyTime),
        },
        products: facts.goods.map((g) => ({ id: g.id, ...(names ? { name: g.name } : {}), tags: Array.isArray(g.tags) ? g.tags.length : 0, channel: channelShape(g.channel) })),
        creatives: facts.creatives.map((c) => ({
            productId: c.productId, isUserEdit: c.isUserEdit, creativeType: c.creativeType, hideInAweme: c.hideInAweme,
            materials: { videos: c.videoMaterial.length, images: c.imageMaterial.length, titles: c.titleMaterial.length },
        })),
        aweme: { bound: facts.boundUserIds.length },
        operations: Object.fromEntries(Object.entries(facts.operations ?? {}).map(([name, op]) => [name, { allowed: op.allowed, reason: typeof op.reason === 'string' ? safeText(op.reason, [facts.id]) : op.reason }])),
        editable: facts.editable,
    };
}

/**
 * The small readers above, for the 乘方 branch of the edit form (edit-overall-detail.mjs), which reads its own answer (POST adDetailSectional) with the same checks and the same words: an id, text of digits,
 * a time a date can show, a long-term plan's lax time, a set shop id, a channel, an integer, a boolean, text, a list, an object, an optional value, a material list, and the name of a value's kind.
 */
export const READERS = Object.freeze({
    idOf, digitsOf, timeOf, laxTimeOf, shopIdOf, channelOf, intOf, boolOf, textOf, listOf, objOf, optional, materialList, proceduralOther, kind,
});
