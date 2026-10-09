import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as cosRatio from '../src/commands/buyin/promotion-cos-ratio.mjs';
import * as closeCmd from '../src/commands/buyin/promotion-close.mjs';
import * as openCmd from '../src/commands/buyin/promotion-open.mjs';
import * as recoverCmd from '../src/commands/buyin/promotion-recover.mjs';
import * as deleteCmd from '../src/commands/buyin/promotion-delete.mjs';
import * as createCmd from '../src/commands/buyin/promotion-create.mjs';
import * as strategyCreateCmd from '../src/commands/buyin/promotion-strategy-create.mjs';
import {
    batchDeleteRequest, closeRequest, commissionOf, deleteRequest, editAllRequest, openOneRequest, openRequest, parseAnswer, parseStateText, promotionCreateRequest,
    readPromotionRows, recoverRequest, stateOf, stateText, strategyCreateRequest,
} from '../src/commands/buyin/promotion-write-common.mjs';
import { SITES } from '../src/sites.mjs';
import { SHOP, dualRow, held, item, makePlatform, nOf, noStrategyRow, pid, promo, rawAnswer, rawEnvelope, row, run, strat } from './buyin-write-harness.mjs';

// The 百应 promotion writes (src/commands/buyin/promotion-*.mjs: cos-ratio, close, open, recover, delete, create, strategy-create), driven through the real dispatch (main) and the REAL page transport
// over a fake debugging connection (test/buyin-write-harness.mjs). Nothing here reaches a network or a browser. The requests are what the page's
// own front-end code builds (evidence grade B, see each command's header); the fake platform answers only shapes the page's code or a capture shows.
// Every run asserts that the transports it made were all closed, and a usage error asserts that none was made.

