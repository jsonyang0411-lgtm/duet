// The join of `dy overview products` (src/commands/overview/products-join.mjs): a full outer join on the product id as TEXT. Pure functions; every id and row is made up.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SOURCE_ORDER, compareIds, idKey, joinProducts, keysOf } from '../src/commands/overview/products-join.mjs';
import { listReasons } from '../src/commands/overview/products-sources.mjs';
import { pid } from './overview-helpers.mjs';

const block = (source, n, over = {}) => ({ productId: pid(n), name: `${source}${n}`, ...over });
const read = (source, numbers) => {
    const rows = numbers.map((n) => block(source, n));
    return { rows, keys: keysOf(source, rows) };
};

test('an id is the key as text: text of digits, or a safe whole number; a number past 2^53, a negative one and anything else is no key', () => {
    assert.equal(idKey('3000000000000000001'), '3000000000000000001');
    assert.equal(idKey(12345), '12345');
    assert.equal(idKey(0), '0');
    assert.equal(idKey(9007199254740991), '9007199254740991');
    for (const bad of [9007199254740992, 3000000000000000001, -1, 1.5, NaN, Infinity, '', ' 12', '12 ', '1e3', '-5', '0x10', '1.0', null, undefined, {}, [], true, 12n]) {
        assert.equal(idKey(bad), null, String(bad));
    }
    // the digits of a long id are the text's, not a number's: two ids a number cannot tell apart are two keys
    assert.notEqual(idKey(pid(1)), idKey(pid(2)));
    assert.equal(Number(pid(1)), Number(pid(2)), 'the premise: as numbers they are one');
});

test('ids are ordered as numbers, without a number: by length, then by digits (leading zeros do not count)', () => {
    const shuffled = [pid(10), '9', pid(2), '10', pid(1), '0099', '100', '99'];
    // (two spellings of one number are two keys: they sit side by side, the one that sorts first as text first)
    assert.deepEqual([...shuffled].sort(compareIds), ['9', '10', '0099', '99', '100', pid(1), pid(2), pid(10)]);
    assert.equal(compareIds(pid(1), pid(1)), 0);
    assert.ok(compareIds(pid(1), pid(2)) < 0 && compareIds(pid(2), pid(1)) > 0);
    assert.ok(compareIds('9', '10') < 0, 'a shorter id is the smaller one ("9" < "10", which text order gets wrong)');
    assert.ok(compareIds('007', '7') !== 0, 'two spellings are two keys, in a fixed order');
    assert.equal(compareIds('007', '7'), -compareIds('7', '007'));
});

test('keysOf: the keys in the rows\' order; a row without a joinable id is SCHEMA_MISMATCH naming the source and the row, never its value', () => {
    assert.deepEqual(keysOf('fxg', [block('x', 3), block('x', 1)]), [pid(3), pid(1)]);
    assert.deepEqual(keysOf('fxg', []), []);
    assert.deepEqual(keysOf('fxg', [{ productId: 77 }]), ['77'], 'a safe whole number has an exact text');
    for (const [label, rows] of [
        ['a number past 2^53', [block('x', 1), { productId: 3000000000000000002 }]],
        ['no id', [block('x', 1), { name: 'x' }]],
        ['an empty id', [block('x', 1), { productId: '' }]],
        ['an id with a letter', [block('x', 1), { productId: 'p1' }]],
        ['a row that is not an object', [block('x', 1), null]],
    ]) {
        assert.throws(() => keysOf('compass', rows), (err) => {
            assert.equal(err.code, 'SCHEMA_MISMATCH', label);
            assert.match(err.message, /compass: row 1 has no product id that can be joined/, label);
            assert.ok(!/3000000000000000002|p1/.test(err.message), `${label}: the value is not quoted`);
            return true;
        }, label);
    }
    assert.throws(() => keysOf('fxg', 'not a list'), /fxg: the rows are not a list/);
});

test('a full outer join: one row per id seen in any source, in id order, with a block or null for every source that was read — and the counts', () => {
    // fxg 1..6, compass 4..9, qianchuan 6..11: in all three 6; fxg+compass 4,5; compass+qianchuan 7,8,9; only fxg 1,2,3; only qianchuan 10,11
    const joined = joinProducts({ fxg: read('fxg', [1, 2, 3, 4, 5, 6]), compass: read('compass', [4, 5, 6, 7, 8, 9]), qianchuan: read('qianchuan', [6, 7, 8, 9, 10, 11]) });
    assert.deepEqual(joined.rows.map((r) => r.productId), Array.from({ length: 11 }, (_, i) => pid(i + 1)));
    assert.equal(joined.rows.length, 11);
    const at = (n) => joined.rows[n - 1];
    assert.deepEqual(at(1).in, ['fxg']);
    assert.deepEqual(at(4).in, ['fxg', 'compass']);
    assert.deepEqual(at(6).in, ['fxg', 'compass', 'qianchuan']);
    assert.deepEqual(at(8).in, ['compass', 'qianchuan']);
    assert.deepEqual(at(11).in, ['qianchuan']);
    // every row has the keys productId, in and the three sources, in this order
    for (const row of joined.rows) assert.deepEqual(Object.keys(row), ['productId', 'in', 'fxg', 'compass', 'qianchuan']);
    // a block is the source's row itself, a product the source does not have is null there
    assert.equal(at(4).fxg.name, 'fxg4');
    assert.equal(at(4).compass.name, 'compass4');
    assert.equal(at(4).qianchuan, null);
    assert.equal(at(1).compass, null);
    assert.equal(at(1).qianchuan, null);
    assert.equal(at(11).fxg, null);
    assert.equal(at(11).compass, null);
    assert.deepEqual(joined.counts, {
        products: 11, sources: ['fxg', 'compass', 'qianchuan'], inAll: 1,
        pairs: { 'fxg+compass': 3, 'fxg+qianchuan': 1, 'compass+qianchuan': 4 },
        onlyIn: { fxg: 3, compass: 0, qianchuan: 2 },
        bySources: {
            'fxg+compass+qianchuan': 1, 'fxg+compass': 2, 'fxg+qianchuan': 0, 'compass+qianchuan': 3, fxg: 3, compass: 0, qianchuan: 2,
        },
    });
});

