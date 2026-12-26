// 全域推广 (r2, 简单投) create: the request body and the read-back. Pure.
//
// The body is the one the 乘风 page builds on 立即投放 (bundle module 83613, function em, new-create branch),
// field for field and in the same order. Money and ROI go out ×100 (the page's exact multiply, Hn(x, 100)):
// a 300 元 budget is 30000, an ROI of 3.5 is 350. The read-back is r2/ad/detail {campaignId}, whose detailData
// the page maps back to the form with the same ÷100 (module around @3401314).
//
// Every key of the body has a read-back rule in READBACK or is reported unverifiable: nothing that was sent can
// drop out of the comparison and leave a complete-looking success (docs/REVERSE-ENGINEERING.md §五).
//
// Contracts read from the bundle but not seen live (no create has been made):
//   - r2MaterialSetting is the per-SPU note list the page builds from note/query_recommend_note
//     ([{ecomBizSpuId, noteSetting:[{noteId, noteSourceType, noteRecType, noteType}]}]); it has no read-back field;
//   - the page reads only data.campaignId from the create answer;
//   - long-term is sent as expireTime "" + timeType 0 and read back as a date after 2050-12-31;
//   - several SPU ids: whether one campaign or one per SPU is created (detailData carries a single ecomBizSpuId).

import { usageError } from '../errors.mjs';
import { checkDate, todayInShanghai } from '../dates.mjs';
import { LIMIT_DAY_BUDGET, MARKETING_TARGET, NEW_CUSTOMER_FLAG, OPTIMIZE_TARGET, QCPX_FLAG, TIME_TYPE } from './enums.mjs';

/** Extra headers the page sends with r2/ad/create (module 28144 → constants of module 7006). */
export const R2_CREATE_HEADERS = Object.freeze([
    ['uploader-bizname', 'ark-ad'],
    ['uploader-scene', 'ad_static'],
    ['uploader-keys', '["photoFillInfo.fileKey"]'],
]);

export const R2_PATHS = Object.freeze({
    create: 'ad:/r2/ad/create',
    detail: 'ad:/r2/ad/detail',
    edit: 'ad:/r2/ad/edit',
    suggest: 'ad:/r2/suggest',
});

/**
 * yuan (or an ROI) → the platform's integer ×100, refusing more than two decimals instead of rounding.
 * @param {string} name  option name for the error
 */
export function times100(name, value) {
    const text = String(value).trim();
    if (!/^\d+(\.\d{1,2})?$/.test(text)) throw usageError(`--${name} must be a positive number with at most two decimals (got "${value}")`);
    const [int, frac = ''] = text.split('.');
    const n = Number(int) * 100 + Number(frac.padEnd(2, '0'));
    if (!Number.isSafeInteger(n) || n <= 0) throw usageError(`--${name} must be greater than 0 (got "${value}")`);
    return n;
}

/** Today in Beijing time as YYYY-MM-DD (the page uses dayjs() in the operator's browser). */
export { todayInShanghai };

/**
 * @param {object} o
 * @param {'goods'|'live'} [o.promote]    商品推广 (default) or 直播推广
 * @param {number} [o.marketingTarget]     overrides the one implied by `promote`
 * @param {number} [o.optimizeTarget]      overrides 83 (goods) / 84 (live)
 * @param {string[]} [o.spuIds]            ecomBizSpuIds (goods: required)
 * @param {string} [o.liveUserId]          live: required
 * @param {string} o.roi                   target ROI, e.g. "3.5" → constraintValue 350
 * @param {string} [o.budget]              "unlimited" or 元, e.g. "300" → limitDayBudget 1, campaignDayBudget 30000
 * @param {string} [o.start]               YYYY-MM-DD (default today, Beijing)
 * @param {string} [o.end]                 YYYY-MM-DD; absent = 长期投放
 * @param {string[]} [o.excludeNoteIds]
 * @param {number} [o.qcpxFlag]            default 1 (the form default)
 * @param {string} [o.newCustomerRoi]      turns 新客快投 on with this ROI (×100)
 * @param {number} [o.newCustomerRatio]    newCustomerBidRatio, sent as given
 * @param {object} [o.materialSetting]     r2MaterialSetting, sent as given
 * @param {boolean} [o.enableManualSelectNote]  the 「手动上传笔记」 switch: 1 when the r2MaterialSetting carries notes the seller chose (noteRecType 0), else 0 (the page's Number(info.enableManualSelectNote) || 0)
 * @param {object} [o.extra]               extra top-level fields, merged last (caller's responsibility)
 */
