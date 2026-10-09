import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as stockAlarmSet from '../src/commands/fxg/stock-alarm-set.mjs';
import { batchEditBody, batchEditRequest, parseSkuPairs, readTargets, thresholdText } from '../src/commands/fxg/stock-alarm-set.mjs';
import { SITES } from '../src/sites.mjs';
import { runCli } from './fxg-write-helpers.mjs';
import { A1, A2, A3, OTHER_SHOP, P1, P2, P3, S11, S12, S21, S31, SHOP, alarmPlatform, freshAlarms } from './fxg-stock-alarm-platform.mjs';

// fxg stock-alarm-set: the whole matrix of test/write-reference.test.mjs for a command that CREATES or CHANGES one alarm type of a rule, through the real dispatch
// (io.commands), a real PageTransport over a fake DevTools connection, and a stateful fake platform that answers only in the shapes the page's code reads (the rules
// list { data, total }; the business code of POST batch_edit). Every id, name and number here is made up.

const COMMANDS = { fxg: { 'stock-alarm-set': stockAlarmSet } };
const QUERY = 'appid=1&_bid=ffa_order&aid=4272';
const LIST = 'GET /stock/alarm/custom_setting_list';
const WRITE = 'POST /stock/alarm/custom/batch_edit';
const IDENTITY = 'GET /shopuser/cb/price/shopInfo';
const PREVIEW = 'GET /product/tproduct/previewDetail';

const go = async (argv, state, { env } = {}) => {
    const p = alarmPlatform(state);
    const r = await runCli(['fxg', 'stock-alarm-set', ...argv], p, COMMANDS, { env });
    assert.equal(p.closed, p.made, 'every transport that was made was closed');
    return { r, p, state };
};
const item = (r, id = P1) => r.json().items.find((it) => it.targetId === id);
const paths = (p) => p.requests.map((x) => `${x.method} ${new URL(x.url).pathname}`);
const noSecrets = (r) => assert.doesNotMatch(r.out + r.err, /FAKE-|x-secsdk|sessionid/);
const settingsOf = (state, id) => state.rules.get(String(id)).settings.map((s) => `${s.alarm_type}=${s.alarm_threshold}`).join(',');
const ruleOfProduct = (state, productId) => [...state.rules.values()].find((r) => r.product_id === productId && r.sku_id === null);

test('a preview reads the rules once and writes nothing: the current and requested threshold side by side, and the request a run would send', async () => {
    const { r, p, state } = await go(['--product-id', P1, '--stock-below', '150'], freshAlarms());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(paths(p), [LIST]);
    assert.deepEqual(state.writes, []);
    const res = r.json();
    assert.equal(res.executed, false);
    assert.equal(res.overall, 'PREVIEW_ONLY');
    assert.equal(res.platformWrites, 0);
    assert.deepEqual([item(r).targetKind, item(r).currentValue, item(r).desiredValue, item(r).outcome], ['product_id', '100', '150', 'PREVIEW']);
    assert.deepEqual(res.request, {
        method: 'POST', path: '/stock/alarm/custom/batch_edit', query: { appid: '1', _bid: 'ffa_order', aid: '4272' },
        // P1's rule holds a shortage-rate entry too: it goes along, as the platform listed it (the page's edit dialog submits the rule's whole list)
        body: { product_sku_id_list: [{ product_id: P1 }], alarm_setting: [{ alarm_type: 1, alarm_threshold: '150' }, { alarm_type: 3, alarm_threshold: '5.5' }], custom_subject_type: 1, appid: 1, _bid: 'ffa_order', aid: 4272 },
    });
    assert.deepEqual(res.rule, { type: 1, kind: 'stock', threshold: '150' });
    assert.match(res.note, /request: what a run with --execute would send/);
    assert.doesNotMatch(r.err, /no identity check was requested/);
    noSecrets(r);
});

test('request fidelity: the request a run sends is, literally, the one the page code builds — product targets, SKU targets, the rate rule; content type, query and key order; nothing the page SDK adds', async () => {
    // P2 holds only a stock rule and P3 has no rule: neither has another alarm type, so one alarm_setting list serves both (see the test of the rule's other types below)
    const product = await go(['--product-id', `${P2},${P3}`, '--stock-below', '150', '--execute'], freshAlarms());
    assert.equal(product.r.code, 0, product.r.err);
    const sent = product.p.requests.find((x) => x.method === 'POST');
    assert.equal(sent.url, `https://fxg.jinritemai.com/stock/alarm/custom/batch_edit?${QUERY}`);
    assert.deepEqual(sent.headers, [['Content-Type', 'application/json;charset=UTF-8']]);
    assert.equal(sent.body, `{"product_sku_id_list":[{"product_id":"${P2}"},{"product_id":"${P3}"}],"alarm_setting":[{"alarm_type":1,"alarm_threshold":"150"}],"custom_subject_type":1,"appid":1,"_bid":"ffa_order","aid":4272}`);
    for (const added of ['__token', '_lid', 'a_bogus', 'verifyFp', 'fp']) {
        assert.equal(new URL(sent.url).searchParams.has(added), false, added);
        assert.equal(added in product.state.writes[0].body, false, added);
    }
    // SKU targets: S11's SKU rule holds only a stock alarm and S12 has none, so their lists are the same too
    const sku = await go(['--sku', `${P1}:${S12},${P1}:${S11}`, '--stock-below', '30', '--execute'], freshAlarms());
    assert.equal(sku.p.requests.find((x) => x.method === 'POST').body, `{"product_sku_id_list":[{"product_id":"${P1}","sku_id":"${S12}"},{"product_id":"${P1}","sku_id":"${S11}"}],"alarm_setting":[{"alarm_type":1,"alarm_threshold":"30"}],"custom_subject_type":2,"appid":1,"_bid":"ffa_order","aid":4272}`);
    // the rate rule on a product that has no rule
    const rate = await go(['--product-id', P3, '--shortage-rate-above', '7.25', '--execute'], freshAlarms());
    assert.equal(rate.p.requests.find((x) => x.method === 'POST').body, `{"product_sku_id_list":[{"product_id":"${P3}"}],"alarm_setting":[{"alarm_type":3,"alarm_threshold":"7.25"}],"custom_subject_type":1,"appid":1,"_bid":"ffa_order","aid":4272}`);
    // the same request from the exported builders
    const built = batchEditRequest(SITES.fxg, { subject: 'product', type: 1, threshold: '150', targets: [{ productId: P2 }, { productId: P3 }] });
    assert.equal(built.body, sent.body);
    assert.equal(built.url, sent.url);
    assert.deepEqual(Object.keys(batchEditBody({ subject: 'sku', type: 1, threshold: '5', targets: [{ productId: P1, skuId: S11 }] })), ['product_sku_id_list', 'alarm_setting', 'custom_subject_type', 'appid', '_bid', 'aid']);
    // a builder given the rule's whole list sends exactly that list
    const whole = [{ alarm_type: 1, alarm_threshold: '150' }, { alarm_type: 3, alarm_threshold: '5.5' }];
    assert.deepEqual(batchEditBody({ subject: 'product', type: 1, threshold: '150', targets: [{ productId: P1 }], settings: whole }).alarm_setting, whole);
});

