// The redone 总览 and 商品总览 commands — shop-data and item-data — end to end against the simulated gateway (test/support/datacenter-platform.mjs): the 服务雷达 the platform answers
// as ONE merged block for four asked blocks (count 0 beside four rows that each hold a different measure), the real-time cards whose "compared" is yesterday's whole day, the
// hourly chart whose future hours carry no figures, the 商品排行 that repeats its page (not its sort) in the filter.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as shopCmd from '../src/commands/shop-data.mjs';
import * as itemCmd from '../src/commands/item-data.mjs';
import { NOW_TIME, RADAR_NAMES, gateway, harness } from './support/datacenter-platform.mjs';

const runWith = async (cmd, opts, cfg = {}) => { const h = harness(gateway(cfg)); const out = await cmd.run(opts, h.ctx); return { out, h, r: out.result }; };
const usage = (e) => e.code === 'USAGE' && e.exitCode === 2;
const section = (r, name) => r.sections.find((s) => s.name === name);
const blockOf = (r, name, i = 0) => section(r, name).blocks[i];
const typeOf = (x) => new URLSearchParams(x.search).get('type');
async function refused(cmd, opts, check = usage) {
    const h = harness(gateway());
    let made = 0;
    const factory = h.ctx.transportFactory;
    h.ctx.transportFactory = (...a) => { made += 1; return factory(...a); };
    await assert.rejects(() => cmd.run(opts, h.ctx), check, JSON.stringify(opts));
    assert.equal(made, 0, `${JSON.stringify(opts)}: refused only after asking for a transport`);
}

// ════════ 总览 ════════

test('shop-data: the 总览 page\'s requests — the overall, then the service radar and overall in the aggregate form; each answer read as the ONE block it comes as', async () => {
    const { h, r } = await runWith(shopCmd, {});
    assert.deepEqual(h.seen.map(typeOf), ['sellerCarrierChannelOverall', 'expressRankDataV2', 'serviceExpressOverall']);
    assert.deepEqual(h.seen[1].body.requestBody.conditions, { aggregateType: 'single_data:flat_table', blockKey: 'service_radar', blockName: '服务雷达' });
    assert.equal(h.seen[1].body.type, undefined);
    assert.deepEqual(h.seen[0].body.requestBody.blockElements[0].filterMap, { dateSelectType: 'recent_30', dateType: 3, sellerManageType: 'all' }, 'the page\'s own default: 30 days');
    const radar = blockOf(r, 'radar');
    assert.equal(radar.blockKey, 'service_radar');
    assert.deepEqual(radar.asked, ['expressRankDataV2', 'afterSaleRankDataV2', 'goodsReviewRankDataV2', 'csRankDataV2']);
    assert.deepEqual(radar.rows.map((x) => x.name), RADAR_NAMES);
    assert.equal(radar.count, null, 'the merged block\'s count 0 is not its row count');
    assert.ok(radar.notes.some((n) => /count \(0\) is not its row count/.test(n)));
    assert.deepEqual(radar.rowUnits.map((u) => [u.metric, u.unit]), [['avgPackageShipMinusPayDuration', 'hour'], ['avgRefundSuccessDuration', 'hour'], ['avgReviewScore', 'count'], ['replyInThreeMinsRate', 'fraction']]);
    assert.ok(radar.columns.filter((c) => ['data', 'max', 'avgCategory'].includes(c.key)).every((c) => c.unitPerRow && c.unit === null && !c.unitHint), 'a column of mixed measures has no unit of its own, and no name hint');
    assert.equal(radar.peer.reading, 'inferred');
    assert.equal(blockOf(r, 'service').blockKey, 'service_overall');
    assert.deepEqual(r.problems, []);
});

