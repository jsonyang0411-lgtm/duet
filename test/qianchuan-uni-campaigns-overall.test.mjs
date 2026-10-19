import { test } from 'node:test';
import assert from 'node:assert/strict';
import { main } from '../src/cli.mjs';
import * as uni from '../src/commands/qianchuan/uni-campaigns.mjs';
import { uniBody } from '../src/commands/qianchuan/uni-campaigns.mjs';
import {
    OVERALL_BID, OVERALL_DATASET, OVERALL_DEFAULT_PAGE_SIZE, OVERALL_LIST_PATH, OVERALL_MAX_PAGE_SIZE, OVERALL_METRICS, OVERALL_MODULES, OVERALL_SUMMARY_PATH,
    overallBody, overallPage, overallSummaryBody,
} from '../src/commands/qianchuan/overall-campaigns.mjs';
import { planRow } from '../src/commands/qianchuan/common.mjs';
import { fakeFetch, run as runHttp, sessionAt } from './http-helpers.mjs';
import { AAVID, GFVERSION, pageFactory, runCommand } from './qianchuan-write-helpers.mjs';

// `qianchuan uni-campaigns --scene overall|all`: the 商品乘方 plan table (AdlabScene 1) — the page's own two requests (list-summary for the total, list-required with the
// NESTED body for the rows), against a fake platform that answers in the shapes read live on 2026-10-09 (summary: data.totalNum as a STRING; list: adInfos, adStatsMap, adGoodsMap,
// moduleErrors, sessionId and a pagination with page and pageSize ONLY). Every id, name and figure here is made up.

const REQUIRED = '/ad/api/pmc/v1/uni-promotion/ad/list-required';
const SUMMARY = '/ad/api/pmc/v1/uni-promotion/ad/list-summary';
const OPTIONAL = '/ad/api/pmc/v1/uni-promotion/ad/list-optional';

const camel = (name) => name.match(/[a-z]+|\d+/g).map((w, i) => (i === 0 ? w : w[0].toUpperCase() + w.slice(1))).join('');
const cost = (n) => ({ statCostForRoi2: { value: 700 + n, controlType: 1, valueStr: `c${n}` } });

/** A plan row of the 乘方 table (the platform's own columns, adlabScene 1 at the top, as every row read live had). */
const ad = (id, over = {}) => ({
    id, name: `plan ${id}`, marGoal: 1, smartBidType: 0, adlabScene: 1, budget: '2500000', budgetMode: 0, ecpRoi2Goal: 3, externalActionName: 'x',
    adOptType: 0, adDeliveryType: 0, adDeliveryName: '投放中', frozenReasonType: 0, operation: { optStatusOperation: { editable: true, code: 0, msg: '' } },
    createTime: '1700000', modifyTime: '1700001', ...over,
});
/** The list-required answer of the 乘方 table: NO total in the pagination (page and pageSize only). */
const answer = (ads, { stats = {}, noStats = false, goods = {}, page = 1, pageSize = 100, moduleErrors = {}, sessionId = 'sess-9' } = {}) => ({
    status_code: 0, message: 'success',
    data: {
        adInfos: ads, ...(noStats ? {} : { adStatsMap: stats }), adGoodsMap: goods, adRoomInfoMap: {}, ownerCopyMaterialMap: {}, ownerCopyMaterialMidMap: {}, adDimensionsMap: {},
        moduleErrors, sessionId, pagination: { page, pageSize },
    },
});
const summaryAnswer = (totalNum) => ({ status_code: 0, message: 'success', data: { totalNum, totalMetrics: {} } });
const uniAnswer = (ads, total = ads.length) => ({
    status_code: 0, message: 'success',
    data: { adInfos: ads, adStatsMap: {}, adGoodsMap: {}, moduleErrors: {}, sessionId: 'sess-1', pagination: { page: 1, pageSize: 20, totalNum: String(total) } },
});

/**
 * The stand-in platform. `tables[<UniPromShopView>]` is { ads: [rows, in the order the table lists them], total?: the summary's totalNum (default: String(ads.length)), stats?: the adStatsMap }.
 * The list answers the page asked for (Page, PageSize) by slicing `ads`. `over.summary(body, view)` / `over.list(body, view, defaultAnswer)` replace an answer; `uni[<view>/<bid>]` are the
 * 全域 table's answers for the flat body (default: an empty page).
 */
function platform(tables = {}, over = {}, unis = {}) {
    return ({ url, body }) => {
        if (url.pathname === SUMMARY) {
            const view = body.AdFilter.UniPromShopFilter.UniPromShopView;
            const t = tables[view] ?? { ads: [] };
            return over.summary ? over.summary(body, view) : summaryAnswer(t.total ?? String(t.ads.length));
        }
        if (url.pathname === REQUIRED && body.Params) {
            const { Params: p } = body;
            const view = p.AdFilter.UniPromShopFilter.UniPromShopView;
            const t = tables[view] ?? { ads: [] };
            const { Page: page, PageSize: size } = p.PageParams;
            const slice = t.ads.slice((page - 1) * size, page * size);
            const stats = t.stats ?? {};
            const def = answer(slice, { stats, page, pageSize: size });
            return over.list ? over.list(body, view, def) : def;
        }
        if (url.pathname === REQUIRED) return unis[`${body.uniPromShopView}/${body.smartBidType}`] ?? uniAnswer([]);
        if (url.pathname === OPTIONAL) return uniAnswer([]);
        return { status_code: 999, message: `unexpected ${url.pathname}` };
    };
}

async function go(argv, handler) {
    const factory = pageFactory(handler);
    const r = await runCommand(argv, uni, 'uni-campaigns', factory);
    assert.equal(factory.closed, factory.made, 'every transport that was made was closed');
    return { ...r, factory };
}
const bodies = (r, path) => r.factory.sent.filter((s) => s.path === path).map((s) => JSON.parse(s.body));
const summaries = (r) => bodies(r, SUMMARY);
const overallLists = (r) => bodies(r, REQUIRED).filter((b) => b.Params);
const uniLists = (r) => bodies(r, REQUIRED).filter((b) => !b.Params);
const seen = (r) => r.factory.sent.map((s) => `${s.method} ${s.path}`);
// (the tests of this file pin the one-metric request of earlier versions, so they ask for it by name: --overall-columns cost; the page's own columns, the default, have their own file)
const OVERALL = ['--scene', 'overall', '--overall-columns', 'cost'];

// ---- the two requests, as the page builds them ---------------------------------------------------------------------------------------

test('the list-required body is the page\'s nested one, key for key (a separate builder from the 全域 table\'s flat uniBody)', () => {
    assert.deepEqual(overallBody({ aavid: '5550001', uniPromShopView: 1, start: '2026-10-08', end: '2026-10-09', page: 3, pageSize: 100 }), {
        _origin_ajax_: 1, UseNewChain: true,
        Params: {
            DiscardTotalNum: true, NeedRequestOptional: false, SophonxDataSetKey: 'overall_roi_promotion_list_for_product',
            AdFilter: {
                MarGoal: 1, AdlabScene: 1, SmartBidType: 0, DataTimeRange: { StartTime: '2026-10-08 00:00:00', EndTime: '2026-10-09 23:59:59' },
                UniPromShopFilter: { UniPromShopView: 1 },
            },
            OrderBy: { Field: 'create_time', Type: 2 }, PageParams: { Page: 3, PageSize: 100 }, Metrics: ['stat_cost_for_roi2'], ListAdsModules: [10, 4, 20],
        },
        aavid: '5550001',
    });
    // key order too (the text is what is signed and sent)
    assert.deepEqual(Object.keys(overallBody({ aavid: 'a', uniPromShopView: 2, start: 's', end: 'e', page: 1, pageSize: 1 })), ['_origin_ajax_', 'UseNewChain', 'Params', 'aavid']);
    assert.deepEqual(Object.keys(overallBody({ aavid: 'a', uniPromShopView: 2, start: 's', end: 'e', page: 1, pageSize: 1 }).Params),
        ['DiscardTotalNum', 'NeedRequestOptional', 'SophonxDataSetKey', 'AdFilter', 'OrderBy', 'PageParams', 'Metrics', 'ListAdsModules']);
    assert.deepEqual(overallBody({ aavid: 'a', uniPromShopView: 2, start: 's', end: 'e', page: 1, pageSize: 1 }).Params.AdFilter.UniPromShopFilter, { UniPromShopView: 2 });
});

