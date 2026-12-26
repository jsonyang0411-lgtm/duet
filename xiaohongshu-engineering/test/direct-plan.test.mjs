// 定向计划 (src/ark/direct-plan.mjs): the page's own checks with its words, the bodies as the page builds them, the guard's shape checks of the seven registered writes, the strict
// readers of the answers seen live on 2026-10-16 (their values here are invented), the task follower and the judgement of a read-back. The commands against a simulated
// platform are in test/direct-plan-command.test.mjs.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as M from '../src/ark/direct-plan.mjs';
import { DIRECT_WRITES } from '../src/ark/direct-plan.mjs';
import { assertWriteRequest, writeEntry } from '../src/write-guard.mjs';
import { isReadRequest } from '../src/read-guard.mjs';
import { buildRequest } from '../src/request.mjs';
import { getSite } from '../src/sites.mjs';

const ark = getSite('ark');
const usage = (e) => e.code === 'USAGE' && e.exitCode === 2;
const mismatch = (e) => e.code === 'SCHEMA_MISMATCH';
const guard = (e) => e.code === 'WRITE_GUARD' && e.exitCode === 2 && e.requestNotSent === true;
const clone = (v) => JSON.parse(JSON.stringify(v));

const id24 = (prefix, n) => `${prefix}${String(n).padStart(23, '0')}`;
const B1 = id24('b', 1);
const B2 = id24('b', 2);
const I1 = id24('i', 1);
const I2 = id24('i', 2);
const G1 = id24('g', 1);
const P1 = id24('p', 1);
const NOW = Date.parse('2026-10-16T09:00:00.000+08:00');
const DAY = 86_400_000;

// ════════ constants as read from the page ════════

test('the constants are the page\'s: the long-term end is 3000-01-01 in Beijing, plan type 3, business code 5, the limits 35 / 200 / 80 / 80, the status enums', () => {
    assert.equal(M.LONG_TERM_END_MS, Date.parse('3000-01-01T00:00:00.000+08:00'));
    assert.deepEqual([M.PLAN_TYPE, M.BUSINESS_CODE, M.NAME_MAX, M.BUYERS_MAX, M.ITEMS_MAX, M.RATE_MAX], [3, 5, 35, 200, 80, 80]);
    assert.deepEqual(M.GROUP_STATUS_LABELS, { 1: '待开始', 2: '推广中', 3: '已结束', 4: '已删除', 5: '已关闭' });
    assert.deepEqual(M.TASK_STATUS, { 0: 'NOT_EXECUTE', 1: 'EXECUTING', 2: 'ALL_SUCCESS', 3: 'PART_SUCCESS', 4: 'FAIL', 5: 'TIME_OUT' });
    assert.deepEqual(M.STATUS_OPTIONS, { ready: 1, doing: 2, finished: 3, closed: 5 });
    assert.deepEqual(Object.keys(DIRECT_WRITES), ['create', 'update', 'stop', 'delete', 'item-add', 'item-rate', 'item-remove', 'coupon']);
    for (const id of Object.values(DIRECT_WRITES)) assert.ok(writeEntry(id), `${id} is registered`);
    assert.equal(M.isId(B1), true);
    for (const bad of ['', 'abc', 'x'.repeat(23), 'x'.repeat(25), `${'x'.repeat(23)}-`, 5, null]) assert.equal(M.isId(bad), false, String(bad));
});

// ════════ the inputs ════════

test('--name: the page\'s two messages, trimmed, 35 UTF-16 units (a Chinese character is one, an emoji two), no control character', () => {
    assert.equal(M.checkPlanName('  xhs-test 定向  '), 'xhs-test 定向');
    assert.equal(M.checkPlanName('字'.repeat(35)).length, 35);
    assert.throws(() => M.checkPlanName('字'.repeat(36)), (e) => usage(e) && /计划名称不能超过35个字/.test(e.message));
    assert.throws(() => M.checkPlanName(`${'字'.repeat(34)}😀`), (e) => usage(e) && /计划名称不能超过35个字/.test(e.message), 'the emoji is two units');
    for (const bad of [undefined, '', '   ']) assert.throws(() => M.checkPlanName(bad), (e) => usage(e) && /请填写计划名称/.test(e.message), JSON.stringify(bad));
    assert.throws(() => M.checkPlanName('a\nb'), usage);
    assert.throws(() => M.checkPlanName('a\u0000b'), usage);
});

test('--buyer-id: 1 to 200 ids of 24 letters or digits, none twice; the page\'s words for none and for too many', () => {
    assert.deepEqual(M.checkBuyerIds([B1, ` ${B2} `]), [B1, B2]);
    assert.throws(() => M.checkBuyerIds([]), (e) => usage(e) && /请添加定向买手/.test(e.message));
    assert.throws(() => M.checkBuyerIds(undefined), (e) => usage(e) && /请添加定向买手/.test(e.message));
    const many = Array.from({ length: 201 }, (_, i) => id24('b', i + 1));
    assert.throws(() => M.checkBuyerIds(many), (e) => usage(e) && /单个定向计划最多添加200个买手，请减少再试/.test(e.message));
    assert.equal(M.checkBuyerIds(many.slice(0, 200)).length, 200);
    assert.throws(() => M.checkBuyerIds([B1, B1]), (e) => usage(e) && /twice/.test(e.message));
    for (const bad of ['short', `${B1}x`, '用户', 'a b']) assert.throws(() => M.checkBuyerIds([bad]), (e) => usage(e) && /24 letters or digits/.test(e.message), bad);
});

test('--item rate: one decimal at most, above 0, at most 80 — the page\'s messages — and returned as the page sends it (String of the number)', () => {
    for (const [text, sent] of [['12', '12'], ['12.5', '12.5'], [' 7 ', '7'], ['80', '80'], ['80.0', '80'], ['0.5', '0.5'], ['1', '1'], ['07', '7'], ['10.0', '10']]) assert.equal(M.checkRate(text), sent, text);
    assert.throws(() => M.checkRate('0'), (e) => usage(e) && /最低佣金率不能为0/.test(e.message));
    assert.throws(() => M.checkRate('0.0'), (e) => usage(e) && /最低佣金率不能为0/.test(e.message));
    assert.throws(() => M.checkRate('80.1'), (e) => usage(e) && /最高佣金率不得高于80%/.test(e.message));
    assert.throws(() => M.checkRate('100'), (e) => usage(e) && /最高佣金率不得高于80%/.test(e.message));
    for (const bad of ['', undefined, 'x', '12.55', '1e1', '-1', '.5', '12,5', '1000']) assert.throws(() => M.checkRate(bad), usage, String(bad));
    assert.equal(M.rateToBasisPoints('12.5'), 1250);
    assert.equal(M.rateToBasisPoints('0.5'), 50);
    assert.equal(M.rateToBasisPoints('80'), 8000);
    assert.equal(M.rateToBasisPoints('12.3'), 1230, 'no float residue');
});

test('--item: <itemId>:<rate> (or the id alone for a removal), 1 to 80, none twice, the id of 24 letters or digits', () => {
    assert.deepEqual(M.parseItemSpecs([`${I1}:12.5`, `${I2}:10`]), [{ itemId: I1, rate: '12.5' }, { itemId: I2, rate: '10' }]);
    assert.deepEqual(M.parseItemSpecs([I1, I2], { withRate: false }), [{ itemId: I1 }, { itemId: I2 }]);
    assert.throws(() => M.parseItemSpecs([]), (e) => usage(e) && /请添加商品/.test(e.message));
    assert.throws(() => M.parseItemSpecs([], { withRate: false }), (e) => usage(e) && /请选择商品/.test(e.message));
    assert.throws(() => M.parseItemSpecs([I1]), (e) => usage(e) && /give the commission/.test(e.message), 'the page\'s new row starts at the lowest legal rate: this tool always sends an explicit one');
    assert.throws(() => M.parseItemSpecs([`${I1}:`]), usage);
    assert.throws(() => M.parseItemSpecs([`${I1}:5:6`]), usage);
    assert.throws(() => M.parseItemSpecs([`${I1}:5`], { withRate: false }), usage, 'a removal names no rate');
    assert.throws(() => M.parseItemSpecs([`${I1}:5`, `${I1}:6`]), (e) => usage(e) && /商品已被添加在当前计划中/.test(e.message));
    assert.throws(() => M.parseItemSpecs([`short:5`]), (e) => usage(e) && /24 letters or digits/.test(e.message));
    const eighty = Array.from({ length: 80 }, (_, i) => `${id24('i', i + 1)}:5`);
    assert.equal(M.parseItemSpecs(eighty).length, 80);
    assert.throws(() => M.parseItemSpecs([...eighty, `${id24('i', 81)}:5`]), (e) => usage(e) && /商品数量超出上限/.test(e.message));
});

