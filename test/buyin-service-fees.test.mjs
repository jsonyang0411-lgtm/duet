import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as serviceFees from '../src/commands/buyin/service-fees.mjs';
import { COMMON_FAILURES, assertNothingStarted, beijingNoon, envelope, fakeTransport, flat, keys, p, q, run } from './buyin-w4-harness.mjs';
import { fakeFetch, run as runHttp, sessionAt } from './http-helpers.mjs';

// `buyin service-fees`: 数据 › 财务 › 服务费 (the shop's view). The request is what the page's shared table and search form build, the answer and the row what the table
// reads (grade B: never captured), so the fake platform answers only that shape: { data: [rows], total }. Every value is made up.

const NAME = 'service-fees';
const NOW = beijingNoon('2026-10-08');
const orderId = (n) => `5000000000000${String(n).padStart(6, '0')}`;
const productId = (n) => `1000000000000${String(n).padStart(6, '0')}`;
const fee = (n, over = {}) => ({
    order_id: orderId(n), order_status: '已结算', product_img: 'https://example.invalid/p.jpg', product_name: `测试商品${n}`, product_id: productId(n), stage_order: false,
    multi_settled: false, unsettled_code: '', buyer_app_id: '1128', institution_name: `测试机构${n}`, pay_amount: '9900', service_rate: '5', estimated_service_fee: '495',
    real_service_fee: '0', content_type: '直播', pay_succ_time: '2026-09-20 10:00:00', stage_one_pay_time: '-', stage_two_pay_time: '-', confirm_time: '2026-09-23 10:00:00',
    estimated_settle_time: '2026-10-08', settle_time: '-', ...over,
});
const multi = (n, over = {}) => ({ order_id: orderId(n), order_status: '已结算', product_name: `测试商品${n}`, product_id: productId(n), institution_name: '测试机构', real_service_fee: '120', settle_time: '2026-09-30 10:00:00', ...over });
const answer = (rows, total = rows.length) => envelope(rows, { total });
const go = (argv, fake, extra) => run(NAME, serviceFees, argv, fake, { now: NOW, ...extra });

test('service-fees: the first request of 全部订单 is the shared table\'s — page, page_size, the form\'s non-empty fields, the window and query_order_type 0', async () => {
    const fake = fakeTransport(() => answer([fee(1)]));
    const r = await go([], fake);
    assert.equal(r.code, 0, r.err);
    const req = fake.sent[0];
    assert.equal(req.method, 'GET');
    assert.equal(p(req), '/api/common/service/fee/list');
    assert.deepEqual(keys(req), ['page', 'page_size', 'search_type', 'order_status', 'order_type', 'start_time', 'end_time', 'query_order_type']);
    assert.deepEqual(q(req), {
        page: '1', page_size: '20', search_type: 'pay', order_status: '0', order_type: '0', start_time: '2026-10-01 00:00:00', end_time: '2026-10-08 23:59:59', query_order_type: '0',
    });
    const out = r.json();
    assert.equal(out.tab, 'all');
    assert.equal(out.label, '服务费 › 全部订单');
    assert.deepEqual(out.window, { start: '2026-10-01', end: '2026-10-08', timeType: 'pay' });
    assert.deepEqual(out.filters, { search_type: 'pay', order_status: '0', order_type: '0', query_order_type: '0' });
});

test('service-fees: 分次结算订单 sends search_type settle and nothing of the boxes it does not have; the filters go out in the form\'s order', async () => {
    const m = fakeTransport(() => answer([multi(1)]));
    const r = await go(['--tab', 'multi-settle'], m);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(keys(m.sent[0]), ['page', 'page_size', 'search_type', 'start_time', 'end_time', 'query_order_type']);
    assert.equal(q(m.sent[0]).search_type, 'settle');
    assert.equal(q(m.sent[0]).query_order_type, '1');

    const f = fakeTransport(() => answer([]));
    const all = await go(['--time-type', 'estimated-settle', '--status', 'refunded', '--partner', 'captain', '--order', orderId(3), '--product', productId(4), '--page-size', '50'], f);
    assert.equal(all.code, 0, all.err);
    assert.deepEqual(keys(f.sent[0]), ['page', 'page_size', 'search_type', 'order_status', 'order_id', 'product_id', 'order_type', 'start_time', 'end_time', 'query_order_type']);
    assert.deepEqual(q(f.sent[0]), {
        page: '1', page_size: '50', search_type: 'estimated_settle', order_status: '2', order_id: orderId(3), product_id: productId(4), order_type: '2',
        start_time: '2026-10-01 00:00:00', end_time: '2026-10-08 23:59:59', query_order_type: '0',
    });
    const multiFiltered = fakeTransport(() => answer([]));
    await go(['--tab', 'multi-settle', '--order', orderId(3)], multiFiltered);
    assert.deepEqual(keys(multiFiltered.sent[0]), ['page', 'page_size', 'search_type', 'order_id', 'start_time', 'end_time', 'query_order_type']);
    for (const [flag, value] of [['--status', 'paid'], ['--partner', 'creator'], ['--time-type', 'pay']]) {
        const x = fakeTransport(() => answer([]));
        const bad = await go(['--tab', 'multi-settle', flag, value], x);
        assert.equal(bad.code, 2, `${flag} with multi-settle`);
        assertNothingStarted(x, flag);
    }
});

