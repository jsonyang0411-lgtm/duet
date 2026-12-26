// `order-ship` (the 订单管理 row's 「发货」 drawer: 自己联系物流 — one waybill, several (拆包), 无物流发货) against a simulated platform. Asserted: the page's two bodies (snake_case, the
// un-shipped delivery package's id, delivery_group false, the plan id only when the order has one, the key order), which of the two the order decides, the headers (the orders wrapper's
// `bill-type: xhs` on the writes and the three small reads, none on the detail and the carrier list), the page's own gates applied to what is read before anything is sent, the pending
// 未发货仅退款 gate, what is read before and after, that the page's continue flags are never sent (402 / 403 / -22 are FAILED with the platform's words, once), that waybill numbers are
// masked and the buyer never appears, and every outcome that is not clean.
// The shapes come from the real read-only answers of 2026-10-13 (test/fixtures/order-ship-*.json); a pending-application ROW is the page code's — the account has none.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
    AFTER_SALE_BLOCKS, CONTENT_MAX_CHARS, EXPRESS_NO_MAX_CHARS, MAX_SKUS, MAX_WAYBILLS, NO_LOGISTICS_CODE, OVERSEAS_TYPES, PROMPT_CODES, SHIP_PATHS, WRAPPER_HEADERS, carriersBody, checkShipCompany,
    checkShipContent, checkShipNumber, checkSkuIdList, describeStatus, detailBody, expectedOrderStatus, explainPrompt, failureOfData, judgeShip, wantedForm, maskNumbers, maskShipRequest, observedShipped, othersMoved, parseSplit,
    readDefaultTab, readDeliveries, readHitGray, readOrderFacts, readOrderHead, readShipWant, readUnshipped, requestedShipped, routeBody, shippedPackageIds, skuFacts,
    undoHint, unknownCarrier, unshippedBody, wireUnpackBody, wireWholeBody,
} from '../src/ark/order-ship.mjs';
import { numberDigest } from '../src/ark/express-write.mjs';
import { RISK, assertWriteRequest, writeEntry } from '../src/write-guard.mjs';
import { isReadRequest } from '../src/read-guard.mjs';
import { profileForPath } from '../src/sign.mjs';
import { HttpTransport } from '../src/http.mjs';
import * as ship from '../src/commands/order-ship.mjs';
import { cli, fakeChrome } from './support/cli.mjs';
import { NOW, harness, mismatch, ok, session, usage } from './support/http-harness.mjs';

const fixture = (name) => JSON.parse(fs.readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));
const PKG = 'P100000000000000001';
const [A1, A2, A3, A4] = ['SKU00000000000000000A1', 'SKU00000000000000000A2', 'SKU00000000000000000A3', 'SKU00000000000000000A4'];
const NEW_NO = 'YT123456789012';
const NO1 = 'ZT000000000001';
const NO2 = 'ZT000000000002';
const CONTENT = 'CODE-XHS-TEST-0001 请于三日内兑换';
const DETAIL = '/api/edith/fulfillment/order/detail';
const COMPANIES = '/api/edith/package/logistics/companies';
const WHOLE = '/api/edith/fulfillment/order_delivering_api';
const UNPACK = '/api/edith/fulfillment/order_unpack_delivering_api';
const UNSHIPPED = '/api/edith/after-sales/get_unshipped_aftersale/v1';
const GRAY = '/api/edith/fulfillment/delivery/revamp/gray';
const ROUTE = '/api/edith/fulfillment/delivery/tab/route';
const refused = (e) => e.code === 'WRITE_GUARD' && e.requestNotSent === true;
const CARRIERS = [{ code: 'zto', name: '中通速递' }, { code: 'yuantong', name: '圆通速递' }, { code: '小飞侠速递', name: '小飞侠速递' }];
const PROMPT_402 = '你输入的快递单号或快递公司可能有误，若继续发货，可能无法获取轨迹信息';
const SECRETS = ['SECRET-BUYER', 'SECRET-PHONE', 'SECRET-ADDRESS', 'SECRET-NICK', 'SECRET-USER', 'SECRET-SELLER', 'SECRET-TITLE', 'SECRET-SPEC'];

// ════════ the simulated platform ════════

const skuRow = (id, o = {}) => ({
    sku_id: id, sku_name: 'SECRET-TITLE', display_name: 'SECRET-TITLE', sku_specification: 'SECRET-SPEC', shipped: false, can_ship: true, electronic_pick_status: 0,
    support_no_logistics_delivery: false, after_sale_status: 1, after_sale_status_desc: '无售后', ...o,
});

/**
 * The order as `order/detail` answers it: the SKUs that are not shipped in ONE un-shipped delivery package (its id is the order's own, as seen live), the shipped ones in a delivery
 * package per waybill. `items` is [{ id, shipped, company, no }]; `over` the per-SKU fields of the un-shipped ones; `head` fields over the order.
 */
function detailOf(items, { status = 4, head = {}, over = {}, top = {} } = {}) {
    const asSku = (it) => skuRow(it.id, it.shipped
        ? { shipped: true, can_ship: false, express_company_code: it.company, express_no: it.no, ...(over[it.id] ?? {}) }
        : { ...(over[it.id] ?? {}) });
    const open = items.filter((i) => !i.shipped);
    const groups = new Map();
    for (const i of items.filter((x) => x.shipped)) groups.set(`${i.company}|${i.no}`, [...(groups.get(`${i.company}|${i.no}`) ?? []), i]);
    const dps = [];
    if (open.length) dps.push({ delivery_package_id: PKG, package_id: PKG, status: 4, status_desc: '待配货', skus: open.map(asSku) });
    [...groups.values()].forEach((g, n) => dps.push({
        delivery_package_id: `D${n + 1}00000000000000001`, package_id: PKG, status: 6, status_desc: '已发货未签收', express_company_code: g[0].company, express_company_name: '中通速递',
        express_no: g[0].no, skus: g.map(asSku),
    }));
    return {
        package_id: PKG, status, status_desc: { 4: '待配货', 5: '待配货', 55: '部分发货', 6: '已发货未签收' }[status] ?? '其他', logistics: 'auto', logistics_type: 7, send_from: '001', plan_info_id: 'PLAN-1',
        order_tag_list: ['TAG_ONE'], order_tag_info_list: [], skus: items.map(asSku), delivery_packages: dps,
        user_info: { name: 'SECRET-BUYER', phone: 'SECRET-PHONE', address: 'SECRET-ADDRESS', nick_name: 'SECRET-NICK' }, user_id: 'SECRET-USER', seller_id: 'SECRET-SELLER', ...head, ...top,
    };
}

/**
 * The platform: the detail, the carrier list, the pending applications, the two route reads and the two writes. `skus` are the order's SKUs (all un-shipped unless `shipped` says
 * otherwise: [{ id, company, no }]). A write ships what it names unless `ignore`; the order's status then becomes 6 (all shipped) or 55. `lag` shows the old state for that many
 * reads after the write; `answer` replaces the write's answer; `move` changes another SKU unasked; `vanish` makes the order disappear after the write.
 */
function shipPlatform({
    skus = [A1], shipped = [], status = 4, head = {}, over = {}, carriers = CARRIERS, pending = [], gray = true, routeAnswer, ignore = false, answer, data, lag = 0, move, vanish = false,
    notFound = false, otherPackage, statusAfter, keepPending = false, unshippedAnswer, companiesAnswer, detailAnswer,
} = {}) {
    const st = {
        items: skus.map((id) => {
            const s = shipped.find((x) => x.id === id);
            return s ? { id, shipped: true, company: s.company, no: s.no } : { id, shipped: false };
        }),
        pending: [...pending], writes: [], reads: [], stale: 0, old: null, gone: false, status,
    };
    const handler = (r) => {
        st.reads.push(r.pathname);
        if (r.pathname === DETAIL) {
            st.detailBodies = [...(st.detailBodies ?? []), r.body];
            if (detailAnswer && st.writes.length) return detailAnswer;
            if (notFound || st.gone) return ok({ fulfillment_package: null });
            const showing = st.stale > 0 ? st.old : { items: st.items, status: st.status };
            if (st.stale > 0) st.stale -= 1;
            return ok({ fulfillment_package: { ...detailOf(showing.items, { status: showing.status, head, over }), ...(otherPackage ? { package_id: otherPackage } : {}) } });
        }
        if (r.pathname === COMPANIES) { st.companiesBody = r.body; return companiesAnswer ?? ok(carriers); }
        if (r.pathname === UNSHIPPED) { st.unshippedBodies = [...(st.unshippedBodies ?? []), r.body]; return unshippedAnswer ?? ok({ after_sales: st.pending }); }
        if (r.pathname === GRAY) return gray === 'fail' ? { code: -1, success: false, msg: 'gray down' } : ok({ hit_gray: gray });
        if (r.pathname === ROUTE) { st.routeBody = r.body; return routeAnswer ?? ok({ default_tab: 'ONLINE_ORDER' }); }
        if (r.pathname === WHOLE || r.pathname === UNPACK) {
            st.writes.push({ pathname: r.pathname, body: r.body, rawBody: r.rawBody, headers: r.headers });
            if (answer) return answer;
            if (!ignore) {
                st.old = { items: st.items.map((i) => ({ ...i })), status: st.status };
                st.stale = lag;
                const apply = (id, company, no) => { const it = st.items.find((x) => x.id === id); if (it && !it.shipped) { it.shipped = true; it.company = company; it.no = no; } };
                if (r.pathname === WHOLE) for (const it of st.items.filter((x) => !x.shipped)) apply(it.id, r.body.express_company_code, r.body.express_no);
                else for (const e of r.body.unpack_infos) for (const id of e.sku_id_list) apply(id, e.express_company_code, e.express_no);
                st.status = statusAfter ?? (st.items.every((x) => x.shipped) ? 6 : 55);
                if (!keepPending) st.pending = [];
                if (move) move(st);
                if (vanish) st.gone = true;
            }
            return ok(data === undefined ? {} : data);
        }
        throw new Error(`unexpected request ${r.method} ${r.pathname}`);
    };
    return { st, handler };
}

const run = async (opts, cfg) => {
    const p = shipPlatform(cfg);
    const h = harness(p.handler);
    const out = await ship.run({ 'package-id': PKG, 'express-company-code': 'yuantong', 'express-no': NEW_NO, ...opts }, h.ctx);
    return { out, r: out.result, it: out.result.items[0], h, st: p.st };
};
const seq = (h) => h.seen.map((s) => `${s.method} ${s.pathname.replace('/api/edith/', '')}`);
const WRITE_WHOLE = 'POST fulfillment/order_delivering_api';
const WRITE_UNPACK = 'POST fulfillment/order_unpack_delivering_api';
const DETAIL_SEQ = 'POST fulfillment/order/detail';
const READS = [DETAIL_SEQ, 'POST after-sales/get_unshipped_aftersale/v1', 'POST package/logistics/companies', 'POST fulfillment/delivery/revamp/gray', 'POST fulfillment/delivery/tab/route'];

// the want of the usual cases, as the options say it
const one = (o = {}) => readShipWant({ companyCode: 'yuantong', expressNo: NEW_NO, ...o });
const judge = (items, want = one(), o = {}) => judgeShip({ pkg: detailOf(items, o), packageId: PKG, want });
const open = (...ids) => ids.map((id) => ({ id, shipped: false }));

// ════════ the pure parts: what the caller gives ════════

