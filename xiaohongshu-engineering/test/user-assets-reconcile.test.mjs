// `user-assets --reconcile`: the inferred rules (src/ark/user-assets-reconcile.mjs) on small fictitious sets of orders and after-sales — what is removed, what is a new customer, the
// monthly first purchase, what is counted as unverified — and the comparison with the platform's figures. The reads behind it are in test/users.test.mjs. Every id is invented.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    BOUNDARIES, RECONCILE_RULES, beijingDay, boundaryNote, boundaryTable, classify, compare, derive, newCustomersOn, paymentsOf, platformFigures, refundsOf,
} from '../src/ark/user-assets-reconcile.mjs';
import { LOOKBACK_DAYS, WINDOW_DAYS, windows } from '../src/commands/user-assets-reconcile.mjs';

const at = (text) => Date.parse(`${text.replace(' ', 'T')}+08:00`);
/** An order row of the list (元). */
const order = (id, user, paidAt, amount, o = {}) => ({ packageId: id, userId: user, paidAt, actualPaid: o.paid ?? amount, actualSellerReceiveAmount: amount, shippingFee: 0, presaleType: 0, totalDepositAmount: 0, ...o });
/** A successful refund of a package (元), at a Beijing time. */
const refund = (pkg, okAt, fee) => ({ package_id: pkg, refund_ok_time: at(okAt), refund_fee: fee });

test('beijingDay: the Beijing calendar day, not the UTC one', () => {
    assert.equal(beijingDay(at('2026-10-14 23:59:59')), '2026-10-14');
    assert.equal(beijingDay(at('2026-10-15 00:00:00')), '2026-10-15');
    assert.equal(beijingDay(Date.parse('2026-10-14T16:30:00Z')), '2026-10-15', '00:30 in Beijing is the next day');
});

test('paymentsOf: an order with no paid time or no buyer is not a payment (and is counted); amounts become whole cents; presale is noted', () => {
    const r = paymentsOf([
        order('p1', 'u1', '2026-10-01 10:00:00', 19.9),
        order('p2', 'u2', null, 5),
        order('p3', '', '2026-10-01 11:00:00', 5),
        order('p4', 'u3', '2026-10-02 09:00:00', 100, { presaleType: 1, shippingFee: 8 }),
        { packageId: 'p5', userId: 'u4', paidAt: 'not a time', actualPaid: 1, actualSellerReceiveAmount: 1 },
    ]);
    assert.deepEqual([r.payments.length, r.unpaid, r.noBuyer], [2, 2, 1]);
    assert.deepEqual(r.unreadable, { paidAt: 1 }, 'a null paid time is an order not yet paid; text that is not a time is unknown, and said');
    assert.deepEqual(r.payments.map((p) => [p.packageId, p.paidDay, p.amount, p.paid, p.shippingFee, p.presale]), [['p1', '2026-10-01', 1990, 1990, 0, false], ['p4', '2026-10-02', 10000, 10000, 800, true]]);
    assert.deepEqual(paymentsOf(null), { payments: [], unpaid: 0, noBuyer: 0, unreadable: {} });
});

