// `trial-create --note-id`: promote with the notes the seller names (the page's 「手动上传笔记」) against a simulated platform — the whitelist, batch_note, the relation of 买手笔记 / 购物笔记,
// batch-check, the create and r2/ad/detail. The account has no note, so every row is the page code's reading of a row with fictitious values; the shapes of the platform's answers to
// an unknown note (batch_note {notes: [], total: 0}, note_relate_spu {relateSpuInfos: []}, batch-check {succNoteIdList: [], failNoteIdMap: {…}}) were read live (2026-10-14).
// Asserted: what is read and sent in which order, the exact r2MaterialSetting and the keys of the body, that a note any rule refuses ends the run as STATE_CONFLICT with nothing created,
// the manual notes' read-back through detailData.manualNoteIds (matched / mismatched / unverified), and that nothing about --auto-notes or the plain flow changed.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as cmd from '../src/commands/trial-create.mjs';
import { noteReader, resolveManualNotes } from '../src/commands/ad-notes.mjs';
import { planManualNotes } from '../src/ad/notes.mjs';
import { R2_CREATE_HEADERS } from '../src/ad/r2.mjs';
import { writeEntry } from '../src/write-guard.mjs';
import { harness, mismatch, ok, usage } from './support/http-harness.mjs';

const P = '/api/edith/ad/';
const ID = 4000000002;                       // a fictitious campaign id
const SPU = 'spu-aaa-001';
const SPU2 = 'spu-bbb-002';
const N1 = 'note-0001';
const N2 = 'note-0002';
const N3 = 'note-0003';
const BASE = { 'spu-id': [SPU], roi: '3.5', budget: '300', start: '2026-10-14', execute: true };
const row = (id, extra = {}) => ({ noteId: id, noteSourceType: 1, noteType: 1, title: `TITLE-MARK-${id}`, image: `IMAGE-MARK-${id}`, author: `AUTHOR-MARK-${id}`, createTime: 1760000000000, status: 0, ...extra });

/**
 * `detail` decides what r2/ad/detail says of the manual notes: 'echo' (what the create sent), 'none' (no manualNoteIds key), 'other' (a different set), 'empty'.
 */
function platform({ notes = [row(N1), row(N2)], relations, whitelist = {}, check = {}, detail = 'echo', pause = 'apply', createAnswer } = {}) {
    const st = { calls: [], created: null, check: [], relate: [], batchNote: [], enabled: 1, pauseBody: null };
    const known = new Map(notes.map((n) => [n.noteId, n]));
    // by default every note is related to both SPUs (a valid SKU): the relation each test is about is given
    const related = relations ?? Object.fromEntries(notes.map((n) => [n.noteId, [[SPU, true], [SPU2, true]]]));
    const handler = (r) => {
        st.calls.push(r.pathname.replace(P, ''));
        if (r.pathname === `${P}common/whitelist/userid`) return ok(Object.fromEntries(r.body.checkNameList.map((n) => [n, whitelist[n] ?? false])));
        if (r.pathname === `${P}note/batch_note`) {
            st.batchNote.push(r.body);
            const rows = r.body.noteIdList.filter((id) => known.has(id)).map((id) => known.get(id));
            return ok({ notes: rows, total: rows.length });
        }
        if (r.pathname === `${P}spu/note_relate_spu`) {
            st.relate.push(r.body);
            return ok({ relateSpuInfos: r.body.noteIdList.flatMap((id) => (related[id] ?? []).map(([spuId, hasValidSku]) => ({ noteId: id, spuId, hasValidSku }))) });
        }
        if (r.pathname === `${P}note/batch-check`) {
            st.check.push(r.body);
            const ids = r.body.noteIdList;
            return ok({ succNoteIdList: ids.filter((id) => !(id in check)), failNoteIdMap: Object.fromEntries(ids.filter((id) => id in check).map((id) => [id, check[id]])) });
        }
        if (r.pathname === `${P}r2/ad/create`) {
            st.created = r.body;
            return createAnswer ?? ok({ campaignId: ID });
        }
        if (r.pathname === `${P}campaign/update/status`) {
            st.pauseBody = r.body;
            if (pause === 'apply') st.enabled = 0;
            return ok({});
        }
        if (r.pathname === `${P}campaign/list`) return ok({ dataList: [{ campaignId: ID, campaignEnable: st.enabled, campaignFilterState: st.enabled === 1 ? 1 : 2 }], totalCount: 1, totalPage: 1, pageNum: 1, pageSize: 20 });
        if (r.pathname === `${P}r2/ad/detail`) {
            if (detail === 'nodata') return ok({});
            const sent = (st.created?.r2MaterialSetting ?? []).flatMap((e) => e.noteSetting ?? []).filter((n) => n.noteRecType === 0).map((n) => n.noteId);
            const d = { marketingTarget: 3, optimizeTarget: 83, ecomBizSpuId: SPU, limitDayBudget: 1, campaignDayBudget: 30000, constraintValue: 350, startTime: '2026-10-14', expireTime: '', qcpxFlag: 1,
                enableManualSelectNote: st.created?.enableManualSelectNote, excludeNoteIds: [], photoFillInfo: [], aigcMaterialList: [] };
            if (detail === 'echo') d.manualNoteIds = [...new Set(sent)].reverse();
            else if (detail === 'other') d.manualNoteIds = ['note-9999'];
            else if (detail === 'empty') d.manualNoteIds = [];
            return ok({ detailData: d });
        }
        throw new Error(`unexpected request ${r.method} ${r.pathname}`);
    };
    return { st, handler };
}
const run = async (opts, cfg) => {
    const p = platform(cfg);
    const h = harness(p.handler);
    const out = await cmd.run({ ...BASE, ...opts }, h.ctx);
    return { out, r: out.result, h, st: p.st, item: out.result.items?.[0] };
};
const fails = async (opts, cfg, check) => {
    const p = platform(cfg);
    const h = harness(p.handler);
    await assert.rejects(() => cmd.run({ ...BASE, ...opts }, h.ctx), check);
    return { st: p.st, h };
};

