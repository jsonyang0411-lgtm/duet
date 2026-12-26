// 首页 (`home`), against a simulated platform shaped like the real answers of 2026-10-09 (docs/VALIDATION.md §三十二): the realtime view's cards are text numbers, its two hourly series
// are running totals (24 rows, hours not reached are a row with a dtm and nothing else), the period view carries a statistics date and a 30-day series of daily 支付金额 whatever the
// period, the todo counts are only in the titles, a shop-level advice item is keyed by the seller id. Asserted: what is sent (the page's forms; the key-data endpoints' signature is the
// page's, over HTTP they are refused with 406), the strict reading, the markers ("-" is no permission, "null" is null, neither is 0), every check, what is withheld, the refusals before
// sending, and that nothing but registered reads goes out.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HttpTransport } from '../src/http.mjs';
import { profileForPath } from '../src/sign.mjs';
import { isReadRequest } from '../src/read-guard.mjs';
import {
    CUMULATIVE_KEYS, GROUPS_BODY, METRICS, PATHS, PERIODS, TODO_TYPES, TREND_DAYS, beijingParts, compareYesterday, hourlySeries, messageChecks, metricBody, metricPath, readAdvice, readCell,
    readGroupMessages, readPeriod, readRealtime, readTodos, readUnreadCount,
} from '../src/ark/home.mjs';
import * as homeCmd from '../src/commands/home.mjs';
import { cli, fakeChrome } from './support/cli.mjs';
import { NOW, failsWith as failsWithPlatform, mismatch, ok, runWith as runWithPlatform, session, usage } from './support/http-harness.mjs';

// NOW is Beijing 2026-10-08 14:35:50: today is 10-08, hour 14; the period views end at the statistics date 2026-10-07 (yesterday)
const SELLER_ID = 'SELLER0123456789abcdef01';

// ── the simulated answers ──

const SERIES_KEYS = { seller_real_income_amt: 'money', deal_order_cnt: 'count', deal_user_num: 'count', card_click_cnt: 'count', card_click_user_num: 'count', add_cart_user_num: 'count', refund_amt: 'money', refundAmtV2: 'money' };
const fmt = (n) => n.toFixed(2);
/** Per-hour increments → the running total at each hour. */
const running = (inc) => { let s = 0; return inc.map((x) => (s += x)); };
/** 24 hourly rows: hours 0..upTo carry numbers, the rest only their dtm. `inc` is { key: [increment per hour] }. */
function hourRows(inc, upTo) {
    const cum = Object.fromEntries(Object.entries(inc).map(([k, v]) => [k, running(v)]));
    return Array.from({ length: 24 }, (_, h) => {
        const dtm = String(h).padStart(2, '0');
        if (h > upTo) return { dtm };
        return { dtm, ...Object.fromEntries(Object.keys(cum).map((k) => [k, fmt(cum[k][h] ?? cum[k][cum[k].length - 1])])), upr: '0.0', pct: 'null', payRefundRate: 'null' };
    });
}
const spread = (total, n = 24) => Array.from({ length: n }, (_, h) => (h === 3 ? total : 0));
const INC_TODAY = { seller_real_income_amt: spread(199), deal_order_cnt: spread(1), deal_user_num: spread(1), card_click_cnt: spread(5), card_click_user_num: spread(3), add_cart_user_num: spread(1), refund_amt: spread(0), refundAmtV2: spread(0) };
const INC_YESTERDAY = { seller_real_income_amt: spread(299), deal_order_cnt: spread(2), deal_user_num: spread(2), card_click_cnt: spread(32), card_click_user_num: spread(12), add_cart_user_num: spread(1), refund_amt: spread(20), refundAmtV2: spread(20) };
const last = (inc, k) => running(inc[k]).at(-1);

/** The realtime answer; cfg.today / cfg.yesterday are increments, cfg.hour the last numbered hour, cfg.over patches the view. */
function realtimeData({ today = INC_TODAY, yesterday = INC_YESTERDAY, hour = 14, hidden = false, over = {}, cards = {} } = {}) {
    const v = (k) => fmt(last(today, k));
    const view = {
        pay_gmv: { key: 'seller_real_income_amt', value: v('seller_real_income_amt') }, pay_pkg_cnt: { key: 'deal_order_cnt', value: v('deal_order_cnt') },
        channel_new_goods_uv: { key: 'card_click_user_num', value: v('card_click_user_num') }, add_to_cart_buyer_cnt: { key: 'add_cart_user_num', value: v('add_cart_user_num') },
        refund_num: { key: 'refund_amt', value: v('refund_amt') }, channel_new_goods_pv: { key: 'card_click_cnt', value: v('card_click_cnt') }, hidden,
        account_balance: { key: 'accountBalance', name: '账号余额', value: '128.50' },
        [hidden ? 'ecm_cost' : 'ark_purchase_order_gmv1d']: hidden ? { key: 'ecmCost', value: '0.00' } : { value: '0.00', key: 'ark_purchase_order_gmv_1d' },
        current: hourRows(today, hour), shop_page_pv: { key: 'shopVisitNum', value: '7.00' }, pay_buyer_cnt: { key: 'deal_user_num', value: v('deal_user_num') }, pay_rate: { key: 'upr', value: '0.0' },
        compared: hourRows(yesterday, 23), shop_page_uv: { key: 'shopVisitUserNum', value: '3.00' }, cps_pay_gmv: { key: 'cpsPayGmv', value: '0.00' }, refund_num_by_time: { key: 'refundAmtV2', value: v('refundAmtV2') },
        ...cards,
        ...over,
    };
    return { realtime_view: view };
}

const DAILY = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 151, 0, 2237, 0, 0, 798, 0, 0, 0, 0, 0, 0, 0, 0, 0, 169, 299, 0, 228, 0];     // 30 days to 2026-10-07
const dayOf = (i) => new Date(Date.parse('2026-09-08T00:00:00Z') + i * 86400000).toISOString().slice(0, 10);
const money = (n) => n.toFixed(1);
/** The period answer for 近{days}日: the card is the sum of the last `days` of the series. */
function periodData({ days = 7, daily = DAILY, countTime = '20261007', hidden = false, cards = {}, over = {} } = {}) {
    const sum = daily.slice(-days).reduce((a, b) => a + b, 0);
    return {
        home_page_metric_view: {
            count_time: countTime, hidden,
            pay_gmv: { key: 'payGmv', name: '支付金额', value: money(sum) }, pay_pkg_cnt: { key: 'payPkgCnt', name: '支付订单数', value: String(3) },
            channel_new_goods_pv: { key: 'channelNewGoodsPv', name: '商品访客数pv', value: '307' }, channel_new_goods_uv: { key: 'cardClickUserNum', name: '商品访客数', value: '115' },
            refund_num_by_time: { key: 'refundAmtV2', name: '退款金额（支付时间）', value: '213.68' }, refund_num: { key: 'refundAmt', name: '成功退款金额', value: '213.68' },
            good_avg_score: { key: 'goodAvgScore', name: '商品平均评价', value: '5.0', extra_info: {} }, account_balance: { key: 'accountBalance', name: '账号余额', value: '128.50' },
            shop_page_pv: { key: 'shopVisitNum', name: '店铺页访问次数', value: '207' }, shop_page_uv: { key: 'shopVisitUserNum', name: '店铺页访问人数', value: '41' },
            cps_pay_gmv: { key: 'cpsPayGmv', name: 'cps合约产生的支付金额', value: '0.0' },
            [hidden ? 'ecm_cost' : 'ark_purchase_order_gmv1d']: hidden ? { key: 'ecmCost', name: '广告消耗', value: '0.0' } : { key: 'arkPurchaseOrderGmv1d', name: '广告当日销售额', value: '0.0' },
            pay_buyer_cnt: { key: 'dealUserNum', name: '支付买家数', value: '3' },
            metric_trend_data: daily.map((v, i) => ({ dtm: dayOf(i), pay_gmv: v })),
            ...cards, ...over,
        },
    };
}

