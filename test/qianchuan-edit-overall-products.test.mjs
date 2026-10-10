import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as planEditProducts from '../src/commands/qianchuan/plan-edit-products.mjs';
import { pairDelta, targetsOf } from '../src/commands/qianchuan/plan-edit-products.mjs';
import { detailPairPath, pairPath } from '../src/commands/qianchuan/edit-overall-body.mjs';
import { overallFacts } from '../src/commands/qianchuan/edit-overall-detail.mjs';
import {
    AWEME, AWEME2, AWEME3, BLOCKS, DELIVERY, FIRST, OTHER_PLAN, OVERALL_READS, P, P1, P2, P3, P4, P6, PICK, PLAN, SECTIONAL, UPDATE, awemeRow, bodyText, entryText, fresh, item,
    makeGo, noSecrets, overallPlan, pair, pickerRow, runAt, pageFactory, sectionalOf, updatesOf,
} from './qianchuan-edit-overall-helpers.mjs';

// `qianchuan plan-edit-products` on a 乘方 plan: a pair is a (product, 抖音号); --add <product> pairs it with the plan\'s ONE 抖音号, --pair <product>:<抖音号> names the pair, --remove <product> takes the
// product with all its pairs (the page\'s row 删除), --to sets the whole list (what a restore entry uses). Before a pair is added: the product\'s detail, the multi form\'s 抖音号 list for the pair, the
// delivery-type check and the product picker\'s mark (a pair ANY plan holds is refused, as the 乘方 create refuses it). Built offline from the saved page code, never run for real. Every id, name
// and number here is made up.

const NAME = 'plan-edit-products';
const go = makeGo(planEditProducts, NAME);
const DETAIL_READ = `POST ${P.productDetail}`;
const PAIR_READ = `GET ${P.awemeList}`;
/** A preview that adds one pair of a NEW product reads these, in the create\'s order: the product, the pair\'s 抖音号 list, the delivery type, the picker. */
const ADD_NEW_PRODUCT = [DETAIL_READ, PAIR_READ, DELIVERY, PICK];
const SEND = [SECTIONAL, BLOCKS, UPDATE, SECTIONAL];
const text = (...pairs) => pairs.map(([a, b]) => `${a}:${b}`).sort().join(',');
const TAGS_2 = `{"${P1}":[101,102],"${P2}":[103]}`;
const twoProducts = (over = {}) => fresh({ plans: { [PLAN]: overallPlan({ pairs: [pair(P1, AWEME), pair(P2, AWEME)], ...over }) } });
const factsOf = (over = {}) => overallFacts(sectionalOf(PLAN, overallPlan(over)), PLAN, 'w');

