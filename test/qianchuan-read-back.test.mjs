import { test } from 'node:test';
import assert from 'node:assert/strict';
import { READ_BACK_WAITS_MS, patientVerify, readPatiently, watchRefusal } from '../src/commands/qianchuan/read-back.mjs';
import { READ_BACK_WAITS_MS as FROM_ASSET_COMMON, readPatiently as READ_FROM_ASSET_COMMON } from '../src/commands/qianchuan/asset-common.mjs';

// The patient read-back every command whose proof may lag is built on (the first real runs of the asset commands read back at once and were told the old state). Nothing here touches a platform.
const recorder = () => { const waits = []; return { waits, pause: async (ms) => { waits.push(ms); } }; };

test('the waits are the documented ones, frozen, and asset-common still hands out the same things', () => {
    assert.deepEqual([...READ_BACK_WAITS_MS], [2500, 4000, 6000]);
    assert.ok(Object.isFrozen(READ_BACK_WAITS_MS));
    assert.equal(FROM_ASSET_COMMON, READ_BACK_WAITS_MS);
    assert.equal(READ_FROM_ASSET_COMMON, readPatiently);
});

test('patientVerify: the command\'s own verify runs again after the waits while ANY asked target still shows its value from before; the last map is the answer; onReads is told how many reads it took', async () => {
    const { waits, pause } = recorder();
    const plans = [{ id: 'a', current: 'old-a' }, { id: 'b', current: 'old-b' }];
    let n = 0;
    const seen = [];
    const verify = async (asked) => { n += 1; seen.push(asked); return new Map([['a', { v: n >= 2 ? 'new-a' : 'old-a' }], ['b', { v: n >= 3 ? 'new-b' : 'old-b' }]]); };
    const pending = (p, o) => o !== undefined && o.v === p.current;
    const reads = [];
    const map = await patientVerify(verify, pending, { pause, onReads: (r) => reads.push(r) })(plans);
    assert.equal(n, 3, 'a was settled after two reads, b after three: it waits for the slowest');
    assert.deepEqual(waits, [2500, 4000]);
    assert.deepEqual(reads, [3]);
    assert.equal(map.get('a').v, 'new-a');
    assert.equal(map.get('b').v, 'new-b');
    assert.ok(seen.every((a) => a === plans), 'every read asks about the same targets');
});

test('patientVerify: nothing pending → one read and no wait; never settled → every wait is used and the last map is still the answer', async () => {
    const r1 = recorder();
    let n = 0;
    const fresh = async () => { n += 1; return new Map([['a', { v: 'new' }]]); };
    const map = await patientVerify(fresh, (p, o) => o.v === p.current, { pause: r1.pause })([{ id: 'a', current: 'old' }]);
    assert.equal(n, 1);
    assert.deepEqual(r1.waits, []);
    assert.equal(map.get('a').v, 'new');
    const r2 = recorder();
    n = 0;
    const same = async () => { n += 1; return new Map([['a', { v: 'old', n }]]); };
    const reads = [];
    const last = await patientVerify(same, (p, o) => o.v === p.current, { pause: r2.pause, onReads: (x) => reads.push(x) })([{ id: 'a', current: 'old' }]);
    assert.equal(n, 4, 'one read more than there are waits');
    assert.deepEqual(r2.waits, [2500, 4000, 6000]);
    assert.deepEqual(reads, [4]);
    assert.equal(last.get('a').n, 4, 'the answer is the last read');
});

test('patientVerify: a target the read could not judge (no entry) is not waited for; a refusal is not waited for; an error of the read ends it', async () => {
    const { waits, pause } = recorder();
    let n = 0;
    const unjudged = async () => { n += 1; return new Map(); };
    await patientVerify(unjudged, (p, o) => o !== undefined && o.v === p.current, { pause })([{ id: 'a', current: 'old' }]);
    assert.equal(n, 1);
    assert.deepEqual(waits, []);
    n = 0;
    const still = async () => { n += 1; return new Map([['a', { v: 'old' }]]); };
    await patientVerify(still, (p, o) => o.v === p.current, { pause, refused: () => true })([{ id: 'a', current: 'old' }]);
    assert.equal(n, 1, 'the platform refused the write: nothing was applied, so nothing is waited for');
    assert.deepEqual(waits, []);
    let m = 0;
    const breaks = async () => { m += 1; if (m === 2) throw new Error('wall'); return new Map([['a', { v: 'old' }]]); };
    await assert.rejects(patientVerify(breaks, (p, o) => o.v === p.current, { pause })([{ id: 'a', current: 'old' }]), /wall/);
    assert.deepEqual(waits, [2500], 'one wait, then the read that failed: the error is the command\'s to report');
});

