import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    FieldShaper, LIST_OUTPUT_OPTIONS, findListings, listOutputOf, parseFields, parseFormat, readPath, shapeResult,
} from '../src/list-output.mjs';
import { LIST_HELP, LIST_OPTIONS } from '../src/read.mjs';

// --fields: the names, the paths, the shaper, and the result-level projection of the JSON output. Offline: no command, no platform. Every id, name and figure is made up.

const code = (fn) => { try { fn(); } catch (error) { return error; } return null; };
const names = (fields) => fields.map((f) => f.name);

// ---- the options --------------------------------------------------------------------------------------------------------------

test('parseFields: names in the order given, whitespace around a name dropped, a name given twice once, each as its dot-separated parts', () => {
    const fields = parseFields(' productId , metrics.pay_amt.value,name,productId,tags.0');
    assert.deepEqual(names(fields), ['productId', 'metrics.pay_amt.value', 'name', 'tags.0']);
    assert.deepEqual(fields.map((f) => f.segments), [['productId'], ['metrics', 'pay_amt', 'value'], ['name'], ['tags', '0']]);
});

test('parseFields: what cannot be a path is a usage error (exit 2) that says what — an empty option, an empty name, an empty part, a control character', () => {
    for (const [text, words] of [
        ['', /needs at least one field name/], ['   ', /needs at least one field name/],
        ['a,,b', /empty name/], ['a,', /empty name/], [',a', /empty name/], [',', /empty name/],
        ['a..b', /single dots/], ['.a', /single dots/], ['a.', /single dots/], ['.', /single dots/],
        ['a\u0000b', /control characters/], ['a\nb', /control characters/], ['a\u007fb', /control characters/], ['a\u001fb', /control characters/],
    ]) {
        const error = code(() => parseFields(text));
        assert.ok(error, JSON.stringify(text));
        assert.equal(error.exitCode, 2, JSON.stringify(text));
        assert.match(error.message, words, JSON.stringify(text));
    }
    assert.equal(code(() => parseFields(undefined)).exitCode, 2, 'a missing value is not a path either');
});

test('parseFormat: json (the default when not given) or ndjson, exactly; anything else is a usage error that quotes at most the first forty characters', () => {
    assert.equal(parseFormat(undefined), 'json');
    assert.equal(parseFormat('json'), 'json');
    assert.equal(parseFormat('ndjson'), 'ndjson');
    for (const bad of ['NDJSON', 'Json', 'tsv', 'csv', '', ' ndjson', 'ndjson ']) {
        const error = code(() => parseFormat(bad));
        assert.ok(error, JSON.stringify(bad));
        assert.equal(error.exitCode, 2);
        assert.match(error.message, /--format must be json or ndjson/);
    }
    assert.ok(code(() => parseFormat('x'.repeat(200))).message.length < 120, 'a long value is not quoted whole');
});

test('listOutputOf: nothing asked is null (the command runs as it always did); --format json alone is the same; otherwise { format, fields }', () => {
    assert.equal(listOutputOf({}), null);
    assert.equal(listOutputOf({ format: 'json' }), null);
    assert.deepEqual(listOutputOf({ format: 'ndjson' }), { format: 'ndjson', fields: null });
    const both = listOutputOf({ format: 'ndjson', fields: 'a,b.c' });
    assert.equal(both.format, 'ndjson');
    assert.deepEqual(names(both.fields), ['a', 'b.c']);
    const jsonFields = listOutputOf({ fields: 'a' });
    assert.equal(jsonFields.format, 'json');
    assert.deepEqual(names(jsonFields.fields), ['a']);
    assert.equal(code(() => listOutputOf({ format: 'xml' })).exitCode, 2);
    assert.equal(code(() => listOutputOf({ fields: 'a..b' })).exitCode, 2);
});

test('listOutputOf for a command that names its listings (`listing` on every ndjson line): a field called listing is refused before anything is sent — the name is the command\'s; JSON, other names and other commands are not affected', () => {
    for (const fields of ['listing', 'id,listing', ' listing ,id']) {
        const error = code(() => listOutputOf({ format: 'ndjson', fields }, { namesListings: true }));
        assert.ok(error, fields);
        assert.equal(error.exitCode, 2, fields);
        assert.match(error.message, /--fields listing: with --format ndjson this command puts the name of the listing/);
        assert.match(error.hint, /--format json/);
    }
    assert.deepEqual(names(listOutputOf({ format: 'ndjson', fields: 'listing.x,mylisting,Listing' }, { namesListings: true }).fields), ['listing.x', 'mylisting', 'Listing'], 'only the name `listing` itself');
    assert.deepEqual(names(listOutputOf({ fields: 'id,listing' }, { namesListings: true }).fields), ['id', 'listing'], 'the JSON output does not tag rows: the field is the row\'s own');
    assert.deepEqual(names(listOutputOf({ format: 'ndjson', fields: 'id,listing' }).fields), ['id', 'listing'], 'a command that does not name its listings');
    assert.deepEqual(listOutputOf({ format: 'ndjson' }, { namesListings: true }), { format: 'ndjson', fields: null });
});

