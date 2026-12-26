// `aftersale-exchange` (the 售后详情页's 确认收货 / 确认收货并发货 / 发货 / 修改物流信息 of an exchange, and 代买家填写运单 of a return or an exchange) against a simulated platform, and the
// shared module src/ark/aftersale-logistics-write.mjs its sibling commands stand on. Shapes that were read live (2026-10-13, the account's 19 finished or cancelled orders): the list
// row and the detail's after_sale (13-digit update_at, amounts in 元, user_id a 24-hex text, package_id, return_express_*, need_receive_and_ship, no `actions`), the two carrier lists
// (POST package/logistics/companies {package_id, package_id_list} → 101 × {code, name}; GET returns/companies/v1 → 30 × {code, name}). The buttons' own shape and the exchange's
// fields (exchange_package_id, exchange_express_*) are the page code's: no order of the account is an exchange. What is asserted: the request the page sends (snake_case, the id where
// the page puts it, the keys and nothing else, no continue flag), that NOTHING is sent unless the platform offers the button and the page's table has it for the order's type and
// status, what is read before and after, that the waybill is never in a result in the clear, and every outcome that is not clean.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { HttpTransport } from '../src/http.mjs';
import {
    EXCHANGE_KINDS, EXCHANGE_KIND_NAMES, checkKind, exchangeBody, exchangePath, judgeExchange, observedAfter, requestedAfter,
} from '../src/ark/aftersale-exchange.mjs';
import {
    BUTTONS, CODE_HOME, NO_LIST_FLAGS, OTHER_CARRIER, PATHS, RT, ST, chooseButton, companiesBody, continueFlagOf, expressEditProblem, fillExpressProblem, listFlagsOf, lookupOrder, offered, pickCarrier,
    promptOf, readLogisticsState, receiptProblem, receiveAndShipProblem, reimbursementConflict, returnsIdOnlyProblem, shipProblem, shownRequest,
} from '../src/ark/aftersale-logistics-write.mjs';
import { RISK, assertWriteRequest, writeEntry } from '../src/write-guard.mjs';
import { isReadRequest } from '../src/read-guard.mjs';
import { profileForPath } from '../src/sign.mjs';
import * as cmd from '../src/commands/aftersale-exchange.mjs';
import { cli, fakeChrome } from './support/cli.mjs';
import { NOW, harness, mismatch, ok, session, usage } from './support/http-harness.mjs';

const BASE = '/api/edith/after-sales';
const LIST = `${BASE}/returns/v3`;
const detailPath = (id) => `${BASE}/returns_v3/${id}`;
const RECEIPT = (id) => `${BASE}/returns/${id}/reception_v2`;
const RECEIVE_AND_SHIP = `${BASE}/receive_and_ship`;
const SHIP = `${BASE}/exchange/express`;
const EXPRESS_EDIT = '/api/edith/save_multi_express_v2';
const FILL = (id) => `${BASE}/returns/${id}/express`;
const COMPANIES = '/api/edith/package/logistics/companies';
const RETURN_COMPANIES = `${BASE}/returns/companies/v1`;
const ID = 'R9000000000000001';
const PKG = 'P900000000000001';
const EXPKG = 'P900000000000002';
const USER = 'feedfacefeedfacefeedface';
const NO = 'ZT20261010001234';
const NO2 = 'SF20261010005678';
const T0 = Date.parse('2026-10-10T10:00:00+08:00');
const refused = (e) => e.code === 'WRITE_GUARD' && e.requestNotSent === true;

const PERSONAL = { nick_name: 'BUYER-NICK', return_phone: '13800001111', return_recipient: 'BUYER-NAME', return_address: 'BUYER-ADDRESS-9', desc: 'BUYER-TEXT-XYZ', seller_name: 'SHOP-NAME-Q' };
const CARRIERS = [{ code: 'zto', name: '中通速递' }, { code: 'sf', name: '顺丰速运' }, { code: 'yunda', name: '韵达速递' }];
const RETURN_CARRIERS = [{ code: 'zto', name: '中通速递' }, { code: 'shunfeng', name: '顺丰速运' }];

const act = (code, text = '动作', blocked = false, extra = {}) => ({ code, text, blocked, ...extra });
const RECEIVE_BUTTONS = Object.freeze([act('EXCHANGE_WAIT_RECEIVE_CONFIRM_RECEIPT', '确认收货'), act('EXCHANGE_WAIT_RECEIVE_CONFIRM_REFUND', '同意直接退款'), act('EXCHANGE_WAIT_RECEIVE_REJECT', '拒绝')]);
const SHIP_BUTTONS = Object.freeze([act('EXCHANGE_WAIT_RECEIVE_CONFIRM_RECEIPT_AND_SHIP', '确认收货并发货'), act('EXCHANGE_WAIT_RECEIVE_REJECT', '拒绝')]);
const SEND_BUTTONS = Object.freeze([act('EXCHANGE_WAIT_MERCHANT_EXPRESS_SHIP', '发货')]);
const EDIT_BUTTONS = Object.freeze([act('EXCHANGE_WAIT_USER_RECEIVE_MODIFY_EXPRESS_NO', '修改物流信息')]);
const FILL_BUTTONS = Object.freeze([act('RETURN_WAIT_EXPRESS_FILL_EXPRESS_NO', '代买家填写退货运单号'), act('RETURN_WAIT_EXPRESS_REFUND', '直接退款')]);

/** An order in progress (fictional values). `over` overrides the fields below; keys with `undefined` are left out of the answers. */
const order = (over = {}) => ({
    status: 3, return_type: 2, sub_status: 301, update_at: T0 + 1000, time: T0, applied_amount: 12.34, expected_refund_amount: 12.34, exchange_transfer_return_price: 30, refund_fee: 0, refunded: false,
    refund_status: 0, arbitrate_before_status: 0, reason: 10170, package_id: PKG, actions: RECEIVE_BUTTONS, ...over,
});
const strip = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));
const rowOf = (o, id = ID) => strip({
    returns_id: id, order_id: 'ORD0001', package_id: o.package_id, status: o.status, sub_status: o.sub_status, return_type: o.return_type, time: o.time, update_at: o.update_at,
    applied_amount: o.applied_amount, expected_refund_amount: o.expected_refund_amount, reason: o.reason, deadline_for_sort: T0 + 36 * 3_600_000, refund_fee: o.refund_fee, refunded: o.refunded,
    skus: [{ sku_id: 'd0d0d0d0d0d0d0d0d0d0d001', sku_name: 'Item 1 Alpha' }], user_id: USER, sign_auto_receive_type: 0, ...PERSONAL,
});
const detailOf = (o, id = ID) => {
    const { actions, exchange, ret, ...rest } = o;
    const afterSale = strip({
        ...rowOf(rest, id), exchange_transfer_return_price: o.exchange_transfer_return_price, refund_status: o.refund_status, arbitrate_before_status: o.arbitrate_before_status,
        actions, need_receive_and_ship: false, ...(exchange ?? {}), ...(ret ?? {}),
    });
    for (const k of ['biz_identity', 'new_reimbursement_window', 'promise_ship_fee', 'rems_logistic_intercept_order']) if (o[k] !== undefined) afterSale[k] = o[k];
    return {
        after_sale: afterSale,
        extra_info: {
            progress_nodes: [{ sequence: 1, name: 'node', is_current_node: true, arrived: true, extends_infos: { autoAuditDeadline: '2026-10-11 22:00:00' } }],
            audit_infos: { audit_status: 15, audit_result: 200, audit_reason: 0, audit_create_at: T0, audit_deadline: T0 + 36 * 3_600_000 },
            refund_info: { refund_fee: o.refund_fee, refund_status: o.refund_status },
            confirm_recipient: 'BUYER-NAME',
        },
    };
};
const stateOf = (o) => readLogisticsState(detailOf(o), ID, rowOf(o));

/**
 * The simulated platform: the list, the detail, the two carrier lists and the five writes. `effect` says what a write does: 'declared' (what the page says it leads to), 'none' (ok and
 * nothing), 'other-number' (the waybill recorded is another one), 'refund' (also refunds), 'status-only' (the status moves, no waybill is recorded); `lag` is how many detail reads
 * still show the old order; `answer` replaces a write's answer; `data` is its data; `listRows` replaces the list's rows.
 */
function platform({ ord = order(), effect = 'declared', lag = 0, answer, data, carriers = CARRIERS, returnCarriers = RETURN_CARRIERS, listRows, readFailsAfter = false } = {}) {
    const st = { order: { ...ord }, old: null, stale: 0, writes: [], carrierBodies: [], returnCarrierReads: 0 };
    const apply = (r) => {
        const o = st.order;
        st.old = { ...o };
        st.stale = lag;
        if (effect === 'none') return;
        o.update_at += 1000;
        delete o.actions;
        if (effect === 'refund') { o.refunded = true; o.refund_status = 2; o.refund_fee = 12.34; }
        const body = r.body;
        if (r.pathname === RECEIPT(ID)) { o.status = ST.WAITING_MERCHANT_EXPRESS; return; }
        if (r.pathname === FILL(ID)) {
            o.status = ST.RECEIVED_PENDING;
            if (effect === 'status-only') return;
            o.ret = { return_express_no: effect === 'other-number' ? 'OTHER000000001' : body.express_no, return_express_company: body.express_company };
            return;
        }
        const code = r.pathname === EXPRESS_EDIT ? body.update_express_info_list[0].express_company_code : body.express_company_code;
        const no = r.pathname === EXPRESS_EDIT ? body.update_express_info_list[0].express_no : body.express_no;
        if (r.pathname !== EXPRESS_EDIT) o.status = ST.WAITING_USER_RECEIVE;
        if (effect === 'status-only') return;
        o.exchange = { ...(o.exchange ?? {}), exchange_package_id: o.exchange?.exchange_package_id ?? EXPKG, exchange_express_no: effect === 'other-number' ? 'OTHER000000001' : no, exchange_express_company: code };
    };
    const handler = (r) => {
        if (r.pathname === LIST) {
            const q = new URLSearchParams(r.search).get('keywords');
            const rows = listRows ?? (q === ID ? [rowOf(st.order)] : []);
            return ok({ after_sales: rows, total_count: rows.length });
        }
        if (r.pathname === detailPath(ID)) {
            if (readFailsAfter && st.writes.length) return { code: -1, success: false, msg: '[服务端处理失败] 用户区域路由失败:getAfterSaleDetailById' };
            const shown = st.stale > 0 ? st.old : st.order;
            if (st.stale > 0) st.stale -= 1;
            return ok(detailOf(shown));
        }
        if (r.pathname === COMPANIES) { st.carrierBodies.push(r.body); return ok(carriers); }
        if (r.pathname === RETURN_COMPANIES) { st.returnCarrierReads += 1; return ok(returnCarriers); }
        if ([RECEIPT(ID), RECEIVE_AND_SHIP, SHIP, EXPRESS_EDIT, FILL(ID)].includes(r.pathname) && ['POST', 'PUT'].includes(r.method)) {
            st.writes.push({ method: r.method, pathname: r.pathname, body: r.body, rawBody: r.rawBody, headers: r.headers });
            if (answer) return answer;
            apply(r);
            return ok(data === undefined ? {} : data);
        }
        throw new Error(`unexpected request ${r.method} ${r.pathname}`);
    };
    return { st, handler };
}
const run = async (opts, cfg) => {
    const p = platform(cfg);
    const h = harness(p.handler);
    const out = await cmd.run({ id: ID, ...opts }, h.ctx);
    return { out, r: out.result, it: out.result.items[0], h, st: p.st };
};
const seq = (h) => h.seen.map((s) => `${s.method} ${s.pathname.replace(`${BASE}/`, '')}`);
const DETAIL = `GET returns_v3/${ID}`;
const post = (path, body, method = 'POST') => ({ method, url: `https://ark.xiaohongshu.com${path}`, body: typeof body === 'string' || body === undefined ? body : JSON.stringify(body) });

