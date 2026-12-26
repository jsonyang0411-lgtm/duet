// The write guard (src/write-guard.mjs): a command that changes the platform can send only the registered request of a registered write, and every
// place that sends a change is accounted for. The read guard has the same kind of tests in test/read-guard.test.mjs.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { RISK, WRITES, assertWriteRequest, httpWriteGate, listWrites, validRisk, writeEntry } from '../src/write-guard.mjs';
import { SIGN_PROFILES } from '../src/sign.mjs';
import { isReadRequest } from '../src/read-guard.mjs';
import { readPlatform, writePlatform } from '../src/platform.mjs';
import { buildRequest } from '../src/request.mjs';
import { getSite } from '../src/sites.mjs';
import { READBACK, buildR2CreateBody } from '../src/ad/r2.mjs';

const ark = getSite('ark');
const build = (path, method = 'POST', body = {}) => buildRequest({ site: ark, path, method, body });
const guard = (e) => e.code === 'WRITE_GUARD' && e.exitCode === 2 && e.requestNotSent === true;   // refused before anything left: a write plan reports it FAILED / notSent, never INDETERMINATE

/** Every command that sends a change, with the writes it is. A command is added here on purpose, in the change that registers its writes. */
const WRITE_COMMANDS = Object.freeze({
    'campaign-status.mjs': ['ad.campaign.status'],
    'campaign-batch-edit.mjs': ['ad.campaign.budget.batch_set', 'ad.campaign.bid.batch_set'],
    'campaign-batch-status.mjs': ['ad.campaign.pause.batch_set'],
    'trial-create.mjs': ['ad.r2.create'],
    'item-price.mjs': ['item.price.set', 'item.price.original_zero'],
    'item-shelf.mjs': ['item.shelf.set'],
    'order-mark.mjs': ['order.mark.set'],
    'product-template.mjs': ['product.template.create', 'product.template.rename', 'product.template.delete'],
    'product-draft.mjs': ['product.draft.create', 'product.draft.save', 'product.draft.delete'],
    'stock-adjust.mjs': ['item.stock.adjust'],
    'stock-alarm-set.mjs': ['inventory.alarm.set'],
    'stock-rollback-set.mjs': ['inventory.rollback.set'],
    'review-template.mjs': ['review.template.add', 'review.template.update', 'review.template.delete'],
    'review-reply.mjs': ['review.reply.create'],
    'review-reply-batch.mjs': ['review.reply.batch'],
    'review-appeal.mjs': ['review.appeal.create'],
    'review-note-ops.mjs': ['review.note.topping', 'review.note.selected', 'review.note.selected_batch'],
    'custom-crowd.mjs': ['users.crowd.create', 'users.crowd.delete'],
    'sms-template.mjs': ['users.sms_template.create', 'users.sms_template.delete'],
    'crowd-insight.mjs': ['users.crowd.insight'],
    'crowd-old-customer.mjs': ['users.crowd.override_tier'],
    'aftersale-delay.mjs': ['aftersale.delay.handle', 'aftersale.delay.receive'],
    'aftersale-agree.mjs': ['aftersale.audit.agree_refund', 'aftersale.transfer.exchange_to_refund', 'aftersale.reception.confirm_refund', 'aftersale.audit.agree_return'],
    'aftersale-reject.mjs': ['aftersale.audit.reject', 'aftersale.reception.reject'],
    'aftersale-exchange.mjs': ['aftersale.exchange.receive', 'aftersale.exchange.receive_and_ship', 'aftersale.exchange.ship', 'aftersale.exchange.express_edit', 'aftersale.returns.express_fill'],
    'aftersale-auto.mjs': ['aftersale.auto.sign_receive', 'aftersale.auto.refund_direct', 'aftersale.auto.refund_after_logistics_back', 'aftersale.auto.logistic_back_refund', 'aftersale.auto.reject'],
    'aftersale-intercept.mjs': ['aftersale.intercept.create'],
    'aftersale-negotiate.mjs': ['aftersale.negotiate.create', 'aftersale.negotiate.update'],
    'aftersale-evidence.mjs': ['aftersale.arbitrate.message', 'aftersale.arbitrate.evidence'],
    'aftersale-freight-claim.mjs': ['aftersale.freight_claim.agree', 'aftersale.freight_claim.modify', 'aftersale.freight_claim.reject'],
    'aftersale-appeal.mjs': ['aftersale.appeal.submit'],
    'aftersale-assistant-set.mjs': ['aftersale.assistant.change'],
    'pricing-risk-set.mjs': ['pricing.risk.lowest_discount.set', 'pricing.risk.redline.set', 'pricing.risk.remind.set'],
    'item-note-set.mjs': ['item.note.featured.save', 'item.note.featured.clear', 'item.note.explainer.set'],
    'order-express-set.mjs': ['order.express.update'],
    'pickup-cancel.mjs': ['pickup.order.cancel'],
    'order-ship.mjs': ['order.ship.whole', 'order.ship.unpack'],
    'item-delete.mjs': ['item.sku.delete'],
    'item-member-price.mjs': ['item.member_price.set', 'item.member_price.cancel'],
    'item-logistics.mjs': ['item.logistics.set', 'item.shipping_template.set'],
    'campaign-edit.mjs': ['ad.campaign.budget.set', 'ad.campaign.bid.set', 'ad.campaign.time_type.set', 'ad.campaign.rename', 'ad.campaign.new_customer.set', 'ad.campaign.qcpx.set'],
    'standard-create.mjs': ['ad.standard.create'],
    'coupon-end.mjs': ['coupon.template.end'],
    'coupon-edit.mjs': ['coupon.template.edit'],
    'coupon-create.mjs': ['coupon.template.create'],
    'promotion-group-state.mjs': ['promotion.group.active', 'promotion.group.delete', 'promotion.presale.end'],
    'live-flash-state.mjs': ['live_flash.group.active', 'promotion.group.delete'],
    'activity-withdraw.mjs': ['activity.registration.withdraw'],
    'activity-edit.mjs': ['activity.registration.edit', 'activity.price.appeal'],
    'activity-carry.mjs': ['activity.item.carry'],
    'price-guarantee.mjs': ['hubble.sku.enroll', 'hubble.auto_submit.set', 'hubble.sku.cancel', 'hubble.price.change'],
    'activity-enroll.mjs': ['activity.enroll.items'],
    'activity-sign.mjs': ['activity.protocol.sign', 'activity.guarantee.open', 'activity.delegate.protocol.sign'],
    'activity-delegate.mjs': ['activity.delegate.enroll', 'activity.delegate.price_edit', 'activity.delegate.withdraw', 'activity.delegate.withdraw_batch'],
    'order-ship-virtual.mjs': ['order.ship.virtual_recharge'],
    'order-ship-merge.mjs': ['order.ship.merge'],
    'order-ship-online.mjs': ['order.ship.online.single', 'order.ship.online.split', 'order.ship.online.merge'],
    'order-supplement.mjs': ['order.supplement.add'],
    'order-reship.mjs': ['order.reship'],
    'stock-unbind.mjs': ['item.stock.unbind'],
    'stock-clear.mjs': ['item.stock.clear'],
    'warehouse-set.mjs': ['warehouse.create', 'warehouse.update', 'warehouse.coverage.update'],
    'warehouse-priority.mjs': ['warehouse.priority.create', 'warehouse.priority.update', 'warehouse.priority.delete'],
    'channel-copy.mjs': ['item.channel.copy'],
    'channel-item.mjs': ['item.channel.create', 'item.channel.edit'],
    'direct-plan.mjs': ['direct.plan.create', 'direct.plan.group.update', 'direct.plan.group.stop', 'direct.plan.group.delete', 'direct.plan.items.add', 'direct.plan.items.rate', 'direct.plan.items.remove', 'direct.plan.coupon.create'],
    'operation-plan.mjs': ['users.plan.create', 'users.plan.cancel'],
    'fan-group-write.mjs': ['fans.earlybird.upsert', 'fans.earlybird.invalid', 'fans.benefit.create', 'fans.benefit.invalid', 'fans.benefit.ability', 'fans.tier.rename', 'fans.task.set'],
});

