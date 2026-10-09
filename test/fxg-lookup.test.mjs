import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as orderRemarks from '../src/commands/fxg/order-remarks.mjs';
import * as productStatus from '../src/commands/fxg/product-status.mjs';
import { lookupRow, orderRemarkRow } from '../src/commands/fxg/order-remarks.mjs';
import { lookupProduct, productStatusRow, shelfOf } from '../src/commands/fxg/product-status.mjs';
import { fakeFetch, run as httpRun, sessionAt } from './http-helpers.mjs';
import { LOGIN_ANSWER, answered, makePlatform, runCli } from './fxg-shelf-helpers.mjs';

// fxg order-remarks and fxg product-status: the readers the staged writes depend on. Run through the real dispatch by the
// io.commands hook (they need not be registered). The platform is a stand-in behind the real PageTransport (fxg-shelf-helpers.mjs);
// every id, name, remark and number is made up.

const COMMANDS = { fxg: { 'order-remarks': orderRemarks, 'product-status': productStatus } };
const O1 = '1000000000000000101';
const O2 = '1000000000000000102';
const O3 = '1000000000000000103';
const P1 = '2000000000000000201';
const P2 = '2000000000000000202';

/** An order row of the captured shape (shop_order_id a digit string, order_id ''), with buyer fields that must never surface. */
const orderRow = (id, remark, star, extra = {}) => ({
    shop_order_id: id, order_id: '', remark, star, order_status: 2, buyer_words: 'SECRET-BUYER-WORDS', greet_words: 'SECRET-GREET',
    user_nickname: 'SECRET-NICKNAME', receiver_info: { name: 'SECRET-RECEIVER', phone: 'SECRET-PHONE' }, ...extra,
});
const orderAnswer = (rows, extra = {}) => ({ st: 0, code: 0, msg: 'success', data: rows, total: rows.length, page: 0, size: 10, ...extra });

const ORDERS = new Map([[O1, orderRow(O1, '测试备注甲', 3)], [O2, orderRow(O2, '', 0)], [O3, orderRow(O3, '测试备注丙', 5)]]);

/** A platform whose order list holds `orders`; `answer(rows, url)` may change what it says (default: the honest one). */
function ordersPlatform(orders = ORDERS, { answer = (rows) => orderAnswer(rows), honour = true } = {}) {
    return makePlatform(({ url }) => {
        if (url.pathname !== '/api/order/searchlist') return answered(url.href, { code: 999, msg: `unexpected ${url.pathname}` });
        const id = url.searchParams.get('order_id');
        const rows = honour ? (orders.has(id) ? [orders.get(id)] : []) : [...orders.values()];
        return answered(url.href, answer(rows, url));
    });
}
const closedAll = (p) => assert.equal(p.closed, p.made, 'every transport that was made was closed');

test('the order fixture tells its fields apart: no two rows share an id, a remark or a flag', () => {
    const rows = [...ORDERS.values()];
    for (const key of ['shop_order_id', 'remark', 'star']) assert.equal(new Set(rows.map((r) => r[key])).size, rows.length, key);
    assert.notEqual(rows[0].remark, rows[0].buyer_words);
});

test('order-remarks: one request per order — the page\'s list request plus order_id — and the projection carries the seller\'s remark and flag only', async () => {
    const p = ordersPlatform();
    const r = await runCli(['fxg', 'order-remarks', '--order-id', `${O1},${O2}`], p, COMMANDS);
    assert.equal(r.code, 0, r.err);
    assert.equal(p.requests.length, 2);
    const first = p.requests[0];
    const url = new URL(first.url);
    assert.equal(first.method, 'GET');
    assert.equal(first.body, null);
    assert.equal(url.origin + url.pathname, 'https://fxg.jinritemai.com/api/order/searchlist');
    // The captured request's keys in its order, minus what the page SDK adds (__token, _lid, a_bogus, verifyFp, fp), plus the search key.
    assert.deepEqual([...url.searchParams], [
        ['page', '0'], ['pageSize', '10'], ['order_by', 'create_time'], ['order', 'desc'], ['tab', 'all'], ['appid', '1'], ['_bid', 'ffa_order'], ['aid', '4272'], ['order_id', O1],
    ]);
    for (const added of ['__token', '_lid', 'a_bogus', 'verifyFp', 'fp']) assert.equal(url.searchParams.has(added), false, added);
    assert.equal(new URL(p.requests[1].url).searchParams.get('order_id'), O2);
    const res = r.json();
    assert.deepEqual(res, { ...res, site: 'fxg', command: 'order-remarks', requested: 2, found: 2 });
    assert.deepEqual(res.rows, [
        { orderId: O1, found: true, remark: '测试备注甲', star: 3 },
        { orderId: O2, found: true, remark: '', star: 0 },
    ]);
    assert.doesNotMatch(r.out, /SECRET/, 'no buyer field in the projection');
    assert.deepEqual(p.ledger.map((l) => l.purpose), ['request', 'request'], 'reads, not writes');
    assert.equal(res.transport.platformRequests, 2);
    closedAll(p);
});

