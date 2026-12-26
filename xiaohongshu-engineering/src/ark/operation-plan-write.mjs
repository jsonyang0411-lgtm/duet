// 运营计划 · 新建与终止 (ark-app-circle: 人群运营页的「定向运营」抽屉, 运营计划页的「终止」): the page's body builder, the page's own rules and the read-back rules. Pure — no browser, no network.
//
// WHAT THIS WRITE DOES. A 运营计划 sends an SMS (optionally with a 薯券) to every member of a crowd at its send time, and the platform bills it per message per recipient (the page: 「短信价格：
// 0.03元/条，将在下月账单中扣除」, shown in the form as 「0.03元/条，近30天还剩 N 次」 and 「预估花销」 = the crowd's estimated size × the message's segment count × 0.03). It is buyer contact
// and money in one request, and the page has no way to recall it: it can only be 终止 while its status is 1 (初始化). So everything the page's form decides is reproduced and read before
// anything is sent, and what the platform's own words promise — who is reached and what it costs — is read, never guessed (src/commands/operation-plan.mjs).
//
// Page code (ark-app-circle chunk 8454, component OperateStrategy; service layer chunk 9424 module 87644; list page chunk 1486), `transform: false` for the two writes, so their keys
// go out exactly as the code spells them (camelCase); the quota read and the segment count use the default transform (snake_case — see wire-case.mjs: `smsPO` becomes `sms_p_o`,
// the converter makes every single capital a piece of its own):
//
//   create  POST /api/edith/crm/activity?from=ark                       body = the form below (chunk 8454 @66244, call = chunk 9424 module 87644 fn b)
//   cancel  PUT  /api/edith/crm/activity_cancel?activityId=<id>&from=ark  body {} (chunk 1486 fn delete → chunk 9424 fn k)
//
//   {name, estimateCount, sellerId, recommendCrowdId, includeCoupon, couponPO, privateMessagePO: "", smsPO: {linkId, renderTemplateType, templateId, shopName},
//    contactTypes: [0], activityType: 0, sendTime: <epoch ms>}
//
// `estimateCount` is the crowd row's estimateCrowdCounts as the list showed it; `sellerId` and `shopName` are the logged-in session's (Auth.userInfo.sellerId / sellerName, which the
// launcher fills from GET seller/info/v2): account identifiers, read at --execute, used for this one body and never printed or kept. `couponPO` is `{}` when no coupon is chosen
// (the page's CouponToggle emits {includeCoupon: false, selectCoupon: {}} at mount) and {name, templateId, threshold (分), discount (分), amountConfig} of the picked template otherwise.
//
// The page's own rules, all reproduced: a name, a template, a send time are required (「请输入计划名称」「请选择短信模版」「请选择发送时间」); the send-time picker disables the days before today
// and after now + 14 days; the platform's quota text is shown (not a block on the page — this tool refuses at 0). Two rules come from the OLD form of the same endpoint (ark-ecrm chunk
// @104186: `valid: hour >= 8 && hour < 22`, 「发送时间只能在每天的早上8点到晚上10点之间」; @99393: a name of at most 20 characters) and are applied here because an SMS goes to buyers.

import { XhsError, usageError } from '../errors.mjs';
import { beijingDayEnd, beijingTimeMs, todayInShanghai, addDays } from '../dates.mjs';
import { bypassFlagIn } from './coupon-write.mjs';
import { shapeOf } from '../envelope.mjs';
import { toWire } from './wire-case.mjs';

export const PLAN_APP = 'ark-app-circle';
export const PLAN_FROM = 'ark';

export const PLAN_PATHS = Object.freeze({
    create: 'edith:/crm/activity',
    cancel: 'edith:/crm/activity_cancel',
    list: 'edith:/crm/activity',
    quota: 'edith:/crm/activity_remaining_count',
    sellerInfo: 'edith:/seller/info/v2',
    templates: 'edith:/crm/sms_template',
    vendorEvents: 'edith:/crm/get_vendor_events_serverless',
    messageCount: 'edith:/crm/sms_message_count',
    itemSkus: 'edith:/product/get_skus_by_item_ids',
    coupons: 'edith:/coupon/templates/v2',
});

