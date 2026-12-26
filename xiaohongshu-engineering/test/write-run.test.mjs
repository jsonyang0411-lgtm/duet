// runWriteCommand (src/commands/write-run.mjs): the one flow every write command shares. Run here with the 乘风 status write as the registered write and a simulated platform.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runWriteCommand } from '../src/commands/write-run.mjs';
import { httpWriteNote, req, requireWriteTransport } from '../src/commands/named.mjs';
import { CAMPAIGN_PATHS, statusBody } from '../src/ad/campaigns.mjs';
import { getSite } from '../src/sites.mjs';
import { writeEntry } from '../src/write-guard.mjs';
import { harness, ok, usage } from './support/http-harness.mjs';

const site = getSite('ark');
const WRITE = 'ad.campaign.status';

/**
 * Run `fn` with the registry's http record of WRITE taken away and put back afterwards. The tests of the gate itself are about "no record yet"; the real record
 * (VALIDATION F51) is a person's edit and these tests do not depend on it.
 */
async function withoutHttpRecord(fn) {
    const entry = writeEntry(WRITE);
    const saved = entry.http;
    delete entry.http;
    try { return await fn(); } finally { if (saved) entry.http = saved; }
}

function setup({ enabled = 1, answer } = {}) {
    const state = { enabled, writes: 0 };
    const h = harness((r) => {
        if (r.pathname === '/api/edith/ad/campaign/update/status') {
            state.writes += 1;
            if (answer) return answer;
            state.enabled = r.body.actionType === 2 ? 0 : 1;
            return ok({});
        }
        throw new Error(`unexpected request ${r.method} ${r.pathname}`);
    });
    const target = (id, action = 'pause') => ({ kind: 'campaign', id, request: req(site, CAMPAIGN_PATHS.status, { body: statusBody(action, [id]) }), requested: { campaignEnable: action === 'resume' ? 1 : 0 } });
    const spec = (targets, over = {}) => ({
        site, write: WRITE, app: 'ads-cf', targets, announce: 'one status change per campaign, read before and after', header: { action: 'pause' },
        hooks: () => ({
            readBefore: async () => ({ enabled: state.enabled }),
            atDesired: (tg, before) => before.enabled === 0,
            conflict: () => null,
            readAfter: async () => ({ observed: { campaignEnable: state.enabled } }),
        }),
        undo: (tg) => `xhs campaign-status --campaign-id ${tg.id} --action resume --execute`,
        ...over,
    });
    return { h, state, target, spec };
}

test('without --execute nothing is read, nothing is sent and no transport is made: every row is a preview with the exact request and the undo hint', async () => {
    const { h, state, target, spec } = setup();
    let made = 0;
    h.ctx.transportFactory = () => { made += 1; throw new Error('no transport expected'); };
    const out = await runWriteCommand({}, h.ctx, spec([target('7')]));
    assert.equal(made, 0);
    assert.equal(h.seen.length, 0);
    assert.equal(state.writes, 0);
    assert.equal(out.exitCode, 0);
    const r = out.result;
    assert.deepEqual([r.executed, r.summary.overall, r.items[0].outcome, r.action], [false, 'PREVIEW_ONLY', 'PREVIEW', 'pause']);
    assert.deepEqual(r.items[0].request.body, { actionType: 2, campaignIds: [7] });
    assert.match(r.items[0].request.url, /\/api\/edith\/ad\/campaign\/update\/status$/);
    assert.equal(r.items[0].undo, 'xhs campaign-status --campaign-id 7 --action resume --execute');
    // ad.campaign.status has a real run (2026-10-15: the delete, and the pause that trial-create --pause-after-create sent; VALIDATION F44)
    assert.deepEqual([r.write.id, r.write.risk, r.write.validatedLive], [WRITE, 'money', true]);
});

