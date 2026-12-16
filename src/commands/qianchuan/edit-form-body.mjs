// The body of the 千川 whole-plan UPDATE request (POST /ad/api/creation/v1/ad/update), built the way the page's edit mode builds it from the plan's
// `adDetail` answer, and the checks that keep a whole-form write from changing what the caller did not ask for. Not a command: it exports no `run`.
// Pure: no browser, no network (the reads that feed it are edit-form-reads.mjs and edit-form-detail.mjs).
//
// WHICH PAGE (bundle store qianchuan, app `qc/uni-creation`, `…/qc/uni-creation/static/js/`, read 2026-10-08; citations are "file @offset (module)"):
// the 全域推广 · 推商品 page of the uni-creation app, route /uni-creation/product (router index~107 module 81: `{path:"/product", name:"UniCreationProduct"}`), in
// EDIT mode: `?type=edit&adId=<plan>` — `xb()` reads `type` from the URL and gives { isCreate, isEdit, isTransfer } (index~104 @10963, module 19814). Its form is
// module 56549 (index~107 @19717-37616): the same form engine as the create page (module 35926, index~68; see create-body.mjs), with an edit initializer
// and an UPDATE transformer chosen for every field (`isEdit ? …UpdateOrder… : …CreateOrder…`), the submit function `updateSubmitFn` (index~95 @50798,
// module 88641: `httpRequest({url:"/ad/api/creation/v1/ad/update", method:"POST", data:e})`) and ONE form-level transformer, `uni-product-update-order`
// (index~107 @35544). NOT SEEN: which page an operator's 编辑 click reaches. The plan table links a 商品自选 plan that is not a 乘方 (adlab) plan to
// /creation/uni-prom-product?adId&type=edit (uni-pmc index~144 @13786 `_`), a page of another app (the creation app) that is not in the bundle store, and
// the uni-creation router keeps an account on /uni-creation/* only when its whitelist has inFrozenStarWhiteList or uni_live_migration (index~107 module 81
// beforeEach); whether the creation app hands this account over to uni-creation was not seen. What is built here is the uni-creation edit form's request.
//
// HOW THE PAGE BUILDS THE BODY: on submit the form engine runs every field's validators, then `transformerRunner.run()` (index~68 module 35926): the form-level
// transformers first, then the transformers of every field in LAYOUT ORDER (depth-first, a parent before its children: `loadField` pushes `e.model` and then
// recurses into `e.children`) whose display is not "none" ("hidden" still runs); `mergeAll` lodash-merges their outputs in that order into ONE object
// (module 90310 = lodash merge: objects key by key, arrays by index, an undefined source value never overwrites; create-body.mjs `lodashMerge`) and the
// submit function POSTs that object as it is. The request layer (module 71176, `hj`: create-signing.mjs) puts aavid and gfversion in the QUERY of a POST
// (`request()`: `n.aavid=e` into the params), signs the JSON text (qc-date / qc-key / qc-auth) and copies the csrftoken cookie into X-CSRFToken: the body
// carries no aavid (the update's form-level transformer, unlike the create's, puts none there).
//
// THE FIELDS OF THE EDIT FORM, in layout order (module 56549 `tR`), each with what fills it in edit mode (its edit initializer, reading the adDetail answer the
// initialFn fetched, and the reactions that run when the form is ready) and what its UPDATE transformer adds to the body:
//   (form)  uni-product-update-order (index~107 @35544): cA({ adId: adDetailInfo.id, orderId: adDetailInfo.orderId, orderInfo: { creativeSetting: { iesCoreUserId:
//           TS(aweme).userId } }, boundUserID: TS(aweme).userId }) — `cA` (index~95 module 38462 `g`) drops top-level keys whose value is undefined; TS (index~101
//           module 64646 `h`) reads awemeUserInfo.id / .name of the aweme field's value ("" when absent).
//   X       base context (module 84119 `load`): adDetail, goodsInfos, allowProductMall (GET allow_product_mall_uni_prom) — no transformer.
//   M       抖音号 (module 26298): `AwemeInfoEditForUniPromProduct` (index~101 @21106) — GET /ad/api/creation/v1/aweme/get-aweme-info-by-id for boundUser[0].id,
//           value = data.bindAwemeUserInfo, `disabled: !isCreate` (the edit form does not let the 抖音号 be changed). Transformer (@23456): { boundUserID: value.userId }.
//   tn      商品 (module 82355): `ProductEdit` (index~94 @34343) — goodsInfos mapped by `SP` (module 88089: productId = id) with channelInfo = channel ? { channel }
//           : undefined. Transformer `UpdateOrder` (@41592): { orderInfo: { productChannelMap: { [id]: channelInfo.channel } for the rows that have a channelInfo,
//           productTagsMap: { [id]: ecpProductTagList } for the rows whose list is not empty } }. The product list itself goes in createMultiProductsCreative (eQ).
//   R       有效测试卡片 — no transformer.
//   eo      深度转化目标 (module 6439): `EditForUniPromProduct` (index~102 @4203) = adDetailInfo.deepExternalAction; its reaction runs on a dependency CHANGE only.
//           Transformer (index~102 @7072, module 96645): { orderInfo: { adUpdateInfo: { deepExternalAction } } }.
//   tZ      投放方式 (module 71826): `SmartBidTypeLoadForUniPromProduct` (index~103 @65851) = smartBidType, `disabled: isEdit`. Transformer (@69795): {} — nothing.
//   e1      成本优化范围 (module 37078): `OptimizeModeLoadForUniPromProduct` (index~102 @21027) = overallRoiCostItems.length ? OVERALL : BASIC; its ready reaction
//           (@22443) sets BASIC (and hides it) unless the plan is not 放量 and the whitelist has inFrozenStarWhiteList or inFrozenStarOrAllianceWhiteList — no transformer.
//   e7      成本项 (module 60370): no initializer; its ready reaction `SetCostItemForUniPromProduct` (@51557) sets [] for BASIC (for OVERALL: StarMaterial and
//           AllianceCostRatio by whitelist). Transformer (@52851-54138): { orderInfo: { adUpdateInfo: { overallROICostItems: value.sort() || [] } } }.
//   J       日预算 (module 96701): `Edit` (index~94 @64146) = currency(adDetailInfo.budget, {precision: 5}).divide(1e5).value || undefined (module 76731 `Cn`);
//           its suggestion reaction (module 55446) sets a value in create / transfer only. Transformer `UpdateOrder` (index~95 @8375, module 36520):
//           { orderInfo: { adUpdateInfo: { budget: String(currency(value, {precision: 5}).multiply(1e5).value.toFixed(0)) } } } (module 76731 `_v`).
//   eD      权益预估 (module 38227): display "none" for any plan that is not 放量 (`VisibleForUniPromProduct`, index~102 @35666) — its transformer does not run.
//   eb      container, display "none" for 放量 (56549 `visibleWithSmartBidType`, index~107 @25274); its child
//   es      净成交ROI目标 (module 41639): `EditForUniPromProduct` (index~102 @67947) = Number(adDetailInfo.ecpRoi2Goal); its suggestion reaction
//           (`OverallSuggestRoi2GoalForUniPromProduct`, index~103 @30087) sets a value in edit mode only when the 成本优化范围 or the deep conversion goal CHANGED
//           (its first run passes `h = isCreate`, false). ONE QUIRK this tool does not reproduce (and is safer without): the reaction keeps its previous 成本优化范围 /
//           deep goal in two MODULE-LEVEL variables (`let a, l`, index~103 @24566, module 62383), so within one browser session the first plan whose form was opened
//           with another 优化范围 or goal than the one opened before it gets its 净成交ROI目标 overwritten by the suggestion when it loads: what the page sends for
//           ROI can depend on which plans the operator opened earlier. Here the body always carries the plan's own ROI goal.
//           Transformer (index~103 @35867, module 1834): { orderInfo: { adUpdateInfo: { ecpRoi2Goal: Number(value) } } }.
//   ev      ROI 类型 — no transformer; its ready reaction opens the 净成交 upgrade dialog for a 整体支付ROI 控成本 plan under pureroi_full_cut_switch (@15587).
//   tv      投放时间 (module 1071): `Edit` (index~104 @7125) — FROMTIME: { scheduleType, startDate: null, endDate: null }; else dayjs.unix(Number(startTime)).unix()
//           and the same for endTime. The component's data: `radioDisabled: r, disabled: [r, false]` with r = isEdit && !whiteList.uni_modify_delivery_date
//           (index~107 @33781). Transformer (@9258): { orderInfo: { adUpdateInfo: { scheduleType, startTime: startDate ? String(startDate) : undefined,
//           endTime: endDate ? String(endDate) : undefined } } }.
//   td      智能优惠券 (module 86302): `QcpxEdit` (index~95 @23490) = adDetailInfo.qcpxMode. Transformer `QcpxUpdateOrder` (@24688): { orderInfo: { adUpdateInfo:
//           { QCPXMode } } }. The switch (index~8 module 49157) is not disabled in edit mode; its onMounted `Y()` SWITCHES IT ON BY ITSELF for a plan whose QCPX is
//           off, under the page configuration qcpx_default_open.version === 1 and no qcpx_default_open_offline — EVERY time the form opens (`Y`: `isEdit && false === value
//           && F.checkShow() && …`; the frequency record `F` is written only when the operator gives the default up in the confirmation with 本计划不再默认开启 ticked,
//           `F.recordAction("open")`), through the page's global popup queue (module 58722 `Cn`, which remote configuration controls); a bubble tells the operator
//           ("已为本计划启用智能优惠券") and the operator can switch it back. This tool never does that (it changes only what the caller asked for).
//   ea      ROI calculator — no transformer.
//   eB      素材类型 (module 29678): `MaterialTypeEditForUniPromProduct` (index~97 @54861) = [SmartSelect] plus SelfSelect when any createMultiProductsCreative entry
//           has videoMaterial or imageMaterial. Transformer (index~98 @8396, module 96751): { orderInfo: { adUpdateInfo: { uniPromDeleteAllMaterials: !SelfSelect } } }.
//   L       排除素材 (module 17098): `BlockMaterialLoadForUniPromProduct` (index~96 @27670) — GET /ad/api/creation/v1/ad/blockVideoMaterial { adid, isFilterGray:
//           !whiteList.gray_block_material_cancel }, value = { videos, atlases } converted from blockVideoMaterial / blockImageMaterials. Its own transformer
//           (@38464) returns nothing; the lists are read by eQ's transformer.
//   e0      the product picker of the materials — no transformer.
//   eQ      素材 (module 36728): `MultiMaterialInfoLoadForUniPromProduct` (index~98 @46300). Transformer (index~99 @5686, module 52809) → module 9741 (index~98
//           @61550): { orderInfo: { createMultiProductsCreative: one element per PRODUCT of the product field } }. For a product that has no self-selected creative, or
//           when the material types do not include SelfSelect, the element is { productId, isUserEdit: false, [deleteProductMaterials: true — only with whitelist
//           uni_material_unlimited], createCreativeInfo: { creativeType: 2, creativeSetting: { iesCoreUserId: TS.userId, creativeSource: TS.nickName, hideInAweme:
//           true }, proceduralCreative: { blockVideoMaterial: <this product's excluded videos> + grayBlockVideoMaterial, blockImageMaterials: … } } }.
//   eE      AIGC动态创意 (module 93653): `EnableAigcCreativeEditForUniPromProduct` (index~96 @56086) = autoManageCmd.enableAigcCreative — false when it is on and
//           preCheckOperation answers authTypeChange.hasChanged — display "none" unless the account's A/B parameter qianchuan-product-roi2-aigc-default-open is
//           version 1 (`JX`, index~96 @66863). Editable unless the 抖音号 is a cooperator / 政媒号 / alliance talent (@62137). Transformer (@64931): JX ? { orderInfo:
//           { adUpdateInfo: { enableAigcCreative } } } : {}. Its own default (index~12 @47117, module 41090 `L`, called on mount): for a plan whose AIGC is off, with
//           the same A/B parameter and the switch not locked, the switch is turned ON by itself ("已打开AIGC动态创意开关，保存计划后启用") EVERY time the form opens, until
//           the operator gives it up in the confirmation with 近30天本计划不再开启 ticked (`$.recordAction("open")`, rule aigc_default_open: once, reset after 30 days),
//           again through the global popup queue (`Cn`). This tool never does that.
//   eF      千川星选素材 (module 63352): `EnableStarCreativeEditForUniPromProduct` (index~97 @5883) = autoManageCmd.enableStarCreative ?? true; its ready reaction
//           `starCreativeValueChangeForUniPromProduct` (@10118) sets it to (highestAuthType is AccountAuthorizationAndCreateAweme) && (cost items include StarMaterial)
//           — false for every BASIC plan. Transformer `UpdateOrder` (@11137): { orderInfo: { adUpdateInfo: { enableStarCreative } } }.
//   K       creative preview — no transformer.
//   e4      计划名称 (module 99359): `OrderNameEdit` (index~95 @17957) = adDetailInfo.name || "". Transformer `OrderNameUpdateOrder` (@19357): trimmed ? { adName } : nothing.
// The form's initialFn is synchronous (`wG` without async), so every initializer has run before the fields exist and a reaction that fires on a dependency CHANGE
// does not fire while the form loads; the ready reactions above are the only ones that set a value at load.
//
// WHAT IS SUPPORTED (everything else is refused before anything is sent, with the reason — supportReasons): a 推商品 (marGoal 1) 控成本 (smartBidType 0) plan that is
// not a 乘方 plan (adlabScene 1: the table edits it on the overall-product page) nor a 全店托管 plan (the edit page's own test, index~105 @33195 module 42275: a set
// adDetailInfo.uniPromShopId makes it say "请求失败，管理全店托管请前往投放管理页面" and leave; autoManageCmd.isUniPromShop true, which the 全域 shop form sends, is refused too); a plan whose
// unchanged form the page's own validators would refuse to save (an empty or too long name, an emoji in it, a day budget or an ROI goal the page's number and range rules
// reject: formValidatorReasons); schedule type 1 or 2; no 综合营销 cost items (BASIC); no self-selected materials
// (no videoMaterial / imageMaterial / titleMaterial in any creative — the self-selected branch of module 9741 converts materials through module 89841 `K8` and the
// load through module 8726 `Sk` with per-video reads, neither copied); no excluded materials (the conversions of module 14037 `zZ` / `PP` and 10972 `E6`, not
// copied); exactly one bound 抖音号. 放量 is refused: its estimate field (get-suggested-estimate, a platform estimate made at edit time) and orderInfo.deliveryExtra go into the body,
// and that form path was never built. The refusal is this tool's gap, not a recorded rule of the platform: the page offers its edit form for a 放量 商品自选 plan, and on 2026-10-09 the account's 放量 plan read
// operation.editOperation as allowed. (The sentence that "the platform does not allow 放量 plans to be edited" was an inference from the AIGC permission flag of the two 放量 plans, docs/VALIDATION.md section 22.)
//
// GRADE OF THE EVIDENCE: the request is grade B — built from the page's own code, cited above; no update request has ever been captured. The adDetail answer's
// STRUCTURE is grade A (one real answer for a 商品自选 控成本 plan, seen as names and types only); the values the body copies from it are the page's reading (B).

