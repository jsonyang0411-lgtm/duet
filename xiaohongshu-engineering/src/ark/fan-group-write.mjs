// 购物粉丝团 · 写 (promotionark /app-promotion/shopping-fan-group): 早鸟购与专属折扣的新建 / 编辑 / 结束, 入团券 · 升级券 · 专享券的新建 / 结束 / 到期设置, 改名, 亲密度任务. The page's
// body builders, the page's own rules and the read-back rules. Pure — no browser, no network.
//
// What these writes reach. A 早鸟购 makes the chosen items buyable only by fan-group members of a level and above while it runs; a 专属折扣 gives members of the chosen levels a price cut
// (8.6 – 9.9 折) on the whole shop or chosen items; a 粉丝团券 is a coupon the seller bears when a fan uses it (stock × face value, unlimited stock has no ceiling); 自动续期 makes the platform
// create an identical coupon by itself whenever one nears its end; 改名 changes what fans see and is limited to a few times in 30 days; a 亲密度任务 changes how fans earn levels. Ending an
// activity or a coupon cannot be undone from the page (「结束后活动将立即失效且不可恢复」).
//
// Page code (promotionark, newer build `index.3e59f79b`; the chunk numbers are the file names under bundles/promotionark/all). Every call is `http.post(path, body, {transform: true})`:
// the page's camelCase object leaves as snake_case (src/ark/wire-case.mjs — `toWire` is the page's own converter, `fromWire` the one its response interceptor applies), so every body here is
// built as the page builds it and then converted; a test asserts the wire keys. Answers carry their own verdict in `data.result = {success, message}` (the page's helper LZ throws on false;
// the few call sites that do not check it are noted per write — the read-back decides either way).
//
//   早鸟购 upsert   POST earlybird/upsert           1.0aca fn jJ; form 3010 @27298: {benefitName, roleType: "SELLER", claimStartTsSecond, claimEndTsSecond, fromLevel: String(level), toLevel: same,
//                                                    ruleType: "EARLY_BIRD_ACTIVITY", benefitConfig: JSON text of the item-id array, [benefitRuleId]}
//   专属折扣 upsert POST earlybird/upsert           1.0aca fn d (KZ): {benefitName, roleType, claimStartTsSecond, claimEndTsSecond, ruleType: "EXCLUSIVE_DISCOUNT", [benefitRuleId],
//                                                    exclusiveDiscountBenefitConfig: {targetConfig: {targetScope: "SELLER"|"ITEM", [itemIds]}, [purchaseLimit: {userMaxDiscount:
//                                                    {limitType: 1 amount (分) | 0 quantity, limitValue}}], steps: [{minLevel, maxLevel, benefit: 折 × 10}]}}
//   结束            POST earlybird/invalid          6021 @9827 / 4352 @33212: {benefitRuleId, createSource: "ARK", ruleType}
//   粉丝团券 create POST v1/fans_group/benefit/create   5742 @17445 (builder ep) and @47447: {benefitName, claimStartTsSecond, claimEndTsSecond, [fromLevel], [toLevel], [targetLevels],
//                                                    benefitRuleType, totalStock (-1 unlimited), maxReceiveTimes: 1, discountType: 0, thresholdAmountFen, discountAmountFen, useTimeType,
//                                                    useStartTsSecond + useEndTsSecond | validSecondsAfterClaim, autoRenew, autoNotify, createSource: "ARK"}
//   粉丝团券 结束   POST v1/fans_group/benefit/invalid  4352 @55965: {benefitRuleId}
//   到期设置        POST fans_group/benefit/ability/open|close   2880 module 4507: {benefitRuleId, abilityType: "AUTO_RENEW" | "AUTO_NOTIFY"}
//   改名            POST shopping_fans_group/tier/update   4352 @7578 and @20037: {tierList: [{tier, name}…], shoppingFansGroupName}
//   亲密度任务      POST shopping_fans_group/task/user/create | delete   4352 @4300 card + @20037 handler: {taskId} — create turns the task on, delete turns it off
//
// What is never built: F11 (group/create: a public fan chat group, no delete call anywhere in the module, and `uid` is the account's own sns user id) and F12 – F14 (限时满返: the
// merchant bears a share per redeemed red packet; sign-up, tier edit and cancel all need the account's sns user id and reads that have never been seen); switch_type in any form but the
// read guard's query.

import { XhsError, usageError } from '../errors.mjs';
import { beijingDayStart, beijingTimeMs, todayInShanghai } from '../dates.mjs';
import { bypassFlagIn, addYears } from './coupon-write.mjs';
import { fromWire, toWire } from './wire-case.mjs';

export const FANS_APP = 'promotionark';

export const FANS_PATHS = Object.freeze({
    display: '/api/edith/display',
    benefitDisplay: '/api/edith/v1/fans_group/benefit/display',
    switchType: '/api/edith/shopping_fans_group/switch_type',
    tierList: '/api/edith/shopping_fans_group/tier/list',
    tierUpdate: '/api/edith/shopping_fans_group/tier/update',
    taskList: '/api/edith/shopping_fans_group/task/list',
    taskCreate: '/api/edith/shopping_fans_group/task/user/create',
    taskDelete: '/api/edith/shopping_fans_group/task/user/delete',
    earlybirdUpsert: '/api/edith/earlybird/upsert',
    earlybirdInvalid: '/api/edith/earlybird/invalid',
    earlybirdQuery: '/api/edith/earlybird/query',
    earlybirdGet: '/api/edith/earlybird/get',
    earlybirdProducts: '/api/edith/earlybird/product/list',
    productQuery: '/api/edith/product/query',
    exclusiveProducts: '/api/edith/exclusive/product/list',
    benefitCreate: '/api/edith/v1/fans_group/benefit/create',
    benefitInvalid: '/api/edith/v1/fans_group/benefit/invalid',
    benefitList: '/api/edith/v1/fans_group/benefit/list',
    abilityOpen: '/api/edith/fans_group/benefit/ability/open',
    abilityClose: '/api/edith/fans_group/benefit/ability/close',
});

export const RULE_TYPE = Object.freeze({ earlybird: 'EARLY_BIRD_ACTIVITY', discount: 'EXCLUSIVE_DISCOUNT' });
export const RULE_LABEL = Object.freeze({ EARLY_BIRD_ACTIVITY: '早鸟购', EXCLUSIVE_DISCOUNT: '专属折扣' });
export const BENEFIT_TYPE = Object.freeze({ joining: 'JOINING_COUPON', upgrade: 'UPGRADE_COUPON', exclusive: 'EXCLUSIVE_COUPON' });
export const BENEFIT_LABEL = Object.freeze({ JOINING_COUPON: '入团券', UPGRADE_COUPON: '升级券', EXCLUSIVE_COUPON: '专享券' });
/** The rule / coupon statuses of the lists (3010 module 93157 HX): PENDING 待领取 / 待开始, VALID 生效中 / 进行中, INVALID 已结束. */
export const STATUS = Object.freeze({ PENDING: 'PENDING', VALID: 'VALID', INVALID: 'INVALID' });
export const STATUS_LABEL = Object.freeze({ PENDING: '待开始', VALID: '进行中', INVALID: '已结束' });
export const ABILITY = Object.freeze({ 'auto-renew': { type: 'AUTO_RENEW', field: 'autoRenew', support: 'supportAutoRenew', label: '自动续期' }, 'expiry-notice': { type: 'AUTO_NOTIFY', field: 'autoNotify', support: 'supportAutoNotify', label: '到期提醒' } });

// the page's limits (3010 module 62471: name 20, goods 1 – 20; 1069 @41600: discount name 30, tiers ≤ 5, levels LV1 – LV20; 5742 @13600: coupon name 50, days ≤ 730, 满减 5 – 999 元)
export const EARLYBIRD_NAME_MAX = 20;
export const EARLYBIRD_ITEMS_MAX = 20;
export const DISCOUNT_NAME_MAX = 30;
/** The page lets 500 items be chosen; one run here covers at most this many (each one is checked against the page's own picker). */
export const ITEMS_PER_RUN = 20;
export const DISCOUNT_TIERS_MAX = 5;
export const DISCOUNT_LEVEL_MAX = 20;
export const COUPON_NAME_MAX = 50;
export const COUPON_USE_DAYS_MAX = 730;
export const GROUP_NAME = Object.freeze({ min: 2, max: 5 });
export const TIER_NAME = Object.freeze({ min: 2, max: 4 });
export const REGULAR_TASKS_MAX = 6;
export const ONCE_TASK_ID = 10;
const DAY_SECONDS = 86400;

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const whole = (v) => Number.isSafeInteger(v);
const changed = (message) => new XhsError('SCHEMA_MISMATCH', message, { hint: 'The response shape may have changed — capture the page and compare. Nothing was sent.' });
const ID = /^[A-Za-z0-9_-]{1,64}$/;
const chars = (s) => [...s].length;

// ── options → what the page's forms hold ──