test('with --execute: read before, ONE registered send signed as the owning app, read back, VERIFIED_SUCCESS; the stop note and exit code follow the plan', async () => {
    const { h, state, target, spec } = setup();
    const out = await runWriteCommand({ execute: true }, h.ctx, spec([target('7')]));
    assert.equal(state.writes, 1);
    assert.deepEqual(h.seen.map((s) => `${s.method} ${s.pathname}`), ['POST /api/edith/ad/campaign/update/status']);
    assert.ok(h.seen[0].headers['x-s'] && h.seen[0].headers['x-s-common'], 'signed as ads-cf (md5, signed here)');
    assert.deepEqual([out.result.executed, out.result.items[0].outcome, out.result.items[0].targetId, out.exitCode], [true, 'VERIFIED_SUCCESS', '7', 0]);
    assert.equal(out.result.stopped, null);
    assert.match(h.notes[0], /^\[WRITE\] one status change per campaign/);
});

test('already at the requested value: nothing is sent (NO_CHANGE_NEEDED, exit 0)', async () => {
    const { h, state, target, spec } = setup({ enabled: 0 });
    const out = await runWriteCommand({ execute: true }, h.ctx, spec([target('7')]));
    assert.equal(state.writes, 0);
    assert.deepEqual([out.result.items[0].outcome, out.exitCode], ['NO_CHANGE_NEEDED', 0]);
});

test('a write never goes over direct HTTP: refused before anything is announced, read or sent (exit 2)', () => withoutHttpRecord(async () => {
    const { h, state, target, spec } = setup();
    await assert.rejects(() => runWriteCommand({ execute: true, transport: 'http' }, h.ctx, spec([target('7')])), usage);
    assert.deepEqual([h.notes, h.seen.length, state.writes], [[], 0, 0]);
    const viaEnv = setup();
    viaEnv.h.ctx.env = { XHS_TRANSPORT: 'http' };
    await assert.rejects(() => runWriteCommand({ execute: true }, viaEnv.h.ctx, viaEnv.spec([viaEnv.target('7')])), usage);
    assert.equal(viaEnv.h.seen.length, 0);
    // a preview is still a preview whatever transport is asked for: it sends nothing
    const pre = await runWriteCommand({ transport: 'http' }, h.ctx, spec([target('7')]));
    assert.equal(pre.result.summary.overall, 'PREVIEW_ONLY');
}));

test('direct HTTP for a write is closed unless the registry records it as accepted or this is its acceptance run — an XYS app\'s too, then UNSIGNED and said so', () => withoutHttpRecord(async () => {
    // the acceptance run of an md5 app's write: --transport http --http-acceptance, one send, the result says it went over HTTP and that it was the acceptance run
    const run1 = setup();
    const out = await runWriteCommand({ execute: true, transport: 'http', 'http-acceptance': true }, run1.h.ctx, run1.spec([run1.target('7')]));
    assert.equal(run1.state.writes, 1);
    assert.deepEqual([out.result.items[0].outcome, out.result.transport, out.result.httpAcceptanceRun, out.exitCode], ['VERIFIED_SUCCESS', 'http', true, 0]);
    assert.ok(run1.h.notes.some((n) => /\[HTTP-WRITE\] the ACCEPTANCE run of ad\.campaign\.status over direct HTTP/.test(n)));
    assert.ok(run1.h.notes.some((n) => /unknown outcome/.test(n)), 'the unanswered-send rule is said');
    // the flag without HTTP is a mistake, not a no-op
    const lone = setup();
    await assert.rejects(() => runWriteCommand({ execute: true, 'http-acceptance': true }, lone.h.ctx, lone.spec([lone.target('7')])), (e) => usage(e) && /needs --transport http/.test(e.message));
    assert.deepEqual([lone.h.notes, lone.h.seen.length, lone.state.writes], [[], 0, 0]);
    // an XYS app (the item price write is itemark's): without the flag it is refused before anything is announced or read, and the refusal says what the flag would do
    const xys = setup();
    await assert.rejects(() => runWriteCommand({ execute: true, transport: 'http' }, xys.h.ctx, xys.spec([xys.target('7')], { write: 'item.price.set', app: 'itemark' })),
        (e) => usage(e) && /has not been accepted over HTTP.*signs with xys.*UNSIGNED/.test(e.message));
    assert.deepEqual([xys.h.notes, xys.h.seen.length, xys.state.writes], [[], 0, 0]);
    // with the flag the gate opens (authorized 2026-10-19): the decision, the announcement and the result all say UNSIGNED
    const gate = requireWriteTransport({ transport: 'http', 'http-acceptance': true }, { env: {} }, { write: 'item.price.set', app: 'itemark' });
    assert.deepEqual(gate, { transport: 'http', acceptanceRun: true, unsigned: true });
    assert.match(httpWriteNote('item.price.set', true, true), /ACCEPTANCE run of item\.price\.set.*\[UNSIGNED\].*XYS.*406/);
    assert.doesNotMatch(httpWriteNote('ad.campaign.status', true), /UNSIGNED/, 'an md5 write is signed locally: nothing to say');
    // the shared flow carries it onto the result: a write whose app is XYS (here the status write is run as itemark\'s: the flow does not look at the request) goes unsigned and the row says so
    const flow = setup();
    const done = await runWriteCommand({ execute: true, transport: 'http', 'http-acceptance': true }, flow.h.ctx, flow.spec([flow.target('7')], { app: 'itemark' }));
    assert.equal(done.result.unsigned, true);
    assert.ok(flow.h.notes.some((n) => /\[HTTP-WRITE\].*\[UNSIGNED\]/.test(n)));
    // a write the registry records as accepted goes over HTTP without the flag (the record is a person's edit; here it is set for one test and taken away)
    const entry = writeEntry(WRITE);
    entry.http = { date: '2026-01-01', section: 'test' };
    try {
        const acc = setup();
        const done = await runWriteCommand({ execute: true, transport: 'http' }, acc.h.ctx, acc.spec([acc.target('7')]));
        assert.deepEqual([acc.state.writes, done.result.transport, done.result.httpAcceptanceRun], [1, 'http', false]);
    } finally {
        delete entry.http;
    }
    // and with the record gone it is closed again
    const closed = setup();
    await assert.rejects(() => runWriteCommand({ execute: true, transport: 'http' }, closed.h.ctx, closed.spec([closed.target('7')])), (e) => usage(e) && /has not been accepted over HTTP/.test(e.message));
}));

