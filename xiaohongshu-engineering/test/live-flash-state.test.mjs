// `live-flash-state` (暂停 / 继续 / 删除 one 直播间秒杀) against a simulated platform that copies what the page code says for each of the three generations of the page (the account has no
// 直播间秒杀, so no row has been seen: every row shape is the page's, with made-up values; the cut_flow answer {hit} and the empty lists are what the real platform answered). What is
// asserted: the two gray reads and the list each generation reads, the page's rule per generation, the request (a PUT with the id in the path, or the DELETE), that nothing is sent
// unless the page offers the button, every outcome that is not clean, and that no continue / bypass flag can be sent.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    FLASH_GENERATIONS, cutFlowQuery, flashActivePath, flashConfirm, flashLookupQuery, groupPath, judgeFlashRow, lookupFlash, parseFlashRow, readFlashGeneration,
} from '../src/ark/promotion-state.mjs';
import { assertWriteRequest, writeEntry } from '../src/write-guard.mjs';
import { buildRequest } from '../src/request.mjs';
import { getSite } from '../src/sites.mjs';
import * as cmd from '../src/commands/live-flash-state.mjs';
import { NOW, harness, mismatch, ok, usage } from './support/http-harness.mjs';

const NOW_S = Math.floor(NOW.getTime() / 1000);
const GID = '7101234567890123';
const ark = getSite('ark');
const guardRefused = (e) => e.code === 'WRITE_GUARD' && e.requestNotSent === true;
const PERSONAL = { create_audit_name: 'OPERATOR-NAME-Z', seller_id: 'SELLER-ID-77', item_name: 'ITEM-TITLE-ALPHA', item_images: ['https://img.example/f-1.png'], host_ids: ['ANCHOR-ID-9'], task_result: '{"message":"TASK-TEXT-1"}' };

const flashRow = (over = {}) => ({ id: GID, group_name: 'FLASH-NAME-QX', status: 1, start_time: NOW_S - 3600, end_time: NOW_S + 3600, item_count: 1, min_price: 9.9, promotion_stock: 5, create_time: NOW_S - 86400, ...PERSONAL, ...over });

const CUT = '/api/edith/live-flash/cut_flow';
const GROUP = '/api/edith/live-flash/group';
const activePathOf = (id) => `/api/edith/live-flash/group/${id}/active`;
const DELETE_OF = (id) => `/api/edith/promotion/group/${id}`;

/**
 * The simulated platform. `generation`: 'v3' (FlashV3 hit), 'classic' (FlashV3 no, Flash hit), 'legacy' (neither). `rows` are wire rows. `apply`: 'real' | 'none'. `deleteMoves`: a delete
 * leaves the row in 历史已结束活动 as 已结束 (status 3) instead of removing it. `lag`: list reads after a write that still show the old rows. `answer`: replaces the write's answer.
 */
function platform({ generation = 'v3', rows = [], apply = 'real', deleteMoves = false, lag = 0, answer, cut } = {}) {
    const st = { rows: rows.map((r) => ({ ...r })), old: null, stale: 0, writes: [], reads: [] };
    const hit = { FlashV3: generation === 'v3', Flash: generation === 'classic' };
    const handler = (r) => {
        if (r.method === 'GET' && r.pathname === CUT) {
            st.reads.push(r.query);
            if (cut) return cut(r);
            return ok({ hit: hit[r.query.scene] });
        }
        if (r.method === 'GET' && r.pathname === GROUP) {
            st.reads.push(r.query);
            const useOld = st.stale > 0 && st.old;
            if (st.stale > 0) st.stale -= 1;
            let list = useOld ? st.old : st.rows;
            if (r.query.frontend_version === '1') {
                list = r.query.status === '3' ? list.filter((x) => x.status === 3) : list.filter((x) => x.status !== 3);
                if (r.query.group_keyword) list = list.filter((x) => String(x.id) === r.query.group_keyword);
            }
            const per = Number(r.query.page_size ?? 10);
            const no = Number(r.query.page_no ?? 1);
            return ok({ groups: list.slice((no - 1) * per, no * per), total: list.length });
        }
        if (r.method === 'PUT' && /\/api\/edith\/live-flash\/group\/[^/]+\/active$/.test(r.pathname)) {
            st.writes.push({ kind: 'put', pathname: r.pathname, rawBody: r.rawBody, body: r.body, headers: r.headers });
            if (answer) return answer;
            st.old = st.rows.map((x) => ({ ...x }));
            st.stale = lag;
            if (apply === 'real') for (const x of st.rows) if (activePathOf(x.id) === r.pathname) x.status = r.body.action === 'offline' ? 2 : 1;
            return ok({});
        }
        if (r.method === 'DELETE' && r.pathname.startsWith('/api/edith/promotion/group/')) {
            st.writes.push({ kind: 'delete', pathname: r.pathname, rawBody: r.rawBody, search: r.search, headers: r.headers });
            if (answer) return answer;
            st.old = st.rows.map((x) => ({ ...x }));
            st.stale = lag;
            if (apply === 'real') {
                if (deleteMoves) for (const x of st.rows) { if (DELETE_OF(x.id) === r.pathname) x.status = 3; }
                else st.rows = st.rows.filter((x) => DELETE_OF(x.id) !== r.pathname);
            }
            return ok({});
        }
        throw new Error(`unexpected request ${r.method} ${r.pathname}`);
    };
    return { st, handler };
}

