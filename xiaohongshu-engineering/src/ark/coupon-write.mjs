// 优惠券 · 结束 / 编辑 / 创建 (promotionark 券管理页与券创建页): the page's body builder, the page's own validators and the read-back rules. Pure — no browser, no network.
//
// Page code (promotionark; the spec read from it is specs-round19/marketing.md §2 (outside the repo, ~/Desktop/xiaohongshu-engineering-evidence/), the bundle offsets are in the registry entries of src/write-guard.mjs). None of it has been seen live:
//
//   create  POST   /api/edith/coupon/templates/v2     body = sY(form) + price_risk {} + frontend_version + related_templates     (券创建页 提交 @132564-133362; sY = 44.da2e988e.js 模块 87889)
//   edit    PUT    /api/edith/coupon/templates/edit   body = sY(form) with essential_info.template_id, + frontend_version         (no price_risk, no related_templates)
//   end     DELETE /api/edith/coupon/templates/<id>   no body, no query                                                          (5370.d3c707a6.js 模块 49942 函数 s)
//
// All three are `transform: true`: the page's camelCase objects go out snake_case, in the order the page builds them. Money in the form is whole 元 and goes out ×100 as 分 (the page's own multiply);
// a 折扣券's percent goes out ×10 (千分比); times are Unix seconds of a Beijing wall-clock time; stock / per-person limits are 张 with -1 for unlimited.
//
// The edit body is the WHOLE form, not the changed fields: the page rebuilds the form from the template (the list row for template_ids=<id>), lets the seller change some fields and sends the form's
// every field again. `rowToForm` is that rebuild; `buildCouponBody` is sY. Whatever the rebuild would change that nobody asked to change is the caller's to see before anything is sent
// (`untouchedChanges`), because the platform takes the whole body.

import { XhsError, usageError } from '../errors.mjs';
import { assertId } from './marketing.mjs';
import { beijingTimeMs } from '../dates.mjs';

export const COUPON_APP = 'promotionark';

export const COUPON_WRITE_PATHS = Object.freeze({ create: 'edith:/coupon/templates/v2', edit: 'edith:/coupon/templates/edit' });
/** DELETE …/coupon/templates/<id>: the id is part of the path, the request has no body and no query. */
export const couponEndPath = (id) => `edith:/coupon/templates/${assertId(id, 'template-id')}`;

/** The reads the page's own validators make (GETs; none of them changes anything — see the registry entries for where the page code is). */
export const COUPON_READ_PATHS = Object.freeze({
    channels: 'edith:/coupon/promotion_channels',
    newcomerMinDiscount: 'edith:/coupon/newcomer/min_discount',
    newcomerTemplate: 'edith:/coupon/newcomer/template',
    autoFloor: 'edith:/coupon/auto/min_discount_fans_exclusive',
});

/** What the page sends as `frontend_version`: the label of the entry the form was opened from (not a version). The coupon center's channel cards open the create form with this one; the list's 编辑 has no query, so it is "". */
export const FRONTEND_VERSION = Object.freeze({ create: 'new_promotion_coupon_center', edit: '' });
/** The labels the page's create entries carry (mod 17460 @2246, 12.07c1243b.js @4146, 分块 384): the registry accepts only these. */
export const CREATE_FRONTEND_VERSIONS = Object.freeze(['new_promotion_coupon_center', 'promotion_coupon_center', 'promotion-tools-home']);

const changed = (message) => new XhsError('SCHEMA_MISMATCH', message, { hint: 'The response shape may have changed — capture the page and compare. Nothing was sent.' });
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const whole = (v) => Number.isSafeInteger(v);
const TEMPLATE_ID = /^[A-Za-z0-9_-]{6,64}$/;
const ITEM_ID = /^[A-Za-z0-9_-]{1,64}$/;
const CROWD_ID = /^[A-Za-z0-9_-]{1,64}$/;

// ── the page's enums (promotionark 3211.074c66f3.js 模块 77521 / 62902, 1166.1870d9f4.js 模块 46128, 31250) ──

export const CHANNEL = Object.freeze({
    TARGET_CROWD: 100, AUTO: 1001, RED_BRAND_LIVE: 11, COUPON_SENDER_LIVE: 13, FANS_STORE: 20, SELLER_CRM: 25, CUSTOMER_SERVICE: 26, CART_SURPRISE: 39, REPEAT_PURCHASE: 42,
    NEW_CUSTOMER: 48, LIVING_NEW_CUSTOMER: 67, CHAT_EXCLUSIVE: 69,
    SURPRISE: 2, SHARE_ORDER: 40, NEWCOMER_ENVELOPE: 49, POINT_EXCHANGE: 44, GROUP_NEW_CUSTOMER: 62, DAILY_COUPON: 78,
});
export const CHANNEL_LABEL = Object.freeze({
    1001: '全网自动推广券', 100: '定向人群优惠券', 11: '直播间专享券（自动发放）', 13: '直播间专享券（任务发放）', 20: '粉丝专享券', 25: '店铺CRM', 26: '客服发券', 39: '购物车惊喜券',
    42: '复购券', 48: '店铺新客券', 67: '店播新人券', 69: '群聊专享券', 2: '惊喜薯券', 40: '晒单有礼', 49: '新人红包', 44: '积分兑换券', 62: '群聊新人券', 78: '天天领券',
});
/** The channels this tool creates. The other channels' forms (stages, related coupons, live accounts, crowds, fans-coupon floors) are not built. */
export const CREATE_CHANNELS = Object.freeze([CHANNEL.AUTO, CHANNEL.NEW_CUSTOMER]);
/** The page's list z7: the channels whose rows offer 编辑. */
export const PAGE_EDIT_CHANNELS = Object.freeze([1001, 11, 13, 48, 20, 42, 100, 39, 67, 25, 69, 26]);
/** What this tool edits: the page's set without 粉丝专享券 — saving one terminates the other fans coupons whose claim window overlaps it (the page's own warning). */
export const EDIT_CHANNELS = Object.freeze(PAGE_EDIT_CHANNELS.filter((c) => c !== CHANNEL.FANS_STORE));
/** Row 结束 is hidden for these channels (the page's lN). */
export const END_HIDDEN_CHANNELS = Object.freeze([CHANNEL.SHARE_ORDER, CHANNEL.SURPRISE, CHANNEL.NEWCOMER_ENVELOPE]);
/** … disabled with the page's tooltip for these (gB), and answered with a warning instead of the call for 积分兑换 (@19800-23800 of 884.9cef207d.js). */
export const END_BLOCKED_WORDS = Object.freeze({
    62: '群聊新人券不支持结束，请到【用户-群聊经营-群聊运营】页面下进行管理',
    78: '天天领券不支持结束',
    44: '积分兑换相关的薯券模板暂不支持结束，可到「用户-会员管理」相关页面结束薯券模板对应的兑换活动',
});
/** ey.uV: 每人限领只能为 1 张 (粉丝券 / 新客券 / 店播新人券). */
export const PER_USER_ONE_CHANNELS = Object.freeze([CHANNEL.FANS_STORE, CHANNEL.NEW_CUSTOMER, CHANNEL.LIVING_NEW_CUSTOMER]);
/** The channels whose store-wide coupons the page holds to the shop's 粉丝专享券 (O() in mod 15560). */
export const AUTO_FLOOR_CHANNELS = Object.freeze([CHANNEL.AUTO, CHANNEL.TARGET_CROWD]);
/** The page's item picker takes more; this tool covers at most this many items per create (the read of them is one list request). */
export const MAX_ITEMS = 20;

export const STATUS = Object.freeze({ WAITING: 1, ONGOING: 2, FINISHED: 3, FINISHED_ALT: 4 });
export const STATUS_WORDS = Object.freeze({ 1: '待领取', 2: '领取中', 3: '已结束', 4: '已结束' });
/** The page's word for a display_status, or the number itself for a status the page has no word for. */
export const statusWord = (status) => (Object.prototype.hasOwnProperty.call(STATUS_WORDS, status) ? STATUS_WORDS[status] : status);
export const isEnded = (status) => status === STATUS.FINISHED || status === STATUS.FINISHED_ALT;
export const SCOPE = Object.freeze({ STORE: 0, GOODS: 1, STORE_EXCLUDE_CHANNEL: 2 });
export const DISCOUNT_TYPE = Object.freeze({ REDUCE: 0, DISCOUNT: 1 });
export const USE_TIME_TYPE = Object.freeze({ ABSOLUTE: 1, RELATIVE: 2 });
/** The form's useTimeConfig.type (46128 `_`). */
export const USE_TYPE = Object.freeze({ SAME_AS_CLAIM: 1, RELATIVE_DAYS: 2 });
export const CLAIM_TYPE = Object.freeze({ LONG_TERM: 1, CUSTOM: 2 });
export const DISTRIBUTION = Object.freeze({ AUTO: 1, MANUAL_TASK: 2 });
export const STOCK_TYPE = Object.freeze({ UNLIMITED: 0, DAILY: 1, STAGED: 2 });
export const MEMBER = Object.freeze({ NEW: 5, OLD: 6, ALL: 1 });
/** The member options each visible control offers (62902 gQ / PH): 39 offers all three, 48 only 店铺新客. */
export const MEMBER_OPTIONS = Object.freeze({ [CHANNEL.CART_SURPRISE]: [5, 6, 1], [CHANNEL.NEW_CUSTOMER]: [5] });

export const MAX_NAME_UNITS = 50;
export const MAX_NAME_UNITS_LIVE = 30;
/** 门槛和减免金额需要是 0 ～ 990000 的整数 (元). */
export const MAX_YUAN = 990000;
const DAY_SECONDS = 86400;

const FORBIDDEN_FLAG = /^(confirm|ignore|force|skip|bypass)/i;
/** Any key, at any depth, that is one of the page's "continue anyway" flags. The page never sets one of these on a coupon body. */
export function bypassFlagIn(value, path = '') {
    if (Array.isArray(value)) {
        for (let i = 0; i < value.length; i += 1) { const hit = bypassFlagIn(value[i], `${path}[${i}]`); if (hit) return hit; }
        return null;
    }
    if (!isObject(value)) return null;
    for (const [k, v] of Object.entries(value)) {
        if (FORBIDDEN_FLAG.test(k)) return `${path}${path ? '.' : ''}${k}`;
        const hit = bypassFlagIn(v, `${path}${path ? '.' : ''}${k}`);
        if (hit) return hit;
    }
    return null;
}

// ── times and money ──

/** "YYYY-MM-DD HH:mm:ss" (Beijing time, the page's picker format) → Unix seconds, or a usage error naming the option. */
export function claimTimeOption(name, text) {
    const ms = beijingTimeMs(typeof text === 'string' ? text.trim() : text);
    if (ms === null) throw usageError(`--${name} must be a Beijing time like "2026-10-20 00:00:00" (got "${text}")`);
    return ms / 1000;
}

/** dayjs(ts).add(years, 'year') on a Beijing wall clock, clamped like dayjs (Feb 29 → Feb 28), in Unix seconds. */
export function addYears(ts, years) {
    const d = new Date((ts + 8 * 3600) * 1000);
    const y = d.getUTCFullYear() + years;
    const m = d.getUTCMonth();
    const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    const out = Date.UTC(y, m, Math.min(d.getUTCDate(), last), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds());
    return Math.floor(out / 1000) - 8 * 3600;
}

/** Start of the Beijing day that contains `ts` (Unix seconds). */
export const beijingDayStartTs = (ts) => Math.floor((ts + 8 * 3600) / DAY_SECONDS) * DAY_SECONDS - 8 * 3600;

/** 分 → "12.34" 元. */
export function yuanText(fen) {
    if (!whole(fen)) return String(fen);
    const sign = fen < 0 ? '-' : '';
    const a = Math.abs(fen);
    return `${sign}${Math.floor(a / 100)}.${String(a % 100).padStart(2, '0')}`;
}