test('the list-summary body is the page\'s, key for key', () => {
    assert.deepEqual(overallSummaryBody({ aavid: '5550001', uniPromShopView: 2, start: '2026-10-08', end: '2026-10-09' }), {
        DiscardTotalNum: true,
        AdFilter: {
            MarGoal: 1, AdlabMode: 1, AdlabScene: 1, SmartBidType: 0, UniPromShopFilter: { UniPromShopView: 2 }, StartTime: '2026-10-08 00:00:00', EndTime: '2026-10-09 23:59:59',
        },
        Metrics: [], aavid: '5550001',
    });
    assert.deepEqual(Object.keys(overallSummaryBody({ aavid: 'a', uniPromShopView: 1, start: 's', end: 'e' })), ['DiscardTotalNum', 'AdFilter', 'Metrics', 'aavid']);
    assert.deepEqual(Object.keys(overallSummaryBody({ aavid: 'a', uniPromShopView: 1, start: 's', end: 'e' }).AdFilter),
        ['MarGoal', 'AdlabMode', 'AdlabScene', 'SmartBidType', 'UniPromShopFilter', 'StartTime', 'EndTime']);
});

test('the bodies are pinned as TEXT, key order at every level (the text is what is signed and sent): the unit builders and the wire equal the literal strings', async () => {
    const listText = (aavid, view, page, pageSize, start, end) => '{"_origin_ajax_":1,"UseNewChain":true,"Params":{"DiscardTotalNum":true,"NeedRequestOptional":false,"SophonxDataSetKey":"overall_roi_promotion_list_for_product",'
        + `"AdFilter":{"MarGoal":1,"AdlabScene":1,"SmartBidType":0,"DataTimeRange":{"StartTime":"${start} 00:00:00","EndTime":"${end} 23:59:59"},"UniPromShopFilter":{"UniPromShopView":${view}}},`
        + `"OrderBy":{"Field":"create_time","Type":2},"PageParams":{"Page":${page},"PageSize":${pageSize}},"Metrics":["stat_cost_for_roi2"],"ListAdsModules":[10,4,20]},"aavid":"${aavid}"}`;
    const summaryText = (aavid, view, start, end) => `{"DiscardTotalNum":true,"AdFilter":{"MarGoal":1,"AdlabMode":1,"AdlabScene":1,"SmartBidType":0,"UniPromShopFilter":{"UniPromShopView":${view}},"StartTime":"${start} 00:00:00","EndTime":"${end} 23:59:59"},"Metrics":[],"aavid":"${aavid}"}`;
    assert.equal(JSON.stringify(overallBody({ aavid: '5550001', uniPromShopView: 1, start: '2026-10-08', end: '2026-10-09', page: 3, pageSize: 100 })), listText('5550001', 1, 3, 100, '2026-10-08', '2026-10-09'));
    assert.equal(JSON.stringify(overallBody({ aavid: '5550001', uniPromShopView: 2, start: '2026-10-09', end: '2026-10-09', page: 1, pageSize: 7 })), listText('5550001', 2, 1, 7, '2026-10-09', '2026-10-09'));
    assert.equal(JSON.stringify(overallSummaryBody({ aavid: '5550001', uniPromShopView: 2, start: '2026-10-08', end: '2026-10-09' })), summaryText('5550001', 2, '2026-10-08', '2026-10-09'));
    assert.equal(JSON.stringify(overallSummaryBody({ aavid: '5550001', uniPromShopView: 1, start: '2026-10-09', end: '2026-10-09' })), summaryText('5550001', 1, '2026-10-09', '2026-10-09'));
    const r = await go([...OVERALL, '--start', '2026-10-08', '--end', '2026-10-09'], platform({ 1: { ads: [ad('7001')] }, 2: { ads: [] } }));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.factory.sent.map((x) => x.body), [
        summaryText(AAVID, 1, '2026-10-08', '2026-10-09'), listText(AAVID, 1, 1, 100, '2026-10-08', '2026-10-09'),
        summaryText(AAVID, 2, '2026-10-08', '2026-10-09'), listText(AAVID, 2, 1, 100, '2026-10-08', '2026-10-09'),
    ], 'the bytes that left, view by view');
});

test('the constants: the paths, the dataset, ONE metric, the three modules, bid 0, page size 100 (default and ceiling) — and a builder\'s metric list is a copy', () => {
    assert.equal(OVERALL_LIST_PATH, REQUIRED);
    assert.equal(OVERALL_SUMMARY_PATH, SUMMARY);
    assert.equal(OVERALL_DATASET, 'overall_roi_promotion_list_for_product');
    assert.deepEqual([...OVERALL_METRICS], ['stat_cost_for_roi2']);
    assert.deepEqual([...OVERALL_MODULES], [10, 4, 20]);
    assert.equal(OVERALL_BID, 0);
    assert.equal(OVERALL_DEFAULT_PAGE_SIZE, 100);
    assert.equal(OVERALL_MAX_PAGE_SIZE, 100);
    assert.ok(Object.isFrozen(OVERALL_METRICS) && Object.isFrozen(OVERALL_MODULES));
    const body = overallBody({ aavid: 'a', uniPromShopView: 1, start: 's', end: 'e', page: 1, pageSize: 1 });
    body.Params.Metrics.push('x');
    body.Params.ListAdsModules.push(99);
    assert.deepEqual([...OVERALL_METRICS], ['stat_cost_for_roi2'], 'the shared constant is not changed through a body');
    assert.deepEqual([...OVERALL_MODULES], [10, 4, 20]);
});

test('a run sends, per view, the summary first and then the list pages, with the page\'s bodies, the account in the query only, the window of --start/--end', async () => {
    const tables = { 1: { ads: [ad('7001'), ad('7002')] }, 2: { ads: [] } };
    const r = await go([...OVERALL, '--start', '2026-10-08', '--end', '2026-10-09'], platform(tables));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(seen(r), [`POST ${SUMMARY}`, `POST ${REQUIRED}`, `POST ${SUMMARY}`, `POST ${REQUIRED}`], 'a summary then a list for each of the two views — list-optional is never asked');
    const [first, second] = r.factory.sent;
    assert.deepEqual(JSON.parse(first.body), overallSummaryBody({ aavid: AAVID, uniPromShopView: 1, start: '2026-10-08', end: '2026-10-09' }));
    assert.deepEqual(JSON.parse(second.body), overallBody({ aavid: AAVID, uniPromShopView: 1, start: '2026-10-08', end: '2026-10-09', page: 1, pageSize: 100 }));
    assert.deepEqual(r.factory.sent.map((s) => s.query), Array(4).fill({ aavid: AAVID, gfversion: GFVERSION }), 'aavid and gfversion in the QUERY');
    assert.deepEqual(JSON.parse(r.factory.sent[3].body), overallBody({ aavid: AAVID, uniPromShopView: 2, start: '2026-10-08', end: '2026-10-09', page: 1, pageSize: 100 }));
    assert.equal(JSON.parse(r.factory.sent[2].body).AdFilter.UniPromShopFilter.UniPromShopView, 2);
});

test('the summary is asked ONCE per listing, however many pages the list takes', async () => {
    const r = await go([...OVERALL, '--view', 'product', '--page-size', '2'], platform({ 1: { ads: [ad('7001'), ad('7002'), ad('7003'), ad('7004'), ad('7005')] } }));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(seen(r), [`POST ${SUMMARY}`, `POST ${REQUIRED}`, `POST ${REQUIRED}`, `POST ${REQUIRED}`]);
    assert.deepEqual(overallLists(r).map((b) => [b.Params.PageParams.Page, b.Params.PageParams.PageSize]), [[1, 2], [2, 2], [3, 2]]);
});

// ---- the result ----------------------------------------------------------------------------------------------------------------------

test('the result: one listing per view, marked with its scene, the total from the summary (a string of digits read as a number), rows with their scene, ONE figure each', async () => {
    const stats = { 7001: { metrics: cost(1) }, 7002: { metrics: cost(2) } };
    const tables = { 1: { ads: [ad('7001'), ad('7002'), ad('7003')], total: '3', stats }, 2: { ads: [] } };
    const r = await go([...OVERALL, '--start', '2026-10-08', '--end', '2026-10-09'], platform(tables));
    assert.equal(r.code, 0, r.err);
    const j = r.json();
    assert.equal(j.command, 'uni-campaigns');
    assert.equal(j.goal, 'product');
    assert.deepEqual(j.scenes, ['overall']);
    assert.deepEqual(j.window, { start: '2026-10-08', end: '2026-10-09' });
    assert.equal(j.complete, true);
    assert.deepEqual(j.listings.map((l) => [l.scene, l.view, l.bid]), [['overall', '商品自选', '控成本投放'], ['overall', '全店托管', '控成本投放']]);
    const [product, shop] = j.listings;
    assert.deepEqual(product.request, { mar_goal: 1, adlabScene: 1, uniPromShopView: 1, smartBidType: 0 });
    assert.deepEqual(shop.request, { mar_goal: 1, adlabScene: 1, uniPromShopView: 2, smartBidType: 0 });
    assert.deepEqual(product.statsWindow, { start: '2026-10-08', end: '2026-10-09' });
    assert.deepEqual(product.statsMetrics, ['stat_cost_for_roi2']);
    assert.equal(product.total, 3, 'the summary\'s "3" as a number');
    assert.equal(product.returned, 3);
    assert.equal(product.complete, true);
    assert.deepEqual(product.rows.map((x) => x.id), ['7001', '7002', '7003']);
    for (const row of product.rows) assert.deepEqual([row.adlabScene, row.scene], [1, 'overall']);
    assert.deepEqual(product.rows[0].stats, { stat_cost_for_roi2: { value: 701, valueStr: 'c1', controlType: 1 } }, 'ONE figure, keyed by the request\'s metric name, the cell as sent');
    assert.deepEqual(Object.keys(product.rows[0].stats), ['stat_cost_for_roi2']);
    assert.equal(product.rows[2].stats, null, 'a plan the map does not mention has no figure — null, not zero');
    assert.deepEqual(shop.rows, []);
    assert.equal(shop.total, 0);
    assert.equal(shop.complete, true);
});

