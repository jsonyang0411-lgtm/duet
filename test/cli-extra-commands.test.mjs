import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SITE_COMMANDS, main } from '../src/cli.mjs';
import { fakeFetch, run as runHttp, sessionAt } from './http-helpers.mjs';

// A command module that is not registered anywhere. Nothing here is a platform value.
const probe = {
    options: { echo: { type: 'string' } },
    help: 'dy fxg probe — test module\n',
    run: async (opts) => ({ result: { site: 'fxg', command: 'probe', echo: opts.echo ?? null }, exitCode: 0 }),
};

async function run(argv, commands) {
    const out = [];
    const err = [];
    const code = await main(argv, { stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) }, env: {}, commands });
    return { code, out: out.join(''), err: err.join('') };
}

test('io.commands runs an unregistered command through the real dispatch: options, help, JSON output', async () => {
    const r = await run(['fxg', 'probe', '--echo', 'x'], { fxg: { probe } });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(JSON.parse(r.out), { site: 'fxg', command: 'probe', echo: 'x' });
    const h = await run(['fxg', 'probe', '--help'], { fxg: { probe } });
    assert.equal(h.code, 0);
    assert.match(h.out, /test module/);
    const bad = await run(['fxg', 'probe', '--nope'], { fxg: { probe } });
    assert.equal(bad.code, 2);
    assert.match(bad.err, /unknown option --nope/);
});

test('io.commands adds to a site without dropping its registered commands; a new site works too', async () => {
    const u = await run(['fxg'], { fxg: { probe } });
    assert.match(u.out, /products/);
    assert.match(u.out, /probe/);
    const other = await run(['newsite', 'probe'], { newsite: { probe } });
    assert.equal(other.code, 0, other.err);
    const clash = await run(['fxg', 'nope'], { fxg: { probe } });
    assert.equal(clash.code, 2);
    assert.match(clash.err, /unknown command "fxg nope"/);
});

test('without io.commands nothing changes: an unregistered command is unknown, SITE_COMMANDS is not modified', async () => {
    const r = await run(['fxg', 'probe']);
    assert.equal(r.code, 2);
    assert.match(r.err, /unknown command "fxg probe"/);
    await run(['fxg', 'probe'], { fxg: { probe } });
    assert.equal('probe' in SITE_COMMANDS.fxg, false);
});

test('a WRITE\'s result that cannot be written to --out is printed on stdout instead, the reason goes to stderr, and the command\'s own exit code is kept — the platform has been changed and this JSON is what says how', async () => {
    const wrote = { options: { out: { type: 'string' } }, help: 'x', run: async () => ({ result: { site: 'fxg', command: 'write', executed: true, overall: 'UNCERTAIN' }, exitCode: 1, printIfOutFails: true }) };
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-cli-out-'));
    const bad = await run(['fxg', 'write', '--out', path.join(dir, 'missing', 'result.json')], { fxg: { write: wrote } });
    assert.equal(bad.code, 1, 'the command\'s own exit code, not [INTERNAL]');
    assert.deepEqual(JSON.parse(bad.out), { site: 'fxg', command: 'write', executed: true, overall: 'UNCERTAIN' });
    assert.match(bad.err, /note: could not write --out .*result\.json \(ENOENT\); the result is printed here instead/);
    assert.doesNotMatch(bad.err, /INTERNAL/);
    // a run that wrote and was verified keeps its 0 as well: the platform is as asked, and the result is on stdout
    const ok0 = { options: { out: { type: 'string' } }, help: 'x', run: async () => ({ result: { executed: true, overall: 'VERIFIED' }, exitCode: 0, printIfOutFails: true }) };
    const asDir = await run(['fxg', 'write', '--out', dir], { fxg: { write: ok0 } });
    assert.equal(asDir.code, 0);
    assert.deepEqual(JSON.parse(asDir.out), { executed: true, overall: 'VERIFIED' });
    assert.match(asDir.err, /could not write --out/);
    // a good --out writes the file and prints nothing on stdout
    const file = path.join(dir, 'result.json');
    const good = await run(['fxg', 'write', '--out', file], { fxg: { write: wrote } });
    assert.equal(good.code, 1);
    assert.equal(good.out, '');
    assert.match(good.err, /wrote /);
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).overall, 'UNCERTAIN');
    fs.rmSync(dir, { recursive: true, force: true });
});

