import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as uni from '../src/commands/qianchuan/uni-campaigns.mjs';
import { VIEWS, uniBody } from '../src/commands/qianchuan/uni-campaigns.mjs';
import { metricToken, planRow } from '../src/commands/qianchuan/common.mjs';
import { beijingDate } from '../src/read.mjs';
import { fingerprint } from '../tools/acceptance-qc-run1.mjs';
import { fakeFetch, run as runHttp, sessionAt } from './http-helpers.mjs';
import { AAVID, pageFactory, runCommand } from './qianchuan-write-helpers.mjs';

// `qianchuan uni-campaigns`, what each plan spent and returned (QC-02): every row carries `stats`, the plan table's figures from the
// list-required answer's adStatsMap. The shapes are the captured ones (adStatsMap: { <plan id>: { metrics: { <camelCase metric>:
// { value, controlType, valueStr } } } }, qianchuan/uni-prom-click.json, 2026-09-28; shapes only — no value of that capture was read), every
// figure here is made up, each metric with its own so that a mix-up between metrics shows.

const REQUIRED = '/ad/api/pmc/v1/uni-promotion/ad/list-required';
const OPTIONAL = '/ad/api/pmc/v1/uni-promotion/ad/list-optional';
const ONE = ['--view', 'product', '--bid', 'custom'];
const PRODUCT = VIEWS.product.metrics;
const SHOP = VIEWS.shop.metrics;

// The request's metric lists, pinned as they were before the figures were read: the figures follow the request, the request does not follow them.
const PRODUCT_PINNED = [
    'stat_cost_for_roi2', 'stat_cost_for_roi2_primary', 'total_pay_order_count_for_roi2', 'total_pay_order_count_for_roi2_primary',
    'total_pay_order_gmv_include_coupon_for_roi2', 'total_pay_order_gmv_include_coupon_for_roi2_primary',
    'total_prepay_and_pay_order_roi2', 'total_prepay_and_pay_order_roi2_primary', 'total_cost_per_pay_order_for_roi2',
    'total_cost_per_pay_order_for_roi2_primary', 'total_ecom_platform_subsidy_amount_for_roi2',
    'total_ecom_platform_subsidy_amount_for_roi2_primary', 'stat_cost_for_overall_roi2', 'stat_cost_for_overall_roi2_primary',
    'total_prepay_and_pay_settle_overall_roi2_1h', 'total_prepay_and_pay_settle_overall_roi2_1h_primary',
    'total_cost_per_pay_order_settle_for_overall_roi2_1h', 'total_cost_per_pay_order_settle_for_overall_roi2_1h_primary',
    'shop_estimated_comission_cost', 'shop_estimated_comission_cost_primary', 'total_prepay_and_pay_settle_roi2_1h',
    'total_prepay_and_pay_settle_roi2_1h_primary', 'total_order_settle_amount_for_roi2_1h',
    'total_order_settle_amount_for_roi2_1h_primary', 'total_order_settle_amount_rate_for_roi2_1h',
    'total_order_settle_amount_rate_for_roi2_1h_primary', 'total_refund_order_gmv_for_roi2_1h_rate',
    'total_refund_order_gmv_for_roi2_1h_rate_primary',
];
const SHOP_PINNED = [
    'total_pay_order_count_for_roi2', 'total_pay_order_gmv_include_coupon_for_roi2', 'total_pay_order_gmv_for_roi2',
    'total_pay_order_coupon_amount_for_roi2', 'total_ecom_platform_subsidy_amount_for_roi2',
    'total_unfinished_estimate_order_gmv_for_roi2', 'stat_cost_for_roi2', 'total_prepay_and_pay_order_roi2',
    'total_cost_per_pay_order_for_roi2', 'total_prepay_and_pay_settle_roi2_1h', 'total_order_settle_amount_for_roi2_1h',
    'total_order_settle_amount_rate_for_roi2_1h', 'total_refund_order_gmv_for_roi2_1h_rate', 'stat_cost_for_overall_roi2',
    'total_prepay_and_pay_settle_overall_roi2_1h', 'total_cost_per_pay_order_settle_for_overall_roi2_1h',
];

/** The platform's spelling of a metric in the answer: snake_case -> camelCase, a capital after every run of digits (…roi2_1h -> …Roi21H). */
const camel = (name) => name.match(/[a-z]+|\d+/g).map((w, i) => (i === 0 ? w : w[0].toUpperCase() + w.slice(1))).join('');
/** Metric number i of a list gets figure number i (value 1000 + i, text "s<i>", controlType 1). */
const cellOf = (i) => ({ value: 1000 + i, controlType: 1, valueStr: `s${i}` });
const metricsOf = (names, key = camel) => Object.fromEntries(names.map((n, i) => [key(n), cellOf(i)]));
const wanted = (names) => Object.fromEntries(names.map((n, i) => [n, { value: 1000 + i, valueStr: `s${i}`, controlType: 1 }]));