test('paymentsOf: a paid time that is not a time and a number field that is not a number are counted by name, never read as zero or as unpaid', () => {
    const base = { userId: 'u', paidAt: '2026-10-01 10:00:00', actualPaid: 10, actualSellerReceiveAmount: 10, shippingFee: 0, presaleType: 0, totalDepositAmount: 0 };
    const none = paymentsOf([{ ...base, packageId: 'a' }]);
    assert.deepEqual([none.payments.length, none.unreadable], [1, {}]);
    const r = paymentsOf([
        { ...base, packageId: 'b', actualPaid: '10', actualSellerReceiveAmount: undefined, shippingFee: null, presaleType: 'x', totalDepositAmount: Number.NaN },
        { ...base, packageId: 'c', actualPaid: Number.POSITIVE_INFINITY, totalDepositAmount: undefined },
    ]);
    assert.deepEqual(r.unreadable, { actualPaid: 2, actualSellerReceiveAmount: 1, shippingFee: 1, presaleType: 1, totalDepositAmount: 2 });
    assert.deepEqual(r.payments.map((p) => [p.packageId, p.paid, p.amount, p.shippingFee, p.presale]), [['b', null, null, null, false], ['c', null, 1000, 0, false]], 'the figures the rules cannot read stay null: they are not made zero');
    const d = derive({ orders: [{ ...base, packageId: 'b', shippingFee: 'free', totalDepositAmount: 'none' }], afterSales: [], dtm: '2026-10-01', days: ['2026-10-01'] });
    assert.deepEqual([d.unverified.shippingFeeOrders, d.unverified.presaleOrders, d.counts.unreadable], [0, 0, { shippingFee: 1, totalDepositAmount: 1 }], 'unknown is not counted as a shipping fee or a presale');
    // the paid time: none (undefined, null, empty) is an unpaid order; a number, a bad date and text that is not a time are unknown
    const p = paymentsOf([{ packageId: 'x', userId: 'u' }, { packageId: 'y', userId: 'u', paidAt: '' }, { packageId: 'z', userId: 'u', paidAt: 123 }, { packageId: 'w', userId: 'u', paidAt: '2026-13-45 99:00:00' }, { packageId: 'v', userId: 'u', paidAt: null }]);
    assert.deepEqual([p.payments.length, p.unpaid, p.unreadable], [0, 5, { paidAt: 2 }]);
    // a row without a buyer is counted apart and its numbers are not looked at
    const nb = paymentsOf([{ ...base, packageId: 'n', userId: '', actualPaid: 'x' }]);
    assert.deepEqual([nb.noBuyer, nb.payments.length, nb.unreadable], [1, 0, {}]);
});

test('refundsOf: only a refund that succeeded (a time) and moved money (a fee) counts; several refunds of a package are kept', () => {
    const m = refundsOf([
        refund('p1', '2026-10-01 10:05:00', 19.9), { package_id: 'p1', refund_ok_time: 0, refund_fee: 5 }, { package_id: 'p9', refund_ok_time: 0, refund_fee: 5 }, { package_id: 'p2', refund_ok_time: at('2026-10-01 10:00:00'), refund_fee: 0 },
        { package_id: 'p3', refund_ok_time: at('2026-10-01 10:00:00'), refund_fee: null }, { refund_ok_time: at('2026-10-01 10:00:00'), refund_fee: 3 }, refund('p4', '2026-10-01 10:00:00', 3), refund('p4', '2026-10-01 11:00:00', 4),
    ]);
    assert.deepEqual([...m.keys()].sort(), ['p1', 'p4']);
    assert.deepEqual(m.get('p4').map((x) => x.fee), [300, 400]);
    assert.equal(m.get('p1').length, 1, 'the refund with no success time is not one');
    assert.equal(m.has('p9'), false, 'a package whose only refund has no success time has no refund');
});

test('classify: a payment refunded in full on its Beijing day is removed whole; a refund after the day, a partial one and a refund of a zero payment are not — and the boundary can be the 30 minutes instead', () => {
    const pays = paymentsOf([
        order('full', 'u1', '2026-10-01 10:00:00', 100),
        order('partial', 'u2', '2026-10-01 10:00:00', 100),
        order('later', 'u3', '2026-10-01 10:00:00', 100),
        order('twice', 'u4', '2026-10-01 10:00:00', 100),
        order('midnight', 'u5', '2026-10-01 23:50:00', 100),
        order('zero', 'u6', '2026-10-01 10:00:00', 0),
    ]).payments;
    const refunds = refundsOf([
        refund('full', '2026-10-01 10:05:00', 100), refund('partial', '2026-10-01 10:05:00', 40), refund('later', '2026-10-02 08:00:00', 100),
        refund('twice', '2026-10-01 10:05:00', 60), refund('twice', '2026-10-01 18:00:00', 40), refund('midnight', '2026-10-02 00:10:00', 100), refund('zero', '2026-10-01 10:05:00', 5),
    ]);
    const day = classify(pays, refunds, 'sameBeijingDay');
    assert.deepEqual(day.removed.map((p) => p.packageId).sort(), ['full', 'twice'], 'two refunds of the day add up to the payment');
    assert.deepEqual(day.counted.map((p) => p.packageId).sort(), ['later', 'midnight', 'partial', 'zero']);
    assert.equal(day.partial, 2, 'the partial one and the zero payment with a refund on its day: the rule does not say');
    const thirty = classify(pays, refunds, 'within30Minutes');
    assert.deepEqual(thirty.removed.map((p) => p.packageId).sort(), ['full', 'midnight'], 'across midnight within 30 minutes is removed; the 18:00 half is not within 30 minutes');
    assert.deepEqual(Object.keys(BOUNDARIES), ['sameBeijingDay', 'within30Minutes']);
    assert.throws(() => classify(pays, refunds, 'whenever'), /unknown boundary/);
    assert.equal(Math.round(day.removed.find((p) => p.packageId === 'full').lagMs / 60000), 5, 'the lag of a removed payment');
});

