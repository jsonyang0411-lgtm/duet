// 售后 (after-sales): the list and the detail, against a simulated platform that copies what the real one does (docs/VALIDATION.md §二十五) — a filter it
// does not know is ignored without a word, a range with one end is ignored, page and number are required, the rows without a deadline sort last, the list row
// and the detail fill different amount fields, an unknown id in the detail is a server error. What is asserted is what the commands send (path, query bytes,
// signing) and what they return or refuse — and that none of the buyer's data is in the default output.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { HttpTransport } from '../src/http.mjs';
import { normalizeSession } from '../src/session.mjs';
import { SIGN_PROFILES, decodeXsCommon, profileForPath } from '../src/sign.mjs';
import { isReadRequest } from '../src/read-guard.mjs';
import { beijingDayEnd, beijingDayStart } from '../src/dates.mjs';
import {
    AFTERSALE_PAGE_MAX, AFTERSALE_TABS, AFTER_SALE_FIELDS, AFTER_SALE_SKU_FIELDS, AGREEMENT_FIELDS, KEYWORDS_MAX, RETURN_STATUS, RETURN_TYPE, SORTS,
    afterSaleDetail, afterSaleDetailPath, afterSaleFilters, afterSaleListPath, afterSaleRow, assertAfterSaleRows, assertReturnsId, checkAfterSaleRows, tabCounts,
} from '../src/ark/aftersales.mjs';
import * as listCmd from '../src/commands/aftersales.mjs';
import * as detailCmd from '../src/commands/aftersale.mjs';
import { cli, fakeChrome } from './support/cli.mjs';

const session = normalizeSession({ cookie: 'a1=A1VALUE0123456789abc', a1: 'A1VALUE0123456789abc', b1: 'B1FINGERPRINT0123456', accessToken: 'AT-TOKEN0123456789' });

// ── fixtures ──

const NOW = Date.parse('2026-09-29T06:00:00+08:00');
const HOUR = 3600000;
const T0 = Date.parse('2026-09-10T10:00:00+08:00');
const PERSONAL = { nick_name: 'BUYER-NICK', user_id: 'USER-ID-0001', return_phone: '13800001111', return_recipient: 'BUYER-NAME', return_address: 'SECRET-ADDRESS-9', desc: 'BUYER-TEXT-XYZ', proof_photos: ['http://photo.example/1.jpg'], seller_name: 'SHOP-NAME-Q', seller_ids: ['SELLER-ID-77'], return_express_no: 'SF0000000001', ship_express_no: 'YT0000000002', pickup_no: 'PK0000000003' };

/** One row as the list sends it: n picks the ids, over changes fields. Status 3 (待商家收货) with a deadline 6 days ahead, unless over says otherwise. */
const asRow = (n, over = {}) => ({
    returns_id: `R90000000000000${String(n).padStart(2, '0')}`, order_id: `ORD${String(n).padStart(4, '0')}`, package_id: `P90000000000000${String(n).padStart(2, '0')}`, delivery_package_id: `DP${n}`,
    status: 3, status_name: '待收货', sub_status: 0, sub_status_name: '', dispute_status: 0, arbitrable: false, refund_status: 0, refunded: false, close_reason: 0,
    return_type: 1, return_type_name: '退货', request_from: 2, request_from_name: '用户', returns_tag: 0, package_type: 'NORMAL',
    reason: 4, reason_name_zh: '不喜欢', applied_amount: 399, expected_refund_amount: 399, refund_fee: 0, expect_refund_fee: 0, pay_amount: 399, settlement_amount: 399,
    applied_skus_amount_sum: 0, applied_ship_fee_amount: 0, deductible_amount: 0, ship_express_fee: 0, return_express_fee: 0,
    time: T0 + n * 60000, update_at: T0 + n * 60000 + 1000, pay_time: 0, package_create_time: 0, refund_time: 0, refund_ok_time: 0, deadline_for_sort: NOW + 144 * HOUR + n * 60000,
    audit_deadline: '2026-10-05 01:00:00', auto_receive_deadline: 0, fill_express_no_deadline: 0, fill_express_time: 0, express_sign_time: 0, seller_sign_time: 0, return_received_time: 0, package_received_time: 0,
    return_express_company: '顺丰速运', return_express_status: 'signed',
    skus: [{ sku_id: `d0d0d0d0d0d0d0d0d0d0d0${String(n).padStart(2, '0')}`, sku_name: `Item ${n} Alpha`, barcode: `69000000${String(n).padStart(4, '0')}`, scsku_code: `SC-${n}`, price: 399, original_price: 399, discounted_price: 399, raw_price: 399,
        applied_count: 1, bought_count: 1, returned_count: 0, returnable_count: 1, refunded_count: 0, refundable_count: 0, exchanged_count: 0, applied_total_amount: 399, refunded_amount: 0, refunding_amount: 0, max_refund_amount: 0,
        image: 'http://img.example/x.jpg', return_policy: 'policy text', variants: [1, 2] }],
    ...PERSONAL, ...over,
});
const finished = (n, over = {}) => asRow(n, { status: 4, status_name: '已完成', deadline_for_sort: 0, ...over });
/** 5 in progress (deadlines n minutes apart), 3 finished (no deadline), 1 cancelled, 1 exchange waiting for audit. */
const dataset = () => [
    ...[1, 2, 3, 4, 5].map((n) => asRow(n)),
    ...[6, 7, 8].map((n) => finished(n, { return_type: 5, return_type_name: '未发货仅退款' })),
    asRow(9, { status: 5, status_name: '已取消', deadline_for_sort: 0 }),
    asRow(10, { status: 1, return_type: 2, return_type_name: '换货', deadline_for_sort: NOW + 10 * HOUR }),
];

const COUNT_OF = { wait_merchant_handle_count: (r) => r.status === 1 && r.deadline_for_sort - NOW < 18 * HOUR, return_waiting_audit_count: (r) => r.status === 1 && r.return_type === 1, returns_wait_merchant_receive_count: (r) => r.status === 3 && r.return_type === 1,
    exchange_waiting_audit_count: (r) => r.status === 1 && r.return_type === 2, waiting_receive_count: (r) => r.status === 3 };

const okBody = (data) => ({ code: 0, success: true, msg: 'ok', data });

/**
 * The list and the detail as the real platform answers them. Switches: dropSort (ignores sort and order), dropStatus (ignores status_in), noTotal, noAfterSales, noCounts.
 */
