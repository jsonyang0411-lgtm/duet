// The order side's shipping pages — 物流异常 (logistics-abnormal), 发货管理 (shipping), 发货异常 (shipping-abnormal), 电子面单 (waybill) — against a simulated platform that
// copies what the real one did when it was probed (docs/VALIDATION.md §二十六), awkward parts included: an unknown abnormal type is IGNORED and answers every order,
// a list is left out when its count is 0, the shipment window's bounds are exclusive, a company code is case-sensitive, the carrier list of a shop on the new
// e-waybill comes back EMPTY (ok) without the `bill-type: xhs` header, and the stats' penalty card is in 分 while an order's own money is 元. What is asserted is
// what the commands send (method, path, query, body bytes, headers, signing) and what they return or refuse.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { HttpTransport } from '../src/http.mjs';
import { normalizeSession } from '../src/session.mjs';
import { decodeXsCommon } from '../src/sign.mjs';
import { beijingTimeMs } from '../src/dates.mjs';
import { buildRequest } from '../src/request.mjs';
import { getSite } from '../src/sites.mjs';
import { isReadRequest } from '../src/read-guard.mjs';
import {
    ABNORMAL_TYPES, STATUS_GROUPS, abnormalCountBody, abnormalCounts, abnormalListOf, abnormalQueryBody, abnormalRow, assertCompanies, checkAbnormalRows, companyList, countsCheck, delayTable,
    logisticsAbnormalFilters,
} from '../src/ark/logistics-abnormal.mjs';
import {
    ABNORMAL_ORDER_PAGE_MAX, SHIPPING_TABS, abnormalOrderRow, checkAbnormalOrders, checkShippingRows, dispatchWindows, mergeBody, mergeOrders, orderAbnormalBody, orderAbnormalFilters,
    orderAbnormalStats, orderAbnormalStatsBody, penaltyOfRows, pickupBody, pickupDiscounts, pickupSummary, priorityPath, priorityStats, shippingCountBody, shippingCounts, shippingListBody,
    shippingTab, tabCountBody,
} from '../src/ark/shipping.mjs';
import { accountInfo, appliedPartners, appliedPath, billHeaders, billSwitch, deliveryCompanies } from '../src/ark/waybill.mjs';
import * as logisticsCmd from '../src/commands/logistics-abnormal.mjs';
import * as shippingCmd from '../src/commands/shipping.mjs';
import * as abnormalCmd from '../src/commands/shipping-abnormal.mjs';
import * as waybillCmd from '../src/commands/waybill.mjs';
import { cli, fakeChrome } from './support/cli.mjs';

const session = normalizeSession({ cookie: 'a1=A1VALUE0123456789abc', a1: 'A1VALUE0123456789abc', b1: 'B1FINGERPRINT0123456', accessToken: 'AT-TOKEN0123456789' });

// ── time helpers: the pages print Beijing times as "YYYY-MM-DD HH:mm:ss" ──

const DAY = 86400000;
const bj = (ms) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai', dateStyle: 'short', timeStyle: 'medium' }).format(new Date(ms));
const daysAgo = (n) => bj(Date.now() - n * DAY);

// ── fixtures: orders (camelCase, as the order list sends them), with the buyer's personal data in them ──

const BUYER = { nickName: 'BUYER-NICK-ZZZ', name: 'BUYER NAME ZZZ', phone: '13800009999', address: 'BUYER ADDRESS ZZZ', idNo: '110101199001019999' };
const compensation = (amount = 5) => ({ id: 'C1', compensationReason: '晚发必赔赔付', compensationAmount: amount, compensationTime: '2026-09-25 10:00:00', link: 'https://example.invalid/c1' });
const record = (type, status, comp = null) => ({
    abnormalType: type, abnormalTypeDesc: `type ${type}`, abnormalStatus: status, abnormalStatusDesc: status === 1 ? '进行中' : '已完成', ...(comp ? { compensationRecords: comp } : {}),
});
const order = (id, over = {}) => ({
    packageId: id, orderId: id, status: 65, statusDesc: '已签收', orderedAt: daysAgo(10), paidAt: daysAgo(10), updatedAt: daysAgo(2), promiseLastShipAt: daysAgo(8),
    totalOrderAmount: 129, actualPaid: 129, skus: [{ skuId: 'S1', skuName: 'Item Alpha / v1', skuQuantity: 1, skuRawPrice: 129, skuSoldPrice: 129 }],
    userInfo: BUYER, receiverName: BUYER.name, receiverPhone: BUYER.phone, expressNo: 'SF000000000001',
    abnormalRecords: [], compensionFlag: false, overdueDeclareInfo: { canDeclare: false, reason: '订单已超过最晚发货时间' },
    ...over,
});
const PLAIN = order('P800000000000000001');                                                                                            // no abnormal record
const FINISHED = order('P800000000000000002', { abnormalRecords: [record(1, 2), record(2, 2, [compensation(5)])], compensionFlag: true });  // finished 1 and 2, penalised 5 元
const RUNNING = order('P800000000000000003', { status: 4, statusDesc: '待发货', abnormalRecords: [record(3, 1)] });                       // running type 3
const OLD = order('P800000000000000004', { orderedAt: daysAgo(200), abnormalRecords: [record(1, 2)] });                                 // outside the 90-day window
const ORDERS = [PLAIN, FINISHED, RUNNING, OLD];

// ── fixtures: logistics-abnormal records (epoch ms, snake_case) and companies ──

const lrec = (id, over = {}) => ({
    id, abnormal_type: 42, abnormal_type_desc: '揽收预警', abnormal_level: 1, status: 100, marked: 0, order_id: `P8000000000000001${id.slice(-2)}`, express_no: 'YT000000000099', express_company_code: 'zto',
    express_company_name: '中通快递', shipment_create_time: Date.now() - 5 * DAY, create_time: Date.now() - 4 * DAY, end_time: 0, update_time: Date.now() - 3 * DAY,
    tracking_monitor_id: 'M1', shipment_tracking_id: 'T1', seller_id: 'SELLER-ID-0123456789', ...over,
});
const LOGI = [
    lrec('L001'),                                                                                         // running, unprocessed, 揽收预警, zto
    lrec('L002', { abnormal_type: 104, abnormal_type_desc: '物流停滞', status: 100, express_company_code: 'yuantong', express_company_name: '圆通速递' }),
    lrec('L003', { status: 200, marked: 1, end_time: Date.now() - DAY }),                                     // finished and processed
    lrec('L004', { status: 998 }),                                                                        // cancelled
];
const COMPANIES = [{ code: 'zto', name: '中通快递' }, { code: 'yuantong', name: '圆通速递' }, { code: 'shunfeng', name: '顺丰速运' }];

// ── the simulated platform ──

const ok = (data) => ({ code: 0, success: true, msg: 'ok', data });
const within = (s, e) => (o) => { const t = beijingTimeMs(o.orderedAt); return t >= s && t <= e; };
const hasComp = (o) => o.abnormalRecords.some((r) => (r.compensationRecords ?? []).some((c) => c.compensationAmount > 0));
const KNOWN_TYPES = [1, 2, 3];
const penaltyFen = (list) => Math.round(100 * list.flatMap((o) => o.abnormalRecords).flatMap((r) => r.compensationRecords ?? []).reduce((a, c) => a + c.compensationAmount, 0));

