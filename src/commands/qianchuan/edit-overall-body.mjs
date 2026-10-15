// The body of the 千川 whole-plan UPDATE request (POST /ad/api/creation/v1/ad/update) for a 商品乘方 plan on the MULTI-抖音号 edit form, built the way that page builds it from the plan's
// adDetailSectional answer, and the checks that keep a whole-form write from changing what the caller did not ask for. Not a command: it exports no `run`. Pure: no browser, no network (the
// reads that feed it are edit-overall-detail.mjs and edit-overall-reads.mjs).
// BUILT OFFLINE from the saved page code, NOT RUN FOR REAL: no update request of this file has ever been sent to a platform, and no update request of the page's own has ever been captured (grade B).
//
// WHICH PAGE (bundle store qianchuan, app `qc/uni-creation`, read 2026-10-10 by two independent readers whose runnable sketches give byte-identical bodies on a real plan's saved detail; citations
// are "chunk @offset (module)", the chunk being index~NN.<hash>.js under `…/qc/uni-creation/static/js/`): /uni-creation/overall-product-multi?adId=<id>&type=edit (component OverallProductMulti,
// module 41708, index~19 @50932; form module 16482, index~106 @58139-77063). On 保存 the form engine (module 35926, index~68) validates every field, then `transformerRunner.run()` collects the
// form-level transformer and the update transformers of the fields in LAYOUT ORDER (a field whose display is "none" is skipped, "hidden" still runs) and lodash-merges their outputs in that order
// (objects key by key, ARRAYS BY INDEX, an undefined source value never overwrites: create-body.mjs `lodashMerge`) into ONE object, which `updateSubmitFn` (index~95 @50773) POSTs as it is. The
// request layer (module 71176, index~69) puts aavid and gfversion in the QUERY and signs the JSON text: create-signing.mjs. In edit there is NO confirmation dialog at 保存 (index~19 @53883).
// The page never sends a partial update: every 保存 sends every key below, so a tool that changes one value sends the rest of the form as the page would, not a difference.
//
// THE FIELDS OF THE FORM, in layout order (index~106 @75460), each with what its update transformer adds to the body:
//   (form)  overall-product-roi2-update-order (index~106 @74269, module 16482): cA({ adId, orderId, orderInfo: { adUpdateInfo: { adlabScene: 1 } } }) — `cA` (module 38462) drops top-level undefined
//   eb 商品   UpdateOrderMultiForOverallProduct (index~94 @42331, module 82355): orderInfo.productTagsMap { [id]: ecpProductTagList } for the rows whose list is not empty — NO channel map
//   ec 素材   MultiAwemeMaterialInfoUpdateOrderMultiForOverallProduct (index~98 @27760, module 14866; the entry builder `W` @25166): orderInfo.createMultiProductsCreative (ONE entry per
//             (product, 抖音号) pair) and orderInfo.creativeSetting.hideInAweme (some entry's)
//   en 抖音号 MultiAwemeInfoUpdateOrder (index~101 @34274, module 74033): boundUserID (the distinct 抖音号 ids, products in the product list's order — `rh` @66667), orderInfo.adUpdateInfo.isMultiAwemeUID,
//             orderInfo.creativeSetting.iesCoreUserId "1"
//   P 自动拉取 AwemeAutoPullTransformer (index~101 @17826, module 18937): autoAwemeMaterial, blockAwemeUidList — only with whitelist inAutoAwemeMaterial (else the field is display "none")
//   W AIGC   EnableAigcCreativeUpdateOrderForOverallProduct (index~96 @64037, module 93653): enableAigcCreative — only when the A/B parameter qianchuan-product-roi2-aigc-default-open is version 1
//   et 星选   MultiAwemeEnableStarCreativeUpdateForOverallProduct (index~98 @14613, module 79772): enableStarCreative
//   R 深度转化 (index~102 @6491, module 7897): deepExternalAction;  e_ 成本项 (index~102 @52811, module 60370): overallROICostItems (sorted ascending);  N ROI (index~103 @35867, module 1834):
//   ecpRoi2Goal Number();  M 日预算 (index~95 @8375, module 36520): budget (currency.js, precision 5, whole 1/100000 yuan as text; NO budgetMode);  eV 投放时间 (index~104 @9258, module 1071): scheduleType,
//   startTime and endTime (absent for 长期);  e8 智能优惠券 (index~95 @24688, module 86302): QCPXMode, then smartShippingInsuranceMode / smartInstallmentMode only with their whitelists;  ep 计划名称
//   (index~95 @19357, module 99359): adName (trimmed, absent when empty).  The bid type field sends nothing in edit.
// The top-level keys come out as adId, orderId, orderInfo, boundUserID, adName; orderInfo's as adUpdateInfo, productTagsMap, createMultiProductsCreative, creativeSetting.
//
// WHAT IS SUPPORTED (everything else is refused before anything is sent, with the reason — overallSupportReasons): a 推商品 (marGoal 1) 控成本 (smartBidType 0) 乘方 plan (adlabScene 1) on the multi-抖音号
// form (isMultiAwemeUid true, not 仅投商城, 自动拉取抖音号 closed), every creative entry a manual one (awemeSource 0, a real 抖音号), no self-selected materials or titles, no excluded materials, schedule
// type 1 or 2, every 抖音号 of the plan returned by the edit fill's lookup. Not built: the conversions of materials and titles (module 89841 `K8` / `vk`, module 14866 `S`, module 14037), the
// auto-pull field and its reactions, the 星选 reaction, the 仅投商城 mode, the single-抖音号 form, a 放量 plan, a 全店托管 plan.

import crypto from 'node:crypto';
import { MAX_AWEME_PER_PRODUCT } from './create-body-overall.mjs';
import { savedMaterialsOf, selfSelectedOf } from './plan-materials-body.mjs';
import { lodashMerge } from './create-body.mjs';
import {
    MAX_PRODUCTS, asSent, budgetTextOf, budgetYuanOf, changedPaths, compactTop, dayjsUnix, derivedDeclaration, derivedWhy, formValidatorReasons, keyChange, selfChangingWhy, under,
} from './edit-form-body.mjs';

/** OverallROICostItem StarMaterial (module 67892): the cost item whose presence turns the star-creative reaction on. */
export const COST_ITEM_STAR = 1;
/** ExternalAction PurePayROI (净成交ROI, 576): the only deep conversion goal of a 乘方 plan. */
export const DEEP_PURE_PAY_ROI = 576;

const ids = (list) => [...new Set(list)].join(', ');

/**
 * The reasons the 乘方 form cannot be rebuilt for this plan (empty: it can). `facts` is edit-overall-detail.mjs overallFacts; `reads` is null (the detail alone: the read command) or what the edit page's
 * reads answered: { found: Set of the 抖音号 ids the edit fill's lookup returned, blocks: { videos, atlases, grayVideos, grayImages }, flags: the account's whitelist flags (create-reads-overall.mjs
 * overallFlagsOf) }. Each reason names the field and the page's code. Nothing is changed.
 */