test('a request that is not the registered write\'s is refused by the guard before the transport is used: the row is FAILED / notSent, the exit code is 1', async () => {
    const { h, state, spec } = setup();
    const wrong = { kind: 'campaign', id: '7', request: req(site, CAMPAIGN_PATHS.list, { body: {} }), requested: { campaignEnable: 0 } };
    const out = await runWriteCommand({ execute: true }, h.ctx, spec([wrong]));
    assert.equal(h.seen.length, 0);
    assert.equal(state.writes, 0);
    assert.deepEqual([out.result.items[0].outcome, out.result.items[0].notSent, out.exitCode], ['FAILED', true, 1]);
    assert.match(out.result.items[0].detail, /WRITE_GUARD/);
});

test('an id that is not a registered write is refused at once, preview or not', async () => {
    const { h, target, spec } = setup();
    await assert.rejects(() => runWriteCommand({}, h.ctx, spec([target('7')], { write: 'ad.nothing' })), (e) => e.code === 'WRITE_GUARD');
});

test('the platform saying no is FAILED with its words and exit 1; a login stop ends the run and later rows are not sent', async () => {
    const no = setup({ answer: { code: -1, success: false, msg: '计划不存在' } });
    const out = await runWriteCommand({ execute: true }, no.h.ctx, no.spec([no.target('7')]));
    assert.deepEqual([out.result.items[0].outcome, out.exitCode], ['FAILED', 1]);
    assert.match(out.result.items[0].detail, /计划不存在/);
    const two = setup();
    const h2 = harness(() => { throw new Error('should not be reached'); });
    h2.ctx.transportFactory = () => ({
        request: async () => ({ sent: true, status: 401, text: '', responseURL: 'https://ark.xiaohongshu.com/x', contentType: 'text/plain' }),
        close() {},
    });
    const lost = await runWriteCommand({ execute: true }, h2.ctx, two.spec([two.target('7'), two.target('8')]));
    assert.deepEqual(lost.result.items.map((i) => [i.outcome, Boolean(i.notSent)]), [['INDETERMINATE', false], ['FAILED', true]], 'the first row went out and got a login answer; the second is not sent');
    assert.equal(lost.exitCode, 77);
});
