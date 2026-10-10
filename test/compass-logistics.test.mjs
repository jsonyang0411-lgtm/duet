import { test } from 'node:test';
import assert from 'node:assert/strict';
import { main } from '../src/cli.mjs';
import * as breakdown from '../src/commands/compass/logistics-breakdown.mjs';
import * as overview from '../src/commands/compass/logistics-overview.mjs';
import * as timeout from '../src/commands/compass/logistics-timeout.mjs';
import * as trend from '../src/commands/compass/logistics-trend.mjs';
import { BREAKDOWN_METRICS, DIMENSIONS, OVERVIEW_STAGES, TREND_STAGES } from '../src/commands/compass/logistics-common.mjs';
import { NOW, bodyOf, damaged, fakeTransport, headerOf, listMatrix, query, readMatrix, run } from './compass-analysis-harness.mjs';
import { addDays } from './compass-picker-fixtures.mjs';

// 罗盘 物流 (logistics timeliness) reads: overview, trend, breakdown (product / site / route) and the timeout counts. Every number and text here is made up; the answer
// shapes are the ones the 2026-09-28 capture of getTimelinessOverview / getTimelinessTrend / getTimelinessDimList / getTimeoutOrderCount showed. The clock is the
// harness's: 2026-09-29 10:00 Beijing time, so the 近7天 window is 2026-09-22 … 2026-09-28 and the page's endDate is 20260928.

const COMMANDS = { compass: { 'logistics-overview': overview, 'logistics-trend': trend, 'logistics-breakdown': breakdown, 'logistics-timeout': timeout } };
const DAYS = ['2026-09-22', '2026-09-23', '2026-09-24', '2026-09-25', '2026-09-26', '2026-09-27', '2026-09-28'];
const HEADERS = { 'Content-Type': 'application/json', 'Agw-Js-Conv': 'str' };
const UPDATE = 1790000000; // a 10-digit epoch-seconds stamp: 2026-09-21 14:13:20 UTC = 22:13:20 Beijing

const envelope = (data) => ({ errno: 0, st: 0, msg: '', code: 0, data, page: 0, total: 0, size: 0 });

// ---- fixtures: every figure holds its OWN number, so a reader that took one for another would print a different one ----------------------------------------
let seq = 0;
const next = () => { seq += 1; return Number((seq * 1.37 + 0.11).toFixed(2)); };
const fig = (unit) => ({ value: next(), unit });
/** An overview metric: value + unit, optional m2m (percentage), a peerAverage in the same unit with its own m2m, an optional denominator. */
const ovMetric = (unit, { m2m = true, denominator = false } = {}) => ({
    ...fig(unit), ...(m2m ? { m2m: fig('percentage') } : {}), peerAverage: { ...fig(unit), m2m: fig('percentage') }, ...(denominator ? { denominator: 100 + seq } : {}),
});
const OVERVIEW_DATA = {
    shipStage: {
        rate: ovMetric('percentage', { denominator: true }), duration: ovMetric('hour'), timeoutCnt: ovMetric('cnt', { m2m: false }), stockoutRate: ovMetric('percentage', { denominator: true }),
        stockoutOrderCnt: ovMetric('cnt'),
    },
    collectStage: { rate: ovMetric('percentage', { denominator: true }), duration: ovMetric('hour'), timeoutCnt: ovMetric('cnt') },
    arriveStage: {
        rate: ovMetric('percentage', { denominator: true }), duration: ovMetric('hour'), transTimeoutCnt: ovMetric('cnt'), dispatchTimeoutCnt: ovMetric('cnt'), signTimeoutCnt: ovMetric('cnt'),
    },
    dataUpdateTime: UPDATE,
};
const overviewAnswer = () => envelope(JSON.parse(JSON.stringify(OVERVIEW_DATA)));

const point = (date, extra = {}) => ({ date, value: next(), ...extra });
/** A trend metric with a shop and an industry series over DAYS; momRatio on the 2nd point of the shop line, a promotion label on the 3rd. */
const trMetric = (key, name, unit, good) => ({
    metricKey: key, metricName: name, unit, positiveTrendGood: good,
    series: [
        { groupKey: 'shop', groupType: 'shop', points: DAYS.map((d, i) => point(d, { ...(i === 1 ? { momRatio: 3 + seq } : {}), ...(i === 2 ? { promotionLabel: `标签${seq}` } : {}) })) },
        { groupKey: 'industry', groupType: 'industry', points: DAYS.map((d) => point(d)) },
    ],
});
const TREND_DATA = {
    shipStage: { metrics: [trMetric('shipRate', '发货率A', 'percentage', true), trMetric('payToShipDuration', '发货时长B', 'hour', false), trMetric('shipTimeoutOrderCount', '发货超时C', 'cnt', false), trMetric('stockoutRate', '缺货率D', 'percentage', false), trMetric('stockoutOrderCount', '缺货单E', 'cnt', false)] },
    collectStage: { metrics: [trMetric('collectRate', '揽收率F', 'percentage', true), trMetric('shipToCollectDuration', '揽收时长G', 'hour', false), trMetric('collectTimeoutOrderCount', '揽收超时H', 'cnt', false)] },
    arriveStage: { metrics: [trMetric('signRate', '签收率I', 'percentage', true), trMetric('collectToSignDuration', '签收时长J', 'hour', false), trMetric('shipTransTimeoutOrderCount', '运输超时K', 'cnt', false), trMetric('transTimeoutOrderCount', '中转超时L', 'cnt', false), trMetric('dispatchTimeoutOrderCount', '派送超时M', 'cnt', false)] },
    dataUpdateTime: UPDATE,
};
const trendAnswer = () => envelope(JSON.parse(JSON.stringify(TREND_DATA)));

const TIMEOUT_DATA = {
    stageList: [
        { stageKey: 'pending_ship', stageName: '待发货', stageDesc: '描述一', indicators: [{ indicatorName: '指标一', desc: '说明一', timeOutOrderCount: 7, jumpUrl: 'https://example.invalid/a?x=1' }, { indicatorName: '指标二', desc: '说明二', timeOutOrderCount: 0, jumpUrl: 'https://example.invalid/b?x=2' }] },
        { stageKey: 'collect', stageName: '揽收', stageDesc: '描述二', indicators: [{ indicatorName: '指标三', desc: '说明三', timeOutOrderCount: 12, jumpUrl: 'https://example.invalid/c?x=3' }] },
        { stageKey: 'delivery', stageName: '派送', stageDesc: '描述三', indicators: [] },
    ],
    updateTime: UPDATE, hasFulfillmentTimeoutOrder: true,
};
const timeoutAnswer = () => envelope(JSON.parse(JSON.stringify(TIMEOUT_DATA)));

