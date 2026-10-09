import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SITE_COMMANDS, main } from '../src/cli.mjs';
import { HTTP_UNSUPPORTED } from '../src/transports.mjs';

// Commands whose HTTP form the live sampling of 2026-09-29 found refused (the platform wants the page's signature or environment):
// asking for HTTP is refused before anything is made or sent, and says why.
// arguments a command needs to get past its own option checks (they run before the transport is made)
const MIN_ARGS = { 'qianchuan campaign-detail': ['--id', '1000000000000000001'] };

test('every HTTP_UNSUPPORTED entry names a registered command, and asking for HTTP is refused before any request', async () => {
    const registered = new Set(Object.entries(SITE_COMMANDS).filter(([s]) => s !== 'session').flatMap(([s, c]) => Object.keys(c).map((n) => `${s} ${n}`)));
    for (const key of Object.keys(HTTP_UNSUPPORTED)) assert.ok(registered.has(key), `${key} is a registered command`);
    assert.ok(Object.keys(HTTP_UNSUPPORTED).length >= 14);
    for (const key of Object.keys(HTTP_UNSUPPORTED)) {
        const [site, name] = key.split(' ');
        const out = []; const err = [];
        let fetched = 0;
        const code = await main([site, name, ...(MIN_ARGS[key] ?? []), '--transport', 'http'], {
            stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) }, env: { DY_CDP_ENDPOINT: 'http://127.0.0.1:9', DY_SESSION_FILE: '/nonexistent/session.json' },
            fetch: () => { fetched += 1; throw new Error('nothing may be sent'); },
        });
        assert.equal(code, 2, `${key}: ${err.join('').split('\n')[0]}`);
        assert.match(err.join(""), /--transport page/, key);
        assert.equal(fetched, 0, `${key}: no request`);
        assert.equal(out.join(''), '', key);
    }
});
