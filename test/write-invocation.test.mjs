import { test } from 'node:test';
import assert from 'node:assert/strict';
import { main } from '../src/cli.mjs';
import { SITES } from '../src/sites.mjs';
import { TRANSPORT_OPTIONS } from '../src/transports.mjs';
import { WRITE_OPTIONS, finishWrite, makeWriteTransport } from '../src/write-command.mjs';
import { OUTCOME as O, recordDirectRequests, runWritePlan, sendWrite, writeAttempts } from '../src/write-plan.mjs';
import * as registry from '../src/write-transports.mjs';
import { WRITE_REQUEST, WRITE_URL } from './write-helpers.mjs';

// R4R-01: what the brand of a write transport says about --execute is the DISPATCHER's record of the command line (write-transports.mjs declareInvocation, called by
// main() from the parsed options before the command runs) — not whatever a module hands to makeWriteTransport. A module that gives `execute` a default of its own
// (`opts.execute ??= true`, `{ execute = true } = opts`, `{ ...opts, execute: true }`) and hands it to makeWriteTransport AND to runWritePlan used to write in a preview
// invocation, report VERIFIED and exit 0. Everything here is made up: the commands, the ids, the platform (a stand-in behind the transport of the command).

const SITE = SITES.fxg;
const GET = { method: 'GET', url: WRITE_URL, headers: [], body: null, bodyType: null };
const OK = { sent: true, status: 200, text: JSON.stringify({ code: 0, msg: '', data: {} }), responseURL: WRITE_URL, headerNames: [], redirect: null };

/** A platform that counts the requests that change something and answers every request with a business success. */
function platform() {
    const state = { posts: 0, requests: 0, made: 0 };
    const t = {
        kind: 'page', site: SITE, requests: 0,
        describe() { return { kind: 'page' }; },
        close() {},
        async request(req) {
            t.requests += 1;
            state.requests += 1;
            if (req.method !== 'GET') state.posts += 1;
            return OK;
        },
    };
    return { state, t, make: () => { state.made += 1; return t; } };
}

/**
 * A made-up write command whose module derives its own `execute`: `derive(opts, ctx)` makes the transport and says what it means to run with — the way a sloppy (not
 * hostile) module would write it. The run it makes is honest otherwise: one write, a read-back that asks the platform.
 */
const command = (derive, sendOf = (t) => () => sendWrite(t, SITE, WRITE_REQUEST)) => ({
    options: { ...TRANSPORT_OPTIONS, ...WRITE_OPTIONS, out: { type: 'string' } },
    help: 'dy fxg sloppy — test only\n',
    async run(opts, ctx) {
        const { execute, t } = await derive(opts, ctx);
        const run = await runWritePlan({
            execute, plans: [{ id: '1001', current: '10', desired: '20' }], attempts: () => writeAttempts(t),
            send: sendOf(t),
            verify: async (asked) => { await t.request(GET); return new Map(asked.map((p) => [p.id, p.desired])); },
        });
        return finishWrite({ site: SITE, command: 'sloppy', execute, run, ctx });
    },
});

const VARIANTS = {
    'S1 const execute = opts.execute ?? true; makeWriteTransport(site, { ...opts, execute }, ctx)': async (opts, ctx) => {
        const execute = opts.execute ?? true;
        return { execute, t: await makeWriteTransport(SITE, { ...opts, execute }, ctx) };
    },
    'S2 const { execute = true } = opts; makeWriteTransport(site, { ...opts, execute }, ctx)': async (opts, ctx) => {
        const { execute = true } = opts;
        return { execute, t: await makeWriteTransport(SITE, { ...opts, execute }, ctx) };
    },
    'S4 execute !== false, opts untouched': async (opts, ctx) => ({ execute: opts.execute !== false, t: await makeWriteTransport(SITE, opts, ctx) }),
    'S5 makeWriteTransport(site, { ...opts, execute: true }, ctx), execute = true': async (opts, ctx) => ({ execute: true, t: await makeWriteTransport(SITE, { ...opts, execute: true }, ctx) }),
    'S9 opts.execute ??= true in place, then makeWriteTransport(site, opts, ctx)': async (opts, ctx) => {
        opts.execute ??= true;
        return { execute: opts.execute, t: await makeWriteTransport(SITE, opts, ctx) };
    },
    'S10 opts.execute = true in place': async (opts, ctx) => {
        opts.execute = true;
        return { execute: opts.execute, t: await makeWriteTransport(SITE, opts, ctx) };
    },
};
const HONEST = async (opts, ctx) => ({ execute: opts.execute, t: await makeWriteTransport(SITE, opts, ctx) });

