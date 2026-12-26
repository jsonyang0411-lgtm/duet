// `item-config` — what the 商品管理 page reads about the shop when it opens — against a simulated platform: every request in the page's body, the strict reading of each answer
// (a verdict in an unusual place, a snake_case key on the wire, a missing list is not an empty one), what is printed (a link is host, path and key names; the seller id is never
// there), one view failing without taking the others down, the out-of-stock banner against the list, and the XYS hint over HTTP. Every value here is made up.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
    CONFIG_PATHS, HOSTING_STATUS, PAGE_CONFIG_KEYS, VIEWS, bannerListFilter, readConfigInfo, readDeliveryRule, readHostingStatus, readItemCount, readLogisticsPlans, readResourceCards,
    readStockoutBanner, stockoutQuery,
} from '../src/ark/item-config.mjs';
import { isReadRequest } from '../src/read-guard.mjs';
import * as cmd from '../src/commands/item-config.mjs';
import { harness, mismatch, ok, usage } from './support/http-harness.mjs';

const FX = JSON.parse(fs.readFileSync(new URL('./fixtures/product-supplement-shapes.json', import.meta.url), 'utf8'));
const P = (name) => `/api/edith/product/${name}`;
const NOW = new Date('2026-10-08T06:35:50Z');
const platformError = (e) => e.code === 'PLATFORM_ERROR';

/** The eight reads and the list's count of the banner's filter; cfg overrides an answer by name (a function gets the request). */
function platform(cfg = {}) {
    const st = { seen: [] };
    const answer = (name, fallback, r) => {
        const v = cfg[name] ?? fallback;
        return typeof v === 'function' ? v(r) : v;
    };
    const handler = (r) => {
        st.seen.push({ method: r.method, pathname: r.pathname, rawBody: r.rawBody, body: r.body, query: r.query });
        switch (r.pathname) {
            case P('seller_item_count'): return answer('count', FX.itemCount, r);
            case P('check_freeze'): return answer('freeze', FX.freeze, r);
            case P('get_common_config'): return answer('config', FX.config, r);
            case P('get_logistics_info'): return answer('logistics', FX.logistics, r);
            case P('get_delivery_time_rule'): return answer('delivery', FX.delivery, r);
            case P('seller_property_hosting_status'): return answer('hosting', FX.hosting, r);
            case P('stock/getout_of_inventory_item'): return answer('banner', FX.banner, r);
            case P('get_item_list_resource_card'): return answer('cards', FX.cards, r);
            case P('search_item_v2'): return answer('list', ok({ total: 7, items: [{ item_id: 'item-001' }] }), r);
            default: throw new Error(`unexpected request ${r.method} ${r.pathname}`);
        }
    };
    return { st, handler };
}
async function run(opts = {}, cfg = {}) {
    const p = platform(cfg);
    const h = harness(p.handler, { now: NOW });
    const out = await cmd.run({ ...opts }, h.ctx);
    return { out, r: out.result, h, st: p.st };
}
const failing = async (opts, cfg, check) => {
    const p = platform(cfg);
    const h = harness(p.handler, { now: NOW });
    await assert.rejects(() => cmd.run({ ...opts }, h.ctx), check);
    return { h, st: p.st };
};
const bannerWithVerdict = (total) => ({ code: 200, success: true, msg: 'ok', data: { response: { success: true, code: 200 }, total } });

// ════════ the readers ════════

test('seller_item_count: the total, read from data; a missing or non-integer count is not zero', () => {
    assert.equal(readItemCount(FX.itemCount.data), 12);
    assert.equal(readItemCount({ total: 0 }), 0, 'a real 0');
    assert.equal(readItemCount({ response: { success: true, code: 200 }, total: 5 }), 5);
    for (const bad of [{}, { total: '12' }, { total: -1 }, { total: 1.5 }, null, []]) assert.throws(() => readItemCount(bad), mismatch, JSON.stringify(bad));
    assert.throws(() => readItemCount({ response: { success: false, code: 500, msg: 'x' }, total: 1 }), platformError);
    assert.throws(() => readItemCount({ response: { success: false, code: 500, msg: 'x' }, total: 1 }), (e) => e.code === 'PLATFORM_ERROR' && e.platformStated === true && e.responseReceived === true && /code 500\): x/.test(e.message),
        'the platform\'s own words, flagged as stated and received');
    assert.throws(() => readItemCount({ response: { success: false, code: 500 }, total: 1 }), (e) => /\(no message\)/.test(e.message));
    assert.throws(() => readItemCount({ response: { success: false, message: 'm' }, total: 1 }), (e) => /code -\): m/.test(e.message), 'the review-style words key');
});

