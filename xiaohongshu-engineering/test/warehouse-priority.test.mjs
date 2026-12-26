// `warehouse-priority` (仓库优先级: 设置仓库优先级, 编辑, 删除) against a simulated platform: the priority list (with its inner envelope), list_by_zone (the warehouses that cover a zone)
// and the three writes. Asserted: the page's bodies in snake_case and key order, the registry's hold on them, that only the order can change (never the set of warehouses), the
// row's own names, ids and items sent back as the list returned them, what is read before and after, every outcome that is not clean, and that nothing is sent without --execute,
// over HTTP, or twice. The account the command was built on has no warehouse of its own: every priority row here is a fabricated shape that follows the page code; list_by_zone's
// answer shape (the list itself in data) was read on the real platform (2026-10-13).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    findPriority, observedPriority, orderProblem, parseCovering, parseOrder, parsePriorityRow, parseZoneCode, priorityCreateBody, priorityCreateProblem, priorityDeleteBody,
    priorityDeleteProblem, priorityUpdateBody, priorityUpdateProblem, requestedPriority,
} from '../src/ark/warehouse-write.mjs';
import { assertWriteRequest, writeEntry } from '../src/write-guard.mjs';
import { isReadRequest } from '../src/read-guard.mjs';
import * as cmd from '../src/commands/warehouse-priority.mjs';
import { cli, fakeChrome } from './support/cli.mjs';
import { harness, mismatch, ok, usage } from './support/http-harness.mjs';

const W = '/api/edith/logistics/warehouse/';
const LIST = `${W}warehouse_priority/list`;
const BYZONE = `${W}seller_warehouse/list_by_zone`;
const CREATE = `${W}warehouse_priority/create`;
const UPDATE = `${W}warehouse_priority/update`;
const DELETE = `${W}warehouse_priority/delete`;
const clone = (o) => JSON.parse(JSON.stringify(o));
const refused = (e) => e.code === 'WRITE_GUARD' && e.requestNotSent === true;
const pathOf = (p) => `https://ark.xiaohongshu.com${p}`;
const ZONE = '110101';

/** A priority row as the wire writes it (snake_case; the page code's names are the camelCase of these); the items carry what the page's code reads: wh_code, wh_name, id. */
const prRow = (o = {}) => ({
    province: '北京', city: '北京市', area: '东城区', province_code: '110000', city_code: '110100', area_code: ZONE,
    warehouse_priority_list: [{ wh_code: 'WH-A', wh_name: '仓A', id: 101 }, { wh_code: 'WH-B', wh_name: '仓B', id: 102 }], ...o,
});
const COVERING = [{ code: 'WH-A', name: '仓A', address: 'ADDRESS-SECRET' }, { code: 'WH-B', name: '仓B', address: 'ADDRESS-SECRET' }];

/**
 * The simulated platform. `apply`: 'apply' (the write does what it says), 'ignore' (answers ok, changes nothing). `covering` is what list_by_zone answers. `listAnswer` replaces the
 * priority list's answer.
 */
function platform({ rows = [prRow()], covering = COVERING, apply = 'apply', answer, listAnswer } = {}) {
    const st = { rows: clone(rows), writes: [], listReads: 0, byZone: [] };
    const handler = (r) => {
        if (r.pathname === LIST) {
            st.listReads += 1;
            if (listAnswer) return listAnswer;
            const size = Number(r.query.page_size);
            const page = Number(r.query.page_no);
            return ok({ success: true, code: 0, data: st.rows.slice((page - 1) * size, page * size), count: st.rows.length });
        }
        if (r.pathname === BYZONE) { st.byZone.push(r.query.zone_code); return ok(covering); }
        if (r.pathname === CREATE || r.pathname === UPDATE || r.pathname === DELETE) {
            st.writes.push({ path: r.pathname, body: r.body, rawBody: r.rawBody, method: r.method });
            if (answer) return answer;
            if (apply === 'ignore') return ok({ success: true, code: 0 });
            if (r.pathname === CREATE) {
                st.rows.push(prRow({ province_code: '110000', city_code: '110100', area_code: r.body.zone_code, warehouse_priority_list: r.body.warehouse_priority_list.map((w, i) => ({ ...w, id: 300 + i })) }));
            } else if (r.pathname === UPDATE) {
                const row = st.rows.find((x) => x.area_code === r.body.zone_code);
                row.warehouse_priority_list = r.body.warehouse_priority_list;
            } else {
                const codes = r.body.warehouse_priority_list.map((w) => w.wh_code).join();
                st.rows = st.rows.filter((x) => x.warehouse_priority_list.map((w) => w.wh_code).join() !== codes);
            }
            return ok({ success: true, code: 0 });
        }
        throw new Error(`unexpected request ${r.method} ${r.pathname}`);
    };
    return { st, handler };
}
const run = async (opts, cfg) => {
    const p = platform(cfg);
    const h = harness(p.handler);
    const out = await cmd.run({ zone: ZONE, execute: true, ...opts }, h.ctx);
    return { out, r: out.result, h, st: p.st };
};
const seq = (h) => h.seen.map((s) => `${s.method} ${s.pathname.replace('/api/edith/logistics/warehouse/', '')}`);