test('a write\'s result never replaces a file that appeared meanwhile (F-11): the file is created, not overwritten — the result is printed on stdout instead and the old file is as it was; a read overwrites its --out as before', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-cli-wx-'));
    const file = path.join(dir, 'earlier.json');
    // the file is made after the command's own checks and before its result is written (what a parallel run, or a forgotten earlier run, does)
    const wrote = { options: { out: { type: 'string' } }, help: 'x', run: async () => { fs.writeFileSync(file, 'the way back of an earlier write'); return { result: { executed: true, overall: 'VERIFIED', marker: 'THIS-RUN' }, exitCode: 0, printIfOutFails: true }; } };
    const r = await run(['fxg', 'write', '--out', file], { fxg: { write: wrote } });
    assert.equal(r.code, 0);
    assert.equal(JSON.parse(r.out).marker, 'THIS-RUN', 'this run\'s result is not lost');
    assert.match(r.err, /could not write --out .*earlier\.json \(EEXIST\); the result is printed here instead/);
    assert.equal(fs.readFileSync(file, 'utf8'), 'the way back of an earlier write', 'and the earlier one is untouched');
    // a read (or a preview) overwrites its --out: nothing was sent whose outcome is on it
    const read = { options: { out: { type: 'string' } }, help: 'x', run: async () => ({ result: { rows: 1 }, exitCode: 0 }) };
    const o = await run(['fxg', 'read', '--out', file], { fxg: { read } });
    assert.equal(o.code, 0);
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).rows, 1);
    fs.rmSync(dir, { recursive: true, force: true });
});

test('api --execute refuses an --out that already exists before anything is sent (F-11); a preview of it may overwrite', async () => {
    const session = sessionAt(['fxg']);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-cli-apiout-'));
    const file = path.join(dir, 'earlier.json');
    fs.writeFileSync(file, 'the result of an earlier request');
    const args = ['api', '--site', 'fxg', '--path', '/probe/x', '--method', 'POST', '--body', '{"a":1}', '--transport', 'http', '--session-file', session, '--out', file];
    const f = fakeFetch(() => ({ code: 0, msg: '', data: {} }));
    const refused = await runHttp([...args, '--execute'], { fetch: f });
    assert.equal(refused.code, 2, refused.err);
    assert.match(refused.err, /--out .*earlier\.json already exists: it may be the result of an earlier run.*nothing was sent/);
    assert.equal(f.calls.length, 0, 'nothing was sent');
    assert.equal(fs.readFileSync(file, 'utf8'), 'the result of an earlier request');
    // a new file: the request goes
    const fresh = path.join(dir, 'new.json');
    const ok = await runHttp([...args.slice(0, -1), fresh, '--execute'], { fetch: f });
    assert.equal(ok.code, 0, ok.err);
    assert.equal(f.calls.filter((c) => c.method === 'POST').length, 1, 'the one request went (an anti-forgery token request may come first)');
    assert.equal(JSON.parse(fs.readFileSync(fresh, 'utf8')).executed, true);
    // the preview sends nothing and may replace its own earlier output
    const preview = await runHttp(args, { fetch: f });
    assert.equal(preview.code, 0, preview.err);
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).executed, false);
    fs.rmSync(dir, { recursive: true, force: true });
});