test('the rule\'s OTHER alarm types travel with the request, the way the page\'s own edit dialog sends them (its form starts from the row\'s whole alarm_setting and submits the whole list): the requested type replaced in place, a new type appended, every other entry exactly as the platform listed it', async () => {
    // P1's rule holds stock<100 and shortage-rate>5.5%: changing the stock threshold sends BOTH entries, in the platform's order
    const changed = await go(['--product-id', P1, '--stock-below', '150', '--execute'], freshAlarms());
    assert.equal(changed.r.code, 0, changed.r.err);
    assert.deepEqual(changed.state.writes[0].body.alarm_setting, [{ alarm_type: 1, alarm_threshold: '150' }, { alarm_type: 3, alarm_threshold: '5.5' }]);
    const rate = await go(['--product-id', P1, '--shortage-rate-above', '7', '--execute'], freshAlarms());
    assert.deepEqual(rate.state.writes[0].body.alarm_setting, [{ alarm_type: 1, alarm_threshold: '100' }, { alarm_type: 3, alarm_threshold: '7' }], 'the order of the rule is kept');
    // a type the rule does not hold yet goes to the end of the list (the page's 「添加」 pushes a new entry at the end)
    const added = await go(['--product-id', P2, '--shortage-rate-above', '5', '--execute'], freshAlarms());
    assert.deepEqual(added.state.writes[0].body.alarm_setting, [{ alarm_type: 1, alarm_threshold: '7' }, { alarm_type: 3, alarm_threshold: '5' }]);
    // entries this tool cannot write itself (a sold-out entry) and the platform's own number types go back untouched
    const odd = freshAlarms();
    odd.rules.get(A1).settings = [{ alarm_type: 3, alarm_threshold: 5.5, extra_key: 'kept' }, { alarm_type: 1, alarm_threshold: '100' }, { alarm_type: 2 }];
    const o = await go(['--product-id', P1, '--stock-below', '150', '--execute'], odd);
    // three entries are more than the page's own form takes for a product (two), so the request is not built at all
    assert.equal(item(o.r).blocked, true);
    assert.deepEqual(o.state.writes, []);
    odd.rules.get(A1).settings = [{ alarm_type: 3, alarm_threshold: 5.5, extra_key: 'kept' }, { alarm_type: 1, alarm_threshold: '100' }];
    const p = await go(['--product-id', P1, '--stock-below', '150', '--execute'], odd);
    assert.equal(p.r.code, 0, p.r.err);
    assert.deepEqual(p.state.writes[0].body.alarm_setting, [{ alarm_type: 3, alarm_threshold: 5.5, extra_key: 'kept' }, { alarm_type: 1, alarm_threshold: '150' }], 'the other entry is the platform\'s object, key for key, number stays a number');
    // the entry of the requested type keeps whatever else the platform put in it: only the threshold changes (what the page's form does when the value is edited)
    const keyed = freshAlarms();
    keyed.rules.get(A3).settings = [{ alarm_type: 1, alarm_threshold: '7', extra_key: 'kept' }];
    const k = await go(['--product-id', P2, '--stock-below', '9', '--execute'], keyed);
    assert.equal(k.r.code, 0, k.r.err);
    assert.deepEqual(k.state.writes[0].body.alarm_setting, [{ alarm_type: 1, alarm_threshold: '9', extra_key: 'kept' }]);
    const sold = freshAlarms();
    sold.rules.get(A3).settings = [{ alarm_type: 2 }];
    const s = await go(['--product-id', P2, '--stock-below', '9', '--execute'], sold);
    assert.equal(s.r.code, 0, s.r.err);
    assert.deepEqual(s.state.writes[0].body.alarm_setting, [{ alarm_type: 2 }, { alarm_type: 1, alarm_threshold: '9' }], 'a sold-out entry goes back exactly as listed');
    assert.equal(item(s.r, P2).outcome, 'VERIFIED_SUCCESS');
    // the preview says which other types are carried, and shows the whole list in the request
    const preview = await go(['--product-id', P1, '--stock-below', '150'], freshAlarms());
    assert.equal(preview.r.code, 0, preview.r.err);
    assert.match(item(preview.r).detail, /carries the rule's other alarm type\(s\) as they are: shortage-rate>5\.5%/);
    assert.deepEqual(preview.r.json().request.body.alarm_setting, [{ alarm_type: 1, alarm_threshold: '150' }, { alarm_type: 3, alarm_threshold: '5.5' }]);
    assert.deepEqual(preview.r.json().effect, { [P1]: 'threshold-changed' });
});

test('a platform that REPLACES the rule\'s whole list with the request\'s list loses nothing: the other types were sent along — VERIFIED_SUCCESS, and every type is still there (found by both reviewers: one type alone would have deleted the rest)', async () => {
    const { r, state } = await go(['--product-id', P1, '--stock-below', '150', '--execute'], freshAlarms('replace-all'));
    assert.equal(r.code, 0, r.err);
    assert.equal(settingsOf(state, A1), '1=150,3=5.5', 'the platform replaced the list by the request\'s — which carried both types');
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.match(item(r).detail, /Checked unchanged: others/);
    // a rule that holds a sold-out entry next to one stock entry: the sold-out entry survives a replacing platform too
    const sold = freshAlarms('replace-all');
    sold.rules.get(A3).settings = [{ alarm_type: 1, alarm_threshold: '7' }, { alarm_type: 2 }];
    const s = await go(['--product-id', P2, '--stock-below', '9', '--execute'], sold);
    assert.equal(s.r.code, 0, s.r.err);
    assert.deepEqual(sold.rules.get(A3).settings, [{ alarm_type: 1, alarm_threshold: '9' }, { alarm_type: 2 }]);
    assert.equal(item(s.r, P2).outcome, 'VERIFIED_SUCCESS');
});

test('targets whose rules hold DIFFERENT other alarm types cannot share one request (one alarm_setting list, one send): the first target defines the list, a target whose other types differ is blocked and never sent, and is told to run on its own', async () => {
    // P3 has no rule (no other types), P1 holds a shortage-rate rule: the list of the first (P3, just the stock entry) would have a replacing platform drop P1's shortage-rate type
    const { r, state } = await go(['--product-id', `${P3},${P1}`, '--stock-below', '150', '--execute'], freshAlarms('replace-all'));
    assert.equal(r.code, 1);
    assert.equal(item(r, P3).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r, P1).outcome, 'FAILED');
    assert.equal(item(r, P1).blocked, true);
    assert.equal(item(r, P1).notSent, true);
    assert.match(item(r, P1).detail, /its other alarm type\(s\) \(shortage-rate>5\.5%\) differ from those of target 2000000000000000203 \(none\)/);
    assert.match(item(r, P1).detail, /run it on its own/);
    assert.deepEqual(state.writes[0].body.product_sku_id_list, [{ product_id: P3 }]);
    assert.equal(settingsOf(state, A1), '1=100,3=5.5', 'the rule of the blocked target is untouched');
    assert.equal(r.json().overall, 'PARTIAL');
    // the blocked target on its own is fine
    const alone = await go(['--product-id', P1, '--stock-below', '150', '--execute'], state);
    assert.equal(alone.r.code, 0, alone.r.err);
    assert.equal(settingsOf(state, A1), '1=150,3=5.5');
    // a target that needs no change does not define the list, nor is it compared with it: P2 already holds 7, and P1's shortage-rate entry is P1's own business
    const lead = await go(['--product-id', `${P2},${P1}`, '--stock-below', '7', '--execute'], freshAlarms());
    assert.equal(lead.r.code, 0, lead.r.err);
    assert.deepEqual([item(lead.r, P2).outcome, item(lead.r, P1).outcome], ['NO_CHANGE_NEEDED', 'VERIFIED_SUCCESS']);
    assert.deepEqual(lead.state.writes[0].body.alarm_setting, [{ alarm_type: 1, alarm_threshold: '7' }, { alarm_type: 3, alarm_threshold: '5.5' }]);
    // the first target that is written defines the list, its order included
    const ordered = freshAlarms();
    ordered.rules.get(A3).settings = [{ alarm_type: 3, alarm_threshold: '5.5' }, { alarm_type: 1, alarm_threshold: '7' }]; // P2: the same types as P1, the other way round
    const two = await go(['--product-id', `${P1},${P2}`, '--stock-below', '9', '--execute'], ordered);
    assert.equal(two.r.code, 0, two.r.err);
    assert.deepEqual(two.state.writes[0].body.alarm_setting, [{ alarm_type: 1, alarm_threshold: '9' }, { alarm_type: 3, alarm_threshold: '5.5' }]);
    assert.deepEqual(two.state.writes[0].body.product_sku_id_list, [{ product_id: P1 }, { product_id: P2 }]);
    // targets with the same other types share the request
    const same = freshAlarms();
    same.rules.get(A1).settings = [{ alarm_type: 1, alarm_threshold: '100' }];
    const many = await go(['--product-id', `${P2},${P1},${P3}`, '--stock-below', '7', '--execute'], same);
    assert.equal(many.r.code, 0, many.r.err);
    assert.deepEqual([item(many.r, P2).outcome, item(many.r, P1).outcome, item(many.r, P3).outcome], ['NO_CHANGE_NEEDED', 'VERIFIED_SUCCESS', 'VERIFIED_SUCCESS']);
    assert.equal(many.state.writes.length, 1);
    // a preview names the target a run would refuse, and still exits 0
    const preview = await go(['--product-id', `${P3},${P1}`, '--stock-below', '150'], freshAlarms());
    assert.equal(preview.r.code, 0, preview.r.err);
    assert.equal(item(preview.r, P1).blocked, true);
    assert.match(item(preview.r, P1).detail, /blocked \(its other alarm type\(s\)/);
    assert.deepEqual(preview.r.json().request.body.product_sku_id_list, [{ product_id: P3 }]);
});

test('a rule that would need more entries than the page\'s own form takes (two for a product, one for a SKU) is blocked: the request cannot carry the other types safely and the page never sends such a list', async () => {
    const three = freshAlarms();
    three.rules.get(A1).settings = [{ alarm_type: 1, alarm_threshold: '100' }, { alarm_type: 2 }];
    const { r, state } = await go(['--product-id', P1, '--shortage-rate-above', '5', '--execute'], three);
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'FAILED');
    assert.equal(item(r).blocked, true);
    assert.match(item(r).detail, /the request would carry 3 alarm types; the page's own form takes at most 2 for a product/);
    assert.deepEqual(state.writes, []);
    const sku = freshAlarms();
    sku.rules.get(String(A2)).settings = [{ alarm_type: 2 }];
    const s = await go(['--sku', `${P1}:${S11}`, '--stock-below', '5', '--execute'], sku);
    assert.equal(item(s.r, S11).blocked, true);
    assert.match(item(s.r, S11).detail, /the request would carry 2 alarm types; the page's own form takes at most 1 for a SKU/);
    assert.deepEqual(s.state.writes, []);
});

test('a platform that loses the shortage-rate type anyway (a misreading of the request) is still CHANGED_WITH_SIDE_EFFECT with the move in the words — never VERIFIED', async () => {
    const { r, state } = await go(['--product-id', P1, '--stock-below', '150', '--execute'], freshAlarms('drops-type-3'));
    assert.equal(settingsOf(state, A1), '1=150', 'the fake platform dropped the other type');
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'CHANGED_WITH_SIDE_EFFECT');
    assert.match(item(r).detail, /ALSO changed 1 field\(s\) that were not part of it — others: shortage-rate>5\.5% -> /);
    assert.equal(r.json().overall, 'UNCERTAIN');
});

test('what the write does to each target, and the way back: a threshold changed (restore), a rule CREATED (delete that rule), a type ADDED to a rule that already held another (no single-type undo — stock-alarm-delete would delete the whole rule)', async () => {
    // P2 already holds a stock rule (a type is ADDED), P3 has no rule (a rule is CREATED): their other types differ, so they take one run each
    const state = freshAlarms();
    const { r } = await go(['--product-id', P2, '--shortage-rate-above', '5', '--execute'], state);
    assert.equal(r.code, 0, r.err);
    const res = r.json();
    assert.deepEqual(res.effect, { [P2]: 'type-added' });
    assert.deepEqual(res.rulesBefore, { [P2]: [{ type: 1, kind: 'stock', threshold: '7' }] }, 'what the rule held before the write, for a target that had a rule');
    assert.equal(item(r, P2).restore, null);
    assert.deepEqual(res.restore, []);
    assert.match(item(r, P2).undo, /no single-type undo with this tool: `fxg stock-alarm-delete` deletes the WHOLE rule, including the stock<7 that was there before/);
    assert.match(item(r, P2).undo, /create it again type by type from rulesBefore/);
    assert.match(r.err, /ADDED to a rule that already held another alarm type/);
    assert.match(res.restoreNote, /ADDED to a rule that already held other types \(effect "type-added"\) has no single-type undo here/);
    assert.match(res.restoreNote, /`fxg stock-alarm-delete` removes the WHOLE rule/);
    assert.deepEqual([...state.rules.values()].filter((x) => x.product_id === P2)[0].settings, [{ alarm_type: 1, alarm_threshold: '7' }, { alarm_type: 3, alarm_threshold: '5' }]);
    const created = await go(['--product-id', P3, '--shortage-rate-above', '5', '--execute'], freshAlarms());
    assert.equal(created.r.code, 0, created.r.err);
    assert.deepEqual(created.r.json().effect, { [P3]: 'created-rule' });
    assert.equal(item(created.r, P3).restore, null);
    assert.deepEqual(created.r.json().rulesBefore, {}, 'a target without a rule has nothing before');
    assert.match(item(created.r, P3).undo, /this run created the rule: `fxg stock-alarm-delete` removes it/);
    assert.doesNotMatch(created.r.err, /ADDED/);
    // a changed threshold has its restore and no extra advice
    const changed = await go(['--product-id', P2, '--stock-below', '9', '--execute'], freshAlarms());
    assert.equal(changed.r.json().effect[P2], 'threshold-changed');
    assert.deepEqual(changed.r.json().restore, [{ targetId: P2, to: '7', from: '9' }]);
    assert.equal(item(changed.r, P2).undo, undefined);
    // the preview says it before anything is sent: the effect, and the warning about the missing single-type undo
    const preview = await go(['--product-id', P2, '--shortage-rate-above', '5'], freshAlarms());
    assert.equal(preview.r.code, 0, preview.r.err);
    assert.deepEqual(preview.r.json().effect, { [P2]: 'type-added' });
    assert.equal(item(preview.r, P2).undo, undefined, 'nothing was written, so no undo advice on the row (the preview detail and the note say it beforehand)');
    assert.match(item(preview.r, P2).detail, /adds shortage-rate to the target's existing rule \(now stock<7\).*cannot remove one alarm type again/);
    assert.match(preview.r.err, /ADDED to a rule that already held another alarm type/);
    // a target that needs no change is not part of any of this
    const none = await go(['--product-id', P2, '--stock-below', '7', '--execute'], freshAlarms());
    assert.deepEqual(none.r.json().effect, {});
    assert.doesNotMatch(none.r.err, /ADDED/);
});

test('the read-back must find the rule of the pair that was asked: a rule the platform filed under another product is not "the requested threshold" — ACCEPTED_UNVERIFIED, never VERIFIED', async () => {
    const { r, state } = await go(['--sku', `${P2}:${S21}`, '--stock-below', '3', '--execute'], freshAlarms('other-product'));
    assert.equal(state.writes.length, 1);
    assert.equal(r.code, 1);
    assert.equal(item(r, S21).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(r, S21).detail, /a later read reported no value for the field this write changed/);
    assert.match(item(r, S21).detail, /the rule of SKU 1734000000000021 was found under another product than the one asked/);
});

test('a real change: identity first, the rules read, ONE write, the read-back — VERIFIED_SUCCESS, the other alarm type untouched, the old threshold kept as the restore', async () => {
    const { r, p, state } = await go(['--product-id', P1, '--stock-below', '150', '--execute', '--expect-shop-id', SHOP], freshAlarms());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(paths(p), [IDENTITY, LIST, WRITE, LIST]);
    assert.equal(state.writes.length, 1);
    assert.equal(settingsOf(state, A1), '1=150,3=5.5', 'the shortage-rate type was not touched');
    const res = r.json();
    assert.equal(res.overall, 'VERIFIED');
    assert.equal(res.platformWrites, 1);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r).observedValue, '150');
    assert.match(item(r).detail, /Checked unchanged: others/);
    assert.deepEqual(res.restore, [{ targetId: P1, to: '100', from: '150' }]);
    assert.equal(res.transport.identity.verdict, 'MATCH');
    assert.deepEqual(p.ledger.map((l) => l.purpose), ['identity-precheck', 'request', 'write', 'request']);
    // the way back: the same command with the old value, guarded by the value just written
    const back = await go(['--product-id', P1, '--stock-below', '100', '--from', '150', '--execute'], state);
    assert.equal(back.r.code, 0, back.r.err);
    assert.equal(settingsOf(state, A1), '1=100,3=5.5');
    noSecrets(r);
});

