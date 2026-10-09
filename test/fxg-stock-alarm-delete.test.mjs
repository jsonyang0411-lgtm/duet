import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as stockAlarmDelete from '../src/commands/fxg/stock-alarm-delete.mjs';
import { batchDelBody, batchDelRequest, readTargets, skuRulesOf, skuRulesText } from '../src/commands/fxg/stock-alarm-delete.mjs';
import { SITES } from '../src/sites.mjs';
import { runCli } from './fxg-write-helpers.mjs';
import { A1, A2, A3, OTHER_SHOP, P1, P2, P3, S11, S12, SHOP, alarmPlatform, freshAlarms } from './fxg-stock-alarm-platform.mjs';

// fxg stock-alarm-delete: the whole matrix of test/write-reference.test.mjs for a DELETE — the absence read-back, restorable: false, NO_CHANGE_NEEDED for a target that has
// no rule — through the real dispatch (io.commands), a real PageTransport over a fake DevTools connection, and a stateful fake platform that answers only in the shapes the
// page's code reads (the rules list { data, total }; the business code of POST batch_del). Every id, name and number here is made up.

const COMMANDS = { fxg: { 'stock-alarm-delete': stockAlarmDelete } };
const QUERY = 'appid=1&_bid=ffa_order&aid=4272';
const LIST = 'GET /stock/alarm/custom_setting_list';
const WRITE = 'POST /stock/alarm/custom/batch_del';
const IDENTITY = 'GET /shopuser/cb/price/shopInfo';
const RULES_P1 = 'stock<100,shortage-rate>5.5%';

const go = async (argv, state, { env } = {}) => {
    const p = alarmPlatform(state);
    const r = await runCli(['fxg', 'stock-alarm-delete', ...argv], p, COMMANDS, { env });
    assert.equal(p.closed, p.made, 'every transport that was made was closed');
    return { r, p, state };
};
const item = (r, id = P1) => r.json().items.find((it) => it.targetId === id);
const paths = (p) => p.requests.map((x) => `${x.method} ${new URL(x.url).pathname}`);
const noSecrets = (r) => assert.doesNotMatch(r.out + r.err, /FAKE-|x-secsdk|sessionid/);

test('a preview reads the rules once and deletes nothing: the rule as one line, the request a run would send, the rule ids and what the rules held', async () => {
    const { r, p, state } = await go(['--product-id', P1], freshAlarms());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(paths(p), [LIST]);
    assert.deepEqual(state.writes, []);
    const res = r.json();
    assert.equal(res.executed, false);
    assert.equal(res.overall, 'PREVIEW_ONLY');
    assert.equal(res.platformWrites, 0);
    assert.deepEqual([item(r).targetKind, item(r).currentValue, item(r).desiredValue, item(r).outcome], ['product_id', RULES_P1, 'deleted', 'PREVIEW']);
    assert.deepEqual(res.request, {
        method: 'POST', path: '/stock/alarm/custom/batch_del', query: { appid: '1', _bid: 'ffa_order', aid: '4272' },
        body: { custom_alarm_ids: ['<digits>'], appid: 1, _bid: 'ffa_order', aid: 4272 },
    });
    assert.deepEqual(res.alarmIdOf, { [P1]: A1 }, 'the rule ids that would be sent are in the result, readable');
    assert.deepEqual(res.previous, { [P1]: [{ type: 1, kind: 'stock', threshold: '100' }, { type: 3, kind: 'shortage-rate', threshold: '5.5' }] });
    assert.equal(res.subject, 'product');
    assert.match(res.note, /request: what a run with --execute would send/);
    assert.doesNotMatch(r.err, /no identity check was requested/);
    noSecrets(r);
});

test('request fidelity: the request a run sends is, literally, the one the page code builds — a list of custom_alarm_id as the platform sent them (a number stays a number), the ffa-order common fields', async () => {
    const product = await go(['--product-id', `${P1},${P2}`, '--execute'], freshAlarms());
    assert.equal(product.r.code, 0, product.r.err);
    const sent = product.p.requests.find((x) => x.method === 'POST');
    assert.equal(sent.url, `https://fxg.jinritemai.com/stock/alarm/custom/batch_del?${QUERY}`);
    assert.deepEqual(sent.headers, [['Content-Type', 'application/json;charset=UTF-8']]);
    assert.equal(sent.body, `{"custom_alarm_ids":["${A1}","${A3}"],"appid":1,"_bid":"ffa_order","aid":4272}`);
    for (const added of ['__token', '_lid', 'a_bogus', 'verifyFp', 'fp']) {
        assert.equal(new URL(sent.url).searchParams.has(added), false, added);
        assert.equal(added in product.state.writes[0].body, false, added);
    }
    const sku = await go(['--sku-id', S11, '--execute'], freshAlarms());
    assert.equal(sku.p.requests.find((x) => x.method === 'POST').body, `{"custom_alarm_ids":[${A2}],"appid":1,"_bid":"ffa_order","aid":4272}`);
    assert.equal(batchDelRequest(SITES.fxg, [A1, A2]).body, `{"custom_alarm_ids":["${A1}",${A2}],"appid":1,"_bid":"ffa_order","aid":4272}`);
    assert.deepEqual(Object.keys(batchDelBody([A1])), ['custom_alarm_ids', 'appid', '_bid', 'aid']);
});

