// The marketing read commands (docs/VALIDATION.md §二十), offline. Request shapes are compared with what the pages
// sent (captured 2026-09-29, names and neutral values only); commands run against an injected HttpTransport, so what is
// asserted is what would go on the wire.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HttpTransport } from '../src/http.mjs';
import { normalizeSession } from '../src/session.mjs';
import { buildRequest } from '../src/request.mjs';
import { getSite } from '../src/sites.mjs';
import { decodeXsCommon, profileForPath } from '../src/sign.mjs';
import {
    MKT_PATHS, PROMOTION_PATHS, dateRange, marketingActivitiesBody, mktPayload, overviewQuery, registeredActivitiesBody,
    riskCountQuery, riskListQuery, skuEffectQuery, toolDataQuery, activityPath, subActivitiesPath, subActivityPath, subActivityRequirementPath,
} from '../src/ark/marketing.mjs';
import * as activities from '../src/commands/activities.mjs';
import * as activity from '../src/commands/activity.mjs';
import * as pricingRisk from '../src/commands/pricing-risk.mjs';
import * as marketingTools from '../src/commands/marketing-tools.mjs';
import * as marketingData from '../src/commands/marketing-data.mjs';
import * as mixedCoupons from '../src/commands/mixed-coupons.mjs';
import { chooseRange } from '../src/commands/marketing-data.mjs';

const ark = getSite('ark');
const session = normalizeSession({ cookie: 'a1=A1VALUE0123456789abc', a1: 'A1VALUE0123456789abc', b1: 'B1FINGERPRINT0123456', accessToken: 'AT-TOKEN0123456789' });
const ok = (data) => ({ code: 0, success: true, msg: 'ok', data });
const wrapped = (data) => ok({ success: true, code: 0, data });   // the /mkt/* envelope: an inner success/code/data

function harness(answer) {
    const seen = [];
    const ctx = {
        env: {}, note() {},
        transportFactory: () => new HttpTransport({
            session,
            send: async (r) => {
                const u = new URL(r.url);
                const rec = { path: u.pathname, search: u.search, method: r.method, headers: r.headers, body: r.body };
                seen.push(rec);
                return { statusCode: 200, headers: {}, body: JSON.stringify(answer(rec)) };
            },
        }),
    };
    return { ctx, seen };
}
const urlOf = (path, extra) => { const r = buildRequest({ site: ark, path, method: extra?.body === undefined ? 'GET' : 'POST', query: extra?.query ?? {}, body: extra?.body, headers: [] }); const u = new URL(r.url); return u.pathname + u.search; };

// ── request shapes equal what the pages sent ──

test('request paths, queries and bodies are byte-identical to the captured pages', () => {
    assert.equal(urlOf(PROMOTION_PATHS.riskList, { query: riskListQuery({ scene: 1, pageNo: 1, pageSize: 10, keywordType: 1, remindType: 1 }) }),
        '/api/edith/pricing/risk/list/v2?riskScene=1&pageNo=1&pageSize=10&keywordType=1&remindType=1');
    assert.equal(urlOf(PROMOTION_PATHS.riskCount, { query: riskCountQuery({ scene: 1, remindType: 1 }) }), '/api/edith/pricing/risk/count/v2?riskScene=1&remindType=1');
    assert.equal(urlOf(PROMOTION_PATHS.lowPricingCount), '/api/edith/pricing/low/pricing/count');
    const range = dateRange('2026-08-29', '2026-09-28');
    assert.equal(range, '2026-08-29|2026-09-28');
    assert.equal(urlOf(MKT_PATHS.toolData, { query: toolDataQuery({ range, toolKey: 'talent_distribution_coupon' }) }),
        '/api/edith/mkt/marketing_tool_data?date_range=2026-08-29%7C2026-09-28&tool_key=talent_distribution_coupon');
    assert.equal(urlOf(MKT_PATHS.overview, { query: overviewQuery({ range }) }), '/api/edith/mkt/marketing_overview_data?query_mode=FULL&date_range=2026-08-29%7C2026-09-28&metric_config_key=');
    assert.equal(urlOf(MKT_PATHS.skuEffect, { query: skuEffectQuery({ range, toolKey: 'talent_distribution_coupon', pageIdx: 1, pageSize: 3 }) }),
        '/api/edith/mkt/query_marketing_tool_sku_effect?tool_key=talent_distribution_coupon&date_range=2026-08-29%7C2026-09-28&keyword=&page_idx=1&page_size=3');
    assert.equal(JSON.stringify(marketingActivitiesBody({ range: '2026-08-30|2026-09-29' })),
        '{"date_range":"2026-08-30|2026-09-29","activity_type":"","activity_keyword":"","page_idx":1,"page_size":10}');
    assert.equal(JSON.stringify(registeredActivitiesBody({})), '{"search_type":4,"page_no":1,"page_size":10,"activity_name":"","show_hidden_activities":true}');
    assert.equal(JSON.stringify({ tool: [] }), '{"tool":[]}');
});