/** An amount option in whole 元 (the page's 门槛 / 面额 inputs take integers only) → a number; a usage error otherwise. */
export function wholeYuanOption(name, text, { min = 0 } = {}) {
    const s = String(text).trim();
    if (!/^\d+$/.test(s)) throw usageError(`--${name} must be a whole number of 元 (the page takes integers only; got "${text}")`);
    const n = Number(s);
    if (!Number.isSafeInteger(n) || n < min || n > MAX_YUAN) throw usageError(`--${name} must be from ${min} to ${MAX_YUAN} 元 (got "${text}")`);
    return n;
}

/** A stock-like option: a positive whole number of 张, or "unlimited" → { type: false } (the form's Stock value). */
export function stockOption(name, text) {
    const s = String(text).trim();
    if (s === 'unlimited') return { type: false, amount: undefined };
    if (!/^\d+$/.test(s) || !Number.isSafeInteger(Number(s)) || Number(s) <= 0) throw usageError(`--${name} must be a positive whole number of 张 or "unlimited" (got "${text}")`);
    return { type: true, amount: Number(s) };
}

// ── a template row, read strictly ──

/**
 * One row of GET coupon/templates/v2 → { terms, extra }. `terms` are the values a write reads back, named as the wire names them; a term the row does not carry is absent (never 0 or false).
 * A field that is present with the wrong type is a changed answer (SCHEMA_MISMATCH). `extra` carries what the form rebuild needs besides: the flags, the scope markers and the crowd.
 * The creator, the operator, the seller and the sender are never read (names and ids of people and of the account).
 */
export function readTemplateRow(row, where = 'the coupon row') {
    if (!isObject(row)) throw changed(`${where} is not an object`);
    const b = row.basic_info;
    if (!isObject(b)) throw changed(`${where} has no basic_info object`);
    if (typeof b.template_id !== 'string' || b.template_id === '') throw changed(`${where} has no basic_info.template_id`);
    const terms = { template_id: b.template_id };
    const put = (k, v) => { if (v !== undefined) terms[k] = v; };
    const field = (o, k, type, path) => {
        const v = o[k];
        if (v === undefined || v === null) return undefined;
        if (type === 'int' ? !whole(v) : typeof v !== type) throw changed(`${where}: ${path}.${k} is not ${type === 'int' ? 'a whole number' : `a ${type}`}`);
        return v;
    };
    const sub = (o, k, path) => {
        const v = o[k];
        if (v === undefined || v === null) return {};
        if (!isObject(v)) throw changed(`${where}: ${path}.${k} is not an object`);
        return v;
    };
    put('status', field(b, 'display_status', 'int', 'basic_info'));
    put('promotion_channel', field(b, 'promotion_channel', 'int', 'basic_info'));
    put('activity_name', field(b, 'activity_name', 'string', 'basic_info'));
    put('long_time_valid', field(b, 'long_time_valid', 'boolean', 'basic_info'));
    put('auto_renewal', field(b, 'auto_renew_open', 'boolean', 'basic_info'));
    put('auto_remind_open', field(b, 'auto_remind_open', 'boolean', 'basic_info'));
    const claim = sub(b, 'claim_time_config', 'basic_info');
    put('claim_start_ts_second', field(claim, 'claim_start_ts_second', 'int', 'basic_info.claim_time_config'));
    put('claim_end_ts_second', field(claim, 'claim_end_ts_second', 'int', 'basic_info.claim_time_config'));
    const use = sub(b, 'use_time_config', 'basic_info');
    put('use_time_type', field(use, 'use_time_type', 'int', 'basic_info.use_time_config'));
    put('use_start_ts_second', field(use, 'use_start_ts_second', 'int', 'basic_info.use_time_config'));
    put('use_end_ts_second', field(use, 'use_end_ts_second', 'int', 'basic_info.use_time_config'));
    put('valid_seconds_after_claim', field(use, 'valid_seconds_after_claim', 'int', 'basic_info.use_time_config'));
    const d = sub(row, 'discount_info', 'row');
    for (const k of ['discount_type', 'threshold_amount_fen', 'discount_amount_fen', 'discount_rate', 'max_discount_amount_fen']) put(k, field(d, k, 'int', 'discount_info'));
    const cl = sub(row, 'claim_limit', 'row');
    put('claim_member_limit_type', field(cl, 'claim_member_limit_type', 'int', 'claim_limit'));
    const ca = sub(cl, 'claim_amount_info', 'claim_limit');
    for (const k of ['total_stock', 'user_claim_total_amount', 'user_claim_day_amount', 'user_has_valid_coupon_amount', 'day_stock', 'claimed_amount']) put(k, field(ca, k, 'int', 'claim_limit.claim_amount_info'));
    const ul = sub(row, 'use_limit', 'row');
    put('use_member_limit_type', field(ul, 'use_member_limit_type', 'int', 'use_limit'));
    const pul = sub(ul, 'product_use_limit', 'use_limit');
    const ci = sub(row, 'create_info', 'row');
    put('finish_ts_second', field(ci, 'finish_ts_second', 'int', 'create_info'));
    const info = sub(row, 'defined_extra_info', 'row');
    let crowdId;
    if (info.crowd_infos !== undefined && info.crowd_infos !== null) {
        if (!Array.isArray(info.crowd_infos)) throw changed(`${where}: defined_extra_info.crowd_infos is not a list`);
        const first = info.crowd_infos[0];
        if (first !== undefined) {
            if (!isObject(first)) throw changed(`${where}: defined_extra_info.crowd_infos[0] is not an object`);
            if (first.crowd_id !== undefined && first.crowd_id !== null) {
                if (typeof first.crowd_id !== 'string' && !whole(first.crowd_id)) throw changed(`${where}: defined_extra_info.crowd_infos[0].crowd_id is not a text or a whole number`);
                crowdId = first.crowd_id;
            }
        }
    }
    const extra = {
        supportAutoRenew: field(b, 'support_auto_renew', 'boolean', 'basic_info'),
        supportAutoRemind: field(b, 'support_auto_remind', 'boolean', 'basic_info'),
        supportEditItemLimit: field(b, 'support_edit_item_limit', 'boolean', 'basic_info'),
        itemId: pul.item_id,
        allowedItemTaskIds: pul.allowed_item_task_ids,
        blockedItemTaskIds: pul.blocked_item_task_ids,
        excludeChannel: ul.exclude_channel,
        stageReleaseStocks: ca.stage_release_stocks,
        crowdId,
    };
    return { id: b.template_id, terms, extra };
}

// ── the form (what the page's Formily form holds) ──

/** The page's Stock value from a platform number: T(n) = n && n > 0 ? {type: true, amount: n} : {type: false}. */
const stockOf = (n) => (n && n > 0 ? { type: true, amount: n } : { type: false, amount: undefined });
/** The page's amount → platform number: v() = type ? amount : -1. */
const stockNumber = (s) => (s && s.type ? s.amount : -1);
/** The page's C(): a number of 分 → 元 (Big division, so the nearest double of the decimal quotient). */
const toYuan = (fen) => (typeof fen === 'number' ? fen / 100 : fen);

/**
 * The page's edit form as it opens: the list row for template_ids=<id> through v(n), d(n, false) and g(n) (44.da2e988e.js 模块 87889 @18826-22496), then the page's own reactions on mount
 * (the per-person limit forced to 1 for 粉丝券 / 新客券 / 店播新人券; the expiration switches that need a long enough claim window). The row must carry what the page reads: a field it lacks is a
 * SCHEMA_MISMATCH, not a default.
 *
 * Quirk reproduced from the page: g() reads the use window of an absolute use time and then discards it — `return h && g && T && C, { type: SameAsClaimTime }` — so a template whose use window
 * is not its claim window opens as "same as claim time" and would be saved so. `untouchedChanges` shows that, nothing here hides it.
 */
export function rowToForm(parsed) {
    const t = parsed.terms;
    const x = parsed.extra;
    const need = [];
    const req = (k) => { if (t[k] === undefined) need.push(k); };
    for (const k of ['promotion_channel', 'status', 'activity_name', 'long_time_valid', 'auto_renewal', 'auto_remind_open', 'claim_start_ts_second', 'claim_end_ts_second', 'use_time_type', 'discount_type',
        'total_stock', 'user_claim_total_amount', 'user_claim_day_amount', 'user_has_valid_coupon_amount']) req(k);
    if (t.use_time_type === USE_TIME_TYPE.RELATIVE) req('valid_seconds_after_claim');
    if (t.discount_type === DISCOUNT_TYPE.REDUCE) { req('threshold_amount_fen'); req('discount_amount_fen'); }
    else if (t.discount_type === DISCOUNT_TYPE.DISCOUNT) { req('threshold_amount_fen'); req('discount_rate'); req('max_discount_amount_fen'); }
    else if (t.discount_type !== undefined) throw changed(`discount_info.discount_type is ${t.discount_type}: neither 0 (满减券) nor 1 (折扣券)`);
    if (t.promotion_channel === CHANNEL.CART_SURPRISE || t.promotion_channel === CHANNEL.NEW_CUSTOMER) req('claim_member_limit_type');
    if (need.length) throw changed(`the template row lacks ${need.join(', ')}: the page's edit form cannot be rebuilt from it`);
    if (!(t.claim_start_ts_second > 0) || !(t.claim_end_ts_second > 0)) throw changed('the template row has no claim window (claim_start_ts_second / claim_end_ts_second are 0): the page would fill in "now"');
    if (t.use_time_type !== USE_TIME_TYPE.ABSOLUTE && t.use_time_type !== USE_TIME_TYPE.RELATIVE) throw changed(`basic_info.use_time_config.use_time_type is ${t.use_time_type}: neither 1 (时间范围) nor 2 (可用天数)`);
    if (Array.isArray(x.stageReleaseStocks) ? x.stageReleaseStocks.length > 0 : (x.stageReleaseStocks !== undefined && x.stageReleaseStocks !== null)) {
        throw changed('the template carries stage_release_stocks (分阶段发放): that form has never been seen and is not built');
    }
    const ch = t.promotion_channel;
    const channel = ch === CHANNEL.COUPON_SENDER_LIVE ? CHANNEL.RED_BRAND_LIVE : ch;
    const live = ch === CHANNEL.RED_BRAND_LIVE || ch === CHANNEL.COUPON_SENDER_LIVE;
    const couponType = ch === CHANNEL.FANS_STORE && x.excludeChannel ? SCOPE.STORE_EXCLUDE_CHANNEL
        : (x.itemId || x.allowedItemTaskIds || x.blockedItemTaskIds) ? SCOPE.GOODS : SCOPE.STORE;
    const reduce = t.discount_type === DISCOUNT_TYPE.REDUCE;
    const daily = t.day_stock !== undefined && t.day_stock > 0;
    const form = {
        channel,
        couponType,
        distributionType: ch === CHANNEL.COUPON_SENDER_LIVE ? DISTRIBUTION.MANUAL_TASK : DISTRIBUTION.AUTO,
        activityName: t.activity_name,
        claim: live && t.long_time_valid === true
            ? { type: CLAIM_TYPE.LONG_TERM, startTs: t.claim_start_ts_second, endTs: t.claim_end_ts_second }
            : { ...(live ? { type: CLAIM_TYPE.CUSTOM } : {}), startTs: t.claim_start_ts_second, endTs: t.claim_end_ts_second },
        use: t.use_time_type === USE_TIME_TYPE.RELATIVE
            ? { type: USE_TYPE.RELATIVE_DAYS, relativeDays: (t.valid_seconds_after_claim || 0) / DAY_SECONDS }
            : { type: USE_TYPE.SAME_AS_CLAIM, relativeDays: undefined },
        discount: {
            type: t.discount_type,
            moneys: reduce ? [{ threshold: toYuan(t.threshold_amount_fen), discount: toYuan(t.discount_amount_fen) }] : [],
            rates: reduce ? [] : [{ threshold: toYuan(t.threshold_amount_fen), discount: t.discount_rate ? t.discount_rate / 10 : undefined, maxDiscount: toYuan(t.max_discount_amount_fen) }],
        },
        amount: {
            stockType: daily ? STOCK_TYPE.DAILY : STOCK_TYPE.UNLIMITED,
            ...(daily ? { dayStock: t.day_stock } : {}),
            totalStock: stockOf(t.total_stock),
            perUserTotal: stockOf(t.user_claim_total_amount),
            perUserDay: stockOf(t.user_claim_day_amount),
        },
        expiration: { autoRenewal: t.auto_renewal, autoRemindOpen: t.auto_remind_open },
        memberLimit: ch === CHANNEL.CART_SURPRISE || ch === CHANNEL.NEW_CUSTOMER ? t.claim_member_limit_type : undefined,
        directedCrowd: x.crowdId,
        itemLimit: undefined,
    };
    return normalizeForm(form, { status: t.status });
}

