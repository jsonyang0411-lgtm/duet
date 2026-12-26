// `items --with-notes`: the 商品管理 list's 商品笔记 column (product_note_num) as a filter — the 全域推广 of goods needs a note for every product. Asserted: the pure filter (rows
// without the field are "unknown", not "no notes"), that the command keeps only rows with notes and says how the rest were judged, and that the note fields are in every row.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ITEM_FIELDS, withNotesFilter } from '../src/ark/items.mjs';
import * as cmd from '../src/commands/items.mjs';
import { harness, ok } from './support/http-harness.mjs';

test('withNotesFilter: a number above 0 matches, 0 is without notes, a row that does not say is unknown (never "without notes")', () => {
    const rows = [{ item_id: 'a', product_note_num: 2 }, { item_id: 'b', product_note_num: 0 }, { item_id: 'c' }, { item_id: 'd', product_note_num: '3' }, { item_id: 'e', product_note_num: 1 }];
    const f = withNotesFilter(rows);
    assert.deepEqual(f.matched.map((r) => r.item_id), ['a', 'e']);
    assert.equal(f.withoutNotes, 1);
    assert.equal(f.unknown, 2, 'a missing field and a text number are both unreadable');
});

test('the note fields are part of the default item row', () => {
    for (const k of ['product_note_num', 'product_note_ids', 'order_note_num']) assert.ok(ITEM_FIELDS.includes(k), k);
});

const ROWS = [
    { item_id: 'i1', item_name: 'X', product_note_num: 0, order_note_num: 0, seller_id: 'SECRET-SELLER' },
    { item_id: 'i2', item_name: 'Y', product_note_num: 3, product_note_ids: ['n1', 'n2', 'n3'], order_note_num: 1, seller_id: 'SECRET-SELLER' },
    { item_id: 'i3', item_name: 'Z', seller_id: 'SECRET-SELLER' },
];
const run = async (opts) => {
    const h = harness((r) => {
        if (r.pathname === '/api/edith/product/search_item_v2') return ok({ total: ROWS.length, items: ROWS, item_ids: ROWS.map((x) => x.item_id) });
        throw new Error(`unexpected request ${r.method} ${r.pathname}`);
    });
    const out = await cmd.run({ 'page-size': '20', ...opts }, h.ctx);
    return { r: out.result, h };
};

test('items --with-notes keeps the rows with notes and reports how many were read, matched, without notes and unknown', async () => {
    const { r } = await run({ 'with-notes': true });
    assert.deepEqual(r.items.map((x) => x.item_id), ['i2']);
    assert.deepEqual(r.items[0].product_note_ids, ['n1', 'n2', 'n3']);
    assert.equal('seller_id' in r.items[0], false, 'the default row stays a whitelist');
    assert.deepEqual({ ...r.withNotes, rule: undefined }, { rule: undefined, rowsRead: 3, matched: 1, withoutNotes: 1, unknown: 1, complete: true });
});

test('items without --with-notes lists every row, with the note counts in it, and no withNotes report', async () => {
    const { r } = await run({});
    assert.deepEqual(r.items.map((x) => x.item_id), ['i1', 'i2', 'i3']);
    assert.equal(r.items[0].product_note_num, 0);
    assert.equal('withNotes' in r, false);
});

test('--with-notes on a read that is not complete says so (the filter only sees the rows read)', async () => {
    const h = harness((r) => ok({ total: 500, items: ROWS, item_ids: [] }));
    const out = await cmd.run({ 'page-size': '20', 'with-notes': true }, h.ctx);
    assert.equal(out.result.complete, false);
    assert.equal(out.result.withNotes.complete, false);
    assert.ok(h.notes.some((n) => /add --all/.test(n)));
});

test('items --raw returns the rows as sent — they carry the seller\'s id — so the result is marked sensitive and [RAW] goes to stderr; the default list is neither', async () => {
    const h = harness((r) => ok({ total: ROWS.length, items: ROWS, item_ids: [] }));
    const raw = await cmd.run({ 'page-size': '20', raw: true }, h.ctx);
    assert.equal(raw.sensitive, true);
    assert.equal(raw.result.items[0].seller_id, 'SECRET-SELLER');
    assert.ok(h.notes.some((n) => /^\[RAW\].*seller/.test(n)));
    const h2 = harness((r) => ok({ total: ROWS.length, items: ROWS, item_ids: [] }));
    const plain = await cmd.run({ 'page-size': '20' }, h2.ctx);
    assert.equal(plain.sensitive, false);
    assert.equal(JSON.stringify(plain.result).includes('SECRET-SELLER'), false);
    assert.equal(h2.notes.some((n) => /\[RAW\]/.test(n)), false);
    const h3 = harness((r) => ok({ total: 0, items: [], item_ids: [] }));
    assert.equal((await cmd.run({ 'page-size': '20', raw: true }, h3.ctx)).sensitive, false, 'no rows, nothing sensitive');
});

test('items: a list that is not read completely says so on stderr as well as in the result', async () => {
    const h = harness((r) => ok({ total: 500, items: ROWS, item_ids: [] }));
    const out = await cmd.run({ 'page-size': '20' }, h.ctx);
    assert.equal(out.result.complete, false);
    assert.ok(h.notes.some((n) => /^\[INCOMPLETE\] items: read 3 of 500 rows/.test(n)));
});

test('items --raw with exactly one row is sensitive too (the flag is about having a row, not about having several); the keyword is shown as asked; --tab \'\' is not the default tab; the with-notes note is only for --with-notes', async () => {
    const one = harness(() => ok({ total: 1, items: [ROWS[0]], item_ids: [] }));
    const out = await cmd.run({ 'page-size': '20', raw: true }, one.ctx);
    assert.equal(out.sensitive, true);
    assert.equal(out.result.keyword, null);
    const kw = harness(() => ok({ total: 1, items: [ROWS[0]], item_ids: [] }));
    assert.equal((await cmd.run({ 'page-size': '20', keyword: '' }, kw.ctx)).result.keyword, '', 'what was asked is shown as asked');
    const empty = harness(() => { throw new Error('nothing should be sent'); });
    await assert.rejects(() => cmd.run({ tab: '' }, empty.ctx), (e) => e.code === 'USAGE');
    assert.equal(empty.seen.length, 0);
    // a list that is not complete says so (above); the --with-notes caveat belongs to --with-notes alone
    const partial = harness(() => ok({ total: 500, items: ROWS, item_ids: [] }));
    await cmd.run({ 'page-size': '20' }, partial.ctx);
    assert.equal(partial.notes.some((n) => /--with-notes is applied/.test(n)), false);
});
