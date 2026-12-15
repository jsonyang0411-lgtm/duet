// What the 千川 素材追投 commands share (heat-start; heat-tasks / heat-stop are built elsewhere): the requests of the plan table's 调控工具 → 「素材/人群追投」 of a 全域推广 · 推直播间 plan
// (AssistTaskScene MaterialHeat 2) and the reads around them. Not a command: it exports no `run`.
//
// EVIDENCE GRADE B throughout: everything below is read from the plan-table app's own front-end code — bundle store `qc/uni-pmc/static/js/`, "uni-pmc as served 2026-11-25" (runtime 1.1.8,
// build hash ed3bcee903931d78); citations are `<file> @<offset>`, character (UTF-16) offsets of that build. No request of this file has been seen on the wire and no answer of these endpoints
// has been captured; the answers are what the page's code reads.
//
// THE CELL AND ITS ROW. The 调控工具 column (InterfereTool, index~31.e7b95d8e.js module 838100 @26644) draws its cells only once the row is `isLoaded` (@27064) — and the plan table sets
// `isLoaded` only on the rows it REBUILDS from list-optional (the live table's loader, index~163.c2f58817.js module 825819: list-required with `needRequestOptional: true` @45364, then
// `$Lb({SessionID, ListAdsModules})` @45854 and `S=y(I,[...w,...T],!0)` @46254, `o.isLoaded=a` @44748). The modules it asks there (`m`, @40613) put the assist tasks on the row
// (InterfereTool 22, AssistTask 28, AssistTaskROI2Raise 29, AssistTaskGrabFirstScreen 34 for a 控成本 view; AssistTaskMaterialHeat 30 for a 控成本 live view only; the enum index~145.945322cf.js
// @21727). So the row the cell reads — `assistTaskInfoMap["2"]`, `aggregateCid`, `budget`, and `roomInfo` (from the answer's adRoomInfoMap) — is the LIST-OPTIONAL row; readHeatRow asks
// both requests as the page does (the table's own search by plan id) and reads the list-optional row. The cell (UniAssistTaskCell, index~35.544cbd67.js @40111): `{showStatus, reason,
// operation}` of `assistTaskInfoMap.2`; showStatus 2 (CanNot) → only a disabled 「创建」 with `reason` or 「当前状态暂不支持新建素材/人群追投」 (@40833, @40788); otherwise each of
// statistics/start/pause/finish/create whose `visible` is set; 「创建」 opens the modal only when `showStatus !== 2 && create.visible && create.editable` (@41240); the modal gets
// `primaryAdInfo` (module 920845, index~165.2d07fdb8.js @23943: adId = row.id, awemeId = row.roomInfo.id @24125, budget = row.budget / 1e5, marGoal) and, for a live plan,
// `materialList: [{ materialId: row.aggregateCid, … }]` (@41880) — the 直播间画面 material.
//
// THE CREATE. POST /ad/api/pmc/v1/uni-promotion/ad/create-uni-prom-assist-task (wrapper index~144.002a806f.js @58455), the plan table's request layer (the account in the query only).
// The body is the modal's submit `eX` (index~160.c061ef5c.js @23658): `{ MarGoal, PrimaryAID }` (@26405) and then the `format` of every field whose mounted component does not answer
// `visible()` with false (@23679), in the order of the state object `eV` (@21612): Scene, SmartBidType, <materials>, ExternalAction (+ DeepExternalAction), [EcpRoi2Goal], Budget, Bid,
// Duration, Name, Audience. For a live plan and scene 2 (each visibility read from its component):
//   Scene 2 (@24275, always) · SmartBidType (@24322) 7 放量追投 / 0 控成本追投 (visible for live + scene 2, index~28.12f9e809.js @66987; options @66263)
//   videos `Mids` and `VideoLegoMids` (the same ids, twice) or 直播间画面 `AggregateCids: [<row.aggregateCid>]` (@24373; the field is visible for scene 2, index~28 @17558)
//   ExternalAction: 控成本 only (index~28 @4644); 「直播间成交」 is value 169 (@5958) and its format is { ExternalAction: 169, DeepExternalAction: 0 } (index~160 @25037)
//   EcpRoi2Goal: 控成本 with a ROI goal only — not for 169 (index~27.9718cc4a.js @66520)
//   Budget ← yuan × 1e5 (@25722; visible always, index~27 @49860) · Bid ← yuan × 1e5 (@25664; 控成本 + 169 only, index~27 @45157) · Duration ← hours × 3600 (@25786; live: 放量 only,
//   index~27 @51507) · Name ← the text (@25855; visible here, index~28 @31133) · Audience: 控成本 only, and only when the account's flag `roi2_live_add_assist_audience` is true or the A/B value
//   `assist_show_audience.value` is 1 (index~8.440f3e74.js @6546, exposed @7202); its format returns {} for an empty value (index~160 @25890): a panel never confirmed sends no key.
// The answer (index~160 @26782-27500): success is `status_code === 0` (@26805) and NOTHING else is read (no task id); otherwise `data.failedReason[<materialId>].reason` marks failed videos (@27275)
// and the toast is the answer's `message`.
//
// THE PAGE'S VALIDATORS (index~160): budget `V` @16009 (required, ifP two decimals), `z` @16114 (budget − 100 < 0 → 「预算需大于100元」: 100 passes), `G` @17089 (放量: + `B` @16776, not above
// primaryAdInfo.budget 「不得超出全域投放预算，请正确填写」; 控成本: + `O` @16192 / `N` @16480 against the R1 limit below); bid `L` = D,S,A,C,E,R (@15073-15900: required, a number,
// ≥ 0.1, ≤ 10000, two decimals, ≤ budget, and with the flag `live_r2_assist_task_material_heat_quota` 5 × bid ≤ budget, @15292); duration `j` @17422 (0.5-24 in steps of 0.5); name
// `U` @19437 (= Z @18821 weight ≤ 50, H emoji, $ check-text, W isOrderNameExist — the rules boost-common.mjs implements); videos: at least one (@18553), at most 20 (`maxMaterialHeatVideoNum`
// @27878), and a video is selectable only when its `canMaterialHeat.enable` (the picker table, index~28 @25832; reason or 「该素材状态不支持追投」).
//
// UNITS: budget and bid yuan × 100000 (exact integers: parseYuan), duration hours × 3600 (exact: halves of an hour), remainders of the R1 limit in the same units.

import { DyError, usageError } from '../../errors.mjs';
import { beijingDate, objectField, readJson, rowsField } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { parseIdList } from '../../write-command.mjs';
import { checkTaskName, parseBoostDuration, readPost, unitsYuan } from './boost-common.mjs';
import { accountGet, accountQuery, mismatch } from './common.mjs';
import { BEHAVIORS, TIME_SCOPES } from './dict-fan-targets.mjs';
import { LIST_PATH, SEARCH_TYPES, liveBody, livePage, roomOf } from './live-common.mjs';
import { OVERALL_LIVE_OPTIONAL_MODULES, overallLiveBody, overallLivePage, readOverallLiveTotal } from './live-overall-common.mjs';
import { flagValue } from './overall-table.mjs';
import { parseYuan } from './plan-budget.mjs';

export const PATHS = Object.freeze({
    create: '/ad/api/pmc/v1/uni-promotion/ad/create-uni-prom-assist-task',
    listRequired: LIST_PATH,
    listOptional: '/ad/api/pmc/v1/uni-promotion/ad/list-optional',
    materialOptional: '/ad/api/pmc/v1/uni-promotion/material/list-optional',
    budgetLimit: '/ad/api/pmc/v1/uni-promotion/ad/get-assist-task-total-budget',
    suggestedBid: '/ad/api/creation/v1/delivery-strategy/get-suggested-bid',
    quota: '/ad/api/pmc/v1/uni-promotion/ad/check-common-quota',
    precheckFans: '/ad/api/promotion/agw/PrecheckRetargetFans',
    roiSuggestion: '/ad/api/creation/v1/roi2-goal/batch-get-suggestion',
    guestShops: '/ad/api/creation/v1/new-customer/get-shop-list-by-adv-id',
});