test('a row is a 全域 row\'s columns (planRow) plus its figure: same keys in the same order, diagnosis unknown (no list-optional)', async () => {
    const r = await go([...OVERALL, '--view', 'product'], platform({ 1: { ads: [ad('7001')], stats: { 7001: { metrics: cost(1) } } } }));
    assert.equal(r.code, 0, r.err);
    const [row] = r.json().listings[0].rows;
    assert.deepEqual(Object.keys(row), [...Object.keys(planRow({ id: 1 })), 'stats']);
    const { stats: _s, ...columns } = row;
    assert.deepEqual(columns, planRow({ ...ad('7001'), goods: null }, undefined));
    assert.equal(row.status.diagnosis, null);
    assert.equal(row.status.switch, 'on');
    assert.equal(row.smartBidType, 0);
    assert.equal(row.marGoal, 1);
});

test('the goods of a row come from adGoodsMap as for a 全域 row; the figure of a row comes from the SAME cells (a malformed entry is SCHEMA_MISMATCH naming the plan and the field, the KIND of the value only)', async () => {
    const goods = { 7001: [{ id: '901', name: 'goods', promotionId: '55' }] };
    const r = await go([...OVERALL, '--view', 'product'], platform({ 1: { ads: [ad('7001')] } }, { list: (_b, _v, def) => ({ ...def, data: { ...def.data, adGoodsMap: goods } }) }));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().listings[0].rows[0].products, [{ id: '901', name: 'goods', promotionId: '55' }]);
    for (const [entry, message] of [['x', /plan 7001: its adStatsMap entry is text, not an object/], [{ metrics: { statCostForRoi2: 8123456 } }, /plan 7001: metric statCostForRoi2 is a number, not a cell/],
        [{ metrics: { statCostForRoi2: { valueStr: 12 } } }, /plan 7001: statCostForRoi2\.valueStr is a number, not text/]]) {
        const bad = await go([...OVERALL, '--view', 'product'], platform({ 1: { ads: [ad('7001')], stats: { 7001: entry } } }));
        assert.equal(bad.code, 1, bad.err);
        assert.match(bad.err, /\[SCHEMA_MISMATCH\]/);
        assert.match(bad.err, message);
        assert.ok(!bad.err.includes('8123456'), 'a figure of the account never reaches the error text');
        assert.equal(bad.out, '');
    }
});

test('--raw keeps the platform\'s rows (with their goods) and the whole adStatsMap entry of the plan as `stats`; an answer with no adStatsMap says so in the notes', async () => {
    const entry = { metrics: { ...cost(1), someOtherMetric: { value: 1, controlType: 2, valueStr: 'y' } }, extra: 'kept' };
    const r = await go([...OVERALL, '--view', 'product', '--raw'], platform({ 1: { ads: [ad('7001'), ad('7002')], stats: { 7001: entry } } }));
    assert.equal(r.code, 0, r.err);
    const [a, b] = r.json().listings[0].rows;
    assert.deepEqual(a.stats, entry);
    assert.equal(b.stats, null);
    assert.equal(a.budget, '2500000', 'the platform\'s own row');
    assert.equal(a.adlabScene, 1);
    assert.equal(a.adOptType, 0, 'the platform\'s own key, not the projected status block');
    assert.equal(Object.hasOwn(a, 'status'), false, 'a raw row is not projected');
    assert.equal(Object.hasOwn(a, 'products'), false);
    assert.equal(a.goods, null, 'the goods are attached as planPage attaches them (null: the map has no entry)');
    const projected = await go([...OVERALL, '--view', 'product'], platform({ 1: { ads: [ad('7001'), ad('7002')], stats: { 7001: entry } } }));
    assert.equal(Object.hasOwn(projected.json().listings[0].rows[0], 'status'), true, 'and without --raw it is');
    const none = await go([...OVERALL, '--view', 'product'], platform({ 1: { ads: [ad('7001')] } }, { list: (_b, _v, def) => { delete def.data.adStatsMap; return def; } }));
    assert.equal(none.code, 0, none.err);
    assert.deepEqual(none.json().listings[0].notes, [{ page: 1, statsMissing: 'list-required answered no adStatsMap: every plan of this page has stats null' }]);
    assert.equal(none.json().listings[0].rows[0].stats, null);
});

test('the platform\'s moduleErrors of a page are kept in the notes (like a 全域 page)', async () => {
    const r = await go([...OVERALL, '--view', 'product'], platform({ 1: { ads: [ad('7001')] } }, { list: (_b, _v, def) => ({ ...def, data: { ...def.data, moduleErrors: { 10: 'stats unavailable' } } }) }));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().listings[0].notes, [{ page: 1, moduleErrors: { 10: 'stats unavailable' } }]);
});

test('list-optional is NOT asked for scene 1, with or without --no-optional, and the result says so (a plan\'s diagnosis stays null)', async () => {
    for (const extra of [[], ['--no-optional']]) {
        const r = await go([...OVERALL, ...extra], platform({ 1: { ads: [ad('7001')] } }));
        assert.equal(r.code, 0, r.err);
        assert.ok(!r.factory.sent.some((s) => s.path === OPTIONAL));
        assert.match(r.json().optional, /^not asked for the 商品乘方 scene: its list-optional request was never captured, so status\.diagnosis is null/);
        assert.equal(r.json().listings[0].rows[0].status.diagnosis, null);
    }
});

