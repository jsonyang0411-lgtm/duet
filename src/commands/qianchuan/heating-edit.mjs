// `qianchuan heating-edit` (WRITE: a preview unless --execute): 整体编辑一条品牌竞价 · 直播加热计划（换视频、改出价、改预算或调整定向，其余字段原样带回）。
//
// 证据等级 A（请求体）：对齐 2026-12-03 真实页面录制的编辑保存（440-heating-edit.json）：
//   POST /ad/brand_bid/api/v1/ad/update?aavid&gfversion
//   body: {
//     "orderInfo": {
//       "adUpdateInfo": { audience, deliveryExtra: {}, TrackUrls: { trackUrlSendType: null }, [bid], budget, endTime, scheduleType, weekSchedule },
//       "creativeType": 1,
//       "creativeSetting": { iesCoreUserId, hideInAweme, enableComment },
//       "customCreativeList": [ ... ]
//     },
//     "boundUserID": "<userId>", "orderId": "<orderId>", "adId": "<adId>"
//   }
// 写前读取 GET /ad/brand_bid/api/v1/ad/adDetail?adId=<id>&deliveryScene=2（2026-12-03 实测确认结构）：
//   - 保留所有未要求修改的字段（audience、creativeSetting、scheduleType、weekSchedule、预算、出价、未改视频的创意 id 与 materialID）；
//   - 只替换用户显式指定的视频列表 / 出价 / 预算 / 定向覆写 / 创意设置；
//   - 抓包中未保留 ad/update 的响应体（body: null），写后耐心重读 adDetail 验证所有变更字段已生效且未触碰字段未漂移。
//
// 直推直播间画面计划（--material live 创建的计划；证据等级 B，seenOnTheWire: false，2026-12-14 前端包 chunk 3481 模块 48290）：
//   - adDetail 中 creativeType 仍为 1（CustomCreativeType），customCreative / customCreativeList 含 imageMode: 166（AWEME_LIVE_ROOM）+ roomMaterial；
//   - 前端编辑页禁用切换创意形式，保存时按当前抖音号重建 customCreativeList: [{ imageMode: 166, roomMaterial: { anchor: { ID } } }]（不带创意 id），
//     creativeSetting 仅 { iesCoreUserId, enableComment: true }（省略 hideInAweme）；
//   - 因此本命令允许其视频创意为空，仅改预算 / 出价 / 定向；对直推画面计划传 --videos / --add-videos / --remove-videos / spec.creatives 或
//     --hide-in-aweme / --enable-comment 一律 BLOCKED（不发写请求）。

import { usageError } from '../../errors.mjs';
import { OUTCOME } from '../../outcome.mjs';
import { qianchuanContext } from '../../qianchuan-account.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_OPTIONS } from '../../transports.mjs';
import { WRITE_HELP, WRITE_OPTIONS, finishWrite, identityAdvice, makeWriteTransport, parseIdList } from '../../write-command.mjs';
import { parseWriteResponse, runWritePlan, sendWrite, writeAttempts } from '../../write-plan.mjs';
import { ACCOUNT_OPTIONS, checkAccountOption } from './common.mjs';
import {
    CREATIVE_TYPE_CUSTOM, DELETED_DELIVERY_TYPE, DEFAULT_VIDEO_PAGES, HEATING_BID_RULE_NOTE, HEATING_ID_HINT, HEATING_LIVE_EVIDENCE_BASIS,
    HEATING_PATHS, MAX_CREATIVES, RECOMMENDED_MIN_BUDGET_YUAN, SMART_BID, UNITS_PER_YUAN, creativeItemIds, detailAudienceToUpdate,
    detailCreativeToUpdate, findVideosByItemIds, hasRoomAnchor, isHeatingPlan, isLiveRoomHeatingDetail, liveRoomCreative, parseDigitIdList,
    parseHeatingBid, parseHeatingBudget, parseMaxVideoPages, parseOnOff, pickerRowToCreative, readHeatingDetail, readSpecFile,
    safePlatformMsg, validateAudienceOverride, validateSpecCreative,
} from './heating-common.mjs';
import { unitsToYuan } from './plan-budget.mjs';
import { OUTCOMES_HELP, WRITE_ACCOUNT_HELP, WRITE_TRANSPORT_HELP, buildPlanWrite, planWriteParts } from './plan-common.mjs';
import { patientVerify, watchRefusal } from './read-back.mjs';

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const WATCH_FIELDS = ['orderId', 'smartBidType', 'boundUserId'];
const EXPECT_FIELDS = ['deliveryType'];
const SPEC_KEYS = ['videos', 'creatives', 'bid', 'budget', 'audience', 'hideInAweme', 'enableComment', 'maxVideoPages'];

export const options = {
    id: { type: 'string' },
    spec: { type: 'string' },
    videos: { type: 'string' },
    'add-videos': { type: 'string' },
    'remove-videos': { type: 'string' },
    'max-video-pages': { type: 'string' },
    bid: { type: 'string' },
    budget: { type: 'string' },
    'hide-in-aweme': { type: 'string' },
    'enable-comment': { type: 'string' },
    ...ACCOUNT_OPTIONS,
    ...WRITE_OPTIONS,
    ...TRANSPORT_OPTIONS,
    'no-open': { type: 'boolean' },
    out: { type: 'string' },
};