test('the two options are in the shared list options and their words are in the shared list help', () => {
    assert.deepEqual(LIST_OUTPUT_OPTIONS, { fields: { type: 'string' }, format: { type: 'string' } });
    assert.equal(LIST_OPTIONS.fields, LIST_OUTPUT_OPTIONS.fields);
    assert.equal(LIST_OPTIONS.format, LIST_OUTPUT_OPTIONS.format);
    assert.match(LIST_HELP, /^ {2}--fields <a,b\.c> {5}keep only these fields of every row/m);
    assert.match(LIST_HELP, /^ {2}--format <f> {9}json \(default\) \| ndjson/m);
    assert.ok(LIST_HELP.endsWith('\n'));
    for (const line of LIST_HELP.split('\n')) assert.ok(line.length <= 140, `a help line of ${line.length} characters: ${line.slice(0, 40)}`);
});

// ---- reading a path -----------------------------------------------------------------------------------------------------------

const at = (value, path) => readPath(value, path.split('.'));

test('readPath: nested objects; a missing part anywhere on the way is null; a null or a text on the way is null', () => {
    const row = { name: 'A', metrics: { pay_amt: { value: 12.5, unit: 'fen', last: null } }, flag: false, zero: 0, empty: '' };
    assert.equal(at(row, 'name'), 'A');
    assert.equal(at(row, 'metrics.pay_amt.value'), 12.5);
    assert.equal(at(row, 'metrics.pay_amt.unit'), 'fen');
    assert.equal(at(row, 'metrics.pay_amt.last'), null, 'a null stays null');
    assert.equal(at(row, 'metrics.pay_cnt.value'), null, 'a part the object lacks');
    assert.equal(at(row, 'metrics.pay_amt.value.deeper'), null, 'a number has no fields');
    assert.equal(at(row, 'name.length'), null, 'nor has a text');
    assert.equal(at(row, 'nothing.at.all'), null);
    assert.equal(at(row, 'flag'), false, 'false is a value');
    assert.equal(at(row, 'zero'), 0, '0 is a value');
    assert.equal(at(row, 'empty'), '', 'an empty text is a value');
    assert.equal(at({ a: undefined }, 'a'), null, 'a field that is there but undefined is null too: JSON has no undefined');
    assert.equal(at(null, 'a'), null);
    assert.equal(at(undefined, 'a'), null);
    assert.equal(at('text', 'a'), null);
    assert.equal(at(7, 'a'), null);
});

test('readPath: only a row\'s own fields are fields — constructor, toString, __proto__ and length are not found', () => {
    const row = { name: 'A', list: [1, 2] };
    for (const part of ['constructor', 'toString', 'hasOwnProperty', '__proto__', 'valueOf']) assert.equal(at(row, part), null, part);
    assert.deepEqual(at(row, 'list.length'), [null, null], 'a list is read element by element: the elements 1 and 2 have no "length", and the list\'s own is not a field');
    assert.deepEqual(at({ list: [{ a: 1 }, { b: 2 }] }, 'list.length'), [null, null]);
    const own = JSON.parse('{"__proto__": {"x": 1}, "constructor": 5}');
    assert.deepEqual(at(own, '__proto__'), { x: 1 }, 'a field the data really has under that name is found');
    assert.equal(at(own, 'constructor'), 5);
});

