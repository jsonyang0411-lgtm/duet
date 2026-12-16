// `qianchuan heating-create` (WRITE: a preview unless --execute): 创建一条品牌竞价 · 直播加热计划（控成本 / 放量）。
//
// 证据等级 A（请求体）：请求结构完全对齐 2026-12-03 真实页面录制的两次发布：
//   - 60-heating-custom-publish.json（控成本投放：smartBidType 0，带 bid = 元×100000）
//   - 62-heating-nobid-publish.json（放量投放：smartBidType 7，带 startTime: null, endTime: null, brandHeatingLevel: 0，无 bid）
//   POST /ad/brand_bid/api/v1/ad/create?aavid&gfversion
// 注：抓包中未保留 ad/create 的响应体（body: null），因此创建成功与否最终以后续 list_ads_required 读回为准：
// 写前读基线计划列表，写后耐心读回 list_ads_required（若有返回 adId 则优先按 ID 精确核对，否则按「不在基线中的新 ID + 计划名」定位），
// 逐项核对 smartBidType、budget 与（控成本时）bid 一致才判 VERIFIED_SUCCESS。
// 本命令绝不硬编码任何真实业务 ID：抖音号、广告组、视频、达人定向与排除人群包均由参数或 --spec JSON 文件传入（或从账户实时读取唯一广告组）。
// --material live（直推直播间画面，无短视频）：证据等级 B（seenOnTheWire: false），来自 2026-12-14 前端包 app-creation-brand-bidding
//   chunk 3481 模块 48290 creative_creative.front2back：creativeType 仍为 1（CustomCreativeType），
//   customCreativeList 为 [{ imageMode: 166（AWEME_LIVE_ROOM）, roomMaterial: { anchor: { ID: <awemeId> } } }]，
//   creativeSetting 仅 { iesCoreUserId, enableComment: true }（不带 hideInAweme），不带 proceduralCreative。

import crypto from 'node:crypto';
import { usageError } from '../../errors.mjs';
import { OUTCOME } from '../../outcome.mjs';
import { qianchuanContext } from '../../qianchuan-account.mjs';
import { beijingDate } from '../../read.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_OPTIONS } from '../../transports.mjs';
import { WRITE_HELP, WRITE_OPTIONS, finishWrite, identityAdvice, makeWriteTransport } from '../../write-command.mjs';
import { parseWriteResponse, runWritePlan, sendWrite, stopOf, writeAttempts } from '../../write-plan.mjs';
import { ACCOUNT_OPTIONS, checkAccountOption } from './common.mjs';
import {
    AGE_BANDS, AUDIENCE_TYPES, CAMPAIGN_SCENE_HEATING, CAMPAIGN_TYPE_FEED, CREATIVE_TYPE_CUSTOM, DEFAULT_VIDEO_PAGES, ECOM_GUEST_TYPES,
    EMPTY_WEEK_SCHEDULE, EXTERNAL_ACTION_HEATING, FAN_BEHAVIORS, FAN_DAYS, GENDERS, HEATING_COPY_NOTE, HEATING_LIVE_EVIDENCE_BASIS,
    HEATING_MATERIALS, HEATING_MODES, HEATING_PATHS, MAR_GOAL_LIVE, MAX_CREATIVES, NETWORKS, RECOMMENDED_MIN_BUDGET_YUAN, SMART_BID,
    STATUS_FILTERS, UNITS_PER_YUAN, buildCreateAudience, creativeItemIds, findVideosByItemIds, hasCustomTargeting, isLiveRoomHeatingDetail,
    liveRoomCreative, parseDigitIdList, parseEnumList, parseHeatingBid, parseHeatingBudget, parseMaxVideoPages, parseOnOff, pickerRowToCreative,
    readAllHeatingRows, readHeatingAdGroups, readHeatingDetail, readHeatingPlanRow, readOrderNameExists, readSpecFile, unitsDigits, validatePlanName,
    validateSpecCreative,
} from './heating-common.mjs';
import { OUTCOMES_HELP, WRITE_ACCOUNT_HELP, WRITE_TRANSPORT_HELP, buildPlanWrite, planWriteParts } from './plan-common.mjs';
import { readPatiently } from './read-back.mjs';

const PLAN_KEY = 'new-heating-plan';
const SPEC_KEYS = [
    'mode', 'name', 'awemeId', 'aweme', 'campaignId', 'campaign', 'budget', 'bid', 'material', 'videos', 'creatives', 'maxVideoPages',
    'hideInAweme', 'enableComment', 'audience', 'scheduleType', 'weekSchedule',
];

export const options = {
    spec: { type: 'string' },
    mode: { type: 'string' },
    name: { type: 'string' },
    aweme: { type: 'string' },
    campaign: { type: 'string' },
    budget: { type: 'string' },
    bid: { type: 'string' },
    material: { type: 'string' },
    videos: { type: 'string' },
    'max-video-pages': { type: 'string' },
    'audience-type': { type: 'string' },
    gender: { type: 'string' },
    age: { type: 'string' },
    networks: { type: 'string' },
    'fan-accounts': { type: 'string' },
    'fan-categories': { type: 'string' },
    'fan-behaviors': { type: 'string' },
    'fan-days': { type: 'string' },
    'ecom-guest': { type: 'string' },
    'exclude-tags': { type: 'string' },
    'include-tags': { type: 'string' },
    'exclude-limited-region': { type: 'boolean' },
    'hide-in-aweme': { type: 'string' },
    'enable-comment': { type: 'string' },
    ...ACCOUNT_OPTIONS,
    ...WRITE_OPTIONS,
    ...TRANSPORT_OPTIONS,
    'no-open': { type: 'boolean' },
    out: { type: 'string' },
};