function platform({ rows = dataset(), dropSort = false, dropStatus = false, noTotal = false, noAfterSales = false, noCounts = false, detail = null, zerosFirst = false, dupAcrossPages = false } = {}) {
    return (r) => {
        if (r.path.startsWith('after-sales/returns_v3/')) {
            const id = r.path.split('/').pop();
            const row = rows.find((x) => x.returns_id === id);
            if (!row) return { code: -1, success: false, msg: '[服务端处理失败，请检查RPC服务端侧的异常堆栈] Internal error processing [getAfterSaleDetailById] SysException: 用户区域路由失败:getAfterSaleDetailById' };
            return okBody(detail ? detail(row) : detailOf(row));
        }
        if (r.path !== 'after-sales/returns/v3') throw new Error(`unexpected request ${r.method} ${r.path}`);
        const q = new URLSearchParams(r.search);
        const page = q.get('page');
        const number = q.get('number');
        if (page === null) return { code: -1, success: false, msg: "[服务端处理失败] Required field 'page' was not found in serialized data!" };
        if (number === null) return { code: -1, success: false, msg: "[服务端处理失败] Required field 'number' was not found in serialized data!" };
        for (const [k, v] of [['page', page], ['number', number]]) if (!/^-?\d+$/.test(v)) return { code: -1, success: false, msg: `parse: put "${v}" to field ${k}, err: invalid syntax` };
        const ints = (name) => (q.get(name) === null || q.get(name) === '' ? null : q.get(name).split(',').map(Number));
        let list = rows.slice();
        if (!dropStatus && ints('status_in')) list = list.filter((x) => ints('status_in').includes(x.status));
        if (ints('return_type_in')) list = list.filter((x) => ints('return_type_in').includes(x.return_type));
        if (q.get('keywords')) {
            const ks = q.get('keywords').split(',');
            list = list.filter((x) => ks.some((k) => [x.returns_id, x.package_id, x.return_express_no, x.user_id, x.return_recipient].includes(k) || x.skus.some((s) => s.sku_name.includes(k))));
        }
        if (q.get('create_time_begin') !== null && q.get('create_time_end') !== null) list = list.filter((x) => x.time >= Number(q.get('create_time_begin')) && x.time <= Number(q.get('create_time_end')));   // one end alone: ignored
        if (q.get('pending_handle_duration_in') !== null) list = list.filter((x) => (x.deadline_for_sort === 0 ? 0 : (x.deadline_for_sort - NOW) / HOUR) < Number(q.get('pending_handle_duration_in')));
        const sort = q.get('sort');
        const order = q.get('order');
        const dir = order === 'asc' || order === 'desc' ? order : 'desc';
        if (!dropSort) {
            if (sort === 'deadline_for_sort_v1') {
                const withD = list.filter((x) => x.deadline_for_sort > 0).sort((a, b) => (dir === 'asc' ? a.deadline_for_sort - b.deadline_for_sort : b.deadline_for_sort - a.deadline_for_sort));
                const without = list.filter((x) => x.deadline_for_sort === 0);
                list = zerosFirst ? [...without, ...withD] : [...withD, ...without];
            } else list.sort((a, b) => (sort === 'time' && order === 'asc' ? a.time - b.time : b.time - a.time));
        }
        const size = Number(number) > 0 ? Number(number) : 20;
        const start = (Math.max(Number(page), 1) - 1) * size;
        const data = { after_sales: list.slice(start, start + size), top_tips_list: [] };
        if (dupAcrossPages && Number(page) === 2) data.after_sales = [list[start - 1], ...list.slice(start, start + size - 1)];
        if (noAfterSales) delete data.after_sales;
        if (!noTotal) data.total_count = list.length;
        if (!noCounts) for (const [k, f] of Object.entries(COUNT_OF)) data[k] = rows.filter(f).length;
        return okBody(data);
    };
}

const detailOf = (row) => ({
    after_sale: {
        ...Object.fromEntries(Object.entries(row).filter(([k]) => !['order_tags', 'audit_deadline', 'dispute_status', 'arbitrable', 'pay_amount', 'settlement_amount'].includes(k))),
        pay_amount: 0, settlement_amount: 0, expect_refund_fee: row.applied_amount, applied_skus_amount_sum: row.applied_amount,       // the detail fills the amount fields the list leaves at 0
        refund_id: 'REF1', reissue_id: '', reason_duty_owner: 1, close_reason_zh: '', package_type_name: '普通', package_payment_type_name: '在线支付', ship_without_logistic: false, need_fill_express_to_reject: false, route_to_dispute: false,
        tips_on: 'UI hint', tips_off: 'UI hint',
        ...(row.status === 3 ? { actions: [{ code: 'RETURN_WAIT_RECEIVE_CONFIRM_REFUND', text: '已收到货同意退款', blocked: false }, { code: '5', text: '延期', blocked: true }] } : {}),   // no `actions` at all for a finished order
    },
    extra_info: {
        progress_name: 'ReturnToB', progress_description: 'waiting for the merchant to receive',
        progress_nodes: [{ sequence: 1, name: '买家申请退货退款', state_name: '已创建', is_current_node: false, arrived: true, arrive_at: row.time, handle_suggestion_tob: 'text', status_description_tob: 'text', comments: 'BUYER-TEXT-XYZ' },
            { sequence: 2, name: '商家确认收货', state_name: '待验货', is_current_node: true, arrived: true, arrive_at: row.time + 1000 }],
        action_logs: [{ time: row.time, action_type: 5, request_from: 2, from_status: 0, to_status: 1, operator_name: 'OPERATOR-NAME', operator_id: 'OP-1', content: 'OPERATOR-TEXT', description: 'OPERATOR-TEXT', returns_id: row.returns_id }],
        refund_info: { refund_time: 0, trigger_refund_role: 0, refund_operator_role: 0, payment_type: 0, refund_status: 0, refund_fee: 0, refund_method: 0 },
        audit_infos: { audit_status: 15, audit_result: 200, audit_at: row.time, audit_create_at: row.time, audit_deadline: row.time + 100, audit_deadline_duration_hours: 36, appealed: false, arbitrated: false, audit_reason: 'AUDIT-TEXT', audit_proof_photos: ['http://photo.example/2.jpg'], returns_id: row.returns_id },
        received_info: { received_role: 0, received_time: 0 },
        express_fill_time: 0, express_sign_time: 0, confirm_receive_time: 0, ticket_fill_time: 0, finish_time: 0,
        confirm_recipient: 'BUYER-NAME', negotiate_nodes: [{ title: 'x', negotiate_node_attributes: 'NEGOTIATION-TEXT' }], pickup_order_info: { order: { address: 'SECRET-ADDRESS-9' } }, proof_photos: [{ image: 'http://photo.example/3.jpg' }],
    },
});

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
                const entry = { method: r.method, path: u.pathname.replace('/api/edith/', ''), search: u.search, url: r.url, headers: r.headers };
                seen.push(entry);
                const answer = handler(entry);
                return { statusCode: answer.__status ?? 200, headers: {}, body: JSON.stringify(answer) };
            },
        }),
    };
    return { ctx, seen, notes };
}
const runList = (opts, plat) => { const h = harness(platform(plat)); return listCmd.run(opts, h.ctx).then((out) => ({ out, h })); };
const runDetail = (opts, plat) => { const h = harness(platform(plat)); return detailCmd.run(opts, h.ctx).then((out) => ({ out, h })); };
const ids = (out) => out.result.afterSales.map((r) => r.returns_id);
const verdicts = (entries) => entries.map((e) => [e.filter, e.verdict, e.rows_checked, e.rows_unverifiable]);