test('targetsOf: --pair <product>:<抖音号> (repeatable), product ids as before, and the pair list a restore entry holds; ids as text, one of --add / --remove / --pair / --to — the 全域 forms parse exactly as they did', () => {
    assert.deepEqual(targetsOf({ id: PLAN, add: `${P2},${P3}` }), { id: PLAN, change: { add: [P2, P3] }, from: null });
    assert.deepEqual(targetsOf({ id: PLAN, remove: P1, from: `${P2},${P1}` }), { id: PLAN, change: { remove: [P1] }, from: `${P1},${P2}` });
    assert.deepEqual(targetsOf({ id: PLAN, pair: [`${P2}:${AWEME}`, `${P1}:${AWEME2}`] }), {
        id: PLAN, change: { pair: [{ productId: P2, awemeUid: AWEME }, { productId: P1, awemeUid: AWEME2 }], pairForm: true }, from: null,
    });
    assert.deepEqual(targetsOf({ id: PLAN, pair: [`${P2}:${AWEME},${P3}:${AWEME}`] }).change.pair.length, 2, 'a comma list works too');
    const restore = targetsOf({ id: PLAN, to: `${P2}:${AWEME},${P1}:${AWEME}`, from: `${P1}:${AWEME}` });
    assert.deepEqual(restore, { id: PLAN, change: { toPairs: [{ productId: P2, awemeUid: AWEME }, { productId: P1, awemeUid: AWEME }], pairForm: true }, from: `${P1}:${AWEME}`, fromPairs: true });
    for (const [opts, words] of [
        [{ id: PLAN, pair: 'x' }, /--pair must look like <productId>:<awemeUserId>/],
        [{ id: PLAN, pair: `${P2}:${AWEME}`, add: P2 }, /exactly one of --add, --remove, --pair or --to \(got --add, --pair\)/],
        [{ id: PLAN, pair: [`${P2}:${AWEME}`, `${P2}:${AWEME}`] }, /names the same pair twice/],
        [{ id: PLAN, to: `${P1},${P2}:${AWEME}` }, /product ids or <productId>:<awemeUserId> pairs, not both/],
        [{ id: PLAN, to: `${P1}:${AWEME},${P1}:${AWEME}` }, /names the same pair twice/],
        [{ id: PLAN, add: `${P1}:${AWEME}` }, /not an id/],
        [{ id: PLAN }, /exactly one of --add, --remove or --to \(got none\)/],
        // --agreement with --pair has its own words; with the flags it always had, the 全域 words are exactly what they were (the list of flags does not grow)
        [{ agreement: 'x.json', pair: `${P2}:${AWEME}` }, /give --agreement or --pair, not both/],
        [{ agreement: 'x.json', id: PLAN, add: P2 }, /give --agreement or --id\/--add\/--remove\/--to\/--from, not both \(also given: --id, --add\)$/],
    ]) assert.throws(() => targetsOf(opts), words, JSON.stringify(opts));
});

test('pairDelta: what each form of the change does to the plan\'s pairs — add pairs the plan\'s one 抖音号, name a pair, remove a product with all its pairs, set the whole list — and what it leaves alone', () => {
    const one = factsOf();
    assert.deepEqual(pairDelta({ add: [P2] }, one), {
        desired: [{ productId: P1, awemeUid: AWEME }, { productId: P2, awemeUid: AWEME }], text: text([P1, AWEME], [P2, AWEME]),
        added: [{ productId: P2, awemeUid: AWEME }], removedPairs: [], removedProducts: [], already: [], absent: [], problems: [],
    });
    assert.deepEqual(pairDelta({ add: [P1] }, one).already, [P1], 'the pair is there already');
    assert.equal(pairDelta({ add: [P1] }, one).text, text([P1, AWEME]));
    assert.deepEqual(pairDelta({ remove: [P1, P6] }, one).removedProducts, [P1]);
    assert.deepEqual(pairDelta({ remove: [P1, P6] }, one).absent, [P6]);
    assert.equal(pairDelta({ remove: [P1] }, one).text, '');
    assert.deepEqual(pairDelta({ pair: [{ productId: P1, awemeUid: AWEME2 }, { productId: P1, awemeUid: AWEME }] }, one).added, [{ productId: P1, awemeUid: AWEME2 }]);
    // --to with product ids: kept products keep ALL their pairs, products not listed go, new ones get the plan\'s 抖音号
    const many = factsOf({ pairs: [pair(P1, AWEME), pair(P1, AWEME2), pair(P2, AWEME2)] });
    const keep = pairDelta({ to: [P1, P3] }, many);
    assert.deepEqual(keep.removedProducts, [P2]);
    assert.deepEqual(keep.added, [], 'the plan has two 抖音号: a product id alone does not say which pair');
    assert.equal(keep.problems.length, 1);
    assert.match(keep.problems[0], /holds 2 抖音号.*name the pair with --pair <productId>:<awemeUserId>/);
    assert.deepEqual(pairDelta({ to: [P1, P3] }, one).added, [{ productId: P3, awemeUid: AWEME }]);
    // --to with pairs (a restore entry): exactly this set; a product that keeps only some of its pairs loses the others
    const restore = pairDelta({ toPairs: [{ productId: P1, awemeUid: AWEME }, { productId: P3, awemeUid: AWEME }] }, many);
    assert.deepEqual(restore.removedPairs, [{ productId: P1, awemeUid: AWEME2 }]);
    assert.deepEqual(restore.removedProducts, [P2]);
    assert.deepEqual(restore.added, [{ productId: P3, awemeUid: AWEME }]);
    assert.equal(restore.text, text([P1, AWEME], [P3, AWEME]));
    assert.equal(pairDelta({ toPairs: [{ productId: P1, awemeUid: AWEME }] }, one).text, text([P1, AWEME]), 'no change');
});

