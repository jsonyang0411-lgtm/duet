// 品牌竞价 · 直播加热（feed-live-heating，campaignScene 8 / externalAction 492）共用常量、读写与体构造。
// 非命令模块：不导出 `run`。
//
// 证据来源（均存于仓库外 `~/.douyin-engineering/evidence-2026-12-03/live-run/`，脱敏参考，代码与测试绝不写入真实 ID）：
// - 列表读取：POST /ad/brand_bid/api/v1/list_ads_required（A 级，60/62/450 抓包 + 2026-12-03 只读实测：modules "6,7,8,10,11"、discardTotalNum 0 返回完整 pagination.totalNum 与 adStatsMap）
//   数据集键：cm_prom_room_feed_preheat_new（ModuleId 7511077421530136602），有效看播三指标为
//   brand_qianchuan_effective_view_convert_count / brand_qianchuan_effective_view_cpa_platform / brand_qianchuan_effective_view_convert_rate。
// - 计划详情：GET /ad/brand_bid/api/v1/ad/adDetail?adId=<id>&deliveryScene=2（A 级，2026-12-03 只读实测，结构与 440-heating-edit.json 逐项对齐）
// - 创建：POST /ad/brand_bid/api/v1/ad/create（A 级请求体，60-heating-custom-publish.json 控成本 / 62-heating-nobid-publish.json 放量；响应体未在抓包中保留）
// - 启停：POST /ad/brand_bid/api/v1/batch_update_operation（A 级请求与响应，61/63/130/211/630/640/650；optType 1 开 / 2 关，请求体带 aavid）
// - 改出价：POST /ad/ecom/marketing/api/v1/promotion/batch_update_bid（A 级请求与响应，190-heating-bid-2.68.json；value = 元×100000，带 bidLevelMap:{} 与 aavid）
// - 整体编辑：POST /ad/brand_bid/api/v1/ad/update（A 级请求体，440-heating-edit.json；响应体未在抓包中保留）
// - 复制：450-heating-copy.json 仅录到响应与随后的 list_ads_required，未录到请求体，暂不做独立命令。
// - 直推直播间画面（--material live，B 级，seenOnTheWire: false）：2026-12-14 只读获取前端包 app-creation-brand-bidding
//   （chunk 3481 模块 48290 creative_creative.front2back / back2front、chunk 7285 模块 6670 TT / 37862 customCrowd、模块 99747）。
//   自定义（非托管）模式下「直推直播间」不是 creativeType 2/3，而是 creativeType: 1（CustomCreativeType）+
//   customCreativeList: [{ imageMode: 166（AWEME_LIVE_ROOM）, roomMaterial: { anchor: { ID: <抖音号 userId> } } }]，
//   creativeSetting 仅 { iesCoreUserId, enableComment: true }（省略 hideInAweme），不带 proceduralCreative；
//   adDetail 以前端 creativeType === 1 且 customCreative 含 imageMode === 166 识别；编辑页禁用切换创意形式。

import fs from 'node:fs';
import { usageError } from '../../errors.mjs';
import { beijingDate, beijingTime, objectField, readJson } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { safeText } from '../../write-plan.mjs';
import { accountGet, accountQuery, mismatch, planPage, planStatus } from './common.mjs';
import { BEHAVIORS, TIME_SCOPES } from './dict-fan-targets.mjs';
import { parseYuan, unitsToYuan } from './plan-budget.mjs';
import { PICKER_PAGE_SIZE, VIDEOS_PATH, videosPage, videosQuery } from './plan-live-video-add.mjs';

export const HEATING_PATHS = Object.freeze({
    list: '/ad/brand_bid/api/v1/list_ads_required',
    detail: '/ad/brand_bid/api/v1/ad/adDetail',
    create: '/ad/brand_bid/api/v1/ad/create',
    update: '/ad/brand_bid/api/v1/ad/update',
    operation: '/ad/brand_bid/api/v1/batch_update_operation',
    bid: '/ad/ecom/marketing/api/v1/promotion/batch_update_bid',
    nameExists: '/ad/api/creation/agw/ad/name/isOrderNameExist',
    adGroups: '/ad/api/creation/v1/ad/search-ad-group',
    videos: VIDEOS_PATH,
});

export const MAR_GOAL_LIVE = 2;
export const CAMPAIGN_TYPE_FEED = 1;
export const CAMPAIGN_SCENE_HEATING = 8;
export const EXTERNAL_ACTION_HEATING = 492;
export const DATASET_KEY = 'cm_prom_room_feed_preheat_new';
export const LIST_MODULES = '6,7,8,10,11';
export const DELETED_DELIVERY_TYPE = 4;

export const SMART_BID = Object.freeze({ custom: 0, nobid: 7 });
export const HEATING_MODES = Object.freeze({
    custom: Object.freeze({ code: 0, name: 'custom', label: '控成本投放' }),
    nobid: Object.freeze({ code: 7, name: 'nobid', label: '放量投放' }),
});
export const STATUS_FILTERS = Object.freeze({
    all: 0,
    'all-including-deleted': 30,
});

export const UNITS_PER_YUAN = 100000;
export const BID_MIN_UNITS = 10000; // 0.1 元
export const BID_MAX_UNITS = 10000 * UNITS_PER_YUAN; // 10000 元
export const BUDGET_MAX_UNITS = 99999999999000;
export const RECOMMENDED_MIN_BUDGET_YUAN = 300;
export const MAX_CREATIVES = 10;
export const DEFAULT_VIDEO_PAGES = 10;

/** 自定义创意枚举（模块 51114 / 13910 H6.CustomCreativeType；直推直播间画面在自定义模式下同样发 1）。 */
export const CREATIVE_TYPE_CUSTOM = 1;
/** 直推直播间画面的 imageMode（模块 13910 AK.AWEME_LIVE_ROOM）。 */
export const IMAGE_MODE_AWEME_LIVE_ROOM = 166;
/** 素材模式（heating-create --material）：live = 直推直播间画面（无短视频），video = 短视频自定义创意。 */
export const HEATING_MATERIALS = Object.freeze({
    live: Object.freeze({ name: 'live', label: '直推直播间画面' }),
    video: Object.freeze({ name: 'video', label: '短视频' }),
});
export const HEATING_LIVE_EVIDENCE_BASIS = '直推直播间画面创意结构来自 2026-12-14 前端包 app-creation-brand-bidding 静态代码（chunk 3481 module 48290 creative.front2back/back2front、chunk 7285 module 6670/37862、module 99747；grade B, seenOnTheWire: false），未经真实写抓包';

export const HEATING_METRICS = Object.freeze([
    'stat_cost',
    'show_cnt',
    'ctr',
    'click_cnt',
    'cpm_platform',
    'brand_qianchuan_effective_view_convert_count',
    'brand_qianchuan_effective_view_cpa_platform',
    'brand_qianchuan_effective_view_convert_rate',
]);