/** The page's status table (ark-app-circle chunk 1486 module 41486): the value the list row carries and the page's word for it. */
export const PLAN_STATUS = Object.freeze({
    0: '创建失败', 1: '初始化（待发送，可终止）', 2: '正在运行', 3: '已完成', 4: '执行超时', 5: '执行异常', 6: '排队等待执行', 7: '已取消',
});
export const STATUS_INIT = 1;
export const STATUS_CANCELLED = 7;

/** 短信 price in 分 per message segment per recipient: 「0.03元/条」 (the page's own text and its 预估花销 formula `n * count * 0.03`). */
export const SMS_FEE_FEN = 3;
/** The send-time picker's reach: days after now + 14 days are disabled (chunk 8454 @65222: `now + 12096e5 ms`, to 23:59:59.999 of that day). */
export const SEND_WINDOW_DAYS = 14;
/** The old form's allowed hours (ark-ecrm @104186). */
export const SEND_HOUR_FROM = 8;
export const SEND_HOUR_TO = 22;
/** The old form's name limit (ark-ecrm NAME_MAX_LENGTH): the new form sets none, the platform's own is not stated. */
export const NAME_MAX = 20;
/** The link kinds of the page's LinkTypeToggle: 商详页 (a SKU id) and 活动页 (an event uid). */
export const LINK_TYPES = Object.freeze({ sku: 0, event: 2 });
export const LINK_LABEL = Object.freeze({ 0: '商详页', 2: '活动页' });
/** The coupon picker's channels (chunk 8454 @29156: promotionChannels "1001,25"): 全网自动推广券 and 店铺CRM. */
export const PLAN_COUPON_CHANNELS = Object.freeze([1001, 25]);

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
/** The structure of an answer (keys and array lengths, never values), short enough for an error message. */
const shapeText = (v) => JSON.stringify(shapeOf(v, 3)).slice(0, 300);
const changed = (message) => new XhsError('SCHEMA_MISMATCH', message, { hint: 'The response shape may have changed — capture the page and compare. Nothing was sent.' });
const ID = /^[A-Za-z0-9_-]{1,64}$/;
const idOk = (v) => (typeof v === 'string' && ID.test(v)) || (Number.isSafeInteger(v) && v > 0);

// ── the template text, the page's way ──

/** The page's variable table (chunk 8454 Ut): [what the page shows, what the platform stores]. */
export const SMS_VARIABLES = Object.freeze([['{店铺名称}', '$shopName$'], ['{优惠券}', '$discount$'], ['{小红书昵称}', '$nickname$'], ['{短链接}', '$shortLink$']]);

const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The text of a template as the picker shows it and as the page sends it to sms_message_count (chunk 8454 Gt): the stored variables → the display ones, trimmed after each. */
export function displayContent(content) {
    if (typeof content !== 'string') return '';
    return SMS_VARIABLES.reduce((text, [shown, stored]) => text.replace(new RegExp(escapeRegExp(stored), 'ig'), shown).trim(), content);
}

/** Does the stored text carry this variable? */
export const hasVariable = (content, stored) => typeof content === 'string' && content.toLowerCase().includes(stored.toLowerCase());

// ── what the operator asked for ──

/**
 * The options of a create, validated. Every failure is a usage error naming the option: nothing here reads anything.
 * `o`: { crowdId, name, templateId, sendTime ("YYYY-MM-DD HH:mm:ss", Beijing), skuId + itemId | eventUid, couponTemplateId }. A 商详页 link is a SKU id; the page's picker finds SKUs by NAME only
 * (a SKU id as the keyword found nothing, live 2026-10-14) and a typed id is not checked by the page, so the SKU's item is asked for and the SKU is looked for among that item's SKUs.
 */
