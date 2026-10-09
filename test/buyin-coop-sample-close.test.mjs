import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as close from '../src/commands/buyin/sample-auto-free-close.mjs';
import {
    SHOP, assertWriteHelp, balanced, deliveredAnswer, deliveredRow, item, makePlatform, postCount, productId, run, sampleConf, writeAnswer,
} from './buyin-coop-harness.mjs';

// `sample-auto-free-close` against a fake main table and a fake close_auto_free_sample. The captured rows carry operate_free_type 5 and 6 only; the flagged
// state (1) and what a closed product reads afterwards are the tests' own assumption, and the tests say so. The front-end code's own enumeration (OperateFreeType: Old 0, Will 1, ManuallyOpen 2,
// ManuallyClose 3, AutoOpen 4, NewOpen 5, AutoAlliance 6) says what the closed state is: 3, ManuallyClose — the fake writes that by default (`after`).

const P1 = productId(1);
const P2 = productId(2);
const P3 = productId(3);
const PATH = '/apply_sample_pc_api/merchant/close_auto_free_sample';

function fake({ rows, write = 'ok', after = 3 } = {}) {
    return makePlatform({ rows: rows.map((r) => structuredClone(r)), write }, (payload, url, p, body) => {
        if (url.pathname === '/pc/api/promotion/getDeliveredProductList') return deliveredAnswer(payload, p.rows);
        if (payload.method === 'POST' && url.pathname === PATH) {
            const sent = JSON.parse(body);
            p.writes.push({ body: sent, headers: payload.headers });
            return writeAnswer(p, payload, (really) => {
                if (really) for (const id of sent.product_ids.split(',')) { const r = p.rows.find((x) => x.product_id === id); if (r) r.apply_sample_conf.operate_free_type = after; }
                return {};
            });
        }
        return undefined;
    });
}
const row = (n, over = {}) => deliveredRow(n, sampleConf({ operate_free_type: 1, ...over }));
const go = (argv, p) => run('sample-auto-free-close', close, argv, p);

test('a preview names the request the page\'s 不想打开 button builds and writes nothing', async () => {
    const p = fake({ rows: [row(1), row(2)] });
    const r = await go(['--id', `${P1},${P2}`], p);
    assert.equal(r.code, 0, r.err);
    assert.equal(postCount(p), 0);
    assert.deepEqual(r.json().request, { method: 'POST', path: PATH, body: { product_ids: `${P1},${P2}` } });
    assert.equal(item(r, P1).currentValue, 'operate_free_type=1');
    assert.equal(item(r, P1).desiredValue, 'operate_free_type=3');
    assert.ok(balanced(r));
});

test('a real write: ONE request with the JSON header, then the read-back — VERIFIED_SUCCESS; the rules of the products were not touched', async () => {
    const p = fake({ rows: [row(1), row(2)] });
    const r = await go(['--id', `${P1},${P2}`, '--execute', '--expect-shop-id', SHOP], p);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(p.log, ['GET /index/getUser', 'GET /pc/api/promotion/getDeliveredProductList', `POST ${PATH}`, 'GET /pc/api/promotion/getDeliveredProductList']);
    assert.deepEqual(p.writes[0].headers, [['Content-Type', 'application/json']]);
    assert.equal(item(r, P1).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r, P2).outcome, 'VERIFIED_SUCCESS');
    assert.equal(r.json().transport.identity.verdict, 'MATCH');
    // there is no way back: closing cancels an opening that the platform, not this tool, schedules — no agreement could reopen it, so none is promised
    assert.deepEqual(r.json().restore, []);
    assert.match(r.json().notes.join('\n'), /restore is empty on purpose \(restorable: false\)/);
    assert.equal(item(r, P1).restore ?? null, null);
});

test('what the closed product reads afterwards decides: ManuallyClose (3) is the success; AutoOpen (4), ManuallyOpen (2), Old (0) or anything else that is not 1 is ACCEPTED_UNVERIFIED with the value named', async () => {
    const closed = await go(['--id', P1, '--execute'], fake({ rows: [row(1)], after: 3 }));
    assert.equal(item(closed, P1).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(closed, P1).observedValue, 'operate_free_type=3');
    assert.equal(item(closed, P1).desiredValue, 'operate_free_type=3');
    for (const after of [4, 2, 0, 5, 6, 9]) {
        const r = await go(['--id', P1, '--execute'], fake({ rows: [row(1)], after }));
        assert.equal(item(r, P1).outcome, 'ACCEPTED_UNVERIFIED', `after ${after}`);
        assert.equal(r.code, 1, `after ${after}`);
        assert.match(item(r, P1).detail, new RegExp(`operate_free_type=${after}`), `after ${after}: the value it reads is named`);
    }
});

