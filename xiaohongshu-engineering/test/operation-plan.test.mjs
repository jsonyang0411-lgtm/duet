// `operation-plan` (运营计划 新建 / 终止) against a simulated platform. The body is held to the page's own builder (key order, camelCase on the wire), the page's rules and the old
// form's two are reproduced, what the platform's own reads say about who is reached and what it costs is what the preview-and-gate decide on, and the outcomes are the shared ones.
// Every id, name and amount is invented; the seller's id and the shop's name are SECRETS that must never appear in a result.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    LINK_TYPES, NAME_MAX, PLAN_PATHS, SMS_FEE_FEN, beijingText, buildPlanBody, cancelQuery, couponPO, couponProblems, createQuery, displayContent, duplicateProblems, feeOf, hasVariable,
    itemSkusBody, judgeCancel, judgeCrowd, judgeTemplate, messageCountBody, newPlanRow, normalizeTimeMs, observedTermsOf, planCancelProblem, planCreateProblem, planFromOptions,
    planListQuery, quotaQuery, readItemSkus, readMessageCount, readPlanPage, readPlanRow, readQuota, readSellerIdentity, readTemplatePage, readVendorEvents, requestedTermsOf,
    sendTimeProblems, templateCouponProblems, templatesQuery, vendorEventsQuery,
} from '../src/ark/operation-plan-write.mjs';
import { RISK, assertWriteRequest, writeEntry } from '../src/write-guard.mjs';
import { isReadRequest } from '../src/read-guard.mjs';
import * as cmd from '../src/commands/operation-plan.mjs';
import { cli, fakeChrome } from './support/cli.mjs';
import { usage } from './support/http-harness.mjs';
import {
    NOW_MS, SECRETS, SELLER, couponTemplateRow, crowdRow, planRow, runUsers, seq, usersHarness, usersPlatform,
} from './support/users-write-platform.mjs';

const refused = (e) => e.code === 'WRITE_GUARD' && e.requestNotSent === true && e.exitCode === 2;
const mismatch = (e) => e.code === 'SCHEMA_MISMATCH';
const SEND = '2026-10-09 10:00:00';
const SEND_MS = Date.parse('2026-10-09T10:00:00+08:00');

/** The options of a plan: crowd 48001 (1200 people), template 5001, a SKU link, tomorrow 10:00. */
const opts = (over = {}) => ({
    action: 'create', 'crowd-id': '48001', name: 'xhs-test 计划', 'template-id': '5001', 'send-time': SEND, 'sku-id': 'sku-p1a', 'item-id': 'item-p1', ...over,
});
const planWant = (over = {}) => planFromOptions({
    crowdId: '48001', name: 'xhs-test 计划', templateId: '5001', sendTime: SEND, skuId: 'sku-p1a', itemId: 'item-p1', ...over,
}, { nowMs: NOW_MS });
const goodBody = (over = {}) => buildPlanBody({
    name: 'xhs-test 计划', estimateCount: 1200, sellerId: SELLER.seller_id, crowdId: 48001, coupon: null, link: { type: 0, id: 'sku-p1a' }, templateId: 5001, shopName: SELLER.seller_name, sendTimeMs: SEND_MS, ...over,
});
const post = (b, search = '?from=ark') => ({ method: 'POST', url: `https://ark.xiaohongshu.com/api/edith/crm/activity${search}`, body: JSON.stringify(b), headers: [] });
const put = (id, search = `?activityId=${id}&from=ark`) => ({ method: 'PUT', url: `https://ark.xiaohongshu.com/api/edith/crm/activity_cancel${search}`, body: '{}', headers: [] });
const run = (o, cfg) => runUsers(cmd, o, cfg);
const exec = (o = {}, cfg) => run({ ...opts(), ...o, execute: true }, cfg);

// ════════ the page's body, key by key ════════

test('the create body is the page\'s, in the page\'s key order: camelCase on the wire (transform:false), couponPO {} without a coupon, privateMessagePO "", contactTypes [0], activityType 0', () => {
    assert.equal(JSON.stringify(goodBody()), '{"name":"xhs-test 计划","estimateCount":1200,"sellerId":"seller-sim-9001","recommendCrowdId":48001,"includeCoupon":false,"couponPO":{},"privateMessagePO":"",'
        + '"smsPO":{"linkId":"sku-p1a","renderTemplateType":0,"templateId":5001,"shopName":"模拟店铺名"},"contactTypes":[0],"activityType":0,"sendTime":1791511200000}');
    const coupon = couponPO({ name: '券名', templateId: 'c0ffee00c0ffee00c0ffee01', thresholdFen: 10000, discountFen: 1000, amountConfig: { claimedAmount: 3, totalStock: 500 } });
    assert.equal(JSON.stringify(goodBody({ coupon })).includes('"includeCoupon":true,"couponPO":{"name":"券名","templateId":"c0ffee00c0ffee00c0ffee01","threshold":10000,"discount":1000,"amountConfig":{"claimedAmount":3,"totalStock":500}}'), true);
    assert.equal(createQuery().from, 'ark');
    assert.deepEqual(cancelQuery('7001'), { activityId: '7001', from: 'ark' });
    assert.deepEqual(Object.keys(cancelQuery('7001')), ['activityId', 'from'], 'the query order is the signed order');
});

test('the segment count request: the page writes {smsPO, sellerId} and the default transform makes it snake_case — smsPO becomes sms_p_o (every single capital is a piece of its own)', () => {
    const body = messageCountBody({ content: '$shopName$ 好 $discount$ $nickname$ $shortLink$', templateId: 5001, shopName: '店', linkId: 'sku-1', renderTemplateType: 0, sellerId: 'S1' });
    assert.deepEqual(Object.keys(body), ['sms_p_o', 'seller_id']);
    assert.deepEqual(Object.keys(body.sms_p_o), ['content', 'template_id', 'shop_name', 'link_id', 'render_template_type']);
    assert.equal(body.sms_p_o.content, '{店铺名称} 好 {优惠券} {小红书昵称} {短链接}', 'the text goes as the picker SHOWS it');
    assert.equal(displayContent('  $SHORTLINK$ x '), '{短链接} x', 'the page replaces case-insensitively and trims');
    assert.equal(displayContent(5), '');
    assert.equal(hasVariable('abc $ShortLink$', '$shortLink$'), true);
    assert.equal(hasVariable('abc', '$discount$'), false);
});

test('the reads are the page\'s requests: the quota\'s seller_id is snake_case (default transform), the template picker and the events list are camelCase as the page writes them', () => {
    assert.deepEqual(quotaQuery({ sellerId: 'S1' }), { seller_id: 'S1', from: 'ark' });
    assert.deepEqual(templatesQuery({ page: 2, size: 20 }), { pageNo: 2, pageSize: 20, from: 'ark' });
    assert.deepEqual(vendorEventsQuery({ sellerId: 'S1' }), { seller: 'S1', page: 1, size: 100, from: 'ark' });
    assert.deepEqual(planListQuery({ page: 1, size: 10 }), { page: 1, size: 10, activityType: 0, from: 'ark' });
    assert.deepEqual(itemSkusBody({ itemId: 'item-1' }), { itemIds: ['item-1'] });
    assert.equal(PLAN_PATHS.messageCount, 'edith:/crm/sms_message_count');
});

