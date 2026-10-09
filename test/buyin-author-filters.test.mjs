import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as authorFilters from '../src/commands/buyin/author-filters.mjs';
import { COMMON_FAILURES, assertNothingStarted, fakeTransport, flat, keys, p, q, run } from './buyin-w4-harness.mjs';
import { fakeFetch, run as runHttp, sessionAt } from './http-helpers.mjs';

// `buyin author-filters`: the creator pages' filter dictionary. The rank answer has the captured shape (2026-09-28: one group of 23 fields, some with children and
// child_types); the square answer has the shape the quick filter's code reads (bool / ratio / checkbox / cascade / text / agg fields, nested children). Every name and
// value is made up.

const NAME = 'author-filters';
const field = (i, over = {}) => ({ name: `行业${i}`, type: 'cascade', field_name: 'indus_cate', value: String(i), ...over });
const rankAnswer = (header = Array.from({ length: 23 }, (_, i) => field(i + 1))) => ({ code: 0, st: 0, msg: 'success', log_id: 'log-made-up', data: { headers: [{ name: '行业', header }] } });
const squareAnswer = () => ({
    code: 0, st: 0, msg: '', log_id: 'log-made-up',
    data: {
        headers: [
            { name: '主推类目', header: [{ name: '服饰', type: 'cascade', field_name: 'main_cate_new', value: '1', child_types: ['cascade_valid_father'], children: [{ name: '女装', value: '1-1', children: [{ name: '裙装', value: '1-1-1' }] }] }] },
            { name: '粉丝', header: [{ name: '粉丝数', type: 'checkbox', field_name: 'fans_num', tooltip: '近30天', children: [{ name: '1万以下', value: '0-10000' }] }] },
            { name: '更多', header: [{ name: '综合', type: 'agg', field_name: 'agg', children: [{ name: '带货', type: 'bool', field_name: 'has_sale', child_types: ['reset_when_switch'], children: [] }] }] },
        ],
    },
});
const go = (argv, fake, extra) => run(NAME, authorFilters, argv, fake, extra);

test('author-filters: the rank scene asks type 1 and req_scene 8, in that order; the square scene asks type 1 and req_scene 1', async () => {
    const rank = fakeTransport(() => rankAnswer());
    const r = await go([], rank);
    assert.equal(r.code, 0, r.err);
    assert.equal(rank.sent.length, 1);
    assert.equal(rank.sent[0].method, 'GET');
    assert.equal(p(rank.sent[0]), '/square_pc_api/square/filter');
    assert.deepEqual(keys(rank.sent[0]), ['type', 'req_scene']);
    assert.deepEqual(q(rank.sent[0]), { type: '1', req_scene: '8' });
    assert.deepEqual(r.json().request, { type: 1, req_scene: 8 });
    assert.equal(r.json().scene, 'rank');

    const square = fakeTransport(() => squareAnswer());
    const s = await go(['--scene', 'square'], square);
    assert.equal(s.code, 0, s.err);
    assert.deepEqual(q(square.sent[0]), { type: '1', req_scene: '1' });
    assert.match(s.json().evidence, /page code/);
});

test('author-filters: groups of fields with their field names, kinds, values and nested options; the counts', async () => {
    const r = await go([], fakeTransport(() => rankAnswer([field(1, { children: [{ name: '子类', type: 'cascade', field_name: 'indus_cate', value: '1-1' }], child_types: ['cascade_valid_father'] }), field(2)])));
    assert.equal(r.code, 0, r.err);
    const out = r.json();
    assert.deepEqual(out.counts, { groups: 1, fields: 2, options: 1 });
    assert.deepEqual(out.groups[0].fields[0], {
        name: '行业1', field: 'indus_cate', type: 'cascade', value: '1', tooltip: null, childTypes: ['cascade_valid_father'],
        options: [{ name: '子类', field: 'indus_cate', type: 'cascade', value: '1-1', tooltip: null, childTypes: null, options: null }],
    });
    const s = await go(['--scene', 'square'], fakeTransport(() => squareAnswer()));
    assert.equal(s.code, 0, s.err);
    const sq = s.json();
    assert.deepEqual(sq.counts, { groups: 3, fields: 3, options: 4 });
    assert.equal(sq.groups[0].fields[0].options[0].options[0].name, '裙装');
    assert.equal(sq.groups[1].fields[0].tooltip, '近30天');
    assert.deepEqual(sq.groups[2].fields[0].options[0].childTypes, ['reset_when_switch']);
    const full = await go([], fakeTransport(() => rankAnswer()));
    assert.equal(full.json().counts.fields, 23);
});

test('author-filters: --raw returns the whole answer, and checks it first', async () => {
    const body = rankAnswer();
    const r = await go(['--raw'], fakeTransport(() => body));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().response, body);
    const bad = await go(['--raw'], fakeTransport(() => ({ code: 0, msg: '', data: { headers: {} } })));
    assert.equal(bad.code, 1);
    assert.match(bad.err, /SCHEMA_MISMATCH/);
});

