import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { run } from '../tools/capture-differential.mjs';

// tools/capture-differential.mjs: the scenarios of `capture` without --script that are run on two trees and diffed (I8: the page driver's wiring leaves a run without --script as it was).
// Here: the scenarios are deterministic (the same tree twice gives the same text — what makes a diff between two trees mean something), they cover what they say, and none of them says a word of a script.
const ROOT = path.resolve(import.meta.dirname, '..');

test('the differential scenarios are deterministic and cover plain, --block, --block-writes (writes, reads, forms, beacons, an escape, workers, WebSocket, a lost connection), --url (also --keep-tab, a login page, Ctrl-C), --with-values, the usage errors and the help — and none of them mentions a script', async () => {
    const a = await run(ROOT);
    const b = await run(ROOT);
    assert.deepEqual(a, b, 'the same tree twice gives the same records');
    const names = a.map((r) => r.name);
    assert.equal(new Set(names).size, names.length);
    assert.ok(a.length >= 27, `${a.length} scenarios`);
    for (const need of ['plain', 'block-pattern', 'block-writes-basic', 'block-writes-escape', 'block-writes-shared-worker', 'block-writes-websocket', 'block-writes-url', 'block-writes-url-keep-tab', 'block-writes-url-interrupt', 'block-writes-url-leave-fails', 'block-writes-url-interrupt-leave-fails', 'url-login-landing', 'with-values', 'block-writes-lost-connection', 'help']) assert.ok(names.includes(need), need);
    assert.equal(names.filter((n) => n.startsWith('usage ')).length, 7);
    for (const r of a.filter((x) => x.name !== 'help' && !x.name.startsWith('usage '))) assert.ok(r.sent.length > 0, `${r.name}: commands were sent to the page`);
    for (const r of a.filter((x) => x.name.startsWith('usage '))) assert.equal(r.code, 2, `${r.name} is a usage error`);
    for (const r of a.filter((x) => x.name !== 'help')) assert.doesNotMatch(`${r.err}${JSON.stringify(r.result)}`, /\[SCRIPT|\[DRIVER|logoutGuard|"driver"/, `${r.name}: a run without --script knows nothing of a script`);
    const basic = a.find((r) => r.name === 'block-writes-basic');
    assert.deepEqual(basic.result.blockedRaw.map((x) => `${x.method} ${new URL(x.url).pathname} ${x.reason}`), ['POST /stock/update write', 'POST /form/save write', 'POST /beacon write'], 'what is failed without a script; a GET that says logout is not');
    assert.equal(basic.code, 77, 'a GET that says logout goes through without a script and is a logout call, as it always was');
});