test('every new marketing path resolves to the app that signed it natively (no guess)', () => {
    for (const [path, app] of [
        [PROMOTION_PATHS.riskList, 'promotionark'], [PROMOTION_PATHS.riskCount, 'promotionark'], [PROMOTION_PATHS.lowPricingCount, 'promotionark'],
        [PROMOTION_PATHS.tools, 'promotionark'], [PROMOTION_PATHS.toolsEffective, 'promotionark'],
        [PROMOTION_PATHS.mixCouponActivities, 'promotionark'],   // under /campaign/, but signed as promotionark: the more specific prefix wins
        [MKT_PATHS.config, 'promotionark'], [MKT_PATHS.overview, 'promotionark'], [MKT_PATHS.activityDetail, 'promotionark'], [MKT_PATHS.skuEffect, 'promotionark'],
        [activityPath('a1b2c3d4e5f60718293a4b5c'), 'activityark'], [subActivitiesPath('a1b2c3d4e5f60718293a4b5c'), 'activityark'],
        [subActivityPath('b1c2d3e4f5061728394a5b6c'), 'activityark'], [subActivityRequirementPath('b1c2d3e4f5061728394a5b6c'), 'activityark'],
    ]) {
        const u = new URL(buildRequest({ site: ark, path, method: 'GET', query: {}, headers: [] }).url);
        assert.deepEqual(profileForPath(u.pathname), { appId: app, guessed: false }, path);
    }
});

// ── what goes on the wire ──

const ACTIVITY = { id: 'a1b2c3d4e5f60718293a4b5c', name: 'a', activity_type: 2 };
const SUB = { id: 'b1c2d3e4f5061728394a5b6c', activity_id: ACTIVITY.id, name: 's' };
const CONFIG = {
    available: true, default_date_range: '2026-09-27|2026-09-28', min_date: '2026-03-31', max_date: '2026-09-27',
    date_range_options: [{ range_key: 'LAST_7_DAYS', label: '近7天', date_range: '2026-09-21|2026-09-28', enabled: true }, { range_key: 'OFF', label: 'x', date_range: '2026-09-21|2026-09-28', enabled: false }],
    tool_tabs: [{ tool_key: 'talent_distribution_coupon', tool_name: 't' }], activity_type_options: [{ activity_type: 7, activity_type_name: 'x' }],
};
function answerFor(r) {
    const p = r.path;
    if (p.endsWith('/campaign/activity')) return ok({ activities: [], total: 0 });
    if (p === `/api/edith/campaign/activity/${ACTIVITY.id}`) return ok(ACTIVITY);
    if (p === `/api/edith/campaign/${ACTIVITY.id}/sub_activity`) return ok({ sub_activities: [SUB], total: 1 });
    if (p === `/api/edith/campaign/sub_activity/${SUB.id}`) return ok(SUB);
    if (p.endsWith('/requirement')) return ok({ seller_requirements: [], sku_requirements: [] });
    if (p.includes('/pricing/risk/count')) return ok({ totalCount: 0 });
    if (p.endsWith('/pricing/low/pricing/count')) return ok({ totalCount: 0 });
    if (p.endsWith('/pricing/risk/list/v2')) return ok({ totalCount: 0, riskItems: [] });
    if (p.endsWith('/marketing-center/v2/tools') || p.endsWith('/tool/effective')) return ok({ response: { success: true, code: 0, msg: 'ok' }, tools: [{ title: 't' }] });
    if (p.endsWith('/get_mix_coupon_activity_list')) return ok({ activities: [] });
    if (p.endsWith('/marketing_overview_data_config')) return wrapped(CONFIG);
    if (p.endsWith('/marketing_overview_data')) return wrapped({ data_cards: [], data_trends: [] });
    if (p.endsWith('/marketing_tool_data')) return wrapped({ tool_key: 'talent_distribution_coupon', data_cards: [] });
    if (p.endsWith('/marketing_act_detail') || p.endsWith('/query_marketing_tool_sku_effect')) return wrapped({ rows: [], total: 0 });
    throw new Error(`unexpected request ${p}`);
}