export const help = `dy qianchuan heating-create — create a 品牌竞价 · 直播加热 plan (控成本 / 放量) (WRITE: a preview unless --execute)

  --spec <file>            optional JSON spec file supplying mode, name, awemeId, campaignId, budget, bid, videos or creatives, audience, etc.
                           CLI flags override fields from --spec; a key this command does not read is a usage error; no real business IDs are hardcoded anywhere in this command
  --mode <m>               required (no default): custom (控成本投放, smartBidType 0) | nobid (放量投放, smartBidType 7)
  --name <text>            required: plan name (orderName, <= 50 Chinese chars, checked against isOrderNameExist)
  --aweme <userId>         required: bound 抖音号 userId (digits; sent as iesCoreUserId & boundUserID)
  --campaign <id>          optional: 直播加热 ad group id (campaignID, campaignScene 8); auto-resolved when the account has exactly 1 group
  --budget <yuan>          required: daily budget in yuan (plain digits, at most two decimals; UI preset starts at ¥${RECOMMENDED_MIN_BUDGET_YUAN})
  --bid <yuan>             required for --mode custom, forbidden for --mode nobid: bid in yuan per 有效看播 (0.1–10000, <= budget)
  --material <m>           live (直推直播间画面, no short video; spec.material) | video (短视频, default when --videos / spec.creatives is given)
  --videos <itemId,…>      required for --material video (unless spec.creatives): 1 to ${MAX_CREATIVES} 抖音 video itemIds (resolved via get-available-video);
                           forbidden with --material live (together with spec.videos / spec.creatives)
  --max-video-pages <n>    pages (30/page) to scan in get-available-video when resolving --videos (default ${DEFAULT_VIDEO_PAGES}, max 99; video only)
 Audience (定向人群, optional; defaults to 智能推荐 when no custom targeting is given, 自定义 when any targeting option is set):
  --audience-type <t>      smart (1, 智能推荐) | custom (2, 自定义); smart together with any custom targeting option below is a usage error
  --gender <g>             all (0) | male (1) | female (2)
  --age <bands>            comma-separated: ${Object.keys(AGE_BANDS).join(', ')}
  --networks <n,…>         comma-separated: ${Object.keys(NETWORKS).join(', ')}
  --fan-accounts <ids>     comma-separated 抖音达人 account IDs (digits)
  --fan-categories <ids>   comma-separated 抖音达人 category IDs (digits)
  --fan-behaviors <b,…>    required with fan-accounts/categories: names (${Object.keys(FAN_BEHAVIORS).join(', ')}) or codes 1–12
  --fan-days <d>           with fan targeting: 15 | 30 | 60 (default 15)
  --ecom-guest <g>         all (0) | new (1, 店铺未购)
  --exclude-tags <ids>     comma-separated custom crowd tag IDs to exclude (retargetingTagsExclude)
  --include-tags <ids>     comma-separated custom crowd tag IDs to target (retargetingTags)
  --exclude-limited-region exclude delivery-restricted regions (qcLimitedRegion: 2)
  --hide-in-aweme on|off   hide creative in 抖音主页 (default on; --material video only, omitted by the 直推直播间 form)
  --enable-comment on|off  allow comments on creative (default on; --material video only, fixed true for 直推直播间)
${WRITE_ACCOUNT_HELP}${WRITE_HELP}  --no-open            do not open a background tab when no 千川 tab is open
${WRITE_TRANSPORT_HELP}  --out <file>         write the JSON result to a file (checked before anything is made)

Platform function: 品牌竞价 · 直播加热 (/brand_bid/creation/feed-live-heating) — creates a custom-video (creativeType 1) or 直推直播间画面 plan.
SPENDS MONEY: daily budget continues spending each day the room is live until paused (qianchuan heating-switch --id <id> --to off).
One request per run: POST ${HEATING_PATHS.create} (video body from 2026-12-03 wire captures 60-heating-custom-publish.json & 62-heating-nobid-publish.json;
直推直播间画面 creative block from 2026-12-14 frontend bundle app-creation-brand-bidding chunk 3481 module 48290: creativeType 1 + customCreativeList [{ imageMode: 166, roomMaterial }]).
Note: the create response body was not captured on the wire; verification relies on reading back POST ${HEATING_PATHS.list} after the write
(by the returned adId when the answer carries one — one ad_iDs read; else compared against a pre-write baseline list), then ONE read of
GET ${HEATING_PATHS.detail} of the new plan: --material live must read as a 直推直播间画面 plan of that 抖音号 without video creatives, --material video
must carry exactly the requested video itemIds. A plan that is listed but whose creatives read otherwise is not VERIFIED_SUCCESS. ${HEATING_COPY_NOTE}

Availability: registered and previewable; execution path implemented and verified OFFLINE against a fake platform; not yet real-executed by this CLI.
Evidence grade A for video request body (wire captures 60 & 62); grade B (seenOnTheWire: false) for --material live creative body (frontend bundle) and for create response parsing (response body was null in captures).
${OUTCOMES_HELP}`;

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** 解析并校验创建命令的 CLI 参数与 --spec 文件（全部在建 transport 前完成）。 */
export function parseCreateArgs(opts) {
    const spec = opts.spec !== undefined && opts.spec !== '' ? readSpecFile(opts.spec, '--spec', SPEC_KEYS) : {};
    const pick = (flagVal, specVal) => (flagVal !== undefined && flagVal !== '' ? flagVal : specVal);

    const mode = pick(opts.mode, spec.mode);
    if (mode !== 'custom' && mode !== 'nobid') {
        throw usageError('--mode is required: custom (控成本投放) or nobid (放量投放)');
    }
    const name = validatePlanName(pick(opts.name, spec.name), '--name');
    const rawAweme = pick(opts.aweme, spec.awemeId ?? spec.aweme);
    if (rawAweme === undefined || rawAweme === '') throw usageError('--aweme is required: bound 抖音号 userId (digits)');
    const [awemeId] = parseDigitIdList(String(rawAweme), { label: '--aweme', min: 1, max: 1 });

    const rawCampaign = pick(opts.campaign, spec.campaignId ?? spec.campaign);
    const campaignId = rawCampaign !== undefined && rawCampaign !== ''
        ? parseDigitIdList(String(rawCampaign), { label: '--campaign', min: 1, max: 1 })[0]
        : null;

    const budget = parseHeatingBudget(pick(opts.budget, spec.budget), '--budget');
    const rawBid = pick(opts.bid, spec.bid);
    let bid = null;
    if (mode === 'custom') {
        bid = parseHeatingBid(rawBid, '--bid');
        if (BigInt(bid.units) > BigInt(budget.units)) {
            throw usageError(`--bid (${bid.text} yuan) cannot exceed --budget (${budget.text} yuan)`);
        }
    } else if (rawBid !== undefined && rawBid !== null && rawBid !== '') {
        throw usageError('--bid is only for --mode custom (放量投放无法设置出价)');
    }

    // 素材模式：未显式传 --material / spec.material 时，传了视频则默认 video（100% 向后兼容）；既未传 live 也无视频则报错。
    const hasVideosFlag = opts.videos !== undefined && opts.videos !== '';
    const hasSpecCreatives = Array.isArray(spec.creatives) && spec.creatives.length > 0;
    const hasSpecVideos = spec.videos !== undefined && spec.videos !== null
        && (Array.isArray(spec.videos) ? spec.videos.length > 0 : String(spec.videos).trim() !== '');
    const rawMaterial = pick(opts.material, spec.material);
    let material = null;
    if (rawMaterial !== undefined && rawMaterial !== null && rawMaterial !== '') {
        if (typeof rawMaterial !== 'string' || !Object.hasOwn(HEATING_MATERIALS, rawMaterial)) {
            throw usageError('--material must be live (直推直播间画面) or video (短视频)');
        }
        material = rawMaterial;
    } else if (hasVideosFlag || hasSpecCreatives || hasSpecVideos) {
        material = 'video';
    }
    if (material === null) {
        throw usageError(`--videos <itemId,…> or spec.creatives is required (1 to ${MAX_CREATIVES} videos), or pass --material live for 直推直播间画面`);
    }

    const givenOpt = (v) => v !== undefined && v !== '';
    if (material === 'live') {
        if (opts.videos !== undefined || spec.videos !== undefined || spec.creatives !== undefined) {
            throw usageError('--material live (直推直播间画面) cannot be combined with --videos, spec.videos or spec.creatives');
        }
        if (givenOpt(opts['hide-in-aweme']) || spec.hideInAweme !== undefined) {
            throw usageError('--hide-in-aweme only applies to --material video: 直推直播间画面的 creativeSetting 不携带 hideInAweme');
        }
        if (givenOpt(opts['enable-comment']) || spec.enableComment !== undefined) {
            throw usageError('--enable-comment only applies to --material video: 直推直播间画面的 creativeSetting 固定 enableComment: true');
        }
        if (givenOpt(opts['max-video-pages']) || spec.maxVideoPages !== undefined) {
            throw usageError('--max-video-pages only applies to --material video (直推直播间画面不扫描视频)');
        }
    }

    // 视频 / 创意：支持 --videos（itemId 列表）或 spec.creatives（完整创意对象列表）
    let videoItemIds = null;
    let specCreatives = null;
    if (material === 'video') {
        if (hasVideosFlag) {
            videoItemIds = parseDigitIdList(opts.videos, { label: '--videos', min: 1, max: MAX_CREATIVES });
        } else if (hasSpecCreatives) {
            if (spec.creatives.length > MAX_CREATIVES) throw usageError(`spec.creatives accepts at most ${MAX_CREATIVES} items`);
            specCreatives = spec.creatives.map((c, i) => validateSpecCreative(c, i));
        } else if (hasSpecVideos) {
            videoItemIds = parseDigitIdList(spec.videos, { label: 'spec.videos', min: 1, max: MAX_CREATIVES });
        } else {
            throw usageError(`--videos <itemId,…> or spec.creatives is required (1 to ${MAX_CREATIVES} videos)`);
        }
    }

    const maxVideoPages = material === 'video' ? parseMaxVideoPages(opts['max-video-pages'] ?? spec.maxVideoPages, '--max-video-pages') : DEFAULT_VIDEO_PAGES;
    const hideInAweme = material === 'video' ? parseOnOff(opts['hide-in-aweme'] ?? spec.hideInAweme, true, '--hide-in-aweme') : null;
    const enableComment = material === 'video' ? parseOnOff(opts['enable-comment'] ?? spec.enableComment, true, '--enable-comment') : true;

    // 定向：合并 spec.audience 与 CLI 选项
    const specAud = isObject(spec.audience) ? { ...spec.audience } : {};
    const audInput = { ...specAud };

    if (opts['audience-type'] !== undefined && opts['audience-type'] !== '') {
        if (!Object.hasOwn(AUDIENCE_TYPES, opts['audience-type'])) throw usageError('--audience-type must be smart or custom');
        audInput.audienceType = AUDIENCE_TYPES[opts['audience-type']];
    }
    if (opts.gender !== undefined && opts.gender !== '') {
        if (!Object.hasOwn(GENDERS, opts.gender)) throw usageError('--gender must be all, male or female');
        audInput.gender = GENDERS[opts.gender];
    }
    if (opts.age !== undefined && opts.age !== '') {
        audInput.age = parseEnumList(opts.age, AGE_BANDS, '--age');
    }
    if (opts.networks !== undefined && opts.networks !== '') {
        audInput.ac = parseEnumList(opts.networks, NETWORKS, '--networks');
    }
    if (opts['fan-accounts'] !== undefined && opts['fan-accounts'] !== '') {
        audInput.awemeFanAccounts = parseDigitIdList(opts['fan-accounts'], { label: '--fan-accounts', min: 1, max: 200 });
    }
    if (opts['fan-categories'] !== undefined && opts['fan-categories'] !== '') {
        audInput.awemeFanCategories = parseDigitIdList(opts['fan-categories'], { label: '--fan-categories', min: 1, max: 200 });
    }
    if (opts['fan-behaviors'] !== undefined && opts['fan-behaviors'] !== '') {
        audInput.awemeFanBehaviors = parseEnumList(opts['fan-behaviors'], FAN_BEHAVIORS, '--fan-behaviors');
    }
    if (opts['fan-days'] !== undefined && opts['fan-days'] !== '') {
        if (!Object.hasOwn(FAN_DAYS, opts['fan-days'])) throw usageError('--fan-days must be 15, 30 or 60');
        audInput.awemeFanTimeScope = FAN_DAYS[opts['fan-days']];
    }
    if (opts['ecom-guest'] !== undefined && opts['ecom-guest'] !== '') {
        if (!Object.hasOwn(ECOM_GUEST_TYPES, opts['ecom-guest'])) throw usageError('--ecom-guest must be all or new');
        audInput.ecomGuestType = ECOM_GUEST_TYPES[opts['ecom-guest']];
    }
    if (opts['exclude-tags'] !== undefined && opts['exclude-tags'] !== '') {
        audInput.retargetingTagsExclude = parseDigitIdList(opts['exclude-tags'], { label: '--exclude-tags', min: 1, max: 50 });
    }
    if (opts['include-tags'] !== undefined && opts['include-tags'] !== '') {
        audInput.retargetingTags = parseDigitIdList(opts['include-tags'], { label: '--include-tags', min: 1, max: 50 });
    }
    if (opts['exclude-limited-region'] === true) {
        audInput.qcLimitedRegion = 2;
    }

    const audience = buildCreateAudience(audInput);
    if (audience.audienceType === AUDIENCE_TYPES.smart && hasCustomTargeting(audInput)) {
        throw usageError('--audience-type smart cannot be combined with custom targeting options (--gender/--age/--fan-*/--networks/--ecom-guest/--include-tags/--exclude-tags/--exclude-limited-region or their spec.audience fields)');
    }
    const hasFans = audience.awemeFanAccounts.length > 0 || audience.awemeFanCategories.length > 0;
    if (hasFans && audience.awemeFanBehaviors.length === 0) {
        throw usageError('--fan-behaviors is required when targeting --fan-accounts or --fan-categories');
    }
    if (!hasFans && audience.awemeFanBehaviors.length > 0) {
        throw usageError('--fan-behaviors requires --fan-accounts or --fan-categories');
    }

    const scheduleType = Number.isSafeInteger(spec.scheduleType) ? spec.scheduleType : 1;
    const weekSchedule = Array.isArray(spec.weekSchedule) && spec.weekSchedule.length === 7
        ? spec.weekSchedule.map((d) => (Array.isArray(d) ? [...d] : []))
        : EMPTY_WEEK_SCHEDULE.map(() => []);

    return {
        mode,
        material,
        name,
        awemeId,
        campaignId,
        budget,
        bid,
        videoItemIds,
        specCreatives,
        maxVideoPages,
        hideInAweme,
        enableComment,
        audience,
        scheduleType,
        weekSchedule,
    };
}

