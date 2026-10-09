import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as productBin from '../src/commands/fxg/product-delete-bin.mjs';
import { binPage, binRowProjection } from '../src/commands/fxg/product-delete-bin.mjs';
import { CHECK_STATUS_NAMES, STATUS_NAMES, nameOrNull } from '../src/commands/fxg/product-shelf-common.mjs';
import { fakeFetch, run as httpRun, sessionAt } from './http-helpers.mjs';
import { LOGIN_ANSWER, answered, makePlatform, runCli } from './fxg-shelf-helpers.mjs';

// fxg product-recycle-bin (registration-ready; the request has never been seen on the wire — only the on-sale tab of the same list was captured): the contract of the read
// commands (test/read-commands.test.mjs): the request as the page's code builds it, the projection of an answer with the evidenced structure, a legitimate empty answer, contract
// violations, a platform error and a login answer, paging, usage errors before any request, --raw, and one command through HTTP. Run through the real dispatch by the io.commands hook.
// The platform is a stand-in behind the real PageTransport; every id, name and number is made up.

const COMMANDS = { fxg: { 'product-recycle-bin': productBin } };
const P1 = '2000000000000000201';
const P2 = '2000000000000000202';
const P3 = '2000000000000000203';
const OPS = (recover = 'enable', purge = 'enable') => [
    { name: '恢复', key: 'recover', status: recover, reason: recover === 'enable' ? '' : '暂不可恢复', app_link: '', jump_url: '', hover: null },
    { name: '删除', key: 'complete_delete', status: purge, reason: '', app_link: '', jump_url: '', hover: null },
];

/** A row of the captured goods-list shape (product_id a digit string, status / check_status integers, times and name as text, operations a list). */
const row = (id, extra = {}) => ({
    product_id: id, name: `测试商品${id.slice(-1)}`, status: 2, check_status: 3, create_time: '2026-09-01 10:00:00', update_time: '2026-09-02 11:00:00', draft_status: 3, is_prize: false,
    operations: OPS(), img: 'https://example.invalid/i.png', market_price: 100 + Number(id.slice(-1)), ...extra,
});
const answer = (rows, extra = {}) => ({ st: 0, code: 0, msg: 'success', data: rows, total: rows.length, page: 0, size: 20, ...extra });
const closedAll = (p) => assert.equal(p.closed, p.made, 'every transport that was made was closed');

/** A platform whose recycle bin holds `rows`; it pages as the page's list does (page from 0). */
function binPlatform(rows, { total = rows.length } = {}) {
    return makePlatform(({ url }) => {
        if (url.pathname !== '/product/tproduct/list') return answered(url.href, { code: 999, msg: `unexpected ${url.pathname}` });
        const wanted = url.searchParams.getAll('product_id[]');
        const pool = wanted.length ? rows.filter((r) => wanted.includes(r.product_id)) : rows;
        const page = Number(url.searchParams.get('page'));
        const size = Number(url.searchParams.get('pageSize'));
        return answered(url.href, answer(pool.slice(page * size, (page + 1) * size), { total: wanted.length ? pool.length : total, page, size }));
    });
}

test('the fixture tells its fields apart: distinct ids, names, prices; the operation statuses are not all the same', () => {
    const rows = [P1, P2, P3].map((id) => row(id));
    for (const key of ['product_id', 'name', 'market_price']) assert.equal(new Set(rows.map((r) => r[key])).size, 3, key);
    assert.notEqual(row(P1).create_time, row(P1).update_time);
    assert.notDeepEqual(OPS('enable', 'enable'), OPS('disable', 'enable'));
    assert.notEqual(row(P1).status, row(P1).check_status);
});