test('classify: a refund one cent short of the payment is partial; one cent covers a one-cent payment; the exact amount removes the order', () => {
    const pays = paymentsOf([order('short', 'u1', '2026-10-01 10:00:00', 60), order('cent', 'u2', '2026-10-01 10:00:00', 0.01), order('exact', 'u3', '2026-10-01 10:00:00', 60), order('none', 'u4', '2026-10-01 10:00:00', 60)]).payments;
    const refunds = refundsOf([refund('short', '2026-10-01 10:05:00', 59.99), refund('cent', '2026-10-01 10:05:00', 0.01), refund('exact', '2026-10-01 10:05:00', 60)]);
    const c = classify(pays, refunds);
    assert.deepEqual(c.removed.map((p) => p.packageId).sort(), ['cent', 'exact']);
    assert.deepEqual(c.counted.map((p) => p.packageId).sort(), ['none', 'short']);
    assert.equal(c.partial, 1, 'only the one-cent-short refund is a partial refund of the day');
});

test('classify: a partial refund is counted wherever it falls — on the payment day only, or inside the 30 minutes only (across midnight)', () => {
    const pays = paymentsOf([order('lateSameDay', 'u1', '2026-10-01 10:00:00', 100), order('acrossMidnight', 'u2', '2026-10-01 23:55:00', 100), order('none', 'u3', '2026-10-01 10:00:00', 100)]).payments;
    const refunds = refundsOf([refund('lateSameDay', '2026-10-01 10:40:00', 30), refund('acrossMidnight', '2026-10-02 00:05:00', 30)]);
    assert.equal(classify(pays, refunds, 'within30Minutes').partial, 2, 'one on the day but 40 minutes later, one 10 minutes later but on the next day');
    assert.equal(classify(pays, refunds, 'sameBeijingDay').partial, 1, 'only the refund on the day');
});

test('the boundaries to the second: 30 minutes is inside, a millisecond more is not, a refund before the payment is not; the day ends at midnight', () => {
    const inside = BOUNDARIES.within30Minutes.removed;
    const p = at('2026-10-01 10:00:00');
    assert.deepEqual([inside(p, p), inside(p, p + 30 * 60_000), inside(p, p + 30 * 60_000 + 1), inside(p, p - 1), inside(p, p + 30 * 60_000 - 1)], [true, true, false, false, true]);
    const sameDay = BOUNDARIES.sameBeijingDay.removed;
    assert.deepEqual([sameDay(at('2026-10-01 23:59:59'), at('2026-10-02 00:00:00')), sameDay(at('2026-10-01 00:00:00'), at('2026-10-01 23:59:59'))], [false, true]);
});

test('newCustomersOn: exactly one payment day in the 365 days ending on the day — two payments the same day are one day, a second day makes an old customer, the window is 365 days inclusive', () => {
    const pays = paymentsOf([
        order('a1', 'a', '2026-10-05 10:00:00', 10), order('a2', 'a', '2026-10-05 20:00:00', 10),          // one day, two orders
        order('b1', 'b', '2026-10-01 10:00:00', 10), order('b2', 'b', '2026-10-06 10:00:00', 10),          // two days
        order('c1', 'c', '2025-10-07 10:00:00', 10),                                                         // 364 days before 2026-10-06: the first day of its window
        order('d1', 'd', '2026-10-09 10:00:00', 10),                                                         // after the day
        order('e1', 'e', '2025-10-06 10:00:00', 10),                                                         // 365 days before 2026-10-06: one day outside
        order('f1', 'f', '2025-10-05 10:00:00', 10),                                                         // 366 days before: outside
    ]).payments;
    const who = (day) => newCustomersOn(pays, day).map((e) => e.payments[0].user).sort();
    assert.deepEqual(who('2026-10-06'), ['a', 'c'], 'b has two days; d is later; e and f are a year back or more');
    assert.deepEqual(who('2026-10-04'), ['b', 'c', 'e', 'f'], 'b has one day by the 4th, a has not paid yet, and the year then starts on 2025-10-05');
    assert.deepEqual(who('2026-10-10'), ['a', 'd'], 'a (one day) and d; b has two days; c, e and f fell out of the year');
    assert.equal(newCustomersOn(paymentsOf([order('x', 'u', '2026-10-01 10:00:00', 1, { actualSellerReceiveAmount: null })]).payments, '2026-10-02').length, 0, 'a payment with no amount is not counted');
});