import crypto from 'node:crypto';
import { BUDGET_LIMITS, EMOJI, ROI_LIMITS, lodashMerge, nameWeight } from './create-body.mjs';
import { savedMaterialsOf, selfSelectedOf } from './plan-materials-body.mjs';

/** The update endpoint (index~95 @50798, module 88641 `updateSubmitFn`). */
export const UPDATE_PATH = '/ad/api/creation/v1/ad/update';

/** marGoal VideoPromGoods (推商品), smartBidType CUSTOM (控成本) and NO_BID (放量) — the page's enums (create-body.mjs). */
export const MAR_GOAL_PRODUCT = 1;
export const BID_CUSTOM = 0;
export const BID_NO_BID = 7;
/** scheduleType (module 49631 `Ixo`, index~0 @3532): FROMTIME 1 (从今天起长期投放), STARTEND 2. */
export const SCHEDULE = Object.freeze({ FROMTIME: 1, STARTEND: 2 });
/** QcpxMode (module 85963 / 67892): UNSUPPORTTED 0, DISABLED 1, ACTIVATED 2. */
export const QCPX = Object.freeze({ DISABLED: 1, ACTIVATED: 2 });
/** Material types (module 98878 `cX`): SmartSelect 2, SelfSelect 3. */
export const MATERIAL = Object.freeze({ SmartSelect: 2, SelfSelect: 3 });
/** ExternalAction LivePayROI (整体支付ROI, 326) and PurePayROI (净成交ROI, 576) — the deep conversion goals (module 67892). */
export const LIVE_PAY_ROI = 326;
export const PURE_PAY_ROI = 576;
/** HighestAuthType AccountAuthorizationAndCreateAweme (module 28745; aweme-accounts.mjs HIGHEST_AUTH_TYPES 5): `WM` of module 64646. */
export const HIGHEST_ACCOUNT_AUTH_AND_CREATE = 5;
/** OverallROICostItem StarMaterial (module 67892) — only consulted for the star-creative reaction. */
export const COST_ITEM_STAR_MATERIAL = 1;
/** The product picker's own limit (56549 `tn`: data.maxSize 30) and the RequireValidator's "请添加商品" (82355 @… `ei`). */
export const MAX_PRODUCTS = 30;

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// ---------------------------------------------------------------------------------------------------------------------
// currency.js (bundled as module 9744, index~88.f2b3bce4.js @16785), the parts the budget field uses — ported literally, floats and all, so that the round
// trip gives the text the page sends.

