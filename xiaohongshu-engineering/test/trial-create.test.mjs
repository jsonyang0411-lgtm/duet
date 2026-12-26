// `trial-create --auto-notes` and `--pause-after-create` against a simulated platform (the campaign list, r2/ad/detail, the whitelist and recommended-note reads, the create and the
// pause). Every answer shape here is the page's own and the fixtures are fictitious (the one real create, 2026-10-15, docs/VALIDATION.md F44, answered code 0 / success true / data {campaignId}). Asserted: what is read and sent in which order, that the pause is
// ONE request sent before the read-back, that a pause that is not confirmed is said (result, stderr, exit code), and that nothing is created when the notes are missing.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as cmd from '../src/commands/trial-create.mjs';
import { writeEntry } from '../src/write-guard.mjs';
import { harness, ok, usage } from './support/http-harness.mjs';

const P = '/api/edith/ad/';
const ID = 4000000001;                        // a fictitious campaign id
const SPU = 'spu-aaa-001';                    // a fictitious SPU id
const BASE = { 'spu-id': [SPU], roi: '3.5', budget: '300', start: '2026-10-14', execute: true };

/** The simulated platform. `pause` decides what the pause does: 'apply' (the switch goes to 0), 'ignore' (ok, nothing changes), 'refuse' (the platform says no). */
function platform({ notes = [{ noteId: 'note-1', noteSourceType: 1, noteType: 1, recoSpuIds: [SPU] }], createAnswer, pause = 'apply', ube = false } = {}) {
    const st = { enabled: 1, calls: [], created: null };
    const handler = (r) => {
        st.calls.push(r.pathname.replace(P, ''));
        if (r.pathname === `${P}common/whitelist/userid`) return ok(Object.fromEntries(r.body.checkNameList.map((n) => [n, n === 'arkad_r2_ube' ? ube : false])));
        if (r.pathname === `${P}note/query_recommend_note`) return ok({ notes });
        if (r.pathname === `${P}r2/ad/create`) {
            st.created = r.body;
            return createAnswer ?? ok({ campaignId: ID });
        }
        if (r.pathname === `${P}campaign/update/status`) {
            st.pauseBody = r.body;
            if (pause === 'refuse') return { code: 100100, success: false, msg: '计划状态不允许操作', data: null };
            if (pause === 'apply') st.enabled = 0;
            return ok({});
        }
        if (r.pathname === `${P}campaign/list`) return ok({ dataList: [{ campaignId: ID, campaignEnable: st.enabled, campaignFilterState: st.enabled === 1 ? 1 : 2 }], totalCount: 1, totalPage: 1, pageNum: 1, pageSize: 20 });
        if (r.pathname === `${P}r2/ad/detail`) {
            return ok({ detailData: { marketingTarget: 3, optimizeTarget: 83, ecomBizSpuId: SPU, limitDayBudget: 1, campaignDayBudget: 30000, constraintValue: 350, startTime: '2026-10-14', expireTime: '', qcpxFlag: 1, enableManualSelectNote: 0, excludeNoteIds: [], photoFillInfo: [], aigcMaterialList: [] } });
        }
        throw new Error(`unexpected request ${r.method} ${r.pathname}`);
    };
    return { st, handler };
}
const run = async (opts, cfg) => {
    const p = platform(cfg);
    const h = harness(p.handler);
    const out = await cmd.run({ ...BASE, ...opts }, h.ctx);
    return { out, r: out.result, h, st: p.st };
};

test('--auto-notes: the recommended notes are read first and become r2MaterialSetting; ONE create, then the detail', async () => {
    const { r, st, h } = await run({ 'auto-notes': true });
    assert.deepEqual(st.calls, ['common/whitelist/userid', 'note/query_recommend_note', 'r2/ad/create', 'r2/ad/detail']);
    assert.deepEqual(st.created.r2MaterialSetting, [{ ecomBizSpuId: SPU, noteSetting: [{ noteId: 'note-1', noteSourceType: 1, noteRecType: 10, noteType: 1 }] }]);
    assert.equal(r.items[0].outcome, 'ACCEPTED_UNVERIFIED', 'r2MaterialSetting has no read-back field, so a create never ends VERIFIED_SUCCESS');
    assert.equal(r.items[0].targetId, String(ID));
    assert.equal('pauseAfterCreate' in r, false);
    assert.ok(h.notes.some((n) => /recommended notes are read first/.test(n)));
});

test('--auto-notes: an SPU without a recommended note is refused with nothing created', async () => {
    const p = platform({ notes: [] });
    const h = harness(p.handler);
    await assert.rejects(() => cmd.run({ ...BASE, 'auto-notes': true }, h.ctx), (e) => usage(e) && /no recommended note for spu-aaa-001/.test(e.message));
    assert.deepEqual(p.st.calls, ['common/whitelist/userid', 'note/query_recommend_note']);
    assert.equal(p.st.created, null);
});

test('--auto-notes and an explicit material setting are two sources: refused before anything is read', async () => {
    const p = platform();
    const h = harness(p.handler);
    await assert.rejects(() => cmd.run({ ...BASE, 'auto-notes': true, 'material-setting': '[]' }, h.ctx), usage);
    assert.deepEqual(p.st.calls, []);
});

test('without --auto-notes or a material setting an execute is refused, and the message names --auto-notes', async () => {
    const p = platform();
    const h = harness(p.handler);
    await assert.rejects(() => cmd.run({ ...BASE }, h.ctx), (e) => usage(e) && /--auto-notes/.test(e.hint ?? ''));
    assert.deepEqual(p.st.calls, []);
});