/** The front end's enums this tool uses (index~146 module 947692: AssistTaskScene MaterialHeat 2 @13867, ShowStatus CanNot 2 @14039, BizScene 5 @14272; index~145: SmartBidType @20498, ExternalAction 169 @23746). */
export const SCENE_HEAT = 2;
export const MAR_GOAL_LIVE = 2;
export const SMART_BID = Object.freeze({ nobid: 7, custom: 0 });
export const EXTERNAL_ACTION_DEAL = 169;
/** 净成交ROI 的深度转化目标（ExternalAction PurePayROI / DeepExternalAction NetOrderPay，枚举值 576；2026-12-04 页面真实建任务的请求体里就是它）。 */
export const DEEP_EXTERNAL_ACTION_NET_ROI = 576;
/** 新客定向 EcomGuestType（uni-pmc 2026-12-04 版 index~146 @module 947692：Unknown 0、NoBuyByShop 1、NoBuyByAwemeId 2、NoBuyByBrand 3）。只做了线上见过的店铺新客。 */
export const ECOM_GUEST_TYPE = Object.freeze({ none: 0, shop: 1 });
/** ROI 目标的页面范围（弹窗校验 q，index~161 @17663：0.01–100，最多两位小数）。 */
export const ROI_MIN = 0.01;
export const ROI_MAX = 100;
export const BIZ_SCENE_HEAT_QUOTA = 5;
export const SHOW_STATUS_CANNOT = 2;
export const UNITS_PER_YUAN = 100000;
export const BUDGET_MIN_UNITS = 100 * UNITS_PER_YUAN;
export const BID_MIN_UNITS = 10000; // 0.1 yuan
export const BID_MAX_UNITS = 10000 * UNITS_PER_YUAN;
export const MAX_VIDEOS = 20;
export const MAX_FAN_TARGETS = 30;
/** The account flags the modal reads (window.whiteList, from GET get-whitelist). */
export const FLAGS = Object.freeze({
    audience: 'roi2_live_add_assist_audience', quota: 'live_r2_assist_task_material_heat_quota',
    hitAssisTaskRisk: 'hitAssisTaskRisk', overallMarketing: 'inOverallMarketingWhiteList', liveCofunded: 'isHitLiveCofundedAdWhiteList', netRoi: 'uni_net_roi',
    aiSemiSupport: 'qc_aisemi_support', aiSemiGray: 'qc_aigc_semi_gray',
});
/** The age bands of the audience panel and the codes its back model sends (index~165 @49378). */
export const AGE_BANDS = Object.freeze({ '18-23': 2, '24-30': 3, '31-40': 4, '41-49': 5, '50+': 6 });
/** The gender options (index~167.5cca8b6f.js @120266: 不限 0, 男 1, 女 2; 0 sends no key, index~165 @49299). */
export const GENDERS = Object.freeze({ male: 1, female: 2 });
/** The fan behaviours of the panel (module 13700, index~165 @30863; the same twelve names as qianchuan dict-fan-targets) and the days of its time scope (15 / 30 / 60 → 1 / 2 / 3). */
export { BEHAVIORS as FAN_BEHAVIORS, TIME_SCOPES as FAN_DAYS };
/** The picker's request origin (index~28 @25493, `reqFrom`), sent in the query of the material list-optional read. */
export const VIDEO_PICKER_REQ_FROM = 'video-material-material-select-table';
/** The modules of the video picker's list-optional for a live plan's videos (index~143.5c5dc3fa.js `P` @30022; names = values, @37986). */
export const VIDEO_OPTIONAL_MODULES = Object.freeze([
    'material_heat_module', 'audit_info_module', 'video_suggest_module', 'block_info_module', 'repair_content_module', 'live_material_heat_operation_virtual_module',
    'assist_task_info_module', 'roi2_material_show_status', 'audit_suggest_module',
]);

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const kindOf = (v) => (v === undefined ? 'missing' : v === null ? 'null' : Array.isArray(v) ? 'a list' : typeof v === 'object' ? 'an object' : `a ${typeof v}`);
/** A platform text for a result: six or more digits in a row are hidden (an account id it may repeat), as the boost commands do. */
export const masked = (text) => String(text ?? '').replace(/\d{6,}/g, '<digits>');
/** Digits of 1/100000 yuan from text or a whole number (what an amount of these answers may be), else null. */
const unitsText = (v) => (typeof v === 'string' && /^\d{1,32}$/.test(v) ? v.replace(/^0+(?=\d)/, '') : Number.isSafeInteger(v) && v >= 0 ? String(v) : null);

// ---------------------------------------------------------------------------------------------------------------------------------
// What the operator gives (every check here comes before anything is opened)

const AUDIENCE_OPTIONS = ['gender', 'age', 'fan-accounts', 'fan-categories', 'fan-behaviors', 'fan-days', 'exclude-own-fans', 'new-customers', 'guest-shop'];

function oneOf(opts, name, values, what) {
    const v = opts[name];
    if (v === undefined || v === '') throw usageError(`--${name} is required: ${what} (${values.join(' | ')}); there is no default for what spends money differently`);
    if (!values.includes(v)) throw usageError(`--${name} must be ${values.join(' or ')} (got ${JSON.stringify(String(v).slice(0, 30))})`);
    return v;
}

/** The task's budget in yuan: plain digits, at most two decimals (ifP), at least 100 (`z`: 100 itself passes). */
export function parseHeatBudget(value, mode) {
    const kind = mode === 'nobid' ? 'the 调控总预算: a TOTAL budget, spent within --duration' : 'the 调控日预算: a DAILY budget, spent every day until the task is ended';
    if (value === undefined || value === '') throw usageError(`--budget is required: ${kind} (yuan, at least 100)`);
    const b = parseYuan(value, { label: '--budget', maxDecimals: 2 });
    if (b.units < BUDGET_MIN_UNITS) throw usageError('--budget is below 100 yuan: the page refuses it ("预算需大于100元"; 100 itself passes)');
    return b;
}

/**
 * The bid of 控成本 + 直播间成交 (元/成交) as the page's `L` judges it without a read: a number with at most two decimals, at least 0.1, at most 10000, and not above the budget.
 * The 5 × bid rule needs the account's flag and is applied after the flags are read (bidQuotaProblem).
 */
export function parseHeatBid(value, budget) {
    if (value === undefined || value === '') throw usageError('--bid is required with --goal deal: 我的出价, yuan per 成交 (0.1 to 10000, at most two decimals)');
    const bid = parseYuan(value, { label: '--bid', maxDecimals: 2 });
    if (bid.units < BID_MIN_UNITS) throw usageError('--bid is below 0.1 yuan (the page: "出价不能低于0.1元")');
    if (bid.units > BID_MAX_UNITS) throw usageError('--bid is above 10000 yuan (the page: "出价不能高于10,000元")');
    // The page's own comparison, `Number(e) > Number(t)` (index~160 @15292): both are texts of at most two decimals, so the float comparison is exact here.
    if (Number(bid.text) > Number(budget.text)) throw usageError(`--bid ${bid.text} is above --budget ${budget.text} (the page: "出价不能高于预算")`);
    return bid;
}

/**
 * The page's own test `5*Number(bid) > Number(budget)` (index~160 @15292, only with the flag live_r2_assist_task_material_heat_quota): evaluated as the page evaluates it, on the
 * same texts, so a budget of exactly five times the bid passes exactly where the page lets it pass. Null when it passes.
 */
export function bidQuotaProblem(bid, budget) {
    if (!(5 * Number(bid.text) > Number(budget.text))) return null;
    return `the budget ${budget.text} yuan is below 5 × the bid ${bid.text} yuan: with the account's flag ${FLAGS.quota} the page blocks it `
        + '("根据您的出价，当前预算过低，预算建议高于5倍出价，请提高预算或降低出价")';
}

function idList(opts, name, max) {
    if (opts[name] === undefined) return [];
    return parseIdList(opts[name], { name, max: 500 }).slice(0, max + 1);
}

/**
 * The audience options (控成本 only) as the panel would hold them: null when none is given (the panel was never opened: no Audience key). Region is always 不限 and 新客 always 不限 —
 * no option exists for them, so no shop or brand key is ever built.
 */