/**
 * The page's reactions that rewrite the form on their own (5014.270564cb.js): the per-person limit of 粉丝券 / 新客券 / 店播新人券 is set to {limited, 1}; the expiration switches stay on only
 * while the claim window is long enough (自动续期 ≥ 720 hours, 到期提醒 ≥ 48 hours and the template waiting or ongoing). Returns a new form.
 */
export function normalizeForm(form, { status } = {}) {
    const out = { ...form, amount: { ...form.amount }, expiration: { ...form.expiration } };
    if (PER_USER_ONE_CHANNELS.includes(Number(out.channel))) out.amount.perUserTotal = { type: true, amount: 1 };
    const live = Number(out.channel) === CHANNEL.RED_BRAND_LIVE && out.claim.type === CLAIM_TYPE.LONG_TERM;
    const hours = live ? Infinity : (out.claim.startTs && out.claim.endTs ? Math.trunc((out.claim.endTs - out.claim.startTs) / 3600) : 0);
    const open = status === undefined || status === STATUS.WAITING || status === STATUS.ONGOING;
    out.expiration = {
        autoRenewal: hours >= 720 && out.expiration.autoRenewal === true,
        autoRemindOpen: hours >= 48 && open && out.expiration.autoRemindOpen === true,
    };
    return out;
}

/** Whether 自动续期 / 到期提醒 can be switched on for this window (the page disables the checkbox otherwise). */
export function expirationAllowed(form, { status } = {}) {
    const live = Number(form.channel) === CHANNEL.RED_BRAND_LIVE && form.claim.type === CLAIM_TYPE.LONG_TERM;
    const hours = live ? Infinity : (form.claim.startTs && form.claim.endTs ? Math.trunc((form.claim.endTs - form.claim.startTs) / 3600) : 0);
    const open = status === undefined || status === STATUS.WAITING || status === STATUS.ONGOING;
    return { autoRenewal: hours >= 720, autoRemind: hours >= 48 && open, hours };
}

/**
 * sY (44.da2e988e.js 模块 87889 @14461-17782) plus the submit's additions (5014.270564cb.js @132564-133362): the body, keys snake_case in the order the page builds them; a key whose value is
 * undefined in the page is not here (JSON.stringify drops it). `templateName` (券面名称) is a hidden field the page generates and Formily drops (display none), so it is not sent.
 * `kind` create adds price_risk {}, frontend_version and related_templates []; edit adds essential_info.template_id and frontend_version.
 */
export function buildCouponBody(form, { kind, templateId, frontendVersion }) {
    if (kind !== 'create' && kind !== 'edit') throw new Error(`buildCouponBody: kind must be create or edit (got ${kind})`);
    const h = Number(form.channel);
    const sent = h === CHANNEL.RED_BRAND_LIVE && form.distributionType === DISTRIBUTION.MANUAL_TASK ? CHANNEL.COUPON_SENDER_LIVE : h;
    const longTerm = h === CHANNEL.RED_BRAND_LIVE && form.claim.type === CLAIM_TYPE.LONG_TERM;
    const body = {};
    body.essential_info = { activity_name: form.activityName, promotion_channel: sent, ...(kind === 'edit' ? { template_id: templateId } : {}) };
    body.claim_time_config = { claim_start_ts_second: form.claim.startTs, claim_end_ts_second: form.claim.endTs };
    body.grads_discount = {
        discount_type: form.discount.type,
        discount_moneys: form.discount.moneys.map((r) => ({ threshold_amount_fen: 100 * r.threshold, discount_amount_fen: 100 * r.discount })),
        discount_rates: form.discount.rates.map((r) => ({ threshold_amount_fen: 100 * r.threshold, discount_rate: 10 * r.discount, max_discount_amount_fen: 100 * r.maxDiscount })),
    };
    if (form.use && form.use.type === USE_TYPE.SAME_AS_CLAIM) {
        body.use_time_config = { use_time_type: USE_TIME_TYPE.ABSOLUTE, use_start_ts_second: form.claim.startTs, use_end_ts_second: form.claim.endTs };
    } else if (form.use && form.use.type === USE_TYPE.RELATIVE_DAYS) {
        body.use_time_config = { use_time_type: USE_TIME_TYPE.RELATIVE, valid_seconds_after_claim: 24 * (form.use.relativeDays || 0) * 3600 };
    }
    body.user_member_limit = form.memberLimit === undefined ? {} : { use_member_limit_type: form.memberLimit, claim_member_limit_type: form.memberLimit };
    body.amount_config = {
        ...(form.amount.stockType === STOCK_TYPE.DAILY ? { day_stock: form.amount.dayStock } : {}),
        total_stock: stockNumber(form.amount.totalStock),
        user_claim_total_amount: stockNumber(form.amount.perUserTotal),
        user_claim_day_amount: stockNumber(form.amount.perUserDay),
        user_has_valid_coupon_amount: stockNumber(form.amount.perUserTotal) === -1 ? 1 : -1,
    };
    const itemLimit = h === CHANNEL.FANS_STORE && form.couponType === SCOPE.STORE_EXCLUDE_CHANNEL ? { applicable_scope: 2 }
        : form.couponType === SCOPE.GOODS && form.itemLimit ? { allowed_item_ids: form.itemLimit.allowedItemIds } : undefined;
    if (itemLimit !== undefined) body.item_limit = itemLimit;
    if ((h === CHANNEL.TARGET_CROWD || h === CHANNEL.REPEAT_PURCHASE) && form.directedCrowd) body.user_limit = { crow_ids: [form.directedCrowd] };
    body.advanced_config = { auto_renewal: form.expiration.autoRenewal, auto_remind_open: form.expiration.autoRemindOpen, long_time_valid: longTerm };
    if (kind === 'create') {
        body.price_risk = {};
        body.frontend_version = frontendVersion;
        body.related_templates = [];
    } else {
        body.frontend_version = frontendVersion;
    }
    return body;
}

// ── what a body says, as terms ──

/**
 * The values a body asks for, named as readTemplateRow names what a row shows. A term is absent when the body does not ask for it (`user_member_limit: {}` asks for nothing: the platform's
 * default stands). Used both ways: body → what a read-back must show; body ↔ row → what an edit would change besides what was asked.
 */
export function termsOfBody(b) {
    const t = {};
    t.activity_name = b.essential_info.activity_name;
    t.promotion_channel = b.essential_info.promotion_channel;
    t.claim_start_ts_second = b.claim_time_config.claim_start_ts_second;
    t.claim_end_ts_second = b.claim_time_config.claim_end_ts_second;
    const gd = b.grads_discount;
    t.discount_type = gd.discount_type;
    if (gd.discount_type === DISCOUNT_TYPE.REDUCE) {
        t.threshold_amount_fen = gd.discount_moneys[0].threshold_amount_fen;
        t.discount_amount_fen = gd.discount_moneys[0].discount_amount_fen;
    } else {
        t.threshold_amount_fen = gd.discount_rates[0].threshold_amount_fen;
        t.discount_rate = gd.discount_rates[0].discount_rate;
        t.max_discount_amount_fen = gd.discount_rates[0].max_discount_amount_fen;
    }
    const u = b.use_time_config;
    if (u) {
        t.use_time_type = u.use_time_type;
        if (u.use_time_type === USE_TIME_TYPE.ABSOLUTE) { t.use_start_ts_second = u.use_start_ts_second; t.use_end_ts_second = u.use_end_ts_second; }
        else t.valid_seconds_after_claim = u.valid_seconds_after_claim;
    }
    const m = b.user_member_limit;
    if (m && m.claim_member_limit_type !== undefined) { t.claim_member_limit_type = m.claim_member_limit_type; t.use_member_limit_type = m.use_member_limit_type; }
    const a = b.amount_config;
    if (a.day_stock !== undefined) t.day_stock = a.day_stock;
    t.total_stock = a.total_stock;
    t.user_claim_total_amount = a.user_claim_total_amount;
    t.user_claim_day_amount = a.user_claim_day_amount;
    t.user_has_valid_coupon_amount = a.user_has_valid_coupon_amount;
    t.auto_renewal = b.advanced_config.auto_renewal;
    t.auto_remind_open = b.advanced_config.auto_remind_open;
    t.long_time_valid = b.advanced_config.long_time_valid;
    // the crowd of a 复购券 / 定向人群优惠券 rides every edit of one (the page's form requires it): it is read back from the row's crowd_infos[0].crowd_id
    if (b.user_limit && Array.isArray(b.user_limit.crow_ids) && b.user_limit.crow_ids.length === 1) t.crowd_id = b.user_limit.crow_ids[0];
    return t;
}

/** The terms the form rebuild would CHANGE on the template although the caller did not ask: [{ term, now, would }]. `asked` is the set of term names the caller asked to change. */
export function untouchedChanges(rowTerms, bodyTerms, asked = new Set()) {
    const out = [];
    for (const [k, would] of Object.entries(bodyTerms)) {
        if (asked.has(k)) continue;
        const now = rowTerms[k];
        if (now === undefined) continue;     // the row does not show it: nothing to compare (the read-back lists it as not found)
        if (JSON.stringify(now) !== JSON.stringify(would)) out.push({ term: k, now, would });
    }
    return out;
}

// ── exposure ──

/**
 * What the coupon can cost the seller at most: the face value is the seller's (cost_bearer), so the exposure is total_stock × face value. Unlimited stock has no ceiling, and a 折扣券 with no
 * 折扣上限 has none per coupon either. Integer arithmetic on 分; `maxYuan` is text.
 */
export function exposureOf(body) {
    const gd = body.grads_discount;
    const stock = body.amount_config.total_stock;
    let perFen = null;
    let note = null;
    if (gd.discount_type === DISCOUNT_TYPE.REDUCE) perFen = gd.discount_moneys[0].discount_amount_fen;
    else if (gd.discount_rates[0].max_discount_amount_fen > 0) { perFen = gd.discount_rates[0].max_discount_amount_fen; note = '折扣券: the face value is capped by 折扣上限'; }
    else note = '折扣券 without a 折扣上限: the discount per coupon has no ceiling';
    const unlimited = stock === -1;
    const bounded = !unlimited && perFen !== null;
    let maxFen = null;
    if (bounded) maxFen = BigInt(stock) * BigInt(perFen);
    const text = maxFen === null ? null : `${maxFen / 100n}.${String(maxFen % 100n).padStart(2, '0')}`;
    return {
        totalStock: stock,
        unlimited,
        faceValueYuan: perFen === null ? null : yuanText(perFen),
        maxYuan: text,
        words: unlimited ? '不限量: 总库存没有上限，最大曝光没有上限（只受每人限领与领券人数约束）' : bounded ? `最大曝光 = ${stock} 张 × ${yuanText(perFen)} 元 = ${text} 元（商家承担）` : '没有可算的上限',
        ...(note ? { note } : {}),
    };
}

// ── the page's validators, on the final form ──