const TODOS = {
    to_do_list: [
        { title: '待发货：6', sub_title: '暂无异常发货的订单', sub_title_icon: '', action_link: 'https://ark.xiaohongshu.com/app-order/order/query?click_jump_from=home', action_name: '去发货', type: 'PACKAGE_SHIPMENT', app_action_link: '/thor/v2/order/list?entry=home' },
        { title: '待售后：3', sub_title: '暂无异常售后的订单', sub_title_icon: '', action_link: 'https://ark.xiaohongshu.com/app-order/aftersale/list?click_jump_from=home', action_name: '去处理', type: 'AFTER_SALE', app_action_link: '/thor/v2/order/aftersale/list' },
        { title: '违规待处理：2', sub_title: '暂无违规', sub_title_icon: '', action_link: 'https://ark.xiaohongshu.com/app-violation/violation-manage/list?source=composite', action_name: '去处理', type: 'VIOLATION' },
        { title: '店铺可售类目待确认', sub_title: '', sub_title_icon: '', action_link: 'https://ark.xiaohongshu.com/ark/brand/1/category/manage', action_name: '去确认', type: 'CATEGORY_CHECK' },
    ],
};
const ADVICE = {
    management_recommendation_list: [],
    diagnosis_advice_list: [
        { title: '推广突破经营瓶颈', sub_title: '10%同行已开启投广', pic: 'http://img.example/a', action: { name: '去推广', type: 'JUMP', link: `https://ark.xiaohongshu.com/app-ad/ad/r2/create?from=x&sellerId=${SELLER_ID}` }, biz_type: 'SHOP', biz_id: SELLER_ID, diagnosis_detail_type: 'NOTE_ADS', entrance: '千帆首页' },
        { title: '为商品发笔记', sub_title: '让有销量的商品在社区内持续分发', pic: 'http://img.example/b', pic_tag: '商品', action: { name: '去发布', type: 'JUMP', link: 'https://ark.xiaohongshu.com/app-note/note-diagnosis?itemId=ITEM6ab436a6' }, biz_type: 'ITEM', biz_id: 'ITEM6ab436a6', diagnosis_detail_type: 'POST_NOTE_FOR_PRODUCT', entrance: '千帆首页' },
        { title: '创建直播计划', sub_title: '近7天观播人数低于同行均值', pic: 'http://img.example/c', action: { name: '去创建', type: 'JUMP', link: 'https://ark.xiaohongshu.com/live_plan_detail?from=business_advice' }, biz_type: 'LIVE', diagnosis_detail_type: 'CREATE_LIVE_PLAN', entrance: '千帆首页' },
    ],
};
const msg = (id, group, status) => ({
    group_name: group, msg: {
        id, subject: `${group} subject`, abstract_content: `${group} summary`, create_time: Date.parse('2026-10-08T01:00:00Z'), read_time: Date.parse('2026-10-08T01:00:00Z'), category_id: 54, category_name: '问卷调研', status,
        information_level: 1, msg_type_code: 'hawk-ark-apply', first_category_id: 0, popup_closeable: false, category_icon: 'https://img.example/icon', body: '<p>BODY SECRET</p>', popup_content: '<img src="https://img.example/pop">',
        msg_buttons: { external_buttons: [{ text: '立即查看', link: 'https://example.invalid/survey?u=[[link_userid]]', action_type: 1 }], internal_buttons: [] },
    },
});
const GROUPS = { group_messages: [msg('M1', '平台', 0), msg('M2', '店铺', 1)] };

/** The platform: cfg.realtime / cfg.period(days) / cfg.todos / cfg.advice / cfg.groups / cfg.unread override the answers; an answer that is a function gets the request. */
function platform(cfg = {}) {
    const pick = (v, d, r) => (typeof v === 'function' ? v(r) : v ?? d);
    return (r) => {
        const key = `${r.method} ${r.pathname}`;
        if (key === `POST ${PATHS.realtime}`) {
            if (JSON.stringify(r.body) !== '{"date_type":-1}') return { code: -1, success: false, msg: '', data: null };
            return ok(pick(cfg.realtime, realtimeData(), r));
        }
        if (key === `POST ${PATHS.period}`) {
            const days = { 1: 1, 2: 7, 3: 30 }[r.body?.date_type];
            if (!days) return { code: -1, success: false, msg: '', data: null };
            return ok(typeof cfg.period === 'function' ? cfg.period(days, r) : cfg.period ?? periodData({ days }));
        }
        if (key === `GET ${PATHS.todos}`) return ok(pick(cfg.todos, TODOS, r));
        if (key === `POST ${PATHS.advice}`) return ok(pick(cfg.advice, ADVICE, r));
        if (key === `POST ${PATHS.groups}`) return ok(pick(cfg.groups, GROUPS, r));
        if (key === `GET ${PATHS.unread}`) return ok(pick(cfg.unread, { unread_msg_count: 49 }, r));
        throw new Error(`unexpected request ${key}`);
    };
}
const runWith = (opts, cfg) => runWithPlatform(homeCmd, platform, opts, cfg);
const failsWith = (opts, cfg, check) => failsWithPlatform(homeCmd, platform, opts, cfg, check);
const paths = (h) => h.seen.map((x) => `${x.method} ${x.pathname}`);

// ════════ the pure parts ════════

test('the key-data requests: 实时 asks key_metric_realtime with date_type -1, 近1/7/30日 ask key_metric with 1 / 2 / 3 (the shared date-type enum); the page\'s camelCase dateType is date_type on the wire', () => {
    assert.equal(metricPath('now'), PATHS.realtime);
    for (const p of ['1', '7', '30']) assert.equal(metricPath(p), PATHS.period);
    assert.equal(JSON.stringify(metricBody('now')), '{"date_type":-1}');
    assert.deepEqual(['1', '7', '30'].map((p) => metricBody(p)), [{ date_type: 1 }, { date_type: 2 }, { date_type: 3 }]);
    assert.deepEqual(['1', '7', '30'].map((p) => PERIODS[p].days), [1, 7, 30]);
    assert.deepEqual(GROUPS_BODY, { channel: 1 });
    assert.equal(TREND_DAYS, 30);
});

test('readCell: a number is a number; "-" is the no-permission marker and "null" the platform\'s null; no value is missing — none of them a zero; anything else is a changed shape', () => {
    assert.deepEqual(readCell('128.50', 'x'), { value: 128.5, status: 'ok' });
    assert.deepEqual(readCell('0.00', 'x'), { value: 0, status: 'ok' });
    assert.deepEqual(readCell('-', 'x'), { value: null, status: 'no_permission' });
    assert.deepEqual(readCell('null', 'x'), { value: null, status: 'null' });
    assert.deepEqual(readCell(undefined, 'x'), { value: null, status: 'missing' });
    for (const bad of ['', 'n/a', '1,000', '12abc', 12, null, true, {}]) assert.throws(() => readCell(bad, 'x'), mismatch, JSON.stringify(bad));
});