const ad = (id, over = {}) => ({
    id, name: `plan ${id}`, marGoal: 1, smartBidType: 0, budget: '1230000', budgetMode: 0, ecpRoi2Goal: 2, externalActionName: 'x',
    adOptType: 0, adDeliveryType: 0, adDeliveryName: '投放中', frozenReasonType: 0, operation: { optStatusOperation: { editable: true, code: 0, msg: '' } },
    createTime: '1700000', modifyTime: '1700001', ...over,
});
/** A list-required / list-optional answer. `noStats` leaves the adStatsMap key out altogether. */
const answer = (ads, { stats = {}, noStats = false, goods = {}, total = ads.length, sessionId = 'sess-1', page = 1, moduleErrors = {} } = {}) => ({
    status_code: 0, message: 'success',
    data: {
        adInfos: ads, ...(noStats ? {} : { adStatsMap: stats }), adGoodsMap: goods, moduleErrors, sessionId,
        pagination: { page, pageSize: 20, totalNum: String(total) },
    },
});
const viewKey = (body) => `${body.uniPromShopView}/${body.smartBidType}`;
/** The stand-in platform: `lists['<uniPromShopView>/<smartBidType>']` is an answer, or a function of the request body; any other view is an empty page. */
const platform = (lists = {}, { optional = null } = {}) => ({ url, body }) => {
    if (url.pathname === REQUIRED) {
        const l = lists[viewKey(body)];
        return typeof l === 'function' ? l(body) : (l ?? answer([]));
    }
    if (url.pathname === OPTIONAL) return optional === null ? answer([]) : optional(body);
    return { status_code: 999, message: `unexpected ${url.pathname}` };
};

async function go(argv, handler) {
    const factory = pageFactory(handler);
    const r = await runCommand(argv, uni, 'uni-campaigns', factory);
    assert.equal(factory.closed, factory.made, 'every transport that was made was closed');
    return { ...r, factory };
}
const requiredBodies = (r) => r.factory.sent.filter((s) => s.path === REQUIRED).map((s) => JSON.parse(s.body));
const firstListing = (r) => r.json().listings[0];

test('the fixture tells its metrics apart (each gets its own figure; the two spellings of the 1h metrics differ only in their last letter)', () => {
    assert.equal(new Set(PRODUCT.map((_, i) => cellOf(i).value)).size, PRODUCT.length);
    assert.equal(camel('total_prepay_and_pay_settle_roi2_1h'), 'totalPrepayAndPaySettleRoi21H');
    assert.equal(camel('stat_cost_for_roi2_primary'), 'statCostForRoi2Primary');
    assert.equal(camel('stat_cost_for_roi2'), 'statCostForRoi2');
});

test('the request is the one it was before the figures were read: the same body for every view, the same metric lists (28 for 商品自选, 16 for 全店托管) in the same order', async () => {
    assert.deepEqual(PRODUCT, PRODUCT_PINNED);
    assert.deepEqual(SHOP, SHOP_PINNED);
    const r = await go(['--start', '2026-09-01', '--end', '2026-09-02', '--page-size', '5'], platform());
    assert.equal(r.code, 0, r.err);
    const bodies = requiredBodies(r);
    assert.equal(bodies.length, 4);
    assert.deepEqual(bodies[0], uniBody({ aavid: AAVID, view: 'product', bid: 'custom', start: '2026-09-01', end: '2026-09-02', page: 1, pageSize: 5 }));
    assert.deepEqual(bodies.map((b) => b.metrics.length), [28, 28, 16, 16]);
    assert.deepEqual(bodies.map((b) => b.dataSetKey), ['product_roi2_promotion', 'product_roi2_promotion', 'site_promotion_allshop_list', 'site_promotion_allshop_list']);
    assert.deepEqual(bodies.map((b) => b.listModules), Array(4).fill([10, 4, 20, 25, 254, 25]), 'module 10 (AdStats) is what makes the platform answer the figures');
    assert.ok(bodies.every((b) => b.start_time === '2026-09-01 00:00:00' && b.end_time === '2026-09-02 23:59:59'));
});

test('every row carries stats: a cell for each metric the request asked for, keyed by the request\'s name, in the request\'s order — and nothing else of the row changed', async () => {
    const stats = { 11: { metrics: metricsOf(PRODUCT) } };
    const r = await go([...ONE, '--no-optional'], platform({ '1/0': answer([ad('11'), ad('12')], { stats, total: 2 }) }));
    assert.equal(r.code, 0, r.err);
    const [full, none] = firstListing(r).rows;
    const asked = requiredBodies(r)[0].metrics;
    assert.equal(asked.length, 28);
    assert.deepEqual(Object.keys(full.stats), asked, 'one key for every metric of the request, in the request\'s order');
    assert.deepEqual(full.stats, wanted(PRODUCT));
    for (const cell of Object.values(full.stats)) assert.deepEqual(Object.keys(cell), ['value', 'valueStr', 'controlType']);
    assert.equal(none.stats, null, 'a plan the map does not mention has no figures — null, not a row of zeros');
    // the columns of the row are planRow's, in planRow's order, and stats comes last
    const { stats: _drop, ...columns } = full;
    assert.deepEqual(columns, planRow({ ...ad('11'), goods: null }, undefined));
    assert.deepEqual(Object.keys(full), [...Object.keys(planRow({ id: 1 })), 'stats']);
    assert.deepEqual(Object.keys(none), Object.keys(full));
    assert.equal(r.json().optional, 'skipped (--no-optional)');
});

test('the 全店托管 view asks for and reads its own 16 metrics (not the 28 of 商品自选)', async () => {
    const stats = { 21: { metrics: metricsOf(SHOP) } };
    const r = await go(['--view', 'shop', '--bid', 'nobid', '--no-optional'], platform({ '2/7': answer([ad('21', { smartBidType: 7 })], { stats }) }));
    assert.equal(r.code, 0, r.err);
    const row = firstListing(r).rows[0];
    assert.deepEqual(Object.keys(row.stats), requiredBodies(r)[0].metrics);
    assert.equal(Object.keys(row.stats).length, 16);
    assert.deepEqual(row.stats, wanted(SHOP));
});