export function overallSupportReasons(facts, reads, { selfSelect = false } = {}) {
    const reasons = [];
    const carriesSelfSelect = selfSelect === true || reads?.selfSelect === true;
    if (facts.marGoal !== 1) reasons.push(`the plan is not a 推商品 plan (marGoal ${facts.marGoal}): this is the 推商品 乘方 edit form (/uni-creation/overall-product-multi); a 推直播间 plan has another form, which is not copied`);
    if (facts.smartBidType !== 0) {
        reasons.push(`the plan is not 控成本 (smartBidType ${facts.smartBidType}): the 乘方 form has 控成本 only — its bid type field is the constant CUSTOM 0 and sends no smartBidType in edit (index~103 @68215 \`SmartBidTypeEditSectionalForOverallProduct\`, index~106 @71731) — `
            + 'and there is no 放量 乘方 plan; this tool builds nothing for such a plan');
    }
    if (facts.adlabScene !== 1) reasons.push(`the plan is not a 乘方 plan (adlabScene ${facts.adlabScene}): this is the 乘方 edit form (/uni-creation/overall-product-multi); the 全域 edit form is the one of plan-edit-products & co. (/uni-creation/product)`);
    if (facts.isUniPromShop) reasons.push('the plan is a 全店托管 plan (autoManageCmd.isUniPromShop true): its form is the whole-shop form, not the 乘方 one copied here');
    if (facts.uniPromShopId !== null) {
        reasons.push('the plan is a 全店托管 plan (adDetailInfo.uniPromShopId is set): the edit page answers it with the dialog 系统提示 "请求失败，管理全店托管请前往投放管理页面" and sends the operator to the 投放管理 page instead of letting the form be saved (index~105 @33195, module 42275); this tool does not rebuild a form the page does not let anybody save');
    }
    if (!facts.isMultiAwemeUid) {
        reasons.push('the plan is not on the multi-抖音号 form (adDetailInfo.isMultiAwemeUid is false): its edit page is the single-抖音号 form /uni-creation/overall-product, whose body is not built here (the multi form is the one traced, index~106 @58139-77063)');
    }
    if (facts.noAwemeUid) {
        reasons.push('the plan is a 仅投商城 plan (autoManageCmd.noAwemeUid true): the multi form sends no boundUserID and isMultiAwemeUID false for it and locks the 仅投商城 switch in edit (index~101 @33098, @34274), a mode that is not built here');
    } else if (facts.boundUserIds.length === 0) {
        reasons.push('the plan is a 仅投商城 plan (boundUser is empty and no auto-pull: the form reads that as the 仅投商城 mode, index~101 @68573-68752), a mode that is not built here');
    }
    if (facts.autoAwemeMaterial) {
        reasons.push('the plan has 自动拉取抖音号 open (adDetailInfo.autoAwemeMaterial true): the form\'s auto-pull field, its mutual-exclusion read and its reactions (index~101 @8429, @13711, @15213) are not copied');
    }
    const system = facts.creatives.filter((c) => c.awemeSource !== 0);
    if (system.length) {
        reasons.push(`${system.length === 1 ? '1 creative entry comes' : `${system.length} creative entries come`} from the auto-pull (awemeSource ${ids(system.map((c) => c.awemeSource))}) and the form keeps such entries apart from the manual ones (index~98 @19253): the entry builder is not copied for them`);
    }
    const stubs = facts.creatives.filter((c) => c.awemeUid === '0');
    if (stubs.length) {
        reasons.push(`${stubs.length === 1 ? '1 creative entry has' : `${stubs.length} creative entries have`} awemeUid "0" (a product without a 抖音号, held by the auto-pull only): the form builds a stub entry for it (index~98 @28452-28689), not copied here`);
    }
    const withMaterials = facts.creatives.filter((c) => [c.videoMaterial, c.imageMaterial, c.titleMaterial].some((l) => Array.isArray(l) && l.length > 0));
    if (carriesSelfSelect) {
        // plan-edit-materials carries library videos and ordinary titles (plan-materials-body.mjs): an entry whose saved materials are of another kind is refused, with what it holds
        for (const c of facts.creatives) {
            const held = savedMaterialsOf(c);
            if (held.unsupported.length) reasons.push(`the creative entry of pair ${c.productId}:${c.awemeUid} holds self-selected materials this tool does not carry: ${held.unsupported.join('; ')}`);
        }
    } else if (withMaterials.length) {
        reasons.push(`${withMaterials.length} creative entr${withMaterials.length === 1 ? 'y carries' : 'ies carry'} self-selected materials or titles (product ${ids(withMaterials.map((c) => c.productId))}): the form sends them through module 89841 \`K8\` and loads them through module 14866 \`S\` (per-video reads), neither copied`);
    }
    const b = reads?.blocks;
    if (b && (b.videos.length || b.atlases.length || b.grayVideos.length || b.grayImages.length)) {
        reasons.push(`the plan has excluded materials (blockVideoMaterial: ${b.videos.length} video(s), ${b.atlases.length} image set(s), ${b.grayVideos.length + b.grayImages.length} gray-excluded): the form converts them with module 14037 and echoes them per pair through module 89841 \`vk\`, not copied`);
    }
    if (facts.scheduleType !== 1 && facts.scheduleType !== 2) {
        reasons.push(`the plan's schedule type is ${facts.scheduleType}, neither 1 (long-term) nor 2 (dates): the form's schedule field sends no weekSchedule, and this tool does not write a plan it cannot round-trip`);
    }
    if (facts.deepExternalAction !== DEEP_PURE_PAY_ROI) {
        reasons.push(`the plan's deep conversion goal is not 净成交ROI (deepExternalAction ${facts.deepExternalAction}, not ${DEEP_PURE_PAY_ROI}): the 乘方 form's ROI rules and suggestion for another goal were never read`);
    }
    if (facts.overallRoiCostItems.includes(COST_ITEM_STAR)) {
        reasons.push('the plan has the cost item 星选素材 (overallRoiCostItems contains 1): the form\'s star-creative reaction (index~98 @13599, the goods\' hasRelatedStarTask and the 抖音号\'s highest authorization) and the 千川星选功能协议 dialog are not copied');
    }
    if (facts.enableStarCreative) reasons.push('the plan has the star creative on (autoManageCmd.enableStarCreative is true): the form recomputes it from the cost items and the goods (index~98 @13599, @14613), a reaction that is not copied; the body would send false');
    if (facts.brotherAdId !== null) {
        reasons.push(`the plan names a brother plan (adDetailInfo.roi2BrotherAdInfo.adId ${facts.brotherAdId}): the page's 编辑计划 modal says "本计划所选的商品和抖音号组合在全域下存在放量投放计划，该计划将被删除" for such a plan (index~101 @68814-69238; the modal in index~13 @60047, wired in index~19 @53181), `
            + 'and whether a save of the plan — even an unchanged one — makes the platform DELETE the brother 全域 放量 plan is not known; this tool does not risk another plan');
    }
    // the products and pairs the form builds from
    const listed = facts.goods.map((g) => g.id);
    if (listed.length === 0) reasons.push('the plan lists no product (goodsInfos is empty): the form\'s product validator refuses to save it ("请添加商品", RequireValidator of module 82355, index~94 @42674)');
    if (listed.length > MAX_PRODUCTS) reasons.push(`the plan lists ${listed.length} products: the form\'s picker takes at most ${MAX_PRODUCTS} (\`maxSize\`, index~106 @69676)`);
    const entryProducts = [...new Set(facts.creatives.map((c) => c.productId))];
    const unlisted = entryProducts.filter((id) => !listed.includes(id));
    if (unlisted.length) reasons.push(`the plan holds creative entries for product(s) ${unlisted.join(', ')} that goodsInfos does not list: the form builds its entries from the product list and would drop them (index~98 @21144)`);
    const bare = listed.filter((id) => !entryProducts.includes(id));
    if (bare.length) reasons.push(`product(s) ${bare.join(', ')} have no 抖音号 in the plan's creatives: the form refuses to save a product without one when the auto-pull is closed ("请为该商品选择要投放的抖音号", index~95 @69344-69561)`);
    const seen = new Set();
    const twice = [];
    for (const p of facts.pairs) {
        const key = `${p.productId}:${p.awemeUid}`;
        if (seen.has(key)) twice.push(key);
        seen.add(key);
    }
    if (twice.length) reasons.push(`the plan names the same pair twice (${[...new Set(twice)].join(', ')}): the form keeps one entry per (product, 抖音号)`);
    for (const id of entryProducts) {
        const n = new Set(facts.pairs.filter((p) => p.productId === id).map((p) => p.awemeUid)).size;
        if (n > MAX_AWEME_PER_PRODUCT) reasons.push(`the plan has ${n} 抖音号 under product ${id}: the form takes at most ${MAX_AWEME_PER_PRODUCT} per product (\`Cd\`, index~100 @63688)`);
    }
    if (reads?.found) {
        const missing = [...new Set(facts.pairs.map((p) => p.awemeUid))].filter((u) => u !== '0' && !reads.found.has(u));
        if (missing.length) {
            reasons.push(`the 抖音号 lookup (get-aweme-list-v2, action 20) does not return ${missing.length} of the plan's 抖音号 (${missing.join(', ')}): the form silently drops that pair from the body (index~101 @66854 \`qV\`: a 抖音号 the lookup does not return leaves the value, hence its pairs), `
                + 'and a whole-form request without it would delete it');
        }
    }
    if (facts.editable.allowed === false) {
        reasons.push(`the platform says this plan cannot be edited (operation.editOperation.editable false${facts.editable.reason ? `: ${facts.editable.reason}` : ', no reason given'}): the edit page shows it as 创编异常提示 and disables 保存 (index~105 @49115, module 69043)`);
    }
    const flags = reads?.flags;
    if (flags) {
        const moved = ['create_ad_migrate_product', 'Hit24PurPayROI'].filter((name) => flags[name]);
        if (moved.length) reasons.push(`the account has ${moved.join(' and ')} true: the page sends its visits to /create-ad/overall-product (index~107 @37998), an app whose code is not in the saved bundles, so the edit page of this account was never read`);
        if (flags.isHitCofundedAdWhiteList) reasons.push('the account has isHitCofundedAdWhiteList: the page adds onlyCofundedAd to the 抖音号 lookups (index~101 @44820), a parameter this tool does not know the value of');
        if (flags.inSmartShippingInsuranceWhiteList && facts.smartShippingInsuranceMode === null) {
            reasons.push('the account has inSmartShippingInsuranceWhiteList: the form then sends smartShippingInsuranceMode (index~95 @31365), whose value the plan\'s detail must show — the detail carries none, so what the plan holds is not known and sending one could change it');
        }
    }
    reasons.push(...overallValidatorReasons(facts));
    return reasons;
}

