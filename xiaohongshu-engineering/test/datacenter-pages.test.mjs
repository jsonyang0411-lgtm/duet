// The six 数据中心 named commands of the pages captured 2026-10-08 — goods-data, note-data, live-data, fair-data, store-data, market-data — end to end against the simulated gateway
// and the pages' own endpoints (test/support/datacenter-platform.mjs), awkward parts included: real time answers a time of day; the live lists answer statisticsDate "" and state
// their days in extra; the 市集 carriers are one block four times on the page; a note list repeats its page inside the filter; the 实时商品 and 店铺主页 figures come as text with
// "null" for a missing one; the 市场 ranking was never seen with a row. What is asserted is what the commands send and what they return, report or refuse.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planRequests, viewOf, COMMANDS } from '../src/ark/datacenter-views.mjs';
import * as goodsCmd from '../src/commands/goods-data.mjs';
import * as noteCmd from '../src/commands/note-data.mjs';
import * as liveCmd from '../src/commands/live-data.mjs';
import * as fairCmd from '../src/commands/fair-data.mjs';
import * as storeCmd from '../src/commands/store-data.mjs';
import * as marketCmd from '../src/commands/market-data.mjs';
import { NOW, NOW_TIME, gateway, harness } from './support/datacenter-platform.mjs';
import { readRankFilter, readRealtimeItems } from '../src/ark/datacenter-endpoints.mjs';

const runWith = async (cmd, opts, cfg = {}) => { const h = harness(gateway(cfg)); const out = await cmd.run(opts, h.ctx); return { out, h, r: out.result }; };
const usage = (e) => e.code === 'USAGE' && e.exitCode === 2;
const section = (r, name) => r.sections.find((s) => s.name === name);
const blockOf = (r, name, i = 0) => section(r, name).blocks[i];
const col = (b, key) => b.columns.find((c) => c.key === key);
const filterOf = (seen) => seen.body.requestBody.blockElements[0].filterMap;
async function refusedBeforeSending(cmd, opts, check = usage) {
    const h = harness(gateway());
    const factory = h.ctx.transportFactory;
    let made = 0;
    h.ctx.transportFactory = (...a) => { made += 1; return factory(...a); };
    await assert.rejects(() => cmd.run(opts, h.ctx), check, JSON.stringify(opts));
    assert.equal(made, 0, `${JSON.stringify(opts)} was refused after asking for a transport`);
}

const CMDS = { 'goods-data': goodsCmd, 'note-data': noteCmd, 'live-data': liveCmd, 'fair-data': fairCmd, 'store-data': storeCmd, 'market-data': marketCmd };

// ════════ every view, clean ════════

test('every view of the six commands runs clean against the simulator: the plan\'s requests in order, the plan\'s bytes, no problems, every block\'s date held to its window', async () => {
    for (const [command, cmd] of Object.entries(CMDS)) {
        for (const name of Object.keys(COMMANDS[command].views)) {
            const opts = { view: name, ...(COMMANDS[command].views[name].sections.some((s) => s.elements.some((e) => e.trend)) ? { trend: true } : {}) };
            const { h, r } = await runWith(cmd, opts, { realtimeCount: 9 });
            const plan = planRequests(viewOf(command, name), { trend: opts.trend }, NOW);
            assert.equal(h.seen.length, plan.length, `${command} ${name}: one request per planned section`);
            for (const [i, p] of plan.entries()) {
                if (p.endpoint) assert.equal(h.seen[i].path, p.path.replace('edith:/', ''), `${command} ${name} ${p.section.name}`);
                else assert.equal(h.seen[i].rawBody, JSON.stringify(p.body), `${command} ${name} ${p.section.name}: the plan's bytes`);
            }
            assert.deepEqual(r.problems, [], `${command} ${name}: ${r.problems.join('; ')}`);
            assert.deepEqual(r.incomplete, [], `${command} ${name}`);
            const date = r.filtersChecked.find((f) => f.filter === 'date');
            if (COMMANDS[command].views[name].dates === 'none') assert.equal(date, undefined, `${command} ${name}: a dateless page reports no date filter`);
            else assert.equal(date.verdict, 'verified', `${command} ${name}`);
            assert.ok(r.gaps.length > 0);
        }
    }
});

// ════════ real time and the live lists' own windows ════════