test('creating: a target with no rule has current "(none)", a rule with that alarm type appears, there is no old value to restore (restore empty, the item says null); --from none guards it', async () => {
    const { r, state } = await go(['--product-id', P3, '--stock-below', '30', '--from', 'none', '--execute'], freshAlarms());
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r, P3).currentValue, '(none)');
    assert.equal(item(r, P3).outcome, 'VERIFIED_SUCCESS');
    assert.equal(ruleOfProduct(state, P3).settings[0].alarm_threshold, '30');
    assert.deepEqual(r.json().restore, []);
    assert.equal(item(r, P3).restore, null);
    assert.match(r.json().restoreNote, /A rule this run CREATED \(effect "created-rule"\) has no old value: `fxg stock-alarm-delete` removes it/);
    // a target that already has a rule of that type is not "none"
    const stale = await go(['--product-id', P1, '--stock-below', '30', '--from', 'none', '--execute'], freshAlarms());
    assert.equal(item(stale.r).outcome, 'STATE_CONFLICT');
    assert.match(item(stale.r).detail, /approved baseline was \(none\), but this target currently reads 100/);
    assert.deepEqual(stale.state.writes, []);
});

test('SKU rules: the pair names the SKU, the SKU-level rule is the one that changes (not the product\'s), a SKU without a rule gets one, a SKU of another product is blocked and never sent', async () => {
    const { r, state } = await go(['--sku', `${P1}:${S11},${P1}:${S12}`, '--stock-below', '30', '--execute'], freshAlarms());
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r, S11).targetKind, 'sku_id');
    assert.deepEqual([item(r, S11).currentValue, item(r, S12).currentValue], ['20', '(none)']);
    assert.deepEqual([item(r, S11).outcome, item(r, S12).outcome], ['VERIFIED_SUCCESS', 'VERIFIED_SUCCESS']);
    assert.equal(settingsOf(state, A2), '1=30', 'S11\'s own rule changed');
    assert.equal(settingsOf(state, A1), '1=100,3=5.5', 'the product-level rule of P1 was not touched');
    assert.equal(state.writes[0].body.custom_subject_type, 2);
    const wrong = await go(['--sku', `${P2}:${S11}`, '--stock-below', '30', '--execute'], freshAlarms());
    assert.equal(wrong.r.code, 1);
    assert.equal(item(wrong.r, S11).outcome, 'FAILED');
    assert.equal(item(wrong.r, S11).blocked, true);
    assert.equal(item(wrong.r, S11).notSent, true);
    assert.match(item(wrong.r, S11).detail, new RegExp(`the platform lists SKU ${S11} under another product than the one given`));
    assert.deepEqual(wrong.state.writes, []);
    // the product-level lookup of P1 does not confuse the SKU rule with the product rule
    const both = await go(['--product-id', P1, '--stock-below', '100'], freshAlarms());
    assert.equal(item(both.r).outcome, 'NO_CHANGE_NEEDED', 'A1 holds 100; S11\'s 20 is another rule');
});

