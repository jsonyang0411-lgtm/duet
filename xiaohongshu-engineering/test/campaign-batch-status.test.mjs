// `campaign-batch-status` (the 推广管理 batch bar's 「暂停」): the pure helpers, the registered batch write, the flow option that lets a run go on after a group that is not all paused, and the whole
// command against a simulated platform — the campaign list (paged, searchable by id) and the status request, which applies what it is given. Asserted: what is read and how often (the list once,
// each campaign again right before its request), the requests (groups of up to BATCH_MAX, the page's body), every campaign read back on its own, that a group that is not all paused does NOT end the
// run while a hard stop does, that a clean answer is not a result, and that nothing is sent when it should not be. Every shape is the page's own, the fixtures are fictitious, and no batch has been
// sent to the real platform (the account has no campaign): what the platform answers when only some entries apply is NOT known — the simulator's modes for it are the tool's own cases.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BATCH_MAX } from '../src/ad/campaign-batch.mjs';
import { PAUSE_BATCH_WRITE, judgePause, pauseBody, readPauseInput, readPauseRow } from '../src/ad/campaign-pause-batch.mjs';
import { assertWriteRequest, writeEntry } from '../src/write-guard.mjs';
import { runBatchPlan } from '../src/write-batch.mjs';
import { buildRequest } from '../src/request.mjs';
import { getSite } from '../src/sites.mjs';
import * as cmd from '../src/commands/campaign-batch-status.mjs';
import { harness, ok, usage } from './support/http-harness.mjs';

const ark = getSite('ark');
const P = '/api/edith/ad/';
const LIST = `${P}campaign/list`;
const STATUS = `${P}campaign/update/status`;
const BASE = 4000000000;
const id = (n) => BASE + n;
const post = (p, body) => buildRequest({ site: ark, path: p, method: 'POST', body });
const refused = (e) => e.code === 'WRITE_GUARD' && e.requestNotSent === true;

/** Run `fn` with the registry's http records of `ids` taken away (the state before the HTTP acceptance), and put them back afterwards — whatever `fn` does. */
async function withoutHttpRecords(ids, fn) {
    const saved = ids.map((i) => [writeEntry(i), writeEntry(i).http]);
    for (const [e] of saved) delete e.http;
    try {
        return await fn();
    } finally {
        for (const [e, h] of saved) if (h !== undefined) e.http = h;
    }
}
const stopErr = (code = 'CDP_CLOSED', message = 'the browser went away') => Object.assign(new Error(message), { code, exitCode: 1 });

// ════════ the pure helpers ════════

test('readPauseInput: the action must be given and be pause; resume and delete say why they are not built here; ids are digits, not repeated, at least one', () => {
    const r = readPauseInput({ action: 'pause', 'campaign-id': ['1,2', '3'] });
    assert.deepEqual([r.action, r.targets.map((t) => t.id)], ['pause', [1, 2, 3]]);
    assert.throws(() => readPauseInput({ 'campaign-id': '1' }), (e) => usage(e) && /--action is required/.test(e.message));
    assert.throws(() => readPauseInput({ action: 'resume', 'campaign-id': '1' }), (e) => usage(e) && /resuming starts spending again/.test(e.message) && /campaign-status --action resume/.test(e.message));
    assert.throws(() => readPauseInput({ action: 'delete', 'campaign-id': '1' }), (e) => usage(e) && /deleting cannot be undone/.test(e.message));
    assert.throws(() => readPauseInput({ action: 'stop', 'campaign-id': '1' }), (e) => usage(e) && /must be pause \(got "stop"\)/.test(e.message));
    assert.throws(() => readPauseInput({ action: 'pause' }), (e) => usage(e) && /--campaign-id is required/.test(e.message));
    assert.throws(() => readPauseInput({ action: 'pause', 'campaign-id': ',' }), (e) => usage(e) && /--campaign-id is required/.test(e.message));
    assert.throws(() => readPauseInput({ action: 'pause', 'campaign-id': '1,1' }), (e) => usage(e) && /campaign 1 is given twice/.test(e.message));
    assert.throws(() => readPauseInput({ action: 'pause', 'campaign-id': '1,x' }), (e) => usage(e) && /digits only/.test(e.message));
    assert.deepEqual(pauseBody([5, 6]), { actionType: 2, campaignIds: [5, 6] });
});

test('judgePause: a running campaign is a change (its entry is its id, read back as campaignEnable 0); a paused one is at the value; not found, 已删除 and an unreadable switch are conflicts', () => {
    const row = (o = {}) => ({ found: true, stray: false, row: { enabled: 1, filterState: 1, ...o } });
    const run = judgePause(7, row());
    assert.deepEqual([run.change.entry, run.change.requested], [7, { campaignEnable: 0 }]);
    assert.match(run.change.notes[0], /also pauses all of its units/);
    assert.deepEqual(judgePause(7, row({ enabled: 0, filterState: 2 })), { atDesired: true });
    assert.match(judgePause(7, { found: false, stray: false, row: null }).conflict, /not in the list of 所有未删除状态/);
    assert.match(judgePause(7, row({ filterState: 9, enabled: 0 })).conflict, /已删除/, 'deleted wins over "already paused"');
    assert.match(judgePause(7, row({ enabled: null })).conflict, /no readable campaignEnable/);
});

// ════════ the registered write ════════