async function run(opts, cfg = {}, ctxOver = {}) {
    const p = platform(cfg);
    const h = harness(p.handler);
    const out = await cmd.run({ 'group-id': GID, ...opts }, { ...h.ctx, ...ctxOver });
    return { out, r: out.result, it: out.result.items?.[0], h, st: p.st };
}
const seq = (h) => h.seen.map((s) => `${s.method} ${s.pathname.replace('/api/edith/', '')}`);
const V3 = 'GET live-flash/cut_flow';
const LIST = 'GET live-flash/group';

// ════════ the pure parts ════════

test('the lookups: the V3 manage page\'s request in its two tabs (有效活动 asks status 4, 历史已结束活动 status 3), the classic list\'s own request without a status; the gray reads are the page\'s', () => {
    assert.deepEqual(Object.entries(flashLookupQuery({ generation: 'v3', id: GID, tab: 'active', page: 1 })), [['group_keyword', GID], ['status', 4], ['page_no', 1], ['page_size', 10], ['frontend_version', 1]]);
    assert.equal(flashLookupQuery({ generation: 'v3', id: GID, tab: 'ended', page: 2 }).status, 3);
    for (const g of ['classic', 'legacy']) assert.deepEqual(Object.entries(flashLookupQuery({ generation: g, id: GID, tab: 'all', page: 3 })), [['keyword', ''], ['page_no', 3], ['page_size', 10]]);
    assert.throws(() => flashLookupQuery({ generation: 'v3', id: GID, tab: 'all', page: 1 }), usage);
    assert.throws(() => flashLookupQuery({ generation: 'v4', id: GID, tab: 'all', page: 1 }), usage);
    assert.throws(() => flashLookupQuery({ generation: 'v3', id: 'display', tab: 'active', page: 1 }), usage);
    assert.deepEqual(cutFlowQuery('FlashV3'), { scene: 'FlashV3' });
    assert.deepEqual(cutFlowQuery('Flash'), { scene: 'Flash' });
    assert.throws(() => cutFlowQuery('Other'), usage);
    assert.equal(flashActivePath(GID), `edith:/live-flash/group/${GID}/active`);
    assert.deepEqual(FLASH_GENERATIONS.v3.tabs, ['active', 'ended']);
    assert.deepEqual([FLASH_GENERATIONS.classic.tabs, FLASH_GENERATIONS.legacy.tabs], [['all'], ['all']]);
});

test('parseFlashRow: id and status 0-3 are what every generation\'s buttons read; anything else is SCHEMA_MISMATCH; the seller\'s other data is not carried', () => {
    const r = parseFlashRow(flashRow({ status: 2 }));
    assert.deepEqual([r.kind, r.id, r.idText, r.status, r.statusName], ['live-flash', GID, GID, 2, '已暂停']);
    assert.equal(Object.hasOwn(r, 'name'), false, 'the name of a 直播间秒杀 (or its item\'s title) is not read');
    assert.equal(parseFlashRow({ id: 7101234567, status: 0 }).id, 7101234567);
    for (const bad of [flashRow({ status: 4 }), flashRow({ status: '1' }), flashRow({ status: null }), flashRow({ id: '' }), flashRow({ id: 'display' }), 'text', null, [flashRow()]]) {
        assert.throws(() => parseFlashRow(bad), mismatch, JSON.stringify(bad));
    }
    const text = JSON.stringify(r);
    for (const v of [...Object.values(PERSONAL).flat(), 'FLASH-NAME-QX']) assert.equal(text.includes(String(v)), false, String(v));
});

test('judgeFlashRow by generation: V3 pauses 未开始 and 进行中; the classic list and the oldest page only 进行中; 继续 only for 已暂停; 已结束 neither; 删除 always', () => {
    const row = (status) => parseFlashRow(flashRow({ status }));
    for (const g of ['v3', 'classic', 'legacy']) {
        assert.equal(judgeFlashRow(row(1), 'pause', g).go, true, `${g} pause 进行中`);
        assert.equal(judgeFlashRow(row(2), 'pause', g).atDesired, true, `${g} pause 已暂停`);
        assert.equal(judgeFlashRow(row(3), 'pause', g).code, 'ended', `${g} pause 已结束`);
        assert.equal(judgeFlashRow(row(2), 'continue', g).go, true, `${g} continue 已暂停`);
        assert.equal(judgeFlashRow(row(1), 'continue', g).atDesired, true, `${g} continue 进行中`);
        assert.equal(judgeFlashRow(row(0), 'continue', g).atDesired, true, `${g} continue 未开始`);
        assert.equal(judgeFlashRow(row(3), 'continue', g).code, 'ended', `${g} continue 已结束`);
        for (const status of [0, 1, 2, 3]) assert.equal(judgeFlashRow(row(status), 'delete', g).go, true, `${g} delete ${status}`);
    }
    assert.equal(judgeFlashRow(row(0), 'pause', 'v3').go, true, 'V3 offers 暂停 for a 未开始 one');
    for (const g of ['classic', 'legacy']) {
        const x = judgeFlashRow(row(0), 'pause', g);
        assert.equal(x.code, 'not-offered', g);
        assert.match(x.conflict, /switch is disabled for a 未开始/);
    }
    assert.throws(() => judgeFlashRow(row(1), 'end', 'v3'), usage);
    assert.throws(() => judgeFlashRow(row(1), 'pause', 'v9'), usage);
});

