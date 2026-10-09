import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, positiveInt, requireOption } from '../src/args.mjs';
import { main } from '../src/cli.mjs';
import { WRITE_OPTIONS, makeWriteTransport, finishWrite } from '../src/write-command.mjs';
import { SITES } from '../src/sites.mjs';
import { runWritePlan, sendWrite } from '../src/write-plan.mjs';
import { buildRequest } from '../src/request.mjs';

// The option parser every command goes through (there was no test file of its own; the one place `--execute=false` was pinned was a single price command). Everything here is made up.
const spec = { execute: { type: 'boolean' }, out: { type: 'string' }, header: { type: 'list' }, id: { type: 'string' } };

test('a boolean option: bare is true, =true / =1 is true, =false / =0 is false in any case, anything else is a usage error — `--execute=false` is a preview, never a write (G4-12)', () => {
    assert.equal(parseArgs(['--execute'], spec).opts.execute, true);
    for (const text of ['true', 'TRUE', 'True', '1']) assert.equal(parseArgs([`--execute=${text}`], spec).opts.execute, true, text);
    for (const text of ['false', 'FALSE', 'False', '0']) assert.equal(parseArgs([`--execute=${text}`], spec).opts.execute, false, text);
    for (const text of ['no', 'yes', '', '2', 'falsey', ' false']) {
        assert.throws(() => parseArgs([`--execute=${text}`], spec), (err) => err.exitCode === 2 && /--execute takes no value or true\/false/.test(err.message), JSON.stringify(text));
    }
    assert.equal(Object.hasOwn(parseArgs([], spec).opts, 'execute'), false, 'not given is not false');
});

test('string and list options, the end of options, unknown options and positionals', () => {
    assert.deepEqual(parseArgs(['--out', 'a.json', '--id=7', '--header', 'A: 1', '--header=B: 2'], spec).opts, { out: 'a.json', id: '7', header: ['A: 1', 'B: 2'] });
    assert.deepEqual(parseArgs(['x', '--', '--execute', 'y'], spec), { opts: {}, positionals: ['x', '--execute', 'y'] });
    assert.deepEqual(parseArgs(['-h'], spec).opts, { help: true });
    assert.throws(() => parseArgs(['--nope'], spec), (err) => err.exitCode === 2 && /unknown option --nope/.test(err.message));
    assert.throws(() => parseArgs(['-x'], spec), /unknown option -x/);
    assert.throws(() => parseArgs(['--out'], spec), /--out needs a value/);
    assert.equal(parseArgs(['-'], spec).positionals[0], '-', 'a lone dash is a positional (stdin), not an option');
    assert.throws(() => requireOption({ id: '' }, 'id'), /--id is required/);
    assert.equal(requireOption({ id: '7' }, 'id'), '7');
    assert.equal(positiveInt({}, 'n', 5), 5);
    assert.equal(positiveInt({ n: '12' }, 'n'), 12);
    for (const bad of ['0', '-1', '1.5', 'x', '']) assert.throws(() => positiveInt({ n: bad }, 'n'), /--n must be a positive integer/, JSON.stringify(bad));
});

