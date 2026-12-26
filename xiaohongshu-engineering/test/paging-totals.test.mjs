// A listing that should report a row total but does not (2026-09-29 review):
//   `activities` answering { activities: [] } used to come back total:null, complete:true — the rule for a listing with
//   NO total (a short or empty page ends the read) applied to one that has a total and lost it. Every listing the
//   commands read reports one (checked live), so a page without a usable total is SCHEMA_MISMATCH; only a listing declared
//   `totalless` keeps the other rule.
// And: a command that can write goes through the page transport unless its write has been accepted over HTTP (campaign-status, standard-create and trial-create have their own HTTP tests in
// campaign-status.test.mjs, standard-create.test.mjs and trial-create-notes.test.mjs; here: a write without an http record in the registry is refused before anything is announced or sent).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { HttpTransport } from '../src/http.mjs';
import { normalizeSession } from '../src/session.mjs';
import { writeEntry } from '../src/write-guard.mjs';
import { readPages } from '../src/commands/named.mjs';
import * as items from '../src/commands/items.mjs';
import * as orders from '../src/commands/orders.mjs';
import * as campaigns from '../src/commands/campaigns.mjs';
import * as activities from '../src/commands/activities.mjs';
import * as coupons from '../src/commands/coupons.mjs';
import * as pricingRisk from '../src/commands/pricing-risk.mjs';
import * as activity from '../src/commands/activity.mjs';
import * as marketingData from '../src/commands/marketing-data.mjs';
import * as campaignStatus from '../src/commands/campaign-status.mjs';
import * as trialCreate from '../src/commands/trial-create.mjs';

const session = normalizeSession({ cookie: 'a1=A1VALUE0123456789abc', a1: 'A1VALUE0123456789abc', b1: 'B1FINGERPRINT0123456', accessToken: 'AT-TOKEN0123456789' });
const ok = (data) => ({ code: 0, success: true, msg: 'ok', data });
const wrapped = (data) => ok({ success: true, code: 0, data });

function harness(answer, env = {}) {
    const seen = [];
    const notes = [];
    let built = 0;
    const ctx = {
        env, note: (m) => notes.push(m),
        transportFactory: () => {
            built += 1;
            return new HttpTransport({ session, send: async (r) => { const rec = { path: new URL(r.url).pathname, search: new URL(r.url).search, body: r.body }; seen.push(rec); return { statusCode: 200, headers: {}, body: JSON.stringify(answer(rec)) }; } });
        },
    };
    return { ctx, seen, notes, built: () => built };
}

const OMIT = Symbol('omit');
const withTotal = (base, key, total) => (total === OMIT ? base : { ...base, [key]: total });
const ID = 'a1b2c3d4e5f60718293a4b5c';
const CONFIG = { available: true, default_date_range: '2026-09-27|2026-09-28', date_range_options: [], tool_tabs: [{ tool_key: 'talent_distribution_coupon' }], activity_type_options: [] };

// [name, command, options, the answer for a page whose total is `t` (OMIT = the field is left out)]
const LISTINGS = [
    ['items', items, {}, (t) => () => ok(withTotal({ items: [] }, 'total', t))],
    ['orders', orders, {}, (t) => () => ok(withTotal({ packages: [] }, 'total', t))],
    ['campaigns', campaigns, {}, (t) => () => ok(withTotal({ dataList: [] }, 'totalCount', t))],
    ['activities', activities, {}, (t) => () => ok(withTotal({ activities: [] }, 'total', t))],
    ['activities --registered', activities, { registered: true }, (t) => () => ok(withTotal({ activities: [] }, 'total', t))],
    ['coupons', coupons, {}, (t) => () => ok(withTotal({ templates: [] }, 'total_count', t))],
    ['pricing-risk list', pricingRisk, {}, (t) => (r) => (r.path.endsWith('/list/v2') ? ok(withTotal({ riskItems: [] }, 'totalCount', t)) : ok({ totalCount: 0 }))],
    ['activity sub-activities', activity, { 'activity-id': ID }, (t) => (r) => (r.path.endsWith('/sub_activity') ? ok(withTotal({ sub_activities: [] }, 'total', t)) : ok({ id: ID }))],
    ['marketing-data activities', marketingData, { view: 'activities' }, (t) => (r) => (r.path.endsWith('_config') ? wrapped(CONFIG) : wrapped(withTotal({ rows: [] }, 'total', t)))],
    ['marketing-data sku-effect', marketingData, { view: 'sku-effect', tool: 'talent_distribution_coupon' }, (t) => (r) => (r.path.endsWith('_config') ? wrapped(CONFIG) : wrapped(withTotal({ rows: [] }, 'total', t)))],
];

for (const [name, cmd, opts, answerWith] of LISTINGS) {
    test(`${name}: a page without a usable total is SCHEMA_MISMATCH; a real total (0, or digits as a string) is read normally`, async () => {
        for (const bad of [OMIT, null, -1, 1.5, 'abc', '', {}]) {
            await assert.rejects(() => cmd.run(opts, harness(answerWith(bad)).ctx),
                (e) => e.code === 'SCHEMA_MISMATCH' && /row total/.test(e.message), `total ${bad === OMIT ? 'omitted' : JSON.stringify(bad)}`);
        }
        for (const good of [0, '0']) {
            const out = await cmd.run(opts, harness(answerWith(good)).ctx);
            const r = out.result.list ?? out.result.subActivities ?? out.result;
            assert.equal(r.total, 0);
            assert.equal(r.complete, true);
            assert.equal(r.read, 0);
        }
    });
}