test('the request is the page\'s list request for the 回收站 tab: GET, page 0, the default page size, tab deleted, status 2, the empty values, no signature keys', async () => {
    const p = binPlatform([row(P1), row(P2)]);
    const r = await runCli(['fxg', 'product-recycle-bin'], p, COMMANDS);
    assert.equal(r.code, 0, r.err);
    assert.equal(p.requests.length, 1);
    const sent = p.requests[0];
    const url = new URL(sent.url);
    assert.equal(sent.method, 'GET');
    assert.equal(sent.body, null);
    assert.equal(url.origin + url.pathname, 'https://fxg.jinritemai.com/product/tproduct/list');
    assert.deepEqual([...url.searchParams], [
        ['page', '0'], ['pageSize', '20'], ['draft_status', '0'], ['tab', 'deleted'], ['business_type', '4'], ['is_online', ''], ['not_for_sale_search_type', '1'],
        ['check_status', ''], ['status', '2'], ['order_field', 'audit_time'], ['sort', 'desc'], ['appid', '1'], ['_bid', 'ffa_goods'],
    ]);
    for (const added of ['__token', '_lid', 'a_bogus', 'verifyFp', 'fp', 'product_id[]']) assert.equal(url.searchParams.has(added), false, added);
    assert.deepEqual(p.ledger.map((l) => l.purpose), ['request'], 'a read, not a write');
    closedAll(p);
    // with --product-id the page's product search is added: the id as an array
    const q = binPlatform([row(P1), row(P2)]);
    const one = await runCli(['fxg', 'product-recycle-bin', '--product-id', P2], q, COMMANDS);
    assert.equal(one.code, 0, one.err);
    assert.deepEqual([...new URL(q.requests[0].url).searchParams].filter(([k]) => k === 'product_id[]'), [['product_id[]', P2]]);
    assert.equal(new URL(q.requests[0].url).search.includes(`product_id%5B%5D=${P2}`), true);
    assert.equal(one.json().productId, P2);
    assert.deepEqual(one.json().rows.map((x) => x.productId), [P2]);
    closedAll(q);
});

test('the projection: the platform\'s numbers, the page\'s names for them (null for a number it has none for), the times as sent, each operation\'s key and status — and nothing else', async () => {
    const rows = [
        row(P1), row(P2, { check_status: 7, operations: OPS('disable', 'enable') }), row(P3, { check_status: 99, operations: [{ key: 'view', status: 'hidden' }] }),
    ];
    const r = await runCli(['fxg', 'product-recycle-bin'], binPlatform(rows), COMMANDS);
    assert.equal(r.code, 0, r.err);
    const res = r.json();
    assert.deepEqual([res.site, res.command, res.tab, res.total, res.returned, res.complete, res.pages], ['fxg', 'product-recycle-bin', 'deleted', 3, 3, true, 1]);
    assert.deepEqual(res.rows[0], {
        productId: P1, name: '测试商品1', status: 2, statusName: '删除', checkStatus: 3, checkStatusName: '审核通过', createTime: '2026-09-01 10:00:00', updateTime: '2026-09-02 11:00:00',
        operations: [{ key: 'recover', status: 'enable' }, { key: 'complete_delete', status: 'enable' }],
    });
    assert.deepEqual([res.rows[1].statusName, res.rows[1].checkStatusName, res.rows[1].operations[0]], ['删除', '可直接上架', { key: 'recover', status: 'disable' }]);
    assert.deepEqual([res.rows[2].statusName, res.rows[2].checkStatusName, res.rows[2].operations], ['删除', null, [{ key: 'view', status: 'hidden' }]]);
    // the projection itself names any status the page's enum has, and none it has not (a status other than 2 never reaches it through the command: see the tab test below)
    assert.deepEqual([1, -2, 0, 9].map((status) => binRowProjection(row(P1, { status })).statusName), ['下线', '彻底删除', '在线', null]);
    assert.deepEqual(Object.keys(res.rows[0]).sort(), ['checkStatus', 'checkStatusName', 'createTime', 'name', 'operations', 'productId', 'status', 'statusName', 'updateTime']);
    assert.doesNotMatch(r.out, /market_price|example\.invalid|暂不可恢复/, 'no price, image or reason text in the projection');
});