// ════════ the request is what the page sends ════════

test('the pending tab\'s request is byte-identical to the one the page sent when captured; the default and the other filters are in the page\'s order and spelling', () => {
    // captured 2026-09-29 on /app-order/aftersale/list (the page's initial tab)
    assert.equal(afterSaleListPath(afterSaleFilters({ tab: 'pending' }), { page: 1, pageSize: 20 }),
        'edith:/after-sales/returns/v3?page=1&number=20&pending_handle_duration_in=18&goods_source[]=1&goods_source[]=2&sort=deadline_for_sort_v1&order=asc&status_in=1,3,12');
    assert.equal(afterSaleListPath(afterSaleFilters({}), { page: 2, pageSize: 50 }), 'edith:/after-sales/returns/v3?page=2&number=50&goods_source[]=1&goods_source[]=2&sort=deadline_for_sort_v1&order=asc');
    assert.equal(afterSaleListPath(afterSaleFilters({ tab: 'return-receive' }), { page: 1, pageSize: 20 }), 'edith:/after-sales/returns/v3?page=1&number=20&goods_source[]=1&goods_source[]=2&return_type_in=1&sort=deadline_for_sort_v1&order=asc&status_in=3');
    const f = afterSaleFilters({ status: ['1,3', '12'], 'return-type': '3,4', keyword: ['R9000000000000000, 商品 名', 'P9000000000000000'], created: '2026-09-01..2026-09-29', sort: 'time:desc' });
    assert.equal(afterSaleListPath(f, { page: 1, pageSize: 20 }),
        `edith:/after-sales/returns/v3?page=1&number=20&keywords=R9000000000000000,${encodeURIComponent('商品 名')},P9000000000000000&goods_source[]=1&goods_source[]=2&create_time_begin=${beijingDayStart('2026-09-01')}&create_time_end=${beijingDayEnd('2026-09-29')}&return_type_in=3,4&sort=time&order=desc&status_in=1,3,12`);
    assert.deepEqual(Object.keys(AFTERSALE_TABS), ['pending', 'undelivered-refund-audit', 'refund-audit', 'return-audit', 'return-receive', 'exchange-audit', 'exchange-receive-ship']);
    assert.equal(afterSaleDetailPath('R1234567890123456'), 'edith:/after-sales/returns_v3/R1234567890123456');
});

test('the tabs are the status / type combinations the page sends, so a tab and the same filters are one request', () => {
    const path = (o) => afterSaleListPath(afterSaleFilters(o), { page: 1, pageSize: 20 });
    assert.equal(path({ tab: 'return-audit' }), path({ status: '1', 'return-type': '1' }));
    assert.equal(path({ tab: 'refund-audit' }), path({ status: '1', 'return-type': '3,4' }));
    assert.equal(path({ tab: 'undelivered-refund-audit' }), path({ status: '1', 'return-type': '5' }));
    assert.equal(path({ tab: 'exchange-receive-ship' }), path({ status: '3,12', 'return-type': '2' }));
    assert.notEqual(path({ tab: 'pending' }), path({ status: '1,3,12' }), 'pending also sends its 18-hour window');
});

test('what the platform would ignore, or answer with an empty list that looks like "none", is refused before anything is sent', () => {
    const usage = (o, re) => assert.throws(() => afterSaleFilters(o), (e) => e.code === 'USAGE' && re.test(e.message), JSON.stringify(o));
    usage({ tab: 'nope' }, /--tab must be one of/);
    usage({ tab: 'pending', status: '1' }, /--tab already sets/);
    usage({ tab: 'pending', 'return-type': '1' }, /--tab already sets/);
    usage({ status: '999' }, /not one the page offers/);
    usage({ status: '7' }, /not one the page offers/);
    usage({ status: 'abc' }, /integer codes/);
    usage({ status: '' }, /at least one code|integer codes/);
    usage({ 'return-type': '6' }, /not one the page offers/);
    usage({ 'return-type': '0' }, /not one the page offers/);
    usage({ keyword: '' }, /non-empty/);
    usage({ keyword: ' , ，' }, /non-empty/);
    usage({ keyword: Array.from({ length: KEYWORDS_MAX + 1 }, (_, i) => `k${i}`) }, /at most 20/);
    usage({ keyword: 'x'.repeat(65) }, /64 characters/);
    usage({ created: '2026-09-01' }, /both ends/);
    usage({ created: '2026-09-01..' }, /both ends/);
    usage({ created: '..2026-09-01' }, /both ends/);
    usage({ created: '2026-02-30..2026-03-01' }, /real calendar day/);
    usage({ created: '2026-09-10..2026-09-01' }, /ends before it starts/);
    usage({ sort: 'time' }, /--sort takes/);
    usage({ sort: 'time:ASC' }, /--sort takes/);
    usage({ sort: 'update_at:desc' }, /--sort takes/);
    assert.throws(() => afterSaleListPath(afterSaleFilters({}), { page: 1, pageSize: AFTERSALE_PAGE_MAX + 1 }), (e) => e.code === 'USAGE');
    assert.throws(() => afterSaleListPath(afterSaleFilters({}), { page: 0, pageSize: 20 }), (e) => e.code === 'USAGE');
    for (const bad of ['', 'a/b', 'R1', 'x'.repeat(33), 'R 1234567', undefined]) assert.throws(() => assertReturnsId(bad), (e) => e.code === 'USAGE', String(bad));
    // accepted spellings: comma lists, repeats, the full-width comma, line breaks; repeats dropped
    assert.deepEqual(afterSaleFilters({ status: ['1,3', '3'] }).statusIn, [1, 3]);
    assert.deepEqual(afterSaleFilters({ keyword: 'a，b\nc,a' }).keywords, ['a', 'b', 'c']);
    assert.equal(RETURN_STATUS[9001].includes('9001') || RETURN_STATUS[9001].includes('拒绝'), true);
    assert.deepEqual(Object.keys(SORTS), ['deadline:asc', 'deadline:desc', 'time:asc', 'time:desc']);
    assert.equal(Object.keys(RETURN_TYPE).length, 5);
});