const num = (n) => (Number.isInteger(n) ? String(n) : String(Number(n.toFixed(10))));

/** 开始 / 结束时间 (validateClaimTime's time part, mod 15560 @24813-30101). `picked` is true for a window the caller chose (the picker offers no day before today). */
export function claimTimeProblems(form, { nowTs, picked = false } = {}) {
    if (Number(form.channel) === CHANNEL.RED_BRAND_LIVE && form.claim.type === CLAIM_TYPE.LONG_TERM) return [];
    const { startTs, endTs } = form.claim;
    if (!startTs) return ['请选择开始时间'];
    if (!endTs) return ['请选择结束时间'];
    const out = [];
    if (!(startTs < endTs)) out.push('开始时间需要小于结束时间');
    if (picked && nowTs !== undefined && startTs < beijingDayStartTs(nowTs)) out.push('领取时间不能选今天之前的日期（页面的日期选择器不给选）');
    if (endTs > addYears(startTs, 2)) out.push(Number(form.channel) === CHANNEL.FANS_STORE ? '粉丝券的领取时间需要小于等于 2 年' : '券的领取时间需要小于等于两年');
    return out;
}

/** 使用时间 (validateUseTimeRadio, @32835-33195). */
export function useTimeProblems(form) {
    const u = form.use;
    if (!u || !u.type) return ['请选择使用时间'];
    const out = [];
    if (u.type === USE_TYPE.RELATIVE_DAYS) {
        const preset = Number(form.channel) === CHANNEL.CART_SURPRISE;
        if (!u.relativeDays || u.relativeDays <= 0) out.push('请选择可用时间');
        else if (preset ? ![3, 1, 0.25].includes(u.relativeDays) : !Number.isInteger(u.relativeDays)) out.push('请输入正整数');
        if (Number(form.channel) === CHANNEL.LIVING_NEW_CUSTOMER && u.relativeDays > 7) out.push('店播新人券可用天数不可超过7天');
    }
    return out;
}

/**
 * 券面额 (validateDiscountMoneys @32365-35500 and validateDiscountRate). `floors` carries what the page reads before judging: `newcomerMinFen` (GET coupon/newcomer/min_discount, 分) for a 店铺新客券,
 * `auto` ({ minDiscountAmount, noThresholdId, minDiscountRatio, fullMinusId }, from GET coupon/auto/min_discount_fans_exclusive) for 全网自动推广券 / 定向人群优惠券 of a store-wide scope.
 */
export function discountProblems(form, floors = {}) {
    const ch = Number(form.channel);
    const d = form.discount;
    const out = [];
    if (d.type === DISCOUNT_TYPE.REDUCE) {
        if (!Array.isArray(d.moneys) || d.moneys.length !== 1) return ['券面额只能配置一档（页面 min:1, max:1）'];
        for (const v of d.moneys) {      // exactly one tier (above): the page's duplicate-tier checks cannot fire
            if (!Number.isInteger(v.threshold) || v.threshold < 0) return ['门槛需要是大于等于 0 的整数'];
            if (!Number.isInteger(v.discount) || v.discount <= 0) return ['优惠必须是正整数'];
            if (v.threshold > 0 && v.discount > v.threshold) return ['门槛金额需大于优惠金额'];
            if (v.threshold > MAX_YUAN || v.discount > MAX_YUAN) return ['门槛和减免金额需要是 0 ～ 990000 的整数'];
            let special = null;
            switch (ch) {
                case CHANNEL.CART_SURPRISE:
                    if (v.threshold === 0 && v.discount < 5) special = '购物车惊喜券 无门槛券面额需要大于等于 5 元';
                    else if (v.threshold > 0 && v.discount * 100 < v.threshold) special = `优惠力度过小, 购物车惊喜券折扣比例需为30%～99%, 减额可填写的区间为¥${num(v.threshold / 100)}～¥${num(v.threshold * 7 / 10)}`;
                    else if (v.threshold > 0 && v.discount * 10 > v.threshold * 7) special = `优惠力度过大, 购物车惊喜券折扣比例需为30%～99%, 减额可填写的区间为¥${num(v.threshold / 100)}～¥${num(v.threshold * 7 / 10)}`;
                    break;
                case CHANNEL.AUTO:
                case CHANNEL.TARGET_CROWD:
                    if (form.couponType === SCOPE.STORE && floors.auto) special = autoFloorProblem(d.moneys, floors.auto);
                    break;
                case CHANNEL.NEW_CUSTOMER:
                    if (floors.newcomerMinFen !== undefined && v.discount < Number((floors.newcomerMinFen / 100).toFixed(2))) special = `优惠力度过小，立减面额需高于${(floors.newcomerMinFen / 100).toFixed(2)}元`;
                    break;
                case CHANNEL.LIVING_NEW_CUSTOMER:
                    if (v.threshold > 0 && v.discount / v.threshold > 0.5) special = '店播新人券 优惠最高为5折';
                    break;
                default:
            }
            if (special) return [special];
            if (ch !== CHANNEL.LIVING_NEW_CUSTOMER && ch !== CHANNEL.CART_SURPRISE) {
                const low = AUTO_FLOOR_CHANNELS.includes(ch);      // 1% … 70% (30%～99%) for these, 2% … 70% (30%～98%) for the rest
                const lowOk = low ? v.discount * 100 >= v.threshold : v.discount * 50 >= v.threshold;
                const range = `减额可填写的区间为¥${num(low ? v.threshold / 100 : v.threshold / 50)}～¥${num(v.threshold * 7 / 10)}`;
                if (v.threshold > 0 && !lowOk) return [`优惠力度过小, 折扣比例需为30%～${low ? 99 : 98}%, ${range}`];
                if (v.threshold > 0 && v.discount * 10 > v.threshold * 7) return [`优惠力度过大, 折扣比例需为30%～${low ? 99 : 98}%, ${range}`];
            }
        }
    } else {
        if (!Array.isArray(d.rates) || d.rates.length !== 1) return ['折扣券只能配置一档'];
        for (const s of d.rates) {
            if (!Number.isInteger(s.threshold) || s.threshold < 0) return ['门槛需要是正整数'];
            if (s.threshold < 10) return ['金额应在10元以上'];
            if (ch === CHANNEL.CART_SURPRISE) { if (!Number.isInteger(s.maxDiscount) || s.maxDiscount < 0) return ['折扣上限需要是正整数']; }
            else if (!Number.isInteger(s.maxDiscount) || s.maxDiscount < 1) return ['折扣上限需要是正整数'];
            if (ch === CHANNEL.CART_SURPRISE) { if (!Number.isInteger(s.discount) || s.discount < 30 || s.discount > 99) return ['折扣比例需要是 30 ～ 99 的整数']; }
            else if (ch === CHANNEL.LIVING_NEW_CUSTOMER) { if (s.discount > 50) return ['店播新人券 优惠最高为5折']; }
            else if (!Number.isInteger(s.discount) || s.discount < 30 || s.discount > 98) return ['折扣比例需要是 30 ～ 98 的整数'];
        }
    }
    return out;
}

/**
 * The AUTO / TARGET_CROWD rule of O() (@30353-32123): the coupon must not be more generous than the shop's existing 粉丝专享券 of an overlapping claim window. `auto` is what the two reads
 * answered: { minDiscountAmount (元, threshold 0), noThresholdId, minDiscountRatio (pay fraction, threshold 1), fullMinusId }; 0 / null mean the shop has no such fans coupon.
 */
export function autoFloorProblem(moneys, auto) {
    for (const r of moneys) {
        if (typeof r.threshold !== 'number' || typeof r.discount !== 'number') return undefined;
        if (r.threshold === 0) {
            if (auto.minDiscountAmount && r.discount > auto.minDiscountAmount) {
                return `当前券的减免金额需要小于等于${auto.minDiscountAmount}元。全网自动推广的无门槛券的减免金额需要小于等于粉丝专享无门槛券金额，已有粉丝专享券（薯券模板id ${auto.noThresholdId}）的减免金额为${auto.minDiscountAmount}元`;
            }
        } else {
            const pay = (r.threshold - r.discount) / r.threshold;
            if (auto.minDiscountRatio && pay < auto.minDiscountRatio) {
                const w = String(Number(String(Math.round(auto.minDiscountRatio * 100)).replace(/0+$/, '')));      // the page's z0: the percent without its trailing zeros ("90" → 9, "85" → 85)
                return `当前券的折扣率需要小于等于${w}折。全网自动推广有门槛券的折扣率需小于等于粉丝专享有门槛券的折扣率，已有粉丝专享券（薯券模板id ${auto.fullMinusId}）的折扣率为${w}折`;
            }
        }
    }
    return undefined;
}

/**
 * 发行总量 / 每人限领 (validateTotalStock, validateUserClaimTotalAmount @35500-38437). `initial` is the form as the page opened it (an edit): an ongoing coupon's limited totals may only go up,
 * and an ongoing coupon that was unlimited cannot be made limited (the page disables the 限量 option).
 */
export function stockProblems(form, { formType = 'create', status, initial } = {}) {
    const out = [];
    const ch = Number(form.channel);
    const total = form.amount.totalStock;
    const per = form.amount.perUserTotal;
    const day = form.amount.perUserDay;
    const positive = (s) => !s.type || (typeof s.amount === 'number' && Number.isInteger(s.amount) && s.amount > 0);
    if (!positive(total)) out.push('发行总量请输入正整数');
    if (!positive(per)) out.push('每人限领请输入正整数');
    if (day.type && !(typeof day.amount === 'number' && Number.isInteger(day.amount) && day.amount > 0)) out.push('每人每日限领请输入正整数');
    if (PER_USER_ONE_CHANNELS.includes(ch) && per.type && per.amount !== 1) out.push('粉丝券/新客券/店播新人券每人限领只能为 1 张');
    if (per.type && total.type && typeof per.amount === 'number' && typeof total.amount === 'number' && per.amount > total.amount) out.push('每人限领不能大于发行总量');
    if (formType === 'edit' && status === STATUS.ONGOING && initial) {
        const was = initial.amount;
        if (total.type && !was.totalStock.type) out.push('进行中的券原来不限量，页面不给改成限量');
        else if (total.type && was.totalStock.type && total.amount < was.totalStock.amount) out.push('进行中限量时发行总量只能增加不能减少');
        if (per.type && !was.perUserTotal.type) out.push('进行中的券原来每人不限领，页面不给改成限领');
        else if (per.type && was.perUserTotal.type && per.amount < was.perUserTotal.amount) out.push('进行中限量时每人限领只能增加不能减少');
    }
    return out;
}

/** 生效人群: the visible 会员 control is required and offers only its own options. */
export function memberProblems(form) {
    const options = MEMBER_OPTIONS[Number(form.channel)];
    if (!options) return form.memberLimit === undefined ? [] : [`渠道 ${form.channel} 没有「生效人群」选项，页面不会发 user_member_limit 的取值`];
    return options.includes(form.memberLimit) ? [] : ['请选择生效人群'];
}

/** 活动名称: required, 50 characters (30 for the live channels). */
export function activityNameProblems(form) {
    const name = form.activityName;
    if (typeof name !== 'string' || name.trim() === '') return ['请填写优惠券活动名称'];
    const live = Number(form.channel) === CHANNEL.RED_BRAND_LIVE;
    const max = live ? MAX_NAME_UNITS_LIVE : MAX_NAME_UNITS;
    return name.length > max ? [`活动名称最多 ${max} 个字（页面输入框 maxLength ${max}）`] : [];
}

/** 适用范围 = 指定商品 on create needs at least one item ("请选择商品"). */
export function itemProblems(form, { formType = 'create' } = {}) {
    if (form.couponType !== SCOPE.GOODS || formType !== 'create') return [];
    const ids = form.itemLimit?.allowedItemIds;
    return Array.isArray(ids) && ids.length > 0 ? [] : ['请选择商品'];
}