export function planFromOptions(o, { nowMs }) {
    const crowdId = typeof o.crowdId === 'string' ? o.crowdId.trim() : '';
    if (!ID.test(crowdId)) throw usageError('--crowd-id is required: the id of the crowd the plan goes to ("xhs crowds --tab recommended|custom" lists them)');
    const name = typeof o.name === 'string' ? o.name : '';
    if (name.trim() === '') throw usageError('--name is required (the page: 请输入计划名称)');
    if ([...name].length > NAME_MAX) throw usageError(`--name is at most ${NAME_MAX} characters (the old form's limit for this endpoint; the new form sets none and the platform's is not stated)`);
    const templateId = typeof o.templateId === 'string' ? o.templateId.trim() : '';
    if (!ID.test(templateId)) throw usageError('--template-id is required: the id of an approved SMS template ("xhs sms-templates"; the page: 请选择短信模版)');
    if (typeof o.sendTime !== 'string' || o.sendTime.trim() === '') throw usageError('--send-time is required: a Beijing time like "2026-10-20 10:00:00" (the page: 请选择发送时间)');
    const sendTimeMs = beijingTimeMs(o.sendTime.trim());
    if (sendTimeMs === null) throw usageError(`--send-time must be a Beijing time like "2026-10-20 10:00:00" (got "${o.sendTime}")`);
    const sendProblems = sendTimeProblems(sendTimeMs, nowMs);
    if (sendProblems.length) throw usageError(`--send-time: ${sendProblems.join('；')}`);
    const skuId = typeof o.skuId === 'string' ? o.skuId.trim() : '';
    const eventUid = typeof o.eventUid === 'string' ? o.eventUid.trim() : '';
    const itemId = typeof o.itemId === 'string' ? o.itemId.trim() : '';
    if ((skuId === '') === (eventUid === '')) {
        throw usageError('give --sku-id with --item-id (商详页: the SKU the link opens, and the item it belongs to) or --event-uid (活动页: an event of the shop), one of them: the page lets the link stay empty, but then the short link in the SMS opens nothing the seller chose');
    }
    if (skuId !== '' && itemId === '') throw usageError('--sku-id needs --item-id: the item the SKU belongs to (the SKU is checked against that item\'s SKUs)');
    if (eventUid !== '' && itemId !== '') throw usageError('--item-id goes with --sku-id (a 活动页 link has no item)');
    const target = skuId !== '' ? skuId : eventUid;
    if (!ID.test(target)) throw usageError(`--${skuId !== '' ? 'sku-id' : 'event-uid'} is not an id`);
    if (itemId !== '' && !ID.test(itemId)) throw usageError('--item-id is not an id');
    let couponTemplateId = null;
    if (o.couponTemplateId !== undefined) {
        couponTemplateId = String(o.couponTemplateId).trim();
        if (!ID.test(couponTemplateId)) throw usageError('--coupon-template-id is not a coupon template id');
    }
    return {
        crowdId, name, templateId, sendTimeMs, couponTemplateId,
        link: { type: skuId !== '' ? LINK_TYPES.sku : LINK_TYPES.event, id: target, ...(itemId !== '' ? { itemId } : {}) },
    };
}

/**
 * The page's send-time rules and the old form's hours, as problem texts. The picker disables days before today and after now + 14 days; a time earlier today is selectable on the
 * page but cannot be sent later than it was asked, so it is refused here; the old form refuses hours outside 08:00 – 22:00.
 */
export function sendTimeProblems(sendMs, nowMs) {
    const out = [];
    if (!Number.isFinite(sendMs)) return ['not a time'];
    if (sendMs <= nowMs) out.push('the send time is not after now (the page lets a day be picked, not a time in the past)');
    const lastDay = addDays(todayInShanghai(new Date(nowMs)), SEND_WINDOW_DAYS);
    if (sendMs > beijingDayEnd(lastDay)) out.push(`the send time is after ${lastDay} (the page disables the days after now + ${SEND_WINDOW_DAYS} days)`);
    const hour = new Date(sendMs + 8 * 3600 * 1000).getUTCHours();
    if (hour < SEND_HOUR_FROM || hour >= SEND_HOUR_TO) {
        out.push(`the send hour is ${String(hour).padStart(2, '0')}:00 (发送时间只能在每天的早上${SEND_HOUR_FROM}点到晚上${SEND_HOUR_TO - 12}点之间 — the old form's rule for this endpoint; the new form does not check it)`);
    }
    return out;
}