// ════════ the options ════════

test('planFromOptions: every default that would send something is asked for; each malformed value is a usage error naming the option', () => {
    const w = planWant();
    assert.deepEqual([w.crowdId, w.name, w.templateId, w.sendTimeMs, w.couponTemplateId, w.link], ['48001', 'xhs-test 计划', '5001', SEND_MS, null, { type: LINK_TYPES.sku, id: 'sku-p1a', itemId: 'item-p1' }]);
    assert.deepEqual(planWant({ skuId: undefined, itemId: undefined, eventUid: 'evt-1' }).link, { type: LINK_TYPES.event, id: 'evt-1' });
    assert.equal(planWant({ couponTemplateId: 'c0ffee00c0ffee00c0ffee01' }).couponTemplateId, 'c0ffee00c0ffee00c0ffee01');
    for (const bad of [
        { crowdId: undefined }, { crowdId: '  ' }, { crowdId: 'a b' }, { name: undefined }, { name: '   ' }, { name: 'x'.repeat(NAME_MAX + 1) }, { templateId: undefined }, { templateId: 'a/b' },
        { sendTime: undefined }, { sendTime: '2026-10-09' }, { sendTime: '2026-10-09T10:00:00' }, { sendTime: '2026-13-09 10:00:00' },
        { skuId: undefined, itemId: undefined }, { skuId: 'sku-1', eventUid: 'evt-1' }, { itemId: undefined }, { skuId: undefined, eventUid: 'evt-1', itemId: 'item-1' },
        { skuId: 'a b' }, { couponTemplateId: 'x y' },
    ]) assert.throws(() => planWant(bad), usage, JSON.stringify(bad));
    assert.equal(planWant({ name: 'x'.repeat(NAME_MAX) }).name.length, NAME_MAX, 'the limit itself is allowed');
});

test('the send time: after now, not after the last day of now + 14 days (the picker), from 08:00 to before 22:00 (the old form\'s rule) — each rule on its own and at its edge', () => {
    const t = (s) => Date.parse(`${s}+08:00`);
    assert.deepEqual(sendTimeProblems(t('2026-10-09T10:00:00'), NOW_MS), []);
    assert.deepEqual(sendTimeProblems(t('2026-10-09T08:00:00'), NOW_MS), [], '08:00:00 is allowed');
    assert.deepEqual(sendTimeProblems(t('2026-10-09T21:59:59'), NOW_MS), [], '21:59:59 is allowed');
    assert.match(sendTimeProblems(t('2026-10-09T07:59:59'), NOW_MS)[0], /07:00/);
    assert.match(sendTimeProblems(t('2026-10-09T22:00:00'), NOW_MS)[0], /22:00/);
    assert.match(sendTimeProblems(t('2026-10-08T14:00:00'), NOW_MS).join(), /not after now/, 'earlier today: the picker allows the day, a time in the past is not sent');
    assert.match(sendTimeProblems(NOW_MS, NOW_MS).join(), /not after now/, 'exactly now is not after now');
    assert.deepEqual(sendTimeProblems(t('2026-10-22T21:59:59'), NOW_MS), [], 'the last day of now + 14 days');
    assert.match(sendTimeProblems(t('2026-10-23T10:00:00'), NOW_MS).join(), /after 2026-10-22/);
    assert.deepEqual(sendTimeProblems(Number.NaN, NOW_MS), ['not a time']);
    assert.equal(beijingText(SEND_MS), SEND);
    assert.throws(() => planWant({ sendTime: '2026-10-09 22:30:00' }), (e) => usage(e) && /--send-time/.test(e.message));
});

// ════════ the registry's body check ════════

test('the registry holds a plan to the page\'s body and refuses what the page does not send: another key, a missing one, a continue flag, an empty link, 私信, another query', () => {
    const e = writeEntry('users.plan.create');
    assert.deepEqual([e.method, e.path, e.risk, e.undo, e.read, e.live, e.query], ['POST', '/api/edith/crm/activity', RISK.BUYER_CONTACT, 'users.plan.cancel', 'operation-plans', null, ['from']]);
    assert.equal(assertWriteRequest(post(goodBody()), 'users.plan.create').id, 'users.plan.create');
    const coupon = couponPO({ name: '券名', templateId: 'c0ffee00c0ffee00c0ffee01', thresholdFen: 10000, discountFen: 1000, amountConfig: { totalStock: 500 } });
    assert.equal(assertWriteRequest(post(goodBody({ coupon })), 'users.plan.create').id, 'users.plan.create');
    const mut = (f) => { const b = goodBody(); f(b); return b; };
    for (const [b, why] of [
        [mut((x) => { x.extra = 1; }), 'a key the page does not send'], [mut((x) => { delete x.sendTime; }), 'no send time'], [mut((x) => { x.ignoreWarning = true; }), 'a continue flag'],
        [mut((x) => { x.smsPO.confirmDelivery = true; }), 'a nested continue flag'], [mut((x) => { x.smsPO.linkId = ''; }), 'an empty link (the page allows it, this tool never sends it)'],
        [mut((x) => { x.privateMessagePO = 'hi'; }), '私信'], [mut((x) => { x.contactTypes = [0, 1]; }), 'a second contact type'], [mut((x) => { x.contactTypes = [1]; }), '私信 as the contact'],
        [mut((x) => { x.activityType = 1; }), 'the old form\'s 催付 type'], [mut((x) => { x.estimateCount = 0; }), 'a crowd with no people'], [mut((x) => { x.estimateCount = '1200'; }), 'a text size'],
        [mut((x) => { x.estimateCount = null; }), 'an unknown size'], [mut((x) => { x.name = ''; }), 'no name'], [mut((x) => { x.name = 'x'.repeat(NAME_MAX + 1); }), 'a long name'],
        [mut((x) => { x.sellerId = ''; }), 'no seller'], [mut((x) => { x.smsPO.shopName = ''; }), 'no shop name'], [mut((x) => { x.smsPO.renderTemplateType = 1; }), 'the old form\'s 店铺页 link'],
        [mut((x) => { x.smsPO.renderTemplateType = 3; }), 'the old form\'s order-care link'], [mut((x) => { x.sendTime = 1791511200; }), 'a send time in seconds'],
        [mut((x) => { x.includeCoupon = true; }), 'a coupon flag with {}'], [mut((x) => { x.couponPO = { templateId: 'x' }; }), 'a coupon object without the flag'],
        [mut((x) => { x.includeCoupon = true; x.couponPO = { name: 'n', templateId: 'c0ffee00c0ffee00c0ffee01', threshold: 1, discount: 0, amountConfig: {} }; }), 'a coupon of no value'],
        [mut((x) => { x.includeCoupon = true; x.couponPO = { name: 'n', templateId: 'c0ffee00c0ffee00c0ffee01', threshold: 1, discount: 1 }; }), 'a coupon without its amounts'],
        [[1], 'an array body'],
    ]) assert.throws(() => assertWriteRequest(post(b), 'users.plan.create'), refused, why);
    for (const [search, why] of [['', 'no from'], ['?from=ark&x=1', 'another query key'], ['?from=other', 'another from']]) assert.throws(() => assertWriteRequest(post(goodBody(), search), 'users.plan.create'), refused, why);
    assert.throws(() => assertWriteRequest({ ...post(goodBody()), method: 'PUT' }, 'users.plan.create'), refused, 'the wrong method');
    assert.match(planCreateProblem(mut((x) => { x.name = ' '; }), { from: 'ark' }), /name/);
});

