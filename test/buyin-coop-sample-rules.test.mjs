import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as freeRule from '../src/commands/buyin/sample-free-rule.mjs';
import * as buyRule from '../src/commands/buyin/sample-buy-rule.mjs';
import {
    SHOP, answered, assertWriteHelp, balanced, deliveredAnswer, deliveredRow, envelope, item, makePlatform, postCount, productId, run, sampleConf, writeAnswer,
} from './buyin-coop-harness.mjs';

// The two sample-rule writes (`sample-free-rule`, `sample-buy-rule`) against a fake 推广管理 main table and a fake /apply_sample_pc_api/merchant/configure.
// The read shapes are the CAPTURED ones (apply_sample_conf with its 19 keys, made-up values); the write answer is the shape the page's code reads
// (data.fail_count, data.fail_info). Every id and number is made up.

const P1 = productId(1);
const P2 = productId(2);
const P3 = productId(3);
const PATH = '/apply_sample_pc_api/merchant/configure';

/** The fake: `rows` are the main table's rows; a configure write copies each product's conf into its row (unless the mode says it is ignored / skipped). */
function fake({ rows, write = 'ok', filter = true, failFirst = false, override = null, strip = [] } = {}) {
    return makePlatform({ rows: rows.map((r) => structuredClone(r)), write, filter, failFirst, override, strip }, (payload, url, p, body) => {
        if (p.override) {
            const replaced = p.override(payload, url, p);
            if (replaced !== undefined) return replaced;
        }
        if (url.pathname === '/pc/api/promotion/getDeliveredProductList') {
            p.reads.push(Object.fromEntries(url.searchParams));
            return deliveredAnswer(payload, p.rows, { filter: p.filter });
        }
        if (payload.method === 'POST' && url.pathname === PATH) {
            const sent = JSON.parse(body);
            p.writes.push({ path: url.pathname, body: sent, headers: payload.headers });
            return writeAnswer(p, payload, (really) => {
                const ids = sent.product_ids.split(',');
                let failed = 0;
                ids.forEach((id, i) => {
                    const row = p.rows.find((r) => r.product_id === id);
                    if (p.failFirst && i === 0) { failed += 1; return; }
                    if (row && really) {
                        row.apply_sample_conf = { ...sent.product_sample_conf[i] };
                        for (const k of p.strip) delete row.apply_sample_conf[k]; // a real row carries neither sell_score nor sample_type
                    }
                });
                return failed ? { fail_count: failed, fail_info: ['商品暂不支持该规则'] } : {};
            });
        }
        return undefined;
    });
}

const row = (n, over = {}, rowOver = {}) => deliveredRow(n, sampleConf(over), rowOver);
const confOf = (p, id) => p.rows.find((r) => r.product_id === id).apply_sample_conf;
const go = (mod, name, argv, p, env) => run(name, mod, argv, p, { env });
const free = (argv, p, env) => go(freeRule, 'sample-free-rule', argv, p, env);
const buy = (argv, p, env) => go(buyRule, 'sample-buy-rule', argv, p, env);

test('the fixture tells its fields apart: the ranged numbers of the base conf are all different and none looks like an enumeration member; the enumerations are covered by rows below', () => {
    const conf = sampleConf();
    const ranged = ['buy_volume_limit', 'buy_volume_sug', 'sale_30_day', 'fans_num', 'level', 'operate_free_type'].map((k) => conf[k]);
    assert.equal(new Set(ranged).size, ranged.length);
    assert.ok(ranged.every((n) => n >= 3), 'a swap with an enumeration field (0, 1 or 2) is visible');
    assert.equal(new Set([productId(1), productId(2), productId(3)]).size, 3);
    assert.notEqual(deliveredRow(1).promotion_id, deliveredRow(1).product_id);
    assert.notEqual(deliveredRow(1).cos_info.all_cos_ratio_type, deliveredRow(1).status);
});

test('free rule, a preview: the table is read, the request is printed with the row\'s whole conf, and nothing is written', async () => {
    const p = fake({ rows: [row(1)] });
    const r = await free(['--id', P1, '--apply', 'on', '--level', '5'], p);
    assert.equal(r.code, 0, r.err);
    assert.equal(postCount(p), 0);
    assert.deepEqual(p.log, ['GET /pc/api/promotion/getDeliveredProductList']);
    const res = r.json();
    assert.equal(res.executed, false);
    assert.equal(res.overall, 'PREVIEW_ONLY');
    assert.equal(res.platformWrites, 0);
    assert.equal(item(r, P1).outcome, 'PREVIEW');
    assert.equal(item(r, P1).currentValue, 'apply_style=2 level=4');
    assert.equal(item(r, P1).desiredValue, 'apply_style=1 level=5');
    // the request the page's drawer builds: the row's conf (19 keys) with the seven form keys written over it and sample_type 0
    assert.equal(res.request.method, 'POST');
    assert.equal(res.request.path, PATH);
    assert.deepEqual(res.request.body, {
        product_ids: P1,
        product_sample_conf: [{ ...sampleConf(), apply_style: 1, sale_30_day: 7, sell_score: 1, fans_num: 3, level: 5, default_sus_audit: 1, high_potential_kol: 0, sample_type: 0 }],
    });
    assert.match(res.note, /request: what a run with --execute would send/);
    assert.deepEqual(p.reads[0], {
        page: '1', pageSize: '20', page_size: '20', status: '0', apply_filter: '0', buy_filter: '0', flow_filter: '0', strategy_kol_filter: '0', strategy_cos_filter: '0',
        promotion_kol_filter: '0', product_tag_filter: '0', product_info: P1, re_open_filter: '0', traction_benefit_filter: '0', rights_status_filter: '0',
    });
    assert.ok(balanced(r));
    assert.equal(r.made, 1);
});