test('live-data sessions: today in real time by default — a time of day as the statistics date, the live lists\' days in extra held to today; the fixed-date blocks keep theirs', async () => {
    const { h, r } = await runWith(liveCmd, {});
    assert.deepEqual(h.seen.map((x) => new URLSearchParams(x.search).get('type')), ['anchorLivingRoomList', 'sellerLiveDetailData', 'sellerLiveAnchorList', 'sellerLiveAnchorDataOverall', 'arkSellerLiveMainAccount']);
    assert.deepEqual(filterOf(h.seen[0]), { dateType: -1 });
    assert.deepEqual(filterOf(h.seen[1]), { dateSelectType: 'now', dateType: -1, anchorType: 0, anchorId: 'all' });
    assert.deepEqual(filterOf(h.seen[4]), { dateType: 1 });
    const sessions = blockOf(r, 'sessions');
    assert.equal(sessions.statisticsDate, NOW_TIME);
    assert.equal(sessions.period.mode, 'now');
    assert.equal(sessions.period.asOf, NOW_TIME);
    assert.deepEqual(sessions.period.window, { start: '2026-09-29', end: '2026-09-29' });
    assert.equal(blockOf(r, 'main-account').period.mode, 'recent_1');
    assert.equal(blockOf(r, 'main-account').statisticsDate, '20260928');
    assert.equal(r.date.mode, 'now');
    assert.deepEqual(r.problems, []);
});

test('live-data over a window: the live lists answer no statistics date and state their days in extra — read from there and held to the window; a wrong or missing window is reported', async () => {
    const { r } = await runWith(liveCmd, { date: 'recent_7' });
    const sessions = blockOf(r, 'sessions');
    assert.equal(sessions.statisticsDate, null, 'the answer\'s "" is no statistics date');
    assert.equal(sessions.period.statedIn, 'extra');
    assert.deepEqual(sessions.period.window, { start: '2026-09-22', end: '2026-09-28' });
    assert.ok(sessions.notes.some((n) => /the days it covers are the ones it states in extra/.test(n)));
    assert.deepEqual(r.problems, []);
    assert.equal(r.filtersChecked.find((f) => f.filter === 'date').verdict, 'verified');
    const off = await runWith(liveCmd, { date: 'recent_7' }, { extraWindow: { sellerLiveDetailData: { startDateDtm: '2026-09-21' } } });
    assert.ok(off.r.problems.some((p) => /sessions\/sellerLiveDetailData: the days the block states in extra \(2026-09-21…2026-09-28\) are not the window asked \(2026-09-22…2026-09-28\)/.test(p)), off.r.problems.join('\n'));
    assert.equal(off.r.filtersChecked.find((f) => f.filter === 'date').verdict, 'failed');
    const none = await runWith(liveCmd, { date: 'recent_7' }, { noExtra: ['sellerLiveDetailData'] });
    assert.ok(none.r.problems.some((p) => /states neither a statistics date nor the days it covers/.test(p)));
    const notDay = await runWith(liveCmd, { date: 'recent_7' }, { extraWindow: { liveDataAnchorList: {} , sellerLiveDetailData: { endDateDtm: '2026-9-28' } } });
    assert.ok(notDay.r.problems.some((p) => /is not two days/.test(p)));
    // a real-time block that answers a day is reported
    const day = await runWith(liveCmd, {}, { statistics: { sellerLiveDetailData: '20260929' } });
    assert.ok(day.r.problems.some((p) => /sellerLiveDetailData: the statistics date 20260929 of a real-time block is not a time of day/.test(p)));
});

// ════════ --anchor ════════

test('live-data anchors --anchor: the anchor list first, the id found in it, the anchor\'s type taken from its row into the three anchor requests', async () => {
    const { h, r } = await runWith(liveCmd, { view: 'anchors', anchor: 'anchorId-2' });
    assert.deepEqual(h.seen.map((x) => new URLSearchParams(x.search).get('type')), ['sellerLiveAnchorList', 'liveDataAnchorOverAll', 'liveDataAnchorItemList', 'liveDataAnchorOverAll', 'liveDataAnchorRoomList', 'liveDataAnchorItemList']);
    const row = blockOf(r, 'list').rows.find((x) => x.anchorId === 'anchorId-2');
    for (const i of [3, 4, 5]) assert.deepEqual([filterOf(h.seen[i]).anchorId, filterOf(h.seen[i]).anchorType], ['anchorId-2', row.anchorType], `request ${i}`);
    for (const i of [1, 2]) assert.equal(filterOf(h.seen[i]).anchorId, undefined, 'the all-anchor sections carry no anchor');
    assert.equal(h.seen[4].body.type, 'liveDataAnchorRoomList', 'the room list goes with type in the body, as the page sends it');
    const pick = r.filtersChecked.find((f) => f.filter === 'anchor');
    assert.deepEqual([pick.verdict, pick.rows_checked], ['verified', 6], 'the anchor sections\' rows echo the anchor id (the all-anchor sections beside them are not held to it)');
    assert.equal(r.filtersChecked.filter((f) => f.filter === 'anchor').length, 1);
    assert.match(pick.rule, /anchorType is taken from that row/);
    const ignored = harness(gateway({ noEcho: true }));
    await assert.rejects(() => liveCmd.run({ view: 'anchors', anchor: 'anchorId-2' }, ignored.ctx), (e) => e.code === 'SCHEMA_MISMATCH' && /anchorId = the anchor asked/.test(e.message));
});