/** "YYYY-MM-DD HH:mm:ss" (Beijing) or "now" → Unix seconds. */
function timeOption(name, text, nowTs) {
    if (typeof text !== 'string' || text.trim() === '') throw usageError(`--${name} is required: a Beijing time like "2026-10-20 00:00:00"`);
    if (text.trim() === 'now') return nowTs;
    const ms = beijingTimeMs(text.trim());
    if (ms === null) throw usageError(`--${name} must be a Beijing time like "2026-10-20 00:00:00", or "now" (got "${text}")`);
    return ms / 1000;
}

/** A repeatable id option, trimmed, distinct, each an id. */
function idList(name, values, { min, max }) {
    const ids = [...new Set((values ?? []).flatMap((v) => String(v).split(',')).map((s) => s.trim()).filter(Boolean))];
    for (const id of ids) if (!ID.test(id)) throw usageError(`--${name} "${id}" is not an id`);
    if (ids.length < min) throw usageError(`--${name} is required: ${min === 1 ? 'at least one id' : `${min} ids or more`}`);
    if (ids.length > max) throw usageError(`at most ${max} --${name} per run (each item is looked for in the page's own picker list, 100 a page)`);
    return ids;
}

function nameOption(text, max, what) {
    if (typeof text !== 'string' || text.trim() === '') throw usageError(`--name is required: the ${what}'s name (请输入活动名称)`);
    if (chars(text) > max) throw usageError(`--name is at most ${max} characters (the page's own limit)`);
    return text;
}

function ruleId(text) {
    const id = typeof text === 'string' ? text.trim() : '';
    if (!ID.test(id)) throw usageError('--rule-id is required: the activity\'s id ("benefitRuleId" of the page\'s list)');
    return id;
}

/**
 * 早鸟购 create / edit options. The page's edit form disables the name, the time and the level (3010 @21600: `disabled: isEditMode`) and lets the goods change: so an edit is a new item
 * list for an activity that has not started (a running one locks the goods it already has — a form this tool does not build).
 */
export function earlybirdFromOptions(o, { nowTs, edit = false }) {
    if (edit) {
        for (const k of ['name', 'from', 'to', 'level']) if (o[k] !== undefined) throw usageError(`earlybird-edit changes the goods only: --${k} is disabled on the page's edit form`);
        return { ruleId: ruleId(o.ruleId), itemIds: idList('item-id', o.itemIds, { min: 1, max: EARLYBIRD_ITEMS_MAX }) };
    }
    if (o.ruleId !== undefined) throw usageError('earlybird-create takes no --rule-id (earlybird-edit changes an existing one)');
    const name = nameOption(o.name, EARLYBIRD_NAME_MAX, '早鸟购 activity');
    const startTs = timeOption('from', o.from, nowTs);
    const endTs = timeOption('to', o.to, nowTs);
    const problems = earlybirdTimeProblems({ startTs, endTs, nowTs });
    if (problems.length) throw usageError(problems.join('；'));
    let level = 1;
    if (o.level !== undefined) {
        if (!/^[1-9]\d{0,2}$/.test(String(o.level).trim())) throw usageError(`--level must be a level number (got "${o.level}"); 1 is 全部等级`);
        level = Number(String(o.level).trim());
    }
    return { name, startTs, endTs, level, itemIds: idList('item-id', o.itemIds, { min: 1, max: EARLYBIRD_ITEMS_MAX }) };
}

/** The 早鸟购 form's time rules (3010 @22805): end after start (「结束时间必须大于开始时间」), start not before the page's load time on a create (「开始时间必须大于当前时间」), no day before today. */
export function earlybirdTimeProblems({ startTs, endTs, nowTs }) {
    const out = [];
    if (!(endTs > startTs)) out.push('结束时间必须大于开始时间');
    if (startTs < nowTs) out.push('开始时间必须大于当前时间');
    if (beforeToday(startTs, nowTs)) out.push('the page disables the days before today');
    return out;
}

/** 0.1-step discount in 折: "9.8" → 9.8; the page's own rule: above 8.5 and at most 9.9, and 10 × it a whole number. */
export function parseDiscount(text) {
    const s = String(text).trim();
    if (!/^\d(\.\d)?$/.test(s)) throw usageError(`a discount is a number of 折 with at most one decimal, like 9.8 (got "${s}")`);
    const v = Number(s);
    if (!(v > 8.5 && v <= 9.9)) throw usageError(`a discount must be above 8.5 折 and at most 9.9 折 (折扣须大于 8.5 折且不超过 9.9 折; got ${s})`);
    return v;
}

/** `--tier "6-10:9.8"` → { fromLevel, toLevel, discount }. Levels LV1 – LV20, from ≤ to. */
export function parseTier(text) {
    const m = /^(\d{1,2})-(\d{1,2}):(\d(?:\.\d)?)$/.exec(String(text).trim());
    if (!m) throw usageError(`--tier is <from level>-<to level>:<折>, like 6-10:9.8 (got "${text}")`);
    const [fromLevel, toLevel] = [Number(m[1]), Number(m[2])];
    if (fromLevel < 1 || toLevel > DISCOUNT_LEVEL_MAX || fromLevel > toLevel) throw usageError(`a tier's levels are LV1 – LV${DISCOUNT_LEVEL_MAX} with the start not above the end (每个阶梯的起始等级不得高于结束等级; got ${text})`);
    return { fromLevel, toLevel, discount: parseDiscount(m[3]) };
}

/** The tiers must not overlap (「两个阶梯的等级范围不可重叠」) and are at most five. */
export function tierProblems(tiers) {
    const out = [];
    if (tiers.length === 0) out.push('请至少保留一个等级配置');
    if (tiers.length > DISCOUNT_TIERS_MAX) out.push(`at most ${DISCOUNT_TIERS_MAX} tiers`);
    for (let i = 0; i < tiers.length; i += 1) {
        for (let j = i + 1; j < tiers.length; j += 1) {
            if (tiers[i].fromLevel <= tiers[j].toLevel && tiers[j].fromLevel <= tiers[i].toLevel) out.push('两个阶梯的等级范围不可重叠');
        }
    }
    return [...new Set(out)];
}

/** 专属折扣 options (create, or the changes of an edit): scope all | items, 1 – 5 tiers, an optional per-fan cap. */
export function discountFromOptions(o, { nowTs, edit = false }) {
    const out = {};
    if (edit) out.ruleId = ruleId(o.ruleId);
    else if (o.ruleId !== undefined) throw usageError('discount-create takes no --rule-id (discount-edit changes an existing one)');
    if (o.name !== undefined || !edit) out.name = nameOption(o.name, DISCOUNT_NAME_MAX, '专属折扣');
    if (o.from !== undefined || !edit) out.startTs = timeOption('from', o.from, nowTs);
    if (o.to !== undefined || !edit) out.endTs = timeOption('to', o.to, nowTs);
    const tierTexts = [].concat(o.tier ?? []).flatMap((t) => String(t).split(',')).map((t) => t.trim()).filter(Boolean);
    if (tierTexts.length || !edit) {
        out.tiers = tierTexts.map(parseTier);
        const p = tierProblems(out.tiers);
        if (p.length) throw usageError(p.join('；'));
    }
    if (o.scope !== undefined && !['all', 'items'].includes(String(o.scope))) throw usageError('--scope must be all (店铺通用) or items (指定商品)');
    const ids = idList('item-id', o.itemIds, { min: 0, max: ITEMS_PER_RUN });
    if (edit) {
        if (o.scope !== undefined) throw usageError('discount-edit cannot change --scope: the page disables it on the edit form');
        if (ids.length) out.itemIds = ids;
    } else {
        out.scope = String(o.scope ?? 'all');
        if (out.scope === 'items' && ids.length === 0) throw usageError('--scope items needs --item-id (请选择商品)');
        if (out.scope === 'all' && ids.length) throw usageError('--item-id is for --scope items (a shop-wide discount has no items)');
        out.itemIds = ids;
    }
    if (o.capYuan !== undefined && o.capPieces !== undefined) throw usageError('give --cap-yuan or --cap-pieces, not both');
    if (o.noCap && (o.capYuan !== undefined || o.capPieces !== undefined)) throw usageError('--no-cap and a cap together');
    if (o.capYuan !== undefined || o.capPieces !== undefined) {
        const [type, text, name] = o.capYuan !== undefined ? ['amount', o.capYuan, 'cap-yuan'] : ['quantity', o.capPieces, 'cap-pieces'];
        if (!/^[1-9]\d{0,8}$/.test(String(text).trim())) throw usageError(`--${name} must be a whole number, 1 or more (用户最高优惠须大于等于 1)`);
        out.protection = { type, limit: Number(String(text).trim()) };
    } else if (o.noCap) out.protection = null;
    if (!edit && out.startTs !== undefined && out.endTs !== undefined) {
        const p = discountTimeProblems({ startTs: out.startTs, endTs: out.endTs, nowTs });
        if (p.length) throw usageError(p.join('；'));
    }
    return out;
}

/** Is this Unix-seconds time on a day before today (Beijing)? The pickers disable those days. */
export function beforeToday(ts, nowTs) {
    return ts < beijingDayStart(todayInShanghai(new Date(nowTs * 1000))) / 1000;
}

/** The 专属折扣 form's time rules (1069 @41600 S()): end after start; no day before today in the picker. */
export function discountTimeProblems({ startTs, endTs, nowTs }) {
    const out = [];
    if (!(endTs > startTs)) out.push('活动结束时间必须晚于开始时间');
    if (beforeToday(startTs, nowTs)) out.push('the page disables the days before today');
    return out;
}