test('order-remarks: every flag the page offers passes through as the platform\'s number, and an order the list does not hold is found:false (never "no remark")', async () => {
    const orders = new Map();
    const ids = [0, 1, 2, 3, 4, 5].map((n) => `10000000000000002${String(n).padStart(2, '0')}`);
    ids.forEach((id, n) => orders.set(id, orderRow(id, `测试备注${n}`, n)));
    const p = ordersPlatform(orders);
    const r = await runCli(['fxg', 'order-remarks', '--order-id', [...ids, O1].join(',')], p, COMMANDS);
    assert.equal(r.code, 0, r.err);
    // (--order-id takes at most 20 ids, so 7 are fine)
    assert.deepEqual(r.json().rows.map((x) => x.star), [0, 1, 2, 3, 4, 5, undefined]);
    assert.deepEqual(r.json().rows.at(-1), { orderId: O1, found: false });
    assert.equal(r.json().found, 6);
    assert.equal(r.json().requested, 7);
    closedAll(p);
});

test('order-remarks: --raw keeps the platform\'s whole row for a found order', async () => {
    const p = ordersPlatform();
    const r = await runCli(['fxg', 'order-remarks', '--order-id', O1, '--raw'], p, COMMANDS);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().rows, [{ orderId: O1, found: true, row: ORDERS.get(O1) }]);
    closedAll(p);
});

test('order-remarks: an answer that does not fit the contract is SCHEMA_MISMATCH (exit 1) — a filter that was not honoured never reads as "no remark"', async () => {
    const cases = {
        'no data': [() => ({ st: 0, code: 0, msg: 'success', total: 0 }), /"data" is missing, not a list/],
        'data is an object': [() => ({ st: 0, code: 0, msg: 'success', data: {}, total: 0 }), /"data" is an object, not a list/],
        'data is null': [() => ({ st: 0, code: 0, msg: 'success', data: null, total: 0 }), /"data" is null, not a list/],
        'no total': [(rows) => ({ st: 0, code: 0, msg: 'success', data: rows }), /"total" is missing/],
        'a total that is not a count': [(rows) => orderAnswer(rows, { total: 'many' }), /"total" is a string \("many"\)/],
        'a negative total': [(rows) => orderAnswer(rows, { total: -1 }), /"total" is a number \(-1\)/],
        'a total that disagrees with the rows': [(rows) => orderAnswer(rows, { total: 7 }), /lists 1 order\(s\) but reports a total of 7/],
        'an empty list with a total': [() => orderAnswer([], { total: 3 }), /lists 0 order\(s\) but reports a total of 3/],
        'a row without an id': [() => orderAnswer([{ remark: 'x', star: 0 }]), /row 0 of "data" has no shop_order_id or order_id/],
        'a null row': [() => ({ st: 0, code: 0, msg: 'success', data: [null], total: 1 }), /row 0 of "data" has no shop_order_id or order_id/],
        'an empty row': [() => ({ st: 0, code: 0, msg: 'success', data: [{}], total: 1 }), /row 0 of "data" has no shop_order_id or order_id/],
        'a row of another order': [() => orderAnswer([orderRow(O2, 'x', 1)]), /another order than the one asked for/],
        'two rows for one id': [() => orderAnswer([orderRow(O1, 'a', 1), orderRow(O1, 'b', 2)]), /lists 2 orders for a search on one order id/],
        'an id that is a JSON number': [() => orderAnswer([orderRow(Number(O1), 'x', 1)]), /no shop_order_id string/],
        'the id only in order_id': [() => orderAnswer([{ order_id: O1, remark: 'x', star: 1 }]), /no shop_order_id string/],
        'no remark': [() => orderAnswer([{ shop_order_id: O1, star: 1 }]), /"remark" is missing or not text/],
        'a remark that is not text': [() => orderAnswer([orderRow(O1, 7, 1)]), /"remark" is missing or not text/],
        'a null remark': [() => orderAnswer([orderRow(O1, null, 1)]), /"remark" is missing or not text/],
        'no star': [() => orderAnswer([{ shop_order_id: O1, remark: 'x' }]), /"star" is missing or not a whole number/],
        'a star that is text': [() => orderAnswer([orderRow(O1, 'x', '3')]), /"star" is missing or not a whole number/],
        'a star that is fractional': [() => orderAnswer([orderRow(O1, 'x', 1.5)]), /"star" is missing or not a whole number/],
        'a null star': [() => orderAnswer([orderRow(O1, 'x', null)]), /"star" is missing or not a whole number/],
    };
    for (const [label, [answer, pattern]] of Object.entries(cases)) {
        const p = makePlatform(({ url }) => answered(url.href, answer([orderRow(O1, '测试备注甲', 3)])));
        const r = await runCli(['fxg', 'order-remarks', '--order-id', O1], p, COMMANDS);
        assert.equal(r.code, 1, `${label}: ${r.err}`);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/, label);
        assert.match(r.err, pattern, label);
        assert.equal(r.out, '', `${label}: nothing on stdout`);
        closedAll(p);
    }
    // an ignored filter (the whole list comes back) must not read as "found" or "not found"
    const ignored = ordersPlatform(ORDERS, { honour: false });
    const r = await runCli(['fxg', 'order-remarks', '--order-id', O1], ignored, COMMANDS);
    assert.equal(r.code, 1);
    assert.match(r.err, /lists 3 orders for a search on one order id/);
    closedAll(ignored);
});