test('readPath: a whole number picks one element of a list; any other name is read from every element; positions stay aligned', () => {
    const row = { tags: ['a', 'b', 'c'], items: [{ name: 'x', n: 1 }, { n: 2 }, { name: 'z', n: 3 }, null, 'text'], grid: [[{ v: 1 }, { v: 2 }], [{ v: 3 }]] };
    assert.equal(at(row, 'tags.0'), 'a');
    assert.equal(at(row, 'tags.2'), 'c');
    assert.equal(at(row, 'tags.3'), null, 'past the end');
    assert.equal(at(row, 'tags.01'), null, 'a leading zero is not a position a list has');
    assert.equal(at(row, 'tags.-1'), null, 'nor is a negative one');
    assert.equal(at(row, 'tags.1.x'), null, 'a text has no fields');
    assert.deepEqual(at(row, 'items.name'), ['x', null, 'z', null, null], 'every element, null where it has none');
    assert.deepEqual(at(row, 'items.n'), [1, 2, 3, null, null]);
    assert.equal(at(row, 'items.0.name'), 'x');
    assert.equal(at(row, 'items.1.name'), null);
    assert.deepEqual(at(row, 'grid.v'), [[1, 2], [3]], 'a list of lists is read all the way down');
    assert.equal(at(row, 'grid.1.0.v'), 3);
    assert.deepEqual(at({ items: [] }, 'items.name'), [], 'an empty list stays an empty list');
    assert.equal(at({ '0': 'zero' }, '0'), 'zero', 'on an object a number is just a name');
    assert.equal(at(row, 'tags'), row.tags, 'the end of a path is returned as it is, list and all');
});

test('readPath: ids stay text, big numbers are not touched, objects and lists come back whole', () => {
    const id = '3000000000000000001';
    const row = { productId: id, ids: [id, '3000000000000000002'], box: { a: 1 }, big: 9007199254740993, text: '007' };
    assert.strictEqual(at(row, 'productId'), id);
    assert.deepEqual(at(row, 'ids'), [id, '3000000000000000002']);
    assert.strictEqual(at(row, 'box'), row.box);
    assert.strictEqual(at(row, 'text'), '007', 'a text that looks like a number is still a text');
    assert.equal(at(row, 'big'), row.big);
});

// ---- the shaper ----------------------------------------------------------------------------------------------------------------

test('FieldShaper: every row has every key, in the order asked, named as typed; a missing path is null', () => {
    const shaper = new FieldShaper(parseFields('productId,metrics.pay_amt.value,missing,tags.0'));
    const a = shaper.shape({ productId: '1', metrics: { pay_amt: { value: 5 } }, tags: ['t'], extra: 'dropped' });
    const b = shaper.shape({ productId: '2' });
    assert.deepEqual(Object.keys(a), ['productId', 'metrics.pay_amt.value', 'missing', 'tags.0']);
    assert.deepEqual(a, { productId: '1', 'metrics.pay_amt.value': 5, missing: null, 'tags.0': 't' });
    assert.deepEqual(b, { productId: '2', 'metrics.pay_amt.value': null, missing: null, 'tags.0': null });
    assert.deepEqual(Object.keys(b), Object.keys(a));
});

test('FieldShaper: a name that is a whole number is a key JSON puts first, in ascending order; every other name keeps the place it was given, and the `fields` of a result keeps them all in the order given', () => {
    const fields = parseFields('b,10,2,a');
    const shaper = new FieldShaper(fields);
    const shaped = shaper.shape({ a: 'A', b: 'B', 2: 'two', 10: 'ten' });
    assert.deepEqual(Object.keys(shaped), ['2', '10', 'b', 'a'], 'the order JavaScript gives an object whose keys are 2, 10, b and a');
    assert.equal(JSON.stringify(shaped), '{"2":"two","10":"ten","b":"B","a":"A"}', 'and the order the output has');
    const { lines, note } = notes();
    const result = shapeResult({ command: 'c', rows: [{ a: 1, b: 2 }] }, fields, note);
    assert.deepEqual(result.fields, ['b', '10', '2', 'a'], 'the order that was asked for is in `fields`');
    assert.deepEqual(lines.length, 1, 'the two names no row has are said');
});

test('FieldShaper: a name only an inherited property has is a name no row has — the note is not silenced by constructor, toString or __proto__', () => {
    const shaper = new FieldShaper(parseFields('toString,constructor,__proto__,real'));
    shaper.shape({ real: 1 });
    assert.deepEqual(shaper.unknownTops(), ['toString', 'constructor', '__proto__']);
    assert.match(shaper.note(), /no returned row has a field called "toString", "constructor", "__proto__"/);
    const own = new FieldShaper(parseFields('constructor'));
    own.shape(JSON.parse('{"constructor": 5}'));
    assert.deepEqual(own.unknownTops(), [], 'a field the data really has under that name is known');
});

test('FieldShaper: a field called __proto__ is an ordinary key of the shaped row, not its prototype', () => {
    const shaper = new FieldShaper(parseFields('__proto__,a'));
    const shaped = shaper.shape(JSON.parse('{"__proto__": {"x": 1}, "a": 2}'));
    assert.deepEqual(Object.keys(shaped), ['__proto__', 'a']);
    assert.deepEqual(Object.getOwnPropertyDescriptor(shaped, '__proto__').value, { x: 1 });
    assert.equal(Object.getPrototypeOf(shaped), Object.prototype);
    assert.equal(JSON.stringify(shaped), '{"__proto__":{"x":1},"a":2}');
});