export const HEATING_METRIC_LABELS = Object.freeze({
    stat_cost: '消耗(元)',
    show_cnt: '展示次数',
    ctr: '点击率',
    click_cnt: '点击次数',
    cpm_platform: '平均千次展现费用(元)',
    brand_qianchuan_effective_view_convert_count: '有效看播数',
    brand_qianchuan_effective_view_cpa_platform: '有效看播成本(元)',
    brand_qianchuan_effective_view_convert_rate: '有效看播率',
});

/** 定向性别枚举（60/440 证据与页面一致：0 不限，1 男，2 女）。 */
export const GENDERS = Object.freeze({ all: 0, male: 1, female: 2 });
/** 定向年龄段枚举（60/440 证据：24-30/31-40/41-49 → [3,4,5]）。 */
export const AGE_BANDS = Object.freeze({ '18-23': 2, '24-30': 3, '31-40': 4, '41-49': 5, '50+': 6 });
/** 定向网络类型枚举（60/440 证据：WIFI/4G/5G → [1,4,7]）。 */
export const NETWORKS = Object.freeze({ wifi: 1, '2g': 2, '3g': 3, '4g': 4, '5g': 7 });
/** 新客定向枚举（0 不限，1 店铺未购/店铺新购）。 */
export const ECOM_GUEST_TYPES = Object.freeze({ all: 0, new: 1 });
/** 人群设置方式（1 智能推荐，2 自定义）。 */
export const AUDIENCE_TYPES = Object.freeze({ smart: 1, custom: 2 });
export { BEHAVIORS as FAN_BEHAVIORS, TIME_SCOPES as FAN_DAYS };

export const HEATING_BID_RULE_NOTE = '平台规则：直播加热计划出价一天最多修改 2 次（频繁修改出价或定向可能失去成本保障资格）；本命令不统计当日修改次数，请自行确认未超限。';
export const HEATING_COPY_NOTE = '直播加热复制（450-heating-copy.json 仅录到响应、未录到请求体）暂未做成独立命令；可用 qianchuan heating-create 传规格文件重建。';
export const HEATING_ID_HINT = '计划 ID 来自 qianchuan heating-list 输出行的 "id" 字段（品牌竞价 · 直播加热计划）。';

export const EMPTY_WEEK_SCHEDULE = Object.freeze([[], [], [], [], [], [], []]);
const DIGIT_ID = /^[1-9]\d{0,31}$/;
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const kindOf = (v) => (v === undefined ? 'missing' : v === null ? 'null' : Array.isArray(v) ? 'a list' : typeof v === 'object' ? 'an object' : `a ${typeof v}`);

/** 将接口返回的字符串或安全整数形式的 1/100000 元单位转成纯数字文本，缺失返回 null。 */
export function unitsDigits(v) {
    if (v === undefined || v === null || v === '') return null;
    if (typeof v === 'string' && /^\d{1,32}$/.test(v)) return v.replace(/^0+(?=\d)/, '');
    if (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0) return String(v);
    return null;
}

/** 1/100000 元转数值元（无法解析时返回 null）。 */
export function unitsToNumber(v) {
    const d = unitsDigits(v);
    if (d === null) return null;
    return Number(unitsToYuan(d));
}

/** 解析预算金额（元，最多两位小数，> 0 且 <= 上限）。 */
export function parseHeatingBudget(value, label = '--budget') {
    if (value === undefined || value === null || value === '') {
        throw usageError(`${label} is required: daily budget in yuan (plain digits, at most two decimals)`);
    }
    const parsed = parseYuan(String(value), { label, maxDecimals: 2 });
    if (parsed.units > BUDGET_MAX_UNITS) throw usageError(`${label} exceeds platform maximum`);
    return parsed;
}

/** 解析直播加热出价（元/有效看播，0.1–10000，最多两位小数）。 */
export function parseHeatingBid(value, label = '--bid') {
    if (value === undefined || value === null || value === '') {
        throw usageError(`${label} is required: bid in yuan per 有效看播 (0.1 to 10000, at most two decimals)`);
    }
    const parsed = parseYuan(String(value), { label, maxDecimals: 2 });
    if (parsed.units < BID_MIN_UNITS) throw usageError(`${label} is below 0.1 yuan`);
    if (parsed.units > BID_MAX_UNITS) throw usageError(`${label} is above 10000 yuan`);
    return parsed;
}

/** 校验计划名称（非空、无首尾空格、无控制字符、加权长度 <= 100 即 50 个汉字）。 */
export function validatePlanName(name, label = '--name') {
    if (typeof name !== 'string' || name.length === 0) throw usageError(`${label} is required: non-empty plan name`);
    if (name !== name.trim()) throw usageError(`${label} must not have leading or trailing spaces`);
    // eslint-disable-next-line no-control-regex
    if (/[\x00-\x1f\x7f]/.test(name)) throw usageError(`${label} must not contain control characters`);
    let weight = 0;
    for (const ch of name) weight += ch.codePointAt(0) > 0x7f ? 2 : 1;
    if (weight > 100) throw usageError(`${label} exceeds 50 Chinese characters (weighted length ${weight} > 100)`);
    return name;
}

/** 校验正整数页数上限（1–99）。 */
export function parseMaxVideoPages(value, label = '--max-video-pages') {
    if (value === undefined || value === null || value === '') return DEFAULT_VIDEO_PAGES;
    const text = String(value);
    if (!/^[1-9]\d?$/.test(text)) throw usageError(`${label} must be a whole number from 1 to 99`);
    return Number(text);
}

/** 读取并解析 JSON 规格文件（用于 heating-create / heating-edit）。给了 allowedKeys 时，根对象出现其它键即用法错误（只列键名）。 */
export function readSpecFile(filePath, label = '--spec', allowedKeys = null) {
    if (typeof filePath !== 'string' || filePath.trim() === '') throw usageError(`${label} must be a path to a JSON file`);
    let rawText;
    try {
        rawText = fs.readFileSync(filePath, 'utf8');
    } catch (err) {
        throw usageError(`${label}: cannot read file (${err.code ?? err.message})`);
    }
    let parsed;
    try {
        parsed = JSON.parse(rawText);
    } catch (err) {
        throw usageError(`${label}: file is not valid JSON (${err.message})`);
    }
    if (!isObject(parsed)) throw usageError(`${label}: root JSON value must be an object`);
    if (Array.isArray(allowedKeys)) {
        const unknown = Object.keys(parsed).filter((k) => !allowedKeys.includes(k));
        if (unknown.length > 0) {
            throw usageError(`${label}: unknown key(s) ${unknown.map((k) => JSON.stringify(k.slice(0, 40))).join(', ')}; allowed: ${allowedKeys.join(', ')}`);
        }
    }
    return parsed;
}