/** "YYYY-MM-DD HH:mm:ss" of an epoch-ms time, Beijing. */
export function beijingText(ms) {
    const d = new Date(ms + 8 * 3600 * 1000);
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}`;
}

// ── requests ──

export const createQuery = () => ({ from: PLAN_FROM });
export const cancelQuery = (id) => ({ activityId: id, from: PLAN_FROM });
/** GET crm/activity_remaining_count: the page's params {sellerId, from} through the default transform. */
export const quotaQuery = ({ sellerId }) => ({ seller_id: sellerId, from: PLAN_FROM });
/** GET crm/sms_template as the plan form's picker asks it (chunk 8454 Mt: pageNo, pageSize, from; transform:false). */
export const templatesQuery = ({ page = 1, size = 10 } = {}) => ({ pageNo: page, pageSize: size, from: PLAN_FROM });
/** GET crm/get_vendor_events_serverless (chunk 8454 @52712: seller, page 1, size 100, from; transform:false). */
export const vendorEventsQuery = ({ sellerId }) => ({ seller: sellerId, page: 1, size: 100, from: PLAN_FROM });
/** GET crm/activity as the plan list asks it (chunk 9424 fn w: page, size, activityType 0, from; transform:false). */
export const planListQuery = ({ page = 1, size = 10 } = {}) => ({ page, size, activityType: 0, from: PLAN_FROM });
/** POST product/get_skus_by_item_ids {itemIds} (transform:false): the SKUs of one item — how a typed SKU id is checked (the link picker's own search matches names only). */
export const itemSkusBody = ({ itemId }) => ({ itemIds: [itemId] });

/**
 * POST crm/sms_message_count as the page asks it (chunk 8454 @66479: {smsPO: {content, templateId, shopName, linkId, renderTemplateType}, sellerId}; the default transform
 * makes the keys snake_case: smsPO → sms_p_o). `content` is the template's text as the picker SHOWS it (variables in braces).
 */
export function messageCountBody({ content, templateId, shopName, linkId, renderTemplateType, sellerId }) {
    return toWire({ smsPO: { content: displayContent(content), templateId, shopName, linkId, renderTemplateType }, sellerId });
}

/** The create body, key order as the page builds it. */
export function buildPlanBody({ name, estimateCount, sellerId, crowdId, coupon, link, templateId, shopName, sendTimeMs }) {
    return {
        name,
        estimateCount,
        sellerId,
        recommendCrowdId: crowdId,
        includeCoupon: coupon !== null,
        couponPO: coupon === null ? {} : coupon,
        privateMessagePO: '',
        smsPO: { linkId: link.id, renderTemplateType: link.type, templateId, shopName },
        contactTypes: [0],
        activityType: 0,
        sendTime: sendTimeMs,
    };
}

/** What the page puts in couponPO for a picked template row: {name, templateId, threshold, discount, amountConfig} (chunk 8454 @29156; amountConfig is the row's claimAmountInfo, camelCase). */
export function couponPO({ name, templateId, thresholdFen, discountFen, amountConfig }) {
    return { name, templateId, threshold: thresholdFen, discount: discountFen, amountConfig };
}

// ── the registry's body checks ──

const PLAN_KEYS = ['name', 'estimateCount', 'sellerId', 'recommendCrowdId', 'includeCoupon', 'couponPO', 'privateMessagePO', 'smsPO', 'contactTypes', 'activityType', 'sendTime'];
const COUPON_KEYS = ['name', 'templateId', 'threshold', 'discount', 'amountConfig'];
const SMS_KEYS = ['linkId', 'renderTemplateType', 'templateId', 'shopName'];
const sameKeys = (o, keys) => Object.keys(o).length === keys.length && keys.every((k) => k in o);

/** The registry's `check` of users.plan.create: the page's body, nothing the page does not send. */
export function planCreateProblem(b, q = {}) {
    const flag = bypassFlagIn(b);
    if (flag) return `the body carries ${flag}: the page never sets a "continue anyway" flag on a plan`;
    if (Object.keys(q).length !== 1 || q.from !== PLAN_FROM) return `the query must be exactly from=${PLAN_FROM}`;
    if (!sameKeys(b, PLAN_KEYS)) return `the body is {${PLAN_KEYS.join(', ')}} and nothing else`;
    if (typeof b.name !== 'string' || b.name.trim() === '') return 'name must be a non-empty text (请输入计划名称)';
    if ([...b.name].length > NAME_MAX) return `name is longer than ${NAME_MAX} characters`;
    if (!Number.isSafeInteger(b.estimateCount) || b.estimateCount <= 0) return 'estimateCount must be the crowd\'s estimated size, a positive whole number: a crowd with no known size is not sent to';
    if (typeof b.sellerId !== 'string' || !ID.test(b.sellerId)) return 'sellerId must be the session\'s seller id (read from seller/info/v2)';
    if (!idOk(b.recommendCrowdId)) return 'recommendCrowdId must be the crowd\'s id';
    if (typeof b.includeCoupon !== 'boolean') return 'includeCoupon must be true or false';
    if (!isObject(b.couponPO)) return 'couponPO must be an object ({} when no coupon is chosen)';
    if (b.includeCoupon) {
        const c = b.couponPO;
        if (!sameKeys(c, COUPON_KEYS)) return `couponPO of a chosen coupon is {${COUPON_KEYS.join(', ')}}`;
        if (typeof c.name !== 'string' || !idOk(c.templateId)) return 'couponPO needs the template\'s name and id';
        if (!Number.isSafeInteger(c.threshold) || c.threshold < 0 || !Number.isSafeInteger(c.discount) || c.discount <= 0) return 'couponPO threshold and discount are whole numbers of 分 (discount above 0)';
        if (!isObject(c.amountConfig)) return 'couponPO.amountConfig must be the template\'s claim amounts (an object)';
    } else if (Object.keys(b.couponPO).length !== 0) return 'couponPO must be {} when includeCoupon is false';
    if (b.privateMessagePO !== '') return 'privateMessagePO must be "": the form never offers 私信';
    const s = b.smsPO;
    if (!isObject(s) || !sameKeys(s, SMS_KEYS)) return `smsPO is {${SMS_KEYS.join(', ')}}`;
    if (typeof s.linkId !== 'string' || !ID.test(s.linkId)) return 'smsPO.linkId must be the SKU id or the event uid the link opens (this tool never sends an empty link)';
    if (s.renderTemplateType !== LINK_TYPES.sku && s.renderTemplateType !== LINK_TYPES.event) return 'smsPO.renderTemplateType must be 0 (商详页) or 2 (活动页)';
    if (!idOk(s.templateId)) return 'smsPO.templateId must be the SMS template\'s id';
    if (typeof s.shopName !== 'string' || s.shopName.trim() === '' || [...s.shopName].length > 100 || /[\u0000-\u001f]/.test(s.shopName)) return 'smsPO.shopName must be the session\'s shop name (a short text)';
    if (!Array.isArray(b.contactTypes) || b.contactTypes.length !== 1 || b.contactTypes[0] !== 0) return 'contactTypes must be [0]: 短信 only (the form has no 私信)';
    if (b.activityType !== 0) return 'activityType must be 0';
    if (!Number.isSafeInteger(b.sendTime) || b.sendTime < 1e12) return 'sendTime must be an epoch time in milliseconds';
    return null;
}

/** The registry's `check` of users.plan.cancel: an empty body, the plan id and from=ark in the query. */
export function planCancelProblem(b, q = {}) {
    if (Object.keys(b).length) return `the body must be {} (the id is in the query); it carries ${Object.keys(b).join(', ')}`;
    if (Object.keys(q).sort().join() !== 'activityId,from') return 'the query must be exactly activityId and from';
    if (q.from !== PLAN_FROM) return `from must be ${PLAN_FROM}`;
    if (typeof q.activityId !== 'string' || !ID.test(q.activityId)) return 'activityId must be the plan\'s id';
    return null;
}

// ── reading what the page reads ──

/**
 * GET seller/info/v2 → { sellerId, sellerName }: the two fields the launcher puts in Auth.userInfo (sellerId, sellerName). Nothing else of the answer (it carries contact details) is
 * taken. A missing field is a changed answer: the plan is never sent with an empty shop name or an invented id.
 */
export function readSellerIdentity(data) {
    if (!isObject(data)) throw changed('seller/info/v2 answered without a data object');
    if (typeof data.seller_id !== 'string' || !ID.test(data.seller_id)) throw changed('seller/info/v2 answered without a usable seller_id');
    if (typeof data.seller_name !== 'string' || data.seller_name.trim() === '') throw changed('seller/info/v2 answered without a seller_name (the SMS signature the page sends as shopName)');
    return { sellerId: data.seller_id, sellerName: data.seller_name };
}

/**
 * GET crm/activity_remaining_count → the number of plans the platform still allows in the last 30 days for 短信 (contactType 0): the page shows 「0.03元/条，近30天还剩 N 次」.
 * Seen live 2026-10-14: {data: {data: [{contactType, remainingCount}]}} — the list is the answer's `data.data` (the page reads `response.data.find(...)`); a missing entry is not 0.
 */
export function readQuota(data) {
    const list = isObject(data) && Array.isArray(data.data) ? data.data : null;
    if (list === null) throw changed(`crm/activity_remaining_count answered without a data.data list of {contactType, remainingCount} (the answer's shape: ${shapeText(data)})`);
    const row = list.find((r) => isObject(r) && r.contactType === 0);
    if (!row) throw changed('crm/activity_remaining_count has no entry for contactType 0 (短信)');
    if (!Number.isSafeInteger(row.remainingCount) || row.remainingCount < 0) throw changed('crm/activity_remaining_count: remainingCount is not a count');
    return { remaining: row.remainingCount };
}