test('--pause-after-create: the pause is ONE request sent before the detail read-back, then the switch is read; confirmed only when campaignEnable is 0', async () => {
    const { r, st, h } = await run({ 'auto-notes': true, 'pause-after-create': true });
    assert.deepEqual(st.calls, ['common/whitelist/userid', 'note/query_recommend_note', 'r2/ad/create', 'campaign/update/status', 'campaign/list', 'r2/ad/detail']);
    assert.deepEqual(st.pauseBody, { actionType: 2, campaignIds: [ID] });
    assert.equal(r.pauseAfterCreate.confirmed, true);
    assert.equal(r.pauseAfterCreate.campaignEnable, 0);
    assert.equal(r.pauseAfterCreate.answeredOk, true);
    assert.ok(r.items[0].readBack.notes.some((n) => /paused right after the create: confirmed/.test(n)));
    assert.equal(h.notes.some((n) => /PLAN_MAY_BE_ON/.test(n)), false);
});

test('--pause-after-create: a pause the platform refuses is reported, the campaign is read as still on, the exit code is 1 and the way to pause by hand is printed', async () => {
    const { r, out, h } = await run({ 'auto-notes': true, 'pause-after-create': true }, { pause: 'refuse' });
    assert.equal(r.pauseAfterCreate.confirmed, false);
    assert.equal(r.pauseAfterCreate.answeredOk, false);
    assert.match(r.pauseAfterCreate.message, /计划状态不允许操作/);
    assert.equal(r.pauseAfterCreate.campaignEnable, 1);
    assert.equal(out.exitCode, 1);
    assert.ok(h.notes.some((n) => new RegExp(`PLAN_MAY_BE_ON.*campaign-status --campaign-id ${ID} --action pause`).test(n)));
});

test('--pause-after-create: an ok answer that changed nothing is not "paused": the switch read decides', async () => {
    const { r, out } = await run({ 'auto-notes': true, 'pause-after-create': true }, { pause: 'ignore' });
    assert.equal(r.pauseAfterCreate.answeredOk, true);
    assert.equal(r.pauseAfterCreate.confirmed, false);
    assert.equal(r.pauseAfterCreate.campaignEnable, 1);
    assert.equal(out.exitCode, 1);
});

test('--pause-after-create: a create answer without a campaign id has nothing to pause, and says so', async () => {
    const p = platform({ createAnswer: ok({}) });
    const h = harness(p.handler);
    const out = await cmd.run({ ...BASE, 'auto-notes': true, 'pause-after-create': true }, h.ctx);
    assert.equal(p.st.calls.includes('campaign/update/status'), false);
    assert.equal(out.result.pauseAfterCreate.sent, false);
    assert.equal(out.result.pauseAfterCreate.confirmed, false);
    assert.equal(out.exitCode, 1);
});

test('--pause-after-create: a create the platform refused (code 10002, 商品暂无关联笔记 — live 2026-10-14) created nothing: no pause is sent and no plan is said to be on', async () => {
    const refusal = { code: 10002, success: false, msg: '商品:spu-aaa-001暂无关联笔记，请先在千帆后台为该商品创建或关联笔记', data: null };
    const { r, out, st, h } = await run({ 'auto-notes': true, 'pause-after-create': true }, { createAnswer: refusal });
    assert.equal(r.items[0].outcome, 'FAILED');
    assert.match(r.items[0].detail, /暂无关联笔记/);
    assert.equal(st.calls.includes('campaign/update/status'), false, 'nothing to pause');
    assert.deepEqual([r.pauseAfterCreate.sent, r.pauseAfterCreate.confirmed, r.pauseAfterCreate.nothingToPause], [false, false, true]);
    assert.equal(h.notes.some((n) => /PLAN_MAY_BE_ON/.test(n)), false);
    assert.equal(out.exitCode, 1, 'a FAILED create is not clean');
});

test('preview: nothing is read or sent, and the two options are only described', async () => {
    const p = platform();
    const h = harness(p.handler);
    const out = await cmd.run({ ...BASE, execute: undefined, 'auto-notes': true, 'pause-after-create': true }, h.ctx);
    assert.deepEqual(p.st.calls, []);
    assert.equal(out.result.executed, false);
    assert.equal(out.result.items[0].outcome, 'PREVIEW');
    assert.equal(out.result.items[0].request.body.r2MaterialSetting, undefined);
    assert.equal(out.result.options.length, 2);
});

test('--auto-notes over direct HTTP (the acceptance run of the create, with --pause-after-create): the recommended notes are read over HTTP, ONE create, the pause, the detail; the create and the pause are signed here', async () => {
    const entry = writeEntry('ad.r2.create');
    const saved = entry.http;
    delete entry.http;      // the real record, once there is one, is a person's edit: the gate test is about "no record yet"
    try {
        const { r, st, h } = await run({ 'auto-notes': true, 'pause-after-create': true, transport: 'http', 'http-acceptance': true, 'session-file': '/unused' });
        assert.deepEqual(st.calls, ['common/whitelist/userid', 'note/query_recommend_note', 'r2/ad/create', 'campaign/update/status', 'campaign/list', 'r2/ad/detail']);
        assert.deepEqual([r.transport, r.httpAcceptanceRun, r.pauseAfterCreate.confirmed, r.items[0].outcome], ['http', true, true, 'ACCEPTED_UNVERIFIED']);
        for (const path of ['r2/ad/create', 'campaign/update/status']) {
            const sent = h.seen.find((s) => s.pathname === `${P}${path}`);
            assert.ok(Object.keys(sent.headers).some((k) => k.toLowerCase() === 'x-s'), `${path} is signed here`);
        }
        assert.ok(h.notes.some((n) => /^\[HTTP-WRITE\] the ACCEPTANCE run of ad\.r2\.create over direct HTTP/.test(n)));
    } finally {
        if (saved) entry.http = saved;
    }
});