test('order-remarks: an empty list with total 0 is a legitimate "not found", and a plain lookup function agrees', () => {
    assert.equal(lookupRow(orderAnswer([]), O1), null);
    assert.deepEqual(orderRemarkRow(O1, null), { orderId: O1, found: false });
    assert.deepEqual(orderRemarkRow(O1, orderRow(O1, '测试备注甲', 3)), { orderId: O1, found: true, remark: '测试备注甲', star: 3 });
});

test('order-remarks: a platform refusal passes through with its code and words; a login answer is exit 77; a wall is 76; a verification challenge is 76', async () => {
    const refused = makePlatform(({ url }) => answered(url.href, { code: 40001, msg: '订单查询失败 测试' }));
    const r = await runCli(['fxg', 'order-remarks', '--order-id', O1], refused, COMMANDS);
    assert.equal(r.code, 1);
    assert.match(r.err, /\[PLATFORM_ERROR\].*code 40001 — 订单查询失败 测试/);
    closedAll(refused);
    const login = makePlatform(({ url }) => answered(url.href, LOGIN_ANSWER));
    const l = await runCli(['fxg', 'order-remarks', '--order-id', O1], login, COMMANDS);
    assert.equal(l.code, 77);
    assert.match(l.err, /SESSION_EXPIRED/);
    closedAll(login);
    const wall = makePlatform(({ url }) => answered(url.href, {}, { status: 429 }));
    const w = await runCli(['fxg', 'order-remarks', '--order-id', `${O1},${O2},${O3}`], wall, COMMANDS);
    assert.equal(w.code, 76);
    assert.ok(wall.requests.length <= 3, 'the first wall stops the reads that have not started');
    closedAll(wall);
    const verify = makePlatform(({ url }) => answered(url.href, { st: 0, code: 0, msg: 'success', data: { verify_type: 'captcha', verify_params: {} } }));
    const v = await runCli(['fxg', 'order-remarks', '--order-id', O1], verify, COMMANDS);
    assert.equal(v.code, 76);
    assert.match(v.err, /RISK_CONTROL.*asks for a verification/);
    closedAll(verify);
});

test('order-remarks: usage errors come before any request or transport', async () => {
    const twenty = Array.from({ length: 20 }, (_, i) => `30000000000000001${String(i).padStart(2, '0')}`);
    const tooMany = [...twenty, '3000000000000000199'];
    for (const argv of [
        [], ['--order-id', ''], ['--order-id', 'abc'], ['--order-id', '007'], ['--order-id', `${O1},${O1}`], ['--order-id', tooMany.join(',')],
        ['--order-id', O1, '--session-file', '/x'], ['--order-id', O1, '--transport', 'ftp'], ['--order-id', O1, '--bogus'],
    ]) {
        const p = ordersPlatform();
        const r = await runCli(['fxg', 'order-remarks', ...argv], p, COMMANDS);
        assert.equal(r.code, 2, argv.join(' ') + r.err);
        assert.equal(p.requests.length, 0, argv.join(' '));
        assert.equal(p.made, 0, `${argv.join(' ')}: no transport was made`);
    }
});

