import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as planEditProducts from '../src/commands/qianchuan/plan-edit-products.mjs';
import { delta, desiredIds, targetsOf } from '../src/commands/qianchuan/plan-edit-products.mjs';
import { parseUpdateAnswer, runFormEdit } from '../src/commands/qianchuan/edit-form-write.mjs';
import { SHOP_PLAN_NOTICE } from '../src/commands/qianchuan/product-picker.mjs';
import { attributeOutcome } from '../src/write-plan.mjs';
import {
    AAVID, AWEME, BLOCKS, BROTHER, CHANNEL, DETAIL, FORM_READS, GFVERSION, NICK, ORDER, OTHER_PLAN, OTHER_SHOP, P, P1, P2, P3, P4, P5, P6, PICK, PLAN, SHOP, UPDATE, adDetailOf, awemeInfo, bj, creative,
    formPlan, fresh, item, makeGo, noSecrets, otherWritesOf, pageFactory, raw, runAt, updatesOf,
} from './qianchuan-edit-form-helpers.mjs';

// The write `qianchuan plan-edit-products`: the matrix of test/write-reference.test.mjs against a fake 千川 platform behind the real page transport, and the request
// FIDELITY check — the body that is sent equals, literally, the unchanged edit form with the product added / removed (edit-form-body.mjs), aavid and gfversion in the
// QUERY only, signed as the request layer signs a POST. Every id, name and number here is made up.

const NAME = 'plan-edit-products';
const go = makeGo(planEditProducts, NAME);
const START = String(bj('2026-10-10'));
const END = String(bj('2026-10-30', '23:59:59'));

/** The update body for a plan of these products (the fixture's settings), literally. `rows`: [id, channel, tags]. */
const bodyFor = (rows, { unlimited = false } = {}) => JSON.stringify({
    adId: PLAN, orderId: ORDER,
    orderInfo: {
        creativeSetting: { iesCoreUserId: AWEME },
        productChannelMap: Object.fromEntries(rows.filter(([, ch]) => ch !== undefined).map(([id, ch]) => [id, ch])),
        productTagsMap: Object.fromEntries(rows.filter(([, , tags]) => tags && tags.length).map(([id, , tags]) => [id, tags])),
        adUpdateInfo: {
            deepExternalAction: 576, overallROICostItems: [], budget: '30000000', ecpRoi2Goal: 2.5, scheduleType: 2, startTime: START, endTime: END,
            QCPXMode: 2, uniPromDeleteAllMaterials: true, enableAigcCreative: true, enableStarCreative: false,
        },
        createMultiProductsCreative: rows.map(([id]) => ({
            productId: id, isUserEdit: false, ...(unlimited ? { deleteProductMaterials: true } : {}),
            createCreativeInfo: { creativeType: 2, creativeSetting: { iesCoreUserId: AWEME, creativeSource: NICK, hideInAweme: true }, proceduralCreative: { blockVideoMaterial: [], blockImageMaterials: [] } },
        })),
    },
    boundUserID: AWEME, adName: '测试计划A',
});

/** The request layer's signature on a POST (create-signing.mjs): Content-Type, the three qc-* headers over exactly the body and path that were sent. */
function assertSigned(sent, { csrf = null } = {}) {
    assert.deepEqual(sent.headers.map(([k]) => k), ['Content-Type', 'qc-date', 'qc-key', 'qc-auth', ...(csrf ? ['X-CSRFToken'] : [])]);
    const h = Object.fromEntries(sent.headers);
    assert.equal(h['Content-Type'], 'application/json');
    const text = [h['qc-key'], [sent.body, sent.method, sent.path, h['qc-date']].join('M#N'), h['qc-key']].join('X&Y').toUpperCase();
    assert.equal(h['qc-auth'], crypto.createHash('md5').update(text).digest('hex'));
    if (csrf) assert.equal(h['X-CSRFToken'], csrf);
}

const twoProducts = () => fresh({ plans: { [PLAN]: formPlan({ products: [P1, P2], creatives: { [P1]: creative(P1), [P2]: creative(P2) }, goodsChannel: { [P2]: CHANNEL } }) } });

test('targetsOf, desiredIds and delta on their own: one of --add / --remove / --to, ids as text, the form\'s order (kept products first, added ones after, in the order given)', () => {
    assert.deepEqual(targetsOf({ id: PLAN, add: `${P2},${P3}` }), { id: PLAN, change: { add: [P2, P3] }, from: null });
    assert.deepEqual(targetsOf({ id: PLAN, remove: P1, from: `${P2},${P1}` }), { id: PLAN, change: { remove: [P1] }, from: `${P1},${P2}` }, '--from is compared as a set');
    assert.deepEqual(desiredIds({ add: [P3, P1] }, [P1, P2]), [P1, P2, P3]);
    assert.deepEqual(desiredIds({ remove: [P1, P6] }, [P1, P2]), [P2]);
    assert.deepEqual(desiredIds({ to: [P3, P2] }, [P1, P2]), [P2, P3]);
    assert.deepEqual(delta({ to: [P3, P2] }, [P1, P2]), { next: [P2, P3], added: [P3], removed: [P1] });
    for (const [opts, words] of [
        [{ add: P2 }, /--id is required/], [{ id: PLAN }, /exactly one of --add, --remove or --to \(got none\)/], [{ id: PLAN, add: P2, remove: P1 }, /got --add, --remove/],
        [{ id: PLAN, add: 'x' }, /not an id/], [{ id: PLAN, add: `${P2},${P2}` }, /names the same id twice/], [{ id: `${PLAN},${OTHER_PLAN}`, add: P2 }, /at most 1/],
        [{ id: PLAN, to: Array.from({ length: 31 }, (_, i) => `36000000000000001${String(i).padStart(2, '0')}`).join(',') }, /at most 30/],
    ]) assert.throws(() => targetsOf(opts), words, JSON.stringify(opts));
});

test('parseUpdateAnswer is the page\'s reading (module 56778 `O`): status_code 0 with a truthy data saves the form; no data, or another plan\'s adId, is an anomaly', () => {
    const outcome = (data, envelope = null) => attributeOutcome(parseUpdateAnswer(data, { expectedIds: [PLAN], idKind: 'adId', endpointName: 'x', contract: { successList: 'unknown', counters: 'unknown' }, knownNotices: [], envelope }), PLAN);
    assert.equal(outcome({}).outcome, 'ACCEPTED_UNVERIFIED', 'an empty object is truthy: the page calls it saved');
    assert.equal(outcome({ adId: PLAN }).outcome, 'ACCEPTED_UNVERIFIED');
    assert.equal(outcome({ adId: Number(PLAN.slice(0, 15)) }).outcome, 'INDETERMINATE', 'another id');
    for (const bad of [undefined, null, false, 0, '']) assert.equal(outcome(bad).outcome, 'INDETERMINATE', String(bad));
    // the base hands over {} for an answer without data: the envelope's own data is what the page tests
    assert.equal(outcome({}, { status_code: 0, message: 'success' }).outcome, 'INDETERMINATE');
    assert.equal(outcome({}, { status_code: 0, message: 'success', data: null }).outcome, 'INDETERMINATE');
    assert.equal(outcome({ adId: PLAN }, { status_code: 0, message: 'success', data: { adId: PLAN } }).outcome, 'ACCEPTED_UNVERIFIED');
});

