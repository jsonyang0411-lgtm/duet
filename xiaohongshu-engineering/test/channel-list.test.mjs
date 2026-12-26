// What the 渠道商品 list reports about its filters (src/ark/channel-list.mjs), pure: is_channel held to every row, the tab by the page's own label where a row field names it (a partial rule:
// a row that reads otherwise is listed, never refused), the keyword by the text a row shows, the order by create_time. Values are invented; the row fields are the ones read live on 2026-10-19.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hasKeyword, keywordFilter, listFilters, orderFilter } from '../src/ark/channel-list.mjs';

/** A channel list row as the platform sends it (the fields the filters are judged on). */
const row = (n, over = {}) => ({ item_id: `n${String(n).padStart(23, '0')}`, item_name: `示例渠道商品 ${n}`, article_no: `ART-${n}`, is_channel: true, item_freeze: false, check_status: 1, create_time: 1000 - n, ...over });
const find = (filters, name) => filters.find((f) => f.filter === name);

test('listFilters: is_channel is asked as true and held to every row; no tab and no keyword add nothing but the order', () => {
    const f = listFilters([row(1), row(2), row(3)], {});
    assert.deepEqual(f.map((x) => [x.filter, x.verdict, x.rows_checked]), [['is_channel', 'verified', 3], ['order', 'verified', 2]]);
    assert.equal(find(f, 'is_channel').asked, true);
    assert.equal(find(f, 'is_channel').rule, 'every row says is_channel true (a channel item)');
    assert.deepEqual(listFilters([row(1)], { tab: 'all' }).map((x) => x.filter), ['is_channel', 'order'], 'the all tab filters nothing: it is not reported as a filter');
    assert.deepEqual(listFilters([row(1)]).map((x) => x.filter), ['is_channel', 'order'], 'no options at all');
});