/** cfg: orders, logi, counts (scene → numbers), scenes (requst_from → orders), newEbill, ignoreType (the list ignores the abnormal filter), badTotal (the list's total is off by one), … */
function platform(cfg = {}) {
    const orders = cfg.orders ?? ORDERS;
    const logi = cfg.logi ?? LOGI;
    const counts = cfg.counts ?? { 2: { waiting_count: 3, near_expire_count: 1, overdue_count: 0 }, 3: { waiting_count: 2, near_expire_count: 0, overdue_count: 1 } };
    const newEbill = cfg.newEbill ?? true;
    return (r) => {
        const key = `${r.method} ${r.path}`;
        const b = r.body;
        // ── order side ──
        if (key === 'POST fulfillment/order/count') {
            if (!counts[b.scene]) return { code: -1, success: false, msg: `unknown scene ${b.scene}` };
            if (b.scene === 3 && !(b.order_start_time && b.order_end_time)) return { code: -1, success: false, msg: 'scene 3 needs the window' };
            return ok(cfg.countsAnswer ?? counts[b.scene]);
        }
        if (key === 'POST fulfillment/order_stats') {
            const values = b.conditions.map((c) => {
                const inWin = orders.filter(within(c.order_start_time, c.order_end_time));
                if (c.statistic_type === 1) return penaltyFen(inWin) + (cfg.penaltyOff ?? 0);
                if (c.abnormal_type_list && c.abnormal_type_list.every((t) => KNOWN_TYPES.includes(t))) {
                    return inWin.filter((o) => o.abnormalRecords.some((x) => c.abnormal_type_list.includes(x.abnormalType) && c.abnormal_status_list.includes(x.abnormalStatus))).length;
                }
                return inWin.length;                                    // anything else — a compensation condition without statistic_type included — counts every order of the window
            });
            return ok({ data: cfg.statsAnswer ?? values });
        }
        if (key === 'POST fulfillment/order/page') {
            let list = orders.filter(within(b.time_range_list[0].start_time, b.time_range_list[0].end_time));
            if (b.requst_from === 15) {
                const known = (b.abnormal_type_list ?? []).every((t) => KNOWN_TYPES.includes(t));
                if (b.compensation_type_list) list = list.filter(hasComp);
                else if (!known) { /* an unknown abnormal type: the filter is ignored, every order comes back */ } else if (cfg.ignoreType) { list = list.filter((o) => o.abnormalRecords.length > 0); }
                else list = list.filter((o) => o.abnormalRecords.some((x) => b.abnormal_type_list.includes(x.abnormalType) && b.abnormal_status_list.includes(x.abnormalStatus)));
            } else if (b.requst_from === 20 || b.requst_from === 21) {
                list = cfg.scenes?.[b.requst_from] ?? [];
                if (cfg.sceneOutside) list = list.map((o) => ({ ...o, orderedAt: '2001-01-01 00:00:00' }));
            }
            const page = list.slice((b.page_no - 1) * b.page_size, b.page_no * b.page_size);
            const data = { total: list.length + (cfg.badTotal ?? 0) };
            if (!(cfg.omitList && list.length > 0) && !(list.length === 0 && cfg.omitAtZero)) data.packages = page;
            return ok(data);
        }
        if (key === 'POST fulfillment/merge/page') return ok({ merge_orders: cfg.mergeRows ?? [], total: (cfg.mergeRows ?? []).length });
        if (key === 'GET fulfillment/priority/stats') return ok({ priority_shipping_count: 0, estimated_refund_amount_fen: 0, actual_loss_amount_fen: 0, ...(cfg.priority ?? {}) });
        if (key === 'POST pickup/order/list') {
            return { code: 200, success: true, msg: 'ok', data: {
                page_no: 1, page_size: 1, count: 0, wait_pick_count: 0, picked_not_pay_count: 0, picked_and_paid_count: 0, cancel_count: 0, company_info: { zto: '中通速递', jd: '京东快递' },
            } };
        }
        if (key === 'GET pickup/effect_discount/list') return { code: 0, success: true, msg: '成功', data: { pickup_discount_activity_info_list: [{ id: 11, name: '0元寄件', desc: 'd', discount_type: 'ratio', status: 1, start_time: '2026-09-01 00:00:00', end_time: '2026-10-01 00:00:00', biz_types: ['SELLER_DELIVERY'] }] } };
        // ── e-waybill ──
        if (key === 'POST v1/electronic_bill/switchgray') return ok({ new_ebill: newEbill, new_ebill_template: true, new_ebill_for_over_sea: true, new_ebill_enable_batch_print: false, cainiao_forbidden_subscribe: true, cainiao_forbidden_apply: true, new_ebill_batch_print_size: 10, new_ebill_for_over_sea_time: 1740499200000 });
        if (key === 'POST v1/electronic_bill/account/info') return ok({ need_subscribe: true, need_template: true });
        if (key === 'GET v1/electronic_bill/query_applied_partner_list') return r.search === '?channel=partner_subscribe_applied_list' ? ok({ cp_list: cfg.applied ?? [] }) : { code: -1, success: false, msg: 'channel required' };
        if (key === 'GET v1/electronic_bill/delivery_company') {
            const withHeader = r.headers['bill-type'] === 'xhs';
            const cp = [{ cp_code: 'shunfeng', cp_name: '顺丰速运', brand_code: 'SF', brand_name: '顺丰速运', waybill_type: '1', biz_type: 1, need_verify: true, multi_brand_cp: true, phone: '95338', icon_url: 'https://example.invalid/i.png', website: 'www.sf-express.com' },
                { cp_code: 'zto', cp_name: '中通快递', waybill_type: '1', biz_type: 2, need_verify: false, multi_brand_cp: false, phone: '95311', icon_url: 'https://example.invalid/z.png', website: 'www.zto.com' }];
            return ok({ cp_info_list: !newEbill || withHeader ? cp : [] });         // WITHOUT the header a shop on the new e-waybill gets an ok, EMPTY list
        }
        // ── logistics abnormal ──
        if (key === 'POST package/logistics/companies') return ok(cfg.companies ?? COMPANIES);
        if (key === 'POST logistics/abnormal/delaytime/query') return ok({ abnormal_delay_time_dto_list: [{ code: 42, name: '揽收预警', target_type: 1, delay_time_min_list: [1440, 2880] }, { code: 16226, name: '拦截返件', target_type: 2 }] });
        if (key === 'POST logistics/abnormal/count' || key === 'POST logistics/abnormal/query') {
            for (const k of ['shipment_start_time', 'shipment_end_time']) if (!Number.isFinite(b[k])) return { __status: 400, code: -1, success: false, msg: `${k} is required` };
            const hit = logi.filter((x) => b.status.includes(x.status) && (b.marked === undefined || x.marked === b.marked) && x.shipment_create_time > b.shipment_start_time && x.shipment_create_time < b.shipment_end_time);
            if (key.endsWith('count')) {
                const by = (t) => hit.filter((x) => x.abnormal_type === t).length;
                return ok({ total: hit.length + (cfg.countOff ?? 0), collect_warn_count: by(42), collect_timeout_count: by(44), collect_transport_warn_count: by(4102), collect_transport_timeout_count: by(4104),
                    logistics_standstill_warn_count: by(102), logistics_standstill_count: by(104), delivery_sign_timeout_count: by(12204), logistics_route_timeout_count: by(4204), return_reject_count: by(16226) });
            }
            let rows = hit;
            if (!cfg.ignoreLogiType && b.abnormal_type) rows = rows.filter((x) => b.abnormal_type.includes(x.abnormal_type));
            if (b.express_company_code) rows = rows.filter((x) => b.express_company_code.includes(x.express_company_code));         // case-sensitive
            if (b.order_id) rows = rows.filter((x) => x.order_id === b.order_id);
            if (b.express_no) rows = rows.filter((x) => x.express_no === b.express_no);
            const page = rows.slice((b.page_no - 1) * b.page_size, b.page_no * b.page_size);
            const data = { page_no: b.page_no, page_size: b.page_size, count: rows.length };
            if (page.length > 0) data.data = page;                     // the list is left OUT when there is nothing to list (count 0, or past the end)
            return ok(data);
        }
        throw new Error(`unexpected request ${key}`);
    };
}

function harness(handler) {
    const seen = [];
    const notes = [];
    const ctx = {
        env: {},
        note: (m) => notes.push(m),
        transportFactory: () => new HttpTransport({
            session, note: () => {},
            send: async (r) => {
                const u = new URL(r.url);
                const entry = { method: r.method, path: u.pathname.replace('/api/edith/', ''), search: u.search, rawBody: r.body ?? null, body: r.body ? JSON.parse(r.body) : null, headers: r.headers };
                seen.push(entry);
                const answer = handler(entry);
                return { statusCode: answer.__status ?? 200, headers: {}, body: JSON.stringify(answer) };
            },
        }),
    };
    return { ctx, seen, notes };
}
const runWith = (cmd, opts, cfg) => { const h = harness(platform(cfg)); return cmd.run(opts, h.ctx).then((out) => ({ out, h })); };
const failsWith = async (cmd, opts, cfg, check) => { const h = harness(platform(cfg)); await assert.rejects(() => cmd.run(opts, h.ctx), check); return h; };
const requests = (h) => h.seen.map((r) => `${r.method} ${r.path}`);
const usage = (e) => e.code === 'USAGE' && e.exitCode === 2;
const mismatch = (e) => e.code === 'SCHEMA_MISMATCH';

// ════════ 发货异常: the pure parts ════════

test('order abnormal filters: types 1–3 and one state, or the penalty view alone — an unknown type is refused because the platform would answer EVERY order', () => {
    const d = orderAbnormalFilters({}, new Date('2026-09-29T06:00:00Z'));
    assert.deepEqual([d.mode, d.types, d.statusName, d.statuses], ['abnormal', [1, 2, 3], 'in-progress', [1]]);
    assert.equal(d.window.startMs, Date.parse('2026-07-01T00:00:00.000+08:00'), '90 days back from the day, whole Beijing days');
    assert.equal(d.window.endMs, Date.parse('2026-09-29T23:59:59.999+08:00'));
    assert.deepEqual(orderAbnormalFilters({ type: ['2,3', '3'], status: 'finished' }).types, [2, 3]);
    assert.deepEqual(orderAbnormalFilters({ status: ['in-progress', 'finished'] }).statuses, [2], 'the last of a repeated option wins');
    for (const type of ['9', '0', 'x', '1.5', '-1', '4', '2,9']) assert.throws(() => orderAbnormalFilters({ type }), (e) => usage(e) && /IGNORES an unknown type/.test(e.message), type);
    for (const status of ['done', 'FINISHED', '2', '']) assert.throws(() => orderAbnormalFilters({ status }), usage, status);
    assert.throws(() => orderAbnormalFilters({ type: [] }), usage, 'an empty --type is not "all"');
    const c = orderAbnormalFilters({ compensated: true });
    assert.deepEqual([c.mode, c.types, c.statuses], ['compensated', null, null]);
    for (const extra of [{ type: '1' }, { status: 'finished' }]) assert.throws(() => orderAbnormalFilters({ compensated: true, ...extra }), (e) => usage(e) && /its own view/.test(e.message));
});

test('the abnormal order list body is the capture\'s, key for key; the penalty view is the same body with only the compensation filter', () => {
    const f = orderAbnormalFilters({}, new Date('2026-09-29T06:00:00Z'));
    assert.equal(JSON.stringify(orderAbnormalBody(f, { page: 1, pageSize: 20 })),
        '{"abnormal_type_list":[1,2,3],"abnormal_status_list":[1],"logistics_in_list":["auto","bonded","transfer"],"page_no":1,"page_size":20,"multi_search_field":"","after_sale_status_list":[],'
        + '"order_type_list":[],"order_tag_list":[],"status":[],"time_range_list":[{"time_type":3,"start_time":1782835200000,"end_time":1790697599999}],"seller_mark_priority_list":[],'
        + '"seller_mark_note_status_list":[],"overdue_status":-2,"need_declare_info":true,"need_declare_times":true,"requst_from":15}');
    const c = orderAbnormalFilters({ compensated: true }, new Date('2026-09-29T06:00:00Z'));
    const body = orderAbnormalBody(c, { page: 2, pageSize: 5 });
    assert.deepEqual(Object.keys(body).slice(0, 3), ['compensation_type_list', 'logistics_in_list', 'page_no']);
    assert.deepEqual(body.compensation_type_list, [1, 2]);
    assert.equal('abnormal_type_list' in body, false);
    assert.equal(body.requst_from, 15);
    for (const bad of [{ page: 0, pageSize: 10 }, { page: 1, pageSize: 0 }, { page: 1.5, pageSize: 10 }, { page: 1, pageSize: ABNORMAL_ORDER_PAGE_MAX + 1 }]) assert.throws(() => orderAbnormalBody(f, bad), usage, JSON.stringify(bad));
});