test('the same threshold is NO_CHANGE_NEEDED — however it is written (5.50 = 5.5) — and nothing is sent; a threshold the platform holds as a number reads the same', async () => {
    const same = await go(['--product-id', P1, '--stock-below', '100', '--execute'], freshAlarms());
    assert.equal(same.r.code, 0, same.r.err);
    assert.equal(item(same.r).outcome, 'NO_CHANGE_NEEDED');
    assert.deepEqual(same.state.writes, []);
    assert.equal(same.r.json().platformWrites, 0);
    const rate = await go(['--product-id', P1, '--shortage-rate-above', '5.50', '--execute'], freshAlarms());
    assert.equal(item(rate.r).outcome, 'NO_CHANGE_NEEDED');
    const numeric = freshAlarms();
    numeric.rules.get(A1).settings = [{ alarm_type: 1, alarm_threshold: 100 }, { alarm_type: 3, alarm_threshold: 5.5 }];
    const n = await go(['--product-id', P1, '--stock-below', '100', '--execute'], numeric);
    assert.equal(item(n.r).outcome, 'NO_CHANGE_NEEDED', 'a number and its text are the same threshold');
    assert.equal(item(n.r).currentValue, '100');
});

test('several targets in one request: each read, one write, each read back on its own; one target that already holds the threshold is left out of the request', async () => {
    // P1's rule is a stock rule only here (the same other types as P2 and P3: none), so the three can share one request
    const state = freshAlarms();
    state.rules.get(A1).settings = [{ alarm_type: 1, alarm_threshold: '100' }];
    const { r } = await go(['--product-id', `${P1},${P2},${P3}`, '--stock-below', '7', '--execute'], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual([item(r, P1).outcome, item(r, P2).outcome, item(r, P3).outcome], ['VERIFIED_SUCCESS', 'NO_CHANGE_NEEDED', 'VERIFIED_SUCCESS']);
    assert.deepEqual(state.writes[0].body.product_sku_id_list, [{ product_id: P1 }, { product_id: P3 }], 'P2 already holds 7');
    assert.equal(state.writes.length, 1);
    assert.deepEqual(r.json().restore, [{ targetId: P1, to: '100', from: '7' }], 'only the target that had an old value keeps a way back');
});

test('the approved threshold (--from) no longer holds: STATE_CONFLICT and no write; a preview says so and still exits 0; a value that holds is clean', async () => {
    const stale = await go(['--product-id', P1, '--stock-below', '150', '--from', '90', '--execute'], freshAlarms());
    assert.equal(stale.r.code, 1);
    assert.equal(item(stale.r).outcome, 'STATE_CONFLICT');
    assert.match(item(stale.r).detail, /approved baseline was 90, but this target currently reads 100/);
    assert.deepEqual(paths(stale.p), [LIST]);
    assert.deepEqual(stale.state.writes, []);
    assert.equal(stale.r.json().overall, 'REFUSED');
    const preview = await go(['--product-id', P1, '--stock-below', '150', '--from', '90'], freshAlarms());
    assert.equal(preview.r.code, 0, preview.r.err);
    assert.equal(item(preview.r).outcome, 'STATE_CONFLICT');
    assert.match(preview.r.err, /\[PREVIEW\] 1 target\(s\) would be refused by a run with --execute/);
    assert.equal(preview.r.json().request, undefined);
    const holds = await go(['--product-id', P1, '--stock-below', '150', '--from', '100'], freshAlarms());
    assert.equal(item(holds.r).outcome, 'PREVIEW');
    assert.doesNotMatch(holds.r.err, /PREVIEW\]/);
});