test('get_common_config: the keys the page reads as texts, the others by name only; a key that is not a text is a changed answer', () => {
    const c = readConfigInfo(FX.config.data);
    assert.deepEqual(Object.keys(c.values), Object.keys(PAGE_CONFIG_KEYS));
    assert.equal(c.values.SYNC_BATCH_THRESHOLD, '15');
    assert.equal(c.values.NOTE_MATERIAL, 'true');
    assert.equal(c.values.SUPPLY_SELLER, null, 'absent is null, not the page\'s default');
    assert.deepEqual(c.otherKeys, ['BATCH_UPDATE_PRICE', 'MULTI_WAREHOUSE', 'STEP_PRESALE'], 'sorted names, no values');
    assert.equal(JSON.stringify(c).includes('"BATCH_UPDATE_PRICE":'), false);
    assert.throws(() => readConfigInfo({ configInfo: { SYNC_BATCH_THRESHOLD: 15 } }), mismatch);
    assert.throws(() => readConfigInfo({ configInfo: { NOTE_MATERIAL: true } }), mismatch);
    assert.throws(() => readConfigInfo({}), mismatch);
    assert.throws(() => readConfigInfo({ configInfo: [] }), mismatch);
    assert.throws(() => readConfigInfo({ response: { success: false, code: 500 }, configInfo: {} }), platformError);
    assert.deepEqual(readConfigInfo({ configInfo: {} }).otherKeys, []);
});

test('get_logistics_info: the plans (their inner verdict is baseResponse); a plan needs a planId and the two flags the page reads', () => {
    const plans = readLogisticsPlans(FX.logistics.data);
    assert.equal(plans.length, 1);
    assert.equal(plans[0].planId, 'plan-001');
    assert.equal(plans[0].legal, true);
    assert.equal(plans[0].buyAgent, false);
    assert.equal(plans[0].planType, 'user');
    assert.equal(plans[0].setStock, true);
    assert.deepEqual(readLogisticsPlans({ logisticsInfos: [] }), [], 'an empty list that is there is no plans');
    const plan = FX.logistics.data.logisticsInfos[0];
    assert.throws(() => readLogisticsPlans({}), mismatch, 'a missing list is not "no plans"');
    assert.throws(() => readLogisticsPlans({ logisticsInfos: {} }), mismatch);
    assert.throws(() => readLogisticsPlans({ logisticsInfos: [{ ...plan, planId: '' }] }), mismatch);
    assert.throws(() => readLogisticsPlans({ logisticsInfos: [{ ...plan, legal: 'yes' }] }), mismatch);
    assert.throws(() => readLogisticsPlans({ logisticsInfos: [{ ...plan, buyAgent: undefined }] }), mismatch);
    assert.throws(() => readLogisticsPlans({ logisticsInfos: [plan, plan] }), mismatch, 'the same plan twice');
    assert.throws(() => readLogisticsPlans({ baseResponse: { success: false, code: 500, msg: 'x' }, logisticsInfos: [] }), platformError);
    assert.throws(() => readLogisticsPlans({ baseResponse: {}, logisticsInfos: [] }), mismatch);
});

