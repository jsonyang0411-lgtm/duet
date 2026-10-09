// The body of the 千川 plan-create request, built the way the front end builds it, and the checks the page makes before it sends it.
// Not a command: it exports no `run`. Pure: no browser, no network.
//
// HOW THE PAGE BUILDS THE BODY (bundle store qianchuan, `…/qc/uni-creation/static/js/`, read 2026-09-29; citations are "file @offset"):
// the create page is a form engine (module 35926, index~68.ece3d816.js). Submitting it runs every field's validators; if none is an
// error, `transformerRunner.run()` calls the form-level transformers and the transformers of every field whose display is not "none"
// (a field inherits "none" from a parent: @88941), then `mergeAll` MERGES their outputs with lodash `merge` (module 90310 is
// createAssigner(baseMerge): objects merge key by key, ARRAYS MERGE BY INDEX, an undefined source value never overwrites) into ONE
// object (@76193, @77509), and the submit function POSTs that object as it is: `httpRequest({url:"/ad/api/creation/v1/ad/create",
// method:"POST",data:e})` (creationFormSubmit, index~95.ad45bf2f.js @50491). Nothing else is added to the body — there is no separate
// "base" object: the form-level transformer `uni-product-create-order` (index~107.3efcb64e.js @34819) carries the base keys (aavid,
// marGoal, campaignScene, campaignType, orderChannel, extra, autoManageCmd and one deliveryCmds entry), the other form-level
// transformer adds UTMParams (index~95 @51127), and each field adds its own piece. Because deliveryCmds is an array merged by index,
// every field's `deliveryCmds:[{…}]` lands in the SAME single element. This file reproduces exactly that: one function per page
// transformer (FRAGMENTS below, named after the page's transformer and cited), and `mergeFragments`, a lodash-merge for plain data.
//
// GRADE OF THE EVIDENCE: B — built from the page's own front-end code, read and cited; not seen on the wire (no create request has been
// captured: a capture of the submit has to be intercepted, see the handoff's evidence requests). What is said here as fact is what the
// code does; what the platform accepts is not known from this file.
//
// WHICH PAGE THIS IS: 全域推广 · 推商品, /uni-creation/product (route UniCreationProduct, index~107 @…; marGoal 1). Fields reproduced
// with the page's DEFAULT for everything not chosen by the caller: 抖音号, 商品, 投放方式 (控成本 or 放量), 日预算, ROI 目标 (控成本 only),
// 深度转化目标 (净成交ROI), 投放时间 (长期投放 or a start / end), 智能优惠券, AIGC 动态创意, 计划名称; materials are 智能优选 only (no
// self-selected material, no excluded material). Not reproduced (and so not offered): 成本优化范围 = 综合营销ROI (the page's default is
// BASIC, cost items []), 自选素材 / 图片 / 图文, 千川星选素材 on, 转投 / 复制 (transfer).

// ---------------------------------------------------------------------------------------------------------------------
// The page's constants (each with where it is defined)