test('the counts partition the products: bySources adds up to the products, pairs and onlyIn follow from it', () => {
    const sets = { fxg: [1, 2, 3, 5, 8, 13, 21], compass: [2, 3, 4, 6, 8, 12, 21, 30], qianchuan: [3, 4, 5, 9, 21, 31] };
    const joined = joinProducts({ fxg: read('fxg', sets.fxg), compass: read('compass', sets.compass), qianchuan: read('qianchuan', sets.qianchuan) });
    const { counts } = joined;
    const all = new Set([...sets.fxg, ...sets.compass, ...sets.qianchuan]);
    assert.equal(counts.products, all.size);
    assert.equal(Object.values(counts.bySources).reduce((a, b) => a + b, 0), all.size, 'a partition');
    const both = (a, b) => sets[a].filter((n) => sets[b].includes(n)).length;
    assert.deepEqual(counts.pairs, { 'fxg+compass': both('fxg', 'compass'), 'fxg+qianchuan': both('fxg', 'qianchuan'), 'compass+qianchuan': both('compass', 'qianchuan') });
    assert.equal(counts.inAll, sets.fxg.filter((n) => sets.compass.includes(n) && sets.qianchuan.includes(n)).length);
    for (const s of SOURCE_ORDER) {
        assert.equal(counts.onlyIn[s], sets[s].filter((n) => SOURCE_ORDER.filter((o) => o !== s).every((o) => !sets[o].includes(n))).length, `only in ${s}`);
    }
    // the pair counts are inclusive (whether or not the third has the product); the exact combinations are in bySources
    assert.equal(counts.pairs['fxg+compass'], counts.bySources['fxg+compass'] + counts.bySources['fxg+compass+qianchuan']);
    assert.equal(counts.pairs['fxg+qianchuan'], counts.bySources['fxg+qianchuan'] + counts.bySources['fxg+compass+qianchuan']);
    assert.equal(counts.pairs['compass+qianchuan'], counts.bySources['compass+qianchuan'] + counts.bySources['fxg+compass+qianchuan']);
});

test('ids that differ only beyond 2^53 are different products: they are joined by their text', () => {
    const near = [3000000000000000001n, 3000000000000000002n, 3000000000000000003n].map(String);
    assert.equal(new Set(near.map(Number)).size, 1, 'the premise: as numbers they are one');
    const a = { rows: [{ productId: near[0], name: 'a1' }, { productId: near[1], name: 'a2' }], keys: near.slice(0, 2) };
    const b = { rows: [{ productId: near[1], name: 'b2' }, { productId: near[2], name: 'b3' }], keys: near.slice(1) };
    const joined = joinProducts({ fxg: a, compass: b });
    assert.deepEqual(joined.rows.map((r) => [r.productId, r.in.join('+')]), [[near[0], 'fxg'], [near[1], 'fxg+compass'], [near[2], 'compass']]);
    assert.equal(joined.rows[1].fxg.name, 'a2');
    assert.equal(joined.rows[1].compass.name, 'b2');
    assert.deepEqual(joined.counts.bySources, { 'fxg+compass': 1, fxg: 1, compass: 1 });
});