test('a real delete: identity first, the rules read, ONE write, the read-back finds the rule gone — VERIFIED_SUCCESS; a delete has no restore, and says so on purpose', async () => {
    const { r, p, state } = await go(['--product-id', P1, '--execute', '--expect-shop-id', SHOP], freshAlarms());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(paths(p), [IDENTITY, LIST, WRITE, LIST]);
    assert.equal(state.rules.has(A1), false);
    assert.equal(state.rules.has(String(A2)), true, 'this fake platform does not cascade: the SKU-level rule of the same product is still there (a platform that cascades is a test of its own below)');
    const res = r.json();
    assert.equal(res.overall, 'VERIFIED');
    assert.equal(res.platformWrites, 1);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r).observedValue, null);
    assert.deepEqual(res.restore, [], 'restorable: false — the rule can only be created again, as a new rule');
    assert.match(res.notes.join(' '), /restore is empty on purpose/);
    assert.match(r.err, /restore is empty on purpose/);
    assert.match(res.restoreNote, /a delete cannot be undone by this tool: create the rule again with `fxg stock-alarm-set`/);
    assert.deepEqual(res.previous[P1].map((x) => x.threshold), ['100', '5.5'], 'what the deleted rule held is kept for re-creating it');
    assert.equal(res.transport.identity.verdict, 'MATCH');
    assert.deepEqual(p.ledger.map((l) => l.purpose), ['identity-precheck', 'request', 'write', 'request']);
    noSecrets(r);
});

