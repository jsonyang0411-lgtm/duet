// The body of the 商品乘方 CREATE request (adlabScene 1, 商品自选 · 控成本), built the way the MULTI-抖音号 creation form builds it, and the decisions that make its conditional keys.
// Not a command: it exports no `run`. Pure: no browser, no network.
//
// WHICH PAGE THIS IS. On an account whose whitelist has inMultiAwemeWhiteList (the one this tool was written for) the 乘方 table's 新建 button opens /uni-creation/overall-product-multi, and the
// router guard sends a `type=create` visit of /uni-creation/overall-product there too (CRE index~107.3efcb64e.js @38997, PMC index~144.5409ecb1.js @13226; bundle store qianchuan,
// `…/qc/uni-creation/static/js/`, `…/qc/uni-pmc/static/js/`, read 2026-10-09 by two independent readers: the first pass of the single page, the second pass of THIS page "to the last key" —
// scratchpad/handoff/overall-inv-create-verify.md F.2, which wins where the first report differs). The form engine merges the outputs of the transformers (module 35926, index~68 @76193: the
// form-level ones first, then each field's in layout order, a field whose display is "none" skipped) with lodash merge (objects key by key, ARRAYS BY INDEX, undefined never overwrites) —
// create-body.mjs `lodashMerge`/`mergeFragments` — and POSTs the result as it is to /ad/api/creation/v1/ad/create. This file is one function per transformer (a fragment, named after the page's
// transformer and cited by file @offset and module id) and `buildOverallProductBody`, which merges them in the page's order. The fragments the 全域 form shares with this one are create-body.mjs's
// own (fragmentUtm, fragmentDeepExternalAction, fragmentSmartBidType, fragmentOverallCostItems, fragmentRoiGoal, fragmentBudget, fragmentSchedule, fragmentQcpx, fragmentStarCreative, fragmentAigc,
// fragmentOrderName); create-body.mjs itself is not changed, and test/qianchuan-create-overall-differential.test.mjs holds the 全域 body to what it was.
//
// THE LAYOUT, in merge order (CRE index~106.a43cc659.js @75460): form-level multi-overall-product-create-order [@73458, module 16482], OrderNameAutoGenTransformerForNormal [index~95 @53383, module
// 39754], GetUTMTransformer [index~95 @51909]; then the fields — product [index~94 @42015, module 82355], materials [index~98 @26364, module 14866], 抖音号 [index~101 @33921, module 74033], auto-pull
// [index~101 @17446, module 18937], AIGC [index~96 @63824, module 93653], star [index~98 @14284, module 79772], deep conversion [index~102 @6185, module 727], bid type [index~103 @70162, module 71826],
// cost items [index~102 @52540, module 60370], ROI goal [index~103 @35639, module 1834], daily budget [index~95 @8140, module 36520], schedule [index~104 @8930, module 1071], 智能优惠券 [index~95
// @24511, module 86302], 智能运费险 [index~95 @31150, module 64187], 智能分期免息 [index~95 @26332, module 89388], plan name [index~95 @19182, module 99359]. (The page has no 素材类型 field, so no
// enableSmartSelectMaterial / enableSelfSelectMaterial; no aavid in the body — the request layer puts aavid and gfversion in the QUERY; no status key anywhere: a new plan is ON, a pause is a second
// write.)
//
// GRADE OF THE EVIDENCE: B — page code; no native request of the page was captured. This tool sent a 乘方 create TWICE (2026-10-10, docs/VALIDATION.md sections 49 and 51: one pair, 控成本, a start ten days ahead, --aigc off, both times) and the platform accepted the body both times; what it accepts beyond those runs is not known from this file.
//
// WHAT IS DECIDED BY THE RUN'S OWN READS, not assumed (the conditional keys; create-reads-overall.mjs reads them, the command passes them in):
//   enableAigcCreative                  present only when the A/B parameter qianchuan-product-roi2-aigc-default-open is on version 1 (index~96 @66863 `JX`), true or false by `aigcDecision`
//   autoAwemeMaterial / blockAwemeUidList  (promotionObjectCmd) present only when the whitelist has inAutoAwemeMaterial (the auto-pull field is displayed, index~101 @8163); the page can open
//                                       the switch by itself on create (isAutoPullAwemeDefaultOn, aweme_auto_pull_default_open); this body says false, as an operator who switched it off would
//   deleteProductMaterials              (each entry) present, false, only when the page's `tH` over the whitelist holds (index~100 @28977-30489, `materialsFlag`)
//   smartShippingInsuranceMode          (deliveryStrategyCmd) only with inSmartShippingInsuranceWhiteList (value from GetSmartShippingInsuranceSwitch)
//   smartInstallmentMode                (deliveryStrategyCmd) only with inSmartInstallmentWhiteList (default-on whitelist smart_installment_default_on_white_list: ACTIVATED 2, else DISABLED 1)
//   channelInfo                         (each entry) only when the 抖音号 row of that pair carries productInfo.channel (an explicit null too: the page's `row?.productInfo?.channel` is sent as it is)
//   orderSourceTag.Extension.SelfCreateAdTrace  the query of the URL the 新建 button opens the form with, as JSON text, and WHICH TABLE the button is in decides it: the Vue 乘方 table's tags the visit
//                                       ({"aavid":<account>,"enter_from_inside":"promotion_overall_header_create"}, PMC index~161.faf99eb4.js @64440), the React 乘方 table's (the one an account with
//                                       pmc_overall_list_v2 works in — overall-table.mjs) opens it with aavid alone ({"aavid":<account>}; qc-pmc overall-prom/page.eec1419495.js @236100, module 49138 `d2` of
//                                       async-main.7592535af6.js). `entryTagOf(table)` makes the tag; the caller passes it in (`entryTag`)