test('the registry holds a cancel to {} with activityId and from=ark; the read guard refuses both writes and lets the plan list (the same path as a GET) through', () => {
    const e = writeEntry('users.plan.cancel');
    assert.deepEqual([e.method, e.path, e.risk, e.undo, e.read, e.query, e.keys], ['PUT', '/api/edith/crm/activity_cancel', RISK.BUYER_CONTACT, null, 'operation-plans', ['activityId', 'from'], null]);
    assert.equal(assertWriteRequest(put('7001'), 'users.plan.cancel').id, 'users.plan.cancel');
    for (const [r, why] of [
        [put('7001', '?from=ark'), 'no activityId'], [put('7001', '?activityId=7001'), 'no from'], [put('7001', '?activityId=7001&from=ark&x=1'), 'a stray key'],
        [put('7001', '?activityId=a%20b&from=ark'), 'an activity id that is not an id'], [{ ...put('7001'), body: '{"force":true}' }, 'a body with a flag'],
        [{ ...put('7001'), method: 'POST' }, 'the wrong method'], [put('7001', '?activityId=7001&activityId=7002&from=ark'), 'a repeated key'],
    ]) assert.throws(() => assertWriteRequest(r, 'users.plan.cancel'), refused, why);
    assert.match(planCancelProblem({}, { activityId: '7001', from: 'other' }), /from must be ark/);
    assert.equal(isReadRequest('PUT', '/api/edith/crm/activity_cancel', '{}'), false);
    assert.equal(isReadRequest('POST', '/api/edith/crm/activity', JSON.stringify(goodBody()), '?from=ark'), false, 'the create is not a read');
    assert.equal(isReadRequest('GET', '/api/edith/crm/activity'), true, 'the plan list is a GET');
    assert.equal(isReadRequest('POST', '/api/edith/crm/sms_message_count', '{}'), true, 'the segment count is a registered read');
    assert.equal(isReadRequest('POST', '/api/edith/crm/sms_test_send', '{}'), false, 'a real SMS to typed phone numbers is never a read');
});

// ════════ what the page reads, strictly ════════

test('the seller\'s identity: seller_id and seller_name are taken and nothing else of seller/info/v2 (it carries contact details); a missing field is a changed answer', () => {
    assert.deepEqual(readSellerIdentity({ ...SELLER, phone: '000' }), { sellerId: SELLER.seller_id, sellerName: SELLER.seller_name });
    for (const bad of [null, [], {}, { seller_id: 'x y', seller_name: 'n' }, { seller_id: 'seller-1' }, { seller_id: 'seller-1', seller_name: '  ' }]) assert.throws(() => readSellerIdentity(bad), mismatch, JSON.stringify(bad));
});

test('the quota is read as seen live ({data: {data: [{contactType, remainingCount}]}}); another shape, no entry for 短信 or a text count is a changed answer, never 0', () => {
    assert.deepEqual(readQuota({ data: [{ contactType: 1, remainingCount: 9 }, { contactType: 0, remainingCount: 4 }] }), { remaining: 4 });
    assert.deepEqual(readQuota({ data: [{ contactType: 0, remainingCount: 0 }] }), { remaining: 0 });
    for (const bad of [null, [], [{ contactType: 0, remainingCount: 3 }], { data: [] }, { data: [{ contactType: 1, remainingCount: 3 }] }, { data: [{ contactType: 0, remainingCount: '3' }] }, { data: [{ contactType: 0 }] }]) {
        assert.throws(() => readQuota(bad), mismatch, JSON.stringify(bad));
    }
    assert.match(String(assert.throws(() => readQuota([]), mismatch) ?? ''), /^$/);
});

test('the template picker\'s page and rows: an empty list is {smsTemplates: [], count: 0}; a missing list or count is a changed answer; a row is judged by id, text and status', () => {
    assert.deepEqual(readTemplatePage({ smsTemplates: [], count: 0 }), { total: 0, rows: [] });
    assert.equal(readTemplatePage({ smsTemplates: [{ id: 5001 }], count: 1 }).rows.length, 1);
    for (const bad of [null, {}, { count: 0 }, { smsTemplates: [] }, { smsTemplates: [1], count: 1 }]) assert.throws(() => readTemplatePage(bad), mismatch, JSON.stringify(bad));
    const j = (row) => judgeTemplate({ id: 5001, content: '正文 $shortLink$', ...row });
    assert.deepEqual(j({ status: 1, custom: true }).problems, []);
    assert.deepEqual(j({ custom: false }).problems, [], 'one of the platform\'s own templates carries no status');
    assert.match(j({ status: 0, custom: true }).problems[0], /待审核/);
    assert.match(j({ status: 2, custom: true }).problems[0], /已拒绝/);
    assert.match(j({ status: 9, custom: true }).problems[0], /status 9/);
    assert.throws(() => j({ custom: true }), mismatch, 'a custom template with no status: whether it is approved cannot be told');
    assert.throws(() => j({}), mismatch, 'neither a status nor the platform\'s own mark');
    assert.throws(() => j({ id: undefined, status: 1 }), mismatch);
    assert.throws(() => j({ content: ' ', status: 1 }), mismatch, 'no text: the segment count cannot be read');
    assert.throws(() => j({ custom: 'yes' }), mismatch);
    assert.throws(() => j({ status: '1' }), mismatch);
});

test('the SKUs of an item, the events, the segment count and the plan list are read strictly; a plan list without its list is empty only when its total is 0', () => {
    assert.deepEqual(readItemSkus({ skusMap: { 'item-1': [{ skuId: 's1', deleted: false }, { skuId: 's2', deleted: true }] } }, 'item-1'), [{ skuId: 's1', deleted: false }, { skuId: 's2', deleted: true }]);
    assert.deepEqual(readItemSkus({ skusMap: {} }, 'item-1'), [], 'an item that is not the seller\'s has no entry');
    for (const bad of [null, {}, { skusMap: { 'item-1': 'x' } }, { skusMap: { 'item-1': [{ skuId: '' }] } }]) assert.throws(() => readItemSkus(bad, 'item-1'), mismatch, JSON.stringify(bad));
    assert.deepEqual(readVendorEvents([{ uid: 'e1', name: 'n' }]), [{ uid: 'e1' }]);
    for (const bad of [null, {}, [{ name: 'n' }], [{ uid: '' }]]) assert.throws(() => readVendorEvents(bad), mismatch, JSON.stringify(bad));
    assert.equal(readMessageCount({ count: 2 }), 2);
    for (const bad of [null, {}, { count: 0 }, { count: '2' }, { count: 1.5 }]) assert.throws(() => readMessageCount(bad), mismatch, JSON.stringify(bad));
    assert.deepEqual(readPlanPage({ totalCount: 0 }), { total: 0, rows: [] });
    assert.deepEqual(readPlanPage({ totalCount: 0, data: [] }), { total: 0, rows: [] });
    assert.throws(() => readPlanPage({ totalCount: 3 }), mismatch, 'a missing list with a total above 0');
    assert.throws(() => readPlanPage({ data: [] }), mismatch, 'no total');
    const row = readPlanRow({ ...planRow(), sendTime: '2026-10-09 10:00:00', crowdDesc: '描述' });
    assert.deepEqual([row.id, row.name, row.status, row.sendTimeMs, row.includeCoupon, row.estimateCount, row.contactTypes], [7001, 'xhs-test 旧计划', 1, SEND_MS, false, 1200, [0]]);
    for (const bad of [null, { name: 'x', status: 1 }, { id: 1, status: 1 }, { id: 1, name: 'x' }, { id: 1, name: 'x', status: '1' }]) assert.throws(() => readPlanRow(bad), mismatch, JSON.stringify(bad));
});