test('a product the platform did not flag (operate_free_type 5, as the captured rows carry) is blocked with a reason and never sent', async () => {
    const p = fake({ rows: [row(1), row(2, { operate_free_type: 5 })] });
    const r = await go(['--id', `${P1},${P2}`, '--execute'], p);
    assert.equal(item(r, P2).outcome, 'FAILED');
    assert.equal(item(r, P2).notSent, true);
    assert.match(item(r, P2).detail, /operate_free_type is 5, not 1/);
    assert.equal(p.writes[0].body.product_ids, P1);
    assert.equal(r.json().overall, 'PARTIAL');
});

test('accepted but the product still reads flagged: ACCEPTED_UNVERIFIED; a rule that moved with it is a side effect', async () => {
    const stays = await go(['--id', P1, '--execute'], fake({ rows: [row(1)], write: 'ignored' }));
    assert.equal(item(stays, P1).outcome, 'ACCEPTED_UNVERIFIED');
    assert.equal(stays.code, 1);
    const p = fake({ rows: [row(1)] });
    const original = p.handle;
    p.handle = (payload) => { const out = original(payload); if (payload.method === 'POST') p.rows[0].apply_sample_conf.apply_style = 1; return out; };
    const moved = await go(['--id', P1, '--execute'], p);
    assert.equal(item(moved, P1).outcome, 'CHANGED_WITH_SIDE_EFFECT');
    assert.match(item(moved, P1).detail, /apply_style: 2 -> 1/);
});

test('refusal, lost answer, wall and login end as the framework says: FAILED with words, OBSERVED, exit 76, exit 77 — one write each, every transport closed', async () => {
    const refuse = await go(['--id', P1, '--execute'], fake({ rows: [row(1)], write: 'refuse' }));
    assert.equal(item(refuse, P1).outcome, 'FAILED');
    assert.match(item(refuse, P1).detail, /操作失败 <digits>/);
    const lost = await go(['--id', P1, '--execute'], fake({ rows: [row(1)], write: 'lost' }));
    assert.equal(item(lost, P1).outcome, 'OBSERVED_DESIRED_STATE');
    const wall = await go(['--id', P1, '--execute'], fake({ rows: [row(1)], write: 'wall' }));
    assert.equal(wall.code, 76);
    const login = await go(['--id', P1, '--execute'], fake({ rows: [row(1)], write: 'login' }));
    assert.equal(login.code, 77);
    for (const r of [refuse, lost, wall, login]) { assert.equal(postCount(r.platform), 1); assert.ok(balanced(r)); }
});

test('a product with no row is not found: nothing is sent for it; a strange answer part is an anomaly that leaves the read-back to decide', async () => {
    const r = await go(['--id', `${P1},${P3}`, '--execute'], fake({ rows: [row(1)] }));
    assert.equal(item(r, P3).outcome, 'FAILED');
    assert.match(item(r, P3).detail, /no row for product/);
    const strange = await go(['--id', P1, '--execute'], fake({ rows: [row(1)], write: 'strange' }));
    assert.equal(item(strange, P1).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(item(strange, P1).detail, /error_list/);
});

test('usage errors come before anything is made', async () => {
    for (const argv of [[], ['--id', 'x'], ['--id', `${P1},${P1}`], ['--id', P1, '--transport', 'http', '--execute'], ['--id', P1, '--bogus']]) {
        const p = fake({ rows: [row(1)] });
        const r = await go(argv, p);
        assert.equal(r.code, 2, argv.join(' '));
        assert.equal(r.made, 0);
        assert.deepEqual(p.log, []);
    }
});

test('--help states the platform function, what it closes, and its own status (grade B, http refused, no real execution authorized, never run on the real platform)', () => {
    assert.match(close.help, /^dy buyin sample-auto-free-close — .*\(WRITE: a preview unless --execute\)/);
    assert.match(close.help, /CloseAutoFreeSample/);
    assert.match(close.help, /Not verified|was never seen/);
    assertWriteHelp(close.help, 'sample-auto-free-close');
});
