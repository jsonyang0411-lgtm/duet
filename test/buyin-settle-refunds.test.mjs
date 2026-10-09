import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as settleRefunds from '../src/commands/buyin/settle-refunds.mjs';
import { COMMON_FAILURES, assertNothingStarted, beijingNoon, envelope, fakeTransport, flat, keys, p, q, run } from './buyin-w4-harness.mjs';
import { fakeFetch, run as runHttp, sessionAt } from './http-helpers.mjs';

// `buyin settle-refunds`: 数据 › 财务 › 结算后退款订单. The request, the answer and the row are what the page's own code builds and reads (grade B: never captured),
// so the fake platform answers only that shape: { data: [rows], total } with the columns the refund table reads. Every value is made up.

const NAME = 'settle-refunds';
const NOW = beijingNoon('2026-10-08');
const orderId = (n) => `5000000000000${String(n).padStart(6, '0')}`;
const productId = (n) => `1000000000000${String(n).padStart(6, '0')}`;
const refund = (n, over = {}) => ({
    order_id: orderId(n), product_id: productId(n), product_name: `测试商品${n}`, pre_sell: false, refund_amount: 1990 + n, total_return_shop_commission: 199 + n,
    refund_status: 2, refund_start_time: '2026-09-21 10:00:00', refund_complete_time: '2026-09-22 11:00:00', ...over,
});
const answer = (rows, total = rows.length) => envelope(rows, { total });
const go = (argv, fake, extra) => run(NAME, settleRefunds, argv, fake, { now: NOW, ...extra });

test('settle-refunds: the request is the store\'s own — its keys in order, time_seletor 3, the window as whole Beijing days, order_type 1, page 1 of 20, app_id 0', async () => {
    const fake = fakeTransport(() => answer([refund(1)]));
    const r = await go([], fake);
    assert.equal(r.code, 0, r.err);
    assert.equal(fake.sent.length, 1);
    const req = fake.sent[0];
    assert.equal(req.method, 'GET');
    assert.equal(req.body, null);
    assert.equal(p(req), '/api/order/settle/refund/list');
    assert.equal(new URL(req.url).origin, 'https://buyin.jinritemai.com');
    assert.deepEqual(keys(req), ['time_seletor', 'start', 'end', 'order_refund_status', 'product_id', 'order_id', 'auhtor_info', 'order_type', 'page', 'page_size', 'app_id']);
    assert.deepEqual(q(req), {
        time_seletor: '3', start: '2026-10-01 00:00:00', end: '2026-10-08 23:59:59', order_refund_status: '0', product_id: '', order_id: '', auhtor_info: '', order_type: '1',
        page: '1', page_size: '20', app_id: '0',
    });
    const out = r.json();
    assert.equal(out.command, 'settle-refunds');
    assert.equal(out.view, 'orders');
    assert.deepEqual(out.window, { start: '2026-10-01', end: '2026-10-08', of: '退款完成时间 (refund completion time)' });
    assert.deepEqual(out.filters, { order_type: '1' });
    assert.deepEqual(out.units, { amounts: 'fen (分)' });
    assert.match(out.evidence, /^B /);
});

test('settle-refunds: --view service-fees asks order_type 2; --start / --end / --product / --order go out where the store keeps them', async () => {
    const fake = fakeTransport(() => answer([]));
    const r = await go(['--view', 'service-fees', '--start', '2026-09-01', '--end', '2026-09-30', '--product', productId(7), '--order', orderId(8)], fake);
    assert.equal(r.code, 0, r.err);
    const sent = q(fake.sent[0]);
    assert.equal(sent.order_type, '2');
    assert.equal(sent.start, '2026-09-01 00:00:00');
    assert.equal(sent.end, '2026-09-30 23:59:59');
    assert.equal(sent.product_id, productId(7));
    assert.equal(sent.order_id, orderId(8));
    assert.deepEqual(keys(fake.sent[0]), ['time_seletor', 'start', 'end', 'order_refund_status', 'product_id', 'order_id', 'auhtor_info', 'order_type', 'page', 'page_size', 'app_id']);
    assert.deepEqual(r.json().filters, { order_type: '2', product_id: productId(7), order_id: orderId(8) });
    assert.equal(r.json().label, '服务费 › 结算后退款订单');
    // only --end: the window is the seven days before it
    const b = fakeTransport(() => answer([]));
    await go(['--end', '2026-09-30'], b);
    assert.equal(q(b.sent[0]).start, '2026-09-23 00:00:00');
});