test('beijingParts: the Beijing date, hour and time of an instant (a UTC date and a Beijing date differ for eight hours of the day)', () => {
    assert.deepEqual(beijingParts(NOW), { date: '2026-10-08', hour: 14, time: '2026-10-08 14:35:50' });
    assert.deepEqual(beijingParts(new Date('2026-10-07T17:00:00Z')), { date: '2026-10-08', hour: 1, time: '2026-10-08 01:00:00' });
    assert.deepEqual(beijingParts(new Date('2026-10-07T15:59:59Z')).date, '2026-10-07');
});

test('readRealtime: the cards, the page\'s labels and definitions, the units and where they come from; every check agrees', () => {
    const r = readRealtime(realtimeData(), { now: NOW });
    assert.deepEqual(r.problems, []);
    assert.deepEqual(Object.values(r.checks).map((c) => c.agree), [true, true, true, true, true]);
    assert.equal(r.lastHour, 14);
    const gmv = r.cards.find((c) => c.field === 'pay_gmv');
    assert.deepEqual([gmv.value, gmv.status, gmv.unit, gmv.pageLabel, gmv.shownByPage, gmv.dataCenterMetric, gmv.metric], [199, 'ok', 'yuan', '支付金额', true, 'seller_real_income_amt', 'seller_real_income_amt']);
    assert.match(gmv.definition, /统计时间（订单支付时间）内，支付订单的总金额/);
    assert.match(gmv.unitSource, /page code/);
    const balance = r.cards.find((c) => c.field === 'account_balance');
    assert.deepEqual([balance.value, balance.pageLabel, balance.unit, balance.name], [128.5, '可提现余额', 'yuan', '账号余额']);
    assert.equal(balance.definition, '已结算收入-冻结金额-提现中金额');
    // the page prints 支付买家数 on the realtime switch, not 商品平均评价; a field it does not print has no label and an inferred unit
    assert.equal(r.cards.find((c) => c.field === 'pay_buyer_cnt').shownByPage, true);
    const uv = r.cards.find((c) => c.field === 'channel_new_goods_uv');
    assert.deepEqual([uv.shownByPage, uv.pageLabel, uv.unit, uv.definition], [false, null, 'people', null]);
    assert.match(uv.unitSource, /inferred/);
    const rate = r.cards.find((c) => c.field === 'pay_rate');
    assert.deepEqual([rate.unit, rate.value], [null, 0], 'the unit of a rate is not stated');
    // of the two ad cards the page prints the one that is not hidden
    assert.equal(r.cards.find((c) => c.field === 'ark_purchase_order_gmv1d').shownByPage, true);
    assert.equal(r.cards.some((c) => c.field === 'ecm_cost'), false);
});

test('readRealtime: a hidden answer carries 广告消耗 instead, and that is the one the page prints', () => {
    const r = readRealtime(realtimeData({ hidden: true }), { now: NOW });
    assert.equal(r.hidden, true);
    assert.equal(r.cards.find((c) => c.field === 'ecm_cost').shownByPage, true);
    assert.equal(r.cards.some((c) => c.field === 'ark_purchase_order_gmv1d'), false);
    assert.throws(() => readRealtime(realtimeData({ hidden: true, over: { ecm_cost: undefined } }), { now: NOW }), mismatch, 'the card the page needs is missing');
});

test('readRealtime: the series are running totals — a card is the latest hour, a total never goes down, hours not reached hold nothing, yesterday is a full day', () => {
    const r = readRealtime(realtimeData(), { now: NOW });
    assert.equal(r.checks.cardsAreLatestHour.compared >= 8, true);
    assert.equal(r.current.rows.filter((x) => x.numbered).length, 15);
    assert.deepEqual(r.current.rows[20], { hour: '20', numbered: false, values: {} });
    const h = hourlySeries(r.current);
    assert.equal(h.hours.length, 15);
    assert.deepEqual(h.series.card_click_cnt.slice(0, 4), [0, 0, 0, 5]);
    assert.equal(h.series.card_click_cnt.at(-1), 5);
    assert.equal(hourlySeries(r.compared).hours.length, 24);
    // a card that is not the latest hour's number
    const wrong = realtimeData({ cards: { channel_new_goods_pv: { key: 'card_click_cnt', value: '6.00' } } });
    const w = readRealtime(wrong, { now: NOW });
    assert.equal(w.checks.cardsAreLatestHour.agree, false);
    assert.match(w.problems.join(), /channel_new_goods_pv 6 ≠ 5/);
    // a running total that goes down
    const down = realtimeData();
    down.realtime_view.current[8].card_click_cnt = '1.00';
    const d = readRealtime(down, { now: NOW });
    assert.equal(d.checks.seriesNeverDecrease.agree, false);
    assert.match(d.problems.join(), /today card_click_cnt at 09: 5 > 1|today card_click_cnt at 09: 1\.|a running total goes down/);
});

test('readRealtime: a series with a hole, one that stops long before now, or a yesterday that is not a full day is reported', () => {
    const hole = realtimeData();
    hole.realtime_view.current[7] = { dtm: '07' };
    assert.equal(readRealtime(hole, { now: NOW }).checks.todaySeriesIsOneRun.agree, false);
    const stale = realtimeData({ hour: 9 });
    const s = readRealtime(stale, { now: NOW });
    assert.equal(s.checks.todaySeriesReachesNow.agree, false);
    assert.deepEqual([s.checks.todaySeriesReachesNow.lastHour, s.checks.todaySeriesReachesNow.nowHour], [9, 14]);
    assert.equal(readRealtime(realtimeData({ hour: 13 }), { now: NOW }).checks.todaySeriesReachesNow.agree, true, 'one hour behind is the platform\'s hour turning a little late: reported, not a problem');
    assert.equal(readRealtime(realtimeData({ hour: 13 }), { now: NOW }).checks.todaySeriesReachesNow.behindHours, 1);
    const cut = realtimeData();
    cut.realtime_view.compared[22] = { dtm: '22' };
    cut.realtime_view.compared[23] = { dtm: '23' };
    assert.equal(readRealtime(cut, { now: NOW }).checks.yesterdaySeriesIsFullDay.agree, false);
    // just after midnight nothing is numbered yet: that is a day that has not produced a number, not a stale one
    const midnight = readRealtime(realtimeData({ hour: -1 }), { now: new Date('2026-10-07T16:20:00Z') });
    assert.equal(midnight.lastHour, null);
    assert.equal(midnight.checks.todaySeriesReachesNow.agree, true);
});

test('readRealtime: a changed shape is refused — no realtime_view, hidden not a boolean, not 24 rows, a wrong hour label, a missing page card, a non-numeric card', () => {
    const bad = (mutate) => { const d = realtimeData(); mutate(d.realtime_view); return d; };
    assert.throws(() => readRealtime({}, { now: NOW }), mismatch);
    assert.throws(() => readRealtime({ realtime_view: [] }, { now: NOW }), mismatch);
    assert.throws(() => readRealtime(bad((v) => { v.hidden = 'false'; }), { now: NOW }), mismatch);
    assert.throws(() => readRealtime(bad((v) => { v.current = v.current.slice(0, 23); }), { now: NOW }), mismatch);
    assert.throws(() => readRealtime(bad((v) => { v.compared[5].dtm = '06'; }), { now: NOW }), mismatch);
    assert.throws(() => readRealtime(bad((v) => { delete v.pay_gmv; }), { now: NOW }), mismatch);
    assert.throws(() => readRealtime(bad((v) => { delete v.pay_buyer_cnt; }), { now: NOW }), mismatch);
    assert.throws(() => readRealtime(bad((v) => { v.pay_gmv.value = 'lots'; }), { now: NOW }), mismatch);
    assert.throws(() => readRealtime(bad((v) => { v.pay_gmv.key = ''; }), { now: NOW }), mismatch);
    assert.throws(() => readRealtime(bad((v) => { v.current[3].card_click_cnt = 5; }), { now: NOW }), mismatch, 'a number where a text is sent');
});