test('the stats body: the page\'s five cards, and one more condition only when the run asks for something the four cards are not; the penalty view has no count at all', () => {
    const at = new Date('2026-09-29T06:00:00Z');
    const def = orderAbnormalStatsBody(orderAbnormalFilters({}, at));
    assert.equal(def.conditions.length, 5);
    assert.equal(def.askedIndex, 0, 'the default run is the page\'s first card');
    assert.deepEqual(def.conditions[0], { order_start_time: 1782835200000, order_end_time: 1790697599999, status_list: [], abnormal_type_list: [1, 2, 3], abnormal_status_list: [1], logistics_in_list: ['auto', 'bonded', 'transfer'] });
    assert.deepEqual(def.conditions[4], { order_start_time: 1782835200000, order_end_time: 1790697599999, status_list: [], compensation_type_list: [1, 2], statistic_type: 1, logistics_in_list: ['auto', 'bonded', 'transfer'] });
    assert.equal(orderAbnormalStatsBody(orderAbnormalFilters({ type: '2' }, at)).askedIndex, 2, 'type 2 in progress is the third card');
    assert.equal(orderAbnormalStatsBody(orderAbnormalFilters({ type: '3' }, at)).askedIndex, 3);
    const fin = orderAbnormalStatsBody(orderAbnormalFilters({ status: 'finished' }, at));
    assert.equal(fin.askedIndex, 0);
    assert.equal(fin.cardsStatus, 'finished');
    assert.deepEqual(fin.conditions[0].abnormal_status_list, [2], 'the cards are asked in the run\'s state');
    const custom = orderAbnormalStatsBody(orderAbnormalFilters({ type: '1,3' }, at));
    assert.equal(custom.conditions.length, 6);
    assert.equal(custom.askedIndex, 5);
    assert.deepEqual(custom.conditions[5].abnormal_type_list, [1, 3]);
    const pen = orderAbnormalStatsBody(orderAbnormalFilters({ compensated: true }, at));
    assert.equal(pen.conditions.length, 5, 'a compensation condition without statistic_type is no filter of the stats (it counted every order): none is added');
    assert.equal(pen.askedIndex, null);
    assert.equal(pen.cardsStatus, 'in-progress');
});

test('the stats answer: one number per condition asked; a missing or short list is a changed answer, never "all zero"', () => {
    const s = orderAbnormalStats({ data: [1, 2, 3, 4, 500] }, 5);
    assert.deepEqual(s.cards, { pendingAbnormal: 1, nearlyTimeout: 2, overdueNotOutOfStock: 3, overdueOutOfStock: 4, totalPenaltyFen: 500 });
    assert.deepEqual(orderAbnormalStats({ data: [0, 0, 0, 0, 0, 9] }, 6).values, [0, 0, 0, 0, 0, 9]);
    for (const bad of [undefined, {}, { data: null }, { data: {} }, { data: [1, 2, 3, 4] }, { data: [1, 2, 3, 4, 5, 6] }, { data: [1, 2, 3, 4, '5'] }, { data: [1, 2, 3, 4, null] }, { data: [1, 2, 3, 4, NaN] }]) {
        assert.throws(() => orderAbnormalStats(bad, 5), mismatch, JSON.stringify(bad));
    }
});

test('checkAbnormalOrders: ONE record must have an asked type AND an asked state; a type from one record and a state from another does not make a match', () => {
    const f = orderAbnormalFilters({ type: '1', status: 'finished' });
    const both = order('A', { abnormalRecords: [record(1, 2)] });
    const e = checkAbnormalOrders([both], f);
    assert.deepEqual([e[0].filter, e[0].verdict, e[0].rows_checked], ['abnormal type and status', 'verified', 1]);
    assert.deepEqual([e[1].filter, e[1].verdict, e[1].rows_checked], ['window', 'verified', 1]);
    const split = order('B', { abnormalRecords: [record(1, 1), record(2, 2)] });         // type 1 is running, the finished one is type 2
    assert.throws(() => checkAbnormalOrders([split], f), (x) => mismatch(x) && /did not apply that filter/.test(x.message) && /B/.test(x.hint));
    assert.throws(() => checkAbnormalOrders([order('C', { abnormalRecords: [] })], f), mismatch, 'no record at all: the platform ignored the filter');
    assert.throws(() => checkAbnormalOrders([{ ...both, abnormalRecords: undefined }], f), (x) => mismatch(x) && /abnormalRecords/.test(x.message));
    assert.throws(() => checkAbnormalOrders([{ ...both, packageId: '' }], f), mismatch);
    assert.throws(() => checkAbnormalOrders([null], f), mismatch);
    const empty = checkAbnormalOrders([], f);
    assert.deepEqual(empty.map((x) => [x.verdict, x.unverifiable[0].reason]), [['unverified', 'no_rows'], ['unverified', 'no_rows']], 'an empty answer checks nothing, and says so');
});

test('checkAbnormalOrders: the window is checked on the row\'s Beijing time string; an unreadable time is "not checked", a time outside is the platform not applying the filter', () => {
    const f = orderAbnormalFilters({ status: 'finished' });
    const inside = order('A', { abnormalRecords: [record(1, 2)] });
    const outside = order('B', { orderedAt: daysAgo(200), abnormalRecords: [record(1, 2)] });
    assert.throws(() => checkAbnormalOrders([inside, outside], f), (x) => mismatch(x) && /placed outside the window/.test(x.message) && /B/.test(x.hint));
    const unreadable = checkAbnormalOrders([{ ...inside, orderedAt: 'yesterday' }, { ...inside, packageId: 'A2', orderedAt: undefined }, inside], f)[1];
    assert.deepEqual([unreadable.verdict, unreadable.rows_checked, unreadable.rows_unverifiable, unreadable.unverifiable[0].reason], ['partial', 1, 2, 'field_missing']);
    assert.equal(checkAbnormalOrders([{ ...inside, orderedAt: Date.now() - DAY }], f)[1].verdict, 'verified', 'epoch milliseconds are accepted too');
    // a Beijing time string is read as +08:00, not as UTC: 2026-07-01 00:30:00 is inside a window that starts at 2026-07-01 00:00 Beijing
    const start = orderAbnormalFilters({ status: 'finished' }, new Date('2026-09-29T06:00:00Z'));
    assert.equal(checkAbnormalOrders([{ ...inside, orderedAt: '2026-07-01 00:30:00' }], start)[1].verdict, 'verified');
    assert.throws(() => checkAbnormalOrders([{ ...inside, orderedAt: '2026-06-30 23:59:59' }], start), mismatch);
});

test('checkAbnormalOrders in the penalty view: an order without a compensation record with an amount was not filtered by the platform', () => {
    const f = orderAbnormalFilters({ compensated: true });
    assert.equal(checkAbnormalOrders([FINISHED], f)[0].verdict, 'verified');
    assert.throws(() => checkAbnormalOrders([RUNNING], f), (x) => mismatch(x) && /--compensated/.test(x.message));
    assert.throws(() => checkAbnormalOrders([order('Z', { abnormalRecords: [record(2, 2, [compensation(0)])] })], f), mismatch, 'a zero compensation is no penalty');
});

test('penalty of the rows is summed in 元 and compared in 分 (×100, rounded: 0.1 + 0.2 must not miss 30)', () => {
    assert.deepEqual(penaltyOfRows([FINISHED]), { yuan: 5, fen: 500 });
    assert.deepEqual(penaltyOfRows([]), { yuan: 0, fen: 0 });
    const cents = order('Q', { abnormalRecords: [record(2, 2, [compensation(0.1), compensation(0.2)])] });
    assert.equal(penaltyOfRows([cents]).fen, 30);
    assert.equal(penaltyOfRows([order('N', { abnormalRecords: [record(2, 2, [{ compensationAmount: '7' }])] })]).fen, 0, 'a non-numeric amount counts as nothing');
});

test('an abnormal order for a caller: the orders whitelist plus its abnormal records and penalties — no buyer, no waybill number', () => {
    const row = abnormalOrderRow(FINISHED);
    assert.equal(row.packageId, FINISHED.packageId);
    assert.equal(row.abnormalRecords.length, 2);
    assert.deepEqual(Object.keys(row.abnormalRecords[1].compensationRecords[0]).sort(), ['compensationAmount', 'compensationReason', 'compensationTime', 'id', 'link']);
    const text = JSON.stringify(row);
    for (const secret of ['BUYER', '13800009999', 'ZZZ', '110101199001019999', 'SF000000000001']) assert.equal(text.includes(secret), false, secret);
    assert.equal(row.compensionFlag, true);
});

// ════════ 发货异常: the command ════════

test('shipping-abnormal (default view): order_stats with the five cards, then the abnormal list of scene 15 — both bodies byte for byte, signed as the order app, nothing else sent', async () => {
    const { out, h } = await runWith(abnormalCmd, {}, { orders: [PLAIN, RUNNING, FINISHED] });
    assert.deepEqual(requests(h), ['POST fulfillment/order_stats', 'POST fulfillment/order/page']);
    const [stats, list] = h.seen;
    assert.equal(stats.body.conditions.length, 5);
    assert.deepEqual(stats.body.conditions[0].abnormal_status_list, [1]);
    assert.equal(list.body.requst_from, 15);
    assert.deepEqual(list.body.abnormal_type_list, [1, 2, 3]);
    assert.deepEqual(list.body.abnormal_status_list, [1]);
    assert.equal(list.body.page_size, 10);
    assert.equal(list.rawBody, JSON.stringify(list.body), 'the body is sent exactly as built');
    for (const r of h.seen) assert.equal(decodeXsCommon(r.headers['x-s-common']).x3, 'fulfillmentorderark');
    assert.equal(h.seen.some((r) => 'bill-type' in r.headers), false, 'the order endpoints answered the same with or without the e-waybill header, so it is not sent');
    const r = out.result;
    assert.deepEqual(r.cards, { pendingAbnormal: 1, nearlyTimeout: 0, overdueNotOutOfStock: 0, overdueOutOfStock: 1, totalPenaltyFen: 500 });
    assert.equal(r.cardsStatus, 'in-progress');
    assert.deepEqual(r.countsCheck, { comparable: true, expected: 1, listed: 1, agrees: true });
    assert.deepEqual([r.total, r.read, r.complete, r.problems], [1, 1, true, []]);
    assert.deepEqual(r.abnormalOrders.map((o) => o.packageId), [RUNNING.packageId]);
    assert.deepEqual(r.filtersChecked.map((x) => [x.filter, x.verdict, x.rows_checked]), [['abnormal type and status', 'verified', 1], ['window', 'verified', 1]]);
    assert.equal(out.sensitive, false);
    assert.equal(r.units.money.includes('分'), true);
});