test('what complete means is in the result: per listing, one view of ONE scene — said for each scene choice, and never as a count of the account', async () => {
    const overall = await go([...OVERALL, '--view', 'product'], platform({ 1: { ads: [] } }));
    assert.match(overall.json().completeMeans, /^complete says every listing \(one view and bid type of the 商品乘方 scene, adlabScene 1\) was read to its end\. It is not a count of the account's plans: its 全域 plans \(adlabScene 0/);
    assert.match(overall.json().completeMeans, /--scene uni \(the default\), or both scenes with --scene all/);
    assert.match(overall.json().completeMeans, /推直播间 plans are in no listing/);
    const dflt = await go(['--no-optional'], platform());
    assert.match(dflt.json().completeMeans, /^complete says every listing \(one view and bid type of the 全域 scene, adlabScene 0\) was read to its end\. It is not a count of the account's plans: its 商品乘方 plans \(adlabScene 1/);
    assert.match(dflt.json().completeMeans, /--scene overall, or both scenes with --scene all/);
    const all = await go(['--scene', 'all', '--no-optional'], platform());
    assert.match(all.json().completeMeans, /ONE scene each: the 全域 scene, adlabScene 0, and the 商品乘方 scene, adlabScene 1\) was read to its end\. It is still not a count of the account's plans/);
    // a 乘方 listing's total is list-summary's — said in the result, with what that does not cover
    for (const means of [overall.json().completeMeans, all.json().completeMeans]) {
        assert.match(means, /A 商品乘方 listing's total is list-summary's \(the number the page itself pages by; its list answer carries none\) and its read stops where the rows read reach it: a table that holds more rows than list-summary says is noticed only when a page comes back past that total, not when the total is an exact multiple of the page size\./);
    }
    assert.doesNotMatch(dflt.json().completeMeans, /list-summary/, 'the default run reads no 乘方 listing: its sentence is what it was');
});

// ---- paging and the total ------------------------------------------------------------------------------------------------------------

test('paging: the pages are asked until the summary\'s total is reached AND a page comes back that is not full (a total that is an exact multiple of the page size asks ONE further page, which is empty: a full page is not the proven end of a table whose total lags — paging.mjs rule 5); the rows are all there, complete', async () => {
    for (const [count, size, pages] of [[7, 3, 3], [6, 3, 3], [3, 3, 2], [1, 100, 1], [4, 1, 5]]) {
        const ads = Array.from({ length: count }, (_, i) => ad(String(7100 + i)));
        const r = await go([...OVERALL, '--view', 'product', '--page-size', String(size)], platform({ 1: { ads } }));
        assert.equal(r.code, 0, r.err);
        const l = r.json().listings[0];
        assert.equal(l.pages, pages, `${count} rows by ${size}`);
        assert.equal(l.returned, count);
        assert.equal(l.total, count);
        assert.equal(l.complete, true);
        assert.deepEqual(l.rows.map((x) => x.id), ads.map((x) => x.id), 'the order of the table');
        assert.equal(overallLists(r).length, pages);
    }
});

test('the total may come as a number too; an empty view whose summary says "0" is complete with no rows (one list request is still made: the summary cannot hide plans)', async () => {
    const asNumber = await go([...OVERALL, '--view', 'product'], platform({ 1: { ads: [ad('7001')] } }, { summary: () => summaryAnswer(1) }));
    assert.equal(asNumber.code, 0, asNumber.err);
    assert.equal(asNumber.json().listings[0].total, 1);
    const empty = await go([...OVERALL, '--view', 'shop'], platform({ 2: { ads: [], total: '0' } }));
    assert.equal(empty.code, 0, empty.err);
    assert.deepEqual(seen(empty), [`POST ${SUMMARY}`, `POST ${REQUIRED}`]);
    const l = empty.json().listings[0];
    assert.deepEqual([l.total, l.returned, l.complete, l.rows], [0, 0, true, []]);
});

test('an EMPTY page may leave out adGoodsMap and pagination (the answer of a view with no plan was never seen for this table) — a page with rows may not', async () => {
    for (const trimmed of [{ adInfos: [] }, { adInfos: [], adGoodsMap: null, pagination: null }, { adInfos: [], adStatsMap: null, moduleErrors: null }]) {
        const r = await go([...OVERALL, '--view', 'shop'], platform({ 2: { ads: [], total: '0' } }, { list: () => ({ status_code: 0, message: 'success', data: trimmed }) }));
        assert.equal(r.code, 0, r.err);
        assert.equal(r.json().listings[0].complete, true);
        assert.equal(r.json().listings[0].notes, undefined);
    }
    for (const field of ['adGoodsMap', 'pagination']) {
        const r = await go([...OVERALL, '--view', 'product'], platform({ 1: { ads: [ad('7001')] } }, { list: (_b, _v, def) => { delete def.data[field]; return def; } }));
        assert.equal(r.code, 1, field);
        assert.match(r.err, new RegExp(`\\[SCHEMA_MISMATCH\\].*"${field}" is missing, not an object`), field);
        assert.equal(r.out, '');
    }
    // and an empty page's maps, when present, must still be what they were seen to be: only a map that is LEFT OUT (missing or null) reads as empty — a falsy stranger does not
    const bad = await go([...OVERALL, '--view', 'shop'], platform({ 2: { ads: [], total: '0' } }, { list: () => ({ status_code: 0, message: 'success', data: { adInfos: [], adGoodsMap: [] } }) }));
    assert.equal(bad.code, 1);
    assert.match(bad.err, /\[SCHEMA_MISMATCH\].*"adGoodsMap" is a list, not an object/);
    for (const [field, value, kind] of [['adGoodsMap', 0, 'a number'], ['adGoodsMap', '', 'a string'], ['adGoodsMap', false, 'a boolean'], ['pagination', 0, 'a number'], ['pagination', '', 'a string'], ['pagination', false, 'a boolean']]) {
        const r = await go([...OVERALL, '--view', 'shop'], platform({ 2: { ads: [], total: '0' } }, { list: () => ({ status_code: 0, message: 'success', data: { adInfos: [], [field]: value } }) }));
        assert.equal(r.code, 1, `${field} ${JSON.stringify(value)}`);
        assert.match(r.err, new RegExp(`\\[SCHEMA_MISMATCH\\].*"${field}" is ${kind}, not an object`), `${field} ${JSON.stringify(value)}`);
        assert.equal(r.out, '');
    }
});

test('an EMPTY view may leave out adInfos itself (missing or null) — only when list-summary says the view holds no plan; with plans promised it stays the SCHEMA_MISMATCH it was, and a stranger is one always', async () => {
    for (const data of [{}, { adInfos: null }, { adInfos: undefined, adGoodsMap: {} }, { pagination: { page: 1, pageSize: 100 } }, { adInfos: null, adGoodsMap: null, pagination: null, moduleErrors: null, adStatsMap: null }]) {
        const r = await go([...OVERALL, '--view', 'shop'], platform({ 2: { ads: [], total: '0' } }, { list: () => ({ status_code: 0, message: 'success', data }) }));
        assert.equal(r.code, 0, `${JSON.stringify(data)}: ${r.err}`);
        const l = r.json().listings[0];
        assert.deepEqual([l.total, l.returned, l.complete, l.rows], [0, 0, true, []], JSON.stringify(data));
        assert.equal(l.notes, undefined, JSON.stringify(data));
    }
    // (the good view is read in full and the empty one does not take the command down — the first live run of both views must not hang on the shape of the second)
    const both = await go([...OVERALL], platform({ 1: { ads: [ad('7001'), ad('7002')] }, 2: { ads: [], total: '0' } }, { list: (_b, view, def) => (view === 2 ? { status_code: 0, message: 'success', data: { adInfos: null } } : def) }));
    assert.equal(both.code, 0, both.err);
    assert.deepEqual(both.json().listings.map((l) => [l.view, l.total, l.returned, l.complete]), [['商品自选', 2, 2, true], ['全店托管', 0, 0, true]]);
    const all = await go(['--scene', 'all', '--no-optional'], platform({ 1: { ads: [ad('7001')] }, 2: { ads: [], total: '0' } }, { list: (_b, view, def) => (view === 2 ? { status_code: 0, message: 'success', data: {} } : def) }));
    assert.equal(all.code, 0, all.err);
    assert.equal(all.json().complete, true);
    // plans promised, adInfos left out: a changed answer, loud, nothing on stdout
    for (const [data, kind] of [[{}, 'missing'], [{ adInfos: null }, 'null']]) {
        const bad = await go([...OVERALL, '--view', 'product'], platform({ 1: { ads: [], total: '3' } }, { list: () => ({ status_code: 0, message: 'success', data }) }));
        assert.equal(bad.code, 1, kind);
        assert.match(bad.err, new RegExp(`\\[SCHEMA_MISMATCH\\].*"adInfos" is ${kind}, not a list`), kind);
        assert.equal(bad.out, '', kind);
    }
    // the rows read so far must reach the total: a page past the end of a read that is not finished is not an empty page
    const later = await go([...OVERALL, '--view', 'product', '--page-size', '2'], platform({ 1: { ads: [ad('7001'), ad('7002'), ad('7003')], total: '3' } }, { list: (b, _v, def) => (b.Params.PageParams.Page === 2 ? { status_code: 0, message: 'success', data: { adInfos: null } } : def) }));
    assert.equal(later.code, 1);
    assert.match(later.err, /\[SCHEMA_MISMATCH\].*page 2.*"adInfos" is null, not a list/);
    // a stranger is a stranger even for an empty view
    for (const [value, kind] of [['x', 'a string'], [{}, 'an object'], [0, 'a number'], [false, 'a boolean'], ['', 'a string']]) {
        const odd = await go([...OVERALL, '--view', 'shop'], platform({ 2: { ads: [], total: '0' } }, { list: () => ({ status_code: 0, message: 'success', data: { adInfos: value } }) }));
        assert.equal(odd.code, 1, JSON.stringify(value));
        assert.match(odd.err, new RegExp(`\\[SCHEMA_MISMATCH\\].*"adInfos" is ${kind}, not a list`), JSON.stringify(value));
        assert.equal(odd.out, '');
    }
    // the unit: overallPage takes `exhausted` — the rows read before the page already reach the summary's total
    assert.deepEqual(overallPage({ status_code: 0, data: {} }, 'x', { exhausted: true }).list, []);
    assert.deepEqual(overallPage({ status_code: 0, data: { adInfos: null } }, 'x', { exhausted: true }).list, []);
    assert.throws(() => overallPage({ status_code: 0, data: {} }, 'x'), /SCHEMA_MISMATCH.*"adInfos" is missing, not a list/);
    assert.throws(() => overallPage({ status_code: 0, data: { adInfos: null } }, 'x', { exhausted: false }), /SCHEMA_MISMATCH.*"adInfos" is null, not a list/);
    assert.throws(() => overallPage({ status_code: 0, data: { adInfos: 'x' } }, 'x', { exhausted: true }), /SCHEMA_MISMATCH.*"adInfos" is a string, not a list/);
});

test('a summary that disagrees with the rows: fewer rows than it says → not complete and a note; more rows than it says → totalExceeded, not complete; zero said, rows given → not complete', async () => {
    const fewer = await go([...OVERALL, '--view', 'product', '--page-size', '2'], platform({ 1: { ads: [ad('7001'), ad('7002'), ad('7003')], total: '5' } }));
    assert.equal(fewer.code, 0, fewer.err);
    const f = fewer.json().listings[0];
    assert.deepEqual([f.total, f.returned, f.complete], [5, 3, false]);
    assert.deepEqual(f.notes, [{ page: 3, summaryDisagrees: 'list-summary says 5 plans but the list ran out after 3' }]);
    assert.equal(fewer.json().complete, false, 'the result is complete only if every listing is');

    const none = await go([...OVERALL, '--view', 'product'], platform({ 1: { ads: [], total: '4' } }));
    assert.deepEqual(none.json().listings[0].notes, [{ page: 1, summaryDisagrees: 'list-summary says 4 plans but the list ran out after 0' }]);
    assert.equal(none.json().listings[0].complete, false);

    // (a page that brings the rows exactly to the total is not the end when it is full: the next page is asked, so a third row the table holds is found — the late total of the colleague's finding, 2026-10-16)
    const more = await go([...OVERALL, '--view', 'product', '--page-size', '2'], platform({ 1: { ads: [ad('7001'), ad('7002'), ad('7003')], total: '2' } }));
    const m = more.json().listings[0];
    assert.deepEqual([m.total, m.returned, m.complete, m.pages, m.totalExceeded], [2, 3, false, 2, { reported: 2, returned: 3 }], 'the read goes on past a full page that reaches the total, finds the third row, and says the total was late');
    const wide = await go([...OVERALL, '--view', 'product'], platform({ 1: { ads: [ad('7001'), ad('7002'), ad('7003')], total: '2' } }));
    const w = wide.json().listings[0];
    assert.deepEqual([w.returned, w.complete, w.totalExceeded], [3, false, { reported: 2, returned: 3 }]);
    const zero = await go([...OVERALL, '--view', 'shop'], platform({ 2: { ads: [ad('7001')], total: '0' } }));
    const z = zero.json().listings[0];
    assert.deepEqual([z.returned, z.complete, z.totalExceeded], [1, false, { reported: 0, returned: 1 }]);
});

test('a plan id on two pages means the table shifted while it was read: not complete, the ids are listed', async () => {
    // (page 3 is asked — a full page that reaches the total is not the end — and is empty)
    const pages = { 1: answer([ad('7001'), ad('7002')], { page: 1, pageSize: 2 }), 2: answer([ad('7002'), ad('7003')], { page: 2, pageSize: 2 }), 3: answer([], { page: 3, pageSize: 2 }) };
    const r = await go([...OVERALL, '--view', 'product', '--page-size', '2'], platform({ 1: { ads: [], total: '4' } }, { list: (b) => pages[b.Params.PageParams.Page] }));
    assert.equal(r.code, 0, r.err);
    const l = r.json().listings[0];
    assert.deepEqual(l.duplicateIds, ['7002']);
    assert.equal(l.complete, false);
});

test('--limit and --max-pages end a read early: not complete, never silent', async () => {
    const ads = Array.from({ length: 7 }, (_, i) => ad(String(7200 + i)));
    const limited = await go([...OVERALL, '--view', 'product', '--page-size', '3', '--limit', '4'], platform({ 1: { ads } }));
    const l = limited.json().listings[0];
    assert.deepEqual([l.returned, l.total, l.complete, l.pages], [4, 7, false, 2]);
    const capped = await go([...OVERALL, '--view', 'product', '--page-size', '3', '--max-pages', '1'], platform({ 1: { ads } }));
    const c = capped.json().listings[0];
    assert.deepEqual([c.returned, c.total, c.complete, c.pages], [3, 7, false, 1]);
    assert.equal(capped.json().complete, false);
});

test('the page size: 100 by default (the 全域 table\'s default stays 20), 100 at most, a bad value is a usage error with nothing opened', async () => {
    const dflt = await go([...OVERALL, '--view', 'product'], platform({ 1: { ads: [ad('7001')] } }));
    assert.equal(overallLists(dflt)[0].Params.PageParams.PageSize, 100);
    const small = await go([...OVERALL, '--view', 'product', '--page-size', '5'], platform({ 1: { ads: [ad('7001')] } }));
    assert.equal(overallLists(small)[0].Params.PageParams.PageSize, 5);
    const uniDefault = await go(['--view', 'product', '--bid', 'custom', '--no-optional'], platform());
    assert.equal(uniLists(uniDefault)[0].page_size, 20, 'the 全域 default is unchanged');
    for (const size of ['101', '0', '-1', '2.5', 'abc', '']) {
        const bad = await go([...OVERALL, '--page-size', size], platform());
        assert.equal(bad.code, 2, `--page-size ${size}: ${bad.err}`);
        assert.equal(bad.factory.made, 0, 'nothing was opened');
    }
});

// ---- every row must be a 乘方 row ----------------------------------------------------------------------------------------------------

test('a row that does not read adlabScene 1 fails the whole command (the platform ignored the scene): 0, another number, none at all, text — nothing on stdout, the plan named, no value quoted', async () => {
    const cases = [
        ['adlabScene 0', ad('7002', { adlabScene: 0 }), /plan 7002 reads adlabScene 0, not 1/],
        ['adlabScene 2', ad('7002', { adlabScene: 2 }), /plan 7002 reads adlabScene 2, not 1/],
        ['no adlabScene', (() => { const x = ad('7002'); delete x.adlabScene; return x; })(), /plan 7002 reads adlabScene \(none\), not 1/],
        ['null adlabScene', ad('7002', { adlabScene: null }), /plan 7002 reads adlabScene \(none\), not 1/],
        ['adlabScene text', ad('7002', { adlabScene: 'secret-77' }), /"adlabScene" is text, not a whole number/],
        ['adlabScene true', ad('7002', { adlabScene: true }), /"adlabScene" is a boolean, not a whole number/],
        ['nested 0 only', (() => { const x = ad('7002', { autoManageCmd: { adlabScene: 0 } }); delete x.adlabScene; return x; })(), /plan 7002 reads adlabScene 0, not 1/],
    ];
    for (const [name, bad, message] of cases) {
        const r = await go([...OVERALL, '--view', 'product'], platform({ 1: { ads: [ad('7001'), bad, ad('7003')] } }));
        assert.equal(r.code, 1, `${name}: ${r.err}`);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/, name);
        assert.match(r.err, message, name);
        assert.ok(!r.err.includes('secret-77'), `${name}: the value is not quoted`);
        assert.equal(r.out, '', `${name}: nothing was concluded`);
    }
});

test('the page\'s own kind test decides, not only the top-level field: autoManageCmd.adlabScene 1 alone is a 乘方 row, and so is a top-level 0 beside a nested 1 (the first non-zero value)', async () => {
    const nestedOnly = (() => { const x = ad('7001', { autoManageCmd: { adlabScene: 1 } }); delete x.adlabScene; return x; })();
    const zeroBeside = ad('7002', { adlabScene: 0, autoManageCmd: { adlabScene: 1 } });
    const r = await go([...OVERALL, '--view', 'product'], platform({ 1: { ads: [nestedOnly, zeroBeside] } }));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().listings[0].rows.map((x) => [x.id, x.adlabScene, x.scene]), [['7001', 1, 'overall'], ['7002', 1, 'overall']]);
});

