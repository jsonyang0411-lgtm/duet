// `order-supplement` (the 订单管理 row's 「补发」 drawer: new waybills on a shipped order, no after-sale) against a simulated platform. Asserted: the page's body (camelCase ON THE WIRE — the call
// says transform:false — in the page's order, the seller id from the order, the orders wrapper's header), the page's rules applied to what is read before anything is sent (the platform's
// own support_supplement, the SKUs and quantities, the carrier), what is read before and after, that the page's continue flag is never sent, that the seller id and the waybill numbers
// are masked, and every outcome that is not clean. The order shape is the real one of 2026-10-13 (support_supplement, supplement_packages: []); a supplement package ROW has never been seen.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    MAX_WAYBILLS, MORE_PATHS, SUPPLEMENT_PROMPTS, judgeSupplement, observedSupplement, parseSupplementWaybills, plainDetailBody, readOrder, requestedSupplement, supplementBody, supplementProblem,
} from '../src/ark/order-ship-more.mjs';
import { assertWriteRequest, writeEntry, RISK } from '../src/write-guard.mjs';
import { isReadRequest } from '../src/read-guard.mjs';
import { numberDigest } from '../src/ark/express-write.mjs';
import * as cmd from '../src/commands/order-supplement.mjs';
import { cli, fakeChrome } from './support/cli.mjs';
import { harness, mismatch, ok, usage } from './support/http-harness.mjs';
import { A1, A2, A3, NEW_NO, NO1, NO2, P, PKG, SECRETS, SELLER, detailOf, order, platform, seq, sku } from './support/order-ship-more-platform.mjs';

const refused = (e) => e.code === 'WRITE_GUARD' && e.requestNotSent === true;
const post = (b) => ({ method: 'POST', url: `https://ark.xiaohongshu.com${P.supplement}`, body: JSON.stringify(b) });
const entry = (o = {}) => ({ expressCompanyCode: 'yuantong', expressNo: NEW_NO, supplementSkuList: [{ skuId: A1, quantity: 1 }], ...o });
const body = (o = {}) => ({ orderId: PKG, sellerId: SELLER, supplementPackageList: [entry()], requestFrom: 1, ...o });
const shipped = (o = {}) => order(PKG, { status: 6, supportSupplement: true, skus: [sku(A1, { qty: 2, shipped: true, company: 'zto', no: NO1 }), sku(A2, { shipped: true, company: 'zto', no: NO1 })], ...o });

const run = async (opts, cfg = {}) => {
    const p = platform({ orders: [shipped()], ...cfg });
    const h = harness(p.handler);
    const out = await cmd.run({ 'package-id': PKG, waybill: [`yuantong/${NEW_NO}:${A1}`], ...opts }, h.ctx);
    return { out, r: out.result, it: out.result.items[0], h, st: p.st };
};
const READS = ['POST fulfillment/order/detail', 'POST package/logistics/companies'];
const WRITE = 'POST supplement/package/add';

// ════════ what the caller gives ════════