test('a prototype key is never a name, and a number the page has no name for stays null', () => {
    for (const key of ['constructor', '__proto__', 'toString', 'hasOwnProperty', 'valueOf']) {
        assert.equal(nameOrNull(STATUS_NAMES, key), null, key);
        assert.equal(nameOrNull(CHECK_STATUS_NAMES, key), null, key);
    }
    for (const n of [3, 9, -1, 99, 1.5, NaN, undefined, null]) assert.equal(nameOrNull(STATUS_NAMES, n), null, String(n));
    assert.equal(nameOrNull(STATUS_NAMES, -2), '彻底删除');
    assert.equal(nameOrNull(STATUS_NAMES, 2), '删除');
    assert.equal(nameOrNull(CHECK_STATUS_NAMES, 7), '可直接上架');
    assert.equal(binRowProjection(row(P1, { status: 0, check_status: 6 })).checkStatusName, '商品解封');
    assert.equal(binRowProjection(row(P1, { status: 4, check_status: 8 })).statusName, null);
});

test('a legitimate empty answer (the list answers with no rows and total 0): an empty result that is complete — not an error and not "no data"', async () => {
    const r = await runCli(['fxg', 'product-recycle-bin'], binPlatform([]), COMMANDS);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual([r.json().rows, r.json().total, r.json().returned, r.json().complete], [[], 0, 0, true]);
});

test('--raw keeps the platform\'s whole row, including what the projection leaves out', async () => {
    const r = await runCli(['fxg', 'product-recycle-bin', '--raw'], binPlatform([row(P1)]), COMMANDS);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().rows, [row(P1)]);
});

test('an answer that does not fit the contract is SCHEMA_MISMATCH (exit 1): the list missing or of another type, a row without an id, a total that is missing or disagrees, and every field the captured rows have', async () => {
    const good = row(P1);
    const cases = {
        'no data': [() => ({ st: 0, code: 0, msg: 'success', total: 0 }), /"data" is missing, not a list/],
        'data is an object': [() => ({ st: 0, code: 0, msg: 'success', data: {}, total: 0 }), /"data" is an object, not a list/],
        'data is null': [() => ({ st: 0, code: 0, msg: 'success', data: null, total: 0 }), /"data" is null, not a list/],
        'data is text': [() => ({ st: 0, code: 0, msg: 'success', data: 'x', total: 0 }), /"data" is a string, not a list/],
        'no total': [() => ({ st: 0, code: 0, msg: 'success', data: [good] }), /"total" is missing/],
        'a total that is not a count': [() => answer([good], { total: 'many' }), /"total" is a string \("many"\)/],
        'a negative total': [() => answer([good], { total: -1 }), /"total" is a number \(-1\)/],
        'a row without an id': [() => answer([{ ...good, product_id: undefined }]), /row 0 of "data" has no product_id/],
        'a null row': [() => ({ st: 0, code: 0, msg: 'success', data: [null], total: 1 }), /row 0 of "data" has no product_id/],
        'an empty row': [() => ({ st: 0, code: 0, msg: 'success', data: [{}], total: 1 }), /row 0 of "data" has no product_id/],
        'an id that is a JSON number': [() => answer([{ ...good, product_id: 2000000000000000201 }]), /product_id is not a string/],
        'no status': [() => answer([{ ...good, status: undefined }]), /"status" is missing or not a whole number/],
        'a status that is text': [() => answer([{ ...good, status: '2' }]), /"status" is missing or not a whole number/],
        'a fractional status': [() => answer([{ ...good, status: 2.5 }]), /"status" is missing or not a whole number/],
        'a null status': [() => answer([{ ...good, status: null }]), /"status" is missing or not a whole number/],
        'no check_status': [() => answer([{ ...good, check_status: undefined }]), /"check_status" is missing or not a whole number/],
        'no name': [() => answer([{ ...good, name: undefined }]), /"name" is missing or not text/],
        'a name that is a number': [() => answer([{ ...good, name: 5 }]), /"name" is missing or not text/],
        'no create_time': [() => answer([{ ...good, create_time: undefined }]), /"create_time" is missing or not text/],
        'an update_time that is a number': [() => answer([{ ...good, update_time: 1790000000 }]), /"update_time" is missing or not text/],
        'no operations': [() => answer([{ ...good, operations: undefined }]), /"operations" is missing/],
        'operations that is an object': [() => answer([{ ...good, operations: {} }]), /"operations" is not a list/],
        'an operation that is null': [() => answer([{ ...good, operations: [null] }]), /operations\[0\] is not an object/],
        'an operation without a key': [() => answer([{ ...good, operations: [{ status: 'enable' }] }]), /operations\[0\] has no key text/],
        'an operation with an empty key': [() => answer([{ ...good, operations: [{ key: '', status: 'enable' }] }]), /operations\[0\] has no key text/],
        'an operation without a status': [() => answer([{ ...good, operations: [{ key: 'recover' }] }]), /operations\[0\] has no status text/],
        'an operation whose status is a boolean': [() => answer([{ ...good, operations: [{ key: 'recover', status: true }] }]), /operations\[0\] has no status text/],
    };
    for (const [label, [make, pattern]] of Object.entries(cases)) {
        const p = makePlatform(({ url }) => answered(url.href, make()));
        const r = await runCli(['fxg', 'product-recycle-bin'], p, COMMANDS);
        assert.equal(r.code, 1, `${label}: ${r.err}`);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/, label);
        assert.match(r.err, pattern, label);
        assert.equal(r.out, '', `${label}: nothing on stdout`);
        closedAll(p);
    }
    // --raw is checked too: a changed answer is never handed on unexamined
    const raw = makePlatform(({ url }) => answered(url.href, answer([{ ...good, status: '2' }])));
    const r = await runCli(['fxg', 'product-recycle-bin', '--raw'], raw, COMMANDS);
    assert.equal(r.code, 1);
    assert.match(r.err, /\[SCHEMA_MISMATCH\]/);
    closedAll(raw);
});

