// `order-mark` (the 订单管理 list's 备注 modal, for one package) against a simulated platform: the package detail (with or without a `seller_mark_info`) and batch_mark, which sets the mark and answers
// one row per package. Asserted: the page's body (snake_case, one package, a UUID), the `bill-type: xhs` header, a mark that is only the seller's own but may be an ERP's (the old values are in
// the undo hint), what is read before and after, that the note's TEXT never appears in the result (its length does), and the outcomes that are not clean.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    MARK_COLOURS, NOTE_MAX_CHARS, checkNote, checkPackageId, checkPriority, failureOfRes, isUuid, judgeMark, markBody, noteDigest, observedAfter, readMark, requestedAfter, targetMark, wireMarkBody,
} from '../src/ark/order-mark.mjs';
import { markSummary, orderDetail } from '../src/ark/orders.mjs';
import { assertWriteRequest, writeEntry } from '../src/write-guard.mjs';
import { isReadRequest } from '../src/read-guard.mjs';
import { profileForPath } from '../src/sign.mjs';
import * as cmd from '../src/commands/order-mark.mjs';
import { cli, fakeChrome } from './support/cli.mjs';
import { harness, mismatch, ok, usage } from './support/http-harness.mjs';

const MARK = '/api/edith/fulfillment/order/batch_mark';
const DETAIL = '/api/edith/fulfillment/order/detail';
const PKG = 'P100000000000000001';
const UID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const refused = (e) => e.code === 'WRITE_GUARD' && e.requestNotSent === true;
const mark = (priority, note, extra = {}) => ({ seller_mark_priority: priority, seller_mark_note: note, operator: 'ERP', updated_at: '2026-10-01 10:00:00', ...extra });

/**
 * The simulated platform: one package whose detail carries a `seller_mark_info` (or none); batch_mark sets it unless the platform "ignores" the write, and answers one row per package (or a
 * failure row, or no rows); `lag` shows the old mark for the first reads after the write.
 */
function platform({ current = mark(1, 'SECRET-ERP-NOTE'), ignore = false, res, answer, notFound = false, otherPackage, lag = 0, writeFails = false } = {}) {
    const st = { mark: current ? { ...current } : null, writes: [], stale: 0, old: null };
    const handler = (r) => {
        if (r.pathname === DETAIL) {
            if (notFound) return ok({ fulfillment_package: null });
            const shown = st.stale > 0 ? st.old : st.mark;
            if (st.stale > 0) st.stale -= 1;
            return ok({ fulfillment_package: { package_id: otherPackage ?? r.body.package_id, status: 4, ...(shown ? { seller_mark_info: shown } : {}), buyer: 'SECRET-BUYER' } });
        }
        if (r.pathname === MARK) {
            st.writes.push({ body: r.body, rawBody: r.rawBody, headers: r.headers });
            if (answer) return answer;
            if (!ignore && !writeFails) { st.old = st.mark ? { ...st.mark } : null; st.stale = lag; st.mark = mark(r.body.seller_mark_priority, r.body.seller_mark_note, { operator: 'XHS', updated_at: '2026-10-09 17:00:00' }); }
            return ok(res === undefined ? { res: [{ success: !writeFails, package_id: r.body.package_id, msg: writeFails ? '备注失败' : '' }] } : res);
        }
        throw new Error(`unexpected request ${r.method} ${r.pathname}`);
    };
    return { st, handler };
}
const run = async (opts, cfg) => {
    const p = platform(cfg);
    const h = harness(p.handler);
    const out = await cmd.run({ 'package-id': PKG, ...opts }, h.ctx);
    return { out, r: out.result, h, st: p.st };
};
const seq = (h) => h.seen.map((s) => `${s.method} ${s.pathname.replace('/api/edith/fulfillment/', '')}`);

// ════════ the pure parts ════════

test('checkPackageId / checkPriority / checkNote: the id as the list shows it, a colour by number or name, a note of at most 200 characters (code points)', () => {
    assert.equal(checkPackageId(PKG), PKG);
    for (const bad of [undefined, '', 'a b', 'a/b', 7]) assert.throws(() => checkPackageId(bad), usage, String(bad));
    assert.deepEqual([checkPriority(1), checkPriority('6'), checkPriority(' RED '), checkPriority('grey'), checkPriority('gray'), checkPriority('purple')], [1, 6, 2, 1, 1, 6]);
    for (const bad of [undefined, '', '0', '7', '1.5', 'pink', -1, null]) assert.throws(() => checkPriority(bad), usage, String(bad));
    assert.equal(checkNote(''), '');
    assert.equal([...checkNote('😀'.repeat(NOTE_MAX_CHARS))].length, NOTE_MAX_CHARS, '200 code points are 400 UTF-16 units: the limit counts characters');
    for (const bad of [undefined, 5, 'x'.repeat(NOTE_MAX_CHARS + 1), '😀'.repeat(NOTE_MAX_CHARS + 1)]) assert.throws(() => checkNote(bad), usage, String(bad)?.slice(0, 8));
    assert.equal(MARK_COLOURS[2], '红');
});

