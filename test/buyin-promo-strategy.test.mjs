import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as closeCmd from '../src/commands/buyin/promotion-strategy-close.mjs';
import * as recoverCmd from '../src/commands/buyin/promotion-strategy-recover.mjs';
import * as deleteCmd from '../src/commands/buyin/promotion-strategy-delete.mjs';
import * as stateCmd from '../src/commands/buyin/promotion-strategy-state.mjs';
import {
    OP, OPERATIONS, kindText, operationName, parseStrategyStateText, statusText, strategyListRequest, strategyOf, strategyStateText,
} from '../src/commands/buyin/promotion-strategy-common.mjs';
import { parseAnswer, strategyCloseRequest, strategyDeleteRequest, strategyRecoverRequest } from '../src/commands/buyin/promotion-write-common.mjs';
import { SITES } from '../src/sites.mjs';
import { SHOP, OPS, dstrat, item, makePlatform, opsOf, pid, rawAnswer, run, strategyRow } from './buyin-write-harness.mjs';
import { fakeFetch, run as runHttp, sessionAt } from './http-helpers.mjs';

// The 百应 STRATEGY commands (the 推广管理 strategy drawer: 关闭 / 恢复推广 / 删除) and their read, driven through the real dispatch (main) and the REAL page transport over a fake
// debugging connection (test/buyin-write-harness.mjs). Nothing here reaches a network or a browser. The requests are what the drawer's own front-end code builds (evidence grade B);
// NO ANSWER of the drawer's list has ever been seen, so the fake platform answers the CODE'S contract (strategy_id, status, operations …) with made-up values, and the tests say so.
// Every run asserts that the transports it made were all closed, and a usage error asserts that none was made.

const KINDS = ['close', 'recover', 'delete'];
const CMD = { close: closeCmd, recover: recoverCmd, delete: deleteCmd };
const NAME = { close: 'promotion-strategy-close', recover: 'promotion-strategy-recover', delete: 'promotion-strategy-delete' };
const PATH = { close: '/pc/api/strategy/close', recover: '/pc/api/strategy/recover', delete: '/pc/api/strategy/del' };
/** The operations a row offers BEFORE each command (what the page would offer for the action). */
const BEFORE = { close: OPS.effective, recover: OPS.closed, delete: OPS.ended };
/** The state text a preview prints for such a row (kind 3, status 1, removal false). */
const STATE_BEFORE = { close: 'status=1 kind=3 offers=1,3,4,97,98 grey=none removal=false', recover: 'status=1 kind=3 offers=2,4,97 grey=none removal=false', delete: 'status=1 kind=3 offers=4,5,97 grey=none removal=false' };
/** What the read-back shows after the write took effect (delete: no row). */
const STATE_AFTER = { close: 'status=1 kind=3 offers=2,3,4,97,98 grey=none removal=false', recover: 'status=1 kind=3 offers=1,4,97 grey=none removal=false', delete: null };
const BODY = { close: (...ns) => ({ strategy_ids: ns.map(dstrat).join(',') }), recover: (n) => ({ strategy_id: dstrat(n) }), delete: (...ns) => ({ strategy_ids: ns.map(dstrat).join(',') }) };

const LIST = 'GET /pc/api/strategy/getStrategyList';
const WRITE = { close: 'POST /pc/api/strategy/close', recover: 'POST /pc/api/strategy/recover', delete: 'POST /pc/api/strategy/del' };

