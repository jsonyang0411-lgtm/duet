import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DyError } from '../src/errors.mjs';
import { SITES } from '../src/sites.mjs';
import {
    ACTIONS, GLOBAL, P_KEY, SALT, SHOP, SIGN_KEY, formModel, sourceValues,
} from './fxg-create-helpers.mjs';
import { DEFAULT_KEY, SignatureError, requestExtra, unsign } from '../src/commands/fxg/create-signature.mjs';
import { PAGE_TYPES, checkPageTypes } from '../src/commands/fxg/create-types.mjs';
import {
    MODES, agreementOption, assertExactNumbers, assertNoOverlap, checkId, parsePath, parseSetFlag, readCreateSpec, repeatedKeyPath, singleOption,
} from '../src/commands/fxg/create-spec.mjs';
import {
    BODY_DEFAULTS, CHECK_STATUS, CLIENT_DEFAULTS, NODE_GONE, QUERY_DEFAULTS, actionIndex, actionTargetsFor, applySets, buildWatch, canonical, categoryContext, categoryModel, checkForm, copyContext,
    bodyOutline, createBody, createRequest, createdProductId, describeBody, effectiveValue, evaluateRule, exactBody, findUnsafeNumbers, hanLength, initialValues, isEmptyRequired, namedProduct, newPublishId,
    nodeRow, parseSchema, productContext, sameValue, schemaRequest, shortValue, stringifyFeature, submitModel, submitNodeValue, valueKind, watchField, watchReadBack,
} from '../src/commands/fxg/create-schema.mjs';
import * as createSchema from '../src/commands/fxg/create-schema.mjs';

// The create-product protocol pieces (signature, spec, schema) without a platform: pure functions, every id, name and number made up.
// The evidence behind each is the page's own code (create-schema.mjs / create-signature.mjs headers); nothing here was seen on the wire.

const site = SITES.fxg;
const expectUsage = (fn, pattern) => assert.throws(fn, (err) => err instanceof DyError && err.exitCode === 2 && pattern.test(err.message));
const expectMismatch = (fn, pattern) => assert.throws(fn, (err) => err instanceof DyError && err.code === 'SCHEMA_MISMATCH' && pattern.test(err.message));
const tmp = (name, content) => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dy-create-spec-')), name);
    fs.writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content));
    return file;
};

// ---------------------------------------------------------------------------------------------------------------------------------
// create-signature.mjs

/** The page's routine written out independently, with Buffer instead of the module's own code: btoa `rounds` times, then the count at index 5. */
function independent({ shopId, salt = '', rounds = 2 }) {
    let text = `${shopId}${salt}`;
    for (let i = 0; i < rounds; i += 1) text = Buffer.from(text, 'latin1').toString('base64');
    return `${text.slice(0, 5)}${rounds}${text.slice(5)}`;
}

test('request_extra without edit_sign_info is the page\'s default: key _msToken, two rounds of base64 over the shop id, the count at index 5', () => {
    const r = requestExtra({ shopId: SHOP, global: null });
    assert.equal(DEFAULT_KEY, '_msToken');
    assert.equal(r.key, '_msToken');
    assert.equal(r.rounds, 2);
    assert.equal(r.degraded, true);
    assert.deepEqual(r.extra, { _msToken: independent({ shopId: SHOP }) });
    assert.equal(r.extra._msToken[5], '2');
    // the same when the global carries other things but no edit_sign_info, or there is no global at all
    assert.deepEqual(requestExtra({ shopId: SHOP, global: { other: 1 } }).extra, r.extra);
    assert.deepEqual(requestExtra({ shopId: SHOP }).extra, r.extra);
});

test('request_extra with edit_sign_info: the key is the reversed base64 p_key, the salt p_id, the rounds the last digit of p_id from 2 to 4 read from the END', () => {
    const r = requestExtra({ shopId: SHOP, global: GLOBAL });
    assert.equal(r.key, SIGN_KEY);
    assert.equal(r.rounds, 3);
    assert.equal(r.degraded, false);
    assert.deepEqual(r.extra, { [SIGN_KEY]: independent({ shopId: SHOP, salt: SALT, rounds: 3 }) });
    const round = (pid) => requestExtra({ shopId: SHOP, global: { edit_sign_info: { p_id: pid, p_key: P_KEY } } }).rounds;
    assert.equal(round('a3b'), 3, 'a letter after the digit does not matter');
    assert.equal(round('x2'), 2);
    assert.equal(round('x4'), 4);
    assert.equal(round('k3z9'), 3, '9 is not in 2..4, so the scan goes on to the 3');
    assert.equal(round('k4z2'), 2, 'from the end: 2 comes first');
    assert.equal(round('a5b9'), 2, 'no digit from 2 to 4: the default of 2');
    assert.equal(round('ab'), 2);
    assert.equal(round('1'), 2, '1 is not in 2..4');
    assert.equal(round('a 3'), 3, 'a space is not a digit (Number(" ") is 0)');
    assert.equal(round('33'), 3);
    assert.equal(round('5'), 2);
    // p_id absent or empty: no salt, two rounds
    const none = requestExtra({ shopId: SHOP, global: { edit_sign_info: { p_key: P_KEY } } });
    assert.deepEqual(none.extra, { [SIGN_KEY]: independent({ shopId: SHOP }) });
    assert.equal(none.degraded, false);
    assert.deepEqual(requestExtra({ shopId: SHOP, global: { edit_sign_info: { p_id: '', p_key: P_KEY } } }).extra, none.extra);
});

test('request_extra is reversible by design (base64 twice or more), so its value decodes back to shop id + salt — which is why it is never printed', () => {
    const r = requestExtra({ shopId: SHOP, global: GLOBAL });
    const value = r.extra[SIGN_KEY];
    assert.deepEqual(unsign(value), { rounds: 3, plain: `${SHOP}${SALT}` });
    assert.notEqual(value, `${SHOP}${SALT}`);
    assert.doesNotMatch(value, new RegExp(SHOP));
    assert.throws(() => unsign('abcde'), SignatureError);
    assert.throws(() => unsign('abcde0fgh'), SignatureError);
});

test('request_extra refuses what it cannot make: a shop id that is not digits, an unusable edit_sign_info, a key that is not printable ASCII or is a reserved name', () => {
    const bad = (input, pattern) => assert.throws(() => requestExtra(input), (err) => err instanceof SignatureError && pattern.test(err.message));
    for (const shopId of [undefined, null, 123, '', 'abc', '91 0', '9'.repeat(33), '９１'] ) bad({ shopId }, /shop id/);
    bad({ shopId: SHOP, global: { edit_sign_info: 'text' } }, /not an object/);
    bad({ shopId: SHOP, global: { edit_sign_info: ['a'] } }, /not an object/);
    bad({ shopId: SHOP, global: { edit_sign_info: { p_id: SALT } } }, /p_key is missing/);
    bad({ shopId: SHOP, global: { edit_sign_info: { p_id: SALT, p_key: '' } } }, /p_key is missing/);
    bad({ shopId: SHOP, global: { edit_sign_info: { p_id: SALT, p_key: 7 } } }, /p_key is missing/);
    bad({ shopId: SHOP, global: { edit_sign_info: { p_id: 5, p_key: P_KEY } } }, /p_id is not text/);
    bad({ shopId: SHOP, global: { edit_sign_info: { p_id: SALT, p_key: '!!not base64!!' } } }, /reversed base64/);
    const reversed = (name) => Buffer.from(name).toString('base64').split('').reverse().join('');
    for (const name of ['__proto__', 'constructor', 'prototype', 'a b', '', 'x'.repeat(65), 'é']) {
        bad({ shopId: SHOP, global: { edit_sign_info: { p_id: SALT, p_key: reversed(name) } } }, /not usable|reversed base64|p_key is missing/);
    }
    bad({ shopId: SHOP, global: { edit_sign_info: { p_id: '测试', p_key: P_KEY } } }, /Latin-1/);
    // an object global that is a list or text is "no global": the default
    assert.equal(requestExtra({ shopId: SHOP, global: [] }).degraded, true);
});

// ---------------------------------------------------------------------------------------------------------------------------------
// create-spec.mjs

test('a path into the form: a node id, then dotted names and bracketed numbers; empty, blank, reserved, unmatched and too deep paths are refused', () => {
    assert.deepEqual(parsePath('title'), ['title']);
    assert.deepEqual(parsePath('sku_detail[0].price'), ['sku_detail', 0, 'price']);
    assert.deepEqual(parsePath('a.b.c'), ['a', 'b', 'c']);
    assert.deepEqual(parsePath('a[1][2]'), ['a', 1, 2]);
    assert.deepEqual(parsePath('category_properties.1234'), ['category_properties', '1234']);
    assert.deepEqual(parsePath('a[0].b[12].c'), ['a', 0, 'b', 12, 'c']);
    for (const text of ['', '.a', 'a.', 'a..b', '[0]', '[0].a', 'a[', 'a[]', 'a[x]', 'a[-1]', 'a]b', 'a[0]b', 'a b', 'a. b', 'a[1234567890]']) {
        expectUsage(() => parsePath(text), /path|empty|bracket|segment|dot|matched|expected|node id/i);
    }
    for (const reserved of ['__proto__', 'constructor', 'prototype']) {
        expectUsage(() => parsePath(reserved), /reserved/);
        expectUsage(() => parsePath(`a.${reserved}`), /reserved/);
        expectUsage(() => parsePath(`title.${reserved}.x`), /reserved/);
    }
    expectUsage(() => parsePath('a.b.c.d.e.f.g.h.i'), /deeper than 8/);
    expectUsage(() => parsePath('a'.repeat(201)), /longer than 200/);
    expectUsage(() => parsePath(undefined), /empty/);
    expectUsage(() => parsePath(5), /empty/);
});

test('--set <path>=<JSON>: the value is JSON, a bare word is not, the value may hold = signs, and a number that JSON.parse already rounded is refused', () => {
    assert.deepEqual(parseSetFlag('title="测试标题"'), { path: 'title', segments: ['title'], value: '测试标题' });
    assert.deepEqual(parseSetFlag('sku_detail[0].price=1999'), { path: 'sku_detail[0].price', segments: ['sku_detail', 0, 'price'], value: 1999 });
    assert.deepEqual(parseSetFlag('a={"k":[1,2,{"z":null}]}').value, { k: [1, 2, { z: null }] });
    assert.equal(parseSetFlag('a="x=y"').value, 'x=y', 'only the first = splits');
    assert.equal(parseSetFlag('a=null').value, null);
    assert.equal(parseSetFlag('a=false').value, false);
    expectUsage(() => parseSetFlag('title=测试标题'), /not valid JSON \(a text value needs its quotes\)/);
    expectUsage(() => parseSetFlag('title'), /needs <path>=<JSON value>/);
    expectUsage(() => parseSetFlag('=1'), /needs <path>=<JSON value>/);
    expectUsage(() => parseSetFlag('title='), /not valid JSON/);
    expectUsage(() => parseSetFlag('a=12345678901234567890'), /too large to be read exactly/);
    expectUsage(() => parseSetFlag('a={"b":[9007199254740993]}'), /too large to be read exactly/);
    expectUsage(() => parseSetFlag('__proto__=1'), /reserved/);
    // a key written twice INSIDE the value: JSON.parse would keep the last one, silently — so it is refused, at any depth, like the same mistake in the agreement file
    expectUsage(() => parseSetFlag('sku_detail[0]={"price":"1.00","stock":1,"price":"9.99"}'), /the value names the same key twice \(price\); JSON would keep only the last one/);
    expectUsage(() => parseSetFlag('a={"x":[{"k":1,"k":2}]}'), /same key twice \(x\.\[0\]\.k\)/);
    expectUsage(() => parseSetFlag('a=[{"k":1},{"k":2,"k":3}]'), /same key twice \(\[1\]\.k\)/);
    assert.deepEqual(parseSetFlag('a={"x":{"k":1},"y":{"k":2}}').value, { x: { k: 1 }, y: { k: 2 } }, 'the same key in different objects is fine');
    let deep = '1';
    for (let i = 0; i < 45; i += 1) deep = `[${deep}]`;
    expectUsage(() => parseSetFlag(`a=${deep}`), /nested more deeply than a form value can be/);
    // the option's own name is in the messages (--from reads the same syntax), and Array.map's index is never taken for it
    expectUsage(() => parseSetFlag('title', '--from'), /--from needs <path>=<JSON value>/);
    expectUsage(() => parseSetFlag('a={"k":1,"k":2}', '--from'), /--from a: the value names the same key twice/);
    expectUsage(() => parseSetFlag('a=12345678901234567890', '--from'), /--from "a": a whole number too large/);
    assert.throws(() => ['x'].map(parseSetFlag), (err) => /^\[USAGE\] 0 needs <path>/.test(err.message), 'the trap: map passes an index as the second argument, so the commands wrap the call (their own tests read "--set needs")');
    assert.equal(parseSetFlag('a=9007199254740991').value, 9007199254740991, 'the largest exact whole number is fine');
    assert.equal(parseSetFlag('a=0.1234567').value, 0.1234567);
    assert.equal(parseSetFlag('a=-0').value, -0);
    assert.equal(parseSetFlag('a=1e3').value, 1000);
});

test('exact numbers: text, booleans, nulls, small numbers and deep structures pass; a rounded whole number is refused anywhere; the depth is bounded', () => {
    assert.doesNotThrow(() => assertExactNumbers({ a: [1, 2.5, '12345678901234567890', true, null, { b: -7 }] }, 'x'));
    expectUsage(() => assertExactNumbers({ a: [{ b: 2 ** 60 }] }, 'x'), /x\.a\[0\]\.b: a whole number too large/);
    expectUsage(() => assertExactNumbers([1e300], 'x'), /too large/);
    let deep = 1;
    for (let i = 0; i < 60; i += 1) deep = [deep];
    expectUsage(() => assertExactNumbers(deep, 'x'), /nested more deeply/);
});

test('overlapping sets: the same place, or one inside the other, is refused; siblings and different nodes are fine', () => {
    const set = (p, v = 1) => ({ path: p, segments: parsePath(p), value: v });
    assert.doesNotThrow(() => assertNoOverlap([set('a'), set('b'), set('c.d'), set('c.e'), set('f[0]'), set('f[1]')]));
    expectUsage(() => assertNoOverlap([set('a'), set('a')]), /write the same place/);
    expectUsage(() => assertNoOverlap([set('a'), set('a.b')]), /write the same place/);
    expectUsage(() => assertNoOverlap([set('a.b.c'), set('a.b')]), /write the same place/);
    expectUsage(() => assertNoOverlap([set('a[0]'), set('a.0')]), /write the same place/, 'a bracket index and the same digits after a dot are one place');
});

test('ids: digits, no leading zero, not zero, at most 32 digits; a safe number is accepted as text, an unsafe one is not', () => {
    assert.equal(checkId('77001', 'x'), '77001');
    assert.equal(checkId(77001, 'x'), '77001');
    assert.equal(checkId('3000000000000000001', 'x'), '3000000000000000001');
    for (const bad of ['', '0', '007', '-1', '1.5', 'abc', '1 2', ' 12', 2 ** 60, 1.5, null, undefined, {}, [], '9'.repeat(33)]) expectUsage(() => checkId(bad, 'the id'), /the id must be an id/);
});

test('repeatedKeyPath finds a key written twice at any depth, sees through escapes, and ignores equal keys in different objects', () => {
    assert.equal(repeatedKeyPath('{"a":1,"a":2}'), 'a');
    assert.equal(repeatedKeyPath('{"set":{"title":1,"title":2}}'), 'set.title');
    assert.equal(repeatedKeyPath('{"set":{"a":{"x":1,"y":[{"k":1,"k":2}]}}}'), 'set.a.y.[0].k');
    assert.equal(repeatedKeyPath('{"t\\u0069tle":1,"title":2}'), 'title', 'an escaped spelling is the same key');
    assert.equal(repeatedKeyPath('{"a":{"x":1},"b":{"x":2},"c":[{"x":1},{"x":2}]}'), null);
    assert.equal(repeatedKeyPath('{"a":"a","b":"a"}'), null, 'a value equal to a key is not a repeat');
    assert.equal(repeatedKeyPath('[]'), null);
    assert.equal(repeatedKeyPath('{}'), null);
    assert.equal(repeatedKeyPath('{"a":[1,2,3],"b":"x,y","c":-1.5e3,"d":true,"e":null}'), null);
});