test('a preview reads what the edit page reads and writes nothing: the plan, the account, the pre-check, the gates, the 抖音号, the excluded materials, the name, the product being added', async () => {
    const r = await go(['--id', PLAN, '--add', P2], fresh());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, [...FORM_READS, `POST ${P.productDetail}`, PICK], 'one picker lookup for the one product being added');
    assert.deepEqual(updatesOf(r), []);
    const res = r.json();
    assert.deepEqual([res.command, res.overall, res.platformWrites], [NAME, 'PREVIEW_ONLY', 0]);
    assert.deepEqual([item(r).currentValue, item(r).desiredValue, item(r).outcome], [P1, `${P1},${P2}`, 'PREVIEW']);
    assert.deepEqual(res.bodyDiff.changed, [`orderInfo.createMultiProductsCreative[productId=${P2}]`, `orderInfo.productTagsMap.${P2}`, `orderInfo.productChannelMap.${P2}`]);
    assert.deepEqual(res.roundTripDrift, []);
    assert.equal(res.request.path, P.update);
    assert.deepEqual(res.request.query, { aavid: '<digits>', gfversion: GFVERSION });
    assert.equal(res.request.body.orderInfo.createMultiProductsCreative[1].createCreativeInfo.creativeSetting.creativeSource, '<not printed: the 抖音号\'s nickname>');
    assert.equal(res.evidence.grade, 'B');
    assert.match(res.evidence.fields['adDetail answer structure'], /^A/);
    assert.match(res.notes.join('\n'), /page not seen: the plan table's 编辑 link .* \/creation\/uni-prom-product/);
    assert.equal(res.readBack, undefined);
    assert.deepEqual(res.state.products.map((p) => p.id), [P1]);
    assert.doesNotMatch(r.out + r.err, new RegExp(NICK), 'the 抖音号\'s nickname is not printed');
    assert.doesNotMatch(r.err, /no identity check was requested/);
    noSecrets(r);
});

test('THE REQUEST FIDELITY: add a product for real — ONE POST ad/update whose body is, literally, the unchanged form plus the product; the query, the signature, then a read-back of every field', async () => {
    const state = fresh();
    const r = await go(['--id', PLAN, '--add', P2, '--execute'], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, [...FORM_READS, `POST ${P.productDetail}`, PICK, PICK, DETAIL, BLOCKS, UPDATE, DETAIL], 'the picker is asked after the product read and again BEFORE the pre-send re-reads of the plan and of its excluded materials (those two stay the last reads before the write)');
    const [w] = updatesOf(r);
    assert.equal(updatesOf(r).length, 1);
    assert.equal(w.method, 'POST');
    assert.deepEqual(w.query, { aavid: AAVID, gfversion: GFVERSION });
    assert.equal(w.body, bodyFor([[P1, undefined, [101, 102]], [P2, CHANNEL, [103]]]));
    assert.equal(JSON.parse(w.body).aavid, undefined, 'the account is in the query only');
    assertSigned(w);
    const res = r.json();
    assert.equal(res.overall, 'VERIFIED');
    assert.equal(res.sentAsDescribed, true, 'what left is what the preview showed (the nickname placeholder aside)');
    assert.equal(res.anomalies, undefined);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r).observedValue, `${P1},${P2}`);
    assert.match(item(r).detail, /Checked unchanged: everyOtherAdDetailField/);
    assert.deepEqual(res.readBack.intended, [`goodsInfos[id=${P2}]`, `adDetailInfo.createMultiProductsCreative[productId=${P2}]`]);
    assert.deepEqual(res.readBack.unexpected, []);
    assert.deepEqual(res.readBack.selfChanging, [{ path: 'adDetailInfo.modifyTime', why: 'the platform stamps the time of every change' }]);
    assert.deepEqual(res.restore, [{ targetId: PLAN, to: P1, from: `${P1},${P2}` }]);
    assert.deepEqual(state.plans[PLAN].products, [P1, P2]);
    assert.deepEqual(state.plans[OTHER_PLAN].products, [P2], 'the plan that was not a target is untouched');
    // the page's own reads, literally: the adDetail query, the pre-check body, the 抖音号 and excluded-materials queries, the product read
    assert.equal(state.adDetailQueries[0], `?deliveryScene=2&adId=${PLAN}&checkUniPromAuthDowngrade=1&needCanDeliveryVerticalImage=1&aavid=${AAVID}&gfversion=${GFVERSION}`);
    assert.deepEqual(state.preChecks, [{ adId: PLAN, optType: 3 }]);
    const aweme = r.factory.sent.find((s) => s.path === P.aweme);
    assert.deepEqual(Object.entries(aweme.query), [['awemeUid', AWEME], ['marGoal', '1'], ['entry', '1'], ['action', '1'], ['aavid', AAVID], ['gfversion', GFVERSION]]);
    const blocks = r.factory.sent.find((s) => s.path === P.blocks);
    assert.deepEqual(Object.entries(blocks.query), [['adid', PLAN], ['isFilterGray', 'true'], ['aavid', AAVID], ['gfversion', GFVERSION]]);
    assert.deepEqual(state.productQueries[0].productIds, [P2]);
    assert.equal(state.productQueries[0].userId, AWEME);
    assert.equal(state.productQueries[0].bizScene, 'create_update');
    assertSigned(r.factory.sent.find((s) => s.path === P.preCheck));
    noSecrets(r);
});