test('add a product for real: the product, the pair\'s 抖音号 list, the delivery type and the picker are read; ONE POST ad/update whose body is the unchanged form plus the pair; the read-back finds the pair and the goods row; the restore is the pair list as it was', async () => {
    const state = fresh();
    const p = await go(['--id', PLAN, '--add', P2], state);
    assert.equal(p.code, 0, p.err);
    assert.deepEqual(p.seen, [...OVERALL_READS, ...ADD_NEW_PRODUCT], 'a preview reads, in the 乘方 create\'s order, everything the pair needs');
    assert.deepEqual(item(p).currentValue, text([P1, AWEME]));
    assert.deepEqual(item(p).desiredValue, text([P1, AWEME], [P2, AWEME]));
    assert.deepEqual(p.json().bodyDiff.changed, [pairPath(P2, '<抖音号#1>'), `orderInfo.productTagsMap.${P2}`], 'a path names the 抖音号 by its index, never by its id');
    assert.deepEqual(p.json().roundTripDrift, []);
    assert.match(p.json().notes.join('\n'), /the page re-derives AIGC when the products or 抖音号 change .* would have switched AIGC ON .*this request keeps the plan's AIGC as it is .*plan-edit-form-aigc/);
    assert.match(p.json().platformEffects.join('\n'), /product picker marks .* before it decides and again just before the send/);
    const queries = Object.fromEntries(p.factory.sent.filter((s) => s.path === P.awemeList).map((s) => [s.query.action, s.query]));
    assert.deepEqual(Object.entries(queries['11']), [['page', '1'], ['pageSize', '1'], ['marGoal', '1'], ['entry', '1'], ['action', '11'], ['needCanApply', '0'], ['awemeUids', AWEME], ['productId', P2], ['aavid', p.factory.sent[0].query.aavid], ['gfversion', p.factory.sent[0].query.gfversion]]);
    assert.deepEqual(state.deliveryQueries, [{ productIds: P2, checkAll: 'true', aavid: p.factory.sent[0].query.aavid, gfversion: p.factory.sent[0].query.gfversion }]);
    const r = await go(['--id', PLAN, '--add', P2, '--execute'], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, [...OVERALL_READS, ...ADD_NEW_PRODUCT, PICK, ...SEND], 'the picker is asked again BEFORE the last re-reads of the plan and of its excluded materials');
    assert.equal(updatesOf(r).length, 1);
    assert.equal(updatesOf(r)[0].body, bodyText({ tags: TAGS_2, entries: [entryText(P1, AWEME), entryText(P2, AWEME, { channel: null })] }));
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r).observedValue, text([P1, AWEME], [P2, AWEME]));
    const rb = r.json().readBack;
    assert.deepEqual(rb.unexpected, []);
    assert.ok(rb.intended.includes(`goodsInfos[id=${P2}]`) && rb.intended.includes(detailPairPath(P2, '<抖音号#1>')));
    assert.deepEqual(r.json().restore, [{ targetId: PLAN, to: text([P1, AWEME]), from: text([P1, AWEME], [P2, AWEME]) }]);
    assert.deepEqual(state.plans[PLAN].pairs.map((x) => [x.productId, x.awemeUid]), [[P1, AWEME], [P2, AWEME]]);
    // the restore entry as an agreement puts the plan back
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-agreement-'));
    const file = path.join(dir, 'restore.json');
    const [entry] = r.json().restore;
    fs.writeFileSync(file, JSON.stringify({ targets: [{ id: entry.targetId, to: entry.to, from: entry.from }] }));
    const back = await go(['--agreement', file, '--execute'], state);
    assert.equal(back.code, 0, back.err);
    assert.equal(item(back).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(state.plans[PLAN].pairs.map((x) => [x.productId, x.awemeUid]), [[P1, AWEME]]);
    noSecrets(r);
});