test('a source that was not read has no key in the rows and no part in the counts; a source that was read and is empty has the key (null) in every row', () => {
    const two = joinProducts({ fxg: read('fxg', [1, 2]), qianchuan: read('qianchuan', [2, 3]) });
    for (const row of two.rows) {
        assert.deepEqual(Object.keys(row), ['productId', 'in', 'fxg', 'qianchuan']);
        assert.ok(!Object.hasOwn(row, 'compass'), 'absent, not null: the 罗盘 list says nothing here');
    }
    assert.deepEqual(two.counts.sources, ['fxg', 'qianchuan']);
    assert.deepEqual(two.counts.pairs, { 'fxg+qianchuan': 1 });
    assert.deepEqual(two.counts.onlyIn, { fxg: 1, qianchuan: 1 });
    assert.deepEqual(two.counts.bySources, { 'fxg+qianchuan': 1, fxg: 1, qianchuan: 1 });
    assert.equal(two.counts.inAll, 1);
    // an empty source that was read: its key is there and null — "not in this source" is a fact
    const empty = joinProducts({ fxg: read('fxg', [1, 2]), compass: read('compass', []) });
    assert.deepEqual(empty.rows.map((r) => r.compass), [null, null]);
    assert.deepEqual(empty.counts.onlyIn, { fxg: 2, compass: 0 });
    // one source: every product is "in all" of the sources joined; none: nothing
    const one = joinProducts({ compass: read('compass', [5, 6]) });
    assert.deepEqual([one.rows.length, one.counts.inAll, one.counts.pairs, one.counts.onlyIn, one.counts.bySources], [2, 2, {}, { compass: 2 }, { compass: 2 }]);
    const none = joinProducts({});
    assert.deepEqual(none.rows, []);
    assert.deepEqual(none.counts, { products: 0, sources: [], inAll: 0, pairs: {}, onlyIn: {}, bySources: {} });
});

test('an id twice in one source: the first row stays, and the id is listed — nothing is dropped without a word', () => {
    const rows = [block('fxg', 1), block('fxg', 2), block('fxg', 1, { name: 'again' }), block('fxg', 1, { name: 'and again' }), block('fxg', 3)];
    const joined = joinProducts({ fxg: { rows, keys: keysOf('fxg', rows) }, compass: read('compass', [2, 9]) });
    assert.deepEqual(joined.rows.map((r) => r.productId), [pid(1), pid(2), pid(3), pid(9)]);
    assert.equal(joined.rows[0].fxg.name, 'fxg1', 'the first row of that id');
    assert.deepEqual(joined.counts.duplicateIds, { fxg: [pid(1)] });
    assert.equal(joined.counts.products, 4);
    assert.ok(!Object.hasOwn(joinProducts({ fxg: read('fxg', [1, 2]) }).counts, 'duplicateIds'), 'no key when there is none');
    // two sources can each repeat an id; each is listed under its own name, in id order
    const c = [block('compass', 5), block('compass', 4), block('compass', 5), block('compass', 4)];
    const both = joinProducts({ fxg: { rows, keys: keysOf('fxg', rows) }, compass: { rows: c, keys: keysOf('compass', c) } });
    assert.deepEqual(both.counts.duplicateIds, { fxg: [pid(1)], compass: [pid(4), pid(5)] });
});

test('the blocks are the rows themselves, not copies; the input is not changed', () => {
    const f = read('fxg', [1]);
    const before = JSON.stringify(f.rows);
    const joined = joinProducts({ fxg: f });
    assert.equal(joined.rows[0].fxg, f.rows[0]);
    assert.equal(JSON.stringify(f.rows), before);
});

test('a source whose keys do not match its rows is a bug, not a join', () => {
    assert.throws(() => joinProducts({ fxg: { rows: [block('fxg', 1)], keys: [] } }), TypeError);
});

test('listReasons: why a plain listing is not complete — duplicates, a total exceeded, the page cap, a short read, or an unexplained shortfall; none when it is complete', () => {
    const base = { total: 250, returned: 250, complete: true, pages: 3 };
    assert.deepEqual(listReasons(base, { maxPages: 100 }), []);
    const dup = listReasons({ ...base, complete: false, duplicateIds: [pid(1), pid(1), pid(2)] }, { maxPages: 100 });
    assert.deepEqual(dup.map((r) => r.reason), ['duplicate-ids']);
    assert.deepEqual(dup[0].ids, [pid(1), pid(2)], 'each id once');
    assert.match(dup[0].message, /2 product id\(s\) came back on more than one row/);
    const over = listReasons({ ...base, complete: false, returned: 260, totalExceeded: { reported: 250, returned: 260 } }, { maxPages: 100 });
    assert.deepEqual(over.map((r) => r.reason), ['total-exceeded']);
    assert.deepEqual([over[0].reported, over[0].returned], [250, 260]);
    const cap = listReasons({ total: 900, returned: 500, complete: false, pages: 5 }, { maxPages: 5 });
    assert.deepEqual(cap.map((r) => r.reason), ['page-cap']);
    assert.deepEqual([cap[0].pages, cap[0].cap], [5, 5]);
    const short = listReasons({ total: 900, returned: 450, complete: false, pages: 3 }, { maxPages: 5 });
    assert.deepEqual(short.map((r) => r.reason), ['short-read']);
    assert.match(short[0].message, /450 of 900/);
    const unexplained = listReasons({ total: null, returned: 7, complete: false, pages: 1 }, { maxPages: 5 });
    assert.deepEqual(unexplained.map((r) => r.reason), ['unexplained']);
    // two reasons at once are both said; "unexplained" only when nothing explains it
    const both = listReasons({ total: 900, returned: 500, complete: false, pages: 5, duplicateIds: [pid(3)] }, { maxPages: 5 });
    assert.deepEqual(both.map((r) => r.reason), ['duplicate-ids', 'page-cap']);
});
