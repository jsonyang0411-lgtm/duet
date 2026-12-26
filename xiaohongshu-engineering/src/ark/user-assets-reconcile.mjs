// `user-assets --reconcile`: the 用户资产 「新客」 numbers recomputed from the shop's own orders and after-sales, and held against what the platform answered. Pure: no request here
// (src/commands/user-assets-reconcile.mjs reads the orders and the after-sales); nothing of a buyer is kept — a buyer id is used in memory to count distinct people and is never
// returned, and only counts and amounts leave.
//
// THE RULES ARE AN INFERENCE, not the platform's statement (VALIDATION F12, from one small account; F54: they predicted every figure below on a later, larger set of orders):
//   1. a person is the order's buyer userId; an order counts at the payment time (paidAt, Beijing time);
//   2. the amount is actualSellerReceiveAmount (what the buyer paid plus the platform's subsidy, 元), not actualPaid;
//   3. an order refunded IN FULL ON THE DAY IT WAS PAID is left out whole (not netted); a refund after that day does not reduce it;
//   4. 新客 on a day D = a person with exactly ONE distinct payment day in the 365 days ending on D (近365天购买天数 = 1);
//   5. the card 年支付人数 is the 新客 of the statistics day, 年支付金额 their counted amounts, 新客客单 the amount per person (a whole number), and a month's 首购 are the people whose
//      first counted payment day is in that month, with the amount they paid on that first day.
// What this data cannot tell apart or has not shown is counted in `unverified` — it is why a disagreement is reported as `unexplained`, never as a failure.

import { beijingTimeMs } from '../dates.mjs';

const DAY_MS = 86_400_000;

/** The Beijing calendar day (YYYY-MM-DD) of an instant. */
export const beijingDay = (ms) => new Date(ms + 8 * 3_600_000).toISOString().slice(0, 10);
const cents = (v) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v * 100) : null);
const shiftDay = (day, n) => beijingDay(Date.parse(`${day}T00:00:00+08:00`) + n * DAY_MS);

/** The boundaries tried for "refunded in full on the day it was paid": the Beijing day, or within 30 minutes (the platform's own bucket). */
export const BOUNDARIES = Object.freeze({
    sameBeijingDay: { label: 'refunded in full on the Beijing day of the payment', removed: (paidMs, okMs) => beijingDay(okMs) === beijingDay(paidMs) },
    within30Minutes: { label: 'refunded in full within 30 minutes of the payment', removed: (paidMs, okMs) => okMs >= paidMs && okMs - paidMs <= 30 * 60_000 },
});

/** The order fields the rules read as numbers; one that is not a number is counted in `unreadable` (the figures are then not to be trusted), never read as 0. */
export const NUMERIC_FIELDS = Object.freeze(['actualPaid', 'actualSellerReceiveAmount', 'shippingFee', 'presaleType', 'totalDepositAmount']);

/**
 * The orders reduced to what is counted (a buyer id stays in memory). A row without a paid time is not a payment (an order not yet paid); a paid time that is text but not a time,
 * a row without a buyer and a number field that is not a number are counted apart (`unreadable`, `noBuyer`) — the derivation does not guess them.
 */
export function paymentsOf(orders) {
    const out = [];
    let unpaid = 0;
    let noBuyer = 0;
    const unreadable = Object.fromEntries(['paidAt', ...NUMERIC_FIELDS].map((k) => [k, 0]));
    for (const o of Array.isArray(orders) ? orders : []) {
        const paidMs = beijingTimeMs(o?.paidAt);
        if (paidMs === null) {
            // no time at all is an order that was not paid; anything else we cannot read as a time is not "unpaid", it is unknown
            if (o?.paidAt !== undefined && o?.paidAt !== null && o?.paidAt !== '') unreadable.paidAt += 1;
            unpaid += 1;
            continue;
        }
        if (typeof o.userId !== 'string' || o.userId === '') { noBuyer += 1; continue; }
        for (const k of NUMERIC_FIELDS) if (cents(o[k]) === null) unreadable[k] += 1;
        // a figure that cannot be read stays null: it is not made 0 (it is counted in `unreadable`, and the run says the comparison is not reliable)
        const deposit = cents(o.totalDepositAmount);
        out.push({
            packageId: String(o.packageId), user: o.userId, paidMs, paidDay: beijingDay(paidMs),
            paid: cents(o.actualPaid), amount: cents(o.actualSellerReceiveAmount), shippingFee: cents(o.shippingFee),
            presale: (typeof o.presaleType === 'number' && o.presaleType !== 0) || (deposit !== null && deposit > 0),
            deposit: deposit !== null && deposit > 0,
        });
    }
    return { payments: out, unpaid, noBuyer, unreadable: Object.fromEntries(Object.entries(unreadable).filter(([, n]) => n > 0)) };
}