/** 构造 POST /ad/brand_bid/api/v1/ad/create 请求体（短视频严格对齐 60/62 抓包键序与类型；直推直播间画面 B 级对齐 3481 模块 48290）。 */
export function heatingCreateBody({
    aavid, name, campaignId, awemeId, mode, budgetUnits, bidUnits = null, creatives, audience,
    material = 'video', hideInAweme = true, enableComment = true, scheduleType = 1, weekSchedule = EMPTY_WEEK_SCHEDULE.map(() => []),
    uuid = crypto.randomUUID(),
}) {
    if (typeof name !== 'string' || name === '') throw new TypeError('heatingCreateBody: name is required');
    if (typeof campaignId !== 'string' || !/^[1-9]\d{0,31}$/.test(campaignId)) throw new TypeError('heatingCreateBody: campaignId must be digits');
    if (typeof awemeId !== 'string' || !/^[1-9]\d{0,31}$/.test(awemeId)) throw new TypeError('heatingCreateBody: awemeId must be digits');
    if (mode !== 'custom' && mode !== 'nobid') throw new TypeError('heatingCreateBody: mode must be custom or nobid');
    if (material !== 'video' && material !== 'live') throw new TypeError('heatingCreateBody: material must be video or live');
    if (!Number.isSafeInteger(budgetUnits) || budgetUnits <= 0) throw new TypeError('heatingCreateBody: budgetUnits must be positive integer');
    if (mode === 'custom' && (!Number.isSafeInteger(bidUnits) || bidUnits <= 0)) throw new TypeError('heatingCreateBody: bidUnits required for custom mode');
    if (material === 'video' && (!Array.isArray(creatives) || creatives.length === 0 || creatives.length > MAX_CREATIVES)) {
        throw new TypeError(`heatingCreateBody: creatives must contain 1 to ${MAX_CREATIVES} items`);
    }

    const createCreativeInfo = material === 'live'
        ? {
            customCreativeList: [liveRoomCreative(awemeId)],
            creativeType: CREATIVE_TYPE_CUSTOM,
            creativeSetting: { iesCoreUserId: awemeId, enableComment: true },
        }
        : {
            creativeType: CREATIVE_TYPE_CUSTOM,
            creativeSetting: {
                iesCoreUserId: awemeId,
                hideInAweme: Boolean(hideInAweme),
                enableComment: Boolean(enableComment),
            },
            customCreativeList: creatives,
        };

    const deliveryStrategyCmd = mode === 'custom'
        ? {
            scheduleType,
            weekSchedule,
            externalAction: EXTERNAL_ACTION_HEATING,
            budget: budgetUnits,
            budgetMode: 0,
            smartBidType: SMART_BID.custom,
            bid: bidUnits,
        }
        : {
            scheduleType,
            startTime: null,
            endTime: null,
            weekSchedule,
            externalAction: EXTERNAL_ACTION_HEATING,
            budget: budgetUnits,
            budgetMode: 0,
            smartBidType: SMART_BID.nobid,
            brandHeatingLevel: 0,
        };

    return {
        orderName: name,
        campaignID: campaignId,
        deliveryCmds: [
            {
                createCreativeInfo,
                audience,
                deliveryStrategyCmd,
                promotionObjectCmd: { iesCoreUserId: awemeId },
                deliveryExtra: {},
            },
        ],
        extra: { boundUserID: [awemeId] },
        trackUrls: { trackUrlSendType: null },
        campaignType: CAMPAIGN_TYPE_FEED,
        marGoal: MAR_GOAL_LIVE,
        campaignScene: CAMPAIGN_SCENE_HEATING,
        UTMParams: { Source: '', Campaign: '', Medium: '', Content: '', Term: '' },
        orderChannel: 1,
        orderSourceTag: {
            Platform: 1,
            Category: 0,
            Content: '/brand_bid/creation/feed-live-heating',
            Name: '',
            CreateTemplate: 0,
            Extension: {
                SelfCreateAdTrace: JSON.stringify({
                    aavid,
                    campaignScene: 'liveHeating',
                    type: 'create',
                    uuid,
                }),
            },
        },
        titleSuggestionUsageLogging: {
            sellingPointRequestIds: [],
            suggestionUsageSellingPoints: [],
            suggestionUsageTitle: [],
            titleSuggestRequestIds: [],
        },
    };
}