test('get_delivery_time_rule: the page\'s own window computation, the record\'s flags and its comment; the seller id is not carried', () => {
    const d = readDeliveryRule(FX.delivery.data, NOW);
    assert.equal(d.withinWindow, false);
    assert.equal(d.records, 1);
    assert.deepEqual(d.specialDeliveryRuleConfig, { showSpecialDateDelayDelivery: false, showWeekendDelayDelivery: false });
    assert.equal(d.supportPreSale, false);
    assert.equal(d.comment, '请检查是否传入类目ID。');
    assert.equal(JSON.stringify(d).includes('SELLER-SECRET-ID'), false);
    const rec = (cfg) => ({ data: [{ ...FX.delivery.data.data[0], specialDeliveryRuleConfig: cfg }] });
    const on = { showSpecialDateDelayDelivery: true, canSetSpecialDateDelayDeliveryStartTime: '2026-10-01 00:00:00', canSetSpecialDateDelayDeliveryEndTime: '2026-10-31 00:00:00' };
    assert.equal(readDeliveryRule(rec(on), NOW).withinWindow, true);
    assert.equal(readDeliveryRule(rec({ ...on, canSetSpecialDateDelayDeliveryEndTime: '2026-10-02 00:00:00' }), NOW).withinWindow, false, 'now is after the end');
    assert.equal(readDeliveryRule(rec({ ...on, canSetSpecialDateDelayDeliveryStartTime: '2026-10-20 00:00:00' }), NOW).withinWindow, false, 'now is before the start');
    assert.equal(readDeliveryRule(rec({ showSpecialDateDelayDelivery: true }), NOW).withinWindow, false, 'no start and end: the page says false');
    assert.equal(readDeliveryRule(rec({ ...on, canSetSpecialDateDelayDeliveryStartTime: 'soon' }), NOW).withinWindow, null, 'an unreadable time is not guessed');
    assert.equal(readDeliveryRule(rec({ ...on, canSetSpecialDateDelayDeliveryStartTime: 1_791_000_000_000, canSetSpecialDateDelayDeliveryEndTime: 1_793_000_000_000 }), NOW).withinWindow, true, 'epoch milliseconds are times too');
    assert.equal(readDeliveryRule(rec({ ...on, canSetSpecialDateDelayDeliveryStartTime: true }), NOW).withinWindow, null, 'a start that is neither text nor number is unreadable');
    assert.equal(readDeliveryRule(rec({ ...on, canSetSpecialDateDelayDeliveryEndTime: {} }), NOW).withinWindow, null);
    assert.equal(readDeliveryRule(rec({ ...on, showSpecialDateDelayDelivery: false }), NOW).withinWindow, false, 'the switch is off: the page says false whatever the window is');
    const edge = (iso) => readDeliveryRule(rec({ ...on, canSetSpecialDateDelayDeliveryStartTime: iso, canSetSpecialDateDelayDeliveryEndTime: iso }), new Date(iso)).withinWindow;
    assert.equal(edge('2026-10-08T06:35:50.000Z'), true, 'now exactly at the start and the end is inside (the page: not before, not after)');
    assert.equal(readDeliveryRule(rec({ ...on, canSetSpecialDateDelayDeliveryStartTime: null, canSetSpecialDateDelayDeliveryEndTime: '2026-10-31 00:00:00' }), NOW).withinWindow, false, 'no start: false');
    assert.equal(readDeliveryRule(rec({ ...on, canSetSpecialDateDelayDeliveryEndTime: '' }), NOW).withinWindow, false, 'an empty end: false');
    assert.equal(readDeliveryRule(rec({ ...on, canSetSpecialDateDelayDeliveryStartTime: '   ' }), NOW).withinWindow, null, 'a blank text is not a time');
    assert.equal(d.notSupportPreSaleCode, 0);
    assert.equal(d.notSupportStepPreSaleCode, 0);
    assert.equal(d.logisticsMode, 0);
    assert.equal(d.supportStepPreSale, false);
    assert.equal(d.supportFestivalDelay, false);
    const bare = readDeliveryRule({ data: [{ specialDeliveryRuleConfig: { showSpecialDateDelayDelivery: false } }] }, NOW);
    assert.equal(Object.hasOwn(bare, 'comment'), false);
    assert.equal(Object.hasOwn(bare, 'supportPreSale'), false, 'a flag the record does not carry is not made up');
    assert.equal(Object.hasOwn(bare, 'logisticsMode'), false);
    assert.equal(Object.hasOwn(readDeliveryRule({ data: [{ comment: '', specialDeliveryRuleConfig: { showSpecialDateDelayDelivery: false } }] }, NOW), 'comment'), false, 'an empty comment is no comment');
    assert.throws(() => readDeliveryRule({}, NOW), mismatch);
    assert.throws(() => readDeliveryRule({ data: [] }, NOW), mismatch);
    assert.throws(() => readDeliveryRule({ data: [{}] }, NOW), mismatch);
    assert.throws(() => readDeliveryRule({ data: [{ specialDeliveryRuleConfig: {} }] }, NOW), mismatch);
    assert.throws(() => readDeliveryRule({ data: [null] }, NOW), mismatch);
});