test('binPage: the rows and total of an answer, or SCHEMA_MISMATCH — and a total smaller than the rows is not swallowed', () => {
    assert.equal(binPage(answer([row(P1)])).total, 1);
    assert.equal(binPage(answer([])).list.length, 0);
    const p = makePlatform(({ url }) => answered(url.href, answer([row(P1), row(P2)], { total: 1 })));
    return runCli(['fxg', 'product-recycle-bin'], p, COMMANDS).then((r) => {
        assert.equal(r.code, 0, r.err);
        assert.deepEqual([r.json().complete, r.json().totalExceeded], [false, { reported: 1, returned: 2 }], 'more rows than the answer\'s own total: not complete, and it says so');
        closedAll(p);
    });
});

test('a platform business error passes through with its code and words (exit 1) — an error for "nothing found" is NOT read as an empty bin; a login answer is 77; a wall is 76', async () => {
    const refused = makePlatform(({ url }) => answered(url.href, { st: 1, code: 500, msg: '商品查询失败' }));
    const r = await runCli(['fxg', 'product-recycle-bin'], refused, COMMANDS);
    assert.equal(r.code, 1);
    assert.match(r.err, /\[PLATFORM_ERROR\].*code 500 — 商品查询失败/);
    assert.equal(r.out, '');
    closedAll(refused);
    const login = makePlatform(({ url }) => answered(url.href, LOGIN_ANSWER));
    const l = await runCli(['fxg', 'product-recycle-bin'], login, COMMANDS);
    assert.equal(l.code, 77);
    assert.equal(login.requests.length, 1, 'not retried');
    closedAll(login);
    const wall = makePlatform(({ url }) => answered(url.href, {}, { status: 429 }));
    const w = await runCli(['fxg', 'product-recycle-bin'], wall, COMMANDS);
    assert.equal(w.code, 76);
    assert.equal(wall.requests.length, 1, 'not retried');
    closedAll(wall);
});