test('the window of a new plan: 长期有效 by default (starts now at second precision), 指定时间 needs both ends and the page\'s four messages; no start before today', () => {
    const now = NOW + 123;
    assert.deepEqual(M.parseWindow({}, now), { longTerm: true, startMs: NOW, endMs: M.LONG_TERM_END_MS });
    assert.deepEqual(M.parseWindow({ longTerm: true }, now), { longTerm: true, startMs: NOW, endMs: M.LONG_TERM_END_MS });
    const w = M.parseWindow({ start: '2026-10-17 08:00:00', end: '2026-10-31' }, now);
    assert.deepEqual(w, { longTerm: false, startMs: Date.parse('2026-10-17T08:00:00+08:00'), endMs: Date.parse('2026-10-31T23:59:59+08:00') }, 'a day end is its 23:59:59');
    assert.equal(M.parseWindow({ start: '2026-10-17', end: '2026-10-18' }, now).startMs, Date.parse('2026-10-17T00:00:00+08:00'), 'a day start is its 00:00:00');
    assert.equal(M.parseWindow({ start: '2026-10-16 10:00:00', end: '3000-01-01 00:00:00' }, now).longTerm, true, 'the sentinel end is the long-term window');
    assert.throws(() => M.parseWindow({ longTerm: true, start: '2026-10-17' }, now), usage);
    assert.throws(() => M.parseWindow({ longTerm: true, end: '2026-10-17' }, now), usage);
    assert.throws(() => M.parseWindow({ start: '2026-10-17' }, now), (e) => usage(e) && /请完善推广时间/.test(e.message));
    assert.throws(() => M.parseWindow({ end: '2026-10-17' }, now), (e) => usage(e) && /请完善推广时间/.test(e.message));
    assert.throws(() => M.parseWindow({ start: '2026-10-17 08:00:00', end: '2026-10-17 08:00:00' }, now), (e) => usage(e) && /推广开始时间与结束时间不能相同/.test(e.message));
    assert.throws(() => M.parseWindow({ start: '2026-10-18 08:00:00', end: '2026-10-17 08:00:00' }, now), (e) => usage(e) && /推广结束时间不能早于开始时间/.test(e.message));
    assert.throws(() => M.parseWindow({ start: '2026-10-16 00:00:00', end: '2026-10-16 08:00:00' }, now), (e) => usage(e) && /推广结束时间不能早于当前时间/.test(e.message));
    assert.throws(() => M.parseWindow({ start: '2026-10-15 23:00:00', end: '2026-10-20' }, now), (e) => usage(e) && /before today/.test(e.message), 'the page\'s picker offers no earlier day');
    assert.equal(M.parseWindow({ start: '2026-10-16 00:00:00', end: '2026-10-20' }, now).startMs, Date.parse('2026-10-16T00:00:00+08:00'), 'today from its first second is offered');
    for (const bad of ['2026-02-30', '2026-13-01', '10/17/2026', '2026-10-17 25:00:00', 'tomorrow']) assert.throws(() => M.parseWindow({ start: bad, end: '2026-12-31' }, now), usage, bad);
});

test('the window of an edit: what is not given stays; --long-term moves only the end; a changed window is held to the same rules', () => {
    const cur = { startTime: NOW + DAY, endTime: NOW + 10 * DAY };
    assert.deepEqual(M.changeWindow({}, cur, NOW), { startMs: cur.startTime, endMs: cur.endTime, startChanged: false, endChanged: false });
    assert.deepEqual(M.changeWindow({ longTerm: true }, cur, NOW), { startMs: cur.startTime, endMs: M.LONG_TERM_END_MS, startChanged: false, endChanged: true });
    const e = M.changeWindow({ end: '2026-12-31 12:00:00' }, cur, NOW);
    assert.deepEqual([e.startChanged, e.endChanged, e.startMs, e.endMs], [false, true, cur.startTime, Date.parse('2026-12-31T12:00:00+08:00')]);
    const s = M.changeWindow({ start: '2026-10-18 09:00:00' }, cur, NOW);
    assert.deepEqual([s.startChanged, s.endChanged], [true, false]);
    assert.throws(() => M.changeWindow({ end: '2026-10-17 08:00:00' }, cur, NOW), (er) => usage(er) && /推广结束时间不能早于开始时间/.test(er.message), 'the end before the unchanged start');
    assert.throws(() => M.changeWindow({ end: '2026-10-17 09:00:00' }, cur, NOW), (er) => usage(er) && /推广开始时间与结束时间不能相同/.test(er.message), 'the end equal to the unchanged start');
    assert.throws(() => M.changeWindow({ start: '2027-01-01 00:00:00' }, cur, NOW), (er) => usage(er) && /推广结束时间不能早于开始时间/.test(er.message), 'the start after the unchanged end');
    assert.throws(() => M.changeWindow({ longTerm: true, end: '2026-12-31' }, cur, NOW), usage);
    const past = { startTime: NOW - 5 * DAY, endTime: NOW + 10 * DAY };
    assert.throws(() => M.changeWindow({ end: '2026-10-15 09:00:00' }, past, NOW), (er) => usage(er) && /推广结束时间不能早于当前时间/.test(er.message));
    assert.equal(M.changeWindow({}, past, NOW).startChanged, false, 'a running plan\'s past start is not re-checked when it is not touched');
});

test('windowText prints Beijing time, and the sentinel as 长期有效; digestOf is an order-free fingerprint of ids', () => {
    assert.equal(M.windowText(Date.parse('2026-10-16T09:05:06+08:00')), '2026-10-16 09:05:06');
    assert.match(M.windowText(M.LONG_TERM_END_MS), /^长期有效/);
    assert.equal(M.windowText(NaN), null);
    assert.equal(M.digestOf([B1, B2]), M.digestOf([B2, B1]));
    assert.notEqual(M.digestOf([B1, B2]), M.digestOf([B1]));
    assert.match(M.digestOf([B1]), /^sha1:[0-9a-f]{10}$/);
    assert.equal(M.digestOf([B1, B2]).includes(B1), false, 'the ids are not in it');
});

// ════════ the bodies, key order as the page builds them ════════

test('create body: group_info {name, distributor_ids, start_time, end_time, plan_type, business_code} then plan_infos [{distributor_rate, item_id}] — the page\'s order, a copy of the arrays', () => {
    const buyerIds = [B1];
    const b = M.createBody({ name: 'N', buyerIds, startMs: NOW, endMs: M.LONG_TERM_END_MS, items: [{ itemId: I1, rate: '12.5' }, { itemId: I2, rate: '10' }] });
    assert.equal(JSON.stringify(b), `{"group_info":{"name":"N","distributor_ids":["${B1}"],"start_time":${NOW},"end_time":32503651200000,"plan_type":3,"business_code":5},"plan_infos":[{"distributor_rate":"12.5","item_id":"${I1}"},{"distributor_rate":"10","item_id":"${I2}"}]}`);
    buyerIds.push(B2);
    assert.equal(b.group_info.distributor_ids.length, 1, 'a copy');
});

test('the other bodies: update_group sends all five fields (end before start, as the page does), stop / delete only the id and the status, the item writes group_id then the rows', () => {
    assert.equal(JSON.stringify(M.updateGroupBody({ groupId: G1, name: 'N', buyerIds: [B1], startMs: 1, endMs: 2 })), `{"group_info":{"name":"N","distributor_ids":["${B1}"],"end_time":2,"start_time":1,"group_id":"${G1}"}}`);
    assert.equal(JSON.stringify(M.updateGroupBody({ groupId: G1, name: null, buyerIds: null, startMs: null, endMs: null })), `{"group_info":{"name":null,"distributor_ids":null,"end_time":null,"start_time":null,"group_id":"${G1}"}}`, 'nulls for the preview');
    assert.equal(JSON.stringify(M.groupStateBody({ groupId: G1, status: 3 })), `{"group_info":{"group_id":"${G1}","plan_status":3}}`);
    assert.equal(JSON.stringify(M.groupStateBody({ groupId: G1, status: 4 })), `{"group_info":{"group_id":"${G1}","plan_status":4}}`);
    assert.equal(JSON.stringify(M.itemsAddBody({ groupId: G1, items: [{ itemId: I1, rate: '5' }] })), `{"group_id":"${G1}","plan_infos":[{"item_id":"${I1}","distributor_rate":"5"}]}`);
    assert.equal(JSON.stringify(M.itemsRateBody({ groupId: G1, rows: [{ rate: '6', planId: P1, itemId: I1 }] })), `{"group_id":"${G1}","plan_infos":[{"distributor_rate":"6","plan_id":"${P1}","item_id":"${I1}"}]}`);
    assert.equal(JSON.stringify(M.itemsRemoveBody({ groupId: G1, rows: [{ planId: P1, itemId: I1 }] })), `{"group_id":"${G1}","plan_infos":[{"plan_id":"${P1}","plan_status":4,"item_id":"${I1}"}]}`);
});

