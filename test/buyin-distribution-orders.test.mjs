import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as distributionOrders from '../src/commands/buyin/distribution-orders.mjs';
import { COMMON_FAILURES, assertNothingStarted, beijingNoon, envelope, fakeTransport, flat, keys, p, q, run } from './buyin-w4-harness.mjs';
import { fakeFetch, run as runHttp, sessionAt } from './http-helpers.mjs';

// `buyin distribution-orders`: 数据 › 财务 › 分销订单 (the shop's view). The request is what the page's list component builds, the answer what it reads
// (data.order_list, data.total) and the row what its columns read (grade B: never captured). Every value is made up.

const NAME = 'distribution-orders';
const NOW = beijingNoon('2026-10-08');
const orderId = (n) => `5000000000000${String(n).padStart(6, '0')}`;
const productId = (n) => `1000000000000${String(n).padStart(6, '0')}`;
const order = (n, over = {}) => ({
    order_id: orderId(n), product_name: `测试商品${n}`, product_id: productId(n), pre_sell: false, multi_settled: false, settle_type: 'directIn', unsettled_code: '',
    buyer_app_id: '1128', site_name: '测试渠道', pay_amount: 9900, commission_rate: 2000, distributor_split_rate: -1, tech_service_fee: 198,
    estimated_distribor_commission: 1782, real_distributor_commission: 0, order_status: 1, pay_success_time: '2026-09-20 10:00:00', stage_one_time: '-',
    stage_two_time: '-', confirm_time: '-', estimated_settle_time: '-', settle_time: '-', ...over,
});
const settledRow = (n, over = {}) => ({ order_id: orderId(n), product_name: `测试商品${n}`, product_id: productId(n), settle_type: 'member', site_name: '测试渠道', real_distributor_commission: 300, settle_time: '2026-09-30 10:00:00', ...over });
const answer = (rows, total = rows.length) => envelope({ order_list: rows, total });
const go = (argv, fake, extra) => run(NAME, distributionOrders, argv, fake, { now: NOW, ...extra });

test('distribution-orders: the first request is the list component\'s — time_type Pay, order_status / settle_type All, query_order_type, buyer_app_id, the window, page 1 of 20', async () => {
    const fake = fakeTransport(() => answer([order(1)]));
    const r = await go([], fake);
    assert.equal(r.code, 0, r.err);
    const req = fake.sent[0];
    assert.equal(req.method, 'GET');
    assert.equal(p(req), '/api/distribution/order/list');
    assert.deepEqual(keys(req), ['time_type', 'order_status', 'settle_type', 'query_order_type', 'buyer_app_id', 'start_time', 'end_time', 'page', 'pageSize']);
    assert.deepEqual(q(req), {
        time_type: '1', order_status: '0', settle_type: '0', query_order_type: '0', buyer_app_id: '', start_time: '2026-10-01 00:00:00', end_time: '2026-10-08 23:59:59',
        page: '1', pageSize: '20',
    });
    const out = r.json();
    assert.equal(out.label, '分销订单 › 全部订单');
    assert.deepEqual(out.filters, { time_type: '1', order_status: '0', settle_type: '0', query_order_type: '0', buyer_app_id: '' });
    assert.deepEqual(out.units, { amounts: 'fen (分)', rates: '1/10000' });
});

test('distribution-orders: 分次结算订单 asks time_type Settle; the boxes map to the page\'s numbers; an order / product id goes out after buyer_app_id', async () => {
    const m = fakeTransport(() => answer([settledRow(1)]));
    const r = await go(['--tab', 'multi-settle'], m);
    assert.equal(r.code, 0, r.err);
    assert.equal(q(m.sent[0]).time_type, '2');
    assert.equal(q(m.sent[0]).query_order_type, '1');
    assert.equal(q(m.sent[0]).order_status, '0', 'the default query of the tab still carries order_status All');

    const f = fakeTransport(() => answer([]));
    const all = await go(['--time-type', 'estimated-settle', '--status', 'refunded', '--settle-type', 'red-pack', '--order', orderId(3), '--product', productId(4), '--start', '2026-09-01', '--end', '2026-09-02'], f);
    assert.equal(all.code, 0, all.err);
    assert.deepEqual(keys(f.sent[0]), ['time_type', 'order_status', 'settle_type', 'query_order_type', 'buyer_app_id', 'order_id', 'product_info', 'start_time', 'end_time', 'page', 'pageSize']);
    assert.deepEqual(q(f.sent[0]), {
        time_type: '4', order_status: '3', settle_type: '5', query_order_type: '0', buyer_app_id: '', order_id: orderId(3), product_info: productId(4),
        start_time: '2026-09-01 00:00:00', end_time: '2026-09-02 23:59:59', page: '1', pageSize: '20',
    });
    for (const [flag, value] of [['--status', 'paid'], ['--time-type', 'pay']]) {
        const x = fakeTransport(() => answer([]));
        const bad = await go(['--tab', 'multi-settle', flag, value], x);
        assert.equal(bad.code, 2, flag);
        assertNothingStarted(x, flag);
    }
    const s = fakeTransport(() => answer([]));
    assert.equal((await go(['--tab', 'multi-settle', '--settle-type', 'member', '--time-type', 'settle'], s)).code, 0, 'settle type and the settle time type are the multi-settle form\'s');
    assert.equal(q(s.sent[0]).settle_type, '3');
});