test('a time the plan list shows is placed in epoch ms from seconds, ms, a Beijing text or a zoned ISO text; anything else is not placed (unverified, never guessed)', () => {
    assert.equal(normalizeTimeMs(SEND_MS), SEND_MS);
    assert.equal(normalizeTimeMs(SEND_MS / 1000), SEND_MS);
    assert.equal(normalizeTimeMs(SEND), SEND_MS);
    assert.equal(normalizeTimeMs(String(SEND_MS)), SEND_MS);
    assert.equal(normalizeTimeMs(String(SEND_MS / 1000)), SEND_MS);
    assert.equal(normalizeTimeMs('2026-10-09T10:00:00+08:00'), SEND_MS);
    assert.equal(normalizeTimeMs('2026-10-09T02:00:00Z'), SEND_MS);
    for (const v of ['10月9日', '2026-10-09', 12, null, {}, true]) assert.equal(normalizeTimeMs(v), null, String(v));
});

// ════════ what the command decides from what it read ════════

test('the crowd: found by id, the platform\'s own reason honoured, a size that is not known or is 0 is refused with its words', () => {
    const rows = [
        { id: 1, estimate: 21, forbidOpReason: null }, { id: 2, estimate: 305, forbidOpReason: '商家仅可对历史支付用户发送短信' }, { id: 3, estimate: 0, forbidOpReason: '人数为0，无法运营' },
        { id: 4, estimate: null, forbidOpReason: null }, { id: 5, estimate: 7, forbidOpReason: '  ' },
    ];
    assert.deepEqual(judgeCrowd(rows, '1').problems, []);
    assert.match(judgeCrowd(rows, '2').problems[0], /forbidOpReason.*商家仅可对历史支付用户发送短信/);
    assert.equal(judgeCrowd(rows, '3').problems.length, 2, 'the platform\'s reason and the zero size');
    assert.match(judgeCrowd(rows, '4').problems[0], /人数未知/);
    assert.deepEqual(judgeCrowd(rows, '5').problems, [], 'a blank reason is no reason');
    assert.match(judgeCrowd(rows, '99').problems[0], /neither/);
    assert.equal(judgeCrowd(rows, '99').crowd, null);
});

test('the cost: size × segments × 0.03 in integer 分 (the page multiplies floats); the words say it is the page\'s formula, billed next month', () => {
    assert.deepEqual([SMS_FEE_FEN, feeOf({ reach: 1200, segments: 1 }).feeYuan, feeOf({ reach: 18, segments: 2 }).feeYuan, feeOf({ reach: 3, segments: 1 }).feeFen], [3, '36.00', '1.08', 9]);
    assert.equal(feeOf({ reach: 10, segments: 3 }).feeYuan, '0.90');
    assert.equal(feeOf({ reach: 999999, segments: 4 }).feeYuan, '119999.88');
    assert.match(feeOf({ reach: 18, segments: 2 }).words, /18 人 × 2 条 × 0.03 元 = 1.08 元.*下月账单/);
});

test('coupon, template and duplicates: the picker\'s channels, an open coupon, the coupon variable needs a coupon, a plan of the same name still waiting is not made twice', () => {
    assert.deepEqual(couponProblems({ promotion_channel: 1001, status: 2 }), []);
    assert.deepEqual(couponProblems({ promotion_channel: 25, status: 1 }), []);
    assert.match(couponProblems({ promotion_channel: 48, status: 2 })[0], /picker lists channels 1001 and 25/);
    assert.match(couponProblems({ promotion_channel: 1001, status: 3 })[0], /not 待领取/);
    assert.deepEqual(templateCouponProblems({ content: '好 $shortLink$', coupon: null }), []);
    assert.match(templateCouponProblems({ content: '减 $discount$ 元 $shortLink$', coupon: null })[0], /coupon must be chosen/);
    assert.deepEqual(templateCouponProblems({ content: '减 $discount$ 元', coupon: { name: 'x' } }), []);
    const plans = [{ id: 1, name: 'A', status: 1 }, { id: 2, name: 'A', status: 7 }, { id: 3, name: 'B', status: 1 }, { id: 4, name: 'A', status: 3 }];
    assert.equal(duplicateProblems(plans, 'A').length, 1);
    assert.match(duplicateProblems(plans, 'A')[0], /id 1/);
    assert.deepEqual(duplicateProblems(plans, 'C'), []);
    assert.deepEqual(newPlanRow([{ id: 1 }], [{ id: 1, name: 'A' }, { id: 5, name: 'A' }], 'A'), { row: { id: 5, name: 'A' }, ambiguous: false });
    assert.equal(newPlanRow([{ id: 1 }], [{ id: 1, name: 'A' }], 'A').row, null);
    assert.deepEqual(newPlanRow([], [{ id: 5, name: 'A' }, { id: 6, name: 'A' }], 'A'), { row: null, ambiguous: true, count: 2 });
    assert.deepEqual(requestedTermsOf({ name: 'A', estimateCount: 5, includeCoupon: false, sendTimeMs: 7 }), { name: 'A', status: 1, includeCoupon: false, estimateCount: 5, contactTypes: [0], sendTimeMs: 7 });
    assert.deepEqual(observedTermsOf({ id: 1, name: 'A', status: 1, extra: 'x' }), { name: 'A', status: 1 }, 'only the terms a row carries: the others are unverified');
    assert.deepEqual(judgeCancel({ status: 1 }), {});
    assert.deepEqual(judgeCancel({ status: 7 }), { atDesired: true });
    assert.match(judgeCancel({ status: 2 }).conflict, /正在运行.*终止 only for 初始化/);
    assert.match(judgeCancel({ status: 3 }).conflict, /已完成/);
});

// ════════ the command ════════