export const help = `dy qianchuan heating-edit — edit videos, bid, budget or audience of a 品牌竞价 · 直播加热 plan (preserving untouched fields) (WRITE: a preview unless --execute)

  --id <id>                required: the 直播加热 plan id (digits; ONE per run) — the "id" of qianchuan heating-list
  --videos <itemId,…>      replace the video creative list (1 to ${MAX_CREATIVES} itemIds): videos already on the plan keep their existing creative id and materialIDs verbatim;
                           new itemIds are resolved from the plan's 抖音号 via get-available-video
  --add-videos <itemId,…>  keep all existing videos and append these new itemIds (cannot combine with --videos)
  --remove-videos <ids>    remove these itemIds from existing videos (cannot combine with --videos; at least 1 video must remain)
  --max-video-pages <n>    pages (30/page) to scan in get-available-video when resolving new videos (default ${DEFAULT_VIDEO_PAGES}, max 99)
  --bid <yuan>             控成本 only: new bid in yuan per 有效看播 (0.1–10000, <= budget; ${HEATING_BID_RULE_NOTE})
  --budget <yuan>          new daily budget in yuan (plain digits, at most two decimals; >= bid for 控成本)
  --hide-in-aweme on|off   override creativeSetting.hideInAweme (default: preserve current)
  --enable-comment on|off  override creativeSetting.enableComment (default: preserve current)
  --spec <file>            optional JSON file with partial overrides (videos, creatives, bid, budget, audience, hideInAweme, enableComment, maxVideoPages);
                           any other key is a usage error, spec.videos and spec.creatives cannot both be given or be combined with --add-videos / --remove-videos,
                           and spec.audience values are normalised like the plan's own (whole numbers, ids as text) — a value that cannot be is a usage error
                           At least one change option (--videos / --add-videos / --remove-videos / --bid / --budget / --hide-in-aweme / --enable-comment / --spec) is required.
${WRITE_ACCOUNT_HELP}${WRITE_HELP}  --no-open            do not open a background tab when no 千川 tab is open
${WRITE_TRANSPORT_HELP}  --out <file>         write the JSON result to a file (checked before anything is made)

直推直播间画面 plans (creativeType 1 + customCreative imageMode 166): --budget / --bid / --spec audience are supported and the live-room creative block
is rebuilt as the page does ({ imageMode: 166, roomMaterial: { anchor: { ID } } }, creativeSetting { iesCoreUserId, enableComment: true }, no hideInAweme).
Video options (--videos / --add-videos / --remove-videos / spec.videos / spec.creatives) and --hide-in-aweme / --enable-comment are BLOCKED on such plans.
Evidence grade B (seenOnTheWire: false) for the 直推直播间画面 creative block (2026-12-14 frontend bundle chunk 3481 module 48290).

Platform function: 品牌竞价 · 直播加热 编辑计划保存 (POST ${HEATING_PATHS.update}).
Before the write (and in preview) the full current plan detail is read via GET ${HEATING_PATHS.detail}?adId=<id>&deliveryScene=2.
Every field you do not ask to change (audience, schedule, budget, bid, untouched creatives with their id/materialIDs) is preserved verbatim.
BLOCKED (nothing sent): plan is not a 直播加热 plan, deleted, editOperation.editable is false, --bid given for a 放量投放 plan,
a new --bid while bidEditOperation.editable is false, bid > budget, resulting video count outside 1–${MAX_CREATIVES}, requested new video not found,
creativeType is not ${CREATIVE_TYPE_CUSTOM} (or missing), the plan carries a proceduralCreative or is auto-managed (enableAutoManage: this command only rebuilds custom creatives),
the 抖音号 id is invalid or differs between boundUser / creativeSetting.iesCoreUserId / roomMaterial.anchor, a creative carries both a video and a live-room anchor,
or a 直推直播间画面 plan reads enableComment false (the page's save would send true). If nothing actually changes, NO_CHANGE_NEEDED.
After the write GET ${HEATING_PATHS.detail} is read back patiently (2.5 / 4 / 6 s while unchanged; reads only, never retried).

Availability: registered and previewable; execution path implemented and verified OFFLINE against a fake platform; not yet real-executed by this CLI.
Evidence grade A for request body (2026-12-03 wire capture 440-heating-edit.json + live adDetail read); grade B for update response parsing (response body was null in capture).
${OUTCOMES_HELP}`;