test('a second 抖音号 under a product the plan has (--pair): no product read, no delivery check (the product is not new), the pair\'s 抖音号 list and the picker; boundUserID gains the 抖音号', async () => {
    const state = fresh();
    const r = await go(['--id', PLAN, '--pair', `${P1}:${AWEME2}`, '--execute'], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, [...OVERALL_READS, PAIR_READ, PICK, PICK, ...SEND]);
    assert.equal(updatesOf(r)[0].body, bodyText({ entries: [entryText(P1, AWEME), entryText(P1, AWEME2, { channel: null })], uids: [AWEME, AWEME2] }));
    assert.deepEqual(r.json().bodyDiff.changed, [pairPath(P1, '<抖音号#2>'), 'boundUserID']);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    const rb = r.json().readBack;
    assert.ok(rb.intended.includes('boundUser[id=<抖音号#2>]') || rb.intended.some((p) => p.startsWith('boundUser[id=<抖音号#2>]')), JSON.stringify(rb.intended));
    assert.deepEqual(rb.unexpected, []);
    assert.deepEqual(state.plans[PLAN].boundUsers, [AWEME, AWEME2]);
});

test('remove a product (the page\'s row 删除: the product with all its pairs): no extra read; the body loses the product\'s entries and its tags; removing the last product is refused ("请添加商品"); a product the plan does not hold needs no write', async () => {
    const state = twoProducts();
    const r = await go(['--id', PLAN, '--remove', P2, '--execute'], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, [...OVERALL_READS, ...SEND]);
    assert.equal(updatesOf(r)[0].body, bodyText());
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(r.json().bodyDiff.changed, [pairPath(P2, '<抖音号#1>'), `orderInfo.productTagsMap.${P2}`]);
    assert.deepEqual(r.json().restore, [{ targetId: PLAN, to: text([P1, AWEME], [P2, AWEME]), from: text([P1, AWEME]) }]);
    const empty = await go(['--id', PLAN, '--remove', P1, '--execute'], fresh());
    assert.equal(item(empty).outcome, 'FAILED');
    assert.match(item(empty).detail, /no product left.*请添加商品/);
    assert.deepEqual(updatesOf(empty), []);
    const absent = await go(['--id', PLAN, '--remove', P6, '--execute'], fresh());
    assert.equal(item(absent).outcome, 'NO_CHANGE_NEEDED');
    assert.deepEqual(absent.seen, [FIRST, SECTIONAL]);
    const partly = await go(['--id', PLAN, '--remove', `${P2},${P6}`], twoProducts());
    assert.match(partly.json().notes.join('\n'), new RegExp(`not in the plan, nothing to remove for ${P6}`));
});

