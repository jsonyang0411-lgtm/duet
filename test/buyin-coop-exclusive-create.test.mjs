import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as create from '../src/commands/buyin/plan-exclusive-create.mjs';
import { SHOP, answered, assertWriteHelp, balanced, deliveredRow, item, postCount, productId, run, sampleConf } from './buyin-coop-harness.mjs';
import { CREATE_PATH, createFake } from './buyin-coop-create-fake.mjs';

// `plan-exclusive-create` against a fake 推广管理 table and a fake createExclusivePlanProducts. The request is asserted LITERALLY against what the new create page's code builds (the
// builder is cited in the command); the answer shapes are the two the pages read (self_manage_failed, data.failed_ids_new). Every id and number is made up.

const P1 = productId(1);
const P2 = productId(2);
const P3 = productId(3);
const fake = (over = {}) => createFake({ rows: [], ...over });
const go = (argv, p) => run('plan-exclusive-create', create, argv, p);
const BASE = { sale_30_day: 1, sell_score: 1, fans_num: 1, level: 1, default_sus_audit: 0, high_potential_kol: 0 };
const agreement = (targets) => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dy-coop-')), 'agreement.json');
    fs.writeFileSync(file, JSON.stringify({ targets }));
    return file;
};
const common = ['--cos-ratio', '12', '--buy-sample', 'on', '--buy-threshold', '9']; // 买样返款 on with its threshold: the form's threshold input exists only while the switch is on
const off = ['--cos-ratio', '12']; // 买样返款 off (the default): no threshold

test('a preview: the products are looked up in the promotion table (GET only) and the whole body is printed as the new create page builds it; nothing is written', async () => {
    const p = fake();
    const r = await go(['--id', `${P1},${P2}`, ...common], p);
    assert.equal(r.code, 0, r.err);
    assert.equal(postCount(p), 0);
    assert.deepEqual(p.log, ['GET /pc/api/promotion/getDeliveredProductList']);
    assert.equal(p.reads[0].product_info, `${P1},${P2}`);
    const res = r.json();
    assert.equal(res.overall, 'PREVIEW_ONLY');
    assert.deepEqual(res.request, {
        method: 'POST', path: CREATE_PATH,
        body: {
            cos_ratio: '12,12', product_ids: `${P1},${P2}`,
            product_sample_conf: [{ ...BASE, buy_volume_limit: 9, sample_type: 0, buy_style: 1, apply_style: 2 }, { ...BASE, buy_volume_limit: 9, sample_type: 0, buy_style: 1, apply_style: 2 }],
        },
    });
    assert.deepEqual([item(r, P1).currentValue, item(r, P1).outcome], ['no promotion', 'PREVIEW']);
    assert.equal(item(r, P1).desiredValue, 'cos_ratio=12 apply_style=2 buy_style=1 buy_volume_limit=9');
    assert.match(item(r, P1).detail, /no promotion yet; would be created with commission 12, 免费申样 off, 买样返款 on \(threshold 9\)/);
    assert.doesNotMatch(item(r, P1).detail, /MUST have 买样返款/, 'the caution about a product that must have it is for a request that says off');
    assert.match(res.note, /request: what a run with --execute would send/);
    assert.ok(balanced(r));
});

test('a real write: identity, the lookup, ONE POST with the JSON header, the lookup again — the product now has a promotion that reads as requested: VERIFIED_SUCCESS; restore is empty on purpose', async () => {
    const p = fake();
    const r = await go(['--id', `${P1},${P2}`, ...common, '--execute', '--expect-shop-id', SHOP], p);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(p.log, ['GET /index/getUser', 'GET /pc/api/promotion/getDeliveredProductList', `POST ${CREATE_PATH}`, 'GET /pc/api/promotion/getDeliveredProductList']);
    assert.deepEqual(p.writes[0].headers, [['Content-Type', 'application/json']]);
    assert.deepEqual(p.writes[0].body.product_sample_conf[0], { ...BASE, buy_volume_limit: 9, sample_type: 0, buy_style: 1, apply_style: 2 });
    assert.equal(p.rows.length, 2);
    assert.equal(item(r, P1).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r, P2).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r, P1).observedValue, 'cos_ratio=12 apply_style=2 buy_style=1 buy_volume_limit=9');
    const res = r.json();
    assert.equal(res.overall, 'VERIFIED');
    assert.deepEqual(res.restore, []);
    assert.match(res.notes.join(), /restore is empty on purpose \(restorable: false\)/);
    assert.equal(res.transport.identity.verdict, 'MATCH');
    assert.ok(balanced(r));
});