test('live-data anchors --anchor: an id the list does not have is NOT_FOUND after the list alone; a row without the type the page takes is a changed answer', async () => {
    const h = harness(gateway());
    await assert.rejects(() => liveCmd.run({ view: 'anchors', anchor: 'nobody' }, h.ctx), (e) => e.code === 'NOT_FOUND' && /anchor nobody is not in the anchor list \(3 anchor\(s\)\)/.test(e.message) && /--sections list/.test(e.hint));
    assert.equal(h.seen.length, 1, 'only the anchor list was asked');
    const h2 = harness(gateway({ patchRows: { sellerLiveAnchorList: (row) => { row.anchorType = { value: null }; } } }));
    await assert.rejects(() => liveCmd.run({ view: 'anchors', anchor: 'anchorId-1' }, h2.ctx), (e) => e.code === 'SCHEMA_MISMATCH' && /has no anchorType/.test(e.message));
    assert.equal(h2.seen.length, 1, 'the run stops right after the list: nothing else was asked');
    await refusedBeforeSending(liveCmd, { view: 'anchors', sections: ['anchor-rooms'] });
    await refusedBeforeSending(liveCmd, { view: 'anchors', anchor: 'anchorId-1', sections: ['anchor-rooms'] });
});

// ════════ 市集: the carriers one by one ════════

test('fair-data: the four carriers are four requests, each answer labelled with its carrier; --manage-type reaches the conversion sections only', async () => {
    const { h, r } = await runWith(fairCmd, { 'manage-type': '带货' });
    const carriers = h.seen.filter((x) => new URLSearchParams(x.search).get('type') === 'seller2TabDataOverall' && x.body.requestBody.blockElements.length === 1 && x.body.type);
    assert.deepEqual(carriers.map((x) => filterOf(x).newCarrierNameGroup), ['全部', '笔记', '直播', '商卡']);
    assert.ok(carriers.every((x) => filterOf(x).accountManageType === '带货'));
    assert.deepEqual(section(r, 'carriers').blocks.map((b) => b.part), [{ newCarrierNameGroup: '全部' }, { newCarrierNameGroup: '笔记' }, { newCarrierNameGroup: '直播' }, { newCarrierNameGroup: '商卡' }]);
    assert.equal(r.sections.filter((s) => s.name === 'carriers').length, 1, 'one section holding the four');
    assert.equal(filterOf(h.seen[0]).accountManageType, '全部', 'the 市集数据 cards stay 全部');
    assert.equal(filterOf(h.seen.find((x) => new URLSearchParams(x.search).get('type') === 'seller2TabItemList')).accountManageType, '带货');
    const pick = r.filtersChecked.find((f) => f.filter === 'manage-type');
    assert.equal(pick.verdict, 'unverified');
    assert.deepEqual(filterOf(h.seen.find((x) => new URLSearchParams(x.search).get('type') === 'seller2TabStatus')), { dateType: 1 });
    assert.equal(blockOf(r, 'refund').period.mode, 'recent_30', 'the refund block keeps its fixed 30 days');
});

// ════════ the note lists' paging inside the filter ════════