test('activityark reads sign with X-S-Common (x3 activityark); promotionark reads send X-s, X-t, Authorization and no X-S-Common', async () => {
    const runs = [
        [activities, { registered: true }, 'activityark'],
        [activity, { 'activity-id': ACTIVITY.id, 'sub-activity-id': SUB.id }, 'activityark'],
        [pricingRisk, {}, 'promotionark'],
        [marketingTools, { effective: true }, 'promotionark'],
        [mixedCoupons, {}, 'promotionark'],
        [marketingData, { view: 'overview' }, 'promotionark'],
        [marketingData, { view: 'tool', tool: 'talent_distribution_coupon' }, 'promotionark'],
        [marketingData, { view: 'activities' }, 'promotionark'],
        [marketingData, { view: 'sku-effect', tool: 'talent_distribution_coupon' }, 'promotionark'],
    ];
    for (const [cmd, opts, app] of runs) {
        const { ctx, seen } = harness(answerFor);
        await cmd.run(opts, ctx);
        assert.ok(seen.length >= 1);
        for (const r of seen) {
            const h = r.headers;
            assert.ok(h['x-s'] && h['x-t'] && h.authorization && h.cookie, `${r.path} lacks a signing header`);
            if (app === 'activityark') assert.equal(decodeXsCommon(h['x-s-common']).x3, 'activityark', r.path);
            else assert.equal('x-s-common' in h, false, `${r.path} must not carry an X-S-Common`);
        }
    }
});

// ── command behaviour ──

test('pricing-risk reads counts for scenes 1 and 2, the low-pricing count and the list; --no-list skips the list', async () => {
    const a = harness(answerFor);
    const out = await pricingRisk.run({}, a.ctx);
    assert.deepEqual(a.seen.map((r) => r.path + r.search), [
        '/api/edith/pricing/risk/count/v2?riskScene=1&remindType=1',
        '/api/edith/pricing/risk/count/v2?riskScene=2&remindType=1',
        '/api/edith/pricing/low/pricing/count',
        '/api/edith/pricing/risk/list/v2?riskScene=1&pageNo=1&pageSize=10&keywordType=1&remindType=1',
    ]);
    assert.deepEqual(out.result.counts, [
        { riskScene: 1, name: '商品资损风险 (预估最低到手价低于红线价)', total: 0 },
        { riskScene: 2, name: '低于历史低价商品 (商品价格低于历史最低价)', total: 0 },
    ]);
    assert.deepEqual(out.result.zeroPriceOrders, { name: '已产生0元订单 (pricing/low/pricing/count, list)', count: 0 });
    assert.equal(out.result.list.complete, true);
    assert.equal(out.result.list.name, '商品资损风险 (预估最低到手价低于红线价)');
    const b = harness(answerFor);
    const noList = await pricingRisk.run({ 'no-list': true }, b.ctx);
    assert.equal(b.seen.length, 3);
    assert.equal('list' in noList.result, false);
    assert.equal('zeroPriceOrderList' in noList.result, false, 'the 0元订单 list is asked only with --zero-orders');
    await assert.rejects(() => pricingRisk.run({ scene: 'x' }, harness(answerFor).ctx), (e) => e.code === 'USAGE');
});

// a riskScene 2 row as seen on 2026-10-15 (fictitious values; the keys are the real ones)
const RISK_ROW = {
    rawPrice: 30000, redLinePrice: 30000, thresholdPriceDesc: '近30天最低价', predictedLowestPrice: 27000, historyLowestPrice: 30000, estimatedLossAmount: 3000,
    skuInfo: { isOnShelf: true, skuId: 'sku-test-1', itemId: 'item-test-1', skuName: 'SKU-NAME-ZZZ', imgUrl: 'https://example.invalid/i.jpg', originalPrice: 30000, isChannel: false },
    startTime: 1792022868000, endTime: 1792627668000, updateTime: 1792022868000,
};