test('paging: several pages counted from 0, a short last page ends it, --limit and --max-pages stop it (and say it is not complete), a repeated first row is reported', async () => {
    const ids = Array.from({ length: 5 }, (_, i) => `20000000000000004${String(i).padStart(2, '0')}`);
    const rows = ids.map((id) => row(id));
    const all = binPlatform(rows);
    const r = await runCli(['fxg', 'product-recycle-bin', '--page-size', '2'], all, COMMANDS);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().rows.map((x) => x.productId), ids);
    assert.deepEqual([r.json().pages, r.json().total, r.json().complete], [3, 5, true]);
    assert.deepEqual(all.requests.map((x) => new URL(x.url).searchParams.get('page')), ['0', '1', '2'], 'counted from 0');
    assert.deepEqual(all.requests.map((x) => new URL(x.url).searchParams.get('pageSize')), ['2', '2', '2']);
    closedAll(all);
    const limited = binPlatform(rows);
    const l = await runCli(['fxg', 'product-recycle-bin', '--page-size', '2', '--limit', '3'], limited, COMMANDS);
    assert.deepEqual(l.json().rows.map((x) => x.productId), ids.slice(0, 3));
    assert.equal(l.json().complete, false);
    assert.equal(limited.requests.length, 2, 'stops once the limit can be met');
    const capped = binPlatform(rows);
    const c = await runCli(['fxg', 'product-recycle-bin', '--page-size', '2', '--max-pages', '2'], capped, COMMANDS);
    assert.equal(c.json().returned, 4);
    assert.equal(c.json().complete, false);
    assert.equal(capped.requests.length, 2);
    // a listing that shifted while it was read: the first row comes again on the next page
    let n = 0;
    const shifting = makePlatform(({ url }) => {
        n += 1;
        return answered(url.href, answer(n === 1 ? [row(ids[0]), row(ids[1])] : [row(ids[1])], { total: 3 }));
    });
    const s = await runCli(['fxg', 'product-recycle-bin', '--page-size', '2'], shifting, COMMANDS);
    assert.equal(s.json().complete, false);
    assert.deepEqual(s.json().duplicateIds, [ids[1]]);
    closedAll(shifting);
});

test('--product-id: an answer that lists rows of other products is SCHEMA_MISMATCH — a filter that was not honoured must not read as the answer for the product asked for (the filter has never been seen on the wire)', async () => {
    const ASKED = '2000000000000000999';
    for (const [label, asked, rows] of [
        ['a listing that ignored the filter and answered the whole bin', ASKED, [row(P1), row(P2), row(P3)]],
        ['the product asked for AND another one', P1, [row(P1), row(P2)]],
        ['only another product', P1, [row(P2)]],
    ]) {
        for (const extra of [[], ['--raw']]) {
            const p = makePlatform(({ url }) => answered(url.href, answer(rows)));
            const r = await runCli(['fxg', 'product-recycle-bin', '--product-id', asked, ...extra], p, COMMANDS);
            assert.equal(r.code, 1, `${label} ${extra.join(' ')}: ${r.err}`);
            assert.match(r.err, /\[SCHEMA_MISMATCH\]/, label);
            assert.match(r.err, /the product_id filter may not have been honoured/, label);
            assert.equal(r.out, '', `${label}: nothing on stdout, so no header can name a product the rows are not about`);
            assert.equal(p.requests.length, 1, `${label}: one request, no paging on a listing that cannot be trusted`);
            closedAll(p);
        }
    }
    // the same answer WITHOUT --product-id is simply the whole bin (nothing was asked for)
    const whole = await runCli(['fxg', 'product-recycle-bin'], makePlatform(({ url }) => answered(url.href, answer([row(P1), row(P2), row(P3)]))), COMMANDS);
    assert.equal(whole.code, 0, whole.err);
    assert.equal(whole.json().returned, 3);
    // a filter that IS honoured: the row when the product is in the bin, an empty complete result when it is not (asked for, not found — and the header says which)
    const inBin = await runCli(['fxg', 'product-recycle-bin', '--product-id', P2], binPlatform([row(P1), row(P2)]), COMMANDS);
    assert.equal(inBin.code, 0, inBin.err);
    assert.deepEqual([inBin.json().productId, inBin.json().rows.map((x) => x.productId), inBin.json().complete], [P2, [P2], true]);
    const notThere = await runCli(['fxg', 'product-recycle-bin', '--product-id', P3], binPlatform([row(P1), row(P2)]), COMMANDS);
    assert.equal(notThere.code, 0, notThere.err);
    assert.deepEqual([notThere.json().productId, notThere.json().rows, notThere.json().total, notThere.json().complete], [P3, [], 0, true]);
    // binPage itself: the check is opt-in by the id that was asked for
    assert.equal(binPage(answer([row(P1), row(P2)])).list.length, 2);
    assert.equal(binPage(answer([row(P1)]), 'x', { productId: P1 }).list.length, 1);
    assert.equal(binPage(answer([]), 'x', { productId: P1 }).list.length, 0);
    assert.throws(() => binPage(answer([row(P1), row(P2)]), 'x', { productId: P1 }), /the product_id filter may not have been honoured/);
    assert.throws(() => binPage(answer([row(P2)]), 'x', { productId: P1 }), /the product_id filter may not have been honoured/);
});