test('shipping-abnormal never outputs the buyer or the waybill number by default; --raw returns the orders whole, sensitive and warned', async () => {
    const plain = await runWith(abnormalCmd, { status: 'finished' }, {});
    const text = JSON.stringify(plain.out.result);
    for (const secret of ['BUYER', '13800009999', 'ZZZ', '110101199001019999', 'SF000000000001', 'receiverPhone']) assert.equal(text.includes(secret), false, secret);
    assert.equal(plain.out.sensitive, false);
    const raw = await runWith(abnormalCmd, { status: 'finished', raw: true }, {});
    assert.equal(raw.out.sensitive, true);
    assert.ok(JSON.stringify(raw.out.result).includes('BUYER NAME ZZZ'));
    assert.ok(raw.h.notes.some((n) => /\[RAW\]/.test(n)));
});

test('shipping-abnormal --status finished: type and state verified on the rows; the window drops the order outside 90 days; the cards are asked in the finished state', async () => {
    const { out, h } = await runWith(abnormalCmd, { status: 'finished' }, {});
    assert.deepEqual(out.result.abnormalOrders.map((o) => o.packageId), [FINISHED.packageId], 'the 200-day-old order is outside the page\'s window');
    assert.equal(out.result.cardsStatus, 'finished');
    assert.deepEqual(out.result.cards, { pendingAbnormal: 1, nearlyTimeout: 1, overdueNotOutOfStock: 1, overdueOutOfStock: 0, totalPenaltyFen: 500 });
    assert.deepEqual(out.result.countsCheck, { comparable: true, expected: 1, listed: 1, agrees: true });
    assert.equal(h.seen[0].body.conditions.length, 5, 'the default types in the finished state are the first card: nothing appended');
    assert.deepEqual(h.seen[0].body.conditions[0].abnormal_status_list, [2]);
});

test('shipping-abnormal --type 2 --status finished asks the count of exactly that filter (one more condition) and holds the list to it', async () => {
    const { out, h } = await runWith(abnormalCmd, { type: '1,2', status: 'finished' }, {});
    assert.equal(h.seen[0].body.conditions.length, 6);
    assert.deepEqual(h.seen[0].body.conditions[5].abnormal_type_list, [1, 2]);
    assert.deepEqual(out.result.countsCheck, { comparable: true, expected: 1, listed: 1, agrees: true });
    const only = await runWith(abnormalCmd, { type: '3', status: 'finished' }, {});
    assert.deepEqual([only.out.result.total, only.out.result.abnormalOrders], [0, []]);
    assert.deepEqual(only.out.result.filtersChecked.map((x) => [x.verdict, x.unverifiable[0].reason]), [['unverified', 'no_rows'], ['unverified', 'no_rows']]);
});

test('shipping-abnormal: an unknown type or state is refused before anything is sent; the platform would answer every order', async () => {
    for (const opts of [{ type: '9' }, { type: '1,x' }, { status: 'done' }, { compensated: true, type: '1' }, { 'page-size': '101' }, { 'page-size': '0' }, { pages: '0' }]) {
        const h = await failsWith(abnormalCmd, opts, {}, usage);
        assert.equal(h.seen.length, 0, JSON.stringify(opts));
    }
});

test('shipping-abnormal: if the platform ignores the abnormal filter the rows are caught, not returned as a smaller list', async () => {
    // the platform lists every order that has a record (or every order at all) although a type and state were asked for
    const h = await failsWith(abnormalCmd, { type: '1', status: 'finished' }, { ignoreType: true, orders: [FINISHED, RUNNING] }, (e) => mismatch(e) && /did not apply that filter/.test(e.message));
    assert.ok(h.seen.length >= 2);
});

test('shipping-abnormal --compensated: the penalty card (分) is checked against the rows\' compensation (元 × 100); a card that disagrees is reported, the count is not comparable', async () => {
    const { out, h } = await runWith(abnormalCmd, { compensated: true }, {});
    assert.equal(h.seen[0].body.conditions.length, 5);
    assert.deepEqual(Object.keys(h.seen[1].body).slice(0, 2), ['compensation_type_list', 'logistics_in_list']);
    assert.deepEqual(out.result.abnormalOrders.map((o) => o.packageId), [FINISHED.packageId]);
    assert.deepEqual(out.result.penaltyCheck, { comparable: true, cardFen: 500, rowsFen: 500, agrees: true });
    assert.equal(out.result.countsCheck.comparable, false);
    assert.match(out.result.countsCheck.reason, /penalty/);
    assert.equal(out.result.complete, true);
    assert.deepEqual(out.result.filtersChecked.map((x) => [x.filter, x.verdict]), [['compensated', 'verified'], ['window', 'verified']]);
    // a card that says something else than the rows: reported and the read is not "complete"
    const off = await runWith(abnormalCmd, { compensated: true }, { penaltyOff: 100 });
    assert.equal(off.out.result.penaltyCheck.agrees, false);
    assert.equal(off.out.result.complete, false);
    assert.ok(off.out.result.problems.some((p) => /penalty card says 600/.test(p)));
    assert.ok(off.h.notes.some((n) => /\[INCOMPLETE\]/.test(n)));
});

test('shipping-abnormal --compensated: a partial read cannot be compared with the whole penalty — it says so instead of reporting a false disagreement', async () => {
    const two = [FINISHED, order('P800000000000000009', { abnormalRecords: [record(2, 2, [compensation(3)])], compensionFlag: true })];
    const { out } = await runWith(abnormalCmd, { compensated: true, 'page-size': '1' }, { orders: two });
    assert.deepEqual([out.result.read, out.result.total, out.result.complete], [1, 2, false]);
    assert.equal(out.result.penaltyCheck.comparable, false);
    assert.equal(out.result.problems.some((p) => /penalty card/.test(p)), false, 'one order\'s compensation is not the whole penalty: no disagreement is claimed');
    const all = await runWith(abnormalCmd, { compensated: true, 'page-size': '1', all: true }, { orders: two });
    assert.deepEqual(all.out.result.penaltyCheck, { comparable: true, cardFen: 800, rowsFen: 800, agrees: true });
    assert.equal(all.out.result.complete, true);
});

test('shipping-abnormal: the platform\'s count and the list disagree → problems, [INCOMPLETE], complete false; both are reported', async () => {
    const { out, h } = await runWith(abnormalCmd, { status: 'finished' }, { statsAnswer: [5, 5, 5, 0, 500] });
    assert.deepEqual(out.result.countsCheck, { comparable: true, expected: 5, listed: 1, agrees: false });
    assert.equal(out.result.complete, false);
    assert.ok(out.result.problems.some((p) => /count says 5/.test(p)));
    assert.ok(h.notes.some((n) => /\[INCOMPLETE\]/.test(n)));
});

test('shipping-abnormal: a stats answer with the wrong number of values, and a list answer with no packages next to a total, are changed answers', async () => {
    await failsWith(abnormalCmd, {}, { statsAnswer: [0, 0, 0, 0] }, mismatch);
    await failsWith(abnormalCmd, { status: 'finished' }, { omitList: true }, (e) => mismatch(e) && /packages/.test(e.message));
    const zero = await runWith(abnormalCmd, {}, { orders: [PLAIN], omitAtZero: true });
    assert.deepEqual([zero.out.result.total, zero.out.result.read, zero.out.result.complete], [0, 0, true], 'a missing list next to a total of 0 is an empty result');
});

test('shipping-abnormal pages: --all reads every page in order, and one page stops at the page limit and says the read is not complete', async () => {
    const many = Array.from({ length: 5 }, (_, i) => order(`P8000000000000001${i}0`, { abnormalRecords: [record(1, 2)] }));
    const { out, h } = await runWith(abnormalCmd, { status: 'finished', 'page-size': '2', all: true }, { orders: many });
    assert.deepEqual([out.result.total, out.result.read, out.result.pages, out.result.complete], [5, 5, 3, true]);
    assert.deepEqual(h.seen.filter((r) => r.path === 'fulfillment/order/page').map((r) => r.body.page_no), [1, 2, 3]);
    const one = await runWith(abnormalCmd, { status: 'finished', 'page-size': '2' }, { orders: many });
    assert.deepEqual([one.out.result.read, one.out.result.complete, one.out.result.stop], [2, false, 'page-cap']);
    assert.ok(one.h.notes.some((n) => /\[INCOMPLETE\]/.test(n)));
});

// ════════ 发货管理: the pure parts ════════

test('dispatch windows are the page\'s: 3 months back for the list and the priority stats, 6 months for pickups, whole Beijing days; the list ends a second before the stats do', () => {
    const w = dispatchWindows(new Date('2026-09-29T06:00:00Z'));
    assert.deepEqual(w, { today: '2026-09-29', listStart: 1782662400000, listEnd: 1790697599000, priorityStart: 1782662400000, priorityEnd: 1790697599999, pickupStart: 1774713600000, pickupEnd: 1790697599999 });
    assert.equal(w.listStart, Date.parse('2026-06-29T00:00:00.000+08:00'));
    assert.equal(dispatchWindows(new Date('2026-08-31T06:00:00Z')).listStart, Date.parse('2026-05-31T00:00:00.000+08:00'));
});

test('the shipping bodies are the captures\', key for key', () => {
    const w = dispatchWindows(new Date('2026-09-29T06:00:00Z'));
    const online = shippingTab('online-send');
    const self = shippingTab('self-contact');
    assert.equal(JSON.stringify(shippingCountBody()), '{"scene":2}');
    assert.equal(JSON.stringify(tabCountBody(w)), '{"scene":3,"order_start_time":1782662400000,"order_end_time":1790697599000}');
    assert.equal(JSON.stringify(shippingListBody({ page: 1, pageSize: 10, windows: w, tab: online })),
        '{"page_no":1,"page_size":10,"requst_from":20,"sort_by":{"sort_field":"ordered_at","desc":true},"allow_es_fallback":true,"time_range_list":[{"time_type":3,"start_time":1782662400000,"end_time":1790697599000}]}');
    assert.equal(shippingListBody({ page: 3, pageSize: 20, windows: w, tab: self }).requst_from, 21);
    assert.equal(JSON.stringify(mergeBody(online)), '{"request_from":20,"page_no":1,"page_size":1}');
    assert.equal(JSON.stringify(mergeBody(self)), '{"request_from":21,"page_no":1,"page_size":1}');
    assert.equal(priorityPath(w), 'edith:/fulfillment/priority/stats?order_start_time=1782662400000&order_end_time=1790697599999');
    assert.equal(JSON.stringify(pickupBody(w)), '{"page_no":1,"page_size":1,"delivery_start_time":1774713600000,"delivery_end_time":1790697599999}');
    for (const bad of [{ page: 0, pageSize: 10 }, { page: 1, pageSize: 0 }, { page: 1.2, pageSize: 10 }]) assert.throws(() => shippingListBody({ ...bad, windows: w, tab: online }), usage);
    assert.deepEqual(Object.keys(SHIPPING_TABS), ['online-send', 'self-contact']);
    for (const bad of ['waybill', 'manual', 'x', '']) assert.throws(() => shippingTab(bad), (e) => usage(e) && /work orders/.test(e.message), bad);
    assert.equal(shippingTab(undefined).name, 'online-send');
});