// ════════ the rows: whitelist, personal data ════════

test('a row keeps the order, its state, reason, amounts (元), times and return carrier — and none of the buyer\'s data, the waybill numbers or the shop\'s ids', () => {
    const row = afterSaleRow(asRow(1));
    assert.deepEqual(Object.keys(row).filter((k) => k !== 'skus').sort(), AFTER_SALE_FIELDS.filter((k) => k in asRow(1)).sort());
    assert.deepEqual(Object.keys(row.skus[0]).sort(), AFTER_SALE_SKU_FIELDS.filter((k) => k in asRow(1).skus[0]).sort());
    const text = JSON.stringify(row);
    for (const v of Object.values(PERSONAL).flat()) assert.equal(text.includes(String(v)), false, `${v} must not be in the default row`);
    for (const k of Object.keys(PERSONAL)) assert.equal(text.includes(`"${k}"`), false, k);
    for (const k of ['image', 'return_policy', 'variants']) assert.equal(text.includes(k), false, `sku ${k}`);
    assert.equal(row.applied_amount, 399);
    assert.equal(afterSaleRow({ returns_id: 'R1' }).skus.length, 0, 'a row is not made up: no skus list is an empty one only in the whitelist, the check below refuses the answer');
});

test('assertAfterSaleRows: a row must name itself and carry its numbers; a missing number or list is a changed answer, never 0 or "no goods"', () => {
    assert.equal(assertAfterSaleRows(dataset()).length, 10);
    assert.deepEqual(assertAfterSaleRows([]), []);
    const bad = (over, re) => assert.throws(() => assertAfterSaleRows([asRow(1), asRow(2, over)]), (e) => e.code === 'SCHEMA_MISMATCH' && re.test(e.message), JSON.stringify(over));
    bad({ returns_id: undefined }, /row 2 has no returns_id/);
    bad({ returns_id: '' }, /row 2/);
    bad({ package_id: undefined }, /row 2/);
    bad({ status: undefined }, /no numeric status/);
    bad({ status: '3' }, /no numeric status/);
    bad({ return_type: null }, /no numeric return_type/);
    bad({ time: undefined }, /no numeric time/);
    bad({ skus: undefined }, /no skus list/);
    bad({ skus: {} }, /no skus list/);
    bad({ deadline_for_sort: undefined }, /deadline_for_sort/);
    for (const junk of [null, 'x', 5, []]) assert.throws(() => assertAfterSaleRows([junk]), (e) => e.code === 'SCHEMA_MISMATCH', String(junk));
});

test('tabCounts: every *_count of the answer but the total, each a number; none at all is a changed answer', () => {
    assert.deepEqual(tabCounts({ total_count: 16, waiting_receive_count: 9, wait_merchant_handle_count: 0, after_sales: [] }), { waiting_receive_count: 9, wait_merchant_handle_count: 0 });
    assert.throws(() => tabCounts({ total_count: 1 }), (e) => e.code === 'SCHEMA_MISMATCH' && /no \*_count/.test(e.message));
    assert.throws(() => tabCounts({ waiting_receive_count: '9' }), (e) => e.code === 'SCHEMA_MISMATCH' && /waiting_receive_count/.test(e.message));
    assert.throws(() => tabCounts({ waiting_receive_count: null }), (e) => e.code === 'SCHEMA_MISMATCH');
    assert.throws(() => tabCounts(undefined), (e) => e.code === 'SCHEMA_MISMATCH');
});

// ════════ the report ════════

test('checkAfterSaleRows: the filters the platform applies are held to every row — a row that breaks one means the filter was not applied', () => {
    const f = afterSaleFilters({ status: '3', 'return-type': '1', created: '2026-09-01..2026-09-30' });
    const ok = checkAfterSaleRows([asRow(1), asRow(2)], f);
    assert.deepEqual(verdicts(ok), [['status', 'verified', 2, 0], ['return type', 'verified', 2, 0], ['created', 'verified', 2, 0], ['sort', 'verified', 2, 0]]);
    const wrong = (over, re) => assert.throws(() => checkAfterSaleRows([asRow(1), asRow(2, over)], f), (e) => e.code === 'SCHEMA_MISMATCH' && re.test(e.message), JSON.stringify(over));
    wrong({ status: 4 }, /--status 3/);
    wrong({ return_type: 2 }, /--return-type 1/);
    wrong({ time: beijingDayStart('2026-08-31') }, /--created 2026-09-01\.\.2026-09-30/);
    wrong({ time: beijingDayEnd('2026-09-30') + 1 }, /--created/);
    // both ends of the range are inclusive to the millisecond
    const edge = afterSaleFilters({ created: '2026-09-10..2026-09-10' });
    assert.equal(checkAfterSaleRows([asRow(1, { time: beijingDayStart('2026-09-10') }), asRow(2, { time: beijingDayEnd('2026-09-10') })], edge).find((e) => e.filter === 'created').verdict, 'verified');
    // the tab's status is checked; its 18-hour window is not, and the entry says so
    const pending = checkAfterSaleRows([asRow(1, { status: 1 }), asRow(2, { status: 12 })], afterSaleFilters({ tab: 'pending' })).find((e) => e.filter === 'status');
    assert.deepEqual([pending.verdict, pending.strength, pending.rows_checked, pending.unverifiable.map((u) => [u.reason, u.rows])], ['partial', 'partial', 2, [['no_row_check', 2]]]);
    assert.match(pending.unverifiable[0].detail, /pending_handle_duration_in=18/);
    const empty = checkAfterSaleRows([], afterSaleFilters({ status: '3', keyword: 'x', created: '2026-09-01..2026-09-02' }));
    assert.ok(empty.every((e) => e.verdict === 'unverified' && e.rows_checked === 0 && e.unverifiable.some((u) => u.reason === 'no_rows')), JSON.stringify(verdicts(empty)));
    assert.deepEqual(checkAfterSaleRows([asRow(1)], afterSaleFilters({})).map((e) => e.filter), ['sort']);
});