test('the batch pause write: the same endpoint as the single status write; actionType 2 only; 1 to BATCH_MAX distinct positive ids; the single write still takes exactly one campaign', () => {
    const e = writeEntry(PAUSE_BATCH_WRITE);
    assert.deepEqual([e.path, e.method, e.risk, e.undo, e.live, e.http], ['/api/edith/ad/campaign/update/status', 'POST', 'money', 'ad.campaign.status', { date: '2026-10-21', section: 'F73' }, { date: '2026-10-21', section: 'F74' }]);
    assert.ok(e.evidence.includes('一个请求里有两个以上计划没验证'), 'the record says what the real run did NOT cover');
    assert.equal(e.path, writeEntry('ad.campaign.status').path);
    const body = (o) => post(STATUS, { actionType: 2, campaignIds: [1, 2, 3], ...o });
    assert.doesNotThrow(() => assertWriteRequest(body(), PAUSE_BATCH_WRITE));
    assert.doesNotThrow(() => assertWriteRequest(body({ campaignIds: Array.from({ length: BATCH_MAX }, (_, i) => i + 1) }), PAUSE_BATCH_WRITE));
    for (const [o, why] of [
        [{ actionType: 1 }, 'resume'], [{ actionType: 3 }, 'delete'], [{ actionType: '2' }, 'text'], [{ campaignIds: [] }, 'empty'],
        [{ campaignIds: Array.from({ length: BATCH_MAX + 1 }, (_, i) => i + 1) }, 'too many'], [{ campaignIds: [1, 1] }, 'twice'], [{ campaignIds: [0] }, 'zero'],
        [{ campaignIds: [1.5] }, 'fraction'], [{ campaignIds: ['1'] }, 'text id'], [{ campaignIds: 'x' }, 'not a list'], [{ extra: 1 }, 'an extra key'],
    ]) assert.throws(() => assertWriteRequest(body(o), PAUSE_BATCH_WRITE), refused, why);
    // the single write is unchanged: a batch under its id is refused, a one-campaign body is valid under both
    assert.throws(() => assertWriteRequest(body(), 'ad.campaign.status'), refused);
    assert.doesNotThrow(() => assertWriteRequest(body({ campaignIds: [9] }), 'ad.campaign.status'));
    assert.doesNotThrow(() => assertWriteRequest(body({ campaignIds: [9] }), PAUSE_BATCH_WRITE));
});

// ════════ the flow: a group that is not all paused does not end the run, a hard stop does ════════

const okEnv = () => ({ env: { ok: true, success: true, code: 0, message: 'ok' }, data: {} });
const noEnv = () => ({ env: { ok: false, success: false, code: 100100, message: 'nope' }, data: null });
const idsOf = (request) => JSON.parse(request.body).campaignIds;

function flow(over = {}) {
    const state = new Map(Array.from({ length: over.n ?? 6 }, (_, i) => [i + 1, 1]));
    const sends = [];
    const run = runBatchPlan({
        targets: [...state.keys()].map((n) => ({ kind: 'k', id: n })), execute: true, groupSize: 2, sleep: async () => {},
        preview: (t) => t.id,
        readBefore: async (t) => ({ now: state.get(t.id) }),
        judge: (t, b) => (b.now === 0 ? { atDesired: true } : { change: { entry: t.id, requested: { campaignEnable: 0 } } }),
        buildRequest: (g) => post(STATUS, pauseBody(g.map((r) => r.change.entry))),
        send: async (request) => { const got = idsOf(request); sends.push(got); const verdict = (over.answer ?? okEnv)(got, sends.length); if (verdict.apply !== false) for (const i of got) state.set(i, 0); return verdict.env ? verdict : verdict; },
        readAfter: async (t) => ({ id: t.id, observed: { campaignEnable: state.get(t.id) } }),
        ...over.hooks,
        ...(over.continueAfterBad === undefined ? {} : { continueAfterBad: over.continueAfterBad }),
    });
    return run.then((r) => ({ r, sends, state }));
}

test('flow: with continueAfterBad a request the platform refused as a whole (nothing applied) does not end the run: the next groups are sent, the refused rows say they are still running', async () => {
    const { r, sends } = await flow({ continueAfterBad: true, answer: (got, k) => (k === 2 ? { ...noEnv(), apply: false } : okEnv()) });
    assert.deepEqual(sends, [[1, 2], [3, 4], [5, 6]], 'the third request is sent although the second was refused');
    assert.deepEqual(r.groups.map((g) => g.status), ['sent', 'refused', 'sent']);
    assert.deepEqual(r.items.map((it) => it.outcome), ['VERIFIED_SUCCESS', 'VERIFIED_SUCCESS', 'FAILED', 'FAILED', 'VERIFIED_SUCCESS', 'VERIFIED_SUCCESS']);
    assert.ok(r.items[2].readBack && /did not take effect/.test(r.items[2].detail), 'a refusal is read back too');
    assert.equal(r.stopped, null, 'a refused group is not a stop here');
});

test('flow: with continueAfterBad a group that was accepted but not applied does not end the run either; without it (the default) both end it', async () => {
    const answer = (got, k) => (k === 1 ? { ...okEnv(), apply: false } : okEnv());
    const kept = await flow({ continueAfterBad: true, answer });
    assert.deepEqual(kept.sends, [[1, 2], [3, 4], [5, 6]]);
    assert.deepEqual(kept.r.items.slice(0, 2).map((it) => it.outcome), ['ACCEPTED_UNVERIFIED', 'ACCEPTED_UNVERIFIED']);
    assert.equal(kept.r.stopped, null);
    for (const continueAfterBad of [undefined, false]) {
        const stopped = await flow({ continueAfterBad, answer });
        assert.deepEqual(stopped.sends, [[1, 2]], 'the default is to stop at the first bad group');
        assert.equal(stopped.r.stopped.code, 'BATCH_STOPPED');
        const refusedFirst = await flow({ continueAfterBad, answer: () => ({ ...noEnv(), apply: false }) });
        assert.deepEqual(refusedFirst.sends, [[1, 2]]);
        assert.equal(refusedFirst.r.stopped.code, 'BATCH_STOPPED');
    }
});

test('flow: a hard stop still ends a run that continues after bad groups: nothing after it is sent', async () => {
    const { r, sends } = await flow({ continueAfterBad: true, hooks: { readAfter: async (t) => { if (t.id === 3) throw stopErr('RISK_CONTROL', 'verification page'); return { id: t.id, observed: { campaignEnable: 0 } }; } } });
    assert.deepEqual(sends, [[1, 2], [3, 4]]);
    assert.equal(r.stopped.code, 'RISK_CONTROL');
    assert.ok(r.items.slice(4).every((it) => it.outcome === 'FAILED' && it.notSent === true));
    const unanswered = await flow({ hooks: { send: async () => { throw stopErr('OUTCOME_UNKNOWN', 'socket hang up'); } } });
    assert.equal(unanswered.r.stopped.code, 'OUTCOME_UNKNOWN', 'a request that may have gone out unanswered is a hard stop of the default run');
    const cannotRead = await flow({ continueAfterBad: true, hooks: { send: async () => { throw stopErr('OUTCOME_UNKNOWN', 'socket hang up'); }, readAfter: async () => { throw new Error('the detail timed out'); } } });
    assert.equal(cannotRead.r.stopped.code, 'OUTCOME_UNKNOWN', 'and of a run that continues when the read-back after it could not be made');
});