import { beijingDate } from '../../read.mjs';
import { ADLAB_SCENE_OVERALL } from './common.mjs';
import {
    CAMPAIGN_SCENE_NON_SCENE, CAMPAIGN_TYPE_FEED, EXTERNAL_ACTION_PURE_PAY_ROI, MAR_GOAL_PRODUCT, ORDER_CHANNEL_PC, SMART_BID_TYPES,
    fragmentAigc, fragmentBudget, fragmentDeepExternalAction, fragmentOrderName, fragmentOverallCostItems, fragmentQcpx, fragmentRoiGoal, fragmentSchedule, fragmentSmartBidType,
    fragmentStarCreative, fragmentUtm, mergeFragments,
} from './create-body.mjs';

/** The page this body is built for, and what the 新建 button tags the visit with (PMC index~161.faf99eb4.js @64440): the Content and the trace of orderSourceTag. */
export const FORM_PATH = '/uni-creation/overall-product-multi';
/** 迁移后的新版商品乘方创建页路径（@qianchuan-vmok/qc-main-mono-uni-creation，async__async-main.4604657a11.js @3111，create_ad_migrate_product 为 true）。 */
export const NEW_FORM_PATH = '/create-ad/overall-product';
export const ENTER_FROM_INSIDE = 'promotion_overall_header_create';
/**
 * The tag the 新建 button of the 乘方 table in `table` puts on the visit of the form (overall-table.mjs: the account works in the 'vue' table or the 'react' page). The Vue table's button
 * (PMC index~161.faf99eb4.js @64440) opens /uni-creation/overall-product-multi?aavid=…&enter_from_inside=promotion_overall_header_create; the React page's (qc-pmc overall-prom/page.eec1419495.js
 * @236100, module 49138 `d2`) opens it with `?aavid=` alone — no tag, which is `null` here. Which table the account works in is create-reads-overall.mjs overallFlagsOf's: the six whitelist
 * flags AND the A/B variable qianchuan-chengfang-education-survey (version 1), which user/info holds, are the seven tests of the page's redirect.
 * @returns {string|null}
 */
export function entryTagOf(table) {
    if (table === 'vue') return ENTER_FROM_INSIDE;
    if (table === 'react') return null;
    throw new TypeError(`entryTagOf: the table is "vue" or "react" (got ${String(table).slice(0, 40)})`);
}
/** 成本优化范围 of a new 乘方 plan on an account without inStarWhiteList: BaseAdFee 3, NoCommission 4 (CRE index~102 @44008; enum index~07b822cc @55335). */
export const COST_ITEMS = Object.freeze([3, 4]);
/** 新版创建页开启「含达人佣金出价」时的成本优化范围：AllianceCostRatio 2, BaseAdFee 3, NoCommission 4（async__976 mod 7557 enum uto + async__384 mod 2481）。 */
export const ALLIANCE_COST_ITEMS = Object.freeze([2, 3, 4]);
/** --alliance-cost 的合法取值。 */
export const ALLIANCE_COST_CHOICES = Object.freeze(['auto', 'on', 'off']);
/** The most products a plan holds (the form's maxSize, index~106 @69676) and the most 抖音号 under one product (`Cd`, index~100 @63688). */
export const MAX_PRODUCTS = 30;
export const MAX_AWEME_PER_PRODUCT = 30;
/** The values of --aigc. */
export const AIGC_CHOICES = Object.freeze(['auto', 'on', 'off', 'omit']);

const isId = (v) => typeof v === 'string' && /^[1-9]\d{0,31}$/.test(v);
const label = (fragment, transformer, module) => ({ ...fragment, transformer, module });

// ---------------------------------------------------------------------------------------------------------------------
// The pairs

/**
 * The (product, 抖音号) pairs as the page's value maps hold them: products in the order they first appear, the 抖音号 of a product in the order they appear (the page keeps `{ <productId>: {
 * awemeInfoList } }` and walks it product by product, index~101 @66667 `rh`, index~98 @26768). `channelInfo` is the row's productInfo.channel of that pair, or undefined (an explicit null is kept: the page sends it).
 * @returns {{ productId: string, awemes: { uid: string, channelInfo: any }[] }[]}
 */