test('the spec file: source, mode, set and note; strict on unknown keys, repeated keys, bad ids, bad modes, overlaps, rounded numbers and unreadable files', () => {
    const ok = readCreateSpec(tmp('a.json', { source: { copy: '3000000000000000001' }, mode: 'draft', set: { title: '测试', 'sku_detail[0].price': 1999 }, note: '测试用' }));
    assert.deepEqual(ok.source, { kind: 'copy', id: '3000000000000000001' });
    assert.equal(ok.mode, 'draft');
    assert.deepEqual(ok.sets.map((s) => [s.path, s.segments, s.value]), [['title', ['title'], '测试'], ['sku_detail[0].price', ['sku_detail', 0, 'price'], 1999]]);
    assert.equal(ok.note, '测试用');
    assert.deepEqual(readCreateSpec(tmp('b.json', {})), { source: null, mode: null, sets: [], note: null }, 'every key is optional in the file');
    assert.deepEqual(readCreateSpec(tmp('c.json', { source: { category: 77001 }, mode: 'publish' })).source, { kind: 'category', id: '77001' });
    assert.deepEqual(MODES, { draft: 1, publish: 2 });

    const bad = (content, pattern, name = 'x.json') => expectUsage(() => readCreateSpec(tmp(name, content)), pattern);
    bad('not json', /is not valid JSON/);
    bad('[]', /not a JSON object/);
    bad('null', /not a JSON object/);
    bad({ colour: 1 }, /unknown key\(s\): colour/);
    bad({ source: 'x' }, /"source" must be an object/);
    bad({ source: {} }, /exactly one key/);
    bad({ source: { copy: '1', category: '2' } }, /exactly one key/);
    bad({ source: { other: '1' } }, /exactly one key: "copy" or "category"/);
    bad({ source: { copy: '007' } }, /source\.copy must be an id/);
    bad({ source: { copy: 2 ** 60 } }, /source\.copy must be an id/);
    bad({ mode: 'Draft' }, /"mode" must be "draft" or "publish"/);
    bad({ mode: 1 }, /"mode" must be "draft" or "publish"/);
    bad({ mode: ['draft'] }, /"mode" must be "draft" or "publish"/);
    bad({ mode: null }, /"mode" must be "draft" or "publish"/);
    bad({ mode: 'constructor' }, /"mode" must be "draft" or "publish"/);
    bad({ set: [] }, /"set" must be an object/);
    bad({ set: 'x' }, /"set" must be an object/);
    bad({ set: { 'a..b': 1 } }, /path/);
    bad('{"set":{"__proto__":2}}', /reserved/);
    bad('{"set":{"a.__proto__.b":2}}', /reserved/);
    bad({ set: { a: 1, 'a.b': 2 } }, /write the same place/);
    bad({ set: { a: 12345678901234567890 } }, /too large/);
    bad({ note: 5 }, /"note" must be text/);
    bad('{"set":{"title":"a","title":"b"}}', /names the same key twice \(set\.title\)/);
    bad('{"mode":"draft","mode":"publish"}', /names the same key twice \(mode\)/);
    bad('{"source":{"copy":"1","copy":"2"}}', /same key twice \(source\.copy\)/);
    const many = Object.fromEntries(Array.from({ length: 201 }, (_, i) => [`n${i}`, i]));
    bad({ set: many }, /201 entries; at most 200/);
    expectUsage(() => readCreateSpec('/nonexistent/dir/spec.json'), /cannot read --agreement \/nonexistent/);
    expectUsage(() => readCreateSpec('/nonexistent/dir/spec.json', { flag: '--spec' }), /cannot read --spec \/nonexistent/);
    expectUsage(() => readCreateSpec(tmp('flag.json', 'nope'), { flag: '--spec' }), /--spec .*flag\.json is not valid JSON/);
    expectUsage(() => readCreateSpec(path.dirname(tmp('d.json', {}))), /not a regular file/);
    expectUsage(() => readCreateSpec(tmp('big.json', ' '.repeat(1_000_001))), /at most 1 MB/);
    // the message never echoes the file's content
    try { readCreateSpec(tmp('secret.json', '{"note": "SECRET-CONTENT" oops')); assert.fail('should throw'); } catch (err) { assert.doesNotMatch(err.message, /SECRET-CONTENT/); }
    try { readCreateSpec(tmp('secret2.json', { colour: 'SECRET-CONTENT' })); assert.fail('should throw'); } catch (err) { assert.doesNotMatch(err.message, /SECRET-CONTENT/); }
});

test('agreementOption: --agreement is the written agreement\'s name and --spec the same option under its earlier name; one of them, once', () => {
    assert.deepEqual(agreementOption({}), { file: undefined, flag: '--spec' });
    assert.deepEqual(agreementOption({ agreement: ['a.json'] }), { file: 'a.json', flag: '--agreement' });
    assert.deepEqual(agreementOption({ spec: ['b.json'] }), { file: 'b.json', flag: '--spec' });
    assert.deepEqual(agreementOption({ agreement: 'c.json' }), { file: 'c.json', flag: '--agreement' }, 'a value that was already reduced');
    expectUsage(() => agreementOption({ agreement: ['a.json'], spec: ['b.json'] }), /give --agreement or --spec, not both/);
    expectUsage(() => agreementOption({ agreement: ['a.json', 'b.json'] }), /--agreement is given 2 times; give it once/);
    expectUsage(() => agreementOption({ spec: ['a.json', 'b.json'] }), /--spec is given 2 times; give it once/);
    assert.equal(singleOption(undefined, 'x'), undefined);
    assert.equal(singleOption(['v'], 'x'), 'v');
    assert.equal(singleOption([], 'x'), undefined);
    expectUsage(() => singleOption(['a', 'b', 'c'], 'x', 'a hint'), /--x is given 3 times; give it once \(a hint\)/);
});

// ---------------------------------------------------------------------------------------------------------------------------------
// create-schema.mjs: contexts and requests

test('the contexts the page builds: a fresh category, a copy and an existing product, with the feature values as text', () => {
    assert.deepEqual(categoryContext('77001', 'PUB1'), {
        feature: { session_publish_id: 'PUB1', image_smart_publish_info: '[]' }, category_id: '77001', operation_type: 'select_normal,normal', ability: [],
    });
    assert.deepEqual(categoryContext(77001, 'PUB1').category_id, '77001', 'a number becomes text');
    assert.deepEqual(copyContext('3000000000000000001', 'PUB1'), {
        feature: { session_publish_id: 'PUB1', fast_publish_type: '5', copy_product_id: '3000000000000000001' }, operation_type: 'fast_publish',
    });
    assert.deepEqual(productContext('3000000000000000001', 'PUB1'), { product_id: '3000000000000000001', feature: { session_publish_id: 'PUB1' } });
    assert.deepEqual(stringifyFeature({ a: 5, b: { c: 1 }, d: 'x', e: null, f: true, g: [1] }), { a: '5', b: '{"c":1}', d: 'x', e: null, f: true, g: '[1]' });
    assert.equal(newPublishId(SHOP, 1790000000000, '07'), `${SHOP}179000000000007`);
    assert.match(newPublishId(SHOP), new RegExp(`^${SHOP}\\d{13}\\d{2}$`));
    assert.equal(newPublishId('', 1790000000000, '07'), '179000000000007', 'without a shop id the page\'s id has no prefix');
});