/** marGoal VideoPromGoods (推商品) — index~1.94e575d6.js @… enum `$w` of module 29745: Unknown 0, VideoPromGoods 1, LivePromGoods 2, BrandExposure 3, All 10. */
export const MAR_GOAL_PRODUCT = 1;
/** campaignScene NON_SCENE — module 29745 `XA` (ALL -1, NON_SCENE 0 …). */
export const CAMPAIGN_SCENE_NON_SCENE = 0;
/** campaignType Feed — module 7408 (index~94.902dbf29.js @56633) `mL`: All 0, Feed 1, Search 2, Mall 1001. */
export const CAMPAIGN_TYPE_FEED = 1;
/** orderChannel PC — module 29745 `xy` (index~1.94e575d6.js @5065): Unknown 0, PC 1, DOUPLUS 2, DOUSHOP 3, SMBPC 4. */
export const ORDER_CHANNEL_PC = 1;
/** AdvertiserRole.InternalAccount — uni-creation index~95.ad45bf2f.js @58787; the submit gate skips the shop limit for role 104. */
export const ADVERTISER_ROLE_INTERNAL_ACCOUNT = 104;
/** budgetMode PERDAY — module 49631 `xoX` (index~0.cd198f19.js): INFINITE -1, PERDAY 0, TOTAL 1. */
export const BUDGET_MODE_PERDAY = 0;
/** smartBidType — module 49631 `lO2` (index~0.cd198f19.js @3836) and the page's own option table `{0:"控成本投放",7:"放量投放"}` (module 7408 `FH`). */
export const SMART_BID_TYPES = Object.freeze({ custom: 0, nobid: 7 });
/** scheduleType — module 49631 `Ixo` (index~0.cd198f19.js @3725): FROMTIME 1 (从今天起长期投放), STARTEND 2, DAYS 3, WEEKLY 4. Only the first two are offered. */
export const SCHEDULE_TYPES = Object.freeze({ fromTime: 1, startEnd: 2 });
/** deepExternalAction PurePayROI (净成交ROI) — the create initializer of the ROI-type field (index~102.acf80a42.js @4051 `ExternalAction.PurePayROI`); enum value 576 (module 67892: `L[L.PurePayROI=576]`, and module 58323 `w3I`). */
export const EXTERNAL_ACTION_PURE_PAY_ROI = 576;
/** QcpxMode (智能优惠券) — module 67892: UNSUPPORTTED 0, DISABLED 1, ACTIVATED 2. The create default is ACTIVATED (index~95 @23346). */
export const QCPX_MODES = Object.freeze({ off: 1, on: 2 });
/** Material types — module 98878 `cX` (index~99.427dcbb9.js @56162): LiveRoom 1, SmartSelect 2, SelfSelect 3. The product page's create default is [SmartSelect] (index~97.8cca5ec6.js @54684). */
export const MATERIAL_TYPES = Object.freeze({ smartSelect: 2, selfSelect: 3 });
/** The picker's limit: `maxSize:30` products (index~107 form config). */
export const MAX_PRODUCTS = 30;
/** Budget bounds in yuan — module 70247 (index~94.902dbf29.js @63286): dM 30 (放量 minimum), zQ 300 (控成本 minimum), RV 999999999.99 (maximum). */
export const BUDGET_LIMITS = Object.freeze({ custom: { min: '300', max: '999999999.99' }, nobid: { min: '30', max: '999999999.99' } });
/** The ROI goal's range: 0.01 ~ 10000, at most two decimals (module 28184 `y`, index~103 @43937; module 46374). */
export const ROI_LIMITS = Object.freeze({ min: 0.01, max: 10000 });
/** The page's latest selectable date: `maxSelectDate:"2038-01-01"` (schedule field, index~107 form config). */
export const MAX_SCHEDULE_DATE = '2038-01-01';

// ---------------------------------------------------------------------------------------------------------------------
// lodash merge, for plain JSON-like data (the engine's `mergeAll`: module 90310 = createAssigner(baseMerge))

const isPlain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v) && (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null);
const isObj = (v) => v !== null && typeof v === 'object';

/**
 * lodash `merge(target, source)` for plain data: a plain object merges key by key, an array merges by INDEX (a longer source appends),
 * a null or a scalar replaces, and an `undefined` source value only creates the key when the target has none (it never overwrites).
 * `__proto__`, `constructor` and `prototype` are never merged (lodash skips them too). Mutates and returns `target`.
 */
export function lodashMerge(target, source) {
    if (!isObj(source)) return target;
    for (const key of Object.keys(source)) {
        if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
        const src = source[key];
        const obj = target[key];
        if (isObj(src) && (Array.isArray(src) || isPlain(src))) {
            let next;
            if (Array.isArray(src)) next = Array.isArray(obj) ? obj : [];
            else next = isObj(obj) && !Array.isArray(obj) ? obj : {};
            lodashMerge(next, src);
            target[key] = next;
        } else if (src === undefined) {
            if (!(key in target)) target[key] = undefined;
        } else if (!Object.is(obj, src)) {
            target[key] = src;
        }
    }
    return target;
}

/** The engine's `mergeAll`: outputs merged in order into a new object (an output that is undefined adds nothing). */
export function mergeFragments(fragments) {
    const out = {};
    for (const f of fragments) lodashMerge(out, f.data);
    return out;
}

/** The page's `cA` helper (index~95 module 38462): a shallow copy without the keys whose value is undefined. */
const compact = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));

// ---------------------------------------------------------------------------------------------------------------------
// One function per page transformer. Each returns `{ transformer, module, data }`: the page transformer's id, the module that defines
// it (index~ file in the comment) and what its callback returns for the value the field holds.