test('pricing-risk: a risk row is returned as sent with its units named; the card count is held to the list total and the row\'s loss to price − predicted lowest price (an observation)', async () => {
    const answer = (r) => {
        if (r.path.includes('/pricing/risk/count/v2')) return ok({ totalCount: r.search.includes('riskScene=2') ? 1 : 0 });
        if (r.path.endsWith('/pricing/risk/list/v2')) return ok({ totalCount: 1, riskItems: [RISK_ROW] });
        return answerFor(r);
    };
    const h = harness(answer);
    const out = await pricingRisk.run({ scene: '2' }, h.ctx);
    assert.deepEqual(h.seen.map((r) => r.path + r.search).slice(-1), ['/api/edith/pricing/risk/list/v2?riskScene=2&pageNo=1&pageSize=10&keywordType=1&remindType=1']);
    assert.equal(out.result.list.name, '低于历史低价商品 (商品价格低于历史最低价)');
    assert.deepEqual(out.result.list.items, [RISK_ROW]);
    assert.deepEqual(out.result.checks.countMatchesList, { riskScene: 2, count: 1, listTotal: 1, agree: true });
    assert.deepEqual([out.result.checks.estimatedLoss.rows, out.result.checks.estimatedLoss.comparable, out.result.checks.estimatedLoss.agree], [1, 1, 1]);
    assert.match(out.result.units.amounts, /^分: rawPrice, redLinePrice, predictedLowestPrice, historyLowestPrice, estimatedLossAmount/);
    assert.match(out.result.units.times, /epoch milliseconds/);
    // a count that disagrees with the list is said, and a row whose loss is not price − predicted is counted as not agreeing
    const odd = harness((r) => {
        if (r.path.includes('/pricing/risk/count/v2')) return ok({ totalCount: 3 });
        if (r.path.endsWith('/pricing/risk/list/v2')) return ok({ totalCount: 1, riskItems: [{ ...RISK_ROW, estimatedLossAmount: 1 }, { rawPrice: 'x' }] });
        return answerFor(r);
    });
    const bad = await pricingRisk.run({ scene: '1' }, odd.ctx);
    assert.deepEqual(bad.result.checks.countMatchesList, { riskScene: 1, count: 3, listTotal: 1, agree: false });
    assert.deepEqual([bad.result.checks.estimatedLoss.rows, bad.result.checks.estimatedLoss.comparable, bad.result.checks.estimatedLoss.agree], [2, 1, 0]);
});

test('pricing-risk --zero-orders: the page\'s own list (pricing/low/pricing/list, pageNo, pageSize, keywordType), rows withheld unless --raw (never seen), the card count held to its total', async () => {
    const answer = (r) => {
        if (r.path.endsWith('/pricing/low/pricing/count')) return ok({ totalCount: 1 });
        if (r.path.endsWith('/pricing/low/pricing/list')) return ok({ totalCount: 1, orders: [{ orderId: 'ORDER-ZZZ', buyerName: 'BUYER-ZZZ', skuInfo: { skuId: 'sku-test-1' } }] });
        return answerFor(r);
    };
    const a = harness(answer);
    const out = await pricingRisk.run({ 'zero-orders': true, 'no-list': true }, a.ctx);
    assert.equal(a.seen.at(-1).path + a.seen.at(-1).search, '/api/edith/pricing/low/pricing/list?pageNo=1&pageSize=10&keywordType=1');
    assert.deepEqual([out.result.zeroPriceOrderList.total, out.result.zeroPriceOrderList.items, out.result.zeroPriceOrderList.withheld, out.sensitive], [1, null, 1, undefined]);
    assert.deepEqual(out.result.zeroPriceOrderList.countMatchesCard, { count: 1, listTotal: 1, agree: true });
    assert.equal(JSON.stringify(out.result).includes('BUYER-ZZZ'), false, 'never seen: withheld');
    const raw = await pricingRisk.run({ 'zero-orders': true, 'no-list': true, raw: true }, harness(answer).ctx);
    assert.equal(raw.result.zeroPriceOrderList.items[0].orderId, 'ORDER-ZZZ');
    assert.equal(raw.sensitive, true);
    // a list without its rows is a changed answer, not an empty one
    await assert.rejects(() => pricingRisk.run({ 'zero-orders': true, 'no-list': true }, harness((r) => (r.path.endsWith('/pricing/low/pricing/list') ? ok({ totalCount: 0 }) : answerFor(r))).ctx), (e) => e.code === 'SCHEMA_MISMATCH');
});

