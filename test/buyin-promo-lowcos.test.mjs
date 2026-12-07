import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as cmd from '../src/commands/buyin/promotion-low-cos-edit.mjs';
import * as cosCmd from '../src/commands/buyin/promotion-strategy-cos-ratio.mjs';
import { lowCosBatchRequest, parseAnswer } from '../src/commands/buyin/promotion-write-common.mjs';
import { lowCosListRequest, lowCosOf } from '../src/commands/buyin/promotion-strategy-common.mjs';
import { SITES } from '../src/sites.mjs';
import { SHOP, OPS, dstrat, item, lowCosRow, makePlatform, opsOf, pid, rawAnswer, run, strategyRow } from './buyin-write-harness.mjs';

// `buyin promotion-low-cos-edit`: the submit of the 低佣金 drawer (POST /pc/api/strategy/batchEditStrategyCosRatio), every listed strategy with its OWN commission, driven through the real
// dispatch (main) and the REAL page transport over a fake debugging connection (test/buyin-write-harness.mjs). Nothing here reaches a network or a browser. The request is what the drawer's own
// front-end code builds (evidence grade B); NO ANSWER of the drawer's list and none of the product's strategy list was ever seen, so the fake platform answers the CODE'S contract with made-up
// values. Every run asserts that the transports it made were all closed, and a usage error asserts that none was made.