test('the rule changed between the read and the send: the conflict re-read finds it — STATE_CONFLICT, no write', async () => {
    const moving = freshAlarms('ok', { onList: (n) => { if (n === 2) moving.rules.get(A1).settings[0].alarm_threshold = '110'; } });
    const { r, p } = await go(['--product-id', P1, '--stock-below', '150', '--from', '100', '--execute'], moving);
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'STATE_CONFLICT');
    assert.match(item(r).detail, /state changed after approval \(approved 100, now 110\)/);
    assert.deepEqual(paths(p), [LIST, LIST]);
    assert.deepEqual(moving.writes, []);
});

test('the rule\'s OTHER alarm types changed between the read and the send (they are part of the request): the conflict re-read finds it — STATE_CONFLICT with the move in the words, no write', async () => {
    const moving = freshAlarms('replace-all', { onList: (n) => { if (n === 2) moving.rules.get(A1).settings[1].alarm_threshold = '9'; } });
    const { r, p } = await go(['--product-id', P1, '--stock-below', '150', '--from', '100', '--execute'], moving);
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'STATE_CONFLICT');
    assert.match(item(r).detail, /the rule's other alarm type\(s\) changed after the plan was read \(were shortage-rate>5\.5%, now shortage-rate>9%\): they are part of the request, so it was not sent/);
    assert.deepEqual(paths(p), [LIST, LIST]);
    assert.deepEqual(moving.writes, []);
    assert.equal(settingsOf(moving, A1), '1=100,3=9', 'the other party\'s change is not overwritten by a list read a moment ago');
});

test('the platform refuses: FAILED with its own words (an account id it repeats is masked), the read-back confirms nothing moved, ONE write, exit 1', async () => {
    const state = freshAlarms('refuse');
    state.rules.get(A1).settings = [{ alarm_type: 1, alarm_threshold: '100' }]; // P1 and P2 hold no other alarm type, so they share one request
    const { r, p } = await go(['--product-id', `${P1},${P2}`, '--stock-below', '150', '--execute'], state);
    assert.equal(r.code, 1);
    for (const id of [P1, P2]) {
        assert.equal(item(r, id).outcome, 'FAILED', id);
        assert.match(item(r, id).detail, /the platform refused this write and said why: code 40001 — 预警规则保存失败 <digits>/, id);
        assert.match(item(r, id).detail, /A later read confirms the value did not change/, id);
    }
    assert.equal(paths(p).filter((x) => x === WRITE).length, 1, 'never retried');
    assert.equal(settingsOf(state, A1), '1=100');
    assert.doesNotMatch(r.out + r.err, new RegExp(SHOP));
    assert.deepEqual(r.json().restore, []);
});

test('the answer is lost after the platform applied the write: INDETERMINATE -> read back -> OBSERVED_DESIRED_STATE, never a success, never re-sent; the restore is kept', async () => {
    const { r, p, state } = await go(['--product-id', P1, '--stock-below', '150', '--execute'], freshAlarms('lost'));
    assert.equal(settingsOf(state, A1), '1=150,3=5.5', 'the fake platform did apply it');
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(r.err, /OUTCOME_UNKNOWN/);
    assert.equal(paths(p).filter((x) => x === WRITE).length, 1);
    assert.equal(r.json().platformWrites, 1);
    assert.deepEqual(r.json().restore, [{ targetId: P1, to: '100', from: '150' }]);
});

test('the connection is lost and the platform never applied the write: counted and INDETERMINATE (the read-back shows the old threshold), never "not sent"', async () => {
    const { r, state } = await go(['--product-id', P1, '--stock-below', '150', '--execute'], freshAlarms('lost-unapplied'));
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'INDETERMINATE');
    assert.notEqual(item(r).notSent, true);
    assert.equal(r.json().platformWrites, 1);
    assert.equal(settingsOf(state, A1), '1=100,3=5.5');
});

test('an empty 200 is not an answer, and neither is a server error: INDETERMINATE, and the read-back only shows what was observed', async () => {
    const empty = await go(['--product-id', P1, '--stock-below', '150', '--execute'], freshAlarms('empty'));
    assert.equal(item(empty.r).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(item(empty.r).detail, /the answer is not JSON \(HTTP 200, 0 bytes\)/);
    const server = await go(['--product-id', P1, '--stock-below', '150', '--execute'], freshAlarms('server-error'));
    assert.equal(item(server.r).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(item(server.r).detail, /HTTP 500.*a server error is not a business refusal/);
    assert.equal(server.r.code, 1);
});

test('the platform accepts and does not apply: ACCEPTED_UNVERIFIED (the read-back still shows the old threshold), exit 1; an answer that carries data as well is fine', async () => {
    const { r } = await go(['--product-id', P1, '--stock-below', '150', '--execute'], freshAlarms('ignored'));
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(r).detail, /a later read still shows the previous value/);
    assert.equal(r.json().overall, 'UNCERTAIN');
    const withData = await go(['--product-id', P1, '--stock-below', '150', '--execute'], freshAlarms('ok-with-data'));
    assert.equal(withData.r.code, 0, withData.r.err);
    assert.equal(item(withData.r).outcome, 'VERIFIED_SUCCESS');
});

test('a wall in the write\'s answer: INDETERMINATE, no read-back, exit 76; a login answer: 77 — both say the write was sent', async () => {
    const wall = await go(['--product-id', P1, '--stock-below', '150', '--execute'], freshAlarms('wall'));
    assert.equal(wall.r.code, 76);
    assert.equal(item(wall.r).outcome, 'INDETERMINATE');
    assert.equal(wall.r.json().stop.kind, 'wall');
    assert.equal(wall.r.json().stop.requestSent, true);
    assert.match(wall.r.err, /RISK_CONTROL.*The write was sent/);
    assert.equal(paths(wall.p).at(-1), WRITE, 'nothing was read after the wall');
    const login = await go(['--product-id', P1, '--stock-below', '150', '--execute'], freshAlarms('login'));
    assert.equal(login.r.code, 77);
    assert.equal(login.r.json().stop.kind, 'login');
    assert.equal(paths(login.p).at(-1), WRITE);
});

test('a wall met by the read-back stops the run: the write was sent, the row says the read stopped, exit 76', async () => {
    const { r, state, p } = await go(['--product-id', P1, '--stock-below', '150', '--execute'], freshAlarms('ok', { wallFrom: 2 }));
    assert.equal(r.code, 76);
    assert.equal(r.json().platformWrites, 1);
    assert.equal(r.json().stop.kind, 'wall');
    assert.equal(r.json().stop.requestSent, false, 'the wall came from the read, not from the write');
    assert.match(item(r).detail, /verification read stopped/);
    assert.equal(state.writes.length, 1);
    assert.deepEqual(paths(p), [LIST, WRITE, LIST]);
});

test('the page could not even start the request (sent:false): FAILED, notSent, nothing counted as a write, exit 1', async () => {
    const { r } = await go(['--product-id', P1, '--stock-below', '150', '--execute'], freshAlarms('not-started'));
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'FAILED');
    assert.equal(item(r).notSent, true);
    assert.equal(r.json().platformWrites, 0);
    assert.equal(r.json().summary.wroteToPlatform, false);
    assert.equal(r.json().transport.platformRequests, 1, 'only the read counts');
});