test('order-remarks: twenty orders are the most one run reads — twenty requests, at most four in flight; twenty-one is a usage error', async () => {
    const ids = Array.from({ length: 20 }, (_, i) => `30000000000000002${String(i).padStart(2, '0')}`);
    const orders = new Map(ids.map((id, i) => [id, orderRow(id, `测试备注${i}`, i % 6)]));
    let inFlight = 0;
    let peak = 0;
    const p = makePlatform(async ({ url }) => {
        inFlight += 1;
        peak = Math.max(peak, inFlight);
        await new Promise((resolve) => setTimeout(resolve, 3));
        try {
            const id = url.searchParams.get('order_id');
            return answered(url.href, orderAnswer(orders.has(id) ? [orders.get(id)] : []));
        } finally { inFlight -= 1; }
    });
    const r = await runCli(['fxg', 'order-remarks', '--order-id', ids.join(',')], p, COMMANDS);
    assert.equal(r.code, 0, r.err);
    assert.equal(p.requests.length, 20);
    assert.deepEqual(r.json().rows.map((x) => x.orderId), ids, 'the rows keep the order of the ids asked for');
    assert.equal(r.json().found, 20);
    assert.ok(peak >= 2 && peak <= 4, `reads overlapped, but never more than four at a time (peak ${peak})`);
    closedAll(p);
    const over = ordersPlatform();
    const refused = await runCli(['fxg', 'order-remarks', '--order-id', [...ids, '3000000000000000299'].join(',')], over, COMMANDS);
    assert.equal(refused.code, 2);
    assert.equal(over.made, 0);
});

test('order-remarks: the request equals the captured list request except the search key (fidelity written out as literals)', async () => {
    const p = ordersPlatform();
    await runCli(['fxg', 'order-remarks', '--order-id', O1], p, COMMANDS);
    const url = new URL(p.requests[0].url);
    assert.equal(`${url.pathname}${url.search}`, `/api/order/searchlist?page=0&pageSize=10&order_by=create_time&order=desc&tab=all&appid=1&_bid=ffa_order&aid=4272&order_id=${O1}`);
});

// ---------------------------------------------------------------------------------------------------------------------
// product-status

const skuRow = (id, name, status, over = {}) => ({
    sku_id: id, sku_name: name, status, stock_type: 0, total_stock_num: 40, spot_stock_num: 12, future_stock_num: 8, total_occupied_stock_num: 15,
    total_unoccupied_stock_num: 25, forbid_edit: false, forbid_edit_reason: '', operations: [{ key: 'edit', status: 'enable', name: '编辑', reason: '' }], ...over,
});
const productRow = (id, over = {}) => ({
    product_id: id, product_name: '测试商品甲', status: 0, check_status: 3, draft_status: 0, stock_type: 0, total_stock_num: 99, spot_stock_num: 22,
    future_stock_num: 33, total_occupied_stock_num: 44, total_unoccupied_stock_num: 55, is_alarming: false, forbid_edit: false,
    skus: [skuRow('3000000000000301', '测试规格甲', 0), skuRow('3000000000000302', '测试规格乙', 2, { forbid_edit: true, total_stock_num: 7 })], ...over,
});
const stockAnswer = (rows, extra = {}) => ({ code: 0, msg: 'success', log_id: 'LOG-TEST', data: rows, total: rows.length, page: 1, size: 10, sold_out_cnt: 0, ...extra });

const PRODUCTS = new Map([
    [P1, productRow(P1)],
    [P2, productRow(P2, { product_name: '测试商品乙', status: 1, check_status: 7, is_alarming: true })],
]);

function stockPlatform(products = PRODUCTS, { answer = (rows) => stockAnswer(rows), honour = true } = {}) {
    return makePlatform(({ url, payload }) => {
        if (url.pathname !== '/stock/manage/list') return answered(url.href, { code: 999, msg: `unexpected ${url.pathname}` });
        const asked = JSON.parse(payload.body).product_id_name_list;
        const rows = honour ? (asked ?? []).filter((id) => products.has(id)).map((id) => products.get(id)) : [...products.values()];
        return answered(url.href, answer(rows, url));
    });
}

test('the product fixture tells its fields apart: distinct ids, names, stock numbers and status pairs', () => {
    const [a, b] = [...PRODUCTS.values()];
    for (const key of ['product_id', 'product_name', 'status', 'check_status', 'is_alarming']) assert.notEqual(a[key], b[key], key);
    const numbers = ['total_stock_num', 'spot_stock_num', 'future_stock_num', 'total_occupied_stock_num', 'total_unoccupied_stock_num'].map((k) => a[k]);
    assert.equal(new Set(numbers).size, numbers.length, 'the five stock numbers of a product differ');
    const [s1, s2] = a.skus;
    for (const key of ['sku_id', 'sku_name', 'status', 'forbid_edit', 'total_stock_num']) assert.notEqual(s1[key], s2[key], `sku ${key}`);
});