/** A breakdown metric: value + unit, and the optional parts as the captures showed them (m2m on most, peerAverage on the rates and durations, ratio on the "should" counts). */
const dimMetric = (unit, { m2m = true, peer = false, ratio = false } = {}) => ({ ...fig(unit), ...(m2m ? { m2m: fig('percentage') } : {}), ...(peer ? { peerAverage: fig(unit) } : {}), ...(ratio ? { ratio: fig('percentage') } : {}) });
const dimMetrics = () => Object.fromEntries(BREAKDOWN_METRICS.map((name) => {
    const unit = /Rate$/.test(name) ? 'percentage' : /Dur/.test(name) ? 'hour' : 'cnt';
    return [name, dimMetric(unit, { peer: /Rate$|Dur/.test(name), ratio: /^should/.test(name), m2m: name !== 'lineStandardDay' })];
}));
const DIMS = {
    product: (i) => ({ productInfo: { productId: `380000000000000000${i}`, productName: `商品${i}`, productImg: `https://example.invalid/p${i}.png` } }),
    site: (i) => ({ siteInfo: { siteCode: `7000${i}`, siteName: `站点${i}`, express: { express: `zto${i}`, expressName: `快递${i}`, expressUrl: `https://example.invalid/e${i}.png` } } }),
    route: (i) => ({ sendAddress: { provinceCode: `1${i}`, provinceName: `省甲${i}`, cityCode: `11000${i}`, cityName: `市甲${i}` }, receiveAddress: { provinceCode: `2${i}`, provinceName: `省乙${i}`, cityCode: `22000${i}`, cityName: `市乙${i}` } }),
};
const dimRows = new Map(); // one row per (dimension, i): the fixture is built once, so the values a test expects are the ones the platform "sent"
const dimRow = (by, i) => { const k = `${by}${i}`; if (!dimRows.has(k)) dimRows.set(k, { dim: DIMS[by](i), ...dimMetrics() }); return dimRows.get(k); };
const dimAnswer = (by) => (rows, total, page, size) => envelope({ dataList: rows, total, page, pageSize: size, dataUpdateTime: UPDATE });

// ---- overview -------------------------------------------------------------------------------------------------------------------

const overviewBody = () => ({ dateType: '7d', endDate: '20260928', judgeMode: true, industryCompareLevel: 'base' });

readMatrix({
    command: 'logistics-overview', mod: overview, path: '/shopuser/support/getTimelinessOverview', post: true, expectedBody: overviewBody, expectedHeaders: HEADERS,
    answer: overviewAnswer,
    expectResult: (r) => {
        assert.deepEqual(r.window, { dateType: '7d', dateTypeName: '近7天', begin: '2026-09-22', end: '2026-09-28' });
        assert.equal(r.updatedTimestamp, UPDATE);
        assert.equal(r.updatedAt, '2026-09-21 22:13:20');
        assert.deepEqual(r.stages.map((s) => s.stage), ['shipStage', 'collectStage', 'arriveStage']);
        assert.deepEqual(r.stages.map((s) => s.metrics.map((m) => m.key)), [['rate', 'duration', 'timeoutCnt', 'stockoutRate', 'stockoutOrderCnt'], ['rate', 'duration', 'timeoutCnt'], ['rate', 'duration', 'transTimeoutCnt', 'dispatchTimeoutCnt', 'signTimeoutCnt']]);
        for (const s of r.stages) {
            for (const m of s.metrics) {
                const src = OVERVIEW_DATA[s.stage][m.key];
                assert.deepEqual(m, {
                    key: m.key, value: src.value, unit: src.unit, m2m: src.m2m ?? null,
                    peer: { value: src.peerAverage.value, unit: src.peerAverage.unit, m2m: src.peerAverage.m2m },
                    ratio: null, denominator: src.denominator ?? null,
                }, `${s.stage}.${m.key}`);
            }
        }
        // the two shapes the capture had: a metric without m2m (null, not 0) and a rate with its denominator
        const ship = r.stages[0].metrics;
        assert.equal(ship.find((m) => m.key === 'timeoutCnt').m2m, null);
        assert.equal(typeof ship.find((m) => m.key === 'rate').denominator, 'number');
        assert.equal(ship.find((m) => m.key === 'duration').denominator, null);
    },
    breakers: {
        'shipStage missing': (a) => { delete a.data.shipStage; },
        'collectStage null': (a) => { a.data.collectStage = null; },
        'arriveStage a list': (a) => { a.data.arriveStage = []; },
        'a stage with no metric': (a) => { a.data.collectStage = {}; },
        'a captured metric missing': (a) => { delete a.data.shipStage.timeoutCnt; },
        'a metric that is not an object': (a) => { a.data.shipStage.rate = 5; },
        'a metric without value': (a) => { delete a.data.shipStage.rate.value; },
        'a value that is text': (a) => { a.data.shipStage.rate.value = '92.5'; },
        'a value that is null': (a) => { a.data.shipStage.rate.value = null; },
        'a metric without unit': (a) => { delete a.data.shipStage.duration.unit; },
        'a unit that is empty': (a) => { a.data.shipStage.duration.unit = ''; },
        'a unit that is a number': (a) => { a.data.shipStage.duration.unit = 3; },
        'peerAverage missing (every overview metric carried it)': (a) => { delete a.data.collectStage.rate.peerAverage; },
        'peerAverage null': (a) => { a.data.collectStage.rate.peerAverage = null; },
        'peerAverage in another unit': (a) => { a.data.collectStage.duration.peerAverage.unit = 'cnt'; },
        'peerAverage without value': (a) => { delete a.data.collectStage.duration.peerAverage.value; },
        'm2m that is text': (a) => { a.data.shipStage.rate.m2m = '3%'; },
        'm2m without unit': (a) => { delete a.data.shipStage.rate.m2m.unit; },
        'peer m2m without value': (a) => { delete a.data.shipStage.rate.peerAverage.m2m.value; },
        'a denominator below 0': (a) => { a.data.shipStage.rate.denominator = -1; },
        'a denominator with a fraction': (a) => { a.data.shipStage.rate.denominator = 1.5; },
        'a denominator that is text': (a) => { a.data.shipStage.rate.denominator = '120'; },
        'dataUpdateTime missing': (a) => { delete a.data.dataUpdateTime; },
        'dataUpdateTime 0': (a) => { a.data.dataUpdateTime = 0; },
        'dataUpdateTime text': (a) => { a.data.dataUpdateTime = '1790000000'; },
        'dataUpdateTime negative': (a) => { a.data.dataUpdateTime = -5; },
        'dataUpdateTime with a fraction': (a) => { a.data.dataUpdateTime = 1790000000.5; },
        'an extra stage that is not an object': (a) => { a.data.extraStage = 'x'; },
        'an extra stage that is null': (a) => { a.data.extraStage = null; },
        'an extra stage with no metric': (a) => { a.data.extraStage = {}; },
    },
});

