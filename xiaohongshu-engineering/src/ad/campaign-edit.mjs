// 乘风 · 编辑一个已有计划 (the 推广管理 page's edit modals): the request of each edit, the page's own rules, and the read-back. Pure — no browser, no network.
//
// Everything below was re-read from the ads-cf bundle (index.97c05c49.js, 2026-10-13); the spec (agent-evidence/ads-edit.md) is a map, not the evidence. NOT seen live: the account has
// no campaign, so no list row, no r2/ad/detail answer and no write answer has ever been seen — every shape read here is the page's own, and a shape that is not what the page reads is
// SCHEMA_MISMATCH with nothing sent. What WAS seen live (2026-10-13): campaign/list answers an empty list for an id under both kinds; r2/ad/detail and GET ad/detail answer
// code 100163 「不支持该计划查询」 for an id that is not a plan of that kind; common/whitelist/userid answers {flag: boolean} for every name asked, with the page's {checkNameList, type: 0}.
//
//   field          request (all POST under /api/edith/ad, camelCase on the wire: the ads-cf client has no `transform`)              page evidence
//   budget         campaign/update/budget  {budgetList: [{campaignId, campaignDayBudget(分), limitDayBudget}]}                       mod 4381 @2188410 (modal), mod 10155 d3 (bounds), mod 38445 (cell)
//   roi            update/bid_v2           {campaignList: [{campaignId, constraintValue(ROI×100), +新客快投 linkage}]}                 mod 80823 @2197523 (V2 modal: en / el / ec), mod 25748 (xv / lj / jy), mod 11648 (RK)
//   time-type      campaign/update/time-type {campaignList: [{id, startTime, expireTime}]}  — 标准投 only                              mod 18503 @1890439 ExpireTime (the 标准投 detail drawer's 投放时间)
//   name           campaign/name           {campaignId, campaignName}                       — 标准投 only                              mod 65011 @2225100
//   new-customer   campaign/update/new_customer {campaignList: [{campaignId, newCustomerFlag, newCustomerConstraintValue, newCustomerBidRatio}]}   mod 18503 @1970172 NewCustomer tab
//   qcpx           campaign/update/qcpx    {qcpxFlag, campaignIdList: [id]}                                                           mod 52881 @2193980, mod 1437 (cell)
//
// Units (page code only — no campaign to reconcile against, so every unit below is marked as such in the result): the command line takes 元 / ROI with at most two decimals; the wire
// and every read-back field is that ×100 as a whole number (L / Hn in mod 98878, ÷100 in the detail→form mappings of mod 98625 and mod 47006). ROI 3.5 is constraintValue 350, a budget
// of 300 元 is campaignDayBudget 30000, a new-customer bid of 2.8 is newCustomerConstraintValue 280; newCustomerBidRatio is a plain factor with two decimals (0.8), not ×100.

import { createHash } from 'node:crypto';
import { isCalendarDate } from '../dates.mjs';
import { XhsError, usageError } from '../errors.mjs';
import { READBACK, timeTypeFromExpire, times100 } from './r2.mjs';

export const EDIT_APP = 'ads-cf';

export const EDIT_PATHS = Object.freeze({
    budget: 'ad:/campaign/update/budget',
    bid: 'ad:/update/bid_v2',
    timeType: 'ad:/campaign/update/time-type',
    rename: 'ad:/campaign/name',
    newCustomer: 'ad:/campaign/update/new_customer',
    qcpx: 'ad:/campaign/update/qcpx',
    /** GET, query {campaignId: <text>}: the 标准投 edit page's source (mod 79309 @1030605 → mod 47331 `OO`), answers {baseConfig, targetConfig, creativityConfig, keywordInfo}. */
    standardDetail: 'ad:/ad/detail',
    /** POST {checkNameList, type: 0}: the page's feature flags, answered {flag: boolean} for every name asked (mod 10577 xN; seen 2026-10-13). */
    whitelist: 'ad:/common/whitelist/userid',
    /** GET: the signed-in user; only isFriendlySeller is read from it (the account command's own whitelist of fields). */
    user: 'ad:/user/info',
});

/** field → the registered write (src/write-guard.mjs). */
export const WRITE_OF = Object.freeze({
    budget: 'ad.campaign.budget.set',
    roi: 'ad.campaign.bid.set',
    'time-type': 'ad.campaign.time_type.set',
    name: 'ad.campaign.rename',
    'new-customer': 'ad.campaign.new_customer.set',
    qcpx: 'ad.campaign.qcpx.set',
});
export const FIELDS = Object.freeze(Object.keys(WRITE_OF));
export const WRITE_IDS = Object.freeze(Object.values(WRITE_OF));

// ── the page's constants ─────────────────────────────────────────────────────────────────────────

/** `nh` / `eD` (mod 44666): the end date the page writes for 长期投放; a date after 2050-12-31 reads back as 长期 (r2.mjs timeTypeFromExpire). */
export const LONG_TERM_DATE = '2919-01-01';
/** `cZ` (mod 73708): the plan's day budget, 元. A plan can have a higher minimum (budgetBounds). */
export const BUDGET_YUAN = Object.freeze({ min: 300, max: 999999 });
/** `tP` (mod 73708): the lowest bid and the highest ROI. (An order target's 90000 and another target's 499.99 are not built: only an ROI-controlled target is edited.) */
export const BID_LIMITS = Object.freeze({ min: 0.1, roiMax: 100 });
/** mod 65011: `s.value.length > 50` — the text's UTF-16 length, as the page counts it. */
export const NAME_MAX = 50;
/** mod 57922: `BY` 100 (highest bid), `Zj` 0.1 (lowest new-customer / live bid), `Pv` 10 and `sB` 5 (the lowest 降低 percent without / with the personalised-ratio flag), `J9` 99 (highest). */
export const QUICK = Object.freeze({ bidMax: 100, bidMin: 0.1, minPercent: 10, minPercentPersonalized: 5, maxPercent: 99 });

export const ENUM = Object.freeze({
    /** y / oN (mod 38072, 44666) */
    limitDayBudget: Object.freeze({ unlimited: 0, limited: 1 }),
    /** BP (mod 44666): the list row's 投放方式 (only 放量投放 is read) */
    biddingConstraint: Object.freeze({ volume: 3 }),
    /** DX (mod 44666): the create / edit form's 投放方式 (点击成本约束 is -7 here, 701 in the row's BP) */
    biddingStrategy: Object.freeze({ volume: 3, manual: 2, clickCost: -7 }),
    /** uF['点击成本'] (mod 38072) */
    constraintTypeClickCost: 0,
    /** W['搜索'] */
    placementSearch: 2,
    /** j6['待开始'], j6['起量中'] (mod 44666 e$) */
    explorePending: 2,
    exploreRunning: 3,
    /** Kj */
    newCustomer: Object.freeze({ unsupported: 0, on: 1, off: 2 }),
    /** MF (mod 1143) */
    qcpx: Object.freeze({ unsupported: 0, on: 1, pending: 2 }),
    /** _w['组合投放'] */
    fusionCombined: 1,
});

/** m() of mod 11648: the targets whose bid is an ROI (a plan's 目标投入产出比); 83 / 84 / 96 are the 简单投 ones. */
export const ROI_TARGETS = Object.freeze([86, 88, 25, 95, 17, 96, 83, 84]);
/** p() of mod 11648: the targets whose bid is a cost per order. */
export const ORDER_TARGETS = Object.freeze([87, 89, 24, 94, 4, 42]);

