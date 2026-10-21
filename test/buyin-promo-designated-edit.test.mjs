import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as edit from '../src/commands/buyin/promotion-strategy-edit-designated.mjs';
import * as cosCmd from '../src/commands/buyin/promotion-strategy-cos-ratio.mjs';
import { designatedEditBody } from '../src/commands/buyin/promotion-strategy-edit-designated.mjs';
import { LIST_WAITS_MS } from '../src/commands/buyin/promotion-layered-run.mjs';
import { dstrat, item, opsOf, row } from './buyin-write-harness.mjs';
import {
    NOW, NOW_TEXT, TOMORROW_TEXT, kolInfo, layeredNavigation, makeOrientPlatform, pid, rawAnswer, rawEnvelope, runAt, strategyRow,
} from './buyin-promo-orient-harness.mjs';

// `buyin promotion-strategy-edit-designated`: edit a 指定达人佣金 strategy — creators to add and to remove, the commission, the end. The request is what the layered EDIT page's own front-end
// code builds (grade B); the fake platform (test/buyin-promo-orient-harness.mjs) answers only the shapes that code shows, and decides what an edit does (a removal gone or scheduled, an added creator
// listed or scheduled, a lag, a pending decrease: options of the harness). The clock is fixed (ctx.now: 2026-10-20 10:00:00 Beijing time) and the sleeps are recorded, never slept. Every run asserts
// that the transports it made were all closed; a usage error makes none and sends nothing.

