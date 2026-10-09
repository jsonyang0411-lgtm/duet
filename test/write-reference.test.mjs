import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DyError, usageError } from '../src/errors.mjs';
import { readJson } from '../src/read.mjs';
import { buildRequest } from '../src/request.mjs';
import { SITES } from '../src/sites.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../src/transports.mjs';
import {
    AGREEMENT_HELP, AGREEMENT_OPTIONS, WRITE_HELP, WRITE_OPTIONS, finishWrite, identityAdvice, makeWriteTransport, mapLimit, parseIdList, readAgreement,
} from '../src/write-command.mjs';
import { runWritePlan, sendWrite, writeAttempts } from '../src/write-plan.mjs';
import { ACCOUNT_OPTIONS } from '../src/commands/qianchuan/common.mjs';
import { fakeFetch, run, sessionAt } from './http-helpers.mjs';

// A COMPLETE write command against a fake platform, through the real HTTP transport (token step, counting, identity precheck):
// the pattern a module's write command follows. The endpoints, the stock numbers and every id here are made up. `probe-write`
// sets the (fake) stock of one product, or of the products in a written agreement.
//
//   1. usage checks (options, ids, agreement)  — before anything is opened
//   2. makeWriteTransport                      — page unless --transport http is allowed; the identity precheck runs here when --expect-*
//   3. read each target's current state        — the command's own reads, a few at a time; these are what a preview shows
//   4. runWritePlan                            — compare-and-set, the ONE send, attribution, read-back, outcomes, restore
//   5. finishWrite                             — the result and the exit code
//
// This double passes `allowHttp: true` because a fake platform can only be reached through the HTTP transport (an injected fetch). A
// real write command leaves it off until its HTTP form has been verified against the platform: DY_TRANSPORT never applies to a write,
// and --transport http on a command that has not opted in is a usage error.
const readStock = async (t, site, id) => {
    const json = await readJson(t, site, buildRequest({ site, path: '/stock/probe/read', query: { id } }), { what: `stock of ${id}` });
    if (typeof json?.data?.stock !== 'number') throw new DyError('SCHEMA_MISMATCH', `stock of ${id}: the answer carries no stock`);
    return json.data.stock;
};

const writeBody = (accepted) => ({ items: accepted.map((p) => ({ id: p.id, stock: Number(p.desired) })) });

function probeWriteCommand({ allowHttp }) {
    return {
        options: { id: { type: 'string' }, to: { type: 'string' }, from: { type: 'string' }, ...AGREEMENT_OPTIONS, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, out: { type: 'string' } },
        help: `dy fxg probe-write — set the stock of products (test double of a write command)\n\n  --id <id> --to <n> [--from <n>]\n${AGREEMENT_HELP}${WRITE_HELP}${TRANSPORT_HELP}`,
        async run(opts, ctx) {
            const site = SITES.fxg;
            let targets;
            if (opts.agreement) {
                if (opts.id !== undefined || opts.to !== undefined) throw usageError('give --agreement or --id/--to, not both');
                targets = readAgreement(opts.agreement, { max: 20 });
            } else {
                if (opts.to === undefined) throw usageError('--to is required');
                targets = [{ id: parseIdList(opts.id, { name: 'id', max: 1 })[0], to: opts.to, from: opts.from ?? null }];
            }
            const t = await makeWriteTransport(site, opts, ctx, { allowHttp });
            try {
                identityAdvice(opts, ctx, t);
                const read = (id) => readStock(t, site, id);
                const currents = await mapLimit(targets, (target) => read(target.id));
                const plans = targets.map((target, i) => ({
                    id: target.id, current: String(currents[i]), desired: String(target.to), noChange: String(currents[i]) === String(target.to),
                    approvedCurrent: target.from === null ? undefined : String(target.from),
                    conflictCheck: () => read(target.id),
                }));
                const result = await runWritePlan({
                    execute: opts.execute, plans, idKind: 'id', endpointName: 'stock/probe/write', attempts: () => writeAttempts(t),
                    describeRequest: (accepted) => ({ method: 'POST', path: '/stock/probe/write', body: writeBody(accepted) }),
                    send: (accepted) => sendWrite(t, site, buildRequest({ site, path: '/stock/probe/write', method: 'POST', body: writeBody(accepted) })),
                    verify: async (asked) => new Map(await mapLimit(asked, async (p) => [p.id, await read(p.id)])),
                });
                return finishWrite({ site, command: 'probe-write', execute: opts.execute, run: result, ctx });
            } finally {
                t.close();
            }
        },
    };
}
const probeWrite = probeWriteCommand({ allowHttp: true });
const probeWriteNoHttp = probeWriteCommand({ allowHttp: false });