test('the shipping answers: every count is a number, every list is present — a missing one is a changed answer, never 0 and never empty', () => {
    assert.deepEqual(shippingCounts({ waiting_count: 1, near_expire_count: 2, overdue_count: 3 }), { waiting_count: 1, near_expire_count: 2, overdue_count: 3 });
    for (const bad of [undefined, null, [], {}, { waiting_count: 1, near_expire_count: 2 }, { waiting_count: '1', near_expire_count: 2, overdue_count: 3 }, { waiting_count: 1, near_expire_count: null, overdue_count: 3 }]) {
        assert.throws(() => shippingCounts(bad), mismatch, JSON.stringify(bad));
    }
    assert.deepEqual(priorityStats({ priority_shipping_count: 1, estimated_refund_amount_fen: 2, actual_loss_amount_fen: 3 }), { priority_shipping_count: 1, estimated_refund_amount_fen: 2, actual_loss_amount_fen: 3 });
    assert.throws(() => priorityStats({ priority_shipping_count: 1, estimated_refund_amount_fen: 2 }), mismatch);
    assert.deepEqual(mergeOrders({ merge_orders: [], total: 0 }), { total: 0, rows: [] });
    for (const bad of [{ total: 0 }, { merge_orders: [] }, { merge_orders: null, total: 0 }, { merge_orders: {}, total: 0 }]) assert.throws(() => mergeOrders(bad), mismatch, JSON.stringify(bad));
    const p = { count: 1, wait_pick_count: 2, picked_not_pay_count: 3, picked_and_paid_count: 4, cancel_count: 5, company_info: { zto: '中通速递' } };
    assert.deepEqual(pickupSummary(p), { total: 1, waitPick: 2, pickedNotPaid: 3, pickedAndPaid: 4, cancelled: 5, companies: { zto: '中通速递' } });
    for (const drop of ['count', 'wait_pick_count', 'cancel_count', 'company_info']) assert.throws(() => pickupSummary({ ...p, [drop]: undefined }), mismatch, drop);
    assert.deepEqual(pickupDiscounts({ pickup_discount_activity_info_list: [{ id: 1, name: 'n', secret: 'x' }] }), [{ id: 1, name: 'n' }], 'only the known fields');
    assert.throws(() => pickupDiscounts({}), mismatch);
});

test('checkShippingRows: the window is checked on every row; the scene never can be — it is reported as unverified', () => {
    const w = dispatchWindows();
    const tab = shippingTab('online-send');
    const good = checkShippingRows([order('A'), order('B')], w, tab);
    assert.deepEqual(good.map((x) => [x.filter, x.verdict, x.rows_checked]), [['window', 'verified', 2], ['scene', 'unverified', 0]]);
    assert.equal(good[1].unverifiable[0].reason, 'no_row_check');
    assert.throws(() => checkShippingRows([order('A', { orderedAt: daysAgo(400) })], w, tab), (e) => mismatch(e) && /outside the window/.test(e.message));
    assert.throws(() => checkShippingRows([order('A', { packageId: undefined })], w, tab), mismatch);
    const empty = checkShippingRows([], w, tab);
    assert.deepEqual(empty.map((x) => x.unverifiable.map((u) => u.reason)), [['no_rows'], ['no_row_check', 'no_rows']]);
});

// ════════ 发货管理: the command ════════

test('shipping (online-send): badges, priority stats, merge orders, pickup and its discounts — the captured requests, in the page\'s order, and nothing else', async () => {
    const { out, h } = await runWith(shippingCmd, {}, {});
    assert.deepEqual(requests(h), ['POST fulfillment/order/count', 'GET fulfillment/priority/stats', 'POST fulfillment/merge/page', 'POST pickup/order/list', 'GET pickup/effect_discount/list']);
    assert.equal(h.seen[0].rawBody, '{"scene":2}');
    const w = dispatchWindows();
    assert.equal(h.seen[1].search, `?order_start_time=${w.priorityStart}&order_end_time=${w.priorityEnd}`);
    assert.equal(h.seen[2].rawBody, '{"request_from":20,"page_no":1,"page_size":1}');
    assert.equal(h.seen[3].rawBody, JSON.stringify(pickupBody(w)));
    assert.equal(h.seen[4].search, '?biz_type=SELLER_DELIVERY');
    for (const r of h.seen) assert.equal(decodeXsCommon(r.headers['x-s-common']).x3, 'fulfillmentorderark');
    const r = out.result;
    assert.deepEqual(r.tab, { name: 'online-send', label: '在线发货', scene: 20 });
    assert.deepEqual(r.counts, { waiting: 3, nearExpire: 1, overdue: 0 });
    assert.equal(r.tabCounts, null);
    assert.deepEqual(r.priorityShipping, { count: 0, estimatedRefundFen: 0, actualLossFen: 0 });
    assert.deepEqual(r.mergeOrders, { total: 0, read: 0 });
    assert.deepEqual([r.pickup.total, r.pickup.waitPick, r.pickup.cancelled, r.pickup.companies], [0, 0, 0, { zto: '中通速递', jd: '京东快递' }], 'code 200 is the pickup list\'s success');
    assert.equal(r.pickupDiscounts[0].name, '0元寄件');
    assert.equal('orders' in r, false, 'no list unless --list');
    assert.match(r.units.money, /分/);
});

test('shipping --tab self-contact: the tab\'s own counts (scene 3, with the window), the merge list of scene 21, and no pickup requests', async () => {
    const { out, h } = await runWith(shippingCmd, { tab: 'self-contact' }, {});
    assert.deepEqual(requests(h), ['POST fulfillment/order/count', 'POST fulfillment/order/count', 'GET fulfillment/priority/stats', 'POST fulfillment/merge/page']);
    assert.equal(h.seen[0].rawBody, '{"scene":2}', 'every tab asks the header badges');
    assert.equal(h.seen[1].rawBody, JSON.stringify(tabCountBody(dispatchWindows())));
    assert.equal(h.seen[3].rawBody, '{"request_from":21,"page_no":1,"page_size":1}');
    assert.deepEqual(out.result.counts, { waiting: 3, nearExpire: 1, overdue: 0 });
    assert.deepEqual(out.result.tabCounts, { waiting: 2, nearExpire: 0, overdue: 1 });
    assert.equal(out.result.pickup, null);
    assert.equal(out.result.pickupDiscounts, null);
});

test('shipping --list: the tab\'s orders as whitelisted rows, the body as the page sends it, the window verified and the scene reported as unverifiable', async () => {
    const a = order('P800000000000000010', { status: 4, statusDesc: '待发货' });
    const b = order('P800000000000000011', { status: 4, statusDesc: '待发货', orderedAt: daysAgo(3) });
    const { out, h } = await runWith(shippingCmd, { list: true, 'page-size': '5' }, { scenes: { 20: [a, b] } });
    const list = h.seen.find((r) => r.path === 'fulfillment/order/page');
    assert.equal(list.rawBody, JSON.stringify(shippingListBody({ page: 1, pageSize: 5, windows: dispatchWindows(), tab: shippingTab('online-send') })));
    assert.deepEqual(out.result.orders.map((o) => o.packageId), [a.packageId, b.packageId]);
    assert.deepEqual([out.result.total, out.result.read, out.result.complete], [2, 2, true]);
    assert.deepEqual(out.result.ordersFiltersChecked.map((x) => [x.filter, x.verdict, x.rows_checked]), [['window', 'verified', 2], ['scene', 'unverified', 0]]);
    const text = JSON.stringify(out.result);
    for (const secret of ['BUYER', '13800009999', 'ZZZ', 'SF000000000001']) assert.equal(text.includes(secret), false, secret);
    const self = await runWith(shippingCmd, { list: true, tab: 'self-contact' }, { scenes: { 21: [a] } });
    assert.equal(self.h.seen.find((r) => r.path === 'fulfillment/order/page').body.requst_from, 21);
    assert.equal(self.out.result.read, 1);
});

test('shipping --list: an order placed outside the window, or a list missing next to a total, is the platform answering something else', async () => {
    await failsWith(shippingCmd, { list: true }, { scenes: { 20: [order('A')] }, sceneOutside: true }, (e) => mismatch(e) && /outside the window/.test(e.message));
    await failsWith(shippingCmd, { list: true }, { scenes: { 20: [order('A')] }, omitList: true }, (e) => mismatch(e) && /packages/.test(e.message));
    const zero = await runWith(shippingCmd, { list: true }, { omitAtZero: true });
    assert.deepEqual([zero.out.result.total, zero.out.result.complete], [0, true]);
});

test('shipping: merge orders are counted but not shown (their shape is unknown and may hold buyer data) unless --raw; a missing count is a changed answer', async () => {
    const rows = [{ mergeId: 'M1', buyer: BUYER }];
    const { out } = await runWith(shippingCmd, {}, { mergeRows: rows });
    assert.deepEqual([out.result.mergeOrders.total, out.result.mergeOrders.read], [1, 1]);
    assert.equal('rows' in out.result.mergeOrders, false);
    assert.match(out.result.mergeOrders.note, /--raw/);
    assert.equal(JSON.stringify(out.result).includes('BUYER'), false);
    const raw = await runWith(shippingCmd, { raw: true }, { mergeRows: rows });
    assert.equal(raw.out.sensitive, true);
    assert.ok(JSON.stringify(raw.out.result.mergeOrders.rows).includes('BUYER'));
    await failsWith(shippingCmd, {}, { countsAnswer: { waiting_count: 1, near_expire_count: 2 } }, mismatch);
});

test('shipping: an unknown tab is refused before anything is sent (the work-order tabs are not read)', async () => {
    for (const tab of ['waybill', 'manual', 'nope']) {
        const h = await failsWith(shippingCmd, { tab }, {}, usage);
        assert.equal(h.seen.length, 0, tab);
    }
});

// ════════ 电子面单 ════════

