// `campaign-status` (pause / resume / delete 乘风 campaigns) and its transport: the page transport as ever; direct HTTP only through the gate every registered write has
// (requireWriteTransport → httpWriteGate): closed unless the registry records ad.campaign.status as accepted over HTTP, or this is its ACCEPTANCE run — one campaign, one send.
// The platform is simulated and every figure is fictitious.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as cmd from '../src/commands/campaign-status.mjs';
import { preJudge } from '../src/commands/campaign-status.mjs';
import { writeEntry } from '../src/write-guard.mjs';
import { harness, ok, usage } from './support/http-harness.mjs';

const ID = '230000001';
const OTHER = '230000002';
const WRITE = 'ad.campaign.status';

/**
 * A 乘风 list and status write with one state per campaign id: `plans[id] = { enable, deleted }`. The default list shows a plan that is not deleted, the list under
 * campaignFilterState 9 (已删除) shows a deleted one; the write moves the state by actionType (1 resume, 2 pause, 3 delete).
 */
function platform(plans = { [ID]: { enable: 0, deleted: false } }, { lag = 0, stray = false } = {}) {
    const st = { plans, writes: [], lists: [], lagLeft: 0, pending: null };
    const apply = (p, a) => { if (a === 1) p.enable = 1; if (a === 2) p.enable = 0; if (a === 3) p.deleted = true; };
    const handler = (r) => {
        if (r.pathname === '/api/edith/ad/campaign/list') {
            const id = String(r.body.id);
            st.lists.push(r.body.campaignFilterState ?? 0);
            // the list is an index and lags the write: the first `lag` reads after it still show the old state
            if (st.pending) {
                if (st.lagLeft <= 0) { apply(st.pending.p, st.pending.action); st.pending = null; } else st.lagLeft -= 1;
            }
            const p = st.plans[id];
            const wantDeleted = r.body.campaignFilterState === 9;
            const shown = p && (wantDeleted ? p.deleted : !p.deleted);
            const rows = shown ? [{ campaignId: Number(id), campaignEnable: p.enable }] : [];
            if (stray) rows.push({ campaignId: 999, campaignEnable: 1 });
            return ok({ dataList: rows, totalCount: rows.length });
        }
        if (r.pathname === '/api/edith/ad/campaign/update/status') {
            st.writes.push(r.body);
            const p = st.plans[String(r.body.campaignIds[0])];
            if (lag > 0) { st.pending = { p, action: r.body.actionType }; st.lagLeft = lag; } else apply(p, r.body.actionType);
            return ok({});
        }
        throw new Error(`unexpected request ${r.method} ${r.pathname}`);
    };
    return { st, handler };
}
/**
 * Run `fn` with the registry's http record of ad.campaign.status taken away and put back afterwards: the tests of the gate are about "no record yet" and about "a record",
 * and the real record (VALIDATION F51) is a person's edit they must not depend on.
 */
async function withoutHttpRecord(fn) {
    const entry = writeEntry(WRITE);
    const saved = entry.http;
    delete entry.http;
    try { return await fn(); } finally { if (saved) entry.http = saved; }
}

const base = (over = {}) => ({ 'campaign-id': [ID], action: 'resume', execute: true, ...over });
const build = (plans, opts) => { const p = platform(plans, opts); const h = harness(p.handler); return { p, h }; };

test('the page transport is the default: a run says nothing about HTTP, one registered send is made, the row is verified by the list', async () => {
    const { p, h } = build();
    const out = await cmd.run(base(), h.ctx);
    assert.deepEqual([out.result.executed, out.result.items[0].outcome, out.exitCode], [true, 'VERIFIED_SUCCESS', 0]);
    assert.equal('transport' in out.result, false);
    assert.deepEqual(p.st.writes, [{ actionType: 1, campaignIds: [Number(ID)] }]);
    assert.ok(h.seen.find((s) => s.pathname.endsWith('/update/status')).headers['x-s'], 'signed as 乘风');
    assert.equal(h.notes.some((n) => /HTTP-WRITE/.test(n)), false);
});

test('a preview names no transport and sends nothing, whatever transport or flag is given', async () => {
    for (const extra of [{}, { transport: 'http' }, { transport: 'http', 'http-acceptance': true }, { 'http-acceptance': true }]) {
        const { p, h } = build();
        const out = await cmd.run(base({ execute: false, ...extra }), h.ctx);
        assert.equal(out.result.executed, false);
        assert.deepEqual([out.result.summary.overall, out.result.items[0].outcome, out.exitCode ?? 0], ['PREVIEW_ONLY', 'PREVIEW', 0]);
        assert.deepEqual(out.result.items[0].request.body, { actionType: 1, campaignIds: [Number(ID)] });
        assert.deepEqual([h.seen.length, p.st.writes.length], [0, 0], JSON.stringify(extra));
        assert.equal('transport' in out.result, false);
    }
});