test('the anti-forgery token step stops the request: the write was NOT sent (FAILED, notSent) — a login page is 77, a wall is 76', async () => {
    const login = await go(['--product-id', P1, '--stock-below', '150', '--execute'], freshAlarms('token-login'));
    assert.equal(login.r.code, 77);
    assert.equal(item(login.r).outcome, 'FAILED');
    assert.equal(item(login.r).notSent, true);
    assert.equal(login.r.json().platformWrites, 0);
    assert.equal(login.r.json().stop.requestSent, false);
    const wall = await go(['--product-id', P1, '--stock-below', '150', '--execute'], freshAlarms('token-wall'));
    assert.equal(wall.r.code, 76);
    assert.equal(item(wall.r).notSent, true);
});

test('another login: exit 79 and NOTHING else is sent — not the read, not the write; without --expect-* a real write says so once', async () => {
    const other = await go(['--product-id', P1, '--stock-below', '150', '--execute', '--expect-shop-id', SHOP], freshAlarms('ok', { shop: OTHER_SHOP }));
    assert.equal(other.r.code, 79);
    assert.deepEqual(paths(other.p), [IDENTITY]);
    assert.deepEqual(other.state.writes, []);
    const plain = await go(['--product-id', P1, '--stock-below', '150', '--execute'], freshAlarms());
    assert.equal(plain.r.code, 0, plain.r.err);
    assert.match(plain.r.err, /no identity check was requested for this write/);
    assert.equal(plain.r.json().transport.identity.verdict, 'NOT_CHECKED');
});

test('a lookup that does not fit ten pages of rules is refused (SCHEMA_MISMATCH) before anything is written — never a plan built on half a list', async () => {
    const big = freshAlarms();
    for (let i = 0; i < 205; i += 1) {
        const id = `91000000000${String(i).padStart(5, '0')}`;
        big.rules.set(id, { alarm_id: id, product_id: P3, product_name: '测试商品丙', product_status: 0, sku_id: `1734000001${String(i).padStart(6, '0')}`, sku_desc: '规格', settings: [{ alarm_type: 1, alarm_threshold: '5' }] });
    }
    const { r, p, state } = await go(['--product-id', P3, '--stock-below', '9', '--execute'], big);
    assert.equal(r.code, 1);
    assert.match(r.err, /\[SCHEMA_MISMATCH\].*do not fit 10 pages of 20/);
    assert.deepEqual(state.writes, []);
    assert.equal(p.requests.length, 10, 'ten pages were read, then it stopped');
});

test('an answer that does not fit the contract stops the run before any write (SCHEMA_MISMATCH), and so does a rule listed twice for one product', async () => {
    const bad = await go(['--product-id', P1, '--stock-below', '150', '--execute'], freshAlarms('ok', { listAnswer: () => ({ code: 0, data: {}, total: 0 }) }));
    assert.equal(bad.r.code, 1);
    assert.match(bad.r.err, /\[SCHEMA_MISMATCH\]/);
    assert.deepEqual(bad.state.writes, []);
    const twice = freshAlarms();
    twice.rules.set('9200000000000001', { ...twice.rules.get(A1), alarm_id: '9200000000000001' });
    const t = await go(['--product-id', P1, '--stock-below', '150', '--execute'], twice);
    assert.equal(t.r.code, 1);
    assert.match(t.r.err, /2 product-level alarm rules for product/);
    assert.deepEqual(t.state.writes, []);
});

test('usage errors come before anything is opened or sent (and before a transport is made)', async () => {
    const tooMany = Array.from({ length: 21 }, (_, i) => `50000000000000001${String(i).padStart(2, '0')}`).join(',');
    const tooManySkus = Array.from({ length: 21 }, (_, i) => `${P1}:${1734000000100000 + i}`).join(',');
    const ok = ['--product-id', P1];
    const cases = [
        [], ['--stock-below', '5'], ['--product-id', P1], ['--product-id', P1, '--sku', `${P1}:${S11}`, '--stock-below', '5'],
        ['--product-id', P1, '--stock-below', '5', '--shortage-rate-above', '5'], ['--sku', `${P1}:${S11}`, '--shortage-rate-above', '5'],
        ['--product-id', 'abc', '--stock-below', '5'], ['--product-id', tooMany, '--stock-below', '5'], ['--product-id', `${P1},${P1}`, '--stock-below', '5'],
        ['--product-id', 'constructor', '--stock-below', '5'], ['--product-id', '__proto__', '--stock-below', '5'], ['--product-id', 'toString', '--stock-below', '5'],
        ['--sku', S11, '--stock-below', '5'], ['--sku', `${P1}:`, '--stock-below', '5'], ['--sku', `:${S11}`, '--stock-below', '5'], ['--sku', `${P1}:${S11}:7`, '--stock-below', '5'],
        ['--sku', `0${P1}:${S11}`, '--stock-below', '5'], ['--sku', `${P1}:${S11},${P2}:${S11}`, '--stock-below', '5'], ['--sku', tooManySkus, '--stock-below', '5'], ['--sku', '', '--stock-below', '5'],
        ['--sku', `constructor:${S11}`, '--stock-below', '5'], ['--sku', `${P1}:__proto__`, '--stock-below', '5'],
        ...['', '0', '00', '01', '1000000', '1.5', '-1', '+5', '1e3', ' 5', '5 ', '0x10', 'abc', '５', 'constructor', '__proto__'].map((v) => [...ok, '--stock-below', v]),
        ...['', '0', '0.00', '0.001', '100.01', '101', '5.555', '05', '.5', '5.', '-1', '1e1', ' 5', 'abc', '__proto__'].map((v) => [...ok, '--shortage-rate-above', v]),
        [...ok, '--stock-below', '5', '--from', ''], [...ok, '--stock-below', '5', '--from', 'abc'], [...ok, '--stock-below', '5', '--from', '-1'], [...ok, '--stock-below', '5', '--from', 'None'],
        [...ok, '--stock-below', '5', '--from', '0'], ['--product-id', `${P1},${P2}`, '--stock-below', '5', '--from', '5'],
        [...ok, '--stock-below', '5', '--agreement', '/x'], [...ok, '--stock-below', '5', '--execute=maybe'], [...ok, '--stock-below', '5', '--bogus'],
        [...ok, '--stock-below', '5', '--transport', 'http'], [...ok, '--stock-below', '5', '--transport', 'http', '--session-file', '/x'], [...ok, '--stock-below', '5', '--session-file', '/x'],
    ];
    for (const argv of cases) {
        const p = alarmPlatform(freshAlarms());
        const r = await runCli(['fxg', 'stock-alarm-set', ...argv], p, COMMANDS);
        assert.equal(r.code, 2, `${argv.join(' ').slice(0, 130)}: ${r.err}`);
        assert.equal(p.requests.length, 0, argv.join(' ').slice(0, 130));
        assert.equal(p.made, 0, `no transport was made: ${argv.join(' ').slice(0, 130)}`);
    }
    // the limits themselves are fine
    for (const argv of [[...ok, '--stock-below', '1'], [...ok, '--stock-below', '999999'], [...ok, '--shortage-rate-above', '0.01'], [...ok, '--shortage-rate-above', '100'], [...ok, '--shortage-rate-above', '99.99']]) {
        const p = alarmPlatform(freshAlarms());
        const r = await runCli(['fxg', 'stock-alarm-set', ...argv], p, COMMANDS);
        assert.equal(r.code, 0, `${argv.join(' ')}: ${r.err}`);
    }
});