test('riskChecks: each check is made only on what is there — a scene without a count, a list without a numeric total, a list that is not rows, rows without the three amounts', () => {
    const row = (o = {}) => ({ rawPrice: 100, predictedLowestPrice: 60, estimatedLossAmount: 40, ...o });
    const counts = [{ riskScene: 1, total: 2 }, { riskScene: 2, total: 5 }];
    assert.deepEqual(pricingRisk.riskChecks({ scene: 1, counts, list: { total: 2, items: [row()] } }).countMatchesList, { riskScene: 1, count: 2, listTotal: 2, agree: true });
    assert.deepEqual(pricingRisk.riskChecks({ scene: 2, counts, list: { total: 3, items: [] } }).countMatchesList, { riskScene: 2, count: 5, listTotal: 3, agree: false });
    assert.equal('countMatchesList' in pricingRisk.riskChecks({ scene: 3, counts, list: { total: 0, items: [] } }), false, 'a scene the counts do not have');
    assert.equal('countMatchesList' in pricingRisk.riskChecks({ scene: 1, counts, list: { total: null, items: [] } }), false, 'a total that is not a number');
    assert.equal('countMatchesList' in pricingRisk.riskChecks({ scene: 1, counts, list: null }), false);
    assert.equal('estimatedLoss' in pricingRisk.riskChecks({ scene: 1, counts, list: null }), false);
    assert.equal('estimatedLoss' in pricingRisk.riskChecks({ scene: 1, counts, list: { total: 1, items: 'x' } }), false, 'items that are not a list');
    // rows that are not objects are not rows; a row needs all three amounts to be compared, and a loss that is not price − predicted is not counted as agreeing
    const e = pricingRisk.riskChecks({ scene: 1, counts, list: { total: 5, items: [row(), null, 7, row({ estimatedLossAmount: 41 }), row({ rawPrice: 'x' }), row({ predictedLowestPrice: undefined }), row({ estimatedLossAmount: undefined })] } }).estimatedLoss;
    assert.deepEqual([e.rows, e.comparable, e.agree], [5, 2, 1]);
});

test('pricing-risk: not sensitive unless --raw returned rows nobody has seen; --page-size is at most 50; the raw warning only with --raw and rows', async () => {
    const withRow = (r) => {
        if (r.path.endsWith('/pricing/low/pricing/count')) return ok({ totalCount: 1 });
        if (r.path.endsWith('/pricing/low/pricing/list')) return ok({ totalCount: 1, orders: [{ orderId: 'O-ZZZ' }] });
        return answerFor(r);
    };
    const empty = (r) => (r.path.endsWith('/pricing/low/pricing/list') ? ok({ totalCount: 0, orders: [] }) : answerFor(r));
    const run = async (opts, answer) => {
        const h = harness(answer);
        const notes = [];
        h.ctx.note = (m) => notes.push(m);
        const out = await pricingRisk.run({ 'no-list': true, ...opts }, h.ctx);
        return { out, raws: notes.filter((n) => /^\[RAW\]/.test(n)).length };
    };
    const plain = await run({}, answerFor);
    assert.deepEqual([plain.out.sensitive, plain.raws], [undefined, 0]);
    const nonRaw = await run({ 'zero-orders': true }, withRow);
    assert.deepEqual([nonRaw.out.sensitive, nonRaw.raws, 'withheld' in nonRaw.out.result.zeroPriceOrderList, nonRaw.out.result.zeroPriceOrderList.withheld], [undefined, 0, true, 1]);
    const raw = await run({ 'zero-orders': true, raw: true }, withRow);
    assert.deepEqual([raw.out.sensitive, raw.raws, 'withheld' in raw.out.result.zeroPriceOrderList], [true, 1, false]);
    const rawEmpty = await run({ 'zero-orders': true, raw: true }, empty);
    assert.deepEqual([rawEmpty.out.sensitive, rawEmpty.raws, rawEmpty.out.result.zeroPriceOrderList.total], [undefined, 0, 0]);
    assert.equal((await run({ 'page-size': '50' }, answerFor)).out.result.site, 'ark');
    await assert.rejects(() => run({ 'page-size': '51' }, answerFor), (e) => e.code === 'USAGE');
});