// ════════ the command, against a simulated platform ════════

const listRow = (n, o = {}) => ({ campaignId: id(n), campaignName: 'SECRET-PLAN-NAME', campaignEnable: 1, campaignFilterState: 1, biddingConstraint: 7, limitDayBudget: 1, originCampaignDayBudget: 30000, fusionAdType: 0, ...o });

/**
 * Plans 1..n with campaignEnable 1 (`rowOf[i]` replaces fields of a row), `fillers` more rows with LOWER ids (so the plans are not on the first page), the list (paged, searchable by id) and the
 * status request. `mode(k, body)` says what the k-th status request does: 'apply' (default), 'ignore' (answers ok, changes nothing), 'refuse' (answers no, changes nothing), 'refuse-applied'
 * (answers no and applies it), 'throw' (applies it and the connection dies); `lag` shows the old state for that many reads of the campaign after a write.
 */
function platform({ n = 3, kind = 'r2', rowOf = {}, fillers = 0, hidden = [], mode = () => 'apply', lag = 0, afterWrite, shifted = false } = {}) {
    const st = { rows: new Map(), writes: [], lists: [], stale: new Map(), old: new Map() };
    for (let i = 1; i <= n; i += 1) st.rows.set(String(id(i)), listRow(i, rowOf[i]));
    for (let k = 0; k < fillers; k += 1) st.rows.set(String(id(-100000 + k)), listRow(-100000 + k));
    const handler = (r) => {
        if (r.pathname === LIST) {
            st.lists.push(r.body);
            const here = (r.body.creationType === 3) === (kind === 'r2');
            let rows = here ? [...st.rows.entries()].filter(([k]) => !hidden.includes(k)).sort((a, b) => Number(a[0]) - Number(b[0])).map(([, v]) => v) : [];
            if (r.body.id !== undefined) rows = st.strayNow ? rows.filter((x) => x.campaignId !== r.body.id).slice(0, 1) : rows.filter((x) => x.campaignId === r.body.id);       // strayNow: the platform ignores the id filter
            const size = r.body.page.pageSize;
            const at = (r.body.page.pageIndex - 1) * size;
            // 'shifted': from page 2 on the list repeats the last row of the page before and leaves out its own last row (an insert while it is being paged)
            const page = shifted && r.body.page.pageIndex >= 2 && r.body.id === undefined ? [rows[at - 1], ...rows.slice(at, at + size - 1)] : rows.slice(at, at + size);
            const shown = page.map((x) => {
                const left = st.stale.get(String(x.campaignId)) ?? 0;
                if (left > 0) { st.stale.set(String(x.campaignId), left - 1); return st.old.get(String(x.campaignId)); }
                return x;
            });
            return ok({ dataList: shown, totalCount: rows.length, totalPage: Math.ceil(rows.length / size), pageNum: r.body.page.pageIndex, pageSize: size });
        }
        if (r.pathname === STATUS) {
            st.writes.push({ body: r.body, rawBody: r.rawBody, method: r.method });
            const k = st.writes.length;
            const m = mode(k, r.body);
            if (m === 'apply' || m === 'refuse-applied' || m === 'throw' || m === 'throw-unknown' || typeof m === 'object') {
                for (const [at, cid] of r.body.campaignIds.entries()) {
                    if (typeof m === 'object' && at >= m.only) break;
                    const row = st.rows.get(String(cid));
                    if (!row) continue;
                    st.old.set(String(cid), { ...row });
                    st.stale.set(String(cid), lag);
                    row.campaignEnable = 0;
                    row.campaignFilterState = 2;
                }
            }
            if (afterWrite) afterWrite(k, st);
            if (m === 'throw') throw new Error('socket hang up');
            if (m === 'throw-unknown') throw Object.assign(new Error('socket hang up'), { code: 'OUTCOME_UNKNOWN', exitCode: 1 });
            if (m === 'refuse' || m === 'refuse-applied') return { code: 100100, success: false, msg: '计划状态不允许操作', data: null };
            return ok({});
        }
        throw new Error(`unexpected request ${r.method} ${r.pathname}`);
    };
    return { st, handler };
}
const run = async (opts, cfg, ctxOver = {}) => {
    const p = platform(cfg);
    const h = harness(p.handler);
    Object.assign(h.ctx, ctxOver);
    const out = await cmd.run({ action: 'pause', ...opts }, h.ctx);
    return { out, r: out.result, h, st: p.st, items: out.result.items };
};
const ids = (n) => Array.from({ length: n }, (_, i) => String(id(i + 1))).join(',');
const running = (st) => [...st.rows.values()].filter((x) => x.campaignEnable === 1).length;

test('a preview reads nothing and sends nothing: every row is a PREVIEW, the requests are shown by group in the page\'s body', async () => {
    const h = harness(() => { throw new Error('nothing may be requested'); });
    const out = await cmd.run({ action: 'pause', 'campaign-id': ids(25) }, h.ctx);
    assert.deepEqual([h.seen.length, h.notes, out.exitCode, out.result.executed, out.result.plan], [0, [], 0, false, false]);
    assert.deepEqual(out.result.groups.map((g) => [g.group, g.campaigns, g.status]), [[1, 10, 'preview'], [2, 10, 'preview'], [3, 5, 'preview']]);
    assert.deepEqual(out.result.groups[0].request.body, { actionType: 2, campaignIds: Array.from({ length: 10 }, (_, i) => id(i + 1)) });
    assert.deepEqual(out.result.items[0].entry, id(1));
    assert.match(out.result.note, /--plan reads and judges/);
});

test('--plan: the list once and nothing sent; running campaigns are grouped, a paused one, a deleted one and one that is not in the list are decided and left out', async () => {
    const { r, h, st, out } = await run({ 'campaign-id': ids(6), plan: true }, {
        n: 6, rowOf: { 2: { campaignEnable: 0, campaignFilterState: 2 }, 3: { campaignFilterState: 9, campaignEnable: 0 } }, hidden: [String(id(5))],
    });
    assert.equal(st.writes.length, 0);
    assert.equal(h.seen.filter((s) => s.pathname === LIST).length, 1, 'the list is read once');
    assert.equal(h.seen.length, 1);
    assert.deepEqual(r.items.map((it) => it.outcome), ['PREVIEW', 'NO_CHANGE_NEEDED', 'STATE_CONFLICT', 'PREVIEW', 'STATE_CONFLICT', 'PREVIEW']);
    assert.match(r.items[2].detail, /已删除/);
    assert.match(r.items[4].detail, /not in the list/);
    assert.deepEqual(r.summary.wouldSend, { campaigns: 3, requests: 1 });
    assert.match(r.note, /3 campaign\(s\) would be paused in 1 request\(s\)/);
    assert.equal(out.exitCode, 0);
});