test('logistics-overview: one more stage or metric of the same shape is read like the others (not dropped, not an error); a captured one is still required', async () => {
    const extra = damaged(overviewAnswer(), (a) => {
        a.data.lastStage = { rate: ovMetric('percentage') };
        a.data.shipStage.newCnt = ovMetric('cnt');
    });
    const r = await run(['compass', 'logistics-overview'], fakeTransport(() => extra), COMMANDS);
    assert.equal(r.code, 0, r.err);
    const stages = r.json().stages;
    assert.deepEqual(stages.map((s) => s.stage), ['shipStage', 'collectStage', 'arriveStage', 'lastStage']);
    assert.equal(stages[0].metrics.at(-1).key, 'newCnt');
    assert.equal(stages[3].metrics[0].value, extra.data.lastStage.rate.value);
});

test('logistics-overview: an unknown unit word is kept as the platform wrote it (no name is invented), a real 0 stays 0, and a peer figure is compared in the metric\'s own unit', async () => {
    const a = damaged(overviewAnswer(), (x) => {
        x.data.shipStage.duration.unit = 'minute';
        x.data.shipStage.duration.peerAverage.unit = 'minute';
        x.data.shipStage.duration.value = 0;
        x.data.shipStage.duration.m2m.value = 0;
    });
    const r = await run(['compass', 'logistics-overview'], fakeTransport(() => a), COMMANDS);
    assert.equal(r.code, 0, r.err);
    const m = r.json().stages[0].metrics.find((x) => x.key === 'duration');
    assert.equal(m.unit, 'minute');
    assert.equal(m.value, 0);
    assert.equal(m.m2m.value, 0);
    assert.equal(m.peer.unit, 'minute');
});

test('logistics-overview: the window follows the Beijing calendar — at 07:30 Beijing on the 30th (23:30 UTC on the 29th) the endDate is the 29th; on the 1st just after midnight it is the last day of the month', async () => {
    const runAt = async (iso) => {
        const fake = fakeTransport(() => overviewAnswer());
        const out = [];
        const code = await main(['compass', 'logistics-overview'], { stdout: { write: (s) => out.push(s) }, stderr: { write() {} }, env: {}, makeTransport: fake.make, commands: COMMANDS, now: () => Date.parse(iso) });
        assert.equal(code, 0);
        assert.equal(fake.box.closed, fake.box.made);
        return { body: bodyOf(fake.sent[0]), window: JSON.parse(out.join('')).window };
    };
    const a = await runAt('2026-09-29T23:30:00Z');
    assert.equal(a.body.endDate, '20260929');
    assert.deepEqual([a.window.begin, a.window.end], ['2026-09-23', '2026-09-29']);
    const b = await runAt('2026-10-01T00:30:00+08:00');
    assert.equal(b.body.endDate, '20260930');
    assert.deepEqual([b.window.begin, b.window.end], ['2026-09-24', '2026-09-30']);
});

test('logistics-overview: the request carries the captured key order and exactly the two captured headers — no x-e2e-platform, no charset on the content type', async () => {
    const fake = fakeTransport(() => overviewAnswer());
    const r = await run(['compass', 'logistics-overview'], fake, COMMANDS);
    assert.equal(r.code, 0, r.err);
    const req = fake.sent[0];
    assert.deepEqual(Object.keys(bodyOf(req)), ['dateType', 'endDate', 'judgeMode', 'industryCompareLevel']);
    assert.equal(headerOf(req, 'content-type'), 'application/json');
    assert.equal(headerOf(req, 'agw-js-conv'), 'str');
    assert.equal(headerOf(req, 'x-e2e-platform'), undefined);
    assert.equal(new URL(req.url).search, '', 'no query field at all');
});

// ---- trend ----------------------------------------------------------------------------------------------------------------------

readMatrix({
    command: 'logistics-trend', mod: trend, path: '/shopuser/support/getTimelinessTrend', post: true, expectedBody: overviewBody, expectedHeaders: HEADERS,
    answer: trendAnswer,
    expectResult: (r) => {
        assert.deepEqual(r.window, { dateType: '7d', dateTypeName: '近7天', begin: '2026-09-22', end: '2026-09-28' });
        assert.deepEqual(r.answerWindow, { begin: '2026-09-22', end: '2026-09-28', sameAsWindow: true }, 'the days the platform answered: here the days asked for');
        assert.equal(r.updatedTimestamp, UPDATE);
        assert.deepEqual(r.stages.map((s) => [s.stage, s.metrics.length]), [['shipStage', 5], ['collectStage', 3], ['arriveStage', 5]]);
        for (const s of r.stages) {
            s.metrics.forEach((m, i) => {
                const src = TREND_DATA[s.stage].metrics[i];
                assert.equal(m.key, src.metricKey);
                assert.equal(m.name, src.metricName);
                assert.equal(m.unit, src.unit);
                assert.equal(m.positiveTrendGood, src.positiveTrendGood);
                assert.deepEqual(m.series.map((x) => [x.group, x.groupType]), [['shop', 'shop'], ['industry', 'industry']]);
                m.series.forEach((line, j) => {
                    assert.deepEqual(line.points.map((p) => p.date), DAYS);
                    assert.deepEqual(line.points.map((p) => p.value), src.series[j].points.map((p) => p.value));
                });
                // the optional point fields: present where the platform sent them, null (never 0 or "") where it did not
                const shop = m.series[0].points;
                assert.equal(shop[1].momRatio, src.series[0].points[1].momRatio);
                assert.equal(shop[0].momRatio, null);
                assert.equal(shop[2].promotionLabel, src.series[0].points[2].promotionLabel);
                assert.equal(shop[3].promotionLabel, null);
            });
        }
        assert.equal(r.stages[0].metrics[0].positiveTrendGood, true);
        assert.equal(r.stages[0].metrics[1].positiveTrendGood, false);
    },
    breakers: {
        'shipStage missing': (a) => { delete a.data.shipStage; },
        'a stage that is a list': (a) => { a.data.collectStage = []; },
        'metrics missing': (a) => { delete a.data.shipStage.metrics; },
        'metrics an object': (a) => { a.data.shipStage.metrics = {}; },
        'no metric in a stage': (a) => { a.data.collectStage.metrics = []; },
        'a captured metric missing': (a) => { a.data.shipStage.metrics.shift(); },
        'a metric listed twice': (a) => { a.data.shipStage.metrics.push(JSON.parse(JSON.stringify(a.data.shipStage.metrics[0]))); },
        'a metric that is null': (a) => { a.data.shipStage.metrics[0] = null; },
        'metricKey missing': (a) => { delete a.data.shipStage.metrics[0].metricKey; },
        'metricName missing': (a) => { delete a.data.shipStage.metrics[0].metricName; },
        'unit empty': (a) => { a.data.shipStage.metrics[0].unit = ''; },
        'positiveTrendGood text': (a) => { a.data.shipStage.metrics[0].positiveTrendGood = 'true'; },
        'positiveTrendGood missing': (a) => { delete a.data.shipStage.metrics[0].positiveTrendGood; },
        'series missing': (a) => { delete a.data.shipStage.metrics[0].series; },
        'series an object': (a) => { a.data.shipStage.metrics[0].series = {}; },
        'the industry series missing': (a) => { a.data.shipStage.metrics[0].series.pop(); },
        'the shop series missing': (a) => { a.data.shipStage.metrics[0].series.shift(); },
        'a series listed twice': (a) => { a.data.shipStage.metrics[0].series[1].groupKey = 'shop'; },
        'a third series that repeats the shop line (both required groups are there)': (a) => { const s = a.data.shipStage.metrics[0].series; s.push(JSON.parse(JSON.stringify(s[0]))); },
        'groupKey missing': (a) => { delete a.data.shipStage.metrics[0].series[0].groupKey; },
        'groupType missing': (a) => { delete a.data.shipStage.metrics[0].series[0].groupType; },
        'a series that is null': (a) => { a.data.shipStage.metrics[0].series[0] = null; },
        'points missing': (a) => { delete a.data.shipStage.metrics[0].series[0].points; },
        'points an object': (a) => { a.data.shipStage.metrics[0].series[0].points = {}; },
        'six points for a seven-day window': (a) => { a.data.shipStage.metrics[0].series[0].points.pop(); },
        'eight points for a seven-day window': (a) => { const p = a.data.shipStage.metrics[0].series[1].points; p.push({ ...p[6], date: '2026-09-29' }); },
        'no point at all': (a) => { a.data.shipStage.metrics[0].series[0].points = []; },
        'a point on the wrong day': (a) => { a.data.shipStage.metrics[0].series[0].points[3].date = '2026-09-30'; },
        'two points on the same day': (a) => { const p = a.data.shipStage.metrics[0].series[0].points; p[4].date = p[3].date; },
        'a point without a date': (a) => { delete a.data.shipStage.metrics[0].series[0].points[0].date; },
        'a point that is a number': (a) => { a.data.shipStage.metrics[0].series[0].points[0] = 5; },
        'a point without value': (a) => { delete a.data.shipStage.metrics[0].series[1].points[0].value; },
        'a value that is text': (a) => { a.data.shipStage.metrics[0].series[1].points[0].value = '5'; },
        'a value that is null (not 0)': (a) => { a.data.shipStage.metrics[0].series[1].points[0].value = null; },
        'momRatio text': (a) => { a.data.shipStage.metrics[0].series[0].points[1].momRatio = '3'; },
        'promotionLabel a number': (a) => { a.data.shipStage.metrics[0].series[0].points[2].promotionLabel = 5; },
        'dataUpdateTime missing': (a) => { delete a.data.dataUpdateTime; },
        'an extra stage that is not an object': (a) => { a.data.extraStage = 1; },
        'an extra stage that is null': (a) => { a.data.extraStage = null; },
        'an extra stage with an empty metric list': (a) => { a.data.extraStage = { metrics: [] }; },
        'a point that is null': (a) => { a.data.shipStage.metrics[0].series[0].points[0] = null; },
        'a series whose metric is null': (a) => { a.data.shipStage.metrics.push(null); },
    },
});

