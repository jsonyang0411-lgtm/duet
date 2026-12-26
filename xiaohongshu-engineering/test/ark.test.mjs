import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CARD_TYPE, checkItemIds, searchItemsBody, skuRow } from '../src/ark/items.mjs';
import { beijingDayEnd, beijingDayStart, defaultWindow, orderDetail, orderPageBody, orderRow } from '../src/ark/orders.mjs';
import { blocksFromAnswer, dateFilter, flattenRow, readBlock } from '../src/ark/datacenter.mjs';
import { campaignListBody, campaignState, readReport, reportBody, statusBody } from '../src/ad/campaigns.mjs';
import { desiredFor, observedFrom, preJudge } from '../src/commands/campaign-status.mjs';
import { elementsFromOptions } from '../src/commands/data.mjs';
import { catalogRows } from '../src/commands/data-blocks.mjs';
import { runWritePlan } from '../src/write-plan.mjs';

// ── 商品 ──

test('the item list body is the page\'s, with the tab as card_type', () => {
    const b = searchItemsBody({ tab: 'shelf', pageNo: 2, pageSize: 5 });
    assert.equal(b.search_filter.card_type, 2);
    assert.equal(b.page_no, 2);
    assert.deepEqual(b.search_order, { sort_field: 'create_time', order: 'desc' });
    assert.deepEqual(searchItemsBody({ itemIds: ['a'] }).search_filter.item_ids, ['a']);
    assert.throws(() => searchItemsBody({ tab: 'nope' }), /--tab/);
    assert.equal(CARD_TYPE.all, 1);
});

test('items default to non-channel; --channel lists 渠道商品 (reconciles with seller_item_count)', () => {
    assert.equal(searchItemsBody({ tab: 'all' }).search_filter.is_channel, false);
    assert.equal(searchItemsBody({ tab: 'all', channel: true }).search_filter.is_channel, true);
});

test('a by-id read must return only the ids asked for (an ignored filter returns everything)', () => {
    assert.deepEqual(checkItemIds(['a', 'b'], [{ item_id: 'a' }]), { stray: [], missing: ['b'] });
    assert.deepEqual(checkItemIds(['a'], [{ item_id: 'a' }, { item_id: 'z' }]).stray, ['z']);
});

test('a SKU keeps its price and drops the rest of the price block', () => {
    const r = skuRow({ skuId: 's', itemId: 'i', basePriceInfo: { price: 990, originalPrice: 1990, includeTax: false, priceInfo: {} }, images: ['x'] });
    assert.deepEqual(r, { skuId: 's', itemId: 'i', price: { price: 990, originalPrice: 1990, includeTax: false } });
    // the member price (分) is there when the SKU has one, and only then (item-member-price reads it back)
    const member = skuRow({ skuId: 's', basePriceInfo: { price: 990, originalPrice: 1990, includeTax: false, membershipPrice: 890 } });
    assert.deepEqual(member.price, { price: 990, originalPrice: 1990, includeTax: false, membershipPrice: 890 });
});

test('an item row keeps the shipping template id and the gross weight in grams (item-logistics reads them back)', async () => {
    const { ITEM_FIELDS, pickFields } = await import('../src/ark/items.mjs');
    const row = pickFields({ item_id: 'i', shipping_template_id: 'tpl-1', shipping_gross_weight: 350, seller_id: 'S' }, ITEM_FIELDS);
    assert.deepEqual(row, { item_id: 'i', shipping_template_id: 'tpl-1', shipping_gross_weight: 350 });
});

test('an item row keeps its main pictures (images) as the list sends them, and not the detail pictures', async () => {
    const { ITEM_FIELDS, pickFields } = await import('../src/ark/items.mjs');
    const images = [{ link: 'http://qimg.xiaohongshu.com/material_space/test-main', path: 'material_space/test-main', material_id: 'test-main', width: 1440, height: 1440, size: 311, extension: '.jpeg' }];
    const row = pickFields({ item_id: 'i', images, image_descriptions: [{ link: 'http://qimg.xiaohongshu.com/material_space/test-detail' }] }, ITEM_FIELDS);
    assert.deepEqual(row, { item_id: 'i', images });
});

