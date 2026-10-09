import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    CHECK_STATUS_NAMES, CHANNEL_TYPE, GOODS_COMMON, GOODS_QUERY, IN_BIN, MAX_PRODUCTS, NOT_IN_BIN, OFFLINE, ON_SALE, STATUS_NAMES, batchFields, binText, goodsFormRequest, idsOnlyFields,
    launchText, lookupBinRow, newOperationId, operationOf, operationRefusal, parseBatchProductAnswer, recycleBinRequest, shelfText, readTargets,
} from '../src/commands/fxg/product-shelf-common.mjs';
import { FORM_CONTENT_TYPE, formPost, idText, pageFormEncode, parseReadIds } from '../src/commands/fxg/product-shelf-form.mjs';
import { SITES } from '../src/sites.mjs';

// The helper modules of the 抖店 shelf / delete commands, one function at a time: the form encoder, the operation id, the batch answer, the recycle-bin listing's contract, the
// platform's own operation list, and the state texts. Every id and number here is made up; the enum tables are compared with the page's own code literally (420.692e619a.js @2325 / @3219).

const P1 = '2000000000000000201';
const P2 = '2000000000000000202';
const P3 = '2000000000000000203';

test('the two enum tables are the page\'s own, literally: check_status 0..7 and status 0, 1, 2, -2; a lookup never reads a prototype key', () => {
    assert.deepEqual({ ...CHECK_STATUS_NAMES }, { 0: '初始化', 1: '未提交', 2: '商品审核中', 3: '审核通过', 4: '商品审核驳回', 5: '封禁', 6: '商品解封', 7: '可直接上架' });
    assert.deepEqual({ ...STATUS_NAMES }, { 0: '在线', 1: '下线', 2: '删除', '-2': '彻底删除' });
    for (const key of ['constructor', '__proto__', 'toString', 'hasOwnProperty']) {
        assert.equal(launchText({ status: 1, check_status: key }), `(status 1 下线, check_status ${key})`, key);
        assert.equal(launchText({ status: key, check_status: 7 }), `(status ${key}, check_status 7 可直接上架)`, key);
        assert.equal(binText({ status: key }), `(recycle-bin list row with status ${key})`, key);
    }
    assert.throws(() => { CHECK_STATUS_NAMES[9] = 'x'; }, TypeError, 'the tables are frozen');
});

test('the form encoder is the page\'s own: arrays as key[], objects as key[field], null and undefined nothing, text encoded', () => {
    assert.equal(pageFormEncode({ a: 1, b: 'x y', c: true, d: false, e: [1, 'z'], f: { g: 2, h: [3] }, i: null, j: undefined, k: '' }), 'a=1&b=x%20y&c=true&d=false&e%5B%5D=1&e%5B%5D=z&f%5Bg%5D=2&f%5Bh%5D%5B%5D=3&k=');
    assert.equal(pageFormEncode({ q: 'é&=+/?#' }), 'q=%C3%A9%26%3D%2B%2F%3F%23');
    assert.equal(pageFormEncode({}), '');
    assert.equal(pageFormEncode({ f() {} }), '', 'a function appends nothing');
    assert.equal(pageFormEncode([1, 2]), '', 'a top-level array has no key to append under');
});

test('formPost: a POST whose body is the encoded string, with the content type axios puts on a string body and the query the page\'s request class sends', () => {
    const request = formPost({ site: SITES.fxg, path: '/x/y', query: { appid: '1' }, fields: { product_ids: [P1, P2], appid: 1 } });
    assert.equal(request.method, 'POST');
    assert.equal(request.url, 'https://fxg.jinritemai.com/x/y?appid=1');
    assert.equal(request.body, `product_ids%5B%5D=${P1}&product_ids%5B%5D=${P2}&appid=1`);
    assert.deepEqual(request.headers, [['Content-Type', FORM_CONTENT_TYPE]]);
    assert.equal(request.bodyType, 'form');
    assert.equal(FORM_CONTENT_TYPE, 'application/x-www-form-urlencoded');
    const goods = goodsFormRequest(SITES.fxg, '/product/tproduct/batchOffline', batchFields([P1], 'op_1'));
    assert.equal(goods.url, 'https://fxg.jinritemai.com/product/tproduct/batchOffline?appid=1&_bid=ffa_goods');
    assert.equal(goods.body, `product_ids%5B%5D=${P1}&channel_type=10&operation_id=op_1&appid=1&_bid=ffa_goods`);
});