test('checkAfterSaleRows: a keyword matched on a field the rows do not show is reported, not "checked"; ids are exact and case-sensitive, names a substring', () => {
    const rows = [asRow(1), asRow(2), asRow(3)];
    const byId = checkAfterSaleRows(rows.slice(0, 1), afterSaleFilters({ keyword: rows[0].returns_id })).find((e) => e.filter === 'keyword');
    assert.deepEqual([byId.verdict, byId.rows_checked], ['verified', 1]);
    const byPackage = checkAfterSaleRows(rows.slice(0, 1), afterSaleFilters({ keyword: rows[0].package_id })).find((e) => e.filter === 'keyword');
    assert.equal(byPackage.verdict, 'verified', 'the package id is what 订单号 means');
    const byName = checkAfterSaleRows(rows.slice(0, 1), afterSaleFilters({ keyword: 'item 1 alpha' })).find((e) => e.filter === 'keyword');
    assert.equal(byName.verdict, 'verified');
    const many = checkAfterSaleRows(rows, afterSaleFilters({ keyword: [rows[0].returns_id, rows[2].package_id] })).find((e) => e.filter === 'keyword');
    assert.deepEqual([many.verdict, many.rows_checked, many.rows_unverifiable, many.unverifiable.map((u) => u.reason)], ['partial', 2, 1, ['matched_on_unseen_field']]);
    const hidden = checkAfterSaleRows(rows.slice(0, 1), afterSaleFilters({ keyword: PERSONAL.user_id })).find((e) => e.filter === 'keyword');
    assert.deepEqual([hidden.verdict, hidden.rows_checked, hidden.unverifiable[0].reason], ['unverified', 0, 'matched_on_unseen_field']);
    assert.match(hidden.unverifiable[0].detail, /express numbers, the user id, the receiver and the phone/);
    const cased = checkAfterSaleRows(rows.slice(0, 1), afterSaleFilters({ keyword: rows[0].returns_id.toLowerCase() })).find((e) => e.filter === 'keyword');
    assert.equal(cased.verdict, 'unverified', 'an id is exact');
});

test('checkAfterSaleRows: the sort is verified on the rows — a platform that dropped it is an error; rows without a deadline come last in either direction', () => {
    const inProgress = [asRow(1, { deadline_for_sort: 100 }), asRow(2, { deadline_for_sort: 200 }), asRow(3, { deadline_for_sort: 300 })];
    const none = [finished(4), finished(5)];
    const sort = (rows, s) => checkAfterSaleRows(rows, afterSaleFilters({ sort: s })).find((e) => e.filter === 'sort');
    assert.deepEqual([sort([...inProgress, ...none], 'deadline:asc').verdict, sort([...inProgress, ...none], 'deadline:asc').rows_checked], ['verified', 5]);
    assert.equal(sort([...inProgress].reverse().concat(none), 'deadline:desc').verdict, 'verified', 'zero deadlines last in desc too');
    assert.throws(() => sort([...inProgress].reverse().concat(none), 'deadline:asc'), (e) => e.code === 'SCHEMA_MISMATCH' && /did not sort as asked/.test(e.message));
    assert.throws(() => sort([...none, ...inProgress], 'deadline:asc'), (e) => e.code === 'SCHEMA_MISMATCH' && /came after one without/.test(e.message), 'a deadline after none');
    assert.throws(() => sort([...none, ...inProgress], 'deadline:desc'), (e) => e.code === 'SCHEMA_MISMATCH');
    const timed = [asRow(1, { time: 3 }), asRow(2, { time: 2 }), asRow(3, { time: 1 })];
    assert.equal(sort(timed, 'time:desc').verdict, 'verified');
    assert.equal(sort([...timed].reverse(), 'time:asc').verdict, 'verified');
    assert.throws(() => sort(timed, 'time:asc'), (e) => e.code === 'SCHEMA_MISMATCH');
    assert.equal(sort([asRow(1, { time: 5 }), asRow(2, { time: 5 })], 'time:asc').verdict, 'verified', 'ties are in order');
    const one = sort([asRow(1)], 'time:asc');
    assert.deepEqual([one.verdict, one.unverifiable.map((u) => u.reason)], ['unverified', ['too_few_rows']]);
    assert.equal(sort([], 'time:asc').verdict, 'unverified');
});

// ════════ the list command ════════

test('aftersales: one request per page with the page\'s query, GET, signed as its own app; the report says what it checked', async () => {
    const { out, h } = await runList({});
    assert.equal(h.seen.length, 1);
    assert.deepEqual([h.seen[0].method, h.seen[0].path], ['GET', 'after-sales/returns/v3']);
    assert.equal(h.seen[0].search, '?page=1&number=20&goods_source[]=1&goods_source[]=2&sort=deadline_for_sort_v1&order=asc');
    const c = decodeXsCommon(h.seen[0].headers['x-s-common']);
    assert.deepEqual([c.x1, c.x3, c.x4, c.x11], ['4.1.5-2', 'fulfillmentaftersaleark', SIGN_PROFILES.fulfillmentaftersaleark.appVersion, 'lite']);
    assert.ok(h.seen[0].headers['x-s'] && h.seen[0].headers['x-t'] && h.seen[0].headers.authorization);
    const r = out.result;
    assert.deepEqual([r.total, r.read, r.pages, r.complete, r.stop, r.problems], [10, 10, 1, true, 'total-reached', []]);
    assert.deepEqual(ids(out), [10, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => asRow(n).returns_id), 'deadline ascending (the exchange waiting for audit is due first); the orders with no deadline come last');
    assert.deepEqual(verdicts(r.filtersChecked), [['sort', 'verified', 10, 0]]);
    assert.equal(r.tabCounts.returns_wait_merchant_receive_count, 5);
    assert.equal(r.tabCount, null);
    assert.equal(out.sensitive, false);
    assert.match(r.units.money, /元/);
    assert.match(r.units.amounts_differ, /applied_amount/);
    const text = JSON.stringify(r);
    for (const v of Object.values(PERSONAL).flat()) assert.equal(text.includes(String(v)), false, `${v} must not be in the default output`);
});

