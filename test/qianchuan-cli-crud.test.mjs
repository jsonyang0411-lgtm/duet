import { test } from 'node:test';
import assert from 'node:assert/strict';
import { main, SITE_COMMANDS } from '../src/cli.mjs';
import { A, fresh, plan, platform, pageFactory, WRITE_PATHS } from './qianchuan-plan-helpers.mjs';
import { AWEME, P, flags, fresh as freshCreate, platform as createPlatform } from './qianchuan-create-helpers.mjs';

// Exercise the production registry. No io.commands override: a file imported only by its own tests is not a shipped command.
async function run(name, argv, factory) {
    let out = '', err = '';
    const code = await main(['qianchuan', name, ...argv], {
        env: {}, makeTransport: factory.make,
        stdout: { write: (s) => { out += s; } }, stderr: { write: (s) => { err += s; } },
    });
    return { code, err, out, json: () => JSON.parse(out) };
}

const additions = ['custom-crowds', 'districts', 'industry-tags', 'plan-budget', 'plan-create-uni-live', 'plan-create-uni-product', 'plan-delete', 'plan-rename', 'plan-roi', 'plan-switch'];
test('all ten inherited commands are exposed by production help without making a transport', async () => {
    for (const name of additions) {
        assert.ok(SITE_COMMANDS.qianchuan[name]);
        const r = await run(name, ['--help'], { make: () => { throw new Error('help must be local'); } });
        assert.equal(r.code, 0, r.err);
        assert.match(r.out, new RegExp(`dy qianchuan ${name} —`));
    }
});

for (const [name, args, setup] of [
    ['plan-switch', ['--id', A, '--to', 'off'], () => fresh()],
    ['plan-budget', ['--id', A, '--to', '400'], () => fresh()],
    ['plan-rename', ['--id', A, '--to', '测试改名B'], () => fresh()],
    ['plan-delete', ['--id', A], () => fresh()],
    ['plan-roi', ['--id', A, '--to', '2.6'], () => fresh('ok', { [A]: plan({ smartBidType: 0 }) })],
    ['plan-create-uni-product', flags(), () => freshCreate()],
    ['plan-create-uni-live', ['--aweme', AWEME, '--budget', '300.5', '--roi', '2.5', '--qcpx', 'off'], () => freshCreate()],
]) {
    test(`${name}: production dispatch previews without writing, executes once, and verifies the independent read-back`, async () => {
        for (const execute of [false, true]) {
            const state = setup();
            const factory = pageFactory(name.startsWith('plan-create') ? createPlatform(state) : platform(state));
            const r = await run(name, [...args, ...(execute ? ['--execute'] : [])], factory);
            assert.equal(r.code, 0, r.err);
            const result = r.json();
            assert.equal(result.command, name);
            assert.equal(result.platformWrites, execute ? 1 : 0);
            assert.equal(factory.sent.filter((s) => [...WRITE_PATHS, P.create].includes(s.path)).length, execute ? 1 : 0);
            assert.equal(result.items[0].outcome, execute ? 'VERIFIED_SUCCESS' : 'PREVIEW');
            assert.equal(factory.closed, factory.made);
        }
        const refused = await run(name, [...args, '--execute', '--transport', 'http'], {
            make: () => { throw new Error('an unsupported HTTP write must be refused before a transport exists'); },
        });
        assert.equal(refused.code, 2, refused.err);
    });
}