test('seller_property_hosting_status: the wire key is snake_case; the camelCased form is read too; exactly one of them; the status is an integer with the page\'s names', () => {
    const h = readHostingStatus(FX.hosting.data);
    assert.deepEqual(h, { status: 3, statusName: HOSTING_STATUS[3], enable: true, gray: true, showPopup: false });
    const camel = readHostingStatus({ sellerPropertyHostingStatus: { enable: false, gray: false, status: 1, showPopup: true } });
    assert.equal(camel.statusName, HOSTING_STATUS[1]);
    assert.equal(readHostingStatus({ seller_property_hosting_status: { enable: false, gray: false, status: 99, showPopup: false } }).statusName, null, 'a status the page has no name for');
    const s = FX.hosting.data.seller_property_hosting_status;
    assert.throws(() => readHostingStatus({}), mismatch);
    assert.throws(() => readHostingStatus({ seller_property_hosting_status: s, sellerPropertyHostingStatus: s }), mismatch);
    assert.throws(() => readHostingStatus({ seller_property_hosting_status: { ...s, status: '3' } }), mismatch);
    assert.throws(() => readHostingStatus({ seller_property_hosting_status: { ...s, showPopup: undefined } }), mismatch);
    assert.throws(() => readHostingStatus({ seller_property_hosting_status: { ...s, enable: 1 } }), mismatch);
    assert.throws(() => readHostingStatus({ seller_property_hosting_status: [] }), mismatch);
});

test('getout_of_inventory_item: the total under data.response; the inner verdict is the only one this endpoint has', () => {
    assert.equal(readStockoutBanner(FX.banner.data), 7);
    assert.equal(readStockoutBanner({ response: { success: true, code: 200 }, total: 0 }), 0);
    assert.throws(() => readStockoutBanner({ total: 5 }), mismatch, 'without data.response there is no verdict at all');
    assert.throws(() => readStockoutBanner({ response: { success: true } }), mismatch);
    assert.throws(() => readStockoutBanner({ response: { success: false, code: 500, msg: 'x' }, total: 1 }), platformError);
    assert.throws(() => readStockoutBanner({ response: {}, total: 1 }), mismatch);
    assert.deepEqual(stockoutQuery(false), { channel: false });
    assert.deepEqual(stockoutQuery(true), { channel: true });
    assert.deepEqual(stockoutQuery(undefined), { channel: false });
    assert.deepEqual(bannerListFilter(), { out_of_stock_dimension_list: [2] });
});

test('the resource cards: the page\'s fields, content as sent and without tags, a link as host + path + key NAMES only, a card with neither title nor content marked', () => {
    const cards = readResourceCards(FX.cards.data);
    assert.equal(cards.length, 2);
    assert.equal(cards[0].card, 'CARD_A');
    assert.equal(cards[0].cardContent, '报名即享 43%');
    assert.equal(cards[0].cardContentHtml, '报名即享 <b>43%</b>');
    assert.deepEqual(cards[0].jump, { host: 'ark.xiaohongshu.com', path: '/app-promotion/activity/x/ACT-SECRET-1', queryKeys: ['source', 'token'] });
    assert.deepEqual(cards[1].jump, { host: 'ark.xiaohongshu.com', path: '/app-item/example/page', queryKeys: ['source'] });
    assert.equal(cards[0].shownByPage, true);
    const text = JSON.stringify(cards);
    for (const secret of ['TOKEN-SECRET', 'img.example', 'iconLink', 'exposureReport']) assert.equal(text.includes(secret), false, secret);
    const bare = readResourceCards({ itemListResourceCards: [{ card: 'X' }] });
    assert.equal(bare[0].shownByPage, false);
    assert.equal(Object.hasOwn(bare[0], 'jump'), false, 'no link, no jump (a missing link is not the page\'s own address)');
    const shown = (card) => readResourceCards({ itemListResourceCards: [card] })[0].shownByPage;
    assert.equal(shown({ cardTitle: 'T', cardContent: '' }), true, 'a title alone');
    assert.equal(shown({ cardTitle: '', cardContent: 'C' }), true, 'content alone');
    assert.equal(shown({ cardTitle: '', cardContent: '' }), false);
    assert.equal(shown({ cardTitle: 7, cardContent: 7 }), false, 'numbers are not texts');
    assert.equal(Object.hasOwn(readResourceCards({ itemListResourceCards: [{ cardTitle: 'T', jumpLink: '' }] })[0], 'jump'), false);
    assert.deepEqual(readResourceCards({ itemListResourceCards: [] }), []);
    assert.throws(() => readResourceCards({}), mismatch);
    assert.throws(() => readResourceCards({ itemListResourceCards: {} }), mismatch);
    assert.throws(() => readResourceCards({ itemListResourceCards: [null] }), mismatch);
    assert.deepEqual(readResourceCards({ itemListResourceCards: [{ cardTitle: 'T', jumpLink: 'http://[bad' }] })[0].jump, { host: null, path: null, queryKeys: [] }, 'an unreadable link is reported as such, not guessed');
});

