import { test } from 'node:test';
import assert from 'node:assert/strict';
import { main } from '../src/cli.mjs';
import * as report from '../src/commands/qianchuan/report.mjs';
import { fakeFetch, run as runHttp, sessionAt } from './http-helpers.mjs';

// 千川 report views. The platform is a stand-in; every id, name and number here is made up.

const AAVID = '5550000000000001';
const NOW = Date.parse('2026-09-28T15:49:25+08:00'); // 2026-09-28 15:49:25 Beijing time
const STAT = '/ad/api/data/v1/common/statQuery';
const OVERVIEW = '/ad/api/data/v1/overview/data';
const COMMANDS = { qianchuan: { report } };

function fakeTransport(handler, pageContext = { aavid: AAVID, gfversion: '1.0.0.1' }) {
    const sent = [];
    let closed = 0;
    let made = 0;
    return {
        sent,
        get closed() { return closed; }, // every transport the command made must be closed, whatever the answer was
        get made() { return made; }, // a usage error must come before the first
        make: () => {
            made += 1;
            return {
                async request(req) {
                    sent.push(req);
                    const out = handler(req, sent.length);
                    if (out && out.__response) return { sent: true, responseURL: req.url, signing: {}, ...out.__response };
                    const text = typeof out === 'string' ? out : JSON.stringify(out);
                    return { sent: true, status: 200, text, responseURL: req.url, signing: {} };
                },
                async evaluate() { return pageContext; },
                close() { closed += 1; },
            };
        },
    };
}

async function run(argv, fake, extra = {}) {
    const out = [];
    const err = [];
    const code = await main(argv, {
        stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) }, env: {}, makeTransport: fake?.make,
        commands: COMMANDS, now: () => NOW, ...extra,
    });
    return { code, out: out.join(''), err: err.join(''), json: () => JSON.parse(out.join('')) };
}

const q = (req) => Object.fromEntries(new URL(req.url).searchParams);
const pathOf = (req) => new URL(req.url).pathname;
const bodyOf = (req) => JSON.parse(req.body);

// Answer builders (the shapes seen 2026-09-28).
const dim = (value, text = value) => ({ Value: value, ValueStr: text });
const cell = (value, text, comparison) => ({ Value: value, ValueStr: text, ...(comparison ? { Comparison: comparison } : {}) });
const cmp = (value, text, ratio, ratioText) => ({ Value: value, ValueStr: text, Ratio: ratio, RatioStr: ratioText });
const statsAnswer = ({ rows, totals, total } = {}, data = {}) => {
    const sd = {};
    if (rows !== undefined) sd.Rows = rows;
    if (totals !== undefined) sd.Totals = totals;
    if (total !== undefined) sd.TotalCount = total;
    return { data: { StatsData: sd, ...data }, status_code: 0, message: 'success' };
};
const EMPTY_FORM_1 = () => ({ data: { StatsData: {} }, status_code: 0, message: 'success' });

// ------------------------------------------------------------------------------------------------ the catalogue

// name: [path, dataSetKey, reqFrom, dimensions, metric count, comparison window, paged, aavid repeated in the body]
const CATALOGUE = {
    'overview-hourly': [OVERVIEW, 'data_overview', null, ['stat_time_hour'], 6, true, false, true],
    'overview-goal': [OVERVIEW, 'data_overview', null, ['marketing_goal'], 1, false, false, true],
    'overview-cost': [STAT, 'data_overview_cost', null, [], 3, true, false, true],
    'overview-industry': [STAT, 'overview_industry_avg', 'cm_overview', undefined, 5, true, false, true],
    'daily-trend': [STAT, 'common_promotion_all_feed', 'cm_overview_compare', ['stat_time_day'], 15, true, false, true],
    daily: [STAT, 'common_promotion_all_feed', 'cm_table', ['stat_time_day'], 21, false, true, true],
    'uni-product-goal': [STAT, 'product_roi2_promotion', 'uniDataOverview', ['marketing_goal'], 10, true, false, false],
    'uni-product-hourly': [STAT, 'product_roi2_promotion', 'uniDataOverview_trend_today', ['stat_time_hour'], 10, false, false, false],
    'uni-live-goal': [STAT, 'site_promotion_post_overview', 'uniDataOverview', ['marketing_goal'], 10, true, false, false],
    'uni-live-hourly': [STAT, 'site_promotion_post_overview', 'uniDataOverview_trend_today', ['stat_time_hour'], 10, false, false, false],
    products: [STAT, 'overall_data_product_list', 'productlist', ['qianchuan_product_id', 'qianchuan_product_name', 'qianchuan_product_info'], 1, false, true, true],
    awemes: [STAT, 'overall_data_aweme_list', 'awemelist_1', ['anchor_show_id', 'anchor_name', 'anchor_icon', 'anchor_auth_type'], 1, false, true, true],
    'standard-hourly': [STAT, 'cm_prom_room_feed', 'commonGetDataOverview', ['stat_time_hour', 'advertiser_id'], 11, true, false, true],
};

test('qianchuan report: the 13 views are exactly the ones catalogued, each a POST of the page\'s request (path, tag, data set, dimensions, comparison, paging)', async () => {
    assert.deepEqual(Object.keys(report.VIEWS).sort(), Object.keys(CATALOGUE).sort());
    for (const [name, [path, dataSetKey, reqFrom, dimensions, metrics, compare, paged, bodyAavid]] of Object.entries(CATALOGUE)) {
        const fake = fakeTransport(EMPTY_FORM_1);
        const r = await run(['qianchuan', 'report', '--view', name], fake);
        assert.equal(r.code, 0, `${name}: ${r.err}`);
        assert.equal(fake.sent.length, 1, `${name}: an empty first page ends the read`);
        const req = fake.sent[0];
        assert.equal(req.method, 'POST', name);
        assert.equal(pathOf(req), path, name);
        assert.deepEqual(q(req), { ...(reqFrom ? { reqFrom } : {}), aavid: AAVID, gfversion: '1.0.0.1' }, `${name}: the page's query keys, nothing the SDK adds`);
        const body = bodyOf(req);
        assert.equal(body.DataSetKey, dataSetKey, name);
        assert.deepEqual(body.Dimensions, dimensions, name);
        assert.equal(body.Metrics.length, metrics, name);
        assert.equal(body.ComparisonParams !== undefined, compare, `${name}: comparison window only where the page sends one`);
        assert.equal(body.PageParams !== undefined, paged, `${name}: paging only where the page pages`);
        assert.equal(body.aavid, bodyAavid ? AAVID : undefined, name);
        assert.equal(body.refer, undefined, `${name}: the page's refer log string is not sent by default`);
        assert.equal(body.IsDownload, undefined, `${name}: the export flag is never sent`);
        assert.deepEqual(body.Filters.Conditions[0], { Field: 'advertiser_id', Operator: 7, Values: [AAVID] }, name);
        assert.equal(body.Filters.ConditionRelationshipType, 1, name);
        const res = r.json();
        assert.equal(res.view, name);
        assert.equal(res.dataSetKey, dataSetKey);
        assert.equal(res.endpoint, `POST ${path}`);
        assert.equal(res.empty, true);
    }
});

