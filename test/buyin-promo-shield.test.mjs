import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as shieldCmd from '../src/commands/buyin/promotion-risk-shield.mjs';
import * as closeCmd from '../src/commands/buyin/promotion-close.mjs';
import { RISK_MAX_TARGETS, SCOPE_CODE, scopeOf } from '../src/commands/buyin/promotion-risk-shield.mjs';
import { parseAnswer, restoreAgreements, riskScopeRequest, stateOf } from '../src/commands/buyin/promotion-write-common.mjs';
import { SITES } from '../src/sites.mjs';
import { SHOP, held, item, makePlatform, pid, promo, rawAnswer, row, run } from './buyin-write-harness.mjs';

// `buyin promotion-risk-shield` (the 可屏蔽达人 setting of promoted products, BY-04.26): the page's OperateRiskKol — a GET that changes state — read back through the 已推广商品 table's
// open_status column, which was captured (value 2 on every row of 5 answers). Driven through the real dispatch and the REAL page transport over a fake debugging connection; nothing
// reaches a network. The request is what the page's own front-end code builds (evidence grade B); the fake answers only what the code reads (data.is_success).

const go = (argv, platform, opts) => run('promotion-risk-shield', shieldCmd, argv, platform, opts);
const closed = (r, made = 1) => { assert.equal(r.made, made, 'transports made'); assert.equal(r.closed, made, 'transports closed'); return r; };
const usage = (r) => { assert.equal(r.code, 2, r.err); assert.equal(r.made, 0, 'a usage error makes no transport'); assert.deepEqual(r.platform.log, [], 'and sends nothing'); return r; };
const tmpFile = (obj) => { const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dy-by-shield-')), 'agreement.json'); fs.writeFileSync(f, typeof obj === 'string' ? obj : JSON.stringify(obj)); return f; };
const ids = (...ns) => ns.map(pid).join(',');
const LIST = 'GET /pc/api/promotion/getDeliveredProductList';
const WRITE = 'GET /pc/api/risk_kol/operate';
const writes = (platform) => platform.log.filter((l) => l === WRITE);
const scopeRow = (n, open) => row(n, { open_status: open });
const openOf = (platform, n) => held(platform, pid(n)).open_status;

test('fixture: the scope rows have distinct values and the four scopes are told apart', () => {
    const codes = Object.values(SCOPE_CODE);
    assert.equal(new Set(codes).size, 4);
    assert.deepEqual(Object.keys(SCOPE_CODE), ['price', 'none', 'content', 'all']);
    assert.deepEqual(codes, [1, 2, 3, 4], 'the page\'s enum: Price 1, Close 2, Content 3, All 4');
    assert.equal(row(1).open_status, 2, 'the captured rows all read 2');
    assert.equal(RISK_MAX_TARGETS, 20);
    assert.notEqual(promo(1), pid(1));
});

// ---------------------------------------------------------------------------------------------------------------------
// The request, built from the page's own code (fidelity)

test('request: a GET that changes state — one product is the row switch\'s query, several are the batch action\'s (product_id 0, promotion_id 0, operate_list_str a JSON text); no body, no header', () => {
    const one = riskScopeRequest([{ productId: pid(1), promotionId: promo(1) }], 4);
    assert.equal(one.method, 'GET');
    assert.equal(one.url, `${SITES.buyin.origin}/pc/api/risk_kol/operate?product_id=1000000000000000001&promotion_id=2000000000000000001&open_status=4`);
    assert.equal(one.body, null);
    assert.deepEqual([...new URL(one.url).searchParams.keys()], ['product_id', 'promotion_id', 'open_status'], 'the page\'s key order');
    assert.deepEqual(one.headers ?? [], []);
    const many = riskScopeRequest([{ productId: pid(1), promotionId: promo(1) }, { productId: pid(2), promotionId: promo(2) }], 1);
    const q = new URL(many.url).searchParams;
    assert.deepEqual([...q.keys()], ['product_id', 'promotion_id', 'open_status', 'operate_list_str']);
    assert.deepEqual([q.get('product_id'), q.get('promotion_id'), q.get('open_status')], ['0', '0', '1']);
    assert.equal(q.get('operate_list_str'), JSON.stringify([{ product_id: pid(1), promotion_id: promo(1) }, { product_id: pid(2), promotion_id: promo(2) }]));
    assert.match(many.url, /operate_list_str=%5B%7B%22product_id%22%3A%221000000000000000001%22%2C%22promotion_id%22%3A%222000000000000000001%22%7D%2C/, 'the JSON goes through encodeURIComponent-style escaping');
    assert.equal(many.method, 'GET');
    assert.equal(many.body, null);
    assert.equal(new URL(many.url).pathname, '/pc/api/risk_kol/operate');
    assert.deepEqual(Object.values(SCOPE_CODE).map((c) => new URL(riskScopeRequest([{ productId: pid(1), promotionId: promo(1) }], c).url).searchParams.get('open_status')), ['1', '2', '3', '4']);
});

test('rows: stateOf keeps open_status as the platform sent it and never refuses a row over it (only the command that reads it does)', () => {
    const r = (v) => { const x = row(1); if (v === undefined) delete x.open_status; else x.open_status = v; return stateOf(x, 0, 'x'); };
    assert.deepEqual([r(2).openStatus, r(2).openStatusKind], [2, 'a whole number']);
    assert.deepEqual([r(null).openStatus, r(null).openStatusKind], [null, 'null']);
    assert.deepEqual([r('2').openStatus, r('2').openStatusKind], [null, 'a string']);
    assert.deepEqual([r(2.5).openStatus, r(2.5).openStatusKind], [null, 'a number']);
    assert.deepEqual([r(undefined).openStatus, r(undefined).openStatusKind], [null, 'missing']);
    assert.deepEqual([r(1).openStatus, r(0).openStatus, r(9).openStatus], [1, 0, 9]);
    // the scope words, by the page's own reading
    assert.deepEqual(scopeOf(r(1)), { word: 'price', known: true });
    assert.deepEqual(scopeOf(r(2)), { word: 'none', known: true });
    assert.deepEqual(scopeOf(r(3)), { word: 'content', known: true });
    assert.deepEqual(scopeOf(r(4)), { word: 'all', known: true });
    assert.equal(scopeOf(r(null)).word, 'none', 'null is the page\'s "不屏蔽任何达人"');
    assert.match(scopeOf(r(null)).note, /reads null as 不屏蔽任何达人|reads as 不屏蔽任何达人|open_status is null/);
    for (const [v, word] of [[0, '(open_status 0)'], [9, '(open_status 9)'], ['2', '(open_status is a string)'], [2.5, '(open_status is a number)'], [undefined, '(open_status is missing)']]) {
        assert.deepEqual(scopeOf(r(v)), { word, known: false }, String(v));
    }
    assert.equal(scopeOf({ openStatus: 'constructor', openStatusKind: 'a string' }).known, false);
    // the other promotion commands are not affected by an odd value: a close of such a row is offered as ever
    assert.equal(r('weird').status, 2);
});

test('answers: is_success true is acknowledgement; false is a failure of every target the request named (the read-back can contradict it); anything else is an anomaly', () => {
    const o = (idsList) => ({ expectedIds: idsList, idKind: 'promotion_id', endpointName: 'risk_kol/operate', contract: { successList: 'unknown', counters: 'unknown' }, knownNotices: [], envelope: { st: 0 } });
    const good = parseAnswer('risk_scope', { is_success: true }, o([promo(1), promo(2)]));
    assert.deepEqual([good.hasExplicitFailure, good.trustworthy, good.anomalies], [false, true, []]);
    const bad = parseAnswer('risk_scope', { is_success: false }, o([promo(1), promo(2)]));
    assert.deepEqual([...bad.failuresById.keys()], [promo(1), promo(2)]);
    assert.match(bad.failuresById.get(promo(1)), /is_success false/);
    for (const data of [{}, { is_success: 'true' }, { is_success: 1 }, { is_success: null }, undefined]) {
        const a = parseAnswer('risk_scope', data, o([promo(1)]));
        assert.match(a.anomalies.join('|'), /data\.is_success is missing or not true \/ false/, JSON.stringify(data));
        assert.equal(a.trustworthy, false);
    }
    assert.equal(parseAnswer('risk_scope', { is_success: true, error_list: [{ x: 1 }] }, o([promo(1)])).anomalies.some((m) => /error_list.*no evidence/.test(m)), true);
    assert.equal(parseAnswer('risk_scope', { is_success: true }, { ...o([promo(1)]), envelope: { st: 2001 } }).anomalies.some((m) => /st is 2001/.test(m)), true);
});

// ---------------------------------------------------------------------------------------------------------------------
// The command

test('preview of one product: ONE read, no write, the request a run would send is the row switch\'s (GET, its query), the state is a scope word, exit 0', async () => {
    const p = makePlatform({ rows: [scopeRow(1, 1), scopeRow(2, 2)] });
    const r = closed(await go(['--id', pid(1), '--to', 'all'], p));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(p.log, [LIST]);
    const res = r.json();
    assert.equal(res.executed, false);
    assert.equal(res.overall, 'PREVIEW_ONLY');
    assert.equal(res.platformWrites, 0);
    assert.deepEqual(res.items.map((it) => [it.targetKind, it.targetId, it.outcome, it.currentValue, it.desiredValue]), [['product_id', pid(1), 'PREVIEW', 'price', 'all']]);
    assert.match(res.items[0].detail, /promotion 2000000000000000001, status 2 \(推广中\), shielded creators: price \(仅破价风险达人\) -> all \(破价风险达人\+低内容质量达人\)\. The page's follow-up \(a commission decision, maybe its 按推荐设置佣金 dialog\) is not sent by this command/);
    assert.deepEqual(res.request, { method: 'GET', path: '/pc/api/risk_kol/operate', query: { product_id: pid(1), promotion_id: promo(1), open_status: '4' } });
    assert.equal(res.request.body, undefined);
    assert.deepEqual(res.restore, []);
    assert.equal(res.restoreAgreements, undefined);
    assert.match(res.note, /request: what a run with --execute would send/);
    assert.doesNotMatch(r.err, /no identity check was requested/);
    assert.equal(writes(p).length, 0);
    assert.equal(openOf(p, 1), 1, 'nothing changed');
});

test('preview of several products: the batch action\'s request — product_id 0, promotion_id 0, the JSON list in the order of the products asked; the limit is the page\'s 20', async () => {
    const p = makePlatform({ rows: [scopeRow(1, 1), scopeRow(2, 3), scopeRow(3, 4)] });
    const r = closed(await go(['--id', ids(3, 1, 2), '--to', 'none'], p));
    const q = r.json().request.query;
    assert.deepEqual(Object.keys(q), ['product_id', 'promotion_id', 'open_status', 'operate_list_str']);
    assert.deepEqual([q.product_id, q.promotion_id, q.open_status], ['0', '0', '2']);
    assert.deepEqual(JSON.parse(q.operate_list_str), [pid(3), pid(1), pid(2)].map((x) => ({ product_id: x, promotion_id: promo(Number(BigInt(x) - 1000000000000000000n)) })));
    assert.deepEqual(r.json().items.map((it) => [it.currentValue, it.desiredValue]), [['all', 'none'], ['price', 'none'], ['content', 'none']]);
    // 20 products are one request; 21 are a usage error before anything is made
    const twenty = Array.from({ length: 20 }, (_, i) => scopeRow(i + 1, 1));
    const t = closed(await go(['--id', ids(...twenty.map((_, i) => i + 1)), '--to', 'all'], makePlatform({ rows: twenty })));
    assert.equal(JSON.parse(t.json().request.query.operate_list_str).length, 20);
    usage(await go(['--id', ids(...Array.from({ length: 21 }, (_, i) => i + 1)), '--to', 'all'], makePlatform()));
});

test('write of several: identity first, the rows, the conflict re-read, ONE GET, the read-back — VERIFIED_SUCCESS; the way back is one agreement per value', async () => {
    const p = makePlatform({ rows: [scopeRow(1, 1), scopeRow(2, 3), scopeRow(3, 1)] });
    const r = closed(await go(['--id', ids(1, 2, 3), '--to', 'none', '--execute', '--expect-shop-id', SHOP], p));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(p.log, ['GET /index/getUser', LIST, LIST, WRITE, LIST]);
    assert.equal(p.writes.length, 1);
    assert.equal(p.writes[0].method, 'GET');
    assert.equal(p.writes[0].body, null);
    assert.deepEqual(p.writes[0].query, { product_id: '0', promotion_id: '0', open_status: '2', operate_list_str: JSON.stringify([1, 2, 3].map((n) => ({ product_id: pid(n), promotion_id: promo(n) }))) });
    const res = r.json();
    assert.equal(res.overall, 'VERIFIED');
    assert.equal(res.platformWrites, 1);
    assert.deepEqual(res.items.map((it) => [it.outcome, it.observedValue]), [['VERIFIED_SUCCESS', 'none'], ['VERIFIED_SUCCESS', 'none'], ['VERIFIED_SUCCESS', 'none']]);
    assert.deepEqual([1, 2, 3].map((n) => openOf(p, n)), [2, 2, 2]);
    assert.deepEqual(res.restore, [{ targetId: pid(1), to: 'price', from: 'none' }, { targetId: pid(2), to: 'content', from: 'none' }, { targetId: pid(3), to: 'price', from: 'none' }]);
    assert.deepEqual(res.restoreAgreements, [
        { targets: [{ id: pid(1), to: 'price', from: 'none' }, { id: pid(3), to: 'price', from: 'none' }] },
        { targets: [{ id: pid(2), to: 'content', from: 'none' }] },
    ]);
    assert.equal(res.transport.identity.verdict, 'MATCH');
    assert.deepEqual(r.ledger.map((l) => l.purpose), ['identity-precheck', 'request', 'request', 'write', 'request']);
    assert.match(res.followUp, /this command sends no decision request and changes no commission/);
    // the plain restore list is not an agreement; each agreement of the result is, and puts its products back
    usage(await go(['--agreement', tmpFile({ targets: res.restore }), '--execute'], makePlatform()));
    for (const agreement of res.restoreAgreements) {
        const back = closed(await go(['--agreement', tmpFile(agreement), '--execute'], p));
        assert.equal(back.code, 0, back.err);
        for (const t of agreement.targets) assert.equal(item(back, t.id).outcome, 'VERIFIED_SUCCESS');
    }
    assert.deepEqual([1, 2, 3].map((n) => openOf(p, n)), [1, 3, 1], 'every product is back at the setting it read before');
});

test('write of one product: the single form of the request — exactly product_id, promotion_id, open_status', async () => {
    const p = makePlatform({ rows: [scopeRow(1, 2)] });
    const r = closed(await go(['--id', pid(1), '--to', 'content', '--execute'], p));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(p.writes[0].query, { product_id: pid(1), promotion_id: promo(1), open_status: '3' });
    assert.equal(item(r, pid(1)).outcome, 'VERIFIED_SUCCESS');
    assert.equal(openOf(p, 1), 3);
    assert.match(r.err, /note: no identity check was requested for this write \(--expect-shop-id/);
    assert.deepEqual(r.json().restore, [{ targetId: pid(1), to: 'none', from: 'content' }]);
});

test('a row that already reads the scope needs no change — NO_CHANGE_NEEDED, no request; null reads as none; an unknown value is blocked, whatever is asked', async () => {
    const p = makePlatform({ rows: [scopeRow(1, 2), scopeRow(2, null), scopeRow(3, 9), scopeRow(4, '2'), scopeRow(5, 0), scopeRow(6, 1)] });
    const none = closed(await go(['--id', ids(1, 2), '--to', 'none', '--execute'], p));
    assert.equal(none.code, 0, none.err);
    assert.deepEqual(none.json().items.map((it) => it.outcome), ['NO_CHANGE_NEEDED', 'NO_CHANGE_NEEDED']);
    assert.equal(none.json().overall, 'NO_CHANGE');
    assert.equal(none.json().request, undefined);
    assert.deepEqual(p.log, [LIST]);
    const q = makePlatform({ rows: [scopeRow(1, 2), scopeRow(2, null), scopeRow(3, 9), scopeRow(4, '2'), scopeRow(5, 0), scopeRow(6, 1)] });
    const r = closed(await go(['--id', ids(1, 2, 3, 4, 5, 6), '--to', 'price', '--execute'], q));
    assert.equal(r.code, 1);
    assert.deepEqual(r.json().items.map((it) => it.outcome), ['VERIFIED_SUCCESS', 'VERIFIED_SUCCESS', 'FAILED', 'FAILED', 'FAILED', 'NO_CHANGE_NEEDED']);
    assert.deepEqual(JSON.parse(q.writes[0].query.operate_list_str).map((x) => x.product_id), [pid(1), pid(2)], 'only the rows the page offers a switch for are in the request');
    assert.match(item(r, pid(3)).detail, /^blocked — the row's open_status is not one the page knows \(open_status 9\): the page shows 未知状态 for it and offers no switch; nothing is sent for it/);
    assert.match(item(r, pid(4)).detail, /\(open_status is a string\)|open_status is a string/);
    assert.match(item(r, pid(5)).detail, /open_status 0/);
    assert.equal(item(r, pid(3)).notSent, true);
    assert.equal(r.json().overall, 'PARTIAL');
    assert.equal(openOf(q, 3), 9, 'a blocked row is untouched');
    assert.equal(item(r, pid(2)).currentValue, 'none');
    // the restore of a null row is "none": it reads 2 afterwards, the same reading
    assert.deepEqual(r.json().restore.map((x) => [x.targetId, x.to]), [[pid(1), 'none'], [pid(2), 'none']]);
});

test('answers of every kind — refused, lost, empty, acknowledged-but-not-applied, is_success false, no is_success, wall, login, refused to start, st, unknown part — one GET, never a kinder outcome than the evidence', async () => {
    const rows = () => [scopeRow(1, 1)];
    const only = (mode) => makePlatform({ rows: rows(), write: mode });
    const argv = ['--id', pid(1), '--to', 'all', '--execute'];
    let r = closed(await go(argv, only('refuse')));
    assert.equal(r.code, 1);
    assert.equal(item(r, pid(1)).outcome, 'FAILED');
    assert.match(item(r, pid(1)).detail, /the platform refused this write and said why: code 2001 — 商品佣金设置失败 <digits>/);
    assert.match(item(r, pid(1)).detail, /A later read confirms the value did not change/);
    const lost = only('lost');
    r = closed(await go(argv, lost));
    assert.equal(item(r, pid(1)).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(r.err, /OUTCOME_UNKNOWN/);
    assert.equal(writes(lost).length, 1);
    r = closed(await go(argv, only('empty')));
    assert.equal(item(r, pid(1)).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(item(r, pid(1)).detail, /the answer is not JSON \(HTTP 200, 0 bytes\)/);
    r = closed(await go(argv, only('ignored')));
    assert.equal(item(r, pid(1)).outcome, 'ACCEPTED_UNVERIFIED', 'is_success true and nothing applied: not a success');
    assert.match(item(r, pid(1)).detail, /a later read still shows the previous value/);
    const denied = only('partial');
    r = closed(await go(argv, denied));
    assert.equal(item(r, pid(1)).outcome, 'FAILED');
    assert.match(item(r, pid(1)).detail, /is_success false/);
    assert.match(item(r, pid(1)).detail, /A later read confirms the value did not change/);
    assert.equal(openOf(denied, 1), 1);
    // is_success false yet the row reads the requested scope: a contradiction, not a failure and not a success
    const odd = makePlatform({ rows: rows(), write: 'partial', afterWrite: (st) => { st.rows[0].open_status = 4; } });
    r = closed(await go(argv, odd));
    assert.equal(item(r, pid(1)).outcome, 'INDETERMINATE');
    assert.match(item(r, pid(1)).detail, /the answer and the object disagree|The refusal and the object disagree/);
    const nocount = only('nocount');
    r = closed(await go(argv, nocount));
    assert.match(r.json().anomalies.join(' | '), /data\.is_success is missing or not true \/ false/);
    assert.equal(item(r, pid(1)).outcome, 'OBSERVED_DESIRED_STATE', 'the answer said nothing usable; the read-back shows the request applied');
    const wall = only('wall');
    r = closed(await go(argv, wall));
    assert.equal(r.code, 76);
    assert.equal(r.json().stop.requestSent, true);
    assert.equal(wall.log.at(-1), WRITE, 'no read after the wall');
    const login = only('login');
    r = closed(await go(argv, login));
    assert.equal(r.code, 77);
    assert.equal(login.log.at(-1), WRITE);
    r = closed(await go(argv, only('unsent')));
    assert.equal(item(r, pid(1)).outcome, 'FAILED');
    assert.equal(item(r, pid(1)).notSent, true);
    assert.equal(r.json().platformWrites, 0);
    for (const [mode, re] of [['st', /the answer's st is 2001, not 0/], ['strange', /carries "error_list", which this command has no evidence how to read/]]) {
        const q = only(mode);
        r = closed(await go(argv, q));
        assert.match(r.json().anomalies.join(' | '), re, mode);
        assert.equal(item(r, pid(1)).outcome, 'OBSERVED_DESIRED_STATE', mode);
        assert.equal(writes(q).length, 1, mode);
    }
});

test('a change that moves something else is reported — the commission that changed with the scope is CHANGED_WITH_SIDE_EFFECT, nothing is rolled back', async () => {
    const p = makePlatform({ rows: [scopeRow(1, 2)], afterWrite: (st) => { st.rows[0].cos_ratio = 41; st.rows[0].cos_info.cos_ratio = 41; } });
    const r = closed(await go(['--id', pid(1), '--to', 'price', '--execute'], p));
    assert.equal(item(r, pid(1)).outcome, 'CHANGED_WITH_SIDE_EFFECT');
    assert.match(item(r, pid(1)).detail, /ALSO changed 1 field\(s\).*cosRatio: 22 -> 41/);
    assert.equal(r.code, 1);
    assert.equal(openOf(p, 1), 1);
});

test('the row is read again just before the send — one that moved (someone else set another scope) is STATE_CONFLICT and is not written; a wall there is exit 76 with the write NOT sent', async () => {
    let n = 0;
    const moving = makePlatform({ rows: [scopeRow(1, 1)], override: (payload, st) => { if (payload.url.includes('getDeliveredProductList') && (n += 1) === 2) st.rows[0].open_status = 3; return undefined; } });
    const a = closed(await go(['--id', pid(1), '--to', 'all', '--execute'], moving));
    assert.equal(item(a, pid(1)).outcome, 'STATE_CONFLICT');
    assert.match(item(a, pid(1)).detail, /the target moved between the first read and the write \(was price, now content\); nothing was sent/);
    assert.equal(moving.writes.length, 0);
    assert.equal(a.json().platformWrites, 0);
    // it is set to the very value asked for meanwhile: the pre-send read shows no action to take
    let m = 0;
    const done = makePlatform({ rows: [scopeRow(1, 1)], override: (payload, st) => { if (payload.url.includes('getDeliveredProductList') && (m += 1) === 2) st.rows[0].open_status = 4; return undefined; } });
    const b = closed(await go(['--id', pid(1), '--to', 'all', '--execute'], done));
    assert.notEqual(item(b, pid(1)).outcome, 'VERIFIED_SUCCESS', 'nothing this run sent produced it');
    assert.equal(done.writes.length, 0);
    let w = 0;
    const wall = makePlatform({ rows: [scopeRow(1, 1)], override: (payload) => { if (payload.url.includes('getDeliveredProductList') && (w += 1) === 2) return rawAnswer(payload, {}, { status: 429 }); return undefined; } });
    const c = closed(await go(['--id', pid(1), '--to', 'all', '--execute'], wall));
    assert.equal(c.code, 76);
    assert.equal(c.json().stop.requestSent, false);
    assert.equal(wall.writes.length, 0);
});

test('a written agreement — "from" is the approved current word, a compare-and-set: it holds and the target is written; it no longer holds and nothing is sent', async () => {
    const p = makePlatform({ rows: [scopeRow(1, 1), scopeRow(2, 3)] });
    const file = tmpFile({ targets: [{ id: pid(1), to: 'all', from: 'price' }, { id: pid(2), to: 'all', from: 'none' }] });
    const r = closed(await go(['--agreement', file, '--execute'], p));
    assert.equal(r.code, 1);
    assert.equal(item(r, pid(1)).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r, pid(2)).outcome, 'STATE_CONFLICT');
    assert.match(item(r, pid(2)).detail, /the approved baseline was none, but this target currently reads content/);
    assert.deepEqual(p.writes[0].query, { product_id: pid(1), promotion_id: promo(1), open_status: '4' }, 'only the agreed, still-matching target was in the request (one product: the single form)');
    assert.equal(openOf(p, 2), 3);
    // --from on the command line, for every id
    const q = makePlatform({ rows: [scopeRow(1, 1)] });
    const f = closed(await go(['--id', pid(1), '--to', 'all', '--from', 'content', '--execute'], q));
    assert.equal(item(f, pid(1)).outcome, 'STATE_CONFLICT');
    assert.equal(q.writes.length, 0);
});

test('targets that need different scopes need one run each — a usage error naming the split, before anything is made', async () => {
    const file = tmpFile({ targets: [{ id: pid(1), to: 'all' }, { id: pid(2), to: 'all' }, { id: pid(3), to: 'none' }] });
    const r = usage(await go(['--agreement', file, '--execute'], makePlatform()));
    assert.match(r.err, /the targets ask for 2 different scopes \(all for 2 targets, none for 1 target\): one run sends one request that sets one scope/);
});

test('usage errors come before anything is made or sent', async () => {
    const good = tmpFile({ targets: [{ id: pid(1), to: 'all' }] });
    const cases = [
        [['--id', 'abc', '--to', 'all'], /is not an id/], [['--id', pid(1)], /--to is required/], [['--to', 'all'], /--id \(product ids/],
        [['--id', pid(1), '--to', 'ALL'], /must be one of price, content, all, none/], [['--id', pid(1), '--to', '4'], /must be one of price, content, all, none/],
        [['--id', pid(1), '--to', 'constructor'], /must be one of/], [['--id', pid(1), '--to', '__proto__'], /must be one of/], [['--id', pid(1), '--to', ''], /must be one of/],
        [['--id', pid(1), '--to', 'all,none'], /must be one of/], [['--id', pid(1), '--to', 'all', '--from', 'x'], /from: must be one of/], [['--id', pid(1), '--to', 'all', '--from', '2'], /from: must be one of/],
        [['--id', `${pid(1)},${pid(1)}`, '--to', 'all'], /names the same id twice/], [['--id', '0123', '--to', 'all'], /no leading zeros/],
        [['--id', pid(1), '--to', 'all', '--agreement', good], /not both/], [['--agreement', '/nonexistent/agreement.json'], /cannot read --agreement/],
        [['--agreement', tmpFile({ targets: [{ id: pid(1), to: 'loud' }] })], /must be one of/], [['--agreement', tmpFile({ targets: [{ id: pid(1), to: 4 }] })], /must be one of/],
        [['--agreement', tmpFile({ targets: [{ id: pid(1), to: 'all', from: 'x' }] })], /from: must be one of/],
        [['--id', pid(1), '--to', 'all', '--transport', 'http'], /--transport http is not available for this write command/],
        [['--id', pid(1), '--to', 'all', '--session-file', '/x/y.json'], /applies to --transport http only/],
        [['--id', pid(1), '--to', 'all', '--expect-shop-id', 'abc'], /shop|expect/i], [['--id', pid(1), '--to', 'all', '--bogus'], /unknown|unexpected|--bogus/i],
        [['--id', pid(1), '--to', 'all', '--ad-to', '3'], /unknown|unexpected|--ad-to/i],
        [['--id', pid(1), '--to', 'all', '--out', '/nonexistent-dir-of-dy/x.json'], /--out .*does not exist|directory does not exist/],
    ];
    for (const [argv, re] of cases) {
        const r = usage(await go(argv, makePlatform()));
        assert.match(r.err, re, argv.join(' '));
    }
    const h = closed(await go(['--help'], makePlatform()), 0);
    assert.match(h.out.split('\n')[0], /^dy buyin promotion-risk-shield — .* \(WRITE: a preview unless --execute\)$/);
    assert.match(h.out, /The request is a GET that changes state/);
    assert.match(h.out, /`restoreAgreements`/);
    assert.match(h.out, /does NOT send that request and\nchanges no commission/);
    assert.match(h.out, /Not verified: the request itself, what the platform answers, any open_status but 2/);
    assert.doesNotMatch(h.out, /STAGED|not registered/);
});

test('DY_TRANSPORT never turns the write into an HTTP one; without a stand-in transport the real page transport is used and, with the debugging endpoint closed, the run fails loudly before anything is sent', async () => {
    const p = makePlatform({ rows: [scopeRow(1, 1)] });
    const r = await go(['--id', pid(1), '--to', 'all', '--execute'], p, { env: { DY_TRANSPORT: 'http' }, noHook: true });
    assert.equal(r.code, 1, r.err);
    assert.match(r.err, /CDP_UNREACHABLE/);
    assert.deepEqual(p.log, []);
});

test('another login is exit 79 and NOTHING else is sent; --out writes the result and keeps stdout empty', async () => {
    const p = makePlatform({ rows: [scopeRow(1, 1)], shop: '9100000000000002' });
    const r = closed(await go(['--id', pid(1), '--to', 'all', '--execute', '--expect-shop-id', SHOP], p));
    assert.equal(r.code, 79);
    assert.deepEqual(p.log, ['GET /index/getUser']);
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dy-by-shield-out-')), 'result.json');
    const q = closed(await go(['--id', pid(1), '--to', 'all', '--out', file], makePlatform({ rows: [scopeRow(1, 1)] })));
    assert.equal(q.code, 0, q.err);
    assert.equal(q.out, '');
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).command, 'promotion-risk-shield');
});

test('a changed answer at the read is SCHEMA_MISMATCH (the row contract of the table), nothing is written, the transport is closed', async () => {
    const noKey = scopeRow(1, 1);
    delete noKey.open_status;
    const p = makePlatform({ rows: [noKey] });
    const r = closed(await go(['--id', pid(1), '--to', 'all', '--execute'], p));
    assert.equal(r.code, 1);
    assert.match(r.err, /\[SCHEMA_MISMATCH\]/);
    assert.equal(p.writes.length, 0);
    const empty = makePlatform({ rows: [scopeRow(1, 1)], override: (payload) => (payload.url.includes('getDeliveredProductList') ? rawAnswer(payload, null, { text: '' }) : undefined) });
    const e = closed(await go(['--id', pid(1), '--to', 'all', '--execute'], empty));
    assert.match(e.err, /\[SCHEMA_MISMATCH\]/);
    assert.equal(empty.log.length, 1, 'one request, no retry');
});

test('the restore helper: one agreement per value to go back to, in the order the values first appear; nothing to restore is no agreement', () => {
    assert.deepEqual(restoreAgreements([]), []);
    assert.deepEqual(restoreAgreements([{ targetId: '1', to: 'a', from: 'z' }, { targetId: '2', to: 'b', from: 'z' }, { targetId: '3', to: 'a', from: 'z' }]), [
        { targets: [{ id: '1', to: 'a', from: 'z' }, { id: '3', to: 'a', from: 'z' }] }, { targets: [{ id: '2', to: 'b', from: 'z' }] },
    ]);
    assert.deepEqual(restoreAgreements([{ targetId: '1', to: 'a', from: 'y' }, { targetId: '2', to: 'a', from: 'z' }]).length, 2, 'the value written is part of the key too');
});

test('an odd open_status does not break the other promotion commands: a close of such a row is previewed as ever', async () => {
    const p = makePlatform({ rows: [scopeRow(1, 'weird')] });
    const r = closed(await run('promotion-close', closeCmd, ['--id', pid(1)], p));
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r, pid(1)).blocked, false);
});