const A = '1000000000000000001';
const B = '1000000000000000002';
const SHOP = '9100000000000001';
const commands = { fxg: { 'probe-write': probeWrite, 'probe-write-page': probeWriteNoHttp } };

/**
 * The fake platform. `state.stock` is what it holds; `state.write` decides what a write does:
 *   'ok'      applies it and answers a per-target success list        'clean'    applies it, answers success with no list at all
 *   'partial' fails the FIRST item by name (data.errorDetails), applies the rest and lists them
 *   'unnamed' applies it, answers errorCount 1 with an error that names nobody
 *   'refuse'  answers a business refusal, applies nothing              'lost'     applies it, then the connection drops
 *   'empty'   applies it, answers an empty 200                          'wall'     answers 429
 *   'ignored' answers ok but does not apply it                          'token-login' answers the anti-forgery token request
 *                                                                       with a redirect to a login page
 * A batch answer keeps its per-target fields INSIDE `data`, beside the business `code` — the way the real endpoints answer.
 */
function platform(state) {
    const seen = [];
    const fetch = fakeFetch(({ url, init }) => {
        seen.push(`${init.method} ${url.pathname}`);
        if (url.pathname === '/shopuser/cb/price/shopInfo') return { code: 0, msg: '', data: { shopId: state.shop ?? SHOP } };
        if (url.pathname === '/stock/probe/read') return { code: 0, msg: '', data: { stock: state.stock[url.searchParams.get('id')] } };
        if (url.pathname === '/getSecsdkCsrfToken') {
            if (state.write === 'token-login') return new Response(null, { status: 302, headers: { location: 'https://fxg-sso.jinritemai.com/login' } });
            return new Response(null, { status: 204, headers: { 'x-ware-csrf-token': '0,FAKE-TOKEN,86400' } });
        }
        if (url.pathname === '/stock/probe/write') {
            const items = JSON.parse(init.body).items;
            state.bodies.push(items);
            if (state.write === 'wall') return new Response('{}', { status: 429 });
            if (state.write === 'refuse') return { code: 40001, msg: `库存不足 ${state.shop ?? SHOP}` };
            const failed = state.write === 'partial' ? items.slice(0, 1) : [];
            if (state.write !== 'ignored') for (const it of items) if (!failed.includes(it)) state.stock[it.id] = it.stock;
            if (state.write === 'lost') throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } });
            if (state.write === 'empty') return new Response('', { status: 200, headers: { 'content-type': 'application/json' } });
            if (state.write === 'clean') return { code: 0, msg: '', data: {} };
            if (state.write === 'unnamed') return { code: 0, msg: '', data: { errorCount: 1, errorDetails: [{ msg: 'system busy' }] } };
            if (state.write === 'partial') {
                return { code: 0, msg: '', data: { list: items.filter((it) => !failed.includes(it)).map((it) => ({ id: it.id })), errorCount: failed.length, errorDetails: failed.map((it) => ({ id: it.id, msg: 'no stock left' })) } };
            }
            return { code: 0, msg: '', data: { list: items.map((it) => ({ id: it.id })), errorCount: 0, errorDetails: [] } };
        }
        return { code: 999, msg: `unexpected ${url.pathname}` };
    });
    return { fetch, seen };
}
const fresh = (write = 'ok', extra = {}) => ({ stock: { [A]: 10, [B]: 5 }, write, bodies: [], ...extra });
const go = async (argv, state, { env = {} } = {}) => {
    const p = platform(state);
    const r = await run(['fxg', 'probe-write', '--transport', 'http', '--session-file', sessionAt(['fxg']), ...argv], { fetch: p.fetch, env, extra: { commands } });
    return { ...r, seen: p.seen };
};
const item = (r, id = A) => r.json().items.find((it) => it.targetId === id);
const noSecrets = (r) => assert.doesNotMatch(r.out + r.err, new RegExp(`${SHOP}|FAKE-TOKEN|FAKE-SESSION`));