test('qianchuan report: the request body of overview-hourly, daily and products spelled out (window, comparison, order, paging)', async () => {
    const hourly = fakeTransport(EMPTY_FORM_1);
    await run(['qianchuan', 'report', '--view', 'overview-hourly'], hourly);
    assert.deepEqual(bodyOf(hourly.sent[0]), {
        DataSetKey: 'data_overview',
        Metrics: ['stat_cost', 'show_cnt', 'ctr', 'pay_order_count', 'pay_order_amount', 'prepay_and_pay_order_roi'],
        Dimensions: ['stat_time_hour'],
        StartTime: '2026-09-28 00:00:00', EndTime: '2026-09-28 15:49:25',
        ComparisonParams: { RatioStartTime: '2026-09-27 00:00:00', RatioEndTime: '2026-09-27 15:49:25' },
        Filters: { ConditionRelationshipType: 1, Conditions: [
            { Field: 'advertiser_id', Operator: 7, Values: [AAVID] },
            { Field: 'pricing_category', Operator: 7, Values: ['2'] },
            { Field: 'ecp_app_id', Operator: 7, Values: ['1', '2'] },
        ] },
        aavid: AAVID,
    });
    const daily = fakeTransport(EMPTY_FORM_1);
    await run(['qianchuan', 'report', '--view', 'daily'], daily);
    const d = bodyOf(daily.sent[0]);
    assert.equal(d.StartTime, '2026-09-22 00:00:00');
    assert.equal(d.EndTime, '2026-09-28 23:59:59', 'the table ends at the end of the day, as its page does');
    assert.deepEqual(d.OrderBy, [{ Type: 2, Field: 'stat_cost' }]);
    assert.deepEqual(d.PageParams, { Limit: 10, Offset: 0 });
    assert.match(daily.sent[0].body, /"PageParams":\{"Limit":10,"Offset":0\}/, 'the daily table writes Limit first, as its page does (deepEqual ignores key order)');
    assert.deepEqual(d.Filters.Conditions.map((c) => [c.Field, c.Values.join('/')]), [
        ['advertiser_id', AAVID], ['pricing_category', '2'], ['marketing_goal', '1/2'], ['ignore_all_metric_are_zero', 'on'],
        ['ignore_zero_dimension', 'on'], ['ad_status', '30'],
    ]);
    assert.equal(d.Metrics.length, 21);
    const products = fakeTransport(EMPTY_FORM_1);
    await run(['qianchuan', 'report', '--view', 'products'], products);
    const p = bodyOf(products.sent[0]);
    assert.deepEqual(p.PageParams, { Offset: 0, Limit: 10 });
    assert.match(products.sent[0].body, /"PageParams":\{"Offset":0,"Limit":10\}/, 'the pickers write Offset first');
    assert.deepEqual(p.OrderBy, [{ Type: 2, Field: 'stat_cost_for_overall_roi2' }]);
    assert.deepEqual(p.Metrics, ['stat_cost_for_overall_roi2']);
    assert.equal(p.EndTime, '2026-09-28 15:49:25');
    const uni = fakeTransport(EMPTY_FORM_1);
    await run(['qianchuan', 'report', '--view', 'uni-product-hourly'], uni);
    const u = bodyOf(uni.sent[0]);
    assert.deepEqual(u.FilterParams, { promotion_overview: ['1'] });
    assert.deepEqual(u.OrderBy, [{ Type: 1, Field: 'stat_time_hour' }]);
    assert.equal(u.ComparisonParams, undefined);
    assert.deepEqual(u.Filters.Conditions.map((c) => `${c.Field}=${c.Values.join('/')}`), [
        `advertiser_id=${AAVID}`, 'pricing_category=2', 'marketing_goal=1', 'ecp_app_id=1', 'campaign_type=1', 'adlab_mode=1',
    ]);
    // overview-cost copies the page's request that filters by advertiser and app only (the other variant is not a view)
    const cost = fakeTransport(EMPTY_FORM_1);
    await run(['qianchuan', 'report', '--view', 'overview-cost'], cost);
    assert.deepEqual(bodyOf(cost.sent[0]).Filters.Conditions.map((c) => c.Field), ['advertiser_id', 'ecp_app_id']);
});

test('qianchuan report: windows — the 7-day default, custom days, and the comparison the page\'s request builder computes', async () => {
    const week = fakeTransport(EMPTY_FORM_1);
    await run(['qianchuan', 'report', '--view', 'daily-trend'], week);
    const w = bodyOf(week.sent[0]);
    assert.equal(w.StartTime, '2026-09-22 00:00:00');
    assert.equal(w.EndTime, '2026-09-28 15:49:25');
    assert.deepEqual(w.ComparisonParams, { RatioStartTime: '2026-09-15 00:00:00', RatioEndTime: '2026-09-21 15:49:25' });
    const past = fakeTransport(EMPTY_FORM_1);
    const r = await run(['qianchuan', 'report', '--view', 'overview-hourly', '--start', '2026-09-01', '--end', '2026-09-03'], past);
    const b = bodyOf(past.sent[0]);
    assert.equal(b.StartTime, '2026-09-01 00:00:00');
    assert.equal(b.EndTime, '2026-09-03 23:59:59', 'a past day ends at the end of the day');
    assert.deepEqual(b.ComparisonParams, { RatioStartTime: '2026-08-29 00:00:00', RatioEndTime: '2026-08-31 23:59:59' }, 'three days: the three before');
    assert.deepEqual(r.json().window, { start: '2026-09-01 00:00:00', end: '2026-09-03 23:59:59', compareStart: '2026-08-29 00:00:00', compareEnd: '2026-08-31 23:59:59' });
    const mixed = fakeTransport(EMPTY_FORM_1);
    await run(['qianchuan', 'report', '--view', 'overview-hourly', '--start', '2026-09-25'], mixed);
    const m = bodyOf(mixed.sent[0]);
    assert.equal(m.EndTime, '2026-09-28 15:49:25', 'ending today keeps "now"');
    assert.deepEqual(m.ComparisonParams, { RatioStartTime: '2026-09-21 00:00:00', RatioEndTime: '2026-09-24 15:49:25' });
    const single = fakeTransport(EMPTY_FORM_1);
    await run(['qianchuan', 'report', '--view', 'overview-goal', '--end', '2026-09-20'], single);
    assert.equal(bodyOf(single.sent[0]).StartTime, '2026-09-20 00:00:00', 'a today-view given only --end is that one day');
    assert.equal(bodyOf(single.sent[0]).ComparisonParams, undefined);
    const noCompare = fakeTransport(EMPTY_FORM_1);
    const nc = await run(['qianchuan', 'report', '--view', 'overview-goal'], noCompare);
    assert.deepEqual(nc.json().window, { start: '2026-09-28 00:00:00', end: '2026-09-28 15:49:25', compareStart: null, compareEnd: null });
});