/**
 * What the form's own validators would say to the plan as it is, with the 乘方 page's citations (the 推商品 page's formValidatorReasons names its own modules, and its ROI check has a sentence — 为保障你的投放效果，
 * ROI目标不得高于10000 — that the 乘方 validator, index~103 @49314, does not have).
 */
export function overallValidatorReasons(facts) {
    return formValidatorReasons(facts).map((reason) => reason
        .replace('module 50652 BudgetValidatorForUniPromProduct', 'module 50652 BudgetValidatorForOverallProduct, index~95 @12497')
        .replace('modules 28184 / 46374', 'modules 28184 / 31988 ValidatorForOverallProduct, index~103 @49314')
        .replace('为保障你的投放效果，ROI目标不得高于10000；', ''));
}

// ---------------------------------------------------------------------------------------------------------------------
// The form's values, as the edit initializers and the ready reactions leave them (see the header). `facts` is edit-overall-detail.mjs overallFacts.

/** AuthType (module 28745): 官方 1, 自运营 2 — the 抖音号 kinds the AIGC switch needs (`go`, index~96 @67004). */
const AUTH_OFFICIAL = 1;
const AUTH_SELF = 2;
const hasOfficialOrSelf = (row) => Array.isArray(row?.authTypes) && (row.authTypes.includes(AUTH_OFFICIAL) || row.authTypes.includes(AUTH_SELF));

/** The distinct 抖音号 ids of the model's lists, products in the product list's order (`rh`, index~101 @66667). */
export function awemeIdsOf(m) {
    const out = [];
    for (const p of m.products) for (const uid of m.awemeLists.get(p.id) ?? []) if (!out.includes(uid)) out.push(uid);
    return out;
}

/** Whether some chosen 抖音号 is 官方 or 自运营 (`go`, index~96 @67004). */
export const anyOfficialOrSelf = (m) => awemeIdsOf(m).some((uid) => hasOfficialOrSelf(m.rows[uid]));

/**
 * The form model: every value an update transformer reads, as the page's initializers and ready reactions leave it.
 * @param {object} facts  edit-overall-detail.mjs overallFacts
 * @param {{ rows: object, flags: { inAutoAwemeMaterial: boolean, materialsFlag: boolean, inSmartShippingInsuranceWhiteList: boolean, inSmartInstallmentWhiteList: boolean },
 *           aigcFeature: boolean, authTypeChanged: boolean|null }} reads  rows: uid -> { authTypes, channel? } of the edit fill's lookup (get-aweme-list-v2, action 20)
 */