test('the reads are built as the page builds them: the list\'s filters in the page\'s order, the picker with the buyers and the window, the plan list at plan type 3', () => {
    assert.deepEqual(Object.keys(M.groupListQuery({ name: 'a', status: 2, nick: 'n', itemId: I1, page: 2 })), ['target_id', 'name_key_word', 'plan_status', 'nick_key_word', 'limit', 'page']);
    assert.deepEqual(M.groupListQuery({}), { limit: 20, page: 1 }, 'no filter, no key');
    assert.deepEqual(M.groupListQuery({ status: 3 }), { plan_status: 3, limit: 20, page: 1 });
    assert.deepEqual(M.groupQuery(G1), { group_id: G1 });
    assert.deepEqual(M.taskQuery('t1'), { task_id: 't1' });
    assert.deepEqual(M.planListBody({ groupId: G1 }), { group_id: G1, page: 1, limit: 100, plan_type: 3 });
    assert.deepEqual(M.buyersByIdBody([B1]), { user_ids: [B1] });
    assert.deepEqual(M.buyerSearchBody('x'), { query: 'x' });
    const p = M.pickerBody({ keyWord: I1, buyerIds: [B1], startMs: 1, endMs: 2 });
    assert.deepEqual(p, { key_word: I1, page: 1, limit: 50, param: { distributor_ids: [B1], start_time: 1, end_time: 2, plan_type: 3 }, buyable: true });
    assert.equal(M.pickerBody({ keyWord: I1, buyerIds: [B1], startMs: 1, endMs: 2, groupId: G1 }).param.group_id, G1);
});

// ════════ the guard ════════

const post = (path, body) => buildRequest({ site: ark, path, method: 'POST', body });
const CREATE = '/api/edith/distribution/plans/create_group_with_plan';
const UPDATE = '/api/edith/distribution/plans/update_group';
const ADD = '/app_api/edith/distribution/plans/batch_create_plan';
const BATCH = '/app_api/edith/distribution/plans/batch_update_plan';
const goodCreate = () => M.createBody({ name: 'N', buyerIds: [B1], startMs: NOW, endMs: M.LONG_TERM_END_MS, items: [{ itemId: I1, rate: '12.5' }] });

test('the seven registered writes pass the bodies the builders make, and each is its own request: the same path under another id is refused', () => {
    assert.equal(assertWriteRequest(post(CREATE, goodCreate()), 'direct.plan.create').id, 'direct.plan.create');
    assert.equal(assertWriteRequest(post(UPDATE, M.updateGroupBody({ groupId: G1, name: 'N', buyerIds: [B1], startMs: 1, endMs: 2 })), 'direct.plan.group.update').id, 'direct.plan.group.update');
    assert.equal(assertWriteRequest(post(UPDATE, M.groupStateBody({ groupId: G1, status: 3 })), 'direct.plan.group.stop').id, 'direct.plan.group.stop');
    assert.equal(assertWriteRequest(post(UPDATE, M.groupStateBody({ groupId: G1, status: 4 })), 'direct.plan.group.delete').id, 'direct.plan.group.delete');
    assert.equal(assertWriteRequest(post(ADD, M.itemsAddBody({ groupId: G1, items: [{ itemId: I1, rate: '5' }] })), 'direct.plan.items.add').id, 'direct.plan.items.add');
    assert.equal(assertWriteRequest(post(BATCH, M.itemsRateBody({ groupId: G1, rows: [{ rate: '6', planId: P1, itemId: I1 }] })), 'direct.plan.items.rate').id, 'direct.plan.items.rate');
    assert.equal(assertWriteRequest(post(BATCH, M.itemsRemoveBody({ groupId: G1, rows: [{ planId: P1, itemId: I1 }] })), 'direct.plan.items.remove').id, 'direct.plan.items.remove');
    // a stop is not a delete, a rate is not a removal, an update is neither
    assert.throws(() => assertWriteRequest(post(UPDATE, M.groupStateBody({ groupId: G1, status: 4 })), 'direct.plan.group.stop'), (e) => guard(e) && /plan_status must be 3/.test(e.message));
    assert.throws(() => assertWriteRequest(post(UPDATE, M.groupStateBody({ groupId: G1, status: 3 })), 'direct.plan.group.delete'), (e) => guard(e) && /plan_status must be 4/.test(e.message));
    assert.throws(() => assertWriteRequest(post(UPDATE, M.groupStateBody({ groupId: G1, status: 3 })), 'direct.plan.group.update'), guard);
    assert.throws(() => assertWriteRequest(post(UPDATE, M.updateGroupBody({ groupId: G1, name: 'N', buyerIds: [B1], startMs: 1, endMs: 2 })), 'direct.plan.group.stop'), guard);
    assert.throws(() => assertWriteRequest(post(BATCH, M.itemsRemoveBody({ groupId: G1, rows: [{ planId: P1, itemId: I1 }] })), 'direct.plan.items.rate'), guard);
    assert.throws(() => assertWriteRequest(post(BATCH, M.itemsRateBody({ groupId: G1, rows: [{ rate: '6', planId: P1, itemId: I1 }] })), 'direct.plan.items.remove'), guard);
    assert.throws(() => assertWriteRequest(post(ADD, M.itemsAddBody({ groupId: G1, items: [{ itemId: I1, rate: '5' }] })), 'direct.plan.items.rate'), guard, 'another path');
    assert.throws(() => assertWriteRequest(post(CREATE, goodCreate()), 'direct.plan.group.update'), guard);
    assert.throws(() => assertWriteRequest(buildRequest({ site: ark, path: CREATE, method: 'PUT', body: goodCreate() }), 'direct.plan.create'), guard, 'the registered method only');
});

test('every write of the family is a buyer-visible write, was run for real and accepted over HTTP on 2026-10-20 (VALIDATION F68), and every undo points at a registered write', () => {
    for (const id of Object.values(DIRECT_WRITES).filter((w) => w !== 'direct.plan.coupon.create')) {
        const e = writeEntry(id);
        assert.equal(e.risk, 'buyer-visible', id);
        assert.deepEqual(e.live, { date: '2026-10-20', section: '三十五' }, `${id} was run live`);
        assert.deepEqual(e.http, { date: '2026-10-20', section: '三十五' }, `${id} was accepted over HTTP`);
        assert.equal(e.read, 'direct-plans', id);
        assert.equal(typeof e.check, 'function', id);
        assert.ok(e.undo === null || e.undo === 'self' || writeEntry(e.undo), id);
    }
    assert.equal(writeEntry('direct.plan.group.stop').undo, null, 'nothing re-opens a stopped group');
    assert.equal(writeEntry('direct.plan.group.delete').undo, null);
    assert.equal(writeEntry('direct.plan.create').undo, 'direct.plan.group.stop');
    assert.equal(isReadRequest('POST', '/api/edith/distribution/plans/create_group_with_plan', '{}'), false, 'no write path is a registered read');
    assert.equal(isReadRequest('POST', '/api/edith/distribution/plans/update_group', '{}'), false);
    assert.equal(isReadRequest('POST', '/app_api/edith/distribution/plans/batch_create_plan', '{}'), false);
    assert.equal(isReadRequest('POST', '/app_api/edith/distribution/plans/batch_update_plan', '{}'), false);
});