function currencyParse(value, precision, useRounding = true) {
    const pow = 10 ** precision;
    let r;
    if (typeof value === 'number') r = value;
    else if (typeof value === 'string') r = value.replace(/\((.*)\)/, '-$1').replace(/[^-\d.]/g, '').replace(/\./g, '.') || 0;
    else r = 0;
    r = (r * pow).toFixed(4);
    return useRounding ? Math.round(r) : r;
}

/** currency(value, { precision }) → { intValue, value } with .multiply(n) and .divide(n) as module 9744 defines them. */
export function currency(value, precision) {
    const intValue = currencyParse(value, precision);
    const pow = 10 ** precision;
    return {
        intValue, value: intValue / pow,
        multiply: (n) => currency(intValue * n / pow, precision),
        divide: (n) => currency(intValue / currencyParse(n, precision, false), precision),
    };
}

/** The budget field's value from adDetailInfo.budget (module 76731 `Cn`, used by the edit initializer `Edit` of module 96701): yuan, or undefined for 0. */
export const budgetYuanOf = (budget) => currency(budget, 5).divide(1e5).value || undefined;
/** The budget field's text in the body (module 76731 `_v`): 1/100000 yuan as whole-number text. */
export const budgetTextOf = (yuan) => String(currency(yuan, 5).multiply(1e5).value.toFixed(0));

// ---------------------------------------------------------------------------------------------------------------------
// The page's small helpers

/** `cA` (index~95 module 38462 `g`): a shallow copy without the keys whose value is undefined; anything that is not a plain object is returned as it is. */
export function compactTop(e) {
    if (!e || typeof e !== 'object' || Array.isArray(e)) return e;
    const out = {};
    for (const [k, v] of Object.entries(e)) if (v !== undefined) out[k] = v;
    return out;
}

/** `TS` (index~101 module 64646 `h`): the ids the form builds from the 抖音号 field's value. */
export function tsOf(aweme) {
    const info = aweme?.awemeUserInfo;
    return { userId: info?.id ?? '', nickName: info?.name ?? '' };
}

/** `dayjs.unix(x).unix()`: Math.floor of the milliseconds over 1000, NaN for a time a Date cannot hold. */
export function dayjsUnix(seconds) {
    const ms = new Date(seconds * 1000).getTime();
    return Number.isNaN(ms) ? Number.NaN : Math.floor(ms / 1000);
}

// ---------------------------------------------------------------------------------------------------------------------
// The form's values, as the edit initializers and the ready reactions leave them (see the header). `facts` is edit-form-detail.mjs `formFacts`, `reads` what the
// other edit-page reads answered (edit-form-reads.mjs).

/**
 * The material types the edit initializer reads from the creatives (module 29678 `MaterialTypeEditForUniPromProduct`): SmartSelect, plus SelfSelect when any
 * creative carries a video or an image material (a title alone does not count).
 */
export function materialTypesOf(creatives) {
    const types = [MATERIAL.SmartSelect];
    const has = (list) => Array.isArray(list) && list.length > 0;
    if (creatives.some((c) => has(c.videoMaterial) || has(c.imageMaterial))) types.push(MATERIAL.SelfSelect);
    return types;
}

/**
 * Why the form's AIGC switch is locked for this 抖音号 (module 93653 `EnableAigcCreativeDisabledForUniPromProduct`, index~96 @62137), in the page's words; null when it is not.
 * `aweme` is the by-id row (authTypes, highestAuthType, allianceInfo).
 */
export function aigcSwitchLock(aweme) {
    const types = Array.isArray(aweme?.authTypes) ? aweme.authTypes : [];
    const official = types.includes(1);
    const self = types.includes(2);
    if (types.includes(3) || types.includes(4)) return '合作达人抖音号不支持启用AIGC动态创意';
    if (official && aweme?.highestAuthType !== HIGHEST_ACCOUNT_AUTH_AND_CREATE) return '政媒号暂不支持启用AIGC动态创意';
    if (!official && !self && aweme?.allianceInfo?.isAllianceTalent === true) return '联盟达人抖音号不支持启用AIGC动态创意';
    return null;
}

/**
 * The form model: every value an update transformer reads.
 * @param {object} facts   edit-form-detail.mjs formFacts
 * @param {{ aweme: object, blocks: { videos: any[], atlases: any[], grayVideos: any[], grayImages: any[] }, aigcFeature: boolean, authTypeChanged: boolean,
 *           uniMaterialUnlimited: boolean }} reads
 */