const SHIP_OPTS = { 'express-company-code': 'zto', 'express-no': NO };

// ════════ the pure parts ════════

test('checkKind / exchangePath / exchangeBody: five kinds; the wire body has the page\'s keys in the page\'s order; the id is checked before it reaches a path; a preview carries null for what is read at --execute', () => {
    assert.deepEqual(EXCHANGE_KIND_NAMES, ['receive', 'receive-and-ship', 'ship', 'express-edit', 'fill-express']);
    assert.deepEqual(EXCHANGE_KIND_NAMES.map((k) => EXCHANGE_KINDS[k].write), ['aftersale.exchange.receive', 'aftersale.exchange.receive_and_ship', 'aftersale.exchange.ship', 'aftersale.exchange.express_edit', 'aftersale.returns.express_fill']);
    assert.deepEqual(EXCHANGE_KIND_NAMES.map((k) => EXCHANGE_KINDS[k].method), ['POST', 'POST', 'PUT', 'POST', 'PUT']);
    assert.equal(checkKind(' ship '), 'ship');
    for (const bad of [undefined, '', 'both', 'Ship', 3, null]) assert.throws(() => checkKind(bad), (e) => usage(e) && /--kind is required: receive .*receive-and-ship .*ship .*express-edit .*fill-express /.test(e.message), String(bad));
    assert.equal(exchangePath('receive', ID), `edith:/after-sales/returns/${ID}/reception_v2`);
    assert.equal(exchangePath('receive-and-ship', ID), 'edith:/after-sales/receive_and_ship');
    assert.equal(exchangePath('ship', ID), 'edith:/after-sales/exchange/express');
    assert.equal(exchangePath('express-edit', ID), 'edith:/save_multi_express_v2');
    assert.equal(exchangePath('fill-express', ID), `edith:/after-sales/returns/${ID}/express`);
    const carrier = { code: 'zto', name: '中通速递' };
    assert.deepEqual(exchangeBody('receive', ID), { returns_id: ID, goods: [] });
    assert.deepEqual(Object.keys(exchangeBody('receive-and-ship', ID, { carrier, expressNo: NO })), ['express_company_code', 'express_no', 'returns_id']);
    assert.deepEqual(exchangeBody('receive-and-ship', ID, { carrier, expressNo: NO }), { express_company_code: 'zto', express_no: NO, returns_id: ID });
    assert.deepEqual(Object.keys(exchangeBody('ship', ID, { carrier, expressNo: NO })), ['returns_id', 'express_company_code', 'express_no', 'express_company_name']);
    assert.equal(exchangeBody('ship', ID, { carrier, expressNo: NO }).express_company_name, '中通速递');
    assert.deepEqual(exchangeBody('express-edit', ID, { carrier, expressNo: NO, exchangePackageId: EXPKG }), {
        package_id: EXPKG, update_express_info_list: [{ delivery_package_id: EXPKG, express_company_code: 'zto', express_no: NO }],
    });
    assert.deepEqual(exchangeBody('fill-express', ID, { carrier, expressNo: NO }), { express_company: '中通速递', express_no: NO });
    // a preview does not know what is read at --execute
    assert.equal(exchangeBody('ship', ID, { carrier: { code: 'zto', name: null }, expressNo: NO }).express_company_name, null);
    assert.equal(exchangeBody('express-edit', ID, { carrier, expressNo: NO }).package_id, null);
    for (const bad of ['', 'a b', 'R1', 'R1/../x', 'R?x=1&aaaa', 'x'.repeat(33), undefined]) {
        assert.throws(() => exchangePath('receive', bad), usage, String(bad));
        assert.throws(() => exchangeBody('receive', bad), usage, String(bad));
        assert.throws(() => exchangePath('fill-express', bad), usage, String(bad));
    }
    assert.throws(() => exchangePath('nope', ID), usage);
});

test('the registry: aftersale.exchange.receive is {returns_id, goods: []} on the path of the same id — the very request 「已收到货同意退款」 sends, so it is the only thing the body can say; anything else is refused before it is sent', () => {
    const good = { returns_id: ID, goods: [] };
    assert.equal(assertWriteRequest(post(RECEIPT(ID), good), 'aftersale.exchange.receive').id, 'aftersale.exchange.receive');
    assert.equal(assertWriteRequest(post(RECEIPT(ID), JSON.stringify(good)), 'aftersale.exchange.receive').id, 'aftersale.exchange.receive');
    for (const [bad, why, re] of [
        [{ returns_id: ID, goods: [{ sku_id: 'S1', count: 1 }] }, 'a goods list', /goods must be \[\]/], [{ returns_id: ID }, 'no goods', /goods must be \[\]/], [{ returns_id: ID, goods: null }, 'goods null', /goods must be/],
        [{ goods: [] }, 'no id', /returns_id must be/], [{ returns_id: 'a b', goods: [] }, 'a bad id', /returns_id must be/], [{ returns_id: 'R9000000000000002', goods: [] }, 'another order in the body', /the id in the path/],
        [{ ...good, ignore_warning: true }, 'a flag', /continue \/ bypass flag/], [{ ...good, confirm_delivery: false }, 'a delivery flag, even false', /continue \/ bypass flag/], [{ ...good, bypass_express_no_verification: true }, 'bypass', /continue \/ bypass flag/],
        [{ ...good, force: true }, 'force', /continue \/ bypass flag/], [{ ...good, is_confirm_delivery: true }, 'is_confirm_delivery', /continue \/ bypass flag/], [{ ...good, skipCheck: 1 }, 'skipCheck', /continue \/ bypass flag/],
        [{ ...good, update_at: T0 }, 'a key the page does not send here', /update_at/], [{ ...good, express_no: NO }, 'a waybill', /express_no/], [{ returnsId: ID, goods: [] }, 'camelCase', /returns_id must be/],
    ]) assert.throws(() => assertWriteRequest(post(RECEIPT(ID), bad), 'aftersale.exchange.receive'), (e) => refused(e) && re.test(e.message), why);
    for (const id of ['%20;x', 'ab', 'a b c d e f', 'x'.repeat(40), 'ok1234;rm', 'ok1234%2Fx']) {
        assert.throws(() => assertWriteRequest(post(RECEIPT(id), { returns_id: id, goods: [] }), 'aftersale.exchange.receive'), (e) => refused(e) && /returns_id must be/.test(e.message), id);
    }
    for (const p of [`${BASE}/returns/reception_v2`, `${BASE}/returns/a/b/reception_v2`, `${BASE}/returns/${ID}/reception/reject`, `${BASE}/returns/${ID}/reception/delay`, `${BASE}/returns/transfer`]) {
        assert.throws(() => assertWriteRequest(post(p, good), 'aftersale.exchange.receive'), refused, p);
    }
    assert.throws(() => assertWriteRequest({ method: 'GET', url: `https://ark.xiaohongshu.com${RECEIPT(ID)}` }, 'aftersale.exchange.receive'), refused);
    assert.throws(() => assertWriteRequest(post(RECEIPT(ID), undefined), 'aftersale.exchange.receive'), refused);
    assert.throws(() => assertWriteRequest(post(RECEIPT(ID), [good]), 'aftersale.exchange.receive'), refused, 'a list body');
    assert.throws(() => assertWriteRequest(post(`${RECEIPT(ID)}?x=1`, good), 'aftersale.exchange.receive'), refused, 'a query the page does not send');
});