/** 解析并校验编辑参数（全部在建 transport 前完成）。 */
export function parseEditArgs(opts) {
    if (opts.id === undefined || opts.id === '') throw usageError('--id is required: the 直播加热 plan id', HEATING_ID_HINT);
    const [adId] = parseIdList(opts.id, { name: 'id', max: 1 });
    const spec = opts.spec !== undefined && opts.spec !== '' ? readSpecFile(opts.spec, '--spec', SPEC_KEYS) : null;

    const given = (v) => v !== undefined && v !== '';
    if (given(opts.videos) && (given(opts['add-videos']) || given(opts['remove-videos']))) {
        throw usageError('cannot combine --videos with --add-videos or --remove-videos');
    }
    const specHas = (key) => spec !== null && spec[key] !== undefined && spec[key] !== null;
    if (specHas('videos') && specHas('creatives')) {
        throw usageError('spec.videos and spec.creatives cannot both be given');
    }
    if ((specHas('videos') || specHas('creatives')) && (given(opts['add-videos']) || given(opts['remove-videos']))) {
        throw usageError('cannot combine spec.videos / spec.creatives with --add-videos or --remove-videos');
    }

    const replaceVideos = given(opts.videos)
        ? parseDigitIdList(opts.videos, { label: '--videos', min: 1, max: MAX_CREATIVES })
        : (spec && !Array.isArray(spec.creatives) && spec.videos !== undefined && spec.videos !== null
            ? parseDigitIdList(spec.videos, { label: 'spec.videos', min: 1, max: MAX_CREATIVES })
            : null);

    const specCreatives = !given(opts.videos) && !given(opts['add-videos']) && !given(opts['remove-videos']) && spec && Array.isArray(spec.creatives)
        ? (() => {
            if (spec.creatives.length === 0 || spec.creatives.length > MAX_CREATIVES) {
                throw usageError(`spec.creatives must contain 1 to ${MAX_CREATIVES} items`);
            }
            return spec.creatives.map((c, i) => validateSpecCreative(c, i));
        })()
        : null;

    const addVideos = given(opts['add-videos'])
        ? parseDigitIdList(opts['add-videos'], { label: '--add-videos', min: 1, max: MAX_CREATIVES })
        : null;
    const removeVideos = given(opts['remove-videos'])
        ? parseDigitIdList(opts['remove-videos'], { label: '--remove-videos', min: 1, max: MAX_CREATIVES })
        : null;

    const rawBid = given(opts.bid) ? opts.bid : (spec?.bid ?? null);
    const rawBudget = given(opts.budget) ? opts.budget : (spec?.budget ?? null);
    const bid = rawBid !== null && rawBid !== undefined && rawBid !== '' ? parseHeatingBid(rawBid, '--bid') : null;
    const budget = rawBudget !== null && rawBudget !== undefined && rawBudget !== '' ? parseHeatingBudget(rawBudget, '--budget') : null;

    const hideInAweme = given(opts['hide-in-aweme'])
        ? parseOnOff(opts['hide-in-aweme'], null, '--hide-in-aweme')
        : (spec && spec.hideInAweme !== undefined ? parseOnOff(spec.hideInAweme, null, 'spec.hideInAweme') : null);
    const enableComment = given(opts['enable-comment'])
        ? parseOnOff(opts['enable-comment'], null, '--enable-comment')
        : (spec && spec.enableComment !== undefined ? parseOnOff(spec.enableComment, null, 'spec.enableComment') : null);

    let audienceOverride = null;
    if (spec && spec.audience !== undefined) {
        audienceOverride = validateAudienceOverride(spec.audience, 'spec.audience');
    }

    const hasAnyChange = Boolean(
        replaceVideos !== null
        || specCreatives !== null
        || addVideos !== null
        || removeVideos !== null
        || bid !== null
        || budget !== null
        || hideInAweme !== null
        || enableComment !== null
        || audienceOverride !== null,
    );
    if (!hasAnyChange) {
        throw usageError('give at least one change: --videos, --add-videos, --remove-videos, --bid, --budget, --hide-in-aweme, --enable-comment or --spec');
    }

    const maxVideoPagesGiven = given(opts['max-video-pages']) || (spec !== null && spec.maxVideoPages !== undefined);
    const maxVideoPages = parseMaxVideoPages(opts['max-video-pages'] ?? spec?.maxVideoPages, '--max-video-pages');
    const videoEditRequested = opts.videos !== undefined
        || opts['add-videos'] !== undefined
        || opts['remove-videos'] !== undefined
        || (spec !== null && (spec.videos !== undefined || spec.creatives !== undefined));
    return {
        adId,
        replaceVideos,
        specCreatives,
        addVideos,
        removeVideos,
        videoEditRequested,
        maxVideoPagesGiven,
        bid,
        budget,
        hideInAweme,
        enableComment,
        audienceOverride,
        maxVideoPages,
    };
}