test('any other command whose --out cannot be written prints NOTHING and fails (exit 1, as before): what it returns may be values that are promised to stay in the file', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-cli-out-'));
    const missing = path.join(dir, 'missing', 'result.json');
    // a read, a preview, a local command: no request whose outcome would be lost — and capture's raw URLs, bodies and answers must never reach a terminal
    const secret = 'SECRET-ACCOUNT-1234567';
    const read = { options: { out: { type: 'string' } }, help: 'x', run: async () => ({ result: { rows: [1, 2, 3], raw: [{ url: `https://x/?aavid=${secret}`, body: 'SECRET-BODY-VALUE', response: 'SECRET-RESPONSE-VALUE' }] }, exitCode: 0 }) };
    const r = await run(['fxg', 'read', '--out', missing], { fxg: { read } });
    assert.equal(r.code, 1);
    assert.equal(r.out, '', 'nothing on stdout');
    assert.doesNotMatch(r.err, /SECRET/, 'and no value on stderr either');
    assert.match(r.err, /could not write --out .*result\.json \(ENOENT\); the result is not printed here/);
    // a preview of a write (a result that says it sent nothing) is the same
    const preview = { options: { out: { type: 'string' } }, help: 'x', run: async () => ({ result: { executed: false, overall: 'PREVIEW_ONLY' }, exitCode: 0, printIfOutFails: false }) };
    const p = await run(['fxg', 'preview', '--out', dir], { fxg: { preview } });
    assert.equal(p.code, 1);
    assert.equal(p.out, '');
    // a command that failed for its own reason keeps that code (a wall stays 76), still without printing
    const wall = { options: { out: { type: 'string' } }, help: 'x', run: async () => ({ result: { stop: 'wall' }, exitCode: 76 }) };
    const w = await run(['fxg', 'wall', '--out', missing], { fxg: { wall } });
    assert.equal(w.code, 76);
    assert.equal(w.out, '');
    // and a command that did not declare it cannot make itself printed by calling its result "executed"
    const claims = { options: { out: { type: 'string' } }, help: 'x', run: async () => ({ result: { executed: true, raw: secret }, exitCode: 0 }) };
    const c = await run(['fxg', 'claims', '--out', missing], { fxg: { claims } });
    assert.equal(c.code, 1);
    assert.equal(c.out, '');
    // a good --out is unchanged for all of them
    const file = path.join(dir, 'ok.json');
    const good = await run(['fxg', 'read', '--out', file], { fxg: { read } });
    assert.equal(good.code, 0);
    assert.equal(good.out, '');
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).rows, [1, 2, 3]);
    fs.rmSync(dir, { recursive: true, force: true });
});

test('a result that JSON cannot carry (a BigInt, a cycle) is still printed, with those values replaced and a note — not [INTERNAL] and nothing on stdout', async () => {
    const loop = { n: 1 };
    loop.self = loop;
    const odd = { options: {}, help: 'x', run: async () => ({ result: { executed: true, big: 10n ** 20n, loop, fn: () => 1 }, exitCode: 0 }) };
    const r = await run(['fxg', 'odd'], { fxg: { odd } });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(JSON.parse(r.out), { executed: true, big: '100000000000000000000', loop: { n: 1, self: '[circular]' } });
    assert.match(r.err, /the result held a value JSON cannot carry/);
    assert.doesNotMatch(r.err, /INTERNAL/);
    // into a file the same
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-cli-json-'));
    const file = path.join(dir, 'r.json');
    const f = await run(['fxg', 'odd', '--out', file], { fxg: { odd: { ...odd, options: { out: { type: 'string' } } } } });
    assert.equal(f.code, 0, f.err);
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).big, '100000000000000000000');
    fs.rmSync(dir, { recursive: true, force: true });
});

test('a page connection a command forgot to close is closed when the command is over — the process must not stay alive after the result — and nothing else is touched', async () => {
    const closed = [];
    const page = (name, open = true) => ({ kind: 'page', conn: open ? {} : null, close() { closed.push(name); } });
    const http = { kind: 'http', close() { closed.push('http'); } };
    const httpWithConn = { kind: 'http', conn: {}, close() { closed.push('http with a conn'); } };
    const describing = { kind: 'page', conn: {}, describe: () => ({ kind: 'page' }), close() { closed.push('described'); } };
    const mod = (transports, fail = false) => ({
        options: {}, help: 'x',
        run: async (opts, ctx) => { ctx.transports.push(...transports); if (fail) throw new Error('boom'); return { result: { fine: true }, exitCode: 0 }; },
    });
    const r = await run(['fxg', 'forgot'], { fxg: { forgot: mod([page('forgotten'), page('already closed', false), http, httpWithConn, describing]) } });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(closed.sort(), ['described', 'forgotten'], 'only the page connections still open');
    // the same when the command fails
    closed.length = 0;
    const failed = await run(['fxg', 'forgot'], { fxg: { forgot: mod([page('forgotten')], true) } });
    assert.equal(failed.code, 1);
    assert.deepEqual(closed, ['forgotten']);
    // a transport whose close() throws does not change what the command reported
    const throwing = { kind: 'page', conn: {}, close() { throw new Error('already gone'); } };
    const t = await run(['fxg', 'forgot'], { fxg: { forgot: mod([throwing]) } });
    assert.equal(t.code, 0);
    assert.deepEqual(JSON.parse(t.out), { fine: true });
});