/** Everything the page's submit would validate that needs no read. */
export function formProblems(form, { formType = 'create', status, initial, nowTs, claimPicked = false, floors = {} } = {}) {
    return [
        ...activityNameProblems(form), ...itemProblems(form, { formType }), ...memberProblems(form), ...claimTimeProblems(form, { nowTs, picked: claimPicked }),
        ...useTimeProblems(form), ...discountProblems(form, floors), ...stockProblems(form, { formType, status, initial }),
    ];
}

/**
 * The page's 「有券折扣低于5折」 confirm (5014.270564cb.js @132060-132259): shown when the cheapest tier pays less than half — for 满减 with a threshold the discount is more than half of it, for
 * 折扣券 the percent is below 50. A coupon with no threshold never triggers it. Returns the ratio the page computes (null when there is none).
 */
export function lowDiscountRatio(form) {
    const d = form.discount;
    const rows = d.type === DISCOUNT_TYPE.REDUCE ? d.moneys : d.rates;
    if (!rows.length) return null;
    const ratio = rows.reduce((m, r) => Math.min(m, d.type === DISCOUNT_TYPE.REDUCE ? 1 - r.discount / r.threshold : r.discount / 100), 1);
    return Number.isNaN(ratio) ? null : ratio;
}
export const needsLowDiscountConfirm = (form) => { const u = lowDiscountRatio(form); return u !== null && u > 0 && u < 0.5; };

// ── the platform-state reads the page's validators make (GETs) ──

/** coupon/promotion_channels → Map channel → { name, enabled, types }. The shape was seen live (the 券中心 capture). */
export function readChannelCatalog(data) {
    if (!isObject(data) || !Array.isArray(data.groups)) throw changed('the channel catalog has no groups list');
    const out = new Map();
    for (const g of data.groups) {
        if (!isObject(g) || !Array.isArray(g.indicators)) throw changed('a channel group has no indicators list');
        for (const i of g.indicators) {
            if (!isObject(i) || !whole(i.promotion_channel) || typeof i.enable !== 'boolean' || !Array.isArray(i.types) || !i.types.every(whole)) {
                throw changed('a channel of the catalog lacks promotion_channel / enable / types');
            }
            out.set(i.promotion_channel, { name: typeof i.promotion_channel_name === 'string' ? i.promotion_channel_name : null, enabled: i.enable, types: [...i.types] });
        }
    }
    return out;
}

/** The page's channel gate: the channel is listed and enabled, and the chosen scope is one of its types. Returns problems. */
export function channelProblems(catalog, channel, scope) {
    const c = catalog.get(channel);
    if (!c) return [`当前推广渠道已失效（渠道 ${channel} 不在渠道目录里）`];
    if (!c.enabled) return [`渠道 ${channel} 正在优化中, 暂时无法创建`];
    if (!c.types.includes(scope)) return [`渠道 ${channel} 不支持适用范围 ${scope}（它的类型是 ${c.types.join('、')}）`];
    return [];
}

/**
 * GET coupon/newcomer/min_discount → the platform's minimum 立减面额 in 分. The page reads `minDiscount` of the camelCased answer (wire min_discount) and divides by 100; an answer without it is
 * "no floor" to the page — a display default, so here it is a changed answer. Seen live 2026-10-13: {data: {min_discount: 300}} (分: 3 元).
 */
export function readNewcomerMinDiscount(data) {
    if (!isObject(data) || typeof data.min_discount !== 'number' || !Number.isFinite(data.min_discount) || data.min_discount < 0) {
        throw changed('coupon/newcomer/min_discount answered without a numeric min_discount (分): the 店铺新客券 floor cannot be checked');
    }
    return data.min_discount;
}

/**
 * GET coupon/newcomer/template?claim_start_ts_second&claim_end_ts_second&template_id= → whether a 店铺新客券 already covers the window (the page reads `template`). Seen live 2026-10-13
 * (an account with no 店铺新客券, a window nobody covers): HTTP 200, code 0, success true, 成功, **data: null** — the platform's "there is none"; read as no overlap (the platform
 * still enforces its own rule on the create). An answer with a template has not been seen.
 */
export function readNewcomerOverlap(data) {
    if (data === null) return { overlaps: false };
    if (!isObject(data)) throw changed('coupon/newcomer/template answered without a data object');
    if (data.template === undefined || data.template === null) return { overlaps: false };
    if (!isObject(data.template)) throw changed('coupon/newcomer/template: template is neither an object nor empty');
    return { overlaps: true };
}

/**
 * The two GETs of coupon/auto/min_discount_fans_exclusive (threshold_amount_fen 0 and 1) → { minDiscountAmount (元), noThresholdId, minDiscountRatio, fullMinusId }. Seen live 2026-10-13
 * (an account with no 店铺粉丝专享券): HTTP 200, code 0, success true, "success", **data: null** — "there is none", read as no floor. An answer with a template has not been seen.
 */
export function readAutoFloor(dataZero, dataOne) {
    const parse = (data, which) => {
        if (data === null) return null;
        if (!isObject(data)) throw changed(`coupon/auto/min_discount_fans_exclusive (${which}) answered without a data object`);
        const tpl = data.template;
        if (tpl === undefined || tpl === null) return null;
        if (!isObject(tpl)) throw changed(`coupon/auto/min_discount_fans_exclusive (${which}): template is neither an object nor empty`);
        if (!isObject(tpl.discount_info)) throw changed(`coupon/auto/min_discount_fans_exclusive (${which}): the template has no discount_info`);
        return tpl;
    };
    const zero = parse(dataZero, 'threshold 0');
    const one = parse(dataOne, 'threshold 1');
    const out = { minDiscountAmount: 0, noThresholdId: undefined, minDiscountRatio: 0, fullMinusId: '' };
    if (zero) {
        const fen = zero.discount_info.discount_amount_fen;
        if (fen !== undefined && fen !== null && !whole(fen)) throw changed('coupon/auto/min_discount_fans_exclusive (threshold 0): discount_amount_fen is not a whole number');
        out.minDiscountAmount = (fen || 0) / 100;
        out.noThresholdId = isObject(zero.basic_info) ? zero.basic_info.template_id : undefined;
    }
    if (one) {
        const di = one.discount_info;
        if (di.discount_type === DISCOUNT_TYPE.DISCOUNT) {
            if (!whole(di.discount_rate)) throw changed('coupon/auto/min_discount_fans_exclusive (threshold 1): discount_rate is not a whole number');
            out.minDiscountRatio = di.discount_rate / 1000;
        } else if (di.discount_type === DISCOUNT_TYPE.REDUCE) {
            if (!whole(di.threshold_amount_fen) || di.threshold_amount_fen <= 0 || (di.discount_amount_fen !== undefined && di.discount_amount_fen !== null && !whole(di.discount_amount_fen))) {
                throw changed('coupon/auto/min_discount_fans_exclusive (threshold 1): the 满减 row has no usable threshold_amount_fen / discount_amount_fen');
            }
            out.minDiscountRatio = (di.threshold_amount_fen - (di.discount_amount_fen || 0)) / di.threshold_amount_fen;
        } else throw changed('coupon/auto/min_discount_fans_exclusive (threshold 1): discount_type is neither 0 nor 1');
        out.fullMinusId = isObject(one.basic_info) && typeof one.basic_info.template_id === 'string' ? one.basic_info.template_id : '';
    }
    return out;
}

/** Query of coupon/newcomer/template in the page's key order (claimStartTsSecond, claimEndTsSecond, templateId): templateId is "" on a create. */
export const newcomerTemplateQuery = ({ startTs, endTs, templateId = '' }) => ({ claim_start_ts_second: startTs, claim_end_ts_second: endTs, template_id: templateId });
/** Query of coupon/auto/min_discount_fans_exclusive (claimStartTsSecond, claimEndTsSecond, thresholdAmountFen). */
export const autoFloorQuery = ({ startTs, endTs, thresholdFen }) => ({ claim_start_ts_second: startTs, claim_end_ts_second: endTs, threshold_amount_fen: thresholdFen });