export function parseAudience(opts) {
    const given = AUDIENCE_OPTIONS.filter((k) => opts[k] !== undefined && opts[k] !== false);
    if (given.length === 0) return null;
    let gender = null;
    if (opts.gender !== undefined) {
        if (!Object.hasOwn(GENDERS, opts.gender)) throw usageError(`--gender must be male or female (got ${JSON.stringify(String(opts.gender).slice(0, 20))}); leave it out for 不限`);
        gender = GENDERS[opts.gender];
    }
    let age = null;
    if (opts.age !== undefined) {
        const bands = String(opts.age).split(',').map((s) => s.trim()).filter(Boolean);
        if (bands.length === 0) throw usageError('--age needs at least one band (leave it out for 不限)');
        for (const b of bands) if (!Object.hasOwn(AGE_BANDS, b)) throw usageError(`--age: "${b.slice(0, 20)}" is not a band of the panel`, `The bands: ${Object.keys(AGE_BANDS).join(', ')}.`);
        if (new Set(bands).size !== bands.length) throw usageError('--age names the same band twice');
        // the page's back model sorts the codes (index~165 @49378: `.sort((e,t)=>e-t)`)
        age = bands.map((b) => AGE_BANDS[b]).sort((a, b) => a - b);
    }
    const accounts = idList(opts, 'fan-accounts', MAX_FAN_TARGETS);
    const categories = idList(opts, 'fan-categories', MAX_FAN_TARGETS);
    const fansGiven = accounts.length + categories.length > 0;
    let fans = null;
    if (!fansGiven && (opts['fan-behaviors'] !== undefined || opts['fan-days'] !== undefined)) {
        throw usageError('--fan-behaviors and --fan-days go with --fan-accounts and / or --fan-categories (the 抖音达人 targeting); without accounts or categories it is 不限');
    }
    if (fansGiven) {
        if (accounts.length + categories.length > MAX_FAN_TARGETS) {
            throw usageError(`--fan-accounts and --fan-categories name ${accounts.length + categories.length} targets: at most ${MAX_FAN_TARGETS} together (the panel: "抖音粉丝定向类目与账号最多不超过30个")`);
        }
        const seen = new Set(accounts);
        if (categories.some((c) => seen.has(c))) throw usageError('an id is named both as a fan account and as a fan category');
        if (opts['fan-behaviors'] === undefined || opts['fan-behaviors'] === '') {
            throw usageError('--fan-behaviors is required with fan accounts or categories (the panel: "请至少选择一个达人场景")', `The names: ${Object.keys(BEHAVIORS).join(', ')}.`);
        }
        const names = String(opts['fan-behaviors']).split(',').map((s) => s.trim()).filter(Boolean);
        if (names.length === 0) throw usageError('--fan-behaviors needs at least one name (the panel: "请至少选择一个达人场景")');
        for (const n of names) if (!Object.hasOwn(BEHAVIORS, n)) throw usageError(`--fan-behaviors: "${n.slice(0, 40)}" is not a behaviour of the panel`, `The names: ${Object.keys(BEHAVIORS).join(', ')}.`);
        if (new Set(names).size !== names.length) throw usageError('--fan-behaviors names the same behaviour twice');
        // Sent in ascending code order: the panel keeps the boxes in the order they were ticked, which a command line cannot reproduce (index~165 @34271 maps them as held).
        const behaviors = names.map((n) => BEHAVIORS[n]).sort((a, b) => a - b);
        const followOnly = behaviors.length === 1 && behaviors[0] === BEHAVIORS.FOLLOWED_USER;
        let days = opts['fan-days'];
        if (days === undefined) {
            if (!followOnly) throw usageError('--fan-days is required with fan accounts or categories: 15, 30 or 60 (the panel\'s 近15天 / 近30天 / 近60天)');
            days = '15';
        }
        if (!Object.hasOwn(TIME_SCOPES, String(days))) throw usageError(`--fan-days must be 15, 30 or 60 (got ${JSON.stringify(String(days).slice(0, 10))})`);
        // With 关注 alone the page always sends 15 days (index~165 @34271: `1===e.length&&e.includes("FOLLOWED_USER")?{awemeFanTimeScope:1}`): another value would not be what is sent.
        if (followOnly && String(days) !== '15') throw usageError('--fan-days must be 15 when FOLLOWED_USER is the only behaviour: the page then always sends 15 days');
        fans = { categories, accounts, behaviors, days: Number(days), timeScope: TIME_SCOPES[String(days)] };
    }
    let newCustomers = null;
    let guestShop = null;
    if (opts['new-customers'] !== undefined) {
        if (opts['new-customers'] === 'brand' || opts['new-customers'] === 'aweme') {
            throw usageError(`--new-customers ${opts['new-customers']} is not built: only 店铺新客 (shop) has been seen in a real create (2026-12-04); 品牌新客 / 抖音号新客 have not`);
        }
        if (opts['new-customers'] !== 'shop') throw usageError(`--new-customers must be shop (店铺新客; got ${JSON.stringify(String(opts['new-customers']).slice(0, 20))}); leave it out for 不限`);
        newCustomers = 'shop';
    }
    if (opts['guest-shop'] !== undefined) {
        if (newCustomers !== 'shop') throw usageError('--guest-shop goes with --new-customers shop only (the shop whose 新客 are targeted)');
        [guestShop] = parseIdList(opts['guest-shop'], { name: 'guest-shop', max: 1 });
    }
    return { gender, age, fans, excludeOwnFans: opts['exclude-own-fans'] === true, newCustomers, guestShop, given };
}

/** --roi：净成交ROI 目标，照页面校验 q（index~161 @17663）：必填、数字、最多两位小数、0.01–100。返回 { text, number }。 */
export function parseHeatRoi(value) {
    if (value === undefined || value === '') throw usageError('--roi is required with --goal net-roi: the 净成交ROI 目标 (0.01 to 100, at most two decimals; the page: "请输入期望的ROI目标")');
    const text = String(value);
    if (!/^\d+(\.\d{1,2})?$/.test(text)) throw usageError(`--roi must be plain digits with at most two decimals (got ${JSON.stringify(text.slice(0, 20))}; the page: "支持范围: 0.01-100，最多两位小数")`);
    const number = Number(text);
    if (number < ROI_MIN || number > ROI_MAX) throw usageError(`--roi ${text} is outside 0.01 to 100 (the page: "支持范围: 0.01-100，最多两位小数")`);
    return { text: String(number), number };
}

/**
 * Every argument, checked as the page's validators would check it, before anything is opened. `--mode` and, for custom, `--goal` are required: what spends money differently has no
 * default. --goal roi is refused: which ROI variant an account gets (支付ROI 10326 without DeepExternalAction, or 净成交 / 综合营销 576) depends on flags nothing has shown on the wire.
 */
export function parseHeatArgs(opts) {
    if (opts.id === undefined || opts.id === '') throw usageError('--id is required: the 推直播间 plan (the "id" of a row of qianchuan uni-live-campaigns)');
    const [id] = parseIdList(opts.id, { name: 'id', max: 1 });
    const mode = oneOf(opts, 'mode', ['nobid', 'custom'], 'the 追投方式 — nobid 放量追投 (a total budget within a duration) or custom 控成本追投 (a daily budget and a bid)');
    let goal = null;
    if (mode === 'custom') {
        if (opts.goal === 'roi') {
            throw usageError('--goal roi is ambiguous: use --goal net-roi (净成交ROI, ExternalAction 169 + DeepExternalAction 576 + EcpRoi2Goal — seen in a real create on 2026-12-04); 支付ROI is not built',
                'The page\'s 支付ROI variant sends ExternalAction 169 without DeepExternalAction (uni-pmc index~161 @25171); no such create has been seen.');
        }
        goal = oneOf(opts, 'goal', ['deal', 'net-roi'], 'the 优化目标 of 控成本追投 — deal 直播间成交 (a bid per order) or net-roi 净成交ROI (an ROI goal, no bid)');
    } else if (opts.goal !== undefined) {
        throw usageError('--goal goes with --mode custom only: 放量追投 has no 优化目标 (the page shows the field for 控成本追投 only)');
    }
    if (goal !== 'net-roi' && opts.roi !== undefined) throw usageError('--roi goes with --mode custom --goal net-roi only (the 净成交ROI 目标)');
    const material = oneOf(opts, 'material', ['live', 'video'], 'what is boosted — live 直播间画面 (the plan\'s live-room picture) or video (videos given with --videos)');
    let videos = [];
    if (material === 'video') {
        if (opts.videos === undefined || opts.videos === '') throw usageError('--videos is required with --material video: 1 to 20 video ids (the page: "请选择要追投的素材")');
        const all = parseIdList(opts.videos, { name: 'videos', max: 1000 });
        if (all.length > MAX_VIDEOS) throw usageError(`--videos names ${all.length} videos: at most ${MAX_VIDEOS} (the page: "当前追投视频数已达上限，最大数量20个")`);
        videos = all;
    } else if (opts.videos !== undefined) {
        throw usageError('--videos goes with --material video only (--material live boosts the plan\'s live-room picture)');
    }
    const budget = parseHeatBudget(opts.budget, mode);
    let duration = null;
    let bid = null;
    let roi = null;
    if (mode === 'nobid') {
        if (opts.bid !== undefined) throw usageError('--bid goes with --mode custom --goal deal only: 放量追投 has no bid');
        duration = parseBoostDuration(opts.duration);
    } else {
        if (opts.duration !== undefined) throw usageError('--duration goes with --mode nobid only: 控成本追投 has no duration — its budget is a DAILY budget and the task runs until it is ended');
        if (goal === 'net-roi') {
            if (opts.bid !== undefined) throw usageError('--bid goes with --goal deal only: a 净成交ROI task has an ROI goal (--roi) and no bid (the page sends no Bid for it)');
            roi = parseHeatRoi(opts.roi);
        } else bid = parseHeatBid(opts.bid, budget);
    }
    if (opts.name === undefined) throw usageError('--name is required: the task\'s name (the page pre-fills 「<date>_素材追投_<time>」; this tool wants it given)');
    const name = checkTaskName(opts.name);
    const audience = parseAudience(opts);
    if (audience !== null && mode !== 'custom') {
        throw usageError(`${audience.given.map((k) => `--${k}`).join(', ')}: the audience (定向人群) goes with --mode custom only — the page shows the field for 控成本追投 only (uni-pmc index~8 @6546)`);
    }
    return { id, mode, goal, material, videos, budget, duration, bid, roi, name, audience };
}

// ---------------------------------------------------------------------------------------------------------------------------------
// The audience as the page builds it

/** The page's `$` (module 296537, index~165 @45635): the FIRST letter of each top-level key upper-cased; inner keys and values unchanged. */
export function capitalised(obj) {
    const out = {};
    for (const [k, v] of Object.entries(obj)) out[k ? k.slice(0, 1).toUpperCase() + k.slice(1) : k] = v;
    return out;
}

/**
 * The panel's back model `getAudienceBeModel` (module 55085, index~165 @38407) for what this tool offers, keys in its order: the area of 不限 (`h.front2back` @47476: district "all",
 * qcLimitedRegion 1 — electricFenceRegion is deleted), gender (absent for 不限), age (absent for 不限), the 抖音达人 keys (module 65636 front2back @34271: categories, accounts, behaviours,
 * time scope), ecomGuestType 0 (新客 不限: no guestShopId / guestBrandId), filterOwnAweme 0 or 1. `cAn` (index~146 @32980) drops undefined keys: what is absent here is not sent.
 */