export function groupPairs(pairs) {
    const groups = [];
    for (const pair of pairs) {
        let group = groups.find((g) => g.productId === pair.productId);
        if (group === undefined) {
            group = { productId: pair.productId, awemes: [] };
            groups.push(group);
        }
        group.awemes.push({ uid: pair.awemeUid, channelInfo: pair.channelInfo });
    }
    return groups;
}

// ---------------------------------------------------------------------------------------------------------------------
// The decisions

/**
 * The page's `tH` (CRE index~100.62f0d5e2.js @28977-30489): `o = unlimit && unlimited`, `l = relaxation && !o`, `tH = unlimited || l`, over the whitelist flags uni_material_unlimited,
 * overall_product_multi_material_pair_relaxation and overall_product_multi_unlimit_material (an absent flag is false). When it holds, each entry of createMultiProductsCreative carries
 * `deleteProductMaterials: isEmpty(entry)` — false for the page's default entry (index~98 @25955). Note it holds for (relaxation, unlimit) WITHOUT uni_material_unlimited: the account of 2026-10-09.
 */
export function materialsFlag(flags) {
    const unlimited = flags?.uni_material_unlimited === true;
    const relaxation = flags?.overall_product_multi_material_pair_relaxation === true;
    const unlimit = flags?.overall_product_multi_unlimit_material === true;
    const both = unlimit && unlimited;
    return unlimited || (relaxation && !both);
}

const NO_SWITCH = 'this account has no AIGC switch on the page (its A/B parameter qianchuan-product-roi2-aigc-default-open is not on version 1)';

/**
 * What goes into `autoManageCmd.enableAigcCreative` for --aigc `requested`, on an account whose switch exists (`feature`: the A/B parameter is on version 1, index~96 @66863 `JX`) or not, with the
 * chosen 抖音号 official or self-run (`officialOrSelf`: some chosen 抖音号's authTypes has Official 1 or Self 2, index~96 @67004 `go`). What the page does (index~96 @58023,
 * EnableAigcCreativeValueMultiForOverallProduct): without the switch it hides the field and the transformer sends NO key; with it, a chosen official or self-run 抖音号 sets the value TRUE and the
 * switch can be turned off by the operator; with none it sets FALSE, locks the switch and says 「未选择官方或自运营抖音号，AIGC能力无法开启」. Whether a form opened with the 抖音号 prefilled fires
 * that reaction is not known (probably false until the operator picks one): both true and false are values the page can send; none has been seen on the wire.
 *   auto  the page's value after the 抖音号 is picked (true for an official or self-run one, else false); no key without the switch
 *   on    true — blocked where the page cannot send it (no switch; no official or self-run 抖音号: the switch is locked)
 *   off   false; no key without the switch (caveat: it could not be sent)
 *   omit  no key — a body the page does not build when the switch exists (caveat)
 * @returns {{ value: true|false|null, blocked: string|null, caveat: string|null }}  value null = the key is left out
 */
export function aigcDecision({ requested, feature, officialOrSelf }) {
    if (!AIGC_CHOICES.includes(requested)) throw new TypeError(`aigcDecision: --aigc is one of ${AIGC_CHOICES.join(', ')} (got ${String(requested).slice(0, 40)})`);
    if (feature !== true) {
        if (requested === 'on') {
            return { value: null, blocked: `--aigc on cannot be honoured: ${NO_SWITCH}, so the page sends no key and nothing it builds can turn AIGC on`, caveat: null };
        }
        if (requested === 'off') {
            return {
                value: null, blocked: null,
                caveat: `--aigc off could not be sent: ${NO_SWITCH}, so the request says nothing about AIGC; the read-back checks that the platform does not hold it on`,
            };
        }
        return { value: null, blocked: null, caveat: null };
    }
    if (requested === 'omit') {
        return {
            value: null, blocked: null,
            caveat: '--aigc omit leaves enableAigcCreative out of the body, but the page always sends the key on this account (its A/B parameter is on version 1): this is a body the page does not build; '
                + 'what the platform then does with AIGC is not known, and the read-back reports what it holds',
        };
    }
    if (requested === 'on') {
        if (officialOrSelf !== true) {
            return {
                value: null, blocked: 'the page locks the AIGC switch when no chosen 抖音号 is 官方 or 自运营 (「未选择官方或自运营抖音号，AIGC能力无法开启」): --aigc on is a value it cannot send for these pairs', caveat: null,
            };
        }
        return { value: true, blocked: null, caveat: null };
    }
    if (requested === 'off') return { value: false, blocked: null, caveat: null };
    return { value: officialOrSelf === true, blocked: null, caveat: null };
}