test('direct HTTP is closed while the registry has no http record for the write: from the flag, from XHS_TRANSPORT, with an unknown transport, or with the acceptance flag on the page — refused before anything is announced, read or sent', () => withoutHttpRecord(async () => {
    for (const [extra, env] of [[{ transport: 'http' }, {}], [{ transport: 'http', 'session-file': '/nonexistent/session.json' }, {}], [{}, { XHS_TRANSPORT: 'http' }], [{ transport: 'bogus' }, {}], [{ 'http-acceptance': true }, {}], [{ transport: 'page', 'http-acceptance': true }, {}]]) {
        const { p, h } = build();
        h.ctx.env = env;
        let made = 0;
        const make = h.ctx.transportFactory;
        h.ctx.transportFactory = (...a) => { made += 1; return make(...a); };
        const needsAcceptance = extra.transport === 'http' || env.XHS_TRANSPORT === 'http';
        await assert.rejects(() => cmd.run(base(extra), h.ctx), (e) => usage(e) && (needsAcceptance ? /has not been accepted over HTTP|cannot go over direct HTTP/.test(e.message) : true), JSON.stringify([extra, env]));
        assert.deepEqual([made, h.seen.length, h.notes.length, p.st.writes.length], [0, 0, 0, 0], JSON.stringify([extra, env]));
    }
}));

test('the ACCEPTANCE run (--transport http --http-acceptance): one campaign, one send over HTTP, the row verified, the result and the note say so', () => withoutHttpRecord(async () => {
    for (const [action, enableAfter] of [['resume', 1], ['pause', 0]]) {
        const { p, h } = build({ [ID]: { enable: action === 'resume' ? 0 : 1, deleted: false } });
        const out = await cmd.run(base({ action, transport: 'http', 'http-acceptance': true, 'session-file': '/unused' }), h.ctx);
        assert.deepEqual([out.result.transport, out.result.httpAcceptanceRun, out.result.items[0].outcome, out.exitCode], ['http', true, 'VERIFIED_SUCCESS', 0], action);
        assert.equal(p.st.writes.length, 1, `${action}: ONE send`);
        assert.equal(p.st.plans[ID].enable, enableAfter);
        assert.ok(h.notes.some((n) => /^\[HTTP-WRITE\] the ACCEPTANCE run of ad\.campaign\.status over direct HTTP: one send/.test(n)), action);
        assert.ok(h.seen.find((s) => s.pathname.endsWith('/update/status')).headers['x-s'], 'signed here, as 乘风');
    }
}));

test('the acceptance run of a delete: the plan is gone from the default list and listed under 已删除 — the same positive evidence as on the page transport', () => withoutHttpRecord(async () => {
    const { p, h } = build();
    const out = await cmd.run(base({ action: 'delete', transport: 'http', 'http-acceptance': true, 'session-file': '/unused' }), h.ctx);
    assert.deepEqual([out.result.transport, out.result.httpAcceptanceRun, out.result.items[0].outcome], ['http', true, 'VERIFIED_SUCCESS']);
    assert.deepEqual(p.st.writes, [{ actionType: 3, campaignIds: [Number(ID)] }]);
    assert.deepEqual([...out.result.items[0].readBack.matched].sort(), ['listedAsDeleted', 'present']);
}));

test('an acceptance run is one write: two campaign ids are a usage error before anything is announced, read or sent', () => withoutHttpRecord(async () => {
    const { p, h } = build({ [ID]: { enable: 0, deleted: false }, [OTHER]: { enable: 0, deleted: false } });
    await assert.rejects(() => cmd.run(base({ 'campaign-id': [ID, OTHER], transport: 'http', 'http-acceptance': true }), h.ctx), (e) => usage(e) && /exactly one --campaign-id/.test(e.message));
    assert.deepEqual([h.seen.length, h.notes.length, p.st.writes.length], [0, 0, 0]);
    // the page transport takes several, as ever: one request per campaign
    const many = build({ [ID]: { enable: 0, deleted: false }, [OTHER]: { enable: 0, deleted: false } });
    const out = await cmd.run(base({ 'campaign-id': [ID, OTHER] }), many.h.ctx);
    assert.deepEqual([out.result.items.map((i) => i.outcome), many.p.st.writes.length], [['VERIFIED_SUCCESS', 'VERIFIED_SUCCESS'], 2]);
}));