test('distribution-orders: rows are the shop\'s columns with the page\'s names; amounts and rates as sent; empty codes and "-" times null', async () => {
    const r = await go([], fakeTransport(() => answer([
        order(1), order(2, { settle_type: 'live_appoint', order_status: 2, unsettled_code: '012016', settle_time: '2026-09-30 10:00:00' }), order(3, { settle_type: 'other', order_status: 7 }),
        order(4, { settle_type: '' }),
    ])));
    assert.equal(r.code, 0, r.err);
    const [a, b, c, d] = r.json().rows;
    assert.equal(d.settleType, null, 'an empty settle type is reported as none, never as the empty text');
    assert.equal(d.settleTypeName, null);
    assert.deepEqual(a, {
        orderId: orderId(1), productId: productId(1), productName: '测试商品1', preSell: false, multiSettled: false, settleType: 'directIn', settleTypeName: '直推',
        unsettledCode: null, siteName: '测试渠道', payAmount: 9900, commissionRate: 2000, distributorSplitRate: -1, techServiceFee: 198, estimatedDistributorCommission: 1782,
        realDistributorCommission: 0, orderStatus: 1, orderStatusName: '已付款', payTime: '2026-09-20 10:00:00', stageOneTime: null, stageTwoTime: null, confirmTime: null,
        estimatedSettleTime: null, settleTime: null,
    });
    assert.equal(b.settleTypeName, '直播预约');
    assert.equal(b.orderStatusName, '已结算');
    assert.equal(b.unsettledCode, '012016');
    assert.equal(c.settleTypeName, null, 'a type the page does not name keeps no name');
    assert.equal(c.orderStatusName, null);
    assert.ok(!('buyerAppId' in a));
    const m = await go(['--tab', 'multi-settle'], fakeTransport(() => answer([settledRow(1)])));
    assert.equal(m.json().rows[0].realDistributorCommission, 300);
    assert.equal(m.json().rows[0].payAmount, null);
});

test('distribution-orders: pages of 20 until data.total; --limit and --max-pages stop early; 全部订单 keys rows by order id, 分次结算订单 does not', async () => {
    const rows = Array.from({ length: 23 }, (_, i) => order(i + 1));
    const pager = (req) => { const page = Number(q(req).page); return answer(rows.slice((page - 1) * 20, page * 20), rows.length); };
    const f = fakeTransport(pager);
    const r = await go([], f);
    assert.deepEqual(f.sent.map((x) => [q(x).page, q(x).pageSize]), [['1', '20'], ['2', '20']]);
    assert.equal(r.json().returned, 23);
    assert.equal(r.json().complete, true);
    const l = await go(['--limit', '3'], fakeTransport(pager));
    assert.equal(l.json().returned, 3);
    assert.equal(l.json().complete, false);
    const capped = fakeTransport(pager);
    await go(['--max-pages', '1'], capped);
    assert.equal(capped.sent.length, 1);

    const twice = await go([], fakeTransport((req) => (q(req).page === '1' ? answer(rows.slice(0, 20), 22) : answer([order(40), { ...order(3), pay_amount: 1 }], 22))));
    assert.deepEqual(twice.json().duplicateIds, [orderId(3)]);
    const settled = Array.from({ length: 20 }, (_, i) => settledRow(i + 1));
    const ok = await go(['--tab', 'multi-settle'], fakeTransport((req) => (q(req).page === '1' ? answer(settled, 22) : answer([settledRow(40), { ...settledRow(3), real_distributor_commission: 9 }], 22))));
    assert.equal(ok.json().duplicateIds, undefined);
    assert.equal(ok.json().complete, true);

    const empty = await go([], fakeTransport(() => answer([], 0)));
    assert.equal(empty.code, 0);
    assert.deepEqual(empty.json().rows, []);
    assert.equal(empty.json().complete, true);
});