export function overallFormModel(facts, reads) {
    const rows = { ...(reads.rows ?? {}) };
    const flags = { ...reads.flags };
    const products = facts.goods.map((g) => ({ id: g.id, tags: g.tags, hasRelatedStarTask: g.hasRelatedStarTask }));
    const awemeLists = new Map();
    const cells = new Map();
    // `P` (index~98 @16410) and `qV` (index~101 @66854): the plan's manual entries, products by first appearance, the 抖音号 of a product in the order its entries come
    for (const c of facts.creatives) {
        if (c.awemeUid === '0') continue;
        if (!cells.has(c.productId)) { cells.set(c.productId, new Map()); awemeLists.set(c.productId, []); }
        const held = reads.selfSelect === true ? savedMaterialsOf(c) : { videos: [], titles: [] };
        cells.get(c.productId).set(c.awemeUid, { hideInAweme: c.hideInAweme, ownChannel: c.channelInfo, rowChannel: rows[c.awemeUid]?.channel, videos: held.videos, titles: held.titles });
        const list = awemeLists.get(c.productId);
        if (!list.includes(c.awemeUid)) list.push(c.awemeUid);
    }
    // `DataChangeByProduct` (index~98 @21144, @21210): the materials value keeps the listed products only and gives every listed product a (possibly empty) entry map
    for (const pid of [...cells.keys()]) if (!products.some((p) => p.id === pid)) { cells.delete(pid); awemeLists.delete(pid); }
    for (const p of products) if (!cells.has(p.id)) { cells.set(p.id, new Map()); awemeLists.set(p.id, []); }
    const m = {
        adId: facts.id,
        orderId: facts.orderId,
        name: facts.name,
        products, awemeLists, cells, rows, flags,
        autoPull: { open: facts.autoAwemeMaterial, exclude: facts.blockAwemeUidList ?? [] },
        deepExternalAction: facts.deepExternalAction,
        costItems: [...facts.overallRoiCostItems],
        roi: Number(facts.ecpRoi2Goal),
        budget: budgetYuanOf(facts.budget),
        schedule: facts.scheduleType === 1
            ? { scheduleType: 1, startDate: null, endDate: null }
            : { scheduleType: facts.scheduleType, startDate: dayjsUnix(Number(facts.startTime)), endDate: dayjsUnix(Number(facts.endTime)) },
        qcpxMode: facts.qcpxMode,
        star: false,
        shippingMode: facts.smartShippingInsuranceMode,
        installmentMode: facts.smartInstallmentMode,
        selfSelectCarried: reads.selfSelect === true,
    };
    // AIGC (index~96 @54755-55303, @58937-59933): the value is the plan's, false when the pre-check says the authorization type changed (the AIGC initializer) and — with the auto-pull field shown, whose mount
    // runs it — false when no chosen 抖音号 is 官方 or 自运营 and the auto-pull is closed; the switch is editable when a 官方 / 自运营 抖音号 is chosen or the auto-pull is open
    const shown = reads.aigcFeature === true;
    const official = anyOfficialOrSelf(m);
    let value = facts.enableAigcCreative;
    let changedAtLoad = null;
    if (shown && value && reads.authTypeChanged === true) { value = false; changedAtLoad = 'the pre-check says the authorization type changed'; }
    if (shown && value && flags.inAutoAwemeMaterial && !m.autoPull.open && !official) { value = false; changedAtLoad = 'no 官方 or 自运营 抖音号 and the auto-pull closed'; }
    m.aigc = { shown, value, ownValue: facts.enableAigcCreative, editable: m.autoPull.open || official, changedAtLoad, pageWould: null, changedByProducts: false };
    return m;
}

const cloneModel = (m) => ({
    ...m,
    products: m.products.map((p) => ({ ...p })),
    awemeLists: new Map([...m.awemeLists].map(([k, v]) => [k, [...v]])),
    cells: new Map([...m.cells].map(([k, v]) => [k, new Map([...v].map(([u, cell]) => [u, { ...cell, ...(cell.videos === undefined ? {} : { videos: [...cell.videos] }), ...(cell.titles === undefined ? {} : { titles: [...cell.titles] }) }]))])),
    rows: { ...m.rows },
    schedule: { ...m.schedule },
    costItems: [...m.costItems],
    autoPull: { ...m.autoPull },
    aigc: { ...m.aigc },
});

/** The schedule after a change: { scheduleType, startDate (Unix seconds|null), endDate }. */
export function withSchedule(m, schedule) {
    const next = cloneModel(m);
    next.schedule = { scheduleType: schedule.scheduleType, startDate: schedule.startDate ?? null, endDate: schedule.endDate ?? null };
    return next;
}

/** QCPXMode after a change (1 off, 2 on). */
export function withQcpx(m, mode) {
    const next = cloneModel(m);
    next.qcpxMode = mode;
    return next;
}

/** The AIGC switch set by the operator (the key is sent only where the account shows the switch). */
export function withAigc(m, value) {
    const next = cloneModel(m);
    next.aigc.value = value;
    return next;
}

/**
 * The page re-derives AIGC whenever the operator changes the products or the 抖音号 (`EnableAigcCreativeValueMultiForOverallProduct`, index~96 @58023): on when a 官方 / 自运营 抖音号 is chosen or the
 * auto-pull is open, else off and locked. THE BUILD keeps the plan's own value (a state the page can send: the operator changes the products and sets the switch back) and records what the page would
 * have set; where the page forces it OFF and locks the switch the body carries false, and `changedByProducts` says the plan's value went with the products.
 */
function rederiveAigc(next, before) {
    if (!next.aigc.shown) return;
    const pageValue = next.autoPull.open || anyOfficialOrSelf(next);
    next.aigc.pageWould = pageValue;
    next.aigc.editable = pageValue;
    next.aigc.value = pageValue ? before.aigc.value : false;
    next.aigc.changedByProducts = next.aigc.value !== before.aigc.value;
}

/**
 * Pair changes applied TOGETHER, as one session of the form: `removedProducts` (the product row's 删除, index~8 @66853: the product with all its pairs), `removedPairs` ([{ productId, awemeUid }]: the 抖音号
 * deselected in the drawer, index~98 @21916) and `added` ([{ productId, awemeUid, tags (the ecpProductTagList of a product the plan does not have yet), row: { authTypes, channel? } }] — the row of the pair as
 * the multi form\'s lookup gives it with the product; its productInfo.channel becomes the entry\'s channelInfo). A new product is appended to the product list, a new 抖音号 to the product\'s list, with the
 * page\'s default entry (hideInAweme true; index~98 @22115). A product left without a pair is not refused here: the builder refuses it (the form\'s validator does). AIGC is re-derived ONCE, after all of it.
 */