test('logistics-trend: the request is the overview\'s body with the captured headers; a real 0 point stays 0, the empty promotion label is null, one more metric of the same shape is read', async () => {
    const a = damaged(trendAnswer(), (x) => {
        x.data.shipStage.metrics[0].series[0].points[0].value = 0;
        x.data.shipStage.metrics[0].series[0].points[2].promotionLabel = '';
        x.data.shipStage.metrics.push(trMetric('newRate', '新指标', 'percentage', true));
    });
    const fake = fakeTransport(() => a);
    const r = await run(['compass', 'logistics-trend'], fake, COMMANDS);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(bodyOf(fake.sent[0]), overviewBody());
    const ship = r.json().stages[0].metrics;
    assert.equal(ship[0].series[0].points[0].value, 0);
    assert.equal(ship[0].series[0].points[2].promotionLabel, null);
    assert.equal(ship.at(-1).key, 'newRate');
});

// ---- trend: the days the platform answered --------------------------------------------------------------------------------------
// At 02:38 on 2026-10-10 `compass logistics-trend` (its POST asks for the 7 days ending yesterday by the clock, 2026-10-09) was refused by its own answer check: SCHEMA_MISMATCH, "a point is dated
// 2026-10-02 where the window's day is 2026-10-03" (the main window's sweep, facts file compass-night-windows-facts.md section 2) - the 物流 gateway did not refuse the date as the compass_api endpoints do
// (st 100008), it answered the series of its own last day. The 物流 page has no date picker and asks no date configuration (capture logistics.json: no data_range_v2; the page code of the logistics app: none);
// it sends yesterday by the browser's clock and draws the chart from the points' OWN dates: it merges the series by each point's date, sorts them and labels the axis MM/DD from the date it found there
// (async/5838.203845d4.js @40000, function iD), whatever day it asked for. So the command reports the days the platform answered, as the page does - but it accepts nothing it cannot account for: exactly
// the seven days of the window in number, consecutive, the same in every series, ending no later than the day asked for. The days it asked for stay the result's `window`.

/** The trend answer with every point dated by `days` (by position), on every series of every metric - or, with `fn(stage, metric, series)`, a day list of its own for a series. */
function trendOn(days, fn = null) {
    return damaged(trendAnswer(), (a) => {
        for (const stage of ['shipStage', 'collectStage', 'arriveStage']) {
            for (const m of a.data[stage].metrics) {
                for (const line of m.series) {
                    const own = fn ? fn(stage, m, line) ?? days : days;
                    line.points.forEach((p, i) => { p.date = own[i]; });
                }
            }
        }
    });
}
const shifted = (n) => DAYS.map((d) => addDays(d, n));
const goTrend = (answer, argv = []) => {
    const fake = fakeTransport(() => answer);
    return run(['compass', 'logistics-trend', ...argv], fake, COMMANDS).then((r) => ({ ...r, fake }));
};

test('logistics-trend: when the platform answers the seven days ending the day before the day asked for, the result reports the days it answered - the points carry their own dates, answerWindow says so, window stays the days asked for - and one line on stderr says it', async () => {
    const r = await goTrend(trendOn(shifted(-1)));
    assert.equal(r.code, 0, r.err);
    const res = r.json();
    assert.deepEqual(res.window, { dateType: '7d', dateTypeName: '近7天', begin: '2026-09-22', end: '2026-09-28' }, 'the days asked for');
    assert.deepEqual(res.answerWindow, { begin: '2026-09-21', end: '2026-09-27', sameAsWindow: false }, 'the days the platform answered');
    for (const stage of res.stages) for (const m of stage.metrics) for (const line of m.series) assert.deepEqual(line.points.map((p) => p.date), shifted(-1), `${stage.stage} ${m.key} ${line.group}`);
    assert.deepEqual(bodyOf(r.fake.sent[0]), overviewBody(), 'what was asked is what it always was: the 7 days ending yesterday by the clock');
    assert.equal(r.err, '[ANSWER_WINDOW_DIFFERS] 罗盘物流时效趋势: the platform answered the 7 days 2026-09-21 … 2026-09-27, not the 7 days 2026-09-22 … 2026-09-28 that were asked for; the points carry the platform\'s own dates\n');
    assert.equal(r.fake.sent.length, 1);
    // the values are the platform's, read as themselves, on whatever days they are
    assert.deepEqual(res.stages[0].metrics[0].series[0].points.map((p) => p.value), TREND_DATA.shipStage.metrics[0].series[0].points.map((p) => p.value));
});