// ── bodies, as the page builds them (camelCase), through the page's own key converter ──

const compact = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));

/** 早鸟购: the upsert body (3010 @27298). `benefitConfig` is the JSON TEXT of the item-id array (the page's XM = JSON.stringify). */
export function earlybirdBody({ name, startTs, endTs, level, itemIds, ruleId: id }) {
    return toWire({
        benefitName: name, roleType: 'SELLER', claimStartTsSecond: startTs, claimEndTsSecond: endTs, fromLevel: String(level), toLevel: String(level),
        ruleType: RULE_TYPE.earlybird, benefitConfig: JSON.stringify(itemIds), ...(id ? { benefitRuleId: id } : {}),
    });
}

/** 专属折扣: the upsert body (1.0aca fn d / KZ). The limit's amount is 分 (the page's Math.round(100 × 元)); steps sorted by the start level, `benefit` = 折 × 10. */
export function discountBody({ name, startTs, endTs, scope, itemIds, tiers, protection, ruleId: id }) {
    const steps = [...tiers].sort((a, b) => a.fromLevel - b.fromLevel).map((t) => ({ minLevel: t.fromLevel, maxLevel: t.toLevel, benefit: Math.round(10 * Number(t.discount)) }));
    const limit = protection && protection.limit >= 1
        ? { userMaxDiscount: { limitType: protection.type === 'amount' ? 1 : 0, limitValue: protection.type === 'amount' ? Math.round(100 * protection.limit) : protection.limit } }
        : undefined;
    return toWire({
        benefitName: name, roleType: 'SELLER', claimStartTsSecond: startTs, claimEndTsSecond: endTs, ruleType: RULE_TYPE.discount, ...(id ? { benefitRuleId: id } : {}),
        exclusiveDiscountBenefitConfig: {
            targetConfig: compact({ targetScope: scope === 'items' ? 'ITEM' : 'SELLER', itemIds: scope === 'items' ? itemIds : undefined }),
            ...(limit ? { purchaseLimit: limit } : {}),
            steps,
        },
    });
}

/** 结束 (both activity kinds): {benefitRuleId, createSource, ruleType}. */
export function endBody({ ruleId: id, ruleType }) {
    return toWire({ benefitRuleId: id, createSource: 'ARK', ruleType });
}

/** 粉丝团券 create (5742 @17445 ep + @47447 eg): conditional keys as the page's invisible fields drop them; `createSource` last. */
export function benefitBody(f) {
    const type = f.type;
    const money = f.threshold > 0 ? { thresholdAmountFen: Math.round(f.threshold * 100), discountAmountFen: Math.round(f.discount * 100) } : { thresholdAmountFen: 0, discountAmountFen: Math.round(f.discount * 100) };
    const use = f.use.kind === 'days'
        ? { useTimeType: 2, validSecondsAfterClaim: f.use.days * DAY_SECONDS }
        : { useTimeType: 1, useStartTsSecond: f.startTs, useEndTsSecond: f.endTs };
    return toWire({
        benefitName: f.name, claimStartTsSecond: f.startTs, claimEndTsSecond: f.endTs,
        ...(type === BENEFIT_TYPE.exclusive ? { fromLevel: f.levelFrom, toLevel: f.levelTo } : {}),
        ...(type === BENEFIT_TYPE.upgrade ? { toLevel: f.level, targetLevels: f.level } : {}),
        benefitRuleType: type, totalStock: f.stock === 'unlimited' ? -1 : f.stock, maxReceiveTimes: 1, discountType: 0,
        ...money, ...use, autoRenew: f.autoRenew, autoNotify: f.autoNotify, createSource: 'ARK',
    });
}

export const benefitEndBody = ({ ruleId: id }) => toWire({ benefitRuleId: id });
export const abilityBody = ({ ruleId: id, ability }) => toWire({ benefitRuleId: id, abilityType: ABILITY[ability].type });
export const renameBody = ({ tiers, groupName }) => toWire({ tierList: tiers.map((t) => ({ tier: t.tier, name: t.name })), shoppingFansGroupName: groupName });
export const taskBody = ({ taskId }) => toWire({ taskId });

// ── 粉丝团券 options ──

/**
 * The options of a coupon create, validated against the page's rules (5742 @13600 ei): a name of at most 50 characters; the claim window not before today and at most two years; the
 * use time (days after claiming, at most 730 for ARK, or the claim window itself); 满减 with a threshold (value not above it, 5 – 999 元) or 无门槛 (1 – 9999 元); a stock of 张 or
 * unlimited — asked for, because the page's default (unlimited) has no ceiling on what the seller bears; 自动续期 off unless asked and only for a window the page allows it.
 */
export function couponFromOptions(o, { nowTs }) {
    const typeKey = String(o.type ?? '');
    if (!Object.hasOwn(BENEFIT_TYPE, typeKey)) throw usageError(`--type must be one of ${Object.keys(BENEFIT_TYPE).join(', ')} (入团券 / 升级券 / 专享券)`);
    const type = BENEFIT_TYPE[typeKey];
    if (typeof o.name !== 'string' || o.name.trim() === '') throw usageError('--name is required: the coupon\'s name (请输入优惠券名称)');
    if (chars(o.name) > COUPON_NAME_MAX) throw usageError(`--name is at most ${COUPON_NAME_MAX} characters (优惠券名称不得超过 50 个字符)`);
    const startTs = timeOption('from', o.from, nowTs);
    let endTs;
    if ((o.to === undefined) === (o.days === undefined)) throw usageError('give --to (a Beijing time) or --days (the claim window\'s length), one of them');
    if (o.days !== undefined) {
        if (!/^[1-9]\d{0,3}$/.test(String(o.days).trim())) throw usageError(`--days must be a whole number of days (got "${o.days}")`);
        endTs = startTs + Number(String(o.days).trim()) * DAY_SECONDS;
    } else endTs = timeOption('to', o.to, nowTs);
    const claim = couponClaimProblems({ startTs, endTs, nowTs });
    if (claim.length) throw usageError(claim.join('；'));

    let threshold = 0;
    if (o.threshold !== undefined) {
        if (!/^\d{1,6}$/.test(String(o.threshold).trim())) throw usageError(`--threshold must be a whole number of 元 (0 = 无门槛; got "${o.threshold}")`);
        threshold = Number(String(o.threshold).trim());
    }
    if (o.discount === undefined || !/^[1-9]\d{0,5}$/.test(String(o.discount).trim())) throw usageError('--discount is required: the face value in whole 元, 1 or more (满减金额需为正整数)');
    const discount = Number(String(o.discount).trim());
    const money = couponMoneyProblems({ threshold, discount });
    if (money.length) throw usageError(money.join('；'));

    if (o.stock === undefined) throw usageError('--stock is required: a number of 张, or "unlimited" (the page defaults to unlimited, which has no ceiling on what the seller bears, so it is asked for)');
    let stock;
    if (String(o.stock).trim() === 'unlimited') stock = 'unlimited';
    else if (/^[1-9]\d{0,8}$/.test(String(o.stock).trim())) stock = Number(String(o.stock).trim());
    else throw usageError(`--stock must be a positive whole number of 张 or "unlimited" (got "${o.stock}")`);

    if ((o.useDays === undefined) === (o.useSameAsClaim !== true)) throw usageError('give --use-days <n> (usable n days after claiming) or --use-same-as-claim (usable in the claim window), one of them: 使用时间 is required');
    let use;
    if (o.useDays !== undefined) {
        if (!/^[1-9]\d{0,3}$/.test(String(o.useDays).trim()) || Number(String(o.useDays).trim()) > COUPON_USE_DAYS_MAX) throw usageError(`--use-days must be a whole number of days, 1 – ${COUPON_USE_DAYS_MAX} (可用天数不可超过 2 年)`);
        use = { kind: 'days', days: Number(String(o.useDays).trim()) };
    } else use = { kind: 'claim' };

    const f = { type, name: o.name, startTs, endTs, threshold, discount, stock, use, autoRenew: o.autoRenew === true, autoNotify: o.noNotify !== true };
    if (type === BENEFIT_TYPE.upgrade) {
        if (o.level === undefined || !/^[1-9]\d{0,2}$/.test(String(o.level).trim())) throw usageError('--level is required for an 升级券: the level it is given at ("及以上"; 请选择券等级)');
        f.level = Number(String(o.level).trim());
        for (const k of ['levelFrom', 'levelTo']) if (o[k] !== undefined) throw usageError(`--${k === 'levelFrom' ? 'level-from' : 'level-to'} is for a 专享券`);
    } else if (type === BENEFIT_TYPE.exclusive) {
        for (const [k, name] of [['levelFrom', 'level-from'], ['levelTo', 'level-to']]) {
            if (o[k] === undefined || !/^[1-9]\d{0,2}$/.test(String(o[k]).trim())) throw usageError(`--${name} is required for a 专享券 (请选择等级范围)`);
        }
        f.levelFrom = Number(String(o.levelFrom).trim());
        f.levelTo = Number(String(o.levelTo).trim());
        if (f.levelFrom > f.levelTo) throw usageError('开始等级不能大于结束等级');
        if (o.level !== undefined) throw usageError('--level is for an 升级券; a 专享券 has --level-from / --level-to');
    } else for (const [k, name] of [['level', 'level'], ['levelFrom', 'level-from'], ['levelTo', 'level-to']]) if (o[k] !== undefined) throw usageError(`--${name} is for an 升级券 or a 专享券: an 入团券 has no level`);
    if (f.autoRenew) {
        const p = autoRenewProblems(f);
        if (p.length) throw usageError(p.join('；'));
    }
    return f;
}