test('product-status: the stock list request with the page\'s filter product_id_name_list, one request per product; shelf is the page\'s own label', async () => {
    const p = stockPlatform();
    const r = await runCli(['fxg', 'product-status', '--product-id', `${P1},${P2}`], p, COMMANDS);
    assert.equal(r.code, 0, r.err);
    assert.equal(p.requests.length, 2);
    const first = p.requests[0];
    const url = new URL(first.url);
    assert.equal(first.method, 'POST');
    assert.equal(url.origin + url.pathname, 'https://fxg.jinritemai.com/stock/manage/list');
    assert.deepEqual([...url.searchParams], [['appid', '1'], ['_bid', 'ffa_order'], ['aid', '4272']]);
    assert.equal(first.body, JSON.stringify({ page: 1, pageSize: 10, sort: 0, page_size: 10, product_id_name_list: [P1], appid: 1, _bid: 'ffa_order', aid: 4272 }));
    assert.deepEqual(first.headers.find(([k]) => k === 'Content-Type'), ['Content-Type', 'application/json;charset=UTF-8']);
    assert.equal(JSON.parse(p.requests[1].body).product_id_name_list[0], P2);
    const res = r.json();
    assert.equal(res.requested, 2);
    assert.equal(res.found, 2);
    const [a, b] = res.rows;
    assert.deepEqual(a, {
        productId: P1, found: true, shelf: 'on-sale', name: '测试商品甲', status: 0, checkStatus: 3, totalStock: 99, spotStock: 22, futureStock: 33, occupied: 44,
        unoccupied: 55, alarming: false,
        skus: [
            { skuId: '3000000000000301', name: '测试规格甲', status: 0, totalStock: 40, spotStock: 12, futureStock: 8, occupied: 15, unoccupied: 25, editable: true },
            { skuId: '3000000000000302', name: '测试规格乙', status: 2, totalStock: 7, spotStock: 12, futureStock: 8, occupied: 15, unoccupied: 25, editable: false },
        ],
    });
    assert.deepEqual([b.productId, b.shelf, b.status, b.checkStatus, b.alarming, b.name], [P2, 'offline', 1, 7, true, '测试商品乙']);
    assert.deepEqual(p.ledger.map((l) => l.purpose), ['request', 'request']);
    closedAll(p);
});

test('shelfOf is exactly the page\'s label: 0/3 on sale, status 1 offline whatever the check status, everything else 未知 (null)', () => {
    const table = [
        [0, 3, 'on-sale'], [1, 3, 'offline'], [1, 7, 'offline'], [1, 0, 'offline'], [0, 1, null], [0, 2, null], [0, 4, null], [0, 5, null], [0, 6, null], [0, 7, null], [2, 3, null], [3, 3, null], [-1, 3, null],
    ];
    for (const [status, checkStatus, expected] of table) assert.equal(shelfOf({ status, check_status: checkStatus }), expected, `${status}/${checkStatus}`);
});

test('product-status: an unknown product is found:false when the list is empty with total 0; --raw keeps the whole row', async () => {
    const p = stockPlatform();
    const r = await runCli(['fxg', 'product-status', '--product-id', `${P1},2000000000000000299`, '--raw'], p, COMMANDS);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().rows, [{ productId: P1, found: true, row: PRODUCTS.get(P1) }, { productId: '2000000000000000299', found: false }]);
    assert.equal(r.json().found, 1);
    closedAll(p);
    assert.deepEqual(productStatusRow(P1, null), { productId: P1, found: false });
});

