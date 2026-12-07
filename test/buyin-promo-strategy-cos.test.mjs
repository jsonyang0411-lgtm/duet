import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as cmd from '../src/commands/buyin/promotion-strategy-cos-ratio.mjs';
import * as cosRatioCmd from '../src/commands/buyin/promotion-cos-ratio.mjs';
import * as stateCmd from '../src/commands/buyin/promotion-strategy-state.mjs';
import { COMMISSION_BASIS, pendingMarker, editAllRequest, strategyEditRequest, parseAnswer, parseCommissionValue, approvedCommission, commissionValueText, oneCommissionValue } from '../src/commands/buyin/promotion-write-common.mjs';
import { strategyOf, strategyStateText } from '../src/commands/buyin/promotion-strategy-common.mjs';
import { SITES } from '../src/sites.mjs';
import { SHOP, OPS, dstrat, item, makePlatform, opsOf, pid, rawAnswer, row, run, strategyRow } from './buyin-write-harness.mjs';

// `buyin promotion-strategy-cos-ratio`: the strategy drawer's "修改佣金率" (one strategy, POST /pc/api/strategy/edit) and "批量设置佣金率" (several, POST /pc/api/strategy/edit_all), driven
// through the real dispatch (main) and the REAL page transport over a fake debugging connection (test/buyin-write-harness.mjs). Nothing here reaches a network or a browser. The requests
// are what the drawer's own front-end code builds (evidence grade B); NO ANSWER of the drawer's list was ever seen, so the fake platform answers the CODE'S contract with made-up values.
// Every run asserts that the transports it made were all closed, and a usage error asserts that none was made.

