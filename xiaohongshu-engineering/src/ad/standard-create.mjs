// 乘风 · 标准投 (r1) create: the body of POST ad/ad/create, the page's own rules for the selection this tool builds, the reads that settle what the page reads before it sends, and the
// read-back. Pure — no browser, no network.
//
// WHAT THIS IS. The 推广管理 page's 创编 form (ads-cf index.97c05c49.js, module 79309: the submit function `eB` @538378, the body `to` @540927–@549087, the send `bi` of module 82256 @3658302,
// POST ${YA}/ad/create, transform:false so the keys are camelCase on the wire, headers uploader-bizname / uploader-scene / uploader-keys) is a wizard with a great many states. This builds the
// body of ONE reachable state, named exactly (the "profile" below), and says so in the result. Nothing outside it is built; a body outside it is refused by the registry's check.
//
// THE PROFILE (every choice is a state the page's own controls can be put in, from its code; run live once on 2026-10-15 — VALIDATION F46: the create answered {code 0, success, data: {campaignId}} and
// ad/detail read back 37 fields as sent, exploreState 0 as -1; the note-bound reads below were seen on that run, the other shapes stay the page's own). It is NOT the page's untouched default in two places, both switched OFF by hand here: the quick bids and the AI 自动优化 are ON
// when the page opens (module 64456 @3318552–@3318599; module 65863 @3297054, module 69639 props), and the profile is the state a seller gets by clicking each of them off:
//   mode               新版 创编 (enableProductPriority 1: the page's default, localStorage StandardCreateMode default r6["新版"], module 47006 @3268586; arkad_legacy_create_offline forces it)
//   营销目标            商品推广 × 日常销售 (marketingTarget 3) or × 笔记加热 (4); 广告位 通投 (placement 4); 投放模式 托管 (deliveryMode 1); promotionTarget 笔记 (1)
//   优化目标 / 出价      3: optimizeTarget 86 商品7日总支付ROI (the first of the page's list, module 70703 @3366640) or 88 商品1日总支付ROI; biddingStrategy 控成本投放 (7), constraintType = the
//                      target (86 / 88), the bid is the target ROI ×100.   4: optimizeTarget 1 互动量, biddingStrategy 控成本投放 (7), constraintType 互动成本 (1), the bid is 元 per
//                      interaction ×100
//   笔记               白盒 + 手动上传笔记 (promotionTargetMode 0, enableManualSelectNote 1): the notes are the ones asked for, each bound to the one SPU asked for (multiSpuList), none is chosen by
//                      the platform (no recNoteIds / chooseNoteIds / noteRecType / excludeNoteIds)
//   转化组件            3: 商品组件 (the only one the page offers for 日常销售, CreativityDrawer @673474); 4: 不使用组件 / 商品组件 / 搜索组件
//   快投               直播快投 / 搜索快投 / 新客快投 all switched 关闭 by hand (switchLiveQuick / switchSearchQuick / changeNewCustomerQuick, module 79309 @762694–@763179; the page opens with all
//                      three ON); that is windSearchSwitch 0 for 3 and no key for the others
//   AI 优化 / 素材      switched 不启用 by hand (AutoOptimizeTool, module 69639 `Z` @4457; the page opens with it 启用, 优化封面 + 优化标题): optimizeTools {enable: false, optimizeType: []},
//                      aigcMaterialList [], photoFillInfo / titleFillInfo []
//   定向               the page's untouched default: 智能定向, 地域 不限, 性别 不限, 年龄 不限, 拓展定向 开 (module 12728 `k()` @3328542, KS of module 22360 @3392372)
//   投放时段            全时段 (timePeriodType 0; timePeriod is the page's untouched all-"0" placeholder, module 33998 `__`)
//
// What is NOT reproduced (the result and the help say so): the page's 笔记预检 (note/send_approval_pre + get_approval_result, module 27574: it creates audit records, so it is not a read), the
// 优选素材 read (batch/get/material/prefer/info) that fills photoFillInfo / titleFillInfo, the 高级定向 prompt after notes are saved, 商品优选的黑盒推荐笔记 (query_recommend_note with
// bizType 20), 托管plus, 搜索 / 信息流 / 视频流 广告位, 自定义投放, 直播推广, 组合投放, 一键起量, the quick bids, 订单量类目标. The 账号异常 gate and the 笔记加热 account gate ARE reproduced
// (readAccountState: user/info + user/apply/status_v2 + resource/info, ported from module 23167 and module 79309 @563969).
//
// Units (page code only; a campaign has never been read): the command line takes 元 and ROI with at most two decimals; the wire and every read-back field is that ×100 as a whole number
// (Hn(x, 100) of module 77817, ÷100 in the detail→form mappings of module 47006 `eW`): ROI 3.5 → constraintValue 350, a 300 元 budget → campaignDayBudget 30000.

import { createHash } from 'node:crypto';
import { XhsError, usageError } from '../errors.mjs';
import { isCalendarDate, todayInShanghai } from '../dates.mjs';
import { READBACK, times100 } from './r2.mjs';
import { formatFen, readFriendly } from './campaign-edit.mjs';

export const STANDARD_APP = 'ads-cf';

export const STANDARD_PATHS = Object.freeze({
    create: 'ad:/ad/create',
    /** GET, query {campaignId: <text>}: the 标准投 edit page's source (module 79309 @1030605 → module 47331 `OO`); answers {baseConfig, targetConfig, keywordInfo, creativityConfig}. */
    detail: 'ad:/ad/detail',
    whitelist: 'ad:/common/whitelist/userid',
    /** POST {noteIdList, campaignId?}: the page's "add notes by id" (route prefill @1031295, 批量添加排除笔记 @2917427); answers {notes: [...]}. */
    batchNote: 'ad:/note/batch_note',
    /** POST {noteIdList}: the notes' products (module 82256 `x`, which keeps only rows with hasValidSku); answers {relateSpuInfos: [...]}. */
    noteRelateSpu: 'ad:/spu/note_relate_spu',
    /** POST {noteIdList}: the 置顶评论区 text a note already has on its product (module 65863 `q`); answers {relateCommentMap}. */
    noteRelateComment: 'ad:/note_relate_comment',
    /** POST {name, marketingTargetList, page}: the 计划名称 duplicate check of CampaignInfo (module 79309 @594412, module 47331 `_y`). */
    nameList: 'ad:/campaign/base/list',
    /** GET: the signed-in user: isFriendlySeller (the 智能优惠券 switch, module 79309 @947616) and the account-state fields the page's account gate reads (module 23167 `m`). */
    user: 'ad:/user/info',
    /** POST, no body: the ad account's application / qualification state (module 85218 `d` @3786661, fetchUserApplyInfoV2 of module 23167). */
    applyStatus: 'ad:/user/apply/status_v2',
    /** POST, no body: the account's resource switches (module 85218 `u`, fetchUserResourceInfo of module 23167). */
    resourceInfo: 'ad:/resource/info',
});

/** The headers the page sends with ad/create (module 82256 `h` @3658302; bizname / scene are module 7006's gO / yl): [name, value] pairs, the text of uploader-keys as the page writes it. */
export const STANDARD_CREATE_HEADERS = Object.freeze([
    ['uploader-bizname', 'ark-ad'],
    ['uploader-scene', 'ad_static'],
    ['uploader-keys', '["creativityConfig.creativityList.liveRoomImage", "creativityConfig.creativityList.photoFillInfo.fileKey", "creativityConfig.aigcMaterialList.imageInfo.images.fileId"]'],
]);

/** The top-level keys the page's `to` can carry (keywordInfo only with 搜索快投 / a 搜索 ad position; pageEnterTime / pageSubmitTime are its funnel timestamps). */
export const BODY_KEYS = Object.freeze(['baseConfig', 'targetConfig', 'keywordInfo', 'creativityConfig', 'pageEnterTime', 'pageSubmitTime']);

// ── the page's enumerations (module 44666 / 58478 / 38072 / 1143) ───────────────────────────────
export const MARKETING_TARGET = Object.freeze({ daily: 3, boost: 4 });
export const E = Object.freeze({
    placementAll: 4,                 // W["通投"]
    deliveryHosted: 1,               // oS["托管"]
    promotionTargetNote: 1,          // fQ["笔记"]
    biddingCostControl: 7,           // DX["控成本投放"]
    optimizeRoi7: 86,                // nO["商品7日总支付ROI"]
    optimizeRoi1: 88,                // nO["商品1日总支付ROI"]
    optimizeInteraction: 1,          // nO["互动量"]
    constraintInteractionCost: 1,    // uF["互动成本"]
    limitUnlimited: 0, limitLimited: 1,
    pacingEven: 1, pacingFast: 2,    // CJ["匀速"] / CJ["加速"]
    timeLongTerm: 0, timeCustom: 1,  // W2
    timePeriodAll: 0,                // ts["全时段"]
    promotionModeWhite: 0,           // KS["白盒"]
    exploreClosedOnce: 0,            // qw["开启过但关闭"]
    qcpxNo: 0, qcpxOn: 1, qcpxPending: 2,
    conversionNone: 0, conversionProduct: 1, conversionSearch: 8,   // dM["无"] / ["笔记（商品组件）"] / ["笔记（搜索组件）"]
    positionBottom: 0, positionPinComment: 1,                       // yO["图片或视频底部"] = ["互动胶囊区"] = 0, ["置顶评论区"] = 1
    targetSmart: 2,                  // yK["智能定向"]
    keywordSmart: 2,                 // KX["手动智能"]
});
/** `g.No` of module 1143: the 搜索词 / 互动胶囊 text a 商品组件 carries. */
export const PRODUCT_BAR_CONTENT = '购买同款商品';
/** The page's `timePeriod` placeholder (module 33998 `__`): seven days of 24 "0". 全时段 is timePeriodType 0; the placeholder is not a schedule. */
export const TIME_PERIOD_PLACEHOLDER = Object.freeze({
    mon: '0'.repeat(24), tues: '0'.repeat(24), wed: '0'.repeat(24), thur: '0'.repeat(24), fri: '0'.repeat(24), sat: '0'.repeat(24), sun: '0'.repeat(24),
});