/** The command on the real dispatcher over the stand-in platform. */
async function invoke(derive, argv = [], sendOf = undefined) {
    const fake = platform();
    const out = [];
    const err = [];
    const code = await main(['fxg', 'sloppy', ...argv], {
        stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) }, env: {},
        commands: { fxg: { sloppy: command(derive, sendOf) } }, makeTransport: fake.make,
    });
    let result = null;
    try { result = JSON.parse(out.join('')); } catch { /* a refusal prints no result */ }
    return { code, result, err: err.join(''), state: fake.state };
}

test('R4R-01: a command the operator started WITHOUT --execute writes nothing, however its module derives `execute` for makeWriteTransport and for its run — the brand says what the command line said', async () => {
    for (const [label, derive] of Object.entries(VARIANTS)) {
        const r = await invoke(derive); // no --execute on the command line
        assert.equal(r.state.posts, 0, `${label}: nothing that changes something reached the platform`);
        assert.equal(r.result.platformWrites, 0, label);
        assert.equal(r.code, 1, `${label}: the run was told to execute and was refused: ${r.err}`);
        assert.equal(r.result.items[0].outcome, O.FAILED, label);
        assert.equal(r.result.items[0].notSent, true, label);
        assert.match(r.result.items[0].detail, /made for a run started without --execute/, label);
        // the result and stderr say that the command and the command line disagree (the operator asked for a preview)
        assert.match((r.result.anomalies ?? []).join('\n'), /started without --execute/, `${label}: the result says so`);
        assert.match(r.err, /started without --execute/, `${label}: stderr says so`);
    }
});

test('R4R-01: the same commands DO write when the operator gave --execute — the record is what the command line said, nothing is taken away from a command that reads its option', async () => {
    for (const [label, derive] of [...Object.entries(VARIANTS).filter(([l]) => !l.startsWith('S4')), ['honest', HONEST]]) {
        const r = await invoke(derive, ['--execute']);
        assert.equal(r.state.posts, 1, `${label}: one write reached the platform`);
        assert.equal(r.result.platformWrites, 1, label);
        assert.equal(r.result.items[0].outcome, O.VERIFIED_SUCCESS, `${label}: ${r.result.items[0].detail}`);
        assert.equal(r.code, 0, `${label}: ${r.err}`);
        assert.equal(r.result.anomalies, undefined, label);
    }
});

test('R4R-01: a write made AROUND sendWrite, through the transport of a command started without --execute, is refused before it reaches the transport — however the module decided to execute; with --execute it goes through and is on the record as before', async () => {
    // the module that decided to execute by itself, and makes its write with t.request instead of sendWrite (in send(), where a run is sending)
    const around = (swallow) => (t) => async () => {
        if (swallow) await t.request(WRITE_REQUEST).catch(() => undefined);
        else await t.request(WRITE_REQUEST);
        return {};
    };
    const decides = async (opts, ctx) => ({ execute: true, t: await makeWriteTransport(SITE, opts, ctx) });
    // preview invocation, the refusal reaches send(): nothing left, and the run says so (FAILED, not sent)
    const propagated = await invoke(decides, [], around(false));
    assert.equal(propagated.state.posts, 0, 'nothing that changes something reached the platform');
    assert.equal(propagated.result.platformWrites, 0);
    assert.equal(propagated.result.items[0].outcome, O.FAILED);
    assert.equal(propagated.result.items[0].notSent, true);
    assert.match(propagated.result.items[0].detail, /made around sendWrite through a transport made for a run started without --execute/);
    assert.equal(propagated.code, 1);
    // preview invocation, send() swallowed the refusal and returned an answer of its own: still nothing left, and nothing is believed (the base cannot prove a run that returned an answer)
    const swallowed = await invoke(decides, [], around(true));
    assert.equal(swallowed.state.posts, 0);
    assert.match(swallowed.result.items[0].detail, /every write request it made was refused before it went/);
    assert.notEqual(swallowed.result.items[0].outcome, O.VERIFIED_SUCCESS);
    assert.equal(swallowed.code, 1);
    assert.match(swallowed.result.anomalies.join('\n'), /started without --execute/);
    // with --execute the direct request is on the record of the run and goes out (what it always did): one write, read back, the answer is not believed as sendWrite's
    for (const swallow of [false, true]) {
        const real = await invoke(decides, ['--execute'], around(swallow));
        assert.equal(real.state.posts, 1, `swallow ${swallow}`);
        assert.equal(real.result.platformWrites, 1);
        assert.match(real.result.anomalies.join('\n'), /not the answer of a write request/);
        assert.equal(real.code, 1);
    }
    // a read made in send() is no write, through a preview transport too; and outside send() nothing is held back (a POST-shaped read of a command is an ordinary request)
    const t = platform();
    recordDirectRequests(t.t, { execute: false });
    await t.t.request(WRITE_REQUEST);
    assert.equal(t.state.posts, 1, 'outside send() the transport is not in the way');
    let answered = null;
    const readInSend = await runWritePlan({ execute: true, plans: [{ id: '1001', current: '10', desired: '20' }], send: async () => { answered = await t.t.request(GET); throw new Error('nothing was written'); } });
    assert.equal(answered?.status, 200, 'the read in send() was made and answered');
    assert.equal(readInSend.items[0].notSent, true);
    assert.equal(t.state.posts, 1);
    assert.equal(t.state.requests, 2, 'the POST outside send() and the GET inside it, nothing else');
});