test('distribution-orders: an answer or a row of another shape is SCHEMA_MISMATCH, --raw included', async () => {
    const bad = {
        'data a list (the rows not in data.order_list)': envelope([order(1)], { total: 1 }),
        'no data.order_list': envelope({ total: 0 }),
        'order_list not a list': envelope({ order_list: {}, total: 0 }),
        'no data.total': envelope({ order_list: [order(1)] }),
        'a row without order_id': answer([order(1, { order_id: undefined })]),
        'a row without pay_amount': answer([order(1, { pay_amount: undefined })]),
        'a row without commission_rate': answer([order(1, { commission_rate: undefined })]),
        'a row without tech_service_fee': answer([order(1, { tech_service_fee: undefined })]),
        'a row without estimated_distribor_commission': answer([order(1, { estimated_distribor_commission: undefined })]),
        'a row without real_distributor_commission': answer([order(1, { real_distributor_commission: undefined })]),
        'a rate that is an object': answer([order(1, { commission_rate: { pct: 20 } })]),
    };
    for (const [label, body] of Object.entries(bad)) {
        for (const raw of [[], ['--raw']]) {
            const r = await go(raw, fakeTransport(() => body));
            assert.equal(r.code, 1, `${label} ${raw.join(' ')}`);
            assert.match(r.err, /SCHEMA_MISMATCH/, label);
        }
    }
    assert.equal((await go(['--tab', 'multi-settle'], fakeTransport(() => answer([settledRow(1)])))).code, 0, 'a 分次结算订单 row needs only its own amount');
});

test('distribution-orders: the platform\'s refusals, a login answer, a wall, an empty 200 and a body that is not JSON end the run with their own codes', async () => {
    for (const f of COMMON_FAILURES) {
        const fake = fakeTransport(() => f.answer());
        const r = await go([], fake);
        assert.equal(r.code, f.exit, f.label);
        assert.match(r.err, new RegExp(`\\[${f.code}\\]`), f.label);
        assert.equal(fake.sent.length, 1, `${f.label}: one request, no retry`);
    }
});

test('distribution-orders: usage errors come before any transport', async () => {
    for (const argv of [
        ['--tab', 'refund'], ['--time-type', 'paid'], ['--status', 'open'], ['--settle-type', 'directIn'], ['--start', '20260901'], ['--start', '2026-10-05', '--end', '2026-10-01'],
        ['--order', 'o1'], ['--product', '1.5'], ['--page-size', '20'],
    ]) {
        const fake = fakeTransport(() => answer([]));
        const r = await go(argv, fake);
        assert.equal(r.code, 2, argv.join(' '));
        assertNothingStarted(fake, argv.join(' '));
    }
});

test('distribution-orders over HTTP: the same request through fetch; an empty 200 is SCHEMA_MISMATCH after exactly one request', async () => {
    const file = sessionAt(['buyin']);
    const commands = { buyin: { [NAME]: distributionOrders } };
    const fetch = fakeFetch(() => answer([order(1)]));
    const ok = await runHttp(['buyin', NAME, '--transport', 'http', '--session-file', file], { fetch, extra: { commands, now: () => NOW } });
    assert.equal(ok.code, 0, ok.err);
    assert.equal(new URL(fetch.calls[0].url).pathname, '/api/distribution/order/list');
    const blank = fakeFetch(() => new Response('', { status: 200, headers: { 'content-type': 'application/json' } }));
    const r = await runHttp(['buyin', NAME, '--transport', 'http', '--session-file', file], { fetch: blank, extra: { commands, now: () => NOW } });
    assert.equal(r.code, 1);
    assert.match(r.err, /SCHEMA_MISMATCH/);
    assert.equal(blank.calls.length, 1);
});

test('distribution-orders: the help says what the evidence is and what is not verified', () => {
    const h = flat(distributionOrders.help);
    assert.match(h, /^dy buyin distribution-orders — .* \(read only\)/);
    assert.match(h, /grade B/);
    assert.match(h, /never captured/);
    assert.match(h, /1\/10000/);
    assert.match(h, /Not verified/);
    assert.match(h, /page 2 is not established/);
});