test('the bodies are the page\'s: camelCase keys in its order, then the wire form in snake_case; a fresh UUID; one package listed and named', () => {
    const b = markBody({ packageId: PKG, priority: 2, note: '加急', uid: '11111111-2222-3333-4444-555555555555' });
    assert.equal(JSON.stringify(b), `{"packageIds":["${PKG}"],"uid":"11111111-2222-3333-4444-555555555555","packageId":"${PKG}","keepOriginMarkInfo":false,"sellerMarkNote":"加急","sellerMarkPriority":2}`);
    assert.equal(JSON.stringify(wireMarkBody({ packageId: PKG, priority: 'red', note: '加急', uid: '11111111-2222-3333-4444-555555555555' })),
        `{"package_ids":["${PKG}"],"uid":"11111111-2222-3333-4444-555555555555","package_id":"${PKG}","keep_origin_mark_info":false,"seller_mark_note":"加急","seller_mark_priority":2}`);
    assert.match(markBody({ packageId: PKG, priority: 1, note: '' }).uid, UID);
    assert.notEqual(markBody({ packageId: PKG, priority: 1, note: '' }).uid, markBody({ packageId: PKG, priority: 1, note: '' }).uid);
    assert.equal(isUuid('11111111-2222-3333-4444-555555555555'), true);
    for (const bad of ['', 'x', '11111111-2222-3333-4444-55555555555', null]) assert.equal(isUuid(bad), false);
    assert.throws(() => markBody({ packageId: PKG, priority: 9, note: '' }), usage);
});

test('readMark: the package\'s mark — absent for a package never marked, strict when present; the operator is not carried, the note only as text for the comparison', () => {
    assert.equal(readMark({ package_id: PKG }, PKG), null);
    assert.equal(readMark({ package_id: PKG, seller_mark_info: null }, PKG), null);
    const m = readMark({ package_id: PKG, seller_mark_info: mark(3, '备注') }, PKG);
    assert.deepEqual([m.priority, m.colour, m.noteLength, m.updatedAt, m.operatorKnown], [3, '橙', 2, '2026-10-01 10:00:00', true]);
    assert.equal(JSON.stringify(readMark({ package_id: PKG, seller_mark_info: mark(3, 'x') }, PKG)).includes('ERP'), false);
    assert.equal(readMark({ package_id: PKG, seller_mark_info: mark(3, '😀😀') }, PKG).noteLength, 2, 'the length counts characters (code points), not UTF-16 units');
    for (const bad of [null, [], 'x', { package_id: 'OTHER' }, { package_id: PKG, seller_mark_info: 'x' }, { package_id: PKG, seller_mark_info: mark(0, 'x') }, { package_id: PKG, seller_mark_info: mark(7, 'x') },
        { package_id: PKG, seller_mark_info: mark('2', 'x') }, { package_id: PKG, seller_mark_info: mark(1, 5) }, { package_id: PKG, seller_mark_info: { seller_mark_priority: 1 } }]) {
        assert.throws(() => readMark(bad, PKG), mismatch, JSON.stringify(bad));
    }
});

test('targetMark / judgeMark: a field not given keeps what the package has; a package never marked needs a colour; the same colour and note is at desired', () => {
    const cur = readMark({ package_id: PKG, seller_mark_info: mark(2, 'old') }, PKG);
    assert.deepEqual(targetMark({ current: cur, priority: undefined, note: 'new' }), { priority: 2, note: 'new' });
    assert.deepEqual(targetMark({ current: cur, priority: 'blue', note: undefined }), { priority: 5, note: 'old' });
    assert.deepEqual(targetMark({ current: cur, priority: 1, note: '' }), { priority: 1, note: '' });
    assert.deepEqual(targetMark({ current: null, priority: 3, note: undefined }), { priority: 3, note: '' });
    assert.throws(() => targetMark({ current: null, priority: undefined, note: 'x' }), /請选择一个标记|请选择一个标记/);
    assert.throws(() => targetMark({ current: cur, priority: 9, note: 'x' }), usage);
    assert.equal(judgeMark({ current: cur, target: { priority: 2, note: 'old' } }).atDesired, true);
    assert.deepEqual(judgeMark({ current: cur, target: { priority: 2, note: 'new' } }), {});
    assert.deepEqual(judgeMark({ current: cur, target: { priority: 3, note: 'old' } }), {});
    assert.deepEqual(judgeMark({ current: null, target: { priority: 1, note: '' } }), {}, 'a package never marked is not "already grey with no note"');
});