// ── 订单 ──

test('order windows are whole Beijing days; the default is the page\'s six months', () => {
    assert.equal(beijingDayStart('2026-03-28'), 1774627200000, 'the page\'s own start_time for this day');
    assert.equal(beijingDayEnd('2026-09-28'), 1790611199999, 'the page\'s own end_time for this day');
    assert.deepEqual(defaultWindow(new Date('2026-09-28T04:00:00Z')), { start: '2026-03-28', end: '2026-09-28' });
    const b = orderPageBody({ now: new Date('2026-09-28T04:00:00Z') });
    assert.deepEqual(b.time_range_list, [{ time_type: 3, start_time: 1774627200000, end_time: 1790611199999 }]);
    assert.equal(orderPageBody({ start: '2026-09-01', end: '2026-09-02', timeType: 'finished' }).time_range_list[0].time_type, 8);
    assert.throws(() => orderPageBody({ start: '2026-09-05', end: '2026-09-01' }), /before/);
    assert.throws(() => orderPageBody({ timeType: 'x' }), /--time-type/);
});

test('order output never carries buyer data', () => {
    const pkg = {
        packageId: 'P', statusDesc: '已完成', actualPaid: 100, userId: 'U', expressNo: 'SF1',
        userInfo: { name: 'N', phone: '138', address: 'A', idNumber: 'ID' },
        skus: [{ skuId: 's', skuQuantity: 1, expressNo: 'SF1', image: 'x' }],
    };
    const row = orderRow(pkg);
    const text = JSON.stringify(row);
    for (const secret of ['"N"', '138', '"A"', 'ID"', 'SF1', '"U"']) assert.equal(text.includes(secret), false, secret);
    assert.deepEqual(row.skus, [{ skuId: 's', skuQuantity: 1 }]);
    const detail = orderDetail({
        package_id: 'P', user_info: { phone: '138' }, user_id: 'U', express_no: 'SF1', pay_unit_lite: { out_trade_no: 'T' },
        delivery_packages: [{ status_desc: '已签收', express_no: 'SF1' }], skus: [{ sku_id: 's' }],
    });
    const dt = JSON.stringify(detail);
    for (const secret of ['138', 'SF1', '"U"', '"T"']) assert.equal(dt.includes(secret), false, secret);
    assert.deepEqual(detail.delivery_packages, [{ status_desc: '已签收' }]);
});

// ── 数据中心 ──

test('date filters follow the bundle enum', () => {
    assert.deepEqual(dateFilter('recent_7'), { dateType: 2, dateSelectType: 'recent_7' });
    assert.deepEqual(dateFilter('recent_30'), { dateType: 3, dateSelectType: 'recent_30' });
    assert.deepEqual(dateFilter('2026-09-01..2026-09-07'), { dateType: 0, dateSelectType: 'custom', startDate: '2026-09-01', endDate: '2026-09-07' });
    assert.throws(() => dateFilter('last week'), /--date/);
});

test('block cells flatten to value and __ratio; columns come from meta', () => {
    assert.deepEqual(flattenRow({ payGmv: { value: '10', ratio: '0.2' }, nitemId: { value: 'i' }, plain: 3 }), { payGmv: '10', payGmv__ratio: '0.2', nitemId: 'i', plain: 3 });
    const b = readBlock({ blockKey: 'k', blockName: 'n', statisticsDate: '20260927', count: 1, meta: { dimensions: [{ key: 'dtm', name: '时间' }], metrics: [{ key: 'payGmv', name: '支付金额' }] }, data: [{ payGmv: { value: 1 } }] });
    assert.deepEqual(b.columns, { dtm: '时间', payGmv: '支付金额' });
    assert.deepEqual(b.rows, [{ payGmv: 1 }]);
});

test('a block missing from the answer is reported, not read as empty', () => {
    const { blocks, missing } = blocksFromAnswer([{ blockKey: 'a', data: [] }], ['a', 'b']);
    assert.equal(blocks.length, 1);
    assert.deepEqual(missing, ['b']);
});

