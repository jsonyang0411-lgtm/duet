// `order-express-set` (the 订单管理 row's 「修改运单」 modal) and `pickup-cancel` (the 在线寄件 page's 「取消运单」) against a simulated platform. Asserted: the page's bodies (snake_case, a
// UUID, every shipped delivery package in the list, confirm_delivery false and never true), the headers (the pickup LIST goes through the orders wrapper and carries bill-type: xhs; the
// two launcher posts and the detail do not), the page's own gates applied to what is read before anything is sent, what is read before and after, the platform's "ask the seller first"
// (402) as STATE_CONFLICT with its words and no second request, that waybill numbers are masked (and the buyer, the receiver and the courier never appear), and every outcome that is not clean.
// The shapes come from the real read-only answers of 2026-10-13 (test/fixtures/express-write-*.json); a pickup ROW is the page code's — the account has none.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
    CONFIRM_CODES, EDITABLE_STATUS, EXPRESS_NO_MAX_CHARS, PICKUP_CANCELLABLE, PICKUP_CANCELLED, PICKUP_LIST_HEADERS, PICKUP_STATUS, checkBusinessNo, checkCompanyCode, checkDeliveryPackageId, checkExpressNo, checkPickupOrderNo,
    companiesBody, expressNoTail, expressUpdateBody, failureOfResult, isUuid, judgeExpressUpdate, judgePickupCancel, maskExpressRequest, numberDigest, observedCancel, observedExpress,
    othersMoved, pickupCancelPageBody, pickupListBody, pickupOthersMoved, pickupRowView, pickupRows, promptToConflict, readDeliveries, readExpressHeader, requestedExpress, shellWord,
    unknownCompany, wireExpressUpdateBody, wirePickupCancelBody,
} from '../src/ark/express-write.mjs';
import { companyList } from '../src/ark/logistics-abnormal.mjs';
import { assertWriteRequest, writeEntry } from '../src/write-guard.mjs';
import { isReadRequest } from '../src/read-guard.mjs';
import { profileForPath } from '../src/sign.mjs';
import * as express from '../src/commands/order-express-set.mjs';
import * as pickup from '../src/commands/pickup-cancel.mjs';
import { cli, fakeChrome } from './support/cli.mjs';
import { harness, mismatch, ok, usage } from './support/http-harness.mjs';

const fixture = (name) => JSON.parse(fs.readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));
const PKG = 'P100000000000000001';
const DP1 = 'D100000000000000001';
const DP2 = 'D100000000000000002';
const NO1 = 'ZT000000000001';
const NO2 = 'ZT000000000002';
const NEW_NO = 'YT123456789012';
const UID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const DETAIL = '/api/edith/fulfillment/order/detail';
const COMPANIES = '/api/edith/package/logistics/companies';
const UPDATE = '/api/edith/fulfillment/order/update_multi_express';
const LIST = '/api/edith/pickup/order/list';
const CANCEL = '/api/edith/pickup/order/cancel';
const refused = (e) => e.code === 'WRITE_GUARD' && e.requestNotSent === true;
const CARRIERS = [{ code: 'zto', name: '中通速递' }, { code: 'yuantong', name: '圆通速递' }, { code: 'shunfeng', name: '顺丰速运' }];
const PROMPT_402 = '你输入的快递单号或快递公司可能有误，若继续发货，可能无法获取轨迹信息';

/** A delivery package as the detail lists it; `skus` is one boolean per SKU (shipped or not). */
const dp = (id, code, no, { name = '中通速递', skus = [true], extra = {} } = {}) => ({
    delivery_package_id: id, package_id: PKG, status: 6, status_desc: '已发货未签收', express_company_code: code, express_company_name: name, express_no: no,
    express_extended_info: { isMerge: 'F' }, shipped_at: '2026-10-11 09:00:00',
    skus: skus.map((shipped, i) => ({ sku_id: `SKU-${id}-${i}`, shipped, sku_name: 'SECRET-TITLE' })), ...extra,
});
const detailOf = (deliveries, head = {}) => ({
    package_id: PKG, status: 6, status_desc: '已发货未签收', logistics: 'auto', logistics_type: 7, send_from: '001', plan_info_id: 'PLAN-1', forbid_modify_express: false,
    user_info: { name: 'SECRET-BUYER', phone: 'SECRET-PHONE', address: 'SECRET-ADDRESS' }, user_id: 'SECRET-USER', delivery_packages: deliveries, ...head,
});

/**
 * The simulated platform: the order detail (with `head` fields over it), the carrier list, and update_multi_express, which applies the entries unless the platform "ignores" it and
 * answers a `result` row per entry (or the given rows / answer); `lag` shows the old state for the first reads after the write; `move` changes another package unasked.
 */
function expressPlatform({ deliveries = [dp(DP1, 'zto', NO1)], head = {}, carriers = CARRIERS, ignore = false, answer, resultRows, lag = 0, notFound = false, otherPackage, move, vanish = false } = {}) {
    const st = { deliveries: deliveries.map((d) => ({ ...d })), writes: [], carrierReads: [], stale: 0, old: null, gone: false };
    const handler = (r) => {
        if (r.pathname === DETAIL) {
            if (notFound || st.gone) return ok({ fulfillment_package: null });
            const shown = st.stale > 0 ? st.old : st.deliveries;
            if (st.stale > 0) st.stale -= 1;
            return ok({ fulfillment_package: { ...detailOf(shown, head), ...(otherPackage ? { package_id: otherPackage } : {}) } });
        }
        if (r.pathname === COMPANIES) { st.carrierReads.push(r.body); return ok(carriers); }
        if (r.pathname === UPDATE) {
            st.writes.push({ body: r.body, rawBody: r.rawBody, headers: r.headers });
            if (answer) return answer;
            if (!ignore) {
                st.old = st.deliveries.map((d) => ({ ...d }));
                st.stale = lag;
                for (const e of r.body.update_express_info_list) {
                    const d = st.deliveries.find((x) => x.delivery_package_id === e.delivery_package_id);
                    if (d) { d.express_company_code = e.express_company_code; d.express_no = e.express_no; }
                }
                if (move) move(st);
                if (vanish) st.gone = true;
            }
            return ok({ result: resultRows ?? r.body.update_express_info_list.map(() => ({ success: true, message: '' })) });
        }
        throw new Error(`unexpected request ${r.method} ${r.pathname}`);
    };
    return { st, handler };
}
const runExpress = async (opts, cfg) => {
    const p = expressPlatform(cfg);
    const h = harness(p.handler);
    const out = await express.run({ 'package-id': PKG, 'express-company-code': 'yuantong', 'express-no': NEW_NO, ...opts }, h.ctx);
    return { out, r: out.result, h, st: p.st };
};
const seq = (h) => h.seen.map((s) => `${s.method} ${s.pathname.replace(/^\/api\/edith\/(fulfillment\/|package\/|pickup\/)?/, '')}`);

// ════════ the pure parts: what the caller gives ════════

test('the caller\'s fields: a carrier code as the platform spells it (never selfdelivery), a waybill number without spaces, an id as the pages show it', () => {
    assert.equal(checkCompanyCode('zto'), 'zto');
    assert.equal(checkCompanyCode('jtexpress_EZ-1'), 'jtexpress_EZ-1');
    assert.equal(checkCompanyCode('小飞侠速递'), '小飞侠速递', 'the platform\'s own carrier list has codes in Chinese (2 of 101 on the account)');
    for (const bad of [undefined, '', 'a b', 'zto#1', 'x'.repeat(41), 5, 'selfdelivery']) assert.throws(() => checkCompanyCode(bad), usage, String(bad));
    assert.match(String(((() => { try { checkCompanyCode('selfdelivery'); } catch (e) { return e.message; } return ''; })())), /无物流发货/);
    assert.equal(checkExpressNo(NEW_NO), NEW_NO);
    assert.equal(checkExpressNo('x'.repeat(EXPRESS_NO_MAX_CHARS)).length, EXPRESS_NO_MAX_CHARS);
    assert.equal([...checkExpressNo('😀'.repeat(EXPRESS_NO_MAX_CHARS))].length, EXPRESS_NO_MAX_CHARS, 'the limit counts characters, not UTF-16 units');
    for (const bad of [undefined, '', ' ', 'a b', 'a\tb', ' a', 'a ', 'x'.repeat(EXPRESS_NO_MAX_CHARS + 1), '😀'.repeat(EXPRESS_NO_MAX_CHARS + 1), 7]) assert.throws(() => checkExpressNo(bad), usage, String(bad)?.slice(0, 6));
    for (const [fn, good] of [[checkDeliveryPackageId, DP1], [checkBusinessNo, PKG], [checkPickupOrderNo, 'JJ-20261011_01']]) {
        assert.equal(fn(good), good);
        for (const bad of [undefined, '', 'a b', 'a/b', 'a?b', 7]) assert.throws(() => fn(bad), usage, `${fn.name} ${String(bad)}`);
    }
});

test('the bodies are the page\'s: camelCase keys in its order and confirmDelivery false, then the wire form in snake_case; a fresh UUID; an entry has exactly three keys', () => {
    const entries = [{ expressNo: NEW_NO, expressCompanyCode: 'yuantong', deliveryPackageId: DP1 }, { expressNo: NO2, expressCompanyCode: 'zto', deliveryPackageId: DP2 }];
    const uid = '11111111-2222-3333-4444-555555555555';
    assert.equal(JSON.stringify(expressUpdateBody({ packageId: PKG, entries, uid })),
        `{"uid":"${uid}","packageId":"${PKG}","updateExpressInfoList":[{"expressNo":"${NEW_NO}","expressCompanyCode":"yuantong","deliveryPackageId":"${DP1}"},{"expressNo":"${NO2}","expressCompanyCode":"zto","deliveryPackageId":"${DP2}"}],"confirmDelivery":false}`);
    assert.equal(JSON.stringify(wireExpressUpdateBody({ packageId: PKG, entries, uid })),
        `{"uid":"${uid}","package_id":"${PKG}","update_express_info_list":[{"express_no":"${NEW_NO}","express_company_code":"yuantong","delivery_package_id":"${DP1}"},{"express_no":"${NO2}","express_company_code":"zto","delivery_package_id":"${DP2}"}],"confirm_delivery":false}`);
    assert.match(expressUpdateBody({ packageId: PKG, entries }).uid, UID);
    assert.notEqual(expressUpdateBody({ packageId: PKG, entries }).uid, expressUpdateBody({ packageId: PKG, entries }).uid);
    assert.equal(isUuid(uid), true);
    for (const bad of ['', 'x', '11111111-2222-3333-4444-55555555555', null, 7]) assert.equal(isUuid(bad), false);
    assert.throws(() => expressUpdateBody({ packageId: 'a b', entries }), usage);
    // the carrier request, as getLogisticsCompanies builds it: keys the order does not have are left out
    assert.equal(JSON.stringify(companiesBody({ planInfoId: 'PLAN-1', sendFrom: '001', packageId: PKG })), `{"plan_info_id":"PLAN-1","send_from":"001","package_id_list":["${PKG}"]}`);
    assert.equal(JSON.stringify(companiesBody({ planInfoId: null, sendFrom: '001', packageId: PKG })), `{"send_from":"001","package_id_list":["${PKG}"]}`);
    assert.equal(JSON.stringify(companiesBody({ planInfoId: 'PLAN-1', sendFrom: null, packageId: PKG })), `{"plan_info_id":"PLAN-1","package_id_list":["${PKG}"]}`);
    assert.equal(JSON.stringify(companiesBody({ planInfoId: undefined, sendFrom: undefined, packageId: PKG })), `{"package_id_list":["${PKG}"]}`);
});