test('the tab: every row of an answer for the 回收站 must read status 2, the status the request asks for — an answer with rows of another status means the tab / status filter was not honoured (never seen on the wire), and it is SCHEMA_MISMATCH, not a list of products shown as the recycle bin', async () => {
    const onSale = (id) => row(id, { status: 0, check_status: 3 });
    for (const [label, rows, pattern] of [
        ['a listing that ignored the tab and answered on-sale products', [onSale(P1), onSale(P2), onSale(P3)], /lists 3 of 3 row\(s\) whose status is not 2 \(status 0 在线 ×3\)/],
        ['the recycle bin\'s row and an on-sale one', [row(P1), onSale(P2)], /lists 1 of 2 row\(s\) whose status is not 2 \(status 0 在线 ×1\)/],
        ['rows of several other statuses', [row(P1, { status: 1 }), row(P2, { status: -2 }), row(P3, { status: 9 }), row('2000000000000000204', { status: 1 })], /lists 4 of 4 row\(s\) whose status is not 2 \(status 1 下线 ×2, status -2 彻底删除 ×1, status 9 ×1\)/],
    ]) {
        for (const extra of [[], ['--raw']]) {
            const p = makePlatform(({ url }) => answered(url.href, answer(rows)));
            const r = await runCli(['fxg', 'product-recycle-bin', ...extra], p, COMMANDS);
            assert.equal(r.code, 1, `${label} ${extra.join(' ')}: ${r.err}`);
            assert.match(r.err, /\[SCHEMA_MISMATCH\]/, label);
            assert.match(r.err, pattern, label);
            assert.match(r.err, /although the request asked for the recycle bin \(tab deleted, status 2\); the tab \/ status filter may not have been honoured, so nothing here is shown as the recycle bin/, label);
            assert.equal(r.out, '', `${label}: nothing on stdout, so no header can call these rows the recycle bin`);
            assert.equal(p.requests.length, 1, `${label}: one request, no paging on a listing that cannot be trusted`);
            closedAll(p);
        }
    }
    // the asked-for product itself, but in another state: the same (the row is the product's and it is not in the bin)
    const one = makePlatform(({ url }) => answered(url.href, answer([onSale(P2)])));
    const r = await runCli(['fxg', 'product-recycle-bin', '--product-id', P2], one, COMMANDS);
    assert.equal(r.code, 1);
    assert.match(r.err, /\[SCHEMA_MISMATCH\].*lists 1 of 1 row\(s\) whose status is not 2/);
    assert.doesNotMatch(r.err, /the product_id filter may not have been honoured/, 'the product filter was honoured; it is the tab that was not');
    // a tab that IS honoured: rows of status 2 only, whatever their check_status — and an empty bin
    const fine = await runCli(['fxg', 'product-recycle-bin'], binPlatform([row(P1), row(P2, { check_status: 7 }), row(P3, { check_status: 5 })]), COMMANDS);
    assert.equal(fine.code, 0, fine.err);
    assert.deepEqual(fine.json().rows.map((x) => [x.status, x.checkStatus]), [[2, 3], [2, 7], [2, 5]]);
    // binPage itself
    assert.equal(binPage(answer([row(P1), row(P2)])).list.length, 2);
    assert.equal(binPage(answer([])).list.length, 0);
    assert.throws(() => binPage(answer([row(P1), onSale(P2)])), /lists 1 of 2 row\(s\) whose status is not 2/);
    assert.throws(() => binPage(answer([onSale(P1)]), '回收站 page 3'), /^.*回收站 page 3.*lists 1 of 1 row\(s\) whose status is not 2/s);
    // a row that is not the product's is still reported as that (the product filter is checked first)
    assert.throws(() => binPage(answer([onSale(P2)]), 'x', { productId: P1 }), /the product_id filter may not have been honoured/);
    // the write commands read a row of another status per product (blocked, in the platform's numbers), and are not changed by this: test/fxg-shelf-recover.test.mjs, fxg-shelf-purge.test.mjs
});