// ════════ the bodies and the registry ════════

test('the bodies are the page\'s: zone_code and the list in the page\'s order; create items {wh_code, wh_name}, update items add the row\'s id, delete sends the row\'s own items and no zone', () => {
    assert.equal(JSON.stringify(priorityCreateBody({ zoneCode: ZONE, list: [{ code: 'WH-B', name: '仓B' }, { code: 'WH-A', name: '仓A' }] })),
        '{"zone_code":"110101","warehouse_priority_list":[{"wh_code":"WH-B","wh_name":"仓B"},{"wh_code":"WH-A","wh_name":"仓A"}]}');
    assert.equal(JSON.stringify(priorityUpdateBody({ zoneCode: ZONE, list: [{ code: 'WH-B', name: '仓B', id: 102 }, { code: 'WH-A', name: '仓A', id: 'x-101' }] })),
        '{"zone_code":"110101","warehouse_priority_list":[{"wh_code":"WH-B","wh_name":"仓B","id":102},{"wh_code":"WH-A","wh_name":"仓A","id":"x-101"}]}');
    // the delete replays the items as the list gave them; the page's request layer snake_cases their keys (a camelCase item from the page's own reading becomes snake_case)
    assert.equal(JSON.stringify(priorityDeleteBody({ items: [{ whCode: 'WH-A', whName: '仓A', id: 101, createdBy: 1 }] })), '{"warehouse_priority_list":[{"wh_code":"WH-A","wh_name":"仓A","id":101,"created_by":1}]}');
    assert.equal(JSON.stringify(priorityDeleteBody({ items: [{ wh_code: 'WH-A', wh_name: '仓A', id: 101 }] })), '{"warehouse_priority_list":[{"wh_code":"WH-A","wh_name":"仓A","id":101}]}');
});

test('the registry holds create and update to the page\'s form: a zone code, a non-empty list of distinct warehouses with a code and a name (update: and an id), no other key and no "continue" flag; the preview\'s null names and ids are refused', () => {
    const items = [{ wh_code: 'WH-A', wh_name: '仓A' }, { wh_code: 'WH-B', wh_name: '仓B' }];
    const withId = items.map((w, i) => ({ ...w, id: 100 + i }));
    const send = (path, b) => ({ method: 'POST', url: pathOf(path), body: JSON.stringify(b) });
    assert.equal(assertWriteRequest(send(CREATE, { zone_code: ZONE, warehouse_priority_list: items }), 'warehouse.priority.create').id, 'warehouse.priority.create');
    assert.equal(assertWriteRequest(send(UPDATE, { zone_code: ZONE, warehouse_priority_list: withId }), 'warehouse.priority.update').id, 'warehouse.priority.update');
    for (const [id, path, list] of [['warehouse.priority.create', CREATE, items], ['warehouse.priority.update', UPDATE, withId]]) {
        for (const [bad, why] of [
            [{ zone_code: '', warehouse_priority_list: list }, 'no zone'], [{ zone_code: 'a/b', warehouse_priority_list: list }, 'a path-like zone'], [{ warehouse_priority_list: list }, 'no zone key'],
            [{ zone_code: ZONE, warehouse_priority_list: [] }, 'an empty list'], [{ zone_code: ZONE, warehouse_priority_list: null }, 'the preview\'s null list'],
            [{ zone_code: ZONE, warehouse_priority_list: [list[0], list[0]] }, 'a warehouse twice'], [{ zone_code: ZONE, warehouse_priority_list: [{ ...list[0], wh_name: null }] }, 'a null name'],
            [{ zone_code: ZONE, warehouse_priority_list: [{ ...list[0], wh_code: '' }] }, 'an empty code'], [{ zone_code: ZONE, warehouse_priority_list: [{ ...list[0], extra: 1 }] }, 'an extra item key'],
            [{ zone_code: ZONE, warehouse_priority_list: list, force: true }, 'a continue flag'], [{ zone_code: ZONE, warehouse_priority_list: list, ignore_warning: true }, 'another flag'],
            [{ zone_code: ZONE, warehouse_priority_list: list, code: 'x' }, 'another key'], [{ zone_code: ZONE, warehouse_priority_list: 'x' }, 'not a list'],
            [{ zone_code: ZONE, warehouse_priority_list: Array.from({ length: 101 }, (_, i) => ({ wh_code: `W${i}`, wh_name: 'n', id: i })) }, '101 rows'],
        ]) assert.throws(() => assertWriteRequest(send(path, bad), id), refused, `${id}: ${why}`);
    }
    // the update needs an id per item; the create takes none
    assert.throws(() => assertWriteRequest(send(UPDATE, { zone_code: ZONE, warehouse_priority_list: items }), 'warehouse.priority.update'), refused, 'no id');
    assert.throws(() => assertWriteRequest(send(UPDATE, { zone_code: ZONE, warehouse_priority_list: [{ ...withId[0], id: null }] }), 'warehouse.priority.update'), refused, 'a null id');
    assert.throws(() => assertWriteRequest(send(CREATE, { zone_code: ZONE, warehouse_priority_list: withId }), 'warehouse.priority.create'), refused, 'an id on a create');
    assert.equal(priorityCreateProblem({ zone_code: ZONE, warehouse_priority_list: items }), null);
    assert.equal(priorityUpdateProblem({ zone_code: ZONE, warehouse_priority_list: withId }), null);
    for (const [id, risk, undo] of [['warehouse.priority.create', 'config', 'warehouse.priority.delete'], ['warehouse.priority.update', 'config', 'self'], ['warehouse.priority.delete', 'config', null]]) {
        const e = writeEntry(id);
        assert.deepEqual([e.risk, e.undo, e.live, e.read], [risk, undo, null, 'warehouses'], id);
        assert.equal(isReadRequest('POST', e.path), false);
    }
});