export function withPairChanges(m, { removedPairs = [], removedProducts = [], added = [] } = {}) {
    const next = cloneModel(m);
    for (const id of removedProducts) {
        if (!next.products.some((p) => p.id === id)) throw new Error(`withPairChanges: product ${id} is not in the plan`);
        next.products = next.products.filter((p) => p.id !== id);
        next.awemeLists.delete(id);
        next.cells.delete(id);
    }
    for (const r of removedPairs) {
        if (!next.cells.get(r.productId)?.has(r.awemeUid)) throw new Error(`withPairChanges: the pair ${r.productId}:${r.awemeUid} is not in the plan`);
        next.cells.get(r.productId).delete(r.awemeUid);
        next.awemeLists.set(r.productId, next.awemeLists.get(r.productId).filter((u) => u !== r.awemeUid));
    }
    for (const a of added) {
        if (a.row === null || typeof a.row !== 'object' || !Array.isArray(a.row.authTypes)) throw new TypeError(`withPairChanges: the pair ${a.productId}:${a.awemeUid} needs the row of the 抖音号 lookup (authTypes)`);
        if (next.cells.get(a.productId)?.has(a.awemeUid)) throw new Error(`withPairChanges: the pair ${a.productId}:${a.awemeUid} is already in the plan`);
        if (!next.products.some((p) => p.id === a.productId)) {
            next.products.push({ id: a.productId, tags: a.tags, hasRelatedStarTask: null });
            next.cells.set(a.productId, new Map());
            next.awemeLists.set(a.productId, []);
        }
        next.cells.get(a.productId).set(a.awemeUid, { hideInAweme: true, ownChannel: undefined, rowChannel: a.row.channel });
        const list = next.awemeLists.get(a.productId);
        if (!list.includes(a.awemeUid)) list.push(a.awemeUid);
        if (next.rows[a.awemeUid] === undefined) next.rows[a.awemeUid] = { authTypes: a.row.authTypes, channel: a.row.channel };
    }
    rederiveAigc(next, m);
    return next;
}

/**
 * The self-selected videos and titles of ONE pair after a change (plan-edit-materials; `videos` / `titles` are the models plan-materials-body.mjs makes): the pair's cell holds them and the entry builder
 * (`W`, module 14866) sends them through `K8`. The model must carry them (reads.selfSelect at overallFormModel).
 */
export function withPairMaterials(m, productId, awemeUid, { videos, titles }) {
    if (m.selfSelectCarried !== true) throw new Error('withPairMaterials: the model does not carry self-selected materials (overallFormModel with reads.selfSelect)');
    const next = cloneModel(m);
    const cell = next.cells.get(productId)?.get(awemeUid);
    if (cell === undefined) throw new Error(`withPairMaterials: the pair ${productId}:${awemeUid} is not in the plan`);
    cell.videos = [...videos];
    cell.titles = [...titles];
    return next;
}

/** Pairs added (see withPairChanges). */
export const withPairsAdded = (m, added) => withPairChanges(m, { added });
/** Products removed with all their pairs. */
export const withProductsRemoved = (m, productIds) => withPairChanges(m, { removedProducts: productIds });
/** Single pairs removed. */
export const withPairsRemoved = (m, pairs) => withPairChanges(m, { removedPairs: pairs });

// ---------------------------------------------------------------------------------------------------------------------
// One fragment per update transformer, in the order the page runs them

const upd = (adUpdateInfo) => ({ orderInfo: { adUpdateInfo } });
const none = (transformer, at, skipped) => ({ transformer, at, data: {}, skipped });

/** The fragments of the body, in the page's order (form-level first, then the fields in layout order). */
export function overallFragmentsOf(m) {
    if (m.products.length === 0) throw new Error('buildOverallUpdateBody: the plan would have no product (the form refuses to save it: 请添加商品)');
    const uids = awemeIdsOf(m);
    const tags = {};
    for (const p of m.products) if (Array.isArray(p.tags) && p.tags.length) tags[p.id] = p.tags;
    const entries = [];
    for (const [productId, byUid] of m.cells) {
        if (byUid.size === 0) throw new Error(`buildOverallUpdateBody: product ${productId} would be without a 抖音号 (the form refuses to save a product without one when the auto-pull is closed)`);
        for (const [uid, cell] of byUid) {
            // the page's entry builder `W` runs `K8` over the pair's materials (module 14866): empty lists for a pair with none, its videos and titles otherwise (carry mode only; else the lists are empty)
            const material = m.selfSelectCarried === true ? selfSelectedOf({ videos: cell.videos ?? [], titles: cell.titles ?? [] }) : { videoMaterial: [], imageMaterial: [], titleMaterial: [] };
            entries.push({
                productId, awemeUID: uid, channelInfo: cell.rowChannel || cell.ownChannel, isUserEdit: false,
                ...(m.flags.materialsFlag ? { deleteProductMaterials: false } : {}),
                createCreativeInfo: {
                    creativeType: 2,
                    creativeSetting: { iesCoreUserId: uid, creativeSource: '', hideInAweme: cell.hideInAweme },
                    proceduralCreative: { videoMaterial: material.videoMaterial, imageMaterial: material.imageMaterial, titleMaterial: material.titleMaterial, blockVideoMaterial: [], blockImageMaterials: [] },
                },
            });
        }
    }
    const v = m.schedule;
    const name = (m.name || '').trim();
    const shipping = m.shippingMode ?? undefined;
    const installment = m.installmentMode ?? 0;
    return [
        { transformer: 'overall-product-roi2-update-order', at: 'index~106 @74269 (module 16482)', data: compactTop({ adId: m.adId, orderId: m.orderId, orderInfo: { adUpdateInfo: { adlabScene: 1 } } }) },
        { transformer: 'UpdateOrderMultiForOverallProduct (product)', at: 'index~94 @42331 (module 82355)', data: { orderInfo: { productTagsMap: tags } } },
        {
            transformer: 'MultiAwemeMaterialInfoUpdateOrderMultiForOverallProduct', at: 'index~98 @27760 (module 14866), entry builder `W` @25166',
            data: { orderInfo: { createMultiProductsCreative: entries, creativeSetting: { hideInAweme: entries.some((e) => e.createCreativeInfo.creativeSetting.hideInAweme) } } },
        },
        {
            transformer: 'MultiAwemeInfoUpdateOrder', at: 'index~101 @34274 (module 74033)',
            data: { boundUserID: uids, orderInfo: { adUpdateInfo: { isMultiAwemeUID: true }, creativeSetting: { iesCoreUserId: '1' } } },
        },
        m.flags.inAutoAwemeMaterial
            ? { transformer: 'AwemeAutoPullTransformer', at: 'index~101 @17826 (module 18937)', data: upd({ autoAwemeMaterial: m.autoPull.open, blockAwemeUidList: m.autoPull.exclude || [] }) }
            : none('AwemeAutoPullTransformer', 'index~101 @17826 (module 18937)', 'its field is display "none" without the whitelist flag inAutoAwemeMaterial (index~101 @8429)'),
        m.aigc.shown
            ? { transformer: 'EnableAigcCreativeUpdateOrderForOverallProduct', at: 'index~96 @64037 (module 93653)', data: upd({ enableAigcCreative: m.aigc.value }) }
            : none('EnableAigcCreativeUpdateOrderForOverallProduct', 'index~96 @64037 (module 93653)', 'its field is display "none": the account\'s A/B parameter qianchuan-product-roi2-aigc-default-open is not version 1 (index~96 @66863)'),
        { transformer: 'MultiAwemeEnableStarCreativeUpdateForOverallProduct', at: 'index~98 @14613 (module 79772)', data: upd({ enableStarCreative: m.star }) },
        { transformer: 'DeepExternalActionUpdateOrder', at: 'index~102 @6491 (module 7897)', data: upd({ deepExternalAction: m.deepExternalAction }) },
        { transformer: 'UpdateOrderForOverallProduct (overallROICostItems)', at: 'index~102 @52811 (module 60370)', data: upd({ overallROICostItems: [...m.costItems].sort((a, b) => a - b) || [] }) },
        { transformer: 'UpdateOrder (roi2 goal)', at: 'index~103 @35867 (module 1834)', data: upd({ ecpRoi2Goal: Number(m.roi) }) },
        { transformer: 'UpdateOrder (budget)', at: 'index~95 @8375 (module 36520)', data: upd({ budget: budgetTextOf(m.budget) }) },
        {
            transformer: 'UpdateOrder (schedule)', at: 'index~104 @9258 (module 1071)',
            data: upd({ scheduleType: v.scheduleType, startTime: v.startDate ? String(v.startDate) : undefined, endTime: v.endDate ? String(v.endDate) : undefined }),
        },
        { transformer: 'QcpxUpdateOrder', at: 'index~95 @24688 (module 86302)', data: upd({ QCPXMode: m.qcpxMode }) },
        ...(m.flags.inSmartShippingInsuranceWhiteList
            ? [{ transformer: 'SmartShippingInsuranceUpdateOrder', at: 'index~95 @31365 (module 64187)', data: upd({ smartShippingInsuranceMode: shipping === undefined || shipping === 0 ? 1 : shipping }) }] : []),
        ...(m.flags.inSmartInstallmentWhiteList && installment !== 0
            ? [{ transformer: 'SmartInstallmentUpdateOrder', at: 'index~95 @26577 (module 89388)', data: upd({ smartInstallmentMode: installment }) }] : []),
        { transformer: 'OrderNameUpdateOrder', at: 'index~95 @19357 (module 99359)', data: name ? { adName: name } : {} },
    ];
}