/** 解析 ad/create 响应（抓包未保留响应体：status_code 0 即平台受理，若带 adId/id 则记录供读回优先使用）。 */
export function parseHeatingCreateAnswer(data, options, createdRef) {
    const idCandidate = data?.adId ?? data?.adID ?? data?.id ?? data?.adIds?.[0] ?? null;
    if (createdRef && idCandidate !== null && idCandidate !== undefined && /^[1-9]\d{0,31}$/.test(String(idCandidate))) {
        createdRef.adId = String(idCandidate);
    }
    return parseWriteResponse({ list: [{ id: PLAN_KEY }], errorCount: 0, errorDetails: [] }, { ...options, idKind: 'id' });
}

/**
 * 写后读回比对：按返回 ID 或「不在基线中的新 ID + 计划名」定位新计划，逐项校验方式、日预算与（控成本）出价。
 * `entry`（可选）：按应答里的 adId 用 ad_iDs 精确读到的那一行（readHeatingPlanRow 的结果，非 null）。给了就只判这一行，
 * 不依赖全量列表是否读完；它的计划名也必须是请求的名字（应答里的 id 是从几个键里猜的，名字不符就不认）。
 */
export function observeCreatedHeating({ baseline, after, expected, returnedAdId, entry = null }) {
    let matched = [];
    if (entry !== null) {
        if (entry.row.name !== expected.name) {
            return { value: '(the plan of the returned id carries another name)', plan: null, problems: ['the plan read by the id in the create answer does not carry the requested name'] };
        }
        matched = [entry];
    } else if (!after || after.complete !== true) {
        return { value: '(list incomplete after write)', plan: null, problems: ['list_ads_required read after write was not complete'] };
    } else if (returnedAdId) {
        const hit = after.rows.find((e) => String(e.row.id) === String(returnedAdId));
        if (hit) matched = [hit];
    }
    if (matched.length === 0) {
        if (!baseline || baseline.unavailable !== undefined || baseline.complete !== true) {
            return { value: '(no usable baseline to distinguish new plan)', plan: null, problems: ['pre-write baseline listing was unavailable or incomplete'] };
        }
        const beforeIds = new Set(baseline.rows.map((e) => String(e.row.id)));
        matched = after.rows.filter((e) => !beforeIds.has(String(e.row.id)) && e.row.name === expected.name);
    }
    if (matched.length === 0) {
        return { value: '(not listed yet)', plan: null, problems: ['no newly created 直播加热 plan matching the requested name was found in list_ads_required'] };
    }
    if (matched.length > 1) {
        return { value: '(ambiguous: multiple new plans matched)', plan: null, problems: [`${matched.length} new plans matched the requested name`] };
    }
    const found = matched[0];
    const { row, raw } = found;
    const problems = [];
    if (row.mode.code !== expected.smartBidType) {
        problems.push(`smartBidType read ${row.mode.code}, expected ${expected.smartBidType}`);
    }
    const obsBudget = unitsDigits(raw.budget);
    if (obsBudget !== String(expected.budgetUnits)) {
        problems.push(`budget read ${obsBudget ?? 'none'} (${row.budgetYuan ?? 'none'} yuan), expected ${expected.budgetUnits}`);
    }
    if (expected.smartBidType === SMART_BID.custom) {
        const obsBid = unitsDigits(raw.bid);
        if (obsBid !== String(expected.bidUnits)) {
            problems.push(`bid read ${obsBid ?? 'none'} (${row.bidYuan ?? 'none'} yuan), expected ${expected.bidUnits}`);
        }
    }
    const value = problems.length === 0
        ? `created:${expected.name}`
        : `mismatch(${problems.join('; ')})`;
    return { value, plan: row, problems };
}