test('FieldShaper: the top-level names no row has — none before a row, none once one row has the name, the others named with the fields of the first row', () => {
    const shaper = new FieldShaper(parseFields('productId,nme,metrics.x,metrics.y'));
    assert.deepEqual(shaper.unknownTops(), [], 'no row yet: nothing can be said');
    assert.equal(shaper.note(), null);
    shaper.shape({ productId: '1', name: 'A', tags: [] });
    assert.deepEqual(shaper.unknownTops(), ['nme', 'metrics'], 'metrics is one top-level name for two paths');
    shaper.shape({ productId: '2', metrics: { z: 1 } });
    assert.deepEqual(shaper.unknownTops(), ['nme'], 'a name one row has is known, whatever is under it');
    const note = shaper.note();
    assert.match(note, /^note: --fields: no returned row has a field called "nme" /);
    assert.match(note, /the first row has: productId, name, tags$/);
    assert.doesNotMatch(note, /metrics/);
});

test('FieldShaper: the note shows at most thirty of the first row\'s fields, then how many more; a row that is not an object has none', () => {
    const wide = Object.fromEntries(Array.from({ length: 45 }, (_, i) => [`f${i}`, i]));
    const shaper = new FieldShaper(parseFields('nope'));
    shaper.shape(wide);
    const note = shaper.note();
    assert.match(note, /the first row has: f0, f1, .*, f29, … \(15 more\)$/);
    assert.ok(!note.includes('f30'));
    const plain = new FieldShaper(parseFields('a'));
    assert.deepEqual(plain.shape('text'), { a: null });
    assert.deepEqual(plain.shape(null), { a: null });
    assert.match(plain.note(), /the first row has: \(no fields\)$/);
    const list = new FieldShaper(parseFields('0'));
    assert.deepEqual(list.shape(['x']), { 0: 'x' }, 'a list is a row too: its own index is found');
    assert.deepEqual(list.unknownTops(), []);
});

// ---- the rows of a result -----------------------------------------------------------------------------------------------------

test('findListings: the rows of a listing are not looked into — a row that has a `rows` list of its own is a row, not another listing', () => {
    const result = { site: 'x', rows: [{ id: 1, rows: [{ id: 'inner' }] }, { id: 2 }], listings: [{ rows: [{ id: 3, rows: [4] }] }] };
    const found = findListings(result);
    assert.deepEqual(found.map((f) => f.at), [[], ['listings', 0]], 'the result and the one listing in `listings`');
    assert.strictEqual(found[0].holder, result);
    const shaped = shapeResult(result, parseFields('id'), notes().note);
    assert.deepEqual(shaped.rows, [{ id: 1 }, { id: 2 }]);
    assert.deepEqual(shaped.listings[0].rows, [{ id: 3 }]);
});

test('findListings: the result itself first, then a listing under a key, then the elements of a list of listings — only where `rows` is a list', () => {
    const own = { rows: [1] };
    const result = {
        site: 'x', rows: own.rows, reasons: { rows: [2], total: 1 }, accounts: { rows: [] }, stages: [{ id: 1 }, { id: 2 }], listings: [{ rows: [3] }, { rows: [4] }, { other: 1 }],
        evidence: { rows: 'never seen' }, count: { rows: 5 }, note: null, text: 'rows',
    };
    const found = findListings(result);
    assert.deepEqual(found.map((f) => f.at), [[], ['reasons'], ['accounts'], ['listings', 0], ['listings', 1]]);
    assert.strictEqual(found[0].holder, result);
    assert.deepEqual(found.map((f) => f.holder.rows), [[1], [2], [], [3], [4]]);
    assert.deepEqual(findListings({ site: 'x', total: 0 }), []);
    assert.deepEqual(findListings(null), []);
    assert.deepEqual(findListings([{ rows: [1] }]), [], 'a list is not a result');
    assert.deepEqual(findListings('rows'), []);
    assert.deepEqual(findListings({ reasons: { rows: [1] } }).map((f) => f.at), [['reasons']], 'no rows of its own');
});

// ---- --fields without --format ndjson ------------------------------------------------------------------------------------------------

const notes = () => { const lines = []; return { lines, note: (text) => lines.push(text) }; };