test('the platform\'s figures are passed on as sent: nothing converted, a text stays text, a decimal stays a decimal, a cell with value 0 keeps its 0 (with its controlType 0 and its dash text)', async () => {
    const [m0, m1, m2, m3] = PRODUCT;
    const stats = { 11: { metrics: {
        [camel(m0)]: { value: 123456789, controlType: 1, valueStr: '1,234.57' },
        [camel(m1)]: { value: 2.345, controlType: 1, valueStr: '2.35' },
        [camel(m2)]: { value: '12.50', controlType: 1, valueStr: '12.50' },
        [camel(m3)]: { value: 0, controlType: 0, valueStr: '-' },
    } } };
    const r = await go([...ONE, '--no-optional'], platform({ '1/0': answer([ad('11')], { stats }) }));
    const s = firstListing(r).rows[0].stats;
    assert.deepEqual(s[m0], { value: 123456789, valueStr: '1,234.57', controlType: 1 });
    assert.deepEqual(s[m1], { value: 2.345, valueStr: '2.35', controlType: 1 });
    assert.deepEqual(s[m2], { value: '12.50', valueStr: '12.50', controlType: 1 });
    assert.deepEqual(s[m3], { value: 0, valueStr: '-', controlType: 0 }, 'a cell sent as value 0 / dash / controlType 0 (a made-up one: what the platform sends for a plan without a figure has not been read) is passed on as sent');
});

test('an empty valueStr is kept as the empty text the platform sent, not turned into null (only a missing valueStr is null)', async () => {
    const m0 = PRODUCT[0];
    const r = await go([...ONE, '--no-optional'], platform({ '1/0': answer([ad('11')], { stats: { 11: { metrics: { [camel(m0)]: { value: 3, controlType: 1, valueStr: '' } } } } }) }));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(firstListing(r).rows[0].stats[m0], { value: 3, valueStr: '', controlType: 1 });
});

test('what the answer lacks is null, never a zero: a metric without a cell, a cell without some field, an entry without metrics', async () => {
    const [m0, m1, m2, m3, m4] = PRODUCT;
    const stats = {
        11: { metrics: {
            [camel(m1)]: { valueStr: '7.00' }, // no value, no controlType
            [camel(m2)]: { value: 5 }, // no valueStr
            [camel(m3)]: null, // a null cell
            [camel(m4)]: {}, // an empty cell
        } },
        12: {}, // an entry with no metrics at all
        13: { metrics: null },
    };
    const r = await go([...ONE, '--no-optional'], platform({ '1/0': answer([ad('11'), ad('12'), ad('13')], { stats }) }));
    assert.equal(r.code, 0, r.err);
    const [a, b, c] = firstListing(r).rows;
    assert.equal(a.stats[m0], null, 'no cell for the metric');
    assert.deepEqual(a.stats[m1], { value: null, valueStr: '7.00', controlType: null });
    assert.deepEqual(a.stats[m2], { value: 5, valueStr: null, controlType: null });
    assert.equal(a.stats[m3], null);
    assert.deepEqual(a.stats[m4], { value: null, valueStr: null, controlType: null });
    assert.equal(PRODUCT.slice(5).every((m) => a.stats[m] === null), true);
    for (const row of [b, c]) {
        assert.deepEqual(Object.keys(row.stats), PRODUCT, 'an entry exists, so every metric is listed');
        assert.ok(Object.values(row.stats).every((v) => v === null));
    }
    const text = JSON.stringify([a.stats, b.stats, c.stats]);
    assert.ok(!text.includes('"value":0') && !text.includes('"controlType":0'), 'no zero appears for a figure the platform did not give');
});

test('the answer names a metric in camelCase and the request in snake_case: the digits\' capital letter does not matter, the request\'s own spelling is found too, unknown keys are left alone', async () => {
    const lower = (name) => camel(name).replace(/(\d)H/g, '$1h'); // …Roi21H -> …Roi21h
    assert.equal(lower('total_prepay_and_pay_settle_roi2_1h'), 'totalPrepayAndPaySettleRoi21h');
    const stats = {
        11: { metrics: metricsOf(PRODUCT) },
        12: { metrics: { ...metricsOf(PRODUCT, lower), extraMetricTheRequestNeverAskedFor: { value: 1, controlType: 1, valueStr: 'x' } } },
        13: { metrics: metricsOf(PRODUCT, (n) => n) }, // the request's own spelling
    };
    const r = await go([...ONE, '--no-optional'], platform({ '1/0': answer([ad('11'), ad('12'), ad('13')], { stats }) }));
    assert.equal(r.code, 0, r.err);
    const rows = firstListing(r).rows;
    for (const row of rows) assert.deepEqual(row.stats, wanted(PRODUCT), `plan ${row.id}`);
    assert.ok(PRODUCT.some((n) => /1h/.test(n)) && PRODUCT.some((n) => n.endsWith('_primary')), 'the lists do have digit-letter and _primary names');
});

test('the metrics of one request tell apart under the matching rule (no two share a token), for both views', () => {
    for (const names of [PRODUCT, SHOP]) {
        assert.equal(new Set(names.map(metricToken)).size, names.length);
        assert.equal(new Set(names).size, names.length);
    }
    assert.equal(metricToken('total_prepay_and_pay_settle_roi2_1h'), metricToken('totalPrepayAndPaySettleRoi21H'));
    assert.equal(metricToken('totalPrepayAndPaySettleRoi21H'), metricToken('totalPrepayAndPaySettleRoi21h'));
    assert.notEqual(metricToken('stat_cost_for_roi2'), metricToken('stat_cost_for_roi2_primary'));
});