/** The flags the page's gates read (names as the page asks the flag service). */
export const FLAGS = Object.freeze({
    unlimitedBudget: 'wind_r2_unlimited_budget',
    r2NewCustomer: 'ark_ad_r2_new_customer',
    personalizedRatio: 'new_customer_ratio_personalized_recommendation',
    r2Qcpx: 'wind_r2_qcpx',
    standardQcpx: 'chengfeng_qcpx',
});

// ── numbers, the page's way ──────────────────────────────────────────────────────────────────────

const mismatch = (message) => new XhsError('SCHEMA_MISMATCH', message, {
    hint: 'The page\'s shape was not seen on this account, or the platform changed it. Nothing was sent: read the campaign with "xhs campaigns --raw" / "xhs campaign" and compare.',
});
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** lodash's round(number, precision), which the page uses (`T.round`): the shift goes through exponent notation, so round(1.005, 2) is 1.01 and not 1. */
export function roundTo(number, precision = 0) {
    const n = typeof number === 'number' ? number : Number(number);
    if (precision && Number.isFinite(n)) {
        let pair = `${n}e`.split('e');
        const value = Math.round(Number(`${pair[0]}e${+pair[1] + precision}`));
        pair = `${value}e`.split('e');
        return Number(`${pair[0]}e${+pair[1] - precision}`);
    }
    return Math.round(n);
}

/** `z8` (mod 94428): 分 → 元, the page's own reading of every ×100 field. */
export function z8(fen) {
    const t = Number.parseFloat(fen);
    return Number.isNaN(t) ? 0 : Math.round(100 * fen) / 1e4;
}

/** 元 (or an ROI) with at most two decimals → the whole number the wire carries: Hn(x, 100) / L(x) of the page. Throws on a third decimal instead of rounding it. */
export function fenOf(value) {
    const fen = Math.round(value * 100);
    if (!Number.isSafeInteger(fen) || fen / 100 !== value) throw new Error(`${value} is not a number with at most two decimals`);
    return fen;
}

/** 12345 → "123.45" (a whole number of 分 as 元 with two decimals). */
export function formatFen(fen) {
    const n = Math.abs(fen);
    return `${fen < 0 ? '-' : ''}${Math.floor(n / 100)}.${String(n % 100).padStart(2, '0')}`;
}

// 新客快投 ratio helpers: mod 25748 (jy, lj, xv, N$, H5), mod 11648 (RK).

/** `jy`: a ratio → the whole percent away from 1. */
export function percentOfRatio(ratio) {
    if (ratio === null || ratio === undefined) return undefined;
    const t = Number(ratio);
    return Number.isNaN(t) ? undefined : roundTo(100 * Math.abs(1 - t));
}

/** `lj(direction, percent)`: 1 提升 → 1 + p/100, 2 降低 → 1 − p/100, two decimals. */
export function ratioOfPercent(direction, percent) {
    if (percent === null || percent === undefined) return undefined;
    const a = Number(percent);
    if (Number.isNaN(a)) return undefined;
    if (direction === 1) return roundTo(Math.abs(1 + a / 100), 2);
    if (direction === 2) return roundTo(Math.abs(1 - a / 100), 2);
    return undefined;
}

/** `N$(type, direction, {isOrder, minPercent})`: the percent range of a quick bid; type 1 直播快投, 2 搜索快投, 3 新客快投. */
export function percentBounds(type, direction, { isOrder = false, minPercent = QUICK.minPercent } = {}) {
    if (type === 1) return { min: 0, max: direction === 1 ? 300 : 99 };
    if (type === 2) return { min: 0, max: 90 };
    return { min: minPercent, max: isOrder ? 300 : QUICK.maxPercent };
}

/** `xv(ratio, type, {isOrder, minPercent})`: the page's clamp of a ratio into what its percent range allows. */
export function clampRatio(ratio, type, { isOrder = false, minPercent = QUICK.minPercent } = {}) {
    const reduceOnly = (type === 3 && !isOrder) || type === 2;
    const direction = ratio > 1 || (ratio === 1 && !reduceOnly) ? 1 : 2;
    const { min, max } = percentBounds(type, direction, { isOrder, minPercent });
    const c = ratioOfPercent(direction, min);
    const u = ratioOfPercent(direction, max);
    return roundTo(Math.min(Math.max(ratio, Math.min(c, u)), Math.max(c, u)), 2);
}

/** `H5(flag)`: the lowest 降低 percent of a new-customer bid — 5 with the personalised-ratio flag, else 10. */
export const minPercentFor = (personalized) => (personalized ? QUICK.minPercentPersonalized : QUICK.minPercent);

/** True when the target's bid is an ROI (m of mod 11648). */
export const isRoiTarget = (optimizeTarget) => ROI_TARGETS.includes(optimizeTarget);
export const isOrderTarget = (optimizeTarget) => ORDER_TARGETS.includes(optimizeTarget);

/**
 * `d3` (mod 10155) with isEdit: the lowest and highest day budget (元) the page lets a plan be given. Ported as it is, so that a field the page's row would not carry stays undefined here:
 * for a 简单投 plan the target is an ROI and none of the click-cost conditions apply, which makes the lowest 300. `explore` is {budgetYuan, status} of the plan's 一键起量 (标准投 only).
 */
export function budgetBounds({ optimizeTarget, biddingStrategy, constraintType, placement, constraintYuan, explore }) {
    const orderRoi = [17, 25, 95].includes(optimizeTarget);                                     // 商品7日总下单ROI, 直播间直接支付ROI, 直播间净支付ROI
    const clickCost = [ENUM.biddingStrategy.manual, ENUM.biddingStrategy.clickCost].includes(biddingStrategy) || constraintType === ENUM.constraintTypeClickCost;
    const bounded = biddingStrategy !== ENUM.biddingStrategy.volume && !(placement === ENUM.placementSearch && clickCost);
    const floors = [BUDGET_YUAN.min];
    if (!orderRoi && bounded) floors.push(constraintYuan * (clickCost ? 10 : 1));             // the budget must cover ten clicks of the bid (or one order, in 元)
    if (explore && explore.budgetYuan && [ENUM.explorePending, ENUM.exploreRunning].includes(explore.status)) floors.push(explore.budgetYuan);
    return { min: Math.max(...floors), max: BUDGET_YUAN.max };
}

/**
 * The 新客快投 linkage of an ROI edit, as the V2 modal's `en` / `el` / `ec` build it for the one quick bid a 简单投 plan can have. `current` is {flag, fen, ratio} of the plan.
 * Returns null when the page adds no row (the flag is not 开启 or the bid is not above 0): then the body carries only constraintValue.
 *   ratio     = the plan's newCustomerBidRatio, or round(新客出价 / 旧ROI, 4) when it has none (1 when the old ROI is 0);
 *   c         = clampRatio(ratio, 新客快投, …) (two decimals);   bid = clamp(round(新ROI × c, 2), 0.1, 100);   sent: flag 1, bid ×100, c.
 */