test('the e-waybill parsers: the switch needs a boolean new_ebill, the account state two booleans, the lists must be present, the carriers must name themselves', () => {
    assert.deepEqual(billSwitch({ new_ebill: true, new_ebill_template: false, new_ebill_batch_print_size: 10, new_ebill_for_over_sea_time: 1740499200000, junk: 1 }),
        { newEbill: true, newEbillTemplate: false, newEbillBatchPrintSize: 10 });
    for (const bad of [undefined, null, {}, { new_ebill: 'true' }, { new_ebill: 1 }, { new_ebill: null }, { new_ebill: true, cainiao_forbidden_apply: 'yes' }]) assert.throws(() => billSwitch(bad), mismatch, JSON.stringify(bad));
    assert.deepEqual(billHeaders({ newEbill: true }), [['bill-type', 'xhs']]);
    assert.deepEqual(billHeaders({ newEbill: false }), []);
    assert.deepEqual(accountInfo({ need_subscribe: true, need_template: false }), { needSubscribe: true, needTemplate: false });
    for (const bad of [undefined, {}, { need_subscribe: true }, { need_subscribe: 'true', need_template: true }, { need_subscribe: null, need_template: true }]) assert.throws(() => accountInfo(bad), mismatch, JSON.stringify(bad));
    assert.deepEqual(appliedPartners({ cp_list: [] }), { total: 0, rows: [] });
    for (const bad of [undefined, {}, { cp_list: null }, { cp_list: {} }]) assert.throws(() => appliedPartners(bad), mismatch, JSON.stringify(bad));
    assert.equal(appliedPath(), 'edith:/v1/electronic_bill/query_applied_partner_list?channel=partner_subscribe_applied_list');
    const c = deliveryCompanies({ cp_info_list: [{ cp_code: 'zto', cp_name: '中通快递', waybill_type: '1', biz_type: 2, need_verify: false, phone: '95311', icon_url: 'https://example.invalid/z.png', website: 'www.zto.com' }] });
    assert.deepEqual(c, [{ cp_code: 'zto', cp_name: '中通快递', waybill_type: '1', biz_type: 2, need_verify: false, website: 'www.zto.com' }], 'the hotline and the icon are not returned');
    for (const bad of [undefined, {}, { cp_info_list: null }, { cp_info_list: [{ cp_code: 'x' }] }, { cp_info_list: [{ cp_name: 'x' }] }, { cp_info_list: [null] }, { cp_info_list: [{ cp_code: '', cp_name: 'x' }] }]) assert.throws(() => deliveryCompanies(bad), mismatch, JSON.stringify(bad));
});

test('a request header must be a [name, value] pair: a bare "Name: value" string used to be split into its first two characters and sent as a header of its own', () => {
    const site = getSite('ark');
    assert.throws(() => buildRequest({ site, path: 'edith:/x', headers: ['bill-type: xhs'] }), (e) => usage(e) && /pair of strings/.test(e.message));
    for (const bad of [[['a']], [['a', 'b', 'c']], [['', 'v']], [[1, 2]], [null], ['ab']]) assert.throws(() => buildRequest({ site, path: 'edith:/x', headers: bad }), usage, JSON.stringify(bad));
    assert.deepEqual(buildRequest({ site, path: 'edith:/x', headers: [['bill-type', 'xhs']] }).headers, [['bill-type', 'xhs']]);
});

test('waybill: a shop on the new e-waybill gets the bill-type header on the account, applied and carrier requests — WITHOUT it the carrier list is empty; the switch is asked without it', async () => {
    const { out, h } = await runWith(waybillCmd, {}, { newEbill: true });
    assert.deepEqual(requests(h), ['POST v1/electronic_bill/switchgray', 'POST v1/electronic_bill/account/info', 'GET v1/electronic_bill/query_applied_partner_list', 'GET v1/electronic_bill/delivery_company']);
    assert.equal(h.seen[0].rawBody, '{}', 'the switch is asked with {}');
    assert.equal('bill-type' in h.seen[0].headers, false);
    assert.equal(h.seen[1].rawBody, null, 'the account state is asked with no body at all, like the page');
    for (const r of h.seen.slice(1)) assert.equal(r.headers['bill-type'], 'xhs', r.path);
    assert.equal(h.seen[2].search, '?channel=partner_subscribe_applied_list');
    for (const r of h.seen) assert.equal(decodeXsCommon(r.headers['x-s-common']).x3, 'fulfillmentlogisticsark');
    assert.equal(out.result.companies.total, 2);
    assert.equal(out.result.gray.newEbill, true);
    assert.deepEqual(out.result.account, { needSubscribe: true, needTemplate: true });
    assert.deepEqual(out.result.applied, { total: 0 });
    const text = JSON.stringify(out.result);
    assert.equal(text.includes('95338'), false, 'no hotline');
    assert.equal(text.includes('icon_url'), false);
    assert.equal(text.includes('example.invalid'), false, 'no icon link');
    // a shop that is not on the new e-waybill sends no such header
    const old = await runWith(waybillCmd, {}, { newEbill: false });
    assert.equal(old.h.seen.some((r) => 'bill-type' in r.headers), false);
    assert.equal(old.out.result.companies.total, 2);
});

test('waybill: the applied carriers are counted, their rows shown only with --raw (sensitive); a missing switch stops the run before any other request', async () => {
    const rows = [{ cpCode: 'zto', customerAccount: 'ACCOUNT-ZZZ' }];
    const plain = await runWith(waybillCmd, {}, { applied: rows });
    assert.deepEqual(plain.out.result.applied, { total: 1 });
    assert.equal(JSON.stringify(plain.out.result).includes('ACCOUNT-ZZZ'), false);
    assert.equal(plain.out.sensitive, false);
    const raw = await runWith(waybillCmd, { raw: true }, { applied: rows });
    assert.equal(raw.out.sensitive, true);
    assert.equal(raw.out.result.applied.rows[0].customerAccount, 'ACCOUNT-ZZZ');
    const broken = harness((r) => (r.path === 'v1/electronic_bill/switchgray' ? ok({}) : platform()(r)));
    await assert.rejects(() => waybillCmd.run({}, broken.ctx), mismatch);
    assert.deepEqual(broken.seen.map((r) => r.path), ['v1/electronic_bill/switchgray']);
});

// ════════ 物流异常: the pure parts ════════

test('logistics-abnormal filters: status, processed state, types, companies, ids — an unknown one is refused because the platform answers ok and EMPTY', () => {
    const f = logisticsAbnormalFilters({});
    assert.deepEqual([f.status, f.statusIn, f.processed, f.marked, f.types, f.companies, f.orderId, f.expressNo], ['in-progress', [100], 'unprocessed', 0, [], [], '', '']);
    assert.deepEqual(logisticsAbnormalFilters({ status: 'finished' }).statusIn, [200, 998], 'finished is finished AND cancelled, as the page sends it');
    assert.deepEqual(logisticsAbnormalFilters({ status: 'all' }).statusIn, [998, 200, 100]);
    assert.equal(logisticsAbnormalFilters({ processed: 'all' }).marked, null);
    assert.deepEqual(logisticsAbnormalFilters({ type: ['42,104', '42'] }).types, [42, 104]);
    for (const type of ['0', '7', '9999', 'x', '42.5']) assert.throws(() => logisticsAbnormalFilters({ type }), (e) => usage(e) && /empty list/.test(e.message), type);
    for (const opts of [{ status: 'done' }, { processed: 'maybe' }, { 'order-id': 'a b' }, { 'express-no': '' }, { company: 'x'.repeat(41) }, { start: '2026-02-30' }, { start: '2026-09-02', end: '2026-09-01' }]) {
        assert.throws(() => logisticsAbnormalFilters(opts), usage, JSON.stringify(opts));
    }
    assert.deepEqual(Object.keys(ABNORMAL_TYPES).map(Number).sort((a, b) => a - b), [42, 44, 102, 104, 4102, 4104, 4204, 12204, 16226]);
    assert.deepEqual(STATUS_GROUPS.finished, [200, 998]);
});

test('logistics-abnormal bodies: the captures\', key for key; a filter not asked for is left out; whole-day windows are widened by a millisecond because the bounds are exclusive', () => {
    const now = Date.parse('2026-09-29T06:00:00.500Z');
    const f = logisticsAbnormalFilters({}, { now });
    assert.equal(JSON.stringify(abnormalQueryBody(f, { page: 1, pageSize: 10 })),
        `{"page_no":1,"page_size":10,"order_id":"","express_no":"","status":[100],"shipment_start_time":${Math.floor((now - 90 * DAY) / 1000) * 1000},`
        + `"shipment_end_time":${Math.floor(now / 1000) * 1000 + DAY - 1000},"marked":0,"package_finished_flag":0,"need_obtain_order_id":true,"need_obtain_compensate_amount":true}`);
    assert.equal(JSON.stringify(abnormalCountBody(f)),
        `{"status":[100],"marked":0,"shipment_end_time":${Math.floor(now / 1000) * 1000},"shipment_start_time":${Math.floor((now - 90 * DAY) / 1000) * 1000},"package_finished_flag":0,"need_obtain_order_id":true,"need_obtain_compensate_amount":true}`);
    const g = logisticsAbnormalFilters({ status: 'all', processed: 'all', type: '42', company: 'zto', 'order-id': 'P1', start: '2026-09-01', end: '2026-09-02' }, { now });
    const q = abnormalQueryBody(g, { page: 2, pageSize: 50 });
    assert.deepEqual(Object.keys(q), ['page_no', 'page_size', 'order_id', 'express_no', 'status', 'shipment_start_time', 'shipment_end_time', 'express_company_code', 'abnormal_type', 'package_finished_flag', 'need_obtain_order_id', 'need_obtain_compensate_amount']);
    assert.equal(q.shipment_start_time, Date.parse('2026-09-01T00:00:00.000+08:00') - 1);
    assert.equal(q.shipment_end_time, Date.parse('2026-09-02T23:59:59.999+08:00') + 1);
    assert.equal('marked' in q, false, 'both processed states: no marked at all');
    for (const bad of [{ page: 0, pageSize: 10 }, { page: 1, pageSize: 101 }, { page: 1, pageSize: 0 }]) assert.throws(() => abnormalQueryBody(f, bad), usage, JSON.stringify(bad));
});