const go = (argv, platform, opts) => runAt('promotion-strategy-edit-designated', edit, argv, platform, opts);
const closed = (r, made = 1) => { assert.equal(r.made, made, 'transports made'); assert.equal(r.closed, made, 'transports closed'); return r; };
const usage = (r) => { assert.equal(r.code, 2, r.err); assert.equal(r.made, 0, 'a usage error makes no transport'); assert.deepEqual(r.platform.log, [], 'and sends nothing'); return r; };
const tmpFile = (obj, name = 'agreement.json') => { const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dy-by-edit-designated-')), name); fs.writeFileSync(f, typeof obj === 'string' ? obj : JSON.stringify(obj)); return f; };
const P = pid(1);
const SID = dstrat(1);
const U1 = '7100000000000001';
const U2 = '7100000000000002';
const U3 = '7100000000000003';
const U4 = '7100000000000004';
const U5 = '7100000000000005';
const edits = (p) => p.orient.edits;
const posts = (p) => p.log.filter((l) => l.startsWith('POST'));
const states = (r) => r.json().items[0];
/** 2026-10-20 23:58:00 in Beijing time: where an end a few minutes ahead is also later than the next 00:00 (the platform's rule for an edit), so the page's 3 minutes can be tested on their own. */
const NEAR_MIDNIGHT = Date.UTC(2026, 9, 20, 15, 58, 0);
const BASE = ['--product', P, '--id', SID];

/** A designated strategy as the drawer lists it: kind 2, in effect, a fixed 6%, ending the next evening, offering 编辑. */
const designatedRow = (n, over = {}) => strategyRow(n, {
    valid_kol_range: 2, status: 1, source: 1, cos_ratio: { cos_ratio_type: 1, cos_ratio: 6, ladder_cos_ratio: 0, ladder_bar: 0 }, start_time: '2026-10-19 09:29:25', end_time: '2026-10-21 23:59:59',
    operations: opsOf([3]), strategy_info: { ad_requirement: [] }, ...over,
});
const doubleRow = (n, over = {}) => designatedRow(n, { cos_ratio: { cos_ratio_type: 3, cos_ratio: 10, ladder_cos_ratio: 18, ladder_bar: 0 }, strategy_info: { ad_requirement: [1, 3] }, ...over });
const ladderRow = (n, over = {}) => designatedRow(n, { cos_ratio: { cos_ratio_type: 2, cos_ratio: 10, ladder_cos_ratio: 20, ladder_bar: 100 }, ...over });
/** A platform with ONE designated strategy of product pid(1) and its creators. */
const world = (over = {}, kols = [kolInfo(U1), kolInfo(U2)], strategy = designatedRow(1)) => makeOrientPlatform({ strategies: [{ productId: P, row: strategy }], kols: { [strategy.strategy_id]: kols }, ...over });
/** The body of the page's edit builder for a fixed 6% strategy that ends the next evening, with the creators given. */
const fixedBody = (adds = [], dels = [], over = {}) => ({
    is_check_swap: true, strategy_id: SID, cos_ratio: 6, cos_ratio_info: { ad_requirement: [], cos_ratio_type: 1, cos_ratio: 6, ladder_bar: 0, ladder_cos_ratio: 0 }, add_users: adds, del_users: dels, end_time: '2026-10-21 23:59:59', ...over,
});
const addUser = (uid, appId = 1128) => ({ app_id: appId, user_id: uid, kol_source: 1 });
const delUser = (uid, appId = 1128, kolSource = 1) => ({ app_id: appId, user_id: uid, kol_source: kolSource });
const listed = (p, id = SID) => p.orient.kols.get(id).map((k) => k.uid);

// ---------------------------------------------------------------------------------------------------------------------
// The body, byte for byte

test('body: add only — the page\'s edit builder with the strategy\'s own terms filled in, key order and all; the check carries the strategy; one request, one send', async () => {
    const p = world();
    const r = closed(await go([...BASE, '--add-uid', U3, '--execute'], p));
    assert.equal(r.code, 0, r.err);
    assert.equal(edits(p).length, 1, 'one request, one send');
    assert.equal(JSON.stringify(edits(p)[0]), JSON.stringify(fixedBody([addUser(U3)])));
    assert.deepEqual(Object.keys(edits(p)[0]), ['is_check_swap', 'strategy_id', 'cos_ratio', 'cos_ratio_info', 'add_users', 'del_users', 'end_time']);
    assert.equal(JSON.stringify(Object.keys(edits(p)[0].cos_ratio_info)), '["ad_requirement","cos_ratio_type","cos_ratio","ladder_bar","ladder_cos_ratio"]');
    assert.deepEqual(p.writes.map((w) => w.path), ['/pc/api/strategy/edit'], 'the only write is the edit');
    assert.equal(p.writes[0].headers.some(([k, v]) => /content-type/i.test(k) && v === 'application/json'), true);
    // the check: the page's 开始识别 of the edit drawer, with the strategy, and only for the creators to add
    assert.equal(p.orient.checks.length, 1);
    assert.equal(JSON.stringify(p.orient.checks[0]), JSON.stringify({ add_users: [{ app_id: 1128, user_id: U3 }], product_ids: P, strategy_id: SID, is_check_swap: true }));
    assert.equal(r.json().sentAsDescribed, true);
    assert.equal(r.json().overall, 'VERIFIED');
    assert.equal(states(r).outcome, 'VERIFIED_SUCCESS', states(r).detail);
    assert.deepEqual(listed(p), [U1, U2, U3]);
});

test('body: remove only — del_users carries the list\'s own app_id and kol_source, add_users is an empty list, the terms are kept; no check is asked for (nothing is added)', async () => {
    const p = world({}, [kolInfo(U1), kolInfo(U2, { kol_source: 3 }), kolInfo(U3)]);
    const r = closed(await go([...BASE, '--remove-uid', U2, '--execute'], p));
    assert.equal(r.code, 0, r.err);
    assert.equal(JSON.stringify(edits(p)[0]), JSON.stringify(fixedBody([], [delUser(U2, 1128, 3)])));
    assert.equal(p.orient.checks.length, 0, 'no creator is added, so none is checked');
    assert.equal(states(r).outcome, 'VERIFIED_SUCCESS', states(r).detail);
    assert.deepEqual(listed(p), [U1, U3]);
});

test('body: add and remove in one request; a xigua creator is added with app_id 13 and the check asks for the same platform', async () => {
    const p = world({}, [kolInfo(U1), kolInfo(U2), kolInfo(U3, { app_id: 13 })]);
    const r = closed(await go([...BASE, '--add-uid', `${U4} ${U5}`, '--platform', 'xigua', '--remove-uid', `${U1},${U3}`, '--execute'], p));
    assert.equal(r.code, 0, r.err);
    assert.equal(JSON.stringify(edits(p)[0]), JSON.stringify(fixedBody([addUser(U4, 13), addUser(U5, 13)], [delUser(U1), delUser(U3, 13)])));
    assert.deepEqual(p.orient.checks[0].add_users, [{ app_id: 13, user_id: U4 }, { app_id: 13, user_id: U5 }]);
    assert.equal(states(r).outcome, 'VERIFIED_SUCCESS', states(r).detail);
    assert.deepEqual(listed(p), [U2, U4, U5]);
});

test('body: the commission — fixed to a new fixed value, fixed to double, double to double, double to fixed (the second value is not in the body), and 投放内容要求 alone', async () => {
    const fixedTo = (c, ladder = 0) => ({ ad_requirement: [], cos_ratio_type: 1, cos_ratio: c, ladder_bar: 0, ladder_cos_ratio: ladder });
    // fixed 6 -> fixed 9: the row's own second value (0) stays
    const a = world();
    closed(await go([...BASE, '--to', '9', '--execute'], a));
    assert.equal(JSON.stringify(edits(a)[0]), JSON.stringify(fixedBody([], [], { cos_ratio: 9, cos_ratio_info: fixedTo(9) })));
    assert.equal(a.strategies[0].row.cos_ratio.cos_ratio, 9, 'the platform applied it');
    // fixed 6 -> double 10/18 (投放内容要求 given): the page's double branch
    const b = world();
    const rb = closed(await go([...BASE, '--to', '10/18', '--ad-requirement', '必须原创,真人出镜', '--execute'], b));
    assert.equal(rb.code, 0, rb.err);
    assert.equal(JSON.stringify(edits(b)[0]), JSON.stringify(fixedBody([], [], { cos_ratio: 10, cos_ratio_info: { ad_requirement: [1, 3], cos_ratio_type: 3, cos_ratio: 10, ladder_bar: 0, ladder_cos_ratio: 18 } })));
    assert.equal(states(rb).outcome, 'VERIFIED_SUCCESS', states(rb).detail);
    // fixed -> double without a 投放内容要求: the strategy's own list (empty here) is what the form holds
    const b2 = world();
    closed(await go([...BASE, '--to', '10/18', '--execute'], b2));
    assert.deepEqual(edits(b2)[0].cos_ratio_info.ad_requirement, []);
    // double 10/18 -> double 12/20, the strategy's own 投放内容要求 kept
    const c = world({}, [kolInfo(U1)], doubleRow(1));
    const rc = closed(await go([...BASE, '--to', '12/20', '--execute'], c));
    assert.equal(rc.code, 0, rc.err);
    assert.equal(JSON.stringify(edits(c)[0]), JSON.stringify(fixedBody([], [], { cos_ratio: 12, cos_ratio_info: { ad_requirement: [1, 3], cos_ratio_type: 3, cos_ratio: 12, ladder_bar: 0, ladder_cos_ratio: 20 } })));
    // double -> fixed 8: the page clears the second value when the type is switched away, so the key is not in the JSON
    const d = world({}, [kolInfo(U1)], doubleRow(1));
    const rd = closed(await go([...BASE, '--to', '8', '--execute'], d));
    assert.equal(rd.code, 0, rd.err);
    assert.equal(JSON.stringify(edits(d)[0]), JSON.stringify(fixedBody([], [], { cos_ratio: 8, cos_ratio_info: { ad_requirement: [], cos_ratio_type: 1, cos_ratio: 8, ladder_bar: 0 } })));
    assert.equal('ladder_cos_ratio' in edits(d)[0].cos_ratio_info, false);
    // 投放内容要求 alone, on a double strategy: the commission is kept, the list is the new one
    const e = world({}, [kolInfo(U1)], doubleRow(1));
    const re = closed(await go([...BASE, '--ad-requirement', '2', '--execute'], e));
    assert.equal(re.code, 0, re.err);
    assert.equal(JSON.stringify(edits(e)[0]), JSON.stringify(fixedBody([], [], { cos_ratio: 10, cos_ratio_info: { ad_requirement: [2], cos_ratio_type: 3, cos_ratio: 10, ladder_bar: 0, ladder_cos_ratio: 18 } })));
    assert.equal(states(re).outcome, 'VERIFIED_SUCCESS', states(re).detail);
});

test('body: the end — long to a date-time, a date-time to long-term, a kept date-time is sent as the row has it, a kept long-term end is the 3000 constant', async () => {
    const a = world();
    const ra = closed(await go([...BASE, '--end', '2026-12-31 23:59:59', '--execute'], a));
    assert.equal(ra.code, 0, ra.err);
    assert.equal(edits(a)[0].end_time, '2026-12-31 23:59:59');
    assert.equal(a.strategies[0].row.end_time, '2026-12-31 23:59:59');
    const b = world();
    const rb = closed(await go([...BASE, '--end', 'long', '--execute'], b));
    assert.equal(rb.code, 0, rb.err);
    assert.equal(edits(b)[0].end_time, '3000-01-01 00:00:00');
    assert.equal(states(rb).outcome, 'VERIFIED_SUCCESS', states(rb).detail);
    // kept: a creator change alone sends the strategy's own end
    const c = world({}, [kolInfo(U1)], designatedRow(1, { end_time: '3000-01-01 00:00:00' }));
    closed(await go([...BASE, '--add-uid', U2, '--execute'], c));
    assert.equal(edits(c)[0].end_time, '3000-01-01 00:00:00');
    assert.equal(c.strategies[0].row.end_time, '3000-01-01 00:00:00');
});

test('body: a LADDER strategy is edited by adding creators only — the page deletes cos_ratio_info and leaves cos_ratio and end_time undefined, so they are not in the JSON', async () => {
    const p = world({}, [kolInfo(U1)], ladderRow(1));
    const r = closed(await go([...BASE, '--add-uid', U2, '--execute'], p));
    assert.equal(r.code, 0, r.err);
    assert.equal(JSON.stringify(edits(p)[0]), JSON.stringify({ is_check_swap: true, strategy_id: SID, add_users: [addUser(U2)], del_users: [] }));
    assert.deepEqual(Object.keys(edits(p)[0]), ['is_check_swap', 'strategy_id', 'add_users', 'del_users']);
    assert.equal(states(r).outcome, 'VERIFIED_SUCCESS', states(r).detail);
    assert.deepEqual(p.strategies[0].row.cos_ratio, { cos_ratio_type: 2, cos_ratio: 10, ladder_cos_ratio: 20, ladder_bar: 100 }, 'the ladder is untouched');
    assert.equal(p.strategies[0].row.end_time, '2026-10-21 23:59:59');
});

test('the builder itself: a ladder, the page\'s NaN (Number(undefined)) is null, a key whose value is undefined is absent, a double without a list sends none', () => {
    const base = { strategyId: SID, type: 1, ratio: 6, second: 0, bar: null, ad: null, endTime: '3000-01-01 00:00:00', adds: [], dels: [] };
    assert.equal(JSON.stringify(designatedEditBody(base)), JSON.stringify(fixedBody([], [], { end_time: '3000-01-01 00:00:00' })));
    // the page's Number(undefined) is NaN, which JSON writes as null; the form's own cos_ratio is undefined and so absent from cos_ratio_info
    const blank = designatedEditBody({ ...base, ratio: undefined });
    assert.equal(blank.cos_ratio, null);
    assert.equal('cos_ratio' in blank.cos_ratio_info, false);
    assert.equal(JSON.stringify(designatedEditBody({ ...base, ratio: null, second: null })), '{"is_check_swap":true,"strategy_id":"' + SID + '","cos_ratio":null,"cos_ratio_info":{"ad_requirement":[],"cos_ratio_type":1,"ladder_bar":0},"add_users":[],"del_users":[],"end_time":"3000-01-01 00:00:00"}');
    // a double whose strategy has no 投放内容要求 list: the key is absent, not []
    const dbl = designatedEditBody({ ...base, type: 3, ratio: 10, second: 18, ad: null });
    assert.equal('ad_requirement' in dbl.cos_ratio_info, false);
    assert.deepEqual(designatedEditBody({ ...base, type: 3, ratio: 10, second: 18, ad: [2] }).cos_ratio_info.ad_requirement, [2]);
    // a ladder: only the four keys, whatever the other inputs are
    const ladder = designatedEditBody({ ...base, type: 2, ratio: 10, second: 20, bar: 100, adds: [{ uid: U1, appId: 1128 }] });
    assert.deepEqual(Object.keys(ladder), ['is_check_swap', 'strategy_id', 'add_users', 'del_users']);
    // a creator: recommend_source is undefined in the page (not in the JSON); a removal without kol_source has none
    assert.deepEqual(designatedEditBody({ ...base, adds: [{ uid: U1, appId: 13 }], dels: [{ uid: U2, appId: 1128, kolSource: null }] }).del_users, [{ app_id: 1128, user_id: U2 }]);
    assert.deepEqual(designatedEditBody({ ...base, adds: [{ uid: 71, appId: 13 }] }).add_users, [{ app_id: 13, user_id: '71', kol_source: 1 }], 'user_id is the text');
});

// ---------------------------------------------------------------------------------------------------------------------
// The input: usage errors make no transport and send nothing

test('usage: nothing to change, a missing product or strategy, bad UIDs, a creator both added and removed, a platform without creators to add', async () => {
    for (const argv of [
        [...BASE], // nothing to change
        ['--id', SID, '--add-uid', U3], // no product
        ['--product', P, '--add-uid', U3], // no strategy
        ['--product', `${P},${pid(2)}`, '--id', SID, '--add-uid', U3], // one product
        ['--product', P, '--id', `${SID},${dstrat(2)}`, '--add-uid', U3], // one strategy
        [...BASE, '--add-uid', 'abc'], // not digits
        [...BASE, '--add-uid', `${U3},${U3}`], // twice
        [...BASE, '--remove-uid', ''], // empty
        [...BASE, '--add-uid', U3, '--remove-uid', U3], // both
        [...BASE, '--platform', 'xigua', '--to', '9'], // a platform without creators to add
        [...BASE, '--add-uid', U3, '--platform', 'toutiao'],
        [...BASE, '--add-uid', U3, '--platform', '1128'],
    ]) {
        usage(await go(argv, world()));
    }
});

test('usage: the commission and the end are judged like the create\'s — whole percents, a double as n/m, 投放内容要求 only for a double, a dated end at least 3 minutes ahead', async () => {
    for (const argv of [
        [...BASE, '--to', '12.5'],
        [...BASE, '--to', 'abc'],
        [...BASE, '--to', '101'],
        [...BASE, '--to', '10/'],
        [...BASE, '--to', '10', '--ad-requirement', '1'], // 投放内容要求 for a fixed commission
        [...BASE, '--ad-requirement', '4'],
        [...BASE, '--ad-requirement', ''],
        [...BASE, '--end', 'tomorrow'],
        [...BASE, '--end', '2026-02-30 10:00:00'],
        [...BASE, '--end', '2026-10-20 10:02:00'], // 2 minutes ahead: 结束时间需大于当前时间3分钟
        [...BASE, '--end', '2026-10-19 10:00:00'], // past
    ]) {
        usage(await go(argv, world()));
    }
    // exactly 3 minutes ahead is fine (the page: less than 180 seconds is refused)
    // three minutes ahead is enough for the page's rule — at 23:58 an end of 00:01:00 the next day is also later than the next 00:00 (the platform's rule for an edit)
    const p = world();
    const r = closed(await go([...BASE, '--end', '2026-10-21 00:01:00', '--execute'], p, { now: () => NEAR_MIDNIGHT }));
    assert.equal(r.code, 0, r.err);
    assert.equal(edits(p)[0].end_time, '2026-10-21 00:01:00');
});

test('the platform\'s rule for an edit (its answer to the first real edit, 2026-10-21: code -5154 当前策略的结束时间需晚于次日零点): an end that is not later than 00:00 of the next day is not sent — given or kept — and a later one is', async () => {
    const today = world();
    const t = closed(await go([...BASE, '--end', '2026-10-20 18:00:00', '--execute'], today));
    assert.equal(states(t).blocked, true);
    assert.match(states(t).detail, /the end time 2026-10-20 18:00:00 is not later than 2026-10-21 00:00:00: the platform refuses an edit whose end is not later than 00:00 of the next day \(its answer: code -5154 当前策略的结束时间需晚于次日零点\)/);
    assert.equal(edits(today).length, 0);
    const midnight = world();
    assert.equal(states(closed(await go([...BASE, '--end', '2026-10-21 00:00:00', '--execute'], midnight))).blocked, true, 'exactly 00:00 is not later than it');
    assert.equal(edits(midnight).length, 0);
    const kept = world({}, [kolInfo(U1)], designatedRow(1, { end_time: '2026-10-20 23:59:59' }));
    const k = closed(await go([...BASE, '--add-uid', U3, '--execute'], kept));
    assert.equal(states(k).blocked, true);
    assert.match(states(k).detail, /the strategy's own end time 2026-10-20 23:59:59 \(kept as it is\) is not later than 2026-10-21 00:00:00: the platform refuses any edit of a strategy whose end is not later than 00:00 of the next day .* such a strategy can only run out/);
    assert.equal(edits(kept).length, 0);
    const later = world();
    const l = closed(await go([...BASE, '--end', '2026-10-21 00:00:01', '--execute'], later));
    assert.equal(l.code, 0, l.err);
    assert.equal(edits(later)[0].end_time, '2026-10-21 00:00:01');
});

test('usage: a ladder cannot be changed to or within — --ladder-bar, --ladder-to and a ladder in an agreement are refused with the page\'s reason, before anything is read', async () => {
    for (const argv of [
        [...BASE, '--to', '10', '--ladder-bar', '100', '--ladder-to', '20'],
        [...BASE, '--ladder-bar', '100'],
        [...BASE, '--ladder-to', '20', '--add-uid', U3],
    ]) {
        const r = usage(await go(argv, world()));
        assert.match(r.err, /the page's edit form cannot change to or within a ladder commission/);
    }
    const file = tmpFile({ product: P, id: SID, to: { base: 10, bar: 100, to: 20 } });
    const r = usage(await go(['--agreement', file], world()));
    assert.match(r.err, /agreement "to": the page's edit form cannot change to or within a ladder commission/);
});

test('usage: the agreement — one flat object with the product and the strategy, strict like the others; a flag next to a part it gives is refused, a flag for a part it leaves out is fine', async () => {
    const full = { product: P, id: SID, add: [U3], remove: [U1], platform: 'xigua', to: '10/18', end: '2026-12-31 23:59:59', adRequirement: [2, 1], note: 'a note' };
    const p = world({}, [kolInfo(U1), kolInfo(U2)], doubleRow(1));
    const r = closed(await go(['--agreement', tmpFile(full), '--execute'], p));
    assert.equal(r.code, 0, r.err);
    assert.equal(JSON.stringify(edits(p)[0]), JSON.stringify(fixedBody([addUser(U3, 13)], [delUser(U1)], { cos_ratio: 10, cos_ratio_info: { ad_requirement: [1, 2], cos_ratio_type: 3, cos_ratio: 10, ladder_bar: 0, ladder_cos_ratio: 18 }, end_time: '2026-12-31 23:59:59' })));
    // a flag for a part the agreement does not give
    const q = world();
    const fine = closed(await go(['--agreement', tmpFile({ product: P, id: SID, add: [U3] }), '--to', '9', '--end', 'long', '--execute'], q));
    assert.equal(fine.code, 0, fine.err);
    assert.equal(edits(q)[0].cos_ratio, 9);
    assert.equal(edits(q)[0].end_time, '3000-01-01 00:00:00');
    // JSON null counts as absent
    const n = closed(await go(['--agreement', tmpFile({ product: P, id: SID, add: [U3], to: null, end: null, platform: null }), '--execute'], world()));
    assert.equal(n.code, 0, n.err);
    for (const [label, argv] of [
        ['a flag for a part the agreement gives', ['--agreement', tmpFile(full), '--to', '9']],
        ['--add-uid next to "add"', ['--agreement', tmpFile(full), '--add-uid', U4]],
        ['--platform next to "platform"', ['--agreement', tmpFile(full), '--platform', 'douyin']],
        ['--product next to an agreement', ['--agreement', tmpFile(full), '--product', P]],
        ['--id next to an agreement', ['--agreement', tmpFile(full), '--id', SID]],
        ['an unknown key', ['--agreement', tmpFile({ ...full, targets: [] })]],
        ['no product', ['--agreement', tmpFile({ id: SID, add: [U3] })]],
        ['no id', ['--agreement', tmpFile({ product: P, add: [U3] })]],
        ['an id with leading zeros', ['--agreement', tmpFile({ product: P, id: '0123', add: [U3] })]],
        ['not an object', ['--agreement', tmpFile('[1]')]],
        ['not JSON', ['--agreement', tmpFile('{')]],
        ['a key twice', ['--agreement', tmpFile(`{"product":"${P}","id":"${SID}","add":["${U3}"],"add":["${U4}"]}`)]],
        ['a list where text belongs', ['--agreement', tmpFile({ product: P, id: SID, add: [U3], end: ['x'] })]],
        ['a creator both ways', ['--agreement', tmpFile({ product: P, id: SID, add: [U3], remove: [U3] })]],
        ['a platform without adds', ['--agreement', tmpFile({ product: P, id: SID, remove: [U1], platform: 'douyin' })]],
        ['nothing to change', ['--agreement', tmpFile({ product: P, id: SID })]],
        ['a missing file', ['--agreement', path.join(os.tmpdir(), 'dy-by-edit-no-such-file.json')]],
    ]) {
        const r2 = usage(await go(argv, world()));
        assert.ok(r2.err.length > 0, label);
    }
});

test('usage: --out is checked before anything is made; only the page transport — --transport http is a usage error, a write never obeys DY_TRANSPORT', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-by-edit-out-'));
    const existing = path.join(dir, 'there.json');
    fs.writeFileSync(existing, '{}');
    for (const out of [path.join(dir, 'no-such-dir', 'x.json'), existing, dir]) usage(await go([...BASE, '--add-uid', U3, '--out', out, '--execute'], world()));
    const agreement = tmpFile({ product: P, id: SID, add: [U3] });
    usage(await go(['--agreement', agreement, '--out', agreement], world()));
    const fresh = path.join(dir, 'fresh.json');
    const p = world();
    const r = closed(await go([...BASE, '--add-uid', U3, '--out', fresh, '--execute'], p));
    assert.equal(r.code, 0, r.err);
    assert.equal(r.out, '', 'stdout stays empty: the result is in the file');
    assert.equal(JSON.parse(fs.readFileSync(fresh, 'utf8')).overall, 'VERIFIED');
    const http = usage(await go([...BASE, '--add-uid', U3, '--transport', 'http', '--execute'], world()));
    assert.match(http.err, /--transport http is not available for this write command/);
    const env = closed(await go([...BASE, '--add-uid', U3, '--execute'], world(), { env: { DY_TRANSPORT: 'http' } }));
    assert.equal(env.code, 0, env.err);
});

// ---------------------------------------------------------------------------------------------------------------------
// What the platform offers: the row, the shop, the product

test('precondition: only a designated-creator strategy (kind 2) that offers 编辑 not greyed out — other kinds, a missing kind, no 编辑, a greyed 编辑 are blocked; nothing is sent and no creator is read', async () => {
    for (const [label, strategy, words] of [
        ['kind 1', designatedRow(1, { valid_kol_range: 1 }), /kind 1 \(全部达人\) is not a designated-creator strategy: this command edits kind 2 \(指定达人\) only/],
        ['kind 3', designatedRow(1, { valid_kol_range: 3 }), /kind 3 \(条件圈选达人\) is not a designated-creator strategy/],
        ['no kind', designatedRow(1, { valid_kol_range: undefined }), /the row does not say its kind \(valid_kol_range\)/],
        ['no 编辑 offered', designatedRow(1, { operations: opsOf([1]) }), /the row does not offer 编辑 \(operation 3\): it offers 关闭 \(1\) — the platform's own switch/],
        ['no operation', designatedRow(1, { operations: [] }), /the row does not offer 编辑 \(operation 3\): it offers no operation/],
        ['编辑 greyed out', designatedRow(1, { operations: opsOf([3, 1], [3]) }), /the row shows 编辑 greyed out \(operation 3, is_grey\)/],
    ]) {
        for (const execute of [false, true]) {
            const p = world({}, [kolInfo(U1)], strategy);
            const r = closed(await go([...BASE, '--add-uid', U3, ...(execute ? ['--execute'] : [])], p));
            assert.equal(states(r).blocked, true, label);
            assert.match(states(r).detail, words, label);
            assert.equal(edits(p).length, 0, label);
            assert.equal(p.orient.checks.length, 0, `${label}: the creators are not checked for a run that is refused`);
            if (execute) { assert.equal(states(r).outcome, 'FAILED', label); assert.equal(r.json().platformWrites, 0); assert.equal(r.code, 1); } else assert.equal(r.code, 0);
        }
    }
    // a strategy of another kind: its creators, the product and the limits are not read at all
    const k = world({}, [kolInfo(U1)], designatedRow(1, { valid_kol_range: 1 }));
    closed(await go([...BASE, '--add-uid', U3], k));
    assert.equal(k.orient.kolReads.length, 0);
    assert.equal(k.orient.dataReads.length, 0);
});

test('precondition: the strategy must be in the product\'s drawer — a missing id is "not found", an incomplete drawer is said not to prove it', async () => {
    const p = world();
    const r = closed(await go(['--product', P, '--id', dstrat(9), '--add-uid', U3, '--execute'], p));
    assert.equal(states(r).unlocated, true);
    assert.match(states(r).detail, /strategy 4000000000000000009 is not among the strategies the drawer lists for this product/);
    assert.equal(edits(p).length, 0);
    assert.equal(r.code, 1);
    // a drawer that is not known to be complete (the total says more than came back)
    const q = world({ override: (payload) => (payload.url.includes('getStrategyList') ? rawAnswer(payload, { st: 0, code: 0, msg: '', data: [], total: 3 }) : undefined) });
    const s = closed(await go([...BASE, '--add-uid', U3], q));
    assert.equal(states(s).unlocated, true);
    assert.match(states(s).detail, /not known to be complete/);
    // another product's strategy is not found in this product's drawer
    const o = world();
    const w = closed(await go(['--product', pid(2), '--id', SID, '--add-uid', U3], o));
    assert.equal(states(w).unlocated, true);
});

test('precondition: the shop — the legacy edit page (is_multi_level false) has no specified body, so nothing is sent; double is only for a shop that is offered it', async () => {
    const legacy = world({ navigation: layeredNavigation({ is_multi_level: false }) });
    const r = closed(await go([...BASE, '--add-uid', U3, '--execute'], legacy));
    assert.match(states(r).detail, /the shop's edit page is the legacy one \(is_multi_level is false\)/);
    assert.equal(edits(legacy).length, 0);
    const noDouble = world({ navigation: layeredNavigation({ is_ad_double_cos: false }) });
    const d = closed(await go([...BASE, '--to', '10/18', '--execute'], noDouble));
    assert.match(states(d).detail, /the shop is not offered the double commission \(is_ad_double_cos is false\)/);
    assert.equal(edits(noDouble).length, 0);
    // a strategy that already is a double one stays editable (end, creators) in such a shop
    const keep = world({ navigation: layeredNavigation({ is_ad_double_cos: false }) }, [kolInfo(U1)], doubleRow(1));
    const k = closed(await go([...BASE, '--end', 'long', '--execute'], keep));
    assert.equal(k.code, 0, k.err);
});

test('precondition: the product of the form — one that asks for the subsidy agreement is blocked (this tool never signs), one the form does not get is blocked', async () => {
    const needs = world({ data: (rows) => Object.fromEntries(rows.map((r2) => [r2.product_id, { product_id: r2.product_id, need_show_subsidy_agreement: true, cos_ratio: 5, bool_has_circle_strategy: false }])) });
    const r = closed(await go([...BASE, '--add-uid', U3, '--execute'], needs));
    assert.match(states(r).detail, /asks for the 《精选联盟服务协议补充协议》.*never signs an agreement/);
    assert.equal(edits(needs).length, 0);
    assert.ok(!needs.log.some((l) => l.includes('Sign')), 'nothing is signed');
    const absent = world({ data: () => ({}) });
    const a = closed(await go([...BASE, '--add-uid', U3, '--execute'], absent));
    assert.match(states(a).detail, /not among the products the edit form gets \(getPromotionData\)/);
    assert.equal(edits(absent).length, 0);
});

// ---------------------------------------------------------------------------------------------------------------------
// The page's rules for the creators

test('creators: a creator to remove must be listed, be told apart, have an app_id, not be a creator pending its add_time, not have a removal scheduled already — each is the page\'s own reason (a detail masks uids: <digits>)', async () => {
    const future = kolInfo(U3, { add_time: TOMORROW_TEXT });
    const scheduled = kolInfo(U4, { del_time: TOMORROW_TEXT });
    const noDel = kolInfo(U5, { del_time: undefined });
    const noApp = kolInfo('7100000000000006', { app_id: undefined });
    const twin = [kolInfo('7100000000000007'), kolInfo('7100000000000007', { app_id: 13 })];
    const kols = [kolInfo(U1), kolInfo(U2), future, scheduled, noDel, noApp, ...twin];
    for (const [uid, words] of [
        ['7100000000000009', /creator <digits> is not among the strategy's creators \(getStrategyKolList: 8 listed\)/],
        [U3, /creator <digits> cannot be removed: its add_time 2026-10-21 00:00:00 is after the list's now_time 2026-10-20 10:00:00: the page disables 移除 for it \(该达人已被迁移策略，次日0点生效，暂不支持移除\)/],
        [U4, /creator <digits> cannot be removed: a removal is already scheduled \(del_time 2026-10-21 00:00:00\): the page disables 移除 and tags it 次日0点移除/],
        [U5, /creator <digits> cannot be removed: the list does not give its del_time: the page then reads it as a removal already scheduled/],
        ['7100000000000006', /creator <digits> cannot be removed: the list does not give its app_id/],
        ['7100000000000007', /2 listed creators carry uid <digits> \(more than one platform\): which one is meant cannot be told/],
    ]) {
        const p = world({}, kols);
        const r = closed(await go([...BASE, '--remove-uid', uid, '--execute'], p));
        assert.equal(states(r).blocked, true, uid);
        assert.match(states(r).detail, words, uid);
        assert.equal(edits(p).length, 0, uid);
        assert.equal(r.code, 1, uid);
        assert.equal(r.json().platformWrites, 0, uid);
    }
    // a creator that is listed, has an app_id, an add_time in the past and the plain del_time is removable
    const ok = world({}, kols);
    const r = closed(await go([...BASE, '--remove-uid', U1, '--execute'], ok));
    assert.equal(r.code, 0, r.err);
});

test('creators: a creator to add must not be a creator already (also not one with a removal scheduled); the same uid under another platform is another creator', async () => {
    const kols = [kolInfo(U1), kolInfo(U2, { del_time: TOMORROW_TEXT }), kolInfo(U3, { app_id: 13 })];
    const a = world({}, kols);
    const r1 = closed(await go([...BASE, '--add-uid', U1, '--execute'], a));
    assert.match(states(r1).detail, /creator <digits> is already a creator of this strategy/);
    const b = world({}, kols);
    const r2 = closed(await go([...BASE, '--add-uid', U2, '--execute'], b));
    assert.match(states(r2).detail, /creator <digits> is listed with a removal already scheduled \(del_time 2026-10-21 00:00:00\): this command does not add it again — the page's code shows no way to take back a submitted removal \(its 取消移除 undoes only a removal of the same session\) and whether the check would take it again is not known/);
    assert.equal(edits(a).length + edits(b).length, 0);
    assert.equal(a.orient.checks.length, 0, 'a run that is refused is not checked');
    // U3 is listed under xigua; as a douyin creator it is another one
    const c = world({}, kols);
    const r3 = closed(await go([...BASE, '--add-uid', U3, '--execute'], c));
    assert.equal(r3.code, 0, r3.err);
    assert.deepEqual(edits(c)[0].add_users, [addUser(U3)]);
});

test('creators: at most strategy_single_edit_limit added plus removed (the changes, not the strategy\'s total), 200 when the shop gives none; a run at the limit goes', async () => {
    const kols = [kolInfo(U1), kolInfo(U2), kolInfo(U3), kolInfo(U4)];
    const nav = (limit) => layeredNavigation({ strategy_single_edit_limit: limit });
    const over = world({ navigation: nav(3) }, kols);
    const r = closed(await go([...BASE, '--add-uid', `${U5},7100000000000006`, '--remove-uid', `${U1},${U2}`, '--execute'], over));
    assert.match(states(r).detail, /4 creators are added or removed but the account's strategy_single_edit_limit is 3: the page refuses more \(单次改动的达人上限为3个\)/);
    assert.equal(edits(over).length, 0);
    const at = world({ navigation: nav(3) }, kols);
    const ok = closed(await go([...BASE, '--add-uid', U5, '--remove-uid', `${U1},${U2}`, '--execute'], at));
    assert.equal(ok.code, 0, ok.err);
    // a strategy with more creators than the limit is fine: the limit counts the changes
    const many = world({ navigation: nav(2) }, [kolInfo(U1), kolInfo(U2), kolInfo(U3), kolInfo(U4)]);
    assert.equal((closed(await go([...BASE, '--add-uid', U5, '--execute'], many))).code, 0);
    // no limit (0): the page's 200
    const uids = Array.from({ length: 201 }, (_, i) => String(7200000000000000 + i));
    const none = world({ navigation: nav(0) }, [kolInfo(U1)]);
    const n = closed(await go([...BASE, '--add-uid', uids.join(','), '--execute'], none));
    assert.match(states(n).detail, /201 creators are added or removed but the account's strategy_single_edit_limit is 200/);
    const fits = world({ navigation: nav(0) }, [kolInfo(U1)]);
    assert.equal(closed(await go([...BASE, '--add-uid', uids.slice(0, 200).join(','), '--execute'], fits)).code, 0);
});

test('creators: the strategy must keep a creator — removing them all (or all that are not already leaving) is refused on purpose, narrower than the page; adding one in the same run keeps it', async () => {
    const all = world({}, [kolInfo(U1), kolInfo(U2)]);
    const r = closed(await go([...BASE, '--remove-uid', `${U1},${U2}`, '--execute'], all));
    assert.match(states(r).detail, /this would leave the strategy without a creator: refused on purpose \(narrower than the page, whose own check counts the removed rows it still shows\)/);
    assert.equal(edits(all).length, 0);
    // a creator whose removal is already scheduled does not count as staying
    const leaving = world({}, [kolInfo(U1), kolInfo(U2, { del_time: TOMORROW_TEXT })]);
    const l = closed(await go([...BASE, '--remove-uid', U1, '--execute'], leaving));
    assert.match(states(l).detail, /would leave the strategy without a creator/);
    // swapping them is fine
    const swap = world({}, [kolInfo(U1), kolInfo(U2)]);
    const s = closed(await go([...BASE, '--remove-uid', `${U1},${U2}`, '--add-uid', U3, '--execute'], swap));
    assert.equal(s.code, 0, s.err);
    assert.deepEqual(listed(swap), [U3]);
});

test('creators: a creator list that is not complete (the total says more) or whose uids are masked — nothing is sent for the first, the second is said', async () => {
    const part = world({ kolsTotal: 5 }, [kolInfo(U1), kolInfo(U2)]);
    const r = closed(await go([...BASE, '--add-uid', U3, '--execute'], part));
    assert.match(states(r).detail, /the strategy's creator list is not complete \(2 rows, the answer's total is 5\)/);
    assert.equal(edits(part).length, 0);
    // masked uids in the list: the preview says that a creator to add may be listed under another form
    const masked = world({}, [kolInfo('AbCd1234=='), kolInfo(U2)]);
    const m = closed(await go([...BASE, '--add-uid', U3], masked));
    assert.equal(states(m).blocked, false);
    assert.match(states(m).detail, /WARNING the creator list shows uids that are not digits \(masked or encrypted\?\)/);
});

test('ladder: a ladder strategy takes creators to add and nothing else — no new commission, no 投放内容要求, no end, no removal, at least one creator, no 西瓜头条 creator listed or added', async () => {
    for (const [label, argv, words] of [
        ['a commission', [...BASE, '--add-uid', U3, '--to', '12'], /--to: the page's edit form cannot change to or within a ladder commission/],
        ['a double', [...BASE, '--add-uid', U3, '--to', '12/20'], /--to: the page's edit form cannot change to or within a ladder commission/],
        ['投放内容要求', [...BASE, '--add-uid', U3, '--ad-requirement', '1'], /--ad-requirement: 投放内容要求 is drawn by the page only for a double commission, and this strategy is a ladder/],
        ['an end', [...BASE, '--add-uid', U3, '--end', 'long'], /--end: the end time of a ladder strategy is disabled in the edit form and the page's body leaves it out/],
        ['a removal', [...BASE, '--add-uid', U3, '--remove-uid', U1], /creators cannot be removed from a ladder strategy: the page disables 移除 for it \(阶梯策略不支持移除达人\)/],
        ['no creator to add', [...BASE, '--remove-uid', U1], /a ladder strategy is edited only by adding creators, and none is given \(the page: 请至少添加一个达人\)/],
        ['an end alone', [...BASE, '--end', '2026-12-31 23:59:59'], /a ladder strategy is edited only by adding creators, and none is given/],
        ['a xigua creator added', [...BASE, '--add-uid', U3, '--platform', 'xigua'], /a ladder strategy cannot hold a 西瓜头条 creator: the page refuses to submit \(头条西瓜达人不支持阶梯佣金，请修改后提交\)/],
    ]) {
        const p = world({}, [kolInfo(U1), kolInfo(U2)], ladderRow(1));
        const r = closed(await go([...argv, '--execute'], p));
        assert.equal(states(r).blocked, true, label);
        assert.match(states(r).detail, words, label);
        assert.equal(edits(p).length, 0, label);
    }
    // a xigua creator already listed blocks the strategy for any addition (the page's list check)
    const listedXigua = world({}, [kolInfo(U1), kolInfo(U2, { app_id: 13 })], ladderRow(1));
    const x = closed(await go([...BASE, '--add-uid', U3, '--execute'], listedXigua));
    assert.match(states(x).detail, /a ladder strategy cannot hold a 西瓜头条 creator/);
    // a fixed strategy with xigua creators is fine
    const fixedXigua = world({}, [kolInfo(U1), kolInfo(U2, { app_id: 13 })]);
    assert.equal(closed(await go([...BASE, '--add-uid', U3, '--platform', 'xigua', '--execute'], fixedXigua)).code, 0);
    // the ladder's own values are kept in the preview: the commission line says them
    const pre = closed(await go([...BASE, '--add-uid', U3], world({}, [kolInfo(U1)], ladderRow(1))));
    assert.match(states(pre).desiredValue, /ladder commission as it is \(default 10%, 20% from 100 orders\); its end as it is/);
});

test('check: a creator the page\'s own check does not list as addable blocks the run — its texts (策略变更提醒, reason, per-product errors) are printed; nothing but the check is sent', async () => {
    const check = (body) => ({
        user_success_result: Object.fromEntries(body.add_users.filter((u) => u.user_id !== U4).map((u) => [u.user_id, u.user_id === U3 ? '该达人已在其他策略中，提交后次日0点迁移到本策略' : ''])),
        user_result_info: { [U4]: '该达人不满足带货标准' },
        user_error_result: { [U4]: [{ product_id: P, error_reason: '商品类目不符', url: 'https://example.invalid/x', confirm_text: '去看看' }] },
        user_info: {},
    });
    const p = world({ check });
    const r = closed(await go([...BASE, '--add-uid', `${U3},${U4}`, '--execute'], p));
    assert.equal(states(r).blocked, true);
    assert.match(states(r).detail, /creator <digits> cannot be added \(check\/user: not a key of user_success_result\): NOT addable — reason: 该达人不满足带货标准 — product <digits>: 商品类目不符 \[去看看\]/);
    assert.equal(edits(p).length, 0);
    assert.equal(p.orient.checks.length, 1);
    const v = r.json().creators.check.verdicts;
    assert.deepEqual(v.map((x) => [x.uid, x.addable]), [[U3, true], [U4, false]]);
    assert.equal(v[0].reminder, '该达人已在其他策略中，提交后次日0点迁移到本策略');
    // a creator that is addable carries its reminder in the preview, and the run goes
    const q = world({ reminders: { [U3]: '该达人已在其他策略中，提交后次日0点迁移到本策略' } });
    const pre = closed(await go([...BASE, '--add-uid', U3], q));
    assert.match(states(pre).detail, /策略变更提醒 for creator <digits>: 该达人已在其他策略中，提交后次日0点迁移到本策略/);
    assert.match(pre.err, /note: the creators' check \(POST \/pc\/api\/strategy\/check\/user, the page's 开始识别, now with the strategy\) is being sent for 1 creator\(s\)/);
    // an empty answer makes every creator not addable (the page's reading: an empty user_success_result)
    const e = world({ check: () => ({}) });
    const n = closed(await go([...BASE, '--add-uid', U3, '--execute'], e));
    assert.match(states(n).detail, /NOT addable/);
    assert.equal(edits(e).length, 0);
    // the check is not asked for a run that needs none, nor for one that is refused first
    const none = world();
    closed(await go([...BASE, '--remove-uid', U1], none));
    assert.equal(none.orient.checks.length, 0);
});

test('check: a wall or a login problem at any read before the send stops the run with 76 / 77 and sends nothing; the write is not sent when the read-back is walled either (76, the write was sent once)', async () => {
    for (const [what, status, code] of [['getStrategyKolList', 429, 76], ['getPromotionData', 429, 76], ['allKolCosLimit', 429, 76], ['check/user', 429, 76], ['strategy/navigation', 429, 76], ['getStrategyList', 429, 76]]) {
        const p = world({ override: (payload) => (payload.url.includes(what) ? rawAnswer(payload, {}, { status }) : undefined) });
        const r = await go([...BASE, '--add-uid', U3, '--to', '9', '--execute'], p);
        assert.equal(r.code, code, `${what}: ${r.err}`);
        assert.equal(edits(p).length, 0, what);
        assert.equal(r.made, r.closed, 'the transport is closed');
    }
    // the read-back of the creators is walled after the write
    let written = false;
    const p = world({ afterEdit: () => { written = true; }, override: (payload) => (written && payload.url.includes('getStrategyKolList') ? rawAnswer(payload, {}, { status: 429 }) : undefined) });
    const r = closed(await go([...BASE, '--add-uid', U3, '--execute'], p));
    assert.equal(r.code, 76, r.err);
    assert.equal(edits(p).length, 1, 'the write was sent once');
    assert.equal(r.json().stop.kind, 'wall');
    assert.equal(r.json().stop.writeSent, true);
});

test('end: the strategy\'s own end is judged too — a kept dated end less than 3 minutes ahead is refused (the page\'s validator), a row without an end_time needs one; --end overrides both', async () => {
    const soon = designatedRow(1, { end_time: '2026-10-20 10:02:00' });
    const a = world({}, [kolInfo(U1)], soon);
    const r = closed(await go([...BASE, '--add-uid', U3, '--execute'], a));
    assert.match(states(r).detail, /the strategy's own end time \(kept as it is\) 2026-10-20 10:02:00 is less than 3 minutes from now \(Beijing time\); the page: 结束时间需大于当前时间3分钟: the page's validator refuses it unchanged — give --end/);
    assert.equal(edits(a).length, 0);
    const b = world({}, [kolInfo(U1)], soon);
    const fixed = closed(await go([...BASE, '--add-uid', U3, '--end', 'long', '--execute'], b));
    assert.equal(fixed.code, 0, fixed.err);
    const none = designatedRow(1, { end_time: undefined });
    const c = world({}, [kolInfo(U1)], none);
    const n = closed(await go([...BASE, '--add-uid', U3, '--execute'], c));
    assert.match(states(n).detail, /the row carries no end_time: the page's form would start from "now" and refuse it — give --end/);
    const d = world({}, [kolInfo(U1)], none);
    assert.equal(closed(await go([...BASE, '--add-uid', U3, '--end', 'long', '--execute'], d)).code, 0);
    // a long-term strategy has no end to judge
    const long = world({}, [kolInfo(U1)], designatedRow(1, { end_time: '3000-01-01 00:00:00' }));
    assert.equal(closed(await go([...BASE, '--add-uid', U3, '--execute'], long)).code, 0);
});

test('commission: the page\'s unified range for a CHANGED value (0 to 80, the activity cap, a double\'s second value 0 to 80) and its low-commission wrapper (refused in the effect period, only warned in the warning period); a kept value is only warned about', async () => {
    const low = (status, limit) => ({ navigation: layeredNavigation({ low_cos_config: { low_cos_status: status, low_cos_time: '20990101', low_cos_rule_url: 'https://example.invalid/rule' } }), data: (rows) => Object.fromEntries(rows.map((r2) => [r2.product_id, { product_id: r2.product_id, cos_ratio: 5, bool_has_circle_strategy: false, low_cos_info: { low_cos_limit: limit } }])) });
    // the range
    for (const [to, words] of [
        ['81', /the commission 81 is outside the page's range 0-80 \(the page's unified form: 0 to 80\)/],
        ['10/81', /投放期佣金 81 is outside the page's range 0-80/],
    ]) {
        const p = world({}, [kolInfo(U1)], to.includes('/') ? doubleRow(1) : designatedRow(1));
        const r = closed(await go([...BASE, '--to', to, '--execute'], p));
        assert.match(states(r).detail, words, to);
        assert.equal(edits(p).length, 0, to);
    }
    // the activity cap of the product's limit entry (upper_limit_type 2, activity_upper_limit 3000 = 30)
    const capLimits = { orien_kol_cos_ratio_limit: { [P]: { lower_limit: 1, upper_limit: 50, upper_limit_type: 2, activity_upper_limit: 3000 } } };
    const cap = world({ limits: capLimits });
    const c = closed(await go([...BASE, '--to', '31', '--execute'], cap));
    assert.match(states(c).detail, /the commission 31 is outside the page's range 0-30 \(the page's unified form: 0 to the activity cap 30\)/);
    assert.equal(closed(await go([...BASE, '--to', '30', '--execute'], world({ limits: capLimits }))).code, 0);
    assert.deepEqual(cap.orient.limitReads, [{ product_ids: P, need_industry_category: 'false' }], 'allKolCosLimit is asked for this product only, and only when the commission changes');
    // the effect period: below the floor refused, at the floor fine
    const eff = world(low(2, 5));
    const e = closed(await go([...BASE, '--to', '4', '--execute'], eff));
    assert.match(states(e).detail, /the commission 4 is below the low-commission minimum 5: the shop is in its low-commission effect period \(low_cos_status 2\) and the page rejects it \(最低佣金5%\)/);
    assert.equal(edits(eff).length, 0);
    assert.equal(closed(await go([...BASE, '--to', '5', '--execute'], world(low(2, 5)))).code, 0);
    // the warning period: only a warning
    const warn = world(low(1, 5));
    const w = closed(await go([...BASE, '--to', '4', '--execute'], warn));
    assert.equal(w.code, 0, w.err);
    assert.equal(edits(warn).length, 1);
    const pre = closed(await go([...BASE, '--to', '4'], world(low(1, 5))));
    assert.match(states(pre).detail, /WARNING 低佣金门槛: the commission 4 is below the low-commission minimum 5: the shop is in its low-commission warning period \(low_cos_status 1\), where the page only warns/);
    // a KEPT value below the floor of the effect period: not refused here, the preview says the page would
    const kept = world({ ...low(2, 8) });
    const k = closed(await go([...BASE, '--add-uid', U3], kept));
    assert.equal(states(k).blocked, false);
    assert.match(states(k).detail, /WARNING 低佣金门槛: the kept the commission 6 is below the low-commission minimum 8 of the shop's low-commission effect period/);
    assert.deepEqual(kept.orient.limitReads, [], 'no limits are read when the commission is kept');
});

test('nothing to do: a request the strategy already reads as is is NO_CHANGE_NEEDED and sends nothing — the same commission, the same end', async () => {
    for (const argv of [[...BASE, '--to', '6'], [...BASE, '--end', '2026-10-21 23:59:59'], [...BASE, '--to', '6', '--end', '2026-10-21 23:59:59']]) {
        const p = world();
        const r = closed(await go([...argv, '--execute'], p));
        assert.equal(states(r).outcome, 'NO_CHANGE_NEEDED', argv.join(' '));
        assert.equal(r.code, 0);
        assert.equal(edits(p).length, 0);
        assert.equal(r.json().platformWrites, 0);
    }
    const long = world({}, [kolInfo(U1)], designatedRow(1, { end_time: '3000-01-01 00:00:00' }));
    assert.equal(states(closed(await go([...BASE, '--end', 'long', '--execute'], long))).outcome, 'NO_CHANGE_NEEDED');
    const dbl = world({}, [kolInfo(U1)], doubleRow(1));
    assert.equal(states(closed(await go([...BASE, '--to', '10/18', '--ad-requirement', '3,1', '--execute'], dbl))).outcome, 'NO_CHANGE_NEEDED');
    // a creator change is a change whatever the commission says
    const p = world();
    assert.equal(states(closed(await go([...BASE, '--to', '6', '--add-uid', U3, '--execute'], p))).outcome, 'VERIFIED_SUCCESS');
});

// ---------------------------------------------------------------------------------------------------------------------
// The read just before the send

test('conflict: a creator list that moved between the first read and the send — a creator added or removed meanwhile — is STATE_CONFLICT; nothing is sent', async () => {
    for (const [label, change] of [
        ['a creator joined', (st) => { st.orient_kols.push(kolInfo('7100000000000008')); }],
        ['a creator left', (st) => { st.orient_kols.splice(0, 1); }],
        ['a removal was scheduled', (st) => { st.orient_kols[1].del_time = TOMORROW_TEXT; }],
    ]) {
        let reads = 0;
        const p = world({
            override: (payload, st) => {
                if (payload.url.includes('getStrategyKolList')) {
                    reads += 1;
                    if (reads === 2) change({ orient_kols: p.orient.kols.get(SID) });
                }
                return undefined;
            },
        });
        const r = closed(await go([...BASE, '--add-uid', U3, '--execute'], p));
        assert.equal(states(r).outcome, 'STATE_CONFLICT', label);
        assert.match(states(r).detail, /the target moved between the first read and the write \(was \(status=1; kind=2; offers=3; grey=none; commission=1:6:0:0; ad=none; end=2026-10-21 23:59:59; pending=-; creators=2#[0-9a-f]{12}\), now \(status=1;/, label);
        assert.equal(edits(p).length, 0, label);
        assert.equal(r.code, 1, label);
    }
});

test('conflict: the row that moved (a commission, an end, 编辑 taken away, a strategy gone) is caught by the read just before the send', async () => {
    const at = async (change, argv = [...BASE, '--add-uid', U3]) => {
        let reads = 0;
        const p = world({
            override: (payload, st) => {
                if (payload.url.includes('getStrategyList')) { reads += 1; if (reads === 2) change(st); }
                return undefined;
            },
        });
        const r = closed(await go([...argv, '--execute'], p));
        assert.equal(edits(p).length, 0);
        return states(r);
    };
    const commission = await at((st) => { st.strategies[0].row.cos_ratio.cos_ratio = 7; });
    assert.equal(commission.outcome, 'STATE_CONFLICT');
    assert.match(commission.detail, /commission=1:6:0:0.*commission=1:7:0:0/);
    const end = await at((st) => { st.strategies[0].row.end_time = '2026-11-01 00:00:00'; });
    assert.equal(end.outcome, 'STATE_CONFLICT');
    const gone = await at((st) => { st.strategies.length = 0; });
    assert.equal(gone.outcome, 'STATE_CONFLICT');
    assert.match(gone.detail, /the strategy could not be re-read just before the write \(strategy 4000000000000000001 is not among the strategies the drawer lists for this product\); nothing was sent/);
    const noEdit = await at((st) => { st.strategies[0].row.operations = opsOf([1]); });
    assert.equal(noEdit.outcome, 'STATE_CONFLICT');
    assert.match(noEdit.detail, /just before the write the target is no longer offered this action: the row does not offer 编辑 \(operation 3\)/);
    const kind = await at((st) => { st.strategies[0].row.valid_kol_range = 3; });
    assert.equal(kind.outcome, 'STATE_CONFLICT');
    assert.match(kind.detail, /no longer offered this action: kind 3 \(条件圈选达人\) is not a designated-creator strategy/);
});

test('conflict: a dated end is judged against the clock of the moment just before the send too (the page\'s 3 minutes) — a run that waited too long for its reads does not send it', async () => {
    let late = false;
    const p = world({ override: (payload) => { if (payload.url.includes('getStrategyList') && p.orient.kolReads.length >= 1) late = true; return undefined; } });
    const r = closed(await go([...BASE, '--add-uid', U3, '--end', '2026-10-21 00:02:00', '--execute'], p, { now: () => (late ? NEAR_MIDNIGHT + 90_000 : NEAR_MIDNIGHT) }));
    assert.equal(states(r).outcome, 'STATE_CONFLICT');
    assert.match(states(r).detail, /just before the write the target is no longer offered this action: the end time 2026-10-21 00:02:00 is less than 3 minutes from now \(Beijing time\)/);
    assert.equal(edits(p).length, 0);
    // the same for the strategy's own end that is kept
    let late2 = false;
    const q = world({ override: (payload) => { if (payload.url.includes('getStrategyList') && q.orient.kolReads.length >= 1) late2 = true; return undefined; } }, [kolInfo(U1)], designatedRow(1, { end_time: '2026-10-21 00:02:00' }));
    const s = closed(await go([...BASE, '--add-uid', U3, '--execute'], q, { now: () => (late2 ? NEAR_MIDNIGHT + 90_000 : NEAR_MIDNIGHT) }));
    assert.equal(states(s).outcome, 'STATE_CONFLICT');
    assert.match(states(s).detail, /the strategy's own end time \(kept as it is\) 2026-10-21 00:02:00 is less than 3 minutes from now/);
    // and a long-term end needs no judgement
    const l = world();
    assert.equal(closed(await go([...BASE, '--add-uid', U3, '--end', 'long', '--execute'], l, { now: () => NOW + 365 * 86400e3 })).code, 0);
});

// ---------------------------------------------------------------------------------------------------------------------
// The read-back

test('read-back: a creator added with a future add_time (moved in from another strategy) is SCHEDULED — ACCEPTED_UNVERIFIED with the reason, the write sent once, no waiting (the list changed)', async () => {
    const p = world({ editAdd: 'scheduled' });
    const r = closed(await go([...BASE, '--add-uid', U3, '--execute'], p));
    assert.equal(r.code, 1, 'ACCEPTED_UNVERIFIED is not a success');
    assert.equal(states(r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(states(r).detail, /scheduled, not done yet: creator 7100000000000003 is listed with add_time 2026-10-21 00:00:00 after the list's now_time 2026-10-20 10:00:00: it takes effect then \(the page: 次日0点生效\)/);
    assert.equal(edits(p).length, 1);
    assert.deepEqual(p.sleeps, [], 'a changed list is not waited for');
    assert.equal(r.json().readBack.scheduled, true);
    assert.deepEqual(r.json().readBack.creators.addedListed, []);
});

test('read-back: a removal that is only scheduled (the creator stays listed with a del_time) is ACCEPTED_UNVERIFIED — never called done; a creator that is gone is', async () => {
    const p = world({ editRemoval: 'scheduled' }, [kolInfo(U1), kolInfo(U2)]);
    const r = closed(await go([...BASE, '--remove-uid', U2, '--execute'], p));
    assert.equal(states(r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(states(r).detail, /scheduled, not done yet: creator 7100000000000002 is still listed with del_time 2026-10-21 00:00:00: the removal is scheduled \(the page: 次日0点移除\), not done yet/);
    assert.deepEqual(p.sleeps, []);
    assert.deepEqual(r.json().readBack.creators.removedStillListed, []);
    // gone at once: verified
    const q = world({ editRemoval: 'gone' }, [kolInfo(U1), kolInfo(U2)]);
    assert.equal(states(closed(await go([...BASE, '--remove-uid', U2, '--execute'], q))).outcome, 'VERIFIED_SUCCESS');
    // one of two removals scheduled, the other gone: not a success either
    const mixed = world({ editRemoval: 'scheduled', afterEdit: () => { mixed.orient.kols.set(SID, mixed.orient.kols.get(SID).filter((x) => x.uid !== U2)); } }, [kolInfo(U1), kolInfo(U2), kolInfo(U3)]);
    const m = closed(await go([...BASE, '--remove-uid', `${U2},${U3}`, '--execute'], mixed));
    assert.equal(states(m).outcome, 'ACCEPTED_UNVERIFIED');
});

test('read-back: nothing changed (acknowledged, nothing applied) — the row and the list are read again after 3, 6, 10 and 15 seconds, then ACCEPTED_UNVERIFIED with what is not shown; the write is sent once', async () => {
    const p = world({ edit: 'ignored' });
    const r = closed(await go([...BASE, '--add-uid', U3, '--remove-uid', U1, '--to', '9', '--execute'], p));
    assert.equal(states(r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(p.sleeps, [3000, 6000, 10000, 15000]);
    assert.deepEqual(p.sleeps, [...LIST_WAITS_MS]);
    assert.match(states(r).detail, /the read-back does not show everything asked: it differs from the request: its commission is 6, not 9/);
    assert.match(states(r).detail, /1 of 1 added creator\(s\) are not listed yet \(7100000000000003\): the list lags, or the add is scheduled/);
    assert.match(states(r).detail, /1 of 1 removed creator\(s\) are still listed with no removal shown \(7100000000000001\)/);
    assert.equal(edits(p).length, 1, 'never sent again');
    assert.equal(r.json().readBack.reads, 5);
    assert.deepEqual(r.json().readBack.waitedMs, [3000, 6000, 10000, 15000]);
});

test('read-back: the lists lag (as the create\'s drawer did on the first real run) — it reads again after a pause and judges once the state shows: VERIFIED_SUCCESS after two pauses, after none when it shows at once', async () => {
    const lag = world({ editLag: 2 });
    const r = closed(await go([...BASE, '--add-uid', U3, '--remove-uid', U1, '--execute'], lag));
    assert.equal(states(r).outcome, 'VERIFIED_SUCCESS', states(r).detail);
    assert.deepEqual(lag.sleeps, [3000, 6000]);
    assert.equal(edits(lag).length, 1);
    const at = world({ editLag: 0 });
    assert.equal(states(closed(await go([...BASE, '--add-uid', U3, '--execute'], at))).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(at.sleeps, []);
    // a lag longer than the four waits: ACCEPTED_UNVERIFIED after all of them
    const long = world({ editLag: 9 });
    const l = closed(await go([...BASE, '--add-uid', U3, '--execute'], long));
    assert.equal(states(l).outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(long.sleeps, [3000, 6000, 10000, 15000]);
});

test('read-back: a lower commission that is only pending (the row keeps its value and shows edit_cos_text) is a scheduled decrease, not a failure and not a success; an increase is applied', async () => {
    const p = world({ editDecrease: 'pending' });
    const r = closed(await go([...BASE, '--to', '4', '--add-uid', U3, '--execute'], p));
    assert.equal(states(r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(states(r).detail, /scheduled, not done yet: the new commission is not applied yet and the row shows a pending adjustment \(4%\): the page takes a lower commission at 00:00 the next day \(its commission is 6, not 4\)/);
    assert.doesNotMatch(states(r).detail, /it differs from the request/);
    assert.deepEqual(p.sleeps, [], 'the list changed, so no waiting');
    const up = world({ editDecrease: 'pending' });
    assert.equal(states(closed(await go([...BASE, '--to', '9', '--execute'], up))).outcome, 'VERIFIED_SUCCESS');
    // a double: both values pending
    const d = world({ editDecrease: 'pending' }, [kolInfo(U1)], doubleRow(1));
    const dr = closed(await go([...BASE, '--to', '8/12', '--execute'], d));
    assert.equal(states(dr).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(states(dr).detail, /pending adjustment \(8% \/ 12%\)/);
});

test('read-back: what the platform did that was not asked — another creator gone, listed or leaving, another commission, another end, another kind — is reported and is never VERIFIED_SUCCESS', async () => {
    const run = async (afterEdit, argv = [...BASE, '--add-uid', U3], kols = [kolInfo(U1), kolInfo(U2)]) => {
        const p = world({ afterEdit: (st) => afterEdit(p, st) }, kols);
        const r = closed(await go([...argv, '--execute'], p));
        return states(r);
    };
    const gone = await run((p) => { p.orient.kols.get(SID).splice(0, 1); });
    assert.notEqual(gone.outcome, 'VERIFIED_SUCCESS');
    assert.match(gone.detail, /it differs from the request: 1 creator\(s\) that were not asked about are no longer listed/);
    const fresh = await run((p) => { p.orient.kols.get(SID).push(kolInfo('7100000000000008')); });
    assert.match(fresh.detail, /1 creator\(s\) that were not asked about are listed now/);
    const leaving = await run((p) => { p.orient.kols.get(SID)[0].del_time = TOMORROW_TEXT; });
    assert.match(leaving.detail, /1 creator\(s\) that were not asked about now show a scheduled removal/);
    const ratio = await run((p) => { p.strategies[0].row.cos_ratio.cos_ratio = 11; });
    assert.match(ratio.detail, /its commission is 11, not 6/);
    const end = await run((p) => { p.strategies[0].row.end_time = '2026-11-02 00:00:00'; });
    assert.match(end.detail, /its end_time is 2026-11-02 00:00:00, not 2026-10-21 23:59:59/);
    const kind = await run((p) => { p.strategies[0].row.valid_kol_range = 3; });
    assert.notEqual(kind.outcome, 'VERIFIED_SUCCESS');
    assert.match(kind.detail, /its kind is 3, not 2 \(指定达人\)/);
    // the added creator listed as if it were being removed
    const odd = await run((p) => { p.orient.kols.get(SID).find((k) => k.uid === U3).del_time = TOMORROW_TEXT; });
    assert.match(odd.detail, /creator 7100000000000003 is listed with del_time 2026-10-21 00:00:00, as if it were being removed/);
    // a ladder's values must read as they did
    const ladderMoved = world({ afterEdit: () => { ladderMoved.strategies[0].row.cos_ratio.cos_ratio = 12; } }, [kolInfo(U1)], ladderRow(1));
    const lm = closed(await go([...BASE, '--add-uid', U3, '--execute'], ladderMoved));
    assert.match(states(lm).detail, /its commission is 12, not the 10 it had/);
    assert.notEqual(states(lm).outcome, 'VERIFIED_SUCCESS');
});

test('read-back: a strategy that cannot be read back, a creator list that cannot (a shape that is not the code\'s) — said with the reason, ACCEPTED_UNVERIFIED; the list is not complete; the 投放内容要求 is not given back', async () => {
    let written = false;
    const unreadable = world({ afterEdit: () => { written = true; }, override: (payload) => (written && payload.url.includes('getStrategyKolList') ? rawAnswer(payload, rawEnvelope({ not: 'a list' })) : undefined) });
    const r = closed(await go([...BASE, '--add-uid', U3, '--execute'], unreadable));
    assert.equal(states(r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(states(r).detail, /not comparable: the creators of the strategy could not be read: .*SCHEMA_MISMATCH|not comparable: the creators of the strategy could not be read: .*not a list/s);
    // the drawer no longer lists the strategy
    const gone = world({ afterEdit: (st) => { st.strategies.length = 0; } });
    const g = closed(await go([...BASE, '--add-uid', U3, '--execute'], gone));
    assert.match(states(g).detail, /the strategy could not be read back from the product's drawer: the strategy is no longer among the strategies the drawer lists for this product/);
    assert.equal(states(g).outcome, 'ACCEPTED_UNVERIFIED');
    // the creator list after the write is not complete
    let after = false;
    const part = world({ afterEdit: () => { after = true; }, kolsTotal: (id, kols) => (after ? kols.length + 3 : kols.length) });
    const pr = closed(await go([...BASE, '--add-uid', U3, '--execute'], part));
    assert.match(states(pr).detail, /not comparable: the creator list is not complete \(3 rows, the answer's total is 6\)/);
    // a double whose row gives no 投放内容要求 back
    const dbl = world({ afterEdit: () => { dbl.strategies[0].row.strategy_info = {}; } }, [kolInfo(U1)], doubleRow(1));
    const d = closed(await go([...BASE, '--ad-requirement', '2', '--execute'], dbl));
    assert.match(states(d).detail, /not comparable: its 投放内容要求 \(strategy_info\.ad_requirement\) is not given back/);
    // masked uids after the write: the creators that are not listed cannot be told from the masked ones
    const masked = world({ afterEdit: () => { masked.orient.kols.set(SID, [kolInfo('AbCd1234==')]); } });
    const m = closed(await go([...BASE, '--add-uid', U3, '--execute'], masked));
    assert.match(states(m).detail, /the creator list shows uids that are not digits \(masked or encrypted\?\), so the creators that are not listed may be listed under another form/);
});

test('answer: a refusal is FAILED and read back unchanged; a wall at the write is 76 with the write on record; a lost connection is not a verdict by itself — the read-back says what is there', async () => {
    const refused = world({ edit: 'refuse' });
    const r = closed(await go([...BASE, '--add-uid', U3, '--execute'], refused));
    assert.equal(states(r).outcome, 'FAILED');
    assert.equal(r.code, 1);
    assert.deepEqual(listed(refused), [U1, U2], 'nothing changed');
    const wall = world({ edit: 'wall' });
    const w = closed(await go([...BASE, '--add-uid', U3, '--execute'], wall));
    assert.equal(w.code, 76, w.err);
    assert.equal(w.json().stop.kind, 'wall');
    assert.equal(edits(wall).length, 1);
    const lost = world({ edit: 'lost' });
    const l = closed(await go([...BASE, '--add-uid', U3, '--execute'], lost));
    assert.equal(edits(lost).length, 1, 'sent once');
    assert.notEqual(states(l).outcome, 'VERIFIED_SUCCESS', 'the answer was lost: the state read afterwards does not prove this write produced it');
    assert.ok(['INDETERMINATE', 'OBSERVED_DESIRED_STATE'].includes(states(l).outcome), states(l).outcome);
    assert.equal(l.code, 1);
});

// ---------------------------------------------------------------------------------------------------------------------
// The way back

test('restore: the result\'s restoreAgreement undoes the run — run as --agreement it puts the creators, the commission and the end back (the removal here is immediate)', async () => {
    const p = world({}, [kolInfo(U1), kolInfo(U2)]);
    const r = closed(await go([...BASE, '--add-uid', U3, '--remove-uid', U1, '--to', '9', '--end', '2026-12-31 23:59:59', '--execute'], p));
    assert.equal(states(r).outcome, 'VERIFIED_SUCCESS', states(r).detail);
    assert.deepEqual(listed(p).sort(), [U2, U3]);
    const back = r.json().restoreAgreement;
    assert.deepEqual(back, { product: P, id: SID, remove: [U3], add: [U1], platform: 'douyin', to: 6, end: '2026-10-21 23:59:59' });
    assert.ok(r.json().restoreNotes.some((n) => /a removal is scheduled for 00:00/.test(n)), JSON.stringify(r.json().restoreNotes));
    const undo = closed(await go(['--agreement', tmpFile(back), '--execute'], p));
    assert.equal(undo.code, 0, undo.err);
    assert.equal(states(undo).outcome, 'VERIFIED_SUCCESS', states(undo).detail);
    assert.deepEqual(listed(p).sort(), [U1, U2], 'the creators are back');
    assert.deepEqual(p.strategies[0].row.cos_ratio, { cos_ratio_type: 1, cos_ratio: 6, ladder_cos_ratio: 0, ladder_bar: 0 }, 'the commission is back');
    assert.equal(p.strategies[0].row.end_time, '2026-10-21 23:59:59', 'the end is back');
    // the agreement is for THIS command and names its target: it round-trips through the strict reader
    assert.deepEqual(edit.readEditAgreement(tmpFile(back)), { product: P, id: SID, add: [U1], remove: [U3], platform: 'douyin', to: 6, end: '2026-10-21 23:59:59', adRequirement: undefined, note: undefined });
});

test('restore: the previous commission is written as the command takes it (a double as n/m with its 投放内容要求, a fixed one as a number), the end as long or the text; parts the run did not change are not in it; the notes say what cannot be undone the same way', async () => {
    const dbl = world({}, [kolInfo(U1)], doubleRow(1, { end_time: '3000-01-01 00:00:00' }));
    const r = closed(await go([...BASE, '--to', '8', '--end', '2026-12-31 23:59:59', '--execute'], dbl));
    assert.deepEqual(r.json().restoreAgreement, { product: P, id: SID, to: '10/18', adRequirement: [1, 3], end: 'long' }, 'the double\'s 投放内容要求 is brought back with it: the double -> fixed edit dropped it');
    const ad = world({}, [kolInfo(U1)], doubleRow(1));
    const a = closed(await go([...BASE, '--ad-requirement', '2', '--execute'], ad));
    assert.deepEqual(a.json().restoreAgreement, { product: P, id: SID, adRequirement: [1, 3] });
    // a previous 投放内容要求 of none cannot be said to the command
    const none = world({}, [kolInfo(U1)], doubleRow(1, { strategy_info: { ad_requirement: [] } }));
    const n = closed(await go([...BASE, '--ad-requirement', '2', '--execute'], none));
    assert.deepEqual(n.json().restoreAgreement, { product: P, id: SID });
    assert.ok(n.json().restoreNotes.some((x) => /the previous 投放内容要求 was none, which --ad-requirement cannot say/.test(x)));
    // creators only: no commission, no end
    const only = world({}, [kolInfo(U1), kolInfo(U2, { app_id: 13 })]);
    const o = closed(await go([...BASE, '--remove-uid', `${U1},${U2}`, '--add-uid', U3, '--execute'], only));
    assert.deepEqual(o.json().restoreAgreement, { product: P, id: SID, remove: [U3], add: [U1, U2] });
    assert.ok(o.json().restoreNotes.some((x) => /the removed creators are of more than one platform/.test(x)));
    // a preview names the way back too (what undoing it would take); a refused run has none
    const pre = closed(await go([...BASE, '--add-uid', U3], world()));
    assert.deepEqual(pre.json().restoreAgreement, { product: P, id: SID, remove: [U3] });
    assert.ok(pre.json().restoreNotes.some((x) => /cannot be removed before it takes effect/.test(x)));
    const refused = closed(await go([...BASE, '--add-uid', U1], world()));
    assert.equal(refused.json().restoreAgreement, undefined);
    assert.deepEqual(a.json().restore, [], 'the base\'s restore is empty on purpose: the way back is the agreement above');
});

// ---------------------------------------------------------------------------------------------------------------------
// What a run says about itself, what it keeps to itself

test('run: one send, the write on record, the JSON content type, the identity advice on stderr only for a real write, and the request masks the uids', async () => {
    const p = world();
    const r = closed(await go([...BASE, '--add-uid', U3, '--execute'], p));
    assert.equal(r.json().platformWrites, 1);
    assert.equal(p.writes.length, 1);
    assert.deepEqual(p.writes[0].headers, [['Content-Type', 'application/json']]);
    assert.deepEqual(p.orient.checkHeaders, [[['Content-Type', 'application/json']]]);
    assert.match(r.err, /note: no identity check was requested for this write \(--expect-shop-id, and for 千川 also --expect-aavid\): it goes out as whichever login this transport carries/);
    assert.equal(r.json().request.body.add_users[0].user_id, '<digits>', 'the base masks identity keys in the request it prints');
    assert.equal(r.json().request.body.strategy_id, SID, 'the target\'s own id is kept');
    assert.deepEqual(posts(p), ['POST /pc/api/strategy/check/user', 'POST /pc/api/strategy/edit'], 'one check and one edit, nothing else is posted');
    const pre = closed(await go([...BASE, '--add-uid', U3], world()));
    assert.doesNotMatch(pre.err, /no identity check was requested/);
    assert.equal(pre.json().platformWrites, 0);
    assert.equal(pre.json().executed, false);
    // reads of a preview: the switches, the drawer, the creators, the product — and the one POST of the check; no write
    const q = world();
    closed(await go([...BASE, '--add-uid', U3], q));
    assert.deepEqual(q.writes, []);
    assert.deepEqual(q.log.map((l) => l.replace(/^(GET|POST) /, '')), ['/index/getUser', '/pc/api/strategy/navigation', '/pc/api/strategy/getStrategyList', '/pc/api/strategy/getStrategyKolList', '/pc/api/strategy/getPromotionData', '/pc/api/strategy/check/user'].filter((x) => q.log.some((l) => l.endsWith(x))));
});

test('run: nothing about a creator but the uid is ever printed — no nickname, no picture, no kol_info; the request is read from the strategy, never from the table', async () => {
    const p = world({}, [kolInfo(U1), kolInfo(U2)]);
    const r = closed(await go([...BASE, '--add-uid', U3, '--remove-uid', U1, '--execute'], p));
    assert.doesNotMatch(r.out + r.err, /测试达人|example\.invalid|u_name|img_url|encrypt_uid|kol_info/);
    assert.ok(!p.log.some((l) => l.includes('getDeliveredProductList')), 'the 已推广商品 table is not read: the edit starts from the drawer');
    assert.equal(p.orient.kolReads.length >= 2, true);
    assert.deepEqual(p.orient.kolReads[0], { product_id: P, strategy_id: SID, page: '1', pageSize: '2000' }, 'the page\'s own request for the whole list');
    assert.deepEqual(p.strategyReads[0], { page: '1', status: '0', product_id: P, pageSize: '50' }, 'the drawer\'s own request');
});

test('run: promotion-strategy-cos-ratio still refuses a designated strategy and now names this command', async () => {
    const p = world();
    const r = await runAt('promotion-strategy-cos-ratio', cosCmd, ['--product', P, '--id', SID, '--to', '9'], p);
    assert.match(item(r, SID).detail, /kind 2 \(指定达人\): a designated-creator strategy names its creators, so to change its commission reaches them/);
    assert.match(item(r, SID).detail, /use "buyin promotion-strategy-edit-designated --product <product id> --id <strategy id> --to <commission>", which changes a designated strategy the way the page's edit page does/);
    assert.equal(p.writes.length, 0);
});

// ---------------------------------------------------------------------------------------------------------------------
// The files say what they do

test('help and header: availability, evidence grade, the page\'s rules, what is narrower, the restore and the open questions are said; the CITE lines are exact', () => {
    const source = fs.readFileSync(new URL('../src/commands/buyin/promotion-strategy-edit-designated.mjs', import.meta.url), 'utf8');
    const head = source.split('\nimport ')[0];
    assert.match(head, /AVAILABILITY: implemented, registered in src\/cli\.mjs together with this file, and previewable .* verified OFFLINE against a fake platform .* NEVER been run against the platform and real execution is NOT authorized/s);
    assert.doesNotMatch(head, /registered-ready|not yet in src\/cli/);
    assert.match(head, /Evidence grade B/);
    assert.match(head, /Function BY-04\.31/);
    assert.match(head, /NOT KNOWN \(the open questions\)/);
    assert.match(head, /a ladder strategy \(阶梯佣金\) deletes cos_ratio_info\s+\/\/ and needs at least one added creator \(请至少添加一个达人\)|a ladder strategy \(阶梯佣金\) deletes cos_ratio_info/);
    assert.match(head, /the tag is the REMOVAL's: it takes effect after the submit, at 00:00 the next day/);
    assert.match(head, /added PLUS removed creators at most strategy_single_edit_limit .* the CHANGES,\s+\/\/ not the strategy's total/s);
    assert.match(head, /THIS command does \(a strategy without creators is closed or\s+\/\/ deleted: promotion-strategy-close \/ -delete --designated\), narrower than the page on purpose/);
    assert.match(head, /MOVE|"move" mode/);
    assert.match(head, /buyin promotion-strategy-create-designated --uid <creator>/);
    assert.match(head, /always sends the edit page's body, with the strategy's own terms where nothing changed/);
    assert.match(head, /RESTORE: the result's restoreAgreement is an agreement for THIS command/);
    assert.match(head, /the page's code shows no way to take back a submitted removal \(its 取消移除 undoes only a removal of the same session\)/);
    assert.match(head, /this tool does not\s+\/\/ add a creator whose removal is scheduled \(its own refusal: whether the page's check would take such a creator again is not shown\)/);
    assert.match(head, /An ADD TO A LADDER STRATEGY CANNOT BE UNDONE at all/);
    assert.match(head, /a double -> fixed edit DROPS the list/);
    assert.match(head, /while something asked is NOT SHOWN YET .* and nothing read contradicts it/s);
    assert.match(head, /never signs/);
    const cites = head.split('\n').filter((l) => l.startsWith('// CITE '));
    assert.ok(cites.length >= 35, `${cites.length} CITE lines`);
    for (const line of cites) {
        const m = /^\/\/ CITE (\S+) @(\d+) (.+)$/.exec(line);
        assert.ok(m && m[3].length <= 360, `a CITE line is "file @offset fragment": ${line.slice(0, 60)}`);
    }
    const help = edit.help.replace(/\s+/g, ' ');
    for (const piece of [
        '--product <id>', '--id <id>', '--add-uid <uids>', '--remove-uid <uids>', '--platform <p>', '--to <n>', '--ad-requirement <l>', '--end <e>', '--agreement <file>',
        '--ladder-bar, --ladder-to REFUSED, with the page\'s reason',
        'must be kind 2 (指定达人) and must offer 编辑 (operation 3) not greyed out',
        'POST /pc/api/strategy/edit',
        'more than strategy_single_edit_limit creators added plus removed',
        'A LADDER strategy (阶梯佣金) can only have creators ADDED',
        'ON PURPOSE, narrower than the page: a run that would leave the strategy no creator is refused',
        'are a MOVE in the page',
        'patiently (re-read after 3, 6, 10 and 15 seconds while something asked is not shown yet and nothing read contradicts it)',
        'An ADD TO A LADDER STRATEGY CANNOT BE UNDONE',
        'A double -> fixed edit DROPS the strategy\'s 投放内容要求',
        'this tool does not add a creator whose removal is scheduled: its own refusal',
        'VERIFIED_SUCCESS only when EVERY requested change reads back',
        'ACCEPTED_UNVERIFIED with that reason — never a success',
        'the result\'s restoreAgreement undoes the creator changes',
        'A removal scheduled for 00:00 may not be undoable the same way',
        'real execution is NOT authorized',
        'never run against the platform (evidence grade B)',
        'A write is sent once and never retried',
    ]) assert.ok(help.includes(piece), `the help says: ${piece}`);
    assert.doesNotMatch(source, /\b(PageTransport|HttpTransport)\b|ctx\.makeTransport|guard\s*:\s*false/);
});

test('header: every CITE line is what the script holds at that offset, word for word — checked where the bundle store is on the machine', (t) => {
    const store = path.join(os.homedir(), 'Desktop', 'douyin-engineering-evidence', 'bundles', 'buyin', 'lf3-fe.ecombdstatic.com', 'obj', 'ecom-cdn-default', 'ecom', 'alliance_shop', 'smallshop', 'small-shop', 'static', 'js');
    if (!fs.existsSync(store)) { t.skip('the script store is not on this machine'); return; }
    const source = fs.readFileSync(new URL('../src/commands/buyin/promotion-strategy-edit-designated.mjs', import.meta.url), 'utf8');
    const head = source.split('\nimport ')[0];
    const wrong = [];
    let checked = 0;
    for (const line of head.split('\n').filter((l) => l.startsWith('// CITE '))) {
        const m = /^\/\/ CITE (\S+) @(\d+) (.+)$/.exec(line);
        const file = path.join(store, m[1]);
        if (!fs.existsSync(file)) { wrong.push(`no script ${m[1]}`); continue; }
        checked += 1;
        const text = fs.readFileSync(file, 'utf8');
        if (!text.startsWith(m[3], Number(m[2]))) wrong.push(`${m[1]} @${m[2]} does not hold "${m[3].slice(0, 60)}…"`);
    }
    assert.deepEqual(wrong, []);
    assert.ok(checked >= 35, `${checked} cites were checked`);
});

// ---------------------------------------------------------------------------------------------------------------------
// More of the page's switches and of the read-back

test('commission: a second value alone, 投放内容要求 alone on a strategy that is not a double one, a row whose commission cannot be filled into the form, a seckill strategy', async () => {
    // the second value alone is a change (10/18 -> 10/22)
    const p = world({}, [kolInfo(U1)], doubleRow(1));
    const r = closed(await go([...BASE, '--to', '10/22', '--execute'], p));
    assert.equal(r.code, 0, r.err);
    assert.equal(edits(p)[0].cos_ratio_info.ladder_cos_ratio, 22);
    assert.equal(states(r).outcome, 'VERIFIED_SUCCESS', states(r).detail);
    // 投放内容要求 alone for a fixed strategy: the page draws it only for a double
    const q = world();
    const a = closed(await go([...BASE, '--ad-requirement', '2', '--execute'], q));
    assert.match(states(a).detail, /--ad-requirement \(投放内容要求\) is drawn by the page only for a double commission: this strategy would not be one/);
    assert.equal(edits(q).length, 0);
    // a commission type the form cannot be filled from
    const odd = world({}, [kolInfo(U1)], designatedRow(1, { cos_ratio: { cos_ratio_type: 9, cos_ratio: 6, ladder_cos_ratio: 0 } }));
    const o = closed(await go([...BASE, '--add-uid', U3, '--execute'], odd));
    assert.match(states(o).detail, /the row's commission type \(cos_ratio\.cos_ratio_type\) is 9, not 1 fixed, 2 ladder or 3 double: the edit form cannot be filled from it/);
    const none = world({}, [kolInfo(U1)], designatedRow(1, { cos_ratio: {} }));
    assert.match(states(closed(await go([...BASE, '--add-uid', U3], none))).detail, /the row's commission type \(cos_ratio\.cos_ratio_type\) is not stated/);
    // nothing to keep: a fixed row without its commission, a double row without its second value
    const noRatio = world({}, [kolInfo(U1)], designatedRow(1, { cos_ratio: { cos_ratio_type: 1 } }));
    assert.match(states(closed(await go([...BASE, '--add-uid', U3], noRatio))).detail, /the row carries no commission \(cos_ratio\.cos_ratio\): there is nothing to keep — give --to/);
    const noSecond = world({}, [kolInfo(U1)], doubleRow(1, { cos_ratio: { cos_ratio_type: 3, cos_ratio: 10 } }));
    assert.match(states(closed(await go([...BASE, '--end', 'long'], noSecond))).detail, /the row does not carry the double commission's second value \(cos_ratio\.ladder_cos_ratio\): there is nothing to keep — give --to <n>\/<m>/);
    const given = world({}, [kolInfo(U1)], doubleRow(1, { cos_ratio: { cos_ratio_type: 3, cos_ratio: 10 } }));
    assert.equal(closed(await go([...BASE, '--to', '10/20', '--execute'], given)).code, 0, 'giving the commission is the way out');
    // a strategy a seckill activity made: the page asks first; the preview says so, a run with --execute is the answer
    const seckill = world({}, [kolInfo(U1)], designatedRow(1, { source: 6 }));
    const s = closed(await go([...BASE, '--add-uid', U3], seckill));
    assert.equal(states(s).blocked, false);
    assert.match(states(s).detail, /WARNING this strategy was created by a seckill activity \(source 6\): the page asks 确认编辑推广策略？/);
    // and nothing is said of an ordinary one
    assert.doesNotMatch(states(closed(await go([...BASE, '--add-uid', U3], world()))).detail, /seckill/);
});

test('precondition: a strategy of another kind is refused for its kind alone — no misleading word about the product of the form, which is not read', async () => {
    const p = world({}, [kolInfo(U1)], designatedRow(1, { valid_kol_range: 1 }));
    const r = closed(await go([...BASE, '--add-uid', U3], p));
    assert.doesNotMatch(states(r).detail, /not among the products the edit form gets/);
    assert.equal(p.orient.dataReads.length, 0);
});

test('read-back: a commission that reads as another type or another second value after the write is reported; a wall met while reading the drawer after the write ends the run with 76', async () => {
    const type = world({ afterEdit: () => { type.strategies[0].row.cos_ratio = { cos_ratio_type: 3, cos_ratio: 9, ladder_cos_ratio: 20, ladder_bar: 0 }; } });
    const t1 = closed(await go([...BASE, '--to', '9', '--execute'], type));
    assert.match(states(t1).detail, /its commission type is 3, not 1/);
    const second = world({ afterEdit: () => { second.strategies[0].row.cos_ratio.ladder_cos_ratio = 99; } }, [kolInfo(U1)], doubleRow(1));
    const t2 = closed(await go([...BASE, '--to', '12/20', '--execute'], second));
    assert.match(states(t2).detail, /its second value is 99, not 20/);
    // a fixed commission whose second value reads as something else than none
    const fixed = world({ afterEdit: () => { fixed.strategies[0].row.cos_ratio.ladder_cos_ratio = 5; } });
    const t3 = closed(await go([...BASE, '--to', '9', '--execute'], fixed));
    assert.match(states(t3).detail, /its second value is 5, not none/);
    let written = false;
    const walled = world({ afterEdit: () => { written = true; }, override: (payload) => (written && payload.url.includes('getStrategyList') ? rawAnswer(payload, {}, { status: 429 }) : undefined) });
    const w = closed(await go([...BASE, '--add-uid', U3, '--execute'], walled));
    assert.equal(w.code, 76, w.err);
    assert.equal(edits(walled).length, 1);
    assert.equal(w.json().stop.writeSent, true);
});

test('restore: a removed creator of 西瓜头条 is added back as a xigua creator; a douyin one as douyin', async () => {
    const p = world({}, [kolInfo(U1), kolInfo(U2, { app_id: 13 })]);
    const r = closed(await go([...BASE, '--remove-uid', U2, '--execute'], p));
    assert.deepEqual(r.json().restoreAgreement, { product: P, id: SID, add: [U2], platform: 'xigua' });
    const q = world({}, [kolInfo(U1), kolInfo(U2)]);
    const s = closed(await go([...BASE, '--remove-uid', U2, '--execute'], q));
    assert.deepEqual(s.json().restoreAgreement, { product: P, id: SID, add: [U2], platform: 'douyin' });
    // the restore runs: the xigua creator comes back with app_id 13
    const back = closed(await go(['--agreement', tmpFile(r.json().restoreAgreement), '--execute'], p));
    assert.equal(back.code, 0, back.err);
    assert.deepEqual(edits(p)[1].add_users, [addUser(U2, 13)]);
});

test('read-back: a 投放内容要求 that reads as another list after the write is reported', async () => {
    const p = world({ afterEdit: () => { p.strategies[0].row.strategy_info = { ad_requirement: [1] }; } }, [kolInfo(U1)], doubleRow(1));
    const r = closed(await go([...BASE, '--ad-requirement', '2,3', '--execute'], p));
    assert.notEqual(states(r).outcome, 'VERIFIED_SUCCESS');
    assert.match(states(r).detail, /its 投放内容要求 is 1 真人出镜, not 2 本人口播, 3 必须原创/);
});

test('usage: an agreement\'s empty list of creators is no creators (absent); a restore of a run that only added or only removed has just the one list', async () => {
    const p = world();
    const r = closed(await go(['--agreement', tmpFile({ product: P, id: SID, add: [U3], remove: [] }), '--execute'], p));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(edits(p)[0].del_users, []);
    usage(await go(['--agreement', tmpFile({ product: P, id: SID, add: [], remove: [] })], world()));
});

// ---------------------------------------------------------------------------------------------------------------------
// The fix round of the independent review

test('review 1: a double -> fixed edit DROPS the 投放内容要求 — the preview, the desired state and the result say so, and the restoreAgreement brings the list back with the double commission', async () => {
    const p = world({}, [kolInfo(U1)], doubleRow(1));
    const pre = closed(await go([...BASE, '--to', '8'], p));
    assert.match(states(pre).detail, /fixed commission 8%, 投放内容要求 none \(the double's 1 真人出镜, 3 必须原创 is DROPPED: a fixed commission carries none, as the page's body has it\)/);
    assert.match(states(pre).desiredValue, /is DROPPED/);
    assert.deepEqual(pre.json().change.adRequirement, { from: [1, 3], to: [], dropped: 'a fixed commission carries no 投放内容要求: the double\'s list is dropped (the restoreAgreement brings it back)' });
    assert.deepEqual(pre.json().restoreAgreement, { product: P, id: SID, to: '10/18', adRequirement: [1, 3] });
    assert.deepEqual(edits(p), [], 'a preview sends nothing');
    // the run: the body has [] (as the page's), the list is gone from the row, and the restore puts it back
    const r = closed(await go([...BASE, '--to', '8', '--execute'], p));
    assert.equal(states(r).outcome, 'VERIFIED_SUCCESS', states(r).detail);
    assert.deepEqual(edits(p)[0].cos_ratio_info.ad_requirement, []);
    assert.deepEqual(p.strategies[0].row.strategy_info.ad_requirement, []);
    const undo = closed(await go(['--agreement', tmpFile(r.json().restoreAgreement), '--execute'], p));
    assert.equal(states(undo).outcome, 'VERIFIED_SUCCESS', states(undo).detail);
    assert.deepEqual(p.strategies[0].row.cos_ratio, { cos_ratio_type: 3, cos_ratio: 10, ladder_cos_ratio: 18, ladder_bar: 0 });
    assert.deepEqual(p.strategies[0].row.strategy_info.ad_requirement, [1, 3], 'the list is back');
    // a double that has no list drops nothing: no word about it, nothing to restore
    const none = world({}, [kolInfo(U1)], doubleRow(1, { strategy_info: { ad_requirement: [] } }));
    const n = closed(await go([...BASE, '--to', '8'], none));
    assert.doesNotMatch(states(n).detail, /DROPPED/);
    assert.equal(n.json().change.adRequirement, undefined);
    assert.deepEqual(n.json().restoreAgreement, { product: P, id: SID, to: '10/18' });
    // a double -> double edit drops nothing either
    const dd = closed(await go([...BASE, '--to', '12/20'], world({}, [kolInfo(U1)], doubleRow(1))));
    assert.doesNotMatch(states(dd).detail, /DROPPED/);
});

test('review 2: adding a creator to a LADDER strategy cannot be undone — the preview and the result say so, and no restoreAgreement is offered (its removal would always be refused)', async () => {
    const p = world({}, [kolInfo(U1)], ladderRow(1));
    const pre = closed(await go([...BASE, '--add-uid', U3], p));
    assert.match(states(pre).detail, /WARNING NOT REVERSIBLE: an add to a ladder strategy cannot be undone, by the page or by this tool — the page disables 移除 for a ladder strategy and this command refuses removals there; closing or deleting the strategy \("promotion-strategy-close \/ -delete --designated"\) is the only way back, and no restoreAgreement is offered/);
    assert.equal(pre.json().restoreAgreement, undefined);
    assert.match(pre.json().restoreNotes[0], /an add to a ladder strategy cannot be undone, by the page or by this tool/);
    assert.equal(pre.json().change.reversible, false);
    const r = closed(await go([...BASE, '--add-uid', U3, '--execute'], p));
    assert.equal(r.code, 0, r.err);
    assert.equal(r.json().restoreAgreement, undefined);
    assert.equal(r.json().restoreNotes.length, 1);
    assert.deepEqual(r.json().restore, []);
    assert.match(r.json().undoHint, /^no restoreAgreement is offered for this run/, 'the undo hint does not promise a restoreAgreement that is not there');
    // the removal the restore would have been is refused by the command, as the page does
    const back = closed(await go([...BASE, '--remove-uid', U3, '--execute'], p));
    assert.equal(states(back).blocked, true);
    // a fixed strategy keeps its restore
    const fixed = closed(await go([...BASE, '--add-uid', U3], world()));
    assert.deepEqual(fixed.json().restoreAgreement, { product: P, id: SID, remove: [U3] });
    assert.doesNotMatch(states(fixed).detail, /NOT REVERSIBLE/);
    assert.equal(fixed.json().change.reversible, undefined);
    assert.match(fixed.json().undoHint, /^the result's restoreAgreement undoes the creator changes/);
});

test('review 3: an added creator whose add_time or whose list now_time is missing cannot be told to be effective — ACCEPTED_UNVERIFIED with that reason, never VERIFIED_SUCCESS; the waiting ends (it is not a lag)', async () => {
    for (const [mode, words] of [['untimed', /add_time missing, now_time 2026-10-20 10:00:00/], ['nonow', /add_time 2026-10-20 10:00:00, now_time missing/]]) {
        const p = world({ editAdd: mode });
        const r = closed(await go([...BASE, '--add-uid', U3, '--execute'], p));
        assert.equal(states(r).outcome, 'ACCEPTED_UNVERIFIED', mode);
        assert.match(states(r).detail, /not comparable: creator 7100000000000003 is listed, but its add_time or the list's now_time is not given/, mode);
        assert.match(states(r).detail, words, mode);
        assert.match(states(r).detail, /so when the add takes effect is not known/, mode);
        assert.deepEqual(p.sleeps, [], `${mode}: a read that cannot be compared is not waited for`);
        assert.equal(edits(p).length, 1);
    }
    // with both given and in order it is effective
    assert.equal(states(closed(await go([...BASE, '--add-uid', U3, '--execute'], world()))).outcome, 'VERIFIED_SUCCESS');
});

test('review 4: the read-back keeps waiting while something asked is not shown yet and nothing read contradicts it — a row that is updated while the creator list lags (and the other way round) is read again on the 3 / 6 / 10 / 15 s schedule', async () => {
    const kolLag = world({ editKolLag: 2 });
    const a = closed(await go([...BASE, '--add-uid', U3, '--remove-uid', U1, '--to', '9', '--execute'], kolLag));
    assert.equal(states(a).outcome, 'VERIFIED_SUCCESS', states(a).detail);
    assert.deepEqual(kolLag.sleeps, [3000, 6000], 'the row showed at once; the creators came on the third read');
    const rowLag = world({ editRowLag: 3 });
    const b = closed(await go([...BASE, '--add-uid', U3, '--to', '9', '--end', '2026-12-31 23:59:59', '--execute'], rowLag));
    assert.equal(states(b).outcome, 'VERIFIED_SUCCESS', states(b).detail);
    assert.deepEqual(rowLag.sleeps, [3000, 6000, 10000], 'the creators showed at once; the row came on the fourth read');
    // a lag that outlasts the four waits is still ACCEPTED_UNVERIFIED, the write sent once
    const long = world({ editKolLag: 99 });
    const c = closed(await go([...BASE, '--add-uid', U3, '--to', '9', '--execute'], long));
    assert.equal(states(c).outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(long.sleeps, [3000, 6000, 10000, 15000]);
    assert.equal(edits(long).length, 1);
    // only the removal lags: still listed with no removal shown is waited for
    const del = world({ editKolLag: 1 }, [kolInfo(U1), kolInfo(U2)]);
    const d = closed(await go([...BASE, '--remove-uid', U2, '--execute'], del));
    assert.equal(states(d).outcome, 'VERIFIED_SUCCESS', states(d).detail);
    assert.deepEqual(del.sleeps, [3000]);
    // a contradiction ends the waiting: the platform set another commission while the creators lag
    const odd = world({ editKolLag: 99, afterEdit: () => { odd.strategies[0].row.cos_ratio.cos_ratio = 11; } });
    const o = closed(await go([...BASE, '--add-uid', U3, '--to', '9', '--execute'], odd));
    assert.notEqual(states(o).outcome, 'VERIFIED_SUCCESS');
    assert.match(states(o).detail, /its commission is 11, not 9/);
    assert.deepEqual(odd.sleeps, [], 'a value that is neither the old nor the requested one is not a lag');
    // an end that reads as neither the old one nor the requested one ends it too
    const endOdd = world({ editKolLag: 99, afterEdit: () => { endOdd.strategies[0].row.end_time = '2026-11-02 00:00:00'; } });
    const eo = closed(await go([...BASE, '--add-uid', U3, '--end', '2026-12-31 23:59:59', '--execute'], endOdd));
    assert.match(states(eo).detail, /its end_time is 2026-11-02 00:00:00, not 2026-12-31 23:59:59/);
    assert.deepEqual(endOdd.sleeps, []);
    // a read that cannot be compared (the creator list is not complete) ends it, although the row still reads as before
    let writtenYet = false;
    const incomplete = world({ editRowLag: 99, afterEdit: () => { writtenYet = true; }, kolsTotal: (id, kols) => (writtenYet ? kols.length + 3 : kols.length) });
    const inc = closed(await go([...BASE, '--add-uid', U3, '--to', '9', '--execute'], incomplete));
    assert.match(states(inc).detail, /not comparable: the creator list is not complete/);
    assert.deepEqual(incomplete.sleeps, [], 'what cannot be compared is not waited for');
    // an unasked creator that moved ends it too
    const moved = world({ editKolLag: 99, afterEdit: () => { moved.orient.kols.get(SID).splice(0, 1); } }, [kolInfo(U1), kolInfo(U2)]);
    closed(await go([...BASE, '--add-uid', U3, '--execute'], moved));
    assert.deepEqual(moved.sleeps, []);
    // a scheduled add or removal, a pending decrease and a read that cannot be compared are answers, not lags
    const scheduled = world({ editAdd: 'scheduled' });
    closed(await go([...BASE, '--add-uid', U3, '--execute'], scheduled));
    assert.deepEqual(scheduled.sleeps, []);
    const pending = world({ editDecrease: 'pending' });
    closed(await go([...BASE, '--to', '4', '--execute'], pending));
    assert.deepEqual(pending.sleeps, []);
    // while one thing is scheduled and another still lags, the lagging one is waited for
    const mixed = world({ editAdd: 'scheduled', editKolLag: 99, editRemoval: 'gone' }, [kolInfo(U1), kolInfo(U2)]);
    closed(await go([...BASE, '--add-uid', U3, '--remove-uid', U2, '--execute'], mixed));
    assert.deepEqual(mixed.sleeps, [3000, 6000, 10000, 15000]);
});

test('review 5: fixed -> double with a 投放内容要求 restores to fixed (which sends [] itself): the restoreAgreement is { to } and there is no note to clear the list in the page; only a double -> double edit from none has it', async () => {
    const p = world();
    const r = closed(await go([...BASE, '--to', '10/18', '--ad-requirement', '2', '--execute'], p));
    assert.equal(states(r).outcome, 'VERIFIED_SUCCESS', states(r).detail);
    assert.deepEqual(r.json().restoreAgreement, { product: P, id: SID, to: 6 });
    assert.equal(r.json().restoreNotes, undefined, JSON.stringify(r.json().restoreNotes));
    const undo = closed(await go(['--agreement', tmpFile(r.json().restoreAgreement), '--execute'], p));
    assert.equal(states(undo).outcome, 'VERIFIED_SUCCESS', states(undo).detail);
    assert.deepEqual(p.strategies[0].row.cos_ratio, { cos_ratio_type: 1, cos_ratio: 6, ladder_cos_ratio: 0, ladder_bar: 0 });
    assert.deepEqual(p.strategies[0].row.strategy_info.ad_requirement, [], 'the list is gone with the double');
    // a double that had none, given a list: restoring to a double with none cannot be said, and the note says so
    const none = world({}, [kolInfo(U1)], doubleRow(1, { strategy_info: { ad_requirement: [] } }));
    const n = closed(await go([...BASE, '--ad-requirement', '2', '--execute'], none));
    assert.match(n.json().restoreNotes.join(' '), /the previous 投放内容要求 was none, which --ad-requirement cannot say: clear it in the page/);
    // the same commission edit of a strategy that was a double keeps the note off when the list was there
    const had = world({}, [kolInfo(U1)], doubleRow(1));
    assert.equal(closed(await go([...BASE, '--ad-requirement', '2', '--execute'], had)).json().restoreNotes, undefined);
});

test('review 6: a row with a pending commission adjustment — the preview warns that the edit re-sends the current commission, and the read-back compares the pending markers before and after: one that is gone (or changed) is not a success', async () => {
    const pendingRow = (over = {}) => designatedRow(1, { edit_cos_text: '5%', ...over });
    const pre = closed(await go([...BASE, '--add-uid', U3], world({}, [kolInfo(U1)], pendingRow())));
    assert.match(states(pre).detail, /WARNING the row shows a pending commission adjustment \(edit_cos_text "5%"\): this edit re-sends the strategy's current commission, as the page's form would, and what that does to the pending adjustment was never seen — the read-back says if it is gone/);
    const dbl = closed(await go([...BASE, '--add-uid', U3], world({}, [kolInfo(U1)], doubleRow(1, { edit_cos_text: '9%', edit_cos_text_ad: '15%' }))));
    assert.match(states(dbl).detail, /pending commission adjustment \(edit_cos_text "9%", edit_cos_text_ad "15%"\)/);
    // no warning for a row without one, nor for a ladder (the page's body carries no commission for it)
    const plain = closed(await go([...BASE, '--add-uid', U3], world()));
    assert.doesNotMatch(states(plain).detail, /pending commission adjustment/);
    const ladder = closed(await go([...BASE, '--add-uid', U3], world({}, [kolInfo(U1)], ladderRow(1, { edit_cos_text: '5%' }))));
    assert.doesNotMatch(states(ladder).detail, /pending commission adjustment/);
    // the platform keeps it: verified
    const kept = world({}, [kolInfo(U1)], pendingRow());
    const k = closed(await go([...BASE, '--add-uid', U3, '--execute'], kept));
    assert.equal(states(k).outcome, 'VERIFIED_SUCCESS', states(k).detail);
    assert.equal(kept.strategies[0].row.edit_cos_text, '5%');
    // the edit clears it: not a success, and the words say what
    const cleared = world({ editPending: 'cleared' }, [kolInfo(U1)], pendingRow());
    const c = closed(await go([...BASE, '--add-uid', U3, '--execute'], cleared));
    assert.equal(states(c).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(states(c).detail, /it differs from the request: the pending adjustment \(5%\) that the row showed before the write is gone/);
    assert.deepEqual(cleared.sleeps, [], 'a contradiction is not waited for');
    // the platform changes it
    const changed = world({ afterEdit: () => { changed.strategies[0].row.edit_cos_text = '4%'; } }, [kolInfo(U1)], pendingRow());
    const ch = closed(await go([...BASE, '--add-uid', U3, '--execute'], changed));
    assert.match(states(ch).detail, /the pending adjustment of the row changed from 5% to 4%/);
    // a write that changes the commission itself may clear it: not flagged
    const own = world({ editPending: 'cleared' }, [kolInfo(U1)], pendingRow());
    const o = closed(await go([...BASE, '--to', '5', '--execute'], own));
    assert.equal(states(o).outcome, 'VERIFIED_SUCCESS', states(o).detail);
    // a pending marker that was there before explains nothing: a commission not applied with the same pending is a lag / a refusal, not a "scheduled" change
    const same = world({ edit: 'ignored' }, [kolInfo(U1)], pendingRow());
    const s2 = closed(await go([...BASE, '--to', '9', '--execute'], same));
    assert.doesNotMatch(states(s2).detail, /scheduled, not done yet: the new commission is not applied yet/);
    assert.match(states(s2).detail, /it differs from the request: its commission is 6, not 9/);
});

test('review 9: what the run is built with is pinned — restorable false (the base\'s restore stays empty on purpose), one target, the watched and the expected fields of the read-back', async () => {
    const p = world();
    const r = closed(await go([...BASE, '--add-uid', U3, '--execute'], p));
    assert.deepEqual(r.json().restore, []);
    assert.ok(r.json().notes.some((n) => /restore is empty on purpose \(restorable: false\)/.test(n)), JSON.stringify(r.json().notes));
    assert.match(states(r).detail, /Checked unchanged: strategyId, kind \(these fields only/, 'strategyId and kind are watched');
    // status is EXPECTED to move (待生效 -> 生效中): reported, not a side effect
    const q = world({ afterEdit: () => { q.strategies[0].row.status = 4; } });
    const s = closed(await go([...BASE, '--add-uid', U3, '--execute'], q));
    assert.equal(states(s).outcome, 'VERIFIED_SUCCESS', states(s).detail);
    assert.match(states(s).detail, /Expected change also observed: status: 1 -> 4/);
    assert.doesNotMatch(states(s).detail, /Checked unchanged: [^(]*status/);
    // one target: the source says so (a single plan cannot show the limit by itself)
    const source = fs.readFileSync(new URL('../src/commands/buyin/promotion-strategy-edit-designated.mjs', import.meta.url), 'utf8');
    assert.match(source, /maxTargets: 1, restorable: false,/);
    assert.match(source, /watchFields: \['strategyId', 'kind'\], expectFields: \['status'\],/);
});