/** package id → the refunds that succeeded: { okMs, fee (cents) }. */
export function refundsOf(afterSales) {
    const by = new Map();
    for (const a of Array.isArray(afterSales) ? afterSales : []) {
        if (typeof a?.package_id !== 'string' || !(a.refund_ok_time > 0)) continue;
        const fee = cents(a.refund_fee);
        if (fee === null || fee <= 0) continue;
        const list = by.get(a.package_id) ?? [];
        list.push({ okMs: a.refund_ok_time, fee });
        by.set(a.package_id, list);
    }
    return by;
}

/**
 * Which payments are counted under a boundary, and what could not be decided: a payment fully refunded under the boundary is removed whole.
 * @returns {{ counted: object[], removed: object[], partial: number }} partial = payments with a refund on the day of payment that is less than the payment (the rule does not say what to do)
 */
export function classify(payments, refunds, boundary = 'sameBeijingDay') {
    const rule = BOUNDARIES[boundary];
    if (!rule) throw new Error(`unknown boundary ${boundary}`);
    const counted = [];
    const removed = [];
    let partial = 0;
    for (const p of payments) {
        const same = (refunds.get(p.packageId) ?? []).filter((r) => beijingDay(r.okMs) === p.paidDay);
        const early = (refunds.get(p.packageId) ?? []).filter((r) => rule.removed(p.paidMs, r.okMs));
        const fee = early.reduce((a, r) => a + r.fee, 0);
        const full = p.paid !== null && p.paid > 0 && fee >= p.paid;
        if (full) { removed.push({ ...p, lagMs: Math.min(...early.map((r) => r.okMs)) - p.paidMs }); continue; }
        if (same.length > 0 || early.length > 0) partial += 1;
        counted.push(p);
    }
    return { counted, removed, partial };
}

/** The people with exactly one counted payment day in the 365 days ending on `day`, with their counted payments. */
export function newCustomersOn(counted, day) {
    const from = shiftDay(day, -364);
    const by = new Map();
    for (const p of counted) {
        if (p.amount === null || p.paidDay > day || p.paidDay < from) continue;
        const e = by.get(p.user) ?? { days: new Set(), payments: [] };
        e.days.add(p.paidDay);
        e.payments.push(p);
        by.set(p.user, e);
    }
    return [...by.values()].filter((e) => e.days.size === 1);
}

/**
 * Derive the 新客 figures of the days asked for.
 * @param {object} p
 * @param {object[]} p.orders      order rows (buyer userId, paidAt, actualPaid, actualSellerReceiveAmount, packageId, shippingFee, presaleType, totalDepositAmount)
 * @param {object[]} p.afterSales  after-sales list rows (package_id, refund_ok_time in ms, refund_fee in 元)
 * @param {string} p.dtm           the statistics day, YYYY-MM-DD
 * @param {string[]} p.days        the trend's days
 * @param {string} [p.boundary]
 */