test('author-filters: a dictionary of another shape is SCHEMA_MISMATCH — never an empty dictionary', async () => {
    const deep = (n) => (n === 0 ? { name: 'leaf' } : { name: `n${n}`, children: [deep(n - 1)] });
    const bad = {
        'no data': { code: 0, msg: '' },
        'no headers': { code: 0, msg: '', data: {} },
        'headers an object': { code: 0, msg: '', data: { headers: { a: 1 } } },
        'a group that is a text': { code: 0, msg: '', data: { headers: ['x'] } },
        'a group without a name': { code: 0, msg: '', data: { headers: [{ header: [] }] } },
        'a group without its header list': { code: 0, msg: '', data: { headers: [{ name: 'g' }] } },
        'a field without a name': rankAnswer([{ type: 'cascade', value: '1' }]),
        'a field name that is a number': rankAnswer([field(1, { name: 1 })]),
        'a field_name that is a number': rankAnswer([field(1, { field_name: 7 })]),
        'a value that is a number': rankAnswer([field(1, { value: 7 })]),
        'a type that is a number': rankAnswer([field(1, { type: 3 })]),
        'a tooltip that is a number': rankAnswer([field(1, { tooltip: 7 })]),
        'a child whose tooltip is a list': rankAnswer([field(1, { children: [{ name: '子类', tooltip: ['x'] }] })]),
        'children that are not a list': rankAnswer([field(1, { children: { a: 1 } })]),
        'a child without a name': rankAnswer([field(1, { children: [{ value: '1' }] })]),
        'child_types that are not texts': rankAnswer([field(1, { child_types: [1] })]),
        'a nesting deeper than eight levels': rankAnswer([deep(9)]),
    };
    for (const [label, body] of Object.entries(bad)) {
        const r = await go([], fakeTransport(() => body));
        assert.equal(r.code, 1, label);
        assert.match(r.err, /SCHEMA_MISMATCH/, label);
        assert.equal(r.out, '', label);
    }
    assert.equal((await go([], fakeTransport(() => rankAnswer([deep(8)])))).code, 0, 'children eight levels below a field are allowed');
    assert.equal((await go([], fakeTransport(() => ({ code: 0, msg: '', data: { headers: [] } })))).json().counts.groups, 0, 'an empty list of groups is an empty dictionary');
});

test('author-filters: the platform\'s refusals, a login answer, a wall, an empty 200 and a body that is not JSON end the run with their own codes', async () => {
    for (const f of COMMON_FAILURES) {
        const fake = fakeTransport(() => f.answer());
        const r = await go([], fake);
        assert.equal(r.code, f.exit, f.label);
        assert.match(r.err, new RegExp(`\\[${f.code}\\]`), f.label);
        assert.equal(fake.sent.length, 1, `${f.label}: one request, no retry`);
    }
});

test('author-filters: usage errors come before any transport', async () => {
    for (const argv of [['--scene', 'similar'], ['--scene', '8'], ['--type', '2'], ['x']]) {
        const fake = fakeTransport(() => rankAnswer());
        const r = await go(argv, fake);
        assert.equal(r.code, 2, argv.join(' '));
        assertNothingStarted(fake, argv.join(' '));
    }
});

test('author-filters over HTTP: the same request through fetch; an empty 200 is SCHEMA_MISMATCH after exactly one request', async () => {
    const file = sessionAt(['buyin']);
    const commands = { buyin: { [NAME]: authorFilters } };
    const fetch = fakeFetch(() => rankAnswer());
    const ok = await runHttp(['buyin', NAME, '--transport', 'http', '--session-file', file], { fetch, extra: { commands } });
    assert.equal(ok.code, 0, ok.err);
    const url = new URL(fetch.calls[0].url);
    assert.equal(url.pathname, '/square_pc_api/square/filter');
    assert.deepEqual([...url.searchParams.keys()], ['type', 'req_scene']);
    const blank = fakeFetch(() => new Response('', { status: 200, headers: { 'content-type': 'application/json' } }));
    const r = await runHttp(['buyin', NAME, '--transport', 'http', '--session-file', file], { fetch: blank, extra: { commands } });
    assert.equal(r.code, 1);
    assert.match(r.err, /SCHEMA_MISMATCH/);
    assert.equal(blank.calls.length, 1);
});

test('author-filters: the help says what was captured and what was not', () => {
    const h = flat(authorFilters.help);
    assert.match(h, /^dy buyin author-filters — .* \(read only\)/);
    assert.match(h, /rank answer was captured whole/);
    assert.match(h, /the capture had cut it/);
    assert.match(h, /Not verified/);
});