export function formModel(facts, reads) {
    const costItems = []; // BASIC: SetCostItemForUniPromProduct (module 60370 @51557) sets []; an OVERALL plan is not supported (supportReasons)
    const schedule = facts.scheduleType === SCHEDULE.FROMTIME
        ? { scheduleType: facts.scheduleType, startDate: null, endDate: null }
        : { scheduleType: facts.scheduleType, startDate: dayjsUnix(Number(facts.startTime)), endDate: dayjsUnix(Number(facts.endTime)) };
    const highest = reads.aweme?.highestAuthType;
    return {
        adId: facts.id,
        orderId: facts.orderId,
        aweme: reads.aweme,
        products: facts.goods.map((g) => ({ id: g.id, productId: g.id, channelInfo: g.channel ? { channel: g.channel } : undefined, ecpProductTagList: g.tags })),
        deepExternalAction: facts.deepExternalAction,
        costItems,
        budget: budgetYuanOf(facts.budget),
        roi: Number(facts.ecpRoi2Goal),
        schedule,
        qcpxMode: facts.qcpxMode,
        // (carry mode: a product that holds a title but no video keeps the self-selected type too — the page's own load would derive 智能优选 only and drop the title)
        materialTypes: reads.selfSelect === true && facts.creatives.some((c) => [c.videoMaterial, c.imageMaterial, c.titleMaterial].some((l) => Array.isArray(l) && l.length > 0)) ? [MATERIAL.SmartSelect, MATERIAL.SelfSelect] : materialTypesOf(facts.creatives),
        // the materials' value (module 8726 `Sk`): for a plan the stub branch of module 9741 handles (no self-selected material) only its KEYS are read. With `reads.selfSelect` (plan-edit-materials: the
        // command that carries self-selected library videos and ordinary titles — plan-materials-body.mjs) each product's value is what `Sk` makes of the saved creative: its videos and titles as models,
        // isUserEdit and hideInAweme as saved; a command may replace them through `withMaterials` (the form's own editing of the materials field)
        multiProductsCreative: Object.fromEntries(facts.creatives.map((c) => {
            if (reads.selfSelect !== true) return [c.productId, {}];
            const s = savedMaterialsOf(c, { homepage: true });
            return [c.productId, { videos: s.videos, titles: s.titles, isUserEdit: c.isUserEdit, hideInAweme: c.hideInAweme }];
        })),
        selfSelectCarried: reads.selfSelect === true,
        blocks: { videos: reads.blocks.videos, atlases: reads.blocks.atlases },
        // grayBlockVideoMaterial / grayBlockImageMaterial of the materials' value: the load (`Sk`) sets neither, so module 52809 reads its defaults []
        grayBlock: { video: [], image: [] },
        // `EnableAigcCreativeEditForUniPromProduct`: n = enableAigcCreative; when n is on, preCheckOperation's authTypeChange.hasChanged makes it false
        aigc: { shown: reads.aigcFeature === true, value: facts.enableAigcCreative && reads.authTypeChanged === true ? false : facts.enableAigcCreative },
        starCreative: highest === HIGHEST_ACCOUNT_AUTH_AND_CREATE && costItems.includes(COST_ITEM_STAR_MATERIAL),
        name: facts.name,
        uniMaterialUnlimited: reads.uniMaterialUnlimited === true,
    };
}

// ---------------------------------------------------------------------------------------------------------------------
// One function per update transformer, in the order the page runs them. Each returns { transformer, at, data } (data undefined: the transformer added
// nothing — skipped because its field is display "none", or it returned nothing).

/** Module 9741 (index~98 @61550): createMultiProductsCreative, one element per product of the product field. Only the stub branch is copied (see the header). */
export function multiProductsCreativeOf(model) {
    const selfSelect = model.materialTypes.includes(MATERIAL.SelfSelect);
    const { userId, nickName } = tsOf(model.aweme || {});
    const keys = Object.keys(model.multiProductsCreative || {});
    return model.products.map((e) => {
        const d = e.productId;
        const blocked = (model.blocks.videos || []).filter((v) => v?.productId === d);
        if (blocked.length) throw new Error('multiProductsCreativeOf: excluded videos need module 89841 `vk`, which is not copied (the plan is not supported)');
        const p = [...blocked, ...model.grayBlock.video];
        const g = [...(model.blocks.atlases || []).filter((v) => v?.productId === d).map((v) => ({ awemeItemId: v?.awemeItemId, imageMode: v?.imageMode })), ...model.grayBlock.image];
        if (!keys.includes(d) || !selfSelect) {
            return { createCreativeInfo: { blockVideoMaterial: p, blockImageMaterials: g, creativeSetting: { hideInAweme: true } }, productId: e.productId, isUserEdit: false, deleteProductMaterials: true };
        }
        // the self-selected branch (module 9741): `K8` of the product's materials, the creative setting the state holds, deleteProductMaterials isEmpty(K8's result) — an object with its three lists is never empty
        if (model.selfSelectCarried !== true) throw new Error('multiProductsCreativeOf: the self-selected branch is carried only by a command that asks for it (reads.selfSelect): plan-edit-materials');
        const state = model.multiProductsCreative[d] ?? {};
        const material = selfSelectedOf({ videos: state.videos ?? [], titles: state.titles ?? [] });
        return { createCreativeInfo: { ...material, blockVideoMaterial: p, blockImageMaterials: g, creativeSetting: { hideInAweme: state.hideInAweme } }, productId: d, isUserEdit: state.isUserEdit, deleteProductMaterials: false };
    }).map((e) => {
        const { videoMaterial, imageMaterial, titleMaterial, creativeSetting, blockVideoMaterial, blockImageMaterials } = e.createCreativeInfo;
        const extra = {};
        if (model.uniMaterialUnlimited) extra.deleteProductMaterials = e.deleteProductMaterials;
        return {
            productId: e.productId, isUserEdit: e.isUserEdit, ...extra,
            createCreativeInfo: {
                creativeType: 2,
                creativeSetting: { iesCoreUserId: userId, creativeSource: nickName, hideInAweme: creativeSetting.hideInAweme },
                proceduralCreative: { videoMaterial, imageMaterial, titleMaterial, blockVideoMaterial, blockImageMaterials },
            },
        };
    });
}

const upd = (adUpdateInfo) => ({ orderInfo: { adUpdateInfo } });

/** The fragments of the body, in the page's order (form-level first, then the fields in layout order). */
export function fragmentsOf(model) {
    const ts = tsOf(model.aweme);
    const productMaps = () => {
        const tags = {};
        const channels = {};
        for (const e of model.products) {
            if (e?.channelInfo) channels[e.id] = e?.channelInfo?.channel;
            if (e.ecpProductTagList && e.ecpProductTagList?.length) tags[e.id] = e.ecpProductTagList;
        }
        return { orderInfo: { productChannelMap: channels, productTagsMap: tags } };
    };
    const name = (model.name || '').trim();
    const v = model.schedule;
    return [
        { transformer: 'uni-product-update-order', at: 'index~107 @35544 (module 56549)', data: compactTop({ adId: model.adId, orderId: model.orderId, orderInfo: { creativeSetting: { iesCoreUserId: ts.userId } }, boundUserID: ts.userId }) },
        { transformer: 'AwemeInfoTransformer (update)', at: 'index~101 @23456 (module 26298)', data: { boundUserID: model.aweme?.userId } },
        { transformer: 'UpdateOrder (product)', at: 'index~94 @41592 (module 82355)', data: productMaps() },
        { transformer: 'DeepExternalActionUpdateOrderForUniPromProduct', at: 'index~102 @7072 (module 96645)', data: upd({ deepExternalAction: model.deepExternalAction }) },
        { transformer: 'SmartBidTypeUpdateForUniPromProduct', at: 'index~103 @69795 (module 71826)', data: {} },
        { transformer: 'UpdateOrderForUniPromProduct (overallROICostItems)', at: 'index~102 @52851 (module 60370)', data: upd({ overallROICostItems: model.costItems.sort((a, b) => a - b) || [] }) },
        { transformer: 'UpdateOrder (budget)', at: 'index~95 @8375 (module 36520)', data: upd({ budget: budgetTextOf(model.budget) }) },
        { transformer: 'EstimateUpdateForUniPromProduct', at: 'index~102 @39470 (module 38227)', data: undefined, skipped: 'its field is display "none" for a plan that is not 放量 (VisibleForUniPromProduct, index~102 @35666)' },
        { transformer: 'UpdateOrder (roi2 goal)', at: 'index~103 @35867 (module 1834)', data: upd({ ecpRoi2Goal: Number(model.roi) }) },
        { transformer: 'UpdateOrder (schedule)', at: 'index~104 @9258 (module 1071)', data: upd({ scheduleType: v.scheduleType, startTime: v?.startDate ? String(v.startDate) : undefined, endTime: v?.endDate ? String(v.endDate) : undefined }) },
        { transformer: 'QcpxUpdateOrder', at: 'index~95 @24688 (module 86302)', data: upd({ QCPXMode: model.qcpxMode }) },
        { transformer: 'MaterialTypeUpdateForUniPromProduct', at: 'index~98 @8396 (module 96751)', data: upd({ uniPromDeleteAllMaterials: !model.materialTypes.includes(MATERIAL.SelfSelect) }) },
        { transformer: 'UpdateForUniPromProduct (excluded materials)', at: 'index~96 @38464 (module 17098)', data: undefined, skipped: 'it returns nothing; the lists are read by the materials\' transformer' },
        { transformer: 'UpdateForUniPromProduct (MultiMaterialInfo)', at: 'index~99 @5686 (module 52809) → module 9741', data: { orderInfo: { createMultiProductsCreative: multiProductsCreativeOf(model) } } },
        model.aigc.shown
            ? { transformer: 'EnableAigcCreativeUpdateOrderForUniPromProduct', at: 'index~96 @64931 (module 93653)', data: upd({ enableAigcCreative: model.aigc.value }) }
            : { transformer: 'EnableAigcCreativeUpdateOrderForUniPromProduct', at: 'index~96 @64931 (module 93653)', data: undefined, skipped: 'its field is display "none": the account\'s A/B parameter qianchuan-product-roi2-aigc-default-open is not version 1' },
        { transformer: 'UpdateOrder (star creative)', at: 'index~97 @11137 (module 63352)', data: upd({ enableStarCreative: model.starCreative }) },
        { transformer: 'OrderNameUpdateOrder', at: 'index~95 @19357 (module 99359)', data: name ? { adName: name } : undefined },
    ];
}