test('preview: nothing is read or sent; the body says enableManualSelectNote 1 and has no r2MaterialSetting yet; the notes of each SPU are described', async () => {
    const p = platform();
    const h = harness(p.handler);
    const out = await cmd.run({ ...BASE, execute: undefined, 'note-id': [`${N1},${N2}`] }, h.ctx);
    assert.deepEqual(p.st.calls, []);
    assert.equal(out.exitCode, 0);
    const body = out.result.items[0].request.body;
    assert.equal(body.enableManualSelectNote, 1);
    assert.equal('r2MaterialSetting' in body, false);
    assert.deepEqual(out.result.manualNotes, { groups: [{ spuId: SPU, noteIds: [N1, N2] }], distinctNotes: 2, limit: 200 });
    assert.ok(out.result.options.some((o) => /--note-id: at --execute 2 note\(s\) are read first/.test(o) && /each must be related to its SPU/.test(o)));
    assert.equal(out.result.items[0].outcome, 'PREVIEW');
    // the plain preview is exactly what it was: enableManualSelectNote 0
    const plain = await cmd.run({ ...BASE, execute: undefined }, harness(p.handler).ctx);
    assert.equal(plain.result.items[0].request.body.enableManualSelectNote, 0);
    assert.equal('manualNotes' in plain.result, false);
});

test('execute: whitelist → batch_note → batch-check → ONE create → detail; r2MaterialSetting holds the notes with noteRecType 0, enableManualSelectNote is 1, and the manual ids are read back', async () => {
    const { st, item, out, h } = await run({ 'note-id': [N1, N2] });
    assert.deepEqual(st.calls, ['common/whitelist/userid', 'note/batch_note', 'spu/note_relate_spu', 'note/batch-check', 'r2/ad/create', 'r2/ad/detail']);
    assert.deepEqual(st.batchNote[0], { noteIdList: [N1, N2] });
    assert.deepEqual(st.relate[0], { noteIdList: [N1, N2] }, 'every named note is asked for its relation to the SPU');
    assert.deepEqual(st.check[0], { marketingTarget: 3, optimizeTarget: 83, promotionTarget: 1, placement: 4, ecomBizSpuId: SPU, spuType: 1, noteIdList: [N1, N2] });
    assert.deepEqual(st.created.r2MaterialSetting, [{ ecomBizSpuId: SPU, noteSetting: [
        { noteId: N1, noteSourceType: 1, noteRecType: 0, noteType: 1 }, { noteId: N2, noteSourceType: 1, noteRecType: 0, noteType: 1 },
    ] }]);
    assert.equal(st.created.enableManualSelectNote, 1);
    assert.deepEqual(st.created.excludeNoteIds, []);
    assert.equal(st.created.ecomBizSpuIds[0], SPU);
    assert.equal(item.targetId, String(ID));
    // r2MaterialSetting stays unverifiable as a whole, so a create never ends VERIFIED_SUCCESS; but the manual ids and the switch are compared
    assert.equal(item.outcome, 'ACCEPTED_UNVERIFIED');
    assert.ok(item.readBack.matched.includes('manualNoteIds'));
    assert.ok(item.readBack.matched.includes('enableManualSelectNote'));
    assert.deepEqual(item.readBack.mismatched, []);
    const cannot = item.readBack.cannotVerify.find((c) => c.field === 'r2MaterialSetting');
    assert.match(cannot.reason, /manual note ids are compared with detailData\.manualNoteIds/);
    assert.equal(out.exitCode, 1, 'anything short of VERIFIED exits 1');
    assert.equal(out.result.manualNotes.found, 2);
    assert.deepEqual(out.result.manualNotes.checks, [{ spuId: SPU, accepted: [N1, N2], refused: [] }]);
    assert.ok(h.notes.some((n) => /the notes named are read and judged first/.test(n)));
    // no title / cover / author of a note anywhere in what the command returns
    const text = JSON.stringify(out.result);
    for (const m of ['TITLE-MARK', 'IMAGE-MARK', 'AUTHOR-MARK']) assert.equal(text.includes(m), false, m);
});

test('the body is the page\'s create body: same keys as without --note-id, the setting as built, the registered write accepts it (a refusal would have thrown before the transport)', async () => {
    const withNotes = await run({ 'note-id': [N1] });
    const plainP = platform();
    const plainOut = await cmd.run({ ...BASE, 'material-setting': JSON.stringify([{ ecomBizSpuId: SPU, noteSetting: [] }]) }, harness(plainP.handler).ctx);
    assert.ok(plainOut.result.items[0].targetId);
    assert.deepEqual(Object.keys(withNotes.st.created).sort(), Object.keys(plainP.st.created).sort());
    assert.equal(plainP.st.created.enableManualSelectNote, 0, 'a plain create is unchanged');
});