test('readRealtime: the markers keep their meaning — "-" is no permission (not 0), "null" is null, an unknown card is kept and named', () => {
    const d = realtimeData({ cards: { cps_pay_gmv: { key: 'cpsPayGmv', value: '-' }, shop_page_pv: { key: 'shopVisitNum', value: 'null' }, brand_new_card: { key: 'brandNew', value: '4' } } });
    const r = readRealtime(d, { now: NOW });
    const c = (f) => r.cards.find((x) => x.field === f);
    assert.deepEqual([c('cps_pay_gmv').value, c('cps_pay_gmv').status], [null, 'no_permission']);
    assert.deepEqual([c('shop_page_pv').value, c('shop_page_pv').status], [null, 'null']);
    assert.deepEqual([c('brand_new_card').value, c('brand_new_card').pageLabel, c('brand_new_card').unit, c('brand_new_card').shownByPage], [4, null, null, false]);
    assert.match(c('brand_new_card').unitSource, /not seen/);
    assert.deepEqual(r.problems, []);
});

test('readPeriod: the statistics date, the 30-day series and the card as the sum of its last N days — for 1, 7 and 30', () => {
    for (const [p, days] of [['1', 1], ['7', 7], ['30', 30]]) {
        const r = readPeriod(periodData({ days }), { period: p, now: NOW });
        assert.deepEqual(r.problems, [], p);
        assert.equal(r.statisticsDate, '2026-10-07');
        assert.deepEqual(r.window, { from: days === 1 ? '2026-10-07' : days === 7 ? '2026-10-01' : '2026-09-08', to: '2026-10-07' });
        assert.equal(r.trend.length, 30);
        assert.deepEqual([r.trend[0].date, r.trend[29].date], ['2026-09-08', '2026-10-07']);
        assert.equal(r.checks.statisticsDate.isYesterday, true);
        assert.equal(r.checks.cardIsSumOfLastDays.agree, true);
        assert.equal(r.checks.cardIsSumOfLastDays.days, days);
    }
    const r7 = readPeriod(periodData({ days: 7 }), { period: '7', now: NOW });
    assert.equal(r7.cards.find((c) => c.field === 'pay_gmv').value, 696);
    assert.equal(r7.cards.find((c) => c.field === 'pay_buyer_cnt').shownByPage, false, 'the page prints 支付买家数 on the realtime switch only');
    assert.equal(r7.cards.find((c) => c.field === 'good_avg_score').shownByPage, true);
});

test('readPeriod: a card that disagrees with its series, a series that is not 30 consecutive days to the date, a bad date — all reported or refused', () => {
    const off = periodData({ days: 7, cards: { pay_gmv: { key: 'payGmv', name: '支付金额', value: '697.0' } } });
    const o = readPeriod(off, { period: '7', now: NOW });
    assert.equal(o.checks.cardIsSumOfLastDays.agree, false);
    assert.match(o.problems.join(), /支付金额 of 近7日 is 697, the last 7 day\(s\) of the daily series add up to 696/);
    // a 7-day card checked against a 30-day sum is a different number: the check follows the period asked
    assert.equal(readPeriod(periodData({ days: 30 }), { period: '7', now: NOW }).checks.cardIsSumOfLastDays.agree, false);
    const gap = periodData({ days: 7 });
    gap.home_page_metric_view.metric_trend_data.splice(10, 1);
    const g = readPeriod(gap, { period: '7', now: NOW });
    assert.equal(g.checks.trendIsThirtyDaysToStatisticsDate.agree, false);
    assert.equal('cardIsSumOfLastDays' in g.checks, false, 'a series that is not the days it claims proves nothing about the card');
    const late = readPeriod(periodData({ days: 1, countTime: '20261006' }), { period: '1', now: NOW });
    assert.equal(late.checks.statisticsDate.isYesterday, false, 'the platform\'s own date is reported even when it is not yesterday');
    for (const countTime of ['2026-10-07', '202610', 20261007, undefined]) assert.throws(() => readPeriod(periodData({ over: { count_time: countTime } }), { period: '7', now: NOW }), mismatch, String(countTime));
    assert.throws(() => readPeriod(periodData({ over: { metric_trend_data: 'x' } }), { period: '7', now: NOW }), mismatch);
    assert.throws(() => readPeriod(periodData({ over: { metric_trend_data: [{ dtm: '2026-10-07', pay_gmv: '5' }] } }), { period: '7', now: NOW }), mismatch);
    assert.throws(() => readPeriod(periodData({ over: { metric_trend_data: [{ dtm: '2026-10-07', pay_gmv: -1 }] } }), { period: '7', now: NOW }), mismatch);
    assert.throws(() => readPeriod({}, { period: '7', now: NOW }), mismatch);
    assert.throws(() => readPeriod(periodData({ cards: { good_avg_score: undefined } }), { period: '7', now: NOW }), mismatch, 'the page card is missing');
    assert.throws(() => readPeriod(periodData({}), { period: 'now', now: NOW }), usage);
});

test('readPeriod: a card with no value (商品平均评价 on a day with no review) is missing, never 0; "-" is no permission', () => {
    const d = periodData({ days: 1, cards: { good_avg_score: { key: 'goodAvgScore', name: '商品平均评价', extra_info: {} }, cps_pay_gmv: { key: 'cpsPayGmv', name: 'x', value: '-' } } });
    const r = readPeriod(d, { period: '1', now: NOW });
    const score = r.cards.find((c) => c.field === 'good_avg_score');
    assert.deepEqual([score.value, score.status, score.unit], [null, 'missing', 'score']);
    assert.deepEqual([r.cards.find((c) => c.field === 'cps_pay_gmv').value, r.cards.find((c) => c.field === 'cps_pay_gmv').status], [null, 'no_permission']);
    assert.deepEqual(r.problems, []);
});