test('derive: the trend, the size, the year\'s people and amount, the month\'s first purchase (the amount of the first day), the unverified cases and the boundary lags', () => {
    const orders = [
        order('o1', 'u1', '2026-10-01 10:00:00', 100.5),
        order('o2', 'u2', '2026-10-02 10:00:00', 200),
        order('o3', 'u2', '2026-10-02 12:00:00', 50),                     // the same person, the same day, first purchase 250
        order('o4', 'u3', '2026-10-03 10:00:00', 80, { shippingFee: 0.01 }),   // a shipping fee of one cent still counts as one
        order('o5', 'u1', '2026-10-04 10:00:00', 30),                     // u1 buys again on another day: not new from here
        order('o6', 'u4', '2026-10-04 10:00:00', 70, { presaleType: 1 }),
        order('o7', 'u5', '2026-10-04 10:00:00', 60),                     // refunded in full 5 minutes later: out
        order('o8', 'u6', '2026-10-04 10:00:00', 90),                     // refunded in part the same day
        order('o9', 'u7', '2025-09-01 10:00:00', 40),                     // a year ago: not in the window of 2026-10-04 but in the month of its own
        order('o10', 'u8', null, 10),
        order('o11', 'u9', '2026-10-06 10:00:00', 25),                    // paid after the statistics day: in no figure of the 4th
        order('o12', '', '2026-10-02 10:00:00', 5),                       // no buyer: counted apart, not a person
    ];
    const afterSales = [refund('o7', '2026-10-04 10:05:00', 60), refund('o8', '2026-10-04 11:00:00', 20), refund('o4', '2026-10-05 09:00:00', 80)];
    const d = derive({ orders, afterSales, dtm: '2026-10-04', days: ['2026-10-01', '2026-10-02', '2026-10-03', '2026-10-04'] });
    assert.deepEqual(d.counts, { orders: 12, paid: 10, unpaidOrNoPaidTime: 1, withoutBuyer: 1, counted: 9, removedAsFullyRefundedEarly: 1, unreadable: {} });
    assert.deepEqual(d.trend, [{ date: '2026-10-01', value: 1 }, { date: '2026-10-02', value: 2 }, { date: '2026-10-03', value: 3 }, { date: '2026-10-04', value: 4 }],
        'u1 is new until the 4th, then not; u4 and u6 join; u7 paid long ago and u5 was removed');
    assert.equal(d.size, 4);
    // people on the 4th: u2 (250), u3 (80), u4 (70), u6 (90); u1 has two days; u7 is out of the year; u5 was removed
    assert.deepEqual([d.pay.people, d.pay.amountCents, d.pay.amount, d.pay.average], [4, 49000, 490, 122.5]);
    // October's first purchases: u1 (100.5 on the 1st), u2 (250), u3 (80), u4 (70), u6 (90); not u7 (first paid in 2025)
    assert.deepEqual([d.monthFirst.month, d.monthFirst.people, d.monthFirst.amountCents, d.monthFirst.amount], ['2026-10', 5, 59050, 590.5]);
    assert.deepEqual(d.unverified, { partialRefundOnPaymentDay: 1, shippingFeeOrders: 1, presaleOrders: 1, depositOrders: 0, zeroPaidOrders: 0, buyersWithMoreThanOnePaymentDay: 1 });
    assert.deepEqual(d.boundaries.removedLagMinutes, { n: 1, min: 5, max: 5 });
    assert.equal(d.boundaries.keptRefundedOrders.n, 2, 'o8 (partial) and o4 (a day later)');
    // o11 is after the 4th: u9's first purchase is in no figure of the 4th (the month's people stay 5)
    assert.ok(d.boundaries.keptRefundedOrders.shortestLagHours > 0.9 && d.boundaries.keptRefundedOrders.shortestLagHours < 1.1, 'o8 was refunded an hour after the payment');
});