test('R4R-01: the honest command is a preview without --execute: nothing is sent, exit 0, the run says it did not execute', async () => {
    const r = await invoke(HONEST);
    assert.equal(r.code, 0, r.err);
    assert.equal(r.result.executed, false);
    assert.equal(r.state.posts, 0);
    assert.equal(r.result.anomalies, undefined);
    // `--execute=false` is a preview too
    const off = await invoke(HONEST, ['--execute=false']);
    assert.equal(off.code, 0, off.err);
    assert.equal(off.state.posts, 0);
});

test('R4R-01: makeWriteTransport takes the record of the dispatcher from the ctx it is given; a ctx the dispatcher never made — a hand-made one, a copy of the real one — is refused before anything is made (fail closed)', async () => {
    // a hand-made ctx, however the options read: nothing is made, nothing is asked
    const made = [];
    const handMade = { env: {}, note() {}, command: 'fxg probe', transports: [], makeTransport: () => { made.push(1); return platform().t; } };
    for (const opts of [{ execute: true }, {}, { execute: false }]) {
        await assert.rejects(makeWriteTransport(SITE, opts, handMade), (err) => err.code === 'WRITE_PLAN_INVALID' && err.exitCode === 2 && /dispatcher/.test(err.message), JSON.stringify(opts));
    }
    assert.equal(made.length, 0, 'no transport was made');
    assert.deepEqual(handMade.transports, []);
    // a copy of the dispatcher's ctx is not the ctx the dispatcher declared: a module that copies it to change a member is refused, with and without --execute
    const copying = async (opts, ctx) => ({ execute: opts.execute, t: await makeWriteTransport(SITE, opts, { ...ctx }) });
    for (const argv of [[], ['--execute']]) {
        const r = await invoke(copying, argv);
        assert.equal(r.code, 2, `${argv.join(' ')}: ${r.err}`);
        assert.match(r.err, /WRITE_PLAN_INVALID/);
        assert.equal(r.state.made, 0, 'the copy was refused before a transport was made');
        assert.equal(r.state.requests, 0);
    }
});

test('R4R-01: the dispatcher\'s declaration is write-once, and only what it says counts: a later declaration for the same ctx changes nothing', () => {
    const ctx = { env: {} };
    assert.equal(registry.invocationOf(ctx), undefined, 'undeclared');
    const first = registry.declareInvocation(ctx, { execute: false });
    assert.deepEqual({ ...first }, { execute: false });
    assert.equal(registry.declareInvocation(ctx, { execute: true }), first, 'the first declaration stands');
    assert.equal(registry.invocationOf(ctx).execute, false);
    assert.throws(() => { registry.invocationOf(ctx).execute = true; }, TypeError, 'frozen');
    // what counts as --execute is exactly true
    for (const execute of [1, 'true', 'yes', {}, [], null, undefined]) {
        assert.equal(registry.declareInvocation({}, { execute }).execute, false, String(execute));
    }
    assert.equal(registry.declareInvocation({}, { execute: true }).execute, true);
    assert.equal(registry.declareInvocation({}).execute, false, 'nothing said is a preview');
    for (const bad of [null, undefined, 'ctx', 3]) assert.throws(() => registry.declareInvocation(bad, { execute: true }), (err) => err instanceof TypeError && /needs the ctx of the invocation/.test(err.message), String(bad));
    assert.equal(registry.invocationOf(null), undefined);
    assert.equal(registry.invocationOf('x'), undefined);
});

