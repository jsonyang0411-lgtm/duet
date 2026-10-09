import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as warehouses from '../src/commands/fxg/warehouses.mjs';
import { warehouseRequest } from '../src/commands/fxg/warehouses.mjs';
import { SITES } from '../src/sites.mjs';
import { fakeFetch, run as runHttp, sessionAt } from './http-helpers.mjs';
import { assertCommonPaths, assertUntouched, emptyOk, fakeTransport, neverSent, pathOf, queryPairs, runWith } from './fxg-promo-helpers.mjs';

// fxg warehouses: the 库存管理 page's warehouse list. The request was captured (an empty answer); the row fields are the page's code. Every id, name and code here is made up.

const COMMANDS = { fxg: { warehouses } };
const CMD = ['fxg', 'warehouses'];
const run = (argv, fake) => runWith(COMMANDS, argv, fake);
/** The one answer ever captured, as a shape: code 0, an empty list, a log id, a message. */
const EMPTY = { code: 0, data: [], log_id: '20300101000000000000000000000000', msg: 'success' };
const answer = (rows) => ({ ...EMPTY, data: rows });

test('warehouses sends the captured request (GET, no business parameter; appid, _bid, aid as the module\'s stock requests) and projects the rows the page\'s picker reads', async () => {
    const fake = fakeTransport(() => answer([
        { warehouse_id: '7700000000000000001', warehouse_name: '测试仓甲', warehouse_code: 'TEST-A', unseen: 1 },
        { warehouse_id: 7700000000000002, warehouse_name: '测试仓乙' },
    ]));
    const r = await run(CMD, fake);
    assert.equal(r.code, 0, r.err);
    const req = fake.sent[0];
    assert.equal(req.method, 'GET');
    assert.equal(req.body, null);
    assert.equal(pathOf(req), '/stock/index/warehouse_list');
    assert.deepEqual(queryPairs(req), [['appid', '1'], ['_bid', 'ffa_order'], ['aid', '4272']]);
    assert.deepEqual(r.json(), {
        site: 'fxg', command: 'warehouses', request: { name: null }, returned: 2,
        rows: [{ warehouseId: '7700000000000000001', name: '测试仓甲', code: 'TEST-A' }, { warehouseId: '7700000000000002', name: '测试仓乙', code: null }],
    });
    for (const added of ['__token', '_lid', 'page', 'pageSize']) assert.equal(new URL(req.url).searchParams.has(added), false, added);
});

test('warehouses --name: the picker\'s own search, warehouse_name first; the captured empty answer is an empty list with a note', async () => {
    const fake = fakeTransport(() => EMPTY);
    const r = await run([...CMD, '--name', '测试 仓&甲'], fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(queryPairs(fake.sent[0]), [['warehouse_name', '测试 仓&甲'], ['appid', '1'], ['_bid', 'ffa_order'], ['aid', '4272']]);
    assert.deepEqual([r.json().returned, r.json().rows], [0, []]);
    assert.match(r.json().note, /no warehouse for this request \(the name search\); the one answer ever seen was empty too/);
    const plain = await run(CMD, fakeTransport(() => EMPTY));
    assert.match(plain.json().note, /^the platform lists no warehouse for this request;/);
    assert.equal(new URL(warehouseRequest(SITES.fxg).url).search, '?appid=1&_bid=ffa_order&aid=4272');
});

test('warehouses: a changed answer is SCHEMA_MISMATCH with one request — never "no warehouses"; --raw keeps rows as sent; the common paths', async () => {
    const bad = {
        'no data': { code: 0, msg: 'success' },
        'data is an object': { code: 0, msg: 'success', data: {} },
        'data is null': { code: 0, msg: 'success', data: null },
        'a row that is not an object': answer(['x']),
        'a row without warehouse_id': answer([{ warehouse_name: 'x' }]),
        'a name that is not text': answer([{ warehouse_id: '1', warehouse_name: 7 }]),
        'a code that is not text': answer([{ warehouse_id: '1', warehouse_code: {} }]),
    };
    for (const [label, body] of Object.entries(bad)) {
        for (const extra of [[], ['--raw']]) {
            const fake = fakeTransport(() => body);
            const r = await run([...CMD, ...extra], fake);
            assert.equal(r.code, 1, `${label}: ${r.err}`);
            assert.match(r.err, /\[SCHEMA_MISMATCH\]/, label);
            assert.equal(fake.sent.length, 1, label);
        }
    }
    const rows = [{ warehouse_id: '1', other: true }];
    assert.deepEqual((await run([...CMD, '--raw'], fakeTransport(() => answer(rows)))).json().rows, rows);
    await assertCommonPaths(COMMANDS, CMD, EMPTY);
});

test('warehouses: usage errors before any transport; over HTTP the same GET without a token step; help says what was captured and what was not', async () => {
    for (const [argv, message] of [
        [[...CMD, '--name', ''], /--name must be the text of a warehouse name/],
        [[...CMD, '--name', 'a\u0007b'], /--name must be the text/],
        [[...CMD, '--page-size', '5'], /unknown option --page-size/],
        [[...CMD, 'extra'], /unexpected argument "extra"/],
    ]) {
        const fake = neverSent();
        const r = await run(argv, fake);
        assert.equal(r.code, 2, `${argv.join(' ')}: ${r.err}`);
        assert.match(r.err, message);
        assertUntouched(fake, argv.join(' '));
    }
    const file = sessionAt(['fxg']);
    const fetch = fakeFetch(() => EMPTY);
    const h = await runHttp([...CMD, '--transport', 'http', '--session-file', file], { fetch, extra: { commands: COMMANDS } });
    assert.equal(h.code, 0, h.err);
    assert.deepEqual(fetch.calls.map((c) => `${c.method} ${new URL(c.url).pathname}`), ['GET /stock/index/warehouse_list']);
    const empty = emptyOk();
    const bad = await runHttp([...CMD, '--transport', 'http', '--session-file', file], { fetch: empty, extra: { commands: COMMANDS } });
    assert.match(bad.err, /\[SCHEMA_MISMATCH\].*not JSON/);
    assert.equal(empty.calls.length, 1);
    assert.match(warehouses.help.split('\n')[0], /^dy fxg warehouses — .*\(read only\)$/);
    const text = warehouses.help.replace(/\s+/g, ' ');
    for (const word of ['GET /stock/index/warehouse_list', 'captured on the wire', 'its answer was EMPTY', 'grade B', 'no row has ever been seen', 'No paging', 'SCHEMA_MISMATCH']) assert.ok(text.includes(word), word);
});