/** The whole update body for a model: the fragments lodash-merged in order into one object (the engine's `mergeAll`). */
export function buildOverallUpdateBody(m) {
    const fragments = overallFragmentsOf(m);
    const body = {};
    for (const f of fragments) lodashMerge(body, f.data);
    return { body, fragments };
}

// ---------------------------------------------------------------------------------------------------------------------
// Where the UNCHANGED round trip would change what the plan holds

/**
 * Whether a pair stores, as creativeSetting.creativeSource, the NAME of its own 抖音号 as the edit page's reads give it (`names`: uid -> name; the action-20 lookup row's awemeUserInfo.name, or the detail's
 * boundUser row when the judgement is made from the detail alone). The live shape stores it on every entry (and on the plan) while the multi page's entry builder sends an empty text there on every save
 * (index~98 @25166: TS({}) gives nickName ''): the page's own serialisation, so not a change this tool invents. An empty text stores nothing; any other text is not the nickname.
 */
export function storesOwnNickname(creative, names) {
    const name = names?.[creative.awemeUid];
    return creative.creativeSource !== '' && typeof name === 'string' && name !== '' && name === creative.creativeSource;
}

/** How many creative entries store their own 抖音号's nickname (see storesOwnNickname). */
export const storedNicknameCount = (facts, names = facts.boundUserNames) => facts.creatives.filter((c) => c.awemeUid !== '0' && storesOwnNickname(c, names)).length;

/** The reasons, from the detail alone, why a stored creativeSource is neither empty nor the name of the pair's own 抖音号: one per such entry, naming the pair's path and never the text. */
export function foreignCreativeSourceReasons(facts, names = facts.boundUserNames) {
    return facts.creatives.filter((c) => c.awemeUid !== '0' && c.creativeSource !== '' && !storesOwnNickname(c, names)).map((c) => `createMultiProductsCreative[pair=${c.productId}:${c.awemeUid}]: creativeSetting.creativeSource holds a text that is not the name of the pair's 抖音号: the multi edit form sends an empty text there on every save and would replace it`);
}

/** Canonical digits: a string of digits without leading zeros (null for anything else). */
const digits = (v) => (typeof v === 'string' && /^\d+$/.test(v) ? v.replace(/^0+(?=\d)/, '') : typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? String(v) : null);

/**
 * Where the UNCHANGED round trip — the body the page's form sends when the operator changes nothing — would change what the plan holds: the form normalizes some values on its own (a trimmed name,
 * AIGC switched off on load, the star creative recomputed, the cost items sorted, a nickname that is not sent, a channel the lookup row replaces, a pair it drops …). Each entry names the field, never its value.
 * This tool refuses a write whose unchanged round trip would change anything: the caller asked for one change, not for the form's own.
 */
