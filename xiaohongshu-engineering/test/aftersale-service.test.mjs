// 售后 beyond the list and the detail — the reason and status DICTIONARIES, a return's package TRACKING and the SERVICE INDICATORS — against a simulated platform that copies what
// the real one did (docs/VALIDATION.md §二十六): the reason list IGNORES its return_types parameter, the tracking of an unknown id is a server error, the tracking of a return with
// no shipment is code 0 / success false / "无需获取轨迹", a shipment out for delivery has an EMPTY current_status_desc, the indicator block answers only the page's three periods and
// leaves a metric out when it has no value. What is asserted is what the commands send (method, path, query, body, signing — the block is the data-centre gateway signed as THIS
// app), what they return or refuse, and that no waybill number, phone, courier or address is in a default output.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { HttpTransport } from '../src/http.mjs';
import { normalizeSession } from '../src/session.mjs';
import { decodeXsCommon, profileForPath } from '../src/sign.mjs';
import { isReadRequest } from '../src/read-guard.mjs';
import { readPlatform } from '../src/platform.mjs';
import { buildRequest } from '../src/request.mjs';
import { getSite } from '../src/sites.mjs';
import { AFTERSALE_TABS, RETURN_STATUS } from '../src/ark/aftersales.mjs';
import {
    INDICATORS, INDICATOR_BLOCK, INDICATOR_DATES, NO_TRACKING_MESSAGE, NO_TRACKING_REFUSAL, SERVICE_PATHS, abnormalStandard, diagnosisOf, indicatorBody, indicatorPeriod, indicatorQuery, indicatorReport,
    reasonFilters, reasonGroups, reasonList, reasonsQuery, selectReasons, statusAgreement, statusList, trackingOf, trackingOwner, trackingPath,
} from '../src/ark/aftersale-service.mjs';
import { flattenRow } from '../src/ark/datacenter.mjs';
import * as reasonsCmd from '../src/commands/aftersale-reasons.mjs';
import * as trackingCmd from '../src/commands/aftersale-tracking.mjs';
import * as indicatorsCmd from '../src/commands/aftersale-indicators.mjs';
import * as listCmd from '../src/commands/aftersales.mjs';
import { cli, fakeChrome } from './support/cli.mjs';

const session = normalizeSession({ cookie: 'a1=A1VALUE0123456789abc', a1: 'A1VALUE0123456789abc', b1: 'B1FINGERPRINT0123456', accessToken: 'AT-TOKEN0123456789' });

// ── fixtures ──

const ok = (data) => ({ code: 0, success: true, msg: 'ok', data });
const R = { moving: 'R900000000000001', out: 'R900000000000002', done: 'R900000000000003', refundOnly: 'R900000000000004', backwards: 'R900000000000005', stale: 'R900000000000006', wrongOrder: 'R900000000000007' };
const ret = (id, over = {}) => ({
    returns_id: id, package_id: `P${id.slice(1)}`, status: 3, return_type: 1, time: Date.parse('2026-09-10T10:00:00+08:00'), deadline_for_sort: 0, skus: [], ...over,
});
const RETURNS = [ret(R.moving), ret(R.out), ret(R.done, { status: 4 }), ret(R.refundOnly, { status: 4, return_type: 5 }), ret(R.backwards), ret(R.stale), ret(R.wrongOrder)];

const SECRET = { courier: 'COURIER-NAME-ZZZ', phone: '13800008888', address: 'ADDRESS-ZZZ-9F', waybill: 'SF-SECRET-0001', returnPhone: '13800001111', pkg: 'PKG-SECRET-1' };
const ev = (at, node, sub, subDesc, over = {}) => ({
    node_id: node, sub_node_id: sub, node_desc: '', sub_node_desc: subDesc, event_at: at, location: { city_name: '测试市' }, shipment_type: 6, icon_tag: false, tracking_partner_sync_at: at,
    event_desc: `快件交给【${SECRET.courier}，电话：${SECRET.phone}】，送到 ${SECRET.address}`, ...over,
});
const shipment = (records, over = {}) => ({
    express_company_code: 'shunfeng', express_company_name: '顺丰速运', express_no: SECRET.waybill, package_id: SECRET.pkg, whcode: '', current_status: '35_10', current_status_desc: '运输中',
    is_shipped: false, shipment_type: 6, update_at: '2026-09-19 09:06:54', records, ...over,
});
const MOVING = [ev('2026-09-19 08:00:00', 35, 10, '运输中'), ev('2026-09-18 20:00:00', 35, 10, '运输中'), ev('2026-09-18 10:00:00', 35, 5, '已揽收')];
const trackingData = (id, s) => ({ after_sale: { returns_id: id, return_phone: SECRET.returnPhone, return_address: SECRET.address }, shipment: s });

const REASONS = [
    { value: 1, name: '买错了/不适合自己(遗留)', upper: '', reason_category_id: -1, note_needed: true, desc_needed: true, reason_duty_owner: 2, version: 1 },                 // legacy: no return_types
    { value: 600073, name: '破损(已收货)', upper: '破损', reason_category_id: 125, return_types: [4], seller_types: [2], note_needed: false, photo_needed: true, reason_duty_owner: 2, version: 1, sort_id: 9999 },
    { value: 600074, name: '破损(未收到)', upper: '破损', reason_category_id: 126, return_types: [3], note_needed: false, reason_duty_owner: 2, version: 1, sort_id: 9999 },
    { value: 600095, name: '地址/信息填写错误(未发货)', upper: '地址/信息填写错误', reason_category_id: 134, return_types: [5], version: 1, sort_id: 9999 },
    { value: 800081, name: '商家协商取消订单(未发货)', upper: '其他', reason_category_id: 137, return_types: [1, 4, 5], version: 1, sort_id: 9999 },
    { value: 2, name: '不想要了(遗留)', upper: '', reason_category_id: -1, version: 1 },                                                                                 // legacy
];
const STATUSES = [[0, '已创建'], [1, '待审核'], [2, '待寄回'], [3, '待收货'], [4, '售后完成'], [5, '售后取消'], [6, '售后关闭'], [9, '已拒绝'], [9001, '商家拒绝收货'], [12, '待商家寄回'], [13, '待用户收货'], [14, '平台介入中'], [9999, '已删除']]
    .map(([status, status_name]) => ({ status, status_name }));