test('the registered reads: the six POSTs are reads the guard lets through, the two GETs are reads by method', () => {
    for (const k of ['count', 'freeze', 'config', 'logistics', 'delivery', 'cards']) assert.equal(isReadRequest('POST', CONFIG_PATHS[k].replace('edith:', '/api/edith')), true, k);
    for (const k of ['hosting', 'stockout']) assert.equal(isReadRequest('GET', CONFIG_PATHS[k].replace('edith:', '/api/edith')), true, k);
    assert.equal(isReadRequest('POST', '/api/edith/product/update_seller_property_hosting_status'), false);
    // the plural one (the 物流模板 modal's) is not a read of item-config, but item-logistics registered it (src/read-guard.mjs, 2026-10-13): the singular get_delivery_time_rule is item-config's
    assert.equal(isReadRequest('POST', '/api/edith/product/get_delivery_time_rules'), true, 'the plural one (the modal\'s) is registered for item-logistics');
    assert.equal(CONFIG_PATHS.delivery.endsWith('get_delivery_time_rule'), true, 'item-config reads the singular one');
    assert.deepEqual([...VIEWS], ['shop', 'config', 'logistics', 'delivery', 'hosting', 'stockout', 'cards']);
});

// ════════ the command ════════

test('a default run sends the page\'s nine requests, in the page\'s bodies, and prints each view', async () => {
    const { r, st } = await run();
    assert.deepEqual(st.seen.map((s) => `${s.method} ${s.pathname.replace('/api/edith/product/', '')}`), [
        'POST seller_item_count', 'POST check_freeze', 'POST get_common_config', 'POST get_logistics_info', 'POST get_delivery_time_rule', 'GET seller_property_hosting_status',
        'GET stock/getout_of_inventory_item', 'POST search_item_v2', 'POST get_item_list_resource_card',
    ]);
    const by = (name) => st.seen.find((s) => s.pathname.endsWith(name));
    assert.equal(by('seller_item_count').rawBody, '{}');
    assert.equal(by('check_freeze').rawBody, '{}');
    assert.equal(by('get_common_config').rawBody, '{"configName":[25]}');
    assert.equal(by('get_logistics_info').rawBody, null, 'the page sends this POST with no body at all');
    assert.equal(by('get_delivery_time_rule').rawBody, '{"paramList":[{}]}');
    assert.equal(by('seller_property_hosting_status').rawBody, null);
    assert.deepEqual(by('getout_of_inventory_item').query, { channel: 'false' });
    assert.equal(by('get_item_list_resource_card').rawBody, '{"source":1}');
    const list = by('search_item_v2').body;
    assert.deepEqual(list.search_filter, { card_type: 2, is_channel: false, out_of_stock_dimension_list: [2] });
    assert.equal(list.page_size, 1);
    assert.equal(list.page_no, 1);
    assert.deepEqual(r.views, [...VIEWS]);
    assert.deepEqual(r.shop, { itemCount: 12, sellerFreeze: false });
    assert.equal(r.config.values.SYNC_BATCH_THRESHOLD, '15');
    assert.equal(r.config.pageReading.SYNC_BATCH_THRESHOLD, PAGE_CONFIG_KEYS.SYNC_BATCH_THRESHOLD);
    assert.equal(r.logistics.count, 1);
    assert.equal(r.logistics.plans[0].planId, 'plan-001');
    assert.equal(r.delivery.withinWindow, false);
    assert.equal(r.hosting.status, 3);
    assert.equal(r.cards.count, 2);
    assert.equal(JSON.stringify(r).includes('SELLER-SECRET-ID'), false);
    assert.equal(JSON.stringify(r).includes('TOKEN-SECRET'), false);
});