export function audienceBackModel(a) {
    const m = { district: 'all', qcLimitedRegion: 1 };
    if (a.gender !== null) m.gender = a.gender;
    if (a.age !== null) m.age = [...a.age];
    if (a.fans !== null) {
        m.awemeFanCategories = [...a.fans.categories];
        m.awemeFanAccounts = [...a.fans.accounts];
        m.awemeFanBehaviors = [...a.fans.behaviors];
        m.awemeFanTimeScope = a.fans.behaviors.length === 1 && a.fans.behaviors[0] === BEHAVIORS.FOLLOWED_USER ? TIME_SCOPES[15] : a.fans.timeScope;
    }
    m.ecomGuestType = a.newCustomers === 'shop' ? ECOM_GUEST_TYPE.shop : ECOM_GUEST_TYPE.none;
    // guestShopId only for 店铺新客 (index~166 @44975: `guestShopId: o===NoBuyByShop ? s : void 0`, then cAn drops undefined)
    if (a.newCustomers === 'shop') {
        if (typeof a.guestShopId !== 'string' || !/^[1-9]\d{0,31}$/.test(a.guestShopId)) throw new TypeError('audienceBackModel: 店铺新客 needs the chosen shop id (guestShopId)');
        m.guestShopId = a.guestShopId;
    }
    m.filterOwnAweme = a.excludeOwnFans ? 1 : 0;
    return m;
}

/**
 * The create body's `Audience` (the modal's format, index~160 @26098-26400; 2026-12-04 版 index~161 @25890): the back model without filterOwnAweme and without the guest ids, plus
 * `ownAwemeNumber: primaryAdInfo.awemeId` at the end when filterOwnAweme is 1 (@26325), capitalised. The shop of 店铺新客 goes to the TOP of the body as GuestShopID (guestShopOf).
 */
export function audienceForBody(back, awemeId) {
    const { filterOwnAweme, guestShopId, guestBrandId, ...rest } = back;
    void guestShopId; void guestBrandId;
    if (filterOwnAweme === 1) rest.ownAwemeNumber = awemeId;
    return capitalised(rest);
}

/** 店铺新客的店铺：弹窗在 Create 时把它放在请求体顶层 `GuestShopID`（index~161 @25890：`ecomGuestType===NoBuyByShop&&l&&(v.GuestShopID=l)`），排在 Audience 之前。没有则 null。 */
export const guestShopOf = (back) => (back !== null && back.ecomGuestType === ECOM_GUEST_TYPE.shop && typeof back.guestShopId === 'string' ? back.guestShopId : null);

/** What the panel's confirm hands PrecheckRetargetFans: the capitalised back model, as it is (index~8 @27951: `getFilterAwemeAccounts($(await E()))`; FilterOwnAweme included). */
export const audienceForPrecheck = (back) => capitalised(back);

// ---------------------------------------------------------------------------------------------------------------------------------
// The create body

/**
 * The body of create-uni-prom-assist-task for scene 2 on a live plan, in the page's key order (see the header). `aggregateCid` is the row's value AS THE PLATFORM SENT IT (text, or a
 * safe whole number: then a JSON number, as the page would send it); `videos` are texts; `audience` is the capitalised object or null (no key).
 */
export function createBody({ planId, mode, goal = mode === 'custom' ? 'deal' : null, material, aggregateCid = null, videos = [], budgetUnits, bidUnits = null, roi = null, durationSeconds = null, name, guestShopId = null, audience = null }) {
    if (typeof planId !== 'string' || !/^[1-9]\d{0,31}$/.test(planId)) throw new TypeError('createBody: planId must be an id as text');
    if (!Object.hasOwn(SMART_BID, mode)) throw new TypeError('createBody: mode is nobid or custom');
    if (!Number.isSafeInteger(budgetUnits) || budgetUnits <= 0) throw new TypeError('createBody: budgetUnits must be a whole number above 0');
    if (typeof name !== 'string' || name === '') throw new TypeError('createBody: name must be text');
    const body = { MarGoal: MAR_GOAL_LIVE, PrimaryAID: planId, Scene: SCENE_HEAT, SmartBidType: SMART_BID[mode] };
    if (material === 'video') {
        if (!Array.isArray(videos) || videos.length < 1 || videos.length > MAX_VIDEOS || videos.some((v) => typeof v !== 'string' || !/^[1-9]\d{0,31}$/.test(v))) throw new TypeError('createBody: 1 to 20 video ids as text');
        body.Mids = [...videos];
        body.VideoLegoMids = [...videos];
    } else if (material === 'live') {
        const ok = (typeof aggregateCid === 'string' && /^[1-9]\d{0,31}$/.test(aggregateCid)) || (Number.isSafeInteger(aggregateCid) && aggregateCid > 0);
        if (!ok) throw new TypeError('createBody: aggregateCid must be the row\'s id (text, or a safe whole number)');
        body.AggregateCids = [aggregateCid];
    } else throw new TypeError('createBody: material is live or video');
    if (mode === 'custom' && goal === 'net-roi') {
        // 净成交ROI（2026-12-04 页面真实创建：ExternalAction 169, DeepExternalAction 576, EcpRoi2Goal <数字>，没有 Bid）
        if (typeof roi !== 'number' || !(roi >= ROI_MIN && roi <= ROI_MAX)) throw new TypeError('createBody: a net-roi task needs roi (0.01 to 100)');
        if (bidUnits !== null) throw new TypeError('createBody: a net-roi task has no bid');
        body.ExternalAction = EXTERNAL_ACTION_DEAL;
        body.DeepExternalAction = DEEP_EXTERNAL_ACTION_NET_ROI;
        body.EcpRoi2Goal = roi;
    } else if (mode === 'custom') {
        if (goal !== 'deal') throw new TypeError('createBody: goal is deal or net-roi');
        if (!Number.isSafeInteger(bidUnits) || bidUnits <= 0) throw new TypeError('createBody: a custom task needs bidUnits');
        body.ExternalAction = EXTERNAL_ACTION_DEAL;
        body.DeepExternalAction = 0;
    }
    body.Budget = budgetUnits;
    if (mode === 'custom' && goal === 'deal') body.Bid = bidUnits;
    if (mode === 'nobid') {
        if (!Number.isSafeInteger(durationSeconds) || durationSeconds <= 0) throw new TypeError('createBody: a nobid task needs durationSeconds');
        if (audience !== null) throw new TypeError('createBody: a nobid task has no audience');
        body.Duration = durationSeconds;
    }
    body.Name = name;
    if (guestShopId !== null) {
        if (audience === null || typeof guestShopId !== 'string' || !/^[1-9]\d{0,31}$/.test(guestShopId)) throw new TypeError('createBody: GuestShopID goes with an Audience of 店铺新客, as an id in text');
        body.GuestShopID = guestShopId;
    }
    if (audience !== null) body.Audience = audience;
    return body;
}

// ---------------------------------------------------------------------------------------------------------------------------------
// The plan's row (list-required → list-optional, as the plan table builds the row its cell reads)

/**
 * The list-optional modules the live table asks for a view of `smartBidType` (index~163 `m` @40613), from the account's flags: InterfereTool 22; for 控成本 AssistTask 28 (unless
 * hitAssisTaskRisk), AssistTaskROI2Raise 29, AssistTaskGrabFirstScreen 34; PureBlockHitGray 50; the live list (AdHintType 9, OwnerCopyMaterial 17, UniPromActivity 18, Roi2BrotherAdInfo 25,
 * RepairContent 37, UniPromShowMaterial 38, RebateRedPacket 40, PureOrderPayActivity 42, RefundUpgradeActivity 43, LivePlan 24, AdRecordCreatorInfo 41, HitShowOfflineBudgetGuide 54,
 * UniPromDisableText 55, + UpgradeOverAllRoi 52 with inOverallMarketingWhiteList); AwemeUserCofundedAd 57 (isHitLiveCofundedAdWhiteList, true when the map does not hold it: `?? !0`);
 * for 控成本 LiveRoi2TcEffectiveDelivery 32, ProductDiagnose 35, PureOrderPayAuthorHitGray 46 (uni_net_roi), AssistTaskMaterialHeat 30; Roi2NoBidCompensate 33 for 放量,
 * UniPromCompensate 21 and Roi2TcSuggestedRoi2Goal 36 for 控成本; AiSemiMaterial 56 with qc_aisemi_support or qc_aigc_semi_gray — the page also adds it when the A/B value
 * `ai_semi_material.value` is 1, which this tool cannot read (taken as not 1: the module carries AI material data, nothing the create reads).
 */
