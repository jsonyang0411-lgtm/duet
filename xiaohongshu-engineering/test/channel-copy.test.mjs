// `channel-copy` (the 商品管理 list's 渠道商品 → 导入渠道品) against a simulated platform: the item list (main and channel), the stock list (for SKU ids), copy_channel_sku — an
// asynchronous task whose status is polled — and the channel list that gains the copies. Asserted: the page's body and the registry's hold on it, the ids held to the page's
// validator and to the account's main items, what is read before and after, the task followed with reads only, every outcome that is not clean (some ids failed, a task that failed,
// one still running, no task id, a copy nobody asked for), that no name is printed, and that nothing is sent without --execute, over HTTP, or twice. The account the command was
// built on has run no task of this kind: the finished task's answer is the shape of the page's code (result.extraJson {total, successCount, failCount, failData, failUrl}); the
// channel rows' orig_item_id was read on the real platform (2026-10-13).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    COPY_IDS_MAX, COPY_PATH, channelCopyProblem, copyBody, copyTaskVerdict, followCopyTask, judgeCopy, observedCopies, readChannelRows, readCopyIds, readMainItems, readMainSkus,
    requestedCopies, taskIdOf,
} from '../src/ark/channel-copy.mjs';
import { readTaskStatus } from '../src/ark/task-history.mjs';
import { assertWriteRequest, writeEntry } from '../src/write-guard.mjs';
import { isReadRequest } from '../src/read-guard.mjs';
import * as cmd from '../src/commands/channel-copy.mjs';
import { cli, fakeChrome } from './support/cli.mjs';
import { requireWriteTransport } from '../src/commands/named.mjs';
import { harness, mismatch, ok, usage } from './support/http-harness.mjs';

const P = '/api/edith/product/';
const [ITEMS, SKUS, COPY, STATUS] = ['search_item_v2', 'stock/search_sku', 'copy_channel_sku', 'query_task_status'].map((x) => P + x);
const id = (n) => `6ac${String(n).padStart(21, '0')}`;
const [I1, I2, I3] = [id(1), id(2), id(3)];
const [S1, S2, S3] = [id(11), id(12), id(13)];
const clone = (o) => JSON.parse(JSON.stringify(o));
const refused = (e) => e.code === 'WRITE_GUARD' && e.requestNotSent === true;
const pathOf = (p) => `https://ark.xiaohongshu.com${p}`;

const mainRow = (itemId, o = {}) => ({ item_id: itemId, item_name: 'SECRET-ITEM-NAME', deleted: false, is_channel: false, item_freeze: false, sku_count: 2, ...o });
const channelRow = (itemId, orig, o = {}) => ({ item_id: itemId, item_name: 'SECRET-CHANNEL-NAME', orig_item_id: orig, deleted: false, is_channel: true, ...o });
const skuRow = (skuId, itemId, o = {}) => ({
    skuId, itemId, skuName: 'SECRET-SKU-NAME', deleted: false, isChannel: false, itemFreeze: false, enableMultiWarehouse: false, unionType: 0, ipq: 1,
    baseStockInfos: [{ whcode: 'WH-A', stock: 5, reservedStock: 0 }], ...o,
});
const javaDate = 'Mon Jan 05 09:30:15 CST 2026';
const taskAnswer = (taskId, status, extra = null, result = {}) => ok({
    response: { success: true, msg: '', code: 200 },
    task: { id: taskId, status, progress: status === 3 ? 100 : 10, createTime: javaDate, totalCount: 0, finishedCount: 0, interrupted: false, result: status === 3 ? { msg: 'ok', success: true, code: 200, extraJson: JSON.stringify(extra ?? {}), ...result } : null },
});

/**
 * The simulated platform. `mains` are the main item rows, `skus` the stock rows, `channel` the channel rows. `copy` is what the import does: 'apply' (a new channel row per id —
 * per SKU in the SKU form — once the task is FINISHED), 'ignore' (the task finishes and nothing appears), 'partial' (the first id fails: no copy, a failure row), 'stray' (a copy of
 * something nobody asked for appears too). `statuses` are the polled statuses in turn (the last repeats); `task` replaces the finished answer's extraJson; `lag` hides the new rows
 * for that many channel list reads after the task.
 */