/**
 * 决定新版创建页 /create-ad/overall-product 的「含达人佣金出价」（overallROICostItems 是否包含 AllianceCostRatio = 2）：
 * - 老页 /uni-creation/overall-product-multi：始终 [3, 4]；显式传 --alliance-cost on 则阻断。
 * - 新页 /create-ad/overall-product（async__384 mod 2481 / 95538 / 4275）：
 *   - off：不带 2 -> [3, 4]
 *   - on：需要白名单 inStarOrAllianceWhiteList 为 true -> [2, 3, 4]；否则阻断
 *   - auto：与页面 PCAwemeCooperatorSettingDefaultAllianceForSelectedAwemesReaction 一致，
 *     当 inStarOrAllianceWhiteList && allianceDefaultEnabled（qianchuan-alliance-roi-guard version 1 或 2）&& anyAllianceTalent 时发送 [2, 3, 4]，否则 [3, 4]。
 * @returns {{ enabled: boolean, costItems: number[], blocked: string|null, reason: string }}
 */
export function allianceCostDecision({
    requested = 'auto', formPath = FORM_PATH, inStarOrAllianceWhiteList = false, allianceDefaultEnabled = false, anyAllianceTalent = false,
} = {}) {
    if (!ALLIANCE_COST_CHOICES.includes(requested)) {
        throw new TypeError(`allianceCostDecision: --alliance-cost is one of ${ALLIANCE_COST_CHOICES.join(', ')} (got ${String(requested).slice(0, 40)})`);
    }
    if (formPath !== NEW_FORM_PATH) {
        if (requested === 'on') {
            return {
                enabled: false, costItems: [...COST_ITEMS],
                blocked: `--alliance-cost on is only supported on ${NEW_FORM_PATH} (this account opens ${formPath}, whose cost items are [3, 4])`,
                reason: `legacy form ${formPath} does not support AllianceCostRatio (2)`,
            };
        }
        return { enabled: false, costItems: [...COST_ITEMS], blocked: null, reason: `legacy form ${formPath} uses [3, 4]` };
    }
    if (requested === 'off') {
        return { enabled: false, costItems: [...COST_ITEMS], blocked: null, reason: '--alliance-cost off: sends [3, 4] without AllianceCostRatio (2)' };
    }
    if (requested === 'on') {
        if (inStarOrAllianceWhiteList !== true) {
            return {
                enabled: false, costItems: [...COST_ITEMS],
                blocked: '--alliance-cost on cannot be honoured: this account does not have inStarOrAllianceWhiteList, so /create-ad/overall-product does not offer 含达人佣金出价 (AllianceCostRatio 2)',
                reason: 'inStarOrAllianceWhiteList is not true',
            };
        }
        return { enabled: true, costItems: [...ALLIANCE_COST_ITEMS], blocked: null, reason: '--alliance-cost on with inStarOrAllianceWhiteList: sends [2, 3, 4]' };
    }
    const autoOn = inStarOrAllianceWhiteList === true && allianceDefaultEnabled === true && anyAllianceTalent === true;
    if (autoOn) {
        return {
            enabled: true, costItems: [...ALLIANCE_COST_ITEMS], blocked: null,
            reason: 'auto on /create-ad/overall-product: inStarOrAllianceWhiteList is true, qianchuan-alliance-roi-guard is version 1/2, and a chosen 抖音号 has allianceInfo.isAllianceTalent true → [2, 3, 4]',
        };
    }
    return {
        enabled: false, costItems: [...COST_ITEMS], blocked: null,
        reason: 'auto on /create-ad/overall-product: default alliance conditions not all met → [3, 4]',
    };
}

// ---------------------------------------------------------------------------------------------------------------------
// One function per page transformer that this form has and the 全域 form has not (or has otherwise)

/**
 * Form-level `multi-overall-product-create-order` (CRE index~106 @73458, module 16482): the base keys, adlabScene 1, no aavid, no iesCoreUserId (the 抖音号 field sets the placeholder). The trace
 * is the query of the URL the form was opened with, in the key order the page's query reader gives: the aavid, then — when the table's 新建 button tags the visit (`entryTag`, text; null for the
 * React page's button, which does not) — enter_from_inside.
 */
export function fragmentBase({ formPath = FORM_PATH, aavid, entryTag } = {}) {
    if (entryTag !== null && !(typeof entryTag === 'string' && entryTag !== '')) throw new TypeError('fragmentBase: entryTag must be null or text');
    return {
        transformer: 'multi-overall-product-create-order', module: 16482,
        data: {
            marGoal: MAR_GOAL_PRODUCT, campaignScene: CAMPAIGN_SCENE_NON_SCENE, campaignType: CAMPAIGN_TYPE_FEED,
            autoManageCmd: { adlabMode: 1, enableAutoManage: true, adlabScene: ADLAB_SCENE_OVERALL },
            deliveryCmds: [{ createCreativeInfo: { creativeType: 2, creativeSetting: { enableComment: true } } }],
            orderChannel: ORDER_CHANNEL_PC,
            // module 4127 (index~107 @64357-66421): Platform PC 1, Category Unknown 0, Content the page's path, Name "", CreateTemplate 0, the trace of the URL the page was opened with
            orderSourceTag: {
                Platform: 1, Category: 0, Content: formPath, Name: '', CreateTemplate: 0,
                Extension: { SelfCreateAdTrace: JSON.stringify(entryTag === null ? { aavid } : { aavid, enter_from_inside: entryTag }) },
            },
        },
    };
}