test('the body, literally, for the page\'s own choices: 免费申样 on with thresholds (written over the base), buy off, and one commission per product through an agreement', async () => {
    const p = fake();
    const r = await go(['--agreement', agreement([{ id: P1, to: 10 }, { id: P2, to: '0' }, { id: P3, to: 80 }]), '--free-sample', 'on', '--sale-30-day', '3', '--level', '4', '--suspend-audit', '1', '--high-potential', 'on', '--execute'], p);
    assert.equal(r.code, 0, r.err);
    const body = p.writes[0].body;
    assert.equal(body.cos_ratio, '10,0,80');
    assert.equal(body.product_ids, `${P1},${P2},${P3}`);
    // 买样返款 off: the form has no threshold input, so buy_volume_limit is Number(undefined) = NaN, which JSON writes as null
    const expected = { sale_30_day: 3, sell_score: 1, fans_num: 1, level: 4, default_sus_audit: 1, high_potential_kol: 1, apply_style: 1, buy_volume_limit: null, sample_type: 0, buy_style: 2 };
    for (const c of body.product_sample_conf) assert.deepEqual(c, expected);
    assert.deepEqual(Object.keys(body.product_sample_conf[0]), ['sale_30_day', 'sell_score', 'fans_num', 'level', 'default_sus_audit', 'high_potential_kol', 'apply_style', 'buy_volume_limit', 'sample_type', 'buy_style'],
        'the keys in the order the page\'s builder makes them: the base, the free-sample choices, then buy_volume_limit, sample_type, buy_style, apply_style (already present)');
    assert.deepEqual(r.json().items.map((x) => x.outcome), ['VERIFIED_SUCCESS', 'VERIFIED_SUCCESS', 'VERIFIED_SUCCESS']);
    assert.match(item(r, P1).desiredValue, /^cos_ratio=10 apply_style=1 buy_style=2 sale_30_day=3 fans_num=1 level=4 default_sus_audit=1 high_potential_kol=1$/, 'no buy_volume_limit is compared for a product whose 买样返款 is off');
    // the same with 买样返款 on: the form's threshold and buy_style 1
    const on = fake();
    const t = await go(['--id', P1, '--cos-ratio', '5', '--buy-sample', 'on', '--buy-threshold', '3', '--free-sample', 'on', '--level', '4', '--execute'], on);
    assert.equal(t.code, 0, t.err);
    assert.deepEqual(on.writes[0].body.product_sample_conf[0], { ...BASE, level: 4, apply_style: 1, buy_volume_limit: 3, sample_type: 0, buy_style: 1 });
});

test('a product that already has a promotion is blocked (the page\'s picker disables it) and is not in the request of the others', async () => {
    const p = fake({ rows: [deliveredRow(1, sampleConf(), { product_id: P1 })] });
    const r = await go(['--id', `${P1},${P2}`, ...common, '--execute'], p);
    assert.equal(item(r, P1).outcome, 'FAILED');
    assert.equal(item(r, P1).notSent, true);
    assert.match(item(r, P1).detail, /the product already has a promotion \(promotion_id <digits>, status 2\)/);
    assert.equal(p.writes[0].body.product_ids, P2);
    assert.equal(r.json().overall, 'PARTIAL');
});

test('the lookup cannot tell whether a product has a promotion (the filter is not applied and the table is longer than a page): nothing is sent for it', async () => {
    const rows = Array.from({ length: 30 }, (_, i) => deliveredRow(i + 10, sampleConf()));
    const p = createFake({ rows, filter: false });
    const r = await go(['--id', P1, ...common, '--execute'], p);
    assert.equal(item(r, P1).outcome, 'FAILED');
    assert.equal(item(r, P1).notSent, true);
    assert.match(item(r, P1).detail, /cannot be told whether the product already has a promotion/);
    assert.equal(postCount(p), 0);
});