test('the registry holds the delete to the row\'s own items: no zone key, a non-empty list whose items have a wh_code and plain values; a nested value, a continue flag or another key is refused', () => {
    const send = (b) => ({ method: 'POST', url: pathOf(DELETE), body: JSON.stringify(b) });
    const good = { warehouse_priority_list: [{ wh_code: 'WH-A', wh_name: '仓A', id: 101 }, { wh_code: 'WH-B', wh_name: '仓B', id: 102, created_at: 1760000000000 }] };
    assert.equal(assertWriteRequest(send(good), 'warehouse.priority.delete').id, 'warehouse.priority.delete');
    for (const [bad, why] of [
        [{ warehouse_priority_list: [] }, 'an empty list'], [{ warehouse_priority_list: null }, 'the preview\'s null list'], [{ warehouse_priority_list: [{ wh_name: 'x' }] }, 'an item without wh_code'],
        [{ warehouse_priority_list: [{ wh_code: 'WH-A', nested: { a: 1 } }] }, 'a nested value'], [{ warehouse_priority_list: [{ wh_code: 'WH-A', force: true }] }, 'a continue flag inside an item'],
        [{ ...good, force: true }, 'a continue flag'], [{ ...good, zone_code: ZONE }, 'a zone the page does not send'], [{ warehouse_priority_list: 'WH-A' }, 'not a list'], [{ warehouse_priority_list: [7] }, 'an item that is not an object'],
        [{ warehouse_priority_list: Array.from({ length: 101 }, (_, i) => ({ wh_code: `W${i}` })) }, '101 rows'],
    ]) assert.throws(() => assertWriteRequest(send(bad), 'warehouse.priority.delete'), refused, why);
    assert.equal(priorityDeleteProblem(good), null);
    assert.match(writeEntry('warehouse.priority.delete').note, /操作不可返回/);
});

// ════════ the rows and the order ════════

test('parsePriorityRow: both spellings; the zone is the deepest code; the items keep the row\'s own objects; a row without a code, a list, a whCode or a name is a changed answer', () => {
    const snake = parsePriorityRow(prRow());
    assert.deepEqual([snake.chain, snake.zoneCode, snake.label, snake.items.map((x) => [x.whCode, x.whName, x.id])], [['110000', '110100', ZONE], ZONE, '北京/北京市/东城区', [['WH-A', '仓A', 101], ['WH-B', '仓B', 102]]]);
    assert.deepEqual(snake.items[0].raw, { wh_code: 'WH-A', wh_name: '仓A', id: 101 });
    const camel = parsePriorityRow({ provinceCode: '310000', warehousePriorityList: [{ whCode: 'W1', whName: 'n', id: 'abc' }] });
    assert.deepEqual([camel.zoneCode, camel.items[0].whCode, camel.items[0].id], ['310000', 'W1', 'abc']);
    assert.equal(parsePriorityRow(prRow({ warehouse_priority_list: [{ wh_code: 'W1', wh_name: 'n' }] })).items[0].id, null, 'no id is null, not 0');
    for (const bad of [null, {}, prRow({ province_code: '', city_code: null, area_code: '' }), prRow({ warehouse_priority_list: [] }), prRow({ warehouse_priority_list: undefined }),
        prRow({ warehouse_priority_list: [{ wh_name: 'n' }] }), prRow({ warehouse_priority_list: [{ wh_code: 'W1' }] }),
        prRow({ warehouse_priority_list: [{ wh_code: 'W1', wh_name: 'n' }, { wh_code: 'W1', wh_name: 'n' }] }), prRow({ warehouse_priority_list: ['x'] })]) {
        assert.throws(() => parsePriorityRow(bad), mismatch, JSON.stringify(bad));
    }
    const rows = [parsePriorityRow(prRow()), parsePriorityRow(prRow({ area_code: '110102' }))];
    assert.equal(findPriority(rows, '110102').zoneCode, '110102');
    assert.equal(findPriority(rows, '999999'), null);
    assert.throws(() => findPriority([rows[0], rows[0]], ZONE), mismatch);
});