test('--execute for 25 campaigns: three requests of 10, 10 and 5; each campaign read again right before its request and read back on its own; all paused', async () => {
    const { r, h, st, out } = await run({ 'campaign-id': ids(25), execute: true }, { n: 25 });
    assert.equal(out.exitCode, 0);
    assert.deepEqual(st.writes.map((w) => w.body.campaignIds.length), [10, 10, 5]);
    assert.deepEqual(st.writes[0].body, { actionType: 2, campaignIds: Array.from({ length: 10 }, (_, i) => id(i + 1)) });
    assert.ok(r.items.every((it) => it.outcome === 'VERIFIED_SUCCESS' && it.readBack.matched.includes('campaignEnable')));
    assert.equal(running(st), 0);
    assert.equal(r.stopped, null);
    // the list: the first pages, then one search per campaign right before its request and one more to read it back
    assert.equal(h.seen.filter((s) => s.pathname === LIST).length, 1 + 25 + 25);
    assert.equal(h.seen.filter((s) => s.pathname === STATUS).length, 3);
    assert.deepEqual(r.groups.map((g) => [g.group, g.campaigns, g.status, g.answer.ok]), [[1, 10, 'sent', true], [2, 10, 'sent', true], [3, 5, 'sent', true]]);
    assert.deepEqual(r.items[0].state, { campaignEnable: { before: 1, after: 0 } });
    assert.equal(r.items[0].undo, `xhs campaign-status --campaign-id ${id(1)} --kind r2 --action resume --execute   (starts spending again)`);
    assert.equal(h.sleeps.length, 0, 'no lag, no wait');
    assert.ok(h.notes.some((m) => /^\[WRITE\] pause 25 campaign\(s\), 10 to a request/.test(m)));
    assert.equal(JSON.stringify(r).includes('SECRET-PLAN-NAME'), false);
});

test('--execute: a campaign already paused is NOT sent and the groups are cut from the rest; a 标准投 campaign is looked up in its own list', async () => {
    const { r, st } = await run({ 'campaign-id': ids(5), execute: true }, { n: 5, rowOf: { 2: { campaignEnable: 0, campaignFilterState: 2 }, 4: { campaignEnable: 0, campaignFilterState: 2 } } });
    assert.deepEqual(st.writes.map((w) => w.body.campaignIds), [[id(1), id(3), id(5)]]);
    assert.deepEqual(r.items.map((it) => it.outcome), ['VERIFIED_SUCCESS', 'NO_CHANGE_NEEDED', 'VERIFIED_SUCCESS', 'NO_CHANGE_NEEDED', 'VERIFIED_SUCCESS']);
    const std = await run({ 'campaign-id': ids(3), kind: 'standard', execute: true }, { n: 3, kind: 'standard' });
    assert.equal(std.st.writes.length, 1);
    assert.equal(std.r.kind, 'standard');
    const wrong = await run({ 'campaign-id': ids(3), kind: 'standard', plan: true }, { n: 3, kind: 'r2' });
    assert.ok(wrong.items.every((it) => it.outcome === 'STATE_CONFLICT'), 'the wrong --kind finds nothing and sends nothing');
});

test('a campaign somebody else paused after the first read is left out of its request (each campaign is read again right before the request that carries it)', async () => {
    const { st, items, r } = await run({ 'campaign-id': ids(12), execute: true }, { n: 12, afterWrite: (k, s) => { if (k === 1) { const x = s.rows.get(String(id(12))); x.campaignEnable = 0; x.campaignFilterState = 2; } } });
    assert.deepEqual(st.writes.map((w) => w.body.campaignIds.length), [10, 1]);
    assert.equal(st.writes[1].body.campaignIds[0], id(11));
    assert.equal(items[11].outcome, 'NO_CHANGE_NEEDED');
    assert.match(items[11].detail, /read again just before/);
    assert.deepEqual(r.groups.map((g) => g.campaigns), [10, 1]);
});

test('a request the platform refuses as a whole does not stop the run: the other groups are paused, the refused ones are listed as still running, the exit code is 1', async () => {
    const { r, st, out, h } = await run({ 'campaign-id': ids(25), execute: true }, { n: 25, mode: (k) => (k === 2 ? 'refuse' : 'apply') });
    assert.equal(st.writes.length, 3, 'all three requests are sent');
    assert.deepEqual(r.items.map((it) => it.outcome), [...Array(10).fill('VERIFIED_SUCCESS'), ...Array(10).fill('FAILED'), ...Array(5).fill('VERIFIED_SUCCESS')]);
    assert.match(r.items[10].detail, /the platform said no to the request of this group \(计划状态不允许操作\); the read-back shows it did not take effect/);
    assert.equal(running(st), 10);
    assert.equal(r.stopped, null);
    assert.equal(out.exitCode, 1);
    assert.equal(r.summary.overall, 'PARTIAL');
    assert.deepEqual(r.groups.map((g) => g.status), ['sent', 'refused', 'sent']);
    assert.equal(h.notes.some((m) => /BATCH_STOPPED/.test(m)), false);
});

test('a "no" for a request that WAS applied is read back: the campaigns are paused and said so (OBSERVED_DESIRED_STATE), and the run goes on', async () => {
    const { r, st } = await run({ 'campaign-id': ids(12), execute: true }, { n: 12, mode: (k) => (k === 1 ? 'refuse-applied' : 'apply') });
    assert.equal(st.writes.length, 2);
    assert.ok(r.items.slice(0, 10).every((it) => it.outcome === 'OBSERVED_DESIRED_STATE' && /yet the read-back shows the requested state/.test(it.detail)));
    assert.ok(r.items.slice(10).every((it) => it.outcome === 'VERIFIED_SUCCESS'));
    assert.equal(running(st), 0);
});