// ---------------------------------------------------------------------------------------------------- projection

const HOURLY_METRICS = ['stat_cost', 'show_cnt', 'ctr', 'pay_order_count', 'pay_order_amount', 'prepay_and_pay_order_roi'];
const hourlyRow = (ms, text, n) => ({
    Dimensions: { stat_time_hour: dim(ms, text) },
    Metrics: {
        stat_cost: cell(n * 1.5, (n * 1.5).toFixed(2), cmp(1, '1.00', (n * 1.5 - 1) / 1, `${(((n * 1.5) - 1) * 100).toFixed(1)}%`)),
        show_cnt: cell(n * 100, String(n * 100), cmp(50, '50', 1, '100%')),
        ctr: cell(0, '-', cmp(0, '-', 0, '-')),
        pay_order_count: cell(0, '0', cmp(0, '0', 0, '-')),
        pay_order_amount: cell(0, '0.00', cmp(4, '4.00', -1, '-100%')),
        prepay_and_pay_order_roi: cell(0, '-', cmp(0, '-', 0, '-')),
    },
    Fields: {},
});
const hourlyTotals = () => Object.fromEntries(HOURLY_METRICS.map((m) => [m, cell(3, '3.00', cmp(2, '2.00', 0.5, '50%'))]));

test('qianchuan report: rows carry dimensions and metric cells; "-" is null (never 0), a real zero stays 0, ratios are fractions', async () => {
    const answer = statsAnswer({
        rows: [hourlyRow('1790000000000', '2026-09-28 00:00', 2), hourlyRow('1790003600000', '2026-09-28 01:00', 4)],
        totals: hourlyTotals(), total: '2',
    });
    const r = await run(['qianchuan', 'report', '--view', 'overview-hourly'], fakeTransport(() => answer));
    assert.equal(r.code, 0, r.err);
    const res = r.json();
    assert.equal(res.total, 2);
    assert.equal(res.returned, 2);
    assert.equal(res.complete, true);
    assert.equal(res.pages, 1);
    assert.equal(res.empty, false);
    assert.equal(res.evidence, 'rows seen 2026-09-28');
    assert.deepEqual(res.dimensions, ['stat_time_hour']);
    assert.deepEqual(res.metrics, HOURLY_METRICS);
    const [first, second] = res.rows;
    assert.deepEqual(first.dimensions, { stat_time_hour: { value: '1790000000000', text: '2026-09-28 00:00' } });
    assert.deepEqual(first.metrics.stat_cost, { value: 3, text: '3.00', comparison: { value: 1, text: '1.00', ratio: 2, ratioText: '200.0%' } });
    assert.equal(first.metrics.show_cnt.value, 200);
    assert.equal(first.metrics.ctr.value, null, '"-" is the platform\'s no-value marker: null, not 0');
    assert.equal(first.metrics.ctr.text, '-');
    assert.equal(first.metrics.ctr.comparison.value, null);
    assert.equal(first.metrics.ctr.comparison.ratio, null);
    assert.equal(first.metrics.pay_order_count.value, 0, 'a real zero stays 0');
    assert.equal(first.metrics.pay_order_count.text, '0');
    assert.equal(first.metrics.pay_order_count.comparison.ratio, null, 'a "-" ratio is null');
    assert.equal(first.metrics.pay_order_amount.comparison.ratio, -1);
    assert.equal(first.metrics.pay_order_amount.comparison.ratioText, '-100%');
    assert.equal(second.dimensions.stat_time_hour.text, '2026-09-28 01:00');
    assert.deepEqual(Object.keys(res.totals), HOURLY_METRICS);
    assert.deepEqual(res.totals.stat_cost, { value: 3, text: '3.00', comparison: { value: 2, text: '2.00', ratio: 0.5, ratioText: '50%' } });
});

test('qianchuan report: the platform\'s ratio convention is passed through as sent — "-" only where there is nothing to divide, and its own 100% (Ratio 1) beside a zero comparison', async () => {
    // captured convention (645 comparison cells): current non-zero with a comparison of 0 or "-" → Ratio 1, RatioStr "100%";
    // RatioStr "-" only when the current value is zero or "-" too
    const row = hourlyRow('1790000000000', '2026-09-28 00:00', 1);
    row.Metrics.stat_cost = cell(5, '5.00', cmp(0, '0.00', 1, '100%'));
    row.Metrics.show_cnt = cell(7, '7', cmp(0, '-', 1, '100%'));
    row.Metrics.ctr = cell(0, '-', cmp(0, '-', 0, '-'));
    row.Metrics.pay_order_count = cell(0, '0', cmp(0, '0', 0, '-'));
    row.Metrics.pay_order_amount = cell(3, '3.00', cmp(6, '6.00', -0.5, '-50%'));
    const r = await run(['qianchuan', 'report', '--view', 'overview-hourly'], fakeTransport(() => statsAnswer({ rows: [row], totals: hourlyTotals(), total: '1' })));
    assert.equal(r.code, 0, r.err);
    const m = r.json().rows[0].metrics;
    assert.deepEqual(m.stat_cost.comparison, { value: 0, text: '0.00', ratio: 1, ratioText: '100%' }, 'a zero comparison beside 5: the platform says 100% — reported as 1, not null and not invented growth; comparison.value 0 shows why');
    assert.deepEqual(m.show_cnt.comparison, { value: null, text: '-', ratio: 1, ratioText: '100%' }, 'a "-" comparison beside 7: value null, the platform\'s 100% kept');
    assert.deepEqual(m.ctr.comparison, { value: null, text: '-', ratio: null, ratioText: '-' }, 'nothing to divide: ratio null');
    assert.deepEqual(m.pay_order_count.comparison, { value: 0, text: '0', ratio: null, ratioText: '-' }, 'both zero: ratio null, the zero stays 0');
    assert.deepEqual(m.pay_order_amount.comparison, { value: 6, text: '6.00', ratio: -0.5, ratioText: '-50%' });
    const help = await run(['qianchuan', 'report', '--help']);
    assert.match(help.out, /null where the platform says "-" \(nothing to divide: both values zero or no value\)/);
    assert.match(help.out, /comparison value is 0 \(or "-"\) and the current one is not, the platform itself sends 1 \("100%"\) — its convention, not growth/);
});