test('requestedAfter / observedAfter compare the note by a digest, so a mismatch is reported without printing either text', () => {
    assert.equal(noteDigest('abc'), noteDigest('abc'));
    assert.notEqual(noteDigest('abc'), noteDigest('abd'));
    assert.match(noteDigest('abc'), /^[0-9a-f]{12}$/);
    assert.deepEqual(requestedAfter({ priority: 2, note: 'n' }), { priority: 2, noteDigest: noteDigest('n') });
    assert.deepEqual(observedAfter(null), { priority: undefined, noteDigest: undefined });
    assert.deepEqual(observedAfter(readMark({ package_id: PKG, seller_mark_info: mark(2, 'n') }, PKG)), { priority: 2, noteDigest: noteDigest('n') });
});

test('failureOfRes: the row of THIS package that says it failed, in the platform\'s words; rows without a package id are ignored as the page ignores them; no rows leaves it to the read-back', () => {
    assert.equal(failureOfRes({ res: [{ success: true, package_id: PKG }] }, PKG), null);
    assert.equal(failureOfRes({ res: [{ success: false, package_id: PKG, msg: '订单已关闭' }] }, PKG), `${PKG}: 订单已关闭`);
    assert.equal(failureOfRes({ res: [{ success: false, packageId: PKG }] }, PKG), `${PKG}: (no message)`);
    assert.equal(failureOfRes({ res: [{ success: false, package_id: 'OTHER', msg: 'x' }] }, PKG), null);
    assert.equal(failureOfRes({ res: [{ success: false, msg: 'x' }] }, PKG), null);
    assert.equal(failureOfRes({}, PKG), null);
    assert.equal(failureOfRes(undefined, PKG), null);
    assert.match(failureOfRes({ res: 'bad' }, PKG), /shape nobody has seen/);
});

test('orders: the detail shows the mark as a colour, a note length and a time — never the note, never who wrote it', () => {
    assert.deepEqual(markSummary({ seller_mark_info: mark(4, '很长的备注') }), { priority: 4, colour: '绿', noteLength: 5, updatedAt: '2026-10-01 10:00:00' });
    assert.equal(markSummary({}), null);
    assert.equal(markSummary({ seller_mark_info: null }), null);
    const d = orderDetail({ package_id: PKG, seller_mark_info: mark(1, 'SECRET-ERP-NOTE') });
    assert.deepEqual(d.seller_mark, { priority: 1, colour: '灰', noteLength: 15, updatedAt: '2026-10-01 10:00:00' });
    assert.equal(JSON.stringify(d).includes('SECRET'), false);
    assert.equal(JSON.stringify(d).includes('ERP'), false);
    assert.equal(orderDetail({ package_id: PKG }).seller_mark, null);
});