test('the caller\'s fields: a carrier code as the platform spells it (letters of any script; never selfdelivery), a waybill number without spaces, the 无物流发货 content as typed', () => {
    assert.equal(checkShipCompany('zto'), 'zto');
    assert.equal(checkShipCompany('小飞侠速递'), '小飞侠速递', 'the platform\'s own list has codes in Chinese');
    assert.equal(checkShipCompany('XD'), 'XD');
    assert.equal(checkShipCompany('a-b_1'), 'a-b_1');
    for (const bad of [undefined, '', 'a b', 'zto#1', 'zto/1', 'x'.repeat(41), 5, 'selfdelivery']) assert.throws(() => checkShipCompany(bad), usage, String(bad));
    assert.match(String((() => { try { checkShipCompany('selfdelivery'); } catch (e) { return e.message; } return ''; })()), /--no-logistics --content/);
    assert.match(String((() => { try { checkShipCompany('', '--split #2 carrier'); } catch (e) { return e.message; } return ''; })()), /--split #2 carrier is required/);
    assert.equal(checkShipNumber(NEW_NO), NEW_NO);
    assert.equal(checkShipNumber('x'.repeat(EXPRESS_NO_MAX_CHARS)).length, EXPRESS_NO_MAX_CHARS);
    assert.equal([...checkShipNumber('😀'.repeat(EXPRESS_NO_MAX_CHARS))].length, EXPRESS_NO_MAX_CHARS, 'the limit counts characters, not UTF-16 units');
    for (const bad of [undefined, '', ' ', 'a b', 'a\tb', ' a', 'a ', 'x'.repeat(EXPRESS_NO_MAX_CHARS + 1), '😀'.repeat(EXPRESS_NO_MAX_CHARS + 1), 7]) assert.throws(() => checkShipNumber(bad), usage, String(bad)?.slice(0, 6));
    assert.equal(checkShipContent(CONTENT), CONTENT);
    assert.equal(checkShipContent('  with spaces  '), '  with spaces  ', 'the content is not trimmed');
    assert.equal(checkShipContent('x'.repeat(CONTENT_MAX_CHARS)).length, CONTENT_MAX_CHARS);
    assert.equal([...checkShipContent('码'.repeat(CONTENT_MAX_CHARS))].length, CONTENT_MAX_CHARS);
    for (const bad of [undefined, '', '   ', '\n', 'x'.repeat(CONTENT_MAX_CHARS + 1), '码'.repeat(CONTENT_MAX_CHARS + 1), 5]) assert.throws(() => checkShipContent(bad), usage, String(bad)?.slice(0, 6));
    assert.equal(CONTENT_MAX_CHARS, 200);
});

test('checkSkuIdList: ids as the platform spells them, each once, at least one', () => {
    assert.deepEqual(checkSkuIdList([A1, A2]), [A1, A2]);
    for (const bad of [undefined, [], 'a', [A1, A1], [A1, ''], [A1, 'a b'], [A1, 'a/b'], [A1, 5], Array.from({ length: 201 }, (_, i) => `S${i}`)]) assert.throws(() => checkSkuIdList(bad), usage, JSON.stringify(bad)?.slice(0, 30));
    assert.equal(checkSkuIdList(Array.from({ length: 200 }, (_, i) => `S${i}`)).length, 200);
    assert.equal(MAX_SKUS, 200, 'the sanity bound the guard holds as well');
    assert.match(String((() => { try { checkSkuIdList([A1, A1], '--skus'); } catch (e) { return e.message; } return ''; })()), /--skus lists the SKU SKU00000000000000000A1 twice/);
});

test('parseSplit: <carrier>/<number>:<sku>,<sku> — the carrier before the first "/", the SKUs after the last ":", the number between (so it may hold ":" and "/"); each SKU and each waybill once', () => {
    assert.deepEqual(parseSplit([`zto/${NO1}:${A1},${A2}`, `yuantong/${NEW_NO}:${A3}`]), [
        { companyCode: 'zto', expressNo: NO1, noLogistics: false, skuIds: [A1, A2] },
        { companyCode: 'yuantong', expressNo: NEW_NO, noLogistics: false, skuIds: [A3] },
    ]);
    assert.deepEqual(parseSplit([`小飞侠速递/AB:C/D,E:${A1}`])[0], { companyCode: '小飞侠速递', expressNo: 'AB:C/D,E', noLogistics: false, skuIds: [A1] }, 'a number with ":" "/" and "," in it');
    assert.deepEqual(parseSplit([`zto/${NO1}: ${A1} , ${A2} `])[0].skuIds, [A1, A2], 'spaces around the SKU ids');
    for (const [why, bad] of [
        ['no value', undefined], ['empty list', []], ['no slash', [`zto${NO1}:${A1}`]], ['no colon', [`zto/${NO1}`]], ['a leading slash', [`/${NO1}:${A1}`]], ['no number', [`zto/:${A1}`]],
        ['a trailing colon', [`zto/${NO1}:`]], ['an empty SKU', [`zto/${NO1}:${A1},`]], ['a carrier of spaces', [`z t/${NO1}:${A1}`]], ['selfdelivery', [`selfdelivery/${NO1}:${A1}`]],
        ['a number with a space', [`zto/N O:${A1}`]], ['a SKU on two waybills', [`zto/${NO1}:${A1}`, `yuantong/${NO2}:${A1}`]], ['a SKU twice on one', [`zto/${NO1}:${A1},${A1}`]],
        ['the same waybill twice', [`zto/${NO1}:${A1}`, `zto/${NO1}:${A2}`]],
        ['too many waybills', Array.from({ length: 51 }, (_, i) => `zto/N${i}:S${i}`)],
    ]) assert.throws(() => parseSplit(bad), usage, why);
    assert.equal(parseSplit(Array.from({ length: 50 }, (_, i) => `zto/N${i}:S${i}`)).length, 50);
    assert.equal(MAX_WAYBILLS, 50);
    assert.match(String((() => { try { parseSplit([`zto/${NO1}:${A1}`, 'nonsense']); } catch (e) { return e.message; } return ''; })()), /--split #2 is not <carrier>/);
    // the same number under another carrier is another waybill
    assert.equal(parseSplit([`zto/${NO1}:${A1}`, `yuantong/${NO1}:${A2}`]).length, 2);
    // the shortest waybill the syntax allows: a one-character number and a one-character SKU
    assert.deepEqual(parseSplit(['z/N:S']), [{ companyCode: 'z', expressNo: 'N', noLogistics: false, skuIds: ['S'] }]);
    const why = (v) => { try { parseSplit([v]); } catch (e) { return e.message; } return ''; };
    assert.match(why(`zto/${NO1}:`), /--split #1 is not <carrier>/, 'a trailing colon is the syntax, not a missing SKU');
    assert.match(why('zto/:S'), /--split #1 is not <carrier>/, 'no number');
    assert.match(why('zto:S'), /--split #1 is not <carrier>/);
    assert.match(why(`zto/${NO1},${A1}`), /--split #1 is not <carrier>/);
});

test('readShipWant: exactly one way to say it — one waybill (all SKUs or --skus), 无物流发货 (content, --skus), or --split; --skus never beside --split', () => {
    assert.deepEqual(readShipWant({ companyCode: 'zto', expressNo: NO1 }), { form: 'logistics', mode: 'single', waybills: [{ companyCode: 'zto', expressNo: NO1, noLogistics: false, skuIds: null }] });
    assert.deepEqual(readShipWant({ companyCode: 'zto', expressNo: NO1, skus: [A1, A2] }).waybills[0].skuIds, [A1, A2]);
    assert.deepEqual(readShipWant({ noLogistics: true, content: CONTENT }), { form: 'no-logistics', mode: 'single', waybills: [{ companyCode: NO_LOGISTICS_CODE, expressNo: CONTENT, noLogistics: true, skuIds: null }] });
    assert.deepEqual(readShipWant({ noLogistics: true, content: CONTENT, skus: [A2] }).waybills[0].skuIds, [A2]);
    const split = readShipWant({ split: [`zto/${NO1}:${A1}`, `yuantong/${NO2}:${A2}`] });
    assert.deepEqual([split.form, split.mode, split.waybills.length], ['logistics', 'split', 2]);
    for (const [why, bad] of [
        ['nothing', {}], ['a carrier without a number', { companyCode: 'zto' }], ['a number without a carrier', { expressNo: NO1 }], ['--no-logistics without content', { noLogistics: true }],
        ['content without --no-logistics', { content: CONTENT }], ['no-logistics with a carrier', { noLogistics: true, content: CONTENT, companyCode: 'zto', expressNo: NO1 }],
        ['no-logistics with a number only', { noLogistics: true, content: CONTENT, expressNo: NO1 }],
        ['split with a waybill', { split: [`zto/${NO1}:${A1}`], companyCode: 'zto', expressNo: NO1 }], ['split with --no-logistics', { split: [`zto/${NO1}:${A1}`], noLogistics: true, content: CONTENT }],
        ['split with --skus', { split: [`zto/${NO1}:${A1}`], skus: [A1] }], ['an empty --skus', { companyCode: 'zto', expressNo: NO1, skus: [] }],
        ['selfdelivery as a carrier', { companyCode: 'selfdelivery', expressNo: NO1 }], ['blank content', { noLogistics: true, content: '  ' }],
    ]) assert.throws(() => readShipWant(bad), usage, why);
});

test('the requests are the page\'s: the detail with its flag, the carrier list, the pending applications, the route; 整单 and 拆包 in the page\'s key order, the plan id only when the order has one', () => {
    assert.equal(JSON.stringify(detailBody(PKG)), `{"package_id":"${PKG}","need_sku_electronic_pick_status":true}`);
    assert.throws(() => detailBody('a b'), usage);
    assert.equal(JSON.stringify(carriersBody({ sendFrom: '001', packageId: PKG, planInfoId: 'PLAN-1' })), `{"send_from":"001","package_id_list":["${PKG}"],"plan_info_id":"PLAN-1"}`);
    assert.equal(JSON.stringify(carriersBody({ sendFrom: '001', packageId: PKG, planInfoId: null })), `{"send_from":"001","package_id_list":["${PKG}"]}`);
    assert.equal(JSON.stringify(carriersBody({ sendFrom: null, packageId: PKG, planInfoId: '' })), `{"package_id_list":["${PKG}"]}`);
    assert.equal(JSON.stringify(carriersBody({ sendFrom: '', packageId: PKG, planInfoId: undefined })), `{"send_from":"","package_id_list":["${PKG}"]}`, 'an empty send_from is sent as the page would');
    assert.equal(JSON.stringify(unshippedBody(PKG)), `{"package_id":"${PKG}","after_sale_types":[4,5],"after_sale_status_list":[0,1]}`);
    assert.equal(JSON.stringify(routeBody(PKG)), `{"order_id":"${PKG}"}`);
    assert.equal(JSON.stringify(wireWholeBody({ deliveryPackageId: PKG, packageId: PKG, companyCode: 'zto', expressNo: NO1, planInfoId: 'PLAN-1' })),
        `{"delivery_package_id":"${PKG}","package_id":"${PKG}","delivery_group":false,"express_company_code":"zto","express_no":"${NO1}","plan_info_id":"PLAN-1"}`);
    assert.equal(JSON.stringify(wireWholeBody({ deliveryPackageId: PKG, packageId: PKG, companyCode: 'zto', expressNo: NO1, planInfoId: null })),
        `{"delivery_package_id":"${PKG}","package_id":"${PKG}","delivery_group":false,"express_company_code":"zto","express_no":"${NO1}"}`);
    assert.equal(JSON.stringify(wireWholeBody({ deliveryPackageId: null, packageId: PKG, companyCode: 'zto', expressNo: NO1, planInfoId: '' })).includes('plan_info_id'), false);
    const waybills = [{ companyCode: 'zto', expressNo: NO1, skuIds: [A1, A2] }, { companyCode: 'yuantong', expressNo: NO2, skuIds: [A3] }];
    assert.equal(JSON.stringify(wireUnpackBody({ deliveryPackageId: PKG, packageId: PKG, waybills, planInfoId: 'PLAN-1' })),
        `{"delivery_package_id":"${PKG}","package_id":"${PKG}","unpack_infos":[{"express_company_code":"zto","express_no":"${NO1}","sku_id_list":["${A1}","${A2}"]},{"express_company_code":"yuantong","express_no":"${NO2}","sku_id_list":["${A3}"]}],"delivery_group":false,"plan_info_id":"PLAN-1"}`);
    assert.equal(JSON.stringify(wireUnpackBody({ deliveryPackageId: PKG, packageId: PKG, waybills, planInfoId: null })).includes('plan_info_id'), false);
    assert.deepEqual(WRAPPER_HEADERS, [['bill-type', 'xhs']]);
    assert.deepEqual(Object.values(SHIP_PATHS), [
        'edith:/fulfillment/order_delivering_api', 'edith:/fulfillment/order_unpack_delivering_api', 'edith:/after-sales/get_unshipped_aftersale/v1',
        'edith:/fulfillment/delivery/revamp/gray', 'edith:/fulfillment/delivery/tab/route', 'edith:/package/logistics/companies',
    ]);
});

// ════════ what the order detail says ════════

test('the real shape (a de-identified fixture of the account\'s 待发货 order) parses: the head, the un-shipped delivery package and its SKUs with the flags a judgement stands on; the buyer is not read', () => {
    const pkg = fixture('order-ship-order-detail.json').data.fulfillment_package;
    assert.deepEqual(readOrderHead(pkg, PKG), { packageId: PKG, status: 4, statusDesc: '待配货' });
    const facts = readOrderFacts(pkg, PKG);
    assert.deepEqual([facts.logistics, facts.logisticsType, facts.sendFrom, facts.planInfoId, facts.qic, facts.showCodes], ['auto', 7, '001', 'PLAN000000000000000000A1', false, null]);
    assert.deepEqual([facts.tags, facts.tagInfoCodes, facts.skuIds], [['TAG_ONE', 'TAG_TWO'], [], ['SKU00000000000000000A1', 'SKU00000000000000000A2']]);
    assert.equal(facts.deliveries.length, 1);
    const [d] = facts.deliveries;
    assert.deepEqual([d.id, d.status, d.statusDesc, d.companyCode, d.expressNo, d.skus.length], [PKG, 4, '待配货', null, null, 2]);
    assert.deepEqual(d.skus[0], {
        skuId: A1, shipped: false, canShip: true, afterSaleStatus: 1, electronicPickStatus: 0, supportNoLogistics: false, cannotShipReason: null, companyCode: null, expressNo: null,
    });
    assert.equal(JSON.stringify(facts).includes('SECRET'), false);
    const j = judgeShip({ pkg, packageId: PKG, want: one() });
    assert.deepEqual([j.ready, j.form, j.deliveryPackageId, j.planInfoId, j.goodsIds, j.shipIds, j.leftIds], [true, 'whole', PKG, 'PLAN000000000000000000A1', [A1, A2], [A1, A2], []]);
    assert.equal(JSON.stringify(j).includes('SECRET'), false, 'nothing of the buyer is carried');
    const adv = fixture('order-ship-advice.json');
    assert.deepEqual(readUnshipped(adv.unshipped_empty.data), { count: 0, returnsIds: [], fieldNames: [] });
    assert.equal(readHitGray(adv.gray.data), true);
    assert.equal(readDefaultTab(adv.route.data), 'ONLINE_ORDER');
});

test('readOrderHead is strict: the package asked for, a whole-number status; describeStatus is the platform\'s word and its code', () => {
    assert.deepEqual(readOrderHead({ package_id: PKG, status: 55, status_desc: '部分发货' }, PKG), { packageId: PKG, status: 55, statusDesc: '部分发货' });
    assert.equal(readOrderHead({ package_id: PKG, status: 4, status_desc: '' }, PKG).statusDesc, null);
    assert.equal(readOrderHead({ package_id: PKG, status: 4 }, PKG).statusDesc, null);
    for (const [why, bad] of [['null', null], ['a list', []], ['a text', ''], ['another package', { package_id: 'P9', status: 4 }], ['no status', { package_id: PKG }], ['a text status', { package_id: PKG, status: '4' }], ['a fraction', { package_id: PKG, status: 4.5 }]]) {
        assert.throws(() => readOrderHead(bad, PKG), mismatch, why);
    }
    assert.equal(describeStatus({ status: 4, statusDesc: '待配货' }), '待配货 (4)');
    assert.equal(describeStatus({ status: 4, statusDesc: null }), '(4)');
});

test('readDeliveries: an id, a whole-number status and a list of SKUs each with an id and a true / false shipped; the optional flags are typed when they are there', () => {
    const one = (patch = {}, sku = {}) => ({ delivery_packages: [{ delivery_package_id: PKG, status: 4, skus: [{ sku_id: A1, shipped: false, ...sku }], ...patch }] });
    const [d] = readDeliveries(one({ express_company_code: 'zto', express_no: NO1, status_desc: '待配货' }, { can_ship: false, cannot_ship_reason: '换货中', after_sale_status: 3, electronic_pick_status: 1, support_no_logistics_delivery: true, express_company_code: 'yt', express_no: 'N2' }));
    assert.deepEqual([d.companyCode, d.expressNo, d.statusDesc], ['zto', NO1, '待配货']);
    assert.equal(readDeliveries(one())[0].statusDesc, null, 'no word is none, not undefined');
    assert.equal(readDeliveries(one({ status_desc: '' }))[0].statusDesc, null);
    assert.equal(readDeliveries(one({ status_desc: 5 }))[0].statusDesc, null);
    assert.deepEqual(d.skus[0], { skuId: A1, shipped: false, canShip: false, afterSaleStatus: 3, electronicPickStatus: 1, supportNoLogistics: true, cannotShipReason: '换货中', companyCode: 'yt', expressNo: 'N2' });
    assert.deepEqual(readDeliveries({ delivery_packages: [] }), []);
    assert.deepEqual(readDeliveries(one({ express_company_code: null, express_no: null })).map((x) => [x.companyCode, x.expressNo]), [[null, null]], 'null is "not stated"');
    const bad = (patch, sku) => one(patch, sku);
    for (const [why, v] of [
        ['no list', {}], ['a text list', { delivery_packages: 'x' }], ['a null entry', { delivery_packages: [null] }], ['no id', bad({ delivery_package_id: undefined })], ['an empty id', bad({ delivery_package_id: '' })],
        ['a number id', bad({ delivery_package_id: 7 })], ['no status', bad({ status: undefined })], ['a text status', bad({ status: '4' })], ['no skus', bad({ skus: undefined })], ['a text skus', bad({ skus: 'x' })],
        ['a null sku', bad({ skus: [null] })], ['a sku without id', bad({ skus: [{ shipped: false }] })], ['a sku without shipped', bad({ skus: [{ sku_id: A1 }] })],
        ['a text shipped', bad({}, { shipped: 'false' })], ['a text can_ship', bad({}, { can_ship: 'true' })], ['a text after_sale_status', bad({}, { after_sale_status: '1' })],
        ['a fraction electronic_pick_status', bad({}, { electronic_pick_status: 0.5 })], ['a text support flag', bad({}, { support_no_logistics_delivery: 'no' })],
        ['a number reason', bad({}, { cannot_ship_reason: 5 })], ['a number carrier', bad({ express_company_code: 5 })], ['a number waybill', bad({}, { express_no: 5 })],
        ['the same id twice', { delivery_packages: [{ delivery_package_id: PKG, status: 4, skus: [] }, { delivery_package_id: PKG, status: 4, skus: [] }] }],
    ]) assert.throws(() => readDeliveries(v), mismatch, why);
});

test('readOrderFacts: tags, the QIC marker, the 商品识别码 flag of the first SKU and the order\'s own SKUs — typed when they are there, never defaulted into a decision', () => {
    const base = () => ({ ...detailOf(open(A1, A2)) });
    const f = readOrderFacts({ ...base(), order_tag_list: ['X'], order_tag_info_list: [{ code: 'VIRTUAL_COUPON' }, { name: 'no code' }], qic_info: { check_result: 1 } }, PKG);
    assert.deepEqual([f.tags, f.tagInfoCodes, f.qic], [['X'], ['VIRTUAL_COUPON'], true]);
    const none = readOrderFacts({ ...base(), order_tag_list: undefined, order_tag_info_list: null, qic_info: null, logistics: undefined, logistics_type: undefined, skus: undefined }, PKG);
    assert.deepEqual([none.tags, none.tagInfoCodes, none.qic, none.logistics, none.logisticsType, none.skuIds, none.showCodes], [null, null, false, null, null, null, null]);
    assert.equal(readOrderFacts({ ...base(), skus: [{ sku_id: A1, show_sku_identify_code_info_upload: true }] }, PKG).showCodes, true);
    assert.equal(readOrderFacts({ ...base(), skus: [{ sku_id: A1, show_sku_identify_code_info_upload: false }] }, PKG).showCodes, false);
    assert.equal(readOrderFacts({ ...base(), skus: [] }, PKG).showCodes, null);
    for (const [why, patch] of [
        ['a text tag list', { order_tag_list: 'X' }], ['a tag that is a number', { order_tag_list: [5] }], ['a text tag-info list', { order_tag_info_list: 'x' }], ['a tag-info entry that is a text', { order_tag_info_list: ['x'] }],
        ['a tag-info code that is a number', { order_tag_info_list: [{ code: 5 }] }], ['a text qic_info', { qic_info: 'x' }], ['a list qic_info', { qic_info: [] }], ['a text logistics', { logistics: 5 }],
        ['a text logistics_type', { logistics_type: '7' }], ['a text send_from', { send_from: 1 }], ['a text plan id', { plan_info_id: 7 }], ['skus a text', { skus: 'x' }],
        ['a sku without id', { skus: [{}] }], ['a text codes flag', { skus: [{ sku_id: A1, show_sku_identify_code_info_upload: 'true' }] }],
    ]) assert.throws(() => readOrderFacts({ ...base(), ...patch }, PKG), mismatch, why);
});

test('skuFacts: each SKU\'s shipped state and waybill — its own, or its delivery package\'s; a SKU shipped under two different waybills is ambiguous', () => {
    const pkg = detailOf([{ id: A1, shipped: true, company: 'zto', no: NO1 }, { id: A2, shipped: false }]);
    const facts = skuFacts(readDeliveries(pkg));
    assert.deepEqual(facts.get(A1), { shipped: true, companyCode: 'zto', expressNo: NO1, deliveryPackageId: 'D100000000000000001', ambiguous: false });
    assert.deepEqual(facts.get(A2), { shipped: false, companyCode: null, expressNo: null, deliveryPackageId: PKG, ambiguous: false });
    // the carrier of the delivery package stands in for a SKU that does not carry its own
    const viaPackage = skuFacts([{ id: 'D1', status: 6, companyCode: 'zto', expressNo: NO1, skus: [{ skuId: A1, shipped: true, companyCode: null, expressNo: null }] }]);
    assert.deepEqual([viaPackage.get(A1).companyCode, viaPackage.get(A1).expressNo], ['zto', NO1]);
    // an empty text on the SKU is "not stated" too, not a waybill of no characters
    const emptyOwn = skuFacts([{ id: 'D1', status: 6, companyCode: 'zto', expressNo: NO1, skus: [{ skuId: A1, shipped: true, companyCode: '', expressNo: '' }] }]);
    assert.deepEqual([emptyOwn.get(A1).companyCode, emptyOwn.get(A1).expressNo], ['zto', NO1]);
    const noneAnywhere = skuFacts([{ id: 'D1', status: 6, companyCode: '', expressNo: null, skus: [{ skuId: A1, shipped: true, companyCode: null, expressNo: '' }] }]);
    assert.deepEqual([noneAnywhere.get(A1).companyCode, noneAnywhere.get(A1).expressNo], [null, null]);
    // a SKU in two packages: the shipped entry wins over an un-shipped one; two shipped entries with other waybills are ambiguous; the same waybill twice is not
    const both = skuFacts([
        { id: PKG, status: 4, companyCode: null, expressNo: null, skus: [{ skuId: A1, shipped: false, companyCode: null, expressNo: null }] },
        { id: 'D1', status: 6, companyCode: 'zto', expressNo: NO1, skus: [{ skuId: A1, shipped: true, companyCode: null, expressNo: null }] },
    ]);
    assert.deepEqual([both.get(A1).shipped, both.get(A1).deliveryPackageId], [true, 'D1']);
    const dup = (n2) => skuFacts([
        { id: 'D1', status: 6, companyCode: 'zto', expressNo: NO1, skus: [{ skuId: A1, shipped: true, companyCode: null, expressNo: null }] },
        { id: 'D2', status: 6, companyCode: 'zto', expressNo: n2, skus: [{ skuId: A1, shipped: true, companyCode: null, expressNo: null }] },
    ]).get(A1);
    assert.equal(dup(NO2).ambiguous, true);
    assert.equal(dup(NO1).ambiguous, false);
});

// ════════ judgeShip: the page's gates, then the form ════════

test('judgeShip: the options name the form and the order must agree with the page\'s choice — one waybill with no SKU list is 整单; --skus or several waybills is 拆包; where the page would choose the other the order is refused, saying what to say instead', () => {
    const w1 = judge(open(A1, A2));
    assert.deepEqual([w1.ready, w1.form, w1.shipIds, w1.leftIds], [true, 'whole', [A1, A2], []]);
    assert.deepEqual(w1.waybills, [{ companyCode: 'yuantong', expressNo: NEW_NO, noLogistics: false, skuIds: [A1, A2] }], 'the SKUs a waybill carries are filled in');
    // a subset is 拆包 with one waybill, and the rest stays
    const part = judge(open(A1, A2, A3), one({ skus: [A2] }));
    assert.deepEqual([part.form, part.shipIds, part.leftIds], ['unpack', [A2], [A1, A3]]);
    // several waybills, even when together they carry everything
    const split = judge(open(A1, A2), readShipWant({ split: [`zto/${NO1}:${A1}`, `yuantong/${NO2}:${A2}`] }));
    assert.deepEqual([split.form, split.shipIds, split.leftIds], ['unpack', [A1, A2], []]);
    assert.equal(wantedForm(one()), 'whole');
    assert.equal(wantedForm(one({ skus: [A1] })), 'unpack');
    assert.equal(wantedForm(readShipWant({ split: [`zto/${NO1}:${A1}`] })), 'unpack');
    assert.equal(wantedForm(readShipWant({ noLogistics: true, content: CONTENT })), 'whole');
    // 部分发货 (55): the page uses 拆包 even for one waybill with all that is left — so the SKUs must be named, and the refusal lists them
    const partial = [{ id: A1, shipped: true, company: 'zto', no: NO1 }, ...open(A2, A3)];
    const noSkus = judge(partial, one(), { status: 55 });
    assert.equal(noSkus.ready, undefined);
    assert.match(noSkus.conflict, /^this order is 部分发货 \(55\): the page ships what is left of it with the 拆包 form — name the SKUs that are left with --skus \(SKU00000000000000000A2, SKU00000000000000000A3\)$/);
    const named = judge(partial, one({ skus: [A2, A3] }), { status: 55 });
    assert.deepEqual([named.ready, named.form, named.goodsIds, named.shipIds, named.leftIds], [true, 'unpack', [A2, A3], [A2, A3], []]);
    assert.equal(named.deliveryPackageId, PKG);
    assert.equal(judge(partial, readShipWant({ split: [`zto/${NO2}:${A2}`] }), { status: 55 }).form, 'unpack', 'one waybill of --split for the SKUs left of a 部分发货 order is 拆包 as the page does');
    // naming every SKU the order has not shipped, on one waybill, is what the page sends as 整单: say it without --skus (or --split)
    const all = judge(open(A1, A2), one({ skus: [A2, A1] }));
    assert.equal(all.ready, undefined);
    assert.match(all.conflict, /^those SKUs are all the order has not shipped yet, on one waybill: the page sends that as 整单 — say it without --skus$/);
    assert.match(judge(open(A1), one({ skus: [A1] })).conflict, /^that SKU is all the order has not shipped yet.*without --skus$/);
    assert.match(judge(open(A1, A2), readShipWant({ split: [`zto/${NO1}:${A1},${A2}`] })).conflict, /without --split \(one waybill: --express-company-code and --express-no, or --no-logistics and --content\)$/);
    // the plan id and the platform's own ids are taken from the order
    assert.deepEqual([w1.deliveryPackageId, w1.planInfoId], [PKG, 'PLAN-1']);
    assert.equal(judge(open(A1), one(), { head: { plan_info_id: null } }).planInfoId, null);
    assert.equal(judge(open(A1), one(), { head: { plan_info_id: undefined } }).planInfoId, null);
    assert.equal(judge(open(A1), one(), { head: { status: 5, status_desc: '待发货' }, status: 5 }).ready, true, 'status 5 is 待发货 too');
    assert.equal(judge(open(A1), one(), { status: 55 }).conflict.includes('部分发货'), true, 'a single SKU of a 部分发货 order is named too');
});

test('judgeShip: the page\'s gates, each in its own words — status, logistics, tags, virtual orders, QIC, 商品识别码, no un-shipped package, SKUs outside it, SKUs the server will not ship', () => {
    const conflict = (items, o = {}, want = one()) => judge(items, want, o);
    const c = (r) => { assert.equal(r.ready, undefined); return r.conflict; };
    assert.match(c(conflict(open(A1), { status: 6 })), /^the page offers 发货 for 待发货 \(4\), 待发货 \(5\), 部分发货 \(55\) only; this order is 已发货未签收 \(6\)$/);
    assert.match(c(conflict(open(A1), { status: 998, head: { status_desc: undefined } })), /this order is \(998\)$/);
    assert.match(c(conflict(open(A1), { head: { logistics: 'self' } })), /logistics auto \/ bonded only; this order is "self"/);
    assert.equal(conflict(open(A1), { head: { logistics: 'bonded' } }).ready, true, 'bonded is offered too');
    assert.match(c(conflict(open(A1), { head: { order_tag_list: ['API_RECHARGE'] } })), /tagged API_RECHARGE: the page disables 发货 for it/);
    assert.match(c(conflict(open(A1), { head: { order_tag_info_list: [{ code: 'VIRTUAL_COUPON' }] } })), /卡券订单仅支持三方系统发货/);
    // a tag is looked for in both lists the detail has, whichever the row of the order page keeps it in
    assert.match(c(conflict(open(A1), { head: { order_tag_list: ['VIRTUAL_COUPON'] } })), /卡券订单仅支持三方系统发货/);
    assert.match(c(conflict(open(A1), { head: { order_tag_info_list: [{ code: 'API_RECHARGE' }] } })), /tagged API_RECHARGE/);
    assert.match(c(conflict(open(A1), { head: { order_tag_info_list: [{ code: 'DRONE_ORDER' }] } })), /商品识别码.*DRONE_ORDER/);
    assert.match(c(conflict(open(A1), { head: { order_tag_info_list: [{ code: 'COUNTRY_SUBSIDY_SUPPLY_SALE' }] } })), /商品识别码.*国补/);
    assert.equal(conflict(open(A1), { head: { order_tag_info_list: [{ code: 'OTHER' }, { name: 'no code' }] } }).ready, true);
    assert.match(c(conflict(open(A1), { head: { logistics_type: 52 } })), /虚拟充值订单 \(logistics_type 52\)/);
    assert.match(c(conflict(open(A1), { head: { logistics_type: 51 } })), /virtual-document order \(logistics_type 51\) is delivered automatically/);
    assert.match(c(conflict(open(A1), { head: { qic_info: { check_result: 1 } } })), /QIC order/);
    assert.match(c(conflict(open(A1), { top: { skus: [skuRow(A1, { show_sku_identify_code_info_upload: true })] } })), /商品识别码.*show_sku_identify_code_info_upload/);
    assert.match(c(conflict(open(A1), { head: { order_tag_list: ['DRONE_ORDER'] } })), /商品识别码.*DRONE_ORDER.*SN码/);
    assert.match(c(conflict(open(A1), { head: { order_tag_list: ['COUNTRY_SUBSIDY_SUPPLY_SALE'] } })), /商品识别码.*国补/);
    assert.match(c(conflict(open(A1), { head: { order_tag_list: ['DRONE_ORDER', 'COUNTRY_SUBSIDY_SUPPLY_SALE'] } })), /DRONE_ORDER.*; .*COUNTRY_SUBSIDY_SUPPLY_SALE/, 'all the reasons are named');
    assert.equal(conflict(open(A1), { head: { order_tag_list: ['OTHER'] } }).ready, true);
    // the un-shipped delivery package
    assert.match(c(conflict([{ id: A1, shipped: true, company: 'zto', no: NO1 }], { status: 55 })), /no delivery package of this order is un-shipped \(status 4 \/ 5\); the order is 部分发货 \(55\)/);
    assert.match(c(conflict(open(A1), { top: { delivery_packages: [] } })), /no delivery package of this order is un-shipped/);
    const two = detailOf(open(A1, A2)).delivery_packages[0];
    assert.match(c(judgeShip({ pkg: { ...detailOf(open(A1, A2)), delivery_packages: [{ ...two, skus: [two.skus[0]] }, { ...two, delivery_package_id: 'D9', status: 5, skus: [two.skus[1]] }] }, packageId: PKG, want: one() })),
        /2 delivery packages of this order are un-shipped \(P100000000000000001, D9\): the page ships only the first/);
    assert.match(c(judgeShip({ pkg: { ...detailOf(open(A1)), delivery_packages: [{ ...two, skus: [] }] }, packageId: PKG, want: one() })), /lists no SKUs: there is nothing to ship/);
    // SKUs named that are not in it
    assert.match(c(conflict(open(A1, A2), {}, one({ skus: [A1, A3, 'SKU9'] }))), /^SKU00000000000000000A3, SKU9 are not in the un-shipped delivery package \(its SKUs: SKU00000000000000000A1, SKU00000000000000000A2\)/);
    assert.match(c(conflict(open(A2), {}, one({ skus: [A3] }))), /^SKU00000000000000000A3 is not in the un-shipped delivery package/);
    const shippedAlready = conflict([{ id: A1, shipped: true, company: 'zto', no: NO1 }, ...open(A2)], { status: 55 }, one({ skus: [A1] }));
    assert.match(c(shippedAlready), /A1 is not in the un-shipped delivery package \(its SKUs: SKU00000000000000000A2\); a SKU already shipped/);
});

test('judgeShip: what the server says each SKU may do — can_ship, 售后完成 / 平台介入, already printed — for the SKUs that are sent only, with the platform\'s words, and a hint when all were asked for', () => {
    const items = open(A1, A2);
    const cannot = judge(items, one(), { over: { [A2]: { can_ship: false, cannot_ship_reason: '商品已发起退款，暂不能发货' } } });
    assert.equal(cannot.ready, undefined);
    assert.match(cannot.conflict, /^the page would not let SKU00000000000000000A2 be shipped: SKU00000000000000000A2: can_ship is false: 商品已发起退款，暂不能发货 — name the SKUs that can be shipped \(--skus or --split\)/);
    assert.match(judge(items, one(), { over: { [A1]: { can_ship: false } } }).conflict, /A1: can_ship is false —/, 'no reason given: none invented');
    assert.match(judge(items, one(), { over: { [A1]: { after_sale_status: 3 } } }).conflict, /A1: 售后完成 \(after_sale_status 3\)/);
    assert.match(judge(items, one(), { over: { [A1]: { after_sale_status: 6 } } }).conflict, /A1: 平台介入中 \(after_sale_status 6\)/);
    assert.equal(judge(items, one(), { over: { [A1]: { after_sale_status: 2 } } }).ready, true, 'an after-sale in process does not stop the drawer');
    assert.match(judge(items, one(), { over: { [A1]: { electronic_pick_status: 1 } } }).conflict, /A1: already printed on an electronic waybill \(该商品已进行电子面单打单，请至电子面单发货\)/);
    const many = judge(items, one(), { over: { [A1]: { can_ship: false, after_sale_status: 3 }, [A2]: { electronic_pick_status: 1 } } });
    assert.match(many.conflict, /A1, SKU00000000000000000A2 be shipped: .*A1: can_ship is false; 售后完成 \(after_sale_status 3\); SKU00000000000000000A2: already printed/);
    // a SKU that is not sent is not judged on: the others can go with --skus or --split
    const others = judge(items, one({ skus: [A2] }), { over: { [A1]: { can_ship: false } } });
    assert.deepEqual([others.ready, others.form, others.leftIds], [true, 'unpack', [A1]]);
    assert.equal(judge(items, one({ skus: [A1] }), { over: { [A1]: { can_ship: false } } }).conflict.includes('name the SKUs'), false, 'no hint when the SKUs were named');
    assert.deepEqual(Object.keys(AFTER_SALE_BLOCKS), ['3', '6']);
    // what the platform does not state is a changed answer, never a default
    for (const [why, over, re] of [
        ['no can_ship', { [A1]: { can_ship: undefined } }, /A1 has no true \/ false can_ship/],
        ['no after_sale_status', { [A1]: { after_sale_status: undefined } }, /no whole-number after_sale_status/],
        ['no electronic_pick_status', { [A1]: { electronic_pick_status: undefined } }, /no whole-number electronic_pick_status/],
    ]) assert.throws(() => judge(items, one(), { over }), (e) => mismatch(e) && re.test(e.message), why);
    assert.equal(judge(items, one({ skus: [A2] }), { over: { [A1]: { can_ship: undefined } } }).ready, true, 'a SKU that is not sent need not state them');
    for (const [why, head] of [['no logistics', { logistics: undefined }], ['no logistics_type', { logistics_type: undefined }], ['no skus', { skus: undefined }]]) {
        assert.throws(() => judge(open(A1), one(), { top: head }), mismatch, why);
    }
});

test('judgeShip, 无物流发货: every SKU sent must support it and the order must not be 出海; whether it does is a flag the platform states — never a default', () => {
    const want = readShipWant({ noLogistics: true, content: CONTENT });
    const sup = { [A1]: { support_no_logistics_delivery: true }, [A2]: { support_no_logistics_delivery: true } };
    const good = judge(open(A1, A2), want, { over: sup });
    assert.deepEqual([good.ready, good.form, good.waybills[0].companyCode, good.waybills[0].expressNo, good.waybills[0].noLogistics], [true, 'whole', 'selfdelivery', CONTENT, true]);
    assert.match(judge(open(A1, A2), want, { over: { ...sup, [A2]: { support_no_logistics_delivery: false } } }).conflict, /^the SKU SKU00000000000000000A2 does not support 无物流发货/);
    assert.match(judge(open(A1), want, { over: sup, head: { logistics_type: 44 } }).conflict, /出海 order \(logistics_type 44\) has no 无物流发货/);
    assert.match(judge(open(A1), want, { over: sup, head: { logistics_type: 45 } }).conflict, /logistics_type 45/);
    assert.equal(judge(open(A1), want, { over: sup, head: { logistics_type: 46 } }).ready, true, 'only 44 and 45 are the platform\'s 出海 types');
    assert.deepEqual([...OVERSEAS_TYPES], [44, 45]);
    assert.throws(() => judge(open(A1), want, { over: { [A1]: { support_no_logistics_delivery: undefined } } }), (e) => mismatch(e) && /support_no_logistics_delivery/.test(e.message));
    // a SKU not sent need not support it
    assert.equal(judge(open(A1, A2), readShipWant({ noLogistics: true, content: CONTENT, skus: [A1] }), { over: { [A1]: { support_no_logistics_delivery: true } } }).ready, true);
    // the logistics form never asks for the flag
    assert.equal(judge(open(A1), one(), { over: { [A1]: { support_no_logistics_delivery: undefined } } }).ready, true);
});

test('judgeShip: an order that already shows the waybills asked for is "already so" — decided before the status gate; the same number under another carrier, or one SKU short, is not', () => {
    const shippedAll = (company = 'yuantong', no = NEW_NO, status = 6) => ({ items: [{ id: A1, shipped: true, company, no }, { id: A2, shipped: true, company, no }], status });
    const done = (o, want = one()) => { const x = shippedAll(...o); return judge(x.items, want, { status: x.status }); };
    assert.deepEqual([done([]).atDesired, done([]).ready, done([]).conflict], [true, undefined, undefined]);
    assert.equal(done(['yuantong', NEW_NO, 65]).atDesired, true, 'whatever the status now is');
    assert.match(done(['zto', NEW_NO]).conflict, /this order is 已发货未签收 \(6\)/, 'the same number under another carrier is another waybill');
    assert.match(done(['yuantong', NO1]).conflict, /this order is 已发货未签收 \(6\)/);
    // named SKUs: only they must show it (the order may have others, shipped otherwise or not at all)
    const mixed = [{ id: A1, shipped: true, company: 'yuantong', no: NEW_NO }, { id: A2, shipped: true, company: 'zto', no: NO1 }, ...open(A3)];
    assert.equal(judge(mixed, one({ skus: [A1] }), { status: 55 }).atDesired, true);
    assert.equal(judge(mixed, one({ skus: [A2] }), { status: 55 }).atDesired, undefined);
    assert.equal(judge(mixed, one(), { status: 55 }).atDesired, undefined, 'every SKU of the order must show it when none is named');
    // split: every waybill must show its SKUs
    const both = [{ id: A1, shipped: true, company: 'zto', no: NO1 }, { id: A2, shipped: true, company: 'yuantong', no: NO2 }];
    const split = readShipWant({ split: [`zto/${NO1}:${A1}`, `yuantong/${NO2}:${A2}`] });
    assert.equal(judge(both, split, { status: 6 }).atDesired, true);
    assert.equal(judge(both, readShipWant({ split: [`zto/${NO1}:${A1}`, `yuantong/${NO1}:${A2}`] }), { status: 6 }).atDesired, undefined);
    // 无物流发货: the content is the number
    const content = [{ id: A1, shipped: true, company: 'selfdelivery', no: CONTENT }];
    assert.equal(judge(content, readShipWant({ noLogistics: true, content: CONTENT }), { status: 6 }).atDesired, true);
    assert.equal(judge(content, readShipWant({ noLogistics: true, content: `${CONTENT}!` }), { status: 6 }).atDesired, undefined);
    // an un-shipped SKU, an ambiguous one, an order with no SKU list: never "already so"
    assert.equal(judge([{ id: A1, shipped: true, company: 'yuantong', no: NEW_NO }, ...open(A2)], one(), { status: 55 }).atDesired, undefined);
    assert.equal(judge([], one(), { status: 6 }).atDesired, undefined, 'an order with no SKUs shows nothing');
    const ambiguous = { ...detailOf([{ id: A1, shipped: true, company: 'yuantong', no: NEW_NO }], { status: 6 }) };
    ambiguous.delivery_packages = [...ambiguous.delivery_packages, { ...ambiguous.delivery_packages[0], delivery_package_id: 'D2', express_no: 'OTHER', skus: [{ ...ambiguous.delivery_packages[0].skus[0], express_no: 'OTHER' }] }];
    assert.equal(judgeShip({ pkg: ambiguous, packageId: PKG, want: one() }).atDesired, undefined);
    // a delivery list nobody can read is the strict read's to name (a status the page ships), or a plain conflict (one it does not)
    assert.throws(() => judgeShip({ pkg: { ...detailOf(open(A1)), delivery_packages: 'x' }, packageId: PKG, want: one() }), mismatch);
    assert.match(judgeShip({ pkg: { ...detailOf(open(A1), { status: 998 }), delivery_packages: 'x' }, packageId: PKG, want: one() }).conflict, /this order is \(998\)|已取消|\(998\)/);
    // an answer about another package is never judged on
    assert.throws(() => judgeShip({ pkg: { ...detailOf(open(A1)), package_id: 'P9' }, packageId: PKG, want: one() }), mismatch);
});

// ════════ the carriers and the small reads ════════

test('unknownCarrier: the platform\'s list for the order and nothing else — a near miss is suggested, 无物流发货 needs no carrier; readUnshipped and the route reads are strict', () => {
    const cs = [{ code: 'zto', name: '中通速递' }, { code: 'shunfeng', name: '顺丰速运' }, { code: 'shunfeng#1', name: '顺丰（标快）' }];
    const wb = (code, noLogistics = false) => [{ companyCode: code, noLogistics }];
    assert.equal(unknownCarrier(cs, wb('zto')), null);
    assert.equal(unknownCarrier(cs, wb('selfdelivery', true)), null);
    assert.match(unknownCarrier(cs, wb('ZTO')), /"ZTO" is not in the platform's list.*3 carriers; codes are case-sensitive.*did you mean zto \(中通速递\)/);
    assert.match(unknownCarrier(cs, wb('shun')), /did you mean shunfeng \(顺丰速运\), shunfeng#1/);
    assert.match(unknownCarrier(cs, wb('顺丰')), /did you mean shunfeng/);
    assert.doesNotMatch(unknownCarrier(cs, wb('nothing')), /did you mean/);
    assert.match(unknownCarrier(cs, [{ companyCode: 'zto', noLogistics: false }, { companyCode: 'nope', noLogistics: false }]), /"nope"/, 'every waybill is checked');
    assert.deepEqual(readUnshipped({ after_sales: [] }), { count: 0, returnsIds: [], fieldNames: [] });
    assert.deepEqual(readUnshipped({ after_sales: [{ returns_id: 'R1', status: 1, buyer: 'SECRET' }, { returns_id: 'R2', other: 1 }, { no_id: true }] }), { count: 3, returnsIds: ['R1', 'R2'], fieldNames: ['buyer', 'no_id', 'other', 'returns_id', 'status'] });
    assert.equal(JSON.stringify(readUnshipped({ after_sales: [{ returns_id: 'R1', buyer: 'SECRET-BUYER' }] })).includes('SECRET'), false, 'the values of a row are never carried');
    for (const [why, bad] of [['no data', null], ['a list', []], ['no after_sales', {}], ['a text list', { after_sales: 'x' }], ['null list', { after_sales: null }], ['a row that is a text', { after_sales: ['x'] }]]) {
        assert.throws(() => readUnshipped(bad), mismatch, why);
    }
    assert.equal(readHitGray({ hit_gray: false }), false);
    for (const bad of [null, {}, { hit_gray: 'true' }, { hit_gray: 1 }, []]) assert.throws(() => readHitGray(bad), mismatch);
    assert.equal(readDefaultTab({ default_tab: 'SELF_DELIVERY' }), 'SELF_DELIVERY');
    for (const bad of [null, {}, { default_tab: '' }, { default_tab: 5 }]) assert.throws(() => readDefaultTab(bad), mismatch);
});

// ════════ after the send: the read-back, the masks and the platform's prompts ════════

test('the read-back: each SKU sent by the carrier and a digest of the number; the SKUs not sent compared before and after; the delivery packages that hold them; the order\'s status', () => {
    const waybills = [{ companyCode: 'zto', expressNo: NO1, skuIds: [A1, A2] }, { companyCode: 'yuantong', expressNo: NO2, skuIds: [A3] }];
    assert.deepEqual(requestedShipped(waybills), {
        [A1]: { shipped: true, companyCode: 'zto', expressNoDigest: numberDigest(NO1) }, [A2]: { shipped: true, companyCode: 'zto', expressNoDigest: numberDigest(NO1) },
        [A3]: { shipped: true, companyCode: 'yuantong', expressNoDigest: numberDigest(NO2) },
    });
    const after = readDeliveries(detailOf([
        { id: A1, shipped: true, company: 'zto', no: NO1 }, { id: A2, shipped: true, company: 'zto', no: NO1 }, { id: A3, shipped: true, company: 'yuantong', no: NO2 }, ...open(A4),
    ], { status: 55 }));
    assert.deepEqual(observedShipped(after, [A1, A2, A3, A4, 'SKU-NOT-THERE']), {
        [A1]: { shipped: true, companyCode: 'zto', expressNoDigest: numberDigest(NO1) }, [A2]: { shipped: true, companyCode: 'zto', expressNoDigest: numberDigest(NO1) },
        [A3]: { shipped: true, companyCode: 'yuantong', expressNoDigest: numberDigest(NO2) }, [A4]: { shipped: false },
    });
    assert.deepEqual(shippedPackageIds(after, [A1, A2, A3]), ['D100000000000000001', 'D200000000000000001']);
    assert.deepEqual(shippedPackageIds(after, [A4]), [], 'an un-shipped SKU is in no shipped package');
    const before = readDeliveries(detailOf([...open(A1, A2, A3, A4)]));
    assert.deepEqual(othersMoved(before, after, [A1, A2, A3]), []);
    assert.deepEqual(othersMoved(before, after, [A1, A2]), [`SKU ${A3}: shipped`], 'a SKU nobody asked to ship that shipped');
    const shippedBefore = readDeliveries(detailOf([{ id: A1, shipped: true, company: 'zto', no: NO1 }, ...open(A2)], { status: 55 }));
    const changed = readDeliveries(detailOf([{ id: A1, shipped: true, company: 'zto', no: 'OTHER' }, ...open(A2)], { status: 55 }));
    assert.deepEqual(othersMoved(shippedBefore, changed, [A2]), [`SKU ${A1}: carrier or waybill number changed`]);
    const unshipped = readDeliveries(detailOf(open(A1, A2), { status: 55 }));
    assert.deepEqual(othersMoved(shippedBefore, unshipped, [A2]), [`SKU ${A1}: no longer shipped`]);
    assert.deepEqual(othersMoved(shippedBefore, readDeliveries(detailOf(open(A2))), [A2]), [`SKU ${A1}: no longer in the order's delivery packages`]);
    // the status a shipment leaves the order: 6 when nothing stays behind, 55 when some SKUs do
    assert.equal(expectedOrderStatus(0), 6);
    assert.equal(expectedOrderStatus(1), 55);
    assert.equal(expectedOrderStatus(7), 55);
});

test('the way back: no page revokes a shipment — a wrong waybill is corrected with order-express-set (named once the delivery package is known); a 无物流发货 content only in the page', () => {
    assert.match(undoHint({ packageId: PKG, noLogistics: false, packageIds: null }), /^a shipment cannot be revoked \(no page has such a call\): the buyer already sees it; a wrong waybill is corrected with xhs order-express-set --package-id P100000000000000001 --delivery-package-id <the delivery package: "xhs order --package-id P100000000000000001" shows it> --express-company-code <carrier> --express-no <number> --execute$/);
    assert.equal(undoHint({ packageId: PKG, noLogistics: false, packageIds: [] }), undoHint({ packageId: PKG, noLogistics: false, packageIds: null }));
    assert.match(undoHint({ packageId: PKG, noLogistics: false, packageIds: ['D1', 'D2'] }),
        /xhs order-express-set --package-id P100000000000000001 --delivery-package-id D1 --express-company-code <carrier> --express-no <number> --execute   or   xhs order-express-set .* --delivery-package-id D2 /);
    assert.match(undoHint({ packageId: PKG, noLogistics: true, packageIds: ['D1'] }), /页面的 修改运单|page's 修改运单.*does not build the selfdelivery form/);
    assert.equal(undoHint({ packageId: PKG, noLogistics: true, packageIds: ['D1'] }).includes('order-express-set --package-id'), false);
    assert.equal(failureOfData({ success: false, message: ' 单号有误 ' }), '单号有误');
    assert.equal(failureOfData({ success: false, msg: 'm' }), 'm');
    assert.equal(failureOfData({ success: false, message: '', msg: 'm' }), 'm');
    assert.equal(failureOfData({ success: false }), '(no message)');
    for (const fine of [null, undefined, {}, { success: true }, { success: 'false' }, [], 'x']) assert.equal(failureOfData(fine), null, JSON.stringify(fine));
});

test('maskShipRequest: every waybill number by its last four characters, in both forms; the 无物流发货 content (which the buyer reads) is left; a copy', () => {
    const whole = { method: 'POST', url: 'u', body: { delivery_package_id: PKG, package_id: PKG, delivery_group: false, express_company_code: 'zto', express_no: NEW_NO } };
    assert.equal(maskShipRequest(whole).body.express_no, '***9012');
    assert.equal(whole.body.express_no, NEW_NO, 'the original is not changed');
    const own = { ...whole, body: { ...whole.body, express_company_code: 'selfdelivery', express_no: CONTENT } };
    assert.equal(maskShipRequest(own).body.express_no, CONTENT);
    const unpack = { method: 'POST', url: 'u', body: { unpack_infos: [{ express_company_code: 'zto', express_no: NO1, sku_id_list: [A1] }, { express_company_code: 'selfdelivery', express_no: CONTENT, sku_id_list: [A2] }, 'odd'] } };
    assert.deepEqual(maskShipRequest(unpack).body.unpack_infos.map((e) => e.express_no ?? e), ['***0001', CONTENT, 'odd']);
    assert.deepEqual(maskShipRequest(unpack).body.unpack_infos[0].sku_id_list, [A1]);
    assert.equal(unpack.body.unpack_infos[0].express_no, NO1);
    assert.deepEqual(maskShipRequest({ method: 'POST', url: 'u' }), { method: 'POST', url: 'u' });
    assert.deepEqual(maskShipRequest({ method: 'POST', body: { package_id: PKG } }).body, { package_id: PKG });
    assert.equal(maskShipRequest({ method: 'POST', body: { express_no: 5, express_company_code: 'zto' } }).body.express_no, 5);
});

test('maskNumbers: the numbers the caller typed (six characters or more) are shown by their last four in the platform\'s words too; shorter ones and other text are left', () => {
    assert.equal(maskNumbers(`快递单号 ${NEW_NO} 可能有误，${NEW_NO}`, [NEW_NO]), '快递单号 ***9012 可能有误，***9012');
    assert.equal(maskNumbers(`${NO1} and ${NEW_NO}`, [NO1, NEW_NO, NO1]), '***0001 and ***9012');
    assert.equal(maskNumbers('A1B2 is short', ['A1B2']), 'A1B2 is short', 'a number of four characters is not searched for: it would change other words');
    assert.equal(maskNumbers('abcde and abcdef', ['abcde', 'abcdef']), 'abcde and ***cdef', 'five characters are left, six are masked');
    assert.equal(maskNumbers(`${NEW_NO}`, []), NEW_NO);
    assert.equal(maskNumbers(undefined, [NEW_NO]), undefined);
    assert.equal(maskNumbers(null, [NEW_NO]), null);
    assert.equal(maskNumbers('x', [undefined, 5]), 'x');
    // the longer number first: one that contains another is masked whole
    assert.equal(maskNumbers('AAAAAA-BBBBBB and AAAAAA', ['AAAAAA', 'AAAAAA-BBBBBB']), '***BBBB and ***AAAA');
});

test('explainPrompt: a SENT, answered, refused request with a code the page turns into a dialog keeps the plan\'s FAILED and gains the words, the code and what the page would have asked; successWithWords relabels code 100 next to success true', () => {
    const item = (o) => ({ outcome: 'FAILED', detail: 'the platform said no: m', answer: { code: 402, success: false, message: PROMPT_402, ok: false }, ...o });
    const items = [
        item({}), item({ answer: { code: -22, success: false, message: '单号疑似不匹配', ok: false } }), item({ answer: { code: 401, success: false, message: '', ok: false } }),
        item({ answer: { code: 500, success: false, message: 'm', ok: false } }), item({ notSent: true }), item({ outcome: 'ACCEPTED_UNVERIFIED' }),
        item({ answer: { code: 402, success: true, message: 'm', ok: true } }), item({ answer: undefined }), item({ answer: { code: 402, success: null, message: 'm', ok: false } }),
        item({ answer: { code: 204, success: false, message: '订单状态已变', ok: false } }),
    ];
    explainPrompt(items);
    assert.deepEqual(items.map((i) => i.outcome), ['FAILED', 'FAILED', 'FAILED', 'FAILED', 'FAILED', 'ACCEPTED_UNVERIFIED', 'FAILED', 'FAILED', 'FAILED', 'FAILED']);
    assert.deepEqual(items.map((i) => i.platformPrompt?.code ?? null), [402, -22, 401, null, null, null, null, null, null, 204]);
    assert.deepEqual(items[0].platformPrompt, { code: 402, message: PROMPT_402, page: PROMPT_CODES[402].page, continuable: true });
    assert.match(items[0].detail, new RegExp(`^the platform answered code 402: ${PROMPT_402} — the page would show 「发货确认 / 继续发货`));
    assert.match(items[0].detail, /sent once and nothing was applied/);
    assert.match(items[0].detail, /never sends the page's continue flags \(confirm_delivery, bypass_express_no_verification\).*decide on the platform's warning yourself, in the page/);
    assert.match(items[2].detail, /code 401: no message.*the page offers no way on either/);
    assert.equal(items[2].platformPrompt.continuable, false);
    assert.equal(items[2].platformPrompt.message, null);
    assert.equal(items[3].detail, 'the platform said no: m', 'another code keeps the plan\'s words');
    assert.deepEqual(Object.keys(PROMPT_CODES).sort(), ['-22', '204', '401', '402', '403', '404']);
    assert.deepEqual(Object.fromEntries(Object.entries(PROMPT_CODES).map(([k, v]) => [k, v.continuable])), { '-22': true, 401: false, 402: true, 403: true, 404: false, 204: false }, 'which of the page\'s dialogs let the seller go on');
    assert.deepEqual(items[1].platformPrompt, { code: -22, message: '单号疑似不匹配', page: PROMPT_CODES['-22'].page, continuable: true });
    assert.match(items[1].detail, /code -22: 单号疑似不匹配 — the page would show 「绕过单号校验.*decide on the platform's warning yourself, in the page/);
    assert.match(items[9].detail, /code 204: 订单状态已变.*the page offers no way on either/);

});

// ════════ the registry: what the guard lets through ════════

const post = (path, b) => ({ method: 'POST', url: `https://ark.xiaohongshu.com${path}`, body: JSON.stringify(b) });
const wholeBody = (o = {}) => ({ delivery_package_id: PKG, package_id: PKG, delivery_group: false, express_company_code: 'yuantong', express_no: NEW_NO, ...o });
const unpackBody = (o = {}) => ({
    delivery_package_id: PKG, package_id: PKG, unpack_infos: [{ express_company_code: 'zto', express_no: NO1, sku_id_list: [A1, A2] }, { express_company_code: 'yuantong', express_no: NO2, sku_id_list: [A3] }],
    delivery_group: false, ...o,
});

test('the registry holds 整单 to the page\'s body: the un-shipped package, the order, delivery_group false, a carrier and a number (or the content), never a continue flag or the 商品识别码 form', () => {
    assert.equal(assertWriteRequest(post(WHOLE, wholeBody()), 'order.ship.whole').id, 'order.ship.whole');
    assert.equal(assertWriteRequest(post(WHOLE, wholeBody({ plan_info_id: 'PLAN-1' })), 'order.ship.whole').id, 'order.ship.whole');
    assert.equal(assertWriteRequest(post(WHOLE, wholeBody({ express_company_code: '小飞侠速递' })), 'order.ship.whole').id, 'order.ship.whole', 'a carrier code in Chinese');
    assert.equal(assertWriteRequest(post(WHOLE, wholeBody({ express_company_code: 'selfdelivery', express_no: CONTENT })), 'order.ship.whole').id, 'order.ship.whole');
    assert.equal(assertWriteRequest(post(WHOLE, wholeBody({ express_company_code: 'selfdelivery', express_no: 'c'.repeat(200) })), 'order.ship.whole').id, 'order.ship.whole');
    assert.equal(assertWriteRequest(post(WHOLE, wholeBody({ express_no: 'x'.repeat(64) })), 'order.ship.whole').id, 'order.ship.whole');
    for (const [why, bad, re] of [
        ['confirm_delivery', wholeBody({ confirm_delivery: true }), /confirm_delivery is a continue \/ bypass flag/],
        ['confirm_delivery false', wholeBody({ confirm_delivery: false }), /confirm_delivery is a continue/],
        ['bypass_express_no_verification', wholeBody({ bypass_express_no_verification: true }), /bypass_express_no_verification is a continue/],
        ['ignore_warning', wholeBody({ ignore_warning: true }), /ignore_warning is a continue/], ['ignore_notice', wholeBody({ ignore_notice: false }), /ignore_notice is a continue/],
        ['force', wholeBody({ force: true }), /force is a continue/], ['skip_check', wholeBody({ skip_check: true }), /skip_check is a continue/],
        ['is_confirm_delivery', wholeBody({ is_confirm_delivery: true }), /is_confirm_delivery is a continue/],
        ['the page\'s camelCase confirmDelivery', wholeBody({ confirmDelivery: true }), /confirmDelivery is a continue/], ['camelCase bypassExpressNoVerification', wholeBody({ bypassExpressNoVerification: true }), /bypassExpressNoVerification is a continue/],
        ['camelCase ignoreWarning', wholeBody({ ignoreWarning: true }), /ignoreWarning is a continue/], ['camelCase ignoreNotice', wholeBody({ ignoreNotice: false }), /ignoreNotice is a continue/],
        ['camelCase skipCheck', wholeBody({ skipCheck: true }), /skipCheck is a continue/], ['camelCase isConfirmDelivery', wholeBody({ isConfirmDelivery: true }), /isConfirmDelivery is a continue/],
        ['the 商品识别码 form', wholeBody({ sku_identify_code_info: { bar_code: '1' } }), /商品识别码.*not built/],
        ['an unknown key', wholeBody({ extra: 1 }), /body key\(s\) extra/], ['camelCase keys', { deliveryPackageId: PKG, packageId: PKG, deliveryGroup: false, expressCompanyCode: 'zto', expressNo: NO1 }, /package_id must be/],
        ['no package', wholeBody({ package_id: undefined }), /package_id must be/], ['a bad package', wholeBody({ package_id: 'a b' }), /package_id must be/],
        ['no delivery package (the preview\'s null)', wholeBody({ delivery_package_id: null }), /delivery_package_id must be/], ['an empty delivery package', wholeBody({ delivery_package_id: '' }), /delivery_package_id must be/],
        ['delivery_group true', wholeBody({ delivery_group: true }), /delivery_group must be false/], ['no delivery_group', wholeBody({ delivery_group: undefined }), /delivery_group must be false/],
        ['a bad plan id', wholeBody({ plan_info_id: 'a b' }), /plan_info_id must be/], ['a null plan id', wholeBody({ plan_info_id: null }), /plan_info_id must be/],
        ['an empty plan id', wholeBody({ plan_info_id: '' }), /plan_info_id must be/],
        ['no carrier', wholeBody({ express_company_code: undefined }), /express_company_code must be a carrier code/], ['a carrier with a space', wholeBody({ express_company_code: 'a b' }), /carrier code/],
        ['a 41-character carrier', wholeBody({ express_company_code: 'a'.repeat(41) }), /carrier code/], ['no number', wholeBody({ express_no: undefined }), /express_no must be a non-empty text/],
        ['an empty number', wholeBody({ express_no: '' }), /non-empty text/], ['a number with a space', wholeBody({ express_no: 'a b' }), /must not contain spaces/],
        ['a 65-character number', wholeBody({ express_no: 'x'.repeat(65) }), /at most 64/], ['a number number', wholeBody({ express_no: 5 }), /non-empty text/],
        ['a blank content', wholeBody({ express_company_code: 'selfdelivery', express_no: '   ' }), /must not be blank/],
        ['a 201-character content', wholeBody({ express_company_code: 'selfdelivery', express_no: 'c'.repeat(201) }), /takes 200/],
        ['the unpack form\'s list', wholeBody({ unpack_infos: [] }), /body key\(s\) unpack_infos/],
    ]) assert.throws(() => assertWriteRequest(post(WHOLE, bad), 'order.ship.whole'), (e) => refused(e) && re.test(e.message), why);
    assert.throws(() => assertWriteRequest({ method: 'PUT', url: `https://ark.xiaohongshu.com${WHOLE}`, body: JSON.stringify(wholeBody()) }, 'order.ship.whole'), refused);
    assert.throws(() => assertWriteRequest({ method: 'POST', url: `https://ark.xiaohongshu.com${WHOLE}?x=1`, body: JSON.stringify(wholeBody()) }, 'order.ship.whole'), refused, 'no query');
    assert.throws(() => assertWriteRequest(post(UNPACK, wholeBody()), 'order.ship.whole'), refused, 'the other form\'s path');
    assert.throws(() => assertWriteRequest(post(WHOLE, wholeBody()), 'order.ship.unpack'), refused);
    assert.throws(() => assertWriteRequest(post(WHOLE, [1]), 'order.ship.whole'), refused);
});

test('the registry holds 拆包 to the page\'s body: 1 to 50 waybills of exactly three keys, each with 1 to 200 SKUs, every SKU once, every waybill once; the same flags and form refused', () => {
    assert.equal(assertWriteRequest(post(UNPACK, unpackBody()), 'order.ship.unpack').id, 'order.ship.unpack');
    assert.equal(assertWriteRequest(post(UNPACK, unpackBody({ plan_info_id: 'PLAN-1' })), 'order.ship.unpack').id, 'order.ship.unpack');
    const one = (o = {}) => ({ express_company_code: 'zto', express_no: NO1, sku_id_list: [A1], ...o });
    assert.equal(assertWriteRequest(post(UNPACK, unpackBody({ unpack_infos: [one({ express_company_code: 'selfdelivery', express_no: CONTENT })] })), 'order.ship.unpack').id, 'order.ship.unpack');
    assert.equal(assertWriteRequest(post(UNPACK, unpackBody({ unpack_infos: Array.from({ length: 50 }, (_, i) => one({ express_no: `N${i}`, sku_id_list: [`S${i}`] })) })), 'order.ship.unpack').id, 'order.ship.unpack');
    assert.equal(assertWriteRequest(post(UNPACK, unpackBody({ unpack_infos: [one({ sku_id_list: Array.from({ length: 200 }, (_, i) => `S${i}`) })] })), 'order.ship.unpack').id, 'order.ship.unpack');
    for (const [why, bad, re] of [
        ['confirm_delivery', unpackBody({ confirm_delivery: true }), /confirm_delivery is a continue/], ['bypass', unpackBody({ bypass_express_no_verification: true }), /bypass_express_no_verification is a continue/],
        ['force', unpackBody({ force: true }), /force is a continue/], ['camelCase confirmDelivery', unpackBody({ confirmDelivery: true }), /confirmDelivery is a continue/],
        ['the 商品识别码 form', unpackBody({ sku_identify_code_info: {} }), /商品识别码/], ['an unknown key', unpackBody({ extra: 1 }), /body key\(s\) extra/],
        ['no delivery package', unpackBody({ delivery_package_id: undefined }), /delivery_package_id must be/], ['the preview\'s null', unpackBody({ delivery_package_id: null }), /delivery_package_id must be/],
        ['delivery_group true', unpackBody({ delivery_group: true }), /delivery_group must be false/], ['a bad plan id', unpackBody({ plan_info_id: 5 }), /plan_info_id must be/],
        ['no list', unpackBody({ unpack_infos: undefined }), /list of 1 to 50 waybills/], ['an empty list', unpackBody({ unpack_infos: [] }), /list of 1 to 50 waybills/],
        ['a text list', unpackBody({ unpack_infos: 'x' }), /list of 1 to 50/], ['51 waybills', unpackBody({ unpack_infos: Array.from({ length: 51 }, (_, i) => one({ express_no: `N${i}`, sku_id_list: [`S${i}`] })) }), /1 to 50 waybills/],
        ['a null entry', unpackBody({ unpack_infos: [null] }), /unpack_infos\[0\]: an entry must be an object/], ['a list entry', unpackBody({ unpack_infos: [[]] }), /an entry must be an object/],
        ['an entry key the page does not send', unpackBody({ unpack_infos: [one({ confirm_delivery: true })] }), /entry carries confirm_delivery/],
        ['a camelCase entry', unpackBody({ unpack_infos: [{ expressCompanyCode: 'zto', expressNo: NO1, skuIdList: [A1] }] }), /entry carries expressCompanyCode, expressNo, skuIdList|express_company_code must be/],
        ['no carrier', unpackBody({ unpack_infos: [one({ express_company_code: undefined })] }), /unpack_infos\[0\]: express_company_code must be/],
        ['a number with a space', unpackBody({ unpack_infos: [one({ express_no: 'a b' })] }), /unpack_infos\[0\]: express_no must not contain spaces/],
        ['no SKUs', unpackBody({ unpack_infos: [one({ sku_id_list: [] })] }), /sku_id_list must be a list of 1 to 200/], ['SKUs that are not a list', unpackBody({ unpack_infos: [one({ sku_id_list: A1 })] }), /sku_id_list must be a list/],
        ['201 SKUs', unpackBody({ unpack_infos: [one({ sku_id_list: Array.from({ length: 201 }, (_, i) => `S${i}`) })] }), /1 to 200/], ['a SKU that is a number', unpackBody({ unpack_infos: [one({ sku_id_list: [5] })] }), /SKU ids/],
        ['a SKU with a space', unpackBody({ unpack_infos: [one({ sku_id_list: ['a b'] })] }), /SKU ids/],
        ['a SKU on two waybills', unpackBody({ unpack_infos: [one(), one({ express_no: NO2 })] }), /SKU SKU00000000000000000A1 is on two waybills/],
        ['a SKU twice on one', unpackBody({ unpack_infos: [one({ sku_id_list: [A1, A1] })] }), /is on two waybills \(or twice on one\)/],
        ['the same waybill twice', unpackBody({ unpack_infos: [one(), one({ sku_id_list: [A2] })] }), /unpack_infos\[1\]: the same carrier and waybill number as another entry/],
        ['the whole form\'s keys', unpackBody({ express_no: NO1 }), /body key\(s\) express_no/],
    ]) assert.throws(() => assertWriteRequest(post(UNPACK, bad), 'order.ship.unpack'), (e) => refused(e) && re.test(e.message), why);
    // the same number under another carrier is another waybill
    assert.equal(assertWriteRequest(post(UNPACK, unpackBody({ unpack_infos: [one(), one({ express_company_code: 'yuantong', sku_id_list: [A2] })] })), 'order.ship.unpack').id, 'order.ship.unpack');
});

test('the registry\'s entries: buyer-contact, no revocation (the undo is the waybill correction), read through the order, not yet live, signed as the orders frontend; the writes are not reads and the small reads are', () => {
    for (const [id, path] of [['order.ship.whole', WHOLE], ['order.ship.unpack', UNPACK]]) {
        const e = writeEntry(id);
        assert.deepEqual([e.risk, e.undo, e.read, e.live, e.method, e.path], [RISK.BUYER_CONTACT, 'order.express.update', 'order', null, 'POST', path], id);
        assert.equal(e.http, undefined, `${id} has not been accepted over HTTP`);
        assert.equal(isReadRequest('POST', path, '{}'), false, `${id} is not a read`);
        assert.equal(profileForPath(path).appId, 'fulfillmentorderark', id);
        assert.match(e.note, /没有「撤销发货」接口|没有撤销发货接口/);
    }
    assert.deepEqual(ship.WRITE_IDS, ['order.ship.whole', 'order.ship.unpack']);
    // the reads the command makes are registered reads, with the bodies the page sends
    assert.equal(isReadRequest('POST', UNSHIPPED, JSON.stringify(unshippedBody(PKG))), true);
    assert.equal(isReadRequest('POST', ROUTE, JSON.stringify(routeBody(PKG))), true);
    assert.equal(isReadRequest('POST', GRAY), true);
    assert.equal(isReadRequest('POST', DETAIL), true);
    assert.equal(isReadRequest('POST', COMPANIES), true);
    assert.equal(isReadRequest('POST', '/api/edith/fulfillment/pre_check_before_delivery', '{}'), false, 'the pre-check is not called: not registered');
    assert.equal(isReadRequest('POST', '/api/edith/fulfillment/order/resendallocatexpresselivery', '{}'), false);
});

// ════════ the command: preview ════════

test('preview: the exact request with the number masked, nothing read, nothing sent; 整单 for one waybill of every SKU, 拆包 for named SKUs; --raw shows the numbers and marks the result sensitive', async () => {
    const whole = await run({ execute: false }, {});
    assert.deepEqual([whole.h.seen.length, whole.r.executed, whole.r.summary.overall, whole.r.write.id, whole.r.write.risk, whole.r.write.validatedLive], [0, false, 'PREVIEW_ONLY', 'order.ship.whole', 'buyer-contact', false]);
    assert.deepEqual(whole.it.request, {
        method: 'POST', url: `https://ark.xiaohongshu.com${WHOLE}`, headers: { 'bill-type': 'xhs', 'Content-Type': 'application/json;charset=UTF-8' },
        body: { delivery_package_id: null, package_id: PKG, delivery_group: false, express_company_code: 'yuantong', express_no: '***9012' },
    });
    assert.deepEqual(whole.r.waybills, [{ expressCompanyCode: 'yuantong', expressNoTail: '***9012', skuIds: 'every SKU the order has not shipped yet' }]);
    assert.deepEqual([whole.r.object, whole.r.packageId, whole.r.delivery, whole.r.mode], ['order-ship', PKG, 'logistics', 'single']);
    assert.equal(JSON.stringify(whole.r).includes(NEW_NO), false, 'the number is not in the result');
    assert.match(whole.r.note, /^nothing was read or sent\. With --execute the order is read first and the page's own gates applied; delivery_package_id \(and plan_info_id\) come from the order\. --check shows the request now\./);
    assert.equal(whole.r.form, 'whole');
    assert.match(whole.it.undo, /^a shipment cannot be revoked/);
    assert.equal(whole.out.exitCode, 0);
    assert.equal(whole.out.sensitive, undefined);
    // the null the preview cannot know is refused by the guard — the preview is not a request that could be sent
    assert.throws(() => assertWriteRequest({ method: 'POST', url: whole.it.request.url, body: JSON.stringify(whole.it.request.body) }, 'order.ship.whole'), refused);

    const split = await run({ 'express-company-code': undefined, 'express-no': undefined, split: [`zto/${NO1}:${A1},${A2}`, `yuantong/${NO2}:${A3}`], execute: false }, {});
    assert.equal(split.r.write.id, 'order.ship.unpack');
    assert.equal(split.it.request.url, `https://ark.xiaohongshu.com${UNPACK}`);
    assert.deepEqual(split.it.request.body, {
        delivery_package_id: null, package_id: PKG,
        unpack_infos: [{ express_company_code: 'zto', express_no: '***0001', sku_id_list: [A1, A2] }, { express_company_code: 'yuantong', express_no: '***0002', sku_id_list: [A3] }], delivery_group: false,
    });
    assert.deepEqual([split.r.mode, split.h.seen.length, split.r.form], ['split', 0, 'unpack']);
    const skus = await run({ skus: [`${A1},${A2}`, A3], execute: false }, {});
    assert.deepEqual(skus.it.request.body.unpack_infos, [{ express_company_code: 'yuantong', express_no: '***9012', sku_id_list: [A1, A2, A3] }]);

    const raw = await run({ raw: true }, {});
    assert.equal(raw.it.request.body.express_no, NEW_NO);
    assert.equal(raw.out.sensitive, true);
    assert.match(raw.h.notes.join('\n'), /\[RAW\].*in full/);
    assert.equal(raw.r.waybills[0].expressNoTail, '***9012', 'even then the header carries the last four only');
});

test('preview of 无物流发货: selfdelivery and the content as typed (the buyer reads it, so the preview shows it whole), the content\'s length in the header; no number is masked', async () => {
    const { it, r, out } = await run({ 'express-company-code': undefined, 'express-no': undefined, 'no-logistics': true, content: CONTENT });
    assert.deepEqual(it.request.body, { delivery_package_id: null, package_id: PKG, delivery_group: false, express_company_code: 'selfdelivery', express_no: CONTENT });
    assert.deepEqual([r.delivery, r.waybills[0].expressCompanyCode, r.waybills[0].contentLength, 'expressNoTail' in r.waybills[0]], ['no-logistics', 'selfdelivery', [...CONTENT].length, false]);
    assert.equal(out.sensitive, undefined);
    assert.match(it.undo, /页面的 修改运单|page's 修改运单/);
});

// ════════ the command: --check (a preview that reads) ════════

test('--check: the order is read as --execute would read it (the page\'s bodies and headers), every gate applied, the request settled with the real ids — and NOTHING is sent', async () => {
    const { r, it, h, st, out } = await run({ check: true }, { skus: [A1, A2] });
    assert.deepEqual(seq(h), READS);
    assert.deepEqual(st.writes, []);
    assert.deepEqual(st.detailBodies, [{ package_id: PKG, need_sku_electronic_pick_status: true }]);
    assert.deepEqual(st.companiesBody, { send_from: '001', package_id_list: [PKG], plan_info_id: 'PLAN-1' });
    assert.deepEqual(Object.keys(st.companiesBody), ['send_from', 'package_id_list', 'plan_info_id']);
    assert.deepEqual(st.unshippedBodies, [{ package_id: PKG, after_sale_types: [4, 5], after_sale_status_list: [0, 1] }]);
    assert.deepEqual(st.routeBody, { order_id: PKG });
    // headers: the orders wrapper on the three small reads; the launcher's own posts (detail, carriers) none
    const by = Object.fromEntries(h.seen.map((s) => [s.pathname, 'bill-type' in s.headers ? s.headers['bill-type'] : null]));
    assert.deepEqual(by, { [DETAIL]: null, [UNSHIPPED]: 'xhs', [COMPANIES]: null, [GRAY]: 'xhs', [ROUTE]: 'xhs' });
    assert.deepEqual([r.executed, r.summary.overall, it.outcome, out.exitCode, r.write.id], [false, 'PREVIEW_ONLY', 'PREVIEW', 0, 'order.ship.whole']);
    assert.deepEqual(it.request.body, {
        delivery_package_id: PKG, package_id: PKG, delivery_group: false, express_company_code: 'yuantong', express_no: '***9012', plan_info_id: 'PLAN-1',
    });
    assert.deepEqual(r.check.executeWould, { outcome: 'SEND', write: 'order.ship.whole', form: 'whole', skusSent: 2, skusLeft: 0, deliveryPackageId: PKG });
    assert.deepEqual(r.check.order, { status: '待配货 (4)', logistics: 'auto', logisticsType: 7, deliveryPackageId: PKG, unshippedSkus: [A1, A2], tags: ['TAG_ONE'], planInfoStated: true });
    assert.deepEqual(r.check.pendingAftersaleApplications, { count: 0, returnsIds: [], fieldNames: [] });
    assert.equal(r.check.pageRoute.hitGray, true);
    assert.equal(r.check.pageRoute.defaultTab, 'ONLINE_ORDER');
    assert.match(r.check.pageRoute.note, /would open the 发货中心 in a new tab \(default tab ONLINE_ORDER\); this command sends the 自己联系物流 request itself, with the same body/);
    assert.match(r.note, /the order was read \(read only\); nothing was sent/);
    assert.deepEqual(h.notes, ['[READ] --check: reading the order, its pending 未发货仅退款 applications, the carrier list and the page\'s route advice (read only); nothing is sent']);
    assert.equal(JSON.stringify(r).includes(NEW_NO), false);
    assert.equal(JSON.stringify(r).includes('SECRET'), false);
});

test('--check with several waybills and a part shipment settles 拆包 and says what stays; it says STATE_CONFLICT with the reason when --execute would refuse, and what it stops reading after', async () => {
    const split = await run({ 'express-company-code': undefined, 'express-no': undefined, split: [`zto/${NO1}:${A1},${A2}`, `yuantong/${NO2}:${A3}`], check: true }, { skus: [A1, A2, A3, A4] });
    assert.deepEqual(split.r.check.executeWould, { outcome: 'SEND', write: 'order.ship.unpack', form: 'unpack', skusSent: 3, skusLeft: 1, deliveryPackageId: PKG });
    assert.equal(split.r.write.id, 'order.ship.unpack');
    assert.equal(split.it.request.url, `https://ark.xiaohongshu.com${UNPACK}`);
    assert.deepEqual(split.it.request.body.unpack_infos.map((e) => e.sku_id_list), [[A1, A2], [A3]]);
    assert.equal(split.it.request.body.plan_info_id, 'PLAN-1');

    const conflict = await run({ check: true }, { status: 6 });
    assert.deepEqual(conflict.r.check.executeWould, { outcome: 'STATE_CONFLICT', why: conflict.r.check.executeWould.why });
    assert.match(conflict.r.check.executeWould.why, /this order is 已发货未签收 \(6\)/);
    assert.deepEqual(seq(conflict.h), [DETAIL_SEQ], 'nothing more is read once the order is not shippable');
    assert.equal(conflict.r.check.order.status, '已发货未签收 (6)');
    assert.equal(conflict.r.check.pendingAftersaleApplications, undefined);
    const done = await run({ check: true }, { skus: [A1], shipped: [{ id: A1, company: 'yuantong', no: NEW_NO }], status: 6 });
    assert.deepEqual(done.r.check.executeWould, { outcome: 'NO_CHANGE_NEEDED', why: 'every SKU asked for already shows this carrier and waybill' });
    const notThere = await run({ check: true }, { notFound: true });
    assert.match(notThere.r.check.executeWould.why, /is not found/);
    assert.equal(notThere.r.check.order, undefined);
    const gate = await run({ check: true }, { pending: [{ returns_id: 'R1' }] });
    assert.match(gate.r.check.executeWould.why, /pending 未发货仅退款 application\(s\) \(R1\).*--ack-unshipped-aftersale/);
    assert.deepEqual(seq(gate.h), [DETAIL_SEQ, 'POST after-sales/get_unshipped_aftersale/v1']);
    assert.deepEqual(gate.r.check.pendingAftersaleApplications, { count: 1, returnsIds: ['R1'], fieldNames: ['returns_id'] });
    // a refused order is not settled: the request shown is the preview's, with the ids the order was never asked for left null
    assert.equal(gate.it.request.body.delivery_package_id, null);
    assert.equal('plan_info_id' in gate.it.request.body, false);
    assert.equal(gate.r.check.executeWould.outcome, 'STATE_CONFLICT');
    const unknown = await run({ check: true, 'express-company-code': 'nope' }, {});
    assert.match(unknown.r.check.executeWould.why, /"nope" is not in the platform's list/);
    assert.deepEqual(unknown.r.check.order, { status: '待配货 (4)', logistics: 'auto', logisticsType: 7, deliveryPackageId: PKG, unshippedSkus: [A1], tags: ['TAG_ONE'], planInfoStated: true }, 'the order is described even when the carrier is the reason');
    assert.equal(unknown.it.request.body.delivery_package_id, null, 'a refused order is not settled');
    assert.equal(unknown.r.check.executeWould.outcome, 'STATE_CONFLICT');
    assert.equal(gate.r.check.order.status, '待配货 (4)');
    assert.equal(gate.r.check.order.deliveryPackageId, PKG);
    assert.equal(seq(unknown.h).includes('POST fulfillment/delivery/revamp/gray'), false);
});

test('--check: the route advice is read only when the order may be shipped; a gray that is off asks no route; a read that fails there is reported and does not stop the check; --raw shows the numbers', async () => {
    const off = await run({ check: true }, { gray: false });
    assert.deepEqual(off.r.check.pageRoute, { hitGray: false });
    assert.equal(seq(off.h).includes('POST fulfillment/delivery/tab/route'), false);
    assert.equal(off.r.check.executeWould.outcome, 'SEND');
    const down = await run({ check: true }, { gray: 'fail' });
    assert.match(down.r.check.pageRoute.error, /gray down/);
    assert.equal(down.r.check.executeWould.outcome, 'SEND');
    const bad = await run({ check: true }, { routeAnswer: ok({}) });
    assert.match(bad.r.check.pageRoute.error, /default_tab/);
    assert.equal(bad.r.check.pageRoute.hitGray, true);
    const raw = await run({ check: true, raw: true }, {});
    assert.equal(raw.it.request.body.express_no, NEW_NO);
    assert.equal(raw.out.sensitive, true);
});

test('--check is read-only and never over direct HTTP; with --execute it is a usage error; a login that ended stops it', async () => {
    const both = harness(() => { throw new Error('nothing should be sent'); });
    await assert.rejects(() => ship.run({ 'package-id': PKG, 'express-company-code': 'zto', 'express-no': NO1, check: true, execute: true }, both.ctx), (e) => usage(e) && /--check is a preview that reads/.test(e.message));
    assert.equal(both.seen.length, 0);
    const http = harness(() => { throw new Error('nothing should be sent'); });
    await assert.rejects(() => ship.run({ 'package-id': PKG, 'express-company-code': 'zto', 'express-no': NO1, check: true, transport: 'http' }, http.ctx), usage);
    http.ctx.env = { XHS_TRANSPORT: 'http' };
    await assert.rejects(() => ship.run({ 'package-id': PKG, 'express-company-code': 'zto', 'express-no': NO1, check: true }, http.ctx), usage);
    assert.deepEqual([http.seen.length, http.notes], [0, []]);
    // a login that ended is the platform's 401 and stops: the error is the command's (exit 77), and no second request goes out
    const seen = [];
    const ctx = {
        env: {}, now: () => NOW, note: () => {}, sleep: async () => {},
        transportFactory: () => new HttpTransport({
            session, note: () => {},
            send: async (r) => { seen.push(new URL(r.url).pathname); return { statusCode: 401, headers: {}, body: JSON.stringify({ code: -101, success: false, msg: '登录已过期' }) }; },
        }),
    };
    await assert.rejects(() => ship.run({ 'package-id': PKG, 'express-company-code': 'zto', 'express-no': NO1, check: true }, ctx), (e) => e.exitCode === 77);
    assert.deepEqual(seen, [DETAIL]);
});

// ════════ the command: --execute ════════

test('execute 整单: the order, the pending applications, the carriers, the route, ONE order_delivering_api as the page sends it, the order again → VERIFIED_SUCCESS; the headers, the masks and the way back', async () => {
    const { r, it, h, st, out } = await run({ execute: true }, { skus: [A1, A2] });
    assert.deepEqual(seq(h), [...READS, WRITE_WHOLE, DETAIL_SEQ], 'five reads, the write, the order again');
    const sent = h.seen[5];
    assert.equal(sent.pathname, WHOLE);
    assert.deepEqual(Object.keys(sent.body), ['delivery_package_id', 'package_id', 'delivery_group', 'express_company_code', 'express_no', 'plan_info_id']);
    assert.deepEqual(sent.body, wholeBody({ plan_info_id: 'PLAN-1' }));
    assert.equal(sent.headers['bill-type'], 'xhs', 'the orders wrapper puts it on the write');
    assert.deepEqual(st.detailBodies, [{ package_id: PKG, need_sku_electronic_pick_status: true }, { package_id: PKG, need_sku_electronic_pick_status: true }]);
    assert.deepEqual([it.outcome, out.exitCode, st.writes.length, it.targetId, r.summary.overall, r.executed, r.write.id, r.write.validatedLive], ['VERIFIED_SUCCESS', 0, 1, PKG, 'VERIFIED', true, 'order.ship.whole', false]);
    assert.deepEqual(it.readBack.matched, ['orderStatus', A1, A2], 'the order\'s status and every SKU sent');
    assert.deepEqual([it.readBack.mismatched, it.readBack.unverified], [[], []]);
    assert.deepEqual(it.readBack.info, { orderStatus: 6, orderStatusDesc: '已发货未签收' });
    assert.deepEqual(it.state, { shipment: { form: 'whole', skusSent: 2, skusLeft: 0, orderStatus: { before: 4, after: 6 } } });
    assert.deepEqual(it.answer.ok, true);
    assert.equal(it.undo, `a shipment cannot be revoked (no page has such a call): the buyer already sees it; a wrong waybill is corrected with xhs order-express-set --package-id ${PKG} --delivery-package-id D100000000000000001 --express-company-code <carrier> --express-no <number> --execute`);
    assert.deepEqual(r.pageRoute, { hitGray: true, defaultTab: 'ONLINE_ORDER', note: r.pageRoute.note });
    assert.match(r.pageRoute.note, /new tab/);
    assert.deepEqual(r.stopped, null);
    // what the result shows: the number by its last four, the buyer never
    const shown = JSON.stringify({ ...r, items: r.items.map(({ undo, ...x }) => x) });
    for (const secret of [NEW_NO, ...SECRETS]) assert.equal(shown.includes(secret), false, secret);
    assert.equal(it.request.body.express_no, '***9012');
    assert.equal(h.notes.length, 1);
    assert.match(h.notes[0], /^\[WRITE\] one order detail read, one pending-aftersale read, one carrier list read, the page's route advice, ONE order_delivering_api, one order detail read$/);
});

test('execute 拆包 with several waybills: the order says unpack, the body is the page\'s (every SKU once, the rest stays), the SKUs left are not touched → VERIFIED_SUCCESS; the way back names every delivery package', async () => {
    const { r, it, h, st } = await run({ 'express-company-code': undefined, 'express-no': undefined, split: [`zto/${NO1}:${A1},${A2}`, `yuantong/${NO2}:${A3}`], execute: true }, { skus: [A1, A2, A3, A4] });
    const sent = h.seen.find((s) => s.pathname === UNPACK);
    assert.deepEqual(Object.keys(sent.body), ['delivery_package_id', 'package_id', 'unpack_infos', 'delivery_group', 'plan_info_id']);
    assert.deepEqual(sent.body.unpack_infos.map((e) => Object.keys(e)), [['express_company_code', 'express_no', 'sku_id_list'], ['express_company_code', 'express_no', 'sku_id_list']]);
    assert.equal(sent.headers['bill-type'], 'xhs');
    assert.deepEqual([it.outcome, r.write.id, st.writes.length, st.writes[0].pathname], ['VERIFIED_SUCCESS', 'order.ship.unpack', 1, UNPACK]);
    assert.deepEqual(it.readBack.matched, ['orderStatus', A1, A2, A3]);
    assert.deepEqual(it.state.shipment, { form: 'unpack', skusSent: 3, skusLeft: 1, orderStatus: { before: 4, after: 55 } });
    assert.deepEqual(it.readBack.info, { orderStatus: 55, orderStatusDesc: '部分发货' });
    assert.equal(it.readBack.sideEffects, undefined);
    assert.deepEqual(st.items.map((i) => i.shipped), [true, true, true, false]);
    assert.match(it.undo, /--delivery-package-id D100000000000000001 .*   or   xhs order-express-set .* --delivery-package-id D200000000000000001 /);
    assert.deepEqual(r.items[0].request.body.unpack_infos.map((e) => e.express_no), ['***0001', '***0002']);
});

test('execute: one waybill for a subset of the SKUs is 拆包 with one entry (the rest stays); the SKUs left of a 部分发货 order, named, are 拆包 as well — the page\'s rule; unnamed or all named, the order is refused', async () => {
    const part = await run({ skus: [A2], execute: true }, { skus: [A1, A2, A3] });
    assert.deepEqual(part.h.seen.find((s) => s.pathname === UNPACK).body.unpack_infos, [{ express_company_code: 'yuantong', express_no: NEW_NO, sku_id_list: [A2] }]);
    assert.deepEqual([part.it.outcome, part.r.write.id, part.it.state.shipment.skusLeft], ['VERIFIED_SUCCESS', 'order.ship.unpack', 2]);
    const cfg = { skus: [A1, A2], shipped: [{ id: A1, company: 'zto', no: NO1 }], status: 55 };
    const rest = await run({ skus: [A2], execute: true }, cfg);
    assert.deepEqual(rest.h.seen.find((s) => s.pathname === UNPACK).body.unpack_infos, [{ express_company_code: 'yuantong', express_no: NEW_NO, sku_id_list: [A2] }]);
    assert.deepEqual([rest.it.outcome, rest.r.write.id, rest.it.state.shipment.orderStatus], ['VERIFIED_SUCCESS', 'order.ship.unpack', { before: 55, after: 6 }]);
    assert.equal(rest.st.items.find((i) => i.id === A1).no, NO1, 'the SKU shipped before is as it was');
    // without --skus the options say 整单, which the page does not do for this order: nothing is sent (the write id was the preview's)
    const unnamed = await run({ execute: true }, cfg);
    assert.deepEqual([unnamed.it.outcome, unnamed.st.writes.length, unnamed.r.write.id], ['STATE_CONFLICT', 0, 'order.ship.whole']);
    assert.match(unnamed.it.detail, /name the SKUs that are left with --skus \(SKU00000000000000000A2\)/);
    // every SKU of an order that is not 部分发货 named on one waybill: the page sends 整单
    const everything = await run({ skus: [A1, A2], execute: true }, { skus: [A1, A2] });
    assert.deepEqual([everything.it.outcome, everything.st.writes.length, everything.r.write.id], ['STATE_CONFLICT', 0, 'order.ship.unpack']);
    assert.match(everything.it.detail, /those SKUs are all the order has not shipped yet.*say it without --skus/);
});

test('execute 无物流发货: selfdelivery and the content in express_no, no carrier list read, the content is not masked; the way back says it can only be changed in the page', async () => {
    const over = { [A1]: { support_no_logistics_delivery: true } };
    const { r, it, h, st } = await run({ 'express-company-code': undefined, 'express-no': undefined, 'no-logistics': true, content: CONTENT, execute: true }, { over });
    assert.deepEqual(seq(h), [DETAIL_SEQ, 'POST after-sales/get_unshipped_aftersale/v1', 'POST fulfillment/delivery/revamp/gray', 'POST fulfillment/delivery/tab/route', WRITE_WHOLE, DETAIL_SEQ]);
    assert.deepEqual(h.seen[4].body, { delivery_package_id: PKG, package_id: PKG, delivery_group: false, express_company_code: 'selfdelivery', express_no: CONTENT, plan_info_id: 'PLAN-1' });
    assert.deepEqual([it.outcome, st.writes.length], ['VERIFIED_SUCCESS', 1]);
    assert.deepEqual(it.readBack.matched, ['orderStatus', A1]);
    assert.equal(it.request.body.express_no, CONTENT);
    assert.match(it.undo, /无物流发货 content can be changed in the page's 修改运单/);
    assert.equal(h.notes[0].includes('carrier list read'), false);
    assert.equal(r.waybills[0].contentLength, [...CONTENT].length);
    // the read-back compares the content by digest: another content is a mismatch that prints neither
    const ignore = await run({ 'express-company-code': undefined, 'express-no': undefined, 'no-logistics': true, content: CONTENT, execute: true }, { over, ignore: true });
    assert.equal(ignore.it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(ignore.it.readBack.mismatched, [
        { field: 'orderStatus', requested: 6, observed: 4 },
        { field: A1, requested: { shipped: true, companyCode: 'selfdelivery', expressNoDigest: numberDigest(CONTENT) }, observed: { shipped: false } },
    ]);
});

test('refused before sending (STATE_CONFLICT), each in the page\'s or the platform\'s words, with nothing written and no more reads than needed', async () => {
    const cases = [
        ['an order that is shipped (6)', { status: 6 }, /this order is 已发货未签收 \(6\)/, 1],
        ['logistics that is not auto / bonded', { head: { logistics: 'self' } }, /logistics auto \/ bonded only/, 1],
        ['a card order', { head: { order_tag_info_list: [{ code: 'VIRTUAL_COUPON' }] } }, /卡券订单仅支持三方系统发货/, 1],
        ['an API recharge order', { head: { order_tag_list: ['API_RECHARGE'] } }, /API_RECHARGE/, 1],
        ['a virtual recharge order', { head: { logistics_type: 52 } }, /虚拟充值订单/, 1],
        ['a QIC order', { head: { qic_info: { check_result: 1 } } }, /QIC/, 1],
        ['an order that asks for 商品识别码', { head: { order_tag_list: ['DRONE_ORDER'] } }, /商品识别码/, 1],
        ['a SKU the server will not ship', { over: { [A1]: { can_ship: false, cannot_ship_reason: '已退款' } } }, /can_ship is false: 已退款/, 1],
        ['a SKU in 售后完成', { over: { [A1]: { after_sale_status: 3 } } }, /售后完成/, 1],
        ['a SKU already printed', { over: { [A1]: { electronic_pick_status: 1 } } }, /电子面单打单/, 1],
        ['pending applications', { pending: [{ returns_id: 'R1' }, { returns_id: 'R2' }] }, /2 pending 未发货仅退款 application\(s\) \(R1, R2\).*reject them.*--ack-unshipped-aftersale/, 2],
        ['a carrier the platform does not list for the order', { carriers: [{ code: 'zto', name: '中通速递' }] }, /"yuantong" is not in the platform's list for this order \(1 carriers/, 3],
        ['an order that is not there', { notFound: true }, /is not found/, 1],
    ];
    for (const [why, cfg, re, reads] of cases) {
        const { r, st, out, h } = await run({ execute: true }, cfg);
        assert.deepEqual([r.items[0].outcome, st.writes.length, out.exitCode, r.summary.overall, h.seen.length], ['STATE_CONFLICT', 0, 1, 'REFUSED', reads], why);
        assert.match(r.items[0].detail, /^nothing was sent: /, why);
        assert.match(r.items[0].detail, re, why);
        assert.equal('undo' in r.items[0], false, `${why}: nothing was sent, so no way back is offered`);
        assert.equal(r.items[0].request.body.delivery_package_id, null, `${why}: a refused order is not settled: the row shows what the options say`);
    }
    const named = await run({ skus: [A3], execute: true }, { skus: [A1, A2] });
    assert.match(named.r.items[0].detail, /A3 is not in the un-shipped delivery package \(its SKUs: SKU00000000000000000A1, SKU00000000000000000A2\)/);
    const noLogistics = await run({ 'express-company-code': undefined, 'express-no': undefined, 'no-logistics': true, content: CONTENT, execute: true }, {});
    assert.match(noLogistics.r.items[0].detail, /does not support 无物流发货/);
    assert.equal(noLogistics.st.writes.length, 0);
});

test('pending 未发货仅退款 applications: --ack-unshipped-aftersale ships over them (the flag is the page\'s confirm dialog, it is not sent), and the read-back reports what became of them', async () => {
    const { r, it, h, st } = await run({ 'ack-unshipped-aftersale': true, execute: true }, { pending: [{ returns_id: 'R1', status: 1 }] });
    assert.deepEqual([it.outcome, st.writes.length], ['VERIFIED_SUCCESS', 1]);
    assert.deepEqual(st.writes[0].body, wholeBody({ plan_info_id: 'PLAN-1' }), 'no flag of the acknowledgement is in the request');
    assert.deepEqual(it.readBack.info, { orderStatus: 6, orderStatusDesc: '已发货未签收', pendingAftersaleApplications: { before: 1, after: 0 } });
    assert.deepEqual(r.pendingAftersaleApplications, { count: 1, returnsIds: ['R1'] });
    assert.equal(r.ackUnshippedAftersale, true);
    assert.equal(h.seen.filter((s) => s.pathname === UNSHIPPED).length, 2, 'read before and after');
    // the platform that keeps them: reported, not judged
    const kept = await run({ 'ack-unshipped-aftersale': true, execute: true }, { pending: [{ returns_id: 'R1' }], keepPending: true });
    assert.equal(kept.it.outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(kept.it.readBack.info.pendingAftersaleApplications, { before: 1, after: 1 });
    // an unreadable second read does not make the shipment unverified
    let reads = 0;
    const p = shipPlatform({ pending: [{ returns_id: 'R1' }] });
    const h2 = harness((r) => {
        if (r.pathname === UNSHIPPED) { reads += 1; if (reads === 2) return { code: -1, success: false, msg: '服务繁忙' }; }
        return p.handler(r);
    });
    const out = await ship.run({ 'package-id': PKG, 'express-company-code': 'yuantong', 'express-no': NEW_NO, 'ack-unshipped-aftersale': true, execute: true }, h2.ctx);
    assert.equal(out.result.items[0].outcome, 'VERIFIED_SUCCESS');
    assert.match(out.result.items[0].readBack.info.pendingAftersaleApplications.afterNotRead, /服务繁忙/);
    // a row of a shape nobody has seen is a changed answer: nothing is sent
    const odd = await run({ execute: true }, { unshippedAnswer: ok({ after_sales: ['x'] }) });
    assert.deepEqual([odd.it.outcome, odd.it.notSent, odd.st.writes.length], ['FAILED', true, 0]);
    assert.match(odd.it.detail, /^not sent: the current state could not be read \(.*after_sales\[0\] is not an object/);
});

test('already so → NO_CHANGE_NEEDED and only the order is read; an order shipped by someone else with another waybill is a conflict, not a second shipment', async () => {
    const same = await run({ execute: true }, { skus: [A1, A2], shipped: [{ id: A1, company: 'yuantong', no: NEW_NO }, { id: A2, company: 'yuantong', no: NEW_NO }], status: 6 });
    assert.deepEqual([same.it.outcome, same.st.writes.length, same.out.exitCode, seq(same.h), same.r.summary.overall], ['NO_CHANGE_NEEDED', 0, 0, [DETAIL_SEQ], 'NO_CHANGE']);
    assert.match(same.it.detail, /already at the requested value; nothing was sent/);
    const other = await run({ execute: true }, { skus: [A1], shipped: [{ id: A1, company: 'zto', no: NO1 }], status: 6 });
    assert.deepEqual([other.it.outcome, other.st.writes.length], ['STATE_CONFLICT', 0]);
    assert.match(other.it.detail, /this order is 已发货未签收 \(6\)/);
});

// ════════ the command: what the platform answers ════════

test('a platform that says ok without applying it → ACCEPTED_UNVERIFIED with each SKU as the order shows it, the reads repeated without re-sending, and the read-first recheck; the POST is sent once', async () => {
    const { r, it, h, st, out } = await run({ execute: true }, { skus: [A1, A2], ignore: true });
    assert.deepEqual([it.outcome, st.writes.length, out.exitCode, r.summary.overall], ['ACCEPTED_UNVERIFIED', 1, 1, 'UNCERTAIN']);
    assert.deepEqual(h.sleeps, [2000, 2000, 2000]);
    assert.equal(it.readBack.reads, 4);
    assert.deepEqual(it.readBack.mismatched.map((m) => m.field), ['orderStatus', A1, A2]);
    assert.deepEqual(it.readBack.mismatched[0], { field: 'orderStatus', requested: 6, observed: 4 });
    assert.deepEqual(it.readBack.mismatched[1], { field: A1, requested: { shipped: true, companyCode: 'yuantong', expressNoDigest: numberDigest(NEW_NO) }, observed: { shipped: false } });
    assert.equal(JSON.stringify(it.readBack).includes(NEW_NO), false, 'a digest, not the number');
    assert.match(it.detail, new RegExp(`read back differently: orderStatus, ${A1}, ${A2}`));
    assert.match(it.recheck, /^xhs order --package-id P100000000000000001 .*sends nothing when the order already shows exactly these waybills \(NO_CHANGE_NEEDED\)/);
    assert.match(it.undo, /^a shipment cannot be revoked/, 'something may have changed: the hint stays');
});

test('a waybill read back under another carrier or number is a mismatch that names neither number; the SKUs shipped as asked still match', async () => {
    const p = shipPlatform({ skus: [A1, A2] });
    const h = harness((r) => {
        const answer = p.handler(r);
        if (r.pathname === DETAIL && p.st.writes.length) {
            const pkg = answer.data.fulfillment_package;
            for (const s of pkg.skus) if (s.sku_id === A2) s.express_no = 'ZZ999999999999';
            for (const d of pkg.delivery_packages) for (const s of d.skus) if (s.sku_id === A2) s.express_no = 'ZZ999999999999';
        }
        return answer;
    });
    const out = await ship.run({ 'package-id': PKG, 'express-company-code': 'yuantong', 'express-no': NEW_NO, execute: true }, h.ctx);
    const it = out.result.items[0];
    assert.equal(it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual([it.readBack.matched, it.readBack.mismatched.map((m) => m.field)], [['orderStatus', A1], [A2]]);
    assert.equal(JSON.stringify(out.result).includes('ZZ999999999999'), false);
});

test('the answer\'s data.success false is the platform\'s no for the order and is read back all the same: not applied → FAILED with its words and no undo; applied anyway → OBSERVED_DESIRED_STATE', async () => {
    const failed = await run({ execute: true }, { ignore: true, data: { success: false, message: '运单号与快递公司不匹配' } });
    assert.equal(failed.it.outcome, 'FAILED');
    assert.match(failed.it.detail, /refused the object: 运单号与快递公司不匹配; the read-back shows the requested state was not reached/);
    assert.equal('undo' in failed.it, false);
    assert.equal(failed.st.writes.length, 1);
    const applied = await run({ execute: true }, { data: { success: false, message: '处理中' } });
    assert.equal(applied.it.outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(applied.it.detail, /failure rows do not mean nothing changed/);
    assert.match(applied.it.undo, /^a shipment cannot be revoked/);
    assert.equal(applied.out.exitCode, 1);
});

test('the platform says no at the top (402 / 403 / -22 / 401 / 404 / 204): sent ONCE with no continue flag, FAILED with its words and code, never retried, never read back as a change', async () => {
    for (const [code, page] of [[402, '发货确认 / 继续发货'], [403, '发货确认 / 继续发货'], [-22, '绕过单号校验'], [401, '发货失败 / 知道了'], [404, '发货失败 / 知道了'], [204, '订单状态已变']]) {
        const { r, st, out, h } = await run({ execute: true }, { answer: { code, success: false, msg: PROMPT_402 } });
        const it = r.items[0];
        assert.deepEqual([it.outcome, out.exitCode, r.summary.overall, st.writes.length, h.seen.length], ['FAILED', 1, 'FAILED', 1, 6], `code ${code}`);
        assert.equal(h.seen.filter((s) => s.pathname === DETAIL).length, 1, 'the order is not read again: the platform said no');
        assert.deepEqual([it.platformPrompt.code, it.platformPrompt.message, it.platformPrompt.page.includes(page)], [code, PROMPT_402, true], `code ${code}`);
        assert.match(it.detail, new RegExp(`code ${code}: ${PROMPT_402}`));
        assert.match(it.detail, /nothing was applied/);
        assert.equal(JSON.stringify(st.writes).includes('confirm_delivery'), false);
        assert.equal(JSON.stringify(st.writes).includes('bypass_express_no_verification'), false);
        assert.equal(it.notSent, undefined, 'the request WAS sent');
        assert.equal('undo' in it, false, `code ${code}: the platform said no, nothing changed: no way back is offered`);
    }
    // the platform's words may echo the number that was typed: it is shown by its last four characters there too (not with --raw)
    const echo = await run({ execute: true }, { answer: { code: 402, success: false, msg: `快递单号 ${NEW_NO} 可能有误` } });
    assert.equal(JSON.stringify(echo.r).includes(NEW_NO), false);
    assert.equal(echo.it.platformPrompt.message, '快递单号 ***9012 可能有误');
    assert.equal(echo.it.answer.message, '快递单号 ***9012 可能有误');
    assert.match(echo.it.detail, /code 402: 快递单号 \*\*\*9012 可能有误/);
    const echoRaw = await run({ execute: true, raw: true }, { answer: { code: 402, success: false, msg: `快递单号 ${NEW_NO} 可能有误` } });
    assert.equal(echoRaw.it.platformPrompt.message, `快递单号 ${NEW_NO} 可能有误`);
    assert.equal(echoRaw.out.sensitive, true);
    // success true next to code 100 (the page's "success with the platform's words") is not a "no": the order is read back, and the words that echo the number are masked as well
    const said = await run({ execute: true }, { answer: { code: 100, success: true, msg: `${NEW_NO} 已发货` } });
    assert.notEqual(said.it.outcome, 'FAILED');
    assert.match(said.it.detail, /code 100 \(\*\*\*9012 已发货\)/);
    assert.equal(JSON.stringify(said.r).includes(NEW_NO), false);
    const refusedRow = await run({ execute: true }, { ignore: true, data: { success: false, message: `${NEW_NO} 与快递公司不匹配` } });
    assert.equal(JSON.stringify(refusedRow.r).includes(NEW_NO), false);
    assert.match(refusedRow.it.detail, /refused the object: \*\*\*9012 与快递公司不匹配/);
    const other = await run({ execute: true }, { answer: { code: 500, success: false, msg: 'busy' } });
    assert.equal(other.it.outcome, 'FAILED');
    assert.equal(other.it.platformPrompt, undefined);
    assert.equal(other.it.detail, 'the platform said no: busy');
    assert.equal('undo' in other.it, false);
    // success true next to 402 is not the page's dialog (its request layer throws only for success false) and not a refusal either: the order is read back and the read-back decides
    const okish = await run({ execute: true }, { answer: { code: 402, success: true, msg: 'ok' } });
    assert.equal(okish.it.outcome, 'INDETERMINATE', 'the fake platform shipped nothing');
    assert.equal(okish.it.platformPrompt, undefined);
    assert.match(okish.it.detail, /said success with code 402.*the read-back decides/);
});

test('code 100 next to success true is the page\'s "success with the platform\'s words": not FAILED — the order is read back; nothing shipped there → INDETERMINATE with a way to read, shipped there → OBSERVED_DESIRED_STATE; sent once', async () => {
    const answer = { code: 100, success: true, msg: '发货成功，请提前将物流单号写在包裹上' };
    const none = await run({ execute: true }, { answer });
    assert.deepEqual([none.it.outcome, none.st.writes.length, none.out.exitCode, none.r.summary.overall], ['INDETERMINATE', 1, 1, 'UNCERTAIN']);
    assert.match(none.it.detail, /the platform said success with code 100 \(发货成功.*\), a code not seen with success; the read-back decides what is known/);
    assert.match(none.it.undo, /^a shipment cannot be revoked/, 'it may have shipped: the way back stays');
    assert.match(none.it.recheck, /^xhs order --package-id P100000000000000001/);
    assert.equal(none.it.platformPrompt, undefined);
    assert.equal(none.h.seen.filter((s) => s.pathname === DETAIL).length > 1, true, 'the order was read again after the send');
});

test('a detail that lags the write (the old state for a few reads) is read again, with a wait; one that stays stale through every wait is judged on the last read: ACCEPTED_UNVERIFIED; the POST is sent once', async () => {
    const lag = await run({ execute: true }, { lag: 2 });
    assert.deepEqual([lag.it.outcome, lag.st.writes.length, lag.it.readBack.reads, lag.h.sleeps], ['VERIFIED_SUCCESS', 1, 3, [2000, 2000]]);
    const stale = await run({ execute: true }, { lag: 4 });
    assert.deepEqual([stale.it.outcome, stale.st.writes.length, stale.it.readBack.reads, stale.h.sleeps], ['ACCEPTED_UNVERIFIED', 1, 4, [2000, 2000, 2000]]);
});

test('a SKU that was not sent and moved anyway → CHANGED_WITH_SIDE_EFFECT, reported without the number; an order status that is not what a shipment leaves → ACCEPTED_UNVERIFIED with the note', async () => {
    const move = (st) => { const it = st.items.find((x) => x.id === A3); it.shipped = true; it.company = 'zto'; it.no = 'ZT-MOVED'; };
    const side = await run({ skus: [A1], execute: true }, { skus: [A1, A2, A3], move });
    assert.equal(side.it.outcome, 'CHANGED_WITH_SIDE_EFFECT');
    assert.deepEqual(side.it.readBack.sideEffects, [`SKU ${A3}: shipped`]);
    assert.equal(side.out.exitCode, 1);
    assert.equal(JSON.stringify(side.r).includes('ZT-MOVED'), false);
    const odd = await run({ execute: true }, { statusAfter: 4 });
    assert.equal(odd.it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(odd.it.detail, /read back differently: orderStatus/);
    assert.deepEqual(odd.it.readBack.mismatched, [{ field: 'orderStatus', requested: 6, observed: 4 }]);
    assert.deepEqual(odd.it.readBack.matched, [A1], 'the SKU facts all matched');
    assert.equal(odd.it.readBack.reads, 4, 'the order\'s status is read again like any field while it differs');
    // a part shipment: 55 is what it leaves, and 6 is not
    const wrongPart = await run({ skus: [A1], execute: true }, { skus: [A1, A2], statusAfter: 6 });
    assert.deepEqual(wrongPart.it.readBack.mismatched, [{ field: 'orderStatus', requested: 55, observed: 6 }]);
    assert.equal(wrongPart.it.outcome, 'ACCEPTED_UNVERIFIED');
});

test('the read-back is about THIS order: an order that vanished, an answer about another package, an unreadable detail after the send are ACCEPTED_UNVERIFIED (the write was accepted), never a failure', async () => {
    const part = await run({ skus: [A1], execute: true }, { vanish: true, skus: [A1, A2] });
    assert.equal(part.it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.equal(part.it.readBack.sideEffects, undefined, 'the SKU that was not sent is not reported as moved: the order is just not there');
    const gone = await run({ execute: true }, { vanish: true });
    const emptyText = shipPlatform();
    const hEmpty = harness((r) => {
        const answer = emptyText.handler(r);
        if (r.pathname === DETAIL && emptyText.st.writes.length) return ok({ fulfillment_package: '' });
        return answer;
    });
    const outEmpty = await ship.run({ 'package-id': PKG, 'express-company-code': 'yuantong', 'express-no': NEW_NO, execute: true }, hEmpty.ctx);
    assert.equal(outEmpty.result.items[0].outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(outEmpty.result.items[0].detail, /sent and accepted, but the read-back failed \(.*no fulfillment_package object/);
    assert.deepEqual([gone.it.outcome, gone.st.writes.length], ['ACCEPTED_UNVERIFIED', 1]);
    assert.match(gone.it.detail, /the order was not found in the read-back/);
    assert.match(gone.it.detail, new RegExp(`not found in the read-back: orderStatus, ${A1}`));
    assert.equal(gone.it.readBack.sideEffects, undefined, 'no side effects are invented from a missing order');
    const down = await run({ execute: true }, { detailAnswer: { code: -1, success: false, msg: '服务端处理失败' } });
    assert.equal(down.it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(down.it.detail, /sent and accepted, but the read-back failed/);
    assert.match(down.it.recheck, /xhs order --package-id/);
    const p = shipPlatform();
    const h = harness((r) => {
        const answer = p.handler(r);
        if (r.pathname === DETAIL && p.st.writes.length) answer.data.fulfillment_package.package_id = 'P999';
        return answer;
    });
    const out = await ship.run({ 'package-id': PKG, 'express-company-code': 'yuantong', 'express-no': NEW_NO, execute: true }, h.ctx);
    assert.equal(out.result.items[0].outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(out.result.items[0].detail, /read-back failed.*not the one asked for/);
});

test('what cannot be read before sending stops the run (FAILED, not sent) with the reason; another order\'s answer is never judged on; a changed shape is a SCHEMA_MISMATCH row', async () => {
    const cases = [
        ['an answer about another package', { otherPackage: 'P999' }, /not the one asked for/],
        ['no logistics_type', { head: { logistics_type: undefined } }, /logistics_type is not stated/],
        ['a SKU without can_ship', { over: { [A1]: { can_ship: undefined } } }, /no true \/ false can_ship/],
        ['no carrier list', { companiesAnswer: ok({ not: 'a list' }) }, /not a list/],
        ['a carrier list with a duplicate', { companiesAnswer: ok([{ code: 'zto', name: 'a' }, { code: 'zto', name: 'b' }]) }, /listed twice/],
        ['pending applications that are no list', { unshippedAnswer: ok({}) }, /after_sales is not a list/],
        ['a platform error on a gate read', { unshippedAnswer: { code: -1, success: false, msg: '服务端处理失败' } }, /服务端处理失败/],
    ];
    for (const [why, cfg, re] of cases) {
        const { it, st, out } = await run({ execute: true }, cfg);
        assert.deepEqual([it.outcome, it.notSent, st.writes.length, out.exitCode], ['FAILED', true, 0, 1], why);
        assert.match(it.detail, /^not sent: the current state could not be read \(/, why);
        assert.match(it.detail, re, why);
    }
    const empty = harness((r) => (r.pathname === DETAIL ? ok({ fulfillment_package: '' }) : (() => { throw new Error(`unexpected ${r.pathname}`); })()));
    const out = await ship.run({ 'package-id': PKG, 'express-company-code': 'yuantong', 'express-no': NEW_NO, execute: true }, empty.ctx);
    assert.deepEqual([out.result.items[0].outcome, out.result.items[0].notSent], ['FAILED', true]);
    assert.match(out.result.items[0].detail, /no fulfillment_package object/);
});

test('the route advice never stops a shipment — it is only reported; a read that fails there is in the result as its error', async () => {
    const down = await run({ execute: true }, { gray: 'fail' });
    assert.equal(down.it.outcome, 'VERIFIED_SUCCESS');
    assert.match(down.r.pageRoute.error, /gray down/);
    const off = await run({ execute: true }, { gray: false });
    assert.deepEqual(off.r.pageRoute, { hitGray: false });
    assert.equal(off.st.reads.includes(ROUTE), false);
});

test('a login that ends during the route advice stops the run — only a platform error or a changed shape there is reported and passed over', async () => {
    const p = shipPlatform();
    const seen = [];
    const ctx = {
        env: {}, now: () => NOW, note: () => {}, sleep: async () => {},
        transportFactory: () => new HttpTransport({
            session, note: () => {},
            send: async (r) => {
                const u = new URL(r.url);
                seen.push(u.pathname);
                if (u.pathname === GRAY) return { statusCode: 401, headers: {}, body: JSON.stringify({ code: -101, success: false, msg: '登录已过期' }) };
                return { statusCode: 200, headers: {}, body: JSON.stringify(p.handler({ method: r.method, pathname: u.pathname, search: u.search, rawBody: r.body ?? null, headers: r.headers, body: r.body ? JSON.parse(r.body) : null })) };
            },
        }),
    };
    const out = await ship.run({ 'package-id': PKG, 'express-company-code': 'yuantong', 'express-no': NEW_NO, execute: true }, ctx);
    assert.equal(out.exitCode, 77);
    assert.deepEqual([out.result.items[0].outcome, out.result.items[0].notSent, p.st.writes.length], ['FAILED', true, 0]);
    assert.equal(out.result.stopped.code, 'SESSION_EXPIRED');
    assert.equal(seen.at(-1), GRAY, 'nothing is asked after the login ended');
    seen.length = 0;
    await assert.rejects(() => ship.run({ 'package-id': PKG, 'express-company-code': 'yuantong', 'express-no': NEW_NO, check: true }, ctx), (e) => e.exitCode === 77);
    assert.equal(seen.at(-1), GRAY);
});

test('a login that ended stops the run at the send (exit 77) and no second request goes out; a request that gets no answer is INDETERMINATE and the order is not re-sent', async () => {
    const p = shipPlatform();
    const seen = [];
    const ctx = {
        env: {}, now: () => NOW, note: () => {}, sleep: async () => {},
        transportFactory: () => new HttpTransport({
            session, note: () => {},
            send: async (r) => {
                const u = new URL(r.url);
                seen.push(`${r.method} ${u.pathname}`);
                if (u.pathname === WHOLE || u.pathname === UNPACK) return { statusCode: 401, headers: {}, body: JSON.stringify({ code: -101, success: false, msg: '登录已过期' }) };
                return { statusCode: 200, headers: {}, body: JSON.stringify(p.handler({ method: r.method, pathname: u.pathname, search: u.search, rawBody: r.body ?? null, headers: r.headers, body: r.body ? JSON.parse(r.body) : null })) };
            },
        }),
    };
    const out = await ship.run({ 'package-id': PKG, 'express-company-code': 'yuantong', 'express-no': NEW_NO, execute: true }, ctx);
    assert.equal(out.exitCode, 77);
    assert.equal(out.result.items[0].outcome, 'INDETERMINATE');
    assert.equal(out.result.stopped.code, 'SESSION_EXPIRED');
    assert.equal(seen.filter((s) => s.startsWith('POST') && /order_(unpack_)?delivering_api/.test(s)).length, 1);
    assert.equal(seen.length, 6, 'five reads and the one send');
});

test('every request of the command is made as fulfillmentorderark, the application of the page — the reads and the write', async () => {
    const p = shipPlatform();
    const h = harness(p.handler);
    const apps = [];
    const make = h.ctx.transportFactory;
    h.ctx.transportFactory = (...a) => {
        const t = make(...a);
        const request = t.request.bind(t);
        t.request = (r, opts) => { apps.push(opts?.app); return request(r, opts); };
        return t;
    };
    await ship.run({ 'package-id': PKG, 'express-company-code': 'yuantong', 'express-no': NEW_NO, execute: true }, h.ctx);
    assert.equal(apps.length, 7);
    assert.deepEqual([...new Set(apps)], ['fulfillmentorderark']);
});

test('the buyer\'s data is never in a result — not in the preview, a check, a conflict, a send, a read-back that differs', async () => {
    const runs = [
        await run({}, {}), await run({ check: true }, {}), await run({ execute: true }, {}), await run({ execute: true }, { status: 6 }), await run({ execute: true }, { ignore: true }),
        await run({ execute: true, 'ack-unshipped-aftersale': true }, { pending: [{ returns_id: 'R1', buyer_nick: 'SECRET-NICK' }] }),
        await run({ execute: true }, { answer: { code: 402, success: false, msg: PROMPT_402 } }),
    ];
    for (const { r } of runs) {
        const text = JSON.stringify(r);
        for (const v of [...SECRETS, NEW_NO]) assert.equal(text.includes(v), false, v);
    }
});

// ════════ usage and the CLI ════════

test('usage is checked before anything is read or sent; a write never goes over direct HTTP', async () => {
    const good = { 'package-id': PKG, 'express-company-code': 'zto', 'express-no': NO1 };
    const bad = [
        {}, { ...good, 'package-id': '' }, { ...good, 'package-id': 'a b' }, { ...good, 'package-id': undefined }, { ...good, 'express-company-code': undefined }, { ...good, 'express-company-code': 'selfdelivery' },
        { ...good, 'express-company-code': 'a b' }, { ...good, 'express-no': undefined }, { ...good, 'express-no': '' }, { ...good, 'express-no': 'a b' }, { ...good, 'express-no': 'x'.repeat(65) },
        { ...good, skus: [] }, { ...good, skus: [A1, A1] }, { ...good, split: [`zto/${NO1}:${A1}`] }, { ...good, 'no-logistics': true, content: 'x' }, { ...good, content: 'x' },
        { 'package-id': PKG, 'no-logistics': true }, { 'package-id': PKG, 'no-logistics': true, content: 'x'.repeat(201) }, { 'package-id': PKG, split: ['nonsense'] }, { ...good, check: true, execute: true },
    ];
    for (const opts of bad) {
        const h = harness(() => { throw new Error('nothing should be sent'); });
        await assert.rejects(() => ship.run({ ...opts, execute: true }, h.ctx), usage, JSON.stringify(opts));
        assert.equal(h.seen.length, 0);
    }
    const h = harness(() => { throw new Error('nothing should be sent'); });
    await assert.rejects(() => ship.run({ ...good, execute: true, transport: 'http' }, h.ctx), usage);
    assert.deepEqual([h.seen.length, h.notes], [0, []]);
    const viaEnv = harness(() => { throw new Error('nothing should be sent'); });
    viaEnv.ctx.env = { XHS_TRANSPORT: 'http' };
    await assert.rejects(() => ship.run({ ...good, execute: true }, viaEnv.ctx), usage);
    assert.equal(viaEnv.seen.length, 0);
    // a preview with a typo still fails: the usage rules do not wait for --execute
    await assert.rejects(() => ship.run({ ...good, 'express-no': 'a b' }, harness(() => ({})).ctx), usage);
    const noSite = harness(() => { throw new Error('nothing should be sent'); });
    await assert.rejects(() => ship.run({ ...good, site: '' }, noSite.ctx), usage, 'an empty --site is an unknown site, not the default one');
});

test('through the CLI: bad options exit 2 without touching the browser; the preview needs no browser; --check and --execute over HTTP are refused; the command is listed with its help', async () => {
    const chrome = await fakeChrome();
    try {
        const base = ['order-ship', '--package-id', PKG];
        for (const argv of [['order-ship'], base, [...base, '--express-company-code', 'zto'], [...base, '--express-no', NO1], [...base, '--no-logistics'], [...base, '--split', 'nonsense'],
            [...base, '--express-company-code', 'zto', '--express-no', NO1, '--bogus'], [...base, '--express-company-code', 'zto', '--express-no', NO1, '--check', '--execute']]) {
            assert.equal((await cli(argv, { XHS_CDP_ENDPOINT: chrome.endpoint })).code, 2, argv.join(' '));
        }
        const pre = await cli([...base, '--express-company-code', 'zto', '--express-no', NO1], { XHS_CDP_ENDPOINT: chrome.endpoint });
        assert.equal(pre.code, 0);
        const parsed = JSON.parse(pre.stdout);
        assert.equal(parsed.items[0].request.body.express_no, '***0001');
        assert.equal(parsed.write.id, 'order.ship.whole');
        assert.equal(chrome.count(), 0);
        for (const extra of [['--execute', '--transport', 'http'], ['--check', '--transport', 'http']]) {
            const http = await cli([...base, '--express-company-code', 'zto', '--express-no', NO1, ...extra], { XHS_CDP_ENDPOINT: chrome.endpoint });
            assert.equal(http.code, 2, extra.join(' '));
        }
        assert.equal(chrome.count(), 0);
        assert.match((await cli(['--help'], {})).stdout, /\n  order-ship /);
        assert.match((await cli(['order-ship', '--help'], {})).stdout, /NO page can take it back/);
    } finally { await chrome.close(); }
});
