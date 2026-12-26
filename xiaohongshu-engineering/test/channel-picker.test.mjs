// The 创建渠道品 main-item picker (src/ark/channel-picker.mjs), pure: the request body the drawer sends, the strict reading of its rows, the view of a row and the report on its filters.
// Values are invented; the shapes are the ones read live on 2026-10-19 (the answer matched the drawer on the operator's screen).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as M from '../src/ark/channel-picker.mjs';

const ID = (n) => `m${String(n).padStart(23, '0')}`;
const mismatch = (e) => e.code === 'SCHEMA_MISMATCH';

/** A picker row as the platform sends it (the fields the drawer reads; the platform sends many more). */
const row = (over = {}) => ({
    item_id: ID(1), item_name: '示例商品 甲', article_no: 'ART-001', is_channel: false, deleted: false, item_freeze: false, check_status: 1, min_price: 29900, max_price: 29900, total_stock: 101, stock_type: 1,
    sale_qty_info: { sale_qty30: 3, acc_sale_qty: 12, sale_qty_update_time: 1792368000000 }, union_type: 0, create_time: 1792300000000, ...over,
});

test('pickerBody: the drawer\'s request — card_type 14, is_channel false, no detail options, newest first; the keyword only when there is one', () => {
    assert.deepEqual(M.pickerBody(), { page_no: 1, page_size: 20, search_order: { sort_field: 'create_time', order: 'desc' }, search_filter: { card_type: 14, is_channel: false }, search_item_detail_option: {} });
    assert.deepEqual(M.pickerBody({ keyword: '草帽', pageNo: 3, pageSize: 100 }), {
        page_no: 3, page_size: 100, search_order: { sort_field: 'create_time', order: 'desc' }, search_filter: { card_type: 14, is_channel: false, whole_keywords: '草帽' }, search_item_detail_option: {},
    });
    for (const none of [undefined, null, '']) assert.equal('whole_keywords' in M.pickerBody({ keyword: none }).search_filter, false, `a keyword of ${JSON.stringify(none)} is not sent`);
    assert.equal(M.PICKER_CARD_TYPE, 14);
});

test('readPickerRows: the drawer\'s columns from a row — name, channel item count (channelInfo.itemCount, absent = none), price range in 分, stock, 30-day sales with its history and date', () => {
    const [a, b] = M.readPickerRows([
        row(),
        row({ item_id: ID(2), channelInfo: { itemCount: 3 }, min_price: 18800, max_price: 39000, union_type: 1, stock_type: 2, item_freeze: true, check_status: 2 }),
    ]);
    assert.deepEqual(a, {
        itemId: ID(1), name: '示例商品 甲', channelItemCount: 0, minPrice: 29900, maxPrice: 29900, stock: 101, stockType: 1, sales30: 3, salesTotal: 12, salesAsOf: 1792368000000, combo: false,
        frozen: false, deleted: false, checkStatus: 1, createTime: 1792300000000,
    });
    assert.deepEqual([b.channelItemCount, b.minPrice, b.maxPrice, b.combo, b.stockType, b.frozen, b.checkStatus], [3, 18800, 39000, true, 2, true, 2]);
    assert.deepEqual(M.readPickerRows([]), []);
});