test('parseCovering: the warehouses of list_by_zone are code and name (nothing else is kept); the list itself is data; anything else is a changed answer', () => {
    assert.deepEqual(parseCovering(COVERING), [{ code: 'WH-A', name: '仓A' }, { code: 'WH-B', name: '仓B' }]);
    assert.deepEqual(parseCovering([]), []);
    for (const bad of [undefined, null, {}, 'x', [{ code: 'a' }], [{ name: 'n' }], [{ code: '', name: 'n' }], [{ code: 'a', name: 'n' }, { code: 'a', name: 'n' }]]) assert.throws(() => parseCovering(bad), mismatch, JSON.stringify(bad));
});

test('parseOrder / parseZoneCode / orderProblem: the order is distinct warehouse codes; the set of warehouses can never change, only their order', () => {
    assert.deepEqual(parseOrder('WH-B, WH-A，WH-C'), ['WH-B', 'WH-A', 'WH-C']);
    for (const bad of ['', ' , ', 'a,a', 'a/b', 'a b c d,x/y']) assert.throws(() => parseOrder(bad), usage, bad);
    assert.throws(() => parseOrder(Array.from({ length: 101 }, (_, i) => `W${i}`).join(',')), usage);
    assert.equal(parseZoneCode(' 110101 '), '110101');
    for (const bad of ['', 'a/b', 'x'.repeat(33), '11 01']) assert.throws(() => parseZoneCode(bad), usage, bad);
    assert.equal(orderProblem(['WH-B', 'WH-A'], ['WH-A', 'WH-B'], 'that cover it'), null);
    assert.match(orderProblem(['WH-A'], ['WH-A', 'WH-B'], 'that cover it'), /exactly the warehouses that cover it .*WH-A, WH-B; missing: WH-B/);
    assert.match(orderProblem(['WH-A', 'WH-B', 'WH-Z'], ['WH-A', 'WH-B'], 'x'), /not among them: WH-Z/);
    assert.deepEqual([requestedPriority(['b', 'a']), observedPriority(parsePriorityRow(prRow())), observedPriority(null)], [{ order: ['b', 'a'] }, { order: ['WH-A', 'WH-B'] }, {}]);
});

// ════════ create ════════

test('preview, create: the codes in the order given with the platform\'s own names left null; nothing read, nothing sent; no undo before a send', async () => {
    const { r, h, out } = await run({ action: 'create', order: 'WH-B,WH-A', execute: undefined });
    assert.equal(h.seen.length, 0);
    assert.deepEqual([r.executed, r.summary.overall, r.write.id, r.write.risk, r.write.undo, out.exitCode], [false, 'PREVIEW_ONLY', 'warehouse.priority.create', 'config', 'warehouse.priority.delete', 0]);
    assert.deepEqual(r.items[0].request.body, { zone_code: ZONE, warehouse_priority_list: [{ wh_code: 'WH-B', wh_name: null }, { wh_code: 'WH-A', wh_name: null }] });
    assert.equal('undo' in r.items[0], false);
    assert.match(r.rowStructure, /never seen/);
});