test('free rule, a real write: identity first, the read, ONE write with the JSON header, the read-back — VERIFIED_SUCCESS, what it was before in "previous"', async () => {
    const p = fake({ rows: [row(1), row(2, { apply_style: 1, sell_score: 3 })] }); // P2's row carries its sell_score (no captured row does): a threshold write keeps it
    const r = await free(['--id', `${P1},${P2}`, '--apply', 'on', '--sale-30-day', '3', '--suspend-audit', '0', '--execute', '--expect-shop-id', SHOP], p);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(p.log, [
        'GET /index/getUser', 'GET /pc/api/promotion/getDeliveredProductList', 'POST /apply_sample_pc_api/merchant/configure', 'GET /pc/api/promotion/getDeliveredProductList',
    ]);
    assert.equal(postCount(p), 1);
    assert.deepEqual(p.writes[0].headers, [['Content-Type', 'application/json']]);
    assert.deepEqual(p.writes[0].body.product_ids, `${P1},${P2}`);
    const written = p.writes[0].body.product_sample_conf;
    assert.equal(written.length, 2);
    assert.deepEqual(written.map((c) => [c.apply_style, c.sale_30_day, c.default_sus_audit, c.sample_type]), [[1, 3, 0, 0], [1, 3, 0, 0]]);
    const res = r.json();
    assert.equal(res.overall, 'VERIFIED');
    assert.equal(res.platformWrites, 1);
    assert.equal(item(r, P1).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r, P2).outcome, 'VERIFIED_SUCCESS');
    assert.equal(confOf(p, P1).apply_style, 1);
    assert.equal(res.transport.identity.verdict, 'MATCH');
    assert.deepEqual(res.restore, [], 'no scalar can carry the old rules back: they are in previous');
    assert.equal(res.previous[P1].apply_style, 2);
    assert.equal(res.previous[P1].sale_30_day, 7);
    assert.equal(res.previous[P2].apply_style, 1);
    assert.doesNotMatch(r.err, /no identity check was requested/);
    assert.ok(balanced(r));
});

test('free rule, no --expect-*: one line says the write went out unchecked, and it still goes out', async () => {
    const p = fake({ rows: [row(1)] });
    const r = await free(['--id', P1, '--apply', 'on', '--execute'], p);
    assert.equal(r.code, 0, r.err);
    assert.match(r.err, /no identity check was requested for this write/);
    assert.equal(r.json().transport.identity.verdict, 'NOT_CHECKED');
});

test('another login: exit 79 and nothing else is sent (not the read, not the write)', async () => {
    const p = fake({ rows: [row(1)] });
    p.shop = '9100000000000002';
    const r = await free(['--id', P1, '--apply', 'on', '--execute', '--expect-shop-id', SHOP], p);
    assert.equal(r.code, 79);
    assert.deepEqual(p.log, ['GET /index/getUser']);
    assert.equal(postCount(p), 0);
    assert.ok(balanced(r));
});

test('switching it off writes apply_style 2 over the row\'s conf and nothing else changes: the thresholds stay as the row had them', async () => {
    const p = fake({ rows: [row(1, { apply_style: 1, sale_30_day: 3, level: 6 })] });
    const r = await free(['--id', P1, '--apply', 'off', '--execute'], p);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(p.writes[0].body.product_sample_conf[0], { ...sampleConf({ apply_style: 2, sale_30_day: 3, level: 6 }), sample_type: 0 });
    assert.equal(item(r, P1).outcome, 'VERIFIED_SUCCESS');
});

test('the thresholds without --apply are written only for a product that has 免费申样 on; one that has it off is blocked, not switched on, and nothing is sent for it', async () => {
    const p = fake({ rows: [row(1, { apply_style: 1, sell_score: 3 }), row(2)] });
    const r = await free(['--id', `${P1},${P2}`, '--fans', '5', '--execute'], p);
    assert.equal(r.code, 1);
    assert.equal(item(r, P1).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r, P2).outcome, 'FAILED');
    assert.equal(item(r, P2).notSent, true);
    assert.match(item(r, P2).detail, /免费申样 is off for this product/);
    assert.equal(p.writes[0].body.product_ids, P1, 'only the product that has it on is in the request');
    assert.equal(r.json().overall, 'PARTIAL');
});