test('aftersales: every filter reaches the platform and comes back as asked; the platform\'s own counts and a tab\'s count are compared', async () => {
    const status = await runList({ status: '4' });
    assert.deepEqual(ids(status.out), [6, 7, 8].map((n) => asRow(n).returns_id), 'no deadline on any of them: the platform\'s own order');
    assert.equal(status.out.result.total, 3);
    assert.deepEqual(verdicts(status.out.result.filtersChecked).slice(0, 1), [['status', 'verified', 3, 0]]);
    const type = await runList({ 'return-type': '5' });
    assert.equal(type.out.result.total, 3);
    const tab = await runList({ tab: 'return-receive' });
    assert.equal(tab.out.result.total, 5);
    assert.deepEqual(tab.out.result.tabCount, { key: 'returns_wait_merchant_receive_count', count: 5, total: 5, agrees: true });
    assert.equal(tab.out.result.complete, true);
    const kw = await runList({ keyword: [asRow(2).returns_id, asRow(7).package_id, 'nothing-like-it'] });
    assert.deepEqual(ids(kw.out).sort(), [asRow(2).returns_id, asRow(7).returns_id].sort());
    assert.equal(kw.out.result.filtersChecked.find((e) => e.filter === 'keyword').verdict, 'verified');
    const created = await runList({ created: '2026-09-10..2026-09-10', 'page-size': '100' });
    assert.equal(created.out.result.total, 10);
    assert.equal(created.out.result.filtersChecked.find((e) => e.filter === 'created').verdict, 'verified');
    assert.match(created.h.seen[0].search, new RegExp(`create_time_begin=${beijingDayStart('2026-09-10')}&create_time_end=${beijingDayEnd('2026-09-10')}`));
    const timeSorted = await runList({ sort: 'time:asc' });
    assert.deepEqual(timeSorted.out.result.afterSales.map((r) => r.time), [...timeSorted.out.result.afterSales.map((r) => r.time)].sort((a, b) => a - b));
});

test('aftersales: a tab whose count differs from the list it reads is said — the after-sales changed between the two, or the tab is not what was sent', async () => {
    const h = harness((r) => { const a = platform()(r); if (a.data?.returns_wait_merchant_receive_count !== undefined) a.data.returns_wait_merchant_receive_count = 6; return a; });
    const out = await listCmd.run({ tab: 'return-receive' }, h.ctx);
    assert.deepEqual(out.result.tabCount, { key: 'returns_wait_merchant_receive_count', count: 6, total: 5, agrees: false });
    assert.equal(out.result.complete, false);
    assert.match(out.result.problems.join(' '), /count is 6 but the list of that tab reports 5/);
    assert.ok(h.notes.some((n) => /\[INCOMPLETE\] after-sales/.test(n)));
    // narrower than a tab: the tab's count is not comparable, and nothing is claimed
    const narrow = await runList({ tab: 'return-receive', keyword: asRow(1).returns_id });
    assert.equal(narrow.out.result.tabCount, null);
});

test('aftersales: paging reads every page with the reported total; a page past the end is empty; duplicates across pages are said', async () => {
    const { out, h } = await runList({ 'page-size': '4', all: true });
    assert.deepEqual([out.result.total, out.result.read, out.result.pages, out.result.complete, out.result.stop], [10, 10, 3, true, 'total-reached']);
    assert.deepEqual(h.seen.map((r) => new URLSearchParams(r.search).get('page')), ['1', '2', '3']);
    assert.equal(new Set(ids(out)).size, 10);
    const dup = await runList({ 'page-size': '4', all: true }, { dupAcrossPages: true });
    assert.equal(dup.out.result.complete, false);
    assert.match(dup.out.result.problems.join(' '), /repeated/);
    const empty = await runList({ status: '14' });
    assert.deepEqual([empty.out.result.total, empty.out.result.read, empty.out.result.complete, empty.out.result.afterSales], [0, 0, true, []], 'an empty result is a real one, with the filters unverified and why');
    assert.ok(empty.out.result.filtersChecked.every((e) => e.verdict === 'unverified'));
});

test('aftersales: a filter the platform ignored, or a sort it dropped, is an error — never a shorter list', async () => {
    await assert.rejects(() => runList({ status: '4' }, { dropStatus: true }), (e) => e.code === 'SCHEMA_MISMATCH' && /--status 4/.test(e.message));
    await assert.rejects(() => runList({ sort: 'time:asc' }, { dropSort: true, rows: dataset().reverse() }), (e) => e.code === 'SCHEMA_MISMATCH' && /did not sort as asked/.test(e.message));
    await assert.rejects(() => runList({}, { zerosFirst: true }), (e) => e.code === 'SCHEMA_MISMATCH' && /came after one without/.test(e.message));
    // the simulation reproduces the platform's habit: one end of a range is ignored (so the command never sends one)
    const q = (search) => platform()({ method: 'GET', path: 'after-sales/returns/v3', search }).data.total_count;
    assert.equal(q(`?page=1&number=20&create_time_begin=${T0 + 5 * 60000}`), 10, 'a range with one end answers every row');
    assert.equal(q(`?page=1&number=20&foo=bar`), 10, 'an unknown filter is ignored');
});

test('aftersales: a missing total, list or tab counts, and a row without numbers, are changed answers; a platform failure is in its own words', async () => {
    await assert.rejects(() => runList({}, { noTotal: true }), (e) => e.code === 'SCHEMA_MISMATCH' && /row total/.test(e.message));
    await assert.rejects(() => runList({}, { noAfterSales: true }), (e) => e.code === 'SCHEMA_MISMATCH' && /"after_sales" field/.test(e.message));
    await assert.rejects(() => runList({}, { noCounts: true }), (e) => e.code === 'SCHEMA_MISMATCH' && /\*_count/.test(e.message));
    await assert.rejects(() => runList({}, { rows: [asRow(1, { status: undefined })] }), (e) => e.code === 'SCHEMA_MISMATCH' && /numeric status/.test(e.message));
    const failing = harness(() => ({ code: -1, success: false, msg: "Required field 'page' was not found in serialized data!" }));
    await assert.rejects(() => listCmd.run({}, failing.ctx), (e) => e.code === 'PLATFORM_ERROR' && /Required field 'page'/.test(e.message));
});

test('aftersales: usage is checked before anything is sent', async () => {
    for (const opts of [{ tab: 'x' }, { tab: 'pending', status: '1' }, { status: '999' }, { 'return-type': '9' }, { keyword: '' }, { created: '2026-09-01' }, { sort: 'x' }, { 'page-size': String(AFTERSALE_PAGE_MAX + 1) }]) {
        const h = harness(platform());
        await assert.rejects(() => listCmd.run(opts, h.ctx), (e) => e.code === 'USAGE', JSON.stringify(opts));
        assert.equal(h.seen.length, 0, JSON.stringify(opts));
    }
});