export function liveOptionalModules(smartBidType, flags) {
    const on = (name) => flagValue(flags, name) === true;
    const custom = smartBidType === SMART_BID.custom;
    const s = [22];
    if (custom) { if (!on(FLAGS.hitAssisTaskRisk)) s.push(28); s.push(29, 34); }
    s.push(50);
    s.push(9, 17, 18, 25, 37, 38, 40, 42, 43, 24, 41, 54, 55);
    if (on(FLAGS.overallMarketing)) s.push(52);
    if (flagValue(flags, FLAGS.liveCofunded) ?? true) s.push(57);
    if (custom) { s.push(32, 35); if (on(FLAGS.netRoi)) s.push(46); s.push(30); }
    if (smartBidType === SMART_BID.nobid) s.push(33); else if (custom) s.push(21);
    if (custom) s.push(36);
    if (on(FLAGS.aiSemiSupport) || on(FLAGS.aiSemiGray)) s.push(56);
    return s;
}

function flagOf(op, where, what) {
    if (op === undefined || op === null) return null;
    if (!isObject(op)) throw mismatch(what, `${where} is ${kindOf(op)}, not an object`);
    for (const f of ['visible', 'editable']) if (op[f] !== undefined && op[f] !== null && typeof op[f] !== 'boolean') throw mismatch(what, `${where}.${f} is ${kindOf(op[f])}, not true/false`);
    if (op.reason !== undefined && op.reason !== null && typeof op.reason !== 'string') throw mismatch(what, `${where}.reason is ${kindOf(op.reason)}, not text`);
    return { visible: op.visible ?? null, editable: op.editable ?? null, reason: typeof op.reason === 'string' && op.reason !== '' ? masked(op.reason) : null };
}

/**
 * The row's `assistTaskInfoMap[<scene>]` as the cell reads it — scene 2 (素材追投) unless the caller names another (boost-start reads scene 1, 一键调速, from the same row): `state` 'absent' (no map),
 * 'no-entry' (no key of the scene), 'list' (the entry is a list: the Vue cell reads no field of it — the React rewrite, qc-pmc async/394.749c94db12.js @68704, takes the first element; not
 * built), or 'entry' with `showStatus` (a whole number or null), `reason` and `create` ({ visible, editable, reason } or null). The cell is one component for both scenes (index~35 @40914:
 * `assistTaskInfoMap.${scene}`).
 */
export function heatEntryOf(map, what, scene = SCENE_HEAT) {
    const k = String(scene);
    if (map === undefined || map === null) return { state: 'absent', showStatus: null, reason: null, create: null };
    if (!isObject(map)) throw mismatch(what, `"assistTaskInfoMap" is ${kindOf(map)}, not an object`);
    if (!Object.hasOwn(map, k)) return { state: 'no-entry', showStatus: null, reason: null, create: null, scenes: Object.keys(map).filter((x) => /^\d{1,3}$/.test(x)).sort() };
    const e = map[k];
    if (Array.isArray(e)) return { state: 'list', length: e.length, showStatus: null, reason: null, create: null };
    if (!isObject(e)) throw mismatch(what, `"assistTaskInfoMap.${k}" is ${kindOf(e)}, not an object`);
    if (e.showStatus !== undefined && e.showStatus !== null && !Number.isSafeInteger(e.showStatus)) throw mismatch(what, `"assistTaskInfoMap.${k}.showStatus" is ${kindOf(e.showStatus)}, not a whole number`);
    if (e.reason !== undefined && e.reason !== null && typeof e.reason !== 'string') throw mismatch(what, `"assistTaskInfoMap.${k}.reason" is ${kindOf(e.reason)}, not text`);
    if (e.operation !== undefined && e.operation !== null && !isObject(e.operation)) throw mismatch(what, `"assistTaskInfoMap.${k}.operation" is ${kindOf(e.operation)}, not an object`);
    return {
        state: 'entry', showStatus: e.showStatus ?? null, reason: typeof e.reason === 'string' && e.reason !== '' ? masked(e.reason) : null,
        create: flagOf(e.operation?.create, `"assistTaskInfoMap.${k}.operation.create"`, what),
        operations: isObject(e.operation) ? Object.keys(e.operation).filter((x) => ['statistics', 'start', 'pause', 'finish', 'create', 'edit', 'delete'].includes(x)) : [],
    };
}

/**
 * The words of createGate per scene: the tool's name, the cell's name (index~35 @40606-40788: 「一键调速」 for a live ROI2Raise cell, 「素材/人群追投」 for live material heat), the cell's own text
 * for a CanNot entry without a reason, and which list-optional module puts the entry on the row (index~163 `m` @40613: AssistTaskROI2Raise 29 @41610 and AssistTaskMaterialHeat 30 are asked for a
 * 控成本 view only).
 */
const GATE_WORDS = Object.freeze({
    2: { tool: '素材追投', cell: '素材/人群追投', cannot: '当前状态暂不支持新建素材/人群追投', listCite: 'uni-pmc index~35 @40833', module: 'the page asks the AssistTaskMaterialHeat module for a 控成本 view only (index~163 @40613)' },
    1: {
        tool: '一键调速', cell: '一键调速', cannot: '仅在投放中状态下支持开启一键调速', listCite: 'uni-pmc index~35 @40914',
        module: 'the page asks the AssistTaskROI2Raise module (29) for a 控成本 view only (index~163 @41610): a 放量 plan\'s row carries no such entry, so the page shows no 「创建」 there',
    },
});

/** Why the cell offers no 「创建」 for this entry (a BLOCK: the page's own cell reads exactly this field), or null when it does (index~35 @40833 / @41240). `scene` names the entry's scene (2 unless given). */
export function createGate(entry, scene = SCENE_HEAT) {
    const w = GATE_WORDS[scene];
    if (w === undefined) throw new TypeError(`createGate: no words for scene ${scene}`);
    if (entry.state === 'absent' || entry.state === 'no-entry') {
        return `the plan's row carries no ${w.tool} entry (assistTaskInfoMap["${scene}"]${entry.state === 'absent' ? ': the row has no assistTaskInfoMap at all' : ''}), so the plan table's ${w.cell} cell offers no 「创建」 `
            + `(it lists only the operations the entry names; ${w.listCite}) — ${w.module}`;
    }
    if (entry.state === 'list') {
        return `the plan's row carries assistTaskInfoMap["${scene}"] as a list (${entry.length} entries): the plan table's cell reads its showStatus and operations as those of an object, so it offers no 「创建」 (this tool does not pick an element)`;
    }
    if (entry.showStatus === SHOW_STATUS_CANNOT) return `the platform says no ${w.tool} task can be created on this plan now (showStatus 2, CanNot): ${entry.reason ?? w.cannot}`;
    const c = entry.create;
    if (c !== null && c.visible === true && c.editable === true) return null;
    const state = c === null ? 'not stated (the entry carries no operation.create)' : `visible ${c.visible}, editable ${c.editable}`;
    return `the plan table's 「创建」 of ${w.tool} is not offered for this plan (operation.create: ${state}${c?.reason ? `; the platform's reason: ${c.reason}` : ''}); the cell opens the create only when it is visible and editable (uni-pmc index~35 @41240)`;
}

/** The row's `aggregateCid` (the 直播间画面 material, index~35 @41880) as the platform sent it: { value } for text of digits or a safe whole number, else { problem }. */
export function aggregateCidOf(row) {
    const v = row?.aggregateCid;
    if (v === undefined || v === null || v === '') return { value: null, problem: 'the plan\'s row carries no aggregateCid, which the page sends as the 直播间画面 material (AggregateCids: [row.aggregateCid], uni-pmc index~35 @41880)' };
    if (typeof v === 'string') return /^[1-9]\d{0,31}$/.test(v) ? { value: v, problem: null } : { value: null, problem: 'the row\'s aggregateCid is text that is not an id' };
    if (typeof v === 'number' && Number.isSafeInteger(v) && v > 0) return { value: v, problem: null };
    if (typeof v === 'number') return { value: null, problem: 'the row\'s aggregateCid is a JSON number above 2^53 (or not a whole number): reading the answer rounded it, so the id held is not the platform\'s' };
    return { value: null, problem: `the row's aggregateCid is ${kindOf(v)}, not an id` };
}

/**
 * The plan's row as the plan table's cell reads it: the table's search by plan id in the live view of the plan's bid type (live-common.mjs liveBody, with needRequestOptional true as the
 * table sends it), then list-optional with that answer's sessionId and the table's modules; the row is list-optional's. A business refusal of list-optional is `optionalError` (the table
 * then shows a placeholder in the 调控工具 column: no cell); losing the page, a wall, a login problem and an answer of another shape are thrown. `entry` is the row's assistTaskInfoMap entry of
 * `scene` (2, 素材追投, unless the caller names another: boost-start asks scene 1); the requests are the same whatever the scene — the modules are the table's own list for the view
 * (liveOptionalModules), which holds AssistTaskROI2Raise 29 and AssistTaskMaterialHeat 30 for a 控成本 view and neither for a 放量 one.
 * @returns {Promise<{found: boolean, sessionId: string|null, optionalError: string|null, row: object|null, aweme: object|null, entry: object|null, modules: number[]|null}>}
 */