test('the contexts keep the page\'s key order (its builder makes `feature` first, then product_id, then operation_type): `feature` leads, and the category route says in its own words that it is the picker\'s call', () => {
    assert.deepEqual(Object.keys(productContext('3000000000000000001', 'PUB1')), ['feature', 'product_id']);
    assert.deepEqual(Object.keys(copyContext('3000000000000000001', 'PUB1')), ['feature', 'operation_type']);
    assert.deepEqual(Object.keys(categoryContext('77001', 'PUB1')), ['feature', 'category_id', 'operation_type', 'ability']);
    const header = fs.readFileSync(new URL('../src/commands/fxg/create-schema.mjs', import.meta.url), 'utf8');
    assert.match(header, /create-from-a-category route.*built from the CATEGORY PICKER's own call.*38941\.e24786c5\.js raw offset 21694/s);
    assert.match(header, /What is still a reading, not a copy: \(1\) the `pic` entry of the model/);
    assert.doesNotMatch(header, /GRADE C — the create-from-a-category route/);
});

test('the category picker\'s first fetch carries a model of three nodes with nothing entered; each call makes a fresh object, and the model leads its key order the way the page\'s params do', () => {
    assert.deepEqual(categoryModel(), { pic: { value: [] }, title: { value: '' }, goods_category_appeal: { value: false } });
    assert.deepEqual(Object.keys(categoryModel()), ['pic', 'title', 'goods_category_appeal']);
    const a = categoryModel();
    a.pic.value.push({ url: 'x' });
    assert.deepEqual(categoryModel().pic.value, [], 'a caller that changes the model changes no other');
    const withModel = schemaRequest(site, categoryContext('77001', 'PUB1'), categoryModel());
    assert.deepEqual(Object.keys(JSON.parse(withModel.body)), ['context', 'model'], 'the page\'s params are { ...g, context, model }');
    assert.deepEqual(JSON.parse(withModel.body).model, categoryModel());
    assert.deepEqual(Object.keys(JSON.parse(schemaRequest(site, productContext('3000000000000000001', 'PUB1')).body)), ['context'], 'a request with no model has none, not an empty one');
    assert.deepEqual(Object.keys(JSON.parse(schemaRequest(site, productContext('3000000000000000001', 'PUB1'), undefined).body)), ['context']);
    assert.deepEqual(Object.keys(JSON.parse(schemaRequest(site, productContext('3000000000000000001', 'PUB1'), null).body)), ['context', 'model'], 'only undefined means "no model": null is a value and is sent');
});

test('the getSchema request is a POST with JSON { context } and no query; the create request adds check_status, appid and _bid to the query and the body carries them too', () => {
    const r = schemaRequest(site, categoryContext('77001', 'PUB1'));
    assert.equal(r.method, 'POST');
    assert.equal(r.url, 'https://fxg.jinritemai.com/product/tproduct/getSchema');
    assert.deepEqual(JSON.parse(r.body), {
        context: { feature: { session_publish_id: 'PUB1', image_smart_publish_info: '[]' }, category_id: '77001', operation_type: 'select_normal,normal', ability: [] },
    });
    assert.deepEqual(r.headers, [['Content-Type', 'application/json;charset=UTF-8']]);
    assert.equal(r.bodyType, 'json');
    const c = createRequest(site, { checkStatus: 2, body: { a: 1 } });
    assert.equal(c.url, 'https://fxg.jinritemai.com/product/tproduct/addWithSchema?check_status=2&appid=1&_bid=ffa_goods');
    assert.equal(c.body, '{"a":1}');
    assert.deepEqual(QUERY_DEFAULTS, { appid: '1', _bid: 'ffa_goods' });
    assert.deepEqual(BODY_DEFAULTS, { appid: 1, _bid: 'ffa_goods' });
    assert.deepEqual(CHECK_STATUS, { draft: 1, publish: 2 });
});

test('the TYPE of appid in the JSON body is named as a reading, once, with its evidence — the page\'s code does not show it, a captured body of the stock page\'s request library does', () => {
    const text = createSchema.APPID_TYPE_READING;
    assert.equal(typeof text, 'string', 'one text both write commands put into their differences');
    assert.match(text, /appid/);
    assert.match(text, /reading/, 'said to be a reading');
    assert.match(text, /number 1/, 'which reading this body makes');
    assert.match(text, /\/stock\/manage\/list/, 'the captured bodies it rests on');
    assert.match(text, /as text/, 'and what the query carries');
    assert.match(text, /not been seen/, 'the goods page\'s own body is what is missing');
    assert.doesNotMatch(text, /\d{5,}/, 'no id, account or business number in it');
    assert.strictEqual(BODY_DEFAULTS.appid, 1, 'the reading the text describes is what is built');
    assert.strictEqual(QUERY_DEFAULTS.appid, '1');
});

// ---------------------------------------------------------------------------------------------------------------------------------
// create-schema.mjs: the answer

const answerOf = (over = {}) => ({ code: 0, msg: 'success', data: { model: formModel(sourceValues()), actions: ACTIONS, context: { category_id: '77001', gray_components: ['g'] }, global: GLOBAL, ...over } });

test('parseSchema keeps the nodes in the platform\'s order, reads actions, context and global, and sets #notification apart', () => {
    const s = parseSchema(answerOf(), 'form');
    assert.deepEqual(s.order, ['goods_category', 'title', 'pic', 'sku_detail', 'freight_id', 'brand_id', 'description', 'hidden_field', 'session']);
    assert.equal(s.nodes.get('title').label, '商品标题');
    assert.equal(s.actions.length, 3);
    assert.deepEqual(s.context, { category_id: '77001', gray_components: ['g'] });
    assert.deepEqual(s.global, GLOBAL);
    assert.equal(s.notification, null);
    const withNotice = parseSchema(answerOf({ model: { '#notification': { value: [{ name: 'n' }] }, title: { value: 'x' } } }), 'form');
    assert.deepEqual(withNotice.order, ['title']);
    assert.deepEqual(withNotice.notification, { value: [{ name: 'n' }] });
    // no context in the answer: the page keeps the one it sent
    const kept = parseSchema({ code: 0, data: { model: { title: { value: 'x' } } } }, 'form', { requested: { category_id: '7', feature: { a: '1' } } });
    assert.deepEqual(kept.context, { category_id: '7', feature: { a: '1' } });
    assert.equal(kept.global, null);
    assert.deepEqual(kept.actions, []);
    // an answer whose model has a node called __proto__ is read as data, not as a prototype
    const odd = parseSchema({ code: 0, data: JSON.parse('{"model":{"__proto__":{"value":1},"title":{"value":"x"}}}') }, 'form');
    assert.deepEqual(odd.order, ['__proto__', 'title']);
    assert.equal(Object.getPrototypeOf(odd.nodes.get('title')), Object.prototype);
});

test('parseSchema: an answer that does not look like a form is SCHEMA_MISMATCH — never "a form without fields"', () => {
    const bad = (json, pattern) => expectMismatch(() => parseSchema(json, 'form'), pattern);
    bad(undefined, /"data" is missing/);
    bad({}, /"data" is missing, not an object/);
    bad({ data: null }, /"data" is null/);
    bad({ data: [] }, /"data" is a list/);
    bad({ data: 'x' }, /"data" is a string/);
    bad({ data: {} }, /"data.model" is missing/);
    bad({ data: { model: [] } }, /"data.model" is a list/);
    bad({ data: { model: null } }, /"data.model" is null/);
    bad({ data: { model: {} } }, /holds no field/);
    bad({ data: { model: { '#notification': { value: [] } } } }, /holds no field/);
    bad({ data: { model: { a: null } } }, /model node "a" is null/);
    bad({ data: { model: { a: [] } } }, /model node "a" is a list/);
    bad({ data: { model: { a: 'x' } } }, /model node "a" is a string/);
    bad({ data: { model: { a: 5 } } }, /model node "a" is a number/);
    const node = (n) => ({ data: { model: { a: n } } });
    for (const [field, value, pattern] of [
        ['required', 'yes', /"required" is a string, not true\/false/], ['required', 1, /"required" is a number/], ['required', null, /"required" is null|not true\/false/],
        ['disabled', 'no', /"disabled" is a string/], ['available', 0, /"available" is a number/], ['label', 5, /"label" is a number, not text/], ['label', {}, /"label" is an object/],
        ['error', 5, /"error" is neither text nor a list of text/], ['error', [1], /neither text nor a list of text/],
        ['rules', {}, /"rules" is not a list of objects with a text "type"/], ['rules', [1], /"rules"/], ['rules', [{}], /"rules"/], ['rules', [{ type: 5 }], /"rules"/],
        ['items', {}, /"items" is not a list of objects/], ['items', [1], /"items"/], ['columns', 'x', /"columns"/], ['actions', [null], /"actions"/],
    ]) {
        if (field === 'required' && value === null) continue; // null is "absent" for the members the page reads with `in`; covered below
        bad(node({ [field]: value }), pattern);
    }
    bad({ data: { model: { a: { items: [{ id: 'c', required: 'yes' }] } } } }, /node "a\/c": "required"/);
    bad({ data: { model: { a: { value: 1 } }, actions: {} } }, /"data.actions" is an object, not a list/);
    bad({ data: { model: { a: { value: 1 } }, actions: [1] } }, /"data.actions" is a list, not a list of objects|not a list of objects/);
    bad({ data: { model: { a: { value: 1 } }, context: [] } }, /"data.context" is a list/);
    bad({ data: { model: { a: { value: 1 } }, context: 'x' } }, /"data.context" is a string/);
    bad({ data: { model: { a: { value: 1 } }, global: 5 } }, /"data.global" is a number/);
    // absent, null and empty are fine where the page treats them as "none"
    assert.doesNotThrow(() => parseSchema({ data: { model: { a: { error: null, rules: null, items: null, columns: null, actions: null, label: null, value: null } }, actions: null, context: null, global: null } }, 'form'));
    assert.doesNotThrow(() => parseSchema({ data: { model: { a: { error: [], required: false, disabled: false, available: true } } } }, 'form'));
});

test('a node\'s value is its own; a node with none starts as the page\'s form does; a map of children takes a child\'s value only for a key the parent does not have', () => {
    assert.deepEqual(effectiveValue({ value: 5 }, 'x'), 5);
    assert.equal(effectiveValue({ value: null }, 'x'), null);
    assert.equal(effectiveValue({}, 'x'), undefined);
    for (const [id, start] of Object.entries(CLIENT_DEFAULTS)) assert.deepEqual(effectiveValue({}, id), start, id);
    assert.notEqual(effectiveValue({}, 'sku_detail'), CLIENT_DEFAULTS.sku_detail, 'a fresh copy each time');
    assert.deepEqual(effectiveValue({ value: 3 }, 'sku_detail'), 3, 'the node\'s own value wins over the start value');
    const parent = { value: { a: 1 }, items: [{ id: 'a', value: 99 }, { id: 'b', value: 2 }, { id: 'c' }] };
    assert.deepEqual(effectiveValue(parent), { a: 1, b: 2 });
    assert.deepEqual(effectiveValue({ items: [{ id: 'a', value: 1 }] }), { a: 1 }, 'a parent with no value takes the children\'s');
    assert.deepEqual(effectiveValue({ value: null, items: [{ id: 'a', value: 1 }] }), { a: 1 });
    assert.deepEqual(effectiveValue({ value: [1, 2], items: [{ id: 'a', value: 1 }] }), [1, 2], 'a list value is not a map of children');
    assert.deepEqual(effectiveValue({ value: { a: 1 }, items: [{ id: 'a', value: 1 }, { value: 2 }] }), { a: 1 }, 'items without ids are not a map of children');
    assert.deepEqual(effectiveValue({ value: {}, items: [{ id: 'g', items: [{ id: 'h', value: 2 }] }] }), { g: { h: 2 } }, 'nested: a child with no value of its own but children that have');
    assert.deepEqual(effectiveValue({ value: {}, items: [{ id: 'g', value: 1, items: [{ id: 'h', value: 2 }] }] }), { g: 1 }, 'a child with a value of its own that is not a map is that value');
    const original = { value: { a: [1] } };
    const v = effectiveValue(original);
    v.a.push(2);
    assert.deepEqual(original.value, { a: [1] }, 'the answer\'s own JSON is never changed');
});

test('parseSchema tells the context the ANSWER carried from the one that was asked for: the latter is kept for sending and is never evidence about whose form it is', () => {
    const asked = { product_id: '3000000000000000001', feature: { session_publish_id: 'P' } };
    const withCtx = parseSchema({ code: 0, data: { model: { title: { value: 'x' } }, context: { category_id: '7' } } }, 'form', { requested: asked });
    assert.equal(withCtx.contextFromAnswer, true);
    assert.deepEqual(withCtx.context, { category_id: '7' });
    const without = parseSchema({ code: 0, data: { model: { title: { value: 'x' } } } }, 'form', { requested: asked });
    assert.equal(without.contextFromAnswer, false);
    assert.deepEqual(without.context, asked, 'the page keeps the context it sent, so a request built from this form carries it');
    assert.notEqual(without.context, asked, 'a copy');
    for (const context of [null, undefined]) assert.equal(parseSchema({ code: 0, data: { model: { a: { value: 1 } }, context } }, 'form', { requested: asked }).contextFromAnswer, false);
});

test('namedProduct: which product the ANSWER says the form belongs to — its context, or its product_id node — never the context that was asked for', () => {
    const P = '3000000000000000001';
    const form = (over) => parseSchema({ code: 0, data: { model: { title: { value: 'x' }, ...(over.node !== undefined ? { product_id: over.node } : {}) }, ...(over.context !== undefined ? { context: over.context } : {}) } }, 'form', { requested: { product_id: P } });
    assert.deepEqual(namedProduct(form({})), { id: null, by: null, conflict: null, unreadable: null }, 'an answer with no context and no node names nobody, whatever was asked');
    assert.deepEqual(namedProduct(form({ context: { product_id: P } })), { id: P, by: 'context', conflict: null, unreadable: null });
    assert.deepEqual(namedProduct(form({ context: {}, node: { value: P } })), { id: P, by: 'node', conflict: null, unreadable: null });
    assert.deepEqual(namedProduct(form({ context: { product_id: P }, node: { value: P } })), { id: P, by: 'both', conflict: null, unreadable: null }, 'named by the answer\'s context AND by the form\'s own node: the strongest naming');
    // the node names it and the context is empty or names nothing readable: the node alone is enough
    assert.deepEqual(namedProduct(form({ context: { product_id: '' }, node: { value: P } })).by, 'node');
    const two = namedProduct(form({ context: { product_id: P }, node: { value: '3000000000000000002' } }));
    assert.equal(two.id, null);
    assert.match(two.conflict, /names two different products/);
    assert.equal(namedProduct(form({ context: { product_id: '3000000000000000002' } })).id, '3000000000000000002', 'another product is named as that product; the caller compares');
    // numbers: a safe one is text, an unsafe one cannot be compared
    assert.equal(namedProduct(form({ context: { product_id: 12345 } })).id, '12345');
    assert.deepEqual(namedProduct(form({ context: { product_id: 3000000000000000001 } })), { id: null, by: null, conflict: null, unreadable: 'a number that cannot be read exactly' });
    // nothing usable: empty, zero, junk text, objects
    for (const v of ['', null, undefined]) assert.equal(namedProduct(form({ context: { product_id: v } })).id, null);
    for (const v of ['0', 'abc', '007', 0, true, {}, [1]]) assert.equal(namedProduct(form({ context: { product_id: v } })).id, null, JSON.stringify(v));
    assert.notEqual(namedProduct(form({ context: { product_id: 'abc' } })).unreadable, null);
    assert.equal(namedProduct(form({ node: { label: 'no value member' } })).id, null, 'a node without a value names nobody');
});

test('findUnsafeNumbers: a whole number above 2^53 or a number that is not finite, by path — never by value; at any depth; bounded', () => {
    assert.deepEqual(findUnsafeNumbers({ a: 1, b: [2, { c: 2 ** 60 }], d: '9007199254740993', e: 9007199254740991, f: 1.5, g: null }, 'node'), ['node.b[1].c']);
    assert.deepEqual(findUnsafeNumbers(9007199254740992), ['(value)'], '2^53 itself is not safe');
    assert.deepEqual(findUnsafeNumbers(9007199254740991), []);
    assert.deepEqual(findUnsafeNumbers(-(2 ** 60), 'n'), ['n']);
    assert.deepEqual(findUnsafeNumbers([Infinity, NaN, -Infinity], 'x'), ['x[0]', 'x[1]', 'x[2]']);
    assert.deepEqual(findUnsafeNumbers(1e21, 'x'), ['x'], 'a huge float is an integer to JS and cannot be exact either');
    assert.deepEqual(findUnsafeNumbers({ a: 0.1 + 0.2, b: -0, c: 4294967296 }), []);
    assert.equal(findUnsafeNumbers(Array.from({ length: 50 }, () => 2 ** 60), 'x').length, 20, 'at most 20 places');
    assert.equal(findUnsafeNumbers(Array.from({ length: 50 }, () => 2 ** 60), 'x', 3).length, 3);
    let deep = 2 ** 60;
    for (let i = 0; i < 70; i += 1) deep = [deep];
    assert.match(findUnsafeNumbers(deep, 'x')[0], /nested too deeply to check/, 'too deep to look at is reported, not passed');
    assert.deepEqual(findUnsafeNumbers(JSON.parse('{"__proto__":{"k":1e300}}'), 'n'), ['n.__proto__.k'], 'a member called __proto__ is data');
});

// ---------------------------------------------------------------------------------------------------------------------------------
// create-schema.mjs: applying the operator's values

const setOf = (p, v) => ({ path: p, segments: parsePath(p), value: v });
const fresh = () => {
    const schema = parseSchema(answerOf(), 'form');
    return { schema, values: initialValues(schema) };
};

test('applySets: a whole node, an object member, a list element, a new member at the last step; a change is reported once per node', () => {
    const { schema, values } = fresh();
    const r = applySets(schema, values, [
        setOf('title', '新标题'), setOf('sku_detail[0].price', '12.34'), setOf('sku_detail[1].note', 'n'), setOf('freight_id', '7000002'), setOf('pic[1]', { url: 'tos-cn-i-test/pic-z' }),
    ]);
    assert.deepEqual(r, { problems: [], changed: ['title', 'sku_detail', 'freight_id', 'pic'] });
    assert.equal(values.get('title'), '新标题');
    assert.equal(values.get('sku_detail')[0].price, '12.34');
    assert.equal(values.get('sku_detail')[1].note, 'n');
    assert.equal(values.get('sku_detail')[1].price, '20.00', 'the rest of the row is untouched');
    assert.deepEqual(values.get('pic'), [{ url: 'tos-cn-i-test/pic-a' }, { url: 'tos-cn-i-test/pic-z' }]);
    assert.equal(schema.nodes.get('title').value, sourceValues().title, 'the platform\'s answer itself is never changed');
    // the value written is a copy: changing the spec's object later changes nothing
    const spec = { a: [1] };
    applySets(schema, values, [setOf('brand_id', spec)]);
    spec.a.push(2);
    assert.deepEqual(values.get('brand_id'), { a: [1] });
});

test('applySets: what cannot be applied is a problem and is not applied — an unknown node, a hidden one, a disabled one, a list index out of range, a path through nothing', () => {
    const { schema, values } = fresh();
    const before = JSON.stringify([...values]);
    const r = applySets(schema, values, [
        setOf('nope', 1), setOf('hidden_field', 'x'), setOf('goods_category', 'x'), setOf('pic[2]', 'x'), setOf('pic[9].a', 'x'), setOf('brand_id.a', 1), setOf('title.a', 1),
        setOf('sku_detail[0].nomember.deep', 1), setOf('sku_detail[0].price.deeper', 1), setOf('description[0]', 'x'),
    ]);
    assert.equal(r.changed.length, 0);
    assert.equal(r.problems.length, 10);
    assert.match(r.problems[0], /the form has no node "nope"/);
    assert.match(r.problems[1], /hides node "hidden_field"/);
    assert.match(r.problems[2], /shows node "goods_category" disabled/);
    assert.match(r.problems[3], /list element 2 is out of range \(the list has 2\)/);
    assert.match(r.problems[4], /list element 9 is out of range/);
    assert.match(r.problems[5], /has nothing to go into/);
    assert.match(r.problems[6], /has nothing to go into/);
    assert.match(r.problems[7], /no member "nomember" to go through/);
    assert.match(r.problems[8], /cannot go through|has nothing to go into/);
    assert.match(r.problems[9], /has nothing to go into/);
    assert.equal(JSON.stringify([...values]), before, 'nothing was applied');
});

test('applySets: only the last step may create a member, a list is never extended, and numeric names index a list only when they are in range', () => {
    const { schema, values } = fresh();
    const r = applySets(schema, values, [setOf('sku_detail[0].brand_new', 1), setOf('sku_detail.1.price', 7), setOf('sku_detail.5.price', 7), setOf('sku_detail[2]', {})]);
    assert.equal(r.problems.length, 2);
    assert.match(r.problems[0], /list element 5 is out of range/);
    assert.match(r.problems[1], /list element 2 is out of range/);
    assert.equal(values.get('sku_detail')[0].brand_new, 1);
    assert.equal(values.get('sku_detail')[1].price, 7);
    assert.equal(values.get('sku_detail').length, 2);
});

// ---------------------------------------------------------------------------------------------------------------------------------
// create-schema.mjs: the page's rules

const rule = (type, value, extra, more = {}) => ({ type, value, ...(extra ? { extra } : {}), ...more });
const verdict = (r, value, opts) => evaluateRule(r, value, opts).status;

test('hanLength counts a Han character as two, as the page does; other characters as one', () => {
    assert.equal(hanLength('abc'), 3);
    assert.equal(hanLength('测试'), 4);
    assert.equal(hanLength('a测b'), 4);
    assert.equal(hanLength(''), 0);
    assert.equal(hanLength(null), 0);
    assert.equal(hanLength(undefined), 0);
    assert.equal(hanLength('😀'), 2, 'an emoji is two UTF-16 units, as the page counts it');
    assert.equal(hanLength(12), 2);
});

test('rule min / max: the page\'s comparisons with Number(), an empty value passes, an open interval excludes the limit; boundary values', () => {
    const min = rule('min', 10);
    assert.equal(verdict(min, 10), 'ok');
    assert.equal(verdict(min, 9.99), 'violated');
    assert.equal(verdict(min, '10'), 'ok');
    assert.equal(verdict(min, ' 12 '), 'ok', 'Number(" 12 ") is 12');
    assert.equal(verdict(min, '1e3'), 'ok');
    assert.equal(verdict(min, '1e0'), 'violated');
    assert.equal(verdict(min, -1), 'violated');
    assert.equal(verdict(min, 0), 'violated', 'a real zero is a value');
    assert.equal(verdict(min, ''), 'ok');
    assert.equal(verdict(min, null), 'ok');
    assert.equal(verdict(min, undefined), 'ok');
    assert.equal(verdict(min, 'abc'), 'ok', 'Number("abc") is NaN and NaN < 10 is false: the page lets it through, so does this');
    assert.equal(verdict(rule('min', 10, { open_interval: true }), 10), 'violated');
    assert.equal(verdict(rule('min', 10, { open_interval: true }), 10.01), 'ok');
    const max = rule('max', 100);
    assert.equal(verdict(max, 100), 'ok');
    assert.equal(verdict(max, 100.01), 'violated');
    assert.equal(verdict(max, 1e21), 'violated');
    assert.equal(verdict(max, Number.MAX_SAFE_INTEGER), 'violated');
    assert.equal(verdict(max, 0), 'ok');
    assert.equal(verdict(max, -5), 'ok');
    assert.equal(verdict(rule('max', 100, { open_interval: true }), 100), 'violated');
    assert.equal(evaluateRule(rule('min', 10, null, { message: '不能小于十' }), 1).message, '不能小于十');
    assert.match(evaluateRule(rule('min', 10), 1).message, /below 10/);
    assert.match(evaluateRule(rule('min', 10, null, { message: '  ' }), 1).message, /below 10/, 'a blank platform message is not used');
});

test('rule precision: a whole number for a limit below 1, else at most that many decimals; the value is tested as text', () => {
    const p0 = rule('precision', 0);
    assert.equal(verdict(p0, 5), 'ok');
    assert.equal(verdict(p0, '5'), 'ok');
    assert.equal(verdict(p0, -5), 'ok');
    assert.equal(verdict(p0, 5.5), 'violated');
    assert.equal(verdict(p0, '5.0'), 'violated');
    assert.equal(verdict(p0, ' 5'), 'violated', 'a padded text is not a number to the page\'s pattern');
    assert.equal(verdict(p0, ''), 'ok');
    assert.equal(verdict(p0, 1e21), 'violated', 'String(1e21) is "1e+21"');
    const p2 = rule('precision', 2);
    assert.equal(verdict(p2, 5.25), 'ok');
    assert.equal(verdict(p2, 5.255), 'violated');
    assert.equal(verdict(p2, '5.2'), 'ok');
    assert.equal(verdict(p2, '5.'), 'violated');
    assert.equal(verdict(p2, 0), 'ok');
    assert.equal(verdict(p2, 0.1 + 0.2), 'violated', 'the text of 0.30000000000000004');
    assert.equal(evaluateRule(rule('precision', 'x'), 1).status, 'skipped');
    assert.equal(evaluateRule(rule('precision', NaN), 1).status, 'skipped');
    assert.match(evaluateRule(p0, 5.5).message, /whole number/);
    assert.match(evaluateRule(p2, 5.255).message, /2 decimal places/);
});

test('rules max_length / min_length: characters, or with chinese_word a Han character counts two; min_length may be waived for an empty value', () => {
    const max = rule('max_length', 10);
    assert.equal(verdict(max, 'a'.repeat(10)), 'ok');
    assert.equal(verdict(max, 'a'.repeat(11)), 'violated');
    assert.equal(verdict(max, '测'.repeat(11)), 'violated', 'without chinese_word it is 11 characters');
    assert.equal(verdict(max, '测'.repeat(10)), 'ok');
    assert.equal(verdict(max, null), 'ok');
    assert.equal(verdict(max, 5), 'ok', 'a number has no length');
    assert.equal(verdict(max, ['a'].concat(Array(10).fill('b'))), 'violated', 'a list has a length, and the page counts it');
    const maxHan = rule('max_length', 10, { chinese_word: true });
    assert.equal(verdict(maxHan, '测'.repeat(5)), 'ok');
    assert.equal(verdict(maxHan, '测'.repeat(6)), 'violated');
    assert.equal(verdict(maxHan, `${'测'.repeat(5)}a`), 'violated');
    assert.equal(verdict(maxHan, null), 'ok');
    const min = rule('min_length', 5);
    assert.equal(verdict(min, 'abcde'), 'ok');
    assert.equal(verdict(min, 'abcd'), 'violated');
    assert.equal(verdict(min, ''), 'violated');
    assert.equal(verdict(min, null), 'violated');
    assert.equal(verdict(rule('min_length', 5, { validate_with_value: true }), ''), 'ok', 'validate_with_value waives an empty value');
    assert.equal(verdict(rule('min_length', 5, { validate_with_value: true }), 'abc'), 'violated');
    assert.equal(verdict(rule('min_length', 6, { chinese_word: true }), '测测'), 'violated');
    assert.equal(verdict(rule('min_length', 6, { chinese_word: true }), '测测测'), 'ok');
});

test('rules max_input_num, array_min_length (with its required quirk), array_max_length, must_equal, array_item_value_max_length', () => {
    assert.equal(verdict(rule('max_input_num', 2), [1, 2]), 'ok');
    assert.equal(verdict(rule('max_input_num', 2), [1, 2, 3]), 'violated');
    assert.equal(verdict(rule('max_input_num', 2), 'abc'), 'ok', 'not a list: the page does not judge');
    const amin = rule('array_min_length', 2);
    assert.equal(verdict(amin, [1, 2]), 'ok');
    assert.equal(verdict(amin, [1]), 'violated');
    assert.equal(verdict(amin, []), 'violated', 'as the page reads it: an EMPTY value of a node that is not required fails too');
    assert.equal(verdict(amin, undefined), 'violated');
    assert.equal(verdict(amin, [], { required: true }), 'ok', 'a required node\'s emptiness is the required rule\'s to report');
    assert.equal(verdict(amin, undefined, { required: true }), 'ok');
    assert.equal(verdict(amin, [1], { required: true }), 'violated');
    assert.equal(verdict(rule('array_max_length', 2), [1, 2]), 'ok');
    assert.equal(verdict(rule('array_max_length', 2), [1, 2, 3]), 'violated');
    assert.equal(verdict(rule('array_max_length', 2), null), 'ok');
    assert.equal(verdict(rule('must_equal', 'yes'), 'yes'), 'ok');
    assert.equal(verdict(rule('must_equal', 'yes'), 'no'), 'violated');
    assert.equal(verdict(rule('must_equal', 1), '1'), 'violated', 'strictly equal, like the page');
    assert.equal(verdict(rule('must_equal', 1), 1), 'ok');
    const item = rule('array_item_value_max_length', 3);
    assert.equal(verdict(item, ['abc', 'de']), 'ok');
    assert.equal(verdict(item, ['abc', 'defg']), 'violated');
    assert.equal(verdict(item, 'defg'), 'ok', 'not a list');
    assert.equal(verdict(item, [5, 'ab']), 'ok', 'only text entries are measured');
    assert.equal(verdict(rule('array_item_value_max_length', 3, { path: 'name' }), [{ name: 'abcd' }]), 'violated');
    assert.equal(verdict(rule('array_item_value_max_length', 3, { path: 'a.b' }), [{ a: { b: 'ab' } }, { a: null }]), 'ok');
    assert.equal(verdict(rule('array_item_value_max_length', 3, { chinese_word: true }), ['测测']), 'violated');
});

test('rule reg_exp: an empty value passes, a non-text value does not, an unusable pattern is skipped (the page treats an exception as valid)', () => {
    const re = rule('reg_exp', '^[a-z]+$');
    assert.equal(verdict(re, 'abc'), 'ok');
    assert.equal(verdict(re, 'ab1'), 'violated');
    assert.equal(verdict(re, ''), 'ok');
    assert.equal(verdict(re, null), 'ok');
    assert.equal(verdict(re, 0), 'ok', 'a falsy value is treated as empty');
    assert.equal(verdict(re, 5), 'violated');
    assert.equal(verdict(re, ['abc']), 'violated');
    assert.equal(evaluateRule(rule('reg_exp', '(['), 'abc').status, 'skipped');
    assert.match(evaluateRule(rule('reg_exp', '(['), 'abc').why, /could not be evaluated/);
});

test('rules the page evaluates with its expression engine or the platform are NOT EVALUATED here — never passed; so are calc_value, no_validate and unknown types', () => {
    for (const type of ['expression', 'async_check', 'time_range']) {
        const r = evaluateRule({ type, value: 'x', request: {} }, 'anything');
        assert.equal(r.status, 'skipped', type);
        assert.match(r.why, /not evaluated here/, type);
    }
    assert.equal(evaluateRule(rule('max_length', 1, { no_validate: true }), 'toolong').status, 'skipped');
    assert.match(evaluateRule(rule('max_length', 1, { no_validate: '$model.x' }), 'toolong').why, /expression/);
    assert.equal(evaluateRule(rule('max_length', 1, null, { calc_value: '$self.value + 1' }), 'toolong').status, 'skipped');
    assert.match(evaluateRule(rule('min', 1, null, { calc_value: '$self.value' }), 0).why, /calc_value/);
    assert.equal(evaluateRule(rule('max_length', 1, null, { calc_value: '' }), 'toolong').status, 'violated', 'an empty calc_value is none');
    assert.equal(evaluateRule({ type: 'made_up', value: 1 }, 5).status, 'skipped');
    assert.equal(evaluateRule({ type: 'constructor', value: 1 }, 5).status, 'skipped', 'a rule type is looked up as own data, not as a property of anything');
    assert.equal(evaluateRule({ type: '__proto__', value: 1 }, 5).status, 'skipped');
    assert.equal(evaluateRule({ type: 'toString', value: 1 }, 5).status, 'skipped');
});

test('required: null, undefined, the empty text and an empty list are empty; zero, false, a blank text and an empty object are not', () => {
    for (const empty of [null, undefined, '', []]) assert.equal(isEmptyRequired(empty), true, JSON.stringify(empty));
    for (const full of [0, false, ' ', {}, [0], '0', [[]]]) assert.equal(isEmptyRequired(full), false, JSON.stringify(full));
});

// ---------------------------------------------------------------------------------------------------------------------------------
// create-schema.mjs: the form check

test('checkForm: a required node that is empty blocks, unless an action can change it (then it warns); a hidden node is not checked; the fixture as served is clean', () => {
    const { schema, values } = fresh();
    const clean = checkForm(schema, values, {});
    assert.deepEqual([clean.blockers, clean.warnings], [[], []]);
    assert.ok(clean.checked >= 9, `${clean.checked} checks made`);
    const empty = new Map(values);
    empty.set('freight_id', null);
    empty.set('pic', []);
    empty.set('hidden_field', null);
    const r = checkForm(schema, empty, {});
    assert.equal(r.blockers.length >= 2, true);
    assert.ok(r.blockers.some((b) => /freight_id \(运费模板\): required, but it is empty/.test(b)));
    assert.ok(r.blockers.some((b) => /pic \(商品主图\): required, but it is empty/.test(b)));
    assert.equal(r.issues.every((i) => i.node !== 'hidden_field'), true, 'a node the platform hides is never checked');
    assert.equal(r.issues.filter((i) => i.kind === 'required').length, 2);
    // brand_id is targeted by an action (act-init): required and empty would only warn
    const acted = parseSchema({ code: 0, data: { model: { brand_id: { label: '品牌', required: true, value: null } }, actions: ACTIONS } }, 'form');
    const a = checkForm(acted, initialValues(acted), {});
    assert.deepEqual(a.blockers, []);
    assert.match(a.warnings[0], /required, but it is empty — an action of the form can change this node/);
    assert.equal(a.issues[0].blocking, false);
});

test('checkForm: a broken rule on a node the operator changed blocks; on a node nobody changed it only warns; rules that cannot be evaluated are listed', () => {
    const { schema, values } = fresh();
    values.set('title', '测'.repeat(31)); // 62 characters counted the page's way: over the 60 limit
    const unchanged = checkForm(schema, values, {});
    assert.deepEqual(unchanged.blockers, []);
    assert.equal(unchanged.warnings.length, 1);
    assert.match(unchanged.warnings[0], /title \(商品标题\): rule max_length — 标题最长30个汉字 \(the value is the platform's own; the platform decides\)/);
    const changed = checkForm(schema, values, { changed: ['title'] });
    assert.equal(changed.blockers.length, 1);
    assert.match(changed.blockers[0], /rule max_length — 标题最长30个汉字$/);
    assert.deepEqual(changed.warnings, []);
    assert.equal(changed.issues[0].rule, 'max_length');
    assert.equal(changed.issues[0].blocking, true);
    values.set('title', '短');
    assert.equal(checkForm(schema, values, { changed: ['title'] }).blockers.some((b) => /min_length/.test(b)), true, 'too short blocks too');
    const withSkips = parseSchema({ code: 0, data: { model: { t: { value: 'x', rules: [{ type: 'expression', value: '$self.value', message: 'm' }, { type: 'max_length', value: 5, extra: { no_validate: true } }] } } } }, 'form');
    const s = checkForm(withSkips, initialValues(withSkips), {});
    assert.deepEqual(s.skipped.map((k) => [k.node, k.type]), [['t', 'expression'], ['t', 'max_length']]);
    assert.deepEqual([s.blockers, s.warnings], [[], []], 'a rule that was not evaluated is neither a pass nor a violation');
});

test('checkForm: the children of a node that holds a map are checked too, with their own flags and rules; a hidden child is not', () => {
    const parent = {
        label: 'P', required: true, value: { a: 'toolong', b: '' },
        items: [{ id: 'a', label: 'A', rules: [{ type: 'max_length', value: 3, message: 'too long' }] }, { id: 'b', label: 'B', required: true }, { id: 'c', label: 'C', required: true, available: false }],
    };
    const schema = parseSchema({ code: 0, data: { model: { p: parent } } }, 'form');
    const r = checkForm(schema, initialValues(schema), { changed: ['p'] });
    assert.deepEqual(r.blockers.map((b) => b.replace(/ \(.\)/, '')), ['p.a: rule max_length — too long', 'p.b: required, but it is empty']);
    assert.equal(r.issues.some((i) => i.node === 'p.c'), false);
});

const table = (columns, rows, over = {}) => parseSchema({ code: 0, data: { model: { t: { label: '表', value: rows, columns, ...over } } } }, 'form');
const COLUMNS = [
    { key: 'price', label: '价格', rules: [{ type: 'max', value: 100, message: '价格不能超过100' }, { type: 'precision', value: 2, message: '最多两位小数' }] },
    { key: 'stock', label: '库存', required: true, rules: [{ type: 'min', value: 0, message: '库存不能为负' }] },
    { key: 'hid', label: '隐藏', available: false, rules: [{ type: 'max_length', value: 1, message: 'x' }] },
];
const ROWS = [{ price: '10.00', stock: 5, hid: 'toolong' }, { price: '99999.123', stock: -5 }];

test('checkForm: the rules and the required flag on the COLUMNS of a table are checked for every row; a hidden column is not; a cell blocks only where the operator set it', () => {
    const schema = table(COLUMNS, ROWS);
    const values = initialValues(schema);
    // nobody set anything: the platform\'s own values only warn
    const none = checkForm(schema, values, {});
    assert.deepEqual(none.blockers, []);
    assert.deepEqual(none.warnings, [
        't[1].price (价格): rule max — 价格不能超过100 (the value is the platform\'s own; the platform decides)',
        't[1].price (价格): rule precision — 最多两位小数 (the value is the platform\'s own; the platform decides)',
        't[1].stock (库存): rule min — 库存不能为负 (the value is the platform\'s own; the platform decides)',
    ]);
    // the operator set ONE cell: only that cell blocks, the other findings of the same node stay warnings
    const one = checkForm(schema, values, { changed: ['t'], sets: [{ segments: ['t', 1, 'stock'] }] });
    assert.deepEqual(one.blockers, ['t[1].stock (库存): rule min — 库存不能为负']);
    assert.equal(one.warnings.length, 2);
    assert.deepEqual(one.issues.map((i) => [i.node, i.rule, i.blocking]), [['t[1].price', 'max', false], ['t[1].price', 'precision', false], ['t[1].stock', 'min', true]]);
    // a row the operator set as a whole, or the whole node, covers its cells; a set inside a cell covers that cell
    assert.equal(checkForm(schema, values, { changed: ['t'], sets: [{ segments: ['t', 1] }] }).blockers.length, 3);
    assert.equal(checkForm(schema, values, { changed: ['t'], sets: [{ segments: ['t'] }] }).blockers.length, 3);
    assert.equal(checkForm(schema, values, { changed: ['t'], sets: [{ segments: ['t', 1, 'price', 'deeper'] }] }).blockers.length, 2);
    assert.equal(checkForm(schema, values, { changed: ['t'], sets: [{ segments: ['t', 0, 'price'] }] }).blockers.length, 0, 'another row\'s cell: the findings of row 1 are not blocking');
    // without `sets` (a caller that only knows the node changed) the whole node is the operator\'s
    assert.equal(checkForm(schema, values, { changed: ['t'] }).blockers.length, 3);
    // only rules that were really evaluated are counted: the required flag of `stock` twice, price\'s two rules twice, stock\'s one rule twice (the hidden column: none)
    assert.equal(none.checked, 2 + 4 + 2);
    // a required cell that is empty
    const empty = table(COLUMNS, [{ price: '1', stock: '' }, { price: '2' }]);
    const e = checkForm(empty, initialValues(empty), { changed: ['t'], sets: [{ segments: ['t', 0, 'stock'] }] });
    assert.deepEqual(e.blockers, ['t[0].stock (库存): required, but it is empty']);
    assert.deepEqual(e.warnings, ['t[1].stock (库存): required, but it is empty']);
});

test('checkForm: a rule that cannot be evaluated on a column is listed once for the column, not once per row, and is not counted; a hidden node\'s columns are not looked at', () => {
    const expr = [{ key: 'price', label: '价格', rules: [{ type: 'expression', value: '$self.value > 0', message: 'm' }, { type: 'max', value: 100 }] }];
    const rows = [{ price: '1' }, { price: '2' }, { price: '3' }];
    const schema = table(expr, rows);
    const r = checkForm(schema, initialValues(schema), { changed: ['t'] });
    assert.deepEqual(r.skipped.map((k) => [k.node, k.type]), [['t[*].price', 'expression']]);
    assert.equal(r.checked, 3, 'only the max rule of each row was evaluated');
    assert.deepEqual([r.blockers, r.warnings], [[], []]);
    const hidden = table(COLUMNS, ROWS, { available: false });
    assert.deepEqual(checkForm(hidden, initialValues(hidden), { changed: ['t'] }).issues, []);
    // not a table value, or a row that is not an object: nothing to judge
    const notList = table(COLUMNS, 'x');
    assert.deepEqual(checkForm(notList, initialValues(notList), { changed: ['t'] }).issues, []);
    const odd = table(COLUMNS, [null, 5, { price: '1', stock: 1 }]);
    assert.deepEqual(checkForm(odd, initialValues(odd), { changed: ['t'] }).issues, []);
});

test('checkForm: findings on table cells nobody set are listed up to a bound, then counted; a finding on a cell the operator set is always listed', () => {
    const rows = Array.from({ length: 150 }, () => ({ price: '999', stock: 1 }));
    const schema = table([{ key: 'price', label: '价格', rules: [{ type: 'max', value: 100, message: '太贵' }] }], rows);
    const values = initialValues(schema);
    const quiet = checkForm(schema, values, {});
    assert.equal(quiet.issues.length, 101);
    assert.match(quiet.warnings.at(-1), /^… and 50 more finding\(s\) on table cells nobody set \(only the first 100 are listed\)$/);
    assert.equal(quiet.blockers.length, 0);
    assert.equal(quiet.checked, 150);
    const set = checkForm(schema, values, { changed: ['t'], sets: [{ segments: ['t', 149, 'price'] }] });
    assert.equal(set.blockers.length, 1, 'the cell the operator set blocks, however many others were listed');
    assert.match(set.blockers[0], /^t\[149\]\.price/);
});

test('checkForm: the rules on the children of a LIST value that items describe are listed as not evaluated — never passed, never counted', () => {
    const list = { label: 'L', value: [{ id: 'a', value: 'long' }], items: [
        { id: 'a', label: 'A', required: true, rules: [{ type: 'max_length', value: 1, message: 'm' }, { type: 'expression', value: 'x' }] }, { id: 'h', available: false, rules: [{ type: 'min', value: 1 }] }, { label: 'no id' },
    ] };
    const schema = parseSchema({ code: 0, data: { model: { l: list } } }, 'form');
    const r = checkForm(schema, initialValues(schema), { changed: ['l'] });
    assert.deepEqual(r.skipped.map((k) => [k.node, k.type]), [['l.a', 'max_length'], ['l.a', 'expression'], ['l.a', 'required']], 'the hidden item and the item without rules are not listed');
    assert.match(r.skipped[0].why, /array-with-items/);
    assert.deepEqual([r.blockers, r.warnings, r.checked], [[], [], 0]);
    // the same node with a MAP value is judged child by child, as before
    const map = parseSchema({ code: 0, data: { model: { l: { value: { a: 'long' }, items: [{ id: 'a', rules: [{ type: 'max_length', value: 1, message: 'm' }] }] } } } }, 'form');
    assert.equal(checkForm(map, initialValues(map), { changed: ['l'] }).blockers.length, 1);
});

test('the action index: what depends on a field, what can change it, the refetches and the actions that run on load', () => {
    const { schema } = fresh();
    const index = actionIndex(schema);
    assert.deepEqual(index.depends.get('title'), [{ id: 'act-title', type: 'js_handler' }]);
    assert.deepEqual(index.depends.get('goods_category'), [{ id: 'act-refetch', type: 'refetch' }]);
    assert.deepEqual(index.targets.get('description'), [{ id: 'act-title', type: 'js_handler' }]);
    assert.deepEqual(index.targets.get('brand_id'), [{ id: 'act-init', type: 'js_handler' }]);
    assert.deepEqual(index.refetch, [{ id: 'act-refetch', type: 'refetch' }]);
    assert.deepEqual(index.init, [{ id: 'act-init', type: 'js_handler' }]);
    assert.equal(index.depends.get('nothing'), undefined);
    const odd = parseSchema({ code: 0, data: { model: { a: { value: 1 } }, actions: [
        { type: 'js_condition', id: 1, content: { dependencies: ['$model.a.b[0]', 5, null], conditions: [{ target: '$model.z.q' }, null, { target: 7 }] } },
        { content: { dependencies: 'nope' } }, { type: 'js_handler', content: { target: 5, dependencies: ['$model.'] } }, { type: 'async_refetch' },
    ] } }, 'form');
    const o = actionIndex(odd);
    assert.deepEqual(o.depends.get('a'), [{ id: 1, type: 'js_condition' }]);
    assert.deepEqual(o.targets.get('z'), [{ id: 1, type: 'js_condition' }]);
    assert.equal(o.refetch.length, 1);
});

// ---------------------------------------------------------------------------------------------------------------------------------
// create-schema.mjs: what the page sends

test('submitModel: { id: { value } } for every available node in the platform\'s order; a hidden node and the columns the platform hides are left out', () => {
    const { schema, values } = fresh();
    const model = submitModel(schema, values);
    assert.deepEqual(Object.keys(model), ['goods_category', 'title', 'pic', 'sku_detail', 'freight_id', 'brand_id', 'description', 'session']);
    assert.deepEqual(model.title, { value: sourceValues().title });
    assert.deepEqual(model.sku_detail.value.map((row) => Object.keys(row)), [['id', 'sku_id', 'price', 'stock', 'spec_detail_ids'], ['id', 'sku_id', 'price', 'stock', 'spec_detail_ids']], 'the internal column is available:false');
    assert.equal(values.get('sku_detail')[0].internal, 'x', 'the values themselves are not changed');
    assert.equal('hidden_field' in model, false);
    assert.deepEqual(model.brand_id, { value: null });
});

test('submitModel: a node with no value at all is sent as {} (JSON drops undefined), a node the platform starts empty gets the page\'s start value, title_struct goes back in the order of its items', () => {
    const schema = parseSchema({ code: 0, data: { model: {
        bare: { label: 'b' }, long_pic: {}, cb_tax: { label: 't' }, sku_detail: { columns: [{ key: 'a', available: false }, { key: 'b' }] },
        title_struct: { value: [{ id: 'main', value: 'M', tag: 1 }, { id: 'prefix', value: 'P' }, { id: 'stray', value: 'S' }], items: [{ id: 'prefix' }, { id: 'main' }, { id: 'suffix' }] },
    } } }, 'form');
    const values = initialValues(schema);
    const model = submitModel(schema, values);
    assert.equal(JSON.stringify(model.bare), '{}');
    assert.deepEqual(model.long_pic, { value: [] });
    assert.deepEqual(model.cb_tax, { value: {} });
    assert.deepEqual(model.sku_detail, { value: [] });
    assert.deepEqual(model.title_struct.value, [{ id: 'prefix', value: 'P' }, { id: 'main', value: 'M', tag: 1 }], 'items order; ids that are not items are dropped');
    // a title_struct without items, or with entries without ids, goes back as it is
    const plain = parseSchema({ code: 0, data: { model: { title_struct: { value: [{ id: 'a' }, 5] } } } }, 'form');
    assert.deepEqual(submitModel(plain, initialValues(plain)).title_struct.value, [{ id: 'a' }, 5]);
});

test('submitModel drops what the page\'s getFormToModel drops from a MAP of children: a member no item names, or whose item is hidden — and names it; nothing else is touched', () => {
    const node = { value: { a: 1, ghost: 'x', h: 2, b: { deep: 1 } }, items: [{ id: 'a' }, { id: 'h', available: false }, { id: 'b' }] };
    const dropped = [];
    const out = submitNodeValue(node, 'info', node.value, dropped);
    assert.deepEqual(out, { a: 1, b: { deep: 1 } });
    assert.deepEqual(Object.keys(out), ['a', 'b'], 'the order of the value is kept');
    assert.deepEqual(dropped, ['info.ghost', 'info.h']);
    assert.deepEqual(node.value, { a: 1, ghost: 'x', h: 2, b: { deep: 1 } }, 'the value that was given is not modified');
    assert.deepEqual(submitNodeValue(node, 'info', node.value), { a: 1, b: { deep: 1 } }, 'no list to name them in is fine');
    // not a map of children: a list value, items without ids, no items, an empty items list — sent as they are
    assert.deepEqual(submitNodeValue({ value: [1, 2], items: [{ id: 'a' }] }, 'x', [1, 2], []), [1, 2]);
    assert.deepEqual(submitNodeValue({ value: { a: 1, z: 2 }, items: [{ id: 'a' }, { label: 'no id' }] }, 'x', { a: 1, z: 2 }, []), { a: 1, z: 2 });
    assert.deepEqual(submitNodeValue({ value: { a: 1 } }, 'x', { a: 1 }, []), { a: 1 });
    assert.deepEqual(submitNodeValue({ value: { a: 1 }, items: [] }, 'x', { a: 1 }, []), { a: 1 });
    // a member called __proto__ is data
    const odd = JSON.parse('{"__proto__":1,"a":2}');
    const kept = submitNodeValue({ value: odd, items: [{ id: 'a' }] }, 'x', odd, []);
    assert.deepEqual(Object.keys(kept), ['a']);
    assert.equal(Object.getPrototypeOf(kept), Object.prototype);
    // title_struct also loses an item the platform hides
    const ts = { value: [{ id: 'p', value: 1 }, { id: 'm', value: 2 }], items: [{ id: 'm' }, { id: 'p', available: false }] };
    assert.deepEqual(submitNodeValue(ts, 'title_struct', ts.value), [{ id: 'm', value: 2 }]);
    // through submitModel, in the platform's order, with the names collected
    const schema = parseSchema({ code: 0, data: { model: { title: { value: 't' }, info: node } } }, 'form');
    const names = [];
    const model = submitModel(schema, initialValues(schema), { dropped: names });
    assert.deepEqual(model.info, { value: { a: 1, b: { deep: 1 } } });
    assert.deepEqual(names, ['info.ghost', 'info.h']);
    // createBody takes a model that was already made and does not make another
    const { schema: sch, values } = fresh();
    const mine = { only: { value: 1 } };
    assert.deepEqual(createBody({ schema: sch, values, checkStatus: 1, model: mine }).schema.model, mine);
});

// ---------------------------------------------------------------------------------------------------------------------------------
// create-schema.mjs: what a write must not have moved

const watchOf = (schema, values, sets, opts) => buildWatch(schema, values, sets, opts);

test('buildWatch: every node the request sends is watched except the places the operator set; a node the operator changed in part is watched without those places', () => {
    const { schema, values } = fresh();
    const sets = [setOf('sku_detail[0].price', '12.34'), setOf('title', '新标题')];
    applySets(schema, values, sets);
    const w = watchOf(schema, values, sets, { changed: ['sku_detail', 'title'] });
    assert.deepEqual(Object.keys(w.watched), ['node:goods_category', 'node:pic', 'node:sku_detail', 'node:freight_id', 'node:brand_id', 'node:description', 'node:session'],
        'title was replaced whole, hidden_field is not sent');
    for (const text of Object.values(w.watched)) assert.match(text, /^(text\(\d+\)|list\(\d+\)|object\(\d+\)|null|none)#[0-9a-f]{10}$/, 'a kind and a digest, never a value');
    assert.doesNotMatch(JSON.stringify(w.watched), /测试|tos-cn|7000001/);
    assert.deepEqual(w.watchFields, ['node:goods_category', 'node:pic', 'node:sku_detail', 'node:freight_id', 'node:brand_id', 'node:session'], 'description is targeted by an action that depends on the title');
    assert.deepEqual(w.expectFields, ['node:description']);
    assert.equal(watchField('x'), 'node:x');
    // the same plan with nothing set watches everything sent and expects nothing
    const all = watchOf(schema, initialValues(schema), [], {});
    assert.equal(all.watchFields.length, 8);
    assert.deepEqual(all.expectFields, []);
    // the caller's own expectations
    assert.deepEqual(watchOf(schema, initialValues(schema), [], { expect: ['brand_id', 'nope'] }).expectFields, ['node:brand_id']);
});

test('watchReadBack gives the same texts for the same form, and different ones only where something other than the set places moved; a node that is gone reads as such', () => {
    const { schema, values } = fresh();
    const sets = [setOf('sku_detail[0].price', '12.34')];
    applySets(schema, values, sets);
    const w = watchOf(schema, values, sets, { changed: ['sku_detail'] });
    const fields = Object.keys(w.watched);
    // the stored product as the platform would show it: the same values (the hidden column may come back with anything)
    const back = (mutate) => {
        const stored = parseSchema(answerOf(), 'form');
        const v = initialValues(stored);
        mutate(v);
        return watchReadBack(stored, v, sets, fields);
    };
    const same = back((v) => { v.get('sku_detail')[0].price = '12.34'; v.get('sku_detail')[0].internal = 'another'; v.get('title'); });
    assert.deepEqual(same, w.watched, 'the set place and the hidden column do not matter');
    const rowMoved = back((v) => { v.get('sku_detail')[0].price = '12.34'; v.get('sku_detail')[1].stock = 999; });
    assert.notEqual(rowMoved['node:sku_detail'], w.watched['node:sku_detail'], 'the other row moved');
    assert.equal(rowMoved['node:pic'], w.watched['node:pic']);
    const setPlaceMoved = back((v) => { v.get('sku_detail')[0].price = '99.99'; });
    assert.equal(setPlaceMoved['node:sku_detail'], w.watched['node:sku_detail'], 'the platform changing the value that was set is the set place\'s check, not this one');
    const memberLost = back((v) => { delete v.get('sku_detail')[0].price; });
    assert.notEqual(memberLost['node:sku_detail'], w.watched['node:sku_detail'], 'a member the platform dropped is SEEN: only a place that exists is masked, so the row reads differently from the plan\'s');
    const titleMoved = back((v) => { v.set('freight_id', '7000009'); });
    assert.notEqual(titleMoved['node:freight_id'], w.watched['node:freight_id']);
    // a re-read form that no longer sends a node (or hides it)
    const gone = parseSchema({ code: 0, data: { model: { title: { value: 'x' }, pic: { value: [], available: false } } } }, 'form');
    const g = watchReadBack(gone, initialValues(gone), sets, ['node:pic', 'node:freight_id']);
    assert.deepEqual(g, { 'node:pic': NODE_GONE, 'node:freight_id': NODE_GONE });
    assert.match(NODE_GONE, /not in the re-read form/);
    // a value that is only reordered in an object is the same value
    const a = parseSchema({ code: 0, data: { model: { o: { value: { x: 1, y: [1, 2] } } } } }, 'form');
    const b = parseSchema({ code: 0, data: { model: { o: { value: { y: [1, 2], x: 1 } } } } }, 'form');
    assert.deepEqual(watchReadBack(a, initialValues(a), [], ['node:o']), watchReadBack(b, initialValues(b), [], ['node:o']));
});

test('actionTargetsFor: the nodes whose VALUE the form\'s own action rules can change when the named nodes change — js_handler and js_condition targets whose effect sets `value`, nothing else', () => {
    const schema = parseSchema({ code: 0, data: { model: { a: { value: 1 } }, actions: [
        { id: 'h', type: 'js_handler', content: { dependencies: ['$model.a'], target: '$model.b', fulfill: { value: '1' } } },
        { id: 'c', type: 'js_condition', content: { dependencies: ['$model.a.x'], conditions: [{ target: '$model.c', fulfill: { value: 2 } }, { target: '$model.d[0]', fulfill: { value: null } }, null] } },
        { id: 'r', type: 'refetch', content: { dependencies: ['$model.a'] } },
        { id: 'o', type: 'js_handler', content: { dependencies: ['$model.z'], target: '$model.other', fulfill: { value: 1 } } },
        { id: 'n', type: 'js_handler', content: { dependencies: ['$model.a'], target: 5, fulfill: { value: 1 } } },
        // an effect that changes a node's STATE or extra, not its value, cannot move the value the read-back compares
        { id: 's', type: 'js_handler', content: { dependencies: ['$model.a'], target: '$model.state_only', fulfill: { available: true }, otherwise: { disabled: true } } },
        { id: 'e', type: 'js_handler', content: { dependencies: ['$model.a'], target: '$model.extra_only', fulfill: { rules: [] } } },
        { id: 'w', type: 'js_handler', content: { dependencies: ['$model.a'], target: '$model.when_else', fulfill: { label: 'x' }, otherwise: { value: 3 } } },
        { id: 'k', type: 'js_condition', content: { dependencies: ['$model.a'], conditions: [{ target: '$model.cond_state', fulfill: { required: true } }, { target: '$model.cond_nofulfill' }, { target: '$model.cond_str', fulfill: 'value' }] } },
        { id: 'p', type: 'js_handler', content: { dependencies: ['$model.a'], target: '$model.no_effect' } },
    ] } }, 'form');
    assert.deepEqual(actionTargetsFor(schema, ['a']).sort(), ['b', 'c', 'd', 'when_else']);
    assert.deepEqual(actionTargetsFor(schema, ['z']), ['other']);
    assert.deepEqual(actionTargetsFor(schema, ['nothing']), []);
    assert.deepEqual(actionTargetsFor(schema, []), []);
});

test('createBody is the page\'s body: schema, category_id, context without gray_components, pass_through_extra, request_extra, session, check_status, appid, _bid — in that order', () => {
    const { schema, values } = fresh();
    const extra = requestExtra({ shopId: SHOP, global: schema.global }).extra;
    const body = createBody({ schema, values, checkStatus: 2, requestExtra: extra });
    assert.deepEqual(Object.keys(body), ['schema', 'category_id', 'context', 'pass_through_extra', 'request_extra', 'check_status', 'session', 'appid', '_bid']);
    assert.deepEqual(body.schema.context, { category_id: '77001', gray_components: ['g'] }, 'the schema keeps the platform\'s context as it is');
    assert.deepEqual(body.context, { category_id: '77001' }, 'the top-level context drops gray_components');
    assert.equal(body.category_id, '77001');
    assert.deepEqual(body.pass_through_extra, {});
    assert.deepEqual(body.request_extra, extra);
    assert.equal(body.check_status, 2);
    assert.deepEqual(body.session, { token: 'session-token-made-up' });
    assert.deepEqual([body.appid, body._bid], [1, 'ffa_goods']);
    assert.equal('promotion_plan_info' in body, false);
    for (const added of ['__token', '_lid', 'a_bogus', 'verifyFp', 'fp', 'msToken']) assert.equal(added in body, false, added);
    // promotion_plan_info is present when the form has a value for it; session defaults to {}
    const more = parseSchema({ code: 0, data: { model: { promotion_plan_info: { value: { plan: 1 } }, title: { value: 'x' } }, context: {} } }, 'form');
    const b2 = createBody({ schema: more, values: initialValues(more), checkStatus: 1, requestExtra: extra });
    assert.deepEqual(b2.promotion_plan_info, { plan: 1 });
    assert.deepEqual(b2.session, {});
    assert.equal('category_id' in JSON.parse(JSON.stringify(b2)), false, 'no category in the context: none in the body');
    // unsigned: the field is left out
    const b3 = createBody({ schema, values, checkStatus: 1, requestExtra: undefined });
    assert.equal('request_extra' in b3, false);
    // the body serialises to what the page would send
    assert.equal(JSON.parse(JSON.stringify(body)).schema.model.title.value, sourceValues().title);
});

test('describeBody hides the signature (it encodes the shop id) and nothing else; a body without one is returned as it is', () => {
    const { schema, values } = fresh();
    const extra = requestExtra({ shopId: SHOP, global: schema.global }).extra;
    const shown = describeBody(createBody({ schema, values, checkStatus: 1, requestExtra: extra }));
    assert.deepEqual(shown.request_extra, { [SIGN_KEY]: '<signature: 61 chars>' });
    assert.doesNotMatch(JSON.stringify(shown), new RegExp(extra[SIGN_KEY].slice(0, 20)));
    assert.deepEqual(describeBody({ a: 1 }), { a: 1 });
    assert.equal(shown.check_status, 1);
});

test('exactBody is the built body, exactly, except for the signature, the session values and the shop id — ids, prices, texts and picture identifiers are shown as they are sent', () => {
    const { schema, values } = fresh();
    const extra = requestExtra({ shopId: SHOP, global: schema.global }).extra;
    const body = createBody({ schema, values, checkStatus: 1, requestExtra: extra });
    // a served value that carries the shop id inside a text (the page's publish id has it), and a long id that is NOT the shop's
    body.context.feature = { session_publish_id: `${SHOP}1790000000000${'42'}`, copy_product_id: '3000000000000000001' };
    body.schema.context.feature = body.context.feature;
    const shown = exactBody(body, { shopId: SHOP });
    assert.equal(shown.context.feature.session_publish_id, '<shop id>179000000000042', 'the shop id is hidden wherever it stands in a text');
    assert.equal(shown.schema.context.feature.session_publish_id, '<shop id>179000000000042');
    assert.equal(shown.context.feature.copy_product_id, '3000000000000000001', 'another id is left as it is (the shared request field would mask every long digit run)');
    assert.equal(shown.schema.model.freight_id.value, sourceValues().freight_id, 'a form value is shown, not masked');
    assert.deepEqual(shown.schema.model.pic.value, sourceValues().pic);
    assert.deepEqual(shown.request_extra, { [SIGN_KEY]: '<signature: 61 chars>' });
    assert.deepEqual(shown.session, { token: `<text: ${'session-token-made-up'.length} chars>` }, 'a session value is a token of the publish session: only its length is shown');
    assert.deepEqual(shown.schema.model.session, { value: { token: `<text: ${'session-token-made-up'.length} chars>` } });
    assert.doesNotMatch(JSON.stringify(shown), new RegExp(`${SHOP}|session-token-made-up|${extra[SIGN_KEY].slice(0, 20)}`));
    // everything else is the body as it is: the same keys in the same order
    assert.deepEqual(Object.keys(shown), Object.keys(body));
    assert.deepEqual({ ...shown, request_extra: null, session: null, context: null, schema: null }, { ...body, request_extra: null, session: null, context: null, schema: null });
    assert.deepEqual(Object.keys(shown.schema.model), Object.keys(body.schema.model));
    // the body itself is not changed
    assert.equal(body.session.token, 'session-token-made-up');
    assert.equal(body.context.feature.session_publish_id, `${SHOP}179000000000042`);
    // no shop id known: nothing to hide but the signature and the session; a shop id that is not a long digit run hides nothing
    assert.equal(exactBody(body).context.feature.session_publish_id, `${SHOP}179000000000042`);
    assert.equal(exactBody(body, { shopId: '12' }).context.feature.session_publish_id, `${SHOP}179000000000042`);
    assert.equal(exactBody(body, { shopId: null }).context.feature.session_publish_id, `${SHOP}179000000000042`);
    // a body without a signature or a session
    assert.deepEqual(exactBody({ a: [1, 'x'], schema: { model: { title: { value: 't' } } } }, { shopId: SHOP }), { a: [1, 'x'], schema: { model: { title: { value: 't' } } } });
    // a key that carries the shop id is hidden too
    assert.deepEqual(exactBody({ [`k${SHOP}`]: 1 }, { shopId: SHOP }), { 'k<shop id>': 1 });
    // members called __proto__ are data
    const odd = JSON.parse('{"__proto__":{"x":1},"a":2}');
    assert.deepEqual(Object.keys(exactBody(odd)), ['__proto__', 'a']);
    assert.equal(Object.getPrototypeOf(exactBody(odd)), Object.prototype);
});

test('bodyOutline is what the shared request field carries: the keys, the node ids and the size, and where the exact body is — never a value', () => {
    const { schema, values } = fresh();
    const body = createBody({ schema, values, checkStatus: 1, requestExtra: requestExtra({ shopId: SHOP, global: schema.global }).extra });
    const outline = bodyOutline(body, 'create.requestBody');
    assert.deepEqual(outline, { outline: true, exactBodyIn: 'create.requestBody', keys: Object.keys(body), nodes: Object.keys(body.schema.model), bytes: Buffer.byteLength(JSON.stringify(body)) });
    assert.doesNotMatch(JSON.stringify(outline), /测试|tos-cn|7000001|session-token/);
    assert.equal(bodyOutline(null, 'x'), undefined);
    assert.equal(bodyOutline(undefined, 'x'), undefined);
    assert.deepEqual(bodyOutline({ a: 1 }, 'x'), { outline: true, exactBodyIn: 'x', keys: ['a'], nodes: [], bytes: 7 });
    assert.equal(bodyOutline({ a: 'é' }, 'x').bytes, Buffer.byteLength('{"a":"é"}'), 'bytes, not characters');
});

test('the product id of a create answer: digits as text; a number only when exact; nothing, 0 and \'0\' are "no product"; anything else is refused', () => {
    assert.equal(createdProductId({ product_id: '3000000000000000501' }), '3000000000000000501');
    assert.equal(createdProductId({ product_id: 12345 }), '12345');
    for (const none of [undefined, null, {}, { product_id: null }, { product_id: '' }, { product_id: 0 }, { product_id: '0' }]) assert.equal(createdProductId(none), null, JSON.stringify(none));
    assert.throws(() => createdProductId({ product_id: 2 ** 60 }), (e) => e.code === 'ID_PRECISION_LOST');
    assert.throws(() => createdProductId({ product_id: -5 }), (e) => e.code === 'ID_PRECISION_LOST');
    for (const bad of ['abc', '007', '1.5', '-1', ' 12', true, {}, []]) assert.throws(() => createdProductId({ product_id: bad }), (e) => e.code === 'SCHEMA_MISMATCH', JSON.stringify(bad));
});

test('values, compared and shown: canonical JSON ignores key order only; a long value is cut', () => {
    assert.equal(canonical({ b: 1, a: [2, { d: 1, c: 2 }] }), canonical({ a: [2, { c: 2, d: 1 }], b: 1 }));
    assert.equal(sameValue(1, '1'), false);
    assert.equal(sameValue([1, 2], [2, 1]), false);
    assert.equal(sameValue(null, undefined), false, 'null is a value, undefined is none');
    assert.equal(sameValue({ a: undefined }, {}), true, 'JSON drops undefined members');
    assert.equal(sameValue(undefined, undefined), true);
    assert.equal(shortValue('abc'), '"abc"');
    assert.equal(shortValue(undefined), '(none)');
    assert.match(shortValue('x'.repeat(100)), /^"x{59}….*\(102 chars\)$/);
    assert.deepEqual(['a', 1, true, null, undefined, [1, 2], {}, { a: 1, b: 2 }].map(valueKind), ['text(1)', 'number', 'boolean', 'null', 'none', 'list(2)', 'object(0)', 'object(2)']);
});

test('nodeRow describes a node without its value: flags, kind, rule types, children, columns, and how many actions touch it', () => {
    const { schema, values } = fresh();
    const index = actionIndex(schema);
    assert.deepEqual(nodeRow('title', schema.nodes.get('title'), values, index), {
        id: 'title', label: '商品标题', required: true, available: true, disabled: false, value: 'text(18)', rules: ['max_length', 'min_length'], children: 0, columns: 0,
        dependents: 1, targetedByActions: 0, platformError: null,
    });
    const row = nodeRow('sku_detail', schema.nodes.get('sku_detail'), values, index);
    assert.deepEqual([row.value, row.columns, row.dependents], ['list(2)', 3, 1], 'the action that runs on load depends on it');
    assert.equal(nodeRow('hidden_field', schema.nodes.get('hidden_field'), values, index).available, false);
    assert.equal(nodeRow('goods_category', schema.nodes.get('goods_category'), values, index).disabled, true);
    assert.equal(nodeRow('description', schema.nodes.get('description'), values, index).targetedByActions, 1);
    const errs = parseSchema({ code: 0, data: { model: { a: { error: ['first', 'second'] }, b: { error: 'one' }, c: { error: [] }, d: { error: '' } } } }, 'form');
    const v = initialValues(errs);
    assert.deepEqual(['a', 'b', 'c', 'd'].map((id) => nodeRow(id, errs.nodes.get(id), v, actionIndex(errs)).platformError), ['first', 'one', null, null]);
});

// ---------------------------------------------------------------------------------------------------------------------------------
// create-types.mjs: the page's own type declaration of the form values (advisory)

const typed = (id, value) => checkPageTypes(new Map([[id, value]]), [id]).warnings.map((w) => w.replace(/ \(the page's own type declaration; advisory\)$/, ''));

test('the page\'s declared types: the fixture as served fits every declared node it has; only CHANGED nodes are judged; nodes that are not declared are not judged at all', () => {
    const schema = parseSchema(answerOf(), 'form');
    const values = initialValues(schema);
    const declared = schema.order.filter((id) => Object.hasOwn(PAGE_TYPES, id));
    assert.deepEqual(declared, ['goods_category', 'title', 'pic', 'sku_detail', 'freight_id', 'description']);
    const all = checkPageTypes(values, schema.order);
    assert.deepEqual(all.warnings, []);
    assert.deepEqual(all.checked, declared);
    const wrong = new Map(values).set('title', 5);
    assert.deepEqual(checkPageTypes(wrong, []).warnings, [], 'nothing changed: nothing judged');
    assert.deepEqual(checkPageTypes(wrong, ['title']).warnings, ['title: the page declares text, this is a number (the page\'s own type declaration; advisory)']);
    assert.deepEqual(checkPageTypes(wrong, ['title', 'brand_id', 'session', 'nope']).checked, ['title'], 'brand_id, session and nope are not declared here');
    for (const odd of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) assert.deepEqual(checkPageTypes(new Map([[odd, 1]]), [odd]), { warnings: [], checked: [] }, odd);
    assert.deepEqual(checkPageTypes(new Map([['title', undefined]]), ['title']).warnings, [], 'no value: nothing to judge');
    assert.deepEqual(checkPageTypes(new Map([['title', null]]), ['title']).warnings, [], 'null is an absent value, as the page\'s normaliser treats it');
});

test('text and numbers: a price as a number, an id as text where a number is declared, an infinite number — each is named with its path', () => {
    assert.deepEqual(typed('freight_id', 7000001), ['freight_id: the page declares text, this is a number']);
    assert.deepEqual(typed('freight_id', '7000001'), []);
    assert.deepEqual(typed('total_buy_num', '5'), ['total_buy_num: the page declares a number, this is a string']);
    assert.deepEqual(typed('total_buy_num', 5), []);
    assert.deepEqual(typed('total_buy_num', 0), []);
    assert.deepEqual(typed('total_buy_num', Infinity).length, 1);
    assert.deepEqual(typed('delay_rule_switch', 1), ['delay_rule_switch: the page declares true/false, this is a number']);
    assert.deepEqual(typed('delay_rule_switch', false), []);
    assert.deepEqual(typed('title', ['a']), ['title: the page declares text, this is a list']);
    assert.deepEqual(typed('title', { a: 1 }), ['title: the page declares text, this is an object']);
    assert.deepEqual(typed('market_price', true), ['market_price: the page declares text, this is a boolean']);
});

test('pictures are lists of { url }: plain text, a member without a url and a url that is not text are named by index', () => {
    assert.deepEqual(typed('pic', [{ url: 'a' }, { url: 'b', extra: 1 }]), []);
    assert.deepEqual(typed('pic', []), []);
    assert.deepEqual(typed('pic', ['tos-cn-i-test/a']), ['pic[0]: the page declares an object, this is a string']);
    assert.deepEqual(typed('pic', [{ url: 'a' }, {}]), ['pic[1].url: the page declares it, and it is missing']);
    assert.deepEqual(typed('long_pic', [{ url: null }]), ['long_pic[0].url: the page declares it, and it is null']);
    assert.deepEqual(typed('white_background_pic', [{ url: 5 }]), ['white_background_pic[0].url: the page declares text, this is a number']);
    assert.deepEqual(typed('main_image_three_to_four', 'x'), ['main_image_three_to_four: the page declares a list, this is a string']);
});

test('SKU rows: the members an operator sets are typed (price text, stock a number, ids text), an unlisted member is left alone, null is absent', () => {
    const row = (over) => [{ id: 'a', price: '1.00', stock: 3, spec_detail_ids: ['1'], ...over }];
    assert.deepEqual(typed('sku_detail', row({})), []);
    assert.deepEqual(typed('sku_detail', row({ price: 1 })), ['sku_detail[0].price: the page declares text, this is a number']);
    assert.deepEqual(typed('sku_detail', row({ stock: '3' })), ['sku_detail[0].stock: the page declares a number, this is a string']);
    assert.deepEqual(typed('sku_detail', row({ spec_detail_ids: [1] })), ['sku_detail[0].spec_detail_ids[0]: the page declares text, this is a number']);
    assert.deepEqual(typed('sku_detail', row({ sku_pic: 'x' })), ['sku_detail[0].sku_pic: the page declares a list, this is a string']);
    assert.deepEqual(typed('sku_detail', row({ weight: { info_value: '1' } })), ['sku_detail[0].weight.info_unit: the page declares it, and it is missing']);
    assert.deepEqual(typed('sku_detail', row({ price: null, code: null })), [], 'null is absent for an optional member');
    assert.deepEqual(typed('sku_detail', row({ internal: 5, made_up: {} })), [], 'members the declaration here does not list are not judged');
    assert.deepEqual(typed('sku_detail', [{ price: 1 }, { stock: 'x' }]).length, 2);
    assert.deepEqual(typed('sku_detail', 'x'), ['sku_detail: the page declares a list, this is a string']);
    assert.deepEqual(typed('spec_detail', [{ id: '1', name: '颜色', spec_values: [{ id: '2', name: '红' }] }]), []);
    assert.deepEqual(typed('spec_detail', [{ id: '1', spec_values: [] }]), ['spec_detail[0].name: the page declares it, and it is missing']);
    assert.deepEqual(typed('spec_detail', [{ id: '1', name: 'n', spec_values: [{ name: 'x' }] }]), ['spec_detail[0].spec_values[0].id: the page declares it, and it is missing']);
});

test('the category path has nine required members, numbers for the ids and text for the names; enumerations name what the page allows', () => {
    const cat = { first_cid: 1, second_cid: 2, third_cid: 3, fourth_cid: 0, first_cname: 'a', second_cname: 'b', third_cname: 'c', fourth_cname: '', category_leaf_id: 3 };
    assert.deepEqual(typed('goods_category', cat), []);
    assert.deepEqual(typed('goods_category', { ...cat, category_leaf_id: '3' }), ['goods_category.category_leaf_id: the page declares a number, this is a string']);
    const { fourth_cid: _drop, ...short } = cat;
    assert.deepEqual(typed('goods_category', short), ['goods_category.fourth_cid: the page declares it, and it is missing']);
    assert.deepEqual(typed('goods_category', { ...cat, fourth_cname: null }), ['goods_category.fourth_cname: the page declares it, and it is null']);
    assert.deepEqual(typed('goods_category', 'x'), ['goods_category: the page declares an object, this is a string']);
    assert.deepEqual(typed('presell_type', '2'), []);
    assert.deepEqual(typed('presell_type', '5'), ['presell_type: the page declares one of "0", "1", "2", "3", "4", this is "5"']);
    assert.deepEqual(typed('presell_type', 2).length, 1, 'the number 2 is not the text "2"');
    assert.deepEqual(typed('product_type', '6'), []);
    assert.deepEqual(typed('product_type', '1').length, 1);
    assert.deepEqual(typed('auction_type', '667'), []);
    assert.deepEqual(typed('auction_type', 667).length, 1);
});

test('records: category properties are lists per property id, service options carry selected true/false; whatever a qualification holds is not judged', () => {
    assert.deepEqual(typed('category_properties', { 1234: [{ value_id: '1', value_name: '红色' }], 5678: [] }), []);
    assert.deepEqual(typed('category_properties', { 1234: { value_id: '1' } }), ['category_properties.1234: the page declares a list, this is an object']);
    assert.deepEqual(typed('category_properties', { 1234: [{ value_id: 5, value_name: 'x' }] }), ['category_properties.1234[0].value_id: the page declares text, this is a number']);
    assert.deepEqual(typed('category_properties', { 1234: [{ value_id: '1' }] }), ['category_properties.1234[0].value_name: the page declares it, and it is missing']);
    assert.deepEqual(typed('category_properties', []), ['category_properties: the page declares an object of members, this is a list']);
    assert.deepEqual(typed('privilege_service', { a: { selected: true, option_id: '1' }, b: { selected: false } }), []);
    assert.deepEqual(typed('after_sale', { a: { selected: 'yes' } }), ['after_sale.a.selected: the page declares true/false, this is a string']);
    assert.deepEqual(typed('after_sale', { a: {} }), ['after_sale.a.selected: the page declares it, and it is missing']);
    assert.deepEqual(typed('qualification', { anything: [1, { a: null }], other: 'x' }), []);
    assert.deepEqual(typed('shop_category', [[1, 2], [3]]), []);
    assert.deepEqual(typed('shop_category', [['1']]), ['shop_category[0][0]: the page declares a number, this is a string']);
});

// ---------------------------------------------------------------------------------------------------------------------------------
// Second round of tests, written from what an automated mutation check of the first round left alive: boundaries, messages and branches nobody asserted.

test('rules: precision 1 is one decimal place (only a limit below 1 means whole numbers); an open interval says so in its words; a Han character is ONE in a rule that is not chinese_word', () => {
    assert.equal(verdict(rule('precision', 1), '1.5'), 'ok');
    assert.equal(verdict(rule('precision', 1), '1.55'), 'violated');
    assert.equal(verdict(rule('precision', 1), '5'), 'ok');
    assert.equal(verdict(rule('precision', 0.5), '5'), 'ok', 'a limit below 1 is a whole number');
    assert.equal(verdict(rule('precision', 0.5), '5.5'), 'violated');
    assert.match(evaluateRule(rule('precision', 0.5), '5.5').message, /must be a whole number/);
    assert.match(evaluateRule(rule('precision', 1), '1.55').message, /at most 1 decimal places/);
    assert.match(evaluateRule(rule('min', 10, { open_interval: true }), 10).message, /must not be at or below 10/);
    assert.match(evaluateRule(rule('max', 10, { open_interval: true }), 10).message, /must not be at or above 10/);
    assert.match(evaluateRule(rule('min', 10, { open_interval: false }), 9).message, /^must not be below 10$/);
    assert.match(evaluateRule(rule('max', 10, { open_interval: 'true' }), 11).message, /^must not be above 10$/, 'only true is an open interval');
    assert.equal(verdict(rule('min', 10, { open_interval: 'true' }), 10), 'ok', 'a text "true" is not the page\'s flag');
    assert.equal(verdict(rule('min_length', 5), '测测测'), 'violated', 'three characters, however wide');
    assert.equal(verdict(rule('max_length', 4), '测测测'), 'ok', 'three characters: within 4');
    assert.match(evaluateRule(rule('max_length', 4), '测测测测测').message, /^at most 4 characters$/);
    assert.match(evaluateRule(rule('max_length', 4, { chinese_word: true }), '测测测').message, /at most 4 characters \(a Han character counts as two\)/);
    assert.match(evaluateRule(rule('min_length', 5), '测').message, /^at least 5 characters$/);
    assert.match(evaluateRule(rule('min_length', 5, { chinese_word: true }), '测').message, /at least 5 characters \(a Han character counts as two\)/);
    // the length of an item that is exactly the limit
    assert.equal(verdict(rule('array_item_value_max_length', 4, { chinese_word: true }), ['测测']), 'ok');
    assert.equal(verdict(rule('array_item_value_max_length', 4, { chinese_word: true }), ['测测a']), 'violated');
    assert.equal(verdict(rule('array_item_value_max_length', 3), ['abc']), 'ok');
    assert.match(evaluateRule({ type: 'made_up', value: 1 }, 5).why, /^a rule type the page does not evaluate either$/);
});

test('page rules that are not there: a node whose items are nested deeper than six levels is not looked into; a map of children gets its start values down to six levels only', () => {
    const chain = (depth, leaf) => {
        let node = leaf;
        for (let d = depth; d >= 1; d -= 1) node = { id: `k${d}`, label: `L${d}`, items: [node] };
        return node;
    };
    // the topmost node is depth 0; its items are depth 1 … a node at depth 6 is judged, one at depth 7 is not
    const bad = (depth) => parseSchema({ code: 0, data: { model: { top: { label: 'T', items: [chain(depth - 1, { id: 'deep', required: 'yes' })].map((x) => x) } } } }, 'form');
    const at6 = () => bad(6);
    expectMismatch(at6, /"required" is a string, not true\/false/);
    assert.doesNotThrow(() => bad(7), 'the seventh level below the top is not checked');
    // effective values: the chain fills a map only down to depth 6
    const leafAt = (depth) => {
        let node = { id: `k${depth}`, value: 'leaf' };
        for (let d = depth - 1; d >= 1; d -= 1) node = { id: `k${d}`, items: [node] };
        return node;
    };
    const value = (depth) => effectiveValue({ items: [leafAt(depth)] });
    assert.deepEqual(value(1), { k1: 'leaf' });
    assert.notEqual(value(6), undefined, 'a leaf six levels down is reached');
    assert.equal(value(7), undefined, 'one more level is not');
});

test('helpers at their edges: a long value is cut only past 60 characters, a value that JSON cannot show still shows, a number nested 60 levels deep is found and one nested 61 is reported as too deep', () => {
    assert.equal(shortValue('a'.repeat(58)), `"${'a'.repeat(58)}"`, 'exactly 60 characters with the quotes: not cut');
    assert.match(shortValue('a'.repeat(59)), /…\(61 chars\)$/);
    assert.equal(shortValue(() => 1), String(() => 1));
    assert.equal(shortValue(undefined), '(none)');
    const nest = (levels, leaf) => {
        const root = {};
        let cur = root;
        for (let i = 0; i < levels; i += 1) { cur.a = {}; cur = cur.a; }
        cur.a = leaf;
        return root;
    };
    assert.deepEqual(findUnsafeNumbers(nest(60, 2 ** 60), 'x'), [`x${'.a'.repeat(61)}`], 'sixty levels of objects: the number at the bottom is found by its path');
    const deeper = findUnsafeNumbers(nest(61, 2 ** 60), 'x');
    assert.equal(deeper.length, 1);
    assert.match(deeper[0], /\(nested too deeply to check\)$/);
    assert.deepEqual(findUnsafeNumbers([[[1]]], 'x'), []);
});

test('namedProduct reads an empty id as "none named" (not as unreadable) and says what an unreadable one was', () => {
    const P = '3000000000000000001';
    const named = (context) => namedProduct(parseSchema({ code: 0, data: { model: { title: { value: 'x' } }, context } }, 'form'));
    for (const empty of ['', null, undefined]) assert.deepEqual(named({ product_id: empty }), { id: null, by: null, conflict: null, unreadable: null }, JSON.stringify(empty));
    assert.equal(named({ product_id: true }).unreadable, 'a boolean');
    assert.equal(named({ product_id: {} }).unreadable, 'an object');
    assert.equal(named({ product_id: [1] }).unreadable, 'a list');
    assert.equal(named({ product_id: 0 }).unreadable, 'a number that cannot be read exactly');
    assert.equal(named({ product_id: -5 }).unreadable, 'a number that cannot be read exactly');
    assert.equal(named({ product_id: 'abc' }).unreadable, 'text that is not an id');
    assert.equal(named({ product_id: P }).unreadable, null);
});

test('applySets: a path that goes through a scalar says so at the step where it meets it', () => {
    const { schema, values } = fresh();
    const { problems, changed } = applySets(schema, values, [setOf('sku_detail[0].price.x', 1), setOf('sku_detail[1].stock.y.z', 2)]);
    assert.deepEqual(changed, []);
    assert.deepEqual(problems, ['"sku_detail[0].price.x": cannot go through text(5)', '"sku_detail[1].stock.y.z": cannot go through number']);
    assert.equal(values.get('sku_detail')[0].price, '10.00', 'nothing was changed');
});

test('checkForm: more than a hundred findings on nodes nobody set are ALL listed (only table cells are cut), and every skipped rule of every node is listed', () => {
    const model = Object.fromEntries(Array.from({ length: 105 }, (_, i) => [`n${i}`, { label: `节点${i}`, value: 'toolong', rules: [{ type: 'max_length', value: 3, message: `太长${i}` }] }]));
    const schema = parseSchema({ code: 0, data: { model } }, 'form');
    const r = checkForm(schema, initialValues(schema), {});
    assert.equal(r.warnings.length, 105);
    assert.equal(r.issues.some((i) => i.node === '(table cells)'), false);
    // the same skipped rule on two nodes is two entries
    const two = parseSchema({ code: 0, data: { model: { a: { value: 'x', rules: [{ type: 'expression', value: '1' }] }, b: { value: 'x', rules: [{ type: 'expression', value: '1' }] } } } }, 'form');
    assert.deepEqual(checkForm(two, initialValues(two), {}).skipped.map((k) => k.node), ['a', 'b']);
});

test('checkForm: a column that is not a usable column is ignored, a label only shows when there is one, and only required: true makes a column required', () => {
    const cols = [
        { label: '没有键', rules: [{ type: 'max', value: 1, message: 'm' }], required: true },
        { key: 'a', label: '', required: true },
        { key: 'b', label: '二', required: 'yes' },
        { key: 'c', label: '三', required: true },
        { key: 'd', rules: [{ type: 'max', value: 1, message: '太大' }] },
    ];
    const schema = table(cols, [{ a: '', b: '', c: '', d: 5 }]);
    const r = checkForm(schema, initialValues(schema), { changed: ['t'] });
    assert.deepEqual(r.blockers, ['t[0].a: required, but it is empty', 't[0].c (三): required, but it is empty', 't[0].d: rule max — 太大']);
    assert.equal(r.checked, 3);
    // a node with an empty label has no label in its messages either
    const node = parseSchema({ code: 0, data: { model: { x: { label: '', required: true, value: null }, y: { required: true, value: null } } } }, 'form');
    assert.deepEqual(checkForm(node, initialValues(node), {}).blockers, ['x: required, but it is empty', 'y: required, but it is empty']);
});

test('title_struct is the only node whose list goes back in the order of its items; a value that is not a list of { id } is sent as it is', () => {
    const items = [{ id: 'm' }, { id: 'p' }];
    const ts = { value: [], items };
    assert.equal(submitNodeValue(ts, 'title_struct', null), null);
    assert.deepEqual(submitNodeValue(ts, 'title_struct', {}), {});
    assert.deepEqual(submitNodeValue(ts, 'title_struct', 'x'), 'x');
    assert.deepEqual(submitNodeValue({ value: [] }, 'title_struct', [{ id: 'p' }, { id: 'm' }]), [{ id: 'p' }, { id: 'm' }], 'no items: as it is');
    const noIds = [{ x: 1 }, { id: 5 }];
    assert.deepEqual(submitNodeValue(ts, 'title_struct', noIds), noIds);
    assert.deepEqual(submitNodeValue(ts, 'title_struct', [{ id: 'p', v: 1 }, { id: 'm', v: 2 }]), [{ id: 'm', v: 2 }, { id: 'p', v: 1 }], 'reordered to the items');
    // any other node keeps its order, even when it has the same shape
    assert.deepEqual(submitNodeValue(ts, 'other_struct', [{ id: 'p', v: 1 }, { id: 'm', v: 2 }]), [{ id: 'p', v: 1 }, { id: 'm', v: 2 }]);
    // hidden columns: a table keeps the order of its rows and only loses the members of the hidden columns
    const withHidden = { columns: [{ key: 'a' }, { key: 'h', available: false }] };
    assert.deepEqual(submitNodeValue(withHidden, 'sku_detail', [{ a: 1, h: 2 }, null, 'x']), [{ a: 1 }, null, 'x']);
    assert.deepEqual(submitNodeValue({ columns: [{ key: 'a' }] }, 'sku_detail', [{ a: 1, h: 2 }]), [{ a: 1, h: 2 }], 'no hidden column: nothing is dropped');
});

test('the action index counts only js_handler and js_condition as changing a node: a refetch (or anything else) that names a target changes nothing', () => {
    const schema = parseSchema({ code: 0, data: { model: { a: { value: 1 } }, actions: [
        { id: 'r', type: 'refetch', content: { dependencies: ['$model.a'], target: '$model.z' } },
        { id: 'x', type: 'other', content: { dependencies: ['$model.a'], target: '$model.y', conditions: [{ target: '$model.w' }] } },
        { id: 'h', type: 'js_handler', content: { dependencies: ['$model.a'], target: '$model.h1' } },
        { id: 'c', type: 'js_condition', content: { dependencies: ['$model.a'], target: '$model.ignored', conditions: [{ target: '$model.c1' }] } },
    ] } }, 'form');
    const index = actionIndex(schema);
    assert.deepEqual([...index.targets.keys()].sort(), ['c1', 'h1']);
});

test('a place that is not there cannot be masked: a list index at the end of the list, a negative or a fractional one changes nothing in the digest — and nothing is appended', () => {
    const { schema, values } = fresh();
    const plain = buildWatch(schema, values, [], {}).watched['node:sku_detail'];
    for (const segments of [['sku_detail', 2, 'x'], ['sku_detail', 7, 'x'], ['sku_detail', -1, 'x'], ['sku_detail', 'abc', 'x'], ['sku_detail', '1.5', 'x'], ['sku_detail', 0, 'nomember'], ['sku_detail', 0, 'price', 'deeper']]) {
        const watched = buildWatch(schema, values, [{ path: segments.join('.'), segments, value: 1 }], {}).watched['node:sku_detail'];
        assert.equal(watched, plain, JSON.stringify(segments));
    }
    // a place that IS there is masked: the digest differs from the plain one, and two different values there give the same digest
    const masked = (v) => { const copy = initialValues(schema); copy.get('sku_detail')[0].price = v; return buildWatch(schema, copy, [setOf('sku_detail[0].price', v)], {}).watched['node:sku_detail']; };
    assert.notEqual(masked('1.00'), plain);
    assert.equal(masked('1.00'), masked('2.00'));
});

test('exactBody: a shop id that is not text hides nothing, arrays are walked (a session token or a shop id inside a list is hidden), and a non-text member of request_extra is kept', () => {
    const body = { session: { list: ['tok-1', ['tok-2']] }, context: { feature: { ids: [`x${SHOP}`, { y: `${SHOP}z` }] } }, request_extra: { k: 'value', n: 5, o: { deep: 'v' } }, schema: { model: { session: { value: { a: ['s1', 's2'], n: 1 } } } } };
    const shown = exactBody(body, { shopId: SHOP });
    assert.deepEqual(shown.session, { list: ['<text: 5 chars>', ['<text: 5 chars>']] });
    assert.deepEqual(shown.context.feature.ids, ['x<shop id>', { y: '<shop id>z' }]);
    assert.deepEqual(shown.request_extra, { k: '<signature: 5 chars>', n: 5, o: { deep: 'v' } });
    assert.deepEqual(shown.schema.model.session, { value: { a: ['<text: 2 chars>', '<text: 2 chars>'], n: 1 } });
    // a shop id that is a number is not a shop id in this project (ids are text): nothing is hidden for it
    assert.equal(exactBody({ a: `x${SHOP}` }, { shopId: Number(SHOP) }).a, `x${SHOP}`);
    assert.equal(exactBody({ a: 'x123456' }, { shopId: 123456 }).a, 'x123456');
});

test('exactBody hides the shop id wherever it stands: in a text, in a key, and as a NUMBER of its own (a served value or a context member equal to the shop id)', () => {
    // the suite's SHOP is above 2^53 and cannot be a JSON number; a shop id a number can carry stands in for the real thing
    const shop = '123456789';
    const body = {
        schema: { model: { shop_ref: { value: 123456789 }, refs: { value: [123456789, 5, { id: 123456789 }] }, other: { value: 123456790 } }, context: { shop_id: 123456789, n: 12345678 } },
        context: { feature: { session_publish_id: `${shop}179000000000042` }, shop_id: 123456789 },
        session: { owner: 123456789, token: 'session-token-made-up' },
        request_extra: { k: 'value', n: 123456789, o: { deep: 123456789 } },
        [`k${shop}`]: 7,
    };
    const shown = exactBody(body, { shopId: shop });
    assert.equal(shown.schema.model.shop_ref.value, '<shop id>', 'a number equal to the shop id');
    assert.deepEqual(shown.schema.model.refs.value, ['<shop id>', 5, { id: '<shop id>' }], 'inside a list and inside an object in a list');
    assert.equal(shown.schema.context.shop_id, '<shop id>');
    assert.equal(shown.context.shop_id, '<shop id>');
    assert.equal(shown.session.owner, '<shop id>', 'a number in the session too');
    assert.deepEqual(shown.request_extra, { k: '<signature: 5 chars>', n: '<shop id>', o: { deep: '<shop id>' } });
    assert.equal(shown.context.feature.session_publish_id, '<shop id>179000000000042', 'the text form is hidden as before');
    assert.equal(shown['k<shop id>'], 7, 'and so is a key');
    assert.equal(shown.schema.model.other.value, 123456790, 'another number is left as it is, one digit off or shorter');
    assert.equal(shown.schema.context.n, 12345678);
    assert.doesNotMatch(JSON.stringify(shown), /123456789/, 'the shop id is nowhere in what is printed');
    // no shop id known, or one that is not a long digit run: nothing is hidden for it
    assert.equal(exactBody(body).schema.model.shop_ref.value, 123456789);
    assert.equal(exactBody(body, { shopId: '12' }).schema.model.shop_ref.value, 123456789);
    assert.equal(exactBody({ a: 12 }, { shopId: '12' }).a, 12, 'a shop id shorter than six digits hides nothing (it would hide ordinary numbers)');
    // the body itself is not changed
    assert.equal(body.schema.model.shop_ref.value, 123456789);
});

test('request_extra: a key of 64 characters is usable and one of 65 is not; an unsigned value with no round count is refused', () => {
    const global = (key) => ({ edit_sign_info: { p_id: 'a2', p_key: Buffer.from(key).toString('base64').split('').reverse().join('') } });
    assert.equal(requestExtra({ shopId: SHOP, global: global('k'.repeat(64)) }).key, 'k'.repeat(64));
    assert.throws(() => requestExtra({ shopId: SHOP, global: global('k'.repeat(65)) }), (err) => err instanceof SignatureError && /not usable/.test(err.message));
    assert.throws(() => unsign('abcde0fghij'), (err) => err instanceof SignatureError && /no round count at index 5/.test(err.message));
    assert.throws(() => unsign('abcdexfghij'), (err) => err instanceof SignatureError);
    assert.deepEqual(unsign(independent({ shopId: SHOP, salt: 'a2', rounds: 2 })), { rounds: 2, plain: `${SHOP}a2` });
});

test('the agreement and the values it carries: exact limits — 200 values, a 1 MB file, a path of 200 characters and eight levels — and a value nested as deep as it may be', () => {
    // 200 entries are fine, 201 are not
    const entries = (n) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`n${i}`, i]));
    assert.equal(readCreateSpec(tmp('e200.json', { set: entries(200) })).sets.length, 200);
    expectUsage(() => readCreateSpec(tmp('e201.json', { set: entries(201) })), /agreement "set" has 201 entries; at most 200/);
    // the size of the file: exactly 1 000 000 bytes is fine
    const padded = (bytes) => `{"note":"x"}${' '.repeat(bytes - '{"note":"x"}'.length)}`;
    assert.equal(readCreateSpec(tmp('1mb.json', padded(1_000_000))).note, 'x');
    expectUsage(() => readCreateSpec(tmp('1mb1.json', padded(1_000_001))), /not a regular file of at most 1 MB/);
    // a path: 200 characters is fine (up to the depth limit), 201 is not; eight levels are fine, nine are not
    assert.deepEqual(parsePath('a'.repeat(200)), ['a'.repeat(200)]);
    assert.equal(parsePath('a.b.c.d.e.f.g.h').length, 8);
    expectUsage(() => parsePath('a.b.c.d.e.f.g.h.i'), /deeper than 8 levels/);
    // the messages name the step that went wrong
    expectUsage(() => parsePath('[0]'), /it must start with a node id/);
    expectUsage(() => parsePath('[0].a'), /it must start with a node id/);
    expectUsage(() => parsePath('a]b'), /an unmatched \]/);
    expectUsage(() => parsePath('a['), /a bracket must hold a whole number/);
    // an infinite number is not a number the platform can be given
    expectUsage(() => parseSetFlag('a=1e999'), /--set "a": a number that is not finite/);
    expectUsage(() => parseSetFlag('a=[1,-1e999]'), /a number that is not finite/);
    // depth: forty levels of arrays are fine, forty-one are not — in a flag and in a file, each with its own words
    const nest = (n) => `${'['.repeat(n)}1${']'.repeat(n)}`;
    assert.doesNotThrow(() => parseSetFlag(`a=${nest(40)}`));
    expectUsage(() => parseSetFlag(`a=${nest(41)}`), /the value is nested more deeply than a form value can be, so it cannot be checked for repeated keys/);
    expectUsage(() => readCreateSpec(tmp('deep.json', `{"set":{"a":${nest(45)}}}`)), /is nested more deeply than an agreement can be, so it cannot be checked for repeated keys/);
    assert.doesNotThrow(() => assertExactNumbers(JSON.parse(nest(40)), 'x'));
    expectUsage(() => assertExactNumbers(JSON.parse(nest(41)), 'x'), /nested more deeply/);
});

test('the page\'s declared types name what a value is when it is not what the page declares: null, missing, a list, an object, a text, a number', () => {
    assert.deepEqual(PAGE_TYPES.title(undefined, 't'), ['t: the page declares text, this is missing']);
    assert.deepEqual(PAGE_TYPES.title(null, 't'), ['t: the page declares text, this is null']);
    assert.deepEqual(PAGE_TYPES.title([], 't'), ['t: the page declares text, this is a list']);
    assert.deepEqual(PAGE_TYPES.title({}, 't'), ['t: the page declares text, this is an object']);
    assert.deepEqual(PAGE_TYPES.title(5, 't'), ['t: the page declares text, this is a number']);
    assert.deepEqual(PAGE_TYPES.is_evaluate_opened('x', 't'), ['t: the page declares true/false, this is a string']);
    assert.deepEqual(PAGE_TYPES.pic([null, 5], 'pic'), ['pic[0]: the page declares an object, this is null', 'pic[1]: the page declares an object, this is a number']);
    assert.deepEqual(PAGE_TYPES.pic(undefined, 'pic'), ['pic: the page declares a list, this is missing']);
});

test('a required node that is empty is one finding, the required rule\'s: the array_min_length rule of the same node does not report the same emptiness a second time', () => {
    const { schema } = fresh();
    const values = initialValues(schema);
    values.set('pic', []);
    const r = checkForm(schema, values, { changed: ['pic'] });
    assert.deepEqual(r.issues.filter((i) => i.node === 'pic').map((i) => [i.kind, i.rule]), [['required', null]]);
    // the same node not required: the rule reports it (the page's own reading: an empty value fails array_min_length)
    const loose = parseSchema({ code: 0, data: { model: { pic: { label: '商品主图', required: false, value: [], rules: [{ type: 'array_min_length', value: 1, message: '至少一张主图' }] } } } }, 'form');
    const l = checkForm(loose, initialValues(loose), { changed: ['pic'] });
    assert.deepEqual(l.issues.map((i) => [i.kind, i.rule]), [['rule', 'array_min_length']]);
});

// ---------------------------------------------------------------------------------------------------------------------------------
// Third round: what the targeted mutation check of the second round left alive.

test('a non-object at the depth limit is not "nested too deeply"; a hundred and one required-empty warnings are all listed unless they are table cells; a required column with an array rule reports its emptiness once', () => {
    const nest = (levels, leaf) => {
        const root = {};
        let cur = root;
        for (let i = 0; i < levels - 1; i += 1) { cur.a = {}; cur = cur.a; }
        cur.a = leaf;
        return root;
    };
    // sixty objects, a leaf at depth 61: text, null and a small number are simply values
    for (const leaf of ['x', null, 5, true]) assert.deepEqual(findUnsafeNumbers(nest(61, leaf), 'x'), [], JSON.stringify(leaf));
    // acted-on required nodes are warnings, not blockers, and every one is listed (only table cells are cut at a hundred)
    const model = Object.fromEntries(Array.from({ length: 105 }, (_, i) => [`n${i}`, { label: `节点${i}`, required: true, value: null }]));
    const actions = [{ id: 'a', type: 'js_handler', content: { dependencies: ['$model.src'], target: '$model.n0', fulfill: { value: 1 } } }, ...Array.from({ length: 104 }, (_, i) => ({ id: `a${i + 1}`, type: 'js_handler', content: { dependencies: ['$model.src'], target: `$model.n${i + 1}`, fulfill: { value: 1 } } }))];
    const schema = parseSchema({ code: 0, data: { model: { ...model, src: { value: 1 } }, actions } }, 'form');
    const r = checkForm(schema, initialValues(schema), {});
    assert.deepEqual(r.blockers, []);
    assert.equal(r.warnings.length, 105);
    assert.equal(r.issues.some((i) => i.node === '(table cells)'), false);
    // required cells nobody set: the first hundred are listed, then counted
    const rows = Array.from({ length: 150 }, () => ({ price: '', stock: 1 }));
    const cells = table([{ key: 'price', label: '价格', required: true }], rows);
    const c = checkForm(cells, initialValues(cells), {});
    assert.equal(c.issues.length, 101);
    assert.match(c.warnings.at(-1), /^… and 50 more finding\(s\) on table cells nobody set/);
    // a required column with an array rule: an empty list is the required flag's to report, the array rule stays quiet (the page's own quirk)
    const lists = table([{ key: 'imgs', label: '图', required: true, rules: [{ type: 'array_min_length', value: 1, message: '至少一张' }] }], [{ imgs: [] }]);
    assert.deepEqual(checkForm(lists, initialValues(lists), { changed: ['t'] }).issues.map((i) => [i.kind, i.rule]), [['required', null]]);
    const optional = table([{ key: 'imgs', label: '图', rules: [{ type: 'array_min_length', value: 1, message: '至少一张' }] }], [{ imgs: [] }]);
    assert.deepEqual(checkForm(optional, initialValues(optional), { changed: ['t'] }).issues.map((i) => [i.kind, i.rule]), [['rule', 'array_min_length']]);
});

test('watch masks only places that exist — a list index at the end, past the end, negative or fractional as the LAST step changes nothing and appends nothing', () => {
    const { schema, values } = fresh();
    const plain = buildWatch(schema, values, [], {}).watched['node:sku_detail'];
    for (const last of [2, 3, 7, -1, 'abc', '1.5', '2']) {
        const segments = ['sku_detail', last];
        assert.equal(buildWatch(schema, values, [{ path: `sku_detail[${last}]`, segments, value: 1 }], {}).watched['node:sku_detail'], plain, JSON.stringify(last));
    }
    const first = buildWatch(schema, values, [{ path: 'sku_detail[0]', segments: ['sku_detail', 0], value: 1 }], {}).watched['node:sku_detail'];
    const second = buildWatch(schema, values, [{ path: 'sku_detail[1]', segments: ['sku_detail', 1], value: 1 }], {}).watched['node:sku_detail'];
    assert.notEqual(first, plain);
    assert.notEqual(second, plain);
    assert.notEqual(first, second, 'the row that is masked is the row that was set');
    assert.equal(buildWatch(schema, values, [{ path: 'sku_detail[1]', segments: ['sku_detail', '1'], value: 1 }], {}).watched['node:sku_detail'], second, 'a bracket index given as text is the same row');
});

test('a signature value with one round decodes, and its round count is the character at index 5', () => {
    assert.deepEqual(unsign(independent({ shopId: SHOP, salt: '', rounds: 1 })), { rounds: 1, plain: SHOP });
    assert.deepEqual(unsign(independent({ shopId: SHOP, salt: 'a4', rounds: 4 })), { rounds: 4, plain: `${SHOP}a4` });
});
