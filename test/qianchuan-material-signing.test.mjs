import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SHAPE_KEYS, buildCall, getParts, postParts, qcAuthHeaders, randomKey, shapeOf } from '../src/commands/qianchuan/material-write-common.mjs';
import { assertSigned } from './qianchuan-material-helpers.mjs';

// The request layer's per-request signature (qc-date, qc-key, qc-auth) that every 素材 / 标签 write carries, and the request a write is built as. The formula is the page's
// (validatorFeMiddleware): md5-hex( upper-case( key X&Y "<data>M#N<METHOD>M#N<path>M#N<date>" X&Y key ) ), data = the POST's body text, or a GET's query object as JSON with
// every double quote removed. The vectors below are computed from made-up inputs (a path, a body, a date and a key that no real request had).

const ACCOUNT = { aavid: '9300000000000001', gfversion: '1.0.0.1' };

test('known answers: a POST signs its body text as it is sent; a GET signs its query object as JSON with every double quote removed', () => {
    assert.deepEqual(qcAuthHeaders({
        method: 'POST', path: '/ad/api/tool/v1/tag-library/create-material-tags', data: '{"tagName":"测试","aavid":"9300000000000001"}', now: 1790000000000, key: 'abcd1234',
    }), { 'qc-date': '1790000000000', 'qc-key': 'abcd1234', 'qc-auth': 'eaffdff582b201fa0e14e8301174cf86' });
    assert.deepEqual(qcAuthHeaders({
        method: 'GET', path: '/ad/api/creation/material/unbind-video', data: '{video_id_list:v1,v2,aavid:9300000000000001,gfversion:1.0.0.1}', now: 1790000000001, key: 'wxyz0987',
    }), { 'qc-date': '1790000000001', 'qc-key': 'wxyz0987', 'qc-auth': 'b48a6d2a5f18c4637b6eadd1d4ae21d4' });
    assert.equal(qcAuthHeaders({ method: 'get', path: '/x/y', data: '{}', now: 1, key: '00000000' })['qc-auth'], 'ddbc1d51e6d265028b84d02e9c5a3310', 'the method is upper-cased in the text (and the whole text is)');
});

test('buildCall (GET): the signature covers the query in the order it is sent — the page\'s params, then aavid, then gfversion — with the quotes removed; no content type; no body', () => {
    const parts = getParts(ACCOUNT, '/ad/api/creation/material/unbind-video', { video_id_list: 'v1,v2' });
    assert.deepEqual(Object.keys(parts.query), ['video_id_list', 'aavid', 'gfversion']);
    const req = buildCall(parts, { now: 1790000000001, key: 'wxyz0987' });
    assert.equal(req.method, 'GET');
    assert.equal(req.body, null);
    assert.deepEqual(req.headers, [['qc-date', '1790000000001'], ['qc-key', 'wxyz0987'], ['qc-auth', 'b48a6d2a5f18c4637b6eadd1d4ae21d4']]);
    assert.equal(new URL(req.url).search, `?video_id_list=v1%2Cv2&aavid=${ACCOUNT.aavid}&gfversion=${ACCOUNT.gfversion}`);
    // no gfversion (the page had none to add): it is neither in the URL nor in the signed object
    const bare = buildCall(getParts({ aavid: ACCOUNT.aavid, gfversion: null }, '/a/b', { k: 'v' }), { now: 5, key: 'aaaaaaaa' });
    assert.equal(new URL(bare.url).search, `?k=v&aavid=${ACCOUNT.aavid}`);
    assert.equal(bare.headers[2][1], qcAuthHeaders({ method: 'GET', path: '/a/b', data: `{k:v,aavid:${ACCOUNT.aavid}}`, now: 5, key: 'aaaaaaaa' })['qc-auth']);
    // a double quote inside a value: JSON escapes it (\") and the page then removes every double quote of the text, so the backslash stays
    const quoted = buildCall(getParts(ACCOUNT, '/a/b', { k: 'a"b' }), { now: 5, key: 'aaaaaaaa' });
    assert.equal(quoted.headers[2][1], qcAuthHeaders({ method: 'GET', path: '/a/b', data: `{k:a\\b,aavid:${ACCOUNT.aavid},gfversion:${ACCOUNT.gfversion}}`, now: 5, key: 'aaaaaaaa' })['qc-auth']);
});