/** The page's limits (module 73708 tP / cZ, 10155 h3, 64456 / 79309 input maxLength). */
export const LIMITS = Object.freeze({
    bidMinYuan: 0.1, roiMax: 100, orderBidMax: 90000, otherBidMax: 499.99, budgetMinYuan: 300, budgetMaxYuan: 999999,
    nameMax: 50, creativityNameMax: 50, commentMax: 30, searchWordMax: 20,
    /** a sanity bound for the 置顶评论区 text a note ALREADY has on its product (the platform's own, not typed: the page's typed limit is commentMax and it disables the input for these) */
    ownCommentSanityMax: 100,
    /** the page's own cap (单计划笔记上限100篇, module 1143 KJ) */
    pageMaxNotes: 100,
    /** 自设: this tool's cap on one run (the page allows 100). The first real creates should be small, and the reads are one request each for all the notes. */
    maxNotes: 10,
});

/** RK of module 11648 @3716166: the targets whose bid is an ROI (capped at 100) and the ones whose bid is a cost per order (capped at 90000); every other target's bid is capped at 499.99. */
export const ROI_TARGETS = Object.freeze([17, 25, 86, 88, 95, 96, 83, 84]);
export const ORDER_TARGETS = Object.freeze([4, 24, 87, 89, 94]);

/** The flags the page's gates read for this selection (names as the page asks the flag service, module 70703 / 79309): asked together, every one must be answered with a boolean. */
export const FLAGS = Object.freeze({
    mcnAgent: 'mcn_agent_white_list_new',      // 商品推广 is not offered to it (MarketingDemand list, module 70703 @3364253)
    saleFsVfBlack: 'sale_fs_vf_black',         // 通投 is not offered for 商品推广 × 日常销售 (Placement visibility, @3365233)
    banFeedSearch: 'ban_feed_search_flag',     // 通投 is not offered for 商品推广 × 笔记加热
    noteDisable: 'note_disable_white_list',    // the note filter also drops notes the platform marks disable (module 33009, module 59653 `Nw`)
    approvalPre: 'arkad_note_approval_pre',    // the page pre-audits the notes (module 27574): not reproduced; said in the result
    qcpxSwitch: 'chengfeng_qcpx',              // the page shows the 智能优惠券 switch only with it (module 79309 @945341); without it the plan keeps the default 已开启
    workflowOptimization: 'standard_create_workflow_optimization',   // useWorkflowOptimization (module 47006 `eo`): the page does not show 投放速率 on a new plan, so 匀速投放 cannot be chosen (eL @935702)
});
export const FLAG_NAMES = Object.freeze(Object.values(FLAGS));

/** Note `status` values the page drops from a selection (module 57744 `$p`, enum l$ of module 1143) and the page's word for each. */
export const NOTE_UNUSABLE_STATUS = Object.freeze({
    2: '笔记违规', 3: '笔记已删除', 7: '笔记违规', 8: '已有营销模版', 9: '淘宝外链', 10: '仅自己可见', 11: '抽奖笔记', 12: '合作码被关闭或已失效', 13: '授权失效', 21: '笔记违规', 22: '合作码失效',
});

const TARGET_SPEC = Object.freeze({
    [MARKETING_TARGET.daily]: Object.freeze({
        name: '商品推广 × 日常销售', optimizeTargets: [E.optimizeRoi7, E.optimizeRoi1], defaultOptimize: E.optimizeRoi7, bid: 'roi', components: ['product'], defaultComponent: 'product',
    }),
    [MARKETING_TARGET.boost]: Object.freeze({
        name: '商品推广 × 笔记加热', optimizeTargets: [E.optimizeInteraction], defaultOptimize: E.optimizeInteraction, bid: 'cost', components: ['none', 'product', 'search'], defaultComponent: 'none',
    }),
});
export const targetSpec = (marketingTarget) => TARGET_SPEC[marketingTarget];

const COMPONENT_TYPE = Object.freeze({ none: E.conversionNone, product: E.conversionProduct, search: E.conversionSearch });

const mismatch = (message) => new XhsError('SCHEMA_MISMATCH', message, {
    hint: 'The page\'s shape was never seen on this account (it has no 标准投 plan and no note), or the platform changed it. Nothing was sent: read it with "xhs probe" and compare with the page code.',
});
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isWhole = (v) => Number.isSafeInteger(v);

// ── option parsing: the page's own rules, offline ────────────────────────────────────────────────

/** The page's input rule for a name: trimmed (modelModifiers trim), not empty (计划名称不能为空), at most 50 (计划名称不能超过50个字符). */
export function readNameOption(value) {
    if (typeof value !== 'string' || value.trim() === '') throw usageError('--name is required: the campaign\'s name, not empty (the page: 计划名称不能为空)');
    const name = value.trim();
    if (name.length > LIMITS.nameMax) throw usageError(`--name is ${name.length} characters; the page's limit is ${LIMITS.nameMax} (计划名称不能超过50个字符)`);
    return name;
}

/** --spu-id: ONE product. */
export function readSpuOption(list = []) {
    const ids = list.flatMap((v) => String(v).split(',')).map((s) => s.trim()).filter(Boolean);
    if (ids.length !== 1) throw usageError('give exactly one --spu-id: this command creates one campaign for one product');
    if (!/^[A-Za-z0-9_-]{4,64}$/.test(ids[0])) throw usageError(`--spu-id must be the product's id (letters, digits, "_" and "-"), got "${ids[0]}"`);
    return ids[0];
}

/** --note-id: one to LIMITS.maxNotes distinct ids. */
export function readNoteIds(list = []) {
    const ids = list.flatMap((v) => String(v).split(',')).map((s) => s.trim()).filter(Boolean);
    if (ids.length === 0) throw usageError('give at least one --note-id: the notes this campaign promotes (the platform picks none here)');
    for (const id of ids) if (!/^[A-Za-z0-9_-]{6,64}$/.test(id)) throw usageError(`--note-id must be a note's id (letters, digits, "_" and "-"), got "${id}"`);
    if (new Set(ids).size !== ids.length) throw usageError('--note-id lists the same note twice');
    if (ids.length > LIMITS.maxNotes) throw usageError(`at most ${LIMITS.maxNotes} notes per run (this tool's own limit; the page allows ${LIMITS.pageMaxNotes})`);
    return ids;
}

/** A per-note whole-number option given once (applies to every note) or once per note (by position): the values, or null when it is not given. */
export function readPerNote(name, list, count) {
    if (list === undefined) return null;
    const vals = list.flatMap((v) => String(v).split(',')).map((s) => s.trim()).filter(Boolean);
    for (const v of vals) if (!/^\d+$/.test(v)) throw usageError(`--${name} must be whole numbers (got "${v}")`);
    const nums = vals.map(Number);
    if (nums.length === 1) return Array.from({ length: count }, () => nums[0]);
    if (nums.length !== count) throw usageError(`--${name} is given ${nums.length} times for ${count} notes: give it once (for all) or once per --note-id, in the same order`);
    return nums;
}

function readBudget(value) {
    if (value === undefined) throw usageError('--budget is required: 元 per day (300 to 999999, at most two decimals), or "unlimited" (no cap at all)');
    if (String(value).trim().toLowerCase() === 'unlimited') return { unlimited: true, fen: null };
    const fen = times100('budget', value);
    if (fen < LIMITS.budgetMinYuan * 100 || fen > LIMITS.budgetMaxYuan * 100) {
        throw usageError(`--budget must be from ${LIMITS.budgetMinYuan} to ${LIMITS.budgetMaxYuan} 元 (the page: 预算需要介于${LIMITS.budgetMinYuan}-${LIMITS.budgetMaxYuan}之间), or "unlimited"`);
    }
    return { unlimited: false, fen };
}

/**
 * The upper bound of the bid the page's form gives (RK of module 11648 @3716166): an ROI target 100; any other target the smaller of the daily budget (元, or 999999 without one) and 499.99.
 * The lower bound is 0.1 (tP["下限"]).
 */
export function bidMaxYuan({ optimizeTarget, budget }) {
    if (ROI_TARGETS.includes(optimizeTarget)) return LIMITS.roiMax;
    const cap = ORDER_TARGETS.includes(optimizeTarget) ? LIMITS.orderBidMax : LIMITS.otherBidMax;
    return Math.min(budget.unlimited ? LIMITS.budgetMaxYuan : budget.fen / 100, cap);
}

/**
 * The options → the one spec this command builds, with every page rule checked offline. `today` is the Beijing day.
 * @returns {object} { marketingTarget, optimizeTarget, constraintType, name, budget, bidFen, pacingMode, qcpxFlag, timeType, startTime, expireTime, component, comment, searchWord, spuId, noteIds,
 *                     noteTypes, noteSourceTypes }
 */