export function linkedNewCustomer({ newRoi, constraintFen, current, minPercent = QUICK.minPercent, isOrder = false }) {
    if (current.flag !== ENUM.newCustomer.on || !(typeof current.fen === 'number' && current.fen > 0)) return null;
    const e = z8(current.fen);
    const i = z8(constraintFen);
    const given = current.ratio !== null && current.ratio !== undefined;
    const t = given ? current.ratio : i > 0 ? roundTo(e / i, 4) : 1;
    const c = clampRatio(t, 3, { isOrder, minPercent });
    const o = roundTo(newRoi * c, 2);
    const bid = Math.min(Math.max(o, QUICK.bidMin), QUICK.bidMax);                          // the page's round(…, 2) of it is a no-op: o has two decimals and the bounds are 0.1 and 100
    return { flag: 1, bid, fen: fenOf(bid), ratio: c, fromRatio: t, ratioGiven: given, clampedRatio: c, clamped: bid !== o };
}

/**
 * The (percent, ratio, bid) the page's 新客快投 form gives for a wanted new-customer ROI: the form takes an integer percent to LOWER the plan's ROI by (an ROI target can only be
 * lowered), the ratio is 1 − percent/100 and the bid round(ROI × ratio, 2) clamped to 0.1–100. A wanted bid that no whole percent produces is refused, with the nearest ones.
 * @returns {{ ok: true, percent, ratio, bid, fen } | { ok: false, why: string }}
 */
export function newCustomerFromTarget({ planRoi, target, minPercent = QUICK.minPercent }) {
    if (!(planRoi > 0)) return { ok: false, why: 'the plan has no ROI to take a percent of' };
    if (!(target < planRoi)) return { ok: false, why: `an ROI-controlled plan's 新客快投 can only lower the plan's ROI (${planRoi}): ${target} is not below it (the page: 仅支持降低ROI目标值)` };
    const from = percentOfRatio(target / planRoi);
    const bidOf = (percent) => {
        const ratio = ratioOfPercent(2, percent);
        return { percent, ratio, bid: Math.min(Math.max(roundTo(planRoi * ratio, 2), QUICK.bidMin), QUICK.bidMax) };
    };
    const tries = [from, from - 1, from + 1].filter((p) => p >= minPercent && p <= QUICK.maxPercent).map(bidOf);
    const hit = tries.find((x) => x.bid === target);
    if (hit) return { ok: true, ...hit, fen: fenOf(hit.bid) };
    const near = [...new Set(tries.map((x) => x.bid))].sort((a, b) => Math.abs(a - target) - Math.abs(b - target)).slice(0, 2);
    if (!near.length) return { ok: false, why: `出价系数应在${minPercent}%～${QUICK.maxPercent}%之间: ${target} against the plan's ROI ${planRoi} is a ${from}% reduction` };
    return { ok: false, why: `the 新客快投 form lowers the plan's ROI ${planRoi} by a whole percent, and no whole percent gives ${target} (nearest: ${near.join(', ')})` };
}

// ── what a list row and a detail answer say ──────────────────────────────────────────────────────

function whole(o, key, where, { one } = {}) {
    const v = o[key];
    if (v === undefined || v === null) return null;
    if (!Number.isSafeInteger(v)) throw mismatch(`${where}: ${key} is not a whole number`);
    if (one && !one.includes(v)) throw mismatch(`${where}: ${key} ${v} is not one of ${one.join(', ')}`);
    return v;
}
function num(o, key, where) {
    const v = o[key];
    if (v === undefined || v === null) return null;
    if (typeof v !== 'number' || !Number.isFinite(v)) throw mismatch(`${where}: ${key} is not a number`);
    return v;
}
function text(o, key, where) {
    const v = o[key];
    if (v === undefined || v === null) return null;
    if (typeof v !== 'string') throw mismatch(`${where}: ${key} is not a text`);
    return v;
}

/**
 * The list answer's row for this campaign. `rows` is data.dataList of campaign/list asked with the id; a row that is another campaign is the id filter not being applied (stray).
 * Only fields the page's cells read are taken, each strict when present: campaignEnable, campaignFilterState, biddingConstraint (the 出价 cell shows 智能出价 and no pencil for 放量投放),
 * fusionAdType, originCampaignDayBudget (what the 预算 cell shows and prefills).
 */
export function readListRow(rows, id) {
    if (!Array.isArray(rows)) throw mismatch('the campaign list answer has no list');
    const mine = rows.filter((r) => isObject(r) && String(r.campaignId) === String(id));
    const stray = rows.length > mine.length;
    if (mine.length === 0) return { found: false, stray, row: null };
    if (mine.length > 1) throw mismatch(`the campaign list answered campaign ${id} ${mine.length} times`);
    const r = mine[0];
    const where = 'campaign list row';
    const enabled = r.campaignEnable === true ? 1 : r.campaignEnable === false ? 0 : whole(r, 'campaignEnable', where, { one: [0, 1] });
    return {
        found: true,
        stray,
        row: {
            enabled,
            filterState: whole(r, 'campaignFilterState', where),
            biddingConstraint: whole(r, 'biddingConstraint', where),
            fusionAdType: whole(r, 'fusionAdType', where),
            limitDayBudget: whole(r, 'limitDayBudget', where, { one: [0, 1] }),
            originBudgetFen: whole(r, 'originCampaignDayBudget', where),
        },
    };
}

/**
 * The plan's settings from its detail answer: r2/ad/detail's data.detailData (简单投) or GET ad/detail's data.baseConfig (标准投). Every key is the page's own (the mappings
 * of mod 98625 `J` and mod 47006 `eW` read exactly these); a key that is absent is null, one that is there with the wrong type is SCHEMA_MISMATCH. `raw` keeps the object for the
 * read-back rules (src/ad/r2.mjs READBACK works on it). Amounts are 分, the ROI is ×100.
 */
export function readDetail(kind, data) {
    const std = kind === 'standard';
    const d = std ? data?.baseConfig : data?.detailData;
    const where = std ? 'ad/detail baseConfig' : 'r2/ad/detail detailData';
    if (!isObject(d)) throw mismatch(`${where}: the answer has no ${std ? 'baseConfig' : 'detailData'} object`);
    const explore = isObject(d.exploreConfig) ? d.exploreConfig : null;
    return {
        kind,
        raw: d,
        limitDayBudget: whole(d, 'limitDayBudget', where, { one: [0, 1] }),
        campaignDayBudget: whole(d, 'campaignDayBudget', where),
        constraintValue: whole(d, 'constraintValue', where),
        optimizeTarget: whole(d, 'optimizeTarget', where),
        newCustomer: {
            flag: whole(d, 'newCustomerFlag', where, { one: [0, 1, 2] }),
            fen: whole(d, 'newCustomerConstraintValue', where),
            ratio: num(d, 'newCustomerBidRatio', where),
        },
        qcpxFlag: whole(d, 'qcpxFlag', where, { one: [0, 1, 2] }),
        startTime: text(d, 'startTime', where),
        expireTime: text(d, 'expireTime', where),
        campaignName: text(d, 'campaignName', where),
        biddingStrategy: whole(d, 'biddingStrategy', where),
        constraintType: whole(d, 'constraintType', where),
        placement: whole(d, 'placement', where),
        fusionAdType: whole(d, 'fusionAdType', where),
        exploreStatus: whole(d, 'exploreStatus', where),
        exploreBudgetFen: explore ? whole(explore, 'campaignDayBudget', `${where}.exploreConfig`) : null,
    };
}

/** common/whitelist/userid's answer for the names asked: every name must be answered with a boolean (the page's 74 and 3 names were, 2026-09-28; these 7, 2026-10-13). */
export function readFlags(data, names) {
    if (!isObject(data)) throw mismatch('common/whitelist/userid answered without a flag object');
    const out = {};
    for (const n of names) {
        if (typeof data[n] !== 'boolean') throw mismatch(`common/whitelist/userid did not answer ${n} with true or false`);
        out[n] = data[n];
    }
    return out;
}

