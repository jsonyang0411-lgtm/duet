import { test } from 'node:test';
import assert from 'node:assert/strict';
import { main } from '../src/cli.mjs';
import { dateTypeFor } from '../src/commands/compass/core-index.mjs';
import { refundWindow } from '../src/commands/compass/refund.mjs';

// A transport that answers from a handler and records what was asked. All values here are made up.
function fakeTransport(handler, pageContext = {}) {
    const sent = [];
    return {
        sent,
        make: () => ({
            async request(req) {
                sent.push(req);
                const out = handler(req, sent.length);
                const text = typeof out === 'string' ? out : JSON.stringify(out);
                return { sent: true, status: 200, text, responseURL: req.url, signing: {} };
            },
            async evaluate() { return pageContext; },
            close() {},
        }),
    };
}

async function run(argv, fake) {
    const out = [];
    const err = [];
    const code = await main(argv, {
        stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) }, env: {}, makeTransport: fake?.make,
    });
    return { code, out: out.join(''), err: err.join(''), json: () => JSON.parse(out.join('')) };
}

const ad = (id, extra = {}) => ({
    id, name: `plan ${id}`, marGoal: 1, smartBidType: 0, budget: '1230000', budgetMode: 0, ecpRoi2Goal: 2,
    externalActionName: 'x', adOptType: 0, adDeliveryType: 0, adDeliveryName: '投放中', frozenReasonType: 0,
    operation: { optStatusOperation: { editable: true, code: 0, msg: '' } },
    createTime: '1790000000', modifyTime: '1790000000', ...extra,
});

/** A 千川 list-required / list-optional answer. */
function planAnswer(ads, { totalNum, goods = {}, sessionId = 'sess' } = {}) {
    const pagination = { page: 1, pageSize: 10 };
    if (totalNum !== undefined) pagination.totalNum = totalNum;
    return { data: { adInfos: ads, adStatsMap: {}, adGoodsMap: goods, moduleErrors: {}, sessionId, pagination }, status_code: 0, message: 'success' };
}

test('qianchuan uni-campaigns: one listing per view with the page body, list-optional merged by plan id', async () => {
    const fake = fakeTransport((req) => {
        const body = JSON.parse(req.body);
        if (new URL(req.url).pathname.endsWith('/list-optional')) {
            assert.equal(body.SessionID, `s${body.ListAdsModules.length}`);
            return planAnswer([ad('12', { roi2EffectiveDelivery: 2 })]);
        }
        if (body.uniPromShopView === 1 && body.smartBidType === 0) {
            const ids = body.page === 1 ? ['11', '12'] : ['13'];
            return planAnswer(ids.map((id) => ad(id, id === '13' ? { adOptType: 1, adDeliveryType: 5, adDeliveryName: '已暂停' } : {})), {
                totalNum: '3', goods: { 11: [{ id: '901', name: 'goods', promotionId: '5' }] }, sessionId: 's23',
            });
        }
        return planAnswer([], { totalNum: '0', sessionId: 's19' });
    }, { aavid: '777', gfversion: '1.0.0.1' });
    const r = await run(['qianchuan', 'uni-campaigns', '--page-size', '2', '--start', '2026-09-01', '--end', '2026-09-02'], fake);
    assert.equal(r.code, 0, r.err);
    const res = r.json();
    assert.equal(res.complete, true);
    assert.deepEqual(res.listings.map((l) => `${l.view}/${l.bid}/${l.total}`),
        ['商品自选/控成本投放/3', '商品自选/放量投放/0', '全店托管/控成本投放/0', '全店托管/放量投放/0']);
    const own = res.listings[0];
    assert.deepEqual(own.rows.map((x) => x.id), ['11', '12', '13']);
    assert.deepEqual(own.rows[0].products, [{ id: '901', name: 'goods', promotionId: '5' }]);
    assert.equal(own.rows[1].products, null, 'no goods entry is unknown, not "no goods"');
    assert.equal(own.rows[0].budgetYuan, 12.3);
    assert.deepEqual(own.rows[0].status, {
        switch: 'on', adOptType: 0, switchEditable: true, switchLockedBecause: null,
        delivery: '投放中', deliveryType: 0, deliveryTypeName: 'DeliveryOk', frozenReasonType: 0, diagnosis: null,
    });
    assert.equal(own.rows[1].status.diagnosis, '未有效投放');
    assert.equal(own.rows[2].status.switch, 'off');
    assert.equal(own.rows[2].status.deliveryTypeName, 'Disable');

    const first = fake.sent[0];
    assert.equal(new URL(first.url).pathname, '/ad/api/pmc/v1/uni-promotion/ad/list-required');
    assert.equal(new URL(first.url).searchParams.get('aavid'), '777');
    assert.equal(new URL(first.url).searchParams.get('gfversion'), '1.0.0.1');
    const body = JSON.parse(first.body);
    assert.equal(body.aavid, '777');
    assert.equal(body.mar_goal, 1);
    assert.equal(body.dataSetKey, 'product_roi2_promotion');
    assert.equal(body.start_time, '2026-09-01 00:00:00');
    assert.equal(body.needRequestOptional, true);
    assert.equal(body.Params, undefined, 'not the nested 播前 widget body');
    // Empty views ask no list-optional; the non-empty view asks it once per page.
    assert.equal(fake.sent.filter((x) => x.url.includes('/list-optional')).length, 2);
});