export function readCreateOptions(opts, { today }) {
    const mt = opts['marketing-target'] === undefined ? MARKETING_TARGET.daily : Number(opts['marketing-target']);
    if (!Object.hasOwn(TARGET_SPEC, mt)) throw usageError('--marketing-target must be 3 (商品推广 × 日常销售) or 4 (商品推广 × 笔记加热): the others are not built');
    const ts = TARGET_SPEC[mt];

    const optimizeTarget = opts['optimize-target'] === undefined ? ts.defaultOptimize : Number(opts['optimize-target']);
    if (!ts.optimizeTargets.includes(optimizeTarget)) {
        throw usageError(`--optimize-target for ${ts.name} must be one of ${ts.optimizeTargets.join(', ')}${ts.optimizeTargets.length > 1 ? ' (86 商品7日总支付ROI is the page\'s first)' : ''}; the order-count targets and the rest are not built`);
    }
    const constraintType = mt === MARKETING_TARGET.daily ? optimizeTarget : E.constraintInteractionCost;

    const name = readNameOption(opts.name);
    const spuId = readSpuOption(opts['spu-id']);
    const noteIds = readNoteIds(opts['note-id']);
    const noteTypes = readPerNote('note-type', opts['note-type'], noteIds.length);
    if (noteTypes && noteTypes.some((v) => ![0, 1, 2].includes(v))) throw usageError('--note-type must be 0 (无笔记), 1 (图文笔记) or 2 (视频笔记)');
    const noteSourceTypes = readPerNote('note-source-type', opts['note-source-type'], noteIds.length);
    if (noteSourceTypes && noteSourceTypes.some((v) => v <= 0)) throw usageError('--note-source-type must be a source type of the note list (1 我的笔记, 2 蒲公英合作笔记, 4 主理人笔记, 6 导购笔记, 7 买手笔记 …)');

    // the bid: ROI for 日常销售, 元 per interaction for 笔记加热; the other option is refused rather than ignored
    if (ts.bid === 'roi') {
        if (opts.bid !== undefined) throw usageError('--bid is the 笔记加热 option (元 per interaction); 日常销售 takes --roi');
        if (opts.roi === undefined) throw usageError('--roi is required for 商品推广 × 日常销售: the target ROI, 0.1 to 100 (e.g. 3.5; sent ×100)');
    } else {
        if (opts.roi !== undefined) throw usageError('--roi is the 日常销售 option; 笔记加热 takes --bid (元 per interaction)');
        if (opts.bid === undefined) throw usageError('--bid is required for 商品推广 × 笔记加热: 元 per interaction, 0.1 to 499.99 (sent ×100)');
    }
    const bidFen = times100(ts.bid === 'roi' ? 'roi' : 'bid', ts.bid === 'roi' ? opts.roi : opts.bid);

    const budget = readBudget(opts.budget);
    const bidYuan = bidFen / 100;
    const max = bidMaxYuan({ optimizeTarget, budget });
    if (bidYuan < LIMITS.bidMinYuan || bidYuan > max) {
        throw usageError(`--${ts.bid === 'roi' ? 'roi' : 'bid'} ${bidYuan} is outside what the page takes for this target: from ${LIMITS.bidMinYuan} to ${max}${ts.bid === 'cost' ? ' (the smaller of the daily budget and 499.99)' : ''} (出价需要介于${LIMITS.bidMinYuan}-${max}之间)`);
    }
    // The page's lowest budget (d3 of module 10155) for these targets is the larger of 300 and the bid: readBudget holds 300, and the bound above holds a 笔记加热 bid to the budget
    // (an ROI is at most 100), so nothing is left to check here. standardCreateProblem holds the same floor on the body.

    let pacingMode = E.pacingFast;
    if (opts.pacing !== undefined) {
        const p = String(opts.pacing).trim().toLowerCase();
        if (p === 'fast') pacingMode = E.pacingFast;
        else if (p === 'even') pacingMode = E.pacingEven;
        else throw usageError('--pacing must be fast (加速投放, the page\'s default for 控成本投放) or even (匀速投放)');
    }
    // the page shows 投放速率 only under 指定预算 (eL of module 79309 @935702) and sets 加速投放 when 不限预算 is chosen (eM @935636), so 匀速投放 with 不限预算 is not a state it can be in
    if (pacingMode === E.pacingEven && budget.unlimited) throw usageError('--pacing even needs a daily budget: under 不限预算 the page hides 投放速率 and sets 加速投放');

    let qcpxFlag = E.qcpxNo;
    if (mt === MARKETING_TARGET.daily) {
        const q = opts.qcpx === undefined ? '' : String(opts.qcpx).trim().toLowerCase();
        if (q === 'on') qcpxFlag = E.qcpxOn;
        else if (q === 'off') qcpxFlag = E.qcpxPending;
        else throw usageError('--qcpx on|off is required for 日常销售: 智能优惠券 (the platform pays a coupon buyers see; the page\'s default is on, and it sends the flag even where the switch is disabled)');
    } else if (opts.qcpx !== undefined) {
        throw usageError('--qcpx is for 日常销售: the page sends qcpxFlag 0 (不支持) for 笔记加热');
    }

    // dates: the page's picker lets a day before today not be chosen (dateDisabled `eh` @934283); 长期投放 ("从今天起长期投放") is the untouched default (startTime today, expireTime "") and
    // sets startTime to today whenever it is chosen (e_ @934819), so a later start is only a 自定义 range's
    const start = opts.start === undefined ? today : opts.start;
    if (!isCalendarDate(start)) throw usageError(`--start must be a real calendar day YYYY-MM-DD (got "${start}")`);
    if (start < today) throw usageError(`--start ${start} is before today ${today}: the page's date picker does not let a day before today be chosen`);
    if (opts.end === undefined && start !== today) throw usageError(`--start ${start} needs --end: without one the plan is 从今天起长期投放 and the page starts it today`);
    let timeType = E.timeLongTerm;
    let expireTime = '';
    if (opts.end !== undefined) {
        if (!isCalendarDate(opts.end)) throw usageError(`--end must be a real calendar day YYYY-MM-DD (got "${opts.end}")`);
        if (opts.end < start) throw usageError(`--end ${opts.end} is before --start ${start}`);
        timeType = E.timeCustom;
        expireTime = opts.end;
    }

    // the creative's component
    const component = opts.component === undefined ? ts.defaultComponent : String(opts.component).trim().toLowerCase();
    if (!ts.components.includes(component)) {
        throw usageError(`--component for ${ts.name} must be ${ts.components.join(' | ')}${mt === MARKETING_TARGET.daily ? ' (the page offers only 商品组件 for 日常销售: 当前场景下仅支持商品组件)' : ''}`);
    }
    let comment = null;
    if (opts.comment !== undefined) {
        comment = String(opts.comment).trim();
        if (component === 'none') throw usageError('--comment is for the 商品组件 / 搜索组件 (the 置顶评论区 text); 不使用组件 has none');
        if (comment === '') throw usageError('--comment must not be empty (the page: 置顶评论区文案不能为空)');
        if (comment.length > LIMITS.commentMax) throw usageError(`--comment is ${comment.length} characters; the page's limit is ${LIMITS.commentMax}`);
    }
    let searchWord = null;
    if (component === 'search') {
        searchWord = opts['search-word'] === undefined ? '' : String(opts['search-word']).trim();
        if (searchWord === '') throw usageError('--search-word is required for the 搜索组件 (the page: 搜索词不能为空)');
        if (searchWord.length > LIMITS.searchWordMax) throw usageError(`--search-word is ${searchWord.length} characters; the page's limit is ${LIMITS.searchWordMax}`);
    } else if (opts['search-word'] !== undefined) {
        throw usageError('--search-word is for --component search');
    }

    return {
        marketingTarget: mt, optimizeTarget, constraintType, name, budget, bidFen, pacingMode, qcpxFlag, timeType, startTime: start, expireTime,
        component, comment, searchWord, spuId, noteIds, noteTypes, noteSourceTypes,
    };
}

// ── the creativity name (G of module 10155 @3357015, wi of module 59653) ─────────────────────────

/** AV() of module 5061 @3708853 with no arguments: YYYYMMDD_HHmmss (the page uses the operator's clock; this uses Beijing time). */
export function stampOf(now = new Date()) {
    const p = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
    }).formatToParts(now).reduce((o, x) => ({ ...o, [x.type]: x.value }), {});
    return `${p.year}${p.month}${p.day}_${p.hour}${p.minute}${p.second}`;
}

/** The creative's name from the campaign's name, as the page makes it when a note is added: a name that has a stamp gets the new stamp, any other gets "_<stamp>" (cut to 50 in all). */
export function creativityNameOf(campaignName, stamp) {
    const t = (typeof campaignName === 'string' ? campaignName : '').trim();
    const re = /\d{8}_\d{6}/;
    if (re.test(t)) return t.replace(re, stamp);
    const suffix = `_${stamp}`;
    return `${t.slice(0, Math.max(0, LIMITS.creativityNameMax - suffix.length))}${suffix}`;
}

// ── the body ─────────────────────────────────────────────────────────────────────────────────────

/**
 * The page's note entry for one note (the key order of module 79309 @545380; undefined keys are dropped when the body is serialised, as JSON.stringify does).
 * `note`: { noteId, noteType, noteSourceType, spu: { spuId, spuType, spuOwnerSellerId }, relateComment }.
 */