test('readPickerRows: a row that is a channel item (or says nothing about it) means the platform did not apply the view; every other deviation is a changed answer, not a 0', () => {
    const drop = (k) => { const r = row(); delete r[k]; return r; };
    const bad = [
        ['not a list', null], ['not a list (object)', {}],
        ['a row that is not an object', [null]], ['no item_id', [drop('item_id')]], ['a short item_id', [row({ item_id: 'abc' })]], ['an item_id that is a number', [row({ item_id: 12 })]],
        ['a channel item', [row({ is_channel: true })]], ['no is_channel', [drop('is_channel')]], ['is_channel as text', [row({ is_channel: 'false' })]],
        ['no item_name', [drop('item_name')]], ['an item_name that is a number', [row({ item_name: 5 })]],
        ['no min_price', [drop('min_price')]], ['a negative price', [row({ min_price: -1 })]], ['a price with a fraction', [row({ max_price: 100.5 })]], ['a price as text', [row({ min_price: '100' })]],
        ['min above max', [row({ min_price: 500, max_price: 400 })]],
        ['no total_stock', [drop('total_stock')]], ['a stock of null', [row({ total_stock: null })]], ['a negative stock', [row({ total_stock: -2 })]],
        ['no sale_qty_info', [drop('sale_qty_info')]], ['sale_qty_info as a number', [row({ sale_qty_info: 0 })]],
        ['no sale_qty30', [row({ sale_qty_info: { acc_sale_qty: 1, sale_qty_update_time: 0 } })]], ['no acc_sale_qty', [row({ sale_qty_info: { sale_qty30: 1, sale_qty_update_time: 0 } })]],
        ['no sale_qty_update_time', [row({ sale_qty_info: { sale_qty30: 1, acc_sale_qty: 1 } })]], ['a sale count with a fraction', [row({ sale_qty_info: { sale_qty30: 1.5, acc_sale_qty: 1, sale_qty_update_time: 0 } })]],
        ['channelInfo as null', [row({ channelInfo: null })]], ['channelInfo as a list', [row({ channelInfo: [] })]], ['channelInfo without a count', [row({ channelInfo: {} })]],
        ['a channel count as text', [row({ channelInfo: { itemCount: '2' } })]], ['a negative channel count', [row({ channelInfo: { itemCount: -1 } })]],
        ['union_type as text', [row({ union_type: 'x' })]], ['no create_time', [drop('create_time')]],
        // only channelInfo may be absent: the 934 rows read on 2026-10-19 carried every other field, so a row without one is a changed answer
        ['no article_no', [drop('article_no')]], ['an article_no that is a number', [row({ article_no: 7 })]],
        ['no deleted', [drop('deleted')]], ['deleted as text', [row({ deleted: 'false' })]], ['no item_freeze', [drop('item_freeze')]], ['item_freeze as text', [row({ item_freeze: 'no' })]],
        ['no check_status', [drop('check_status')]], ['check_status as text', [row({ check_status: '1' })]], ['no union_type', [drop('union_type')]], ['no stock_type', [drop('stock_type')]], ['stock_type as text', [row({ stock_type: 'x' })]],
        // the same count spelled another way is not "no channel items"
        ['channel_info (the other spelling) instead of channelInfo', [row({ channel_info: { itemCount: 2 } })]], ['channel_info beside channelInfo', [row({ channelInfo: { itemCount: 1 }, channel_info: { itemCount: 1 } })]],
    ];
    for (const [why, rows] of bad) assert.throws(() => M.readPickerRows(rows), mismatch, why);
    assert.throws(() => M.readPickerRows([row(), row({ item_id: ID(2), is_channel: true })]), (e) => mismatch(e) && /picker row 2 .*is not a main item .*filter was not applied/.test(e.message), 'the row is named');
    assert.throws(() => M.readPickerRows([row({ channel_info: { itemCount: 2 } })]), (e) => mismatch(e) && /channel_info, a spelling of the channel count this tool does not read/.test(e.message));
    // zero is a value: a sold-out item with no sales is a real row
    const [z] = M.readPickerRows([row({ total_stock: 0, sale_qty_info: { sale_qty30: 0, acc_sale_qty: 0, sale_qty_update_time: 0 }, channelInfo: { itemCount: 0 } })]);
    assert.deepEqual([z.stock, z.sales30, z.salesTotal, z.salesAsOf, z.channelItemCount], [0, 0, 0, 0, 0]);
});

test('pickerView: the columns with the price in 分 and 元, the combo flag only when true, and what to read before 去创建', () => {
    const [a, b] = M.readPickerRows([row(), row({ item_id: ID(2), min_price: 18800, max_price: 39050, union_type: 1, channelInfo: { itemCount: 2 } })]);
    assert.deepEqual(M.pickerView(a), {
        itemId: ID(1), itemName: '示例商品 甲', channelItemCount: 0, price: { minFen: 29900, maxFen: 29900, minYuan: '299.00', maxYuan: '299.00' }, stock: 101, stockType: 1,
        sales30: 3, salesTotal: 12, salesAsOf: 1792368000000, createTime: 1792300000000, next: `xhs channel-items --main-item ${ID(1)}   (the create page's gates for it, and whether this tool builds it)`,
    });
    const v = M.pickerView(b);
    assert.deepEqual([v.price.minYuan, v.price.maxYuan, v.combo, v.channelItemCount], ['188.00', '390.50', true, 2]);
    for (const k of ['combo', 'frozen', 'deleted', 'checkStatus', 'auditStatus']) assert.equal(k in M.pickerView(a), false, `${k} is shown only when it is not the ordinary state`);
    // the drawer lists the platform's candidates as they come and does not judge them: a main item that is frozen, deleted or not approved is shown as such
    const [odd, rejected, odd2] = M.readPickerRows([row({ item_freeze: true, deleted: true, check_status: 2 }), row({ item_id: ID(2), check_status: 3 }), row({ item_id: ID(3), check_status: 9 })]);
    assert.deepEqual([M.pickerView(odd).frozen, M.pickerView(odd).deleted, M.pickerView(odd).checkStatus, M.pickerView(odd).auditStatus], [true, true, 2, '审核中']);
    assert.deepEqual([M.pickerView(rejected).checkStatus, M.pickerView(rejected).auditStatus], [3, '驳回']);
    assert.deepEqual([M.pickerView(odd2).checkStatus, 'auditStatus' in M.pickerView(odd2)], [9, false], 'a code the page has no word for is shown as the number');
    assert.match(M.SALES30_DEFINITION, /近30天支付成功的订单总数.*不包含定金预售的定金支付订单以及其渠道商品订单.*有1天延迟/);
});