test('derive: the people with more than one payment day are counted inside the year only — the first day of it is in, the day before it is out, a day after the statistics day is out', () => {
    const orders = [
        order('a1', 'a', '2026-10-04 10:00:00', 10), order('a2', 'a', '2025-10-04 10:00:00', 10),     // 365 days before: outside the year -> one day
        order('b1', 'b', '2026-10-04 10:00:00', 10), order('b2', 'b', '2025-10-05 10:00:00', 10),     // 364 days before: the first day of the year -> two days
        order('c1', 'c', '2026-10-04 10:00:00', 10), order('c2', 'c', '2026-10-06 10:00:00', 10),     // after the day -> one day
        order('d1', 'd', '2026-10-04 10:00:00', 10), order('d2', 'd', '2026-10-04 20:00:00', 10),     // the same day twice -> one day
    ];
    const d = derive({ orders, afterSales: [], dtm: '2026-10-04', days: ['2026-10-04'] });
    assert.equal(d.unverified.buyersWithMoreThanOnePaymentDay, 1, 'only b');
    assert.equal(d.size, 3, 'a, c and d are new on the 4th; b is not');
});

test('derive: the kinds the rules have not been tested against are each counted by their own mark', () => {
    const orders = [
        order('s1', 'u1', '2026-10-01 10:00:00', 10, { shippingFee: 0.01 }),                 // a shipping fee of one cent
        order('z1', 'u2', '2026-10-01 10:00:00', 15, { paid: 0 }),                           // nothing paid by the buyer, the platform paid
        order('r1', 'u3', '2026-10-01 10:00:00', 20, { totalDepositAmount: 0.01 }),         // a deposit of one cent: a presale
        order('r2', 'u4', '2026-10-01 10:00:00', 20, { presaleType: 2 }),                   // a presale by its type
        order('n1', 'u5', '2026-10-01 10:00:00', 20),                                        // none of these
    ];
    const d = derive({ orders, afterSales: [], dtm: '2026-10-01', days: ['2026-10-01'] });
    assert.deepEqual(d.unverified, { partialRefundOnPaymentDay: 0, shippingFeeOrders: 1, presaleOrders: 2, depositOrders: 1, zeroPaidOrders: 1, buyersWithMoreThanOnePaymentDay: 0 }, 'a deposit is a presale of its own kind; a presale type without a deposit is not one');
    assert.equal(d.size, 5);
});

test('derive: the lag of a refunded order that was kept is from the refund time — zero is a lag, a refund dated before the payment is not', () => {
    const orders = [order('k1', 'u1', '2026-10-01 10:00:00', 100), order('k2', 'u2', '2026-10-01 10:00:00', 100), order('k3', 'u3', '2026-10-01 10:00:00', 100)];
    const afterSales = [refund('k1', '2026-10-01 10:00:00', 10), refund('k2', '2026-10-03 10:00:00', 10), refund('k3', '2026-10-01 09:00:00', 10)];
    const d = derive({ orders, afterSales, dtm: '2026-10-03', days: ['2026-10-03'] });
    assert.deepEqual(d.boundaries.keptRefundedOrders, { n: 3, shortestLagHours: 0 });
    const without = derive({ orders: orders.slice(1), afterSales: afterSales.slice(1), dtm: '2026-10-03', days: ['2026-10-03'] });
    assert.deepEqual(without.boundaries.keptRefundedOrders, { n: 2, shortestLagHours: 48 }, 'k3 (refunded an hour before it was paid) has no lag; k2 is two days');
    assert.deepEqual(without.boundaries.removedLagMinutes, { n: 0, min: null, max: null });
});