test('create is held to the page\'s body: exact keys, the page\'s limits and messages, no coupon, no lock tag, no selling point, no carriage insurance, no seller identity', () => {
    const bad = (mutate, re, why) => {
        const b = goodCreate();
        mutate(b);
        assert.throws(() => assertWriteRequest(post(CREATE, b), 'direct.plan.create'), (e) => guard(e) && re.test(e.message), why);
    };
    bad((b) => { b.extra = 1; }, /carries extra/, 'a key the page does not send at the top');
    bad((b) => { delete b.plan_infos; }, /lacks plan_infos/, 'no items');
    bad((b) => { b.group_info.sellerId = 'x'; }, /carries sellerId/, 'a seller identity');
    bad((b) => { delete b.group_info.business_code; }, /lacks business_code/, 'no business code');
    bad((b) => { b.group_info.plan_type = 1; }, /plan_type must be 3/, 'another plan type');
    bad((b) => { b.group_info.business_code = 6; }, /business_code must be 5/, 'another business code');
    bad((b) => { b.group_info.name = ''; }, /请填写计划名称/, 'no name');
    bad((b) => { b.group_info.name = '   '; }, /请填写计划名称/, 'a blank name');
    bad((b) => { b.group_info.name = 5; }, /请填写计划名称/, 'a number for the name');
    bad((b) => { b.group_info.name = '字'.repeat(36); }, /计划名称不能超过35个字/, 'a long name');
    bad((b) => { b.group_info.distributor_ids = []; }, /请添加定向买手/, 'no buyer');
    bad((b) => { b.group_info.distributor_ids = [B1, B1]; }, /twice/, 'a buyer twice');
    bad((b) => { b.group_info.distributor_ids = ['x']; }, /24-character user ids/, 'a short id');
    bad((b) => { b.group_info.distributor_ids = Array.from({ length: 201 }, (_, i) => id24('b', i + 1)); }, /最多添加200/, '201 buyers');
    bad((b) => { b.group_info.start_time = '2026-10-16'; }, /epoch milliseconds/, 'a text time');
    bad((b) => { b.group_info.end_time = b.group_info.start_time; }, /start_time must be before end_time/, 'equal times');
    bad((b) => { b.group_info.end_time = b.group_info.start_time - 1; }, /start_time must be before end_time/, 'an end before the start');
    bad((b) => { b.plan_infos = []; }, /请添加商品/, 'no items');
    bad((b) => { b.plan_infos = 'x'; }, /请添加商品/, 'items that are not a list');
    bad((b) => { b.plan_infos[0].coupons = []; }, /carries coupons/, 'a coupon list: not built');
    bad((b) => { b.plan_infos[0].lock_tag = 1; }, /carries lock_tag/, '锁价锁库存: not built');
    bad((b) => { b.plan_infos[0].selling_point = 'x'; }, /carries selling_point/, '口播亮点: not built');
    bad((b) => { b.plan_infos[0].plan_id = P1; }, /carries plan_id/, 'a plan id on a create');
    bad((b) => { b.plan_infos[0].distributor_rate = 12.5; }, /percent text/, 'a number for the rate: the page sends text');
    bad((b) => { b.plan_infos[0].distributor_rate = '0'; }, /above 0/, 'a zero rate');
    bad((b) => { b.plan_infos[0].distributor_rate = '80.1'; }, /at most 80/, 'a rate above 80');
    bad((b) => { b.plan_infos[0].distributor_rate = '12.55'; }, /one decimal/, 'two decimals');
    bad((b) => { b.plan_infos[0].distributor_rate = '012'; }, /percent text/, 'a leading zero');
    bad((b) => { b.plan_infos[0].item_id = 'short'; }, /item id of 24/, 'a short item id');
    bad((b) => { b.plan_infos.push({ ...b.plan_infos[0] }); }, /lists a item_id twice/, 'an item twice');
    bad((b) => { b.plan_infos = Array.from({ length: 81 }, (_, i) => ({ distributor_rate: '5', item_id: id24('i', i + 1) })); }, /at most 80/, '81 items');
    // the edges that are fine
    const edge = goodCreate();
    edge.plan_infos = Array.from({ length: 80 }, (_, i) => ({ distributor_rate: i === 0 ? '80' : '0.5', item_id: id24('i', i + 1) }));
    edge.group_info.name = '字'.repeat(35);
    edge.group_info.distributor_ids = Array.from({ length: 200 }, (_, i) => id24('b', i + 1));
    assert.equal(assertWriteRequest(post(CREATE, edge), 'direct.plan.create').id, 'direct.plan.create', '80 items, 200 buyers, a 35-character name, rates 80 and 0.5');
    for (const nonObject of ['x', '[1]', 'null']) assert.throws(() => assertWriteRequest({ ...post(CREATE, goodCreate()), body: nonObject }, 'direct.plan.create'), guard, nonObject);
});

test('update_group as a save: all five fields, a group id, the same name / buyers / time rules; as a stop or a delete: the group id and the status, nothing else', () => {
    const good = () => M.updateGroupBody({ groupId: G1, name: 'N', buyerIds: [B1], startMs: 1, endMs: 2 });
    const upd = (mutate, re, why, write = 'direct.plan.group.update', make = good) => {
        const b = make();
        mutate(b);
        assert.throws(() => assertWriteRequest(post(UPDATE, b), write), (e) => guard(e) && re.test(e.message), why);
    };
    upd((b) => { b.group_info.name = null; }, /请填写计划名称/, 'a null name (a preview body is never sent)');
    upd((b) => { b.group_info.distributor_ids = null; }, /请添加定向买手/, 'null buyers');
    upd((b) => { b.group_info.end_time = null; }, /epoch milliseconds/, 'a null end');
    upd((b) => { b.group_info.start_time = null; }, /epoch milliseconds/, 'a null start');
    upd((b) => { b.group_info.group_id = 'x'; }, /group id of 24/, 'a short group id');
    upd((b) => { b.group_info.plan_status = 3; }, /carries plan_status/, 'a status inside a save');
    upd((b) => { delete b.group_info.name; }, /lacks name/, 'a partial save: the page sends all five');
    upd((b) => { b.group_info.end_time = 1; }, /start_time must be before end_time/, 'an end not after the start');
    upd((b) => { b.other = 1; }, /carries other/, 'a key the page does not send');
    const state = (status) => () => M.groupStateBody({ groupId: G1, status });
    upd((b) => { b.group_info.name = 'x'; }, /carries name/, 'a name inside a stop', 'direct.plan.group.stop', state(3));
    upd((b) => { b.group_info.group_id = 'x'; }, /group id of 24/, 'a bad id in a stop', 'direct.plan.group.stop', state(3));
    upd((b) => { b.group_info.plan_status = 5; }, /plan_status must be 3/, 'the 已关闭 status is not sent by any page action', 'direct.plan.group.stop', state(3));
    upd((b) => { b.group_info.plan_status = '3'; }, /plan_status must be 3/, 'a text status', 'direct.plan.group.stop', state(3));
    upd((b) => { b.group_info.plan_status = 2; }, /plan_status must be 4/, 'a re-open is not a delete', 'direct.plan.group.delete', state(4));
    upd((b) => { delete b.group_info.plan_status; }, /lacks plan_status/, 'no status', 'direct.plan.group.delete', state(4));
});

test('the item writes: group id and rows only; an add carries item_id + a rate, a rate edit plan_id + item_id + a rate, a removal plan_id + plan_status 4 + item_id — nothing else, nothing twice', () => {
    const rate = () => M.itemsRateBody({ groupId: G1, rows: [{ rate: '6', planId: P1, itemId: I1 }] });
    const remove = () => M.itemsRemoveBody({ groupId: G1, rows: [{ planId: P1, itemId: I1 }] });
    const add = () => M.itemsAddBody({ groupId: G1, items: [{ itemId: I1, rate: '5' }] });
    const t = (path, write, make, mutate, re, why) => {
        const b = make();
        mutate(b);
        assert.throws(() => assertWriteRequest(post(path, b), write), (e) => guard(e) && re.test(e.message), why);
    };
    t(ADD, 'direct.plan.items.add', add, (b) => { b.plan_infos[0].plan_id = P1; }, /carries plan_id/, 'a plan id in an add');
    t(ADD, 'direct.plan.items.add', add, (b) => { b.plan_infos[0].coupons = []; }, /carries coupons/, 'a coupon in an add');
    t(ADD, 'direct.plan.items.add', add, (b) => { b.plan_infos[0].distributor_rate = '0'; }, /above 0/, 'the page\'s default lowest rate of 0 is never sent');
    t(ADD, 'direct.plan.items.add', add, (b) => { delete b.group_id; }, /lacks group_id/, 'no group');
    t(ADD, 'direct.plan.items.add', add, (b) => { b.group_id = 'x'; }, /group id of 24/, 'a bad group');
    t(ADD, 'direct.plan.items.add', add, (b) => { b.plan_infos.push({ ...b.plan_infos[0] }); }, /twice/, 'an item twice');
    t(ADD, 'direct.plan.items.add', add, (b) => { b.plan_infos = Array.from({ length: 81 }, (_, i) => ({ item_id: id24('i', i + 1), distributor_rate: '5' })); }, /at most 80/, '81 items');
    t(BATCH, 'direct.plan.items.rate', rate, (b) => { b.plan_infos[0].selling_point = 'x'; }, /carries selling_point/, '口播亮点 in a rate edit');
    t(BATCH, 'direct.plan.items.rate', rate, (b) => { b.plan_infos[0].plan_status = 4; }, /carries plan_status/, 'a removal inside a rate edit');
    t(BATCH, 'direct.plan.items.rate', rate, (b) => { b.plan_infos[0].lock_tag = 1; }, /carries lock_tag/, 'a lock inside a rate edit');
    t(BATCH, 'direct.plan.items.rate', rate, (b) => { b.plan_infos[0].plan_id = null; }, /plan id of 24/, 'a null plan id (the preview): never sent');
    t(BATCH, 'direct.plan.items.rate', rate, (b) => { b.plan_infos[0].distributor_rate = 6; }, /percent text/, 'a number for the rate');
    t(BATCH, 'direct.plan.items.rate', rate, (b) => { b.plan_infos.push({ ...b.plan_infos[0] }); }, /twice/, 'a plan twice');
    t(BATCH, 'direct.plan.items.remove', remove, (b) => { b.plan_infos[0].plan_status = 3; }, /plan_status must be 4/, 'another status');
    t(BATCH, 'direct.plan.items.remove', remove, (b) => { b.plan_infos[0].distributor_rate = '5'; }, /carries distributor_rate/, 'a rate inside a removal');
    t(BATCH, 'direct.plan.items.remove', remove, (b) => { b.plan_infos[0].plan_id = null; }, /plan id of 24/, 'a null plan id (the preview): never sent');
    t(BATCH, 'direct.plan.items.remove', remove, (b) => { b.plan_infos = []; }, /请添加商品/, 'nothing to remove');
});