test('pickerFilters: is_channel is held to every row, card_type has no row evidence, the keyword is held to the rows that show it and the others are listed as unchecked, not dropped', () => {
    const rows = [row(), row({ item_id: ID(2), item_name: '另一件', article_no: 'ZZZ-9' })];
    const none = M.pickerFilters(rows, undefined);
    assert.deepEqual(none.map((f) => [f.filter, f.verdict, f.rows_checked]), [['is_channel', 'verified', 2], ['card_type', 'unverified', 0], ['order', 'verified', 1]], 'the order is held to the rows that have a neighbour above them');
    assert.deepEqual([none[0].asked, none[0].rule], [false, 'every row says is_channel false (a main item)'], 'the report says what was asked and the rule the rows are held to');
    assert.equal(none[1].asked, 14);
    assert.equal(none[1].unverifiable[0].reason, 'no_row_check');

    const all = M.pickerFilters(rows, '示例商品');
    const kw = all.find((f) => f.filter === 'keyword');
    assert.deepEqual([kw.verdict, kw.rows_checked, kw.rows_unverifiable], ['partial', 1, 1]);
    assert.deepEqual(kw.unverifiable.map((u) => [u.reason, u.rows]), [['no_row_check', 1]]);

    for (const text of ['art-001', ID(1).toUpperCase(), '示例']) {
        const k = M.pickerFilters([rows[0]], text).find((f) => f.filter === 'keyword');
        assert.deepEqual([k.verdict, k.rows_checked], ['verified', 1], `${text}: a name, an id or a 货号, any case`);
    }
    const empty = M.pickerFilters([], '草帽');
    assert.deepEqual(empty.map((f) => [f.filter, f.verdict]), [['is_channel', 'unverified'], ['card_type', 'unverified'], ['keyword', 'unverified'], ['order', 'unverified']]);
    assert.ok(empty.find((f) => f.filter === 'keyword').unverifiable.some((u) => u.reason === 'no_rows'), 'an empty answer checks nothing, and says so');
    for (const blank of [undefined, null, '']) assert.equal(M.pickerFilters(rows, blank).some((f) => f.filter === 'keyword'), false, 'no keyword, no keyword entry');
    // a row without a name field is still judged on its id
    const idOnly = M.pickerFilters([(() => { const r = row(); delete r.item_name; delete r.article_no; return r; })()], ID(1)).find((f) => f.filter === 'keyword');
    assert.equal(idOnly.rows_checked, 1);
});

test('pickerFilters: the newest-first order is held to the rows as they came — a newer row below an older one is listed (the platform did not apply it, or the list moved between pages), one row says nothing', () => {
    const at = (n, t) => row({ item_id: ID(n), create_time: t });
    const find = (rows) => M.pickerFilters(rows, undefined).find((f) => f.filter === 'order');
    const ordered = find([at(1, 300), at(2, 200), at(3, 200), at(4, 100)]);
    assert.deepEqual([ordered.verdict, ordered.rows_checked, ordered.rows_unverifiable], ['verified', 3, 0], 'a tie keeps the platform\'s order');
    assert.equal(ordered.asked, 'create_time desc');
    const bad = find([at(1, 100), at(2, 200), at(3, 50)]);
    assert.deepEqual([bad.verdict, bad.rows_checked, bad.rows_unverifiable], ['partial', 1, 1]);
    assert.match(bad.unverifiable[0].detail, /a row is newer than the one before it: the platform did not apply the order, or the list moved between two pages/);
    const one = find([at(1, 100)]);
    assert.deepEqual([one.verdict, one.rows_checked], ['unverified', 0]);
    assert.match(one.unverifiable[0].detail, /a single row has no neighbour/);
    assert.deepEqual([find([]).verdict, find([]).unverifiable[0].reason], ['unverified', 'no_rows']);
    // a row without create_time is listed and the next row has no neighbour to compare with
    const missing = find([at(1, 300), { ...at(2, 0), create_time: undefined }, at(3, 100)]);
    assert.deepEqual([missing.verdict, missing.rows_checked, missing.unverifiable.map((u) => u.reason)], ['unverified', 0, ['field_missing']], 'no pair could be compared: unverified, not verified on the strength of the rows that were skipped');
});