/** 领取时间 (5742 @13600 validateClaimTime): not before today (both ends), at most two years; plus the start before the end (the picker orders them). */
export function couponClaimProblems({ startTs, endTs, nowTs }) {
    const out = [];
    const today = beijingDayStart(todayInShanghai(new Date(nowTs * 1000))) / 1000;
    if (!(startTs < endTs)) out.push('开始时间必须早于结束时间');
    if (startTs < today) out.push('开始时间不能小于当前时间');
    if (endTs < today) out.push('结束时间不能小于当前时间');
    if (endTs > addYears(startTs, 2)) out.push('领取时间不得超过 2 年');
    return out;
}

/** 券面额 (validateDiscount, source ARK): 满减 — both whole 元, the value not above the threshold, at most 9999 and 5 – 999 for ARK; 无门槛 — whole 元, 1 – 9999. */
export function couponMoneyProblems({ threshold, discount }) {
    const out = [];
    if (threshold > 0) {
        if (discount > threshold) out.push('满减金额不能大于满减门槛');
        if (discount > 9999) out.push('满减金额不得超过 9999 元');
        if (discount < 5 || discount > 999) out.push('满减金额不得低于 5 元，且不得超过 999 元');
    } else if (discount > 9999) out.push('满减金额不得超过 9999 元');
    return out;
}

/** 自动续期 is possible only for a claim window of 30 days or more whose use time is relative or the claim window itself (5742 @5400 ea). */
export function autoRenewProblems(f) {
    const out = [];
    if (!((f.endTs - f.startTs) / DAY_SECONDS >= 30)) out.push('自动续期 needs a claim window of 30 days or more (the page disables it below)');
    return out;
}

/** The most this coupon can cost the seller: stock × face value, or unlimited (no ceiling). Integer arithmetic on 分. */
export function couponExposure({ stock, discount }) {
    if (stock === 'unlimited') {
        return { unlimited: true, faceValueYuan: String(discount), maxYuan: null, words: `不限量: 发行总量没有上限，最大曝光没有上限（每人限领 1 张，只受领券人数约束；面额 ${discount} 元由商家承担）` };
    }
    const fen = BigInt(stock) * BigInt(discount) * 100n;
    const text = `${fen / 100n}.${String(fen % 100n).padStart(2, '0')}`;
    return { unlimited: false, faceValueYuan: String(discount), maxYuan: text, words: `最大曝光 = ${stock} 张 × ${discount} 元 = ${text} 元（商家承担）` };
}

// ── rename and task options ──

/** `--group-name`, `--tier-name <n>:<name>` (repeatable): at least one change; the page's lengths (粉丝团名 2 – 5, 等级名 2 – 4). */
export function renameFromOptions(o) {
    const out = { groupName: undefined, tierNames: new Map() };
    if (o.groupName !== undefined) {
        if (chars(o.groupName) < GROUP_NAME.min || chars(o.groupName) > GROUP_NAME.max) throw usageError(`--group-name is ${GROUP_NAME.min} – ${GROUP_NAME.max} characters (粉丝团名称不能少于2个字，不能超过5个字)`);
        out.groupName = o.groupName;
    }
    for (const text of [].concat(o.tierName ?? [])) {
        const m = /^([1-9]\d{0,2}):(.+)$/s.exec(String(text));
        if (!m) throw usageError(`--tier-name is <tier>:<name>, like 6:白银 (got "${text}")`);
        const tier = Number(m[1]);
        if (chars(m[2]) < TIER_NAME.min || chars(m[2]) > TIER_NAME.max) throw usageError(`a level name is ${TIER_NAME.min} – ${TIER_NAME.max} characters (等级名称不能少于2个字，不能超过4个字)`);
        if (out.tierNames.has(tier)) throw usageError(`tier ${tier} is named twice`);
        out.tierNames.set(tier, m[2]);
    }
    if (out.groupName === undefined && out.tierNames.size === 0) throw usageError('nothing to change: give --group-name and / or --tier-name <tier>:<name>');
    return out;
}

/** `--task-id <n>` and `--state on|off`. */
export function taskFromOptions(o) {
    if (o.taskId === undefined || !/^[1-9]\d{0,8}$/.test(String(o.taskId).trim())) throw usageError('--task-id is required: the intimacy task\'s id ("taskId" of the page\'s task list)');
    if (o.state !== 'on' && o.state !== 'off') throw usageError('--state must be on or off');
    return { taskId: Number(String(o.taskId).trim()), on: o.state === 'on' };
}

/** `--ability auto-renew|expiry-notice`, `--state on|off`, `--rule-id`. */
export function abilityFromOptions(o) {
    const ability = String(o.ability ?? '');
    if (!Object.hasOwn(ABILITY, ability)) throw usageError(`--ability must be one of ${Object.keys(ABILITY).join(', ')}`);
    if (o.state !== 'on' && o.state !== 'off') throw usageError('--state must be on or off');
    return { ruleId: ruleId(o.ruleId), ability, on: o.state === 'on' };
}

// ── what the page reads (answers are converted by the page's response transform first) ──

function resultOf(data, what) {
    if (!isObject(data)) throw changed(`${what}: the answer's data is not an object`);
    const d = fromWire(data);
    if (d.result !== undefined) {
        if (!isObject(d.result) || typeof d.result.success !== 'boolean') throw changed(`${what}: data.result has no success`);
        if (d.result.success === false) throw new XhsError('PLATFORM_ERROR', `${what}: the platform answered result.success false (${d.result.message ?? ''})`, { hint: 'Nothing was sent.', platformStated: true });
    }
    return d;
}


/**
 * The list an answer carries under `key`. The platform leaves the list key OUT when the total is 0 (seen live 2026-10-14 on earlybird/query: {current_page, page_size,
 * total_count: 0, result}): that is an empty list only when the answer's total says 0; a missing list with another total, or none, is a changed answer.
 */
function listOf(d, key, what) {
    if (Array.isArray(d[key])) return d[key];
    if (d[key] === undefined && d.totalCount === 0) return [];
    throw changed(`${what} has no ${key}; a missing list is an empty result only when the total is 0`);
}

/** tier/list → { tiers: [{tier, name, honor?, minIntimate?}], groupName, remainUpdateNum (null when the answer does not say) }. */
export function readTierList(data) {
    const d = resultOf(data, 'shopping_fans_group/tier/list');
    if (!Array.isArray(d.tierList)) throw changed('shopping_fans_group/tier/list has no tierList');
    const tiers = d.tierList.map((t, i) => {
        if (!isObject(t) || !whole(t.tier) || t.tier < 1 || typeof t.name !== 'string') throw changed(`tier ${i} has no tier number and name`);
        return { tier: t.tier, name: t.name, ...(whole(t.minIntimate) ? { minIntimate: t.minIntimate } : {}) };
    });
    if (typeof d.shoppingFansGroupName !== 'string') throw changed('shopping_fans_group/tier/list has no shoppingFansGroupName');
    if (d.remainUpdateNum !== undefined && d.remainUpdateNum !== null && !whole(d.remainUpdateNum)) throw changed('shopping_fans_group/tier/list: remainUpdateNum is not a count');
    return { tiers, groupName: d.shoppingFansGroupName, remainUpdateNum: whole(d.remainUpdateNum) ? d.remainUpdateNum : null };
}

/** task/list → [{taskId, name, status (0 / 1), isRequired, isOnce, category}] (4352 @20037: taskList rows with taskId, taskName, status, isRequired, category). */
export function readTaskList(data) {
    const d = resultOf(data, 'shopping_fans_group/task/list');
    if (!Array.isArray(d.taskList)) throw changed('shopping_fans_group/task/list has no taskList');
    return d.taskList.map((t, i) => {
        if (!isObject(t) || !whole(t.taskId)) throw changed(`task ${i} has no taskId`);
        if (t.status !== 0 && t.status !== 1) throw changed(`task ${t.taskId}: status is not 0 or 1`);
        return { taskId: t.taskId, name: typeof t.taskName === 'string' ? t.taskName : null, status: t.status, isRequired: t.isRequired === true, isOnce: t.taskId === ONCE_TASK_ID };
    });
}