test('shop-data --trend: the overall goes with its trend, the service trend comes as one merged trend; --check-missing says why it does not read the merged trend\'s days', async () => {
    const plain = await runWith(shopCmd, { trend: true });
    assert.deepEqual(plain.h.seen.map(typeOf), ['sellerCarrierChannelOverall', 'expressRankDataV2', 'serviceExpressOverall', 'serviceExpressTrend']);
    const { h, r } = await runWith(shopCmd, { trend: true, 'check-missing': true }, { zeroDays: ['2026-09-20'] });
    assert.deepEqual(h.seen.map(typeOf), ['sellerCarrierChannelOverall', 'sellerCarrierChannelOverall', 'expressRankDataV2', 'serviceExpressOverall', 'serviceExpressTrend'], 'the one all-zero day of the overall trend is read as its 1-day summary');
    assert.deepEqual(h.seen[0].body.requestBody.blockElements.map((e) => e.blockKey), ['sellerCarrierChannelOverall', 'sellerCarrierChannelTrend']);
    assert.equal(blockOf(r, 'service-trend').blockKey, 'service_trend');
    assert.equal(blockOf(r, 'service-trend').rows.length, 30);
    assert.match(blockOf(r, 'service-trend').missingCheck.unavailable, /one merged block/);
    const only = await runWith(shopCmd, { trend: true, 'check-missing': true, sections: ['service-trend'] }, { zeroDays: ['2026-09-20'] });
    assert.match(only.r.filtersChecked.find((f) => f.filter === 'check-missing').why, /1 trend\(s\) could not be checked: the trend comes as one merged block/, 'not "no row is all zeros" when the zero rows are in a trend that cannot be checked');
    assert.ok(blockOf(r, 'overall', 1).missingCheck.checked >= 1, 'the overall\'s own trend is checked as before');
});

test('shop-data: a radar row this view does not know is reported; an aggregate answered without its merged block is a changed answer', async () => {
    const odd = await runWith(shopCmd, { sections: ['radar'] }, { radarName: ['揽收时长'] });
    assert.ok(odd.r.problems.some((p) => /row 0: name "揽收时长" is not one of the rows this view knows/.test(p)), odd.r.problems.join('\n'));
    const gw = gateway();
    const noMerge = harness((x) => (x.body?.requestBody?.conditions ? { code: 0, success: true, msg: '成功', data: [] } : gw(x)));
    await assert.rejects(() => shopCmd.run({ sections: ['service'] }, noMerge.ctx), (e) => e.code === 'SCHEMA_MISMATCH' && /no block service_overall/.test(e.message));
});

test('shop-data --check-comparison: the merged service overall is compared through the same aggregate form, read for the previous window', async () => {
    const { h, r } = await runWith(shopCmd, { sections: ['service'], 'check-comparison': true, date: '2026-09-01..2026-09-07' });
    assert.ok(h.seen.length >= 2);
    for (const x of h.seen) assert.equal(x.body.requestBody.conditions?.blockKey, 'service_overall', 'every read of it is the aggregate form');
    for (const element of h.seen[1].body.requestBody.blockElements) assert.deepEqual(element.filterMap, { dateType: 0, dateSelectType: 'custom', startDate: '2026-08-25', endDate: '2026-08-31' }, `${element.blockKey}: every asked block carries the previous window`);
    assert.equal(h.seen[1].body.requestBody.blockElements.length, 4);
    const c = blockOf(r, 'service').comparisonCheck;
    assert.ok(c && !c.unavailable, JSON.stringify(c));
    assert.equal(r.filtersChecked.find((f) => f.filter === 'check-comparison').blocks_checked, 1);
});

// ════════ 实时 ════════