test('an ok answer that applied nothing is ACCEPTED_UNVERIFIED for the group, with a recheck, and the next group is still sent', async () => {
    const { r, st, out } = await run({ 'campaign-id': ids(12), execute: true }, { n: 12, mode: (k) => (k === 1 ? 'ignore' : 'apply') });
    assert.equal(st.writes.length, 2);
    assert.ok(r.items.slice(0, 10).every((it) => it.outcome === 'ACCEPTED_UNVERIFIED' && it.readBack.mismatched[0].field === 'campaignEnable' && /^xhs campaigns --kind r2 --search /.test(it.recheck)));
    assert.ok(r.items.slice(10).every((it) => it.outcome === 'VERIFIED_SUCCESS'));
    assert.equal(r.summary.overall, 'UNCERTAIN');
    assert.equal(out.exitCode, 1);
    assert.equal(running(st), 10);
});

test('a read-back that lags is read again once per group, never the write', async () => {
    const { r, st, h } = await run({ 'campaign-id': ids(12), execute: true }, { n: 12, lag: 1 });
    assert.equal(st.writes.length, 2, 'two requests, however long the read lags');
    assert.ok(r.items.every((it) => it.outcome === 'VERIFIED_SUCCESS' && it.readBack.reads === 2));
    assert.deepEqual(h.sleeps, [2000, 2000], 'one wait per group, not per campaign');
});

test('a connection that dies after the request went out: the group is read back and nothing after it is sent (the run does not guess)', async () => {
    const { r, st, out } = await run({ 'campaign-id': ids(12), execute: true }, { n: 12, mode: (k) => (k === 1 ? 'throw' : 'apply') });
    assert.equal(st.writes.length, 1);
    assert.ok(r.items.slice(0, 10).every((it) => it.outcome === 'OBSERVED_DESIRED_STATE'), 'it did take effect: the read-back says so');
    assert.ok(r.items.slice(10).every((it) => it.outcome === 'FAILED' && it.notSent === true));
    assert.equal(r.stopped.code, 'BATCH_STOPPED', 'an error that is not the transport\'s own OUTCOME_UNKNOWN still ends the run');
    assert.match(r.stopped.message, /request 1 got no answer \(socket hang up\)/);
    assert.deepEqual(r.groups.map((g) => g.status), ['no answer', 'not sent']);
    assert.equal(out.exitCode, 1);
});

test('a request that got no answer because of the transport\'s OUTCOME_UNKNOWN (a timeout, a dropped connection) does not end the pause when the read-back worked: the other groups are paused, the group is OBSERVED_DESIRED_STATE', async () => {
    const { r, st, out, h } = await run({ 'campaign-id': ids(25), execute: true }, { n: 25, mode: (k) => (k === 1 ? 'throw-unknown' : 'apply') });
    assert.equal(st.writes.length, 3, 'the three requests are sent, each once');
    assert.equal(running(st), 0);
    assert.deepEqual(r.groups.map((g) => g.status), ['no answer', 'sent', 'sent']);
    assert.ok(r.items.slice(0, 10).every((it) => it.outcome === 'OBSERVED_DESIRED_STATE' && /took effect/.test(it.detail)));
    assert.ok(r.items.slice(10).every((it) => it.outcome === 'VERIFIED_SUCCESS'));
    assert.equal(r.stopped, null);
    assert.deepEqual(r.summary.notPaused, []);
    assert.equal(out.exitCode, 1, 'a request that got no answer is still reported as uncertain');
    assert.equal(h.notes.some((m) => /NOT_PAUSED/.test(m)), false);
});

test('direct HTTP is closed for the batch pause while the registry has no http record: refused before anything is read or sent; the ACCEPTANCE run is ONE request', async () => withoutHttpRecords([PAUSE_BATCH_WRITE], async () => {
    assert.equal(writeEntry(PAUSE_BATCH_WRITE).http, undefined);
    for (const [extra, env] of [[{ transport: 'http' }, {}], [{}, { XHS_TRANSPORT: 'http' }], [{ transport: 'bogus' }, {}], [{ 'http-acceptance': true }, {}]]) {
        const p = platform({ n: 3 });
        const h = harness(p.handler);
        h.ctx.env = env;
        let made = 0;
        const make = h.ctx.transportFactory;
        h.ctx.transportFactory = (...a) => { made += 1; return make(...a); };
        await assert.rejects(() => cmd.run({ action: 'pause', 'campaign-id': ids(3), execute: true, ...extra }, h.ctx), usage, JSON.stringify([extra, env]));
        assert.deepEqual([made, h.seen.length, h.notes], [0, 0, []], JSON.stringify([extra, env]));
    }
    const one = await run({ 'campaign-id': ids(7), execute: true, transport: 'http', 'http-acceptance': true, 'session-file': '/unused' }, { n: 7 });
    assert.deepEqual([one.r.transport, one.r.httpAcceptanceRun, one.st.writes.length, one.out.exitCode], ['http', true, 1, 0]);
    const two = platform({ n: 12 });
    await assert.rejects(() => cmd.run({ action: 'pause', 'campaign-id': ids(12), execute: true, transport: 'http', 'http-acceptance': true, 'session-file': '/unused' }, harness(two.handler).ctx), (e) => usage(e) && /ONE request/.test(e.message));
    assert.equal(two.st.writes.length, 0);
    const viaHttp = await run({ 'campaign-id': ids(3), plan: true, transport: 'http', 'session-file': '/unused' }, { n: 3 });
    assert.equal(viaHttp.st.writes.length, 0);
    assert.ok(viaHttp.items.every((it) => it.outcome === 'PREVIEW'), 'the reads of a plan may go over HTTP');
}));

test('usage is checked before anything is read or sent: the action, the campaigns, --plan with --execute, the group size, the kind', async () => {
    const bad = [
        {}, { action: 'pause' }, { 'campaign-id': '1' }, { action: 'resume', 'campaign-id': '1' }, { action: 'delete', 'campaign-id': '1' }, { action: 'pause', 'campaign-id': '1,1' }, { action: 'pause', 'campaign-id': 'x' },
        { action: 'pause', 'campaign-id': '1', plan: true, execute: true }, { action: 'pause', 'campaign-id': '1', 'group-size': '11' }, { action: 'pause', 'campaign-id': '1', 'group-size': '0' },
        { action: 'pause', 'campaign-id': '1', kind: 'store' },
    ];
    for (const opts of bad) {
        for (const extra of [{}, { plan: true }, { execute: true }]) {
            const h = harness(() => { throw new Error('nothing should be requested'); });
            await assert.rejects(() => cmd.run({ ...opts, ...extra }, h.ctx), usage, JSON.stringify({ ...opts, ...extra }));
            assert.deepEqual([h.seen.length, h.notes], [0, []], JSON.stringify({ ...opts, ...extra }));
        }
    }
});