export function derive({ orders, afterSales, dtm, days, boundary = 'sameBeijingDay' }) {
    const { payments, unpaid, noBuyer, unreadable } = paymentsOf(orders);
    const refunds = refundsOf(afterSales);
    const { counted, removed, partial } = classify(payments, refunds, boundary);
    const trend = days.map((date) => ({ date, value: newCustomersOn(counted, date).length }));
    const atDtm = newCustomersOn(counted, dtm);
    const amount = atDtm.reduce((a, e) => a + e.payments.reduce((b, p) => b + p.amount, 0), 0);
    const month = dtm.slice(0, 7);
    // a month's first purchases: the people whose first counted payment day (up to the statistics day) is in that month, with what they paid on that day
    const first = new Map();
    for (const p of counted) {
        if (p.amount === null || p.paidDay > dtm) continue;
        const f = first.get(p.user);
        if (!f || p.paidDay < f.day) first.set(p.user, { day: p.paidDay, amount: p.amount });
        else if (p.paidDay === f.day) f.amount += p.amount;
    }
    const firsts = [...first.values()].filter((f) => f.day.startsWith(month));
    const days365 = new Map();
    for (const p of counted) if (p.paidDay <= dtm && p.paidDay >= shiftDay(dtm, -364)) (days365.get(p.user) ?? days365.set(p.user, new Set()).get(p.user)).add(p.paidDay);
    const lags = removed.map((r) => r.lagMs / 60_000);
    const keptRefunded = counted.filter((p) => (refunds.get(p.packageId) ?? []).length > 0);
    const keptLagHours = keptRefunded.map((p) => Math.min(...refunds.get(p.packageId).map((r) => r.okMs)) - p.paidMs).filter((x) => x >= 0).map((x) => x / 3_600_000);
    return {
        boundary,
        counts: { orders: payments.length + unpaid + noBuyer, paid: payments.length, unpaidOrNoPaidTime: unpaid, withoutBuyer: noBuyer, counted: counted.length, removedAsFullyRefundedEarly: removed.length, unreadable },
        trend,
        size: atDtm.length,
        pay: { people: atDtm.length, amountCents: amount, amount: amount / 100, average: atDtm.length ? amount / 100 / atDtm.length : null },
        monthFirst: { month, people: firsts.length, amountCents: firsts.reduce((a, f) => a + f.amount, 0), amount: firsts.reduce((a, f) => a + f.amount, 0) / 100 },
        unverified: {
            partialRefundOnPaymentDay: partial,
            shippingFeeOrders: counted.filter((p) => p.shippingFee !== null && p.shippingFee > 0).length,
            presaleOrders: counted.filter((p) => p.presale).length,
            // a presale paid in full when it is ordered has been seen to agree; the kind with a deposit and a balance payment, whose payment time is another question, has not
            depositOrders: counted.filter((p) => p.deposit).length,
            zeroPaidOrders: payments.filter((p) => p.paid === 0).length,
            buyersWithMoreThanOnePaymentDay: [...days365.values()].filter((s) => s.size > 1).length,
        },
        boundaries: {
            removedLagMinutes: { n: lags.length, min: lags.length ? Math.min(...lags) : null, max: lags.length ? Math.max(...lags) : null },
            keptRefundedOrders: { n: keptRefunded.length, shortestLagHours: keptLagHours.length ? Math.min(...keptLagHours) : null },
        },
    };
}

const CARD = { people: /支付人数/, amount: /支付金额/, average: /客单/ };

/** The platform's figures of the 新客 type, out of the user-assets detail and overview. Null for what is not there. */
export function platformFigures({ detail, overview, dtm }) {
    const card = (re) => detail?.pays?.find((c) => re.test(c.title))?.value;
    const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
    const month = dtm.slice(0, 7);
    const ltv = (detail?.ltv ?? []).find((m) => m.month === month);
    const value = (obj, re) => { const k = Object.keys(obj?.values ?? {}).find((x) => re.test(x)); return k === undefined ? null : num(obj.values[k]); };
    return {
        trend: Array.isArray(detail?.trend) ? detail.trend.filter((t) => typeof t?.date === 'string' && num(t.value) !== null) : [],
        size: num(overview?.value),
        payPeople: num(card(CARD.people)), payAmount: num(card(CARD.amount)), average: num(card(CARD.average)),
        monthFirst: ltv ? { people: value(ltv.people, /首购新客数/), amount: value(ltv.money, /新客首购金额/) } : null,
    };
}

const near = (a, b) => a !== null && b !== null && Math.abs(a - b) < 0.005;

/**
 * Hold the derivation against the platform's figures, one check each. A disagreement is `unexplained` (the rule is an inference), not a failure.
 * @returns {{ checks: object[], checked: number, agree: number, unexplained: string[] }}
 */