/** One page of GET crm/sms_template (the picker's list) → { total, rows: [row] }; the list and the count must be there (an empty list is `smsTemplates: []`, count 0). */
export function readTemplatePage(data) {
    if (!isObject(data)) throw changed('crm/sms_template answered without a data object');
    if (!Array.isArray(data.smsTemplates)) throw changed('crm/sms_template has no smsTemplates list; a missing list is not an empty result');
    if (!Number.isSafeInteger(data.count) || data.count < 0) throw changed('crm/sms_template has no count');
    for (const [i, r] of data.smsTemplates.entries()) if (!isObject(r)) throw changed(`crm/sms_template row ${i} is not an object`);
    return { total: data.count, rows: data.smsTemplates };
}

/**
 * Judge one template row of the picker for a plan. The rows of this list have never been seen on the account (it has none): what the page code and the old page's list give are the
 * `id`, the `content` (variables stored as $name$), `custom` (false for the platform's own templates) and, for the seller's own, `status` (0 待审核, 1 已通过, 2 已拒绝). A row this tool
 * cannot place is not sent with.
 * @returns {{ problems: string[], row: {id, content, custom, status} }}
 */
export function judgeTemplate(row) {
    const problems = [];
    if (!idOk(row.id)) throw changed('a template row has no usable id');
    if (typeof row.content !== 'string' || row.content.trim() === '') throw changed(`template ${row.id} has no content: the segment count and the variables cannot be read`);
    const custom = row.custom === undefined ? null : row.custom;
    if (custom !== null && typeof custom !== 'boolean') throw changed(`template ${row.id}: custom is not true or false`);
    const status = row.status === undefined ? null : row.status;
    if (status !== null && !Number.isSafeInteger(status)) throw changed(`template ${row.id}: status is not a whole number`);
    if (status !== null) {
        if (status !== 1) problems.push(`template ${row.id} is ${status === 0 ? '待审核' : status === 2 ? '已拒绝' : `status ${status}`}: only an approved (已通过, 1) template can be used in a plan`);
    } else if (custom !== false) {
        throw changed(`template ${row.id} carries no status and is not marked as one of the platform's own (custom false): whether it is approved cannot be told`);
    }
    return { problems, row: { id: row.id, content: row.content, custom, status } };
}