function noteEntry(spec, note, creativityName) {
    const product = spec.component === 'product';
    const search = spec.component === 'search';
    const pinned = product || (search && spec.comment !== null);
    const positions = product ? [E.positionBottom, E.positionPinComment] : search ? (pinned ? [E.positionBottom, E.positionPinComment] : [E.positionBottom]) : undefined;
    // the note's own 置顶评论区 text (a text that says something) wins over --comment; without one the typed text is the note's
    const hasOwn = typeof note.relateComment === 'string' && note.relateComment.trim() !== '';
    const comment = pinned ? (product && hasOwn ? note.relateComment : spec.comment) : null;
    return {
        noteId: note.noteId,
        multiSpuList: [{ spuId: note.spu.spuId, spuType: note.spu.spuType, spuOwnerSellerId: note.spu.spuOwnerSellerId }],
        creativityName,
        conversionType: COMPONENT_TYPE[spec.component],
        conversionComponentTypes: positions,
        comment: comment === null ? undefined : comment,
        userDefineComment: product && pinned ? !hasOwn : undefined,
        barContent: product ? PRODUCT_BAR_CONTENT : search ? spec.searchWord : undefined,
        noteSourceType: note.noteSourceType,
        liveUserId: '',
        noteType: note.noteType,
        photoFillInfo: [],
        titleFillInfo: [],
    };
}

/**
 * The body of POST ad/ad/create for the spec and the resolved notes, in the page's key order. `enterTime` / `submitTime` are the page's pageStartTime / the moment of the click (ms).
 * @param {object} spec    readCreateOptions' result
 * @param {object[]} notes resolved notes (see noteEntry); in a preview the unread fields are texts that say so
 */
export function buildCreateBody(spec, notes, { creativityName, enterTime, submitTime }) {
    const daily = spec.marketingTarget === MARKETING_TARGET.daily;
    const baseConfig = {
        qcpxFlag: spec.qcpxFlag,
        campaignName: spec.name,
        marketingTarget: spec.marketingTarget,
        placement: E.placementAll,
        optimizeTarget: spec.optimizeTarget,
        promotionTarget: E.promotionTargetNote,
        biddingStrategy: E.biddingCostControl,
        limitDayBudget: spec.budget.unlimited ? E.limitUnlimited : E.limitLimited,
        campaignDayBudget: spec.budget.unlimited ? undefined : spec.budget.fen,
        pacingMode: spec.pacingMode,
        timeType: spec.timeType,
        startTime: spec.startTime,
        expireTime: spec.expireTime,
        timePeriodType: E.timePeriodAll,
        timePeriod: { ...TIME_PERIOD_PLACEHOLDER },
        constraintType: spec.constraintType,
        constraintValue: spec.bidFen,
        deliveryMode: E.deliveryHosted,
        windSearchSwitch: daily ? 0 : undefined,              // sM["否"]: 搜索快投 off (A.enableSearchQuick is true for 日常销售 × 通投 × ROI × 控成本)
        targetTemplateId: '',
        promotionTargetMode: E.promotionModeWhite,
        enableProductPriority: 1,
        enableManualSelectNote: 1,
        exploreState: daily ? E.exploreClosedOnce : undefined, // isShowExplore: 日常销售 × 控成本投放 only; the 一键起量 is off
    };
    const body = {
        baseConfig,
        targetConfig: {
            targetType: E.targetSmart, targetAreaCode: '-1', targetCity: 'all', targetGender: 'all', targetAge: 'all', targetExtensionSwitch: 1,
        },
        keywordInfo: daily ? { keywordWithBid: [], keywordGenType: E.keywordSmart } : undefined,    // A.enableSearchQuick ? A.keyword : …
        creativityConfig: {
            creativityList: notes.map((n) => noteEntry(spec, n, creativityName)),
            optimizeTools: { enable: false, optimizeType: [] },
            aigcMaterialList: [],
        },
        pageEnterTime: enterTime,
        pageSubmitTime: submitTime,
    };
    // Drop undefined like JSON.stringify would, so the preview shows exactly what goes out.
    return JSON.parse(JSON.stringify(body));
}

// ── the registry's check (src/write-guard.mjs imports this one function) ─────────────────────────

const CONTINUE_FLAG = /^(ignore|confirm|bypass|force|skip)/i;
/** Every key of every object anywhere in the body, at any depth (iterative, so no nesting can overflow the stack; an object seen twice is read once, so a cycle ends). */
function* keysDeep(root) {
    const stack = [root];
    const seen = new Set();
    while (stack.length > 0) {
        const v = stack.pop();
        if (v === null || typeof v !== 'object' || seen.has(v)) continue;
        seen.add(v);
        if (Array.isArray(v)) {
            for (const x of v) stack.push(x);
        } else {
            for (const [k, x] of Object.entries(v)) { yield k; stack.push(x); }
        }
    }
}
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const dateText = (v) => typeof v === 'string' && isCalendarDate(v);

const BASE_KEYS_COMMON = ['qcpxFlag', 'campaignName', 'marketingTarget', 'placement', 'optimizeTarget', 'promotionTarget', 'biddingStrategy', 'limitDayBudget', 'campaignDayBudget', 'pacingMode',
    'timeType', 'startTime', 'expireTime', 'timePeriodType', 'timePeriod', 'constraintType', 'constraintValue', 'deliveryMode', 'targetTemplateId', 'promotionTargetMode',
    'enableProductPriority', 'enableManualSelectNote'];
const ENTRY_KEYS = ['noteId', 'multiSpuList', 'creativityName', 'conversionType', 'conversionComponentTypes', 'comment', 'userDefineComment', 'barContent', 'noteSourceType', 'liveUserId',
    'noteType', 'photoFillInfo', 'titleFillInfo'];

/**
 * The page's body shape for the profile above → a problem text or null. A key list alone cannot tell a request the platform understands from one it does not; every value the profile fixes
 * is held to, every value the caller chooses is held to the page's own range.
 */