test('logistics-trend: an answer on the days asked for says answerWindow.sameAsWindow true and nothing on stderr; the days answered several days before are reported the same way as one day before', async () => {
    const same = await goTrend(trendAnswer());
    assert.equal(same.code, 0, same.err);
    assert.deepEqual(same.json().answerWindow, { begin: '2026-09-22', end: '2026-09-28', sameAsWindow: true });
    assert.equal(same.err, '');
    const older = await goTrend(trendOn(shifted(-3)));
    assert.equal(older.code, 0, older.err);
    assert.deepEqual(older.json().answerWindow, { begin: '2026-09-19', end: '2026-09-25', sameAsWindow: false });
    assert.match(older.err, /^\[ANSWER_WINDOW_DIFFERS\] 罗盘物流时效趋势: the platform answered the 7 days 2026-09-19 … 2026-09-25, not the 7 days 2026-09-22 … 2026-09-28 that were asked for/);
    assert.equal(older.err.split('\n').filter(Boolean).length, 1, 'one line, not one per series');
});

test('logistics-trend: consecutive days are consecutive on the calendar, not by digits - across a month boundary the answered days are reported, and a day that only looks like the next one is refused', async () => {
    // 2026-10-03 10:00 Beijing: the days asked for are 2026-09-26 … 2026-10-02; the platform answers the seven days ending 2026-10-01
    const at = async (answer) => {
        const fake = fakeTransport(() => answer);
        const out = [];
        const err = [];
        const code = await main(['compass', 'logistics-trend'], { stdout: { write: (x) => out.push(x) }, stderr: { write: (x) => err.push(x) }, env: {}, makeTransport: fake.make, commands: COMMANDS, now: () => Date.parse('2026-10-03T10:00:00+08:00') });
        return { code, out: out.join(''), err: err.join(''), fake };
    };
    const crossing = ['2026-09-25', '2026-09-26', '2026-09-27', '2026-09-28', '2026-09-29', '2026-09-30', '2026-10-01'];
    const ok = await at(trendOn(crossing));
    assert.equal(ok.code, 0, ok.err);
    assert.equal(bodyOf(ok.fake.sent[0]).endDate, '20261002');
    assert.deepEqual(JSON.parse(ok.out).window, { dateType: '7d', dateTypeName: '近7天', begin: '2026-09-26', end: '2026-10-02' });
    assert.deepEqual(JSON.parse(ok.out).answerWindow, { begin: '2026-09-25', end: '2026-10-01', sameAsWindow: false });
    const exact = await at(trendOn(['2026-09-26', '2026-09-27', '2026-09-28', '2026-09-29', '2026-09-30', '2026-10-01', '2026-10-02']));
    assert.equal(exact.code, 0, exact.err);
    assert.deepEqual(JSON.parse(exact.out).answerWindow, { begin: '2026-09-26', end: '2026-10-02', sameAsWindow: true });
    assert.equal(exact.err, '');
    // 09-30 followed by 10-02 is a gap, 09-30 followed by 10-01 is not; the digits alone would call 10-01 after 09-30 "not +1"
    const gap = await at(trendOn(['2026-09-25', '2026-09-26', '2026-09-27', '2026-09-28', '2026-09-29', '2026-09-30', '2026-10-02']));
    assert.equal(gap.code, 1);
    assert.match(gap.err, /SCHEMA_MISMATCH/);
});

test('logistics-trend: --raw keeps the platform\'s whole answer and still says which days it covers', async () => {
    const answer = trendOn(shifted(-1));
    const r = await goTrend(answer, ['--raw']);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().response, answer);
    assert.deepEqual(r.json().answerWindow, { begin: '2026-09-21', end: '2026-09-27', sameAsWindow: false });
    assert.deepEqual(r.json().window, { dateType: '7d', dateTypeName: '近7天', begin: '2026-09-22', end: '2026-09-28' });
    assert.equal(r.json().stages, undefined);
    assert.match(r.err, /^\[ANSWER_WINDOW_DIFFERS\]/);
});

test('logistics-trend: what the check does not accept stays SCHEMA_MISMATCH - a series that ends after the day asked for, days with a gap, out of order, repeated, not calendar days, series that disagree - and nothing is printed, not even the note', async () => {
    const gap = DAYS.map((d, i) => (i < 3 ? d : addDays(d, 1))).slice(0, 7); // 09-22, 09-23, 09-24, 09-26 … 09-29: a day missing, and it ends after the day asked for
    const cases = {
        'the series end one day after the day asked for': trendOn(shifted(1)),
        'the series end a week after the day asked for': trendOn(shifted(7)),
        'seven days with a day missing, ending on the day asked for': trendOn(['2026-09-21', '2026-09-22', '2026-09-23', '2026-09-25', '2026-09-26', '2026-09-27', '2026-09-28']),
        'a gap inside seven days that end before the day asked for': trendOn(['2026-09-20', '2026-09-21', '2026-09-22', '2026-09-24', '2026-09-25', '2026-09-26', '2026-09-27']),
        'a gap that moves the end past the day asked for': trendOn(gap),
        'seven days in descending order': trendOn([...DAYS].reverse()),
        'seven days out of order': trendOn(['2026-09-23', '2026-09-22', '2026-09-24', '2026-09-25', '2026-09-26', '2026-09-27', '2026-09-28']),
        'a day twice': trendOn(['2026-09-22', '2026-09-22', '2026-09-24', '2026-09-25', '2026-09-26', '2026-09-27', '2026-09-28']),
        'a date that is not a calendar day': trendOn(['2026-09-22', '2026-09-23', '2026-09-24', '2026-09-25', '2026-09-26', '2026-09-27', '2026-02-30']),
        // JavaScript's Date takes 2026-02-29 for March 1st: here the digits "go on" as consecutive days only if that day is believed - nothing else is wrong with the series
        'a date that does not exist, where the days go on as if it did': trendOn(['2026-02-27', '2026-02-28', '2026-02-29', '2026-03-02', '2026-03-03', '2026-03-04', '2026-03-05']),
        'a date in another form': trendOn(DAYS.map((d) => d.replace(/-/g, '/'))),
        'a date without leading zeros': trendOn(DAYS.map((d) => d.replace('-09-2', '-9-2'))),
        'a date that is a number': trendOn(DAYS.map((d) => Number(d.replace(/-/g, '')))),
        'the industry line on other days than the shop line': trendOn(DAYS, (stage, m, line) => (line.groupKey === 'industry' ? shifted(-1) : null)),
        'one metric on other days than the others': trendOn(DAYS, (stage, m) => (stage === 'collectStage' && m.metricKey === 'collectRate' ? shifted(-1) : null)),
        'one stage on other days than the others': trendOn(DAYS, (stage) => (stage === 'arriveStage' ? shifted(-2) : null)),
        'six points on days that would end before the day asked for': damaged(trendOn(shifted(-1)), (a) => { a.data.shipStage.metrics[0].series[0].points.pop(); }),
        'six points in every series (a shorter window than the seven asked for)': damaged(trendOn(shifted(-1)), (a) => {
            for (const stage of ['shipStage', 'collectStage', 'arriveStage']) for (const m of a.data[stage].metrics) for (const line of m.series) line.points.pop();
        }),
        'eight points': damaged(trendAnswer(), (a) => { const p = a.data.shipStage.metrics[0].series[0].points; p.push({ ...p[6], date: '2026-09-29' }); }),
    };
    for (const [what, answer] of Object.entries(cases)) {
        const r = await goTrend(answer);
        assert.equal(r.code, 1, `${what}: ${r.err}`);
        assert.match(r.err, /SCHEMA_MISMATCH/, what);
        assert.equal(r.out, '', `${what}: nothing is printed as a result`);
        assert.doesNotMatch(r.err, /ANSWER_WINDOW_DIFFERS/, `${what}: a refused answer is not described as a window`);
    }
});