test('qianchuan report: the views that have a caveat carry it in the help and in every result of the view — and only those', async () => {
    const help = await run(['qianchuan', 'report', '--help']);
    assert.match(help.out, /\nNotes on single views:\n/);
    assert.match(help.out, /\n  overview-cost: the 数据概览 page sends this data set TWICE with the same window and metrics but different filters/);
    assert.match(help.out, /answered different stat_cost and stat_cost_for_roi2 totals \(stat_qcpx_cost agreed\)/);
    assert.match(help.out, /Which of the two is the page's headline figure is not verified, and overview-hourly filters by pricing_category, which this view does not, so the two views are not on the same filter basis/);
    for (const name of ['uni-product-hourly', 'uni-live-hourly']) {
        assert.match(help.out, new RegExp(`\\n  ${name}: the query tag is always the page's today one \\(uniDataOverview_trend_today\\)`));
        assert.match(help.out, new RegExp(`\\n    ${name}\\s.*see the note below`), `${name} is marked in the view list`);
    }
    assert.match(help.out, /yesterday series has the tag \.\.\._trend_yestoday and a window one day earlier that ends at the same time of day/);
    assert.match(help.out, /\n    overview-cost\s.*see the note below/);
    assert.doesNotMatch(help.out, /\n    overview-hourly\s.*see the note below/);
    const withNote = ['overview-cost', 'uni-product-hourly', 'uni-live-hourly'];
    for (const name of Object.keys(CATALOGUE)) {
        const r = await run(['qianchuan', 'report', '--view', name], fakeTransport(EMPTY_FORM_1));
        assert.equal(r.code, 0, r.err);
        if (withNote.includes(name)) assert.equal(typeof r.json().note, 'string', `${name} carries its note`);
        else assert.equal(r.json().note, null, `${name} has none: null, so every result keeps one shape`);
    }
    // the tag stays the page's today one for any window; a whole past day is not the page's yesterday request (its end is
    // the same time of day, not 23:59:59), so the yesterday tag is deliberately not derived from --end
    const today = fakeTransport(EMPTY_FORM_1);
    await run(['qianchuan', 'report', '--view', 'uni-live-hourly'], today);
    assert.equal(q(today.sent[0]).reqFrom, 'uniDataOverview_trend_today');
    const past = fakeTransport(EMPTY_FORM_1);
    await run(['qianchuan', 'report', '--view', 'uni-live-hourly', '--start', '2026-09-27', '--end', '2026-09-27'], past);
    assert.equal(q(past.sent[0]).reqFrom, 'uniDataOverview_trend_today');
    assert.equal(bodyOf(past.sent[0]).EndTime, '2026-09-27 23:59:59');
});

test('qianchuan report: the transport is closed after a success, a SCHEMA_MISMATCH, a platform error, a wall and a paged read', async () => {
    const good = () => statsAnswer({ rows: [hourlyRow('1790000000000', '2026-09-28 00:00', 1)], totals: hourlyTotals(), total: '1' });
    const cases = [
        ['success', () => good(), 0],
        ['SCHEMA_MISMATCH', () => ({ data: {}, status_code: 0, message: 'success' }), 1],
        ['platform error', () => ({ status_code: 2001, message: '服务器开小差', data: {} }), 1],
        ['login answer', () => ({ status_code: 401, message: '请先登录' }), 77],
        ['wall', () => ({ __response: { status: 429, text: '{}' } }), 76],
    ];
    for (const [name, handler, code] of cases) {
        const fake = fakeTransport(handler);
        const r = await run(['qianchuan', 'report', '--view', 'overview-hourly'], fake);
        assert.equal(r.code, code, name);
        assert.equal(fake.made, 1, `${name}: one transport`);
        assert.equal(fake.closed, 1, `${name}: closed exactly once`);
    }
    const paged = fakeTransport(productHandler());
    assert.equal((await run(['qianchuan', 'report', '--view', 'products', '--page-size', '2'], paged)).code, 0);
    assert.deepEqual([paged.made, paged.closed], [1, 1], 'three pages, one transport, closed once');
    const walled = fakeTransport((req, n) => (n === 2 ? { __response: { status: 429, text: '{}' } } : productHandler(6)(req)));
    assert.equal((await run(['qianchuan', 'report', '--view', 'products', '--page-size', '2'], walled)).code, 76);
    assert.deepEqual([walled.made, walled.closed], [1, 1], 'a wall on page 2: closed once, no page 3');
});

test('qianchuan report: a view without a comparison window projects cells without a comparison; extra dimensions the platform adds are kept', async () => {
    const answer = statsAnswer({
        rows: [{
            Dimensions: {
                anchor_show_id: dim('10000000001'), anchor_name: dim('测试抖音号A'), anchor_icon: dim('http://example.invalid/a.png'),
                anchor_auth_type: dim('[1]'), anchor_id: dim('20000000000001'),
            },
            Metrics: { stat_cost_for_roi2: cell(12.5, '12.50') },
            Fields: {},
        }],
        totals: { stat_cost_for_roi2: cell(12.5, '12.50') }, total: '1',
    });
    const r = await run(['qianchuan', 'report', '--view', 'awemes'], fakeTransport(() => answer));
    assert.equal(r.code, 0, r.err);
    const [row] = r.json().rows;
    assert.deepEqual(Object.keys(row.dimensions), ['anchor_show_id', 'anchor_name', 'anchor_icon', 'anchor_auth_type', 'anchor_id']);
    assert.deepEqual(row.metrics.stat_cost_for_roi2, { value: 12.5, text: '12.50' });
    assert.equal('comparison' in row.metrics.stat_cost_for_roi2, false);
    assert.equal(r.json().totals.stat_cost_for_roi2.value, 12.5);
});

test('qianchuan report: the platform COUNTING zero rows is a complete empty result; StatsData {} counts nothing, so it is an empty result that is not complete', async () => {
    const forms = [
        // [name, answer, total, has Totals, complete]
        ['Totals and TotalCount "0" without Rows (the form the daily view answered)', statsAnswer({ totals: { stat_cost: cell(0, '-') }, total: '0' }), 0, true, true],
        ['Rows [] with TotalCount "0" (never seen; the same statement)', statsAnswer({ rows: [], totals: { stat_cost: cell(0, '0.00') }, total: '0' }), 0, true, true],
        ['TotalCount "0" alone', statsAnswer({ total: '0' }), 0, false, true],
        ['StatsData {} (never seen on these views: only on other data sets)', EMPTY_FORM_1(), null, false, false],
        ['Totals without TotalCount and without Rows', statsAnswer({ totals: { stat_cost: cell(0, '0.00') } }), null, true, false],
    ];
    for (const [name, answer, total, hasTotals, complete] of forms) {
        const r = await run(['qianchuan', 'report', '--view', 'overview-goal'], fakeTransport(() => answer));
        assert.equal(r.code, 0, `${name}: ${r.err}`);
        const res = r.json();
        assert.deepEqual(res.rows, [], name);
        assert.equal(res.total, total, name);
        assert.equal(res.returned, 0, name);
        assert.equal(res.empty, true, name);
        assert.equal(res.complete, complete, `${name}: complete only when the platform said how many rows it has`);
        assert.equal(res.totals !== null, hasTotals, name);
    }
    // a paged view stops on its first empty page; complete follows the same rule
    const silent = await run(['qianchuan', 'report', '--view', 'products'], fakeTransport(EMPTY_FORM_1));
    assert.equal(silent.code, 0, silent.err);
    assert.deepEqual([silent.json().returned, silent.json().pages, silent.json().complete, silent.json().total, silent.json().empty], [0, 1, false, null, true]);
    const counted = await run(['qianchuan', 'report', '--view', 'products'], fakeTransport(() => statsAnswer({ totals: { stat_cost_for_overall_roi2: cell(0, '0.00') }, total: '0' })));
    assert.deepEqual([counted.json().returned, counted.json().pages, counted.json().complete, counted.json().total], [0, 1, true, 0]);
    const dash = await run(['qianchuan', 'report', '--view', 'overview-goal'], fakeTransport(() => statsAnswer({ totals: { stat_cost: cell(0, '-') }, total: '0' })));
    assert.equal(dash.json().totals.stat_cost.value, null, 'the totals cell of an empty answer is "-": null');
    // every one of the 13 views treats the silent form the same way
    for (const name of Object.keys(CATALOGUE)) {
        const r = await run(['qianchuan', 'report', '--view', name], fakeTransport(EMPTY_FORM_1));
        assert.equal(r.json().complete, false, `${name}: StatsData {} is not a set known to be complete`);
        assert.equal(r.json().total, null, name);
    }
});

// ------------------------------------------------------------------------------------------------- violations

test('qianchuan report: an answer that is not the seen shape is SCHEMA_MISMATCH (exit 1) — never "no data"', async () => {
    const goodRow = () => hourlyRow('1790000000000', '2026-09-28 00:00', 1);
    const good = (over = {}) => statsAnswer({ rows: [goodRow()], totals: hourlyTotals(), total: '1', ...over });
    const withRow = (mutate) => { const row = goodRow(); mutate(row); return statsAnswer({ rows: [row], totals: hourlyTotals(), total: '1' }); };
    const cases = [
        ['data missing', { status_code: 0, message: 'success' }, /"data" is missing/],
        ['data is a list', { data: [], status_code: 0, message: 'success' }, /"data" is a list, not an object/],
        ['StatsData missing', { data: {}, status_code: 0, message: 'success' }, /"StatsData" is missing/],
        ['StatsData is a list', { data: { StatsData: [] }, status_code: 0, message: 'success' }, /"StatsData" is a list, not an object/],
        ['Rows missing although TotalCount says 3', statsAnswer({ totals: hourlyTotals(), total: '3' }), /"Rows" is missing although TotalCount is 3/],
        ['Rows is an EMPTY list although TotalCount says 16 (the answer says both "none" and "16")', statsAnswer({ rows: [], totals: hourlyTotals(), total: '16' }), /"Rows" is an empty list although TotalCount is 16/],
        ['more rows than TotalCount (TotalCount "0" beside a row)', good({ total: '0' }), /the page has 1 rows but TotalCount is 0/],
        ['Rows is an object', good({ rows: {} }), /"Rows" is an object, not a list/],
        ['Rows is null', good({ rows: null }), /"Rows" is null, not a list/],
        ['a row is a string', good({ rows: ['x'] }), /a row is not an object/],
        ['TotalCount malformed', good({ total: 'x' }), /"TotalCount" is a string \("x"\), not a row count/],
        ['TotalCount is a number with a fraction', good({ total: 1.5 }), /not a row count/],
        ['TotalCount missing with rows', statsAnswer({ rows: [goodRow()], totals: hourlyTotals() }), /"TotalCount" is missing/],
        ['Totals missing with rows', statsAnswer({ rows: [goodRow()], total: '1' }), /"Totals" is missing/],
        ['Totals lacks a requested metric', good({ totals: { stat_cost: cell(1, '1.00', cmp(1, '1', 0, '-')) } }), /Totals has no "show_cnt"/],
        ['row without Metrics', withRow((row) => { delete row.Metrics; }), /row\.Metrics is not an object/],
        ['row without Dimensions', withRow((row) => { delete row.Dimensions; }), /row\.Dimensions is not an object/],
        ['row lacks a requested metric', withRow((row) => { delete row.Metrics.ctr; }), /row\.Metrics has no "ctr"/],
        ['row lacks the requested dimension', withRow((row) => { row.Dimensions = {}; }), /row\.Dimensions has no "stat_time_hour"/],
        ['Value is a string', withRow((row) => { row.Metrics.stat_cost.Value = '3.00'; }), /metric "stat_cost"\.Value is not a number/],
        ['ValueStr missing', withRow((row) => { delete row.Metrics.stat_cost.ValueStr; }), /metric "stat_cost"\.ValueStr is not a string/],
        ['comparison asked, cell has none', withRow((row) => { delete row.Metrics.stat_cost.Comparison; }), /metric "stat_cost" has no Comparison although a comparison window was asked/],
        ['Comparison malformed', withRow((row) => { row.Metrics.stat_cost.Comparison = { Value: 1 }; }), /Comparison is not \{ Value, ValueStr, Ratio, RatioStr \}/],
        ['dimension cell is a number', withRow((row) => { row.Dimensions.stat_time_hour = { Value: 1790000000000, ValueStr: 'x' }; }), /dimension "stat_time_hour" is not \{ Value, ValueStr \} of strings/],
    ];
    for (const [name, answer, message] of cases) {
        const r = await run(['qianchuan', 'report', '--view', 'overview-hourly'], fakeTransport(() => answer));
        assert.equal(r.code, 1, name);
        assert.match(r.err, /SCHEMA_MISMATCH/, name);
        assert.match(r.err, message, name);
        assert.equal(r.out, '', `${name}: nothing is printed as a result`);
    }
});

test('qianchuan report: a BaseResp that says failure is the platform\'s own error with its code and words', async () => {
    const answer = statsAnswer({ rows: [], totals: hourlyTotals(), total: '0' }, { BaseResp: { StatusCode: 10001, StatusMessage: '数据集不存在' } });
    const r = await run(['qianchuan', 'report', '--view', 'overview-hourly'], fakeTransport(() => answer));
    assert.equal(r.code, 1);
    assert.match(r.err, /PLATFORM_ERROR.*BaseResp\.StatusCode 10001 — 数据集不存在/);
    const ok = await run(['qianchuan', 'report', '--view', 'overview-hourly'], fakeTransport(() => statsAnswer({ rows: [], totals: hourlyTotals(), total: '0' }, { BaseResp: { StatusCode: 0, StatusMessage: 'ok' } })));
    assert.equal(ok.code, 0, ok.err);
    const bad = await run(['qianchuan', 'report', '--view', 'overview-hourly'], fakeTransport(() => statsAnswer({ rows: [], total: '0' }, { BaseResp: 'ok' })));
    assert.equal(bad.code, 1);
    assert.match(bad.err, /SCHEMA_MISMATCH.*BaseResp/);
});

test('qianchuan report: a platform refusal keeps its code and words (exit 1); a login answer is 77; an empty body is not JSON', async () => {
    const refusal = await run(['qianchuan', 'report', '--view', 'daily-trend'], fakeTransport(() => ({ status_code: 2001, message: '服务器开小差', data: {} })));
    assert.equal(refusal.code, 1);
    assert.match(refusal.err, /PLATFORM_ERROR.*status_code 2001 — 服务器开小差/);
    const login = await run(['qianchuan', 'report', '--view', 'daily-trend'], fakeTransport(() => ({ status_code: 401, message: '请先登录' })));
    assert.equal(login.code, 77);
    assert.match(login.err, /SESSION_EXPIRED/);
    const notJson = await run(['qianchuan', 'report', '--view', 'daily-trend'], fakeTransport(() => ''));
    assert.equal(notJson.code, 1);
    assert.match(notJson.err, /SCHEMA_MISMATCH.*not JSON/);
});

test('qianchuan report (paged): a rate-limit wall on page 2 stops the read at once (76) — no page 3, no partial result', async () => {
    const fake = fakeTransport((req, n) => (n === 2 ? { __response: { status: 429, text: '{}' } } : productHandler(6)(req)));
    const r = await run(['qianchuan', 'report', '--view', 'products', '--page-size', '2'], fake);
    assert.equal(r.code, 76);
    assert.match(r.err, /RISK_CONTROL/);
    assert.equal(fake.sent.length, 2);
    assert.equal(r.out, '');
});

// -------------------------------------------------------------------------------------------------------- paging

const IDS = ['1', '2', '3', '4', '5'];
const productRow = (id) => ({
    Dimensions: { qianchuan_product_id: dim(`100000000000000000${id}`), qianchuan_product_name: dim(`测试商品${id}`), qianchuan_product_info: dim('{"k":1}') },
    Metrics: { stat_cost_for_overall_roi2: cell(Number(id) * 10, `${Number(id) * 10}.00`) },
    Fields: {},
});
const productPage = (rows, total) => statsAnswer({ rows, totals: { stat_cost_for_overall_roi2: cell(150, '150.00') }, total: String(total) });
const productHandler = (total = 5) => (req) => {
    const { Offset, Limit } = bodyOf(req).PageParams;
    return productPage(IDS.slice(Offset, Math.min(Offset + Limit, total)).map(productRow), total);
};

test('qianchuan report (paged): several pages by Offset/Limit until the platform\'s TotalCount is reached', async () => {
    const fake = fakeTransport(productHandler());
    const r = await run(['qianchuan', 'report', '--view', 'products', '--page-size', '2'], fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(fake.sent.map((x) => bodyOf(x).PageParams), [{ Offset: 0, Limit: 2 }, { Offset: 2, Limit: 2 }, { Offset: 4, Limit: 2 }]);
    const res = r.json();
    assert.equal(res.total, 5);
    assert.equal(res.returned, 5);
    assert.equal(res.pages, 3);
    assert.equal(res.complete, true);
    assert.deepEqual(res.rows.map((x) => x.dimensions.qianchuan_product_name.value), ['测试商品1', '测试商品2', '测试商品3', '测试商品4', '测试商品5']);
    assert.equal(res.totals.stat_cost_for_overall_roi2.value, 150, 'the Totals row of the first answer');
});

test('qianchuan report (paged): a short last page ends the read; --limit and --max-pages end it early and say so', async () => {
    const one = fakeTransport(productHandler(3));
    const done = await run(['qianchuan', 'report', '--view', 'products', '--page-size', '10'], one);
    assert.equal(one.sent.length, 1);
    assert.equal(done.json().complete, true);
    assert.equal(done.json().returned, 3);

    const limited = fakeTransport(productHandler());
    const l = await run(['qianchuan', 'report', '--view', 'products', '--page-size', '2', '--limit', '3'], limited);
    assert.equal(limited.sent.length, 2, 'ceil(limit / page size) requests');
    assert.equal(l.json().returned, 3);
    assert.equal(l.json().complete, false);
    assert.equal(l.json().total, 5);

    const capped = fakeTransport(productHandler());
    const c = await run(['qianchuan', 'report', '--view', 'products', '--page-size', '2', '--max-pages', '1'], capped);
    assert.equal(capped.sent.length, 1);
    assert.equal(c.json().complete, false);
    assert.equal(c.json().returned, 2);

    const big = fakeTransport((req) => {
        const { Offset, Limit } = bodyOf(req).PageParams;
        return productPage(Array.from({ length: Limit }, (_, i) => productRow(String(Offset + i + 1))), 1000);
    });
    const d = await run(['qianchuan', 'report', '--view', 'products'], big);
    assert.equal(big.sent.length, 10, 'ten pages of ten unless asked for more');
    assert.equal(d.json().complete, false);
    assert.equal(d.json().returned, 100);
    assert.equal(d.json().total, 1000);
});

test('qianchuan report (paged): a platform that ignores the offset is refused; a row seen twice is listed and the read is not complete', async () => {
    const stuck = fakeTransport(() => productPage(['1', '2'].map(productRow), 6));
    const r = await run(['qianchuan', 'report', '--view', 'products', '--page-size', '2'], stuck);
    assert.equal(r.code, 1);
    assert.match(r.err, /SCHEMA_MISMATCH.*opens with the same first row as page 1/);
    assert.equal(r.out, '');

    const shifted = fakeTransport((req) => {
        const { Offset } = bodyOf(req).PageParams;
        return productPage((Offset === 0 ? ['1', '2'] : ['3', '2']).map(productRow), 4);
    });
    const s = await run(['qianchuan', 'report', '--view', 'products', '--page-size', '2'], shifted);
    assert.equal(s.code, 0, s.err);
    assert.deepEqual(s.json().duplicateIds, ['100000000000000000' + '2']);
    assert.equal(s.json().complete, false, 'a listing that shifted while it was read is not complete');
});

test('qianchuan report (paged): an empty page fits a TotalCount that stops at its first row only; more rows than TotalCount is refused on any page', async () => {
    const totalsOf = { stat_cost_for_overall_roi2: cell(3, '3.00') };
    // page 2 comes back empty while TotalCount still says 4 rows exist: the platform contradicts itself — no partial result
    const contradicting = fakeTransport((req) => (bodyOf(req).PageParams.Offset === 0
        ? productPage(['1', '2'].map(productRow), 4) : statsAnswer({ rows: [], totals: totalsOf, total: '4' })));
    const c = await run(['qianchuan', 'report', '--view', 'products', '--page-size', '2'], contradicting);
    assert.equal(c.code, 1);
    assert.match(c.err, /SCHEMA_MISMATCH.*page 2: "Rows" is an empty list although TotalCount is 4 \(this page starts at row 2\)/);
    assert.equal(c.out, '');
    assert.equal(contradicting.sent.length, 2);
    assert.equal(contradicting.closed, 1);
    // the listing shrank while it was read: page 2 starts at row 2 and TotalCount now stops right there — an ordinary empty last page
    const shrunk = fakeTransport((req) => (bodyOf(req).PageParams.Offset === 0
        ? productPage(['1', '2'].map(productRow), 4) : statsAnswer({ rows: [], totals: totalsOf, total: '2' })));
    const s = await run(['qianchuan', 'report', '--view', 'products', '--page-size', '2'], shrunk);
    assert.equal(s.code, 0, s.err);
    assert.deepEqual([s.json().returned, s.json().total, s.json().pages, s.json().complete], [2, 2, 2, true]);
    // more rows than the platform's own count, on the first page and on a later one
    const over = await run(['qianchuan', 'report', '--view', 'products', '--page-size', '3'], fakeTransport(() => productPage(['1', '2', '3'].map(productRow), 2)));
    assert.equal(over.code, 1);
    assert.match(over.err, /SCHEMA_MISMATCH.*page 1: the page has 3 rows but TotalCount is 2/);
    const late = await run(['qianchuan', 'report', '--view', 'products', '--page-size', '2'], fakeTransport((req) => (bodyOf(req).PageParams.Offset === 0
        ? productPage(['1', '2'].map(productRow), 5) : productPage(['3', '4'].map(productRow), 1))));
    assert.equal(late.code, 1);
    assert.match(late.err, /SCHEMA_MISMATCH.*page 2: the page has 2 rows but TotalCount is 1/);
});

test('qianchuan report: an unpaged answer that holds fewer rows than TotalCount says is returned as it is and is not complete', async () => {
    const goalRow = (i) => ({ Dimensions: { marketing_goal: dim(String(i), `目标${i}`) }, Metrics: { stat_cost: cell(i, `${i}.00`) }, Fields: {} });
    const short = await run(['qianchuan', 'report', '--view', 'overview-goal'], fakeTransport(() => statsAnswer({ rows: [1, 2, 3].map(goalRow), totals: { stat_cost: cell(6, '6.00') }, total: '5' })));
    assert.equal(short.code, 0, short.err);
    assert.deepEqual([short.json().returned, short.json().total, short.json().complete, short.json().empty], [3, 5, false, false], 'three of five: the rows are all here is NOT claimed');
    const whole = await run(['qianchuan', 'report', '--view', 'overview-goal'], fakeTransport(() => statsAnswer({ rows: [1, 2, 3].map(goalRow), totals: { stat_cost: cell(6, '6.00') }, total: '3' })));
    assert.deepEqual([whole.json().returned, whole.json().total, whole.json().complete], [3, 3, true]);
});

test('qianchuan report (paged): the daily table pages on its own Limit-first PageParams and keys rows by day', async () => {
    const day = (ms, text) => ({
        Dimensions: { stat_time_day: dim(ms, text) },
        Metrics: Object.fromEntries(report.VIEWS.daily.metrics.map((m) => [m, cell(1, '1.00')])),
        Fields: {},
    });
    const fake = fakeTransport((req) => {
        const { Offset } = bodyOf(req).PageParams;
        return statsAnswer({
            rows: Offset === 0 ? [day('1790000000000', '2026-09-27'), day('1789913600000', '2026-09-26')] : [day('1789827200000', '2026-09-25')],
            totals: Object.fromEntries(report.VIEWS.daily.metrics.map((m) => [m, cell(3, '3.00')])), total: '3',
        });
    });
    const r = await run(['qianchuan', 'report', '--view', 'daily', '--page-size', '2'], fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(fake.sent.map((x) => bodyOf(x).PageParams), [{ Limit: 2, Offset: 0 }, { Limit: 2, Offset: 2 }]);
    assert.deepEqual(r.json().rows.map((x) => x.dimensions.stat_time_day.text), ['2026-09-27', '2026-09-26', '2026-09-25']);
    assert.equal(r.json().evidence, 'empty answer only (2026-09-28)', 'the daily table has only been seen empty');
});

// ---------------------------------------------------------------------------------------------- usage / options

test('qianchuan report: usage errors happen before any request', async () => {
    const bad = [
        [['qianchuan', 'report'], /--view is required/],
        [['qianchuan', 'report', '--view', 'nope'], /unknown --view "nope"/],
        [['qianchuan', 'report', '--view', 'constructor'], /unknown --view/],
        [['qianchuan', 'report', '--view', 'overview-goal', '--page-size', '5'], /--page-size applies to the paged views only/],
        [['qianchuan', 'report', '--view', 'overview-goal', '--limit', '5'], /--limit applies to the paged views only/],
        [['qianchuan', 'report', '--view', 'overview-goal', '--max-pages', '2'], /--max-pages applies to the paged views only/],
        [['qianchuan', 'report', '--view', 'products', '--page-size', '51'], /--page-size must be at most 50/],
        [['qianchuan', 'report', '--view', 'products', '--page-size', '0'], /--page-size must be a positive integer/],
        [['qianchuan', 'report', '--view', 'overview-goal', '--start', '2026-02-30'], /--start must be a date/],
        [['qianchuan', 'report', '--view', 'overview-goal', '--end', '2026-09-29'], /--end 2026-09-29 is after today \(2026-09-28, Beijing time\)/],
        [['qianchuan', 'report', '--view', 'overview-goal', '--start', '2026-09-28', '--end', '2026-09-27'], /--start 2026-09-28 is after --end 2026-09-27/],
        [['qianchuan', 'report', '--view', 'overview-goal', '--refer', 'has space'], /--refer must be a string of printable characters/],
        [['qianchuan', 'report', '--view', 'overview-goal', '--is-download'], /unknown option --is-download/],
        [['qianchuan', 'report', '--view', 'overview-goal', '--aavid', 'x1'], /--aavid must be digits/],
    ];
    for (const [argv, message] of bad) {
        const fake = fakeTransport(() => { throw new Error('must not send'); });
        const r = await run(argv, fake);
        assert.equal(r.code, 2, argv.join(' '));
        assert.match(r.err, message, argv.join(' '));
        assert.equal(fake.sent.length, 0, `${argv.join(' ')}: nothing sent`);
        assert.equal(fake.made, 0, `${argv.join(' ')}: no transport was made — a usage error comes before any tab or session is touched`);
    }
    const none = fakeTransport(() => { throw new Error('must not send'); }, { aavid: null });
    const r = await run(['qianchuan', 'report', '--view', 'overview-goal'], none);
    assert.equal(r.code, 2);
    assert.match(r.err, /no advertiser account/);
    assert.equal(none.sent.length, 0);
    const help = await run(['qianchuan', 'report', '--help']);
    assert.equal(help.code, 0);
    assert.match(help.out, /^dy qianchuan report — .*\(read only\)/);
    for (const name of Object.keys(CATALOGUE)) assert.match(help.out, new RegExp(`\\n    ${name}\\s`), `help lists ${name}`);
    assert.match(help.out, /--transport <t>/);
    assert.match(help.out, /IsDownload/);
    assert.match(help.out, /no 1\/100000 factor/);
    assert.match(help.out, /empty answer only/);
});

test('qianchuan report --refer: passed through verbatim; --raw: the platform\'s rows and Totals row as sent', async () => {
    const fake = fakeTransport(() => statsAnswer({ rows: [hourlyRow('1790000000000', '2026-09-28 00:00', 1)], totals: hourlyTotals(), total: '1' }));
    const r = await run(['qianchuan', 'report', '--view', 'overview-hourly', '--refer', 'ecp,1,2,data_overview', '--raw'], fake);
    assert.equal(r.code, 0, r.err);
    assert.equal(bodyOf(fake.sent[0]).refer, 'ecp,1,2,data_overview');
    const res = r.json();
    assert.deepEqual(res.rows[0], hourlyRow('1790000000000', '2026-09-28 00:00', 1), 'the row is exactly what the platform sent (Fields included)');
    assert.deepEqual(res.totals, hourlyTotals());
    assert.equal(res.rows[0].dimensions, undefined);
    const bad = await run(['qianchuan', 'report', '--view', 'overview-hourly', '--raw'], fakeTransport(() => statsAnswer({ rows: {}, total: '1' })));
    assert.equal(bad.code, 1, '--raw does not switch the answer check off');
});

test('qianchuan report: --aavid overrides the tab and is what the filters and the body carry', async () => {
    const fake = fakeTransport(EMPTY_FORM_1, { aavid: AAVID, gfversion: null });
    await run(['qianchuan', 'report', '--view', 'overview-goal', '--aavid', '888'], fake);
    assert.deepEqual(q(fake.sent[0]), { aavid: '888' }, 'no gfversion when the page has none');
    const b = bodyOf(fake.sent[0]);
    assert.equal(b.aavid, '888');
    assert.deepEqual(b.Filters.Conditions[0].Values, ['888']);
});

// ------------------------------------------------------------------------------------------------------- HTTP

test('qianchuan report over HTTP: the token step then the same POST through fetch; an empty 200 is SCHEMA_MISMATCH and the query was sent once', async () => {
    const file = sessionAt(['qianchuan'], { qianchuan: { aavid: AAVID, gfversion: '9.9.9.1' } });
    const token = () => new Response(null, { status: 200, headers: { 'x-ware-csrf-token': '0,FAKE-TOKEN,86400' } });
    const answer = statsAnswer({ rows: [hourlyRow('1790000000000', '2026-09-28 00:00', 1)], totals: hourlyTotals(), total: '1' });
    const fetch = fakeFetch(({ url }) => (url.pathname === '/getSecsdkCsrfToken' ? token() : answer));
    const ok = await runHttp(['qianchuan', 'report', '--view', 'overview-hourly', '--transport', 'http', '--session-file', file], { fetch, extra: { commands: COMMANDS, now: () => NOW } });
    assert.equal(ok.code, 0, ok.err);
    assert.deepEqual(fetch.calls.map((c) => `${c.method} ${new URL(c.url).pathname}`), ['HEAD /getSecsdkCsrfToken', `POST ${OVERVIEW}`]);
    const post = fetch.calls[1];
    assert.deepEqual(Object.fromEntries(new URL(post.url).searchParams), { aavid: AAVID, gfversion: '9.9.9.1' });
    assert.equal(post.headers['x-secsdk-csrf-token'], 'FAKE-TOKEN');
    assert.equal(JSON.parse(post.body).DataSetKey, 'data_overview');
    assert.equal(JSON.parse(post.body).EndTime, '2026-09-28 15:49:25');
    assert.equal(ok.json().rows.length, 1);
    assert.equal(ok.json().transport.kind, 'http');
    assert.equal(ok.json().transport.platformRequests, 2, 'the token request is a platform request too');
    assert.doesNotMatch(ok.out + ok.err, /FAKE-TOKEN/);

    const empty = fakeFetch(({ url }) => (url.pathname === '/getSecsdkCsrfToken' ? token() : new Response('', { status: 200 })));
    const r = await runHttp(['qianchuan', 'report', '--view', 'daily-trend', '--transport', 'http', '--session-file', file], { fetch: empty, extra: { commands: COMMANDS, now: () => NOW } });
    assert.equal(r.code, 1);
    assert.match(r.err, /SCHEMA_MISMATCH.*not JSON \(HTTP 200, 0 bytes\)/);
    assert.match(r.err, /--transport page/);
    assert.equal(empty.calls.filter((c) => c.method === 'POST').length, 1, 'the report query went out once: no retry');
    assert.equal(r.out, '');
});