/** The 早鸟购 item ids of a row's benefitConfig, as the page reads them (6212 module 32415 p / s): objects with itemId, {goodsIds}, or strings; benefitIdList is the fallback. */
export function benefitConfigItemIds(benefitConfig, benefitIdList) {
    const fallback = String(benefitIdList ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    if (typeof benefitConfig !== 'string' || benefitConfig === '') return fallback;
    try {
        const v = JSON.parse(benefitConfig);
        if (isObject(v) && Array.isArray(v.goodsIds)) return v.goodsIds.map(String).filter(Boolean);
        if (Array.isArray(v) && v.every((x) => typeof x === 'string')) return v.map(String).filter(Boolean);
        if (Array.isArray(v) && v.every(isObject)) return v.map((x) => String(x.itemId ?? '')).filter(Boolean);
    } catch { /* the fallback below */ }
    return fallback;
}

/**
 * One row of earlybird/query or the `benefitRuleItem` of earlybird/get, as the page reads it (6212 module 32415 zc and 1.0aca iP / m): id (ruleId | id), name, the claim window, status,
 * levels, and for 专属折扣 the config. No row of either kind has been seen on the account. A field the row lacks is absent, never invented; id and name must be there.
 */
export function readRuleRow(raw, ruleType, where = 'an activity row') {
    if (!isObject(raw)) throw changed(`${where} is not an object`);
    const r = fromWire(raw);
    const id = r.ruleId ?? r.id;
    if (!(typeof id === 'string' && ID.test(id)) && !(whole(id) && id > 0)) throw changed(`${where} has no ruleId`);
    // the platform may ignore a filter it does not know: a row that says its own type must be of the type asked (a row that does not say is taken as asked, and the list was asked per type)
    if (typeof r.ruleType === 'string' && r.ruleType !== ruleType) throw changed(`${where} is of rule type ${r.ruleType}, not ${ruleType}: the list was asked for ${ruleType} and the platform did not keep to it`);
    const out = { id: String(id), ruleType };
    if (typeof r.ruleName === 'string') out.name = r.ruleName;
    if (whole(r.claimStartTsSecond)) out.startTs = r.claimStartTsSecond;
    if (whole(r.claimEndTsSecond)) out.endTs = r.claimEndTsSecond;
    if (typeof r.ruleStatus === 'string' && Object.hasOwn(STATUS, r.ruleStatus)) out.status = r.ruleStatus;
    if (r.fromLevel !== undefined && r.fromLevel !== null) out.fromLevel = String(r.fromLevel);
    if (r.toLevel !== undefined && r.toLevel !== null) out.toLevel = String(r.toLevel);
    if (ruleType === RULE_TYPE.earlybird) {
        if (r.benefitConfig !== undefined || r.benefitIdList !== undefined) out.itemIds = benefitConfigItemIds(r.benefitConfig, r.benefitIdList);
    } else if (isObject(r.exclusiveDiscountBenefitConfig)) {
        const c = r.exclusiveDiscountBenefitConfig;
        const target = isObject(c.targetConfig) ? c.targetConfig : null;
        if (target) out.scope = target.targetScope === 'ITEM' ? 'items' : 'all';
        if (target && Array.isArray(target.itemIds)) out.itemIds = target.itemIds.map(String);
        if (target && whole(target.itemSize)) out.itemSize = target.itemSize;
        if (Array.isArray(c.steps)) {
            out.tiers = c.steps.map((s, i) => {
                if (!isObject(s) || !whole(s.minLevel) || !whole(s.maxLevel) || !whole(s.benefit)) throw changed(`${where}: step ${i} has no minLevel, maxLevel and benefit`);
                return { fromLevel: s.minLevel, toLevel: s.maxLevel, benefit: s.benefit };
            });
        }
        const lim = isObject(c.purchaseLimit) && isObject(c.purchaseLimit.userMaxDiscount) ? c.purchaseLimit.userMaxDiscount : null;
        out.protection = lim && whole(lim.limitValue) ? { type: lim.limitType === 1 ? 'amount' : 'quantity', value: lim.limitValue } : null;
    }
    return out;
}

/** earlybird/query → { total, rows } (benefitRuleItemList, totalCount). */
export function readRulePage(data, ruleType) {
    const d = resultOf(data, 'earlybird/query');
    if (!whole(d.totalCount) || d.totalCount < 0) throw changed('earlybird/query has no totalCount');
    return { total: d.totalCount, rows: listOf(d, 'benefitRuleItemList', 'earlybird/query').map((r, i) => readRuleRow(r, ruleType, `activity row ${i}`)) };
}

/** earlybird/get → the row (benefitRuleItem). */
export function readRuleGet(data, ruleType) {
    const d = resultOf(data, 'earlybird/get');
    if (!isObject(d.benefitRuleItem)) throw changed('earlybird/get has no benefitRuleItem');
    return readRuleRow(d.benefitRuleItem, ruleType, 'the activity');
}

/** exclusive/product/list → the item ids of an activity, and the count the platform reports. */
export function readExclusiveItems(data) {
    const d = resultOf(data, 'exclusive/product/list');
    const ids = listOf(d, 'exclusiveDiscountInfoItemList', 'exclusive/product/list').map((r, i) => {
        if (!isObject(r) || !(typeof r.itemId === 'string' || whole(r.itemId))) throw changed(`activity item ${i} has no itemId`);
        return String(r.itemId);
    });
    return { ids, total: whole(d.totalCount) ? d.totalCount : null };
}

/**
 * The page's own item pickers: earlybird/product/list (earlyBirdInfoItemList) and product/query (productInfoItemList, source EXCLUSIVE_DISCOUNT). Seen live 2026-10-14 on
 * earlybird/product/list: the shop's whole item list (several hundred items, 100 a page accepted), each row {item_id, name, image_link, min_price, max_price, total_stock, can_show, msg?} — a sold-out
 * item has can_show false and msg 「商品已售罄，无法选择」; the search box matches NAMES (a keyword of an item id found nothing), so an item is looked for by paging through the list.
 * A row is offered when canShow is not false (and, for 早鸟购, the stock is above 0 — the page's disabled rules, 3010 @10005 w()); `msg` is the platform's reason when it is not.
 */
export function readItemPicker(data, kind) {
    const d = resultOf(data, kind === 'earlybird' ? 'earlybird/product/list' : 'product/query');
    if (!whole(d.totalCount) || d.totalCount < 0) throw changed(`${kind === 'earlybird' ? 'earlybird/product/list' : 'product/query'} has no totalCount`);
    const list = kind === 'earlybird' ? listOf(d, 'earlyBirdInfoItemList', 'earlybird/product/list') : listOf(d, 'productInfoItemList', 'product/query');
    const rows = list.map((r, i) => {
        if (!isObject(r) || !(typeof r.itemId === 'string' || whole(r.itemId))) throw changed(`picker row ${i} has no itemId`);
        const stock = r.totalStock === undefined || r.totalStock === null ? null : Number(r.totalStock);
        return { itemId: String(r.itemId), canShow: r.canShow !== false, stock: Number.isFinite(stock) ? stock : null, msg: typeof r.msg === 'string' ? r.msg : '' };
    });
    return { total: d.totalCount, rows };
}

/**
 * One item against what a scan of the picker found: { ok } or { problem }. `scan` is { found: Map(itemId → row), complete }: complete means the whole list was walked, so an item that
 * is not in `found` is not offered; an incomplete scan cannot say.
 */
export function judgeItem({ itemId, scan, kind }) {
    const row = scan.found.get(itemId);
    if (!row) {
        if (!scan.complete) return { problem: `item ${itemId} was not found in the part of the page's picker list that was read (${scan.read} of ${scan.total} items): it cannot be told whether the page offers it` };
        return { problem: `item ${itemId} is not in the list the page's own picker offers (${scan.total} items read): the platform offers only the shop's items that passed the audit, are off the shelf and not blacklisted (只有通过商品资料审核&已下架&非黑品的商品，可以添加为会员专属商品)` };
    }
    if (!row.canShow) return { problem: `item ${itemId} is not selectable: ${row.msg || 'the picker marks it can_show false'}` };
    if (kind === 'earlybird' && !(row.stock > 0)) return { problem: `item ${itemId} has no stock (库存不足)` };
    return { ok: true };
}

/** benefit/list → { total, rows } (benefitList, totalCount); a row: id, type, name, status, windows, stock, switches. */
export function readBenefitPage(data) {
    const d = resultOf(data, 'v1/fans_group/benefit/list');
    if (!whole(d.totalCount) || d.totalCount < 0) throw changed('v1/fans_group/benefit/list has no totalCount');
    return { total: d.totalCount, rows: listOf(d, 'benefitList', 'v1/fans_group/benefit/list').map((r, i) => readBenefitRow(r, i)) };
}

/** One benefit row by the page's columns (4352 @49700): benefitRuleId, benefitRuleType, benefitRuleName, benefitRuleStatus, windows, amounts, totalStock, autoRenew … */
export function readBenefitRow(raw, i = 0) {
    if (!isObject(raw)) throw changed(`benefit row ${i} is not an object`);
    const r = fromWire(raw);
    if (!(typeof r.benefitRuleId === 'string' && ID.test(r.benefitRuleId)) && !(whole(r.benefitRuleId) && r.benefitRuleId > 0)) throw changed(`benefit row ${i} has no benefitRuleId`);
    const out = { id: String(r.benefitRuleId) };
    if (typeof r.benefitRuleType === 'string') out.type = r.benefitRuleType;
    if (typeof r.benefitRuleName === 'string') out.name = r.benefitRuleName;
    if (typeof r.benefitRuleStatus === 'string' && Object.hasOwn(STATUS, r.benefitRuleStatus)) out.status = r.benefitRuleStatus;
    for (const k of ['claimStartTsSecond', 'claimEndTsSecond', 'thresholdAmountFen', 'discountAmountFen', 'useTimeType', 'validSecondsAfterClaim', 'useStartTsSecond', 'useEndTsSecond', 'totalStock', 'claimedAmount']) {
        if (whole(r[k])) out[k] = r[k];
    }
    for (const k of ['fromLevel', 'toLevel']) if (r[k] !== undefined && r[k] !== null && r[k] !== '') out[k] = String(r[k]);
    for (const k of ['autoRenew', 'autoNotify', 'supportAutoRenew', 'supportAutoNotify']) if (typeof r[k] === 'boolean') out[k] = r[k];
    return out;
}

// ── what the command decides from what it read ──

/** 早鸟购 / 专属折扣 window overlap: two windows [s, e] share a moment. */
export const overlaps = (a, b) => a.startTs <= b.endTs && b.startTs <= a.endTs;

/** A 早鸟购 may not be configured again while another one is waiting or running in an overlapping window (the page's own constant 「当前您已配置了会员专属品活动，不可以重复配置本活动哦」). */
export function duplicateRuleProblems(rows, want) {
    return rows.filter((r) => (r.status === STATUS.PENDING || r.status === STATUS.VALID) && r.startTs !== undefined && r.endTs !== undefined && overlaps(r, want))
        .map((r) => `activity ${r.id} (${STATUS_LABEL[r.status]}) already covers part of this window: 当前您已配置了会员专属品活动，不可以重复配置本活动哦`);
}

/** The page's end button: shown for a rule that is waiting or running; an ended one is already at the desired state. */
export function judgeEnd(row) {
    if (row.status === STATUS.INVALID) return { atDesired: true };
    if (row.status === STATUS.PENDING || row.status === STATUS.VALID) return {};
    return { conflict: `the activity's status is ${row.status === undefined ? 'not given' : row.status}: the page offers 结束 for 待开始 and 进行中 only` };
}

/** Editing: the page lets a 专属折扣 be edited only while it has not started ("not-started" → ShoppingFanExclusiveDiscountEdit); the 早鸟购 edit built here is held to the same. */
export function judgeEdit(row) {
    if (row.status === STATUS.PENDING) return {};
    return { conflict: `the activity's status is ${row.status === undefined ? 'not given' : STATUS_LABEL[row.status] ?? row.status}: only a 待开始 activity is edited here (the page also edits a running 早鸟购 with the goods already in it locked; that form is not built)` };
}

/** The 到期设置 switches of a coupon row: the page disables a switch whose support flag is not true; the state is the row's boolean. */
export function judgeAbility(row, { ability, on }) {
    const spec = ABILITY[ability];
    if (row.status === undefined) throw changed(`the coupon row carries no status: whether ${spec.label} can be changed cannot be told`);
    if (typeof row[spec.field] !== 'boolean') throw changed(`the coupon row carries no ${spec.field}: the switch's state cannot be read`);
    if (row[spec.support] !== true) {
        return { conflict: `${row.status === STATUS.INVALID ? '已结束的券不支持开启' : '该券不支持开启'}${spec.label} (${spec.support} is not true: the page disables the switch)` };
    }
    if (row[spec.field] === on) return { atDesired: true };
    return {};
}

/** The coupon end: the page shows 结束 for a VALID coupon; an INVALID one is already ended. A coupon not yet started (PENDING) has no 结束 button. */
export function judgeBenefitEnd(row) {
    if (row.status === STATUS.INVALID) return { atDesired: true };
    if (row.status === STATUS.VALID) return {};
    return { conflict: `the coupon's status is ${row.status === undefined ? 'not given' : STATUS_LABEL[row.status] ?? row.status}: the page shows 结束 for a 生效中 coupon only` };
}

/** The task switch rules of the page's card (4352 @20037): a required task cannot be turned off; a regular task cannot be turned on at 6 regular tasks already on. */
export function judgeTask(tasks, { taskId, on }) {
    const t = tasks.find((x) => x.taskId === taskId);
    if (!t) return { conflict: `task ${taskId} is not in the platform's task list` };
    if ((t.status === 1) === on) return { atDesired: true, task: t };
    if (!on && t.isRequired) return { conflict: '该亲密度条件暂不支持关闭 (the task is required)', task: t };
    if (on && !t.isOnce) {
        const regular = tasks.filter((x) => x.status === 1 && x.taskId !== ONCE_TASK_ID).length;
        if (regular >= REGULAR_TASKS_MAX) return { conflict: `最多可开启 ${REGULAR_TASKS_MAX} 个常规任务 (${regular} are on)`, task: t };
    }
    return { task: t };
}

/** The rename rules: the quota (剩余修改次数) and that every tier asked is one the platform has. */
export function judgeRename({ list, change }) {
    const problems = [];
    if (list.remainUpdateNum === null) problems.push('the platform did not say how many renames are left (remainUpdateNum): not sent');
    else if (list.remainUpdateNum < 1) problems.push('不可修改，已达 30 天内最大修改次数');
    const have = new Set(list.tiers.map((t) => t.tier));
    for (const tier of change.tierNames.keys()) if (!have.has(tier)) problems.push(`tier ${tier} is not one of the group's levels (${[...have].join(', ')})`);
    return problems;
}

/** The tiers as the page's save sends them: every tier, the changed names laid over the current ones. */
export function renamedTiers(list, change) {
    return list.tiers.map((t) => ({ tier: t.tier, name: change.tierNames.has(t.tier) ? change.tierNames.get(t.tier) : t.name }));
}

/** Items of an edit / create against a read of the activity's current items: { added, removed }. */
export function itemDiff(current, wanted) {
    const have = new Set(current);
    const want = new Set(wanted);
    return { added: [...want].filter((i) => !have.has(i)), removed: [...have].filter((i) => !want.has(i)) };
}

// ── the registry's body checks ──

const sorted = (a) => [...a].sort();
const sameSet = (a, b) => a.length === b.length && sorted(a).every((v, i) => v === sorted(b)[i]);
const keysOk = (o, required, optional = []) => Object.keys(o).every((k) => required.includes(k) || optional.includes(k)) && required.every((k) => k in o);
const unixOk = (v) => whole(v) && v >= 1e9 && v < 1e11;

/** The registry's `check` of fans.earlybird.upsert: the 早鸟购 form or the 专属折扣 form, exactly as the page builds them (benefit_rule_id only on an edit). */
export function earlybirdUpsertProblem(b) {
    const flag = bypassFlagIn(b);
    if (flag) return `the body carries ${flag}: the page never sets a "continue anyway" flag on an activity`;
    if (b.role_type !== 'SELLER') return 'role_type must be SELLER';
    if (typeof b.benefit_name !== 'string' || b.benefit_name.trim() === '') return 'benefit_name must be a non-empty text (请输入活动名称)';
    if (!unixOk(b.claim_start_ts_second) || !unixOk(b.claim_end_ts_second)) return 'claim_start_ts_second and claim_end_ts_second are Unix seconds';
    if (!(b.claim_end_ts_second > b.claim_start_ts_second)) return 'the end must be after the start (结束时间必须大于开始时间)';
    if ('benefit_rule_id' in b && (typeof b.benefit_rule_id !== 'string' || !ID.test(b.benefit_rule_id))) return 'benefit_rule_id must be the activity\'s id';
    if (b.rule_type === RULE_TYPE.earlybird) {
        if (!keysOk(b, ['benefit_name', 'role_type', 'claim_start_ts_second', 'claim_end_ts_second', 'from_level', 'to_level', 'rule_type', 'benefit_config'], ['benefit_rule_id'])) {
            return 'a 早鸟购 body is {benefit_name, role_type, claim_start_ts_second, claim_end_ts_second, from_level, to_level, rule_type, benefit_config[, benefit_rule_id]}';
        }
        if ([...b.benefit_name].length > EARLYBIRD_NAME_MAX) return `benefit_name is longer than ${EARLYBIRD_NAME_MAX} characters (活动名称最多20个汉字)`;
        if (typeof b.from_level !== 'string' || !/^[1-9]\d{0,2}$/.test(b.from_level) || b.to_level !== b.from_level) return 'from_level and to_level are the same level number, as text';
        let ids;
        try { ids = JSON.parse(b.benefit_config); } catch { return 'benefit_config must be the JSON text of the item-id list'; }
        if (!Array.isArray(ids) || ids.length < 1 || ids.length > EARLYBIRD_ITEMS_MAX || !ids.every((x) => typeof x === 'string' && ID.test(x)) || new Set(ids).size !== ids.length) {
            return `benefit_config is a list of 1 to ${EARLYBIRD_ITEMS_MAX} distinct item ids (请选择1-20个商品)`;
        }
        return null;
    }
    if (b.rule_type === RULE_TYPE.discount) {
        if (!keysOk(b, ['benefit_name', 'role_type', 'claim_start_ts_second', 'claim_end_ts_second', 'rule_type', 'exclusive_discount_benefit_config'], ['benefit_rule_id'])) {
            return 'a 专属折扣 body is {benefit_name, role_type, claim_start_ts_second, claim_end_ts_second, rule_type, exclusive_discount_benefit_config[, benefit_rule_id]}';
        }
        if ([...b.benefit_name].length > DISCOUNT_NAME_MAX) return `benefit_name is longer than ${DISCOUNT_NAME_MAX} characters`;
        const c = b.exclusive_discount_benefit_config;
        if (!isObject(c) || !keysOk(c, ['target_config', 'steps'], ['purchase_limit'])) return 'exclusive_discount_benefit_config is {target_config, [purchase_limit], steps}';
        const t = c.target_config;
        if (!isObject(t) || !keysOk(t, ['target_scope'], ['item_ids'])) return 'target_config is {target_scope[, item_ids]}';
        if (t.target_scope === 'SELLER') {
            if ('item_ids' in t) return 'a shop-wide discount (SELLER) carries no item_ids';
        } else if (t.target_scope === 'ITEM') {
            if (!Array.isArray(t.item_ids) || t.item_ids.length < 1 || t.item_ids.length > 500 || !t.item_ids.every((x) => typeof x === 'string' && ID.test(x)) || new Set(t.item_ids).size !== t.item_ids.length) {
                return 'item_ids is a list of 1 to 500 distinct item ids (请选择商品)';
            }
        } else return 'target_scope must be SELLER or ITEM';
        if ('purchase_limit' in c) {
            const p = c.purchase_limit;
            if (!isObject(p) || !keysOk(p, ['user_max_discount']) || !isObject(p.user_max_discount) || !keysOk(p.user_max_discount, ['limit_type', 'limit_value'])) return 'purchase_limit is {user_max_discount: {limit_type, limit_value}}';
            const { limit_type: type, limit_value: value } = p.user_max_discount;
            if (type !== 0 && type !== 1) return 'limit_type must be 1 (amount, 分) or 0 (quantity)';
            if (!whole(value) || value < (type === 1 ? 100 : 1)) return 'limit_value must be a whole number: 分 of at least 1 元 for an amount, 件 of at least 1 for a quantity (用户最高优惠须大于等于 1)';
        }
        if (!Array.isArray(c.steps) || c.steps.length < 1 || c.steps.length > DISCOUNT_TIERS_MAX) return `steps is a list of 1 to ${DISCOUNT_TIERS_MAX} tiers`;
        for (const s of c.steps) {
            if (!isObject(s) || !keysOk(s, ['min_level', 'max_level', 'benefit'])) return 'a step is {min_level, max_level, benefit}';
            if (!whole(s.min_level) || !whole(s.max_level) || s.min_level < 1 || s.max_level > DISCOUNT_LEVEL_MAX || s.min_level > s.max_level) return `a step's levels are LV1 – LV${DISCOUNT_LEVEL_MAX} with the start not above the end`;
            if (!whole(s.benefit) || s.benefit < 86 || s.benefit > 99) return 'benefit is the discount × 10, from 86 (8.6 折) to 99 (9.9 折) (折扣须大于 8.5 折且不超过 9.9 折)';
        }
        const levels = c.steps.map((s) => [s.min_level, s.max_level]);
        for (let i = 0; i < levels.length; i += 1) for (let j = i + 1; j < levels.length; j += 1) if (levels[i][0] <= levels[j][1] && levels[j][0] <= levels[i][1]) return '两个阶梯的等级范围不可重叠';
        return null;
    }
    return 'rule_type must be EARLY_BIRD_ACTIVITY or EXCLUSIVE_DISCOUNT';
}

/** The registry's `check` of fans.earlybird.invalid. */
export function earlybirdInvalidProblem(b) {
    const flag = bypassFlagIn(b);
    if (flag) return `the body carries ${flag}: the page never sets a "continue anyway" flag`;
    if (!keysOk(b, ['benefit_rule_id', 'create_source', 'rule_type'])) return 'the body is {benefit_rule_id, create_source, rule_type} and nothing else';
    if (typeof b.benefit_rule_id !== 'string' || !ID.test(b.benefit_rule_id)) return 'benefit_rule_id must be the activity\'s id';
    if (b.create_source !== 'ARK') return 'create_source must be ARK, as the page sends it';
    if (b.rule_type !== RULE_TYPE.earlybird && b.rule_type !== RULE_TYPE.discount) return 'rule_type must be EARLY_BIRD_ACTIVITY or EXCLUSIVE_DISCOUNT';
    return null;
}

/** The registry's `check` of fans.benefit.create: the ARK form's body for one of the three coupon kinds. */
export function benefitCreateProblem(b) {
    const flag = bypassFlagIn(b);
    if (flag) return `the body carries ${flag}: the page never sets a "continue anyway" flag on a coupon`;
    const required = ['benefit_name', 'claim_start_ts_second', 'claim_end_ts_second', 'benefit_rule_type', 'total_stock', 'max_receive_times', 'discount_type', 'threshold_amount_fen',
        'discount_amount_fen', 'use_time_type', 'auto_renew', 'auto_notify', 'create_source'];
    const optional = ['from_level', 'to_level', 'target_levels', 'use_start_ts_second', 'use_end_ts_second', 'valid_seconds_after_claim'];
    if (!keysOk(b, required, optional)) return 'the body is the page\'s coupon form: fund_source and allowed_new_item_ids are the buyer-side form\'s and are never sent';
    if (!Object.values(BENEFIT_TYPE).includes(b.benefit_rule_type)) return 'benefit_rule_type must be JOINING_COUPON, UPGRADE_COUPON or EXCLUSIVE_COUPON';
    if (typeof b.benefit_name !== 'string' || b.benefit_name.trim() === '') return 'benefit_name must be a non-empty text';
    if ([...b.benefit_name].length > COUPON_NAME_MAX) return `benefit_name is longer than ${COUPON_NAME_MAX} characters`;
    if (!unixOk(b.claim_start_ts_second) || !unixOk(b.claim_end_ts_second)) return 'claim_start_ts_second and claim_end_ts_second are Unix seconds';
    if (!(b.claim_start_ts_second < b.claim_end_ts_second)) return 'the claim window must start before it ends';
    if (b.claim_end_ts_second > addYears(b.claim_start_ts_second, 2)) return '领取时间不得超过 2 年';
    if (b.create_source !== 'ARK') return 'create_source must be ARK';
    if (b.max_receive_times !== 1) return 'max_receive_times must be 1 (每人限领 1 张)';
    if (b.discount_type !== 0) return 'discount_type must be 0';
    if (b.total_stock !== -1 && !(whole(b.total_stock) && b.total_stock > 0)) return 'total_stock must be -1 (unlimited) or a positive whole number of 张';
    for (const k of ['auto_renew', 'auto_notify']) if (typeof b[k] !== 'boolean') return `${k} must be true or false`;
    const levelNo = (v) => whole(v) && v >= 1 && v <= 999;
    if (b.benefit_rule_type === BENEFIT_TYPE.joining) {
        if ('from_level' in b || 'to_level' in b || 'target_levels' in b) return 'an 入团券 has no level keys';
    } else if (b.benefit_rule_type === BENEFIT_TYPE.upgrade) {
        if ('from_level' in b) return 'an 升级券 has no from_level';
        if (!levelNo(b.to_level) || b.target_levels !== b.to_level) return 'an 升级券 carries to_level and target_levels, the same level';
    } else {
        if ('target_levels' in b) return 'a 专享券 has no target_levels';
        if (!levelNo(b.from_level) || !levelNo(b.to_level) || b.from_level > b.to_level) return 'a 专享券 carries from_level and to_level, the start not above the end (开始等级不能大于结束等级)';
    }
    const t = b.threshold_amount_fen;
    const d = b.discount_amount_fen;
    if (!whole(t) || t < 0 || t % 100 !== 0 || !whole(d) || d < 100 || d % 100 !== 0) return 'threshold_amount_fen and discount_amount_fen are whole 元 in 分 (the page\'s 100 × integer; the discount at least 1 元)';
    if (t > 0) {
        if (d > t) return '满减金额不能大于满减门槛';
        if (d < 500 || d > 99900) return '满减金额不得低于 5 元，且不得超过 999 元';
    } else if (d > 999900) return '满减金额不得超过 9999 元';
    if (b.use_time_type === 2) {
        if ('use_start_ts_second' in b || 'use_end_ts_second' in b) return 'a use time of days after claiming carries no use window';
        if (!whole(b.valid_seconds_after_claim) || b.valid_seconds_after_claim < DAY_SECONDS || b.valid_seconds_after_claim % DAY_SECONDS !== 0 || b.valid_seconds_after_claim > COUPON_USE_DAYS_MAX * DAY_SECONDS) {
            return `valid_seconds_after_claim is whole days, 1 – ${COUPON_USE_DAYS_MAX}`;
        }
    } else if (b.use_time_type === 1) {
        if ('valid_seconds_after_claim' in b) return 'a use window carries no valid_seconds_after_claim';
        if (b.use_start_ts_second !== b.claim_start_ts_second || b.use_end_ts_second !== b.claim_end_ts_second) return 'the use window is the claim window (和领取时间一致): this tool builds no other absolute window';
    } else return 'use_time_type must be 1 or 2';
    if (b.auto_renew && (b.claim_end_ts_second - b.claim_start_ts_second) / DAY_SECONDS < 30) return 'auto_renew needs a claim window of 30 days or more (the page disables it below)';
    return null;
}

/** The registry's `check` of fans.benefit.invalid. */
export function benefitInvalidProblem(b) {
    if (!keysOk(b, ['benefit_rule_id'])) return 'the body is {benefit_rule_id} and nothing else';
    return typeof b.benefit_rule_id === 'string' && ID.test(b.benefit_rule_id) ? null : 'benefit_rule_id must be the coupon\'s id';
}

/** The registry's `check` of fans.benefit.ability: the path says open or close, the body the switch. */
export function benefitAbilityProblem(b, q, pathname) {
    const seg = /\/fans_group\/benefit\/ability\/([^/]+)$/.exec(String(pathname))?.[1];
    if (seg !== 'open' && seg !== 'close') return 'the path must end in /ability/open or /ability/close';
    if (!keysOk(b, ['benefit_rule_id', 'ability_type'])) return 'the body is {benefit_rule_id, ability_type} and nothing else';
    if (typeof b.benefit_rule_id !== 'string' || !ID.test(b.benefit_rule_id)) return 'benefit_rule_id must be the coupon\'s id';
    if (b.ability_type !== 'AUTO_RENEW' && b.ability_type !== 'AUTO_NOTIFY') return 'ability_type must be AUTO_RENEW or AUTO_NOTIFY';
    return null;
}

/** The registry's `check` of fans.tier.rename. */
export function tierRenameProblem(b) {
    if (!keysOk(b, ['tier_list', 'shopping_fans_group_name'])) return 'the body is {tier_list, shopping_fans_group_name} and nothing else';
    if (typeof b.shopping_fans_group_name !== 'string' || chars(b.shopping_fans_group_name) < GROUP_NAME.min || chars(b.shopping_fans_group_name) > GROUP_NAME.max) {
        return `shopping_fans_group_name is ${GROUP_NAME.min} – ${GROUP_NAME.max} characters`;
    }
    if (!Array.isArray(b.tier_list) || b.tier_list.length < 1 || b.tier_list.length > 30) return 'tier_list is the group\'s levels, each {tier, name}';
    const seen = new Set();
    for (const t of b.tier_list) {
        if (!isObject(t) || !keysOk(t, ['tier', 'name'])) return 'a tier is {tier, name}';
        if (!whole(t.tier) || t.tier < 1 || seen.has(t.tier)) return 'tier must be a distinct level number';
        seen.add(t.tier);
        if (typeof t.name !== 'string' || chars(t.name) < TIER_NAME.min || chars(t.name) > TIER_NAME.max) return `a level name is ${TIER_NAME.min} – ${TIER_NAME.max} characters`;
    }
    return null;
}

/** The registry's `check` of fans.task.set: the path says create (on) or delete (off), the body the task. */
export function taskSetProblem(b, q, pathname) {
    const seg = /\/shopping_fans_group\/task\/user\/([^/]+)$/.exec(String(pathname))?.[1];
    if (seg !== 'create' && seg !== 'delete') return 'the path must end in /task/user/create or /task/user/delete';
    if (!keysOk(b, ['task_id'])) return 'the body is {task_id} and nothing else';
    return whole(b.task_id) && b.task_id > 0 ? null : 'task_id must be the task\'s number';
}

// ── read-back rules ──

/** The terms a read-back of a created 早鸟购 must show (item set compared sorted: the page's note says the order is the C-end preview's). */
export function earlybirdRequested({ name, startTs, endTs, level, itemIds }) {
    return { name, startTs, endTs, fromLevel: String(level), toLevel: String(level), itemIds: sorted(itemIds) };
}

/** What a row shows, for the same names. */
export function earlybirdObserved(row) {
    const o = {};
    if (row.name !== undefined) o.name = row.name;
    if (row.startTs !== undefined) o.startTs = row.startTs;
    if (row.endTs !== undefined) o.endTs = row.endTs;
    if (row.fromLevel !== undefined) o.fromLevel = row.fromLevel;
    if (row.toLevel !== undefined) o.toLevel = row.toLevel;
    if (row.itemIds !== undefined) o.itemIds = sorted(row.itemIds);
    return o;
}

/** The terms a created 专属折扣 must show. Tiers sorted by the start level; the limit as the row shows it (分 for an amount). */
export function discountRequested({ name, startTs, endTs, scope, tiers, protection, itemIds }) {
    const t = { name, startTs, endTs, scope, tiers: [...tiers].sort((a, b) => a.fromLevel - b.fromLevel).map((x) => ({ fromLevel: x.fromLevel, toLevel: x.toLevel, benefit: Math.round(10 * x.discount) })) };
    t.protection = protection ? { type: protection.type, value: protection.type === 'amount' ? Math.round(100 * protection.limit) : protection.limit } : null;
    if (scope === 'items') t.itemIds = sorted(itemIds);
    return t;
}

export function discountObserved(row) {
    const o = {};
    for (const k of ['name', 'startTs', 'endTs', 'scope', 'protection']) if (row[k] !== undefined) o[k] = row[k];
    if (row.tiers !== undefined) o.tiers = [...row.tiers].sort((a, b) => a.fromLevel - b.fromLevel);
    if (row.itemIds !== undefined) o.itemIds = sorted(row.itemIds);
    return o;
}

/** A coupon's terms as the list columns show them (a term the list does not carry — max_receive_times, discount_type — is listed as unverifiable by the command). */
export function benefitRequested(f) {
    const t = {
        name: f.name, type: f.type, startTs: f.startTs, endTs: f.endTs, thresholdAmountFen: Math.round(f.threshold * 100), discountAmountFen: Math.round(f.discount * 100),
        totalStock: f.stock === 'unlimited' ? -1 : f.stock, autoRenew: f.autoRenew, autoNotify: f.autoNotify,
        useTimeType: f.use.kind === 'days' ? 2 : 1,
    };
    if (f.use.kind === 'days') t.validSecondsAfterClaim = f.use.days * DAY_SECONDS;
    else { t.useStartTsSecond = f.startTs; t.useEndTsSecond = f.endTs; }
    if (f.type === BENEFIT_TYPE.upgrade) t.toLevel = String(f.level);
    if (f.type === BENEFIT_TYPE.exclusive) { t.fromLevel = String(f.levelFrom); t.toLevel = String(f.levelTo); }
    return t;
}

export function benefitObserved(row) {
    const o = {};
    const map = { name: 'name', type: 'type', claimStartTsSecond: 'startTs', claimEndTsSecond: 'endTs' };
    for (const [from, to] of Object.entries(map)) if (row[from] !== undefined) o[to] = row[from];
    for (const k of ['thresholdAmountFen', 'discountAmountFen', 'totalStock', 'autoRenew', 'autoNotify', 'useTimeType', 'validSecondsAfterClaim', 'useStartTsSecond', 'useEndTsSecond', 'fromLevel', 'toLevel']) {
        if (row[k] !== undefined) o[k] = row[k];
    }
    return o;
}

/**
 * The terms of a coupon the list's columns (the page's code; no row has been seen on the account) do not give back: what each fan may claim and the kind of discount — page constants,
 * but terms of the coupon that fans experience, so a coupon whose read-back cannot show them is not VERIFIED. (`createSource` is a provenance tag of the request, not a term.)
 * When a real row shows them, they move into `benefitRequested` / `benefitObserved`.
 */
export const BENEFIT_UNVERIFIABLE = Object.freeze([
    { field: 'maxReceiveTimes', reason: 'the benefit list has no column for it (the page sends the constant 1: 每人限领 1 张)' },
    { field: 'discountType', reason: 'the benefit list has no column for it (the page sends the constant 0)' },
]);

/** The coupon the run created: not in the list before, same name and type. */
export function newBenefitRow(before, after, { name, type }) {
    const known = new Set(before.map((r) => r.id));
    const fresh = after.filter((r) => !known.has(r.id) && r.name === name && r.type === type);
    return fresh.length === 1 ? { row: fresh[0], ambiguous: false } : { row: null, ambiguous: fresh.length > 1, count: fresh.length };
}

/** 入团券: one per claim time (「同一领取时间只能创建一张入团券」): an existing waiting or running one whose claim window overlaps. */
export function joiningOverlapProblems(rows, { startTs, endTs }) {
    return rows.filter((r) => r.type === BENEFIT_TYPE.joining && (r.status === STATUS.PENDING || r.status === STATUS.VALID) && r.claimStartTsSecond !== undefined && r.claimEndTsSecond !== undefined
        && overlaps({ startTs: r.claimStartTsSecond, endTs: r.claimEndTsSecond }, { startTs, endTs }))
        .map((r) => `入团券 ${r.id} already covers part of this claim window: 同一领取时间只能创建一张入团券`);
}

/** The same name already waiting or running, of the same kind: creating again would make a second coupon. */
export function duplicateBenefitProblems(rows, { name, type }) {
    return rows.filter((r) => r.name === name && r.type === type && (r.status === STATUS.PENDING || r.status === STATUS.VALID))
        .map((r) => `a ${BENEFIT_LABEL[type]} of this name already exists and is ${STATUS_LABEL[r.status]} (${r.id}): creating again would make a second coupon — rename it, or end that one first`);
}