test('each page reads the figures of its own answer (the map of another page is not consulted); a plan on a page whose map lacks it is null', async () => {
    const lists = {
        '1/0': (body) => (body.page === 1
            ? answer([ad('11'), ad('12')], { total: 3, stats: { 11: { metrics: metricsOf(PRODUCT) }, 13: { metrics: metricsOf(PRODUCT, camel) } } })
            : answer([ad('13')], { total: 3, page: 2, stats: { 12: { metrics: metricsOf(PRODUCT) } } })),
    };
    const r = await go([...ONE, '--no-optional', '--page-size', '2'], platform(lists));
    assert.equal(r.code, 0, r.err);
    const [a, b, c] = firstListing(r).rows;
    assert.deepEqual([a.id, b.id, c.id], ['11', '12', '13']);
    assert.deepEqual(a.stats, wanted(PRODUCT));
    assert.equal(b.stats, null, 'plan 12 is on page 1, whose map has no entry for it');
    assert.equal(c.stats, null, 'plan 13 is on page 2, whose map has no entry for it');
    assert.equal(firstListing(r).complete, true);
});

test('a plan id is looked up as the map\'s own key: an id named like an Object.prototype member finds no entry (null), never a function', async () => {
    const r = await go([...ONE, '--no-optional'], platform({ '1/0': answer([ad('constructor'), ad('11')], { stats: { 11: { metrics: metricsOf(PRODUCT) } } }) }));
    assert.equal(r.code, 0, r.err);
    assert.equal(firstListing(r).rows[0].stats, null);
    assert.deepEqual(firstListing(r).rows[1].stats, wanted(PRODUCT));
});

test('list-optional\'s own adStatsMap is never read: the figures are list-required\'s (and --no-optional changes none of them)', async () => {
    const decoy = { 11: { metrics: Object.fromEntries(PRODUCT.map((n) => [camel(n), { value: 9999, controlType: 1, valueStr: 'decoy' }])) } };
    const lists = { '1/0': answer([ad('11')], { stats: { 11: { metrics: metricsOf(PRODUCT) } } }) };
    const withOptional = await go(ONE, platform(lists, { optional: () => answer([ad('11', { roi2EffectiveDelivery: 1 })], { stats: decoy }) }));
    const without = await go([...ONE, '--no-optional'], platform(lists, { optional: () => answer([ad('11')], { stats: decoy }) }));
    assert.equal(withOptional.code, 0, withOptional.err);
    assert.equal(without.code, 0, without.err);
    assert.ok(withOptional.factory.sent.some((s) => s.path === OPTIONAL), 'list-optional was asked');
    assert.ok(!without.factory.sent.some((s) => s.path === OPTIONAL), 'list-optional was not asked');
    assert.equal(withOptional.out.includes('decoy') || without.out.includes('decoy'), false);
    assert.deepEqual(firstListing(withOptional).rows[0].stats, wanted(PRODUCT));
    assert.deepEqual(firstListing(without).rows[0].stats, firstListing(withOptional).rows[0].stats);
    assert.equal(firstListing(withOptional).rows[0].status.diagnosis, '有效投放中', 'the optional merge still works beside the figures');
});

test('--raw keeps the platform\'s entry of the plan whole (every key, every metric, the platform\'s names); a plan without an entry is null', async () => {
    const entry = { metrics: { ...metricsOf(PRODUCT), someOtherMetric: { value: 1, controlType: 2, valueStr: 'y', comparison: { value: 3 } } }, extra: 'kept' };
    const r = await go([...ONE, '--no-optional', '--raw'], platform({ '1/0': answer([ad('11'), ad('12')], { stats: { 11: entry }, goods: { 11: [{ id: '901' }] } }) }));
    assert.equal(r.code, 0, r.err);
    const [a, b] = firstListing(r).rows;
    assert.deepEqual(a.stats, entry);
    assert.equal(b.stats, null);
    assert.equal(a.budget, '1230000', 'the platform\'s own row beside it');
    assert.deepEqual(a.goods, [{ id: '901' }]);
    assert.equal(r.json().listings[0].statsWindow.start, r.json().window.start);
});