test('what a delete cannot be followed by: a rule that holds an alarm type `fxg stock-alarm-set` cannot write (sold-out, an unknown type, a threshold outside the form\'s limits) is named in the preview and the result — never "can be created again"', async () => {
    const sold = freshAlarms();
    sold.rules.get(A3).settings.push({ alarm_type: 2 });
    sold.rules.set('8000000000000104', { alarm_id: '8000000000000104', product_id: P3, product_name: '测试商品丙', product_status: 0, sku_id: null, sku_desc: null, settings: [{ alarm_type: 9, alarm_threshold: '3' }] });
    const preview = await go(['--product-id', `${P1},${P2},${P3}`], sold);
    assert.equal(preview.r.code, 0, preview.r.err);
    const res = preview.r.json();
    assert.deepEqual(Object.keys(res.notRecreatable), [P2, P3], 'P1\'s stock + shortage-rate rule is one that stock-alarm-set can write again, one type per run');
    assert.match(res.notRecreatable[P2][0], /sold-out \(alarm type 2: the page's rule form does not offer it, so `fxg stock-alarm-set` cannot write it\)/);
    assert.match(res.notRecreatable[P3][0], /alarm type 9 \(not one this tool knows how to write\)/);
    assert.match(item(preview.r, P2).detail, /deletes the whole rule \(stock<7,sold-out\); `fxg stock-alarm-set` could NOT create it again: sold-out/);
    assert.match(item(preview.r, P1).detail, /deletes the whole rule \(stock<100,shortage-rate>5\.5%\); `fxg stock-alarm-set` can create it again, one alarm type per run, from `previous`/);
    assert.match(preview.r.err, /the rule of target\(s\) 2000000000000000202, 2000000000000000203 holds what `fxg stock-alarm-set` cannot write, so once deleted it cannot be created again by this tool/);
    // a run says it on stderr too, and the restore note does not promise a way back for those
    const run = await go(['--product-id', P2, '--execute'], sold);
    assert.equal(run.r.code, 0, run.r.err);
    assert.deepEqual(Object.keys(run.r.json().notRecreatable), [P2]);
    assert.match(run.r.err, /once deleted it cannot be created again by this tool/);
    assert.match(run.r.json().restoreNote, /only for a rule whose alarm types that command can write \(a sold-out or unknown type cannot be written back: see notRecreatable\)/);
    assert.deepEqual(run.r.json().previous[P2].map((x) => x.type), [1, 2], 'what the rule held is still kept, for the record');
    // SKU rules: shortage-rate on a SKU, two entries on a SKU and a threshold the form does not take are not writable either
    const sku = freshAlarms();
    sku.rules.get(String(A2)).settings = [{ alarm_type: 3, alarm_threshold: '5' }];
    sku.rules.set('8000000000000105', { alarm_id: '8000000000000105', product_id: P1, product_name: '测试商品甲', product_status: 0, sku_id: S12, sku_desc: '规格', settings: [{ alarm_type: 1, alarm_threshold: '2' }, { alarm_type: 3, alarm_threshold: '6' }] });
    sku.rules.set('8000000000000106', { alarm_id: '8000000000000106', product_id: P1, product_name: '测试商品甲', product_status: 0, sku_id: '1734000000000013', sku_desc: '规格', settings: [{ alarm_type: 1, alarm_threshold: '1000000' }] });
    const s = await go(['--sku-id', `${S11},${S12},1734000000000013`], sku);
    assert.match(s.r.json().notRecreatable[S11][0], /shortage-rate on a SKU \(the page offers it for products only\)/);
    assert.ok(s.r.json().notRecreatable[S12].some((x) => /more than one alarm type on a SKU/.test(x)));
    assert.match(s.r.json().notRecreatable['1734000000000013'][0], /stock<1000000 \(a threshold the page's form does not take: a whole number from 1 to 999999\)/);
    // a product's shortage-rate rule with more decimals than the form takes cannot be written back either
    const rate = freshAlarms();
    rate.rules.get(A1).settings = [{ alarm_type: 1, alarm_threshold: '100' }, { alarm_type: 3, alarm_threshold: '5.555' }];
    const r3 = await go(['--product-id', P1], rate);
    assert.deepEqual(r3.r.json().notRecreatable, { [P1]: ['shortage-rate>5.555% (a threshold the page\'s form does not take: 0.01 to 100, at most two decimals)'] });
    // nothing to say when the rule can be written again, or when there is no rule
    const plain = await go(['--product-id', `${P1},${P3}`], freshAlarms());
    assert.deepEqual(plain.r.json().notRecreatable, {});
    assert.doesNotMatch(plain.r.err, /cannot be created again by this tool/);
});

test('a SKU target deletes the SKU-level rule (the product-level rule stays); several targets go in one request; a target with no rule is NO_CHANGE_NEEDED and is left out of it', async () => {
    const sku = await go(['--sku-id', S11, '--execute'], freshAlarms());
    assert.equal(sku.r.code, 0, sku.r.err);
    assert.equal(item(sku.r, S11).targetKind, 'sku_id');
    assert.equal(item(sku.r, S11).currentValue, 'stock<20');
    assert.equal(sku.state.rules.has(String(A2)), false);
    assert.equal(sku.state.rules.has(A1), true);
    const many = await go(['--product-id', `${P1},${P2},${P3}`, '--execute'], freshAlarms());
    assert.equal(many.r.code, 0, many.r.err);
    assert.deepEqual([item(many.r, P1).outcome, item(many.r, P2).outcome, item(many.r, P3).outcome], ['VERIFIED_SUCCESS', 'VERIFIED_SUCCESS', 'NO_CHANGE_NEEDED']);
    assert.equal(item(many.r, P3).currentValue, '(none)');
    assert.deepEqual(many.state.writes[0].body.custom_alarm_ids, [A1, A3]);
    assert.equal(many.state.writes.length, 1);
    assert.deepEqual([...many.state.rules.keys()], [String(A2)], 'only the SKU rule is left');
    assert.deepEqual(Object.keys(many.r.json().alarmIdOf), [P1, P2]);
    // a SKU with no rule
    const none = await go(['--sku-id', S12, '--execute'], freshAlarms());
    assert.equal(none.r.code, 0, none.r.err);
    assert.equal(item(none.r, S12).outcome, 'NO_CHANGE_NEEDED');
    assert.deepEqual(none.state.writes, []);
    assert.equal(none.r.json().platformWrites, 0);
    assert.equal(none.r.json().overall, 'NO_CHANGE');
});

test('the approved rule (--from): the rule as the command shows it, or none; a rule that no longer reads it is STATE_CONFLICT and nothing is deleted; a preview says so and exits 0', async () => {
    const holds = await go(['--product-id', P1, '--from', RULES_P1, '--execute'], freshAlarms());
    assert.equal(holds.r.code, 0, holds.r.err);
    assert.equal(item(holds.r).outcome, 'VERIFIED_SUCCESS');
    const stale = await go(['--product-id', P1, '--from', 'stock<90', '--execute'], freshAlarms());
    assert.equal(stale.r.code, 1);
    assert.equal(item(stale.r).outcome, 'STATE_CONFLICT');
    assert.match(item(stale.r).detail, /approved baseline was stock<90, but this target currently reads stock<100,shortage-rate>5\.5%/);
    assert.deepEqual(stale.state.writes, []);
    assert.equal(stale.r.json().overall, 'REFUSED');
    const none = await go(['--product-id', P1, '--from', 'none', '--execute'], freshAlarms());
    assert.equal(item(none.r).outcome, 'STATE_CONFLICT', 'the approval said there is no rule');
    const preview = await go(['--product-id', P1, '--from', 'stock<90'], freshAlarms());
    assert.equal(preview.r.code, 0, preview.r.err);
    assert.equal(item(preview.r).outcome, 'STATE_CONFLICT');
    assert.match(preview.r.err, /\[PREVIEW\] 1 target\(s\) would be refused by a run with --execute/);
    // an approval that the rule is absent, for a target with no rule, is already the requested state
    const absent = await go(['--product-id', P3, '--from', 'none', '--execute'], freshAlarms());
    assert.equal(item(absent.r, P3).outcome, 'NO_CHANGE_NEEDED');
});

test('the rule changed between the read and the send: the conflict re-read finds it — STATE_CONFLICT, nothing deleted', async () => {
    const moving = freshAlarms('ok', { onList: (n) => { if (n === 2) moving.rules.get(A1).settings[0].alarm_threshold = '110'; } });
    const { r, p } = await go(['--product-id', P1, '--from', RULES_P1, '--execute'], moving);
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'STATE_CONFLICT');
    assert.match(item(r).detail, /state changed after approval \(approved stock<100,shortage-rate>5\.5%, now stock<110,shortage-rate>5\.5%\)/);
    assert.deepEqual(paths(p), [LIST, LIST]);
    assert.deepEqual(moving.writes, []);
});

test('the platform refuses: FAILED with its own words (an account id it repeats is masked), the read-back confirms the rule is still there, ONE write, exit 1', async () => {
    const { r, p, state } = await go(['--product-id', `${P1},${P2}`, '--execute'], freshAlarms('refuse'));
    assert.equal(r.code, 1);
    for (const id of [P1, P2]) {
        assert.equal(item(r, id).outcome, 'FAILED', id);
        assert.match(item(r, id).detail, /the platform refused this write and said why: code 40001 — 预警规则保存失败 <digits>/, id);
        assert.match(item(r, id).detail, /A later read confirms the value did not change/, id);
    }
    assert.equal(paths(p).filter((x) => x === WRITE).length, 1, 'never retried');
    assert.equal(state.rules.size, 3);
    assert.doesNotMatch(r.out + r.err, new RegExp(SHOP));
});

test('the answer is lost after the platform deleted the rule: INDETERMINATE -> read back -> OBSERVED_DESIRED_STATE, never a success, never re-sent', async () => {
    const { r, p, state } = await go(['--product-id', P1, '--execute'], freshAlarms('lost'));
    assert.equal(state.rules.has(A1), false, 'the fake platform did delete it');
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(r.err, /OUTCOME_UNKNOWN/);
    assert.equal(paths(p).filter((x) => x === WRITE).length, 1);
    assert.equal(r.json().platformWrites, 1);
    assert.deepEqual(r.json().restore, []);
});

test('the connection is lost and the platform never deleted it: counted and INDETERMINATE (the rule is still there), never "not sent"', async () => {
    const { r, state } = await go(['--product-id', P1, '--execute'], freshAlarms('lost-unapplied'));
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'INDETERMINATE');
    assert.notEqual(item(r).notSent, true);
    assert.equal(r.json().platformWrites, 1);
    assert.equal(state.rules.has(A1), true);
});

test('an empty 200 is not an answer, and neither is a server error: INDETERMINATE, and the read-back only shows what was observed', async () => {
    const empty = await go(['--product-id', P1, '--execute'], freshAlarms('empty'));
    assert.equal(item(empty.r).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(item(empty.r).detail, /the answer is not JSON \(HTTP 200, 0 bytes\)/);
    const server = await go(['--product-id', P1, '--execute'], freshAlarms('server-error'));
    assert.equal(item(server.r).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(item(server.r).detail, /HTTP 500.*a server error is not a business refusal/);
    assert.equal(server.r.code, 1);
});

test('the platform accepts and the rule is still there: ACCEPTED_UNVERIFIED with the rule in the words, exit 1; an answer that carries data as well is fine', async () => {
    const { r } = await go(['--product-id', P1, '--execute'], freshAlarms('ignored'));
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(r).detail, /a later read shows stock<100,shortage-rate>5\.5%, which is neither the previous value \(stock<100,shortage-rate>5\.5%\)|a later read still shows the previous value/);
    assert.equal(r.json().overall, 'UNCERTAIN');
    const withData = await go(['--product-id', P1, '--execute'], freshAlarms('ok-with-data'));
    assert.equal(withData.r.code, 0, withData.r.err);
    assert.equal(item(withData.r).outcome, 'VERIFIED_SUCCESS');
});

test('a wall in the write\'s answer: INDETERMINATE, no read-back, exit 76; a login answer: 77 — both say the write was sent', async () => {
    const wall = await go(['--product-id', P1, '--execute'], freshAlarms('wall'));
    assert.equal(wall.r.code, 76);
    assert.equal(item(wall.r).outcome, 'INDETERMINATE');
    assert.equal(wall.r.json().stop.kind, 'wall');
    assert.equal(wall.r.json().stop.requestSent, true);
    assert.match(wall.r.err, /RISK_CONTROL.*The write was sent/);
    assert.equal(paths(wall.p).at(-1), WRITE, 'nothing was read after the wall');
    const login = await go(['--product-id', P1, '--execute'], freshAlarms('login'));
    assert.equal(login.r.code, 77);
    assert.equal(login.r.json().stop.kind, 'login');
    assert.equal(paths(login.p).at(-1), WRITE);
});

test('a wall met by the read-back stops the run: the delete was sent, the row says the read stopped, exit 76', async () => {
    const { r, state, p } = await go(['--product-id', P1, '--execute'], freshAlarms('ok', { wallFrom: 2 }));
    assert.equal(r.code, 76);
    assert.equal(r.json().platformWrites, 1);
    assert.equal(r.json().stop.kind, 'wall');
    assert.equal(r.json().stop.requestSent, false, 'the wall came from the read, not from the write');
    assert.match(item(r).detail, /verification read stopped/);
    assert.equal(state.writes.length, 1);
    assert.deepEqual(paths(p), [LIST, WRITE, LIST]);
});

test('the page could not even start the request (sent:false): FAILED, notSent, nothing counted as a write, exit 1', async () => {
    const { r } = await go(['--product-id', P1, '--execute'], freshAlarms('not-started'));
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'FAILED');
    assert.equal(item(r).notSent, true);
    assert.equal(r.json().platformWrites, 0);
    assert.equal(r.json().summary.wroteToPlatform, false);
    assert.equal(r.json().transport.platformRequests, 1, 'only the read counts');
});

test('the anti-forgery token step stops the request: the delete was NOT sent (FAILED, notSent) — a login page is 77, a wall is 76', async () => {
    const login = await go(['--product-id', P1, '--execute'], freshAlarms('token-login'));
    assert.equal(login.r.code, 77);
    assert.equal(item(login.r).outcome, 'FAILED');
    assert.equal(item(login.r).notSent, true);
    assert.equal(login.r.json().platformWrites, 0);
    assert.equal(login.r.json().stop.requestSent, false);
    const wall = await go(['--product-id', P1, '--execute'], freshAlarms('token-wall'));
    assert.equal(wall.r.code, 76);
    assert.equal(item(wall.r).notSent, true);
});

test('another login: exit 79 and NOTHING else is sent; without --expect-* a real delete says so once and still goes out', async () => {
    const other = await go(['--product-id', P1, '--execute', '--expect-shop-id', SHOP], freshAlarms('ok', { shop: OTHER_SHOP }));
    assert.equal(other.r.code, 79);
    assert.deepEqual(paths(other.p), [IDENTITY]);
    assert.deepEqual(other.state.writes, []);
    const plain = await go(['--product-id', P1, '--execute'], freshAlarms());
    assert.equal(plain.r.code, 0, plain.r.err);
    assert.match(plain.r.err, /no identity check was requested for this write/);
    assert.equal(plain.r.json().transport.identity.verdict, 'NOT_CHECKED');
});

test('an answer that does not fit the contract stops the run before any delete (SCHEMA_MISMATCH); a rule listed twice for one product is not something to delete either', async () => {
    const bad = await go(['--product-id', P1, '--execute'], freshAlarms('ok', { listAnswer: () => ({ code: 0, data: {}, total: 0 }) }));
    assert.equal(bad.r.code, 1);
    assert.match(bad.r.err, /\[SCHEMA_MISMATCH\]/);
    assert.deepEqual(bad.state.writes, []);
    const twice = freshAlarms();
    twice.rules.set('9200000000000001', { ...twice.rules.get(A1), alarm_id: '9200000000000001' });
    const t = await go(['--product-id', P1, '--execute'], twice);
    assert.equal(t.r.code, 1);
    assert.match(t.r.err, /2 product-level alarm rules for product/);
    assert.deepEqual(t.state.writes, []);
});

test('usage errors come before anything is opened or sent (and before a transport is made)', async () => {
    const tooMany = Array.from({ length: 21 }, (_, i) => `50000000000000001${String(i).padStart(2, '0')}`).join(',');
    const cases = [
        [], ['--from', 'none'], ['--product-id', P1, '--sku-id', S11], ['--product-id', ''], ['--product-id', 'abc'], ['--product-id', '007'], ['--product-id', `${P1},${P1}`], ['--product-id', tooMany],
        ['--product-id', 'constructor'], ['--product-id', '__proto__'], ['--product-id', 'toString'], ['--sku-id', ''], ['--sku-id', 'abc'], ['--sku-id', tooMany], ['--sku-id', `${S11},${S11}`], ['--sku-id', '__proto__'],
        ['--product-id', P1, '--from', ''], ['--product-id', P1, '--from', 'STOCK<5'], ['--product-id', P1, '--from', '<script>'], ['--product-id', P1, '--from', 'x'.repeat(121)], ['--product-id', P1, '--from', 'a b'],
        ['--product-id', `${P1},${P2}`, '--from', 'none'],
        ['--product-id', P1, '--agreement', '/x'], ['--product-id', P1, '--execute=maybe'], ['--product-id', P1, '--bogus'],
        ['--product-id', P1, '--transport', 'http'], ['--product-id', P1, '--transport', 'http', '--session-file', '/x'], ['--product-id', P1, '--session-file', '/x'],
    ];
    for (const argv of cases) {
        const p = alarmPlatform(freshAlarms());
        const r = await runCli(['fxg', 'stock-alarm-delete', ...argv], p, COMMANDS);
        assert.equal(r.code, 2, `${argv.join(' ').slice(0, 130)}: ${r.err}`);
        assert.equal(p.requests.length, 0, argv.join(' ').slice(0, 130));
        assert.equal(p.made, 0, `no transport was made: ${argv.join(' ').slice(0, 130)}`);
    }
});

test('--transport http is refused: HTTP writes have never been verified; DY_TRANSPORT never turns this write into one', async () => {
    const p = alarmPlatform(freshAlarms());
    const r = await runCli(['fxg', 'stock-alarm-delete', '--product-id', P1, '--execute', '--transport', 'http'], p, COMMANDS);
    assert.equal(r.code, 2);
    assert.match(r.err, /--transport http is not available for this write command/);
    assert.equal(p.made, 0);
    const env = await go(['--product-id', P1], freshAlarms(), { env: { DY_TRANSPORT: 'http' } });
    assert.equal(env.r.code, 0, env.r.err);
});

test('readTargets: the subject, the ids, the approved rule; exported for the tests', () => {
    assert.deepEqual(readTargets({ 'product-id': `${P1},${P2}` }), { subject: 'product', ids: [P1, P2], from: null });
    assert.deepEqual(readTargets({ 'sku-id': S11, from: 'none' }), { subject: 'sku', ids: [S11], from: '(none)' });
    assert.deepEqual(readTargets({ 'sku-id': S11, from: 'stock<20' }), { subject: 'sku', ids: [S11], from: 'stock<20' });
});

test('the result and stderr carry no cookie, token, header or account id; the printed request has no headers', async () => {
    const { r } = await go(['--product-id', P1, '--execute'], freshAlarms());
    noSecrets(r);
    assert.equal(r.json().request.headers, undefined);
    assert.deepEqual(Object.keys(r.json().request).sort(), ['body', 'method', 'path', 'query']);
    assert.match(r.json().requestContentType, /application\/json/);
    assert.match(r.json().evidence, /^B:/);
    assert.doesNotMatch(r.out + r.err, new RegExp(SHOP));
});

test('help: says it is a DELETE and not a pause, what page function it drives, that it cannot be undone, the one-line rule, the evidence grade and the availability', () => {
    assert.match(stockAlarmDelete.help.split('\n')[0], /^dy fxg stock-alarm-delete — DELETE .*a delete, not a pause, CANNOT BE UNDONE here \(WRITE: a preview unless --execute\)$/);
    const text = stockAlarmDelete.help.replace(/\s+/g, ' ');
    for (const word of ['only when it holds what that command can write', 'notRecreatable', 'POST /stock/alarm/custom/batch_del', 'It is a DELETE', 'CANNOT undo that (restorable false, restore empty on purpose)', 'stock<N = 库存低于 N', 'NO_CHANGE_NEEDED (already absent', 'sent ONCE and never retried',
        '--transport http is refused', 'alarmIdOf', 'previous', 'evidence grade B', 'never executed for real']) assert.ok(text.includes(word), word);
    // what it does NOT know about SKU-level rules is said, not the opposite: no statement that they "stay" (found by both reviewers: the page's own confirmation reads as a cascade)
    assert.doesNotMatch(text, /separate and stay|and stay\b|stay untouched/);
    for (const word of ['whether the platform also removes the products\' SKU-level rules is NOT established', 'siblingSkuRules', 'CHANGED_WITH_SIDE_EFFECT, never VERIFIED_SUCCESS', 'leaves nothing to compare',
        'the printed request hides digit runs that are not a target\'s own id', 'custom_alarm_ids show as <digits>']) assert.ok(text.includes(word), word);
    // and what is another feature: the same page's 热卖预警 has its own 「删除」
    assert.match(text, /Not this command: the page's 热卖预警 \(hot-sell alarm\) — its own 「删除」 is another request on another list/);
});

// ---------------------------------------------------------------------------------------------------------------------
// The SKU-level rules under a deleted product (third-round findings: the tool asserted they stay; nothing establishes it, and the page's confirmation reads as a cascade)

test('a platform that also removes the product\'s SKU-level rules with the product-level one: CHANGED_WITH_SIDE_EFFECT with the vanished rule in the words — never VERIFIED_SUCCESS, exit 1', async () => {
    const { r, state } = await go(['--product-id', P1, '--execute'], freshAlarms('ok', { cascade: true }));
    assert.equal(state.rules.has(A1), false);
    assert.equal(state.rules.has(String(A2)), false, 'the fake platform cascaded: S11\'s SKU-level rule went with it');
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'CHANGED_WITH_SIDE_EFFECT');
    assert.match(item(r).detail, /this write ALSO changed 1 field\(s\) that were not part of it — skuLevelRules: 1734000000000011=stock<20 -> \(none\)/);
    assert.equal(r.json().overall, 'UNCERTAIN');
    assert.equal(item(r).observedValue, null, 'the product-level rule itself is gone');
    // what the vanished rule held is in the result, so it can be created again with `fxg stock-alarm-set --sku`
    assert.deepEqual(r.json().siblingSkuRules, { [P1]: [{ skuId: S11, alarmId: String(A2), rules: [{ type: 1, kind: 'stock', threshold: '20' }] }] });
    assert.deepEqual(r.json().previous[P1].map((x) => x.threshold), ['100', '5.5'], 'the product-level rule\'s content is kept as before');
    assert.match(r.err, /OUTCOME_UNKNOWN/);
});

test('the same when the SKU-level rule vanishes between the write and the read-back (the reviewer\'s scratch: the list drops it at the second read)', async () => {
    const st = freshAlarms('ok', { onList: (n) => { if (n === 2) st.rules.delete(String(A2)); } });
    const { r } = await go(['--product-id', P1, '--execute'], st);
    assert.equal(item(r).outcome, 'CHANGED_WITH_SIDE_EFFECT');
    assert.match(item(r).detail, /skuLevelRules: 1734000000000011=stock<20 -> \(none\)/);
    assert.equal(r.code, 1);
});

test('a SKU-level rule that APPEARS under the product during the run is a change too, and a threshold that moved is (a rule the request did not name changed)', async () => {
    const added = freshAlarms('ok', { onList: (n) => { if (n === 2) added.rules.set('8000000000000199', { alarm_id: '8000000000000199', product_id: P1, product_name: '测试商品甲', product_status: 0, sku_id: S12, sku_desc: '规格', settings: [{ alarm_type: 1, alarm_threshold: '4' }] }); } });
    const a = await go(['--product-id', P1, '--execute'], added);
    assert.equal(item(a.r).outcome, 'CHANGED_WITH_SIDE_EFFECT');
    assert.match(item(a.r).detail, /skuLevelRules: 1734000000000011=stock<20 -> 1734000000000011=stock<20; 1734000000000012=stock<4/);
    const moved = freshAlarms('ok', { onList: (n) => { if (n === 2) moved.rules.get(String(A2)).settings[0].alarm_threshold = '25'; } });
    const m = await go(['--product-id', P1, '--execute'], moved);
    assert.equal(item(m.r).outcome, 'CHANGED_WITH_SIDE_EFFECT');
    assert.match(item(m.r).detail, /skuLevelRules: 1734000000000011=stock<20 -> 1734000000000011=stock<25/);
});

test('a platform that leaves the SKU-level rules alone: VERIFIED_SUCCESS and the row says what was checked (the SKU-level rules the list showed, unchanged)', async () => {
    const { r, state } = await go(['--product-id', P1, '--execute'], freshAlarms());
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.match(item(r).detail, /Checked unchanged: skuLevelRules/);
    assert.equal(state.rules.has(String(A2)), true);
    // a product that has no SKU-level rule in the list: nothing to watch, and it does not pretend otherwise in the result
    const plain = await go(['--product-id', P2, '--execute'], freshAlarms());
    assert.equal(item(plain.r, P2).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(plain.r.json().siblingSkuRules, {});
    assert.doesNotMatch(plain.r.err, /SKU-level alarm rules in the list/);
});

test('a preview says before anything is sent which SKU-level rules the list holds under a product target — and that whether they go with it is not established', async () => {
    const { r, state } = await go(['--product-id', `${P1},${P2}`], freshAlarms());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(state.writes, []);
    assert.match(item(r, P1).detail, /the list also holds 1 SKU-level rule\(s\) of this product that are NOT in this request — whether the platform removes them with the product-level rule is not established, so the read-back watches them \(siblingSkuRules\)/);
    assert.doesNotMatch(item(r, P2).detail, /SKU-level rule/);
    assert.deepEqual(Object.keys(r.json().siblingSkuRules), [P1]);
    assert.equal(r.json().siblingSkuRules[P1][0].skuId, S11);
    assert.match(r.json().siblingSkuRulesNote, /NOT established/);
    assert.match(r.err, /product\(s\) 2000000000000000201 also have SKU-level alarm rules in the list \(see siblingSkuRules\); the request does not name them\. Whether the platform removes them together with the product-level rule is not established/);
    // the request itself names only the product-level rule
    assert.deepEqual(r.json().alarmIdOf, { [P1]: A1, [P2]: A3 });
});

test('a SKU target has no sibling to watch: no siblingSkuRules, no extra check; a product target with no product-level rule is NO_CHANGE_NEEDED whatever SKU rules it has', async () => {
    const sku = await go(['--sku-id', S11, '--execute'], freshAlarms());
    assert.equal(item(sku.r, S11).outcome, 'VERIFIED_SUCCESS');
    assert.equal(sku.r.json().siblingSkuRules, undefined);
    assert.doesNotMatch(item(sku.r, S11).detail, /Checked unchanged/);
    const only = freshAlarms();
    only.rules.delete(A1); // P1 keeps S11's SKU-level rule but has no product-level rule
    const p = await go(['--product-id', P1, '--execute'], only);
    assert.equal(item(p.r, P1).outcome, 'NO_CHANGE_NEEDED');
    assert.deepEqual(p.state.writes, []);
    assert.deepEqual(p.r.json().siblingSkuRules, {}, 'nothing is deleted, so nothing is at risk to list');
});

test('skuRulesOf / skuRulesText: the SKU-level rows of one product in SKU id order, as the stable text the read-back compares', () => {
    const row = (productId, skuId, rules) => ({ productId, skuId, rules });
    const rows = [row(P1, null, [{ type: 1, threshold: '100' }]), row(P1, S12, [{ type: 1, threshold: '4' }]), row(P1, S11, [{ type: 1, threshold: '20' }, { type: 3, threshold: '6' }]), row(P2, '1734000000000021', [])];
    assert.deepEqual(skuRulesOf(rows, P1).map((r) => r.skuId), [S11, S12]);
    assert.equal(skuRulesText(skuRulesOf(rows, P1)), `${S11}=stock<20,shortage-rate>6%; ${S12}=stock<4`);
    assert.equal(skuRulesText(skuRulesOf(rows, P2)), '1734000000000021=(no alarm types)');
    assert.equal(skuRulesText(skuRulesOf(rows, P3)), '(none)');
});