/** `OrderNameAutoGenTransformerForNormal` (index~95 @53383, module 39754): a name made from the clock, as a FALLBACK — the name field's value, merged later, replaces the value (the key keeps its place). */
export function fragmentOrderNameFallback(now = Date.now()) {
    const time = new Date(now + 8 * 3600e3).toISOString().slice(11, 19);
    return { transformer: 'OrderNameAutoGenTransformerForNormal', module: 39754, data: { orderName: `${beijingDate(0, now)}_商品全域投放_${time}` } };
}

/** The product field's `CreateOrderMultiForOverallProduct` (index~94 @42015, module 82355): the ids and their tags — no productChannels (the channel goes with the pair). `rows`: { id, tags }. */
export function fragmentProductsMulti(rows) {
    return {
        transformer: 'CreateOrderMultiForOverallProduct (product)', module: 82355,
        data: { deliveryCmds: [{ promotionObjectCmd: { productIDs: rows.map((r) => r.id), productTagList: rows.reduce((acc, r) => { acc[r.id] = r.tags; return acc; }, {}) } }] },
    };
}

/**
 * The materials field's `CreateOrderMultiForOverallProduct` (index~98 @26364, module 14866) for the default entry of each pair — no material added, none blocked — with the entry builder `W`
 * (@25166): { productId, awemeUID, channelInfo, isUserEdit, [deleteProductMaterials], createCreativeInfo { creativeType 2, creativeSetting { iesCoreUserId <the 抖音号>, creativeSource "" (the
 * nickname only once the drawer saved materials, @25922 / @12940 of index~13), hideInAweme true }, proceduralCreative { the three material lists [] and the two block lists [] } } }. The form's
 * own `createCreativeInfo.creativeSetting.hideInAweme` is true when any entry's is. `groups`: groupPairs.
 */
export function fragmentMultiMaterialsOverall(groups, { deleteProductMaterials = false } = {}) {
    const entries = [];
    for (const group of groups) {
        for (const aweme of group.awemes) {
            entries.push({
                productId: group.productId, awemeUID: aweme.uid, ...(aweme.channelInfo === undefined ? {} : { channelInfo: aweme.channelInfo }), isUserEdit: false,
                ...(deleteProductMaterials ? { deleteProductMaterials: false } : {}),
                createCreativeInfo: {
                    creativeType: 2,
                    creativeSetting: { iesCoreUserId: aweme.uid, creativeSource: '', hideInAweme: true },
                    proceduralCreative: { videoMaterial: [], imageMaterial: [], titleMaterial: [], blockVideoMaterial: [], blockImageMaterials: [] },
                },
            });
        }
    }
    return {
        transformer: 'CreateOrderMultiForOverallProduct (MultiAwemeMaterialInfo)', module: 14866,
        data: { deliveryCmds: [{ createMultiProductsCreative: entries, createCreativeInfo: { creativeSetting: { hideInAweme: entries.some((e) => e.createCreativeInfo.creativeSetting.hideInAweme) } } }] },
    };
}

/**
 * `MultiAwemeInfoCreateOrder` (index~101 @33921, module 74033): the union of the chosen 抖音号 (`rh`, @66667: the Set of the ids in the products' order), the multi marker (not the
 * 商城-only mode, so noAwemeUID false and isMultiAwemeUID true) and the placeholder "1" the page writes where the single form writes the 抖音号's own id.
 */
export function fragmentAwemeMulti(userIds) {
    return {
        transformer: 'MultiAwemeInfoCreateOrder', module: 74033,
        data: {
            extra: { boundUserID: userIds }, autoManageCmd: { noAwemeUID: false, isMultiAwemeUID: true },
            deliveryCmds: [{ promotionObjectCmd: { iesCoreUserId: '1' }, createCreativeInfo: { creativeSetting: { iesCoreUserId: '1' } } }],
        },
    };
}

/** `AwemeAutoPullTransformer` (index~101 @17446, module 18937), on an account whose whitelist has inAutoAwemeMaterial: the switch off and nothing blocked, as the field's value says. */
export function fragmentAutoPull() {
    return { transformer: 'AwemeAutoPullTransformer', module: 18937, data: { deliveryCmds: [{ promotionObjectCmd: { autoAwemeMaterial: false, blockAwemeUidList: [] } }] } };
}