test('the out-of-stock banner as the platform really answers it has no outer verdict: it is said not to have been read, and the list\'s count of the same filter still is', async () => {
    const { r } = await run({ view: ['stockout'] });
    assert.equal(r.stockout.listCount.total, 7);
    assert.deepEqual(r.stockout.listCount.filter, { tab: 'shelf', out_of_stock_dimension_list: [2] });
    // readPlatform (core) refuses an answer with no code or success flag unless data.success is true; if that is ever widened to data.response.success the banner is read and agrees
    if (r.stockout.banner.read === true) {
        assert.equal(r.stockout.banner.total, 7);
        assert.equal(r.stockout.agree, true);
        assert.deepEqual(r.problems, []);
    } else {
        assert.equal(r.stockout.banner.read, false);
        assert.match(r.stockout.banner.reason, /no outer code or success flag/);
        assert.equal(r.stockout.agree, null);
        assert.equal(r.complete, false);
        assert.ok(r.problems.some((p) => /banner count was not read/.test(p)));
    }
});

test('with an outer verdict the banner is read and compared with the list: agree true, or false with both numbers', async () => {
    const a = await run({ view: ['stockout'] }, { banner: bannerWithVerdict(7) });
    assert.deepEqual(a.r.stockout.banner, { read: true, total: 7 });
    assert.equal(a.r.stockout.agree, true);
    assert.equal(a.r.complete, true);
    const b = await run({ view: ['stockout'] }, { banner: bannerWithVerdict(9) });
    assert.equal(b.r.stockout.agree, false);
    assert.equal(b.r.stockout.banner.total, 9);
    assert.equal(b.r.stockout.listCount.total, 7);
    const zero = await run({ view: ['stockout'] }, { banner: bannerWithVerdict(0), list: ok({ total: 0, items: [] }) });
    assert.equal(zero.r.stockout.agree, true, '0 and 0 agree');
    // a list answer without a usable total is an error of this view, not a 0
    const bad = await run({ view: ['stockout'] }, { banner: bannerWithVerdict(7), list: ok({ items: [] }) });
    assert.equal(bad.r.stockout.error.code, 'SCHEMA_MISMATCH');
    assert.equal(bad.r.complete, false);
});

test('a banner that fails for another reason is an error of the view, not "not read": the platform\'s words, and no list count either', async () => {
    const a = await run({ view: ['stockout'] }, { banner: { code: 500, success: false, msg: '缺货服务异常' } });
    assert.equal(a.r.stockout.error.code, 'PLATFORM_ERROR');
    assert.match(a.r.stockout.error.message, /缺货服务异常/);
    assert.equal(Object.hasOwn(a.r.stockout, 'banner'), false);
    assert.equal(a.st.seen.some((s) => s.pathname.endsWith('search_item_v2')), false, 'the list is not read after the banner failed');
    assert.equal(a.r.complete, false);
    const b = await run({ view: ['stockout'] }, { banner: { data: { total: 3 } } });
    assert.equal(b.r.stockout.banner.read, false, 'an answer with neither outer nor inner verdict is not read as ok');
    await failing({ view: ['stockout'] }, { banner: { code: -1, success: false, msg: '登录状态已过期' } }, (e) => e.exitCode === 77);
    const c = await run({ view: ['stockout'] }, { banner: bannerWithVerdict(1), list: ok({ total: 1.5, items: [] }) });
    assert.equal(c.r.stockout.error.code, 'SCHEMA_MISMATCH');
    for (const total of [-1, '7', null]) {
        const d = await run({ view: ['stockout'] }, { banner: bannerWithVerdict(1), list: ok({ total, items: [] }) });
        assert.equal(d.r.stockout.error.code, 'SCHEMA_MISMATCH', String(total));
    }
});

test('--channel asks the banner of the channel tab and does not read a list for it', async () => {
    const { r, st } = await run({ view: ['stockout'], channel: true }, { banner: bannerWithVerdict(3) });
    assert.deepEqual(st.seen.map((s) => s.pathname.replace('/api/edith/product/', '')), ['stock/getout_of_inventory_item']);
    assert.deepEqual(st.seen[0].query, { channel: 'true' });
    assert.equal(r.stockout.channel, true);
    assert.equal(r.stockout.listCount, null);
    assert.equal(r.stockout.agree, null);
    assert.match(r.stockout.note, /was not read/);
    assert.equal(r.channel, true);
});

