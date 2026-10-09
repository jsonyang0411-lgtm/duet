// Which commands offer `--concurrency` (reading the pages of a listing a few at a time): only a command whose endpoint was looked at for it, and each says in its help what is known.
// The shared list options (every list command takes them) do not include it. Nothing here is a platform value.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SITE_COMMANDS } from '../src/cli.mjs';
import { LIST_HELP, LIST_OPTIONS } from '../src/read.mjs';

test('--concurrency is offered by a command that was checked for it, never by the shared list options: every command that has it says in its help what is known about it', () => {
    assert.equal(Object.hasOwn(LIST_OPTIONS, 'concurrency'), false, 'the options every list command takes do not include it');
    assert.ok(!LIST_HELP.includes('--concurrency'));
    const offering = [];
    for (const [site, commands] of Object.entries(SITE_COMMANDS)) {
        for (const [name, mod] of Object.entries(commands)) {
            if (!mod?.options || !Object.hasOwn(mod.options, 'concurrency')) continue;
            offering.push(`${site} ${name}`);
            const h = mod.help.replace(/\s+/g, ' ');
            assert.match(h, /--concurrency <n> page requests in flight at once, 1 to [48] \(default (4 with --all or --max-pages 0 on the page transport, otherwise )?1: one /, `${site} ${name}: the range and the default`);
            assert.match(h, /NOT measured|9\.4 s/, `${site} ${name}: whether it was measured`);
            assert.match(h, /the error is the most urgent of the pages that failed — a wall, then a login that is gone, then the rest, and of equal urgency the lowest page's/, `${site} ${name}: the failure rule`);
            assert.match(h, /over --transport http the requests still waiting for their turn in the transport's pause between requests are not sent either/, `${site} ${name}: what a failure does to the requests queued in the HTTP transport`);
        }
    }
    assert.ok(offering.length >= 4, `commands that offer it: ${offering.join(', ')}`);
    for (const wanted of ['compass product-list', 'fxg products', 'fxg products-tab', 'qianchuan plan-product-candidates']) assert.ok(offering.includes(wanted), wanted);
});