const NAME = 'promotion-low-cos-edit';
const LOW = 'GET /pc/api/strategy/getShopLowCosStrategyList';
const LIST = 'GET /pc/api/strategy/getStrategyList';
const WRITE = 'POST /pc/api/strategy/batchEditStrategyCosRatio';
const go = (argv, platform, opts) => run(NAME, cmd, argv, platform, opts);
const closed = (r, made = 1) => { assert.equal(r.made, made, 'transports made'); assert.equal(r.closed, made, 'transports closed'); return r; };
const usage = (r) => { assert.equal(r.code, 2, r.err); assert.equal(r.made, 0, 'a usage error makes no transport'); assert.deepEqual(r.platform.log, [], 'and sends nothing'); return r; };
const tmpFile = (obj, name = 'agreement.json') => { const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dy-by-lowcos-')), name); fs.writeFileSync(f, typeof obj === 'string' ? obj : JSON.stringify(obj)); return f; };
const sids = (...ns) => ns.map(dstrat).join(',');
const posts = (platform) => platform.log.filter((l) => l.startsWith('POST'));
const count = (platform, what) => platform.log.filter((l) => l === what).length;

/** The strategy of the product's own list that the drawer row stands for: the same strategy, the same commission (4+n), fixed, in effect. */
const strategyOf = (n, productNo = 1, over = {}) => ({ productId: pid(productNo), row: strategyRow(n, { valid_kol_range: 1, cos_ratio: { cos_ratio_type: 1, cos_ratio: 4 + n, ladder_cos_ratio: 0 }, operations: opsOf(OPS.effective), ...over }) });
/** A platform with the strategies `specs` ([[n, productNo]]) listed in both the drawer and their products' lists. */
const platformFor = (specs, opts = {}) => makePlatform({ rows: [], strategies: specs.map(([n, p]) => strategyOf(n, p)), lowCos: specs.map(([n, p]) => lowCosRow(n, p)), ...opts });
const heldRow = (platform, n) => platform.strategies.find((e) => e.row.strategy_id === dstrat(n))?.row;
const inLow = (platform, n) => platform.lowCos.some((r) => r.strategy_id === dstrat(n));

// ---------------------------------------------------------------------------------------------------------------------
// The fixture tells its fields apart

test('fixture: a drawer row has a different value in every numeric field (a reader that swaps two fields is caught); two rows differ', () => {
    const r = lowCosRow(1, 1, { cos_ratio: { cos_ratio_type: 3, cos_ratio: 6, ladder_cos_ratio: 11, ladder_bar: 650 }, kol_type: 2 });
    const numbers = [r.cos_ratio.cos_ratio_type, r.cos_ratio.cos_ratio, r.cos_ratio.ladder_cos_ratio, r.cos_ratio.ladder_bar, r.kol_type, r.low_cos_info.low_cos_limit];
    assert.equal(new Set(numbers).size, numbers.length, numbers.join(','));
    assert.notEqual(lowCosRow(1).strategy_id, lowCosRow(2).strategy_id);
    assert.notEqual(lowCosRow(1, 1).product_info.product_id, lowCosRow(1, 2).product_info.product_id);
    assert.notEqual(lowCosRow(1).strategy_id, lowCosRow(1).product_info.product_id, 'a strategy id is not a product id');
    assert.notEqual(lowCosRow(1).cos_ratio.cos_ratio, lowCosRow(2).cos_ratio.cos_ratio);
});

// ---------------------------------------------------------------------------------------------------------------------
// The requests, built from the page's own code (fidelity)

test('requests: the batch is what the drawer builds — POST, application/json exactly, one entry per strategy with its OWN commission, product_id a text, the second value left out when the row has none', () => {
    const req = lowCosBatchRequest([
        { strategyId: dstrat(1), productId: pid(1), cosRatio: 15, cosRatioType: 1, ladderCosRatio: 0 },
        { strategyId: dstrat(2), productId: pid(2), cosRatio: 18, cosRatioType: 3, ladderCosRatio: 26 },
        { strategyId: dstrat(3), productId: pid(2), cosRatio: 20, cosRatioType: 1, ladderCosRatio: undefined },
    ]);
    assert.equal(req.method, 'POST');
    assert.equal(req.url, `${SITES.buyin.origin}/pc/api/strategy/batchEditStrategyCosRatio`);
    assert.deepEqual(req.headers, [['Content-Type', 'application/json']], 'no charset: the page sends application/json');
    assert.equal(req.bodyType, 'json');
    assert.equal(new URL(req.url).search, '', 'no query: what the page SDK adds (a_bogus, verifyFp, fp) is not ours');
    assert.equal(req.body, '{"edit_strategy_cos_ratio_input":['
        + '{"strategy_id":"4000000000000000001","product_id":"1000000000000000001","cos_ratio_info":{"cos_ratio":15,"ladder_cos_ratio":0,"cos_ratio_type":1}},'
        + '{"strategy_id":"4000000000000000002","product_id":"1000000000000000002","cos_ratio_info":{"cos_ratio":18,"ladder_cos_ratio":26,"cos_ratio_type":3}},'
        + '{"strategy_id":"4000000000000000003","product_id":"1000000000000000002","cos_ratio_info":{"cos_ratio":20,"cos_ratio_type":1}}]}', 'each entry its own commission; an undefined second value is not in the JSON (the page\'s JSON.stringify drops it)');
    const parsed = JSON.parse(req.body);
    assert.deepEqual([typeof parsed.edit_strategy_cos_ratio_input[0].strategy_id, typeof parsed.edit_strategy_cos_ratio_input[0].product_id, typeof parsed.edit_strategy_cos_ratio_input[0].cos_ratio_info.cos_ratio], ['string', 'string', 'number']);
    // the list: the drawer's own two keys
    const list = lowCosListRequest(3);
    assert.equal(list.method, 'GET');
    assert.equal(list.url, `${SITES.buyin.origin}/pc/api/strategy/getShopLowCosStrategyList?page=3&pageSize=20`);
    assert.equal(list.body, null);
});

test('answers: the drawer reads the code and nothing from data — a clean answer names no target; a failure-looking part the command has no reading for is an anomaly', () => {
    const o = (ids) => ({ expectedIds: ids, idKind: 'strategy_id', endpointName: 'strategy/batchEditStrategyCosRatio', contract: { successList: 'unknown', counters: 'unknown' }, knownNotices: [], envelope: { st: 0 } });
    const clean = parseAnswer('low_cos_batch', {}, o([dstrat(1), dstrat(2)]));
    assert.deepEqual([clean.hasExplicitFailure, clean.trustworthy, clean.anomalies, clean.listPresent], [false, true, [], false]);
    assert.equal(parseAnswer('low_cos_batch', { fail_list: [{ strategy_id: dstrat(1) }] }, o([dstrat(1)])).anomalies.some((a) => /fail_list.*no evidence how to read/.test(a)), true);
    assert.equal(parseAnswer('low_cos_batch', {}, { ...o([dstrat(1)]), envelope: { st: 2001 } }).anomalies.some((a) => /st is 2001/.test(a)), true);
});

// ---------------------------------------------------------------------------------------------------------------------
// One row of the drawer's list, read strictly

test('rows: lowCosOf reads the parts the drawer\'s code needs — strategy_id and product_info.product_id are texts of digits, the rest is typed when present and null when absent', () => {
    const s = lowCosOf(lowCosRow(1, 1, { cos_ratio: { cos_ratio_type: 3, cos_ratio: 6, ladder_cos_ratio: 11, ladder_bar: 650 }, kol_type: 2 }), 0, 'x');
    assert.deepEqual(s, { strategyId: dstrat(1), productId: pid(1), kolType: 2, cosRatioType: 3, cosRatio: 6, ladderCosRatio: 11, lowCosLimit: 13 });
    const bare = lowCosOf({ strategy_id: dstrat(2), product_info: { product_id: pid(2) } }, 0, 'x');
    assert.deepEqual([bare.kolType, bare.cosRatioType, bare.cosRatio, bare.ladderCosRatio, bare.lowCosLimit], [null, null, null, null, null], 'absent is null, never a default the page would apply');
    assert.deepEqual(lowCosOf({ ...lowCosRow(1), cos_ratio: null, low_cos_info: null }, 0, 'x').cosRatio, null);
    const bad = (row, re) => assert.throws(() => lowCosOf(row, 4, 'x'), (e) => e.code === 'SCHEMA_MISMATCH' && re.test(e.message), JSON.stringify(row).slice(0, 90));
    const ok = () => lowCosRow(1);
    bad(null, /row 4 is not an object/);
    bad([], /row 4 is not an object/);
    bad({ ...ok(), strategy_id: undefined }, /"strategy_id" as missing, not a text of digits/);
    bad({ ...ok(), strategy_id: 4000000000000000001 }, /"strategy_id" as a number, not a text of digits/);
    bad({ ...ok(), strategy_id: '12ab' }, /"strategy_id"/);
    bad({ ...ok(), strategy_id: '' }, /"strategy_id"/);
    bad({ ...ok(), product_info: undefined }, /"product_info" as missing, not an object/);
    bad({ ...ok(), product_info: [] }, /"product_info" as a list, not an object/);
    bad({ ...ok(), product_info: { name: 'x' } }, /"product_info\.product_id" as missing/);
    bad({ ...ok(), product_info: { product_id: 1000000000000000001 } }, /"product_info\.product_id" as a number, not a text of digits/);
    bad({ ...ok(), cos_ratio: 5 }, /"cos_ratio" as a number, not an object/);
    bad({ ...ok(), cos_ratio: { cos_ratio: '5' } }, /"cos_ratio\.cos_ratio" as a string, not a whole number/);
    bad({ ...ok(), cos_ratio: { cos_ratio_type: 'fixed' } }, /"cos_ratio\.cos_ratio_type" as a string/);
    bad({ ...ok(), cos_ratio: { ladder_cos_ratio: 0.5 } }, /"cos_ratio\.ladder_cos_ratio" as a number, not a whole number/);
    bad({ ...ok(), low_cos_info: 12 }, /"low_cos_info" as a number, not an object/);
    bad({ ...ok(), low_cos_info: { low_cos_limit: '12' } }, /"low_cos_info\.low_cos_limit" as a string/);
    bad({ ...ok(), kol_type: '1' }, /"kol_type" as a string/);
});

// ---------------------------------------------------------------------------------------------------------------------
// The run

const BOTH = ['--id', sids(1, 3), '--to', '15'];

test(`${NAME} preview: reads the drawer's list (and nothing else), writes nothing — the request is the page's, each entry carries its own commission, the row's minimum is printed, exit 0`, async () => {
    const p = platformFor([[1, 1], [2, 1], [3, 2]]);
    const r = closed(await go(BOTH, p));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(p.log, [LOW], 'the preview reads the drawer\'s list only');
    assert.deepEqual(p.lowCosReads, [{ page: '1', pageSize: '20' }]);
    const res = r.json();
    assert.equal(res.executed, false);
    assert.equal(res.overall, 'PREVIEW_ONLY');
    assert.equal(res.platformWrites, 0);
    assert.deepEqual(res.items.map((it) => [it.targetKind, it.targetId, it.outcome, it.currentValue, it.desiredValue]), [['strategy_id', dstrat(1), 'PREVIEW', '5', '15'], ['strategy_id', dstrat(3), 'PREVIEW', '7', '15']]);
    assert.equal(res.request.method, 'POST');
    assert.equal(res.request.path, '/pc/api/strategy/batchEditStrategyCosRatio');
    assert.deepEqual(res.request.body.edit_strategy_cos_ratio_input.map((e) => [e.strategy_id, e.cos_ratio_info]), [
        [dstrat(1), { cos_ratio: 15, ladder_cos_ratio: 0, cos_ratio_type: 1 }], [dstrat(3), { cos_ratio: 15, ladder_cos_ratio: 0, cos_ratio_type: 1 }],
    ]);
    assert.match(res.note, /request: what a run with --execute would send/);
    assert.deepEqual(res.restore, []);
    assert.deepEqual(res.lookup, { via: 'GET /pc/api/strategy/getShopLowCosStrategyList', asked: 2, rowsAnswered: 3, total: 3, pages: 1, complete: true });
    assert.deepEqual(res.products, [pid(1), pid(2)]);
    assert.equal(res.request.headers, undefined, 'no header or cookie in the result');
    assert.match(res.items[0].detail, new RegExp(`^strategy ${dstrat(1)}, kind 1 \\(全部达人\\), fixed commission 5 -> 15; the row's minimum is 13; the platform processes it later \\(a few minutes\\)$`));
    assert.deepEqual(res.strategies, [{ strategyId: dstrat(1), productId: pid(1) }, { strategyId: dstrat(3), productId: pid(2) }], 'the product of each strategy, in the drawer\'s order (a product id is masked inside a detail)');
    assert.doesNotMatch(r.err, /no identity check was requested/, 'a preview says nothing about identity');
    assert.equal(posts(p).length, 0);
    assert.doesNotMatch(r.out, /测试商品|example\.invalid|测试类目/, 'no title, cover or category is printed');
});

test(`${NAME} write: identity first, the drawer's list twice, ONE write of the page's body in the drawer's order, the read-back of each product — VERIFIED_SUCCESS, restore by product and value`, async () => {
    const p = platformFor([[1, 1], [2, 1], [3, 2]]);
    // the ids are given in the REVERSE of the drawer's order; the entries follow the drawer
    const r = closed(await go(['--id', sids(3, 1), '--to', '15', '--execute', '--expect-shop-id', SHOP], p));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(p.log, ['GET /index/getUser', LOW, LOW, WRITE, LIST, LIST]);
    assert.equal(p.writes.length, 1);
    assert.deepEqual(p.writes[0].headers, [['Content-Type', 'application/json']]);
    assert.deepEqual(p.writes[0].body, { edit_strategy_cos_ratio_input: [
        { strategy_id: dstrat(1), product_id: pid(1), cos_ratio_info: { cos_ratio: 15, ladder_cos_ratio: 0, cos_ratio_type: 1 } },
        { strategy_id: dstrat(3), product_id: pid(2), cos_ratio_info: { cos_ratio: 15, ladder_cos_ratio: 0, cos_ratio_type: 1 } },
    ] });
    assert.deepEqual(p.strategyReads.map((q) => q.product_id).sort(), [pid(1), pid(2)], 'one read per product involved');
    const res = r.json();
    assert.equal(res.overall, 'VERIFIED');
    assert.equal(res.platformWrites, 1);
    assert.deepEqual(res.items.map((it) => [it.targetId, it.outcome, it.currentValue, it.observedValue]), [[dstrat(3), 'VERIFIED_SUCCESS', '7', '15'], [dstrat(1), 'VERIFIED_SUCCESS', '5', '15']]);
    assert.deepEqual(res.restoreAgreements, [
        { product: pid(2), agreement: { targets: [{ id: dstrat(3), to: '7', from: '15' }] } },
        { product: pid(1), agreement: { targets: [{ id: dstrat(1), to: '5', from: '15' }] } },
    ]);
    assert.deepEqual(res.restore.map((x) => [x.targetId, x.to, x.from]), [[dstrat(3), '7', '15'], [dstrat(1), '5', '15']]);
    assert.match(res.processing, /the platform processes the change later/);
    assert.equal(res.readBackVia, 'GET /pc/api/strategy/getStrategyList (product_id), once per product involved');
    assert.equal(res.transport.identity.verdict, 'MATCH');
    assert.deepEqual(r.ledger.map((l) => l.purpose), ['identity-precheck', 'request', 'request', 'write', 'request', 'request']);
    assert.doesNotMatch(r.out + r.err, new RegExp(SHOP));
    assert.equal(heldRow(p, 1).cos_ratio.cos_ratio, 15);
    assert.equal(heldRow(p, 2).cos_ratio.cos_ratio, 6, 'a strategy not asked for is untouched');
    assert.equal(inLow(p, 1), false, 'a strategy that reaches its minimum leaves the drawer\'s list');
    assert.equal(inLow(p, 2), true);
});

test(`${NAME}: the printed request hides every product_id as <digits> (the write base masks a digit run that is not a target's own id) — the result says so, and "strategies" pairs each strategy with the real product the sent body carries`, async () => {
    for (const execute of [false, true]) {
        const p = platformFor([[1, 1], [2, 1], [3, 2]]);
        const r = closed(await go([...BOTH, ...(execute ? ['--execute'] : [])], p));
        const res = r.json();
        const label = execute ? 'executed' : 'preview';
        assert.deepEqual(res.request.body.edit_strategy_cos_ratio_input.map((e) => e.product_id), ['<digits>', '<digits>'], label);
        assert.match(res.requestMasking, /^the printed request shows every product_id as <digits> \(the write base hides a digit run that is not a target's own id, and the targets here are strategy ids\); the request that is sent carries the real product ids: match each entry's strategy_id to "strategies" \(strategyId -> productId\)$/, label);
        assert.deepEqual(res.strategies, [{ strategyId: dstrat(1), productId: pid(1) }, { strategyId: dstrat(3), productId: pid(2) }], label);
        if (execute) {
            // the body that went out carries exactly those products, entry for entry
            const pairs = new Map(res.strategies.map((s) => [s.strategyId, s.productId]));
            assert.deepEqual(p.writes[0].body.edit_strategy_cos_ratio_input.map((e) => [e.strategy_id, e.product_id]), res.request.body.edit_strategy_cos_ratio_input.map((e) => [e.strategy_id, pairs.get(e.strategy_id)]));
        }
    }
    // nothing to send: no request is printed, so there is nothing to explain
    const none = closed(await go(['--id', dstrat(9), '--to', '15'], platformFor([[1, 1]])));
    assert.equal(none.json().request, undefined);
    assert.equal(none.json().requestMasking, undefined);
    assert.match(cmd.help, /shows every product_id as <digits>.*the result's "strategies" pairs each strategy_id with its product \(the result's requestMasking says so\)/s);
});

test(`${NAME}: a DESIGNATED-creator strategy (the drawer row's kol_type 2) is refused — it names its creators; nothing is sent for it, the others go; kol_type 1, 3 and an absent kol_type are acted on`, async () => {
    const mk = () => makePlatform({
        rows: [], strategies: [strategyOf(1, 1), strategyOf(2, 1), strategyOf(3, 2), strategyOf(4, 2)],
        lowCos: [lowCosRow(1, 1, { kol_type: 2 }), lowCosRow(2, 1, { kol_type: 3 }), lowCosRow(3, 2, { kol_type: 1 }), lowCosRow(4, 2, { kol_type: undefined })],
    });
    const reason = /kind 2 \(指定达人\): a designated-creator strategy names its creators, so to change its commission reaches them — outside this loop, which does not model the page's own rules for that kind \(use the page's strategy drawer\)/;
    const pre = closed(await go(['--id', sids(1, 2, 3, 4), '--to', '15'], mk()));
    assert.equal(item(pre, dstrat(1)).blocked, true);
    assert.match(item(pre, dstrat(1)).detail, reason);
    assert.deepEqual(pre.json().request.body.edit_strategy_cos_ratio_input.map((e) => e.strategy_id), [dstrat(2), dstrat(3), dstrat(4)], 'the preview says the designated strategy is not in the request');
    const p = mk();
    const r = closed(await go(['--id', sids(1, 2, 3, 4), '--to', '15', '--execute'], p));
    assert.deepEqual(p.writes[0].body.edit_strategy_cos_ratio_input.map((e) => e.strategy_id), [dstrat(2), dstrat(3), dstrat(4)]);
    assert.equal(item(r, dstrat(1)).outcome, 'FAILED');
    assert.equal(item(r, dstrat(1)).notSent, true);
    assert.equal(heldRow(p, 1).cos_ratio.cos_ratio, 5, 'the designated strategy is untouched');
    assert.deepEqual([2, 3, 4].map((n) => item(r, dstrat(n)).outcome), ['VERIFIED_SUCCESS', 'VERIFIED_SUCCESS', 'VERIFIED_SUCCESS']);
    assert.equal(r.json().overall, 'PARTIAL');
    assert.equal(r.code, 1);
    // only designated strategies: nothing goes out at all
    const only = mk();
    const o = closed(await go(['--id', dstrat(1), '--to', '15', '--execute'], only));
    assert.equal(only.writes.length, 0);
    assert.equal(o.json().platformWrites, 0);
    assert.equal(o.json().request, undefined);
    assert.equal(o.code, 1);
    // a designated strategy that already reads the value is "no change", never a write either way
    const same = closed(await go(['--id', dstrat(1), '--to', '5', '--execute'], mk()));
    assert.equal(item(same, dstrat(1)).outcome, 'NO_CHANGE_NEEDED');
    // the row turning designated between the two reads is caught by the read just before the send
    let reads = 0;
    const turns = mk();
    turns.override = (payload, st) => {
        if (!payload.url.includes('getShopLowCosStrategyList')) return undefined;
        reads += 1;
        if (reads === 2) st.lowCos = st.lowCos.map((x) => (x.strategy_id === dstrat(3) ? { ...x, kol_type: 2 } : x));
        return undefined;
    };
    const t = closed(await go(['--id', dstrat(3), '--to', '15', '--execute'], turns));
    assert.equal(turns.writes.length, 0, 'nothing was written');
    assert.equal(item(t, dstrat(3)).outcome, 'STATE_CONFLICT');
    assert.match(item(t, dstrat(3)).detail, /no longer offered this action: kind 2 \(指定达人\)/);
    // the help no longer says named creators are never touched: it says which kinds are refused and which are acted on
    const help = cmd.help.replace(/\s+/g, ' ');
    assert.doesNotMatch(help, /Named creators are never touched/);
    assert.match(help, /A designated-creator strategy \(valid_kol_range 2, the low-commission drawer's kol_type 2\) names its creators and an action on it reaches them .*: it is REFUSED, nothing is sent for it — use the page's strategy drawer\. The all-creator strategy and the condition-circle strategies \(the creators their conditions select\) are acted on as the page's own switches allow/);
    assert.match(help, /Nothing here adds, removes or messages a creator/);
});

test(`${NAME}: every target has its OWN commission in an agreement, a fixed and a double one in the same request; a fixed row keeps the second value it carried, a row without one sends none`, async () => {
    const p = makePlatform({
        rows: [], strategies: [
            strategyOf(1), strategyOf(2, 1, { cos_ratio: { cos_ratio_type: 3, cos_ratio: 6, ladder_cos_ratio: 11 } }), strategyOf(3, 2, { cos_ratio: { cos_ratio_type: 1, cos_ratio: 7 } }),
        ],
        lowCos: [lowCosRow(1, 1), lowCosRow(2, 1, { cos_ratio: { cos_ratio_type: 3, cos_ratio: 6, ladder_cos_ratio: 11, ladder_bar: 650 } }), lowCosRow(3, 2, { cos_ratio: { cos_ratio_type: 1, cos_ratio: 7 } })],
    });
    const agreement = tmpFile({ targets: [{ id: dstrat(1), to: '15', from: '5' }, { id: dstrat(2), to: '16/24', from: '6/11' }, { id: dstrat(3), to: '17' }] });
    const r = closed(await go(['--agreement', agreement, '--execute'], p));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(p.writes[0].body.edit_strategy_cos_ratio_input, [
        { strategy_id: dstrat(1), product_id: pid(1), cos_ratio_info: { cos_ratio: 15, ladder_cos_ratio: 0, cos_ratio_type: 1 } },
        { strategy_id: dstrat(2), product_id: pid(1), cos_ratio_info: { cos_ratio: 16, ladder_cos_ratio: 24, cos_ratio_type: 3 } },
        { strategy_id: dstrat(3), product_id: pid(2), cos_ratio_info: { cos_ratio: 17, cos_ratio_type: 1 } },
    ]);
    assert.ok(!('ladder_cos_ratio' in p.writes[0].body.edit_strategy_cos_ratio_input[2].cos_ratio_info), 'a row with no second value sends none');
    assert.deepEqual(r.json().items.map((it) => [it.targetId, it.outcome, it.currentValue, it.observedValue]), [
        [dstrat(1), 'VERIFIED_SUCCESS', '5', '15'], [dstrat(2), 'VERIFIED_SUCCESS', '6/11', '16/24'], [dstrat(3), 'VERIFIED_SUCCESS', '7', '17'],
    ]);
    assert.deepEqual(r.json().restoreAgreements.map((a) => [a.product, a.agreement.targets.map((x) => [x.id, x.to, x.from])]), [
        [pid(1), [[dstrat(1), '5', '15']]], [pid(1), [[dstrat(2), '6/11', '16/24']]], [pid(2), [[dstrat(3), '7', '17']]],
    ]);
    // --ad-to gives every target the same second value
    const q = makePlatform({ rows: [], strategies: [strategyOf(1, 1, { cos_ratio: { cos_ratio_type: 3, cos_ratio: 6, ladder_cos_ratio: 11 } })], lowCos: [lowCosRow(1, 1, { cos_ratio: { cos_ratio_type: 3, cos_ratio: 6, ladder_cos_ratio: 11 } })] });
    const w = closed(await go(['--id', dstrat(1), '--to', '16', '--ad-to', '24', '--execute'], q));
    assert.equal(item(w, dstrat(1)).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(q.writes[0].body.edit_strategy_cos_ratio_input[0].cos_ratio_info, { cos_ratio: 16, ladder_cos_ratio: 24, cos_ratio_type: 3 });
});

test(`${NAME}: a strategy that is not in the drawer's list is not found and never sent; an incomplete list proves no absence; a repeated strategy id is ambiguous and blocked`, async () => {
    const p = platformFor([[1, 1]]);
    const r = closed(await go(['--id', sids(1, 9), '--to', '15', '--execute'], p));
    assert.equal(item(r, dstrat(9)).unlocated, true);
    assert.equal(item(r, dstrat(9)).outcome, 'FAILED');
    assert.equal(item(r, dstrat(9)).notSent, true);
    assert.match(item(r, dstrat(9)).detail, new RegExp(`strategy ${dstrat(9)} is not among the strategies the 低佣金 drawer lists \\(it is not under the minimum-commission threshold, or no longer is\\)`));
    assert.deepEqual(p.writes[0].body.edit_strategy_cos_ratio_input.map((e) => e.strategy_id), [dstrat(1)], 'only the located strategy is in the request');
    assert.equal(r.json().overall, 'PARTIAL');
    // a list longer than the reader takes (10 pages of 20): absence proves nothing
    const many = platformFor(Array.from({ length: 250 }, (_, i) => [i + 1, 1]));
    const far = closed(await go(['--id', dstrat(240), '--to', '15'], many));
    assert.equal(item(far, dstrat(240)).unlocated, true);
    assert.match(item(far, dstrat(240)).detail, /the drawer's list is not known to be complete \(200 rows over 10 page\(s\), the answer's total is 250\), so a missing row proves nothing/);
    assert.equal(far.json().lookup.complete, false);
    assert.equal(count(many, LOW), 10, 'ten pages, then it stops');
    const near = closed(await go(['--id', dstrat(150), '--to', '15'], platformFor(Array.from({ length: 250 }, (_, i) => [i + 1, 1]))));
    assert.equal(item(near, dstrat(150)).unlocated, false, 'a strategy on page 8 is found');
    // a strategy id twice in the list
    const twice = makePlatform({ rows: [], strategies: [strategyOf(1)], lowCos: [lowCosRow(1, 1), lowCosRow(1, 1)] });
    const t = closed(await go(['--id', dstrat(1), '--to', '15'], twice));
    assert.equal(item(t, dstrat(1)).blocked, true);
    assert.match(item(t, dstrat(1)).detail, /2 rows carry strategy 4000000000000000001: which one is meant cannot be told/);
    assert.equal(t.json().request, undefined);
});

test(`${NAME}: several pages of the drawer's list — 20 a time, a short last page ends it, a repeated first row or a contradicting total is refused or incomplete, never silently short`, async () => {
    const p = platformFor(Array.from({ length: 45 }, (_, i) => [i + 1, 1]));
    const r = closed(await go(['--id', dstrat(41), '--to', '50'], p));
    assert.deepEqual(p.lowCosReads.map((q) => q.page), ['1', '2', '3']);
    assert.ok(p.lowCosReads.every((q) => q.pageSize === '20'));
    assert.deepEqual([r.json().lookup.rowsAnswered, r.json().lookup.total, r.json().lookup.pages, r.json().lookup.complete], [45, 45, 3, true]);
    assert.equal(item(r, dstrat(41)).outcome, 'PREVIEW');
    // the platform ignores the page number: the same first row again
    const stuck = platformFor(Array.from({ length: 45 }, (_, i) => [i + 1, 1]), {
        override: (payload, st) => (payload.url.includes('getShopLowCosStrategyList') ? rawAnswer(payload, { st: 0, code: 0, msg: '', data: st.lowCos.slice(0, 20), total: 45, extra: {} }) : undefined),
    });
    const s = closed(await go(['--id', dstrat(1), '--to', '50'], stuck));
    assert.equal(s.code, 1);
    assert.match(s.err, /\[SCHEMA_MISMATCH\].*opens with the same first row as page 1/);
    // a total below the rows read: not complete, so a missing strategy proves nothing
    const low = platformFor([[1, 1], [2, 1]], { override: (payload, st) => (payload.url.includes('getShopLowCosStrategyList') ? rawAnswer(payload, { st: 0, code: 0, msg: '', data: st.lowCos, total: 1, extra: {} }) : undefined) });
    const l = closed(await go(['--id', dstrat(9), '--to', '50'], low));
    assert.equal(l.json().lookup.complete, false);
    assert.match(item(l, dstrat(9)).detail, /not known to be complete/);
    // no total at all is fine (the page reads it with a default)
    const noTotal = platformFor([[1, 1]], { override: (payload, st) => (payload.url.includes('getShopLowCosStrategyList') ? rawAnswer(payload, { st: 0, code: 0, msg: '', data: st.lowCos, extra: {} }) : undefined) });
    const n = closed(await go(['--id', dstrat(1), '--to', '50'], noTotal));
    assert.deepEqual([n.json().lookup.complete, n.json().lookup.rowsAnswered], [true, 1]);
    assert.equal(n.json().lookup.total, undefined);
});

// ---------------------------------------------------------------------------------------------------------------------
// The page's switches

const blockedWith = async (lowOver, re, argv = ['--id', dstrat(1), '--to', '15']) => {
    const p = makePlatform({ rows: [], strategies: [strategyOf(1)], lowCos: [lowCosRow(1, 1, lowOver)] });
    const r = closed(await go([...argv, '--execute'], p));
    assert.equal(item(r, dstrat(1)).blocked, true, `${JSON.stringify(lowOver)}: ${item(r, dstrat(1)).detail}`);
    assert.equal(item(r, dstrat(1)).outcome, 'FAILED');
    assert.equal(item(r, dstrat(1)).notSent, true);
    assert.match(item(r, dstrat(1)).detail, re, JSON.stringify(lowOver));
    assert.equal(p.writes.length, 0);
    assert.equal(r.json().request, undefined, 'nothing would be sent');
};

test(`${NAME}: a strategy is changed only within its own kind of commission — fixed with "N", double with "N/M"; a stepped or unknown kind, a missing commission or second value is refused, nothing sent`, async () => {
    await blockedWith({ cos_ratio: { cos_ratio: 5 } }, /does not say its commission type \(cos_ratio\.cos_ratio_type; the page would read a missing one as fixed\)/);
    await blockedWith({ cos_ratio: undefined }, /does not say its commission type.*the row carries no commission/);
    await blockedWith({ cos_ratio: { cos_ratio_type: 2, cos_ratio: 5, ladder_cos_ratio: 0 } }, /the commission type is 2, neither fixed \(1\) nor double \(3\): this command does not cover it/);
    await blockedWith({ cos_ratio: { cos_ratio_type: 1 } }, /the row carries no commission \(cos_ratio\.cos_ratio\)/);
    await blockedWith({ cos_ratio: { cos_ratio_type: 3, cos_ratio: 6, ladder_cos_ratio: 11 } }, /the commission type is 3, not fixed \(1\): the drawer's form can switch it, this command does not \(give "N\/M" for a double commission\)/);
    await blockedWith({}, /the commission type is 1, not double \(3\): the drawer's form can switch it, this command does not/, ['--id', dstrat(1), '--to', '15/20']);
    await blockedWith({ cos_ratio: { cos_ratio_type: 3, cos_ratio: 6 } }, /does not carry the double commission's second value \(cos_ratio\.ladder_cos_ratio\)/, ['--id', dstrat(1), '--to', '15/20']);
    // a row with a current value below 1 (a 0% strategy is exactly what the drawer can list) is NOT refused: it is raised, and its old value goes in the restore list as it was
    const zero = makePlatform({ rows: [], strategies: [strategyOf(1, 1, { cos_ratio: { cos_ratio_type: 1, cos_ratio: 0, ladder_cos_ratio: 0 } })], lowCos: [lowCosRow(1, 1, { cos_ratio: { cos_ratio_type: 1, cos_ratio: 0, ladder_cos_ratio: 0 } })] });
    const z = closed(await go(['--id', dstrat(1), '--to', '15', '--execute'], zero));
    assert.equal(z.code, 0, z.err);
    assert.equal(item(z, dstrat(1)).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(z.json().restore, [{ targetId: dstrat(1), to: '0', from: '15' }]);
    assert.equal(z.json().restoreAgreements, undefined, 'this tool\'s commands cannot write 0 back');
    assert.deepEqual(z.json().restoreNotWritable, [{ strategyId: dstrat(1), to: '0' }]);
    // the row's minimum is printed and a value below it is NOTED, not refused (the platform decides)
    const p = makePlatform({ rows: [], strategies: [strategyOf(1)], lowCos: [lowCosRow(1, 1, { low_cos_info: { low_cos_limit: 30 } })] });
    const r = closed(await go(['--id', dstrat(1), '--to', '15'], p));
    assert.equal(item(r, dstrat(1)).outcome, 'PREVIEW');
    assert.match(item(r, dstrat(1)).detail, /the row's minimum is 30 and the requested value is BELOW it \(the platform decides/);
    const none = makePlatform({ rows: [], strategies: [strategyOf(1)], lowCos: [lowCosRow(1, 1, { low_cos_info: undefined })] });
    const n = closed(await go(['--id', dstrat(1), '--to', '15'], none));
    assert.doesNotMatch(item(n, dstrat(1)).detail, /minimum/, 'no minimum on the row, none printed');
    // a target already at the value needs no change and stays out of the request
    const same = platformFor([[1, 1], [2, 1]]);
    const s = closed(await go(['--id', sids(1, 2), '--to', '5', '--execute'], same));
    assert.equal(item(s, dstrat(1)).outcome, 'NO_CHANGE_NEEDED');
    assert.equal(item(s, dstrat(2)).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(same.writes[0].body.edit_strategy_cos_ratio_input.map((e) => e.strategy_id), [dstrat(2)]);
});

// ---------------------------------------------------------------------------------------------------------------------
// Answers, processing, conflicts

const ARGV = ['--id', sids(1, 2), '--to', '15', '--execute'];

test(`${NAME}: answers of every kind — refused, lost, empty, processed later, wall, login, refused to start, st, unknown part — one write, never a kinder outcome than the evidence`, async () => {
    const only = (mode) => platformFor([[1, 1], [2, 1]], { write: mode });
    const refuse = only('refuse');
    let r = closed(await go(ARGV, refuse));
    assert.equal(r.code, 1);
    assert.deepEqual(r.json().items.map((it) => it.outcome), ['FAILED', 'FAILED']);
    assert.match(item(r, dstrat(1)).detail, /the platform refused this write and said why: code 2001 — 商品佣金设置失败 <digits>/);
    assert.match(item(r, dstrat(1)).detail, /A later read confirms the value did not change/);
    assert.equal(heldRow(refuse, 1).cos_ratio.cos_ratio, 5);
    assert.equal(posts(refuse).length, 1, 'one request for both');
    const lost = only('lost');
    r = closed(await go(ARGV, lost));
    assert.deepEqual(r.json().items.map((it) => it.outcome), ['OBSERVED_DESIRED_STATE', 'OBSERVED_DESIRED_STATE']);
    assert.match(r.err, /OUTCOME_UNKNOWN/);
    assert.equal(r.code, 1);
    assert.equal(posts(lost).length, 1);
    r = closed(await go(ARGV, only('empty')));
    assert.match(item(r, dstrat(1)).detail, /the answer is not JSON \(HTTP 200, 0 bytes\)/);
    assert.equal(item(r, dstrat(1)).outcome, 'OBSERVED_DESIRED_STATE');
    // the platform accepts it and processes it later: the read-back right after still shows the old commission
    const later = only('ignored');
    r = closed(await go(ARGV, later));
    assert.deepEqual(r.json().items.map((it) => it.outcome), ['ACCEPTED_UNVERIFIED', 'ACCEPTED_UNVERIFIED']);
    assert.match(item(r, dstrat(1)).detail, /a later read still shows the previous value/);
    assert.equal(r.code, 1, 'not a verified write');
    assert.equal(r.json().restore.length, 2, 'the old values are listed so that a later read can be compared');
    const wall = only('wall');
    r = closed(await go(ARGV, wall));
    assert.equal(r.code, 76);
    assert.equal(r.json().stop.requestSent, true);
    assert.equal(wall.log.at(-1), WRITE, 'no read after the wall');
    const login = only('login');
    r = closed(await go(ARGV, login));
    assert.equal(r.code, 77);
    assert.equal(login.log.at(-1), WRITE);
    r = closed(await go(ARGV, only('unsent')));
    assert.deepEqual(r.json().items.map((it) => [it.outcome, it.notSent]), [['FAILED', true], ['FAILED', true]]);
    assert.equal(r.json().platformWrites, 0);
    for (const [mode, re] of [['st', /the answer's st is 2001, not 0/], ['strange', /carries "error_list", which this command has no evidence how to read/]]) {
        const q = only(mode);
        r = closed(await go(ARGV, q));
        assert.match(r.json().anomalies.join(' | '), re, mode);
        assert.deepEqual(r.json().items.map((it) => it.outcome), ['OBSERVED_DESIRED_STATE', 'OBSERVED_DESIRED_STATE'], mode);
        assert.equal(posts(q).length, 1, mode);
    }
    // the platform processed all but the first: the answer names nobody, the read-back tells which
    const partial = only('partial');
    r = closed(await go(ARGV, partial));
    assert.deepEqual(r.json().items.map((it) => it.outcome), ['ACCEPTED_UNVERIFIED', 'VERIFIED_SUCCESS']);
    assert.match(item(r, dstrat(1)).detail, /a later read still shows the previous value/);
    assert.equal(r.json().overall, 'UNCERTAIN', 'one target is not confirmed: the headline is never kinder than a row');
});

test(`${NAME}: the drawer's list is read again just before the send — a strategy that moved, left the list or shows another kind is STATE_CONFLICT and is not written; a wall there is exit 76 with the write NOT sent`, async () => {
    let n = 0;
    const moving = platformFor([[1, 1], [2, 1]], { override: (payload, st) => { if (payload.url.includes('getShopLowCosStrategyList') && (n += 1) === 2) st.lowCos[0].cos_ratio.cos_ratio = 9; return undefined; } });
    const a = closed(await go(ARGV, moving));
    assert.equal(item(a, dstrat(1)).outcome, 'STATE_CONFLICT');
    assert.match(item(a, dstrat(1)).detail, /the target moved between the first read and the write \(was 5, now 9\); nothing was sent/);
    assert.equal(item(a, dstrat(2)).outcome, 'VERIFIED_SUCCESS', 'the other target is written');
    assert.deepEqual(moving.writes[0].body.edit_strategy_cos_ratio_input.map((e) => e.strategy_id), [dstrat(2)]);
    // the strategy leaves the list meanwhile (someone raised it)
    let m = 0;
    const gone = platformFor([[1, 1], [2, 1]], { override: (payload, st) => { if (payload.url.includes('getShopLowCosStrategyList') && (m += 1) === 2) st.lowCos = st.lowCos.slice(1); return undefined; } });
    const b = closed(await go(ARGV, gone));
    assert.equal(item(b, dstrat(1)).outcome, 'STATE_CONFLICT');
    assert.match(item(b, dstrat(1)).detail, /could not be re-read just before the write \(strategy \d+ is not among the strategies the 低佣金 drawer lists/);
    // the row's commission type changes meanwhile: no longer the kind this run was built for
    let k = 0;
    const kind = platformFor([[1, 1]], { override: (payload, st) => { if (payload.url.includes('getShopLowCosStrategyList') && (k += 1) === 2) st.lowCos[0].cos_ratio = { cos_ratio_type: 3, cos_ratio: 5, ladder_cos_ratio: 8 }; return undefined; } });
    const c = closed(await go(['--id', dstrat(1), '--to', '15', '--execute'], kind));
    assert.equal(item(c, dstrat(1)).outcome, 'STATE_CONFLICT');
    assert.match(item(c, dstrat(1)).detail, /just before the write the target is no longer offered this action: the commission type is 3, not fixed \(1\)/);
    assert.equal(kind.writes.length, 0);
    // the row's product changes while its commission text stays the same
    let q = 0;
    const product = platformFor([[1, 1]], { override: (payload, st) => { if (payload.url.includes('getShopLowCosStrategyList') && (q += 1) === 2) st.lowCos[0].product_info.product_id = pid(7); return undefined; } });
    const d = closed(await go(['--id', dstrat(1), '--to', '15', '--execute'], product));
    assert.equal(item(d, dstrat(1)).outcome, 'STATE_CONFLICT');
    assert.match(item(d, dstrat(1)).detail, /the row's product, commission type or second value changed between the first read and the write; nothing was sent/);
    assert.equal(product.writes.length, 0);
    // the second value of a FIXED row changes while the commission text ("5") stays the same: the request carries that value, so the row is not the one that was read
    let l = 0;
    const second = platformFor([[1, 1]], { override: (payload, st) => { if (payload.url.includes('getShopLowCosStrategyList') && (l += 1) === 2) st.lowCos[0].cos_ratio.ladder_cos_ratio = 7; return undefined; } });
    const s = closed(await go(['--id', dstrat(1), '--to', '15', '--execute'], second));
    assert.equal(item(s, dstrat(1)).outcome, 'STATE_CONFLICT');
    assert.match(item(s, dstrat(1)).detail, /the row's product, commission type or second value changed between the first read and the write; nothing was sent/);
    assert.equal(second.writes.length, 0);
    // a wall at the pre-send read
    let w = 0;
    const wall = platformFor([[1, 1]], { override: (payload) => { if (payload.url.includes('getShopLowCosStrategyList') && (w += 1) === 2) return rawAnswer(payload, {}, { status: 429 }); return undefined; } });
    const e = closed(await go(['--id', dstrat(1), '--to', '15', '--execute'], wall));
    assert.equal(e.code, 76);
    assert.equal(e.json().stop.requestSent, false);
    assert.equal(wall.writes.length, 0);
});

test(`${NAME}: a written agreement — "from" is the commission the preview printed, a compare-and-set: it holds and the target is written; it no longer holds and nothing is sent; --from does the same`, async () => {
    const p = platformFor([[1, 1]]);
    const pre = closed(await go(['--id', dstrat(1), '--to', '15'], p));
    const from = item(pre, dstrat(1)).currentValue;
    assert.equal(from, '5');
    const good = tmpFile({ targets: [{ id: dstrat(1), to: '15', from }] });
    const w = closed(await go(['--agreement', good, '--execute'], p));
    assert.equal(w.code, 0, w.err);
    assert.equal(item(w, dstrat(1)).outcome, 'VERIFIED_SUCCESS');
    const stale = tmpFile({ targets: [{ id: dstrat(1), to: '15', from: '3' }] });
    const q = platformFor([[1, 1]]);
    const s = closed(await go(['--agreement', stale, '--execute'], q));
    assert.equal(s.code, 1);
    assert.equal(item(s, dstrat(1)).outcome, 'STATE_CONFLICT');
    assert.match(item(s, dstrat(1)).detail, /the approved baseline was 3, but this target currently reads 5/);
    assert.equal(q.writes.length, 0);
    const pv = closed(await go(['--agreement', stale], platformFor([[1, 1]])));
    assert.equal(pv.code, 0, 'a preview cannot fail');
    assert.equal(item(pv, dstrat(1)).outcome, 'STATE_CONFLICT');
    const f = closed(await go(['--id', dstrat(1), '--to', '15', '--from', '3', '--execute'], platformFor([[1, 1]])));
    assert.equal(item(f, dstrat(1)).outcome, 'STATE_CONFLICT');
});

test(`${NAME}: "no change needed" is said only at the requested value in the requested KIND under the approved baseline; a drift from an approved baseline between the two reads is STATE_CONFLICT with the approval named`, async () => {
    // the row reads 5, the operator approved 3: a baseline conflict, nothing sent
    const p = platformFor([[1, 1]]);
    const a = closed(await go(['--id', dstrat(1), '--to', '5', '--from', '3', '--execute'], p));
    assert.equal(item(a, dstrat(1)).outcome, 'STATE_CONFLICT');
    assert.match(item(a, dstrat(1)).detail, /the approved baseline was 3, but this target currently reads 5/);
    assert.equal(p.writes.length, 0);
    // a stepped row whose commission number is the one asked for is NOT "at the value": it is a kind this command does not cover
    const stepped = makePlatform({ rows: [], strategies: [strategyOf(1)], lowCos: [lowCosRow(1, 1, { cos_ratio: { cos_ratio_type: 2, cos_ratio: 5, ladder_cos_ratio: 0 } })] });
    const b = closed(await go(['--id', dstrat(1), '--to', '5', '--execute'], stepped));
    assert.equal(item(b, dstrat(1)).blocked, true);
    assert.match(item(b, dstrat(1)).detail, /the commission type is 2, neither fixed \(1\) nor double \(3\)/);
    // a double row whose daily value is the fixed value asked for is not at it either
    const dual = makePlatform({ rows: [], strategies: [strategyOf(1)], lowCos: [lowCosRow(1, 1, { cos_ratio: { cos_ratio_type: 3, cos_ratio: 5, ladder_cos_ratio: 9 } })] });
    const c = closed(await go(['--id', dstrat(1), '--to', '5', '--execute'], dual));
    assert.equal(item(c, dstrat(1)).blocked, true);
    assert.equal(dual.writes.length, 0);
    // the same approved value on both reads, then the row moves before the send: the approval is what is named
    let n = 0;
    const moving = platformFor([[1, 1]], { override: (payload, st) => { if (payload.url.includes('getShopLowCosStrategyList') && (n += 1) === 2) st.lowCos[0].cos_ratio.cos_ratio = 9; return undefined; } });
    const d = closed(await go(['--id', dstrat(1), '--to', '15', '--from', '5', '--execute'], moving));
    assert.equal(item(d, dstrat(1)).outcome, 'STATE_CONFLICT');
    assert.match(item(d, dstrat(1)).detail, /state changed after approval \(approved 5, now 9\); skipped rather than overwriting it/);
    assert.equal(moving.writes.length, 0);
});

test(`${NAME}: the read-back reads each PRODUCT once; a strategy its product's list never reaches (more than the reader takes) is not found — accepted, not verified; a real write without an identity check says so`, async () => {
    const p = makePlatform({
        rows: [], strategies: [strategyOf(1), strategyOf(2), strategyOf(3, 2)],
        lowCos: [lowCosRow(1, 1), lowCosRow(2, 1), lowCosRow(3, 2)],
    });
    const agreement = tmpFile({ targets: [{ id: dstrat(1), to: '15' }, { id: dstrat(2), to: '16' }, { id: dstrat(3), to: '17' }] });
    const w = closed(await go(['--agreement', agreement, '--execute'], p));
    assert.equal(w.code, 0, w.err);
    assert.match(w.err, /note: no identity check was requested for this write \(--expect-shop-id/);
    assert.equal(w.json().transport.identity.verdict, 'NOT_CHECKED');
    assert.deepEqual(p.strategyReads.map((q) => q.product_id).sort(), [pid(1), pid(2)], 'three strategies in two products: two reads');
    const pv = closed(await go(['--agreement', agreement], platformFor([[1, 1], [2, 1], [3, 2]])));
    assert.doesNotMatch(pv.err, /no identity check was requested/, 'a preview says nothing about identity');
    // the product has 700 strategies and the reader takes 600: strategy 680 cannot be read back
    const big = makePlatform({ rows: [], strategies: Array.from({ length: 700 }, (_, i) => strategyOf(i + 1)), lowCos: [lowCosRow(680, 1)] });
    const r = closed(await go(['--id', dstrat(680), '--to', '50', '--execute'], big));
    assert.equal(item(r, dstrat(680)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(r, dstrat(680)).detail, /accepted by the platform; not yet re-read — re-read did not return this target/);
    assert.equal(r.code, 1);
    assert.equal(big.strategyReads.length, 12, 'twelve pages of 50, then the reader stops');
});

test(`${NAME}: the restore agreements are grouped by PRODUCT as well as by value — two products that read the same old value go back in separate agreements`, async () => {
    const same = { cos_ratio_type: 1, cos_ratio: 5, ladder_cos_ratio: 0 };
    const p = makePlatform({
        rows: [], strategies: [strategyOf(1, 1), strategyOf(2, 2, { cos_ratio: same })], lowCos: [lowCosRow(1, 1), lowCosRow(2, 2, { cos_ratio: same })],
    });
    const r = closed(await go(['--id', sids(1, 2), '--to', '15', '--execute'], p));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().restoreAgreements.map((a) => [a.product, a.agreement.targets.map((x) => [x.id, x.to, x.from])]), [[pid(1), [[dstrat(1), '5', '15']]], [pid(2), [[dstrat(2), '5', '15']]]]);
});

test(`${NAME}: a strategy id that appears twice in the drawer's list makes the list not complete — the repeat is counted in the reason a missing strategy gives`, async () => {
    const twice = makePlatform({ rows: [], strategies: [strategyOf(1)], lowCos: [lowCosRow(1, 1), lowCosRow(1, 1)] });
    const r = closed(await go(['--id', sids(1, 9), '--to', '15'], twice));
    assert.equal(r.json().lookup.complete, false);
    assert.match(item(r, dstrat(9)).detail, /the drawer's list is not known to be complete \(2 rows over 1 page\(s\), the answer's total is 2, 1 repeated strategy id\(s\)\), so a missing row proves nothing/);
    assert.match(item(r, dstrat(1)).detail, /2 rows carry strategy 4000000000000000001/);
});

test(`${NAME}: the way back — the restore agreement of a run is accepted by "promotion-strategy-cos-ratio" (with its --product) and puts the old commission back; the drawer no longer lists a strategy at its minimum`, async () => {
    const p = platformFor([[1, 1], [2, 1]]);
    const w = closed(await go(['--id', sids(1, 2), '--to', '15', '--execute'], p));
    assert.equal(w.code, 0, w.err);
    const groups = w.json().restoreAgreements;
    assert.equal(groups.length, 2, 'two products\' values, two agreements: here one product and two different old values');
    // this command cannot be the way back: the strategies left the drawer's list
    const again = closed(await go(['--agreement', tmpFile(groups[0].agreement), '--execute'], p));
    assert.equal(item(again, groups[0].agreement.targets[0].id).unlocated, true);
    assert.equal(p.writes.length, 1);
    // promotion-strategy-cos-ratio is (a decrease applies at once in this fake; on the platform it is scheduled)
    const back = closed(await run('promotion-strategy-cos-ratio', cosCmd, ['--product', groups[0].product, '--agreement', tmpFile(groups[0].agreement), '--execute'], p));
    assert.equal(back.code, 0, back.err);
    const id = groups[0].agreement.targets[0].id;
    assert.equal(item(back, id).outcome, 'VERIFIED_SUCCESS');
    assert.equal(heldRow(p, Number(BigInt(id) - 4000000000000000000n)).cos_ratio.cos_ratio, Number(groups[0].agreement.targets[0].to));
});

// ---------------------------------------------------------------------------------------------------------------------
// Usage errors, transport, answers that changed

test(`${NAME}: usage errors — ids, values, the agreement, options the command does not have (no --product), HTTP, --out — all before anything is made`, async () => {
    const good = tmpFile({ targets: [{ id: dstrat(1), to: '15' }] });
    const fiftyOne = Array.from({ length: 51 }, (_, i) => dstrat(i + 1)).join(',');
    const cases = [
        [['--to', '15'], /--id .* or --agreement is required/], [['--id', dstrat(1)], /--to is required/],
        [['--id', 'abc', '--to', '15'], /is not an id/], [['--id', '', '--to', '15'], /needs at least one id/], [['--id', '0123', '--to', '15'], /no leading zeros/],
        [['--id', 'constructor', '--to', '15'], /is not an id/], [['--id', '__proto__', '--to', '15'], /is not an id/], [['--id', `${dstrat(1)},${dstrat(1)}`, '--to', '15'], /names the same id twice/],
        [['--id', fiftyOne, '--to', '15'], /at most 50 at a time/],
        [['--id', dstrat(1), '--to', '0'], /this tool's bound: the batch modals' own check/], [['--id', dstrat(1), '--to', '51'], /from 1 to 50/], [['--id', dstrat(1), '--to', '1.5'], /from 1 to 50/],
        [['--id', dstrat(1), '--to', '1e1'], /from 1 to 50/], [['--id', dstrat(1), '--to', '15', '--ad-to', '0'], /--ad-to/], [['--id', dstrat(1), '--to', '15/20', '--ad-to', '21'], /give the second value once/],
        [['--id', dstrat(1), '--to', '15', '--from', '-1'], /"from" must be the current commission/],
        [['--id', dstrat(1), '--to', '15', '--agreement', good], /not both/], [['--agreement', good, '--ad-to', '20'], /not both/], [['--agreement', good, '--id', dstrat(1)], /not both/],
        [['--agreement', '/nonexistent/agreement.json'], /cannot read --agreement/], [['--agreement', tmpFile({ targets: [{ id: dstrat(1) }] })], /"to" \(the requested value\) is required/],
        [['--agreement', tmpFile({ targets: [{ id: dstrat(1), to: '0' }] })], /from 1 to 50/], [['--agreement', tmpFile({ targets: [{ id: dstrat(1), to: '15', from: 'abc' }] })], /"from" must be the current commission/],
        [['--agreement', tmpFile('{"targets":[{"id":"1","to":"x","__proto__":1}]}')], /unknown key|names the same key twice|not valid/],
        [['--product', pid(1), '--id', dstrat(1), '--to', '15'], /unknown|unexpected|--product/i],
        [['--id', dstrat(1), '--to', '15', '--transport', 'http'], /--transport http is not available for this write command/],
        [['--id', dstrat(1), '--to', '15', '--session-file', '/x/y.json'], /applies to --transport http only/],
        [['--id', dstrat(1), '--to', '15', '--expect-shop-id', 'abc'], /shop|expect/i], [['--id', dstrat(1), '--to', '15', '--bogus'], /unknown|unexpected|--bogus/i],
        [['--id', dstrat(1), '--to', '15', '--out', '/nonexistent-dir-of-dy/x.json'], /--out .*does not exist|directory does not exist/],
    ];
    for (const [argv, re] of cases) {
        const r = usage(await go(argv, platformFor([[1, 1]])));
        assert.match(r.err, re, argv.join(' '));
    }
    const h = closed(await go(['--help'], platformFor([[1, 1]])), 0);
    assert.match(h.out.split('\n')[0], /^dy buyin promotion-low-cos-edit — .* \(WRITE: a preview unless --execute\)$/);
    assert.match(h.out, /the page's\s+BatchEditStrategyCosRatio/);
    assert.match(h.out, /Processing: the platform processes the change LATER/);
    assert.match(h.out, /Not verified: the request itself, the drawer's list and the strategy list \(no answer of either was ever seen/);
    assert.match(h.out, /--transport <t>/);
    assert.doesNotMatch(h.out, /STAGED|not registered/);
});

test(`${NAME}: DY_TRANSPORT never turns a write into an HTTP write; without a stand-in transport the real page transport is used and, with the debugging endpoint closed, the run fails loudly before anything is sent`, async () => {
    const p = platformFor([[1, 1]]);
    const r = await go(['--id', dstrat(1), '--to', '15', '--execute'], p, { env: { DY_TRANSPORT: 'http' }, noHook: true });
    assert.equal(r.code, 1, r.err);
    assert.match(r.err, /CDP_UNREACHABLE/);
    assert.deepEqual(p.log, []);
    assert.equal(p.writes.length, 0);
});

test(`${NAME}: a changed drawer list is SCHEMA_MISMATCH (a required part missing or retyped), nothing is written, the transport is closed`, async () => {
    const mutations = [
        (d) => { d.data = undefined; }, (d) => { d.data = {}; }, (d) => { d.data = [null]; }, (d) => { d.data[0].strategy_id = undefined; }, (d) => { d.data[0].strategy_id = 4000000000000000001; },
        (d) => { d.data[0].product_info = undefined; }, (d) => { d.data[0].product_info.product_id = 1000000000000000001; }, (d) => { d.data[0].cos_ratio.cos_ratio = '5'; },
        (d) => { d.data[0].cos_ratio.cos_ratio_type = 'x'; }, (d) => { d.data[0].low_cos_info = 5; }, (d) => { d.total = 'many'; }, (d) => { d.total = -1; },
    ];
    for (const [i, mutate] of mutations.entries()) {
        const p = platformFor([[1, 1]], {
            override: (payload, st) => {
                if (!payload.url.includes('getShopLowCosStrategyList')) return undefined;
                const body = { st: 0, code: 0, msg: '', data: st.lowCos.map((r) => structuredClone(r)), total: st.lowCos.length, extra: {} };
                mutate(body);
                return rawAnswer(payload, body);
            },
        });
        const r = closed(await go(['--id', dstrat(1), '--to', '15', '--execute'], p));
        assert.equal(r.code, 1, `mutation ${i}: ${r.err}`);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/, `mutation ${i}`);
        assert.equal(p.writes.length, 0, `mutation ${i}`);
        assert.equal(r.out, '', `mutation ${i}: nothing is printed as a result`);
    }
    const empty = platformFor([[1, 1]], { override: (payload) => (payload.url.includes('getShopLowCosStrategyList') ? rawAnswer(payload, null, { text: '' }) : undefined) });
    const e = closed(await go(['--id', dstrat(1), '--to', '15', '--execute'], empty));
    assert.match(e.err, /\[SCHEMA_MISMATCH\]/);
    assert.equal(empty.log.length, 1, 'one request, no retry');
    const err = platformFor([[1, 1]], { override: (payload) => (payload.url.includes('getShopLowCosStrategyList') ? rawAnswer(payload, { st: 2001, code: 2001, msg: '系统繁忙', data: null }) : undefined) });
    const b = closed(await go(['--id', dstrat(1), '--to', '15', '--execute'], err));
    assert.equal(b.code, 1);
    assert.match(b.err, /code 2001/);
    assert.equal(err.writes.length, 0);
    const login = platformFor([[1, 1]], { override: (payload) => (payload.url.includes('getShopLowCosStrategyList') ? rawAnswer(payload, { st: 10008, code: 10008, msg: '登录信息已失效，请重新登录', data: {} }) : undefined) });
    const l = closed(await go(['--id', dstrat(1), '--to', '15', '--execute'], login));
    assert.equal(l.code, 77);
    assert.equal(login.writes.length, 0);
});

test(`${NAME}: a read-back that cannot be read keeps what the write said — accepted, not verified; the transport is closed, the result is printed, nothing is retried; a wall there is exit 76`, async () => {
    // the product's strategy list answers a row the contract refuses after the write
    const p = platformFor([[1, 1]], {
        override: (payload) => (payload.url.includes('getStrategyList') ? rawAnswer(payload, { st: 0, code: 0, msg: '', data: [{ strategy_id: 7 }], total: 1, extra: {} }) : undefined),
    });
    const r = closed(await go(['--id', dstrat(1), '--to', '15', '--execute'], p));
    assert.equal(p.writes.length, 1, 'the write was sent once');
    assert.equal(posts(p).length, 1, 'and never retried');
    assert.equal(r.code, 1, r.err);
    assert.equal(item(r, dstrat(1)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(r, dstrat(1)).detail, /accepted by the platform; not yet re-read — verification read failed: \[SCHEMA_MISMATCH\].*"strategy_id" as a number, not a text of digits/);
    assert.equal(r.json().platformWrites, 1);
    assert.equal(r.json().overall, 'UNCERTAIN');
    // the strategy has gone from its product's list after the write and the list says it holds every row it counts: no value to compare, not a success
    const gone = platformFor([[1, 1]], { afterWrite: (st) => { st.strategies = []; } });
    const g = closed(await go(['--id', dstrat(1), '--to', '15', '--execute'], gone));
    assert.equal(item(g, dstrat(1)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(g, dstrat(1)).detail, /a later read reported no value for the field this write changed/);
    assert.equal(g.code, 1);
    // a wall at the read-back keeps the send and exits 76
    let n = 0;
    const wall = platformFor([[1, 1]], { override: (payload) => { if (payload.url.includes('getStrategyList') && (n += 1) === 1) return rawAnswer(payload, {}, { status: 429 }); return undefined; } });
    const w = closed(await go(['--id', dstrat(1), '--to', '15', '--execute'], wall));
    assert.equal(w.code, 76);
    assert.equal(wall.writes.length, 1);
    assert.equal(item(w, dstrat(1)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(w, dstrat(1)).detail, /verification read stopped \(\[RISK_CONTROL\].*HTTP 429.*\); the write was still sent, and nothing was retried or read further/);
});
