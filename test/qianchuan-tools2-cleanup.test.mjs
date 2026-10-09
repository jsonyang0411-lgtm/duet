import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseArgs } from '../src/args.mjs';
import { pageFactory, raw } from './qianchuan-write-helpers.mjs';
import { ADS, PKG, addPackage, newState, ok, packagePlatform, represent } from './qianchuan-tools2-helpers.mjs';
import { BIND_PATH, UNBIND_PATH } from '../src/commands/qianchuan/tools2-links.mjs';
import { BINDABLE_PATH, DISTRICT_REVERSE_PATH, packagePaths } from '../src/commands/qianchuan/tools2-audience-reads.mjs';
import { audiencePaths } from '../src/commands/qianchuan/tools-state.mjs';
import { tools2Commands } from '../src/commands/qianchuan/tools2-commands.mjs';
import { toolsCommands } from '../src/commands/qianchuan/tools-commands.mjs';
import { declareInvocation } from '../src/write-transports.mjs';

// Every run of every command of the tools domain ends the transports it made: the result, a contract violation, a platform error, a login answer, a wall (on a read and on
// the write) — and a usage error makes none. The command's OWN `run` is called (not `main`): since the CLI closes every page connection a command left open, a count taken
// after `main` would be blind to a command that forgot to. Deleting any `close()` of a command turns one of these red.
const basic = () => ({ audienceType: 0, district: 'all', qcLimitedRegion: 1, gender: 2, age: [3, 4], autoExtendEnabled: 0 });
const commands = [
    { name: 'audience-package-bind', cmd: tools2Commands['audience-package-bind'], args: ['--id', PKG, '--ads', ADS[0]], write: true, linked: [], badArgs: ['--id', PKG], writePath: BIND_PATH },
    { name: 'audience-package-unbind', cmd: tools2Commands['audience-package-unbind'], args: ['--id', PKG, '--ad', ADS[0]], write: true, linked: [ADS[0]], badArgs: ['--id', PKG], writePath: UNBIND_PATH },
    { name: 'audience-package-copy', cmd: tools2Commands['audience-package-copy'], args: ['--source', PKG], write: true, linked: [], badArgs: ['--name', 'x'], writePath: audiencePaths('upgraded').create },
    { name: 'audience-package-bindable-ads', cmd: tools2Commands['audience-package-bindable-ads'], args: ['--id', PKG], write: false, badArgs: [], path: BINDABLE_PATH },
    { name: 'audience-package-inactive-crowds', cmd: tools2Commands['audience-package-inactive-crowds'], args: ['--id', PKG], write: false, badArgs: [], path: packagePaths('upgraded').inactive },
    { name: 'audience-districts-reverse', cmd: tools2Commands['audience-districts-reverse'], args: ['--codes', '310000', '--region-ver', 'v'], write: false, badArgs: ['--codes', '310000'], path: DISTRICT_REVERSE_PATH },
    { name: 'audience-package-name-check', cmd: tools2Commands['audience-package-name-check'], args: ['--name', 'n'], write: false, badArgs: [], path: packagePaths('upgraded').nameCheck },
    // the registered commands the round extended share two `finally` blocks with the new ones (writeTool, readTool): one of each family, through --as-spec too
    { name: 'audience-package-update', cmd: toolsCommands['audience-package-update'], args: ['--id', PKG, '--spec', null], write: true, linked: [], badArgs: ['--id', PKG], writePath: audiencePaths('upgraded').update, spec: true },
    { name: 'audience-package-delete', cmd: toolsCommands['audience-package-delete'], args: ['--id', PKG], write: true, linked: [], badArgs: [], writePath: audiencePaths('upgraded').delete },
    { name: 'audience-package-detail', cmd: toolsCommands['audience-package-detail'], args: ['--id', PKG, '--as-spec'], write: false, badArgs: [], path: audiencePaths('upgraded').detail },
];
const fresh = (c) => { const s = newState(); addPackage(s, { audience: represent(basic()), linked: c.linked ?? [] }); return s; };
const wall = () => raw({ sent: true, status: 429, contentType: 'application/json', text: '{}' });
const login = () => ({ status_code: 2100, message: '登录已过期，请重新登录', data: null });

/** The command's own `run`, with the context `main` would hand it; what it threw or returned, and nothing else (no safety net in between). */
async function runDirect(cmd, argv, factory) {
    const ctx = { env: {}, note() {}, makeTransport: factory.make, command: 'qianchuan test', transports: [] };
    try {
        const { opts } = parseArgs(argv, { help: { type: 'boolean' }, ...cmd.options });
        declareInvocation(ctx, { execute: opts.execute === true }); // what main() does with the parsed options before it runs a command
        return { returned: await cmd.run(opts, ctx) };
    } catch (err) {
        return { threw: err };
    }
}