test('aftersales --raw returns the rows whole, flags them sensitive, and warns', async () => {
    const { out, h } = await runList({ raw: true });
    assert.equal(out.sensitive, true);
    const text = JSON.stringify(out.result);
    for (const v of ['BUYER-NICK', '13800001111', 'SECRET-ADDRESS-9', 'SF0000000001']) assert.equal(text.includes(v), true, v);
    assert.ok(h.notes.some((n) => /RAW/.test(n)));
});

// ════════ the detail command ════════

test('aftersale: the order is looked up in the list first, then its detail is read; the answer has what the seller may do with it, the progress, refund and audit', async () => {
    const id = asRow(2).returns_id;
    const { out, h } = await runDetail({ id });
    assert.deepEqual(h.seen.map((r) => `${r.method} ${r.path}`), ['GET after-sales/returns/v3', `GET after-sales/returns_v3/${id}`]);
    assert.match(h.seen[0].search, new RegExp(`keywords=${id}`));
    assert.deepEqual(new URLSearchParams(h.seen[0].search).getAll('goods_source[]'), ['1', '2']);
    const r = out.result;
    assert.deepEqual([r.returnsId, r.complete, r.problems, r.agreement.differing], [id, true, [], []]);
    assert.deepEqual(r.availableActions, [{ code: 'RETURN_WAIT_RECEIVE_CONFIRM_REFUND', text: '已收到货同意退款', blocked: false }, { code: '5', text: '延期', blocked: true }]);
    assert.deepEqual(r.progress.nodes.map((n) => [n.name, n.is_current_node]), [['买家申请退货退款', false], ['商家确认收货', true]]);
    assert.deepEqual([r.audit.audit_status, r.audit.audit_result, r.received.received_role, r.refund.refund_status], [15, 200, 0, 0]);
    assert.deepEqual(Object.keys(r.changeLog[0]).sort(), ['action_type', 'from_status', 'request_from', 'time', 'to_status']);
    assert.equal(r.afterSale.applied_amount, 399);
    assert.equal(r.afterSale.refund_id, 'REF1', 'the detail\'s own fields come through');
    assert.deepEqual(AGREEMENT_FIELDS.filter((k) => !(k in r.afterSale)), [], 'every field compared is in the answer');
    // none of the buyer's, the operators' or the shop's data, no texts, photos, waybill numbers
    const text = JSON.stringify(r);
    for (const v of [...Object.values(PERSONAL).flat(), 'OPERATOR-NAME', 'OPERATOR-TEXT', 'AUDIT-TEXT', 'NEGOTIATION-TEXT', 'UI hint', 'photo.example', 'OP-1']) assert.equal(text.includes(String(v)), false, `${v} must not be in the default output`);
    // the row of the list and the detail fill different amount fields; the detail's are not the list's
    assert.equal(r.afterSale.pay_amount, 0);
    assert.equal(r.afterSale.applied_skus_amount_sum, 399);
});

test('aftersale: an order the list does not know is NOT_FOUND after ONE request — the detail is never asked (it would answer a server error)', async () => {
    const h = harness(platform());
    await assert.rejects(() => detailCmd.run({ id: 'R0000000000000000' }, h.ctx), (e) => e.code === 'NOT_FOUND' && /nothing else was asked/.test(e.message));
    assert.deepEqual(h.seen.map((r) => r.path), ['after-sales/returns/v3']);
    // the simulation reproduces the platform: the detail of an unknown id is a server error, not a "not found"
    const raw = platform()({ method: 'GET', path: 'after-sales/returns_v3/R0000000000000000', search: '' });
    assert.equal(raw.success, false);
    assert.match(raw.msg, /用户区域路由失败/);
    // a search that matches another field (a package id) but is not a return id finds no such return either
    const byPackage = harness(platform());
    await assert.rejects(() => detailCmd.run({ id: asRow(1).package_id }, byPackage.ctx), (e) => e.code === 'NOT_FOUND');
    assert.equal(byPackage.seen.length, 1);
});

test('aftersale: a finished order has no `actions` from the platform — reported as not stated (null), not as "no actions"; other lists are still required', async () => {
    const done = await runDetail({ id: asRow(6).returns_id });
    assert.equal(done.out.result.availableActions, null);
    assert.equal(done.out.result.afterSale.status, 4);
    const id = asRow(2).returns_id;
    for (const [what, mutate, re] of [
        ['no after_sale', (d) => { delete d.after_sale; }, /no after_sale object/],
        ['no extra_info', (d) => { delete d.extra_info; }, /no extra_info object/],
        ['another order', (d) => { d.after_sale.returns_id = 'R9999999999999999'; }, /not R90000000000000\d\d/],
        ['no skus', (d) => { delete d.after_sale.skus; }, /no skus list/],
        ['no progress nodes', (d) => { delete d.extra_info.progress_nodes; }, /progress_nodes list/],
        ['no action log', (d) => { delete d.extra_info.action_logs; }, /action_logs list/],
        ['actions that are not a list', (d) => { d.after_sale.actions = 'x'; }, /actions list/],
    ]) {
        const h = harness(platform({ detail: (row) => { const d = detailOf(row); mutate(d); return d; } }));
        await assert.rejects(() => detailCmd.run({ id }, h.ctx), (e) => e.code === 'SCHEMA_MISMATCH' && re.test(e.message), what);
    }
    assert.throws(() => afterSaleDetail(null, id), (e) => e.code === 'SCHEMA_MISMATCH');
});

test('aftersale: the list row and the detail are compared on the fields both are trusted for — a difference is said', async () => {
    const id = asRow(2).returns_id;
    const { out, h } = await runDetail({ id }, { detail: (row) => { const d = detailOf(row); d.after_sale.status = 4; d.after_sale.applied_amount = 300; return d; } });
    assert.deepEqual(out.result.agreement.differing, ['status', 'applied_amount']);
    assert.equal(out.result.complete, false);
    assert.match(out.result.problems.join(' '), /disagree on status, applied_amount/);
    assert.ok(h.notes.some((n) => /\[INCOMPLETE\] aftersale/.test(n)));
});

test('aftersale: the platform\'s own failure comes through in its words; usage is checked before anything is sent; --raw is the whole answer, sensitive', async () => {
    const id = asRow(2).returns_id;
    const failing = harness((r) => (r.path.startsWith('after-sales/returns_v3/') ? { code: -1, success: false, msg: '详情服务异常' } : platform()(r)));
    await assert.rejects(() => detailCmd.run({ id }, failing.ctx), (e) => e.code === 'PLATFORM_ERROR' && /详情服务异常/.test(e.message));
    for (const opts of [{}, { id: '' }, { id: 'a/b' }, { id: 'R1' }]) {
        const h = harness(platform());
        await assert.rejects(() => detailCmd.run(opts, h.ctx), (e) => e.code === 'USAGE', JSON.stringify(opts));
        assert.equal(h.seen.length, 0);
    }
    const raw = await runDetail({ id, raw: true });
    assert.equal(raw.out.sensitive, true);
    const text = JSON.stringify(raw.out.result);
    for (const v of ['BUYER-NICK', 'OPERATOR-NAME', 'AUDIT-TEXT', 'NEGOTIATION-TEXT']) assert.equal(text.includes(v), true, v);
    assert.ok(raw.h.notes.some((n) => /RAW/.test(n)));
});