test('the platform\'s own rules are mirrored as blocks: a cross-border product cannot be switched on, and for a product whose can_apply_style is false the page disables the whole 修改免费申样 drawer — no change at all', async () => {
    const p = fake({ rows: [row(1, { is_cross_border: true }), row(2, { can_apply_style: false, not_support_apply_info: '该类目暂不支持申样' }), row(3, { can_apply_style: false, apply_style: 1 })] });
    const r = await free(['--id', `${P1},${P2},${P3}`, '--apply', 'on', '--level', '2', '--sell-score', '1', '--execute'], p);
    assert.match(item(r, P1).detail, /cross-border/);
    assert.match(item(r, P2).detail, /can_apply_style is false/);
    assert.match(item(r, P2).detail, /该类目暂不支持申样/, 'the page shows not_support_apply_info as the reason: so does the block');
    assert.match(item(r, P3).detail, /can_apply_style is false/, 'the drawer is disabled for it too, whether the switch is on or off');
    for (const id of [P1, P2, P3]) assert.equal(item(r, id).notSent, true, id);
    assert.equal(postCount(p), 0);
    // a no-op is still no change (nothing to disable), and a product that can apply keeps working
    const q = fake({ rows: [row(1, { can_apply_style: false, apply_style: 2 }), row(2, { apply_style: 1 })] });
    const ok = await free(['--id', `${P1},${P2}`, '--apply', 'off', '--execute'], q);
    assert.equal(item(ok, P1).outcome, 'NO_CHANGE_NEEDED');
    assert.equal(item(ok, P2).outcome, 'VERIFIED_SUCCESS');
});

test('sell_score (带货口碑分) is on no row: a threshold-only write on a product that has 免费申样 on would reset it unseen to 不限, so it is blocked until --sell-score states it', async () => {
    const p = fake({ rows: [row(1, { apply_style: 1 }), row(2, { apply_style: 1, sell_score: 4 })] });
    const r = await free(['--id', `${P1},${P2}`, '--fans', '4', '--execute'], p);
    assert.equal(item(r, P1).outcome, 'FAILED');
    assert.equal(item(r, P1).notSent, true);
    assert.match(item(r, P1).detail, /sell_score/);
    assert.match(item(r, P1).detail, /--sell-score/);
    assert.equal(item(r, P2).outcome, 'VERIFIED_SUCCESS', 'a row that carries sell_score keeps its own value: nothing is reset');
    assert.equal(p.writes[0].body.product_ids, P2);
    assert.equal(p.writes[0].body.product_sample_conf[0].sell_score, 4);
    // stated with --sell-score: it is sent, and a platform whose row cannot show it leaves the write unverified (never a success)
    const q = fake({ rows: [row(1, { apply_style: 1 })], strip: ['sell_score'] });
    const stated = await free(['--id', P1, '--fans', '4', '--sell-score', '1', '--execute'], q);
    assert.equal(q.writes[0].body.product_sample_conf[0].sell_score, 1);
    assert.equal(item(stated, P1).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(stated, P1).detail, /sell_score=absent/);
});

test('sell_score, switching 免费申样 on from off: allowed as the page\'s drawer does it, and said — in the preview and in the result — that 不限 (1) is sent for it and cannot be read back', async () => {
    const preview = await free(['--id', P1, '--apply', 'on'], fake({ rows: [row(1)] }));
    assert.match(item(preview, P1).detail, /sell_score/);
    assert.match(item(preview, P1).detail, /1 \(不限\)/);
    const p = fake({ rows: [row(1)], strip: ['sell_score'] });
    const r = await free(['--id', P1, '--apply', 'on', '--execute'], p);
    assert.equal(r.code, 0, r.err);
    assert.equal(p.writes[0].body.product_sample_conf[0].sell_score, 1);
    assert.equal(item(r, P1).outcome, 'VERIFIED_SUCCESS', 'sell_score was not asked for: apply_style is what the read-back checks');
    assert.match(r.json().notes.join('\n'), /sell_score is not in the product's row.*1 \(不限\)/);
    // with the value stated there is nothing to disclose
    const q = await free(['--id', P1, '--apply', 'on', '--sell-score', '3'], fake({ rows: [row(1)] }));
    assert.doesNotMatch(item(q, P1).detail, /cannot be read back/);
});

test('already at the requested rule: NO_CHANGE_NEEDED, nothing is sent and the run is a success', async () => {
    const p = fake({ rows: [row(1, { apply_style: 1, level: 5 })] });
    const r = await free(['--id', P1, '--apply', 'on', '--level', '5', '--execute'], p);
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r, P1).outcome, 'NO_CHANGE_NEEDED');
    assert.equal(postCount(p), 0);
    assert.equal(r.json().overall, 'NO_CHANGE');
});

test('a product with no row in the table is "not found": FAILED with notSent, and it is not in the request of the others', async () => {
    const p = fake({ rows: [row(1)] });
    const r = await free(['--id', `${P1},${P3}`, '--apply', 'on', '--execute'], p);
    assert.equal(item(r, P3).outcome, 'FAILED');
    assert.equal(item(r, P3).notSent, true);
    assert.match(item(r, P3).detail, /no row for product/);
    assert.equal(p.writes[0].body.product_ids, P1);
});