export function standardCreateProblem(b) {
    const stray = [...keysDeep(b)].find((k) => CONTINUE_FLAG.test(k));
    if (stray !== undefined) return `the body carries ${stray}: a continue / bypass flag, which this tool never raises (the page does not set one on a first request)`;
    const c = b.baseConfig;
    if (!isObject(c)) return 'baseConfig must be an object';
    const mt = c.marketingTarget;
    if (!Object.hasOwn(TARGET_SPEC, mt)) return `marketingTarget must be 3 (日常销售) or 4 (笔记加热) (got ${JSON.stringify(mt)})`;
    const daily = mt === MARKETING_TARGET.daily;
    const allowed = [...BASE_KEYS_COMMON, ...(daily ? ['windSearchSwitch', 'exploreState'] : [])];
    const extra = Object.keys(c).filter((k) => !allowed.includes(k));
    if (extra.length) return `baseConfig carries ${extra.join(', ')}, which the page does not send for this selection (a 通投 × 托管 × 白盒 手动笔记 plan with the quick bids off)`;
    for (const k of ['placement', 'deliveryMode', 'promotionTarget', 'biddingStrategy']) {
        const want = { placement: E.placementAll, deliveryMode: E.deliveryHosted, promotionTarget: E.promotionTargetNote, biddingStrategy: E.biddingCostControl }[k];
        if (c[k] !== want) return `${k} must be ${want} (got ${JSON.stringify(c[k])})`;
    }
    const ts = TARGET_SPEC[mt];
    if (!ts.optimizeTargets.includes(c.optimizeTarget)) return `optimizeTarget must be one of ${ts.optimizeTargets.join(', ')} for this marketingTarget (got ${JSON.stringify(c.optimizeTarget)})`;
    const wantType = daily ? c.optimizeTarget : E.constraintInteractionCost;
    if (c.constraintType !== wantType) return `constraintType must be ${wantType} for this target (got ${JSON.stringify(c.constraintType)})`;
    if (typeof c.campaignName !== 'string' || c.campaignName.trim() === '' || c.campaignName !== c.campaignName.trim()) return 'campaignName must be a trimmed, non-empty text (the page: 计划名称不能为空; the input trims)';
    if (c.campaignName.length > LIMITS.nameMax) return `campaignName is ${c.campaignName.length} characters; the page takes at most ${LIMITS.nameMax}`;
    const bidMax = daily ? LIMITS.roiMax * 100 : Math.round(LIMITS.otherBidMax * 100);
    if (!isWhole(c.constraintValue) || c.constraintValue < LIMITS.bidMinYuan * 100 || c.constraintValue > bidMax) {
        return `constraintValue (${daily ? 'the ROI' : 'the bid in 元'} × 100) must be a whole number from ${LIMITS.bidMinYuan * 100} to ${bidMax}, the page's bounds (got ${JSON.stringify(c.constraintValue)})`;
    }
    if (![E.limitUnlimited, E.limitLimited].includes(c.limitDayBudget)) return 'limitDayBudget must be 0 (不限预算) or 1 (指定预算)';
    if (c.limitDayBudget === E.limitUnlimited) {
        if (c.campaignDayBudget !== undefined) return 'an unlimited budget carries no campaignDayBudget (the page sends none)';
    } else {
        if (!isWhole(c.campaignDayBudget)) return 'campaignDayBudget must be a whole number of 分 (the page sends 元 × 100) when limitDayBudget is 1';
        // the page's lowest budget is the larger of 300 元 and the bid (module 10155 d3), which also keeps a 笔记加热 bid from being above the budget (module 11648 RK)
        const floor = Math.max(LIMITS.budgetMinYuan * 100, c.constraintValue);
        if (c.campaignDayBudget < floor || c.campaignDayBudget > LIMITS.budgetMaxYuan * 100) {
            return `campaignDayBudget must be from ${floor} to ${LIMITS.budgetMaxYuan * 100} (分; the page: 预算需要介于300-999999之间, and not below the bid), got ${c.campaignDayBudget}`;
        }
    }
    if (![E.pacingEven, E.pacingFast].includes(c.pacingMode)) return 'pacingMode must be 1 (匀速) or 2 (加速)';
    if (c.limitDayBudget === E.limitUnlimited && c.pacingMode !== E.pacingFast) return 'pacingMode must be 2 (加速) under 不限预算: the page hides 投放速率 there and sets 加速投放 (eM of module 79309)';
    if (![E.timeLongTerm, E.timeCustom].includes(c.timeType)) return 'timeType must be 0 (长期投放) or 1 (自定义)';
    if (!dateText(c.startTime)) return 'startTime must be a calendar day YYYY-MM-DD';
    if (c.timeType === E.timeLongTerm ? c.expireTime !== '' : !(dateText(c.expireTime) && c.expireTime >= c.startTime)) return 'expireTime is empty for 长期投放 and a day on or after startTime for 自定义';
    if (c.timePeriodType !== E.timePeriodAll) return 'timePeriodType must be 0 (全时段): a custom schedule is not built';
    if (!eq(c.timePeriod, TIME_PERIOD_PLACEHOLDER)) return 'timePeriod must be the page\'s untouched placeholder (seven days of 24 "0") with timePeriodType 0';
    if (daily ? ![E.qcpxOn, E.qcpxPending].includes(c.qcpxFlag) : c.qcpxFlag !== E.qcpxNo) return `qcpxFlag must be ${daily ? '1 (已开启) or 2 (待开启)' : '0 (不支持)'} for this target (got ${JSON.stringify(c.qcpxFlag)})`;
    if (daily) {
        if (c.windSearchSwitch !== 0) return 'windSearchSwitch must be 0: the 搜索快投 is off in this profile';
        if (c.exploreState !== E.exploreClosedOnce) return 'exploreState must be 0 (开启过但关闭): the 一键起量 is off, and the page sends that value for 日常销售 × 控成本投放';
    }
    if (c.targetTemplateId !== '') return 'targetTemplateId must be "" (no 定向包 is bound)';
    if (c.promotionTargetMode !== E.promotionModeWhite) return 'promotionTargetMode must be 0 (白盒): the platform picks no notes in this profile';
    if (c.enableProductPriority !== 1 || c.enableManualSelectNote !== 1) return 'enableProductPriority and enableManualSelectNote must be 1 (新版 创编, 手动上传笔记)';

    if (!eq(b.targetConfig, { targetType: E.targetSmart, targetAreaCode: '-1', targetCity: 'all', targetGender: 'all', targetAge: 'all', targetExtensionSwitch: 1 })) {
        return 'targetConfig must be the page\'s untouched default (智能定向, 地域 / 性别 / 年龄 不限, 拓展定向 开)';
    }
    if (daily ? !eq(b.keywordInfo, { keywordWithBid: [], keywordGenType: E.keywordSmart }) : b.keywordInfo !== undefined) {
        return daily ? 'keywordInfo must be {keywordWithBid: [], keywordGenType: 2} for 日常销售 (the page sends the quick-promote store\'s keyword object)' : 'keywordInfo is not sent for 笔记加热';
    }
    const cc = b.creativityConfig;
    if (!isObject(cc)) return 'creativityConfig must be an object';
    if (!eq(Object.keys(cc).sort(), ['aigcMaterialList', 'creativityList', 'optimizeTools'])) return 'creativityConfig carries creativityList, optimizeTools and aigcMaterialList, and nothing else in this profile';
    if (!eq(cc.optimizeTools, { enable: false, optimizeType: [] })) return 'optimizeTools must be {enable: false, optimizeType: []}: the AI 优化 is off in this profile';
    if (!eq(cc.aigcMaterialList, [])) return 'aigcMaterialList must be []';
    const list = cc.creativityList;
    if (!Array.isArray(list) || list.length < 1) return 'creativityList must list at least one note';
    if (list.length > LIMITS.maxNotes) return `creativityList lists ${list.length} notes; this tool sends at most ${LIMITS.maxNotes}`;
    const seen = new Set();
    for (const e of list) {
        if (!isObject(e)) return 'a creativityList entry must be an object';
        const bad = Object.keys(e).filter((k) => !ENTRY_KEYS.includes(k));
        if (bad.length) return `a note entry carries ${bad.join(', ')}, which the page does not send for a manually chosen note in this profile`;
        if (typeof e.noteId !== 'string' || e.noteId === '') return 'noteId must be the note\'s id (a text)';
        if (seen.has(e.noteId)) return `noteId ${e.noteId} is listed twice`;
        seen.add(e.noteId);
        if (!Array.isArray(e.multiSpuList) || e.multiSpuList.length !== 1 || !isObject(e.multiSpuList[0]) || typeof e.multiSpuList[0].spuId !== 'string' || e.multiSpuList[0].spuId === '') {
            return 'multiSpuList must be the one product the note is promoted with: [{spuId, spuType, spuOwnerSellerId}]';
        }
        if (typeof e.creativityName !== 'string' || e.creativityName === '' || e.creativityName.length > LIMITS.creativityNameMax) return `creativityName must be a text of 1 to ${LIMITS.creativityNameMax} characters`;
        const okTypes = daily ? [E.conversionProduct] : [E.conversionNone, E.conversionProduct, E.conversionSearch];
        if (!okTypes.includes(e.conversionType)) return `conversionType must be ${okTypes.join(' or ')} for this marketingTarget (the page: 当前场景下仅支持商品组件 for 日常销售)`;
        const pos = e.conversionComponentTypes;
        if (e.conversionType === E.conversionNone) {
            if (pos !== undefined || e.comment !== undefined || e.userDefineComment !== undefined || e.barContent !== undefined) return '不使用组件 carries no component positions, comment or barContent';
        } else if (e.conversionType === E.conversionProduct) {
            if (!eq(pos, [E.positionBottom, E.positionPinComment])) return '商品组件 carries conversionComponentTypes [0, 1] (互动胶囊区, 置顶评论区)';
            if (typeof e.comment !== 'string' || e.comment.trim() === '' || e.comment.length > LIMITS.ownCommentSanityMax) {
                return `商品组件 needs a 置顶评论区 comment of 1 to ${LIMITS.commentMax} characters typed (a note's own text may be longer, up to ${LIMITS.ownCommentSanityMax})`;
            }
            if (typeof e.userDefineComment !== 'boolean') return '商品组件 with 置顶评论区 carries userDefineComment (true for a text typed, false for the note\'s own)';
            if (e.barContent !== PRODUCT_BAR_CONTENT) return `商品组件's barContent must be "${PRODUCT_BAR_CONTENT}"`;
        } else {
            if (!eq(pos, [E.positionBottom, E.positionPinComment]) && !eq(pos, [E.positionBottom])) return '搜索组件 carries conversionComponentTypes [0, 1] or [0]';
            if (typeof e.barContent !== 'string' || e.barContent.trim() === '' || e.barContent.length > LIMITS.searchWordMax) return `搜索组件 needs a search word (barContent) of 1 to ${LIMITS.searchWordMax} characters`;
            if (pos.includes(E.positionPinComment) ? (typeof e.comment !== 'string' || e.comment.trim() === '' || e.comment.length > LIMITS.commentMax) : e.comment !== undefined) {
                return `搜索组件's comment is a text of 1 to ${LIMITS.commentMax} characters exactly when 置顶评论区 (1) is among the positions`;
            }
            if (e.userDefineComment !== undefined) return 'userDefineComment is only for 商品组件';
        }
        if (!isWhole(e.noteSourceType) || e.noteSourceType <= 0) return 'noteSourceType must be the note\'s source type (a whole number, as the note list answers)';
        if (![0, 1, 2].includes(e.noteType)) return 'noteType must be 0 / 1 / 2 (无笔记 / 图文笔记 / 视频笔记)';
        if (e.liveUserId !== '') return 'liveUserId must be "" (a 商品推广 note carries no live room)';
        if (!eq(e.photoFillInfo, []) || !eq(e.titleFillInfo, [])) return 'photoFillInfo and titleFillInfo are [] in this profile (the 优选素材 read is not made)';
    }
    if (!isWhole(b.pageEnterTime) || !isWhole(b.pageSubmitTime) || b.pageEnterTime < 1e12 || b.pageSubmitTime < 1e12) return 'pageEnterTime and pageSubmitTime are the page\'s timestamps (epoch milliseconds)';
    // the days the page lets a start be: not before the day it was entered (its picker), and a 长期投放 starts today ("从今天起长期投放"; the day it was chosen, so not after the day of the click)
    const enteredOn = todayInShanghai(new Date(b.pageEnterTime));
    if (c.startTime < enteredOn) return `startTime ${c.startTime} is before ${enteredOn}, the day the page was entered: its date picker does not let an earlier day be chosen`;
    if (c.timeType === E.timeLongTerm && c.startTime > todayInShanghai(new Date(b.pageSubmitTime))) return `a 长期投放 starts today (从今天起长期投放), but startTime is ${c.startTime}: a later start is a 自定义 range`;
    return null;
}