test('the read-back of the manual ids: a detail that says other ids is a mismatch, one without the field is unverified, an empty list is a mismatch — never a match', async () => {
    const other = await run({ 'note-id': [N1] }, { detail: 'other' });
    assert.deepEqual(other.item.readBack.mismatched.map((m) => m.field), ['manualNoteIds']);
    assert.deepEqual(other.item.readBack.mismatched[0].requested, [N1]);
    assert.equal(other.item.outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(other.item.detail, /read back differently: manualNoteIds/);
    const none = await run({ 'note-id': [N1] }, { detail: 'none' });
    assert.ok(none.item.readBack.unverified.includes('manualNoteIds'));
    assert.match(none.item.detail, /not found in the read-back: [^;]*manualNoteIds/);
    const empty = await run({ 'note-id': [N1] }, { detail: 'empty' });
    assert.deepEqual(empty.item.readBack.mismatched.map((m) => m.field), ['manualNoteIds']);
    assert.deepEqual(empty.item.readBack.mismatched[0].observed, []);
});

test('a note the platform does not return ends the run as STATE_CONFLICT: nothing is created, the row says which note and why', async () => {
    const { r, out, st, item } = await run({ 'note-id': [N1, 'note-9999'] });
    assert.equal(item.outcome, 'STATE_CONFLICT');
    assert.match(item.detail, /nothing was sent: note note-9999: the platform did not return it/);
    assert.equal(st.created, null);
    assert.deepEqual(st.calls, ['common/whitelist/userid', 'note/batch_note', 'spu/note_relate_spu', 'note/batch-check'], 'the note that exists is still judged, so the report is complete');
    assert.equal(out.exitCode, 1);
    assert.deepEqual(r.manualNotes.missing, ['note-9999']);
    assert.equal(item.request.body.enableManualSelectNote, 1);
    assert.equal('r2MaterialSetting' in item.request.body, false, 'no setting was built');
});

test('the picker\'s grey-out rules stop a note: a status of the page\'s table, 禁用 only for accounts on note_disable_white_list, a shop component, an invalid 买手笔记 product', async () => {
    const status = await run({ 'note-id': [N1] }, { notes: [row(N1, { status: 10 })] });
    assert.equal(status.item.outcome, 'STATE_CONFLICT');
    assert.match(status.item.detail, /仅自己可见/);
    assert.equal(status.st.created, null);
    assert.equal(status.st.check.length, 0, 'a blocked note is not sent to the platform\'s validation');
    const disabledOff = await run({ 'note-id': [N1] }, { notes: [row(N1, { disable: 1, disableReason: 'REASON-MARK' })] });
    assert.equal(disabledOff.item.outcome, 'ACCEPTED_UNVERIFIED', 'the 禁用 flag does not count off the whitelist');
    const disabledOn = await run({ 'note-id': [N1] }, { notes: [row(N1, { disable: 1, disableReason: 'REASON-MARK' })], whitelist: { note_disable_white_list: true } });
    assert.equal(disabledOn.item.outcome, 'STATE_CONFLICT');
    assert.match(disabledOn.item.detail, /笔记违规/);
    const shop = await run({ 'note-id': [N1] }, { notes: [row(N1, { cooperateState: true, cooperateComponentType: 2 })] });
    assert.match(shop.item.detail, /已在蒲公英绑定店铺组件/);
    const buyer = await run({ 'note-id': [N1] }, { notes: [row(N1, { noteSourceType: 7, invalidItem: true })], relations: { [N1]: [[SPU, true]] } });
    assert.match(buyer.item.detail, /商品异常/);
});

test('a 买手笔记 or 购物笔记 bound to other products only is 「已绑定其他商品」; bound to this one it passes; the relation is read for those notes only', async () => {
    const elsewhere = await run({ 'note-id': [N1, N2] }, { notes: [row(N1, { noteSourceType: 7 }), row(N2)], relations: { [N1]: [[SPU2, true]], [N2]: [[SPU, true]] } });
    assert.equal(elsewhere.item.outcome, 'STATE_CONFLICT');
    assert.match(elsewhere.item.detail, /note-0001 under spu-aaa-001: 笔记已绑定其他商品/);
    assert.doesNotMatch(elsewhere.item.detail, /note-0002/, 'the note related to this SPU is not a problem');
    const here = await run({ 'note-id': [N1] }, { notes: [row(N1, { noteSourceType: 7 })], relations: { [N1]: [[SPU, true], [SPU2, true]] } });
    assert.equal(here.item.outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(here.st.created.r2MaterialSetting[0].noteSetting, [{ noteId: N1, noteSourceType: 7, noteRecType: 0, noteType: 1 }]);
    const shopping = await run({ 'note-id': [N2] }, { notes: [row(N2, { hasShopGoods: true })], relations: { [N2]: [[SPU2, true]] } });
    assert.match(shopping.item.detail, /购物笔记已绑定其他商品/);
});

test('every named note must be RELATED to its SPU (a relation row with a valid SKU): another SPU\'s relation, no relation, a relation without a valid SKU or one that does not state it all end as STATE_CONFLICT', async () => {
    const cases = [
        ['an ordinary note related to another SPU only', { [N1]: [[SPU2, true]] }, /note-0001 under spu-aaa-001: not related to this SPU — spu\/note_relate_spu lists 1 product/],
        ['a note with no relation row', { [N1]: [] }, /not related to this SPU — spu\/note_relate_spu lists 0 product/],
        ['a relation with no valid SKU', { [N1]: [[SPU, false]] }, /lists 0 product\(s\) with a valid SKU/],
        ['a relation that does not state hasValidSku', { [N1]: [[SPU, null]] }, /lists 0 product\(s\) with a valid SKU/],
    ];
    for (const [what, relations, re] of cases) {
        const { item, st } = await run({ 'note-id': [N1] }, { notes: [row(N1)], relations });
        assert.equal(item.outcome, 'STATE_CONFLICT', what);
        assert.match(item.detail, re, what);
        assert.equal(st.created, null, what);
    }
    // the escape: the page's own rule set — an ordinary note may be added to any product by hand
    const allowed = await run({ 'note-id': [N1], 'allow-unrelated-notes': true }, { notes: [row(N1)], relations: { [N1]: [] } });
    assert.equal(allowed.item.outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(allowed.st.relate, [], 'only 买手笔记 / 购物笔记 are asked for their relation then, as the page asks');
    assert.ok(allowed.r.manualNotes.advisories.some((a) => /--allow-unrelated-notes: a note that is not related to its SPU was not refused/.test(a)));
    assert.equal(allowed.r.manualNotes.requireRelated, false);
    // …but a 买手笔记 bound to ANOTHER product is still refused: that is the page's own rule
    const bound = await run({ 'note-id': [N1], 'allow-unrelated-notes': true }, { notes: [row(N1, { noteSourceType: 7 })], relations: { [N1]: [[SPU2, true]] } });
    assert.equal(bound.item.outcome, 'STATE_CONFLICT');
    assert.match(bound.item.detail, /已绑定其他商品/);
    // …and one with no valid relation row at all is left to the platform, with the advisory
    const noRows = await run({ 'note-id': [N1], 'allow-unrelated-notes': true }, { notes: [row(N1, { noteSourceType: 7 })], relations: {} });
    assert.equal(noRows.item.outcome, 'ACCEPTED_UNVERIFIED');
    assert.ok(noRows.r.manualNotes.advisories.some((a) => /no relation row with a valid SKU was returned for note-0001/.test(a)));
    // the flag alone means nothing
    await fails({ 'allow-unrelated-notes': true, 'material-setting': '[]' }, {}, (e) => usage(e) && /give --note-id/.test(e.message));
});

test('a live room has no SPU to be related to: the relation is asked of 买手笔记 / 购物笔记 only', async () => {
    const { st, item } = await run({ promote: 'live', 'spu-id': undefined, 'live-user-id': 'user-live-1', 'note-id': [N1, N2] }, { notes: [row(N1, { noteSourceType: 7 }), row(N2)], relations: { [N1]: [[SPU, true]] } });
    assert.deepEqual(st.relate, [{ noteIdList: [N1] }]);
    assert.equal(item.outcome, 'ACCEPTED_UNVERIFIED');
});

test('the platform\'s own validation (note/batch-check) refusing a note is STATE_CONFLICT with the platform\'s words, nothing created', async () => {
    const { item, st, r } = await run({ 'note-id': [N1, N2] }, { check: { [N2]: '笔记不满足投放条件' } });
    assert.equal(item.outcome, 'STATE_CONFLICT');
    assert.match(item.detail, /note-0002 under spu-aaa-001: the platform's validation \(note\/batch-check\) refused it: 笔记不满足投放条件/);
    assert.equal(st.created, null);
    assert.deepEqual(r.manualNotes.checks[0].refused, [{ noteId: N2, why: '笔记不满足投放条件' }]);
    assert.deepEqual(r.manualNotes.checks[0].accepted, [N1]);
});

test('several SPUs: every entry is spuId:noteId, each SPU gets its own entry, one batch-check per SPU, and the manual ids cannot be compared with one detail', async () => {
    const { st, item } = await run({ 'spu-id': [SPU, SPU2], 'note-id': [`${SPU}:${N1}`, `${SPU2}:${N2}`, `${SPU2}:${N1}`] });
    assert.deepEqual(st.calls, ['common/whitelist/userid', 'note/batch_note', 'spu/note_relate_spu', 'note/batch-check', 'note/batch-check', 'r2/ad/create', 'r2/ad/detail']);
    assert.deepEqual(st.batchNote[0], { noteIdList: [N1, N2] }, 'a note shared by two SPUs is read once');
    assert.deepEqual(st.check.map((c) => [c.ecomBizSpuId, c.noteIdList]), [[SPU, [N1]], [SPU2, [N2, N1]]]);
    assert.deepEqual(st.created.r2MaterialSetting.map((e) => [e.ecomBizSpuId, e.noteSetting.map((n) => n.noteId)]), [[SPU, [N1]], [SPU2, [N2, N1]]]);
    const reasons = item.readBack.cannotVerify.map((c) => `${c.field}: ${c.reason}`).join(' | ');
    assert.match(reasons, /2 SPUs were sent and r2\/ad\/detail describes one/);
    assert.equal(item.readBack.matched.includes('manualNoteIds'), false);
    // a bare note id with several SPUs has no product to go under: refused before anything is read
    const { st: st2 } = await fails({ 'spu-id': [SPU, SPU2], 'note-id': [N1] }, {}, (e) => usage(e) && /spuId.*noteId/.test(e.message));
    assert.deepEqual(st2.calls, []);
    await fails({ 'spu-id': [SPU, SPU2], 'note-id': [`${SPU}:${N1}`] }, {}, (e) => usage(e) && new RegExp(SPU2).test(e.message));
});

test('live: the notes are a plain list under [{noteSetting}], batch-check carries the live room, there is no relation or SPU in the plan', async () => {
    const { st, item } = await run({ promote: 'live', 'spu-id': undefined, 'live-user-id': 'user-live-1', 'note-id': [N1, N2] });
    assert.deepEqual(st.calls, ['common/whitelist/userid', 'note/batch_note', 'note/batch-check', 'r2/ad/create', 'r2/ad/detail']);
    assert.deepEqual(st.check[0], { marketingTarget: 8, optimizeTarget: 84, promotionTarget: 18, placement: 4, liveUserId: 'user-live-1', noteIdList: [N1, N2] });
    assert.deepEqual(st.created.r2MaterialSetting, [{ noteSetting: [{ noteId: N1, noteSourceType: 1, noteRecType: 0, noteType: 1 }, { noteId: N2, noteSourceType: 1, noteRecType: 0, noteType: 1 }] }]);
    assert.equal(st.created.enableManualSelectNote, 1);
    assert.equal(st.created.liveUserId, 'user-live-1');
    assert.equal(item.readBack.matched.includes('manualNoteIds'), true, 'a live room sends no SPU list: the set is comparable');
});

test('--note-id is one of three sources: with --auto-notes, --material-setting, --material-setting-file, or --extra naming the same keys it is refused before anything is read', async () => {
    const bad = [
        [{ 'note-id': [N1], 'auto-notes': true }, /--auto-notes/],
        [{ 'note-id': [N1], 'material-setting': '[]' }, /--material-setting/],
        [{ 'note-id': [N1], 'material-setting-file': '/nonexistent/setting.json' }, /--material-setting/],
        [{ 'note-id': [N1], extra: '{"r2MaterialSetting": []}' }, /--extra/],
        [{ 'note-id': [N1], extra: '{"enableManualSelectNote": 0}' }, /--extra/],
        [{ 'note-id': [N1], 'exclude-note-id': [N1] }, /--exclude-note-id/],
        [{ 'note-id': ['a b'] }, /not a note id/],
        [{ 'note-id': [N1, N1] }, /twice/],
        [{ 'note-id': [`${SPU2}:${N1}`] }, /not one of --spu-id/],
    ];
    for (const [opts, re] of bad) {
        const { st } = await fails(opts, {}, (e) => usage(e) && re.test(e.message));
        assert.deepEqual(st.calls, [], `nothing read or sent for ${JSON.stringify(opts)}`);
    }
});

test('a note that is in --exclude-note-id may not be a manual note, but excluding OTHER notes beside manual ones is fine and goes out as excludeNoteIds', async () => {
    const { st } = await run({ 'note-id': [N1], 'exclude-note-id': [N3] });
    assert.deepEqual(st.created.excludeNoteIds, [N3]);
    assert.deepEqual(st.created.r2MaterialSetting[0].noteSetting.map((n) => n.noteId), [N1]);
});

/** Run `fn` with the registry's http record of `id` taken away and put back afterwards: the gate tests are about "no record yet" and the real records are a person's edits. */
async function withoutHttpRecord(id, fn) {
    const entry = writeEntry(id);
    const saved = entry.http;
    delete entry.http;
    try { return await fn(); } finally { if (saved) entry.http = saved; }
}

test('direct HTTP is closed for the create while the registry has no http record for it: from the flag, from XHS_TRANSPORT, with an unknown transport, or with the acceptance flag on the page — refused before anything is announced, read or sent', () => withoutHttpRecord('ad.r2.create', async () => {
    for (const [extra, env, why] of [
        [{ transport: 'http' }, {}, /has not been accepted over HTTP/],
        [{ transport: 'http', 'session-file': '/nonexistent/session.json' }, {}, /has not been accepted over HTTP/],
        [{}, { XHS_TRANSPORT: 'http' }, /has not been accepted over HTTP/],
        [{ transport: 'bogus' }, {}, /must be page or http/],
        [{ 'http-acceptance': true }, {}, /needs --transport http/],
        [{ transport: 'page', 'http-acceptance': true }, {}, /needs --transport http/],
    ]) {
        const p = platform();
        const h = harness(p.handler);
        h.ctx.env = env;
        let made = 0;
        const make = h.ctx.transportFactory;
        h.ctx.transportFactory = (...a) => { made += 1; return make(...a); };
        await assert.rejects(() => cmd.run({ ...BASE, 'note-id': [N1], ...extra }, h.ctx), (e) => usage(e) && why.test(e.message), JSON.stringify([extra, env]));
        assert.deepEqual([made, p.st.calls, h.seen.length, h.notes], [0, [], 0, []], JSON.stringify([extra, env]));
    }
    // a preview names no transport and sends nothing, whatever it is given
    for (const extra of [{ transport: 'http' }, { transport: 'http', 'http-acceptance': true }, { 'http-acceptance': true }]) {
        const p = platform();
        const h = harness(p.handler);
        const out = await cmd.run({ ...BASE, 'note-id': [N1], execute: undefined, ...extra }, h.ctx);
        assert.deepEqual([out.result.executed, out.exitCode, p.st.calls], [false, 0, []], JSON.stringify(extra));
    }
    assert.equal(typeof cmd.options['http-acceptance'], 'object', 'the command takes the acceptance flag');
}));

test('a row that states no noteType is a SCHEMA_MISMATCH before the create (the page would drop the key; this does not guess); a row that states no noteSourceType is sent as 我的笔记 and says so', async () => {
    const p = platform({ notes: [{ noteId: N1, noteSourceType: 1 }] });
    const h = harness(p.handler);
    await assert.rejects(() => cmd.run({ ...BASE, 'note-id': [N1] }, h.ctx), (e) => mismatch(e) && /noteType/.test(e.message));
    assert.equal(p.st.created, null);
    const { st, r } = await run({ 'note-id': [N1] }, { notes: [{ noteId: N1, noteType: 2 }] });
    assert.deepEqual(st.created.r2MaterialSetting[0].noteSetting, [{ noteId: N1, noteSourceType: 1, noteRecType: 0, noteType: 2 }]);
    assert.ok(r.manualNotes.advisories.some((a) => /state no noteSourceType: sent as 我的笔记 \(1\)/.test(a)));
});

test('advisories: fewer than 30 notes (the page\'s warning), arkad_r2_ube off (recommended notes are not added), the rules this does not reproduce; whitelists decide what is said', async () => {
    const { r } = await run({ 'note-id': [N1] });
    const adv = r.manualNotes.advisories.join(' | ');
    assert.equal(r.manualNotes.requireRelated, true);
    assert.match(adv, /1 note\(s\).*不足30篇/);
    assert.match(adv, /arkad_r2_ube is off/);
    assert.match(adv, /not reproduced: the page's rules for a 买手商品 SPU/);
    const ube = await run({ 'note-id': [N1] }, { whitelist: { arkad_r2_ube: true } });
    assert.equal(ube.r.manualNotes.advisories.some((a) => /arkad_r2_ube is off/.test(a)), false);
    const modes = await run({ 'note-id': [N1] }, { whitelist: { arkad_r2_subtask_promotion_func_whitelist: true, arkad_r2_support_close_promotion_whitelist: true } });
    assert.ok(modes.r.manualNotes.advisories.some((a) => /promotionTargetMode/.test(a)));
    const thirty = Array.from({ length: 30 }, (_, i) => `note-${String(i).padStart(4, '0')}`);
    const many = await run({ 'note-id': thirty }, { notes: thirty.map((id) => row(id)) });
    assert.equal(many.r.manualNotes.advisories.some((a) => /不足30篇/.test(a)), false, '30 notes is not under the page\'s warning');
});

test('--pause-after-create composes with --note-id: the notes are judged first, then create, ONE pause, then the read-back', async () => {
    const { st, r } = await run({ 'note-id': [N1], 'pause-after-create': true });
    assert.deepEqual(st.calls, ['common/whitelist/userid', 'note/batch_note', 'spu/note_relate_spu', 'note/batch-check', 'r2/ad/create', 'campaign/update/status', 'campaign/list', 'r2/ad/detail']);
    assert.equal(r.pauseAfterCreate.confirmed, true);
    // a refused note stops everything, the pause included
    const refused = await run({ 'note-id': [N1], 'pause-after-create': true }, { check: { [N1]: 'no' } });
    assert.equal(refused.item.outcome, 'STATE_CONFLICT');
    assert.equal(refused.st.pauseBody, null);
});

test('--auto-notes and the plain flow are untouched: no note read of this command, enableManualSelectNote 0', async () => {
    const p = platform();
    const out = await cmd.run({ ...BASE, 'material-setting': JSON.stringify([{ ecomBizSpuId: SPU, noteSetting: [] }]) }, harness(p.handler).ctx);
    assert.deepEqual(p.st.calls, ['r2/ad/create', 'r2/ad/detail']);
    assert.equal(p.st.created.enableManualSelectNote, 0);
    assert.equal(out.result.manualNotes, undefined);
    assert.equal(out.result.items[0].readBack.matched.includes('manualNoteIds'), false);
});

test('the option and its help are registered', () => {
    assert.deepEqual(cmd.options['note-id'], { type: 'list' });
    assert.match(cmd.help, /--note-id <id>/);
    assert.match(cmd.help, /ONLY these notes/);
});

test('a detail answered without detailData: the manual ids are unverified (nothing to compare), the row says so, and nothing is thrown', async () => {
    const { item, out } = await run({ 'note-id': [N1] }, { detail: 'nodata' });
    assert.equal(item.outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item.detail, /r2\/ad\/detail answered without detailData/);
    assert.ok(item.readBack.unverified.includes('manualNoteIds'));
    assert.equal(out.exitCode, 1);
});

test('a create answer with no campaign id is not read back at all: no detail request, the row says why', async () => {
    const { st, item } = await run({ 'note-id': [N1] }, { createAnswer: ok({}) });
    assert.equal(st.calls.includes('r2/ad/detail'), false);
    assert.match(item.detail, /the read-back failed \(the create answer carried no data\.campaignId/);
    assert.equal(item.outcome, 'ACCEPTED_UNVERIFIED');
});

test('--extra beside --note-id is merged as always; only the two keys --note-id sets are refused', async () => {
    const { st } = await run({ 'note-id': [N1], extra: '{"qcpxFlag": 1}' });
    assert.equal(st.created.qcpxFlag, 1);
    assert.deepEqual(st.created.r2MaterialSetting[0].noteSetting.map((n) => n.noteId), [N1]);
    await fails({ 'note-id': [N1], extra: '[1]' }, {}, (e) => usage(e) && /--extra must be a JSON object/.test(e.message));
});

test('resolveManualNotes asks for the relation of every named note unless told not to (the default is the strict rule), and reports what it read without a note title, cover or author', async () => {
    const p = platform({ notes: [row(N1)], relations: { [N1]: [] } });
    const h = harness(p.handler);
    let read;
    await (async () => {
        const { withPage } = await import('../src/commands/named.mjs');
        return withPage({}, h.ctx, async ({ t, site, timeoutMs }) => {
            read = noteReader({ t, site, timeoutMs });
            const plan = planManualNotes({ entries: [N1], spuIds: [SPU] });
            const body = { marketingTarget: 3, optimizeTarget: 83 };
            const strict = await resolveManualNotes({ read, plan, promote: 'goods', body });
            assert.equal(strict.ok, false, 'no requireRelated given: every named note must be related');
            assert.match(strict.problems[0], /not related to this SPU/);
            assert.equal(strict.report.requireRelated, true);
            assert.equal(strict.materialSetting, null);
            const lax = await resolveManualNotes({ read, plan, promote: 'goods', body, requireRelated: false });
            assert.equal(lax.ok, true);
            assert.deepEqual(lax.materialSetting, [{ ecomBizSpuId: SPU, noteSetting: [{ noteId: N1, noteSourceType: 1, noteRecType: 0, noteType: 1 }] }]);
            const text = JSON.stringify([strict, lax]);
            for (const m of ['TITLE-MARK', 'IMAGE-MARK', 'AUTHOR-MARK']) assert.equal(text.includes(m), false, m);
            return null;
        });
    })();
});

test('the advisories of a manual create say each thing only when it is so', async () => {
    const both = await run({ 'note-id': [N1] }, { whitelist: { arkad_r2_subtask_promotion_func_whitelist: true, arkad_r2_support_close_promotion_whitelist: true } });
    assert.ok(both.r.manualNotes.advisories.some((a) => /promotionTargetMode/.test(a)));
    for (const one of [{ arkad_r2_subtask_promotion_func_whitelist: true }, { arkad_r2_support_close_promotion_whitelist: true }, {}]) {
        const r = await run({ 'note-id': [N1] }, { whitelist: one });
        assert.equal(r.r.manualNotes.advisories.some((a) => /promotionTargetMode/.test(a)), false, JSON.stringify(one));
    }
    // the default is the strict rule: no "--allow-unrelated-notes" advisory, for goods or live
    const strict = await run({ 'note-id': [N1] });
    assert.equal(strict.r.manualNotes.advisories.some((a) => /--allow-unrelated-notes/.test(a)), false);
    const live = await run({ promote: 'live', 'spu-id': undefined, 'live-user-id': 'user-live-1', 'note-id': [N1], 'allow-unrelated-notes': true });
    assert.equal(live.r.manualNotes.advisories.some((a) => /--allow-unrelated-notes/.test(a)), false, 'a live room has no SPU for it to relax');
    assert.equal(live.r.manualNotes.requireRelated, null);
    // allowed, goods: the advisory is there, and an ordinary note with no relation is not listed as an unrelated 买手 / 购物 note
    const allowed = await run({ 'note-id': [N1], 'allow-unrelated-notes': true }, { notes: [row(N1)], relations: { [N1]: [] } });
    assert.equal(allowed.r.manualNotes.advisories.some((a) => /--allow-unrelated-notes: a note that is not related/.test(a)), true);
    assert.equal(allowed.r.manualNotes.advisories.some((a) => /no relation row with a valid SKU was returned/.test(a)), false);
    // an advisory of fewer than 30 notes is for a plan that carries some
    const one = await run({ 'note-id': [N1] });
    assert.ok(one.r.manualNotes.advisories.some((a) => /SPU spu-aaa-001: 1 note\(s\)/.test(a)));
    const lv = await run({ promote: 'live', 'spu-id': undefined, 'live-user-id': 'user-live-1', 'note-id': [N1] });
    assert.ok(lv.r.manualNotes.advisories.some((a) => /the live room: 1 note\(s\).*直播间相关笔记不足30篇/.test(a)));
});

test('option parsing of the create body that sits beside --note-id: whole numbers, numbers, one material source, a JSON array, an object --extra, a readable file', async () => {
    const bad = [
        [{ 'qcpx-flag': 'x' }, /--qcpx-flag must be an integer/],
        [{ 'marketing-target': '3.5' }, /--marketing-target must be an integer/],
        [{ 'new-customer-roi': '1.5', 'new-customer-ratio': 'x' }, /--new-customer-ratio must be a number/],
        [{ 'material-setting': '[]', 'material-setting-file': '/x' }, /--material-setting or --material-setting-file, not both/],
        [{ 'material-setting-file': '/nonexistent/setting.json' }, /cannot read --material-setting-file \(ENOENT\)/],
        [{ 'material-setting': '{"a":1}' }, /r2MaterialSetting must be a JSON array/],
        [{ extra: 'null' }, /--extra must be a JSON object/],
        [{ extra: '"x"' }, /--extra must be a JSON object/],
    ];
    for (const [opts, re] of bad) {
        const p = platform();
        await assert.rejects(() => cmd.run({ ...BASE, execute: undefined, ...opts }, harness(p.handler).ctx), (e) => usage(e) && re.test(e.message), JSON.stringify(opts));
        assert.deepEqual(p.st.calls, []);
    }
});

test('the pause of --pause-after-create beside --note-id reports what it did: requested, sent, the answer, the switch read, the time taken; an empty campaign id is no campaign', async () => {
    const { r } = await run({ 'note-id': [N1], 'pause-after-create': true });
    assert.equal(r.executed, true);
    assert.equal(r.pauseAfterCreate.requested, true);
    assert.equal(r.pauseAfterCreate.sent, true);
    assert.equal(r.pauseAfterCreate.answeredOk, true);
    assert.equal(r.pauseAfterCreate.campaignEnable, 0);
    assert.equal(r.pauseAfterCreate.confirmed, true);
    assert.ok(Number.isInteger(r.pauseAfterCreate.ms) && r.pauseAfterCreate.ms >= 0 && r.pauseAfterCreate.ms < 60000);
    // an answer that carried an empty campaign id is no campaign either: no detail read, nothing to pause, and the pause says it was asked for
    const none = await run({ 'note-id': [N1], 'pause-after-create': true }, { createAnswer: ok({ campaignId: '' }) });
    assert.equal(none.st.calls.includes('campaign/update/status'), false);
    assert.equal(none.st.calls.includes('r2/ad/detail'), false);
    assert.equal(none.r.pauseAfterCreate.requested, true);
    assert.equal(none.r.pauseAfterCreate.sent, false);
    assert.equal(none.out.exitCode, 1);
    assert.match(none.item.detail, /the read-back failed \(the create answer carried no data\.campaignId/, 'an empty id is "no campaign id", not an answer without detailData');
    // a pause whose request got no answer is "not answered", and it was still sent
    const p = platform();
    const orig = p.handler;
    const h = harness((r) => {
        if (r.pathname === `${P}campaign/update/status`) throw new Error('socket hang up');
        return orig(r);
    });
    const out = await cmd.run({ ...BASE, 'note-id': [N1], 'pause-after-create': true }, h.ctx);
    assert.equal(out.result.pauseAfterCreate.answeredOk, false);
    assert.equal(out.result.pauseAfterCreate.sent, true, 'handed to the network: it may have gone out');
    assert.equal(out.result.pauseAfterCreate.confirmed, false);
    assert.match(out.result.pauseAfterCreate.message, /socket hang up/);
});

// ════════ direct HTTP: the acceptance run of the create, its pause, a write the registry records, and the page transport unchanged ════════

const READS = ['common/whitelist/userid', 'note/batch_note', 'spu/note_relate_spu', 'note/batch-check'];
const lowered = (headers) => Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
const ACCEPT = { transport: 'http', 'http-acceptance': true, 'session-file': '/unused' };

test('the ACCEPTANCE run of the create (--transport http --http-acceptance): the whole read chain, ONE create with the page\'s headers, signed here, over HTTP; the result and the note say so', () => withoutHttpRecord('ad.r2.create', async () => {
    const { out, r, item, h, st } = await run({ 'note-id': [N1], ...ACCEPT });
    assert.deepEqual([r.transport, r.httpAcceptanceRun, item.outcome, out.exitCode], ['http', true, 'ACCEPTED_UNVERIFIED', 1]);
    assert.deepEqual(st.calls, [...READS, 'r2/ad/create', 'r2/ad/detail']);
    const creates = h.seen.filter((s) => s.pathname === `${P}r2/ad/create`);
    assert.equal(creates.length, 1, 'ONE create');
    const sent = lowered(creates[0].headers);
    assert.ok(sent['x-s'] && sent['x-t'] && sent['x-s-common'], 'signed as 乘风 here');
    assert.deepEqual(Object.fromEntries(R2_CREATE_HEADERS.map(([k]) => [k, sent[k]])), Object.fromEntries(R2_CREATE_HEADERS), 'the page\'s own headers go too');
    assert.ok(h.notes.some((n) => /^\[HTTP-WRITE\] the ACCEPTANCE run of ad\.r2\.create over direct HTTP: one send/.test(n)));
    assert.ok(h.notes.some((n) => /^\[WRITE\] /.test(n)), 'the write is announced as ever');
}));

test('the create is the same bytes over both transports: the transport changes who sends it, not what is sent', () => withoutHttpRecord('ad.r2.create', async () => {
    const page = await run({ 'note-id': [N1, N2] });
    const http = await run({ 'note-id': [N1, N2], ...ACCEPT });
    const rawOf = (h) => h.seen.find((s) => s.pathname === `${P}r2/ad/create`).rawBody;
    assert.equal(typeof rawOf(page.h), 'string');
    assert.equal(rawOf(http.h), rawOf(page.h));
}));

test('over HTTP, --pause-after-create sends the pause too — as the registered ad.campaign.status over the same transport, once — and is refused before anything is read when that write is not recorded as accepted over HTTP', async () => {
    assert.ok(writeEntry('ad.campaign.status').http, 'the pause write has been accepted over HTTP (VALIDATION F51)');
    await withoutHttpRecord('ad.r2.create', async () => {
        const { r, item, h, st } = await run({ 'note-id': [N1], 'pause-after-create': true, ...ACCEPT });
        assert.deepEqual([r.transport, r.httpAcceptanceRun, r.pauseAfterCreate.sent, r.pauseAfterCreate.confirmed, item.outcome], ['http', true, true, true, 'ACCEPTED_UNVERIFIED']);
        assert.deepEqual(st.pauseBody, { actionType: 2, campaignIds: [ID] });
        assert.deepEqual(st.calls, [...READS, 'r2/ad/create', 'campaign/update/status', 'campaign/list', 'r2/ad/detail']);
        const pause = h.seen.find((s) => s.pathname === `${P}campaign/update/status`);
        assert.ok(lowered(pause.headers)['x-s'], 'the pause is signed here too');
    });
    // the pause is not recorded: a run that could not pause is refused before anything is announced, read or sent
    await withoutHttpRecord('ad.campaign.status', () => withoutHttpRecord('ad.r2.create', async () => {
        const p = platform();
        const h = harness(p.handler);
        await assert.rejects(() => cmd.run({ ...BASE, 'note-id': [N1], 'pause-after-create': true, ...ACCEPT }, h.ctx), (e) => usage(e) && /ad\.campaign\.status to be recorded as accepted over HTTP/.test(e.message));
        assert.deepEqual([h.seen.length, h.notes, p.st.calls], [0, [], []]);
        // on the page the same pause needs no record, and without --pause-after-create the HTTP run goes on (the create alone is the acceptance run)
        const onPage = await run({ 'note-id': [N1], 'pause-after-create': true });
        assert.deepEqual([onPage.r.pauseAfterCreate.confirmed, 'transport' in onPage.r], [true, false]);
        const { r, st } = await run({ 'note-id': [N1], ...ACCEPT });
        assert.deepEqual([r.transport, r.items[0].outcome, st.calls.filter((c) => c === 'r2/ad/create').length, st.calls.includes('campaign/update/status')], ['http', 'ACCEPTED_UNVERIFIED', 1, false]);
    }));
});

test('a write the registry records as accepted goes over HTTP without the flag (the record is a person\'s edit: set here for one test and taken away); the acceptance flag then changes nothing', () => withoutHttpRecord('ad.r2.create', async () => {
    const entry = writeEntry('ad.r2.create');
    entry.http = { date: '2026-01-01', section: 'test' };
    try {
        for (const [extra, env] of [[{ transport: 'http', 'session-file': '/unused' }, {}], [ACCEPT, {}], [{}, { XHS_TRANSPORT: 'http' }]]) {
            const p = platform();
            const h = harness(p.handler);
            h.ctx.env = env;
            const out = await cmd.run({ ...BASE, 'note-id': [N1], ...extra }, h.ctx);
            assert.deepEqual([out.result.transport, out.result.httpAcceptanceRun, out.result.items[0].outcome, p.st.calls.filter((c) => c === 'r2/ad/create').length], ['http', false, 'ACCEPTED_UNVERIFIED', 1], JSON.stringify([extra, env]));
            assert.ok(h.notes.some((n) => /^\[HTTP-WRITE\] ad\.r2\.create is recorded as accepted over HTTP/.test(n)));
        }
    } finally {
        delete entry.http;
    }
    // the record gone, the gate is closed again
    const p = platform();
    await assert.rejects(() => cmd.run({ ...BASE, 'note-id': [N1], transport: 'http' }, harness(p.handler).ctx), (e) => usage(e) && /has not been accepted over HTTP/.test(e.message));
    assert.deepEqual(p.st.calls, []);
}));

test('the registry records the create as accepted over HTTP (acceptance run of 2026-10-16, VALIDATION F60): --transport http needs no acceptance flag, and the pause goes along', async () => {
    assert.deepEqual(writeEntry('ad.r2.create').http, { date: '2026-10-16', section: '三十四' });
    const { r, item, h, st } = await run({ 'note-id': [N1], 'pause-after-create': true, transport: 'http', 'session-file': '/unused' });
    assert.deepEqual([r.transport, r.httpAcceptanceRun, item.outcome, st.calls.filter((c) => c === 'r2/ad/create').length, r.pauseAfterCreate.confirmed], ['http', false, 'ACCEPTED_UNVERIFIED', 1, true]);
    assert.ok(h.notes.some((n) => /^\[HTTP-WRITE\] ad\.r2\.create is recorded as accepted over HTTP/.test(n)));
});

test('the page transport is unchanged: no transport named in the result, no HTTP note, the same reads and one create', async () => {
    const { r, item, h, st } = await run({ 'note-id': [N1] });
    assert.deepEqual(['transport' in r, 'httpAcceptanceRun' in r], [false, false]);
    assert.deepEqual([item.outcome, st.calls], ['ACCEPTED_UNVERIFIED', [...READS, 'r2/ad/create', 'r2/ad/detail']]);
    assert.equal(h.notes.some((n) => /HTTP-WRITE/.test(n)), false);
});