export async function readHeatRow(t, account, planId, { smartBidType, flags, day = beijingDate(0), scene = SCENE_HEAT, overall = false }) {
    if (overall) return readOverallHeatRow(t, account, planId, { day, scene });
    const site = SITES.qianchuan;
    const what = `推直播间计划 ${planId}`;
    const body = { ...liveBody({ aavid: account.aavid, smartBidType, start: day, end: day, page: 1, pageSize: 10, search: planId, searchType: SEARCH_TYPES.ad }), needRequestOptional: true };
    const json = await readJson(t, site, buildRequest({ site, path: PATHS.listRequired, method: 'POST', query: accountQuery(account), body }), { what });
    const page = livePage(json, what, { smartBidType });
    const hits = page.rows.filter((r) => r.ad.id === planId);
    if (hits.length > 1) throw mismatch(what, `the search answered ${hits.length} rows carrying this plan's id`);
    const none = { sessionId: null, optionalError: null, row: null, aweme: null, entry: null, modules: null };
    if (hits.length === 0) return { found: false, ...none };
    const sessionId = json.data.sessionId;
    if (typeof sessionId !== 'string' || sessionId === '') return { found: true, ...none, optionalError: 'list-required answered no sessionId, so list-optional (asked with it) could not be asked' };
    const modules = liveOptionalModules(smartBidType, flags);
    const owhat = `${what} list-optional`;
    let opt;
    try {
        opt = await readJson(t, site, buildRequest({
            site, path: PATHS.listOptional, method: 'POST', query: accountQuery(account), body: { _origin_ajax_: 1, SessionID: sessionId, ListAdsModules: modules, aavid: account.aavid },
        }), { what: owhat });
    } catch (err) {
        if (err instanceof DyError && err.code === 'PLATFORM_ERROR') return { found: true, ...none, sessionId, modules, optionalError: masked(err.message) };
        throw err;
    }
    const data = objectField(opt, 'data', owhat);
    const ads = rowsField(data, 'adInfos', owhat, { id: 'id' });
    const mine = ads.filter((ad) => isObject(ad) && (ad.id === planId || (Number.isSafeInteger(ad.id) && String(ad.id) === planId)));
    if (mine.length > 1) throw mismatch(owhat, `the answer holds ${mine.length} rows carrying this plan's id`);
    if (mine.length === 0) return { found: true, ...none, sessionId, modules, optionalError: 'list-optional answered no row for this plan' };
    const row = mine[0];
    const rooms = data.adRoomInfoMap;
    if (rooms !== undefined && rooms !== null && !isObject(rooms)) throw mismatch(owhat, `"adRoomInfoMap" is ${kindOf(rooms)}, not an object`);
    // The table rebuilds `roomInfo` from THIS answer's adRoomInfoMap (the UserInfo handler runs over list-optional's answer, index~163 @43506): no map, no 抖音号.
    const aweme = isObject(rooms) ? roomOf(rooms, planId, owhat).aweme : null;
    return { found: true, sessionId, optionalError: null, row, aweme, entry: heatEntryOf(row.assistTaskInfoMap, owhat, scene), modules };
}

/** 乘方推直播间表的行最多翻几页去找计划（页大小 10，与页面一致）。 */
const OVERALL_ROW_PAGES = 10;
const OVERALL_ROW_PAGE_SIZE = 10;

/**
 * 乘方推直播间计划（adlabScene 1）的表格行：调控工具列在乘方表（/overall-prom 推直播间视图）里，创建标志、aggregateCid 与抖音号来自该表的 list-optional。
 * 2026-12-15 实抓（证据 cap-overall-live-list.json）：list-required 带 NeedRequestOptional true 返回 sessionId，随后 list-optional { SessionId, SessionID, ListAdsModules: [22 个模块] }
 * （不带 _origin_ajax_ 与 aavid），应答行带 assistTaskInfoMap（"1" 一键调速 / "2" 素材追投 / "3" 搜索抢首屏，各自 operation.create）、aggregateCid，adRoomInfoMap 给抖音号。
 * 乘方表没有搜索（未抓），按 create_time 倒序逐页找这一行；返回值与 readHeatRow 相同。
 */
async function readOverallHeatRow(t, account, planId, { day, scene }) {
    const site = SITES.qianchuan;
    const what = `乘方推直播间计划 ${planId}`;
    const none = { sessionId: null, optionalError: null, row: null, aweme: null, entry: null, modules: null };
    const total = await readOverallLiveTotal(t, site, account, { label: what, start: day, end: day });
    let hit = null;
    let sessionId = null;
    for (let page = 1, seen = 0; page <= OVERALL_ROW_PAGES && seen < total; page += 1) {
        const json = await readJson(t, site, buildRequest({
            site, path: PATHS.listRequired, method: 'POST', query: accountQuery(account), body: overallLiveBody({ start: day, end: day, page, pageSize: OVERALL_ROW_PAGE_SIZE }),
        }), { what: `${what} page ${page}` });
        const answer = overallLivePage(json, `${what} page ${page}`, { total });
        const hits = answer.rows.filter((r) => r.ad.id === planId);
        if (hits.length > 1) throw mismatch(what, `the 乘方 table answered ${hits.length} rows carrying this plan's id`);
        if (hits.length === 1) { hit = hits[0]; sessionId = json.data.sessionId; break; }
        seen += answer.rows.length;
        if (answer.rows.length < OVERALL_ROW_PAGE_SIZE) break;
    }
    if (hit === null) return { found: false, ...none };
    if (typeof sessionId !== 'string' || sessionId === '') return { found: true, ...none, optionalError: 'list-required answered no sessionId, so list-optional (asked with it) could not be asked' };
    const modules = [...OVERALL_LIVE_OPTIONAL_MODULES];
    const owhat = `${what} list-optional`;
    let opt;
    try {
        opt = await readJson(t, site, buildRequest({
            site, path: PATHS.listOptional, method: 'POST', query: accountQuery(account), body: { SessionId: sessionId, SessionID: sessionId, ListAdsModules: modules },
        }), { what: owhat });
    } catch (err) {
        if (err instanceof DyError && err.code === 'PLATFORM_ERROR') return { found: true, ...none, sessionId, modules, optionalError: masked(err.message) };
        throw err;
    }
    const data = objectField(opt, 'data', owhat);
    const ads = rowsField(data, 'adInfos', owhat, { id: 'id' });
    const mine = ads.filter((ad) => isObject(ad) && (ad.id === planId || (Number.isSafeInteger(ad.id) && String(ad.id) === planId)));
    if (mine.length > 1) throw mismatch(owhat, `the answer holds ${mine.length} rows carrying this plan's id`);
    if (mine.length === 0) return { found: true, ...none, sessionId, modules, optionalError: 'list-optional answered no row for this plan' };
    const row = mine[0];
    const rooms = data.adRoomInfoMap;
    if (rooms !== undefined && rooms !== null && !isObject(rooms)) throw mismatch(owhat, `"adRoomInfoMap" is ${kindOf(rooms)}, not an object`);
    const aweme = isObject(rooms) ? roomOf(rooms, planId, owhat).aweme : null;
    return { found: true, sessionId, optionalError: null, row, aweme, entry: heatEntryOf(row.assistTaskInfoMap, owhat, scene), modules, overall: true };
}

// ---------------------------------------------------------------------------------------------------------------------------------
// The reads of the modal

/**
 * The video picker's list-optional (index~143 `O` @33777: `RWX({ObjectType:1, ObjectID: awemeId||"0", LegoMidList, OptionalModules, MaterialType, MarGoal, AggregateAid: adId, StartTime,
 * EndTime}, reqFrom)` @35148) for the given videos, in the picker's default window (the last 7 days to today, index~160 module 834088 @9144; "YYYY-MM-DD HH:mm:ss", index~145 @26936).
 * Each video's `canMaterialHeat` (`data.materialInfoMap[<id>].canMaterialHeat`, copied by live_material_heat_operation_virtual_module, index~143 @43786): { enable, reason } —
 * `enable` must be true for the picker to let it be chosen (index~28 @25832). A video without an entry, or without canMaterialHeat, is not selectable either.
 * The page asks this only for the rows of its material list (list-required, whose Metrics come from a column configuration not in the code): that list is not asked here.
 * @returns {Promise<{body: object, videos: {materialId: string, enable: boolean|null, reason: string|null, listed: boolean}[]}>}
 */
export async function readVideoHeat(t, account, { planId, awemeId, videos, now = Date.now() }) {
    const site = SITES.qianchuan;
    const what = '素材追投 视频可追投检查 material list-optional';
    const body = {
        ObjectType: 1, ObjectID: awemeId ?? '0', LegoMidList: [...videos], OptionalModules: [...VIDEO_OPTIONAL_MODULES], MaterialType: 3, MarGoal: MAR_GOAL_LIVE, AggregateAid: planId,
        StartTime: `${beijingDate(-7, now)} 00:00:00`, EndTime: `${beijingDate(0, now)} 23:59:59`,
    };
    const json = await readJson(t, site, buildRequest({
        site, path: PATHS.materialOptional, method: 'POST', query: { reqFrom: VIDEO_PICKER_REQ_FROM, ...accountQuery(account) }, body,
    }), { what });
    const data = objectField(json, 'data', what);
    const map = objectField(data, 'materialInfoMap', what);
    return {
        body,
        videos: videos.map((id) => {
            if (!Object.hasOwn(map, id)) return { materialId: id, enable: null, reason: null, listed: false };
            const entry = map[id];
            if (!isObject(entry)) throw mismatch(what, `materialInfoMap entry of a video is ${kindOf(entry)}, not an object`);
            const c = entry.canMaterialHeat;
            if (c === undefined || c === null) return { materialId: id, enable: null, reason: null, listed: true };
            if (!isObject(c)) throw mismatch(what, `canMaterialHeat of a video is ${kindOf(c)}, not an object`);
            if (c.enable !== undefined && c.enable !== null && typeof c.enable !== 'boolean') throw mismatch(what, `canMaterialHeat.enable of a video is ${kindOf(c.enable)}, not true/false`);
            if (c.reason !== undefined && c.reason !== null && typeof c.reason !== 'string') throw mismatch(what, `canMaterialHeat.reason of a video is ${kindOf(c.reason)}, not text`);
            return { materialId: id, enable: c.enable ?? null, reason: typeof c.reason === 'string' && c.reason !== '' ? masked(c.reason) : null, listed: true };
        }),
    };
}