test('a missing count or list is SCHEMA_MISMATCH, never zero or empty', async () => {
    const cases = [
        [pricingRisk, {}, (r) => (r.path.includes('/count/v2') ? ok({}) : answerFor(r))],
        [pricingRisk, {}, (r) => (r.path.endsWith('/list/v2') ? ok({ totalCount: 0 }) : answerFor(r))],
        [marketingTools, {}, () => ok({ response: { success: true, code: 0 } })],
        [mixedCoupons, {}, () => ok({})],
        [activities, { registered: true }, () => ok({ total: 0 })],
        [activity, { 'activity-id': ACTIVITY.id }, (r) => (r.path.endsWith('/sub_activity') ? ok({ total: 0 }) : answerFor(r))],
        [marketingData, { view: 'activities' }, (r) => (r.path.endsWith('/marketing_act_detail') ? wrapped({ total: 0 }) : answerFor(r))],
        [marketingData, { view: 'overview' }, (r) => (r.path.endsWith('/marketing_overview_data') ? ok({ success: true, code: 0 }) : answerFor(r))],
    ];
    for (const [cmd, opts, answer] of cases) {
        await assert.rejects(() => cmd.run(opts, harness(answer).ctx), (e) => e.code === 'SCHEMA_MISMATCH', `${cmd === pricingRisk ? 'pricing-risk' : ''} ${JSON.stringify(opts)}`);
    }
});

test('marketing data: an inner failure under an outer 200/success is a PLATFORM_ERROR with the platform\'s words', async () => {
    const { ctx } = harness((r) => (r.path.endsWith('/marketing_overview_data') ? ok({ success: false, code: 10001, msg: '参数错误', data: null }) : answerFor(r)));
    await assert.rejects(() => marketingData.run({ view: 'overview' }, ctx), (e) => e.code === 'PLATFORM_ERROR' && /参数错误/.test(e.message));
});

test('activity: ids are checked before anything is sent, and the answer must be the record asked for', async () => {
    for (const bad of ['../x', 'a/b', 'short', 'x?y=1', '']) {
        const { ctx, seen } = harness(answerFor);
        await assert.rejects(() => activity.run({ 'activity-id': bad }, ctx), (e) => e.code === 'USAGE', bad);
        assert.equal(seen.length, 0, 'nothing may be sent for an id that could change the path');
    }
    // an unknown id is answered 200 ok with a default object that has no id (seen live)
    await assert.rejects(() => activity.run({ 'activity-id': '000000000000000000000000' }, harness((r) => (r.path.includes('/000000') ? ok({ recruit_obj: 0 }) : answerFor(r))).ctx),
        (e) => e.code === 'NOT_FOUND' && /no such record/.test(e.message));
    // an answer for another id is refused
    await assert.rejects(() => activity.run({ 'activity-id': ACTIVITY.id }, harness((r) => (r.path === `/api/edith/campaign/activity/${ACTIVITY.id}` ? ok({ ...ACTIVITY, id: 'ffffffffffffffffffffffff' }) : answerFor(r))).ctx),
        (e) => e.code === 'SCHEMA_MISMATCH');
    // a sub-activity of another activity is refused
    await assert.rejects(() => activity.run({ 'activity-id': ACTIVITY.id, 'sub-activity-id': SUB.id }, harness((r) => (r.path === `/api/edith/campaign/sub_activity/${SUB.id}` ? ok({ ...SUB, activity_id: 'ffffffffffffffffffffffff' }) : answerFor(r))).ctx),
        (e) => e.code === 'SCHEMA_MISMATCH' && /different activity/.test(e.message));
});

test('activity: the detail leaves out agreement text and form config unless --raw', async () => {
    const full = { ...SUB, protocol_info: { protocol_content: 'LEGAL' }, form_config: 'F' };
    const answer = (r) => (r.path === `/api/edith/campaign/sub_activity/${SUB.id}` ? ok(full) : answerFor(r));
    const trimmed = await activity.run({ 'activity-id': ACTIVITY.id, 'sub-activity-id': SUB.id }, harness(answer).ctx);
    assert.equal('protocol_info' in trimmed.result.subActivity.detail, false);
    const raw = await activity.run({ 'activity-id': ACTIVITY.id, 'sub-activity-id': SUB.id, raw: true }, harness(answer).ctx);
    assert.equal(raw.result.subActivity.detail.protocol_info.protocol_content, 'LEGAL');
});

test('activities --registered sends the registered-view body and refuses the sign-up view\'s options', async () => {
    const { ctx, seen } = harness(answerFor);
    const out = await activities.run({ registered: true, name: 'x' }, ctx);
    assert.equal(seen[0].body, '{"search_type":4,"page_no":1,"page_size":10,"activity_name":"x","show_hidden_activities":true}');
    assert.equal(out.result.view, 'registered');
    await assert.rejects(() => activities.run({ registered: true, 'search-type': '1' }, harness(answerFor).ctx), (e) => e.code === 'USAGE');
    await assert.rejects(() => activities.run({ name: 'x' }, harness(answerFor).ctx), (e) => e.code === 'USAGE');
});