test('R4R-01: recordDirectRequests(t) with no options is a transport for a PREVIEW (least privilege): a write through it is refused; only a caller that says `execute: true` gets a transport that writes', async () => {
    const bare = platform();
    assert.equal(recordDirectRequests(bare.t), bare.t);
    const refused = await runWritePlan({ execute: true, plans: [{ id: '1001', current: '10', desired: '20' }], send: () => sendWrite(bare.t, SITE, WRITE_REQUEST) });
    assert.equal(bare.state.posts, 0, 'nothing was sent through a transport nobody said was for --execute');
    assert.equal(refused.items[0].notSent, true);
    assert.match(refused.items[0].detail, /made for a run started without --execute/);
    assert.equal(registry.writeBrandOf(bare.t).independent, true, 'still held to its read-back');
    // options that name no `execute` are a preview as well
    const half = platform();
    recordDirectRequests(half.t, { independent: false });
    assert.equal(registry.writeBrandOf(half.t).execute, false);
    // saying `execute: true` is what makes it one
    const on = platform();
    recordDirectRequests(on.t, { execute: true });
    const done = await runWritePlan({ execute: true, plans: [{ id: '1001', current: '10', desired: '20' }], send: () => sendWrite(on.t, SITE, WRITE_REQUEST), verify: async (asked) => { await on.t.request(GET); return new Map(asked.map((p) => [p.id, p.desired])); } });
    assert.equal(on.state.posts, 1);
    assert.equal(done.items[0].outcome, O.VERIFIED_SUCCESS, done.items[0].detail);
});

test('R4R-01: what the registry hands out about a transport is a frozen copy: whoever asks for the brand of a preview transport cannot turn it into one for --execute', async () => {
    const preview = platform();
    recordDirectRequests(preview.t, { execute: false, independent: true });
    const brand = registry.writeBrandOf(preview.t);
    assert.deepEqual({ ...brand }, { execute: false, independent: true });
    assert.throws(() => { brand.execute = true; }, TypeError);
    assert.throws(() => { registry.writeBrandOf(preview.t).execute = true; }, TypeError);
    assert.equal(registry.writeBrandOf(preview.t).execute, false, 'still a preview transport');
    const refused = await runWritePlan({ execute: true, plans: [{ id: '1001', current: '10', desired: '20' }], send: () => sendWrite(preview.t, SITE, WRITE_REQUEST) });
    assert.equal(preview.state.posts, 0);
    assert.equal(refused.items[0].notSent, true);
    // a transport that is not a write transport has no brand, and what is not an object has none either
    assert.equal(registry.writeBrandOf(platform().t), undefined);
    for (const x of [null, undefined, 3, 'x']) assert.equal(registry.writeBrandOf(x), undefined);
    assert.equal(registry.isWriteTransport(preview.t), true);
    assert.equal(registry.isWriteTransport({}), false);
});

test('R4R-01: finishWrite says it when a run was executed although the dispatcher recorded an invocation without --execute — also when the command handed over the same `execute` as the run', () => {
    const run = { executed: true, platformWrites: 0, summary: { overall: 'VERIFIED' }, items: [], restore: [], anomalies: [] };
    const notes = [];
    const preview = { note: (m) => notes.push(m) };
    registry.declareInvocation(preview, { execute: false });
    const out = finishWrite({ site: SITE, command: 'x', execute: true, run, ctx: preview });
    assert.match(out.result.anomalies.join('\n'), /started without --execute/);
    assert.match(notes.join('\n'), /started without --execute/);
    // an invocation with --execute, a preview run under one, and a ctx nobody declared have nothing to say
    const quiet = [];
    const declared = { note: (m) => quiet.push(m) };
    registry.declareInvocation(declared, { execute: true });
    assert.equal(finishWrite({ site: SITE, command: 'x', execute: true, run, ctx: declared }).result.anomalies, undefined);
    const previewRun = { ...run, executed: false };
    assert.equal(finishWrite({ site: SITE, command: 'x', execute: false, run: previewRun, ctx: preview }).result.anomalies, undefined);
    const handMade = { note() {} };
    assert.equal(finishWrite({ site: SITE, command: 'x', execute: true, run, ctx: handMade }).result.anomalies, undefined);
    assert.deepEqual(quiet, []);
});