test('a preview reads each target and writes nothing: no token request, no write, exit 0, the current and requested values side by side', async () => {
    const state = fresh();
    const r = await go(['--id', A, '--to', '25'], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, ['GET /stock/probe/read']);
    assert.equal(state.stock[A], 10);
    const res = r.json();
    assert.equal(res.executed, false);
    assert.equal(res.overall, 'PREVIEW_ONLY');
    assert.equal(res.platformWrites, 0);
    assert.deepEqual([item(r).currentValue, item(r).desiredValue, item(r).outcome], ['10', '25', 'PREVIEW']);
    assert.match(res.note, /nothing was written; add --execute/);
    assert.doesNotMatch(r.err, /no identity check was requested/, 'a preview says nothing about identity');
});

test('a real write: identity first, the current state, the conflict re-read, the token, ONE write, the read-back — VERIFIED_SUCCESS, with what it was before', async () => {
    const state = fresh();
    const r = await go(['--id', A, '--to', '25', '--from', '10', '--execute', '--expect-shop-id', SHOP], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, [
        'GET /shopuser/cb/price/shopInfo', 'GET /stock/probe/read', 'GET /stock/probe/read', 'HEAD /getSecsdkCsrfToken', 'POST /stock/probe/write', 'GET /stock/probe/read',
    ]);
    assert.equal(state.stock[A], 25);
    assert.equal(state.bodies.length, 1);
    const res = r.json();
    assert.equal(res.overall, 'VERIFIED');
    assert.equal(res.platformWrites, 1);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r).observedValue, 25);
    assert.deepEqual(res.restore, [{ targetId: A, to: '10', from: '25' }], 'the way back: write 10 with 25 as the approved current value');
    assert.equal(res.transport.identity.verdict, 'MATCH');
    assert.equal(res.transport.platformRequests, 6);
    assert.equal(res.transport.csrfHandshakes, 1);
    assert.doesNotMatch(r.err, /no identity check was requested/);
    noSecrets(r);
});

test('another login: exit 79 and NOTHING else is sent — not the read, not the write', async () => {
    const state = fresh('ok', { shop: '9100000000000002' });
    const r = await go(['--id', A, '--to', '25', '--execute', '--expect-shop-id', SHOP], state);
    assert.equal(r.code, 79);
    assert.deepEqual(r.seen, ['GET /shopuser/cb/price/shopInfo']);
    assert.equal(state.stock[A], 10);
    assert.equal(state.bodies.length, 0);
});

test('without --expect-* a real write says so once, and still goes out (the tool adds no gate)', async () => {
    const r = await go(['--id', A, '--to', '25', '--execute'], fresh());
    assert.equal(r.code, 0, r.err);
    assert.match(r.err, /no identity check was requested for this write/);
    assert.equal(r.json().transport.identity.verdict, 'NOT_CHECKED');
});

