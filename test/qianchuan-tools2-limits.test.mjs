import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pageFactory } from './qianchuan-write-helpers.mjs';
import { PKG, addPackage, newState, packagePlatform, represent, runQc } from './qianchuan-tools2-helpers.mjs';
import { audiencePaths } from '../src/commands/qianchuan/tools-state.mjs';

// The account's package ceiling: the 定向包管理 page disables 新建定向包 and 复制 when the package count reaches the list answer's `upperLimit`
// (async_PkgManage @42066: Number(totalNum) >= Number(upperLimit)); editing, unlinking and deleting are not gated. The fake platform is the one of the links tests.
const basic = () => ({ audienceType: 0, district: 'all', qcLimitedRegion: 1, gender: 2, age: [3, 4], autoExtendEnabled: 0 });
const spec = { name: 'Fixture-new', desc: 'Synthetic', audience: basic() };
const withSpec = (value, fn) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-tools2-limit-'));
    const file = path.join(dir, 'spec.json');
    fs.writeFileSync(file, JSON.stringify(value));
    return Promise.resolve(fn(file)).finally(() => fs.rmSync(dir, { recursive: true, force: true }));
};
const stateWith = (count, extra = {}) => {
    const s = newState(extra);
    for (let i = 0; i < count; i += 1) addPackage(s, { id: `93000000000005${String(i).padStart(2, '0')}`, name: `Existing-${i}`, audience: basic() });
    return s;
};
const listReads = (f) => f.sent.filter((x) => x.method === 'GET' && x.path === audiencePaths('upgraded').list);

test('create at the ceiling: blocked in the preview and in a run, nothing is sent, the result says how many and what the limit was', async () => {
    await withSpec(spec, async (file) => {
        for (const execute of [false, true]) {
            const s = stateWith(3, { upperLimit: '3' }); const f = pageFactory(packagePlatform(s));
            const r = await runQc('audience-package-create', ['--spec', file, ...(execute ? ['--execute'] : [])], f);
            assert.equal(r.code, execute ? 1 : 0, r.err);
            const d = r.json();
            assert.deepEqual(d.packageLimit, { upperLimit: 3, count: 3, known: true, reached: true });
            assert.equal(d.items[0].blocked, true); assert.match(d.items[0].detail, /already has 3 of the 3 audience packages it may have/);
            assert.equal(s.writes.length, 0); assert.equal(d.platformWrites, 0); assert.equal(f.sent.filter((x) => x.method === 'POST').length, 0);
            if (execute) { assert.equal(d.items[0].outcome, 'FAILED'); assert.equal(d.items[0].notSent, true); }
            assert.equal(f.made, f.closed);
        }
    });
});

test('one below the ceiling creates; a limit the answer states as a JSON number counts like a string of digits', async () => {
    await withSpec(spec, async (file) => {
        for (const upperLimit of ['4', 4]) {
            const s = stateWith(3, { upperLimit }); const f = pageFactory(packagePlatform(s));
            const r = await runQc('audience-package-create', ['--spec', file, '--execute'], f);
            assert.equal(r.code, 0, r.err + r.out);
            assert.deepEqual(r.json().packageLimit, { upperLimit: 4, count: 3, known: true, reached: false });
            assert.equal(s.writes.length, 1); assert.equal(r.json().items[0].outcome, 'VERIFIED_SUCCESS');
        }
        const over = stateWith(5, { upperLimit: '3' }); // already above: still blocked, with both numbers
        const r = await runQc('audience-package-create', ['--spec', file], pageFactory(packagePlatform(over)));
        assert.deepEqual(r.json().packageLimit, { upperLimit: 3, count: 5, known: true, reached: true });
    });
});

test('a limit the answer does not give as a whole number is no evidence of a limit: nothing is blocked on it, and the result says it was not known', async () => {
    await withSpec(spec, async (file) => {
        for (const upperLimit of ['omit', null, '', 'many', -1, 1.5, '1e2', {}, [], true]) {
            const s = stateWith(3, { upperLimit }); const f = pageFactory(packagePlatform(s));
            const r = await runQc('audience-package-create', ['--spec', file, '--execute'], f);
            assert.equal(r.code, 0, `${JSON.stringify(upperLimit)}: ${r.err}`);
            assert.deepEqual(r.json().packageLimit, { upperLimit: null, count: 3, known: false, reached: false });
            assert.equal(s.writes.length, 1);
        }
    });
});