/** The whole update body for a model: the fragments lodash-merged in order into one object (the engine's `mergeAll`). */
export function buildUpdateBody(model) {
    const fragments = fragmentsOf(model);
    const body = {};
    for (const f of fragments) lodashMerge(body, f.data);
    return { body, fragments };
}

/** The body as JSON would carry it (undefined values gone): what is sent and what is compared. */
export const asSent = (body) => JSON.parse(JSON.stringify(body));

// ---------------------------------------------------------------------------------------------------------------------
// What is supported, and what the page's own form would change by itself

/**
 * Why the plan's form cannot be built here (empty: it can): a kind of plan whose builder branch is not copied, or a value the page's form would handle in a
 * way this file does not reproduce. Each reason names the field and the page's code.
 */
export function supportReasons(facts, reads, { selfSelect = false } = {}) {
    const reasons = [];
    const carriesSelfSelect = selfSelect === true || reads?.selfSelect === true;
    if (facts.marGoal !== MAR_GOAL_PRODUCT) reasons.push(`the plan is not a 推商品 plan (marGoal ${facts.marGoal}): this is the 推商品 edit form (/uni-creation/product); a 推直播间 plan has another form, which is not copied`);
    if (facts.smartBidType !== BID_CUSTOM) {
        reasons.push(`the plan is not 控成本 (smartBidType ${facts.smartBidType}): for 放量 the form sends the 权益预估 the platform estimates at edit time (module 38227 \`EstimateUpdateForUniPromProduct\`, get-suggested-estimate) and orderInfo.deliveryExtra, which are not built here — the page itself offers its edit form for a 放量 商品自选 plan, and on 2026-10-09 the account's 放量 plan read operation.editOperation as allowed, so this refusal is a gap of this tool (that form path was never built), not a recorded rule of the platform`);
    }
    if (facts.adlabScene === 1) reasons.push('the plan is a 乘方 plan (adlabScene 1): the plan table edits it on the overall-product page (uni-pmc index~144 @13786 `_`), whose form this 全域 builder does not copy (a 乘方 plan takes the 乘方 branch, edit-overall-write.mjs, before it gets here)');
    if (facts.isUniPromShop) reasons.push('the plan is a 全店托管 plan (autoManageCmd.isUniPromShop true): its form is the whole-shop form, not the 推商品 one copied here');
    if (facts.uniPromShopId !== null) {
        reasons.push('the plan is a 全店托管 plan (adDetailInfo.uniPromShopId is set): the edit page answers it with the dialog 系统提示 "请求失败，管理全店托管请前往投放管理页面" and sends the operator to the 投放管理 page instead of letting the form be saved (index~105 @33195, module 42275); this tool does not rebuild a form the page does not let anybody save');
    }
    if (facts.scheduleType !== SCHEDULE.FROMTIME && facts.scheduleType !== SCHEDULE.STARTEND) {
        reasons.push(`the plan's schedule type is ${facts.scheduleType}, neither 1 (long-term) nor 2 (dates): the form's schedule field sends no weekSchedule, and this tool does not write a plan it cannot round-trip`);
    }
    if (facts.overallRoiCostItems.length > 0) {
        reasons.push(`the plan has 综合营销 cost items (overallRoiCostItems: ${facts.overallRoiCostItems.length}): its 成本优化范围 is OVERALL, for which the form derives the items from whitelist flags (module 60370 \`SetCostItemForUniPromProduct\`) and the star-creative and ROI-suggestion reactions take other branches — not copied`);
    }
    const withMaterials = facts.creatives.filter((c) => [c.videoMaterial, c.imageMaterial, c.titleMaterial].some((l) => Array.isArray(l) && l.length > 0));
    if (carriesSelfSelect) {
        // plan-edit-materials carries library videos, 抖音号主页视频 and ordinary titles (plan-materials-body.mjs): the creatives whose saved materials are of another kind are refused, each with what it holds
        for (const c of facts.creatives) {
            const held = savedMaterialsOf(c, { homepage: true });
            if (held.unsupported.length) reasons.push(`the creative of product ${c.productId} holds self-selected materials this tool does not carry: ${held.unsupported.join('; ')}`);
        }
    } else if (withMaterials.length) {
        reasons.push(`${withMaterials.length} product creative(s) carry self-selected materials or titles (${withMaterials.map((c) => c.productId).join(', ')}): the form loads them through module 8726 \`Sk\` (per-video reads) and sends them through module 89841 \`K8\`, neither copied; a title alone would be DROPPED by the form (its material type is then 智能优选 only and it sends uniPromDeleteAllMaterials true)`);
    }
    const b = reads?.blocks;
    if (b && (b.videos.length || b.atlases.length || b.grayVideos.length || b.grayImages.length)) {
        reasons.push(`the plan has excluded materials (blockVideoMaterial: ${b.videos.length} video(s), ${b.atlases.length} image set(s), ${b.grayVideos.length + b.grayImages.length} gray-excluded): the form converts them with module 14037 \`zZ\` / \`PP\`, 10972 \`E6\` and 89841 \`vk\`, not copied`);
    }
    if (facts.boundUserIds.length !== 1) reasons.push(`the plan names ${facts.boundUserIds.length} 抖音号 (boundUser): the 推商品 form reads exactly one (boundUser[0])`);
    if (facts.goods.length === 0) reasons.push('the plan lists no product (goodsInfos is empty): the form\'s product validator refuses to save it ("请添加商品")');
    // the dialog's gray flag is the 抖音号 row's (`r = <the aweme field's value> || {}`, `!r.authorPureBlockHitGray`), not adDetail's own flag of the same name
    if (facts.deepExternalAction === LIVE_PAY_ROI && reads?.pureroiFullCutSwitch === true && reads?.aweme?.authorPureBlockHitGray !== true) {
        reasons.push('the plan\'s goal is 整体支付ROI, the account has pureroi_full_cut_switch and the 抖音号 row does not say authorPureBlockHitGray: the form opens its 净成交 upgrade dialog on load (index~102 @15587 `ShowPureFullcutModalForUniPromProduct`, which cannot be closed: it changes the goal or leaves the page) — not reproduced');
    }
    reasons.push(...formValidatorReasons(facts));
    return reasons;
}

// ---------------------------------------------------------------------------------------------------------------------
// The page's own validators, replayed on the plan as it is