/** Form-level `uni-product-create-order` (index~107.3efcb64e.js @34819): the base keys and the first deliveryCmds element. */
export function fragmentBase({ aavid, userId }) {
    return {
        transformer: 'uni-product-create-order', module: 56549,
        data: compact({
            aavid, marGoal: MAR_GOAL_PRODUCT, campaignScene: CAMPAIGN_SCENE_NON_SCENE, campaignType: CAMPAIGN_TYPE_FEED, orderChannel: ORDER_CHANNEL_PC,
            extra: { boundUserID: userId ? [userId] : undefined },
            autoManageCmd: { enableAutoManage: true, autoManageStrategyCmd: 0, enableFollowMaterial: false, enableAutoPause: false, adlabMode: 1 },
            deliveryCmds: [{
                createCreativeInfo: { creativeSetting: { iesCoreUserId: userId } },
                // brotherAdID is only set by a transfer; a create carries an EMPTY deliveryExtra (the key is still there).
                deliveryExtra: { brotherAdID: undefined },
                deliveryStrategyCmd: { budgetMode: BUDGET_MODE_PERDAY },
                promotionObjectCmd: { iesCoreUserId: userId },
            }],
        }),
    };
}

/** Form-level `GetUTMTransformer` (index~95.ad45bf2f.js @51127): a page opened without utm_* parameters sends six empty strings. */
export function fragmentUtm() {
    return { transformer: 'GetUTMTransformer', module: 92067, data: { UTMParams: { Campaign: '', Medium: '', Source: '', Term: '', Content: '', Id: '' } } };
}

/** `AwemeInfoTransformer` (index~101.3f084509.js @23104): the chosen 抖音号. */
export function fragmentAweme({ userId }) {
    return {
        transformer: 'AwemeInfoTransformer', module: 26298,
        data: { extra: { boundUserID: userId ? [userId] : undefined }, deliveryCmds: [{ promotionObjectCmd: { iesCoreUserId: userId }, createCreativeInfo: { creativeSetting: { iesCoreUserId: userId } } }] },
    };
}

/**
 * Product field `CreateOrder` (index~94.902dbf29.js @41096). `rows` are the picker's rows: { id, channel (the row's channelInfo.channel, or
 * null/undefined when there is none), tags (its ecpProductTagList, or undefined) }. A channel is sent only when it is truthy.
 */
export function fragmentProducts(rows) {
    return {
        transformer: 'CreateOrder (product)', module: 82355,
        data: {
            deliveryCmds: [{
                promotionObjectCmd: {
                    productIDs: rows.map((r) => r.id),
                    productChannels: rows.reduce((acc, r) => (r.channel ? { ...acc, [r.id]: r.channel } : acc), {}),
                    productTagList: rows.reduce((acc, r) => { acc[r.id] = r.tags; return acc; }, {}),
                },
            }],
        },
    };
}

/** Deep-conversion field (`CreateOrderForUniPromProduct`, index~102.acf80a42.js @6865): the value is the ROI type, PurePayROI by default. */
export function fragmentDeepExternalAction(value = EXTERNAL_ACTION_PURE_PAY_ROI) {
    return { transformer: 'CreateOrderForUniPromProduct (deepExternalAction)', module: 51563, data: { deliveryCmds: [{ deliveryStrategyCmd: { deepExternalAction: value } }] } };
}

/** `SmartBidTypeTransformer` (index~103.c9aeb40a.js @69376). */
export function fragmentSmartBidType(smartBidType) {
    return { transformer: 'SmartBidTypeTransformer', module: 71826, data: { deliveryCmds: [{ deliveryStrategyCmd: { smartBidType } }] } };
}

/** `CreateOrderForUniPromProduct` of the cost-items field (index~102.acf80a42.js @53758): the default 成本优化范围 is BASIC, so the list is empty. */
export function fragmentOverallCostItems(items = []) {
    return { transformer: 'CreateOrderForUniPromProduct (overallROICostItems)', module: 60370, data: { deliveryCmds: [{ deliveryStrategyCmd: { overallROICostItems: [...items].sort((a, b) => a - b) } }] } };
}

/**
 * The estimate field's `EstimateCreateOrderForUniPromProduct` (index~102.acf80a42.js @38959): only for 放量 (for 控成本 the field is display none and the page's
 * callback returns {}). The value is the 权益预估 the page fetched; its five fields go to deliveryExtra under the names the request uses (an undefined one drops out).
 */