const CMD = {
    'promotion-cos-ratio': cosRatio, 'promotion-close': closeCmd, 'promotion-open': openCmd, 'promotion-recover': recoverCmd, 'promotion-delete': deleteCmd,
    'promotion-create': createCmd, 'promotion-strategy-create': strategyCreateCmd,
};
const go = (name, argv, platform, opts) => run(name, CMD[name], argv, platform, opts);
/** Every run must have closed every transport it made (a leak would leave a debugging connection open). */
const closed = (r, made = 1) => { assert.equal(r.made, made, 'transports made'); assert.equal(r.closed, made, 'transports closed'); return r; };
const usage = (r) => { assert.equal(r.code, 2, r.err); assert.equal(r.made, 0, 'a usage error makes no transport'); assert.deepEqual(r.platform.log, [], 'and sends nothing'); return r; };
const tmpFile = (obj, name = 'agreement.json') => { const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dy-by-agreement-')), name); fs.writeFileSync(f, typeof obj === 'string' ? obj : JSON.stringify(obj)); return f; };
const ids = (...ns) => ns.map(pid).join(',');
const posts = (platform) => platform.log.filter((l) => l.startsWith('POST'));
const reads = (platform) => platform.log.filter((l) => l.startsWith('GET /pc/api/promotion/getDeliveredProductList'));
const noBusinessText = (r) => assert.doesNotMatch(r.out + r.err, /测试商品|example\.invalid|测试类目/, 'no title, cover or category in what a write prints');

// ---------------------------------------------------------------------------------------------------------------------
// The fixture tells its fields apart

test('fixture: every field a write reads has its own value (so a reader that swaps two of them is caught)', () => {
    const r = row(1);
    const distinct = [r.promotion_id, r.product_id, r.strategy_id, r.strategy_info.all_strategy_id === r.strategy_id ? 'same-as-strategy' : 'x'];
    assert.equal(new Set([r.promotion_id, r.product_id, r.strategy_id]).size, 3);
    assert.equal(distinct[3], 'same-as-strategy', 'the page\'s row carries the all-creator strategy id twice, with one value');
    const numbers = [r.cos_ratio, r.cos_ratio_low, r.cos_ratio_up, Number(r.cos_ratio_sug), r.status, r.price, r.origin_price, r.seven_day_gmv];
    assert.equal(new Set(numbers).size, numbers.length, 'commission, its range, the suggestion, status and money columns differ');
    assert.notEqual(row(1).cos_ratio, row(2).cos_ratio);
    // the flag truth table needs rows whose two close flags differ: is_next_day_close and is_one_day_close are separate fields
    assert.deepEqual([row(1).is_next_day_close, row(1).is_one_day_close], [false, false]);
});

// ---------------------------------------------------------------------------------------------------------------------
// The requests, built from the page's own code (fidelity)

test('requests: each write is what the page\'s client builds — POST, application/json exactly, and exactly these bodies', () => {
    const edit = editAllRequest([strat(1), strat(2)], 25);
    assert.equal(edit.method, 'POST');
    assert.equal(edit.url, `${SITES.buyin.origin}/pc/api/strategy/edit_all`);
    assert.deepEqual(edit.headers, [['Content-Type', 'application/json']], 'no charset: the page sends application/json');
    assert.equal(edit.body, '{"strategy_ids":["3000000000000000001","3000000000000000002"],"cos_ratio":25,"cos_ratio_info":{"cos_ratio_type":1,"cos_ratio":25,"ladder_cos_ratio":0}}');
    assert.equal(edit.bodyType, 'json');
    const close = closeRequest([promo(1)]);
    assert.equal(close.url, `${SITES.buyin.origin}/pc/api/promotion/batch_close`);
    assert.equal(close.body, '{"promotion_ids":["2000000000000000001"]}');
    const open = openRequest([promo(1), promo(2)]);
    assert.equal(open.url, `${SITES.buyin.origin}/pc/api/promotion/batch_open`);
    assert.equal(open.body, '{"promotion_ids":["2000000000000000001","2000000000000000002"]}');
    const recover = recoverRequest(promo(3));
    assert.equal(recover.url, `${SITES.buyin.origin}/pc/api/promotion/recover`);
    assert.equal(recover.body, '{"promotion_id":"2000000000000000003"}', 'one promotion, a text — not a list');
    for (const req of [close, open, recover]) {
        assert.equal(req.method, 'POST');
        assert.deepEqual(req.headers, [['Content-Type', 'application/json']]);
        assert.equal(new URL(req.url).search, '', 'no query: what the page SDK adds (a_bogus, verifyFp, fp) is not ours');
    }
});

test('the commission is a whole number from 1 to 50, as the page\'s modal checks it', () => {
    for (const ok of ['1', 7, '50', ' 12 ']) assert.equal(commissionOf(ok, 'x'), Number(String(ok).trim()));
    for (const bad of ['0', '51', '12.5', '1e1', '', ' ', '-3', '007', 'abc', true, null, undefined, 12.5, 0, 51, '５']) {
        assert.throws(() => commissionOf(bad, 'x'), (e) => e.exitCode === 2, String(bad));
    }
});

// ---------------------------------------------------------------------------------------------------------------------
// promotion-cos-ratio

test('cos-ratio preview: ONE read (the table filtered by the product ids), no write, the request a run would send, exit 0', async () => {
    const p = makePlatform();
    const r = closed(await go('promotion-cos-ratio', ['--id', ids(1, 2), '--to', '25'], p));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(p.log, ['GET /pc/api/promotion/getDeliveredProductList']);
    assert.equal(p.reads[0].product_info, ids(1, 2));
    assert.equal(p.reads[0].pageSize, '20');
    assert.equal(p.reads[0].page_size, '20');
    assert.equal(p.reads[0].status, '0');
    const res = r.json();
    assert.equal(res.executed, false);
    assert.equal(res.overall, 'PREVIEW_ONLY');
    assert.equal(res.platformWrites, 0);
    assert.deepEqual(res.items.map((it) => [it.targetKind, it.targetId, it.outcome, it.currentValue, it.desiredValue]), [
        ['product_id', pid(1), 'PREVIEW', '22', '25'], ['product_id', pid(2), 'PREVIEW', '23', '25'],
    ]);
    assert.match(res.items[0].detail, /strategy 3000000000000000001, status 2 \(推广中\), fixed commission 22 -> 25\. An increase takes effect at once/);
    assert.deepEqual(res.request, {
        method: 'POST', path: '/pc/api/strategy/edit_all',
        body: { strategy_ids: [strat(1), strat(2)], cos_ratio: 25, cos_ratio_info: { cos_ratio_type: 1, cos_ratio: 25, ladder_cos_ratio: 0 } },
    });
    assert.match(res.note, /request: what a run with --execute would send/);
    assert.deepEqual(res.restore, []);
    assert.deepEqual(res.lookup, { via: 'GET /pc/api/promotion/getDeliveredProductList (product_info)', asked: 2, rowsAnswered: 2, otherRowsIgnored: 0 });
    assert.equal(res.request.headers, undefined, 'no header or cookie in the result');
    assert.doesNotMatch(r.err, /no identity check was requested/, 'a preview says nothing about identity');
    noBusinessText(r);
});

test('cos-ratio write: identity first, the rows, the conflict re-read, ONE write of the page\'s body, the read-back — VERIFIED_SUCCESS with its way back', async () => {
    const good = makePlatform();
    const ok = closed(await go('promotion-cos-ratio', ['--id', pid(1), '--to', '25', '--from', '22', '--execute', '--expect-shop-id', SHOP], good));
    assert.equal(ok.code, 0, ok.err);
    assert.deepEqual(good.log, [
        'GET /index/getUser', 'GET /pc/api/promotion/getDeliveredProductList', 'GET /pc/api/promotion/getDeliveredProductList',
        'POST /pc/api/strategy/edit_all', 'GET /pc/api/promotion/getDeliveredProductList',
    ]);
    assert.equal(good.writes.length, 1);
    assert.deepEqual(good.writes[0].body, { strategy_ids: [strat(1)], cos_ratio: 25, cos_ratio_info: { cos_ratio_type: 1, cos_ratio: 25, ladder_cos_ratio: 0 } });
    assert.deepEqual(good.writes[0].headers, [['Content-Type', 'application/json']]);
    assert.equal(held(good, pid(1)).cos_ratio, 25);
    const res = ok.json();
    assert.equal(res.overall, 'VERIFIED');
    assert.equal(res.platformWrites, 1);
    assert.equal(item(ok, pid(1)).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(ok, pid(1)).observedValue, 25);
    assert.deepEqual(res.restore, [{ targetId: pid(1), to: '22', from: '25' }]);
    assert.equal(res.transport.identity.verdict, 'MATCH');
    assert.equal(res.transport.platformRequests, 5);
    assert.deepEqual(ok.ledger.map((l) => [l.method, l.purpose]), [['GET', 'identity-precheck'], ['GET', 'request'], ['GET', 'request'], ['POST', 'write'], ['GET', 'request']],
        'the ledger tells the write from the reads');
    assert.doesNotMatch(ok.err, /no identity check was requested/);
    assert.match(res.note, /request: what was sent/);
    noBusinessText(ok);
});

test('cos-ratio: another login is exit 79 and NOTHING else is sent — not the read, not the write', async () => {
    const p = makePlatform({ shop: '9100000000000002' });
    const r = closed(await go('promotion-cos-ratio', ['--id', pid(1), '--to', '25', '--execute', '--expect-shop-id', SHOP], p));
    assert.equal(r.code, 79);
    assert.deepEqual(p.log, ['GET /index/getUser']);
    assert.equal(p.writes.length, 0);
    assert.doesNotMatch(r.out + r.err, new RegExp(`${SHOP}|9100000000000002`), 'no account id reaches the terminal');
});

test('cos-ratio: without --expect-* a real write says so once and still goes out (the tool adds no gate); an expectation the site cannot check is said too', async () => {
    const p = makePlatform();
    const r = closed(await go('promotion-cos-ratio', ['--id', pid(1), '--to', '25', '--execute'], p));
    assert.equal(r.code, 0, r.err);
    assert.match(r.err, /no identity check was requested for this write/);
    assert.equal(r.json().transport.identity.verdict, 'NOT_CHECKED');
    const q = makePlatform();
    const left = closed(await go('promotion-cos-ratio', ['--id', pid(1), '--to', '25', '--execute'], q, { env: { DY_EXPECT_AAVID: '9300000000000001' } }));
    assert.match(left.err, /DY_EXPECT_AAVID is set but buyin cannot check it/);
    assert.match(left.err, /an identity expectation was given, but no identity check of it ran for this write/);
    assert.equal(left.json().transport.identity.verdict, 'NOT_CHECKED');
});

test('cos-ratio: the approved current value no longer holds — STATE_CONFLICT, neither a re-read nor the write is sent; a preview shows it and still exits 0', async () => {
    const p = makePlatform();
    const r = closed(await go('promotion-cos-ratio', ['--id', pid(1), '--to', '25', '--from', '9', '--execute'], p));
    assert.equal(r.code, 1);
    assert.equal(item(r, pid(1)).outcome, 'STATE_CONFLICT');
    assert.match(item(r, pid(1)).detail, /approved baseline was 9, but this target currently reads 22/);
    assert.deepEqual(p.log, ['GET /pc/api/promotion/getDeliveredProductList']);
    assert.equal(r.json().overall, 'REFUSED');
    const q = makePlatform();
    const pre = closed(await go('promotion-cos-ratio', ['--id', pid(1), '--to', '25', '--from', '9'], q));
    assert.equal(pre.code, 0, pre.err);
    assert.equal(item(pre, pid(1)).outcome, 'STATE_CONFLICT');
    assert.match(item(pre, pid(1)).detail, /a run with --execute would not send it/);
    assert.match(pre.err, /\[PREVIEW\] 1 target\(s\) would be refused/);
    assert.equal(pre.json().request, undefined, 'nothing would be sent');
    assert.equal(q.writes.length, 0);
});

test('cos-ratio: the row moves between the first read and the re-read just before the write — STATE_CONFLICT, nothing sent', async () => {
    let reads = 0;
    const p = makePlatform({ drift: (state) => { reads += 1; if (reads === 2) state.rows[0].cos_ratio = 30; } });
    const r = closed(await go('promotion-cos-ratio', ['--id', pid(1), '--to', '25', '--from', '22', '--execute'], p));
    assert.equal(r.code, 1);
    assert.equal(item(r, pid(1)).outcome, 'STATE_CONFLICT');
    assert.match(item(r, pid(1)).detail, /state changed after approval \(approved 22, now 30\)/);
    assert.equal(p.writes.length, 0);
    assert.equal(r.json().platformWrites, 0);
});

test('cos-ratio: the platform refuses — FAILED with its own words (the shop id it repeats is masked), ONE write, the read-back confirms nothing moved', async () => {
    const p = makePlatform({ write: 'refuse' });
    const r = closed(await go('promotion-cos-ratio', ['--id', pid(1), '--to', '25', '--execute'], p));
    assert.equal(r.code, 1);
    assert.equal(item(r, pid(1)).outcome, 'FAILED');
    assert.match(item(r, pid(1)).detail, /the platform refused this write and said why: code 2001 — 商品佣金设置失败 <digits>/);
    assert.match(item(r, pid(1)).detail, /A later read confirms the value did not change/);
    assert.equal(posts(p).length, 1, 'never retried');
    assert.deepEqual(r.json().restore, []);
    assert.doesNotMatch(r.out + r.err, new RegExp(SHOP));
    assert.equal(held(p, pid(1)).cos_ratio, 22);
});

test('cos-ratio: the answer is lost after the platform applied the write — INDETERMINATE, read back, OBSERVED_DESIRED_STATE (never a success, never re-sent)', async () => {
    const p = makePlatform({ write: 'lost' });
    const r = closed(await go('promotion-cos-ratio', ['--id', pid(1), '--to', '25', '--execute'], p));
    assert.equal(held(p, pid(1)).cos_ratio, 25, 'the fake did apply it');
    assert.equal(r.code, 1);
    assert.equal(item(r, pid(1)).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(r.err, /OUTCOME_UNKNOWN/);
    assert.equal(posts(p).length, 1);
    assert.equal(r.json().platformWrites, 1);
    assert.deepEqual(r.json().restore, [{ targetId: pid(1), to: '22', from: '25' }]);
});

test('cos-ratio: an empty 200 is not an answer — INDETERMINATE, and the read-back only says "observed"', async () => {
    const p = makePlatform({ write: 'empty' });
    const r = closed(await go('promotion-cos-ratio', ['--id', pid(1), '--to', '25', '--execute'], p));
    assert.equal(item(r, pid(1)).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(item(r, pid(1)).detail, /the answer is not JSON \(HTTP 200, 0 bytes\)/);
    assert.equal(r.code, 1);
});

test('cos-ratio: acknowledged but not applied (success_num as asked, the row unchanged) — ACCEPTED_UNVERIFIED, exit 1', async () => {
    const p = makePlatform({ write: 'ignored' });
    const r = closed(await go('promotion-cos-ratio', ['--id', pid(1), '--to', '25', '--execute'], p));
    assert.equal(r.code, 1);
    assert.equal(item(r, pid(1)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(r, pid(1)).detail, /a later read still shows the previous value/);
});

test('cos-ratio: a decrease takes effect at 00:00 the next day — accepted, the read-back still shows the old value: ACCEPTED_UNVERIFIED, and the preview said so', async () => {
    const p = makePlatform({ delayDecrease: true });
    const pre = closed(await go('promotion-cos-ratio', ['--id', ids(1, 2), '--to', '8'], p));
    assert.match(item(pre, pid(1)).detail, /A decrease takes effect at 00:00 the next day \(the page's own text\)/);
    assert.doesNotMatch(item(pre, pid(1)).detail, /increase/);
    const r = closed(await go('promotion-cos-ratio', ['--id', ids(1, 2), '--to', '8', '--execute'], p));
    assert.deepEqual(r.json().items.map((it) => it.outcome), ['ACCEPTED_UNVERIFIED', 'ACCEPTED_UNVERIFIED']);
    assert.match(item(r, pid(1)).detail, /a later read still shows the previous value/);
    assert.equal(r.code, 1);
    assert.equal(r.json().overall, 'UNCERTAIN');
    // an increase is the other direction: at once, and verified
    const up = closed(await go('promotion-cos-ratio', ['--id', pid(1), '--to', '40', '--execute'], makePlatform({ delayDecrease: true })));
    assert.equal(item(up, pid(1)).outcome, 'VERIFIED_SUCCESS');
});

test('cos-ratio: a wall in the write\'s answer — INDETERMINATE, no read-back, exit 76, and the run says the write was sent', async () => {
    const p = makePlatform({ write: 'wall' });
    const r = closed(await go('promotion-cos-ratio', ['--id', pid(1), '--to', '25', '--execute'], p));
    assert.equal(r.code, 76);
    assert.equal(item(r, pid(1)).outcome, 'INDETERMINATE');
    assert.equal(r.json().stop.kind, 'wall');
    assert.equal(r.json().stop.requestSent, true);
    assert.match(r.err, /RISK_CONTROL.*The write was sent/);
    assert.equal(p.log.at(-1), 'POST /pc/api/strategy/edit_all', 'nothing was read after the wall');
});

test('cos-ratio: the platform says the login is gone in the write\'s answer — exit 77, INDETERMINATE, no read-back; a page that refuses to start the request is FAILED and notSent', async () => {
    const p = makePlatform({ write: 'login' });
    const r = closed(await go('promotion-cos-ratio', ['--id', pid(1), '--to', '25', '--execute'], p));
    assert.equal(r.code, 77);
    assert.equal(item(r, pid(1)).outcome, 'INDETERMINATE');
    assert.equal(r.json().stop.kind, 'login');
    assert.equal(r.json().stop.requestSent, true);
    assert.equal(p.log.at(-1), 'POST /pc/api/strategy/edit_all');
    const q = makePlatform({ write: 'unsent' });
    const u = closed(await go('promotion-cos-ratio', ['--id', pid(1), '--to', '25', '--execute'], q));
    assert.equal(u.code, 1);
    assert.equal(item(u, pid(1)).outcome, 'FAILED');
    assert.equal(item(u, pid(1)).notSent, true);
    assert.equal(u.json().platformWrites, 0);
    assert.equal(u.json().summary.wroteToPlatform, false);
    assert.equal(u.ledger.filter((l) => l.purpose === 'write').length, 0, 'a request the page refused to start counts for nothing');
});

test('cos-ratio: success_num one short — the answer names nobody, so EVERY target is INDETERMINATE and the read-back decides per target', async () => {
    const p = makePlatform({ rows: [row(1), row(2), row(3)], write: 'partial' });
    const r = closed(await go('promotion-cos-ratio', ['--id', ids(1, 2, 3), '--to', '25', '--execute'], p));
    assert.equal(r.code, 1);
    assert.deepEqual(r.json().items.map((it) => it.outcome), ['INDETERMINATE', 'OBSERVED_DESIRED_STATE', 'OBSERVED_DESIRED_STATE']);
    assert.match(item(r, pid(1)).detail, /did not attribute to any target/);
    assert.match(item(r, pid(1)).detail, /the write may not have applied/);
    assert.equal(r.json().overall, 'UNCERTAIN');
    assert.match(r.err, /1 of the 3 strategies were not changed and the answer does not say which/);
    assert.equal(posts(p).length, 1);
    assert.deepEqual(r.json().restore.map((x) => x.targetId), [pid(1), pid(2), pid(3)], 'every target may have changed, so every one keeps its way back');
});

test('cos-ratio: answers this command cannot read stay unread — st that is not 0, no success_num, a larger one, a failure-looking part: every target INDETERMINATE, anomaly listed', async () => {
    const cases = [
        ['st', /the answer's st is 2001, not 0/], ['nocount', /data\.success_num is missing/], ['overcount', /larger than the number of strategies asked/],
        ['strange', /carries "error_list", which this command has no evidence how to read/],
    ];
    for (const [mode, re] of cases) {
        const p = makePlatform({ write: mode });
        const r = closed(await go('promotion-cos-ratio', ['--id', pid(1), '--to', '25', '--execute'], p));
        assert.equal(r.code, 1, mode);
        assert.equal(item(r, pid(1)).outcome, 'OBSERVED_DESIRED_STATE', mode);
        assert.match(r.json().anomalies.join(' | '), re, mode);
        assert.match(item(r, pid(1)).detail, /structurally inconsistent|not everything|requested value/, mode);
        assert.equal(posts(p).length, 1, mode);
    }
});

test('cos-ratio: rows the page does not offer the action for are BLOCKED and never sent — status, both close flags, activity, commission type, no commission, no strategy id', async () => {
    const withoutType = row(1); delete withoutType.cos_info.all_cos_ratio_type;
    const noStrategy = row(1); delete noStrategy.strategy_id;
    const cases = [
        ['status 4', row(1, { status: 4 }), /status 4 \(抖店下架\): the page offers this only for 推广中/],
        ['status 6', row(1, { status: 6 }), /status 6 \(平台清退\)/],
        ['pending close', row(1, { is_next_day_close: true }), /a close is pending \(is_next_day_close\)/],
        ['one-day close', row(1, { is_one_day_close: true }), /is_one_day_close is set/],
        ['activity', row(1, { activity_info: { name: 'x' } }), /carries activity_info/],
        ['activity {}', row(1, { activity_info: {} }), /carries activity_info/],
        ['double commission', row(1, { cos_info: { ...row(1).cos_info, all_cos_ratio_type: 3 } }), /commission type is 3, not fixed/],
        ['ladder type', row(1, { cos_info: { ...row(1).cos_info, all_cos_ratio_type: 2 } }), /commission type is 2, not fixed/],
        ['no type', withoutType, /does not say its commission type/],
        ['no commission', row(1, { cos_ratio: -1, cos_info: { ...row(1).cos_info, cos_ratio: -1 } }), /no commission is set on the row/],
        ['no strategy', noStrategy, /the row has no strategy_id/],
        ['two strategy ids', row(1, { strategy_info: { ...row(1).strategy_info, all_strategy_id: strat(99) } }), /strategy_id differs from strategy_info\.all_strategy_id/],
        ['empty strategy ids', row(1, { strategy_id: '', strategy_info: { ...row(1).strategy_info, all_strategy_id: '' } }), /the row has no strategy_id/],
        ['empty strategy_id only', row(1, { strategy_id: '' }), /the row has no strategy_id/],
    ];
    for (const [label, bad, re] of cases) {
        const p = makePlatform({ rows: [bad] });
        const r = closed(await go('promotion-cos-ratio', ['--id', pid(1), '--to', '25'], p));
        assert.equal(r.code, 0, `${label}: ${r.err}`);
        assert.equal(item(r, pid(1)).blocked, true, label);
        assert.match(item(r, pid(1)).detail, re, label);
        assert.match(item(r, pid(1)).detail, /nothing is sent for it/, label);
        assert.equal(r.json().request, undefined, `${label}: nothing would be sent`);
        assert.equal(p.writes.length, 0, label);
    }
    // the two close flags are two fields: each blocks by its own name, and (false, false) / (absent, absent) do not block
    const flags = [[false, false, false], [true, false, true], [false, true, true], [true, true, true]];
    for (const [next, one, blocked] of flags) {
        const p = makePlatform({ rows: [row(1, { is_next_day_close: next, is_one_day_close: one })] });
        const r = closed(await go('promotion-cos-ratio', ['--id', pid(1), '--to', '25'], p));
        assert.equal(item(r, pid(1)).blocked, blocked, `${next}/${one}`);
        if (next) assert.match(item(r, pid(1)).detail, /is_next_day_close/);
        if (one) assert.match(item(r, pid(1)).detail, /is_one_day_close/);
        if (next && !one) assert.doesNotMatch(item(r, pid(1)).detail, /is_one_day_close/);
        if (one && !next) assert.doesNotMatch(item(r, pid(1)).detail, /is_next_day_close/);
    }
    const bare = row(1); delete bare.is_next_day_close; delete bare.is_one_day_close;
    const q = makePlatform({ rows: [bare] });
    const ok = closed(await go('promotion-cos-ratio', ['--id', pid(1), '--to', '25'], q));
    assert.equal(item(ok, pid(1)).blocked, false, 'the flags absent (as on some captured rows) are false, like the page\'s !!undefined');
});

test('cos-ratio: a mixed run writes the offered rows only — the request names their strategies, the others are FAILED notSent, the run is PARTIAL', async () => {
    const p = makePlatform({ rows: [row(1), row(2, { status: 4 }), row(3)] });
    const r = closed(await go('promotion-cos-ratio', ['--id', ids(1, 2, 3), '--to', '25', '--execute'], p));
    assert.equal(r.code, 1);
    assert.deepEqual(p.writes[0].body.strategy_ids, [strat(1), strat(3)]);
    assert.equal(item(r, pid(2)).outcome, 'FAILED');
    assert.equal(item(r, pid(2)).notSent, true);
    assert.match(item(r, pid(2)).detail, /^blocked — status 4 \(抖店下架\): the page offers this only for 推广中 \(status 2\); nothing is sent for it/);
    assert.equal(item(r, pid(1)).outcome, 'VERIFIED_SUCCESS');
    assert.equal(r.json().overall, 'PARTIAL');
    assert.equal(held(p, pid(2)).cos_ratio, 23, 'the blocked one is untouched');
});

test('cos-ratio: a product with no row in the answer is not found and never sent; a product held twice is ambiguous and blocked', async () => {
    const p = makePlatform({ rows: [row(1)] });
    const r = closed(await go('promotion-cos-ratio', ['--id', ids(1, 9), '--to', '25', '--execute'], p));
    assert.equal(item(r, pid(9)).unlocated, true);
    assert.equal(item(r, pid(9)).outcome, 'FAILED');
    assert.equal(item(r, pid(9)).notSent, true);
    assert.match(item(r, pid(9)).detail, /no row for product 1000000000000000009 in the answer/);
    assert.deepEqual(p.writes[0].body.strategy_ids, [strat(1)]);
    const twice = makePlatform({ rows: [row(1), row(1, { promotion_id: promo(11), strategy_id: strat(11) })] });
    const t = closed(await go('promotion-cos-ratio', ['--id', pid(1), '--to', '25'], twice));
    assert.equal(item(t, pid(1)).blocked, true);
    assert.match(item(t, pid(1)).detail, /2 rows carry product 1000000000000000001/);
    assert.equal(t.json().request, undefined);
});

test('cos-ratio: the product_info filter not applied (the whole table answers) — the rows of other products are ignored and said; a target missing from that answer is not found', async () => {
    const p = makePlatform({ rows: [row(1), row(2), row(3)], filter: false });
    const r = closed(await go('promotion-cos-ratio', ['--id', pid(2), '--to', '25'], p));
    assert.equal(item(r, pid(2)).outcome, 'PREVIEW');
    assert.equal(r.json().lookup.otherRowsIgnored, 2);
    assert.match(r.json().lookup.note, /the answer reports a total of 3 and 2 row\(s\) of other products for 1 product id\(s\) asked: the product_info filter may not have been applied/);
    const q = makePlatform({ rows: [row(1), row(2), row(3)], filter: false, override: (payload, st) => { if (payload.url.includes('getDeliveredProductList')) return rawAnswer(payload, { st: 0, code: 0, msg: '', data: st.rows.slice(0, 1), total: 3, current: 1, page_size: 20, extra: {} }); return undefined; } });
    const m = closed(await go('promotion-cos-ratio', ['--id', pid(3), '--to', '25'], q));
    assert.equal(item(m, pid(3)).unlocated, true);
    assert.match(item(m, pid(3)).detail, /the product_info filter may not have been applied, and this tool reads no further pages/);
});

test('cos-ratio: a value equal to the current one needs no change — NO_CHANGE_NEEDED, no request, no write', async () => {
    const p = makePlatform();
    const r = closed(await go('promotion-cos-ratio', ['--id', pid(1), '--to', '22', '--execute'], p));
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r, pid(1)).outcome, 'NO_CHANGE_NEEDED');
    assert.equal(r.json().overall, 'NO_CHANGE');
    assert.equal(r.json().request, undefined);
    assert.deepEqual(p.log, ['GET /pc/api/promotion/getDeliveredProductList']);
});

test('cos-ratio: a written agreement — each target its own approved value; the drifted one is refused, the other is written', async () => {
    const p = makePlatform();
    const file = tmpFile({ targets: [{ id: pid(1), to: 25, from: 22 }, { id: pid(2), to: '25', from: 9 }] });
    const r = closed(await go('promotion-cos-ratio', ['--agreement', file, '--execute'], p));
    assert.equal(r.code, 1);
    assert.equal(item(r, pid(1)).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r, pid(2)).outcome, 'STATE_CONFLICT');
    assert.equal(r.json().overall, 'PARTIAL');
    assert.deepEqual(p.writes[0].body.strategy_ids, [strat(1)], 'only the agreed, still-matching target was in the request');
    assert.equal(held(p, pid(2)).cos_ratio, 23);
});

test('cos-ratio: the way back — the run\'s restore list, written as an agreement, is accepted by the same command; a stale one does not overwrite', async () => {
    const p = makePlatform();
    const first = closed(await go('promotion-cos-ratio', ['--id', pid(1), '--to', '25', '--from', '22', '--execute'], p));
    assert.equal(first.code, 0, first.err);
    const back = tmpFile({ targets: first.json().restore.map((x) => ({ id: x.targetId, to: x.to, from: x.from })) });
    const undone = closed(await go('promotion-cos-ratio', ['--agreement', back, '--execute'], p));
    assert.equal(undone.code, 0, undone.err);
    assert.equal(held(p, pid(1)).cos_ratio, 22, 'restored');
    assert.equal(item(undone, pid(1)).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(undone.json().restore, [{ targetId: pid(1), to: '25', from: '22' }]);
    p.rows[0].cos_ratio = 40;
    p.rows[0].cos_info.cos_ratio = 40;
    const stale = closed(await go('promotion-cos-ratio', ['--agreement', back, '--execute'], p));
    assert.equal(stale.code, 1);
    assert.equal(item(stale, pid(1)).outcome, 'STATE_CONFLICT');
    assert.equal(held(p, pid(1)).cos_ratio, 40);
});

test('BYP-04: the way back of a run over targets at DIFFERENT values — the result carries one ready agreement per value to go back to (ids under "id"), and each is accepted by the same command', async () => {
    const p = makePlatform(); // products 1, 2, 3 read 22, 23, 24
    const first = closed(await go('promotion-cos-ratio', ['--id', ids(1, 2, 3), '--to', '30', '--execute'], p));
    assert.equal(first.code, 0, first.err);
    assert.deepEqual(first.json().restore, [{ targetId: pid(1), to: '22', from: '30' }, { targetId: pid(2), to: '23', from: '30' }, { targetId: pid(3), to: '24', from: '30' }]);
    // the plain restore list names the target "targetId" and holds three values: it is not itself an agreement
    usage(await go('promotion-cos-ratio', ['--agreement', tmpFile({ targets: first.json().restore }), '--execute'], makePlatform()));
    // the result does the split: one agreement per value, "id" instead of "targetId", "to" the value it read before, "from" the value it wrote
    const agreements = first.json().restoreAgreements;
    assert.deepEqual(agreements, [
        { targets: [{ id: pid(1), to: '22', from: '30' }] },
        { targets: [{ id: pid(2), to: '23', from: '30' }] },
        { targets: [{ id: pid(3), to: '24', from: '30' }] },
    ]);
    for (const agreement of agreements) {
        const undone = closed(await go('promotion-cos-ratio', ['--agreement', tmpFile(agreement), '--execute'], p));
        assert.equal(undone.code, 0, undone.err);
        assert.equal(item(undone, agreement.targets[0].id).outcome, 'VERIFIED_SUCCESS');
    }
    assert.deepEqual([1, 2, 3].map((n) => held(p, pid(n)).cos_ratio), [22, 23, 24], 'every product is back at the value it read before');
    // targets that share one value share one agreement
    const q = makePlatform({ rows: [row(1, { cos_ratio: 22, cos_info: { ...row(1).cos_info, cos_ratio: 22 } }), row(2, { cos_ratio: 22, cos_info: { ...row(2).cos_info, cos_ratio: 22 } }), row(3)] });
    const two = closed(await go('promotion-cos-ratio', ['--id', ids(1, 2, 3), '--to', '30', '--execute'], q));
    assert.deepEqual(two.json().restoreAgreements, [
        { targets: [{ id: pid(1), to: '22', from: '30' }, { id: pid(2), to: '22', from: '30' }] },
        { targets: [{ id: pid(3), to: '24', from: '30' }] },
    ]);
    // nothing written, nothing to restore: no agreements either (a preview and a run that sent nothing)
    assert.equal(closed(await go('promotion-cos-ratio', ['--id', ids(1, 2), '--to', '30'], makePlatform())).json().restoreAgreements, undefined);
    // a double commission goes back as "N/M"
    const d = makePlatform({ rows: [dualRow(1, 28)] });
    const dual = closed(await go('promotion-cos-ratio', ['--id', pid(1), '--to', '30', '--ad-to', '35', '--execute'], d));
    assert.deepEqual(dual.json().restoreAgreements, [{ targets: [{ id: pid(1), to: '22/28', from: '30/35' }] }]);
    const back = closed(await go('promotion-cos-ratio', ['--agreement', tmpFile(dual.json().restoreAgreements[0]), '--execute'], d));
    assert.equal(item(back, pid(1)).outcome, 'VERIFIED_SUCCESS');
    // the help says how to use it
    assert.match(cosRatio.help, /restoreAgreements/);
    assert.match(cosRatio.help, /one per value to go back to/);
    assert.match(cosRatio.help, /"targetId"/);
    assert.doesNotMatch(cosRatio.help, /the run's restore list is such an agreement/);
});

test('cos-ratio: targets that need different values need one run each — a usage error naming the split, before anything is made', async () => {
    const p = makePlatform();
    const file = tmpFile({ targets: [{ id: pid(1), to: 25 }, { id: pid(2), to: 25 }, { id: pid(3), to: 9 }] });
    const r = usage(await go('promotion-cos-ratio', ['--agreement', file, '--execute'], p));
    assert.match(r.err, /the targets ask for 2 different commissions \(25 for 2 targets, 9 for 1 target\): one run sends one request that sets one value/);
});

test('cos-ratio: usage errors come before anything is made or sent', async () => {
    const good = tmpFile({ targets: [{ id: pid(1), to: 25 }] });
    const fiftyOne = Array.from({ length: 51 }, (_, i) => pid(i + 1)).join(',');
    const cases = [
        [['--id', 'abc', '--to', '25'], /is not an id/], [['--id', pid(1)], /--to is required/], [['--to', '25'], /--id \(product ids/],
        [['--id', pid(1), '--to', '0'], /whole number from 1 to 50/], [['--id', pid(1), '--to', '51'], /whole number from 1 to 50/],
        [['--id', pid(1), '--to', '12.5'], /whole number from 1 to 50/], [['--id', pid(1), '--to', '1e1'], /whole number/], [['--id', pid(1), '--to', ' '], /whole number/],
        [['--id', pid(1), '--to', '25', '--from', 'x'], /"from" must be the current commission/], [['--id', pid(1), '--to', '25', '--from', '-1'], /"from"/],
        [['--id', pid(1), '--to', '25', '--from', '12.5'], /"from"/],
        [['--id', `${pid(1)},${pid(1)}`, '--to', '25'], /names the same id twice/], [['--id', fiftyOne, '--to', '25'], /at most 50 at a time/],
        [['--id', '0123', '--to', '25'], /no leading zeros/], [['--id', 'constructor', '--to', '25'], /is not an id/], [['--id', '__proto__', '--to', '25'], /is not an id/],
        [['--id', pid(1), '--to', '25', '--agreement', good], /not both/], [['--agreement', '/nonexistent/agreement.json'], /cannot read --agreement/],
        [['--agreement', tmpFile('{"targets":[{"id":"1","to":25,"__proto__":1}]}')], /unknown key|names the same key twice|not valid/],
        [['--agreement', tmpFile({ targets: [{ id: pid(1), to: 'twenty' }] })], /whole number from 1 to 50/],
        [['--agreement', tmpFile({ targets: [{ id: pid(1), to: 25, from: 'x' }] })], /"from" must be the current commission/],
        [['--agreement', tmpFile({ targets: [{ id: pid(1), to: true }] })], /whole number from 1 to 50/],
        [['--id', pid(1), '--to', '25', '--transport', 'http'], /--transport http is not available for this write command/],
        [['--id', pid(1), '--to', '25', '--session-file', '/x/y.json'], /applies to --transport http only/],
        [['--id', pid(1), '--to', '25', '--expect-shop-id', 'abc'], /shop|expect/i],
        [['--id', pid(1), '--to', '25', '--bogus'], /unknown|unexpected|--bogus/i],
    ];
    for (const [argv, re] of cases) {
        const r = usage(await go('promotion-cos-ratio', argv, makePlatform()));
        assert.match(r.err, re, argv.join(' '));
    }
});

test('cos-ratio: DY_TRANSPORT never turns a write into an HTTP write; --transport http is refused; the help says what the command is', async () => {
    const p = makePlatform();
    const r = closed(await go('promotion-cos-ratio', ['--id', pid(1), '--to', '25', '--execute'], p, { env: { DY_TRANSPORT: 'http' } }));
    assert.equal(r.code, 0, r.err);
    assert.equal(r.json().transport.kind, 'page');
    const h = closed(await go('promotion-cos-ratio', ['--help'], makePlatform()), 0);
    assert.equal(h.code, 0);
    assert.match(h.out.split('\n')[0], /^dy buyin promotion-cos-ratio — .* \(WRITE: a preview unless --execute\)$/);
    assert.match(h.out, /the page adds its signature and its anti-forgery header/);
    assert.match(h.out, /Over HTTP the\s+request is unverified/);
    assert.match(h.out, /Restore: the same command with --to/);
    assert.match(h.out, /VERIFIED_SUCCESS/);
});

// ---------------------------------------------------------------------------------------------------------------------
// The reading contract: a changed answer is SCHEMA_MISMATCH, never "no rows" and never a null (defect classes 3-6)

test('reads: an answer that is not the captured shape is SCHEMA_MISMATCH (exit 1), nothing is sent, the transport is closed — list missing, wrong type, row without an id, total malformed or smaller than the rows', async () => {
    const good = (rows, extra = {}) => ({ st: 0, code: 0, msg: '', data: rows, total: Array.isArray(rows) ? rows.length : 0, current: 1, page_size: 20, extra: {}, ...extra });
    const noTotal = good([row(1)]); delete noTotal.total;
    const noData = good([row(1)]); delete noData.data;
    const noProduct = row(1); delete noProduct.product_id;
    const noPromotion = row(1); delete noPromotion.promotion_id;
    const cases = [
        ['list missing', noData], ['list null', good(null)], ['list an object', good({ 0: row(1) })], ['no total', noTotal], ['total malformed', good([row(1)], { total: 'many' })],
        ['total smaller than the rows', good([row(1), row(2)], { total: 1 })], ['row without product_id', good([noProduct])], ['row without promotion_id', good([noPromotion])],
        ['a row that is null', good([null])],
        ['status a text', good([row(1, { status: '2' })])], ['status missing', good([(() => { const r = row(1); delete r.status; return r; })()])],
        ['cos_ratio a text', good([row(1, { cos_ratio: '22' })])], ['strategy_id a number', good([row(1, { strategy_id: 3000000000000001 })])],
        ['strategy_id not digits', good([row(1, { strategy_id: 'abc' })])], ['promotion_id a number above 2^53', good([row(1, { promotion_id: 2000000000000000001 })])], ['product_id a number above 2^53', good([row(1, { product_id: 1000000000000000001 })])],
        ['is_next_day_close a text', good([row(1, { is_next_day_close: 'false' })])], ['is_one_day_close a number', good([row(1, { is_one_day_close: 0 })])],
        ['is_next_day_close null', good([row(1, { is_next_day_close: null })])], ['is_one_day_close null', good([row(1, { is_one_day_close: null })])], ['strategy_id null', good([row(1, { strategy_id: null })])],
        ['all_cos_ratio_type null', good([row(1, { cos_info: { ...row(1).cos_info, all_cos_ratio_type: null } })])], ['lock_type a text', good([row(1, { activity_lock_info: { lock_type: '1' } })])],
        ['can_re_open a text', good([row(1, { remove_reason: { can_re_open: 'yes' } })])],
        ['cos_info a text', good([row(1, { cos_info: 'x' })])], ['exist_ladder_cos a text', good([row(1, { cos_info: { ...row(1).cos_info, exist_ladder_cos: 'no' } })])],
        ['all_cos_ratio_type a text', good([row(1, { cos_info: { ...row(1).cos_info, all_cos_ratio_type: '1' } })])],
        ['all_strategy_id a number', good([row(1, { strategy_info: { ...row(1).strategy_info, all_strategy_id: 3000000000000001 } })])], ['cos_info empty', good([row(1, { cos_info: {} })])],
        ['strategy_info a list', good([row(1, { strategy_info: [] })])], ['kol_type with a text', good([row(1, { strategy_info: { ...row(1).strategy_info, kol_type: ['3'] } })])],
        ['activity_lock_info a text', good([row(1, { activity_lock_info: 'x' })])], ['remove_reason a list', good([row(1, { remove_reason: [] })])],
    ];
    for (const [label, body] of cases) {
        const p = makePlatform({ override: (payload) => (payload.url.includes('getDeliveredProductList') ? rawAnswer(payload, body) : undefined) });
        const r = closed(await go('promotion-cos-ratio', ['--id', pid(1), '--to', '25', '--execute'], p));
        assert.equal(r.code, 1, `${label}: ${r.err}`);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/, label);
        assert.equal(p.writes.length, 0, label);
        assert.deepEqual(p.log, ['GET /pc/api/promotion/getDeliveredProductList'], `${label}: one read, no retry, no write`);
    }
});

test('reads: an empty 200 is SCHEMA_MISMATCH with ONE request; a business error passes through with its code; a login answer is exit 77 — each closes the transport', async () => {
    const empty = makePlatform({ override: (payload) => (payload.url.includes('getDeliveredProductList') ? rawAnswer(payload, null, { text: '' }) : undefined) });
    const e = closed(await go('promotion-cos-ratio', ['--id', pid(1), '--to', '25', '--execute'], empty));
    assert.equal(e.code, 1);
    assert.match(e.err, /\[SCHEMA_MISMATCH\].*the answer is not JSON \(HTTP 200, 0 bytes\).*百应 answers a request without the page signature/);
    assert.deepEqual(empty.log, ['GET /pc/api/promotion/getDeliveredProductList']);
    const refused = makePlatform({ override: (payload) => (payload.url.includes('getDeliveredProductList') ? rawAnswer(payload, { st: 5001, code: 5001, msg: '系统繁忙', data: null }) : undefined) });
    const b = closed(await go('promotion-cos-ratio', ['--id', pid(1), '--to', '25', '--execute'], refused));
    assert.equal(b.code, 1);
    assert.match(b.err, /code 5001 — 系统繁忙/);
    assert.equal(refused.writes.length, 0);
    const login = makePlatform({ override: (payload) => (payload.url.includes('getDeliveredProductList') ? rawAnswer(payload, { st: 10008, code: 10008, msg: '登录信息已失效，请重新登录', data: null }) : undefined) });
    const l = closed(await go('promotion-cos-ratio', ['--id', pid(1), '--to', '25', '--execute'], login));
    assert.equal(l.code, 77);
    assert.equal(login.writes.length, 0);
});

test('reads: a wall at the re-read just before the write stops the run WITHOUT sending it; a wall at the read-back keeps what the write said and exits 76', async () => {
    let n = 0;
    const before = makePlatform({ override: (payload) => { if (payload.url.includes('getDeliveredProductList') && (n += 1) === 2) return rawAnswer(payload, {}, { status: 429 }); return undefined; } });
    const b = closed(await go('promotion-cos-ratio', ['--id', pid(1), '--to', '25', '--execute'], before));
    assert.equal(b.code, 76);
    assert.equal(posts(before).length, 0, 'the read just before the write met the wall: nothing was written');
    assert.equal(b.json().stop.kind, 'wall');
    assert.equal(b.json().stop.requestSent, false);
    assert.equal(item(b, pid(1)).outcome, 'STATE_CONFLICT');
    assert.equal(b.json().platformWrites, 0);
    let m = 0;
    const p = makePlatform({ override: (payload) => { if (payload.url.includes('getDeliveredProductList') && (m += 1) === 3) return rawAnswer(payload, {}, { status: 429 }); return undefined; } });
    const r = closed(await go('promotion-cos-ratio', ['--id', pid(1), '--to', '25', '--execute'], p));
    assert.equal(r.code, 76);
    assert.equal(posts(p).length, 1, 'the write was sent once, and is reported as sent');
    assert.equal(item(r, pid(1)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(r, pid(1)).detail, /verification read stopped/);
    assert.equal(r.json().stop.kind, 'wall');
    const wall = makePlatform({ override: (payload) => (payload.url.includes('getDeliveredProductList') ? rawAnswer(payload, {}, { status: 429 }) : undefined) });
    const w = closed(await go('promotion-cos-ratio', ['--id', pid(1), '--to', '25', '--execute'], wall));
    assert.equal(w.code, 76);
    assert.equal(wall.writes.length, 0);
});

test('reads: 21 to 50 product ids ask for 50 rows, up to 20 for 20 (the page\'s rule), one request either way; a title text matching another row is ignored', async () => {
    const many = Array.from({ length: 30 }, (_, i) => row(i + 1));
    const p = makePlatform({ rows: many });
    const r = closed(await go('promotion-cos-ratio', ['--id', many.map((x) => x.product_id).join(','), '--to', '9'], p));
    assert.equal(p.reads.length, 1);
    assert.equal(p.reads[0].pageSize, '50');
    assert.equal(p.reads[0].page_size, '50');
    assert.equal(r.json().items.length, 30);
    assert.ok(r.json().items.every((it) => it.outcome === 'PREVIEW'));
    const twenty = makePlatform({ rows: many });
    closed(await go('promotion-cos-ratio', ['--id', many.slice(0, 20).map((x) => x.product_id).join(','), '--to', '25'], twenty));
    assert.equal(twenty.reads[0].pageSize, '20');
    const other = makePlatform({ rows: [row(1), row(2)], override: (payload, st) => (payload.url.includes('getDeliveredProductList') ? rawAnswer(payload, { st: 0, code: 0, msg: '', data: st.rows, total: 2, current: 1, page_size: 20, extra: {} }) : undefined) });
    const o = closed(await go('promotion-cos-ratio', ['--id', pid(1), '--to', '25'], other));
    assert.equal(o.json().lookup.otherRowsIgnored, 1);
    assert.equal(o.json().items.length, 1);
});

test('reads: stateOf and readPromotionRows read a captured-shape row strictly and refuse what they cannot use', async () => {
    const s = stateOf(row(1), 0, 'x');
    assert.deepEqual(s, {
        productId: pid(1), promotionId: promo(1), strategyId: strat(1), allStrategyId: strat(1), status: 2, cosRatio: 22, cosRatioAd: null, cosRatioType: 1, existLadderCos: false,
        isNextDayClose: false, isOneDayClose: false, hasActivity: false, lockType: null, kolTypes: [1], canReopen: null, lowCosLimit: 0, textHighlight: '', videoHighlight: '', highlightKinds: { text: null, video: null }, openStatus: 2, openStatusKind: 'a whole number', pendingCos: null, pendingCosAd: null,
    });
    const bare = row(1); delete bare.strategy_id; delete bare.is_next_day_close; delete bare.is_one_day_close; delete bare.cos_info.all_cos_ratio_type;
    const b = stateOf(bare, 0, 'x');
    assert.deepEqual([b.strategyId, b.isNextDayClose, b.isOneDayClose, b.cosRatioType], [null, null, null, null], 'a part the captures show absent is null, never false or 0');
    const flagged = stateOf(row(2, { activity_info: {}, activity_lock_info: { lock_type: 1 }, remove_reason: { can_re_open: true }, is_next_day_close: true }), 0, 'x');
    assert.deepEqual([flagged.hasActivity, flagged.lockType, flagged.canReopen, flagged.isNextDayClose], [true, 1, true, true]);
    const blank = stateOf(row(1, { strategy_id: '', strategy_info: { ...row(1).strategy_info, all_strategy_id: '' } }), 0, 'x');
    assert.deepEqual([blank.strategyId, blank.allStrategyId], [null, null], 'an empty text is the platform\'s none');
    const nulls = stateOf(row(1, { activity_info: null, activity_lock_info: null, remove_reason: null }), 0, 'x');
    assert.deepEqual([nulls.hasActivity, nulls.lockType, nulls.canReopen], [false, null, null], 'parts no capture has shown are read by the page\'s truthiness');
    assert.equal(stateText(s), 'status=2 is_next_day_close=false is_one_day_close=false');
    assert.equal(stateText(b), 'status=2 is_next_day_close=absent is_one_day_close=absent');
    assert.deepEqual(parseStateText('status=6 is_next_day_close=true is_one_day_close=absent'), { status: 6, nextDay: 'true', oneDay: 'absent' });
    for (const bad of ['', 'status=2', 'status=x is_next_day_close=true is_one_day_close=true', 'status=2 is_next_day_close=yes is_one_day_close=false', null, undefined]) {
        assert.equal(parseStateText(bad), null, String(bad));
    }
    await assert.rejects(readPromotionRows({}, []), RangeError);
    await assert.rejects(readPromotionRows({}, Array.from({ length: 51 }, (_, i) => String(i + 1))), RangeError);
});

test('answers: parseAnswer attributes what the page\'s own reading of each answer allows, and nothing more', () => {
    const base = { contract: undefined, knownNotices: [], endpointName: 'x', envelope: { st: 0, code: 0 } };
    // edit_all: a count only
    const three = { expectedIds: [strat(1), strat(2), strat(3)], idKind: 'strategy_id', ...base };
    let p = parseAnswer('edit_all', { success_num: 3 }, three);
    assert.deepEqual([p.anomalies, p.hasUnattributedError, p.hasExplicitFailure, p.trustworthy], [[], false, false, true]);
    p = parseAnswer('edit_all', { success_num: 1 }, three);
    assert.equal(p.unattributedFailureCount, 2);
    assert.equal(p.hasUnattributedError, true);
    assert.equal(p.trustworthy, false);
    for (const bad of [undefined, null, '3', 3.5, -1, 4]) assert.ok(parseAnswer('edit_all', { success_num: bad }, three).anomalies.length > 0, String(bad));
    assert.ok(parseAnswer('edit_all', {}, { ...three, envelope: { st: 1, code: 0 } }).anomalies.some((a) => /st is 1/.test(a)));
    assert.ok(parseAnswer('edit_all', { success_num: 3 }, { ...three, envelope: null }).anomalies.some((a) => /envelope is missing/.test(a)));
    assert.ok(parseAnswer('edit_all', { success_num: 3 }, { ...three, envelope: { code: 0 } }).anomalies.some((a) => /st is missing/.test(a)));
    // batch_open: fail_data
    const two = { expectedIds: [promo(1), promo(2)], idKind: 'promotion_id', ...base };
    p = parseAnswer('batch_open', { fail_data: [{ promotion_id: promo(2), reason: 'no' }] }, two);
    assert.deepEqual([...p.failuresById], [[promo(2), 'no']]);
    assert.equal(p.hasUnattributedError, false);
    p = parseAnswer('batch_open', { fail_data: [{ reason: 'no' }, 'text only'] }, two);
    assert.equal(p.unattributedFailureCount, 2);
    p = parseAnswer('batch_open', { fail_data: [{ promotion_id: promo(9), reason: 'stranger' }] }, two);
    assert.ok(p.anomalies.some((a) => /not a target of this write/.test(a)));
    assert.ok(parseAnswer('batch_open', { fail_data: 'x' }, two).anomalies.some((a) => /not a list/.test(a)));
    assert.deepEqual(parseAnswer('batch_open', { fail_data: [] }, two).anomalies, []);
    assert.deepEqual(parseAnswer('batch_open', {}, two).anomalies, []);
    // close / recover: nothing is read; a failure-looking part is an anomaly, an empty one is not
    for (const kind of ['batch_close', 'recover']) {
        assert.deepEqual(parseAnswer(kind, {}, two).anomalies, [], kind);
        assert.deepEqual(parseAnswer(kind, { fail_data: [], error_list: null, reason: '', failed_ids: {} }, two).anomalies, [], kind);
        assert.ok(parseAnswer(kind, { fail_data: [{ x: 1 }] }, two).anomalies.some((a) => /fail_data/.test(a)), kind);
        assert.ok(parseAnswer(kind, { reason: 'x' }, two).anomalies.length > 0, kind);
    }
    assert.throws(() => parseAnswer('constructor', {}, two), RangeError);
    assert.throws(() => parseAnswer('__proto__', {}, two), RangeError);
});

// ---------------------------------------------------------------------------------------------------------------------
// The state writes and the creates — close, open (one / several), recover, delete (one / several), create, strategy-create — one matrix: what every write
// of test/write-reference.test.mjs is held to, on the requests the page's client builds

const oneOf = (ns) => ({ promotion_id: promo(ns[0]) });
const listOf = (ns) => ({ promotion_ids: ns.map(promo) });
const stateLine = (status = 2, next = false, one = false) => `status=${status} is_next_day_close=${next} is_one_day_close=${one}`;
const listRead = 'GET /pc/api/promotion/getDeliveredProductList';
const gone = (p, n) => p.rows.find((r) => r.product_id === pid(n)) === undefined;
const openReady = (n, over = {}) => row(n, { status: 6, remove_reason: { can_re_open: true }, ...over });
// the body of the create page's own submit (481_ab448a41d8.js eU): is_check_swap first, ad_requirement [] in every entry, no is_support_edit (the popups' body)
const strategyBody = (ns, cos) => ({
    is_check_swap: true,
    product_ids: ns.map(pid).join(','),
    all_kol_strategy: {
        is_create: true, cos_ratio: ns.map(() => cos), cos_ratio_info: ns.map(() => ({ cos_ratio: cos, ladder_cos_ratio: 0, cos_ratio_type: 1, ad_requirement: [] })),
    },
    orient_kol_strategy: [], condition_circle_strategy: [],
});

const MATRIX = [
    {
        label: 'promotion-close', name: 'promotion-close', ns: [1, 2], argv: (ns) => ['--id', ids(...ns)], path: '/pc/api/promotion/batch_close', body: listOf,
        platform: (ns, o = {}) => makePlatform({ rows: ns.map((n) => row(n)), ...o }), applied: (p, n) => held(p, pid(n)).is_next_day_close === true,
        current: stateLine(), word: 'close', from: stateLine(), staleFrom: stateLine(3), already: () => makePlatform({ rows: [row(1, { is_next_day_close: true })] }),
        ignoredRe: /a later read still shows the previous value/, refuseRe: /A later read confirms the value did not change/,
        drift: (st) => { st.rows[0].status = 4; }, driftRe: /no longer offered this action: status 4/, helpAgreement: /"to": "close"/,
    },
    {
        label: 'promotion-open (several: batch_open)', name: 'promotion-open', ns: [1, 2], argv: (ns) => ['--id', ids(...ns)], path: '/pc/api/promotion/batch_open', body: listOf,
        platform: (ns, o = {}) => makePlatform({ rows: ns.map((n) => openReady(n)), ...o }), applied: (p, n) => held(p, pid(n)).status === 2,
        current: stateLine(6), word: 'open', from: stateLine(6), staleFrom: stateLine(3), already: () => makePlatform({ rows: [row(1), openReady(2)] }),
        ignoredRe: /a later read still shows the previous value/, refuseRe: /A later read confirms the value did not change/,
        drift: (st) => { st.rows[0].status = 4; }, driftRe: /no longer offered this action: status 4/, helpAgreement: /"to": "open"/,
    },
    {
        label: 'promotion-open (one: open)', name: 'promotion-open', ns: [1], argv: (ns) => ['--id', ids(...ns)], path: '/pc/api/promotion/open', body: oneOf,
        platform: (ns, o = {}) => makePlatform({ rows: ns.map((n) => openReady(n)), ...o }), applied: (p, n) => held(p, pid(n)).status === 2,
        current: stateLine(6), word: 'open', from: stateLine(6), staleFrom: stateLine(3), already: () => makePlatform({ rows: [row(1)] }),
        ignoredRe: /a later read still shows the previous value/, refuseRe: /A later read confirms the value did not change/,
        drift: (st) => { st.rows[0].status = 4; }, driftRe: /no longer offered this action: status 4/, helpAgreement: /"to": "open"/,
    },
    {
        label: 'promotion-recover', name: 'promotion-recover', ns: [1], argv: (ns) => ['--id', ids(...ns)], path: '/pc/api/promotion/recover', body: oneOf, single: true,
        platform: (ns, o = {}) => makePlatform({ rows: ns.map((n) => row(n, { is_next_day_close: true })), ...o }), applied: (p, n) => held(p, pid(n)).is_next_day_close === false,
        current: stateLine(2, true), word: 'recover', from: stateLine(2, true), staleFrom: stateLine(3), already: () => makePlatform({ rows: [row(1)] }),
        ignoredRe: /a later read still shows the previous value/, refuseRe: /A later read confirms the value did not change/,
        drift: (st) => { st.rows[0].status = 4; }, driftRe: /no longer offered this action: a close is pending but the row is status 4/, helpAgreement: /"to": "recover"/,
    },
    {
        label: 'promotion-delete (several: batch_del)', name: 'promotion-delete', ns: [1, 2], argv: (ns) => ['--id', ids(...ns)], path: '/pc/api/promotion/batch_del', body: listOf,
        platform: (ns, o = {}) => makePlatform({ rows: ns.map((n) => row(n, { status: 4 })), ...o }), applied: (p, n) => gone(p, n),
        current: stateLine(4), word: 'delete', from: stateLine(4), staleFrom: stateLine(3),
        ignoredRe: /a later read still shows the previous value/, refuseRe: /A later read confirms the value did not change/,
        drift: (st) => { st.rows[0].status = 2; }, driftRe: /no longer offered this action: status 2 \(推广中\)/, helpAgreement: /"to": "delete"/,
    },
    {
        label: 'promotion-delete (one: del)', name: 'promotion-delete', ns: [1], argv: (ns) => ['--id', ids(...ns)], path: '/pc/api/promotion/del', body: oneOf,
        platform: (ns, o = {}) => makePlatform({ rows: ns.map((n) => row(n, { status: 3 })), ...o }), applied: (p, n) => gone(p, n),
        current: stateLine(3), word: 'delete', from: stateLine(3), staleFrom: stateLine(4),
        ignoredRe: /a later read still shows the previous value/, refuseRe: /A later read confirms the value did not change/,
        drift: (st) => { st.rows[0].status = 2; }, driftRe: /no longer offered this action: status 2 \(推广中\)/, helpAgreement: /"to": "delete"/,
    },
    {
        label: 'promotion-create', name: 'promotion-create', ns: [1, 2], argv: (ns) => ['--id', ids(...ns)], path: '/pc/api/strategy/promotionCreate',
        body: (ns) => ({ product_ids: ns.map(pid).join(','), filter_tag: '' }), allowAbsent: true, noFrom: true,
        platform: (ns, o = {}) => makePlatform({ rows: [], unpromoted: ns.map(pid), ...o }), applied: (p, n) => held(p, pid(n)) !== undefined,
        current: '(no promotion row)', word: 'create', already: () => makePlatform({ rows: [row(1)], unpromoted: [pid(2)] }),
        ignoredRe: /a later read reported no value for the field this write changed/, refuseRe: /A later read (confirms the value did not change|reported no value for this field)/,
        drift: (st) => { st.rows.push(noStrategyRow(1)); }, driftRe: /moved between the first read and the write/, helpAgreement: /"to": "create"/,
    },
    {
        label: 'promotion-strategy-create', name: 'promotion-strategy-create', ns: [1, 2], argv: (ns) => ['--id', ids(...ns), '--to', '30'], path: '/pc/api/strategy/create',
        body: (ns) => strategyBody(ns, 30), noFrom: true, agreeTo: 30,
        platform: (ns, o = {}) => makePlatform({ rows: ns.map((n) => noStrategyRow(n)), ...o }), applied: (p, n) => held(p, pid(n)).cos_ratio === 30 && held(p, pid(n)).status === 2,
        current: 'status=3 strategy=none cos_ratio=-1', word: null,
        ignoredRe: /a later read reported no value for the field this write changed/, refuseRe: /A later read (confirms the value did not change|reported no value for this field)/,
        drift: (st) => { st.rows[0] = row(1); }, driftRe: /no longer offered this action: the row already carries an all-creator strategy/, helpAgreement: /"to": <commission>/,
    },
];

for (const s of MATRIX) {
    const { name } = s;
    const agreementTarget = (n) => ({ id: pid(n), to: s.word ?? s.agreeTo, ...(s.from !== undefined ? { from: s.from } : {}) });

    test(`${s.label}: preview reads the rows and writes nothing — the request a run would send is the page's, the state is printed in the platform's own field names`, async () => {
        const p = s.platform(s.ns);
        const r = closed(await go(name, s.argv(s.ns), p));
        assert.equal(r.code, 0, r.err);
        assert.deepEqual(p.log, [listRead]);
        const res = r.json();
        assert.equal(res.executed, false);
        assert.equal(res.overall, 'PREVIEW_ONLY');
        assert.equal(res.platformWrites, 0);
        assert.deepEqual(res.request, { method: 'POST', path: s.path, body: s.body(s.ns) });
        assert.deepEqual(res.items.map((it) => [it.targetKind, it.targetId, it.outcome, it.currentValue]), s.ns.map((n) => ['product_id', pid(n), 'PREVIEW', s.current]));
        assert.match(res.items[0].detail, s.allowAbsent ? new RegExp(`product ${pid(s.ns[0])} has no row`) : s.word === null ? new RegExp(`product ${pid(s.ns[0])}, status 3`) : new RegExp(`promotion ${promo(s.ns[0])}, status`));
        assert.deepEqual(res.restore, []);
        assert.doesNotMatch(r.err, /no identity check was requested/);
        assert.equal(p.writes.length, 0);
        noBusinessText(r);
    });

    test(`${s.label}: a real write — identity first, the rows, the read just before the send, ONE write of the page's request, the read-back: VERIFIED_SUCCESS, no restore list`, async () => {
        const p = s.platform(s.ns);
        const r = closed(await go(name, [...s.argv(s.ns), '--execute', '--expect-shop-id', SHOP], p));
        assert.equal(r.code, 0, r.err);
        assert.deepEqual(p.log, ['GET /index/getUser', listRead, listRead, `POST ${s.path}`, listRead]);
        assert.equal(p.writes.length, 1);
        assert.deepEqual(p.writes[0].body, s.body(s.ns));
        assert.deepEqual(p.writes[0].headers, [['Content-Type', 'application/json']]);
        assert.equal(p.writes[0].method, 'POST');
        for (const n of s.ns) assert.ok(s.applied(p, n), `product ${n}`);
        const res = r.json();
        assert.equal(res.overall, 'VERIFIED');
        assert.equal(res.platformWrites, 1);
        assert.ok(res.items.every((it) => it.outcome === 'VERIFIED_SUCCESS'), JSON.stringify(res.items.map((it) => [it.outcome, it.detail])));
        assert.deepEqual(res.restore, []);
        assert.match((res.notes ?? []).join(' '), /restore is empty on purpose/);
        assert.equal(res.transport.identity.verdict, 'MATCH');
        assert.deepEqual(r.ledger.map((l) => l.purpose), ['identity-precheck', 'request', 'request', 'write', 'request']);
        noBusinessText(r);
    });

    test(`${s.label}: answers of every kind — refused, lost, empty, acknowledged-but-not-applied, wall, login, refused to start, unreadable — one write, never a kinder outcome than the evidence`, async () => {
        const only = (mode) => s.platform(s.ns, { write: mode });
        const argv = [...s.argv(s.ns), '--execute'];
        let r = closed(await go(name, argv, only('refuse')));
        assert.equal(r.code, 1);
        assert.equal(item(r, pid(1)).outcome, 'FAILED');
        assert.match(item(r, pid(1)).detail, /the platform refused this write and said why: code 2001 — 商品佣金设置失败 <digits>/);
        assert.match(item(r, pid(1)).detail, s.refuseRe);
        assert.doesNotMatch(r.out + r.err, new RegExp(SHOP));
        const lost = only('lost');
        r = closed(await go(name, argv, lost));
        assert.equal(item(r, pid(1)).outcome, 'OBSERVED_DESIRED_STATE');
        assert.match(r.err, /OUTCOME_UNKNOWN/);
        assert.equal(posts(lost).length, 1);
        r = closed(await go(name, argv, only('empty')));
        assert.equal(item(r, pid(1)).outcome, 'OBSERVED_DESIRED_STATE');
        assert.match(item(r, pid(1)).detail, /the answer is not JSON \(HTTP 200, 0 bytes\)/);
        r = closed(await go(name, argv, only('ignored')));
        assert.equal(item(r, pid(1)).outcome, 'ACCEPTED_UNVERIFIED');
        assert.match(item(r, pid(1)).detail, s.ignoredRe);
        const wall = only('wall');
        r = closed(await go(name, argv, wall));
        assert.equal(r.code, 76);
        assert.equal(r.json().stop.requestSent, true);
        assert.equal(wall.log.at(-1), `POST ${s.path}`, 'no read after the wall');
        const login = only('login');
        r = closed(await go(name, argv, login));
        assert.equal(r.code, 77);
        assert.equal(login.log.at(-1), `POST ${s.path}`);
        const unsent = only('unsent');
        r = closed(await go(name, argv, unsent));
        assert.equal(item(r, pid(1)).outcome, 'FAILED');
        assert.equal(item(r, pid(1)).notSent, true);
        assert.equal(r.json().platformWrites, 0);
        for (const [mode, re] of [['st', /the answer's st is 2001, not 0/], ['strange', /carries "error_list", which this command has no evidence how to read/]]) {
            const q = only(mode);
            r = closed(await go(name, argv, q));
            assert.match(r.json().anomalies.join(' | '), re, mode);
            assert.equal(item(r, pid(1)).outcome, 'OBSERVED_DESIRED_STATE', mode);
            assert.equal(posts(q).length, 1, mode);
        }
    });

    test(`${s.label}: the target's row is read again just before the send — one that moved or is no longer offered the action is STATE_CONFLICT and is not written${s.already ? '; a target already in the requested state needs no change' : ''}${s.allowAbsent ? '' : '; an unlocated product is never sent'}`, async () => {
        const T = s.word === null ? ['--to', '30'] : [];
        // the read just before the send is the SECOND read of the run
        let n = 0;
        const moving = s.platform(s.ns, { drift: (st) => { n += 1; if (n === 2) s.drift(st); } });
        const d = closed(await go(name, [...s.argv(s.ns), '--execute'], moving));
        assert.equal(item(d, pid(1)).outcome, 'STATE_CONFLICT');
        assert.match(item(d, pid(1)).detail, s.driftRe);
        assert.doesNotMatch(JSON.stringify(moving.writes.map((w) => w.body)), new RegExp(`${pid(1)}|${promo(1)}|${strat(1)}`), 'the target that moved is not in any request');
        if (s.ns.length === 1) {
            assert.equal(moving.writes.length, 0);
            assert.equal(d.json().platformWrites, 0);
            assert.equal(d.code, 1);
        }
        if (s.already) {
            const p = s.already();
            const r = closed(await go(name, ['--id', pid(1), ...T, '--execute'], p));
            assert.equal(item(r, pid(1)).outcome, 'NO_CHANGE_NEEDED');
            assert.equal(p.writes.length, 0, 'a target that needs no change is not sent');
        }
        if (!s.allowAbsent) {
            const missing = s.platform(s.ns);
            const m = closed(await go(name, ['--id', pid(9), ...T, '--execute'], missing));
            assert.equal(item(m, pid(9)).unlocated, true);
            assert.equal(item(m, pid(9)).outcome, 'FAILED');
            assert.equal(item(m, pid(9)).notSent, true);
            assert.equal(missing.writes.length, 0);
        }
    });

    if (s.from !== undefined) {
        test(`${s.label}: a written agreement — "from" is the state text the preview printed, a compare-and-set: it holds and the target is written; it no longer holds and nothing is sent`, async () => {
            const good = tmpFile({ targets: s.ns.map(agreementTarget) });
            const ok = s.platform(s.ns);
            const w = closed(await go(name, ['--agreement', good, '--execute'], ok));
            assert.equal(w.code, 0, w.err);
            assert.deepEqual(ok.log, [listRead, listRead, `POST ${s.path}`, listRead], 'the conflict re-read is the read just before the send');
            for (const k of s.ns) assert.ok(s.applied(ok, k));
            const stale = tmpFile({ targets: s.ns.map((k) => ({ ...agreementTarget(k), from: s.staleFrom })) });
            const drifted = s.platform(s.ns);
            const c = closed(await go(name, ['--agreement', stale, '--execute'], drifted));
            assert.equal(c.code, 1);
            assert.equal(item(c, pid(1)).outcome, 'STATE_CONFLICT');
            assert.match(item(c, pid(1)).detail, /approved baseline was status=\d+ .*, but this target currently reads status=/);
            assert.equal(drifted.writes.length, 0);
            assert.deepEqual(drifted.log, [listRead], 'the approved baseline is compared with the first read: no re-read, no write');
        });
    }

    test(`${s.label}: usage errors — ids, the agreement, options the command does not have, HTTP — all before anything is made`, async () => {
        const T = s.word === null ? ['--to', '30'] : [];
        const first = s.word === null ? { id: pid(1), to: 30 } : { id: pid(1), to: s.word };
        const good = tmpFile({ targets: [first] });
        const cases = [
            [['--id', 'abc', ...T], /is not an id/], [['--id', pid(1), '--id2', 'x', ...T], /unknown|unexpected|--id2/i], [['--id', pid(1), '--from', '5', ...T], /unknown|unexpected|--from/i],
            [['--id', `${pid(1)},${pid(1)}`, ...T], /names the same id twice/], [['--id', '0123', ...T], /no leading zeros/], [['--id', 'constructor', ...T], /is not an id/],
            [['--id', '__proto__', ...T], /is not an id/],
            [['--id', pid(1), ...T, '--agreement', good], /not both/], [['--agreement', '/nonexistent/agreement.json'], /cannot read --agreement/],
            [['--agreement', tmpFile({ targets: [{ ...first, note: 'ok', extra: 1 }] })], /unknown key/],
            [['--id', pid(1), ...T, '--transport', 'http'], /--transport http is not available for this write command/],
            [['--id', pid(1), ...T, '--session-from', 'chrome'], /applies to --transport http only/],
            [['--id', pid(1), ...T, '--expect-shop-id', 'abc'], /shop|expect/i],
            [['--id', pid(1), ...T, '--out', '/nonexistent-dir-of-dy/x.json'], /--out .*the directory .* does not exist; a write is not sent when its result cannot be saved/],
        ];
        if (s.word !== null) {
            cases.push([[], /--id \(product ids/]);
            cases.push([['--agreement', tmpFile({ targets: [{ id: pid(1), to: s.word === 'delete' ? 'close' : 'delete' }] })], new RegExp(`"to" must be "${s.word}"`)]);
            cases.push([['--agreement', tmpFile({ targets: [{ id: pid(1), to: 25 }] })], new RegExp(`"to" must be "${s.word}"`)]);
        }
        if (s.noFrom) cases.push([['--agreement', tmpFile({ targets: [{ ...first, from: stateLine() }] })], /a create has no current value to approve|there is no current value to approve/]);
        else {
            cases.push([['--agreement', tmpFile({ targets: [{ id: pid(1), to: s.word, from: 7 }] })], /"from" must be the state text a preview printed/]);
            cases.push([['--agreement', tmpFile({ targets: [{ id: pid(1), to: s.word, from: 'open' }] })], /"from" must be the state text a preview printed/]);
        }
        if (s.word === null) {
            cases.push([['--id', pid(1)], /--to is required/], [['--id', pid(1), '--to', '51'], /whole number from 1 to 50/], [['--id', pid(1), '--to', '0'], /whole number from 1 to 50/],
                [['--id', pid(1), '--to', '12.5'], /whole number from 1 to 50/], [['--id', pid(1), '--to', '1e1'], /whole number from 1 to 50/],
                [['--id', pid(1), '--to', ' 12 x'], /whole number from 1 to 50/], [['--id', pid(1), '--to', '30', '--ad-to', '5'], /unknown|unexpected|--ad-to/i]);
        }
        if (s.single) {
            cases.push([['--id', ids(1, 2)], /at most 1 at a time/]);
            cases.push([['--agreement', tmpFile({ targets: [{ id: pid(1), to: s.word }, { id: pid(2), to: s.word }] })], /at most 1 at a time/]);
        } else {
            cases.push([['--id', Array.from({ length: 51 }, (_, i) => pid(i + 1)).join(','), ...T], /at most 50 at a time/]);
        }
        for (const [argv, re] of cases) {
            const r = usage(await go(name, argv, makePlatform()));
            assert.match(r.err, re, argv.join(' '));
        }
    });

    test(`${s.label}: a changed answer at the read is SCHEMA_MISMATCH and closes the transport; the help names the page transport and the outcome words`, async () => {
        const p = s.platform(s.ns, { override: (payload) => (payload.url.includes('getDeliveredProductList') ? rawAnswer(payload, { st: 0, code: 0, msg: '', data: { 0: row(1) }, total: 1 }) : undefined) });
        const r = closed(await go(name, [...s.argv(s.ns), '--execute'], p));
        assert.equal(r.code, 1);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/);
        assert.equal(p.writes.length, 0);
        const h = closed(await go(name, ['--help'], makePlatform()), 0);
        assert.match(h.out.split('\n')[0], new RegExp(`^dy buyin ${name} — .* \\(WRITE: a preview unless --execute\\)$`));
        assert.doesNotMatch(h.out, /STAGED|not registered/);
        assert.match(h.out, /the page adds its signature and its anti-forgery header/);
        assert.match(h.out, /VERIFIED_SUCCESS/);
        assert.match(h.out, /request itself|not been confirmed on the wire|Not verified/);
        assert.match(h.out, s.helpAgreement);
    });
}

test('promotion-close: the page\'s own switches — a row that does not offer 关闭 is blocked and never sent; the rows that do are written', async () => {
    const cases = [
        ['status 4', row(1, { status: 4 }), /status 4 \(抖店下架\): the page offers 关闭 only for 推广中/],
        ['status 5', row(1, { status: 5 }), /status 5 \(平台清退\)/],
        ['status 3 (策略关闭 / 商家关闭) is NOT a closed promotion', row(1, { status: 3 }), /status 3 \(策略关闭\): the page offers 关闭 only for 推广中.*not a pending close of this command.*promotion-open/],
        ['ladder commission', row(1, { cos_info: { ...row(1).cos_info, exist_ladder_cos: true } }), /ladder commission \(cos_info\.exist_ladder_cos\)/],
        ['one-day close', row(1, { is_one_day_close: true }), /is_one_day_close is set/],
        ['condition-circle strategy', row(1, { strategy_info: { ...row(1).strategy_info, kol_type: [1, 3] } }), /condition-circle strategy \(strategy_info\.kol_type 3\).*multi-level/],
        ['activity', row(1, { activity_info: { id: 1 } }), /carries activity_info/],
        ['industry-zone lock', row(1, { activity_lock_info: { lock_type: 1 } }), /activity_lock_info\.lock_type 1/],
    ];
    for (const [label, bad, re] of cases) {
        const p = makePlatform({ rows: [bad] });
        const r = closed(await go('promotion-close', ['--id', pid(1)], p));
        assert.equal(item(r, pid(1)).blocked, true, label);
        assert.match(item(r, pid(1)).detail, re, label);
        assert.equal(r.json().request, undefined, label);
        assert.equal(p.writes.length, 0, label);
        assert.notEqual(item(r, pid(1)).outcome, 'NO_CHANGE_NEEDED', label);
    }
    // a lock of another kind, a kol_type without 3, and no flags at all do not block
    for (const ok of [row(1, { activity_lock_info: { lock_type: 2 } }), row(1, { strategy_info: { ...row(1).strategy_info, kol_type: [1, 2] } }), row(1, { activity_lock_info: {} })]) {
        const r = closed(await go('promotion-close', ['--id', pid(1)], makePlatform({ rows: [ok] })));
        assert.equal(item(r, pid(1)).blocked, false);
    }
    const p = makePlatform({ rows: [row(1), row(2, { status: 4 }), row(3)] });
    const r = closed(await go('promotion-close', ['--id', ids(1, 2, 3), '--execute'], p));
    assert.deepEqual(p.writes[0].body, { promotion_ids: [promo(1), promo(3)] }, 'the request carries promotion ids — not product ids, not strategy ids');
    assert.equal(item(r, pid(2)).outcome, 'FAILED');
    assert.equal(item(r, pid(2)).notSent, true);
    assert.equal(r.json().overall, 'PARTIAL');
    assert.equal(held(p, pid(2)).is_next_day_close, false);
});

test('promotion-close: only a PENDING close (is_next_day_close true) is the requested state — a status of 3 is not; a row still open is not', async () => {
    const pending = makePlatform({ rows: [row(1)] });
    const a = closed(await go('promotion-close', ['--id', pid(1), '--execute'], pending));
    assert.equal(item(a, pid(1)).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(a, pid(1)).observedValue, 'status=2 is_next_day_close=true is_one_day_close=false');
    // a read-back that shows status 3 (a state whose meaning is unknown) is observed, never called the close
    const immediate = makePlatform({ rows: [row(1)], afterWrite: (st) => { st.rows[0].status = 3; st.rows[0].is_next_day_close = false; } });
    const b = closed(await go('promotion-close', ['--id', pid(1), '--execute'], immediate));
    assert.equal(item(b, pid(1)).outcome, 'ACCEPTED_UNVERIFIED', 'status 3 is not the pending close');
    assert.equal(item(b, pid(1)).observedValue, 'status=3 is_next_day_close=false is_one_day_close=false');
    assert.match(item(b, pid(1)).detail, /a later read shows status=3 /);
    const unrelated = makePlatform({ rows: [row(1)], write: 'ignored', afterWrite: (st) => { st.rows[0].status = 1; } });
    const c = closed(await go('promotion-close', ['--id', pid(1), '--execute'], unrelated));
    assert.equal(item(c, pid(1)).outcome, 'ACCEPTED_UNVERIFIED', 'a ban is not the requested state');
    const done = makePlatform({ rows: [row(1, { is_next_day_close: true })] });
    const d = closed(await go('promotion-close', ['--id', pid(1), '--execute'], done));
    assert.deepEqual(d.json().items.map((it) => it.outcome), ['NO_CHANGE_NEEDED']);
    assert.equal(done.writes.length, 0);
    assert.match(a.json().restoreHint, /before 00:00 the next day: buyin promotion-recover/);
    assert.match(a.json().restoreHint, /promotion-open/, 'the page\'s way for a product whose close took effect');
    // the commission is watched: a close that moved it is not a clean success
    const side = makePlatform({ rows: [row(1)], afterWrite: (st) => { st.rows[0].cos_ratio = 30; } });
    const s = closed(await go('promotion-close', ['--id', pid(1), '--execute'], side));
    assert.equal(item(s, pid(1)).outcome, 'CHANGED_WITH_SIDE_EFFECT');
    assert.match(item(s, pid(1)).detail, /cosRatio: 22 -> 30/);
});

test('promotion-open: ONE product is the row action (status 3 or 6), several are the batch (status 6 with can_re_open true) — each with the answer the page reads', async () => {
    // one product: the row's "开启" — status 3 and 6 are offered, a cleared product that cannot be re-opened is not
    for (const [label, r1, re] of [
        ['status 5', row(1, { status: 5 }), /status 5 \(平台清退\): the page's row 开启 is enabled only for status 3 and 6/],
        ['status 4', row(1, { status: 4 }), /status 4 \(抖店下架\)/],
        ['status 6, can_re_open false', row(1, { status: 6, remove_reason: { can_re_open: false } }), /remove_reason\.can_re_open is false/],
    ]) {
        const p = makePlatform({ rows: [r1] });
        const r = closed(await go('promotion-open', ['--id', pid(1)], p));
        assert.equal(item(r, pid(1)).blocked, true, label);
        assert.match(item(r, pid(1)).detail, re, label);
        assert.equal(p.writes.length, 0, label);
    }
    for (const [label, r1] of [['status 3', row(1, { status: 3 })], ['status 6 without remove_reason', row(1, { status: 6 })], ['status 6, can_re_open true', openReady(1)]]) {
        const p = makePlatform({ rows: [r1] });
        const r = closed(await go('promotion-open', ['--id', pid(1), '--execute'], p));
        assert.deepEqual(p.writes[0].body, { promotion_id: promo(1) }, label);
        assert.equal(p.writes[0].path, '/pc/api/promotion/open', label);
        assert.equal(item(r, pid(1)).outcome, 'VERIFIED_SUCCESS', label);
    }
    // the platform's own answer: data.status 1 = a strategy has to be created first, another value = a failure with data.reason
    const needs = makePlatform({ rows: [row(1, { status: 3 })], openAnswer: { status: 1 } });
    const n = closed(await go('promotion-open', ['--id', pid(1), '--execute'], needs));
    assert.equal(item(n, pid(1)).outcome, 'FAILED');
    assert.match(item(n, pid(1)).detail, /data\.status 1 — a strategy has to be created first/);
    assert.match(item(n, pid(1)).detail, /A later read confirms the value did not change/);
    assert.equal(n.code, 1);
    const reason = makePlatform({ rows: [row(1, { status: 3 })], openAnswer: { status: 7, reason: '商品暂不满足开启条件' } });
    const f = closed(await go('promotion-open', ['--id', pid(1), '--execute'], reason));
    assert.equal(item(f, pid(1)).outcome, 'FAILED');
    assert.match(item(f, pid(1)).detail, /data\.status 7 — 商品暂不满足开启条件/);
    const unreadable = makePlatform({ rows: [row(1, { status: 3 })], openAnswer: { reason: 'x' } });
    const u = closed(await go('promotion-open', ['--id', pid(1), '--execute'], unreadable));
    assert.match(u.json().anomalies.join(' | '), /data\.status is missing or not a whole number/);
    assert.equal(item(u, pid(1)).outcome, 'INDETERMINATE');
    const text = makePlatform({ rows: [row(1, { status: 3 })], openAnswer: { status: '0' } });
    const t = closed(await go('promotion-open', ['--id', pid(1), '--execute'], text));
    assert.match(t.json().anomalies.join(' | '), /data\.status is missing or not a whole number/, 'a text "0" is a changed answer, not a success');
    // several products: the batch
    const cases = [
        ['status 5', row(1, { status: 5, remove_reason: { can_re_open: true } }), /status 5 \(平台清退\): the page's batch 开启 is only for status 6/],
        ['status 4', row(1, { status: 4 }), /status 4 \(抖店下架\)/],
        ['status 3', row(1, { status: 3 }), /status 3 \(策略关闭\).*open a status-3 product on its own/],
        ['no remove_reason', row(1, { status: 6 }), /remove_reason\.can_re_open is not true/],
        ['can_re_open false', row(1, { status: 6, remove_reason: { can_re_open: false } }), /remove_reason\.can_re_open is not true/],
        ['can_re_open absent', row(1, { status: 6, remove_reason: {} }), /remove_reason\.can_re_open is not true/],
    ];
    for (const [label, bad, re] of cases) {
        const p = makePlatform({ rows: [bad, openReady(2)] });
        const r = closed(await go('promotion-open', ['--id', ids(1, 2)], p));
        assert.equal(item(r, pid(1)).blocked, true, label);
        assert.match(item(r, pid(1)).detail, re, label);
        assert.equal(p.writes.length, 0, label);
    }
    const named = makePlatform({ rows: [openReady(1), openReady(2)], write: 'partial' });
    const nm = closed(await go('promotion-open', ['--id', ids(1, 2), '--execute'], named));
    assert.equal(nm.code, 1);
    assert.equal(item(nm, pid(1)).outcome, 'FAILED');
    assert.match(item(nm, pid(1)).detail, /^该商品暂不支持开启/);
    assert.equal(item(nm, pid(2)).outcome, 'VERIFIED_SUCCESS');
    assert.equal(nm.json().overall, 'PARTIAL');
    assert.deepEqual(named.writes[0].body, { promotion_ids: [promo(1), promo(2)] });
    assert.equal(named.writes[0].path, '/pc/api/promotion/batch_open');
    const anon = makePlatform({ rows: [openReady(1), openReady(2)], write: 'partial-anon' });
    const a = closed(await go('promotion-open', ['--id', ids(1, 2), '--execute'], anon));
    assert.deepEqual(a.json().items.map((it) => it.outcome), ['INDETERMINATE', 'OBSERVED_DESIRED_STATE']);
    assert.match(a.err, /有商品暂不支持开启/, 'the platform\'s words are in a note');
    assert.equal(posts(anon).length, 1);
    // the form follows the number of products ASKED, not the number left after the run refused some
    const mixed = makePlatform({ rows: [openReady(1), row(2, { status: 4 })] });
    const m = closed(await go('promotion-open', ['--id', ids(1, 2), '--execute'], mixed));
    assert.equal(mixed.writes[0].path, '/pc/api/promotion/batch_open');
    assert.deepEqual(mixed.writes[0].body, { promotion_ids: [promo(1)] });
    assert.equal(m.json().overall, 'PARTIAL');
});

test('promotion-open: the page\'s promise that the earlier strategies come back is its banner for a platform-CLEARED product (status 5 / 6) — a status-3 preview quotes the status-3 banner and the data.status 1 possibility instead', async () => {
    const three = closed(await go('promotion-open', ['--id', pid(1)], makePlatform({ rows: [row(1, { status: 3 })] })));
    const d3 = item(three, pid(1)).detail;
    assert.doesNotMatch(d3, /in force before the clearing/, 'status 3 is not a clearing: the page says nothing about old strategies coming back');
    assert.match(d3, /The page's banner for this status says all the strategies have ended or become invalid and strategies can be added; it does not say earlier strategies come back, and the platform may answer data\.status 1 \(a strategy has to be created first: buyin promotion-strategy-create\)/);
    const six = closed(await go('promotion-open', ['--id', pid(1)], makePlatform({ rows: [openReady(1)] })));
    assert.match(item(six, pid(1)).detail, /-> open\. The page says a successful opening promotes the commission strategies that were in force before the clearing again \(its banner for a platform-cleared product\)$/);
    // the batch form (status 6 only) carries the cleared sentence for every row it sends
    const batch = closed(await go('promotion-open', ['--id', ids(1, 2)], makePlatform({ rows: [openReady(1), openReady(2)] })));
    for (const n of [1, 2]) assert.match(item(batch, pid(n)).detail, /banner for a platform-cleared product/);
    // a row that cannot be opened is blocked and carries neither sentence; a promoting row needs no change
    const blockedRow = closed(await go('promotion-open', ['--id', pid(1)], makePlatform({ rows: [row(1, { status: 4 })] })));
    assert.doesNotMatch(item(blockedRow, pid(1)).detail, /in force before the clearing|banner for this status/);
    // the help scopes the sentence the same way (and does not promise it for every row)
    const help = openCmd.help.replace(/\s+/g, ' ');
    assert.match(help, /For a platform-cleared product \(status 5 or 6\) the page says a successful opening promotes the commission strategies that were in force before the clearing again; for a status-3 product \(策略关闭\) it says no such thing/);
    assert.doesNotMatch(help, /The requested state is a row that is 推广中 \(status 2\); the page says a successful opening promotes/);
    const source = fs.readFileSync(new URL('../src/commands/buyin/promotion-open.mjs', import.meta.url), 'utf8');
    assert.doesNotMatch(source, /registered and previewable once|ready to register/);
});

test('promotion-recover: one product only; a pending close is offered, nothing pending needs no change, any other row is blocked; the commission is watched', async () => {
    const cases = [
        ['closed', row(1, { status: 3 }), /status 3 \(策略关闭\) with no close pending .*only for a pending close/],
        ['off shelf', row(1, { status: 4 }), /status 4 \(抖店下架\) with no close pending/],
        ['pending but not promoting', row(1, { status: 4, is_next_day_close: true }), /a close is pending but the row is status 4 \(抖店下架\), not 推广中/],
    ];
    for (const [label, bad, re] of cases) {
        const p = makePlatform({ rows: [bad] });
        const r = closed(await go('promotion-recover', ['--id', pid(1)], p));
        assert.equal(item(r, pid(1)).blocked, true, label);
        assert.match(item(r, pid(1)).detail, re, label);
        assert.equal(p.writes.length, 0, label);
    }
    const p = makePlatform({ rows: [row(1, { is_next_day_close: true })] });
    const r = closed(await go('promotion-recover', ['--id', pid(1), '--execute'], p));
    assert.deepEqual(p.writes[0].body, { promotion_id: promo(1) });
    assert.equal(item(r, pid(1)).outcome, 'VERIFIED_SUCCESS');
    assert.match(item(r, pid(1)).detail, /Checked unchanged: cosRatio/);
    // a write that also moved the commission is not a clean success
    const side = makePlatform({ rows: [row(1, { is_next_day_close: true })], afterWrite: (st) => { st.rows[0].cos_ratio = 30; } });
    const s = closed(await go('promotion-recover', ['--id', pid(1), '--execute'], side));
    assert.equal(item(s, pid(1)).outcome, 'CHANGED_WITH_SIDE_EFFECT');
    assert.match(item(s, pid(1)).detail, /cosRatio: 22 -> 30/);
    assert.equal(s.code, 1);
    // a preview of the state the page's 恢复推广 needs; a not-pending row is NO_CHANGE
    const none = makePlatform({ rows: [row(1)] });
    const n = closed(await go('promotion-recover', ['--id', pid(1)], none));
    assert.equal(item(n, pid(1)).outcome, 'NO_CHANGE_NEEDED');
});

// ---------------------------------------------------------------------------------------------------------------------
// Cleanup on every path, and the fixtures the tests stand on

test('every exit path closes the transport it made: results, refusals, walls, logins, mismatches and identity failures alike', async () => {
    const scenarios = [
        () => go('promotion-cos-ratio', ['--id', pid(1), '--to', '25', '--execute'], makePlatform()),
        () => go('promotion-cos-ratio', ['--id', pid(1), '--to', '25', '--execute'], makePlatform({ write: 'refuse' })),
        () => go('promotion-cos-ratio', ['--id', pid(1), '--to', '25', '--execute'], makePlatform({ write: 'wall' })),
        () => go('promotion-cos-ratio', ['--id', pid(1), '--to', '25', '--execute'], makePlatform({ write: 'login' })),
        () => go('promotion-cos-ratio', ['--id', pid(1), '--to', '25', '--execute'], makePlatform({ write: 'lost' })),
        () => go('promotion-cos-ratio', ['--id', pid(1), '--to', '25', '--execute', '--expect-shop-id', SHOP], makePlatform({ shop: '9100000000000002' })),
        () => go('promotion-cos-ratio', ['--id', pid(1), '--to', '25'], makePlatform({ override: (payload) => (payload.url.includes('getDeliveredProductList') ? rawAnswer(payload, null, { text: '' }) : undefined) })),
        () => go('promotion-close', ['--id', pid(1), '--execute'], makePlatform()),
        () => go('promotion-open', ['--id', pid(1), '--execute'], makePlatform({ rows: [openReady(1)], write: 'partial' })),
        () => go('promotion-recover', ['--id', pid(1), '--execute'], makePlatform({ rows: [row(1, { is_next_day_close: true })] })),
        () => go('promotion-delete', ['--id', pid(1), '--execute'], makePlatform({ rows: [row(1, { status: 4 })] })),
        () => go('promotion-delete', ['--id', pid(1), '--execute'], makePlatform({ rows: [row(1, { status: 4 })], write: 'wall' })),
        () => go('promotion-create', ['--id', pid(1), '--execute'], makePlatform({ rows: [], unpromoted: [pid(1)] })),
        () => go('promotion-strategy-create', ['--id', pid(1), '--to', '30', '--execute'], makePlatform({ rows: [noStrategyRow(1)] })),
        () => go('promotion-strategy-create', ['--id', pid(1), '--to', '30', '--execute'], makePlatform({ rows: [noStrategyRow(1)], write: 'login' })),
    ];
    for (const [i, scenario] of scenarios.entries()) {
        const r = await scenario();
        assert.equal(r.made, 1, `scenario ${i}: made`);
        assert.equal(r.closed, r.made, `scenario ${i}: closed`);
    }
    // a usage error makes none
    const u = await go('promotion-close', ['--id', 'abc'], makePlatform());
    assert.equal(u.made, 0);
    assert.equal(u.closed, 0);
});

test('nothing a write prints or returns carries a title, a cover, an account id or a cookie (previews and runs)', async () => {
    const p = makePlatform({ write: 'refuse' });
    const runs = [
        await go('promotion-cos-ratio', ['--id', ids(1, 2), '--to', '25'], makePlatform()),
        await go('promotion-cos-ratio', ['--id', ids(1, 2), '--to', '25', '--execute', '--expect-shop-id', SHOP], p),
        await go('promotion-close', ['--id', ids(1, 2)], makePlatform()),
        await go('promotion-delete', ['--id', ids(1, 2), '--execute'], makePlatform({ rows: [row(1, { status: 4 }), row(2, { status: 4 })] })),
        await go('promotion-create', ['--id', ids(1, 2), '--execute'], makePlatform({ rows: [], unpromoted: [pid(1), pid(2)] })),
        await go('promotion-strategy-create', ['--id', ids(1, 2), '--to', '30', '--execute'], makePlatform({ rows: [noStrategyRow(1), noStrategyRow(2)] })),
    ];
    for (const r of runs) {
        noBusinessText(r);
        assert.doesNotMatch(r.out + r.err, new RegExp(`${SHOP}|9200000000000001|sessionid|csrf|Cookie`, 'i'));
    }
});

test('--out writes the result to a file (and stdout stays empty), for a write as for a read', async () => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dy-by-out-')), 'result.json');
    const r = closed(await go('promotion-cos-ratio', ['--id', pid(1), '--to', '25', '--out', file], makePlatform()));
    assert.equal(r.code, 0, r.err);
    assert.equal(r.out, '');
    assert.match(r.err, new RegExp(`wrote ${file.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.equal(saved.command, 'promotion-cos-ratio');
    assert.equal(saved.overall, 'PREVIEW_ONLY');
});

test('cos-ratio: when nothing can be sent (every target blocked or unlocated) a run sends NOTHING and exits 1; a target that needs no change stays out of the request', async () => {
    const p = makePlatform({ rows: [row(1, { status: 4 }), row(2, { is_next_day_close: true })] });
    const r = closed(await go('promotion-cos-ratio', ['--id', ids(1, 2, 9), '--to', '25', '--execute'], p));
    assert.equal(r.code, 1);
    assert.deepEqual(p.log, ['GET /pc/api/promotion/getDeliveredProductList'], 'one read, no re-read, no write, no read-back');
    assert.deepEqual(r.json().items.map((it) => [it.outcome, it.notSent]), [['FAILED', true], ['FAILED', true], ['FAILED', true]]);
    assert.equal(r.json().platformWrites, 0);
    assert.equal(r.json().summary.wroteToPlatform, false);
    assert.equal(r.json().request, undefined, 'nothing was prepared');
    assert.deepEqual(r.json().restore, []);
    // a target already at the value stays out of the request; the other is written
    const q = makePlatform({ rows: [row(1), row(2)] });
    const two = closed(await go('promotion-cos-ratio', ['--id', ids(1, 2), '--to', '23', '--execute'], q));
    assert.equal(two.code, 0, two.err);
    assert.deepEqual(q.writes[0].body.strategy_ids, [strat(1)]);
    assert.deepEqual(two.json().items.map((it) => it.outcome), ['VERIFIED_SUCCESS', 'NO_CHANGE_NEEDED']);
    assert.equal(two.json().overall, 'VERIFIED');
    assert.deepEqual(two.json().restore.map((x) => x.targetId), [pid(1)]);
});

test('without a stand-in transport the real page transport is used and, with the debugging endpoint closed, the run fails loudly before anything is sent', async () => {
    for (const name of Object.keys(CMD)) {
        const p = makePlatform();
        const extra = name === 'promotion-cos-ratio' || name === 'promotion-strategy-create' ? ['--to', '25'] : [];
        const r = await go(name, ['--id', pid(1), ...extra, '--execute'], p, { noHook: true });
        assert.equal(r.code, 1, `${name}: ${r.err}`);
        assert.match(r.err, /CDP_UNREACHABLE/, name);
        assert.deepEqual(p.log, [], `${name}: the fake platform was never reached`);
    }
});