/** GET crm/get_vendor_events_serverless → the events' uids (a list of {name, uid, image, version}). */
export function readVendorEvents(data) {
    if (!Array.isArray(data)) throw changed('crm/get_vendor_events_serverless answered without a list');
    return data.map((e, i) => {
        if (!isObject(e) || typeof e.uid !== 'string' || e.uid === '') throw changed(`event ${i} has no uid`);
        return { uid: e.uid };
    });
}

/** POST product/get_skus_by_item_ids → the SKUs of the item: [{ skuId, deleted }] (data.skusMap[itemId], as src/ark/items.mjs reads it). */
export function readItemSkus(data, itemId) {
    const map = isObject(data) ? data.skusMap : null;
    if (!isObject(map)) throw changed(`product/get_skus_by_item_ids answered without a skusMap (the answer's shape: ${shapeText(data)})`);
    const list = map[itemId];
    if (list === undefined) return [];       // an item that is not the seller's has no entry: its SKUs are none
    if (!Array.isArray(list)) throw changed(`product/get_skus_by_item_ids: the SKUs of item ${itemId} are not a list`);
    return list.map((s, i) => {
        if (!isObject(s) || typeof s.skuId !== 'string' || s.skuId === '') throw changed(`SKU ${i} of item ${itemId} has no skuId`);
        return { skuId: s.skuId, deleted: s.deleted === true };
    });
}

/** POST crm/sms_message_count → the number of message segments the text uses (data.count). */
export function readMessageCount(data) {
    if (!isObject(data) || !Number.isSafeInteger(data.count) || data.count < 1) throw changed('crm/sms_message_count answered without a segment count of 1 or more');
    return data.count;
}