test('the registry is well-formed: unique ids, a real method, an absolute path, a known risk, evidence, and an undo that points at a registered write (or is self / none)', () => {
    const ids = WRITES.map((w) => w.id);
    assert.equal(new Set(ids).size, ids.length, 'no duplicate ids');
    assert.deepEqual(listWrites(), WRITES);
    for (const w of WRITES) {
        assert.match(w.id, /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/, w.id);
        assert.ok(['POST', 'PUT', 'DELETE', 'PATCH'].includes(w.method), `${w.id}: a write is never a GET`);
        assert.match(w.path, /^\/(api|edith|app_api)\/[A-Za-z0-9_\-/*]+$/, w.id);
        assert.equal(w.path.includes('${'), false, w.id);
        assert.ok(validRisk(w.risk), `${w.id}: risk ${w.risk}`);
        assert.ok(typeof w.evidence === 'string' && w.evidence.length >= 12, `${w.id} needs its evidence`);
        assert.ok(typeof w.read === 'string' && w.read, `${w.id} names the read that decides the result`);
        assert.ok(w.undo === null || w.undo === 'self' || ids.includes(w.undo), `${w.id}: undo ${w.undo}`);
        assert.ok(w.live === null || (typeof w.live.date === 'string' && typeof w.live.section === 'string'), `${w.id}: live is null or { date, section }`);
        assert.ok(w.http === undefined || (typeof w.http.date === 'string' && typeof w.http.section === 'string'), `${w.id}: http is absent or { date, section }`);
        if (w.noBody) assert.equal(w.keys, undefined, `${w.id}: a request with no body has no body keys`);
        else assert.ok(w.keys === null || (Array.isArray(w.keys) && w.keys.length > 0), `${w.id}: keys`);
        assert.ok(w.query === undefined || (Array.isArray(w.query) && w.query.length > 0 && w.query.every((k) => typeof k === 'string' && k)), `${w.id}: query`);
        if (w.method === 'DELETE') assert.equal(w.noBody, true, `${w.id}: a DELETE carries its id in the URL, not in a body`);
        assert.ok(writeEntry(w.id), w.id);
    }
    assert.deepEqual(Object.values(RISK).every(validRisk), true);
    assert.equal(validRisk('harmless'), false);
});

test('a write path is never also a registered read: a read command cannot send it', () => {
    for (const w of WRITES) {
        const sample = w.path.split('*').join('x');
        assert.equal(isReadRequest(w.method, sample, '{}'), false, `${w.id} ${sample}`);
    }
});

test('assertWriteRequest passes the registered request of the write it is told, and returns the entry', () => {
    const e = assertWriteRequest(build('ad:/campaign/update/status', 'POST', { actionType: 2, campaignIds: [1] }), 'ad.campaign.status');
    assert.deepEqual([e.id, e.risk, e.undo], ['ad.campaign.status', RISK.MONEY, 'self']);
    const created = buildR2CreateBody({ spuIds: ['spu-1'], roi: '3.5', budget: '300', materialSetting: [] }, { today: '2026-09-28' });
    assert.equal(assertWriteRequest(build('ad:/r2/ad/create', 'POST', created), 'ad.r2.create').id, 'ad.r2.create', 'the body the create command builds');
});

test('assertWriteRequest refuses, before anything is sent: an unregistered id, the wrong method, the wrong path, a read, an unreadable url, a body key the page does not send', () => {
    const ok = build('ad:/campaign/update/status', 'POST', { actionType: 2, campaignIds: [1] });
    assert.throws(() => assertWriteRequest(ok, 'ad.nothing'), guard);
    assert.throws(() => assertWriteRequest(ok, undefined), guard);
    assert.throws(() => assertWriteRequest(build('ad:/campaign/update/status', 'PUT', {}), 'ad.campaign.status'), guard, 'the registered method only');
    assert.throws(() => assertWriteRequest(buildRequest({ site: ark, path: 'ad:/campaign/update/status', method: 'GET' }), 'ad.campaign.status'), guard);
    assert.throws(() => assertWriteRequest(build('ad:/campaign/list', 'POST', {}), 'ad.campaign.status'), guard, 'another path of the same app');
    assert.throws(() => assertWriteRequest(build('ad:/r2/ad/create', 'POST', {}), 'ad.campaign.status'), guard, 'another write\'s request under this id');
    assert.throws(() => assertWriteRequest({ method: 'POST', url: 'not a url', body: '{}' }, 'ad.campaign.status'), guard);
    assert.throws(() => assertWriteRequest(build('ad:/campaign/update/status', 'POST', { actionType: 2, campaignIds: [1], budget: 9 }), 'ad.campaign.status'), (e) => guard(e) && /budget/.test(e.message), 'a key the page\'s request does not have');
    // a string body is read as JSON too; a body that is not an object has no keys to be the page's: it fails closed (it used to pass)
    assert.throws(() => assertWriteRequest({ ...ok, body: '{"actionType":2,"campaignIds":[1],"x":1}' }, 'ad.campaign.status'), guard);
    for (const body of ['not json', '[1,2]', 'actionType=3&campaignIds=1', '"text"', '5']) {
        assert.throws(() => assertWriteRequest({ ...ok, body }, 'ad.campaign.status'), (e) => guard(e) && /not a JSON object/.test(e.message), body);
    }
});

test('the two money writes carry a body shape of their own: a status change is one campaign and 1 / 2 / 3; a create is the page\'s form with its keys', () => {
    const status = (body) => build('ad:/campaign/update/status', 'POST', body);
    for (const [body, why] of [
        [{ actionType: 99, campaignIds: [1] }, 'an action the page does not have'], [{ actionType: 3, campaignIds: [1, 2, 3] }, 'a batch'], [{ actionType: 3, campaignIds: [] }, 'no campaign'],
        [{ actionType: 2, campaignIds: ['x'] }, 'an id that is not a number'], [{ actionType: 2, campaignIds: [0] }, 'zero'], [{ actionType: 2, campaignIds: [1.5] }, 'a fraction'],
        [{ actionType: '2', campaignIds: [1] }, 'a text action'], [{ campaignIds: [1] }, 'no action'], [{ actionType: 2, campaignIds: 7 }, 'a number for the list'],
    ]) assert.throws(() => assertWriteRequest(status(body), 'ad.campaign.status'), (e) => guard(e) && /campaign|actionType/.test(e.message), why);
    for (const action of [1, 2, 3]) assert.equal(assertWriteRequest(status({ actionType: action, campaignIds: [1234567890123] }), 'ad.campaign.status').id, 'ad.campaign.status');

    const body = buildR2CreateBody({ spuIds: ['spu-1', 'spu-2'], roi: '3.5', budget: '300', end: '2026-12-31', excludeNoteIds: ['n1'], materialSetting: [{ ecomBizSpuId: 'spu-1', noteSetting: [] }] }, { today: '2026-09-28' });
    const create = (b) => build('ad:/r2/ad/create', 'POST', b);
    assert.equal(assertWriteRequest(create(body), 'ad.r2.create').id, 'ad.r2.create');
    const live = buildR2CreateBody({ promote: 'live', liveUserId: 'user-1', roi: '2', budget: 'unlimited' }, { today: '2026-09-28' });
    assert.equal(assertWriteRequest(create(live), 'ad.r2.create').id, 'ad.r2.create', 'a live campaign has no SPU but a live user');
    const without = (k) => Object.fromEntries(Object.entries(body).filter(([key]) => key !== k));
    for (const [b, why] of [
        [{ anything: 1, goes: 2 }, 'a body that is not the page\'s'], [{ ...body, brandNewField: 7 }, 'a key the page never sends'], [{}, 'empty'],
        [{ ...body, campaignDayBudget: 999999999.5 }, 'a fraction of 分'], [{ ...body, campaignDayBudget: 0 }, 'a zero budget'], [{ ...body, limitDayBudget: 0 }, 'a budget with 不限预算'],
        [without('campaignDayBudget'), 'a limited budget with no amount'], [{ ...body, limitDayBudget: 2 }, 'an unknown budget mode'], [{ ...body, constraintValue: 0 }, 'a zero ROI'],
        [{ ...body, constraintValue: -350 }, 'a negative ROI'], [{ ...body, startTime: '2026/09/28' }, 'a date in another form'], [{ ...body, timeType: 2 }, 'an unknown time type'],
        [{ ...body, expireTime: '' }, '自定义 with no end'], [{ ...body, expireTime: '2026-09-01' }, 'an end before the start'], [{ ...body, timeType: 0 }, '长期投放 with an end'],
        [{ ...body, ecomBizSpuIds: [] }, 'neither an SPU nor a live user'], [{ ...body, ecomBizSpuIds: ['spu-1', 'spu-1'] }, 'an SPU twice'], [{ ...body, ecomBizSpuIds: [7] }, 'an SPU id that is not text'],
        [{ ...body, excludeNoteIds: 'n1' }, 'a list given as text'], [{ ...body, r2MaterialSetting: 'x' }, 'material settings that are not a list'], [{ ...body, newCustomerFlag: 1 }, '新客快投 on with no ROI'],
        [{ ...body, marketingTarget: '3' }, 'a text target'],
    ]) assert.throws(() => assertWriteRequest(create(b), 'ad.r2.create'), guard, why);
    // the registry's key list and the create command's read-back table name the same keys: a field added to one is added to the other
    assert.deepEqual([...WRITES.find((w) => w.id === 'ad.r2.create').keys].sort(), Object.keys(READBACK).sort());
});

test('one value per query key: a repeated key (?id=<ok>&id=<anything>) is refused, because the check sees one of them and the platform may take the other', () => {
    const del = (search) => ({ method: 'DELETE', url: `https://ark.xiaohongshu.com/api/edith/crm/crowd${search}`, headers: [] });
    assert.equal(assertWriteRequest(del('?id=crowd123456'), 'users.crowd.delete').id, 'users.crowd.delete');
    assert.throws(() => assertWriteRequest(del('?id=crowd123456&id=other123456'), 'users.crowd.delete'), (e) => guard(e) && /repeated query key/.test(e.message));
    assert.throws(() => assertWriteRequest(del('?id=crowd123456&id=crowd123456'), 'users.crowd.delete'), guard, 'even the same value twice');
});

test('the after-sales order id of aftersale.delay.receive is checked in the path (the registry\'s "*" matches any text there)', () => {
    const receive = (id) => buildRequest({ site: ark, path: `edith:/after-sales/returns/${id}/reception/delay`, method: 'POST', body: {} });
    assert.equal(assertWriteRequest(receive('A1b2C3d4E5'), 'aftersale.delay.receive').id, 'aftersale.delay.receive');
    for (const id of ['%20;x', 'ab', 'a b c d e f', 'x'.repeat(40), 'ok1234;rm', 'ok1234%2Fx']) assert.throws(() => assertWriteRequest(receive(id), 'aftersale.delay.receive'), (e) => guard(e) && /letters and digits/.test(e.message), id);
});

test('writePlatform checks the registry before the transport is touched, then sends once through callPlatform', async () => {
    let calls = 0;
    const transport = { request: async () => { calls += 1; return { sent: true, status: 200, text: JSON.stringify({ code: 0, success: true, msg: 'ok', data: {} }), responseURL: 'https://ark.xiaohongshu.com/x', contentType: 'application/json' }; } };
    await assert.rejects(() => writePlatform(transport, build('ad:/campaign/list', 'POST', {}), { write: 'ad.campaign.status' }), guard);
    await assert.rejects(() => writePlatform(transport, build('ad:/campaign/update/status', 'POST', { actionType: 2, campaignIds: [1] }), {}), guard, 'no write id: refused');
    assert.equal(calls, 0, 'the transport was not used for a refused request');
    const out = await writePlatform(transport, build('ad:/campaign/update/status', 'POST', { actionType: 2, campaignIds: [1] }), { write: 'ad.campaign.status', timeoutMs: 1000 });
    assert.equal(calls, 1);
    assert.equal(out.env.ok, true);
});

test('only the listed commands send a change, each through writePlatform with the write ids it declares; nothing else calls writePlatform', async () => {
    const dir = new URL('../src/commands/', import.meta.url);
    const users = fs.readdirSync(dir).filter((f) => f.endsWith('.mjs') && f !== 'write-run.mjs' && /\b(writePlatform|runWriteCommand)\(/.test(fs.readFileSync(new URL(f, dir), 'utf8'))).sort();
    assert.deepEqual(users, Object.keys(WRITE_COMMANDS).sort(), 'a command that changes the platform is added to WRITE_COMMANDS on purpose');
    for (const [file, ids] of Object.entries(WRITE_COMMANDS)) {
        const mod = await import(new URL(file, dir));
        const declared = mod.WRITE_IDS ?? (mod.WRITE_ID ? [mod.WRITE_ID] : []);
        assert.deepEqual([...declared].sort(), [...ids].sort(), `${file} declares the writes it is`);
        for (const id of declared) assert.ok(writeEntry(id), `${file}: ${id} is registered`);
        const src = fs.readFileSync(new URL(file, dir), 'utf8');
        assert.equal(/\bcallPlatform\(/.test(src), false, `${file} sends through writePlatform, not callPlatform`);
    }
    // every registered write belongs to a command in the list
    const covered = new Set(Object.values(WRITE_COMMANDS).flat());
    for (const w of WRITES) assert.ok(covered.has(w.id), `${w.id} is registered but no command in WRITE_COMMANDS is it`);
    for (const sub of ['../src/ark/', '../src/ad/']) {
        const d = new URL(sub, import.meta.url);
        const bad = fs.readdirSync(d).filter((f) => f.endsWith('.mjs') && /\bwritePlatform\(|\bcallPlatform\(/.test(fs.readFileSync(new URL(f, d), 'utf8')));
        assert.deepEqual(bad, [], `${sub} builds requests; it does not send them`);
    }
});

test('a registered body shape is held to: the stock write refuses a body that is not the page\'s (a placeholder text for the change, a zero, a second SKU, an extra field, no list) before anything is sent', () => {
    const stock = (adjustStockInfo, extra = {}) => ({ method: 'POST', url: 'https://ark.xiaohongshu.com/api/edith/product/adjust_sku_stock', body: JSON.stringify({ adjustStockInfo, ...extra }) });
    const good = [{ skuId: 'S1', whcode: 'W1', stockChange: -2 }];
    assert.equal(assertWriteRequest(stock(good), 'item.stock.adjust').id, 'item.stock.adjust');
    for (const [bad, re] of [
        [[{ skuId: 'S1', whcode: 'W1', stockChange: '(--set 40: the change is computed)' }], /stockChange must be a whole number/],
        [[{ skuId: 'S1', whcode: 'W1', stockChange: 0 }], /other than 0/],
        [[{ skuId: 'S1', whcode: 'W1', stockChange: 1.5 }], /whole number/],
        [[{ skuId: 'S1', whcode: '', stockChange: 1 }], /skuId and whcode/],
        [[{ skuId: 'S1', whcode: 'W1', stockChange: 1, removeTag: true }], /removeTag/],
        [[good[0], good[0]], /exactly one SKU/],
        [[], /exactly one SKU/],
        ['x', /exactly one SKU/],
    ]) assert.throws(() => assertWriteRequest(stock(bad), 'item.stock.adjust'), (e) => guard(e) && re.test(e.message), JSON.stringify(bad));
    assert.throws(() => assertWriteRequest({ ...stock(good), body: 'not json' }, 'item.stock.adjust'), (e) => guard(e) && /not a JSON object/.test(e.message));
    assert.throws(() => assertWriteRequest({ ...stock(good), body: '[1]' }, 'item.stock.adjust'), guard);
});

test('direct HTTP for a write (httpWriteGate): closed by default; a write opens only by its record or its acceptance run — an XYS app\'s too, but then UNSIGNED; any other format never; and the writes recorded as accepted are exactly the ones that were run', () => {
    const md5 = SIGN_PROFILES['ads-cf'];
    const xys = SIGN_PROFILES.itemark;
    assert.equal(md5.format, 'md5');
    assert.equal(xys.format, 'xys');
    const plain = { id: 'x.write', path: '/api/edith/x' };
    const accepted = { ...plain, http: { date: '2026-01-01', section: 'x' } };
    assert.deepEqual(httpWriteGate({ entry: plain, profile: md5 }), { ok: false, reason: '"x.write" has not been accepted over HTTP (the registry has no `http` record for it); its acceptance run is asked for with --http-acceptance' });
    assert.deepEqual(httpWriteGate({ entry: plain, profile: md5, acceptance: true }), { ok: true, acceptanceRun: true, unsigned: false });
    assert.deepEqual(httpWriteGate({ entry: accepted, profile: md5 }), { ok: true, acceptanceRun: false, unsigned: false });
    // an XYS app (authorized 2026-10-19): closed without the flag and without a record — and the refusal says what the flag would do — open for its acceptance run or its record, both UNSIGNED
    const closed = httpWriteGate({ entry: plain, profile: xys });
    assert.equal(closed.ok, false);
    assert.match(closed.reason, /has not been accepted over HTTP.*signs with xys.*UNSIGNED/);
    assert.deepEqual(httpWriteGate({ entry: plain, profile: xys, acceptance: true }), { ok: true, acceptanceRun: true, unsigned: true });
    assert.deepEqual(httpWriteGate({ entry: accepted, profile: xys }), { ok: true, acceptanceRun: false, unsigned: true });
    assert.equal(httpWriteGate({ entry: null, profile: md5, acceptance: true }).ok, false);
    assert.equal(httpWriteGate({ entry: plain, profile: null, acceptance: true }).ok, false);
    for (const format of ['unsigned', undefined, 'other']) {
        const g = httpWriteGate({ entry: accepted, profile: { appId: 'p', format }, acceptance: true });
        assert.equal(g.ok, false, String(format));
        assert.match(g.reason, /only for md5/);
    }
    // recording a write as accepted over HTTP is a person's edit together with this test: seventeen — seven from the acceptance runs of 2026-10-15 (VALIDATION F50, F51 and F52) and 2026-10-16 (F60 and F61),
    // the seven 定向计划 writes from the acceptance runs of 2026-10-20 (F68: one test plan group, every write once, each VERIFIED_SUCCESS),
    // and the three batch writes of 乘风 from the acceptance runs of 2026-10-21 (F74: budget, ROI and pause, one campaign per request, session file and the debug port unreachable)
    assert.deepEqual(WRITES.filter((w) => w.http).map((w) => [w.id, w.http]), [
        ['ad.campaign.status', { date: '2026-10-15', section: '三十四' }],
        ['ad.r2.create', { date: '2026-10-16', section: '三十四' }],
        ['ad.campaign.budget.set', { date: '2026-10-15', section: '三十四' }],
        ['ad.campaign.bid.set', { date: '2026-10-16', section: '三十四' }],
        ['ad.campaign.budget.batch_set', { date: '2026-10-21', section: 'F74' }],
        ['ad.campaign.bid.batch_set', { date: '2026-10-21', section: 'F74' }],
        ['ad.campaign.pause.batch_set', { date: '2026-10-21', section: 'F74' }],
        ['ad.campaign.time_type.set', { date: '2026-10-15', section: '三十四' }],
        ['ad.campaign.rename', { date: '2026-10-15', section: '三十四' }],
        ['ad.standard.create', { date: '2026-10-15', section: '三十四' }],
        ['direct.plan.create', { date: '2026-10-20', section: '三十五' }],
        ['direct.plan.group.update', { date: '2026-10-20', section: '三十五' }],
        ['direct.plan.group.stop', { date: '2026-10-20', section: '三十五' }],
        ['direct.plan.group.delete', { date: '2026-10-20', section: '三十五' }],
        ['direct.plan.items.add', { date: '2026-10-20', section: '三十五' }],
        ['direct.plan.items.rate', { date: '2026-10-20', section: '三十五' }],
        ['direct.plan.items.remove', { date: '2026-10-20', section: '三十五' }],
    ]);
});

test('a write goes only to a covered origin: the registered request of a registered write, sent to another host, is refused before the transport', () => {
    const good = build('edith:/product/adjust_sku_stock', 'POST', { adjustStockInfo: [{ skuId: 's', whcode: 'w', stockChange: 1 }] });
    assert.equal(assertWriteRequest(good, 'item.stock.adjust').id, 'item.stock.adjust');
    for (const url of ['https://other.example/api/edith/product/adjust_sku_stock', 'http://ark.xiaohongshu.com/api/edith/product/adjust_sku_stock', '/api/edith/product/adjust_sku_stock']) {
        assert.throws(() => assertWriteRequest({ ...good, url }, 'item.stock.adjust'), (e) => guard(e) && /not an origin of a covered site/.test(e.message), url);
    }
});

test('the r2 create body shape at its edges: the smallest ROI and budget the page\'s multiply gives pass, a one-day campaign passes, and each rule refuses on its own (not by another rule\'s luck)', () => {
    const create = (b) => build('ad:/r2/ad/create', 'POST', b);
    const base = buildR2CreateBody({ spuIds: ['spu-1'], roi: '3.5', budget: '300', end: '2026-12-31', materialSetting: [] }, { today: '2026-09-28' });
    const long = buildR2CreateBody({ spuIds: ['spu-1'], roi: '3.5', budget: '300', materialSetting: [] }, { today: '2026-09-28' });
    // edges that are valid
    for (const [b, why] of [
        [buildR2CreateBody({ spuIds: ['s'], roi: '0.01', budget: '0.01', materialSetting: [] }, { today: '2026-09-28' }), 'a ROI of 0.01 and a budget of 0.01 元 are 1 and 1 after ×100'],
        [{ ...base, expireTime: '2026-09-28' }, 'an end on the start day (a one-day campaign)'],
        [{ ...long, newCustomerFlag: 2 }, '新客快投 off (2)'],
        [{ ...long, newCustomerFlag: 1, newCustomerConstraintValue: 1, newCustomerBidRatio: 50 }, '新客快投 on with the smallest ROI'],
        [{ ...long, r2MaterialSetting: undefined }, 'no material setting (the command refuses that earlier; the guard sees only the shape)'],
    ]) assert.equal(assertWriteRequest(create(b), 'ad.r2.create').id, 'ad.r2.create', why);
    // each rule on its own
    for (const [b, re, why] of [
        [{ ...long, startTime: '2026/09/28' }, /startTime must be a date/, 'a start date in another form, 长期投放 (no end to trip over)'],
        [{ ...long, startTime: 20260928 }, /startTime must be a date/, 'a start date that is a number'],
        [{ ...long, limitDayBudget: 2, campaignDayBudget: undefined }, /limitDayBudget must be 0/, 'an unknown budget mode with no amount'],
        [{ ...long, limitDayBudget: 1, campaignDayBudget: undefined }, /campaignDayBudget is a positive/, '指定预算 without an amount'],
        [{ ...long, constraintValue: 0 }, /constraintValue/, 'ROI 0'],
        [{ ...long, qcpxFlag: '1' }, /qcpxFlag/, 'a text qcpxFlag'],
        [{ ...long, newCustomerFlag: 3 }, /newCustomerFlag must be 1/, 'an unknown 新客快投 value'],
        [{ ...long, newCustomerFlag: '1' }, /newCustomerFlag must be 1/, 'a text 新客快投 value'],
        [{ ...long, newCustomerFlag: 1, newCustomerConstraintValue: 0 }, /newCustomerConstraintValue/, '新客快投 with ROI 0'],
        [{ ...long, newCustomerFlag: 1, newCustomerConstraintValue: 'x' }, /newCustomerConstraintValue/, '新客快投 with a text ROI'],
        [{ ...long, ecomBizSpuIds: [], liveUserId: 5 }, /needs an SPU/, 'no SPU and a live user that is not text'],
        [{ ...long, ecomBizSpuIds: [], liveUserId: '' }, /needs an SPU/, 'no SPU and an empty live user'],
        [{ ...base, expireTime: '2026-09-27' }, /expireTime/, 'an end the day before the start'],
    ]) assert.throws(() => assertWriteRequest(create(b), 'ad.r2.create'), (e) => guard(e) && re.test(e.message), why);
});

test('the method, the query and the body presence are checked on their own: the right path with a valid body under the wrong method is refused; a stray or a missing query key and a body on a no-body write are refused', () => {
    const ok = { actionType: 2, campaignIds: [1] };
    assert.throws(() => assertWriteRequest(build('ad:/campaign/update/status', 'PUT', ok), 'ad.campaign.status'), (e) => guard(e) && /PUT/.test(e.message), 'a valid body, the wrong method');
    assert.throws(() => assertWriteRequest({ ...build('ad:/campaign/update/status', 'POST', ok), url: 'https://ark.xiaohongshu.com/api/edith/ad/campaign/update/status?x=1' }, 'ad.campaign.status'),
        (e) => guard(e) && /carries the query x/.test(e.message), 'a query key the page does not send');
    const del = (search, body) => ({ method: 'DELETE', url: `https://ark.xiaohongshu.com/api/edith/crm/crowd${search}`, headers: [], ...(body === undefined ? {} : { body }) });
    assert.equal(assertWriteRequest(del('?id=crowd123456'), 'users.crowd.delete').id, 'users.crowd.delete');
    assert.throws(() => assertWriteRequest(del(''), 'users.crowd.delete'), (e) => guard(e) && /carries the query \(none\)/.test(e.message), 'the id is missing');
    assert.throws(() => assertWriteRequest(del('?id=crowd123456', '{}'), 'users.crowd.delete'), (e) => guard(e) && /no body/.test(e.message), 'a body on a write that has none');
});

test('a retired write is refused by the guard whatever the request, and says so', () => {
    const retired = WRITES.filter((w) => w.retired);
    assert.deepEqual(retired.map((w) => w.id), ['item.price.original_zero']);
    const req = { method: 'POST', url: 'https://ark.xiaohongshu.com/api/edith/product/batch_update_stock_and_price', body: JSON.stringify({ changeRequest: [{ skuId: 'S1', price: 1990, isMembershipPrice: false, priceType: 0, originalPrice: 0 }], isAsync: false }) };
    assert.throws(() => assertWriteRequest(req, 'item.price.original_zero'), (e) => guard(e) && /is retired/.test(e.message));
    for (const w of retired) assert.ok(typeof w.retired === 'string' && w.retired.length > 20, `${w.id} says why`);
});

test('every write that sends a body has a shape check of its own (a key list alone cannot tell a request the platform understands from one it does not)', () => {
    for (const w of WRITES) {
        if (w.noBody) continue;
        assert.equal(typeof w.check, 'function', `${w.id} needs a check`);
    }
});


test('every command that sends a registered write takes --http-acceptance, and every command whose help offers it takes it (a parser that rejects the flag makes the acceptance run impossible)', async () => {
    const dir = new URL('../src/commands/', import.meta.url);
    const lacking = [];
    for (const file of Object.keys(WRITE_COMMANDS)) {
        const mod = await import(new URL(file, dir));
        if (!mod.options?.['http-acceptance']) lacking.push(file);
    }
    assert.deepEqual(lacking, [], 'a write command lists WRITE_OPTIONS in its options');
    const { COMMANDS } = await import('../src/cli.mjs');
    const offered = Object.entries(COMMANDS).filter(([, m]) => typeof m.help === 'string' && m.help.includes('--http-acceptance') && !m.options?.['http-acceptance']).map(([name]) => name);
    assert.deepEqual(offered, [], 'a help that offers --http-acceptance goes with a parser that takes it');
});

test('writePlatform tells the transport it is a WRITE (asWrite: the unsigned send of an XYS app\'s write then carries the page\'s Authorization); a read does not', async () => {
    const seen = [];
    const transport = { request: async (req, opts) => { seen.push(opts); return { sent: true, status: 200, text: JSON.stringify({ code: 0, success: true, msg: 'ok', data: {} }), responseURL: 'https://ark.xiaohongshu.com/x', contentType: 'application/json' }; } };
    await writePlatform(transport, build('ad:/campaign/update/status', 'POST', { actionType: 2, campaignIds: [1] }), { write: 'ad.campaign.status', timeoutMs: 1000, app: 'ads-cf' });
    await readPlatform(transport, build('ad:/campaign/list', 'POST', {}), { timeoutMs: 1000, app: 'ads-cf' });
    assert.equal(seen[0].asWrite, true);
    assert.equal(seen[0].app, 'ads-cf');
    assert.equal(seen[1].asWrite, undefined);
});