/**
 * The picker's words for a video that cannot be chosen (index~28 @25832: the platform's reason, else 「该素材状态不支持追投」). `index` is its place in --videos: a block reason is printed with long digit
 * runs hidden, so the place is what names it there (checks.videos holds the ids).
 */
export function videoProblem(v, index) {
    if (v.enable === true) return null;
    const why = !v.listed ? 'the platform\'s answer has no entry for it' : v.enable === null ? 'its entry carries no canMaterialHeat.enable' : 'canMaterialHeat.enable is false';
    return `video #${index + 1} of --videos (${v.materialId}) cannot be boosted (${why}): ${v.reason ?? '该素材状态不支持追投'}`;
}

/**
 * R1, 控成本 only: GET get-assist-task-total-budget { PrimaryAID, AssistTaskScene: 2, MarGoal: 2, SmartBidType: 0 } (TaskBudgetInput, index~27 @49537; wrapper index~144 @60158 → `data`).
 * The page's remainder: (budgetUpperLimit − currentBudget) / 1e5, at least 0 (@49688). Both amounts must be digits or whole numbers (1/100000 yuan): anything else is SCHEMA_MISMATCH (the
 * page, given no amounts, computes a remainder of 0 and blocks every budget). A refusal is thrown (PLATFORM_ERROR): the page then checks no limit, the platform still does; this tool sends nothing.
 */
export async function readBudgetLimit(t, account, planId) {
    const site = SITES.qianchuan;
    const what = '素材追投 可用预算 get-assist-task-total-budget';
    const json = await readJson(t, site, accountGet(site, account, PATHS.budgetLimit, { PrimaryAID: planId, AssistTaskScene: String(SCENE_HEAT), MarGoal: String(MAR_GOAL_LIVE), SmartBidType: String(SMART_BID.custom) }), { what });
    const data = objectField(json, 'data', what);
    const current = unitsText(data.currentBudget);
    const upper = unitsText(data.budgetUpperLimit);
    if (current === null) throw mismatch(what, `"currentBudget" is ${kindOf(data.currentBudget)}, not an amount`);
    if (upper === null) throw mismatch(what, `"budgetUpperLimit" is ${kindOf(data.budgetUpperLimit)}, not an amount`);
    const diff = BigInt(upper) - BigInt(current);
    return { currentUnits: current, upperUnits: upper, remainUnits: (diff > 0n ? diff : 0n).toString() };
}

/**
 * The page's `O` and `N` (index~160 @16192 / @16480) for a create: no remainder at all → 「设置的调控预算超过当前可用预算…」; a budget above the remainder → 「不得超过当前可用预算，请重新填写」.
 * Exact units (the page compares yuan rounded to cents; this is never looser than the remainder the platform reports). Null when the budget fits.
 */
export function budgetLimitProblem(budget, limit) {
    const remain = BigInt(limit.remainUnits);
    if (remain === 0n) return `the platform reports no 素材追投 budget left to add (budgetUpperLimit ${unitsYuan(limit.upperUnits)} yuan, in use ${unitsYuan(limit.currentUnits)} yuan; the page: 设置的调控预算超过当前可用预算，请调低预算，或修改已有任务的预算/删除不需要的调控任务)`;
    if (BigInt(budget.unitsText) > remain) return `the daily budget ${budget.text} yuan is above what may still be added, ${unitsYuan(limit.remainUnits)} yuan (素材追投每日总预算 ${unitsYuan(limit.upperUnits)} 元; the page: 不得超过当前可用预算，请重新填写)`;
    return null;
}

const KEPT = Object.freeze(['PLATFORM_ERROR', 'SCHEMA_MISMATCH', 'HTTP_STATUS']);
/** A read whose answer is a hint or a warning: what the platform says against it is kept as `unavailable`; a wall, a login problem, a lost page are thrown. */
async function hint(read) {
    try {
        return await read();
    } catch (err) {
        if (err instanceof DyError && KEPT.includes(err.code)) return { unavailable: masked(err.message) };
        throw err;
    }
}

/**
 * R2, 控成本 + 直播间成交: POST get-suggested-bid { primaryAID, assistTaskScene: 2, marGoal: 2, externalAction: 169, legoMids (the videos, or no key), awemeId } (BidInput, index~27 @46153;
 * URL index~165 @79496) → `data.suggestBid` (1/100000 yuan), shown as 「建议出价不低于 X 元/成交，过低可能影响跑量」 when above 0 (@45661). A hint, not a validator.
 */
export async function readSuggestedBid(t, account, { planId, videos, awemeId }) {
    return hint(async () => {
        const what = '素材追投 建议出价 get-suggested-bid';
        const body = { primaryAID: planId, assistTaskScene: SCENE_HEAT, marGoal: MAR_GOAL_LIVE, externalAction: EXTERNAL_ACTION_DEAL, ...(videos.length ? { legoMids: [...videos] } : {}), ...(awemeId === null ? {} : { awemeId }) };
        const json = await readJson(t, SITES.qianchuan, readPost(account, PATHS.suggestedBid, body), { what });
        const data = objectField(json, 'data', what);
        const v = data.suggestBid;
        if (v === undefined || v === null) return { suggestBidYuan: null };
        const units = unitsText(v);
        if (units === null) throw mismatch(what, `"suggestBid" is ${kindOf(v)}, not an amount`);
        return { suggestBidYuan: unitsYuan(units) };
    });
}

/** The 3001 the suggestion read answers with its outputs (「提示项场景错误」, for the first input — the page's `.then(e => e && e.data)` reads the data whatever the code). */
export const ROI_SUGGESTION_OK_CODES = Object.freeze([3001]);

/**
 * 控成本 + 净成交ROI 的建议值：弹窗的 ROI 组件（uni-pmc 2026-12-04 版 index~28 @26900 `eX`）POST roi2-goal/batch-get-suggestion
 * `{ getSuggestedRoiGoalInputs: [<o>, <o with DeepExternalAction 576>] }`，o = { PrimaryAID, AssistTaskScene: 2, AuthorId: <抖音号>, MarGoal: 2, DeepExternalAction: 0 }（AdId、ProductIds 是 undefined，不发）；
 * 读第二项：ecpRoi2Goal（页面「建议目标值不超过 X」）、roi2UpperBound、whiteListMap。2026-12-04 线上只读：平台答 3001「提示项场景错误」但带着两项输出，
 * 第二项 ecpRoi2Goal 与页面当时显示的建议值相同。是提示，不是校验——只有 whiteListMap.dualCommissionCreationDeliveryLogic 为真时页面才拦「最大不超过 roi2UpperBound」（index~161 @17947）。
 */
export function roiSuggestionBody(planId, awemeId) {
    const base = { PrimaryAID: planId, AssistTaskScene: SCENE_HEAT, AuthorId: awemeId, MarGoal: MAR_GOAL_LIVE };
    return { getSuggestedRoiGoalInputs: [{ ...base, DeepExternalAction: 0 }, { ...base, DeepExternalAction: DEEP_EXTERNAL_ACTION_NET_ROI }] };
}

const roiNumber = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && /^\d+(\.\d+)?$/.test(v) ? Number(v) : null);

export async function readRoiSuggestion(t, account, { planId, awemeId }) {
    return hint(async () => {
        const what = '素材追投 净成交ROI 建议值 roi2-goal/batch-get-suggestion';
        const json = await readJson(t, SITES.qianchuan, readPost(account, PATHS.roiSuggestion, roiSuggestionBody(planId, awemeId)), { what, returnCodes: [...ROI_SUGGESTION_OK_CODES] });
        const data = objectField(json, 'data', what);
        const list = data.getSuggestedRoiGoalOutputs;
        if (!Array.isArray(list)) throw mismatch(what, `"getSuggestedRoiGoalOutputs" is ${kindOf(list)}, not a list`);
        const pure = list[1];
        if (!isObject(pure)) return { suggestRoi: null, upperBound: null, blocksAboveUpper: false, note: 'the answer has no second output (the 净成交ROI one)' };
        const suggestRoi = roiNumber(pure.ecpRoi2Goal);
        const upperBound = roiNumber(pure.roi2UpperBound);
        return {
            suggestRoi: suggestRoi !== null && suggestRoi > 0 ? suggestRoi : null,
            upperBound: upperBound !== null && upperBound > 0 ? upperBound : null,
            blocksAboveUpper: isObject(pure.whiteListMap) && pure.whiteListMap.dualCommissionCreationDeliveryLogic === true,
            ...(json.status_code !== 0 ? { platformCode: json.status_code, platformMessage: masked(json.message) } : {}),
        };
    });
}