test('settle-refunds: rows are projected with the page\'s status names; amounts pass unconverted; "-" times are null; a code the page does not name keeps no name', async () => {
    const rows = [refund(1, { refund_status: 1 }), refund(2, { refund_status: 3, refund_complete_time: '-' }), refund(3, { refund_status: 9, pre_sell: true }), refund(4, { refund_amount: '2500' })];
    const r = await go([], fakeTransport(() => answer(rows)));
    assert.equal(r.code, 0, r.err);
    const out = r.json();
    assert.deepEqual(out.rows[0], {
        orderId: orderId(1), productId: productId(1), productName: '测试商品1', preSell: false, refundAmount: 1991, totalReturnShopCommission: 200, refundStatus: 1,
        refundStatusName: '退款进行中', refundStartTime: '2026-09-21 10:00:00', refundCompleteTime: '2026-09-22 11:00:00',
    });
    assert.equal(out.rows[1].refundStatusName, '退款失败');
    assert.equal(out.rows[1].refundCompleteTime, null);
    assert.equal(out.rows[2].refundStatusName, null);
    assert.equal(out.rows[2].preSell, true);
    assert.equal(out.rows[3].refundAmount, '2500', 'a numeric text is passed on as sent');
    assert.equal(out.total, 4);
    assert.equal(out.complete, true);
    // a row the page reads null-safely may lack its optional columns: they are null, not a mismatch
    const bare = { order_id: orderId(5), refund_amount: 1, total_return_shop_commission: 0 };
    const b = await go([], fakeTransport(() => answer([bare])));
    assert.equal(b.code, 0, b.err);
    assert.deepEqual(b.json().rows[0], {
        orderId: orderId(5), productId: null, productName: null, preSell: null, refundAmount: 1, totalReturnShopCommission: 0, refundStatus: null, refundStatusName: null,
        refundStartTime: null, refundCompleteTime: null,
    });
    // an exact JSON number as the order id is written as its digits
    const c = await go([], fakeTransport(() => answer([{ ...refund(6), order_id: 123456789 }])));
    assert.equal(c.json().rows[0].orderId, '123456789');
});

test('settle-refunds: pages of 20 until the total; --limit and --max-pages stop early and say not complete; an empty answer is an empty result', async () => {
    const all = Array.from({ length: 25 }, (_, i) => refund(i + 1));
    const pager = (req) => {
        const page = Number(q(req).page);
        return answer(all.slice((page - 1) * 20, page * 20), all.length);
    };
    const fake = fakeTransport(pager);
    const r = await go([], fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(fake.sent.map((x) => q(x).page), ['1', '2']);
    assert.deepEqual(fake.sent.map((x) => q(x).page_size), ['20', '20']);
    assert.equal(r.json().returned, 25);
    assert.equal(r.json().complete, true);
    assert.equal(r.json().pages, 2);

    const limited = fakeTransport(pager);
    const l = await go(['--limit', '5'], limited);
    assert.equal(limited.sent.length, 1);
    assert.equal(l.json().returned, 5);
    assert.equal(l.json().complete, false);

    const capped = fakeTransport(pager);
    const c = await go(['--max-pages', '1'], capped);
    assert.equal(capped.sent.length, 1);
    assert.equal(c.json().returned, 20);
    assert.equal(c.json().complete, false);

    const empty = await go([], fakeTransport(() => answer([], 0)));
    assert.equal(empty.code, 0, empty.err);
    assert.deepEqual(empty.json().rows, []);
    assert.equal(empty.json().complete, true);
});

test('settle-refunds: a total below the rows is reported (not complete), not refused; an identical row on two pages is listed as a duplicate; a repeated first row is refused', async () => {
    const low = await go([], fakeTransport(() => answer([refund(1), refund(2)], 0)));
    assert.equal(low.code, 0, low.err);
    assert.equal(low.json().complete, false);
    assert.deepEqual(low.json().totalExceeded, { reported: 0, returned: 2 });

    const rows21 = Array.from({ length: 20 }, (_, i) => refund(i + 1));
    const dup = await go([], fakeTransport((req) => (q(req).page === '1' ? answer(rows21, 22) : answer([refund(30), refund(5)], 22))));
    assert.equal(dup.code, 0, dup.err);
    assert.equal(dup.json().duplicateIds.length, 1);
    assert.equal(dup.json().complete, false);

    const same = await go([], fakeTransport(() => answer(rows21, 40)));
    assert.equal(same.code, 1);
    assert.match(same.err, /SCHEMA_MISMATCH.*same first row/);
});

test('settle-refunds: an answer or a row of another shape is SCHEMA_MISMATCH — with --raw too — and never an empty result', async () => {
    const bad = {
        'no data': { st: 0, code: 0, msg: '', total: 0 },
        'data not a list': envelope({ list: [] }, { total: 0 }),
        'no total': envelope([refund(1)]),
        'a total that is not a count': envelope([refund(1)], { total: 'many' }),
        'a row that is not an object': answer(['x']),
        'an empty row': answer([{}]),
        'a row without order_id': answer([{ ...refund(1), order_id: undefined }]),
        'an order id that is not digits': answer([{ ...refund(1), order_id: 'abc' }]),
        'an order id of 0': answer([{ ...refund(1), order_id: 0 }]),
        'a negative order id': answer([{ ...refund(1), order_id: -5 }]),
        'an order id that lost its digits': `{"st":0,"code":0,"msg":"","data":[{"order_id":5000000000000000123,"refund_amount":1,"total_return_shop_commission":1}],"total":1}`,
        'a row without refund_amount': answer([{ ...refund(1), refund_amount: undefined }]),
        'a row without total_return_shop_commission': answer([{ ...refund(1), total_return_shop_commission: undefined }]),
        'an amount that is an object': answer([refund(1, { refund_amount: { v: 1 } })]),
        'an amount that is a word': answer([refund(1, { total_return_shop_commission: 'free' })]),
        'an amount that is true': answer([refund(1, { refund_amount: true })]),
    };
    for (const [label, body] of Object.entries(bad)) {
        for (const raw of [[], ['--raw']]) {
            const r = await go(raw, fakeTransport(() => body));
            assert.equal(r.code, 1, `${label} ${raw.join(' ')}`);
            assert.match(r.err, /SCHEMA_MISMATCH/, `${label} ${raw.join(' ')}`);
            assert.equal(r.out, '', `${label}: nothing is printed as a result`);
        }
    }
});

test('settle-refunds: --raw keeps the platform\'s rows exactly as sent', async () => {
    const row = refund(1, { extra_column: 'kept' });
    const r = await go(['--raw'], fakeTransport(() => answer([row])));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().rows, [row]);
});