test('--waybill <carrier>/<number>:<sku>x<n>,<sku>: the carrier before the first "/", the SKUs after the last ":" (a number may hold ":" and "/"), a SKU without x<n> is one piece, each SKU once per waybill, each waybill once', () => {
    assert.deepEqual(parseSupplementWaybills([`zto/${NO1}:${A1}x2,${A2}`, `yuantong/${NO2}:${A1}`]), [
        { companyCode: 'zto', expressNo: NO1, skus: [{ skuId: A1, quantity: 2 }, { skuId: A2, quantity: 1 }] },
        { companyCode: 'yuantong', expressNo: NO2, skus: [{ skuId: A1, quantity: 1 }] },
    ], 'the same SKU may be on another waybill (the drawer\'s excludedSkuIds is [])');
    assert.deepEqual(parseSupplementWaybills([`小飞侠速递/AB:C/D,E:${A1}x10`]), [{ companyCode: '小飞侠速递', expressNo: 'AB:C/D,E', skus: [{ skuId: A1, quantity: 10 }] }]);
    assert.deepEqual(parseSupplementWaybills([`zto/${NO1}: ${A1} x 2`.replace(' x 2', 'x2')]), [{ companyCode: 'zto', expressNo: NO1, skus: [{ skuId: A1, quantity: 2 }] }], 'spaces around the SKU part');
    for (const [why, bad] of [
        ['no value', undefined], ['empty', []], ['no slash', [`zto${NO1}:${A1}`]], ['no colon', [`zto/${NO1}`]], ['a leading slash', [`/${NO1}:${A1}`]], ['no number', [`zto/:${A1}`]],
        ['a trailing colon', [`zto/${NO1}:`]], ['a number with a space', [`zto/N O:${A1}`]], ['selfdelivery', [`selfdelivery/${NO1}:${A1}`]], ['zero pieces', [`zto/${NO1}:${A1}x0`]],
        ['a SKU twice on a waybill', [`zto/${NO1}:${A1},${A1}`]], ['the same waybill twice', [`zto/${NO1}:${A1}`, `zto/${NO1}:${A2}`]], ['a SKU id with a space', [`zto/${NO1}:a b`]],
        ['eleven waybills', Array.from({ length: 11 }, (_, i) => `zto/N${i}:${A1}`)],
    ]) assert.throws(() => parseSupplementWaybills(bad), usage, why);
    assert.equal(parseSupplementWaybills(Array.from({ length: 10 }, (_, i) => `zto/N${i}:${A1}`)).length, 10);
    assert.equal(MAX_WAYBILLS, 10);
    assert.throws(() => parseSupplementWaybills([`zto/${NO1}:${A1}`, 'nonsense']), (e) => usage(e) && /--waybill #2 is not <carrier>/.test(e.message));
});

// ════════ the request and the guard ════════

test('the body is the page\'s: camelCase on the wire, its object-literal order, the seller from the order, requestFrom 1; the read of the order is {package_id} alone', () => {
    const waybills = [{ companyCode: 'yuantong', expressNo: NEW_NO, skus: [{ skuId: A1, quantity: 2 }, { skuId: A2, quantity: 1 }] }];
    assert.equal(JSON.stringify(supplementBody({ packageId: PKG, sellerId: SELLER, waybills })),
        `{"orderId":"${PKG}","sellerId":"${SELLER}","supplementPackageList":[{"expressCompanyCode":"yuantong","expressNo":"${NEW_NO}","supplementSkuList":[{"skuId":"${A1}","quantity":2},{"skuId":"${A2}","quantity":1}]}],"requestFrom":1}`);
    assert.equal(JSON.stringify(plainDetailBody(PKG)), `{"package_id":"${PKG}"}`);
    assert.equal(MORE_PATHS.supplement, 'edith:/supplement/package/add');
    assert.deepEqual(cmd.WRITE_IDS, ['order.supplement.add']);
});

test('the guard holds the body to the page\'s: the four keys, 1 to 10 waybills of three keys, SKUs of two keys with a whole quantity, no continue flag, camelCase only', () => {
    assert.equal(assertWriteRequest(post(body()), 'order.supplement.add').id, 'order.supplement.add');
    assert.equal(assertWriteRequest(post(body({ supplementPackageList: Array.from({ length: 10 }, (_, i) => entry({ expressNo: `N${i}` })) })), 'order.supplement.add').id, 'order.supplement.add');
    for (const [why, bad, re] of [
        ['confirmDelivery', body({ confirmDelivery: true }), /confirmDelivery is a continue/], ['confirm_delivery', body({ confirm_delivery: true }), /confirm_delivery is a continue/],
        ['ignoreWarning', body({ ignoreWarning: true }), /ignoreWarning is a continue/], ['an unknown key', body({ extra: 1 }), /body key\(s\) extra/],
        ['no seller', body({ sellerId: undefined }), /sellerId must be/], ['an empty seller', body({ sellerId: '' }), /sellerId must be/], ['the preview\'s null seller', body({ sellerId: null }), /sellerId must be/],
        ['no order', body({ orderId: undefined }), /orderId must be/], ['a bad order', body({ orderId: 'a b' }), /orderId must be/],
        ['requestFrom 2', body({ requestFrom: 2 }), /requestFrom must be 1/], ['no requestFrom', body({ requestFrom: undefined }), /requestFrom must be 1/],
        ['no waybills', body({ supplementPackageList: [] }), /list of 1 to 10 waybills/], ['11 waybills', body({ supplementPackageList: Array.from({ length: 11 }, (_, i) => entry({ expressNo: `N${i}` })) }), /1 to 10 waybills/],
        ['a waybill that is a text', body({ supplementPackageList: ['x'] }), /a waybill must be an object/],
        ['a waybill key the page does not send', body({ supplementPackageList: [entry({ confirmDelivery: true })] }), /confirmDelivery is a continue/],
        ['an unknown waybill key', body({ supplementPackageList: [entry({ weight: 1 })] }), /the waybill carries weight/],
        ['snake_case waybill keys', body({ supplementPackageList: [{ express_company_code: 'zto', express_no: NO1, supplement_sku_list: [] }] }), /the waybill carries express_company_code/],
        ['selfdelivery', body({ supplementPackageList: [entry({ expressCompanyCode: 'selfdelivery' })] }), /无物流发货 form/], ['a number with a space', body({ supplementPackageList: [entry({ expressNo: 'a b' })] }), /must not contain spaces/],
        ['no number', body({ supplementPackageList: [entry({ expressNo: '' })] }), /expressNo must be a non-empty text/],
        ['the same waybill twice', body({ supplementPackageList: [entry(), entry({ supplementSkuList: [{ skuId: A2, quantity: 1 }] })] }), /the same carrier and waybill number as another entry/],
        ['no SKUs', body({ supplementPackageList: [entry({ supplementSkuList: [] })] }), /supplementSkuList must be a list of 1 to/],
        ['a SKU with a key the page does not send', body({ supplementPackageList: [entry({ supplementSkuList: [{ skuId: A1, quantity: 1, price: 1 }] })] }), /a SKU entry carries price/],
        ['zero pieces', body({ supplementPackageList: [entry({ supplementSkuList: [{ skuId: A1, quantity: 0 }] })] }), /quantity of .* must be a whole number of 1 or more/],
        ['a fraction', body({ supplementPackageList: [entry({ supplementSkuList: [{ skuId: A1, quantity: 1.5 }] })] }), /whole number/],
        ['a text quantity', body({ supplementPackageList: [entry({ supplementSkuList: [{ skuId: A1, quantity: '1' }] })] }), /whole number/],
        ['a SKU twice on a waybill', body({ supplementPackageList: [entry({ supplementSkuList: [{ skuId: A1, quantity: 1 }, { skuId: A1, quantity: 1 }] })] }), /on this waybill twice/],
        ['snake_case top keys', { order_id: PKG, seller_id: SELLER, supplement_package_list: [], request_from: 1 }, /orderId must be/],
    ]) assert.throws(() => assertWriteRequest(post(bad), 'order.supplement.add'), (e) => refused(e) && re.test(e.message), why);
    assert.throws(() => assertWriteRequest({ method: 'PUT', url: `https://ark.xiaohongshu.com${P.supplement}`, body: JSON.stringify(body()) }, 'order.supplement.add'), refused);
    assert.throws(() => assertWriteRequest({ method: 'POST', url: `https://ark.xiaohongshu.com${P.supplement}?x=1`, body: JSON.stringify(body()) }, 'order.supplement.add'), refused, 'no query');
    assert.throws(() => assertWriteRequest(post([1]), 'order.supplement.add'), refused);
    assert.equal(supplementProblem(body()), null);
});

test('the registry entry: buyer-contact, no undo, read through the order, not live, signed as the orders frontend; the write is not a read', () => {
    const e = writeEntry('order.supplement.add');
    assert.deepEqual([e.risk, e.undo, e.read, e.live, e.method, e.path], [RISK.BUYER_CONTACT, null, 'order', null, 'POST', P.supplement]);
    assert.deepEqual(e.keys, ['orderId', 'sellerId', 'supplementPackageList', 'requestFrom'], 'the page\'s four keys (camelCase on the wire) and no continue flag');
    assert.equal(e.http, undefined);
    assert.equal(isReadRequest('POST', P.supplement, '{}'), false);
    assert.match(e.note, /驼峰原样上线/);
    assert.match(e.note, /sellerId 是卖家账号标识/);
});

// ════════ the judgement ════════

test('judgeSupplement: the platform\'s own flag, the page\'s rules for SKUs and quantities; a flag not stated is a changed answer, never a default', () => {
    const w = (skus, more = {}) => [{ companyCode: 'yuantong', expressNo: NEW_NO, skus, ...more }];
    const j = (o, waybills = w([{ skuId: A1, quantity: 1 }])) => judgeSupplement({ order: readOrder(detailOf(shipped(o)), PKG), waybills });
    assert.deepEqual(j({}), { ready: true, sellerId: SELLER, before: 0 });
    assert.equal(j({}, w([{ skuId: A1, quantity: 2 }, { skuId: A2, quantity: 1 }])).ready, true, 'as many as were bought');
    assert.match(j({ supportSupplement: false }).conflict, /does not offer 补发 for this order \(support_supplement is false/);
    assert.match(j({ tagInfo: [{ code: 'VIRTUAL_COUPON' }] }).conflict, /卡券订单仅支持三方系统发货/);
    assert.equal(j({ tagInfo: [{ code: 'VIRTUAL_COUPON' }], status: 4 }).ready, true, 'the page hides 补发 for a card order only once it is shipped or partly shipped');
    assert.match(j({}, w([{ skuId: 'SKU-NOT-HERE', quantity: 1 }])).conflict, /SKU-NOT-HERE is not a SKU of this order \(its SKUs: SKU00000000000000000A1, SKU00000000000000000A2\)/);
    assert.match(j({}, w([{ skuId: A1, quantity: 3 }])).conflict, /SKU00000000000000000A1: 3 pieces asked, the order bought 2/);
    const gone = detailOf(shipped());
    for (const [why, patch, re] of [
        ['no support_supplement', { support_supplement: undefined }, /support_supplement is not stated/],
        ['no seller_id', { seller_id: undefined }, /seller_id is not stated/],
        ['no skus', { skus: undefined }, /skus is not stated/],
        ['a SKU without sku_quantity', { skus: gone.skus.map((s) => ({ ...s, sku_quantity: undefined })) }, /has no sku_quantity/],
    ]) assert.throws(() => judgeSupplement({ order: readOrder({ ...gone, ...patch }, PKG), waybills: w([{ skuId: A1, quantity: 1 }]) }), (e) => mismatch(e) && re.test(e.message), why);
    // already so / a part of it
    const withPackages = (rows) => ({ order: readOrder({ ...gone, supplement_packages: rows }, PKG) });
    const two = [{ companyCode: 'yuantong', expressNo: NEW_NO, skus: [{ skuId: A1, quantity: 1 }] }, { companyCode: 'zto', expressNo: NO2, skus: [{ skuId: A2, quantity: 1 }] }];
    assert.equal(judgeSupplement({ ...withPackages([{ express_company_code: 'yuantong', express_no: NEW_NO }, { express_company_code: 'zto', express_no: NO2 }]), waybills: two }).atDesired, true);
    assert.match(judgeSupplement({ ...withPackages([{ express_company_code: 'yuantong', express_no: NEW_NO }]), waybills: two }).conflict, /1 of the 2 waybills already show as supplement packages/);
    assert.equal(judgeSupplement({ ...withPackages([{ express_company_code: 'zto', express_no: NEW_NO }]), waybills: w([{ skuId: A1, quantity: 1 }]) }).ready, true, 'the same number under another carrier is another waybill');
    assert.throws(() => readOrder({ ...gone, supplement_packages: 'x' }, PKG), mismatch);
    assert.throws(() => readOrder({ ...gone, supplement_packages: ['x'] }, PKG), mismatch);
});

test('the read-back: one more supplement package per waybill, and each waybill by digest when the rows state it; rows that state nothing leave the waybills unverified', () => {
    const waybills = [{ companyCode: 'yuantong', expressNo: NEW_NO, skus: [] }, { companyCode: 'zto', expressNo: NO2, skus: [] }];
    assert.deepEqual(requestedSupplement({ before: 1, waybills }), {
        supplementPackages: 3, waybill1: { companyCode: 'yuantong', expressNoDigest: numberDigest(NEW_NO) }, waybill2: { companyCode: 'zto', expressNoDigest: numberDigest(NO2) },
    });
    const withRows = (rows) => readOrder({ ...detailOf(shipped()), supplement_packages: rows }, PKG);
    assert.deepEqual(observedSupplement({ order: withRows([{ express_company_code: 'zto', express_no: 'OLD' }, { express_company_code: 'yuantong', express_no: NEW_NO }, { express_company_code: 'zto', express_no: NO2 }]), waybills }), {
        supplementPackages: 3, waybill1: { companyCode: 'yuantong', expressNoDigest: numberDigest(NEW_NO) }, waybill2: { companyCode: 'zto', expressNoDigest: numberDigest(NO2) },
    });
    assert.deepEqual(observedSupplement({ order: withRows([{ express_company_code: 'zto', express_no: 'OLD' }]), waybills }), {
        supplementPackages: 1, waybill1: { companyCode: null, expressNoDigest: null }, waybill2: { companyCode: null, expressNoDigest: null },
    }, 'rows that state their numbers and do not hold the waybill read it as not there');
    assert.deepEqual(observedSupplement({ order: withRows([{ id: 7 }]), waybills }), { supplementPackages: 1 }, 'rows that state nothing: only the count');
    assert.deepEqual(observedSupplement({ order: withRows([{ delivery_package: { express_company_code: 'yuantong', express_no: NEW_NO } }]), waybills }).waybill1, { companyCode: 'yuantong', expressNoDigest: numberDigest(NEW_NO) });
    assert.equal(SUPPLEMENT_PROMPTS[402].continuable, true);
});

// ════════ the command: preview and --check ════════

test('preview: the exact request with the seller as "***" and the number masked, nothing read, nothing sent; --raw shows both and marks the result sensitive', async () => {
    const { r, it, h, out } = await run({});
    assert.deepEqual([h.seen.length, r.executed, r.summary.overall, r.write.id, r.write.risk, r.write.validatedLive], [0, false, 'PREVIEW_ONLY', 'order.supplement.add', 'buyer-contact', false]);
    assert.deepEqual(it.request, {
        method: 'POST', url: `https://ark.xiaohongshu.com${P.supplement}`, headers: { 'bill-type': 'xhs', 'Content-Type': 'application/json;charset=UTF-8' },
        body: { orderId: PKG, sellerId: '***', supplementPackageList: [{ expressCompanyCode: 'yuantong', expressNo: '***9012', supplementSkuList: [{ skuId: A1, quantity: 1 }] }], requestFrom: 1 },
    });
    assert.deepEqual(r.waybills, [{ expressCompanyCode: 'yuantong', expressNoTail: '***9012', skus: [{ skuId: A1, quantity: 1 }] }]);
    assert.equal(JSON.stringify(r).includes(NEW_NO), false);
    assert.match(r.units.quantity, /件/);
    assert.match(it.undo, /^a supplement cannot be taken back/);
    assert.equal(out.sensitive, undefined);
    const raw = await run({ raw: true });
    assert.equal(raw.it.request.body.supplementPackageList[0].expressNo, NEW_NO);
    assert.equal(raw.out.sensitive, true);
    assert.match(raw.h.notes.join('\n'), /\[RAW\].*in full/);
});

test('--check reads the order (the drawer\'s own body) and the carrier list as --execute would, applies every gate, sends NOTHING, and settles the request with the seller from the order', async () => {
    const { r, it, h, st, out } = await run({ check: true });
    assert.deepEqual(seq(h), READS);
    assert.deepEqual(st.writes, []);
    assert.deepEqual(st.detailBodies, [{ package_id: PKG }]);
    assert.deepEqual(st.companiesBody, { send_from: '001', package_id_list: [PKG], plan_info_id: 'PLAN-1' });
    assert.equal('bill-type' in h.seen[0].headers, false, 'the launcher\'s own posts carry none');
    assert.deepEqual([r.executed, r.summary.overall, it.outcome, out.exitCode], [false, 'PREVIEW_ONLY', 'PREVIEW', 0]);
    assert.deepEqual(r.check.executeWould, { outcome: 'SEND', write: 'order.supplement.add', waybills: 1, skus: 1 });
    assert.deepEqual(r.check.order, { status: '已发货未签收 (6)', supportSupplement: true, skus: [{ skuId: A1, quantity: 2 }, { skuId: A2, quantity: 1 }], supplementPackages: 0, sellerIdStated: true });
    assert.equal(it.request.body.sellerId, '***');
    assert.equal(JSON.stringify(r).includes(SELLER), false);
    assert.equal(JSON.stringify(r).includes('SECRET'), false);
    assert.deepEqual(h.notes, ['[READ] --check: reading the order and the carrier list (read only); nothing is sent']);

    const no = await run({ check: true }, { orders: [shipped({ supportSupplement: false })] });
    assert.equal(no.r.check.executeWould.outcome, 'STATE_CONFLICT');
    assert.deepEqual(seq(no.h), [READS[0]], 'nothing more is read once the order is not offered');
    const unknown = await run({ check: true, waybill: [`nope/${NEW_NO}:${A1}`] });
    assert.match(unknown.r.check.executeWould.why, /"nope" is not in the platform's list/);
    const missing = await run({ check: true }, { orders: [] });
    assert.match(missing.r.check.executeWould.why, /is not found/);
});

// ════════ the command: --execute ════════

test('execute: the order, the carriers, ONE supplement/package/add as the page sends it (camelCase, with the header, the order\'s own seller), the order again → VERIFIED_SUCCESS; nothing can be undone', async () => {
    const { r, it, h, st, out } = await run({ execute: true, waybill: [`yuantong/${NEW_NO}:${A1}x2,${A2}`, `zto/${NO2}:${A2}`] });
    assert.deepEqual(seq(h), [...READS, WRITE, 'POST fulfillment/order/detail']);
    const sent = h.seen[2];
    assert.equal(sent.pathname, P.supplement);
    assert.deepEqual(Object.keys(sent.body), ['orderId', 'sellerId', 'supplementPackageList', 'requestFrom']);
    assert.deepEqual(sent.body, body({ supplementPackageList: [entry({ supplementSkuList: [{ skuId: A1, quantity: 2 }, { skuId: A2, quantity: 1 }] }), { expressCompanyCode: 'zto', expressNo: NO2, supplementSkuList: [{ skuId: A2, quantity: 1 }] }] }));
    assert.equal(sent.headers['bill-type'], 'xhs');
    assert.deepEqual(st.detailBodies, [{ package_id: PKG }, { package_id: PKG }]);
    assert.deepEqual([it.outcome, out.exitCode, st.writes.length, it.targetId, r.summary.overall, r.executed], ['VERIFIED_SUCCESS', 0, 1, PKG, 'VERIFIED', true]);
    assert.deepEqual(it.readBack.matched, ['supplementPackages', 'waybill1', 'waybill2']);
    assert.deepEqual([it.readBack.mismatched, it.readBack.unverified], [[], []]);
    assert.deepEqual(it.state, { supplement: { waybills: 2, packages: { before: 0, after: 2 } } });
    assert.match(it.undo, /^a supplement cannot be taken back/);
    const shown = JSON.stringify({ ...r, items: r.items.map(({ undo, ...x }) => x) });
    for (const secret of [NEW_NO, NO2, SELLER, ...SECRETS]) assert.equal(shown.includes(secret), false, secret);
    assert.equal(it.request.body.sellerId, '***');
    assert.deepEqual(it.request.body.supplementPackageList.map((x) => x.expressNo), ['***9012', '***0002']);
});

test('refused before sending (STATE_CONFLICT), each in the page\'s or the platform\'s words, nothing written', async () => {
    const cases = [
        ['an order the platform does not offer 补发 for', { orders: [shipped({ supportSupplement: false })] }, /support_supplement is false/, 1],
        ['a card order that is shipped', { orders: [shipped({ tagInfo: [{ code: 'VIRTUAL_COUPON' }] })] }, /卡券订单仅支持三方系统发货/, 1],
        ['a SKU that is not the order\'s', { orders: [shipped({ skus: [sku(A3, { shipped: true, company: 'zto', no: NO1 })] })] }, /is not a SKU of this order/, 1],
        ['a quantity above what was bought', { orders: [shipped({ skus: [sku(A1, { qty: 1, shipped: true, company: 'zto', no: NO1 })] })] }, null, 1],
        ['a carrier the platform does not list', { carriers: [{ code: 'zto', name: '中通速递' }] }, /"yuantong" is not in the platform's list for this order \(1 carriers/, 2],
        ['an order that is not there', { orders: [] }, /is not found/, 1],
    ];
    for (const [why, cfg, re, reads] of cases) {
        const opts = why.startsWith('a quantity') ? { waybill: [`yuantong/${NEW_NO}:${A1}x2`] } : {};
        const { r, st, out, h } = await run({ execute: true, ...opts }, cfg);
        assert.deepEqual([r.items[0].outcome, st.writes.length, out.exitCode, r.summary.overall, h.seen.length], ['STATE_CONFLICT', 0, 1, 'REFUSED', reads], why);
        assert.match(r.items[0].detail, /^nothing was sent: /, why);
        if (re) assert.match(r.items[0].detail, re, why);
        assert.equal('undo' in r.items[0], false, `${why}: nothing was sent, so no way back is offered`);
    }
});

test('already so → NO_CHANGE_NEEDED (only the order is read); a part of the waybills already there is a conflict, not a second supplement', async () => {
    const ordersWith = (rows) => [shipped({ supplements: rows })];
    const done = await run({ execute: true }, { orders: ordersWith([{ company: 'yuantong', no: NEW_NO }]) });
    assert.deepEqual([done.it.outcome, done.st.writes.length, done.out.exitCode, seq(done.h)], ['NO_CHANGE_NEEDED', 0, 0, [READS[0]]]);
    assert.match(done.it.detail, /already at the requested value; nothing was sent/);
    const part = await run({ execute: true, waybill: [`yuantong/${NEW_NO}:${A1}`, `zto/${NO2}:${A2}`] }, { orders: ordersWith([{ company: 'yuantong', no: NEW_NO }]) });
    assert.deepEqual([part.it.outcome, part.st.writes.length], ['STATE_CONFLICT', 0]);
    assert.match(part.it.detail, /1 of the 2 waybills already show as supplement packages/);
});

// ════════ what the platform answers ════════

test('a platform that says ok without applying it → ACCEPTED_UNVERIFIED with each field as the order shows it, the reads repeated without re-sending; the POST is sent once', async () => {
    const { it, h, st, out, r } = await run({ execute: true }, { ignore: true });
    assert.deepEqual([it.outcome, st.writes.length, out.exitCode, r.summary.overall], ['ACCEPTED_UNVERIFIED', 1, 1, 'UNCERTAIN']);
    assert.deepEqual(h.sleeps, [2000, 2000, 2000]);
    assert.deepEqual(it.readBack.mismatched, [{ field: 'supplementPackages', requested: 1, observed: 0 }]);
    assert.deepEqual(it.readBack.unverified, ['waybill1'], 'no row states a waybill: the waybill itself cannot be read');
    assert.match(it.recheck, /^xhs order --package-id P100000000000000001 .*sends nothing when every waybill already shows as a supplement package/);
});

test('rows that state no carrier or number (a shape never seen) → ACCEPTED_UNVERIFIED with the count matched and the waybill unverified, said in words; never VERIFIED_SUCCESS', async () => {
    const opaque = ok({ fulfillment_package: { ...detailOf(shipped()), supplement_packages: [{ id: 7 }] } });
    const { it, st } = await run({ execute: true }, { ignore: true, detailAnswer: opaque });
    assert.equal(it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.equal(st.writes.length, 1);
    assert.deepEqual(it.readBack.matched, ['supplementPackages']);
    assert.deepEqual(it.readBack.unverified, ['waybill1']);
    assert.match(it.detail, /state no carrier or waybill number in the detail/);
});

test('the platform says no (402 and any other code): sent ONCE with no continue flag, FAILED with its words (the number masked), never retried', async () => {
    const { r, st, h, it, out } = await run({ execute: true }, { answer: { code: 402, success: false, msg: `快递单号 ${NEW_NO} 可能有误` } });
    assert.deepEqual([it.outcome, out.exitCode, r.summary.overall, st.writes.length], ['FAILED', 1, 'FAILED', 1]);
    assert.equal(h.seen.filter((s) => s.pathname === P.detail).length, 1, 'the order is not read again: the platform said no');
    assert.deepEqual([it.platformPrompt.code, it.platformPrompt.continuable, it.platformPrompt.message], [402, true, '快递单号 ***9012 可能有误']);
    assert.match(it.detail, /code 402: 快递单号 \*\*\*9012 可能有误 — the page would show 「发货确认 \/ 继续发货/);
    assert.equal(JSON.stringify(r).includes(NEW_NO), false);
    assert.equal(JSON.stringify(st.writes).includes('confirmDelivery'), false);
    assert.equal('undo' in it, false);
    const other = await run({ execute: true }, { answer: { code: 500, success: false, msg: 'busy' } });
    assert.deepEqual([other.it.outcome, other.it.platformPrompt, other.it.detail], ['FAILED', undefined, 'the platform said no: busy']);
    const k = await run({ execute: true }, { answer: { code: 401, success: false, msg: 'x' } });
    assert.equal(k.it.platformPrompt, undefined, 'only 402 is the supplement dialog');
});

test('the answer\'s data.success false is the platform\'s no and is read back all the same; a detail that lags is read again; an order that vanished is ACCEPTED_UNVERIFIED', async () => {
    const failed = await run({ execute: true }, { ignore: true, data: { success: false, message: '该订单不支持补发' } });
    assert.equal(failed.it.outcome, 'FAILED');
    assert.match(failed.it.detail, /refused the object: 该订单不支持补发; the read-back shows the requested state was not reached/);
    const applied = await run({ execute: true }, { data: { success: false, message: '处理中' } });
    assert.equal(applied.it.outcome, 'OBSERVED_DESIRED_STATE');
    const lag = await run({ execute: true }, { lag: 2 });
    assert.deepEqual([lag.it.outcome, lag.st.writes.length, lag.it.readBack.reads], ['VERIFIED_SUCCESS', 1, 3]);
    const gone = await run({ execute: true }, { vanish: true });
    assert.equal(gone.it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(gone.it.detail, /the order was not found in the read-back/);
});

test('what cannot be read before sending stops the run (FAILED, not sent); the seller id and the buyer are never in a result', async () => {
    const cases = [
        ['no carrier list', { companiesAnswer: ok({ not: 'a list' }) }, /not a list/],
        ['no support_supplement', { detailOver: { [PKG]: { support_supplement: undefined } } }, /support_supplement is not stated/],
        ['no seller_id', { detailOver: { [PKG]: { seller_id: undefined } } }, /seller_id is not stated/],
    ];
    for (const [why, cfg, re] of cases) {
        const { it, st, out } = await run({ execute: true }, cfg);
        assert.deepEqual([it.outcome, it.notSent, st.writes.length, out.exitCode], ['FAILED', true, 0, 1], why);
        assert.match(it.detail, re, why);
    }
    const runs = [await run({}), await run({ check: true }), await run({ execute: true }), await run({ execute: true }, { ignore: true }), await run({ execute: true }, { answer: { code: 402, success: false, msg: `x ${NEW_NO} ${SELLER}` } })];
    for (const { r } of runs) {
        const text = JSON.stringify(r);
        for (const v of [...SECRETS, NEW_NO, SELLER]) assert.equal(text.includes(v), false, v);
    }
});

test('every request of the command is made as fulfillmentorderark, the application of the page — the reads and the write (the supplement and delivery paths are not in the signing tables by themselves)', async () => {
    const p = platform({ orders: [shipped()] });
    const h = harness(p.handler);
    const apps = [];
    const make = h.ctx.transportFactory;
    h.ctx.transportFactory = (...a) => {
        const t = make(...a);
        const request = t.request.bind(t);
        t.request = (r, opts) => { apps.push(opts?.app); return request(r, opts); };
        return t;
    };
    await cmd.run({ 'package-id': PKG, waybill: [`yuantong/${NEW_NO}:${A1}`], execute: true }, h.ctx);
    assert.equal(apps.length, h.seen.length, 'every request went through the transport once');
    assert.ok(apps.length >= 3, `the reads and the write were made (${apps.length})`);
    assert.deepEqual([...new Set(apps)], ['fulfillmentorderark']);
});

// ════════ usage and the CLI ════════

test('usage is checked before anything is read or sent; a write never goes over direct HTTP', async () => {
    const good = { 'package-id': PKG, waybill: [`zto/${NO1}:${A1}`] };
    const bad = [{}, { ...good, 'package-id': '' }, { ...good, 'package-id': 'a b' }, { ...good, waybill: undefined }, { ...good, waybill: [] }, { ...good, waybill: ['nonsense'] }, { ...good, check: true, execute: true }];
    for (const opts of bad) {
        const h = harness(() => { throw new Error('nothing should be sent'); });
        await assert.rejects(() => cmd.run({ ...opts, execute: true }, h.ctx), usage, JSON.stringify(opts));
        assert.equal(h.seen.length, 0);
    }
    const h = harness(() => { throw new Error('nothing should be sent'); });
    await assert.rejects(() => cmd.run({ ...good, execute: true, transport: 'http' }, h.ctx), usage);
    await assert.rejects(() => cmd.run({ ...good, check: true, transport: 'http' }, h.ctx), usage);
    const viaEnv = harness(() => { throw new Error('nothing should be sent'); });
    viaEnv.ctx.env = { XHS_TRANSPORT: 'http' };
    await assert.rejects(() => cmd.run({ ...good, execute: true }, viaEnv.ctx), usage);
    assert.deepEqual([h.seen.length, h.notes, viaEnv.seen.length], [0, [], 0]);
});

test('through the CLI: bad options exit 2 without touching the browser; the preview needs no browser; --execute / --check over HTTP are refused; the command is listed with its help', async () => {
    const chrome = await fakeChrome();
    try {
        const base = ['order-supplement', '--package-id', PKG, '--waybill', `zto/${NO1}:${A1}x2,${A2}`];
        for (const argv of [['order-supplement'], ['order-supplement', '--package-id', PKG], [...base, '--waybill', 'nonsense'], [...base, '--bogus'], [...base, '--check', '--execute']]) {
            assert.equal((await cli(argv, { XHS_CDP_ENDPOINT: chrome.endpoint })).code, 2, argv.join(' '));
        }
        const pre = await cli(base, { XHS_CDP_ENDPOINT: chrome.endpoint });
        assert.equal(pre.code, 0);
        const parsed = JSON.parse(pre.stdout);
        assert.equal(parsed.write.id, 'order.supplement.add');
        assert.deepEqual(parsed.items[0].request.body.supplementPackageList[0].supplementSkuList, [{ skuId: A1, quantity: 2 }, { skuId: A2, quantity: 1 }]);
        assert.equal(chrome.count(), 0);
        for (const extra of [['--execute', '--transport', 'http'], ['--check', '--transport', 'http']]) {
            assert.equal((await cli([...base, ...extra], { XHS_CDP_ENDPOINT: chrome.endpoint })).code, 2, extra.join(' '));
        }
        assert.equal(chrome.count(), 0);
        assert.match((await cli(['--help'], {})).stdout, /\n  order-supplement /);
        assert.match((await cli(['order-supplement', '--help'], {})).stdout, /NO page takes a supplement back/);
    } finally { await chrome.close(); }
});

// ════════ edges the first tests left open ════════

test('an ok that applied nothing on an order that lists no supplement package adds no note about unreadable rows (the count is 0)', async () => {
    const { it } = await run({ execute: true }, { ignore: true });
    assert.equal(it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.equal(it.readBack.notes, undefined);
    assert.equal(it.readBack.info.supplementPackages, 0);
});

test('a count of 0 supplement packages after an ok that applied nothing is shown as 0, not as unknown', async () => {
    const { it } = await run({ execute: true }, { ignore: true });
    assert.deepEqual(it.state.supplement.packages, { before: 0, after: 0 });
});