// ── activities: the type filter is applied by the platform, so rows are held to it — and what was not checked is said ──

const actRow = (id, type) => ({ id, name: `activity ${id}`, activity_type: type });
const actPlatform = (rows, { ignoreType = false } = {}) => (rec) => {
    if (!rec.path.endsWith('/campaign/activity')) throw new Error(`unexpected ${rec.path}`);
    const body = JSON.parse(rec.body);
    const list = ignoreType ? rows : rows.filter((r) => body.activity_type_list.includes(r.activity_type));
    return ok({ activities: list.slice((body.page_no - 1) * body.page_size, body.page_no * body.page_size), total: list.length });
};

test('activities: every row is held to the activity types sent; the report says how many rows were checked', async () => {
    const rows = [actRow('a1', 2), actRow('a2', 7), actRow('a3', 12)];
    const dflt = await activities.run({}, harness(actPlatform(rows)).ctx);
    assert.deepEqual(dflt.result.filtersChecked.map((e) => [e.filter, e.verdict, e.rows_checked, e.rows_unverifiable]), [['activity type', 'verified', 3, 0]]);
    assert.deepEqual(dflt.result.filtersChecked[0].asked, [2, 7, 12, 13, 14, 17, 18, 19], 'the page\'s default set is what was sent, and what rows are held to');
    const one = await activities.run({ type: ['2'] }, harness(actPlatform(rows)).ctx);
    assert.deepEqual(one.result.activities.map((a) => a.id), ['a1']);
    assert.deepEqual(one.result.filtersChecked.map((e) => [e.asked, e.verdict, e.rows_checked]), [[[2], 'verified', 1]]);
});

test('activities: a platform that ignored the type filter is an error, not a smaller list; a row without its type, or an empty answer, is not checked and says so', async () => {
    const rows = [actRow('a1', 2), actRow('a2', 7)];
    await assert.rejects(() => activities.run({ type: ['2'] }, harness(actPlatform(rows, { ignoreType: true })).ctx), (e) => e.code === 'SCHEMA_MISMATCH' && /--type 2/.test(e.message) && /did not apply that filter/.test(e.message));
    const noType = [actRow('a1', 2), { id: 'a9', name: 'no type' }];
    const partial = await activities.run({ type: ['2'] }, harness(actPlatform(noType, { ignoreType: true })).ctx);
    assert.deepEqual(partial.result.filtersChecked.map((e) => [e.verdict, e.rows_checked, e.rows_unverifiable]), [['partial', 1, 1]]);
    assert.deepEqual(partial.result.filtersChecked[0].unverifiable, [{ reason: 'field_missing', detail: 'activity_type is absent', rows: 1 }]);
    const empty = await activities.run({ type: ['99'] }, harness(actPlatform(rows)).ctx);
    assert.deepEqual([empty.result.total, empty.result.filtersChecked[0].verdict, empty.result.filtersChecked[0].unverifiable.map((u) => u.reason)], [0, 'unverified', ['no_rows']]);
});

test('activities --registered: the name filter is listed as unverified (that view has never been seen with rows); no name, nothing to report', async () => {
    const named = await activities.run({ registered: true, name: 'x' }, harness(() => ok({ activities: [], total: 0 })).ctx);
    assert.deepEqual(named.result.filtersChecked.map((e) => [e.filter, e.asked, e.verdict, e.unverifiable.map((u) => u.reason)]), [['name', 'x', 'unverified', ['no_row_check', 'no_rows']]]);
    const bare = await activities.run({ registered: true }, harness(() => ok({ activities: [], total: 0 })).ctx);
    assert.deepEqual(bare.result.filtersChecked, []);
});

test('marketing-tools sends the page\'s empty tool list for --effective', async () => {
    const { ctx, seen } = harness(answerFor);
    const out = await marketingTools.run({ effective: true }, ctx);
    assert.equal(seen[1].body, '{"tool":[]}');
    assert.equal(out.result.effective.total, 1);
});

// ── marketing-data: which date range, which tool ──