test('the registry holds the write to the single-package form: one package named twice alike, a UUID, keep_origin_mark_info false, a colour 1..6, a note of at most 200 characters, nothing else; the paths are signed as the orders application', () => {
    const good = { package_ids: [PKG], uid: '11111111-2222-3333-4444-555555555555', package_id: PKG, keep_origin_mark_info: false, seller_mark_note: '加急', seller_mark_priority: 2 };
    const post = (b) => ({ method: 'POST', url: `https://ark.xiaohongshu.com${MARK}`, body: JSON.stringify(b) });
    assert.equal(assertWriteRequest(post(good), 'order.mark.set').id, 'order.mark.set');
    assert.equal(assertWriteRequest(post({ ...good, seller_mark_note: '' }), 'order.mark.set').id, 'order.mark.set', 'an empty note is the page\'s too');
    assert.equal(assertWriteRequest(post({ ...good, seller_mark_note: '😀'.repeat(200) }), 'order.mark.set').id, 'order.mark.set');
    for (const [bad, why] of [
        [{ ...good, package_ids: [PKG, 'P2'] }, 'two packages'], [{ ...good, package_ids: [] }, 'none'], [{ ...good, package_ids: PKG }, 'a text'], [{ ...good, package_ids: [7] }, 'a number'], [{ ...good, package_ids: ['a b'] }, 'a bad id'],
        [{ ...good, package_id: 'OTHER' }, 'package_id not the listed one'], [{ ...good, package_id: undefined }, 'no package_id'], [{ ...good, uid: 'x' }, 'uid not a UUID'], [{ ...good, uid: undefined }, 'no uid'],
        [{ ...good, keep_origin_mark_info: true }, 'keep the old mark'], [{ ...good, keep_origin_mark_info: undefined }, 'no keep flag'],
        [{ ...good, seller_mark_priority: 0 }, 'colour 0'], [{ ...good, seller_mark_priority: 7 }, 'colour 7'], [{ ...good, seller_mark_priority: '2' }, 'text colour'], [{ ...good, seller_mark_priority: null }, 'null colour'],
        [{ ...good, seller_mark_note: null }, 'null note'], [{ ...good, seller_mark_note: 5 }, 'number note'], [{ ...good, seller_mark_note: 'x'.repeat(201) }, '201 characters'], [{ ...good, extra: 1 }, 'extra key'],
    ]) assert.throws(() => assertWriteRequest(post(bad), 'order.mark.set'), refused, why);
    assert.equal(isReadRequest('POST', MARK), false);
    assert.equal(isReadRequest('POST', DETAIL), true);
    assert.equal(profileForPath(MARK).appId, 'fulfillmentorderark');
    assert.deepEqual([writeEntry('order.mark.set').risk, writeEntry('order.mark.set').undo, writeEntry('order.mark.set').read], ['internal', 'self', 'order']);
});

// ════════ the command ════════

test('preview: the exact request with the header, nothing read, nothing sent; a field left to the package\'s own value shows as null (which the write guard refuses)', async () => {
    const full = await run({ priority: 'red', note: '加急', execute: false }, {});
    assert.deepEqual([full.h.seen.length, full.r.executed, full.r.summary.overall, full.r.write.id], [0, false, 'PREVIEW_ONLY', 'order.mark.set']);
    const it = full.r.items[0];
    assert.equal(it.request.headers['bill-type'], 'xhs');
    assert.deepEqual({ ...it.request.body, uid: 'UID' }, { package_ids: [PKG], uid: 'UID', package_id: PKG, keep_origin_mark_info: false, seller_mark_note: '加急', seller_mark_priority: 2 });
    assert.match(it.request.body.uid, UID);
    assert.deepEqual([full.r.priority, full.r.colour, full.r.noteLength], [2, '红', 2]);
    assert.equal(JSON.stringify({ ...full.r, items: undefined }).includes('加急'), false, 'the header says how long the note is; the text is in the request only');
    const part = await run({ note: '加急' }, {});
    assert.equal(part.r.items[0].request.body.seller_mark_priority, null);
    assert.throws(() => assertWriteRequest({ method: 'POST', url: `https://ark.xiaohongshu.com${MARK}`, body: JSON.stringify(part.r.items[0].request.body) }, 'order.mark.set'), refused);
    const colourOnly = await run({ priority: '3' }, {});
    assert.equal(colourOnly.r.items[0].request.body.seller_mark_note, null);
    assert.throws(() => assertWriteRequest({ method: 'POST', url: `https://ark.xiaohongshu.com${MARK}`, body: JSON.stringify(colourOnly.r.items[0].request.body) }, 'order.mark.set'), refused);
});