test('the page\'s confirm texts, word for word, per generation', () => {
    assert.deepEqual(flashConfirm('pause', 'v3'), { title: '确认暂停？', text: '暂停后可再次手动继续。' });
    assert.deepEqual(flashConfirm('continue', 'v3'), { title: '确认继续？', text: '继续后可再次手动暂停。' });
    assert.deepEqual(flashConfirm('delete', 'v3'), { title: '确认删除？', text: '删除后该直播间秒杀将结束，且不可恢复。' });
    assert.deepEqual(flashConfirm('pause', 'classic'), { title: '您确定要暂停该秒杀商品吗？', text: '暂停后可再次恢复' });
    assert.deepEqual(flashConfirm('continue', 'classic'), { title: '您确定要继续该秒杀商品吗？', text: '' });
    assert.deepEqual(flashConfirm('delete', 'classic'), { title: '您确定要删除该秒杀商品吗？', text: '删除后需重新配置秒杀规则' });
    assert.deepEqual(flashConfirm('pause', 'legacy'), { title: '确认暂停?', text: '' });
    assert.deepEqual(flashConfirm('delete', 'legacy'), { title: '确认删除?', text: '' });
    assert.throws(() => flashConfirm('end', 'v3'), usage);
});

test('readFlashGeneration asks FlashV3 first and Flash only when FlashV3 is not hit, as the page does', async () => {
    const calls = [];
    const make = (v3, flash) => async (path, spec) => { calls.push(spec.query.scene); return { data: { hit: spec.query.scene === 'FlashV3' ? v3 : flash } }; };
    assert.deepEqual(await readFlashGeneration({ read: make(true, true) }), { generation: 'v3', v3: true, flash: null });
    assert.deepEqual(calls, ['FlashV3']);
    calls.length = 0;
    assert.deepEqual(await readFlashGeneration({ read: make(false, true) }), { generation: 'classic', v3: false, flash: true });
    assert.deepEqual(calls, ['FlashV3', 'Flash']);
    assert.equal((await readFlashGeneration({ read: make(false, false) })).generation, 'legacy');
    await assert.rejects(() => readFlashGeneration({ read: async () => ({ data: { hit: 'yes' } }) }), mismatch);
    await assert.rejects(() => readFlashGeneration({ read: async () => ({ data: {} }) }), mismatch);
});

test('lookupFlash reads the tabs of the generation in order and says where the row was found; a row with an id of another activity is not it', async () => {
    const pages = [];
    const read = async (path, spec) => {
        pages.push({ ...spec.query });
        const q = spec.query;
        const rows = q.status === 3 ? [{ id: GID, status: 3 }] : [{ id: '7100000000000001', status: 1 }];
        return { data: { groups: rows, total: rows.length } };
    };
    const ended = await lookupFlash({ read, id: GID, generation: 'v3' });
    assert.deepEqual([ended.row.id, ended.row.status, ended.tab, ended.complete], [GID, 3, 'ended', true]);
    assert.deepEqual(pages.map((p) => p.status), [4, 3]);
    const none = await lookupFlash({ read: async () => ({ data: { groups: [], total: 0 } }), id: GID, generation: 'classic' });
    assert.deepEqual([none.row, none.tab, none.complete], [null, null, true]);
    await assert.rejects(() => lookupFlash({ read, id: GID, generation: 'v9' }), usage);
});

// ════════ the guard ════════

const putReq = (id, body) => buildRequest({ site: ark, path: flashActivePath(id), method: 'PUT', body });