test('the scene check runs on every page, not only the first', async () => {
    const r = await go([...OVERALL, '--view', 'product', '--page-size', '2'], platform({ 1: { ads: [ad('7001'), ad('7002'), ad('7003', { adlabScene: 0 })] } }));
    assert.equal(r.code, 1);
    assert.match(r.err, /plan 7003 reads adlabScene 0, not 1/);
    assert.equal(r.out, '');
});

test('overallPage: the checks as a unit — an empty page, a page of 乘方 rows, a page with a stranger', () => {
    const page = overallPage(answer([ad('7001')], { stats: { 7001: { metrics: cost(1) } } }), 'x');
    assert.deepEqual(page.list.map((x) => x.id), ['7001']);
    assert.equal(page.total, null, 'the list answer has no total');
    assert.deepEqual(page.list[0].stats, { stat_cost_for_roi2: { value: 701, valueStr: 'c1', controlType: 1 } });
    assert.deepEqual(overallPage({ status_code: 0, data: { adInfos: [] } }, 'x').list, []);
    assert.throws(() => overallPage(answer([ad('7001'), ad('7002', { adlabScene: 0 })]), 'x'), /SCHEMA_MISMATCH.*plan 7002 reads adlabScene 0, not 1/);
    assert.throws(() => overallPage({ status_code: 0, data: { adInfos: {} } }), /SCHEMA_MISMATCH/);
    assert.throws(() => overallPage({ status_code: 0 }, 'x'), /SCHEMA_MISMATCH/);
});

// ---- the summary's own answer --------------------------------------------------------------------------------------------------------