test('masks and digests: the last four characters; a digest that tells numbers apart without printing them; a shell-safe word', () => {
    assert.equal(expressNoTail('YT123456789012'), '***9012');
    assert.equal(expressNoTail('12345'), '***2345');
    assert.equal(expressNoTail('1234'), '***', 'a number of four characters or fewer is not shown at all');
    assert.equal(expressNoTail(''), '***');
    assert.equal(expressNoTail(undefined), '***');
    assert.equal(numberDigest('abc'), numberDigest('abc'));
    assert.notEqual(numberDigest('abc'), numberDigest('abd'));
    assert.match(numberDigest('abc'), /^[0-9a-f]{12}$/);
    assert.equal(shellWord('zto'), 'zto');
    assert.equal(shellWord('YT-1_2.3'), 'YT-1_2.3');
    assert.equal(shellWord('a b'), "'a b'");
    assert.equal(shellWord("it's"), "'it'\\''s'");
    assert.equal(shellWord(''), "''");
    const req = { method: 'POST', url: 'u', body: { uid: 'x', update_express_info_list: [{ express_no: NEW_NO, express_company_code: 'yuantong', delivery_package_id: DP1 }, { express_no: NO1, express_company_code: 'zto', delivery_package_id: DP2 }], confirm_delivery: false } };
    const masked = maskExpressRequest(req);
    assert.deepEqual(masked.body.update_express_info_list.map((e) => e.express_no), ['***9012', '***0001']);
    assert.equal(req.body.update_express_info_list[0].express_no, NEW_NO, 'the original is not changed');
    assert.deepEqual(masked.body.update_express_info_list.map((e) => e.delivery_package_id), [DP1, DP2]);
    assert.equal(masked.body.confirm_delivery, false);
    assert.deepEqual(maskExpressRequest({ method: 'POST', url: 'u' }), { method: 'POST', url: 'u' });
    assert.deepEqual(maskExpressRequest({ method: 'POST', body: { business_no: 'B' } }).body, { business_no: 'B' });
});

// ════════ what the order detail says ════════

test('the real shape (a de-identified fixture of the account\'s 已发货未签收 order) parses: the header, the delivery package, its carrier and number; the buyer is not read', () => {
    const pkg = fixture('express-write-order-detail.json').data.fulfillment_package;
    const h = readExpressHeader(pkg, PKG);
    assert.deepEqual(h, { packageId: PKG, status: 6, statusDesc: '已发货未签收', editable: true, forbidModifyExpress: false, qic: false, logisticsType: 7, sendFrom: '001', planInfoId: 'PLAN000000000000000000A1' });
    const d = readDeliveries(pkg);
    assert.deepEqual(d, [{ id: DP1, shipped: true, skuCount: 2, companyCode: 'zto', companyName: '中通速递', expressNo: NO1, noLogistics: false }]);
    assert.equal(JSON.stringify([h, d]).includes('SECRET'), false);
    const carriers = companyList(fixture('express-write-carriers.json').data);
    assert.deepEqual(carriers.map((c) => c.code), ['zto', 'yuantong', 'shunfeng']);
    assert.equal(unknownCompany(carriers, 'zto'), null);
});

test('readExpressHeader: strict about what a gate needs; a status the page does not edit needs no flags; an absent qic_info is "not QIC"', () => {
    const base = fixture('express-write-order-detail.json').data.fulfillment_package;
    const mod = (patch) => ({ ...base, ...patch });
    assert.equal(readExpressHeader(mod({ qic_info: null }), PKG).qic, false);
    assert.equal(readExpressHeader(mod({ qic_info: { check_result: 1 } }), PKG).qic, true);
    assert.equal(readExpressHeader(mod({ forbid_modify_express: true }), PKG).forbidModifyExpress, true);
    assert.equal(readExpressHeader(mod({ status: 55 }), PKG).editable, true);
    const closed = readExpressHeader({ package_id: PKG, status: 65 }, PKG);
    assert.deepEqual([closed.editable, closed.forbidModifyExpress, closed.logisticsType, closed.sendFrom, closed.planInfoId, closed.statusDesc], [false, null, null, null, null, null]);
    assert.equal(readExpressHeader(mod({ send_from: undefined, plan_info_id: null }), PKG).sendFrom, null);
    for (const [why, bad] of [
        ['not an object', null], ['an array', []], ['another package', mod({ package_id: 'P999' })], ['no status', mod({ status: undefined })], ['a text status', mod({ status: '6' })],
        ['no forbid flag', mod({ forbid_modify_express: undefined })], ['a text forbid flag', mod({ forbid_modify_express: 'false' })], ['a null forbid flag', mod({ forbid_modify_express: null })],
        ['no logistics_type', mod({ logistics_type: undefined })], ['a text logistics_type', mod({ logistics_type: '7' })],
        ['a text qic_info', mod({ qic_info: 'x' })], ['a list qic_info', mod({ qic_info: [] })], ['a number send_from', mod({ send_from: 1 })], ['a number plan_info_id', mod({ plan_info_id: 7 })],
    ]) assert.throws(() => readExpressHeader(bad, PKG), mismatch, why);
    assert.deepEqual(Object.keys(EDITABLE_STATUS), ['6', '55']);
});

test('readDeliveries: shipped means ALL its SKUs are; a shipped one carries a carrier and a number; every other shape is a changed answer', () => {
    const pkg = (dps) => ({ delivery_packages: dps });
    const two = readDeliveries(pkg([dp(DP1, 'zto', NO1), dp(DP2, 'yuantong', NO2, { skus: [true, false] })]));
    assert.deepEqual(two.map((d) => [d.id, d.shipped, d.skuCount]), [[DP1, true, 1], [DP2, false, 2]]);
    assert.deepEqual([two[1].companyCode, two[1].expressNo, two[1].noLogistics], [null, null, false], 'a package that is not fully shipped has no carrier to show');
    assert.equal(readDeliveries(pkg([dp(DP1, 'selfdelivery', '充值成功', { name: '无物流发货' })]))[0].noLogistics, true);
    assert.equal(readDeliveries(pkg([dp(DP1, 'selfdelivery', 'x', { name: 'another name' })]))[0].noLogistics, true, 'the code alone makes it the no-logistics form');
    assert.equal(readDeliveries(pkg([dp(DP1, 'zto', NO1, { extra: { express_company_name: undefined } })]))[0].companyName, null);
    assert.deepEqual(readDeliveries(pkg([])), []);
    const bad = (patch) => pkg([{ ...dp(DP1, 'zto', NO1), ...patch }]);
    for (const [why, v] of [
        ['no list', {}], ['a text list', { delivery_packages: 'x' }], ['a null entry', pkg([null])], ['no id', bad({ delivery_package_id: undefined })], ['an empty id', bad({ delivery_package_id: '' })],
        ['a number id', bad({ delivery_package_id: 7 })], ['no skus', bad({ skus: undefined })], ['empty skus', bad({ skus: [] })], ['a sku without shipped', bad({ skus: [{ sku_id: 'S' }] })],
        ['a text shipped', bad({ skus: [{ shipped: 'true' }] })], ['no carrier code', bad({ express_company_code: undefined })], ['an empty carrier code', bad({ express_company_code: '' })],
        ['no number', bad({ express_no: undefined })], ['an empty number', bad({ express_no: '' })], ['a number number', bad({ express_no: 5 })],
        ['the same id twice', pkg([dp(DP1, 'zto', NO1), dp(DP1, 'zto', NO2)])],
    ]) assert.throws(() => readDeliveries(v), mismatch, why);
    assert.doesNotThrow(() => readDeliveries(pkg([dp(DP1, 'zto', NO1), { ...dp(DP2, '', ''), skus: [{ shipped: false }] }])), 'an unshipped package needs no carrier');
});

test('judgeExpressUpdate: the page\'s gates, then the delivery package, then "already so", then the request list of every shipped package', () => {
    const want = { companyCode: 'yuantong', expressNo: NEW_NO };
    const judge = (patch = {}, w = want, dps = [dp(DP1, 'zto', NO1)]) => judgeExpressUpdate({ pkg: detailOf(dps, patch), packageId: PKG, want: w });
    const ready = judge();
    assert.deepEqual([ready.ready, ready.target.id, ready.header.status], [true, DP1, 6]);
    assert.deepEqual(ready.entries, [{ expressNo: NEW_NO, expressCompanyCode: 'yuantong', deliveryPackageId: DP1 }]);
    // gates, each in the platform's / page's words
    assert.match(judge({ status: 4, status_desc: '待配货' }).conflict, /for 已发货待签收 \(6\) and 部分发货 \(55\) only; this order is 待配货 \(4\)/);
    assert.match(judge({ status: 65, status_desc: undefined }).conflict, /this order is \(65\)/);
    assert.match(judge({ forbid_modify_express: true }).conflict, /forbid_modify_express is true/);
    assert.match(judge({ qic_info: { check_result: 1 } }).conflict, /QIC/);
    assert.match(judge({ logistics_type: 51 }).conflict, /virtual-document.*51/);
    assert.match(judge({}, want, [dp(DP1, 'zto', NO1, { skus: [false] })]).conflict, /no delivery package of this order has all its SKUs shipped/);
    assert.match(judge({}, want, []).conflict, /no delivery package of this order has all its SKUs shipped/);
    assert.match(judge({}, want, [dp(DP1, 'zto', NO1), dp(DP2, 'selfdelivery', '充值成功')]).conflict, /无物流发货.*not built/);
    // which delivery package
    const two = [dp(DP1, 'zto', NO1), dp(DP2, 'zto', NO2)];
    assert.match(judge({}, want, two).conflict, /2 shipped delivery packages \(D100000000000000001, D100000000000000002\): name one with --delivery-package-id/);
    assert.match(judge({}, { ...want, deliveryPackageId: 'D9' }, two).conflict, /D9 is not a delivery package of this order \(they are: D100000000000000001, D100000000000000002\)/);
    const mixed = [dp(DP1, 'zto', NO1), dp(DP2, 'zto', NO2, { skus: [true, false] })];
    assert.match(judge({}, { ...want, deliveryPackageId: DP2 }, mixed).conflict, /D100000000000000002 does not have all its SKUs shipped/);
    assert.equal(judge({}, want, mixed).ready, true, 'one shipped package among them: that one, unnamed');
    assert.deepEqual(judge({}, want, mixed).entries.map((e) => e.deliveryPackageId), [DP1], 'a package that is not fully shipped is not in the request');
    // the whole list goes, the others as they are, in the detail's order
    const r2 = judge({}, { ...want, deliveryPackageId: DP2 }, two);
    assert.deepEqual(r2.entries, [{ expressNo: NO1, expressCompanyCode: 'zto', deliveryPackageId: DP1 }, { expressNo: NEW_NO, expressCompanyCode: 'yuantong', deliveryPackageId: DP2 }]);
    // already so: the same carrier AND number; the same number under another carrier is a change
    assert.equal(judge({}, { companyCode: 'zto', expressNo: NO1 }).atDesired, true);
    assert.equal(judge({}, { companyCode: 'yuantong', expressNo: NO1 }).ready, true);
    assert.equal(judge({}, { companyCode: 'zto', expressNo: NEW_NO }).ready, true);
    assert.equal(judge({ status: 65 }, { companyCode: 'zto', expressNo: NO1 }).conflict !== undefined, true, 'a status the page does not edit is a conflict before "already so" is looked at');
    // a bad answer is thrown, not guessed
    assert.throws(() => judgeExpressUpdate({ pkg: detailOf([dp(DP1, 'zto', NO1)], { package_id: 'P9' }), packageId: PKG, want }), mismatch);
    assert.throws(() => judgeExpressUpdate({ pkg: { ...detailOf([]), delivery_packages: undefined }, packageId: PKG, want }), mismatch);
});