/** 解析逗号分隔的纯数字 ID 列表（去重保序），可限制数量。 */
export function parseDigitIdList(input, { label, min = 1, max = 200 } = {}) {
    const rawItems = Array.isArray(input)
        ? input.map((x) => String(x).trim()).filter(Boolean)
        : String(input ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    if (rawItems.length < min) throw usageError(`${label} requires at least ${min} id(s)`);
    if (rawItems.length > max) throw usageError(`${label} accepts at most ${max} id(s) (got ${rawItems.length})`);
    const out = [];
    const seen = new Set();
    for (const item of rawItems) {
        if (!DIGIT_ID.test(item)) throw usageError(`${label}: ${JSON.stringify(item.slice(0, 30))} is not a valid digit id`);
        if (!seen.has(item)) {
            seen.add(item);
            out.push(item);
        }
    }
    return out;
}

/** 解析逗号分隔的枚举名列表，返回去重保序后的枚举码数组。 */
export function parseEnumList(input, table, label) {
    const items = Array.isArray(input)
        ? input.map((x) => (typeof x === 'number' ? x : String(x).trim())).filter((x) => x !== '')
        : String(input ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    const allowedCodes = new Set(Object.values(table));
    const out = [];
    const seen = new Set();
    for (const item of items) {
        let code;
        if (typeof item === 'number' && allowedCodes.has(item)) {
            code = item;
        } else if (typeof item === 'string' && Object.hasOwn(table, item)) {
            code = table[item];
        } else if (typeof item === 'string' && /^\d+$/.test(item) && allowedCodes.has(Number(item))) {
            code = Number(item);
        } else {
            throw usageError(`${label}: unknown value ${JSON.stringify(String(item).slice(0, 30))}; allowed: ${Object.keys(table).join(', ')}`);
        }
        if (!seen.has(code)) {
            seen.add(code);
            out.push(code);
        }
    }
    return out;
}

/** 解析开关字符串 on/off 或布尔值。 */
export function parseOnOff(value, defaultValue, label) {
    if (value === undefined || value === null || value === '') return defaultValue;
    if (typeof value === 'boolean') return value;
    const text = String(value).toLowerCase();
    if (text === 'on' || text === 'true') return true;
    if (text === 'off' || text === 'false') return false;
    throw usageError(`${label} must be on or off`);
}

// ---------------------------------------------------------------------------------------------------------------------
// 列表读取：POST /ad/brand_bid/api/v1/list_ads_required

/** 构造 list_ads_required 请求体（对齐 60/62 抓包 + 实测 modules "6,7,8,10,11" 与 discardTotalNum 0）。 */
export function heatingListBody({
    aavid, date, page = 1, pageSize = 20, smartBidType = -1, statusFilter = 0, adIds = '', metrics = HEATING_METRICS,
}) {
    return {
        _origin_ajax_: 1,
        modules: LIST_MODULES,
        needRequestOptional: 0,
        discardTotalNum: 0,
        listAdsFromBusiness: 1,
        mar_goal: MAR_GOAL_LIVE,
        campaign_type: CAMPAIGN_TYPE_FEED,
        start_time: `${date} 00:00:00`,
        end_time: `${date} 23:59:59`,
        smart_bid_type: smartBidType,
        ad_status_filter_type: statusFilter,
        auto_manage_filter: 0,
        metrics: Array.isArray(metrics) ? metrics.join(',') : String(metrics),
        order_by_type: 2,
        page,
        page_size: pageSize,
        need_diagnosis: 2,
        campaign_scene: String(CAMPAIGN_SCENE_HEATING),
        need_diagnosis_all: 2,
        need_quota: 0,
        ad_cost_status: -1,
        needHeatingTool: false,
        external_action_config: [],
        optimize_period: -1,
        ad_iDs: adIds,
        dataSetKey: DATASET_KEY,
        aavid,
    };
}

/** 校验并解包一页 list_ads_required 响应，附带 stats 与 adRoomInfoMap。 */
export function heatingListPage(json, what, { metrics = HEATING_METRICS, raw = false } = {}) {
    const page = planPage(json, what, { totalRequired: false, stats: { metrics, raw } });
    const roomMap = json?.data?.adRoomInfoMap;
    if (roomMap !== undefined && roomMap !== null && !isObject(roomMap)) {
        throw mismatch(what, `"adRoomInfoMap" is ${kindOf(roomMap)}, not an object`);
    }
    const list = page.list.map((ad) => ({
        ...ad,
        roomInfo: roomMap && Array.isArray(roomMap[ad.id]) ? roomMap[ad.id] : null,
    }));
    return { ...page, list };
}

function metricCell(cell, label) {
    if (cell === undefined || cell === null) return { value: null, valueStr: null, label };
    return { value: cell.value ?? null, valueStr: cell.valueStr ?? null, label };
}

function opEntry(op, key) {
    const entry = op?.[key];
    if (!isObject(entry)) return null;
    return {
        editable: typeof entry.editable === 'boolean' ? entry.editable : (typeof entry.copyable === 'boolean' ? entry.copyable : null),
        msg: typeof entry.msg === 'string' && entry.msg !== '' ? entry.msg : null,
    };
}

/** 将一条直播加热列表行投影为结构化对象（保留完整状态、出价、预算与有效看播等 8 项指标）。 */
export function heatingRow(ad) {
    const mode = ad.smartBidType === SMART_BID.custom
        ? HEATING_MODES.custom
        : ad.smartBidType === SMART_BID.nobid
            ? HEATING_MODES.nobid
            : { code: ad.smartBidType ?? null, name: null, label: null };
    const anchorRaw = Array.isArray(ad.roomInfo) && isObject(ad.roomInfo[0]?.anchor) ? ad.roomInfo[0].anchor : null;
    const campaignRaw = isObject(ad.campaignInfo) ? ad.campaignInfo : null;
    const op = isObject(ad.operation) ? ad.operation : {};
    const stats = ad.stats ?? null;
    // 放量投放没有出价：平台行上缺失或为 "0" 的 bid 一律读作 null（与 heating-bid 的 bidSnapshot、parseHeatingDetail 口径一致），不报成 0 元
    const rawBid = unitsDigits(ad.bid);
    const noBid = ad.smartBidType === SMART_BID.nobid && (rawBid === null || rawBid === '0');
    return {
        id: ad.id,
        orderId: ad.orderId ?? null,
        name: ad.name ?? null,
        mode: { code: mode.code, name: mode.name, label: mode.label },
        status: planStatus(ad),
        budget: unitsDigits(ad.budget),
        budgetYuan: unitsToNumber(ad.budget),
        bid: noBid ? null : rawBid,
        bidYuan: noBid ? null : unitsToNumber(ad.bid),
        budgetMode: ad.budgetMode ?? null,
        marGoal: ad.marGoal ?? null,
        externalAction: ad.externalAction ?? null,
        externalActionName: ad.externalActionName ?? null,
        creativeType: ad.creativeType ?? null,
        campaign: campaignRaw === null ? null : {
            id: campaignRaw.id ?? null,
            name: campaignRaw.name ?? null,
            campaignScene: campaignRaw.campaignScene ?? null,
            budget: unitsDigits(campaignRaw.budget),
        },
        anchor: anchorRaw === null ? null : {
            id: anchorRaw.id ?? null,
            shortId: anchorRaw.shortId ?? null,
            uniqueId: anchorRaw.uniqueId ?? null,
            name: anchorRaw.name ?? null,
        },
        operations: {
            optStatus: opEntry(op, 'optStatusOperation'),
            bidEdit: opEntry(op, 'bidEditOperation'),
            budgetEdit: opEntry(op, 'budgetEditOperation'),
            edit: opEntry(op, 'editOperation'),
            copy: opEntry(op, 'copyOperation'),
        },
        startTime: beijingTime(ad.startTime),
        endTime: beijingTime(ad.endTime),
        createTime: beijingTime(ad.createTime),
        modifyTime: beijingTime(ad.modifyTime),
        metrics: {
            cost: metricCell(stats?.stat_cost, HEATING_METRIC_LABELS.stat_cost),
            show: metricCell(stats?.show_cnt, HEATING_METRIC_LABELS.show_cnt),
            click: metricCell(stats?.click_cnt, HEATING_METRIC_LABELS.click_cnt),
            ctr: metricCell(stats?.ctr, HEATING_METRIC_LABELS.ctr),
            cpm: metricCell(stats?.cpm_platform, HEATING_METRIC_LABELS.cpm_platform),
            effectiveViewCount: metricCell(stats?.brand_qianchuan_effective_view_convert_count, HEATING_METRIC_LABELS.brand_qianchuan_effective_view_convert_count),
            effectiveViewCost: metricCell(stats?.brand_qianchuan_effective_view_cpa_platform, HEATING_METRIC_LABELS.brand_qianchuan_effective_view_cpa_platform),
            effectiveViewRate: metricCell(stats?.brand_qianchuan_effective_view_convert_rate, HEATING_METRIC_LABELS.brand_qianchuan_effective_view_convert_rate),
        },
        stats,
    };
}

/** 判断一条行或详情是否属于品牌竞价 · 直播加热计划（campaignScene 8 或 externalAction 492）。 */
export function isHeatingPlan(ad) {
    if (!isObject(ad)) return false;
    if (ad.marGoal !== undefined && ad.marGoal !== null && ad.marGoal !== MAR_GOAL_LIVE) return false;
    const scene = ad.campaignInfo?.campaignScene ?? ad.campaign?.campaignScene;
    return scene === CAMPAIGN_SCENE_HEATING || ad.externalAction === EXTERNAL_ACTION_HEATING;
}

/** 按单个计划 ID 读取直播加热列表行（使用 ad_iDs 精确筛选，一次 POST）。 */
export async function readHeatingPlanRow(t, account, adId, { date = beijingDate(0), statusFilter = STATUS_FILTERS['all-including-deleted'] } = {}) {
    const site = SITES.qianchuan;
    const what = `直播加热计划 ${adId}`;
    const request = buildRequest({
        site,
        path: HEATING_PATHS.list,
        method: 'POST',
        query: accountQuery(account),
        body: heatingListBody({ aavid: account.aavid, date, page: 1, pageSize: 10, statusFilter, adIds: adId }),
    });
    const page = heatingListPage(await readJson(t, site, request, { what }), what);
    const raw = page.list.find((ad) => String(ad.id) === String(adId)) ?? null;
    return raw === null ? null : { raw, row: heatingRow(raw) };
}

/** 读取直播加热全部计划（分页读完，用于创建前后基线与读回对比）。 */
export async function readAllHeatingRows(t, account, { date = beijingDate(0), statusFilter = STATUS_FILTERS['all-including-deleted'], maxPages = 10, pageSize = 50 } = {}) {
    const site = SITES.qianchuan;
    const rows = [];
    const seen = new Set();
    let total = null;
    let complete = true;
    let pages = 0;
    for (let page = 1; page <= maxPages; page += 1) {
        const what = `直播加热列表 page ${page}`;
        const request = buildRequest({
            site,
            path: HEATING_PATHS.list,
            method: 'POST',
            query: accountQuery(account),
            body: heatingListBody({ aavid: account.aavid, date, page, pageSize, statusFilter }),
        });
        const answer = heatingListPage(await readJson(t, site, request, { what }), what);
        pages = page;
        if (answer.total !== null) total = answer.total;
        for (const ad of answer.list) {
            if (!seen.has(ad.id)) {
                seen.add(ad.id);
                rows.push({ raw: ad, row: heatingRow(ad) });
            }
        }
        if (answer.list.length < pageSize) break;
        if (total !== null && rows.length >= total) break;
        if (page === maxPages) complete = false;
    }
    if (total !== null && rows.length < total) complete = false;
    return { rows, total, complete, pages };
}

// ---------------------------------------------------------------------------------------------------------------------
// 计划详情读取：GET /ad/brand_bid/api/v1/ad/adDetail?adId=<id>&deliveryScene=2

/** 校验并解析品牌竞价 · 直播加热计划详情响应。 */
export function parseHeatingDetail(json, adId, what) {
    const data = objectField(json, 'data', what);
    const info = data.adDetailInfo;
    if (!isObject(info) || Object.keys(info).length === 0) {
        throw mismatch(what, `adDetailInfo is ${kindOf(info)} or empty`);
    }
    const id = info.id !== undefined && info.id !== null ? String(info.id) : null;
    if (id !== String(adId)) throw mismatch(what, `adDetailInfo.id (${id}) does not match requested adId (${adId})`);
    const orderId = info.orderId !== undefined && info.orderId !== null ? String(info.orderId) : null;
    if (!orderId || !/^\d+$/.test(orderId)) throw mismatch(what, `adDetailInfo.orderId is ${kindOf(info.orderId)}, not digits`);
    const budgetUnits = unitsDigits(info.budget);
    if (budgetUnits === null) throw mismatch(what, `adDetailInfo.budget is ${kindOf(info.budget)}, not digits`);
    const bidUnits = unitsDigits(info.bid);
    if (!Number.isSafeInteger(info.smartBidType)) throw mismatch(what, `adDetailInfo.smartBidType is ${kindOf(info.smartBidType)}, not an integer`);
    if (info.smartBidType === SMART_BID.custom && (bidUnits === null || bidUnits === '0')) {
        throw mismatch(what, 'adDetailInfo.bid is missing for a 控成本 plan');
    }
    if (info.audience !== undefined && info.audience !== null && !isObject(info.audience)) {
        throw mismatch(what, `adDetailInfo.audience is ${kindOf(info.audience)}, not an object`);
    }
    if (info.creativeSetting !== undefined && info.creativeSetting !== null && !isObject(info.creativeSetting)) {
        throw mismatch(what, `adDetailInfo.creativeSetting is ${kindOf(info.creativeSetting)}, not an object`);
    }
    // creativeType：整数原样、纯数字文本转数字、缺失为 null（不再默认成 1）；其它类型是 SCHEMA_MISMATCH
    let creativeType = null;
    if (Number.isSafeInteger(info.creativeType)) creativeType = info.creativeType;
    else if (typeof info.creativeType === 'string' && /^\d{1,9}$/.test(info.creativeType)) creativeType = Number(info.creativeType);
    else if (info.creativeType !== undefined && info.creativeType !== null) {
        throw mismatch(what, `adDetailInfo.creativeType is ${kindOf(info.creativeType)}, not an integer`);
    }
    const creativeIDs = Array.isArray(info.creativeIDs) ? info.creativeIDs.map((x) => String(x)) : [];
    const customCreativeArr = Array.isArray(info.customCreative) ? info.customCreative : [];
    const customCreativeListArr = Array.isArray(info.customCreativeList) ? info.customCreativeList : [];
    for (const [key, arr] of [['customCreative', customCreativeArr], ['customCreativeList', customCreativeListArr]]) {
        arr.forEach((c, i) => {
            if (!isObject(c)) throw mismatch(what, `adDetailInfo.${key}[${i}] is ${kindOf(c)}, not an object`);
        });
    }
    // 抖音号的三处来源分别提取：boundUser[0].id、creativeSetting.iesCoreUserId、直推画面创意的 roomMaterial.anchor.ID|id。
    // 给了但不是合法数字 ID（""、"0"、非数字）的记入 invalid，由写命令拦截；缺失的才回退。
    const boundList = Array.isArray(data.boundUser) ? data.boundUser : [];
    const invalidUserIds = [];
    const userIdOf = (v, label) => {
        if (v === undefined || v === null) return null;
        if ((typeof v === 'string' || typeof v === 'number') && DIGIT_ID.test(String(v))) return String(v);
        invalidUserIds.push(label);
        return null;
    };
    const boundId = userIdOf(boundList[0]?.id, 'boundUser[0].id');
    const iesId = userIdOf(info.creativeSetting?.iesCoreUserId, 'creativeSetting.iesCoreUserId');
    const anchorIds = [];
    for (const c of [...customCreativeArr, ...customCreativeListArr]) {
        if (!isObject(c.roomMaterial)) continue;
        const anchor = c.roomMaterial.anchor;
        const anchorId = userIdOf(isObject(anchor) ? (anchor.ID ?? anchor.id) : undefined, 'roomMaterial.anchor.ID');
        if (anchorId !== null && !anchorIds.includes(anchorId)) anchorIds.push(anchorId);
    }
    const boundUserId = boundId ?? iesId ?? null;
    // 只有真带了内容才算程序化创意：零值的壳（{ videoMaterials: [], titleMaterials: [] }、{}、[]、0、false、""）不算，
    // 否则平台给每个计划都回一个空壳时会把全部编辑拦下。仓库里还没有这个字段在真实计划上的抓包。
    const hasProceduralCreative = carriesContent(info.proceduralCreative);
    const autoFlags = [info.enableAutoManage, isObject(info.autoManageCmd) ? info.autoManageCmd.enableAutoManage : undefined];
    const autoManage = autoFlags.includes(true) ? true : (autoFlags.includes(false) ? false : null);
    // adDetail 中 customCreativeList 的 titleMaterial 为对象，customCreative[i].titleMaterial 为 1 元素数组且自带 id；
    // 优先取 customCreativeList 并从 customCreative[i].id / creativeIDs[i] 补全创意 id。
    const sourceCreatives = customCreativeListArr.length > 0 ? customCreativeListArr : customCreativeArr;
    const creatives = sourceCreatives.map((c, i) => {
        const cid = c.id ?? customCreativeArr[i]?.id ?? creativeIDs[i] ?? null;
        return {
            ...c,
            ...(cid !== null && cid !== undefined ? { id: String(cid) } : { id: null }),
        };
    });
    const weekSchedule = Array.isArray(info.weekSchedule) && info.weekSchedule.length === 7
        ? info.weekSchedule.map((day) => (Array.isArray(day) ? [...day] : []))
        : EMPTY_WEEK_SCHEDULE.map(() => []);
    return {
        json,
        info,
        id,
        orderId,
        name: typeof info.name === 'string' ? info.name : null,
        marGoal: info.marGoal ?? null,
        smartBidType: info.smartBidType,
        externalAction: info.externalAction ?? null,
        campaignInfo: isObject(info.campaignInfo) ? info.campaignInfo : null,
        budgetUnits,
        budgetYuan: Number(unitsToYuan(budgetUnits)),
        bidUnits,
        bidYuan: bidUnits === null ? null : Number(unitsToYuan(bidUnits)),
        scheduleType: Number.isSafeInteger(info.scheduleType) ? info.scheduleType : 1,
        startTime: unitsDigits(info.startTime),
        endTime: unitsDigits(info.endTime),
        weekSchedule,
        audience: isObject(info.audience) ? info.audience : {},
        creativeType,
        hasProceduralCreative,
        autoManage,
        creativeSetting: isObject(info.creativeSetting) ? info.creativeSetting : {},
        creatives,
        boundUserId,
        userIds: { bound: boundId, ies: iesId, anchor: anchorIds[0] ?? null, anchors: anchorIds, invalid: [...new Set(invalidUserIds)] },
        operation: isObject(info.operation) ? info.operation : {},
        status: planStatus(info),
    };
}

/** 读取品牌竞价 · 直播加热计划完整详情。 */
export async function readHeatingDetail(t, account, adId) {
    const site = SITES.qianchuan;
    const what = `直播加热详情 ${adId}`;
    const json = await readJson(t, site, accountGet(site, account, HEATING_PATHS.detail, { adId, deliveryScene: '2' }), { what });
    return parseHeatingDetail(json, adId, what);
}

// ---------------------------------------------------------------------------------------------------------------------
// 辅助只读查询：广告组列表、重名检查、抖音号可用视频

/** 读取直播加热（campaignScene=8）广告组列表。 */
export async function readHeatingAdGroups(t, account, { keyword = '' } = {}) {
    const site = SITES.qianchuan;
    const what = '直播加热广告组列表';
    const json = await readJson(t, site, accountGet(site, account, HEATING_PATHS.adGroups, {
        marGoal: String(MAR_GOAL_LIVE),
        campaignType: String(CAMPAIGN_TYPE_FEED),
        campaignScene: String(CAMPAIGN_SCENE_HEATING),
        page: '1',
        pageSize: '20',
        keyword,
    }), { what });
    const data = objectField(json, 'data', what);
    const list = data.campaignInfos;
    if (!Array.isArray(list)) throw mismatch(what, `"campaignInfos" is ${kindOf(list)}, not a list`);
    return list.map((g, i) => {
        if (!isObject(g) || !g.id) throw mismatch(what, `campaignInfos[${i}] has no id`);
        return { id: String(g.id), name: typeof g.name === 'string' ? g.name : null, campaignScene: g.campaignScene ?? null };
    });
}

/** 计划重名检查：POST /ad/api/creation/agw/ad/name/isOrderNameExist。 */
export async function readOrderNameExists(t, account, name) {
    const site = SITES.qianchuan;
    const what = '直播加热计划重名检查';
    const request = buildRequest({
        site,
        path: HEATING_PATHS.nameExists,
        method: 'POST',
        query: accountQuery(account),
        body: { name },
    });
    const json = await readJson(t, site, request, { what });
    const data = objectField(json, 'data', what);
    if (typeof data.isExisted !== 'boolean') throw mismatch(what, `"isExisted" is ${kindOf(data.isExisted)}, not boolean`);
    return data.isExisted;
}

/** 按抖音号 itemId 列表从 get-available-video 逐页查找对应视频条目（保持输入顺序）。 */
export async function findVideosByItemIds(t, account, userId, itemIds, maxPages = DEFAULT_VIDEO_PAGES) {
    const site = SITES.qianchuan;
    const wanted = new Set(itemIds);
    const foundMap = new Map();
    let cursor = '';
    let read = 0;
    let pages = 0;
    let exhausted = false;
    for (let page = 1; page <= maxPages; page += 1) {
        const what = `抖音号可用视频 page ${page}`;
        const answer = videosPage(await readJson(t, site, accountGet(site, account, HEATING_PATHS.videos, videosQuery(userId, cursor)), { what }), what);
        pages = page;
        read += answer.videos.length;
        for (const v of answer.videos) {
            if (wanted.has(v.itemId) && !foundMap.has(v.itemId)) foundMap.set(v.itemId, v);
        }
        if (foundMap.size === wanted.size) break;
        if (!answer.hasMore || answer.cursor === '' || answer.videos.length === 0) {
            exhausted = true;
            break;
        }
        cursor = answer.cursor;
    }
    const missing = itemIds.filter((id) => !foundMap.has(id));
    return {
        videos: itemIds.map((id) => foundMap.get(id)).filter(Boolean),
        foundMap,
        missing,
        pages,
        read,
        exhausted,
        pageSize: PICKER_PAGE_SIZE,
    };
}

// ---------------------------------------------------------------------------------------------------------------------
// 定向与创意转换（严格对齐 60/62 创建体与 440 编辑体）

const stripProtocol = (u) => String(u ?? '').replace(/^https?:\/\//, '');

function toIntOrDefault(v, fallback) {
    if (typeof v === 'number' && Number.isSafeInteger(v)) return v;
    if (typeof v === 'string' && /^-?\d+$/.test(v)) return Number(v);
    return fallback;
}

const AUDIENCE_READ_ONLY_KEYS = new Set(['retargetingTagsExcludeName', 'retargetingTagsName', 'locationType']);
const AUDIENCE_INT_KEYS = ['audienceType', 'qcLimitedRegion', 'gender', 'actionInterestType', 'smartInterestAction', 'awemeFanTimeScope', 'ecomGuestType', 'customCrowdEnabled'];
const AUDIENCE_INT_LIST_KEYS = ['age', 'awemeFanBehaviors', 'ac'];
const AUDIENCE_ID_LIST_KEYS = ['awemeFanCategories', 'awemeFanAccounts', 'retargetingTags', 'retargetingTagsExclude'];
const AUDIENCE_TEXT_KEYS = ['district', 'name', 'desc'];

/**
 * 校验 heating-edit 的 spec.audience 覆写（建 transport 前）：已知键的值必须能规范化成 ad/update 的类型
 * （枚举为整数或纯数字文本、ID 列表为纯数字文本或安全整数）。规范化不了的是用法错误，不带着错类型去写。未知键不校验（原样带回）。
 */
export function validateAudienceOverride(overrides, label = 'spec.audience') {
    if (!isObject(overrides)) throw usageError(`${label} must be an object`);
    const isInt = (v) => (typeof v === 'number' && Number.isSafeInteger(v)) || (typeof v === 'string' && /^-?\d{1,15}$/.test(v));
    const isId = (v) => (typeof v === 'string' && DIGIT_ID.test(v)) || (typeof v === 'number' && Number.isSafeInteger(v) && v > 0);
    for (const k of AUDIENCE_INT_KEYS) {
        if (overrides[k] !== undefined && !isInt(overrides[k])) throw usageError(`${label}.${k} must be a whole number`);
    }
    for (const k of AUDIENCE_INT_LIST_KEYS) {
        if (overrides[k] !== undefined && (!Array.isArray(overrides[k]) || !overrides[k].every(isInt))) throw usageError(`${label}.${k} must be a list of whole numbers`);
    }
    for (const k of AUDIENCE_ID_LIST_KEYS) {
        if (overrides[k] !== undefined && (!Array.isArray(overrides[k]) || !overrides[k].every(isId))) {
            throw usageError(`${label}.${k} must be a list of digit ids (write ids longer than 15 digits as text)`);
        }
    }
    for (const k of AUDIENCE_TEXT_KEYS) {
        if (overrides[k] !== undefined && typeof overrides[k] !== 'string') throw usageError(`${label}.${k} must be text`);
    }
    return overrides;
}

/**
 * 将 adDetail 中的 audience 规范化为 ad/update（440 抓包）的请求格式：
 * - 枚举数字字段从字符串转数字（adDetail 返回 gender:"2"、smartInterestAction:"1"、awemeFanTimeScope:"1"，而 update 发数字 2/1/1）；
 * - 移除仅详情展示用的只读键（retargetingTagsExcludeName、locationType）；
 * - 其余未知扩展键原样带回，避免误丢平台字段。
 * overrides（spec.audience）先并入再走同一套规范化：覆写值与详情值得到同样的类型，只读键同样剔除；
 * 覆写动了 retargetingTags / retargetingTagsExclude 而没显式给 customCrowdEnabled 时，按两个列表是否非空重算。
 */
export function detailAudienceToUpdate(rawAudience, overrides = null) {
    const src = { ...(isObject(rawAudience) ? rawAudience : {}) };
    if (isObject(overrides)) {
        for (const [k, v] of Object.entries(overrides)) {
            if (v !== undefined) src[k] = v;
        }
        const touchesTags = overrides.retargetingTags !== undefined || overrides.retargetingTagsExclude !== undefined;
        if (touchesTags && overrides.customCrowdEnabled === undefined) delete src.customCrowdEnabled;
    }
    const audienceType = toIntOrDefault(src.audienceType, 2);
    const smartInterestAction = toIntOrDefault(src.smartInterestAction, 0);
    const out = {
        audienceType,
        district: typeof src.district === 'string' ? src.district : 'all',
        qcLimitedRegion: toIntOrDefault(src.qcLimitedRegion, 0),
        gender: toIntOrDefault(src.gender, 0),
        age: Array.isArray(src.age) ? src.age.map((n) => toIntOrDefault(n, n)) : [],
        actionInterestType: toIntOrDefault(src.actionInterestType, smartInterestAction > 0 ? 1 : 0),
        smartInterestAction,
        awemeFanBehaviors: Array.isArray(src.awemeFanBehaviors) ? src.awemeFanBehaviors.map((n) => toIntOrDefault(n, n)) : [],
        awemeFanCategories: Array.isArray(src.awemeFanCategories) ? src.awemeFanCategories.map((x) => String(x)) : [],
        awemeFanAccounts: Array.isArray(src.awemeFanAccounts) ? src.awemeFanAccounts.map((x) => String(x)) : [],
        awemeFanTimeScope: toIntOrDefault(src.awemeFanTimeScope, 1),
        ac: Array.isArray(src.ac) ? src.ac.map((n) => toIntOrDefault(n, n)) : [],
        ecomGuestType: toIntOrDefault(src.ecomGuestType, 0),
        customCrowdEnabled: toIntOrDefault(src.customCrowdEnabled, (Array.isArray(src.retargetingTags) && src.retargetingTags.length) || (Array.isArray(src.retargetingTagsExclude) && src.retargetingTagsExclude.length) ? 1 : 0),
        retargetingTags: Array.isArray(src.retargetingTags) ? src.retargetingTags.map((x) => String(x)) : [],
        retargetingTagsExclude: Array.isArray(src.retargetingTagsExclude) ? src.retargetingTagsExclude.map((x) => String(x)) : [],
        name: typeof src.name === 'string' ? src.name : '',
        desc: typeof src.desc === 'string' ? src.desc : '',
    };
    // 保留平台可能新增的其他非只读定向字段
    for (const [k, v] of Object.entries(src)) {
        if (!Object.hasOwn(out, k) && !AUDIENCE_READ_ONLY_KEYS.has(k)) out[k] = v;
    }
    return out;
}

/** 创建参数 / 规格里是否带了任何自定义定向（决定 audienceType 默认值，也用于与 --audience-type smart 的自洽校验）。 */
export function hasCustomTargeting(spec = {}) {
    return Boolean(
        (spec.gender !== undefined && spec.gender !== 0)
        || (Array.isArray(spec.age) && spec.age.length > 0)
        || (Array.isArray(spec.awemeFanAccounts) && spec.awemeFanAccounts.length > 0)
        || (Array.isArray(spec.awemeFanCategories) && spec.awemeFanCategories.length > 0)
        || (Array.isArray(spec.ac) && spec.ac.length > 0)
        || (spec.ecomGuestType !== undefined && spec.ecomGuestType !== 0)
        || (Array.isArray(spec.retargetingTags) && spec.retargetingTags.length > 0)
        || (Array.isArray(spec.retargetingTagsExclude) && spec.retargetingTagsExclude.length > 0)
        || (spec.qcLimitedRegion !== undefined && spec.qcLimitedRegion !== 0),
    );
}

/** 根据创建参数 / 规格构造 audience（键序与 60/62 抓包完全一致）。 */
export function buildCreateAudience(spec = {}) {
    const audienceType = spec.audienceType ?? (hasCustomTargeting(spec) ? AUDIENCE_TYPES.custom : AUDIENCE_TYPES.smart);
    const retargetingTags = Array.isArray(spec.retargetingTags) ? spec.retargetingTags.map(String) : [];
    const retargetingTagsExclude = Array.isArray(spec.retargetingTagsExclude) ? spec.retargetingTagsExclude.map(String) : [];
    const customCrowdEnabled = spec.customCrowdEnabled ?? (retargetingTags.length > 0 || retargetingTagsExclude.length > 0 ? 1 : 0);
    const smartInterestAction = spec.smartInterestAction ?? (audienceType === AUDIENCE_TYPES.custom ? 1 : 0);
    const actionInterestType = spec.actionInterestType ?? (smartInterestAction > 0 ? 1 : 0);
    const out = {
        audienceType,
        district: typeof spec.district === 'string' ? spec.district : 'all',
        qcLimitedRegion: spec.qcLimitedRegion ?? 0,
        gender: spec.gender ?? 0,
        age: Array.isArray(spec.age) ? [...spec.age] : [],
        actionInterestType,
        smartInterestAction,
        awemeFanBehaviors: Array.isArray(spec.awemeFanBehaviors) ? [...spec.awemeFanBehaviors] : [],
        awemeFanCategories: Array.isArray(spec.awemeFanCategories) ? spec.awemeFanCategories.map(String) : [],
        awemeFanAccounts: Array.isArray(spec.awemeFanAccounts) ? spec.awemeFanAccounts.map(String) : [],
        awemeFanTimeScope: spec.awemeFanTimeScope ?? 1,
        ac: Array.isArray(spec.ac) ? [...spec.ac] : [],
        ecomGuestType: spec.ecomGuestType ?? 0,
        customCrowdEnabled,
        retargetingTags,
        retargetingTagsExclude,
        name: typeof spec.name === 'string' ? spec.name : '',
        desc: typeof spec.desc === 'string' ? spec.desc : '',
    };
    for (const [k, v] of Object.entries(spec)) {
        if (!Object.hasOwn(out, k) && v !== undefined) out[k] = v;
    }
    return out;
}

/** 将 get-available-video 选视频行转换为 customCreativeList 条目（对齐 60/62 创建体；forUpdate 时宽高按字符串可选）。 */
export function pickerRowToCreative(row, { forUpdate = false } = {}) {
    const text = (v) => typeof v === 'string' && v !== '';
    const cover = row?.imageUrl;
    const coverUrl = isObject(cover) && Array.isArray(cover.urlList) ? cover.urlList.find((u) => text(u) && /^https?:\/\//.test(u)) : undefined;
    if (!isObject(cover) || !text(cover.uri) || coverUrl === undefined) {
        return { problem: `video ${row?.itemId ?? '(unknown)'}: missing cover image (imageUrl.uri / urlList)` };
    }
    const videoUrl = isObject(row?.videoUrl) && Array.isArray(row.videoUrl.urlList) ? row.videoUrl.urlList.find((u) => text(u) && /^https?:\/\//.test(u)) : undefined;
    if (videoUrl === undefined) return { problem: `video ${row?.itemId ?? '(unknown)'}: missing video url (videoUrl.urlList)` };
    if (!text(row?.videoId)) return { problem: `video ${row?.itemId ?? '(unknown)'}: missing videoId` };
    if (!text(row?.itemId)) return { problem: 'video row missing itemId' };
    if (!text(row?.title)) return { problem: `video ${row.itemId}: missing title` };
    if (!Number.isSafeInteger(row.width) || !Number.isSafeInteger(row.height) || row.width <= 0 || row.height <= 0) {
        return { problem: `video ${row.itemId}: missing width/height` };
    }
    const imageMode = row.height >= row.width ? 15 : 5;
    const coverImage = forUpdate
        ? { webUri: cover.uri, height: String(row.height), width: String(row.width), webUrl: coverUrl }
        : { webUrl: coverUrl, webUri: cover.uri, width: row.width, height: row.height };
    const teaParams = forUpdate
        ? { uri: stripProtocol(videoUrl) }
        : { uri: stripProtocol(videoUrl), source: '27', selectFrom: 'drawer' };
    return {
        creative: {
            videoMaterial: {
                coverImage,
                videoId: row.videoId,
                awemeItemId: row.itemId,
                itemSource: 1,
                imageMode,
                teaParams,
            },
            titleMaterial: {
                title: row.title,
                isDynamic: false,
                usedWordList: [],
                materialSceneType: 0,
            },
            imageMode,
        },
    };
}

/**
 * 将 adDetail 中的已有创意转换为 ad/update（440 抓包）的 customCreativeList 条目：
 * 保留创意 id、videoMaterial.materialID、titleMaterial.materialID、coverImage.disabled: true 与 teaParams.uri。
 */
export function detailCreativeToUpdate(creative) {
    const vm = isObject(creative?.videoMaterial) ? creative.videoMaterial : null;
    const rawTm = Array.isArray(creative?.titleMaterial) ? creative.titleMaterial[0] : creative?.titleMaterial;
    const tm = isObject(rawTm) ? rawTm : null;
    if (vm === null || tm === null) {
        return { problem: 'existing creative is missing videoMaterial or titleMaterial' };
    }
    const ci = isObject(vm.coverImage) ? vm.coverImage : null;
    if (ci === null || typeof ci.webUri !== 'string' || typeof ci.webUrl !== 'string') {
        return { problem: `existing creative ${creative.id ?? '(no id)'} is missing coverImage` };
    }
    const rawPlayUrl = Array.isArray(vm.playResource?.urlList) && vm.playResource.urlList[0]
        ? vm.playResource.urlList[0]
        : (vm.teaParams?.uri ?? '');
    const videoMaterial = {
        coverImage: {
            webUri: ci.webUri,
            height: String(ci.height ?? ''),
            width: String(ci.width ?? ''),
            webUrl: ci.webUrl,
            disabled: true,
        },
        videoId: vm.videoId,
        awemeItemId: String(vm.awemeItemId ?? ''),
        itemSource: vm.itemSource ?? 1,
        imageMode: vm.imageMode ?? creative.imageMode ?? 15,
        ...(vm.materialId || vm.materialID ? { materialID: String(vm.materialID ?? vm.materialId) } : {}),
        teaParams: { uri: stripProtocol(rawPlayUrl) },
    };
    const titleMaterial = {
        title: String(tm.title ?? ''),
        isDynamic: Boolean(tm.isDynamic),
        usedWordList: Array.isArray(tm.usedWordList) ? [...tm.usedWordList] : [],
        ...(tm.materialId || tm.materialID ? { materialID: String(tm.materialID ?? tm.materialId) } : {}),
        materialSceneType: tm.materialSceneType ?? 0,
    };
    return {
        creative: {
            ...(creative.id ? { id: String(creative.id) } : {}),
            videoMaterial,
            titleMaterial,
            imageMode: creative.imageMode ?? videoMaterial.imageMode,
        },
    };
}

/** 校验用户通过 --spec 提供的自定义创意对象结构。 */
export function validateSpecCreative(c, idx) {
    if (!isObject(c)) throw usageError(`spec.creatives[${idx}] must be an object`);
    if (!isObject(c.videoMaterial)) throw usageError(`spec.creatives[${idx}].videoMaterial must be an object`);
    if (!isObject(c.titleMaterial)) throw usageError(`spec.creatives[${idx}].titleMaterial must be an object`);
    const vm = c.videoMaterial;
    const tm = c.titleMaterial;
    if (typeof vm.videoId !== 'string' || vm.videoId === '') throw usageError(`spec.creatives[${idx}].videoMaterial.videoId is required`);
    if (typeof vm.awemeItemId !== 'string' || !DIGIT_ID.test(vm.awemeItemId)) throw usageError(`spec.creatives[${idx}].videoMaterial.awemeItemId must be a digit id`);
    if (!isObject(vm.coverImage) || typeof vm.coverImage.webUri !== 'string' || typeof vm.coverImage.webUrl !== 'string') {
        throw usageError(`spec.creatives[${idx}].videoMaterial.coverImage must carry webUri and webUrl`);
    }
    if (typeof tm.title !== 'string' || tm.title === '') throw usageError(`spec.creatives[${idx}].titleMaterial.title is required`);
    return c;
}

/** 一个值是否带着实际内容：非空字符串、非零数字、true、或者里面（递归）有这样的值。零值的壳不算。 */
function carriesContent(v, depth = 0) {
    if (depth > 8) return true;
    if (v === undefined || v === null || v === false || v === '') return false;
    if (typeof v === 'number') return v !== 0 && !Number.isNaN(v);
    if (Array.isArray(v)) return v.some((x) => carriesContent(x, depth + 1));
    if (isObject(v)) return Object.values(v).some((x) => carriesContent(x, depth + 1));
    return true;
}

/** 构造「直推直播间画面」的创意条目（对齐 3481 模块 48290：{ imageMode: 166, roomMaterial: { anchor: { ID } } }，不带创意 id / videoMaterial / titleMaterial）。 */
export function liveRoomCreative(awemeId) {
    return { imageMode: IMAGE_MODE_AWEME_LIVE_ROOM, roomMaterial: { anchor: { ID: String(awemeId) } } };
}

/** 一条创意的 roomMaterial 是否带着合法的抖音号 ID（anchor.ID | anchor.id）：零值的 roomMaterial: {} 不算。 */
export function hasRoomAnchor(c) {
    const anchor = isObject(c) && isObject(c.roomMaterial) ? c.roomMaterial.anchor : null;
    const id = isObject(anchor) ? (anchor.ID ?? anchor.id) : null;
    return (typeof id === 'string' || typeof id === 'number') && DIGIT_ID.test(String(id));
}

/**
 * 判断一条创意（adDetail 或请求体）是否为直推直播间画面条目：imageMode 166，或带合法抖音号的 roomMaterial 且没有 videoMaterial。
 * 短视频创意上零值的 roomMaterial: {} 不是直推画面。
 */
export function isLiveRoomCreative(c) {
    if (!isObject(c)) return false;
    if (Number(c.imageMode) === IMAGE_MODE_AWEME_LIVE_ROOM) return true;
    return hasRoomAnchor(c) && !isObject(c.videoMaterial);
}

/**
 * 判断计划详情（parseHeatingDetail 返回值或 adDetailInfo 原始对象）是否为「直推直播间画面」计划：
 * 对齐前端 creative_form.back2front（creativeType === 1 且 customCreative 含 imageMode === 166），
 * 同时兼容服务端在 customCreativeList 中返回直播间条目的情形。
 */
export function isLiveRoomHeatingDetail(detailOrInfo) {
    if (!isObject(detailOrInfo)) return false;
    const info = isObject(detailOrInfo.info) ? detailOrInfo.info : detailOrInfo;
    const creativeType = detailOrInfo.creativeType ?? info.creativeType;
    if (Number(creativeType) !== CREATIVE_TYPE_CUSTOM) return false;
    return [info.customCreative, info.customCreativeList, detailOrInfo.creatives]
        .some((list) => Array.isArray(list) && list.some((c) => isLiveRoomCreative(c)));
}

/** 从一组创意对象提取 awemeItemId 列表（用于预览与写后读回比对）。 */
export function creativeItemIds(creatives) {
    return (Array.isArray(creatives) ? creatives : [])
        .map((c) => c?.videoMaterial?.awemeItemId)
        .filter((id) => typeof id === 'string' && id !== '')
        .map(String);
}

/** 构造安全的平台提示文本（隐藏无关长数字）。 */
export function safePlatformMsg(msg, keepIds = []) {
    if (typeof msg !== 'string' || msg === '') return null;
    return safeText(msg, keepIds).slice(0, 240);
}
