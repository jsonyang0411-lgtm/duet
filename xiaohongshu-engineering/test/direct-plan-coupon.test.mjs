// `direct-plan --action coupon`（定向计划商品的专属券，batch-create-coupons）：纯函数（元 → 分、时间 → 秒、请求体与抓包逐字段相同、守卫的形状检查、券行的读取）与命令
// （预览不读不发、--read-current 只读、已有券拒绝、门槛不等于现价警告、--execute 一次发送并读回比对金额）。平台是模拟的；ID 与金额是虚构的，只有请求体形状取自 2026-11-27 的页面抓包。

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as cmd from '../src/commands/direct-plan.mjs';
import * as M from '../src/ark/direct-plan.mjs';
import { assertWriteRequest, writeEntry } from '../src/write-guard.mjs';
import { harness, ok } from './support/http-harness.mjs';

const id24 = (c, n) => `${c.repeat(20)}${String(n).padStart(4, '0')}`;
const G = id24('g', 1);
const ITEM = id24('i', 1);
const ITEM2 = id24('i', 2);
const PLAN = id24('p', 1);
const PLAN2 = id24('p', 2);
const usage = (e) => e.code === 'USAGE' && e.exitCode === 2;
const START = 1795708800;     // 北京时间 2026-11-27 00:00
const END = 1798732800;       // 北京时间 2027-01-01 00:00

const captured = (itemId, planId) => ({
    coupons: [{
        coupon_type: 200, seller_member_ship_levels: [1], coupon_name: '测试专属券', name: '测试专属券-测试款', channel: 57,
        use_time_config: { type: 1, start_ts: START, end_ts: END }, grads: [{ threshold: 21200, discount: 2200 }],
        limit: [{ op: 'IN', type: 11, values: [itemId] }], amount_config: { amount: 0, user_amount: 0, user_day_amount: 0 }, claim_start_ts: START, claim_end_ts: END,
    }],
    target_id: itemId, distribution_plan_id: planId,
});

// ════════ 纯函数 ════════

test('元 → 分按数字拆分（不走浮点），时间按北京时间到秒，窗口与满减的规则', () => {
    assert.deepEqual(['212', '21.5', '0.01', '19.99'].map((v) => M.yuanToFen(v, 'x')), [21200, 2150, 1, 1999]);
    for (const bad of ['', '0', '1.234', '-1', 'abc', '1e3']) assert.throws(() => M.yuanToFen(bad, 'x'), usage, bad);
    assert.equal(M.fenText(19800), '198.00');
    assert.equal(M.couponTimeSeconds('2026-11-27 00:00', 'from'), START);
    assert.equal(M.couponTimeSeconds('2027-01-01 00:00:00', 'to'), END);
    assert.throws(() => M.couponTimeSeconds('2026-02-30 00:00', 'from'), usage);
    const now = Date.parse('2026-11-27T10:00:00+08:00');
    assert.deepEqual(M.parseCouponWindow({ from: '2026-11-27 00:00', to: '2027-01-01 00:00' }, now), { startTs: START, endTs: END });
    assert.throws(() => M.parseCouponWindow({ from: '2026-11-27 00:00' }, now), usage);
    assert.throws(() => M.parseCouponWindow({ from: '2026-12-01 00:00', to: '2026-12-01 00:00' }, now), usage);
    assert.throws(() => M.parseCouponWindow({ from: '2026-11-01 00:00', to: '2026-11-02 00:00' }, now), usage, 'an end in the past');
    assert.deepEqual(M.checkGrad(21200, 2200), { threshold: 21200, discount: 2200 });
    assert.throws(() => M.checkGrad(2200, 2200), usage);
    assert.throws(() => M.checkCouponText('  ', 'name', '活动名称'), usage);
});