export function fragmentEstimate(value) {
    return {
        transformer: 'EstimateCreateOrderForUniPromProduct', module: 38227,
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

/** Budget `CreateOrder` (index~95.ad45bf2f.js @8128): the amount in 1/100000 yuan as text, per-day mode. */
export function fragmentBudget(units) {
    return { transformer: 'CreateOrder (budget)', module: 36520, data: { deliveryCmds: [{ deliveryStrategyCmd: { budget: String(units), budgetMode: BUDGET_MODE_PERDAY } }] } };
}

/** ROI-goal `CreateOrder` (index~103.c9aeb40a.js @35627): a NUMBER. Its field is hidden (display none) for 放量, so it is not part of a 放量 request. */
export function fragmentRoiGoal(roi) {
    return { transformer: 'CreateOrder (roi2 goal)', module: 1834, data: { deliveryCmds: [{ deliveryStrategyCmd: { ecpRoi2Goal: Number(roi) } }] } };
}

/** Schedule `CreateOrder` (index~104.a7ab25ba.js @8918): startTime / endTime are Unix SECONDS as text, absent for a long-running plan. */
export function fragmentSchedule({ scheduleType, startDate = null, endDate = null }) {
    return {
        transformer: 'CreateOrder (schedule)', module: 1071,
        data: { deliveryCmds: [{ deliveryStrategyCmd: { scheduleType, startTime: startDate ? String(startDate) : undefined, endTime: endDate ? String(endDate) : undefined } }] },
    };
}

/** `QcpxCreateOrder` (index~95.ad45bf2f.js @24499): 智能优惠券 mode (ACTIVATED 2 is the page's default). */
export function fragmentQcpx(mode) {
    return { transformer: 'QcpxCreateOrder', module: 86302, data: { deliveryCmds: [{ deliveryStrategyCmd: { QCPXMode: mode } }] } };
}

/** `MaterialTypeCreateOrderForUniPromProduct` (index~98.ff8538f0.js @8061): smart selection on, self selection off for the default value [SmartSelect]. */
export function fragmentMaterialType(types = [MATERIAL_TYPES.smartSelect]) {
    return {
        transformer: 'MaterialTypeCreateOrderForUniPromProduct', module: 96751,
        data: { autoManageCmd: { enableSmartSelectMaterial: types.includes(MATERIAL_TYPES.smartSelect) }, deliveryCmds: [{ createCreativeInfo: { enableSelfSelectMaterial: types.includes(MATERIAL_TYPES.selfSelect) } }] },
    };
}

/**
 * `createMultiProductsCreative` for the 智能优选-only case (index~98.ff8538f0.js @61705, the function of module 9741, with no self-selected
 * creative: `!Object.keys(n||{}).includes(d)||!m` is true for every product). One element per product: the page's first `.map` gives
 * { createCreativeInfo: { blockVideoMaterial, blockImageMaterials, creativeSetting: { hideInAweme: true } }, productId, isUserEdit: false,
 * deleteProductMaterials: true } and the second `.map` keeps productId, isUserEdit, deleteProductMaterials ONLY when the account has the
 * whitelist flag `uni_material_unlimited`, and rebuilds createCreativeInfo as { creativeType: 2, creativeSetting: { iesCoreUserId: the aweme's
 * user id, creativeSource: the aweme's nickname, hideInAweme }, proceduralCreative: { videoMaterial, imageMaterial, titleMaterial (all
 * undefined), blockVideoMaterial, blockImageMaterials } }. No material is excluded (the two block lists are empty).
 */
export function fragmentMultiMaterials({ userId, nickName, productIds, deleteProductMaterials = false }) {
    return {
        transformer: 'CreateOrderForUniPromProduct (MultiMaterialInfo)', module: 52809,
        data: {
            deliveryCmds: [{
                createMultiProductsCreative: productIds.map((productId) => ({
                    productId,
                    isUserEdit: false,
                    ...(deleteProductMaterials ? { deleteProductMaterials: true } : {}),
                    createCreativeInfo: {
                        creativeType: 2,
                        creativeSetting: { iesCoreUserId: userId, creativeSource: nickName, hideInAweme: true },
                        proceduralCreative: { videoMaterial: undefined, imageMaterial: undefined, titleMaterial: undefined, blockVideoMaterial: [], blockImageMaterials: [] },
                    },
                })),
            }],
        },
    };
}

/** `EnableAigcCreativeCreateOrderForUniPromProduct` (index~96.c258eb5f.js @64689): sent only when the account's feature flag is on (`enabled` null: it is off, the page sends nothing). */
export function fragmentAigc(enabled) {
    return { transformer: 'EnableAigcCreativeCreateOrderForUniPromProduct', module: 93653, data: enabled === null ? {} : { autoManageCmd: { enableAigcCreative: enabled } } };
}

/** Star-creative `CreateOrder` (index~97.8cca5ec6.js @10952): false unless 成本优化范围 is 综合营销ROI with the star item (not offered). */
export function fragmentStarCreative(enabled = false) {
    return { transformer: 'CreateOrder (star creative)', module: 63352, data: { autoManageCmd: { enableStarCreative: enabled } } };
}

/** `OrderNameCreateOrder` (index~95.ad45bf2f.js @19170): the trimmed name, nothing when it is blank. */
export function fragmentOrderName(name) {
    const trimmed = String(name ?? '').trim();
    return { transformer: 'OrderNameCreateOrder', module: 99359, data: trimmed ? { orderName: trimmed } : undefined };
}

/**
 * The whole 推商品 create body for these decisions, and the fragments it was merged from (in the order the page runs them: the two
 * form-level transformers, then the fields in layout order).
 * @param {object} p
 * @param {string} p.aavid           the advertiser account (also in the query)
 * @param {{userId: string, nickName: string}} p.aweme
 * @param {{id: string, channel?: number|null, tags?: any}[]} p.products
 * @param {'custom'|'nobid'} p.bid   控成本 (custom) or 放量 (nobid: no ROI goal, plus the estimate)
 * @param {string} p.budgetUnits     the day budget in 1/100000 yuan, as text
 * @param {number|string|null} p.roi the ROI goal (控成本 only)
 * @param {{scheduleType: number, startDate?: number|null, endDate?: number|null}} p.schedule
 * @param {number} p.qcpx            1 or 2
 * @param {boolean|null} p.aigc      the AIGC value, or null when the account's feature flag is off
 * @param {boolean} [p.deleteProductMaterials]  the whitelist flag uni_material_unlimited
 * @param {string} p.name
 * @param {object|null} [p.estimate]  the 放量 权益预估 (readSuggestedEstimate): required for a 放量 plan, its fragment is merged right after the budget as on the page
 */
export function buildUniProductBody(p) {
    if (p.bid !== 'custom' && p.bid !== 'nobid') throw new TypeError(`buildUniProductBody: bid must be custom or nobid (got ${String(p.bid).slice(0, 40)})`);
    if (p.bid === 'custom' && (p.roi === null || p.roi === undefined)) throw new TypeError('buildUniProductBody: a 控成本 plan needs its ROI goal');
    if (p.bid === 'nobid' && p.roi !== null && p.roi !== undefined) throw new TypeError('buildUniProductBody: a 放量 plan has no ROI goal (its field is hidden on the page)');
    if (p.bid === 'nobid' && (p.estimate === null || p.estimate === undefined)) throw new TypeError('buildUniProductBody: a 放量 plan needs its 权益预估 (the estimate field is visible for 放量 and its value is sent)');
    const { userId, nickName } = p.aweme;
    const fragments = [
        fragmentBase({ aavid: p.aavid, userId }),
        fragmentUtm(),
        fragmentAweme({ userId }),
        fragmentProducts(p.products),
        fragmentDeepExternalAction(),
        fragmentSmartBidType(SMART_BID_TYPES[p.bid]),
        fragmentOverallCostItems([]),
        fragmentBudget(p.budgetUnits),
        ...(p.bid === 'nobid' ? [fragmentEstimate(p.estimate)] : []),
        ...(p.bid === 'custom' ? [fragmentRoiGoal(p.roi)] : []),
        fragmentSchedule(p.schedule),
        fragmentQcpx(p.qcpx),
        fragmentMaterialType([MATERIAL_TYPES.smartSelect]),
        fragmentMultiMaterials({ userId, nickName, productIds: p.products.map((r) => r.id), deleteProductMaterials: p.deleteProductMaterials === true }),
        fragmentAigc(p.aigc),
        fragmentStarCreative(false),
        fragmentOrderName(p.name),
    ];
    return { body: mergeFragments(fragments), fragments };
}

// ---------------------------------------------------------------------------------------------------------------------
// The checks the page makes before it sends (each with the rule's source); what only the platform knows is left to it.

/** A usage-style problem: a plain Error whose `message` is the reason (the command turns it into its own usage error). */
export class CreateInputError extends Error {
    constructor(message) { super(message); this.name = 'CreateInputError'; }
}
const bad = (message) => { throw new CreateInputError(message); };

/** A decimal amount with at most two decimals ("300", "300.5", "0.01"); a leading zero, a sign, an exponent or a blank is refused. Returns { text, cents }. */
export function parseAmount(value, what) {
    const text = typeof value === 'number' ? (Number.isFinite(value) ? String(value) : '') : String(value ?? '').trim();
    if (text === '') bad(`${what} is required`);
    if (!/^\d+(\.\d+)?$/.test(text)) bad(`${what} must be a plain decimal number (digits, at most two decimals; got "${text.slice(0, 40)}")`);
    if (/^0\d/.test(text)) bad(`${what}: a number cannot start with 0 ("${text.slice(0, 40)}")`);
    const [whole, frac = ''] = text.split('.');
    if (frac.length > 2) bad(`${what} allows at most two decimals (got "${text.slice(0, 40)}")`);
    return { text, cents: BigInt(whole) * 100n + BigInt(frac.padEnd(2, '0')) };
}

const centsOf = (yuanText) => parseAmount(yuanText, 'limit').cents;

/**
 * The day budget: the page's chain (module 50652 `E`: number format, then range). 控成本: the page's own bounds, 300 ~ 999999999.99 yuan, checked here. 放量: the range is
 * `budgetMin || 30` ~ `budgetMax || 999999999.99` where the platform's own numbers (get-suggested-budget) may replace the defaults, so only the number format and
 * "more than 0" are checked here and budgetRangeProblem checks the range once the platform has answered. Returns the amount as the page sends it: String(yuan × 100000) —
 * the page's `_v` (module 76731, index~95 @41781: `multiply(1e5).value.toFixed(0)`), done here on integers.
 * @returns {{ yuan: string, units: string }}
 */
export function checkBudget(value, bid) {
    if (!Object.hasOwn(BUDGET_LIMITS, bid)) bad(`no budget rule for the bid type "${String(bid).slice(0, 40)}"`);
    const { text, cents } = parseAmount(value, 'budget (yuan)');
    if (bid === 'nobid') {
        if (cents < 1n) bad('budget must be more than 0 yuan (the range for 放量 is checked against what the platform answers)');
    } else {
        const limit = BUDGET_LIMITS[bid];
        if (cents < centsOf(limit.min) || cents > centsOf(limit.max)) {
            bad(`budget must be between ${limit.min} and ${Number(limit.max).toLocaleString('en-US')} yuan for 控成本 (the page: 预算不少于${limit.min}元，不超过${Number(limit.max).toLocaleString('en-US')}元)`);
        }
    }
    return { yuan: text, units: String(cents * 1000n) };
}

/**
 * A 放量 plan's budget against the range the page holds (module 50652 `h`): `budgetMin || 30` to `budgetMax || 999999999.99` yuan, where the platform's own
 * min / max (get-suggested-budget) count only when that answer carried a budget at all (the page fills its `suggestBudget` only then; module 55446 `P`, index~95 @3735).
 * Returns the page's message when the amount is outside the range, or null.
 * @param {string} yuanText
 * @param {{ budget: number|null, budgetMin: number|null, budgetMax: number|null }|null} suggested  readSuggestedBudget's answer, or null for none
 */
export function budgetRangeProblem(yuanText, suggested) {
    const { cents } = parseAmount(yuanText, 'budget (yuan)');
    const use = suggested !== null && suggested !== undefined && suggested.budget !== null && suggested.budget !== undefined;
    const min = use && suggested.budgetMin ? Math.round(suggested.budgetMin * 100) : Number(centsOf(BUDGET_LIMITS.nobid.min));
    const max = use && suggested.budgetMax ? Math.round(suggested.budgetMax * 100) : Number(centsOf(BUDGET_LIMITS.nobid.max));
    if (Number(cents) >= min && Number(cents) <= max) return null;
    return `预算不少于${min / 100}元，不超过${Number(max / 100).toLocaleString('en-US')}元，请正确输入`;
}

/** The ROI goal: 0.01 ~ 10000, at most two decimals (module 28184 `y` and module 46374). Returns the number the page sends (Number(text)). */
export function checkRoi(value) {
    const { text, cents } = parseAmount(value, 'ROI goal');
    if (cents < 1n || cents > 1000000n) bad(`ROI goal must be between ${ROI_LIMITS.min} and ${ROI_LIMITS.max.toLocaleString('en-US')}, at most two decimals (the page: 支持范围：0.01 ~ 10,000，最多两位小数)`);
    return Number(text);
}

/** The page's length rule (module 99359 `nI`): characters in [\u4e00-\u9fff！，。；：（）？] count 2, the rest 1; more than 100 is refused. */
export function nameWeight(name) {
    return String(name ?? '').replace(/[\u4e00-\u9fff！，。；：（）？]/g, '00').length;
}

/**
 * Emoji, as far as the page's emoji-regex library would find them: emoji presentation, a symbol followed by the emoji variation selector,
 * a modifier sequence, a flag, a keycap. Text symbols without a selector (©, ®, ™) are NOT emoji here. An approximation of that library.
 */
export const EMOJI = /\p{Emoji_Presentation}|\p{Emoji}️|\p{Emoji_Modifier_Base}\p{Emoji_Modifier}|[\u{1F1E6}-\u{1F1FF}]{2}|[0-9#*]️?⃣/u;

/** The plan name: not blank, at most 100 by the page's weight (50 Chinese characters), no emoji (module 99359 class A: checkLength, checkEmoji). Returns the trimmed name. */
export function checkName(value) {
    const raw = String(value ?? '');
    const trimmed = raw.trim();
    if (trimmed === '') bad('name is required (the page: 请输入计划名称)');
    if (nameWeight(raw) > 100) bad('the plan name is too long: at most 50 Chinese characters or 100 other characters (the page: 计划名称长度不超过50个字，请正确输入)');
    if (EMOJI.test(raw)) bad('the plan name must not contain emoji (the page: 禁止输入emoji表情)');
    return trimmed;
}

/**
 * "YYYY-MM-DD" or "YYYY-MM-DD HH:mm" in Beijing time (UTC+8) as Unix seconds; a date that does not exist is refused.
 * A date alone is a whole DAY, the way the page's date picker sets it (the picker is date-only, `type:"date"` `YYYY-MM-DD`; qianchuan uni-creation, index~60.8efd7e7e.js @19400:
 * a click on the start day stores `startOf("day")`, a click on the end day `endOf("day")`, and the schedule field's own defaults and quick picks do the same, index~18.b3827874.js
 * @60300): as a start it is that day's first second (00:00:00), and with `endOfDay` — an END — its last second (23:59:59). A time ("YYYY-MM-DD HH:mm") is taken as given (HH:mm:00)
 * either way; the page's picker has no time field, so it never sends one and the platform decides what it does with it.
 */
export function beijingToUnix(text, what, { endOfDay = false } = {}) {
    const m = /^(\d{4})-(\d{2})-(\d{2})(?: (\d{2}):(\d{2}))?$/.exec(String(text ?? '').trim());
    if (!m) bad(`${what} must look like "YYYY-MM-DD" or "YYYY-MM-DD HH:mm" (Beijing time; got "${String(text ?? '').slice(0, 40)}")`);
    const [year, month, day, hour, minute] = m.slice(1).map((x) => (x === undefined ? 0 : Number(x)));
    const at = Date.UTC(year, month - 1, day, hour - 8, minute);
    const back = new Date(at + 8 * 3600 * 1000);
    if (back.getUTCFullYear() !== year || back.getUTCMonth() !== month - 1 || back.getUTCDate() !== day || hour > 23 || minute > 59) bad(`${what}: "${m[0]}" is not a real date and time`);
    const dateOnly = m[4] === undefined;
    return at / 1000 + (endOfDay && dateOnly ? 24 * 3600 - 1 : 0);
}

/**
 * Delivery time: neither --start nor --end is a long-running plan from now (FROMTIME, no times); both is STARTEND with Unix-seconds times. A date alone is the day as the
 * page's date picker stores it — a start at 00:00:00, an END AT 23:59:59 of the day (`endOf("day")`; an end date sent as its midnight would stop the plan a day early) — and a
 * time ("YYYY-MM-DD HH:mm") is used as given. One of the two, an end that is not after the start, or an end on a day after the page's latest selectable date (2038-01-01: the
 * picker's own test compares the DAY, index~60 `B`, so any time of that day is inside it) is refused. What the page's date picker itself forbids beyond that (it disables days
 * before yesterday for a start and days before the start for an end) has not been read: the platform decides.
 */
export function checkSchedule({ start, end }) {
    const has = (v) => v !== undefined && v !== null && String(v).trim() !== '';
    if (!has(start) && !has(end)) return { scheduleType: SCHEDULE_TYPES.fromTime, startDate: null, endDate: null };
    if (!has(start) || !has(end)) bad('give both a start and an end, or neither (neither = a long-running plan from now)');
    const startDate = beijingToUnix(start, 'start');
    const endDate = beijingToUnix(end, 'end', { endOfDay: true });
    if (endDate <= startDate) bad('the end must be after the start');
    // beijingToUnix has checked the shape, so the first ten characters are the day
    if (String(end).trim().slice(0, 10) > MAX_SCHEDULE_DATE) bad(`the end must not be later than ${MAX_SCHEDULE_DATE} (the page's latest selectable date)`);
    return { scheduleType: SCHEDULE_TYPES.startEnd, startDate, endDate };
}

// ---------------------------------------------------------------------------------------------------------------------
// What a result shows of the body

/**
 * A copy of `value` (plain JSON data: what the body is made of) with the advertiser account hidden: a string that IS the account becomes "<aavid>", and the account inside a longer
 * text (the live body carries it in the text of orderSourceTag.Extension.SelfCreateAdTrace) counts only as a whole run of digits. It WALKS the data instead of rewriting its JSON text:
 * it runs after a write has been sent, where nothing may throw, and rewriting text broke the JSON when a short wrong --aavid (7, 0) matched inside numbers. Keys whose value is
 * undefined are left out, as JSON.stringify leaves them out.
 */
export function hideAccount(value, aavid) {
    const pattern = typeof aavid === 'string' && aavid !== '' ? new RegExp(`(?<![0-9])${aavid.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![0-9])`, 'g') : null;
    const walk = (v) => {
        if (typeof v === 'string') return pattern === null ? v : v.replace(pattern, '<aavid>');
        if (Array.isArray(v)) return v.map((x) => (x === undefined ? null : walk(x)));
        if (v !== null && typeof v === 'object') return Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined).map(([k, x]) => [k, walk(x)]));
        return v;
    };
    return walk(value);
}

// ---------------------------------------------------------------------------------------------------------------------
// The account-dependent defaults the page computes from what it has read

/** AuthType codes of the aweme list rows (aweme-accounts.mjs AUTH_TYPES): 1 Official, 2 Self, 3 AwemeCooperator, 4 AwemeCooperatorSingleVideo, 5 AwemeCooperatorLiveRoom. */
const AUTH = Object.freeze({ official: 1, self: 2, cooperator: 3, cooperatorSingleVideo: 4 });
/** HighestAuthType AccountAuthorizationAndCreateAweme (aweme-accounts.mjs HIGHEST_AUTH_TYPES 5). */
const HIGHEST_ACCOUNT_AUTH_AND_CREATE = 5;

/**
 * The AIGC 动态创意 value the page sets for a NEW plan (index~96.c258eb5f.js @62720, reaction `EnableAigcCreativeValueForUniPromProduct`): true,
 * except false for a 合作达人 / 合作达人单视频 account, a 官方 account that is not the "authorised and creates aweme" kind (政媒号), and a
 * 联盟达人 account that is neither 官方 nor 自运营. (For 放量 the page also asks a configuration that this file cannot read: not modelled.)
 */
export function defaultAigc({ authTypes, highestAuthType, isAllianceTalent }) {
    const types = authTypes ?? [];
    const official = types.includes(AUTH.official);
    const self = types.includes(AUTH.self);
    if (types.includes(AUTH.cooperator) || types.includes(AUTH.cooperatorSingleVideo)) return false;
    if (official && highestAuthType !== HIGHEST_ACCOUNT_AUTH_AND_CREATE) return false;
    if (isAllianceTalent === true && !official && !self) return false;
    return true;
}

/**
 * The page's own eligibility rule for the chosen 抖音号 on the 推商品 page (module 47489, index~101.3f084509.js @58980), from a raw list row
 * of get-aweme-list-v2 (marGoal 1). Returns the reason the page gives, or null when the row passes. `allowProductMall` is the account-level flag
 * the page reads from allow_product_mall_uni_prom; it only matters for a row without a user id, which cannot be a target here.
 */
export function awemeIneligibleReason(row) {
    if (!row || !row.userId) return '暂无可投抖音号，不可投放商品全域计划';
    // The page overrides this message for the PC entry (module 47489's caller `j`, index~101 @58980: `c[NoShopPermission]={text:["该抖音号暂无商品短视频带货权限，该权限不等同于橱窗带货权限，…"]}`).
    if (!row.hasShopPermission) return '该抖音号暂无商品短视频带货权限，该权限不等同于橱窗带货权限，更多开通条件请点击蓝色文字查看';
    const { applyType, canApply, hasApplied, canControl, authInitialized } = row.productUniPromApplyInfo ?? {};
    if (canApply && hasApplied) return '暂无该抖音号商品全域投放权限，不可进行商品全域投放';
    if (applyType === 1 || applyType === 2) {
        return row.allianceInfo?.isAllianceTalent
            ? '暂无该联盟合作抖音号的商品全域投放授权，无法创建计划投放'
            : '暂无该抖音号商品全域投放权限，不可进行商品全域投放';
    }
    if (canControl) return authInitialized === false ? '暂不支持进行该官方抖音号商品全域投放' : '暂无该抖音号商品全域投放权限，该抖音号权限已授权给其他账户，不可进行商品全域投放';
    return null;
}