test('the generic elements match what the pages send (the 商品排行 is a view now: test/datacenter-views.test.mjs)', () => {
    const els = elementsFromOptions({ block: ['x,y'], date: 'recent_30', filter: '{"sellerManageType":"all"}' });
    assert.deepEqual(els.map((x) => x.blockKey), ['x', 'y']);
    assert.deepEqual(els[0].filterMap, { dateType: 3, dateSelectType: 'recent_30', sellerManageType: 'all' });
    assert.throws(() => elementsFromOptions({}), /--block/);
});

test('the block catalog keeps key, name, page, first date and retention', () => {
    const rows = catalogRows({ rows: [{ blockKey: 'a', blockName: '交易', productUrl: 'pc/交易', minDtm: '20250101', lifecycle: 400, tableMeta: 'internal' }] }, '交易');
    assert.deepEqual(rows, [{ blockKey: 'a', blockName: '交易', page: 'pc/交易', minDate: '20250101', retentionDays: 400 }]);
});

// ── 乘风 计划与报表 ──

test('the campaign list body carries the required dates and columns', () => {
    const b = campaignListBody({ start: '2026-09-28', end: '2026-09-28' });
    assert.deepEqual(b.marketingTargetList, [3, 8]);
    assert.equal(b.creationType, 3);
    assert.equal(b.startTime, '2026-09-28');
    assert.ok(b.columns.length > 0);
    assert.equal(campaignListBody({ kind: 'standard', promote: 'goods', start: '2026-09-28', end: '2026-09-28' }).creationType, undefined);
    assert.equal(campaignListBody({ search: '42', start: '2026-09-28', end: '2026-09-28' }).id, 42);
    assert.throws(() => campaignListBody({}), /--start/);
    assert.throws(() => campaignListBody({ search: 'x', start: '2026-09-28', end: '2026-09-28' }), /integer/);
});

test('report bodies and answers', () => {
    const b = reportBody({ source: 'spu', start: '2026-09-21', end: '2026-09-27', pattern: 'table', sort: 'fee' });
    assert.equal(b.webModule, 'roi2_report_page');
    assert.deepEqual(b.sorts, [{ sort: 'desc', column: 'fee' }]);
    assert.throws(() => reportBody({ source: 'campaign', start: '2026-09-21', end: '2026-09-27' }), /--source/);
    const r = readReport({ totalData: '{"fee":"0.00"}', dataList: [{ dataValueJson: '{"fee":"1"}' }], dataUpdateTime: 't' });
    assert.deepEqual(r.totals, { fee: '0.00' });
    assert.deepEqual(r.rows, [{ fee: '1' }]);
});

test('status actions: bodies and the pre-send judgement', () => {
    assert.deepEqual(statusBody('pause', ['7']), { actionType: 2, campaignIds: [7] });
    assert.throws(() => statusBody('stop', ['7']), /--action/);
    assert.deepEqual(campaignState('7', [{ campaignId: 7, campaignEnable: 1 }]), { found: true, enabled: 1, stray: false });
    assert.equal(campaignState('7', [{ campaignId: 8 }]).stray, true);
    assert.deepEqual(preJudge('pause', { found: true, enabled: 0 }), { atDesired: true });
    assert.match(preJudge('pause', { found: false }).conflict, /not found/);
    assert.match(preJudge('resume', { found: true, enabled: null }).conflict, /campaignEnable/);
    assert.deepEqual(preJudge('delete', { found: true, enabled: null }), {});
});