/** The period text the page puts into the 店铺新客券 overlap message (YYYY-MM-DD HH:mm:ss, Beijing). */
export function beijingText(ts) {
    const d = new Date((ts + 8 * 3600) * 1000);
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}`;
}

// ── the write registry's body checks (src/write-guard.mjs) ──

/** Shared by create and edit: the parts of the body whose shape is the page's in both. Returns a problem text or null. */
function commonProblem(b, channelOk) {
    const flag = bypassFlagIn(b);
    if (flag) return `the body carries ${flag}: the page never sets a "continue anyway" flag on a coupon`;
    const e = b.essential_info;
    if (!isObject(e)) return 'essential_info must be an object';
    const ch = e.promotion_channel;
    if (!whole(ch) || !channelOk(ch)) return `essential_info.promotion_channel ${JSON.stringify(ch)} is not a channel this write sends`;
    if (typeof e.activity_name !== 'string' || e.activity_name.trim() === '') return 'essential_info.activity_name must be a non-empty text';
    const live = ch === CHANNEL.RED_BRAND_LIVE || ch === CHANNEL.COUPON_SENDER_LIVE;
    if (e.activity_name.length > (live ? MAX_NAME_UNITS_LIVE : MAX_NAME_UNITS)) return `essential_info.activity_name is longer than the page's ${live ? MAX_NAME_UNITS_LIVE : MAX_NAME_UNITS}`;
    const c = b.claim_time_config;
    if (!isObject(c) || Object.keys(c).sort().join() !== 'claim_end_ts_second,claim_start_ts_second') return 'claim_time_config must be {claim_start_ts_second, claim_end_ts_second}';
    if (!whole(c.claim_start_ts_second) || !whole(c.claim_end_ts_second) || c.claim_start_ts_second <= 0) return 'claim_time_config holds Unix seconds (whole numbers)';
    if (!(c.claim_start_ts_second < c.claim_end_ts_second)) return 'claim_time_config: the start must be before the end (开始时间需要小于结束时间)';
    if (c.claim_end_ts_second > addYears(c.claim_start_ts_second, 2)) return 'claim_time_config: the window is longer than two years (券的领取时间需要小于等于两年)';
    const g = b.grads_discount;
    if (!isObject(g) || Object.keys(g).sort().join() !== 'discount_moneys,discount_rates,discount_type') return 'grads_discount must be {discount_type, discount_moneys, discount_rates}';
    if (g.discount_type === DISCOUNT_TYPE.REDUCE) {
        if (!Array.isArray(g.discount_rates) || g.discount_rates.length !== 0) return 'a 满减券 carries no discount_rates';
        if (!Array.isArray(g.discount_moneys) || g.discount_moneys.length !== 1) return 'discount_moneys must be exactly one row (the page: min 1, max 1)';
        const r = g.discount_moneys[0];
        if (!isObject(r) || Object.keys(r).sort().join() !== 'discount_amount_fen,threshold_amount_fen') return 'a discount_moneys row is {threshold_amount_fen, discount_amount_fen}';
        for (const k of ['threshold_amount_fen', 'discount_amount_fen']) {
            if (!whole(r[k]) || r[k] % 100 !== 0 || r[k] < 0 || r[k] > MAX_YUAN * 100) return `${k} must be a whole number of 元 in 分 (the page's 100 × integer, at most ${MAX_YUAN} 元)`;
        }
        if (r.discount_amount_fen <= 0) return 'discount_amount_fen must be above 0 (优惠必须是正整数)';
        if (r.threshold_amount_fen > 0 && r.discount_amount_fen > r.threshold_amount_fen) return 'the discount may not exceed the threshold (门槛金额需大于优惠金额)';
    } else if (g.discount_type === DISCOUNT_TYPE.DISCOUNT) {
        if (!Array.isArray(g.discount_moneys) || g.discount_moneys.length !== 0) return 'a 折扣券 carries no discount_moneys';
        if (!Array.isArray(g.discount_rates) || g.discount_rates.length !== 1) return 'discount_rates must be exactly one row';
        const r = g.discount_rates[0];
        if (!isObject(r) || Object.keys(r).sort().join() !== 'discount_rate,max_discount_amount_fen,threshold_amount_fen') return 'a discount_rates row is {threshold_amount_fen, discount_rate, max_discount_amount_fen}';
        if (!whole(r.threshold_amount_fen) || r.threshold_amount_fen % 100 !== 0 || r.threshold_amount_fen < 1000) return 'threshold_amount_fen must be whole 元 of at least 10 元 (金额应在10元以上)';
        if (!whole(r.discount_rate) || r.discount_rate % 10 !== 0 || r.discount_rate < 300 || r.discount_rate > 990) return 'discount_rate is the percent × 10 (30 ～ 99 %)';
        if (!whole(r.max_discount_amount_fen) || r.max_discount_amount_fen % 100 !== 0 || r.max_discount_amount_fen < 0) return 'max_discount_amount_fen must be whole 元 in 分';
    } else return `discount_type must be 0 (满减券) or 1 (折扣券) (got ${JSON.stringify(g.discount_type)})`;
    const u = b.use_time_config;
    if (u !== undefined) {
        if (!isObject(u)) return 'use_time_config must be an object';
        if (u.use_time_type === USE_TIME_TYPE.ABSOLUTE) {
            if (Object.keys(u).sort().join() !== 'use_end_ts_second,use_start_ts_second,use_time_type') return 'use_time_config of type 1 is {use_time_type, use_start_ts_second, use_end_ts_second}';
            if (u.use_start_ts_second !== c.claim_start_ts_second || u.use_end_ts_second !== c.claim_end_ts_second) return 'use_time_config of type 1 is the claim window (the page\'s "同领取时间")';
        } else if (u.use_time_type === USE_TIME_TYPE.RELATIVE) {
            if (Object.keys(u).sort().join() !== 'use_time_type,valid_seconds_after_claim') return 'use_time_config of type 2 is {use_time_type, valid_seconds_after_claim}';
            if (!whole(u.valid_seconds_after_claim) || u.valid_seconds_after_claim <= 0) return 'valid_seconds_after_claim must be a positive whole number of seconds';
            if (ch !== CHANNEL.CART_SURPRISE && u.valid_seconds_after_claim % DAY_SECONDS !== 0) return 'valid_seconds_after_claim must be whole days (the page takes integer days; only 购物车惊喜券 offers 6 hours)';
        } else return 'use_time_config.use_time_type must be 1 or 2';
    } else return 'use_time_config is required (请选择使用时间)';
    const m = b.user_member_limit;
    if (!isObject(m)) return 'user_member_limit must be an object';
    const mk = Object.keys(m);
    if (mk.length) {
        if (mk.sort().join() !== 'claim_member_limit_type,use_member_limit_type' || m.claim_member_limit_type !== m.use_member_limit_type) return 'user_member_limit is {} or both types alike';
        const allowed = MEMBER_OPTIONS[ch];
        if (!allowed) return `channel ${ch} has no 生效人群 control: the page sends user_member_limit {}`;
        if (!allowed.includes(m.claim_member_limit_type)) return `user_member_limit ${m.claim_member_limit_type} is not an option of channel ${ch}`;
    } else if (MEMBER_OPTIONS[ch]) return `channel ${ch}'s 生效人群 control is visible: user_member_limit must carry the chosen type`;
    const a = b.amount_config;
    if (!isObject(a)) return 'amount_config must be an object';
    const ak = Object.keys(a).filter((k) => k !== 'day_stock').sort().join();
    if (ak !== 'total_stock,user_claim_day_amount,user_claim_total_amount,user_has_valid_coupon_amount') return 'amount_config is {total_stock, user_claim_total_amount, user_claim_day_amount, user_has_valid_coupon_amount} (and day_stock)';
    if ('day_stock' in a && (!whole(a.day_stock) || a.day_stock <= 0)) return 'day_stock must be a positive whole number';
    for (const k of ['total_stock', 'user_claim_total_amount', 'user_claim_day_amount']) {
        if (!whole(a[k]) || (a[k] !== -1 && a[k] <= 0)) return `${k} must be -1 (unlimited) or a positive whole number of 张 (got ${JSON.stringify(a[k])})`;
    }
    if (a.user_has_valid_coupon_amount !== (a.user_claim_total_amount === -1 ? 1 : -1)) return 'user_has_valid_coupon_amount is 1 when the per-person limit is unlimited and -1 otherwise (the page\'s rule)';
    if (a.total_stock !== -1 && a.user_claim_total_amount !== -1 && a.user_claim_total_amount > a.total_stock) return 'the per-person limit may not exceed the total (每人限领不能大于发行总量)';
    if (PER_USER_ONE_CHANNELS.includes(ch) && a.user_claim_total_amount !== 1) return `channel ${ch}: the per-person limit is 1 (粉丝券/新客券/店播新人券每人限领只能为 1 张)`;
    const adv = b.advanced_config;
    if (!isObject(adv) || Object.keys(adv).sort().join() !== 'auto_remind_open,auto_renewal,long_time_valid') return 'advanced_config must be {auto_renewal, auto_remind_open, long_time_valid} (original_template_id is the copy form: not built)';
    for (const k of ['auto_renewal', 'auto_remind_open', 'long_time_valid']) if (typeof adv[k] !== 'boolean') return `advanced_config.${k} must be true or false`;
    const hours = adv.long_time_valid ? Infinity : Math.trunc((c.claim_end_ts_second - c.claim_start_ts_second) / 3600);
    if (adv.auto_renewal && hours < 720) return 'auto_renewal needs a claim window of at least 720 hours (the page disables it below)';
    if (adv.auto_remind_open && hours < 48) return 'auto_remind_open needs a claim window of at least 48 hours (the page disables it below)';
    if (typeof b.frontend_version !== 'string') return 'frontend_version must be a text (the page\'s entry label)';
    return null;
}

/** The registry's `check` of coupon.template.create: the page's create body for the channels this tool creates. */
export function couponCreateProblem(b) {
    const base = commonProblem(b, (ch) => CREATE_CHANNELS.includes(ch));
    if (base) return base;
    const ch = b.essential_info.promotion_channel;
    if (Object.keys(b.essential_info).sort().join() !== 'activity_name,promotion_channel') return 'essential_info is {activity_name, promotion_channel}: the hidden 券面名称 is not sent';
    if (b.grads_discount.discount_type !== DISCOUNT_TYPE.REDUCE) return 'this write creates 满减券 only (the 折扣券 form is channel 39\'s)';
    const r = b.grads_discount.discount_moneys[0];
    if (ch === CHANNEL.NEW_CUSTOMER && r.threshold_amount_fen !== 0) return 'a 店铺新客券 is 无门槛 only (the page offers no threshold for it)';
    if (r.threshold_amount_fen > 0) {      // only a 全网自动推广券 has one: 1 % … 70 % of it (30%～99%)
        if (r.discount_amount_fen * 100 < r.threshold_amount_fen) return 'the discount is below 1 % of the threshold (优惠力度过小)';
        if (r.discount_amount_fen * 10 > r.threshold_amount_fen * 7) return 'the discount is above 70 % of the threshold (优惠力度过大)';
    }
    if (b.advanced_config.long_time_valid !== false) return 'long_time_valid must be false for this channel (only the live channels have 长期)';
    if ('item_limit' in b) {
        if (ch !== CHANNEL.AUTO) return 'item_limit: a 店铺新客券 is store-wide only (适用范围 types [0])';
        const il = b.item_limit;
        if (!isObject(il) || Object.keys(il).join() !== 'allowed_item_ids') return 'item_limit is {allowed_item_ids: [ids]}';
        const ids = il.allowed_item_ids;
        if (!Array.isArray(ids) || ids.length === 0 || ids.length > MAX_ITEMS || !ids.every((x) => typeof x === 'string' && ITEM_ID.test(x)) || new Set(ids).size !== ids.length) return `allowed_item_ids is a list of 1 to ${MAX_ITEMS} distinct item ids`;
    }
    if ('user_limit' in b || 'sender_limit' in b || 'host_limit' in b) return 'user_limit / sender_limit / host_limit are other channels\' (not built)';
    if (!isObject(b.price_risk) || Object.keys(b.price_risk).length !== 0) return 'price_risk must be {} (the page sends it empty on a create)';
    if (!Array.isArray(b.related_templates) || b.related_templates.length !== 0) return 'related_templates must be []: this tool never ticks the related 粉丝券 / 复购券 the page offers (one request would create up to three templates)';
    if (!CREATE_FRONTEND_VERSIONS.includes(b.frontend_version)) return `frontend_version must be one of the page's create entries (${CREATE_FRONTEND_VERSIONS.join(', ')})`;
    return null;
}

/** The registry's `check` of coupon.template.edit: the page's edit body (the whole form) of a template of a channel this tool edits. */
export function couponEditProblem(b) {
    const base = commonProblem(b, (ch) => EDIT_CHANNELS.includes(ch));
    if (base) return base;
    const e = b.essential_info;
    if (Object.keys(e).sort().join() !== 'activity_name,promotion_channel,template_id') return 'essential_info is {activity_name, promotion_channel, template_id}';
    if (typeof e.template_id !== 'string' || !TEMPLATE_ID.test(e.template_id)) return 'essential_info.template_id must be the template\'s id';      // 6 – 64 characters: neither "v2" nor "edit" is one
    for (const k of ['price_risk', 'related_templates']) if (k in b) return `${k} is not part of the page's edit body`;
    for (const k of ['item_limit', 'sender_limit', 'host_limit']) if (k in b) return `${k}: item changes, live accounts and hosts are not built in the edit`;
    if ('user_limit' in b) {
        const u = b.user_limit;
        if (![CHANNEL.TARGET_CROWD, CHANNEL.REPEAT_PURCHASE].includes(e.promotion_channel)) return 'user_limit belongs to 复购券 / 定向人群优惠券 only';
        if (!isObject(u) || Object.keys(u).join() !== 'crow_ids' || !Array.isArray(u.crow_ids) || u.crow_ids.length !== 1 || !(typeof u.crow_ids[0] === 'string' ? CROWD_ID.test(u.crow_ids[0]) : whole(u.crow_ids[0]))) {
            return 'user_limit is {crow_ids: [one crowd id]}';
        }
    } else if ([CHANNEL.TARGET_CROWD, CHANNEL.REPEAT_PURCHASE].includes(e.promotion_channel)) return 'a 复购券 / 定向人群优惠券 carries its crowd in user_limit (the page\'s form requires it)';
    if (b.advanced_config.long_time_valid && ![CHANNEL.RED_BRAND_LIVE, CHANNEL.COUPON_SENDER_LIVE].includes(e.promotion_channel)) return 'long_time_valid is true only for the live channels';
    return null;
}

/** The registry's `check` of coupon.template.end: the id in the path is a template id (the registry's "*" would also match "v2" and "edit"). */
export function couponEndProblem(pathname) {
    const m = /^\/api\/edith\/coupon\/templates\/([^/]+)$/.exec(String(pathname));
    if (!m) return 'the path is /api/edith/coupon/templates/<template id>';
    const id = m[1];
    if (id === 'v2' || id === 'edit') return `"${id}" is not a template id: that path is the list / create / edit endpoint`;
    if (!TEMPLATE_ID.test(id)) return 'the template id in the path must be letters, digits, - and _ (6 to 64)';
    return null;
}

// ── read-back ──

/** claim_member_limit_type / use_member_limit_type the platform gave the one real template whose user_member_limit the page had left empty: 全部用户. INFERRED, never asserted as a rule. */
export const DEFAULT_MEMBER_TYPE = MEMBER.ALL;

/**
 * What a read-back must show of a template that was written: the body's terms, and — on a create — a status that is open (待领取 / 领取中). Field names are the wire's.
 */
