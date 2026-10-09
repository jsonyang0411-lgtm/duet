import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SITE_COMMANDS, main, namedCommandLines, usage } from '../src/cli.mjs';

test('every registered command opens its help with "dy <site> <command> — <description>": the usage text is built from it', () => {
    for (const [site, commands] of Object.entries(SITE_COMMANDS)) {
        for (const [name, mod] of Object.entries(commands)) {
            const first = String(mod.help ?? '').split('\n')[0];
            assert.ok(first.startsWith(`dy ${site} ${name} — `) || (site === 'session' && first.startsWith(`dy session ${name} — `)),
                `${site} ${name}: the first line of its help is "${first}"`);
            assert.ok(typeof mod.run === 'function' && mod.options && typeof mod.options === 'object', `${site} ${name} has options and run`);
        }
    }
});

test('usage lists every named command with its description, the session group and the exit code 79', () => {
    const text = usage();
    for (const [site, commands] of Object.entries(SITE_COMMANDS)) {
        if (site === 'session') continue;
        for (const [name, mod] of Object.entries(commands)) {
            assert.ok(text.includes(`${site} ${name}`), `${site} ${name} is in the usage text`);
            const description = mod.help.split('\n')[0].replace(/^dy \S+ \S+ — /, '').replace(/ \(read only\)$/, '');
            assert.ok(text.includes(description), `${site} ${name}: its description is in the usage text`);
        }
    }
    assert.match(text, /session\s+export \| status \| identity/);
    assert.match(text, /79 the session is not the login expected/);
    assert.equal(namedCommandLines({ session: { status: {} } }).length, 0, 'the session group is not a named read command');
});

test('"dy" with no arguments prints that usage and exits 0', async () => {
    const out = [];
    const code = await main([], { stdout: { write: (s) => out.push(s) }, stderr: { write() {} }, env: {} });
    assert.equal(code, 0);
    assert.equal(out.join(''), usage());
});