test('logistics-trend: the help says that the platform may answer other days than the ones asked for, what is accepted and what the result reports', () => {
    const h = trend.help;
    assert.match(h, /answerWindow/);
    assert.match(h, /sameAsWindow/);
    assert.match(h, /\[ANSWER_WINDOW_DIFFERS\]/);
    assert.match(h, /consecutive/);
    assert.match(h, /no later than the day/);
    assert.match(h, /02:38 on 2026-10-10/);
    assert.match(h, /has no date picker/);
});

// ---- timeout counts ---------------------------------------------------------------------------------------------------------------

readMatrix({
    command: 'logistics-timeout', mod: timeout, path: '/shopuser/support/getTimeoutOrderCount', expectedQuery: () => ({}), expectedHeaders: { 'Agw-Js-Conv': 'str' },
    answer: timeoutAnswer,
    expectResult: (r) => {
        assert.equal(r.window, undefined, 'the page sends no window');
        assert.equal(r.updatedTimestamp, UPDATE);
        assert.equal(r.updatedAt, '2026-09-21 22:13:20');
        assert.equal(r.hasFulfillmentTimeoutOrder, true);
        assert.deepEqual(r.stages, [
            { stage: 'pending_ship', name: '待发货', description: '描述一', indicators: [{ name: '指标一', description: '说明一', timeoutOrderCount: 7, link: 'https://example.invalid/a?x=1' }, { name: '指标二', description: '说明二', timeoutOrderCount: 0, link: 'https://example.invalid/b?x=2' }] },
            { stage: 'collect', name: '揽收', description: '描述二', indicators: [{ name: '指标三', description: '说明三', timeoutOrderCount: 12, link: 'https://example.invalid/c?x=3' }] },
            { stage: 'delivery', name: '派送', description: '描述三', indicators: [] },
        ]);
    },
    breakers: {
        'stageList missing': (a) => { delete a.data.stageList; },
        'stageList an object': (a) => { a.data.stageList = {}; },
        'a stage that is null': (a) => { a.data.stageList[0] = null; },
        'stageKey missing': (a) => { delete a.data.stageList[0].stageKey; },
        'stageKey empty': (a) => { a.data.stageList[0].stageKey = ''; },
        'a stage listed twice': (a) => { a.data.stageList[1].stageKey = 'pending_ship'; },
        'stageName missing': (a) => { delete a.data.stageList[0].stageName; },
        'stageDesc a number': (a) => { a.data.stageList[0].stageDesc = 5; },
        'indicators missing': (a) => { delete a.data.stageList[0].indicators; },
        'indicators an object': (a) => { a.data.stageList[0].indicators = {}; },
        'an indicator that is null': (a) => { a.data.stageList[0].indicators[0] = null; },
        'a count missing': (a) => { delete a.data.stageList[0].indicators[0].timeOutOrderCount; },
        'a count that is text': (a) => { a.data.stageList[0].indicators[0].timeOutOrderCount = '7'; },
        'a count with a fraction': (a) => { a.data.stageList[0].indicators[0].timeOutOrderCount = 7.5; },
        'a negative count': (a) => { a.data.stageList[0].indicators[0].timeOutOrderCount = -1; },
        'a count above 2^53': (a) => { a.data.stageList[0].indicators[0].timeOutOrderCount = 9007199254740993; },
        'indicatorName missing': (a) => { delete a.data.stageList[0].indicators[0].indicatorName; },
        'jumpUrl missing': (a) => { delete a.data.stageList[0].indicators[0].jumpUrl; },
        'updateTime missing': (a) => { delete a.data.updateTime; },
        'updateTime 0': (a) => { a.data.updateTime = 0; },
        'the flag missing': (a) => { delete a.data.hasFulfillmentTimeoutOrder; },
        'the flag text': (a) => { a.data.hasFulfillmentTimeoutOrder = 'true'; },
    },
});

test('logistics-timeout: the flag and the counts are reported side by side and never derived from each other — a false flag with counts, and a true flag with all zeros, are both passed on as sent', async () => {
    const a = damaged(timeoutAnswer(), (x) => { x.data.hasFulfillmentTimeoutOrder = false; });
    const r = await run(['compass', 'logistics-timeout'], fakeTransport(() => a), COMMANDS);
    assert.equal(r.json().hasFulfillmentTimeoutOrder, false);
    assert.equal(r.json().stages[0].indicators[0].timeoutOrderCount, 7);
    const zero = damaged(timeoutAnswer(), (x) => { for (const s of x.data.stageList) for (const i of s.indicators) i.timeOutOrderCount = 0; });
    const z = await run(['compass', 'logistics-timeout'], fakeTransport(() => zero), COMMANDS);
    assert.equal(z.json().hasFulfillmentTimeoutOrder, true);
    assert.deepEqual(z.json().stages.flatMap((s) => s.indicators.map((i) => i.timeoutOrderCount)), [0, 0, 0]);
});

test('logistics-timeout: an empty stage list is a list (not a changed answer); a stage without indicators keeps its place', async () => {
    const none = damaged(timeoutAnswer(), (x) => { x.data.stageList = []; });
    const r = await run(['compass', 'logistics-timeout'], fakeTransport(() => none), COMMANDS);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().stages, []);
});

// ---- breakdown --------------------------------------------------------------------------------------------------------------------