function platform({ mains = [mainRow(I1), mainRow(I2)], skus = [], channel = [], copy = 'apply', statuses = [1, 2, 3], task, answer, statusAnswer, lag = 0, taskId = 'TASK-1' } = {}) {
    const st = { channel: clone(channel), writes: [], statusReads: 0, channelReads: 0, mainReads: 0, wrote: false, lagLeft: 0, pending: [], created: [] };
    const handler = (r) => {
        if (r.pathname === ITEMS) {
            if (r.body.search_filter.is_channel) {
                st.channelReads += 1;
                if (st.wrote && statusReadsDone() && st.lagLeft > 0) { st.lagLeft -= 1; return pageOf(st.channel.filter((c) => !st.created.includes(c.item_id)), r.body); }
                return pageOf(st.channel, r.body);
            }
            st.mainReads += 1;
            const want = r.body.search_filter.item_ids ?? [];
            const rows = mains.filter((m) => want.includes(m.item_id));
            return rows.length ? ok({ items: rows, total: rows.length }) : ok({ total: 0 });
        }
        if (r.pathname === SKUS) {
            const codes = r.body.searchFilter.keywords.split('，');
            const rows = skus.filter((s) => codes.includes(s.skuId));
            return ok({ skus: rows, total: rows.length });
        }
        if (r.pathname === COPY) {
            st.writes.push({ body: r.body, rawBody: r.rawBody, method: r.method });
            st.wrote = true;
            if (answer) return answer;
            const ids = r.body.itemIds ?? r.body.skuIds;
            const originOf = (x) => (r.body.itemIds ? x : skus.find((s) => s.skuId === x).itemId);
            st.pending = ids.map((x, i) => ({ x, orig: originOf(x), n: i }));
            return ok(taskId === null ? {} : { taskId });
        }
        if (r.pathname === STATUS) {
            st.statusReads += 1;
            if (statusAnswer) return statusAnswer;
            const s = statuses[Math.min(st.statusReads - 1, statuses.length - 1)];
            if (s === 3) finish();
            const counts = copy === 'partial' ? { total: st.pending.length, successCount: st.pending.length - 1, failCount: 1, failData: [{ id: st.pending[0]?.x, name: 'SECRET-FAIL-NAME', message: '导入失败，商品已下架', extendAttrs: { errCode: '309' } }], failUrl: 'https://files.example/SECRET-FAILURE-FILE' }
                : { total: st.pending.length, successCount: st.pending.length, failCount: 0 };
            return taskAnswer(r.query.taskId, s, task ?? counts);
        }
        throw new Error(`unexpected request ${r.method} ${r.pathname}`);
    };
    const statusReadsDone = () => st.statusReads > 0 && st.created.length > 0;
    const finish = () => {
        if (st.created.length || copy === 'ignore') return;
        st.pending.forEach((p, i) => {
            if (copy === 'partial' && i === 0) return;
            const newId = `6ad${String(900 + st.created.length).padStart(21, '0')}`;
            st.created.push(newId);
            st.channel.push(channelRow(newId, p.orig));
        });
        if (copy === 'stray') { const newId = '6ad000000000000000000999'; st.created.push(newId); st.channel.push(channelRow(newId, id(77))); }
        st.lagLeft = lag;
    };
    return { st, handler };
}
const pageOf = (rows, body) => {
    const size = body.page_size;
    const from = (body.page_no - 1) * size;
    const slice = rows.slice(from, from + size);
    return slice.length || rows.length ? ok({ items: slice, total: rows.length }) : ok({ total: 0 });
};
const run = async (opts, cfg) => {
    const p = platform(cfg);
    const h = harness(p.handler);
    const out = await cmd.run({ 'item-id': [I1], execute: true, ...opts }, h.ctx);
    return { out, r: out.result, h, st: p.st };
};
const seq = (h) => h.seen.map((s) => `${s.method} ${s.pathname.replace('/api/edith/', '')}${s.body?.search_filter ? (s.body.search_filter.is_channel ? ':channel' : ':main') : ''}`);

// ════════ the request and the registry ════════

test('readCopyIds / copyBody: exactly one of items and SKUs; ids of 24 letters or digits, at most 30, none twice; the body is the page\'s — the ids, then isAsync true, then channel 2', () => {
    assert.deepEqual(readCopyIds({ itemIds: [` ${I1} `, I2] }), { form: 'item', ids: [I1, I2] });
    assert.deepEqual(readCopyIds({ skuIds: [S1] }), { form: 'sku', ids: [S1] });
    for (const bad of [{}, { itemIds: [I1], skuIds: [S1] }, { itemIds: ['short'] }, { itemIds: [`${I1}x`] }, { itemIds: ['6ac00000000000000000-001'] }, { itemIds: [I1, I1] }, { itemIds: [''] },
        { itemIds: Array.from({ length: COPY_IDS_MAX + 1 }, (_, i) => id(i)) }]) {
        assert.throws(() => readCopyIds(bad), usage, JSON.stringify(bad).slice(0, 80));
    }
    assert.equal(readCopyIds({ itemIds: Array.from({ length: COPY_IDS_MAX }, (_, i) => id(i)) }).ids.length, 30, '30 is the page\'s limit, not over it');
    assert.equal(JSON.stringify(copyBody({ form: 'item', ids: [I1, I2] })), `{"itemIds":["${I1}","${I2}"],"isAsync":true,"channel":2}`);
    assert.equal(JSON.stringify(copyBody({ form: 'sku', ids: [S1] })), `{"skuIds":["${S1}"],"isAsync":true,"channel":2}`);
    assert.equal(COPY_PATH, 'edith:/product/copy_channel_sku');
});

test('the registry holds the import to the page\'s form: itemIds or skuIds (not both), 1 to 30 ids of 24 letters or digits, none twice, isAsync exactly true, channel exactly 2, no other key and no "continue" flag', () => {
    const send = (b) => ({ method: 'POST', url: pathOf(COPY), body: JSON.stringify(b) });
    const good = { itemIds: [I1], isAsync: true, channel: 2 };
    assert.equal(assertWriteRequest(send(good), 'item.channel.copy').id, 'item.channel.copy');
    assert.equal(assertWriteRequest(send({ skuIds: [S1, S2], isAsync: true, channel: 2 }), 'item.channel.copy').id, 'item.channel.copy');
    assert.equal(assertWriteRequest(send({ itemIds: Array.from({ length: 30 }, (_, i) => id(i)), isAsync: true, channel: 2 }), 'item.channel.copy').id, 'item.channel.copy');
    for (const [bad, why] of [
        [{ ...good, skuIds: [S1] }, 'both lists'], [{ isAsync: true, channel: 2 }, 'neither list'], [{ ...good, itemIds: [] }, 'an empty list'], [{ ...good, itemIds: [I1, I1] }, 'an id twice'],
        [{ ...good, itemIds: ['short'] }, 'a short id'], [{ ...good, itemIds: [7] }, 'a numeric id'], [{ ...good, itemIds: I1 }, 'not a list'], [{ ...good, itemIds: Array.from({ length: 31 }, (_, i) => id(i)) }, '31 ids'],
        [{ ...good, isAsync: false }, 'the synchronous form'], [{ itemIds: [I1], channel: 2 }, 'no isAsync'], [{ ...good, isAsync: 'true' }, 'a text flag'], [{ ...good, channel: 1 }, 'another channel'],
        [{ itemIds: [I1], isAsync: true }, 'no channel'], [{ ...good, force: true }, 'a continue flag'], [{ ...good, ignoreWarning: true }, 'another flag'], [{ ...good, async: true }, 'another key'],
    ]) assert.throws(() => assertWriteRequest(send(bad), 'item.channel.copy'), refused, why);
    assert.equal(channelCopyProblem(good), null);
    const e = writeEntry('item.channel.copy');
    assert.deepEqual([e.risk, e.undo, e.live, e.read, e.keys], ['buyer-visible', null, null, 'items', ['itemIds', 'skuIds', 'isAsync', 'channel']]);
    assert.match(e.note, /不幂等/);
    assert.equal(isReadRequest('POST', COPY), false);
});