/** user/info's isFriendlySeller (a boolean; the page's 智能优惠券 column and tab need it). */
export function readFriendly(data) {
    if (!isObject(data) || typeof data.isFriendlySeller !== 'boolean') throw mismatch('user/info did not answer isFriendlySeller with true or false');
    return data.isFriendlySeller;
}

// ── the requests ─────────────────────────────────────────────────────────────────────────────────

export const budgetBody = ({ campaignId, fen }) => ({
    budgetList: [fen === null ? { campaignId, limitDayBudget: ENUM.limitDayBudget.unlimited } : { campaignId, campaignDayBudget: fen, limitDayBudget: ENUM.limitDayBudget.limited }],
});
export const bidBody = ({ campaignId, roiFen, linked = null }) => ({
    campaignList: [{ campaignId, constraintValue: roiFen, ...(linked ? { newCustomerFlag: 1, newCustomerConstraintValue: linked.fen, newCustomerBidRatio: linked.ratio } : {}) }],
});
export const timeTypeBody = ({ campaignId, startTime, expireTime }) => ({ campaignList: [{ id: campaignId, startTime, expireTime }] });
export const renameBody = ({ campaignId, name }) => ({ campaignId, campaignName: name });
export const newCustomerBody = ({ campaignId, on, fen, ratio }) => ({
    campaignList: [on ? { campaignId, newCustomerFlag: 1, newCustomerConstraintValue: fen, newCustomerBidRatio: ratio } : { campaignId, newCustomerFlag: 2 }],
});
export const qcpxBody = ({ campaignId, on }) => ({ qcpxFlag: on ? ENUM.qcpx.on : ENUM.qcpx.pending, campaignIdList: [campaignId] });

// ── option parsing ───────────────────────────────────────────────────────────────────────────────

export function checkCampaignId(value) {
    const s = String(value ?? '').trim();
    if (!/^\d+$/.test(s)) throw usageError('--campaign-id is required: the campaign\'s id, digits only ("xhs campaigns" lists them)');
    const n = Number(s);
    if (!Number.isSafeInteger(n) || n <= 0) throw usageError('--campaign-id must be a positive whole number');
    return n;
}

export function checkKind(value) {
    const k = value ?? 'r2';
    if (!['r2', 'standard'].includes(k)) throw usageError('--kind must be r2 (简单投, the default) or standard (标准投)');
    return k;
}

/** --budget <元|unlimited> → { unlimited } | { fen }; the page's: 300–999999 元 with at most two decimals (预算需要介于300-999999之间). */
export function readBudgetOption(value) {
    if (String(value).trim().toLowerCase() === 'unlimited') return { unlimited: true, fen: null };
    const fen = times100('budget', value);
    if (fen < BUDGET_YUAN.min * 100 || fen > BUDGET_YUAN.max * 100) throw usageError(`--budget must be from ${BUDGET_YUAN.min} to ${BUDGET_YUAN.max} 元 (the page: 预算需要介于${BUDGET_YUAN.min}-${BUDGET_YUAN.max}之间), or "unlimited"`);
    return { unlimited: false, fen };
}

/** --roi <ROI>: the page's 0.1–100 for an ROI-controlled target, at most two decimals. */
export function readRoiOption(value) {
    const fen = times100('roi', value);
    if (fen < BID_LIMITS.min * 100 || fen > BID_LIMITS.roiMax * 100) throw usageError(`--roi must be from ${BID_LIMITS.min} to ${BID_LIMITS.roiMax} (the page: 出价需要介于${BID_LIMITS.min}-${BID_LIMITS.roiMax}之间)`);
    return { fen, roi: fen / 100 };
}

/** --name <text>: not empty after trim, at most 50 (the page counts the text's .length and sends the text as typed, untrimmed). */
export function readNameOption(value) {
    if (typeof value !== 'string') throw usageError('--name must be a text');
    if (value.trim() === '') throw usageError('--name must not be empty (the page: 请填写计划名称)');
    if (value.length > NAME_MAX) throw usageError(`--name is ${value.length} characters; the page's limit is ${NAME_MAX} (计划名称字数不能超过 50 字)`);
    return value;
}

/** --qcpx on|off */
export function readQcpxOption(value) {
    const s = String(value).trim().toLowerCase();
    if (s === 'on') return true;
    if (s === 'off') return false;
    throw usageError('--qcpx must be on (已开启) or off (待开启)');
}

/** field → the path of its write. */
export const PATH_OF = Object.freeze({
    budget: EDIT_PATHS.budget, roi: EDIT_PATHS.bid, 'time-type': EDIT_PATHS.timeType, name: EDIT_PATHS.rename, 'new-customer': EDIT_PATHS.newCustomer, qcpx: EDIT_PATHS.qcpx,
});

/**
 * The one field a run edits, and what it wants, from the command's options. Exactly one field per run: the page edits each in its own modal and its own request.
 * @returns {{ field: string, want: object }}
 */
export function readEditOption(opts, { today = null } = {}) {
    const given = [];
    if (opts.budget !== undefined) given.push('budget');
    if (opts.roi !== undefined) given.push('roi');
    if (opts.end !== undefined || opts['long-term'] === true) given.push('time-type');
    if (opts.name !== undefined) given.push('name');
    if (opts['new-customer-roi'] !== undefined || opts['new-customer'] !== undefined) given.push('new-customer');
    if (opts.qcpx !== undefined) given.push('qcpx');
    if (given.length !== 1) {
        throw usageError('give exactly one of --budget, --roi, --end / --long-term, --name, --new-customer-roi / --new-customer off, --qcpx (one field of one campaign per run: the page edits each in its own modal and request)');
    }
    const field = given[0];
    return { field, want: WANT_READERS[field](opts, today) };
}

/** field → what its options say (the one place a field's option is read). */
const WANT_READERS = Object.freeze({
    budget: (opts) => readBudgetOption(opts.budget),
    roi: (opts) => readRoiOption(opts.roi),
    'time-type': (opts, today) => {
        if (opts.end !== undefined && opts['long-term'] === true) throw usageError('give --end or --long-term, not both');
        if (opts['long-term'] === true) return { longTerm: true, end: null };
        if (!isCalendarDate(opts.end)) throw usageError(`--end must be a real calendar day YYYY-MM-DD (got "${opts.end}")`);
        if (today !== null && opts.end < today) throw usageError(`--end ${opts.end} is before today ${today}: the page's date picker does not let a date before today be chosen (dateDisabled)`);
        return { longTerm: false, end: opts.end };
    },
    name: (opts) => ({ name: readNameOption(opts.name) }),
    'new-customer': (opts) => {
        if (opts['new-customer-roi'] !== undefined && opts['new-customer'] !== undefined) throw usageError('give --new-customer-roi or --new-customer off, not both');
        if (opts['new-customer'] !== undefined) {
            if (String(opts['new-customer']).trim().toLowerCase() !== 'off') throw usageError('--new-customer takes only "off"; to turn it on or change it give --new-customer-roi <ROI>');
            return { off: true, fen: null };
        }
        const fen = times100('new-customer-roi', opts['new-customer-roi']);
        if (fen < QUICK.bidMin * 100 || fen > QUICK.bidMax * 100) throw usageError(`--new-customer-roi must be from ${QUICK.bidMin} to ${QUICK.bidMax} (the page: 新客快投ROI出价需要介于0.1-100之间)`);
        return { off: false, fen };
    },
    qcpx: (opts) => ({ on: readQcpxOption(opts.qcpx) }),
});