test('remove a product, set the whole list, and the restore entry as an agreement: each sends the body the form builds for that list, and the restore puts the list back', async () => {
    const removed = await go(['--id', PLAN, '--remove', P1, '--execute'], twoProducts());
    assert.equal(removed.code, 0, removed.err);
    assert.equal(updatesOf(removed)[0].body, bodyFor([[P2, CHANNEL, [103]]]));
    assert.equal(item(removed).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(removed.json().readBack.intended, [`goodsInfos[id=${P1}]`, `adDetailInfo.createMultiProductsCreative[productId=${P1}]`]);
    const state = twoProducts();
    const set = await go(['--id', PLAN, '--to', `${P3},${P2}`, '--from', `${P2},${P1}`, '--execute'], state);
    assert.equal(set.code, 0, set.err);
    assert.equal(updatesOf(set)[0].body, bodyFor([[P2, CHANNEL, [103]], [P3, undefined, [104]]]), 'kept first, added after; P3 has no channel');
    assert.deepEqual(set.seen.slice(-6), [DETAIL, PICK, DETAIL, BLOCKS, UPDATE, DETAIL], 'the compare-and-set re-read, the picker once more for the added product, the pre-send re-read of the plan and of its excluded materials (the last reads), the write, the read-back');
    const [entry] = set.json().restore;
    assert.deepEqual(entry, { targetId: PLAN, to: `${P1},${P2}`, from: `${P2},${P3}` });
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-agreement-'));
    const file = path.join(dir, 'restore.json');
    fs.writeFileSync(file, JSON.stringify({ targets: [{ id: entry.targetId, to: entry.to, from: entry.from }] }));
    const back = await go(['--agreement', file, '--execute'], state);
    assert.equal(back.code, 0, back.err);
    assert.equal(item(back).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(state.plans[PLAN].products, [P2, P1], 'P1 comes back after the kept product (the form appends what it adds)');
    // a product that is already in the plan, or not in it, needs no write — only the plan is read
    const already = await go(['--id', PLAN, '--add', P1, '--execute'], fresh());
    assert.equal(item(already).outcome, 'NO_CHANGE_NEEDED');
    assert.deepEqual(already.seen, [DETAIL]);
    const absent = await go(['--id', PLAN, '--remove', P6, '--execute'], fresh());
    assert.equal(item(absent).outcome, 'NO_CHANGE_NEEDED');
    const partly = await go(['--id', PLAN, '--add', `${P1},${P2}`], fresh());
    assert.match(partly.json().notes.join('\n'), new RegExp(`already in the plan, nothing to add for ${P1}`));
});

test('the page\'s limits: 1 to 30 products, a product get-product-detail does not know, and one the platform marks undeliverable are refused — FAILED, nothing sent', async () => {
    const empty = await go(['--id', PLAN, '--remove', P1, '--execute'], fresh());
    assert.equal(item(empty).outcome, 'FAILED');
    assert.equal(item(empty).notSent, true);
    assert.match(item(empty).detail, /no product left.*请添加商品/);
    assert.deepEqual(updatesOf(empty), []);
    const many = Array.from({ length: 30 }, (_, i) => `37000000000000000${String(i).padStart(2, '0')}`);
    const full = fresh({ plans: { [PLAN]: formPlan({ products: many, creatives: Object.fromEntries(many.map((id) => [id, creative(id)])) }) } });
    for (const id of many) full.catalog[id] = { name: '测试商品', tags: undefined, channel: undefined, desc: undefined };
    const over = await go(['--id', PLAN, '--add', P2, '--execute'], full);
    assert.equal(item(over).outcome, 'FAILED');
    assert.match(item(over).detail, /would have 31 products.*at most 30/);
    const nine = many.slice(0, 29);
    const almost = fresh({ plans: { [PLAN]: formPlan({ products: nine, creatives: Object.fromEntries(nine.map((id) => [id, creative(id)])) }) } });
    for (const id of nine) almost.catalog[id] = { name: '测试商品', tags: undefined, channel: undefined, desc: undefined };
    const thirty = await go(['--id', PLAN, '--add', P2, '--execute'], almost);
    assert.equal(item(thirty).outcome, 'VERIFIED_SUCCESS', '30 products are allowed');
    const unknown = await go(['--id', PLAN, '--add', P6, '--execute'], fresh());
    assert.match(item(unknown).detail, /商品详情里没有这些商品：<digits> \(get-product-detail/, 'the product id is masked in the detail, as every 6+ digit run of a platform text is');
    assert.deepEqual(updatesOf(unknown), []);
    const undeliverable = await go(['--id', PLAN, '--add', `${P4},${P5}`, '--execute'], fresh());
    assert.match(item(undeliverable).detail, /当前存在1个商品暂不支持投放：<digits>（3）.*the page only warns in edit mode/);
    assert.deepEqual(updatesOf(undeliverable), []);
    // P5: no channel and no tags — nothing for it in either map, only its creative
    const plain = await go(['--id', PLAN, '--add', P5, '--execute'], fresh());
    assert.equal(updatesOf(plain)[0].body, bodyFor([[P1, undefined, [101, 102]], [P5, undefined, undefined]]));
    assert.equal(item(plain).outcome, 'VERIFIED_SUCCESS');
});

test('a brother plan (an account with hitProductNobidAllowList): asked the page\'s way, its effect said in platformEffects and on stderr before the send, never written or read back', async () => {
    const state = fresh({ brother: BROTHER, whitelist: { ...fresh().whitelist, hitProductNobidAllowList: true } });
    const r = await go(['--id', PLAN, '--add', P2, '--execute'], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(state.brotherBodies, [{ AdIDs: [PLAN] }]);
    assert.match(r.json().platformEffects.join('\n'), new RegExp(`brother plan \\(${BROTHER}\\).*本次编辑涉及商品信息更改，下列计划将会同步更改.*NOT read back`, 's'));
    const stderr = r.err;
    assert.ok(stderr.indexOf('brother plan') < stderr.indexOf('page not seen'), 'said before the result');
    assert.equal(r.factory.sent.filter((s) => s.url.includes(BROTHER)).length, 0, 'nothing is sent for the brother plan');
    const plain = await go(['--id', PLAN, '--add', P2], fresh({ brother: BROTHER }));
    assert.deepEqual(plain.state.brotherBodies, [], 'without the whitelist flag the page asks no brother');
    assert.doesNotMatch(plain.json().platformEffects.join('\n'), /brother/);
});

test('adding a product the shop\'s 全店托管 plan holds takes it over from that plan: the picker marks it, the page lets the operator pick it — so it is NOT blocked; the page\'s sentence is among the effects of an add (and on stderr before the send), not of a removal; the help says so', async () => {
    const NOTICE = '该商品已创建「全店托管」计划。当前计划成功创建后，全店托管计划将停止投放该商品';
    // the command takes the text from the picker module (product-picker.mjs), not from a copy of its own: this literal, typed independently, is the same text
    assert.equal(NOTICE, SHOP_PLAN_NOTICE, 'the notice the command quotes is the picker\'s own text');
    const held = () => fresh({ picker: { [P2]: { info: { isInUniPromShop: true } } } });
    const add = await go(['--id', PLAN, '--add', P2], held());
    assert.equal(add.code, 0, add.err);
    assert.equal(item(add).outcome, 'PREVIEW');
    assert.notEqual(add.json().request, undefined, 'not blocked: there is a request to show');
    const words = new RegExp(`The picker marks ${P2} as held by the shop's 全店托管 plan \\(isInUniPromShop\\): the page writes 「${NOTICE}」 under such a selectable product, so this plan takes it over.*stops delivering it.*全店托管 plan is NOT read back`, 's');
    assert.match(add.json().platformEffects.join('\n'), words);
    const real = await go(['--id', PLAN, '--add', P2, '--execute'], held());
    assert.equal(real.code, 0, real.err);
    assert.match(real.err, new RegExp(`note: The picker marks ${P2} as held by the shop's 全店托管 plan`), 'said on stderr before the send');
    assert.ok(real.err.indexOf(NOTICE) < real.err.indexOf('page not seen'), 'said before the result');
    assert.equal(item(real).outcome, 'VERIFIED_SUCCESS', 'the page lets the operator pick it: the edit is made');
    assert.deepEqual(real.json().reads.picker.products.map((p) => [p.id, p.available, p.inShopPlan, p.reason.kind]), [[P2, true, true, 'shop-plan']]);
    // a product the picker does not mark as held: the sentence says that none is
    const free = await go(['--id', PLAN, '--add', P2], fresh());
    assert.match(free.json().platformEffects.join('\n'), /The picker marks none of the products as held by the shop's 全店托管 plan/);
    assert.doesNotMatch(free.json().platformEffects.join('\n'), /so this plan takes it over/);
    // a removal takes nothing over; a request that adds nothing (the product is already in the plan) neither
    const remove = await go(['--id', PLAN, '--remove', P2], twoProducts());
    assert.doesNotMatch(remove.json().platformEffects.join('\n'), /全店托管/);
    const already = await go(['--id', PLAN, '--to', `${P1},${P2}`, '--execute'], twoProducts());
    assert.equal(item(already).outcome, 'NO_CHANGE_NEEDED');
    assert.deepEqual(already.json().platformEffects, []);
    // --to that adds is an add
    const to = await go(['--id', PLAN, '--to', `${P1},${P2}`], held());
    assert.match(to.json().platformEffects.join('\n'), /so this plan takes it over/);
    const h = await runAt(['--help'], planEditProducts, NAME, pageFactory(() => ({})));
    const flat = h.out.replace(/\s+/g, ' ');
    assert.match(flat, new RegExp(`${NOTICE}.*takes it over from that plan — the 全店托管 plan stops delivering it.*plan-product-candidates.*inShopPlan`));
    assert.doesNotMatch(flat, /does not read (those flags|that mark)/, 'the help no longer says the mark is not read');
});

test('another login: exit 79 and NOTHING else is sent; with the identity check matching the run goes on; without --expect-* a real write says so once', async () => {
    const state = fresh({ shop: OTHER_SHOP });
    const r = await go(['--id', PLAN, '--add', P2, '--execute', '--expect-shop-id', SHOP], state);
    assert.equal(r.code, 79);
    assert.deepEqual(r.seen, [`GET ${P.userInfo}`]);
    assert.deepEqual(state.plans[PLAN].products, [P1]);
    const matched = await go(['--id', PLAN, '--add', P2, '--execute', '--expect-shop-id', SHOP, '--expect-aavid', AAVID], fresh());
    assert.equal(matched.code, 0, matched.err);
    assert.equal(matched.json().transport.identity.verdict, 'MATCH');
    const plain = await go(['--id', PLAN, '--add', P2, '--execute'], fresh());
    assert.match(plain.err, /no identity check was requested for this write/);
});

test('the approved current list and a plan that moves before the send: STATE_CONFLICT with nothing sent — in particular a whole-form write built from an older read is never sent', async () => {
    const drift = await go(['--id', PLAN, '--add', P2, '--from', P3, '--execute'], fresh());
    assert.equal(item(drift).outcome, 'STATE_CONFLICT');
    assert.deepEqual(updatesOf(drift), []);
    const preview = await go(['--id', PLAN, '--add', P2, '--from', P3], fresh());
    assert.equal(item(preview).outcome, 'STATE_CONFLICT');
    // another writer changes the budget between the form's read and the send: the pre-send re-read sees it
    const state = fresh();
    state.onDetail = (id, n) => { if (n === 2) state.plans[PLAN].budget = '45600000'; };
    const moved = await go(['--id', PLAN, '--add', P2, '--execute'], state);
    assert.equal(item(moved).outcome, 'STATE_CONFLICT');
    assert.match(item(moved).detail, /the plan changed after it was read .* would undo that change; nothing was sent/);
    assert.deepEqual(updatesOf(moved), []);
    assert.equal(state.plans[PLAN].budget, '45600000', 'the other writer\'s change stands');
    // only the plan's modifyTime moved (a write nobody can see in the settings): stopped too
    const stamped = fresh();
    stamped.onDetail = (id, n) => { if (n === 2) stamped.plans[PLAN].modifyTime = '1789500500'; };
    const st = await go(['--id', PLAN, '--add', P2, '--execute'], stamped);
    assert.equal(item(st).outcome, 'STATE_CONFLICT');
    assert.deepEqual(updatesOf(st), []);
    // a move of a field that changes by itself (the delivery state) does not stop it; the plan being locked meanwhile does
    const self = fresh();
    self.onDetail = (id, n) => { if (n === 2) Object.assign(self.plans[PLAN], { adDeliveryType: 2, adDeliveryName: '审核中' }); };
    assert.equal(item(await go(['--id', PLAN, '--add', P2, '--execute'], self)).outcome, 'VERIFIED_SUCCESS');
    const locked = fresh();
    locked.onDetail = (id, n) => { if (n === 2) Object.assign(locked.plans[PLAN], { editable: false, editMsg: '计划审核中' }); };
    const l = await go(['--id', PLAN, '--add', P2, '--execute'], locked);
    assert.equal(item(l).outcome, 'STATE_CONFLICT');
    assert.match(item(l).detail, /now says this plan cannot be edited/);
});

test('plans the form is not rebuilt for are BLOCKED before anything but the plan is read: 放量, 乘方, 推直播间, another schedule type, cost items, self-selected materials, two 抖音号 — in a run and in a preview', async () => {
    const withVideo = creative(P1);
    withVideo.createCreativeInfo.proceduralCreative = { videoMaterial: [{ videoId: 'v1' }] };
    for (const [label, over, words] of [
        ['放量', { smartBidType: 7 }, /not 控成本 \(smartBidType 7\)/],
        ['乘方', { adlabScene: 1 }, /乘方 plan/],
        ['推直播间', { marGoal: 2 }, /not a 推商品 plan/],
        ['weekly', { scheduleType: 4 }, /schedule type is 4/],
        ['cost items', { costItems: [1, 3] }, /综合营销 cost items/],
        ['self-selected video', { creatives: { [P1]: withVideo } }, /self-selected materials/],
        ['two 抖音号', { boundUsers: [AWEME, '9200000000000012'] }, /names 2 抖音号/],
        ['deleted', { adDeliveryType: 4, adDeliveryName: '已删除' }, /reads as deleted/],
        ['no ROI goal', { ecpRoi2Goal: undefined }, /ecpRoi2Goal is missing for a 控成本 plan/],
        ['locked', { editable: false, editMsg: '计划审核中' }, /cannot be edited \(operation\.editOperation\.editable false: 计划审核中\).*disables 保存/],
    ]) {
        const r = await go(['--id', PLAN, '--add', P2, '--execute'], fresh({ plans: { [PLAN]: formPlan(over) } }));
        assert.equal(item(r).outcome, 'FAILED', label);
        assert.equal(item(r).notSent, true, label);
        assert.match(item(r).detail, words, label);
        assert.deepEqual(r.seen, [DETAIL], `${label}: nothing but the plan is read`);
        assert.equal(r.code, 1, label);
        const p = await go(['--id', PLAN, '--add', P2], fresh({ plans: { [PLAN]: formPlan(over) } }));
        assert.equal(item(p).blocked, true, label);
        assert.equal(p.json().request, undefined, label);
    }
});

test('what the other reads say blocks the write too: a pre-check that does not pass, a forbidden shop, an ineligible 抖音号, excluded materials, a name with dangerous words, a form that would change by itself', async () => {
    const run = async (over) => go(['--id', PLAN, '--add', P2, '--execute'], fresh(over));
    const fail = await run({ preCheck: { availableType: 2, optUnavailableReason: `抖音号授权已变更 ${AAVID}` } });
    assert.match(item(fail).detail, /pre-check of an update does not pass \(availableType 2: 抖音号授权已变更 <digits>\)/);
    assert.deepEqual(updatesOf(fail), []);
    noSecrets(fail);
    const partial = await run({ preCheck: { availableType: 3 } });
    assert.match(item(partial).detail, /availableType 3/);
    const shop = await run({ shopLimit: { shopLimitStatus: 2, reason: '' } });
    assert.match(item(shop).detail, /店铺体验分低于60分，无法发布\/编辑计划/);
    const aweme = await run({ aweme: awemeInfo({ hasShopPermission: false }) });
    assert.match(item(aweme).detail, /抖音号校验失败：该抖音号暂无商品短视频带货权限/);
    const blocks = await run({ blocks: { blockVideoMaterial: [{ videoId: 'v' }], blockImageMaterials: [], grayBlockVideoMaterial: [], grayBlockImageMaterial: [] } });
    assert.match(item(blocks).detail, /excluded materials \(blockVideoMaterial: 1 video/);
    const words = await run({ dangerWords: ['最好'] });
    assert.match(item(words).detail, /请修改“最好”，否则无法进行下一步/);
    const star = await run({ plans: { [PLAN]: formPlan({ star: true }) } });
    assert.match(item(star).detail, /the edit form would itself change what the plan holds — autoManageCmd\.enableStarCreative/);
    const renamed = creative(P1);
    renamed.createCreativeInfo.creativeSetting.creativeSource = '旧昵称';
    const nick = await run({ plans: { [PLAN]: formPlan({ creatives: { [P1]: renamed } }) } });
    assert.match(item(nick).detail, /creativeSource \(the 抖音号's current nickname\)/);
    for (const r of [fail, partial, shop, aweme, blocks, words, star, nick]) {
        assert.equal(item(r).outcome, 'FAILED');
        assert.deepEqual(updatesOf(r), []);
    }
    // the by-id read answers another 抖音号, or a row whose two ids differ: SCHEMA_MISMATCH, nothing sent
    for (const aweme of [awemeInfo({ userId: '9200000000000099' }), { ...awemeInfo(), awemeUserInfo: { ...awemeInfo().awemeUserInfo, id: '9200000000000098' } }]) {
        const other = await run({ aweme });
        assert.notEqual(other.code, 0);
        assert.match(other.err, /SCHEMA_MISMATCH.*bindAwemeUserInfo/);
        assert.deepEqual(updatesOf(other), []);
    }
    // a risk rejection stops the run (exit 76) before anything is written; a pre-check answer of another shape stops it too
    const risk = await run({ risk: { decision: { reject: true, rejectShowMsg: '账户存在风险' } } });
    assert.equal(risk.code, 76);
    assert.deepEqual(updatesOf(risk), []);
    const garbled = await run({ preCheck: { availableType: 'pass' } });
    assert.notEqual(garbled.code, 0);
    assert.match(garbled.err, /SCHEMA_MISMATCH.*availableType/);
    assert.deepEqual(updatesOf(garbled), []);
});

test('the answer: a refusal, no data, another plan, a lost answer, an empty 200, a wall and a login — the outcome the evidence earns, ONE write, never re-sent', async () => {
    const refuse = await go(['--id', PLAN, '--add', P2, '--execute'], fresh({ write: 'refuse' }));
    assert.equal(item(refuse).outcome, 'FAILED');
    assert.match(item(refuse).detail, /status_code 40001 — 计划状态不允许编辑 <digits>/);
    assert.match(item(refuse).detail, /A later read confirms the value did not change/);
    noSecrets(refuse);
    for (const mode of ['nodata', 'stranger', 'empty', 'lost']) {
        const r = await go(['--id', PLAN, '--add', P2, '--execute'], fresh({ write: mode }));
        assert.equal(item(r).outcome, 'OBSERVED_DESIRED_STATE', mode);
        assert.equal(updatesOf(r).length, 1, `${mode}: never re-sent`);
        assert.equal(r.code, 1, mode);
    }
    const stranger = await go(['--id', PLAN, '--add', P2, '--execute'], fresh({ write: 'stranger' }));
    assert.match(stranger.json().anomalies.join('; '), /names another plan's adId/);
    const nodata = await go(['--id', PLAN, '--add', P2, '--execute'], fresh({ write: 'nodata' }));
    assert.match(nodata.json().anomalies.join('; '), /carries no data .*更新失败/);
    const lost = await go(['--id', PLAN, '--add', P2, '--execute'], fresh({ write: 'lost' }));
    assert.match(lost.err, /OUTCOME_UNKNOWN/);
    const wall = await go(['--id', PLAN, '--add', P2, '--execute'], fresh({ write: 'wall' }));
    assert.equal(wall.code, 76);
    assert.equal(item(wall).outcome, 'INDETERMINATE');
    assert.equal(wall.json().stop.requestSent, true);
    const login = await go(['--id', PLAN, '--add', P2, '--execute'], fresh({ write: 'login' }));
    assert.equal(login.code, 77);
    const ignored = await go(['--id', PLAN, '--add', P2, '--execute'], fresh({ write: 'ignored' }));
    assert.equal(item(ignored).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(ignored).detail, /a later read still shows the previous value/);
    // a wall in the plan's own read stops the run with nothing sent
    const readWall = fresh();
    readWall.detailBroken = () => raw({ sent: true, status: 429, text: '{}', headerNames: [] });
    const stopped = await go(['--id', PLAN, '--add', P2, '--execute'], readWall);
    assert.equal(stopped.code, 76);
    assert.deepEqual(updatesOf(stopped), []);
});

test('THE READ-BACK compares every field: a setting nobody asked for that moved is CHANGED_WITH_SIDE_EFFECT with its path (never its value); fields that change by themselves are set aside with their reason', async () => {
    const side = await go(['--id', PLAN, '--add', P2, '--execute'], fresh({ write: 'sideeffect' }));
    assert.equal(item(side).outcome, 'CHANGED_WITH_SIDE_EFFECT');
    assert.deepEqual(side.json().readBack.unexpected, ['adDetailInfo.budget']);
    assert.equal(side.json().readBack.unexpectedCount, 1);
    assert.doesNotMatch(JSON.stringify(side.json().readBack), /45600000/, 'paths only');
    const normalized = await go(['--id', PLAN, '--add', P2, '--execute'], fresh({ write: 'normalize' }));
    assert.equal(item(normalized).outcome, 'CHANGED_WITH_SIDE_EFFECT');
    assert.deepEqual(normalized.json().readBack.unexpected, [`adDetailInfo.createMultiProductsCreative[productId=${P1}].createCreativeInfo.creativeSetting.hideInAweme`]);
    const nocreative = await go(['--id', PLAN, '--add', P2, '--execute'], fresh({ write: 'nocreative' }));
    assert.equal(item(nocreative).outcome, 'ACCEPTED_UNVERIFIED', 'the products read right, the creatives do not: not verified');
    assert.match(item(nocreative).detail, new RegExp(`createMultiProductsCreative: requested ${P1},${P2}, read ${P1}\\.`));
    const yuntu = await go(['--id', PLAN, '--add', P2, '--execute'], fresh({ write: 'yuntu' }));
    assert.equal(item(yuntu).outcome, 'CHANGED_WITH_SIDE_EFFECT', 'the map\'s entry for the product that was already there is not part of the change');
    assert.deepEqual(yuntu.json().readBack.unexpected, [`adDetailInfo.productIdAndYuntuBrandId.${P1}`]);
    assert.ok(yuntu.json().readBack.intended.includes('adDetailInfo.productIdAndYuntuBrandId'), 'the empty map\'s own leaf going is part of the change');
    assert.ok(yuntu.json().readBack.intended.includes(`adDetailInfo.productIdAndYuntuBrandId.${P2}`));
    const self = await go(['--id', PLAN, '--add', P2, '--execute'], fresh({ write: 'selfchange' }));
    assert.equal(self.code, 0, self.err);
    assert.equal(item(self).outcome, 'VERIFIED_SUCCESS');
    const rb = self.json().readBack;
    assert.deepEqual(rb.unexpected, []);
    assert.deepEqual(rb.selfChanging.map((s) => s.path), ['adDetailInfo.adDeliveryName', 'adDetailInfo.adDeliveryType', 'adDetailInfo.modifyTime',
        'adDetailInfo.operation.editOperation.editable', 'adDetailInfo.operation.editOperation.msg', `goodsInfos[id=${P1}].name`]);
    assert.match(rb.selfChanging.find((s) => s.path.startsWith('goodsInfos')).why, /facts of the product/);
    // a read-back the shape of which changed is not a success, and the write is not sent again
    const broken = fresh();
    broken.detailBroken = (id, n) => (n === 3 ? { status_code: 0, message: 'success', data: { adDetailInfo: { id } } } : undefined);
    const b = await go(['--id', PLAN, '--add', P2, '--execute'], broken);
    assert.notEqual(item(b).outcome, 'VERIFIED_SUCCESS');
    assert.equal(updatesOf(b).length, 1);
});

test('the internal check of the body: a spec whose change reaches a path it did not declare is refused before anything is sent (the run never trusts its own spec)', async () => {
    const products = planEditProducts;
    const broken = {
        options: products.options, help: 'x',
        run: (opts, ctx) => runFormEdit(opts, ctx, {
            command: 'broken', targetOf: () => ({ id: PLAN, change: { to: 'off' }, from: null }), currentOf: () => 'on', unsound: () => [], desiredOf: () => 'off', blockReasons: () => [],
            apply: (model) => ({ ...model, qcpxMode: 1, budget: 400 }),
            intended: () => ({ body: ['orderInfo.adUpdateInfo.QCPXMode'], required: ['orderInfo.adUpdateInfo.QCPXMode'], detail: ['adDetailInfo.qcpxMode'] }),
        }),
    };
    const r = await makeGo(broken, 'broken')(['--id', PLAN, '--execute'], fresh());
    assert.equal(item(r).outcome, 'FAILED');
    assert.match(item(r).detail, /internal check failed, nothing is sent: the body also differs from the unchanged form at orderInfo\.adUpdateInfo\.budget/);
    assert.deepEqual(updatesOf(r), []);
});

test('X-CSRFToken: the csrftoken cookie the page\'s request layer copies is sent on the update (and on the POST reads) when the tab has it, never printed', async () => {
    const token = 'ceshi-csrf-token-1';
    const r = await go(['--id', PLAN, '--add', P2, '--execute'], fresh(), { csrf: token });
    assert.equal(r.code, 0, r.err);
    assertSigned(updatesOf(r)[0], { csrf: token });
    assertSigned(r.factory.sent.find((s) => s.path === P.preCheck), { csrf: token });
    assert.doesNotMatch(r.out + r.err, new RegExp(token));
});

test('usage errors come before anything is opened or sent; the agreement takes exactly one target with the lists as text', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-agreement-'));
    const two = path.join(dir, 'two.json');
    fs.writeFileSync(two, JSON.stringify({ targets: [{ id: PLAN, to: P2 }, { id: OTHER_PLAN, to: P2 }] }));
    const numeric = path.join(dir, 'numeric.json');
    fs.writeFileSync(numeric, JSON.stringify({ targets: [{ id: PLAN, to: 7 }] }));
    for (const argv of [
        [], ['--add', P2], ['--id', PLAN], ['--id', PLAN, '--add', P2, '--remove', P1], ['--id', PLAN, '--add', 'x'], ['--id', 'abc', '--add', P2], ['--id', PLAN, '--add', ''],
        ['--id', PLAN, '--add', P2, '--from', 'x'], ['--agreement', two], ['--agreement', numeric], ['--agreement', two, '--id', PLAN], ['--agreement', '/nonexistent.json'],
        ['--id', PLAN, '--add', P2, '--aavid', 'abc'], ['--id', PLAN, '--add', P2, '--transport', 'http'], ['--id', PLAN, '--add', P2, '--execute', '--out', '/nonexistent-dir-x/y/r.json'],
    ]) {
        const r = await go(argv, fresh(), { expectMade: 0 });
        assert.equal(r.code, 2, argv.join(' '));
        assert.deepEqual(r.factory.sent, [], `${argv.join(' ')}: nothing was sent`);
    }
    const one = path.join(dir, 'one.json');
    fs.writeFileSync(one, JSON.stringify({ targets: [{ id: PLAN, to: `${P1},${P2}`, from: P1 }] }));
    const agreed = await go(['--agreement', one, '--execute'], fresh());
    assert.equal(agreed.code, 0, agreed.err);
    assert.equal(updatesOf(agreed)[0].body, bodyFor([[P1, undefined, [101, 102]], [P2, CHANNEL, [103]]]));
});

test('DY_TRANSPORT never turns it into an HTTP write; the command reaches no write path but ad/update', async () => {
    const r = await go(['--id', PLAN, '--add', P2, '--execute'], fresh(), { env: { DY_TRANSPORT: 'http' } });
    assert.equal(r.code, 0, r.err);
    assert.equal(r.factory.transports[0].kind, 'page');
    assert.deepEqual(otherWritesOf(r), []);
    assert.deepEqual(r.factory.sent.filter((s) => s.method === 'POST').map((s) => s.path), [P.preCheck, P.productDetail, P.update]);
});

test('help: what it changes, the page function and its limits, the whole-form paragraph, the grade, the restore — and the write transport paragraph', async () => {
    const r = await runAt(['--help'], planEditProducts, NAME, pageFactory(() => ({})));
    assert.equal(r.code, 0);
    const flat = r.out.replace(/\s+/g, ' ');
    assert.match(r.out.split('\n')[0], /^dy qianchuan plan-edit-products — add or remove products of ONE 推商品 控成本 plan through its edit form \(WRITE: a preview unless --execute\)$/);
    assert.match(flat, /1 to 30 products/);
    assert.match(flat, /本次编辑涉及商品信息更改，下列计划将会同步更改/);
    assert.match(flat, /ONE POST \/ad\/api\/creation\/v1\/ad\/update with the whole form, never retried/);
    assert.match(flat, /The read-back compares EVERY field of adDetail with the first read/);
    assert.match(flat, /Request grade B/);
    assert.match(flat, /Page not seen: the plan table's 编辑 link opens \/creation\/uni-prom-product/);
    assert.match(flat, /Restore: the same command with --to/);
    assert.match(flat, /--transport <t> page \(the only one a write has\)/);
    assert.doesNotMatch(r.out, /--session-file|--session-from/);
});

test('a product whose channel the product-detail read gives as an object is added with that object in productChannelMap (the page sends channelInfo.channel as it is); an integer too; another shape is a changed answer', async () => {
    const r = await go(['--id', PLAN, '--add', P2, '--execute'], fresh());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(JSON.parse(updatesOf(r)[0].body).orderInfo.productChannelMap, { [P2]: CHANNEL });
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    const integer = fresh();
    integer.catalog[P2].channel = 5;
    const i = await go(['--id', PLAN, '--add', P2, '--execute'], integer);
    assert.deepEqual(JSON.parse(updatesOf(i)[0].body).orderInfo.productChannelMap, { [P2]: 5 });
    for (const bad of ['x', [1], true, 1.5]) {
        const state = fresh();
        state.catalog[P2].channel = bad;
        const b = await go(['--id', PLAN, '--add', P2, '--execute'], state);
        assert.notEqual(b.code, 0, JSON.stringify(bad));
        assert.match(b.err, /SCHEMA_MISMATCH.*productChannelInfos\[\d+\]\.channel is/, JSON.stringify(bad));
        assert.deepEqual(updatesOf(b), [], JSON.stringify(bad));
    }
});

test('an account that does not stay in the uni-creation app (neither inFrozenStarWhiteList nor uni_live_migration): not blocked, but said — in platformEffects, in the preview\'s detail, on stderr before the send, and in form.uniCreationAccount', async () => {
    const outside = (over = {}) => fresh({ whitelist: { ...fresh().whitelist, inFrozenStarWhiteList: false, ...over } });
    const words = /neither inFrozenStarWhiteList nor uni_live_migration.*sends such an account from \/uni-creation\/product to \/creation\/uni-prom-live.*\/creation\/uni-prom-product.*never seen.*read-back that compares every adDetail field/s;
    const p = await go(['--id', PLAN, '--add', P2], outside());
    assert.equal(p.code, 0, p.err);
    assert.match(p.json().platformEffects.join('\n'), words);
    assert.match(item(p).detail, /would send the whole edit form.*this account's edit page is probably not the uni-creation form/);
    assert.equal(p.json().form.uniCreationAccount, false);
    const r = await go(['--id', PLAN, '--add', P2, '--execute'], outside());
    assert.equal(r.code, 0, r.err);
    assert.equal(updatesOf(r).length, 1, 'said, not blocked');
    assert.match(r.err, /note: .*neither inFrozenStarWhiteList nor uni_live_migration/);
    assert.ok(r.err.indexOf('neither inFrozenStarWhiteList') < r.err.indexOf('page not seen'), 'said before the result');
    assert.match(r.json().platformEffects.join('\n'), words);
    assert.equal(r.json().form.uniCreationAccount, false);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    // either flag keeps the account in the uni-creation app: nothing to say
    for (const over of [{ inFrozenStarWhiteList: true }, { uni_live_migration: true }]) {
        const q = await go(['--id', PLAN, '--add', P2, '--execute'], outside(over));
        assert.doesNotMatch(q.err + q.out, /neither inFrozenStarWhiteList/);
        assert.doesNotMatch(item(q).detail, /not the uni-creation form/);
        assert.equal(q.json().form.uniCreationAccount, true);
    }
});

test('every whole-form request says what the page\'s save also sends and the read-back cannot see: uniPromDeleteAllMaterials, the stub creatives, deleteProductMaterials with uni_material_unlimited', async () => {
    const r = await go(['--id', PLAN, '--add', P2, '--execute'], fresh());
    const effects = r.json().platformEffects.join('\n');
    assert.match(effects, /also sends uniPromDeleteAllMaterials true and, for every product, a 智能优选 stub creative that carries only iesCoreUserId, creativeSource and hideInAweme \(not the enableComment, enableCreativeAutoGenerate and creativeCategory/);
    assert.match(effects, /the read-back reports a change of those, but after the write/);
    assert.match(effects, /materials the plan's detail does not show \(AIGC-generated, auto-pulled and 星选 materials\) is not read back/);
    assert.doesNotMatch(effects, /deleteProductMaterials/);
    assert.match(r.err, /note: .*also sends uniPromDeleteAllMaterials true/, 'on stderr before a real send');
    const unlimited = await go(['--id', PLAN, '--add', P2, '--execute'], fresh({ whitelist: { ...fresh().whitelist, uni_material_unlimited: true } }));
    assert.match(unlimited.json().platformEffects.join('\n'), /deleteProductMaterials true for every product \(the account's whitelist has uni_material_unlimited\)/);
    assert.match(unlimited.json().platformEffects.join('\n'), /uni_material_unlimited\); what the platform does with materials/);
    const preview = await go(['--id', PLAN, '--add', P2], fresh());
    assert.match(preview.json().platformEffects.join('\n'), /also sends uniPromDeleteAllMaterials true/);
});

test('a write\'s result prints no product title (plan-edit-detail, the read, does)', async () => {
    for (const argv of [['--add', P2], ['--add', P2, '--execute']]) {
        const r = await go(['--id', PLAN, ...argv], fresh());
        assert.equal(r.code, 0, r.err);
        assert.deepEqual(Object.keys(r.json().state.products[0]), ['id', 'tags', 'channel']);
        assert.doesNotMatch(r.out + r.err, /测试商品1/, argv.join(' '));
    }
});

test('a time no date can show cannot crash a run after the write: it is a changed answer before anything is sent, and the result\'s state is computed before the send', async () => {
    for (const over of [{ modifyTime: '99999999999999' }, { startTime: '99999999999999' }, { endTime: '99999999999999' }]) {
        const r = await go(['--id', PLAN, '--add', P2, '--execute'], fresh({ plans: { [PLAN]: formPlan(over) } }));
        assert.equal(r.code, 1, JSON.stringify(over));
        assert.match(r.err, /SCHEMA_MISMATCH.*no date can show/, JSON.stringify(over));
        assert.doesNotMatch(r.err, /INTERNAL|Invalid time value/, JSON.stringify(over));
        assert.deepEqual(updatesOf(r), [], `${JSON.stringify(over)}: nothing was written`);
    }
});

test('the excluded materials are read again right before the send: one added since the first read would be cleared by the whole-form request — STATE_CONFLICT, nothing sent', async () => {
    for (const [label, blocks] of [
        ['a video', { blockVideoMaterial: [{ videoId: 'v', productId: P1 }] }], ['an image set', { blockImageMaterials: [{ awemeItemId: 'a', productId: P1 }] }],
        ['a gray video', { grayBlockVideoMaterial: [{ videoId: 'g' }] }], ['a gray image', { grayBlockImageMaterial: [{ awemeItemId: 'g' }] }],
    ]) {
        const state = fresh();
        state.onBlocks = (n) => { if (n === 2) state.blocks = { ...state.blocks, ...blocks }; };
        const r = await go(['--id', PLAN, '--add', P2, '--execute'], state);
        assert.equal(item(r).outcome, 'STATE_CONFLICT', label);
        assert.match(item(r).detail, /the plan has excluded materials now .*would clear them; nothing was sent/, label);
        assert.deepEqual(updatesOf(r), [], label);
        assert.equal(r.code, 1, label);
        assert.equal(r.seen.filter((x) => x === BLOCKS).length, 2, `${label}: the form's read and the pre-send read`);
    }
    // an exclusion list that stays empty lets the run go on, the pre-send reads in order: the picker, then the plan, then its excluded materials (the last two stand next to the write)
    const quiet = await go(['--id', PLAN, '--add', P2, '--execute'], fresh());
    assert.deepEqual(quiet.seen.slice(-5), [PICK, DETAIL, BLOCKS, UPDATE, DETAIL]);
    // a plan that moved is stopped without asking for the materials again
    const moved = fresh();
    moved.onDetail = (id, n) => { if (n === 2) moved.plans[PLAN].budget = '45600000'; };
    const m = await go(['--id', PLAN, '--add', P2, '--execute'], moved);
    assert.equal(item(m).outcome, 'STATE_CONFLICT');
    assert.equal(m.seen.filter((x) => x === BLOCKS).length, 1);
});

test('what the reads must give or the run stops with nothing sent: a pre-check without availableType, an excluded-materials list that is not a list, a brother plan map that is not a map, the plan\'s own name for the name check', async () => {
    for (const preCheck of [{}, { availableType: null }]) {
        const r = await go(['--id', PLAN, '--add', P2, '--execute'], fresh({ preCheck }));
        assert.notEqual(r.code, 0);
        assert.match(r.err, /SCHEMA_MISMATCH.*availableType/);
        assert.deepEqual(updatesOf(r), []);
    }
    for (const field of ['blockVideoMaterial', 'blockImageMaterials', 'grayBlockVideoMaterial', 'grayBlockImageMaterial']) {
        const r = await go(['--id', PLAN, '--add', P2, '--execute'], fresh({ blocks: { ...fresh().blocks, [field]: { [P1]: [{ videoId: 'v' }] } } }));
        assert.notEqual(r.code, 0, field);
        assert.match(r.err, new RegExp(`SCHEMA_MISMATCH.*${field}`), field);
        assert.deepEqual(updatesOf(r), [], field);
    }
    const asked = () => fresh({ brother: BROTHER, whitelist: { ...fresh().whitelist, hitProductNobidAllowList: true }, plans: { [PLAN]: formPlan({ products: [P1, P2], creatives: { [P1]: creative(P1), [P2]: creative(P2) }, goodsChannel: { [P2]: CHANNEL } }) } });
    const removal = asked();
    const removed = await go(['--id', PLAN, '--remove', P1], removal);
    assert.deepEqual(removal.brotherBodies, [{ AdIDs: [PLAN] }], 'the brother plan is asked for a removal too');
    assert.match(removed.json().platformEffects.join('\n'), new RegExp(`brother plan \\(${BROTHER}\\)`));
    const garbled = asked();
    garbled.brotherAnswer = { status_code: 0, message: 'success', data: { brotherAdIdMap: [] } };
    const g = await go(['--id', PLAN, '--remove', P1, '--execute'], garbled);
    assert.notEqual(g.code, 0);
    assert.match(g.err, /SCHEMA_MISMATCH.*brotherAdIdMap/);
    assert.deepEqual(updatesOf(g), []);
    const name = await go(['--id', PLAN, '--add', P2], fresh());
    assert.equal(name.factory.sent.find((x) => x.path === P.checkText).query.text, '测试计划A');
});

test('the page\'s own validators refuse what the unchanged form would send: an empty name, a budget below the page\'s lowest, an ROI goal out of range — FAILED, only the plan is read, nothing sent', async () => {
    for (const [label, over, words] of [
        ['empty name', { name: '' }, /plan's name fails the edit form's own validator.*请输入计划名称/],
        ['over-long name', { name: '计'.repeat(51) }, /计划名称长度不超过50个字，请正确输入/],
        ['emoji name', { name: '测试😀' }, /禁止输入emoji表情/],
        ['budget below the lowest', { budget: '29900000' }, /day budget fails the edit form's own validator.*预算不少于300元，不超过999,999,999.99元，请正确输入/],
        ['budget with five decimals', { budget: '30012345' }, /仅支持最多2位小数/],
        ['ROI out of range', { ecpRoi2Goal: 10001 }, /ROI goal fails the edit form's own validator.*支持范围：0.01 ~ 10,000，最多两位小数/],
    ]) {
        const r = await go(['--id', PLAN, '--add', P2, '--execute'], fresh({ plans: { [PLAN]: formPlan(over) } }));
        assert.equal(item(r).outcome, 'FAILED', label);
        assert.equal(item(r).notSent, true, label);
        assert.match(item(r).detail, words, label);
        assert.deepEqual(r.seen, [DETAIL], `${label}: nothing but the plan is read`);
        const p = await go(['--id', PLAN, '--add', P2], fresh({ plans: { [PLAN]: formPlan(over) } }));
        assert.equal(item(p).blocked, true, label);
        assert.equal(p.json().request, undefined, label);
    }
});

test('a 全店托管 plan (adDetailInfo.uniPromShopId set) is refused with the page\'s own words, and the 净成交 upgrade dialog (the 抖音号 row without the gray flag) is read from the 抖音号 row — nothing sent', async () => {
    const shop = await go(['--id', PLAN, '--add', P2, '--execute'], fresh({ plans: { [PLAN]: formPlan({ extraInfo: { uniPromShopId: '7000000000000000001' } }) } }));
    assert.equal(item(shop).outcome, 'FAILED');
    assert.match(item(shop).detail, /全店托管 plan \(adDetailInfo\.uniPromShopId is set\).*请求失败，管理全店托管请前往投放管理页面/);
    assert.deepEqual(shop.seen, [DETAIL], 'known from the detail alone');
    assert.doesNotMatch(shop.out + shop.err, /7000000000000000001/);
    // 整体支付ROI goal on an account with pureroi_full_cut_switch: refused unless the 抖音号 row says gray — the plan\'s own flag does not count
    const roi = (row, planGray) => fresh({
        plans: { [PLAN]: formPlan({ deepExternalAction: 326, extraInfo: { authorPureBlockHitGray: planGray } }) }, whitelist: { ...fresh().whitelist, pureroi_full_cut_switch: true }, aweme: awemeInfo(row),
    });
    const refused = await go(['--id', PLAN, '--add', P2, '--execute'], roi({ authorPureBlockHitGray: false }, true));
    assert.equal(item(refused).outcome, 'FAILED');
    assert.match(item(refused).detail, /整体支付ROI, the account has pureroi_full_cut_switch and the 抖音号 row does not say authorPureBlockHitGray/);
    assert.deepEqual(updatesOf(refused), []);
    const passes = await go(['--id', PLAN, '--add', P2, '--execute'], roi({ authorPureBlockHitGray: true }, false));
    assert.equal(item(passes).outcome, 'VERIFIED_SUCCESS');
    const garbled = await go(['--id', PLAN, '--add', P2, '--execute'], roi({ authorPureBlockHitGray: 'yes' }, true));
    assert.notEqual(garbled.code, 0);
    assert.match(garbled.err, /SCHEMA_MISMATCH.*authorPureBlockHitGray" is a string, not true\/false/);
    assert.deepEqual(updatesOf(garbled), []);
});

test('the request as printed: maps keyed by product id are not run together (the printout masks ids, so from two entries on a placeholder says what they are); what is sent is untouched', async () => {
    const r = await go(['--id', PLAN, '--add', P2], fresh());
    const body = r.json().request.body.orderInfo;
    assert.match(body.productTagsMap, /^<2 entries keyed by product id: the printout masks ids/);
    assert.deepEqual(body.productChannelMap, { '<digits>': { channelId: '<digits>', channelType: 1 } }, 'one entry: shown as it is');
    // two products with a channel: both maps are placeholders
    const both = fresh({ plans: { [PLAN]: formPlan({ goodsChannel: { [P1]: 3 } }) } });
    const b = await go(['--id', PLAN, '--add', P2], both);
    assert.match(b.json().request.body.orderInfo.productChannelMap, /^<2 entries keyed by product id: the printout masks ids/);
    const run = await go(['--id', PLAN, '--add', P2, '--execute'], both);
    assert.deepEqual(JSON.parse(updatesOf(run)[0].body).orderInfo.productTagsMap, { [P1]: [101, 102], [P2]: [103] }, 'both entries go out');
    assert.deepEqual(JSON.parse(updatesOf(run)[0].body).orderInfo.productChannelMap, { [P1]: 3, [P2]: CHANNEL }, 'both entries go out');
    assert.equal(run.json().sentAsDescribed, true);
    assert.equal(run.json().anomalies, undefined);
});

test('the excluded materials are asked the way the account\'s whitelist says, in the form\'s read and in the pre-send read: isFilterGray is the opposite of gray_block_material_cancel', async () => {
    for (const [cancel, expected] of [[false, 'true'], [true, 'false']]) {
        const r = await go(['--id', PLAN, '--add', P2, '--execute'], fresh({ whitelist: { ...fresh().whitelist, gray_block_material_cancel: cancel } }));
        assert.equal(r.code, 0, r.err);
        const asked = r.factory.sent.filter((s) => s.path === P.blocks).map((s) => s.query.isFilterGray);
        assert.deepEqual(asked, [expected, expected], `gray_block_material_cancel ${cancel}`);
    }
});

test('the pre-send read of the excluded materials that meets a wall, a login or an answer of another shape stops the run with nothing sent: 76, 77, and SCHEMA_MISMATCH as a conflict', async () => {
    const at2 = (answer) => { const s = fresh(); s.blocksBroken = (n) => (n === 2 ? answer : undefined); return s; };
    const wall = await go(['--id', PLAN, '--add', P2, '--execute'], at2(raw({ sent: true, status: 429, text: '{}', headerNames: [] })));
    assert.equal(wall.code, 76);
    assert.deepEqual(updatesOf(wall), []);
    assert.equal(item(wall).outcome, 'STATE_CONFLICT');
    assert.match(item(wall).detail, /the pre-send check could not complete/);
    const login = await go(['--id', PLAN, '--add', P2, '--execute'], at2({ status_code: 40101, message: '登录信息已失效，请重新登录' }));
    assert.equal(login.code, 77);
    assert.deepEqual(updatesOf(login), []);
    const shape = await go(['--id', PLAN, '--add', P2, '--execute'], at2({ status_code: 0, message: 'success', data: { blockVideoMaterial: { v: 1 } } }));
    assert.equal(item(shape).outcome, 'STATE_CONFLICT');
    assert.match(item(shape).detail, /the pre-send check could not complete.*blockVideoMaterial/);
    assert.deepEqual(updatesOf(shape), []);
    assert.equal(shape.json().platformWrites, 0);
});