test('create, execute: the priority list and list_by_zone are read, ONE create goes out with the platform\'s names in the order asked, the list is read again → VERIFIED_SUCCESS; the delete is the way back', async () => {
    const { r, h, st } = await run({ action: 'create', order: 'WH-B,WH-A' }, { rows: [] });
    assert.deepEqual(seq(h), ['GET warehouse_priority/list', 'GET seller_warehouse/list_by_zone', 'POST warehouse_priority/create', 'GET warehouse_priority/list']);
    assert.equal(h.seen[2].rawBody, '{"zone_code":"110101","warehouse_priority_list":[{"wh_code":"WH-B","wh_name":"仓B"},{"wh_code":"WH-A","wh_name":"仓A"}]}');
    assert.deepEqual(h.seen[1].query, { zone_code: ZONE });
    assert.deepEqual(h.seen[0].query, { page_size: '10', page_no: '1' });
    assert.equal(st.writes.length, 1);
    const it = r.items[0];
    assert.deepEqual([it.outcome, it.targetId, it.readBack.matched], ['VERIFIED_SUCCESS', ZONE, ['order']]);
    assert.deepEqual(it.state.order, { before: null, after: ['WH-B', 'WH-A'] });
    assert.equal(it.undo, 'xhs warehouse-priority --action delete --zone 110101 --execute');
    assert.equal(JSON.stringify(r).includes('ADDRESS-SECRET'), false, 'list_by_zone\'s other fields are never kept');
});

test('create, refused before sending (STATE_CONFLICT): the zone has a setting already, no warehouse covers it, the order is not exactly the covering warehouses', async () => {
    const cases = [
        [{ order: 'WH-A,WH-B' }, {}, /already has a priority setting \(WH-A > WH-B\)/],
        [{ order: 'WH-A,WH-B' }, { rows: [], covering: [] }, /no warehouse covers zone 110101/],
        [{ order: 'WH-A' }, { rows: [] }, /exactly the warehouses that cover zone 110101 .*missing: WH-B/],
        [{ order: 'WH-A,WH-B,WH-Z' }, { rows: [] }, /not among them: WH-Z/],
    ];
    for (const [o, cfg, re] of cases) {
        const { r, st, out } = await run({ action: 'create', ...o }, cfg);
        assert.equal(r.items[0].outcome, 'STATE_CONFLICT', JSON.stringify(o));
        assert.match(r.items[0].detail, re);
        assert.equal(st.writes.length, 0);
        assert.equal(out.exitCode, 1);
    }
});