test('product-status: an answer that does not fit the contract is SCHEMA_MISMATCH — an ignored filter never reads as "not found"', async () => {
    const good = () => productRow(P1);
    const cases = {
        'no data': [() => ({ code: 0, msg: 'success', total: 0 }), /"data" is missing, not a list/],
        'data is an object': [() => ({ code: 0, msg: 'success', data: {}, total: 0 }), /"data" is an object, not a list/],
        'no total': [() => ({ code: 0, msg: 'success', data: [good()] }), /"total" is missing/],
        'a total that is not a count': [() => stockAnswer([good()], { total: 'x' }), /"total" is a string/],
        'a row without a product_id': [() => stockAnswer([{ status: 0, check_status: 3 }]), /row 0 of "data" has no product_id/],
        'an empty row': [() => stockAnswer([{}]), /row 0 of "data" has no product_id/],
        'an empty list with a total': [() => stockAnswer([], { total: 4 }), /the list is empty but the answer reports a total of 4/],
        'only other products': [() => stockAnswer([productRow(P2)], { total: 1 }), /lists 1 product\(s\) \(total 1\) but not the one asked for/],
        'the product twice': [() => stockAnswer([good(), good()]), /lists the product more than once/],
        'a product id that is a number': [() => stockAnswer([{ ...good(), product_id: Number(P1) }]), /not the one asked for/],
        'no status': [() => stockAnswer([{ ...good(), status: undefined }]), /"status" is missing or not a whole number/],
        'a status that is text': [() => stockAnswer([{ ...good(), status: '0' }]), /"status" is missing or not a whole number/],
        'no check_status': [() => stockAnswer([{ ...good(), check_status: undefined }]), /"check_status" is missing or not a whole number/],
        'a null check_status': [() => stockAnswer([{ ...good(), check_status: null }]), /"check_status" is missing or not a whole number/],
    };
    for (const [label, [answer, pattern]] of Object.entries(cases)) {
        const p = makePlatform(({ url }) => answered(url.href, answer()));
        const r = await runCli(['fxg', 'product-status', '--product-id', P1], p, COMMANDS);
        assert.equal(r.code, 1, `${label}: ${r.err}`);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/, label);
        assert.match(r.err, pattern, label);
        closedAll(p);
    }
    const ignored = stockPlatform(PRODUCTS, { honour: false });
    const r = await runCli(['fxg', 'product-status', '--product-id', '2000000000000000299'], ignored, COMMANDS);
    assert.equal(r.code, 1);
    assert.match(r.err, /lists 2 product\(s\) \(total 2\) but not the one asked for/);
    closedAll(ignored);
    assert.throws(() => lookupProduct(stockAnswer([productRow(P1)]), P2, 'x'), /not the one asked for/);
    // An id a number can carry exactly (15 digits) that the platform sends as a number still is not the text the platform sends everywhere else.
    const short = '200000000000201';
    const numeric = makePlatform(({ url }) => answered(url.href, stockAnswer([productRow(short, { product_id: Number(short) })])));
    const rn = await runCli(['fxg', 'product-status', '--product-id', short], numeric, COMMANDS);
    assert.equal(rn.code, 1);
    assert.match(rn.err, /\[SCHEMA_MISMATCH\].*product_id is not a string/);
    closedAll(numeric);
});