test('the registry passes the PUT the command builds and the DELETE of the shared write; and refuses a word of our own, an extra key, another path, another method', () => {
    for (const action of ['offline', 'online']) assert.equal(assertWriteRequest(putReq(GID, { action }), 'live_flash.group.active').id, 'live_flash.group.active');
    assert.equal(assertWriteRequest(buildRequest({ site: ark, path: groupPath(GID), method: 'DELETE' }), 'promotion.group.delete').id, 'promotion.group.delete');
    const e = writeEntry('live_flash.group.active');
    assert.deepEqual([e.risk, e.undo, e.live, e.method, e.path, e.read], ['buyer-visible', 'self', null, 'PUT', '/api/edith/live-flash/group/*/active', 'live-flash']);
    for (const [body, re, why] of [
        [{ action: 'pause' }, /action must be "offline"/, 'a word of our own'], [{ action: 'ONLINE' }, /action must be/, 'a capital'], [{}, /action must be/, 'no action'], [{ action: undefined }, /action must be/, 'undefined'],
        [{ action: 'offline', force: true }, /force/, 'a bypass flag'], [{ action: 'offline', confirmDelivery: true }, /confirmDelivery/, 'the delivery flag of another write'],
        [{ action: 'online', groupId: GID }, /groupId/, 'the id twice'],
    ]) assert.throws(() => assertWriteRequest(putReq(GID, body), 'live_flash.group.active'), (er) => guardRefused(er) && re.test(er.message), why);
    for (const id of ['display', 'x', 'a%2Fb']) {
        assert.throws(() => assertWriteRequest({ method: 'PUT', url: `https://ark.xiaohongshu.com/api/edith/live-flash/group/${id}/active`, body: '{"action":"offline"}' }, 'live_flash.group.active'), (er) => guardRefused(er) && /activity id in the path/.test(er.message), id);
    }
    assert.throws(() => assertWriteRequest(buildRequest({ site: ark, path: flashActivePath(GID), method: 'POST', body: { action: 'offline' } }), 'live_flash.group.active'), (er) => guardRefused(er) && /PUT/.test(er.message), 'POST');
    assert.throws(() => assertWriteRequest(buildRequest({ site: ark, path: `edith:/live-flash/group/${GID}`, method: 'PUT', body: { action: 'offline' } }), 'live_flash.group.active'), guardRefused, 'the edit path');
    assert.throws(() => assertWriteRequest(buildRequest({ site: ark, path: 'edith:/live-flash/group', method: 'POST', body: { action: 'offline' } }), 'live_flash.group.active'), guardRefused, 'the create path');
    assert.throws(() => assertWriteRequest({ method: 'PUT', url: `https://ark.xiaohongshu.com/api/edith/live-flash/group/${GID}/active?force=1`, body: '{"action":"offline"}' }, 'live_flash.group.active'), (er) => guardRefused(er) && /carries the query force/.test(er.message), 'a query');
});

// ════════ the command: preview ════════

test('preview: nothing is read, nothing is sent; the exact request, the page\'s confirm texts of the three generations, the effect, the way back', async () => {
    for (const [action, write, method, path, body, undo] of [
        ['pause', 'live_flash.group.active', 'PUT', activePathOf(GID), { action: 'offline' }, `xhs live-flash-state --group-id ${GID} --action continue --execute`],
        ['continue', 'live_flash.group.active', 'PUT', activePathOf(GID), { action: 'online' }, `xhs live-flash-state --group-id ${GID} --action pause --execute`],
        ['delete', 'promotion.group.delete', 'DELETE', DELETE_OF(GID), undefined, undefined],
    ]) {
        const { out, r, it, h } = await run({ action }, {});
        assert.equal(h.seen.length, 0, action);
        assert.deepEqual([r.executed, out.exitCode, r.write.id, r.write.risk, r.write.validatedLive, r.summary.overall], [false, 0, write, 'buyer-visible', false, 'PREVIEW_ONLY'], action);
        assert.deepEqual([it.request.method, it.request.url], [method, `https://ark.xiaohongshu.com${path}`], action);
        assert.deepEqual(it.request.body, body, action);
        assert.equal(it.undo, undo, action);
        assert.deepEqual(Object.keys(r.confirm), ['v3', 'classic', 'legacy']);
        assert.match(r.effect, /买家可见/);
        const sent = { method: it.request.method, url: it.request.url, body: body === undefined ? undefined : JSON.stringify(body) };
        assert.equal(assertWriteRequest(sent, write).id, write, action);
    }
    const del = await run({ action: 'delete' }, {});
    assert.match(del.r.effect, /不可恢复/);
    assert.equal(del.r.confirm.v3.text, '删除后该直播间秒杀将结束，且不可恢复。');
});

test('usage: unknown actions, a bad id, --show with --execute, http for a write — refused before anything is read or sent', async () => {
    for (const [opts, ctxOver] of [
        [{ action: 'end' }, {}], [{ action: undefined }, {}], [{ action: 'pause', 'group-id': 'display' }, {}], [{ action: 'pause', show: true, execute: true }, {}],
        [{ action: 'pause', execute: true, transport: 'http' }, {}], [{ action: 'delete', execute: true, transport: 'http' }, {}], [{ action: 'pause', execute: true }, { env: { XHS_TRANSPORT: 'http' } }],
        [{ action: 'pause', execute: true, 'http-acceptance': true }, {}],
    ]) {
        const h = harness(() => { throw new Error('nothing may be sent'); });
        await assert.rejects(() => cmd.run({ 'group-id': GID, ...opts }, { ...h.ctx, ...ctxOver }), usage, JSON.stringify(opts));
        assert.equal(h.seen.length, 0);
    }
});

// ════════ the command: 暂停 / 继续 ════════