test('shop-data --view realtime: the cards (today so far; "compared" is yesterday\'s whole day) and the hourly running totals, held to each other', async () => {
    const { h, r } = await runWith(shopCmd, { view: 'realtime' });
    assert.deepEqual(h.seen.map((x) => `${x.method} ${x.path}${x.search}`), ['GET business_data/realtime_overview_v2', 'GET business_data/realtime_trend_v2?chartType=2&label=seller_real_income_amt']);
    const cards = blockOf(r, 'cards');
    assert.equal(cards.rows.length, 33);
    assert.deepEqual(cards.rows.slice(0, 3).map((x) => [x.metric, x.name, x.shownByPage]), [['seller_real_income_amt', '支付金额', true], ['note_seller_real_income_amt', '笔记支付金额', true], ['live_seller_real_income_amt', '直播支付金额', true]]);
    assert.ok(cards.rows.slice(9).every((x) => !x.shownByPage && x.name === null));
    assert.equal(cards.rows[0].unit, 'yuan');
    assert.ok(cards.notes.some((n) => /yesterday's WHOLE day, not the same hours/.test(n)));
    assert.equal(cards.period.mode, 'now');
    const hourly = blockOf(r, 'hourly');
    assert.equal(hourly.rows.length, 24);
    const hourNow = Number(NOW_TIME.slice(0, 2));
    assert.ok(hourly.rows.filter((x) => Number(x.hour) > hourNow).every((x) => x.notYetHappened && x.seller_real_income_amt === null), 'the hours that have not happened have no figures: null, not 0');
    assert.ok(hourly.rows.filter((x) => Number(x.hour) <= hourNow).every((x) => typeof x.seller_real_income_amt === 'number'));
    assert.deepEqual([hourly.checks.yesterdayWholeDay.agree, hourly.checks.todaySoFar.agree], [true, true]);
    assert.deepEqual(r.problems, []);
    // --realtime is the same run
    const alias = await runWith(shopCmd, { realtime: true });
    assert.deepEqual(alias.h.seen.map((x) => x.path), h.seen.map((x) => x.path));
    await refused(shopCmd, { realtime: true, view: 'overview' });
    await refused(shopCmd, { view: 'realtime', date: 'recent_7' });
});

test('shop-data realtime: a running total that falls, a card that is not the chart\'s last hour, a card the page shows missing from the answer', async () => {
    const fall = await runWith(shopCmd, { view: 'realtime' }, { trendFall: true });
    assert.ok(fall.r.problems.some((p) => /the cumulative seller_real_income_amt falls during yesterday/.test(p)), fall.r.problems.join('\n'));
    const off = await runWith(shopCmd, { view: 'realtime' }, { yesterdayOff: true });
    assert.ok(off.r.problems.some((p) => /yesterday's seller_real_income_amt on the card .* is not the last hour of yesterday's cumulative chart/.test(p)));
    const h = harness(gateway({ realtimeCardDrop: 'deal_order_cnt' }));
    await assert.rejects(() => shopCmd.run({ view: 'realtime' }, h.ctx), (e) => e.code === 'SCHEMA_MISMATCH' && /no figure deal_order_cnt/.test(e.message));
    const hourly = await runWith(shopCmd, { view: 'realtime', chart: 'hourly', metric: 'deal_order_cnt' });
    assert.match(hourly.h.seen[1].search, /chartType=1&label=deal_order_cnt/);
    assert.deepEqual(hourly.r.problems, [], 'an hourly chart is not a running total: no fall is held against it');
    assert.equal(blockOf(hourly.r, 'hourly').checks.yesterdayWholeDay, undefined, 'only a running total is held to the cards');
    const gap = await runWith(shopCmd, { view: 'realtime' }, { hourGap: '05' });
    assert.ok(gap.r.problems.some((p) => /today's hour 05 has no figures, and it has happened/.test(p)), gap.r.problems.join('\n'));
    const short = await runWith(shopCmd, { view: 'realtime' }, { hoursShort: true });
    assert.ok(short.r.problems.some((p) => /the yesterday hours are not 00…23 \(23:/.test(p)), short.r.problems.join('\n'));
    const noLine = harness(gateway({ trendDropKey: 'deal_order_cnt' }));
    await assert.rejects(() => shopCmd.run({ view: 'realtime', metric: 'deal_order_cnt' }, noLine.ctx), (e) => e.code === 'SCHEMA_MISMATCH' && /has no figure deal_order_cnt \(the card the chart is drawn for\)/.test(e.message));
    const missing = await runWith(shopCmd, { view: 'realtime' }, { realtimeNull: 'payRefundAmt' });
    assert.equal(blockOf(missing.r, 'cards').rows.find((x) => x.metric === 'payRefundAmt').today, null);
    assert.equal(blockOf(missing.r, 'cards').nullCells.byColumn.payRefundAmt, 1);
});

// ════════ 商品总览 ════════

test('item-data: the 商品总览 figures and the 商品排行 as the page asks them — its page repeated in the filter, its sort only in orderBy', async () => {
    const { h, r } = await runWith(itemCmd, { trend: true });
    assert.deepEqual(h.seen.map(typeOf), ['arkSellerOverallSumData', 'goodsOverallSellerNItemRankListV3']);
    assert.deepEqual(h.seen[1].body.requestBody.blockElements[0], {
        blockKey: 'goodsOverallSellerNItemRankListV3',
        filterMap: { dateSelectType: 'recent_7', dateType: 2, displayViewType: 2, idOrName: '', sellerManageType: 'all', newCarrierNameGroup: 'all', pageNo: 1, pageSize: 10 },
        orderBy: [{ field: 'payGmv', orderBy: 'desc' }], page: 1, size: 10,
    });
    assert.equal(blockOf(r, 'items').rows.length, 3);
    assert.equal(blockOf(r, 'items').rows[0].itemBasic, undefined, 'the nested item object only with --full');
    assert.deepEqual(r.problems, []);
});

test('item-data --item: sent as the page\'s search; a row is checked on its id or its name, the rest listed as not checkable', async () => {
    const { h, r } = await runWith(itemCmd, { item: 'nitemName-2', sections: ['items'] });
    assert.equal(h.seen[0].body.requestBody.blockElements[0].filterMap.idOrName, 'nitemName-2');
    const f = r.filtersChecked.find((x) => x.filter === 'item');
    assert.equal(f.rows_checked, 1);
    assert.equal(f.verdict, 'partial');
    assert.match(f.rule, /nitemId or nitemName contains the text/);
    // the ranking's rows echo the carrier and business mode they were asked for: checked on every row, and a row with another value is refused
    const echo = { sellerManageType: (row) => { row.sellerManageType = { value: '带货' }; }, newCarrierNameGroup: (row) => { row.newCarrierNameGroup = { value: '笔记' }; } };
    const picks = await runWith(itemCmd, { 'manage-type': '带货', carrier: '笔记', sections: ['items'] }, { patchRows: { goodsOverallSellerNItemRankListV3: (row) => { echo.sellerManageType(row); echo.newCarrierNameGroup(row); } } });
    assert.deepEqual([picks.h.seen[0].body.requestBody.blockElements[0].filterMap.sellerManageType, picks.h.seen[0].body.requestBody.blockElements[0].filterMap.newCarrierNameGroup], ['带货', '笔记']);
    assert.deepEqual(['carrier', 'manage-type'].map((f) => [picks.r.filtersChecked.find((x) => x.filter === f).verdict, picks.r.filtersChecked.find((x) => x.filter === f).rows_checked]), [['verified', 3], ['verified', 3]]);
    const ignored = harness(gateway({ noEcho: true }));
    await assert.rejects(() => itemCmd.run({ carrier: '笔记', sections: ['items'] }, ignored.ctx), (e) => e.code === 'SCHEMA_MISMATCH' && /newCarrierNameGroup = 笔记/.test(e.message));
});

test('item-data: a ranking without a usable count is a changed answer; --all reads every page with its page in the filter too', async () => {
    const gw = gateway();
    const noCount = harness((x) => { const a = gw(x); if (x.path === 'butterfly/data' && typeOf(x) === 'goodsOverallSellerNItemRankListV3') delete a.data[0].count; return a; });
    await assert.rejects(() => itemCmd.run({ sections: ['items'] }, noCount.ctx), (e) => e.code === 'SCHEMA_MISMATCH' && /not a row count/.test(e.message));
    const all = await runWith(itemCmd, { sections: ['items'], all: true, 'page-size': '10' }, { tableRows: { goodsOverallSellerNItemRankListV3: 23 } });
    assert.deepEqual(all.h.seen.map((x) => x.body.requestBody.blockElements[0].filterMap.pageNo), [1, 2, 3]);
    assert.equal(blockOf(all.r, 'items').rows.length, 23);
    assert.equal(blockOf(all.r, 'items').paging.complete, true);
    await refused(itemCmd, { sections: ['items'], 'page-size': '51' });
    await refused(itemCmd, { carrier: '商品卡' });
});