test('请求体与页面抓包逐字段、逐键序相同；守卫只放行这一种形状', () => {
    const body = M.couponBody({ itemId: ITEM, planId: PLAN, couponName: '测试专属券', name: '测试专属券-测试款', startTs: START, endTs: END, threshold: 21200, discount: 2200 });
    assert.equal(JSON.stringify(body), JSON.stringify(captured(ITEM, PLAN)), 'key order too');
    assert.equal(M.couponProblem(body), null);
    const e = writeEntry('direct.plan.coupon.create');
    assert.equal(e.risk, 'money');
    assert.equal(e.path, '/api/edith/distribution/plans/batch-create-coupons', 'the /api/edith/ base, not /app_api/');
    assert.equal(e.live, null);
    assert.equal(e.http, undefined, 'not accepted over HTTP');
    assert.equal(assertWriteRequest({ method: 'POST', url: `https://ark.xiaohongshu.com${e.path}`, body: JSON.stringify(body) }, e.id).id, e.id);
    const bad = (mut, re) => {
        const b = structuredClone(captured(ITEM, PLAN));
        mut(b);
        assert.match(M.couponProblem(b) ?? '', re);
    };
    bad((b) => { b.distribution_plan_id = null; }, /distribution_plan_id/);
    bad((b) => { b.coupons[0].channel = 59; }, /channel must be 57/);
    bad((b) => { b.coupons[0].grads[0].discount = 21200; }, /discount < threshold/);
    bad((b) => { b.coupons[0].grads[0].threshold = 212.5; }, /whole fen/);
    bad((b) => { b.coupons[0].claim_end_ts = END - 1; }, /claim window/);
    bad((b) => { b.coupons[0].limit[0].values = [ITEM2]; }, /limit/);
    bad((b) => { b.coupons[0].amount_config.amount = 100; }, /amount_config/);
    bad((b) => { b.coupons.push(b.coupons[0]); }, /exactly one coupon/);
    bad((b) => { b.coupons[0].extra = 1; }, /carries extra/);
    bad((b) => { b.coupons[0].coupon_type = 100; }, /coupon_type/);
});

test('券行：没有 coupons 键就是没有券；金额与时间必须是整数；价格是元文本', () => {
    assert.deepEqual(M.readRowCoupons({}), []);
    const c = M.readRowCoupons({ coupons: [{ template_id: 'T', name: '券', threshold: 21200, discount: 2200, claim_start_ts: START, claim_end_ts: END }] });
    assert.deepEqual(c, [{ templateId: 'T', couponName: '券', threshold: 21200, discount: 2200, claimStartTs: START, claimEndTs: END }]);
    assert.throws(() => M.readRowCoupons({ coupons: [{ threshold: '212' }] }), (e) => e.code === 'SCHEMA_MISMATCH');
    assert.throws(() => M.readRowCoupons({ coupons: {} }), (e) => e.code === 'SCHEMA_MISMATCH');
    assert.deepEqual(M.rowPriceFen({ item_info: { price_min: '212.00', price_max: '230.5' } }), { min: 21200, max: 23050 });
    assert.deepEqual(M.rowPriceFen({ item_info: {} }), { min: null, max: null });
});

// ════════ 命令 ════════

const header = { group_id: G, name: 'xhs-test', status: 2, start_time: 1, end_time: M.LONG_TERM_END_MS, plan_type: 3 };
const row = (itemId, planId, extra = {}) => ({ plan_id: planId, group_id: G, target_id: itemId, status: 2, rate: '100', percent_rate: '1.0', item_info: { item_id: itemId, price_min: '212.00', price_max: '212.00' }, ...extra });

/** A platform with the group, two items (ITEM without a coupon, ITEM2 with one); a coupon write adds the coupon it was given (or `stored` instead). */
function platform({ stored } = {}) {
    const rows = [row(ITEM, PLAN), row(ITEM2, PLAN2, { coupons: [{ template_id: 'T0', name: '旧券', threshold: 30000, discount: 1000, claim_start_ts: START, claim_end_ts: END }] })];
    return (e) => {
        if (e.pathname.endsWith('/query_group')) return ok({ plan_group_info: header });
        if (e.pathname.endsWith('/query_plan_list')) return ok({ result: { success: true }, total: rows.length, plan_infos: rows });
        if (e.pathname.endsWith('/batch-create-coupons')) {
            const c = e.body.coupons[0];
            const r = rows.find((x) => x.plan_id === e.body.distribution_plan_id);
            r.coupons = [stored ?? { template_id: 'T1', name: c.coupon_name, threshold: c.grads[0].threshold, discount: c.grads[0].discount, claim_start_ts: c.claim_start_ts, claim_end_ts: c.claim_end_ts }];
            return { code: 0, success: true, msg: 'ok' };
        }
        throw new Error(`unexpected ${e.pathname}`);
    };
}
const OPTS = { action: 'coupon', 'group-id': G, item: [ITEM], threshold: '212', discount: '22', 'coupon-name': '测试专属券', name: '测试专属券-测试款', from: '2026-11-27 00:00', to: '2027-01-01 00:00' };