test('the command declares the write it is, takes the flags of a write, and shows no plan name or other account text in any result', async () => {
    assert.deepEqual([...cmd.WRITE_IDS], [PAUSE_BATCH_WRITE]);
    for (const k of ['campaign-id', 'action', 'group-size', 'kind', 'plan', 'execute', 'http-acceptance']) assert.ok(k in cmd.options, k);
    assert.match(cmd.help, /does NOT stop the run/);
    assert.match(cmd.help, /NO result per campaign/);
    for (const opts of [{ plan: true }, { execute: true }, {}]) {
        const { r } = await run({ 'campaign-id': ids(5), ...opts }, { n: 5 });
        assert.equal(JSON.stringify(r).includes('SECRET'), false, JSON.stringify(opts));
    }
});

// ════════ counterexamples for what the mutation check left alive ════════

test('a campaign whose list row is not what the page reads fails with that reason and the plan exits 1 (a campaign that could not be read is not a conflict); the others are judged', async () => {
    const { items, out } = await run({ 'campaign-id': ids(3), plan: true }, { n: 3, rowOf: { 2: { campaignEnable: 'maybe' } } });
    assert.deepEqual(items.map((it) => it.outcome), ['PREVIEW', 'FAILED', 'PREVIEW']);
    assert.match(items[1].detail, /the current state could not be read \(\[SCHEMA_MISMATCH\] campaign list row: campaignEnable is not a whole number\)/);
    assert.equal(out.exitCode, 1);
    const exec = await run({ 'campaign-id': ids(3), execute: true }, { n: 3, rowOf: { 2: { campaignEnable: 'maybe' } } });
    assert.deepEqual(exec.st.writes.map((w) => w.body.campaignIds), [[id(1), id(3)]], 'the unreadable campaign is not in the request');
});