test('the ceiling is checked again at the send: a package that appeared in between and reached it stops the write (STATE_CONFLICT), nothing is sent', async () => {
    await withSpec(spec, async (file) => {
        const s = stateWith(1, { upperLimit: '2' });
        let reads = 0;
        const f = pageFactory(packagePlatform(s, ({ method, url }, state) => {
            if (method === 'GET' && url.pathname === audiencePaths('upgraded').list && (reads += 1) === 2) addPackage(state, { id: '9300000000000777', name: 'Appeared', audience: basic() });
            return undefined;
        }));
        const r = await runQc('audience-package-create', ['--spec', file, '--execute'], f);
        assert.equal(r.code, 1, r.err);
        assert.equal(r.json().items[0].outcome, 'STATE_CONFLICT'); assert.match(r.json().items[0].detail, /already has 2 of the 2 audience packages/);
        assert.equal(s.writes.length, 0); assert.ok(listReads(f).length >= 2);
    });
});

test('copy is a create and is gated the same way (the page disables 复制 at the ceiling)', async () => {
    for (const [limit, blocked] of [['2', true], ['3', false]]) {
        const s = stateWith(1, { upperLimit: limit }); addPackage(s, { id: PKG, name: 'Source-pkg', audience: represent(basic()) });
        const f = pageFactory(packagePlatform(s));
        const r = await runQc('audience-package-copy', ['--source', PKG, '--execute'], f);
        assert.equal(r.code, blocked ? 1 : 0, r.err + r.out);
        assert.equal(s.writes.length, blocked ? 0 : 1); assert.equal(r.json().packageLimit.reached, blocked);
        if (blocked) assert.match(r.json().items[0].detail, /already has 2 of the 2 audience packages/);
    }
});

test('editing and deleting are not gated by the ceiling, and their results carry no packageLimit', async () => {
    const s = stateWith(0, { upperLimit: '1' }); addPackage(s, { id: PKG, name: 'Only-pkg', audience: represent(basic()), linked: [] });
    await withSpec({ ...spec, name: 'Only-pkg', audience: { ...basic(), gender: 1 } }, async (file) => {
        const u = await runQc('audience-package-update', ['--id', PKG, '--spec', file, '--execute'], pageFactory(packagePlatform(s)));
        assert.equal(u.code, 0, u.err + u.out); assert.equal(u.json().packageLimit, undefined); assert.equal(u.json().items[0].outcome, 'VERIFIED_SUCCESS');
    });
    const d = await runQc('audience-package-delete', ['--id', PKG, '--execute'], pageFactory(packagePlatform(s)));
    assert.equal(d.code, 0, d.err + d.out); assert.equal(d.json().packageLimit, undefined);
});

test('the ceiling does not touch the byte-for-byte basic flow: below it the request is the spec text plus marGoal, campaignType and the account', async () => {
    await withSpec(spec, async (file) => {
        const s = stateWith(2, { upperLimit: '100' }); const f = pageFactory(packagePlatform(s));
        const r = await runQc('audience-package-create', ['--spec', file, '--execute'], f);
        assert.equal(r.code, 0, r.err + r.out);
        const post = f.sent.find((x) => x.method === 'POST');
        assert.equal(post.body, `{"name":"Fixture-new","desc":"Synthetic","audience":{"audienceType":0,"district":"all","qcLimitedRegion":1,"gender":2,"age":[3,4],"autoExtendEnabled":0},"marGoal":0,"campaignType":1,"aavid":"${JSON.parse(post.body).aavid}"}`);
    });
});

test('the help of the package writes states the ceiling and what the page says about synchronised plans', async () => {
    for (const name of ['audience-package-create', 'audience-package-update', 'audience-package-delete', 'audience-package-copy']) {
        const r = await runQc(name, ['--help'], { make: () => assert.fail('help is local') });
        assert.equal(r.code, 0, r.err); assert.match(r.out, new RegExp(`^dy qianchuan ${name} — `));
        if (name === 'audience-package-delete') { assert.match(r.out, /不影响计划中已有的定向设置/); assert.doesNotMatch(r.out, /allowMaxCount/); assert.doesNotMatch(r.out, /upperLimit/, 'a delete has nothing to do with the package ceiling'); }
        else if (name !== 'audience-package-copy') { assert.match(r.out, /upperLimit/); assert.match(r.out, /本次更新的内容将自动同步至已关联计划中/); assert.match(r.out, /不影响计划中已有的定向设置/); assert.doesNotMatch(r.out, /allowMaxCount/); }
        else { assert.match(r.out, /upperLimit/); assert.match(r.out, /复制/); }
    }
});