test('execute: the package is read, ONE POST as the page sends it (snake_case, the header), the package is read again → VERIFIED_SUCCESS; the note\'s text is not in the result; the undo carries the old values', async () => {
    const { r, h, st, out } = await run({ priority: 'red', note: '加急 发顺丰', execute: true }, { current: mark(1, 'SECRET-ERP-NOTE') });
    assert.deepEqual(seq(h), ['POST order/detail', 'POST order/batch_mark', 'POST order/detail']);
    assert.deepEqual(h.seen[0].body, { package_id: PKG });
    const sent = h.seen[1];
    assert.equal(sent.headers['bill-type'], 'xhs');
    assert.deepEqual({ ...sent.body, uid: 'UID' }, { package_ids: [PKG], uid: 'UID', package_id: PKG, keep_origin_mark_info: false, seller_mark_note: '加急 发顺丰', seller_mark_priority: 2 });
    assert.match(sent.body.uid, UID);
    assert.deepEqual(Object.keys(sent.body), ['package_ids', 'uid', 'package_id', 'keep_origin_mark_info', 'seller_mark_note', 'seller_mark_priority']);
    const it = r.items[0];
    assert.deepEqual([it.outcome, out.exitCode, st.writes.length, it.targetId], ['VERIFIED_SUCCESS', 0, 1, PKG]);
    assert.deepEqual(it.readBack.matched, ['priority', 'noteDigest']);
    assert.deepEqual(it.state, { mark: { before: { priority: 1, colour: '灰', noteLength: 15 }, after: { priority: 2, colour: '红', noteLength: 6 } } });
    assert.equal(it.undo, `xhs order-mark --package-id ${PKG} --priority 1 --note "SECRET-ERP-NOTE" --execute`);
    assert.deepEqual(it.answer.dataKeys, ['res']);
    assert.deepEqual(it.readBack.info.updatedAt, '2026-10-09 17:00:00', 'the time the platform gives the new mark is reported');
    const shown = JSON.stringify({ ...r, items: r.items.map(({ undo, request, ...x }) => x) });
    assert.equal(shown.includes('SECRET'), false, 'neither the old note, nor the buyer');
    assert.equal(shown.includes('加急'), false, 'nor the new note: its length is what the result says');
});

test('a field not given keeps the package\'s value: only the note → the colour stays; only the colour → the note stays; a package never marked gets a mark, and has no undo', async () => {
    const note = await run({ note: 'new', execute: true }, { current: mark(4, 'old') });
    assert.deepEqual([note.h.seen[1].body.seller_mark_priority, note.h.seen[1].body.seller_mark_note, note.r.items[0].outcome], [4, 'new', 'VERIFIED_SUCCESS']);
    const colour = await run({ priority: 'blue', execute: true }, { current: mark(4, 'old') });
    assert.deepEqual([colour.h.seen[1].body.seller_mark_priority, colour.h.seen[1].body.seller_mark_note, colour.r.items[0].outcome], [5, 'old', 'VERIFIED_SUCCESS']);
    const fresh = await run({ priority: 'green', note: 'first', execute: true }, { current: null });
    assert.deepEqual([fresh.r.items[0].outcome, fresh.r.items[0].state.mark.before, fresh.r.items[0].state.mark.after], ['VERIFIED_SUCCESS', null, { priority: 4, colour: '绿', noteLength: 5 }]);
    assert.equal('undo' in fresh.r.items[0], false, 'a mark cannot be taken away from the page: a package never marked has no way back');
});

test('refused before sending (STATE_CONFLICT) with nothing written: a package never marked and no colour given, a package that is not there', async () => {
    const none = await run({ note: 'x', execute: true }, { current: null });
    assert.deepEqual([none.r.items[0].outcome, none.st.writes.length, none.out.exitCode], ['STATE_CONFLICT', 0, 1]);
    assert.match(none.r.items[0].detail, /give --priority/);
    const gone = await run({ priority: 1, execute: true }, { notFound: true });
    assert.deepEqual([gone.r.items[0].outcome, gone.st.writes.length], ['STATE_CONFLICT', 0]);
    assert.match(gone.r.items[0].detail, /is not found/);
});

test('already so → NO_CHANGE_NEEDED and nothing is written', async () => {
    const { r, st, h } = await run({ priority: 1, note: 'SAME', execute: true }, { current: mark(1, 'SAME') });
    assert.deepEqual([r.items[0].outcome, st.writes.length, h.seen.length], ['NO_CHANGE_NEEDED', 0, 1]);
    const colourOnly = await run({ priority: 'grey', execute: true }, { current: mark(1, 'SAME') });
    assert.equal(colourOnly.r.items[0].outcome, 'NO_CHANGE_NEEDED');
});