// ════════ what is read before ════════

test('readMainItems / readMainSkus / readChannelRows: the fields read must be there with their types; a row nobody asked for means the filter was ignored; orig_item_id may be absent (null)', () => {
    const items = readMainItems([mainRow(I1), mainRow(I2, { deleted: true })], [I1, I2]);
    assert.deepEqual([items.get(I1), items.get(I2).deleted], [{ itemId: I1, deleted: false, isChannel: false, frozen: false }, true]);
    assert.equal(readMainItems([], [I1]).size, 0);
    const bareRow = (k) => { const r = mainRow(I1); delete r[k]; return r; };
    for (const k of ['item_id', 'deleted', 'is_channel', 'item_freeze']) assert.throws(() => readMainItems([bareRow(k)], [I1]), mismatch, k);
    assert.throws(() => readMainItems([mainRow(I3)], [I1]), mismatch, 'a row of another item');
    assert.throws(() => readMainItems([mainRow(I1), mainRow(I1)], [I1]), mismatch);
    assert.throws(() => readMainItems('x', [I1]), mismatch);
    const skus = readMainSkus([skuRow(S1, I1), skuRow('OTHER-SKU', I3)], [S1]);
    assert.deepEqual([...skus.keys()], [S1]);
    assert.deepEqual(skus.get(S1), { skuId: S1, itemId: I1, deleted: false, isChannel: false, frozen: false });
    for (const k of ['itemId', 'deleted', 'isChannel', 'itemFreeze']) { const r = skuRow(S1, I1); delete r[k]; assert.throws(() => readMainSkus([r], [S1]), mismatch, k); }
    assert.deepEqual(readChannelRows([channelRow('C1', I1), channelRow('C2', null), { item_id: 'C3', deleted: true, is_channel: true }]).map((c) => [c.itemId, c.orig, c.deleted]), [['C1', I1, false], ['C2', null, false], ['C3', null, true]]);
    for (const bad of [[{ deleted: false, is_channel: true }], [{ item_id: 'C1', is_channel: true }], [{ item_id: 'C1', deleted: false, orig_item_id: 5, is_channel: true }], 'x',
        [{ item_id: 'C1', deleted: false }], [{ item_id: 'C1', deleted: false, is_channel: false }]]) assert.throws(() => readChannelRows(bad), mismatch, JSON.stringify(bad));
});