export function requestedTerms(body, { create = false, templateId } = {}) {
    const t = termsOfBody(body);
    if (templateId !== undefined) t.template_id = templateId;
    if (create) {
        t.open_status = true;
        // `user_member_limit: {}` asks for nothing, and the platform's default is not stated; the one real template read back 1 / 1 (全部用户). INFERRED: a read-back that shows something else is reported.
        if (t.claim_member_limit_type === undefined) { t.claim_member_limit_type = DEFAULT_MEMBER_TYPE; t.use_member_limit_type = DEFAULT_MEMBER_TYPE; }
    }
    return t;
}

/** What the row after shows, for the same names; `open_status` is whether the template is 待领取 / 领取中. */
export function observedTerms(parsedRow, { create = false } = {}) {
    const o = { ...parsedRow.terms };
    delete o.status;
    delete o.finish_ts_second;
    delete o.claimed_amount;
    if (parsedRow.extra.crowdId !== undefined) o.crowd_id = parsedRow.extra.crowdId;
    if (create) o.open_status = parsedRow.terms.status === STATUS.WAITING || parsedRow.terms.status === STATUS.ONGOING;
    return o;
}


// ── what the commands decide from what they read ──

/** coupon-end: the page's 结束 button on this row (884.9cef207d.js @19800-23800): { atDesired } already ended, { conflict } the page offers none, {} it does. */
export function judgeEnd(terms) {
    const ch = terms.promotion_channel;
    const st = terms.status;
    if (!whole(ch) || !whole(st)) throw changed('the template row lacks promotion_channel / display_status: whether the page offers 结束 cannot be told');
    if (isEnded(st)) return { atDesired: true };
    if (st !== STATUS.WAITING && st !== STATUS.ONGOING) return { conflict: `display_status ${st} is neither 待领取 nor 领取中: the page offers 结束 only for those` };
    if (END_HIDDEN_CHANNELS.includes(ch)) return { conflict: `the page offers no 结束 for channel ${ch} (${CHANNEL_LABEL[ch] ?? '?'}): that template is managed by another product` };
    if (END_BLOCKED_WORDS[ch]) return { conflict: END_BLOCKED_WORDS[ch] };
    return {};
}

/** coupon-edit: the page's 编辑 button on this row, plus the one channel this tool does not build. */
export function editGate(terms) {
    const ch = terms.promotion_channel;
    const st = terms.status;
    if (!whole(ch) || !whole(st)) throw changed('the template row lacks promotion_channel / display_status: whether the page offers 编辑 cannot be told');
    if (!PAGE_EDIT_CHANNELS.includes(ch)) return { conflict: `the page offers no 编辑 for channel ${ch} (${CHANNEL_LABEL[ch] ?? '?'})` };
    if (ch === CHANNEL.FANS_STORE) {
        return { conflict: '粉丝专享券: saving one terminates the other 粉丝专享券 whose claim window overlaps it (the page says so and asks to confirm) — that flow is not built; edit it in the page' };
    }
    if (st !== STATUS.WAITING && st !== STATUS.ONGOING) return { conflict: `display_status ${st} (${STATUS_WORDS[st] ?? '?'}): the page offers 编辑 only for 待领取 / 领取中` };
    return {};
}

/** The edit options → the changes asked for (values already in the form's own units); at least one is required. */
export function editChangesFromOptions(o) {
    const c = {};
    if (o.activityName !== undefined) {
        if (typeof o.activityName !== 'string' || o.activityName.trim() === '') throw usageError('--activity-name must be a non-empty text');
        c.activityName = o.activityName;
    }
    if (o.totalStock !== undefined) c.totalStock = stockOption('total-stock', o.totalStock);
    if (o.perUser !== undefined) c.perUser = stockOption('per-user', o.perUser);
    if (o.claimFrom !== undefined || o.claimTo !== undefined) {
        c.claim = {};
        if (o.claimFrom !== undefined) c.claim.startTs = claimTimeOption('claim-from', o.claimFrom);
        if (o.claimTo !== undefined) c.claim.endTs = claimTimeOption('claim-to', o.claimTo);
    }
    if (o.useDays !== undefined && o.useSameAsClaim) throw usageError('give --use-days or --use-same-as-claim, not both');
    if (o.useDays !== undefined) {
        const s = String(o.useDays).trim();
        if (!/^\d+$/.test(s) || Number(s) <= 0) throw usageError(`--use-days must be a positive whole number of days (got "${o.useDays}")`);
        c.use = { type: USE_TYPE.RELATIVE_DAYS, relativeDays: Number(s) };
    } else if (o.useSameAsClaim) c.use = { type: USE_TYPE.SAME_AS_CLAIM, relativeDays: undefined };
    if (o.threshold !== undefined || o.discount !== undefined) {
        c.discount = {};
        if (o.threshold !== undefined) c.discount.threshold = wholeYuanOption('threshold', o.threshold);
        if (o.discount !== undefined) c.discount.discount = wholeYuanOption('discount', o.discount, { min: 1 });
    }
    for (const [name, key] of [['auto-renew', 'autoRenewal'], ['remind', 'autoRemindOpen']]) {
        const v = o[name === 'auto-renew' ? 'autoRenew' : 'remind'];
        if (v === undefined) continue;
        if (v !== 'on' && v !== 'off') throw usageError(`--${name} must be on or off (got "${v}")`);
        c[key] = v === 'on';
    }
    if (Object.keys(c).length === 0) throw usageError('nothing to change: give at least one of --activity-name, --total-stock, --per-user, --claim-from / --claim-to, --use-days / --use-same-as-claim, --threshold / --discount, --auto-renew, --remind');
    return c;
}

/** The changes laid over the form as the page opened it (a new form; the caller normalizes it). */
export function applyChanges(form, c) {
    const f = {
        ...form,
        claim: { ...form.claim },
        use: { ...form.use },
        discount: { ...form.discount, moneys: form.discount.moneys.map((r) => ({ ...r })), rates: form.discount.rates.map((r) => ({ ...r })) },
        amount: { ...form.amount },
        expiration: { ...form.expiration },
    };
    if (c.activityName !== undefined) f.activityName = c.activityName;
    if (c.totalStock) f.amount.totalStock = { ...c.totalStock };
    if (c.perUser) f.amount.perUserTotal = { ...c.perUser };
    if (c.claim) {
        if (c.claim.startTs !== undefined) f.claim.startTs = c.claim.startTs;
        if (c.claim.endTs !== undefined) f.claim.endTs = c.claim.endTs;
    }
    if (c.use) f.use = c.use.type === USE_TYPE.RELATIVE_DAYS ? { type: USE_TYPE.RELATIVE_DAYS, relativeDays: c.use.relativeDays } : { type: USE_TYPE.SAME_AS_CLAIM, relativeDays: undefined };
    if (c.discount) {
        const rows = f.discount.type === DISCOUNT_TYPE.REDUCE ? f.discount.moneys : f.discount.rates;
        if (c.discount.threshold !== undefined && rows[0]) rows[0].threshold = c.discount.threshold;
        if (c.discount.discount !== undefined && rows[0]) rows[0].discount = c.discount.discount;
    }
    if (c.autoRenewal !== undefined) f.expiration.autoRenewal = c.autoRenewal;
    if (c.autoRemindOpen !== undefined) f.expiration.autoRemindOpen = c.autoRemindOpen;
    return f;
}

/** The term names a set of changes is allowed to move (and the ones that follow from them). `rowTerms` decides whether a use window follows the claim window. */
export function askedTerms(c, rowTerms) {
    const a = new Set();
    if (c.activityName !== undefined) a.add('activity_name');
    if (c.totalStock) a.add('total_stock');
    if (c.perUser) { a.add('user_claim_total_amount'); a.add('user_has_valid_coupon_amount'); }
    if (c.claim) {
        if (c.claim.startTs !== undefined) a.add('claim_start_ts_second');
        if (c.claim.endTs !== undefined) a.add('claim_end_ts_second');
        const follows = rowTerms.use_time_type === USE_TIME_TYPE.ABSOLUTE && rowTerms.use_start_ts_second === rowTerms.claim_start_ts_second && rowTerms.use_end_ts_second === rowTerms.claim_end_ts_second;
        if (follows) { a.add('use_start_ts_second'); a.add('use_end_ts_second'); }
    }
    if (c.use) for (const k of ['use_time_type', 'valid_seconds_after_claim', 'use_start_ts_second', 'use_end_ts_second']) a.add(k);
    if (c.discount) { a.add('threshold_amount_fen'); a.add('discount_amount_fen'); }
    if (c.autoRenewal !== undefined) a.add('auto_renewal');
    if (c.autoRemindOpen !== undefined) a.add('auto_remind_open');
    return a;
}

/** The form of the template as the page opens it, and that form with the changes laid over it and the page's reactions applied. */
export function openEditForm(parsed, changes) {
    const initial = rowToForm(parsed);
    const form = normalizeForm(applyChanges(initial, changes), { status: parsed.terms.status });
    return { initial, form };
}

/** The platform-state problems of a claim window (the 店铺新客券 overlap: "同一时间最多只能生效一张券"). */
export function floorProblems({ channel, startTs, endTs }, floors) {
    if (channel === CHANNEL.NEW_CUSTOMER && floors.newcomerOverlaps === true) {
        return [`${beijingText(startTs)} ~ ${beijingText(endTs)} 期间已有新客券，同一时间最多只能生效一张券`];
    }
    return [];
}

const lowDiscountWords = '有券折扣低于5折，请仔细检查设置。另建议设置发行总量，以防资损。';

/**
 * coupon-edit: everything the page's submit would decide, from the template as read and the changes asked for. Pure. Returns { problems, body?, requested?, untouched, exposure?, form?, initial? };
 * a non-empty `problems` means nothing may be sent. `catalog` and `floors` are the reads of the page's validators (readCatalog, readValidatorFloors), `ackLowDiscount` the caller's word on the
 * page's 「低于5折」 confirm.
 */