test('a broken summary is loud: a business refusal is the platform\'s word; a totalNum that is missing, text, negative or a fraction is SCHEMA_MISMATCH; the list is not asked after it', async () => {
    const refused = await go([...OVERALL, '--view', 'product'], platform({}, { summary: () => ({ status_code: 40001, message: 'summary refused' }) }));
    assert.equal(refused.code, 1);
    assert.match(refused.err, /\[PLATFORM_ERROR\].*list-summary.*40001.*summary refused/);
    assert.deepEqual(seen(refused), [`POST ${SUMMARY}`]);
    for (const totalNum of [undefined, null, 'abc', '', '-1', '1.5', -3, 1.5, {}, [], true]) {
        const r = await go([...OVERALL, '--view', 'product'], platform({}, { summary: () => ({ status_code: 0, message: 'success', data: totalNum === undefined ? {} : { totalNum } }) }));
        assert.equal(r.code, 1, JSON.stringify(totalNum));
        assert.match(r.err, /\[SCHEMA_MISMATCH\].*list-summary.*"totalNum"/, JSON.stringify(totalNum));
        assert.equal(r.out, '');
        assert.deepEqual(seen(r), [`POST ${SUMMARY}`], 'the list is not asked after a summary that gave no total');
    }
    const noData = await go([...OVERALL, '--view', 'product'], platform({}, { summary: () => ({ status_code: 0, message: 'success' }) }));
    assert.equal(noData.code, 1);
    assert.match(noData.err, /\[SCHEMA_MISMATCH\].*"data" is missing, not an object/);
});

test('a failing list is the platform\'s word too, after the summary', async () => {
    const r = await go([...OVERALL, '--view', 'product'], platform({ 1: { ads: [ad('7001')] } }, { list: () => ({ status_code: 40002, message: 'list refused' }) }));
    assert.equal(r.code, 1);
    assert.match(r.err, /\[PLATFORM_ERROR\].*page 1.*40002.*list refused/);
    assert.deepEqual(seen(r), [`POST ${SUMMARY}`, `POST ${REQUIRED}`]);
});

// ---- the options ---------------------------------------------------------------------------------------------------------------------

test('--scene: uni, overall or all; anything else is a usage error with nothing opened', async () => {
    for (const bad of ['both', 'OVERALL', 'Uni', '', 'constructor', '__proto__', 'toString', 'uni,overall', ' overall']) {
        const r = await go(['--scene', bad], platform());
        assert.equal(r.code, 2, `--scene ${JSON.stringify(bad)}: ${r.err}`);
        assert.match(r.err, /--scene must be uni, overall or all/);
        assert.equal(r.factory.made, 0);
    }
});

test('--bid nobid cannot be combined with --scene overall or all (the table has 控成本 plans only): a usage error with nothing opened; custom and all are fine', async () => {
    for (const scene of ['overall', 'all']) {
        const r = await go(['--scene', scene, '--bid', 'nobid'], platform());
        assert.equal(r.code, 2, r.err);
        assert.match(r.err, new RegExp(`--bid nobid cannot be read with --scene ${scene}: the 商品乘方 table has 控成本 \\(custom\\) plans only`));
        assert.equal(r.factory.made, 0);
    }
    for (const bid of ['custom', 'all']) {
        const r = await go([...OVERALL, '--bid', bid], platform({ 1: { ads: [ad('7001')] } }));
        assert.equal(r.code, 0, r.err);
        assert.deepEqual(r.json().listings.map((l) => l.bid), ['控成本投放', '控成本投放'], `--bid ${bid}: one bid type per view`);
    }
    // the 全域 scene keeps its nobid views
    const nobid = await go(['--scene', 'uni', '--bid', 'nobid', '--no-optional'], platform());
    assert.equal(nobid.code, 0, nobid.err);
    assert.deepEqual(nobid.json().listings.map((l) => l.bid), ['放量投放', '放量投放']);
});

test('--view picks the views of the 乘方 table as it does for the 全域 one; an unknown view is a usage error', async () => {
    const shop = await go([...OVERALL, '--view', 'shop'], platform({ 2: { ads: [ad('7005')] } }));
    assert.deepEqual(shop.json().listings.map((l) => l.view), ['全店托管']);
    assert.deepEqual(seen(shop), [`POST ${SUMMARY}`, `POST ${REQUIRED}`]);
    assert.equal(summaries(shop)[0].AdFilter.UniPromShopFilter.UniPromShopView, 2);
    const bad = await go([...OVERALL, '--view', 'cart'], platform());
    assert.equal(bad.code, 2);
    assert.equal(bad.factory.made, 0);
});

test('--goal live stays refused; --start after --end and a bad --aavid are refused before anything is opened, whatever the scene', async () => {
    for (const argv of [['--goal', 'live', ...OVERALL], ['--start', '2026-10-09', '--end', '2026-10-08', ...OVERALL], ['--aavid', 'abc', ...OVERALL], ['--scene', 'all', '--end', '2026-13-01']]) {
        const r = await go(argv, platform());
        assert.equal(r.code, 2, `${argv.join(' ')}: ${r.err}`);
        assert.equal(r.factory.made, 0);
    }
});

// ---- both scenes ---------------------------------------------------------------------------------------------------------------------

test('--scene all: the 全域 listings first (exactly as before), then the 乘方 ones; every listing is marked; optional says both; complete is all of them', async () => {
    const noScene = (() => { const x = ad('12'); delete x.adlabScene; return x; })();
    const unis = { '1/0': uniAnswer([ad('11', { adlabScene: 0 }), noScene]), '2/7': uniAnswer([ad('41', { smartBidType: 7, adlabScene: 0 })]) };
    const r = await go(['--scene', 'all', '--start', '2026-10-08', '--end', '2026-10-08'], platform({ 1: { ads: [ad('7001')] }, 2: { ads: [] } }, {}, unis));
    assert.equal(r.code, 0, r.err);
    const j = r.json();
    assert.deepEqual(j.scenes, ['uni', 'overall']);
    assert.deepEqual(j.listings.map((l) => [l.scene, l.view, l.bid]), [
        ['uni', '商品自选', '控成本投放'], ['uni', '商品自选', '放量投放'], ['uni', '全店托管', '控成本投放'], ['uni', '全店托管', '放量投放'],
        ['overall', '商品自选', '控成本投放'], ['overall', '全店托管', '控成本投放'],
    ]);
    assert.equal(j.complete, true);
    assert.equal(j.optional, `uni: merged; overall: ${j.optional.split('overall: ')[1]}`);
    assert.match(j.optional, /^uni: merged; overall: not asked for the 商品乘方 scene/);
    assert.deepEqual(j.listings[0].rows.map((x) => [x.id, x.scene]), [['11', 'uni'], ['12', null]], 'a 全域 row says its scene too: uni where the platform gave 0, null where it gave none');
    assert.deepEqual(j.listings[4].rows.map((x) => [x.id, x.scene]), [['7001', 'overall']]);
    // the order of the requests: the four 全域 views (list, then its list-optional if it had rows), then the two 乘方 views (summary, list)
    const paths = seen(r).map((s) => s.replace('POST /ad/api/pmc/v1/uni-promotion/ad/', ''));
    assert.deepEqual(paths, ['list-required', 'list-optional', 'list-required', 'list-required', 'list-required', 'list-optional', 'list-summary', 'list-required', 'list-summary', 'list-required']);
    // the two windows are the same window
    assert.ok(uniLists(r).every((b) => b.start_time === '2026-10-08 00:00:00' && b.end_time === '2026-10-08 23:59:59'));
    assert.ok(overallLists(r).every((b) => b.Params.AdFilter.DataTimeRange.StartTime === '2026-10-08 00:00:00' && b.Params.AdFilter.DataTimeRange.EndTime === '2026-10-08 23:59:59'));
});

test('--scene all is incomplete as soon as one listing is', async () => {
    const r = await go(['--scene', 'all', '--no-optional'], platform({ 1: { ads: [], total: '2' } }));
    assert.equal(r.code, 0, r.err);
    assert.equal(r.json().complete, false);
    assert.deepEqual(r.json().listings.map((l) => l.complete), [true, true, true, true, false, true]);
});

test('--page-size applies to both scenes of --scene all (the defaults differ: 20 and 100)', async () => {
    const dflt = await go(['--scene', 'all', '--no-optional'], platform());
    assert.deepEqual(uniLists(dflt).map((b) => b.page_size), [20, 20, 20, 20]);
    assert.deepEqual(overallLists(dflt).map((b) => b.Params.PageParams.PageSize), [100, 100]);
    const five = await go(['--scene', 'all', '--no-optional', '--page-size', '5'], platform());
    assert.deepEqual(uniLists(five).map((b) => b.page_size), [5, 5, 5, 5]);
    assert.deepEqual(overallLists(five).map((b) => b.Params.PageParams.PageSize), [5, 5]);
});

// ---- the list output options (src/list-output.mjs): --format ndjson names every listing, the 乘方 ones too -------------------------------------------