test('platformFigures: the 新客 type\'s cards by title, the month\'s long-term value by its names, and null for what is not there', () => {
    const detail = {
        trend: [{ date: '2026-10-03', value: 4 }, { date: '2026-10-04', value: 'x' }, { date: 7, value: 1 }],
        pays: [{ title: '年支付金额', value: 2611 }, { title: '年支付人数', value: 17 }, { title: '新客客单', value: 153 }, { title: '平均复购频次', value: 1 }],
        ltv: [{ month: '2026-09', people: { values: { 当月首购新客数: 1 } }, money: { values: { 新客首购金额: 5 } } }, { month: '2026-10', people: { values: { 当月首购新客数: 6, 新客180天复购数: 0 } }, money: { values: { 新客首购金额: 812.4 } } }],
    };
    const p = platformFigures({ detail, overview: { value: 17 }, dtm: '2026-10-04' });
    assert.deepEqual(p.trend, [{ date: '2026-10-03', value: 4 }]);
    assert.deepEqual([p.size, p.payPeople, p.payAmount, p.average, p.monthFirst], [17, 17, 2611, 153, { people: 6, amount: 812.4 }]);
    // a number that is not finite is not a figure
    const odd = platformFigures({ detail: { trend: [{ date: '2026-10-03', value: Number.NaN }, { date: '2026-10-04', value: Number.POSITIVE_INFINITY }], pays: [{ title: '年支付人数', value: Number.NaN }, { title: '年支付金额', value: '12' }] }, overview: { value: Number.NaN }, dtm: '2026-10-04' });
    assert.deepEqual([odd.trend, odd.size, odd.payPeople, odd.payAmount], [[], null, null, null]);
    const none = platformFigures({ detail: { trend: [], pays: [], ltv: null }, overview: null, dtm: '2026-10-04' });
    assert.deepEqual([none.trend, none.size, none.payPeople, none.payAmount, none.average, none.monthFirst], [[], null, null, null, null, null]);
});

test('compare: each figure is held to the derived one — equal, or the whole number the card shows; a different trend day is listed (at most ten); a figure the platform did not give is not compared', () => {
    const derived = {
        trend: [{ date: 'd1', value: 1 }, { date: 'd2', value: 2 }, { date: 'd3', value: 3 }], size: 3,
        pay: { people: 3, amount: 490.4, average: 163.6 }, monthFirst: { month: '2026-10', people: 2, amount: 330.5 },
    };
    const good = compare({ derived, platform: { trend: [{ date: 'd1', value: 1 }, { date: 'd2', value: 2 }, { date: 'd3', value: 3 }], size: 3, payPeople: 3, payAmount: 490, average: 163, monthFirst: { people: 2, amount: 331 } } });
    assert.deepEqual([good.checked, good.agree, good.unexplained], [7, 7, []]);
    assert.equal(good.checks.find((c) => c.name.startsWith('新客客单')).roundedHow, 'floor');
    const bad = compare({ derived, platform: { trend: [{ date: 'd1', value: 1 }, { date: 'd2', value: 9 }, { date: 'd3', value: 3 }], size: 4, payPeople: 3, payAmount: 500, average: 170, monthFirst: { people: 2, amount: null } } });
    assert.deepEqual(bad.unexplained, ['trend (人数, day by day)', '新客 size on the statistics day', '年支付金额 (元)', '新客客单 (元)']);
    assert.deepEqual(bad.checks[0].differing, [{ date: 'd2', platform: 9, derived: 2 }]);
    assert.equal(bad.checks.some((c) => c.name.includes('新客首购金额')), false, 'the platform gave no amount: not compared');
    const many = compare({ derived: { ...derived, trend: Array.from({ length: 15 }, (_, i) => ({ date: `d${i}`, value: i })) }, platform: { trend: Array.from({ length: 15 }, (_, i) => ({ date: `d${i}`, value: i + 1 })), size: null, payPeople: null, payAmount: null, average: null, monthFirst: null } });
    assert.deepEqual([many.checks[0].differing.length, many.checks[0].checked, many.checks[0].agreeing], [10, 15, 0]);
    // an amount with cents is held to the cent; a whole number only after rounding, and never when it is a cent or more away
    const cents = { ...derived, pay: { people: 3, amount: 190.5, average: 63.5 }, monthFirst: { month: '2026-10', people: 2, amount: 330.55 } };
    const exact = compare({ derived: cents, platform: { trend: [], size: null, payPeople: null, payAmount: 190.5, average: null, monthFirst: { people: null, amount: 330.55 } } });
    assert.deepEqual(exact.checks.filter((c) => c.name !== 'trend (人数, day by day)').map((c) => c.agree), [true, true]);
    const off = compare({ derived: cents, platform: { trend: [], size: null, payPeople: null, payAmount: 190.49, average: null, monthFirst: { people: null, amount: 330.54 } } });
    assert.deepEqual(off.checks.filter((c) => c.name !== 'trend (人数, day by day)').map((c) => c.agree), [false, false]);
    const empty = compare({ derived, platform: { trend: [], size: null, payPeople: null, payAmount: null, average: null, monthFirst: null } });
    assert.deepEqual([empty.checked, empty.agree], [1, 0], 'no day to compare is not an agreement');
});