const METRICS = {
    sellerRejectReturnsTmlRtnCnt: 2, returnsPlatformInterfereTmlRtnCnt: 0, returnsRefundOverdueTmlRtnCnt: 1,
    sellerRejectReturnsTmlRtnRate: 0.05, returnAuditReceiveOverdueReturnsTmlRtnRate: 0.0714, returnRefundSellerOverdueRate: 0.0909, justRefundAduitOverdueRate: 0, avgRefundReciveDuration: 9.97, avgRefundAuditDuration: 1.5,
    sellerRejectReturnsFirstCategoryAvg: 0.0054, sellerRejectReturnsFirstCategoryEx: 0.9992, returnAuditReceiveOverdueReturnsFirstCategoryAvg: 0.0161, returnAuditReceiveOverdueReturnsFirstCategoryEx: 0.1775,
    returnRefundAduitOverdueReturnsFirstCategoryAvg: 0.028, returnRefundAduitOverdueReturnsFirstCategoryEx: 0.2275, justRefundAduitOverdueReturnsFirstCategoryAvg: 0.0066, justRefundAduitOverdueReturnsFirstCategoryEx: 0.9972,
    refundReceiveDurationFirstCategoryAvg: 12.97, refundReceiveDurationFirstCategoryEx: 0.3985, refundAuditDurationFirstCategoryAvg: 1.68, refundAuditDurationFirstCategoryEx: 0.906,
    refundSuccessPkgNum: 9, dtm: 20260928,
};
const cellRow = (metrics, drop = []) => Object.fromEntries(Object.entries(metrics).filter(([k]) => !drop.includes(k)).map(([k, v]) => [k, /Cnt$|Num$|dtm/.test(k) || /Rate$/.test(k) ? { value: v, ratio: null } : { value: v }]));
const block = (metrics = METRICS, drop = []) => ({
    blockKey: INDICATOR_BLOCK, blockName: '售后', blockType: 'single_data', count: 0, data: [cellRow(metrics, drop)], statisticsDate: '20260928',
    meta: { metrics: Object.keys(metrics).map((key) => ({ key, name: `name of ${key}` })) },
});

// ── the simulated platform ──