test('create, a platform that answers ok and creates nothing is ACCEPTED_UNVERIFIED (the list is read again, the write never repeated); the platform saying no is FAILED with its words', async () => {
    const none = await run({ action: 'create', order: 'WH-A,WH-B' }, { rows: [], apply: 'ignore' });
    assert.equal(none.r.items[0].outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(none.r.items[0].readBack.unverified, ['order']);
    assert.equal(none.st.writes.length, 1);
    assert.deepEqual(none.h.sleeps, [2000, 2000, 2000]);
    assert.match(none.r.items[0].recheck, /xhs warehouses --kind priority/);
    const no = await run({ action: 'create', order: 'WH-A,WH-B' }, { rows: [], answer: { code: 400, success: false, msg: '该地区已设置优先级' } });
    assert.deepEqual([no.r.items[0].outcome, no.out.exitCode], ['FAILED', 1]);
    assert.match(no.r.items[0].detail, /该地区已设置优先级/);
});

// ════════ update ════════

test('update, execute: the order of the row\'s own warehouses changes; the names and ids are the row\'s; the list is read again → VERIFIED_SUCCESS; undo says the old order', async () => {
    const { r, h, st } = await run({ action: 'update', order: 'WH-B,WH-A' });
    assert.deepEqual(seq(h), ['GET warehouse_priority/list', 'POST warehouse_priority/update', 'GET warehouse_priority/list']);
    assert.equal(h.seen[1].rawBody, '{"zone_code":"110101","warehouse_priority_list":[{"wh_code":"WH-B","wh_name":"仓B","id":102},{"wh_code":"WH-A","wh_name":"仓A","id":101}]}');
    const it = r.items[0];
    assert.deepEqual([it.outcome, it.readBack.matched], ['VERIFIED_SUCCESS', ['order']]);
    assert.deepEqual(it.state.order, { before: ['WH-A', 'WH-B'], after: ['WH-B', 'WH-A'] });
    assert.equal(it.undo, 'xhs warehouse-priority --action update --zone 110101 --order WH-A,WH-B --execute');
    assert.deepEqual(st.rows[0].warehouse_priority_list.map((w) => w.wh_code), ['WH-B', 'WH-A']);
    // the preview before the read shows only the codes asked and null where the row supplies a name and an id
    const pre = await run({ action: 'update', order: 'WH-B,WH-A', execute: undefined });
    assert.deepEqual(pre.r.items[0].request.body.warehouse_priority_list, [{ wh_code: 'WH-B', wh_name: null, id: null }, { wh_code: 'WH-A', wh_name: null, id: null }]);
    assert.equal(pre.h.seen.length, 0);
});

test('update: the same order is NO_CHANGE_NEEDED; a set that is not the row\'s, a zone with no row, a row item with no id are conflicts — nothing is sent', async () => {
    const same = await run({ action: 'update', order: 'WH-A,WH-B' });
    assert.deepEqual([same.r.items[0].outcome, same.st.writes.length], ['NO_CHANGE_NEEDED', 0]);
    const cases = [
        [{ order: 'WH-B' }, {}, /exactly the warehouses of the row of zone 110101 .*missing: WH-A/],
        [{ order: 'WH-A,WH-B,WH-C' }, {}, /not among them: WH-C/],
        [{ order: 'WH-B,WH-A', zone: '110102' }, {}, /no priority setting for zone 110102 among the 1 the list has \(zones with one: 110101\)/],
        [{ order: 'WH-B,WH-A' }, { rows: [prRow({ warehouse_priority_list: [{ wh_code: 'WH-A', wh_name: '仓A' }, { wh_code: 'WH-B', wh_name: '仓B', id: 102 }] })] }, /carries no id/],
    ];
    for (const [o, cfg, re] of cases) {
        const { r, st } = await run({ action: 'update', ...o }, cfg);
        assert.equal(r.items[0].outcome, 'STATE_CONFLICT', JSON.stringify(o));
        assert.match(r.items[0].detail, re);
        assert.equal(st.writes.length, 0);
    }
});

test('update, a platform that keeps the old order is ACCEPTED_UNVERIFIED with both orders', async () => {
    const { r } = await run({ action: 'update', order: 'WH-B,WH-A' }, { apply: 'ignore' });
    assert.equal(r.items[0].outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(r.items[0].readBack.mismatched, [{ field: 'order', requested: ['WH-B', 'WH-A'], observed: ['WH-A', 'WH-B'] }]);
});

// ════════ delete ════════

test('delete, execute: the row\'s items go back exactly as the list returned them (extra fields included, no zone); the row is gone afterwards → VERIFIED_SUCCESS; undo is a create in the old order', async () => {
    const row = prRow({ warehouse_priority_list: [{ wh_code: 'WH-A', wh_name: '仓A', id: 101, created_at: 1760000000000 }, { wh_code: 'WH-B', wh_name: '仓B', id: 102, created_at: 1760000000001 }] });
    const { r, h, st } = await run({ action: 'delete' }, { rows: [row] });
    assert.deepEqual(seq(h), ['GET warehouse_priority/list', 'POST warehouse_priority/delete', 'GET warehouse_priority/list']);
    assert.equal(h.seen[1].rawBody, '{"warehouse_priority_list":[{"wh_code":"WH-A","wh_name":"仓A","id":101,"created_at":1760000000000},{"wh_code":"WH-B","wh_name":"仓B","id":102,"created_at":1760000000001}]}');
    const it = r.items[0];
    assert.deepEqual([it.outcome, it.readBack.matched], ['VERIFIED_SUCCESS', ['present']]);
    assert.equal(it.undo, 'xhs warehouse-priority --action create --zone 110101 --order WH-A,WH-B --execute   (the setting comes back with new ids; the page calls a delete 操作不可返回)');
    assert.equal(st.rows.length, 0);
    assert.equal(r.write.undo, null);
    // the preview has no body to show before the row is read
    const pre = await run({ action: 'delete', execute: undefined });
    assert.deepEqual(pre.r.items[0].request.body, { warehouse_priority_list: null });
});

test('delete: a row spelled in the page code\'s camelCase is sent snake_cased; a zone with no setting is NO_CHANGE_NEEDED and the zones that have one are named; a platform that keeps the row is ACCEPTED_UNVERIFIED', async () => {
    const camel = { provinceCode: '110000', cityCode: '110100', areaCode: ZONE, warehousePriorityList: [{ whCode: 'WH-A', whName: '仓A', id: 101 }] };
    const c = await run({ action: 'delete' }, { rows: [camel] });
    assert.equal(c.h.seen[1].rawBody, '{"warehouse_priority_list":[{"wh_code":"WH-A","wh_name":"仓A","id":101}]}');
    const none = await run({ action: 'delete', zone: '110102' });
    assert.deepEqual([none.r.items[0].outcome, none.st.writes.length, none.out.exitCode], ['NO_CHANGE_NEEDED', 0, 0]);
    assert.match(none.h.notes.join('\n'), /no priority setting for zone 110102 among the 1 the list has \(zones with one: 110101\).*a wrong zone code looks the same/);
    const kept = await run({ action: 'delete' }, { apply: 'ignore' });
    assert.equal(kept.r.items[0].outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(kept.r.items[0].readBack.mismatched, [{ field: 'present', requested: false, observed: true }]);
});

// ════════ the list and the usage ════════

test('a list that cannot be read completely or whose rows are not what the page reads stops the write before anything is sent', async () => {
    const cases = [
        { listAnswer: ok({ success: true, code: 0, data: [], count: 4 }) },
        { listAnswer: ok({ success: false, code: 500, data: [], count: 0 }) },
        { listAnswer: ok({ success: true, code: 0, data: [{ province_code: '110000' }], count: 1 }) },
    ];
    for (const cfg of cases) {
        const { r, st } = await run({ action: 'update', order: 'WH-B,WH-A' }, cfg);
        assert.deepEqual([r.items[0].outcome, r.items[0].notSent, st.writes.length], ['FAILED', true, 0]);
        assert.match(r.items[0].detail, /could not be read/);
    }
});

test('every request is made as fulfillmentlogisticsark, the application of the warehouse pages', async () => {
    const p = platform({ rows: [] });
    const h = harness(p.handler);
    const apps = [];
    const make = h.ctx.transportFactory;
    h.ctx.transportFactory = (...a) => {
        const t = make(...a);
        const request = t.request.bind(t);
        t.request = (rq, opts) => { apps.push(opts?.app); return request(rq, opts); };
        return t;
    };
    await cmd.run({ action: 'create', zone: ZONE, order: 'WH-A,WH-B', execute: true }, h.ctx);
    assert.equal(apps.length, 4);
    assert.deepEqual([...new Set(apps)], ['fulfillmentlogisticsark']);
});

test('usage is checked before anything is read or sent; a write never goes over direct HTTP', async () => {
    const bad = [{}, { action: 'drop', zone: ZONE }, { action: 'create' }, { action: 'create', zone: ZONE }, { action: 'create', order: 'WH-A' }, { action: 'create', zone: 'a/b', order: 'WH-A' },
        { action: 'create', zone: ZONE, order: 'WH-A,WH-A' }, { action: 'update', zone: ZONE }, { action: 'delete', zone: ZONE, order: 'WH-A' }, { action: 'delete' }];
    for (const o of bad) {
        const h = harness(() => { throw new Error('nothing should be sent'); });
        await assert.rejects(() => cmd.run({ ...o, execute: true }, h.ctx), usage, JSON.stringify(o));
        assert.equal(h.seen.length, 0);
    }
    const good = { action: 'delete', zone: ZONE, execute: true };
    const h = harness(() => { throw new Error('nothing should be sent'); });
    await assert.rejects(() => cmd.run({ ...good, transport: 'http' }, h.ctx), usage);
    assert.deepEqual([h.seen.length, h.notes], [0, []]);
    const h2 = harness(() => { throw new Error('nothing should be sent'); });
    h2.ctx.env = { XHS_TRANSPORT: 'http' };
    await assert.rejects(() => cmd.run(good, h2.ctx), usage);
    const h3 = harness(() => { throw new Error('nothing should be sent'); });
    await assert.rejects(() => cmd.run({ ...good, 'http-acceptance': true }, h3.ctx), usage);
    assert.equal(h2.seen.length + h3.seen.length, 0);
});

test('through the CLI: bad options exit 2 without touching the browser; the preview needs no browser; the command is listed', async () => {
    const chrome = await fakeChrome();
    try {
        for (const argv of [['warehouse-priority'], ['warehouse-priority', '--action', 'create', '--zone', ZONE], ['warehouse-priority', '--action', 'delete', '--zone', ZONE, '--order', 'WH-A']]) {
            assert.equal((await cli(argv, { XHS_CDP_ENDPOINT: chrome.endpoint })).code, 2, argv.join(' '));
        }
        const pre = await cli(['warehouse-priority', '--action', 'update', '--zone', ZONE, '--order', 'WH-B,WH-A'], { XHS_CDP_ENDPOINT: chrome.endpoint });
        assert.equal(pre.code, 0);
        assert.equal(JSON.parse(pre.stdout).items[0].request.body.zone_code, ZONE);
        assert.equal(chrome.count(), 0);
        assert.equal((await cli(['warehouse-priority', '--action', 'delete', '--zone', ZONE, '--execute', '--transport', 'http'], { XHS_CDP_ENDPOINT: chrome.endpoint })).code, 2);
        assert.equal(chrome.count(), 0);
        assert.match((await cli(['--help'], {})).stdout, /\n  warehouse-priority /);
        assert.match((await cli(['warehouse-priority', '--help'], {})).stdout, /The page's drawer cannot pick a subset/);
    } finally { await chrome.close(); }
});

test('a platform confirmation (a 402 with a dialog) is FAILED with the platform\'s words, the dialog is shown, and nothing is sent again — this tool has no continue request', async () => {
    const { r, st, out } = await run({ action: 'update', order: 'WH-B,WH-A' }, { answer: { code: 402, success: false, msg: '库存与仓库的关系有风险，请确认', data: { reject_dialog: { title: '确认继续？', content: '该操作有风险', operations: [{ code: 'CONTINUE', text: '继续提交' }, { code: 'CANCEL', text: '取消' }] } } } });
    const it = r.items[0];
    assert.deepEqual([it.outcome, it.answer.code, st.writes.length, out.exitCode], ['FAILED', 402, 1, 1]);
    assert.match(it.detail, /asked for a confirmation: 确认继续？ — 该操作有风险; this tool never sends the continue request/);
});

test('an empty site name is refused, not read as the default site', async () => {
    const h = harness(() => { throw new Error('nothing should be sent'); });
    await assert.rejects(() => cmd.run({ action: 'delete', zone: ZONE, execute: true, site: '' }, h.ctx), usage);
    assert.equal(h.seen.length, 0);
});

test('the limits are exactly the named ones: 100 rows are taken and 101 are not (create, update, delete, --order); an empty province / city / area name is left out of the row\'s label; a flag is named', () => {
    const rows = (n, id) => Array.from({ length: n }, (_, i) => ({ wh_code: `W${i}`, wh_name: `n${i}`, ...(id ? { id: i + 1 } : {}) }));
    assert.equal(priorityCreateProblem({ zone_code: ZONE, warehouse_priority_list: rows(100) }), null);
    assert.match(priorityCreateProblem({ zone_code: ZONE, warehouse_priority_list: rows(101) }), /at most 100/);
    assert.equal(priorityUpdateProblem({ zone_code: ZONE, warehouse_priority_list: rows(100, true) }), null);
    assert.match(priorityUpdateProblem({ zone_code: ZONE, warehouse_priority_list: rows(101, true) }), /at most 100/);
    assert.equal(priorityDeleteProblem({ warehouse_priority_list: rows(100) }), null);
    assert.match(priorityDeleteProblem({ warehouse_priority_list: rows(101) }), /at most 100/);
    assert.equal(parseOrder(Array.from({ length: 100 }, (_, i) => `W${i}`).join(',')).length, 100);
    assert.match(priorityCreateProblem({ zone_code: ZONE, warehouse_priority_list: rows(1), force: true }), /carries "force"/);
    assert.match(priorityUpdateProblem({ zone_code: ZONE, warehouse_priority_list: rows(1, true), confirm: true }), /carries "confirm"/);
    assert.match(priorityDeleteProblem({ warehouse_priority_list: rows(1), skipCheck: true }), /carries "skipCheck"/);
    assert.equal(parsePriorityRow(prRow({ city: '', area: null })).label, '北京');
    assert.equal(parsePriorityRow(prRow({ city: '', province: '' })).label, '东城区');
});

test('an unknown action is refused with its own words, before anything is read', async () => {
    const h = harness(() => { throw new Error('nothing should be sent'); });
    for (const o of [{ action: 'drop', zone: ZONE, order: 'WH-A,WH-B' }, { zone: ZONE, order: 'WH-A,WH-B' }]) {
        await assert.rejects(() => cmd.run({ ...o, execute: true }, h.ctx), (e) => usage(e) && /--action must be create, update or delete/.test(e.message), JSON.stringify(o));
    }
    assert.equal(h.seen.length, 0);
});

test('an item that is not an object is refused by the registry\'s check with its own words; a priority item with a non-text code or name is a changed answer; a site named empty in a preview is refused', async () => {
    const send = (path, b) => ({ method: 'POST', url: pathOf(path), body: JSON.stringify(b) });
    for (const [id, path] of [['warehouse.priority.create', CREATE], ['warehouse.priority.update', UPDATE]]) {
        for (const item of [null, 5, 'WH-A', ['WH-A']]) {
            assert.throws(() => assertWriteRequest(send(path, { zone_code: ZONE, warehouse_priority_list: [item] }), id), (e) => refused(e) && /item must be an object/.test(e.message), `${id}: ${JSON.stringify(item)}`);
        }
    }
    for (const bad of [{ wh_code: 5, wh_name: 'n' }, { wh_code: 'A', wh_name: 5 }, { wh_code: null, wh_name: 'n' }, { wh_code: 'A', wh_name: null }]) {
        assert.throws(() => parsePriorityRow(prRow({ warehouse_priority_list: [bad] })), mismatch, JSON.stringify(bad));
    }
    const h = harness(() => { throw new Error('nothing should be sent'); });
    await assert.rejects(() => cmd.run({ action: 'delete', zone: ZONE, site: '' }, h.ctx), usage);
    assert.equal(h.seen.length, 0);
});