test('status write flow: verified pause, unconfirmed delete, nothing sent for a missing campaign', async () => {
    let deletedAfter;
    const run = (action, before, after) => runWritePlan({
        targets: [{ kind: 'campaign', id: '7', request: {}, requested: desiredFor(action) }], execute: true,
        readBefore: async () => before,
        atDesired: (t, b) => Boolean(preJudge(action, b).atDesired),
        conflict: (t, b) => preJudge(action, b).conflict ?? null,
        send: async () => ({ env: { ok: true, code: 0, success: true, message: '成功' } }),
        readAfter: async () => ({ observed: observedFrom(after, action === 'delete' ? deletedAfter : undefined) }),
    });
    assert.equal((await run('pause', { found: true, enabled: 1 }, { found: true, enabled: 0 })).items[0].outcome, 'VERIFIED_SUCCESS');
    assert.equal((await run('pause', { found: true, enabled: 1 }, { found: true, enabled: 1 })).items[0].outcome, 'ACCEPTED_UNVERIFIED');
    assert.equal((await run('delete', { found: true, enabled: 1 }, { found: true, enabled: 1 })).items[0].outcome, 'ACCEPTED_UNVERIFIED');
    const missing = await run('pause', { found: false }, { found: false });
    assert.equal(missing.items[0].outcome, 'STATE_CONFLICT');
    assert.equal(missing.summary.wroteToPlatform, false);
});