test('the platform names a failed product in self_manage_failed (top of the answer): THAT product is FAILED with its words, the other is verified — PARTIAL', async () => {
    const p = fake({ write: 'partial' });
    const r = await go(['--id', `${P1},${P2}`, ...common, '--execute'], p);
    assert.equal(r.code, 1);
    assert.equal(item(r, P1).outcome, 'FAILED');
    assert.match(item(r, P1).detail, /^商品佣金率超过上限/);
    assert.equal(item(r, P2).outcome, 'VERIFIED_SUCCESS');
    assert.equal(r.json().overall, 'PARTIAL');
    assert.equal(postCount(p), 1);
});

test('data.failed_ids_new: an entry naming a product, an object keyed by product id, and an entry naming nobody (nobody is a success then)', async () => {
    const named = await go(['--id', `${P1},${P2}`, ...common, '--execute'], fake({ write: 'partial-new' }));
    assert.equal(item(named, P1).outcome, 'FAILED');
    assert.equal(item(named, P2).outcome, 'VERIFIED_SUCCESS');
    const map = await go(['--id', `${P1},${P2}`, ...common, '--execute'], fake({ write: 'partial-map' }));
    assert.equal(item(map, P1).outcome, 'FAILED');
    assert.equal(item(map, P2).outcome, 'VERIFIED_SUCCESS');
    const anon = await go(['--id', `${P1},${P2}`, ...common, '--execute'], fake({ write: 'partial-anon' }));
    assert.equal(item(anon, P1).outcome, 'INDETERMINATE', 'the platform did not create it and named nobody: not a success, not a refusal');
    assert.equal(item(anon, P2).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(anon.err, /商品佣金率超过上限/);
    assert.equal(anon.json().overall, 'UNCERTAIN');
});

test('odd failure parts are anomalies: a list that is not a list / an object, self_manage_failed as a list, a key that is not an id', async () => {
    for (const [label, answer, expected] of [
        ['failed_ids_new a text', { failed_ids_new: 'x' }, /data\.failed_ids_new is a string, not a list/],
        ['self_manage_failed a list', { __top: { self_manage_failed: [P1] } }, /self_manage_failed is a list, not an object keyed by product id/],
        ['a key that names no target', { failed_ids_new: { abc: 'x' } }, /errorDetails names product_id abc, which was not a target of this write/],
    ]) {
        const p = fake();
        const original = p.handle;
        p.handle = (payload) => {
            const out = original(payload);
            if (payload.method !== 'POST') return out;
            const { __top, ...data } = answer;
            return answered(payload, { st: 0, code: 0, msg: '', data, ...(__top ?? {}) });
        };
        const r = await go(['--id', P1, ...common, '--execute'], p);
        assert.match(item(r, P1).detail, expected, label);
        assert.notEqual(item(r, P1).outcome, 'VERIFIED_SUCCESS', label);
    }
});

test('the product does not show in the table afterwards, or shows another commission: ACCEPTED_UNVERIFIED, never a success; the state read-back is what decides', async () => {
    const hidden = await go(['--id', P1, ...common, '--execute'], fake({ write: 'noshow' }));
    assert.equal(item(hidden, P1).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(hidden, P1).detail, /a later read reported no value for the field this write changed/);
    assert.equal(hidden.code, 1);
    const other = await go(['--id', P1, ...common, '--execute'], fake({ write: 'other-cos' }));
    assert.equal(item(other, P1).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(other, P1).detail, /a later read shows cos_ratio=99 apply_style=2 buy_style=1 buy_volume_limit=9, which is neither the previous value \(no promotion\) nor the requested cos_ratio=12/);
});

test('refusal / lost answer / empty 200 / accepted-not-applied / st / strange part / wall / login / cannot-start end as the framework says, one write each', async () => {
    const refuse = await go(['--id', P1, ...common, '--execute'], fake({ write: 'refuse' }));
    assert.equal(item(refuse, P1).outcome, 'FAILED');
    assert.match(item(refuse, P1).detail, /操作失败 <digits>/);
    assert.doesNotMatch(refuse.out + refuse.err, new RegExp(SHOP));
    const lost = await go(['--id', P1, ...common, '--execute'], fake({ write: 'lost' }));
    assert.equal(item(lost, P1).outcome, 'OBSERVED_DESIRED_STATE');
    const empty = await go(['--id', P1, ...common, '--execute'], fake({ write: 'empty' }));
    assert.match(item(empty, P1).detail, /the answer is not JSON \(HTTP 200, 0 bytes\)/);
    const ignored = await go(['--id', P1, ...common, '--execute'], fake({ write: 'ignored' }));
    assert.equal(item(ignored, P1).outcome, 'ACCEPTED_UNVERIFIED');
    const st = await go(['--id', P1, ...common, '--execute'], fake({ write: 'st' }));
    assert.match(item(st, P1).detail, /st is 2001, not 0/);
    const strange = await go(['--id', P1, ...common, '--execute'], fake({ write: 'strange' }));
    assert.match(item(strange, P1).detail, /"error_list"/);
    const wall = await go(['--id', P1, ...common, '--execute'], fake({ write: 'wall' }));
    assert.equal(wall.code, 76);
    const login = await go(['--id', P1, ...common, '--execute'], fake({ write: 'login' }));
    assert.equal(login.code, 77);
    const unsent = await go(['--id', P1, ...common, '--execute'], fake({ write: 'unsent' }));
    assert.equal(item(unsent, P1).notSent, true);
    assert.equal(unsent.json().platformWrites, 0);
    for (const r of [refuse, lost, empty, ignored, st, strange, wall, login, unsent]) { assert.ok(balanced(r)); assert.ok(postCount(r.platform) <= 1); }
});

test('the lookup changed shape or is a login: the run stops before any write', async () => {
    const shapes = [
        ['no data', (a) => { delete a.data; }],
        ['row without apply_sample_conf', (a) => { delete a.data[0].apply_sample_conf; }],
        ['cos_ratio a text', (a) => { a.data[0].cos_ratio = '12'; }],
        ['status a text', (a) => { a.data[0].status = 'on'; }],
    ];
    for (const [label, mutate] of shapes) {
        const p = fake({ rows: [deliveredRow(1, sampleConf(), { product_id: P1 })] });
        p.override = (payload, url) => {
            if (url.pathname !== '/pc/api/promotion/getDeliveredProductList') return undefined;
            const a = { st: 0, code: 0, msg: '', data: [deliveredRow(1, sampleConf(), { product_id: P1 })], total: 1 };
            mutate(a);
            return answered(payload, a);
        };
        const r = await go(['--id', P1, ...common, '--execute'], p);
        assert.equal(r.code, 1, label);
        assert.match(r.err, /SCHEMA_MISMATCH/, label);
        assert.equal(postCount(p), 0, label);
        assert.ok(balanced(r), label);
    }
    const login = fake();
    login.override = (payload, url) => (url.pathname === '/pc/api/promotion/getDeliveredProductList' ? answered(payload, { st: 10008, code: 10008, msg: '登录信息已失效，请重新登录', data: [] }) : undefined);
    const l = await go(['--id', P1, ...common, '--execute'], login);
    assert.equal(l.code, 77);
    assert.equal(postCount(login), 0);
});

test('another login: exit 79 and nothing else is sent', async () => {
    const p = fake();
    p.shop = '9100000000000002';
    const r = await go(['--id', P1, ...common, '--execute', '--expect-shop-id', SHOP], p);
    assert.equal(r.code, 79);
    assert.deepEqual(p.log, ['GET /index/getUser']);
});

test('usage errors come before any transport is made: commission, threshold, free-sample thresholds, ids, agreement', async () => {
    const hundredOne = Array.from({ length: 101 }, (_, i) => productId(i + 1)).join(',');
    const on9 = ['--buy-sample', 'on', '--buy-threshold', '9'];
    const bad = [
        [], ['--id', P1], ['--id', P1, '--cos-ratio', '12', '--buy-sample', 'on'], ['--cos-ratio', '12', ...on9], ['--id', 'x', ...common], ['--id', `${P1},${P1}`, ...common], ['--id', hundredOne, ...common],
        ['--id', P1, '--cos-ratio', '81', ...on9], ['--id', P1, '--cos-ratio', '-1', ...on9], ['--id', P1, '--cos-ratio', '1.5', ...on9],
        ['--id', P1, '--cos-ratio', '', ...on9], ['--id', P1, '--cos-ratio', '00', ...on9], ['--id', P1, '--cos-ratio', '1e1', ...on9],
        ['--id', P1, '--cos-ratio', '12', '--buy-sample', 'on', '--buy-threshold', '2'], ['--id', P1, '--cos-ratio', '12', '--buy-sample', 'on', '--buy-threshold', '10001'],
        ['--id', P1, '--cos-ratio', '12', '--buy-sample', 'on', '--buy-threshold', '3.5'],
        // a threshold belongs to 买样返款 on: the form has no threshold input for a product whose switch is off
        ['--id', P1, '--cos-ratio', '12', '--buy-threshold', '9'], ['--id', P1, '--cos-ratio', '12', '--buy-sample', 'off', '--buy-threshold', '9'],
        ['--id', P1, ...common, '--buy-sample', 'yes'], ['--id', P1, ...off, '--free-sample', 'constructor'], ['--id', P1, ...common, '--level', '3'], ['--id', P1, ...common, '--free-sample', 'off', '--level', '3'],
        ['--id', P1, ...common, '--free-sample', 'on', '--level', '7'], ['--id', P1, ...common, '--free-sample', 'on', '--sale-30-day', '0'], ['--id', P1, ...common, '--transport', 'http'],
        ['--id', P1, ...common, '--from', 'x'], ['--agreement', '/nonexistent.json', ...on9],
        ['--agreement', agreement([{ id: P1, to: 12 }]), '--cos-ratio', '12', ...on9], ['--agreement', agreement([{ id: P1, to: 12, from: 5 }]), ...on9],
        ['--agreement', agreement([{ id: P1, to: 81 }]), ...on9], ['--agreement', agreement([{ id: P1, to: 'lots' }]), ...on9],
    ];
    for (const argv of bad) {
        const p = fake();
        const r = await go(argv, p);
        assert.equal(r.code, 2, argv.join(' ').slice(0, 100));
        assert.equal(r.made, 0);
        assert.deepEqual(p.log, []);
    }
    const hundred = Array.from({ length: 100 }, (_, i) => productId(i + 1)).join(',');
    const ok = await go(['--id', hundred, ...common], fake());
    assert.equal(ok.code, 0, ok.err.slice(0, 200));
    assert.equal(ok.json().request.body.product_ids.split(',').length, 100);
});

test('--help states the page function, what it creates, what is not covered and what is not verified', () => {
    assert.match(create.help, /^dy buyin plan-exclusive-create — CREATE .*\(WRITE: a preview unless --execute\)/);
    assert.match(create.help, /api_exclusive_create_exclusive_plan_products/);
    assert.match(create.help, /It CREATES|it CREATES/);
    assert.match(create.help, /Not covered/);
    assert.match(create.help, /Not verified/);
    assert.match(create.help, /0 to 80/);
    assertWriteHelp(create.help, 'plan-exclusive-create');
});

// ------------------------------------------------------------------------------------------------------------------ the form's own logic for the 买样返款 column, sell_score, and the rules the picker's rows would show

/** A platform that turns the created row into what it would for a product of a given kind (the flags the picker's rows and the main table carry). */
const kind = (flags, rowOver = {}) => {
    const p = fake();
    const original = p.handle;
    p.handle = (payload) => {
        const out = original(payload);
        if (payload.method === 'POST') for (const r of p.rows) { Object.assign(r.apply_sample_conf, flags); Object.assign(r, rowOver); }
        return out;
    };
    return p;
};

test('买样返款 off (the default): the form has no threshold input, so the body carries buy_style 2 and buy_volume_limit null, and the read-back compares buy_style only', async () => {
    const p = fake();
    const r = await go(['--id', `${P1},${P2}`, ...off], p);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().request.body.product_sample_conf[0], { ...BASE, buy_volume_limit: null, sample_type: 0, buy_style: 2, apply_style: 2 });
    assert.equal(item(r, P1).desiredValue, 'cos_ratio=12 apply_style=2 buy_style=2');
    assert.match(item(r, P1).detail, /买样返款 off \(no threshold: the form sends buy_volume_limit null\); if this product MUST have 买样返款 \(must_buy_sample\) the page would send buy_style 1 and a threshold for it/);
    const w = await go(['--id', `${P1},${P2}`, ...off, '--execute'], p);
    assert.equal(w.code, 0, w.err);
    assert.match(p.writes[0].raw ?? JSON.stringify(p.writes[0].body), /"buy_volume_limit":null/, 'null on the wire');
    assert.deepEqual([item(w, P1).outcome, item(w, P2).outcome], ['VERIFIED_SUCCESS', 'VERIFIED_SUCCESS']);
    assert.equal(item(w, P1).observedValue, 'cos_ratio=12 apply_style=2 buy_style=2', 'whatever the platform stores as the threshold of a product with 买样返款 off is not compared');
});