/** `SmartShippingInsuranceCreateOrder` (index~95 @31150, module 64187): the mode the field holds (DISABLED 1, ACTIVATED 2; the page sets it from GetSmartShippingInsuranceSwitch.EnableOpen). */
export function fragmentShippingInsurance(mode) {
    return { transformer: 'SmartShippingInsuranceCreateOrder', module: 64187, data: { deliveryCmds: [{ deliveryStrategyCmd: { smartShippingInsuranceMode: mode } }] } };
}

/** `SmartInstallmentCreateOrder` (index~95 @26332, module 89388): the mode the field holds (DISABLED 1, ACTIVATED 2 where smart_installment_default_on_white_list). */
export function fragmentInstallment(mode) {
    return { transformer: 'SmartInstallmentCreateOrder', module: 89388, data: { deliveryCmds: [{ deliveryStrategyCmd: { smartInstallmentMode: mode } }] } };
}

// ---------------------------------------------------------------------------------------------------------------------
// 新版创建页 /create-ad/overall-product（2026-12-03 @qianchuan-vmok/qc-main-mono-uni-creation）专有 fragment

/**
 * 表单级 `PCOverallProductDefaultCreateOrderTransformer`（async__747.3857529a6f.js mod 92358 @26536 + async__384.b974f19822.js mod 70279 @302767）：
 * 复用 `fragmentBase` 的基础字段，仅按新版页面差异补充初始 `deliveryStrategyCmd: { smartBidType: 0 }` 并调整 `orderSourceTag` 键序为 Platform, Category, Name, Content, Extension, CreateTemplate。
 */
export function fragmentCreateAdBase({ formPath = NEW_FORM_PATH, aavid, entryTag } = {}) {
    const base = fragmentBase({ formPath, aavid, entryTag }).data;
    const tag = base.orderSourceTag;
    return {
        transformer: 'PCOverallProductDefaultCreateOrderTransformer', module: 92358,
        data: {
            ...base,
            deliveryCmds: [{ ...base.deliveryCmds[0], deliveryStrategyCmd: { smartBidType: SMART_BID_TYPES.custom } }],
            orderSourceTag: {
                Platform: tag.Platform, Category: tag.Category, Name: tag.Name, Content: tag.Content, Extension: tag.Extension, CreateTemplate: tag.CreateTemplate,
            },
        },
    };
}

/** 表单级 `PCUTMCreateOrderTransformer`（async__384.b974f19822.js mod 69686）：UTMParams 键序为 Source, Medium, Campaign, Term, Content, Id。 */
export function fragmentCreateAdUtm() {
    return {
        transformer: 'PCUTMCreateOrderTransformer', module: 69686,
        data: { UTMParams: { Source: '', Medium: '', Campaign: '', Term: '', Content: '', Id: '' } },
    };
}

/**
 * 新版创建页的 `PCMultiAwemeMaterialInfoCreateOrderForOverallProductTransformer`（async__384.b974f19822.js mod 47428 @430544）：
 * 复用 `fragmentMultiMaterialsOverall` 的条目结构，仅把 `creativeSetting.creativeSource` 替换为 `e.awemeInfo?.awemeUserInfo?.name ?? ""`（旧页默认空串，已在实盘存量计划 ad-detail-plus 核实）。
 */
export function fragmentCreateAdMaterials(groups, { deleteProductMaterials = false, creativeSources = {} } = {}) {
    const base = fragmentMultiMaterialsOverall(groups, { deleteProductMaterials }).data;
    const cmd = base.deliveryCmds[0];
    const entries = cmd.createMultiProductsCreative.map((entry) => {
        const pairKey = `${entry.productId}:${entry.awemeUID}`;
        const rawSource = Object.hasOwn(creativeSources, pairKey) ? creativeSources[pairKey]
            : Object.hasOwn(creativeSources, entry.awemeUID) ? creativeSources[entry.awemeUID] : '';
        const creativeSource = typeof rawSource === 'string' ? rawSource : '';
        return {
            ...entry,
            createCreativeInfo: {
                ...entry.createCreativeInfo,
                creativeSetting: { ...entry.createCreativeInfo.creativeSetting, creativeSource },
            },
        };
    });
    return {
        transformer: 'PCMultiAwemeMaterialInfoCreateOrderForOverallProductTransformer', module: 47428,
        data: { deliveryCmds: [{ ...cmd, createMultiProductsCreative: entries }] },
    };
}

// ---------------------------------------------------------------------------------------------------------------------
// The whole body

const badInput = (message) => new TypeError(`buildOverallProductBody: ${message}`);
const wholeOrNull = (v) => v === null || v === undefined || Number.isSafeInteger(v);