for (const c of commands) {
    test(`${c.name}: every way a run ends closes the transports the command itself made, and a usage error makes none`, async () => {
        const fs = await import('node:fs'), os = await import('node:os'), path = await import('node:path');
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-tools2-clean-'));
        try {
            const args = c.args.map((x) => (x === null ? path.join(dir, 'spec.json') : x));
            if (c.spec) fs.writeFileSync(args[args.indexOf('--spec') + 1], JSON.stringify({ name: 'Fixture-pkg', desc: 'Synthetic', audience: { ...basic(), gender: 1 } }));
            const exec = c.write ? ['--execute'] : [];
            const first = c.path ?? audiencePaths('upgraded').list; // the first request the command makes
            const scenarios = [
                ['a result', [], undefined],
                ...(c.write ? [['a real write', exec, undefined]] : []),
                ['a malformed answer', exec, (req) => (req.method === 'GET' && req.url.pathname === first ? ok(null) : undefined)],
                ['a platform error', exec, (req) => (req.method === 'GET' && req.url.pathname === first ? { status_code: 5000, message: 'busy', data: null } : undefined)],
                ['a login answer', exec, (req) => (req.method === 'GET' && req.url.pathname === first ? login() : undefined)],
                ['a wall on the first read', exec, (req) => (req.method === 'GET' && req.url.pathname === first ? wall() : undefined)],
                ...(c.write ? [['a wall on the write', exec, (req) => (req.method === 'POST' && req.url.pathname === c.writePath ? wall() : undefined)]] : []),
            ];
            for (const [label, extra, hook] of scenarios) {
                const s = fresh(c);
                const f = pageFactory(packagePlatform(s, hook));
                const r = await runDirect(c.cmd, [...args, ...extra], f);
                assert.ok(r.returned !== undefined || r.threw !== undefined, label);
                assert.ok(f.made >= 1, `${label}: a transport was made`);
                assert.equal(f.closed, f.made, `${label}: closed === made (by the command itself)`);
            }
            const usage = pageFactory(() => assert.fail('no request'));
            const u = await runDirect(c.cmd, c.badArgs, usage);
            assert.equal(u.threw?.exitCode, 2, String(u.threw)); assert.equal(usage.made, 0); assert.equal(usage.closed, 0);
        } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    });
}

test('the safety net of main() hides a forgotten close from a count taken after it — which is why these tests call run() themselves', async () => {
    // a command that never closes: through main() the count still balances, called directly it does not
    const { main } = await import('../src/cli.mjs');
    const { makeTransport } = await import('../src/commands/request-options.mjs'); const { SITES } = await import('../src/sites.mjs');
    const forgetful = { options: {}, help: 'x', async run(opts, ctx) { await makeTransport(SITES.qianchuan, opts, ctx); return { result: { ok: true } }; } };
    const viaMain = pageFactory(() => ok({}));
    await main(['qianchuan', 'forgetful'], { env: {}, makeTransport: viaMain.make, stdout: { write() {} }, stderr: { write() {} }, commands: { qianchuan: { forgetful } } });
    assert.equal(viaMain.closed, viaMain.made, 'closed by main()');
    const direct = pageFactory(() => ok({}));
    await runDirect(forgetful, [], direct);
    assert.notEqual(direct.closed, direct.made, 'not closed by the command');
});

test('an option a command does not declare is a usage error before any transport (every new command)', async () => {
    for (const c of commands.slice(0, 7)) {
        const f = pageFactory(() => assert.fail('no request'));
        const r = await runDirect(c.cmd, [...c.args, '--bogus', '1'], f);
        assert.equal(r.threw?.exitCode, 2, `${c.name}: ${r.threw}`); assert.equal(f.made, 0);
    }
});

test('the write commands take no --spec of their own where the page has none, and the read commands take no --execute', async () => {
    for (const c of commands.slice(0, 7).filter((x) => !x.write)) {
        const f = pageFactory(() => assert.fail('no request'));
        const r = await runDirect(c.cmd, [...c.args, '--execute'], f);
        assert.equal(r.threw?.exitCode, 2, `${c.name} accepted --execute: ${r.threw}`); assert.equal(f.made, 0);
    }
    for (const name of ['audience-package-bind', 'audience-package-unbind', 'audience-package-copy']) {
        const f = pageFactory(() => assert.fail('no request'));
        const r = await runDirect(tools2Commands[name], ['--spec', 'x.json'], f);
        assert.equal(r.threw?.exitCode, 2, `${name} accepted --spec`); assert.equal(f.made, 0);
    }
});