export function planEdit({ parsed, changes, initial, form, catalog, floors = {}, nowTs, ackLowDiscount = false }) {
    const t = parsed.terms;
    const problems = [];
    const ch = t.promotion_channel;
    const ongoing = t.status === STATUS.ONGOING;
    problems.push(...channelScopeProblems(catalog, initial.channel, initial.couponType));      // the form's channel: a 任务发放 template (13) is channel 11 in the form
    // A 指定商品 template's edit carries its items in item_limit ({allowed_item_ids} added, {del_allowed_item_ids} removed — the page's form, spec §2.4); whether the page's save of an untouched
    // item list sends item_limit at all was never captured, and what the platform does with a body that omits it is not known. Not guessed: the edit of such a template is the page's.
    if (initial.couponType === SCOPE.GOODS) {
        problems.push('这张券的适用范围是指定商品：页面保存时 item_limit（增删商品的 allowed_item_ids / del_allowed_item_ids）带不带、怎么带没有抓到过实时请求，不带它平台怎么处理没有证据——本命令不发指定商品券的编辑（商品增删也没做），请在页面里改');
    }
    if (ongoing) {
        if (changes.claim) problems.push('进行中的券不能改领取时间（页面把领取时间置灰）');
        if (changes.use) problems.push('进行中的券不能改使用时间（页面把使用时间置灰）');
        if (changes.discount) problems.push('进行中的券不能改券面额与门槛（页面把券面额置灰）');
    }
    if (changes.discount && initial.discount.type !== DISCOUNT_TYPE.REDUCE) problems.push('改门槛与面额只做满减券；折扣券的折扣率与上限没有做');
    const allowed = expirationAllowed(form, { status: t.status });
    if (changes.autoRenewal === true && !allowed.autoRenewal) problems.push(`自动续期需要领取时间不少于 720 小时（这张券的领取窗口 ${allowed.hours} 小时，页面把它置灰）`);
    if (changes.autoRemindOpen === true && !allowed.autoRemind) problems.push(`到期提醒需要领取时间不少于 48 小时（这张券的领取窗口 ${allowed.hours} 小时，页面把它置灰）`);
    if (changes.autoRenewal === true && parsed.extra.supportAutoRenew === false) problems.push('这张券 support_auto_renew 为 false：平台不支持自动续期');
    if (changes.autoRemindOpen === true && parsed.extra.supportAutoRemind === false) problems.push('这张券 support_auto_remind 为 false：平台不支持到期提醒');
    problems.push(...formProblems(form, {
        formType: 'edit', status: t.status, initial, nowTs, claimPicked: changes.claim?.startTs !== undefined, floors,
    }));
    problems.push(...floorProblems({ channel: ch, startTs: form.claim.startTs, endTs: form.claim.endTs }, floors));
    if (needsLowDiscountConfirm(form) && !ackLowDiscount) problems.push(`页面会弹确认框「${lowDiscountWords}」：确认请加 --ack-low-discount`);
    if (problems.length) return { problems, untouched: [], form, initial };
    const body = buildCouponBody(form, { kind: 'edit', templateId: parsed.id, frontendVersion: FRONTEND_VERSION.edit });
    const refused = couponEditProblem(body);
    if (refused) return { problems: [`the page's body is not one this tool's write registry accepts: ${refused}`], untouched: [], form, initial, body };
    const bodyTerms = termsOfBody(body);
    const untouched = untouchedChanges(t, bodyTerms, askedTerms(changes, t));
    if (untouched.length) {
        return {
            problems: [`the page's form would also change what was not asked: ${untouched.map((u) => `${u.term} ${JSON.stringify(u.now)} → ${JSON.stringify(u.would)}`).join('; ')} (the page sends the whole form; edit it in the page, or ask for these explicitly)`],
            untouched, form, initial, body,
        };
    }
    return { problems: [], untouched: [], form, initial, body, requested: requestedTerms(body, { templateId: parsed.id }), exposure: exposureOf(body), bodyTerms };
}

/** The scope the page would silently switch away from when the channel does not offer it, and a channel that is gone from the catalog. */
function channelScopeProblems(catalog, channel, scope) {
    const c = catalog.get(channel);
    if (!c) return [`当前推广渠道已失效（渠道 ${channel} 不在渠道目录里）`];
    if (!c.types.includes(scope)) return [`渠道 ${channel} 不支持这张券的适用范围 ${scope}（它的类型是 ${c.types.join('、')}）：页面会把它改成别的范围`];
    return [];
}

/** The command that puts an edit back, from the template before and the changes made: { command, cannotRestore }. A field that may only go up on an ongoing coupon is not restorable. */
export function editUndo({ id, before, changes, status }) {
    const flags = [];
    const cannot = [];
    const ongoing = status === STATUS.ONGOING;
    const q = (s) => JSON.stringify(s);
    if (changes.activityName !== undefined && before.activity_name !== undefined) flags.push(`--activity-name ${q(before.activity_name)}`);
    if (changes.totalStock && before.total_stock !== undefined) {
        const back = before.total_stock === -1 ? 'unlimited' : String(before.total_stock);
        if (ongoing) cannot.push('total_stock (an ongoing coupon\'s limited total may only go up)'); else flags.push(`--total-stock ${back}`);
    }
    if (changes.perUser && before.user_claim_total_amount !== undefined) {
        const back = before.user_claim_total_amount === -1 ? 'unlimited' : String(before.user_claim_total_amount);
        if (ongoing) cannot.push('user_claim_total_amount (an ongoing coupon\'s limit may only go up)'); else flags.push(`--per-user ${back}`);
    }
    if (changes.claim && before.claim_start_ts_second !== undefined) flags.push(`--claim-from ${q(beijingText(before.claim_start_ts_second))} --claim-to ${q(beijingText(before.claim_end_ts_second))}`);
    if (changes.use) {
        if (before.use_time_type === USE_TIME_TYPE.RELATIVE && before.valid_seconds_after_claim % DAY_SECONDS === 0) flags.push(`--use-days ${before.valid_seconds_after_claim / DAY_SECONDS}`);
        else if (before.use_time_type === USE_TIME_TYPE.ABSOLUTE) flags.push('--use-same-as-claim');
    }
    if (changes.discount && before.threshold_amount_fen !== undefined && before.discount_amount_fen !== undefined) {
        flags.push(`--threshold ${before.threshold_amount_fen / 100} --discount ${before.discount_amount_fen / 100}`);
    }
    if (changes.autoRenewal !== undefined && before.auto_renewal !== undefined) flags.push(`--auto-renew ${before.auto_renewal ? 'on' : 'off'}`);
    if (changes.autoRemindOpen !== undefined && before.auto_remind_open !== undefined) flags.push(`--remind ${before.auto_remind_open ? 'on' : 'off'}`);
    return { command: flags.length ? `xhs coupon-edit --template-id ${id} ${flags.join(' ')} --execute` : null, cannotRestore: cannot };
}

/**
 * coupon-create: the form from the options (the page's defaults are not used where they would cost money: the stock and the per-person limit are asked for, and 自动续期 is off unless asked).
 * `o`: { channel, activityName, claimFrom ("now" or a Beijing time), claimTo | days, threshold (元, default 0), discount (元), totalStock, perUser, useDays, itemIds, autoRenew, noRemind }.
 * Every failure is a usage error naming the option. Returns { form, startTs, endTs }.
 */
export function createFormFromOptions(o, { nowTs }) {
    const channel = Number(o.channel);
    if (!CREATE_CHANNELS.includes(channel)) throw usageError(`--channel must be one of ${CREATE_CHANNELS.map((c) => `${c} (${CHANNEL_LABEL[c]})`).join(', ')}: the other channels' forms are not built`);
    if (typeof o.activityName !== 'string' || o.activityName.trim() === '') throw usageError('--activity-name is required (the management name, never shown to buyers; it is also how a coupon is found again)');
    if (o.claimFrom === undefined) throw usageError('--claim-from is required: a Beijing time like "2026-10-20 00:00:00", or "now" (the page starts at the moment the form was opened)');
    const startTs = String(o.claimFrom).trim() === 'now' ? nowTs : claimTimeOption('claim-from', o.claimFrom);
    if ((o.claimTo === undefined) === (o.days === undefined)) throw usageError('give --claim-to (a Beijing time) or --days (the window\'s length), one of them');
    let endTs;
    if (o.days !== undefined) {
        const s = String(o.days).trim();
        if (!/^\d+$/.test(s) || Number(s) <= 0 || Number(s) > 730) throw usageError(`--days must be a whole number from 1 to 730 (the page's window is at most two years; got "${o.days}")`);
        endTs = startTs + Number(s) * DAY_SECONDS;
    } else endTs = claimTimeOption('claim-to', o.claimTo);
    const threshold = o.threshold === undefined ? 0 : wholeYuanOption('threshold', o.threshold);
    if (o.discount === undefined) throw usageError('--discount is required: the face value in whole 元 (the seller bears it)');
    const discount = wholeYuanOption('discount', o.discount, { min: 1 });
    if (channel === CHANNEL.NEW_CUSTOMER && threshold !== 0) throw usageError('a 店铺新客券 is 无门槛 only: drop --threshold (the page offers no threshold for it)');
    if (o.totalStock === undefined) throw usageError('--total-stock is required: a number of 张, or "unlimited" (the page defaults to unlimited, which has no ceiling on what the seller bears, so it is asked for)');
    const totalStock = stockOption('total-stock', o.totalStock);
    let perUser;
    if (channel === CHANNEL.NEW_CUSTOMER) {
        if (o.perUser !== undefined && String(o.perUser).trim() !== '1') throw usageError('a 店铺新客券 is limited to 1 per person (粉丝券/新客券/店播新人券每人限领只能为 1 张): drop --per-user or give 1');
        perUser = { type: true, amount: 1 };
    } else {
        if (o.perUser === undefined) throw usageError('--per-user is required: a number of 张 per person, or "unlimited"');
        perUser = stockOption('per-user', o.perUser);
    }
    let use = { type: USE_TYPE.SAME_AS_CLAIM, relativeDays: undefined };
    if (o.useDays !== undefined) {
        const s = String(o.useDays).trim();
        if (!/^\d+$/.test(s) || Number(s) <= 0) throw usageError(`--use-days must be a positive whole number of days (got "${o.useDays}")`);
        use = { type: USE_TYPE.RELATIVE_DAYS, relativeDays: Number(s) };
    }
    const ids = [...new Set((o.itemIds ?? []).map((x) => String(x).trim()).filter(Boolean))];
    if (ids.length > MAX_ITEMS) throw usageError(`at most ${MAX_ITEMS} --item-id per coupon`);
    for (const id of ids) if (!ITEM_ID.test(id)) throw usageError(`--item-id "${id}" is not an item id`);
    if (ids.length && channel === CHANNEL.NEW_CUSTOMER) throw usageError('a 店铺新客券 is store-wide only (适用范围 types [0]): drop --item-id');
    const raw = {
        channel,
        couponType: ids.length ? SCOPE.GOODS : SCOPE.STORE,
        distributionType: DISTRIBUTION.AUTO,
        activityName: o.activityName,
        claim: { startTs, endTs },
        use,
        discount: { type: DISCOUNT_TYPE.REDUCE, moneys: [{ threshold, discount }], rates: [] },
        amount: { stockType: STOCK_TYPE.UNLIMITED, totalStock, perUserTotal: perUser, perUserDay: { type: false, amount: undefined } },
        expiration: { autoRenewal: o.autoRenew === true, autoRemindOpen: o.noRemind !== true },
        memberLimit: channel === CHANNEL.NEW_CUSTOMER ? MEMBER.NEW : undefined,
        directedCrowd: undefined,
        itemLimit: ids.length ? { allowedItemIds: ids } : undefined,
    };
    const allowed = expirationAllowed(raw);
    if (o.autoRenew === true && !allowed.autoRenewal) throw usageError(`--auto-renew needs a claim window of at least 720 hours (30 days); this one is ${allowed.hours} hours (the page disables it below)`);
    return { form: normalizeForm(raw), startTs, endTs };
}

/** coupon-create: everything the page's submit would decide that needs a read, from the form and what was read. Pure. Same shape as planEdit (no `untouched`). */
export function planCreate({ form, catalog, floors = {}, sameName = [], itemsMissing = [], nowTs, ackLowDiscount = false }) {
    const problems = [];
    const ch = Number(form.channel);
    problems.push(...channelProblems(catalog, ch, form.couponType));
    for (const row of sameName) {
        if (row.terms.activity_name === form.activityName && (row.terms.status === STATUS.WAITING || row.terms.status === STATUS.ONGOING)) {
            problems.push(`a template with this activity name already exists and is ${STATUS_WORDS[row.terms.status]} (${row.id}): creating again would make a second coupon — rename it, or end that one first`);
        }
    }
    if (itemsMissing.length) problems.push(`these items are not in the seller's 商品管理 list: ${itemsMissing.join(', ')}`);
    problems.push(...formProblems(form, { formType: 'create', nowTs, claimPicked: true, floors }));
    problems.push(...floorProblems({ channel: ch, startTs: form.claim.startTs, endTs: form.claim.endTs }, floors));
    if (needsLowDiscountConfirm(form) && !ackLowDiscount) problems.push(`页面会弹确认框「${lowDiscountWords}」：确认请加 --ack-low-discount`);
    if (problems.length) return { problems };
    const body = buildCouponBody(form, { kind: 'create', frontendVersion: FRONTEND_VERSION.create });
    const refused = couponCreateProblem(body);
    if (refused) return { problems: [`the page's body is not one this tool's write registry accepts: ${refused}`], body };
    return { problems: [], body, requested: requestedTerms(body, { create: true }), exposure: exposureOf(body) };
}
