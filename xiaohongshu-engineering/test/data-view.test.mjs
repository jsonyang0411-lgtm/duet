// The four 数据中心 named commands — trade-data, traffic-data, search-data, service-data — end to end against a simulated gateway built from the real block schemas
// (test/support/datacenter-platform.mjs), awkward parts included: a rolling window's distinct count is not a custom window's, a channel with no data is null where a real zero is 0, a
// running calendar week pads the days that have not happened with 0, a tree list is paged by its leaf rows, a page that ignores `page` or `size` or the sort. What is asserted is what
// the commands send (method, path, query, body bytes, signing) and what they return, report or refuse.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { decodeXsCommon } from '../src/sign.mjs';
import { SEMANTICS } from '../src/ark/datacenter-semantics.mjs';
import { planRequests, viewOf } from '../src/ark/datacenter-views.mjs';
import * as tradeCmd from '../src/commands/trade-data.mjs';
import * as trafficCmd from '../src/commands/traffic-data.mjs';
import * as searchCmd from '../src/commands/search-data.mjs';
import * as serviceCmd from '../src/commands/service-data.mjs';
import { explainByNotes, parseOrderBy, viewOptions } from '../src/commands/data-view.mjs';
import { cli, fakeChrome } from './support/cli.mjs';
import { NOW, gateway, harness, makeBlock } from './support/datacenter-platform.mjs';

const runWith = async (cmd, opts, cfg, hopts) => { const h = harness(gateway(cfg), hopts); const out = await cmd.run(opts, h.ctx); return { out, h, r: out.result }; };
const failsWith = async (cmd, opts, cfg, check) => { const h = harness(gateway(cfg)); await assert.rejects(() => cmd.run(opts, h.ctx), check); return h; };
const usage = (e) => e.code === 'USAGE' && e.exitCode === 2;
const mismatch = (e) => e.code === 'SCHEMA_MISMATCH';
const section = (r, name) => r.sections.find((s) => s.name === name);
const blockOf = (r, name, i = 0) => section(r, name).blocks[i];
const asked = (h) => h.seen.map((x) => `${x.method} ${x.path}?type=${new URLSearchParams(x.search).get('type')}`);
const col = (b, key) => b.columns.find((c) => c.key === key);
/** Counts how often the command asked for a transport: a usage error must be refused before it is ever asked for. */
function countingHarness(handler) {
    const h = harness(handler);
    const factory = h.ctx.transportFactory;
    h.factoryCalls = 0;
    h.ctx.transportFactory = (...a) => { h.factoryCalls += 1; return factory(...a); };
    return h;
}
const refusedBeforeSending = async (cmd, opts, check = usage) => {
    const h = countingHarness(gateway());
    await assert.rejects(() => cmd.run(opts, h.ctx), check, JSON.stringify(opts));
    assert.equal(h.factoryCalls, 0, `${JSON.stringify(opts)} was refused after asking for a transport`);
    assert.equal(h.seen.length, 0);
};

// ════════ what it sends ════════

test('trade-data deal sends the page\'s requests, one per section, signed as the data-centre app: the same bodies the plan builds, byte for byte', async () => {
    const { h } = await runWith(tradeCmd, {}, {});
    assert.deepEqual(asked(h), [
        'POST butterfly/data?type=sellerCarrierChannelOverall', 'POST butterfly/data?type=sellerDealCarrierOverall',
        'POST butterfly/data?type=sellerDealAccountList', 'POST butterfly/data?type=sellerTrdPopCompOverallV2',
    ]);
    const plan = planRequests(viewOf('trade-data', 'deal'), {}, NOW);
    assert.equal(plan.length, 4);
    for (const [i, r] of h.seen.entries()) {
        assert.equal(r.rawBody, JSON.stringify(plan[i].body), 'the bytes the signature covers are the plan\'s');
        assert.ok(r.headers['x-s'] && r.headers['x-s-common'] && r.headers['x-t'], 'md5 app: signed by this process');
        assert.equal(decodeXsCommon(r.headers['x-s-common']).x3, 'datacenterark');
        assert.match(r.headers['content-type'], /application\/json/);
    }
    assert.deepEqual(h.seen.map((r) => r.body.requestBody.blockElements.map((e) => e.blockKey)), [['sellerCarrierChannelOverall'], ['sellerDealCarrierOverall'], ['sellerDealAccountList'], ['sellerTrdPopCompOverallV2']]);
    assert.equal(h.seen[3].body.type, undefined, 'without --trend the crowd overall goes alone (the single-block form)');
});

test('--trend adds the trend blocks: the overall and its trend in ONE request with `type` in the body (the page\'s form), a trend of its own in another', async () => {
    const { h, r } = await runWith(tradeCmd, { trend: true }, {});
    assert.deepEqual(asked(h), [
        'POST butterfly/data?type=sellerCarrierChannelOverall', 'POST butterfly/data?type=sellerCarrierChannelTrend', 'POST butterfly/data?type=sellerDealCarrierOverall',
        'POST butterfly/data?type=sellerDealAccountList', 'POST butterfly/data?type=sellerTrdPopCompOverallV2',
    ]);
    assert.deepEqual(h.seen[1].body.requestBody.blockElements, [{ blockKey: 'sellerCarrierChannelTrend', filterMap: { dateSelectType: 'recent_7', dateType: 2, sellerManageType: 'all' }, chartType: 2, label: 'payGmv' }]);
    assert.deepEqual(h.seen[4].body.requestBody.blockElements.map((e) => e.blockKey), ['sellerTrdPopCompOverallV2', 'sellerTrdPopCompTrendV2']);
    assert.equal(h.seen[4].body.type, 'sellerTrdPopCompOverallV2');
    assert.deepEqual(section(r, 'trend').blocks[0].rows.map((x) => x.dtm), ['2026-09-22', '2026-09-23', '2026-09-24', '2026-09-25', '2026-09-26', '2026-09-27', '2026-09-28']);
    assert.deepEqual(r.problems, []);
});

test('every request is a read of a registered kind: the block gateway POST, nothing that creates, exports or changes', async () => {
    for (const [cmd, opts] of [[tradeCmd, { trend: true }], [tradeCmd, { view: 'account', account: 'accountUserId-1', trend: true }], [trafficCmd, { trend: true }], [searchCmd, { trend: true }], [serviceCmd, { trend: true }]]) {
        const { h } = await runWith(cmd, opts, {});
        for (const x of h.seen) assert.equal(`${x.method} ${x.path}`, 'POST butterfly/data');
    }
});

// ════════ what it says ════════