/** The page's rules for an ROI against the suggestion: above roi2UpperBound with the whitelist flag → BLOCK (null otherwise); above the suggestion → the page's orange tip, a warning. */
export function roiSuggestionProblem(roi, s) {
    if (!s || s.unavailable !== undefined) return { block: null, warning: null };
    const block = s.blocksAboveUpper && s.upperBound !== null && roi.number > s.upperBound ? `the ROI goal ${roi.text} is above ${s.upperBound} (the page: 当前设置过高，为保障基本的跑量能力，最大不超过${s.upperBound})` : null;
    const warning = block === null && s.suggestRoi !== null && roi.number > s.suggestRoi
        ? `the ROI goal ${roi.text} is above the platform's suggestion ${s.suggestRoi} (the page: 当前设置偏高，建议最大不超过${s.suggestRoi}; 超出建议值影响竞争力) — not a block` : null;
    return { block, warning };
}

/**
 * 店铺新客的店铺选择器（ShopSelect，index~8 @22500-23900）：GET new-customer/get-shop-list-by-adv-id { page } → data.ecpShopAuthorications[].ecpShopInfo.shopId，
 * pagination.totalPage；页面没给默认值时只有一家就选它，一家都没有显示「店铺选择不能为空，当前未添加授权店铺」。最多读 10 页。返回店铺 id 列表（店铺名不留）。
 * `complete` 只在读到了头才为真：读到空页，或读到应答自己说的最后一页（totalPage 是 ≥ 1 的整数或数字文本）。totalPage 缺失 / null / "" / 0 / 别的形状而这一页有店铺时，
 * 总页数未知（Number(null) 和 Number('') 都是 0，不能当成「只有这一页」）：停在这一页、complete 为假。shopId 必须是 audienceBackModel / createBody 收的 id（不以 0 开头的数字）。
 */
export async function readGuestShops(t, account) {
    const what = '店铺新客 授权店铺 get-shop-list-by-adv-id';
    const ids = [];
    let complete = false;
    for (let page = 1; page <= 10; page++) {
        const json = await readJson(t, SITES.qianchuan, accountGet(SITES.qianchuan, account, PATHS.guestShops, { page: String(page) }), { what });
        const data = objectField(json, 'data', what);
        const list = data.ecpShopAuthorications ?? [];
        if (!Array.isArray(list)) throw mismatch(what, `"ecpShopAuthorications" is ${kindOf(list)}, not a list`);
        for (const [i, x] of list.entries()) {
            const id = x?.ecpShopInfo?.shopId;
            if (typeof id !== 'string' || !/^[1-9]\d{0,31}$/.test(id)) throw mismatch(what, `ecpShopAuthorications[${i}].ecpShopInfo.shopId is ${kindOf(id)}, not an id`);
            ids.push(id);
        }
        const sent = data.pagination?.totalPage;
        const total = typeof sent === 'number' ? (Number.isSafeInteger(sent) && sent >= 1 ? sent : null) : typeof sent === 'string' && /^[1-9]\d{0,8}$/.test(sent) ? Number(sent) : null;
        if (list.length === 0) { complete = true; break; }
        if (total === null) break; // the page count is not known: this page is not known to be the last one
        if (page >= total) { complete = true; break; }
    }
    return { shops: ids, complete };
}

/** Which shop 店铺新客 targets: the one given (it must be an authorised one), else the only authorised shop. A problem (text) or the id. */
export function guestShopChoice(given, listing) {
    if (listing.shops.length === 0) return { problem: 'the account has no authorised shop for 店铺新客 (the page: 店铺选择不能为空，当前未添加授权店铺)' };
    if (given !== null) {
        if (listing.shops.includes(given)) return { id: given };
        return {
            problem: listing.complete ? `--guest-shop ${given} is not one of the account's ${listing.shops.length} authorised shop(s) (get-shop-list-by-adv-id)`
                : `--guest-shop ${given} is not among the ${listing.shops.length} authorised shop(s) read, and the shop list was not read to its end (get-shop-list-by-adv-id: its page count is unknown or above the pages read): whether it is authorised is not known`,
        };
    }
    if (listing.shops.length === 1 && listing.complete) return { id: listing.shops[0] };
    return { problem: `the account has ${listing.shops.length}${listing.complete ? '' : '+'} authorised shops: name the one whose 新客 are targeted with --guest-shop <id>` };
}

/**
 * R8, only with the flag live_r2_assist_task_material_heat_quota: GET check-common-quota { BizScene: 5, AnchorID: <the 抖音号>, AddQuotaCount: "1" } (index~160 `e0` @27518) →
 * `data.checkResult.{ maxQuota, currentQuota }`. The page WARNS, at submit, when `current && max − current ≤ 20 && current ≠ max` (@24196) and never blocks.
 */
export async function readQuota(t, account, awemeId) {
    return hint(async () => {
        const what = '素材追投 每日新建配额 check-common-quota';
        const json = await readJson(t, SITES.qianchuan, accountGet(SITES.qianchuan, account, PATHS.quota, { BizScene: String(BIZ_SCENE_HEAT_QUOTA), ...(awemeId === null ? {} : { AnchorID: String(awemeId) }), AddQuotaCount: '1' }), { what });
        const data = objectField(json, 'data', what);
        const r = data.checkResult;
        if (r === undefined || r === null) return { maxQuota: null, currentQuota: null };
        if (!isObject(r)) throw mismatch(what, `"checkResult" is ${kindOf(r)}, not an object`);
        const num = (f) => { const x = unitsText(r[f]); if (x === null && r[f] !== undefined && r[f] !== null) throw mismatch(what, `"checkResult.${f}" is ${kindOf(r[f])}, not a count`); return x === null ? null : Number(x); };
        return { maxQuota: num('maxQuota'), currentQuota: num('currentQuota') };
    });
}

/** The page's quota warning (index~160 @24196), or null when the page would show none — plus this tool's own line when the day's maximum is reached (the page says nothing then). */
export function quotaWarning(q) {
    if (q === null || q.unavailable !== undefined || q.currentQuota === null || q.maxQuota === null) return null;
    const { maxQuota: max, currentQuota: current } = q;
    if (current >= max) return `the platform counts ${current} 素材追投 tasks created today of at most ${max}: the day's quota is used up, so the platform will most likely refuse the create (the page shows no warning in this case). This is a warning, not a block`;
    if (current && max - current <= 20) return `您今日新建的素材追投任务已达${current}个，每天最多创建${max}个，达到后当日将无法新建，请合理规划避免影响投放 (the page's warning; not a block)`;
    return null;
}

/**
 * R6, when fan accounts or categories are given: GET PrecheckRetargetFans?Audience=<JSON of the capitalised back model> (wrapper index~144 @63258 → `data.InvalidAwemeInfos || []`;
 * the panel's confirm, index~8 @27951, drops the creators it names and does NOT confirm — a tool must not drop them silently: they block). Each is { ID, Name }; the IDs are kept as text.
 */
export async function readFanPrecheck(t, account, precheckAudience) {
    const site = SITES.qianchuan;
    const what = '素材追投 达人定向检查 PrecheckRetargetFans';
    const json = await readJson(t, site, accountGet(site, account, PATHS.precheckFans, { Audience: JSON.stringify(precheckAudience) }), { what });
    const data = json.data === undefined || json.data === null ? {} : objectField(json, 'data', what);
    const list = data.InvalidAwemeInfos;
    if (list === undefined || list === null) return { invalid: [] };
    if (!Array.isArray(list)) throw mismatch(what, `"InvalidAwemeInfos" is ${kindOf(list)}, not a list`);
    return {
        invalid: list.map((e) => {
            if (!isObject(e)) throw mismatch(what, `an entry of InvalidAwemeInfos is ${kindOf(e)}, not an object`);
            const id = typeof e.ID === 'string' && /^\d{1,32}$/.test(e.ID) ? e.ID : Number.isSafeInteger(e.ID) ? String(e.ID) : null;
            if (id === null) throw mismatch(what, `an entry's "ID" is ${kindOf(e.ID)}, not an id this tool can hold exactly`);
            return id;
        }),
    };
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Help paragraphs

/** What every 素材追投 command's help says about evidence and availability (the four levels; see the handoff). */
export const HEAT_AVAILABILITY_HELP = `
Availability: (1) registered and previewable; (2) the execution path is implemented and verified OFFLINE against a fake platform that answers only in the shapes the plan table's
front-end code reads; (3) real execution: NOT authorized; (4) never run against the real platform. Evidence grade B (the plan table's own code, uni-pmc as served 2026-11-25, cited in the
source): no request of this command has been seen on the wire and no answer of its endpoints has been captured, so what the platform answers to the create is unknown — the page reads
nothing of a success but status_code 0 (no task id). A result that cannot be confirmed by a read-back is ACCEPTED_UNVERIFIED or INDETERMINATE, never VERIFIED_SUCCESS.
`;