/** The first ten characters of a date or date-time text when they are a day (the page formats with dayjs(x).format("YYYY-MM-DD")). */
export const dayOf = (v) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null);
export const isLongTerm = (expireTime) => timeTypeFromExpire(typeof expireTime === 'string' ? expireTime : '') === 0;

// ── the plans: one per field ─────────────────────────────────────────────────────────────────────

const conflict = (why) => ({ conflict: why });
const KIND_NAME = { r2: '简单投', standard: '标准投' };

/**
 * What a field needs from the platform and what the page makes of it.
 * @param {string} field   one of FIELDS
 * @param {object} want    the parsed option (see makePlan's callers)
 * @param {object} [ctx]   { today: 'YYYY-MM-DD' (Beijing) }
 * @returns {{
 *   field, write, rules: string[],
 *   staticRefusal(kind): string|null,
 *   gates(kind): { flags: string[], friendly: boolean },
 *   preview(campaignId): object,
 *   judge({ kind, id, state, row, flags, friendly }): { atDesired: true } | { conflict: string } | { change: { body, requested, asked: string[], linked?, notes? } },
 *   header: object, units: object,
 * }}
 */
export function makePlan(field, want, { today = null } = {}) {
    if (!Object.hasOwn(PLANS, field)) throw usageError(`unknown field ${field}`);
    return PLANS[field](want, today);
}
const PLANS = Object.freeze({ budget: budgetPlan, roi: roiPlan, 'time-type': timeTypePlan, name: renamePlan, 'new-customer': newCustomerPlan, qcpx: qcpxPlan });

const need = (value, what, where) => {
    if (value === null || value === undefined) throw mismatch(`${where}: ${what} is not in the answer, and this edit is judged on it`);
    return value;
};

function budgetPlan(want) {
    const write = WRITE_OF.budget;
    return {
        field: 'budget', write,
        rules: [
            '预算需要介于300-999999之间: 元, at most two decimals; a plan can have a higher lowest (a click-cost scene: 出价 × 10; a 一键起量 that is waiting or running: its budget)',
            '不限预算: not for a 放量投放 plan, and for a 简单投 plan only when wind_r2_unlimited_budget is on',
            'the budget and type the plan already has → nothing is sent',
        ],
        staticRefusal: () => null,
        gates: (kind) => ({ flags: kind === 'r2' && want.unlimited ? [FLAGS.unlimitedBudget] : [], friendly: false }),
        preview: (campaignId) => budgetBody({ campaignId, fen: want.unlimited ? null : want.fen }),
        header: want.unlimited ? { budget: 'unlimited' } : { budget: formatFen(want.fen) },
        units: {
            options: '元 (at most two decimals, 300–999999) or "unlimited"',
            wire: '分 (whole number, ×100: 300 元 is 30000); limitDayBudget 0 = 不限预算 (no campaignDayBudget key), 1 = 指定预算',
            readBack: 'limitDayBudget and campaignDayBudget of the detail answer, 分',
            source: 'page code (L(元) of mod 98878, ÷100 of mod 98625 / mod 47006); one real plan (2026-10-15, F44) sent 30000 and read 30000 back — consistent, but no figure the platform itself displays was compared',
        },
        judge({ kind, id, state, row, flags }) {
            const where = kind === 'r2' ? 'r2/ad/detail' : 'ad/detail';
            const limit = need(state.limitDayBudget, 'limitDayBudget', where);
            const current = limit === ENUM.limitDayBudget.limited ? need(state.campaignDayBudget, 'campaignDayBudget', where) : null;
            // the 预算 cell shows and prefills originCampaignDayBudget: when the list row has one and it is not the detail's number, what the plan's budget IS is not known
            if (row.originBudgetFen !== null && limit === ENUM.limitDayBudget.limited && row.originBudgetFen !== current) {
                return conflict(`the list row's originCampaignDayBudget (${formatFen(row.originBudgetFen)} 元) and the detail's campaignDayBudget (${formatFen(current)} 元) disagree: the plan's own budget is not known, so it is not changed blind`);
            }
            if (row.limitDayBudget !== null && row.limitDayBudget !== limit) {
                return conflict(`the list row (limitDayBudget ${row.limitDayBudget}) and the detail (limitDayBudget ${limit}) disagree about the budget type: nothing is changed blind`);
            }
            if (want.unlimited) {
                if (kind === 'r2' && flags[FLAGS.unlimitedBudget] !== true) {
                    return conflict(`the page offers no 不限预算 option for a 简单投 plan on this account (${FLAGS.unlimitedBudget} is not on)`);
                }
                // the page disables 不限预算 for a 放量投放 plan: the row says it (BP), a 标准投 baseConfig says it as biddingStrategy (DX)
                const volume = row.biddingConstraint !== null ? row.biddingConstraint === ENUM.biddingConstraint.volume
                    : state.biddingStrategy !== null ? state.biddingStrategy === ENUM.biddingStrategy.volume : null;
                if (volume === null) throw mismatch('the campaign list row has no biddingConstraint (and the detail no biddingStrategy): whether the plan is 放量投放 — where the page disables 不限预算 — is not known');
                if (volume) return conflict('the plan is 放量投放 (biddingConstraint 3): the page disables 不限预算 for it');
                if (limit === ENUM.limitDayBudget.unlimited) return { atDesired: true };
                return {
                    change: {
                        body: budgetBody({ campaignId: id, fen: null }), requested: { limitDayBudget: ENUM.limitDayBudget.unlimited },
                        asked: ['limitDayBudget', 'campaignDayBudget'], notes: ['不限预算 is no cap at all on the plan\'s daily spend'],
                    },
                };
            }
            const explore = state.exploreBudgetFen !== null ? { budgetYuan: z8(state.exploreBudgetFen), status: state.exploreStatus } : undefined;
            const bounds = budgetBounds({
                optimizeTarget: need(state.optimizeTarget, 'optimizeTarget', where),
                biddingStrategy: state.biddingStrategy,
                constraintType: state.constraintType,
                placement: state.placement,
                constraintYuan: z8(need(state.constraintValue, 'constraintValue', where)),
                explore,
            });
            const yuan = want.fen / 100;
            if (yuan < bounds.min || yuan > bounds.max) {
                return conflict(`预算需要介于${bounds.min}-${bounds.max}之间 (the page's bounds for this plan): ${formatFen(want.fen)} 元 is outside${explore && bounds.min === explore.budgetYuan ? ' (the 起量预算 is the lowest)' : ''}`);
            }
            if (limit === ENUM.limitDayBudget.limited && current === want.fen) return { atDesired: true };
            return {
                change: {
                    body: budgetBody({ campaignId: id, fen: want.fen }), requested: { limitDayBudget: ENUM.limitDayBudget.limited, campaignDayBudget: want.fen },
                    asked: ['limitDayBudget', 'campaignDayBudget'], notes: [],
                },
            };
        },
    };
}