test('the approved current value no longer holds: STATE_CONFLICT, and neither the token nor the write is sent', async () => {
    const state = fresh();
    const r = await go(['--id', A, '--to', '25', '--from', '9', '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'STATE_CONFLICT');
    assert.match(item(r).detail, /approved baseline was 9, but this target currently reads 10/);
    assert.deepEqual(r.seen, ['GET /stock/probe/read']);
    assert.equal(state.bodies.length, 0);
    assert.equal(r.json().overall, 'REFUSED');
});

test('a preview with a drifted --from shows STATE_CONFLICT (a run would refuse it), says so on stderr and still exits 0 — nothing is written or asked beyond the read', async () => {
    const state = fresh();
    const r = await go(['--id', A, '--to', '25', '--from', '9'], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, ['GET /stock/probe/read']);
    assert.equal(item(r).outcome, 'STATE_CONFLICT');
    assert.match(item(r).detail, /approved baseline was 9, but this target currently reads 10; a run with --execute would not send it/);
    assert.match(r.err, /\[PREVIEW\] 1 target\(s\) would be refused by a run with --execute/);
    assert.equal(r.json().executed, false);
    assert.equal(r.json().request, undefined, 'nothing would be sent, so there is no request to show');
    assert.equal(state.bodies.length, 0);
    // with a baseline that holds, the same preview is clean and shows what would be sent
    const ok = await go(['--id', A, '--to', '25', '--from', '10'], fresh());
    assert.equal(ok.code, 0);
    assert.equal(item(ok).outcome, 'PREVIEW');
    assert.doesNotMatch(ok.err, /PREVIEW\]/);
    assert.equal(ok.json().request.body.items[0].stock, 25);
});

test('the platform refuses: FAILED with its own words (an account id it repeats is masked), the read-back confirms nothing moved, ONE write, exit 1', async () => {
    const state = fresh('refuse');
    const r = await go(['--id', A, '--to', '25', '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'FAILED');
    assert.match(item(r).detail, /the platform refused this write and said why: code 40001 — 库存不足 <digits>/);
    assert.match(item(r).detail, /A later read confirms the value did not change/);
    assert.equal(r.seen.filter((s) => s.startsWith('POST')).length, 1, 'never retried');
    assert.deepEqual(r.json().restore, []);
    noSecrets(r);
});

test('the answer is lost after the platform applied the write: INDETERMINATE → read back → OBSERVED_DESIRED_STATE, never a success, never re-sent', async () => {
    const state = fresh('lost');
    const r = await go(['--id', A, '--to', '25', '--execute'], state);
    assert.equal(state.stock[A], 25, 'the fake platform did apply it');
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(r.err, /OUTCOME_UNKNOWN/);
    assert.equal(r.seen.filter((s) => s.startsWith('POST')).length, 1);
    assert.equal(r.json().platformWrites, 1);
    assert.deepEqual(r.json().restore, [{ targetId: A, to: '10', from: '25' }]);
});

test('an empty 200 is not an answer: INDETERMINATE, and what the read-back shows decides nothing more than "observed"', async () => {
    const applied = await go(['--id', A, '--to', '25', '--execute'], fresh('empty'));
    assert.equal(item(applied).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(item(applied).detail, /the answer is not JSON \(HTTP 200, 0 bytes\)/);
    assert.equal(applied.code, 1);
    // (An empty answer while the platform did NOT apply the write stays INDETERMINATE — the unit tests cover that miss.)
});

test('the platform accepts and does not apply: ACCEPTED_UNVERIFIED (the read-back still shows the old value), exit 1', async () => {
    const r = await go(['--id', A, '--to', '25', '--execute'], fresh('ignored'));
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(r).detail, /a later read still shows the previous value/);
});

test('a wall in the write\'s answer: INDETERMINATE, no read-back, exit 76, and the run says the write was sent', async () => {
    const r = await go(['--id', A, '--to', '25', '--execute'], fresh('wall'));
    assert.equal(r.code, 76);
    assert.equal(item(r).outcome, 'INDETERMINATE');
    assert.equal(r.json().stop.kind, 'wall');
    assert.equal(r.json().stop.requestSent, true);
    assert.match(r.err, /RISK_CONTROL.*The write was sent/);
    assert.equal(r.seen.at(-1), 'POST /stock/probe/write', 'nothing was read after the wall');
});

test('the anti-forgery token step ends at a login page: the write was NOT sent (FAILED, notSent), exit 77', async () => {
    const state = fresh('token-login');
    const r = await go(['--id', A, '--to', '25', '--execute'], state);
    assert.equal(r.code, 77);
    assert.equal(item(r).outcome, 'FAILED');
    assert.equal(item(r).notSent, true);
    assert.equal(r.json().platformWrites, 0);
    assert.equal(state.bodies.length, 0);
    assert.equal(r.json().stop.requestSent, false);
    assert.doesNotMatch(r.seen.join(), /POST/);
});

test('a written agreement: several targets, each with its own approved value; the one that drifted is refused, the other is written', async () => {
    const agreement = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dy-agreement-')), 'a.json');
    fs.writeFileSync(agreement, JSON.stringify({ targets: [{ id: A, to: 25, from: 10 }, { id: B, to: 9, from: 4 }] }));
    const state = fresh();
    const r = await go(['--agreement', agreement, '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(item(r, A).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r, B).outcome, 'STATE_CONFLICT');
    assert.equal(r.json().overall, 'PARTIAL');
    assert.deepEqual(state.bodies, [[{ id: A, stock: 25 }]], 'only the agreed, still-matching target was in the request');
    assert.equal(state.stock[B], 5, 'the drifted one is untouched');
});

const agree = (targets) => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dy-agreement-')), 'a.json');
    fs.writeFileSync(file, JSON.stringify({ targets }));
    return file;
};

test('the platform fails one target BY NAME inside data.errorDetails and applies the other: that one is FAILED with its words, the other VERIFIED — PARTIAL, exit 1', async () => {
    const state = fresh('partial');
    const r = await go(['--agreement', agree([{ id: A, to: 25 }, { id: B, to: 9 }]), '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(state.stock[A], 10, 'the fake platform did not apply the one it failed');
    assert.equal(state.stock[B], 9);
    assert.equal(item(r, A).outcome, 'FAILED');
    assert.match(item(r, A).detail, /^no stock left/);
    assert.doesNotMatch(item(r, A).detail, /reported no error/, 'the platform DID report an error for this target');
    assert.equal(item(r, B).outcome, 'VERIFIED_SUCCESS');
    assert.equal(r.json().overall, 'PARTIAL');
    assert.equal(r.seen.filter((s) => s.startsWith('POST')).length, 1);
    assert.deepEqual(r.json().restore, [{ targetId: B, to: '5', from: '9' }], 'only the target that may have changed keeps its way back');
});

test('the platform reports an error it names nobody for while both targets read back as requested: nobody is a success — UNCERTAIN, exit 1, the platform\'s words in a note', async () => {
    const state = fresh('unnamed');
    const r = await go(['--agreement', agree([{ id: A, to: 25 }, { id: B, to: 9 }]), '--execute'], state);
    assert.equal(state.stock[A], 25);
    assert.equal(state.stock[B], 9);
    assert.equal(r.code, 1);
    assert.deepEqual(r.json().items.map((it) => it.outcome), ['OBSERVED_DESIRED_STATE', 'OBSERVED_DESIRED_STATE']);
    assert.equal(r.json().overall, 'UNCERTAIN');
    assert.match(item(r, A).detail, /did not attribute to any target/);
    assert.match(r.err, /system busy/);
});

test('a clean answer with no per-target list is only acceptance: the read-back is what makes it VERIFIED_SUCCESS', async () => {
    const r = await go(['--id', A, '--to', '25', '--execute'], fresh('clean'));
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.equal(r.json().platformWrites, 1);
});

test('the request ledger tells the write from the reads: the token request is "csrf-handshake", the write is "write", everything else "request"', async () => {
    const log = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dy-ledger-')), 'requests.jsonl');
    const r = await go(['--id', A, '--to', '25', '--from', '10', '--execute', '--expect-shop-id', SHOP], fresh(), { env: { DY_REQUEST_LOG: log } });
    assert.equal(r.code, 0, r.err);
    const lines = fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((l) => !l.event);
    assert.deepEqual(lines.map((l) => [l.method, new URL(l.path).pathname, l.purpose]), [
        ['GET', '/shopuser/cb/price/shopInfo', 'identity-precheck'], ['GET', '/stock/probe/read', 'request'], ['GET', '/stock/probe/read', 'request'],
        ['HEAD', '/getSecsdkCsrfToken', 'csrf-handshake'], ['POST', '/stock/probe/write', 'write'], ['GET', '/stock/probe/read', 'request'],
    ]);
    assert.equal(lines.filter((l) => l.purpose === 'write').length, r.json().platformWrites, 'the run\'s write count is the ledger\'s');
});

test('DY_TRANSPORT never turns a write into an HTTP write: without --transport the write goes over the page transport, whatever the shell exports', async () => {
    const state = fresh();
    const p = platform(state);
    const env = { DY_TRANSPORT: 'http', DY_SESSION_FILE: sessionAt(['fxg']) };
    // The debugging endpoint is a closed port: a page write cannot reach a browser, so it fails there — and never through the fake fetch.
    const r = await run(['fxg', 'probe-write', '--id', A, '--to', '25', '--execute'], { fetch: p.fetch, env, extra: { commands } });
    assert.equal(r.code, 1);
    assert.match(r.err, /CDP_UNREACHABLE/);
    assert.equal(p.seen.length, 0, 'no request went through the HTTP transport');
    assert.equal(state.bodies.length, 0);
    // What the variable does for a read command is not what it does for a write: the same environment, --transport on the line, works.
    const explicit = await go(['--id', A, '--to', '25', '--execute'], fresh(), { env });
    assert.equal(explicit.code, 0, explicit.err);
});

test('--transport http on a write command that has not opted in is a usage error before any request; --transport page is the default the command was written for', async () => {
    const state = fresh();
    const p = platform(state);
    const r = await run(['fxg', 'probe-write-page', '--id', A, '--to', '25', '--execute', '--transport', 'http', '--session-file', sessionAt(['fxg'])], { fetch: p.fetch, extra: { commands } });
    assert.equal(r.code, 2);
    assert.match(r.err, /--transport http is not available for this write command/);
    assert.equal(p.seen.length, 0);
    assert.equal(state.bodies.length, 0);
});

test('the way back: a run\'s restore, written as an agreement, is accepted and executed by the same command — the write goes back, from the value it wrote', async () => {
    const state = fresh();
    const first = await go(['--id', A, '--to', '25', '--from', '10', '--execute'], state);
    assert.equal(first.code, 0, first.err);
    assert.equal(state.stock[A], 25);
    const back = agree(first.json().restore.map((r) => ({ id: r.targetId, to: r.to, from: r.from })));
    const undone = await go(['--agreement', back, '--execute'], state);
    assert.equal(undone.code, 0, undone.err);
    assert.equal(state.stock[A], 10, 'restored');
    assert.equal(item(undone).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(undone.json().restore, [{ targetId: A, to: '25', from: '10' }], 'and that write can be undone the same way');
    // The agreement guards the way back like any other: if the stock moved meanwhile, it does not overwrite it.
    state.stock[A] = 40;
    const stale = await go(['--agreement', back, '--execute'], state);
    assert.equal(stale.code, 1);
    assert.equal(item(stale).outcome, 'STATE_CONFLICT');
    assert.equal(state.stock[A], 40);
});

test('the result carries the platform\'s unattributed words and the request: a preview shows what would be sent, a run what was sent — masked, no headers or cookies', async () => {
    const preview = await go(['--id', A, '--to', '25'], fresh());
    assert.deepEqual(preview.json().request, { method: 'POST', path: '/stock/probe/write', body: { items: [{ id: A, stock: 25 }] } });
    assert.match(preview.json().note, /request: what a run with --execute would send/);
    assert.doesNotMatch(preview.out, /FAKE-SESSION|FAKE-CSRF|sessionid|csrf_session_id/, 'no cookie or token value, no header, in the result');
    assert.equal(preview.json().request.headers, undefined);
    const noop = await go(['--id', A, '--to', '10'], fresh());
    assert.equal(noop.json().request, undefined, 'nothing would be sent');
    const state = fresh('unnamed');
    const r = await go(['--agreement', agree([{ id: A, to: 25 }, { id: B, to: 9 }]), '--execute'], state);
    const res = r.json();
    assert.match(res.notes.join(), /system busy/, 'the words are in the result, not only on stderr');
    assert.deepEqual(res.request.body.items.map((i) => i.id), [A, B]);
    assert.match(res.note, /request: what was sent/);
    const refused = await go(['--id', A, '--to', '25', '--execute'], fresh('token-login'));
    assert.match(refused.json().note, /request: what was prepared; it was NOT sent/);
});

test('identity advice looks at the check that ran: none when it matched, one line when no check was asked for or none ran', async () => {
    const matched = await go(['--id', A, '--to', '25', '--execute', '--expect-shop-id', SHOP], fresh());
    assert.doesNotMatch(matched.err, /no identity check/);
    const unchecked = await go(['--id', A, '--to', '25', '--execute'], fresh());
    assert.match(unchecked.err, /no identity check was requested for this write/);
    // An expectation the site cannot check (taken from the environment, left out with a note): the write goes out unchecked and the advice says so.
    const left = await go(['--id', A, '--to', '25', '--execute'], fresh(), { env: { DY_EXPECT_USER_ID: '9200000000000001' } });
    assert.match(left.err, /DY_EXPECT_USER_ID is set but fxg cannot check it/);
    assert.match(left.err, /an identity expectation was given, but no identity check of it ran for this write/);
    assert.equal(left.json().transport.identity.verdict, 'NOT_CHECKED');
});

test('the reads before a write are made a few at a time, not all at once: twelve targets, at most four requests in flight', async () => {
    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const ids = Array.from({ length: 12 }, (_, i) => String(2000000000000000001n + BigInt(i)));
    const state = { stock: Object.fromEntries(ids.map((id) => [id, 10])), write: 'ok', bodies: [] };
    const p = platform(state);
    let inFlight = 0;
    let peak = 0;
    const fetch = async (url, init) => {
        inFlight += 1;
        peak = Math.max(peak, inFlight);
        await sleep(4);
        try { return await p.fetch(url, init); } finally { inFlight -= 1; }
    };
    const r = await run(['fxg', 'probe-write', '--transport', 'http', '--session-file', sessionAt(['fxg']), '--agreement', agree(ids.map((id) => ({ id, to: 25 })))], { fetch, extra: { commands } });
    assert.equal(r.code, 0, r.err);
    assert.equal(r.json().items.length, 12);
    assert.ok(peak >= 2 && peak <= 4, `reads overlapped, but never more than four at a time (peak ${peak})`);
});

// A 千川 write command double: the identity check is asked for one advertiser account (the session's), and the write must act as that
// account and no other — wherever its request names one.
const QC_AAVID = '7000000000000000001';
const QC_OTHER = '7000000000000000002';
const QC_TARGET = '1000000000000000009';
const QC_REQUESTS = {
    'query = checked': () => buildRequest({ site: SITES.qianchuan, path: '/ad/api/x/write', method: 'POST', query: { aavid: QC_AAVID }, body: { ids: [QC_TARGET] } }),
    'body only = checked': () => buildRequest({ site: SITES.qianchuan, path: '/ad/api/x/write', method: 'POST', body: { aavid: QC_AAVID, ids: [QC_TARGET] } }),
    'query = checked, body = other': () => buildRequest({ site: SITES.qianchuan, path: '/ad/api/x/write', method: 'POST', query: { aavid: QC_AAVID }, body: { aavid: QC_OTHER, ids: [QC_TARGET] } }),
    'query repeated: checked and other': () => ({ ...buildRequest({ site: SITES.qianchuan, path: '/ad/api/x/write', method: 'POST', body: { ids: [QC_TARGET] } }), url: `${SITES.qianchuan.origin}/ad/api/x/write?aavid=${QC_AAVID}&aavid=${QC_OTHER}` }),
    'no aavid anywhere': () => buildRequest({ site: SITES.qianchuan, path: '/ad/api/x/write', method: 'POST', body: { ids: [QC_TARGET] } }),
};
const probeAccount = {
    options: { scenario: { type: 'string' }, ...ACCOUNT_OPTIONS, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, out: { type: 'string' } },
    help: 'x',
    async run(opts, ctx) {
        const site = SITES.qianchuan;
        const t = await makeWriteTransport(site, opts, ctx, { allowHttp: true });
        try {
            const result = await runWritePlan({
                execute: opts.execute, plans: [{ id: QC_TARGET, current: '10', desired: '20' }], attempts: () => writeAttempts(t),
                send: () => sendWrite(t, site, QC_REQUESTS[opts.scenario]()),
                // the read-back asks the platform (this double only cares that it did), as a command's does
                verify: async (asked) => { await t.request(buildRequest({ site, path: '/ad/api/x/read', query: { aavid: QC_AAVID } })); return new Map(asked.map((p) => [p.id, '20'])); },
            });
            return finishWrite({ site, command: 'probe-account', execute: opts.execute, run: result, ctx });
        } finally {
            t.close();
        }
    },
};

test('千川: the write must act as the account the identity check asked about, wherever its request names one — checked in the query or the body it goes; another, a repeated or no account, it is refused before the request is made', async () => {
    const outcomes = {};
    for (const scenario of Object.keys(QC_REQUESTS)) {
        const writes = [];
        const fetch = fakeFetch(({ url, init }) => {
            if (url.pathname === '/ad/api/v1/account/user/info') {
                return { status_code: 0, message: '', data: { shopInfo: { shopId: SHOP }, accountInfo: { advId: url.searchParams.get('aavid') }, userInfo: { userId: '8100000000000001' } } };
            }
            if (url.pathname === '/getSecsdkCsrfToken') return new Response(null, { status: 204 });
            if (url.pathname === '/ad/api/x/write') { writes.push(init.body); return { code: 0, msg: '', data: {} }; }
            return { code: 999, msg: url.pathname };
        });
        const argv = ['qianchuan', 'probe-account', '--scenario', scenario, '--transport', 'http', '--session-file', sessionAt(['qianchuan'], { qianchuan: { aavid: QC_AAVID, gfversion: null } }), '--expect-shop-id', SHOP, '--execute'];
        const r = await run(argv, { fetch, extra: { commands: { qianchuan: { 'probe-account': probeAccount } } } });
        outcomes[scenario] = { writes: writes.length, exit: r.code, item: r.json().items[0] };
    }
    for (const scenario of ['query = checked', 'body only = checked']) {
        assert.equal(outcomes[scenario].writes, 1, scenario);
        assert.equal(outcomes[scenario].exit, 0, scenario);
        assert.equal(outcomes[scenario].item.outcome, 'VERIFIED_SUCCESS', scenario);
    }
    for (const scenario of ['query = checked, body = other', 'query repeated: checked and other', 'no aavid anywhere']) {
        assert.equal(outcomes[scenario].writes, 0, `${scenario}: the platform never received it`);
        assert.equal(outcomes[scenario].exit, 1, scenario);
        assert.equal(outcomes[scenario].item.outcome, 'FAILED', scenario);
        assert.equal(outcomes[scenario].item.notSent, true, scenario);
        assert.doesNotMatch(outcomes[scenario].item.detail, new RegExp(`${QC_AAVID}|${QC_OTHER}`), scenario);
    }
});

test('usage errors come before anything is opened or sent', async () => {
    for (const argv of [['--id', 'abc', '--to', '1'], ['--to', '1'], ['--id', A], ['--id', A, '--to', '1', '--agreement', '/nonexistent.json'], ['--agreement', '/nonexistent.json'],
        // the result of a real write must be printable: a --out that cannot be written is refused before anything is read or sent
        ['--id', A, '--to', '25', '--execute', '--out', '/nonexistent-dir-for-the-result/x/result.json']]) {
        const state = fresh();
        const r = await go(argv, state);
        assert.equal(r.code, 2, argv.join(' '));
        assert.deepEqual(r.seen, [], argv.join(' '));
    }
});