/**
 * The whole 乘方 create body for these decisions, and the fragments it was merged from (in the order the page runs them).
 * @param {object} p
 * @param {string} p.aavid          the advertiser account (it is in the trace text of orderSourceTag, never as a key; also in the query)
 * @param {string|null} p.entryTag  the tag the table's 新建 button puts on the visit (entryTagOf(table)): text, or null for the button that opens the form with aavid alone — required, no default
 * @param {{productId: string, awemeUid: string, channelInfo?: any}[]} p.pairs  the (product, 抖音号) pairs, at least one; `channelInfo` = the pair's row productInfo.channel, only when it has one
 * @param {{id: string, tags?: any}[]} p.products  a row for every product of the pairs (get-product-detail's: the id and ecpProductTagList)
 * @param {string} p.budgetUnits    the day budget in 1/100000 yuan, as text
 * @param {number|string} p.roi     the ROI goal (the 乘方 form has 控成本 only)
 * @param {{scheduleType: number, startDate?: number|null, endDate?: number|null}} p.schedule
 * @param {number} p.qcpx           1 or 2
 * @param {string} p.name
 * @param {boolean|null} p.aigc     enableAigcCreative: true, false, or null for no key (aigcDecision)
 * @param {boolean} p.autoAweme     the auto-pull field exists (whitelist inAutoAwemeMaterial): autoAwemeMaterial false, blockAwemeUidList []
 * @param {boolean} p.deleteProductMaterials  materialsFlag(whitelist)
 * @param {number|null} [p.shippingInsuranceMode]  smartShippingInsuranceMode, or null for no key (only an account with inSmartShippingInsuranceWhiteList)
 * @param {number|null} [p.installmentMode]        smartInstallmentMode, or null for no key (only an account with inSmartInstallmentWhiteList)
 * @param {number[]} [p.costItems]  the cost items (default COST_ITEMS)
 * @param {number} [p.now]          the clock of the name fallback (never visible: the name replaces it)
 */