// ════════ the answers (live 2026-10-16, invented values) ════════

const buyerRow = (id = B1) => ({ user_id: id, nick_name: 'NICK-MARKER', avatar: 'https://avatar.invalid/x.png' });
const groupRow = (over = {}) => ({
    all_item_num: 2, group_id: G1, name: '计划甲', start_time: NOW, end_time: M.LONG_TERM_END_MS, part_item_infos: [{ item_id: I1, name: '商品甲' }, { item_id: I2, name: '商品乙' }],
    invite_code: 'INVITE000001', create_user_id: '', distrbutor_infos: [buyerRow()], status: 2, ...over,
});
const header = (over = {}) => ({ status: 2, plan_type: 3, group_id: G1, name: '计划甲', distrbutor_infos: [buyerRow()], start_time: NOW, end_time: M.LONG_TERM_END_MS, invite_code: 'INVITE000001', ...over });
const planRow = (over = {}) => ({
    history_online: false, coupons: [], seller_point: '', target_id: I1, target_type: 1, end_time: M.LONG_TERM_END_MS, business_code: 5, group_id: G1, status: 2, seller_id: 'SELLER-MARKER',
    item_info: { buyable: true, stock: 9, buyer_hot_sale: false, trending_product: false, name: '商品甲', image: 'https://img.invalid/a.png', category_ids: [id24('c', 1)], carriage_insurance: false, price_min: '19.90', price_max: '19.90', channel_item: false, potential_item: false, item_id: I1 },
    plan_id: P1, plan_type: 3, rate: '1250', start_time: NOW, percent_rate: '12.5', ...over,
});

test('readGroupList / readGroupRow: the rows as the list answers them; the buyers\' avatars are dropped and their nicknames stay only in memory; unknown fields are listed by name', () => {
    const l = M.readGroupList({ total: 1, plan_group_infos: [groupRow({ seller_id: 'SELLER-MARKER', extra_field: 1 })] });
    assert.equal(l.total, 1);
    const g = l.rows[0];
    assert.deepEqual([g.groupId, g.name, g.status, g.statusLabel, g.startTime, g.endTime, g.longTerm, g.buyerCount, g.itemCount], [G1, '计划甲', 2, '推广中', NOW, M.LONG_TERM_END_MS, true, 1, 2]);
    assert.deepEqual(g.buyerIds, [B1]);
    assert.deepEqual(g.itemsShown, [{ itemId: I1, name: '商品甲' }, { itemId: I2, name: '商品乙' }]);
    assert.equal(g.inviteCode, 'INVITE000001');
    assert.equal(g.byAgent, false);
    assert.deepEqual(l.otherFields, ['extra_field', 'seller_id'], 'by name only');
    assert.equal(JSON.stringify(l.rows).includes('avatar'), false, 'no avatar');
    assert.equal(JSON.stringify(l.rows).includes('SELLER-MARKER'), false, 'no seller id');
    assert.equal(M.readGroupRow(groupRow({ create_user_id: 'AGENT1' })).byAgent, true);
    assert.equal(M.readGroupRow(groupRow({ end_time: NOW + DAY })).longTerm, false);
    assert.equal(M.readGroupRow(groupRow({ lock_status: 1 })).lockStatus, 1);
    assert.equal(M.readGroupRow(groupRow()).lockStatus, null, 'no lock status is not a status');
    assert.equal(M.readGroupRow(groupRow({ status: 7 })).statusName, null, 'a status the page has no word for stays a number');
    const noBuyers = groupRow();
    delete noBuyers.distrbutor_infos;
    assert.deepEqual([M.readGroupRow(noBuyers).buyerIds, M.readGroupRow(noBuyers).buyerCount], [null, null]);
    assert.deepEqual(M.readGroupList({ total: 0, plan_group_infos: [] }).rows, [], 'the list is present as [] for a total of 0 (seen)');
    assert.deepEqual(M.readGroupList({ total: 0 }).rows, [], 'and may be left out only next to a total of 0');
});

test('readGroupList / readGroupHeader refuse a changed answer: no total, no list next to a total, a row without its id / name / status / times, a buyer without an id', () => {
    for (const bad of [null, [], 'x', {}, { total: '1', plan_group_infos: [] }, { total: -1, plan_group_infos: [] }, { total: 1 }, { total: 1, plan_group_infos: {} },
        { total: 1, plan_group_infos: [null] }, { total: 1, plan_group_infos: [groupRow({ group_id: 'x' })] }, { total: 1, plan_group_infos: [groupRow({ name: 5 })] },
        { total: 1, plan_group_infos: [groupRow({ status: '2' })] }, { total: 1, plan_group_infos: [groupRow({ start_time: '2026' })] }, { total: 1, plan_group_infos: [groupRow({ end_time: -1 })] },
        { total: 1, plan_group_infos: [groupRow({ distrbutor_infos: 'x' })] }, { total: 1, plan_group_infos: [groupRow({ distrbutor_infos: [{ nick_name: 'a' }] })] },
        { total: 1, plan_group_infos: [groupRow({ part_item_infos: [{ name: 'a' }] })] }]) {
        assert.throws(() => M.readGroupList(bad), mismatch, JSON.stringify(bad)?.slice(0, 80));
    }
    const h = M.readGroupHeader({ plan_group_info: header() });
    assert.deepEqual([h.found, h.group.groupId, h.group.planType, h.group.itemCount], [true, G1, 3, null], 'the header carries no item count');
    assert.deepEqual(M.readGroupHeader(null), { found: false, group: null, raw: null }, 'the platform\'s null is "no such group"');
    for (const bad of [{}, { plan_group_info: null }, { plan_group_info: [] }, 'x', []]) assert.throws(() => M.readGroupHeader(bad), mismatch, JSON.stringify(bad));
});

test('a plan row of a product the platform has deleted (no item_info) is read with the page\'s fallback, target_id, and marked; a row with neither is a changed answer; a row carries the group it belongs to', () => {
    const gone = M.readPlanRow(planRow({ item_info: null }));
    assert.deepEqual([gone.itemId, gone.itemInfoMissing, gone.itemName, gone.buyable], [I1, true, null, null]);
    assert.deepEqual([M.readPlanRow(planRow({ item_info: { item_id: 'x' } })).itemId, M.readPlanRow(planRow({ item_info: {} })).itemInfoMissing], [I1, true]);
    assert.throws(() => M.readPlanRow(planRow({ item_info: null, target_id: 'x' })), mismatch);
    assert.throws(() => M.readPlanRow(planRow({ item_info: { item_id: 'x' }, target_id: undefined })), mismatch);
    const ok = M.readPlanRow(planRow());
    assert.deepEqual([ok.itemInfoMissing, ok.groupId], [false, G1]);
    assert.equal(M.readPlanRow(planRow({ group_id: undefined })).groupId, null, 'the reader says what the row carries; the shared read decides what to do with it');
});

test('the group\'s own buyer list (R4): its total and the user ids of the page, strictly; the same state is the same state in any row order; an edited window may not start before today', () => {
    assert.deepEqual(M.readGroupBuyers({ total: 2, distributor_infos: [{ user_id: B1, nick_name: 'x', avatar: 'y', fans_count: 1 }, { user_id: B2 }] }), { total: 2, ids: [B1, B2] });
    assert.deepEqual(M.readGroupBuyers({ total: 0 }), { total: 0, ids: [] });
    for (const bad of [null, [], {}, { total: 1 }, { total: 1, distributor_infos: [{}] }, { total: 1, distributor_infos: [{ user_id: 'x' }] }, { total: 1.5, distributor_infos: [] }, { total: -1, distributor_infos: [] }]) {
        assert.throws(() => M.readGroupBuyers(bad), mismatch, JSON.stringify(bad)?.slice(0, 70));
    }
    assert.deepEqual(M.groupBuyersQuery(G1), { group_id: G1, page: 1, limit: 20 });
    assert.equal(M.DIRECT_PATHS.groupBuyers, '/api/edith/distribution/plans/query_plan_group_distributor_list');
    assert.equal(M.sameState({ a: 1, 'rate:x': 2, itemIds: [I1, I2] }, { itemIds: [I1, I2], 'rate:x': 2, a: 1 }), true, 'the order of the keys (the rows) is not a difference');
    assert.equal(M.sameState({ itemIds: [I1, I2] }, { itemIds: [I2, I1] }), false, 'the item list is sorted by observedState; a list in another order is a different list');
    assert.equal(M.sameState({ a: 1 }, { a: 2 }), false);
    assert.equal(M.sameState({ a: 1 }, { a: 1, b: 1 }), false);
    const current = { startTime: Date.parse('2026-10-20T09:00:00+08:00'), endTime: M.LONG_TERM_END_MS };
    assert.throws(() => M.changeWindow({ start: '2020-01-01' }, current, NOW), (e) => usage(e) && /--start is before today/.test(e.message));
    assert.equal(M.changeWindow({ start: '2026-10-16' }, current, NOW).startChanged, true, 'today is not before today');
    assert.equal(M.changeWindow({ end: '2026-12-31' }, { startTime: Date.parse('2026-10-01T09:00:00+08:00'), endTime: M.LONG_TERM_END_MS }, NOW).startChanged, false, 'a start that stays is not judged');
});