test('a platform that says ok without applying it → ACCEPTED_UNVERIFIED reported by digest (no text) with the recheck read; a failure row for this package is read back all the same', async () => {
    const ignored = await run({ priority: 'red', note: 'SECRET-NEW', execute: true }, { ignore: true });
    const it = ignored.r.items[0];
    assert.equal(it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(it.readBack.mismatched.map((m) => m.field), ['priority', 'noteDigest']);
    assert.match(it.readBack.mismatched[1].requested, /^[0-9a-f]{12}$/);
    assert.equal(JSON.stringify(it.readBack).includes('SECRET'), false);
    assert.match(it.recheck, /xhs order --package-id P100000000000000001/);
    assert.equal(ignored.out.exitCode, 1);
    const failed = await run({ priority: 'red', note: 'x', execute: true }, { writeFails: true });
    assert.equal(failed.r.items[0].outcome, 'FAILED');
    assert.match(failed.r.items[0].detail, /refused the object: P100000000000000001: 备注失败; the read-back shows the requested state was not reached/);
    assert.equal('undo' in failed.r.items[0], false, 'nothing changed: no way back is offered');
    const noRows = await run({ priority: 'red', note: 'x', execute: true }, { res: {} });
    assert.equal(noRows.r.items[0].outcome, 'VERIFIED_SUCCESS', 'no row for the package is left to the read-back');
    const no = await run({ priority: 'red', note: 'x', execute: true }, { answer: { code: -1, success: false, msg: '无权限' } });
    assert.deepEqual([no.r.items[0].outcome, no.out.exitCode], ['FAILED', 1]);
});

test('a detail that lags the write (the old mark for a few reads) is read again, with a wait; the POST is sent once', async () => {
    const { r, st, h } = await run({ priority: 'red', note: 'n', execute: true }, { lag: 2 });
    assert.deepEqual([r.items[0].outcome, st.writes.length, r.items[0].readBack.reads, h.sleeps], ['VERIFIED_SUCCESS', 1, 3, [2000, 2000]]);
});

test('the answer for another package stops the write before anything is sent', async () => {
    const { r, st } = await run({ priority: 1, note: 'x', execute: true }, { otherPackage: 'P999' });
    assert.deepEqual([r.items[0].outcome, r.items[0].notSent, st.writes.length], ['FAILED', true, 0]);
    assert.match(r.items[0].detail, /not the one asked for/);
});

test('every request of the command is made as fulfillmentorderark, the application of the page', async () => {
    const p = platform();
    const h = harness(p.handler);
    const apps = [];
    const make = h.ctx.transportFactory;
    h.ctx.transportFactory = (...a) => {
        const t = make(...a);
        const request = t.request.bind(t);
        t.request = (r, opts) => { apps.push(opts?.app); return request(r, opts); };
        return t;
    };
    await cmd.run({ 'package-id': PKG, priority: 'red', note: 'x', execute: true }, h.ctx);
    assert.equal(apps.length, 3);
    assert.deepEqual([...new Set(apps)], ['fulfillmentorderark']);
});

test('usage is checked before anything is read or sent; a write never goes over direct HTTP', async () => {
    const bad = [{}, { priority: 'red', 'package-id': '' }, { priority: 'red', 'package-id': 'a b' }, { 'package-id': PKG }, { priority: 'pink' }, { priority: '9' }, { note: 'x'.repeat(201) }, { priority: 'red', note: 5 }];
    for (const opts of bad) {
        const h = harness(() => { throw new Error('nothing should be sent'); });
        await assert.rejects(() => cmd.run({ 'package-id': PKG, ...opts, execute: true }, h.ctx), usage, JSON.stringify(opts));
        assert.equal(h.seen.length, 0);
    }
    const h = harness(() => { throw new Error('nothing should be sent'); });
    await assert.rejects(() => cmd.run({ 'package-id': PKG, priority: 'red', execute: true, transport: 'http' }, h.ctx), usage);
    assert.deepEqual([h.seen.length, h.notes], [0, []]);
});

test('through the CLI: bad options exit 2 without touching the browser; the preview needs no browser; the command is listed', async () => {
    const chrome = await fakeChrome();
    try {
        for (const argv of [['order-mark'], ['order-mark', '--package-id', PKG], ['order-mark', '--package-id', PKG, '--priority', 'pink'], ['order-mark', '--priority', 'red']]) {
            assert.equal((await cli(argv, { XHS_CDP_ENDPOINT: chrome.endpoint })).code, 2, argv.join(' '));
        }
        const pre = await cli(['order-mark', '--package-id', PKG, '--priority', 'red', '--note', '加急'], { XHS_CDP_ENDPOINT: chrome.endpoint });
        assert.equal(pre.code, 0);
        assert.equal(JSON.parse(pre.stdout).items[0].request.body.seller_mark_priority, 2);
        assert.equal(chrome.count(), 0);
        assert.match((await cli(['--help'], {})).stdout, /\n  order-mark /);
        assert.match((await cli(['order-mark', '--help'], {})).stdout, /overwrites it/);
    } finally { await chrome.close(); }
});