test('boundaryTable: the same inputs under both boundaries; they differ only when an order is refunded in full across midnight or later the same day than 30 minutes', () => {
    const orders = [order('a', 'u1', '2026-10-01 23:50:00', 100), order('b', 'u2', '2026-10-02 10:00:00', 100)];
    const afterSales = [refund('a', '2026-10-02 00:10:00', 100)];
    const platformDay = { trend: [{ date: '2026-10-02', value: 2 }], size: 2, payPeople: null, payAmount: null, average: null, monthFirst: null };   // the order was NOT removed on the platform
    const table = boundaryTable({ orders, afterSales, dtm: '2026-10-02', days: ['2026-10-02'], platform: platformDay });
    assert.deepEqual(table.map((t) => [t.boundary, t.removed, t.agree, t.checked]), [['sameBeijingDay', 0, 2, 2], ['within30Minutes', 1, 0, 2]]);
});

test('boundaryNote: the same orders removed cannot be told apart; different orders with the same figures cannot either; otherwise the boundary that agrees with more is named', () => {
    const row = (boundary, removed, agree, checked = 7) => ({ boundary, removed, agree, checked });
    assert.match(boundaryNote([row('sameBeijingDay', 1, 7), row('within30Minutes', 1, 7)]), /^both boundaries remove the same orders on this data: they cannot be told apart here$/);
    assert.match(boundaryNote([row('sameBeijingDay', 0, 7), row('within30Minutes', 1, 7)]), /^the boundaries remove different orders, but every figure compared comes out the same either way: they cannot be told apart here$/);
    assert.equal(boundaryNote([row('sameBeijingDay', 0, 7), row('within30Minutes', 1, 5)]), 'the boundaries remove different orders and the figures differ: sameBeijingDay agrees with more of the platform\'s figures (7 of 7)');
    assert.equal(boundaryNote([row('sameBeijingDay', 0, 4), row('within30Minutes', 1, 6)]), 'the boundaries remove different orders and the figures differ: within30Minutes agrees with more of the platform\'s figures (6 of 7)');
    // the same figures but a different number removed is not "the same orders": equal removed counts are what the first line asks
    assert.match(boundaryNote([row('a', 2, 3), row('b', 2, 3)]), /same orders/);
});

test('windows: the days from..to in spans of 180, oldest first, without overlap or gap; the lookback covers the year, the trend and a presale margin', () => {
    const w = windows('2025-09-01', '2026-10-14');
    assert.equal(w[0].start, '2025-09-01');
    assert.equal(w.at(-1).end, '2026-10-14');
    for (let i = 1; i < w.length; i += 1) assert.equal(Date.parse(w[i].start) - Date.parse(w[i - 1].end), 86_400_000, 'the next window starts the day after the last ends');
    assert.deepEqual(windows('2026-10-01', '2026-10-01'), [{ start: '2026-10-01', end: '2026-10-01' }]);
    // the last window ends on the last day, however it falls against the span — and neighbours never share a day
    const range = (to) => windows('2026-01-01', to, 4).map((x) => [x.start, x.end]);
    assert.deepEqual(range('2026-01-04'), [['2026-01-01', '2026-01-04']]);
    assert.deepEqual(range('2026-01-05'), [['2026-01-01', '2026-01-04'], ['2026-01-05', '2026-01-05']]);
    assert.deepEqual(range('2026-01-06'), [['2026-01-01', '2026-01-04'], ['2026-01-05', '2026-01-06']]);
    assert.deepEqual(range('2026-01-10'), [['2026-01-01', '2026-01-04'], ['2026-01-05', '2026-01-08'], ['2026-01-09', '2026-01-10']]);
    assert.equal(WINDOW_DAYS, 180);
    assert.ok(LOOKBACK_DAYS >= 365 + 30, 'the year the definition looks at, for the oldest day of the trend');
    assert.equal(RECONCILE_RULES.length, 5);
});