// ── the reads before the send: what the page reads, parsed strictly ──────────────────────────────

/** common/whitelist/userid's answer for the names asked (module 10577 `xN`): every name must be answered with a boolean. */
export function readFlags(data, names = FLAG_NAMES) {
    if (!isObject(data)) throw mismatch('common/whitelist/userid answered without a flag object');
    const out = {};
    for (const n of names) {
        if (typeof data[n] !== 'boolean') throw mismatch(`common/whitelist/userid did not answer ${n} with true or false`);
        out[n] = data[n];
    }
    return out;
}

/** What the page's lists leave out for this selection, given the flags: the reasons it would not offer it (empty = offered). */
export function gateProblems(spec, flags, { friendly } = {}) {
    const out = [];
    if (flags[FLAGS.mcnAgent] === true) out.push(`${FLAGS.mcnAgent} is on: the page does not offer 商品推广 to this account`);
    if (spec.marketingTarget === MARKETING_TARGET.daily && flags[FLAGS.saleFsVfBlack] === true) out.push(`${FLAGS.saleFsVfBlack} is on: the page does not offer the 通投 ad position for 商品推广 × 日常销售`);
    if (spec.marketingTarget === MARKETING_TARGET.boost && flags[FLAGS.banFeedSearch] === true) out.push(`${FLAGS.banFeedSearch} is on: the page does not offer the 通投 ad position for 商品推广 × 笔记加热`);
    // 待开启 is reached only through the 智能优惠券 switch (e2 / e3 of module 79309): shown with chengfeng_qcpx, usable by a friendly seller; otherwise the plan keeps the default 已开启
    if (spec.qcpxFlag === E.qcpxPending) {
        if (flags[FLAGS.qcpxSwitch] !== true) out.push(`${FLAGS.qcpxSwitch} is off: the page has no 智能优惠券 switch for this account and sends 已开启 (--qcpx off is not a state it can reach)`);
        else if (friendly !== true) out.push('user/info isFriendlySeller is not true: the page disables the 智能优惠券 switch for this account, so the plan keeps 已开启 (--qcpx off is not a state it can reach)');
    }
    if (spec.pacingMode === E.pacingEven && flags[FLAGS.workflowOptimization] === true) out.push(`${FLAGS.workflowOptimization} is on: the page does not show 投放速率 on a new plan, so 匀速投放 cannot be chosen there (the pacing stays 加速投放)`);
    return out;
}

// ── the account gate: user/info + user/apply/status_v2 + resource/info, as the page's user library combines them (module 23167) ──────

/** The account enumerations of module 76973 the gate reads (Tz roleType, tm shadowType, _ subjectStatus, yV accountAdStatus, Bg certStatus, Ze commercial certification, kT professionalStatus). */
export const ACCOUNT = Object.freeze({
    role: Object.freeze({ kol: 6, mcn: 5, agent: 601, shadow: 602 }),       // (品牌账号 is 4 and 无专业号 0: the gate has no rule of its own for them)
    shadowKolSub: 1, subjectNormal: 1, adFrozen: 2, certPassed: 1, mcnLeaving: 2, professionalExpired: 1, fundReason: 1,
});
/** `oN` of module 76973: the kinds of 账号异常 the page lists. */
export const ABNORMAL_TYPES = Object.freeze({
    0: '专业号过期', 1: 'MCN清退中', 2: '推广资质过期', 3: '品牌封禁', 4: '专业号被打成0级', 5: '审核冻结', 6: '代子冻结', 7: '保证金异常', 8: '广告资质异常', 9: '境外个人账号',
});

/** The page's `qF` (module 69072 @3812595: JSON.parse, {} for a text that does not parse) — read strictly: a text that is not JSON is not "nothing" here. */
function jsonText(value, where) {
    if (typeof value !== 'string') throw mismatch(`${where} is not a text`);
    let v;
    try { v = JSON.parse(value); } catch { throw mismatch(`${where} is not JSON (the page reads such a text as {}; this tool does not)`); }
    if (!isObject(v)) throw mismatch(`${where} is JSON that is not an object`);
    return v;
}
const truthy = (v) => v !== undefined && v !== null && v !== false && v !== 0 && v !== '';

/**
 * The page's account state, ported from the `userAccountAbnormalArr` computed of module 23167 and the 笔记加热 gate of module 79309 (the card, @582334, and the click, @563969).
 * `user` is user/info's data, `apply` user/apply/status_v2's, `resource` resource/info's — all three were answered, so the page's "still loading" term is false.
 * @returns {{ blocked: {type: number, name: string, tips?: string}[], notes: string[], boostBlocked: boolean }}
 *   blocked: what disables 立即投放 ("账号异常，暂不支持发布推广"); notes: what the page lists but lets pass (skipCheck); boostBlocked: 笔记加热 is refused for this account.
 */
export function readAccountState({ user, apply, resource }) {
    if (!isObject(user) || Object.keys(user).length === 0) throw mismatch('user/info answered without a user object');
    if (!isObject(apply)) throw mismatch('user/apply/status_v2 answered without an object');
    if (!isObject(resource)) throw mismatch('resource/info answered without an object');
    for (const k of ['secondHandLuxuryLimit', 'paidIndustryOnlySecondHandLuxury']) {
        if (typeof resource[k] !== 'boolean') throw mismatch(`resource/info did not answer ${k} with true or false`);
    }
    if (!isWhole(user.roleType)) throw mismatch('user/info answered no roleType');
    const status = user.userAccountStatus;
    if (!isObject(status)) throw mismatch('user/info answered no userAccountStatus object');

    // the role: the application state's wins when it has one; a shadow account of a KOL is read as a KOL
    let role = user.roleType;
    if (truthy(apply.roleType)) role = apply.roleType;
    if (role === ACCOUNT.role.shadow && user.shadowType === ACCOUNT.shadowKolSub) role = ACCOUNT.role.kol;

    const level0 = truthy(status.level0) ? jsonText(status.level0, 'userAccountStatus.level0') : undefined;
    const freeze = truthy(status.accountAdFreeze) ? jsonText(status.accountAdFreeze, 'userAccountStatus.accountAdFreeze') : undefined;
    const agent = truthy(status.agentSubAccountState) ? jsonText(status.agentSubAccountState, 'userAccountStatus.agentSubAccountState') : undefined;
    const punish = truthy(status.isBrandPunishAccount) ? jsonText(status.isBrandPunishAccount, 'userAccountStatus.isBrandPunishAccount') : undefined;
    // 保证金异常 is a reason code 1 among the account's abnormal reasons
    let fundAbnormal = false;
    if (truthy(status.accountAbnormalStatus)) {
        const reasons = jsonText(status.accountAbnormalStatus, 'userAccountStatus.accountAbnormalStatus').accountAbnormalReason;
        if (reasons !== undefined && !Array.isArray(reasons)) throw mismatch('userAccountStatus.accountAbnormalStatus.accountAbnormalReason is not a list');
        fundAbnormal = Array.isArray(reasons) && reasons.some((r) => isObject(r) && Number(r.reasonCode) === ACCOUNT.fundReason);
    }

    const items = [];
    const add = (type, extra = {}) => items.push({ type, name: ABNORMAL_TYPES[type], ...extra });
    if (role === ACCOUNT.role.mcn) {
        const cert = truthy(status.mcnCommercialCertificationStatus) ? jsonText(status.mcnCommercialCertificationStatus, 'userAccountStatus.mcnCommercialCertificationStatus') : {};
        if (cert.commercialCertificationStatus === ACCOUNT.mcnLeaving) add(1);
    } else if (role !== ACCOUNT.role.kol && apply.professionalStatus === ACCOUNT.professionalExpired) {
        add(0);
    }
    if (apply.subjectStatus !== undefined && apply.subjectStatus !== ACCOUNT.subjectNormal) add(8);
    if (freeze !== undefined && freeze.accountAdStatus === ACCOUNT.adFrozen) add(5, truthy(freeze.tips) ? { tips: String(freeze.tips) } : {});
    if (role === ACCOUNT.role.shadow && agent !== undefined && truthy(agent.isFreeze)) {
        // the page lists one item per freeze reason and nothing when it has none; a frozen sub-account without a reason is still frozen
        const reasons = Array.isArray(agent.freezeReasonList) ? agent.freezeReasonList : [];
        if (reasons.length === 0) add(6);
        for (const r of reasons) add(6, { tips: String(r) });
    }
    if (role !== ACCOUNT.role.kol && apply.certStatus !== undefined && apply.certStatus !== ACCOUNT.certPassed) items.push({ name: ABNORMAL_TYPES[2], skipCheck: true });
    if (![ACCOUNT.role.mcn, ACCOUNT.role.kol].includes(role) && punish !== undefined && truthy(punish.isPunish)) add(3);
    if (role !== ACCOUNT.role.mcn && level0 !== undefined && truthy(level0.isLevel0)) add(4, truthy(level0.tips) ? { tips: String(level0.tips) } : {});
    if (![ACCOUNT.role.mcn, ACCOUNT.role.kol, ACCOUNT.role.agent].includes(role) && fundAbnormal && !resource.paidIndustryOnlySecondHandLuxury) add(7);
    if (user.roleType === ACCOUNT.role.kol && truthy(user.overseasKol)) add(9);

    return {
        blocked: items.filter((i) => !i.skipCheck).map(({ type, name, tips }) => ({ type, name, ...(tips ? { tips } : {}) })),
        notes: items.filter((i) => i.skipCheck).map((i) => i.name),
        boostBlocked: resource.secondHandLuxuryLimit === true || (fundAbnormal && resource.paidIndustryOnlySecondHandLuxury === true),
    };
}

