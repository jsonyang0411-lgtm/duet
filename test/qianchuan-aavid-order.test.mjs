import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { main } from '../src/cli.mjs';

// A malformed --aavid is a usage error (exit 2) that must come before anything is made or sent: no transport, hence no browser
// tab opened and no session file read. Every 千川 command module is exercised, registered or not.
const DIR = path.resolve(import.meta.dirname, '../src/commands/qianchuan');
const MIN_ARGS = { report: ['--view', 'overview-goal'], 'campaign-detail': ['--id', '1000000000000000001'] };

test('every 千川 command refuses a malformed --aavid before it makes a transport', async () => {
    const problems = [];
    let count = 0;
    for (const file of fs.readdirSync(DIR).filter((n) => n.endsWith('.mjs')).sort()) {
        const mod = await import(pathToFileURL(path.join(DIR, file)).href);
        // a command that says it never talks to the platform (LOCAL_ONLY: report-file-parse reads a local file) has no account to name
        if (typeof mod.run !== 'function' || mod.LOCAL_ONLY === true) continue;
        const name = file.replace(/\.mjs$/, '');
        count += 1;
        let made = 0;
        const err = [];
        const code = await main(['qianchuan', name, ...(MIN_ARGS[name] ?? []), '--aavid', 'abc'], {
            stdout: { write() {} }, stderr: { write: (s) => err.push(s) }, env: {},
            commands: { qianchuan: { [name]: mod } },
            makeTransport: () => { made += 1; return { close() {}, async request() { throw new Error('nothing may be sent'); }, async evaluate() { return { aavid: '1' }; } }; },
        });
        if (code !== 2) problems.push(`${name}: exit ${code}, expected 2 (${err.join('').split('\n')[0]})`);
        else if (!/--aavid must be digits/.test(err.join(''))) problems.push(`${name}: exit 2 but not for --aavid (${err.join('').split('\n')[0]})`);
        if (made !== 0) problems.push(`${name}: made ${made} transport(s) before refusing`);
    }
    assert.deepEqual(problems, []);
    assert.ok(count >= 15, `the 千川 command modules were found (${count})`);
});