test('service-fees: the window keeps the page\'s limits — at most 90 days, no more than a year back', async () => {
    const ok = fakeTransport(() => answer([]));
    assert.equal((await go(['--start', '2026-07-11', '--end', '2026-10-08'], ok)).code, 0, '90 days is allowed');
    const long = fakeTransport(() => answer([]));
    const r = await go(['--start', '2026-07-10', '--end', '2026-10-08'], long);
    assert.equal(r.code, 2);
    assert.match(r.err, /91 days; the page allows at most 90/);
    assertNothingStarted(long, '91 days');
    const old = fakeTransport(() => answer([]));
    const o = await go(['--start', '2025-10-07', '--end', '2025-10-10'], old);
    assert.equal(o.code, 2);
    assert.match(o.err, /more than a year back/);
    assertNothingStarted(old, 'a year back');
    assert.equal((await go(['--start', '2025-10-08', '--end', '2025-10-10'], fakeTransport(() => answer([])))).code, 0, 'exactly a year back is allowed');
    // the year is the calendar year: across a 29 February it is 366 days, and from a 29 February it ends on the 28th
    const leap = { now: beijingNoon('2028-03-01') };
    assert.equal((await go(['--start', '2027-03-01', '--end', '2027-03-05'], fakeTransport(() => answer([])), leap)).code, 0, 'the same day a year earlier, 366 days back');
    const beforeLeap = fakeTransport(() => answer([]));
    assert.equal((await go(['--start', '2027-02-28', '--end', '2027-03-05'], beforeLeap, leap)).code, 2);
    assertNothingStarted(beforeLeap, 'a day before the calendar year');
    const fromLeapDay = { now: beijingNoon('2028-02-29') };
    assert.equal((await go(['--start', '2027-02-28', '--end', '2027-03-01'], fakeTransport(() => answer([])), fromLeapDay)).code, 0, '29 February counts back to 28 February');
    assert.equal((await go(['--start', '2027-02-27', '--end', '2027-03-01'], fakeTransport(() => answer([])), fromLeapDay)).code, 2);
});

test('service-fees: rows are the shop\'s columns, amounts as sent, empty codes and "-" times null; 分次结算订单 rows have the columns they have', async () => {
    const r = await go([], fakeTransport(() => answer([fee(1), fee(2, { real_service_fee: '480', settle_time: '2026-09-30 10:00:00', unsettled_code: '012001' })])));
    assert.equal(r.code, 0, r.err);
    const [a, b] = r.json().rows;
    assert.deepEqual(a, {
        orderId: orderId(1), orderStatus: '已结算', productId: productId(1), productName: '测试商品1', stageOrder: false, multiSettled: false, unsettledCode: null,
        institutionName: '测试机构1', payAmount: '9900', serviceRate: '5', estimatedServiceFee: '495', realServiceFee: '0', contentType: '直播',
        payTime: '2026-09-20 10:00:00', stageOnePayTime: null, stageTwoPayTime: null, confirmTime: '2026-09-23 10:00:00', estimatedSettleTime: '2026-10-08', settleTime: null,
    });
    assert.equal(b.unsettledCode, '012001');
    assert.equal(b.realServiceFee, '480');
    assert.ok(!('buyerAppId' in a), 'the buyer\'s app is not in the projection');
    const m = await go(['--tab', 'multi-settle'], fakeTransport(() => answer([multi(1)])));
    assert.equal(m.code, 0, m.err);
    assert.equal(m.json().rows[0].realServiceFee, '120');
    assert.equal(m.json().rows[0].payAmount, null);
});

test('service-fees: pages until the total, at the chosen size; 全部订单 is keyed by order id (a repeat is listed), 分次结算订单 is not (an order settles more than once)', async () => {
    const rows = Array.from({ length: 15 }, (_, i) => fee(i + 1));
    const pager = (size) => (req) => { const page = Number(q(req).page); return answer(rows.slice((page - 1) * size, page * size), rows.length); };
    const f = fakeTransport(pager(10));
    const r = await go(['--page-size', '10'], f);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(f.sent.map((x) => [q(x).page, q(x).page_size]), [['1', '10'], ['2', '10']]);
    assert.equal(r.json().returned, 15);
    assert.equal(r.json().complete, true);

    const twice = await go(['--page-size', '10'], fakeTransport((req) => (q(req).page === '1' ? answer(rows.slice(0, 10), 12) : answer([fee(40), { ...fee(3), real_service_fee: '9' }], 12))));
    assert.deepEqual(twice.json().duplicateIds, [orderId(3)]);
    assert.equal(twice.json().complete, false);

    const settled = Array.from({ length: 10 }, (_, i) => multi(i + 1));
    const ok = await go(['--tab', 'multi-settle', '--page-size', '10'], fakeTransport((req) => (q(req).page === '1' ? answer(settled, 12) : answer([multi(40), { ...multi(3), real_service_fee: '7' }], 12))));
    assert.equal(ok.code, 0, ok.err);
    assert.equal(ok.json().duplicateIds, undefined, 'two settlements of one order are two rows');
    assert.equal(ok.json().complete, true);
});