/**
 * 读一次新计划的详情，核对素材形态：live 必须读成直推直播间画面（无短视频创意、创意上的抖音号就是请求的抖音号），
 * video 必须恰好带着请求的那些视频 itemId。返回问题列表（空 = 相符）。墙 / 登录照常上抛，其它读错记成问题。
 */
export async function createdMaterialProblems(t, account, adId, { material, awemeId, videoItemIds }) {
    let detail;
    try {
        detail = await readHeatingDetail(t, account, String(adId));
    } catch (err) {
        if (stopOf(err) !== null) throw err;
        return [`adDetail of the new plan could not be read to check its creatives (${String(err?.code ?? err?.message ?? err).slice(0, 160)})`];
    }
    const problems = [];
    const all = [
        ...(Array.isArray(detail.info.customCreative) ? detail.info.customCreative : []),
        ...(Array.isArray(detail.info.customCreativeList) ? detail.info.customCreativeList : []),
        ...detail.creatives,
    ];
    const hasVideo = all.some((c) => isObject(c?.videoMaterial));
    if (material === 'live') {
        if (!isLiveRoomHeatingDetail(detail)) problems.push('adDetail does not read as a 直推直播间画面 plan (no creativeType 1 + imageMode 166 creative)');
        if (hasVideo) problems.push('adDetail carries short-video creatives on a plan requested as 直推直播间画面');
        if (detail.userIds.anchors.length !== 1 || detail.userIds.anchors[0] !== String(awemeId)) {
            problems.push('adDetail live-room creative does not carry the requested 抖音号 as roomMaterial.anchor');
        }
    } else {
        if (isLiveRoomHeatingDetail(detail)) problems.push('adDetail reads as a 直推直播间画面 plan, but short videos were requested');
        const got = creativeItemIds(detail.creatives).sort();
        const want = [...videoItemIds].map(String).sort();
        if (got.length !== want.length || got.some((id, i) => id !== want[i])) {
            problems.push(`adDetail carries ${got.length} video creative(s) that do not match the ${want.length} requested video itemId(s)`);
        }
    }
    return problems;
}

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    checkAccountOption(opts);
    const args = parseCreateArgs(opts);
    const t = await makeWriteTransport(site, opts, ctx);
    try {
        identityAdvice(opts, ctx, t);
        const account = await qianchuanContext(t, opts);
        const date = beijingDate(0, ctx.now?.() ?? Date.now());
        const blocked = [];
        const warnings = [];
        const checks = {};

        // 1. 解析广告组 ID（未传则查询 campaignScene=8 的广告组列表，仅在恰好 1 个时自动选用）
        let campaignId = args.campaignId;
        if (campaignId === null) {
            const groups = await readHeatingAdGroups(t, account);
            checks.adGroups = groups;
            if (groups.length === 1) {
                campaignId = groups[0].id;
                warnings.push(`--campaign omitted: auto-selected the sole 直播加热 ad group (${campaignId})`);
            } else if (groups.length === 0) {
                blocked.push('no 直播加热 ad group (campaignScene 8) found in search-ad-group: create one in the UI or pass --campaign <id>');
            } else {
                blocked.push(`found ${groups.length} 直播加热 ad groups (campaignScene 8): pass --campaign <id> to pick one explicitly`);
            }
        }

        // 2. 重名校验
        const nameExists = await readOrderNameExists(t, account, args.name);
        checks.nameExists = nameExists;
        if (nameExists) {
            blocked.push('plan name already exists (isOrderNameExist returned isExisted: true): pick another --name');
        }

        // 3. 解析创意（直推直播间画面无需扫描 get-available-video）
        let creatives = args.material === 'live' ? [liveRoomCreative(args.awemeId)] : args.specCreatives;
        let videoSearch = null;
        if (args.material === 'video' && args.videoItemIds !== null) {
            const found = await findVideosByItemIds(t, account, args.awemeId, args.videoItemIds, args.maxVideoPages);
            videoSearch = { pages: found.pages, videosRead: found.read, listEnded: found.exhausted, missing: found.missing };
            if (found.missing.length > 0) {
                blocked.push(`video item(s) not found in get-available-video (${found.read} read across ${found.pages} page(s)): ${found.missing.join(', ')}`);
            } else {
                creatives = [];
                for (const row of found.videos) {
                    const built = pickerRowToCreative(row, { forUpdate: false });
                    if (built.problem) blocked.push(built.problem);
                    else creatives.push(built.creative);
                }
            }
        }

        if (args.budget.units < RECOMMENDED_MIN_BUDGET_YUAN * UNITS_PER_YUAN) {
            warnings.push(`daily budget ${args.budget.text} yuan is below the UI preset minimum of ¥${RECOMMENDED_MIN_BUDGET_YUAN}: platform may refuse it`);
        }
        warnings.push(`this 直播加热 plan has a DAILY budget of ${args.budget.text} yuan (long-term schedule): pause it with qianchuan heating-switch --id <id> --to off when done`);
        for (const w of warnings) ctx.note?.(`note: ${w}`);

        const body = blocked.length === 0
            ? heatingCreateBody({
                aavid: account.aavid,
                name: args.name,
                campaignId,
                awemeId: args.awemeId,
                mode: args.mode,
                budgetUnits: args.budget.units,
                bidUnits: args.bid?.units ?? null,
                creatives,
                audience: args.audience,
                material: args.material,
                hideInAweme: args.hideInAweme,
                enableComment: args.enableComment,
                scheduleType: args.scheduleType,
                weekSchedule: args.weekSchedule,
                uuid: ctx.uuid?.() ?? crypto.randomUUID(),
            })
            : null;

        const desired = `created:${args.name}`;
        const modeInfo = HEATING_MODES[args.mode];
        const materialInfo = HEATING_MATERIALS[args.material];
        const videoCreatives = args.material === 'video' ? creatives : null;
        const plans = [{
            id: PLAN_KEY,
            current: '(not created yet)',
            desired,
            ...(blocked.length ? { blocked } : {
                previewDetail: args.material === 'live'
                    ? `will create a 品牌竞价 · 直播加热 plan (${modeInfo.label}, ${materialInfo.label}) with daily budget ${args.budget.text} yuan${args.bid ? `, bid ${args.bid.text} yuan/有效看播` : ''}`
                    : `will create a 品牌竞价 · 直播加热 plan (${modeInfo.label}) with daily budget ${args.budget.text} yuan${args.bid ? `, bid ${args.bid.text} yuan/有效看播` : ''}, ${creatives.length} video(s)`,
            }),
        }];

        // 写前基线（仅 --execute 且无阻塞时读取）
        let baseline = null;
        if (opts.execute && blocked.length === 0) {
            try {
                baseline = await readAllHeatingRows(t, account, { date, statusFilter: STATUS_FILTERS['all-including-deleted'] });
            } catch (err) {
                if (stopOf(err) !== null) throw err;
                baseline = { unavailable: String(err?.message ?? err) };
            }
        }

        let parts = null;
        const describe = () => {
            parts = planWriteParts(account, HEATING_PATHS.create, body);
            return parts;
        };
        const createdRef = { adId: null };
        let refused = false;
        let observed = null;
        let reads = 0;
        let idForeign = false;

        const expected = {
            name: args.name,
            smartBidType: modeInfo.code,
            budgetUnits: args.budget.units,
            bidUnits: args.bid?.units ?? null,
        };

        const outcome = await runWritePlan({
            execute: opts.execute,
            plans,
            idKind: 'adId',
            endpointName: 'brand_bid/ad/create',
            attempts: () => writeAttempts(t),
            describeRequest: describe,
            send: async () => {
                try {
                    return await sendWrite(t, site, buildPlanWrite(describe()));
                } catch (err) {
                    if (err?.kind === 'refused') refused = true;
                    throw err;
                }
            },
            parse: (data, o) => parseHeatingCreateAnswer(data, o, createdRef),
            verify: async () => {
                const usableBaseline = baseline !== null && baseline.unavailable === undefined && baseline.complete === true;
                const readAll = () => readAllHeatingRows(t, account, { date, statusFilter: STATUS_FILTERS['all-including-deleted'] });
                let entry = null;
                idForeign = false;
                if (createdRef.adId) {
                    // 应答带了 adId：按 ad_iDs 精确读这一行（每次 1 个 POST），不依赖全量列表读完（历史计划多于 500 条时读不完）
                    const byId = await readPatiently(
                        () => readHeatingPlanRow(t, account, createdRef.adId, { date, statusFilter: STATUS_FILTERS['all-including-deleted'] }),
                        (hit) => refused || hit !== null,
                        { pause: ctx.sleep },
                    );
                    entry = byId.result;
                    reads = byId.reads;
                    // 按这个 id 读到的计划不是请求的名字：它不是这次新建的（应答里的 id 是从几个键里猜的），
                    // 不认它，也不把它当成新计划的 id；和读不到行一样退回基线差分去找真正的新计划
                    if (entry !== null && entry.row.name !== expected.name) {
                        entry = null;
                        idForeign = true;
                    }
                }
                if (entry !== null) {
                    observed = observeCreatedHeating({ expected, returnedAdId: createdRef.adId, entry });
                } else if (createdRef.adId && !idForeign) {
                    // 应答里的 id 读不到行（它可能不是计划 ID）：等待已经用完，再读一次全量列表按基线差分判
                    const after = await readAll();
                    reads += 1;
                    observed = observeCreatedHeating({ baseline, after, expected, returnedAdId: createdRef.adId });
                } else {
                    const settled = (after) => {
                        if (refused) return true;
                        if (!usableBaseline) return true;
                        if (after.complete !== true) return true;
                        const obs = observeCreatedHeating({ baseline, after, expected, returnedAdId: null });
                        return obs.plan !== null;
                    };
                    const { result: after, reads: n } = await readPatiently(readAll, settled, { pause: ctx.sleep });
                    reads += n;
                    observed = observeCreatedHeating({ baseline, after, expected, returnedAdId: null });
                    if (idForeign && observed.plan === null) {
                        const problems = ['the plan read by the id in the create answer does not carry the requested name', ...observed.problems];
                        observed = { ...observed, problems };
                    }
                }
                // 列表行不带创意：定位到新计划后读一次详情，核对素材真的落成请求的形态（只读，写不重发）
                if (!refused && observed.plan !== null) {
                    const materialProblems = await createdMaterialProblems(t, account, observed.plan.id, {
                        material: args.material,
                        awemeId: args.awemeId,
                        videoItemIds: videoCreatives ? creativeItemIds(videoCreatives) : [],
                    });
                    if (materialProblems.length > 0) {
                        const problems = [...observed.problems, ...materialProblems];
                        observed = { ...observed, problems, value: `mismatch(${problems.join('; ')})` };
                    }
                }
                return new Map([[PLAN_KEY, observed]]);
            },
            readValue: (o) => o.value,
            restorable: false,
            maxTargets: 1,
        });

        const wrote = outcome.platformWrites > 0;
        const item = outcome.items[0];
        // 按应答的 id 读到的是另一个名字的计划时，这个 id 不是新计划的：不写进 createdAdId / undo（照着做会暂停别人的计划）
        const createdId = observed?.plan?.id ?? (idForeign ? null : createdRef.adId) ?? null;
        const undo = !wrote || item.outcome === OUTCOME.FAILED
            ? undefined
            : createdId !== null
                ? `qianchuan heating-switch --id ${createdId} --to off`
                : 'run qianchuan heating-list to find the new plan id, then pause it with qianchuan heating-switch --id <id> --to off';

        return finishWrite({
            site,
            command: 'heating-create',
            execute: opts.execute,
            run: outcome,
            ctx,
            extra: {
                date,
                requested: {
                    mode: args.mode,
                    material: args.material,
                    creativeType: CREATIVE_TYPE_CUSTOM,
                    smartBidType: modeInfo.code,
                    budgetYuan: args.budget.text,
                    budgetUnits: args.budget.units,
                    ...(args.bid ? { bidYuan: args.bid.text, bidUnits: args.bid.units } : {}),
                    videoCount: videoCreatives ? videoCreatives.length : (args.videoItemIds?.length ?? 0),
                    videoItemIds: videoCreatives ? creativeItemIds(videoCreatives) : (args.videoItemIds ?? []),
                    audienceType: args.audience.audienceType,
                    fanAccountCount: args.audience.awemeFanAccounts.length,
                    includeTagCount: args.audience.retargetingTags.length,
                    excludeTagCount: args.audience.retargetingTagsExclude.length,
                },
                checks,
                ...(videoSearch ? { videoSearch } : {}),
                warnings,
                ...(createdId ? { createdAdId: createdId } : {}),
                ...(observed ? { readBack: { plan: observed.plan, problems: observed.problems, ...(reads > 1 ? { reads } : {}) } } : {}),
                ...(undo ? { undo } : {}),
                copyNote: HEATING_COPY_NOTE,
                evidence: parts === null ? null : (args.material === 'live'
                    ? {
                        grade: 'B',
                        seenOnTheWire: false,
                        basis: `${HEATING_LIVE_EVIDENCE_BASIS}; create response body was null in video captures, so read-back relies on POST ${HEATING_PATHS.list}`,
                    }
                    : {
                        grade: 'A',
                        seenOnTheWire: true,
                        basis: `request body matches 2026-12-03 wire captures (${args.mode === 'custom' ? '60-heating-custom-publish.json' : '62-heating-nobid-publish.json'}); create response body was null in captures, so read-back relies on POST ${HEATING_PATHS.list}`,
                    }),
                ...(wrote && item.outcome !== OUTCOME.VERIFIED_SUCCESS && item.outcome !== OUTCOME.FAILED
                    ? { next: 'read qianchuan heating-list --status all-including-deleted before acting again; do NOT re-run heating-create blindly or a second plan may be created' } : {}),
            },
        });
    } finally {
        t.close();
    }
}