const BROKEN = {
    'adStatsMap is a list': [{ stats: [] }, /"adStatsMap" is a list, not an object/],
    'adStatsMap is text': [{ stats: 'x' }, /"adStatsMap" is text, not an object/],
    'adStatsMap is a number': [{ stats: 5 }, /"adStatsMap" is a number, not an object/],
    'an entry that is text': [{ stats: { 11: 'x' } }, /plan 11: its adStatsMap entry is text, not an object/],
    'an entry that is a number': [{ stats: { 11: 7 } }, /plan 11: its adStatsMap entry is a number, not an object/],
    'an entry that is a list': [{ stats: { 11: [] } }, /plan 11: its adStatsMap entry is a list, not an object/],
    'an entry that is true': [{ stats: { 11: true } }, /plan 11: its adStatsMap entry is a boolean, not an object/],
    'metrics is a list': [{ stats: { 11: { metrics: [] } } }, /plan 11: its adStatsMap entry's "metrics" is a list, not an object/],
    'metrics is text': [{ stats: { 11: { metrics: 'x' } } }, /plan 11: its adStatsMap entry's "metrics" is text, not an object/],
    'metrics is a number': [{ stats: { 11: { metrics: 3 } } }, /plan 11: its adStatsMap entry's "metrics" is a number, not an object/],
    'a cell that is text': [{ stats: { 11: { metrics: { statCostForRoi2: 'x' } } } }, /plan 11: metric statCostForRoi2 is text, not a cell/],
    'a cell that is a number': [{ stats: { 11: { metrics: { statCostForRoi2: 5 } } } }, /plan 11: metric statCostForRoi2 is a number, not a cell/],
    'a cell that is a list': [{ stats: { 11: { metrics: { statCostForRoi2: [] } } } }, /plan 11: metric statCostForRoi2 is a list, not a cell/],
    'a cell that is false': [{ stats: { 11: { metrics: { statCostForRoi2: false } } } }, /plan 11: metric statCostForRoi2 is a boolean, not a cell/],
    'valueStr a number': [{ stats: { 11: { metrics: { statCostForRoi2: { value: 1, valueStr: 12 } } } } }, /plan 11: statCostForRoi2\.valueStr is a number, not text/],
    'valueStr an object': [{ stats: { 11: { metrics: { statCostForRoi2: { valueStr: {} } } } } }, /plan 11: statCostForRoi2\.valueStr is an object, not text/],
    'valueStr a list': [{ stats: { 11: { metrics: { statCostForRoi2: { valueStr: ['1'] } } } } }, /plan 11: statCostForRoi2\.valueStr is a list, not text/],
    'value an object': [{ stats: { 11: { metrics: { statCostForRoi2: { value: {} } } } } }, /plan 11: statCostForRoi2\.value is an object, not a number or text/],
    'value a list': [{ stats: { 11: { metrics: { statCostForRoi2: { value: [1] } } } } }, /plan 11: statCostForRoi2\.value is a list, not a number or text/],
    'value true': [{ stats: { 11: { metrics: { statCostForRoi2: { value: true } } } } }, /plan 11: statCostForRoi2\.value is a boolean, not a number or text/],
    'controlType text': [{ stats: { 11: { metrics: { statCostForRoi2: { controlType: '1' } } } } }, /plan 11: statCostForRoi2\.controlType is text, not a whole number/],
    'controlType a decimal': [{ stats: { 11: { metrics: { statCostForRoi2: { controlType: 1.5 } } } } }, /plan 11: statCostForRoi2\.controlType is a number, not a whole number/],
    'controlType true': [{ stats: { 11: { metrics: { statCostForRoi2: { controlType: true } } } } }, /plan 11: statCostForRoi2\.controlType is a boolean, not a whole number/],
    'controlType an object': [{ stats: { 11: { metrics: { statCostForRoi2: { controlType: {} } } } } }, /plan 11: statCostForRoi2\.controlType is an object, not a whole number/],
    'one metric answered under two keys': [{ stats: { 11: { metrics: { statCostForRoi2: cellOf(1), stat_cost_for_roi2: cellOf(2) } } } }, /plan 11: metric stat_cost_for_roi2 is answered under 2 keys \(statCostForRoi2, stat_cost_for_roi2\)/],
};

for (const raw of [false, true]) {
    test(`an entry, a metrics map, a cell or a cell field of another type is SCHEMA_MISMATCH naming the plan and the field — nothing on stdout${raw ? ' (--raw checks the answer the same way)' : ''}`, async () => {
        for (const [name, [override, message]] of Object.entries(BROKEN)) {
            // plan 12 is fine, plan 11 is the broken one: one bad plan stops the listing
            const stats = Array.isArray(override.stats) || typeof override.stats !== 'object' || override.stats === null
                ? override.stats : { 12: { metrics: metricsOf(PRODUCT) }, ...override.stats };
            const r = await go([...ONE, '--no-optional', ...(raw ? ['--raw'] : [])], platform({ '1/0': answer([ad('12'), ad('11')], { stats }) }));
            assert.equal(r.code, 1, `${name}: ${r.err}`);
            assert.match(r.err, /\[SCHEMA_MISMATCH\]/, name);
            assert.match(r.err, message, name);
            assert.equal(r.out, '', `${name}: nothing was concluded`);
        }
    });
}

// A number in the wrong place can be the account's own spend: the error says what KIND of value it met ("a number"), never the value.
const FIGURE = 8123456;
const LEAKY = {
    'the adStatsMap itself': { stats: FIGURE },
    'an entry': { stats: { 11: FIGURE } },
    'the metrics map': { stats: { 11: { metrics: FIGURE } } },
    'a cell': { stats: { 11: { metrics: { statCostForRoi2: FIGURE } } } },
    'a valueStr': { stats: { 11: { metrics: { statCostForRoi2: { valueStr: FIGURE } } } } },
    'a controlType that is no whole number': { stats: { 11: { metrics: { statCostForRoi2: { controlType: FIGURE + 0.25 } } } } },
};
for (const raw of [false, true]) {
    test(`a figure of the account never reaches the error text: a number in the wrong place is "a number", whatever it is${raw ? ' (--raw)' : ''}`, async () => {
        for (const [where, override] of Object.entries(LEAKY)) {
            const r = await go([...ONE, '--no-optional', ...(raw ? ['--raw'] : [])], platform({ '1/0': answer([ad('11')], override) }));
            assert.equal(r.code, 1, `${where}: ${r.err}`);
            assert.match(r.err, /\[SCHEMA_MISMATCH\].* is a number, not /, where);
            assert.ok(!r.err.includes(String(FIGURE)), `${where}: the figure is not in the message: ${r.err}`);
            assert.equal(r.out, '', where);
        }
    });
}

test('no adStatsMap in the answer (never seen, but possible over HTTP): every plan reads null and the listing says so; an empty page or a null map is the same; the rest of the row is unharmed', async () => {
    const lists = { '1/0': answer([ad('11'), ad('12')], { noStats: true }), '1/7': answer([ad('21', { smartBidType: 7 })], { stats: null }), '2/0': answer([], { noStats: true }) };
    const r = await go(['--no-optional'], platform(lists));
    assert.equal(r.code, 0, r.err);
    const [custom, nobid, shopCustom] = r.json().listings;
    assert.deepEqual(custom.rows.map((x) => x.stats), [null, null]);
    assert.deepEqual(custom.notes, [{ page: 1, statsMissing: 'list-required answered no adStatsMap: every plan of this page has stats null' }]);
    assert.deepEqual(nobid.rows.map((x) => x.stats), [null]);
    assert.equal(nobid.notes?.length, 1, 'a null map is no map');
    assert.equal(shopCustom.notes, undefined, 'a page without plans has nothing to say');
    assert.equal(custom.rows[0].status.switch, 'on');
    assert.equal(r.json().complete, true);
});

test('--raw with no adStatsMap in the answer: stats null, the same note; a plan id the platform sent as a number is found by its text', async () => {
    const lists = { '1/0': answer([ad('11')], { noStats: true }), '1/7': answer([ad(14, { smartBidType: 7 })], { stats: { 14: { metrics: metricsOf(PRODUCT) } } }) };
    const r = await go(['--raw', '--no-optional', '--view', 'product'], platform(lists));
    assert.equal(r.code, 0, r.err);
    const [custom, nobid] = r.json().listings;
    assert.equal(custom.rows[0].stats, null);
    assert.equal(custom.notes[0].statsMissing.startsWith('list-required answered no adStatsMap'), true);
    assert.equal(nobid.rows[0].id, 14, 'the id is the platform\'s own number');
    assert.deepEqual(nobid.rows[0].stats, { metrics: metricsOf(PRODUCT) });
    const projected = await go(['--no-optional', '--view', 'product', '--bid', 'nobid'], platform(lists));
    assert.deepEqual(firstListing(projected).rows[0].stats, wanted(PRODUCT));
});

test('a later page whose answer has no adStatsMap says so with its own page number (not the first page\'s)', async () => {
    const lists = { '1/0': (body) => (body.page === 1
        ? answer([ad('11'), ad('12')], { total: 3, stats: { 11: { metrics: metricsOf(PRODUCT) } } })
        : answer([ad('13')], { total: 3, page: 2, noStats: true })) };
    const r = await go([...ONE, '--no-optional', '--page-size', '2'], platform(lists));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(firstListing(r).notes.map((n) => n.page), [2]);
    assert.deepEqual(firstListing(r).rows[0].stats, wanted(PRODUCT));
    assert.equal(firstListing(r).rows[2].stats, null);
});

test('the AdStats module failing is the platform\'s word in the notes (moduleErrors), the figures are null — not a second note about a missing map', async () => {
    const r = await go([...ONE, '--no-optional'], platform({ '1/0': answer([ad('11')], { stats: {}, moduleErrors: { 10: 'stats unavailable' } }) }));
    assert.equal(r.code, 0, r.err);
    const l = firstListing(r);
    assert.equal(l.rows[0].stats, null);
    assert.deepEqual(l.notes, [{ page: 1, moduleErrors: { 10: 'stats unavailable' } }]);
});

test('the window of the figures is said next to them: statsWindow in every listing is --start / --end (default today, Beijing time) and the request\'s own start_time / end_time', async () => {
    const given = await go(['--start', '2026-09-01', '--end', '2026-09-02', '--no-optional'], platform());
    assert.equal(given.code, 0, given.err);
    assert.deepEqual(given.json().window, { start: '2026-09-01', end: '2026-09-02' });
    for (const l of given.json().listings) assert.deepEqual(l.statsWindow, { start: '2026-09-01', end: '2026-09-02' });
    assert.ok(requiredBodies(given).every((b) => b.start_time === '2026-09-01 00:00:00' && b.end_time === '2026-09-02 23:59:59'));
    const before = beijingDate(0);
    const dflt = await go([...ONE, '--no-optional'], platform());
    const after = beijingDate(0);
    const { start, end } = firstListing(dflt).statsWindow;
    assert.equal(start, end);
    assert.ok([before, after].includes(start), 'today, Beijing time');
    assert.deepEqual(dflt.json().window, { start, end });
    assert.equal(requiredBodies(dflt)[0].start_time, `${start} 00:00:00`);
});

test('--start defaults to the --end date, not to today: --end alone is a one-day window (statsWindow and the request say so), --start alone runs to today; the help says so', async () => {
    const endOnly = await go([...ONE, '--no-optional', '--end', '2026-09-02'], platform());
    assert.equal(endOnly.code, 0, endOnly.err);
    assert.deepEqual(firstListing(endOnly).statsWindow, { start: '2026-09-02', end: '2026-09-02' });
    assert.deepEqual(endOnly.json().window, { start: '2026-09-02', end: '2026-09-02' });
    assert.deepEqual([requiredBodies(endOnly)[0].start_time, requiredBodies(endOnly)[0].end_time], ['2026-09-02 00:00:00', '2026-09-02 23:59:59']);
    const before = beijingDate(0);
    const startOnly = await go([...ONE, '--no-optional', '--start', '2026-09-01'], platform());
    const after = beijingDate(0);
    assert.equal(startOnly.code, 0, startOnly.err);
    assert.equal(firstListing(startOnly).statsWindow.start, '2026-09-01');
    assert.ok([before, after].includes(firstListing(startOnly).statsWindow.end), 'today, Beijing time');
    assert.match(uni.help.replace(/\s+/g, ' '), /--start <date> data window start, YYYY-MM-DD \(default: the --end date/);
});

// ---- the HTTP form ------------------------------------------------------------------------------------------------------------------

const httpFile = () => sessionAt(['qianchuan'], { qianchuan: { aavid: '5550001', gfversion: '1.0.0.1' } });
function httpPlatform(lists) {
    const handler = platform(lists);
    return fakeFetch(({ url, init }) => (url.pathname === '/getSecsdkCsrfToken'
        ? new Response(null, { status: 200, headers: { 'x-ware-csrf-token': '0,FAKE-TOKEN,86400' } })
        : handler({ url, body: init.body ? JSON.parse(init.body) : null })));
}

test('over HTTP the figures come with the same list-required request: same stats as the page form, list-optional never asked, --no-optional or not', async () => {
    const lists = { '1/0': answer([ad('11'), ad('12')], { stats: { 11: { metrics: metricsOf(PRODUCT) } } }) };
    const page = await go([...ONE, '--no-optional'], platform(lists));
    const fetch = httpPlatform(lists);
    const http = await runHttp(['qianchuan', 'uni-campaigns', ...ONE, '--transport', 'http', '--session-file', httpFile()], { fetch });
    assert.equal(http.code, 0, http.err);
    assert.deepEqual(fetch.calls.map((c) => `${c.method} ${new URL(c.url).pathname}`), ['HEAD /getSecsdkCsrfToken', `POST ${REQUIRED}`], 'the token step and the one list request');
    assert.equal(http.json().optional, 'not asked over HTTP: list-optional needs the page signature');
    assert.deepEqual(firstListing(http).rows.map((x) => x.stats), firstListing(page).rows.map((x) => x.stats));
    assert.deepEqual(firstListing(http).rows[0].stats, wanted(PRODUCT));
    assert.equal(firstListing(http).rows[1].stats, null);
    assert.deepEqual(firstListing(http).statsWindow, firstListing(page).statsWindow);
    assert.equal(firstListing(http).notes, undefined);
    // the request over HTTP is the page form's request: the same body, key for key (the help says so), for the session file's account
    assert.deepEqual(JSON.parse(fetch.calls[1].body), { ...requiredBodies(page)[0], aavid: '5550001' });
    // --no-optional over HTTP changes nothing
    const again = await runHttp(['qianchuan', 'uni-campaigns', ...ONE, '--no-optional', '--transport', 'http', '--session-file', httpFile()], { fetch: httpPlatform(lists) });
    assert.equal(again.code, 0, again.err);
    assert.deepEqual(firstListing(again).rows, firstListing(http).rows);
});

test('over HTTP an answer without adStatsMap is not an error and is not hidden: stats null for every plan and a note says the map was missing', async () => {
    const lists = { '1/0': answer([ad('11'), ad('12')], { noStats: true }) };
    const http = await runHttp(['qianchuan', 'uni-campaigns', ...ONE, '--transport', 'http', '--session-file', httpFile()], { fetch: httpPlatform(lists) });
    assert.equal(http.code, 0, http.err);
    assert.deepEqual(firstListing(http).rows.map((x) => x.stats), [null, null]);
    assert.match(firstListing(http).notes[0].statsMissing, /no adStatsMap/);
    assert.equal(http.json().complete, true);
});

test('over HTTP a broken entry is the same SCHEMA_MISMATCH as over the page, naming the plan', async () => {
    const lists = { '1/0': answer([ad('11')], { stats: { 11: 'x' } }) };
    const http = await runHttp(['qianchuan', 'uni-campaigns', ...ONE, '--transport', 'http', '--session-file', httpFile()], { fetch: httpPlatform(lists) });
    assert.equal(http.code, 1);
    assert.match(http.err, /\[SCHEMA_MISMATCH\].*plan 11: its adStatsMap entry is text, not an object/);
    assert.equal(http.out, '');
});

test('the command lines for the first live check (one view, ONE page of up to 20 plans, a whole past day, no list-optional; then the same with --raw) are one read request each on the page transport and two over HTTP (token step, list)', async () => {
    const argv = ['--view', 'product', '--bid', 'custom', '--page-size', '20', '--max-pages', '1', '--no-optional', '--start', '2026-10-08', '--end', '2026-10-08'];
    const lists = { '1/0': answer([ad('11'), ad('12'), ad('13')], { stats: { 11: { metrics: metricsOf(PRODUCT) } }, total: 40 }) };
    const page = await go(argv, platform(lists));
    assert.equal(page.code, 0, page.err);
    assert.deepEqual(page.factory.sent.map((s) => `${s.method} ${s.path}`), [`POST ${REQUIRED}`]);
    const body = JSON.parse(page.factory.sent[0].body);
    assert.deepEqual([body.page, body.page_size, body.start_time, body.end_time, body.uniPromShopView, body.smartBidType], [1, 20, '2026-10-08 00:00:00', '2026-10-08 23:59:59', 1, 0]);
    assert.equal(firstListing(page).returned, 3);
    assert.equal(firstListing(page).complete, false, 'one page of a longer list is said to be incomplete');
    const fetch = httpPlatform(lists);
    const http = await runHttp(['qianchuan', 'uni-campaigns', ...argv, '--transport', 'http', '--session-file', httpFile()], { fetch });
    assert.equal(http.code, 0, http.err);
    assert.deepEqual(fetch.calls.map((c) => `${c.method} ${new URL(c.url).pathname}`), ['HEAD /getSecsdkCsrfToken', `POST ${REQUIRED}`]);
    assert.deepEqual(firstListing(http).rows, firstListing(page).rows);
    // the same with --raw (what step 5 reads: the keys of the platform's own entry): still one request
    const raw = await go([...argv, '--raw'], platform(lists));
    assert.equal(raw.code, 0, raw.err);
    assert.deepEqual(raw.factory.sent.map((s) => `${s.method} ${s.path}`), [`POST ${REQUIRED}`]);
    assert.deepEqual(Object.keys(firstListing(raw).rows[0].stats.metrics), PRODUCT.map(camel));
});

// ---- what the acceptance runners and the other columns read ------------------------------------------------------------------------

test('the acceptance runners\' fingerprint of a plan row ignores the figures: spend moving between two reads is not a changed plan', async () => {
    const make = async (stats) => {
        const r = await go([...ONE, '--no-optional'], platform({ '1/0': answer([ad('11')], { stats, goods: { 11: [{ id: '901', name: 'goods' }] } }) }));
        return firstListing(r).rows[0];
    };
    const before = await make({ 11: { metrics: metricsOf(PRODUCT) } });
    const later = await make({ 11: { metrics: Object.fromEntries(PRODUCT.map((n, i) => [camel(n), { value: 5000 + i, controlType: 1, valueStr: `t${i}` }])) } });
    const none = await make({});
    assert.notDeepEqual(before.stats, later.stats);
    assert.equal(fingerprint(before), fingerprint(later));
    assert.equal(fingerprint(before), fingerprint(none));
    const { stats: _s, ...legacy } = before;
    assert.equal(fingerprint(before), fingerprint(legacy), 'the row as it was before the figures existed');
    assert.deepEqual(JSON.parse(fingerprint(before)), {
        name: 'plan 11', marGoal: 1, smartBidType: 0, budget: '1230000', budgetMode: 0, roi2Goal: 2, startTime: null, endTime: null, products: '901', switch: 'on',
    });
});

test('planRow, shared with campaigns, live plans and plan detail, did not grow a stats column and ignores a stats field on its input (its only additions are the scene columns, adlabScene and scene: test/qianchuan-plan-scene.test.mjs)', () => {
    const keys = ['id', 'name', 'marGoal', 'smartBidType', 'adlabScene', 'scene', 'status', 'budget', 'budgetYuan', 'budgetMode', 'roi2Goal', 'externalAction', 'startTime', 'endTime', 'createTime', 'modifyTime', 'products'];
    assert.deepEqual(Object.keys(planRow(ad('11'))), keys);
    assert.deepEqual(planRow({ ...ad('11'), stats: metricsOf(PRODUCT), adStats: {} }, undefined), planRow(ad('11'), undefined));
});

test('the help says what the figures are: per plan, for the window, account totals are `qianchuan report`; controlType is the front end\'s enum and not a unit; where the page code says so', () => {
    const h = uni.help;
    assert.match(h, /PER PLAN, for the window --start\.\.--end/);
    assert.match(h, /statsWindow/);
    assert.match(h, /`dy qianchuan report`/);
    assert.match(h, /28 for 商品自选, 16 for 全店托管/);
    assert.match(h, /controlType\s+the front end's ControlType \(index~143\.0fc3f3f0\.js @54563\): 0 Empty, 1 Enable, 2 Deny/);
    assert.match(h, /NOT the unit/);
    assert.match(h, /PRICE 0 \(money, 元\) \/ RATE 1 \(percent\) \/ INTEGER 2 \(count\) \/ NORMAL 3/);
    assert.match(h, /divides it by 1e5 to get 元/);
    assert.match(h, /The cost cell \(stat_cost_for_roi2\) is in 元: read live on 2026-10-09 \(docs\/VALIDATION\.md section 37\)/);
    assert.doesNotMatch(h, /has NOT been established/, 'section 37 established it, for the cost cell');
    assert.match(h, /index~31\.06859b53\.js @57710/);
    assert.match(h, /--raw: stats is the platform's whole adStatsMap entry/);
    assert.match(h, /Never a zero/);
});

test('the help claims no more than the code read shows: what each formatter of the page does with controlType, a "no figure" cell that was never read, both hints about the unit, the transport', () => {
    const h = uni.help.replace(/\s+/g, ' ');
    // controlType: three places of the page, three behaviours (index~31 @57710 shows valueStr, else value, whatever the cell says)
    assert.match(h, /the plan table's own cell \(index~31 @57710, above\) does not look at it/);
    assert.match(h, /index~144\.5409ecb1\.js @5625 shows a dash for anything that is not Enable/);
    assert.match(h, /index~162\.7d74bb51\.js @41085 shows a dash for Empty and nothing for Deny, but only for the older metric types \(with metricDataType v1\.5 or v2 it returns valueStr, else value, whatever controlType says\)/);
    assert.doesNotMatch(h, /The page shows no figure for a cell that is not Enable/);
    // the shape of a cell for a plan without a figure was never read: it is not described as the platform's
    assert.match(h, /a cell the page would show as a dash may carry a value 0, as the cells of `dy qianchuan report` do for their "-" text;/);
    assert.match(h, /what the platform sends for a plan without a figure has not been read/);
    assert.doesNotMatch(h, /i\.e\. controlType not Enable/, 'a dash is not always a controlType: the plan table\'s own cell shows valueStr');
    assert.doesNotMatch(h, /the platform's own "no figure" cell/);
    // the unit: the cost cell is in 元 (read live, docs/VALIDATION.md section 37: value and valueStr had a ratio of 1.000 on plans that had spent) and that is all that was compared; for a PRICE value the
    // page's code points both ways
    assert.match(h, /The cost cell \(stat_cost_for_roi2\) is in 元: read live on 2026-10-09 \(docs\/VALIDATION\.md section 37\), on plans that had spent, its `value` and the number in its `valueStr` had a ratio of 1\.000/);
    assert.match(h, /as the page's own banner check on this dataset \(product_roi2_promotion\) reads it, Number\(statCostForRoi2\.value\) > 500 \(index~160\.46a67148\.js @19809\)/);
    assert.match(h, /That is all that was compared: the other money metrics, the rates and the counts were not/);
    assert.match(h, /the page's code points both ways for a PRICE value \(its older cell formatter divides it by 1e5 to get 元, index~162 @41811, and the one at index~144 @5625 likewise;/);
    assert.match(h, /For any metric but the cost cell use valueStr, or compare it with value first\./);
    assert.doesNotMatch(h, /has NOT been established|no non-zero answer was read/);
    // the transport: the same request is sent, the answer's map over HTTP was never seen
    assert.match(h, /--no-optional does not change them\. --transport http sends that same request/);
    assert.match(h, /that its answer carries adStatsMap has not been seen live; when the answer has none, every stats is null and the listing's notes say so \(an adStatsMap that is merely empty gives the same null stats without a note/);
    assert.doesNotMatch(h, /--no-optional and --transport http do not change them/);
});