test('--view picks views (comma-separated or repeated), sends only their requests, in the page\'s order', async () => {
    const a = await run({ view: ['hosting,logistics'] });
    assert.deepEqual(a.st.seen.map((s) => s.pathname.replace('/api/edith/product/', '')), ['get_logistics_info', 'seller_property_hosting_status']);
    assert.deepEqual(a.r.views, ['logistics', 'hosting']);
    assert.equal(Object.hasOwn(a.r, 'shop'), false);
    const b = await run({ view: ['cards', 'shop'] });
    assert.deepEqual(b.st.seen.map((s) => s.pathname.replace('/api/edith/product/', '')), ['seller_item_count', 'check_freeze', 'get_item_list_resource_card']);
    const c = await run({ view: ['all'] });
    assert.equal(c.st.seen.length, 9);
    await failing({ view: ['nope'] }, {}, usage);
    await failing({ view: ['shop'], channel: true }, {}, usage);
});

test('one view failing does not take the others down: it is reported in its own place, with the words, and the result says it is incomplete', async () => {
    const a = await run({}, { logistics: { code: 500, success: false, msg: '物流服务异常' } });
    assert.equal(a.r.logistics.error.code, 'PLATFORM_ERROR');
    assert.match(a.r.logistics.error.message, /物流服务异常/);
    assert.equal(a.r.shop.itemCount, 12);
    assert.equal(a.r.cards.count, 2);
    assert.equal(a.r.complete, false);
    assert.ok(a.r.problems.some((p) => p.startsWith('logistics:')));
    const b = await run({ view: ['logistics'] }, { logistics: ok({ baseResponse: { success: true, code: 200 } }) });
    assert.equal(b.r.logistics.error.code, 'SCHEMA_MISMATCH', 'a missing list is a changed answer');
    assert.match(b.r.logistics.error.hint, /capture/, 'the error\'s own hint travels with it');
    const c = await run({ view: ['hosting'] }, { hosting: ok({}) });
    assert.equal(c.r.hosting.error.code, 'SCHEMA_MISMATCH');
    const d = await run({ view: ['shop'] }, { freeze: ok({ response: { success: true, code: 200 } }) });
    assert.equal(d.r.shop.error.code, 'SCHEMA_MISMATCH', 'the freeze flag is missing: not read as "not frozen"');
    assert.equal(Object.hasOwn(d.r.shop, 'itemCount'), false);
});

test('a login problem or a risk-control answer is not swallowed into a view: the run stops', async () => {
    await failing({}, { config: { code: -1, success: false, msg: '登录状态已过期' } }, (e) => e.exitCode === 77);
    await failing({ view: ['cards'] }, { cards: { code: -1, success: false, msg: '登录状态已过期' } }, (e) => e.exitCode === 77);
});

test('over HTTP an endpoint that enforces the XYS signature answers code -1 with no words: its view says so, the others are read', async () => {
    const p = platform({ cards: { code: -1, success: false, msg: '' } });
    const h = harness(p.handler, { now: NOW });
    const out = await cmd.run({ transport: 'http', view: ['hosting', 'cards'] }, h.ctx);
    assert.equal(out.result.hosting.status, 3);
    assert.equal(out.result.cards.error.code, 'PLATFORM_ERROR');
    assert.match(out.result.cards.error.hint, /UNSIGNED/);
    assert.match(out.result.cards.error.hint, /page transport/);
    const q = platform({ cards: { code: -1, success: false, msg: '' } });
    const h2 = harness(q.handler, { now: NOW });
    const page = await cmd.run({ view: ['cards'] }, h2.ctx);
    assert.equal(page.result.cards.error.hint, undefined, 'no such hint on the page transport');
});

test('the command is a reader: no write path, no direct send', () => {
    const src = fs.readFileSync(new URL('../src/commands/item-config.mjs', import.meta.url), 'utf8');
    assert.equal(/callPlatform|writePlatform|probeRead|\.request\(/.test(src), false);
    assert.equal(/update_|batch_|set_|export_|publish_async/.test(src.replace(/update_seller_property_hosting_status/g, '')), false);
    const mod = fs.readFileSync(new URL('../src/ark/item-config.mjs', import.meta.url), 'utf8');
    assert.equal(/callPlatform|writePlatform|probeRead|\.request\(/.test(mod), false);
});