const LABELS = {
    uniProduct: '推商品 › 商品自选 › 控成本投放', uniProductNobid: '推商品 › 商品自选 › 放量投放', uniShop: '推商品 › 全店托管 › 控成本投放', uniShopNobid: '推商品 › 全店托管 › 放量投放',
    overallProduct: '乘方 推商品 › 商品自选 › 控成本投放', overallShop: '乘方 推商品 › 全店托管 › 控成本投放',
};

/** A stand-in for stdout that behaves like a Writable: a --format ndjson run waits for the write callback of every page. */
const healthy = (sink) => ({ write: (text, callback) => { sink.push(text); if (callback) setImmediate(callback, null); return true; } });

/** One run through the real dispatch with the lines of --format ndjson: the lines, the rows among them, the summary (the last line). */
async function goLines(argv, handler) {
    const factory = pageFactory(handler);
    const out = [];
    const err = [];
    const code = await main(['qianchuan', 'uni-campaigns', ...argv], {
        stdout: healthy(out), stderr: { write: (s) => err.push(s) }, env: {}, makeTransport: factory.make, commands: { qianchuan: { 'uni-campaigns': uni } },
    });
    assert.equal(factory.closed, factory.made, 'every transport that was made was closed');
    const lines = out.join('').split('\n').filter(Boolean).map((l) => JSON.parse(l));
    return { code, out: out.join(''), err: err.join(''), factory, lines, rows: lines.filter((l) => !('_summary' in l)), summary: lines.at(-1)?._summary };
}

test('--scene overall --format ndjson: both 乘方 listings are named on every line (the second would fail unnamed), the lines are the rows of the JSON result, the summary names the listings the same way', async () => {
    const tables = { 1: { ads: [ad('7001'), ad('7002'), ad('7003')], stats: { 7001: { metrics: cost(1) } } }, 2: { ads: [ad('7101'), ad('7102')] } };
    const argv = [...OVERALL, '--start', '2026-10-08', '--end', '2026-10-09'];
    const r = await goLines([...argv, '--format', 'ndjson'], platform(tables));
    assert.equal(r.code, 0, r.err);
    assert.equal(r.err, '', 'nothing on stderr: no [NDJSON_LISTINGS], no [NDJSON_ROWS_NOT_IN_RESULT]');
    assert.deepEqual(r.rows.map((x) => [x.listing, x.id]), [
        [LABELS.overallProduct, '7001'], [LABELS.overallProduct, '7002'], [LABELS.overallProduct, '7003'], [LABELS.overallShop, '7101'], [LABELS.overallShop, '7102'],
    ]);
    assert.equal(Object.keys(r.rows[0])[0], 'listing', 'the name comes first on a line');
    const json = await go(argv, platform(tables));
    assert.deepEqual(r.rows.map(({ listing, ...row }) => row), json.json().listings.flatMap((l) => l.rows), 'the lines are the rows of the JSON result (adlabScene, scene and the one figure included)');
    assert.deepEqual(r.rows[0].stats, { stat_cost_for_roi2: { value: 701, valueStr: 'c1', controlType: 1 } });
    assert.deepEqual(seen(r), seen(json), 'the same requests as the JSON run: per listing the summary, then the pages');
    const s = r.summary;
    assert.deepEqual(s.scenes, ['overall']);
    assert.deepEqual(s.listings.map((l) => [l.listing, l.scene, l.view, l.bid, l.total, l.returned, l.complete]), [
        [LABELS.overallProduct, 'overall', '商品自选', '控成本投放', 3, 3, true], [LABELS.overallShop, 'overall', '全店托管', '控成本投放', 2, 2, true],
    ]);
    assert.ok(s.listings.every((l) => !('rows' in l)), 'the rows are the lines, not in the summary');
    assert.equal(s.complete, true);
    assert.match(s.completeMeans, /list-summary/, 'what complete means is in the summary too');
    assert.match(s.optional, /^not asked for the 商品乘方 scene/);
    assert.equal('streamedRowsNotInResult' in s, false);
});

test('--scene all --format ndjson: six named listings in one stream, the four 全域 ones first and the two 乘方 ones after them; --fields cuts every line, scene included', async () => {
    const unis = { '1/0': uniAnswer([ad('11', { adlabScene: 0 }), ad('12', { adlabScene: 0 })]), '2/7': uniAnswer([ad('41', { smartBidType: 7, adlabScene: 0 })]) };
    const tables = { 1: { ads: [ad('7001'), ad('7002')] }, 2: { ads: [ad('7101')] } };
    const r = await goLines(['--scene', 'all', '--no-optional', '--format', 'ndjson', '--fields', 'id,scene,adlabScene'], platform(tables, {}, unis));
    assert.equal(r.code, 0, r.err);
    assert.equal(r.err, '');
    assert.deepEqual(r.rows.map((x) => [x.listing, x.id, x.scene, x.adlabScene]), [
        [LABELS.uniProduct, '11', 'uni', 0], [LABELS.uniProduct, '12', 'uni', 0], [LABELS.uniShopNobid, '41', 'uni', 0],
        [LABELS.overallProduct, '7001', 'overall', 1], [LABELS.overallProduct, '7002', 'overall', 1], [LABELS.overallShop, '7101', 'overall', 1],
    ]);
    assert.deepEqual(Object.keys(r.rows[0]), ['listing', 'id', 'scene', 'adlabScene']);
    const s = r.summary;
    assert.deepEqual(s.scenes, ['uni', 'overall']);
    assert.deepEqual(s.listings.map((l) => l.listing), [LABELS.uniProduct, LABELS.uniProductNobid, LABELS.uniShop, LABELS.uniShopNobid, LABELS.overallProduct, LABELS.overallShop]);
    assert.deepEqual(s.listings.map((l) => [l.scene, l.returned, l.complete]), [['uni', 2, true], ['uni', 0, true], ['uni', 0, true], ['uni', 1, true], ['overall', 2, true], ['overall', 1, true]]);
    assert.ok(s.listings.every((l) => !('rows' in l)));
    assert.deepEqual(s.fields, ['id', 'scene', 'adlabScene']);
    assert.equal(s.complete, true);
    // the same without --fields: the lines are the rows of the JSON run
    const lines = await goLines(['--scene', 'all', '--no-optional', '--format', 'ndjson'], platform(tables, {}, unis));
    const json = await go(['--scene', 'all', '--no-optional'], platform(tables, {}, unis));
    assert.deepEqual(lines.rows.map(({ listing, ...row }) => row), json.json().listings.flatMap((l) => l.rows));
    assert.deepEqual(seen(lines), seen(json));
});

test('--scene overall with one view and --format ndjson is still one named listing; --fields listing is refused before any request, as for the 全域 listings', async () => {
    const one = await goLines([...OVERALL, '--view', 'product', '--format', 'ndjson'], platform({ 1: { ads: [ad('7001'), ad('7002')] } }));
    assert.equal(one.code, 0, one.err);
    assert.ok(one.rows.every((x) => x.listing === LABELS.overallProduct));
    assert.equal(one.rows.length, 2);
    const refused = await goLines([...OVERALL, '--format', 'ndjson', '--fields', 'id,listing'], platform());
    assert.equal(refused.code, 2, refused.err);
    assert.match(refused.err, /--fields listing: with --format ndjson this command puts the name of the listing a row belongs to under "listing" on every line/);
    assert.equal(refused.factory.sent.length, 0);
    assert.equal(refused.out, '');
});

test('--scene overall --format ndjson: a listing that fails after the first one was written leaves its lines, and the last line says the run failed (the plan of a stranger scene named, no value quoted)', async () => {
    const tables = { 1: { ads: [ad('7001'), ad('7002')] }, 2: { ads: [ad('7101', { adlabScene: 0 })] } };
    const r = await goLines([...OVERALL, '--format', 'ndjson'], platform(tables));
    assert.equal(r.code, 1);
    assert.match(r.err, /SCHEMA_MISMATCH/);
    assert.match(r.err, /7101/);
    assert.deepEqual(r.rows.map((x) => x.id), ['7001', '7002']);
    assert.ok(r.rows.every((x) => x.listing === LABELS.overallProduct));
    assert.deepEqual([r.summary.complete, r.summary.returned, r.summary.error.code, r.summary.error.exitCode], [false, 2, 'SCHEMA_MISMATCH', 1]);
    assert.match(r.err, /note: --format ndjson: 2 rows were already returned/);
});

// ---- the default is what it was ------------------------------------------------------------------------------------------------------