test('compareYesterday: the realtime view\'s yesterday is the 近1日 view of the same day, field by field; a disagreement is said, with both numbers', () => {
    const rt = readRealtime(realtimeData(), { now: NOW });
    const one = (over = {}) => readPeriod(periodData({ days: 1, countTime: '20261007', cards: {
        pay_gmv: { key: 'payGmv', name: '支付金额', value: '299.0' }, pay_pkg_cnt: { key: 'payPkgCnt', name: 'x', value: '2' }, pay_buyer_cnt: { key: 'dealUserNum', name: 'x', value: '2' },
        channel_new_goods_pv: { key: 'channelNewGoodsPv', name: 'x', value: '32' }, channel_new_goods_uv: { key: 'cardClickUserNum', name: 'x', value: '12' },
        refund_num_by_time: { key: 'refundAmtV2', name: 'x', value: '20.0' }, refund_num: { key: 'refundAmt', name: 'x', value: '20.0' }, add_to_cart_buyer_cnt: { key: 'addCartUserNum', name: 'x', value: '1' }, ...over,
    }, over: { metric_trend_data: DAILY.slice(0, 29).concat([299]).map((v, i) => ({ dtm: dayOf(i), pay_gmv: v })) } }), { period: '1', now: NOW });
    const c = compareYesterday(rt, one());
    assert.deepEqual([c.compared, c.agree, c.problems], [8, 8, []]);
    const bad = compareYesterday(rt, one({ channel_new_goods_uv: { key: 'cardClickUserNum', name: 'x', value: '13' } }));
    assert.equal(bad.agree, 7);
    assert.match(bad.problems[0], /channel_new_goods_uv: the realtime view's yesterday is 12, the 近1日 view says 13/);
    const cut = realtimeData();
    cut.realtime_view.compared[23] = { dtm: '23' };
    assert.equal(compareYesterday(readRealtime(cut, { now: NOW }), one()), null, 'yesterday is not a full day: nothing to compare');
});

test('readTodos: the count is only in the title; a card with no count has none; an unknown type is kept and said to be unknown; the app links are withheld', () => {
    const r = readTodos(TODOS);
    assert.deepEqual(r.items.map((t) => [t.type, t.label, t.count, t.known]), [['PACKAGE_SHIPMENT', '待发货', 6, true], ['AFTER_SALE', '待售后', 3, true], ['VIOLATION', '违规待处理', 2, true], ['CATEGORY_CHECK', '店铺可售类目待确认', null, true]]);
    assert.equal(r.items[0].countFrom, 'the title text');
    assert.equal(r.items[3].countFrom, null);
    assert.match(r.items[0].sameAs, /orders --tab wait-delivery/);
    assert.match(r.items[1].sameAs, /aftersales/);
    assert.equal('sameAs' in r.items[2], false, 'only the correspondences that were held to the page they lead to');
    assert.deepEqual(r.items[0].action, { name: '去发货', link: 'https://ark.xiaohongshu.com/app-order/order/query?click_jump_from=home' });
    assert.equal(r.items[0].subTitle, '暂无异常发货的订单');
    assert.equal(r.items[3].subTitle, null);
    assert.deepEqual(r.withheld, ['app_action_link', 'sub_title_icon']);
    assert.equal(JSON.stringify(r).includes('/thor/'), false);
    const odd = readTodos({ to_do_list: [{ title: '新任务：3', type: 'BRAND_NEW' }, { title: '待发货:2', type: 'PACKAGE_SHIPMENT' }, { title: '待发货：二', type: 'PACKAGE_SHIPMENT' }, { title: '待发货：约8', type: 'PACKAGE_SHIPMENT' }] });
    assert.deepEqual(odd.items.map((t) => [t.count, t.known]), [[3, false], [null, true], [null, true], [null, true]], 'only "label：digits" with the full-width colon the page splits on is a count');
    assert.equal(odd.items[0].means, null);
    assert.deepEqual(readTodos({ to_do_list: [] }).items, [], 'a present empty list is no todo');
    for (const bad of [{}, { to_do_list: null }, { to_do_list: {} }, null, { to_do_list: [null] }, { to_do_list: [{ type: 'X' }] }, { to_do_list: [{ title: 'x' }] }, { to_do_list: [{ title: '', type: 'X' }] }]) assert.throws(() => readTodos(bad), mismatch, JSON.stringify(bad));
    assert.deepEqual(Object.keys(TODO_TYPES).sort(), ['AFTER_SALE', 'CATEGORY_CHECK', 'NEW_MERCHANT_TODO', 'PACKAGE_SHIPMENT', 'PROMOTION_RECOMMEND', 'VIOLATION']);
});

test('readAdvice: both lists in the page\'s order (diagnosis first), the shop-level id never returned — not as a field and not left in a link — an item\'s id kept, images withheld', () => {
    const r = readAdvice(ADVICE);
    assert.deepEqual(r.items.map((a) => [a.list, a.title, a.bizType, a.type]), [['diagnosis', '推广突破经营瓶颈', 'SHOP', 'NOTE_ADS'], ['diagnosis', '为商品发笔记', 'ITEM', 'POST_NOTE_FOR_PRODUCT'], ['diagnosis', '创建直播计划', 'LIVE', 'CREATE_LIVE_PLAN']]);
    assert.deepEqual(r.counts, { diagnosis: 3, management: 0 });
    assert.equal(r.items[1].itemId, 'ITEM6ab436a6');
    assert.equal(r.items[1].tag, '商品');
    assert.equal('itemId' in r.items[0], false);
    assert.equal(JSON.stringify(r).includes(SELLER_ID), false, 'the seller id is nowhere in the reading');
    assert.match(r.items[0].action.link, /sellerId=<id withheld>/);
    assert.equal(r.items[1].action.link, 'https://ark.xiaohongshu.com/app-note/note-diagnosis?itemId=ITEM6ab436a6', 'an item id in a link is the item\'s');
    assert.equal(JSON.stringify(r).includes('img.example'), false, 'the images are withheld');
    // the management list has never held a row in this account: it is read as the page renders it, after the diagnosis one
    const both = readAdvice({ diagnosis_advice_list: [], management_recommendation_list: [{ title: 'M', sub_title: 's', action: { name: 'go', type: 'REPLACE', link: 'https://x.example/m' }, biz_type: 'SHOP', biz_id: SELLER_ID }] });
    assert.deepEqual(both.items.map((a) => [a.list, a.action.type]), [['management', 'REPLACE']]);
    assert.equal(JSON.stringify(both).includes(SELLER_ID), false);
    // an id seen on one item is removed from the links of every item
    const cross = readAdvice({ diagnosis_advice_list: [{ title: 'A', action: { name: 'a', type: 'JUMP', link: `https://x.example/?s=${SELLER_ID}` } }, { title: 'B', biz_type: 'SHOP', biz_id: SELLER_ID }], management_recommendation_list: [] });
    assert.equal(JSON.stringify(cross).includes(SELLER_ID), false);
    for (const bad of [{}, { diagnosis_advice_list: [], management_recommendation_list: null }, { diagnosis_advice_list: {}, management_recommendation_list: [] }, { diagnosis_advice_list: [null], management_recommendation_list: [] }, { diagnosis_advice_list: [{ sub_title: 'x' }], management_recommendation_list: [] }, null]) {
        assert.throws(() => readAdvice(bad), mismatch, JSON.stringify(bad));
    }
});

test('readGroupMessages: the latest message of each group, unread as the page counts it (status 0), the body and popup withheld; a changed shape is refused', () => {
    const r = readGroupMessages(GROUPS);
    assert.deepEqual(r.groups.map((g) => [g.group, g.id, g.unread, g.status, g.category.name]), [['平台', 'M1', true, 0, '问卷调研'], ['店铺', 'M2', false, 1, '问卷调研']]);
    assert.equal(r.unread, 1);
    assert.equal(r.groups[0].createdAt, '2026-10-08 09:00:00', 'Beijing time');
    assert.deepEqual(r.groups[0].buttons, [{ text: '立即查看', link: 'https://example.invalid/survey?u=[[link_userid]]', internal: false }]);
    assert.equal(r.groups[0].summary, '平台 summary');
    assert.equal(JSON.stringify(r).includes('BODY SECRET'), false);
    assert.equal(JSON.stringify(r).includes('img.example'), false);
    assert.deepEqual(r.withheld, ['body', 'popup_content', 'category_icon']);
    assert.deepEqual(readGroupMessages({ group_messages: [] }).groups, [], 'a present empty list is no message');
    const m = (patch) => ({ group_messages: [{ ...GROUPS.group_messages[0], msg: { ...GROUPS.group_messages[0].msg, ...patch } }] });
    for (const bad of [{}, { group_messages: null }, { group_messages: [null] }, { group_messages: [{ group_name: 'x' }] }, m({ id: undefined }), m({ subject: '' }), m({ create_time: '2026' }), m({ status: 2 }), m({ status: '0' })]) {
        assert.throws(() => readGroupMessages(bad), mismatch, JSON.stringify(bad).slice(0, 80));
    }
});

test('readUnreadCount and messageChecks: a count is a whole number; the messages shown cannot be more unread than the platform\'s own count', () => {
    assert.equal(readUnreadCount({ unread_msg_count: 49 }), 49);
    assert.equal(readUnreadCount({ unread_msg_count: 0 }), 0);
    for (const bad of [{}, { unread_msg_count: '49' }, { unread_msg_count: -1 }, { unread_msg_count: 1.5 }, null]) assert.throws(() => readUnreadCount(bad), mismatch, JSON.stringify(bad));
    const messages = readGroupMessages(GROUPS);
    assert.deepEqual(messageChecks({ messages, unread: 49 }), { checks: { unreadWithinCount: { agree: true, shownUnread: 1, platformUnread: 49 } }, problems: [] });
    const bad = messageChecks({ messages, unread: 0 });
    assert.equal(bad.checks.unreadWithinCount.agree, false);
    assert.match(bad.problems[0], /1 unread message\(s\) are shown but the platform's unread count is 0/);
    assert.deepEqual(messageChecks({ messages: null, unread: 3 }), { checks: {}, problems: [] });
});

test('METRICS: every page card has its label, definition and unit source; a unit of a field the page does not print is an inference, said so', () => {
    for (const f of ['pay_gmv', 'pay_pkg_cnt', 'channel_new_goods_pv', 'refund_num_by_time', 'pay_buyer_cnt', 'good_avg_score', 'account_balance', 'shop_page_pv', 'cps_pay_gmv', 'ecm_cost', 'ark_purchase_order_gmv1d']) {
        assert.ok(METRICS[f].label && METRICS[f].definition && METRICS[f].unitSource, f);
    }
    for (const f of ['channel_new_goods_uv', 'add_to_cart_buyer_cnt', 'refund_num', 'shop_page_uv', 'total_access_uv', 'new_seller_deal_order_uv7d']) assert.match(METRICS[f].unitSource, /inferred/, f);
    for (const f of ['pay_rate', 'activity_goods_ratio']) assert.equal(METRICS[f].unit, null, f);
    assert.deepEqual(CUMULATIVE_KEYS.length, 8);
});

// counter-examples for the mutants the first pass did not catch

test('the ad cards: the page prints 广告支付金额 when the answer is not hidden and 广告消耗 when it is, whichever of the two the answer carries', () => {
    const both = (hidden) => readRealtime(realtimeData({ hidden, over: { ecm_cost: { key: 'ecmCost', value: '0.00' }, ark_purchase_order_gmv1d: { key: 'ark_purchase_order_gmv_1d', value: '0.00' } } }), { now: NOW });
    const shown = (r) => r.cards.filter((c) => c.shownByPage && /广告/.test(c.pageLabel ?? '')).map((c) => c.field);
    assert.deepEqual(shown(both(false)), ['ark_purchase_order_gmv1d']);
    assert.deepEqual(shown(both(true)), ['ecm_cost']);
});

test('a card the platform marks no-permission is not compared with its series, and says nothing against it', () => {
    const d = realtimeData({ cards: { pay_gmv: { key: 'seller_real_income_amt', value: '-' } } });
    const r = readRealtime(d, { now: NOW });
    assert.deepEqual(r.problems, []);
    const full = readRealtime(realtimeData(), { now: NOW }).checks.cardsAreLatestHour.compared;
    assert.equal(r.checks.cardsAreLatestHour.compared, full - 1, 'one card fewer was compared');
    assert.deepEqual([r.cards.find((c) => c.field === 'pay_gmv').value, r.cards.find((c) => c.field === 'pay_gmv').status], [null, 'no_permission']);
});

test('the daily series must be 30 days: one day short is not enough even when the days it has are consecutive and end at the date', () => {
    const d = periodData({ days: 7 });
    d.home_page_metric_view.metric_trend_data.shift();
    const r = readPeriod(d, { period: '7', now: NOW });
    assert.equal(r.checks.trendIsThirtyDaysToStatisticsDate.agree, false);
    assert.match(r.problems[0], /29 rows/);
    const shortAtEnd = periodData({ days: 7 });
    shortAtEnd.home_page_metric_view.metric_trend_data.pop();
    const e = readPeriod(shortAtEnd, { period: '7', now: NOW });
    assert.equal(e.checks.trendIsThirtyDaysToStatisticsDate.agree, false, 'consecutive days that stop the day before the statistics date');
    assert.match(e.problems[0], /29 rows/);
    const longer = periodData({ days: 7 });
    longer.home_page_metric_view.metric_trend_data.unshift({ dtm: '2026-09-07', pay_gmv: 0 });
    assert.equal(readPeriod(longer, { period: '7', now: NOW }).checks.trendIsThirtyDaysToStatisticsDate.agree, false);
});

test('the sum of the daily series is taken in fen: amounts with cents add up exactly (0.1 + 0.2 + 0.3 is 0.6)', () => {
    const daily = Array(27).fill(0).concat([0.1, 0.2, 0.3]);
    const r = readPeriod(periodData({ days: 7, daily, cards: { pay_gmv: { key: 'payGmv', name: '支付金额', value: '0.6' } } }), { period: '7', now: NOW });
    assert.equal(r.checks.cardIsSumOfLastDays.agree, true, 'floating point would make this 60.00000000000001 fen');
    assert.equal(r.checks.cardIsSumOfLastDays.series, 0.6);
});

test('yesterday\'s last hour is hour 23: sales late in the evening are in the whole day (the 近1日 view), and the comparison reads the right row', () => {
    const late = { ...INC_YESTERDAY, seller_real_income_amt: Array.from({ length: 24 }, (_, h) => (h === 3 ? 100 : h === 23 ? 199 : 0)) };
    const rt = readRealtime(realtimeData({ yesterday: late }), { now: NOW });
    const one = readPeriod(periodData({ days: 1, countTime: '20261007', cards: { pay_gmv: { key: 'payGmv', name: 'x', value: '299.0' } }, over: { metric_trend_data: DAILY.slice(0, 29).concat([299]).map((v, i) => ({ dtm: dayOf(i), pay_gmv: v })) } }), { period: '1', now: NOW });
    const c = compareYesterday(rt, one);
    assert.equal(c.rows.find((x) => x.field === 'pay_gmv').realtimeYesterday, 299);
    assert.equal(c.rows.find((x) => x.field === 'pay_gmv').agree, true);
});

test('the advice lists keep the page\'s order when both hold items: diagnosis first, then management', () => {
    const r = readAdvice({ diagnosis_advice_list: [{ title: 'D1' }, { title: 'D2' }], management_recommendation_list: [{ title: 'M1' }] });
    assert.deepEqual(r.items.map((a) => [a.list, a.title]), [['diagnosis', 'D1'], ['diagnosis', 'D2'], ['management', 'M1']]);
    assert.deepEqual(r.counts, { diagnosis: 2, management: 1 });
});

test('--check-yesterday: the 近1日 view is itself checked, and what is wrong with it is reported', async () => {
    const inconsistent = (days) => periodData({ days, countTime: '20261007', cards: {
        pay_gmv: { key: 'payGmv', name: 'x', value: '298.0' }, pay_pkg_cnt: { key: 'payPkgCnt', name: 'x', value: '2' }, pay_buyer_cnt: { key: 'dealUserNum', name: 'x', value: '2' },
        channel_new_goods_pv: { key: 'channelNewGoodsPv', name: 'x', value: '32' }, channel_new_goods_uv: { key: 'cardClickUserNum', name: 'x', value: '12' }, refund_num_by_time: { key: 'refundAmtV2', name: 'x', value: '20.0' },
        refund_num: { key: 'refundAmt', name: 'x', value: '20.0' }, add_to_cart_buyer_cnt: { key: 'addCartUserNum', name: 'x', value: '1' },
    }, over: { metric_trend_data: DAILY.slice(0, 29).concat([299]).map((v, i) => ({ dtm: dayOf(i), pay_gmv: v })) } });
    const { r } = await runWith({ view: 'metrics', 'check-yesterday': true }, { period: inconsistent });
    assert.equal(r.complete, false);
    assert.ok(r.problems.some((p) => /支付金额 of 近1日 is 298, the last 1 day\(s\) of the daily series add up to 299/.test(p)), r.problems.join('; '));
});

// ════════ the command ════════

test('home: the page\'s requests in the page\'s order — key data, todos, advice, group messages, unread count — all read, none with a body they do not need; the numbers are the page\'s', async () => {
    const { out, h, r } = await runWith({}, {});
    assert.deepEqual(paths(h), [`POST ${PATHS.realtime}`, `GET ${PATHS.todos}`, `POST ${PATHS.advice}`, `POST ${PATHS.groups}`, `GET ${PATHS.unread}`]);
    assert.equal(h.seen[0].rawBody, '{"date_type":-1}');
    assert.deepEqual(h.seen[1].query, { end_type: 'pc' });
    assert.equal(h.seen[1].rawBody, null);
    assert.equal(h.seen[2].rawBody, null, 'the advice query has no body');
    assert.equal(h.seen[3].rawBody, '{"channel":1}');
    for (const s of h.seen) assert.equal(s.headers['x-s'], undefined, 'systemark is XYS: this process sends it unsigned (x3 is the page\'s)');
    assert.equal(r.view, 'all');
    assert.deepEqual([r.metrics.period, r.metrics.label, r.metrics.dateType, r.metrics.asOf, r.metrics.date, r.metrics.lastHour], ['now', '实时', -1, '2026-10-08 14:35:50', '2026-10-08', 14]);
    assert.equal(r.metrics.cards.find((c) => c.field === 'pay_gmv').value, 199);
    assert.equal('series' in r.metrics, false, 'the series only with --trend');
    assert.deepEqual(r.todos.items.map((t) => t.count), [6, 3, 2, null]);
    assert.equal(r.advice.items.length, 3);
    assert.deepEqual([r.messages.shownUnread, r.messages.platformUnread, r.messages.checks.unreadWithinCount.agree], [1, 49, true]);
    assert.deepEqual([r.problems, r.complete], [[], true]);
    assert.match(r.units.money, /yuan/);
    assert.equal(out.sensitive, false);
    const text = JSON.stringify(out);
    for (const secret of [SELLER_ID, 'BODY SECRET', 'img.example', '/thor/']) assert.equal(text.includes(secret), false, secret);
});

test('home --period 1 / 7 / 30: key_metric with date_type 1 / 2 / 3, the statistics date and window the platform names, the 30 daily values only with --trend', async () => {
    for (const [p, dateType, days] of [['1', 1, 1], ['7', 2, 7], ['30', 3, 30]]) {
        const { h, r } = await runWith({ view: 'metrics', period: p }, {});
        assert.deepEqual(paths(h), [`POST ${PATHS.period}`], p);
        assert.equal(h.seen[0].rawBody, `{"date_type":${dateType}}`);
        assert.deepEqual([r.metrics.period, r.metrics.label, r.metrics.statisticsDate], [p, `近${days}日`, '2026-10-07']);
        assert.deepEqual(r.metrics.window, { from: days === 1 ? '2026-10-07' : days === 7 ? '2026-10-01' : '2026-09-08', to: '2026-10-07', timezone: 'Asia/Shanghai' });
        assert.equal(r.metrics.checks.cardIsSumOfLastDays.agree, true);
        assert.equal('series' in r.metrics, false);
        assert.equal(r.complete, true);
        assert.equal('todos' in r, false);
    }
    const t = await runWith({ view: 'metrics', period: '7', trend: true }, {});
    assert.equal(t.r.metrics.series.dailyPayGmv.length, 30);
    assert.deepEqual(t.r.metrics.series.dailyPayGmv[12], { date: '2026-09-20', payGmv: 2237 });
});

test('home --trend (realtime): today\'s and yesterday\'s hourly running totals as columns, only the hours that carry numbers', async () => {
    const { r } = await runWith({ view: 'metrics', trend: true }, {});
    const { today, yesterday } = r.metrics.series;
    assert.equal(today.hours.length, 15);
    assert.deepEqual([today.hours[0], today.hours.at(-1)], ['00', '14']);
    assert.equal(yesterday.hours.length, 24);
    assert.deepEqual(today.series.seller_real_income_amt.slice(0, 5), [0, 0, 0, 199, 199]);
    assert.equal(yesterday.series.card_click_cnt.at(-1), 32);
    assert.equal(today.series.pct.every((v) => v === null), true, '"null" cells stay null');
});

test('home --check-yesterday: one more request (近1日), the realtime view\'s yesterday held to it; a disagreement is a problem', async () => {
    const one = (days, over = {}) => periodData({ days, countTime: '20261007', cards: {
        pay_gmv: { key: 'payGmv', name: 'x', value: '299.0' }, pay_pkg_cnt: { key: 'payPkgCnt', name: 'x', value: '2' }, pay_buyer_cnt: { key: 'dealUserNum', name: 'x', value: '2' },
        channel_new_goods_pv: { key: 'channelNewGoodsPv', name: 'x', value: '32' }, channel_new_goods_uv: { key: 'cardClickUserNum', name: 'x', value: '12' }, refund_num_by_time: { key: 'refundAmtV2', name: 'x', value: '20.0' },
        refund_num: { key: 'refundAmt', name: 'x', value: '20.0' }, add_to_cart_buyer_cnt: { key: 'addCartUserNum', name: 'x', value: '1' }, ...over,
    }, over: { metric_trend_data: DAILY.slice(0, 29).concat([299]).map((v, i) => ({ dtm: dayOf(i), pay_gmv: v })) } });
    const a = await runWith({ view: 'metrics', 'check-yesterday': true }, { period: (days) => one(days) });
    assert.deepEqual(paths(a.h), [`POST ${PATHS.realtime}`, `POST ${PATHS.period}`]);
    assert.equal(a.h.seen[1].rawBody, '{"date_type":1}');
    assert.deepEqual([a.r.metrics.checks.yesterdayAgainstOneDayView.compared, a.r.metrics.checks.yesterdayAgainstOneDayView.agree, a.r.complete], [8, 8, true]);
    const b = await runWith({ view: 'metrics', 'check-yesterday': true }, { period: (days) => one(days, { add_to_cart_buyer_cnt: { key: 'addCartUserNum', name: 'x', value: '2' } }) });
    assert.equal(b.r.complete, false);
    assert.match(b.r.problems.join(), /add_to_cart_buyer_cnt: the realtime view's yesterday is 1, the 近1日 view says 2/);
    // without the flag the 近1日 view is not read
    assert.equal((await runWith({ view: 'metrics' }, {})).h.seen.length, 1);
});

test('home --view todos / advice / messages: each reads only its own requests', async () => {
    assert.deepEqual(paths((await runWith({ view: 'todos' }, {})).h), [`GET ${PATHS.todos}`]);
    assert.deepEqual(paths((await runWith({ view: 'advice' }, {})).h), [`POST ${PATHS.advice}`]);
    const m = await runWith({ view: 'messages' }, {});
    assert.deepEqual(paths(m.h), [`POST ${PATHS.groups}`, `GET ${PATHS.unread}`]);
    assert.deepEqual(Object.keys(m.r).filter((k) => ['metrics', 'todos', 'advice', 'messages'].includes(k)), ['messages']);
    const metrics = await runWith({ view: 'metrics' }, {});
    assert.deepEqual(Object.keys(metrics.r).filter((k) => ['metrics', 'todos', 'advice', 'messages'].includes(k)), ['metrics']);
});

test('home: a problem in a check makes the run incomplete and says what — a card that is not the latest hour, a message count that cannot be', async () => {
    const wrong = realtimeData({ cards: { pay_pkg_cnt: { key: 'deal_order_cnt', value: '9.00' } } });
    const a = await runWith({ view: 'metrics' }, { realtime: wrong });
    assert.deepEqual([a.r.complete, a.r.problems.length], [false, 1]);
    assert.match(a.r.problems[0], /pay_pkg_cnt 9 ≠ 1/);
    const b = await runWith({ view: 'messages' }, { unread: { unread_msg_count: 0 } });
    assert.equal(b.r.complete, false);
    assert.match(b.r.problems[0], /1 unread message\(s\) are shown/);
});

test('home: a changed shape stops the run — nothing is returned from a view that cannot be read', async () => {
    await failsWith({ view: 'metrics' }, { realtime: {} }, mismatch);
    await failsWith({ view: 'todos' }, { todos: {} }, mismatch);
    await failsWith({ view: 'advice' }, { advice: { diagnosis_advice_list: [] } }, mismatch);
    await failsWith({ view: 'messages' }, { groups: {} }, mismatch);
    await failsWith({ view: 'messages' }, { unread: { unread_msg_count: 'x' } }, mismatch);
});

test('home: usage is checked before anything is sent', async () => {
    for (const opts of [{ view: 'everything' }, { period: '14' }, { period: 'week' }, { view: 'todos', period: '7' }, { view: 'advice', trend: true }, { view: 'messages', 'check-yesterday': true }, { period: '7', 'check-yesterday': true }, { view: 'todos', 'check-yesterday': true }]) {
        assert.equal((await failsWith(opts, {}, usage)).seen.length, 0, JSON.stringify(opts));
    }
});

test('home over HTTP: the key-data endpoints refuse an unsigned request with 406 — said in the platform\'s words plus why and what to do; the other views are accepted', async () => {
    const seen = [];
    const t = new HttpTransport({
        session, note: () => {},
        send: async (r) => {
            const u = new URL(r.url);
            seen.push(u.pathname);
            if (u.pathname === PATHS.realtime || u.pathname === PATHS.period) return { statusCode: 406, headers: { 'content-type': 'application/json; charset=utf-8' }, body: JSON.stringify({ code: -1, success: false }) };
            return { statusCode: 200, headers: {}, body: JSON.stringify(platform()({ method: r.method, pathname: u.pathname, body: r.body ? JSON.parse(r.body) : null })) };
        },
    });
    const ctx = { env: {}, now: () => NOW, note: () => {}, transportFactory: () => t };
    await assert.rejects(() => homeCmd.run({ view: 'metrics', transport: 'http' }, ctx), (e) => e.code === 'PLATFORM_ERROR' && e.httpStatus === 406 && /code -1/.test(e.message) && /enforce the XYS signature/.test(e.message) && /--view todos, advice and messages/.test(e.hint));
    await assert.rejects(() => homeCmd.run({ view: 'metrics', period: '7', transport: 'http' }, ctx), (e) => e.httpStatus === 406 && /enforce the XYS signature/.test(e.message));
    // the same 406 over the page transport is not explained as an HTTP limit: the page signs
    await assert.rejects(() => homeCmd.run({ view: 'metrics', transport: 'page' }, ctx), (e) => e.code === 'PLATFORM_ERROR' && !/enforce the XYS signature/.test(e.message));
    for (const view of ['todos', 'advice', 'messages']) assert.equal((await homeCmd.run({ view, transport: 'http' }, ctx)).result.complete, true, view);
    assert.deepEqual([...new Set(seen)].sort(), [PATHS.realtime, PATHS.period, PATHS.todos, PATHS.advice, PATHS.groups, PATHS.unread].sort());
});

test('everything home sends is a GET or a registered read query; reading a message (which marks it read) and the cards\' actions are not; the paths are signed as systemark', async () => {
    const seen = [];
    for (const opts of [{}, { view: 'metrics', period: '7' }, { view: 'metrics', 'check-yesterday': true }]) seen.push(...(await runWith(opts, {})).h.seen);
    for (const s of seen) assert.ok(isReadRequest(s.method, s.pathname, s.rawBody), `${s.method} ${s.pathname}`);
    assert.deepEqual([...new Set(seen.map((s) => s.pathname))].sort(), Object.values(PATHS).sort());
    for (const p of ['/api/edith/open/message/msg/read', '/api/edith/open/message/msgs/read', '/api/edith/open/message/v2/msgs']) assert.equal(isReadRequest('POST', p), false, p);
    for (const p of [PATHS.realtime, PATHS.period, PATHS.todos, PATHS.advice]) assert.equal(profileForPath(p).appId, 'systemark', p);
    assert.equal(isReadRequest('POST', PATHS.todos), false, 'the todo list is a GET: a POST to it is not a registered read');
    // body-less and conditional shapes: the realtime query with any other date type is still the same endpoint, registered as a read
    assert.equal(isReadRequest('POST', PATHS.period, '{"date_type":2}'), true);
});

test('through the CLI: bad options exit 2 without touching the browser; the command is listed', async () => {
    const chrome = await fakeChrome();
    try {
        for (const argv of [['home', '--view', 'x'], ['home', '--period', '9'], ['home', '--view', 'todos', '--trend']]) assert.equal((await cli(argv, { XHS_CDP_ENDPOINT: chrome.endpoint })).code, 2, argv.join(' '));
        assert.equal(chrome.count(), 0);
        assert.match((await cli(['--help'], {})).stdout, /\n  home /);
        const h = await cli(['home', '--help'], {});
        assert.equal(h.code, 0);
        assert.match(h.stdout, /--check-yesterday/);
    } finally { await chrome.close(); }
});