/** The reasons the page would not let this account create this plan (empty = it would). */
export function accountProblems(spec, account) {
    const out = [];
    if (account.blocked.length > 0) {
        const said = account.blocked.map((b) => `${b.name}${b.tips ? `（${b.tips}）` : ''}`).join('、');
        out.push(`账号异常，暂不支持发布推广: ${said} (the page disables 立即投放 for this account)`);
    }
    if (spec.marketingTarget === MARKETING_TARGET.boost && account.boostBlocked) {
        out.push('当前账号类型/状态不支持投放笔记加热 (the page disables the 笔记加热 card and refuses the click: secondHandLuxuryLimit, or a 保证金异常 with paidIndustryOnlySecondHandLuxury)');
    }
    return out;
}

/** POST campaign/base/list {name, marketingTargetList, page} — the page's duplicate-name check (module 79309 @594412): all six marketing targets, 100 per page. */
export function nameListBody(name, pageIndex = 1) {
    return { name, marketingTargetList: [3, 4, 15, 8, 14, 22], page: { pageIndex, pageSize: 100 } };
}

/**
 * One page of the name search: whether a campaign has exactly this name (the page: `e.campaignName === name`) and how many pages there are (`totalPage ?? 1`).
 * A page with no list is SCHEMA_MISMATCH, not "no campaign".
 */
export function readNamePage(data, name) {
    if (!isObject(data) || !Array.isArray(data.dataList)) throw mismatch('campaign/base/list answered without a dataList');
    const rows = data.dataList;
    for (const r of rows) if (!isObject(r)) throw mismatch('campaign/base/list answered a row that is not an object');
    // seen live 2026-10-14 (an account with no campaign): {totalCount: 0, totalPage: 0, dataList: [], pageNum: 1, pageSize: 100}
    const totalPage = data.totalPage === undefined || data.totalPage === null ? 1 : data.totalPage;
    if (!isWhole(totalPage) || totalPage < 0) throw mismatch('campaign/base/list answered a totalPage that is not a whole number');
    return { taken: rows.some((r) => r.campaignName === name), totalPage, rows: rows.length };
}

const whole = (o, key, where, { optional = false, one } = {}) => {
    const v = o[key];
    if (v === undefined || v === null) {
        if (optional) return null;
        throw mismatch(`${where}: ${key} is not in the answer, and this create is judged on it`);
    }
    if (!isWhole(v)) throw mismatch(`${where}: ${key} is not a whole number`);
    if (one && !one.includes(v)) throw mismatch(`${where}: ${key} ${v} is not one of ${one.join(', ')}`);
    return v;
};

/**
 * POST note/batch_note's answer for the ids asked: { rows: Map(noteId → the fields the page's rules read), missing: [ids the answer does not carry] }.
 * Strict on the fields the profile uses (noteId, noteType, noteSourceType); optional on the ones only a filter reads (status, disable, invalidItem, cooperateState, cooperateComponentType).
 * An option's value wins over the row's, so a row that lacks noteType / noteSourceType is fine when the option gave it.
 */
export function readNoteRows(data, ids, { noteTypes, noteSourceTypes }) {
    if (!isObject(data) || !Array.isArray(data.notes)) throw mismatch('note/batch_note answered without a notes list');
    const byId = new Map();
    for (const r of data.notes) {
        if (!isObject(r) || r.noteId === undefined || r.noteId === null || String(r.noteId) === '') throw mismatch('note/batch_note answered a row with no noteId');
        const id = String(r.noteId);
        if (byId.has(id)) throw mismatch(`note/batch_note answered note ${id} twice`);
        byId.set(id, r);
    }
    const rows = new Map();
    const missing = [];
    ids.forEach((id, i) => {
        const r = byId.get(id);
        if (!r) { missing.push(id); return; }
        const where = `note/batch_note row ${id}`;
        const noteType = noteTypes ? noteTypes[i] : whole(r, 'noteType', where, { one: [0, 1, 2] });
        const noteSourceType = noteSourceTypes ? noteSourceTypes[i] : whole(r, 'noteSourceType', where);
        if (!(noteSourceType > 0)) throw mismatch(`${where}: noteSourceType ${noteSourceType} is not a source type of the note list`);
        const invalid = r.invalidItem;
        if (invalid !== undefined && invalid !== null && typeof invalid !== 'boolean') throw mismatch(`${where}: invalidItem is not a boolean`);
        rows.set(id, {
            noteId: id, noteType, noteSourceType,
            status: whole(r, 'status', where, { optional: true }),
            disable: whole(r, 'disable', where, { optional: true }),
            invalidItem: invalid === true,
            cooperateState: Boolean(r.cooperateState),
            cooperateComponentType: whole(r, 'cooperateComponentType', where, { optional: true }),
        });
    });
    return { rows, missing };
}

/** The page's `Nw` (module 59653 @3363122): a note it drops from a selection → the reason, or null. roleType is not read: an MCN account keeps a 买手笔记 the page would drop for others (conservative). */
export function noteUnusable(row, { marketingTarget, useApiNoteDisable }) {
    const byStatus = NOTE_UNUSABLE_STATUS[row.status];
    if (byStatus !== undefined) return `status ${row.status} (${byStatus})`;
    if (useApiNoteDisable && row.disable === 1) return 'disable 1 (the platform marks the note disabled)';
    const goods = [3, 4, 15].includes(marketingTarget);
    if (goods && row.invalidItem && row.noteSourceType === 7) return '买手笔记 with an invalid product';
    if (goods && row.cooperateState && row.cooperateComponentType === 2) return '蒲公英合作笔记 with a 店铺组件';
    return null;
}

/** POST spu/note_relate_spu's answer → rows {noteId, spuId, spuType, spuOwnerSellerId, hasValidSku}; the page keeps only hasValidSku rows (module 82256 `x`). */
export function readRelateSpu(data) {
    if (!isObject(data) || !Array.isArray(data.relateSpuInfos)) throw mismatch('spu/note_relate_spu answered without a relateSpuInfos list');
    return data.relateSpuInfos.map((r) => {
        if (!isObject(r)) throw mismatch('spu/note_relate_spu answered a row that is not an object');
        if (r.noteId === undefined || r.noteId === null || String(r.noteId) === '') throw mismatch('spu/note_relate_spu answered a row with no noteId');
        if (r.spuId === undefined || r.spuId === null || String(r.spuId) === '') throw mismatch('spu/note_relate_spu answered a row with no spuId');
        // the page keeps the rows whose hasValidSku is truthy (module 82256 `x`); a boolean or a 0 / 1 is read, anything else is a shape nobody has seen
        if (typeof r.hasValidSku !== 'boolean' && r.hasValidSku !== 0 && r.hasValidSku !== 1) throw mismatch('spu/note_relate_spu answered a row without hasValidSku as true / false (the page keeps only the true ones)');
        return { noteId: String(r.noteId), spuId: String(r.spuId), spuType: r.spuType, spuOwnerSellerId: r.spuOwnerSellerId, hasValidSku: r.hasValidSku === true || r.hasValidSku === 1 };
    }).filter((r) => r.hasValidSku);
}

/** POST note_relate_comment's answer → Map(noteId → the text); a note with no entry has none. */
export function readRelateComments(data) {
    if (!isObject(data) || !isObject(data.relateCommentMap)) throw mismatch('note_relate_comment answered without a relateCommentMap object');
    const out = new Map();
    for (const [k, v] of Object.entries(data.relateCommentMap)) {
        if (v === null || v === undefined || v === '') continue;
        if (typeof v !== 'string') throw mismatch(`note_relate_comment answered a comment for note ${k} that is not a text`);
        out.set(k, v);
    }
    return out;
}

/** The reason when note/batch_note does not answer some of the ids asked (an id of another account, a deleted note, a mistyped id). */
export function missingNotesProblem(missing) {
    return `note/batch_note did not answer ${missing.length === 1 ? 'note' : 'notes'} ${missing.join(', ')} (not this account's, deleted, or not an id)`;
}

/**
 * The notes of the spec, resolved from the reads, with every reason the page would not let them through.
 * @returns {{ notes: object[], conflicts: string[] }}
 */
export function resolveNotes(spec, { rows, missing, relate, comments, flags }) {
    const conflicts = [];
    const useApiNoteDisable = flags[FLAGS.noteDisable] === true;
    if (missing.length) conflicts.push(missingNotesProblem(missing));
    const notes = [];
    for (const id of spec.noteIds) {
        const row = rows.get(id);
        if (!row) continue;
        const why = noteUnusable(row, { marketingTarget: spec.marketingTarget, useApiNoteDisable });
        if (why) { conflicts.push(`note ${id} is one the page drops from a selection: ${why}`); continue; }
        const mine = [];
        for (const r of relate) if (r.noteId === id && !mine.some((x) => x.spuId === r.spuId)) mine.push(r);       // one row per note-product pair, as the page's multi mode keeps
        const hit = mine.find((r) => r.spuId === spec.spuId);
        if (!hit) {
            conflicts.push(`note ${id} is not bound to product ${spec.spuId} (it is bound to ${mine.length ? mine.map((r) => r.spuId).join(', ') : 'no product with a valid SKU'}): the page's product-first create lists only the product's own notes`);
            continue;
        }
        let relateComment = null;
        if (spec.component === 'product') {
            // a note's own 置顶评论区 text is kept and cannot be edited (系统已帮您打开互动胶囊及置顶评论区，对齐原有商品笔记文案，暂不支持修改或删除); --comment is for the notes that have none
            const own = comments.get(id);
            relateComment = typeof own === 'string' && own.trim() !== '' ? own : null;
            if (relateComment === null && spec.comment === null) {
                conflicts.push(`note ${id} has no 置顶评论区 text on its product: give --comment (the page would put a text sampled from a backup list there, which this tool does not do)`);
                continue;
            }
        }
        notes.push({ noteId: id, noteType: row.noteType, noteSourceType: row.noteSourceType, spu: hit, relateComment, commentSource: spec.component !== 'product' ? null : relateComment !== null ? 'note' : 'option' });
    }
    return { notes, conflicts };
}