/** cfg: reasons, statuses, tracking (id → {refusal} | {data} | {serverError}), returns, block (custom block list), noBlock, standard, diagnosis */
function platform(cfg = {}) {
    const returns = cfg.returns ?? RETURNS;
    const tracking = cfg.tracking ?? {
        [R.moving]: { data: trackingData(R.moving, shipment(MOVING)) },
        [R.out]: { data: trackingData(R.out, shipment([ev('2026-09-19 09:00:00', 35, 12, '派件中'), ...MOVING], { current_status: '35_12', current_status_desc: '' })) },
        [R.done]: { data: trackingData(R.done, shipment([ev('2026-09-19 10:00:00', 35, 20, '已签收'), ...MOVING], { current_status: '35_20', current_status_desc: '已签收' })) },
        [R.refundOnly]: { refusal: true },
        [R.backwards]: { data: trackingData(R.backwards, shipment([MOVING[2], MOVING[0]])) },                                       // oldest first: not what the platform sends
        [R.stale]: { data: trackingData(R.stale, shipment(MOVING, { current_status: '35_20' })) },                                   // current_status is not the newest event
        [R.wrongOrder]: { data: trackingData('R000000000000000', shipment(MOVING)) },                                                // answers another order
    };
    return (r) => {
        const key = `${r.method} ${r.path}`;
        if (key === 'GET after-sales/returns/v3') {
            const q = new URLSearchParams(r.search);
            const kw = (q.get('keywords') ?? '').split(',').filter(Boolean);
            const rows = returns.filter((x) => kw.length === 0 || kw.includes(x.returns_id) || kw.includes(x.package_id));
            return ok({ total_count: rows.length, after_sales: rows, ...Object.fromEntries(Object.values(AFTERSALE_TABS).map((t) => [t.count, 0])) });
        }
        if (key === 'GET after-sales/returns/return-reasons/v1') return ok({ reasons: cfg.reasons ?? REASONS });          // the parameter is never looked at
        if (key === 'POST after-sales/available_returns_status/list') return ok(cfg.statuses ?? STATUSES);
        if (r.method === 'GET' && r.path.startsWith('after-sale/tracking/')) {
            const id = r.path.split('/')[2];
            const t = tracking[id];
            if (!t) return { __status: 500, code: -1, success: false, msg: '[服务端处理失败] Internal error processing [getTrackingV2] SysException', data: null };       // an unknown id
            if (t.refusal) {
                // the answer as the platform gave it for a return with no return shipment: HTTP 200, code 0, success false, the words, and the after_sale of THIS return — or a variant
                const v = t.refusal === true ? {} : t.refusal;
                const body = { code: 0, success: false, msg: NO_TRACKING_MESSAGE, data: v.noAfterSale ? {} : { after_sale: { returns_id: v.owner ?? id, ...(v.package ? { package_id: v.package } : {}) } } };
                return v.status ? { __status: v.status, ...body } : body;
            }
            return ok(t.data);
        }
        if (key === 'POST butterfly/data') {
            const el = r.body.requestBody.blockElements[0];
            if (cfg.noBlock || !el.filterMap.dateType) return ok([]);                                                                 // no dateType: ok and no block
            if (![1, 2, 3].includes(el.filterMap.dateType)) return { code: -1, success: false, message: '服务异常，请稍后重试！' };
            return ok(cfg.block ?? [block()]);
        }
        if (key === 'GET after-sales/merchant_data_abnormal_standard') return ok(cfg.standard ?? { merchant_data_abnormal_standard_list: [{ greater_than_base_level_rate: 1.5, less_than_rank_rate: 0.2 }, { greater_than_base_level_rate: 3, less_than_rank_rate: 0.1 }] });
        if (key === 'GET after-sales/merchant_data_diagnosis') return ok(cfg.diagnosis ?? { merchant_data_diagnosis_list: [] });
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
const usage = (e) => e.code === 'USAGE' && e.exitCode === 2;
const mismatch = (e) => e.code === 'SCHEMA_MISMATCH';
const leaks = (out) => Object.entries({ courier: SECRET.courier, phone: SECRET.phone, address: SECRET.address, waybill: SECRET.waybill, returnPhone: SECRET.returnPhone, pkg: SECRET.pkg, eventText: '快件交给' }).filter(([, v]) => JSON.stringify(out).includes(v)).map(([k]) => k);

// ════════ the dictionaries ════════

test('the reason list: every entry has a unique numeric value and a name, return_types is a list of numbers when it is there — a changed answer is refused', () => {
    assert.equal(reasonList({ reasons: REASONS }).length, 6);
    for (const bad of [undefined, {}, { reasons: null }, { reasons: {} }, { reasons: [{ name: 'x' }] }, { reasons: [{ value: 1 }] }, { reasons: [{ value: '1', name: 'x' }] }, { reasons: [{ value: 1, name: '' }] }, { reasons: [null] },
        { reasons: [{ value: 1, name: 'a' }, { value: 1, name: 'b' }] }, { reasons: [{ value: 1, name: 'a', return_types: 1 }] }, { reasons: [{ value: 1, name: 'a', return_types: ['1'] }] }]) {
        assert.throws(() => reasonList(bad), mismatch, JSON.stringify(bad));
    }
    assert.deepEqual(reasonsQuery(), { return_types: '1' }, 'the request is the page\'s, parameter included');
});

test('reason filters are applied on the rows (the platform ignores the parameter): a return type the page has, a name fragment; legacy reasons with no return_types are in no type\'s list and are counted', () => {
    for (const bad of ['0', '6', 'x', '1.5', '-1']) assert.throws(() => reasonFilters({ 'return-type': bad }), (e) => usage(e) && /--return-type must be one of/.test(e.message), bad);
    assert.throws(() => reasonFilters({ name: '  ' }), usage);
    assert.deepEqual(reasonFilters({ 'return-type': ['1', '5'], name: ' 破损 ' }), { returnType: 5, name: '破损' });
    const all = reasonList({ reasons: REASONS });
    const t4 = selectReasons(all, reasonFilters({ 'return-type': '4' }));
    assert.deepEqual(t4.reasons.map((r) => r.value), [600073, 800081]);
    assert.deepEqual([t4.filtersChecked[0].verdict, t4.filtersChecked[0].rows_checked], ['verified', 2]);
    assert.match(t4.notes[0], /2 of 6 reasons have no return_types/);
    assert.deepEqual(selectReasons(all, reasonFilters({ name: '破损' })).reasons.map((r) => r.value), [600073, 600074]);
    assert.deepEqual(selectReasons(all, reasonFilters({ 'return-type': '3', name: '破损' })).reasons.map((r) => r.value), [600074]);
    const none = selectReasons(all, reasonFilters({ 'return-type': '2' }));
    assert.deepEqual([none.reasons.length, none.filtersChecked[0].verdict, none.filtersChecked[0].unverifiable[0].reason], [0, 'unverified', 'no_rows'], 'a filter that matched nothing checks nothing, and says so');
    assert.deepEqual(selectReasons(all, reasonFilters({})).filtersChecked, []);
    assert.deepEqual(reasonGroups(all), [{ upper: '', count: 2 }, { upper: '破损', count: 2 }, { upper: '地址/信息填写错误', count: 1 }, { upper: '其他', count: 1 }]);
});

test('the status dictionary is strict, and its agreement with this tool\'s own table is reported: what only the platform has and what only the tool has', () => {
    const table = statusList(STATUSES);
    assert.deepEqual(table[1], { status: 1, name: '待审核' });
    for (const bad of [undefined, {}, [{ status: 1 }], [{ status_name: 'x' }], [{ status: '1', status_name: 'x' }], [{ status: 1, status_name: '' }], [null], [{ status: 1, status_name: 'a' }, { status: 1, status_name: 'b' }]]) assert.throws(() => statusList(bad), mismatch, JSON.stringify(bad));
    assert.deepEqual(statusAgreement(table), { onlyInPlatform: [{ status: 0, name: '已创建' }, { status: 9999, name: '已删除' }], onlyInTool: [] });
    assert.deepEqual(statusAgreement(statusList(STATUSES.filter((s) => s.status !== 12))).onlyInTool, [12]);
    assert.ok(Object.keys(RETURN_STATUS).map(Number).every((c) => table.some((s) => s.status === c)), 'every status of the tool\'s table is in the platform\'s dictionary');
});

// ════════ the tracking ════════

test('the tracking id is a return id; the path is the singular after-sale/tracking/<id>/v2', () => {
    assert.equal(NO_TRACKING_MESSAGE, '无需获取轨迹', 'the words the platform used, pinned as observed (checked live on the returns that have no return shipment)');
    assert.equal(trackingPath('R900000000000001'), 'edith:/after-sale/tracking/R900000000000001/v2');
    for (const bad of ['', 'a/b', 'x', '../R1', 'R1 2']) assert.throws(() => trackingPath(bad), usage, bad);
});

test('trackingOf: the carrier, the state and the events newest first — no waybill number, package id, phone or event text; an empty current_status_desc is a real state; out-of-order events and a wrong current_status are reported', () => {
    const t = trackingOf(trackingData(R.moving, shipment(MOVING)));
    assert.deepEqual(t.company, { code: 'shunfeng', name: '顺丰速运' });
    assert.deepEqual([t.currentStatus, t.currentStatusDesc, t.newestEventDesc, t.isShipped, t.shipmentType, t.updatedAt], ['35_10', '运输中', '运输中', false, 6, '2026-09-19 09:06:54']);
    assert.deepEqual(t.events[0], { at: '2026-09-19 08:00:00', city: '测试市', node_id: 35, sub_node_id: 10, node_desc: '', sub_node_desc: '运输中', shipment_type: 6 });
    assert.deepEqual(t.problems, []);
    assert.deepEqual(leaks(t), []);
    // out for delivery: the platform leaves current_status_desc EMPTY; the words are on the event
    const out = trackingOf(trackingData(R.out, shipment([ev('2026-09-19 09:00:00', 35, 12, '派件中'), ...MOVING], { current_status: '35_12', current_status_desc: '' })));
    assert.deepEqual([out.currentStatusDesc, out.newestEventDesc, out.problems], ['', '派件中', []]);
    assert.match(trackingOf(trackingData(R.backwards, shipment([MOVING[2], MOVING[0]]))).problems.join(' '), /not newest first/);
    assert.match(trackingOf(trackingData(R.stale, shipment(MOVING, { current_status: '35_20' }))).problems.join(' '), /current_status 35_20 but its newest event is 35_10/);
    assert.equal(trackingOf(trackingData(R.moving, shipment([]))).events.length, 0, 'a shipment with no event yet is not an error');
    for (const bad of [undefined, {}, { shipment: null }, { shipment: {} }, { shipment: shipment(null) }, { shipment: shipment(MOVING, { express_company_code: '' }) }, { shipment: shipment(MOVING, { express_company_name: undefined }) },
        { shipment: shipment(MOVING, { current_status_desc: undefined }) }, { shipment: shipment(MOVING, { current_status: undefined }) }, { shipment: shipment([{ ...MOVING[0], node_id: undefined }]) },
        { shipment: shipment([{ ...MOVING[0], event_at: 'yesterday' }]) }, { shipment: shipment([{ ...MOVING[0], event_at: undefined }]) }, { shipment: shipment([null]) }]) {
        assert.throws(() => trackingOf(bad), mismatch, String(JSON.stringify(bad)).slice(0, 80));
    }
});

test('trackingOwner: an answer must name the return that was asked (and its package, when it names one) — a missing or another id is a changed answer', () => {
    assert.equal(trackingOwner({ after_sale: { returns_id: R.moving } }, R.moving, `P${R.moving.slice(1)}`), R.moving);
    assert.equal(trackingOwner({ after_sale: { returns_id: R.moving, package_id: `P${R.moving.slice(1)}` } }, R.moving, `P${R.moving.slice(1)}`), R.moving);
    for (const bad of [undefined, null, {}, { after_sale: null }, { after_sale: {} }, { after_sale: { returns_id: '' } }, { after_sale: { returns_id: 5 } }, { after_sale: { returns_id: R.out } }, { after_sale: [] }, { shipment: {} }]) {
        assert.throws(() => trackingOwner(bad, R.moving, 'P1'), mismatch, JSON.stringify(bad));
    }
    assert.throws(() => trackingOwner({ after_sale: { returns_id: R.moving, package_id: 'PX' } }, R.moving, `P${R.moving.slice(1)}`), (e) => mismatch(e) && /another package/.test(e.message));
});

test('aftersale-tracking: the order is looked up first, then the tracking — both requests as the page sends them, signed as the after-sales app; the default output has none of the personal data', async () => {
    const { out, h } = await runWith(trackingCmd, { id: R.moving }, {});
    assert.deepEqual(h.seen.map((r) => `${r.method} ${r.path}`), ['GET after-sales/returns/v3', `GET after-sale/tracking/${R.moving}/v2`]);
    assert.equal(new URLSearchParams(h.seen[0].search).get('keywords'), R.moving);
    assert.equal(h.seen[1].search, '');
    for (const r of h.seen) assert.equal(decodeXsCommon(r.headers['x-s-common']).x3, 'fulfillmentaftersaleark');
    const r = out.result;
    assert.deepEqual([r.returnsId, r.returnType, r.returnTypeName, r.status, r.statusName, r.platformSaid, r.complete, r.problems], [R.moving, 1, '退货退款', 3, '待商家收货', null, true, []]);
    assert.equal(r.tracking.events.length, 3);
    assert.equal(r.tracking.company.code, 'shunfeng');
    assert.equal('problems' in r.tracking, false);
    assert.deepEqual(leaks(out.result), []);
    assert.equal(out.sensitive, false);
});

test('aftersale-tracking: a shipment out for delivery (empty current_status_desc) and a delivered one are read; the words of the state come from the newest event', async () => {
    const out = await runWith(trackingCmd, { id: R.out }, {});
    assert.deepEqual([out.out.result.tracking.currentStatus, out.out.result.tracking.currentStatusDesc, out.out.result.tracking.newestEventDesc], ['35_12', '', '派件中']);
    const done = await runWith(trackingCmd, { id: R.done }, {});
    assert.deepEqual([done.out.result.tracking.currentStatus, done.out.result.tracking.currentStatusDesc, done.out.result.statusName], ['35_20', '已签收', '售后已完成']);
});

test('aftersale-tracking: a return with no return shipment is the platform\'s own "无需获取轨迹" — tracking null, its words reported; any other refusal is still an error', async () => {
    const { out } = await runWith(trackingCmd, { id: R.refundOnly }, {});
    assert.deepEqual([out.result.tracking, out.result.platformSaid, out.result.complete, out.result.returnType], [null, NO_TRACKING_MESSAGE, true, 5]);
    // some other business "no" is NOT waved through
    const h = harness((r) => (r.path.startsWith('after-sale/tracking/') ? { code: 0, success: false, msg: '系统繁忙', data: null } : platform()(r)));
    await assert.rejects(() => trackingCmd.run({ id: R.moving }, h.ctx), (e) => e.code === 'PLATFORM_ERROR' && /系统繁忙/.test(e.message));
    // the same words with another business code are NOT the form that was seen (code 0, success false): an error
    const g = harness((r) => (r.path.startsWith('after-sale/tracking/') ? { code: -1, success: false, msg: NO_TRACKING_MESSAGE, data: null } : platform()(r)));
    await assert.rejects(() => trackingCmd.run({ id: R.moving }, g.ctx), (e) => e.code === 'PLATFORM_ERROR');
});

test('aftersale-tracking: an id the list does not know is NOT_FOUND after ONE request (the tracking of an unknown id is a server error); a bad id is refused before anything is sent', async () => {
    const h = await failsWith(trackingCmd, { id: 'R999999999999999' }, {}, (e) => e.code === 'NOT_FOUND');
    assert.equal(h.seen.length, 1);
    for (const opts of [{}, { id: 'a/b' }, { id: 'x' }]) assert.equal((await failsWith(trackingCmd, opts, {}, (e) => usage(e) || e.code === 'USAGE')).seen.length, 0, JSON.stringify(opts));
});

test('aftersale-tracking: what does not add up is reported ([INCOMPLETE], problems, complete false); a tracking for another order is refused', async () => {
    const back = await runWith(trackingCmd, { id: R.backwards }, {});
    assert.equal(back.out.result.complete, false);
    assert.ok(back.out.result.problems.some((p) => /not newest first/.test(p)));
    assert.ok(back.h.notes.some((n) => /\[INCOMPLETE\]/.test(n)));
    const stale = await runWith(trackingCmd, { id: R.stale }, {});
    assert.ok(stale.out.result.problems.some((p) => /current_status 35_20/.test(p)));
    await failsWith(trackingCmd, { id: R.wrongOrder }, {}, (e) => mismatch(e) && /not R900000000000007/.test(e.message));
});

test('aftersale-tracking: whose answer it is gets checked in EVERY branch — a "无需获取轨迹" answer that names another return, or names none, is refused, and so is a normal answer that names none', async () => {
    for (const [why, refusal] of [['another return', { owner: 'R000000000000000' }], ['no after_sale at all', { noAfterSale: true }], ['another package', { package: 'P000000000000000' }]]) {
        const h = await failsWith(trackingCmd, { id: R.refundOnly }, { tracking: { [R.refundOnly]: { refusal } } }, (e) => mismatch(e) && new RegExp(R.refundOnly).test(`${e.message} ${e.hint ?? ''}`));
        assert.equal(h.seen.length, 2, `${why}: the order was looked up and the tracking asked, nothing more`);
    }
    // the right owner, with its package, is the refusal it always was
    const good = await runWith(trackingCmd, { id: R.refundOnly }, { tracking: { [R.refundOnly]: { refusal: { package: `P${R.refundOnly.slice(1)}` } } } });
    assert.deepEqual([good.out.result.tracking, good.out.result.platformSaid, good.out.result.complete], [null, NO_TRACKING_MESSAGE, true]);
    // a normal answer without the return's id in after_sale is refused as well (it used to pass: only a WRONG id was refused, a missing one was waved through)
    const noOwner = { [R.moving]: { data: { shipment: shipment(MOVING) } } };
    await failsWith(trackingCmd, { id: R.moving }, { tracking: noOwner }, mismatch);
    const noId = { [R.moving]: { data: { after_sale: { return_phone: SECRET.returnPhone }, shipment: shipment(MOVING) } } };
    await failsWith(trackingCmd, { id: R.moving }, { tracking: noId }, mismatch);
    const otherPackage = { [R.moving]: { data: { after_sale: { returns_id: R.moving, package_id: 'P000000000000000' }, shipment: shipment(MOVING) } } };
    await failsWith(trackingCmd, { id: R.moving }, { tracking: otherPackage }, (e) => mismatch(e) && /package/.test(e.message));
});

test('aftersale-tracking: "无需获取轨迹" is the platform\'s answer only as HTTP 200 — the same words on an HTTP failure are a failure, never "this return has no tracking"', async () => {
    for (const status of [500, 502, 400, 404]) {
        const h = await failsWith(trackingCmd, { id: R.refundOnly }, { tracking: { [R.refundOnly]: { refusal: { status } } } }, (e) => e.code === 'PLATFORM_ERROR' && e.httpStatus === status);
        assert.equal(h.seen.length, 2, String(status));
    }
});

test('aftersale-tracking --raw returns the answer whole — waybill, phones, courier, addresses — sensitive and warned', async () => {
    const { out, h } = await runWith(trackingCmd, { id: R.moving, raw: true }, {});
    assert.equal(out.sensitive, true);
    assert.deepEqual(leaks(out.result.raw).sort(), ['address', 'courier', 'eventText', 'phone', 'pkg', 'returnPhone', 'waybill']);
    assert.ok(h.notes.some((n) => /\[RAW\]/.test(n)));
});

// ════════ the service indicators ════════

test('the indicator period is the page\'s three (the block answers any other with a server error); the body is the page\'s, filterMap holding only the dateType', () => {
    assert.deepEqual(Object.keys(INDICATOR_DATES), ['last1', 'last7', 'last30']);
    assert.deepEqual(indicatorPeriod(), { name: 'last30', dateType: 3, label: '近30日' });
    assert.deepEqual(indicatorPeriod('last7'), { name: 'last7', dateType: 2, label: '近7日' });
    assert.equal(indicatorPeriod(['last1', 'last7']).dateType, 2, 'the last of a repeated option wins');
    for (const bad of ['14', '90', 'recent_30', 'now', 'last30 ', '', 'LAST7']) assert.throws(() => indicatorPeriod(bad), (e) => usage(e) && /server error/.test(e.message), bad);
    assert.equal(JSON.stringify(indicatorBody(indicatorPeriod())), '{"requestBody":{"blockElements":[{"blockKey":"afterSaleOverallV2","filterMap":{"dateType":3}}]}}');
    assert.deepEqual(indicatorQuery(), { type: 'afterSaleOverallV2' });
});

test('indicatorReport: the page\'s table with value, ratio, the peers\' average and the shop\'s rank, in the page\'s units; a metric the row lacks is null and listed — never 0', () => {
    const flat = (b) => ({ blockKey: b.blockKey, blockName: b.blockName, statisticsDate: b.statisticsDate, count: b.count, columns: {}, rows: b.data.map(flattenRow) });
    const rep = indicatorReport(flat(block()));
    assert.equal(rep.indicators.length, INDICATORS.length);
    const rate = rep.indicators.find((i) => i.key === 'sellerRejectReturnsTmlRtnRate');
    assert.deepEqual([rate.value, rate.ratio, rate.peerAverage, rate.peerRank, rate.unit, rate.name], [0.05, null, 0.0054, 0.9992, 'percent', '审核拒绝率']);
    assert.match(rate.definition, /审核拒绝的审核次数/);
    const dur = rep.indicators.find((i) => i.key === 'avgRefundReciveDuration');
    assert.deepEqual([dur.unit, dur.value, dur.peerAverage, dur.peerRank], ['hour', 9.97, 12.97, 0.3985]);
    const cnt = rep.indicators.find((i) => i.key === 'sellerRejectReturnsTmlRtnCnt');
    assert.deepEqual([cnt.unit, cnt.value, 'peerAverage' in cnt], ['count', 2, false]);
    assert.deepEqual([rep.missing, rep.problems, rep.noData, rep.statisticsDate], [[], [], false, '20260928']);
    const partial = indicatorReport(flat(block(METRICS, ['justRefundAduitOverdueRate'])));
    assert.equal(partial.indicators.find((i) => i.key === 'justRefundAduitOverdueRate').value, null);
    assert.deepEqual(partial.missing, ['justRefundAduitOverdueRate']);
    // a rate or a rank outside [0, 1] is a problem, reported
    const high = indicatorReport(flat(block({ ...METRICS, sellerRejectReturnsTmlRtnRate: 1.5, avgRefundAuditDuration: 100, refundAuditDurationFirstCategoryEx: 2 })));
    assert.equal(high.problems.length, 2, 'a duration of 100 hours is fine; a rate of 1.5 and a rank of 2 are not');
    assert.deepEqual(indicatorReport({ blockKey: INDICATOR_BLOCK, blockName: 'x', statisticsDate: '', count: 0, columns: {}, rows: [] }).noData, true);
    assert.throws(() => indicatorReport({ blockKey: INDICATOR_BLOCK, rows: [{}, {}] }), mismatch);
    assert.throws(() => indicatorReport({ blockKey: 'other', rows: [] }), mismatch);
    assert.throws(() => indicatorReport(null), mismatch);
});

test('the abnormal standard and the diagnosis are strict; the diagnosis shows only the fields the page reads, and the key names of its items', () => {
    assert.deepEqual(abnormalStandard({ merchant_data_abnormal_standard_list: [{ greater_than_base_level_rate: 1.5, less_than_rank_rate: 0.2 }] }), [{ level: 1, greaterThanBaseLevelRate: 1.5, lessThanRankRate: 0.2 }]);
    for (const bad of [undefined, {}, { merchant_data_abnormal_standard_list: null }, { merchant_data_abnormal_standard_list: [{ greater_than_base_level_rate: 1.5 }] }, { merchant_data_abnormal_standard_list: [{ greater_than_base_level_rate: '1.5', less_than_rank_rate: 0.2 }] }, { merchant_data_abnormal_standard_list: [null] }]) {
        assert.throws(() => abnormalStandard(bad), mismatch, JSON.stringify(bad));
    }
    assert.deepEqual(diagnosisOf({ merchant_data_diagnosis_list: [] }), { total: 0, items: [], itemKeys: [] });
    const d = diagnosisOf({ merchant_data_diagnosis_list: [{ suggestions: [{ diagnosisTitle: 't', suggestions: 'do x', buttonText: 'go', link: '/l', secret: 'S' }], shopId: 'SHOP-9' }] });
    assert.deepEqual(d.items[0].suggestions, [{ title: 't', text: 'do x', buttonText: 'go', link: '/l' }]);
    assert.deepEqual(d.itemKeys, ['shopId', 'suggestions']);
    assert.equal(JSON.stringify(d).includes('SHOP-9'), false, 'an unknown field is named, not shown');
    for (const bad of [undefined, {}, { merchant_data_diagnosis_list: null }, { merchant_data_diagnosis_list: ['x'] }]) assert.throws(() => diagnosisOf(bad), mismatch, JSON.stringify(bad));
});

test('aftersale-indicators: the block asked through the gateway AS THE AFTER-SALES APP (not the data centre), then the standard and the diagnosis — bodies and queries exact', async () => {
    const { out, h } = await runWith(indicatorsCmd, {}, {});
    assert.deepEqual(h.seen.map((r) => `${r.method} ${r.path}${r.search}`), ['POST butterfly/data?type=afterSaleOverallV2', 'GET after-sales/merchant_data_abnormal_standard', 'GET after-sales/merchant_data_diagnosis']);
    assert.equal(h.seen[0].rawBody, '{"requestBody":{"blockElements":[{"blockKey":"afterSaleOverallV2","filterMap":{"dateType":3}}]}}');
    for (const r of h.seen) assert.equal(decodeXsCommon(r.headers['x-s-common']).x3, 'fulfillmentaftersaleark', `${r.path}: not signed as the data centre`);
    const r = out.result;
    assert.deepEqual([r.period.name, r.period.dateType, r.blockKey, r.statisticsDate, r.complete, r.noData], ['last30', 3, 'afterSaleOverallV2', '20260928', true, false]);
    assert.equal(r.indicators.length, 9);
    assert.deepEqual(r.abnormalStandard, [{ level: 1, greaterThanBaseLevelRate: 1.5, lessThanRankRate: 0.2 }, { level: 2, greaterThanBaseLevelRate: 3, lessThanRankRate: 0.1 }]);
    assert.deepEqual(r.diagnosis, { total: 0, items: [], itemKeys: [] });
    assert.equal('row' in r, false);
    assert.equal(out.sensitive, false);
    assert.match(r.units.peerRank, /higher is better/);
});

test('aftersale-indicators --date: last7 sends dateType 2; any other period is refused before sending; a missing metric is null; --raw adds the row and the diagnosis items, sensitive', async () => {
    const seven = await runWith(indicatorsCmd, { date: 'last7' }, {});
    assert.equal(seven.h.seen[0].body.requestBody.blockElements[0].filterMap.dateType, 2);
    for (const date of ['14', 'recent_90', 'now', 'x']) assert.equal((await failsWith(indicatorsCmd, { date }, {}, usage)).seen.length, 0, date);
    const missing = await runWith(indicatorsCmd, {}, { block: [block(METRICS, ['justRefundAduitOverdueRate'])] });
    assert.deepEqual(missing.out.result.missing, ['justRefundAduitOverdueRate']);
    assert.equal(missing.out.result.indicators.find((i) => i.key === 'justRefundAduitOverdueRate').value, null);
    const raw = await runWith(indicatorsCmd, { raw: true }, { diagnosis: { merchant_data_diagnosis_list: [{ suggestions: [{ diagnosisTitle: 't' }], shopId: 'SHOP-9' }] } });
    assert.equal(raw.out.sensitive, true);
    assert.equal(raw.out.result.diagnosis.rawItems[0].shopId, 'SHOP-9');
    assert.ok(raw.out.result.row.sellerRejectReturnsTmlRtnRate !== undefined);
    assert.ok(raw.h.notes.some((n) => /\[RAW\]/.test(n)));
});

test('aftersale-indicators: no block (no dateType answers ok and nothing), a server error on the block, a rate out of range — each is a refusal or a reported problem, never a zero', async () => {
    await failsWith(indicatorsCmd, {}, { noBlock: true }, (e) => e.code === 'SCHEMA_MISMATCH' && /afterSaleOverallV2/.test(e.message));
    const bad = await runWith(indicatorsCmd, {}, { block: [block({ ...METRICS, sellerRejectReturnsTmlRtnRate: 3 })] });
    assert.equal(bad.out.result.complete, false);
    assert.ok(bad.h.notes.some((n) => /\[INCOMPLETE\]/.test(n)));
    const h = harness((r) => (r.path === 'butterfly/data' ? { code: -1, success: false, message: '服务异常，请稍后重试！' } : platform()(r)));
    await assert.rejects(() => indicatorsCmd.run({}, h.ctx), (e) => e.code === 'PLATFORM_ERROR');
});

// ════════ the dictionaries, the commands ════════

test('aftersale-reasons: the page\'s request (return_types=1) whatever the filter — the platform ignores it, so the filter is applied on the rows, and says so', async () => {
    const all = await runWith(reasonsCmd, {}, {});
    assert.deepEqual(all.h.seen.map((r) => `${r.method} ${r.path}${r.search}`), ['GET after-sales/returns/return-reasons/v1?return_types=1']);
    assert.equal(decodeXsCommon(all.h.seen[0].headers['x-s-common']).x3, 'fulfillmentaftersaleark');
    assert.deepEqual([all.out.result.total, all.out.result.matched, all.out.result.filtersChecked], [6, 6, []]);
    assert.deepEqual(all.out.result.reasons[1], { value: 600073, name: '破损(已收货)', group: '破损', categoryId: 125, returnTypes: [4] });
    assert.deepEqual(all.out.result.reasons[0], { value: 1, name: '买错了/不适合自己(遗留)', group: '', categoryId: -1, returnTypes: null }, 'a legacy reason has no return types: null, not []');
    const t5 = await runWith(reasonsCmd, { 'return-type': '5' }, {});
    assert.equal(t5.h.seen[0].search, '?return_types=1', 'the request does not depend on the filter');
    assert.deepEqual(t5.out.result.reasons.map((r) => r.value), [600095, 800081]);
    assert.equal(t5.out.result.total, 6);
    assert.deepEqual([t5.out.result.filtersChecked[0].filter, t5.out.result.filtersChecked[0].verdict], ['return type', 'verified']);
    assert.match(t5.out.result.notes[0], /no return_types/);
    const full = await runWith(reasonsCmd, { 'return-type': '4', full: true }, {});
    assert.equal(full.out.result.reasons[0].photo_needed, true);
    assert.equal((await runWith(reasonsCmd, { name: '破损' }, {})).out.result.matched, 2);
    for (const opts of [{ 'return-type': '9' }, { 'return-type': 'x' }, { name: ' ' }]) assert.equal((await failsWith(reasonsCmd, opts, {}, usage)).seen.length, 0, JSON.stringify(opts));
});

test('aftersales --statuses: the platform\'s status dictionary (an empty-body POST) and how it lines up with the tool\'s own table; without the flag it is not asked', async () => {
    const { out, h } = await runWith(listCmd, { statuses: true }, {});
    const post = h.seen.find((r) => r.method === 'POST');
    assert.equal(post.path, 'after-sales/available_returns_status/list');
    assert.equal(post.rawBody, '{}');
    assert.equal(decodeXsCommon(post.headers['x-s-common']).x3, 'fulfillmentaftersaleark');
    assert.equal(out.result.statusTable.statuses.length, 13);
    assert.deepEqual(out.result.statusTable.onlyInPlatform.map((s) => s.status), [0, 9999]);
    assert.deepEqual(out.result.statusTable.onlyInTool, []);
    const plain = await runWith(listCmd, {}, {});
    assert.equal(plain.h.seen.some((r) => r.method === 'POST'), false);
    assert.equal('statusTable' in plain.out.result, false);
});

// ════════ readPlatform's refusals, the signing, the guard ════════

test('readPlatform refusals: an answer that matches a listed form on ALL of HTTP status, business code, success false and the words is returned as a refusal; anything else is still thrown; the option never reaches the transport', async () => {
    const site = getSite('ark');
    const request = buildRequest({ site, path: `edith:/after-sale/tracking/${R.refundOnly}/v2`, method: 'GET', query: {}, body: undefined, headers: [] });
    const seenOpts = [];
    const transport = (text, status = 200) => ({ request: async (_r, opts) => { seenOpts.push(opts); return { sent: true, status, responseURL: request.url, text, wire: {} }; } });
    const said = (msg, extra = {}) => JSON.stringify({ code: 0, success: false, msg, data: null, ...extra });
    const refusals = [NO_TRACKING_REFUSAL];
    assert.deepEqual(NO_TRACKING_REFUSAL, { message: '无需获取轨迹', code: 0, httpStatus: 200 }, 'the combination as it was seen');
    const refused = await readPlatform(transport(said(NO_TRACKING_MESSAGE)), request, { refusals, app: 'fulfillmentaftersaleark' });
    assert.equal(refused.refusal, NO_TRACKING_MESSAGE);
    assert.deepEqual(seenOpts[0], { app: 'fulfillmentaftersaleark' }, '`refusals` is for readPlatform, not for the transport');
    await assert.rejects(() => readPlatform(transport(said('另一句话')), request, { refusals }), (e) => e.code === 'PLATFORM_ERROR');
    await assert.rejects(() => readPlatform(transport(said(`${NO_TRACKING_MESSAGE}!`)), request, { refusals }), (e) => e.code === 'PLATFORM_ERROR', 'exact words only');
    await assert.rejects(() => readPlatform(transport(said(NO_TRACKING_MESSAGE)), request, {}), (e) => e.code === 'PLATFORM_ERROR', 'no refusals listed: an error, as before');
    await assert.rejects(() => readPlatform(transport(said(NO_TRACKING_MESSAGE, { code: 1 })), request, { refusals }), (e) => e.code === 'PLATFORM_ERROR', 'the same words with another business code are not the answer that was seen');
    // the same words on an HTTP FAILURE are a failure, not a refusal (a 500 that carries them was accepted before)
    for (const status of [500, 502, 400, 404, 403]) {
        await assert.rejects(() => readPlatform(transport(said(NO_TRACKING_MESSAGE), status), request, { refusals }), (e) => e.code === 'PLATFORM_ERROR' && e.httpStatus === status, `HTTP ${status}`);
    }
    // an OUTER success with an INNER failure that happens to carry the words is not the answer that was seen either (the envelope reports the inner words, but success is true)
    await assert.rejects(() => readPlatform(transport(JSON.stringify({ code: 0, success: true, msg: 'ok', data: { response: { success: false, msg: NO_TRACKING_MESSAGE } } })), request, { refusals }), (e) => e.code === 'PLATFORM_ERROR');
    // a form is all-or-nothing: a listed status of 200 with a different listed code does not match either
    await assert.rejects(() => readPlatform(transport(said(NO_TRACKING_MESSAGE)), request, { refusals: [{ message: NO_TRACKING_MESSAGE, code: 0, httpStatus: 500 }] }), (e) => e.code === 'PLATFORM_ERROR');
    assert.equal((await readPlatform(transport(said(NO_TRACKING_MESSAGE), 500), request, { refusals: [{ message: NO_TRACKING_MESSAGE, code: 0, httpStatus: 500 }] })).refusal, NO_TRACKING_MESSAGE, 'what the caller lists is what is accepted: nothing here is special to 200');
    assert.equal((await readPlatform(transport(JSON.stringify({ code: 0, msg: NO_TRACKING_MESSAGE, data: null })), request, { refusals })).refusal, undefined, 'without success: false it is an ok answer (code 0), not a refusal: the command then finds no owner in it and refuses the shape');
    await assert.rejects(() => readPlatform(transport('', 401), request, { refusals }), (e) => e.code === 'SESSION_EXPIRED');
    const okAnswer = await readPlatform(transport(JSON.stringify({ code: 0, success: true, msg: 'ok', data: { x: 1 } })), request, { refusals });
    assert.equal(okAnswer.refusal, undefined);
});

test('signing and the guard: the singular after-sale/ prefix is the after-sales app; the status dictionary is a read, the writes beside it are not', () => {
    assert.deepEqual(profileForPath(`/api/edith/after-sale/tracking/${R.moving}/v2`), { appId: 'fulfillmentaftersaleark', guessed: false });
    assert.deepEqual(profileForPath('/api/edith/after-sale/arbitrate/R1/list'), { appId: 'fulfillmentaftersaleark', guessed: false });
    assert.deepEqual(profileForPath('/api/edith/after-sales/available_returns_status/list'), { appId: 'fulfillmentaftersaleark', guessed: false });
    assert.equal(profileForPath('/api/edith/after_sale/assistant/execute_record').guessed, true, 'the underscore prefix was never captured signed: not claimed');
    assert.equal(isReadRequest('POST', '/api/edith/after-sales/available_returns_status/list'), true);
    assert.equal(isReadRequest('GET', `/api/edith/${SERVICE_PATHS.standard.replace('edith:/', '')}`), true);
    for (const w of ['after-sales/return/direct_refund', 'after-sales/logistic_intercept/create', 'after-sales/agree_auto_refund_after_logistics_back', 'after-sales/returns/R1/reception/reject_with_dialog', 'after-sales/logistic_back_refund', 'after-sales/audit_with_dialog/R1']) {
        assert.equal(isReadRequest('POST', `/api/edith/${w}`), false, `POST ${w}`);
    }
});

// ════════ over HTTP on a session file, no browser ════════

function sessionFile(body) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xhs-aftersale-service-'));
    const f = path.join(dir, 'session.json');
    fs.writeFileSync(f, typeof body === 'string' ? body : JSON.stringify(body), { mode: 0o600 });
    return f;
}
const GOOD = { session: { cookie: 'a1=A1VALUE0123456789abc; web_session=WEBSESSION0123456789', a1: 'A1VALUE0123456789abc', b1: 'B1FINGERPRINT0123456', accessToken: 'AT-TOKEN0123456789' } };

test('the three commands run over HTTP on a session file without touching the browser: signed by this process as the after-sales app, the cookie sent, 401 is a lost login (77)', async () => {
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
        assert.equal((await reasonsCmd.run({ ...opts, 'return-type': '4' }, ctx)).result.matched, 2);
        assert.equal((await trackingCmd.run({ ...opts, id: R.moving }, ctx)).result.tracking.events.length, 3);
        assert.equal((await indicatorsCmd.run(opts, ctx)).result.indicators.length, 9);
        for (const r of sent) {
            assert.ok(r.headers['x-s'] && r.headers['x-s-common'] && r.headers['x-t'], `${r.path}: md5 apps are signed by this process`);
            assert.equal(decodeXsCommon(r.headers['x-s-common']).x3, 'fulfillmentaftersaleark', r.path);
            assert.ok(r.headers.cookie.includes('a1=A1VALUE0123456789abc'));
        }
        assert.equal(chrome.count(), 0, 'the debugging port was not touched');
        const refused = { env: { XHS_CDP_ENDPOINT: chrome.endpoint }, note() {}, httpSend: async () => ({ statusCode: 401, headers: {}, body: '' }) };
        for (const [cmd, extra] of [[reasonsCmd, {}], [trackingCmd, { id: R.moving }], [indicatorsCmd, {}]]) {
            await assert.rejects(() => cmd.run({ ...opts, ...extra }, refused), (e) => e.code === 'SESSION_EXPIRED' && e.exitCode === 77);
        }
        assert.equal(chrome.count(), 0);
    } finally { await chrome.close(); }
});