test('--execute=false through a write command on the real dispatcher is a PREVIEW: the run is not executed, nothing is sent, the result says executed false (G4-12)', async () => {
    const sent = [];
    const stub = { kind: 'stub', site: SITES.fxg, requests: 0, async request(req) { stub.requests += 1; sent.push(req.method); return { sent: true, status: 200, text: '{"code":0,"msg":"","data":{}}', responseURL: req.url, headerNames: [], redirect: null }; }, close() {} };
    const command = {
        options: { ...WRITE_OPTIONS },
        help: 'x',
        async run(opts, ctx) {
            const t = await makeWriteTransport(SITES.fxg, opts, ctx);
            const request = buildRequest({ site: SITES.fxg, path: '/stock/update', method: 'POST', body: { id: '1' } });
            const run = await runWritePlan({ execute: opts.execute, plans: [{ id: '1', current: '10', desired: '20' }], send: () => sendWrite(t, SITES.fxg, request), verify: async (asked) => new Map(asked.map((p) => [p.id, '20'])) });
            return finishWrite({ site: SITES.fxg, command: 'probe', execute: opts.execute, run, ctx });
        },
    };
    const go = async (args) => {
        sent.length = 0;
        const out = [];
        const err = [];
        const code = await main(['fxg', 'probe', ...args], { stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) }, env: {}, makeTransport: () => stub, commands: { fxg: { probe: command } } });
        return { code, json: JSON.parse(out.join('') || 'null'), err: err.join(''), sent: [...sent] };
    };
    for (const args of [['--execute=false'], ['--execute=0'], []]) {
        const r = await go(args);
        assert.equal(r.code, 0, `${args.join(' ')}: ${r.err}`);
        assert.equal(r.json.executed, false, args.join(' '));
        assert.equal(r.json.platformWrites, 0);
        assert.deepEqual(r.sent, [], `${args.join(' ')}: nothing was sent`);
    }
    for (const args of [['--execute'], ['--execute=true'], ['--execute=1']]) {
        const r = await go(args);
        assert.equal(r.json.executed, true, args.join(' '));
        assert.equal(r.json.platformWrites, 1);
        assert.equal(r.sent.filter((m) => m === 'POST').length, 1, `${args.join(' ')}: one write`);
    }
    const bad = await go(['--execute=maybe']);
    assert.equal(bad.code, 2);
    assert.deepEqual(bad.sent, []);
});

// ---- what would change a command's meaning without a word (G4-14) ---------------------------------------------------------------------------------

test('an option given twice with different values is a usage error — the later one no longer wins silently; the same value twice is the same as once; list options repeat', () => {
    const refused = (argv) => assert.throws(() => parseArgs(argv, spec), (err) => err.exitCode === 2 && /--(id|out|execute) was given twice with different values/.test(err.message) && /Give --(id|out|execute) once/.test(err.hint), argv.join(' '));
    refused(['--id', 'A', '--id', 'B']);
    refused(['--id=A', '--id=B']);
    refused(['--id', 'A', '--id=B']);
    refused(['--out', 'a.json', '--out', 'b.json']);
    refused(['--execute', '--execute=false']);
    refused(['--execute=false', '--execute']);
    refused(['--execute=0', '--execute=1']);
    // the error names the option and never a value
    assert.throws(() => parseArgs(['--id', 'SECRET-A', '--id', 'SECRET-B'], spec), (err) => !/SECRET/.test(`${err.message} ${err.hint}`));
    // identical repeats change nothing
    assert.deepEqual(parseArgs(['--id', 'A', '--id=A'], spec).opts, { id: 'A' });
    assert.deepEqual(parseArgs(['--execute', '--execute', '--execute=true', '--execute=1'], spec).opts, { execute: true });
    assert.deepEqual(parseArgs(['--execute=false', '--execute=0'], spec).opts, { execute: false });
    // a list option is meant to repeat, in order
    assert.deepEqual(parseArgs(['--header', 'A: 1', '--header', 'A: 2'], spec).opts.header, ['A: 1', 'A: 2']);
});