test('a write the registry records as accepted goes over HTTP without the flag (the record is a person\'s edit: set here for one test and taken away); the acceptance flag then changes nothing', () => withoutHttpRecord(async () => {
    const entry = writeEntry(WRITE);
    const saved = entry.http;
    entry.http = { date: '2026-01-01', section: 'test' };
    try {
        for (const flag of [false, true]) {
            const { p, h } = build();
            const out = await cmd.run(base({ transport: 'http', 'session-file': '/unused', ...(flag ? { 'http-acceptance': true } : {}) }), h.ctx);
            assert.deepEqual([out.result.transport, out.result.httpAcceptanceRun, out.result.items[0].outcome, p.st.writes.length], ['http', false, 'VERIFIED_SUCCESS', 1], String(flag));
            assert.ok(h.notes.some((n) => /^\[HTTP-WRITE\] ad\.campaign\.status is recorded as accepted over HTTP/.test(n)));
        }
        // several campaigns over HTTP are fine once the write is accepted: the one-campaign rule is the acceptance run's
        const two = build({ [ID]: { enable: 0, deleted: false }, [OTHER]: { enable: 0, deleted: false } });
        const out = await cmd.run(base({ 'campaign-id': [ID, OTHER], transport: 'http', 'session-file': '/unused' }), two.h.ctx);
        assert.deepEqual([out.result.items.length, two.p.st.writes.length], [2, 2]);
    } finally {
        if (saved) entry.http = saved; else delete entry.http;
    }
    const closed = build();
    await assert.rejects(() => cmd.run(base({ transport: 'http' }), closed.h.ctx), (e) => usage(e) && /has not been accepted over HTTP/.test(e.message));
}));

test('already at the requested state and not found stop before any send, over HTTP too: NO_CHANGE_NEEDED / STATE_CONFLICT, no write', async () => {
    const already = build({ [ID]: { enable: 1, deleted: false } });
    const a = await cmd.run(base({ transport: 'http', 'http-acceptance': true }), already.h.ctx);
    assert.deepEqual([a.result.items[0].outcome, already.p.st.writes.length, a.exitCode], ['NO_CHANGE_NEEDED', 0, 0]);
    const missing = build({});
    const m = await cmd.run(base({ transport: 'http', 'http-acceptance': true }), missing.h.ctx);
    assert.deepEqual([m.result.items[0].outcome, missing.p.st.writes.length, m.exitCode], ['STATE_CONFLICT', 0, 1]);
});

// ════════ usage, the list the write is judged by, and the settle ════════

test('usage is checked before anything is read or sent: ids, an action, integer ids, a site and a kind (an empty text is not the default)', async () => {
    for (const bad of [{ 'campaign-id': [] }, { action: undefined }, { action: '' }, { 'campaign-id': ['abc'] }, { 'campaign-id': ['12', '3x'] }, { action: 'stop' }, { site: '' }, { site: 'nowhere' }, { kind: '' }, { kind: 'store' },
        // a preview is checked the same way (the site is read before the transport is)
        { site: '', execute: false }, { site: 'nowhere', execute: false }]) {
        const { p, h } = build();
        await assert.rejects(() => cmd.run(base(bad), h.ctx), usage, JSON.stringify(bad));
        assert.deepEqual([h.seen.length, p.st.writes.length], [0, 0], JSON.stringify(bad));
    }
    // each of them says what is wrong in its own words
    for (const [bad, words] of [[{ 'campaign-id': [] }, /--campaign-id is required/], [{ action: undefined }, /--action is required/], [{ action: '' }, /--action is required/], [{ 'campaign-id': ['abc'] }, /integers/], [{ kind: 'store' }, /--kind must be one of r2, standard/]]) {
        const { h } = build();
        await assert.rejects(() => cmd.run(base(bad), h.ctx), (e) => usage(e) && words.test(e.message), JSON.stringify(bad));
    }
});

test('preJudge: a campaign that is gone from the default list counts as already deleted only for a delete that finds it under 已删除; for a pause or a resume it is a conflict', () => {
    assert.deepEqual(preJudge('delete', { found: false, listedAsDeleted: true }), { atDesired: true });
    assert.match(preJudge('delete', { found: false, listedAsDeleted: false }).conflict, /not found/);
    assert.match(preJudge('pause', { found: false, listedAsDeleted: true }).conflict, /not found/);
    assert.match(preJudge('resume', { found: false, listedAsDeleted: true }).conflict, /not found/);
    assert.deepEqual(preJudge('delete', { found: true, enabled: 1, listedAsDeleted: true }), {}, 'a campaign that is on the default list is not deleted, whatever else the state says');
});