for (const by of Object.keys(DIMENSIONS)) {
    const dim = DIMENSIONS[by];
    listMatrix({
        command: 'logistics-breakdown', label: `--by ${by}`, argv: ['--by', by], mod: breakdown, path: '/shopuser/support/getTimelinessDimList', pageSize: 5, window: 'last7',
        post: true, pageParam: 'page', sizeParam: 'pageSize', plainRows: true, noPageResult: true, flat: false, headers: undefined,
        expectedBody: (page, size) => ({ ...overviewBody(), dimensionType: by, orderColumn: dim.orderColumn, orderMethod: 'asc', stage: dim.stage, page, pageSize: size }),
        expectedHeaders: HEADERS, repeatMessage: /"page" is 1, not the requested 2/,
        row: (i) => dimRow(by, i + 1),
        answer: dimAnswer(by),
        listHolder: (a) => a.data, listKey: 'dataList', totalHolder: (a, parent) => (parent ? a : a.data),
        expectRows: (rows) => {
            assert.equal(rows.length, 2);
            rows.forEach((row, i) => {
                const src = dimRow(by, i + 1);
                assert.deepEqual(Object.keys(row.metrics), [...BREAKDOWN_METRICS], 'the 21 metrics, in the platform\'s order');
                for (const name of BREAKDOWN_METRICS) {
                    const m = row.metrics[name];
                    assert.equal(m.value, src[name].value, name);
                    assert.equal(m.unit, src[name].unit, name);
                    assert.deepEqual(m.m2m, src[name].m2m ?? null, `${name} m2m`);
                    assert.deepEqual(m.peer, src[name].peerAverage ? { ...src[name].peerAverage, m2m: null } : null, `${name} peer`);
                    assert.deepEqual(m.ratio, src[name].ratio ?? null, `${name} ratio`);
                    assert.equal(m.denominator, null);
                }
            });
            if (by === 'product') assert.deepEqual(rows.map((r) => r.dim), [1, 2].map((i) => ({ productId: `380000000000000000${i}`, name: `商品${i}`, image: `https://example.invalid/p${i}.png` })));
            if (by === 'site') assert.deepEqual(rows.map((r) => r.dim), [1, 2].map((i) => ({ siteCode: `7000${i}`, name: `站点${i}`, express: { code: `zto${i}`, name: `快递${i}`, url: `https://example.invalid/e${i}.png` } })));
            if (by === 'route') {
                assert.deepEqual(rows.map((r) => r.dim), [1, 2].map((i) => ({
                    from: { provinceCode: `1${i}`, province: `省甲${i}`, cityCode: `11000${i}`, city: `市甲${i}` },
                    to: { provinceCode: `2${i}`, province: `省乙${i}`, cityCode: `22000${i}`, city: `市乙${i}` },
                })));
            }
        },
        breakers: {
            'a row without dim': (a) => { delete a.data.dataList[0].dim; },
            'a row whose dim is a list': (a) => { a.data.dataList[0].dim = []; },
            'a row of another dimension (dim has none of this one\'s objects)': (a) => { a.data.dataList[0].dim = { other: {} }; },
            'a metric missing': (a) => { delete a.data.dataList[1].shipIntimeRate; },
            'the last metric missing': (a) => { delete a.data.dataList[0].lineStandardDay; },
            'a metric that is null': (a) => { a.data.dataList[0].payShipDurAvg = null; },
            'a metric value that is text': (a) => { a.data.dataList[0].shouldShipOrdCnt.value = '12'; },
            'a metric unit that is empty': (a) => { a.data.dataList[0].shouldShipOrdCnt.unit = ''; },
            'a peerAverage in another unit': (a) => { a.data.dataList[0].shipIntimeRate.peerAverage.unit = 'hour'; },
            'a ratio without value': (a) => { delete a.data.dataList[0].shouldShipOrdCnt.ratio.value; },
            'an m2m that is text': (a) => { a.data.dataList[0].shouldShipOrdCnt.m2m = '5'; },
            'page echoes another page': (a) => { a.data.page = 2; },
            'page missing': (a) => { delete a.data.page; },
            'pageSize echoes another size': (a) => { a.data.pageSize = 10; },
            'pageSize missing': (a) => { delete a.data.pageSize; },
            'dataUpdateTime missing': (a) => { delete a.data.dataUpdateTime; },
            'dataUpdateTime text': (a) => { a.data.dataUpdateTime = 'now'; },
            ...(by === 'product' ? {
                'a productId that is a number above 2^53': (a) => { a.data.dataList[0].dim.productInfo.productId = 3800000000000000001; },
                'a productId that is not digits': (a) => { a.data.dataList[0].dim.productInfo.productId = 'abc'; },
                'a productId missing': (a) => { delete a.data.dataList[0].dim.productInfo.productId; },
                'a product without productInfo': (a) => { a.data.dataList[0].dim = { siteInfo: {} }; },
                'a product name that is a number': (a) => { a.data.dataList[0].dim.productInfo.productName = 5; },
            } : {}),
            ...(by === 'site' ? {
                'a siteCode that is a number': (a) => { a.data.dataList[0].dim.siteInfo.siteCode = 70001; },
                'a site without express': (a) => { delete a.data.dataList[0].dim.siteInfo.express; },
                'an express without a code': (a) => { delete a.data.dataList[0].dim.siteInfo.express.express; },
            } : {}),
            ...(by === 'route' ? {
                'a route without receiveAddress': (a) => { delete a.data.dataList[0].dim.receiveAddress; },
                'a route without sendAddress': (a) => { delete a.data.dataList[0].dim.sendAddress; },
                'a cityCode that is a number': (a) => { a.data.dataList[0].dim.sendAddress.cityCode = 110001; },
                'a province code that is not digits': (a) => { a.data.dataList[0].dim.receiveAddress.provinceCode = 'x'; },
            } : {}),
        },
        extraUsage: [['--by', 'constructor'], ['--by', '__proto__'], ['--by', 'toString'], ['--by', 'hasOwnProperty'], ['--by', 'Product'], ['--by', ''], ['--by', 'all'], ['--by']],
    });
}

test('logistics-breakdown: the default dimension is the page\'s first tab (product); each dimension sends the stage and the sort its own tab sends — and nothing else', async () => {
    const fake = fakeTransport(() => dimAnswer('product')([dimRow('product', 1)], 1, 1, 5));
    const r = await run(['compass', 'logistics-breakdown'], fake, COMMANDS);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(bodyOf(fake.sent[0]), { ...overviewBody(), dimensionType: 'product', orderColumn: 'shipIntimeRate', orderMethod: 'asc', stage: 'ship', page: 1, pageSize: 5 });
    assert.deepEqual(Object.keys(bodyOf(fake.sent[0])), ['dateType', 'endDate', 'judgeMode', 'industryCompareLevel', 'dimensionType', 'orderColumn', 'orderMethod', 'stage', 'page', 'pageSize']);
    assert.deepEqual([r.json().by, r.json().dimension, r.json().stage, r.json().order], ['product', '商品维度', 'ship', { column: 'shipIntimeRate', method: 'asc' }]);
    const combos = Object.fromEntries(Object.entries(DIMENSIONS).map(([k, d]) => [k, [d.stage, d.orderColumn]]));
    assert.deepEqual(combos, { product: ['ship', 'shipIntimeRate'], site: ['collect', 'collectIntimeRate'], route: ['sign', 'lineArriveOntimeRate'] });
    assert.equal(new URL(fake.sent[0].url).search, '', 'the POST read has no query field');
});