test('chooseRange: custom beats preset beats the platform default; nothing is guessed', () => {
    assert.equal(chooseRange({ start: '2026-09-01', end: '2026-09-15', preset: 'LAST_7_DAYS' }, CONFIG), '2026-09-01|2026-09-15');
    assert.equal(chooseRange({ preset: 'LAST_7_DAYS' }, CONFIG), '2026-09-21|2026-09-28');
    assert.equal(chooseRange({}, CONFIG), '2026-09-27|2026-09-28');
    assert.throws(() => chooseRange({ start: '2026-09-01' }, CONFIG), /together/);
    assert.throws(() => chooseRange({ start: '2026-09-15', end: '2026-09-01' }, CONFIG), /must not be after/);
    assert.throws(() => chooseRange({ start: '2026-02-30', end: '2026-03-01' }, CONFIG), /real calendar day/);
    assert.throws(() => chooseRange({ preset: 'NOPE' }, CONFIG), /not an enabled preset/);
    assert.throws(() => chooseRange({ preset: 'OFF' }, CONFIG), /not an enabled preset/, 'a disabled preset is not usable');
    assert.throws(() => chooseRange({}, { ...CONFIG, default_date_range: 'tomorrow' }), (e) => e.code === 'SCHEMA_MISMATCH');
});

test('marketing-data: config first (a range ending today), then the data over the chosen range', async () => {
    const { ctx, seen } = harness(answerFor);
    await marketingData.run({ view: 'overview', preset: 'LAST_7_DAYS' }, ctx);
    assert.equal(seen.length, 2);
    assert.match(seen[0].search, /^\?date_range=\d{4}-\d{2}-\d{2}%7C\d{4}-\d{2}-\d{2}$/);
    assert.equal(seen[1].search, '?query_mode=FULL&date_range=2026-09-21%7C2026-09-28&metric_config_key=');
});

test('marketing-data: a wrong view, tool, preset or range is refused before (or right after) the config, never sent as data', async () => {
    const noSend = async (opts, code) => {
        const { ctx, seen } = harness(answerFor);
        await assert.rejects(() => marketingData.run(opts, ctx), (e) => e.code === code, JSON.stringify(opts));
        assert.ok(seen.every((r) => r.path.endsWith('/marketing_overview_data_config')), 'only the config may have been read');
        return seen.length;
    };
    assert.equal(await noSend({ view: 'nope' }, 'USAGE'), 0);
    assert.equal(await noSend({ view: 'tool' }, 'USAGE'), 0);
    assert.equal(await noSend({ view: 'sku-effect' }, 'USAGE'), 0);
    assert.equal(await noSend({ view: 'overview', start: '2026-02-30', end: '2026-03-01' }, 'USAGE'), 0);
    assert.equal(await noSend({ view: 'tool', tool: 'not_a_tool' }, 'USAGE'), 1);
    assert.equal(await noSend({ view: 'activities', 'activity-type': '999' }, 'USAGE'), 1);
});

test('marketing-data activities and sku-effect page by page_idx until the reported total', async () => {
    const rows = (n, base) => Array.from({ length: n }, (_, i) => ({ activity_id: `a${base + i}`, item_id: `i${base + i}`, sku_id: `s${base + i}` }));
    for (const view of ['activities', 'sku-effect']) {
        const { ctx, seen } = harness((r) => {
            if (!r.path.endsWith('/marketing_act_detail') && !r.path.endsWith('/query_marketing_tool_sku_effect')) return answerFor(r);
            const idx = view === 'activities' ? JSON.parse(r.body).page_idx : Number(new URL(`https://x${r.path}${r.search}`).searchParams.get('page_idx'));
            return wrapped({ rows: idx === 1 ? rows(2, 0) : rows(1, 2), total: 3 });
        });
        const out = await marketingData.run({ view, tool: 'talent_distribution_coupon', 'page-size': '2', all: true }, ctx);
        assert.equal(out.result.read, 3);
        assert.equal(out.result.complete, true);
        assert.equal(out.result.pages, 2);
        assert.equal(seen.filter((r) => !r.path.endsWith('_config')).length, 2);
    }
});

test('mktPayload: a missing inner data object is SCHEMA_MISMATCH', () => {
    assert.deepEqual(mktPayload({ data: { a: 1 } }, 'x'), { a: 1 });
    for (const bad of [undefined, {}, { data: null }, { data: [] }, { data: 'x' }]) assert.throws(() => mktPayload(bad, 'x'), (e) => e.code === 'SCHEMA_MISMATCH');
});