test('note-data: a list that repeats its paging in the filter carries the same page there on every page it reads (the simulator refuses a request where they differ)', async () => {
    const { h, r } = await runWith(noteCmd, { view: 'cooperate', sections: ['notes'], all: true, raw: false }, { tableRows: { sellerShoppingNoteDetailList: 25 } });
    assert.deepEqual(h.seen.map((x) => [x.body.requestBody.blockElements[0].page, filterOf(x).pageNo, filterOf(x).pageSize, filterOf(x).orderField, filterOf(x).sortType]), [[1, 1, 10, 'payGmv', 'desc'], [2, 2, 10, 'payGmv', 'desc'], [3, 3, 10, 'payGmv', 'desc']]);
    assert.equal(blockOf(r, 'notes').paging.complete, true);
    assert.equal(blockOf(r, 'notes').rows.length, 25);
    const two = await runWith(noteCmd, { view: 'blue-link', sections: ['notes'], page: '2', 'page-size': '5' }, { tableRows: { sellerNoteCmtBlueNoteTable: 12 } });
    assert.deepEqual([two.h.seen[0].body.requestBody.blockElements[0].page, filterOf(two.h.seen[0]).pageNo, filterOf(two.h.seen[0]).pageSize], [2, 2, 5]);
    assert.deepEqual(two.r.problems, []);
});

// ════════ 实时商品 ════════

test('goods-data realtime: the page\'s GET, figures read from text into numbers, units from the page code, the order checked, image left out', async () => {
    const { h, r } = await runWith(goodsCmd, { view: 'realtime' }, { realtimeCount: 9, realtimeMissing: ['uprPv'] });
    assert.equal(h.seen.length, 1);
    assert.equal(h.seen[0].method, 'GET');
    assert.equal(h.seen[0].path, 'business_data/realtime_item_v2');
    assert.equal(h.seen[0].search, '?displayViewType=2&orderField=payGmv&sortType=desc&pageNo=1&pageSize=10&total=0&filterValue=');
    const b = blockOf(r, 'items');
    assert.equal(b.rows.length, 9);
    assert.equal(typeof b.rows[0].payGmv, 'number');
    assert.equal(b.rows[0].image, undefined);
    assert.equal(b.rows[0].uprPv, null);
    assert.deepEqual(b.nullCells, { total: 9, byColumn: { uprPv: 9 } });
    assert.equal(col(b, 'payGmv').unit, 'yuan');
    assert.equal(col(b, 'payGmv').source, 'page code');
    assert.equal(col(b, 'upr').kind, 'ratio');
    assert.equal(col(b, 'refundOrderCnt').declaredByPage, false);
    assert.deepEqual(b.checks.order, { field: 'payGmv', dir: 'desc', checked: 9, sorted: true });
    assert.equal(b.period.mode, 'now');
    assert.equal(b.statisticsDate, NOW_TIME);
    assert.deepEqual(b.paging, { page: 1, pageSize: 10, read: 9, count: 9, pages: 1, complete: true, stop: 'total-reached', problems: [] });
    assert.equal(r.filtersChecked.find((f) => f.filter === 'order-by').verdict, 'verified');
    const full = await runWith(goodsCmd, { view: 'realtime', full: true }, { realtimeCount: 2 });
    assert.equal(full.r.sections[0].blocks[0].rows[0].image, 'https://example.invalid/i.png');
});

test('goods-data realtime: text that is no figure is reported, a missing figure or list is refused, an inner "no" is the platform\'s error, every page with --all echoes the count', async () => {
    const bad = await runWith(goodsCmd, { view: 'realtime' }, { realtimeCount: 3, realtimeBad: ['payGmv'] });
    assert.ok(bad.r.problems.some((p) => /column payGmv holds 3 value\(s\) that are neither a number nor a missing mark/.test(p)));
    const h = harness(gateway({ realtimeDrop: 'payGmv' }));
    await assert.rejects(() => goodsCmd.run({ view: 'realtime' }, h.ctx), (e) => e.code === 'SCHEMA_MISMATCH' && /no figure payGmv/.test(e.message));
    const h2 = harness(gateway({ innerFail: true }));
    await assert.rejects(() => goodsCmd.run({ view: 'realtime' }, h2.ctx), (e) => e.code === 'PLATFORM_ERROR');
    const unsorted = await runWith(goodsCmd, { view: 'realtime' }, { realtimeCount: 5, unsorted: true });
    assert.ok(unsorted.r.problems.some((p) => /not in desc order of payGmv/.test(p)));
    const day = await runWith(goodsCmd, { view: 'realtime' }, { realtimeCount: 2, realtimeTime: '20260929' });
    assert.ok(day.r.problems.some((p) => /not a time of day/.test(p)));
    const all = await runWith(goodsCmd, { view: 'realtime', all: true, 'page-size': '10' }, { realtimeCount: 25 });
    assert.deepEqual(all.h.seen.map((x) => [new URLSearchParams(x.search).get('pageNo'), new URLSearchParams(x.search).get('total')]), [['1', '0'], ['2', '25'], ['3', '25']]);
    assert.equal(blockOf(all.r, 'items').rows.length, 25);
    assert.equal(blockOf(all.r, 'items').paging.complete, true);
    const part = await runWith(goodsCmd, { view: 'realtime' }, { realtimeCount: 12 });
    assert.deepEqual(part.r.incomplete, ['items/realtimeItems: read 10 of 12']);
});