function roiPlan(want) {
    const write = WRITE_OF.roi;
    const refusal = (kind) => (kind === 'standard'
        ? 'a 标准投 plan\'s bid edit is not built: the page sends its 直播快投 / 搜索快投 / 新客快投 linkage computed from row fields (constraintType, 点击成本 scene, the account cost guarantee, 起量) this tool has never seen'
        : null);
    return {
        field: 'roi', write,
        rules: [
            '出价需要介于0.1-100之间 (an ROI-controlled target; 组合投放 is 100 as well); the page warns below 1 (收益可能低于广告消耗) and does not block it',
            'a 放量投放 plan shows 智能出价 and no pencil; a 简单投 plan edits its bid with this modal only when ark_ad_r2_new_customer is on',
            'a plan whose 新客快投 is on: its bid is recomputed from the new ROI and sent with it (the modal\'s 联动溢价变化)',
            'every bid change counts toward the 赔付 rule\'s 出价次数 (the page\'s words); the ROI the plan already has → nothing is sent',
        ],
        staticRefusal: refusal,
        gates: (kind) => ({ flags: kind === 'r2' ? [FLAGS.r2NewCustomer, FLAGS.personalizedRatio] : [], friendly: false }),
        preview: (campaignId) => bidBody({ campaignId, roiFen: want.fen }),
        header: { roi: formatFen(want.fen) },
        units: {
            options: 'ROI with at most two decimals (0.1–100), e.g. 3.5',
            wire: '×100, a whole number: ROI 3.5 is constraintValue 350; the 新客快投 linkage is bid ×100 (newCustomerConstraintValue) and a plain factor (newCustomerBidRatio 0.8)',
            readBack: 'constraintValue (×100) and, when linked, newCustomerFlag / newCustomerConstraintValue (×100) / newCustomerBidRatio of the detail answer',
            source: 'page code (Hn(ROI, 100) of the V2 modal, ÷100 of mod 98625); one real plan (2026-10-15, F45) sent constraintValue 460 for ROI 4.6 and read 460 back — consistent, but no figure the platform itself displays was compared',
        },
        judge({ kind, id, state, row, flags }) {
            if (kind !== 'r2') return conflict(refusal(kind));
            const where = 'r2/ad/detail';
            if (flags[FLAGS.r2NewCustomer] !== true) {
                return conflict(`this account's page edits the bid with the older single-campaign modal (campaign/update/constraint_value; ${FLAGS.r2NewCustomer} is not on), which is not built`);
            }
            if (row.biddingConstraint === null) throw mismatch('the campaign list row has no biddingConstraint: whether the plan is 放量投放 — where the page shows 智能出价 and no way to edit the bid — is not known');
            if (row.biddingConstraint === ENUM.biddingConstraint.volume) return conflict('the plan is 放量投放 (biddingConstraint 3): the page shows 智能出价 and no pencil on the bid');
            if (row.fusionAdType === ENUM.fusionCombined || state.fusionAdType === ENUM.fusionCombined) return conflict('the plan is 组合投放: the page does not edit it');
            const target = need(state.optimizeTarget, 'optimizeTarget', where);
            if (!isRoiTarget(target)) {
                return conflict(`optimizeTarget ${target} is not an ROI-controlled target (简单投 ones are 83, 84, 96): the bid is a cost whose bounds depend on the budget and the click scene, which this edit does not build`);
            }
            const constraintFen = need(state.constraintValue, 'constraintValue', where);
            if (constraintFen === want.fen) return { atDesired: true };
            const linked = linkedNewCustomer({
                newRoi: want.fen / 100, constraintFen, current: state.newCustomer, minPercent: minPercentFor(flags[FLAGS.personalizedRatio] === true), isOrder: isOrderTarget(target),
            });
            const requested = { constraintValue: want.fen };
            const asked = ['constraintValue'];
            const notes = ['每次修改出价都计入赔付规则限制的出价次数 (the page\'s own words): this cannot be undone by writing the old ROI back'];
            if (linked) {
                requested.newCustomerFlag = 1;
                requested.newCustomerConstraintValue = linked.fen;
                requested.newCustomerBidRatio = linked.ratio;
                asked.push('newCustomerFlag', 'newCustomerConstraintValue', 'newCustomerBidRatio');
                notes.push(`the plan's 新客快投 is on: its bid moves with the ROI, as the page's V2 modal sends it (${formatFen(linked.fen)} at ratio ${linked.ratio}${linked.clamped ? ', clamped to the page\'s 0.1–100' : ''})`);
            }
            return { change: { body: bidBody({ campaignId: id, roiFen: want.fen, linked }), requested, asked, notes, linked } };
        },
    };
}

function timeTypePlan(want, today) {
    const write = WRITE_OF['time-type'];
    const refusal = (kind) => (kind === 'r2'
        ? 'the 简单投 page has no way to change the delivery dates (no 投放时间 row, no 修改日期 in its batch bar; a 简单投 form has no date control): campaign/update/time-type is only ever sent for a 标准投 plan'
        : null);
    return {
        field: 'time-type', write,
        rules: [
            '标准投 only: the 简单投 page never sends it',
            'the end is not before today (dateDisabled) and not before the start; the start is sent as the plan has it (a started plan\'s start cannot be edited in the page)',
            '组合投放 plans cannot be edited; 长期投放 is the end 2919-01-01',
        ],
        staticRefusal: refusal,
        gates: () => ({ flags: [], friendly: false }),
        preview: (campaignId) => timeTypeBody({ campaignId, startTime: '(the plan\'s own start date, read at --execute)', expireTime: want.longTerm ? LONG_TERM_DATE : want.end }),
        header: want.longTerm ? { expire: 'long-term', expireTime: LONG_TERM_DATE } : { expire: want.end },
        units: {
            options: 'YYYY-MM-DD (Beijing calendar day), not before today; or --long-term',
            wire: 'startTime and expireTime as YYYY-MM-DD text; 长期投放 is the sentinel 2919-01-01 (no timeType key)',
            readBack: 'startTime and expireTime of the detail answer (the first ten characters; a date after 2050-12-31 reads as 长期)',
            source: 'page code only (mod 18503 ExpireTime; the sentinel is nh of mod 44666)',
        },
        judge({ kind, id, state, row }) {
            if (kind !== 'standard') return conflict(refusal(kind));
            const where = 'ad/detail';
            if (state.fusionAdType === ENUM.fusionCombined || row.fusionAdType === ENUM.fusionCombined) return conflict('the plan is 组合投放: the page disables the time edit (所选的计划里开启了组合投放，暂不支持修改)');
            const start = dayOf(need(state.startTime, 'startTime', where));
            const expireText = need(state.expireTime, 'expireTime', where);
            if (start === null) throw mismatch(`${where}: startTime is not a date`);
            if (dayOf(expireText) === null) throw mismatch(`${where}: expireTime is not a date`);
            const long = isLongTerm(expireText);
            if (want.longTerm) {
                if (long) return { atDesired: true };
            } else {
                if (want.end < start) return conflict(`the end ${want.end} is before the plan's start ${start} (the page's range picker cannot make that)`);
                if (today !== null && want.end < today) return conflict(`the end ${want.end} is before today ${today}: the page does not let a date before today be picked`);
                if (!long && dayOf(expireText) === want.end) return { atDesired: true };
            }
            const expireTime = want.longTerm ? LONG_TERM_DATE : want.end;
            return {
                change: {
                    body: timeTypeBody({ campaignId: id, startTime: start, expireTime }),
                    requested: { startTime: start, expireTime: want.longTerm ? 'long-term' : want.end },
                    asked: ['startTime', 'expireTime'],
                    notes: want.longTerm ? ['长期投放 keeps spending after today, until the plan is paused or runs out of budget'] : [],
                },
            };
        },
    };
}