/** 构造 POST /ad/brand_bid/api/v1/ad/update 请求体（短视频严格对齐 440-heating-edit.json 键序与类型；直推直播间画面 B 级对齐 3481 模块 48290）。 */
export function heatingEditBody({
    detail, audience, budgetUnits, bidUnits, creatives, hideInAweme, enableComment,
}) {
    if (!detail || !detail.id || !detail.orderId) throw new TypeError('heatingEditBody: detail with id and orderId is required');
    if (!detail.boundUserId) throw new TypeError('heatingEditBody: detail.boundUserId is required');
    if (!Number.isSafeInteger(budgetUnits) || budgetUnits <= 0) throw new TypeError('heatingEditBody: budgetUnits must be positive integer');
    if (detail.smartBidType === SMART_BID.custom && (!Number.isSafeInteger(bidUnits) || bidUnits <= 0)) {
        throw new TypeError('heatingEditBody: bidUnits required for 控成本 plan');
    }
    const liveRoom = isLiveRoomHeatingDetail(detail);
    if (!liveRoom && (!Array.isArray(creatives) || creatives.length === 0)) {
        throw new TypeError('heatingEditBody: creatives must be non-empty');
    }

    const adUpdateInfo = {
        audience,
        deliveryExtra: {},
        TrackUrls: { trackUrlSendType: null },
        ...(detail.smartBidType === SMART_BID.custom ? { bid: bidUnits } : {}),
        budget: budgetUnits,
        endTime: detail.scheduleType === 1 ? null : (detail.endTime ? Number(detail.endTime) : null),
        scheduleType: detail.scheduleType,
        weekSchedule: detail.weekSchedule,
    };

    // 三处抖音号（boundUserID、iesCoreUserId、直推画面的 anchor.ID）填同一个值；详情里互相不一致的计划不构造请求体
    const iesCoreUserId = String(detail.boundUserId);
    const detailIes = detail.creativeSetting?.iesCoreUserId;
    if (detailIes !== undefined && detailIes !== null && String(detailIes) !== iesCoreUserId) {
        throw new TypeError('heatingEditBody: creativeSetting.iesCoreUserId differs from boundUserId');
    }
    const creativeFields = liveRoom
        ? {
            creativeType: detail.creativeType,
            creativeSetting: { iesCoreUserId, enableComment: true },
            customCreativeList: [liveRoomCreative(detail.boundUserId)],
        }
        : {
            creativeType: detail.creativeType,
            creativeSetting: {
                iesCoreUserId,
                hideInAweme: Boolean(hideInAweme),
                enableComment: Boolean(enableComment),
            },
            customCreativeList: creatives,
        };

    return {
        orderInfo: {
            adUpdateInfo,
            ...creativeFields,
        },
        boundUserID: String(detail.boundUserId),
        orderId: String(detail.orderId),
        adId: String(detail.id),
    };
}

/** 键排序后的 JSON 文本（对象递归排序、列表保序）：指纹比较不受平台返回键序影响。 */
function stableJson(v) {
    if (Array.isArray(v)) return `[${v.map((x) => stableJson(x)).join(',')}]`;
    if (isObject(v)) return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${stableJson(v[k])}`).join(',')}}`;
    return JSON.stringify(v) ?? 'null';
}

/**
 * 构造用于比对写前/目标/写后一致性的稳定指纹文本（短视频格式保持不变；直推画面不含 hideInAweme）。
 * 直推画面另带 anchor（ok：创意的抖音号与计划一致；none / mismatch）与创意条数；enableComment 写详情里的真实值（缺失为 none），不写死 true。
 * 指纹里不放账号标识。
 */
export function editFingerprint({ budgetUnits, bidUnits, smartBidType, videoIds, hideInAweme, enableComment, audience, liveRoom = false, anchor = 'ok', creativeCount = 1 }) {
    const parts = [
        `budget=${unitsToYuan(String(budgetUnits))}`,
        ...(smartBidType === SMART_BID.custom ? [`bid=${bidUnits ? unitsToYuan(String(bidUnits)) : 'none'}`] : []),
        `videos=[${videoIds.join(',')}]`,
        ...(liveRoom ? ['material=live-room', `anchor=${anchor}`, `creatives=${creativeCount}`] : [`hideInAweme=${Boolean(hideInAweme)}`]),
        liveRoom ? `enableComment=${typeof enableComment === 'boolean' ? enableComment : 'none'}` : `enableComment=${Boolean(enableComment)}`,
    ];
    if (audience !== undefined) {
        parts.push(`audience=${stableJson(audience)}`);
    }
    return parts.join('; ');
}

/** 直推画面创意上的抖音号相对计划抖音号的状态：ok（恰好一个且一致）/ none（没有）/ mismatch。 */
function anchorState(detail) {
    const anchors = detail.userIds?.anchors ?? [];
    if (anchors.length === 0) return 'none';
    return anchors.length === 1 && anchors[0] === detail.boundUserId ? 'ok' : 'mismatch';
}

/** 直推画面 creativeSetting.enableComment 的真实值（不是布尔即 null）。 */
const liveEnableComment = (detail) => (typeof detail.creativeSetting.enableComment === 'boolean' ? detail.creativeSetting.enableComment : null);