test('shapeResult: every row of every listing is cut down, the other keys stay, and `fields` says what was asked right after `command`; the original is not changed', () => {
    const result = {
        site: 'compass', command: 'refund', window: { begin: 'a' }, stages: [{ s: 1 }], reasons: { total: 2, returned: 2, rows: [{ id: 'r1', name: 'n1', x: 1 }, { id: 'r2', x: 2 }] },
        transport: { kind: 'page' },
    };
    const before = JSON.stringify(result);
    const { lines, note } = notes();
    const shaped = shapeResult(result, parseFields('id,name'), note);
    assert.deepEqual(shaped.reasons.rows, [{ id: 'r1', name: 'n1' }, { id: 'r2', name: null }]);
    assert.deepEqual(shaped.reasons.total, 2);
    assert.deepEqual(Object.keys(shaped), ['site', 'command', 'fields', 'window', 'stages', 'reasons', 'transport']);
    assert.deepEqual(shaped.fields, ['id', 'name']);
    assert.deepEqual(shaped.stages, [{ s: 1 }], 'a list that is not a listing is left alone');
    assert.equal(JSON.stringify(result), before, 'the result the command returned is not touched');
    assert.deepEqual(lines, []);
});

test('shapeResult: the rows of the result itself, and of `listings`; a result without `command` gets `fields` first; a `fields` of the command\'s own is kept', () => {
    const { lines, note } = notes();
    const top = shapeResult({ site: 's', command: 'c', total: 1, rows: [{ a: 1, b: 2 }] }, parseFields('b'), note);
    assert.deepEqual(top, { site: 's', command: 'c', fields: ['b'], total: 1, rows: [{ b: 2 }] });
    const bare = shapeResult({ total: 1, rows: [{ a: 1 }] }, parseFields('a'), note);
    assert.deepEqual(Object.keys(bare), ['fields', 'total', 'rows']);
    const several = shapeResult({ command: 'c', listings: [{ view: 'v1', rows: [{ a: 1, b: 1 }] }, { view: 'v2', rows: [{ a: 2, b: 2 }] }] }, parseFields('a'), note);
    assert.deepEqual(several.listings, [{ view: 'v1', rows: [{ a: 1 }] }, { view: 'v2', rows: [{ a: 2 }] }]);
    const own = shapeResult({ command: 'c', fields: 'the command\'s own', rows: [{ a: 1 }] }, parseFields('a'), note);
    assert.equal(own.fields, 'the command\'s own');
    assert.deepEqual(own.rows, [{ a: 1 }]);
    assert.deepEqual(lines, []);
});

test('shapeResult: rows of the result itself, of a listing under a key and of a list of listings, all in one result, are each cut down — and the order of the keys is the result\'s', () => {
    const { lines, note } = notes();
    const result = {
        command: 'c', rows: [{ a: 1, b: 2 }], reasons: { total: 1, rows: [{ a: 3, b: 4 }] }, listings: [{ view: 'x', rows: [{ a: 5, b: 6 }] }, { view: 'y', rows: [{ a: 7, b: 8 }] }], last: true,
    };
    const shaped = shapeResult(result, parseFields('b'), note);
    assert.deepEqual(shaped, {
        command: 'c', fields: ['b'], rows: [{ b: 2 }], reasons: { total: 1, rows: [{ b: 4 }] }, listings: [{ view: 'x', rows: [{ b: 6 }] }, { view: 'y', rows: [{ b: 8 }] }], last: true,
    });
    assert.deepEqual(Object.keys(shaped), ['command', 'fields', 'rows', 'reasons', 'listings', 'last']);
    assert.deepEqual(result.listings[0].rows, [{ a: 5, b: 6 }], 'the original listings are untouched');
    assert.deepEqual(lines, []);
});

test('shapeResult: a result with no rows is returned as it is, with a note; a name no row has is a note, not an error; an empty listing says nothing about names', () => {
    const { lines, note } = notes();
    const plain = { site: 's', command: 'c', total: 0 };
    assert.strictEqual(shapeResult(plain, parseFields('a'), note), plain);
    assert.match(lines[0], /^note: --fields: this result holds no rows/);
    const typo = shapeResult({ command: 'c', rows: [{ productId: '1' }] }, parseFields('productid'), note);
    assert.deepEqual(typo.rows, [{ productid: null }]);
    assert.match(lines[1], /no returned row has a field called "productid"/);
    assert.match(lines[1], /the first row has: productId$/);
    shapeResult({ command: 'c', rows: [] }, parseFields('anything'), note);
    assert.equal(lines.length, 2, 'no rows, no note about names');
});