test('pause a running 直播间秒杀 on V3: FlashV3 hit, the 有效活动 tab asked for this id, ONE PUT {action: offline} with the id in the path, the list again → VERIFIED_SUCCESS', async () => {
    const { r, it, h, st, out } = await run({ action: 'pause', execute: true }, { rows: [flashRow()] });
    assert.deepEqual(seq(h), [V3, LIST, 'PUT live-flash/group/' + GID + '/active', LIST]);
    assert.deepEqual(h.seen[0].query, { scene: 'FlashV3' });
    assert.deepEqual(h.seen[1].query, { group_keyword: GID, status: '4', page_no: '1', page_size: '10', frontend_version: '1' });
    assert.equal(h.seen[2].rawBody, '{"action":"offline"}');
    assert.equal(h.seen[2].search, '');
    assert.deepEqual([it.outcome, out.exitCode, st.writes.length, it.targetId, r.summary.overall], ['VERIFIED_SUCCESS', 0, 1, GID, 'VERIFIED']);
    assert.deepEqual([it.readBack.matched, it.readBack.mismatched], [['paused', 'ended'], []]);
    assert.deepEqual(it.state.status, { before: { value: 1, name: '进行中' }, after: { value: 2, name: '已暂停' } });
    assert.equal(it.state.generation, 'v3');
    assert.deepEqual(it.state.confirm, { title: '确认暂停？', text: '暂停后可再次手动继续。' });
    assert.equal(it.undo, `xhs live-flash-state --group-id ${GID} --action continue --execute`);
    assert.equal('recheck' in it, false);
    const text = JSON.stringify(r);
    for (const v of Object.values(PERSONAL).flat()) assert.equal(text.includes(String(v)), false, String(v));
    assert.equal(text.includes('FLASH-NAME-QX'), false, 'the name of a 直播间秒杀 is not needed in a result and is not in it');
});

test('continue a paused one → VERIFIED_SUCCESS (online); a 未开始 one on V3 can be paused; the classic generation reads its own list and refuses 暂停 of a 未开始 row', async () => {
    const cont = await run({ action: 'continue', execute: true }, { rows: [flashRow({ status: 2 })] });
    assert.equal(cont.it.outcome, 'VERIFIED_SUCCESS');
    assert.equal(cont.h.seen[2].rawBody, '{"action":"online"}');
    assert.equal(cont.it.undo, `xhs live-flash-state --group-id ${GID} --action pause --execute`);
    const pending = await run({ action: 'pause', execute: true }, { rows: [flashRow({ status: 0 })] });
    assert.equal(pending.it.outcome, 'VERIFIED_SUCCESS', 'V3 offers 暂停 for 未开始');
    // the classic list: FlashV3 no, Flash yes; its list is the one without a status and without frontend_version; the row is found by id over its pages
    const classic = await run({ action: 'pause', execute: true }, { generation: 'classic', rows: [flashRow({ status: 1 })] });
    assert.deepEqual(seq(classic.h).slice(0, 4), [V3, V3, LIST, 'PUT live-flash/group/' + GID + '/active']);
    assert.deepEqual(classic.h.seen[1].query, { scene: 'Flash' });
    assert.deepEqual(classic.h.seen[2].query, { keyword: '', page_no: '1', page_size: '10' });
    assert.deepEqual([classic.it.outcome, classic.it.state.generation], ['VERIFIED_SUCCESS', 'classic']);
    assert.deepEqual(classic.it.state.confirm, { title: '您确定要暂停该秒杀商品吗？', text: '暂停后可再次恢复' });
    const classicPending = await run({ action: 'pause', execute: true }, { generation: 'classic', rows: [flashRow({ status: 0 })] });
    assert.deepEqual([classicPending.it.outcome, classicPending.st.writes.length], ['STATE_CONFLICT', 0]);
    assert.match(classicPending.it.detail, /^nothing was sent: .*switch is disabled for a 未开始/);
    const legacy = await run({ action: 'pause', execute: true }, { generation: 'legacy', rows: [flashRow({ status: 1 })] });
    assert.deepEqual([legacy.it.outcome, legacy.it.state.generation], ['VERIFIED_SUCCESS', 'legacy']);
    assert.deepEqual(legacy.it.state.confirm, { title: '确认暂停?', text: '' });
});

test('a numeric id: the row is matched by its text and the PUT\'s path carries that text', async () => {
    const id = 7101234567;
    const { it, h } = await run({ action: 'pause', execute: true, 'group-id': String(id) }, { rows: [flashRow({ id })] });
    assert.equal(it.outcome, 'VERIFIED_SUCCESS');
    assert.equal(h.seen.find((s) => s.method === 'PUT').pathname, activePathOf(id));
    assert.equal(it.targetId, String(id));
});

test('the classic list is paged through (it has no id filter): the row on the second page is found and acted on', async () => {
    const others = Array.from({ length: 11 }, (_, i) => flashRow({ id: `71000000000${String(i).padStart(5, '0')}`, status: 1 }));
    const { it, h } = await run({ action: 'pause', execute: true }, { generation: 'classic', rows: [...others, flashRow()] });
    assert.equal(it.outcome, 'VERIFIED_SUCCESS');
    const lists = h.seen.filter((s) => s.pathname === GROUP).map((s) => s.query.page_no);
    assert.deepEqual(lists.slice(0, 2), ['1', '2']);
    assert.equal(h.seen.find((s) => s.method === 'PUT').pathname, activePathOf(GID));
});

