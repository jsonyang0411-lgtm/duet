import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CASES, differences, pairRequests } from '../tools/driver-e2e.mjs';

// tools/driver-e2e.mjs needs a Chrome and is not run here; what it decides BY ITSELF — whether a run is as expected — is checked offline.

const ok = (extra = {}) => ({ result: { ok: true, steps: [{ ok: true, detail: {} }] }, requests: [], problems: [], ...extra });

test('F20: one expected request is used up by ONE seen request — expecting the same request twice is not satisfied by seeing it once plus something else', () => {
    assert.deepEqual(pairRequests(['POST /api/off {"id":"1001"}', 'POST /api/off {"id":"1001"}'], ['POST /api/off {"id":"1001"}', 'POST /api/delete {"id":"1001"}']), { missing: ['POST /api/off {"id":"1001"}'], extra: ['POST /api/delete {"id":"1001"}'] });
    assert.deepEqual(pairRequests(['A', 'A'], ['A', 'A']), { missing: [], extra: [] });
    assert.deepEqual(pairRequests(['POST /api/off {"id":"10'], ['POST /api/off {"id":"1001"}']), { missing: [], extra: [] }, 'a body is matched as a prefix');
    assert.deepEqual(pairRequests([], ['A']), { missing: [], extra: ['A'] });
    const def = { expect: { ok: true, requests: ['POST /api/off {"id":"1001"}', 'POST /api/off {"id":"1001"}'] } };
    const bad = differences(def, ok({ requests: ['POST /api/off {"id":"1001"}', 'POST /api/delete {"id":"1001"}'] }));
    assert.equal(bad.length, 1);
    assert.match(bad[0], /the server received/);
    assert.deepEqual(differences(def, ok({ requests: ['POST /api/off {"id":"1001"}', 'POST /api/off {"id":"1001"}'] })), []);
    assert.equal(differences({ expect: { ok: true, requests: ['A'] } }, ok({ requests: ['A', 'A'] })).length, 1, 'a request seen twice when it was expected once');
});

test('several runs in one case: what each came to, what every one may come to, what the server must never have seen', () => {
    const run = (error) => (error ? { ok: false, stopReason: 'step-failed', steps: [{ ok: false, detail: { error } }] } : { ok: true, steps: [{ ok: true, detail: {} }] });
    const rec = (runs, requests = []) => ({ runs, result: runs.at(-1), requests, problems: [], logs: [] });
    const def = { expect: { never: ['POST /api/b'], outcomes: ['ok', 'MOVED'] } };
    assert.deepEqual(differences(def, rec([run(), run('MOVED'), run()], ['POST /api/a {}', 'POST /api/a {}'])), []);
    assert.match(differences(def, rec([run(), run('COVERED')]))[0], /a run came to COVERED \(allowed: ok, MOVED\)/);
    assert.match(differences(def, rec([run()], ['POST /api/b {}']))[0], /1 x POST \/api\/b \(must never\)/);
    const listed = { expect: { outcomeList: ['ok', 'LOGOUT_CONTROL'], requests: [] } };
    assert.deepEqual(differences(listed, rec([run(), run('LOGOUT_CONTROL')])), []);
    assert.match(differences(listed, rec([run('LOGOUT_CONTROL'), run()]))[0], /the runs came to/);
});

test('the case table: every case has an id of its own, a page, a way to run (steps or runs) and something it expects; hooks are functions', () => {
    const ids = CASES.map((c) => c.id);
    assert.equal(new Set(ids).size, ids.length, 'an id twice');
    for (const c of CASES) {
        assert.ok(c.page.startsWith('/'), c.id);
        assert.ok(Array.isArray(c.steps) || Array.isArray(c.runs), `${c.id}: steps or runs`);
        assert.ok(c.expect && typeof c.expect === 'object', `${c.id}: expect`);
        for (const hook of ['check', 'dom', 'pre', 'post']) assert.ok(c[hook] === undefined || typeof c[hook] === 'function', `${c.id}.${hook}`);
        if (c.repeat) assert.ok(Array.isArray(c.steps) && Number.isInteger(c.repeat) && c.repeat > 1, `${c.id}: repeat`);
        if (!c.runs && !c.repeat) assert.equal(typeof c.expect.ok, 'boolean', `${c.id}: a single run says whether it is ok`);
    }
    for (const id of ['race-decoy-mc', 'race-rows-mc', 'type-focus-thief', 'closing-modal-second-confirm', 'dialog-stacking-contexts']) assert.ok(ids.includes(id), id);
});