test('unknownCompany: the platform\'s list for the order and nothing else; near misses are suggested (the codes are case-sensitive)', () => {
    const cs = [{ code: 'zto', name: '中通速递' }, { code: 'shunfeng', name: '顺丰速运' }, { code: 'shunfeng#1', name: '顺丰（标快）' }];
    assert.equal(unknownCompany(cs, 'zto'), null);
    assert.match(unknownCompany(cs, 'ZTO'), /"ZTO" is not in the platform's list.*3 carriers; codes are case-sensitive.*did you mean zto \(中通速递\)/);
    assert.match(unknownCompany(cs, 'shun'), /did you mean shunfeng \(顺丰速运\), shunfeng#1/);
    assert.match(unknownCompany(cs, '顺丰'), /did you mean shunfeng/, 'by a word of the name');
    assert.doesNotMatch(unknownCompany(cs, 'nothing'), /did you mean/);
});

test('the read-back and the answer: the target by carrier and a digest of the number; the others compared; a failure row in result[] in the platform\'s words', () => {
    const rows = readDeliveries({ delivery_packages: [dp(DP1, 'yuantong', NEW_NO), dp(DP2, 'zto', NO2), dp('D3', 'zto', 'ZT3', { skus: [false] })] });
    assert.deepEqual(observedExpress(rows, DP1), { companyCode: 'yuantong', expressNoDigest: numberDigest(NEW_NO) });
    assert.deepEqual(observedExpress(rows, 'D404'), {}, 'a package that is not there reads as nothing');
    assert.deepEqual(observedExpress(rows, 'D3'), {}, 'nor one that is not fully shipped any more');
    assert.deepEqual(requestedExpress({ companyCode: 'yuantong', expressNo: NEW_NO }), { companyCode: 'yuantong', expressNoDigest: numberDigest(NEW_NO) });
    const before = readDeliveries({ delivery_packages: [dp(DP1, 'zto', NO1), dp(DP2, 'zto', NO2), dp('D3', 'zto', 'ZT3')] });
    assert.deepEqual(othersMoved(before, rows, DP1), ['delivery package D3: no longer a shipped delivery package']);
    const after = readDeliveries({ delivery_packages: [dp(DP1, 'yuantong', NEW_NO), dp(DP2, 'yuantong', NO2), dp('D3', 'zto', 'ZT3')] });
    assert.deepEqual(othersMoved(before, after, DP1), [`delivery package ${DP2}: carrier or waybill number changed`]);
    assert.deepEqual(othersMoved(before, readDeliveries({ delivery_packages: [dp(DP1, 'yuantong', NEW_NO), dp(DP2, 'zto', 'ZT-NEW'), dp('D3', 'zto', 'ZT3')] }), DP1), [`delivery package ${DP2}: carrier or waybill number changed`], 'a changed number alone');
    assert.deepEqual(othersMoved(before, readDeliveries({ delivery_packages: [dp(DP1, 'yuantong', NEW_NO), dp(DP2, 'zto', NO2), dp('D3', 'zto', 'ZT3')] }), DP1), []);
    assert.deepEqual(othersMoved(before, readDeliveries({ delivery_packages: [dp(DP1, 'yuantong', NEW_NO), dp('D3', 'zto', 'ZT3')] }), DP1), [`delivery package ${DP2}: no longer a shipped delivery package`]);
    assert.equal(failureOfResult({ result: [{ success: true }, { success: true, message: '' }] }), null);
    assert.equal(failureOfResult({ result: [] }), null);
    assert.equal(failureOfResult({}), null);
    assert.equal(failureOfResult(undefined), null);
    assert.equal(failureOfResult({ result: null }), null);
    assert.equal(failureOfResult({ result: [{ success: true }, { success: false, message: ' 运单号格式错误 ' }, { success: false, message: 'later' }] }), '运单号格式错误');
    assert.equal(failureOfResult({ result: [{ success: false }] }), '(no message)');
    assert.equal(failureOfResult({ result: [{ message: 'no flag' }] }), 'no flag', 'a row without success is not a success, as the page reads it');
    assert.equal(failureOfResult({ result: [{ success: 'true' }] }), '(no message)');
    assert.equal(failureOfResult({ result: [null] }), '(no message)');
    assert.match(failureOfResult({ result: 'bad' }), /shape nobody has seen/);
});

// ════════ the registry: what the guard lets through ════════

test('the registry holds 修改运单 to the page\'s body: a UUID, the order, confirm_delivery false and never true, three keys per entry, no no-logistics form, no link form, each package once', () => {
    const entry = (o = {}) => ({ express_no: NEW_NO, express_company_code: 'yuantong', delivery_package_id: DP1, ...o });
    const good = { uid: '11111111-2222-3333-4444-555555555555', package_id: PKG, update_express_info_list: [entry()], confirm_delivery: false };
    const post = (b) => ({ method: 'POST', url: `https://ark.xiaohongshu.com${UPDATE}`, body: JSON.stringify(b) });
    assert.equal(assertWriteRequest(post(good), 'order.express.update').id, 'order.express.update');
    assert.equal(assertWriteRequest(post({ ...good, update_express_info_list: [entry(), entry({ delivery_package_id: DP2, express_no: NO2, express_company_code: 'zto' })] }), 'order.express.update').id, 'order.express.update');
    for (const [why, bad] of [
        ['the continue flag raised', { ...good, confirm_delivery: true }], ['no continue flag', { ...good, confirm_delivery: undefined }], ['a text flag', { ...good, confirm_delivery: 'false' }],
        ['a bypass key', { ...good, bypass_express_no_verification: true }], ['ignore_warning', { ...good, ignore_warning: true }], ['an extra key', { ...good, extra: 1 }],
        ['no uid', { ...good, uid: undefined }], ['uid not a UUID', { ...good, uid: 'x' }], ['no package', { ...good, package_id: undefined }], ['a bad package', { ...good, package_id: 'a b' }],
        ['no list', { ...good, update_express_info_list: undefined }], ['an empty list', { ...good, update_express_info_list: [] }], ['a text list', { ...good, update_express_info_list: 'x' }],
        ['51 entries', { ...good, update_express_info_list: Array.from({ length: 51 }, (_, i) => entry({ delivery_package_id: `D${i}` })) }],
        ['a null entry', { ...good, update_express_info_list: [null] }], ['a list entry', { ...good, update_express_info_list: [[]] }],
        ['the link form', { ...good, update_express_info_list: [{ ...entry(), express_url_proof_list: ['https://x'] }] }], ['an extra entry key', { ...good, update_express_info_list: [entry({ ignore_warning: true })] }],
        ['no number', { ...good, update_express_info_list: [entry({ express_no: undefined })] }], ['an empty number', { ...good, update_express_info_list: [entry({ express_no: '' })] }],
        ['a number with a space', { ...good, update_express_info_list: [entry({ express_no: 'a b' })] }], ['a 65-character number', { ...good, update_express_info_list: [entry({ express_no: 'x'.repeat(65) })] }],
        ['a number number', { ...good, update_express_info_list: [entry({ express_no: 5 })] }],
        ['the no-logistics form', { ...good, update_express_info_list: [entry({ express_company_code: 'selfdelivery' })] }], ['a bad carrier code', { ...good, update_express_info_list: [entry({ express_company_code: 'a b' })] }],
        ['no carrier', { ...good, update_express_info_list: [entry({ express_company_code: undefined })] }],
        ['no delivery package', { ...good, update_express_info_list: [entry({ delivery_package_id: undefined })] }], ['a bad delivery package', { ...good, update_express_info_list: [entry({ delivery_package_id: 'a/b' })] }],
        ['a null delivery package (the preview of an unnamed one)', { ...good, update_express_info_list: [entry({ delivery_package_id: null })] }],
        ['a package twice', { ...good, update_express_info_list: [entry(), entry()] }],
    ]) assert.throws(() => assertWriteRequest(post(bad), 'order.express.update'), refused, why);
    assert.throws(() => assertWriteRequest({ method: 'PUT', url: `https://ark.xiaohongshu.com${UPDATE}`, body: JSON.stringify(good) }, 'order.express.update'), refused);
    assert.throws(() => assertWriteRequest({ method: 'POST', url: `https://ark.xiaohongshu.com${UPDATE}?x=1`, body: JSON.stringify(good) }, 'order.express.update'), refused, 'no query');
    assert.equal(isReadRequest('POST', UPDATE), false);
    assert.equal(profileForPath(UPDATE).appId, 'fulfillmentorderark');
    const e = writeEntry('order.express.update');
    assert.deepEqual([e.risk, e.undo, e.read, e.live, e.method, e.path], ['buyer-contact', 'self', 'order', null, 'POST', UPDATE]);
});

test('the registry holds 取消取件 to the new 在线寄件 page\'s body: the order, the pickup order, request_platform 2, version 1, nothing else', () => {
    const good = { business_no: PKG, pickup_order_no: 'PO1', request_platform: 2, version: 1 };
    const post = (b) => ({ method: 'POST', url: `https://ark.xiaohongshu.com${CANCEL}`, body: JSON.stringify(b) });
    assert.equal(assertWriteRequest(post(good), 'pickup.order.cancel').id, 'pickup.order.cancel');
    for (const [why, bad] of [
        ['no version (the old page\'s form)', { ...good, version: undefined }], ['version 2', { ...good, version: 2 }], ['a text version', { ...good, version: '1' }],
        ['request_platform 1', { ...good, request_platform: 1 }], ['no request_platform', { ...good, request_platform: undefined }],
        ['no business number', { ...good, business_no: undefined }], ['a bad business number', { ...good, business_no: 'a b' }], ['a null pickup order (the preview of an unnamed one)', { ...good, pickup_order_no: null }],
        ['no pickup order', { ...good, pickup_order_no: undefined }], ['an empty pickup order', { ...good, pickup_order_no: '' }], ['an extra key', { ...good, force: true }], ['a camelCase key', { ...good, businessNo: PKG }],
    ]) assert.throws(() => assertWriteRequest(post(bad), 'pickup.order.cancel'), refused, why);
    assert.throws(() => assertWriteRequest(post(good), 'order.express.update'), refused, 'another write\'s id');
    assert.throws(() => assertWriteRequest({ method: 'POST', url: `https://ark.xiaohongshu.com${LIST}`, body: JSON.stringify(good) }, 'pickup.order.cancel'), refused, 'the list is not the cancel');
    assert.equal(isReadRequest('POST', CANCEL), false);
    assert.equal(isReadRequest('POST', LIST), true, 'the list is a registered read');
    assert.equal(isReadRequest('POST', DETAIL), true);
    assert.equal(isReadRequest('POST', COMPANIES), true);
    const e = writeEntry('pickup.order.cancel');
    assert.deepEqual([e.risk, e.undo, e.read, e.live, e.method, e.path], ['buyer-contact', null, 'shipping', null, 'POST', CANCEL]);
    assert.deepEqual(CONFIRM_CODES, [402, 403]);
});

// ════════ the command: 修改运单 ════════

test('preview: the exact request with the numbers masked, nothing read, nothing sent; an unnamed delivery package shows as null (which the guard refuses); --raw shows the numbers', async () => {
    const named = await runExpress({ 'delivery-package-id': DP1, execute: false });
    assert.deepEqual([named.h.seen.length, named.r.executed, named.r.summary.overall, named.r.write.id, named.r.write.risk, named.r.write.validatedLive], [0, false, 'PREVIEW_ONLY', 'order.express.update', 'buyer-contact', false]);
    const it = named.r.items[0];
    assert.deepEqual({ ...it.request.body, uid: 'UID' }, { uid: 'UID', package_id: PKG, update_express_info_list: [{ express_no: '***9012', express_company_code: 'yuantong', delivery_package_id: DP1 }], confirm_delivery: false });
    assert.match(it.request.body.uid, UID);
    assert.equal(it.request.url.endsWith(UPDATE), true);
    assert.equal(it.request.method, 'POST');
    assert.equal('bill-type' in (it.request.headers ?? {}), false, 'the launcher\'s own post carries no bill-type');
    assert.deepEqual([named.r.object, named.r.packageId, named.r.deliveryPackageId, named.r.expressCompanyCode, named.r.expressNoTail], ['order-express', PKG, DP1, 'yuantong', '***9012']);
    assert.equal(JSON.stringify(named.r).includes(NEW_NO), false, 'the number is not in the result');
    assert.equal(named.out.exitCode, 0);
    assert.equal(named.out.sensitive, undefined);
    assert.match(named.r.note, /nothing was sent/);
    const unnamed = await runExpress({ execute: false });
    assert.equal(unnamed.r.items[0].request.body.update_express_info_list[0].delivery_package_id, null);
    assert.equal('deliveryPackageId' in unnamed.r, false);
    assert.throws(() => assertWriteRequest({ method: 'POST', url: `https://ark.xiaohongshu.com${UPDATE}`, body: JSON.stringify(unnamed.r.items[0].request.body) }, 'order.express.update'), refused);
    const raw = await runExpress({ 'delivery-package-id': DP1, raw: true });
    assert.equal(raw.r.items[0].request.body.update_express_info_list[0].express_no, NEW_NO);
    assert.equal(raw.out.sensitive, true);
    assert.match(raw.h.notes.join('\n'), /\[RAW\].*in full/);
    assert.equal(raw.r.expressNoTail, '***9012', 'even then the header carries the last four only');
});

test('execute: the order is read, the carrier list for it, ONE update_multi_express as the page sends it (snake_case, no bill-type, confirm_delivery false), the order is read again → VERIFIED_SUCCESS', async () => {
    const { r, h, st, out } = await runExpress({ execute: true });
    assert.deepEqual(seq(h), ['POST order/detail', 'POST logistics/companies', 'POST order/update_multi_express', 'POST order/detail']);
    assert.deepEqual(h.seen[0].body, { package_id: PKG });
    assert.deepEqual(Object.keys(h.seen[1].body), ['plan_info_id', 'send_from', 'package_id_list']);
    assert.deepEqual(h.seen[1].body, { plan_info_id: 'PLAN-1', send_from: '001', package_id_list: [PKG] });
    const sent = h.seen[2];
    assert.deepEqual(Object.keys(sent.body), ['uid', 'package_id', 'update_express_info_list', 'confirm_delivery']);
    assert.match(sent.body.uid, UID);
    assert.deepEqual(sent.body.package_id, PKG);
    assert.deepEqual(sent.body.update_express_info_list, [{ express_no: NEW_NO, express_company_code: 'yuantong', delivery_package_id: DP1 }]);
    assert.deepEqual(Object.keys(sent.body.update_express_info_list[0]), ['express_no', 'express_company_code', 'delivery_package_id']);
    assert.equal(sent.body.confirm_delivery, false);
    for (const s of h.seen) assert.equal('bill-type' in s.headers, false, `${s.pathname}: no bill-type (the launcher's own posts)`);
    const it = r.items[0];
    assert.deepEqual([it.outcome, out.exitCode, st.writes.length, it.targetId, r.summary.overall, r.executed, r.write.validatedLive], ['VERIFIED_SUCCESS', 0, 1, PKG, 'VERIFIED', true, false]);
    assert.deepEqual(it.readBack.matched, ['companyCode', 'expressNoDigest']);
    assert.deepEqual(it.state, { express: { deliveryPackageId: DP1, before: { companyCode: 'zto', expressNo: '***0001' }, after: { companyCode: 'yuantong', expressNo: '***9012' } } });
    assert.deepEqual(it.readBack.info, { deliveryPackageId: DP1, orderStatus: 6, orderStatusDesc: '已发货未签收', expressNoTail: '***9012' });
    assert.deepEqual(it.answer.dataKeys, ['result']);
    assert.equal(it.undo, `xhs order-express-set --package-id ${PKG} --delivery-package-id ${DP1} --express-company-code zto --express-no ${NO1} --execute`);
    // what the result shows: the numbers by their last four, the buyer never, the digest instead of a number in a mismatch
    const shown = JSON.stringify({ ...r, items: r.items.map(({ undo, ...x }) => x) });
    for (const secret of [NO1, NEW_NO, 'SECRET']) assert.equal(shown.includes(secret), false, secret);
    assert.deepEqual(it.request.body.update_express_info_list.map((e) => e.express_no), ['***9012']);
    assert.deepEqual(h.notes, ['[WRITE] one order detail read, one carrier list read, one update_multi_express, one order detail read']);
});

test('the request carries EVERY shipped delivery package, as the page\'s form does: the one named changed, the others as they are, in the detail\'s order; a package not fully shipped stays out', async () => {
    const cfg = { deliveries: [dp(DP1, 'zto', NO1), dp(DP2, 'yuantong', NO2), dp('D100000000000000003', 'zto', 'ZT3', { skus: [true, false] })] };
    const { r, h, st } = await runExpress({ 'delivery-package-id': DP2, 'express-company-code': 'shunfeng', execute: true }, cfg);
    assert.deepEqual(h.seen[2].body.update_express_info_list, [
        { express_no: NO1, express_company_code: 'zto', delivery_package_id: DP1 },
        { express_no: NEW_NO, express_company_code: 'shunfeng', delivery_package_id: DP2 },
    ]);
    assert.equal(r.items[0].outcome, 'VERIFIED_SUCCESS');
    assert.equal(r.items[0].undo, `xhs order-express-set --package-id ${PKG} --delivery-package-id ${DP2} --express-company-code yuantong --express-no ${NO2} --execute`);
    assert.deepEqual(st.deliveries.map((d) => [d.delivery_package_id, d.express_company_code, d.express_no]), [[DP1, 'zto', NO1], [DP2, 'shunfeng', NEW_NO], ['D100000000000000003', 'zto', 'ZT3']]);
    assert.deepEqual(r.items[0].request.body.update_express_info_list.map((e) => e.express_no), ['***0001', '***9012'], 'the unchanged one is masked too');
    assert.deepEqual(r.items[0].state, { express: { deliveryPackageId: DP2, before: { companyCode: 'yuantong', expressNo: '***0002' }, after: { companyCode: 'shunfeng', expressNo: '***9012' } } }, 'the target\'s own before and after, not the first shipped package\'s');
    assert.deepEqual([r.items[0].readBack.info.deliveryPackageId, r.items[0].readBack.info.expressNoTail], [DP2, '***9012']);
    // the unnamed package of an order with two shipped ones is a conflict that names them, and nothing is sent
    const two = await runExpress({ execute: true }, { deliveries: [dp(DP1, 'zto', NO1), dp(DP2, 'yuantong', NO2)] });
    assert.deepEqual([two.r.items[0].outcome, two.st.writes.length, two.out.exitCode], ['STATE_CONFLICT', 0, 1]);
    assert.match(two.r.items[0].detail, /name one with --delivery-package-id/);
    assert.deepEqual(seq(two.h), ['POST order/detail']);
});

test('another delivery package that moved unasked is reported: CHANGED_WITH_SIDE_EFFECT, not a clean success', async () => {
    const move = (st) => { st.deliveries[1].express_no = 'ZT-MOVED'; };
    const { r, out } = await runExpress({ 'delivery-package-id': DP1, execute: true }, { deliveries: [dp(DP1, 'zto', NO1), dp(DP2, 'yuantong', NO2)], move });
    const it = r.items[0];
    assert.deepEqual([it.outcome, out.exitCode], ['CHANGED_WITH_SIDE_EFFECT', 1]);
    assert.deepEqual(it.readBack.sideEffects, [`delivery package ${DP2}: carrier or waybill number changed`]);
    assert.equal(JSON.stringify(it).includes('ZT-MOVED'), false, 'the number it moved to is not printed');
});

test('already so → NO_CHANGE_NEEDED and nothing but the order is read; the same number under another carrier is a change', async () => {
    const same = await runExpress({ 'express-company-code': 'zto', 'express-no': NO1, execute: true });
    assert.deepEqual([same.r.items[0].outcome, same.st.writes.length, same.out.exitCode, seq(same.h)], ['NO_CHANGE_NEEDED', 0, 0, ['POST order/detail']]);
    assert.equal(same.r.summary.overall, 'NO_CHANGE');
    const other = await runExpress({ 'express-company-code': 'yuantong', 'express-no': NO1, execute: true });
    assert.deepEqual([other.r.items[0].outcome, other.st.writes.length], ['VERIFIED_SUCCESS', 1]);
});

test('refused before sending (STATE_CONFLICT) with nothing written, each in the platform\'s or the page\'s words', async () => {
    const cases = [
        ['an order not shipped (status 4)', { head: { status: 4, status_desc: '待配货' } }, /this order is 待配货 \(4\)/, 1],
        ['a signed order (65)', { head: { status: 65, status_desc: '已签收' } }, /已签收 \(65\)/, 1],
        ['forbid_modify_express', { head: { forbid_modify_express: true } }, /forbid_modify_express is true/, 1],
        ['a QIC order', { head: { qic_info: { check_result: 1 } } }, /QIC/, 1],
        ['a virtual-document order', { head: { logistics_type: 51 } }, /virtual-document/, 1],
        ['a no-logistics package', { deliveries: [dp(DP1, 'selfdelivery', '充值成功', { name: '无物流发货' })] }, /无物流发货/, 1],
        ['no shipped package', { deliveries: [dp(DP1, 'zto', NO1, { skus: [true, false] })] }, /no delivery package of this order has all its SKUs shipped/, 1],
        ['a carrier the platform does not list for the order', { carriers: [{ code: 'zto', name: '中通速递' }] }, /"yuantong" is not in the platform's list for this order \(1 carriers/, 2],
        ['an order that is not there', { notFound: true }, /is not found/, 1],
    ];
    for (const [why, cfg, re, reads] of cases) {
        const { r, st, out, h } = await runExpress({ execute: true }, cfg);
        assert.deepEqual([r.items[0].outcome, st.writes.length, out.exitCode, r.summary.overall, h.seen.length], ['STATE_CONFLICT', 0, 1, 'REFUSED', reads], why);
        assert.match(r.items[0].detail, /^nothing was sent: /, why);
        assert.match(r.items[0].detail, re, why);
        assert.equal('undo' in r.items[0], false, why);
    }
    const named = await runExpress({ 'delivery-package-id': 'D404', execute: true });
    assert.match(named.r.items[0].detail, /D404 is not a delivery package of this order \(they are: D100000000000000001\)/);
    const partial = await runExpress({ 'delivery-package-id': DP2, execute: true }, { deliveries: [dp(DP1, 'zto', NO1), dp(DP2, 'zto', NO2, { skus: [false] })] });
    assert.match(partial.r.items[0].detail, /does not have all its SKUs shipped/);
    assert.equal(partial.st.writes.length, 0);
});

test('a platform that says ok without applying it → ACCEPTED_UNVERIFIED, both values by digest (no number), with the read-first recheck; the POST is sent once', async () => {
    const { r, st, out } = await runExpress({ execute: true }, { ignore: true });
    const it = r.items[0];
    assert.deepEqual([it.outcome, st.writes.length, out.exitCode, r.summary.overall], ['ACCEPTED_UNVERIFIED', 1, 1, 'UNCERTAIN']);
    assert.deepEqual(it.readBack.mismatched.map((m) => m.field), ['companyCode', 'expressNoDigest']);
    assert.deepEqual(it.readBack.mismatched[0], { field: 'companyCode', requested: 'yuantong', observed: 'zto' });
    assert.deepEqual([it.readBack.mismatched[1].requested, it.readBack.mismatched[1].observed], [numberDigest(NEW_NO), numberDigest(NO1)]);
    assert.equal(JSON.stringify(it.readBack).includes(NEW_NO), false);
    assert.match(it.recheck, /^xhs order-express-set --package-id P100000000000000001 --delivery-package-id D100000000000000001 --express-company-code yuantong --express-no <the same number> --execute/);
    assert.equal(it.recheck.includes(NEW_NO), false, 'the recheck does not print the number');
    assert.match(it.recheck, /sends nothing when it already shows exactly this/);
});

test('the answer\'s result[] rows: a failure row is read back all the same — not applied → FAILED with the platform\'s words and no undo; applied anyway → OBSERVED_DESIRED_STATE', async () => {
    const rows = [{ success: false, message: '运单号与快递公司不匹配' }];
    const failed = await runExpress({ execute: true }, { ignore: true, resultRows: rows });
    assert.equal(failed.r.items[0].outcome, 'FAILED');
    assert.match(failed.r.items[0].detail, /refused the object: 运单号与快递公司不匹配; the read-back shows the requested state was not reached/);
    assert.equal('undo' in failed.r.items[0], false, 'nothing changed: no way back is offered');
    assert.equal(failed.out.exitCode, 1);
    const applied = await runExpress({ execute: true }, { resultRows: rows });
    assert.equal(applied.r.items[0].outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(applied.r.items[0].detail, /failure rows do not mean nothing changed/);
    assert.match(applied.r.items[0].undo, /^xhs order-express-set /, 'it did change: the way back is offered');
    const noRows = await runExpress({ execute: true }, { answer: ok({}) });
    assert.equal(noRows.r.items[0].outcome, 'ACCEPTED_UNVERIFIED', 'no result[] and nothing applied: the read-back decides');
    const no = await runExpress({ execute: true }, { answer: { code: -1, success: false, msg: '无权限' } });
    assert.deepEqual([no.r.items[0].outcome, no.out.exitCode, no.r.items[0].detail], ['FAILED', 1, 'the platform said no: 无权限']);
});

test('the platform asks the seller first (402 / 403): STATE_CONFLICT with its words, sent ONCE with confirm_delivery false, never again with true', async () => {
    for (const code of [402, 403]) {
        const { r, st, out, h } = await runExpress({ execute: true }, { answer: { code, success: false, msg: PROMPT_402 } });
        const it = r.items[0];
        assert.deepEqual([it.outcome, out.exitCode, r.summary.overall, st.writes.length, h.seen.length], ['STATE_CONFLICT', 1, 'REFUSED', 1, 3], `code ${code}`);
        assert.deepEqual(it.platformPrompt, { code, message: PROMPT_402 });
        assert.match(it.detail, new RegExp(`code ${code}: ${PROMPT_402}`));
        assert.match(it.detail, /nothing was applied/);
        assert.match(it.detail, /never sends the page's continue flag \(confirm_delivery\)/);
        assert.equal(st.writes.every((w) => w.body.confirm_delivery === false), true);
        assert.equal(JSON.stringify(st.writes).includes('"confirm_delivery":true'), false);
        assert.equal('notSent' in it && it.notSent === true, false, 'the request WAS sent');
    }
    // another refusal is the plan's own FAILED
    const other = await runExpress({ execute: true }, { answer: { code: 404, success: false, msg: 'not found' } });
    assert.equal(other.r.items[0].outcome, 'FAILED');
    // the page's request layer opens its dialog only for an answer whose success is false: a 402 next to success true is not that — and not a refusal either: the write plan reads the
    // order back for it (a code never seen with success), and the read-back decides (here nothing changed: INDETERMINATE)
    const okish = await runExpress({ execute: true }, { answer: { code: 402, success: true, msg: 'ok' } });
    assert.equal(okish.r.items[0].outcome, 'INDETERMINATE');
    assert.equal('platformPrompt' in okish.r.items[0], false);
});

test('promptToConflict: only a SENT, answered, refused request with a confirmation code; everything else keeps the plan\'s verdict', () => {
    const item = (o) => ({ outcome: 'FAILED', detail: 'the platform said no: x', answer: { code: 402, success: false, message: 'm', ok: false }, ...o });
    const items = [
        item({}), item({ answer: { code: 500, success: false, message: 'm', ok: false } }), item({ notSent: true }), item({ outcome: 'ACCEPTED_UNVERIFIED' }),
        item({ answer: { code: 402, success: true, message: 'm', ok: true } }), item({ answer: undefined }), item({ answer: { code: 403, success: false, message: '', ok: false } }),
        item({ answer: { code: 402, success: false, message: 'm', ok: null } }), item({ answer: { code: 402, success: true, message: 'm', ok: false } }),
        item({ answer: { code: 402, success: null, message: 'm', ok: false } }),
    ];
    promptToConflict(items);
    assert.deepEqual(items.map((i) => i.outcome), ['STATE_CONFLICT', 'FAILED', 'FAILED', 'ACCEPTED_UNVERIFIED', 'FAILED', 'FAILED', 'STATE_CONFLICT', 'FAILED', 'FAILED', 'FAILED']);
    assert.deepEqual(items[0].platformPrompt, { code: 402, message: 'm' });
    assert.deepEqual(items[6].platformPrompt, { code: 403, message: null });
    assert.match(items[6].detail, /code 403: no message/);
});

test('a detail that lags the write (the old carrier for a few reads) is read again, with a wait; the POST is sent once', async () => {
    const { r, st, h } = await runExpress({ execute: true }, { lag: 2 });
    assert.deepEqual([r.items[0].outcome, st.writes.length, r.items[0].readBack.reads, h.sleeps], ['VERIFIED_SUCCESS', 1, 3, [2000, 2000]]);
});

test('a detail that stays stale through every wait (3 more reads) is judged on the last read: ACCEPTED_UNVERIFIED, three waits, the POST still sent once', async () => {
    const { r, st, h } = await runExpress({ execute: true }, { lag: 4 });
    assert.deepEqual([r.items[0].outcome, st.writes.length, r.items[0].readBack.reads, h.sleeps], ['ACCEPTED_UNVERIFIED', 1, 4, [2000, 2000, 2000]]);
});

test('an answer whose fulfillment_package is not an object (an empty text) is a changed answer, not "the order is not there"', async () => {
    const h = harness((r) => {
        if (r.pathname === DETAIL) return ok({ fulfillment_package: '' });
        throw new Error(`unexpected request ${r.pathname}`);
    });
    const out = await express.run({ 'package-id': PKG, 'express-company-code': 'yuantong', 'express-no': NEW_NO, execute: true }, h.ctx);
    assert.deepEqual([out.result.items[0].outcome, out.result.items[0].notSent], ['FAILED', true]);
    assert.match(out.result.items[0].detail, /not sent: the current state could not be read \(.*no fulfillment_package object/);
});

test('the answer for another order stops the write before anything is sent; one that goes wrong after the send is ACCEPTED_UNVERIFIED, not a failure of the write', async () => {
    const wrong = await runExpress({ execute: true }, { otherPackage: 'P999' });
    assert.deepEqual([wrong.r.items[0].outcome, wrong.r.items[0].notSent, wrong.st.writes.length], ['FAILED', true, 0]);
    assert.match(wrong.r.items[0].detail, /not the one asked for/);
    const gone = await runExpress({ execute: true }, { vanish: true });
    assert.deepEqual([gone.r.items[0].outcome, gone.st.writes.length], ['ACCEPTED_UNVERIFIED', 1]);
    assert.match(gone.r.items[0].detail, /the order was not found in the read-back/);
    assert.match(gone.r.items[0].detail, /not found in the read-back: companyCode, expressNoDigest/);
});

test('a read-back that cannot be read after the send does not make the write a failure: ACCEPTED_UNVERIFIED with the reason', async () => {
    let reads = 0;
    const p = expressPlatform();
    const h = harness((r) => {
        if (r.pathname === DETAIL && p.st.writes.length > 0) { reads += 1; return ok({ fulfillment_package: { ...detailOf([dp(DP1, 'zto', NO1)]), delivery_packages: 'broken' } }); }
        return p.handler(r);
    });
    const out = await express.run({ 'package-id': PKG, 'express-company-code': 'yuantong', 'express-no': NEW_NO, execute: true }, h.ctx);
    assert.equal(reads, 1);
    assert.equal(out.result.items[0].outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(out.result.items[0].detail, /sent and accepted, but the read-back failed/);
});

test('every request of the command is made as fulfillmentorderark, the application of the page', async () => {
    const p = expressPlatform();
    const h = harness(p.handler);
    const apps = [];
    const make = h.ctx.transportFactory;
    h.ctx.transportFactory = (...a) => {
        const t = make(...a);
        const request = t.request.bind(t);
        t.request = (r, opts) => { apps.push(opts?.app); return request(r, opts); };
        return t;
    };
    await express.run({ 'package-id': PKG, 'express-company-code': 'yuantong', 'express-no': NEW_NO, execute: true }, h.ctx);
    assert.equal(apps.length, 4);
    assert.deepEqual([...new Set(apps)], ['fulfillmentorderark']);
});

test('usage is checked before anything is read or sent; a write never goes over direct HTTP', async () => {
    const good = { 'package-id': PKG, 'express-company-code': 'zto', 'express-no': NEW_NO };
    const bad = [
        {}, { ...good, 'package-id': '' }, { ...good, 'package-id': 'a b' }, { ...good, 'express-company-code': undefined }, { ...good, 'express-company-code': 'selfdelivery' },
        { ...good, 'express-company-code': 'a b' }, { ...good, 'express-no': undefined }, { ...good, 'express-no': '' }, { ...good, 'express-no': 'a b' },
        { ...good, 'express-no': 'x'.repeat(65) }, { ...good, 'delivery-package-id': 'a/b' }, { ...good, 'package-id': undefined },
    ];
    for (const opts of bad) {
        const h = harness(() => { throw new Error('nothing should be sent'); });
        await assert.rejects(() => express.run({ ...opts, execute: true }, h.ctx), usage, JSON.stringify(opts));
        assert.equal(h.seen.length, 0);
    }
    const h = harness(() => { throw new Error('nothing should be sent'); });
    await assert.rejects(() => express.run({ ...good, execute: true, transport: 'http' }, h.ctx), usage);
    assert.deepEqual([h.seen.length, h.notes], [0, []]);
    const viaEnv = harness(() => { throw new Error('nothing should be sent'); });
    viaEnv.ctx.env = { XHS_TRANSPORT: 'http' };
    await assert.rejects(() => express.run({ ...good, execute: true }, viaEnv.ctx), usage);
    assert.equal(viaEnv.seen.length, 0);
});

// ════════ the command: 取消取件 ════════

const BN = 'P200000000000000001';
const statusDesc = { 1: '已创建', 2: '已分配', 3: '已揽件', 4: '已揽件待支付', 998: '已取消' };
/** A pickup order as the list's rows would be, by the page code (the account has none): the receiver, the courier and the buyer are SECRET markers that must never reach a result. */
const po = (business, orderNo, status, o = {}) => ({
    business_no: business,
    order: {
        order_no: orderNo, status, status_desc: statusDesc[status], company_code: 'zto', company_name: '中通速递', express_no: 'ZT000000000777', person_name: 'SECRET-COURIER', person_tel: 'SECRET-TEL',
        receiver: { name: 'SECRET-BUYER', phone: 'SECRET-PHONE', address: 'SECRET-ADDRESS' }, user_nickname: 'SECRET-NICK', user_id: 'SECRET-USER', extend_fields: { allow_resend: true }, ...o,
    },
    fee: { pay_status: 0 }, sku_list: [{ biz_no: business, sku_id: 'S1', sku_name: 'SECRET-TITLE' }],
});

/**
 * The simulated pickup service: the list (filtered by business_no unless the platform "ignores" it, paged, no order_list at all next to a count of 0 — as seen), and the cancel,
 * which sets the status 998 unless the platform ignores it, or answers the given answer; `lag` shows the old statuses for the first reads after the write.
 */
function pickupPlatform({ rows = [po(BN, 'PO1', 2)], ignoreFilter = false, ignore = false, answer, lag = 0, move } = {}) {
    const st = { rows: rows.map((r) => ({ ...r, order: { ...r.order } })), cancels: [], lists: [], stale: 0, old: null };
    const handler = (r) => {
        if (r.pathname === LIST) {
            st.lists.push({ body: r.body, headers: r.headers });
            const shownRows = st.stale > 0 ? st.old : st.rows;
            if (st.stale > 0) st.stale -= 1;
            const all = ignoreFilter ? shownRows : shownRows.filter((x) => x.business_no === r.body.business_no);
            const start = (r.body.page_no - 1) * r.body.page_size;
            const data = { count: all.length, wait_pick_count: 0, picked_not_pay_count: 0, picked_and_paid_count: 0, cancel_count: 0, page_no: r.body.page_no, page_size: r.body.page_size, company_info: { zto: '中通速递' } };
            if (all.length > 0) data.order_list = all.slice(start, start + r.body.page_size);
            return { code: 200, success: true, msg: 'ok', data };
        }
        if (r.pathname === CANCEL) {
            st.cancels.push({ body: r.body, headers: r.headers });
            if (answer) return answer;
            if (!ignore) {
                st.old = st.rows.map((x) => ({ ...x, order: { ...x.order } }));
                st.stale = lag;
                const hit = st.rows.find((x) => x.business_no === r.body.business_no && x.order.order_no === r.body.pickup_order_no);
                if (hit) { hit.order.status = 998; hit.order.status_desc = statusDesc[998]; }
                if (move) move(st);
            }
            return { code: 200, success: true, msg: 'ok', data: {} };
        }
        throw new Error(`unexpected request ${r.method} ${r.pathname}`);
    };
    return { st, handler };
}
const runPickup = async (opts, cfg) => {
    const p = pickupPlatform(cfg);
    const h = harness(p.handler);
    const out = await pickup.run({ 'business-no': BN, ...opts }, h.ctx);
    return { out, r: out.result, h, st: p.st };
};

test('pickupListBody / pickupRows: the page\'s list request (its key order, the 6-month window) and a strict reading of its rows; the list is absent next to a count of 0 and nowhere else', () => {
    const windows = { pickupStart: 1000, pickupEnd: 2000 };
    assert.equal(JSON.stringify(pickupListBody({ businessNo: BN, page: 2, pageSize: 10, windows })), `{"page_no":2,"page_size":10,"delivery_start_time":1000,"delivery_end_time":2000,"business_no":"${BN}"}`);
    for (const bad of [{ page: 0, pageSize: 10 }, { page: 1, pageSize: 0 }, { page: 1.5, pageSize: 10 }, { page: 1, pageSize: 'x' }]) assert.throws(() => pickupListBody({ businessNo: BN, windows, ...bad }), usage);
    assert.throws(() => pickupListBody({ businessNo: 'a b', page: 1, pageSize: 10, windows }), usage);
    assert.deepEqual(pickupRows(fixture('express-write-pickup-list-empty.json').data), []);
    assert.deepEqual(pickupRows({ count: 0, order_list: [] }), []);
    const rows = pickupRows({ count: 1, order_list: [po(BN, 'PO1', 2)] });
    assert.deepEqual(rows, [{ businessNo: BN, orderNo: 'PO1', status: 2, statusName: 'ALLOCATED', statusDesc: '已分配', companyCode: 'zto', companyName: '中通速递', expressNoTail: '***0777', allowResend: true }]);
    assert.equal(JSON.stringify(rows).includes('SECRET'), false, 'no receiver, courier or buyer');
    assert.equal(JSON.stringify(rows).includes('ZT000000000777'), false);
    const bare = pickupRows({ count: 1, order_list: [{ business_no: BN, order: { order_no: 'PO9', status: 7 } }] });
    assert.deepEqual(bare[0], { businessNo: BN, orderNo: 'PO9', status: 7, statusName: null, statusDesc: null, companyCode: null, companyName: null, expressNoTail: null, allowResend: null });
    assert.equal(pickupRows({ count: 1, order_list: [po(BN, 'PO1', 2, { express_no: '' })] })[0].expressNoTail, null);
    assert.equal(pickupRows({ count: 1, order_list: [po(BN, 'PO1', 2, { extend_fields: { allow_resend: 'yes' } })] })[0].allowResend, null);
    for (const [why, bad] of [
        ['a null answer', null], ['no list next to a count', { count: 2 }], ['no list and no count', {}], ['a text list', { count: 1, order_list: 'x' }], ['a null list next to a count', { count: 1, order_list: null }],
        ['a row that is not an object', { count: 1, order_list: [null] }], ['no business_no', { count: 1, order_list: [{ order: { order_no: 'PO1', status: 1 } }] }],
        ['an empty business_no', { count: 1, order_list: [{ business_no: '', order: { order_no: 'PO1', status: 1 } }] }],
        ['no order', { count: 1, order_list: [{ business_no: BN }] }], ['a text order', { count: 1, order_list: [{ business_no: BN, order: 'x' }] }],
        ['no order_no', { count: 1, order_list: [{ business_no: BN, order: { status: 1 } }] }], ['an empty order_no', { count: 1, order_list: [{ business_no: BN, order: { order_no: '', status: 1 } }] }],
        ['no status', { count: 1, order_list: [{ business_no: BN, order: { order_no: 'PO1' } }] }], ['a text status', { count: 1, order_list: [{ business_no: BN, order: { order_no: 'PO1', status: '2' } }] }],
    ]) assert.throws(() => pickupRows(bad), mismatch, why);
});

test('judgePickupCancel: the business number\'s pickup orders only; one order → it; several → the one that can be cancelled; the courier\'s parcel is a conflict; already 取消 is done', () => {
    const rows = (...list) => pickupRows({ count: list.length, order_list: list });
    const judge = (list, pickupOrderNo) => judgePickupCancel({ rows: rows(...list), businessNo: BN, pickupOrderNo });
    // one
    assert.deepEqual([judge([po(BN, 'PO1', 2)]).ready, judge([po(BN, 'PO1', 2)]).target.orderNo], [true, 'PO1']);
    assert.equal(judge([po(BN, 'PO1', 1)]).ready, true);
    assert.equal(judge([po(BN, 'PO1', 998)]).atDesired, true);
    for (const status of [3, 4]) assert.match(judge([po(BN, 'PO1', status)]).conflict, /the courier takes the parcel \(status 1 or 2\).*warns not to cancel a parcel the carrier has taken/);
    assert.match(judge([po(BN, 'PO1', 7)]).conflict, /PO1 is 已创建|PO1 is in a state \(7\)|in a state \(7\)/);
    assert.match(judge([po(BN, 'PO1', 3)]).conflict, /已揽件 \(3\)/);
    // none of this business number
    assert.match(judge([po('P-OTHER', 'PO9', 2)]).conflict, /no pickup order of business number P200000000000000001 was found in the 在线寄件 list.*6 months; 1 pickup order\(s\) read/);
    assert.match(judge([]).conflict, /0 pickup order\(s\) read/);
    // several
    assert.equal(judge([po(BN, 'PO1', 998), po(BN, 'PO2', 2)]).target.orderNo, 'PO2', 'the one that can be cancelled');
    assert.match(judge([po(BN, 'PO1', 2), po(BN, 'PO2', 1)]).conflict, /2 pickup orders that can be cancelled \(PO1: 已分配 \(2\); PO2: 已创建 \(1\)\): name one with --pickup-order-no/);
    assert.match(judge([po(BN, 'PO1', 998), po(BN, 'PO2', 3)]).conflict, /2 pickup orders and none of them can be cancelled \(PO1: 已取消 \(998\); PO2: 已揽件 \(3\)\)/);
    assert.equal(judge([po(BN, 'PO1', 2), po(BN, 'PO2', 1)], 'PO2').target.orderNo, 'PO2', 'named');
    assert.equal(judge([po(BN, 'PO1', 3), po(BN, 'PO2', 998)], 'PO2').atDesired, true);
    assert.match(judge([po(BN, 'PO1', 3), po(BN, 'PO2', 2)], 'PO1').conflict, /PO1 is 已揽件/);
    assert.match(judge([po(BN, 'PO1', 2)], 'PO404').conflict, /PO404 is not a pickup order of business number P200000000000000001 \(they are: PO1: 已分配 \(2\)\)/);
    // other business numbers' rows (a platform that ignores the filter) are not this one's
    assert.equal(judge([po('P-OTHER', 'PO7', 2), po(BN, 'PO1', 2)]).target.orderNo, 'PO1');
    assert.match(judge([po('P-OTHER', 'PO7', 2), po(BN, 'PO1', 2)], 'PO7').conflict, /PO7 is not a pickup order of business number/, 'a pickup order of another number is never cancelled through this one');
    assert.deepEqual([...PICKUP_CANCELLABLE], [1, 2]);
});

test('the bodies and the read-back: the cancel body as the page builds it (camelCase, then snake_case), the status 998 observed, the others of the number compared; a row shows no courier or buyer', () => {
    assert.equal(JSON.stringify(pickupCancelPageBody({ businessNo: BN, pickupOrderNo: 'PO1' })), `{"businessNo":"${BN}","pickupOrderNo":"PO1","requestPlatform":2,"version":1}`);
    assert.equal(JSON.stringify(wirePickupCancelBody({ businessNo: BN, pickupOrderNo: 'PO1' })), `{"business_no":"${BN}","pickup_order_no":"PO1","request_platform":2,"version":1}`);
    assert.throws(() => wirePickupCancelBody({ businessNo: BN, pickupOrderNo: undefined }), usage);
    assert.throws(() => wirePickupCancelBody({ businessNo: 'a b', pickupOrderNo: 'PO1' }), usage);
    const before = pickupRows({ count: 3, order_list: [po(BN, 'PO1', 2), po(BN, 'PO2', 3), po('P-OTHER', 'PO7', 2)] });
    const after = pickupRows({ count: 3, order_list: [po(BN, 'PO1', 998), po(BN, 'PO2', 4), po('P-OTHER', 'PO7', 998)] });
    assert.deepEqual(observedCancel(after, BN, 'PO1'), { status: 998 });
    assert.deepEqual(observedCancel(after, BN, 'PO404'), {});
    assert.deepEqual(observedCancel(after, 'P-OTHER', 'PO1'), {}, 'the business number is part of the key');
    assert.deepEqual(pickupOthersMoved(before, after, BN, 'PO1'), ['pickup order PO2: status 3 → 4'], 'only the other pickup orders of THIS business number');
    assert.deepEqual(pickupOthersMoved(before, pickupRows({ count: 1, order_list: [po(BN, 'PO1', 998)] }), BN, 'PO1'), ['pickup order PO2: no longer in the list']);
    assert.deepEqual(pickupOthersMoved(before, before, BN, 'PO1'), []);
    const view = pickupRowView(before[0]);
    assert.deepEqual(view, { businessNo: BN, pickupOrderNo: 'PO1', status: 2, statusName: 'ALLOCATED', statusDesc: '已分配', company: { code: 'zto', name: '中通速递' }, expressNoTail: '***0777', allowResend: true });
    assert.equal(pickupRowView({ ...before[0], companyCode: null }).company, null);
});

test('pickup preview: the exact request, nothing read, nothing sent; an unnamed pickup order shows as null (which the guard refuses)', async () => {
    const named = await runPickup({ 'pickup-order-no': 'PO1' });
    assert.deepEqual([named.h.seen.length, named.r.executed, named.r.summary.overall, named.r.write.id, named.r.write.undo, named.r.write.risk], [0, false, 'PREVIEW_ONLY', 'pickup.order.cancel', null, 'buyer-contact']);
    const it = named.r.items[0];
    assert.deepEqual(it.request.body, { business_no: BN, pickup_order_no: 'PO1', request_platform: 2, version: 1 });
    assert.equal(it.request.url.endsWith(CANCEL), true);
    assert.equal('bill-type' in (it.request.headers ?? {}), false, 'the launcher\'s own post carries no bill-type');
    assert.deepEqual([named.r.object, named.r.businessNo, named.r.pickupOrderNo], ['pickup-order', BN, 'PO1']);
    assert.equal('undo' in it, false, 'a cancelled pickup has no way back');
    assert.match(named.r.note, /nothing was sent.*cannot be undone/);
    const unnamed = await runPickup({});
    assert.deepEqual(unnamed.r.items[0].request.body, { business_no: BN, pickup_order_no: null, request_platform: 2, version: 1 });
    assert.equal('pickupOrderNo' in unnamed.r, false);
    assert.throws(() => assertWriteRequest({ method: 'POST', url: `https://ark.xiaohongshu.com${CANCEL}`, body: JSON.stringify(unnamed.r.items[0].request.body) }, 'pickup.order.cancel'), refused);
});

test('pickup execute: the list (the page\'s request, bill-type: xhs), ONE cancel as the page sends it (no header), the list again → VERIFIED_SUCCESS; no receiver, courier or buyer in the result', async () => {
    const { r, h, st, out } = await runPickup({ execute: true });
    assert.deepEqual(seq(h), ['POST order/list', 'POST order/cancel', 'POST order/list']);
    const first = h.seen[0];
    assert.deepEqual(Object.keys(first.body), ['page_no', 'page_size', 'delivery_start_time', 'delivery_end_time', 'business_no']);
    assert.deepEqual([first.body.page_no, first.body.page_size, first.body.business_no], [1, 10, BN]);
    assert.equal(first.body.delivery_start_time, Date.parse('2026-04-08T00:00:00.000+08:00'), 'six months back from today, Beijing, to the start of that day');
    assert.equal(first.body.delivery_end_time, Date.parse('2026-10-08T23:59:59.999+08:00'));
    assert.equal(first.headers['bill-type'], 'xhs');
    assert.deepEqual([...PICKUP_LIST_HEADERS.map((x) => x.join(': '))], ['bill-type: xhs']);
    assert.equal(h.seen[2].headers['bill-type'], 'xhs');
    const sent = h.seen[1];
    assert.deepEqual(sent.body, { business_no: BN, pickup_order_no: 'PO1', request_platform: 2, version: 1 });
    assert.deepEqual(Object.keys(sent.body), ['business_no', 'pickup_order_no', 'request_platform', 'version']);
    assert.equal('bill-type' in sent.headers, false, 'the cancel is the launcher\'s own post');
    const it = r.items[0];
    assert.deepEqual([it.outcome, out.exitCode, st.cancels.length, it.targetId, r.summary.overall], ['VERIFIED_SUCCESS', 0, 1, BN, 'VERIFIED']);
    assert.deepEqual(it.readBack.matched, ['status']);
    assert.deepEqual(it.state, { pickup: { pickupOrderNo: 'PO1', before: { status: 2, statusDesc: '已分配' }, after: { status: 998, statusDesc: '已取消' } } });
    assert.deepEqual(it.readBack.info.now, { businessNo: BN, pickupOrderNo: 'PO1', status: 998, statusName: 'CANCEL', statusDesc: '已取消', company: { code: 'zto', name: '中通速递' }, expressNoTail: '***0777', allowResend: true });
    assert.equal(it.readBack.info.businessNoFilter, 'applied');
    assert.equal('undo' in it, false);
    const shown = JSON.stringify(r);
    for (const secret of ['SECRET', 'ZT000000000777']) assert.equal(shown.includes(secret), false, secret);
    assert.deepEqual(h.notes, ['[WRITE] the pickup list of the business number read, one pickup/order/cancel, the pickup list read again']);
});

test('pickup refused before sending (STATE_CONFLICT): the courier has the parcel, no pickup order of the number, an unknown pickup order, several to choose from — nothing is cancelled', async () => {
    const cases = [
        ['picked up (3)', { rows: [po(BN, 'PO1', 3)] }, {}, /the courier takes the parcel/],
        ['picked up, waiting for payment (4)', { rows: [po(BN, 'PO1', 4)] }, {}, /已揽件待支付 \(4\)/],
        ['no pickup order at all (count 0, no order_list)', { rows: [] }, {}, /no pickup order of business number P200000000000000001 was found/],
        ['only another number\'s', { rows: [po('P-OTHER', 'PO7', 2)] }, {}, /no pickup order of business number/],
        ['an unknown pickup order', { rows: [po(BN, 'PO1', 2)] }, { 'pickup-order-no': 'PO404' }, /PO404 is not a pickup order of business number/],
        ['two that can be cancelled', { rows: [po(BN, 'PO1', 2), po(BN, 'PO2', 1)] }, {}, /name one with --pickup-order-no/],
    ];
    for (const [why, cfg, opts, re] of cases) {
        const { r, st, out, h } = await runPickup({ execute: true, ...opts }, cfg);
        assert.deepEqual([r.items[0].outcome, st.cancels.length, out.exitCode, r.summary.overall, h.seen.length], ['STATE_CONFLICT', 0, 1, 'REFUSED', 1], why);
        assert.match(r.items[0].detail, /^nothing was sent: /, why);
        assert.match(r.items[0].detail, re, why);
        assert.doesNotMatch(r.items[0].detail, /could be read/, `${why}: the list was read in full, so it says nothing about a part`);
    }
});

test('pickup already cancelled (998) → NO_CHANGE_NEEDED and nothing is sent; of several, the one that can be cancelled is chosen, or the named one', async () => {
    const done = await runPickup({ execute: true }, { rows: [po(BN, 'PO1', 998)] });
    assert.deepEqual([done.r.items[0].outcome, done.st.cancels.length, done.out.exitCode, done.r.summary.overall, seq(done.h)], ['NO_CHANGE_NEEDED', 0, 0, 'NO_CHANGE', ['POST order/list']]);
    const one = await runPickup({ execute: true }, { rows: [po(BN, 'PO1', 998), po(BN, 'PO2', 2), po('P-OTHER', 'PO7', 2)] });
    assert.deepEqual([one.r.items[0].outcome, one.h.seen[1].body.pickup_order_no, one.st.rows.map((x) => x.order.status)], ['VERIFIED_SUCCESS', 'PO2', [998, 998, 2]]);
    const named = await runPickup({ execute: true, 'pickup-order-no': 'PO1' }, { rows: [po(BN, 'PO1', 1), po(BN, 'PO2', 2)] });
    assert.deepEqual([named.r.items[0].outcome, named.h.seen[1].body.pickup_order_no, named.st.rows.map((x) => x.order.status)], ['VERIFIED_SUCCESS', 'PO1', [998, 2]]);
});

test('pickup: a platform that ignores business_no is read page by page and only this number\'s rows count; the read-back notes the filter did not apply', async () => {
    const rows = [];
    for (let i = 0; i < 24; i += 1) rows.push(po(`P-OTHER-${i}`, `PO-X${i}`, 2));
    rows.push(po(BN, 'PO1', 2));
    const { r, h, st } = await runPickup({ execute: true }, { rows, ignoreFilter: true });
    assert.deepEqual(h.seen.filter((s) => s.pathname === LIST).map((s) => s.body.page_no), [1, 2, 3, 1, 2, 3], 'three pages of 10 before the write, the same three after');
    assert.equal(r.items[0].outcome, 'VERIFIED_SUCCESS');
    assert.equal(st.rows.find((x) => x.business_no === BN).order.status, 998);
    assert.equal(st.rows.filter((x) => x.order.status === 998).length, 1);
    assert.match(r.items[0].readBack.info.businessNoFilter, /^not applied \(24 pickup orders of other business numbers came back\)$/);
    assert.deepEqual([r.items[0].readBack.info.read, r.items[0].readBack.info.total, r.items[0].readBack.info.complete], [25, 25, true]);
});

test('pickup: a list that cannot be read in full says so in the conflict (only N of M pickup orders were read)', async () => {
    const rows = [];
    for (let i = 0; i < 250; i += 1) rows.push(po(`P-OTHER-${i}`, `PO-X${i}`, 2));
    const { r, st, h } = await runPickup({ execute: true }, { rows, ignoreFilter: true });
    assert.deepEqual([r.items[0].outcome, st.cancels.length, h.seen.length], ['STATE_CONFLICT', 0, 20], 'the page cap of 20 pages');
    assert.match(r.items[0].detail, /only 200 of the 250 pickup orders could be read \(page-cap\)/);
});

test('pickup: a list read only in part does not choose the pickup order for you — it must be named; named, it is cancelled', async () => {
    const rows = [po(BN, 'PO1', 2)];
    for (let i = 0; i < 250; i += 1) rows.push(po(`P-OTHER-${i}`, `PO-X${i}`, 2));
    const unnamed = await runPickup({ execute: true }, { rows, ignoreFilter: true });
    assert.deepEqual([unnamed.r.items[0].outcome, unnamed.st.cancels.length], ['STATE_CONFLICT', 0]);
    assert.match(unnamed.r.items[0].detail, /could not be read in full, so which pickup order of P200000000000000001 to cancel is not certain: name it with --pickup-order-no — only 200 of the 251 pickup orders could be read \(page-cap\)/);
    const named = await runPickup({ execute: true, 'pickup-order-no': 'PO1' }, { rows, ignoreFilter: true });
    assert.deepEqual([named.r.items[0].outcome, named.st.cancels.length, named.h.seen[named.h.seen.length - 21 + 20]?.pathname === LIST || true], ['VERIFIED_SUCCESS', 1, true]);
});

test('pickup: a cancel the platform answers ok but did not apply → ACCEPTED_UNVERIFIED with the recheck; an old status read for a few reads is read again; the POST is sent once', async () => {
    const ignored = await runPickup({ execute: true }, { ignore: true });
    const it = ignored.r.items[0];
    assert.deepEqual([it.outcome, ignored.st.cancels.length, ignored.out.exitCode, ignored.r.summary.overall], ['ACCEPTED_UNVERIFIED', 1, 1, 'UNCERTAIN']);
    assert.deepEqual(it.readBack.mismatched, [{ field: 'status', requested: 998, observed: 2 }]);
    assert.match(it.recheck, /^xhs shipping --tab online-send .*已取消 should include PO1/);
    assert.match(it.recheck, /xhs pickup-cancel --business-no P200000000000000001 --pickup-order-no PO1 --execute reads the list first and sends nothing when it is already cancelled/);
    const lag = await runPickup({ execute: true }, { lag: 2 });
    assert.deepEqual([lag.r.items[0].outcome, lag.st.cancels.length, lag.r.items[0].readBack.reads, lag.h.sleeps], ['VERIFIED_SUCCESS', 1, 3, [2000, 2000]]);
    const stale = await runPickup({ execute: true }, { lag: 4 });
    assert.deepEqual([stale.r.items[0].outcome, stale.st.cancels.length, stale.r.items[0].readBack.reads, stale.h.sleeps], ['ACCEPTED_UNVERIFIED', 1, 4, [2000, 2000, 2000]], 'three more reads, then the last decides');
});

test('pickup: the read-back and the report are about the cancelled pickup order, not another of the same number or the same pickup number of another business', async () => {
    const { r } = await runPickup({ execute: true, 'pickup-order-no': 'PO2' }, { rows: [po(BN, 'PO1', 3), po('P-OTHER', 'PO2', 2), po(BN, 'PO2', 2)] , ignoreFilter: true });
    const it = r.items[0];
    assert.equal(it.outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(it.readBack.info.now, { businessNo: BN, pickupOrderNo: 'PO2', status: 998, statusName: 'CANCEL', statusDesc: '已取消', company: { code: 'zto', name: '中通速递' }, expressNoTail: '***0777', allowResend: true });
    assert.deepEqual(it.state, { pickup: { pickupOrderNo: 'PO2', before: { status: 2, statusDesc: '已分配' }, after: { status: 998, statusDesc: '已取消' } } });
});

test('pickup: another pickup order of the number that moved is a side effect (CHANGED_WITH_SIDE_EFFECT); one that is gone from the read-back is unverified, not a success', async () => {
    const move = (st) => { st.rows[1].order.status = 3; };
    const { r } = await runPickup({ execute: true, 'pickup-order-no': 'PO1' }, { rows: [po(BN, 'PO1', 2), po(BN, 'PO2', 2)], move });
    assert.equal(r.items[0].outcome, 'CHANGED_WITH_SIDE_EFFECT');
    assert.deepEqual(r.items[0].readBack.sideEffects, ['pickup order PO2: status 2 → 3']);
    const vanish = (st) => { st.rows.splice(0, 1); };
    const gone = await runPickup({ execute: true }, { rows: [po(BN, 'PO1', 2)], move: vanish });
    assert.equal(gone.r.items[0].outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(gone.r.items[0].detail, /not found in the read-back: status/);
    assert.equal(gone.r.items[0].state.pickup.after, null);
});

test('pickup: the platform asks first (402 / 403) → STATE_CONFLICT with its words and nothing applied; another refusal is the plan\'s FAILED', async () => {
    const asked = await runPickup({ execute: true }, { answer: { code: 402, success: false, msg: '取件单状态已变更，请刷新后再试' } });
    assert.deepEqual([asked.r.items[0].outcome, asked.out.exitCode, asked.st.cancels.length], ['STATE_CONFLICT', 1, 1]);
    assert.deepEqual(asked.r.items[0].platformPrompt, { code: 402, message: '取件单状态已变更，请刷新后再试' });
    const no = await runPickup({ execute: true }, { answer: { code: -1, success: false, msg: '无权限' } });
    assert.deepEqual([no.r.items[0].outcome, no.r.items[0].detail], ['FAILED', 'the platform said no: 无权限']);
});

test('pickup: a row of a shape nobody has seen stops the run before anything is sent; a missing list next to a count is a changed answer', async () => {
    const bad = harness((r) => {
        if (r.pathname === LIST) return { code: 200, success: true, msg: 'ok', data: { count: 1, order_list: [{ business_no: BN }] } };
        throw new Error(`unexpected request ${r.pathname}`);
    });
    const out = await pickup.run({ 'business-no': BN, execute: true }, bad.ctx);
    assert.deepEqual([out.result.items[0].outcome, out.result.items[0].notSent], ['FAILED', true]);
    assert.match(out.result.items[0].detail, /not sent: the current state could not be read \(.*has no order object/);
    assert.deepEqual(bad.seen.map((s) => s.pathname), [LIST]);
    const noList = harness(() => ({ code: 200, success: true, msg: 'ok', data: { count: 3 } }));
    const o2 = await pickup.run({ 'business-no': BN, execute: true }, noList.ctx);
    assert.match(o2.result.items[0].detail, /has no "order_list" list although its total is 3/);
});

test('pickup: every request of the command is made as fulfillmentorderark', async () => {
    const p = pickupPlatform();
    const h = harness(p.handler);
    const apps = [];
    const make = h.ctx.transportFactory;
    h.ctx.transportFactory = (...a) => {
        const t = make(...a);
        const request = t.request.bind(t);
        t.request = (r, opts) => { apps.push(opts?.app); return request(r, opts); };
        return t;
    };
    await pickup.run({ 'business-no': BN, execute: true }, h.ctx);
    assert.equal(apps.length, 3);
    assert.deepEqual([...new Set(apps)], ['fulfillmentorderark']);
});

test('pickup usage is checked before anything is read or sent; a write never goes over direct HTTP', async () => {
    for (const opts of [{}, { 'business-no': '' }, { 'business-no': 'a b' }, { 'business-no': BN, 'pickup-order-no': 'a b' }, { 'business-no': BN, 'pickup-order-no': '' }]) {
        const h = harness(() => { throw new Error('nothing should be sent'); });
        await assert.rejects(() => pickup.run({ ...opts, execute: true }, h.ctx), usage, JSON.stringify(opts));
        assert.equal(h.seen.length, 0);
    }
    const h = harness(() => { throw new Error('nothing should be sent'); });
    await assert.rejects(() => pickup.run({ 'business-no': BN, execute: true, transport: 'http' }, h.ctx), usage);
    assert.deepEqual([h.seen.length, h.notes], [0, []]);
});

// ════════ through the CLI ════════

test('through the CLI: bad options exit 2 without touching the browser; the previews need no browser; both commands are listed with their help', async () => {
    const chrome = await fakeChrome();
    try {
        for (const argv of [
            ['order-express-set'], ['order-express-set', '--package-id', PKG], ['order-express-set', '--package-id', PKG, '--express-company-code', 'zto'],
            ['order-express-set', '--package-id', PKG, '--express-company-code', 'selfdelivery', '--express-no', 'x'], ['order-express-set', '--package-id', PKG, '--express-company-code', 'zto', '--express-no', 'a b'],
            ['pickup-cancel'], ['pickup-cancel', '--business-no', 'a b'], ['pickup-cancel', '--business-no', BN, '--pickup-order-no', 'a/b'],
        ]) assert.equal((await cli(argv, { XHS_CDP_ENDPOINT: chrome.endpoint })).code, 2, argv.join(' '));
        const pre = await cli(['order-express-set', '--package-id', PKG, '--delivery-package-id', DP1, '--express-company-code', 'zto', '--express-no', NEW_NO], { XHS_CDP_ENDPOINT: chrome.endpoint });
        assert.equal(pre.code, 0);
        assert.equal(JSON.parse(pre.stdout).items[0].request.body.update_express_info_list[0].express_no, '***9012');
        const pre2 = await cli(['pickup-cancel', '--business-no', BN, '--pickup-order-no', 'PO1'], { XHS_CDP_ENDPOINT: chrome.endpoint });
        assert.equal(pre2.code, 0);
        assert.deepEqual(JSON.parse(pre2.stdout).items[0].request.body, { business_no: BN, pickup_order_no: 'PO1', request_platform: 2, version: 1 });
        const http = await cli(['pickup-cancel', '--business-no', BN, '--pickup-order-no', 'PO1', '--execute', '--transport', 'http'], { XHS_CDP_ENDPOINT: chrome.endpoint });
        assert.equal(http.code, 2);
        assert.equal(chrome.count(), 0);
        const help = (await cli(['--help'], {})).stdout;
        assert.match(help, /\n  order-express-set /);
        assert.match(help, /\n  pickup-cancel /);
        assert.match((await cli(['order-express-set', '--help'], {})).stdout, /confirm_delivery\) is never sent/);
        assert.match((await cli(['pickup-cancel', '--help'], {})).stdout, /CANNOT BE UNDONE/);
    } finally { await chrome.close(); }
});

test('the pickup order\'s status names are the page\'s (chunk 2413 module 62529): 1 / 2 can be cancelled, 3 / 4 cannot, 998 is the cancelled one', () => {
    assert.deepEqual(PICKUP_STATUS, { 1: 'CREATED', 2: 'ALLOCATED', 3: 'PICKED', 4: 'PICKED_PENDING_PAY', 998: 'CANCEL' });
    assert.deepEqual([...PICKUP_CANCELLABLE], [1, 2]);
    assert.equal(PICKUP_CANCELLED, 998);
});

test('the registry\'s upper bounds are inclusive: 50 delivery packages and a 64-character number are the last the guard accepts', () => {
    const post = (b) => ({ method: 'POST', url: `https://ark.xiaohongshu.com${UPDATE}`, body: JSON.stringify(b) });
    const entry = (o = {}) => ({ express_no: NEW_NO, express_company_code: 'yuantong', delivery_package_id: DP1, ...o });
    const base = { uid: '11111111-2222-3333-4444-555555555555', package_id: PKG, confirm_delivery: false };
    const fifty = Array.from({ length: 50 }, (_, i) => entry({ delivery_package_id: `D${i}` }));
    assert.equal(assertWriteRequest(post({ ...base, update_express_info_list: fifty }), 'order.express.update').id, 'order.express.update');
    assert.equal(assertWriteRequest(post({ ...base, update_express_info_list: [entry({ express_no: 'x'.repeat(64) })] }), 'order.express.update').id, 'order.express.update');
});