test('a total that goes missing on a LATER page is refused too, not read past', async () => {
    let page = 0;
    const { ctx } = harness(() => { page += 1; return ok(page === 1 ? { activities: [{ id: 'a1' }, { id: 'a2' }], total: 5 } : { activities: [{ id: 'a3' }, { id: 'a4' }] }); });
    await assert.rejects(() => activities.run({ 'page-size': '2', all: true }, ctx), (e) => e.code === 'SCHEMA_MISMATCH' && /page 2/.test(e.message));
});

test('readPages: strict by default; `totalless` keeps the short/empty-page rule for a listing confirmed to have no total', async () => {
    const pages = [[{ id: 1 }, { id: 2 }], [{ id: 3 }]];
    const readPage = async (n) => ({ list: pages[n - 1] ?? [] });   // no total anywhere
    await assert.rejects(() => readPages({ name: 'x', pageSize: 2, maxPages: 5, readPage }), (e) => e.code === 'SCHEMA_MISMATCH');
    const r = await readPages({ name: 'x', pageSize: 2, maxPages: 5, readPage, totalless: true });
    assert.equal(r.read, 3);
    assert.equal(r.total, null);
    assert.equal(r.stop, 'short-page');
    assert.equal(r.complete, true, 'the no-total rule: it ended on a short page');
    // and the strict path still applies every other paging rule
    const withTotal = await readPages({ name: 'x', pageSize: 2, maxPages: 5, readPage: async (n) => ({ list: pages[n - 1] ?? [], total: 3 }) });
    assert.deepEqual([withTotal.total, withTotal.read, withTotal.complete], [3, 3, true]);
    const shifted = await readPages({ name: 'x', pageSize: 2, maxPages: 5, readPage: async (n) => ({ list: pages[n - 1] ?? [], total: 4 }) });
    assert.equal(shifted.complete, false, 'a total of 4 with 3 rows is not complete');
});

// ── a write the registry does not record as accepted over HTTP never goes over direct HTTP (its acceptance run is the operator's, with --http-acceptance) ──

/** Run `fn` with the registry's http record of `id` taken away and put back afterwards: this is about "no record yet"; the real records are a person's edits. */
async function withoutHttpRecord(id, fn) {
    const entry = writeEntry(id);
    const saved = entry.http;
    delete entry.http;
    try { return await fn(); } finally { if (saved) entry.http = saved; }
}

const writeRuns = [
    ['trial-create', trialCreate, { 'spu-id': ['s1'], roi: '3.5', budget: '300', start: '2026-10-01', 'material-setting': '[{"ecomBizSpuId":"s1","noteSetting":[]}]', execute: true }, 'ad.r2.create'],
];

for (const [name, cmd, opts, writeId] of writeRuns) {
    test(`${name} --execute refuses --transport http (and XHS_TRANSPORT=http) before announcing or sending anything`, () => withoutHttpRecord(writeId, async () => {
        for (const [o, env, why] of [
            [{ ...opts, transport: 'http' }, {}, /has not been accepted over HTTP/],
            [{ ...opts, transport: 'http', 'session-file': '/nonexistent/session.json' }, {}, /has not been accepted over HTTP/],
            [opts, { XHS_TRANSPORT: 'http' }, /has not been accepted over HTTP/],
            [{ ...opts, transport: 'bogus' }, {}, /must be page or http/],
        ]) {
            const h = harness(() => ok({}), env);
            await assert.rejects(() => cmd.run(o, h.ctx), (e) => e.code === 'USAGE' && why.test(e.message), JSON.stringify([o.transport, env]));
            assert.equal(h.built(), 0, 'no transport may be built');
            assert.equal(h.seen.length, 0, 'nothing may be sent');
            assert.equal(h.notes.some((m) => /\[WRITE\]/.test(m)), false, 'no "[WRITE]" announcement for a write that will not happen');
        }
    }));

    test(`${name}: a preview still works whatever transport is named (it sends nothing)`, async () => {
        const { execute, ...preview } = opts;
        const h = harness(() => ok({}), { XHS_TRANSPORT: 'http' });
        const out = await cmd.run({ ...preview, transport: 'http' }, h.ctx);
        assert.equal(out.result.executed, false);
        assert.equal(h.built(), 0);
    });
}

test('campaign-status --execute with the page transport goes on as before (read-back before and after, nothing else refused)', async () => {
    const h = harness(() => ok({ dataList: [] }));
    const out = await campaignStatus.run({ 'campaign-id': ['123'], action: 'pause', execute: true, transport: 'page' }, h.ctx);
    assert.equal(h.built(), 1);
    assert.equal(h.seen.some((r) => r.path.endsWith('/campaign/update/status')), false, 'the campaign is not on the list, so nothing is sent');
    assert.equal(out.exitCode, 1);
});

test('every command that takes --execute and goes through withPage declares { writes: true } (a new write command cannot forget the transport guard)', () => {
    const dir = new URL('../src/commands/', import.meta.url);
    const writers = [];
    for (const f of fs.readdirSync(dir).filter((n) => n.endsWith('.mjs'))) {
        const text = fs.readFileSync(new URL(f, dir), 'utf8');
        const hasExecute = /export const options = \{[^}]*\bexecute:/s.test(text) || /\bexecute:\s*\{\s*type:\s*'boolean'\s*\}/.test(text);
        if (!hasExecute || !text.includes('withPage(')) continue;
        writers.push(f);
        assert.match(text, /\{\s*writes:\s*true\b[^}]*\}/, `${f} takes --execute and uses withPage but does not declare { writes: true } (a registered write also names its write and app)`);
        assert.match(text, /require(Page|Write)Transport\(/, `${f} must decide the transport (refuse --transport http, or open it through the registry's gate) before it announces a write`);
    }
    assert.deepEqual(writers.sort(), ['campaign-batch-edit.mjs', 'campaign-batch-status.mjs', 'campaign-status.mjs', 'trial-create.mjs'], 'the known write commands (update this list when a write command is added)');
});