test('a campaign that is no longer in the list after the write has no read-back: ACCEPTED_UNVERIFIED with that reason (not a crash, not a success)', async () => {
    const { items, st } = await run({ 'campaign-id': ids(2), execute: true }, { n: 2, afterWrite: (k, s) => { s.rows.delete(String(id(2))); } });
    assert.equal(st.writes.length, 1);
    assert.equal(items[0].outcome, 'VERIFIED_SUCCESS');
    assert.equal(items[1].outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(items[1].detail, /the read-back failed \(.*is not in the 简单投 list after the write\)/);
});

test('the settle budget is three more reads: a lag of four reads is not waited out (ACCEPTED_UNVERIFIED after three waits), a lag of three is', async () => {
    const three = await run({ 'campaign-id': ids(2), execute: true }, { n: 2, lag: 3 });
    assert.ok(three.items.every((it) => it.outcome === 'VERIFIED_SUCCESS' && it.readBack.reads === 4));
    assert.deepEqual(three.h.sleeps, [2000, 2000, 2000]);
    const four = await run({ 'campaign-id': ids(2), execute: true }, { n: 2, lag: 4 });
    assert.ok(four.items.every((it) => it.outcome === 'ACCEPTED_UNVERIFIED' && it.readBack.reads === 4), 'three waits, the last read still shows the old state');
    assert.deepEqual(four.h.sleeps, [2000, 2000, 2000]);
});

test('the acceptance run says so in a note, and a run on the page transport says nothing about HTTP', async () => withoutHttpRecords([PAUSE_BATCH_WRITE], async () => {
    const http = await run({ 'campaign-id': ids(2), execute: true, transport: 'http', 'http-acceptance': true, 'session-file': '/unused' }, { n: 2 });
    assert.ok(http.h.notes.some((m) => /^\[HTTP-WRITE\] the ACCEPTANCE run of ad\.campaign\.pause\.batch_set over direct HTTP: one send/.test(m)));
    const page = await run({ 'campaign-id': ids(2), execute: true }, { n: 2 });
    assert.equal(page.h.notes.some((m) => /HTTP-WRITE/.test(m)), false);
    assert.equal(page.r.transport, undefined);
}));

test('an unknown --site is a usage error even when it is the empty text (it is not silently the default)', async () => {
    const h = harness(() => { throw new Error('nothing should be sent'); });
    await assert.rejects(() => cmd.run({ action: 'pause', 'campaign-id': '1', site: '' }, h.ctx), usage);
    await assert.rejects(() => cmd.run({ action: 'pause', 'campaign-id': '1', site: 'nowhere' }, h.ctx), usage);
    assert.equal((await cmd.run({ action: 'pause', 'campaign-id': '1', site: 'ark' }, h.ctx)).result.site, 'ark');
});

// ════════ the independent review of the batch pause (2026-10-20): every finding below was reproduced by a test that failed first ════════

const unknown = (message = 'socket hang up') => Object.assign(new Error(message), { code: 'OUTCOME_UNKNOWN', exitCode: 1 });

test('M1: a run that continues after bad groups has a brake: after two requests in a row that changed nothing it stops (the batch form is not working here) and says what to do instead', async () => {
    const dead = await flow({ n: 12, continueAfterBad: true, answer: () => ({ ...okEnv(), apply: false }) });
    assert.deepEqual(dead.sends, [[1, 2], [3, 4]], 'two requests, not six');
    assert.equal(dead.r.stopped.code, 'BATCH_STOPPED');
    assert.match(dead.r.stopped.message, /2 requests in a row.*nothing was read back as asked/);
    const hinted = await flow({ n: 12, continueAfterBad: true, answer: () => ({ ...okEnv(), apply: false }), hooks: { deadRunHint: ' DO THIS INSTEAD.' } });
    assert.match(hinted.r.stopped.message, / DO THIS INSTEAD\.$/, 'the caller\'s hint ends the message');
    assert.deepEqual(dead.r.groups.map((g) => g.status), ['sent', 'sent', 'not sent', 'not sent', 'not sent', 'not sent']);
    const refusedAll = await flow({ n: 12, continueAfterBad: true, answer: () => ({ ...noEnv(), apply: false }) });
    assert.equal(refusedAll.sends.length, 2, 'refusals count the same');
    // a request that worked in between starts the count again
    const mixed = await flow({ n: 12, continueAfterBad: true, answer: (got, k) => (k === 2 ? okEnv() : { ...okEnv(), apply: false }) });
    assert.deepEqual(mixed.sends.length, 4, 'bad, good, bad, bad → stopped after the fourth');
    assert.equal(mixed.r.stopped.code, 'BATCH_STOPPED');
    // one bad group followed by good ones never stops
    const oneBad = await flow({ n: 12, continueAfterBad: true, answer: (got, k) => (k === 1 ? { ...okEnv(), apply: false } : okEnv()) });
    assert.equal(oneBad.sends.length, 6);
    assert.equal(oneBad.r.stopped, null);
});

test('M1 on the command: 100 running campaigns and a platform that says ok and applies nothing → two requests, not ten', async () => {
    const { st, r, out } = await run({ 'campaign-id': ids(100), execute: true }, { n: 100, mode: () => 'ignore' });
    assert.equal(st.writes.length, 2);
    assert.equal(r.stopped.code, 'BATCH_STOPPED');
    assert.match(r.stopped.message, /campaign-status --action pause/, 'the command says what to do instead');
    assert.equal(running(st), 100);
    assert.equal(out.exitCode, 1);
});

test('M2: one request that got no answer does not end an emergency pause when its read-back worked; risk control, a login problem, or a read-back that hit a stop still do', async () => {
    const applyThenThrow = (err) => async (request) => { return { request, err }; };
    const make = (errFor) => {
        const sends = [];
        const state = new Map();
        return {
            sends,
            hooks: {
                send: async (request) => { const got = idsOf(request); sends.push(got); for (const i of got) state.set(i, 0); const e = errFor(sends.length); if (e) throw e; return okEnv(); },
                readBefore: async (t) => ({ now: state.get(t.id) ?? 1 }),
                readAfter: async (t) => ({ id: t.id, observed: { campaignEnable: state.get(t.id) ?? 1 } }),
            },
        };
    };
    const a = make((k) => (k === 1 ? unknown() : null));
    const kept = await flow({ n: 6, continueAfterBad: true, hooks: a.hooks });
    assert.deepEqual(a.sends, [[1, 2], [3, 4], [5, 6]], 'the next groups are sent: the read-back showed the connection and the session work');
    assert.deepEqual(kept.r.items.slice(0, 2).map((it) => it.outcome), ['OBSERVED_DESIRED_STATE', 'OBSERVED_DESIRED_STATE']);
    assert.equal(kept.r.groups[0].status, 'no answer');
    assert.equal(kept.r.stopped, null);
    // without the option (the default, as the budget / ROI batch) the first unanswered request still ends the run
    const b = make((k) => (k === 1 ? unknown() : null));
    const strict = await flow({ n: 6, hooks: b.hooks });
    assert.deepEqual(b.sends, [[1, 2]]);
    assert.equal(strict.r.stopped.code, 'OUTCOME_UNKNOWN');
    // risk control or a login problem at the send is a stop whatever the read-back says
    for (const [code, exitCode] of [['RISK_CONTROL', 1], ['NOT_LOGGED_IN', 77]]) {
        const c = make((k) => (k === 1 ? Object.assign(new Error('x'), { code, exitCode }) : null));
        const hard = await flow({ n: 6, continueAfterBad: true, hooks: c.hooks });
        assert.deepEqual(c.sends, [[1, 2]], code);
        assert.equal(hard.r.stopped.code, code);
    }
    // the read-back after the unanswered request itself hits a stop: the run ends
    const d = make((k) => (k === 1 ? unknown() : null));
    const stopRead = await flow({ n: 6, continueAfterBad: true, hooks: { ...d.hooks, readAfter: async () => { throw stopErr('RISK_CONTROL', 'verification page'); } } });
    assert.deepEqual(d.sends, [[1, 2]]);
    assert.equal(stopRead.r.stopped.code, 'RISK_CONTROL');
    // an unanswered request whose read-back shows nothing applied is a bad group: the brake counts it
    const e = make(() => unknown());
    e.hooks.send = async (request) => { e.sends.push(idsOf(request)); throw unknown(); };
    const never = await flow({ n: 12, continueAfterBad: true, hooks: e.hooks });
    assert.equal(e.sends.length, 2);
    assert.equal(never.r.stopped.code, 'BATCH_STOPPED');
    assert.ok(applyThenThrow);
});

test('L1: a request refused as a whole is read back with the same settle as a sent one: a read that still lags is not reported as "did not take effect"', async () => {
    const reads = new Map();
    const { r } = await flow({
        n: 2, continueAfterBad: true, answer: () => noEnv(),
        hooks: { settle: { attempts: 3, delayMs: 1 }, readAfter: async (t) => { const k = (reads.get(t.id) ?? 0) + 1; reads.set(t.id, k); return { id: t.id, observed: { campaignEnable: k === 1 ? 1 : 0 } }; } },
    });
    assert.deepEqual(r.items.map((it) => it.outcome), ['OBSERVED_DESIRED_STATE', 'OBSERVED_DESIRED_STATE']);
    const { r: cmdResult, st } = await run({ 'campaign-id': ids(3), execute: true }, { n: 3, lag: 1, mode: () => 'refuse-applied' });
    assert.equal(st.writes.length, 1);
    assert.deepEqual(cmdResult.items.map((it) => it.outcome), ['OBSERVED_DESIRED_STATE', 'OBSERVED_DESIRED_STATE', 'OBSERVED_DESIRED_STATE']);
});

test('M3: the pause reads only what it uses: a running campaign whose row has a budget or switch the batch EDIT cannot read strictly is still paused', async () => {
    const { items, st } = await run({ 'campaign-id': ids(3), execute: true }, { n: 3, rowOf: { 1: { originCampaignDayBudget: 300.5 }, 2: { limitDayBudget: 2 }, 3: { biddingConstraint: 'x', fusionAdType: 'y' } } });
    assert.deepEqual(items.map((it) => it.outcome), ['VERIFIED_SUCCESS', 'VERIFIED_SUCCESS', 'VERIFIED_SUCCESS']);
    assert.deepEqual(st.writes[0].body.campaignIds, [id(1), id(2), id(3)]);
    // what it does read is still strict: a switch that is not 0 / 1 / a boolean is not a pause candidate
    const bad = await run({ 'campaign-id': ids(2), plan: true }, { n: 2, rowOf: { 2: { campaignEnable: 'maybe' } } });
    assert.deepEqual(bad.items.map((it) => it.outcome), ['PREVIEW', 'FAILED']);
    const noFilter = await run({ 'campaign-id': ids(2), plan: true }, { n: 2, rowOf: { 1: { campaignFilterState: 'x' } } });
    assert.equal(noFilter.items[0].outcome, 'FAILED');
});

test('L2: the read-back of a pause — a switch that cannot be read, a request applied for one campaign only, a list that ignores the id filter, and a refusal with a lagging list', async () => {
    // a switch that is not readable after the write is not "paused"
    const unreadable = await run({ 'campaign-id': ids(2), execute: true }, { n: 2, afterWrite: (k, s) => { s.rows.get(String(id(2))).campaignEnable = null; } });
    assert.deepEqual(unreadable.items.map((it) => it.outcome), ['VERIFIED_SUCCESS', 'ACCEPTED_UNVERIFIED']);
    assert.deepEqual(unreadable.items[1].readBack.unverified, ['campaignEnable']);
    // the platform applied the first entry only
    const partial = await run({ 'campaign-id': ids(4), execute: true }, { n: 4, mode: () => ({ only: 1 }) });
    assert.deepEqual(partial.items.map((it) => it.outcome), ['VERIFIED_SUCCESS', 'ACCEPTED_UNVERIFIED', 'ACCEPTED_UNVERIFIED', 'ACCEPTED_UNVERIFIED']);
    assert.equal(running(partial.st), 3);
    // the id search ignores its filter at the read-back: another campaign's row is not this campaign's answer
    const stray = await run({ 'campaign-id': ids(2), execute: true }, { n: 2, afterWrite: (k, s) => { s.strayNow = true; } });
    assert.ok(stray.items.every((it) => it.outcome === 'ACCEPTED_UNVERIFIED' && /the list answered other campaigns/.test(it.detail)), JSON.stringify(stray.items.map((it) => it.detail)));
    // a read-back with a stop condition ends a refused run too
    const hard = stopErr('RISK_CONTROL', 'verification page');
    const refusedStop = await flow({ n: 6, continueAfterBad: true, answer: () => noEnv(), hooks: { readAfter: async () => { throw hard; } } });
    assert.equal(refusedStop.r.stopped, hard);
    assert.deepEqual(refusedStop.sends, [[1, 2]]);
});

test('L3: the result lists the campaigns that are not confirmed paused and the run says so on stderr; a clean run has an empty list', async () => {
    const { r, h } = await run({ 'campaign-id': ids(12), execute: true }, { n: 12, mode: (k) => (k === 1 ? 'refuse' : 'apply') });
    assert.deepEqual(r.summary.notPaused, Array.from({ length: 10 }, (_, i) => String(id(i + 1))));
    assert.ok(h.notes.some((m) => /^\[NOT_PAUSED\] 10 campaign\(s\) are not confirmed paused: /.test(m) && m.includes(String(id(1))) && /--group-size 1/.test(m)));
    const clean = await run({ 'campaign-id': ids(3), execute: true }, { n: 3 });
    assert.deepEqual(clean.r.summary.notPaused, []);
    assert.equal(clean.h.notes.some((m) => /NOT_PAUSED/.test(m)), false);
    const plan = await run({ 'campaign-id': ids(3), plan: true }, { n: 3 });
    assert.equal(plan.h.notes.some((m) => /NOT_PAUSED/.test(m)), false, 'a plan sent nothing');
});

test('L5: a campaign the paged list repeated is searched for by its id, not failed', async () => {
    const { items, st } = await run({ 'campaign-id': ids(3), plan: true }, { n: 3, fillers: 99, shifted: true });
    assert.deepEqual(items.map((it) => it.outcome), ['PREVIEW', 'PREVIEW', 'PREVIEW']);
    assert.ok(st.lists.some((b) => b.id === id(1)), 'the repeated campaign was asked for by itself');
});

test('readPauseRow: the row of the campaign with its switch and filter state, strict on those two only; entries that are not objects are ignored (and count as a stray answer); a campaign answered twice is refused', () => {
    const row = { campaignId: 5, campaignEnable: 1, campaignFilterState: 1, originCampaignDayBudget: 300.5, limitDayBudget: 2, biddingConstraint: 'x', fusionAdType: 'y' };
    assert.deepEqual(readPauseRow([row], 5), { found: true, stray: false, row: { enabled: 1, filterState: 1, biddingConstraint: null, fusionAdType: null, limitDayBudget: null, originBudgetFen: null } });
    const mixed = readPauseRow([null, [1], 'x', row], 5);
    assert.deepEqual([mixed.found, mixed.stray], [true, true], 'non-object entries are not rows of this campaign');
    assert.deepEqual(readPauseRow([{ campaignId: 6, campaignEnable: 1, campaignFilterState: 1 }], 5), { found: false, stray: true, row: null });
    assert.deepEqual(readPauseRow([], 5), { found: false, stray: false, row: null });
    assert.throws(() => readPauseRow([row, row], 5), (e) => e.code === 'SCHEMA_MISMATCH' && /answered campaign 5 2 times/.test(e.message));
    assert.throws(() => readPauseRow([{ ...row, campaignEnable: 'maybe' }], 5), (e) => e.code === 'SCHEMA_MISMATCH');
    assert.throws(() => readPauseRow('not a list', 5), (e) => e.code === 'SCHEMA_MISMATCH');
    assert.equal(readPauseRow([{ campaignId: 5, campaignEnable: true, campaignFilterState: 1 }], 5).row.enabled, 1, 'a boolean switch reads as the page reads it');
});

test('the REAL record: the batch pause goes over HTTP without the acceptance flag (the F74 acceptance run), signed here as 乘风', async () => {
    assert.ok(writeEntry(PAUSE_BATCH_WRITE).http);
    const { r, st, h, out } = await run({ 'campaign-id': ids(12), execute: true, transport: 'http', 'session-file': '/unused' }, { n: 12 });
    assert.deepEqual([r.transport, r.httpAcceptanceRun, st.writes.length, out.exitCode], ['http', false, 2, 0]);
    assert.ok(h.notes.some((m) => /^\[HTTP-WRITE\] ad\.campaign\.pause\.batch_set is recorded as accepted over HTTP/.test(m)));
    assert.ok(Object.keys(h.seen.find((s) => s.pathname === STATUS).headers).some((k) => k.toLowerCase() === 'x-s'), 'signed');
});