test('the search answered the whole table (the filter is not applied): a product beyond the first page is not claimed absent and nothing is sent for it', async () => {
    const rows = Array.from({ length: 30 }, (_, i) => row(i + 1));
    const p = fake({ rows, filter: false });
    const r = await free(['--id', productId(29), '--apply', 'on', '--execute'], p);
    assert.equal(item(r, productId(29)).outcome, 'FAILED');
    assert.equal(item(r, productId(29)).notSent, true);
    assert.match(item(r, productId(29)).detail, /filter may not have been applied/);
    assert.equal(postCount(p), 0);
    assert.match(r.json().lookup.note, /filter may not have been applied/);
});

test('the platform refuses: FAILED with its own words (a shop id it repeats is masked), the read-back confirms nothing moved, exit 1, ONE write', async () => {
    const p = fake({ rows: [row(1)], write: 'refuse' });
    const r = await free(['--id', P1, '--apply', 'on', '--execute'], p);
    assert.equal(r.code, 1);
    assert.equal(item(r, P1).outcome, 'FAILED');
    assert.match(item(r, P1).detail, /the platform refused this write and said why: code 2001 — 操作失败 <digits>/);
    assert.match(item(r, P1).detail, /A later read confirms the value did not change/);
    assert.equal(postCount(p), 1);
    assert.doesNotMatch(r.out + r.err, new RegExp(SHOP));
    assert.ok(balanced(r));
});