test('the registry: receive_and_ship, ship and express_edit take the waybill kinds\' bodies — no continue flag anywhere (also inside the list entry), no selfdelivery, no space in the number, one entry that carries the exchange package twice', () => {
    const ras = { express_company_code: 'zto', express_no: NO, returns_id: ID };
    assert.equal(assertWriteRequest(post(RECEIVE_AND_SHIP, ras), 'aftersale.exchange.receive_and_ship').id, 'aftersale.exchange.receive_and_ship');
    const ship = { returns_id: ID, express_company_code: 'zto', express_no: NO, express_company_name: '中通速递' };
    assert.equal(assertWriteRequest(post(SHIP, ship, 'PUT'), 'aftersale.exchange.ship').id, 'aftersale.exchange.ship');
    const edit = { package_id: EXPKG, update_express_info_list: [{ delivery_package_id: EXPKG, express_company_code: 'zto', express_no: NO }] };
    assert.equal(assertWriteRequest(post(EXPRESS_EDIT, edit), 'aftersale.exchange.express_edit').id, 'aftersale.exchange.express_edit');
    for (const [id, path, good, method] of [['aftersale.exchange.receive_and_ship', RECEIVE_AND_SHIP, ras, 'POST'], ['aftersale.exchange.ship', SHIP, ship, 'PUT']]) {
        for (const [bad, why, re] of [
            [{ ...good, ignore_warning: true }, 'ignore_warning', /continue \/ bypass flag/], [{ ...good, ignore_warning: false }, 'ignore_warning false', /continue \/ bypass flag/],
            [{ ...good, ignoreWarning: true }, 'ignoreWarning', /continue \/ bypass flag/], [{ ...good, confirm_delivery: true }, 'confirm_delivery', /continue \/ bypass flag/],
            [{ ...good, bypass_express_no_verification: true }, 'bypass', /continue \/ bypass flag/], [{ ...good, express_company_code: 'selfdelivery' }, 'the 无物流发货 form', /selfdelivery/],
            [{ ...good, express_company_code: 'a b' }, 'a code with a space', /carrier code/], [{ ...good, express_company_code: '' }, 'an empty code', /carrier code/], [{ ...good, express_company_code: 'x'.repeat(41) }, 'a code of 41', /carrier code/],
            [{ ...good, express_no: 'ZT 1' }, 'a number with a space', /spaces/], [{ ...good, express_no: '' }, 'an empty number', /non-empty/], [{ ...good, express_no: 7 }, 'a number that is a number', /non-empty/],
            [{ ...good, express_no: 'N'.repeat(65) }, 'a number of 65', /at most 64/], [{ ...good, returns_id: 'a b' }, 'a bad id', /returns_id must be/], [{ ...good, uid: 'u' }, 'a uid', /uid/],
        ]) assert.throws(() => assertWriteRequest(post(path, bad, method), id), (e) => refused(e) && re.test(e.message), `${id}: ${why}`);
        assert.equal(assertWriteRequest(post(path, { ...good, express_no: 'N'.repeat(64) }, method), id).id, id, 'exactly 64 characters');
        assert.throws(() => assertWriteRequest(post(path, good, method === 'POST' ? 'PUT' : 'POST'), id), refused, 'the other method');
        assert.throws(() => assertWriteRequest(post(`${path}?x=1`, good, method), id), refused, 'a query');
    }
    assert.throws(() => assertWriteRequest(post(SHIP, { ...ship, express_company_name: '' }, 'PUT'), 'aftersale.exchange.ship'), (e) => refused(e) && /express_company_name/.test(e.message));
    assert.throws(() => assertWriteRequest(post(SHIP, { ...ship, express_company_name: '中\n通' }, 'PUT'), 'aftersale.exchange.ship'), (e) => refused(e) && /one line/.test(e.message));
    assert.throws(() => assertWriteRequest(post(SHIP, { ...ship, express_company_name: '通'.repeat(61) }, 'PUT'), 'aftersale.exchange.ship'), (e) => refused(e) && /at most 60/.test(e.message));
    assert.throws(() => assertWriteRequest(post(SHIP, (({ express_company_name, ...rest }) => rest)(ship), 'PUT'), 'aftersale.exchange.ship'), refused);
    for (const [bad, why, re] of [
        [{ ...edit, confirm_delivery: true }, 'confirm_delivery', /continue \/ bypass flag/], [{ ...edit, confirm_delivery: false }, 'confirm_delivery false', /continue \/ bypass flag/], [{ ...edit, uid: 'u-1' }, 'a uid', /uid/],
        [{ package_id: EXPKG, update_express_info_list: [] }, 'an empty list', /exactly one entry/], [{ package_id: EXPKG, update_express_info_list: [edit.update_express_info_list[0], edit.update_express_info_list[0]] }, 'two entries', /exactly one entry/],
        [{ package_id: EXPKG, update_express_info_list: 'x' }, 'a text list', /exactly one entry/], [{ package_id: EXPKG, update_express_info_list: ['x'] }, 'an entry that is a text', /must be an object/],
        [{ package_id: EXPKG, update_express_info_list: [{ ...edit.update_express_info_list[0], delivery_package_id: 'P900000000000009' }] }, 'another package in the entry', /delivery_package_id must be the package_id/],
        [{ package_id: EXPKG, update_express_info_list: [{ ...edit.update_express_info_list[0], ignore_warning: true }] }, 'a flag in the entry', /the entry carries ignore_warning: a continue \/ bypass flag/],
        [{ package_id: EXPKG, update_express_info_list: [{ ...edit.update_express_info_list[0], express_url_proof_list: ['u'] }] }, 'a proof list', /express_url_proof_list/],
        [{ package_id: EXPKG, update_express_info_list: [{ ...edit.update_express_info_list[0], express_company_code: 'selfdelivery' }] }, 'selfdelivery', /selfdelivery/],
        [{ package_id: EXPKG, update_express_info_list: [{ ...edit.update_express_info_list[0], express_no: 'A B' }] }, 'a space', /entry's express_no must not contain spaces/],
        [{ package_id: 'a b', update_express_info_list: [{ ...edit.update_express_info_list[0], delivery_package_id: 'a b' }] }, 'a bad package id', /package_id must be/],
        [{ package_id: null, update_express_info_list: [{ ...edit.update_express_info_list[0], delivery_package_id: null }] }, 'no package id (a preview\'s null)', /package_id must be/],
    ]) assert.throws(() => assertWriteRequest(post(EXPRESS_EDIT, bad), 'aftersale.exchange.express_edit'), (e) => refused(e) && re.test(e.message), why);
    assert.throws(() => assertWriteRequest(post('/api/edith/fulfillment/order/update_multi_express', edit), 'aftersale.exchange.express_edit'), refused, 'the order app\'s own call');
});

test('the registry: aftersale.returns.express_fill is PUT {express_company: <the NAME>, express_no} with the id in the path only; the entries are told apart by their risk, undo, read and path', () => {
    const good = { express_company: '中通速递', express_no: NO };
    assert.equal(assertWriteRequest(post(FILL(ID), good, 'PUT'), 'aftersale.returns.express_fill').id, 'aftersale.returns.express_fill');
    for (const [bad, why, re] of [
        [{ ...good, returns_id: ID }, 'the id in the body', /the body carries returns_id: the page's has express_company, express_no/], [{ ...good, express_company_code: 'zto' }, 'a code', /the body carries express_company_code/],
        [{ ...good, ignore_warning: true }, 'ignore_warning', /continue \/ bypass flag/],
        [{ ...good, confirm_delivery: true }, 'confirm_delivery', /continue \/ bypass flag/], [{ ...good, express_company: '' }, 'no company', /express_company must be/], [{ ...good, express_company: 5 }, 'a company that is a number', /express_company must be/],
        [{ ...good, express_no: 'A B' }, 'a space', /spaces/], [{ ...good, express_no: '' }, 'no number', /non-empty/], [{ express_company: '中通速递' }, 'no number key', /non-empty/],
    ]) assert.throws(() => assertWriteRequest(post(FILL(ID), bad, 'PUT'), 'aftersale.returns.express_fill'), (e) => refused(e) && re.test(e.message), why);
    for (const id of ['%20;x', 'ab', 'a b c d e f', 'x'.repeat(40)]) assert.throws(() => assertWriteRequest(post(FILL(id), good, 'PUT'), 'aftersale.returns.express_fill'), (e) => refused(e) && /letters and digits/.test(e.message), id);
    assert.throws(() => assertWriteRequest(post(FILL(ID), good, 'POST'), 'aftersale.returns.express_fill'), refused, 'POST');
    assert.throws(() => assertWriteRequest(post(`${BASE}/returns/${ID}/express/x`, good, 'PUT'), 'aftersale.returns.express_fill'), refused, 'another path');
    for (const [id, risk, undo] of [
        ['aftersale.exchange.receive', RISK.BUYER_CONTACT, null], ['aftersale.exchange.receive_and_ship', RISK.BUYER_CONTACT, 'aftersale.exchange.express_edit'], ['aftersale.exchange.ship', RISK.BUYER_CONTACT, 'aftersale.exchange.express_edit'],
        ['aftersale.exchange.express_edit', RISK.BUYER_CONTACT, 'self'], ['aftersale.returns.express_fill', RISK.BUYER_CONTACT, null],
    ]) {
        const e = writeEntry(id);
        assert.deepEqual([e.risk, e.undo, e.read, e.live], [risk, undo, 'aftersale', null], id);
        assert.equal(isReadRequest(e.method, e.path.replace('*', 'x'), '{}'), false, id);
        assert.ok(e.evidence.length > 150, id);
        assert.equal(e.http, undefined, id);
    }
    assert.equal(profileForPath(RECEIPT(ID)).appId, 'fulfillmentaftersaleark');
    assert.equal(profileForPath(SHIP).appId, 'fulfillmentaftersaleark');
    assert.equal(profileForPath(FILL(ID)).appId, 'fulfillmentaftersaleark');
    assert.deepEqual(cmd.WRITE_IDS, ['aftersale.exchange.receive', 'aftersale.exchange.receive_and_ship', 'aftersale.exchange.ship', 'aftersale.exchange.express_edit', 'aftersale.returns.express_fill']);
});

test('the registry: each exchange write\'s path is exactly its own — the same method and the entry\'s own good body at a changed last segment, an extra segment, a trailing slash or another prefix are refused', () => {
    const own = [
        ['aftersale.exchange.receive', RECEIPT(ID), { returns_id: ID, goods: [] }, 'POST'],
        ['aftersale.exchange.receive_and_ship', RECEIVE_AND_SHIP, { express_company_code: 'zto', express_no: NO, returns_id: ID }, 'POST'],
        ['aftersale.exchange.ship', SHIP, { returns_id: ID, express_company_code: 'zto', express_no: NO, express_company_name: '中通速递' }, 'PUT'],
        ['aftersale.exchange.express_edit', EXPRESS_EDIT, { package_id: EXPKG, update_express_info_list: [{ delivery_package_id: EXPKG, express_company_code: 'zto', express_no: NO }] }, 'POST'],
        ['aftersale.returns.express_fill', FILL(ID), { express_company: '中通速递', express_no: NO }, 'PUT'],
    ];
    for (const [id, path, good, method] of own) {
        assert.equal(assertWriteRequest(post(path, good, method), id).id, id, `${id}: its own path takes its own good body`);
        const variants = [path.replace(/[^/]+$/, 'x_other'), `${path}/x_other`, `${path}/`, path.replace(/^\/api\/edith\//, '/api/x_other/')];
        for (const p of variants) assert.throws(() => assertWriteRequest(post(p, good, method), id), refused, `${id}: ${p}`);
    }
});

test('the shared checks the guard and the commands stand on: the continue flags are found anywhere, a returns-id-only body is only that, the carrier name is held to one line', () => {
    assert.equal(continueFlagOf({ a: 1, ignore_warning: false }), 'ignore_warning');
    assert.equal(continueFlagOf({ confirmDelivery: true }), 'confirmDelivery');
    assert.equal(continueFlagOf({ is_confirm_delivery: true }), 'is_confirm_delivery');
    assert.equal(continueFlagOf({ express_no: 'x', returns_id: ID }), undefined);
    assert.equal(continueFlagOf('x'), undefined);
    assert.equal(returnsIdOnlyProblem({ returns_id: ID }), null);
    assert.match(returnsIdOnlyProblem({ returns_id: ID, reason: 1 }), /carries reason/, 'the merged refuse form is not this write');
    assert.match(returnsIdOnlyProblem({ returns_id: ID, ignore_warning: false }), /continue \/ bypass flag/);
    assert.match(returnsIdOnlyProblem({ returns_id: 'a' }), /returns_id must be/);
    assert.equal(receiptProblem({ returns_id: ID, goods: [] }, RECEIPT(ID)), null);
    assert.match(receiptProblem({ returns_id: ID, goods: [] }, RECEIPT('R9000000000000002')), /the id in the path/);
    assert.equal(receiveAndShipProblem({ express_company_code: '小飞侠速递', express_no: NO, returns_id: ID }), null, 'a carrier code of any script');
    assert.equal(shipProblem({ returns_id: ID, express_company_code: 'zto', express_no: NO, express_company_name: '中通速递' }), null);
    assert.equal(expressEditProblem({ package_id: EXPKG, update_express_info_list: [{ delivery_package_id: EXPKG, express_company_code: 'zto', express_no: NO }] }), null);
    assert.equal(fillExpressProblem({ express_company: '其他快递', express_no: NO }, FILL(ID)), null);
    assert.match(fillExpressProblem({ express_company: '其他快递', express_no: NO }, `${BASE}/returns/${ID}/x`), /id in the path/);
});

test('readLogisticsState: the order as the detail and the list row say it; what the writes add is text when it is there and null when it is not; the buyer\'s account id is read and never carried into the result shown', () => {
    const s = stateOf(order({ status: 13, actions: EDIT_BUTTONS, exchange: { exchange_package_id: EXPKG, exchange_express_no: NO, exchange_express_company: 'zto', exchange_express_company_name: '中通速递' }, ret: { return_express_no: NO2, return_express_company: '顺丰速运', return_express_company_code: 'sf' } }));
    assert.deepEqual([s.returnsId, s.status, s.returnType, s.packageId, s.userId], [ID, 13, 2, PKG, USER]);
    assert.deepEqual(s.exchange, { packageId: EXPKG, expressNo: NO, company: 'zto', companyCode: null, companyName: '中通速递' });
    assert.deepEqual(s.returnExpress, { no: NO2, company: '顺丰速运', companyCode: 'sf' });
    assert.deepEqual([s.interceptOrderPresent, s.refundOnlyDeliveryStatus, s.needReceiveAndShip], [false, null, false]);
    assert.deepEqual(s.list, { signAutoReceiveType: 0, signAutoReceiveSet: false, agreeAutoRejectAudit: null, hideLogisticsIntercept: null });
    // without a list row nothing of the list is stated
    assert.deepEqual(readLogisticsState(detailOf(order()), ID).list, NO_LIST_FLAGS);
    const bare = stateOf(order());
    assert.deepEqual(bare.exchange, { packageId: null, expressNo: null, company: null, companyCode: null, companyName: null });
    assert.deepEqual(bare.returnExpress, { no: null, company: null, companyCode: null });
    // what is there must be text
    const bad = (mut) => { const d = detailOf(order()); mut(d.after_sale); return d; };
    for (const [d, why] of [
        [bad((a) => { a.user_id = 5; }), 'a user id that is a number'], [bad((a) => { a.package_id = {}; }), 'a package id that is an object'], [bad((a) => { a.exchange_express_no = 7; }), 'an exchange waybill that is a number'],
        [bad((a) => { a.return_express_company = []; }), 'a company that is a list'], [bad((a) => { a.refund_only_delivery_status = '1'; }), 'a delivery status that is text'],
        [bad((a) => { a.need_receive_and_ship = 'yes'; }), 'a flag that is text'], [bad((a) => { a.rems_logistic_intercept_order = Symbol.iterator; }), 'an interception order of a shape not seen'],
    ]) assert.throws(() => readLogisticsState(d, ID, rowOf(order())), mismatch, why);
    // a field that is null or an empty text is not stated, not a shape that was not seen
    const emptied = readLogisticsState(bad((a) => { a.exchange_express_no = null; a.return_express_no = ''; a.user_id = null; }), ID, null);
    assert.deepEqual([emptied.exchange.expressNo, emptied.returnExpress.no, emptied.userId], [null, null, null]);
    // the interception order is read as the page reads it: truthy
    for (const [v, want] of [[undefined, false], [null, false], [{}, false], [{ order_no: 'x' }, true], ['x', true], [0, false], [1, true], [true, true], [false, false], ['', false]]) {
        assert.equal(readLogisticsState(bad((a) => { if (v !== undefined) a.rems_logistic_intercept_order = v; }), ID, null).interceptOrderPresent, want, JSON.stringify(v));
    }
    // the list row's flags
    assert.deepEqual(listFlagsOf({ returns_id: ID, sign_auto_receive_type: 1, agree_auto_reject_audit: true }), { signAutoReceiveType: 1, signAutoReceiveSet: true, agreeAutoRejectAudit: true, hideLogisticsIntercept: null });
    assert.deepEqual(listFlagsOf({ returns_id: ID, sign_auto_receive_type: 2, agree_auto_reject_audit: 0, hide_logistics_intercept: true }), { signAutoReceiveType: 2, signAutoReceiveSet: true, agreeAutoRejectAudit: false, hideLogisticsIntercept: true });
    assert.deepEqual(listFlagsOf({ returns_id: ID }), { signAutoReceiveType: null, signAutoReceiveSet: null, agreeAutoRejectAudit: null, hideLogisticsIntercept: null });
    assert.throws(() => listFlagsOf({ returns_id: ID, sign_auto_receive_type: '1' }), mismatch);
    assert.throws(() => listFlagsOf({ returns_id: ID, agree_auto_reject_audit: 'true' }), mismatch);
    assert.throws(() => listFlagsOf({ returns_id: ID, agree_auto_reject_audit: 2 }), mismatch);
});

test('lookupOrder / offered / chooseButton / pickCarrier: the list answers for the id or says so; the server\'s buttons decide; a button off its row of the page\'s table is not judged; the carrier is one the platform lists', () => {
    assert.equal(lookupOrder(ok({ after_sales: [rowOf(order())] }).data, ID).row.returns_id, ID);
    assert.match(lookupOrder({ after_sales: [] }, ID).conflict, /the after-sales list has no order R9000000000000001/);
    assert.throws(() => lookupOrder({}, ID), mismatch);
    assert.throws(() => lookupOrder(null, ID), mismatch);
    assert.throws(() => lookupOrder({ after_sales: [{ returns_id: ID }] }, ID), mismatch, 'a row that does not name itself');
    // offered
    assert.match(offered(stateOf(order({ status: 4, actions: undefined })), ['X'], '确认收货').conflict, /sent no action buttons.*「确认收货」/);
    const withRefund = offered(stateOf(order({ actions: [act('REFUND_ONLY_OPERATION_REFUND', '同意退款')] })), ['EXCHANGE_WAIT_RECEIVE_CONFIRM_RECEIPT'], '确认收货').conflict;
    assert.match(withRefund, /does not offer 「确认收货」.*it does carry REFUND_ONLY_OPERATION_REFUND \(enabled\) → xhs aftersale-agree --kind refund \| exchange-refund \| receive-refund/);
    assert.match(offered(stateOf(order({ actions: [act('EXCHANGE_WAIT_RECEIVE_CONFIRM_RECEIPT', '确认收货', true, { hint: '买家处理中' })] })), ['EXCHANGE_WAIT_RECEIVE_CONFIRM_RECEIPT'], '确认收货').conflict,
        /「确认收货」 \(EXCHANGE_WAIT_RECEIVE_CONFIRM_RECEIPT\) disabled \(blocked\): 买家处理中$/);
    assert.throws(() => offered(stateOf(order({ actions: [{ code: 'EXCHANGE_WAIT_RECEIVE_CONFIRM_RECEIPT', text: '确认收货' }] })), ['EXCHANGE_WAIT_RECEIVE_CONFIRM_RECEIPT'], '确认收货'), (e) => mismatch(e) && /no boolean blocked flag/.test(e.message));
    // chooseButton: the table of the page
    const ok1 = chooseButton({ state: stateOf(order()), codes: EXCHANGE_KINDS.receive.codes, label: '确认收货' });
    assert.deepEqual([ok1.action.code, ok1.alternatives], ['EXCHANGE_WAIT_RECEIVE_CONFIRM_RECEIPT', []]);
    const both = chooseButton({ state: stateOf(order({ actions: [act('EXCHANGE_PLATFORM_INVOLVED_CONFIRM_RECEIVE'), act('EXCHANGE_WAIT_RECEIVE_CONFIRM_RECEIPT')] })), codes: EXCHANGE_KINDS.receive.codes, label: '确认收货' });
    assert.equal(both.action.code, 'EXCHANGE_WAIT_RECEIVE_CONFIRM_RECEIPT', 'the one of the order\'s own status');
    assert.deepEqual(both.alternatives, []);
    assert.throws(() => chooseButton({ state: stateOf(order({ return_type: 1 })), codes: EXCHANGE_KINDS.receive.codes, label: '确认收货', extra: 'EXTRA SENTENCE' }),
        (e) => mismatch(e) && /offers 「确认收货」 \(EXCHANGE_WAIT_RECEIVE_CONFIRM_RECEIPT\) for 退货退款 in 待商家收货 \(status 3\).*EXTRA SENTENCE/.test(e.message));
    assert.throws(() => chooseButton({ state: stateOf(order({ status: 12 })), codes: EXCHANGE_KINDS.receive.codes, label: '确认收货' }), (e) => mismatch(e) && /status 12/.test(e.message));
    // the receipt of anything but an exchange is the refund call (the same request): the table holds both receipt buttons to type 2 and nothing else
    assert.deepEqual(BUTTONS.EXCHANGE_WAIT_RECEIVE_CONFIRM_RECEIPT.types, [RT.EXCHANGE]);
    assert.deepEqual(BUTTONS.EXCHANGE_PLATFORM_INVOLVED_CONFIRM_RECEIVE.types, [RT.EXCHANGE]);
    for (const code of ['RETURN_WAIT_RECEIVE_CONFIRM_REFUND']) assert.equal(Object.hasOwn(BUTTONS, code), false, `${code} is the refund's, not this package's`);
    // BUTTONS names every code CODE_HOME sends a refusal to — and CODE_HOME names the sibling commands
    for (const code of Object.keys(BUTTONS)) assert.ok(Object.hasOwn(CODE_HOME, code), code);
    // reimbursement window
    assert.equal(reimbursementConflict(stateOf(order()), '确认收货'), null);
    assert.equal(reimbursementConflict(stateOf(order({ new_reimbursement_window: true, promise_ship_fee: false })), '确认收货'), null);
    assert.match(reimbursementConflict(stateOf(order({ new_reimbursement_window: true, promise_ship_fee: true })), '确认收货'), /freight-reimbursement window open.*promiss\/express/);
    assert.throws(() => reimbursementConflict(stateOf(order({ new_reimbursement_window: true })), '确认收货'), (e) => mismatch(e) && /promise_ship_fee is not stated/.test(e.message));
    // carriers
    assert.deepEqual(companiesBody(PKG), { package_id: PKG, package_id_list: [PKG] });
    assert.deepEqual(pickCarrier(CARRIERS, 'zto'), { carrier: { code: 'zto', name: '中通速递' } });
    assert.match(pickCarrier(CARRIERS, 'ZTO').conflict, /not in the platform's list for this order.*codes are case-sensitive/);
    assert.match(pickCarrier(CARRIERS, 'other').conflict, /not in the platform's list/);
    assert.deepEqual(pickCarrier(RETURN_CARRIERS, 'other', { allowOther: true }), { carrier: { ...OTHER_CARRIER } });
    assert.equal(OTHER_CARRIER.name, '其他快递');
    assert.match(pickCarrier(RETURN_CARRIERS, 'sf', { allowOther: true }).conflict, /and it is not `other`/);
});

test('judgeExchange: the server\'s button for the order\'s type and status, the page\'s other flows named, and the order that already shows the waybill left alone', () => {
    const want = { carrier: { code: 'zto', name: null }, expressNo: NO };
    // receive
    const r = judgeExchange({ state: stateOf(order()), kind: 'receive' });
    assert.deepEqual([r.conflict, r.atDesired, r.action.code, r.exchangePackageId], [undefined, undefined, 'EXCHANGE_WAIT_RECEIVE_CONFIRM_RECEIPT', null]);
    assert.match(judgeExchange({ state: stateOf(order({ new_reimbursement_window: true, promise_ship_fee: true })), kind: 'receive' }).conflict, /freight-reimbursement window/);
    assert.match(judgeExchange({ state: stateOf(order({ status: 4, actions: undefined })), kind: 'receive' }).conflict, /sent no action buttons/);
    assert.throws(() => judgeExchange({ state: stateOf(order({ return_type: 1 })), kind: 'receive' }), (e) => mismatch(e) && /the platform offers 「确认收货」/.test(e.message));
    assert.match(judgeExchange({ state: stateOf(order({ actions: SHIP_BUTTONS })), kind: 'receive' }).conflict, /does not offer 「确认收货」.*EXCHANGE_WAIT_RECEIVE_CONFIRM_RECEIPT_AND_SHIP \(enabled\) → xhs aftersale-exchange --kind receive-and-ship/);
    // a waybill kind asked without a waybill is judged on its button alone (the command always gives one)
    assert.equal(judgeExchange({ state: stateOf(order({ status: 12, actions: SEND_BUTTONS })), kind: 'ship' }).action.code, 'EXCHANGE_WAIT_MERCHANT_EXPRESS_SHIP');
    assert.equal(judgeExchange({ state: stateOf(order({ status: 12, actions: SEND_BUTTONS, exchange: { exchange_express_no: NO, exchange_express_company: 'zto' } })), kind: 'ship' }).action.code,
        'EXCHANGE_WAIT_MERCHANT_EXPRESS_SHIP', 'a waybill the order records is compared only with one that was asked for');
    // receive-and-ship, ship
    const s = judgeExchange({ state: stateOf(order({ actions: SHIP_BUTTONS })), kind: 'receive-and-ship', want });
    assert.equal(s.action.code, 'EXCHANGE_WAIT_RECEIVE_CONFIRM_RECEIPT_AND_SHIP');
    assert.match(judgeExchange({ state: stateOf(order({ actions: SHIP_BUTTONS, new_reimbursement_window: true, promise_ship_fee: true })), kind: 'receive-and-ship', want }).conflict, /freight-reimbursement window/);
    assert.throws(() => judgeExchange({ state: stateOf(order({ actions: SHIP_BUTTONS, package_id: undefined })), kind: 'receive-and-ship', want }), (e) => mismatch(e) && /no package_id/.test(e.message));
    const shipped = judgeExchange({ state: stateOf(order({ status: 12, actions: SEND_BUTTONS })), kind: 'ship', want });
    assert.equal(shipped.action.code, 'EXCHANGE_WAIT_MERCHANT_EXPRESS_SHIP');
    assert.throws(() => judgeExchange({ state: stateOf(order({ status: 3, actions: SEND_BUTTONS })), kind: 'ship', want }), (e) => mismatch(e) && /status 3.*status 12/.test(e.message));
    // express-edit needs the exchange package id, and does not touch the freight window
    assert.throws(() => judgeExchange({ state: stateOf(order({ status: 13, actions: EDIT_BUTTONS })), kind: 'express-edit', want }), (e) => mismatch(e) && /no exchange_package_id/.test(e.message));
    const ed = judgeExchange({ state: stateOf(order({ status: 13, actions: EDIT_BUTTONS, exchange: { exchange_package_id: EXPKG, exchange_express_no: NO2, exchange_express_company: 'sf' } })), kind: 'express-edit', want });
    assert.deepEqual([ed.action.code, ed.exchangePackageId], ['EXCHANGE_WAIT_USER_RECEIVE_MODIFY_EXPRESS_NO', EXPKG]);
    // already there
    const same = (extra) => order({ status: 13, actions: EDIT_BUTTONS, exchange: { exchange_package_id: EXPKG, exchange_express_no: NO, exchange_express_company: 'zto' }, ...extra });
    assert.equal(judgeExchange({ state: stateOf(same()), kind: 'express-edit', want }).atDesired, true);
    assert.equal(judgeExchange({ state: stateOf(same({ actions: undefined })), kind: 'receive-and-ship', want }).atDesired, true, 'shipped (13) with this waybill and carrier');
    assert.equal(judgeExchange({ state: stateOf(same({ status: 4, actions: undefined })), kind: 'ship', want }).atDesired, true, 'completed counts');
    assert.equal(judgeExchange({ state: stateOf(same({ status: 12, actions: SEND_BUTTONS })), kind: 'ship', want }).atDesired, undefined, 'a waybill with the order not shipped on is not "done"');
    assert.equal(judgeExchange({ state: stateOf(same({ exchange: { exchange_package_id: EXPKG, exchange_express_no: NO2, exchange_express_company: 'zto' } })), kind: 'express-edit', want }).atDesired, undefined, 'another number');
    assert.equal(judgeExchange({ state: stateOf(same({ exchange: { exchange_package_id: EXPKG, exchange_express_no: NO, exchange_express_company: 'sf' } })), kind: 'express-edit', want }).atDesired, undefined, 'another carrier');
    // the carrier recorded by name only matches once the carrier's name is known
    const byName = same({ exchange: { exchange_package_id: EXPKG, exchange_express_no: NO, exchange_express_company_name: '中通速递' } });
    assert.equal(judgeExchange({ state: stateOf(byName), kind: 'express-edit', want }).atDesired, undefined);
    assert.equal(judgeExchange({ state: stateOf(byName), kind: 'express-edit', want: { carrier: { code: 'zto', name: '中通速递' }, expressNo: NO } }).atDesired, true);
    // fill-express: the buyer's shipment; done when the number is recorded and the order has moved on from 2
    const filled = (extra) => order({ status: 3, return_type: 1, actions: undefined, ret: { return_express_no: NO, return_express_company: '中通速递', return_express_company_code: 'zto' }, ...extra });
    assert.equal(judgeExchange({ state: stateOf(filled()), kind: 'fill-express', want }).atDesired, true);
    assert.equal(judgeExchange({ state: stateOf(filled({ status: 2, actions: FILL_BUTTONS })), kind: 'fill-express', want }).atDesired, undefined, 'status 2 is not "filled in"');
    const f = judgeExchange({ state: stateOf(order({ status: 2, return_type: 1, actions: FILL_BUTTONS })), kind: 'fill-express', want });
    assert.equal(f.action.code, 'RETURN_WAIT_EXPRESS_FILL_EXPRESS_NO');
    assert.match(f.warnings.join(' '), /confirm with the buyer first/);
    const fx = judgeExchange({ state: stateOf(order({ status: 2, return_type: 2, actions: [act('EXCHANGE_WAIT_EXPRESS_FILL_EXPRESS_NO')] })), kind: 'fill-express', want });
    assert.equal(fx.action.code, 'EXCHANGE_WAIT_EXPRESS_FILL_EXPRESS_NO');
    assert.throws(() => judgeExchange({ state: stateOf(order({ status: 2, return_type: 2, actions: FILL_BUTTONS })), kind: 'fill-express', want }), (e) => mismatch(e) && /退货退款 .*|换货/.test(e.message));
});

test('requestedAfter / observedAfter: the waybill and the carrier are compared by what the order records, never printed; a field the order does not state is not a match', () => {
    const before = stateOf(order());
    assert.deepEqual(requestedAfter({ kind: 'receive', returnsId: ID, before }), { returnsId: ID, status: 12 });
    assert.deepEqual(requestedAfter({ kind: 'receive-and-ship', returnsId: ID, before }), { returnsId: ID, status: 13, exchangeExpressNo: 'as sent', exchangeExpressCompany: 'as sent' });
    assert.deepEqual(requestedAfter({ kind: 'ship', returnsId: ID, before }), { returnsId: ID, status: 13, exchangeExpressNo: 'as sent', exchangeExpressCompany: 'as sent' });
    assert.deepEqual(requestedAfter({ kind: 'express-edit', returnsId: ID, before: stateOf(order({ status: 13 })) }), { returnsId: ID, status: 13, exchangeExpressNo: 'as sent', exchangeExpressCompany: 'as sent' });
    assert.deepEqual(requestedAfter({ kind: 'fill-express', returnsId: ID, before }), { returnsId: ID, status: 3, returnExpressNo: 'as sent', returnExpressCompany: 'as sent' });
    const want = { carrier: { code: 'zto', name: '中通速递' }, expressNo: NO };
    const shown = (exchange, status = 13) => stateOf(order({ status, actions: undefined, exchange }));
    assert.deepEqual(observedAfter(shown({ exchange_express_no: NO, exchange_express_company: 'zto' }), { kind: 'ship', want }), { returnsId: ID, status: 13, exchangeExpressNo: 'as sent', exchangeExpressCompany: 'as sent' });
    assert.deepEqual(observedAfter(shown({ exchange_express_no: NO2, exchange_express_company: 'sf' }), { kind: 'ship', want }), { returnsId: ID, status: 13, exchangeExpressNo: 'differs', exchangeExpressCompany: 'differs' });
    assert.deepEqual(observedAfter(shown({ exchange_express_no: NO, exchange_express_company_name: '中通速递' }), { kind: 'ship', want }), { returnsId: ID, status: 13, exchangeExpressNo: 'as sent', exchangeExpressCompany: 'as sent' }, 'by name');
    assert.deepEqual(observedAfter(shown({ exchange_express_no: NO }), { kind: 'ship', want }), { returnsId: ID, status: 13, exchangeExpressNo: 'as sent' }, 'a carrier the order does not state is not a match');
    assert.deepEqual(observedAfter(shown({}), { kind: 'ship', want }), { returnsId: ID, status: 13 }, 'nothing stated');
    assert.deepEqual(observedAfter(shown({}, 12), { kind: 'receive', want: null }), { returnsId: ID, status: 12 });
    const back = stateOf(order({ status: 3, return_type: 1, actions: undefined, ret: { return_express_no: NO, return_express_company: '中通速递' } }));
    assert.deepEqual(observedAfter(back, { kind: 'fill-express', want }), { returnsId: ID, status: 3, returnExpressNo: 'as sent', returnExpressCompany: 'as sent' });
});

test('shownRequest / promptOf: a waybill number is its last four characters unless --raw, the buyer\'s account id is always withheld, and the platform\'s prompts are shown and never answered', () => {
    const req1 = { method: 'POST', url: 'u', body: { after_sale_id: ID, user_id: USER, update_express_info_list: [{ express_no: NO, express_company_code: 'zto' }], express_no: NO2 } };
    const shown = shownRequest(req1);
    assert.equal(shown.body.user_id, '(withheld: the buyer\'s account id)');
    assert.equal(shown.body.express_no, '***5678');
    assert.equal(shown.body.update_express_info_list[0].express_no, '***1234');
    assert.equal(shown.body.update_express_info_list[0].express_company_code, 'zto');
    assert.equal(req1.body.express_no, NO2, 'the request itself is not changed');
    const rawShown = shownRequest(req1, { raw: true });
    assert.deepEqual([rawShown.body.express_no, rawShown.body.user_id], [NO2, '(withheld: the buyer\'s account id)']);
    const noBody = { method: 'GET', url: 'u' };
    assert.equal(shownRequest(noBody), noBody, 'no body: the request itself');
    assert.deepEqual(shownRequest(noBody), { method: 'GET', url: 'u' });
    const listBody = { method: 'POST', url: 'u', body: [{ express_no: NO }] };
    assert.equal(shownRequest(listBody), listBody, 'a body that is not an object is not walked');
    // prompts
    assert.equal(promptOf({ code: 0, json: { data: {} } }), null);
    assert.match(promptOf({ code: 402, json: { code: 402, msg: '快递单号可能有误' } }).detail, /code 402: the page's 发货确认 \/ 继续发货 dialog.*never sends the continue flags/);
    for (const code of [12, 403, -22]) assert.match(promptOf({ code, json: {} }).detail, new RegExp(`code ${code}`));
    const dlg = promptOf({ code: 0, json: { data: { reject_dialog: { title: '二次确认', content: '请确认', operations: [{ code: 'CONFIRM', text: '继续' }] } } } });
    assert.match(dlg.detail, /second confirmation — reject_dialog: 二次确认 — 请确认; this tool does not press 继续/);
    assert.deepEqual(dlg.platformDialog.operations, [{ code: 'CONFIRM', text: '继续' }]);
    assert.equal(promptOf(undefined), null);
    // the registry's own paths are the page's
    assert.equal(PATHS.receipt(ID), `edith:/after-sales/returns/${ID}/reception_v2`);
    assert.equal(RT.EXCHANGE, 2);
});

// ════════ the command ════════

test('preview: the exact request of each kind, nothing read, nothing sent; the waybill is its last four characters; --raw shows it and marks the result sensitive', async () => {
    for (const [kind, method, url, body, id] of [
        ['receive', 'POST', `https://ark.xiaohongshu.com${RECEIPT(ID)}`, { returns_id: ID, goods: [] }, 'aftersale.exchange.receive'],
        ['receive-and-ship', 'POST', `https://ark.xiaohongshu.com${RECEIVE_AND_SHIP}`, { express_company_code: 'zto', express_no: '***1234', returns_id: ID }, 'aftersale.exchange.receive_and_ship'],
        ['ship', 'PUT', `https://ark.xiaohongshu.com${SHIP}`, { returns_id: ID, express_company_code: 'zto', express_no: '***1234', express_company_name: null }, 'aftersale.exchange.ship'],
        ['express-edit', 'POST', `https://ark.xiaohongshu.com${EXPRESS_EDIT}`, { package_id: null, update_express_info_list: [{ delivery_package_id: null, express_company_code: 'zto', express_no: '***1234' }] }, 'aftersale.exchange.express_edit'],
        ['fill-express', 'PUT', `https://ark.xiaohongshu.com${FILL(ID)}`, { express_company: null, express_no: '***1234' }, 'aftersale.returns.express_fill'],
    ]) {
        const x = await run({ kind, ...(kind === 'receive' ? {} : SHIP_OPTS) }, {});
        assert.deepEqual([x.h.seen.length, x.r.executed, x.r.summary.overall, x.r.write.id, x.r.write.risk, x.r.write.undo, x.out.exitCode], [0, false, 'PREVIEW_ONLY', id, 'buyer-contact', writeEntry(id).undo, 0], kind);
        assert.deepEqual(x.it.request, { method, url, headers: { 'Content-Type': 'application/json;charset=UTF-8' }, body }, kind);
        assert.match(x.r.note, /nothing was read or sent/, kind);
        assert.equal(x.out.sensitive, undefined);
        assert.equal(JSON.stringify(x.r).includes(NO), false, `${kind}: the number is not in the preview`);
    }
    const raw = await run({ kind: 'receive-and-ship', ...SHIP_OPTS, raw: true }, {});
    assert.equal(raw.it.request.body.express_no, NO);
    assert.equal(raw.out.sensitive, true);
    assert.equal(raw.h.notes.some((n) => /\[RAW\]/.test(n)), true);
});

test('execute receive: list, detail, ONE POST {returns_id, goods: []} as the page sends it, detail again → VERIFIED_SUCCESS (status 12); no waybill, no carrier read; no undo', async () => {
    const { r, it, h, st, out } = await run({ kind: 'receive', execute: true }, {});
    assert.deepEqual(seq(h), ['GET returns/v3', DETAIL, `POST returns/${ID}/reception_v2`, DETAIL]);
    const q = new URLSearchParams(h.seen[0].search);
    assert.deepEqual([q.get('keywords'), q.get('page'), q.get('number')], [ID, '1', '20']);
    const sent = h.seen[2];
    assert.equal(sent.rawBody, JSON.stringify({ returns_id: ID, goods: [] }), 'the bytes of the page\'s request');
    assert.equal('bill-type' in sent.headers, false, 'the after-sales wrapper does not send bill-type');
    assert.deepEqual([it.outcome, out.exitCode, st.writes.length, it.targetId, r.summary.overall], ['VERIFIED_SUCCESS', 0, 1, ID, 'VERIFIED']);
    assert.deepEqual(it.readBack.matched, ['returnsId', 'status']);
    assert.deepEqual([it.readBack.mismatched, it.readBack.unverified], [[], []]);
    assert.deepEqual(it.state.status, { before: 3, beforeName: '待商家收货', after: 12, afterName: '待商家发货' });
    assert.deepEqual(it.readBack.info.actions.after, null);
    assert.equal(it.readBack.info.button.code, 'EXCHANGE_WAIT_RECEIVE_CONFIRM_RECEIPT');
    assert.equal('undo' in it, false);
    assert.equal(st.carrierBodies.length + st.returnCarrierReads, 0);
    assert.equal(h.notes.some((n) => /^\[WRITE\] the after-sales list/.test(n)), true);
    assert.equal(h.notes.filter((n) => /^\[CONFIRM\] R9000000000000001: 确认收货$/.test(n)).length, 1);
});

test('execute receive-and-ship / ship / express-edit / fill-express: the carrier list of the order (or the return carriers), ONE request with the page\'s body in the page\'s key order, the order read again → VERIFIED_SUCCESS', async () => {
    // receive-and-ship
    const a = await run({ kind: 'receive-and-ship', ...SHIP_OPTS, execute: true }, { ord: order({ actions: SHIP_BUTTONS }) });
    assert.deepEqual(seq(a.h), ['GET returns/v3', DETAIL, `POST ${COMPANIES}`, 'POST receive_and_ship', DETAIL]);
    assert.equal(a.st.writes[0].rawBody, JSON.stringify({ express_company_code: 'zto', express_no: NO, returns_id: ID }));
    assert.deepEqual(a.st.carrierBodies, [{ package_id: PKG, package_id_list: [PKG] }], 'the carrier select is asked as the dialog asks it');
    assert.deepEqual([a.it.outcome, a.out.exitCode], ['VERIFIED_SUCCESS', 0]);
    assert.deepEqual(a.it.readBack.matched, ['returnsId', 'status', 'exchangeExpressNo', 'exchangeExpressCompany']);
    assert.deepEqual(a.it.readBack.info.waybill, { sent: { carrier: 'zto', expressNo: '***1234' }, recorded: '***1234' }, 'the waybill of the row: the last four characters of what was sent and what the order records');
    assert.equal(a.it.undo.includes('--kind express-edit'), true, 'a shipment is not taken back; its waybill is corrected');
    assert.equal('bill-type' in a.st.writes[0].headers, false);
    // ship (PUT, the carrier's name goes too)
    const b = await run({ kind: 'ship', ...SHIP_OPTS, execute: true }, { ord: order({ status: 12, actions: SEND_BUTTONS }) });
    assert.deepEqual([b.st.writes[0].method, b.st.writes[0].pathname], ['PUT', SHIP]);
    assert.equal(b.st.writes[0].rawBody, JSON.stringify({ returns_id: ID, express_company_code: 'zto', express_no: NO, express_company_name: '中通速递' }));
    assert.deepEqual([b.it.outcome, b.it.state.status.after], ['VERIFIED_SUCCESS', 13]);
    // express-edit (no uid, no confirm_delivery; the exchange package twice)
    const c = await run({ kind: 'express-edit', 'express-company-code': 'sf', 'express-no': NO2, execute: true },
        { ord: order({ status: 13, actions: EDIT_BUTTONS, exchange: { exchange_package_id: EXPKG, exchange_express_no: NO, exchange_express_company: 'zto' } }) });
    assert.equal(c.st.writes[0].rawBody, JSON.stringify({ package_id: EXPKG, update_express_info_list: [{ delivery_package_id: EXPKG, express_company_code: 'sf', express_no: NO2 }] }));
    assert.deepEqual([c.it.outcome, c.it.state.status.before, c.it.state.status.after], ['VERIFIED_SUCCESS', 13, 13]);
    assert.match(c.it.undo, /--kind express-edit --express-company-code zto --express-no <the old waybill number, ending 1234> --execute/);
    assert.equal(c.it.undo.includes(NO), false, 'the old waybill is not in the hint unless --raw');
    // a ship of an order that already has a waybill recorded is not an edit: its hint is "a shipment cannot be taken back"
    const b2 = await run({ kind: 'ship', ...SHIP_OPTS, execute: true }, { ord: order({ status: 12, actions: SEND_BUTTONS, exchange: { exchange_package_id: EXPKG, exchange_express_no: NO2, exchange_express_company: 'sf' } }) });
    assert.match(b2.it.undo, /a shipment cannot be taken back; only its waybill is corrected/);
    assert.equal(b2.it.undo.includes('puts the old waybill back'), false);
    // an edit of an order that records a carrier but no number has no old waybill to put back
    const c2 = await run({ kind: 'express-edit', 'express-company-code': 'sf', 'express-no': NO2, execute: true },
        { ord: order({ status: 13, actions: EDIT_BUTTONS, exchange: { exchange_package_id: EXPKG, exchange_express_company: 'zto' } }) });
    assert.match(c2.it.undo, /a shipment cannot be taken back/);
    // with --raw the old waybill is in the hint, runnable as it stands
    const c3 = await run({ kind: 'express-edit', 'express-company-code': 'sf', 'express-no': NO2, execute: true, raw: true },
        { ord: order({ status: 13, actions: EDIT_BUTTONS, exchange: { exchange_package_id: EXPKG, exchange_express_no: NO, exchange_express_company: 'zto' } }) });
    assert.equal(c3.it.undo, `xhs aftersale-exchange --id ${ID} --kind express-edit --express-company-code zto --express-no ${NO} --execute   (puts the old waybill back)`);
    // fill-express (a return; the carrier's NAME; the return carriers list; no packageId)
    const d = await run({ kind: 'fill-express', ...SHIP_OPTS, execute: true }, { ord: order({ status: 2, return_type: 1, actions: FILL_BUTTONS }) });
    assert.deepEqual(seq(d.h), ['GET returns/v3', DETAIL, 'GET returns/companies/v1', `PUT returns/${ID}/express`, DETAIL]);
    assert.equal(d.st.writes[0].rawBody, JSON.stringify({ express_company: '中通速递', express_no: NO }));
    assert.deepEqual([d.it.outcome, d.it.readBack.matched], ['VERIFIED_SUCCESS', ['returnsId', 'status', 'returnExpressNo', 'returnExpressCompany']]);
    assert.deepEqual(d.it.readBack.info.waybill, { sent: { carrier: 'zto', expressNo: '***1234' }, recorded: '***1234' });
    assert.equal('undo' in d.it, false, 'the buyer\'s shipment the page cannot change back');
    assert.equal(d.st.carrierBodies.length, 0);
    // 其他快递
    const e = await run({ kind: 'fill-express', 'express-company-code': 'other', 'express-no': NO, execute: true }, { ord: order({ status: 2, return_type: 1, actions: FILL_BUTTONS }) });
    assert.equal(e.st.writes[0].rawBody, JSON.stringify({ express_company: '其他快递', express_no: NO }));
    assert.equal(e.it.outcome, 'VERIFIED_SUCCESS');
});

test('the carrier is one the platform lists: a code that is not → STATE_CONFLICT before the send; `other` exists only in the return-carrier dialog; the carrier list is read after the button was found, not before', async () => {
    const unknown = await run({ kind: 'receive-and-ship', 'express-company-code': 'nope', 'express-no': NO, execute: true }, { ord: order({ actions: SHIP_BUTTONS }) });
    assert.deepEqual([unknown.it.outcome, unknown.st.writes.length], ['STATE_CONFLICT', 0]);
    assert.match(unknown.it.detail, /^nothing was sent: the carrier code "nope" is not in the platform's list for this order/);
    const caseSensitive = await run({ kind: 'ship', 'express-company-code': 'ZTO', 'express-no': NO, execute: true }, { ord: order({ status: 12, actions: SEND_BUTTONS }) });
    assert.equal(caseSensitive.it.outcome, 'STATE_CONFLICT');
    const other = await run({ kind: 'ship', 'express-company-code': 'other', 'express-no': NO, execute: true }, { ord: order({ status: 12, actions: SEND_BUTTONS }) });
    assert.equal(other.it.outcome, 'STATE_CONFLICT', 'the order\'s package list has no 其他快递');
    const unknownReturn = await run({ kind: 'fill-express', 'express-company-code': 'sf', 'express-no': NO, execute: true }, { ord: order({ status: 2, return_type: 1, actions: FILL_BUTTONS }) });
    assert.match(unknownReturn.it.detail, /and it is not `other`/);
    // a conflict on the button comes before the carrier list is asked
    const none = await run({ kind: 'receive-and-ship', ...SHIP_OPTS, execute: true }, { ord: order({ status: 4, actions: undefined }) });
    assert.deepEqual(seq(none.h), ['GET returns/v3', DETAIL]);
});

test('nothing is sent unless the platform offers the button and the page\'s table has it for this order: no buttons, another kind\'s, blocked, a window, a list and a detail that disagree, an unknown id → STATE_CONFLICT, no write', async () => {
    const cases = [
        [{ kind: 'receive' }, { ord: order({ status: 4, actions: undefined }) }, /sent no action buttons/, 'finished'],
        [{ kind: 'receive' }, { ord: order({ actions: [act('EXCHANGE_WAIT_RECEIVE_REJECT', '拒绝')] }) }, /does not offer 「确认收货」/, 'no such button'],
        [{ kind: 'receive' }, { ord: order({ actions: [act('EXCHANGE_WAIT_RECEIVE_CONFIRM_RECEIPT', '确认收货', true, { hint: '买家处理中' })] }) }, /disabled \(blocked\): 买家处理中/, 'blocked'],
        [{ kind: 'receive' }, { ord: order({ new_reimbursement_window: true, promise_ship_fee: true }) }, /freight-reimbursement window open/, 'reimbursement'],
        [{ kind: 'receive' }, { ord: order({ actions: SHIP_BUTTONS }) }, /receive-and-ship/, 'the other kind\'s button'],
        [{ kind: 'receive' }, { listRows: [] }, /the after-sales list has no order R9000000000000001/, 'unknown id'],
        [{ kind: 'receive' }, { listRows: [{ ...rowOf(order()), status: 12 }] }, /list row and the detail disagree on status/, 'disagree on status'],
        [{ kind: 'receive' }, { listRows: [{ ...rowOf(order()), update_at: T0 + 5 }] }, /disagree on update_at/, 'disagree on update_at'],
        [{ kind: 'receive' }, { listRows: [{ ...rowOf(order()), package_id: 'P900000000000009' }] }, /disagree on package_id/, 'disagree on the package'],
        [{ kind: 'ship', ...SHIP_OPTS }, { ord: order({ status: 12, actions: [act('EXCHANGE_WAIT_MERCHANT_EXPRESS_SHIP', '发货', true)] }) }, /disabled \(blocked\)/, 'ship blocked'],
        [{ kind: 'fill-express', ...SHIP_OPTS }, { ord: order({ status: 2, return_type: 1, actions: [act('RETURN_WAIT_EXPRESS_REFUND', '直接退款')] }) }, /does not offer.*RETURN_WAIT_EXPRESS_REFUND \(enabled\) → xhs aftersale-auto --kind refund-direct/, 'direct refund is another command'],
    ];
    for (const [opts, cfg, re, why] of cases) {
        const { it, st, h, out } = await run({ ...opts, execute: true }, cfg);
        assert.deepEqual([it.outcome, st.writes.length, out.exitCode], ['STATE_CONFLICT', 0, 1], why);
        assert.match(it.detail, /^nothing was sent: /, why);
        assert.match(it.detail, re, why);
        assert.equal(h.seen.every((s) => s.method === 'GET' || s.pathname === COMPANIES), true, why);
    }
    const unknown = await run({ kind: 'receive', execute: true }, { listRows: [] });
    assert.deepEqual(seq(unknown.h), ['GET returns/v3'], 'the detail of an unknown id is a server error: it is not asked');
});

test('what cannot be judged is refused before sending (FAILED, not sent), never guessed: the receipt button on a return-and-refund order (the same request refunds), a button off its row, no exchange package, a button with no blocked flag, a lock time in seconds', async () => {
    const cases = [
        [{ kind: 'receive' }, order({ return_type: 1 }), /the platform offers 「确认收货」 \(EXCHANGE_WAIT_RECEIVE_CONFIRM_RECEIPT\) for 退货退款.*reception_v2 of a return-and-refund order is 「已收到货同意退款」, which refunds the buyer/s],
        [{ kind: 'receive' }, order({ status: 12 }), /status 12/],
        [{ kind: 'receive' }, order({ actions: [{ code: 'EXCHANGE_WAIT_RECEIVE_CONFIRM_RECEIPT', text: '确认收货' }] }), /no boolean blocked flag/],
        [{ kind: 'receive' }, order({ update_at: Math.floor(T0 / 1000) }), /not epoch milliseconds/],
        [{ kind: 'receive' }, order({ new_reimbursement_window: true }), /promise_ship_fee is not stated/],
        [{ kind: 'express-edit', ...SHIP_OPTS }, order({ status: 13, actions: EDIT_BUTTONS }), /no exchange_package_id/],
        [{ kind: 'fill-express', ...SHIP_OPTS }, order({ status: 2, return_type: 2, actions: FILL_BUTTONS }), /which is not where the page's table has it/],
    ];
    for (const [opts, ord, re] of cases) {
        const p = platform({ ord });
        const h = harness(p.handler);
        const out = await cmd.run({ id: ID, ...opts, execute: true }, h.ctx);
        const it = out.result.items[0];
        assert.deepEqual([it.outcome, it.notSent, p.st.writes.length, out.exitCode], ['FAILED', true, 0, 1], JSON.stringify(opts));
        assert.match(it.detail, /^not sent: the current state could not be read \(/);
        assert.match(it.detail, re);
    }
    const list = await run({ kind: 'receive', execute: true }, { listRows: [{ returns_id: ID }] });
    assert.deepEqual([list.it.outcome, list.it.notSent, list.st.writes.length], ['FAILED', true, 0]);
});

test('an order that already records this waybill (and has moved on) is NO_CHANGE_NEEDED and nothing is sent; the carrier list is not asked', async () => {
    const exchange = { exchange_package_id: EXPKG, exchange_express_no: NO, exchange_express_company: 'zto' };
    for (const [kind, ord] of [
        ['receive-and-ship', order({ status: 13, actions: undefined, exchange })], ['ship', order({ status: 13, actions: undefined, exchange })],
        ['express-edit', order({ status: 13, actions: EDIT_BUTTONS, exchange })],
        ['fill-express', order({ status: 3, return_type: 1, actions: undefined, ret: { return_express_no: NO, return_express_company: '中通速递', return_express_company_code: 'zto' } })],
    ]) {
        const x = await run({ kind, ...SHIP_OPTS, execute: true }, { ord });
        assert.deepEqual([x.it.outcome, x.out.exitCode, x.r.summary.overall, x.st.writes.length, x.h.seen.length], ['NO_CHANGE_NEEDED', 0, 'NO_CHANGE', 0, 2], kind);
        assert.match(x.it.detail, /already at the requested value; nothing was sent/);
        assert.equal(x.h.notes.some((n) => /\[CONFIRM\]/.test(n)), false);
        assert.equal(x.h.sleeps.length, 0);
    }
    // the same number with another carrier is a change
    const other = await run({ kind: 'express-edit', 'express-company-code': 'sf', 'express-no': NO, execute: true }, { ord: order({ status: 13, actions: EDIT_BUTTONS, exchange }) });
    assert.equal(other.it.outcome, 'VERIFIED_SUCCESS');
});

test('a platform that says ok and does nothing → ACCEPTED_UNVERIFIED with the order as it is, the reads repeated without re-sending, and the recheck command', async () => {
    const { it, st, h, out } = await run({ kind: 'receive', execute: true }, { effect: 'none' });
    assert.deepEqual([it.outcome, st.writes.length, out.exitCode], ['ACCEPTED_UNVERIFIED', 1, 1]);
    assert.deepEqual(seq(h), ['GET returns/v3', DETAIL, `POST returns/${ID}/reception_v2`, DETAIL, DETAIL, DETAIL, DETAIL]);
    assert.deepEqual(h.sleeps, [2000, 2000, 2000]);
    assert.equal(it.readBack.reads, 4);
    assert.deepEqual(it.readBack.mismatched, [{ field: 'status', requested: 12, observed: 3 }]);
    assert.match(it.detail, /read back differently: status/);
    assert.match(it.recheck, /^xhs aftersale --id R9000000000000001 .*read before sending anything again/);
    assert.equal('undo' in it, false);
});

test('the order moves on but the waybill is not the one sent, or none is recorded → ACCEPTED_UNVERIFIED naming the field, never VERIFIED; and the receipt that REFUNDS is a side effect that is reported', async () => {
    const other = await run({ kind: 'ship', ...SHIP_OPTS, execute: true }, { ord: order({ status: 12, actions: SEND_BUTTONS }), effect: 'other-number' });
    assert.equal(other.it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(other.it.readBack.mismatched, [{ field: 'exchangeExpressNo', requested: 'as sent', observed: 'differs' }]);
    assert.equal(other.st.writes.length, 1);
    assert.equal(JSON.stringify(other.r).includes('OTHER000000001'), false, 'the number the order recorded is not printed');
    const statusOnly = await run({ kind: 'receive-and-ship', ...SHIP_OPTS, execute: true }, { ord: order({ actions: SHIP_BUTTONS }), effect: 'status-only' });
    assert.equal(statusOnly.it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(statusOnly.it.readBack.unverified, ['exchangeExpressNo', 'exchangeExpressCompany']);
    assert.match(statusOnly.it.detail, /not found in the read-back: exchangeExpressNo, exchangeExpressCompany/);
    const refund = await run({ kind: 'receive', execute: true }, { effect: 'refund' });
    assert.equal(refund.it.outcome, 'CHANGED_WITH_SIDE_EFFECT');
    assert.deepEqual(refund.it.readBack.sideEffects, ['refunded']);
    assert.equal(refund.out.exitCode, 1);
});

test('the platform\'s prompt (402 / 12: the page\'s 发货确认) is FAILED with its words and its code — ONE request, never re-sent, no continue flag; a second confirmation (reject_dialog) is shown, never pressed', async () => {
    const prompt = await run({ kind: 'receive-and-ship', ...SHIP_OPTS, execute: true }, { ord: order({ actions: SHIP_BUTTONS }), answer: { code: 402, success: false, msg: '你输入的快递单号或快递公司可能有误' } });
    assert.deepEqual([prompt.it.outcome, prompt.out.exitCode, prompt.st.writes.length, prompt.it.answer.code], ['FAILED', 1, 1, 402]);
    assert.match(prompt.it.detail, /the platform said no: 你输入的快递单号或快递公司可能有误.*asks the seller for a confirmation \(code 402/);
    assert.equal('confirm_delivery' in prompt.st.writes[0].body || 'ignore_warning' in prompt.st.writes[0].body, false);
    assert.equal(prompt.st.writes.length, 1);
    const twelve = await run({ kind: 'ship', ...SHIP_OPTS, execute: true }, { ord: order({ status: 12, actions: SEND_BUTTONS }), answer: { code: 12, success: false, msg: '请确认' } });
    assert.match(twelve.it.detail, /code 12/);
    const dialog = await run({ kind: 'receive', execute: true }, { effect: 'none', data: { reject_dialog: { title: '二次确认', content: '请确认', operations: [{ code: 'CONFIRM', text: '继续' }] } } });
    assert.equal(dialog.it.outcome, 'FAILED');
    assert.match(dialog.it.detail, /second confirmation \(reject_dialog: 二次确认 — 请确认\)/);
    assert.equal(dialog.st.writes.length, 1, 'never re-sent');
    const failRow = await run({ kind: 'receive', execute: true }, { effect: 'none', data: { success: false, message: '不能确认收货' } });
    assert.equal(failRow.it.outcome, 'FAILED');
    assert.match(failRow.it.detail, /refused the object: 不能确认收货; the read-back shows the requested state was not reached/);
    const observed = await run({ kind: 'receive', execute: true }, { data: { success: false, message: '处理中' } });
    assert.equal(observed.it.outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(observed.it.detail, /failure rows do not mean nothing changed/);
});

test('a detail that lags the write is read again with a wait; the POST is sent once; the read-back failing after the send is ACCEPTED_UNVERIFIED with the recheck command', async () => {
    const lag = await run({ kind: 'receive', execute: true }, { lag: 2 });
    assert.deepEqual([lag.it.outcome, lag.st.writes.length, lag.it.readBack.reads, lag.h.sleeps], ['VERIFIED_SUCCESS', 1, 3, [2000, 2000]]);
    const down = await run({ kind: 'receive', execute: true }, { readFailsAfter: true });
    assert.deepEqual([down.it.outcome, down.st.writes.length, down.out.exitCode], ['ACCEPTED_UNVERIFIED', 1, 1]);
    assert.match(down.it.detail, /sent and accepted, but the read-back failed/);
    assert.match(down.it.recheck, /xhs aftersale --id/);
});

test('a login that ended stops the run at the send (exit 77), and no second request goes out', async () => {
    const p = platform();
    const seen = [];
    const ctx = {
        env: {}, now: () => NOW, note: () => {}, sleep: async () => {},
        transportFactory: () => new HttpTransport({
            session, note: () => {},
            send: async (r) => {
                const u = new URL(r.url);
                seen.push(`${r.method} ${u.pathname}`);
                if (r.method === 'POST') return { statusCode: 401, headers: {}, body: JSON.stringify({ code: -101, success: false, msg: '登录已过期' }) };
                return { statusCode: 200, headers: {}, body: JSON.stringify(p.handler({ method: r.method, pathname: u.pathname, search: u.search, rawBody: r.body ?? null, headers: r.headers, body: r.body ? JSON.parse(r.body) : null, query: Object.fromEntries(u.searchParams) })) };
            },
        }),
    };
    const out = await cmd.run({ id: ID, kind: 'receive', execute: true }, ctx);
    assert.equal(out.exitCode, 77);
    assert.equal(out.result.items[0].outcome, 'INDETERMINATE');
    assert.equal(out.result.stopped.code, 'SESSION_EXPIRED');
    assert.equal(seen.length, 3);
    assert.equal(seen.filter((s) => s.startsWith('POST')).length, 1);
});

test('the buyer\'s data and the waybill numbers are never in a result: not in the preview, not in a conflict, not after a send (--raw is the only way to see the number you gave)', async () => {
    const runs = [
        await run({ kind: 'receive' }, {}),
        await run({ kind: 'receive', execute: true }, {}),
        await run({ kind: 'receive-and-ship', ...SHIP_OPTS, execute: true }, { ord: order({ actions: SHIP_BUTTONS }) }),
        await run({ kind: 'fill-express', ...SHIP_OPTS, execute: true }, { ord: order({ status: 2, return_type: 1, actions: FILL_BUTTONS }) }),
        await run({ kind: 'express-edit', 'express-company-code': 'sf', 'express-no': NO2, execute: true }, { ord: order({ status: 13, actions: EDIT_BUTTONS, exchange: { exchange_package_id: EXPKG, exchange_express_no: NO, exchange_express_company: 'zto' } }) }),
        await run({ kind: 'ship', ...SHIP_OPTS, execute: true }, { ord: order({ status: 12, actions: SEND_BUTTONS }), effect: 'other-number' }),
        await run({ kind: 'receive', execute: true }, { ord: order({ status: 4, actions: undefined }) }),
    ];
    for (const { r, h } of runs) {
        const text = JSON.stringify(r) + JSON.stringify(h.notes);
        for (const v of [...Object.values(PERSONAL), USER, 'Item 1 Alpha', 'ORD0001', NO, NO2, 'OTHER000000001']) assert.equal(text.includes(v), false, v);
    }
    const raw = await run({ kind: 'receive-and-ship', ...SHIP_OPTS, execute: true, raw: true }, { ord: order({ actions: SHIP_BUTTONS }) });
    assert.equal(raw.out.sensitive, true);
    assert.equal(raw.it.request.body.express_no, NO);
});

test('every request of the command is made as fulfillmentaftersaleark, the application of the page (the carrier lists included: package/logistics/companies is the order app\'s by default)', async () => {
    const p = platform({ ord: order({ actions: SHIP_BUTTONS }) });
    const h = harness(p.handler);
    const apps = [];
    const make = h.ctx.transportFactory;
    h.ctx.transportFactory = (...a) => {
        const t = make(...a);
        const request = t.request.bind(t);
        t.request = (r, o) => { apps.push(o?.app); return request(r, o); };
        return t;
    };
    await cmd.run({ id: ID, kind: 'receive-and-ship', ...SHIP_OPTS, execute: true }, h.ctx);
    assert.equal(apps.length, 5);
    assert.deepEqual([...new Set(apps)], ['fulfillmentaftersaleark']);
});

test('usage is checked before anything is read or sent; a write never goes over direct HTTP', async () => {
    const bad = [{ id: '' }, { id: 'a b' }, { id: undefined }, { kind: undefined }, { kind: '' }, { kind: 'both' }, { kind: 'Ship' }, { id: 'R1' },
        { kind: 'ship', 'express-company-code': undefined }, { kind: 'ship', 'express-no': undefined }, { kind: 'ship', 'express-no': 'A B' }, { kind: 'ship', 'express-company-code': 'a b' }, { kind: 'ship', 'express-company-code': 'selfdelivery' },
        { kind: 'receive', 'express-no': NO }, { kind: 'receive', 'express-company-code': 'zto' }, { kind: 'receive', raw: true }];
    for (const o of bad) {
        const h = harness(() => { throw new Error('nothing should be sent'); });
        await assert.rejects(() => cmd.run({ id: ID, kind: 'ship', ...SHIP_OPTS, ...o, execute: true }, h.ctx), usage, JSON.stringify(o));
        assert.equal(h.seen.length, 0);
    }
    const noSite = harness(() => { throw new Error('nothing should be sent'); });
    await assert.rejects(() => cmd.run({ id: ID, kind: 'receive', site: '' }, noSite.ctx), usage, 'an empty --site is an unknown site, not the default one (also for a preview)');
    assert.equal(noSite.seen.length, 0);
    for (const via of [{ opts: { transport: 'http' }, env: {} }, { opts: {}, env: { XHS_TRANSPORT: 'http' } }]) {
        for (const kind of EXCHANGE_KIND_NAMES) {
            const h = harness(() => { throw new Error('nothing should be sent'); });
            h.ctx.env = via.env;
            await assert.rejects(() => cmd.run({ id: ID, kind, ...(kind === 'receive' ? {} : SHIP_OPTS), execute: true, ...via.opts }, h.ctx), usage, kind);
            assert.deepEqual([h.seen.length, h.notes], [0, []]);
        }
    }
});

test('through the CLI: bad options exit 2 without touching the browser; the preview needs no browser; --transport http is refused; the command is listed with its warning', async () => {
    const chrome = await fakeChrome();
    try {
        for (const argv of [['aftersale-exchange'], ['aftersale-exchange', '--id', ID], ['aftersale-exchange', '--kind', 'receive'], ['aftersale-exchange', '--id', ID, '--kind', 'both'],
            ['aftersale-exchange', '--id', ID, '--kind', 'ship'], ['aftersale-exchange', '--id', ID, '--kind', 'receive', '--bogus'], ['aftersale-exchange', '--id', ID, '--kind', 'receive', '--express-no', 'x']]) {
            assert.equal((await cli(argv, { XHS_CDP_ENDPOINT: chrome.endpoint })).code, 2, argv.join(' '));
        }
        const pre = await cli(['aftersale-exchange', '--id', ID, '--kind', 'receive'], { XHS_CDP_ENDPOINT: chrome.endpoint });
        assert.equal(pre.code, 0);
        assert.deepEqual(JSON.parse(pre.stdout).items[0].request.body, { returns_id: ID, goods: [] });
        assert.equal(chrome.count(), 0);
        const http = await cli(['aftersale-exchange', '--id', ID, '--kind', 'receive', '--execute', '--transport', 'http'], { XHS_CDP_ENDPOINT: chrome.endpoint });
        assert.equal(http.code, 2);
        assert.equal(chrome.count(), 0);
        const listed = (await cli(['--help'], {})).stdout;
        assert.match(listed, /\n  aftersale-exchange .*a receipt cannot be taken back/);
        assert.match((await cli(['aftersale-exchange', '--help'], {})).stdout, /xhs aftersale-exchange — the logistics steps of ONE after-sales order/);
    } finally { await chrome.close(); }
});

test('the guard\'s helpers live in the logistics module and the module never imports the guard (no cycle): the import closure of src/ark/aftersale-logistics-write.mjs does not reach write-guard, platform, read-guard or a transport', () => {
    const root = new URL('../', import.meta.url);
    const seen = new Set();
    const stack = ['src/ark/aftersale-logistics-write.mjs'];
    while (stack.length) {
        const f = stack.pop();
        if (seen.has(f)) continue;
        seen.add(f);
        const text = fs.readFileSync(new URL(f, root), 'utf8');
        for (const m of text.matchAll(/^(?:import|export)\s[^;]*?from\s+'(\.[^']+)'/gm)) {
            const next = new URL(m[1], new URL(f, root)).pathname.slice(new URL(root).pathname.length);
            stack.push(next);
        }
    }
    const reached = [...seen];
    for (const bad of ['src/write-guard.mjs', 'src/platform.mjs', 'src/read-guard.mjs', 'src/transport.mjs', 'src/http.mjs', 'src/commands/named.mjs']) assert.equal(reached.includes(bad), false, bad);
    assert.ok(reached.length > 10);
    // the guard imports its checks from there: one import line, and the entries use them
    const guard = fs.readFileSync(new URL('src/write-guard.mjs', root), 'utf8');
    assert.match(guard, /import \{[^}]*receiptProblem[^}]*\} from '\.\/ark\/aftersale-logistics-write\.mjs';/);
});