/** The words of the ROI goal's range check (module 28184: `支持范围：0.01 ~ ${R(1e4)}，最多两位小数`, R = toLocaleString("en-US")). */
const ROI_RANGE_WORDS = '支持范围：0.01 ~ 10,000，最多两位小数';

/**
 * The page's emoji test (`jW`, index~104 module 19814: its bundled emoji-regex, index~88 module 72820). create-body.mjs EMOJI approximates it with Unicode properties; compared
 * with that regex over every code point (alone, with the emoji selector, keycaps, flags, modifier and joiner sequences) it differs in two ways: nine emoji-modifier bases the page
 * matches bare (the hand, the weight lifter, the detective …: added here), and 154 emoji of Unicode 14 and later that the page's older regex does not know but EMOJI does (a name
 * with one is refused here although the page would let it pass: conservative, and no name the page itself accepted had to).
 */
const PAGE_EMOJI = new RegExp(`${EMOJI.source}|[\\u261d\\u26f9\\u270c\\u270d\\u{1f3cb}\\u{1f3cc}\\u{1f574}\\u{1f575}\\u{1f590}]`, 'u');

/**
 * The page's number-text check (module 50652 `v`, module 28184 `p`): '' when the text passes, else the page's message. At most `places` decimals;
 * `tooManyDecimals` is the message that field gives (the budget's and the ROI goal's differ by a word).
 */
function numberTextProblem(text, places, tooManyDecimals) {
    if (!text) return '';
    if (Number.isNaN(Number(text))) return '仅支持输入数字';
    if (/^-?0([0-9])+(.[0-9]{1,2})?$/.test(text)) return '不能以0开头，请正确输入';
    if (!new RegExp(`^-?([0-9])+(.[0-9]{1,${places}})?$`).test(text)) return tooManyDecimals;
    return '';
}

/**
 * What the form's validators would say to the plan as it is — the ones that need no other request: the name (module 99359 `OrderNameValidator`: `nI` weight 0 is empty, more
 * than 100 too long, an emoji refused), the day budget (module 50652 `BudgetValidatorForUniPromProduct`: the number text with at most two decimals, then the range of the
 * page's DEFAULT bounds 300 ~ 999,999,999.99 yuan for 控成本, 30 ~ the same for 放量 — the page replaces them with the platform's own suggestion (budgetMin / budgetMax of
 * get-suggested-budget) when it has one, which is not read here) and the ROI goal of a 控成本 plan (modules 28184 / 46374: the number text, then 0.01 ~ 10,000). The page
 * runs every validator on submit, edited or not, and refuses to save: an unchanged field that fails is a form nobody can save. Messages are the page's words; no value is printed.
 */
export function formValidatorReasons(facts) {
    const reasons = [];
    const weight = nameWeight(facts.name);
    const name = [];
    if (weight === 0) name.push('请输入计划名称');
    else if (weight > 100) name.push('计划名称长度不超过50个字，请正确输入');
    if (PAGE_EMOJI.test(facts.name)) name.push('禁止输入emoji表情');
    if (name.length) reasons.push(`the plan's name fails the edit form's own validator (module 99359 OrderNameValidator, run on submit): ${name.join('；')}`);
    const limit = facts.smartBidType === BID_NO_BID ? BUDGET_LIMITS.nobid : BUDGET_LIMITS.custom;
    const yuan = budgetYuanOf(facts.budget);
    const budgetText = yuan === undefined ? '' : String(yuan);
    let budget = numberTextProblem(budgetText, 2, '仅支持最多2位小数');
    if (!budget) {
        const cents = currency(budgetText, 2).intValue;
        if (cents < currency(limit.min, 2).intValue || cents > currency(limit.max, 2).intValue) budget = `预算不少于${limit.min}元，不超过${Number(limit.max).toLocaleString('en-US')}元，请正确输入`;
    }
    if (budget) reasons.push(`the plan's day budget fails the edit form's own validator (module 50652 BudgetValidatorForUniPromProduct, run on submit, against the page's default bounds): ${budget}`);
    if (facts.smartBidType === BID_CUSTOM && facts.ecpRoi2Goal !== null) {
        // The words follow the deep goal, as the page's two chains do. 净成交ROI (576, the usual goal): `uO` (module 28184) answers a text with too many decimals and a value out
        // of 0.01 ~ 10,000 alike with the range words, and the 推商品 form's validator (module 46374 `R`) adds its own words above 10000. Any other goal (整体支付ROI): `g` checks
        // the RANGE first — on the text parsed by currency.js at precision 2, which rounds a third decimal away — and only then the number text, with its own words.
        const roiText = String(facts.ecpRoi2Goal).trim();
        const textProblem = numberTextProblem(roiText, 2, '最多2位小数');
        const cents = currency(roiText, 2).intValue;
        const outOfRange = cents < currency(String(ROI_LIMITS.min), 2).intValue || cents > currency(String(ROI_LIMITS.max), 2).intValue;
        const roi = [];
        if (facts.deepExternalAction === PURE_PAY_ROI) {
            if (facts.ecpRoi2Goal > ROI_LIMITS.max) roi.push('为保障你的投放效果，ROI目标不得高于10000');
            if (textProblem || outOfRange) roi.push(ROI_RANGE_WORDS);
        } else if (outOfRange) roi.push(ROI_RANGE_WORDS);
        else if (textProblem) roi.push(textProblem);
        if (roi.length) reasons.push(`the plan's ROI goal fails the edit form's own validator (modules 28184 / 46374, run on submit): ${roi.join('；')}`);
    }
    return reasons;
}

/** Canonical digits: a string of digits without leading zeros (null for anything else). */
const digits = (v) => (typeof v === 'string' && /^\d+$/.test(v) ? v.replace(/^0+(?=\d)/, '') : typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? String(v) : null);

/**
 * Where the UNCHANGED round trip — the body the page's form sends when the operator changes nothing — would change what the plan holds: the form normalizes
 * some values on its own (a trimmed name, the star creative switched off for a BASIC plan, AIGC switched off after an authorization change, hideInAweme
 * true for every 智能优选 creative, the 抖音号's current nickname as creativeSource …). Each entry names the field, never its value. This tool refuses a write
 * whose unchanged round trip would change anything: the caller asked for one change, not for the form's own.
 */