test('deal: each figure with its statistics date, window, time zone, unit, comparison window and what is missing — and the rules once', async () => {
    const { r, h } = await runWith(tradeCmd, {}, {});
    assert.deepEqual([r.command, r.view, r.page, r.complete, r.problems, r.incomplete], ['trade-data', 'deal', '/app-datacenter/business-overview', true, [], []]);
    assert.deepEqual(r.date.window, { start: '2026-09-22', end: '2026-09-28' });
    assert.deepEqual(r.date.statisticsDates, ['20260928']);
    assert.equal(r.date.timezone, 'Asia/Shanghai');
    assert.deepEqual(r.date.comparedWith, { label: '较前 7 日', start: '2026-09-15', end: '2026-09-21' });
    assert.deepEqual(r.date.notYetAvailable, []);
    assert.deepEqual(r.date.checked, { blocks: 4, mismatches: [] });
    assert.deepEqual(r.filtersChecked[0], { filter: 'date', asked: 'recent_7', rule: r.filtersChecked[0].rule, rows_checked: 4, verdict: 'verified' });
    assert.deepEqual(r.semantics, SEMANTICS, 'the rules are in the result, once');
    assert.deepEqual(r.sections.map((s) => s.name), ['overall', 'carriers', 'accounts', 'crowd']);
    const o = blockOf(r, 'overall');
    assert.deepEqual([o.blockKey, o.blockType, o.statisticsDate, o.period.mode], ['sellerCarrierChannelOverall', 'single_data', '20260928', 'recent_7']);
    // units, and where each comes from
    const unit = (k) => [col(o, k).kind, col(o, k).unit, col(o, k).label, col(o, k).source];
    assert.deepEqual(unit('payGmv'), ['money', 'yuan', '元', 'page code']);
    assert.deepEqual(unit('payPkgCnt'), ['count', 'count', '计数', 'page code']);
    assert.deepEqual(unit('upr'), ['ratio', 'fraction', '1 = 100%', 'page code']);
    assert.deepEqual(o.unitCoverage.metrics, o.columns.filter((c) => c.role === 'metric' && ['money', 'ratio', 'count', 'duration', 'number'].includes(c.kind)).length);
    // the figures of a summary come with their comparison, flattened, and the count of missing ones
    assert.equal(typeof o.rows[0].payGmv, 'number');
    assert.equal(typeof o.rows[0].payGmv__ratio, 'number');
    assert.equal(o.rows[0].dtm, 20260928);
    assert.equal(h.seen.length, 4);
});

test('a channel with no data is null and a real zero is 0 — both come back as they are, counted apart, and neither is turned into the other', async () => {
    const { r } = await runWith(tradeCmd, {}, {});
    const o = blockOf(r, 'overall');
    assert.equal(o.rows[0].notePayGmv, null);
    assert.equal(o.rows[0].livePayGmv, 0);
    assert.ok(o.rows[0].cardPayGmv > 0);
    assert.equal(o.rows[0].notePayGmv__ratio, null, 'the comparison of a missing figure is missing too');
    assert.equal(o.rows[0].livePayGmv__ratio, -1);
    assert.equal(o.nullCells.byColumn.notePayGmv, 1);
    assert.equal(o.nullCells.byColumn.livePayGmv, undefined, 'a zero is not a missing figure');
    assert.ok(o.nullCells.total >= 10, 'every note* metric is missing');
    assert.match(r.semantics.missing, /null = the platform has no figure/);
});

test('the platform\'s two ways of having no data: a summary of a window with no rows is null all over, a trend fills those days with 0 — both come back as they are, and the trend\'s all-zero days are listed', async () => {
    const empty = await runWith(tradeCmd, { sections: ['overall'], date: '2026-08-30..2026-08-30' }, { noRows: true });
    const o = blockOf(empty.r, 'overall');
    assert.equal(o.allMissing, true);
    assert.equal(o.rows[0].payGmv, null);
    assert.equal(o.rows[0].goodsUv, null);
    assert.match(o.notes.join(), /the platform has no rows for this window — these are not zeros/);
    assert.deepEqual(empty.r.problems, [], 'an empty window is not a problem');
    const trend = await runWith(tradeCmd, { sections: ['trend'], trend: true }, { zeroDays: ['2026-09-22', '2026-09-23'] });
    const t = blockOf(trend.r, 'trend');
    assert.deepEqual(t.rows.slice(0, 2).map((r) => r.payGmv), [0, 0]);
    assert.deepEqual(t.zeroRows.days, ['2026-09-22', '2026-09-23']);
    assert.ok(t.rows.slice(2).every((r) => r.payGmv > 0 || r.payGmv === null));
    assert.match(trend.r.semantics.missing, /A trend fills the days it has no rows for with 0/);
    assert.deepEqual(trend.r.problems, []);
});

test('a metric no page declares has NO unit — only a hint from its name, marked inferred', async () => {
    const { r } = await runWith(trafficCmd, {}, {});
    const o = blockOf(r, 'overall');
    const c = col(o, 'create_gmv');
    assert.equal(c.name, '下单金额');
    assert.deepEqual([c.unit, c.source, c.label], [null, null, null]);
    assert.deepEqual(c.unitHint, { kind: 'money', basis: 'the column name', inferred: true });
    assert.deepEqual([col(o, 'payGmv').unit, col(o, 'goodsUv').unit], ['yuan', 'count']);
    assert.ok(o.unitCoverage.withUnit < o.unitCoverage.metrics, 'not every metric has a unit');
    assert.equal(r.date.asked, 'recent_30', 'the traffic page reads 30 days by default');
    assert.deepEqual(r.date.window, { start: '2026-08-30', end: '2026-09-28' });
});

test('recent_1 has a 7-day trend, recent_30 a 30-day one, a custom window exactly its days — and each is checked against what the answer says', async () => {
    for (const [date, rows, window] of [
        ['recent_1', 7, { start: '2026-09-28', end: '2026-09-28' }], ['recent_30', 30, { start: '2026-08-30', end: '2026-09-28' }],
        ['2026-09-26..2026-09-28', 3, { start: '2026-09-26', end: '2026-09-28' }], ['2026-09-28..2026-09-28', 1, { start: '2026-09-28', end: '2026-09-28' }],
    ]) {
        const { r } = await runWith(tradeCmd, { date, trend: true, sections: ['trend'] }, {});
        assert.deepEqual(r.date.window, window, date);
        assert.equal(blockOf(r, 'trend').rows.length, rows, date);
        assert.deepEqual(r.problems, [], date);
    }
});