test('--transport http is refused: HTTP writes have never been verified; DY_TRANSPORT never turns this write into one', async () => {
    const p = alarmPlatform(freshAlarms());
    const r = await runCli(['fxg', 'stock-alarm-set', '--product-id', P1, '--stock-below', '5', '--execute', '--transport', 'http'], p, COMMANDS);
    assert.equal(r.code, 2);
    assert.match(r.err, /--transport http is not available for this write command/);
    assert.equal(p.made, 0);
    const env = await go(['--product-id', P1, '--stock-below', '5'], freshAlarms(), { env: { DY_TRANSPORT: 'http' } });
    assert.equal(env.r.code, 0, env.r.err);
});

test('readTargets / thresholdText / parseSkuPairs: what the options mean, exported for the tests', () => {
    assert.deepEqual(readTargets({ 'product-id': `${P1},${P2}`, 'stock-below': '5' }), {
        subject: 'product', type: 1, threshold: '5', from: null, targets: [{ id: P1, productId: P1, skuId: null }, { id: P2, productId: P2, skuId: null }],
    });
    assert.deepEqual(readTargets({ sku: `${P1}:${S11}`, 'stock-below': '5', from: 'none' }), { subject: 'sku', type: 1, threshold: '5', from: '(none)', targets: [{ id: S11, productId: P1, skuId: S11 }] });
    assert.deepEqual(readTargets({ 'product-id': P1, 'shortage-rate-above': '5.50', from: '5.5' }), { subject: 'product', type: 3, threshold: '5.5', from: '5.5', targets: [{ id: P1, productId: P1, skuId: null }] });
    for (const [type, text, out] of [[1, '1', '1'], [1, '999999', '999999'], [1, '0', null], [1, '1000000', null], [1, '1.0', null], [3, '0.01', '0.01'], [3, '100', '100'], [3, '100.00', '100'], [3, '99.9', '99.9'], [3, '0.00', null], [3, '100.01', null], [3, '0.001', null], [3, '05', null]]) {
        assert.equal(thresholdText(type, text), out, `${type} ${text}`);
    }
    assert.equal(thresholdText(1, 5), null, 'a number is not what the page\'s number field emits (text)');
    assert.deepEqual(parseSkuPairs(`${P1}:${S11}, ${P2}:${S21}`), [{ productId: P1, skuId: S11 }, { productId: P2, skuId: S21 }]);
    assert.deepEqual(parseSkuPairs(`${P1}:${S11},${P1}:${S12}`).map((x) => x.skuId), [S11, S12], 'a product may appear for several SKUs');
});

test('the result and stderr carry no cookie, token, header or account id; the printed request has no headers', async () => {
    const { r } = await go(['--product-id', P1, '--stock-below', '150', '--execute'], freshAlarms());
    noSecrets(r);
    assert.equal(r.json().request.headers, undefined);
    assert.deepEqual(Object.keys(r.json().request).sort(), ['body', 'method', 'path', 'query']);
    assert.match(r.json().requestContentType, /application\/json/);
    assert.match(r.json().evidence, /^B:/);
    assert.doesNotMatch(r.out + r.err, new RegExp(SHOP));
});

test('help: says what it is, what page function it drives, the two rule kinds and their limits, the overwrite semantics, the restore, the evidence grade and the availability', () => {
    assert.match(stockAlarmSet.help.split('\n')[0], /^dy fxg stock-alarm-set — .* \(WRITE: a preview unless --execute\)$/);
    const text = stockAlarmSet.help.replace(/\s+/g, ' ');
    for (const word of ['POST /stock/alarm/custom/batch_edit', '--stock-below <n>', '1 to 999999', '--shortage-rate-above <p>', '0.01 to 100', '--sku <p:s,p:s,…>', '--from <n|none>', 'sent ONCE and never retried',
        '--transport http is refused', 'There is no agreement file', 'overwrites', 'CHANGED_WITH_SIDE_EFFECT', 'Restore:', 'evidence grade B', 'never executed for real', 'shop-wide 「自定义预警」 switch is not read or changed']) {
        assert.ok(text.includes(word.replace('overwrites', 'CHANGES the threshold')) || text.includes(word), word);
    }
    // where the SKU ids come from (the page's own picker reads the product preview: `fxg sku-prices`), the pair check, the masked printout, and the feature this command is NOT (热卖预警)
    for (const word of ['The SKU ids are the ones `fxg sku-prices` shows', 'the product preview rows the page\'s own SKU picker offers', 'that they are the same is not established',
        'A SKU pair is checked before anything is planned', 'GET /product/tproduct/previewDetail', 'A pair that neither vouches for is blocked and never sent', 'skuPairs',
        'a SKU rule\'s product id shows as <digits> there', 'The page\'s 热卖预警 (hot-sell alarm) is another feature with its own list and its own add / edit / 「删除」 requests: this command does not touch it']) {
        assert.ok(text.includes(word), word);
    }
});

// ---------------------------------------------------------------------------------------------------------------------
// The <product>:<SKU> pair (third-round findings: a pair for a SKU with no rule was never checked, its product id was hidden in the printout, and a rule filed under another product read as "no change")