export function compare({ derived, platform }) {
    const checks = [];
    const add = (name, platformValue, derivedValue, agree, extra = {}) => checks.push({ name, platform: platformValue, derived: derivedValue, agree, ...extra });
    const byDay = new Map(derived.trend.map((t) => [t.date, t.value]));
    const trendRows = platform.trend.filter((t) => byDay.has(t.date));
    const differing = trendRows.filter((t) => byDay.get(t.date) !== t.value).map((t) => ({ date: t.date, platform: t.value, derived: byDay.get(t.date) }));
    checks.push({ name: 'trend (人数, day by day)', platform: `${trendRows.length} days`, derived: `${trendRows.length} days`, agree: trendRows.length > 0 && differing.length === 0, checked: trendRows.length, agreeing: trendRows.length - differing.length, differing: differing.slice(0, 10) });
    if (platform.size !== null) add('新客 size on the statistics day', platform.size, derived.size, platform.size === derived.size);
    if (platform.payPeople !== null) add('年支付人数', platform.payPeople, derived.pay.people, platform.payPeople === derived.pay.people);
    if (platform.payAmount !== null) add('年支付金额 (元)', platform.payAmount, derived.pay.amount, near(platform.payAmount, derived.pay.amount) || Math.round(derived.pay.amount) === platform.payAmount, { note: 'the card is a whole number: the derived amount to the cent is compared after rounding' });
    if (platform.average !== null) {
        const avg = derived.pay.average;
        add('新客客单 (元)', platform.average, avg, avg !== null && (Math.floor(avg) === platform.average || Math.round(avg) === platform.average), {
            roundedHow: avg === null ? null : (Math.floor(avg) === Math.round(avg) ? 'floor and round give the same whole number' : (Math.floor(avg) === platform.average ? 'floor' : 'round')),
        });
    }
    if (platform.monthFirst) {
        if (platform.monthFirst.people !== null) add(`${derived.monthFirst.month} 当月首购新客数`, platform.monthFirst.people, derived.monthFirst.people, platform.monthFirst.people === derived.monthFirst.people);
        if (platform.monthFirst.amount !== null) add(`${derived.monthFirst.month} 新客首购金额 (元)`, platform.monthFirst.amount, derived.monthFirst.amount, near(platform.monthFirst.amount, derived.monthFirst.amount) || Math.round(derived.monthFirst.amount) === platform.monthFirst.amount);
    }
    return { checks, checked: checks.length, agree: checks.filter((c) => c.agree).length, unexplained: checks.filter((c) => !c.agree).map((c) => c.name) };
}

/** Both boundaries run on the same inputs: do they differ on this data (then the platform's figures say which one it is) or not (then they cannot be told apart here)? */
export function boundaryTable({ orders, afterSales, dtm, days, platform }) {
    return Object.keys(BOUNDARIES).map((boundary) => {
        const d = derive({ orders, afterSales, dtm, days, boundary });
        const c = compare({ derived: d, platform });
        return { boundary, label: BOUNDARIES[boundary].label, removed: d.counts.removedAsFullyRefundedEarly, checked: c.checked, agree: c.agree, unexplained: c.unexplained };
    });
}

/**
 * What the boundary table says: whether the two readings of "refunded in full on the day" can be told apart on this data, and if they can, which one agrees with more of the
 * platform's figures. Orders removed by one reading and not the other are what separates them; if no compared figure moves, nothing here tells them apart.
 */
export function boundaryNote(table) {
    const first = table[0];
    if (table.every((b) => b.removed === first.removed)) return 'both boundaries remove the same orders on this data: they cannot be told apart here';
    if (table.every((b) => b.agree === first.agree)) return 'the boundaries remove different orders, but every figure compared comes out the same either way: they cannot be told apart here';
    const best = table.reduce((a, b) => (b.agree > a.agree ? b : a));
    return `the boundaries remove different orders and the figures differ: ${best.boundary} agrees with more of the platform's figures (${best.agree} of ${best.checked})`;
}

/** What the result says about the rules, once. */
export const RECONCILE_RULES = Object.freeze([
    'a person is the order\'s buyer userId (never output); an order counts at its payment time (paidAt, Beijing time)',
    'the amount is actualSellerReceiveAmount (元: the buyer\'s payment plus the platform\'s subsidy), not actualPaid',
    'an order refunded in full on the day it was paid is left out whole (not netted); a refund on a later day does not reduce it',
    '新客 on a day = a person with exactly one distinct payment day in the 365 days ending on that day',
    '年支付人数 = the 新客 of the statistics day; 年支付金额 = their counted amounts; 新客客单 = amount per person as a whole number; a month\'s 首购 = the people whose first counted payment day is in it, with what they paid that day',
]);
