import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as designated from '../src/commands/buyin/promotion-strategy-create-designated.mjs';
import * as closeCmd from '../src/commands/buyin/promotion-strategy-close.mjs';
import { boundProblems, endLeadWords, floorWarnings, lowCosRule, lowFloorOf, orientBounds } from '../src/commands/buyin/promotion-layered-common.mjs';
import { parseAnswer, plainReason } from '../src/commands/buyin/promotion-write-common.mjs';
import { item, noStrategyRow, row } from './buyin-write-harness.mjs';
import { NOW, dataRow, layeredNavigation, makeOrientPlatform, pid, rawAnswer, runAt, strategyRow } from './buyin-promo-orient-harness.mjs';

// `buyin promotion-strategy-create-designated`: a 指定达人佣金 strategy for named creators (the layered create page's mode). The requests are what the page's own front-end code builds (grade B);
// the fake platform (test/buyin-promo-orient-harness.mjs) answers only the shapes that code shows — no answer of getPromotionData, allKolCosLimit, check/user or getStrategyKolList has ever
// been captured. The clock is fixed (ctx.now: 2026-10-20 10:00:00 Beijing time). Every run asserts that the transports it made were all closed; a usage error makes none and sends nothing.

const go = (argv, platform, opts) => runAt('promotion-strategy-create-designated', designated, argv, platform, opts);
const closed = (r, made = 1) => { assert.equal(r.made, made, 'transports made'); assert.equal(r.closed, made, 'transports closed'); return r; };
const usage = (r) => { assert.equal(r.code, 2, r.err); assert.equal(r.made, 0, 'a usage error makes no transport'); assert.deepEqual(r.platform.log, [], 'and sends nothing'); return r; };
const tmpFile = (obj, name = 'agreement.json') => { const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dy-by-designated-')), name); fs.writeFileSync(f, typeof obj === 'string' ? obj : JSON.stringify(obj)); return f; };
const ids = (...ns) => ns.map(pid).join(',');
const U1 = '7100000000000001';
const U2 = '7100000000000002';
const U3 = '7100000000000003';
const creates = (platform) => platform.writes.filter((w) => w.path === '/pc/api/strategy/create');
const posts = (platform) => platform.log.filter((l) => l.startsWith('POST'));
const drawer = (platform, productId) => platform.strategies.filter((e) => e.productId === productId).map((e) => e.row);
const fixedRatio = (c) => ({ cos_ratio: c, ladder_bar: 0, ladder_cos_ratio: 0, cos_ratio_type: 1, ad_requirement: [] });
const fixedInfo = (c) => ({ cos_ratio: c, ladder_cos_ratio: 0, cos_ratio_type: 1, ad_requirement: [] });
const creator = (uid, appId = 1128) => ({ user_id: uid, app_id: appId, kol_source: 1 });
/** allKolCosLimit's per-product entries (orien_kol_cos_ratio_limit) for the products pid(n), n in `ns`: 1 to 80 unless `over` says otherwise. A per-product (分别设置) run needs one for every product. */
const entries = (ns, over = {}) => ({ orien_kol_cos_ratio_limit: Object.fromEntries(ns.map((n) => [pid(n), { lower_limit: 1, upper_limit: 80, ...over }])) });
const expectBody = (productIds, users, ratios, infos, end = '3000-01-01 00:00:00') => ({
    is_check_swap: true, product_ids: productIds, all_kol_strategy: {}, condition_circle_strategy: [],
    orient_kol_strategy: [{ user_info: users, cos_ratio: ratios, cos_ratio_info: infos, end_time: end }],
});

// ---------------------------------------------------------------------------------------------------------------------
// The body, byte for byte

test('body: a fixed commission, the same for two products, long-term — exactly the page\'s layered builder, key order and all', async () => {
    const p = makeOrientPlatform();
    const r = closed(await go(['--id', ids(1, 2), '--uid', `${U1},${U2}`, '--to', '25', '--execute'], p));
    assert.equal(r.code, 0, r.err);
    assert.equal(creates(p).length, 1, 'one request, one send');
    const expected = expectBody(ids(1, 2), [creator(U1), creator(U2)], [fixedRatio(25), fixedRatio(25)], [fixedInfo(25), fixedInfo(25)]);
    assert.equal(JSON.stringify(creates(p)[0].body), JSON.stringify(expected));
    assert.deepEqual(Object.keys(creates(p)[0].body), ['is_check_swap', 'product_ids', 'all_kol_strategy', 'condition_circle_strategy', 'orient_kol_strategy'], 'condition_circle_strategy comes before orient_kol_strategy here (the public builder has them the other way round)');
    assert.equal(JSON.stringify(Object.keys(creates(p)[0].body.orient_kol_strategy[0])), '["user_info","cos_ratio","cos_ratio_info","end_time"]');
    assert.equal(r.json().sentAsDescribed, true);
    assert.equal(r.json().overall, 'VERIFIED');
});

test('body: a fixed commission per product and a date-time end — the arrays run in the order of product_ids; the end is the text as given', async () => {
    const p = makeOrientPlatform({ rows: [row(1), row(2), row(3)], limits: entries([1, 2, 3]) });
    const file = tmpFile({ uids: [U1], platform: 'douyin', end: '2026-12-31 23:59:59', targets: [{ id: pid(2), to: 30, note: 'second first' }, { id: pid(1), to: '12' }, { id: pid(3), to: 7 }] });
    const r = closed(await go(['--agreement', file, '--execute'], p));
    assert.equal(r.code, 0, r.err);
    const expected = expectBody(ids(2, 1, 3), [creator(U1)], [fixedRatio(30), fixedRatio(12), fixedRatio(7)], [fixedInfo(30), fixedInfo(12), fixedInfo(7)], '2026-12-31 23:59:59');
    assert.equal(JSON.stringify(creates(p)[0].body), JSON.stringify(expected));
    assert.equal(r.json().commission.mode, '分别设置');
    assert.deepEqual(r.json().items.map((i) => i.outcome), ['VERIFIED_SUCCESS', 'VERIFIED_SUCCESS', 'VERIFIED_SUCCESS']);
});

test('body: a double commission — ladder_bar is null, the second value is the 投放期佣金, ad_requirement is [] when none is given and the sorted list when it is (numbers or words)', async () => {
    const p = makeOrientPlatform();
    const plain = closed(await go(['--id', pid(1), '--uid', U1, '--to', '20/30', '--execute'], p));
    assert.equal(plain.code, 0, plain.err);
    const double = (c, s, ad) => ({ cos_ratio: c, ladder_bar: null, ladder_cos_ratio: s, cos_ratio_type: 3, ad_requirement: ad });
    const doubleInfo = (c, s, ad) => ({ cos_ratio: c, ladder_cos_ratio: s, cos_ratio_type: 3, ad_requirement: ad });
    assert.equal(JSON.stringify(creates(p)[0].body), JSON.stringify(expectBody(pid(1), [creator(U1)], [double(20, 30, [])], [doubleInfo(20, 30, [])])));
    assert.match(JSON.stringify(creates(p)[0].body), /"ladder_bar":null/);
    const q = makeOrientPlatform();
    const words = closed(await go(['--id', pid(1), '--uid', U1, '--to', '20/30', '--ad-requirement', '必须原创,真人出镜', '--execute'], q));
    assert.equal(words.code, 0, words.err);
    assert.equal(JSON.stringify(creates(q)[0].body), JSON.stringify(expectBody(pid(1), [creator(U1)], [double(20, 30, [1, 3])], [doubleInfo(20, 30, [1, 3])])));
    const n = makeOrientPlatform();
    await go(['--id', pid(1), '--uid', U1, '--to', '20/30', '--ad-requirement', '3, 1, 1', '--execute'], n);
    assert.deepEqual(creates(n)[0].body.orient_kol_strategy[0].cos_ratio[0].ad_requirement, [1, 3], 'sorted, without repeats');
    // per product: each product has its own pair, ladder_bar still null
    const m = makeOrientPlatform({ rows: [row(1), row(2)], limits: entries([1, 2]) });
    const file = tmpFile({ uids: [U1], adRequirement: [2], targets: [{ id: pid(1), to: '20/30' }, { id: pid(2), to: '15/25' }] });
    const per = closed(await go(['--agreement', file, '--execute'], m));
    assert.equal(per.code, 0, per.err);
    assert.equal(JSON.stringify(creates(m)[0].body), JSON.stringify(expectBody(ids(1, 2), [creator(U1)], [double(20, 30, [2]), double(15, 25, [2])], [doubleInfo(20, 30, [2]), doubleInfo(15, 25, [2])])));
    // dated, the same for all and per product
    const dated = makeOrientPlatform({ rows: [row(1), row(2)] });
    const sameDated = closed(await go(['--id', ids(1, 2), '--uid', U1, '--to', '20/30', '--end', '2026-12-31 23:59:59', '--execute'], dated));
    assert.equal(sameDated.code, 0, sameDated.err);
    assert.equal(JSON.stringify(creates(dated)[0].body), JSON.stringify(expectBody(ids(1, 2), [creator(U1)], [double(20, 30, []), double(20, 30, [])], [doubleInfo(20, 30, []), doubleInfo(20, 30, [])], '2026-12-31 23:59:59')));
    const perDated = makeOrientPlatform({ rows: [row(1), row(2)], limits: entries([1, 2]) });
    const perFile = tmpFile({ uids: [U1], end: '2027-01-15 08:30:00', targets: [{ id: pid(2), to: '15/25' }, { id: pid(1), to: '20/30' }] });
    closed(await go(['--agreement', perFile, '--execute'], perDated));
    assert.equal(JSON.stringify(creates(perDated)[0].body), JSON.stringify(expectBody(ids(2, 1), [creator(U1)], [double(15, 25, []), double(20, 30, [])], [doubleInfo(15, 25, []), doubleInfo(20, 30, [])], '2027-01-15 08:30:00')));
});

test('body: a ladder commission — the threshold lives in cos_ratio only, the end must be a date-time, and a long-term end is refused for it', async () => {
    const p = makeOrientPlatform();
    const r = closed(await go(['--id', pid(1), '--uid', U1, '--to', '10', '--ladder-bar', '100', '--ladder-to', '20', '--end', '2026-12-31 23:59:59', '--execute'], p));
    assert.equal(r.code, 0, r.err);
    const expected = expectBody(pid(1), [creator(U1)], [{ cos_ratio: 10, ladder_bar: 100, ladder_cos_ratio: 20, cos_ratio_type: 2, ad_requirement: [] }], [{ cos_ratio: 10, ladder_cos_ratio: 20, cos_ratio_type: 2, ad_requirement: [] }], '2026-12-31 23:59:59');
    assert.equal(JSON.stringify(creates(p)[0].body), JSON.stringify(expected));
    // per product (an agreement)
    const q = makeOrientPlatform({ rows: [row(1), row(2)] });
    const file = tmpFile({ uids: [U1], end: '2026-12-31 23:59:59', targets: [{ id: pid(1), to: { base: 10, bar: 100, to: 20 } }, { id: pid(2), to: { base: 5, bar: 50, to: 9 } }] });
    const per = closed(await go(['--agreement', file, '--execute'], q));
    assert.equal(per.code, 0, per.err);
    const body = creates(q)[0].body.orient_kol_strategy[0];
    assert.deepEqual(body.cos_ratio.map((x) => [x.cos_ratio, x.ladder_bar, x.ladder_cos_ratio, x.cos_ratio_type]), [[10, 100, 20, 2], [5, 50, 9, 2]]);
    assert.deepEqual(body.cos_ratio_info.map((x) => Object.keys(x).join()), ['cos_ratio,ladder_cos_ratio,cos_ratio_type,ad_requirement', 'cos_ratio,ladder_cos_ratio,cos_ratio_type,ad_requirement'], 'no ladder_bar in cos_ratio_info');
    // usage
    for (const argv of [
        ['--id', pid(1), '--uid', U1, '--to', '10', '--ladder-bar', '100', '--ladder-to', '20'], // a long-term end for a ladder
        ['--id', pid(1), '--uid', U1, '--to', '10', '--ladder-bar', '100', '--ladder-to', '20', '--end', 'long'],
        ['--id', pid(1), '--uid', U1, '--to', '10', '--ladder-bar', '100', '--end', '2026-12-31 23:59:59'], // incomplete
        ['--id', pid(1), '--uid', U1, '--to', '10', '--ladder-to', '20', '--end', '2026-12-31 23:59:59'],
        ['--id', pid(1), '--uid', U1, '--to', '10/20', '--ladder-bar', '100', '--ladder-to', '30', '--end', '2026-12-31 23:59:59'], // a double and a ladder at once
        ['--id', pid(1), '--uid', U1, '--to', '10', '--ladder-bar', '0', '--ladder-to', '20', '--end', '2026-12-31 23:59:59'], // threshold 1-100000
        ['--id', pid(1), '--uid', U1, '--to', '10', '--ladder-bar', '100001', '--ladder-to', '20', '--end', '2026-12-31 23:59:59'],
        ['--id', pid(1), '--uid', U1, '--to', '80', '--ladder-bar', '100', '--ladder-to', '90', '--end', '2026-12-31 23:59:59'], // default 1-79
        ['--id', pid(1), '--uid', U1, '--to', '10', '--ladder-bar', '100', '--ladder-to', '10', '--end', '2026-12-31 23:59:59'], // not above the default
        ['--id', pid(1), '--uid', U1, '--platform', 'xigua', '--to', '10', '--ladder-bar', '100', '--ladder-to', '20', '--end', '2026-12-31 23:59:59'], // 西瓜头条 has no ladder
    ]) {
        usage(await go(argv, makeOrientPlatform()));
    }
});

test('body: the platform choice is the app_id — douyin 1128 (default), xigua 13; one platform per run', async () => {
    const p = makeOrientPlatform();
    await go(['--id', pid(1), '--uid', U1, '--platform', 'xigua', '--to', '25', '--execute'], p);
    assert.deepEqual(creates(p)[0].body.orient_kol_strategy[0].user_info, [creator(U1, 13)]);
    assert.equal(p.orient.checks[0].add_users[0].app_id, 13, 'the check is asked for the same platform');
    const q = makeOrientPlatform();
    await go(['--id', pid(1), '--uid', U1, '--platform', 'douyin', '--to', '25', '--execute'], q);
    assert.equal(creates(q)[0].body.orient_kol_strategy[0].user_info[0].app_id, 1128);
    usage(await go(['--id', pid(1), '--uid', U1, '--platform', 'toutiao', '--to', '25'], makeOrientPlatform()));
    usage(await go(['--id', pid(1), '--uid', U1, '--platform', '1128', '--to', '25'], makeOrientPlatform()));
});

// ---------------------------------------------------------------------------------------------------------------------
// The creators

test('creators: digits only, comma or space separated, no duplicate, at least one, never more than 2000 — usage errors before anything is made', async () => {
    const bad = ['', ' ', '12a', 'abc', '-5', '1.5', '٣٣', `${U1},${U1}`, `${U1} ${U2} ${U1}`, ','];
    for (const uid of bad) usage(await go(['--id', pid(1), '--uid', uid, '--to', '25'], makeOrientPlatform()));
    usage(await go(['--id', pid(1), '--to', '25'], makeOrientPlatform()));
    const tooMany = Array.from({ length: 2001 }, (_, i) => String(8000000000 + i)).join(',');
    const r = usage(await go(['--id', pid(1), '--uid', tooMany, '--to', '25'], makeOrientPlatform()));
    assert.match(r.err, /never takes more than 2000/);
    const p = makeOrientPlatform();
    const ok = closed(await go(['--id', pid(1), '--uid', ` ${U1} ,${U2}  ${U3}`, '--to', '25'], p));
    assert.equal(ok.code, 0, ok.err);
    assert.deepEqual(p.orient.checks[0].add_users.map((u) => u.user_id), [U1, U2, U3]);
});

test('creators: the limit is the account\'s strategy_single_edit_limit (200 when it is 0) — more is blocked for every product and nothing is sent', async () => {
    const many = (n) => Array.from({ length: n }, (_, i) => String(8000000000 + i)).join(',');
    const over = makeOrientPlatform({ navigation: layeredNavigation({ strategy_single_edit_limit: 150 }) });
    const a = closed(await go(['--id', ids(1, 2), '--uid', many(151), '--to', '25', '--execute'], over));
    assert.equal(a.code, 1);
    assert.deepEqual(a.json().items.map((i) => i.outcome), ['FAILED', 'FAILED']);
    assert.match(item(a, pid(1)).detail, /151 creators are given but the account's strategy_single_edit_limit is 150/);
    assert.equal(creates(over).length, 0);
    assert.deepEqual(posts(over), [], 'not even the creators\' check is asked for a run that is refused');
    const exact = makeOrientPlatform({ navigation: layeredNavigation({ strategy_single_edit_limit: 150 }) });
    const b = closed(await go(['--id', pid(1), '--uid', many(150), '--to', '25', '--execute'], exact));
    assert.equal(b.code, 0, b.err);
    const zero = makeOrientPlatform({ navigation: layeredNavigation({ strategy_single_edit_limit: 0 }) });
    const c = closed(await go(['--id', pid(1), '--uid', many(201), '--to', '25'], zero));
    assert.match(item(c, pid(1)).detail, /strategy_single_edit_limit is 200/);
    const d = closed(await go(['--id', pid(1), '--uid', many(200), '--to', '25'], makeOrientPlatform({ navigation: layeredNavigation({ strategy_single_edit_limit: 0 }) })));
    assert.equal(item(d, pid(1)).blocked, false);
});

test('creators: the check is the page\'s 开始识别 — a POST { add_users, product_ids, is_check_swap } for the products that can be sent; a creator that is not a key of user_success_result blocks the run, with every platform text shown', async () => {
    const p = makeOrientPlatform({
        check: (body) => ({
            user_success_result: { [U1]: '' },
            user_result_info: { [U2]: '已选商品有2个不满足该达人带货标准，无法绑定' },
            user_error_result: { [U2]: [{ product_id: pid(1), error_reason: '达人未开通带货权限', url: 'https://example.invalid/why', confirm_text: '去处理' }] },
            user_info: { [U1]: { u_name: '测试达人一', img_url: 'https://example.invalid/1.png' } },
            ignored: body.product_ids,
        }),
    });
    const pre = closed(await go(['--id', ids(1, 2), '--uid', `${U1} ${U2}`, '--to', '25'], p));
    assert.equal(pre.code, 0, 'a preview exits 0 (a warning names what a run would refuse)');
    assert.equal(JSON.stringify(p.orient.checks[0]), JSON.stringify({ add_users: [{ app_id: 1128, user_id: U1 }, { app_id: 1128, user_id: U2 }], product_ids: ids(1, 2), is_check_swap: true }));
    assert.match(pre.err, /\[PREVIEW\] nothing would be written/);
    const out = pre.json();
    assert.deepEqual(out.items.map((i) => i.blocked), [true, true]);
    assert.match(item(pre, pid(1)).detail, /creator <digits> cannot be added \(check\/user: not a key of user_success_result\): NOT addable — reason: 已选商品有2个不满足该达人带货标准，无法绑定 — product \d+: 达人未开通带货权限 \[去处理\]/);
    const verdicts = out.creators.check.verdicts;
    assert.deepEqual(verdicts.map((v) => [v.uid, v.addable]), [[U1, true], [U2, false]]);
    assert.equal(verdicts[1].reason, '已选商品有2个不满足该达人带货标准，无法绑定');
    assert.deepEqual(verdicts[1].errors, [{ productId: pid(1), reason: '达人未开通带货权限', url: 'https://example.invalid/why', confirmText: '去处理' }]);
    const run = closed(await go(['--id', ids(1, 2), '--uid', `${U1} ${U2}`, '--to', '25', '--execute'], p));
    assert.equal(run.code, 1);
    assert.equal(creates(p).length, 0, 'a creator that fails for one product fails the whole run: nothing is sent');
    assert.equal(run.json().platformWrites, 0);
    assert.deepEqual(run.json().items.map((i) => i.outcome), ['FAILED', 'FAILED']);
});

test('creators: the platform\'s 策略变更提醒 and reasons are printed for every creator — the only place that says whether one is moved out of another strategy', async () => {
    const p = makeOrientPlatform({ reminders: { [U1]: '该达人已在指定达人策略中，提交后将从原策略移出', [U2]: '' } });
    const pre = closed(await go(['--id', pid(1), '--uid', `${U1},${U2}`, '--to', '25'], p));
    const v = pre.json().creators.check.verdicts;
    assert.equal(v[0].reminder, '该达人已在指定达人策略中，提交后将从原策略移出');
    assert.equal(v[1].reminder, null, 'an empty text is no reminder');
    assert.equal(item(pre, pid(1)).blocked, false, 'a reminder is shown, never a gate: the operator decides');
    assert.match(pre.json().effectNote, /策略变更提醒 texts.*only place where the platform says whether a creator is moved/);
    assert.match(pre.json().evidence, /grade B.*no answer of getPromotionData, allKolCosLimit \(with product ids\), check\/user, the strategy drawer's list or getStrategyKolList has ever been captured.*never been run against the platform/);
    assert.match(designated.help, /策略变更提醒 is the only place where the platform says whether a creator is moved/);
});

test('creators: the check is asked only for the products that can be sent, and only once', async () => {
    const p = makeOrientPlatform({ rows: [row(1), row(2, { status: 4 }), row(3)] });
    const r = closed(await go(['--id', ids(1, 2, 3, 4), '--uid', U1, '--to', '25'], p));
    assert.equal(p.orient.checks.length, 1);
    assert.equal(p.orient.checks[0].product_ids, ids(1, 3), 'the product with status 4 and the one without a row are not asked');
    assert.deepEqual(r.json().creators.check.askedFor, [pid(1), pid(3)]);
});

// ---------------------------------------------------------------------------------------------------------------------
// The shop's switches and the gates

test('gates: a shop whose create page is the legacy one (is_multi_level false) is refused — only the layered body is specified; the double commission needs is_ad_double_cos', async () => {
    const legacy = makeOrientPlatform({ navigation: layeredNavigation({ is_multi_level: false }) });
    const a = closed(await go(['--id', ids(1, 2), '--uid', U1, '--to', '25', '--execute'], legacy));
    assert.equal(a.code, 1);
    assert.match(item(a, pid(1)).detail, /legacy one \(is_multi_level is false\): only the layered page's body is specified/);
    assert.equal(creates(legacy).length, 0);
    assert.deepEqual(posts(legacy), [], 'no creators\' check either');
    const none = makeOrientPlatform({ navigation: layeredNavigation({ is_ad_double_cos: false }) });
    const b = closed(await go(['--id', pid(1), '--uid', U1, '--to', '20/30', '--execute'], none));
    assert.equal(b.code, 1);
    assert.match(item(b, pid(1)).detail, /not offered the double commission \(is_ad_double_cos is false\)/);
    assert.equal(creates(none).length, 0);
    const fixed = makeOrientPlatform({ navigation: layeredNavigation({ is_ad_double_cos: false }) });
    const c = closed(await go(['--id', pid(1), '--uid', U1, '--to', '25', '--execute'], fixed));
    assert.equal(c.code, 0, 'a fixed commission needs no double offer');
});

test('gates: a product that asks for the subsidy agreement is blocked and NEVER signed for — the others are sent', async () => {
    const p = makeOrientPlatform({ data: (rows) => Object.fromEntries(rows.map((r) => [r.product_id, dataRow(r, r.product_id === pid(1) ? { need_show_subsidy_agreement: true } : {})])) });
    const r = closed(await go(['--id', ids(1, 2), '--uid', U1, '--to', '25', '--execute'], p));
    assert.equal(item(r, pid(1)).outcome, 'FAILED');
    assert.equal(item(r, pid(1)).notSent, true);
    assert.match(item(r, pid(1)).detail, /asks for the 《精选联盟服务协议补充协议》 \(need_show_subsidy_agreement\).*never signs an agreement/);
    assert.equal(item(r, pid(2)).outcome, 'VERIFIED_SUCCESS');
    assert.equal(creates(p)[0].body.product_ids, pid(2));
    assert.equal(p.orient.checks[0].product_ids, pid(2), 'the creators are not judged against the blocked product');
    assert.ok(!p.log.some((l) => /shop_agreement/.test(l)), 'no request to the agreement endpoint, ever');
    assert.equal(r.json().overall, 'PARTIAL');
});

test('gates: a product the create form does not get (absent from getPromotionData) is blocked; the answer may be a map or a list', async () => {
    const p = makeOrientPlatform({ data: (rows) => Object.fromEntries(rows.filter((r) => r.product_id !== pid(2)).map((r) => [r.product_id, dataRow(r)])) });
    const r = closed(await go(['--id', ids(1, 2), '--uid', U1, '--to', '25', '--execute'], p));
    assert.match(item(r, pid(2)).detail, /not among the products the create form gets \(getPromotionData\).*商品状态异常/);
    assert.equal(item(r, pid(1)).outcome, 'VERIFIED_SUCCESS');
    const list = makeOrientPlatform({ data: (rows) => rows.map((r) => dataRow(r)) });
    const l = closed(await go(['--id', ids(1, 2), '--uid', U1, '--to', '25', '--execute'], list));
    assert.equal(l.code, 0, l.err);
    assert.equal(l.json().overall, 'VERIFIED');
});

test('gates: the rows — a product with no row, or with a status other than 2 or 3, is refused; a product that ALREADY has a public commission is the normal case (the opposite of the public create)', async () => {
    const p = makeOrientPlatform({ rows: [row(1), row(2, { status: 4 }), noStrategyRow(3), row(4, { status: 6 })] });
    const r = closed(await go(['--id', ids(1, 2, 3, 4, 9), '--uid', U1, '--to', '25', '--execute'], p));
    assert.equal(creates(p)[0].body.product_ids, ids(1, 3), 'a promoted product with an all-creator strategy and a status-3 one without are sent');
    assert.match(item(r, pid(2)).detail, /status 4 \(抖店下架\): the page's 批量新增策略 is enabled only for status 2 and 3/);
    assert.match(item(r, pid(4)).detail, /status 6/);
    assert.equal(item(r, pid(9)).unlocated, true);
    assert.match(item(r, pid(9)).detail, /no row for product \d+ in 已推广商品/);
    assert.deepEqual([1, 2, 3, 4, 9].map((n) => item(r, pid(n)).outcome), ['VERIFIED_SUCCESS', 'FAILED', 'VERIFIED_SUCCESS', 'FAILED', 'FAILED']);
    assert.equal(r.json().overall, 'PARTIAL');
    assert.equal(r.code, 1);
});

test('gates: 样品规则 is never saved — a product whose match_sample is false is said in the preview, not blocked, and nothing goes to the sample endpoint', async () => {
    const conf = (n, matchSample) => ({ ...row(n).apply_sample_conf, match_sample: matchSample });
    const p = makeOrientPlatform({ rows: [row(1, { apply_sample_conf: conf(1, false) }), row(2, { apply_sample_conf: conf(2, true) })] });
    const pre = closed(await go(['--id', ids(1, 2), '--uid', U1, '--to', '25'], p));
    assert.match(item(pre, pid(1)).detail, /WARNING 样品规则: match_sample is false for this product — the page forces its 样品规则 step first, this command never saves sample rules/);
    assert.doesNotMatch(item(pre, pid(2)).detail, /WARNING/);
    assert.equal(item(pre, pid(1)).blocked, false);
    assert.deepEqual(pre.json().sampleRules, { saved: false, matchSampleFalse: [pid(1)], note: 'this command never saves sample rules (the page\'s 样品规则 step is a separate write)' });
    const run = closed(await go(['--id', ids(1, 2), '--uid', U1, '--to', '25', '--execute'], p));
    assert.equal(run.code, 0, run.err);
    assert.ok(!p.log.some((l) => /apply_sample_pc_api/.test(l)), 'no sample request at all');
    assert.equal(creates(p).length, 1);
});

// ---------------------------------------------------------------------------------------------------------------------
// The end time, with the clock fixed at 2026-10-20 10:00:00 Beijing time

test('end time: long (default), or a date-time at least 3 minutes ahead in Beijing time — 180 seconds is enough, 179 is not', async () => {
    const at = (end) => go(['--id', pid(1), '--uid', U1, '--to', '25', '--end', end], makeOrientPlatform());
    const ok = closed(await at('2026-10-20 10:03:00'));
    assert.equal(ok.json().request.body.orient_kol_strategy[0].end_time, '2026-10-20 10:03:00');
    assert.equal(ok.json().end.longTerm, false);
    assert.match(usage(await at('2026-10-20 10:02:59')).err, /less than 3 minutes from now/);
    usage(await at('2026-10-20 09:59:00'));
    usage(await at('2026-10-19 12:00:00'));
    usage(await at('2026-10-20'));
    usage(await at('2026-10-20T12:00:00'));
    usage(await at('2026-02-30 10:00:00'));
    usage(await at('2027-13-01 10:00:00'));
    usage(await at('2027-01-01 24:00:00'));
    usage(await at('tomorrow'));
    const long = closed(await at('long'));
    assert.equal(long.json().request.body.orient_kol_strategy[0].end_time, '3000-01-01 00:00:00');
    assert.equal(long.json().end.longTerm, true);
    const dflt = closed(await go(['--id', pid(1), '--uid', U1, '--to', '25'], makeOrientPlatform()));
    assert.equal(dflt.json().request.body.orient_kol_strategy[0].end_time, '3000-01-01 00:00:00');
    // another clock moves the boundary
    const later = await go(['--id', pid(1), '--uid', U1, '--to', '25', '--end', '2026-10-20 10:03:00'], makeOrientPlatform(), { now: () => NOW + 60_000 });
    assert.equal(later.code, 2);
});

// ---------------------------------------------------------------------------------------------------------------------
// The page's bounds

test('bounds: the unified form takes 0 to the activity cap (80 without one); the per-product table takes the product\'s own limits — a value outside is blocked with the range and where it comes from', async () => {
    const limits = { orien_kol_cos_ratio_limit: { [pid(1)]: { lower_limit: 5, upper_limit: 60 }, [pid(2)]: { lower_limit: 1, upper_limit: 40 } } };
    // unified: min 0, max 80 — 3 is fine though lower_limit is 5
    const same = makeOrientPlatform({ limits });
    const a = closed(await go(['--id', ids(1, 2), '--uid', U1, '--to', '3', '--execute'], same));
    assert.equal(a.code, 0, a.err);
    const over = makeOrientPlatform({ limits });
    const b = closed(await go(['--id', ids(1, 2), '--uid', U1, '--to', '81'], over));
    assert.match(item(b, pid(1)).detail, /the commission 81 is outside the page's range 0-80 \(the page's unified form: 0 to 80\)/);
    // per product: product 1's own limits are 5..60, product 2's 1..40
    const file = (a1, a2) => tmpFile({ uids: [U1], targets: [{ id: pid(1), to: a1 }, { id: pid(2), to: a2 }] });
    const diff = makeOrientPlatform({ limits });
    const c = closed(await go(['--agreement', file(3, 41)], diff));
    assert.match(item(c, pid(1)).detail, /the commission 3 is outside the page's range 5-60 \(this product's limit entry: 5 to 60\)/);
    assert.match(item(c, pid(2)).detail, /the commission 41 is outside the page's range 1-40/);
    const ok = makeOrientPlatform({ limits });
    const d = closed(await go(['--agreement', file(6, 40), '--execute'], ok));
    assert.equal(d.code, 0, d.err);
    // an activity cap: upper_limit_type 2 with activity_upper_limit 3000 is a cap of 30
    const act = makeOrientPlatform({ limits: { orien_kol_cos_ratio_limit: { [pid(1)]: { lower_limit: 1, upper_limit: 80, upper_limit_type: 2, activity_upper_limit: 3000 } } } });
    const e = closed(await go(['--id', pid(1), '--uid', U1, '--to', '31'], act));
    assert.match(item(e, pid(1)).detail, /the commission 31 is outside the page's range 0-30 \(the page's unified form: 0 to the activity cap 30\)/);
    const f = closed(await go(['--id', pid(1), '--uid', U1, '--to', '30'], makeOrientPlatform({ limits: { orien_kol_cos_ratio_limit: { [pid(1)]: { lower_limit: 1, upper_limit: 80, upper_limit_type: 2, activity_upper_limit: 3000 } } } })));
    assert.equal(item(f, pid(1)).blocked, false);
    // no entry for a product in the per-product table: the page's form has no range for it (its minimum is undefined and its validator rejects every value) — no fallback to 0-80
    const none = makeOrientPlatform({ limits: { orien_kol_cos_ratio_limit: { [pid(2)]: { lower_limit: 1, upper_limit: 40 } } } });
    const g = closed(await go(['--agreement', file(70, 30)], none));
    assert.equal(item(g, pid(1)).blocked, true, 'no entry for product 1: nothing to take a value from, so it is blocked — not held to 0-80');
    assert.match(item(g, pid(1)).detail, /the commission 70: the page's per-product form \(分别设置\) has no range to take a value from for it — its minimum is undefined, so its validator rejects every value \(请输入undefined-80范围内的佣金率\).*unified form \(统一设置\).*\(no limit entry for this product \(orien_kol_cos_ratio_limit\)\)/);
    assert.equal(item(g, pid(2)).blocked, false, 'the product with an entry is judged by it');
    // a double commission's second value in the unified form takes 0 to 80 (no activity cap on it)
    const sameDouble = closed(await go(['--id', pid(1), '--uid', U1, '--to', '20/81'], makeOrientPlatform()));
    assert.match(item(sameDouble, pid(1)).detail, /投放期佣金 81 is outside the page's range 0-80 \(the page's unified form: 0 to 80\)/);
    assert.equal(item(closed(await go(['--id', pid(1), '--uid', U1, '--to', '20/80'], makeOrientPlatform())), pid(1)).blocked, false);
    // a double commission's second value takes the entry's lower to upper limit (per product); the default 0 to 80 in the unified form
    const dbl = makeOrientPlatform({ limits: { orien_kol_cos_ratio_limit: { [pid(1)]: { lower_limit: 5, upper_limit: 50 }, [pid(2)]: { lower_limit: 5, upper_limit: 50 } } } });
    const dfile = tmpFile({ uids: [U1], targets: [{ id: pid(1), to: '10/55' }, { id: pid(2), to: '10/40' }] });
    const h = closed(await go(['--agreement', dfile], dbl));
    assert.match(item(h, pid(1)).detail, /投放期佣金 55 is outside the page's range 5-50/);
    assert.equal(item(h, pid(2)).blocked, false);
    // a ladder, per product: the default up to the cap less one, the upgraded value above the default up to the cap; the unified form takes the default up to 79 whatever the limits
    const lad = makeOrientPlatform({ rows: [row(1), row(2)], limits: { orien_kol_cos_ratio_limit: { [pid(1)]: { lower_limit: 1, upper_limit: 30 } } } });
    const ladders = tmpFile({ uids: [U1], end: '2026-12-31 23:59:59', targets: [{ id: pid(1), to: { base: 10, bar: 100, to: 35 } }, { id: pid(2), to: { base: 10, bar: 100, to: 36 } }] });
    const i = closed(await go(['--agreement', ladders], lad));
    assert.match(item(i, pid(1)).detail, /升佣后佣金率 35 is outside the page's range 11-30 \(this product's limit entry: 1 to 30\)/);
    assert.equal(item(i, pid(2)).blocked, false, 'no entry: the page\'s fallback 0 to 80');
    const top = tmpFile({ uids: [U1], end: '2026-12-31 23:59:59', targets: [{ id: pid(1), to: { base: 30, bar: 100, to: 40 } }, { id: pid(2), to: { base: 10, bar: 100, to: 40 } }] });
    const j = closed(await go(['--agreement', top], makeOrientPlatform({ rows: [row(1), row(2)], limits: { orien_kol_cos_ratio_limit: { [pid(1)]: { lower_limit: 1, upper_limit: 30 } } } })));
    assert.match(item(j, pid(1)).detail, /默认佣金率 30 is outside the page's range 1-29/);
    const unified = closed(await go(['--id', pid(1), '--uid', U1, '--to', '30', '--ladder-bar', '100', '--ladder-to', '40', '--end', '2026-12-31 23:59:59'], makeOrientPlatform({ limits: { orien_kol_cos_ratio_limit: { [pid(1)]: { lower_limit: 1, upper_limit: 30 } } } })));
    assert.equal(item(unified, pid(1)).blocked, false, 'the unified form does not use a product\'s upper_limit');
});

test('bounds: orientBounds as a pure function — the unified form, the per-product form with its missing parts, the ladder\'s own ranges (the cap of the unified ladder default is 79 whatever the activity cap)', () => {
    const plain = { lower: 5, upper: 60, upperType: null, activityUpper: null };
    const capped = { lower: 3, upper: 70, upperType: 2, activityUpper: 4500 }; // an activity cap of 45
    const noUpper = { lower: 4, upper: null, upperType: null, activityUpper: null };
    // the unified form (统一设置): 0 to the smallest activity cap of the products, 80 without one; a double commission's second value 0 to 80
    assert.deepEqual(orientBounds({ type: 1, mode: 'same', entries: [] }).ratio, { min: 0, max: 80 });
    assert.deepEqual(orientBounds({ type: 1, mode: 'same', entries: [plain, capped] }).ratio, { min: 0, max: 45 });
    assert.deepEqual(orientBounds({ type: 3, mode: 'same', entries: [capped] }).second, { min: 0, max: 80 });
    // the unified ladder: the default 1 to 79 whatever the cap, the upgraded value above the default up to the cap, the threshold 1 to 100000
    const unifiedLadder = orientBounds({ type: 2, mode: 'same', entries: [capped], ratio: 10 });
    assert.deepEqual([unifiedLadder.ratio, unifiedLadder.second, unifiedLadder.bar], [{ min: 1, max: 79 }, { min: 11, max: 45 }, { min: 1, max: 100000 }]);
    // the per-product ladder: the default up to the cap less one
    assert.deepEqual(orientBounds({ type: 2, mode: 'different', entry: capped, entries: [capped], ratio: 10 }).ratio, { min: 1, max: 44 });
    assert.deepEqual(orientBounds({ type: 2, mode: 'different', entry: plain, entries: [plain], ratio: 10 }).ratio, { min: 1, max: 59 });
    // per product with an entry: lower_limit to the cap; a double commission's second value lower_limit to the RAW upper_limit (not the activity cap)
    const perFixed = orientBounds({ type: 1, mode: 'different', entry: capped, entries: [capped] });
    assert.deepEqual([perFixed.ratio, perFixed.second, perFixed.bar], [{ min: 3, max: 45 }, null, null]);
    const perDouble = orientBounds({ type: 3, mode: 'different', entry: capped, entries: [capped] });
    assert.deepEqual([perDouble.ratio, perDouble.second], [{ min: 3, max: 45 }, { min: 3, max: 70 }]);
    assert.match(perDouble.source, /this product's limit entry: 3 to 45/);
    // per product WITHOUT an entry the page's form has no range for a fixed or a double commission, and an entry without upper_limit leaves a double commission's second value without one
    for (const type of [1, 3]) {
        const none = orientBounds({ type, mode: 'different', entry: undefined, entries: [] });
        assert.match(none.ratio.missing, /^the page's per-product form \(分别设置\) has no range to take a value from for it/);
        assert.equal(none.ratio.min, undefined);
        assert.equal(none.source, 'no limit entry for this product (orien_kol_cos_ratio_limit)');
    }
    assert.match(orientBounds({ type: 3, mode: 'different', entry: undefined, entries: [] }).second.missing, /^the page's per-product form/);
    const dNoUpper = orientBounds({ type: 3, mode: 'different', entry: noUpper, entries: [noUpper] });
    assert.deepEqual(dNoUpper.ratio, { min: 4, max: 80 }, 'the first value has the cap, which falls back to 80');
    assert.match(dNoUpper.second.missing, /^the limit entry has no upper_limit: the page's per-product form takes a double commission's second value's maximum from it/);
    assert.deepEqual(orientBounds({ type: 1, mode: 'different', entry: noUpper, entries: [noUpper] }).ratio, { min: 4, max: 80 }, 'a fixed commission needs no upper_limit');
    // the ladder is not affected by a missing entry: its own ranges and the cap's fallback 80
    const lad = orientBounds({ type: 2, mode: 'different', entry: undefined, entries: [], ratio: 10 });
    assert.deepEqual([lad.ratio, lad.second, lad.bar], [{ min: 1, max: 79 }, { min: 11, max: 80 }, { min: 1, max: 100000 }]);
    // boundProblems names a missing range by its words and does not judge the value against a range that is not there
    const c = { type: 1, ratio: 25, bar: null, second: null };
    assert.deepEqual(boundProblems(c, orientBounds({ type: 1, mode: 'different', entry: undefined, entries: [] })).length, 1);
    assert.match(boundProblems(c, orientBounds({ type: 1, mode: 'different', entry: undefined, entries: [] }))[0], /^the commission 25: the page's per-product form/);
    assert.deepEqual(boundProblems({ type: 3, ratio: 10, bar: null, second: 99 }, dNoUpper).length, 1);
    assert.match(boundProblems({ type: 3, ratio: 10, bar: null, second: 99 }, dNoUpper)[0], /^投放期佣金 99: the limit entry has no upper_limit/);
    assert.deepEqual(boundProblems({ type: 3, ratio: 10, bar: null, second: 99 }, orientBounds({ type: 3, mode: 'different', entry: plain, entries: [plain] })), ['投放期佣金 99 is outside the page\'s range 5-60']);
});

test('bounds: per product a product without a limit entry — or a double commission\'s entry without upper_limit — is blocked, never held to 0-80; the unified form and the ladder are not', async () => {
    const dbl = tmpFile({ uids: [U1], targets: [{ id: pid(1), to: '10/20' }, { id: pid(2), to: '11/21' }] });
    // product 2's entry has no upper_limit: its first value has the cap (which falls back to 80), its second value has no maximum at all
    const noUpper = { orien_kol_cos_ratio_limit: { [pid(1)]: { lower_limit: 1, upper_limit: 80 }, [pid(2)]: { lower_limit: 1 } } };
    const r = closed(await go(['--agreement', dbl], makeOrientPlatform({ limits: noUpper })));
    assert.equal(item(r, pid(1)).blocked, false);
    assert.equal(item(r, pid(2)).blocked, true);
    assert.match(item(r, pid(2)).detail, /投放期佣金 21: the limit entry has no upper_limit: the page's per-product form takes a double commission's second value's maximum from it/);
    assert.doesNotMatch(item(r, pid(2)).detail, /日常佣金/);
    // no entry at all: both values have no range
    const none = closed(await go(['--agreement', dbl], makeOrientPlatform({ limits: {} })));
    for (const n of [1, 2]) {
        assert.equal(item(none, pid(n)).blocked, true);
        assert.match(item(none, pid(n)).detail, /日常佣金 \d+: the page's per-product form \(分别设置\) has no range.*投放期佣金 \d+: the page's per-product form/);
    }
    // a run sends the product the page's form would take, and only that one
    const run = makeOrientPlatform({ limits: noUpper });
    const sent = closed(await go(['--agreement', dbl, '--execute'], run));
    assert.equal(creates(run)[0].body.product_ids, pid(1));
    assert.equal(item(sent, pid(1)).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(sent, pid(2)).outcome, 'FAILED');
    assert.equal(item(sent, pid(2)).notSent, true);
    // the unified form (the same value for both) needs no entry; neither does a ladder
    const same = closed(await go(['--id', ids(1, 2), '--uid', U1, '--to', '10/20'], makeOrientPlatform({ limits: {} })));
    assert.deepEqual(same.json().items.map((i) => i.blocked), [false, false]);
    const ladders = tmpFile({ uids: [U1], end: '2026-12-31 23:59:59', targets: [{ id: pid(1), to: { base: 10, bar: 100, to: 20 } }, { id: pid(2), to: { base: 11, bar: 100, to: 21 } }] });
    const lad = closed(await go(['--agreement', ladders], makeOrientPlatform({ limits: {} })));
    assert.deepEqual(lad.json().items.map((i) => i.blocked), [false, false]);
});

test('low commission: the page\'s wrapper — in the EFFECT period a value below the highest low_cos_limit of the products is refused after the range, in the WARNING period it is only said, in any other state nothing is added', async () => {
    const nav = (status) => layeredNavigation({ low_cos_config: { low_cos_status: status, low_cos_time: '20990101', low_cos_rule_url: 'https://example.invalid/rule' } });
    // two products whose low_cos_limit are 2 and 5: the floor of the form is 5, whichever product is judged
    const data = (rows) => Object.fromEntries(rows.map((r) => [r.product_id, dataRow(r, { low_cos_info: { low_cos_limit: r.product_id === pid(2) ? 5 : 2 } })]));
    const make = (status, extra = {}) => makeOrientPlatform({ navigation: nav(status), data, ...extra });
    const at = async (status, args, extra) => closed(await go(args, make(status, extra)));
    const refusal = (value) => new RegExp(`${value} is below the low-commission minimum 5: the shop is in its low-commission effect period \\(low_cos_status 2\\) and the page rejects it \\(最低佣金5%\\)`);
    // the unified form: a fixed value
    const a = await at(2, ['--id', ids(1, 2), '--uid', U1, '--to', '4']);
    assert.equal(item(a, pid(1)).blocked, true);
    assert.equal(item(a, pid(2)).blocked, true);
    assert.match(item(a, pid(1)).detail, refusal('the commission 4'));
    assert.match(item(a, pid(1)).detail, /\(the page's unified form: 0 to 80\)/);
    // both values of a double commission, and a ladder's default
    assert.match(item(await at(2, ['--id', ids(1, 2), '--uid', U1, '--to', '4/30']), pid(1)).detail, refusal('日常佣金 4'));
    assert.match(item(await at(2, ['--id', ids(1, 2), '--uid', U1, '--to', '20/3']), pid(1)).detail, refusal('投放期佣金 3'));
    assert.match(item(await at(2, ['--id', ids(1, 2), '--uid', U1, '--to', '4', '--ladder-bar', '100', '--ladder-to', '9', '--end', '2026-12-31 23:59:59']), pid(1)).detail, refusal('默认佣金率 4'));
    // the threshold is a count of orders, not a commission: 3 orders is no floor problem
    const bar = await at(2, ['--id', ids(1, 2), '--uid', U1, '--to', '10', '--ladder-bar', '3', '--ladder-to', '20', '--end', '2026-12-31 23:59:59']);
    assert.equal(item(bar, pid(1)).blocked, false);
    // per product (分别设置): every product's own value against the one floor of the form
    const per = tmpFile({ uids: [U1], targets: [{ id: pid(1), to: 4 }, { id: pid(2), to: 6 }] });
    const b = await at(2, ['--agreement', per], { limits: entries([1, 2]) });
    assert.equal(item(b, pid(1)).blocked, true, 'product 1 asks 4, below the floor of 5 that product 2 sets');
    assert.match(item(b, pid(1)).detail, refusal('the commission 4'));
    assert.equal(item(b, pid(2)).blocked, false);
    // the value that reaches the floor goes through and a run sends it
    const ok = await at(2, ['--id', ids(1, 2), '--uid', U1, '--to', '5', '--execute']);
    assert.equal(ok.code, 0, ok.err);
    assert.deepEqual(ok.json().lowCommission, { status: 2, floor: 5, rule: 'effect period: a value below the floor is refused' });
    // a refused run sends nothing, not even the creators' check
    const refused = make(2);
    const r = closed(await go(['--id', ids(1, 2), '--uid', U1, '--to', '4', '--execute'], refused));
    assert.equal(r.code, 1);
    assert.equal(creates(refused).length, 0);
    // the range is judged first, as the page does: a value outside it gets the range's sentence and not the floor's
    const outside = await at(2, ['--id', ids(1, 2), '--uid', U1, '--to', '81']);
    assert.match(item(outside, pid(1)).detail, /the commission 81 is outside the page's range 0-80/);
    assert.doesNotMatch(item(outside, pid(1)).detail, /low-commission/);
    // the warning period: the preview says it, a run sends it
    const w = await at(1, ['--id', ids(1, 2), '--uid', U1, '--to', '4/30']);
    assert.equal(item(w, pid(1)).blocked, false);
    assert.match(item(w, pid(1)).detail, /; WARNING 低佣金门槛: 日常佣金 4 is below the low-commission minimum 5: the shop is in its low-commission warning period \(low_cos_status 1\), where the page only warns \(未达到最低佣金门槛 … 建议调整至5%以上\)/);
    assert.deepEqual(w.json().lowCommission, { status: 1, floor: 5, rule: 'warning period: a value below the floor is only warned about' });
    const wr = await at(1, ['--id', ids(1, 2), '--uid', U1, '--to', '4/30', '--execute']);
    assert.equal(wr.code, 0, wr.err);
    assert.equal(creates(wr.platform).length, 1);
    assert.doesNotMatch(item(await at(1, ['--id', ids(1, 2), '--uid', U1, '--to', '6/30']), pid(1)).detail, /WARNING 低佣金门槛/);
    // any other state: nothing
    for (const status of [0, 3, 9]) {
        const x = await at(status, ['--id', ids(1, 2), '--uid', U1, '--to', '1']);
        assert.equal(item(x, pid(1)).blocked, false, `status ${status}`);
        assert.doesNotMatch(item(x, pid(1)).detail, /low-commission/, `status ${status}`);
        assert.deepEqual(x.json().lowCommission, { status, floor: 5, rule: 'not in a low-commission period: no floor' });
    }
    // the pure rule: the floor is the highest low_cos_limit, 1 for a product without one and 1 with no product
    assert.equal(lowFloorOf([2, 5, null]), 5);
    assert.equal(lowFloorOf([null]), 1);
    assert.equal(lowFloorOf([]), 1);
    assert.deepEqual(lowCosRule(2, [3]), { status: 2, floor: 3, mode: 'refuse' });
    assert.deepEqual(lowCosRule(1, [3]), { status: 1, floor: 3, mode: 'warn' });
    assert.deepEqual(lowCosRule(0, [3]).mode, 'none');
    const rule = lowCosRule(2, [3]);
    assert.deepEqual(boundProblems({ type: 1, ratio: 2, bar: null, second: null }, { ratio: { min: 0, max: 80 }, second: null, bar: null }, rule).length, 1);
    assert.deepEqual(boundProblems({ type: 1, ratio: 3, bar: null, second: null }, { ratio: { min: 0, max: 80 }, second: null, bar: null }, rule), []);
    assert.deepEqual(boundProblems({ type: 1, ratio: 2, bar: null, second: null }, { ratio: { min: 0, max: 80 }, second: null, bar: null }), [], 'no rule, no floor');
    assert.deepEqual(floorWarnings({ type: 3, ratio: 2, bar: null, second: 9 }, lowCosRule(1, [3])).length, 1);
    assert.deepEqual(floorWarnings({ type: 3, ratio: 2, bar: null, second: 9 }, lowCosRule(2, [3])), [], 'a warning is for the warning period only');
    assert.deepEqual(floorWarnings({ type: 3, ratio: 2, bar: null, second: 9 }, null), []);
});

test('end time: the three minutes are judged again just before the send, with the clock of then — an end the reads made too close is not sent, and a long-term one is never refused', async () => {
    const END = '2026-10-20 10:03:00'; // three minutes after the fixed clock
    // a clock whose first reading is the fixed one (the input is read with it) and whose later ones are `later` further on
    const clock = (later) => { let calls = 0; return () => { calls += 1; return calls === 1 ? NOW : NOW + later; }; };
    const argv = ['--id', ids(1, 2), '--uid', U1, '--to', '25', '--end', END, '--execute'];
    // 61 seconds later the end is 119 seconds ahead: refused for every product, nothing is sent and nothing is asked of the creators again
    const p = makeOrientPlatform();
    const late = closed(await go(argv, p, { now: clock(61_000) }));
    assert.equal(late.code, 1);
    assert.deepEqual(late.json().items.map((i) => i.outcome), ['STATE_CONFLICT', 'STATE_CONFLICT']);
    for (const n of [1, 2]) assert.match(item(late, pid(n)).detail, /just before the write the end time 2026-10-20 10:03:00 is less than 3 minutes from now \(Beijing time\); the page: 结束时间需大于当前时间3分钟; nothing was sent/);
    assert.equal(creates(p).length, 0);
    assert.equal(late.json().platformWrites, 0);
    // the edge: exactly 180 seconds ahead at that moment is enough, 181 seconds of delay is not
    const edge = makeOrientPlatform();
    const ok = closed(await go(argv, edge, { now: clock(0) }));
    assert.equal(ok.code, 0, ok.err);
    assert.equal(creates(edge)[0].body.orient_kol_strategy[0].end_time, END);
    const over = makeOrientPlatform();
    const one = closed(await go(argv, over, { now: clock(1_000) }));
    assert.deepEqual(one.json().items.map((i) => i.outcome), ['STATE_CONFLICT', 'STATE_CONFLICT'], 'one second of delay leaves 179 seconds');
    assert.equal(creates(over).length, 0);
    // a product with a reason of its own keeps it; the others get the lead reason
    let k = 0;
    const own = makeOrientPlatform({ drift: (st) => { k += 1; if (k === 2) st.rows[1].status = 4; } });
    const mixed = closed(await go(argv, own, { now: clock(61_000) }));
    assert.match(item(mixed, pid(2)).detail, /just before the write the target is no longer offered this action: status 4/);
    assert.match(item(mixed, pid(1)).detail, /just before the write the end time/);
    assert.equal(creates(own).length, 0);
    // a long-term end has no lead to lose, whatever the clock does
    const long = makeOrientPlatform();
    const l = closed(await go(['--id', ids(1, 2), '--uid', U1, '--to', '25', '--execute'], long, { now: clock(86_400_000) }));
    assert.equal(l.code, 0, l.err);
    assert.equal(creates(long).length, 1);
    // the rule as a function
    assert.equal(endLeadWords(END, NOW), null);
    assert.equal(endLeadWords(END, NOW + 1), '2026-10-20 10:03:00 is less than 3 minutes from now (Beijing time); the page: 结束时间需大于当前时间3分钟');
    assert.match(endLeadWords('nonsense', NOW), /is not a date and time/);
});

// ---------------------------------------------------------------------------------------------------------------------
// The read-back

test('read-back: success is exactly ONE new strategy of kind 2 with the requested terms whose creators hold every requested UID — and the result lists its id', async () => {
    const before = strategyRow(1, { valid_kol_range: 1, source: 1 });
    const p = makeOrientPlatform({ strategies: [{ productId: pid(1), row: before }] });
    const r = closed(await go(['--id', ids(1, 2), '--uid', `${U1},${U2}`, '--to', '25', '--execute'], p));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().items.map((i) => i.outcome), ['VERIFIED_SUCCESS', 'VERIFIED_SUCCESS']);
    const made = r.json().createdStrategies;
    assert.equal(made.length, 2);
    assert.deepEqual(made.map((m) => [m.productId, m.kind, m.status, m.type, m.ratio, m.endTime]), [[pid(1), 2, 1, 1, 25, '3000-01-01 00:00:00'], [pid(2), 2, 1, 1, 25, '3000-01-01 00:00:00']]);
    assert.equal(drawer(p, pid(1)).length, 2, 'the existing strategy is still there, one new one beside it');
    assert.equal(p.orient.kolReads.length, 2, 'each new strategy\'s creators are read: product_id, strategy_id, page 1, pageSize 2000');
    assert.equal(JSON.stringify(p.orient.kolReads[0]), JSON.stringify({ product_id: pid(1), strategy_id: made[0].strategyId, page: '1', pageSize: '2000' }));
    assert.match(item(r, pid(1)).detail, /Checked unchanged: promotionId, strategyId, cosRatio/);
    assert.match(r.json().undoHint, /buyin promotion-strategy-close --product <product id> --id <strategy id> --designated.*promotion-strategy-delete … --designated.*without --designated they refuse kind 2 on purpose.*page's strategy drawer/);
    // a status-4 (待生效) strategy is as good
    const q = makeOrientPlatform({ mutate: ({ strategy }) => { strategy.status = 4; } });
    const s = closed(await go(['--id', pid(1), '--uid', U1, '--to', '25', '--execute'], q));
    assert.equal(item(s, pid(1)).outcome, 'VERIFIED_SUCCESS');
});

test('read-back: creators that the list cannot show are ACCEPTED_UNVERIFIED with the reason — masked uids, a list of another shape, creators not listed (yet), an extra creator, another platform', async () => {
    const run = async (mutate, kolsAnswer) => {
        const p = makeOrientPlatform({ mutate, kolsAnswer });
        const r = closed(await go(['--id', pid(1), '--uid', `${U1},${U2}`, '--to', '25', '--execute'], p));
        return { r, p };
    };
    const masked = await run(({ kols }) => { kols.forEach((k, i) => { k.uid = `EnC${i}x9`; }); });
    assert.equal(item(masked.r, pid(1)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(masked.r, pid(1)).detail, /shows uids that are not the typed digits \(masked or encrypted\?\): 2 of the 2 requested creator\(s\) cannot be compared/);
    assert.equal(masked.r.code, 1);
    const shape = await run(() => {}, () => ({ not: 'a list' }));
    assert.equal(item(shape.r, pid(1)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(shape.r, pid(1)).detail, /creators of the new strategy could not be read: .*SCHEMA_MISMATCH|"data" is an object, not a list/);
    assert.match(item(shape.r, pid(1)).detail, /with the requested terms/);
    const missing = await run(({ kols }) => { kols.pop(); });
    assert.equal(item(missing.r, pid(1)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(missing.r, pid(1)).detail, /1 of the 2 requested creator\(s\) are not listed \(the page tags new creators 提交后次日0点生效: they may appear later\)/);
    const extra = await run(({ kols }) => { kols.push({ ...kols[0], uid: '7100000000000099' }); });
    assert.equal(item(extra.r, pid(1)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(extra.r, pid(1)).detail, /also holds 1 creator\(s\) that were not requested/);
    const app = await run(({ kols }) => { kols[0].app_id = 13; });
    assert.equal(item(app.r, pid(1)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(app.r, pid(1)).detail, /1 listed creator\(s\) carry another app_id than 1128/);
    for (const { r } of [masked, shape, missing, extra, app]) assert.notEqual(r.json().overall, 'VERIFIED');
});

test('read-back: a creators list that is not complete proves no "other creator" — ACCEPTED_UNVERIFIED even when every requested creator is listed; a total at or below the rows (or none) is complete; a retyped total cannot be read', async () => {
    const run = async (kolsTotal) => closed(await go(['--id', pid(1), '--uid', `${U1},${U2}`, '--to', '25', '--execute'], makeOrientPlatform({ kolsTotal })));
    const more = await run((id, kols) => kols.length + 3);
    assert.equal(item(more, pid(1)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(more, pid(1)).detail, /one new strategy appeared, strategy \d+ \(kind 2.*\), with the requested terms, but the creators list is not complete \(2 rows, the answer's total is 5\)/);
    assert.equal(more.code, 1);
    assert.notEqual(more.json().overall, 'VERIFIED');
    assert.equal(more.json().createdStrategies.length, 1, 'the strategy is still listed: it was made');
    assert.match(item(more, pid(1)).observedValue, /with the requested terms, but the creators list is not complete \(2 rows, the answer's total is 5\)$/, 'what the read-back saw is the item\'s observed value');
    // the answer's total equal to the rows, below them, or not given at all: the list is complete
    for (const [label, total] of [['equal', (id, kols) => kols.length], ['below', () => 1], ['none', () => undefined]]) {
        const ok = await run(total);
        assert.equal(item(ok, pid(1)).outcome, 'VERIFIED_SUCCESS', label);
    }
    // a total that is not a count: the creators cannot be read, which is its own reason
    const bad = await run(() => 'x');
    assert.equal(item(bad, pid(1)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(bad, pid(1)).detail, /the creators of the new strategy could not be read: .*"total" is a string, not a count/);
    const negative = await run(() => -1);
    assert.match(item(negative, pid(1)).detail, /the creators of the new strategy could not be read: .*"total" is a number, not a count/);
});

test('read-back: two or more new strategies on one product are reported, never a success; so is none, a wrong kind, a wrong value, a wrong end, a closed one', async () => {
    const twice = makeOrientPlatform({ write: 'two' });
    const a = closed(await go(['--id', pid(1), '--uid', U1, '--to', '25', '--execute'], twice));
    assert.equal(item(a, pid(1)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(a, pid(1)).detail, /2 new strategies appeared, not one: strategy \d+ \(kind 2.*; strategy \d+ \(kind 2/);
    assert.equal(a.json().createdStrategies.length, 2, 'both are listed');
    const none = makeOrientPlatform({ write: 'ignored' });
    const b = closed(await go(['--id', pid(1), '--uid', U1, '--to', '25', '--execute'], none));
    assert.equal(item(b, pid(1)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(b, pid(1)).detail, /no new strategy appeared in the drawer's list \(0 listed, 0 before\)/);
    const mutated = async (mutate, re) => {
        const p = makeOrientPlatform({ mutate });
        const r = closed(await go(['--id', pid(1), '--uid', U1, '--to', '25', '--execute'], p));
        assert.equal(item(r, pid(1)).outcome, 'ACCEPTED_UNVERIFIED');
        assert.match(item(r, pid(1)).detail, re);
        assert.equal(r.code, 1);
    };
    await mutated(({ strategy }) => { strategy.valid_kol_range = 3; }, /its kind is 3 \(条件圈选达人\), not 2 \(指定达人\)/);
    await mutated(({ strategy }) => { strategy.cos_ratio.cos_ratio = 26; }, /its commission is 26, not 25/);
    await mutated(({ strategy }) => { strategy.cos_ratio.cos_ratio_type = 3; }, /its commission type is 3, not 1/);
    await mutated(({ strategy }) => { strategy.cos_ratio.ladder_cos_ratio = 7; }, /its second value is 7, not none/);
    await mutated(({ strategy }) => { strategy.end_time = '2026-12-31 23:59:59'; }, /its end_time is 2026-12-31 23:59:59, not long-term \(year 3000\)/);
    await mutated(({ strategy }) => { strategy.status = 2; }, /its status is 2 \(已结束\), not 1 \(生效中\) or 4 \(待生效\)/);
    await mutated(({ strategy }) => { delete strategy.valid_kol_range; }, /its kind \(valid_kol_range\) is not stated/);
});

test('read-back: a ladder\'s threshold, a double commission\'s second value and its 投放内容要求 and a dated end are compared too', async () => {
    const ladder = ['--id', pid(1), '--uid', U1, '--to', '10', '--ladder-bar', '100', '--ladder-to', '20', '--end', '2026-12-31 23:59:59', '--execute'];
    const ok = closed(await go(ladder, makeOrientPlatform()));
    assert.equal(item(ok, pid(1)).outcome, 'VERIFIED_SUCCESS');
    const bar = closed(await go(ladder, makeOrientPlatform({ mutate: ({ strategy }) => { strategy.cos_ratio.ladder_bar = 99; } })));
    assert.match(item(bar, pid(1)).detail, /its ladder threshold is 99, not 100/);
    const noBar = closed(await go(ladder, makeOrientPlatform({ mutate: ({ strategy }) => { delete strategy.cos_ratio.ladder_bar; } })));
    assert.equal(item(noBar, pid(1)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(noBar, pid(1)).detail, /not comparable: its ladder threshold \(ladder_bar\) is not given back/);
    const end = closed(await go(ladder, makeOrientPlatform({ mutate: ({ strategy }) => { strategy.end_time = '2026-12-31 23:59:00'; } })));
    assert.match(item(end, pid(1)).detail, /its end_time is 2026-12-31 23:59:00, not 2026-12-31 23:59:59/);
    const double = ['--id', pid(1), '--uid', U1, '--to', '20/30', '--ad-requirement', '1,3', '--execute'];
    const dOk = closed(await go(double, makeOrientPlatform()));
    assert.equal(item(dOk, pid(1)).outcome, 'VERIFIED_SUCCESS');
    const second = closed(await go(double, makeOrientPlatform({ mutate: ({ strategy }) => { strategy.cos_ratio.ladder_cos_ratio = 31; } })));
    assert.match(item(second, pid(1)).detail, /its second value is 31, not 30/);
    const ad = closed(await go(double, makeOrientPlatform({ mutate: ({ strategy }) => { strategy.strategy_info.ad_requirement = [2]; } })));
    assert.match(item(ad, pid(1)).detail, /its 投放内容要求 is 2 本人口播, not 1 真人出镜, 3 必须原创/);
    const noAd = closed(await go(double, makeOrientPlatform({ mutate: ({ strategy }) => { delete strategy.strategy_info; } })));
    assert.equal(item(noAd, pid(1)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(noAd, pid(1)).detail, /not comparable: its 投放内容要求 \(strategy_info\.ad_requirement\) is not given back/);
});

test('read-back: a list of the drawer that is not known to be complete blocks the product before the send; one that becomes incomplete after it proves no new strategy', async () => {
    // a drawer whose answer says 9 strategies and gives 1 on the first page and none on the second: the list cannot be complete
    const short = (rows, total) => (payload) => {
        if (!payload.url.includes('/pc/api/strategy/getStrategyList')) return undefined;
        const page = Number(new URL(payload.url).searchParams.get('page'));
        return rawAnswer(payload, { st: 0, code: 0, msg: '', data: page === 1 ? rows : [], total, extra: {} });
    };
    const wide = makeOrientPlatform({ override: short([strategyRow(1)], 9) });
    const r = closed(await go(['--id', pid(1), '--uid', U1, '--to', '25', '--execute'], wide));
    assert.match(item(r, pid(1)).detail, /strategy list is not known to be complete \(1 rows over 2 page\(s\), the answer's total is 9\)/);
    assert.equal(creates(wide).length, 0);
    // after the write the answer's total says there are more rows than were returned
    let after = false;
    const grows = makeOrientPlatform({
        afterCreate: () => { after = true; },
        override: (payload, st) => (after ? short([], 5)(payload, st) : undefined),
    });
    const s = closed(await go(['--id', pid(1), '--uid', U1, '--to', '25', '--execute'], grows));
    assert.equal(item(s, pid(1)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(s, pid(1)).detail, /the strategy list after the write is not known to be complete/);
});

test('read-back: a wall met while reading the creators ends the run with 76 — it is never read as "the list cannot show the creators"', async () => {
    const p = makeOrientPlatform({ override: (payload) => (payload.url.includes('/pc/api/strategy/getStrategyKolList') ? rawAnswer(payload, {}, { status: 429 }) : undefined) });
    const r = closed(await go(['--id', pid(1), '--uid', U1, '--to', '25', '--execute'], p));
    assert.equal(r.code, 76, r.err);
    assert.equal(creates(p).length, 1, 'the write was sent once');
    assert.match(r.err, /RISK_CONTROL|Stop sending requests/);
    assert.equal(r.json().stop.kind, 'wall');
    assert.equal(r.json().stop.writeSent, true);
});

// ---------------------------------------------------------------------------------------------------------------------
// The answer of StrategyCreate

test('answer: an error_strategy entry\'s pro_error_reason is HTML — its tags are stripped, its entities decoded, its strategy_type kept; the other product is judged by its read-back', async () => {
    const p = makeOrientPlatform({ write: 'errors' });
    const r = closed(await go(['--id', ids(1, 2), '--uid', U1, '--to', '25', '--execute'], p));
    assert.equal(item(r, pid(1)).outcome, 'FAILED');
    assert.match(item(r, pid(1)).detail, /^达人 已在其他策略中 请<调整>后再提交 & 重试 \(strategy_type 2: 指定达人\)/);
    assert.doesNotMatch(item(r, pid(1)).detail, /<span|<br|&nbsp;|&amp;|&lt;/);
    assert.equal(item(r, pid(2)).outcome, 'VERIFIED_SUCCESS');
    assert.equal(r.json().overall, 'PARTIAL');
    assert.equal(r.code, 1);
    assert.equal(creates(p).length, 1, 'never retried');
});

test('answer: plainReason and parseAnswer — tags removed (a line break is a space), the five entities decoded (&amp; last), an escaped tag stays text, anything else is no text', () => {
    assert.equal(plainReason('<span style="color:red">创建失败</span><br/>商品&nbsp;A &amp; B &lt;测试&gt; &quot;x&quot;'), '创建失败 商品 A & B <测试> "x"');
    assert.equal(plainReason('&amp;lt;'), '&lt;', 'decoded once, not twice');
    assert.equal(plainReason('it&#39;s &apos;ok&apos;'), "it's 'ok'", 'the numeric and the named apostrophe');
    assert.equal(plainReason('&lt;b&gt;bold&lt;/b&gt;'), '<b>bold</b>', 'an escaped tag is text');
    assert.equal(plainReason('a < b and c > d'), 'a < b and c > d');
    assert.equal(plainReason('  <p>one</p>\n\n<p>two</p>  '), 'one two');
    for (const v of [undefined, null, 7, {}, ['x']]) assert.equal(plainReason(v), '');
    const base = { expectedIds: [pid(1), pid(2)], idKind: 'product_id', endpointName: 'strategy/create', envelope: { st: 0, code: 0 } };
    const p = parseAnswer('strategy_create', { succ_product_count: 1, succ_strategy_count: 1, error_strategy: [{ product_id: pid(1), strategy_type: 2, pro_error_reason: '<b>重复</b>&nbsp;创建', error_msg: 'machine text' }] }, base);
    assert.equal(p.failuresById.get(pid(1)), '重复 创建 (strategy_type 2: 指定达人)', 'the page shows pro_error_reason: it wins over the older keys');
    const old = parseAnswer('strategy_create', { succ_product_count: 1, succ_strategy_count: 1, error_strategy: [{ product_id: pid(1), error_msg: '策略创建失败' }] }, base);
    assert.equal(old.failuresById.get(pid(1)), '策略创建失败', 'an entry of the old shape reads exactly as before');
    const typed = parseAnswer('strategy_create', { succ_product_count: 1, succ_strategy_count: 1, error_strategy: [{ product_id: pid(1), strategy_type: 9 }] }, base);
    assert.equal(typed.failuresById.get(pid(1)), '(strategy_type 9)', 'a strategy_type the page has no word for keeps its number');
});

test('answer: a business refusal is FAILED with the platform\'s words, one POST, nothing created; a lost answer is read back (OBSERVED_DESIRED_STATE); a count that does not add up leaves the read-back to decide', async () => {
    const refuse = makeOrientPlatform({ write: 'refuse' });
    const a = closed(await go(['--id', ids(1, 2), '--uid', U1, '--to', '25', '--execute'], refuse));
    assert.deepEqual(a.json().items.map((i) => i.outcome), ['FAILED', 'FAILED']);
    assert.match(item(a, pid(1)).detail, /创建策略失败/);
    assert.equal(creates(refuse).length, 1);
    assert.equal(a.code, 1);
    const lost = makeOrientPlatform({ write: 'lost' });
    const b = closed(await go(['--id', pid(1), '--uid', U1, '--to', '25', '--execute'], lost));
    assert.equal(item(b, pid(1)).outcome, 'OBSERVED_DESIRED_STATE', 'the strategy is there and its creators too, but the answer was lost: an observation, not a proof');
    assert.equal(creates(lost).length, 1, 'no retry');
    assert.equal(b.code, 1);
    const count = makeOrientPlatform({ write: 'count1' });
    const c = closed(await go(['--id', ids(1, 2), '--uid', U1, '--to', '25', '--execute'], count));
    assert.deepEqual(c.json().items.map((i) => i.outcome), ['OBSERVED_DESIRED_STATE', 'OBSERVED_DESIRED_STATE'], 'succ_strategy_count 1 for two products cannot be tied to a target');
    assert.match(c.err, /1 of the 2 products got no strategy and the answer does not say which/);
    assert.notEqual(c.json().overall, 'VERIFIED');
    assert.equal(c.code, 1);
});

// ---------------------------------------------------------------------------------------------------------------------
// The run itself

test('run: a preview reads, asks the creators\' check and sends no create; the request it shows is the one a run sends', async () => {
    const p = makeOrientPlatform();
    const pre = closed(await go(['--id', ids(1, 2), '--uid', `${U1} ${U2}`, '--to', '25'], p));
    assert.equal(pre.json().executed, false);
    assert.equal(pre.json().platformWrites, 0);
    assert.equal(creates(p).length, 0);
    assert.deepEqual(posts(p), ['POST /pc/api/strategy/check/user'], 'the only POST is the page\'s own read-only 开始识别');
    assert.match(pre.err, /note: the creators' check \(POST \/pc\/api\/strategy\/check\/user, the page's 开始识别\) is being sent for 2 creator\(s\) against 2 product\(s\).*whether it has a side effect is not known/);
    const run = closed(await go(['--id', ids(1, 2), '--uid', `${U1} ${U2}`, '--to', '25', '--execute'], makeOrientPlatform()));
    assert.deepEqual(run.json().request, pre.json().request);
    assert.equal(run.json().sentAsDescribed, true);
    assert.equal(pre.json().request.body.orient_kol_strategy[0].user_info[0].user_id, '<digits>', 'the base masks identity keys in the request it prints');
});

test('run: the rows and the drawers are read again just before the send — a product that moved is not sent (STATE_CONFLICT), the other is', async () => {
    let n = 0;
    const status = makeOrientPlatform({ rows: [row(1), row(2)], drift: (st) => { n += 1; if (n === 2) st.rows[1].status = 4; } });
    const a = closed(await go(['--id', ids(1, 2), '--uid', U1, '--to', '25', '--execute'], status));
    assert.equal(item(a, pid(2)).outcome, 'STATE_CONFLICT');
    assert.match(item(a, pid(2)).detail, /just before the write the target is no longer offered this action: status 4/);
    assert.equal(item(a, pid(1)).outcome, 'VERIFIED_SUCCESS');
    assert.equal(creates(status)[0].body.product_ids, pid(1));
    // a strategy that appears in a drawer between the first read and the re-read moves the product too
    let m = 0;
    const appeared = makeOrientPlatform({ rows: [row(1), row(2)], drift: (st) => { m += 1; if (m === 2) st.strategies.push({ productId: pid(1), row: strategyRow(77, { valid_kol_range: 2 }) }); } });
    const b = closed(await go(['--id', ids(1, 2), '--uid', U1, '--to', '25', '--execute'], appeared));
    assert.equal(item(b, pid(1)).outcome, 'STATE_CONFLICT');
    assert.match(item(b, pid(1)).detail, /the target moved between the first read and the write \(was \(status=2; cos_ratio=22; all-creator strategy <digits>; drawer strategies: none\), now \(status=2; cos_ratio=22; all-creator strategy <digits>; drawer strategies: <digits>\)\)/);
    assert.equal(item(b, pid(2)).outcome, 'VERIFIED_SUCCESS');
    assert.equal(creates(appeared)[0].body.product_ids, pid(2));
    // both moved: nothing is sent at all
    let k = 0;
    const both = makeOrientPlatform({ rows: [row(1), row(2)], drift: (st) => { k += 1; if (k === 2) st.rows.forEach((r) => { r.status = 4; }); } });
    const c = closed(await go(['--id', ids(1, 2), '--uid', U1, '--to', '25', '--execute'], both));
    assert.equal(creates(both).length, 0);
    assert.equal(c.json().platformWrites, 0);
    assert.equal(c.code, 1);
});

test('run: what a run says about itself — restore is empty on purpose, the identity advice goes to stderr, and both POSTs carry their JSON content type', async () => {
    const p = makeOrientPlatform();
    const r = closed(await go(['--id', pid(1), '--uid', U1, '--to', '25', '--execute'], p));
    assert.deepEqual(r.json().restore, []);
    assert.ok(r.json().notes.some((n) => /restore is empty on purpose \(restorable: false\): this write cannot be undone by writing the other way/.test(n)), JSON.stringify(r.json().notes));
    assert.match(r.err, /note: no identity check was requested for this write \(--expect-shop-id, and for 千川 also --expect-aavid\): it goes out as whichever login this transport carries, and the saved aavid is only a claim/);
    assert.deepEqual(creates(p)[0].headers, [['Content-Type', 'application/json']]);
    assert.deepEqual(p.orient.checkHeaders, [[['Content-Type', 'application/json']]]);
    // a preview sends nothing that needs the advice
    const pre = closed(await go(['--id', pid(1), '--uid', U1, '--to', '25'], makeOrientPlatform()));
    assert.doesNotMatch(pre.err, /no identity check was requested/);
    assert.equal(pre.json().notes, undefined);
});

test('run: --out is checked before anything is made — an unwritable path, an existing file and the agreement file itself are usage errors with no transport and no request', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-by-out-'));
    const existing = path.join(dir, 'there.json');
    fs.writeFileSync(existing, '{}');
    for (const out of [path.join(dir, 'no-such-dir', 'x.json'), existing, dir]) {
        usage(await go(['--id', pid(1), '--uid', U1, '--to', '25', '--out', out, '--execute'], makeOrientPlatform()));
    }
    const agreement = tmpFile({ uids: [U1], targets: [{ id: pid(1), to: 25 }] });
    usage(await go(['--agreement', agreement, '--out', agreement], makeOrientPlatform()));
    const fresh = path.join(dir, 'fresh.json');
    const p = makeOrientPlatform();
    const r = closed(await go(['--id', pid(1), '--uid', U1, '--to', '25', '--out', fresh, '--execute'], p));
    assert.equal(r.code, 0, r.err);
    assert.equal(r.out, '', 'stdout stays empty: the result is in the file');
    assert.equal(JSON.parse(fs.readFileSync(fresh, 'utf8')).overall, 'VERIFIED');
});

test('run: only the page transport — --transport http is a usage error, a write never obeys DY_TRANSPORT', async () => {
    const r = usage(await go(['--id', pid(1), '--uid', U1, '--to', '25', '--transport', 'http', '--execute'], makeOrientPlatform()));
    assert.match(r.err, /--transport http is not available for this write command/);
    const env = closed(await go(['--id', pid(1), '--uid', U1, '--to', '25', '--execute'], makeOrientPlatform(), { env: { DY_TRANSPORT: 'http' } }));
    assert.equal(env.code, 0, env.err);
});

test('run: a wall or a lost login at a read before the send stops the run with 76 / 77 and sends nothing', async () => {
    for (const [paths, status, code] of [['getPromotionData', 429, 76], ['allKolCosLimit', 429, 76], ['check/user', 429, 76], ['strategy/navigation', 429, 76]]) {
        const p = makeOrientPlatform({ override: (payload) => (payload.url.includes(paths) ? rawAnswer(payload, {}, { status }) : undefined) });
        const r = await go(['--id', pid(1), '--uid', U1, '--to', '25', '--execute'], p);
        assert.equal(r.code, code, `${paths}: ${r.err}`);
        assert.equal(creates(p).length, 0);
        assert.equal(r.made, r.closed, 'the transport is closed');
    }
});

// ---------------------------------------------------------------------------------------------------------------------
// Strict readers: a shape that is not the page code's is SCHEMA_MISMATCH, never a default

test('getPromotionData without need_show_subsidy_agreement (the first real answer, 2026-10-21) reads as the page reads it: no agreement is needed, the product is sent', async () => {
    const p = makeOrientPlatform({ data: (rows) => Object.fromEntries(rows.map((r) => { const d = dataRow(r); delete d.need_show_subsidy_agreement; return [r.product_id, d]; })) });
    const r = closed(await go(['--id', pid(1), '--uid', U1, '--to', '25', '--execute'], p));
    assert.equal(item(r, pid(1)).outcome, 'VERIFIED_SUCCESS', item(r, pid(1)).detail);
    assert.equal(creates(p).length, 1);
});

test('the drawer lags after the create (as on the first real run, 2026-10-21): the read-back reads it again after a pause and judges the new strategy once it shows; a drawer that never shows it is ACCEPTED_UNVERIFIED after the four waits, and the write is sent once', async () => {
    const lagging = (showOnRead) => {
        let pending = null;
        let readsAfter = 0;
        return makeOrientPlatform({
            afterCreate: (st) => {
                pending = st.strategies.filter((x) => x.row.valid_kol_range === 2);
                for (const m of pending) st.strategies.splice(st.strategies.indexOf(m), 1);
            },
            override: (payload, st) => {
                if (pending !== null && new URL(payload.url).pathname === '/pc/api/strategy/getStrategyList') {
                    readsAfter += 1;
                    if (readsAfter === showOnRead) { st.strategies.push(...pending); pending = null; }
                }
                return undefined;
            },
        });
    };
    const late = lagging(3);
    const r = closed(await go(['--id', pid(1), '--uid', U1, '--to', '25', '--execute'], late));
    assert.equal(item(r, pid(1)).outcome, 'VERIFIED_SUCCESS', item(r, pid(1)).detail);
    assert.deepEqual(late.sleeps, [3000, 6000], 'read again after 3 s and 6 s; shown on the third read');
    assert.equal(creates(late).length, 1);
    const never = lagging(99);
    const n = closed(await go(['--id', pid(1), '--uid', U1, '--to', '25', '--execute'], never));
    assert.equal(item(n, pid(1)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(n, pid(1)).detail, /no new strategy appeared in the drawer's list/);
    assert.deepEqual(never.sleeps, [3000, 6000, 10000, 15000]);
    assert.equal(creates(never).length, 1, 'the write is sent once, whatever the read-back waits');
    // a strategy that shows at once is judged without a pause
    const quick = makeOrientPlatform();
    closed(await go(['--id', pid(1), '--uid', U1, '--to', '25', '--execute'], quick));
    assert.deepEqual(quick.sleeps, []);
});

test('readers: a retyped or missing part of any new answer is SCHEMA_MISMATCH and sends nothing', async () => {
    const bad = {
        'getPromotionData: data is a text': { data: () => 'x' },
        'getPromotionData: a product without product_id': { data: (rows) => [{ ...dataRow(rows[0]), product_id: undefined }] },
        'getPromotionData: product_id a number': { data: (rows) => [{ ...dataRow(rows[0]), product_id: 7 }] },
        'getPromotionData: the same product twice': { data: (rows) => [dataRow(rows[0]), dataRow(rows[0])] },
        'getPromotionData: need_show_subsidy_agreement a text': { data: (rows) => ({ [rows[0].product_id]: dataRow(rows[0], { need_show_subsidy_agreement: 'true' }) }) },
        'getPromotionData: low_cos_info a text': { data: (rows) => ({ [rows[0].product_id]: dataRow(rows[0], { low_cos_info: 'x' }) }) },
        'allKolCosLimit: orien_kol_cos_ratio_limit a list': { limits: { orien_kol_cos_ratio_limit: [] } },
        'allKolCosLimit: an entry that is a text': { limits: { orien_kol_cos_ratio_limit: { [pid(1)]: 'x' } } },
        'allKolCosLimit: an entry without lower_limit': { limits: { orien_kol_cos_ratio_limit: { [pid(1)]: { upper_limit: 80 } } } },
        'allKolCosLimit: upper_limit a text': { limits: { orien_kol_cos_ratio_limit: { [pid(1)]: { lower_limit: 1, upper_limit: '80' } } } },
        'check/user: user_success_result a list': { check: () => ({ user_success_result: [U1] }) },
        'check/user: a success text that is a number': { check: () => ({ user_success_result: { [U1]: 7 } }) },
        'check/user: user_error_result an object per uid': { check: () => ({ user_success_result: { [U1]: '' }, user_error_result: { [U1]: { product_id: 'x' } } }) },
        'check/user: data is a list': { check: () => [] },
    };
    for (const [label, opts] of Object.entries(bad)) {
        const p = makeOrientPlatform(opts);
        const r = await go(['--id', pid(1), '--uid', U1, '--to', '25', '--execute'], p);
        assert.equal(r.code, 1, label);
        assert.match(r.err, /SCHEMA_MISMATCH/, label);
        assert.match(r.err, /no answer of this request has ever been captured: the contract is the page code's reading of it/, label);
        assert.equal(creates(p).length, 0, label);
        assert.equal(r.made, r.closed, label);
    }
    // what the page reads with a fallback is read the same way: an absent map is empty (and an empty user_success_result makes every creator not addable: the refusing direction)
    const empty = makeOrientPlatform({ check: () => ({}) });
    const e = closed(await go(['--id', pid(1), '--uid', U1, '--to', '25', '--execute'], empty));
    assert.equal(e.code, 1);
    assert.equal(creates(empty).length, 0);
    assert.match(item(e, pid(1)).detail, /creator <digits> cannot be added/);
});

test('readers: the requests are the page\'s — getPromotionData (product_id csv, date_filter 1), allKolCosLimit (product_ids csv, need_industry_category false), the strategy list per product', async () => {
    const p = makeOrientPlatform();
    closed(await go(['--id', ids(1, 2), '--uid', U1, '--to', '25'], p));
    assert.equal(JSON.stringify(p.orient.dataReads[0]), JSON.stringify({ product_id: ids(1, 2), date_filter: '1' }));
    assert.equal(JSON.stringify(p.orient.limitReads[0]), JSON.stringify({ product_ids: ids(1, 2), need_industry_category: 'false' }));
    assert.equal(p.strategyReads.length, 2, 'one drawer read per product');
    assert.deepEqual(p.strategyReads.map((q) => q.product_id).sort(), [pid(1), pid(2)]);
    assert.ok(p.log.includes('GET /pc/api/strategy/navigation'));
});

// ---------------------------------------------------------------------------------------------------------------------
// The input: the agreement and the flags

test('input: the agreement is as strict as readAgreement — unknown keys, a repeated key, ids, "from", mixed types, numbers that cannot be read exactly', async () => {
    const mk = (over) => ({ uids: [U1], targets: [{ id: pid(1), to: 25 }], ...over });
    const cases = {
        'an unknown top-level key': [mk({ extra: 1 }), /unknown top-level key\(s\): extra/],
        'an unknown target key': [mk({ targets: [{ id: pid(1), to: 25, color: 'x' }] }), /unknown key\(s\): color \(allowed: id, to, note/],
        'a "from"': [mk({ targets: [{ id: pid(1), to: 25, from: 20 }] }), /unknown key\(s\): from/],
        'no targets': [mk({ targets: [] }), /lists no targets/],
        'a target without to': [mk({ targets: [{ id: pid(1) }] }), /"to" \(the requested commission\) is required/],
        'an id that is not an id': [mk({ targets: [{ id: '007', to: 25 }] }), /"id" must be an id/],
        'the same id twice': [mk({ targets: [{ id: pid(1), to: 25 }, { id: pid(1), to: 25 }] }), /names id \d+ twice/],
        'mixed types': [mk({ targets: [{ id: pid(1), to: 25 }, { id: pid(2), to: '20/30' }] }), /mix commission types \(fixed for \d+; double for \d+\)/],
        'a ladder object with another key': [mk({ end: '2026-12-31 23:59:59', targets: [{ id: pid(1), to: { base: 5, bar: 10, to: 9, x: 1 } }] }), /a ladder commission is \{ "base"/],
        'a UID that is a number too large to be exact': [mk({ uids: [7100000000000001234] }), /too large to be read exactly/],
        'a UID that is not digits': [mk({ uids: ['12a'] }), /is not a UID/],
        'a platform that is not one': [mk({ platform: 'both' }), /must be douyin or xigua/],
        'ad requirement for a fixed commission': [mk({ adRequirement: [1] }), /only for a double commission/],
        'an ad requirement that is no requirement': [mk({ targets: [{ id: pid(1), to: '20/30' }], adRequirement: [4] }), /not a 投放内容要求/],
        'an end that is not a date': [mk({ end: 'someday' }), /must be "long" or a date and time/],
        'a note that is not text': [mk({ targets: [{ id: pid(1), to: 25, note: 5 }] }), /"note" must be text/],
        'a "to" that is a list': [mk({ targets: [{ id: pid(1), to: [25] }] }), /"to" must be a number, a text like "20\/30" or a ladder object/],
        'an agreement that is a list': [[{ id: pid(1), to: 25 }], /must be an object with the shared parts/],
    };
    for (const [label, [content, re]] of Object.entries(cases)) {
        const r = usage(await go(['--agreement', tmpFile(content)], makeOrientPlatform()));
        assert.match(r.err, re, label);
    }
    usage(await go(['--agreement', tmpFile('{"uids":["1"],"uids":["2"],"targets":[{"id":"1","to":25}]}')], makeOrientPlatform()));
    usage(await go(['--agreement', tmpFile('{"uids":["1"],"targets":[{"id":"1","to":25,"to":26}]}')], makeOrientPlatform()));
    usage(await go(['--agreement', tmpFile('not json')], makeOrientPlatform()));
    usage(await go(['--agreement', path.join(os.tmpdir(), 'dy-no-such-agreement.json')], makeOrientPlatform()));
});

test('input: flags next to an agreement — --id / --to / the ladder flags always, --uid / --platform / --end / --ad-requirement when the agreement already gives that part; what the agreement lacks the flag may give', async () => {
    const file = tmpFile({ uids: [U1], platform: 'douyin', end: 'long', adRequirement: [1], targets: [{ id: pid(1), to: '20/30' }] });
    for (const extra of [['--id', pid(1)], ['--to', '25'], ['--ladder-bar', '5'], ['--ladder-to', '9'], ['--uid', U2], ['--platform', 'xigua'], ['--end', 'long'], ['--ad-requirement', '2']]) {
        usage(await go(['--agreement', file, ...extra], makeOrientPlatform()));
    }
    const partial = tmpFile({ targets: [{ id: pid(1), to: '20/30' }] });
    const p = makeOrientPlatform();
    const r = closed(await go(['--agreement', partial, '--uid', U1, '--platform', 'xigua', '--end', '2026-12-31 23:59:59', '--ad-requirement', '真人出镜', '--execute'], p));
    assert.equal(r.code, 0, r.err);
    const body = creates(p)[0].body.orient_kol_strategy[0];
    assert.deepEqual([body.user_info[0].app_id, body.end_time, body.cos_ratio[0].ad_requirement], [13, '2026-12-31 23:59:59', [1]]);
    // without an agreement: --id, --uid and --to are all required; --ad-requirement needs a double commission; the ids are the project's canonical ids
    for (const argv of [['--uid', U1, '--to', '25'], ['--id', pid(1), '--to', '25'], ['--id', pid(1), '--uid', U1], ['--id', pid(1), '--uid', U1, '--to', '25', '--ad-requirement', '1'],
        ['--id', pid(1), '--uid', U1, '--to', '25/'], ['--id', pid(1), '--uid', U1, '--to', '101'], ['--id', pid(1), '--uid', U1, '--to', '-1'], ['--id', pid(1), '--uid', U1, '--to', '2.5'],
        ['--id', '0', '--uid', U1, '--to', '25'], ['--id', `${pid(1)},${pid(1)}`, '--uid', U1, '--to', '25'], ['--id', pid(1), '--uid', U1, '--to', '20/30', '--ad-requirement', '5'],
        ['--id', Array.from({ length: 51 }, (_, i) => pid(i + 1)).join(','), '--uid', U1, '--to', '25']]) {
        usage(await go(argv, makeOrientPlatform()));
    }
});

// ---------------------------------------------------------------------------------------------------------------------
// What the strategy commands do with what this one made, and what the files say

test('restore: promotion-strategy-close refuses the designated-creator strategy this command made unless --designated is given, and says so', async () => {
    const p = makeOrientPlatform();
    const made = closed(await go(['--id', pid(1), '--uid', U1, '--to', '25', '--execute'], p));
    const sid = made.json().createdStrategies[0].strategyId;
    assert.deepEqual(made.json().restore, []);
    const r = await runAt('promotion-strategy-close', closeCmd, ['--product', pid(1), '--id', sid, '--execute'], p);
    assert.equal(r.code, 1);
    assert.match(item(r, sid).detail, /kind 2 \(指定达人\): a designated-creator strategy names its creators.*or pass --designated to close it with this command/);
    assert.equal(creates(p).length, 1);
    assert.ok(!p.log.some((l) => l === 'POST /pc/api/strategy/close'), 'nothing was sent to close it');
    assert.deepEqual(drawer(p, pid(1)).map((s) => s.operations.map((o) => o.type)), [[3, 4, 1, 98, 97]], 'the strategy is untouched');
});

test('help and header: availability, evidence grade, the restore and the open questions are said in the help and the source file', () => {
    const source = fs.readFileSync(new URL('../src/commands/buyin/promotion-strategy-create-designated.mjs', import.meta.url), 'utf8');
    const head = source.split('\nimport ')[0];
    assert.match(head, /AVAILABILITY: implemented, registered-ready .* previewable .* verified OFFLINE against a fake platform .* NEVER been run against the platform and real execution is NOT authorized/s);
    assert.match(head, /Evidence grade B/);
    assert.match(head, /NOT KNOWN \(the open questions of the spec\)/);
    assert.match(head, /NOT MIRRORED: the page also disables 阶梯佣金 for an 即时零售 small shop \(isImmediateSmallshop: account_type 11 and account_child_type 4 of the account info the page keeps in its session\)/);
    assert.match(head, /a dated --end is judged against the clock of that moment too/);
    assert.match(head, /RESTORE: not a value \(restorable: false\)\..*UNLESS they are given --designated.*promotion-strategy-delete … --designated.*the PAGE's strategy drawer/s);
    assert.ok((head.match(/^\/\/ CITE /gm) ?? []).length >= 30, 'the code it follows is cited');
    for (const line of head.split('\n').filter((l) => l.startsWith('// CITE '))) {
        const m = /^\/\/ CITE (\S+) @(\d+) (.+)$/.exec(line);
        assert.ok(m && m[3].length <= 300, `a CITE line is "file @offset fragment" with a fragment of at most 300 characters: ${line.slice(0, 60)}`);
    }
    const help = designated.help;
    assert.match(help, /promotion-strategy-close --product <id> --id <strategy id> --designated/);
    assert.match(help, /without --designated those commands REFUSE a designated-creator strategy on purpose/);
    assert.match(help, /or in the PAGE's strategy drawer/);
    assert.match(help, /never signs an agreement/);
    assert.match(help, /Availability: previewable .*verified OFFLINE only.*never run against the platform \(evidence grade B\); real execution is NOT authorized/s);
    assert.match(help, /ONE request, POST \/pc\/api\/strategy\/create/);
    assert.match(help, /have never been seen/);
    assert.match(help, /--uid <uids>/);
    assert.match(help, /--platform <p>\s+douyin \(default: 抖音火山, app_id 1128\) \| xigua \(西瓜头条, app_id 13\)/);
    assert.match(help, /--ad-requirement <l>/);
    assert.match(help, /--end <e>.*\(checked again just before the send\)/);
    assert.match(help, /--agreement <file>/);
    assert.match(help, /a product WITHOUT an entry has no range in the page's per-product form \(its validator rejects every value of a fixed or a double\s+commission, and a double\s+commission's second value also needs the entry's upper_limit\), so it is BLOCKED with that reason instead of being held to 0-80/);
    assert.match(help, /In the shop's low-commission EFFECT period \(low_cos_status 2 of its switches\) the page also refuses a value\s+below the highest low_cos_limit of the products \(最低佣金N%, 1 for a product without one\) and so does this command; in the WARNING period \(status 1\) the page only warns and so does the preview/);
    assert.match(help, /NOT mirrored: the page disables 阶梯佣金 for an 即时零售 shop \(isImmediateSmallshop: account_type 11, account_child_type 4 of the account info it keeps\); this command does not read that, so a\s+ladder request is still sent for such a shop and the platform decides/);
    assert.match(help, /A write is sent once and never retried/);
    assert.doesNotMatch(source, /\b(PageTransport|HttpTransport)\b|ctx\.makeTransport|guard\s*:\s*false/);
});