test('the fields: batch shelf / delete requests carry the channel type and the operation id, purge and recover only the ids; both carry the page\'s two common keys', () => {
    assert.deepEqual(batchFields([P1, P2], 'x'), { product_ids: [P1, P2], channel_type: '10', operation_id: 'x', appid: 1, _bid: 'ffa_goods' });
    assert.deepEqual(idsOnlyFields([P1]), { product_ids: [P1], appid: 1, _bid: 'ffa_goods' });
    assert.deepEqual({ ...GOODS_QUERY }, { appid: '1', _bid: 'ffa_goods' });
    assert.deepEqual({ ...GOODS_COMMON }, { appid: 1, _bid: 'ffa_goods' });
    assert.equal(CHANNEL_TYPE, '10');
    assert.equal(MAX_PRODUCTS, 20);
    assert.throws(() => { GOODS_QUERY.appid = '2'; }, TypeError, 'frozen');
});

test('the operation id is the page\'s H5(name)_<ms>_<12 hex>-<6 hex>-<12 hex>, fresh each time, from the clock it is given, for any name', () => {
    const now = 1790000000000;
    for (const name of ['batch_offline', 'batch_online', 'batch_delete']) {
        const a = newOperationId(name, now);
        assert.match(a, new RegExp(`^${name}_1790000000000_[0-9a-f]{12}-[0-9a-f]{6}-[0-9a-f]{12}$`));
        assert.notEqual(a, newOperationId(name, now));
    }
    assert.match(newOperationId('batch_delete'), /^batch_delete_\d{13}_[0-9a-f]{12}-[0-9a-f]{6}-[0-9a-f]{12}$/);
});

test('idText: a digit string as it is; a safe integer as its digits; anything else (a number above 2^53, empty, null, an object) is null', () => {
    assert.equal(idText(P1), P1);
    assert.equal(idText(7), '7');
    for (const bad of ['', null, undefined, 2 ** 60, 1.5, {}, [], true, NaN]) assert.equal(idText(bad), null, String(bad));
});

test('the state texts: on sale and offline are the page\'s labels; anything else is a parenthesised note that carries the platform\'s numbers and is never a value to write back', () => {
    assert.equal(shelfText({ status: 0, check_status: 3 }), ON_SALE);
    assert.equal(shelfText({ status: 1, check_status: 7 }), OFFLINE);
    assert.equal(shelfText({ status: 1, check_status: 3 }), OFFLINE, 'status 1 is 已下架 whatever its check_status');
    assert.equal(shelfText({ status: 0, check_status: 2 }), '(unrecognised: status 0, check_status 2)');
    assert.equal(launchText({ status: 1, check_status: 3 }), '(status 1 下线, check_status 3 审核通过)', 'for a launch only check_status 7 is offline');
    assert.equal(binText({ status: 2 }), IN_BIN);
    assert.equal(binText({ status: 1 }), '(recycle-bin list row with status 1 下线)');
    assert.equal(binText({ status: -2 }), '(recycle-bin list row with status -2 彻底删除)');
    assert.equal(NOT_IN_BIN, 'not-in-recycle-bin');
    for (const note of [shelfText({ status: 9, check_status: 9 }), launchText({ status: 9, check_status: 9 }), binText({ status: 9 })]) assert.match(note, /^\(.*\)$/, note);
});

// ---------------------------------------------------------------------------------------------------------------------

test('the recycle-bin listing request: the page\'s list request for the 回收站 tab, one product, with what `ec` sets for the tab — literally, key by key', () => {
    const request = recycleBinRequest(SITES.fxg, P1);
    assert.equal(request.method, 'GET');
    assert.deepEqual([...new URL(request.url).searchParams], [
        ['page', '0'], ['pageSize', '10'], ['draft_status', '0'], ['tab', 'deleted'], ['business_type', '4'], ['is_online', ''], ['not_for_sale_search_type', '1'],
        ['check_status', ''], ['status', '2'], ['order_field', 'audit_time'], ['sort', 'desc'], ['product_id[]', P1], ['appid', '1'], ['_bid', 'ffa_goods'],
    ]);
});

const binRowOk = (id = P1, extra = {}) => ({ product_id: id, status: 2, check_status: 3, name: '测试商品', operations: [{ key: 'recover', status: 'enable', reason: '' }], ...extra });
const answer = (data, total = data?.length, extra = {}) => ({ st: 0, code: 0, msg: 'success', data, total, page: 0, size: 10, ...extra });