test('delete needs positive evidence: gone from the default list AND listed under 已删除', async () => {
    const plan = (after, deleted) => runWritePlan({
        targets: [{ kind: 'campaign', id: '7', request: {}, requested: desiredFor('delete') }], execute: true,
        readBefore: async () => ({ found: true, enabled: 0 }),
        atDesired: () => false, conflict: () => null,
        send: async () => ({ env: { ok: true, code: 0, success: true, message: '成功' } }),
        readAfter: async () => ({ observed: observedFrom(after, deleted) }),
    });
    assert.equal((await plan({ found: false }, { found: true })).items[0].outcome, 'VERIFIED_SUCCESS');
    const absentOnly = (await plan({ found: false }, { found: false })).items[0];
    assert.equal(absentOnly.outcome, 'ACCEPTED_UNVERIFIED', 'gone from the default list is not proof of deletion');
    assert.deepEqual(absentOnly.readBack.mismatched.map((m) => m.field), ['listedAsDeleted']);
    const noSecondRead = (await plan({ found: false }, undefined)).items[0];
    assert.equal(noSecondRead.outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(noSecondRead.readBack.unverified, ['listedAsDeleted']);
    assert.deepEqual(preJudge('delete', { found: false, listedAsDeleted: true }), { atDesired: true }, 'already deleted: nothing to send');
});

test('the campaign list can be filtered by state, and refuses unknown states and reversed dates', () => {
    assert.equal(campaignListBody({ start: '2026-09-28', end: '2026-09-28', filterState: 9 }).campaignFilterState, 9);
    assert.equal('campaignFilterState' in campaignListBody({ start: '2026-09-28', end: '2026-09-28' }), false);
    assert.throws(() => campaignListBody({ start: '2026-09-28', end: '2026-09-28', filterState: 42 }), /campaignFilterState/);
    assert.throws(() => campaignListBody({ start: '2026-09-28', end: '2026-09-27' }), /before/);
    assert.throws(() => campaignListBody({ start: '2026-02-30', end: '2026-03-01' }), /real calendar day/);
});

// ── 订单参数与月末日期 ──

import { KNOWN_STATUS, ORDER_STATUS_NAMES, ORDER_TABS, orderWindow, statusCodes } from '../src/ark/orders.mjs';

test('the status table names every code of the page\'s tabs, is a subset of the page\'s 全部 list, and 31 / 997 (in that list, unnamed) are known codes', () => {
    for (const [tab, { status }] of Object.entries(ORDER_TABS)) for (const c of status) assert.ok(ORDER_STATUS_NAMES[c], `${tab} ${c}`);
    for (const c of Object.keys(ORDER_STATUS_NAMES).map(Number)) assert.ok(KNOWN_STATUS.includes(c), String(c));
    assert.deepEqual([...KNOWN_STATUS].sort((a, b) => a - b), [1, 2, 4, 5, 6, 7, 21, 26, 31, 55, 65, 71, 997, 998], 'the page\'s own 全部 list');
    assert.equal(ORDER_STATUS_NAMES[71], '已关闭', 'the row\'s own word for 71 (the page\'s 已完成 tab holds it)');
    assert.equal(ORDER_STATUS_NAMES[31], undefined);
    assert.deepEqual(statusCodes({ status: ['31', '997'] }), { codes: [31, 997], unknown: [] });
    assert.deepEqual(statusCodes({ status: ['32'] }).unknown, [32]);
});

test('status codes are integers; tabs are the page\'s own presets; unknown codes are flagged, not dropped', () => {
    assert.throws(() => statusCodes({ status: ['abc'] }), /integer/);
    assert.throws(() => statusCodes({ status: ['4.5'] }), /integer/);
    assert.deepEqual(statusCodes({ tab: 'wait-delivery' }), { codes: [4, 5], unknown: [] });
    assert.deepEqual(statusCodes({ tab: 'finished', status: ['7', '999'] }), { codes: [7, 999, 71], unknown: [999] });
    assert.throws(() => statusCodes({ tab: 'nope' }), /--tab/);
    const b = orderPageBody({ status: ['4'], start: '2026-09-01', end: '2026-09-02' });
    assert.deepEqual(b.status, [4]);
    assert.equal(b.allow_es_fallback, true, 'the page sends it');
    assert.equal(b.need_declare_info, true);
    assert.equal(b.need_declare_times, true);
});

test('month-end windows clamp like dayjs, and an end-only window counts back from the end', () => {
    assert.deepEqual(orderWindow({ now: new Date('2026-08-31T04:00:00Z') }), { start: '2026-02-28', end: '2026-08-31' });
    assert.deepEqual(orderWindow({ now: new Date('2028-08-31T04:00:00Z') }), { start: '2028-02-29', end: '2028-08-31' }, 'leap year');
    assert.deepEqual(orderWindow({ now: new Date('2026-03-31T04:00:00Z') }), { start: '2025-09-30', end: '2026-03-31' });
    assert.deepEqual(orderWindow({ end: '2026-03-01', now: new Date('2026-09-28T04:00:00Z') }), { start: '2025-09-01', end: '2026-03-01' });
    assert.deepEqual(orderWindow({ start: '2026-09-01', now: new Date('2026-09-28T04:00:00Z') }), { start: '2026-09-01', end: '2026-09-28' });
    assert.throws(() => orderWindow({ start: '2026-02-30' }), /real calendar day/);
    assert.throws(() => orderWindow({ start: '2026-04-31', end: '2026-05-01' }), /real calendar day/);
    assert.throws(() => orderWindow({ start: '2026-09-10', end: '2026-09-01' }), /before/);
});

// ── 营销 (activityark / promotionark) ──

import { activitiesBody, activityRow, couponRow, DEFAULT_ACTIVITY_TYPES } from '../src/ark/marketing.mjs';

test('the activity list body is the page\'s, with the default type list', () => {
    const b = activitiesBody({ pageNo: 2, pageSize: 5 });
    assert.equal(b.search_type, 1);
    assert.equal(b.page_no, 2);
    assert.deepEqual(b.activity_type_list, [...DEFAULT_ACTIVITY_TYPES]);
    assert.equal(b.with_sign_up, true);
    assert.deepEqual(activitiesBody({ activityTypes: [2, 7] }).activity_type_list, [2, 7]);
    assert.throws(() => activitiesBody({ searchType: 'x' }), /search-type/);
});

test('activity and coupon rows keep a whitelist; coupon amounts stay in 分', () => {
    assert.deepEqual(activityRow({ id: 'a', name: 'x', activity_type: 2, sub_activity_list: [1, 2], secret: 'no' }),
        { id: 'a', name: 'x', activity_type: 2, subActivityCount: 2 });
    const c = couponRow({ basic_info: { template_id: 't', template_name: 'n', coupon_type: 1, item_id: 'i', seller_id: 'SECRET' }, discount_info: { discount_amount_fen: 500, threshold_amount_fen: 10000, discount_type: 1 } });
    assert.equal(c.template_id, 't');
    assert.equal(c.discount_amount_fen, 500);
    assert.equal(JSON.stringify(c).includes('SECRET'), false, 'only whitelisted fields');
});