export function buildR2CreateBody(o, { today = todayInShanghai() } = {}) {
    const promote = o.promote ?? 'goods';
    if (!['goods', 'live'].includes(promote)) throw usageError('--promote must be goods or live');
    const live = promote === 'live';
    const marketingTarget = o.marketingTarget ?? (live ? MARKETING_TARGET['直播推广x日常销售'] : MARKETING_TARGET['商品推广x日常销售']);
    const optimizeTarget = o.optimizeTarget ?? (live ? OPTIMIZE_TARGET['全站直播ROI'] : OPTIMIZE_TARGET['全站商销ROI']);
    const spuIds = (o.spuIds ?? []).map(String).filter(Boolean);
    if (!live && spuIds.length === 0) throw usageError('商品推广 needs at least one --spu-id');
    if (new Set(spuIds).size !== spuIds.length) throw usageError('--spu-id lists the same SPU twice');
    if (live && !o.liveUserId) throw usageError('直播推广 needs --live-user-id');
    if (o.roi === undefined) throw usageError('--roi is required (目标投入产出比, e.g. 3.5)');

    if (o.budget === undefined) throw usageError('--budget is required: 元 per day, or "unlimited"');
    let limitDayBudget;
    let campaignDayBudget;
    if (o.budget === 'unlimited') {
        limitDayBudget = LIMIT_DAY_BUDGET['不限预算'];
    } else {
        limitDayBudget = LIMIT_DAY_BUDGET['指定预算'];
        campaignDayBudget = times100('budget', o.budget);
    }
    const startTime = checkDate('start', o.start ?? today);
    if (o.end !== undefined) checkDate('end', o.end);
    if (o.end !== undefined && o.end < startTime) throw usageError('--end is before --start');

    const body = {
        marketingTarget,
        optimizeTarget,
        ecomBizSpuIds: spuIds,
        liveUserId: live ? String(o.liveUserId) : undefined,
        limitDayBudget,
        campaignDayBudget,
        constraintValue: times100('roi', o.roi),
        startTime,
        expireTime: o.end ?? '',
        photoFillInfo: [],
        excludeNoteIds: (o.excludeNoteIds ?? []).map(String),
        timeType: o.end === undefined ? TIME_TYPE['长期投放'] : TIME_TYPE['自定义'],
        r2MaterialSetting: o.materialSetting,
        qcpxFlag: o.qcpxFlag ?? QCPX_FLAG['已开启'],
        enableManualSelectNote: o.enableManualSelectNote ? 1 : 0,
        aigcMaterialList: [],
    };
    if (o.newCustomerRoi !== undefined) {
        body.newCustomerFlag = NEW_CUSTOMER_FLAG['开启'];
        body.newCustomerConstraintValue = times100('new-customer-roi', o.newCustomerRoi);
        body.newCustomerBidRatio = o.newCustomerRatio;
    } else if (o.newCustomerRatio !== undefined) {
        throw usageError('--new-customer-ratio needs --new-customer-roi (新客快投 is off without it)');
    }
    Object.assign(body, o.extra ?? {});
    // Drop undefined like JSON.stringify would, so the preview shows exactly what goes out.
    return JSON.parse(JSON.stringify(body));
}

/** The page's own long-term test on read-back (module around @3401314): expireTime later than 2050-12-31. */
export const LONG_TERM_AFTER = '2050-12-31';

/** The page's reading of detailData.expireTime: 0 长期投放, 1 自定义, undefined when absent or not a date. */
export function timeTypeFromExpire(expireTime) {
    if (typeof expireTime !== 'string' || expireTime === '') return undefined;
    const t = new Date(expireTime).getTime();
    if (Number.isNaN(t)) return undefined;
    return t > new Date(LONG_TERM_AFTER).getTime() ? TIME_TYPE['长期投放'] : TIME_TYPE['自定义'];
}

const present = (v) => v !== undefined && v !== null;
const idList = (list) => (Array.isArray(list) ? list.map((x) => String(x && typeof x === 'object' ? x.noteId ?? x.id : x)).sort() : undefined);
const direct = (key, norm = (v) => v) => ({ want: (body) => norm(body[key]), seen: (d) => (present(d[key]) ? norm(d[key]) : undefined) });

/**
 * How each create-body key is confirmed in r2/ad/detail's detailData. Every key the create body can carry has
 * an entry; a key without one (anything --extra adds that is not here) is unverifiable by construction.
 * An entry with `unverifiable` is sent but has no known read-back field: the row can then never be
 * VERIFIED_SUCCESS. Field names and ÷100 units follow the page's edit form, which fills itself from detailData.
 */