// ── the read-back (GET ad/detail) ────────────────────────────────────────────────────────────────

/** The plan's name is compared by a short digest, so that a mismatch can be reported without printing either text. */
export const nameDigest = (name) => createHash('sha256').update(String(name), 'utf8').digest('hex').slice(0, 12);

const present = (v) => v !== undefined && v !== null;
const noteList = (data) => {
    const list = data?.creativityConfig?.creativityList;
    return Array.isArray(list) ? list.filter((e) => isObject(e) && present(e.noteId)) : undefined;
};
const noteOf = (data, id) => noteList(data)?.find((e) => String(e.noteId) === id);

/** baseConfig keys compared as they are, and the object they are read from. */
const DIRECT_BASE = Object.freeze(['marketingTarget', 'placement', 'optimizeTarget', 'promotionTarget', 'biddingStrategy', 'limitDayBudget', 'pacingMode', 'timePeriodType', 'constraintType',
    'constraintValue', 'deliveryMode', 'qcpxFlag', 'promotionTargetMode', 'enableProductPriority', 'enableManualSelectNote', 'windSearchSwitch', 'exploreState']);
const DIRECT_TARGET = Object.freeze(['targetType', 'targetAreaCode', 'targetCity', 'targetGender', 'targetAge', 'targetExtensionSwitch']);

/**
 * The read-back plan for a create body: `requested` (flat field → wanted value) and `unverifiable` ({field, reason}) — every key of the body is in exactly one of the two, or is
 * named here as a group with its reason. Nothing that was sent can drop out of the comparison and leave a complete-looking success.
 */
export function readBackPlan(body) {
    const requested = {};
    const unverifiable = [];
    const c = body.baseConfig;
    requested['baseConfig.campaignName'] = nameDigest(c.campaignName);
    for (const k of DIRECT_BASE) if (c[k] !== undefined) requested[`baseConfig.${k}`] = c[k];
    if (c.limitDayBudget === E.limitLimited) requested['baseConfig.campaignDayBudget'] = c.campaignDayBudget;
    requested['baseConfig.timeType'] = READBACK.timeType.want(c);
    requested['baseConfig.startTime'] = READBACK.startTime.want(c);
    requested['baseConfig.expireTime'] = READBACK.expireTime.want(c);
    requested['baseConfig.targetTemplateId'] = c.targetTemplateId;
    unverifiable.push({ field: 'baseConfig.timePeriod', reason: 'under 全时段 (timePeriodType 0) the page\'s placeholder is all "0"; whether the platform stores or rewrites it is not known, so it is not compared' });
    for (const k of DIRECT_TARGET) requested[`targetConfig.${k}`] = body.targetConfig[k];
    if (body.keywordInfo !== undefined) {
        unverifiable.push({ field: 'keywordInfo', reason: 'the page reads keywordWithBid back with a "|| []" display default, so an empty list cannot be told from an absent one' });
    }
    const list = body.creativityConfig.creativityList;
    requested['creativityConfig.noteIds'] = list.map((e) => e.noteId).sort();
    requested['creativityConfig.optimizeTools'] = body.creativityConfig.optimizeTools;
    requested['creativityConfig.aigcMaterialListLength'] = 0;
    for (const e of list) {
        const id = e.noteId;
        requested[`creativityConfig.note.${id}.conversionType`] = e.conversionType;
        requested[`creativityConfig.note.${id}.noteSourceType`] = e.noteSourceType;
        requested[`creativityConfig.note.${id}.noteType`] = e.noteType;
        requested[`creativityConfig.note.${id}.spuIds`] = e.multiSpuList.map((s) => s.spuId).sort();
        requested[`creativityConfig.note.${id}.creativityName`] = nameDigest(e.creativityName);
        if (e.conversionComponentTypes !== undefined) requested[`creativityConfig.note.${id}.conversionComponentTypes`] = [...e.conversionComponentTypes].sort((x, y) => x - y);
        if (e.comment !== undefined) requested[`creativityConfig.note.${id}.comment`] = e.comment;
        if (e.barContent !== undefined) requested[`creativityConfig.note.${id}.barContent`] = e.barContent;
        unverifiable.push({ field: `creativityConfig.note.${id}.photoFillInfo / titleFillInfo`, reason: 'sent empty: the page fills them from the 优选素材 service, which this tool does not read; no read-back field is known' });
    }
    unverifiable.push({ field: 'creativityConfig.creativityList[].liveUserId', reason: 'sent as the page\'s empty text; the platform may store it as null' });
    if (list.some((e) => e.userDefineComment !== undefined)) {
        unverifiable.push({ field: 'creativityConfig.creativityList[].userDefineComment', reason: 'no read-back field is known' });
    }
    unverifiable.push({ field: 'pageEnterTime / pageSubmitTime', reason: 'the page\'s funnel timestamps; no read-back field' });
    return { requested, unverifiable };
}

/**
 * GET ad/detail's data → the observed values for the keys `requested` names (a key the detail lacks stays undefined: compareFields counts it unverified, never a match).
 * `data` is {baseConfig, targetConfig, keywordInfo, creativityConfig}; a data without an object baseConfig is SCHEMA_MISMATCH.
 */
export function observedFromDetail(data, requested) {
    if (!isObject(data) || !isObject(data.baseConfig)) throw mismatch('ad/detail answered without a baseConfig object');
    const base = data.baseConfig;
    const target = isObject(data.targetConfig) ? data.targetConfig : {};
    const out = {};
    for (const field of Object.keys(requested)) {
        let v;
        if (field === 'baseConfig.campaignName') v = typeof base.campaignName === 'string' ? nameDigest(base.campaignName) : undefined;
        else if (field === 'baseConfig.timeType') v = READBACK.timeType.seen(base);
        else if (field === 'baseConfig.startTime') v = READBACK.startTime.seen(base);
        else if (field === 'baseConfig.expireTime') v = READBACK.expireTime.seen(base);
        else if (field === 'baseConfig.targetTemplateId') v = present(base.targetTemplateId) ? String(base.targetTemplateId) : undefined;
        else if (field.startsWith('baseConfig.')) v = present(base[field.slice('baseConfig.'.length)]) ? base[field.slice('baseConfig.'.length)] : undefined;
        else if (field.startsWith('targetConfig.')) v = present(target[field.slice('targetConfig.'.length)]) ? target[field.slice('targetConfig.'.length)] : undefined;
        else if (field === 'creativityConfig.noteIds') v = noteList(data)?.map((e) => String(e.noteId)).sort();
        else if (field === 'creativityConfig.optimizeTools') {
            const t = data.creativityConfig?.optimizeTools;
            v = isObject(t) && typeof t.enable === 'boolean' && Array.isArray(t.optimizeType) ? { enable: t.enable, optimizeType: t.optimizeType } : undefined;
        } else if (field === 'creativityConfig.aigcMaterialListLength') {
            const l = data.creativityConfig?.aigcMaterialList;
            v = Array.isArray(l) ? l.length : undefined;
        } else {
            const m = /^creativityConfig\.note\.(.+)\.([A-Za-z]+)$/.exec(field);
            const e = m ? noteOf(data, m[1]) : undefined;
            if (e) {
                const key = m[2];
                if (key === 'spuIds') v = Array.isArray(e.multiSpuList) ? e.multiSpuList.map((s) => String(s?.spuId)).sort() : undefined;
                else if (key === 'creativityName') v = typeof e.creativityName === 'string' ? nameDigest(e.creativityName) : undefined;
                else if (key === 'conversionComponentTypes') v = Array.isArray(e.conversionComponentTypes) ? e.conversionComponentTypes.map(Number).sort((x, y) => x - y) : undefined;
                else v = present(e[key]) ? e[key] : undefined;
            }
        }
        out[field] = v;
    }
    return out;
}

/**
 * What the platform is known to store differently from what a create sent (VALIDATION F46, F48). An explanation shown on the mismatch, never a match.
 */
export function explainReadBack(field, requested, observed) {
    if (field === 'baseConfig.exploreState' && requested === 0 && observed === -1) {
        return 'the page\'s enumeration is -1 从未开启 / 0 开启过但关闭 / 1 开启 (ads-cf module 1143): 0 sent for a plan that was never opened is stored as -1';
    }
    return null;
}

/** The command that puts the plan's switch off (the undo of a create is a pause; a delete cannot be taken back). */
export function pauseHint(id) {
    return `xhs campaign-status --campaign-id ${id} --action pause --kind standard --execute`;
}

export { formatFen, readFriendly };