test('a pair nothing vouches for is blocked and never sent: a SKU with no rule that the product\'s own SKU list does not hold — FAILED, notSent, exit 1, ONE preview read, no write', async () => {
    // S12 belongs to P1: pairing it with P3 is a pair the page could never send (its SKU picker lists a product\'s own SKUs)
    const { r, p, state } = await go(['--sku', `${P3}:${S12}`, '--stock-below', '9', '--execute'], freshAlarms());
    assert.equal(r.code, 1);
    assert.equal(item(r, S12).outcome, 'FAILED');
    assert.equal(item(r, S12).blocked, true);
    assert.equal(item(r, S12).notSent, true);
    assert.match(item(r, S12).detail, /SKU 1734000000000012 is not among the SKUs the product given lists \(the product preview the page's own SKU picker reads: `fxg sku-prices`\) and has no rule listed under it: the pair is not one the page would send, so it is not sent/);
    assert.deepEqual(state.writes, [], 'nothing was written');
    assert.deepEqual(paths(p), [LIST, PREVIEW], 'the rules were read, the product\'s preview once, and nothing else');
    assert.equal(new URL(state.previewUrls[0]).searchParams.get('product_id'), P3);
    assert.equal(r.json().platformWrites, 0);
    assert.equal(r.json().skuPairs[S12].confirmedBy, 'NOT confirmed: the product\'s SKU list does not hold this SKU and the SKU has no rule listed');
    // the pair as it should be is sent
    const right = await go(['--sku', `${P1}:${S12}`, '--stock-below', '9', '--execute'], freshAlarms());
    assert.equal(right.r.code, 0, right.r.err);
    assert.deepEqual(right.state.writes[0].body.product_sku_id_list, [{ product_id: P1, sku_id: S12 }]);
    // a preview names the pair a run would refuse, and still exits 0
    const preview = await go(['--sku', `${P3}:${S12}`, '--stock-below', '9'], freshAlarms());
    assert.equal(preview.r.code, 0, preview.r.err);
    assert.equal(item(preview.r, S12).blocked, true);
    assert.match(item(preview.r, S12).detail, /^blocked \(SKU 1734000000000012 is not among the SKUs the product given lists/);
    assert.equal(preview.r.json().request, undefined, 'nothing would be sent');
});

test('a pair is vouched for by the SKU\'s own rule (no preview read) or by the product\'s SKU list (one read per such product); skuPairs says which, with the product id the printout hides', async () => {
    // S11 has a rule under P1 (that vouches for it), S12 has none (P1's preview lists it), S31 has none (P3's preview lists it): two preview reads, one per product
    const { r, p, state } = await go(['--sku', `${P1}:${S11},${P1}:${S12},${P3}:${S31}`, '--stock-below', '3', '--execute', '--expect-shop-id', SHOP], freshAlarms());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(paths(p), [IDENTITY, LIST, PREVIEW, PREVIEW, WRITE, LIST]);
    assert.deepEqual(state.previewUrls.map((u) => new URL(u).searchParams.get('product_id')).sort(), [P1, P3]);
    assert.equal(state.previewUrls.every((u) => u.endsWith(`&${QUERY}`)), true, 'the page\'s own picker request: product_id, then the order app\'s common fields');
    const pairs = r.json().skuPairs;
    assert.deepEqual(Object.keys(pairs), [S11, S12, S31]);
    assert.deepEqual([pairs[S11].productId, pairs[S12].productId, pairs[S31].productId], [P1, P1, P3]);
    assert.match(pairs[S11].confirmedBy, /^the SKU's own rule, which the platform lists under this product$/);
    assert.match(pairs[S12].confirmedBy, /^the product's SKU list \(GET \/product\/tproduct\/previewDetail/);
    // what the result shows equals what went out; the printed request hides the product id, the result's skuPairs does not
    assert.deepEqual(state.writes[0].body.product_sku_id_list, [{ product_id: P1, sku_id: S11 }, { product_id: P1, sku_id: S12 }, { product_id: P3, sku_id: S31 }]);
    assert.deepEqual(r.json().request.body.product_sku_id_list.map((x) => x.product_id), ['<digits>', '<digits>', '<digits>'], 'the printed request masks a digit run that is not a target id');
    assert.deepEqual(Object.entries(pairs).map(([sku, x]) => ({ product_id: x.productId, sku_id: sku })), state.writes[0].body.product_sku_id_list);
    assert.deepEqual([item(r, S11).outcome, item(r, S12).outcome, item(r, S31).outcome], ['VERIFIED_SUCCESS', 'VERIFIED_SUCCESS', 'VERIFIED_SUCCESS']);
    // the preview says how each pair was confirmed on the row too
    assert.match(item(r, S12).detail, /accepted|re-read shows the requested value/);
    const preview = await go(['--sku', `${P1}:${S12}`, '--stock-below', '3'], freshAlarms());
    assert.match(item(preview.r, S12).detail, /the <product>:<SKU> pair is confirmed by the product's SKU list \(GET \/product\/tproduct\/previewDetail, the read the page's SKU picker makes\)/);
    // pairs that need no preview do not read one
    const own = await go(['--sku', `${P1}:${S11}`, '--stock-below', '3'], freshAlarms());
    assert.deepEqual(paths(own.p), [LIST]);
    assert.equal(own.state.previews, 0);
    // a product-level target never reads a preview and has no skuPairs
    const product = await go(['--product-id', P1, '--stock-below', '150'], freshAlarms());
    assert.equal(product.state.previews, 0);
    assert.equal(product.r.json().skuPairs, undefined);
});

test('the preview read is a read like the others: a wall ends the run (76), a login page 77, and an answer that does not fit the contract is SCHEMA_MISMATCH — before any write, never a pair taken on faith', async () => {
    const wall = await go(['--sku', `${P1}:${S12}`, '--stock-below', '9', '--execute'], freshAlarms('ok', { previewWall: true }));
    assert.equal(wall.r.code, 76);
    assert.deepEqual(wall.state.writes, []);
    assert.deepEqual(paths(wall.p), [LIST, PREVIEW]);
    const bad = await go(['--sku', `${P1}:${S12}`, '--stock-below', '9', '--execute'], freshAlarms('ok', { previewAnswer: () => ({ code: 0, msg: 'success', data: { spec_prices: 'none' } }) }));
    assert.equal(bad.r.code, 1);
    assert.match(bad.r.err, /\[SCHEMA_MISMATCH\].*spec_prices/);
    assert.deepEqual(bad.state.writes, []);
    const stranger = await go(['--sku', `${P1}:${S12}`, '--stock-below', '9', '--execute'], freshAlarms('ok', { previewAnswer: () => ({ code: 0, msg: 'success', data: { product_id: P2, spec_prices: [] } }) }));
    assert.equal(stranger.r.code, 1);
    assert.match(stranger.r.err, /\[SCHEMA_MISMATCH\].*another product/);
    assert.deepEqual(stranger.state.writes, []);
    const login = await go(['--sku', `${P1}:${S12}`, '--stock-below', '9', '--execute'], freshAlarms('ok', { previewAnswer: () => ({ code: 10008, msg: '登录信息已失效，请重新登录~' }) }));
    assert.equal(login.r.code, 77);
    assert.deepEqual(login.state.writes, []);
});

test('a SKU whose rule the platform lists under ANOTHER product is never "already at the requested value", however the threshold reads: blocked (not NO_CHANGE_NEEDED), nothing sent — the reviewer\'s case, S11 holds 20 under P1 and is paired with P2', async () => {
    const run = await go(['--sku', `${P2}:${S11}`, '--stock-below', '20', '--execute'], freshAlarms());
    assert.equal(run.r.code, 1);
    assert.equal(item(run.r, S11).outcome, 'FAILED');
    assert.equal(item(run.r, S11).blocked, true);
    assert.equal(item(run.r, S11).notSent, true);
    assert.match(item(run.r, S11).detail, new RegExp(`the platform lists SKU ${S11} under another product than the one given`));
    assert.deepEqual(run.state.writes, []);
    assert.equal(run.r.json().platformWrites, 0);
    assert.equal(run.r.json().skuPairs[S11].confirmedBy, 'NOT confirmed: the platform lists this SKU\'s rule under another product');
    const preview = await go(['--sku', `${P2}:${S11}`, '--stock-below', '20'], freshAlarms());
    assert.equal(preview.r.code, 0, preview.r.err);
    assert.equal(item(preview.r, S11).blocked, true);
    assert.notEqual(item(preview.r, S11).outcome, 'NO_CHANGE_NEEDED');
    // the pair as it should be, at the threshold the SKU holds, IS no change
    const same = await go(['--sku', `${P1}:${S11}`, '--stock-below', '20', '--execute'], freshAlarms());
    assert.equal(same.r.code, 0, same.r.err);
    assert.equal(item(same.r, S11).outcome, 'NO_CHANGE_NEEDED');
    assert.deepEqual(same.state.writes, []);
});