test('preview: the exact body with the seller, the shop and the size left as placeholders, nothing read, nothing sent; the cost is said to be unknown until --execute and the tool never calls sms_test_send', async () => {
    const { r, h, st, out, it } = await run(opts());
    assert.deepEqual([h.seen.length, st.writes.length, out.exitCode, r.executed, r.summary.overall, r.write.id, r.write.risk, r.write.undo], [0, 0, 0, false, 'PREVIEW_ONLY', 'users.plan.create', 'buyer-contact', 'users.plan.cancel']);
    assert.equal(it.request.url, 'https://ark.xiaohongshu.com/api/edith/crm/activity?from=ark');
    assert.deepEqual([it.request.body.name, it.request.body.recommendCrowdId, it.request.body.sendTime, it.request.body.smsPO.templateId, it.request.body.smsPO.linkId, it.request.body.includeCoupon],
        ['xhs-test 计划', '48001', SEND_MS, '5001', 'sku-p1a', false]);
    for (const k of ['estimateCount', 'sellerId']) assert.match(it.request.body[k], /^<read at --execute>$/);
    assert.match(it.request.body.smsPO.shopName, /^<read at --execute>$/);
    assert.deepEqual([r.reach.known, r.cost.known], [false, false]);
    assert.match(r.cost.formula, /0.03/);
    assert.ok(r.warnings.some((w) => /cannot be recalled|no way to recall/.test(w)));
    assert.ok(r.notCalled.some((w) => /sms_test_send/.test(w)));
    assert.deepEqual(r.plan.link, { type: '商详页', id: 'sku-p1a', itemId: 'item-p1' });
    assert.equal(r.plan.sendTime, SEND);
    assert.equal('undo' in it, false, 'no plan id yet: nothing to undo');
    assert.deepEqual(it.cannotVerify.map((c) => c.field), ['recommendCrowdId', 'smsPO.templateId', 'smsPO.linkId / renderTemplateType', 'couponPO.templateId']);
});