test('the default run and --scene uni send exactly the requests of the command as it was — uniBody for each of the four views, no summary, no nested body — and the 乘方 reader is never reached', async () => {
    const lists = { '1/0': uniAnswer([ad('11', { adlabScene: 0 })]) };
    const before = await go([], platform({}, {}, lists));
    const explicit = await go(['--scene', 'uni'], platform({}, {}, lists));
    assert.equal(before.code, 0, before.err);
    assert.deepEqual(before.factory.sent.map((s) => [s.method, s.path, s.query, s.body]), explicit.factory.sent.map((s) => [s.method, s.path, s.query, s.body]), '--scene uni is the default');
    const asked = uniLists(before);
    assert.deepEqual(asked, ['product', 'product', 'shop', 'shop'].map((view, i) => uniBody({
        aavid: AAVID, view, bid: i % 2 === 0 ? 'custom' : 'nobid', start: before.json().window.start, end: before.json().window.end, page: 1, pageSize: 20,
    })));
    assert.ok(before.factory.sent.every((s) => s.path !== SUMMARY) && overallLists(before).length === 0);
    assert.deepEqual(before.json().scenes, ['uni']);
    assert.deepEqual(before.json().listings.map((l) => l.scene), ['uni', 'uni', 'uni', 'uni']);
    assert.deepEqual(Object.keys(before.json().listings[0].request), ['mar_goal', 'uniPromShopView', 'smartBidType'], 'the 全域 listing header keeps its request keys');
    assert.match(before.json().optional, /^merged$/);
});

// ---- the HTTP form -------------------------------------------------------------------------------------------------------------------

const httpFile = () => sessionAt(['qianchuan'], { qianchuan: { aavid: '5550001', gfversion: '1.0.0.1' } });
function httpPlatform(handler) {
    return fakeFetch(({ url, init }) => (url.pathname === '/getSecsdkCsrfToken'
        ? new Response(null, { status: 200, headers: { 'x-ware-csrf-token': '0,FAKE-TOKEN,86400' } })
        : handler({ url, body: init.body ? JSON.parse(init.body) : null })));
}

test('over HTTP the same two requests are sent (nothing is changed for the transport); the page signature is not part of them, and whether the platform answers them that way has not been tried', async () => {
    const fetch = httpPlatform(platform({ 1: { ads: [ad('7001')], stats: { 7001: { metrics: cost(1) } } } }));
    const http = await runHttp(['qianchuan', 'uni-campaigns', ...OVERALL, '--view', 'product', '--transport', 'http', '--session-file', httpFile()], { fetch });
    assert.equal(http.code, 0, http.err);
    assert.deepEqual(fetch.calls.map((c) => `${c.method} ${new URL(c.url).pathname}`), ['HEAD /getSecsdkCsrfToken', `POST ${SUMMARY}`, `POST ${REQUIRED}`]);
    assert.deepEqual(JSON.parse(fetch.calls[1].body), overallSummaryBody({ aavid: '5550001', uniPromShopView: 1, start: http.json().window.start, end: http.json().window.end }));
    assert.deepEqual(JSON.parse(fetch.calls[2].body), overallBody({ aavid: '5550001', uniPromShopView: 1, start: http.json().window.start, end: http.json().window.end, page: 1, pageSize: 100 }));
    assert.deepEqual(http.json().listings[0].rows[0].stats, { stat_cost_for_roi2: { value: 701, valueStr: 'c1', controlType: 1 } });
    assert.match(http.json().optional, /^not asked for the 商品乘方 scene/);
    assert.match(uni.help.replace(/\s+/g, ' '), /Whether the platform answers the two requests over --transport http has not been tried/);
});

test('over HTTP an empty 200 for the 乘方 list is the not-JSON refusal it is everywhere (no rows are made up)', async () => {
    const fetch = httpPlatform(({ url, body }) => (url.pathname === SUMMARY ? summaryAnswer('1') : new Response('', { status: 200, headers: { 'content-type': 'application/json' } })));
    const http = await runHttp(['qianchuan', 'uni-campaigns', ...OVERALL, '--view', 'product', '--transport', 'http', '--session-file', httpFile()], { fetch });
    assert.equal(http.code, 1);
    assert.match(http.err, /\[SCHEMA_MISMATCH\].*the answer is not JSON/);
    assert.equal(http.out, '');
});

// ---- the help ------------------------------------------------------------------------------------------------------------------------

test('the help names the option, the two tables, the requests, the one figure, the ban on a mixed table, what is not asked, and what complete means', () => {
    const h = uni.help.replace(/\s+/g, ' ');
    assert.match(h, /--scene <s> uni \(the 全域推广 table, adlabScene 0 — the default and what this command always read\) \| overall \(the 商品乘方 table, adlabScene 1\) \| all \(both, one after the other\)/);
    assert.match(h, /the 商品乘方 table has custom only \(nobid with --scene overall or all is a usage error\)/);
    assert.match(h, /An account's plans live in TWO plan tables/);
    assert.match(h, /route title 综合营销, page \/uni-prom\/overall/);
    assert.match(h, /POST list-summary for the table's total \(a string of digits\), then POST list-required with the page's NESTED body/);
    assert.match(h, /SophonxDataSetKey overall_roi_promotion_list_for_product, SmartBidType 0/);
    assert.match(h, /the list answer carries no total of its own/);
    assert.match(h, /The page size defaults to 100 here \(20 for uni; at most 100 for both\)/);
    assert.match(h, /Every row of an overall listing must read adlabScene 1: a row of another scene means the platform ignored the scene, and the command fails \(SCHEMA_MISMATCH\)/);
    assert.match(h, /list-optional is not asked for the 商品乘方 table \(its request was never captured\), so status\.diagnosis is null there/);
    assert.match(h, /A 乘方 row's stats hold the columns of --overall-columns: page \(the default\)/);
    assert.match(h, /--overall-columns cost asks for stat_cost_for_roi2 alone, as earlier versions did/);
    assert.match(h, /Every row says its scene: adlabScene \(the platform's number, read by the page's own kind test\) and scene \(uni \| overall; null when the platform gave none\)/);
    assert.match(h, /complete is PER LISTING — one view of ONE scene read to its end — and the result's complete means "every listing was"\. It is not a statement about the account/);
    assert.match(h, /completeMeans in the result says so for the run/);
    assert.match(h, /A 乘方 listing is complete when the rows read equal the total of list-summary \(the number the page itself pages by\): the list answer carries none, and a table that holds more rows than list-summary says is noticed only when a page comes back past that total — not when the total is an exact multiple of the page size/);
    // the figures: nothing in the old text was removed
    assert.match(h, /28 for 商品自选, 16 for 全店托管/);
});

test('the help gives no live count of the account (no plan number, no figure)', () => {
    assert.doesNotMatch(uni.help, /\b72\b|\b26\b/);
    assert.doesNotMatch(uni.help, /\b9\d{9,}\b/);
});

test('the option table lists --scene and --overall-columns (string options) and nothing else new — besides the two options every list command shares (--fields, --format: src/list-output.mjs)', () => {
    assert.deepEqual(uni.options.scene, { type: 'string' });
    assert.deepEqual(uni.options['overall-columns'], { type: 'string' });
    assert.deepEqual(Object.keys(uni.options).sort(), ['aavid', 'bid', 'end', 'expect-aavid', 'expect-shop-id', 'expect-user-id', 'fields', 'format', 'goal', 'limit', 'max-pages', 'no-open', 'no-optional', 'out', 'overall-columns', 'page-size', 'raw', 'scene', 'session-file', 'session-from', 'start', 'transport', 'view']);
});

test('the 乘方 reader names its listing for readList (`listing: label` — the line-by-line output of the list commands, --format ndjson, fails at the second listing without it) and reads the summary before the first page', async () => {
    const fs = await import('node:fs');
    const src = fs.readFileSync(new URL('../src/commands/qianchuan/overall-campaigns.mjs', import.meta.url), 'utf8');
    assert.match(src, /readList\(\{\s*name: label, listing: label, \.\.\.paging, firstPage: 1,/, 'the spelling test/list-output-contract.test.mjs looks for: readList({ name: label, listing: label, ...paging');
    assert.match(src, /const summaryTotal = await readSummaryTotal\(t, site, account, \{ label, uniPromShopView, start, end \}\);\n\s+let rowsSoFar = 0;\n(?:\s+\/\/[^\n]*\n)*\s+const list = await readList\(/, 'the summary is read before readList is called');
    // and on the wire: the summary is the first request of every listing, before any page, and exactly one per listing
    const r = await go([...OVERALL, '--page-size', '2'], platform({ 1: { ads: [ad('7001'), ad('7002'), ad('7003')] }, 2: { ads: [ad('7101')] } }));
    assert.deepEqual(seen(r), [`POST ${SUMMARY}`, `POST ${REQUIRED}`, `POST ${REQUIRED}`, `POST ${SUMMARY}`, `POST ${REQUIRED}`]);
});

test('no business number is hard-coded into the new module: its source holds no plan count of the live account and no long digit string', async () => {
    const fs = await import('node:fs');
    const src = fs.readFileSync(new URL('../src/commands/qianchuan/overall-campaigns.mjs', import.meta.url), 'utf8');
    assert.doesNotMatch(src, /\b9\d{9,}\b/);
    assert.doesNotMatch(src, /\b(72|26|98)\b plans?|"72"|\[72\]|\{72\}/);
    assert.doesNotMatch(camel('stat_cost_for_roi2'), /_/);
});