export function buildOverallProductBody(p) {
    if (typeof p.aavid !== 'string' || p.aavid === '') throw badInput('aavid is required');
    if (p.entryTag !== null && !(typeof p.entryTag === 'string' && p.entryTag !== '')) throw badInput('entryTag must be null or text (entryTagOf(table) makes it)');
    if (!Array.isArray(p.pairs) || p.pairs.length === 0) throw badInput('at least one (product, 抖音号) pair is needed');
    const seen = new Set();
    for (const pair of p.pairs) {
        if (pair === null || typeof pair !== 'object' || !isId(pair.productId) || !isId(pair.awemeUid)) throw badInput('ids are text (digits, no leading zero): a pair is { productId, awemeUid }');
        const key = `${pair.productId}:${pair.awemeUid}`;
        if (seen.has(key)) throw badInput('a plan names the same pair twice');
        seen.add(key);
    }
    const groups = groupPairs(p.pairs);
    if (groups.length > MAX_PRODUCTS) throw badInput(`the page allows at most ${MAX_PRODUCTS} products in a plan (got ${groups.length})`);
    for (const g of groups) {
        if (g.awemes.length > MAX_AWEME_PER_PRODUCT) throw badInput(`the page allows at most ${MAX_AWEME_PER_PRODUCT} 抖音号 under one product (got ${g.awemes.length})`);
    }
    if (!Array.isArray(p.products)) throw badInput('products is a list of { id, tags } rows');
    const rows = groups.map((g) => {
        const row = p.products.find((r) => r !== null && typeof r === 'object' && r.id === g.productId);
        if (row === undefined) throw badInput(`products has no row for product ${g.productId}`);
        return { id: row.id, tags: row.tags };
    });
    if (typeof p.budgetUnits !== 'string' || !/^[1-9]\d*$/.test(p.budgetUnits)) throw badInput('budgetUnits is the amount in 1/100000 yuan as text of digits');
    if (!(typeof p.roi === 'number' ? Number.isFinite(p.roi) : typeof p.roi === 'string' && p.roi.trim() !== '')) throw badInput('a 控成本 plan needs the ROI goal (the 乘方 form has no 放量 option)');
    if (p.qcpx !== 1 && p.qcpx !== 2) throw badInput('qcpx must be 1 or 2');
    if (typeof p.name !== 'string' || p.name.trim() === '') throw badInput('name is required');
    if (p.aigc !== null && typeof p.aigc !== 'boolean') throw badInput('aigc must be true, false or null (no key)');
    if (typeof p.autoAweme !== 'boolean') throw badInput('autoAweme must be true or false');
    if (typeof p.deleteProductMaterials !== 'boolean') throw badInput('deleteProductMaterials must be true or false');
    if (!wholeOrNull(p.shippingInsuranceMode)) throw badInput('shippingInsuranceMode must be a whole number or null');
    if (!wholeOrNull(p.installmentMode)) throw badInput('installmentMode must be a whole number or null');
    const costItems = p.costItems ?? COST_ITEMS;
    if (!Array.isArray(costItems) || costItems.length === 0 || !costItems.every((n) => Number.isSafeInteger(n))) throw badInput('costItems is a list of whole numbers');
    const formPath = p.formPath ?? FORM_PATH;
    if (formPath !== FORM_PATH && formPath !== NEW_FORM_PATH) throw badInput(`formPath must be ${FORM_PATH} or ${NEW_FORM_PATH}`);
    const shipping = p.shippingInsuranceMode ?? null;
    const installment = p.installmentMode ?? null;
    const userIds = [...new Set(groups.flatMap((g) => g.awemes.map((a) => a.uid)))];
    if (formPath === NEW_FORM_PATH) {
        const creativeSources = { ...(p.creativeSources ?? {}) };
        for (const pair of p.pairs) {
            if (typeof pair.creativeSource === 'string') creativeSources[`${pair.productId}:${pair.awemeUid}`] = pair.creativeSource;
        }
        // 新版创建页 /create-ad/overall-product 的精确 layout merge 顺序（async__747.3857529a6f.js @124076..144226）
        const createAdFragments = [
            fragmentCreateAdBase({ formPath, aavid: p.aavid, entryTag: p.entryTag }),
            fragmentCreateAdUtm(),
            label(fragmentStarCreative(false), 'PCMultiAwemeEnableStarCreativeCreateOrderForOverallProductTransformer', 6318),
            ...(p.autoAweme ? [label(fragmentAutoPull(), 'PCAwemeAutoPullCreateOrderForOverallProductTransformer', 9550)] : []),
            label(fragmentProductsMulti(rows), 'PCProductInfoCreateOrderForOverallProductTransformer', 84768),
            fragmentCreateAdMaterials(groups, { deleteProductMaterials: p.deleteProductMaterials, creativeSources }),
            label(fragmentAwemeMulti(userIds), 'PCMultiAwemeInfoCreateOrderForOverallProductTransformer', 98031),
            label(fragmentAigc(p.aigc), 'EnableAigcCreativeCreateOrderForOverallProduct', 25445),
            label(fragmentOverallCostItems(costItems), 'PCOverallRoiCostItemsCreateOrderForOverallProductTransformer', 2481),
            label(fragmentRoiGoal(p.roi), 'PCRoiGoalCreateOrderForOverallProductTransformer', 54037),
            label(fragmentDeepExternalAction(EXTERNAL_ACTION_PURE_PAY_ROI), 'PCDeepExternalActionCreateOrderTransformer', 12093),
            label(fragmentBudget(p.budgetUnits), 'CreateOrder (budget)', 23837),
            label(fragmentSchedule(p.schedule), 'PCScheduleDateCreateOrderForOverallProductTransformer', 24877),
            label(fragmentQcpx(p.qcpx), 'PCQcpxCreateOrderTransformer', 50840),
            ...(shipping === null ? [] : [label(fragmentShippingInsurance(shipping), 'PCSmartShippingInsuranceCreateOrderTransformer', 83455)]),
            ...(installment === null ? [] : [label(fragmentInstallment(installment), 'CreateOrder (installment)', 47579)]),
            label(fragmentOrderName(p.name), 'PCOrderNameCreateOrderTransformer', 92358),
        ];
        return { body: mergeFragments(createAdFragments), fragments: createAdFragments };
    }
    const fragments = [
        fragmentBase({ aavid: p.aavid, entryTag: p.entryTag }),
        fragmentOrderNameFallback(p.now),
        fragmentUtm(),
        fragmentProductsMulti(rows),
        fragmentMultiMaterialsOverall(groups, { deleteProductMaterials: p.deleteProductMaterials }),
        fragmentAwemeMulti(userIds),
        ...(p.autoAweme ? [fragmentAutoPull()] : []),
        label(fragmentAigc(p.aigc), 'EnableAigcCreativeCreateOrderForOverallProduct', 93653),
        label(fragmentStarCreative(false), 'MultiAwemeEnableStarCreativeCreateOrderForOverallProduct', 79772),
        label(fragmentDeepExternalAction(EXTERNAL_ACTION_PURE_PAY_ROI), 'CreateOrderForUniPromLive (deepExternalAction)', 727),
        label(fragmentSmartBidType(SMART_BID_TYPES.custom), 'SmartBidTypeCreateOrderForOverallProduct', 71826),
        label(fragmentOverallCostItems(costItems), 'CreateOrderForOverallProduct (overallROICostItems)', 60370),
        fragmentRoiGoal(p.roi),
        fragmentBudget(p.budgetUnits),
        fragmentSchedule(p.schedule),
        fragmentQcpx(p.qcpx),
        ...(shipping === null ? [] : [fragmentShippingInsurance(shipping)]),
        ...(installment === null ? [] : [fragmentInstallment(installment)]),
        fragmentOrderName(p.name),
    ];
    return { body: mergeFragments(fragments), fragments };
}