test('already as asked → NO_CHANGE_NEEDED (pause a paused one, continue a running one); 已结束 in the history tab → STATE_CONFLICT; not found in either tab → STATE_CONFLICT NOT_FOUND', async () => {
    const paused = await run({ action: 'pause', execute: true }, { rows: [flashRow({ status: 2 })] });
    assert.deepEqual([paused.it.outcome, paused.st.writes.length, paused.out.exitCode, paused.r.summary.overall], ['NO_CHANGE_NEEDED', 0, 0, 'NO_CHANGE']);
    const running = await run({ action: 'continue', execute: true }, { rows: [flashRow({ status: 1 })] });
    assert.deepEqual([running.it.outcome, running.st.writes.length], ['NO_CHANGE_NEEDED', 0]);
    for (const action of ['pause', 'continue']) {
        const ended = await run({ action, execute: true }, { rows: [flashRow({ status: 3 })] });
        assert.deepEqual([ended.it.outcome, ended.st.writes.length], ['STATE_CONFLICT', 0], action);
        assert.match(ended.it.detail, /^nothing was sent: the 直播间秒杀 is 已结束/);
        assert.deepEqual(seq(ended.h), [V3, LIST, LIST], 'the 有效活动 tab, then the 历史已结束活动 tab where it was found');
    }
    const goneDelete = await run({ action: 'delete', execute: true }, { rows: [] });
    assert.deepEqual([goneDelete.it.outcome, goneDelete.st.writes.length], ['STATE_CONFLICT', 0]);
    assert.match(goneDelete.it.detail, /NOT_FOUND: .* — if it was deleted before, there is nothing left to do$/);
    const goneShow = await run({ action: 'delete', show: true }, { rows: [] });
    assert.match(goneShow.r.note, /if it was deleted before, there is nothing left to do; nothing was sent$/);
    const none = await run({ action: 'pause', execute: true }, { rows: [flashRow({ id: '7100000000000009' })] });
    assert.deepEqual([none.it.outcome, none.st.writes.length, seq(none.h)], ['STATE_CONFLICT', 0, [V3, LIST, LIST]]);
    assert.match(none.it.detail, /NOT_FOUND: the 直播间秒杀 list \(V3 \(live-seckill\/manage\)\) has no activity with this id/);
    assert.equal(/deleted before/.test(none.it.detail), false, 'only a delete says it');
});