test('product-status: every field the command shows is required with its captured type — a missing or differently typed one is SCHEMA_MISMATCH, never a null', async () => {
    const drop = (row, key) => { const c = { ...row }; delete c[key]; return c; };
    const cases = {};
    for (const key of ['status', 'check_status', 'total_stock_num', 'spot_stock_num', 'future_stock_num', 'total_occupied_stock_num', 'total_unoccupied_stock_num']) {
        cases[`no ${key}`] = drop(productRow(P1), key);
        cases[`${key} as text`] = { ...productRow(P1), [key]: '5' };
        cases[`${key} fractional`] = { ...productRow(P1), [key]: 2.5 };
        cases[`${key} null`] = { ...productRow(P1), [key]: null };
    }
    cases['no product_name'] = drop(productRow(P1), 'product_name');
    cases['product_name as a number'] = { ...productRow(P1), product_name: 5 };
    cases['no is_alarming'] = drop(productRow(P1), 'is_alarming');
    cases['is_alarming as 0'] = { ...productRow(P1), is_alarming: 0 };
    cases['no skus'] = drop(productRow(P1), 'skus');
    cases['skus as an object'] = { ...productRow(P1), skus: {} };
    cases['skus with a null'] = { ...productRow(P1), skus: [null] };
    cases['skus with an empty row'] = { ...productRow(P1), skus: [{}] };
    cases['skus with a list row'] = { ...productRow(P1), skus: [[]] };
    const sku = skuRow('3000000000000301', '测试规格甲', 0);
    cases['sku_id as a number'] = { ...productRow(P1), skus: [{ ...sku, sku_id: 3000000000000301 }] };
    cases['sku_id empty'] = { ...productRow(P1), skus: [{ ...sku, sku_id: '' }] };
    cases['no sku_name'] = { ...productRow(P1), skus: [drop(sku, 'sku_name')] };
    for (const key of ['status', 'total_stock_num', 'spot_stock_num', 'future_stock_num', 'total_occupied_stock_num', 'total_unoccupied_stock_num']) {
        cases[`sku without ${key}`] = { ...productRow(P1), skus: [drop(sku, key)] };
        cases[`sku ${key} as text`] = { ...productRow(P1), skus: [{ ...sku, [key]: '1' }] };
    }
    cases['no forbid_edit'] = { ...productRow(P1), skus: [drop(sku, 'forbid_edit')] };
    cases['forbid_edit as 0'] = { ...productRow(P1), skus: [{ ...sku, forbid_edit: 0 }] };
    for (const [label, row] of Object.entries(cases)) {
        const p = makePlatform(({ url }) => answered(url.href, stockAnswer([row])));
        const r = await runCli(['fxg', 'product-status', '--product-id', P1], p, COMMANDS);
        assert.equal(r.code, 1, `${label}: ${r.err}`);
        assert.match(r.err, /\[SCHEMA_MISMATCH\].*(is missing or not|is not an object|has no sku_id string)/, label);
        closedAll(p);
    }
    // a total below the number of rows contradicts itself
    const low = makePlatform(({ url }) => answered(url.href, stockAnswer([productRow(P1), productRow(P2)], { total: 1 })));
    const r = await runCli(['fxg', 'product-status', '--product-id', P1], low, COMMANDS);
    assert.equal(r.code, 1);
    assert.match(r.err, /lists 2 product\(s\) but reports a total of only 1/);
    closedAll(low);
    // a product with no SKU rows at all has not been seen, and is not refused (an empty list is an empty list)
    const none = stockPlatform(new Map([[P1, productRow(P1, { skus: [] })]]));
    const ok = await runCli(['fxg', 'product-status', '--product-id', P1], none, COMMANDS);
    assert.equal(ok.code, 0, ok.err);
    assert.deepEqual(ok.json().rows[0].skus, []);
});

test('product-status: a platform refusal keeps its words, a login answer is 77, a wall 76; usage errors send nothing', async () => {
    const refused = makePlatform(({ url }) => answered(url.href, { code: 50001, msg: '库存查询失败 测试' }));
    const r = await runCli(['fxg', 'product-status', '--product-id', P1], refused, COMMANDS);
    assert.equal(r.code, 1);
    assert.match(r.err, /\[PLATFORM_ERROR\].*code 50001 — 库存查询失败 测试/);
    closedAll(refused);
    const login = makePlatform(({ url }) => answered(url.href, LOGIN_ANSWER));
    assert.equal((await runCli(['fxg', 'product-status', '--product-id', P1], login, COMMANDS)).code, 77);
    closedAll(login);
    const wall = makePlatform(({ url }) => answered(url.href, {}, { status: 429 }));
    assert.equal((await runCli(['fxg', 'product-status', '--product-id', P1], wall, COMMANDS)).code, 76);
    closedAll(wall);
    for (const argv of [[], ['--product-id', 'x'], ['--product-id', `${P1},${P1}`], ['--product-id', '0'], ['--product-id', P1, '--session-file', '/x']]) {
        const p = stockPlatform();
        const u = await runCli(['fxg', 'product-status', ...argv], p, COMMANDS);
        assert.equal(u.code, 2, argv.join(' '));
        assert.equal(p.requests.length, 0);
        assert.equal(p.made, 0);
    }
});

test('product-status: twenty products are the most one run reads — twenty requests, at most four in flight; twenty-one is a usage error', async () => {
    const ids = Array.from({ length: 20 }, (_, i) => `20000000000000004${String(i).padStart(2, '0')}`);
    const products = new Map(ids.map((id, i) => [id, productRow(id, { product_name: `测试商品${i}`, status: i % 2 })]));
    let inFlight = 0;
    let peak = 0;
    const p = makePlatform(async ({ url, payload }) => {
        inFlight += 1;
        peak = Math.max(peak, inFlight);
        await new Promise((resolve) => setTimeout(resolve, 3));
        try {
            const asked = JSON.parse(payload.body).product_id_name_list;
            return answered(url.href, stockAnswer(asked.filter((id) => products.has(id)).map((id) => products.get(id))));
        } finally { inFlight -= 1; }
    });
    const r = await runCli(['fxg', 'product-status', '--product-id', ids.join(',')], p, COMMANDS);
    assert.equal(r.code, 0, r.err);
    assert.equal(p.requests.length, 20);
    assert.deepEqual(r.json().rows.map((x) => x.productId), ids, 'the rows keep the order of the ids asked for');
    assert.equal(r.json().found, 20);
    assert.ok(peak >= 2 && peak <= 4, `reads overlapped, but never more than four at a time (peak ${peak})`);
    closedAll(p);
    const over = stockPlatform();
    const refused = await runCli(['fxg', 'product-status', '--product-id', [...ids, '2000000000000000499'].join(',')], over, COMMANDS);
    assert.equal(refused.code, 2);
    assert.equal(over.made, 0);
});