export function roundTripDrift(facts, body) {
    const sent = asSent(body);
    const u = sent.orderInfo?.adUpdateInfo ?? {};
    const drift = [];
    if ((sent.adName ?? '') !== facts.name) drift.push('name (the form sends it trimmed, and an empty name not at all)');
    if (u.budget !== digits(facts.budget)) drift.push('budget (the form\'s yuan round trip, currency.js precision 5, does not give the same text back)');
    if (u.ecpRoi2Goal !== facts.ecpRoi2Goal) drift.push('ecpRoi2Goal (Number() of what the plan holds)');
    if (facts.scheduleType === SCHEDULE.STARTEND) {
        if (u.startTime !== digits(facts.startTime)) drift.push('startTime (dayjs.unix round trip)');
        if (u.endTime !== digits(facts.endTime)) drift.push('endTime (dayjs.unix round trip)');
    }
    if (Object.hasOwn(u, 'enableAigcCreative') && u.enableAigcCreative !== facts.enableAigcCreative) {
        drift.push('autoManageCmd.enableAigcCreative (the form switches AIGC off on load when preCheckOperation says the 抖音号\'s authorization type changed)');
    }
    if (u.enableStarCreative !== facts.enableStarCreative) drift.push('autoManageCmd.enableStarCreative (the form sets it from the 抖音号\'s highest authorization and the cost items: false for a plan without the StarMaterial item)');
    if (JSON.stringify(u.overallROICostItems ?? null) !== JSON.stringify(facts.overallRoiCostItems)) drift.push('overallRoiCostItems');
    if (sent.boundUserID !== facts.boundUserIds[0]) drift.push('boundUser (the form sends the 抖音号 the by-id read answers)');
    if (facts.planCreativeUserId !== null && sent.orderInfo?.creativeSetting?.iesCoreUserId !== facts.planCreativeUserId) drift.push('creativeSetting.iesCoreUserId');
    const byProduct = new Map(facts.creatives.map((c) => [c.productId, c]));
    const sentCreatives = sent.orderInfo?.createMultiProductsCreative ?? [];
    const goods = new Set(facts.goods.map((g) => g.id));
    const unmatched = facts.creatives.filter((c) => !goods.has(c.productId)).map((c) => c.productId);
    if (unmatched.length) drift.push(`createMultiProductsCreative of product(s) the plan does not list in goodsInfos (${unmatched.join(', ')}): the form builds the creatives from the product list and would drop them`);
    for (const c of sentCreatives) {
        const had = byProduct.get(c.productId);
        if (!had) { drift.push(`createMultiProductsCreative[productId=${c.productId}] (the plan holds no creative for this product: the form would add one)`); continue; }
        const s = c.createCreativeInfo.creativeSetting;
        const fields = [];
        if (had.isUserEdit !== c.isUserEdit) fields.push('isUserEdit');
        if (had.creativeType !== c.createCreativeInfo.creativeType) fields.push('creativeType');
        if (had.hideInAweme !== s.hideInAweme) fields.push('creativeSetting.hideInAweme');
        if (had.iesCoreUserId !== s.iesCoreUserId) fields.push('creativeSetting.iesCoreUserId');
        if (had.creativeSource !== s.creativeSource) fields.push('creativeSetting.creativeSource (the 抖音号\'s current nickname)');
        if (fields.length) drift.push(`createMultiProductsCreative[productId=${c.productId}]: ${fields.join(', ')}`);
    }
    return drift;
}

// ---------------------------------------------------------------------------------------------------------------------
// Key paths: the difference between two bodies (the preview) and between two adDetail answers (the read-back), names only

/** Arrays whose elements are matched by a key instead of their index (an added or removed product must not shift every other element). */
const KEYED = Object.freeze({
    'orderInfo.createMultiProductsCreative': 'productId',
    goodsInfos: 'id',
    'adDetailInfo.createMultiProductsCreative': 'productId',
    boundUser: 'id',
});

/** Every leaf of `value` as `path → JSON text`, arrays of KEYED paths by their key (when every element has a distinct one), others by index. */
export function flattenPaths(value, path = '', out = new Map()) {
    if (Array.isArray(value)) {
        if (value.length === 0) { out.set(path, '[]'); return out; }
        const key = KEYED[path];
        const ids = key ? value.map((v) => (isObject(v) && (typeof v[key] === 'string' || typeof v[key] === 'number') ? String(v[key]) : null)) : null;
        if (ids && ids.every((x) => x !== null) && new Set(ids).size === ids.length) value.forEach((v, i) => flattenPaths(v, `${path}[${key}=${ids[i]}]`, out));
        else value.forEach((v, i) => flattenPaths(v, `${path}[${i}]`, out));
        return out;
    }
    if (isObject(value)) {
        const keys = Object.keys(value);
        if (keys.length === 0) { out.set(path, '{}'); return out; }
        for (const k of keys) flattenPaths(value[k], path ? `${path}.${k}` : k, out);
        return out;
    }
    out.set(path, value === undefined ? 'undefined' : JSON.stringify(value));
    return out;
}

/** The key paths where two flattened values differ (added, removed or changed), sorted. */
export function changedPaths(before, after) {
    const out = [];
    for (const [k, v] of before) if (!after.has(k) || after.get(k) !== v) out.push(k);
    for (const k of after.keys()) if (!before.has(k)) out.push(k);
    return [...new Set(out)].sort();
}

/** Whether `path` is `prefix` or lies under it (`prefix.` or `prefix[`). */
export const under = (path, prefix) => path === prefix || path.startsWith(`${prefix}.`) || path.startsWith(`${prefix}[`);

/**
 * The difference between the unchanged round trip and the body with the intended change, as key paths (no values), checked against the intended prefixes:
 * every changed path must lie under one of `intended` (or be one of `exact`), and every prefix of `required` must be touched. `problems` is empty when the
 * body differs from the unchanged form in exactly the intended places.
 */
export function bodyDifference(unchanged, changed, { intended, required = intended, exact = [] }) {
    const paths = changedPaths(flattenPaths(asSent(unchanged)), flattenPaths(asSent(changed)));
    // `exact`: container paths that may change only as themselves (an empty map's "{}" leaf that appears or goes when its first key comes or its last one goes)
    const stray = paths.filter((p) => !intended.some((pre) => under(p, pre)) && !exact.includes(p));
    const untouched = required.filter((pre) => !paths.some((p) => under(p, pre)));
    const problems = [
        ...(stray.length ? [`the body also differs from the unchanged form at ${stray.slice(0, 20).join(', ')}${stray.length > 20 ? ` (and ${stray.length - 20} more)` : ''}`] : []),
        ...(untouched.length ? [`the intended change does not reach ${untouched.join(', ')}`] : []),
    ];
    // what a reader sees: the intended prefixes that changed, each once
    const shown = intended.filter((pre) => paths.some((p) => under(p, pre)));
    return { paths, shown, problems };
}

/**
 * The fields of an adDetail answer that change BY THEMSELVES — on any write, or with the platform's own state — and so are not held against a write in the
 * read-back. Each with the reason. Everything else of the answer is compared, path by path.
 */
export const SELF_CHANGING = Object.freeze([
    { pattern: /^adDetailInfo\.modifyTime$/, why: 'the platform stamps the time of every change' },
    { pattern: /^adDetailInfo\.adDelivery(Type|Name)$/, why: 'the delivery state folds in review, schedule, budget and the switch: an edit may send the plan to review' },
    { pattern: /^adDetailInfo\.operation(\.|$)/, why: 'the platform\'s permission flags follow the plan\'s state (a plan in review reads other flags)' },
    { pattern: /^adDetailInfo\.roi2EffectiveDelivery$/, why: 'the delivery diagnosis tag, computed by the platform' },
    { pattern: /^adDetailInfo\.compensateStatusInfo(\.|$)/, why: 'the ROI-guarantee compensation status, computed by the platform' },
    { pattern: /^adDetailInfo\.(adDeliveryHints|adLimits)(\.|\[|$)/, why: 'the platform\'s notices for the plan' },
    { pattern: /^adDetailInfo\.smartShippingInsuranceCalStatus$/, why: 'a calculation status of the platform' },
    { pattern: /^adDetailInfo\.compensationConvert$/, why: 'the compensation the platform computes for the plan' },
    { pattern: /^adDetailInfo\.campaignInfo\.campaignStatusType$/, why: 'the delivery state of the plan\'s ad group, kept by the platform' },
    { pattern: /^adDetailInfo\.(hasRebateRedPacket|hitPureOrderPayActivity|hitRefundUpgradeActivity)$/, why: 'the platform\'s activity enrolment flags for the account, not settings of the plan' },
    { pattern: /^adDetailInfo\.(authorHitPureOrderPayGray|authorPureBlockHitGray)$/, why: 'the platform\'s gray-release flags for the 抖音号, not settings of the plan' },
    // the product's own facts are the shop's and the platform's; the channel binding is not: the body writes it (productChannelMap), so a change nobody asked for is held against the write
    { pattern: /^goodsInfos\[id=[^\]]+\]\.(?!id$|channel(\.|$))/, why: 'facts of the product the shop and the platform keep (price, stock, sales, comments, tags, images, audit and recommendation flags), not settings of the plan; the set of products and each product\'s channel binding are compared' },
    { pattern: /^goodsInfos\[\d+\]\.(?!id$|channel(\.|$))/, why: 'facts of the product (as above)' },
    { pattern: /^boundUser\[id=[^\]]+\]\.(?!id$)/, why: 'the 抖音号\'s profile (name, avatar, flags), not a setting of the plan; its id is compared' },
    { pattern: /^userInfoMap\.[^.]+\.(?!id$)/, why: 'the 抖音号 profiles (as above)' },
    { pattern: /^roomInfos\[\d+\]\.(?!anchor\.id$)/, why: 'the live room\'s profile, not a setting of the plan; its anchor id is compared' },
    { pattern: /^formatAdDetailInfo(\.|$)/, why: 'display texts derived from the other fields' },
    // the signed addresses of a saved self-selected video (plan-edit-materials): the platform signs the cover's webUrl and the file's address anew on every read — seen live 2026-10-15: two reads of one plan, minutes
    // apart, differed in these two paths and nowhere else (the second change of the first real run was refused as "the plan changed after it was read" until they were set aside). The cover's webUri, the Vid and the ids are compared.
    { pattern: /^adDetailInfo\.createMultiProductsCreative\[[^\]]*\]\.createCreativeInfo\.proceduralCreative\.videoMaterial\[\d+\]\.(coverImage\.webUrl|playResource\.urlList\[\d+\])$/, why: 'the signed address of a saved video\'s cover or file: the platform signs it anew on every read' },
]);