test('qianchuan uni-campaigns: --view/--bid narrow to one view; a failed list-optional leaves the diagnosis unknown', async () => {
    const fake = fakeTransport((req) => (new URL(req.url).pathname.endsWith('/list-optional')
        ? { status_code: 3001, message: '会话缓存信息已失效', data: {} }
        : planAnswer([ad('21', { smartBidType: 7 })], { totalNum: '1' })), { aavid: '777' });
    const r = await run(['qianchuan', 'uni-campaigns', '--view', 'shop', '--bid', 'nobid'], fake);
    assert.equal(r.code, 0, r.err);
    const [l] = r.json().listings;
    assert.equal(r.json().listings.length, 1);
    assert.deepEqual(l.request, { mar_goal: 1, uniPromShopView: 2, smartBidType: 7 });
    assert.equal(JSON.parse(fake.sent[0].body).dataSetKey, 'site_promotion_allshop_list');
    assert.equal(l.rows[0].status.diagnosis, null);
    assert.match(l.notes[0].optionalError, /status_code 3001/);

    const live = await run(['qianchuan', 'uni-campaigns', '--goal', 'live'], fakeTransport(() => { throw new Error('must not send'); }, { aavid: '777' }));
    assert.equal(live.code, 2);
    assert.match(live.err, /推直播间/);
});

test('qianchuan: no aavid in the tab and none given is a usage error before any request', async () => {
    const fake = fakeTransport(() => { throw new Error('must not send'); }, { aavid: null });
    const r = await run(['qianchuan', 'uni-campaigns'], fake);
    assert.equal(r.code, 2);
    assert.match(r.err, /no advertiser account/);
    assert.equal(fake.sent.length, 0);
});

test('qianchuan: a platform refusal is exit 1 with its own words', async () => {
    const fake = fakeTransport(() => ({ status_code: 3001, message: '会话缓存信息已失效', data: {} }), { aavid: '777' });
    const r = await run(['qianchuan', 'campaigns'], fake);
    assert.equal(r.code, 1);
    assert.match(r.err, /PLATFORM_ERROR.*status_code 3001 — 会话缓存信息已失效/);
});

test('compass core-index: a past day is read as 日 (date_type 2), rows carry units, a missing indicator is listed', async () => {
    const fake = fakeTransport(() => ({
        st: 0, msg: '',
        data: { module_data: { homepage_core_index: { compass_general_multi_index_card_value: { basic_meta: [], meta: [], data: [{
            pay_amt: { index_value: { value: { unit: 3, value: 1200 }, last_value: { unit: 3, value: 1000 }, last_period_change: { unit: 3, value: 200 }, out_period_ratio: { unit: 4, value: 0.2 } } },
            refund_order_cnt_pay_time: { index_value: { value: { unit: 6 } } },
        }] } } } },
    }));
    const r = await run(['compass', 'core-index', '--date', '2026-09-27', '--indicators', 'pay_amt,refund_order_cnt_pay_time,pay_cnt'], fake);
    assert.equal(r.code, 0, r.err);
    const q = new URL(fake.sent[0].url).searchParams;
    assert.equal(q.get('begin_date'), '2026/09/27 00:00:00');
    assert.equal(q.get('end_date'), '2026/09/27 00:00:00');
    assert.equal(q.get('date_type'), '2');
    assert.equal(q.get('index_selected'), 'pay_amt,refund_order_cnt_pay_time,pay_cnt');
    const res = r.json();
    assert.equal(res.dateTypeName, '日');
    assert.deepEqual(res.missing, ['pay_cnt']);
    assert.deepEqual(res.rows, [
        { indicator: 'pay_amt', present: true, unit: 'fen', unitCode: 3, value: 1200, lastValue: 1000, change: 200, changeRatio: 0.2 },
        { indicator: 'refund_order_cnt_pay_time', present: true, unit: 'none', unitCode: 6, value: null, lastValue: null, change: null, changeRatio: null },
        { indicator: 'pay_cnt', present: false, unit: null, unitCode: null, value: null, lastValue: null, change: null, changeRatio: null },
    ]);
});