test('readPlanList / readPlanRow: rate is basis points as text, percent_rate the one-decimal text; a pair that disagrees is a problem, not a silent pick; the inner verdict is the platform\'s word', () => {
    const l = M.readPlanList({ result: { success: true }, total: 1, plan_infos: [planRow({ coupons: [{ template_id: 'x' }], seller_point: '亮点', item_has_contract: true, lock_status: 5 })] });
    const p = l.rows[0];
    assert.deepEqual([p.planId, p.itemId, p.rateBp, p.percentRate, p.status, p.lockStatus, p.couponCount, p.hasSellingPoint, p.hasContract, p.businessCode, p.planType, p.buyable], [P1, I1, 1250, '12.5', 2, 5, 1, true, true, 5, 3, true]);
    assert.deepEqual([l.total, l.problems, l.otherFields], [1, [], []], 'the seller id is a field the reader knows and never returns');
    assert.equal(JSON.stringify(l.rows).includes('SELLER-MARKER'), false, 'no seller id in the reading');
    assert.equal(M.readPlanRow(planRow({ rate: 1250 })).rateBp, 1250, 'a number of basis points is read too');
    assert.equal(M.readPlanRow(planRow({ percent_rate: undefined })).percentRate, null, 'percent_rate may be absent');
    assert.equal(M.readPlanRow(planRow({ rate: '1300' })).problems.length, 1, 'rate 1300 against percent_rate 12.5');
    assert.match(M.readPlanRow(planRow({ rate: '1300' })).problems[0], /disagree/);
    assert.equal(M.readPlanRow(planRow({ status: 4 })).statusName, 'Deleted');
    assert.equal(M.readPlanRow(planRow({ coupons: undefined })).couponCount, null);
    assert.deepEqual(M.readPlanList({ result: { success: true }, total: 0, plan_infos: [] }).rows, [], 'an unknown or empty group (seen)');
    assert.deepEqual(M.readPlanList({ result: { success: true }, total: 0 }).rows, []);
    assert.throws(() => M.readPlanList({ result: { success: false, message: '没有权限' }, total: 0, plan_infos: [] }), (e) => e.code === 'PLATFORM_ERROR' && /没有权限/.test(e.message), 'result.success false is a no');
    assert.throws(() => M.readPlanList({ result: { success: 'yes' }, total: 0, plan_infos: [] }), mismatch);
    assert.throws(() => M.readPlanList({ result: {}, total: 0, plan_infos: [] }), mismatch);
    for (const bad of [null, {}, { total: 1 }, { total: 1, plan_infos: [null] }, { total: 1, plan_infos: [planRow({ plan_id: 'x' })] }, { total: 1, plan_infos: [planRow({ status: '2' })] }, { total: 1, plan_infos: [planRow({ rate: 'abc' })] },
        { total: 1, plan_infos: [planRow({ rate: '-5' })] }, { total: 1, plan_infos: [planRow({ rate: undefined })] }, { total: 1, plan_infos: [planRow({ percent_rate: '12.55' })] },
        { total: 1, plan_infos: [planRow({ percent_rate: 12.5 })] }]) {
        assert.throws(() => M.readPlanList(bad), mismatch, JSON.stringify(bad)?.slice(0, 90));
    }
});

test('readTask: null is "no such task"; status 0..5 with the page\'s texts and counts; the failure file\'s link is only said to be there', () => {
    assert.deepEqual(M.readTask(null), { found: false });
    const t = M.readTask({ result: { status: 3, doing_content: { alter_msg: '处理中' }, result_content: { result_msg: '部分成功', total: 5, failed_count: 2, failed_file_url: 'https://signed.invalid/f?sig=SECRET', failed_file_error_msg: '' } } });
    assert.deepEqual(t, { found: true, status: 3, statusName: 'PART_SUCCESS', running: false, doingText: '处理中', resultText: '部分成功', total: 5, failedCount: 2, failedFile: true, failedFileError: null });
    assert.equal(JSON.stringify(t).includes('SECRET'), false, 'the signed link is not kept');
    assert.deepEqual([0, 1].map((s) => M.readTask({ result: { status: s } }).running), [true, true]);
    assert.deepEqual([2, 3, 4, 5].map((s) => M.readTask({ result: { status: s } }).running), [false, false, false, false]);
    assert.equal(M.readTask({ result: { status: 2 } }).total, null, 'a count not given is null, not 0');
    for (const bad of [{}, { result: null }, { result: {} }, { result: { status: 6 } }, { result: { status: '2' } }, { result: { status: 2.5 } }, 'x', []]) assert.throws(() => M.readTask(bad), mismatch, JSON.stringify(bad));
});

test('taskIdOf: task_id (the wire) or taskId, text or a positive whole number; anything else is no task id', () => {
    assert.equal(M.taskIdOf({ task_id: 'T1' }), 'T1');
    assert.equal(M.taskIdOf({ taskId: 'T2' }), 'T2');
    assert.equal(M.taskIdOf({ task_id: 77 }), '77');
    for (const bad of [null, undefined, [], {}, { task_id: '' }, { task_id: 0 }, { task_id: -1 }, { task_id: 1.5 }, { task_id: {} }, 'T1']) assert.equal(M.taskIdOf(bad), null, JSON.stringify(bad));
});

test('the buyer reads: distributors/list is an array whose rows need a user id, an unknown id is just not in it; the search\'s refusal is the one seen, byte for byte', () => {
    const rows = M.readBuyerRows([buyerRow(B1), { ...buyerRow(B2), fan_cnt: 5 }]);
    assert.deepEqual(rows.map((r) => r.userId), [B1, B2]);
    assert.deepEqual(rows[1].fields, ['avatar', 'fan_cnt', 'nick_name', 'user_id'], 'key names only');
    assert.equal(JSON.stringify(rows).includes('NICK-MARKER'), false);
    assert.deepEqual(M.readBuyerRows([]), []);
    for (const bad of [null, {}, 'x', [null], [{ nick_name: 'a' }], [{ user_id: 'x' }]]) assert.throws(() => M.readBuyerRows(bad), mismatch, JSON.stringify(bad));
    assert.deepEqual(M.missingBuyers([B1, B2], rows.slice(0, 1)), [B2]);
    assert.deepEqual(M.missingBuyers([B1], rows), []);
    assert.deepEqual(M.BUYER_SEARCH_REFUSAL, { code: 50070001, message: '未找到该主播，请检查姓名是否正确', httpStatus: 200 });
});

test('readPickerPage / pickerVerdict: a row with no validate_info is selectable, validate_mode 2 is not (with the platform\'s words), a row the picker does not return is not', () => {
    const row = (over = {}) => ({ name: '商品甲', potential_item: false, buyer_hot_sale: false, price_min: '19.90', item_id: I1, image: 'x', buyable: true, price_max: '19.90', channel_item: false, trending_product: false, target_type: 1, category_ids: [], carriage_insurance: false, stock: 3, buyer_match_info: { main_purchasing_crows: [], match_buyer: false }, ...over });
    const page = M.readPickerPage({ result: { success: true }, total: 3, item_infos: [row(), row({ item_id: I2, validate_info: { validate_mode: 2, long_msgs: ['类目不支持定向计划'], short_msgs: ['不可选'] } }), row({ item_id: id24('i', 3), buyable: false })] });
    assert.equal(page.total, 3);
    assert.deepEqual(M.pickerVerdict(I1, page.rows), { ok: true, warnings: [] });
    const no = M.pickerVerdict(I2, page.rows);
    assert.equal(no.ok, false);
    assert.match(no.why, /validate_mode 2.*类目不支持定向计划.*不可选/);
    assert.deepEqual(M.pickerVerdict(id24('i', 3), page.rows), { ok: false, why: '该商品未上架' });
    assert.match(M.pickerVerdict(id24('i', 9), page.rows).why, /does not offer it/);
    assert.deepEqual(M.pickerVerdict(I1, M.readPickerPage({ result: { success: true }, total: 1, item_infos: [row({ validate_info: { validate_mode: 1, short_msgs: ['提示'] } })] }).rows), { ok: true, warnings: ['提示'] }, 'another mode is selectable; its words are shown');
    assert.deepEqual(M.readPickerPage({ result: { success: true }, total: 0 }).rows, []);
    for (const bad of [null, {}, { total: 1 }, { total: 1, item_infos: [{}] }, { total: 1, item_infos: [row({ item_id: 'x' })] }, { total: 1, item_infos: [row({ validate_info: {} })] }, { total: 1, item_infos: [row({ validate_info: 'x' })] }]) {
        assert.throws(() => M.readPickerPage(bad), mismatch, JSON.stringify(bad)?.slice(0, 80));
    }
    assert.throws(() => M.readPickerPage({ result: { success: false }, total: 0, item_infos: [] }), (e) => e.code === 'PLATFORM_ERROR');
});