test('what the page code does not describe is SCHEMA_MISMATCH (FAILED, not sent): an unknown status, a gray answer without a boolean hit, a row with no id', async () => {
    const status = await run({ action: 'pause', execute: true }, { rows: [flashRow({ status: 7 })] });
    assert.deepEqual([status.it.outcome, status.it.notSent, status.st.writes.length], ['FAILED', true, 0]);
    assert.match(status.it.detail, /^not sent: the current state could not be read \(\[SCHEMA_MISMATCH\].*status is not one of/);
    const gray = await run({ action: 'pause', execute: true }, { rows: [flashRow()], cut: () => ok({ hit: 'yes' }) });
    assert.deepEqual([gray.it.outcome, gray.it.notSent, gray.h.seen.length], ['FAILED', true, 1]);
    assert.match(gray.it.detail, /cut_flow \(FlashV3\) answered without a boolean hit/);
    const noId = harness((r) => (r.pathname === CUT ? ok({ hit: true }) : ok({ groups: [{ status: 1 }], total: 1 })));
    const out = await cmd.run({ 'group-id': GID, action: 'pause', execute: true }, noId.ctx);
    assert.match(out.result.items[0].detail, /a row has no id/);
});

test('the platform says no (code 402 / 403 / -22 / a dialog): FAILED with its words, nothing read back, nothing sent again; an ok that did nothing is ACCEPTED_UNVERIFIED with the reads repeated and no second PUT', async () => {
    for (const [code, msg] of [[402, '直播间秒杀即将开始，是否继续'], [403, '无权限'], [-22, 'reject_dialog']]) {
        const { it, st, h, out } = await run({ action: 'pause', execute: true }, { rows: [flashRow()], answer: { code, success: false, msg } });
        assert.deepEqual([it.outcome, out.exitCode, st.writes.length], ['FAILED', 1, 1], String(code));
        assert.match(it.detail, new RegExp(`the platform said no: ${msg}`));
        assert.equal(it.answer.code, code);
        assert.deepEqual(seq(h), [V3, LIST, 'PUT live-flash/group/' + GID + '/active']);
        assert.equal('undo' in it, false);
    }
    const none = await run({ action: 'pause', execute: true }, { rows: [flashRow()], apply: 'none' });
    assert.deepEqual([none.it.outcome, none.st.writes.length, none.it.readBack.reads], ['ACCEPTED_UNVERIFIED', 1, 4]);
    assert.deepEqual(none.it.readBack.mismatched, [{ field: 'paused', requested: true, observed: false }]);
    assert.deepEqual(none.h.sleeps, [2000, 2000, 2000]);
    assert.match(none.it.recheck, /^xhs live-flash-state --group-id .* --action pause --show/);
    const lag = await run({ action: 'pause', execute: true }, { rows: [flashRow()], lag: 2 });
    assert.deepEqual([lag.it.outcome, lag.st.writes.length, lag.it.readBack.reads], ['VERIFIED_SUCCESS', 1, 3]);
});

test('a login stop (HTTP 401) in the middle ends the run with exit 77; the write is not retried', async () => {
    const p = platform({ rows: [flashRow()] });
    const h = harness(p.handler);
    const t = {
        request: async (request) => {
            const u = new URL(request.url);
            if (request.method === 'PUT') return { sent: true, status: 401, text: '{"code":-101}', responseURL: request.url, contentType: 'application/json' };
            const entry = { method: request.method, pathname: u.pathname, search: u.search, rawBody: request.body ?? null, headers: {}, body: null, query: Object.fromEntries(u.searchParams) };
            return { sent: true, status: 200, text: JSON.stringify(p.handler(entry)), responseURL: request.url, contentType: 'application/json' };
        },
        close() {},
    };
    const out = await cmd.run({ 'group-id': GID, action: 'pause', execute: true }, { ...h.ctx, transportFactory: () => t });
    assert.equal(out.exitCode, 77);
    assert.equal(out.result.stopped.code, 'SESSION_EXPIRED');
});

// ════════ the command: 删除 ════════

test('delete: ONE DELETE of promotion/group/{id} (the registered write shared with the promotion groups), no body, no query; the row gone → ACCEPTED_UNVERIFIED at best, with the reason; no undo', async () => {
    const { r, it, h, st, out } = await run({ action: 'delete', execute: true }, { rows: [flashRow()] });
    assert.deepEqual(seq(h), [V3, LIST, `DELETE promotion/group/${GID}`, LIST, LIST]);
    assert.deepEqual([h.seen[2].rawBody, h.seen[2].search, st.writes.length], [null, '', 1]);
    assert.deepEqual([it.outcome, out.exitCode, r.summary.overall, r.write.id], ['ACCEPTED_UNVERIFIED', 1, 'UNCERTAIN', 'promotion.group.delete']);
    assert.deepEqual([it.readBack.matched, it.readBack.mismatched], [['listed'], []]);
    assert.deepEqual(it.readBack.cannotVerify.map((c) => c.field), ['deleted']);
    assert.equal('undo' in it, false);
    assert.match(it.recheck, /--action delete --show/);
    assert.deepEqual(it.state.listing, { stillListed: false, foundIn: null });
    assert.deepEqual(it.state.confirm, { title: '确认删除？', text: '删除后该直播间秒杀将结束，且不可恢复。' });
});

test('delete on V3 where the row stays in 历史已结束活动 as 已结束: it is no longer in 有效活动, and that is said — still ACCEPTED_UNVERIFIED; where it stays listed: read back differently', async () => {
    const moved = await run({ action: 'delete', execute: true }, { rows: [flashRow()], deleteMoves: true });
    assert.equal(moved.it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(moved.it.readBack.matched, ['listed']);
    assert.match(moved.it.detail, /listed in 历史已结束活动 as 已结束/);
    assert.deepEqual(moved.it.state.listing, { stillListed: false, foundIn: 'ended' });
    const still = await run({ action: 'delete', execute: true }, { rows: [flashRow()], apply: 'none' });
    assert.equal(still.it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(still.it.readBack.mismatched, [{ field: 'listed', requested: false, observed: true }]);
    assert.equal(still.it.readBack.reads, 4);
    // the classic list: one list of everything, so the row there is the row listed
    const classic = await run({ action: 'delete', execute: true }, { generation: 'classic', rows: [flashRow()] });
    assert.deepEqual([classic.it.outcome, classic.it.readBack.matched], ['ACCEPTED_UNVERIFIED', ['listed']]);
    // an ended one can be deleted (the page offers 删除 for every status)
    const ended = await run({ action: 'delete', execute: true }, { rows: [flashRow({ status: 3 })] });
    assert.equal(ended.st.writes.length, 1);
    const no = await run({ action: 'delete', execute: true }, { rows: [flashRow()], answer: { code: 500, success: false, msg: '秒杀不存在' } });
    assert.deepEqual([no.it.outcome, no.out.exitCode], ['FAILED', 1]);
    assert.match(no.it.detail, /the platform said no: 秒杀不存在/);
});

// ════════ --show ════════

test('--show reads the generation and the row and sends nothing: what the page would do with --action now, the page\'s confirm text', async () => {
    const { r, h, out } = await run({ action: 'pause', show: true }, { rows: [flashRow()] });
    assert.deepEqual(seq(h), [V3, LIST]);
    assert.deepEqual([out.exitCode ?? 0, r.mode, r.executed, r.found, r.judgement.verdict], [0, 'show', false, true, 'go']);
    assert.deepEqual([r.generation.value, r.generation.v3Hit, r.generation.flashHit, r.lookup.tab], ['v3', true, null, 'active']);
    assert.deepEqual(r.group, { kind: 'live-flash', id: GID, status: 1, statusName: '进行中' });
    assert.deepEqual(r.confirm, { title: '确认暂停？', text: '暂停后可再次手动继续。' });
    assert.equal(h.seen.every((s) => s.method === 'GET'), true);
    const classic = await run({ action: 'pause', show: true }, { generation: 'classic', rows: [flashRow({ status: 0 })] });
    assert.deepEqual([classic.r.generation.value, classic.r.generation.flashHit, classic.r.judgement.verdict, classic.r.judgement.code], ['classic', true, 'conflict', 'not-offered']);
    const missing = await run({ action: 'continue', show: true }, { rows: [] });
    assert.deepEqual([missing.r.found, missing.r.executed, missing.r.mode, missing.out.exitCode ?? 0], [false, false, 'show', 0]);
    assert.match(missing.r.note, /NOT_FOUND/);
    assert.match(missing.r.note, /nothing was sent$/);
    // the group in the ended tab: where it was found is said
    const ended = await run({ action: 'delete', show: true }, { rows: [flashRow({ status: 3 })] });
    assert.deepEqual([ended.r.lookup.tab, ended.r.group.status, ended.r.judgement.verdict, ended.r.confirm.text], ['ended', 3, 'go', '删除后该直播间秒杀将结束，且不可恢复。']);
});

test('a list that is not read whole is not an answer: before the send it is FAILED, not sent (LOOKUP_INCOMPLETE); after the write it is ACCEPTED_UNVERIFIED with the note and no "gone" claimed', async () => {
    const dryBefore = harness((r) => (r.pathname === CUT ? ok({ hit: true }) : ok({ groups: [], total: 7 })));
    const out = await cmd.run({ 'group-id': GID, action: 'pause', execute: true }, dryBefore.ctx);
    const it = out.result.items[0];
    assert.deepEqual([it.outcome, it.notSent, dryBefore.seen.filter((s) => s.method !== 'GET').length], ['FAILED', true, 0]);
    assert.match(it.detail, /^not sent: the current state could not be read \(\[LOOKUP_INCOMPLETE\].*stopped at 0 of 7 rows \(the list ran out before its own total\)/);
    const many = Array.from({ length: 400 }, (_, i) => flashRow({ id: `71000000000${String(i).padStart(5, '0')}`, status: 1 }));
    const capped = await run({ action: 'pause', execute: true }, { generation: 'classic', rows: many });
    assert.deepEqual([capped.it.outcome, capped.it.notSent, capped.st.writes.length], ['FAILED', true, 0]);
    assert.match(capped.it.detail, /\[LOOKUP_INCOMPLETE\].*stopped at 300 of 400 rows \(the cap of the lookup\)/);
    for (const action of ['pause', 'delete']) {
        const p = platform({ rows: [flashRow()] });
        const base = p.handler;
        const h = harness((r) => (r.pathname === GROUP && p.st.writes.length ? ok({ groups: [], total: 4 }) : base(r)));
        const res = (await cmd.run({ 'group-id': GID, action, execute: true }, h.ctx)).result.items[0];
        assert.equal(res.outcome, 'ACCEPTED_UNVERIFIED', action);
        assert.equal(p.st.writes.length, 1, action);
        assert.match(res.detail, /the list was not read whole \(0 of 4 rows\): a row that is not there is not known to be gone/, action);
        assert.deepEqual(res.readBack.matched, [], action);
    }
});

test('the note about 历史已结束活动 is for a delete whose row is there and only there — not when the row is gone, not when it is still in 有效活动', async () => {
    const gone = await run({ action: 'delete', execute: true }, { rows: [flashRow()] });
    assert.equal('notes' in gone.it.readBack, false);
    assert.deepEqual(gone.it.state.listing, { stillListed: false, foundIn: null });
    const still = await run({ action: 'delete', execute: true }, { rows: [flashRow()], apply: 'none' });
    assert.equal('notes' in still.it.readBack, false);
    assert.deepEqual(still.it.state.listing, { stillListed: true, foundIn: 'active' });
    const classic = await run({ action: 'delete', execute: true }, { generation: 'classic', rows: [flashRow()], apply: 'none' });
    assert.deepEqual(classic.it.state.listing, { stillListed: true, foundIn: 'all' });
    const moved = await run({ action: 'delete', execute: true }, { rows: [flashRow()], deleteMoves: true });
    assert.deepEqual(moved.it.state.listing, { stillListed: false, foundIn: 'ended' });
    assert.match(moved.it.readBack.notes[0], /no longer in 有效活动 but is listed in 历史已结束活动 as 已结束/);
    // a pause is not a delete: its read-back never carries that note
    const pause = await run({ action: 'pause', execute: true }, { rows: [flashRow()] });
    assert.equal('notes' in pause.it.readBack, false);
});

test('the announce line of a run: the gray reads, the lookup, the one request, the list again; an unknown site is a usage error', async () => {
    const notes = async (action, cfg) => (await run({ action, execute: true }, cfg)).h.notes.filter((n) => /^\[WRITE\]/.test(n));
    assert.deepEqual(await notes('pause', { rows: [flashRow()] }), ['[WRITE] the two cut_flow gray reads, the 直播间秒杀 looked up in its list, one PUT active, the list read again']);
    assert.deepEqual(await notes('delete', { rows: [flashRow()] }), ['[WRITE] the two cut_flow gray reads, the 直播间秒杀 looked up in its list, one DELETE, the list read again']);
    const h = harness(() => ok({}));
    await assert.rejects(() => cmd.run({ 'group-id': GID, action: 'pause', site: '' }, h.ctx), usage);
});

test('judgeFlashRow names the action in its words', () => {
    const row = (status) => parseFlashRow(flashRow({ status }));
    assert.match(judgeFlashRow(row(3), 'pause', 'v3').conflict, /已结束: 暂停 does not apply/);
    assert.match(judgeFlashRow(row(3), 'continue', 'v3').conflict, /已结束: 继续 does not apply/);
});

test('the command declares the writes it is, and every one is registered', () => {
    assert.deepEqual([...cmd.WRITE_IDS], ['live_flash.group.active', 'promotion.group.delete']);
    for (const id of cmd.WRITE_IDS) assert.ok(writeEntry(id), id);
    assert.equal(typeof cmd.help, 'string');
});