test('预览不读不发；body 里 plan_id 是 null（守卫会拒绝它原样发出）', async () => {
    const h = harness(platform());
    const out = await cmd.run(OPTS, h.ctx);
    assert.equal(h.seen.length, 0);
    assert.equal(out.exitCode, 0);
    assert.equal(out.result.write.id, 'direct.plan.coupon.create');
    const r = out.result.items[0].request;
    assert.equal(r.body.distribution_plan_id, null);
    assert.throws(() => assertWriteRequest({ method: r.method, url: r.url, body: JSON.stringify(r.body) }, 'direct.plan.coupon.create'), (e) => e.code === 'WRITE_GUARD');
});

test('--read-current 只读：现价、券后价、完整 body；门槛不等于现价时警告；已有券的商品判 STATE_CONFLICT', async () => {
    let h = harness(platform());
    let out = await cmd.run({ ...OPTS, 'read-current': true }, h.ctx);
    assert.ok(h.seen.every((s) => !s.pathname.endsWith('/batch-create-coupons')), 'no write');
    assert.deepEqual(out.result.price, { priceYuan: '212.00', afterCouponYuan: '190.00' });
    assert.equal(out.result.warnings, undefined, 'the threshold is the price');
    assert.deepEqual(out.result.executeWould, { outcome: 'SEND' });
    assert.equal(JSON.stringify(out.result.items[0].request.body), JSON.stringify(captured(ITEM, PLAN)));
    h = harness(platform());
    out = await cmd.run({ ...OPTS, threshold: '220', 'read-current': true }, h.ctx);
    assert.match(out.result.warnings[0], /门槛 220.00 元 is not the item's price 212.00 元/);
    h = harness(platform());
    out = await cmd.run({ ...OPTS, item: [ITEM2], 'read-current': true }, h.ctx);
    assert.equal(out.result.executeWould.outcome, 'STATE_CONFLICT');
    assert.match(out.result.executeWould.why, /already has 1 exclusive coupon/);
    await assert.rejects(() => cmd.run({ ...OPTS, 'read-current': true, execute: true }, harness(platform()).ctx), usage);
});

test('用法：一个商品、选项不属于别的动作、缺项', async () => {
    const ctx = harness(platform()).ctx;
    await assert.rejects(() => cmd.run({ ...OPTS, item: [ITEM, ITEM2] }, ctx), usage);
    await assert.rejects(() => cmd.run({ ...OPTS, discount: undefined }, ctx), usage);
    await assert.rejects(() => cmd.run({ ...OPTS, 'coupon-name': undefined }, ctx), usage);
    await assert.rejects(() => cmd.run({ action: 'stop', 'group-id': G, threshold: '1' }, ctx), usage, '--threshold does not belong to stop');
});

test('--execute：读组与商品、发一次、读回券并比对金额 → ACCEPTED_UNVERIFIED（活动名、渠道等读不回，不能判 VERIFIED）；已有券的不发；读回金额不同 → 行里点名 discount', async () => {
    let h = harness(platform());
    let out = await cmd.run({ ...OPTS, execute: true }, h.ctx);
    let item = out.result.items[0];
    assert.equal(item.outcome, 'ACCEPTED_UNVERIFIED', item.detail);
    assert.ok(!/read back differently/.test(item.detail ?? ''), item.detail);
    assert.equal(h.seen.filter((s) => s.pathname.endsWith('/batch-create-coupons')).length, 1);
    const sent = h.seen.find((s) => s.pathname.endsWith('/batch-create-coupons'));
    assert.equal(sent.pathname, '/api/edith/distribution/plans/batch-create-coupons');
    assert.equal(sent.rawBody, JSON.stringify(captured(ITEM, PLAN)));
    assert.match(JSON.stringify(item), /满212.00减22.00 \(asked 满212.00减22.00\): the same/);

    h = harness(platform());
    out = await cmd.run({ ...OPTS, item: [ITEM2], execute: true }, h.ctx);
    assert.equal(out.result.items[0].outcome, 'STATE_CONFLICT');
    assert.equal(h.seen.filter((s) => s.pathname.endsWith('/batch-create-coupons')).length, 0);

    h = harness(platform({ stored: { template_id: 'T1', name: '测试专属券', threshold: 21200, discount: 2000, claim_start_ts: START, claim_end_ts: END } }));
    out = await cmd.run({ ...OPTS, execute: true }, h.ctx);
    item = out.result.items[0];
    assert.notEqual(item.outcome, 'VERIFIED_SUCCESS');
    assert.match(item.detail, /read back differently: discount/);
    assert.match(JSON.stringify(item), /DIFFERENT/);
    assert.equal(h.seen.filter((s) => s.pathname.endsWith('/batch-create-coupons')).length, 1, 'never sent again');
});