export function overallRoundTripDrift(facts, body, { names = facts.boundUserNames } = {}) {
    const sent = asSent(body);
    const u = sent.orderInfo?.adUpdateInfo ?? {};
    const drift = [];
    if ((sent.adName ?? '') !== facts.name) drift.push('name (the form sends it trimmed, and an empty name not at all)');
    if (u.budget !== digits(facts.budget)) drift.push('budget (the form\'s yuan round trip, currency.js precision 5, does not give the same text back)');
    if (u.ecpRoi2Goal !== facts.ecpRoi2Goal) drift.push('ecpRoi2Goal (Number() of what the plan holds)');
    if (facts.scheduleType === 2) {
        if (u.startTime !== digits(facts.startTime)) drift.push('startTime (dayjs.unix round trip)');
        if (u.endTime !== digits(facts.endTime)) drift.push('endTime (dayjs.unix round trip)');
    }
    if (Object.hasOwn(u, 'enableAigcCreative') && u.enableAigcCreative !== facts.enableAigcCreative) {
        drift.push('autoManageCmd.enableAigcCreative (the form switches AIGC off on load: when the pre-check says the 抖音号\'s authorization type changed, or — with the auto-pull field shown — when no chosen 抖音号 is 官方 or 自运营 and the auto-pull is closed)');
    }
    if (u.enableStarCreative !== facts.enableStarCreative) drift.push('autoManageCmd.enableStarCreative (the form recomputes it from the cost items and the goods: false for a plan without the 星选素材 cost item)');
    if (JSON.stringify(u.overallROICostItems ?? null) !== JSON.stringify(facts.overallRoiCostItems)) drift.push('overallRoiCostItems (the form sends the cost items sorted ascending)');
    if (Object.hasOwn(u, 'autoAwemeMaterial') && u.autoAwemeMaterial !== facts.autoAwemeMaterial) drift.push('autoAwemeMaterial (the form closes the auto-pull on load in some cases)');
    if (Object.hasOwn(u, 'blockAwemeUidList') && JSON.stringify(u.blockAwemeUidList) !== JSON.stringify(facts.blockAwemeUidList ?? [])) drift.push('blockAwemeUidList (the form sends the exclude list of its auto-pull field)');
    if (Object.hasOwn(u, 'smartShippingInsuranceMode') && u.smartShippingInsuranceMode !== facts.smartShippingInsuranceMode) drift.push('smartShippingInsuranceMode (the form sends 1 for a plan whose detail shows none or 0)');
    if (Object.hasOwn(u, 'smartInstallmentMode') && u.smartInstallmentMode !== facts.smartInstallmentMode) drift.push('smartInstallmentMode');
    const sentUsers = new Set(sent.boundUserID ?? []);
    const heldUsers = new Set(facts.boundUserIds);
    if (sentUsers.size !== heldUsers.size || [...sentUsers].some((x) => !heldUsers.has(x))) drift.push('boundUser (the form sends the 抖音号 of the pairs)');
    const sentEntries = sent.orderInfo?.createMultiProductsCreative ?? [];
    for (const c of facts.creatives) {
        if (c.awemeUid === '0') continue;
        const name = `createMultiProductsCreative[pair=${c.productId}:${c.awemeUid}]`;
        const e = sentEntries.find((x) => x.productId === c.productId && x.awemeUID === c.awemeUid);
        if (!e) { drift.push(`${name} (the form would drop this pair)`); continue; }
        const setting = e.createCreativeInfo.creativeSetting;
        const fields = [];
        if (c.creativeType !== e.createCreativeInfo.creativeType) fields.push('creativeType');
        if (c.hideInAweme !== setting.hideInAweme) fields.push('creativeSetting.hideInAweme');
        if (c.iesCoreUserId !== setting.iesCoreUserId) fields.push('creativeSetting.iesCoreUserId');
        if (c.creativeSource !== setting.creativeSource && !storesOwnNickname(c, names)) fields.push('creativeSetting.creativeSource (the stored text is not the name of the pair\'s 抖音号: the form sends an empty text there and would replace it)');
        if (JSON.stringify(c.channelInfo) !== JSON.stringify(e.channelInfo)) fields.push('channelInfo (the 抖音号 row\'s productInfo.channel replaces the plan\'s own)');
        if (fields.length) drift.push(`${name}: ${fields.join(', ')}`);
    }
    for (const e of sentEntries) {
        if (!facts.creatives.some((c) => c.productId === e.productId && c.awemeUid === e.awemeUID)) drift.push(`createMultiProductsCreative[pair=${e.productId}:${e.awemeUID}] (the plan holds no such pair: the form would add it)`);
    }
    return drift;
}

// ---------------------------------------------------------------------------------------------------------------------
// Key paths: the difference between two bodies (the preview) and between two sectional answers (the read-back), names only

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const text = (v) => (typeof v === 'string' || typeof v === 'number' ? String(v) : null);
const both = (a, b) => (text(a) !== null && text(b) !== null ? `${text(a)}:${text(b)}` : null);

/** Arrays whose elements are matched by a key instead of their index: a creative entry by its product AND 抖音号 (a product can hold several), goods and bound users by their id. */
const KEYED = Object.freeze({
    'orderInfo.createMultiProductsCreative': ['pair', (e) => both(e.productId, e.awemeUID)],
    'adDetailInfo.createMultiProductsCreative': ['pair', (e) => both(e.productId, e.awemeUid)],
    goodsInfos: ['id', (e) => text(e.id)],
    boundUser: ['id', (e) => text(e.id)],
});

/** The body path of one pair's entry, and the detail path of the same pair's creative. */
export const pairPath = (productId, awemeUid) => `orderInfo.createMultiProductsCreative[pair=${productId}:${awemeUid}]`;
export const detailPairPath = (productId, awemeUid) => `adDetailInfo.createMultiProductsCreative[pair=${productId}:${awemeUid}]`;

/** Every leaf of `value` as `path → JSON text`, arrays of KEYED paths by their key (when every element has a distinct one), others by index. */
export function flattenOverallPaths(value, path = '', out = new Map()) {
    if (Array.isArray(value)) {
        if (value.length === 0) { out.set(path, '[]'); return out; }
        const keyed = KEYED[path];
        const ids = keyed ? value.map((v) => (isObject(v) ? keyed[1](v) : null)) : null;
        if (ids && ids.every((x) => x !== null) && new Set(ids).size === ids.length) value.forEach((v, i) => flattenOverallPaths(v, `${path}[${keyed[0]}=${ids[i]}]`, out));
        else value.forEach((v, i) => flattenOverallPaths(v, `${path}[${i}]`, out));
        return out;
    }
    if (isObject(value)) {
        const keys = Object.keys(value);
        if (keys.length === 0) { out.set(path, '{}'); return out; }
        for (const k of keys) flattenOverallPaths(value[k], path ? `${path}.${k}` : k, out);
        return out;
    }
    out.set(path, value === undefined ? 'undefined' : JSON.stringify(value));
    return out;
}

/**
 * The difference between the unchanged round trip and the body with the intended change, as key paths (no values), checked against the intended prefixes: every changed path must lie under one of
 * `intended` (or be one of `exact`), and every prefix of `required` must be touched. `problems` is empty when the body differs from the unchanged form in exactly the intended places.
 */
export function overallBodyDifference(unchanged, changed, { intended, required = intended, exact = [] }) {
    const paths = changedPaths(flattenOverallPaths(asSent(unchanged)), flattenOverallPaths(asSent(changed)));
    const stray = paths.filter((p) => !intended.some((pre) => under(p, pre)) && !exact.includes(p));
    const untouched = required.filter((pre) => !paths.some((p) => under(p, pre)));
    const problems = [
        ...(stray.length ? [`the body also differs from the unchanged form at ${stray.slice(0, 20).join(', ')}${stray.length > 20 ? ` (and ${stray.length - 20} more)` : ''}`] : []),
        ...(untouched.length ? [`the intended change does not reach ${untouched.join(', ')}`] : []),
    ];
    const shown = intended.filter((pre) => paths.some((p) => under(p, pre)));
    return { paths, shown, problems };
}

/**
 * The keys of a 乘方 sectional answer that change BY THEMSELVES, besides those of the 全域 detail (edit-form-body.mjs SELF_CHANGING, which also applies): the two the live shape shows beyond the 全域 one
 * and no setting of the plan owns.
 */