test('judgeCopy: every id must be a main item that is not deleted and not a channel item; the expected copies are counted per main item; existing copies and a frozen item are warnings, not refusals', () => {
    const main = readMainItems([mainRow(I1), mainRow(I2)], [I1, I2]);
    const channel = readChannelRows([channelRow('C1', I1), channelRow('C2', I1, { deleted: true }), channelRow('C3', I3)]);
    const j = judgeCopy({ form: 'item', ids: [I1, I2], main, channel });
    assert.deepEqual([j.expected, j.mainIds, j.existing], [{ [I1]: 1, [I2]: 1 }, [I1, I2], { [I1]: ['C1'] }]);
    assert.match(j.warnings[0], /1 of the requested main item\(s\) already have a channel item .*another one for each, not a replacement/);
    assert.ok(j.warnings.some((w) => /NOT idempotent/.test(w)));
    assert.ok(j.warnings.some((w) => /supply seller/.test(w)));
    assert.match(judgeCopy({ form: 'item', ids: [I1, I3], main, channel }).conflict, /1 of the item ids is not in the account's main items \(the 商品管理 list\): 6ac000000000000000000003 — a wrong id, or a channel item/);
    const gone = readMainItems([mainRow(I1, { deleted: true })], [I1]);
    assert.match(judgeCopy({ form: 'item', ids: [I1], main: gone, channel: [] }).conflict, /deleted: 6ac000000000000000000001/);
    const ch = readMainItems([mainRow(I1, { is_channel: true })], [I1]);
    assert.match(judgeCopy({ form: 'item', ids: [I1], main: ch, channel: [] }).conflict, /already channel items/);
    assert.ok(judgeCopy({ form: 'item', ids: [I1], main: readMainItems([mainRow(I1, { item_freeze: true })], [I1]), channel: [] }).warnings.some((w) => /frozen/.test(w)));
    // SKU form: one copy per SKU, counted by the main item the SKU belongs to
    const skus = readMainSkus([skuRow(S1, I1), skuRow(S2, I1), skuRow(S3, I2)], [S1, S2, S3]);
    assert.deepEqual(judgeCopy({ form: 'sku', ids: [S1, S2, S3], main: skus, channel: [] }).expected, { [I1]: 2, [I2]: 1 });
    assert.match(judgeCopy({ form: 'sku', ids: [S1, 'ZZZ'], main: skus, channel: [] }).conflict, /not in the account's main SKUs \(the common stock list\)/);
    // a SKU is named by its SKU id (not by the id of its item) in the refusals and warnings
    const flagged = readMainSkus([skuRow(S1, I1, { deleted: true }), skuRow(S2, I1, { isChannel: true }), skuRow(S3, I2, { itemFreeze: true })], [S1, S2, S3]);
    assert.match(judgeCopy({ form: 'sku', ids: [S1, S3], main: flagged, channel: [] }).conflict, new RegExp(`deleted: ${S1}:`));
    assert.match(judgeCopy({ form: 'sku', ids: [S2, S3], main: flagged, channel: [] }).conflict, new RegExp(`already channel SKUs .*: ${S2}$`));
    assert.ok(judgeCopy({ form: 'sku', ids: [S3], main: flagged, channel: [] }).warnings.some((w) => w.includes(`frozen (商品被禁售): ${S3}:`)));
});

// ════════ the read-back and the task ════════

test('observedCopies: the channel items that were not there before, by the main item they copy; a copy of something not asked for is a stray; a deleted new row does not count', () => {
    const before = new Set(['C1']);
    const after = readChannelRows([channelRow('C1', I1), channelRow('N1', I1), channelRow('N2', I2), channelRow('N3', id(77)), channelRow('N4', null), channelRow('N5', I2, { deleted: true })]);
    const o = observedCopies({ before, after, expected: { [I1]: 1, [I2]: 2 } });
    assert.deepEqual(o.observed, { newChannelItems: { [I1]: 1, [I2]: 1 } });
    assert.deepEqual(o.byMain, { [I1]: ['N1'], [I2]: ['N2'] });
    assert.deepEqual(o.strays, [{ itemId: 'N3', orig: id(77) }, { itemId: 'N4', orig: null }]);
    assert.deepEqual(requestedCopies({ [I1]: 1 }), { newChannelItems: { [I1]: 1 } });
    assert.equal(taskIdOf({ taskId: 'T-1' }), 'T-1');
    assert.equal(taskIdOf({ taskId: 77 }), '77');
    assert.equal(taskIdOf({ taskId: 1 }), '1', 'a task id of 1 is an id');
    for (const bad of [{}, null, { taskId: '' }, { taskId: 'a b' }, { taskId: 0 }, 'x']) assert.equal(taskIdOf(bad), null, JSON.stringify(bad));
});

test('followCopyTask: polls (as the page does, 800 ms) until FINISHED / TIMEOUT / EXCEPTION; the page\'s text status "DEFAULT" is not parsed and is polled again; it stops at the cap and says it did not settle', async () => {
    const sleeps = [];
    const sleep = async (ms) => { sleeps.push(ms); };
    const make = (list) => { let n = 0; return async () => list[Math.min(n++, list.length - 1)]; };
    const fin = taskAnswer('T', 3, { total: 2, successCount: 2, failCount: 0 }).data;
    const done = await followCopyTask({ readStatus: make([taskAnswer('T', 1).data, { task: { status: 'DEFAULT' } }, taskAnswer('T', 2).data, fin]), parse: readTaskStatus, taskId: 'T', sleep });
    assert.deepEqual([done.settled, done.polls, done.task.outcome, sleeps], [true, 4, 'finished-clean', [800, 800, 800]]);
    const never = await followCopyTask({ readStatus: make([taskAnswer('T', 2).data]), parse: readTaskStatus, taskId: 'T', sleep, maxPolls: 3 });
    assert.deepEqual([never.settled, never.polls, never.task.status.name], [false, 3, 'RUNNING']);
    const onlyDefault = await followCopyTask({ readStatus: make([{ task: { status: 'DEFAULT' } }]), parse: readTaskStatus, taskId: 'T', sleep, maxPolls: 2 });
    assert.deepEqual([onlyDefault.settled, onlyDefault.task], [false, null]);
    const timeout = await followCopyTask({ readStatus: make([taskAnswer('T', 4).data]), parse: readTaskStatus, taskId: 'T', sleep });
    assert.deepEqual([timeout.settled, timeout.task.outcome], [true, 'timeout']);
});

test('copyTaskVerdict: a timeout, an exception and a task whose every request failed are the task\'s own "no"; some failures, unreadable counts and a task still running are notes — failure rows by id and words only', () => {
    const parse = (status, extra, result) => readTaskStatus(taskAnswer('T', status, extra, result).data, { taskId: 'T' });
    const settled = (task) => ({ task, polls: 3, settled: true });
    assert.deepEqual(copyTaskVerdict(settled(parse(3, { total: 2, successCount: 2, failCount: 0 }))), { refused: null, notes: [] });
    assert.match(copyTaskVerdict(settled(parse(4))).refused, /timed out/);
    const exception = readTaskStatus({ response: { success: true }, task: { id: 'T', status: 5, createTime: javaDate, result: { msg: '服务异常', success: false, code: 500 } } }, { taskId: 'T' });
    assert.match(copyTaskVerdict(settled(exception)).refused, /failed: 服务异常/);
    const some = copyTaskVerdict(settled(parse(3, { total: 3, successCount: 2, failCount: 1, failData: [{ id: I2, name: 'SECRET', message: '商品已下架', extendAttrs: { errCode: '309' } }], failUrl: 'https://f/SECRET' })));
    assert.equal(some.refused, null);
    assert.match(some.notes[0], new RegExp(`1 of 3 failed: ${I2}: 商品已下架 \\[309\\] .*file of the failed rows; it is not downloaded`));
    assert.equal(/SECRET/.test(JSON.stringify(some)), false);
    const all = copyTaskVerdict(settled(parse(3, { total: 2, successCount: 0, failCount: 2, failData: [{ id: I1, message: 'x' }, { id: I2, message: 'y' }] })));
    assert.match(all.refused, /every request failed — 2 of 2 failed: .*: x；.*: y/);
    assert.match(copyTaskVerdict(settled(parse(3, null, {}))).notes[0], /no counts/);
    assert.match(copyTaskVerdict({ task: parse(2), polls: 75, settled: false }).notes[0], /still running after 75 reads.*do not send the import again/);
    assert.match(copyTaskVerdict({ task: null, polls: 1, settled: false }).notes[0], /still running after 1 read:/);
});

// ════════ the command ════════

test('preview: the exact request in either form, nothing read, nothing sent; NOT idempotent and no undo are said', async () => {
    const a = await run({ 'item-id': [I1, I2], execute: undefined });
    assert.equal(a.h.seen.length, 0);
    assert.deepEqual([a.r.executed, a.r.summary.overall, a.r.write.id, a.r.write.risk, a.r.write.undo, a.out.exitCode], [false, 'PREVIEW_ONLY', 'item.channel.copy', 'buyer-visible', null, 0]);
    assert.deepEqual(a.r.items[0].request.body, { itemIds: [I1, I2], isAsync: true, channel: 2 });
    assert.deepEqual([a.r.ids, a.r.count], [[I1, I2], 2]);
    assert.match(a.r.reach, /NOT idempotent.*no command that removes a channel item/);
    const s = await run({ 'item-id': undefined, 'sku-id': [S1], execute: undefined });
    assert.deepEqual(s.r.items[0].request.body, { skuIds: [S1], isAsync: true, channel: 2 });
    assert.equal(s.h.seen.length, 0);
});

test('execute, items: the rows and the channel list are read, ONE copy goes out as the page sends it, the task is polled until FINISHED, the channel list is read again → VERIFIED_SUCCESS', async () => {
    const { r, h, st, out } = await run({ 'item-id': [I1, I2] });
    assert.deepEqual(seq(h), ['POST product/search_item_v2:main', 'POST product/search_item_v2:channel', 'POST product/copy_channel_sku',
        'GET product/query_task_status', 'GET product/query_task_status', 'GET product/query_task_status', 'POST product/search_item_v2:channel']);
    assert.equal(h.seen[2].rawBody, `{"itemIds":["${I1}","${I2}"],"isAsync":true,"channel":2}`);
    assert.deepEqual(h.seen[0].body.search_filter, { card_type: 1, is_channel: false, item_ids: [I1, I2] });
    assert.deepEqual(h.seen[3].query, { taskId: 'TASK-1' });
    assert.equal(st.writes.length, 1);
    const it = r.items[0];
    assert.deepEqual([it.outcome, it.targetId, out.exitCode], ['VERIFIED_SUCCESS', 'TASK-1', 0]);
    assert.deepEqual(it.readBack.matched, ['newChannelItems']);
    assert.deepEqual(it.state.requested, { [I1]: 1, [I2]: 1 });
    assert.deepEqual(it.state.created, { [I1]: 1, [I2]: 1 });
    assert.deepEqual([it.readBack.info.task.status, it.readBack.info.task.outcome, it.readBack.info.task.counts, it.readBack.info.task.reads], ['FINISHED', 'finished-clean', { total: 2, success: 2, failed: 0 }, 3]);
    assert.equal('undo' in it, false);
    assert.equal(JSON.stringify(r).includes('SECRET'), false, 'no item name is printed');
    assert.equal(h.sleeps.filter((ms) => ms === 800).length, 2, 'the page\'s 800 ms between polls');
});

test('execute, SKUs: the SKU ids are looked up on the stock list, the copies are counted per main item (two SKUs of one item are two copies of it)', async () => {
    const skus = [skuRow(S1, I1), skuRow(S2, I1), skuRow(S3, I2)];
    const { r, h, st } = await run({ 'item-id': undefined, 'sku-id': [S1, S2, S3] }, { skus });
    assert.equal(h.seen[0].pathname, SKUS);
    assert.equal(h.seen[0].body.searchFilter.keywords, [S1, S2, S3].join('，'));
    assert.equal(h.seen[2].rawBody, `{"skuIds":["${S1}","${S2}","${S3}"],"isAsync":true,"channel":2}`);
    assert.equal(st.writes.length, 1);
    assert.equal(r.items[0].outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(r.items[0].state.requested, { [I1]: 2, [I2]: 1 });
});

test('a main item that already has a channel copy is sent anyway and said (a warning, not a refusal); only its NEW copies count', async () => {
    const { r, st } = await run({ 'item-id': [I1] }, { channel: [channelRow('6ad000000000000000000001', I1)] });
    assert.equal(r.items[0].outcome, 'VERIFIED_SUCCESS');
    assert.equal(st.writes.length, 1);
    assert.deepEqual(r.items[0].state.alreadyHadChannelItems, { [I1]: ['6ad000000000000000000001'] });
    assert.match(r.items[0].state.warnings[0], /already have a channel item/);
    assert.equal(r.items[0].state.channelItemsBefore, 1);
});

test('refused before sending (STATE_CONFLICT): an id that is not a main item or SKU, a deleted one, a channel one — nothing is written', async () => {
    const cases = [
        [{ 'item-id': [I3] }, {}, /not in the account's main items \(the 商品管理 list\)/],
        [{ 'item-id': [I1] }, { mains: [mainRow(I1, { deleted: true })] }, /deleted: /],
        [{ 'item-id': [I1] }, { mains: [mainRow(I1, { is_channel: true })] }, /already channel items/],
        [{ 'item-id': undefined, 'sku-id': [S1] }, { skus: [] }, /not in the account's main SKUs \(the common stock list\)/],
        [{ 'item-id': undefined, 'sku-id': [S1] }, { skus: [skuRow(S1, I1, { isChannel: true })] }, /already channel SKUs/],
        [{ 'item-id': undefined, 'sku-id': [S1] }, { skus: [skuRow(S1, I1, { deleted: true })] }, /deleted: /],
    ];
    for (const [o, cfg, re] of cases) {
        const { r, st, out, h } = await run(o, cfg);
        assert.equal(r.items[0].outcome, 'STATE_CONFLICT', JSON.stringify(o));
        assert.match(r.items[0].detail, re);
        assert.equal(st.writes.length, 0);
        assert.equal(h.seen.length, 1, 'one read: the channel list is not asked for when the ids are already refused');
        assert.equal(out.exitCode, 1);
    }
});

test('a task that finished with some failures is ACCEPTED_UNVERIFIED: what was created is counted, the failed ids and the platform\'s words are said, no name and no file link', async () => {
    const { r, out } = await run({ 'item-id': [I1, I2] }, { copy: 'partial' });
    const it = r.items[0];
    assert.equal(it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(it.readBack.mismatched, [{ field: 'newChannelItems', requested: { [I1]: 1, [I2]: 1 }, observed: { [I1]: 0, [I2]: 1 } }]);
    assert.match(it.detail, new RegExp(`1 of 2 failed: ${I1}: 导入失败，商品已下架 \\[309\\]`));
    assert.match(it.detail, /not downloaded/);
    assert.equal(/SECRET/.test(JSON.stringify(r)), false);
    assert.equal(out.exitCode, 1);
});

test('a task whose every request failed, or that timed out or failed, is FAILED with the platform\'s words — and the channel list is still read: nothing appeared', async () => {
    const all = await run({ 'item-id': [I1] }, { copy: 'ignore', task: { total: 1, successCount: 0, failCount: 1, failData: [{ id: I1, message: '类目不允许导入' }] } });
    assert.equal(all.r.items[0].outcome, 'FAILED');
    assert.match(all.r.items[0].detail, /every request failed — 1 of 1 failed: .*: 类目不允许导入/);
    assert.match(all.r.items[0].detail, /requested state was not reached/);
    const timeout = await run({ 'item-id': [I1] }, { copy: 'ignore', statuses: [1, 4] });
    assert.equal(timeout.r.items[0].outcome, 'FAILED');
    assert.match(timeout.r.items[0].detail, /timed out/);
    assert.equal(timeout.st.writes.length, 1);
});

test('a task still running after the wait is ACCEPTED_UNVERIFIED with its id and the reread command, never sent again; the copies are what the channel list shows', async () => {
    const { r, st, h } = await run({ 'item-id': [I1] }, { statuses: [2], copy: 'ignore' });
    const it = r.items[0];
    assert.equal(it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(it.detail, /still running after 75 reads.*do not send the import again/);
    assert.match(it.recheck, /xhs task-history --task-id TASK-1.*xhs items --channel.*not idempotent/s);
    assert.equal(st.writes.length, 1);
    assert.equal(h.sleeps.filter((ms) => ms === 800).length, 74);
});

test('an answer without a task id: the page\'s own failure message; the task cannot be followed, the channel list is the only evidence and the row is accepted, not verified', async () => {
    const { r, st } = await run({ 'item-id': [I1] }, { taskId: null, copy: 'ignore' });
    assert.equal(r.items[0].outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(r.items[0].detail, /no task id .*导入渠道商品失败，请稍后再试/);
    assert.equal(st.statusReads, 0);
    assert.equal(st.writes.length, 1);
});

test('the platform\'s own "no" for the status read is a missing piece of evidence, not the end: the channel list still decides; a login that is gone stops the run (exit 77)', async () => {
    const { r } = await run({ 'item-id': [I1] }, { statusAnswer: { code: 0, success: true, msg: 'ok', data: { response: { success: false, code: 500, msg: '[query task] long task is null' } } } });
    assert.equal(r.items[0].outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(r.items[0].detail, /status could not be read .*long task is null/);
    const p = platform({ copy: 'ignore' });
    const h = harness((rq) => (rq.pathname === STATUS ? { code: 401, success: false, msg: '登录已过期，请重新登录', data: null } : p.handler(rq)));
    const out = await cmd.run({ 'item-id': [I1], execute: true }, h.ctx);
    assert.equal(out.exitCode, 77);
    assert.equal(out.result.items[0].outcome, 'ACCEPTED_UNVERIFIED');
});

test('the channel list is an index that lags: the read-back waits and reads again (reads only), the task is NOT polled again, and the write is not repeated', async () => {
    const { r, st, h } = await run({ 'item-id': [I1] }, { lag: 2, statuses: [3] });
    assert.equal(r.items[0].outcome, 'VERIFIED_SUCCESS');
    assert.equal(r.items[0].readBack.reads, 3);
    assert.equal(st.statusReads, 1, 'a finished task is followed once');
    assert.equal(st.writes.length, 1);
    assert.deepEqual(h.sleeps, [2000, 2000]);
});

test('a copy nobody asked for appearing in the same window is reported as a side effect (CHANGED_WITH_SIDE_EFFECT), not hidden', async () => {
    const { r } = await run({ 'item-id': [I1] }, { copy: 'stray' });
    assert.equal(r.items[0].outcome, 'CHANGED_WITH_SIDE_EFFECT');
    assert.match(r.items[0].readBack.sideEffects[0], new RegExp(`new channel item 6ad000000000000000000999 appeared .*copies ${id(77)}`));
});

test('the platform saying no is FAILED with its words and no read-back; a read that cannot be judged stops the import before anything is sent', async () => {
    const no = await run({ 'item-id': [I1] }, { answer: { code: 400, success: false, msg: '您没有导入渠道商品的权限' } });
    assert.deepEqual([no.r.items[0].outcome, no.out.exitCode, no.st.statusReads], ['FAILED', 1, 0]);
    assert.match(no.r.items[0].detail, /您没有导入渠道商品的权限/);
    const bad = mainRow(I1); delete bad.is_channel;
    for (const cfg of [{ mains: [bad] }, { mains: [mainRow(I1), mainRow(I3)], skus: [] }]) {
        const { r, st } = await run({ 'item-id': [I1] }, cfg);
        if (cfg.mains.length === 1) assert.deepEqual([r.items[0].outcome, r.items[0].notSent, st.writes.length], ['FAILED', true, 0]);
    }
});

test('every request of the command is made as itemark, the application of the page', async () => {
    const p = platform();
    const h = harness(p.handler);
    const apps = [];
    const make = h.ctx.transportFactory;
    h.ctx.transportFactory = (...a) => {
        const t = make(...a);
        const request = t.request.bind(t);
        t.request = (rq, opts) => { apps.push(opts?.app); return request(rq, opts); };
        return t;
    };
    await cmd.run({ 'item-id': [I1], execute: true }, h.ctx);
    assert.equal(apps.length, 7);
    assert.deepEqual([...new Set(apps)], ['itemark']);
});

test('usage is checked before anything is read or sent; an import goes over direct HTTP only as its acceptance run (an XYS app\'s: unsigned)', async () => {
    const bad = [{ 'item-id': undefined }, { 'item-id': [I1], 'sku-id': [S1] }, { 'item-id': ['short'] }, { 'item-id': [I1, I1] }, { 'item-id': Array.from({ length: 31 }, (_, i) => id(i)) }];
    for (const o of bad) {
        const h = harness(() => { throw new Error('nothing should be sent'); });
        await assert.rejects(() => cmd.run({ execute: true, ...o }, h.ctx), usage, JSON.stringify(o).slice(0, 60));
        assert.equal(h.seen.length, 0);
    }
    const good = { 'item-id': [I1], execute: true };
    const h = harness(() => { throw new Error('nothing should be sent'); });
    await assert.rejects(() => cmd.run({ ...good, transport: 'http' }, h.ctx), usage);
    assert.deepEqual([h.seen.length, h.notes], [0, []]);
    const h2 = harness(() => { throw new Error('nothing should be sent'); });
    h2.ctx.env = { XHS_TRANSPORT: 'http' };
    await assert.rejects(() => cmd.run(good, h2.ctx), usage);
    const h3 = harness(() => { throw new Error('nothing should be sent'); });
    assert.deepEqual(requireWriteTransport({ transport: 'http', 'http-acceptance': true }, { env: {} }, { write: 'item.channel.copy', app: 'itemark' }), { transport: 'http', acceptanceRun: true, unsigned: true }, 'an XYS app\'s write goes over HTTP only as its acceptance run, unsigned (authorized 2026-10-19)');
    assert.equal(h2.seen.length + h3.seen.length, 0);
});

test('through the CLI: bad options exit 2 without touching the browser; the preview needs no browser; the command is listed', async () => {
    const chrome = await fakeChrome();
    try {
        for (const argv of [['channel-copy'], ['channel-copy', '--item-id', 'short'], ['channel-copy', '--item-id', I1, '--sku-id', S1]]) {
            assert.equal((await cli(argv, { XHS_CDP_ENDPOINT: chrome.endpoint })).code, 2, argv.join(' '));
        }
        const pre = await cli(['channel-copy', '--item-id', `${I1},${I2}`], { XHS_CDP_ENDPOINT: chrome.endpoint });
        assert.equal(pre.code, 0);
        assert.deepEqual(JSON.parse(pre.stdout).items[0].request.body, { itemIds: [I1, I2], isAsync: true, channel: 2 });
        assert.equal(chrome.count(), 0);
        assert.equal((await cli(['channel-copy', '--item-id', I1, '--execute', '--transport', 'http'], { XHS_CDP_ENDPOINT: chrome.endpoint })).code, 2);
        assert.equal(chrome.count(), 0);
        assert.match((await cli(['--help'], {})).stdout, /\n  channel-copy /);
        assert.match((await cli(['channel-copy', '--help'], {})).stdout, /NOT idempotent/);
    } finally { await chrome.close(); }
});

test('a platform confirmation (a 402 with a dialog) is FAILED with the platform\'s words, the dialog is shown, no task is followed and nothing is sent again — this tool has no continue request', async () => {
    const { r, st, out } = await run({ 'item-id': [I1] }, { answer: { code: 402, success: false, msg: '库存与仓库的关系有风险，请确认', data: { reject_dialog: { title: '确认继续？', content: '该操作有风险', operations: [{ code: 'CONTINUE', text: '继续提交' }, { code: 'CANCEL', text: '取消' }] } } } });
    const it = r.items[0];
    assert.deepEqual([it.outcome, it.answer.code, st.writes.length, st.statusReads, out.exitCode], ['FAILED', 402, 1, 0, 1]);
    assert.match(it.detail, /asked for a confirmation: 确认继续？ — 该操作有风险; this tool never sends the continue request/);
    assert.equal(it.platformDialog.operations[0].text, '继续提交');
});

test('an empty site name is refused, not read as the default site', async () => {
    const h = harness(() => { throw new Error('nothing should be sent'); });
    await assert.rejects(() => cmd.run({ 'item-id': [I1], execute: true, site: '' }, h.ctx), usage);
    assert.equal(h.seen.length, 0);
});

test('readMainSkus skips rows that are not SKU rows, refuses a list that is not a list and a SKU named twice; itemRows reads an omitted list as empty only at a total of 0', () => {
    assert.deepEqual([...readMainSkus([null, 5, 'x', skuRow('OTHER', I3), skuRow(S1, I1)], [S1]).keys()], [S1]);
    assert.throws(() => readMainSkus('x', [S1]), mismatch);
    assert.throws(() => readMainSkus({ skus: [] }, [S1]), mismatch);
    assert.throws(() => readMainSkus([skuRow(S1, I1), skuRow(S1, I1)], [S1]), mismatch);
    assert.deepEqual(cmd.itemRows({ total: 0 }, 'x'), []);
    assert.deepEqual(cmd.itemRows({ items: [{ item_id: I1 }], total: 0 }, 'x'), [{ item_id: I1 }], 'a list that is there is read, whatever the total says');
    assert.deepEqual(cmd.itemRows({ items: [], total: 4 }, 'x'), []);
    for (const bad of [{ total: 3 }, {}, null, 'x', { items: 'x' }]) assert.throws(() => cmd.itemRows(bad, 'x'), mismatch, JSON.stringify(bad));
});

test('followCopyTask refuses a status answer that is not an object (a changed answer, not "still running"); copyTaskVerdict reads a final task that did not settle as running, and "0 of 0 failed" with failure rows is not "every request failed"', async () => {
    await assert.rejects(() => followCopyTask({ readStatus: async () => null, parse: readTaskStatus, taskId: 'T', sleep: async () => {} }), mismatch);
    await assert.rejects(() => followCopyTask({ readStatus: async () => 'x', parse: readTaskStatus, taskId: 'T', sleep: async () => {} }), mismatch);
    const finalTask = readTaskStatus(taskAnswer('T', 3, { total: 2, successCount: 2, failCount: 0 }).data, { taskId: 'T' });
    assert.match(copyTaskVerdict({ task: finalTask, polls: 3, settled: false }).notes[0], /still running after 3 reads/);
    const zero = readTaskStatus(taskAnswer('T', 3, { total: 0, successCount: 0, failCount: 0, failData: [{ id: I1, message: '商品已下架' }] }).data, { taskId: 'T' });
    assert.equal(zero.outcome, 'finished-with-failures');
    const v = copyTaskVerdict({ task: zero, polls: 1, settled: true });
    assert.equal(v.refused, null);
    assert.match(v.notes[0], /some failed: .*商品已下架|0 of 0 failed: .*商品已下架/);
});

test('the channel list is read as the page reads it (100 a page, from page 1, the channel tab of all): 5000 rows are judged on, 5001 are refused; the stock list of SKU ids is page 1 of at least 20', async () => {
    const rowsOf = (n) => Array.from({ length: n }, (_, i) => channelRow(`6ad${String(i).padStart(21, '0')}`, null));
    const full = await run({ 'item-id': [I1] }, { channel: rowsOf(5000) });
    assert.equal(full.st.writes.length, 1, '5000 rows are 50 pages: complete');
    assert.deepEqual([full.h.seen[1].body.page_size, full.h.seen[1].body.page_no, full.h.seen[1].body.search_filter], [100, 1, { card_type: 1, is_channel: true }]);
    const over = await run({ 'item-id': [I1] }, { channel: rowsOf(5001) });
    assert.deepEqual([over.r.items[0].outcome, over.r.items[0].notSent, over.st.writes.length], ['FAILED', true, 0]);
    assert.match(over.r.items[0].detail, /channel item list could not be read completely/);
    const few = await run({ 'item-id': undefined, 'sku-id': [S1] }, { skus: [skuRow(S1, I1)] });
    assert.deepEqual([few.h.seen[0].body.pageNo, few.h.seen[0].body.pageSize], [1, 20]);
    const ids = Array.from({ length: 30 }, (_, i) => id(100 + i));
    const thirty = await run({ 'item-id': undefined, 'sku-id': ids }, { skus: ids.map((x) => skuRow(x, I1)) });
    assert.deepEqual([thirty.h.seen[0].body.pageNo, thirty.h.seen[0].body.pageSize], [1, 30]);
    assert.equal(thirty.r.items[0].outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(thirty.r.items[0].state.requested, { [I1]: 30 });
});

test('a channel list that keeps lagging past the three re-reads is ACCEPTED_UNVERIFIED with the waits it made, and the write is still sent once; the header names the form of the import', async () => {
    const { r, st, h } = await run({ 'item-id': [I1] }, { lag: 9 });
    assert.equal(r.items[0].outcome, 'ACCEPTED_UNVERIFIED');
    assert.equal(r.items[0].readBack.reads, 4);
    assert.deepEqual(h.sleeps.filter((ms) => ms === 2000), [2000, 2000, 2000]);
    assert.equal(st.writes.length, 1);
    assert.equal(r.form, '商品维度导入 (itemIds)');
    const sku = await run({ 'item-id': undefined, 'sku-id': [S1], execute: undefined });
    assert.equal(sku.r.form, '规格维度导入 (skuIds)');
});

test('a site named empty in a preview is refused by the command itself (the preview builds no transport)', async () => {
    const h = harness(() => { throw new Error('nothing should be sent'); });
    await assert.rejects(() => cmd.run({ 'item-id': [I1], site: '' }, h.ctx), usage);
    assert.equal(h.seen.length, 0);
});

test('followCopyTask reads at most 40 times by default (the command passes its own cap) and the expected counts are listed in the order of the main item ids', async () => {
    let reads = 0;
    const out = await followCopyTask({ readStatus: async () => { reads += 1; return taskAnswer('T', 2).data; }, parse: readTaskStatus, taskId: 'T', sleep: async () => {} });
    assert.deepEqual([out.settled, out.polls, reads], [false, 40, 40]);
    const main = readMainItems([mainRow(I1), mainRow(I2)], [I2, I1]);
    assert.deepEqual(Object.keys(judgeCopy({ form: 'item', ids: [I2, I1], main, channel: [] }).expected), [I1, I2]);
});