test('a delete of a campaign that is not on the default list looks under 已删除 once: already there → NO_CHANGE_NEEDED, nowhere → STATE_CONFLICT; a pause of a missing one does not look there at all', async () => {
    const gone = build({ [ID]: { enable: 0, deleted: true } });
    const a = await cmd.run(base({ action: 'delete' }), gone.h.ctx);
    assert.deepEqual([a.result.items[0].outcome, gone.p.st.writes.length, gone.p.st.lists], ['NO_CHANGE_NEEDED', 0, [0, 9]]);
    const never = build({});
    const b = await cmd.run(base({ action: 'delete' }), never.h.ctx);
    assert.deepEqual([b.result.items[0].outcome, never.p.st.writes.length, never.p.st.lists], ['STATE_CONFLICT', 0, [0, 9]]);
    const paused = build({});
    const c = await cmd.run(base({ action: 'pause' }), paused.h.ctx);
    assert.deepEqual([c.result.items[0].outcome, paused.p.st.lists], ['STATE_CONFLICT', [0]]);
});

test('a list that answers other campaigns for the id filter is a changed answer: SCHEMA_MISMATCH, exit 1, and no write is sent on it', async () => {
    const { p, h } = build(undefined, { stray: true });
    let err = null;
    let out = null;
    try { out = await cmd.run(base(), h.ctx); } catch (e) { err = e; }
    const said = err ? `${err.code} ${err.message}` : JSON.stringify(out.result);
    assert.match(said, /SCHEMA_MISMATCH/);
    assert.match(said, /the id filter was not applied/);
    if (out) assert.equal(out.exitCode, 1);
    assert.equal(p.st.writes.length, 0);
});

test('the list lags a write by a few reads: the read-back reads again (reads only, never the write) — up to three more times, two seconds apart — before it says the state was not reached', async () => {
    const caught = build(undefined, { lag: 2 });
    const a = await cmd.run(base(), caught.h.ctx);
    assert.deepEqual([a.result.items[0].outcome, caught.p.st.writes.length, caught.h.sleeps], ['VERIFIED_SUCCESS', 1, [2000, 2000]]);
    const late = build(undefined, { lag: 10 });
    const b = await cmd.run(base(), late.h.ctx);
    assert.notEqual(b.result.items[0].outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual([late.p.st.writes.length, late.h.sleeps], [1, [2000, 2000, 2000]], 'three more reads, and the write was not sent again');
});

test('the registry records ad.campaign.status as accepted over HTTP (2026-10-15, VALIDATION F51): resume, pause and delete go over it without the acceptance flag, say so, and several campaigns are fine', async () => {
    assert.deepEqual(writeEntry(WRITE).http, { date: '2026-10-15', section: '三十四' });
    for (const [action, plans, after] of [['resume', { [ID]: { enable: 0, deleted: false } }, (p) => p[ID].enable === 1], ['pause', { [ID]: { enable: 1, deleted: false } }, (p) => p[ID].enable === 0], ['delete', { [ID]: { enable: 0, deleted: false } }, (p) => p[ID].deleted === true]]) {
        const { p, h } = build(plans);
        const out = await cmd.run(base({ action, transport: 'http', 'session-file': '/unused' }), h.ctx);
        assert.deepEqual([out.result.transport, out.result.httpAcceptanceRun, out.result.items[0].outcome, p.st.writes.length, after(p.st.plans)], ['http', false, 'VERIFIED_SUCCESS', 1, true], action);
        assert.ok(h.notes.some((n) => /^\[HTTP-WRITE\] ad\.campaign\.status is recorded as accepted over HTTP/.test(n)), action);
    }
    const two = build({ [ID]: { enable: 0, deleted: false }, [OTHER]: { enable: 0, deleted: false } });
    const out = await cmd.run(base({ 'campaign-id': [ID, OTHER], transport: 'http', 'session-file': '/unused' }), two.h.ctx);
    assert.deepEqual([out.result.items.length, two.p.st.writes.length], [2, 2]);
    // the other registered writes of the 乘风 plan are not covered by this record: the new-customer and qcpx edits over HTTP are still refused (the bid edit has its own record since F61)
    assert.deepEqual(['ad.campaign.new_customer.set', 'ad.campaign.qcpx.set'].map((id) => writeEntry(id).http), [undefined, undefined]);
    assert.deepEqual(writeEntry('ad.campaign.bid.set').http, { date: '2026-10-16', section: '三十四' });
});