test('execute: the seller, the crowd lists, the quota, the template list, the link\'s SKUs, the plans waiting and the segment count are read; ONE POST as the page sends it; the plan list is read again → a new row of that name with status 1', async () => {
    const { r, h, st, out, it } = await exec();
    assert.deepEqual(seq(h), ['GET seller/info/v2', 'GET crm/crowd_v2', 'GET crm/activity_remaining_count', 'GET crm/sms_template', 'POST product/get_skus_by_item_ids', 'GET crm/activity',
        'POST crm/sms_message_count', 'POST crm/activity', 'GET crm/activity']);
    assert.deepEqual(h.seen[1].query, { custom: 'false', pageSize: '12', pageNo: '1', version: '10' }, 'the recommended crowds first');
    assert.deepEqual(h.seen[2].query, { seller_id: SELLER.seller_id, from: 'ark' });
    assert.deepEqual(h.seen[3].query, { pageNo: '1', pageSize: '20', from: 'ark' });
    assert.deepEqual(h.seen[4].body, { itemIds: ['item-p1'] });
    assert.deepEqual(h.seen[6].body, { sms_p_o: { content: '【小红书】「模拟」好物 {短链接} 拒收请回复R', template_id: 5001, shop_name: SELLER.seller_name, link_id: 'sku-p1a', render_template_type: 0 }, seller_id: SELLER.seller_id });
    const sent = h.seen[7];
    assert.equal(sent.search, '?from=ark');
    assert.equal(sent.rawBody, JSON.stringify(goodBody({ crowdId: 48001 })), 'the page\'s bytes: key order, camelCase');
    assert.ok(sent.headers['x-s'] && sent.headers['x-t'], 'signed');
    assert.deepEqual([st.writes.length, out.exitCode, it.outcome, it.targetId, r.stopped], [1, 1, 'ACCEPTED_UNVERIFIED', '9001', null]);
    assert.deepEqual(it.readBack.matched.sort(), ['contactTypes', 'estimateCount', 'includeCoupon', 'name', 'sendTimeMs', 'status'].sort());
    assert.deepEqual([it.readBack.mismatched, it.readBack.unverified], [[], []]);
    assert.match(it.detail, /sent but not verifiable: recommendCrowdId, smsPO.templateId/, 'the crowd, the template and the link are not on the list row: never VERIFIED_SUCCESS');
    assert.equal(it.undo, 'xhs operation-plan --action cancel --plan-id 9001 --execute   (only while the plan is still 初始化)');
    assert.deepEqual([r.reach.known, r.reach.people, r.cost.known, r.cost.feeYuan, r.cost.quotaRemaining], [true, 1200, true, '36.00', 5]);
    assert.match(h.notes[0], /^\[WRITE\] the session's seller/);
    assert.deepEqual([it.state.reach, it.state.feeYuan, it.state.planId], [1200, '36.00', 9001], 'what moved is on the row: who, how much, which plan');
});

test('the seller id and the shop name are used for the one body and never shown: not in the result, not in a note, not in the request the row shows (masked)', async () => {
    for (const o of [{}, { 'send-time': '2026-10-09 10:00:00' }]) {
        const a = await exec(o);
        const text = JSON.stringify(a.r) + a.h.notes.join('\n');
        assert.deepEqual(SECRETS.filter((s) => text.includes(s)), [], 'a secret value is in the output');
        assert.match(a.it.request.body.sellerId, /^<the session's seller id/);
        assert.match(a.it.request.body.smsPO.shopName, /^<the session's shop name/);
        assert.equal(a.h.seen.find((x) => x.method === 'POST' && x.pathname.endsWith('/crm/activity')).body.sellerId, SELLER.seller_id, 'the body that was SENT has them');
    }
});

test('execute with a coupon: the template is read by id, its claim amounts ride in couponPO as the page picks them (camelCase), the coupon variable is satisfied', async () => {
    const tpl = [{ id: 5001, name: 'm', content: '减 $discount$ 元 $shortLink$', status: 1, custom: true }];
    const { it, h, st, r } = await exec({ 'coupon-template-id': 'c0ffee00c0ffee00c0ffee01' }, { templates: tpl });
    assert.ok(seq(h).includes('GET coupon/templates/v2'));
    assert.equal(h.seen.find((x) => x.pathname.endsWith('coupon/templates/v2')).query.template_ids, 'c0ffee00c0ffee00c0ffee01');
    const body = st.writes[0].body;
    assert.deepEqual([body.includeCoupon, Object.keys(body.couponPO)], [true, ['name', 'templateId', 'threshold', 'discount', 'amountConfig']]);
    assert.deepEqual([body.couponPO.templateId, body.couponPO.threshold, body.couponPO.discount], ['c0ffee00c0ffee00c0ffee01', 10000, 1000]);
    assert.deepEqual(body.couponPO.amountConfig, { claimedAmount: 3, dayStock: -1, totalStock: 500, userClaimDayAmount: -1, userClaimTotalAmount: 1, userHasValidCouponAmount: -1 });
    assert.ok(it.readBack.matched.includes('includeCoupon'));
    assert.equal(r.cost.coupon.channel, 1001);
});

test('execute: every gate refuses before anything is sent (STATE_CONFLICT with the platform\'s own words) — a forbidden crowd, an unknown or zero size, no quota, no template, an unapproved one, the coupon variable without a coupon, a SKU that is not the item\'s, a missing event, a waiting twin, an unreadable segment count', async () => {
    const forbidden = '为保证触达效果和用户体验，商家仅可对历史支付用户发送短信';
    const cases = [
        ['forbidden crowd', {}, { crowds: { recommended: [crowdRow({ forbidOpReason: forbidden })] } }, new RegExp(forbidden)],
        ['size unknown', {}, { crowds: { recommended: [crowdRow({ estimateCrowdCounts: null })] } }, /人数未知/],
        ['zero people', {}, { crowds: { recommended: [crowdRow({ estimateCrowdCounts: 0 })] } }, /estimated size is 0/],
        ['no crowd', { 'crowd-id': '99999' }, {}, /neither the 官方推荐人群/],
        ['no quota', {}, { quota: 0 }, /近30天还剩 0 次/],
        ['no template', { 'template-id': '404' }, {}, /not in the template list/],
        ['template not approved', {}, { templates: [{ id: 5001, content: 'x $shortLink$', status: 0, custom: true }] }, /待审核/],
        ['coupon variable without a coupon', {}, { templates: [{ id: 5001, content: '减 $discount$ 元', status: 1, custom: true }] }, /coupon must be chosen/],
        ['SKU of another item', { 'sku-id': 'sku-other' }, {}, /not one of item item-p1's SKUs/],
        ['item that is not the shop\'s', { 'item-id': 'item-none' }, {}, /not one of item item-none's SKUs/],
        ['missing event', { 'sku-id': undefined, 'item-id': undefined, 'event-uid': 'evt-none' }, {}, /event evt-none is not among/],
        ['a twin waiting', {}, { plans: [planRow({ name: 'xhs-test 计划', status: 1 })] }, /already waiting to be sent/],
        ['cost unknown (the template cannot be judged, so no segment count is asked)', {}, { templates: [{ id: 5001, content: 'x $shortLink$', status: 2, custom: true }] }, /费用未知/],
        ['coupon of another channel', { 'coupon-template-id': 'c0ffee00c0ffee00c0ffee01' }, { coupons: [couponTemplateRow({ basic_info: { ...couponTemplateRow().basic_info, promotion_channel: 48 } })] }, /channels 1001 and 25/],
        ['coupon that is not there', { 'coupon-template-id': 'c0ffee00c0ffee00c0ffee77' }, {}, /was not found/],
    ];
    for (const [why, over, cfg, re] of cases) {
        const { it, st, out } = await exec(over, cfg);
        assert.deepEqual([it.outcome, st.writes.length, out.exitCode], ['STATE_CONFLICT', 0, 1], why);
        assert.match(it.detail, re, why);
    }
    // a template whose own text needs no coupon and a coupon attached anyway is the seller's choice, not a conflict
    const free = await exec({ 'coupon-template-id': 'c0ffee00c0ffee00c0ffee01' });
    assert.equal(free.st.writes.length, 1);
});

test('execute: a quota entry the platform does not give, an answer in another shape, a platform "no" on a read → FAILED and nothing sent (never read as 0 or as open)', async () => {
    const none = await exec({}, { quota: 'none' });
    assert.deepEqual([none.it.outcome, none.it.notSent, none.st.writes.length], ['FAILED', true, 0]);
    assert.match(none.it.detail, /no entry for contactType 0/);
    const count = await exec({}, { segments: null });
    assert.deepEqual([count.it.outcome, count.it.notSent, count.st.writes.length], ['FAILED', true, 0]);
    assert.match(count.it.detail, /sms_message_count answered without a segment count/);
    const p = usersPlatform();
    const h = usersHarness((r) => (r.pathname.endsWith('/seller/info/v2') ? { code: 0, success: true, msg: '成功', data: { seller_id: 'seller-sim-9001' } } : p.handler(r)));
    const o = await cmd.run({ ...opts(), execute: true }, h.ctx);
    assert.deepEqual([o.result.items[0].outcome, p.st.writes.length], ['FAILED', 0]);
    assert.match(o.result.items[0].detail, /seller_name/);
    const q = usersPlatform();
    const h2 = usersHarness((r) => (r.pathname.endsWith('/crm/sms_template') ? { code: -1, success: false, msg: '服务繁忙', data: null } : q.handler(r)));
    const o2 = await cmd.run({ ...opts(), execute: true }, h2.ctx);
    assert.deepEqual([o2.result.items[0].outcome, q.st.writes.length], ['FAILED', 0]);
    assert.match(o2.result.items[0].detail, /服务繁忙/);
});

test('execute: the platform says no → FAILED with its words and no undo; a lost answer → INDETERMINATE and the POST is not repeated; a row that never shows → ACCEPTED_UNVERIFIED after the waits; two new rows of that name → not told apart', async () => {
    const no = await exec({}, { say: { code: -1, success: false, msg: '模板审核未通过', data: null } });
    assert.deepEqual([no.it.outcome, no.st.writes.length, no.out.exitCode], ['FAILED', 1, 1]);
    assert.match(no.it.detail, /模板审核未通过/);
    assert.equal('undo' in no.it, false);
    const lost = await exec({}, { lose: true });
    assert.deepEqual([lost.it.outcome, lost.st.writes.length], ['INDETERMINATE', 1]);
    assert.match(lost.it.recheck, /xhs operation-plans.*a second send creates a second plan/);
    const ghost = await exec({}, { ignoreWrite: true });
    assert.deepEqual([ghost.it.outcome, ghost.st.writes.length, ghost.h.sleeps], ['ACCEPTED_UNVERIFIED', 1, [2000, 2000, 2000]]);
    assert.match(ghost.it.detail, /not in the plan list yet/);
    assert.match(ghost.it.recheck, /xhs operation-plans/);
    assert.equal('planId' in ghost.it.state, false, 'a plan that did not show has no id to report');
    const twin = await exec({}, { twinRow: true });
    assert.equal(twin.it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(twin.it.detail, /2 new plans carry this name/);
});

test('execute: terms the platform shows differently are reported with both values — not a success (the size it recorded, a status other than 初始化)', async () => {
    const size = await exec({}, { rowEstimate: 999 });
    assert.equal(size.it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(size.it.readBack.mismatched, [{ field: 'estimateCount', requested: 1200, observed: 999 }]);
    const status = await exec({}, { rowStatus: 6 });
    assert.deepEqual(status.it.readBack.mismatched, [{ field: 'status', requested: 1, observed: 6 }]);
});

test('cancel: preview {} with the id in the query; execute reads the list, sends ONE PUT, reads again → 已取消 (7) VERIFIED; already cancelled → NO_CHANGE_NEEDED; running, done or unknown → STATE_CONFLICT; ignored → ACCEPTED_UNVERIFIED', async () => {
    const pre = await run({ action: 'cancel', 'plan-id': '7001' });
    assert.deepEqual([pre.h.seen.length, pre.r.summary.overall, pre.it.request.method, pre.it.request.url, pre.it.request.body], [0, 'PREVIEW_ONLY', 'PUT', 'https://ark.xiaohongshu.com/api/edith/crm/activity_cancel?activityId=7001&from=ark', {}]);
    assert.equal(pre.r.write.id, 'users.plan.cancel');
    const done = await run({ action: 'cancel', 'plan-id': '7001', execute: true }, { plans: [planRow()] });
    assert.deepEqual(seq(done.h), ['GET crm/activity', 'PUT crm/activity_cancel', 'GET crm/activity']);
    assert.equal(done.h.seen[1].search, '?activityId=7001&from=ark');
    assert.equal(done.h.seen[1].rawBody, '{}');
    assert.deepEqual([done.it.outcome, done.out.exitCode, done.st.writes.length, done.it.readBack.matched, 'undo' in done.it], ['VERIFIED_SUCCESS', 0, 1, ['status'], false]);
    assert.deepEqual(done.it.state.status, { before: { code: 1, text: '初始化（待发送，可终止）' }, after: 7 });
    const again = await run({ action: 'cancel', 'plan-id': '7001', execute: true }, { plans: [planRow({ status: 7 })] });
    assert.deepEqual([again.it.outcome, again.st.writes.length, again.out.exitCode], ['NO_CHANGE_NEEDED', 0, 0]);
    for (const status of [2, 3, 6]) {
        const c = await run({ action: 'cancel', 'plan-id': '7001', execute: true }, { plans: [planRow({ status })] });
        assert.deepEqual([c.it.outcome, c.st.writes.length], ['STATE_CONFLICT', 0], `status ${status}`);
        assert.match(c.it.detail, /终止 only for 初始化/);
    }
    const none = await run({ action: 'cancel', 'plan-id': '9', execute: true }, { plans: [planRow()] });
    assert.deepEqual([none.it.outcome, none.st.writes.length], ['STATE_CONFLICT', 0]);
    assert.match(none.it.detail, /not in the plan list/);
    const ghost = await run({ action: 'cancel', 'plan-id': '7001', execute: true }, { plans: [planRow()], ignoreWrite: true });
    assert.deepEqual([ghost.it.outcome, ghost.st.writes.length, ghost.it.readBack.mismatched], ['ACCEPTED_UNVERIFIED', 1, [{ field: 'status', requested: 7, observed: 1 }]]);
    assert.deepEqual(ghost.h.sleeps, [2000, 2000, 2000], 'the list is re-read after the waits, never re-sent');
    assert.match(ghost.it.recheck, /xhs operation-plans/);
    const lost = await run({ action: 'cancel', 'plan-id': '7001', execute: true }, { plans: [planRow()], lose: true });
    assert.deepEqual([lost.it.outcome, lost.st.writes.length], ['INDETERMINATE', 1]);
});

test('usage: an action is required; the options of the other action are refused; a write never goes over direct HTTP (flag or environment), nothing read, nothing announced', async () => {
    for (const bad of [{ action: undefined }, { action: 'send' }, { action: 'cancel' }, { action: 'cancel', 'plan-id': 'a b' }, { action: 'cancel', 'plan-id': '7001', name: 'x' }, { action: 'create', 'plan-id': '7001' },
        { 'crowd-id': undefined }, { name: undefined }, { 'send-time': '2026-10-09 22:00:00' }, { 'sku-id': undefined, 'item-id': undefined }]) {
        const p = usersPlatform();
        const h = usersHarness(p.handler);
        await assert.rejects(() => cmd.run({ ...opts(), ...bad, execute: true }, h.ctx), usage, JSON.stringify(bad));
        assert.equal(h.seen.length, 0);
    }
    for (const [o, env] of [[{ transport: 'http' }, {}], [{}, { XHS_TRANSPORT: 'http' }], [{ 'http-acceptance': true }, {}]]) {
        const p = usersPlatform();
        const h = usersHarness(p.handler);
        h.ctx.env = env;
        await assert.rejects(() => cmd.run({ ...opts(), execute: true, ...o }, h.ctx), usage, JSON.stringify([o, env]));
        assert.deepEqual([h.seen.length, h.notes], [0, []]);
    }
});

test('usage, each rule on its own: an unknown action is refused even with a plan id (it must never become a cancel), a cancel needs a usable --plan-id and nothing else', async () => {
    const bare = { 'crowd-id': undefined, name: undefined, 'template-id': undefined, 'send-time': undefined, 'sku-id': undefined, 'item-id': undefined };
    for (const [o, re] of [
        [{ ...bare, action: 'delete', 'plan-id': '7001' }, /--action must be create or cancel/],
        [{ ...bare, action: undefined, 'plan-id': '7001' }, /--action must be create or cancel/],
        [{ ...bare, action: 'cancel' }, /--plan-id is required/],
        [{ ...bare, action: 'cancel', 'plan-id': 'a b' }, /--plan-id is required/],
        [{ ...bare, action: 'cancel', 'plan-id': '7001', 'crowd-id': '48001' }, /cancel takes --plan-id only \(not --crowd-id\)/],
    ]) {
        const p = usersPlatform({ plans: [planRow()] });
        const h = usersHarness(p.handler);
        await assert.rejects(() => cmd.run({ ...o, execute: true }, h.ctx), (e) => usage(e) && re.test(e.message), JSON.stringify(o));
        assert.deepEqual([h.seen.length, p.st.writes.length], [0, 0]);
    }
});

// ════════ edges the first mutation run found unguarded ════════

test('the limits at their edges: 20 characters of name, a crowd of one, a 100-character shop name and a send time of exactly 1e12 ms pass the registry, one past each is refused; the list queries\' defaults; second-precision times at 1e9', () => {
    const q = { from: 'ark' };
    assert.equal(planCreateProblem(goodBody({ name: 'x'.repeat(NAME_MAX) }), q), null);
    assert.match(planCreateProblem(goodBody({ name: 'x'.repeat(NAME_MAX + 1) }), q), /longer than 20/);
    assert.equal(planCreateProblem(goodBody({ estimateCount: 1 }), q), null, 'a crowd of one person is a crowd');
    assert.match(planCreateProblem(goodBody({ estimateCount: 0 }), q), /estimateCount/);
    assert.equal(planCreateProblem(goodBody({ shopName: '店'.repeat(100) }), q), null);
    assert.match(planCreateProblem(goodBody({ shopName: '店'.repeat(101) }), q), /shopName/);
    assert.equal(planCreateProblem(goodBody({ sendTimeMs: 1e12 }), q), null);
    assert.match(planCreateProblem(goodBody({ sendTimeMs: 1e12 - 1 }), q), /sendTime/);
    assert.deepEqual(templatesQuery(), { pageNo: 1, pageSize: 10, from: 'ark' });
    assert.deepEqual(planListQuery(), { page: 1, size: 10, activityType: 0, from: 'ark' });
    assert.equal(normalizeTimeMs(1e9), 1e12, 'exactly 1e9 is a time in seconds');
    assert.equal(normalizeTimeMs(1e9 - 1), null);
    assert.equal(normalizeTimeMs(1e12 - 1), (1e12 - 1) * 1000, 'below 1e12 is seconds');
    // a SKU row that is not an object or whose id is not a text is a changed answer, never skipped
    for (const bad of [[null], [{ skuId: 5 }], [{ skuId: '' }], ['s1']]) assert.throws(() => readItemSkus({ skusMap: { i: bad } }, 'i'), mismatch, JSON.stringify(bad));
});

test('the preview of an event link says 活动页, and no quota is shown before anything was read; 1 left is enough, 0 is refused; a refusal after the quota was read shows it', async () => {
    const ev = await run(opts({ 'sku-id': undefined, 'item-id': undefined, 'event-uid': 'evt-sim-1' }));
    assert.deepEqual(ev.r.plan.link, { type: '活动页', id: 'evt-sim-1' });
    assert.equal('quota' in ev.r, false);
    assert.equal('quota' in (await run(opts())).r, false);
    const one = await exec({}, { quota: 1 });
    assert.deepEqual([one.st.writes.length, one.it.outcome], [1, 'ACCEPTED_UNVERIFIED']);
    const none = await exec({}, { quota: 0 });
    assert.deepEqual([none.st.writes.length, none.it.outcome, none.r.cost.known, none.r.cost.quotaRemaining], [0, 'STATE_CONFLICT', true, 0], 'the cost is known and the quota used up: both are said');
    const gone = await exec({ 'template-id': '404' });
    assert.deepEqual(gone.r.quota, { remaining: 5 }, 'the quota was read before the template was found missing');
    assert.equal(gone.r.cost.known, false);
});

test('an unknown or zero crowd size gives no reach and no cost (never a 0.00 bill for nobody), and a link that cannot be found asks for no segment count', async () => {
    for (const estimate of [null, 0]) {
        const a = await exec({}, { crowds: { recommended: [crowdRow({ estimateCrowdCounts: estimate })] } });
        assert.equal(a.it.outcome, 'STATE_CONFLICT', String(estimate));
        assert.deepEqual([a.r.reach.known, a.r.cost.known], [false, false], String(estimate));
    }
    const ev = await exec({ 'sku-id': undefined, 'item-id': undefined, 'event-uid': 'evt-none' });
    assert.equal(ev.it.outcome, 'STATE_CONFLICT');
    assert.equal(seq(ev.h).includes('POST crm/sms_message_count'), false, 'no segment count is asked for a plan that cannot be sent');
    const sku = await exec({ 'sku-id': 'sku-other' });
    assert.equal(seq(sku.h).includes('POST crm/sms_message_count'), false);
});

test('a coupon row that carries no claim amounts cannot build couponPO: refused with the platform\'s row named, nothing sent', async () => {
    const tpl = [{ id: 5001, name: 'm', content: '减 $discount$ 元 $shortLink$', status: 1, custom: true }];
    for (const claim of [null, undefined]) {
        const row = couponTemplateRow();
        if (claim === undefined) delete row.claim_limit.claim_amount_info; else row.claim_limit.claim_amount_info = claim;
        const a = await exec({ 'coupon-template-id': 'c0ffee00c0ffee00c0ffee01' }, { coupons: [row], templates: tpl });
        assert.deepEqual([a.it.outcome, a.st.writes.length], ['STATE_CONFLICT', 0], String(claim));
        assert.match(a.it.detail, /carries no claim amounts/);
    }
});

test('a crowd list or a plan list that cannot be read whole is never judged from part: FAILED, nothing sent (create and cancel)', async () => {
    const crowds = await exec({}, { crowdCount: 30 });
    assert.deepEqual([crowds.it.outcome, crowds.it.notSent, crowds.st.writes.length], ['FAILED', true, 0]);
    assert.match(crowds.it.detail, /list was not read whole/);
    const plans = await exec({}, { plans: [planRow({ id: 7002, name: 'xhs-test 别的计划' })], planCount: 40 });
    assert.deepEqual([plans.it.outcome, plans.it.notSent, plans.st.writes.length], ['FAILED', true, 0]);
    assert.match(plans.it.detail, /plan list was not read whole/);
    const cancel = await run({ action: 'cancel', 'plan-id': '7001', execute: true }, { plans: [planRow()], planCount: 40 });
    assert.deepEqual([cancel.it.outcome, cancel.it.notSent, cancel.st.writes.length], ['FAILED', true, 0]);
    assert.match(cancel.it.detail, /plan list was not read whole/);
});

test('the page caps: 601 recommended crowds, 1001 templates and 1001 plans are more than this tool reads (50 pages of 12, 50 of 20, 100 of 10) — refused as unread; 13 crowds (a page of 12 and one of 1) are read whole', async () => {
    const many = (n, make) => Array.from({ length: n }, (_, i) => make(i));
    const crowds = await exec({}, { crowds: { recommended: many(601, (i) => crowdRow({ id: 50000 + i })) } });
    assert.deepEqual([crowds.it.outcome, crowds.it.notSent, crowds.st.writes.length], ['FAILED', true, 0]);
    assert.match(crowds.it.detail, /list was not read whole/);
    const templates = many(1001, (i) => ({ id: 6000 + i, name: `m${i}`, content: `x ${i} $shortLink$`, status: 1, custom: true }));
    const t = await exec({ 'template-id': '7000' }, { templates });
    assert.deepEqual([t.it.outcome, t.it.notSent, t.st.writes.length], ['FAILED', true, 0]);
    assert.match(t.it.detail, /template list was not read whole/);
    const p = await exec({}, { plans: many(1001, (i) => planRow({ id: 10000 + i, name: `xhs-test 计划${i}` })) });
    assert.deepEqual([p.it.outcome, p.it.notSent, p.st.writes.length], ['FAILED', true, 0]);
    assert.match(p.it.detail, /plan list was not read whole/);
    const thirteen = await exec({}, { crowds: { recommended: [crowdRow(), ...many(12, (i) => crowdRow({ id: 51000 + i }))] } });
    assert.deepEqual([thirteen.it.outcome, thirteen.st.writes.length], ['ACCEPTED_UNVERIFIED', 1]);
});

test('through the CLI: the preview needs no browser; a missing crowd, a time in the past, --transport http exit 2 without touching it; the command is listed and its help names the cost', async () => {
    const chrome = await fakeChrome();
    try {
        const day = new Date(Date.now() + 86400000);
        const text = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(day);
        const argv = ['operation-plan', '--action', 'create', '--crowd-id', '48001', '--name', 'xhs-test 计划', '--template-id', '5001', '--send-time', `${text} 10:00:00`, '--sku-id', 'sku-p1a', '--item-id', 'item-p1'];
        const pre = await cli(argv, { XHS_CDP_ENDPOINT: chrome.endpoint });
        assert.equal(pre.code, 0);
        const printed = JSON.parse(pre.stdout);
        assert.equal(printed.summary.overall, 'PREVIEW_ONLY');
        assert.equal(printed.cost.known, false);
        for (const bad of [argv.filter((_, i) => i !== 4 && i !== 5), [...argv.slice(0, 9), '2020-01-01 10:00:00', ...argv.slice(10)], [...argv, '--transport', 'http', '--execute'], [...argv, '--force'], ['operation-plan']]) {
            assert.equal((await cli(bad, { XHS_CDP_ENDPOINT: chrome.endpoint })).code, 2, bad.join(' '));
        }
        assert.equal(chrome.count(), 0);
        assert.match((await cli(['--help'], {})).stdout, /\n  operation-plan /);
        assert.match((await cli(['operation-plan', '--help'], {})).stdout, /Reach and cost/);
    } finally { await chrome.close(); }
});