// ════════ the task, followed with reads only ════════

const running = { result: { status: 1 } };
const done = (status = 2, extra = {}) => ({ result: { status, result_content: extra } });

test('followTask waits one interval before each read (as the page does), stops at a status that is not 0 / 1, and reports what it read', async () => {
    const sleeps = [];
    const reads = [];
    const seq = [running, running, done(2)];
    const f = await M.followTask({ readTask: async (id) => { reads.push(id); return seq.shift(); }, taskId: 'T1', sleep: async (ms) => { sleeps.push(ms); } });
    assert.deepEqual([f.settled, f.polls, f.task.statusName, reads, sleeps], [true, 3, 'ALL_SUCCESS', ['T1', 'T1', 'T1'], [1000, 1000, 1000]]);
    const never = await M.followTask({ readTask: async () => running, taskId: 'T', sleep: async () => {}, maxPolls: 4 });
    assert.deepEqual([never.settled, never.polls, never.task.statusName], [false, 4, 'EXECUTING']);
    const gone = await M.followTask({ readTask: async () => null, taskId: 'T', sleep: async () => {}, maxPolls: 90 });
    assert.deepEqual([gone.settled, gone.polls, gone.task.found], [false, 10, false], 'a task the platform knows nothing about ends the wait after ten reads');
    const flicker = [null, null, running, done(3, { total: 4, failed_count: 1 })];
    const f2 = await M.followTask({ readTask: async () => flicker.shift(), taskId: 'T', sleep: async () => {} });
    assert.deepEqual([f2.settled, f2.task.statusName, f2.task.failedCount], [true, 'PART_SUCCESS', 1], 'a task that shows up after a miss is followed');
    await assert.rejects(() => M.followTask({ readTask: async () => ({ result: { status: 9 } }), taskId: 'T', sleep: async () => {} }), mismatch);
});

test('taskVerdict: a finished task is quiet, a part-done one and a timed-out one are notes, a failed one is the platform\'s refusal with its words, the rest are notes', () => {
    const f = (t, over = {}) => ({ task: t, polls: 3, settled: true, ...over });
    assert.deepEqual(M.taskVerdict(f(M.readTask(done(2)))), { refused: null, notes: [] });
    const part = M.taskVerdict(f(M.readTask(done(3, { total: 5, failed_count: 2, result_msg: '2个商品失败', failed_file_url: 'https://x.invalid/f' }))));
    assert.equal(part.refused, null);
    assert.match(part.notes[0], /PART_SUCCESS \(2 of 5 failed\): 2个商品失败.*failure file.*exists in part/);
    const fail = M.taskVerdict(f(M.readTask(done(4, { result_msg: '商品不可选' }))));
    assert.equal(fail.refused, 'the task finished FAIL: 商品不可选');
    const timeout = M.taskVerdict(f(M.readTask(done(5, { result_msg: '超时' }))));
    assert.equal(timeout.refused, null, 'a timeout is not the platform\'s no: it does not say nothing was made');
    assert.match(timeout.notes[0], /the task finished TIME_OUT: 超时 — whether the plan was made or changed is not known; it is not sent again, read it back later/);
    assert.match(M.taskVerdict(f(M.readTask(running), { settled: false })).notes[0], /still EXECUTING after 3 reads.*not sent again/);
    assert.match(M.taskVerdict(f({ found: false })).notes[0], /no task for the id/);
    assert.match(M.taskVerdict(null).notes[0], /not followed/);
});

// ════════ what the page refuses on an existing group, and the read-back judgement ════════

const grp = (over = {}) => M.readGroupRow(groupRow(over));

test('the page\'s own refusals on a group: edit only 待开始 / 推广中; a locked group\'s buyers and start cannot change and its end only moves later; stop not while locked; delete only 已结束 / 已关闭; a locked item stays', () => {
    assert.equal(M.editConflict(grp({ status: 1 })), null);
    assert.equal(M.editConflict(grp({ status: 2 })), null);
    for (const s of [3, 4, 5]) assert.match(M.editConflict(grp({ status: s })), /编辑计划 only for 待开始 and 推广中/, String(s));
    const locked = grp({ lock_status: 1 });
    assert.match(M.lockedHeaderConflict(locked, { buyersChanged: true, startChanged: false, endMs: locked.endTime }), /buyers cannot be edited/);
    assert.match(M.lockedHeaderConflict(locked, { buyersChanged: false, startChanged: true, endMs: locked.endTime }), /start time cannot be edited/);
    assert.match(M.lockedHeaderConflict(grp({ lock_status: 2, end_time: NOW + DAY }), { buyersChanged: false, startChanged: false, endMs: NOW }), /end time can only move later/);
    assert.equal(M.lockedHeaderConflict(grp({ lock_status: 2, end_time: NOW + DAY }), { buyersChanged: false, startChanged: false, endMs: NOW + 2 * DAY }), null, 'later is allowed');
    assert.equal(M.lockedHeaderConflict(grp(), { buyersChanged: true, startChanged: true, endMs: 1 }), null, 'no lock status, no lock rule');
    assert.equal(M.lockedHeaderConflict(grp({ lock_status: 3 }), { buyersChanged: true, startChanged: true, endMs: 1 }), null, 'NON_LOCKABLE is not locked');
    assert.equal(M.stopConflict(grp({ status: 1 })), null);
    assert.equal(M.stopConflict(grp({ status: 2 })), null);
    assert.equal(M.stopConflict(grp({ status: 2, lock_status: 2 })), null, 'the page disables 终止 only while LOCKING');
    assert.match(M.stopConflict(grp({ status: 2, lock_status: 1 })), /锁价锁库存/);
    for (const s of [3, 4, 5]) assert.match(M.stopConflict(grp({ status: s })), /终止 only for 待开始 and 推广中/, String(s));
    assert.equal(M.deleteConflict(grp({ status: 3 })), null);
    assert.equal(M.deleteConflict(grp({ status: 5 })), null);
    assert.match(M.deleteConflict(grp({ status: 2 })), /删除 only for 已结束 and 已关闭.*stop it first/);
    assert.match(M.deleteConflict(grp({ status: 1 })), /stop it first/);
    assert.doesNotMatch(M.deleteConflict(grp({ status: 4 })), /stop it first/);
    assert.deepEqual([1, 2, 5].map((s) => M.itemLocked({ lockStatus: s })), [true, true, true]);
    assert.deepEqual([null, 3, 4].map((s) => M.itemLocked({ lockStatus: s })), [false, false, false]);
});

test('observedState reads the header and the live item rows into the terms of what was asked; a removed row (status 4) is absent; buyers by count and digest; a mixed business code says so', () => {
    const g = grp({ distrbutor_infos: [buyerRow(B1), buyerRow(B2)] });
    const plans = [M.readPlanRow(planRow()), M.readPlanRow(planRow({ plan_id: id24('p', 2), item_info: { ...planRow().item_info, item_id: I2 }, rate: '800', percent_rate: '8.0' })),
        M.readPlanRow(planRow({ plan_id: id24('p', 3), item_info: { ...planRow().item_info, item_id: id24('i', 3) }, status: 4 }))];
    const o = M.observedState({ group: g, plans, wantItems: [I1, id24('i', 3), id24('i', 9)] });
    assert.deepEqual(o, {
        name: '计划甲', buyerCount: 2, buyersDigest: M.digestOf([B1, B2]), startTime: NOW, endTime: M.LONG_TERM_END_MS, status: 2,
        itemIds: [I1, I2], businessCode: 5, [`rate:${I1}`]: 1250, [`rate:${I2}`]: 800, [`item:${I1}`]: 'present', [`item:${id24('i', 3)}`]: 'absent', [`item:${id24('i', 9)}`]: 'absent',
    });
    assert.equal('planType' in o, false, 'no plan type when the row does not say');
    assert.equal(o.itemIds.includes(id24('i', 3)), false, 'a removed row is not a live item');
    assert.equal(M.observedState({ group: M.readGroupRow(header()), plans: [] }).planType, 3);
    const mixed = M.observedState({ plans: [M.readPlanRow(planRow()), M.readPlanRow(planRow({ plan_id: id24('p', 2), item_info: { ...planRow().item_info, item_id: I2 }, business_code: 4 }))] });
    assert.equal(mixed.businessCode, 'mixed');
    const unknown = M.observedState({ plans: [M.readPlanRow(planRow({ business_code: undefined }))] });
    assert.equal('businessCode' in unknown, false, 'a code the row does not give is not guessed');
    assert.deepEqual(M.observedState({}), {});
    const noBuyers = grp();
    delete noBuyers.buyerIds;
    assert.equal('buyerCount' in M.observedState({ group: { ...noBuyers, buyerIds: null } }), false, 'a group that does not list its buyers has none to compare');
});