test('logistics-abnormal answers: counts need a number for the total and for every type; the list is left out only next to a count of 0; a record must name itself', () => {
    const counts = { total: 3, collect_warn_count: 1, collect_timeout_count: 0, collect_transport_warn_count: 0, collect_transport_timeout_count: 0, logistics_standstill_warn_count: 0, logistics_standstill_count: 2, delivery_sign_timeout_count: 0, logistics_route_timeout_count: 0, return_reject_count: 0 };
    const c = abnormalCounts(counts);
    assert.equal(c.total, 3);
    assert.equal(c.byType.length, 9);
    assert.deepEqual(c.byType.find((x) => x.type === 104), { type: 104, label: '物流停滞', key: 'logistics_standstill_count', count: 2 });
    for (const drop of ['total', 'collect_warn_count', 'return_reject_count']) assert.throws(() => abnormalCounts({ ...counts, [drop]: undefined }), mismatch, drop);
    assert.throws(() => abnormalCounts({ ...counts, total: '3' }), mismatch);
    assert.throws(() => abnormalCounts(undefined), mismatch);
    assert.deepEqual(abnormalListOf({ count: 0 }), [], 'a count of 0 and no list: nothing to list');
    for (const bad of [{ count: 2 }, { count: 2, data: null }, { count: 2, data: {} }, {}, undefined]) assert.throws(() => abnormalListOf(bad), mismatch, JSON.stringify(bad));
    const good = lrec('L001');
    assert.equal(abnormalListOf({ count: 1, data: [good] }).length, 1);
    for (const drop of ['id', 'abnormal_type', 'status', 'marked', 'shipment_create_time', 'order_id', 'express_company_code']) {
        assert.throws(() => abnormalListOf({ count: 1, data: [{ ...good, [drop]: undefined }] }), mismatch, drop);
    }
});

test('counts and list: comparable only when nothing narrower than a type was asked; types are summed', () => {
    const counts = abnormalCounts({ total: 3, collect_warn_count: 1, collect_timeout_count: 0, collect_transport_warn_count: 0, collect_transport_timeout_count: 0, logistics_standstill_warn_count: 0, logistics_standstill_count: 2, delivery_sign_timeout_count: 0, logistics_route_timeout_count: 0, return_reject_count: 0 });
    assert.deepEqual(countsCheck(counts, logisticsAbnormalFilters({}), 3), { comparable: true, expected: 3, listTotal: 3, agrees: true });
    assert.deepEqual(countsCheck(counts, logisticsAbnormalFilters({ type: '42,104' }), 3), { comparable: true, expected: 3, listTotal: 3, agrees: true });
    assert.equal(countsCheck(counts, logisticsAbnormalFilters({ type: '104' }), 3).agrees, false);
    for (const opts of [{ company: 'zto' }, { 'order-id': 'P1' }, { 'express-no': 'E1' }]) assert.equal(countsCheck(counts, logisticsAbnormalFilters(opts), 1).comparable, false, JSON.stringify(opts));
});

test('the type table keeps "no time limit" as null, not 0 minutes; the company list needs unique codes; an unknown company is refused with a hint for a case slip', () => {
    const t = delayTable({ abnormal_delay_time_dto_list: [{ code: 42, name: 'n', target_type: 1, delay_time_min_list: [1440] }, { code: 16226, name: 'm' }] });
    assert.deepEqual(t, [{ code: 42, name: 'n', targetType: 1, delayMinutes: [1440] }, { code: 16226, name: 'm', targetType: null, delayMinutes: null }]);
    for (const bad of [{}, { abnormal_delay_time_dto_list: null }, { abnormal_delay_time_dto_list: [{ code: '42', name: 'n' }] }, { abnormal_delay_time_dto_list: [{ code: 42, name: 'n', delay_time_min_list: ['x'] }] }]) assert.throws(() => delayTable(bad), mismatch, JSON.stringify(bad));
    assert.deepEqual(companyList([{ code: 'zto', name: '中通' }]), [{ code: 'zto', name: '中通' }]);
    for (const bad of [{}, [{ code: 'a' }], [{ code: 'a', name: 'x' }, { code: 'a', name: 'y' }], [null], [{ code: '', name: 'x' }]]) assert.throws(() => companyList(bad), mismatch, JSON.stringify(bad));
    assert.deepEqual(assertCompanies(['zto'], COMPANIES), ['zto']);
    assert.throws(() => assertCompanies(['ZTO'], COMPANIES), (e) => usage(e) && /case-sensitive/.test(e.message) && /Did you mean: ZTO → zto/.test(e.hint ?? e.message + JSON.stringify(e)));
    assert.throws(() => assertCompanies(['zto', 'nosuch'], COMPANIES), (e) => usage(e) && /nosuch/.test(e.message));
});

test('checkAbnormalRows: every filter is checked on every row; a row the platform should not have returned is an error; the shipment window is exclusive at both ends', () => {
    const f = logisticsAbnormalFilters({ type: '42', company: 'zto', 'order-id': 'P800000000000000101' }, { now: Date.now() });
    const row = lrec('L001', { order_id: 'P800000000000000101' });
    const e = checkAbnormalRows([row], f);
    assert.deepEqual(e.map((x) => [x.filter, x.verdict, x.rows_checked]), [['status', 'verified', 1], ['processed', 'verified', 1], ['type', 'verified', 1], ['company', 'verified', 1], ['order id', 'verified', 1], ['window', 'verified', 1]]);
    for (const [why, bad] of [['status', { status: 200 }], ['processed', { marked: 1 }], ['type', { abnormal_type: 104 }], ['company', { express_company_code: 'ZTO' }], ['order id', { order_id: 'P2' }], ['window start', { shipment_create_time: f.window.startMs }], ['window end', { shipment_create_time: f.window.listEndMs }]]) {
        assert.throws(() => checkAbnormalRows([{ ...row, ...bad }], f), (x) => mismatch(x) && /does not satisfy/.test(x.message), why);
    }
    const g = logisticsAbnormalFilters({ 'express-no': 'YT000000000099' });
    assert.equal(checkAbnormalRows([lrec('L001')], g).find((x) => x.filter === 'express number').verdict, 'verified');
    assert.equal(checkAbnormalRows([{ ...lrec('L001'), express_no: undefined }], g).find((x) => x.filter === 'express number').verdict, 'unverified', 'a row without the waybill number cannot be checked on it');
    assert.throws(() => checkAbnormalRows([lrec('L001', { express_no: 'OTHER' })], g), mismatch);
    assert.equal(checkAbnormalRows([], f)[0].verdict, 'unverified');
    assert.equal(JSON.stringify(checkAbnormalRows([lrec('L001')], g)).includes('YT000000000099'), false, 'the waybill number is not echoed in the report');
});

test('an abnormal-logistics row for a caller: no waybill number, no seller id', () => {
    const row = abnormalRow(lrec('L001'));
    assert.equal('express_no' in row, false);
    assert.equal('seller_id' in row, false);
    assert.equal(row.id, 'L001');
    assert.equal(JSON.stringify(row).includes('YT000000000099'), false);
});

// ════════ 物流异常: the command ════════

test('logistics-abnormal (default view): counts, then the list — the captured bodies, the platform\'s own counts agree with the list, signed as the logistics app', async () => {
    const { out, h } = await runWith(logisticsCmd, {}, {});
    assert.deepEqual(requests(h), ['POST logistics/abnormal/count', 'POST logistics/abnormal/query']);
    assert.deepEqual(Object.keys(h.seen[0].body), ['status', 'marked', 'shipment_end_time', 'shipment_start_time', 'package_finished_flag', 'need_obtain_order_id', 'need_obtain_compensate_amount']);
    assert.deepEqual(Object.keys(h.seen[1].body).slice(0, 8), ['page_no', 'page_size', 'order_id', 'express_no', 'status', 'shipment_start_time', 'shipment_end_time', 'marked']);
    assert.equal(h.seen[1].rawBody, JSON.stringify(h.seen[1].body));
    for (const r of h.seen) assert.equal(decodeXsCommon(r.headers['x-s-common']).x3, 'fulfillmentlogisticsark');
    const r = out.result;
    assert.deepEqual(r.abnormalLogistics.map((x) => x.id), ['L001', 'L002']);
    assert.equal(r.counts.total, 2);
    assert.deepEqual(r.countsCheck, { comparable: true, expected: 2, listTotal: 2, agrees: true });
    assert.deepEqual([r.total, r.read, r.complete], [2, 2, true]);
    assert.ok(r.filtersChecked.every((x) => x.verdict === 'verified'));
    const text = JSON.stringify(r);
    assert.equal(text.includes('YT000000000099'), false, 'no waybill number');
    assert.equal(text.includes('SELLER-ID-0123456789'), false, 'no seller id');
    assert.equal(out.sensitive, false);
});

test('logistics-abnormal --status finished / --processed / --type / --company: the platform\'s counts and the list follow the filter; the checks hold', async () => {
    const fin = await runWith(logisticsCmd, { status: 'finished', processed: 'all' }, {});
    assert.deepEqual(fin.out.result.abnormalLogistics.map((x) => x.id), ['L003', 'L004']);
    assert.deepEqual(fin.out.result.countsCheck, { comparable: true, expected: 2, listTotal: 2, agrees: true });
    const proc = await runWith(logisticsCmd, { status: 'finished', processed: 'processed' }, {});
    assert.deepEqual(proc.out.result.abnormalLogistics.map((x) => x.id), ['L003']);
    const typed = await runWith(logisticsCmd, { type: '104' }, {});
    assert.deepEqual(typed.out.result.abnormalLogistics.map((x) => x.id), ['L002']);
    assert.deepEqual(typed.out.result.countsCheck, { comparable: true, expected: 1, listTotal: 1, agrees: true });
    const comp = await runWith(logisticsCmd, { company: 'yuantong' }, {});
    assert.deepEqual(comp.out.result.abnormalLogistics.map((x) => x.id), ['L002']);
    assert.equal(comp.out.result.countsCheck.comparable, false, 'the counts do not know the company');
    assert.deepEqual(requests(comp.h), ['POST package/logistics/companies', 'POST logistics/abnormal/count', 'POST logistics/abnormal/query'], 'the company list is read first to validate the code');
    assert.equal('marked' in proc.h.seen[1].body, true);
    assert.equal('marked' in fin.h.seen[1].body, false, 'both processed states: no marked at all');
});