test('logistics-breakdown: the result names the platform\'s update time (the first page\'s) and its own total; a second page is a second POST with page 2 in the body', async () => {
    const pool = [1, 2, 3].map((i) => dimRow('product', i));
    const fake = fakeTransport((req) => {
        const b = bodyOf(req);
        return dimAnswer('product')(pool.slice((b.page - 1) * b.pageSize, b.page * b.pageSize), pool.length, b.page, b.pageSize);
    });
    const r = await run(['compass', 'logistics-breakdown', '--page-size', '2', '--max-pages', '2'], fake, COMMANDS);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(fake.sent.map((q) => [bodyOf(q).page, bodyOf(q).pageSize]), [[1, 2], [2, 2]]);
    const res = r.json();
    assert.equal(res.total, 3);
    assert.equal(res.returned, 3);
    assert.equal(res.complete, true);
    assert.equal(res.updatedTimestamp, UPDATE);
    assert.equal(res.updatedAt, '2026-09-21 22:13:20');
    assert.deepEqual(res.rows.map((x) => x.dim.productId), pool.map((x) => x.dim.productInfo.productId));
});

test('logistics-breakdown: routes and sites are told apart by their whole identity — the same city on two routes, or the same site code of two express companies, are two rows, not a duplicate', async () => {
    const r1 = dimRow('route', 1);
    const r2 = dimRow('route', 2);
    r2.dim.sendAddress.cityCode = r1.dim.sendAddress.cityCode; // same origin city, another destination
    const routes = await run(['compass', 'logistics-breakdown', '--by', 'route'], fakeTransport(() => dimAnswer('route')([r1, r2], 2, 1, 5)), COMMANDS);
    assert.equal(routes.code, 0, routes.err);
    assert.equal(routes.json().complete, true);
    assert.equal(routes.json().duplicateIds, undefined);
    const s1 = dimRow('site', 1);
    const s2 = dimRow('site', 2);
    s2.dim.siteInfo.siteCode = s1.dim.siteInfo.siteCode; // same code, another express company
    const sites = await run(['compass', 'logistics-breakdown', '--by', 'site'], fakeTransport(() => dimAnswer('site')([s1, s2], 2, 1, 5)), COMMANDS);
    assert.equal(sites.json().complete, true);
    assert.equal(sites.json().duplicateIds, undefined);
    // the very same route twice IS a duplicate: listed, and the read is not complete
    const dup = await run(['compass', 'logistics-breakdown', '--by', 'route'], fakeTransport(() => dimAnswer('route')([r1, JSON.parse(JSON.stringify(r1))], 2, 1, 5)), COMMANDS);
    assert.equal(dup.code, 0, dup.err);
    assert.equal(dup.json().complete, false);
    assert.equal(dup.json().duplicateIds.length, 1);
});

test('logistics-breakdown: the fixture tells its fields apart — every metric of a row holds its own value', () => {
    const row = dimRow('product', 1);
    const values = BREAKDOWN_METRICS.map((n) => row[n].value);
    assert.equal(new Set(values).size, values.length);
    const all = [...values, ...BREAKDOWN_METRICS.flatMap((n) => [row[n].m2m?.value, row[n].peerAverage?.value, row[n].ratio?.value].filter((v) => v !== undefined))];
    assert.equal(new Set(all).size, all.length, 'value, m2m, peer and ratio of every metric are all different numbers');
    // every enumeration of the fixture: the three unit words, both shapes of an optional part
    assert.deepEqual([...new Set(BREAKDOWN_METRICS.map((n) => row[n].unit))].sort(), ['cnt', 'hour', 'percentage']);
    assert.ok(BREAKDOWN_METRICS.some((n) => row[n].m2m === undefined) && BREAKDOWN_METRICS.some((n) => row[n].m2m !== undefined));
    assert.ok(BREAKDOWN_METRICS.some((n) => row[n].peerAverage === undefined) && BREAKDOWN_METRICS.some((n) => row[n].peerAverage !== undefined));
    assert.ok(BREAKDOWN_METRICS.some((n) => row[n].ratio === undefined) && BREAKDOWN_METRICS.some((n) => row[n].ratio !== undefined));
    const ov = OVERVIEW_DATA;
    const ovValues = Object.values(OVERVIEW_STAGES).flat().length;
    assert.equal(ovValues, 13);
    assert.equal(Object.values(TREND_STAGES).flat().length, 13);
    assert.equal(new Set(Object.entries(ov).filter(([k]) => k !== 'dataUpdateTime').flatMap(([, s]) => Object.values(s).map((m) => m.value))).size, 13, 'the 13 overview values are distinct');
});

// ---- the family ----------------------------------------------------------------------------------------------------------------

test('every logistics command names itself, is a read command (no --execute) and states the window, the units and what was not verified in its help', () => {
    for (const [name, mod] of Object.entries(COMMANDS.compass)) {
        assert.match(mod.help.split('\n')[0], new RegExp(`^dy compass ${name} — .* \\(read only\\)$`), name);
        assert.match(mod.help, /Not verified/, name);
        assert.equal(Object.hasOwn(mod.options, 'execute'), false, name);
        assert.match(mod.help, /--transport <t>/, name);
    }
    for (const name of ['logistics-overview', 'logistics-trend', 'logistics-breakdown']) assert.match(COMMANDS.compass[name].help, /7d/, name);
    assert.match(overview.help, /m2m/);
    assert.match(overview.help, /percentage/);
    assert.match(breakdown.help, /shipIntimeRate/);
    assert.match(timeout.help, /no order, buyer or address/);
});

test('the four logistics requests go to the /shopuser/support gateway of the compass origin only, and only the two POST-read headers of the capture are set', async () => {
    for (const [name, answer] of [['logistics-overview', overviewAnswer], ['logistics-trend', trendAnswer], ['logistics-timeout', timeoutAnswer]]) {
        const fake = fakeTransport(() => answer());
        const r = await run(['compass', name], fake, COMMANDS);
        assert.equal(r.code, 0, r.err);
        const url = new URL(fake.sent[0].url);
        assert.equal(url.origin, 'https://compass.jinritemai.com', name);
        assert.match(url.pathname, /^\/shopuser\/support\/get(Timeliness(Overview|Trend)|TimeoutOrderCount)$/, name);
        assert.equal(headerOf(fake.sent[0], 'x-e2e-platform'), undefined, name);
        assert.deepEqual(query(fake.sent[0]), {}, name);
    }
});