test('api --execute prints its result when --out cannot be written (a request may have been sent); a preview of it does not', async () => {
    const file = sessionAt(['fxg']);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-cli-api-'));
    const bad = path.join(dir, 'missing', 'r.json');
    const args = ['api', '--site', 'fxg', '--path', '/probe/x', '--method', 'POST', '--body', '{"a":1}', '--transport', 'http', '--session-file', file, '--out', bad];
    const f = fakeFetch(() => ({ code: 0, msg: '', data: { done: true } }));
    const sent = await runHttp([...args, '--execute'], { fetch: f });
    assert.equal(sent.code, 0, sent.err);
    assert.equal(JSON.parse(sent.out).response.data.done, true, 'the answer of a request that left is not lost');
    assert.match(sent.err, /the result is printed here instead/);
    const g = fakeFetch(() => ({ code: 0 }));
    const preview = await runHttp(args, { fetch: g });
    assert.equal(preview.code, 1);
    assert.equal(preview.out, '');
    assert.equal(g.calls.length, 0);
    fs.rmSync(dir, { recursive: true, force: true });
});

test('the JSON result written to --out is a private file (0600) whatever the umask — a read, a preview, an executed write — and a file that is already there is made private before the result is written', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-cli-out-mode-'));
    const mode = (file) => fs.statSync(file).mode & 0o777;
    const read = { options: { out: { type: 'string' } }, help: 'x', run: async () => ({ result: { site: 'fxg', command: 'read', rows: [{ id: 'made-up-1' }] }, exitCode: 0 }) };
    const wrote = { options: { out: { type: 'string' } }, help: 'x', run: async () => ({ result: { executed: true, overall: 'VERIFIED' }, exitCode: 0, printIfOutFails: true }) };
    const before = process.umask(0o000); // a umask that would make a new file readable and writable by everybody
    try {
        const fresh = path.join(dir, 'read.json');
        const r = await run(['fxg', 'read', '--out', fresh], { fxg: { read } });
        assert.equal(r.code, 0, r.err);
        assert.equal(r.out, '');
        assert.equal(mode(fresh), 0o600, 'a new result file is 0600');
        assert.equal(JSON.parse(fs.readFileSync(fresh, 'utf8')).rows[0].id, 'made-up-1');
        // a file that is already there with a wide mode: private BEFORE the result is in it, and the old content is gone
        const old = path.join(dir, 'old.json');
        fs.writeFileSync(old, 'an earlier result, longer than the new one '.repeat(20));
        fs.chmodSync(old, 0o644);
        const o = await run(['fxg', 'read', '--out', old], { fxg: { read } });
        assert.equal(o.code, 0, o.err);
        assert.equal(mode(old), 0o600, 'an existing file is made private');
        assert.deepEqual(JSON.parse(fs.readFileSync(old, 'utf8')), { site: 'fxg', command: 'read', rows: [{ id: 'made-up-1' }] });
        // the result of a run that may have written: created (never written over), and private
        const w = path.join(dir, 'write.json');
        const x = await run(['fxg', 'write', '--out', w], { fxg: { write: wrote } });
        assert.equal(x.code, 0, x.err);
        assert.equal(mode(w), 0o600, 'a write\'s result file is 0600');
        assert.equal(JSON.parse(fs.readFileSync(w, 'utf8')).overall, 'VERIFIED');
    } finally { process.umask(before); }
    fs.rmSync(dir, { recursive: true, force: true });
});