test('patientVerify takes a command\'s own schedule (`waits`: material-tags-set gives one): those waits, one read more than there are, or fewer when it settles; without one — or with `waits: undefined` — it is READ_BACK_WAITS_MS', async () => {
    const own = Object.freeze([100, 200, 300, 400]);
    let n = 0;
    const never = async () => { n += 1; return new Map([['a', { v: 'old' }]]); };
    const pending = (p, o) => o.v === p.current;
    const plans = [{ id: 'a', current: 'old' }];
    const r1 = recorder();
    const reads = [];
    const last = await patientVerify(never, pending, { pause: r1.pause, onReads: (x) => reads.push(x), waits: own })(plans);
    assert.equal(n, 5, 'one read more than there are waits');
    assert.deepEqual(r1.waits, [...own], 'every wait of its own schedule, in order, and none of the shared ones');
    assert.deepEqual(reads, [5]);
    assert.equal(last.get('a').v, 'old');
    // settled at the third read: two of its waits
    n = 0;
    const third = async () => { n += 1; return new Map([['a', { v: n >= 3 ? 'new' : 'old' }]]); };
    const r2 = recorder();
    await patientVerify(third, pending, { pause: r2.pause, waits: own })(plans);
    assert.deepEqual(r2.waits, [100, 200]);
    // no schedule: the shared one — the default stays what every other command waits
    for (const extra of [{}, { waits: undefined }]) {
        n = 0;
        const r3 = recorder();
        await patientVerify(never, pending, { pause: r3.pause, ...extra })(plans);
        assert.deepEqual(r3.waits, [...READ_BACK_WAITS_MS], JSON.stringify(extra));
        assert.deepEqual(r3.waits, [2500, 4000, 6000]);
        assert.equal(n, 4);
    }
});

test('patientVerify reads the refusal when the read-back runs, not when the verify was made', async () => {
    const { waits, pause } = recorder();
    const { flag, send } = watchRefusal(async () => { throw Object.assign(new Error('no'), { kind: 'refused' }); });
    const verify = patientVerify(async () => new Map([['a', { v: 'old' }]]), (p, o) => o.v === p.current, { pause, refused: () => flag.refused });
    await assert.rejects(send(), /no/);
    await verify([{ id: 'a', current: 'old' }]);
    assert.deepEqual(waits, []);
});

test('watchRefusal: only a REFUSED send sets the flag; every error, and every answer, passes through unchanged; a later good send does not clear it', async () => {
    const answer = { ok: 1 };
    const good = watchRefusal(async (x) => ({ ...answer, x }));
    assert.deepEqual(await good.send(7), { ok: 1, x: 7 });
    assert.equal(good.flag.refused, false);
    for (const [kind, expected] of [['refused', true], ['unknown', false], ['wall', false], ['not-sent', false], [undefined, false]]) {
        const boom = Object.assign(new Error(`boom ${kind}`), { kind });
        const w = watchRefusal(async () => { throw boom; });
        await assert.rejects(w.send(), (err) => err === boom, kind);
        assert.equal(w.flag.refused, expected, String(kind));
    }
    let calls = 0;
    const flaky = watchRefusal(async () => { calls += 1; if (calls === 1) throw Object.assign(new Error('x'), { kind: 'refused' }); return 'fine'; });
    await assert.rejects(flaky.send());
    assert.equal(flaky.flag.refused, true);
    assert.equal(await flaky.send(), 'fine');
    assert.equal(flaky.flag.refused, true, 'the flag is about a refusal that happened; a send after it does not undo it (one write per run)');
});