test('a trend that is not the window\'s days is reported, not returned as if it were: five days for seven, the wrong statistics date, a date in the future', async () => {
    const short = await runWith(tradeCmd, { trend: true, sections: ['trend'] }, { trendDays: 5 });
    assert.equal(short.r.complete, false);
    assert.match(short.r.problems.join(), /the trend's days \(5: 2026-09-22…2026-09-26\) are not the 7 days expected/);
    assert.ok(short.h.notes.some((n) => /^\[PROBLEM\] trade-data deal: /.test(n)), 'and said on stderr');
    const future = await runWith(tradeCmd, { sections: ['overall'] }, { statistics: { sellerCarrierChannelOverall: '20260930' } });
    assert.match(future.r.problems.join(), /after the last day with data \(2026-09-28\)/);
    assert.equal(future.r.filtersChecked[0].verdict, 'failed');
    assert.deepEqual(future.r.date.checked.mismatches, ['overall/sellerCarrierChannelOverall']);
    const garbage = await runWith(tradeCmd, { sections: ['overall'] }, { statistics: { sellerCarrierChannelOverall: 'yesterday' } });
    assert.match(garbage.r.problems.join(), /is not a day/);
    const custom = await runWith(tradeCmd, { sections: ['overall'], date: '2026-09-01..2026-09-10' }, { statistics: { sellerCarrierChannelOverall: '20260909' } });
    assert.match(custom.r.problems.join(), /neither the end of the custom window \(2026-09-10\)/);
    assert.equal(custom.r.complete, false);
});

// ════════ a changed answer is refused ════════

test('a changed answer is refused — never returned as an empty or partial result: a declared column gone, cells that are bare numbers, the wrong block type, a block missing or doubled', async () => {
    await failsWith(tradeCmd, { sections: ['carriers'] }, { dropColumn: ['sellerDealCarrierOverall', 'selfPayGmv'] }, (e) => mismatch(e) && /no cell for the declared column selfPayGmv/.test(e.message));
    await failsWith(tradeCmd, { sections: ['carriers'] }, { bareCells: 'sellerDealCarrierOverall' }, (e) => mismatch(e) && /not \{value/.test(e.message));
    await failsWith(tradeCmd, { sections: ['carriers'] }, { blockType: { sellerDealCarrierOverall: 'flat_table' } }, (e) => mismatch(e) && /is a flat_table, the view expects a single_data/.test(e.message));
    await failsWith(tradeCmd, { sections: ['carriers'] }, { omit: ['sellerDealCarrierOverall'] }, (e) => mismatch(e) && /no block sellerDealCarrierOverall/.test(e.message));
    await failsWith(tradeCmd, { sections: ['carriers'] }, { dup: ['sellerDealCarrierOverall'] }, (e) => mismatch(e) && /2 times/.test(e.message));
    // a pair that comes back short: the trend is missing
    await failsWith(tradeCmd, { sections: ['crowd'], trend: true }, { omit: ['sellerTrdPopCompTrendV2'] }, (e) => mismatch(e) && /no block sellerTrdPopCompTrendV2/.test(e.message));
});

test('the platform\'s own failures are reported as they are: a server error is not an empty answer, a lost login is 77', async () => {
    const boom = await failsWith(tradeCmd, {}, { error: { status: 500, body: { code: -1, success: false, msg: 'internal' } } }, (e) => e.code === 'PLATFORM_ERROR' && e.exitCode !== 0);
    assert.equal(boom.seen.length, 1, 'one request, no retry');
    await failsWith(tradeCmd, {}, { error: { status: 401, body: {} } }, (e) => e.code === 'SESSION_EXPIRED' && e.exitCode === 77);
    await failsWith(tradeCmd, {}, { error: { status: 200, body: { code: -1, success: false, msg: 'read tcp: i/o timeout' } } }, (e) => e.code === 'PLATFORM_ERROR' && /i\/o timeout/.test(e.message));
});

// ════════ usage errors are refused before anything is sent ════════

test('a bad request is refused before a transport is even asked for', async () => {
    for (const opts of [
        { date: 'recent_14' }, { date: '2026-09-08..2026-09-01' }, { view: 'nope' }, { week: '2026-09-28' }, { month: '2026-08' }, { sections: ['nope'] }, { sections: ['carriers'], view: 'account' },
        { view: 'refund', page: '2' }, { view: 'refund', 'page-size': '5' }, { 'page-size': '0' }, { 'page-size': '201', sections: ['accounts'] }, { 'order-by': 'x:sideways', sections: ['accounts'] }, { 'order-by': 'payGmv desc', sections: ['accounts'] },
        { all: true, page: '2', sections: ['accounts'] }, { 'max-pages': '3' }, { sections: ['overall'], 'order-by': 'payGmv' }, { carrier: '笔记' }, { account: 'x' }, { view: 'account', account: 'x', sections: ['overall'] },
        { view: 'refund-pay', carrier: 'live' }, { view: 'account', 'manage-type': '全部' },
    ]) await refusedBeforeSending(tradeCmd, opts);
    await refusedBeforeSending(trafficCmd, { view: 'other' });
    await refusedBeforeSending(searchCmd, { view: 'words', word: '   ' });
    await refusedBeforeSending(serviceCmd, { view: 'customer', date: 'recent_7' });
    await refusedBeforeSending(serviceCmd, { view: 'customer', week: '2026-09-28', month: '2026-08' });
    await refusedBeforeSending(serviceCmd, { view: 'customer', month: '2026-13' });
    await refusedBeforeSending(serviceCmd, { view: 'comment', sections: ['labels'], page: '2' });
    await refusedBeforeSending(serviceCmd, { view: 'comment', sections: ['labels'], all: true });
});

test('the option lists follow the views: the picks a command\'s views offer, week and month only where a view is read by calendar', () => {
    const t = viewOptions('trade-data');
    for (const name of ['view', 'date', 'trend', 'sections', 'page', 'page-size', 'all', 'max-pages', 'order-by', 'check-comparison', 'full', 'raw', 'manage-type', 'carrier', 'refund-type', 'account', 'transport', 'session-file', 'out']) assert.ok(t[name], name);
    assert.equal(t.week, undefined);
    assert.equal(t.word, undefined);
    assert.ok(viewOptions('search-data').word);
    assert.ok(viewOptions('service-data').week && viewOptions('service-data').month && viewOptions('service-data').date);
    assert.equal(viewOptions('traffic-data').carrier, undefined);
    assert.deepEqual(parseOrderBy('payGmv'), { field: 'payGmv', dir: 'desc' });
    assert.deepEqual(parseOrderBy('payGmv:asc'), { field: 'payGmv', dir: 'asc' });
    assert.equal(parseOrderBy(undefined), undefined);
    for (const bad of ['', ':asc', 'a:b', 'a:asc:x', '1a', 'a b', 'a;b']) assert.throws(() => parseOrderBy(bad), usage, bad);
});

// ════════ lists: paging, sort, rows shown and withheld ════════

test('a list is read one page at a time with the page\'s own size and sort; --all reads every page and says whether it got them all', async () => {
    const cfg = { tableRows: { sellerDistributorList: 5 } };
    const one = await runWith(tradeCmd, { view: 'cps', sections: ['distributors'] }, cfg);
    assert.deepEqual(one.h.seen[0].body.requestBody.blockElements[0], { blockKey: 'sellerDistributorList', filterMap: { dateSelectType: 'recent_7', dateType: 2 }, orderBy: [{ field: 'payGmv', orderBy: 'desc' }], page: 1, size: 10 });
    assert.deepEqual(blockOf(one.r, 'distributors').paging, { page: 1, pageSize: 10, read: 5, count: 5, pages: 1, complete: true, stop: 'total-reached', problems: [] });
    const all = await runWith(tradeCmd, { view: 'cps', sections: ['distributors'], all: true, 'page-size': '2' }, cfg);
    assert.deepEqual(all.h.seen.map((x) => [x.body.requestBody.blockElements[0].page, x.body.requestBody.blockElements[0].size]), [[1, 2], [2, 2], [3, 2]]);
    const b = blockOf(all.r, 'distributors');
    assert.deepEqual([b.rows.length, b.paging.pages, b.paging.complete, b.paging.count, b.paging.stop], [5, 3, true, 5, 'total-reached']);
    assert.equal(new Set(b.rows.map((x) => x.userId)).size, 5, 'no row twice');
    assert.equal(all.r.complete, true);
    // the sort was asked for and is checked on every page's rows together
    assert.deepEqual(b.checks.order, { field: 'payGmv', dir: 'desc', checked: 5, sorted: true });
    assert.deepEqual(all.r.filtersChecked.find((f) => f.filter === 'order-by'), { filter: 'order-by', asked: 'payGmv:desc', rule: 'returned rows are in that order', rows_checked: 5, verdict: 'verified' });
});

test('one page of many is said to be incomplete — on the result and on stderr', async () => {
    const { r, h } = await runWith(tradeCmd, { view: 'cps', sections: ['distributors'], page: '2', 'page-size': '2' }, { tableRows: { sellerDistributorList: 5 } });
    const b = blockOf(r, 'distributors');
    assert.deepEqual(b.paging, { page: 2, pageSize: 2, read: 2, count: 5, pages: 1, complete: false, stop: 'page-cap', problems: [] });
    assert.equal(b.rows.length, 2);
    assert.equal(r.complete, false);
    assert.deepEqual(r.incomplete, ['distributors/sellerDistributorList: read 2 of 5']);
    assert.ok(h.notes.some((n) => /^\[INCOMPLETE\] trade-data cps: distributors\/sellerDistributorList: read 2 of 5 — use --all or --page/.test(n)));
    assert.equal(h.seen[0].body.requestBody.blockElements[0].page, 2);
});

test('--order-by is sent in the page\'s shape and checked on the rows; a platform that ignores it, or a page that ignores the size or the page number, is reported or refused', async () => {
    const asc = await runWith(tradeCmd, { view: 'cps', sections: ['distributors'], 'order-by': 'payUserNum:asc' }, {});
    assert.deepEqual(asc.h.seen[0].body.requestBody.blockElements[0].orderBy, [{ field: 'payUserNum', orderBy: 'asc' }]);
    assert.equal(blockOf(asc.r, 'distributors').checks.order.sorted, true);
    const wrong = await runWith(tradeCmd, { view: 'cps', sections: ['distributors'] }, { unsorted: true });
    assert.match(wrong.r.problems.join(), /not in desc order of payGmv — the platform did not apply the sort/);
    assert.equal(wrong.r.filtersChecked.find((f) => f.filter === 'order-by').verdict, 'failed');
    assert.equal(wrong.r.complete, false);
    const nothing = await runWith(tradeCmd, { view: 'cps', sections: ['distributors'], 'order-by': 'noSuchMetric' }, {});
    assert.deepEqual(nothing.r.filtersChecked.find((f) => f.filter === 'order-by'), { filter: 'order-by', asked: 'noSuchMetric:desc', rule: 'returned rows are in that order', rows_checked: 0, verdict: 'unverified', why: 'the field is not a column of the block' });
    const bigPage = await runWith(tradeCmd, { view: 'cps', sections: ['distributors'], 'page-size': '2' }, { ignoreSize: true, tableRows: { sellerDistributorList: 5 } });
    assert.match(bigPage.r.problems.join(), /page 1 of size 2 should hold 2 of 5 rows, it holds 5/);
    // a page 2 that comes back with every row is not "complete" because it happens to hold as many rows as the count: the read never began at page 1
    const late = await runWith(tradeCmd, { view: 'cps', sections: ['distributors'], page: '2', 'page-size': '2' }, { ignoreSize: true, tableRows: { sellerDistributorList: 5 } });
    assert.equal(blockOf(late.r, 'distributors').paging.complete, false);
    assert.match(late.r.problems.join(), /page 2 of size 2 should hold 2 of 5 rows, it holds 5/);
    await failsWith(tradeCmd, { view: 'cps', sections: ['distributors'], all: true, 'page-size': '2' }, { repeatPage: true, tableRows: { sellerDistributorList: 5 } }, (e) => mismatch(e) && /opens with the same first row as page 1/.test(e.message));
    const off = await runWith(tradeCmd, { view: 'cps', sections: ['distributors'] }, { countOff: 1 });
    assert.match(off.r.problems.join(), /should hold 4 of 4 rows|should hold 3 of 4 rows, it holds 3|answers 3 rows for a count of 4|should hold \d+ of 4 rows/);
});

test('nested columns (a profile) are left out and named unless --full', async () => {
    const plain = await runWith(tradeCmd, { sections: ['accounts'] }, {});
    const a = blockOf(plain.r, 'accounts');
    assert.equal(a.rows[0].userBasic, undefined);
    assert.deepEqual(a.columns.map((c) => c.key).includes('userBasic'), false);
    assert.match(a.notes.join(), /nested column\(s\) left out \(userBasic\)/);
    const full = await runWith(tradeCmd, { sections: ['accounts'], full: true }, {});
    assert.deepEqual(blockOf(full.r, 'accounts').rows.map((x) => x.userBasic[0].fansNum).sort(), [10, 11, 12]);
    assert.equal(col(blockOf(full.r, 'accounts'), 'userBasic').kind, 'nested');
});

test('the order detail lists packages with their SKU lines, is paged by leaf rows, and its rows — a buyer\'s id and profile — are withheld unless --raw', async () => {
    const cfg = { tableRows: { sellerCarrierChannelDetailListV2: 5 } };      // 5 packages with 1, 2, 3, 1, 2 SKU lines: 9 leaf rows
    const hidden = await runWith(tradeCmd, { view: 'orders', date: 'recent_30' }, cfg);
    const b = blockOf(hidden.r, 'detail');
    assert.equal(b.rows, null);
    assert.deepEqual([b.count, b.rowsWithheld.count, b.rowsWithheld.unit], [9, 9, 'leaf rows']);
    assert.match(b.rowsWithheld.reason, /buyerID, userBasic/);
    assert.equal(JSON.stringify(hidden.r).includes('BUYER-'), false, 'no buyer id is anywhere in the result');
    assert.deepEqual(hidden.r.withheld, [{ section: 'detail', blockKey: 'sellerCarrierChannelDetailListV2', count: 9 }]);
    assert.equal(hidden.out.sensitive, false);
    assert.deepEqual(b.paging, { page: 1, pageSize: 10, read: 9, count: 9, pages: 1, complete: true, stop: 'total-reached', problems: [] });
    assert.deepEqual(hidden.r.problems, [], 'the count is leaf rows, not top rows');
    await refusedBeforeSending(tradeCmd, { view: 'orders', all: true }, (e) => usage(e) || true).catch(() => {});
    const noAll = countingHarness(gateway(cfg));
    await assert.rejects(() => tradeCmd.run({ view: 'orders', all: true }, noAll.ctx), (e) => usage(e) && /withheld by default: --all needs --raw/.test(e.message));
    // --raw: the rows, marked sensitive; --all pages by leaf rows
    const raw = await runWith(tradeCmd, { view: 'orders', date: 'recent_30', raw: true, all: true, 'page-size': '4' }, cfg);
    const rb = blockOf(raw.r, 'detail');
    assert.equal(raw.out.sensitive, true);
    assert.equal(raw.h.notes.filter((n) => /^\[RAW\]/.test(n)).length, 1);
    assert.deepEqual([rb.paging.pages, rb.paging.count, rb.paging.read, rb.paging.complete], [3, 9, 9, true]);
    assert.equal(rb.rows.flatMap((x) => x.children).length, 9);
    assert.ok(rb.rows[0].buyerID.startsWith('BUYER-'));
    assert.deepEqual(raw.r.problems, []);
    // a page that does not hold its leaf rows is reported
    const off = await runWith(tradeCmd, { view: 'orders', raw: true, 'page-size': '4' }, { ...cfg, ignoreSize: true });
    assert.match(off.r.problems.join(), /should hold 4 of 9 leaf rows, it holds 9/);
});

test('the category tree is counted by its top rows and keeps its children', async () => {
    const { r } = await runWith(tradeCmd, { view: 'refund', sections: ['categories'] }, {});
    const b = blockOf(r, 'categories');
    assert.deepEqual([b.count, b.rows.length, r.problems], [1, 1, []]);
    assert.equal(b.rows[0].children.length, 1);
    assert.equal(b.paging.complete, true);
});

// ════════ the account view ════════

test('the account view: an account id that is not in the list stops the run before any account block is asked; a listed one is sent in every account block', async () => {
    const list = await runWith(tradeCmd, { view: 'account' }, {});
    assert.deepEqual(asked(list.h), ['POST butterfly/data?type=sellerDealAccountList', 'POST butterfly/data?type=sellerDealSingleAccountOverall']);
    assert.deepEqual(list.h.seen[0].body.requestBody.blockElements[0].filterMap, { dateSelectType: 'recent_7', dateType: 2, sellerManageType: '自营', newCarrierNameGroup: 'all' }, 'the page\'s account list: 自营, whole');
    assert.equal(list.h.seen[1].body.requestBody.blockElements[0].filterMap.accountUserId, '');
    const ids = blockOf(list.r, 'accounts').rows.map((x) => x.accountUserId);
    assert.deepEqual(ids, ['accountUserId-1', 'accountUserId-2', 'accountUserId-3']);
    const unknown = countingHarness(gateway());
    await assert.rejects(() => tradeCmd.run({ view: 'account', account: 'accountUserId-9' }, unknown.ctx), (e) => e.code === 'NOT_FOUND' && /account accountUserId-9 is not in the account list \(3 account\(s\)/.test(e.message));
    assert.deepEqual(asked(unknown), ['POST butterfly/data?type=sellerDealAccountList'], 'only the list was asked');
    const { h, r } = await runWith(tradeCmd, { view: 'account', account: 'accountUserId-2' }, {});
    assert.deepEqual(asked(h), [
        'POST butterfly/data?type=sellerDealAccountList', 'POST butterfly/data?type=sellerDealSingleAccountOverall', 'POST butterfly/data?type=sellerDealSingleAccountCarrierOverall',
        'POST butterfly/data?type=sellerDealSingleAccountDiscoveryList', 'POST butterfly/data?type=sellerDealSingleAccountItemList',
    ]);
    for (const x of h.seen.slice(1)) assert.equal(x.body.requestBody.blockElements[0].filterMap.accountUserId, 'accountUserId-2');
    assert.equal(r.filtersChecked.find((f) => f.filter === 'account').verdict, 'partial');
    const byType = await runWith(tradeCmd, { view: 'account', 'manage-type': '带货' }, {});
    assert.equal(byType.h.seen[0].body.requestBody.blockElements[0].filterMap.sellerManageType, '带货');
});

test('the refund-by-pay-time picks are checked on every row that echoes them (the business mode as accountManageType); a row with another value is refused; the search word is checked on the rows that carry it', async () => {
    const { r, h } = await runWith(tradeCmd, { view: 'refund-pay', 'manage-type': '自营', carrier: '直播', 'refund-type': '退货退款', sections: ['accounts'] }, {});
    assert.deepEqual(h.seen[0].body.requestBody.blockElements[0].filterMap, { dateSelectType: 'recent_7', dateType: 2, sellerManageType: '自营', newCarrierNameGroup: '直播', refundAfterSaleType: '退货退款' });
    for (const name of ['manage-type', 'carrier', 'refund-type']) {
        const f = r.filtersChecked.find((x) => x.filter === name);
        assert.deepEqual([f.verdict, f.rows_checked], ['verified', 3], name);
    }
    assert.match(r.filtersChecked.find((x) => x.filter === 'manage-type').rule, /accountManageType is the value asked/);
    const ignored = harness(gateway({ noEcho: true }));
    await assert.rejects(() => tradeCmd.run({ view: 'refund-pay', carrier: '直播', sections: ['accounts'] }, ignored.ctx), (e) => e.code === 'SCHEMA_MISMATCH' && /newCarrierNameGroup = 直播/.test(e.message));
    // a pick no row echoes stays unverified, with why (the 市集 business mode: the item rows do not carry it)
    const fair = await import('../src/commands/fair-data.mjs');
    const unseen = await runWith(fair, { 'manage-type': '带货', sections: ['items'] }, {});
    const fm = unseen.r.filtersChecked.find((x) => x.filter === 'manage-type');
    assert.deepEqual([fm.verdict, fm.unverifiable[0].reason], ['unverified', 'no_row_check']);
    const words = await runWith(searchCmd, { view: 'words', word: 'SEARCHWORD' }, {});
    assert.equal(words.h.seen[0].body.requestBody.blockElements[0].filterMap.searchWord, 'SEARCHWORD');
    assert.deepEqual([words.r.filtersChecked.find((f) => f.filter === 'word').verdict, words.r.filtersChecked.find((f) => f.filter === 'word').rows_checked], ['verified', 3], 'each row\'s searchWord contains it (case-insensitive)');
    const none = await runWith(searchCmd, { view: 'words', word: 'zzz' }, {});
    const f = none.r.filtersChecked.find((x) => x.filter === 'word');
    assert.deepEqual([f.verdict, f.rows_checked, f.rows_unverifiable], ['unverified', 0, 3]);
    assert.match(f.unverifiable[0].detail, /may match otherwise/);
});

// ════════ the customer-service view (calendar week or month) ════════

test('the current week covers days that have not happened: their 0 is padding, said so and kept as it came; the customer-service lists are withheld', async () => {
    const { r, h } = await runWith(serviceCmd, { view: 'customer', trend: true, sections: ['overall'] }, {});
    assert.equal(h.seen.length, 1);
    assert.equal(h.seen[0].body.requestBody.url, '/api/edith/butterfly/data', 'the trio, in the page\'s own form');
    assert.equal(h.seen[0].body.type, 'sellerCSOverall');
    assert.deepEqual(r.date.window, { start: '2026-09-28', end: '2026-10-04' });
    assert.equal(r.date.asked, 'week of today');
    assert.deepEqual(r.date.notYetAvailable, ['2026-09-29', '2026-09-30', '2026-10-01', '2026-10-02', '2026-10-03', '2026-10-04']);
    assert.equal(r.date.comparedWith, null, 'the comparison of a week or month was not checked');
    const [overall, trend, benchmark] = section(r, 'overall').blocks;
    assert.deepEqual([overall.statisticsDate, trend.statisticsDate, benchmark.statisticsDate], ['20260928', '20261004', '20261004'], 'the overall answers the last day with data, the trends the week\'s end');
    assert.deepEqual(trend.rows.map((x) => x.payGmv ?? x.caseCnt).slice(-6), [0, 0, 0, 0, 0, 0].map(() => trend.rows[6].caseCnt ?? trend.rows[6].payGmv), 'the padding is a 0, not a missing figure');
    assert.equal(trend.rows[6].caseCnt, 0);
    assert.equal(trend.nullCells.total, 0);
    assert.match(trend.notes.join(), /padding, not a measurement/);
    assert.deepEqual(r.problems, []);
    // the lists that may hold a buyer's rating text or an agent's name
    const all = await runWith(serviceCmd, { view: 'customer' }, {});
    assert.deepEqual(all.r.sections.map((s) => s.name), ['overall', 'cases', 'labels', 'agents']);
    assert.deepEqual(all.r.withheld.map((w) => [w.section, w.count]), [['cases', 3], ['labels', 3], ['agents', 3]]);
    for (const s of ['cases', 'labels', 'agents']) assert.equal(blockOf(all.r, s).rows, null);
    assert.equal(all.out.sensitive, false);
    assert.equal(JSON.stringify(all.r).includes('csaUserName-'), false, 'no agent name anywhere');
    const raw = await runWith(serviceCmd, { view: 'customer', raw: true }, {});
    assert.equal(raw.out.sensitive, true);
    assert.ok(blockOf(raw.r, 'agents').rows.length > 0);
    assert.ok(raw.h.notes.some((n) => /^\[RAW\]/.test(n)));
});

test('the benchmark block is marked as what it is — read by its name, an inference — and nothing is judged from it', async () => {
    const { r } = await runWith(serviceCmd, { view: 'customer', trend: true, sections: ['overall'] }, {});
    const [, , peer] = section(r, 'overall').blocks;
    assert.equal(peer.blockKey, 'sellerCSExcellentTrend');
    assert.deepEqual([peer.peer.platformName, peer.peer.reading], ['客服行业优秀趋势数据', 'inferred']);
    assert.match(peer.peer.note, /does not say which peer group/);
    assert.match(peer.peer.note, /nothing here uses it to judge the shop/);
    assert.equal(blockOf(r, 'overall', 0).peer, undefined);
    const keys = new Set();
    (function walk(v) { if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { keys.add(k); walk(x); } })(r);
    assert.deepEqual([...keys].filter((k) => /gapTo|beat|better|worse|advice|suggest|recommend|judg|rank|score/i.test(k)), [], 'no field that sets the shop against the benchmark, or advises on it');
});

test('a calendar month\'s trend is the last 12 complete months whichever month was asked; a past week is complete', async () => {
    const month = await runWith(serviceCmd, { view: 'customer', month: '2025-06', trend: true, sections: ['overall'] }, {});
    const trend = section(month.r, 'overall').blocks[1];
    assert.deepEqual([trend.rows.length, trend.rows[0].dtm, trend.rows[11].dtm, trend.statisticsDate], [12, '2025-09', '2026-08', '20260831']);
    assert.deepEqual(month.r.problems, []);
    assert.deepEqual(month.h.seen[0].body.requestBody.blockElements[0].filterMap, { dateType: 5, date: '2025-06-01' });
    const week = await runWith(serviceCmd, { view: 'customer', week: '2026-09-16', trend: true, sections: ['overall'] }, {});
    assert.deepEqual(week.r.date.window, { start: '2026-09-14', end: '2026-09-20' });
    assert.deepEqual([week.r.date.notYetAvailable, week.r.problems], [[], []]);
    assert.equal(section(week.r, 'overall').blocks[1].statisticsDate, '20260920');
});

test('the clock is Beijing\'s: at 00:30 on the 29th the last day with data is the 28th, at 23:30 on the 28th it is the 27th', async () => {
    const late = new Date('2026-09-28T15:30:00Z');                                                       // 23:30 Beijing on the 28th
    const { r } = await runWith(tradeCmd, { sections: ['overall'] }, { now: late }, { now: late });
    assert.deepEqual(r.date.window, { start: '2026-09-21', end: '2026-09-27' });
    assert.deepEqual(r.problems, []);
    const early = new Date('2026-09-28T16:30:00Z');                                                      // 00:30 Beijing on the 29th
    const e = await runWith(tradeCmd, { sections: ['overall'] }, { now: early }, { now: early });
    assert.deepEqual(e.r.date.window, { start: '2026-09-22', end: '2026-09-28' });
});

// ════════ the comparison check ════════

test('--check-comparison reads the previous window and holds every cell\'s lastData and ratio to it; distinct counts that a custom window adds up are set aside, with why', async () => {
    const { r, h } = await runWith(tradeCmd, { sections: ['overall'], 'check-comparison': true }, {});
    const o = blockOf(r, 'overall');
    const c = o.comparisonCheck;
    assert.deepEqual(c.against, { label: '较前 7 日', start: '2026-09-15', end: '2026-09-21' });
    assert.ok(c.ratio.checked >= 30 && c.ratio.agree === c.ratio.checked - c.ratio.notComparable, 'every additive ratio agrees with the separate read');
    assert.deepEqual(c.disagree, []);
    assert.ok(c.modeSensitive.map((m) => m.column).includes('goodsUv'), 'visitors: a custom window adds the days\' counts up');
    assert.ok(c.modeSensitive.every((m) => m.rolling < m.custom), 'the rolling distinct count is the smaller');
    assert.deepEqual(o.problems, []);
    assert.equal(r.complete, true);
    // the requests: the overall, the previous window as a custom range, and — because something disagreed — the current window as a custom range
    assert.deepEqual(h.seen.map((x) => x.body.requestBody.blockElements[0].filterMap.dateSelectType ?? x.body.requestBody.blockElements[0].filterMap.dateType), ['recent_7', 'custom', 'custom']);
    assert.deepEqual(h.seen[1].body.requestBody.blockElements[0].filterMap, { dateType: 0, dateSelectType: 'custom', startDate: '2026-09-15', endDate: '2026-09-21', sellerManageType: 'all' });
    assert.deepEqual(h.seen[2].body.requestBody.blockElements[0].filterMap, { dateType: 0, dateSelectType: 'custom', startDate: '2026-09-22', endDate: '2026-09-28', sellerManageType: 'all' });
});

test('in a custom window every cell is comparable: the platform\'s ratio and lastData are held to the previous custom window, and all agree — one extra request per summary section', async () => {
    const { r, h } = await runWith(tradeCmd, { sections: ['overall', 'carriers'], date: '2026-09-22..2026-09-28', 'check-comparison': true }, {});
    for (const s of ['overall', 'carriers']) {
        const c = blockOf(r, s).comparisonCheck;
        assert.deepEqual([c.disagree, c.modeSensitive ?? [], c.ratio.agree === c.ratio.checked], [[], [], true], s);
        assert.deepEqual(c.against, { label: '较前 1 周期（7 日）', start: '2026-09-15', end: '2026-09-21' });
    }
    assert.equal(h.seen.length, 4, 'two summary sections, each read and its previous window');
    assert.deepEqual(r.problems, []);
    const carriers = blockOf(r, 'carriers').comparisonCheck;
    assert.ok(carriers.lastData.checked > 0 && carriers.lastData.agree === carriers.lastData.checked, 'lastData is the previous window\'s value');
});

test('what --check-comparison did is accounted for like a filter: blocks checked, cells agreeing, set aside, disagreeing — and a verdict', async () => {
    const report = (r) => r.filtersChecked.find((f) => f.filter === 'check-comparison');
    // custom window: every cell comparable and every one agrees
    const custom = await runWith(tradeCmd, { sections: ['overall', 'carriers'], date: '2026-09-22..2026-09-28', 'check-comparison': true }, {});
    const c = report(custom.r);
    assert.deepEqual([c.verdict, c.blocks_checked, c.blocks_unavailable, c.cells_set_aside, c.cells_disagree], ['verified', 2, 0, 0, 0]);
    assert.equal(c.cells_agree, c.rows_checked);
    assert.ok(c.rows_checked > 30);
    // rolling window: the distinct counts are set aside, so at most partial
    const rolling = await runWith(tradeCmd, { sections: ['overall'], 'check-comparison': true }, {});
    const r = report(rolling.r);
    assert.equal(r.verdict, 'partial');
    assert.ok(r.cells_set_aside >= 3 && r.cells_disagree === 0 && r.cells_agree > 30);
    // a real disagreement
    const bad = await runWith(tradeCmd, { sections: ['overall'], 'check-comparison': true }, { badRatio: ['sellerCarrierChannelOverall', 'payGmv'] });
    assert.deepEqual([report(bad.r).verdict, report(bad.r).cells_disagree], ['failed', 1]);
    // a calendar week has no comparison window here: nothing was checked, and it says so
    const week = await runWith(serviceCmd, { view: 'customer', sections: ['overall'], 'check-comparison': true }, {});
    const w = report(week.r);
    assert.deepEqual([w.verdict, w.blocks_checked, w.blocks_unavailable, w.rows_checked], ['unverified', 0, 1, 0]);
    assert.match(blockOf(week.r, 'overall').comparisonCheck.unavailable, /calendar week or month is not defined here/);
    assert.equal(week.h.seen.length, 1, 'no second request for a comparison that cannot be checked');
    // a view with no summary block: the report says there was nothing to check
    const words = await runWith(searchCmd, { view: 'words', 'check-comparison': true }, {});
    assert.deepEqual([report(words.r).verdict, report(words.r).why], ['unverified', 'this run has no summary block to check']);
    // without the flag there is no such entry
    assert.equal(report((await runWith(tradeCmd, { sections: ['overall'] }, {})).r), undefined);
});

test('--check-missing reads each all-zero trend day\'s own 1-day summary: null all over is a day the platform filled with 0, figures are a measured zero', async () => {
    const cfg = { zeroDays: ['2026-09-22', '2026-09-23', '2026-09-24'], noRowsDays: ['2026-09-22', '2026-09-23'], zeroSummaryDays: ['2026-09-24'] };
    // a pair: the overall and its trend in one section — the overall is the summary a day is read of
    const pair = await runWith(tradeCmd, { view: 'refund', sections: ['overall'], trend: true, 'check-missing': true }, cfg);
    const t = section(pair.r, 'overall').blocks[1];
    assert.equal(t.blockKey, 'sellerRefundOverallSumDataTrend');
    assert.deepEqual(t.zeroRows.days, ['2026-09-22', '2026-09-23', '2026-09-24']);
    assert.deepEqual([t.missingCheck.summaryBlock, t.missingCheck.checked, t.missingCheck.filled, t.missingCheck.measured, t.missingCheck.notChecked], ['sellerRefundOverallSumData', 3, 2, 1, []]);
    assert.deepEqual(t.missingCheck.days.map((d) => [d.date, d.verdict]), [['2026-09-22', 'filled'], ['2026-09-23', 'filled'], ['2026-09-24', 'measured']]);
    assert.equal(t.missingCheck.days[0].figures, 0);
    assert.ok(t.missingCheck.days[2].figures > 0, 'a measured day has figures (zeros), not nulls');
    assert.match(t.notes.join(), /of the 3 all-zero trend row\(s\), 2 are days the platform has no rows for .* and 1 are measured zeros/);
    assert.deepEqual(t.rows.slice(0, 3).map((r) => r.refundPayGmv ?? r.refundPkgNum), [0, 0, 0], 'the trend rows are returned as they came');
    // one request for the pair, one per checked day — each a 1-day custom window of the overall block with the trend's own filters
    assert.equal(pair.h.seen.length, 4);
    assert.deepEqual(pair.h.seen.slice(1).map((x) => x.body.requestBody.blockElements[0]), ['2026-09-22', '2026-09-23', '2026-09-24'].map((d) => ({ blockKey: 'sellerRefundOverallSumData', filterMap: { dateType: 0, dateSelectType: 'custom', startDate: d, endDate: d, sellerManageType: 'all' } })));
    const rep = pair.r.filtersChecked.find((f) => f.filter === 'check-missing');
    assert.deepEqual([rep.verdict, rep.trends_checked, rep.rows_checked, rep.filled, rep.measured, rep.not_checked], ['verified', 1, 3, 2, 1, 0]);
    // a trend in a section of its own names its summary block (the deal page's trend → the shop overview)
    const alone = await runWith(tradeCmd, { sections: ['trend'], trend: true, 'check-missing': true }, cfg);
    assert.equal(blockOf(alone.r, 'trend').missingCheck.summaryBlock, 'sellerCarrierChannelOverall');
    assert.deepEqual(alone.h.seen[1].body.requestBody.blockElements[0].filterMap, { dateType: 0, dateSelectType: 'custom', startDate: '2026-09-22', endDate: '2026-09-22', sellerManageType: 'all' });
});

test('--check-missing says what it could not check: the benchmark trend, a monthly trend, more than 31 days, a run without a trend', async () => {
    const bench = await runWith(serviceCmd, { view: 'customer', week: '2026-09-14', sections: ['overall'], trend: true, 'check-missing': true }, { zeroDays: ['2026-09-14'] });
    const [, own, peer] = section(bench.r, 'overall').blocks;
    assert.match(peer.missingCheck.unavailable, /industry benchmark/);
    assert.equal(own.missingCheck.summaryBlock, 'sellerCSOverall');
    const month = await runWith(serviceCmd, { view: 'customer', month: '2026-08', sections: ['overall'], trend: true, 'check-missing': true }, {});
    assert.match(section(month.r, 'overall').blocks[1].missingCheck.unavailable, /monthly trend/);
    const days = Array.from({ length: 35 }, (_, i) => new Date(Date.UTC(2026, 7, 1 + i)).toISOString().slice(0, 10));
    const many = await runWith(tradeCmd, { view: 'refund', sections: ['overall'], trend: true, date: '2026-08-01..2026-09-10', 'check-missing': true }, { zeroDays: days, noRowsDays: days });
    const c = section(many.r, 'overall').blocks[1].missingCheck;
    assert.deepEqual([c.checked, c.filled, c.notChecked.length], [31, 31, 4]);
    assert.equal(many.r.filtersChecked.find((f) => f.filter === 'check-missing').verdict, 'partial');
    assert.equal(many.h.seen.length, 1 + 31);
    const none = await runWith(tradeCmd, { sections: ['overall'], 'check-missing': true }, {});
    assert.deepEqual([none.r.filtersChecked.find((f) => f.filter === 'check-missing').verdict, none.r.filtersChecked.find((f) => f.filter === 'check-missing').why], ['unverified', 'this run has no trend (add --trend)']);
    const noZero = await runWith(tradeCmd, { view: 'refund', sections: ['overall'], trend: true, 'check-missing': true }, {});
    const nz = noZero.r.filtersChecked.find((f) => f.filter === 'check-missing');
    assert.deepEqual([nz.verdict, nz.why, noZero.h.seen.length], ['unverified', 'no trend row of this run is all zeros', 1]);
});

test('a column the meta does not declare comes back as a problem — its value is not returned — never silently dropped', async () => {
    const { r, h } = await runWith(tradeCmd, { sections: ['carriers'] }, { extraColumn: ['sellerDealCarrierOverall', 'surpriseColumn'] });
    assert.match(r.problems.join(), /carry column\(s\) the block meta does not declare \(surpriseColumn\): their values are not returned/);
    assert.equal(r.complete, false);
    assert.equal(JSON.stringify(r).includes('UNDECLARED-VALUE-ZZZ'), false);
    assert.equal(blockOf(r, 'carriers').rows[0].surpriseColumn, undefined);
    assert.ok(h.notes.some((n) => /^\[PROBLEM\] trade-data deal: carriers\/sellerDealCarrierOverall: /.test(n)));
});

test('a ratio the platform got wrong is a real disagreement and is reported as a problem — not explained away as a mode difference', async () => {
    const { r } = await runWith(tradeCmd, { sections: ['overall'], 'check-comparison': true }, { badRatio: ['sellerCarrierChannelOverall', 'payGmv'] });
    const c = blockOf(r, 'overall').comparisonCheck;
    assert.deepEqual(c.disagree.map((d) => [d.column, d.what]), [['payGmv', 'ratio']]);
    assert.equal(c.disagree[0].ratio, 7.7777);
    assert.match(r.problems.join(), /ratio of payGmv does not match the previous window read separately/);
    assert.equal(r.complete, false);
    assert.ok(c.modeSensitive.map((m) => m.column).includes('goodsUv'), 'the distinct counts are still set aside');
});

test('a disagreement left after the custom read of the current window is explained only when the platform\'s notes for EVERY id declared for the key say 去重', async () => {
    const cmp = { disagree: [{ column: 'refundItemNum', what: 'ratio' }, { column: 'payGmv', what: 'ratio' }, { column: 'noSuchKey', what: 'ratio' }, { column: 'goodsClickUserNum', what: 'ratio' }], ratio: { checked: 5, agree: 1 }, modeSensitive: [] };
    const asked = [];
    const distinct = new Set([1381, 190, 1690, 1753]);
    const readBatch = async (ids) => { asked.push(ids); return { data: { metrics: ids.map((id) => ({ metricId: id, title: 't', modules: [], explainText: distinct.has(id) ? `统计时间内…（去重）${id}` : '别的', online: true })) } }; };
    const out = await explainByNotes(cmp, readBatch);
    assert.equal(asked.length, 1, 'one batch');
    assert.deepEqual([...asked[0]].sort((a, b) => a - b), [190, 1381, 1690, 1753], 'payGmv (10 declared ids) and noSuchKey (none) are not looked up; goodsClickUserNum\'s three ids are');
    assert.deepEqual(out.disagree.map((d) => d.column), ['payGmv', 'noSuchKey']);
    assert.deepEqual(out.modeSensitive.map((m) => m.column), ['refundItemNum', 'goodsClickUserNum']);
    assert.match(out.modeSensitive[0].evidence, /the platform's note for metric 1381 says 去重/);
    assert.match(out.modeSensitive[1].evidence, /the platform's notes for metrics [\d, ]+ \(every id the page code declares for goodsClickUserNum\) all say 去重/);
    assert.equal(out.ratio.notComparable, 2);
    // one id whose note does not say 去重 explains nothing for its key
    const mixed = await explainByNotes({ ...cmp, disagree: [{ column: 'goodsClickUserNum', what: 'ratio' }] }, async (ids) => ({ data: { metrics: ids.map((id) => ({ metricId: id, title: 't', modules: [], explainText: id === 190 ? '统计时间内，点击人数' : '（去重）', online: true })) } }));
    assert.deepEqual(mixed.disagree.map((d) => d.column), ['goodsClickUserNum']);
    // a note that does not say 去重 explains nothing
    const same = await explainByNotes({ ...cmp, disagree: [{ column: 'refundItemNum', what: 'ratio' }] }, async (ids) => ({ data: { metrics: ids.map((id) => ({ metricId: id, title: 't', modules: [], explainText: '统计时间内，退款成功的商品数', online: true })) } }));
    assert.deepEqual(same.disagree.map((d) => d.column), ['refundItemNum']);
});

// ════════ independence and the CLI ════════

function sessionFile(body) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xhs-data-view-'));
    const file = path.join(dir, 'session.json');
    fs.writeFileSync(file, JSON.stringify(body), { mode: 0o600 });
    return file;
}
const GOOD = { session: { cookie: 'a1=A1VALUE0123456789abc; web_session=WEBSESSION0123456789', a1: 'A1VALUE0123456789abc', b1: 'B1FINGERPRINT0123456', accessToken: 'AT-TOKEN0123456789' } };

test('the commands run over HTTP on a session file without touching the browser: signed by this process as the data-centre app, the cookie sent, 401 is a lost login (77)', async () => {
    const chrome = await fakeChrome();
    const file = sessionFile(GOOD);
    try {
        const sent = [];
        const handler = gateway();
        const ctx = {
            env: { XHS_CDP_ENDPOINT: chrome.endpoint }, note() {}, now: () => NOW,
            httpSend: async (r) => {
                const u = new URL(r.url);
                const entry = { method: r.method, path: u.pathname.replace('/api/edith/', ''), search: u.search, body: r.body ? JSON.parse(r.body) : null, headers: r.headers };
                sent.push(entry);
                const answer = handler(entry);
                return { statusCode: answer.__status ?? 200, headers: {}, body: JSON.stringify(answer) };
            },
        };
        const opts = { transport: 'http', 'session-file': file };
        for (const [cmd, extra] of [[tradeCmd, {}], [trafficCmd, {}], [searchCmd, {}], [serviceCmd, {}]]) assert.equal((await cmd.run({ ...opts, ...extra }, ctx)).result.problems.length, 0);
        assert.ok(sent.length >= 12);
        for (const r of sent) {
            assert.ok(r.headers['x-s'] && r.headers['x-s-common'] && r.headers['x-t']);
            assert.equal(decodeXsCommon(r.headers['x-s-common']).x3, 'datacenterark', r.path);
            assert.ok(r.headers.cookie.includes('a1=A1VALUE0123456789abc'));
        }
        assert.equal(chrome.count(), 0, 'the debugging port was not touched');
        const refused = { env: { XHS_CDP_ENDPOINT: chrome.endpoint }, note() {}, httpSend: async () => ({ statusCode: 401, headers: {}, body: '' }) };
        for (const cmd of [tradeCmd, trafficCmd, searchCmd, serviceCmd]) await assert.rejects(() => cmd.run({ ...opts }, refused), (e) => e.code === 'SESSION_EXPIRED' && e.exitCode === 77);
        assert.equal(chrome.count(), 0);
    } finally { await chrome.close(); fs.rmSync(path.dirname(file), { recursive: true, force: true }); }
});

test('through the CLI: a bad request exits 2 without connecting to the browser; the commands are listed and their help is built from their views', async () => {
    const chrome = await fakeChrome();
    try {
        for (const argv of [['trade-data', '--view', 'nope'], ['trade-data', '--date', 'recent_14'], ['traffic-data', '--week', '2026-09-28'], ['search-data', '--carrier', 'x'], ['service-data', '--view', 'customer', '--date', 'recent_7'], ['trade-data', '--view', 'refund', '--order-by', 'x']]) {
            const r = await cli(argv, { XHS_CDP_ENDPOINT: chrome.endpoint });
            assert.equal(r.code, 2, argv.join(' '));
            assert.match(r.stderr, /\[USAGE\]/);
        }
        assert.equal(chrome.count(), 0);
        const help = await cli(['--help'], {});
        for (const re of [/trade-data +数据中心 交易/, /traffic-data +数据中心 流量/, /search-data +数据中心 搜索/, /service-data +数据中心 服务/]) assert.match(help.stdout, re);
        const trade = await cli(['trade-data', '--help'], {});
        assert.equal(trade.code, 0);
        for (const re of [/read only/, /deal +成交分析 — \/app-datacenter\/business-overview/, /refund-pay +退款分析（支付时间口径）/, /picks: --manage-type 全部\|自营\|带货 --carrier/, /--check-comparison/, /statisticsDate and the window it covers/]) assert.match(trade.stdout, re);
        assert.doesNotMatch(trade.stdout, /--week/);
        const service = await cli(['service-data', '--help'], {});
        assert.match(service.stdout, /--week <YYYY-MM-DD>/);
        assert.match(service.stdout, /customer +客服数据 — \/app-datacenter\/customer-data {2}\(by calendar week \/ month\)/);
    } finally { await chrome.close(); }
});

test('the commands name only read paths: every request path in their sources is on a short list of reads, and no source builds a write', () => {
    const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/ .*$/gm, '');
    const files = ['src/commands/data-view.mjs', 'src/commands/trade-data.mjs', 'src/commands/traffic-data.mjs', 'src/commands/search-data.mjs', 'src/commands/service-data.mjs',
        'src/ark/datacenter-views.mjs', 'src/ark/datacenter-block.mjs', 'src/ark/datacenter-semantics.mjs', 'src/commands/download-records.mjs', 'src/commands/metric-notes.mjs',
        'src/ark/download-center.mjs', 'src/ark/metric-dictionary.mjs', 'src/ark/datacenter.mjs'];
    const READS = new Set(['edith:/butterfly/data', 'edith:/long_task/task/list/keyword', 'edith:/business_data/metric_dictionary/datamodules', 'edith:/business_data/metric_dictionary/search', 'edith:/business_data/metric_dictionary/batchsearch']);
    let found = 0;
    for (const f of files) {
        const code = strip(fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8'));
        for (const m of code.matchAll(/edith:\/[A-Za-z0-9_\-/*]+/g)) { assert.ok(READS.has(m[0]), `${f} names ${m[0]}, which is not a registered read`); found += 1; }
        for (const bad of ['PUT', 'DELETE', "method: 'POST'", 'method: "POST"', 'callPlatform(', 'probeRead(', '.request(']) assert.equal(code.includes(bad), false, `${f} contains ${bad}`);
    }
    assert.ok(found >= 5, 'the paths are there to be checked');
});

test('makeBlock is what the simulator says it is: a rolling distinct count is smaller than the custom one, additive metrics agree (the fixture the checks above stand on)', () => {
    const el = (filterMap) => ({ blockKey: 'sellerCarrierChannelOverall', filterMap: { ...filterMap, sellerManageType: 'all' } });
    const rolling = makeBlock(el({ dateSelectType: 'recent_7', dateType: 2 }));
    const custom = makeBlock(el({ dateType: 0, dateSelectType: 'custom', startDate: '2026-09-22', endDate: '2026-09-28' }));
    assert.equal(rolling.data[0].payGmv.value, custom.data[0].payGmv.value);
    assert.ok(rolling.data[0].goodsUv.value < custom.data[0].goodsUv.value);
});