function renamePlan(want) {
    const write = WRITE_OF.name;
    const refusal = (kind) => (kind === 'r2'
        ? 'the 简单投 page has no rename (its title is the product or live room, and the pencil is rendered only for a 标准投 plan): campaign/name is only ever sent for a 标准投 plan'
        : null);
    return {
        field: 'name', write,
        rules: ['标准投 only: the 简单投 page has no rename', '请填写计划名称: not empty after trim; 计划名称字数不能超过 50 字: .length ≤ 50; the text is sent as typed, untrimmed'],
        staticRefusal: refusal,
        gates: () => ({ flags: [], friendly: false }),
        preview: (campaignId) => renameBody({ campaignId, name: want.name }),
        header: { nameLength: want.name.length },
        units: { options: 'text, not empty after trim, at most 50 characters (.length)', wire: 'campaignName as typed (untrimmed)', readBack: 'campaignName of the detail answer, compared by a digest', source: 'page code only (mod 65011)' },
        judge({ kind, id, state }) {
            if (kind !== 'standard') return conflict(refusal(kind));
            const current = need(state.campaignName, 'campaignName', 'ad/detail');
            if (current === want.name) return { atDesired: true };
            return { change: { body: renameBody({ campaignId: id, name: want.name }), requested: { campaignNameDigest: nameDigest(want.name) }, asked: ['campaignName'], notes: [] } };
        },
    };
}

function newCustomerPlan(want) {
    const write = WRITE_OF['new-customer'];
    const refusal = (kind) => (kind === 'standard'
        ? 'a 标准投 plan\'s 新客快投 edit is not built: the page decides whether it is offered from the plan\'s 营销场景 / 广告位 / 目标 / 投放方式 and the account cost guarantee (a read of GET dimension_upgraded/config), none of which this tool has seen'
        : null);
    return {
        field: 'new-customer', write,
        rules: [
            '简单投 only (ark_ad_r2_new_customer on); 组合投放 plans are not offered it',
            '出价系数应在10%～99%之间 (5% with new_customer_ratio_personalized_recommendation): the new-customer ROI is the plan\'s ROI lowered by a whole percent, never raised',
            '新客快投ROI出价需要介于0.1-100之间; the ROI the new-customer bid already has → nothing is sent',
        ],
        staticRefusal: refusal,
        gates: (kind) => ({ flags: kind === 'r2' ? [FLAGS.r2NewCustomer, FLAGS.personalizedRatio] : [], friendly: false }),
        preview: (campaignId) => newCustomerBody({
            campaignId, on: !want.off, fen: want.off ? undefined : '(the bid the page\'s form gives for this ROI, computed at --execute)', ratio: want.off ? undefined : '(computed at --execute)',
        }),
        header: want.off ? { newCustomer: 'off' } : { newCustomerRoi: formatFen(want.fen) },
        units: {
            options: 'the new-customer ROI with at most two decimals (it must be what the page\'s form produces: the plan\'s ROI lowered by a whole percent)',
            wire: 'newCustomerConstraintValue ×100 (whole number), newCustomerBidRatio the factor with two decimals (0.8 = lowered by 20%), newCustomerFlag 1 on / 2 off',
            readBack: 'newCustomerFlag, newCustomerConstraintValue (×100), newCustomerBidRatio of the detail answer',
            source: 'page code only (mod 18503 NewCustomer tab: Hn(bid, 100), round(1 − percent/100, 2); mod 25748)',
        },
        judge({ kind, id, state, flags }) {
            if (kind !== 'r2') return conflict(refusal(kind));
            const where = 'r2/ad/detail';
            if (flags[FLAGS.r2NewCustomer] !== true) return conflict(`the page offers no 新客快投 for a 简单投 plan on this account (${FLAGS.r2NewCustomer} is not on)`);
            const nc = state.newCustomer;
            if (want.off) {
                if (nc.flag === null) throw mismatch(`${where}: newCustomerFlag is not in the answer, and this edit is judged on it`);
                if (nc.flag === ENUM.newCustomer.off || nc.flag === ENUM.newCustomer.unsupported) return { atDesired: true };
                return { change: { body: newCustomerBody({ campaignId: id, on: false }), requested: { newCustomerFlag: ENUM.newCustomer.off }, asked: ['newCustomerFlag', 'newCustomerConstraintValue', 'newCustomerBidRatio'], notes: [] } };
            }
            const target = need(state.optimizeTarget, 'optimizeTarget', where);
            if (!isRoiTarget(target)) return conflict(`optimizeTarget ${target} is not an ROI-controlled target: its 新客快投 is a premium on a cost bid, which this edit does not build`);
            const constraintFen = need(state.constraintValue, 'constraintValue', where);
            const planRoi = z8(constraintFen);
            const minPercent = minPercentFor(flags[FLAGS.personalizedRatio] === true);
            const form = newCustomerFromTarget({ planRoi, target: want.fen / 100, minPercent });
            if (!form.ok) return conflict(form.why);
            if (nc.flag === ENUM.newCustomer.on && nc.fen === form.fen && nc.ratio === form.ratio) return { atDesired: true };
            return {
                change: {
                    body: newCustomerBody({ campaignId: id, on: true, fen: form.fen, ratio: form.ratio }),
                    requested: { newCustomerFlag: 1, newCustomerConstraintValue: form.fen, newCustomerBidRatio: form.ratio },
                    asked: ['newCustomerFlag', 'newCustomerConstraintValue', 'newCustomerBidRatio'],
                    notes: [`the plan's ROI is ${planRoi}: ${form.percent}% lower is ${form.bid} (ratio ${form.ratio}); the new customers are bid for separately from then on`],
                    form,
                },
            };
        },
    };
}

function qcpxPlan(want) {
    const write = WRITE_OF.qcpx;
    return {
        field: 'qcpx', write,
        rules: [
            'the page has the entry only with wind_r2_qcpx (简单投) or chengfeng_qcpx (标准投) AND user/info isFriendlySeller',
            'a plan whose qcpxFlag is 0 (不支持) has no pencil; the flag it already has → nothing is sent (the page sends nothing either)',
        ],
        staticRefusal: () => null,
        gates: (kind) => ({ flags: [kind === 'r2' ? FLAGS.r2Qcpx : FLAGS.standardQcpx], friendly: true }),
        preview: (campaignId) => qcpxBody({ campaignId, on: want.on }),
        header: { qcpx: want.on ? 'on' : 'off', qcpxFlag: want.on ? ENUM.qcpx.on : ENUM.qcpx.pending },
        units: { options: 'on | off', wire: 'qcpxFlag 1 = 已开启, 2 = 待开启 (off); not an amount', readBack: 'qcpxFlag of the detail answer (0 = 不支持)', source: 'page code only (mod 52881, MF of mod 1143)' },
        judge({ kind, id, state, flags, friendly }) {
            const where = kind === 'r2' ? 'r2/ad/detail' : 'ad/detail';
            const flag = kind === 'r2' ? FLAGS.r2Qcpx : FLAGS.standardQcpx;
            if (flags[flag] !== true) return conflict(`the page offers no 智能优惠券 for a ${KIND_NAME[kind]} plan on this account (${flag} is not on)`);
            if (friendly !== true) return conflict('the page offers no 智能优惠券 to an account that is not a friendly seller (user/info isFriendlySeller is false)');
            const cur = need(state.qcpxFlag, 'qcpxFlag', where);
            if (cur === ENUM.qcpx.unsupported) return conflict('the plan does not support 智能优惠券 (qcpxFlag 0): the page shows no pencil for it');
            const target = want.on ? ENUM.qcpx.on : ENUM.qcpx.pending;
            if (cur === target) return { atDesired: true };
            return {
                change: {
                    body: qcpxBody({ campaignId: id, on: want.on }), requested: { qcpxFlag: target }, asked: ['qcpxFlag'],
                    notes: want.on ? ['开启后平台全额出资补贴优惠券 (the page\'s words): buyers see the coupon; whether it touches the seller\'s commission or settlement is not known'] : [],
                },
            };
        },
    };
}