const NAME = 'promotion-strategy-cos-ratio';
const LIST = 'GET /pc/api/strategy/getStrategyList';
const EDIT = 'POST /pc/api/strategy/edit';
const EDIT_ALL = 'POST /pc/api/strategy/edit_all';
const go = (argv, platform, opts) => run(NAME, cmd, argv, platform, opts);
const closed = (r, made = 1) => { assert.equal(r.made, made, 'transports made'); assert.equal(r.closed, made, 'transports closed'); return r; };
const usage = (r) => { assert.equal(r.code, 2, r.err); assert.equal(r.made, 0, 'a usage error makes no transport'); assert.deepEqual(r.platform.log, [], 'and sends nothing'); return r; };
const tmpFile = (obj, name = 'agreement.json') => { const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dy-by-strategy-cos-')), name); fs.writeFileSync(f, typeof obj === 'string' ? obj : JSON.stringify(obj)); return f; };
const sids = (...ns) => ns.map(dstrat).join(',');
const posts = (platform) => platform.log.filter((l) => l.startsWith('POST'));

/** A fixed-commission strategy of the all-creator kind in effect: commission 20+n (every strategy its own value). */
const fixedRow = (n, over = {}) => strategyRow(n, { valid_kol_range: 1, cos_ratio: { cos_ratio_type: 1, cos_ratio: 20 + n, ladder_cos_ratio: 0 }, operations: opsOf(OPS.effective), ...over });
/** A double-commission strategy (日常 23+n, 投放期 37+n) of the designated-creator kind: every number of the row is different. */
const dualRow = (n, over = {}) => strategyRow(n, { valid_kol_range: 2, source: 5, cos_ratio: { cos_ratio_type: 3, cos_ratio: 23 + n, ladder_cos_ratio: 37 + n }, operations: opsOf(OPS.effective), ...over });
/** The same double commission on the ALL-creator strategy (kind 1): what the commands act on — a designated-creator strategy (kind 2, `dualRow`) is refused. */
const dualAllRow = (n, over = {}) => dualRow(n, { valid_kol_range: 1, ...over });
const entries = (rowsOf, productNo = 1) => rowsOf.map((r) => ({ productId: pid(productNo), row: r }));
const platformOf = (rowsOf, opts = {}) => makePlatform({ rows: [], strategies: entries(rowsOf), ...opts });
const heldRow = (platform, n) => platform.strategies.find((e) => e.row.strategy_id === dstrat(n))?.row;

// ---------------------------------------------------------------------------------------------------------------------
// The fixture tells its fields apart

test('fixture: the double-commission row has a different value in every numeric field (a reader that swaps two fields is caught); the fixed row differs from it', () => {
    const r = dualRow(1);
    const numbers = [r.status, r.valid_kol_range, r.source, r.cos_ratio.cos_ratio_type, r.cos_ratio.cos_ratio, r.cos_ratio.ladder_cos_ratio];
    assert.equal(new Set(numbers).size, numbers.length, numbers.join(','));
    assert.equal(new Set(r.operations.map((o) => o.type)).size, r.operations.length);
    assert.notEqual(dualRow(1).cos_ratio.cos_ratio, dualRow(2).cos_ratio.cos_ratio);
    assert.notEqual(fixedRow(1).cos_ratio.cos_ratio, dualRow(1).cos_ratio.cos_ratio);
    assert.notEqual(dualRow(1).cos_ratio.ladder_cos_ratio, dualRow(1).cos_ratio.cos_ratio);
});

// ---------------------------------------------------------------------------------------------------------------------
// The requests, built from the page's own code (fidelity)

test('requests: the row edit is what the drawer\'s modal builds — POST, application/json exactly, these keys in this order, numbers as numbers; the batch is the main table\'s BatchEditAllCos with strategy ids', () => {
    const one = strategyEditRequest(dstrat(1), 30);
    assert.equal(one.method, 'POST');
    assert.equal(one.url, `${SITES.buyin.origin}/pc/api/strategy/edit`);
    assert.deepEqual(one.headers, [['Content-Type', 'application/json']], 'no charset: the page sends application/json');
    assert.equal(one.body, '{"strategy_id":"4000000000000000001","is_check_swap":true,"cos_ratio":30,"cos_ratio_info":{"cos_ratio":30,"ladder_cos_ratio":0,"cos_ratio_type":1}}');
    assert.equal(one.bodyType, 'json');
    assert.equal(new URL(one.url).search, '', 'no query: what the page SDK adds (a_bogus, verifyFp, fp) is not ours');
    const dual = strategyEditRequest(dstrat(2), 31, 44);
    assert.equal(dual.body, '{"strategy_id":"4000000000000000002","is_check_swap":true,"cos_ratio":31,"cos_ratio_info":{"cos_ratio":31,"ladder_cos_ratio":44,"cos_ratio_type":3}}');
    const parsed = JSON.parse(dual.body);
    assert.deepEqual([typeof parsed.strategy_id, typeof parsed.cos_ratio, typeof parsed.cos_ratio_info.ladder_cos_ratio, typeof parsed.cos_ratio_info.cos_ratio_type], ['string', 'number', 'number', 'number']);
    const batch = editAllRequest([dstrat(1), dstrat(2)], 30);
    assert.equal(batch.url, `${SITES.buyin.origin}/pc/api/strategy/edit_all`);
    assert.equal(batch.body, '{"strategy_ids":["4000000000000000001","4000000000000000002"],"cos_ratio":30,"cos_ratio_info":{"cos_ratio_type":1,"cos_ratio":30,"ladder_cos_ratio":0}}', 'a LIST of ids here (the row edit sends one text)');
    assert.equal(editAllRequest([dstrat(1)], 30, 44).body, '{"strategy_ids":["4000000000000000001"],"cos_ratio":30,"cos_ratio_info":{"cos_ratio_type":3,"cos_ratio":30,"ladder_cos_ratio":44}}');
});

test('answers: the row edit reads nothing from the answer (a clean answer names no target), the batch counts success_num; a failure-looking part the command has no reading for is an anomaly', () => {
    const o = (ids) => ({ expectedIds: ids, idKind: 'strategy_id', endpointName: 'strategy/edit', contract: { successList: 'unknown', counters: 'unknown' }, knownNotices: [], envelope: { st: 0 } });
    const clean = parseAnswer('strategy_edit', {}, o([dstrat(1)]));
    assert.deepEqual([clean.hasExplicitFailure, clean.trustworthy, clean.anomalies, clean.listPresent], [false, true, [], false]);
    assert.equal(parseAnswer('strategy_edit', { error_list: [{ note: 'x' }] }, o([dstrat(1)])).anomalies.some((a) => /error_list.*no evidence how to read/.test(a)), true);
    assert.equal(parseAnswer('strategy_edit', {}, { ...o([dstrat(1)]), envelope: { st: 2001 } }).anomalies.some((a) => /st is 2001/.test(a)), true);
    const short = parseAnswer('edit_all', { success_num: 1 }, o([dstrat(1), dstrat(2)]));
    assert.equal(short.hasUnattributedError, true, 'one of two changed and the answer does not say which');
    assert.equal(parseAnswer('edit_all', { success_num: 2 }, o([dstrat(1), dstrat(2)])).trustworthy, true);
    assert.equal(parseAnswer('edit_all', {}, o([dstrat(1), dstrat(2)])).anomalies.some((a) => /success_num is missing/.test(a)), true);
});

// ---------------------------------------------------------------------------------------------------------------------
// What a strategy row carries for the edit (strategyOf)

test('rows: strategyOf reads the flags, the row\'s own cos_type and the pending-adjustment texts LENIENTLY (by the page\'s truthiness) — a wrong type never makes the list fail', () => {
    const s = strategyOf(fixedRow(1, { is_next_day_close: true, is_one_day_close: 1, activity_info: { name: 'x' }, cos_type: 2, edit_cos_text: '18%', edit_cos_text_ad: 19 }), 0, 'x');
    assert.deepEqual([s.isNextDayClose, s.isOneDayClose, s.hasActivity, s.cosType, s.pendingCos, s.pendingCosAd], [true, true, true, 2, '18%', '19']);
    const bare = strategyOf(fixedRow(1), 0, 'x');
    assert.deepEqual([bare.isNextDayClose, bare.isOneDayClose, bare.hasActivity, bare.cosType, bare.pendingCos, bare.pendingCosAd], [false, false, false, null, null, null], 'absent is false / null, never a default that says something');
    // the same row with every pending marker the page would call empty
    for (const empty of [undefined, null, '', '   ', 0, false]) {
        const e = strategyOf(fixedRow(1, { edit_cos_text: empty, edit_cos_text_ad: empty }), 0, 'x');
        assert.deepEqual([e.pendingCos, e.pendingCosAd], [null, null], String(empty));
    }
    // ...and with values the page would call truthy: a text, a number, anything else (kept as a phrase)
    assert.equal(strategyOf(fixedRow(1, { edit_cos_text: 'x' }), 0, 'x').pendingCos, 'x');
    assert.equal(strategyOf(fixedRow(1, { edit_cos_text: 12.5 }), 0, 'x').pendingCos, '12.5');
    assert.equal(strategyOf(fixedRow(1, { edit_cos_text: { text: '18' } }), 0, 'x').pendingCos, '(a value that is not text)');
    assert.equal(strategyOf(fixedRow(1, { edit_cos_text: true }), 0, 'x').pendingCos, '(a value that is not text)');
    assert.equal(strategyOf(fixedRow(1, { cos_type: '2' }), 0, 'x').cosType, null, 'a cos_type that is not a whole number is unknown, not 2');
    assert.equal(pendingMarker('  a '), '  a ');
    assert.equal(pendingMarker(NaN), null);
    // the state text the close / recover / delete commands judge by does not change with these parts
    assert.equal(strategyStateText(strategyOf(fixedRow(1, { edit_cos_text: '18%', is_next_day_close: true }), 0, 'x')), strategyStateText(strategyOf(fixedRow(1), 0, 'x')));
});

test('values: the commission parser accepts "N", "N/M" and --ad-to, only whole numbers from 1 to 50 (boundaries, decimals, padding, exponents, prototype words), one value per run', () => {
    const p = (to, ad) => parseCommissionValue(to, ad, 'x');
    assert.deepEqual(p('25'), { daily: 25, ad: null });
    assert.deepEqual(p(' 25 '), { daily: 25, ad: null });
    assert.deepEqual(p(25), { daily: 25, ad: null });
    assert.deepEqual(p('1'), { daily: 1, ad: null });
    assert.deepEqual(p('50'), { daily: 50, ad: null });
    assert.deepEqual(p('25/30'), { daily: 25, ad: 30 });
    assert.deepEqual(p('25 / 30'), { daily: 25, ad: 30 });
    assert.deepEqual(p(' 25/30 '), { daily: 25, ad: 30 }, 'padding around a pair is trimmed too');
    assert.deepEqual(p('\t25 / 30\n'), { daily: 25, ad: 30 });
    assert.deepEqual(p('25', '30'), { daily: 25, ad: 30 });
    for (const bad of ['0', '51', '-1', '1.5', '1e1', '1e3', '025', 'abc', '', ' ', 'constructor', '__proto__', '25/0', '25/51', '25/', '/30', 1.5, 0, 51, null, undefined, '٢٥']) {
        assert.throws(() => p(bad), (e) => e.exitCode === 2, JSON.stringify(bad));
    }
    assert.throws(() => p('25/30', '31'), /give the second value once/);
    assert.throws(() => p('25', 'x'), (e) => e.exitCode === 2 && /--ad-to/.test(e.message));
    assert.match((() => { try { parseCommissionValue('0', undefined, 'x', { basis: COMMISSION_BASIS.strategy }); } catch (e) { return e.message; } return ''; })(), /this tool's bound: the batch modals' own check/, 'the strategy commands say whose bound it is');
    assert.match((() => { try { p('0'); } catch (e) { return e.message; } return ''; })(), /the page's own check/, 'the main-table command keeps its own words');
    for (const bad of ['25/0', '25/51']) {
        assert.match((() => { try { parseCommissionValue(bad, undefined, 'x', { basis: COMMISSION_BASIS.strategy }); } catch (e) { return e.message; } return ''; })(), /\(second value\): the commission must be a whole number from 1 to 50 \(this tool's bound: the batch modals' own check/, bad);
    }
    assert.equal(approvedCommission(null, 'x'), null);
    assert.equal(approvedCommission('22', 'x'), '22');
    assert.equal(approvedCommission(' 22 / 28 ', 'x'), '22/28');
    assert.equal(approvedCommission(0, 'x'), '0');
    for (const bad of ['-1', '1.5', 'abc', '22/', '0220', 22.5, {}]) assert.throws(() => approvedCommission(bad, 'x'), (e) => e.exitCode === 2, JSON.stringify(bad));
    assert.equal(commissionValueText({ daily: 25, ad: null }), '25');
    assert.equal(commissionValueText({ daily: 25, ad: 30 }), '25/30');
    assert.throws(() => oneCommissionValue([{ id: '1', to: { daily: 25, ad: null } }, { id: '2', to: { daily: 26, ad: null } }]), /different commissions \(25 for 1 target, 26 for 1 target\)/);
    assert.deepEqual(oneCommissionValue([{ id: '1', to: { daily: 25, ad: null } }, { id: '2', to: { daily: 25, ad: null } }]), { daily: 25, ad: null });
});

// ---------------------------------------------------------------------------------------------------------------------
// ONE strategy: the row edit (POST /pc/api/strategy/edit)

const ONE = ['--product', pid(1), '--id', dstrat(1), '--to', '30'];

test(`${NAME} preview (one strategy): reads the list, writes nothing — the request is the page's row edit, the value is printed "N", exit 0`, async () => {
    const p = platformOf([fixedRow(1), fixedRow(2)]);
    const r = closed(await go(ONE, p));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(p.log, [LIST]);
    assert.deepEqual(p.strategyReads, [{ page: '1', status: '0', product_id: pid(1), pageSize: '50' }]);
    const res = r.json();
    assert.equal(res.executed, false);
    assert.equal(res.overall, 'PREVIEW_ONLY');
    assert.equal(res.platformWrites, 0);
    assert.equal(res.product, pid(1));
    assert.deepEqual(res.items.map((it) => [it.targetKind, it.targetId, it.outcome, it.currentValue, it.desiredValue]), [['strategy_id', dstrat(1), 'PREVIEW', '21', '30']]);
    assert.deepEqual(res.request, { method: 'POST', path: '/pc/api/strategy/edit', body: { strategy_id: dstrat(1), is_check_swap: true, cos_ratio: 30, cos_ratio_info: { cos_ratio: 30, ladder_cos_ratio: 0, cos_ratio_type: 1 } } });
    assert.match(res.note, /request: what a run with --execute would send/);
    assert.deepEqual(res.restore, []);
    assert.deepEqual(res.lookup, { via: 'GET /pc/api/strategy/getStrategyList (product_id)', asked: 1, rowsAnswered: 2, total: 2, pages: 1, complete: true });
    assert.equal(res.request.headers, undefined, 'no header or cookie in the result');
    assert.match(res.items[0].detail, /^strategy 4000000000000000001, status 1 \(生效中\), kind 1 \(全部达人\), offers .*fixed commission 21 -> 30\. An increase takes effect at once \(the page's own text\); the all-creator strategy$/);
    assert.doesNotMatch(r.err, /no identity check was requested/, 'a preview says nothing about identity');
    assert.equal(posts(p).length, 0);
    assert.equal(heldRow(p, 1).cos_ratio.cos_ratio, 21, 'nothing changed');
});

test(`${NAME} write (one strategy): identity first, the list, the conflict re-read, ONE write of the page's body, the read-back — VERIFIED_SUCCESS with the restore value`, async () => {
    const p = platformOf([fixedRow(1), fixedRow(2)]);
    const r = closed(await go([...ONE, '--execute', '--expect-shop-id', SHOP], p));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(p.log, ['GET /index/getUser', LIST, LIST, EDIT, LIST]);
    assert.equal(p.writes.length, 1);
    assert.deepEqual(p.writes[0].body, { strategy_id: dstrat(1), is_check_swap: true, cos_ratio: 30, cos_ratio_info: { cos_ratio: 30, ladder_cos_ratio: 0, cos_ratio_type: 1 } });
    assert.deepEqual(p.writes[0].headers, [['Content-Type', 'application/json']]);
    const res = r.json();
    assert.equal(res.overall, 'VERIFIED');
    assert.equal(res.platformWrites, 1);
    assert.equal(item(r, dstrat(1)).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r, dstrat(1)).observedValue, '30');
    assert.match(item(r, dstrat(1)).detail, /Checked unchanged: status, kind, cosRatioType/);
    assert.deepEqual(res.restore, [{ targetId: dstrat(1), to: '21', from: '30' }]);
    assert.deepEqual(res.restoreAgreements, [{ targets: [{ id: dstrat(1), to: '21', from: '30' }] }]);
    assert.equal(res.transport.identity.verdict, 'MATCH');
    assert.deepEqual(r.ledger.map((l) => l.purpose), ['identity-precheck', 'request', 'request', 'write', 'request']);
    assert.doesNotMatch(r.out + r.err, new RegExp(SHOP));
    assert.equal(heldRow(p, 1).cos_ratio.cos_ratio, 30);
    assert.equal(heldRow(p, 2).cos_ratio.cos_ratio, 22, 'the strategy that was not asked for is untouched');
    assert.equal(res.scheduledDecrease, undefined, 'an increase is not scheduled');
});

test(`${NAME}: a real write without an identity check says so once and still goes out; another login is exit 79 and NOTHING else is sent; --out writes the result and keeps stdout empty`, async () => {
    const p = platformOf([fixedRow(1)]);
    const r = closed(await go([...ONE, '--execute'], p));
    assert.equal(r.code, 0, r.err);
    assert.match(r.err, /note: no identity check was requested for this write \(--expect-shop-id/);
    assert.equal(r.json().transport.identity.verdict, 'NOT_CHECKED');
    assert.equal(p.writes.length, 1, 'the tool adds no gate');
    const other = platformOf([fixedRow(1)], { shop: '9100000000000002' });
    const x = closed(await go([...ONE, '--execute', '--expect-shop-id', SHOP], other));
    assert.equal(x.code, 79);
    assert.deepEqual(other.log, ['GET /index/getUser']);
    assert.equal(other.writes.length, 0);
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dy-by-strategy-cos-out-')), 'result.json');
    const q = closed(await go([...ONE, '--out', file], platformOf([fixedRow(1)])));
    assert.equal(q.code, 0, q.err);
    assert.equal(q.out, '');
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).command, NAME);
});

test(`${NAME} (one strategy): answers of every kind — refused, lost, empty, acknowledged-but-not-applied, wall, login, refused to start, st, unknown part — one write, never a kinder outcome than the evidence`, async () => {
    const only = (mode) => platformOf([fixedRow(1)], { write: mode });
    const argv = [...ONE, '--execute'];
    const refuse = only('refuse');
    let r = closed(await go(argv, refuse));
    assert.equal(r.code, 1);
    assert.equal(item(r, dstrat(1)).outcome, 'FAILED');
    assert.match(item(r, dstrat(1)).detail, /the platform refused this write and said why: code 2001 — 商品佣金设置失败 <digits>/);
    assert.match(item(r, dstrat(1)).detail, /A later read confirms the value did not change/);
    assert.equal(heldRow(refuse, 1).cos_ratio.cos_ratio, 21);
    const lost = only('lost');
    r = closed(await go(argv, lost));
    assert.equal(item(r, dstrat(1)).outcome, 'OBSERVED_DESIRED_STATE');
    assert.equal(item(r, dstrat(1)).observedValue, '30');
    assert.match(r.err, /OUTCOME_UNKNOWN/);
    assert.equal(r.code, 1);
    assert.equal(posts(lost).length, 1);
    r = closed(await go(argv, only('empty')));
    assert.equal(item(r, dstrat(1)).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(item(r, dstrat(1)).detail, /the answer is not JSON \(HTTP 200, 0 bytes\)/);
    r = closed(await go(argv, only('ignored')));
    assert.equal(item(r, dstrat(1)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(r, dstrat(1)).detail, /a later read still shows the previous value/);
    assert.equal(r.code, 1);
    const wall = only('wall');
    r = closed(await go(argv, wall));
    assert.equal(r.code, 76);
    assert.equal(r.json().stop.requestSent, true);
    assert.equal(wall.log.at(-1), EDIT, 'no read after the wall');
    const login = only('login');
    r = closed(await go(argv, login));
    assert.equal(r.code, 77);
    assert.equal(login.log.at(-1), EDIT);
    r = closed(await go(argv, only('unsent')));
    assert.equal(item(r, dstrat(1)).outcome, 'FAILED');
    assert.equal(item(r, dstrat(1)).notSent, true);
    assert.equal(r.json().platformWrites, 0);
    for (const [mode, re] of [['st', /the answer's st is 2001, not 0/], ['strange', /carries "error_list", which this command has no evidence how to read/]]) {
        const q = only(mode);
        r = closed(await go(argv, q));
        assert.match(r.json().anomalies.join(' | '), re, mode);
        assert.equal(item(r, dstrat(1)).outcome, 'OBSERVED_DESIRED_STATE', mode);
        assert.equal(posts(q).length, 1, mode);
    }
});

test(`${NAME}: the list is read again just before the send — a strategy that moved or is no longer offered the edit is STATE_CONFLICT and is not written; a wall there is exit 76 with the write NOT sent`, async () => {
    // another party changes the commission between the first read and the pre-send read
    let n = 0;
    const moving = platformOf([fixedRow(1)], { override: (payload, st) => { if (payload.url.includes('getStrategyList') && (n += 1) === 2) st.strategies[0].row.cos_ratio.cos_ratio = 26; return undefined; } });
    const a = closed(await go([...ONE, '--execute'], moving));
    assert.equal(item(a, dstrat(1)).outcome, 'STATE_CONFLICT');
    assert.match(item(a, dstrat(1)).detail, /the target moved between the first read and the write \(was 21, now 26\); nothing was sent/);
    assert.equal(moving.writes.length, 0);
    assert.equal(a.json().platformWrites, 0);
    // the platform closes the strategy meanwhile: it now offers 恢复推广 and the page disables the edit
    let m = 0;
    const gone = platformOf([fixedRow(1)], { override: (payload, st) => { if (payload.url.includes('getStrategyList') && (m += 1) === 2) st.strategies[0].row.operations = opsOf(OPS.closed); return undefined; } });
    const b = closed(await go([...ONE, '--execute'], gone));
    assert.equal(item(b, dstrat(1)).outcome, 'STATE_CONFLICT');
    assert.match(item(b, dstrat(1)).detail, /just before the write the target is no longer offered this action: .*the row offers 恢复推广/);
    assert.equal(gone.writes.length, 0);
    // a wall at the pre-send read
    let w = 0;
    const wall = platformOf([fixedRow(1)], { override: (payload) => { if (payload.url.includes('getStrategyList') && (w += 1) === 2) return rawAnswer(payload, {}, { status: 429 }); return undefined; } });
    const c = closed(await go([...ONE, '--execute'], wall));
    assert.equal(c.code, 76);
    assert.equal(c.json().stop.requestSent, false);
    assert.equal(wall.writes.length, 0);
    // the strategy vanishes from the list
    let v = 0;
    const vanish = platformOf([fixedRow(1)], { override: (payload, st) => { if (payload.url.includes('getStrategyList') && (v += 1) === 2) st.strategies = []; return undefined; } });
    const d = closed(await go([...ONE, '--execute'], vanish));
    assert.equal(item(d, dstrat(1)).outcome, 'STATE_CONFLICT');
    assert.match(item(d, dstrat(1)).detail, /could not be re-read just before the write \(strategy \d+ is not among the strategies the drawer lists for this product/);
    assert.equal(vanish.writes.length, 0);
});

test(`${NAME}: a written agreement — "from" is the commission the preview printed, a compare-and-set: it holds and the target is written; it no longer holds and nothing is sent`, async () => {
    const p = platformOf([fixedRow(1)]);
    const pre = closed(await go(ONE, p));
    const from = item(pre, dstrat(1)).currentValue;
    assert.equal(from, '21');
    const good = tmpFile({ targets: [{ id: dstrat(1), to: '30', from }] });
    const w = closed(await go(['--product', pid(1), '--agreement', good, '--execute'], p));
    assert.equal(w.code, 0, w.err);
    assert.equal(item(w, dstrat(1)).outcome, 'VERIFIED_SUCCESS');
    assert.equal(heldRow(p, 1).cos_ratio.cos_ratio, 30);
    const stale = tmpFile({ targets: [{ id: dstrat(1), to: '30', from: '19' }] });
    const q = platformOf([fixedRow(1)]);
    const s = closed(await go(['--product', pid(1), '--agreement', stale, '--execute'], q));
    assert.equal(s.code, 1);
    assert.equal(item(s, dstrat(1)).outcome, 'STATE_CONFLICT');
    assert.match(item(s, dstrat(1)).detail, /the approved baseline was 19, but this target currently reads 21/);
    assert.equal(q.writes.length, 0);
    const pv = closed(await go(['--product', pid(1), '--agreement', stale], platformOf([fixedRow(1)])));
    assert.equal(item(pv, dstrat(1)).outcome, 'STATE_CONFLICT');
    assert.equal(pv.code, 0, 'a preview cannot fail');
    // --from does the same on the command line
    const f = closed(await go([...ONE, '--from', '19', '--execute'], platformOf([fixedRow(1)])));
    assert.equal(item(f, dstrat(1)).outcome, 'STATE_CONFLICT');
});

test(`${NAME}: a strategy that is not in the drawer's list is not found and never sent; a list that may be incomplete proves no absence; a repeated id is ambiguous and blocked; another product's strategy is not this product's`, async () => {
    const p = platformOf([fixedRow(1)]);
    const r = closed(await go(['--product', pid(1), '--id', dstrat(9), '--to', '30', '--execute'], p));
    assert.equal(item(r, dstrat(9)).unlocated, true);
    assert.equal(item(r, dstrat(9)).outcome, 'FAILED');
    assert.equal(item(r, dstrat(9)).notSent, true);
    assert.match(item(r, dstrat(9)).detail, new RegExp(`strategy ${dstrat(9)} is not among the strategies the drawer lists for this product`));
    assert.equal(p.writes.length, 0);
    const other = makePlatform({ rows: [], strategies: [...entries([fixedRow(1)]), ...entries([fixedRow(2)], 2)] });
    const o = closed(await go(['--product', pid(1), '--id', dstrat(2), '--to', '30', '--execute'], other));
    assert.equal(item(o, dstrat(2)).unlocated, true);
    assert.equal(other.writes.length, 0);
    const many = platformOf(Array.from({ length: 700 }, (_, i) => fixedRow(i + 1)));
    const far = closed(await go(['--product', pid(1), '--id', dstrat(680), '--to', '30'], many));
    assert.equal(item(far, dstrat(680)).unlocated, true);
    assert.match(item(far, dstrat(680)).detail, /not known to be complete \(600 rows over 12 page\(s\), the answer's total is 700\), so a missing row proves nothing/);
    const twice = platformOf([fixedRow(1), fixedRow(1)]);
    const t = closed(await go(ONE, twice));
    assert.equal(item(t, dstrat(1)).blocked, true);
    assert.match(item(t, dstrat(1)).detail, /2 rows carry strategy 4000000000000000001: which one is meant cannot be told/);
    assert.equal(t.json().request, undefined);
});

// ---------------------------------------------------------------------------------------------------------------------
// The page's switches: which strategies are offered the edit

const blockedWith = async (over, re, argv = ONE, rowFn = fixedRow) => {
    const p = platformOf([rowFn(1, over)]);
    const r = closed(await go([...argv, '--execute'], p));
    assert.equal(item(r, dstrat(1)).blocked, true, `${JSON.stringify(over)}: ${item(r, dstrat(1)).detail}`);
    assert.equal(item(r, dstrat(1)).outcome, 'FAILED');
    assert.equal(item(r, dstrat(1)).notSent, true);
    assert.match(item(r, dstrat(1)).detail, re, JSON.stringify(over));
    assert.equal(p.writes.length, 0, JSON.stringify(over));
    assert.equal(r.json().request, undefined, 'nothing would be sent');
    return r;
};

test(`${NAME} (one strategy): the row edit is offered only where the drawer offers it — every switch of the page refuses a strategy, with its reason, and nothing is sent`, async () => {
    await blockedWith({ status: 2 }, /the page disables the edit from status 2 on: strategy 4000000000000000001, status 2 \(已结束\)/);
    await blockedWith({ status: 3 }, /the page disables the edit from status 2 on.*status 3 \(已失效\)/);
    await blockedWith({ status: 4 }, /the page disables the edit from status 2 on.*status 4 \(待生效\)/);
    await blockedWith({ status: 0 }, /the page offers this for a strategy in effect \(status 1\)/);
    await blockedWith({ valid_kol_range: 4 }, /valid_kol_range 4: the page disables the edit/);
    await blockedWith({ cos_type: 2 }, /cos_type 2, a stepped commission: the page disables the edit/);
    await blockedWith({ operations: opsOf([1, 3, 4, 97], [3]) }, /the row shows 编辑 greyed out: the page disables the edit/);
    await blockedWith({ operations: opsOf([2, 3, 4, 97]) }, /the row offers 恢复推广 \(the strategy is closed\): the page disables the edit/);
    await blockedWith({ operations: opsOf([2, 3, 4, 97], [2]) }, /the row offers 恢复推广/, ONE);
    await blockedWith({ cos_ratio: { cos_ratio_type: 2, cos_ratio: 25, ladder_cos_ratio: 0 } }, /the commission type is 2, neither fixed \(1\) nor double \(3\): the page's edit and batch do not cover it/);
    await blockedWith({ cos_ratio: { cos_ratio_type: 3, cos_ratio: 25, ladder_cos_ratio: 35 } }, /the commission type is 3, not fixed \(1\): the modal can switch it, this command does not \(use --ad-to for a double commission\)/);
    await blockedWith({ cos_ratio: { cos_ratio: 25, ladder_cos_ratio: 0 } }, /does not say its commission type \(cos_ratio\.cos_ratio_type\)/);
    await blockedWith({ cos_ratio: { cos_ratio_type: 1, ladder_cos_ratio: 0 } }, /the row carries no commission \(cos_ratio\.cos_ratio\)/);
    await blockedWith({ cos_ratio: undefined }, /does not say its commission type.*the row carries no commission/);
    await blockedWith({ cos_ratio: { cos_ratio_type: 1, cos_ratio: 0, ladder_cos_ratio: 0 } }, /the current commission \(0\) is not a whole number from 1 to 50, which is all this command accepts: it could not be put back with it/);
    await blockedWith({ cos_ratio: { cos_ratio_type: 1, cos_ratio: 51, ladder_cos_ratio: 0 } }, /the current commission \(51\) is not a whole number from 1 to 50/);
    await blockedWith({ cos_ratio: { cos_ratio_type: 1, cos_ratio: -1, ladder_cos_ratio: 0 } }, /the current commission \(-1\) is not a whole number from 1 to 50/);
    // the double commission: the requested kind must be the strategy's own, and both of its values must be writable
    const DUAL = ['--product', pid(1), '--id', dstrat(1), '--to', '30', '--ad-to', '40'];
    await blockedWith({}, /the commission type is 1, not double \(3\): the modal can switch it, this command does not/, DUAL, fixedRow);
    await blockedWith({ cos_ratio: { cos_ratio_type: 3, cos_ratio: 25 } }, /does not carry the double commission's second value \(cos_ratio\.ladder_cos_ratio\)/, DUAL, dualRow);
    await blockedWith({ cos_ratio: { cos_ratio_type: 3, cos_ratio: 25, ladder_cos_ratio: 0 } }, /the current second value \(0\) is not a whole number from 1 to 50/, DUAL, dualRow);
    await blockedWith({ cos_ratio: { cos_ratio_type: 3, cos_ratio: 25, ladder_cos_ratio: 77 } }, /the current second value \(77\) is not a whole number from 1 to 50/, DUAL, dualRow);
});

test(`${NAME}: the ONE-strategy edit follows the row edit's own switches, not the batch's — an activity and a pending close are noted, not refused; a 4-kind refuses`, async () => {
    const p = platformOf([fixedRow(1, { activity_info: { name: 'x' }, is_next_day_close: true }), dualAllRow(2)]);
    const a = closed(await go(ONE, p));
    assert.equal(item(a, dstrat(1)).outcome, 'PREVIEW', item(a, dstrat(1)).detail);
    assert.match(item(a, dstrat(1)).detail, /the row carries activity_info: the modal refuses a LOWER commission than the current one while the strategy belongs to an activity that limits changes \(the platform decides\); a close is pending on the row/);
    const b = closed(await go(['--product', pid(1), '--id', dstrat(2), '--to', '30', '--ad-to', '40'], p));
    assert.equal(item(b, dstrat(2)).outcome, 'PREVIEW', item(b, dstrat(2)).detail);
    assert.match(item(b, dstrat(2)).detail, /kind 1 \(全部达人\).*double commission 25\/39 -> 30\/40.*the all-creator strategy/);
    assert.match(item(b, dstrat(2)).detail, /the page does not say when a change of the second value takes effect/);
    assert.doesNotMatch(a.out + b.out, /测试达人|kol_info/, 'nothing about creators is printed');
});

test(`${NAME}: a DESIGNATED-creator strategy (valid_kol_range 2) is refused — it names its creators, so a commission change reaches them; nothing is sent for it (one strategy or a batch, preview or run); the other kinds are acted on; the help says which`, async () => {
    const reason = /kind 2 \(指定达人\): a designated-creator strategy names its creators, so to change its commission reaches them — outside this loop, which does not model the page's own rules for that kind \(use the page's strategy drawer, or use "buyin promotion-strategy-edit-designated --product <product id> --id <strategy id> --to <commission>", which changes a designated strategy the way the page's edit page does\)/;
    const DUAL = ['--product', pid(1), '--id', dstrat(1), '--to', '30', '--ad-to', '40'];
    for (const [label, argv, rowOf] of [['a fixed designated strategy', ONE, (over) => fixedRow(1, over)], ['a double designated strategy', DUAL, (over) => dualRow(1, over)]]) {
        for (const execute of [false, true]) {
            const p = platformOf([rowOf({ valid_kol_range: 2 })]);
            const r = closed(await go([...argv, ...(execute ? ['--execute'] : [])], p));
            assert.equal(item(r, dstrat(1)).blocked, true, `${label}, ${execute ? 'run' : 'preview'}`);
            assert.match(item(r, dstrat(1)).detail, reason, label);
            assert.equal(p.writes.length, 0, label);
            assert.equal(r.json().request, undefined, `${label}: nothing would be sent`);
            if (execute) { assert.equal(item(r, dstrat(1)).outcome, 'FAILED'); assert.equal(r.json().platformWrites, 0); assert.equal(r.code, 1); }
        }
    }
    // a batch: the designated strategy stays out of the request, the others go
    const q = platformOf([fixedRow(1, { valid_kol_range: 2 }), fixedRow(2), fixedRow(3, { valid_kol_range: 3 })]);
    const w = closed(await go(['--product', pid(1), '--id', sids(1, 2, 3), '--to', '40', '--execute'], q));
    assert.equal(q.writes[0].path, '/pc/api/strategy/edit_all');
    assert.deepEqual(q.writes[0].body.strategy_ids, [dstrat(2), dstrat(3)]);
    assert.equal(item(w, dstrat(1)).outcome, 'FAILED');
    assert.equal(heldRow(q, 1).cos_ratio.cos_ratio, 21, 'the designated strategy is untouched');
    assert.deepEqual([2, 3].map((n) => item(w, dstrat(n)).outcome), ['VERIFIED_SUCCESS', 'VERIFIED_SUCCESS'], 'kind 1 and the condition-circle kind 3 are acted on');
    // a kind the row does not say is handled as the page's own switches say
    const none = platformOf([fixedRow(1, { valid_kol_range: undefined })]);
    const n = closed(await go([...ONE, '--execute'], none));
    assert.equal(item(n, dstrat(1)).outcome, 'VERIFIED_SUCCESS');
    // a designated strategy already at the value needs no change (nothing is sent either way)
    const same = closed(await go(['--product', pid(1), '--id', dstrat(1), '--to', '21', '--execute'], platformOf([fixedRow(1, { valid_kol_range: 2 })])));
    assert.equal(item(same, dstrat(1)).outcome, 'NO_CHANGE_NEEDED');
    // a strategy that turned designated between the first read and the send is caught by the read just before it
    let reads = 0;
    const turns = platformOf([fixedRow(1)], {
        override: (payload, st) => { if (payload.url.includes('getStrategyList')) { reads += 1; if (reads === 2) st.strategies[0].row.valid_kol_range = 2; } return undefined; },
    });
    const t = closed(await go([...ONE, '--execute'], turns));
    assert.equal(turns.writes.length, 0);
    assert.equal(item(t, dstrat(1)).outcome, 'STATE_CONFLICT');
    assert.match(item(t, dstrat(1)).detail, /no longer offered this action: kind 2 \(指定达人\)/);
    // the help no longer says named creators are never touched: it says which kinds are refused and which are acted on
    const help = cmd.help.replace(/\s+/g, ' ');
    assert.doesNotMatch(help, /Named creators are never touched/);
    assert.match(help, /A designated-creator strategy \(valid_kol_range 2, the low-commission drawer's kol_type 2\) names its creators and an action on it reaches them .*: it is REFUSED, nothing is sent for it — use the page's strategy drawer\. The all-creator strategy and the condition-circle strategies \(the creators their conditions select\) are acted on as the page's own switches allow/);
    assert.match(help, /Nothing here adds, removes or messages a creator/);
});

// ---------------------------------------------------------------------------------------------------------------------
// Timing: a decrease is scheduled, an increase is at once; the pending marker

test(`${NAME}: a DECREASE is scheduled, not applied — the read-back right after shows the old value (ACCEPTED_UNVERIFIED), the pending marker is reported, and a restore run the same day is another scheduled change`, async () => {
    const p = platformOf([fixedRow(1)], { delayDecrease: true });
    const r = closed(await go(['--product', pid(1), '--id', dstrat(1), '--to', '15', '--execute'], p));
    assert.equal(r.code, 1, 'ACCEPTED_UNVERIFIED is not a verified write');
    assert.equal(item(r, dstrat(1)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(r, dstrat(1)).detail, /a later read still shows the previous value/);
    assert.equal(item(r, dstrat(1)).observedValue, '21');
    assert.match(r.json().scheduledDecrease, /a decrease takes effect at 00:00 the next day/);
    assert.deepEqual(r.json().pendingAfterWrite, [{ strategyId: dstrat(1), pendingCos: '15%', pendingCosAd: null }], 'the row\'s own pending marker, as the fake shows it');
    assert.equal(heldRow(p, 1).cos_ratio.cos_ratio, 21, 'the platform keeps the value until 00:00');
    const pv = closed(await go(['--product', pid(1), '--id', dstrat(1), '--to', '16'], platformOf([fixedRow(1)])));
    assert.match(item(pv, dstrat(1)).detail, /A decrease takes effect at 00:00 the next day \(the page's own text\): the list right after the write is expected to still show the old value \(ACCEPTED_UNVERIFIED, not a failure\)/);
    assert.doesNotMatch(item(pv, dstrat(1)).detail, /more than 5 points/, '21 -> 16 is exactly 5 points: the page warns above 5');
    const big = closed(await go(['--product', pid(1), '--id', dstrat(1), '--to', '15'], platformOf([fixedRow(1)])));
    assert.match(item(big, dstrat(1)).detail, /the page also warns that a single decrease of more than 5 points labels the product in the selection square/, '21 -> 15 is 6 points');
    // the preview of an increase says it is at once
    const up = closed(await go(ONE, platformOf([fixedRow(1)])));
    assert.match(item(up, dstrat(1)).detail, /An increase takes effect at once/);
    assert.equal(up.json().scheduledDecrease, undefined);
});

test('promotion-strategy-state shows a pending commission adjustment only on the rows that carry one (the keys of the other rows are unchanged)', async () => {
    const p = platformOf([fixedRow(1), fixedRow(2, { edit_cos_text: '18%' }), dualRow(3, { edit_cos_text: '25%', edit_cos_text_ad: '30%' })]);
    const r = closed(await run('promotion-strategy-state', stateCmd, ['--product', pid(1)], p));
    assert.equal(r.code, 0, r.err);
    const [a, b, c] = r.json().rows;
    assert.equal('pendingAdjustment' in a, false, 'a row without a marker has no such key');
    assert.deepEqual(b.pendingAdjustment, { text: '18%', textAd: null });
    assert.deepEqual(c.pendingAdjustment, { text: '25%', textAd: '30%' });
    assert.deepEqual(Object.keys(a), Object.keys({ ...b, pendingAdjustment: undefined }).filter((k) => k !== 'pendingAdjustment'), 'the other keys are the same');
    assert.match(stateCmd.help, /pendingAdjustment \(only when the row shows a\s+pending commission adjustment/);
});

test(`${NAME}: a strategy that shows a pending adjustment is noted; one that ALREADY reads the requested value and shows a pending adjustment is not sent (whether re-sending cancels it was never seen)`, async () => {
    // pending, different value: the page labels it 最新调整…（待生效）; the write goes out
    const p = platformOf([fixedRow(1, { edit_cos_text: '18%' })]);
    const a = closed(await go([...ONE, '--execute'], p));
    assert.equal(item(a, dstrat(1)).outcome, 'VERIFIED_SUCCESS', item(a, dstrat(1)).detail);
    assert.equal(p.writes.length, 1);
    assert.equal(heldRow(p, 1).edit_cos_text, undefined, 'the increase applied at once and the fake cleared the pending adjustment');
    const pv = closed(await go(ONE, platformOf([fixedRow(1, { edit_cos_text: '18%' })])));
    assert.match(item(pv, dstrat(1)).detail, /a pending adjustment is shown \(edit_cos_text "18%"\); the page labels it 最新调整…（待生效）/);
    // pending AND already at the requested value: nothing is sent, not "no change needed"
    const same = platformOf([fixedRow(1, { edit_cos_text: '18%', cos_ratio: { cos_ratio_type: 1, cos_ratio: 30, ladder_cos_ratio: 0 } })]);
    const b = closed(await go([...ONE, '--execute'], same));
    assert.equal(item(b, dstrat(1)).blocked, true);
    assert.equal(item(b, dstrat(1)).outcome, 'FAILED');
    assert.match(item(b, dstrat(1)).detail, /the row already reads 30 but shows a pending adjustment \(edit_cos_text "18%"\): whether sending the value again cancels it was never seen, so nothing is sent/);
    assert.equal(same.writes.length, 0);
    // without a pending adjustment the same row is NO_CHANGE_NEEDED
    const clean = platformOf([fixedRow(1, { cos_ratio: { cos_ratio_type: 1, cos_ratio: 30, ladder_cos_ratio: 0 } })]);
    const c = closed(await go([...ONE, '--execute'], clean));
    assert.equal(item(c, dstrat(1)).outcome, 'NO_CHANGE_NEEDED');
    assert.equal(c.code, 0);
    assert.equal(c.json().request, undefined);
    assert.equal(clean.writes.length, 0);
    // the double commission's own pending text counts too
    const ad = platformOf([dualAllRow(1, { edit_cos_text_ad: '31%', cos_ratio: { cos_ratio_type: 3, cos_ratio: 30, ladder_cos_ratio: 40 } })]);
    const d = closed(await go(['--product', pid(1), '--id', dstrat(1), '--to', '30/40', '--execute'], ad));
    assert.equal(item(d, dstrat(1)).blocked, true);
    assert.match(item(d, dstrat(1)).detail, /the row already reads 30\/40 but shows a pending adjustment \(edit_cos_text absent, edit_cos_text_ad "31%"\)/);
});

// ---------------------------------------------------------------------------------------------------------------------
// The double commission, and the way back

test(`${NAME}: a double commission is set with --ad-to or "N/M", read back as "N/M"; the second value is part of the request; the restore goes back to both values`, async () => {
    const p = platformOf([dualAllRow(1)]);
    const r = closed(await go(['--product', pid(1), '--id', dstrat(1), '--to', '30', '--ad-to', '44', '--execute'], p));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(p.writes[0].body, { strategy_id: dstrat(1), is_check_swap: true, cos_ratio: 30, cos_ratio_info: { cos_ratio: 30, ladder_cos_ratio: 44, cos_ratio_type: 3 } });
    assert.equal(item(r, dstrat(1)).currentValue, '24/38');
    assert.equal(item(r, dstrat(1)).observedValue, '30/44');
    assert.equal(item(r, dstrat(1)).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(r.json().restoreAgreements, [{ targets: [{ id: dstrat(1), to: '24/38', from: '30/44' }] }]);
    // the same with "N/M"
    const q = platformOf([dualAllRow(1)]);
    const s = closed(await go(['--product', pid(1), '--id', dstrat(1), '--to', '30/44', '--execute'], q));
    assert.deepEqual(q.writes[0].body, p.writes[0].body);
    assert.equal(item(s, dstrat(1)).outcome, 'VERIFIED_SUCCESS');
    // only the second value differs: the daily value is the same, the row is not "no change"
    const t = platformOf([dualAllRow(1, { cos_ratio: { cos_ratio_type: 3, cos_ratio: 30, ladder_cos_ratio: 40 } })]);
    const u = closed(await go(['--product', pid(1), '--id', dstrat(1), '--to', '30/44', '--execute'], t));
    assert.equal(item(u, dstrat(1)).outcome, 'VERIFIED_SUCCESS');
    assert.equal(t.writes.length, 1);
    // the way back: the restore agreement is accepted by this same command (with the same --product) and puts both values back
    const back = tmpFile(r.json().restoreAgreements[0]);
    const w = closed(await go(['--product', pid(1), '--agreement', back, '--execute'], p));
    assert.equal(w.code, 0, w.err);
    assert.equal(item(w, dstrat(1)).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(heldRow(p, 1).cos_ratio, { cos_ratio_type: 3, cos_ratio: 24, ladder_cos_ratio: 38 });
});

test(`${NAME}: the restore of an increase is a decrease — scheduled, so a same-day read-back shows the increased value; targets that read different values go back in different runs (one agreement per value)`, async () => {
    const p = platformOf([fixedRow(1), fixedRow(2), fixedRow(3, { cos_ratio: { cos_ratio_type: 1, cos_ratio: 21, ladder_cos_ratio: 0 } })], { delayDecrease: true });
    const w = closed(await go(['--product', pid(1), '--id', sids(1, 2, 3), '--to', '40', '--execute'], p));
    assert.equal(w.code, 0, w.err);
    const agreements = w.json().restoreAgreements;
    assert.equal(agreements.length, 2, 'strategies 1 and 3 read 21, strategy 2 read 22: two values to go back to');
    assert.deepEqual(agreements.map((a) => a.targets.map((x) => [x.id, x.to, x.from])), [[[dstrat(1), '21', '40'], [dstrat(3), '21', '40']], [[dstrat(2), '22', '40']]]);
    // going back with a decrease is scheduled: ACCEPTED_UNVERIFIED and the pending marker shown
    const f = tmpFile(agreements[1]);
    const b = closed(await go(['--product', pid(1), '--agreement', f, '--execute'], p));
    assert.equal(item(b, dstrat(2)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.equal(item(b, dstrat(2)).observedValue, '40');
    assert.match(b.json().scheduledDecrease, /a restore run the same day is another scheduled change/);
    assert.deepEqual(b.json().pendingAfterWrite, [{ strategyId: dstrat(2), pendingCos: '22%', pendingCosAd: null }]);
    // the command itself refuses one run with two values
    const both = tmpFile({ targets: [{ id: dstrat(1), to: '21' }, { id: dstrat(2), to: '22' }] });
    const x = usage(await go(['--product', pid(1), '--agreement', both], platformOf([fixedRow(1), fixedRow(2)])));
    assert.match(x.err, /the targets ask for 2 different commissions \(21 for 1 target, 22 for 1 target\): one run sends one request that sets one value/);
});

// ---------------------------------------------------------------------------------------------------------------------
// SEVERAL strategies: the batch (POST /pc/api/strategy/edit_all)

const SEVERAL = ['--product', pid(1), '--id', sids(1, 2), '--to', '30'];

test(`${NAME} (several strategies): the batch preview and write — the request is BatchEditAllCos with the strategy ids as a LIST, one value for all, each read back on its own`, async () => {
    const pv = closed(await go(SEVERAL, platformOf([fixedRow(1), fixedRow(2), fixedRow(3)])));
    assert.equal(pv.code, 0, pv.err);
    assert.deepEqual(pv.json().request, { method: 'POST', path: '/pc/api/strategy/edit_all', body: { strategy_ids: [dstrat(1), dstrat(2)], cos_ratio: 30, cos_ratio_info: { cos_ratio_type: 1, cos_ratio: 30, ladder_cos_ratio: 0 } } });
    assert.deepEqual(pv.json().items.map((it) => [it.targetId, it.currentValue, it.desiredValue]), [[dstrat(1), '21', '30'], [dstrat(2), '22', '30']]);
    assert.equal(pv.platform.writes.length, 0);
    const w = platformOf([fixedRow(1), fixedRow(2), fixedRow(3)]);
    const r = closed(await go([...SEVERAL, '--execute', '--expect-shop-id', SHOP], w));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(w.log, ['GET /index/getUser', LIST, LIST, EDIT_ALL, LIST]);
    assert.deepEqual(w.writes[0].body, { strategy_ids: [dstrat(1), dstrat(2)], cos_ratio: 30, cos_ratio_info: { cos_ratio_type: 1, cos_ratio: 30, ladder_cos_ratio: 0 } });
    assert.deepEqual(r.json().items.map((it) => [it.targetId, it.outcome, it.observedValue]), [[dstrat(1), 'VERIFIED_SUCCESS', '30'], [dstrat(2), 'VERIFIED_SUCCESS', '30']]);
    assert.equal(heldRow(w, 3).cos_ratio.cos_ratio, 23, 'a strategy not asked for is untouched');
    assert.equal(r.json().restoreAgreements.length, 2, 'two different old values, two agreements');
});

test(`${NAME} (several strategies): the batch follows the drawer's BATCH rule — a pending close, an activity or a strategy not in effect refuses the target (the row edit would note them); the others are written`, async () => {
    const p = platformOf([fixedRow(1), fixedRow(2, { is_next_day_close: true }), fixedRow(3, { is_one_day_close: true }), fixedRow(4, { activity_info: { name: 'x' } }), fixedRow(5, { status: 4 })]);
    const r = closed(await go(['--product', pid(1), '--id', sids(1, 2, 3, 4, 5), '--to', '30', '--execute'], p));
    assert.equal(r.code, 1);
    assert.deepEqual(p.writes[0].body.strategy_ids, [dstrat(1)], 'only the offered strategy is in the request');
    assert.equal(item(r, dstrat(1)).outcome, 'VERIFIED_SUCCESS');
    assert.match(item(r, dstrat(2)).detail, /^blocked — a close is pending \(is_next_day_close\): the page's batch does not offer it/);
    assert.match(item(r, dstrat(3)).detail, /^blocked — is_one_day_close is set: the page's batch does not offer it/);
    assert.match(item(r, dstrat(4)).detail, /^blocked — the row carries activity_info: the page's batch does not offer it/);
    assert.match(item(r, dstrat(5)).detail, /^blocked — the page disables the edit from status 2 on/);
    assert.equal(r.json().overall, 'PARTIAL');
    // the single-strategy rules (kind 4, greyed 编辑, closed) are NOT the batch's: the batch does not test them
    const q = platformOf([fixedRow(1, { valid_kol_range: 4 }), fixedRow(2)]);
    const w = closed(await go(SEVERAL, q));
    assert.equal(item(w, dstrat(1)).outcome, 'PREVIEW', item(w, dstrat(1)).detail);
});

test(`${NAME} (several strategies): the answer only counts what was changed — short, missing or over-counted it leaves the targets unknown; a strategy the platform left alone is told by the read-back`, async () => {
    const partial = platformOf([fixedRow(1), fixedRow(2)], { write: 'partial' });
    const a = closed(await go([...SEVERAL, '--execute'], partial));
    assert.equal(a.code, 1);
    assert.deepEqual(a.json().items.map((it) => it.outcome), ['INDETERMINATE', 'OBSERVED_DESIRED_STATE'], 'the answer does not say which one was left alone; the read-back tells');
    assert.match(item(a, dstrat(1)).detail, /the write may not have applied/);
    assert.match(a.err, /the platform reported 1 error\(s\) it did not tie to any target/);
    const nocount = platformOf([fixedRow(1), fixedRow(2)], { write: 'nocount' });
    const b = closed(await go([...SEVERAL, '--execute'], nocount));
    assert.match(b.json().anomalies.join(' | '), /data\.success_num is missing or not a whole number/);
    assert.deepEqual(b.json().items.map((it) => it.outcome), ['OBSERVED_DESIRED_STATE', 'OBSERVED_DESIRED_STATE']);
    const over = platformOf([fixedRow(1), fixedRow(2)], { write: 'overcount' });
    const c = closed(await go([...SEVERAL, '--execute'], over));
    assert.match(c.json().anomalies.join(' | '), /is larger than the number of strategies asked/);
    const ignored = platformOf([fixedRow(1), fixedRow(2)], { write: 'ignored' });
    const d = closed(await go([...SEVERAL, '--execute'], ignored));
    assert.deepEqual(d.json().items.map((it) => it.outcome), ['ACCEPTED_UNVERIFIED', 'ACCEPTED_UNVERIFIED']);
    const refuse = platformOf([fixedRow(1), fixedRow(2)], { write: 'refuse' });
    const e = closed(await go([...SEVERAL, '--execute'], refuse));
    assert.deepEqual(e.json().items.map((it) => it.outcome), ['FAILED', 'FAILED']);
    assert.equal(posts(refuse).length, 1, 'one request for both');
});

test(`${NAME} (several strategies): with one strategy left after the checks the BATCH is still the request (the form is decided by how many were given); a target already at the value stays out of it`, async () => {
    const p = platformOf([fixedRow(1, { cos_ratio: { cos_ratio_type: 1, cos_ratio: 30, ladder_cos_ratio: 0 } }), fixedRow(2)]);
    const r = closed(await go([...SEVERAL, '--execute'], p));
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r, dstrat(1)).outcome, 'NO_CHANGE_NEEDED');
    assert.equal(item(r, dstrat(2)).outcome, 'VERIFIED_SUCCESS');
    assert.equal(p.writes[0].path, '/pc/api/strategy/edit_all');
    assert.deepEqual(p.writes[0].body.strategy_ids, [dstrat(2)]);
    // two double-commission strategies in a batch: type 3 and both values
    const q = platformOf([dualAllRow(1), dualAllRow(2)]);
    const w = closed(await go(['--product', pid(1), '--id', sids(1, 2), '--to', '31/45', '--execute'], q));
    assert.deepEqual(q.writes[0].body, { strategy_ids: [dstrat(1), dstrat(2)], cos_ratio: 31, cos_ratio_info: { cos_ratio_type: 3, cos_ratio: 31, ladder_cos_ratio: 45 } });
    assert.deepEqual(w.json().items.map((it) => [it.outcome, it.observedValue]), [['VERIFIED_SUCCESS', '31/45'], ['VERIFIED_SUCCESS', '31/45']]);
});

// ---------------------------------------------------------------------------------------------------------------------
// Usage errors, transport, answers that changed

test(`${NAME}: usage errors — product, ids, values, the agreement, options the command does not have, HTTP, --out — all before anything is made`, async () => {
    const good = tmpFile({ targets: [{ id: dstrat(1), to: '30' }] });
    const fiftyOne = Array.from({ length: 51 }, (_, i) => dstrat(i + 1)).join(',');
    const cases = [
        [['--id', dstrat(1), '--to', '30'], /--product .* is required/], [['--product', 'abc', '--id', dstrat(1), '--to', '30'], /is not an id/], [['--product', `${pid(1)},${pid(2)}`, '--id', dstrat(1), '--to', '30'], /at most 1|names 2 ids/],
        [['--product', pid(1), '--to', '30'], /--id .* or --agreement is required/], [['--product', pid(1), '--id', dstrat(1)], /--to is required/],
        [['--product', pid(1), '--id', 'abc', '--to', '30'], /is not an id/], [['--product', pid(1), '--id', '', '--to', '30'], /needs at least one id/], [['--product', pid(1), '--id', '0123', '--to', '30'], /no leading zeros/],
        [['--product', pid(1), '--id', 'constructor', '--to', '30'], /is not an id/], [['--product', pid(1), '--id', '__proto__', '--to', '30'], /is not an id/],
        [['--product', pid(1), '--id', `${dstrat(1)},${dstrat(1)}`, '--to', '30'], /names the same id twice/], [['--product', pid(1), '--id', fiftyOne, '--to', '30'], /at most 50 at a time/],
        [['--product', pid(1), '--id', dstrat(1), '--to', '0'], /the commission must be a whole number from 1 to 50 \(this tool's bound: the batch modals' own check, 佣金率范围1%-50%; the drawer's single-edit modal takes its range from the product's own limits/], [['--product', pid(1), '--id', dstrat(1), '--to', '51'], /from 1 to 50/],
        [['--product', pid(1), '--id', dstrat(1), '--to', '1.5'], /from 1 to 50/], [['--product', pid(1), '--id', dstrat(1), '--to', '1e1'], /from 1 to 50/], [['--product', pid(1), '--id', dstrat(1), '--to', 'constructor'], /from 1 to 50/],
        [['--product', pid(1), '--id', dstrat(1), '--to', '30', '--ad-to', '0'], /--ad-to/], [['--product', pid(1), '--id', dstrat(1), '--to', '30/40', '--ad-to', '41'], /give the second value once/],
        [['--product', pid(1), '--id', dstrat(1), '--to', '30', '--from', '-1'], /"from" must be the current commission/], [['--product', pid(1), '--id', dstrat(1), '--to', '30', '--from', 'x'], /"from"/],
        [['--product', pid(1), '--id', dstrat(1), '--to', '30', '--agreement', good], /not both/], [['--product', pid(1), '--agreement', good, '--ad-to', '40'], /not both/], [['--product', pid(1), '--agreement', good, '--from', '3'], /not both/],
        [['--product', pid(1), '--agreement', '/nonexistent/agreement.json'], /cannot read --agreement/], [['--agreement', good], /--product .* is required/],
        [['--product', pid(1), '--agreement', tmpFile({ targets: [{ id: dstrat(1) }] })], /"to" \(the requested value\) is required/],
        [['--product', pid(1), '--agreement', tmpFile({ targets: [{ id: dstrat(1), to: '0' }] })], /from 1 to 50/], [['--product', pid(1), '--agreement', tmpFile({ targets: [{ id: dstrat(1), to: '30', from: 'abc' }] })], /"from" must be the current commission/],
        [['--product', pid(1), '--agreement', tmpFile('{"targets":[{"id":"1","to":"x","__proto__":1}]}')], /unknown key|names the same key twice|not valid/],
        [['--product', pid(1), '--id', dstrat(1), '--to', '30', '--transport', 'http'], /--transport http is not available for this write command/],
        [['--product', pid(1), '--id', dstrat(1), '--to', '30', '--session-file', '/x/y.json'], /applies to --transport http only/],
        [['--product', pid(1), '--id', dstrat(1), '--to', '30', '--expect-shop-id', 'abc'], /shop|expect/i], [['--product', pid(1), '--id', dstrat(1), '--to', '30', '--bogus'], /unknown|unexpected|--bogus/i],
        [['--product', pid(1), '--id', dstrat(1), '--to', '30', '--out', '/nonexistent-dir-of-dy/x.json'], /--out .*does not exist|directory does not exist/],
    ];
    for (const [argv, re] of cases) {
        const r = usage(await go(argv, platformOf([fixedRow(1)])));
        assert.match(r.err, re, argv.join(' '));
    }
    const h = closed(await go(['--help'], platformOf([fixedRow(1)])), 0);
    assert.match(h.out.split('\n')[0], /^dy buyin promotion-strategy-cos-ratio — .* \(WRITE: a preview unless --execute\)$/);
    assert.match(h.out, /Platform function: 推广管理 › 已推广商品 › 查看 › 策略 — "修改佣金率" of one strategy \(the page's StrategyEdit\) or "批量设置佣金率" of several selected strategies \(its BatchEditAllCos\)/);
    assert.match(h.out, /Not verified: the requests themselves, the strategy\s+list \(no answer was ever seen/);
    assert.match(h.out, /Timing \(the page's words\): an increase takes effect at once/);
    assert.match(h.out, /--transport <t>/);
    assert.doesNotMatch(h.out, /STAGED|not registered/);
});

test(`${NAME}: DY_TRANSPORT never turns a write into an HTTP write; without a stand-in transport the real page transport is used and, with the debugging endpoint closed, the run fails loudly before anything is sent`, async () => {
    const p = platformOf([fixedRow(1)]);
    const r = await go([...ONE, '--execute'], p, { env: { DY_TRANSPORT: 'http' }, noHook: true });
    assert.equal(r.code, 1, r.err);
    assert.match(r.err, /CDP_UNREACHABLE/);
    assert.deepEqual(p.log, []);
    assert.equal(p.writes.length, 0);
});

test(`${NAME}: a changed list at the read is SCHEMA_MISMATCH (a required part missing or retyped), nothing is written, the transport is closed; the extra parts the edit reads never make a list fail`, async () => {
    const mutations = [
        (d) => { d.data = undefined; }, (d) => { d.data = {}; }, (d) => { d.data = [null]; }, (d) => { d.data[0].strategy_id = undefined; }, (d) => { d.data[0].strategy_id = 4000000000000000001; },
        (d) => { d.data[0].status = '1'; }, (d) => { delete d.data[0].operations; }, (d) => { d.data[0].cos_ratio = 21; }, (d) => { d.data[0].cos_ratio.cos_ratio = '21'; }, (d) => { d.data[0].cos_ratio.cos_ratio_type = 'fixed'; },
        (d) => { d.data[0].cos_ratio.ladder_cos_ratio = 0.5; }, (d) => { d.total = 'many'; },
    ];
    for (const [i, mutate] of mutations.entries()) {
        const p = platformOf([fixedRow(1)], {
            override: (payload, st) => {
                if (!payload.url.includes('getStrategyList')) return undefined;
                const body = { st: 0, code: 0, msg: '', data: st.strategies.map((e) => structuredClone(e.row)), total: st.strategies.length, extra: {} };
                mutate(body);
                return rawAnswer(payload, body);
            },
        });
        const r = closed(await go([...ONE, '--execute'], p));
        assert.equal(r.code, 1, `mutation ${i}: ${r.err}`);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/, `mutation ${i}`);
        assert.equal(p.writes.length, 0, `mutation ${i}`);
        assert.equal(r.out, '', `mutation ${i}: nothing is printed as a result`);
    }
    // odd values in the parts the edit only reads for a note or a refusal: the list is still read, the strategy is refused or noted
    const odd = platformOf([fixedRow(1, { edit_cos_text: { x: 1 }, cos_type: 'x', is_next_day_close: 'yes', activity_info: [] })]);
    const o = closed(await go(ONE, odd));
    assert.equal(o.code, 0, o.err);
    assert.match(item(o, dstrat(1)).detail, /a pending adjustment is shown \(edit_cos_text "\(a value that is not text\)"\)/);
    const empty = platformOf([fixedRow(1)], { override: (payload) => (payload.url.includes('getStrategyList') ? rawAnswer(payload, null, { text: '' }) : undefined) });
    const e = closed(await go([...ONE, '--execute'], empty));
    assert.match(e.err, /\[SCHEMA_MISMATCH\]/);
    assert.equal(empty.log.length, 1, 'one request, no retry');
    const login = platformOf([fixedRow(1)], { override: (payload) => (payload.url.includes('getStrategyList') ? rawAnswer(payload, { st: 10008, code: 10008, msg: '登录信息已失效，请重新登录', data: {} }) : undefined) });
    const l = closed(await go([...ONE, '--execute'], login));
    assert.equal(l.code, 77);
    assert.equal(login.writes.length, 0);
});

test(`${NAME}: several pages — a target on the second page is found in every read, and the list is complete when its last page is short`, async () => {
    const p = platformOf(Array.from({ length: 60 }, (_, i) => fixedRow(i + 1, { cos_ratio: { cos_ratio_type: 1, cos_ratio: 5 + (i % 40), ladder_cos_ratio: 0 } })));
    const r = closed(await go(['--product', pid(1), '--id', dstrat(55), '--to', '50', '--execute'], p));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(p.strategyReads.map((q) => q.page), ['1', '2', '1', '2', '1', '2'], 'first read, pre-send read and read-back each take both pages');
    assert.equal(r.json().lookup.rowsAnswered, 60);
    assert.equal(r.json().lookup.complete, true);
    assert.equal(item(r, dstrat(55)).outcome, 'VERIFIED_SUCCESS');
});

test(`${NAME}: "no change needed" is said only for the requested value in the requested KIND, with the approved baseline, and nothing pending — a row that reads the value under another baseline or kind is not "no change"`, async () => {
    const at30 = { cos_ratio_type: 1, cos_ratio: 30, ladder_cos_ratio: 0 };
    // the operator approved another current value than the row reads (a restore after a scheduled decrease looks like this): a baseline conflict, nothing sent
    const p = platformOf([fixedRow(1, { cos_ratio: at30 })]);
    const a = closed(await go([...ONE, '--from', '19', '--execute'], p));
    assert.equal(item(a, dstrat(1)).outcome, 'STATE_CONFLICT');
    assert.match(item(a, dstrat(1)).detail, /the approved baseline was 19, but this target currently reads 30/);
    assert.equal(p.writes.length, 0);
    // the requested kind is not the strategy's: a double strategy whose daily value is the fixed value asked for
    const d = platformOf([dualAllRow(1, { cos_ratio: { cos_ratio_type: 3, cos_ratio: 30, ladder_cos_ratio: 40 } })]);
    const b = closed(await go([...ONE, '--execute'], d));
    assert.equal(item(b, dstrat(1)).blocked, true);
    assert.match(item(b, dstrat(1)).detail, /the commission type is 3, not fixed \(1\)/);
    assert.equal(d.writes.length, 0);
    // at the value but not editable (ended): nothing to do, whatever the page offers
    const e = platformOf([fixedRow(1, { status: 2, cos_ratio: at30 })]);
    const c = closed(await go([...ONE, '--execute'], e));
    assert.equal(item(c, dstrat(1)).outcome, 'NO_CHANGE_NEEDED');
    assert.equal(c.code, 0);
    assert.equal(c.json().request, undefined);
    assert.equal(e.writes.length, 0);
    // a preview of a value that does not move says so, and a change of the SECOND value alone carries no daily-value timing (only that the page does not say when it takes effect)
    const pv = closed(await go(ONE, platformOf([fixedRow(1, { cos_ratio: at30 })])));
    assert.equal(item(pv, dstrat(1)).outcome, 'NO_CHANGE_NEEDED');
    assert.equal(item(pv, dstrat(1)).detail, 'already at the requested value');
    const second = closed(await go(['--product', pid(1), '--id', dstrat(1), '--to', '30/44'], platformOf([dualAllRow(1, { cos_ratio: { cos_ratio_type: 3, cos_ratio: 30, ladder_cos_ratio: 40 } })])));
    assert.equal(item(second, dstrat(1)).outcome, 'PREVIEW');
    assert.doesNotMatch(item(second, dstrat(1)).detail, /A decrease takes effect|An increase takes effect/);
    assert.match(item(second, dstrat(1)).detail, /double commission 30\/40 -> 30\/44\. The page does not say when a change of the second value takes effect/);
    // the batch: a target at the value stays out of the request while the others are written (promotion-cos-ratio does the same on the table)
    const both = platformOf([fixedRow(1, { cos_ratio: at30 }), fixedRow(2)]);
    const f = closed(await go(['--product', pid(1), '--id', sids(1, 2), '--to', '30', '--from', '30', '--execute'], both));
    assert.equal(item(f, dstrat(2)).outcome, 'STATE_CONFLICT', 'strategy 2 reads 22, not the approved 30');
    assert.equal(item(f, dstrat(1)).outcome, 'NO_CHANGE_NEEDED');
    assert.equal(both.writes.length, 0);
});

test(`${NAME}: a strategy of a kind the page has no word for is printed by its code, with no stray text; a mixed batch lists a pending adjustment only for the strategies that show one`, async () => {
    const odd = closed(await go(ONE, platformOf([fixedRow(1, { valid_kol_range: 9 })])));
    assert.equal(item(odd, dstrat(1)).outcome, 'PREVIEW');
    assert.match(item(odd, dstrat(1)).detail, /^strategy 4000000000000000001, status 1 \(生效中\), kind 9, offers .*fixed commission 21 -> 30\. An increase takes effect at once \(the page's own text\)$/);
    // strategy 1 (21) goes UP to 25 and applies; strategy 2 (30) goes DOWN to 25 and is only scheduled: the pending marker belongs to strategy 2 alone
    const p = platformOf([fixedRow(1), fixedRow(2, { cos_ratio: { cos_ratio_type: 1, cos_ratio: 30, ladder_cos_ratio: 0 } })], { delayDecrease: true });
    // one value per run: both targets go to 25
    const r = closed(await go(['--product', pid(1), '--id', sids(1, 2), '--to', '25', '--execute'], p));
    assert.deepEqual(r.json().items.map((it) => [it.targetId, it.outcome, it.observedValue]), [[dstrat(1), 'VERIFIED_SUCCESS', '25'], [dstrat(2), 'ACCEPTED_UNVERIFIED', '30']]);
    assert.deepEqual(r.json().pendingAfterWrite, [{ strategyId: dstrat(2), pendingCos: '25%', pendingCosAd: null }], 'strategy 1 shows none, so it is not listed');
    assert.match(r.json().scheduledDecrease, /a decrease takes effect at 00:00 the next day/);
});

test('the main-table command promotion-cos-ratio reports a pending adjustment too: a row that already reads the value and shows one is not "no change"; afterwards the pending marker is reported', async () => {
    const ok = makePlatform({ rows: [row(1, { cos_ratio: 30, cos_info: { ...row(1).cos_info, cos_ratio: 30, edit_cos: '18%' } })] });
    const r = closed(await run('promotion-cos-ratio', cosRatioCmd, ['--id', pid(1), '--to', '30', '--execute'], ok));
    assert.equal(item(r, pid(1)).blocked, true);
    assert.equal(item(r, pid(1)).outcome, 'FAILED');
    assert.match(item(r, pid(1)).detail, /the row already reads 30 but shows a pending adjustment \(edit_cos "18%"\): whether sending the value again cancels it was never seen, so nothing is sent/);
    assert.equal(ok.writes.length, 0);
    // a clean row at the value is still NO_CHANGE_NEEDED
    const clean = makePlatform({ rows: [row(1, { cos_ratio: 30, cos_info: { ...row(1).cos_info, cos_ratio: 30 } })] });
    const c = closed(await run('promotion-cos-ratio', cosRatioCmd, ['--id', pid(1), '--to', '30', '--execute'], clean));
    assert.equal(item(c, pid(1)).outcome, 'NO_CHANGE_NEEDED');
    // a decrease with the platform scheduling it: the old value stays (ACCEPTED_UNVERIFIED) and the pending marker the row shows afterwards is reported
    const dec = makePlatform({ rows: [row(1)], delayDecrease: true, afterWrite: (st) => { st.rows[0].cos_info.edit_cos = '15%'; } });
    const d = closed(await run('promotion-cos-ratio', cosRatioCmd, ['--id', pid(1), '--to', '15', '--execute'], dec));
    assert.equal(item(d, pid(1)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(d.json().pendingAfterWrite, [{ productId: pid(1), pendingCos: '15%', pendingCosAd: null }]);
    assert.match(d.json().scheduledDecrease, /a decrease takes effect at 00:00 the next day/);
    // a double row whose daily value is the fixed value asked for is not "at" it: the kind differs, the page does not offer the fixed action for it
    const dualAt30 = makePlatform({ rows: [row(1, { cos_ratio: 30, cos_info: { ...row(1).cos_info, cos_ratio: 30, all_cos_ratio_type: 3, cos_ratio_ad: 40 } })] });
    const k = closed(await run('promotion-cos-ratio', cosRatioCmd, ['--id', pid(1), '--to', '30', '--execute'], dualAt30));
    assert.equal(item(k, pid(1)).blocked, true);
    assert.match(item(k, pid(1)).detail, /the commission type is 3, not fixed \(1\)/);
    assert.equal(dualAt30.writes.length, 0);
    // pending with a different value: the page allows it, the preview notes it
    const other = makePlatform({ rows: [row(1, { cos_info: { ...row(1).cos_info, edit_cos: '18%' } })] });
    const o = closed(await run('promotion-cos-ratio', cosRatioCmd, ['--id', pid(1), '--to', '30'], other));
    assert.match(item(o, pid(1)).detail, /A pending adjustment is shown on the row \(edit_cos "18%"\); the page labels it 最新调整…（待生效）/);
});