test('logistics-abnormal: an unknown company is refused AFTER reading the platform\'s list and BEFORE the count and list (an unknown code answers empty); a case slip gets a hint', async () => {
    const h = await failsWith(logisticsCmd, { company: 'ZTO' }, {}, (e) => usage(e) && /not in the platform's logistics-company list/.test(e.message));
    assert.deepEqual(requests(h), ['POST package/logistics/companies']);
    const g = await failsWith(logisticsCmd, { company: 'nosuch' }, {}, usage);
    assert.deepEqual(requests(g), ['POST package/logistics/companies']);
    for (const opts of [{ type: '9' }, { status: 'x' }, { processed: 'x' }, { start: '2026-13-01' }, { 'page-size': '101' }]) assert.equal((await failsWith(logisticsCmd, opts, {}, usage)).seen.length, 0, JSON.stringify(opts));
});

test('logistics-abnormal: a list omitted at count 0 is an empty result; omitted next to a count is a changed answer; the counts and the list disagreeing is reported', async () => {
    const empty = await runWith(logisticsCmd, { 'order-id': 'P-NOPE' }, {});
    assert.deepEqual([empty.out.result.total, empty.out.result.read, empty.out.result.complete], [0, 0, true]);
    assert.deepEqual(empty.out.result.filtersChecked.map((x) => x.verdict), ['unverified', 'unverified', 'unverified', 'unverified'], 'an empty answer checks nothing, and says so');
    const off = await runWith(logisticsCmd, {}, { countOff: 2 });
    assert.equal(off.out.result.countsCheck.agrees, false);
    assert.equal(off.out.result.complete, false);
    assert.ok(off.out.result.problems.some((p) => /counts say 4/.test(p)));
    assert.ok(off.h.notes.some((n) => /\[INCOMPLETE\]/.test(n)));
});

test('logistics-abnormal: if the platform ignores the type filter the rows are caught, not returned as a smaller list', async () => {
    await failsWith(logisticsCmd, { type: '42' }, { ignoreLogiType: true }, (e) => mismatch(e) && /does not satisfy --type 42/.test(e.message));
});

test('logistics-abnormal --start/--end: whole Beijing days on the shipment time — the platform\'s bounds are exclusive, so the window is widened by a millisecond and the day\'s own first and last millisecond are inside', async () => {
    const day = '2026-09-10';
    const startMs = Date.parse(`${day}T00:00:00.000+08:00`);
    const endMs = Date.parse(`${day}T23:59:59.999+08:00`);
    const at = (ms, id) => lrec(id, { shipment_create_time: ms });
    const logi = [at(startMs - 1, 'L100'), at(startMs, 'L101'), at(startMs + 1, 'L102'), at(endMs, 'L103'), at(endMs + 1, 'L104')];
    const { out, h } = await runWith(logisticsCmd, { start: day, end: day, processed: 'all', status: 'all' }, { logi });
    assert.deepEqual(out.result.abnormalLogistics.map((x) => x.id), ['L101', 'L102', 'L103'], 'the last millisecond of the day before and the first of the day after are outside');
    assert.equal(h.seen[1].body.shipment_start_time, startMs - 1);
    assert.equal(h.seen[1].body.shipment_end_time, endMs + 1);
    assert.equal(out.result.filtersChecked.find((x) => x.filter === 'window').verdict, 'verified');
    assert.deepEqual(out.result.filters.window, { start: day, end: day });
    assert.equal(out.result.countsCheck.agrees, true);
});

test('logistics-abnormal: a list answer without its count is a changed answer (the paging needs the total)', async () => {
    const h = harness((r) => {
        const a = platform()(r);
        if (r.path === 'logistics/abnormal/query') delete a.data.count;
        return a;
    });
    await assert.rejects(() => logisticsCmd.run({}, h.ctx), (e) => mismatch(e));
});

test('logistics-abnormal --raw returns the records whole (waybill number, seller id), sensitive and warned; --config and --companies add the tables', async () => {
    const { out, h } = await runWith(logisticsCmd, { raw: true, config: true, companies: true }, {});
    assert.equal(out.sensitive, true);
    assert.ok(JSON.stringify(out.result.abnormalLogistics).includes('YT000000000099'));
    assert.ok(h.notes.some((n) => /\[RAW\]/.test(n)));
    assert.deepEqual(out.result.typeTable.map((x) => x.code), [42, 16226]);
    assert.equal(out.result.typeTable[1].delayMinutes, null);
    assert.deepEqual(out.result.companies, COMPANIES);
    assert.deepEqual(requests(h), ['POST package/logistics/companies', 'POST logistics/abnormal/count', 'POST logistics/abnormal/query', 'POST logistics/abnormal/delaytime/query']);
    assert.equal(h.seen[3].rawBody, '{}', 'the type table is asked with {}');
    assert.equal(h.seen[0].rawBody, null, 'the company list is asked with no body');
});

// ════════ the same commands over HTTP on a session file, no browser ════════

function sessionFile(body) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xhs-shipping-'));
    const f = path.join(dir, 'session.json');
    fs.writeFileSync(f, typeof body === 'string' ? body : JSON.stringify(body), { mode: 0o600 });
    return f;
}
const GOOD = { session: { cookie: 'a1=A1VALUE0123456789abc; web_session=WEBSESSION0123456789', a1: 'A1VALUE0123456789abc', b1: 'B1FINGERPRINT0123456', accessToken: 'AT-TOKEN0123456789' } };

test('the four commands run over HTTP on a session file without touching the browser: signed by this process as their own app, the session\'s cookie sent, 401 is a lost login (77)', async () => {
    const chrome = await fakeChrome();
    try {
        const sent = [];
        const handler = platform();
        const ctx = { env: { XHS_CDP_ENDPOINT: chrome.endpoint }, note() {}, httpSend: async (r) => {
            const u = new URL(r.url);
            const entry = { method: r.method, path: u.pathname.replace('/api/edith/', ''), search: u.search, body: r.body ? JSON.parse(r.body) : null, headers: r.headers };
            sent.push(entry);
            const answer = handler(entry);
            return { statusCode: answer.__status ?? 200, headers: {}, body: JSON.stringify(answer) };
        } };
        const file = sessionFile(GOOD);
        const opts = { transport: 'http', 'session-file': file };
        assert.equal((await shippingCmd.run({ ...opts, list: true }, ctx)).result.counts.waiting, 3);
        assert.equal((await abnormalCmd.run({ ...opts, status: 'finished' }, ctx)).result.total, 1);
        assert.equal((await waybillCmd.run(opts, ctx)).result.companies.total, 2, 'the bill-type header goes out over HTTP too');
        assert.equal((await logisticsCmd.run(opts, ctx)).result.total, 2);
        const apps = new Map(sent.map((r) => [r.path, decodeXsCommon(r.headers['x-s-common']).x3]));
        assert.equal(apps.get('fulfillment/order/count'), 'fulfillmentorderark');
        assert.equal(apps.get('fulfillment/order_stats'), 'fulfillmentorderark');
        assert.equal(apps.get('v1/electronic_bill/delivery_company'), 'fulfillmentlogisticsark');
        assert.equal(apps.get('logistics/abnormal/query'), 'fulfillmentlogisticsark');
        for (const r of sent) {
            assert.ok(r.headers['x-s'] && r.headers['x-s-common'] && r.headers['x-t'], `${r.path}: md5 apps are signed by this process`);
            assert.ok(r.headers.cookie.includes('a1=A1VALUE0123456789abc'));
        }
        assert.equal(sent.find((r) => r.path === 'v1/electronic_bill/delivery_company').headers['bill-type'], 'xhs');
        assert.equal(chrome.count(), 0, 'the debugging port was not touched');
        const refused = { env: { XHS_CDP_ENDPOINT: chrome.endpoint }, note() {}, httpSend: async () => ({ statusCode: 401, headers: {}, body: '' }) };
        for (const cmd of [shippingCmd, abnormalCmd, waybillCmd, logisticsCmd]) await assert.rejects(() => cmd.run(opts, refused), (e) => e.code === 'SESSION_EXPIRED' && e.exitCode === 77);
        assert.equal(chrome.count(), 0, 'none of it fell back to the browser');
        await assert.rejects(() => shippingCmd.run({ transport: 'http', 'session-file': sessionFile('not json') }, ctx), usage);
    } finally { await chrome.close(); }
});

test('through the CLI: a bad request exits 2 without connecting to the browser, and the commands are listed', async () => {
    const chrome = await fakeChrome();
    try {
        for (const argv of [['shipping', '--tab', 'manual'], ['shipping-abnormal', '--type', '9'], ['shipping-abnormal', '--status', 'x'], ['shipping-abnormal', '--compensated', '--type', '1'],
            ['logistics-abnormal', '--type', '7'], ['logistics-abnormal', '--status', 'x'], ['logistics-abnormal', '--start', '2026-02-30'], ['shipping', '--page-size', '0']]) {
            const r = await cli(argv, { XHS_CDP_ENDPOINT: chrome.endpoint });
            assert.equal(r.code, 2, argv.join(' '));
            assert.match(r.stderr, /\[USAGE\]/);
        }
        assert.equal(chrome.count(), 0);
        const help = await cli(['--help'], {});
        for (const re of [/shipping +发货管理/, /shipping-abnormal +发货异常/, /waybill +电子面单/, /logistics-abnormal +物流异常/]) assert.match(help.stdout, re);
        for (const c of ['shipping', 'shipping-abnormal', 'waybill', 'logistics-abnormal']) {
            const r = await cli([c, '--help'], {});
            assert.equal(r.code, 0);
            assert.match(r.stdout, /read only/);
        }
    } finally { await chrome.close(); }
});

// ════════ what these commands must never do ════════

test('none of the four commands builds a write, an export, a decrypt or a fee quote: their sources name no such path, and the writes of these pages are not reads', () => {
    const files = ['../src/ark/shipping.mjs', '../src/ark/waybill.mjs', '../src/ark/logistics-abnormal.mjs', '../src/commands/shipping.mjs', '../src/commands/shipping-abnormal.mjs', '../src/commands/waybill.mjs', '../src/commands/logistics-abnormal.mjs'];
    for (const f of files) {
        const src = fs.readFileSync(new URL(f, import.meta.url), 'utf8')
            .split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');                     // comments explain what is NOT built; code must not build it
        for (const forbidden of [/estimateminfee/, /abnormal\/mark/, /\/export/, /plaintext/, /decrypt/, /\/apply['"`]/, /\/dispatch/, /callPlatform\(/, /\.request\(/]) {
            assert.equal(forbidden.test(src), false, `${f} mentions ${forbidden}`);
        }
    }
    for (const w of ['logistics/abnormal/mark', 'pickup/estimateminfee', 'fulfillment/workorder/list', 'v1/electronic_bill/apply']) assert.equal(isReadRequest('POST', `/api/edith/${w}`), false, w);
});