test('service-fees: an answer or a row of another shape is SCHEMA_MISMATCH, --raw included', async () => {
    const bad = {
        'no data': { st: 0, code: 0, msg: '', total: 0 },
        'data an object': envelope({ rows: [] }, { total: 0 }),
        'no total': envelope([fee(1)]),
        'a row without product_name': answer([fee(1, { product_name: undefined })]),
        'a product_name that is a number': answer([fee(1, { product_name: 7 })]),
        'a row without pay_amount': answer([fee(1, { pay_amount: undefined })]),
        'a row without estimated_service_fee': answer([fee(1, { estimated_service_fee: undefined })]),
        'a row without real_service_fee': answer([fee(1, { real_service_fee: undefined })]),
        'an amount that is a list': answer([fee(1, { real_service_fee: [1] })]),
        'a row without order_id': answer([fee(1, { order_id: undefined })]),
    };
    for (const [label, body] of Object.entries(bad)) {
        for (const raw of [[], ['--raw']]) {
            const r = await go(raw, fakeTransport(() => body));
            assert.equal(r.code, 1, `${label} ${raw.join(' ')}`);
            assert.match(r.err, /SCHEMA_MISMATCH/, label);
        }
    }
    // 分次结算订单 does not need the amounts of 全部订单, but does need its own
    assert.equal((await go(['--tab', 'multi-settle'], fakeTransport(() => answer([multi(1)])))).code, 0);
    const m = await go(['--tab', 'multi-settle'], fakeTransport(() => answer([multi(1, { real_service_fee: undefined })])));
    assert.equal(m.code, 1);
    assert.match(m.err, /SCHEMA_MISMATCH.*real_service_fee/);
});

test('service-fees: the platform\'s refusals, a login answer, a wall, an empty 200 and a body that is not JSON end the run with their own codes', async () => {
    for (const f of COMMON_FAILURES) {
        const fake = fakeTransport(() => f.answer());
        const r = await go([], fake);
        assert.equal(r.code, f.exit, f.label);
        assert.match(r.err, new RegExp(`\\[${f.code}\\]`), f.label);
        assert.equal(fake.sent.length, 1, `${f.label}: one request, no retry`);
    }
});

test('service-fees: usage errors come before any transport', async () => {
    for (const argv of [
        ['--tab', 'refunds'], ['--time-type', 'paid'], ['--status', 'done'], ['--partner', 'mcn'], ['--page-size', '30'], ['--page-size', '200'], ['--start', '2026-02-30'],
        ['--start', '2026-10-05', '--end', '2026-10-01'], ['--order', 'x1'], ['--product', ' 1'],
    ]) {
        const fake = fakeTransport(() => answer([]));
        const r = await go(argv, fake);
        assert.equal(r.code, 2, argv.join(' '));
        assertNothingStarted(fake, argv.join(' '));
    }
});

test('service-fees over HTTP: the same request through fetch; an empty 200 is SCHEMA_MISMATCH after exactly one request', async () => {
    const file = sessionAt(['buyin']);
    const commands = { buyin: { [NAME]: serviceFees } };
    const fetch = fakeFetch(() => answer([fee(1)]));
    const ok = await runHttp(['buyin', NAME, '--transport', 'http', '--session-file', file], { fetch, extra: { commands, now: () => NOW } });
    assert.equal(ok.code, 0, ok.err);
    assert.equal(fetch.calls.length, 1);
    assert.equal(new URL(fetch.calls[0].url).pathname, '/api/common/service/fee/list');
    const blank = fakeFetch(() => new Response('', { status: 200, headers: { 'content-type': 'application/json' } }));
    const r = await runHttp(['buyin', NAME, '--transport', 'http', '--session-file', file], { fetch: blank, extra: { commands, now: () => NOW } });
    assert.equal(r.code, 1);
    assert.match(r.err, /SCHEMA_MISMATCH/);
    assert.equal(blank.calls.length, 1);
});

test('service-fees: the help says what the evidence is and what is not verified', () => {
    const h = flat(serviceFees.help);
    assert.match(h, /^dy buyin service-fees — .* \(read only\)/);
    assert.match(h, /grade B/);
    assert.match(h, /never captured/);
    assert.match(h, /at most 90 days/);
    assert.match(h, /in 分/);
    assert.match(h, /Not verified/);
});