/** One page of GET crm/activity (the plan list): the page reads `data.totalCount` and `data.data` (answer kept whole: extractData false). */
export function readPlanPage(data) {
    if (!isObject(data)) throw changed('crm/activity answered without a data object');
    if (!Number.isSafeInteger(data.totalCount) || data.totalCount < 0) throw changed('crm/activity has no totalCount');
    const list = Array.isArray(data.data) ? data.data : (data.data === undefined && data.totalCount === 0 ? [] : null);
    if (list === null) throw changed(`crm/activity has no data list (the answer's shape: ${shapeText(data)}); a missing list is an empty result only when totalCount is 0`);
    return { total: data.totalCount, rows: list.map((r, i) => readPlanRow(r, i)) };
}

/**
 * One row of the plan list, by the page's columns (chunk 1486: id, name, createdAt, sendTime, crowdDesc, contactTypes, includeCoupon, couponCount, estimateCount, actualCount, status).
 * No row of this list has been seen on the account; `id`, `name` and `status` are what this tool needs and must be there, the rest is taken when present and typed.
 */
export function readPlanRow(r, i = 0) {
    if (!isObject(r)) throw changed(`plan row ${i} is not an object`);
    if (!idOk(r.id)) throw changed(`plan row ${i} has no usable id`);
    if (typeof r.name !== 'string') throw changed(`plan ${r.id} has no name`);
    if (!Number.isSafeInteger(r.status)) throw changed(`plan ${r.id} has no whole-number status`);
    const out = { id: r.id, name: r.name, status: r.status };
    if (r.sendTime !== undefined && r.sendTime !== null) out.sendTimeMs = normalizeTimeMs(r.sendTime);
    if (typeof r.crowdDesc === 'string') out.crowdDesc = r.crowdDesc;
    if (typeof r.includeCoupon === 'boolean') out.includeCoupon = r.includeCoupon;
    if (Number.isSafeInteger(r.estimateCount)) out.estimateCount = r.estimateCount;
    if (Array.isArray(r.contactTypes) && r.contactTypes.every(Number.isSafeInteger)) out.contactTypes = r.contactTypes;
    return out;
}

/** A time as the list shows it → epoch ms, or null when it is not one this tool can place (a number in seconds or ms, "YYYY-MM-DD HH:mm:ss" Beijing, or an ISO text with a zone). */
export function normalizeTimeMs(v) {
    if (typeof v === 'number' && Number.isFinite(v)) return v >= 1e12 ? v : v >= 1e9 ? v * 1000 : null;
    if (typeof v !== 'string') return null;
    const t = v.trim();
    const bj = beijingTimeMs(t);
    if (bj !== null) return bj;
    if (/^\d{13}$/.test(t)) return Number(t);
    if (/^\d{10}$/.test(t)) return Number(t) * 1000;
    if (/(Z|[+-]\d{2}:?\d{2})$/.test(t)) { const ms = Date.parse(t); return Number.isNaN(ms) ? null : ms; }
    return null;
}

// ── what the command decides from what it read ──

/** The fee the page's formula gives: estimate × segments × 0.03, in integer 分 (the page multiplies in floating point). */
export function feeOf({ reach, segments }) {
    const fen = reach * segments * SMS_FEE_FEN;
    const yuan = `${Math.floor(fen / 100)}.${String(fen % 100).padStart(2, '0')}`;
    return { reach, segments, perMessageYuan: '0.03', feeFen: fen, feeYuan: yuan, words: `预估花销 = ${reach} 人 × ${segments} 条 × 0.03 元 = ${yuan} 元（页面的公式；按发送时实际人群与条数在下月账单扣费）` };
}

/**
 * The crowd the plan goes to, from the rows of both tabs (src/ark/users.mjs readCrowds): found by id, the platform's reason for not operating it (forbidOpReason) honoured, the
 * size known and above zero. { crowd, problems }.
 */