export const READBACK = Object.freeze({
    marketingTarget: direct('marketingTarget'),
    optimizeTarget: direct('optimizeTarget'),
    limitDayBudget: direct('limitDayBudget'),
    campaignDayBudget: direct('campaignDayBudget'),
    constraintValue: direct('constraintValue'),
    qcpxFlag: direct('qcpxFlag'),
    newCustomerFlag: direct('newCustomerFlag'),
    newCustomerConstraintValue: direct('newCustomerConstraintValue'),
    newCustomerBidRatio: direct('newCustomerBidRatio'),
    promotionTargetMode: direct('promotionTargetMode'),
    liveUserId: direct('liveUserId', String),
    liveRoomTitle: direct('liveRoomTitle'),
    substitutedUserId4LiveRoom: direct('substitutedUserId4LiveRoom', String),
    startTime: { want: (b) => b.startTime, seen: (d) => (typeof d.startTime === 'string' && d.startTime ? d.startTime.slice(0, 10) : undefined) },
    // 长期投放 is sent as expireTime "" + timeType 0 and read back as a far date; both keys are checked on the
    // page's own rule, so a long-term request read back with a finite end date is a mismatch, not a match.
    timeType: { want: (b) => b.timeType, seen: (d) => timeTypeFromExpire(d.expireTime) },
    expireTime: {
        want: (b) => (b.expireTime ? b.expireTime : 'long-term'),
        seen: (d) => {
            const tt = timeTypeFromExpire(d.expireTime);
            if (tt === undefined) return undefined;
            return tt === TIME_TYPE['长期投放'] ? 'long-term' : d.expireTime.slice(0, 10);
        },
    },
    ecomBizSpuIds: {
        // detailData carries ONE ecomBizSpuId; with several SPUs sent it cannot say what happened to the rest.
        unverifiable: (b) => (b.ecomBizSpuIds.length > 1
            ? `${b.ecomBizSpuIds.length} SPUs were sent and detailData carries a single ecomBizSpuId; whether the others became campaigns of their own is not known`
            : null),
        want: (b) => b.ecomBizSpuIds.map(String),
        seen: (d) => (present(d.ecomBizSpuId) ? [String(d.ecomBizSpuId)] : undefined),
    },
    excludeNoteIds: { want: (b) => idList(b.excludeNoteIds), seen: (d) => idList(d.excludeNoteIds) },
    photoFillInfo: {
        want: (b) => b.photoFillInfo.map((p) => String(p.fileKey ?? p.fileId ?? '')).sort(),
        seen: (d) => (Array.isArray(d.photoFillInfo) ? d.photoFillInfo.map((p) => String(p.fileKey ?? p.fileId ?? '')).sort() : undefined),
    },
    enableManualSelectNote: { want: (b) => Number(Boolean(b.enableManualSelectNote)), seen: (d) => (present(d.enableManualSelectNote) ? Number(Boolean(d.enableManualSelectNote)) : undefined) },
    aigcMaterialList: {
        unverifiable: (b) => (b.aigcMaterialList.length > 0 ? 'the page rewrites AIGC materials on read-back (module 75795 hr); no field-level mapping is known' : null),
        want: (b) => b.aigcMaterialList.length,
        seen: (d) => (Array.isArray(d.aigcMaterialList) ? d.aigcMaterialList.length : undefined),
    },
    r2MaterialSetting: { unverifiable: () => 'r2/ad/detail has no known field for it: the page rebuilds it from recommended notes instead of reading it back' },
    arkAdSource: { unverifiable: () => 'no read-back field is known' },
});

/**
 * What the platform is known to store differently from what a create sent (VALIDATION F44, F45, F49; two plans each). An explanation shown on the mismatch, never a match: the row
 * still reads "read back differently".
 */
export function explainReadBack(field, requested, observed) {
    if (field === 'optimizeTarget' && requested === 83 && observed === 96) {
        return 'the page\'s 全站商销ROI (83) is stored as 商品7日整体支付ROI (96): the page\'s own enumeration (ads-cf module 44666); the list row\'s constraintType is 96 as well';
    }
    if (field === 'enableManualSelectNote' && requested === 1 && observed === 0) {
        return 'the detail keeps the manual notes in manualNoteIds and reads this flag as 0 (two plans); what the flag is for was not established';
    }
    return null;
}