test('the answer is lost after the platform applied the write: INDETERMINATE → read back → OBSERVED_DESIRED_STATE, never a success, never re-sent', async () => {
    const p = fake({ rows: [row(1)], write: 'lost' });
    const r = await free(['--id', P1, '--apply', 'on', '--execute'], p);
    assert.equal(r.code, 1);
    assert.equal(item(r, P1).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(r.err, /OUTCOME_UNKNOWN/);
    assert.equal(postCount(p), 1);
    assert.equal(r.json().platformWrites, 1);
});

test('an empty 200 is not an answer: INDETERMINATE, and the read-back only says the state was observed', async () => {
    const p = fake({ rows: [row(1)], write: 'empty' });
    const r = await free(['--id', P1, '--apply', 'on', '--execute'], p);
    assert.equal(item(r, P1).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(item(r, P1).detail, /the answer is not JSON \(HTTP 200, 0 bytes\)/);
    assert.equal(r.code, 1);
});

test('the platform accepts and does not apply: ACCEPTED_UNVERIFIED (the read-back still shows the old rule), exit 1', async () => {
    const p = fake({ rows: [row(1)], write: 'ignored' });
    const r = await free(['--id', P1, '--apply', 'on', '--execute'], p);
    assert.equal(r.code, 1);
    assert.equal(item(r, P1).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(r, P1).detail, /a later read still shows the previous value/);
});

test('a wall in the write\'s answer: INDETERMINATE, no read-back, exit 76; a login that is gone: exit 77', async () => {
    const wall = await free(['--id', P1, '--apply', 'on', '--execute'], fake({ rows: [row(1)], write: 'wall' }));
    assert.equal(wall.code, 76);
    assert.equal(item(wall, P1).outcome, 'INDETERMINATE');
    assert.equal(wall.json().stop.kind, 'wall');
    assert.equal(wall.json().stop.requestSent, true);
    assert.equal(wall.platform.log.at(-1), 'POST /apply_sample_pc_api/merchant/configure', 'nothing was read after the wall');
    const login = await free(['--id', P1, '--apply', 'on', '--execute'], fake({ rows: [row(1)], write: 'login' }));
    assert.equal(login.code, 77);
    assert.equal(login.json().stop.kind, 'login');
    assert.ok(balanced(wall) && balanced(login));
});

test('the page cannot even start the request: FAILED with notSent, platformWrites 0, exit 1', async () => {
    const p = fake({ rows: [row(1)], write: 'unsent' });
    const r = await free(['--id', P1, '--apply', 'on', '--execute'], p);
    assert.equal(r.code, 1);
    assert.equal(item(r, P1).outcome, 'FAILED');
    assert.equal(item(r, P1).notSent, true);
    assert.equal(r.json().platformWrites, 0);
});

test('an answer whose st is not 0, or one with a failure part nobody can read, is not a success: every target is INDETERMINATE until the read-back decides', async () => {
    const st = await free(['--id', P1, '--apply', 'on', '--execute'], fake({ rows: [row(1)], write: 'st' }));
    assert.equal(item(st, P1).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(item(st, P1).detail, /st is 2001, not 0/);
    const strange = await free(['--id', P1, '--apply', 'on', '--execute'], fake({ rows: [row(1)], write: 'strange' }));
    assert.equal(item(strange, P1).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(item(strange, P1).detail, /"error_list", which this command has no evidence how to read/);
});

test('a malformed failure part (words with a zero count, a count that is not a count, words that are not a list of texts) is not a clean answer: INDETERMINATE until the read-back decides', async () => {
    const odd = [
        ['words with a count of none', { fail_count: 0, fail_info: ['商品暂不支持该规则'] }, /data\.fail_info carries words but data\.fail_count says none failed/],
        ['words with no count', { fail_info: ['商品暂不支持该规则'] }, /data\.fail_info carries words but data\.fail_count says none failed/],
        ['a negative count', { fail_count: -1 }, /data\.fail_count is present but is not a count/],
        ['a fractional count', { fail_count: 0.5 }, /data\.fail_count is present but is not a count/],
        ['a count as text', { fail_count: '1' }, /data\.fail_count is present but is not a count/],
        ['words that are not texts', { fail_count: 0, fail_info: [3] }, /data\.fail_info is present but is not a list of texts/],
        ['words as one text', { fail_info: '商品暂不支持该规则' }, /data\.fail_info is present but is not a list of texts/],
    ];
    for (const [label, data, expected] of odd) {
        const p = fake({ rows: [row(1)] });
        p.override = (payload, url) => {
            if (payload.method !== 'POST' || url.pathname !== PATH) return undefined;
            const sent = JSON.parse(payload.body);
            p.writes.push({ path: url.pathname, body: sent, headers: payload.headers });
            p.rows.find((r) => r.product_id === sent.product_ids).apply_sample_conf = { ...sent.product_sample_conf[0] };
            return answered(payload, envelope(data));
        };
        const r = await free(['--id', P1, '--apply', 'on', '--execute'], p);
        assert.equal(item(r, P1).outcome, 'OBSERVED_DESIRED_STATE', label);
        assert.match(item(r, P1).detail, expected, label);
        assert.equal(postCount(p), 1, label);
        assert.ok(balanced(r), label);
    }
});

test('a failure count with several products names nobody: the applied one is only OBSERVED, the one the platform did not apply stays INDETERMINATE — nobody is a success', async () => {
    const p = fake({ rows: [row(1), row(2)], failFirst: true });
    const r = await free(['--id', `${P1},${P2}`, '--apply', 'on', '--execute'], p);
    assert.equal(r.code, 1);
    assert.equal(item(r, P1).outcome, 'INDETERMINATE');
    assert.equal(item(r, P2).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(r.err, /商品暂不支持该规则/);
    assert.equal(r.json().overall, 'UNCERTAIN');
    assert.equal(postCount(p), 1);
});

test('a failure count with ONE product is that product\'s: FAILED with the platform\'s words', async () => {
    const p = fake({ rows: [row(1)], failFirst: true });
    const r = await free(['--id', P1, '--apply', 'on', '--execute'], p);
    assert.equal(item(r, P1).outcome, 'FAILED');
    assert.match(item(r, P1).detail, /^商品暂不支持该规则/);
});

test('a read that changed shape stops the run before any write: SCHEMA_MISMATCH, exit 1, nothing sent, every transport closed', async () => {
    const broken = [
        ['apply_sample_conf missing', (r) => { delete r.apply_sample_conf; }],
        ['apply_sample_conf a list', (r) => { r.apply_sample_conf = []; }],
        ['buy_volume_limit a text', (r) => { r.apply_sample_conf.buy_volume_limit = '11'; }],
        ['can_apply_style a number', (r) => { r.apply_sample_conf.can_apply_style = 1; }],
        ['a key dropped', (r) => { delete r.apply_sample_conf.level; }],
        ['status missing', (r) => { delete r.status; }],
        ['product_id a number', (r) => { r.product_id = 1000000000000000001; }],
    ];
    for (const [label, mutate] of broken) {
        const rows = [row(1)];
        mutate(rows[0]);
        const p = fake({ rows, filter: false }); // the fake hands the row over whatever it says: the run must catch it
        const r = await free(['--id', P1, '--apply', 'on', '--execute'], p);
        assert.equal(r.code, 1, label);
        assert.match(r.err, /SCHEMA_MISMATCH|not a text|has no product_id/, label);
        assert.equal(postCount(p), 0, label);
        assert.ok(balanced(r), label);
    }
});

test('a login answer or a platform error on the read stops the run: nothing is written', async () => {
    const login = fake({ rows: [row(1)], override: (payload, url) => (url.pathname === '/pc/api/promotion/getDeliveredProductList' ? answered(payload, { st: 10008, code: 10008, msg: '登录信息已失效，请重新登录', data: [] }) : undefined) });
    const l = await free(['--id', P1, '--apply', 'on', '--execute'], login);
    assert.equal(l.code, 77);
    assert.equal(postCount(login), 0);
    const error = fake({ rows: [row(1)], override: (payload, url) => (url.pathname === '/pc/api/promotion/getDeliveredProductList' ? answered(payload, { st: 5, code: 5, msg: '系统繁忙', data: [] }) : undefined) });
    const e = await free(['--id', P1, '--apply', 'on', '--execute'], error);
    assert.equal(e.code, 1);
    assert.match(e.err, /系统繁忙/);
    assert.equal(postCount(error), 0);
    assert.ok(balanced(l) && balanced(e));
});

test('usage errors come before anything is opened or sent (no transport is made)', async () => {
    const argvs = [
        [], ['--apply', 'on'], ['--id', 'abc', '--apply', 'on'], ['--id', P1], ['--id', P1, '--apply', 'maybe'], ['--id', P1, '--apply', 'constructor'],
        ['--id', P1, '--apply', 'off', '--level', '2'], ['--id', P1, '--level', '9'], ['--id', P1, '--level', 'toString'], ['--id', P1, '--level', '1e0'],
        ['--id', P1, '--sale-30-day', '8'], ['--id', P1, '--sale-30-day', '0'], ['--id', P1, '--suspend-audit', '2'], ['--id', P1, '--high-potential', 'yes'],
        ['--id', `${P1},${P1}`, '--apply', 'on'], ['--id', '007', '--apply', 'on'], ['--id', P1, '--apply', 'on', '--transport', 'http'],
        ['--id', Array.from({ length: 51 }, (_, i) => productId(i + 1)).join(','), '--apply', 'on'],
    ];
    for (const argv of argvs) {
        const p = fake({ rows: [row(1)] });
        const r = await free(argv, p);
        assert.equal(r.code, 2, argv.join(' '));
        assert.equal(r.made, 0, `no transport for: ${argv.join(' ')}`);
        assert.deepEqual(p.log, [], argv.join(' '));
    }
});

test('a threshold code is read as digits only: 1e0, +3, 3.0, " 3 " with a space in the middle, and a leading zero are refused; code 7 is ≥2w', async () => {
    for (const bad of ['1e0', '+3', '3.0', '0x3', '03', '-1', '']) {
        const r = await free(['--id', P1, '--level', bad], fake({ rows: [row(1)] }));
        assert.equal(r.code, 2, JSON.stringify(bad));
    }
    const p = fake({ rows: [row(1, { apply_style: 1 })] });
    const ok = await free(['--id', P1, '--sale-30-day', ' 7 '], p);
    assert.equal(ok.code, 0, ok.err);
    assert.equal(item(ok, P1).outcome, 'NO_CHANGE_NEEDED', 'code 7 (≥2w) is what the row has');
});

test('--help states the platform function, the units and what is not verified', () => {
    assert.match(freeRule.help, /^dy buyin sample-free-rule — .*\(WRITE: a preview unless --execute\)/);
    assert.match(freeRule.help, /MerchantInfoConfigureSave/);
    assert.match(freeRule.help, /7 ≥2w/);
    assert.match(freeRule.help, /evidence grade B/);
    assert.match(buyRule.help, /^dy buyin sample-buy-rule — .*\(WRITE: a preview unless --execute\)/);
    assert.match(buyRule.help, /从 3 to 10000|from 3 to 10000/);
    assert.match(buyRule.help, /no money moves now/);
    assertWriteHelp(freeRule.help, 'sample-free-rule');
    assertWriteHelp(buyRule.help, 'sample-buy-rule');
});

// ------------------------------------------------------------------------------------------------------------------ buy rule

test('buy rule, a real write: the row\'s conf with buy_volume_limit and buy_style written over it and sample_type 0 — what the page\'s modal sends', async () => {
    const p = fake({ rows: [row(1)] });
    const r = await buy(['--id', P1, '--buy', 'on', '--threshold', '30', '--execute'], p);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(p.writes[0].body, { product_ids: P1, product_sample_conf: [{ ...sampleConf({ buy_volume_limit: 30, buy_style: 1 }), sample_type: 0 }] });
    assert.deepEqual(Object.keys(p.writes[0].body.product_sample_conf[0]).slice(-3), ['is_supermarket_pop', 'default_free_sample', 'sample_type']);
    assert.equal(item(r, P1).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r, P1).currentValue, 'buy_style=2 buy_volume_limit=11');
    assert.equal(item(r, P1).desiredValue, 'buy_style=1 buy_volume_limit=30');
    assert.equal(r.json().previous[P1].buy_volume_limit, 11);
});

test('buy rule, boundaries: 3 and 10000 pass, 2 and 10001 are refused before anything is made', async () => {
    for (const n of ['3', '10000']) {
        const p = fake({ rows: [row(1)] });
        const r = await buy(['--id', P1, '--buy', 'on', '--threshold', n], p);
        assert.equal(r.code, 0, n);
        assert.equal(r.json().request.body.product_sample_conf[0].buy_volume_limit, Number(n));
    }
    for (const n of ['2', '10001', '0', '-3', '3.5', '1e3', '', 'abc']) {
        const p = fake({ rows: [row(1)] });
        const r = await buy(['--id', P1, '--buy', 'on', '--threshold', n], p);
        assert.equal(r.code, 2, JSON.stringify(n));
        assert.equal(r.made, 0);
    }
});

test('buy rule, --threshold alone changes the threshold of a product that has 买样返款 on; a product that has it off is blocked', async () => {
    const p = fake({ rows: [row(1, { buy_style: 1 }), row(2)] });
    const r = await buy(['--id', `${P1},${P2}`, '--threshold', '20', '--execute'], p);
    assert.equal(item(r, P1).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r, P2).outcome, 'FAILED');
    assert.match(item(r, P2).detail, /买样返款 is off for this product/);
    assert.equal(p.writes[0].body.product_ids, P1);
});

test('buy rule, the platform\'s own rules: a must_buy_sample product cannot be switched off, a can_buy_style false product cannot be switched on', async () => {
    const p = fake({ rows: [row(1, { must_buy_sample: true, buy_style: 1 }), row(2, { can_buy_style: false })] });
    const off = await buy(['--id', P1, '--buy', 'off', '--execute'], p);
    assert.equal(item(off, P1).outcome, 'FAILED');
    assert.match(item(off, P1).detail, /must_buy_sample/);
    const on = await buy(['--id', P2, '--buy', 'on', '--threshold', '9', '--execute'], p);
    assert.match(item(on, P2).detail, /can_buy_style is false/);
    assert.equal(postCount(p), 0);
});

test('buy rule, the page disables the row\'s 修改 where can_buy_style is false: a threshold change and a switch-off are blocked like a switch-on (with the row\'s own tip); a request that changes nothing needs no change', async () => {
    const p = fake({ rows: [
        row(1, { can_buy_style: false, buy_style: 1, must_buy_sample: false, not_support_buy_info: '该类目不支持买样返款' }),
        row(2, { can_buy_style: false, buy_style: 2, buy_volume_limit: 9 }),
        row(3, { can_buy_style: true, buy_style: 1, must_buy_sample: false }),
    ] });
    const threshold = await buy(['--id', P1, '--threshold', '20', '--execute'], p);
    assert.equal(item(threshold, P1).outcome, 'FAILED');
    assert.match(item(threshold, P1).detail, /the page disables 修改 of this product's 买样返款 \(can_buy_style is false — the page says: 该类目不支持买样返款\): no change of it is offered there, not even a threshold or switching it off/);
    const off = await buy(['--id', P1, '--buy', 'off', '--execute'], p);
    assert.equal(item(off, P1).outcome, 'FAILED');
    assert.match(item(off, P1).detail, /can_buy_style is false/);
    const on = await buy(['--id', P2, '--buy', 'on', '--threshold', '9', '--execute'], p);
    assert.equal(item(on, P2).outcome, 'FAILED');
    assert.match(item(on, P2).detail, /no change of it is offered there\b(?!, not even)/, 'a product that has it off: the plain sentence');
    assert.equal(item(on, P2).notSent, true);
    const same = await buy(['--id', P2, '--buy', 'off', '--execute'], p);
    assert.equal(item(same, P2).outcome, 'NO_CHANGE_NEEDED', 'nothing to change: no block');
    assert.equal(postCount(p), 0, 'nothing was written for a product the page offers no change for');
    // where the page offers the change (can_buy_style true) the same requests go through
    const ok = await buy(['--id', P3, '--threshold', '20', '--execute'], p);
    assert.equal(item(ok, P3).outcome, 'VERIFIED_SUCCESS');
    assert.equal(postCount(p), 1);
    assert.match(buyRule.help, /disables the row's 修改 altogether/);
});

test('buy rule, switching it on without a usable threshold is blocked (the row\'s own threshold is not a valid one) and never guessed', async () => {
    const p = fake({ rows: [row(1, { buy_volume_limit: 0 })] });
    const r = await buy(['--id', P1, '--buy', 'on', '--execute'], p);
    assert.equal(item(r, P1).outcome, 'FAILED');
    assert.match(item(r, P1).detail, /give --threshold/);
    assert.equal(postCount(p), 0);
});

test('buy rule, --buy off writes buy_style 2 and keeps the threshold; combined with --threshold it is a usage error', async () => {
    const p = fake({ rows: [row(1, { buy_style: 1, buy_volume_limit: 8 })] });
    const r = await buy(['--id', P1, '--buy', 'off', '--execute'], p);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual([confOf(p, P1).buy_style, confOf(p, P1).buy_volume_limit], [2, 8]);
    const bad = await buy(['--id', P1, '--buy', 'off', '--threshold', '5'], fake({ rows: [row(1)] }));
    assert.equal(bad.code, 2);
});

test('buy rule, a product that must have 买样返款 stays on: the page forces buy_style 1 where the row says 2, and the forced style is part of the requested state — not a side effect', async () => {
    const p = fake({ rows: [row(1, { must_buy_sample: true, buy_style: 2, buy_volume_limit: 11 })] });
    const r = await buy(['--id', P1, '--threshold', '9', '--execute'], p);
    assert.equal(r.code, 0, r.err);
    const sent = p.writes[0].body.product_sample_conf[0];
    assert.deepEqual([sent.buy_style, sent.buy_volume_limit], [1, 9], 'the page: must_buy_sample forces buy_style 1 (4261 @47497, 4465 @145995)');
    assert.equal(item(r, P1).desiredValue, 'buy_style=1 buy_volume_limit=9');
    assert.equal(item(r, P1).outcome, 'VERIFIED_SUCCESS');
    // and for a product whose row already says 1 nothing about buy_style is asked to change
    const q = fake({ rows: [row(1, { must_buy_sample: true, buy_style: 1, buy_volume_limit: 11 })] });
    const same = await buy(['--id', P1, '--threshold', '9', '--execute'], q);
    assert.equal(item(same, P1).outcome, 'VERIFIED_SUCCESS');
    assert.equal(q.writes[0].body.product_sample_conf[0].buy_style, 1);
});

test('sample rules, the result says where the old rules are: there is no restore agreement, `previous` holds what each product read before and the command run again with those values writes them back', async () => {
    const p = fake({ rows: [row(1)] });
    const r = await buy(['--id', P1, '--buy', 'on', '--threshold', '30', '--execute'], p);
    const notes = r.json().notes.join('\n');
    assert.match(notes, /restore is empty on purpose/);
    assert.match(notes, /`previous` in this result holds what each product read before/);
    assert.match(notes, /run the command again with those values/);
    assert.doesNotMatch(notes, /sell_score/, 'the buy rule never sends or loses the sell_score: nothing to say about it');
    const f = await free(['--id', P1, '--apply', 'on', '--sell-score', '2', '--execute'], fake({ rows: [row(1)] }));
    const freeNotes = f.json().notes.join('\n');
    assert.match(freeNotes, /`previous` in this result holds what each product read before/);
    // the way back is not complete for the free rule: 带货口碑分 is on no row, so `previous` cannot hold it and a write-back of a product that had 免费申样 on has to state it afresh
    assert.match(freeNotes, /EXCEPT 带货口碑分 \(sell_score\): no row of the main table carries it, so it is not in `previous` and cannot be written back from it/);
    assert.match(freeNotes, /must state --sell-score itself \(the command is blocked without it\), and the value the platform held before is not known, so it cannot be restored/);
    assert.equal(Object.hasOwn(f.json().previous[P1], 'sell_score'), false, '`previous` does not pretend to hold it');
    assert.match(freeRule.help, /except 带货口碑分 \(sell_score\), which no\s+row carries: it is not in "previous"/);
    assert.doesNotMatch(buyRule.help, /which no\s+row carries: it is not in "previous"/);
});

test('buy rule, the fields the write was not meant to change are watched: a platform that also moves the free-sample rule is CHANGED_WITH_SIDE_EFFECT', async () => {
    const p = fake({ rows: [row(1)] });
    const original = p.handle;
    p.handle = (payload) => {
        const out = original(payload);
        if (payload.method === 'POST') p.rows[0].apply_sample_conf.level = 6; // the platform also moved a rule nobody asked for
        return out;
    };
    const r = await buy(['--id', P1, '--buy', 'on', '--threshold', '30', '--execute'], p);
    assert.equal(item(r, P1).outcome, 'CHANGED_WITH_SIDE_EFFECT');
    assert.match(item(r, P1).detail, /level: 4 -> 6/);
    assert.equal(r.code, 1);
});

test('buy rule, the fields the platform moves by itself (operate_free_type) are reported, not called a side effect', async () => {
    const p = fake({ rows: [row(1)] });
    const original = p.handle;
    p.handle = (payload) => {
        const out = original(payload);
        if (payload.method === 'POST') p.rows[0].apply_sample_conf.operate_free_type = 6;
        return out;
    };
    const r = await buy(['--id', P1, '--buy', 'on', '--threshold', '30', '--execute'], p);
    assert.equal(item(r, P1).outcome, 'VERIFIED_SUCCESS');
    assert.match(item(r, P1).detail, /operate_free_type: 5 -> 6/);
});

test('the two commands honour DY_TRANSPORT never turning a write into an HTTP write, and --transport http is a usage error', async () => {
    const p = fake({ rows: [row(1)] });
    const r = await buy(['--id', P1, '--buy', 'on', '--threshold', '5', '--execute'], p, { DY_TRANSPORT: 'http' });
    assert.equal(r.code, 0, r.err); // the page transport (the fake connection) answered; the variable changed nothing
    const bad = await buy(['--id', P1, '--buy', 'on', '--threshold', '5', '--transport', 'http'], fake({ rows: [row(1)] }));
    assert.equal(bad.code, 2);
    assert.equal(bad.made, 0);
});

test('every run closes every transport it made (delete a t.close() and this fails): results, refusals, walls, logins, usage errors', async () => {
    const runs = [
        () => free(['--id', P1, '--apply', 'on'], fake({ rows: [row(1)] })),
        () => free(['--id', P1, '--apply', 'on', '--execute'], fake({ rows: [row(1)], write: 'refuse' })),
        () => free(['--id', P1, '--apply', 'on', '--execute'], fake({ rows: [row(1)], write: 'wall' })),
        () => free(['--id', P1, '--apply', 'on', '--execute'], fake({ rows: [row(1)], write: 'login' })),
        () => free(['--id', P1, '--apply', 'on', '--execute'], fake({ rows: [row(1)], write: 'lost' })),
        () => free(['--id', P1], fake({ rows: [row(1)] })),
        () => buy(['--id', P1, '--buy', 'on', '--threshold', '5', '--execute'], fake({ rows: [row(1)] })),
    ];
    for (const go1 of runs) {
        const r = await go1();
        assert.equal(r.made, r.closed);
    }
});