test('listFilters, the tabs named after a row field: each is held to its field by the page\'s label, only ever to "partial", and a row that reads otherwise is listed, not refused', () => {
    // check_status 1 / 1 / 2 / 3: the counts differ per tab, so a rule that holds the wrong value is told apart
    const rows = [row(1, { check_status: 1 }), row(2, { check_status: 1 }), row(3, { check_status: 2 }), row(4, { check_status: 3, item_freeze: true })];
    const tab = (name) => find(listFilters(rows, { tab: name }), 'tab');
    for (const [name, checked] of [['audit-resolve', 2], ['auditing', 1], ['audit-reject', 1], ['freeze', 1]]) {
        const t = tab(name);
        assert.deepEqual([t.asked, t.strength, t.rows_checked, t.rows_unverifiable, t.verdict], [name, 'partial', checked, 4 - checked, 'partial'], name);
        assert.ok(t.unverifiable.every((u) => u.reason === 'no_row_check'), name);
    }
    assert.match(tab('audit-resolve').rule, /check_status is 1 \(审核通过\): the page's own label for the tab; the platform's rule for it is not stated/);
    assert.match(tab('audit-reject').unverifiable[0].detail, /check_status of the row is [12], which is not what the tab's label says \(check_status is 3 \(审核驳回\)\)/);
    assert.match(tab('freeze').rule, /item_freeze is true \(已冻结\)/);
    assert.match(tab('freeze').unverifiable[0].detail, /item_freeze of the row is false, which is not what the tab's label says/);
    // every row on the label: partial all the same (the rule is the page's label, not the platform's statement)
    const all = find(listFilters([row(1), row(2)], { tab: 'audit-resolve' }), 'tab');
    assert.deepEqual([all.verdict, all.rows_checked, all.rows_unverifiable], ['partial', 2, 0]);
    // a row without the field is not checked on it, and says so
    const missing = find(listFilters([row(1, { check_status: undefined }), row(2), row(3, { check_status: null })], { tab: 'audit-resolve' }), 'tab');
    assert.deepEqual([missing.rows_checked, missing.rows_unverifiable, missing.unverifiable.map((u) => [u.reason, u.rows])], [1, 2, [['field_missing', 2]]]);
    assert.equal(missing.unverifiable[0].detail, 'check_status is absent');
    // nothing checked on any row: unverified
    assert.equal(find(listFilters([row(1)], { tab: 'freeze' }), 'tab').verdict, 'unverified');
});

test('listFilters, a tab that no row field names is asked and unchecked; an empty answer checks nothing and says so', () => {
    for (const tab of ['shelf', 'unshelf', 'sku-unshelf', 'limit-rectify']) {
        const t = find(listFilters([row(1), row(2)], { tab }), 'tab');
        assert.deepEqual([t.asked, t.verdict, t.unverifiable[0].reason, t.unverifiable[0].rows], [tab, 'unverified', 'no_row_check', 2], tab);
        assert.match(t.unverifiable[0].detail, new RegExp(`no field of a row names the tab "${tab}"`));
    }
    const empty = listFilters([], { tab: 'freeze', keyword: 'x' });
    assert.deepEqual(empty.map((f) => [f.filter, f.verdict]), [['is_channel', 'unverified'], ['tab', 'unverified'], ['keyword', 'unverified'], ['order', 'unverified']]);
    for (const f of empty) assert.ok(f.unverifiable.some((u) => u.reason === 'no_rows'), f.filter);
});

test('keywordFilter: the text in the name, the id or the article number of a row, in any case; a row that does not show it is listed as unchecked, never dropped', () => {
    const rows = [row(1), row(2, { item_name: '另一件', article_no: 'ZZZ-9' }), row(3, { item_name: undefined, article_no: undefined })];
    const k = keywordFilter(rows, '示例');
    assert.deepEqual([k.filter, k.asked, k.verdict, k.rows_checked, k.rows_unverifiable], ['keyword', '示例', 'partial', 1, 2]);
    assert.deepEqual(k.unverifiable.map((u) => [u.reason, u.rows]), [['no_row_check', 2]]);
    for (const text of ['art-1', rows[0].item_id.toUpperCase(), '商品 1']) assert.equal(keywordFilter([rows[0]], text).verdict, 'verified', text);
    assert.equal(keywordFilter([rows[2]], rows[2].item_id).rows_checked, 1, 'a row without a name field is still judged on its id');
    assert.equal(keywordFilter([], 'x').verdict, 'unverified');
    // the same function serves the list and the picker
    assert.deepEqual(find(listFilters(rows, { keyword: '示例' }), 'keyword'), k);
    assert.deepEqual([hasKeyword('x'), hasKeyword(''), hasKeyword(undefined), hasKeyword(null), hasKeyword(0)], [true, false, false, false, true], 'the empty text is not a filter; 0 is a text');
    for (const none of [undefined, null, '']) assert.equal(find(listFilters(rows, { keyword: none }), 'keyword'), undefined, `a keyword of ${JSON.stringify(none)} is not reported`);
});

test('orderFilter: create_time never rises down the list, over the whole read; a tie keeps the platform\'s order; one row, or no pair, checks nothing and says why', () => {
    const at = (n, t) => row(n, { create_time: t });
    const ordered = orderFilter([at(1, 300), at(2, 200), at(3, 200), at(4, 100)]);
    assert.deepEqual([ordered.filter, ordered.asked, ordered.verdict, ordered.rows_checked, ordered.rows_unverifiable], ['order', 'create_time desc', 'verified', 3, 0]);
    const bad = orderFilter([at(1, 100), at(2, 200), at(3, 50)]);
    assert.deepEqual([bad.verdict, bad.rows_checked, bad.rows_unverifiable], ['partial', 1, 1]);
    assert.match(bad.unverifiable[0].detail, /a row is newer than the one before it: the platform did not apply the order, or the list moved between two pages/);
    const one = orderFilter([at(1, 100)]);
    assert.deepEqual([one.verdict, one.rows_checked, one.rows_unverifiable], ['unverified', 0, 1]);
    assert.match(one.unverifiable[0].detail, /a single row has no neighbour to be ordered against/);
    assert.deepEqual([orderFilter([]).verdict, orderFilter([]).unverifiable.map((u) => u.reason)], ['unverified', ['no_rows']]);
    // a row without create_time is listed and the next row has no neighbour to be compared with
    const gap = orderFilter([at(1, 300), at(2, undefined), at(3, 100)]);
    assert.deepEqual([gap.verdict, gap.rows_checked, gap.unverifiable.map((u) => u.reason)], ['unverified', 0, ['field_missing']]);
    const gap2 = orderFilter([at(1, 300), at(2, 200), at(3, undefined), at(4, 100), at(5, 50)]);
    assert.deepEqual([gap2.verdict, gap2.rows_checked, gap2.rows_unverifiable], ['partial', 2, 1]);
    // a time that is not a number is absent, not an order
    assert.equal(orderFilter([at(1, '300'), at(2, 200)]).rows_checked, 0);
    assert.equal(orderFilter([at(1, NaN), at(2, 200)]).rows_checked, 0);
});