export function judgeCrowd(rows, crowdId) {
    const row = rows.find((c) => String(c.id) === String(crowdId));
    if (!row) return { crowd: null, problems: [`crowd ${crowdId} is in neither the 官方推荐人群 nor the 自定义人群 list: "xhs crowds --tab recommended" and "--tab custom" list the ids`] };
    const problems = [];
    if (typeof row.forbidOpReason === 'string' && row.forbidOpReason.trim() !== '') problems.push(`the platform does not allow operating this crowd (forbidOpReason): ${row.forbidOpReason}`);
    if (!(Number.isSafeInteger(row.estimate) && row.estimate > 0)) {
        problems.push(row.estimate === null || row.estimate === undefined
            ? '人数未知: the crowd row carries no estimated size (estimateCrowdCounts), so how many people the plan reaches and what it costs cannot be stated — nothing is sent for a size that is not known'
            : `the crowd's estimated size is ${row.estimate}: a plan to nobody is not sent`);
    }
    return { crowd: row, problems };
}

/** The coupon row's template → problems for a plan: channel 1001 / 25 (the picker's), open (待领取 / 领取中). `terms` is coupon-write's readTemplateRow(...).terms. */
export function couponProblems(terms) {
    const out = [];
    if (!PLAN_COUPON_CHANNELS.includes(terms.promotion_channel)) out.push(`the coupon is of channel ${terms.promotion_channel}: the plan form's coupon picker lists channels ${PLAN_COUPON_CHANNELS.join(' and ')} only (全网自动推广券, 店铺CRM)`);
    if (terms.status !== 1 && terms.status !== 2) out.push(`the coupon is not 待领取 / 领取中 (display_status ${terms.status}): a coupon that cannot be claimed is not attached to a plan`);
    return out;
}

/** The plan must name a coupon when its template shows the coupon variable (the old form: 「短信内容包含薯券减额，必须选择发放薯券」). */
export function templateCouponProblems({ content, coupon }) {
    if (hasVariable(content, '$discount$') && coupon === null) return ['the template\'s text carries the coupon variable {优惠券} (薯券减额), so a coupon must be chosen: --coupon-template-id (the old form: 短信内容包含薯券减额，必须选择发放薯券)'];
    return [];
}

/** An existing plan of the same name still waiting to be sent: creating again would send twice (and bill twice). */
export function duplicateProblems(plans, name) {
    return plans.filter((p) => p.name === name && p.status === STATUS_INIT).map((p) => `a plan named like this is already waiting to be sent (id ${p.id}, 初始化): creating again would send the SMS twice — change the name, or 终止 that one first`);
}

/** The terms a read-back of a created plan must show, by the list row's fields (only those a row can carry). */
export function requestedTermsOf({ name, estimateCount, includeCoupon, sendTimeMs }) {
    return { name, status: STATUS_INIT, includeCoupon, estimateCount, contactTypes: [0], sendTimeMs };
}

/** What a row shows, for the same names (a field the row does not carry is absent: unverified, never a match). */
export function observedTermsOf(row) {
    const o = { name: row.name, status: row.status };
    for (const k of ['includeCoupon', 'estimateCount', 'contactTypes', 'sendTimeMs']) if (row[k] !== undefined && row[k] !== null) o[k] = row[k];
    return o;
}

/** The fields of a created plan the list row cannot give back: the crowd's id, the template and link behind the SMS, the coupon's identity. */
export const PLAN_UNVERIFIABLE = Object.freeze([
    { field: 'recommendCrowdId', reason: 'the plan list row carries the crowd\'s description (crowdDesc), not its id' },
    { field: 'smsPO.templateId', reason: 'the plan list row does not carry the SMS template' },
    { field: 'smsPO.linkId / renderTemplateType', reason: 'the plan list row does not carry the link target' },
    { field: 'couponPO.templateId', reason: 'the plan list row carries whether a coupon is included and how many (couponCount), not which' },
]);

/** The row of a plan this run created: not in the list before, same name. More than one is not told apart. */
export function newPlanRow(before, after, name) {
    const known = new Set(before.map((p) => String(p.id)));
    const fresh = after.filter((p) => !known.has(String(p.id)) && p.name === name);
    return fresh.length === 1 ? { row: fresh[0], ambiguous: false } : { row: null, ambiguous: fresh.length > 1, count: fresh.length };
}

/** Plan cancel: the page offers 终止 only while the status is 1 (初始化). */
export function judgeCancel(row) {
    if (row.status === STATUS_CANCELLED) return { atDesired: true };
    if (row.status !== STATUS_INIT) {
        return { conflict: `the plan is ${PLAN_STATUS[row.status] ?? `status ${row.status}`}: the page offers 终止 only for 初始化 (status 1) — a plan that is running or done cannot be taken back` };
    }
    return {};
}