test('lookupBinRow: the single row of the product asked for, null for an empty list with total 0', () => {
    assert.deepEqual(lookupBinRow(answer([binRowOk()]), P1), binRowOk());
    assert.equal(lookupBinRow(answer([]), P1), null);
    assert.equal(lookupBinRow(answer([], '0'), P1), null, 'a total as a string of digits is a total');
    assert.equal(lookupBinRow(answer([binRowOk()], 1), P1).status, 2);
    // a row without operations is a row (the captured rows all have them, but the gate is optional)
    const { operations, ...bare } = binRowOk();
    assert.equal(operations.length, 1);
    assert.equal(lookupBinRow(answer([bare]), P1).product_id, P1);
    // a row with total larger than the rows (paging) is fine when the wanted row is there
    assert.equal(lookupBinRow(answer([binRowOk()], 5), P1).product_id, P1);
});

test('lookupBinRow: contract violations are SCHEMA_MISMATCH — a list that is not a list, a row without an id, a total that is missing or contradicts the rows, another product, twice, a status that is not a number', () => {
    const mismatch = /SCHEMA_MISMATCH/;
    for (const bad of [
        {}, { total: 0 }, answer(undefined), answer(null), answer({}), answer('x'), answer(7), answer([{}], 1), answer([null], 1), answer([undefined], 1), answer([{ status: 2 }], 1),
        { st: 0, code: 0, msg: 'success', data: [binRowOk()] }, answer([binRowOk()], null), answer([binRowOk()], 'x'), answer([binRowOk()], -1), answer([binRowOk()], 1.5), answer([binRowOk()], {}),
        answer([binRowOk(), binRowOk('2000000000000000299')], 1),
        answer([], 3),
        answer([binRowOk('2000000000000000299')], 1),
        answer([binRowOk(), binRowOk()], 2),
        answer([binRowOk(P1, { product_id: 2000000000000000201 })], 1),
        answer([binRowOk(P1, { status: undefined })], 1), answer([binRowOk(P1, { status: '2' })], 1), answer([binRowOk(P1, { status: null })], 1), answer([binRowOk(P1, { status: 2.5 })], 1),
        answer([binRowOk(P1, { check_status: undefined })], 1), answer([binRowOk(P1, { check_status: '3' })], 1),
        answer([binRowOk(P1, { operations: {} })], 1), answer([binRowOk(P1, { operations: 'x' })], 1), answer([binRowOk(P1, { operations: null })], 1),
    ]) {
        assert.throws(() => lookupBinRow(bad, P1), mismatch, JSON.stringify(bad).slice(0, 140));
    }
    assert.throws(() => lookupBinRow(answer([binRowOk('2000000000000000299')], 1), P1), /the product_id filter may not have been honoured/);
    assert.throws(() => lookupBinRow(answer([binRowOk(), binRowOk()], 2), P1), /lists the product more than once/);
    assert.throws(() => lookupBinRow(answer([], 3), P1), /the list is empty but the answer reports a total of 3/);
    assert.throws(() => lookupBinRow(answer([binRowOk(), binRowOk(P2)], 1), P1), /lists 2 product\(s\) but reports a total of only 1/);
});