test('a plan with several 抖音号: a product id alone does not say which pair — the run is refused and says to name it with --pair; --pair works; --to with the pairs of a restore entry removes one pair of a product and keeps the rest', async () => {
    const world = () => fresh({ plans: { [PLAN]: overallPlan({ pairs: [pair(P1, AWEME), pair(P1, AWEME2)] }) } });
    const bare = await go(['--id', PLAN, '--add', P2, '--execute'], world());
    assert.equal(item(bare).outcome, 'FAILED');
    assert.match(item(bare).detail, /holds 2 抖音号.*name the pair with --pair <productId>:<awemeUserId>/);
    assert.deepEqual(bare.seen, [FIRST, SECTIONAL], 'refused before any other read');
    assert.deepEqual(updatesOf(bare), []);
    const named = await go(['--id', PLAN, '--pair', `${P2}:${AWEME2}`, '--execute'], world());
    assert.equal(item(named).outcome, 'VERIFIED_SUCCESS', named.err);
    // one pair of a product goes, the product stays (the 抖音号 deselected in the drawer)
    const less = await go(['--id', PLAN, '--to', `${P1}:${AWEME}`, '--execute'], world());
    assert.equal(less.code, 0, less.err);
    assert.equal(updatesOf(less)[0].body, bodyText());
    assert.deepEqual(less.json().bodyDiff.changed, [pairPath(P1, '<抖音号#2>'), 'boundUserID']);
    assert.equal(item(less).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(less.seen, [...OVERALL_READS, ...SEND], 'nothing to add: no product, pair, delivery or picker read');
});

test('--to with product ids on a plan with one 抖音号 sets the products (kept ones in place, new ones paired with that 抖音号, missing ones removed); --from names the approved products or pairs', async () => {
    const r = await go(['--id', PLAN, '--to', `${P2},${P3}`, '--from', P1, '--execute'], fresh());
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(r.json().restore, [{ targetId: PLAN, to: text([P1, AWEME]), from: text([P2, AWEME], [P3, AWEME]) }]);
    const drift = await go(['--id', PLAN, '--to', P2, '--from', `${P1},${P3}`, '--execute'], fresh());
    assert.equal(item(drift).outcome, 'STATE_CONFLICT');
    assert.deepEqual(updatesOf(drift), []);
    const viaPairs = await go(['--id', PLAN, '--to', P2, '--from', `${P1}:${AWEME}`, '--execute'], fresh());
    assert.equal(item(viaPairs).outcome, 'VERIFIED_SUCCESS');
    const wrongPairs = await go(['--id', PLAN, '--to', P2, '--from', `${P1}:${AWEME2}`, '--execute'], fresh());
    assert.equal(item(wrongPairs).outcome, 'STATE_CONFLICT');
});

const ADD_REFUSALS = [
    ['a product the detail does not know', ['--add', P6], () => fresh(), /商品详情里没有这些商品：<digits> \(get-product-detail/],
    ['a product the platform marks undeliverable', ['--add', P4], () => fresh(), /当前存在1个商品暂不支持投放：<digits>（3）/],
    ['a pair the multi form\'s list does not offer', ['--pair', `${P2}:${AWEME2}`], () => fresh({ awemes: { [AWEME]: awemeRow(AWEME), [AWEME2]: null } }), /不在商品 <digits> 的多抖音号列表里/],
    ['a pair the multi form\'s list refuses (isProductUniPromDisabled)', ['--add', P2], () => fresh({ pairFlags: { [`${P2}:${AWEME}`]: { isProductUniPromDisabled: true, productDisableReasons: [10] } } }), /页面的多抖音号列表不让选商品 <digits> 下的抖音号 <digits>（isProductUniPromDisabled true/],
    ['a delivery type the platform lists', ['--add', P2], () => fresh({ deliveryTypes: { [P2]: ['CreateRoi2Limit'] } }), /商品 <digits> 的投放类型检查（check-product-delivery-type）列出了/],
    ['a pair another plan holds (the picker\'s flag)', ['--add', P2], () => fresh({ picker: { [P2]: { info: { isCreateRoi2Limit: true, createRoi2LimitAdId: '1000000000000000099' } } } }), /商品选择器：商品 <digits>（抖音号 <digits>）已有计划/],
    ['a product the shop\'s 全店托管 plan holds', ['--add', P2], () => fresh({ picker: { [P2]: { info: { isInUniPromShop: true } } } }), /商品选择器：.*全店托管/],
    ['an ineligible 抖音号 row', ['--add', P2], () => fresh({ awemes: { [AWEME]: awemeRow(AWEME, { hasShopPermission: false }) } }), /抖音号校验失败/],
];

test('every refusal of an added pair sends no write — in a preview and in a run — and says why', async () => {
    for (const [label, argv, make, words] of ADD_REFUSALS) {
        const p = await go(['--id', PLAN, ...argv], make());
        assert.deepEqual(updatesOf(p), [], `${label}: preview`);
        const r = await go(['--id', PLAN, ...argv, '--execute'], make());
        assert.deepEqual(updatesOf(r), [], `${label}: no update`);
        assert.equal(item(r).outcome, 'FAILED', label);
        assert.equal(item(r).notSent, true, label);
        assert.match(item(r).detail, words, label);
        assert.equal(item(p).blocked, true, label);
        noSecrets(r);
    }
});

test('the picker is asked once more immediately before the send: a pair another plan took in between stops the run — STATE_CONFLICT, nothing sent, the plan\'s own reads are not repeated first', async () => {
    const state = fresh();
    const held = { info: { isCreateRoi2Limit: true, createRoi2LimitAdId: '1000000000000000099' } };
    state.pickerRows = (keyword) => [pickerRow(keyword, state.pickerQueries.length >= 2 ? held : {})];
    const r = await go(['--id', PLAN, '--add', P2, '--execute'], state);
    assert.equal(item(r).outcome, 'STATE_CONFLICT', r.err);
    assert.match(item(r).detail, /the product picker, read again immediately before the send, refuses a pair: .*nothing was sent/);
    assert.deepEqual(updatesOf(r), []);
    assert.deepEqual(r.seen, [...OVERALL_READS, ...ADD_NEW_PRODUCT, PICK], 'the plan and its excluded materials are not read again once the picker has refused');
    assert.equal(r.json().reads.picker.beforeSend.listProducts, 1);
    noSecrets(r);
});

test('the page\'s limits after the change: 30 products, 30 抖音号 under a product, and at least one product — and the ROI cap is asked for the pairs AFTER the change', async () => {
    const ids = Array.from({ length: 30 }, (_, i) => `37000000000000000${String(i).padStart(2, '0')}`);
    const full = fresh({ plans: { [PLAN]: overallPlan({ pairs: ids.map((id) => pair(id, AWEME)) }) } });
    for (const id of ids) full.catalog[id] = { name: '测试商品', tags: undefined, channel: undefined, desc: undefined };
    const over = await go(['--id', PLAN, '--add', P2, '--execute'], full);
    assert.equal(item(over).outcome, 'FAILED');
    assert.match(item(over).detail, /would have 31 products.*at most 30/);
    const state = fresh();
    const r = await go(['--id', PLAN, '--add', P2], state);
    const first = state.suggestBodies[0].getSuggestedRoiGoalInputs[0];
    assert.deepEqual(first.productID2AwemeUIDList, { [P1]: [AWEME], [P2]: [AWEME] }, 'the suggestion is asked for the pairs the form would hold');
    // a goal above the cap of the new pairs blocks
    const cap = await go(['--id', PLAN, '--add', P2, '--execute'], fresh({ suggest: { ecpRoi2Goal: 2.8, roi2UpperBound: 2 } }));
    assert.match(item(cap).detail, /ROI目标校验失败：当前设置过高/);
    assert.equal(r.code, 0, r.err);
});

test('AIGC and the products: the page re-derives AIGC (on with a 官方 / 自运营 抖音号, else off and locked); the build keeps the plan\'s own value — a note says what the page would have set — and refuses where the page would force the plan\'s AIGC OFF with the products', async () => {
    // own off, an official 抖音号 added: the body keeps off; the note says the page would switch it on
    const keep = await go(['--id', PLAN, '--add', P2], fresh());
    assert.match(keep.json().notes.join('\n'), /would have switched AIGC ON/);
    assert.equal(keep.json().request.body.orderInfo.adUpdateInfo.enableAigcCreative, false);
    // own on: stays on, nothing to say
    const on = await go(['--id', PLAN, '--add', P2, '--execute'], fresh({ plans: { [PLAN]: overallPlan({ aigc: true }) } }));
    assert.equal(updatesOf(on)[0].body, bodyText({ aigc: true, tags: TAGS_2, entries: [entryText(P1, AWEME), entryText(P2, AWEME, { channel: null })] }));
    assert.doesNotMatch((on.json().notes ?? []).join('\n'), /would have switched AIGC ON/);
    // the plan has a cooperator 抖音号 (neither 官方 nor 自运营) besides an official one, AIGC on: removing the official one would make the page force AIGC off
    const world = () => fresh({ plans: { [PLAN]: overallPlan({ aigc: true, pairs: [pair(P1, AWEME), pair(P2, AWEME3)] }) } });
    const forced = await go(['--id', PLAN, '--remove', P1, '--execute'], world());
    assert.equal(item(forced).outcome, 'FAILED');
    assert.match(item(forced).detail, /the page forces AIGC off and locks the switch.*plan-edit-form-aigc --to off/);
    assert.deepEqual(updatesOf(forced), []);
    // with AIGC already off the same removal goes through and the body carries false
    const off = await go(['--id', PLAN, '--remove', P1, '--execute'], fresh({ plans: { [PLAN]: overallPlan({ aigc: false, pairs: [pair(P1, AWEME), pair(P2, AWEME3)] }) } }));
    assert.equal(item(off).outcome, 'VERIFIED_SUCCESS', off.err);
    assert.equal(JSON.parse(updatesOf(off)[0].body).orderInfo.adUpdateInfo.enableAigcCreative, false);
});

test('a platform that re-derives the plan-level creative 抖音号 from the first bound 抖音号 is told apart: the key is named, the verdict is CHANGED_WITH_SIDE_EFFECT (nothing about that key is known from a real run)', async () => {
    const world = (write) => fresh({ write, plans: { [PLAN]: overallPlan({ aigc: false, pairs: [pair(P1, AWEME), pair(P2, AWEME3)] }) } });
    const stays = await go(['--id', PLAN, '--remove', P1, '--execute'], world('ok'));
    assert.equal(item(stays).outcome, 'VERIFIED_SUCCESS', stays.err);
    const moved = await go(['--id', PLAN, '--remove', P1, '--execute'], world('planuid'));
    assert.equal(item(moved).outcome, 'CHANGED_WITH_SIDE_EFFECT');
    assert.deepEqual(moved.json().readBack.unexpected, ['adDetailInfo.creativeSetting.iesCoreUserId']);
    // removing the product that is not first leaves the first 抖音号 as it is: nothing moves even on that platform
    const same = await go(['--id', PLAN, '--remove', P2, '--execute'], world('planuid'));
    assert.equal(item(same).outcome, 'VERIFIED_SUCCESS', same.err);
});

test('a 全域 plan given a pair is a usage error once its detail is read (the 全域 form takes product ids); the 全域 forms are untouched', async () => {
    const r = await go(['--id', OTHER_PLAN, '--pair', `${P1}:${AWEME}`], fresh());
    assert.equal(r.code, 2, r.err);
    assert.match(r.err, /is for 乘方 plans/);
    assert.deepEqual(updatesOf(r), []);
    const plain = await go(['--id', OTHER_PLAN, '--add', P1], fresh());
    assert.equal(plain.code, 0, plain.err);
    assert.equal(plain.seen[0], FIRST);
    assert.equal(plain.seen.includes(SECTIONAL), false);
});

test('help: --pair, the pair list, the plan\'s one 抖音号, the picker guard, run for real on 2026-10-11', async () => {
    const r = await runAt(['--help'], planEditProducts, NAME, pageFactory(() => ({})));
    const flat = r.out.replace(/\s+/g, ' ');
    assert.match(flat, /--pair <productId>:<awemeUserId>/);
    assert.match(flat, /On a 乘方 plan a pair is a \(product, 抖音号\)/);
    assert.match(flat, /for real on 2026-10-11/);
    assert.match(flat, /a pair any plan holds is refused/);
    assert.match(flat, /On a 乘方 plan --add <id>\[,…\] pairs each product with the plan's ONE 抖音号/);
});