export const OVERALL_SELF_CHANGING = Object.freeze([
    {
        pattern: /^adDetailInfo\.shopOfficialUserId$/,
        why: 'the shop\'s official 抖音号 id, a fact of the shop that the creation app never reads (no hit in the saved app), not a setting of the plan; the live shape of the 乘方 detail carries it',
    },
    {
        pattern: /^adDetailInfo\.awemeUidCntMap(\.|$)/,
        why: 'counts the platform derives for each 抖音号 of the plan (autoCnt, manualCnt), which the creation app reads for display only (index~101 @8700, @38191): a pair added or removed moves them, and no setting is in them',
    },
]);

/** Why a path changes by itself (the 乘方 list, then the 全域 one), or null when it is a setting. */
export function overallSelfChangingWhy(path) {
    const hit = OVERALL_SELF_CHANGING.find((s) => s.pattern.test(path));
    return hit ? hit.why : selfChangingWhy(path);
}

/**
 * The read-back's judgement of two sectional answers (their `data`): every changed path, split into the intended ones (under a prefix of `intended`, or equal to one of `exact`), the ones that change
 * by themselves, the keys the platform derived (edit-form-body.mjs PLATFORM_DERIVED, only as keys that appeared) and the rest — `unexpected`, which make the verdict not a success. `newKeys` are the
 * unexpected paths that are keys which APPEARED. Names only, never values.
 */
export function judgeOverallDetailChange(beforeData, afterData, intended, exact = []) {
    const before = flattenOverallPaths(beforeData);
    const after = flattenOverallPaths(afterData);
    const out = { intended: [], selfChanging: [], derived: [], unexpected: [], newKeys: [] };
    for (const p of changedPaths(before, after)) {
        if (intended.some((pre) => under(p, pre)) || exact.includes(p)) out.intended.push(p);
        else if (overallSelfChangingWhy(p) !== null) out.selfChanging.push(p);
        else {
            const how = keyChange(p, before, after);
            if (how === 'appeared' && (derivedDeclaration(p, after.get(p)) !== null || overallDerivedDeclaration(p, after.get(p)) !== null)) out.derived.push(p);
            else {
                out.unexpected.push(p);
                if (how !== 'other') out.newKeys.push(p);
            }
        }
    }
    return out;
}

/** A fingerprint of the compared settings of a sectional `data` (everything but the self-changing paths, the prefixes of `exclude` and the paths of `exact`): a digest, never a value. */
export function overallSettingsFingerprint(data, exclude = [], exact = []) {
    const flat = flattenOverallPaths(data);
    const kept = [...flat].filter(([p]) => overallSelfChangingWhy(p) === null && !exclude.some((pre) => under(p, pre)) && !exact.includes(p)).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `${kept.length}:${crypto.createHash('sha256').update(JSON.stringify(kept)).digest('hex').slice(0, 16)}`;
}

const MAX_LISTED = 50;

/** The paths that were unexpected or derived in an earlier read and are neither in the LAST one: keys that appeared and went again. `reads` is the list of reads the run made, oldest first, each { judged }. */
function transientOf(reads) {
    if (reads.length < 2) return [];
    const there = (judged) => new Set([...judged.unexpected, ...judged.derived]);
    const last = there(reads.at(-1).judged);
    const seen = new Map();
    reads.slice(0, -1).forEach(({ judged }, i) => {
        for (const path of there(judged)) if (!last.has(path)) seen.set(path, i + 1);
    });
    return [...seen].map(([path, lastSeenInRead]) => ({ path, lastSeenInRead })).sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

/**
 * The read-back's judgement as the result shows it (the shape of edit-form-write.mjs readBackSummary, with the 乘方 self-changing reasons): the intended prefixes the change reached, the paths that
 * changed by themselves (each with its reason), the keys the platform derived, the transient ones and the unexpected paths of the last read. Paths only; lists are cut at 50 and counted.
 */
export function overallReadBackSummary(judged, intended, exact, reads) {
    const reached = [...intended, ...exact].filter((pre) => judged.intended.some((p) => under(p, pre)));
    const transient = transientOf(reads);
    return {
        compared: 'every field of the adDetailSectional answer, path by path, against the first read; the intended ones, those that change by themselves and the keys the platform derives (only as keys that appeared) are set aside',
        intended: reached,
        selfChanging: judged.selfChanging.slice(0, MAX_LISTED).map((path) => ({ path, why: overallSelfChangingWhy(path) })),
        selfChangingCount: judged.selfChanging.length,
        derived: judged.derived.slice(0, MAX_LISTED).map((path) => ({ path, why: derivedWhy(path) ?? overallDerivedWhy(path) })),
        derivedCount: judged.derived.length,
        transient: transient.slice(0, MAX_LISTED),
        transientCount: transient.length,
        unexpected: judged.unexpected.slice(0, MAX_LISTED),
        unexpectedCount: judged.unexpected.length,
        unexpectedNewKeysCount: judged.newKeys.length,
        reads: reads.length,
        readsAfterSeconds: reads.map((r) => r.afterSeconds),
    };
}

/**
 * The key the platform derives for a 乘方 plan besides the two of the 全域 form (edit-form-body.mjs PLATFORM_DERIVED), set aside only as a key that APPEARED and only in the shape that was
 * seen: adDetailInfo.goodsPaymentQcpxMode came into the detail of a tool-made 乘方 plan with the plan's FIRST save through the edit form (2026-10-11, docs/VALIDATION.md section 52: the
 * number 1, on a plan whose 智能优惠券 was off; it stayed 1 while 智能优惠券 was switched on and off afterwards). The saved page code never names the key — the page neither sends nor reads
 * it — and neither the plans made in the page nor a tool-made plan carry it before their first form save. Another value, or a change of the key once it is there, is unexpected.
 */
export const OVERALL_PLATFORM_DERIVED = Object.freeze([
    {
        path: 'adDetailInfo.goodsPaymentQcpxMode',
        shape: 'the number 1',
        accepts: (leaf) => leaf === '1',
        why: 'a key the platform adds to a 乘方 plan\'s detail with the plan\'s first save through the edit form: it appeared as the number 1 on a tool-made test plan and stayed 1 through the later saves, whatever 智能优惠券 was (docs/VALIDATION.md section 52); the page code never names it, so no request of the form sets it',
    },
]);

/** The 乘方 declaration that sets `path` aside as a derived key, or null: `leaf` is the flattened text of the key's value, which must have the shape that was seen. */
export function overallDerivedDeclaration(path, leaf) {
    return OVERALL_PLATFORM_DERIVED.find((d) => d.path === path && d.accepts(leaf)) ?? null;
}

/** Why a 乘方 derived key is set aside, or null. */
export function overallDerivedWhy(path) {
    return OVERALL_PLATFORM_DERIVED.find((d) => d.path === path)?.why ?? null;
}
