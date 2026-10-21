import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as cosRatio from '../src/commands/buyin/promotion-cos-ratio.mjs';
import * as deleteCmd from '../src/commands/buyin/promotion-delete.mjs';
import * as createCmd from '../src/commands/buyin/promotion-create.mjs';
import * as strategyCreateCmd from '../src/commands/buyin/promotion-strategy-create.mjs';
import { dualRow, held, item, makePlatform, nOf, noStrategyRow, pid, promo, rawAnswer, row, run, strat } from './buyin-write-harness.mjs';

// promotion-delete, promotion-create, promotion-strategy-create and the double commission of promotion-cos-ratio: what the generic matrix of
// test/buyin-write-promotion.test.mjs does not say — the absence read-back and its proof, partial answers of the create endpoints, per-product
// commissions, the double commission's second value. The requests are what the page's own front-end code builds (grade B); the fake platform answers only
// shapes that code (or a capture) shows. Every run asserts that the transports it made were all closed.

const CMD = { 'promotion-cos-ratio': cosRatio, 'promotion-delete': deleteCmd, 'promotion-create': createCmd, 'promotion-strategy-create': strategyCreateCmd };
const go = (name, argv, platform, opts) => run(name, CMD[name], argv, platform, opts);
const closed = (r, made = 1) => { assert.equal(r.made, made, 'transports made'); assert.equal(r.closed, made, 'transports closed'); return r; };
const usage = (r) => { assert.equal(r.code, 2, r.err); assert.equal(r.made, 0, 'a usage error makes no transport'); assert.deepEqual(r.platform.log, [], 'and sends nothing'); return r; };
const tmpFile = (obj, name = 'agreement.json') => { const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dy-by-agreement-')), name); fs.writeFileSync(f, typeof obj === 'string' ? obj : JSON.stringify(obj)); return f; };
const ids = (...ns) => ns.map(pid).join(',');
const posts = (platform) => platform.log.filter((l) => l.startsWith('POST'));
const LIST = 'GET /pc/api/promotion/getDeliveredProductList';

// ---------------------------------------------------------------------------------------------------------------------
// promotion-delete

test('promotion-delete: a promoting product (status 2) is blocked — "推广中商品，不支持删除" — and so is a pending close, which leaves status 2; the others are deleted', async () => {
    const p = makePlatform({ rows: [row(1, { status: 4 }), row(2), row(3, { is_next_day_close: true }), row(4, { status: 3 }), row(5, { status: 6 })] });
    const r = closed(await go('promotion-delete', ['--id', ids(1, 2, 3, 4, 5), '--execute'], p));
    assert.deepEqual(p.writes[0].body, { promotion_ids: [promo(1), promo(4), promo(5)] }, 'a promoting product is not in the request');
    assert.equal(p.writes[0].path, '/pc/api/promotion/batch_del');
    for (const n of [2, 3]) {
        assert.equal(item(r, pid(n)).blocked, true);
        assert.equal(item(r, pid(n)).outcome, 'FAILED');
        assert.equal(item(r, pid(n)).notSent, true);
        assert.match(item(r, pid(n)).detail, /status 2 \(推广中\): the page disables 删除 for a promoting product/);
        assert.ok(held(p, pid(n)), 'a promoting product is still there');
    }
    for (const n of [1, 4, 5]) {
        assert.equal(item(r, pid(n)).outcome, 'VERIFIED_SUCCESS');
        assert.equal(held(p, pid(n)), undefined);
    }
    assert.equal(r.json().overall, 'PARTIAL');
    assert.equal(r.code, 1);
});

test('promotion-delete: a delete is irreversible and says so — restorable false, no restore list, the way to promote again in the result and in the help', async () => {
    const p = makePlatform({ rows: [row(1, { status: 3 })] });
    const pre = closed(await go('promotion-delete', ['--id', pid(1)], p));
    assert.match(item(pre, pid(1)).detail, /DELETE, which cannot be undone.*strategies are cleared with it.*moves back to 未推广商品/);
    assert.equal(pre.json().irreversible, true);
    assert.match(pre.json().restoreHint, /nothing restores a deleted promotion or its strategies.*promotion-create.*promotion-strategy-create/);
    const r = closed(await go('promotion-delete', ['--id', pid(1), '--execute'], p));
    assert.equal(item(r, pid(1)).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r, pid(1)).observedValue, null, 'the row is absent: nothing was observed');
    assert.deepEqual(r.json().restore, []);
    assert.equal(r.json().irreversible, true);
    assert.match((r.json().notes ?? []).join(' '), /restore is empty on purpose/);
    assert.match(deleteCmd.help, /IT CANNOT BE UNDONE/);
    assert.match(deleteCmd.help, /is a DELETE, not a pause and not a close/);
    assert.match(deleteCmd.help.split('\n')[0], /cannot be undone/);
    assert.match(deleteCmd.help, /the page's PromotionDel \/ BatchPromotionDel/);
});

test('promotion-delete: "gone" is only claimed when the re-read answer is COMPLETE — a partial answer (a product_info filter that was not applied) proves no absence', async () => {
    // a table of 30 rows, the filter ignored: the answer holds 20 of them, so a product missing from it may simply be on the next page
    const table = Array.from({ length: 30 }, (_, i) => row(i + 1, { status: 4 }));
    const partial = makePlatform({ rows: table, filter: false });
    const a = closed(await go('promotion-delete', ['--id', pid(1), '--execute'], partial));
    assert.equal(held(partial, pid(1)), undefined, 'the fake did delete it');
    assert.equal(item(a, pid(1)).outcome, 'ACCEPTED_UNVERIFIED', 'the platform said nothing wrong, and the read-back could not show the absence');
    assert.match(item(a, pid(1)).detail, /re-read did not return this target/);
    assert.equal(a.code, 1);
    assert.notEqual(a.json().overall, 'VERIFIED');
    // a small table the filter cannot matter for: the whole table comes back, so the absence is a fact
    const small = makePlatform({ rows: [row(1, { status: 4 }), row(2, { status: 4 })], filter: false });
    const b = closed(await go('promotion-delete', ['--id', pid(1), '--execute'], small));
    assert.equal(item(b, pid(1)).outcome, 'VERIFIED_SUCCESS');
    // the row is still there: never gone
    const still = makePlatform({ rows: [row(1, { status: 4 })], write: 'ignored' });
    const c = closed(await go('promotion-delete', ['--id', pid(1), '--execute'], still));
    assert.equal(item(c, pid(1)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(c, pid(1)).detail, /a later read still shows the previous value/);
});

test('promotion-delete: a row that comes back with another state is reported as that state, never as gone; a refusal the object contradicts is INDETERMINATE', async () => {
    const soft = makePlatform({ rows: [row(1, { status: 4 })], afterWrite: (st) => { st.rows.push(row(1, { status: 99 })); } });
    const a = closed(await go('promotion-delete', ['--id', pid(1), '--execute'], soft));
    assert.equal(item(a, pid(1)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(a, pid(1)).detail, /a later read shows status=99 is_next_day_close=false is_one_day_close=false, which is neither the previous value/);
    assert.equal(item(a, pid(1)).observedValue, 'status=99 is_next_day_close=false is_one_day_close=false');
    // the platform says no, and the product is gone anyway: the refusal and the object disagree
    const p = makePlatform({ rows: [row(1, { status: 4 })], override: (payload, st) => {
        if (payload.url.includes('/pc/api/promotion/del')) { st.rows = []; st.writes.push({ path: '/pc/api/promotion/del' }); return rawAnswer(payload, { st: 2001, code: 2001, msg: '删除失败', data: {} }); }
        return undefined;
    } });
    const b = closed(await go('promotion-delete', ['--id', pid(1), '--execute'], p));
    assert.equal(item(b, pid(1)).outcome, 'INDETERMINATE');
    assert.match(item(b, pid(1)).detail, /the platform REFUSED this write \(code 2001 — 删除失败\), but a later read shows the requested value/);
    assert.equal(b.code, 1);
    // two products, one refused by name is not possible (the answer names nobody), so both read back per target
    const both = makePlatform({ rows: [row(1, { status: 4 }), row(2, { status: 4 })], write: 'partial' });
    const c = closed(await go('promotion-delete', ['--id', ids(1, 2), '--execute'], both));
    assert.equal(item(c, pid(1)).outcome, 'ACCEPTED_UNVERIFIED', 'the first one was not deleted');
    assert.equal(item(c, pid(2)).outcome, 'VERIFIED_SUCCESS');
    assert.equal(c.json().overall, 'UNCERTAIN', 'one target is not confirmed');
});

// ---------------------------------------------------------------------------------------------------------------------
// promotion-create

test('promotion-create: a product that already has a row has a promotion — NO_CHANGE_NEEDED, nothing sent for it; the others are created and read back as rows', async () => {
    const p = makePlatform({ rows: [row(1)], unpromoted: [pid(2), pid(3)] });
    const pre = closed(await go('promotion-create', ['--id', ids(1, 2, 3)], p));
    assert.deepEqual(pre.json().items.map((it) => [it.outcome, it.currentValue]), [['NO_CHANGE_NEEDED', 'status=2 is_next_day_close=false is_one_day_close=false'], ['PREVIEW', '(no promotion row)'], ['PREVIEW', '(no promotion row)']]);
    assert.deepEqual(pre.json().request.body, { product_ids: ids(2, 3), filter_tag: '' }, 'the product that has a promotion is not in the request');
    const r = closed(await go('promotion-create', ['--id', ids(1, 2, 3), '--execute'], p));
    assert.deepEqual(p.writes[0].body, { product_ids: ids(2, 3), filter_tag: '' });
    assert.deepEqual(r.json().items.map((it) => it.outcome), ['NO_CHANGE_NEEDED', 'VERIFIED_SUCCESS', 'VERIFIED_SUCCESS']);
    assert.equal(item(r, pid(2)).observedValue, 'status=3 is_next_day_close=false is_one_day_close=false', 'what the new promotion shows is reported, not assumed');
    assert.deepEqual(r.json().restore, []);
    assert.match(r.json().next, /buyin promotion-strategy-create/);
    assert.match(r.json().undoHint, /buyin promotion-delete/);
    assert.equal(r.code, 0);
});

test('promotion-create: the platform decides which products may be promoted — one it leaves out of succ_product_ids is FAILED with the page\'s reading, the others are verified', async () => {
    const partial = makePlatform({ rows: [], unpromoted: [pid(1), pid(2)], write: 'partial' });
    const a = closed(await go('promotion-create', ['--id', ids(1, 2), '--execute'], partial));
    assert.equal(item(a, pid(1)).outcome, 'FAILED');
    assert.match(item(a, pid(1)).detail, /not among data\.succ_product_ids: the page reads that as an abnormal product for which nothing was created/);
    assert.match(item(a, pid(1)).detail, /A later read reported no value for this field/);
    assert.equal(item(a, pid(2)).outcome, 'VERIFIED_SUCCESS');
    assert.equal(a.json().overall, 'PARTIAL');
    assert.equal(a.code, 1);
    assert.equal(posts(partial).length, 1);
    // a product that is not in the platform's list of promotable ones
    const stranger = makePlatform({ rows: [], unpromoted: [pid(1)] });
    const b = closed(await go('promotion-create', ['--id', ids(1, 2), '--execute'], stranger));
    assert.equal(item(b, pid(1)).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(b, pid(2)).outcome, 'FAILED');
    assert.equal(held(stranger, pid(2)), undefined);
    // an error that names no product: the listed one cannot be called accepted, the read-back only observes
    const anon = makePlatform({ rows: [], unpromoted: [pid(1), pid(2)], write: 'partial-anon' });
    const c = closed(await go('promotion-create', ['--id', ids(1, 2), '--execute'], anon));
    assert.deepEqual(c.json().items.map((it) => it.outcome), ['FAILED', 'OBSERVED_DESIRED_STATE']);
    assert.match(c.err, /有商品状态异常/, 'the platform\'s words are in a note');
    assert.equal(c.code, 1);
    // the answer says nothing at all: unreadable, the read-back decides
    const silent = makePlatform({ rows: [], unpromoted: [pid(1)], override: (payload, st) => {
        if (payload.url.includes('promotionCreate')) { st.writes.push({ path: 'promotionCreate' }); st.rows.push(noStrategyRow(1)); return rawAnswer(payload, { st: 0, code: 0, msg: '', data: {} }); }
        return undefined;
    } });
    const d = closed(await go('promotion-create', ['--id', pid(1), '--execute'], silent));
    assert.match(d.json().anomalies.join(), /neither data\.succ_product_ids nor data\.error_result/);
    assert.equal(item(d, pid(1)).outcome, 'OBSERVED_DESIRED_STATE');
});

test('F2: on a PARTIAL answer nobody can tell a product has no promotion — promotion-create sends NOTHING for it (preview and run), whether it is promoted beyond the first page or not promoted at all', async () => {
    // the product_info filter is not applied (it has never been seen answering) and the table is longer than the page: 30 rows, 20 answered
    const beyond = [...Array.from({ length: 24 }, (_, i) => row(i + 100)), row(1), ...Array.from({ length: 5 }, (_, i) => row(i + 200))]; // the target's promotion is row 25
    for (const [label, table, unpromoted] of [['promoted beyond the first page', beyond, []], ['not promoted at all', Array.from({ length: 30 }, (_, i) => row(i + 21)), [pid(1)]]]) {
        const p = makePlatform({ rows: table, unpromoted, filter: false });
        const pre = closed(await go('promotion-create', ['--id', pid(1)], p));
        assert.equal(item(pre, pid(1)).unlocated, true, label);
        assert.match(item(pre, pid(1)).detail, /whether product \d+ already has a promotion cannot be told.*holds 20 of its 30 rows.*product_info filter may not have been applied.*nothing is sent for it/, label);
        assert.equal(pre.json().request, undefined, `${label}: nothing a run would send`);
        assert.deepEqual(p.log, [LIST], `${label}: the preview reads once`);
        const r = closed(await go('promotion-create', ['--id', pid(1), '--execute'], p));
        assert.equal(p.writes.length, 0, `${label}: no write was sent`);
        assert.deepEqual(p.log.filter((l) => l.startsWith('POST')), [], label);
        assert.equal(item(r, pid(1)).outcome, 'FAILED', label);
        assert.equal(item(r, pid(1)).notSent, true, label);
        assert.equal(r.json().platformWrites, 0, label);
        assert.equal(r.json().request, undefined, label);
        assert.equal(p.rows.length, table.length, `${label}: nothing was created either`);
        assert.equal(r.code, 1, label);
    }
});

test('F2: the answer being COMPLETE is what proves a product has no promotion — with or without the product_info filter; a partial answer still lets a product that HAS a row through as "already promoted"', async () => {
    // the filter is not applied but the whole table is on the first page (5 rows, total 5): "no row" is proven, the promotion is created
    const small = makePlatform({ rows: [row(21), row(22), row(23), row(24), row(25)], unpromoted: [pid(1)], filter: false });
    const a = closed(await go('promotion-create', ['--id', pid(1), '--execute'], small));
    assert.equal(small.writes.length, 1);
    assert.equal(item(a, pid(1)).outcome, 'VERIFIED_SUCCESS');
    assert.equal(a.json().lookup.rowsAnswered, 5);
    assert.match(a.json().lookup.note, /product_info filter may not have been applied/, 'reported, but it does not stop a complete answer');
    // a partial answer that holds the target's row: positive evidence needs no completeness — nothing to create, nothing sent
    const beyond = [row(1), ...Array.from({ length: 29 }, (_, i) => row(i + 100))];
    const b = makePlatform({ rows: beyond, filter: false });
    const has = closed(await go('promotion-create', ['--id', ids(1, 9), '--execute'], b));
    assert.deepEqual(has.json().items.map((it) => it.outcome), ['NO_CHANGE_NEEDED', 'FAILED'], 'the promoted one needs no change, the one that cannot be told is not sent');
    assert.equal(b.writes.length, 0);
    assert.match(item(has, pid(9)).detail, /cannot be told/);
});

test('F2: the read just before the send is held to the same rule — a first read that proved the absence and a re-read that is partial is STATE_CONFLICT, nothing sent', async () => {
    let n = 0;
    const p = makePlatform({
        rows: [], unpromoted: [pid(1)],
        drift: (st) => { n += 1; if (n === 2) { st.filter = false; for (let i = 0; i < 25; i += 1) st.rows.push(row(i + 100)); } },
    });
    const r = closed(await go('promotion-create', ['--id', pid(1), '--execute'], p));
    assert.equal(item(r, pid(1)).outcome, 'STATE_CONFLICT');
    assert.match(item(r, pid(1)).detail, /could not be re-read just before the write \(no row for product \d+ on a partial answer.*holds 20 of its 25 rows.*nothing was sent/);
    assert.equal(p.writes.length, 0);
    assert.equal(r.json().platformWrites, 0);
    assert.equal(r.code, 1);
});

test('promotion-create: an agreement lists the products with "to": "create"; the run says what to do next', async () => {
    const p = makePlatform({ rows: [], unpromoted: [pid(1), pid(2)] });
    const file = tmpFile({ targets: [{ id: pid(1), to: 'create', note: 'first' }, { id: pid(2), to: 'create' }] });
    const r = closed(await go('promotion-create', ['--agreement', file, '--execute'], p));
    assert.deepEqual(p.writes[0].body, { product_ids: ids(1, 2), filter_tag: '' });
    assert.deepEqual(r.json().items.map((it) => it.outcome), ['VERIFIED_SUCCESS', 'VERIFIED_SUCCESS']);
    assert.match(createHelp(), /Restore: none as a list/);
    assert.match(createHelp(), /未推广商品/);
});
const createHelp = () => createCmd.help;

// ---------------------------------------------------------------------------------------------------------------------
// promotion-strategy-create

test('promotion-strategy-create: a public strategy is only for a row the page offers 批量新增策略 (status 2 or 3) that has NO all-creator strategy yet', async () => {
    const rows = [noStrategyRow(1), row(2), row(3, { status: 4 }), row(4, { status: 6 }), noStrategyRow(5, { status: 2 }), noStrategyRow(6, { cos_ratio: 12 })];
    const p = makePlatform({ rows });
    const r = closed(await go('promotion-strategy-create', ['--id', ids(1, 2, 3, 4, 5, 6), '--to', '30', '--execute'], p));
    assert.deepEqual(p.writes[0].body.product_ids, ids(1, 5), 'only the rows without a strategy, status 2 or 3');
    assert.equal(item(r, pid(6)).blocked, true);
    assert.match(item(r, pid(6)).detail, /the row shows a commission \(cos_ratio 12, above the page's "none" of -1\), which the page reads as a public commission that already exists/);
    assert.match(item(r, pid(2)).detail, /already carries an all-creator strategy \(strategy_id is set\).*promotion-cos-ratio/);
    assert.match(item(r, pid(3)).detail, /status 4 \(抖店下架\): the page's 批量新增策略 is enabled only for status 2 and 3/);
    assert.match(item(r, pid(4)).detail, /status 6 \(平台清退\)/);
    assert.deepEqual([1, 2, 3, 4, 5, 6].map((n) => item(r, pid(n)).outcome), ['VERIFIED_SUCCESS', 'FAILED', 'FAILED', 'FAILED', 'VERIFIED_SUCCESS', 'FAILED']);
    assert.equal(r.json().overall, 'PARTIAL');
    assert.equal(held(p, pid(1)).strategy_id, strat(1));
    assert.equal(held(p, pid(5)).cos_ratio, 30);
    assert.equal(held(p, pid(2)).cos_ratio, 23, 'a product that has a strategy is untouched');
});

test('promotion-strategy-create: each product may have its own commission (an agreement); the arrays of the body run in the order of product_ids and each value is read back', async () => {
    const p = makePlatform({ rows: [noStrategyRow(1), noStrategyRow(2), noStrategyRow(3)] });
    const file = tmpFile({ targets: [{ id: pid(1), to: 30 }, { id: pid(2), to: 12 }, { id: pid(3), to: '7' }] });
    const r = closed(await go('promotion-strategy-create', ['--agreement', file, '--execute'], p));
    assert.deepEqual(p.writes[0].body.all_kol_strategy.cos_ratio, [30, 12, 7]);
    assert.deepEqual(p.writes[0].body.all_kol_strategy.cos_ratio_info.map((x) => x.cos_ratio), [30, 12, 7]);
    assert.equal(p.writes[0].body.product_ids, ids(1, 2, 3));
    assert.deepEqual([1, 2, 3].map((n) => held(p, pid(n)).cos_ratio), [30, 12, 7]);
    assert.deepEqual(r.json().items.map((it) => [it.desiredValue, it.observedValue, it.outcome]), [['30', '30', 'VERIFIED_SUCCESS'], ['12', '12', 'VERIFIED_SUCCESS'], ['7', '7', 'VERIFIED_SUCCESS']]);
    assert.match(item(r, pid(1)).detail, /Expected change also observed: status: 3 -> 2; strategyId: null -> 3000000000000000001/);
    assert.deepEqual(r.json().restore, []);
    assert.match(r.json().undoHint, /promotion-strategy-state --product .*promotion-strategy-close --product .*promotion-strategy-delete/s, 'the commands that exist are named');
    assert.doesNotMatch(r.json().undoHint, /no command does that yet/);
});

test('promotion-strategy-create: answers per product — a product named in error_strategy is FAILED with its words, a shortfall nobody is named for leaves everyone unknown, a strategy that reads another commission is not a success', async () => {
    const named = makePlatform({ rows: [noStrategyRow(1), noStrategyRow(2)], write: 'partial' });
    const a = closed(await go('promotion-strategy-create', ['--id', ids(1, 2), '--to', '30', '--execute'], named));
    assert.equal(item(a, pid(1)).outcome, 'FAILED');
    assert.match(item(a, pid(1)).detail, /^策略创建失败/);
    assert.equal(item(a, pid(2)).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(named.writes[0].body.all_kol_strategy.cos_ratio, [30, 30]);
    assert.equal(a.json().overall, 'PARTIAL');
    const anon = makePlatform({ rows: [noStrategyRow(1), noStrategyRow(2)], write: 'partial-anon' });
    const b = closed(await go('promotion-strategy-create', ['--id', ids(1, 2), '--to', '30', '--execute'], anon));
    assert.deepEqual(b.json().items.map((it) => it.outcome), ['INDETERMINATE', 'OBSERVED_DESIRED_STATE']);
    assert.match(b.err, /1 of the 2 products got no strategy and the answer does not say which/);
    const other = makePlatform({ rows: [noStrategyRow(1)], afterWrite: (st) => { st.rows[0].cos_ratio = 31; st.rows[0].cos_info.cos_ratio = 31; } });
    const c = closed(await go('promotion-strategy-create', ['--id', pid(1), '--to', '30', '--execute'], other));
    assert.equal(item(c, pid(1)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(c, pid(1)).detail, /a later read shows 31, which is neither the previous value \(status=3 strategy=none cos_ratio=-1\) nor the requested 30/);
    // the status that a new strategy leaves is not part of what is asked for: a strategy with the commission is the requested state
    const sticky = makePlatform({ rows: [noStrategyRow(1)], afterWrite: (st) => { st.rows[0].status = 3; } });
    const d = closed(await go('promotion-strategy-create', ['--id', pid(1), '--to', '30', '--execute'], sticky));
    assert.equal(item(d, pid(1)).outcome, 'VERIFIED_SUCCESS');
    assert.doesNotMatch(item(d, pid(1)).detail, /status: 3 -> 2/);
});

test('promotion-strategy-create: an answer shaped the way the CREATE PAGE reads it — an empty error_strategy list and succ_strategy_count, no succ_product_count — is an acknowledgement: the run is VERIFIED, not an uncertain one', async () => {
    const answering = (data) => makePlatform({
        rows: [noStrategyRow(1), noStrategyRow(2)],
        override: (payload, st) => {
            if (!payload.url.includes('/pc/api/strategy/create')) return undefined;
            const body = JSON.parse(payload.body);
            st.writes.push({ method: 'POST', path: '/pc/api/strategy/create', body });
            body.product_ids.split(',').forEach((id, i) => {
                const r = st.rows.find((x) => x.product_id === id);
                r.strategy_id = strat(nOf(id));
                r.strategy_info = { kol_type: [1], all_strategy_id: r.strategy_id, strategy_kol_num: 1, kol_infos: [] };
                r.cos_ratio = body.all_kol_strategy.cos_ratio[i];
                r.cos_info = { ...r.cos_info, cos_ratio: r.cos_ratio, all_cos_ratio_type: 1 };
                r.status = 2;
            });
            return rawAnswer(payload, { st: 0, code: 0, msg: '', data, extra: {} });
        },
    });
    for (const data of [{ succ_strategy_count: 2, error_strategy: [] }, { error_strategy: [] }]) {
        const p = answering(data);
        const r = closed(await go('promotion-strategy-create', ['--id', ids(1, 2), '--to', '30', '--execute'], p));
        assert.equal(r.code, 0, `${JSON.stringify(data)}: ${r.err}`);
        assert.equal(r.json().overall, 'VERIFIED', JSON.stringify(data));
        assert.deepEqual(r.json().items.map((it) => it.outcome), ['VERIFIED_SUCCESS', 'VERIFIED_SUCCESS'], JSON.stringify(data));
        assert.deepEqual(r.json().anomalies ?? [], [], JSON.stringify(data));
        assert.equal(posts(p).length, 1);
    }
    // a strategies count that does not add up is still an uncertain run, decided by the read-back
    const off = answering({ succ_strategy_count: 1, error_strategy: [] });
    const o = closed(await go('promotion-strategy-create', ['--id', ids(1, 2), '--to', '30', '--execute'], off));
    assert.equal(o.code, 1);
    assert.deepEqual(o.json().items.map((it) => it.outcome), ['OBSERVED_DESIRED_STATE', 'OBSERVED_DESIRED_STATE'], 'the answer cannot be tied to a target, so the read-back only observes');
    assert.match(o.err, /1 of the 2 products got no strategy and the answer does not say which/);
    assert.equal(o.json().overall, 'UNCERTAIN');
    // and with only succ_strategy_count (no list at all) the page's own success test does not hold: unreadable, never VERIFIED
    const noList = answering({ succ_strategy_count: 2 });
    const l = closed(await go('promotion-strategy-create', ['--id', ids(1, 2), '--to', '30', '--execute'], noList));
    assert.equal(l.code, 1);
    assert.match(l.json().anomalies.join(), /data\.succ_product_count is missing or not a whole number/);
    assert.equal(l.json().overall, 'UNCERTAIN');
});

test('F1: promotion-strategy-create sends the CREATE PAGE\'s body (the page the 批量新增策略 button opens), and its help says which flow that is — not the popup\'s, not the button\'s own request', async () => {
    const p = makePlatform({ rows: [noStrategyRow(1), noStrategyRow(2)] });
    const r = closed(await go('promotion-strategy-create', ['--id', ids(1, 2), '--to', '30', '--execute'], p));
    const body = p.writes[0].body;
    assert.deepEqual(Object.keys(body), ['is_check_swap', 'product_ids', 'all_kol_strategy', 'orient_kol_strategy', 'condition_circle_strategy']);
    assert.deepEqual(body.all_kol_strategy.cos_ratio_info, [30, 30].map((c) => ({ cos_ratio: c, ladder_cos_ratio: 0, cos_ratio_type: 1, ad_requirement: [] })));
    assert.equal(JSON.stringify(body).includes('is_support_edit'), false);
    assert.deepEqual(r.json().request.body, body, 'the request the result shows is the one that was sent');
    // the help is the honest statement of the evidence
    const help = strategyCreateCmd.help;
    assert.match(help, /"批量新增策略".*only opens the full create page/s, 'the button sends nothing itself');
    assert.match(help, /the create page's submit builds|body the create page's submit builds/);
    assert.match(help, /风险达人佣金 popup.*different body.*not used/s, 'the popup that also calls StrategyCreate is named and set aside');
    assert.doesNotMatch(help, /whole number from 1 to 50 \(whole percent: the page's own check\)/, 'the edit modals\' check is not this flow\'s');
    assert.doesNotMatch(help, /the 公开佣金 modal in create mode/);
    assert.match(help, /--to <n>.*this tool's bound/s);
    assert.match(help, /per-product range.*not read here/s);
});

test('promotion-strategy-create: the way back names the commands that exist — strategy-state for the id, strategy-close (reversible with -recover) or -delete — in the help, the header and the result; the result lists the strategy each product shows after the create', async () => {
    const p = makePlatform({ rows: [noStrategyRow(1), noStrategyRow(2)] });
    const r = closed(await go('promotion-strategy-create', ['--id', ids(1, 2), '--to', '30', '--execute'], p));
    const hint = r.json().undoHint;
    assert.match(hint, /buyin promotion-strategy-state --product <product id>.*buyin promotion-strategy-close --product <product id> --id <strategy id>.*buyin promotion-strategy-recover.*buyin promotion-strategy-delete.*cannot be undone/s);
    assert.doesNotMatch(hint, /no command does that yet|wait for/);
    assert.deepEqual(r.json().createdStrategies, [{ productId: pid(1), strategyId: strat(1) }, { productId: pid(2), strategyId: strat(2) }], 'the strategy each product shows after the create, as the main table reads it');
    const help = strategyCreateCmd.help;
    assert.match(help, /Restore: none as a list\. Read the new strategy's id with "buyin promotion-strategy-state --product <product id>"/);
    assert.match(help, /promotion-strategy-close --product <product id> --id <strategy id>.*"buyin promotion-strategy-recover".*"buyin promotion-strategy-delete" \(cannot be undone\)/s);
    assert.doesNotMatch(help, /no command does that yet|those commands wait for|evidence request E\d/);
    // the source file says the same (its header is what a developer reads)
    const source = fs.readFileSync(new URL('../src/commands/buyin/promotion-strategy-create.mjs', import.meta.url), 'utf8');
    assert.doesNotMatch(source, /no\s+command does that yet|registered and previewable once|ready to register|evidence request E\d/);
    // every command it points at exists
    for (const name of ['promotion-strategy-state', 'promotion-strategy-close', 'promotion-strategy-recover', 'promotion-strategy-delete']) {
        assert.ok(fs.existsSync(new URL(`../src/commands/buyin/${name}.mjs`, import.meta.url)), `${name} exists`);
        assert.match(hint + help, new RegExp(`buyin ${name}`), `${name} is named`);
    }
    // a preview created nothing, so it lists nothing
    const pre = closed(await go('promotion-strategy-create', ['--id', pid(1), '--to', '30'], makePlatform({ rows: [noStrategyRow(1)] })));
    assert.equal(pre.json().createdStrategies, undefined);
    assert.match(pre.json().undoHint, /promotion-strategy-close/);
    // a write that created nothing lists nothing either
    const none = closed(await go('promotion-strategy-create', ['--id', pid(1), '--to', '30', '--execute'], makePlatform({ rows: [noStrategyRow(1)], write: 'ignored' })));
    assert.equal(none.json().createdStrategies, undefined);
});

test('promotion-create: the help and the preview name the page\'s own button (新增策略 / 批量新增策略, not "推广") and state what was never seen as not seen — a row appearing in 已推广商品 and a new promotion having no strategy are expectations, not facts', async () => {
    const help = createCmd.help;
    assert.match(help, /the row button "新增策略" \/ the batch button "批量新增策略" — the page's StrategyPromotionCreate, which the page treats as step 1 of creating\s+a strategy/);
    assert.doesNotMatch(help, /"推广" of a row/);
    assert.doesNotMatch(help, /which adds the product to the shop's\s+promotion table/);
    assert.match(help, /Whether and how a row then appears in 已推广商品 was never seen/);
    assert.doesNotMatch(help, /evidence request E\d/);
    const source = fs.readFileSync(new URL('../src/commands/buyin/promotion-create.mjs', import.meta.url), 'utf8');
    assert.doesNotMatch(source, /"推广" of a row|registered and previewable once|ready to register|evidence request E\d/);
    const p = makePlatform({ rows: [], unpromoted: [pid(1)] });
    const pre = closed(await go('promotion-create', ['--id', pid(1)], p));
    assert.doesNotMatch(item(pre, pid(1)).detail, /the page's 推广/);
    assert.match(item(pre, pid(1)).detail, /send the page's StrategyPromotionCreate for it \(what the 新增策略 button calls first\); the platform decides whether the product may be promoted/);
    const r = closed(await go('promotion-create', ['--id', pid(1), '--execute'], p));
    assert.doesNotMatch(r.json().next, /a new promotion has no commission strategy/);
    assert.match(r.json().next, /whether a new promotion has an all-creator commission strategy was never seen.*buyin promotion-strategy-create --id <product id> --to <commission>/);
});

test('F1: the commission bound of promotion-strategy-create is the tool\'s own and says so — the edit modals\' 1-50 message is not quoted as this flow\'s check; promotion-cos-ratio keeps the modals\' check', async () => {
    for (const bad of ['0', '51', '12.5']) {
        const r = usage(await go('promotion-strategy-create', ['--id', pid(1), '--to', bad], makePlatform({ rows: [noStrategyRow(1)] })));
        assert.match(r.err, /whole number from 1 to 50 \(this tool's bound for a create: the create form's fallback range/, bad);
        assert.match(r.err, /per-product range .* not read here; the platform decides/, bad);
        assert.doesNotMatch(r.err, /the page's own check|佣金率范围1%-50%/, bad);
    }
    const c = usage(await go('promotion-cos-ratio', ['--id', pid(1), '--to', '51'], makePlatform()));
    assert.match(c.err, /the page's own check: 佣金率必须为整数, 佣金率范围1%-50%/, 'the edit modals\' own check, quoted where it is the page\'s');
});

test('promotion-strategy-create: the commission is a whole number from 1 to 50; the row\'s low-commission minimum is shown, not enforced', async () => {
    for (const bad of ['0', '51', '12.5', '', ' ', '1e1', 'abc', '-3', '007']) {
        usage(await go('promotion-strategy-create', ['--id', pid(1), '--to', bad], makePlatform({ rows: [noStrategyRow(1)] })));
    }
    for (const good of ['1', '50', ' 12 ']) {
        const r = closed(await go('promotion-strategy-create', ['--id', pid(1), '--to', good], makePlatform({ rows: [noStrategyRow(1)] })));
        assert.equal(r.code, 0);
    }
    const low = makePlatform({ rows: [noStrategyRow(1, { low_cos_limit_info: { has_low_cos_strategy: true, low_cos_limit: 40, is_low_cos_all_strategy: true } })] });
    const r = closed(await go('promotion-strategy-create', ['--id', pid(1), '--to', '30'], low));
    assert.match(item(r, pid(1)).detail, /low-commission minimum is 40: the page rejects a lower commission while the shop is in its low-commission period; this command does not check that/);
    assert.equal(item(r, pid(1)).blocked, false);
    // an agreement whose commission is not a commission is a usage error before anything is made
    usage(await go('promotion-strategy-create', ['--agreement', tmpFile({ targets: [{ id: pid(1), to: 99 }] })], makePlatform()));
    usage(await go('promotion-strategy-create', ['--agreement', tmpFile({ targets: [{ id: pid(1), to: 'create' }] })], makePlatform()));
});

test('promotion-strategy-create: the low-commission minimum is printed only where it is ABOVE the requested commission — a minimum of 0 (the captured rows), a lower one, an equal one and an absent one print nothing', async () => {
    const at = (limit) => makePlatform({ rows: [noStrategyRow(1, limit === undefined ? { low_cos_limit_info: undefined } : { low_cos_limit_info: { has_low_cos_strategy: true, low_cos_limit: limit, is_low_cos_all_strategy: true } })] });
    for (const limit of [0, 10, 30, undefined]) {
        const r = closed(await go('promotion-strategy-create', ['--id', pid(1), '--to', '30'], at(limit)));
        assert.doesNotMatch(item(r, pid(1)).detail, /low-commission minimum/, `minimum ${limit}`);
    }
    const r = closed(await go('promotion-strategy-create', ['--id', pid(1), '--to', '30'], at(31)));
    assert.match(item(r, pid(1)).detail, /The row's low-commission minimum is 31: the page rejects a lower commission while the shop is in its low-commission period; this command does not check that/);
});

test('promotion-cos-ratio: the double commission\'s "second value" timing note is for a change of the SECOND value only; a pending marker shown after a write is reported per product, and only for the products that show one', async () => {
    const same = closed(await go('promotion-cos-ratio', ['--id', pid(1), '--to', '26', '--ad-to', '28'], makePlatform({ rows: [dualRow(1, 28)] })));
    assert.doesNotMatch(item(same, pid(1)).detail, /second value takes effect/, 'the second value stays: nothing to say about when it changes');
    assert.match(item(same, pid(1)).detail, /An increase takes effect at once/);
    const moved = closed(await go('promotion-cos-ratio', ['--id', pid(1), '--to', '26', '--ad-to', '29'], makePlatform({ rows: [dualRow(1, 28)] })));
    assert.match(item(moved, pid(1)).detail, /The page does not say when a change of the second value takes effect/);
    const fixedOne = closed(await go('promotion-cos-ratio', ['--id', pid(1), '--to', '30'], makePlatform({ rows: [row(1)] })));
    assert.doesNotMatch(item(fixedOne, pid(1)).detail, /second value/, 'a fixed commission has no second value');
    // the pending marker after the write: only product 1 shows one
    const p = makePlatform({ rows: [row(1), row(2)], afterWrite: (st) => { st.rows[0].cos_info.edit_cos = '40%'; } });
    const r = closed(await go('promotion-cos-ratio', ['--id', ids(1, 2), '--to', '40', '--execute'], p));
    assert.deepEqual(r.json().pendingAfterWrite, [{ productId: pid(1), pendingCos: '40%', pendingCosAd: null }]);
    const both = makePlatform({ rows: [dualRow(1, 28), row(2)], afterWrite: (st) => { st.rows[0].cos_info.edit_cos_ad = '31%'; } });
    const b = closed(await go('promotion-cos-ratio', ['--id', pid(1), '--to', '26', '--ad-to', '31', '--execute'], both));
    assert.deepEqual(b.json().pendingAfterWrite, [{ productId: pid(1), pendingCos: null, pendingCosAd: '31%' }]);
    // nobody shows one: the key is not there (and a preview has no read-back at all)
    const none = closed(await go('promotion-cos-ratio', ['--id', ids(1, 2), '--to', '40', '--execute'], makePlatform({ rows: [row(1), row(2)] })));
    assert.equal(none.json().pendingAfterWrite, undefined);
    const pre = closed(await go('promotion-cos-ratio', ['--id', ids(1, 2), '--to', '40'], makePlatform({ rows: [row(1), row(2)] })));
    assert.equal(pre.json().pendingAfterWrite, undefined);
});

test('the lookup note says when the answer of the main-table read is not what one product id should return — more rows than ids asked, or rows of other products', async () => {
    // a row of ANOTHER product only (the filter matched by title, say): the note names the total and the ignored rows
    const other = makePlatform({ rows: [row(2)], filter: false });
    const r = closed(await go('promotion-delete', ['--id', pid(1)], other));
    assert.match(item(r, pid(1)).detail, /no row for product \d+ in the answer; the answer reports a total of 1 and 1 row\(s\) of other products for 1 product id\(s\) asked: the product_info filter may not have been applied/);
    assert.match(r.json().lookup.note, /a total of 1 and 1 row\(s\) of other products for 1 product id\(s\) asked/);
    // two rows of the SAME product (a total above the ids asked, nothing ignored): the note is there too
    const twice = makePlatform({ rows: [row(1), row(1)], filter: false });
    const t = closed(await go('promotion-delete', ['--id', pid(1)], twice));
    assert.match(t.json().lookup.note, /a total of 2 and 0 row\(s\) of other products for 1 product id\(s\) asked/);
    // exactly what was asked: no note
    const fine = closed(await go('promotion-delete', ['--id', pid(1)], makePlatform({ rows: [row(1)] })));
    assert.equal(fine.json().lookup.note, undefined);
});

// ---------------------------------------------------------------------------------------------------------------------
// The double commission of promotion-cos-ratio

test('promotion-cos-ratio: the table lags after a raise (seen on 2026-10-21: the old value right after the write, the new one twenty seconds later) — the read-back reads it again after a pause and verifies once it shows; a decrease or a row with a pending marker is not waited for; a raise that never shows is ACCEPTED_UNVERIFIED after the four pauses; the write is sent once', async () => {
    const lagging = (showOnRead) => {
        let after = 0;
        return makePlatform({
            rows: [row(1)], write: 'ignored',
            drift: (st) => {
                if (st.writes.length === 0) return;
                after += 1;
                if (after === showOnRead) { st.rows[0].cos_ratio = 30; st.rows[0].cos_info.cos_ratio = 30; }
            },
        });
    };
    const late = lagging(3);
    const r = closed(await go('promotion-cos-ratio', ['--id', pid(1), '--to', '30', '--execute'], late));
    assert.equal(item(r, pid(1)).outcome, 'VERIFIED_SUCCESS', item(r, pid(1)).detail);
    assert.deepEqual(late.sleeps, [3000, 6000]);
    assert.equal(late.writes.length, 1);
    const never = lagging(99);
    const n = closed(await go('promotion-cos-ratio', ['--id', pid(1), '--to', '30', '--execute'], never));
    assert.equal(item(n, pid(1)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(never.sleeps, [3000, 6000, 10000, 15000]);
    assert.equal(never.writes.length, 1, 'the write is sent once, whatever the read-back waits');
    // a decrease is scheduled for 00:00: nothing to wait for
    const down = makePlatform({ rows: [row(1)], delayDecrease: true });
    const d = closed(await go('promotion-cos-ratio', ['--id', pid(1), '--to', '10', '--execute'], down));
    assert.equal(item(d, pid(1)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(down.sleeps, []);
    // a raise whose row shows a pending marker after the write has its answer: no pause either
    const marked = makePlatform({ rows: [row(1)], write: 'ignored', drift: (st) => { if (st.writes.length > 0) st.rows[0].cos_info.edit_cos = '30%'; } });
    closed(await go('promotion-cos-ratio', ['--id', pid(1), '--to', '30', '--execute'], marked));
    assert.deepEqual(marked.sleeps, []);
    // a raise that shows at once is verified without a pause
    const quick = makePlatform({ rows: [row(1)] });
    const q = closed(await go('promotion-cos-ratio', ['--id', pid(1), '--to', '30', '--execute'], quick));
    assert.equal(item(q, pid(1)).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(quick.sleeps, []);
});

test('double commission: --to N --ad-to M is a type-3 edit_all on rows that already carry a double commission; the value is read back as "N/M" and restored the same way', async () => {
    const p = makePlatform({ rows: [dualRow(1, 28), dualRow(2, 26)] });
    const pre = closed(await go('promotion-cos-ratio', ['--id', ids(1, 2), '--to', '25', '--ad-to', '30'], p));
    assert.deepEqual(pre.json().request.body, {
        strategy_ids: [strat(1), strat(2)], cos_ratio: 25, cos_ratio_info: { cos_ratio_type: 3, cos_ratio: 25, ladder_cos_ratio: 30 },
    });
    assert.deepEqual(pre.json().items.map((it) => [it.currentValue, it.desiredValue]), [['22/28', '25/30'], ['23/26', '25/30']]);
    assert.match(item(pre, pid(1)).detail, /double commission 22\/28 -> 25\/30\. An increase takes effect at once.*The page does not say when a change of the second value takes effect/);
    const r = closed(await go('promotion-cos-ratio', ['--id', ids(1, 2), '--to', '25', '--ad-to', '30', '--execute', '--expect-shop-id', '9100000000000001'], p));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(p.writes[0].body.cos_ratio_info, { cos_ratio_type: 3, cos_ratio: 25, ladder_cos_ratio: 30 });
    assert.deepEqual([1, 2].map((n) => [held(p, pid(n)).cos_ratio, held(p, pid(n)).cos_info.cos_ratio_ad]), [[25, 30], [25, 30]]);
    assert.deepEqual(r.json().items.map((it) => [it.outcome, it.observedValue]), [['VERIFIED_SUCCESS', '25/30'], ['VERIFIED_SUCCESS', '25/30']]);
    assert.deepEqual(r.json().restore, [{ targetId: pid(1), to: '22/28', from: '25/30' }, { targetId: pid(2), to: '23/26', from: '25/30' }]);
    // the restore, written as an agreement, is a double commission again — per product, so one run each
    const back1 = tmpFile({ targets: [{ id: pid(1), to: '22/28', from: '25/30' }] });
    const u = closed(await go('promotion-cos-ratio', ['--agreement', back1, '--execute'], p));
    assert.equal(u.code, 0, u.err);
    assert.deepEqual([held(p, pid(1)).cos_ratio, held(p, pid(1)).cos_info.cos_ratio_ad], [22, 28]);
    assert.deepEqual(p.writes.at(-1).body, { strategy_ids: [strat(1)], cos_ratio: 22, cos_ratio_info: { cos_ratio_type: 3, cos_ratio: 22, ladder_cos_ratio: 28 } });
    // "N/M" also works on the command line
    const same = closed(await go('promotion-cos-ratio', ['--id', pid(2), '--to', '25/30'], makePlatform({ rows: [dualRow(2, 26)] })));
    assert.equal(same.json().request.body.cos_ratio_info.ladder_cos_ratio, 30);
    assert.equal(item(same, pid(2)).currentValue, '23/26');
    // an unchanged pair needs no change; a changed second value alone is a change
    const noop = closed(await go('promotion-cos-ratio', ['--id', pid(1), '--to', '22', '--ad-to', '28', '--execute'], makePlatform({ rows: [dualRow(1, 28)] })));
    assert.equal(item(noop, pid(1)).outcome, 'NO_CHANGE_NEEDED');
    const adOnly = closed(await go('promotion-cos-ratio', ['--id', pid(1), '--to', '22', '--ad-to', '35', '--execute'], makePlatform({ rows: [dualRow(1, 28)] })));
    assert.equal(item(adOnly, pid(1)).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(adOnly, pid(1)).observedValue, '22/35');
});

test('double commission: only a row that is already a double commission is offered it — a fixed one is blocked for --ad-to, a double one for a plain --to; a double row without its second value is blocked', async () => {
    const fixed = makePlatform({ rows: [row(1)] });
    const a = closed(await go('promotion-cos-ratio', ['--id', pid(1), '--to', '25', '--ad-to', '30'], fixed));
    assert.equal(item(a, pid(1)).blocked, true);
    assert.match(item(a, pid(1)).detail, /the commission type is 1, not double \(3\): the page's 批量调整双佣金 is offered only for a double commission/);
    const dual = makePlatform({ rows: [dualRow(1, 28)] });
    const b = closed(await go('promotion-cos-ratio', ['--id', pid(1), '--to', '25'], dual));
    assert.equal(item(b, pid(1)).blocked, true);
    assert.match(item(b, pid(1)).detail, /the commission type is 3, not fixed \(1\): the page's double-commission action is for type 3 \(use --ad-to\)/);
    const noAd = makePlatform({ rows: [dualRow(1, 28)] });
    delete noAd.rows[0].cos_info.cos_ratio_ad;
    const c = closed(await go('promotion-cos-ratio', ['--id', pid(1), '--to', '25', '--ad-to', '30', '--execute'], noAd));
    assert.equal(item(c, pid(1)).outcome, 'FAILED');
    assert.match(item(c, pid(1)).detail, /does not carry the double commission's second value \(cos_info\.cos_ratio_ad\), so a change could be neither checked nor undone/);
    assert.equal(noAd.writes.length, 0);
    const outside = makePlatform({ rows: [dualRow(1, 60)] });
    const d = closed(await go('promotion-cos-ratio', ['--id', pid(1), '--to', '25', '--ad-to', '30', '--execute'], outside));
    assert.match(item(d, pid(1)).detail, /current second value \(60\) is not a whole number from 1 to 50/);
    // a mixed run writes the double row and refuses the fixed one
    const mixed = makePlatform({ rows: [dualRow(1, 28), row(2)] });
    const m = closed(await go('promotion-cos-ratio', ['--id', ids(1, 2), '--to', '25', '--ad-to', '30', '--execute'], mixed));
    assert.deepEqual(mixed.writes[0].body.strategy_ids, [strat(1)]);
    assert.equal(m.json().overall, 'PARTIAL');
});

test('double commission: the read-back needs BOTH values — a second value that did not apply is not a success; a decrease of the daily value is scheduled while the second value moves', async () => {
    const stuck = makePlatform({ rows: [dualRow(1, 28)], afterWrite: (st) => { st.rows[0].cos_info.cos_ratio_ad = 28; } });
    const a = closed(await go('promotion-cos-ratio', ['--id', pid(1), '--to', '25', '--ad-to', '30', '--execute'], stuck));
    assert.equal(item(a, pid(1)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(a, pid(1)).detail, /a later read shows 25\/28, which is neither the previous value \(22\/28\) nor the requested 25\/30/);
    const vanished = makePlatform({ rows: [dualRow(1, 28)], afterWrite: (st) => { delete st.rows[0].cos_info.cos_ratio_ad; } });
    const b = closed(await go('promotion-cos-ratio', ['--id', pid(1), '--to', '25', '--ad-to', '30', '--execute'], vanished));
    assert.equal(item(b, pid(1)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(b, pid(1)).detail, /a later read reported no value for the field this write changed/);
    const delayed = makePlatform({ rows: [dualRow(1, 28, { cos_ratio: 30, cos_info: { ...dualRow(1, 28).cos_info, cos_ratio: 30 } })], delayDecrease: true });
    const c = closed(await go('promotion-cos-ratio', ['--id', pid(1), '--to', '25', '--ad-to', '35', '--execute'], delayed));
    assert.equal(item(c, pid(1)).outcome, 'ACCEPTED_UNVERIFIED', 'the daily decrease is scheduled, the second value already moved');
    assert.match(item(c, pid(1)).detail, /a later read shows 30\/35/);
    // the decrease warning is on the preview and in the result
    const pre = closed(await go('promotion-cos-ratio', ['--id', pid(1), '--to', '25', '--ad-to', '35'], makePlatform({ rows: [dualRow(1, 28, { cos_ratio: 30, cos_info: { ...dualRow(1, 28).cos_info, cos_ratio: 30 } })] })));
    assert.match(item(pre, pid(1)).detail, /A decrease takes effect at 00:00 the next day/);
    assert.match(pre.json().scheduledDecrease, /00:00/);
});

test('double commission: usage — the second value is a whole number from 1 to 50, given once, never with an agreement; one run sets one pair', async () => {
    const cases = [
        [['--id', pid(1), '--to', '25', '--ad-to', '0'], /whole number from 1 to 50/], [['--id', pid(1), '--to', '25', '--ad-to', '51'], /whole number from 1 to 50/],
        [['--id', pid(1), '--to', '25', '--ad-to', 'x'], /whole number from 1 to 50/], [['--id', pid(1), '--to', '25', '--ad-to', '2.5'], /whole number from 1 to 50/],
        [['--id', pid(1), '--to', '25/60'], /second value.*whole number from 1 to 50/], [['--id', pid(1), '--to', '25/'], /whole number from 1 to 50/],
        [['--id', pid(1), '--to', '25/30', '--ad-to', '30'], /give the second value once/],
        [['--id', pid(1), '--from', '22/', '--to', '25'], /"from" must be the current commission as a whole number/], [['--id', pid(1), '--to', '25', '--from', '22/x'], /"from" must be the current commission/],
        [['--agreement', tmpFile({ targets: [{ id: pid(1), to: '25/30' }] }), '--ad-to', '30'], /not both/],
        [['--agreement', tmpFile({ targets: [{ id: pid(1), to: '25/30' }, { id: pid(2), to: '25/31' }] })], /2 different commissions \(25\/30 for 1 target, 25\/31 for 1 target\)/],
        [['--agreement', tmpFile({ targets: [{ id: pid(1), to: '25/30' }, { id: pid(2), to: 25 }] })], /2 different commissions/],
    ];
    for (const [argv, re] of cases) {
        const r = usage(await go('promotion-cos-ratio', argv, makePlatform({ rows: [dualRow(1, 28), dualRow(2, 26)] })));
        assert.match(r.err, re, argv.join(' '));
    }
    // "22/28" is a valid approved current value, and a stale one is a conflict as for a fixed commission
    const p = makePlatform({ rows: [dualRow(1, 28)] });
    const stale = closed(await go('promotion-cos-ratio', ['--id', pid(1), '--to', '25', '--ad-to', '30', '--from', '22/27', '--execute'], p));
    assert.equal(item(stale, pid(1)).outcome, 'STATE_CONFLICT');
    assert.match(item(stale, pid(1)).detail, /approved baseline was 22\/27, but this target currently reads 22\/28/);
    const good = closed(await go('promotion-cos-ratio', ['--id', pid(1), '--to', '25', '--ad-to', '30', '--from', '22/28', '--execute'], p));
    assert.equal(item(good, pid(1)).outcome, 'VERIFIED_SUCCESS');
    // help says what --ad-to is
    assert.match(cosRatio.help, /--ad-to <n>\s+the double commission's second value/);
});