test('settle-refunds: the platform\'s refusals, a login answer, a wall, an empty 200 and a body that is not JSON end the run with their own codes', async () => {
    for (const f of COMMON_FAILURES) {
        const fake = fakeTransport(() => f.answer());
        const r = await go([], fake);
        assert.equal(r.code, f.exit, f.label);
        assert.match(r.err, new RegExp(`\\[${f.code}\\]`), f.label);
        assert.equal(fake.sent.length, 1, `${f.label}: one request, no retry`);
        assert.equal(r.out, '');
    }
});

test('settle-refunds: usage errors come before any transport', async () => {
    for (const argv of [
        ['--view', 'refunds'], ['--start', '2026-13-01'], ['--end', 'today'], ['--start', '2026-10-05', '--end', '2026-10-01'], ['--product', '12a'], ['--order', '-1'],
        ['--page-size', '50'], ['--max-pages', '0'], ['--limit', 'x'], ['--transport', 'carrier-pigeon'],
    ]) {
        const fake = fakeTransport(() => answer([]));
        const r = await go(argv, fake);
        assert.equal(r.code, 2, argv.join(' '));
        assertNothingStarted(fake, argv.join(' '));
    }
});

test('settle-refunds over HTTP: the same request through fetch with the session\'s cookies; an empty 200 is SCHEMA_MISMATCH after exactly one request', async () => {
    const file = sessionAt(['buyin']);
    const fetch = fakeFetch(() => answer([refund(1)]));
    const ok = await runHttp(['buyin', NAME, '--transport', 'http', '--session-file', file], { fetch, extra: { commands: { buyin: { [NAME]: settleRefunds } }, now: () => NOW } });
    assert.equal(ok.code, 0, ok.err);
    assert.equal(fetch.calls.length, 1);
    const url = new URL(fetch.calls[0].url);
    assert.equal(url.pathname, '/api/order/settle/refund/list');
    assert.equal(url.searchParams.get('order_type'), '1');
    assert.equal(ok.json().transport.kind, 'http');
    assert.doesNotMatch(ok.out + ok.err, /FAKE-SESSION-VALUE|FAKE-CSRF-VALUE/);

    const blank = fakeFetch(() => new Response('', { status: 200, headers: { 'content-type': 'application/json' } }));
    const r = await runHttp(['buyin', NAME, '--transport', 'http', '--session-file', file], { fetch: blank, extra: { commands: { buyin: { [NAME]: settleRefunds } }, now: () => NOW } });
    assert.equal(r.code, 1);
    assert.match(r.err, /SCHEMA_MISMATCH.*not JSON \(HTTP 200, 0 bytes\)/);
    assert.equal(blank.calls.length, 1, 'no retry');
});

test('settle-refunds: the help says what the evidence is and what is not verified', () => {
    const h = flat(settleRefunds.help);
    assert.match(h, /^dy buyin settle-refunds — .* \(read only\)/);
    assert.match(h, /grade B/);
    assert.match(h, /never captured/);
    assert.match(h, /in 分/);
    assert.match(h, /whole Beijing days/);
    assert.match(h, /Not verified/);
    assert.match(h, /--transport <t>/);
    assert.doesNotMatch(h, /--page-size/, 'the table has one size: no --page-size');
});