test('through the CLI: a bad request exits 2 without connecting to the browser, and the commands are listed', async () => {
    const chrome = await fakeChrome();
    try {
        for (const argv of [['aftersale-tracking'], ['aftersale-tracking', '--id', 'a/b'], ['aftersale-reasons', '--return-type', '9'], ['aftersale-indicators', '--date', '90'], ['aftersale-indicators', '--date', 'now']]) {
            const r = await cli(argv, { XHS_CDP_ENDPOINT: chrome.endpoint });
            assert.equal(r.code, 2, argv.join(' '));
            assert.match(r.stderr, /\[USAGE\]/);
        }
        assert.equal(chrome.count(), 0);
        const help = await cli(['--help'], {});
        for (const re of [/aftersale-tracking +one return/, /aftersale-reasons +the platform's return-reason/, /aftersale-indicators +the 售后服务指标/]) assert.match(help.stdout, re);
        for (const c of ['aftersale-tracking', 'aftersale-reasons', 'aftersale-indicators']) {
            const r = await cli([c, '--help'], {});
            assert.equal(r.code, 0);
            assert.match(r.stdout, /read only/);
        }
    } finally { await chrome.close(); }
});

// ════════ what these commands must never do ════════

test('none of the three commands builds a write: no audit, agreement, refusal, negotiation, interception or export; no decrypt — their sources name none', () => {
    for (const f of ['../src/ark/aftersale-service.mjs', '../src/commands/aftersale-reasons.mjs', '../src/commands/aftersale-tracking.mjs', '../src/commands/aftersale-indicators.mjs']) {
        const src = fs.readFileSync(new URL(f, import.meta.url), 'utf8').split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');
        for (const forbidden of [/direct_refund/, /logistic_intercept/, /agree_auto_refund/, /reject_with_dialog/, /audit_with_dialog/, /\/export/, /decrypt/, /plaintext/, /callPlatform\(/, /\.request\(/, /proof-photos/]) {
            assert.equal(forbidden.test(src), false, `${f} mentions ${forbidden}`);
        }
    }
});