test('requestedForCreate speaks the same terms as observedState: a faithful read-back matches field by field, a wrong rate or an extra item does not', () => {
    const items = [{ itemId: I1, rate: '12.5' }, { itemId: I2, rate: '8' }];
    const want = M.requestedForCreate({ name: '计划甲', buyerIds: [B1], startMs: NOW, endMs: M.LONG_TERM_END_MS, items });
    assert.deepEqual(want, {
        name: '计划甲', planType: 3, buyerCount: 1, buyersDigest: M.digestOf([B1]), startTime: NOW, endTime: M.LONG_TERM_END_MS, itemIds: [I1, I2], businessCode: 5, [`rate:${I1}`]: 1250, [`rate:${I2}`]: 800,
    });
    const plans = [M.readPlanRow(planRow()), M.readPlanRow(planRow({ plan_id: id24('p', 2), item_info: { ...planRow().item_info, item_id: I2 }, rate: '800', percent_rate: '8.0' }))];
    const same = M.observedState({ group: M.readGroupRow(header()), plans });
    for (const [k, v] of Object.entries(want)) assert.deepEqual(same[k], v, k);
    const wrongRate = M.observedState({ group: M.readGroupRow(header()), plans: [plans[0], { ...plans[1], rateBp: 900 }] });
    assert.notEqual(wrongRate[`rate:${I2}`], want[`rate:${I2}`]);
    const extra = M.observedState({ group: M.readGroupRow(header()), plans: [...plans, M.readPlanRow(planRow({ plan_id: id24('p', 3), item_info: { ...planRow().item_info, item_id: id24('i', 3) } }))] });
    assert.notDeepEqual(extra.itemIds, want.itemIds);
});

// ════════ edges the mutation run found untested ════════

test('the status enums are the page\'s: the English names of a group\'s and a lock\'s statuses', () => {
    assert.deepEqual(M.GROUP_STATUS, { 1: 'Ready', 2: 'Doing', 3: 'Finished', 4: 'Deleted', 5: 'Paused' });
    assert.deepEqual(M.LOCK_STATUS, { 1: 'LOCKING', 2: 'PRE_LOCKING', 3: 'NON_LOCKABLE', 4: 'LOCKABLE', 5: 'LOCKED_OVER' });
});

test('a count, a status and a time must be whole numbers: a fraction is a changed answer; a time of 0 is a time; a rate of 0 basis points is read, one with a space in it is not', () => {
    assert.throws(() => M.readGroupList({ total: 1.5, plan_group_infos: [] }), mismatch);
    assert.throws(() => M.readGroupRow(groupRow({ status: 2.5 })), mismatch);
    assert.throws(() => M.readGroupRow(groupRow({ start_time: 1.5 })), mismatch);
    assert.throws(() => M.readGroupRow(groupRow({ start_time: -1 })), mismatch);
    assert.equal(M.readGroupRow(groupRow({ start_time: 0 })).startTime, 0);
    assert.equal(M.readGroupRow(groupRow({ end_time: 0 })).endTime, 0);
    assert.equal(M.readPlanRow(planRow({ rate: '0', percent_rate: '0.0' })).rateBp, 0);
    assert.throws(() => M.readPlanRow(planRow({ rate: ' 1250' })), mismatch);
    assert.throws(() => M.readPlanRow(planRow({ rate: '0x10' })), mismatch);
});

test('the readers keep what they promise: a buyer\'s nickname in memory, an item\'s name on a plan row and on a picker row, the business code of a single live row', () => {
    const g = M.readGroupRow(groupRow({ distrbutor_infos: [buyerRow(B1), { ...buyerRow(B2), nick_name: undefined }] }));
    assert.deepEqual(g.buyerNicks, ['NICK-MARKER', '']);
    assert.equal(M.readPlanRow(planRow()).itemName, '商品甲');
    assert.equal(M.readPlanRow(planRow({ item_info: { ...planRow().item_info, name: 5 } })).itemName, null);
    const pick = M.readPickerPage({ result: { success: true }, total: 1, item_infos: [{ name: '商品甲', item_id: I1, buyable: true, price_min: '1', price_max: '1', stock: 1, target_type: 1 }] });
    assert.equal(pick.rows[0].name, '商品甲');
    assert.equal(M.readPickerPage({ result: { success: true }, total: 1, item_infos: [{ name: 5, item_id: I1, buyable: true }] }).rows[0].name, null);
    assert.equal(M.observedState({ plans: [M.readPlanRow(planRow())] }).businessCode, 5, 'one live row gives its code');
    assert.equal('businessCode' in M.observedState({ plans: [M.readPlanRow(planRow({ status: 4 }))] }), false, 'a removed row gives none');
});

test('an answer without a verdict is read as it is; one whose success is false is the platform\'s word, and says so', () => {
    assert.equal(M.readPlanList({ total: 0 }).rows.length, 0, 'no result object, nothing to refuse');
    try { M.readPlanList({ result: { success: false, message: '没有权限' }, total: 0, plan_infos: [] }); assert.fail('should throw'); } catch (e) { assert.equal(e.platformStated, true); }
});

test('the window, the edges: an end exactly now is allowed, the same moment twice is not, a day that does not exist and a text that is no time are named, --long-term is alone', () => {
    const day = (text) => M.parseWindow({ start: '2026-10-16 00:00:00', end: text }, NOW);
    assert.equal(day('2026-10-16 09:00:00').endMs, NOW, 'an end exactly now is not before now');
    assert.throws(() => day('2026-10-16 08:59:59'), (e) => usage(e) && /推广结束时间不能早于当前时间/.test(e.message));
    assert.throws(() => M.parseWindow({ start: '2026-10-16 10:00:00', end: '2026-10-16 10:00:00' }, NOW), (e) => usage(e) && /不能相同/.test(e.message));
    assert.throws(() => M.parseWindow({ start: '2026-10-17', end: '2026-02-30' }, NOW), (e) => usage(e) && /is not a day that exists/.test(e.message));
    assert.throws(() => M.parseWindow({ start: 'tomorrow', end: '2026-10-20' }, NOW), (e) => usage(e) && /write "YYYY-MM-DD HH:mm:ss"/.test(e.message));
    assert.throws(() => M.parseWindow({ longTerm: true, start: '2026-10-17' }, NOW), (e) => usage(e) && /give it alone/.test(e.message));
    assert.throws(() => M.parseWindow({ longTerm: true, end: '2026-10-20' }, NOW), usage);
});

test('the guard\'s shape helpers on their edges: a body or a group_info that is no object, times of 0, a stray key at the top of every write, a task id of 1', () => {
    const create = M.createBody({ name: '计划甲', buyerIds: [B1], startMs: 1, endMs: 2, items: [{ itemId: I1, rate: '5' }] });
    assert.equal(M.createProblem(create), null, 'times of 1 and 2 ms are times');
    assert.match(M.createProblem(null) ?? '', /the body must be an object/);
    assert.match(M.createProblem([]) ?? '', /the body must be an object/);
    assert.match(M.createProblem({ group_info: 5, plan_infos: [] }) ?? '', /group_info must be an object/);
    for (const [k, v] of [['start_time', 0], ['end_time', 0], ['start_time', -1]]) {
        const b = clone(create);
        b.group_info[k] = v;
        assert.match(M.createProblem(b) ?? '', /epoch milliseconds/, `${k} ${v}`);
    }
    const stray = (problem, body) => assert.match(problem({ ...body, extra: 1 }) ?? '', /the body carries extra/);
    stray(M.updateGroupProblem, M.updateGroupBody({ groupId: G1, name: 'N', buyerIds: [B1], startMs: 1, endMs: 2 }));
    stray((b) => M.groupStateProblem(b, 3), M.groupStateBody({ groupId: G1, status: 3 }));
    stray(M.itemsAddProblem, M.itemsAddBody({ groupId: G1, items: [{ itemId: I1, rate: '5' }] }));
    stray(M.itemsRateProblem, M.itemsRateBody({ groupId: G1, rows: [{ rate: '6', planId: P1, itemId: I1 }] }));
    stray(M.itemsRemoveProblem, M.itemsRemoveBody({ groupId: G1, rows: [{ planId: P1, itemId: I1 }] }));
    assert.equal(M.taskIdOf({ task_id: 1 }), '1');
    assert.equal(M.taskIdOf({ taskId: 0 }), null);
});

test('followTask: a miss does not count against a task that has shown up since — the count of misses starts again at every read that finds the task', async () => {
    const seq = [null, running, null, running, null, done(2)];
    const f = await M.followTask({ readTask: async () => seq.shift(), taskId: 'T', sleep: async () => {}, maxMissing: 2 });
    assert.deepEqual([f.settled, f.task.statusName, f.polls], [true, 'ALL_SUCCESS', 6]);
    const twoInARow = [null, null, running];
    const g = await M.followTask({ readTask: async () => twoInARow.shift(), taskId: 'T', sleep: async () => {}, maxMissing: 2 });
    assert.deepEqual([g.settled, g.polls], [false, 2], 'two misses in a row end the wait');
});