test('the threshold belongs to 买样返款 on: required with on (3 to 10000), refused with off — the preview and the usage errors say why', async () => {
    const missing = await go(['--id', P1, '--cos-ratio', '12', '--buy-sample', 'on'], fake());
    assert.equal(missing.code, 2);
    assert.match(missing.err, /--buy-threshold is required with --buy-sample on \(3 to 10000\): the form's threshold input exists only while 买样返款 is on, and it is required there/);
    for (const argv of [['--buy-threshold', '9'], ['--buy-sample', 'off', '--buy-threshold', '9']]) {
        const r = await go(['--id', P1, '--cos-ratio', '12', ...argv], fake());
        assert.equal(r.code, 2, argv.join(' '));
        assert.match(r.err, /--buy-threshold applies only while 买样返款 is on: add --buy-sample on \(with it off the page's form has no threshold input and sends buy_volume_limit null\)/);
        assert.equal(r.made, 0);
    }
    for (const n of ['3', '10000']) assert.equal((await go(['--id', P1, '--cos-ratio', '12', '--buy-sample', 'on', '--buy-threshold', n], fake())).code, 0, n);
});

test('带货口碑分: a value given with --sell-score is SENT but no row carries it, so the target ends ACCEPTED_UNVERIFIED and the preview and the result say so; a row that does carry it verifies', async () => {
    const args = ['--id', P1, ...common, '--free-sample', 'on', '--sell-score', '4'];
    const preview = await go(args, fake());
    assert.match(item(preview, P1).detail, /带货口碑分 \(sell_score\) is sent as 4 and is not in the table's row, so it cannot be read back: this target can only end ACCEPTED_UNVERIFIED/);
    assert.match(item(preview, P1).desiredValue, / sell_score=4$/);
    const p = fake();
    const r = await go([...args, '--execute'], p);
    assert.equal(p.writes[0].body.product_sample_conf[0].sell_score, 4, 'it is sent');
    assert.equal(item(r, P1).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(r, P1).detail, /sell_score=absent, which is neither the previous value \(no promotion\) nor the requested .* sell_score=4/);
    assert.equal(r.code, 1);
    assert.equal(r.json().overall, 'UNCERTAIN');
    assert.match(r.json().notes.join('\n'), /带货口碑分 \(sell_score\) was sent as 4 \(the value you gave\) and is not read back: no captured row of the main table carries it, so a target cannot be VERIFIED_SUCCESS unless its row shows it/);
    // a row that does carry it (none was ever captured) decides: the value must be the requested one
    const carries = await go([...args, '--execute'], createFake({ rows: [], carrySell: true }));
    assert.equal(item(carries, P1).outcome, 'VERIFIED_SUCCESS');
    assert.match(item(carries, P1).observedValue, / sell_score=4$/);
    const other = createFake({ rows: [], carrySell: true });
    const original = other.handle;
    other.handle = (payload) => { const out = original(payload); if (payload.method === 'POST') other.rows[0].apply_sample_conf.sell_score = 2; return out; };
    const moved = await go([...args, '--execute'], other);
    assert.equal(item(moved, P1).outcome, 'ACCEPTED_UNVERIFIED', 'a row that carries another value is not a success either');
    // without --sell-score the base value 1 is sent, and the target can be verified on what it asked for; the result still says the base was not read back
    const base = await go(['--id', P1, ...common, '--free-sample', 'on', '--execute'], fake());
    assert.equal(item(base, P1).outcome, 'VERIFIED_SUCCESS');
    assert.doesNotMatch(item(base, P1).desiredValue, /sell_score/);
    assert.match(base.json().notes.join('\n'), /带货口碑分 \(sell_score\) was sent as 1 \(the form's base, 不限\) and is not read back/);
    // 免费申样 off: no sell_score talk at all
    const none = await go(['--id', P1, ...common, '--execute'], fake());
    assert.doesNotMatch(none.json().notes.join('\n'), /sell_score/);
});

test('the rules the picker\'s rows would show are said not to be read, in every result; after a write the result names a product whose row shows the request went against one of them', async () => {
    const preview = await go(['--id', P1, ...off], fake());
    assert.match(preview.json().notes.join('\n'), /the product picker's rows \(未推广商品: is_pass, must_buy_sample, can_buy_style, can_apply_style, is_cross_border\), which decide per product what the page offers, forces or refuses, are not read by this command/);
    // a product that must have 买样返款, created with it off: the platform made it buy_style 1 (the page would never have sent 2) — not a success, and the note says why
    const must = kind({ must_buy_sample: true, buy_style: 1 });
    const m = await go(['--id', P1, ...off, '--execute'], must);
    assert.equal(item(m, P1).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(m, P1).detail, /buy_style=1, which is neither the previous value \(no promotion\) nor the requested cos_ratio=12 apply_style=2 buy_style=2/);
    assert.ok(m.json().notes.some((x) => x.startsWith(`product ${P1}: the platform's row says it must have 买样返款 (must_buy_sample): the page's form has no switch for such a product and sends buy_style 1 with a threshold, but this request said 买样返款 off`)));
    // the same product with 买样返款 on is what the page would have sent: no note
    const fine = await go(['--id', P1, ...common, '--execute'], kind({ must_buy_sample: true }));
    assert.equal(item(fine, P1).outcome, 'VERIFIED_SUCCESS');
    assert.ok(!fine.json().notes.some((x) => x.includes('must_buy_sample): the page')));
    // can_buy_style false with 买样返款 on; can_apply_style false and cross-border with 免费申样 on
    const cant = await go(['--id', P1, ...common, '--free-sample', 'on', '--execute'], kind({ can_buy_style: false, can_apply_style: false, is_cross_border: true }));
    const notes = cant.json().notes.join('\n');
    assert.match(notes, new RegExp(`product ${P1}: the platform's row says can_buy_style is false: the page disables the 买样返款 switch for such a product, but this request turned it on`));
    assert.match(notes, new RegExp(`product ${P1}: the platform's row says can_apply_style is false: the page offers no 免费申样 change for such a product, but this request turned it on`));
    assert.match(notes, new RegExp(`product ${P1}: the platform's row says it is a cross-border product \\(the page: 当前商品为跨境商品，不支持设置免费申样\\), but this request turned 免费申样 on`));
    // a run that wrote nothing has nothing to add
    const blocked = await go(['--id', P1, ...off, '--execute'], fake({ rows: [deliveredRow(1, sampleConf({ must_buy_sample: true }), { product_id: P1 })] }));
    assert.equal(blocked.json().platformWrites, 0);
    assert.ok(!blocked.json().notes.some((x) => x.startsWith('product ')));
});

test('--help: --id points at the 未推广商品 list (promotion-unpromoted), the threshold and default claims are the form\'s, and the rules it cannot see are named', () => {
    const idLine = create.help.split('\n').find((l) => l.includes('--id <product ids>'));
    assert.match(idLine, /buyin promotion-unpromoted/);
    assert.doesNotMatch(create.help, /delivered-products/, 'that lists products that already have a promotion');
    assert.doesNotMatch(create.help, /always sends one/, 'the page\'s form does not send a threshold for a product whose 买样返款 is off');
    assert.match(create.help, /is_pass is 2/);
    assert.match(create.help, /A product that MUST have it \(must_buy_sample\) has no switch on the page, which sends buy_style 1 and a threshold for it/);
    assert.match(create.help, /With off it is refused: the page's form has no threshold\s+control for a product whose 买样返款 is off and sends buy_volume_limit null/);
    assert.match(create.help, /no row of the main table carries it, so a write that gives it cannot be read back: ACCEPTED_UNVERIFIED/);
    assert.match(create.help, /the\s+picker's rows were never read/);
});