test('compass core-index: date_type 1 only for today (it ignores the date), 20 only for yesterday', () => {
    const today = '2026-09-28';
    assert.equal(dateTypeFor('2026-09-28', undefined, today), '1');
    assert.equal(dateTypeFor('2026-09-20', undefined, today), '2');
    assert.equal(dateTypeFor('2026-09-27', '20', today), '20');
    assert.throws(() => dateTypeFor('2026-09-27', '1', today), /ignores the date/);
    assert.throws(() => dateTypeFor('2026-09-26', '20', today), /yesterday \(2026-09-27\) only/);
    assert.throws(() => dateTypeFor('2026-09-28', '2', today), /past day/);
    assert.throws(() => dateTypeFor('2026-09-29', undefined, today), /after today/);
    assert.throws(() => dateTypeFor('2026-09-20', '999', today), /not offered/);
});

test('fxg products: pages from 0 with the on-sale filter; 10008 is a login problem', async () => {
    const fake = fakeTransport((req) => {
        const page = Number(new URL(req.url).searchParams.get('page'));
        return { st: 0, code: 0, msg: '', total: 3, page, size: 2, data: page === 0 ? [{ product_id: 'a', name: 'n' }, { product_id: 'b', name: 'n' }] : [{ product_id: 'c', name: 'n' }] };
    });
    const r = await run(['fxg', 'products', '--page-size', '2'], fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(fake.sent.map((x) => new URL(x.url).searchParams.get('page')), ['0', '1']);
    assert.equal(new URL(fake.sent[0].url).searchParams.get('tab'), 'onSale');
    assert.deepEqual(r.json().rows.map((x) => x.productId), ['a', 'b', 'c']);

    const out = await run(['fxg', 'products'], fakeTransport(() => ({ code: 10008, msg: '登录信息已失效，请重新登录~' })));
    assert.equal(out.code, 77);
    assert.match(out.err, /SESSION_EXPIRED/);
});

test('fxg orders: buyer details are left out, times are Beijing time, --limit stops early', async () => {
    const order = (id) => ({
        order_id: '', shop_order_id: id, order_status: 3, order_status_info: { order_status_text: '已发货' }, create_time: 1790000000, pay_time: 0,
        pay_amount: 990, product_count: 1, user_nickname: 'SECRET', buyer_words: 'SECRET', user_id: 'SECRET',
        receiver_info: { post_receiver: 'SECRET', post_tel: 'SECRET' },
        product_item: [{ item_order_id: `${id}-1`, product_id: 'p', product_name: 'goods', sku_id: 1, sku_spec: [], pay_amount: 990, item_order_status_desc: '已发货' }],
    });
    const fake = fakeTransport(() => ({ st: 0, code: 0, msg: '', total: 50, data: [order('1'), order('2')] }));
    const r = await run(['fxg', 'orders', '--page-size', '2', '--limit', '2'], fake);
    assert.equal(r.code, 0, r.err);
    const res = r.json();
    assert.equal(fake.sent.length, 1);
    assert.equal(res.returned, 2);
    assert.equal(res.complete, false);
    // 1790000000 is 2026-09-21T14:13:20Z, 22:13:20 in Beijing.
    assert.equal(res.rows[0].createTime, '2026-09-21 22:13:20');
    assert.equal(res.rows[0].payTime, null);
    assert.deepEqual(res.rows.map((x) => x.orderId), ['1', '2']);
    assert.equal(new URL(fake.sent[0].url).searchParams.get('aid'), '4272');
    assert.doesNotMatch(r.out, /SECRET/);
});

test('buyin promotions: an empty 200 is not an empty list', async () => {
    const r = await run(['buyin', 'promotions'], fakeTransport(() => ''));
    assert.equal(r.code, 1);
    assert.match(r.err, /SCHEMA_MISMATCH.*empty 200 is how 百应 answers a request without the page signature/);
    const ok = await run(['buyin', 'promotions'], fakeTransport(() => ({ st: 0, code: 0, msg: 'success', data: [], total: 0 })));
    assert.equal(ok.code, 0);
    assert.deepEqual(ok.json().rows, []);
    assert.equal(ok.json().total, 0);
});

test('fxg stock: POST with the page body, pages from 1, SKU rows, counters from the first answer', async () => {
    const fake = fakeTransport((req) => {
        const body = JSON.parse(req.body);
        const rows = body.page === 1 ? [{ product_id: 'p1', total_stock_num: 5, skus: [{ sku_id: 's1', total_stock_num: 5, forbid_edit: false }] }, { product_id: 'p2' }] : [{ product_id: 'p3' }];
        return { code: 0, msg: 'success', data: rows, total: 3, page: body.page, size: 2, sold_out_cnt: 1, stock_alarm_cnt: 0 };
    });
    const r = await run(['fxg', 'stock', '--page-size', '2'], fake);
    assert.equal(r.code, 0, r.err);
    const first = fake.sent[0];
    assert.equal(first.method, 'POST');
    assert.equal(new URL(first.url).pathname, '/stock/manage/list');
    assert.equal(new URL(first.url).searchParams.get('_bid'), 'ffa_order');
    assert.deepEqual(JSON.parse(first.body), { page: 1, pageSize: 2, sort: 0, page_size: 2, appid: 1, _bid: 'ffa_order', aid: 4272 });
    const res = r.json();
    assert.deepEqual(res.rows.map((x) => x.productId), ['p1', 'p2', 'p3']);
    assert.deepEqual(res.rows[0].skus, [{ skuId: 's1', name: null, status: null, totalStock: 5, spotStock: null, futureStock: null, occupied: null, unoccupied: null, editable: true }]);
    assert.equal(res.rows[1].skus, null);
    assert.deepEqual(res.counters, { sold_out_cnt: 1, stock_alarm_cnt: 0 });
    assert.equal((await run(['fxg', 'stock', '--page-size', '100'], fake)).code, 2);
});

test('compass refund: the page windows end yesterday; one past day is 日', () => {
    const today = '2026-09-28';
    assert.deepEqual(refundWindow({}, today), { dateType: '21', begin: '2026-09-21', end: '2026-09-27' });
    assert.deepEqual(refundWindow({ days: '1' }, today), { dateType: '20', begin: '2026-09-27', end: '2026-09-27' });
    assert.deepEqual(refundWindow({ days: '30' }, today), { dateType: '23', begin: '2026-08-29', end: '2026-09-27' });
    assert.deepEqual(refundWindow({ date: '2026-09-20' }, today), { dateType: '2', begin: '2026-09-20', end: '2026-09-20' });
    assert.throws(() => refundWindow({ date: '2026-09-28' }, today), /past day/);
    assert.throws(() => refundWindow({ days: '14' }, today), /1, 7 or 30/);
});

test('compass refund: stage cards with units and shares, reason table paged with names', async () => {
    const card = (name, amt) => ({ compass_general_multi_index_card_value: { data: [{
        refund_stage_name: { index_value: { value: { unit: 1, value_str: name } } },
        refund_amt: { index_value: { value: { unit: 3, value: amt }, value_ratio: { unit: 4, value: 0.5 }, out_period_ratio: { unit: 4, value: -0.1 } } },
        refund_cnt: { index_value: { value: { unit: 5, value: 2 } } },
    }] } });
    const fake = fakeTransport((req) => {
        const path = new URL(req.url).pathname;
        if (path.endsWith('/analyse')) return { st: 0, msg: '', data: { module_data: { total_refund: card('全部', 200), ship_refund: { compass_general_multi_index_card_value: { data: [{ refund_amt: { index_value: { value: { unit: 6 } } } }] } } } } };
        if (path.endsWith('/code_map_name')) return { st: 0, msg: '', refund_code_map_name: { user_problem: '用户原因' } };
        return { st: 0, msg: '', data: { module_data: { refund_reason_detail_table: { compass_general_table_value: {
            data: [{ cell_info: { refund_reason: { value: { unit: 1, value_str: 'user_problem' } }, refund_amt: { index_values: { value: { unit: 3, value: 100 } } } }, children: [{}, {}] }],
            page_result: { page_no: 1, page_size: 10, total: 1 },
        } } } } };
    });
    const r = await run(['compass', 'refund', '--date', '2026-09-20'], fake);
    assert.equal(r.code, 0, r.err);
    const q = new URL(fake.sent[0].url).searchParams;
    assert.equal(q.get('date_type'), '2');
    assert.equal(q.get('begin_date'), '2026/09/20 00:00:00');
    const res = r.json();
    assert.deepEqual(res.stages[0].refund_amt, { value: 200, unit: 'fen', unitCode: 3, share: 0.5, changeRatio: -0.1 });
    assert.equal(res.stages[0].name, '全部');
    assert.equal(res.stages[1].refund_amt.unit, 'none');
    assert.deepEqual(res.missingStages, ['saling_refund', 'received_refund', 'received_return_refund', 'unknown_refund']);
    assert.equal(res.reasons.rows[0].reasonName, '用户原因');
    assert.equal(res.reasons.rows[0].subReasons, 2);
    assert.equal(res.reasons.total, 1);
});

test('site command dispatch: usage, unknown sub-command', async () => {
    const u = await run(['fxg']);
    assert.equal(u.code, 0);
    assert.match(u.out, /products, orders, stock/);
    const bad = await run(['fxg', 'nope']);
    assert.equal(bad.code, 2);
    const date = await run(['compass', 'core-index', '--date', '2026-02-30'], fakeTransport(() => ({})));
    assert.equal(date.code, 2);
});