// ════════ what is sent, and how ════════

test('the after-sales commands send only GETs, never a write of the same pages and never the decryption of the buyer\'s information', async () => {
    const all = [];
    for (const [cmd, opts] of [[listCmd, {}], [listCmd, { tab: 'return-receive' }], [listCmd, { keyword: 'x' }], [detailCmd, { id: asRow(2).returns_id }], [detailCmd, { id: asRow(6).returns_id }]]) {
        const h = harness(platform());
        await cmd.run(opts, h.ctx);
        all.push(...h.seen);
    }
    assert.equal(all.length, 7, 'three list reads, and a list lookup plus a detail for each of two orders');
    for (const r of all) {
        assert.equal(r.method, 'GET');
        assert.equal(isReadRequest(r.method, `/api/edith/${r.path}`), true, r.path);
        assert.ok(/^after-sales\/returns(\/v3|_v3\/R\d+)$/.test(r.path), r.path);
        assert.equal(/decrypt|plaintext/i.test(r.url), false, 'the buyer\'s information is never decrypted');
    }
    // the writes and the export of the same pages are not reads
    for (const w of ['after-sales/batch/audit', 'after-sales/audit/R1', 'after-sales/create_negotiate', 'after-sales/update_negotiate', 'after-sales/return/direct_refund', 'after-sales/returns/transfer',
        'after-sales/returns/R1/reception_v2', 'after-sales/logistic_intercept/create', 'after-sales/assistant/create', 'after-sales/returns/async-export/v1', 'fast_refund/set_fast_refund', 'governance/traction/batch_appeal']) {
        assert.equal(isReadRequest('POST', `/api/edith/${w}`), false, `POST ${w}`);
    }
    assert.deepEqual(profileForPath('/api/edith/after-sales/returns/v3'), { appId: 'fulfillmentaftersaleark', guessed: false });
    assert.deepEqual(profileForPath('/api/edith/after-sales/returns_v3/R1'), { appId: 'fulfillmentaftersaleark', guessed: false });
});

// ════════ independence: a session file, no browser ════════

function sessionFile(body) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xhs-aftersales-'));
    const f = path.join(dir, 'session.json');
    fs.writeFileSync(f, typeof body === 'string' ? body : JSON.stringify(body), { mode: 0o600 });
    return f;
}
const GOOD = { session: { cookie: 'a1=A1VALUE0123456789abc; web_session=WEBSESSION0123456789', a1: 'A1VALUE0123456789abc', b1: 'B1FINGERPRINT0123456', accessToken: 'AT-TOKEN0123456789' } };

test('aftersales and aftersale run over HTTP on a session file and never touch the browser: signed by this process as their own app (md5), the cookie of the session file sent', async () => {
    const chrome = await fakeChrome();
    try {
        const sent = [];
        const handler = platform();
        const ctx = { env: { XHS_CDP_ENDPOINT: chrome.endpoint }, note() {}, httpSend: async (r) => {
            const u = new URL(r.url);
            const entry = { method: r.method, path: u.pathname.replace('/api/edith/', ''), search: u.search };
            sent.push({ ...entry, headers: r.headers });
            return { statusCode: 200, headers: {}, body: JSON.stringify(handler(entry)) };
        } };
        const file = sessionFile(GOOD);
        const list = await listCmd.run({ transport: 'http', 'session-file': file }, ctx);
        assert.equal(list.result.total, 10);
        const one = await detailCmd.run({ transport: 'http', 'session-file': file, id: asRow(2).returns_id }, ctx);
        assert.equal(one.result.complete, true);
        assert.equal(sent.length, 3);
        for (const r of sent) {
            assert.ok(r.headers['x-s'] && r.headers['x-s-common'] && r.headers['x-t'], `${r.path}: md5 apps are signed by this process`);
            assert.equal(decodeXsCommon(r.headers['x-s-common']).x3, 'fulfillmentaftersaleark');
            assert.ok(r.headers.cookie.includes('a1=A1VALUE0123456789abc'));
        }
        assert.equal(chrome.count(), 0, 'the debugging port was not touched');
        for (const run of [() => listCmd.run({ transport: 'http', 'session-file': path.join(os.tmpdir(), 'xhs-no-such-session.json') }, ctx), () => detailCmd.run({ transport: 'http', id: asRow(2).returns_id, 'session-file': sessionFile('not json') }, ctx)]) {
            await assert.rejects(run, (e) => e.code === 'USAGE');
        }
        const refused = { env: { XHS_CDP_ENDPOINT: chrome.endpoint }, note() {}, httpSend: async () => ({ statusCode: 401, headers: {}, body: '' }) };
        await assert.rejects(() => listCmd.run({ transport: 'http', 'session-file': file }, refused), (e) => e.code === 'SESSION_EXPIRED' && e.exitCode === 77);
        await assert.rejects(() => detailCmd.run({ transport: 'http', 'session-file': file, id: asRow(2).returns_id }, refused), (e) => e.code === 'SESSION_EXPIRED' && e.exitCode === 77);
        assert.equal(chrome.count(), 0, 'none of it fell back to the browser');
    } finally { await chrome.close(); }
});

test('through the CLI: a bad request exits 2 without connecting to the browser, and the commands are listed', async () => {
    const chrome = await fakeChrome();
    try {
        for (const argv of [['aftersales', '--status', '999'], ['aftersales', '--tab', 'nope'], ['aftersales', '--created', '2026-09-01'], ['aftersale'], ['aftersale', '--id', 'a/b']]) {
            const r = await cli(argv, { XHS_CDP_ENDPOINT: chrome.endpoint });
            assert.equal(r.code, 2, argv.join(' '));
            assert.match(r.stderr, /\[USAGE\]/);
        }
        assert.equal(chrome.count(), 0);
        const help = await cli(['--help'], {});
        assert.match(help.stdout, /aftersales +售后工作台/);
        assert.match(help.stdout, /aftersale +one after-sales order/);
    } finally { await chrome.close(); }
});