/** Why a path changes by itself, or null when it is a setting. */
export function selfChangingWhy(path) {
    const hit = SELF_CHANGING.find((s) => s.pattern.test(path));
    return hit ? hit.why : null;
}

/**
 * The keys of an adDetail answer the platform ADDS by itself after a plan's first whole-plan update — derived fields, not settings — each with the shape it was seen in and the
 * reason. Seen live on 2026-10-09 (docs/VALIDATION.md section 35, plan-edit-qcpx --to on: the first whole-plan update that ever reached the platform): after the FIRST update of a
 * plan the detail carried these two keys, which it had not had before, and kept them, unchanged, in every later read (the read-back called that a side effect). One plan, one
 * observation: why the platform adds them, and whether it does so for every plan, is not known.
 * They are set aside ONLY as keys that APPEARED (the read before the write did not have them) and in the shape seen: a key that was there before and changed, one that went, and one
 * of another shape (a list with something in it where an empty one was seen, text that is not digits where a count was) is a setting that moved, and stays unexpected. Nothing else
 * is declared: a key nobody has seen the platform add is judged as a key that appeared (judgeDetailChange `newKeys`, and the read-back's wait for it to go again).
 * NOT CONFIRMED in this repository (the record of that run is outside it): section 35 names the keys without a prefix and calls the count "a string of digits" without saying whether the
 * text was quoted. The prefix `adDetailInfo.` is inferred (creativeSetting exists at plan level only under adDetailInfo; the count is declared beside it). The count is accepted as quoted
 * digits AND as a whole number, so that either way the first live case is settled: quoted digits are the likelier shape — the platform writes its other counts as text (the audience
 * estimate's crowdCoverTotal, the custom crowds' coverNum, orderKeywordInfo.wordCount) — but nothing here says that this key is quoted. The next real run settles both:
 * readBack.derived must list the two paths; a declared key that shows in readBack.unexpected instead has another path or another shape — correct the declaration (path, accepts) and the
 * tests that pin it.
 */
export const PLATFORM_DERIVED = Object.freeze([
    {
        path: 'adDetailInfo.audienceCoverageCount',
        shape: 'digits only (quoted text or a whole number)',
        accepts: (leaf) => /^(?:"\d+"|\d+)$/.test(leaf),
        why: 'treated as a field the platform derives, not a setting the write chose: by its name the audience coverage, a count the platform works out (what it counts was not read); it appeared in the plan\'s detail with the plan\'s first whole-plan update, as digits, and stayed unchanged in every later read (docs/VALIDATION.md section 35)',
    },
    {
        path: 'adDetailInfo.creativeSetting.creativeKeywords',
        shape: 'an empty list',
        accepts: (leaf) => leaf === '[]',
        why: 'the plan-level creative setting\'s keyword list: it appeared in the plan\'s detail as an EMPTY list with the plan\'s first whole-plan update and stayed so in every later read (docs/VALIDATION.md section 35); an empty list sets nothing, a list with keywords in it would be a setting and stays unexpected',
    },
]);

/** The declaration that sets `path` aside as a key the platform derived, or null: `leaf` is the flattened text of the key's value, which must have the shape that was seen. Whether the key APPEARED is the caller's test. */
export function derivedDeclaration(path, leaf) {
    return PLATFORM_DERIVED.find((d) => d.path === path && d.accepts(leaf)) ?? null;
}

/** The reason a path is declared derived (in whatever shape), or null. */
export function derivedWhy(path) {
    return PLATFORM_DERIVED.find((d) => d.path === path)?.why ?? null;
}

/**
 * How a changed path came about, from the two flattened answers (flattenPaths): 'appeared' — the key was not there before, neither as a leaf nor with anything under it; 'filled' —
 * it was there as an EMPTY object or list (a `{}` or `[]` leaf, which goes when its first member arrives) and now holds members; 'other' — a value that changed, a key that went,
 * a container that emptied. The first two are NEW keys: nothing that was there has changed, something has been added.
 */
export function keyChange(path, before, after) {
    const had = before.has(path);
    const has = after.has(path);
    if (!had && has) {
        for (const k of before.keys()) if (under(k, path)) return 'other';
        return 'appeared';
    }
    if (had && !has && (before.get(path) === '{}' || before.get(path) === '[]')) {
        for (const k of after.keys()) if (k !== path && under(k, path)) return 'filled';
    }
    return 'other';
}

/**
 * The read-back's judgement of two adDetail answers (their `data`): every changed path, split into the intended ones (under a prefix of `intended`, or equal to one of `exact`),
 * the ones that change by themselves (SELF_CHANGING), the keys the platform derived (PLATFORM_DERIVED, only as keys that appeared) and the rest — `unexpected`, which make the
 * verdict not a success. `newKeys` are the unexpected paths that are keys which APPEARED (keyChange): when they are ALL the unexpected paths nothing that was there has changed,
 * and a later read may no longer have them. Names only, never values.
 */
export function judgeDetailChange(beforeData, afterData, intended, exact = []) {
    const before = flattenPaths(beforeData);
    const after = flattenPaths(afterData);
    const out = { intended: [], selfChanging: [], derived: [], unexpected: [], newKeys: [] };
    for (const p of changedPaths(before, after)) {
        if (intended.some((pre) => under(p, pre)) || exact.includes(p)) out.intended.push(p);
        else if (selfChangingWhy(p) !== null) out.selfChanging.push(p);
        else {
            const how = keyChange(p, before, after);
            if (how === 'appeared' && derivedDeclaration(p, after.get(p)) !== null) out.derived.push(p);
            else {
                out.unexpected.push(p);
                if (how !== 'other') out.newKeys.push(p);
            }
        }
    }
    return out;
}

/** Whether a judgement's unexpected paths are ALL keys that appeared (and there is at least one): the only case in which the read-back reads again before it judges. */
export const onlyNewKeys = (judged) => judged.unexpected.length > 0 && judged.newKeys.length === judged.unexpected.length;

/**
 * A fingerprint of the compared settings of an adDetail `data` (everything but the self-changing paths, the prefixes of `exclude` and the paths of `exact`): equal
 * settings, equal text; a digest,
 * so that a result never shows a value through it. The count of compared leaves leads, so a vanished field reads differently even before the digest.
 */
export function settingsFingerprint(data, exclude = [], exact = []) {
    const flat = flattenPaths(data);
    const kept = [...flat].filter(([p]) => selfChangingWhy(p) === null && !exclude.some((pre) => under(p, pre)) && !exact.includes(p)).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `${kept.length}:${crypto.createHash('sha256').update(JSON.stringify(kept)).digest('hex').slice(0, 16)}`;
}