test('buildCall (POST): Content-Type first, then the three signature headers; the signed text is the very string that is sent as the body; aavid is the last key of the body and in the query', () => {
    const parts = postParts(ACCOUNT, '/ad/api/tool/v1/tag-library/create-material-tags', { tagName: '测试' });
    assert.deepEqual(Object.keys(parts.body), ['tagName', 'aavid']);
    assert.deepEqual(parts.query, { aavid: ACCOUNT.aavid, gfversion: ACCOUNT.gfversion });
    const req = buildCall(parts, { now: 1790000000000, key: 'abcd1234' });
    assert.equal(req.method, 'POST');
    assert.equal(req.body, '{"tagName":"测试","aavid":"9300000000000001"}');
    assert.equal(req.bodyType, 'json');
    assert.deepEqual(req.headers, [['Content-Type', 'application/json'], ['qc-date', '1790000000000'], ['qc-key', 'abcd1234'], ['qc-auth', 'eaffdff582b201fa0e14e8301174cf86']]);
    assert.equal(new URL(req.url).search, `?aavid=${ACCOUNT.aavid}&gfversion=${ACCOUNT.gfversion}`, 'a POST\'s query is not part of what is signed');
    // the same parts built twice differ only in the date and the key (and what depends on them), never in the body
    const a = buildCall(parts);
    const b = buildCall(parts);
    assert.equal(a.body, b.body);
    assertSigned(assert, { method: a.method, url: a.url, headers: a.headers, body: a.body });
    const g = buildCall(getParts(ACCOUNT, '/ad/api/creation/material/unbind-image', { image_id_list: 'tos/a' }));
    assertSigned(assert, { method: g.method, url: g.url, headers: g.headers, body: g.body });
});

test('the inputs are checked: a path with a query, a key of another shape, a date that is not a whole number, a method with no rule are refused (nothing is built)', () => {
    const ok = { method: 'POST', path: '/a/b', data: '{}', now: 1, key: 'abcdefgh' };
    for (const bad of [{ path: '/a/b?x=1' }, { path: '' }, { path: undefined }, { key: 'ABCDEFGH' }, { key: 'abc' }, { key: 'abcdefghi' }, { key: 'abcdefg-' }, { now: 1.5 }, { now: -1 }, { now: '5' }, { now: 2 ** 60 },
        { data: undefined }, { data: {} }, { method: '' }, { method: undefined }]) {
        assert.throws(() => qcAuthHeaders({ ...ok, ...bad }), TypeError, JSON.stringify(bad));
    }
    assert.throws(() => buildCall({ method: 'PUT', path: '/a/b', query: {}, body: {} }), /no signature rule for PUT/);
    assert.throws(() => buildCall({ method: 'DELETE', path: '/a/b', query: {} }), /no signature rule/);
    assert.throws(() => buildCall({ method: undefined, path: '/a/b' }), TypeError);
});

test('randomKey: 8 characters of 0-9a-z as the page draws them (Math.random().toString(36).substr(2, 8)); a short draw is padded, and the default is drawn fresh', () => {
    assert.equal(randomKey(() => 0.5), 'iiiiiiii', 'toString(36) of 0.5 is "0.i": the draw is one character short of eight, so it is padded with further draws');
    assert.match(randomKey(() => 0.123456789012345), /^[0-9a-z]{8}$/);
    assert.equal(randomKey(() => 0.123456789012345), (0.123456789012345).toString(36).slice(2, 10));
    const seen = new Set(Array.from({ length: 50 }, () => randomKey()));
    for (const k of seen) assert.match(k, /^[0-9a-z]{8}$/);
    assert.ok(seen.size > 40, 'drawn fresh each time');
});