function detailSnapshot(detail, includeAudience) {
    const liveRoom = isLiveRoomHeatingDetail(detail);
    return {
        value: editFingerprint({
            budgetUnits: Number(detail.budgetUnits),
            bidUnits: detail.bidUnits ? Number(detail.bidUnits) : null,
            smartBidType: detail.smartBidType,
            videoIds: creativeItemIds(detail.creatives),
            liveRoom,
            ...(liveRoom ? { anchor: anchorState(detail), creativeCount: detail.creatives.length } : {}),
            hideInAweme: liveRoom ? null : (detail.creativeSetting.hideInAweme ?? true),
            enableComment: liveRoom ? liveEnableComment(detail) : (detail.creativeSetting.enableComment ?? true),
            audience: includeAudience ? detailAudienceToUpdate(detail.audience) : undefined,
        }),
        orderId: detail.orderId,
        smartBidType: detail.smartBidType,
        boundUserId: detail.boundUserId,
        deliveryType: detail.status.deliveryType,
    };
}

/** 解析 ad/update 响应（抓包响应体为 null：status_code 0 即受理，由 adDetail 读回做最终判定）。 */
export function parseHeatingUpdateAnswer(data, options, adId) {
    return parseWriteResponse({ list: [{ id: adId }], errorCount: 0, errorDetails: [] }, { ...options, idKind: 'id' });
}

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    checkAccountOption(opts);
    const args = parseEditArgs(opts);
    const t = await makeWriteTransport(site, opts, ctx);
    try {
        identityAdvice(opts, ctx, t);
        const account = await qianchuanContext(t, opts);
        const before = await readHeatingDetail(t, account, args.adId);
        const blocked = [];
        const warnings = [];

        if (!isHeatingPlan(before.info)) {
            blocked.push(`plan ${args.adId} is not a 品牌竞价 · 直播加热 plan (campaignScene ${before.campaignInfo?.campaignScene ?? 'none'}, externalAction ${before.externalAction ?? 'none'}): nothing is sent`);
        }
        if (before.status.deliveryType === DELETED_DELIVERY_TYPE) {
            blocked.push(`plan ${args.adId} reads as deleted (已删除): nothing is sent`);
        }
        if (!before.boundUserId) {
            blocked.push(`plan ${args.adId} detail carries no boundUser / iesCoreUserId: cannot construct update body`);
        }
        // 抖音号三处来源（boundUser、creativeSetting.iesCoreUserId、直推画面 anchor）：给了却不是合法数字 ID、或互相不一致，都不写
        if (before.userIds.invalid.length > 0) {
            blocked.push(`plan ${args.adId} detail carries an invalid 抖音号 id (${before.userIds.invalid.join(', ')} is not a digit id): nothing is sent`);
        }
        const userIdKinds = [
            ...(before.userIds.bound !== null ? [['boundUser', before.userIds.bound]] : []),
            ...(before.userIds.ies !== null ? [['creativeSetting.iesCoreUserId', before.userIds.ies]] : []),
            ...before.userIds.anchors.map((id) => ['roomMaterial.anchor', id]),
        ];
        if (new Set(userIdKinds.map(([, id]) => id)).size > 1) {
            blocked.push(`plan ${args.adId} detail names different 抖音号 ids in ${[...new Set(userIdKinds.map(([k]) => k))].join(' / ')}: refusing to pick one; nothing is sent`);
        }
        // 本命令只会重建自定义创意（creativeType 1）：托管 / 程序化创意 / 其它创意形式的计划照此保存会被改成自定义并丢掉原创意
        if (before.creativeType !== CREATIVE_TYPE_CUSTOM) {
            blocked.push(`plan ${args.adId} reads creativeType ${before.creativeType ?? 'none'}, not ${CREATIVE_TYPE_CUSTOM} (自定义创意): this command only rebuilds custom creatives; nothing is sent`);
        }
        if (before.hasProceduralCreative) {
            blocked.push(`plan ${args.adId} carries a proceduralCreative (程序化创意): this command would drop it; nothing is sent`);
        }
        if (before.autoManage === true) {
            blocked.push(`plan ${args.adId} is auto-managed (enableAutoManage true, 托管): this command only rebuilds custom creatives; nothing is sent`);
        }
        const allCreatives = [
            ...(Array.isArray(before.info.customCreative) ? before.info.customCreative : []),
            ...(Array.isArray(before.info.customCreativeList) ? before.info.customCreativeList : []),
            ...before.creatives,
        ];
        if (allCreatives.some((c) => isObject(c?.videoMaterial) && hasRoomAnchor(c))) {
            blocked.push(`plan ${args.adId} has a creative carrying both a video and a live-room anchor (roomMaterial.anchor): ambiguous creative state; nothing is sent`);
        }
        const editOp = before.operation?.editOperation;
        if (isObject(editOp) && editOp.editable === false) {
            const msg = safePlatformMsg(editOp.msg, [args.adId]);
            blocked.push(`platform disables editing plan ${args.adId} (editOperation.editable false${msg ? `; ${msg}` : ''}): nothing is sent`);
        }
        if (args.bid !== null && before.smartBidType !== SMART_BID.custom) {
            blocked.push(`plan ${args.adId} is a 放量投放 plan (smartBidType ${before.smartBidType}): 放量投放无法设置出价`);
        }
        // 改出价（新出价与当前不同）时看 bidEditOperation，与 heating-bid 同一道门；只改预算 / 视频 / 定向不受影响
        if (args.bid !== null && before.smartBidType === SMART_BID.custom && String(args.bid.units) !== String(before.bidUnits)) {
            const bidOp = before.operation?.bidEditOperation;
            if (!isObject(bidOp)) {
                warnings.push('bidEditOperation was not carried on the detail: platform will decide');
            } else if (bidOp.editable === false) {
                const msg = safePlatformMsg(bidOp.msg, [args.adId]);
                blocked.push(`platform disables bid editing for plan ${args.adId} (bidEditOperation.editable false${msg ? `; ${msg}` : ''}): nothing is sent`);
            }
        }

        // 直推直播间画面（creativeType 1 + imageMode 166）：前端编辑页禁用切换创意形式，视频列表与 hideInAweme / enableComment 不适用
        const liveRoom = isLiveRoomHeatingDetail(before);
        if (liveRoom) {
            if (allCreatives.some((c) => isObject(c?.videoMaterial))) {
                blocked.push(`plan ${args.adId} mixes a live-room creative (imageMode 166) with short-video creatives: ambiguous creative state, refusing to silently drop videos; please check the plan in the UI first`);
            }
            if (args.videoEditRequested || args.replaceVideos !== null || args.specCreatives !== null || args.addVideos !== null || args.removeVideos !== null) {
                blocked.push(`plan ${args.adId} is a 直推直播间画面 plan (imageMode 166, no short videos): --videos / --add-videos / --remove-videos / spec.videos / spec.creatives do not apply and are blocked; nothing is sent`);
            }
            if (args.maxVideoPagesGiven) {
                blocked.push(`plan ${args.adId} is a 直推直播间画面 plan: --max-video-pages / spec.maxVideoPages only applies to video edits and is blocked; nothing is sent`);
            }
            if (args.hideInAweme !== null || args.enableComment !== null) {
                blocked.push(`plan ${args.adId} is a 直推直播间画面 plan: its creativeSetting only carries { iesCoreUserId, enableComment: true } (no hideInAweme, enableComment fixed true), so --hide-in-aweme / --enable-comment are blocked; nothing is sent`);
            }
            // 页面保存直推画面时固定发 enableComment: true：详情读到 false 的计划照此保存会被悄悄翻成 true，不写
            if (liveEnableComment(before) === false) {
                blocked.push(`plan ${args.adId} is a 直推直播间画面 plan whose creativeSetting.enableComment reads false: the save this command sends carries enableComment: true and would flip it; nothing is sent`);
            } else if (liveEnableComment(before) === null) {
                warnings.push('creativeSetting.enableComment was not carried on the detail of this 直推直播间画面 plan: the save sends enableComment: true as the page does');
            }
        }

        const targetBudgetUnits = args.budget !== null ? args.budget.units : Number(before.budgetUnits);
        const targetBidUnits = before.smartBidType === SMART_BID.custom
            ? (args.bid !== null ? args.bid.units : Number(before.bidUnits))
            : null;

        if (before.smartBidType === SMART_BID.custom && targetBidUnits !== null && BigInt(targetBidUnits) > BigInt(targetBudgetUnits)) {
            blocked.push(`bid ${unitsToYuan(String(targetBidUnits))} yuan exceeds daily budget ${unitsToYuan(String(targetBudgetUnits))} yuan (出价不能高于日预算): nothing is sent`);
        }
        if (args.budget !== null && args.budget.units < RECOMMENDED_MIN_BUDGET_YUAN * UNITS_PER_YUAN) {
            warnings.push(`daily budget ${args.budget.text} yuan is below the UI preset minimum of ¥${RECOMMENDED_MIN_BUDGET_YUAN}: platform may refuse it`);
        }
        if (args.bid !== null && String(args.bid.units) !== String(before.bidUnits)) {
            warnings.push(HEATING_BID_RULE_NOTE);
        }

        // 原样保留已有创意并映射为 update 形状（按 awemeItemId 建立索引）；直推直播间画面无短视频，跳过视频创意转换
        const existingMap = new Map();
        const existingConverted = [];
        if (!liveRoom) {
            for (const c of before.creatives) {
                const conv = detailCreativeToUpdate(c);
                if (conv.problem) {
                    if (args.specCreatives === null && args.replaceVideos === null) {
                        blocked.push(`plan ${args.adId}: ${conv.problem}`);
                    }
                } else {
                    existingConverted.push(conv.creative);
                    const iid = conv.creative.videoMaterial.awemeItemId;
                    if (iid && !existingMap.has(iid)) existingMap.set(iid, conv.creative);
                }
            }
        }

        // 计算目标创意列表
        let targetCreatives = existingConverted;
        let videoSearch = null;
        if (blocked.length === 0 && !liveRoom) {
            if (args.specCreatives !== null) {
                targetCreatives = args.specCreatives;
            } else if (args.replaceVideos !== null) {
                const needLookup = args.replaceVideos.filter((iid) => !existingMap.has(iid));
                const fetched = needLookup.length > 0
                    ? await findVideosByItemIds(t, account, before.boundUserId, needLookup, args.maxVideoPages)
                    : null;
                if (fetched) {
                    videoSearch = { pages: fetched.pages, videosRead: fetched.read, listEnded: fetched.exhausted, missing: fetched.missing };
                    if (fetched.missing.length > 0) {
                        blocked.push(`new video item(s) not found in get-available-video: ${fetched.missing.join(', ')}`);
                    }
                }
                if (blocked.length === 0) {
                    targetCreatives = [];
                    for (const iid of args.replaceVideos) {
                        if (existingMap.has(iid)) {
                            targetCreatives.push(existingMap.get(iid));
                        } else {
                            const row = fetched.foundMap.get(iid);
                            const built = pickerRowToCreative(row, { forUpdate: true });
                            if (built.problem) blocked.push(built.problem);
                            else targetCreatives.push(built.creative);
                        }
                    }
                }
            } else if (args.addVideos !== null || args.removeVideos !== null) {
                let nextList = [...existingConverted];
                if (args.removeVideos !== null) {
                    const removeSet = new Set(args.removeVideos);
                    const notOnPlan = args.removeVideos.filter((iid) => !existingMap.has(iid));
                    if (notOnPlan.length > 0) {
                        blocked.push(`cannot remove video item(s) not currently on plan ${args.adId}: ${notOnPlan.join(', ')}`);
                    } else {
                        nextList = nextList.filter((c) => !removeSet.has(c.videoMaterial.awemeItemId));
                    }
                }
                if (blocked.length === 0 && args.addVideos !== null) {
                    const currentIds = new Set(nextList.map((c) => c.videoMaterial.awemeItemId));
                    const toAdd = args.addVideos.filter((iid) => !currentIds.has(iid));
                    if (toAdd.length > 0) {
                        const fetched = await findVideosByItemIds(t, account, before.boundUserId, toAdd, args.maxVideoPages);
                        videoSearch = { pages: fetched.pages, videosRead: fetched.read, listEnded: fetched.exhausted, missing: fetched.missing };
                        if (fetched.missing.length > 0) {
                            blocked.push(`new video item(s) not found in get-available-video: ${fetched.missing.join(', ')}`);
                        } else {
                            for (const iid of toAdd) {
                                const built = pickerRowToCreative(fetched.foundMap.get(iid), { forUpdate: true });
                                if (built.problem) blocked.push(built.problem);
                                else nextList.push(built.creative);
                            }
                        }
                    }
                }
                if (blocked.length === 0) {
                    if (nextList.length === 0) blocked.push('cannot remove all videos: at least 1 video creative must remain');
                    else if (nextList.length > MAX_CREATIVES) blocked.push(`resulting video count (${nextList.length}) exceeds maximum ${MAX_CREATIVES}`);
                    else targetCreatives = nextList;
                }
            }
        }

        if (blocked.length === 0 && !liveRoom && targetCreatives.length === 0) {
            blocked.push(`plan ${args.adId} has no usable creatives to submit`);
        }

        const targetAudience = detailAudienceToUpdate(before.audience, args.audienceOverride);
        const targetHideInAweme = liveRoom ? null : (args.hideInAweme !== null ? args.hideInAweme : (before.creativeSetting.hideInAweme ?? true));
        // 直推画面：请求体固定 enableComment: true；指纹里期望读回与写前一致（详情不带该字段时不凭空期望读到 true）
        const targetEnableComment = liveRoom ? liveEnableComment(before) : (args.enableComment !== null ? args.enableComment : (before.creativeSetting.enableComment ?? true));
        const compareAudience = args.audienceOverride !== null;

        const snapBefore = detailSnapshot(before, compareAudience);
        const desiredValue = editFingerprint({
            budgetUnits: targetBudgetUnits,
            bidUnits: targetBidUnits,
            smartBidType: before.smartBidType,
            videoIds: creativeItemIds(targetCreatives),
            liveRoom,
            ...(liveRoom ? { anchor: 'ok', creativeCount: 1 } : {}),
            hideInAweme: targetHideInAweme,
            enableComment: targetEnableComment,
            audience: compareAudience ? targetAudience : undefined,
        });
        const noChange = blocked.length === 0 && snapBefore.value === desiredValue;

        for (const w of warnings) ctx.note?.(`note: ${w}`);

        const body = blocked.length === 0 && !noChange
            ? heatingEditBody({
                detail: before,
                audience: targetAudience,
                budgetUnits: targetBudgetUnits,
                bidUnits: targetBidUnits,
                creatives: targetCreatives,
                hideInAweme: targetHideInAweme,
                enableComment: targetEnableComment,
            })
            : null;

        const plans = [{
            id: args.adId,
            current: snapBefore.value,
            desired: desiredValue,
            noChange,
            ...(blocked.length ? { blocked } : {
                previewDetail: noChange
                    ? `plan ${args.adId} already matches requested values`
                    : `will edit 直播加热 plan ${args.adId}: ${snapBefore.value} → ${desiredValue} (untouched fields preserved verbatim from adDetail)`,
            }),
            watched: snapBefore,
        }];

        let parts = null;
        const describe = () => {
            parts = planWriteParts(account, HEATING_PATHS.update, body);
            return parts;
        };
        let afterDetail = null;
        let reads = 1;
        const readBackOnce = async (asked) => {
            afterDetail = await readHeatingDetail(t, account, args.adId);
            return new Map(asked.map((p) => [p.id, detailSnapshot(afterDetail, compareAudience)]));
        };
        const { flag: refusal, send } = watchRefusal(async () => sendWrite(t, site, buildPlanWrite(describe())));

        const outcome = await runWritePlan({
            execute: opts.execute,
            plans,
            idKind: 'adId',
            endpointName: 'brand_bid/ad/update',
            attempts: () => writeAttempts(t),
            describeRequest: describe,
            send,
            parse: (data, o) => parseHeatingUpdateAnswer(data, o, args.adId),
            verify: patientVerify(readBackOnce, (p, observed) => observed !== undefined && observed.value === p.current, {
                pause: ctx.sleep,
                refused: () => refusal.refused,
                onReads: (n) => { reads = n; },
            }),
            readValue: (o) => o.value,
            watchFields: WATCH_FIELDS,
            expectFields: EXPECT_FIELDS,
            restorable: false,
            maxTargets: 1,
        });

        const wrote = outcome.platformWrites > 0;
        // 读回里原样保留的创意换了 id（直推画面重建不带 id；短视频保留的创意带原 id）：只提示，不改判词
        if (wrote && afterDetail !== null) {
            const afterIds = new Set(afterDetail.creatives.map((c) => c.id).filter(Boolean));
            const keptIds = liveRoom
                ? before.creatives.map((c) => c.id).filter(Boolean)
                : targetCreatives.map((c) => c.id).filter(Boolean);
            const gone = keptIds.filter((id) => !afterIds.has(String(id)));
            if (gone.length > 0) {
                const w = `read-back: ${gone.length} creative id(s) that were on the plan before the edit are no longer listed (${gone.join(', ')}): the platform rebuilt the creative(s); check the plan's creatives`;
                warnings.push(w);
                ctx.note?.(`note: ${w}`);
            }
        }
        const unsettled = outcome.items.some((it) => it.outcome !== OUTCOME.VERIFIED_SUCCESS && it.outcome !== OUTCOME.FAILED && it.outcome !== OUTCOME.NO_CHANGE_NEEDED);
        const summaryOf = (d) => {
            const live = isLiveRoomHeatingDetail(d);
            return {
                id: d.id,
                orderId: d.orderId,
                name: d.name,
                smartBidType: d.smartBidType,
                material: live ? 'live' : 'video',
                budgetYuan: d.budgetYuan,
                bidYuan: d.bidYuan,
                videoItemIds: creativeItemIds(d.creatives),
                videoCount: live ? 0 : d.creatives.length,
                hideInAweme: live ? null : (d.creativeSetting.hideInAweme ?? null),
                enableComment: d.creativeSetting.enableComment ?? null,
                status: d.status,
            };
        };

        return finishWrite({
            site,
            command: 'heating-edit',
            execute: opts.execute,
            run: outcome,
            ctx,
            extra: {
                planBefore: summaryOf(before),
                requested: {
                    material: liveRoom ? 'live' : 'video',
                    budgetYuan: unitsToYuan(String(targetBudgetUnits)),
                    ...(targetBidUnits !== null ? { bidYuan: unitsToYuan(String(targetBidUnits)) } : {}),
                    videoItemIds: creativeItemIds(targetCreatives),
                    hideInAweme: targetHideInAweme,
                    enableComment: liveRoom ? true : targetEnableComment,
                    audienceOverridden: compareAudience,
                },
                ...(videoSearch ? { videoSearch } : {}),
                ...(warnings.length ? { warnings } : {}),
                ...(afterDetail === null ? {} : { readBack: { plan: summaryOf(afterDetail), ...(reads > 1 ? { reads } : {}) } }),
                evidence: parts === null ? null : (liveRoom
                    ? {
                        grade: 'B',
                        seenOnTheWire: false,
                        basis: `${HEATING_LIVE_EVIDENCE_BASIS}; adUpdateInfo and read-back align with live GET ${HEATING_PATHS.detail} / 440-heating-edit.json`,
                    }
                    : {
                        grade: 'A',
                        seenOnTheWire: true,
                        basis: `request body matches 2026-12-03 wire capture (440-heating-edit.json) built from live GET ${HEATING_PATHS.detail}; update response body was null in capture, so read-back relies on adDetail`,
                    }),
                ...(wrote && unsettled
                    ? { next: `read the plan detail or qianchuan heating-list --id ${args.adId} before acting again: the edit may or may not have applied. Nothing was retried` } : {}),
            },
        });
    } finally {
        t.close();
    }
}