test('operationOf / operationRefusal read a row\'s own operation list the way the page does: enable is no refusal; anything else — and an operation the list does not offer at all — refuses in the platform\'s words; a row that carries no list says nothing', () => {
    const row = (operations) => ({ operations });
    assert.equal(operationOf(row([{ key: 'recover', status: 'enable', reason: '' }]), 'recover').status, 'enable');
    assert.equal(operationRefusal(row([{ key: 'recover', status: 'enable', reason: '' }]), 'recover'), undefined);
    assert.equal(operationRefusal(row([{ key: 'recover', status: 'disable', reason: '审核中' }]), 'recover'), 'the platform\'s own operation list marks "recover" as disable for this product (审核中)');
    assert.equal(operationRefusal(row([{ key: 'recover', status: 'hidden' }]), 'recover'), 'the platform\'s own operation list marks "recover" as hidden for this product');
    assert.equal(operationRefusal(row([{ key: 'recover' }]), 'recover'), 'the platform\'s own operation list marks "recover" as not enabled for this product');
    assert.equal(operationRefusal(row([{ key: 'recover', status: 7, reason: 5 }]), 'recover'), 'the platform\'s own operation list marks "recover" as not enabled for this product');
    assert.match(operationRefusal(row([{ key: 'recover', status: 'disable', reason: 'x'.repeat(400) }]), 'recover'), /\(x{160}\)$/, 'a reason is cut at 160 characters');
    // no list at all (or something that is not one): the platform said nothing about this row, which is never a refusal
    for (const none of [{}, { operations: undefined }, { operations: null }, { operations: {} }, { operations: 'x' }]) {
        assert.equal(operationOf(none, 'recover'), null, JSON.stringify(none));
        assert.equal(operationRefusal(none, 'recover'), undefined, JSON.stringify(none));
    }
    // a list that is there and does not hold the key: the page draws a row's actions from that list and from nothing else (async/65890.aec4cd17.js: one action per entry of `operations`,
    // none for a key that is not in it; the captured on-sale rows omit `online`, `recover` and `complete_delete` — what the row does not offer is not listed), so this is the platform's
    // own word that the row does not offer the operation — the same rule as the order row's action_map, and the one that keeps an irreversible purge from being sent
    for (const listed of [row([]), row([null]), row([7]), row([{ key: 'other', status: 'disable' }]), row([{ key: 'complete_delete', status: 'enable' }]), row([{ name: '恢复', status: 'enable' }])]) {
        assert.equal(operationOf(listed, 'recover'), null, JSON.stringify(listed));
        assert.match(operationRefusal(listed, 'recover'), /^the platform's own operation list for this product does not offer "recover" \(/, JSON.stringify(listed));
    }
    assert.equal(operationRefusal(row([]), 'recover'), 'the platform\'s own operation list for this product does not offer "recover" (the list is empty)');
    assert.equal(operationRefusal(row([null, 7, { name: '恢复' }]), 'recover'), 'the platform\'s own operation list for this product does not offer "recover" (the list has no operation with a key)');
    assert.equal(
        operationRefusal(row([{ key: 'edit', status: 'enable' }, { key: 'complete_delete', status: 'enable' }, { key: 'edit', status: 'disable' }]), 'recover'),
        'the platform\'s own operation list for this product does not offer "recover" (it lists: edit, complete_delete)',
        'the keys the list does have, once each, in the list\'s order',
    );
    const many = row(Array.from({ length: 14 }, (_, i) => ({ key: `op${i}${'z'.repeat(50)}`, status: 'enable' })));
    const cut = operationRefusal(many, 'recover');
    assert.match(cut, /\(it lists: op0z{27}, op1z{27}, .*, op9z{27}, …\)$/, 'ten keys of at most 30 characters, then an ellipsis');
    assert.doesNotMatch(cut, /op10|op13/);
    // a key is matched by equality, never as a property name
    assert.equal(operationOf(row([{ key: 'constructor', status: 'disable' }]), 'constructor').status, 'disable');
    assert.equal(operationOf(row([{ key: 'recover', status: 'enable' }]), 'constructor'), null);
    assert.match(operationRefusal(row([{ key: 'recover', status: 'enable' }]), 'constructor'), /does not offer "constructor" \(it lists: recover\)/);
});

// ---------------------------------------------------------------------------------------------------------------------

const opts = (ids = [P1, P2]) => ({ expectedIds: ids, idKind: 'product_id', endpointName: 'x', contract: { successList: 'unknown', counters: 'unknown' }, knownNotices: [], envelope: null });
const okRows = (ids) => ids.map((id) => ({ product_id: id, code: 0, msg: '' }));
const parse = (data, ids, options) => parseBatchProductAnswer(null, { ...opts(ids), envelope: { code: 0, data } }, options);

test('parseBatchProductAnswer: the rows of the page\'s list, or an anomaly for anything else — never a success by silence', () => {
    const ok = parse(okRows([P1, P2]));
    assert.deepEqual([...ok.acknowledgedIds].sort(), [P1, P2]);
    assert.equal(ok.trustworthy, true);
    assert.equal(ok.failuresById.size, 0);
    const failed = parse([{ product_id: P1, code: 5001, msg: '不能下架' }, ...okRows([P2])]);
    assert.equal(failed.failuresById.get(P1), '不能下架');
    assert.deepEqual([...failed.acknowledgedIds], [P2]);
    assert.equal(failed.trustworthy, true);
    for (const bad of [undefined, null, {}, 'x', 7]) assert.ok(parse(bad).anomalies.some((a) => /not a list of per-product results/.test(a)), String(bad));
    assert.ok(parse([null]).anomalies.some((a) => /result row 0 is not an object/.test(a)));
    assert.ok(parse([{ product_id: P1, code: '0' }]).anomalies.some((a) => /no numeric code/.test(a)));
    assert.ok(parse([{ product_id: P1 }]).anomalies.some((a) => /no numeric code/.test(a)));
    assert.equal(parse([{ code: 7, msg: 'x' }]).hasUnattributedError, true);
    for (const bad of [undefined, {}, [null], [{ product_id: P1, code: '0' }], [{ code: 7, msg: 'x' }]]) assert.equal(parse(bad).trustworthy, false, JSON.stringify(bad));
    assert.equal(parse([...okRows([P1]), ...okRows([P1])]).duplicateIds[0], P1);
    assert.equal(parse(okRows([P1, P2, P3])).extraIds[0], P3);
    assert.equal(parse(okRows([P1])).missingIds[0], P2, 'a product the non-empty list does not mention');
    assert.equal(parse([]).anomalies.length, 0, 'an empty list is not an anomaly: the read-back decides');
    assert.equal(parse(okRows([P1]), [P1]).trustworthy, true);
});

test('parseBatchProductAnswer with listOptional (an endpoint whose answer the page never reads): no list is no anomaly; a list that is there must still be well formed', () => {
    for (const nothing of [undefined, null, {}, 'x', 7, true]) {
        const parsed = parse(nothing, [P1], { listOptional: true });
        assert.equal(parsed.anomalies.length, 0, String(nothing));
        assert.equal(parsed.trustworthy, true, String(nothing));
        assert.equal(parsed.acknowledgedIds.size, 0, 'nothing is acknowledged by silence');
    }
    for (const bad of [[null], [{ product_id: P1, code: '0' }], [{ code: 7, msg: 'x' }], [...okRows([P1]), ...okRows([P1])], okRows([P3])]) {
        assert.equal(parse(bad, [P1], { listOptional: true }).trustworthy, false, JSON.stringify(bad));
    }
    assert.equal(parse(okRows([P1]), [P1], { listOptional: true }).trustworthy, true);
    assert.equal(parse([{ product_id: P1, code: 5001, msg: 'x' }], [P1], { listOptional: true }).failuresById.get(P1), 'x');
});

test('readTargets: one option or one agreement, never both; the only requested state; a --from the command does not accept is a usage error; ids as strings', () => {
    const spec = { to: 'offline', toMeaning: 'only off the shelf', fromChoices: ['on-sale'] };
    assert.deepEqual(readTargets(spec, { 'product-id': `${P1},${P2}`, from: 'on-sale' }), [{ id: P1, approved: 'on-sale' }, { id: P2, approved: 'on-sale' }]);
    assert.deepEqual(readTargets(spec, { 'product-id': P1 }), [{ id: P1, approved: null }]);
    for (const bad of [{}, { 'product-id': '' }, { 'product-id': 'abc' }, { 'product-id': P1, from: 'offline' }, { 'product-id': P1, from: '' }, { 'product-id': P1, from: 'constructor' }, { 'product-id': P1, from: '__proto__' }, { 'product-id': `${P1},${P1}` }]) {
        assert.throws(() => readTargets(spec, bad), /USAGE/, JSON.stringify(bad));
    }
    assert.throws(() => readTargets(spec, { agreement: '/nonexistent', 'product-id': P1 }), /give --agreement or --product-id\/--from, not both/);
    assert.throws(() => readTargets(spec, { agreement: '/nonexistent', from: 'on-sale' }), /not both/);
});

test('parseReadIds: the same id checks as a write\'s id list, and a count over the limit is worded for a READ — "this command takes at most N", never "this write"', () => {
    assert.deepEqual(parseReadIds(`${P1},${P2}`, { name: 'product-id', max: 2 }), [P1, P2]);
    assert.deepEqual(parseReadIds(P1, { name: 'product-id', max: 1 }), [P1]);
    const refused = (text, max) => {
        try {
            parseReadIds(text, { name: 'product-id', max });
        } catch (err) {
            return err;
        }
        return null;
    };
    const over = refused(`${P1},${P2},${P3}`, 2);
    assert.equal(over.exitCode, 2);
    assert.match(over.message, /--product-id names 3 ids; this command takes at most 2 at a time$/);
    assert.doesNotMatch(over.message, /write/);
    assert.match(refused(`${P1},${P2}`, 1).message, /this command takes at most 1 at a time/);
    // every other check is the write list's own, and comes before the count
    for (const [text, pattern] of [['', /needs at least one id/], ['abc', /is not an id \(digits only\)/], ['007', /no leading zeros/], [`${P1},${P1}`, /names the same id twice/]]) {
        const err = refused(text, 1);
        assert.equal(err.exitCode, 2, text);
        assert.match(err.message, pattern, text);
    }
    assert.match(refused(`${P1},${P1},${P2}`, 1).message, /names the same id twice/, 'a duplicate is reported before the count');
    // a count far past any ceiling is still just this message (the limit is the caller\'s, not parseIdList\'s default)
    const many = Array.from({ length: 300 }, (_, i) => `4${String(i).padStart(18, '0')}`).join(',');
    assert.match(refused(many, 20).message, /--product-id names 300 ids; this command takes at most 20 at a time$/);
    assert.equal(parseReadIds(many, { name: 'product-id', max: 300 }).length, 300);
});