const go = (kind, argv, platform, opts) => run(NAME[kind], CMD[kind], argv, platform, opts);
const goState = (argv, platform, opts) => run('promotion-strategy-state', stateCmd, argv, platform, opts);
/** Every run must have closed every transport it made (a leak would leave a debugging connection open). */
const closed = (r, made = 1) => { assert.equal(r.made, made, 'transports made'); assert.equal(r.closed, made, 'transports closed'); return r; };
const usage = (r) => { assert.equal(r.code, 2, r.err); assert.equal(r.made, 0, 'a usage error makes no transport'); assert.deepEqual(r.platform.log, [], 'and sends nothing'); return r; };
const tmpFile = (obj, name = 'agreement.json') => { const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dy-by-strategy-')), name); fs.writeFileSync(f, typeof obj === 'string' ? obj : JSON.stringify(obj)); return f; };
const sids = (...ns) => ns.map(dstrat).join(',');
const posts = (platform) => platform.log.filter((l) => l.startsWith('POST'));
const lists = (platform) => platform.log.filter((l) => l === LIST);

/** `count` strategies of product 1 (n = first .. first+count-1) in the state before `kind`'s action. */
const strategies = (kind, count, first = 1, productNo = 1, over = {}) => Array.from({ length: count }, (_, i) => ({ productId: pid(productNo), row: strategyRow(first + i, { operations: opsOf(BEFORE[kind]), ...over }) }));
const platformFor = (kind, count = 3, opts = {}) => makePlatform({ rows: [], strategies: strategies(kind, count), ...opts });
const heldRow = (platform, n) => platform.strategies.find((e) => e.row.strategy_id === dstrat(n))?.row;
const offersOf = (platform, n) => heldRow(platform, n)?.operations.filter((o) => !o.is_grey).map((o) => o.type).sort((a, b) => a - b);
/** Whether strategy n reads the way the action should leave it. */
const applied = (kind, platform, n) => {
    const r = heldRow(platform, n);
    if (kind === 'delete') return r === undefined;
    return kind === 'close' ? offersOf(platform, n).includes(2) && !offersOf(platform, n).includes(1) : offersOf(platform, n).includes(1) && !offersOf(platform, n).includes(2);
};
const argvFor = (kind, ...ns) => ['--product', pid(1), '--id', kind === 'recover' ? dstrat(ns[0]) : sids(...ns)];

// ---------------------------------------------------------------------------------------------------------------------
// The fixture tells its fields apart

test('fixture: every number of a strategy row has its own value (so a reader that swaps two fields is caught), and the states differ', () => {
    const r = strategyRow(1);
    const numbers = [r.status, r.valid_kol_range, r.source, r.cos_ratio.cos_ratio_type, r.cos_ratio.cos_ratio, r.cos_ratio.ladder_cos_ratio];
    assert.equal(new Set(numbers).size, numbers.length);
    assert.equal(new Set(r.operations.map((o) => o.type)).size, r.operations.length);
    assert.notEqual(strategyRow(1).strategy_id, strategyRow(2).strategy_id);
    assert.notEqual(r.start_time, r.end_time);
    assert.equal(new Set(Object.values(STATE_BEFORE)).size, 3);
    assert.notEqual(dstrat(1), pid(1), 'a strategy id is not a product id');
});

// ---------------------------------------------------------------------------------------------------------------------
// The requests, built from the page's own code (fidelity)

test('requests: each strategy action is what the drawer\'s client builds — POST, application/json exactly, and exactly these bodies (the ids of close and delete are ONE TEXT)', () => {
    const close = strategyCloseRequest([dstrat(1), dstrat(2)]);
    assert.equal(close.method, 'POST');
    assert.equal(close.url, `${SITES.buyin.origin}/pc/api/strategy/close`);
    assert.deepEqual(close.headers, [['Content-Type', 'application/json']], 'no charset: the page sends application/json');
    assert.equal(close.body, '{"strategy_ids":"4000000000000000001,4000000000000000002"}', 'the page joins the ids with commas: a text, not a list');
    assert.equal(strategyCloseRequest([dstrat(1)]).body, '{"strategy_ids":"4000000000000000001"}', 'one strategy is the same text form');
    const recover = strategyRecoverRequest(dstrat(3));
    assert.equal(recover.url, `${SITES.buyin.origin}/pc/api/strategy/recover`);
    assert.equal(recover.body, '{"strategy_id":"4000000000000000003"}', 'one strategy, a text — not a list');
    const del = strategyDeleteRequest([dstrat(1), dstrat(2), dstrat(3)]);
    assert.equal(del.url, `${SITES.buyin.origin}/pc/api/strategy/del`);
    assert.equal(del.body, '{"strategy_ids":"4000000000000000001,4000000000000000002,4000000000000000003"}');
    for (const req of [close, recover, del]) {
        assert.equal(req.method, 'POST');
        assert.deepEqual(req.headers, [['Content-Type', 'application/json']]);
        assert.equal(req.bodyType, 'json');
        assert.equal(new URL(req.url).search, '', 'no query: what the page SDK adds (a_bogus, verifyFp, fp) is not ours');
    }
    // the list: the drawer's own keys, in its order
    const list = strategyListRequest(pid(1), 2, 50);
    assert.equal(list.method, 'GET');
    assert.deepEqual([...new URL(list.url).searchParams.entries()], [['page', '2'], ['status', '0'], ['product_id', pid(1)], ['pageSize', '50']]);
    assert.equal(list.body, null);
});

test('rows: strategyOf reads a row strictly — the required parts (strategy_id, status, operations) and every optional part that is present; prototype keys are field names, not tables', () => {
    const s = strategyOf(strategyRow(1), 0, 'x');
    assert.deepEqual(
        [s.strategyId, s.status, s.kind, s.source, s.removalNextDay, s.startTime, s.endTime, s.cosRatioType, s.cosRatio, s.ladderCosRatio, s.offered, s.grey],
        [dstrat(1), 1, 3, 5, false, '2026-01-01 00:00:00', '2026-12-31 23:59:59', 2, 18, 0, [1, 3, 4, 97, 98], []],
    );
    // optional parts absent are null, never a default
    const bare = strategyOf({ strategy_id: dstrat(2), status: 2, operations: [] }, 0, 'x');
    assert.deepEqual([bare.kind, bare.source, bare.removalNextDay, bare.startTime, bare.cosRatio, bare.offered], [null, null, null, null, null, []]);
    // greyed out is not offered
    const grey = strategyOf({ strategy_id: dstrat(3), status: 1, operations: opsOf([1, 5], [5]) }, 0, 'x');
    assert.deepEqual([grey.offered, grey.grey], [[1], [5]]);
    const bad = (row, re) => assert.throws(() => strategyOf(row, 4, 'x'), (e) => e.code === 'SCHEMA_MISMATCH' && re.test(e.message), JSON.stringify(row).slice(0, 80));
    const ok = () => strategyRow(1);
    bad(null, /row 4 is not an object/);
    bad([], /row 4 is not an object/);
    bad({ ...ok(), strategy_id: undefined }, /"strategy_id" as missing, not a text of digits/);
    bad({ ...ok(), strategy_id: 4000000000000000001 }, /"strategy_id" as a number, not a text of digits/);
    bad({ ...ok(), strategy_id: '12ab' }, /"strategy_id"/);
    bad({ ...ok(), strategy_id: '' }, /"strategy_id"/);
    bad({ ...ok(), status: '1' }, /"status" as a string, not a whole number/);
    bad({ ...ok(), status: 1.5 }, /"status"/);
    bad({ ...ok(), status: null }, /"status" as null/);
    bad({ ...ok(), operations: undefined }, /"operations" as missing, not a list/);
    bad({ ...ok(), operations: null }, /"operations" as null/);
    bad({ ...ok(), operations: {} }, /"operations" as an object, not a list/);
    bad({ ...ok(), operations: [null] }, /operations\[0\] as null, not an object/);
    bad({ ...ok(), operations: [{ is_grey: false }] }, /operations\[0\]\.type as missing/);
    bad({ ...ok(), operations: [{ type: '1' }] }, /operations\[0\]\.type as a string/);
    bad({ ...ok(), operations: [{ type: 1, is_grey: 'no' }] }, /operations\[0\]\.is_grey as a string, not true or false/);
    bad({ ...ok(), operations: [{ type: 1, is_grey: 1 }] }, /is_grey as a number/);
    bad({ ...ok(), operations: [{ type: 1 }, { type: 1, is_grey: true }] }, /lists the same operation type twice/);
    bad({ ...ok(), valid_kol_range: '3' }, /"valid_kol_range" as a string, not a whole number/);
    bad({ ...ok(), source: 'x' }, /"source"/);
    bad({ ...ok(), is_del_next_day: 'true' }, /"is_del_next_day" as a string, not true or false/);
    bad({ ...ok(), start_time: 20260101 }, /"start_time" as a number, not a text/);
    bad({ ...ok(), cos_ratio: 17 }, /"cos_ratio" as a number, not an object/);
    bad({ ...ok(), cos_ratio: { cos_ratio: '17' } }, /"cos_ratio\.cos_ratio" as a string, not a whole number/);
    // a null optional part is absent, an empty object of cos_ratio is all-null
    assert.equal(strategyOf({ ...ok(), valid_kol_range: null, cos_ratio: {} }, 0, 'x').kind, null);
    // the page's words, looked up by own key only
    assert.equal(operationName(1), 'CLOSE');
    assert.equal(operationName(999), null);
    assert.equal(operationName('constructor'), null);
    assert.equal(statusText(1), '生效中');
    assert.equal(statusText('__proto__'), null);
    assert.equal(kindText('toString'), null);
    assert.equal(Object.hasOwn(OPERATIONS, 'constructor'), false);
});

test('state text: printed in the platform\'s codes and read back exactly; text that is not a state is refused', () => {
    const s = strategyOf(strategyRow(1, { operations: opsOf([1, 3, 5], [5]), is_del_next_day: true }), 0, 'x');
    assert.equal(strategyStateText(s), 'status=1 kind=3 offers=1,3 grey=5 removal=true');
    assert.deepEqual(parseStrategyStateText('status=1 kind=3 offers=1,3 grey=5 removal=true'), { status: 1, kind: 3, offers: [1, 3], grey: [5], removal: true });
    assert.deepEqual(parseStrategyStateText('status=4 kind=absent offers=none grey=none removal=absent'), { status: 4, kind: null, offers: [], grey: [], removal: null });
    for (const bad of ['', 'status=1', 'status=1 kind=3 offers= grey=none removal=false', 'status=x kind=3 offers=1 grey=none removal=false', 'status=1 kind=3 offers=1 grey=none removal=maybe',
        'status=1 kind=3 offers=1 grey=none removal=false and more', 'note status=1 kind=3 offers=1 grey=none removal=false', 'status=1 kind=3 offers=1,, grey=none removal=false', null, undefined, 42]) {
        assert.equal(parseStrategyStateText(bad), null, String(bad));
    }
    for (const kind of KINDS) assert.notEqual(parseStrategyStateText(STATE_BEFORE[kind]), null);
});

// ---------------------------------------------------------------------------------------------------------------------
// The answers of close and delete (data.error_infos), as the page reads them

test('answers: error_infos names the strategies that failed — with an id it is attributed, one strategy asked and one entry is about it, several anonymous entries are unattributed', () => {
    const o = (ids) => ({ expectedIds: ids, idKind: 'strategy_id', endpointName: 'strategy/close', contract: { successList: 'unknown', counters: 'unknown' }, knownNotices: [], envelope: { st: 0 } });
    const none = parseAnswer('strategy_close', {}, o([dstrat(1)]));
    assert.deepEqual([none.hasExplicitFailure, none.trustworthy, none.anomalies], [false, true, []]);
    assert.equal(parseAnswer('strategy_close', { error_infos: [] }, o([dstrat(1)])).hasExplicitFailure, false);
    const named = parseAnswer('strategy_close', { error_infos: [{ strategy_id: dstrat(2), error_reason: '不支持关闭' }] }, o([dstrat(1), dstrat(2)]));
    assert.deepEqual([...named.failuresById], [[dstrat(2), '不支持关闭']]);
    assert.equal(named.trustworthy, true);
    const sole = parseAnswer('strategy_del', { error_infos: [{ strategy_type: 1, error_reason: '生效中的策略不能删除' }] }, o([dstrat(1)]));
    assert.deepEqual([...sole.failuresById], [[dstrat(1), '生效中的策略不能删除']], 'one asked, one entry back: it is about that one');
    const anon = parseAnswer('strategy_close', { error_infos: [{ error_reason: 'a' }, { error_reason: 'b' }] }, o([dstrat(1), dstrat(2), dstrat(3)]));
    assert.deepEqual([anon.failuresById.size, anon.hasUnattributedError, anon.trustworthy], [0, true, false]);
    const oneOfTwo = parseAnswer('strategy_close', { error_infos: [{ error_reason: 'a' }] }, o([dstrat(1), dstrat(2)]));
    assert.equal(oneOfTwo.hasUnattributedError, true, 'one entry with no id and two asked: which one failed is not said');
    assert.equal(parseAnswer('strategy_close', { error_infos: {} }, o([dstrat(1)])).anomalies.some((a) => /error_infos is present but is not a list/.test(a)), true);
    assert.equal(parseAnswer('strategy_close', { error_list: [{ note: 'x' }] }, o([dstrat(1)])).anomalies.some((a) => /error_list.*no evidence how to read/.test(a)), true);
    assert.equal(parseAnswer('strategy_recover', {}, { ...o([dstrat(1)]), envelope: { st: 2001 } }).anomalies.some((a) => /st is 2001/.test(a)), true);
    assert.throws(() => parseAnswer('strategy_nope', {}, o([dstrat(1)])), RangeError);
});

// ---------------------------------------------------------------------------------------------------------------------
// The three writes, one matrix each

for (const kind of KINDS) {
    const name = NAME[kind];

    test(`${name} preview: reads the list, writes nothing — the request a run would send is the page's, the state is printed in the platform's codes, exit 0`, async () => {
        const p = platformFor(kind, 3);
        const argv = argvFor(kind, ...(kind === 'recover' ? [2] : [1, 3]));
        const r = closed(await go(kind, argv, p));
        assert.equal(r.code, 0, r.err);
        assert.deepEqual(p.log, [LIST]);
        assert.deepEqual(p.strategyReads, [{ page: '1', status: '0', product_id: pid(1), pageSize: '50' }]);
        const res = r.json();
        assert.equal(res.executed, false);
        assert.equal(res.overall, 'PREVIEW_ONLY');
        assert.equal(res.platformWrites, 0);
        assert.equal(res.product, pid(1));
        const wanted = kind === 'recover' ? [2] : [1, 3];
        assert.deepEqual(res.items.map((it) => [it.targetKind, it.targetId, it.outcome, it.currentValue]), wanted.map((n) => ['strategy_id', dstrat(n), 'PREVIEW', STATE_BEFORE[kind]]));
        assert.deepEqual(res.request, { method: 'POST', path: PATH[kind], body: BODY[kind](...wanted) });
        assert.match(res.note, /request: what a run with --execute would send/);
        assert.deepEqual(res.restore, []);
        assert.deepEqual(res.lookup, { via: 'GET /pc/api/strategy/getStrategyList (product_id)', asked: wanted.length, rowsAnswered: 3, total: 3, pages: 1, complete: true });
        assert.equal(res.request.headers, undefined, 'no header or cookie in the result');
        assert.doesNotMatch(r.err, /no identity check was requested/, 'a preview says nothing about identity');
        assert.equal(posts(p).length, 0);
        for (const n of wanted) assert.equal(applied(kind, p, n), false, 'nothing changed');
        assert.match(res.items[0].detail, new RegExp(`strategy ${dstrat(wanted[0])}, status 1 \\(生效中\\), kind 3 \\(条件圈选达人\\), offers`));
    });

    test(`${name} write: identity first, the list, the conflict re-read, ONE write of the page's body, the read-back — VERIFIED_SUCCESS, no restore list`, async () => {
        const p = platformFor(kind, 3);
        const wanted = kind === 'recover' ? [2] : [1, 3];
        const r = closed(await go(kind, [...argvFor(kind, ...wanted), '--execute', '--expect-shop-id', SHOP], p));
        assert.equal(r.code, 0, r.err);
        assert.deepEqual(p.log, ['GET /index/getUser', LIST, LIST, WRITE[kind], LIST]);
        assert.equal(p.writes.length, 1);
        assert.deepEqual(p.writes[0].body, BODY[kind](...wanted));
        assert.deepEqual(p.writes[0].headers, [['Content-Type', 'application/json']]);
        const res = r.json();
        assert.equal(res.overall, 'VERIFIED');
        assert.equal(res.platformWrites, 1);
        for (const n of wanted) {
            assert.equal(item(r, dstrat(n)).outcome, 'VERIFIED_SUCCESS');
            assert.equal(item(r, dstrat(n)).observedValue, STATE_AFTER[kind]);
            assert.equal(applied(kind, p, n), true);
        }
        assert.deepEqual(res.restore, []);
        assert.ok(res.restoreHint.length > 0);
        assert.match((res.notes ?? []).join(' '), /restore is empty on purpose/);
        assert.equal(res.transport.identity.verdict, 'MATCH');
        assert.deepEqual(r.ledger.map((l) => l.purpose), ['identity-precheck', 'request', 'request', 'write', 'request']);
        assert.doesNotMatch(r.out + r.err, new RegExp(SHOP));
        // the strategy that was not asked for is untouched
        if (kind !== 'recover') assert.equal(applied(kind, p, 2), false);
        else { assert.equal(applied(kind, p, 1), false); assert.equal(applied(kind, p, 3), false); }
    });

    test(`${name}: a real write without an identity check says so once and still goes out; a preview says nothing about it`, async () => {
        const p = platformFor(kind, 2);
        const r = closed(await go(kind, [...argvFor(kind, 1), '--execute'], p));
        assert.equal(r.code, 0, r.err);
        assert.match(r.err, /note: no identity check was requested for this write \(--expect-shop-id/);
        assert.equal(r.json().transport.identity.verdict, 'NOT_CHECKED');
        assert.equal(p.writes.length, 1, 'the tool adds no gate');
        const left = closed(await go(kind, [...argvFor(kind, 1), '--execute'], platformFor(kind, 2), { env: { DY_EXPECT_AAVID: '9300000000000001' } }));
        assert.match(left.err, /an identity expectation was given, but no identity check of it ran for this write/);
    });

    test(`${name}: another login is exit 79 and NOTHING else is sent; --out writes the result and keeps stdout empty`, async () => {
        const p = platformFor(kind, 2, { shop: '9100000000000002' });
        const r = closed(await go(kind, [...argvFor(kind, 1), '--execute', '--expect-shop-id', SHOP], p));
        assert.equal(r.code, 79);
        assert.deepEqual(p.log, ['GET /index/getUser']);
        assert.equal(p.writes.length, 0);
        const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dy-by-strategy-out-')), 'result.json');
        const q = closed(await go(kind, [...argvFor(kind, 1), '--out', file], platformFor(kind, 2)));
        assert.equal(q.code, 0, q.err);
        assert.equal(q.out, '');
        assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).command, NAME[kind]);
    });

    test(`${name}: answers of every kind — refused, lost, empty, acknowledged-but-not-applied, wall, login, refused to start, st, unknown part — one write, never a kinder outcome than the evidence`, async () => {
        const only = (mode) => platformFor(kind, 2, { write: mode });
        const argv = [...argvFor(kind, 1), '--execute'];
        const after = STATE_AFTER[kind];
        const refuse = only('refuse');
        let r = closed(await go(kind, argv, refuse));
        assert.equal(r.code, 1);
        assert.equal(item(r, dstrat(1)).outcome, 'FAILED');
        assert.match(item(r, dstrat(1)).detail, /the platform refused this write and said why: code 2001 — 商品佣金设置失败 <digits>/);
        assert.match(item(r, dstrat(1)).detail, /A later read confirms the value did not change/);
        assert.equal(applied(kind, refuse, 1), false);
        const lost = only('lost');
        r = closed(await go(kind, argv, lost));
        assert.equal(item(r, dstrat(1)).outcome, 'OBSERVED_DESIRED_STATE');
        assert.equal(item(r, dstrat(1)).observedValue, after);
        assert.match(r.err, /OUTCOME_UNKNOWN/);
        assert.equal(r.code, 1);
        assert.equal(posts(lost).length, 1);
        r = closed(await go(kind, argv, only('empty')));
        assert.equal(item(r, dstrat(1)).outcome, 'OBSERVED_DESIRED_STATE');
        assert.match(item(r, dstrat(1)).detail, /the answer is not JSON \(HTTP 200, 0 bytes\)/);
        r = closed(await go(kind, argv, only('ignored')));
        assert.equal(item(r, dstrat(1)).outcome, 'ACCEPTED_UNVERIFIED');
        assert.match(item(r, dstrat(1)).detail, /a later read still shows the previous value/);
        assert.equal(r.code, 1);
        const wall = only('wall');
        r = closed(await go(kind, argv, wall));
        assert.equal(r.code, 76);
        assert.equal(r.json().stop.requestSent, true);
        assert.equal(wall.log.at(-1), WRITE[kind], 'no read after the wall');
        const login = only('login');
        r = closed(await go(kind, argv, login));
        assert.equal(r.code, 77);
        assert.equal(login.log.at(-1), WRITE[kind]);
        r = closed(await go(kind, argv, only('unsent')));
        assert.equal(item(r, dstrat(1)).outcome, 'FAILED');
        assert.equal(item(r, dstrat(1)).notSent, true);
        assert.equal(r.json().platformWrites, 0);
        for (const [mode, re] of [['st', /the answer's st is 2001, not 0/], ['strange', /carries "error_list", which this command has no evidence how to read/]]) {
            const q = only(mode);
            r = closed(await go(kind, argv, q));
            assert.match(r.json().anomalies.join(' | '), re, mode);
            assert.equal(item(r, dstrat(1)).outcome, 'OBSERVED_DESIRED_STATE', mode);
            assert.equal(posts(q).length, 1, mode);
        }
    });

    test(`${name}: the list is read again just before the send — a target that moved, or is no longer offered the action, is STATE_CONFLICT and is not written; a wall there is exit 76 with the write NOT sent`, async () => {
        // the strategy changes between the first read and the pre-send read: another party acts on it (the state text differs)
        let n = 0;
        const moving = platformFor(kind, 2, {
            override: (payload, st) => {
                if (payload.url.includes('getStrategyList') && (n += 1) === 2) st.strategies[0].row.is_del_next_day = true;
                return undefined;
            },
        });
        const a = closed(await go(kind, [...argvFor(kind, 1), '--execute'], moving));
        assert.equal(item(a, dstrat(1)).outcome, 'STATE_CONFLICT');
        assert.match(item(a, dstrat(1)).detail, /the target moved between the first read and the write \(was status=1 kind=3 offers=[\d,]+ grey=none removal=false, now status=1 kind=3 offers=[\d,]+ grey=none removal=true\); nothing was sent/);
        assert.equal(moving.writes.length, 0);
        assert.equal(a.json().platformWrites, 0);
        assert.equal(a.code, 1);
        // the platform stops offering the action meanwhile
        let m = 0;
        const gone = platformFor(kind, 2, {
            override: (payload, st) => {
                if (payload.url.includes('getStrategyList') && (m += 1) === 2) st.strategies[0].row.operations = opsOf([4, 97]);
                return undefined;
            },
        });
        const b = closed(await go(kind, [...argvFor(kind, 1), '--execute'], gone));
        assert.equal(item(b, dstrat(1)).outcome, 'STATE_CONFLICT');
        assert.match(item(b, dstrat(1)).detail, /just before the write the target is no longer offered this action: the row does not offer/);
        assert.equal(gone.writes.length, 0);
        // the pre-send read meets a wall: exit 76, nothing written
        let w = 0;
        const wall = platformFor(kind, 2, { override: (payload) => { if (payload.url.includes('getStrategyList') && (w += 1) === 2) return rawAnswer(payload, {}, { status: 429 }); return undefined; } });
        const c = closed(await go(kind, [...argvFor(kind, 1), '--execute'], wall));
        assert.equal(c.code, 76);
        assert.equal(c.json().stop.requestSent, false);
        assert.equal(wall.writes.length, 0);
        // the strategy has vanished from the list before the send
        let v = 0;
        const vanish = platformFor(kind, 2, { override: (payload, st) => { if (payload.url.includes('getStrategyList') && (v += 1) === 2) st.strategies = st.strategies.slice(1); return undefined; } });
        const d = closed(await go(kind, [...argvFor(kind, 1), '--execute'], vanish));
        assert.equal(item(d, dstrat(1)).outcome, 'STATE_CONFLICT');
        assert.match(item(d, dstrat(1)).detail, /could not be re-read just before the write \(strategy \d+ is not among the strategies the drawer lists for this product/);
        assert.equal(vanish.writes.length, 0);
    });

    test(`${name}: a written agreement — "from" is the state text the preview printed, a compare-and-set: it holds and the target is written; it no longer holds and nothing is sent`, async () => {
        const word = kind;
        const p = platformFor(kind, 2);
        const pre = closed(await go(kind, argvFor(kind, 1), p));
        const from = item(pre, dstrat(1)).currentValue;
        assert.equal(from, STATE_BEFORE[kind]);
        const good = tmpFile({ targets: [{ id: dstrat(1), to: word, from }] });
        const w = closed(await go(kind, ['--product', pid(1), '--agreement', good, '--execute'], p));
        assert.equal(w.code, 0, w.err);
        assert.equal(item(w, dstrat(1)).outcome, 'VERIFIED_SUCCESS');
        assert.equal(applied(kind, p, 1), true);
        const stale = tmpFile({ targets: [{ id: dstrat(1), to: word, from: 'status=2 kind=3 offers=4,97 grey=none removal=false' }] });
        const q = platformFor(kind, 2);
        const s = closed(await go(kind, ['--product', pid(1), '--agreement', stale, '--execute'], q));
        assert.equal(s.code, 1);
        assert.equal(item(s, dstrat(1)).outcome, 'STATE_CONFLICT');
        assert.match(item(s, dstrat(1)).detail, /the approved baseline was status=2 kind=3 offers=4,97 grey=none removal=false, but this target currently reads status=1/);
        assert.equal(q.writes.length, 0);
        // the preview of a stale agreement says so without sending anything
        const pv = closed(await go(kind, ['--product', pid(1), '--agreement', stale], platformFor(kind, 2)));
        assert.equal(item(pv, dstrat(1)).outcome, 'STATE_CONFLICT');
        assert.equal(pv.code, 0, 'a preview cannot fail');
        assert.match(pv.err, /\[PREVIEW\] 1 target\(s\) would be refused/);
    });

    test(`${name}: a strategy that is not in the drawer's list is not found and never sent; a list that may be incomplete proves no absence; a repeated strategy id is ambiguous and blocked`, async () => {
        const p = platformFor(kind, 2);
        const missing = kind === 'recover' ? ['--product', pid(1), '--id', dstrat(9), '--execute'] : ['--product', pid(1), '--id', sids(1, 9), '--execute'];
        const r = closed(await go(kind, missing, p));
        assert.equal(item(r, dstrat(9)).unlocated, true);
        assert.equal(item(r, dstrat(9)).outcome, 'FAILED');
        assert.equal(item(r, dstrat(9)).notSent, true);
        assert.match(item(r, dstrat(9)).detail, new RegExp(`strategy ${dstrat(9)} is not among the strategies the drawer lists for this product`));
        if (kind !== 'recover') assert.deepEqual(p.writes[0].body, BODY[kind](1), 'only the located strategy is in the request');
        // another product's strategy is not this product's
        const other = makePlatform({ rows: [], strategies: [...strategies(kind, 1), ...strategies(kind, 1, 2, 2)] });
        const o = closed(await go(kind, ['--product', pid(1), '--id', dstrat(2), '--execute'], other));
        assert.equal(item(o, dstrat(2)).unlocated, true);
        assert.equal(other.writes.length, 0);
        // 700 strategies: the read stops after 12 pages of 50, so the list is not known to be complete
        const many = makePlatform({ rows: [], strategies: strategies(kind, 700) });
        const far = closed(await go(kind, ['--product', pid(1), '--id', dstrat(680)], many));
        assert.equal(item(far, dstrat(680)).unlocated, true);
        assert.match(item(far, dstrat(680)).detail, /the list of this product's strategies is not known to be complete \(600 rows over 12 page\(s\), the answer's total is 700\), so a missing row proves nothing/);
        assert.equal(far.json().lookup.complete, false);
        assert.equal(lists(many).length, 12, 'twelve pages, then it stops');
        const near = closed(await go(kind, ['--product', pid(1), '--id', dstrat(120)], makePlatform({ rows: [], strategies: strategies(kind, 700) })));
        assert.equal(item(near, dstrat(120)).unlocated, false, 'a strategy on page 3 is found');
        assert.equal(item(near, dstrat(120)).outcome, 'PREVIEW');
        // a strategy id twice in the list: which row is meant cannot be told
        const twice = makePlatform({ rows: [], strategies: [...strategies(kind, 1), ...strategies(kind, 1)] });
        const t = closed(await go(kind, argvFor(kind, 1), twice));
        assert.equal(item(t, dstrat(1)).blocked, true);
        assert.match(item(t, dstrat(1)).detail, /2 rows carry strategy 4000000000000000001: which one is meant cannot be told/);
        assert.equal(t.json().request, undefined);
    });

    test(`${name}: a row the platform does not offer the action for is BLOCKED — greyed out and absent are told apart, the run is PARTIAL, the others are written`, async () => {
        const greyType = kind === 'close' ? 1 : kind === 'recover' ? 2 : 5;
        const mixed = makePlatform({
            rows: [], strategies: [
                { productId: pid(1), row: strategyRow(1, { operations: opsOf(BEFORE[kind]) }) },
                { productId: pid(1), row: strategyRow(2, { operations: opsOf([4, 97]) }) }, // the action is not among its operations
                { productId: pid(1), row: strategyRow(3, { operations: opsOf([...new Set([...BEFORE[kind], greyType])], [greyType]) }) }, // in its operations, greyed out
            ],
        });
        const word = { close: '关闭', recover: '恢复推广', delete: '删除' }[kind];
        if (kind === 'recover') {
            // recover takes one strategy: run it per strategy
            const b2 = closed(await go(kind, argvFor(kind, 2), mixed));
            assert.equal(item(b2, dstrat(2)).blocked, true);
            assert.match(item(b2, dstrat(2)).detail, /^blocked — the row does not offer 恢复推广 \(it offers 复制 \(4\), DETAIL \(97\)\): the page shows it only for a closed strategy; nothing is sent for it/);
            const b3 = closed(await go(kind, argvFor(kind, 3), mixed));
            assert.equal(item(b3, dstrat(3)).blocked, true);
            assert.match(item(b3, dstrat(3)).detail, /^blocked — the row shows 恢复推广 greyed out: the platform disables it/);
            assert.equal(b3.json().request, undefined, 'nothing would be sent');
            assert.equal(mixed.writes.length, 0);
            return;
        }
        const r = closed(await go(kind, ['--product', pid(1), '--id', sids(1, 2, 3), '--execute'], mixed));
        assert.equal(r.code, 1);
        assert.deepEqual(mixed.writes[0].body, BODY[kind](1), 'only the offered strategy is in the request');
        assert.equal(item(r, dstrat(1)).outcome, 'VERIFIED_SUCCESS');
        assert.equal(item(r, dstrat(2)).outcome, 'FAILED');
        assert.equal(item(r, dstrat(2)).notSent, true);
        assert.match(item(r, dstrat(2)).detail, new RegExp(`^blocked — the row does not offer ${word} \\(it offers 复制 \\(4\\), DETAIL \\(97\\)\\): the page enables ${word} only where the platform offers it; nothing is sent for it`));
        assert.equal(item(r, dstrat(3)).outcome, 'FAILED');
        assert.match(item(r, dstrat(3)).detail, new RegExp(`^blocked — the row shows ${word} greyed out: the platform disables it`));
        assert.equal(r.json().overall, 'PARTIAL');
        assert.equal(applied(kind, mixed, 2), false);
        assert.equal(applied(kind, mixed, 3), false);
    });

        test(`${name}: usage errors — product, ids, the agreement, options the command does not have, HTTP, --out — all before anything is made`, async () => {
        const good = tmpFile({ targets: [{ id: dstrat(1), to: kind }] });
        const fiftyOne = Array.from({ length: 51 }, (_, i) => dstrat(i + 1)).join(',');
        const cases = [
            [['--id', dstrat(1)], /--product .* is required/], [['--product', 'abc', '--id', dstrat(1)], /is not an id/], [['--product', `${pid(1)},${pid(2)}`, '--id', dstrat(1)], /at most 1|names 2 ids/],
            [['--product', pid(1)], /--id .* or --agreement is required/], [['--product', pid(1), '--id', 'abc'], /is not an id/], [['--product', pid(1), '--id', ''], /needs at least one id/],
            [['--product', pid(1), '--id', '0123'], /no leading zeros/], [['--product', pid(1), '--id', 'constructor'], /is not an id/], [['--product', pid(1), '--id', '__proto__'], /is not an id/],
            [['--product', pid(1), '--id', `${dstrat(1)},${dstrat(1)}`], /names the same id twice/],
            [['--product', pid(1), '--id', dstrat(1), '--agreement', good], /not both/], [['--product', pid(1), '--agreement', '/nonexistent/agreement.json'], /cannot read --agreement/],
            [['--product', pid(1), '--agreement', tmpFile({ targets: [{ id: dstrat(1), to: 'other' }] })], new RegExp(`"to" must be "${kind}" for this command`)],
            [['--product', pid(1), '--agreement', tmpFile({ targets: [{ id: dstrat(1), to: kind, from: 'not a state' }] })], /"from" must be the state text a preview printed/],
            [['--product', pid(1), '--agreement', tmpFile({ targets: [{ id: dstrat(1), to: kind, from: 5 }] })], /"from"/],
            [['--product', pid(1), '--agreement', tmpFile('{"targets":[{"id":"1","to":"x","__proto__":1}]}')], /unknown key|names the same key twice|not valid/],
            [['--agreement', good], /--product .* is required/],
            [['--product', pid(1), '--id', dstrat(1), '--transport', 'http'], /--transport http is not available for this write command/],
            [['--product', pid(1), '--id', dstrat(1), '--session-file', '/x/y.json'], /applies to --transport http only/],
            [['--product', pid(1), '--id', dstrat(1), '--expect-shop-id', 'abc'], /shop|expect/i],
            [['--product', pid(1), '--id', dstrat(1), '--bogus'], /unknown|unexpected|--bogus/i],
            [['--product', pid(1), '--id', dstrat(1), '--to', '25'], /unknown|unexpected|--to/i],
            [['--product', pid(1), '--id', dstrat(1), '--out', '/nonexistent-dir-of-dy/x.json'], /--out .*does not exist|directory does not exist/],
        ];
        if (kind !== 'recover') cases.push([['--product', pid(1), '--id', fiftyOne], /at most 50 at a time/]);
        else cases.push([['--product', pid(1), '--id', sids(1, 2)], /takes ONE strategy: the drawer's 恢复推广 has no batch form \(2 were given\)/]);
        for (const [argv, re] of cases) {
            const r = usage(await go(kind, argv, platformFor(kind, 2)));
            assert.match(r.err, re, argv.join(' '));
        }
        const h = closed(await go(kind, ['--help'], platformFor(kind, 2)), 0);
        assert.match(h.out.split('\n')[0], new RegExp(`^dy buyin ${NAME[kind]} — .* \\(WRITE: a preview unless --execute\\)$`));
        assert.match(h.out, /Platform function: 推广管理 › 已推广商品 › 查看 › 策略/);
        assert.match(h.out, /Not verified: the request itself, the strategy list \(no answer was ever seen/);
        assert.match(h.out, /--transport <t>/);
        assert.doesNotMatch(h.out, /STAGED|not registered/);
    });

    test(`${name}: DY_TRANSPORT never turns a write into an HTTP write; without a stand-in transport the real page transport is used and, with the debugging endpoint closed, the run fails loudly before anything is sent`, async () => {
        const p = platformFor(kind, 2);
        const r = await go(kind, [...argvFor(kind, 1), '--execute'], p, { env: { DY_TRANSPORT: 'http' }, noHook: true });
        assert.equal(r.code, 1, r.err);
        assert.match(r.err, /CDP_UNREACHABLE/);
        assert.deepEqual(p.log, []);
        assert.equal(p.writes.length, 0);
    });

    test(`${name}: a changed list at the read is SCHEMA_MISMATCH (a required part missing or retyped), nothing is written, the transport is closed`, async () => {
        const mutations = [
            (d) => { d.data = undefined; }, (d) => { d.data = {}; }, (d) => { d.data = null; }, (d) => { d.data = [null]; }, (d) => { d.data[0].strategy_id = undefined; },
            (d) => { d.data[0].strategy_id = 4000000000000000001; }, (d) => { d.data[0].status = '1'; }, (d) => { delete d.data[0].operations; }, (d) => { d.data[0].operations = 'close'; },
            (d) => { d.data[0].operations[0] = { is_grey: false }; }, (d) => { d.data[0].operations[0].is_grey = 'no'; }, (d) => { d.data[0].operations.push({ type: d.data[0].operations[0].type }); },
            (d) => { d.total = 'many'; }, (d) => { d.total = -1; },
        ];
        for (const [i, mutate] of mutations.entries()) {
            const p = platformFor(kind, 2, {
                override: (payload, st) => {
                    if (!payload.url.includes('getStrategyList')) return undefined;
                    const body = { st: 0, code: 0, msg: '', data: st.strategies.map((e) => structuredClone(e.row)), total: st.strategies.length, extra: {} };
                    mutate(body);
                    return rawAnswer(payload, body);
                },
            });
            const r = closed(await go(kind, [...argvFor(kind, 1), '--execute'], p));
            assert.equal(r.code, 1, `mutation ${i}: ${r.err}`);
            assert.match(r.err, /\[SCHEMA_MISMATCH\]/, `mutation ${i}`);
            assert.equal(p.writes.length, 0, `mutation ${i}`);
            assert.equal(r.out, '', `mutation ${i}: nothing is printed as a result`);
        }
        const empty = platformFor(kind, 2, { override: (payload) => (payload.url.includes('getStrategyList') ? rawAnswer(payload, null, { text: '' }) : undefined) });
        const e = closed(await go(kind, [...argvFor(kind, 1), '--execute'], empty));
        assert.match(e.err, /\[SCHEMA_MISMATCH\]/);
        assert.equal(empty.log.length, 1, 'one request, no retry');
        const err = platformFor(kind, 2, { override: (payload) => (payload.url.includes('getStrategyList') ? rawAnswer(payload, { st: 2001, code: 2001, msg: '系统繁忙', data: null }) : undefined) });
        const b = closed(await go(kind, [...argvFor(kind, 1), '--execute'], err));
        assert.equal(b.code, 1);
        assert.match(b.err, /code 2001/);
        assert.equal(err.writes.length, 0);
        const login = platformFor(kind, 2, { override: (payload) => (payload.url.includes('getStrategyList') ? rawAnswer(payload, { st: 10008, code: 10008, msg: '登录信息已失效，请重新登录', data: {} }) : undefined) });
        const l = closed(await go(kind, [...argvFor(kind, 1), '--execute'], login));
        assert.equal(l.code, 77);
        assert.equal(login.writes.length, 0);
    });
}

// ---------------------------------------------------------------------------------------------------------------------
// What is particular to each command

test('promotion-strategy-close: a strategy that offers 恢复推广 and no 关闭 is already closed — NO_CHANGE_NEEDED, no request; the read-back must show 关闭 gone AND 恢复推广 (an ended strategy is no proof)', async () => {
    const p = makePlatform({ rows: [], strategies: [
        { productId: pid(1), row: strategyRow(1, { operations: opsOf(OPS.closed) }) },
        { productId: pid(1), row: strategyRow(2, { operations: opsOf(OPS.effective) }) },
    ] });
    const r = closed(await go('close', ['--product', pid(1), '--id', sids(1), '--execute'], p));
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r, dstrat(1)).outcome, 'NO_CHANGE_NEEDED');
    assert.equal(r.json().overall, 'NO_CHANGE');
    assert.equal(r.json().request, undefined);
    assert.deepEqual(p.log, [LIST]);
    // a row that stops offering 关闭 but shows nothing else is NOT called closed
    const odd = makePlatform({ rows: [], strategies: strategies('close', 1), afterWrite: (st) => { st.strategies[0].row.operations = opsOf([4, 97]); } });
    const o = closed(await go('close', ['--product', pid(1), '--id', sids(1), '--execute'], odd));
    assert.equal(item(o, dstrat(1)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(o, dstrat(1)).detail, /a later read shows status=1 kind=3 offers=4,97 grey=none removal=false, which is neither the previous value/);
    // ...and a row that has ENDED (status 2) and no longer offers 关闭 is not either: it may simply have run out, whatever the platform did with the write
    const ended = makePlatform({ rows: [], strategies: strategies('close', 1), afterWrite: (st) => { st.strategies[0].row.operations = opsOf([4, 97]); st.strategies[0].row.status = 2; } });
    const e = closed(await go('close', ['--product', pid(1), '--id', sids(1), '--execute'], ended));
    assert.equal(item(e, dstrat(1)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(e, dstrat(1)).detail, /a later read shows status=2 kind=3 offers=4,97 grey=none removal=false, which is neither the previous value/);
    // a row that still offers 关闭 after the write (the close is not shown yet) is not a success
    const same = makePlatform({ rows: [], strategies: strategies('close', 1), write: 'ignored' });
    const s = closed(await go('close', ['--product', pid(1), '--id', sids(1), '--execute'], same));
    assert.equal(item(s, dstrat(1)).outcome, 'ACCEPTED_UNVERIFIED');
    // 恢复推广 offered next to a 关闭 that is STILL offered is not a closed strategy either
    const both = makePlatform({ rows: [], strategies: strategies('close', 1), afterWrite: (st) => { st.strategies[0].row.operations = opsOf([1, 2, 4, 97]); } });
    const b = closed(await go('close', ['--product', pid(1), '--id', sids(1), '--execute'], both));
    assert.equal(item(b, dstrat(1)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(b, dstrat(1)).detail, /a later read shows status=1 kind=3 offers=1,2,4,97 grey=none removal=false, which is neither the previous value/);
});

test('promotion-strategy-close: a row that offers 关闭 AND 恢复推广 is not "already closed" — the platform still offers the close, so it is sent; an answer that names a stranger cannot be attributed at all', async () => {
    const both = makePlatform({ rows: [], strategies: [{ productId: pid(1), row: strategyRow(4, { operations: opsOf([1, 2, 4, 97]) }) }] });
    const pv = closed(await go('close', ['--product', pid(1), '--id', sids(4)], both));
    assert.equal(item(pv, dstrat(4)).outcome, 'PREVIEW', 'not NO_CHANGE_NEEDED');
    assert.deepEqual(pv.json().request.body, { strategy_ids: sids(4) });
    // the answer names a strategy nobody asked about: nothing in it can be tied to a target
    const stranger = makePlatform({
        rows: [], strategies: strategies('close', 2),
        override: (payload) => (payload.method === 'POST' ? rawAnswer(payload, { st: 0, code: 0, msg: '', data: { error_infos: [{ strategy_id: dstrat(7), error_reason: '别的策略' }] }, extra: {} }) : undefined),
    });
    const r = closed(await go('close', ['--product', pid(1), '--id', sids(1, 2), '--execute'], stranger));
    assert.equal(r.code, 1);
    assert.deepEqual(r.json().items.map((it) => it.outcome), ['INDETERMINATE', 'INDETERMINATE'], 'no target reads as accepted');
    assert.match(r.json().anomalies.join(' | '), /errorDetails names strategy_id <digits>, which was not a target of this write/, 'a stranger\'s id is not printed');
    assert.equal(posts(stranger).length, 1);
});

test('promotion-strategy-close: the preview carries the page\'s own words about what a close does, by kind — the next-day note, the all-creator order rule, the seckill warning; nothing about creators is printed', async () => {
    const p = makePlatform({ rows: [], strategies: [
        { productId: pid(1), row: strategyRow(1) },
        { productId: pid(1), row: strategyRow(2, { valid_kol_range: 1 }) },
        { productId: pid(1), row: strategyRow(3, { source: 6 }) },
    ] });
    const r = closed(await go('close', ['--product', pid(1), '--id', sids(1, 2, 3)], p));
    assert.match(item(r, dstrat(1)).detail, /the page says a close takes effect at 00:00 the next day, that the creators covered by the strategy are notified then/);
    assert.doesNotMatch(item(r, dstrat(1)).detail, /all-creator strategy can be closed only after/);
    assert.match(item(r, dstrat(2)).detail, /kind 1 \(全部达人\).*the page says the all-creator strategy can be closed only after the product's condition-circle strategies are closed/);
    assert.match(item(r, dstrat(3)).detail, /source 6: created by a seckill activity/);
    assert.deepEqual(r.json().request.body, { strategy_ids: sids(1, 2, 3) });
    const help = closeCmd.help;
    assert.match(help, /关闭将于次日 0 点生效/);
    assert.match(help, /只有先关闭本商品下圈选人群的佣金策略后，才可关闭全部达人的佣金策略/);
    assert.match(help, /promotion-strategy-recover/);
    assert.doesNotMatch(help, /delete.*is the way back/i);
});

test('promotion-strategy-recover: an effective strategy (offers 关闭, not 恢复推广) needs no change; one that offers neither is blocked; the read-back is 恢复推广 gone', async () => {
    const p = makePlatform({ rows: [], strategies: strategies('close', 1) });
    const r = closed(await go('recover', ['--product', pid(1), '--id', dstrat(1), '--execute'], p));
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r, dstrat(1)).outcome, 'NO_CHANGE_NEEDED');
    assert.equal(r.json().request, undefined);
    assert.equal(p.writes.length, 0);
    const neither = makePlatform({ rows: [], strategies: strategies('close', 1, 1, 1, { operations: opsOf([4, 97]) }) });
    const b = closed(await go('recover', ['--product', pid(1), '--id', dstrat(1), '--execute'], neither));
    assert.equal(item(b, dstrat(1)).blocked, true);
    assert.equal(neither.writes.length, 0);
    // the request is ONE strategy_id text
    const c = platformFor('recover', 1);
    const w = closed(await go('recover', ['--product', pid(1), '--id', dstrat(1), '--execute'], c));
    assert.deepEqual(c.writes[0].body, { strategy_id: dstrat(1) });
    assert.equal(typeof c.writes[0].body.strategy_id, 'string');
    assert.match(w.json().restoreHint, /promotion-strategy-close/);
    // a row that still offers 恢复推广 after the write is not a success
    const stuck = platformFor('recover', 1, { write: 'ignored' });
    const s = closed(await go('recover', ['--product', pid(1), '--id', dstrat(1), '--execute'], stuck));
    assert.equal(item(s, dstrat(1)).outcome, 'ACCEPTED_UNVERIFIED');
    // the drawer has no batch form for it: one strategy per run
    usage(await go('recover', ['--product', pid(1), '--id', sids(1, 2)], platformFor('recover', 2)));
});

test('close and recover are verified only by the POSITIVE state — a strategy that ran out on its own while the platform ignored the write is never a success; the real states still are', async () => {
    const ended = (st) => { st.strategies[0].row.status = 2; st.strategies[0].row.operations = opsOf(OPS.ended); };
    // the platform ignores the write and the strategy ends on its own between the pre-send read and the read-back
    for (const kind of ['close', 'recover']) {
        const p = makePlatform({ rows: [], write: 'ignored', strategies: strategies(kind, 1), afterWrite: ended });
        const r = closed(await go(kind, [...argvFor(kind, 1), '--execute'], p));
        assert.equal(item(r, dstrat(1)).outcome, 'ACCEPTED_UNVERIFIED', `${kind}: an ended row is not the requested state`);
        assert.match(item(r, dstrat(1)).detail, /a later read shows status=2 kind=3 offers=4,5,97 grey=none removal=false, which is neither the previous value/, kind);
        assert.equal(r.code, 1, kind);
        assert.notEqual(r.json().overall, 'VERIFIED', kind);
        assert.equal(item(r, dstrat(1)).observedValue, 'status=2 kind=3 offers=4,5,97 grey=none removal=false', `${kind}: the row is reported as it reads`);
    }
    // recover: a strategy in effect again (status 1) or waiting to start (status 4) is recovered even when its 关闭 is greyed out or not offered; an invalid one (status 3) is not
    for (const [label, apply, outcome] of [
        ['status 1, 关闭 offered', (st) => { st.strategies[0].row.operations = opsOf([1, 3, 4, 97]); }, 'VERIFIED_SUCCESS'],
        ['status 1, 关闭 greyed out', (st) => { st.strategies[0].row.operations = opsOf([1, 3, 4, 97], [1]); }, 'VERIFIED_SUCCESS'],
        ['status 4 (待生效), no 关闭', (st) => { st.strategies[0].row.status = 4; st.strategies[0].row.operations = opsOf([3, 4, 97]); }, 'VERIFIED_SUCCESS'],
        ['关闭 offered, a status code the page has no word for', (st) => { st.strategies[0].row.status = 7; st.strategies[0].row.operations = opsOf([1, 4, 97]); }, 'VERIFIED_SUCCESS'],
        ['status 3 (已失效)', (st) => { st.strategies[0].row.status = 3; st.strategies[0].row.operations = opsOf([5, 4, 97]); }, 'ACCEPTED_UNVERIFIED'],
        ['status 2 still offering 恢复推广', (st) => { st.strategies[0].row.status = 2; }, 'ACCEPTED_UNVERIFIED'],
    ]) {
        const p = makePlatform({ rows: [], write: 'ignored', strategies: strategies('recover', 1), afterWrite: apply });
        const r = closed(await go('recover', [...argvFor('recover', 1), '--execute'], p));
        assert.equal(item(r, dstrat(1)).outcome, outcome, `${label}: ${item(r, dstrat(1)).detail}`);
    }
    // close: 关闭 gone and 恢复推广 offered is the state, whatever the status the row keeps (a pending close is still status 1)
    for (const [label, apply, outcome] of [
        ['恢复推广 offered', (st) => { st.strategies[0].row.operations = opsOf([2, 3, 4, 97]); }, 'VERIFIED_SUCCESS'],
        ['status 2, 恢复推广 offered', (st) => { st.strategies[0].row.status = 2; st.strategies[0].row.operations = opsOf([2, 4, 97]); }, 'VERIFIED_SUCCESS'],
        ['status 3, nothing but 删除', (st) => { st.strategies[0].row.status = 3; st.strategies[0].row.operations = opsOf([5, 4, 97]); }, 'ACCEPTED_UNVERIFIED'],
        ['status 2, no 关闭, no 恢复推广', ended, 'ACCEPTED_UNVERIFIED'],
    ]) {
        const p = makePlatform({ rows: [], write: 'ignored', strategies: strategies('close', 1), afterWrite: apply });
        const r = closed(await go('close', [...argvFor('close', 1), '--execute'], p));
        assert.equal(item(r, dstrat(1)).outcome, outcome, `${label}: ${item(r, dstrat(1)).detail}`);
    }
    // the wording says it: the requested state names the positive state, the help says what is not proof
    for (const kind of ['close', 'recover']) {
        const help = CMD[kind].help.replace(/\s+/g, ' ');
        assert.match(help, kind === 'close' ? /an ended strategy is not proof \(it may simply have run out\)/ : /the strategy is in effect again \(status 1 or 4, or 关闭 offered\): an ended strategy offers no 恢复推广 either and is not proof/, kind);
    }
});

test('promotion-strategy-delete: IT CANNOT BE UNDONE and says so — irreversible, restorable false, no restore list; a strategy that is effective is blocked; the read-back is an ABSENCE proven only by a complete list', async () => {
    const p = platformFor('delete', 2);
    const r = closed(await go('delete', ['--product', pid(1), '--id', sids(1, 2), '--execute', '--expect-shop-id', SHOP], p));
    assert.equal(r.code, 0, r.err);
    assert.equal(r.json().irreversible, true);
    assert.match(r.json().restoreHint, /nothing restores a deleted strategy/);
    assert.deepEqual(r.json().restore, []);
    assert.deepEqual(r.json().items.map((it) => it.observedValue), [null, null], 'the read-back is absence');
    assert.match((r.json().notes ?? []).join(' '), /restore is empty on purpose \(restorable: false\)/);
    assert.equal(p.strategies.length, 0);
    // an effective strategy does not offer 删除: blocked, nothing sent
    const eff = makePlatform({ rows: [], strategies: strategies('close', 1) });
    const b = closed(await go('delete', ['--product', pid(1), '--id', sids(1), '--execute'], eff));
    assert.equal(item(b, dstrat(1)).blocked, true);
    assert.match(item(b, dstrat(1)).detail, /the row does not offer 删除 \(it offers 关闭 \(1\), 编辑 \(3\), 复制 \(4\)/);
    assert.equal(eff.writes.length, 0);
    // absence is proven only by a COMPLETE list: a read-back that answers fewer rows than its own total proves nothing
    let n = 0;
    const partial = platformFor('delete', 2, {
        override: (payload, st) => {
            if (!payload.url.includes('getStrategyList')) return undefined;
            n += 1;
            if (n < 3) return undefined;
            // the third read is the read-back: the strategy asked about is really gone, but the answer holds ONE row of a total of 5 (page 1) and nothing on page 2
            const page = Number(new URL(payload.url).searchParams.get('page'));
            return rawAnswer(payload, { st: 0, code: 0, msg: '', data: page === 1 ? st.strategies.slice(0, 1).map((e) => e.row) : [], total: 5, extra: {} });
        },
    });
    const q = closed(await go('delete', ['--product', pid(1), '--id', sids(1), '--execute'], partial));
    assert.notEqual(item(q, dstrat(1)).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(q, dstrat(1)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(q, dstrat(1)).detail, /re-read did not return this target/);
    // a row that is still there is reported with its state, with or without the page's removal tag, and is never called deleted
    const stays = platformFor('delete', 1, { write: 'ignored' });
    const s = closed(await go('delete', ['--product', pid(1), '--id', sids(1), '--execute'], stays));
    assert.equal(item(s, dstrat(1)).outcome, 'ACCEPTED_UNVERIFIED');
    const scheduled = makePlatform({ rows: [], strategies: strategies('delete', 1), afterWrite: (st) => { st.strategies = [{ productId: pid(1), row: strategyRow(1, { operations: opsOf(OPS.ended), is_del_next_day: true }) }]; } });
    const t = closed(await go('delete', ['--product', pid(1), '--id', sids(1), '--execute'], scheduled));
    assert.equal(item(t, dstrat(1)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(t, dstrat(1)).detail, /a later read shows status=1 kind=3 offers=4,5,97 grey=none removal=true, which is neither the previous value \(.*removal=false\) nor the requested deleted/);
    // the help is honest about it
    assert.match(deleteCmd.help, /IT CANNOT BE UNDONE/);
    assert.match(deleteCmd.help, /the page has a tag 次日0点移除/);
    assert.match(deleteCmd.help.split('\n')[0], /DELETE commission strategies .*; it cannot be undone \(WRITE: a preview unless --execute\)/);
    assert.match(deleteCmd.help, /"buyin promotion-strategy-close"\s+is the reversible way to stop a strategy/);
});

test('delete waits for a lagging drawer (the first real delete of a designated strategy, 2026-10-22: still listed right after the write, gone fifteen seconds later) — it reads the drawer again after a pause and verifies once the strategy is gone; one that stays listed is ACCEPTED_UNVERIFIED after the four pauses; the write is sent once', async () => {
    const lagging = (goneOnRead) => {
        const list = strategies('delete', 1);
        const original = structuredClone(list[0]);
        let after = 0;
        return makePlatform({
            rows: [], strategies: list,
            override: (payload, st) => {
                if (st.writes.length > 0 && payload.url.includes('getStrategyList')) {
                    after += 1;
                    const at = st.strategies.findIndex((x) => x.row.strategy_id === original.row.strategy_id);
                    if (after < goneOnRead && at < 0) st.strategies.push(structuredClone(original));
                    if (after >= goneOnRead && at >= 0) st.strategies.splice(at, 1);
                }
                return undefined;
            },
        });
    };
    const late = lagging(3);
    const r = closed(await go('delete', [...argvFor('delete', 1), '--execute'], late));
    assert.equal(item(r, dstrat(1)).outcome, 'VERIFIED_SUCCESS', item(r, dstrat(1)).detail);
    assert.deepEqual(late.sleeps, [3000, 6000]);
    assert.equal(late.writes.length, 1);
    const never = lagging(99);
    const n = closed(await go('delete', [...argvFor('delete', 1), '--execute'], never));
    assert.equal(item(n, dstrat(1)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(never.sleeps, [3000, 6000, 10000, 15000]);
    assert.equal(never.writes.length, 1, 'the write is sent once, whatever the read-back waits');
    // a strategy that is gone at once is verified without a pause
    const quick = makePlatform({ rows: [], strategies: strategies('delete', 1) });
    closed(await go('delete', [...argvFor('delete', 1), '--execute'], quick));
    assert.deepEqual(quick.sleeps, []);
});

test('--designated (the user\'s decision of 2026-10-20): close, recover and delete act on a designated-creator strategy exactly where its row offers the action, the preview says what the page says it does to the creators it names, and the commission command still refuses it', async () => {
    const EFFECT = { close: /the page says a close takes effect at 00:00 the next day and that the creators it names are notified then/, recover: /recovering it puts its commission back for the creators it names/, delete: /after a delete the cooperating creators' information under that commission can no longer be viewed/ };
    for (const kind of KINDS) {
        const pre = makePlatform({ rows: [], strategies: strategies(kind, 1, 1, 1, { valid_kol_range: 2 }) });
        const preview = closed(await go(kind, [...argvFor(kind, 1), '--designated'], pre));
        assert.equal(item(preview, dstrat(1)).blocked, false, kind);
        assert.match(item(preview, dstrat(1)).detail, EFFECT[kind], kind);
        assert.equal(pre.writes.length, 0, `${kind}: a preview sends nothing`);
        const p = makePlatform({ rows: [], strategies: strategies(kind, 1, 1, 1, { valid_kol_range: 2 }) });
        const r = closed(await go(kind, [...argvFor(kind, 1), '--designated', '--execute'], p));
        assert.equal(p.writes.length, 1, kind);
        assert.equal(item(r, dstrat(1)).outcome, 'VERIFIED_SUCCESS', `${kind}: ${item(r, dstrat(1)).detail}`);
        assert.equal(applied(kind, p, 1), true, kind);
        assert.match(CMD[kind].help, /--designated\s+act on a designated-creator strategy \(kind 2, 指定达人\) too/, kind);
    }
    // the row's own operations still decide: a designated strategy whose row does not offer 关闭 is blocked with --designated too
    const grey = makePlatform({ rows: [], strategies: strategies('close', 1, 1, 1, { valid_kol_range: 2, operations: [{ type: 3 }, { type: 1, is_grey: true }] }) });
    const g = closed(await go('close', [...argvFor('close', 1), '--designated', '--execute'], grey));
    assert.equal(grey.writes.length, 0);
    assert.match(item(g, dstrat(1)).detail, /the row shows 关闭 greyed out/);
    // the flag does not exist on the commission command: it is an unknown option there
    const cos = await import('../src/commands/buyin/promotion-strategy-cos-ratio.mjs');
    assert.equal(Object.hasOwn(cos.options, 'designated'), false);
});

test('close, recover and delete REFUSE a designated-creator strategy (valid_kol_range 2) — it names its creators, so the action reaches them; nothing is sent for it (preview and run), the other kinds are acted on, and the help says which instead of "never touched"', async () => {
    const ACTION = { close: 'close it', recover: 'recover it', delete: 'delete it' };
    for (const kind of KINDS) {
        const reason = new RegExp(`kind 2 \\(指定达人\\): a designated-creator strategy names its creators, so to ${ACTION[kind]} reaches them — outside this loop, which does not model the page's own rules for that kind \\(use the page's strategy drawer, or pass --designated to ${ACTION[kind]} with this command — the platform's own offer on the row still decides\\)`);
        for (const execute of [false, true]) {
            const p = makePlatform({ rows: [], strategies: strategies(kind, 1, 1, 1, { valid_kol_range: 2 }) });
            const r = closed(await go(kind, [...argvFor(kind, 1), ...(execute ? ['--execute'] : [])], p));
            assert.equal(item(r, dstrat(1)).blocked, true, `${kind}, ${execute ? 'run' : 'preview'}`);
            assert.match(item(r, dstrat(1)).detail, reason, kind);
            assert.equal(p.writes.length, 0, kind);
            assert.equal(r.json().request, undefined, `${kind}: nothing would be sent`);
            if (execute) { assert.equal(item(r, dstrat(1)).outcome, 'FAILED', kind); assert.equal(item(r, dstrat(1)).notSent, true, kind); assert.equal(r.json().platformWrites, 0, kind); assert.equal(r.code, 1, kind); }
            assert.equal(applied(kind, p, 1), false, `${kind}: the designated strategy is untouched`);
        }
        // the other kinds — all-creator, condition-circle, and a row that does not say its kind — are acted on
        for (const k of [1, 3, undefined]) {
            const p = makePlatform({ rows: [], strategies: strategies(kind, 1, 1, 1, { valid_kol_range: k }) });
            const r = closed(await go(kind, [...argvFor(kind, 1), '--execute'], p));
            assert.equal(p.writes.length, 1, `${kind}, kind ${k}`);
            assert.equal(item(r, dstrat(1)).outcome, 'VERIFIED_SUCCESS', `${kind}, kind ${k}: ${item(r, dstrat(1)).detail}`);
        }
        // a batch (close, delete): the designated strategy stays out of the request
        if (kind !== 'recover') {
            const p = makePlatform({ rows: [], strategies: [...strategies(kind, 1, 1, 1, { valid_kol_range: 2 }), ...strategies(kind, 2, 2)] });
            const r = closed(await go(kind, ['--product', pid(1), '--id', sids(1, 2, 3), '--execute'], p));
            assert.deepEqual(p.writes[0].body, BODY[kind](2, 3), `${kind}: the designated strategy is not in the request`);
            assert.equal(item(r, dstrat(1)).outcome, 'FAILED', kind);
            assert.deepEqual([2, 3].map((n) => item(r, dstrat(n)).outcome), ['VERIFIED_SUCCESS', 'VERIFIED_SUCCESS'], kind);
            assert.equal(r.json().overall, 'PARTIAL', kind);
        }
        // a strategy that turned designated between the first read and the send is caught by the read just before it
        let reads = 0;
        const turns = makePlatform({ rows: [], strategies: strategies(kind, 1), override: (payload, st) => { if (payload.url.includes('getStrategyList')) { reads += 1; if (reads === 2) st.strategies[0].row.valid_kol_range = 2; } return undefined; } });
        const t = closed(await go(kind, [...argvFor(kind, 1), '--execute'], turns));
        assert.equal(turns.writes.length, 0, kind);
        assert.equal(item(t, dstrat(1)).outcome, 'STATE_CONFLICT', kind);
        assert.match(item(t, dstrat(1)).detail, /no longer offered this action: kind 2 \(指定达人\)/, kind);
        // the help: the false promise is gone, the refusal and the kinds that are acted on are said, in one wording
        const help = CMD[kind].help.replace(/\s+/g, ' ');
        assert.doesNotMatch(help, /Named creators are never touched/, kind);
        assert.match(help, /A designated-creator strategy \(valid_kol_range 2, the low-commission drawer's kol_type 2\) names its creators and an action on it reaches them .*: it is REFUSED, nothing is sent for it — use the page's strategy drawer\. The all-creator strategy and the condition-circle strategies \(the creators their conditions select\) are acted on as the page's own switches allow/, kind);
        assert.match(help, /Nothing here adds, removes or messages a creator/, kind);
    }
    // a designated strategy already in the state the action asks for needs no change (nothing is sent either way)
    const closedOne = makePlatform({ rows: [], strategies: strategies('recover', 1, 1, 1, { valid_kol_range: 2 }) });
    const c = closed(await go('close', [...argvFor('close', 1), '--execute'], closedOne));
    assert.equal(item(c, dstrat(1)).outcome, 'NO_CHANGE_NEEDED');
    assert.equal(closedOne.writes.length, 0);
    // the read lists a designated-creator strategy and says the writes refuse it
    assert.match(stateCmd.help.replace(/\s+/g, ' '), /A designated-creator strategy \(kind 2\) is listed here so that its state can be read; the strategy write commands \(commission, close, recover, delete\) refuse it/);
    // the delete help also says what the drawer's 移除 / 取消移除 is: another function, named creators, no command here
    assert.match(deleteCmd.help.replace(/\s+/g, ' '), /another delete-like function that this command is NOT: 移除 \/ 取消移除 of one cooperating creator inside a designated-creator strategy \(the page's StrategyEdit with del_users, after "确认移除合作达人？"\)\. It names creators, belongs to no command of this loop, and is handled in the page/);
});

test('batch answers: a strategy named in error_infos is FAILED with the platform\'s words; entries without ids leave several targets unknown (the read-back decides); one target and one entry is about it', async () => {
    const named = platformFor('close', 2, { write: 'partial' });
    const a = closed(await go('close', ['--product', pid(1), '--id', sids(1, 2), '--execute'], named));
    assert.equal(item(a, dstrat(1)).outcome, 'FAILED');
    assert.match(item(a, dstrat(1)).detail, /^该策略不支持关闭/);
    assert.equal(item(a, dstrat(2)).outcome, 'VERIFIED_SUCCESS');
    assert.equal(a.json().overall, 'PARTIAL');
    assert.equal(posts(named).length, 1);
    const anon = platformFor('close', 2, { write: 'partial-anon' });
    const b = closed(await go('close', ['--product', pid(1), '--id', sids(1, 2), '--execute'], anon));
    assert.deepEqual(b.json().items.map((it) => it.outcome), ['INDETERMINATE', 'OBSERVED_DESIRED_STATE'], 'an error nobody is named for: no target reads as accepted — the read-back only observes what it shows now');
    assert.match(b.err, /the platform reported 1 error\(s\) it did not tie to any target/);
    assert.match(item(b, dstrat(2)).detail, /this target cannot be reported as accepted|did not attribute/);
    const sole = platformFor('delete', 1, { write: 'partial-anon' });
    const c = closed(await go('delete', ['--product', pid(1), '--id', sids(1), '--execute'], sole));
    assert.equal(item(c, dstrat(1)).outcome, 'FAILED', 'one asked, one anonymous entry: it is about that one');
    assert.match(item(c, dstrat(1)).detail, /该策略不支持删除/);
    assert.equal(sole.strategies.length, 1, 'and the strategy is still there');
});

test('several pages: a target on the second page is found in every read, and the list is complete when its last page is short', async () => {
    const p = makePlatform({ rows: [], strategies: strategies('close', 60) });
    const r = closed(await go('close', ['--product', pid(1), '--id', sids(55), '--execute'], p));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(p.strategyReads.map((q) => q.page), ['1', '2', '1', '2', '1', '2'], 'first read, pre-send read and read-back each take both pages');
    assert.ok(p.strategyReads.every((q) => q.pageSize === '50' && q.status === '0' && q.product_id === pid(1)));
    assert.equal(r.json().lookup.rowsAnswered, 60);
    assert.equal(r.json().lookup.complete, true);
    assert.equal(item(r, dstrat(55)).outcome, 'VERIFIED_SUCCESS');
});

// ---------------------------------------------------------------------------------------------------------------------
// The read

test('promotion-strategy-state: the drawer\'s request, a projection of the fields the page reads (the platform\'s codes, the page\'s words), nothing about creators; the state line is the one the writes judge by', async () => {
    const rows = [
        { productId: pid(1), row: strategyRow(1, { kol_infos: [{ uid: '7700000000000001', u_name: '测试达人甲' }], kol_info: { u_name: '测试达人乙' } }) },
        { productId: pid(1), row: strategyRow(2, { valid_kol_range: 1, status: 4, source: 6, operations: opsOf([1, 5, 2], [5]), is_del_next_day: true, end_time: '3000-01-01 00:00:00' }) },
        { productId: pid(1), row: strategyRow(3, { valid_kol_range: 9, status: 7, operations: opsOf([1234, 97]), cos_ratio: { cos_ratio_type: 3, cos_ratio: 30, ladder_cos_ratio: 40 } }) },
        { productId: pid(2), row: strategyRow(9) },
    ];
    const p = makePlatform({ rows: [], strategies: rows });
    const r = closed(await goState(['--product', pid(1)], p));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(p.log, [LIST]);
    assert.deepEqual(p.strategyReads, [{ page: '1', status: '0', product_id: pid(1), pageSize: '50' }]);
    const res = r.json();
    assert.deepEqual([res.site, res.command, res.productId, res.total, res.returned, res.complete, res.pages], ['buyin', 'promotion-strategy-state', pid(1), 3, 3, true, 1]);
    assert.deepEqual(res.filters, { status: '0' });
    const [a, b, c] = res.rows;
    assert.deepEqual(a, {
        strategyId: dstrat(1), status: 1, statusName: '生效中', validKolRange: 3, kindName: '条件圈选达人', source: 5, commission: { type: 2, ratio: 18, ladderRatio: 0 },
        startTime: '2026-01-01 00:00:00', endTime: '2026-12-31 23:59:59', removalNextDay: false,
        offers: [{ type: 1, name: 'CLOSE', text: '关闭' }, { type: 3, name: 'EDIT_STRATEGY', text: '编辑' }, { type: 4, name: 'COPY', text: '复制' }, { type: 97, name: 'DETAIL', text: null }, { type: 98, name: 'EDIT_RATIO', text: null }],
        greyedOut: [], state: 'status=1 kind=3 offers=1,3,4,97,98 grey=none removal=false',
    });
    assert.deepEqual([b.statusName, b.kindName, b.removalNextDay, b.greyedOut, b.offers.map((o) => o.type), b.state], ['待生效', '全部达人', true, [{ type: 5, name: 'DELETE', text: '删除' }], [1, 2], 'status=4 kind=1 offers=1,2 grey=5 removal=true']);
    assert.deepEqual([c.statusName, c.kindName, c.commission, c.offers], [null, null, { type: 3, ratio: 30, ladderRatio: 40 }, [{ type: 97, name: 'DETAIL', text: null }, { type: 1234, name: null, text: null }]], 'a code the page has no word for is passed on with a null name');
    assert.doesNotMatch(r.out, /测试达人|7700000000000001|kol_info/, 'nothing about the creators of a strategy is printed');
    assert.doesNotMatch(r.out, new RegExp(dstrat(9)), 'another product\'s strategy is not listed');
    // the state line of a row is what a write's preview prints for it
    const w = closed(await go('close', ['--product', pid(1), '--id', sids(1)], p));
    assert.equal(item(w, dstrat(1)).currentValue, a.state);
});

test('promotion-strategy-state: an empty answer is an empty, complete list; several pages are read; a repeated first row, a repeated id or a contradicting total makes it incomplete or SCHEMA_MISMATCH — never silently short', async () => {
    const empty = closed(await goState(['--product', pid(1)], makePlatform({ rows: [], strategies: [] })));
    assert.deepEqual([empty.json().total, empty.json().returned, empty.json().complete, empty.json().rows], [0, 0, true, []]);
    const many = makePlatform({ rows: [], strategies: strategies('close', 120) });
    const r = closed(await goState(['--product', pid(1)], many));
    assert.deepEqual([r.json().total, r.json().returned, r.json().complete, r.json().pages], [120, 120, true, 3]);
    assert.deepEqual(many.strategyReads.map((q) => q.page), ['1', '2', '3']);
    // the platform ignores the page number: the same first row again
    const stuck = makePlatform({ rows: [], strategies: strategies('close', 60), override: (payload, st) => {
        if (payload.url.includes('getStrategyList')) return rawAnswer(payload, { st: 0, code: 0, msg: '', data: st.strategies.slice(0, 50).map((e) => e.row), total: 60, extra: {} });
        return undefined;
    } });
    const s = closed(await goState(['--product', pid(1)], stuck));
    assert.equal(s.code, 1);
    assert.match(s.err, /\[SCHEMA_MISMATCH\].*opens with the same first row as page 1/);
    // a total below the rows read: reported, not complete
    const low = makePlatform({ rows: [], strategies: strategies('close', 3), override: (payload, st) => (payload.url.includes('getStrategyList')
        ? rawAnswer(payload, { st: 0, code: 0, msg: '', data: st.strategies.map((e) => e.row), total: 1, extra: {} }) : undefined) });
    const l = closed(await goState(['--product', pid(1)], low));
    assert.equal(l.json().complete, false);
    // the total is optional (the page destructures data and total with a default), but a malformed one is refused
    const noTotal = makePlatform({ rows: [], strategies: strategies('close', 2), override: (payload, st) => (payload.url.includes('getStrategyList')
        ? rawAnswer(payload, { st: 0, code: 0, msg: '', data: st.strategies.map((e) => e.row), extra: {} }) : undefined) });
    const nt = closed(await goState(['--product', pid(1)], noTotal));
    assert.deepEqual([nt.json().total, nt.json().returned, nt.json().complete], [null, 2, true]);
    // a repeated strategy id inside one list: reported
    const dup = makePlatform({ rows: [], strategies: [...strategies('close', 1), ...strategies('close', 1)] });
    const d = closed(await goState(['--product', pid(1)], dup));
    assert.deepEqual(d.json().duplicateIds, [dstrat(1)]);
    assert.equal(d.json().complete, false);
});

test('promotion-strategy-state: usage errors come before any transport is made or any request is sent; a changed answer is SCHEMA_MISMATCH; the help says what was not verified', async () => {
    for (const [argv, re] of [[[], /--product .* is required/], [['--product', 'abc'], /is not an id/], [['--product', `${pid(1)},${pid(2)}`], /at most 1|names 2 ids/], [['--product', pid(1), '--bogus'], /unknown|unexpected|--bogus/i],
        [['--product', pid(1), '--id', dstrat(1)], /unknown|unexpected|--id/i], [['--product', pid(1), '--transport', 'ftp'], /transport/i]]) {
        const r = usage(await goState(argv, makePlatform({ rows: [], strategies: [] })));
        if (re) assert.match(r.err, re, argv.join(' '));
    }
    const bad = makePlatform({ rows: [], strategies: strategies('close', 1), override: (payload) => (payload.url.includes('getStrategyList') ? rawAnswer(payload, { st: 0, code: 0, msg: '', data: [{ strategy_id: dstrat(1), status: 1 }], total: 1, extra: {} }) : undefined) });
    const r = closed(await goState(['--product', pid(1)], bad));
    assert.equal(r.code, 1);
    assert.match(r.err, /\[SCHEMA_MISMATCH\].*"operations" as missing, not a list/);
    const h = closed(await goState(['--help'], makePlatform()), 0);
    assert.match(h.out.split('\n')[0], /^dy buyin promotion-strategy-state — .* \(read only\)$/);
    assert.match(h.out, /no answer of it has ever been seen/);
    assert.match(h.out, /Not verified: the whole answer/);
    assert.match(h.out, /--transport <t>/);
});

test('promotion-strategy-state over HTTP: the same request through fetch, and a 200 with an empty body is SCHEMA_MISMATCH with exactly one request (never "no data")', async () => {
    const file = sessionAt(['buyin']);
    const ok = fakeFetch(() => ({ st: 0, code: 0, msg: '', data: [strategyRow(1)], total: 1, extra: {} }));
    const r = await runHttp(['buyin', 'promotion-strategy-state', '--product', pid(1), '--transport', 'http', '--session-file', file], { fetch: ok, extra: { commands: { buyin: { 'promotion-strategy-state': stateCmd } } } });
    assert.equal(r.code, 0, r.err);
    assert.equal(ok.calls.length, 1);
    const call = ok.calls[0];
    const url = new URL(call.url);
    assert.equal(call.method, 'GET');
    assert.equal(call.body, undefined);
    assert.equal(url.pathname, '/pc/api/strategy/getStrategyList');
    assert.deepEqual([...url.searchParams.entries()], [['page', '1'], ['status', '0'], ['product_id', pid(1)], ['pageSize', '50']]);
    assert.match(call.headers.cookie, /sessionid=FAKE-SESSION-VALUE/);
    assert.equal(r.json().transport.kind, 'http');
    assert.equal(r.json().rows[0].strategyId, dstrat(1));
    assert.doesNotMatch(r.out + r.err, /FAKE-SESSION-VALUE/);
    const empty = fakeFetch(() => new Response('', { status: 200 }));
    const e = await runHttp(['buyin', 'promotion-strategy-state', '--product', pid(1), '--transport', 'http', '--session-file', file], { fetch: empty, extra: { commands: { buyin: { 'promotion-strategy-state': stateCmd } } } });
    assert.equal(e.code, 1);
    assert.match(e.err, /\[SCHEMA_MISMATCH\].*not JSON \(HTTP 200, 0 bytes\)/);
    assert.match(e.err, /empty 200 is how 百应 answers a request without the page signature/);
    assert.equal(e.out, '', 'nothing is printed as a result');
    assert.equal(empty.calls.length, 1, 'no retry, no second page, no fallback');
});

test('the operations constants: the ones the commands judge by are the page\'s own (1 关闭, 2 恢复推广, 5 删除)', () => {
    assert.deepEqual([OP.CLOSE, OP.RECOVER, OP.DELETE], [1, 2, 5]);
    assert.equal(OPERATIONS[OP.CLOSE].text, '关闭');
    assert.equal(OPERATIONS[OP.RECOVER].text, '恢复推广');
    assert.equal(OPERATIONS[OP.DELETE].text, '删除');
});