/**
 * The read-back plan for a create body: one check per body key.
 * @returns {{ requested: Record<string, any>, unverifiable: {field: string, reason: string}[] }}
 *   Every key of `body` is in exactly one of the two.
 */
export function readBackPlan(body) {
    const requested = {};
    const unverifiable = [];
    for (const key of Object.keys(body)) {
        const rule = READBACK[key];
        if (!rule) {
            unverifiable.push({ field: key, reason: 'no read-back mapping for this field (sent via --extra?)' });
            continue;
        }
        const why = rule.unverifiable?.(body);
        if (why || !rule.want) {
            unverifiable.push({ field: key, reason: why || 'no read-back field is known' });
            continue;
        }
        requested[key] = rule.want(body);
    }
    return { requested, unverifiable };
}

/** detailData → observed values for the keys the plan will compare; a key the detail lacks stays undefined. */
export function observedFromDetail(detailData, requested) {
    if (!detailData || typeof detailData !== 'object') return { observed: null, notes: ['r2/ad/detail answered without detailData'] };
    const observed = {};
    for (const key of Object.keys(requested)) observed[key] = READBACK[key].seen(detailData);
    return { observed, notes: [] };
}

// ── r2MaterialSetting: the per-SPU note list, built the way the page builds it (computed Y in module 83613) ──

/** Enum values the recommendation request and the note setting use (bundle, 2026-09-28). */
export const NOTE_REC_TYPE = Object.freeze({ '简单投推荐笔记': 10, '黑盒推荐笔记': 8, '推荐笔记': 5, '非推荐笔记': 0 });
export const PROMOTION_TARGET = Object.freeze({ '笔记': 1, '直播间': 18, '笔直同推': 19 });
export const DELIVERY_MODE = Object.freeze({ '托管': 1, '自定义': 0, '托管plus': 3 });
export const PLACEMENT = Object.freeze({ '通投': 4, '搜索': 2, '信息流': 1, '视频流': 7 });

/** The body of note/query_recommend_note as the 全域推广 page sends it. */
export function recommendNotesBody({ promote = 'goods', spuIds = [], liveUserId, excludeNoteIds = [], marketingTarget, optimizeTarget }) {
    const live = promote === 'live';
    return JSON.parse(JSON.stringify({
        bizType: NOTE_REC_TYPE['简单投推荐笔记'],
        ecomSpuIds: spuIds.map(String),
        excludeNoteIds: excludeNoteIds.map(String),
        liveUserIds: live ? [String(liveUserId)] : undefined,
        marketingTarget: marketingTarget ?? (live ? MARKETING_TARGET['直播推广x日常销售'] : MARKETING_TARGET['商品推广x日常销售']),
        optimizeTarget: optimizeTarget ?? (live ? OPTIMIZE_TARGET['全站直播ROI'] : OPTIMIZE_TARGET['全站商销ROI']),
        promotionTarget: live ? PROMOTION_TARGET['直播间'] : PROMOTION_TARGET['笔记'],
        deliveryMode: DELIVERY_MODE['托管'],
        placement: PLACEMENT['通投'],
    }));
}

/**
 * r2MaterialSetting from the recommended notes, as the page builds it without manual note selection:
 *   goods: one entry per SPU, holding the recommended notes whose recoSpuIds contain that SPU;
 *   live:  a single entry holding all recommended notes.
 * Excluded notes are left out. `useRecommended` false (the page's arkad_r2_ube whitelist, or 白盒 mode on the two
 * subtask whitelists) sends the entries with empty note lists, as the page does.
 */
export function materialSettingFromNotes({ promote = 'goods', spuIds = [], notes = [], excludeNoteIds = [], useRecommended = true }) {
    const excluded = new Set(excludeNoteIds.map(String));
    const pick = (n) => ({ noteId: n.noteId, noteSourceType: n.noteSourceType, noteRecType: NOTE_REC_TYPE['简单投推荐笔记'], noteType: n.noteType });
    const usable = useRecommended ? notes.filter((n) => n && !excluded.has(String(n.noteId))) : [];
    if (promote === 'live') return [{ noteSetting: usable.map(pick) }];
    const bySpu = new Map(spuIds.map((id) => [String(id), { ecomBizSpuId: String(id), noteSetting: [] }]));
    for (const n of usable) {
        for (const spu of n.recoSpuIds ?? []) bySpu.get(String(spu))?.noteSetting.push(pick(n));
    }
    return [...bySpu.values()];
}