test('a read command\'s usage error is about a READ: asking for two ids says "this command takes at most 1 at a time", never "this write"', async () => {
    const p = binPlatform([row(P1)]);
    const r = await runCli(['fxg', 'product-recycle-bin', '--product-id', `${P1},${P2}`], p, COMMANDS);
    assert.equal(r.code, 2);
    assert.match(r.err, /--product-id names 2 ids; this command takes at most 1 at a time/);
    assert.doesNotMatch(r.err, /this write/);
    assert.equal(p.made, 0);
});

test('usage errors come before any request or transport: a bad --page-size / --limit / --max-pages / --product-id, an unknown option, a second id', async () => {
    for (const argv of [
        ['--page-size', '0'], ['--page-size', 'x'], ['--page-size', '101'], ['--limit', '0'], ['--limit', '-1'], ['--max-pages', '0'], ['--product-id', ''], ['--product-id', 'abc'], ['--product-id', '007'],
        ['--product-id', `${P1},${P2}`], ['--product-id', 'constructor'], ['--product-id', '__proto__'], ['--bogus'], ['--transport', 'carrier-pigeon'],
    ]) {
        const p = binPlatform([row(P1)]);
        const r = await runCli(['fxg', 'product-recycle-bin', ...argv], p, COMMANDS);
        assert.equal(r.code, 2, `${argv.join(' ')}: ${r.err}`);
        assert.equal(p.requests.length, 0, argv.join(' '));
        assert.equal(p.made, 0, `no transport was made: ${argv.join(' ')}`);
    }
});

test('over HTTP, the same GET is sent (no token step) and an empty 200 is SCHEMA_MISMATCH with exactly one request — never "an empty recycle bin"', async () => {
    const session = sessionAt(['fxg']);
    const fetch = fakeFetch(() => answer([row(P1), row(P2)]));
    const ok = await httpRun(['fxg', 'product-recycle-bin', '--transport', 'http', '--session-file', session], { fetch, extra: { commands: COMMANDS } });
    assert.equal(ok.code, 0, ok.err);
    assert.equal(fetch.calls.length, 1);
    assert.equal(fetch.calls[0].method, 'GET');
    assert.equal(new URL(fetch.calls[0].url).search, '?page=0&pageSize=20&draft_status=0&tab=deleted&business_type=4&is_online=&not_for_sale_search_type=1&check_status=&status=2&order_field=audit_time&sort=desc&appid=1&_bid=ffa_goods');
    assert.deepEqual(ok.json().rows.map((x) => x.productId), [P1, P2]);
    const empty = fakeFetch(() => new Response('', { status: 200, headers: { 'content-type': 'application/json' } }));
    const r = await httpRun(['fxg', 'product-recycle-bin', '--transport', 'http', '--session-file', session], { fetch: empty, extra: { commands: COMMANDS } });
    assert.equal(r.code, 1);
    assert.match(r.err, /\[SCHEMA_MISMATCH\].*the answer is not JSON \(HTTP 200, 0 bytes\); an empty body is not an answer/);
    assert.equal(empty.calls.length, 1, 'no retry');
});

test('help: says it is read only, names the request, that the request was never seen on the wire, and that an error is not an empty bin', () => {
    const first = productBin.help.split('\n')[0];
    assert.match(first, /^dy fxg product-recycle-bin — .* \(read only\)$/);
    const text = productBin.help.replace(/\s+/g, ' ');
    for (const word of ['GET /product/tproduct/list', 'tab deleted, status 2', 'fxg product-recover', 'fxg product-purge', 'never read as an empty bin', 'only the on-sale tab of this list was ever captured', '--product-id', '--raw', '--transport', 'the two commands refuse a row whose list does not offer their operation',
        'a row whose status is not 2 is SCHEMA_MISMATCH']) {
        assert.ok(text.includes(word), word);
    }
});