// ════════ 店铺主页 ════════

test('store-data homepage: the two endpoints post the page\'s body; a card\'s "null" is missing, not 0; the platform\'s advice passes through as its text', async () => {
    const { h, r } = await runWith(storeCmd, {});
    const posts = h.seen.filter((x) => x.path !== 'butterfly/data');
    assert.deepEqual(posts.map((x) => [x.path, x.body]), [
        ['business_data/seller/core/page/flow', { dateSelectType: 'recent_1', dateType: 1, userType: 'all', cycle: 0 }],
        ['business_data/seller/page/source/advice', { dateSelectType: 'recent_1', dateType: 1, userType: 'all', cycle: 0 }],
    ]);
    const funnel = blockOf(r, 'funnel');
    const visit = funnel.rows.find((c) => c.metric === 'visitUserNum');
    assert.deepEqual([visit.value, visit.increaseRate], [40, 0.5]);
    assert.deepEqual(visit.platformAdvice, [{ title: '平台建议标题', subTitle: '平台建议说明' }], 'its text only: no link, no picture');
    const click = funnel.rows.find((c) => c.metric === 'goodsClickUserNum');
    assert.deepEqual([click.increaseRate, click.increaseRateMissing], [null, true]);
    const entrances = blockOf(r, 'entrances');
    const personal = entrances.rows.find((c) => c.metric === 'personalPageGmv');
    assert.deepEqual([personal.value, personal.valueMissing], [null, true]);
    assert.ok(entrances.notes.some((n) => /no figure \(the platform sends the text "null"\)/.test(n)));
    assert.ok(funnel.notes.some((n) => /platformAdvice is the platform's own advice text/.test(n)));
    assert.equal(funnel.period.mode, 'recent_1');
    assert.equal(funnel.statisticsDate, '20260928');
    assert.deepEqual(r.problems, []);
    const full = await runWith(storeCmd, { sections: ['funnel'], full: true });
    assert.equal(blockOf(full.r, 'funnel').rows[0].platformAdvice[0].action, 'https://example.invalid/go');
    // the statistics date is held as a block's is: a rolling window ends on it, never after the last day with data (a lagging one moves the window, see period.window)
    const off = await runWith(storeCmd, { sections: ['funnel'] }, { homepageStat: '2026-09-29' });
    assert.ok(off.r.problems.some((p) => /funnel\/pageFlow: the statistics date 20260929 is after the last day with data \(2026-09-28\)/.test(p)), off.r.problems.join('\n'));
    const lag = await runWith(storeCmd, { sections: ['funnel'] }, { homepageStat: '2026-09-20' });
    assert.deepEqual(blockOf(lag.r, 'funnel').period.window, { start: '2026-09-20', end: '2026-09-20' });
    const h2 = harness(gateway({ innerFail: true }));
    await assert.rejects(() => storeCmd.run({ sections: ['entrances'] }, h2.ctx), (e) => e.code === 'PLATFORM_ERROR');
    const week = await runWith(storeCmd, { date: 'recent_7', sections: ['funnel'] });
    assert.deepEqual(week.h.seen[0].body, { dateSelectType: 'recent_7', dateType: 2, userType: 'all', cycle: 0 });
});

test('store-data homepage --trend --check-missing: each trend section is checked against its own summary block', async () => {
    const { r } = await runWith(storeCmd, { trend: true, 'check-missing': true, sections: ['trend', 'source-trend'] }, { zeroDays: ['2026-09-25'] });
    assert.equal(blockOf(r, 'trend').missingCheck.summaryBlock, 'sellerShopPageOverall');
    assert.equal(blockOf(r, 'source-trend').missingCheck.summaryBlock, 'sellerShopSourceOverall');
    assert.equal(r.filtersChecked.find((f) => f.filter === 'check-missing').rows_checked, 2);
});

// ════════ 市场 ════════

test('market-data: the ranking, the shop\'s row and the categories as the page posts them; rows never seen are withheld (count only) unless --raw', async () => {
    const { h, r, out } = await runWith(marketCmd, {});
    assert.deepEqual(h.seen.map((x) => [x.path, x.rawBody]), [
        ['business/data/top/live/data/search', JSON.stringify({ searchName: '', topsType: 'grow', timeWindow: 30, sellerType: '个人店', isSimilar: false, page: 1, size: 10 })],
        ['business/data/top/live/self/data', JSON.stringify({ searchName: '', topsType: 'grow', timeWindow: 30, sellerType: '个人店', isSimilar: false })],
        ['business/data/live/tops/filter', null],
    ]);
    assert.equal(blockOf(r, 'rank').count, 0);
    assert.equal(blockOf(r, 'self').present, false);
    assert.deepEqual(blockOf(r, 'categories').rows.map((c) => [c.name, c.children.length]), [['女装', 2], ['男装', 1]]);
    assert.equal(r.filtersChecked.find((f) => f.filter === 'date'), undefined);
    assert.equal(out.sensitive, false);
    const ranked = await runWith(marketCmd, { tops: 'gmv', window: '90', 'seller-type': '品牌店' }, { rankTotal: 3, rankSelf: true });
    assert.deepEqual(ranked.h.seen[0].body, { searchName: '', topsType: 'gmv', timeWindow: 90, sellerType: '品牌店', isSimilar: false, page: 1, size: 10 });
    assert.equal(blockOf(ranked.r, 'rank').rows, null);
    assert.equal(blockOf(ranked.r, 'rank').rowsWithheld.count, 3);
    assert.deepEqual(blockOf(ranked.r, 'self').fields, ['liveName', 'rank']);
    assert.equal(blockOf(ranked.r, 'self').rows, null);
    assert.equal(ranked.out.sensitive, false);
    for (const f of ['tops', 'window', 'seller-type']) assert.equal(ranked.r.filtersChecked.find((x) => x.filter === f).verdict, 'unverified', f);
    const raw = await runWith(marketCmd, { raw: true }, { rankTotal: 3, rankSelf: true });
    assert.equal(blockOf(raw.r, 'rank').rows.length, 3);
    assert.equal(blockOf(raw.r, 'self').rows[0].liveName, 'OWN-LIVE');
    assert.equal(raw.out.sensitive, true);
    assert.ok(raw.h.notes.some((n) => /^\[RAW\]/.test(n)));
});

// ════════ refused before anything is sent ════════

test('options a page does not offer are refused before a transport is asked for', async () => {
    await refusedBeforeSending(goodsCmd, { view: 'realtime', date: 'recent_7' });
    await refusedBeforeSending(goodsCmd, { view: 'realtime', 'page-size': '101' });
    await refusedBeforeSending(goodsCmd, { view: 'realtime', 'order-by': 'name' });
    await refusedBeforeSending(marketCmd, { date: 'recent_7' });
    await refusedBeforeSending(marketCmd, { window: '7' });
    await refusedBeforeSending(marketCmd, { sections: ['rank'], 'page-size': '51' });
    await refusedBeforeSending(liveCmd, { view: 'overview', date: 'now' });
    await refusedBeforeSending(noteCmd, { view: 'blue-link', 'goods-type': 'all' });
    await refusedBeforeSending(fairCmd, { 'manage-type': '全部', sections: ['carriers'], page: '2' });
    await refusedBeforeSending(storeCmd, { sections: ['funnel'], page: '2' });
    // the funnel and entrance cards: recent_1 / 7 / 30 only (their own selector on the page); the blocks of the page take a custom window
    await refusedBeforeSending(storeCmd, { date: '2026-09-01..2026-09-07' }, (e) => usage(e) && /the funnel section takes recent_1 \| recent_7 \| recent_30 only/.test(e.message));
    const custom = await runWith(storeCmd, { date: '2026-09-01..2026-09-07', sections: ['overall', 'source'] });
    assert.deepEqual(custom.r.problems, []);
});

// ════════ what the live runs taught (2026-10-08) ════════

test('an order is only checked on two or more numbers: an empty list or one row is unverified, with why — never "verified" on nothing', async () => {
    const empty = await runWith(noteCmd, { view: 'cooperate', sections: ['notes'] }, { tableRows: { sellerShoppingNoteDetailList: 0 } });
    const f = empty.r.filtersChecked.find((x) => x.filter === 'order-by');
    assert.deepEqual([f.verdict, f.rows_checked, f.why], ['unverified', 0, 'no row with a number in that column']);
    const one = await runWith(noteCmd, { view: 'blue-link', sections: ['notes'] }, { tableRows: { sellerNoteCmtBlueNoteTable: 1 } });
    assert.deepEqual([one.r.filtersChecked.find((x) => x.filter === 'order-by').verdict, one.r.filtersChecked.find((x) => x.filter === 'order-by').why], ['unverified', 'one row: no order to see']);
    const rt = await runWith(goodsCmd, { view: 'realtime' }, { realtimeCount: 1 });
    assert.equal(rt.r.filtersChecked.find((x) => x.filter === 'order-by').verdict, 'unverified');
    // --all over pages where the last holds one row: the order seen on the full pages still counts
    const all = await runWith(noteCmd, { view: 'cooperate', sections: ['notes'], all: true }, { tableRows: { sellerShoppingNoteDetailList: 11 } });
    assert.equal(all.r.filtersChecked.find((x) => x.filter === 'order-by').verdict, 'verified');
});

test('the run\'s date is the run\'s: a fixed-date block (the 30-day account list) does not stand for the window asked', async () => {
    const { r } = await runWith(noteCmd, {});
    assert.equal(blockOf(r, 'accounts').fixedDate, true);
    assert.equal(blockOf(r, 'accounts').period.mode, 'recent_30');
    assert.equal(r.date.mode, 'recent_1');
    assert.deepEqual(r.date.window, { start: '2026-09-28', end: '2026-09-28' });
});

test('market-data has no date of its own: the result says so; the shop\'s row, when absent, is an empty list (nothing withheld)', async () => {
    const { r } = await runWith(marketCmd, {});
    assert.equal(r.date.asked, null);
    assert.match(r.date.why, /no date of its own/);
    assert.deepEqual(blockOf(r, 'self').rows, []);
    assert.equal(blockOf(r, 'self').rowsWithheld, undefined);
    assert.deepEqual(r.withheld, [{ section: 'rank', endpoint: 'rankSearch', count: 0 }]);
});

test('the endpoints\' columns are counted for units like a block\'s; the platform\'s key order does not change the result\'s order', async () => {
    const { r } = await runWith(goodsCmd, { view: 'realtime' }, { realtimeCount: 2 });
    const b = blockOf(r, 'items');
    assert.equal(b.unitCoverage.metrics, 26);
    assert.ok(b.unitCoverage.withUnit >= 15, JSON.stringify(b.unitCoverage));
    assert.deepEqual(b.columns.filter((c) => !c.declaredByPage).map((c) => c.key), ['pv', 'refundAmt', 'refundOrderCnt', 'refundRate', 'uv'], 'the answer-only figures in a fixed order');
    const home = await runWith(storeCmd, { sections: ['funnel', 'entrances'] });
    assert.deepEqual(blockOf(home.r, 'funnel').rows.map((c) => c.metric), ['visitUserNum', 'goodsClickUserNum', 'directPayUserNum', 'pvClickRate', 'clickPayRate', 'pcPayRate'], 'the page\'s funnel order');
    assert.deepEqual(blockOf(home.r, 'entrances').rows.map((c) => c.metric), ['personalPageGmv', 'orderPageGmv', 'extraPageGmv']);
    assert.equal(col(blockOf(home.r, 'funnel'), 'visitUserNum').unit, 'count', 'the page code declares it (NumberFormatType.bigCount)');
    assert.equal(blockOf(home.r, 'funnel').count, null);
});

test('a list read whole across pages that repeat a row says why it is incomplete, and does not tell the user to use --all again', async () => {
    const h = harness(gateway({ overlap: 1, tableRows: { seller2TabItemList: 15 } }));
    const out = await fairCmd.run({ sections: ['items'], all: true }, h.ctx);
    assert.match(out.result.incomplete[0], /^items\/seller2TabItemList: read \d+ of 15 \(.*repeated/);
    assert.ok(h.notes.some((n) => /^\[INCOMPLETE\]/.test(n) && !/use --all/.test(n)));
});

test('the endpoint readers on their own: an inner "no" is the platform\'s, a category without children is a changed answer (the envelope reads the inner success first in a full run)', () => {
    assert.throws(() => readRealtimeItems({ response: { success: false }, items: [], count: 0, statisticsDate: '15:30:00' }, { now: NOW }), (e) => e.code === 'PLATFORM_ERROR' && /response.success false/.test(e.message));
    assert.throws(() => readRealtimeItems({ items: [], count: 0, statisticsDate: '15:30:00' }, { now: NOW }), (e) => e.code === 'SCHEMA_MISMATCH' && /no response.success/.test(e.message));
    assert.throws(() => readRealtimeItems({ response: { success: true }, count: 0, statisticsDate: '15:30:00' }, { now: NOW }), (e) => e.code === 'SCHEMA_MISMATCH' && /no items list/.test(e.message));
    assert.throws(() => readRankFilter({ response: { success: true }, category: [{ id: 'C1', name: '女装' }] }), (e) => e.code === 'SCHEMA_MISMATCH' && /category 0 is not/.test(e.message));
    assert.throws(() => readRankFilter({ response: { success: true }, category: [{ id: 'C1', name: '女装', childCategory: [{ id: 'C11' }] }] }), (e) => e.code === 'SCHEMA_MISMATCH' && /child 0 is not/.test(e.message));
});

test('goods-data realtime: an item whose figures carry another id or another stock is reported; a page that ignores its size is reported', async () => {
    const id = await runWith(goodsCmd, { view: 'realtime' }, { realtimeCount: 3, realtimeIdOff: true });
    assert.ok(id.r.problems.some((p) => /item \d+: data.id is not its itemInfo.itemId/.test(p)), id.r.problems.join('\n'));
    const stock = await runWith(goodsCmd, { view: 'realtime' }, { realtimeCount: 3, realtimeInventoryOff: true });
    assert.ok(stock.r.problems.some((p) => /item \d+: data.inventory is not its itemInfo.inventory/.test(p)));
    const size = await runWith(goodsCmd, { view: 'realtime' }, { realtimeCount: 12, ignoreSize: true });
    assert.ok(size.r.problems.some((p) => /page 1 of size 10 should hold 10 of 12 rows, it holds 12/.test(p)), size.r.problems.join('\n'));
});

test('a view that offers fewer dates refuses the others before sending (dateModes), whatever the run asks', () => {
    const view = { ...viewOf('live-data', 'sessions'), dateModes: ['now', 'recent_7'] };
    assert.throws(() => planRequests(view, { date: 'recent_30' }, NOW), /--date for this view is now \| recent_7/);
    assert.equal(planRequests(view, { date: 'recent_7', sections: ['overall'] }, NOW)[0].body.requestBody.blockElements[0].filterMap.dateType, 2);
});

test('--all over a sorted list: one page out of order fails the order check for the whole list (a later sorted page does not hide it)', async () => {
    const { r } = await runWith(noteCmd, { view: 'cooperate', sections: ['notes'], all: true }, { tableRows: { sellerShoppingNoteDetailList: 25 }, unsortedPages: [1] });
    const f = r.filtersChecked.find((x) => x.filter === 'order-by');
    assert.equal(f.verdict, 'failed');
    assert.ok(r.problems.some((p) => /not in desc order of payGmv/.test(p)));
});

test('market-data --raw: the ranking\'s rows alone make the result sensitive; an empty ranking does not', async () => {
    const ranked = await runWith(marketCmd, { raw: true, sections: ['rank'] }, { rankTotal: 2 });
    assert.equal(ranked.out.sensitive, true);
    assert.equal(blockOf(ranked.r, 'rank').rows.length, 2);
    const empty = await runWith(marketCmd, { raw: true, sections: ['rank'] }, { rankTotal: 0 });
    assert.equal(empty.out.sensitive, false);
});

test('--check-comparison in a custom window: a figure that answers differently to the very same request read twice is unstable — set aside as such, never called a mode difference', async () => {
    const { r } = await runWith(storeCmd, { date: '2026-09-01..2026-09-07', sections: ['overall'], 'check-comparison': true }, { unstable: ['sellerShopPageOverall', 'directPayGmv'], badRatio: ['sellerShopPageOverall', 'directPayGmv'] });
    const c = blockOf(r, 'overall').comparisonCheck;
    assert.deepEqual(c.modeSensitive, []);
    assert.deepEqual(c.unstable.map((u) => u.column), ['directPayGmv']);
    assert.match(c.unstable[0].why, /the same request answered a different value on a second read/);
    const f = r.filtersChecked.find((x) => x.filter === 'check-comparison');
    assert.deepEqual([f.cells_unstable, f.cells_disagree, f.verdict], [1, 0, 'partial']);
});