// ── read-back ────────────────────────────────────────────────────────────────────────────────────

/** The plan's name is compared by a short digest, so that a mismatch can be reported without printing either text. */
export const nameDigest = (name) => createHash('sha256').update(name, 'utf8').digest('hex').slice(0, 12);

/** What a read-back rule sees in a plan's config object, per requested key (src/ad/r2.mjs READBACK where it has the key). */
const SEEN = Object.freeze({
    limitDayBudget: READBACK.limitDayBudget.seen,
    campaignDayBudget: READBACK.campaignDayBudget.seen,
    constraintValue: READBACK.constraintValue.seen,
    newCustomerFlag: READBACK.newCustomerFlag.seen,
    newCustomerConstraintValue: READBACK.newCustomerConstraintValue.seen,
    newCustomerBidRatio: READBACK.newCustomerBidRatio.seen,
    qcpxFlag: READBACK.qcpxFlag.seen,
    startTime: READBACK.startTime.seen,
    expireTime: READBACK.expireTime.seen,
    campaignNameDigest: (d) => (typeof d.campaignName === 'string' ? nameDigest(d.campaignName) : undefined),
});

/** The values of `keys` as the detail answer says them (undefined = not found, which compareFields counts as unverified). */
export function observedFrom(raw, keys) {
    const out = {};
    for (const k of keys) out[k] = SEEN[k] ? SEEN[k](raw) : undefined;
    return out;
}

/** The fields tracked for "moved unasked", with the config key each is read from. */
const TRACKED = Object.freeze({
    limitDayBudget: 'limitDayBudget', campaignDayBudget: 'campaignDayBudget', constraintValue: 'constraintValue',
    newCustomerFlag: 'newCustomerFlag', newCustomerConstraintValue: 'newCustomerConstraintValue', newCustomerBidRatio: 'newCustomerBidRatio',
    qcpxFlag: 'qcpxFlag', startTime: 'startTime', expireTime: 'expireTime', campaignNameDigest: 'campaignNameDigest',
});

/** Names of the tracked fields that changed between two reads of the plan and that this write did not ask to change. Both reads must have the field (null → value is not a move). */
export function movedUnasked(beforeRaw, afterRaw, asked) {
    const askedKeys = new Set(asked.map((k) => (k === 'campaignName' ? 'campaignNameDigest' : k)));
    const moved = [];
    for (const k of Object.keys(TRACKED)) {
        if (askedKeys.has(k)) continue;
        const b = SEEN[k](beforeRaw);
        const a = SEEN[k](afterRaw);
        if (b === undefined || a === undefined) continue;
        if (JSON.stringify(b) !== JSON.stringify(a)) moved.push(k);
    }
    return moved;
}

// ── undo ─────────────────────────────────────────────────────────────────────────────────────────

/**
 * The command that puts the old value back, from the state read before the write (null when there is nothing runnable to say). The old value is the seller's own number or text.
 */
export function undoFor({ field, kind, id, before, flags = {} }) {
    const base = `xhs campaign-edit --campaign-id ${id}${kind === 'standard' ? ' --kind standard' : ''}`;
    switch (field) {
    case 'budget':
        if (before.limitDayBudget === ENUM.limitDayBudget.unlimited) return `${base} --budget unlimited --execute`;
        return before.campaignDayBudget === null ? null : `${base} --budget ${formatFen(before.campaignDayBudget)} --execute`;
    case 'roi':
        return before.constraintValue === null ? null : `${base} --roi ${formatFen(before.constraintValue)} --execute`;
    case 'time-type': {
        if (isLongTerm(before.expireTime)) return `${base} --long-term --execute`;
        const d = dayOf(before.expireTime);
        return d === null ? null : `${base} --end ${d} --execute`;
    }
    case 'name':
        return before.campaignName === null ? null : `${base} --name ${JSON.stringify(before.campaignName)} --execute`;
    case 'new-customer': {
        const nc = before.newCustomer;
        if (nc.flag !== ENUM.newCustomer.on) return `${base} --new-customer off --execute`;
        const form = newCustomerFromTarget({ planRoi: z8(before.constraintValue), target: nc.fen === null ? NaN : nc.fen / 100, minPercent: minPercentFor(flags[FLAGS.personalizedRatio] === true) });
        return form.ok && form.ratio === nc.ratio ? `${base} --new-customer-roi ${formatFen(nc.fen)} --execute` : null;
    }
    case 'qcpx':
        return before.qcpxFlag === ENUM.qcpx.on ? `${base} --qcpx on --execute` : before.qcpxFlag === ENUM.qcpx.pending ? `${base} --qcpx off --execute` : null;
    default:
        return null;
    }
}

/** What moved, for the row: before and after of the fields this write is about (numbers in 分 / ×100 as the platform has them; a name only as its length). */
export function reportOf(field, beforeState, afterState) {
    const nc = (s) => ({ flag: s.newCustomer.flag, fen: s.newCustomer.fen, ratio: s.newCustomer.ratio });
    switch (field) {
    case 'budget': return { budget: { before: { limitDayBudget: beforeState.limitDayBudget, campaignDayBudget: beforeState.campaignDayBudget }, after: { limitDayBudget: afterState.limitDayBudget, campaignDayBudget: afterState.campaignDayBudget }, unit: '分' } };
    case 'roi': return { roi: { before: beforeState.constraintValue, after: afterState.constraintValue, unit: 'ROI × 100' }, newCustomer: { before: nc(beforeState), after: nc(afterState), unit: 'bid ×100 / factor' } };
    case 'time-type': return { dates: { before: { startTime: dayOf(beforeState.startTime), expireTime: dayOf(beforeState.expireTime) }, after: { startTime: dayOf(afterState.startTime), expireTime: dayOf(afterState.expireTime) } } };
    case 'name': return { name: { before: { length: beforeState.campaignName === null ? null : beforeState.campaignName.length }, after: { length: afterState.campaignName === null ? null : afterState.campaignName.length } } };
    case 'new-customer': return { newCustomer: { before: nc(beforeState), after: nc(afterState), unit: 'bid ×100 / factor' } };
    case 'qcpx': return { qcpxFlag: { before: beforeState.qcpxFlag, after: afterState.qcpxFlag, meaning: '0 不支持, 1 已开启, 2 待开启' } };
    default: return null;
    }
}

/** The answer's failure for this campaign: qcpx lists the campaigns it changed in data.campaignIdList (the page reads nothing else from any of the six answers). */
export function qcpxRefusal(data, id) {
    if (!isObject(data) || !Array.isArray(data.campaignIdList)) return 'the answer has no campaignIdList (the page reads the campaigns that were changed from it)';
    return data.campaignIdList.some((x) => String(x) === String(id)) ? null : `the campaign is not in the answer's campaignIdList of the campaigns that were changed (${data.campaignIdList.length} listed)`;
}