test('an option whose value is another option of the command is a usage error — `--out --execute` does not create a file named --execute; `--name=VALUE` is how a value that looks like an option is given', () => {
    const refused = (argv, name) => assert.throws(() => parseArgs(argv, spec), (err) => err.exitCode === 2 && new RegExp(`needs a value, and the next argument is the option --${name}`).test(err.message) && /write --[a-z]+=/.test(err.hint), argv.join(' '));
    refused(['--out', '--execute'], 'execute');
    refused(['--out', '--id'], 'id');
    refused(['--id', '--out=x.json'], 'out');
    refused(['--header', '--execute'], 'execute');
    refused(['--out', '--'], '');
    assert.throws(() => parseArgs(['--out', '--help'], { ...spec, help: { type: 'boolean' } }), /the next argument is the option --help/);
    // explicit: a value that is exactly such a text
    assert.deepEqual(parseArgs(['--out=--execute'], spec).opts, { out: '--execute' });
    assert.deepEqual(parseArgs(['--header=--id'], spec).opts, { header: ['--id'] });
    // a text that only looks like an option the command does not have, a single dash, and a lone dash are values, as they were
    assert.deepEqual(parseArgs(['--out', '--no-such-option'], spec).opts, { out: '--no-such-option' });
    assert.deepEqual(parseArgs(['--id', '-5'], spec).opts, { id: '-5' });
    assert.deepEqual(parseArgs(['--out', '-'], spec).opts, { out: '-' });
    assert.deepEqual(parseArgs(['--out', 'xxexecute'], spec).opts, { out: 'xxexecute' }, 'a text that merely ends like an option name is a value');
    assert.deepEqual(parseArgs(['--out', '-execute'], spec).opts, { out: '-execute' });
    // what a boolean option is followed by is not its value (there is none): the next argument is read as itself
    assert.deepEqual(parseArgs(['--execute', '--id', '7'], spec).opts, { execute: true, id: '7' });
});

test('only the command\'s own options are options: a name every object has (constructor, toString, __proto__, hasOwnProperty) is an unknown option, not a silently accepted one', () => {
    for (const name of ['constructor', 'toString', '__proto__', 'hasOwnProperty', 'valueOf']) {
        assert.throws(() => parseArgs([`--${name}`, 'x'], spec), (err) => err.exitCode === 2 && /unknown option/.test(err.message), name);
        assert.throws(() => parseArgs([`--${name}=x`], spec), /unknown option/, name);
    }
    // and a value that names one of them is an ordinary value
    assert.deepEqual(parseArgs(['--out', '--constructor'], spec).opts, { out: '--constructor' });
});

test('through the real dispatcher: a write command given --execute and --execute=false in either order, or `--out --execute`, is refused with exit 2 before anything is sent or created', async () => {
    const sent = [];
    const stub = { kind: 'stub', site: SITES.fxg, requests: 0, async request(req) { stub.requests += 1; sent.push(req.method); return { sent: true, status: 200, text: '{"code":0,"msg":"","data":{}}', responseURL: req.url, headerNames: [], redirect: null }; }, close() {} };
    const command = {
        options: { ...WRITE_OPTIONS },
        help: 'x',
        async run(opts, ctx) {
            const t = await makeWriteTransport(SITES.fxg, opts, ctx);
            const request = buildRequest({ site: SITES.fxg, path: '/stock/update', method: 'POST', body: { id: '1' } });
            const run = await runWritePlan({ execute: opts.execute, plans: [{ id: '1', current: '10', desired: '20' }], send: () => sendWrite(t, SITES.fxg, request), verify: async (asked) => new Map(asked.map((p) => [p.id, '20'])) });
            return finishWrite({ site: SITES.fxg, command: 'probe', execute: opts.execute, run, ctx });
        },
    };
    for (const args of [['--execute', '--execute=false'], ['--execute=false', '--execute'], ['--out', '--execute'], ['--out', 'a.json', '--out', 'b.json']]) {
        sent.length = 0;
        const out = [];
        const err = [];
        const code = await main(['fxg', 'probe', ...args], { stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) }, env: {}, makeTransport: () => stub, commands: { fxg: { probe: command } } });
        assert.equal(code, 2, `${args.join(' ')}: ${err.join('')}`);
        assert.deepEqual(sent, [], `${args.join(' ')}: nothing was sent`);
        assert.equal(out.join(''), '', `${args.join(' ')}: no result`);
        assert.equal(fs.existsSync(path.resolve('--execute')), false, 'no file named --execute');
        assert.equal(fs.existsSync(path.resolve('a.json')) || fs.existsSync(path.resolve('b.json')), false);
    }
});