test('product-status: the captured stock row shape (status 1 / check_status 7 in every captured row) reads as offline', () => {
    const row = productRow(P2, { status: 1, check_status: 7 });
    assert.equal(lookupProduct(stockAnswer([row]), P2), row);
    assert.equal(shelfOf(row), 'offline');
});

// ---------------------------------------------------------------------------------------------------------------------
// over HTTP: one command of each family through fetch

const httpSession = () => sessionAt(['fxg']);

test('over HTTP, order-remarks sends the same GET (no token step) and an empty 200 is SCHEMA_MISMATCH with exactly one request', async () => {
    const fetch = fakeFetch(({ url }) => (url.searchParams.get('order_id') === O1 ? orderAnswer([orderRow(O1, '测试备注甲', 3)]) : new Response('', { status: 200, headers: { 'content-type': 'application/json' } })));
    const ok = await httpRun(['fxg', 'order-remarks', '--order-id', O1, '--transport', 'http', '--session-file', httpSession()], { fetch, extra: { commands: COMMANDS } });
    assert.equal(ok.code, 0, ok.err);
    assert.equal(fetch.calls.length, 1);
    assert.equal(fetch.calls[0].method, 'GET');
    assert.equal(new URL(fetch.calls[0].url).search, `?page=0&pageSize=10&order_by=create_time&order=desc&tab=all&appid=1&_bid=ffa_order&aid=4272&order_id=${O1}`);
    assert.deepEqual(ok.json().rows, [{ orderId: O1, found: true, remark: '测试备注甲', star: 3 }]);
    const empty = fakeFetch(() => new Response('', { status: 200, headers: { 'content-type': 'application/json' } }));
    const r = await httpRun(['fxg', 'order-remarks', '--order-id', O1, '--transport', 'http', '--session-file', httpSession()], { fetch: empty, extra: { commands: COMMANDS } });
    assert.equal(r.code, 1);
    assert.match(r.err, /\[SCHEMA_MISMATCH\].*the answer is not JSON \(HTTP 200, 0 bytes\); an empty body is not an answer/);
    assert.equal(empty.calls.length, 1, 'no retry');
});

test('over HTTP, product-status sends the same POST after the anti-forgery token step, and an empty 200 is SCHEMA_MISMATCH with exactly one POST', async () => {
    const fetch = fakeFetch(({ url }) => (url.pathname === '/getSecsdkCsrfToken'
        ? new Response(null, { status: 204, headers: { 'x-ware-csrf-token': '0,FAKE-TOKEN,86400' } })
        : stockAnswer([productRow(P1)])));
    const ok = await httpRun(['fxg', 'product-status', '--product-id', P1, '--transport', 'http', '--session-file', httpSession()], { fetch, extra: { commands: COMMANDS } });
    assert.equal(ok.code, 0, ok.err);
    const posts = fetch.calls.filter((c) => c.method === 'POST');
    assert.equal(posts.length, 1);
    assert.equal(new URL(posts[0].url).pathname, '/stock/manage/list');
    assert.equal(posts[0].body, JSON.stringify({ page: 1, pageSize: 10, sort: 0, page_size: 10, product_id_name_list: [P1], appid: 1, _bid: 'ffa_order', aid: 4272 }));
    assert.equal(ok.json().rows[0].shelf, 'on-sale');
    const empty = fakeFetch(({ url }) => (url.pathname === '/getSecsdkCsrfToken'
        ? new Response(null, { status: 204, headers: { 'x-ware-csrf-token': '0,FAKE-TOKEN,86400' } })
        : new Response('', { status: 200, headers: { 'content-type': 'application/json' } })));
    const r = await httpRun(['fxg', 'product-status', '--product-id', P1, '--transport', 'http', '--session-file', httpSession()], { fetch: empty, extra: { commands: COMMANDS } });
    assert.equal(r.code, 1);
    assert.match(r.err, /\[SCHEMA_MISMATCH\].*the answer is not JSON \(HTTP 200, 0 bytes\)/);
    assert.equal(empty.calls.filter((c) => c.method === 'POST').length, 1, 'no retry');
});