test('shapeOf: the structure of an answer — the key names the code expects, types, list lengths — and never a value; every other key (an id, a uri, a tag name, a field nobody expected) is hidden as <key>; the depth and the breadth are bounded', () => {
    assert.deepEqual(shapeOf({ status_code: 0, message: 'success', data: { failList: [], successList: ['v0abc'], hasMore: true, total: 0.5, reason: null } }), {
        status_code: 'int', message: 'text(7)', data: { failList: 'list(0)', successList: { list: 1, of: 'text(5)' }, hasMore: 'boolean', total: 'number', reason: 'null' },
    });
    assert.deepEqual(shapeOf({ failUris: { 'tos-cn-i-test/abc': '正在使用', '1000000000000000201': '' } }), { failUris: { '<key>': 'text(0)' } }, 'a key that is a uri or an id is not shown');
    assert.deepEqual(shapeOf([{ id: 1 }, { id: 2 }, { name: 'x' }]), { list: 3, of: [{ id: 'int' }, { name: 'text(1)' }] }, 'the kinds of the first elements, once each');
    assert.deepEqual(shapeOf([1, 2, 3]), { list: 3, of: 'int' });
    assert.deepEqual(shapeOf({ data: { data: { data: { data: { data: { total: 1 } } } } } }), { data: { data: { data: { data: 'object(1 keys)' } } } }, 'four levels, then only the size');
    assert.equal(shapeOf(Object.fromEntries(Array.from({ length: 15 }, (_, i) => [`k${i}`, i])))['…'], '3 more keys');
    assert.deepEqual(shapeOf('a value'), 'text(7)');
    assert.deepEqual(shapeOf(undefined), 'undefined');
    const secret = { userName: '张三', phone: '13800000000', token: 'abcdef1234567890' };
    assert.doesNotMatch(JSON.stringify(shapeOf(secret)), /张三|13800000000|abcdef|userName|phone|token/, 'no value and no unexpected key name reaches the shape');
    // a key that is not a name of the protocol or of a field the code reads may be DATA, whatever it looks like: an id with no long digit run, a tag name in
    // letters, a word — it would be copied into an acceptance record. Only the names in SHAPE_KEYS are shown.
    for (const key of ['v0d00fg10000cabcdefghijklmnopqrs', 'AbCdEf', 'summer', 'HotSale2026', 'a1b2c3', 'tos-cn-i-test/abc', '1000000000000000201', '测试标签', 'k', 'userName']) {
        const shape = shapeOf({ data: { successUris: { [key]: 'x' } } });
        assert.deepEqual(shape, { data: { successUris: { '<key>': 'text(1)' } } }, key);
        assert.equal(JSON.stringify(shape).includes(JSON.stringify(key)), false, `${key} is not in the shape`);
    }
    for (const key of SHAPE_KEYS) assert.deepEqual(shapeOf({ [key]: 1 }), { [key]: 'int' }, `${key} is a name of the protocol or of a field the code reads`);
    for (const key of ['status_code', 'message', 'data', 'failList', 'successList', 'failUris', 'successUris', 'updateResults', 'statusCode', 'materialId', 'existed']) {
        assert.equal(SHAPE_KEYS.has(key), true, `${key} is a field the page's code reads`);
    }
    // a name that is on the list is a name even next to data keys; the data keys are counted, not named
    assert.deepEqual(shapeOf({ updateResults: [{ materialId: 'm1', statusCode: 0, whyNot: 'x' }] }), { updateResults: { list: 1, of: { materialId: 'text(2)', statusCode: 'int', '<key>': 'text(1)' } } });
    // prototype keys are not names either, and never touch the shape's prototype
    for (const key of ['constructor', '__proto__', 'toString']) {
        const shape = shapeOf(JSON.parse(`{"${key}": {"a": 1}}`));
        assert.deepEqual(Object.keys(shape), ['<key>'], key);
        assert.equal(Object.getPrototypeOf(shape), Object.prototype, `${key}: the shape's prototype is untouched`);
        assert.deepEqual(JSON.parse(JSON.stringify(shape))['<key>'], { '<key>': 'int' }, key);
    }
});
