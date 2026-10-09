import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pageFactory, AAVID, OTHER_SHOP, SHOP, raw } from './qianchuan-write-helpers.mjs';
import { NEW_PKG, PKG, addPackage, newState, ok, packagePlatform, represent, runQc } from './qianchuan-tools2-helpers.mjs';

// The audience-package writes with the groups of the page's converter that the basic flow never carried. Through the PRODUCTION registry for
// the registered commands (create, update) and the commands hook for the ones that are not registered yet (copy).
const ids = { tagIn: '9300000000000511', tagOut: '9300000000000512', own: '9300000000000513', fanAccount: '9300000000000514' };
const complexAudience = () => ({
    audienceType: 0, locationType: 4, city: ['310000', '440300'], cityDivide: 0, district: 'select', areaReverse: false, qcLimitedRegion: 2, regionVer: 'region-fixture-1',
    gender: 2, age: [3, 4, 6], ecomGuestType: 1, platform: [1], ac: [1, 3, 7], autoExtendEnabled: 1, autoExtendTargets: ['region', 'age'],
    awemeFanCategories: [30051], awemeFanAccounts: [ids.fanAccount], awemeFanBehaviors: [2, 3], awemeFanTimeScope: 2,
    actionScene: [0, 1, 3], actionDays: 90, actionCategories: [30011], actionWords: [30021], interestCategories: [30031], interestWords: [30041], smartInterestAction: 0,
    customCrowdEnabled: 1, filterAwemeFansCount: 1000, filterAwemeAbnormalActive: 1, retargetingTags: [ids.tagIn], retargetingTagsExclude: [ids.tagOut],
});
const basicAudience = () => ({ audienceType: 0, district: 'all', qcLimitedRegion: 1, gender: 2, age: [3, 4], autoExtendEnabled: 0 });
const pkg = (audience, extra = {}) => ({ name: 'Fixture-pkg', desc: 'Synthetic', audience, ...extra });

function withSpec(spec, fn) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-tools2-'));
    const file = path.join(dir, 'spec.json');
    fs.writeFileSync(file, JSON.stringify(spec));
    return Promise.resolve(fn(file)).finally(() => fs.rmSync(dir, { recursive: true, force: true }));
}
const postOf = (f) => f.sent.find((x) => x.method === 'POST');

test('create with every group of the converter: the request is the spec plus marGoal, campaignType and the account — literally; the read-back verifies', async () => {
    const spec = pkg(complexAudience());
    await withSpec(spec, async (file) => {
        const s = newState(); const f = pageFactory(packagePlatform(s));
        const r = await runQc('audience-package-create', ['--spec', file, '--execute'], f);
        assert.equal(r.code, 0, r.err + r.out);
        assert.equal(postOf(f).body, JSON.stringify({ ...spec, marGoal: 0, campaignType: 1, aavid: AAVID }), 'the body text is exactly the spec (its key order) with the three additions');
        const d = r.json();
        assert.equal(d.items[0].outcome, 'VERIFIED_SUCCESS');
        assert.equal(d.platformWrites, 1); assert.equal(s.writes.length, 1);
        assert.deepEqual(d.readBack.differences, []); assert.equal(d.readBack.equal, true);
        assert.equal(d.createdId, NEW_PKG); assert.match(d.cleanup, new RegExp(NEW_PKG));
        assert.equal(f.made, f.closed);
        assert.deepEqual(Object.keys(d.platformCodes).sort(), ['2030', '4037', '4038', '4039', '4040', '4042']);
    });
});

test('the basic flow is byte for byte what it was: create and update bodies are the spec text with the same additions', async () => {
    const basic = pkg(basicAudience());
    await withSpec(basic, async (file) => {
        const s = newState(); const f = pageFactory(packagePlatform(s));
        assert.equal((await runQc('audience-package-create', ['--spec', file, '--execute'], f)).code, 0);
        assert.equal(postOf(f).body, `{"name":"Fixture-pkg","desc":"Synthetic","audience":{"audienceType":0,"district":"all","qcLimitedRegion":1,"gender":2,"age":[3,4],"autoExtendEnabled":0},"marGoal":0,"campaignType":1,"aavid":"${AAVID}"}`);
        const s2 = newState(); addPackage(s2, { audience: { ...basicAudience(), gender: 1 } });
        const f2 = pageFactory(packagePlatform(s2));
        const r2 = await runQc('audience-package-update', ['--id', PKG, '--spec', file, '--execute'], f2);
        assert.equal(r2.code, 0, r2.err + r2.out);
        assert.equal(postOf(f2).body, `{"name":"Fixture-pkg","desc":"Synthetic","audience":{"audienceType":0,"district":"all","qcLimitedRegion":1,"gender":2,"age":[3,4],"autoExtendEnabled":0},"pkgId":"${PKG}","aavid":"${AAVID}"}`);
    });
});

test('a reversed region list goes out as the spec carries it (with its regionVer) and is read back as the same list', async () => {
    const spec = pkg({ audienceType: 0, locationType: 1, city: ['110000', '120000', '130000'], cityDivide: 0, district: 'select', areaReverse: true, regionVer: 'region-fixture-1', autoExtendEnabled: 0 });
    await withSpec(spec, async (file) => {
        const s = newState(); const f = pageFactory(packagePlatform(s));
        const r = await runQc('audience-package-create', ['--spec', file, '--execute'], f);
        assert.equal(r.code, 0, r.err + r.out);
        assert.deepEqual(JSON.parse(postOf(f).body).audience.city, ['110000', '120000', '130000']);
        assert.equal(JSON.parse(postOf(f).body).audience.areaReverse, true);
        assert.equal(r.json().items[0].outcome, 'VERIFIED_SUCCESS');
    });
});

test('the representations the page\'s own reader treats as the same verify, and the result lists each with its evidence grade', async () => {
    const spec = pkg(complexAudience());
    await withSpec(spec, async (file) => {
        const s = newState();
        s.represent = (a) => ({ ...represent(a), actionDays: String(a.actionDays), actionScene: a.actionScene.map(String), smartInterestAction: '0', awemeFanTimeScope: 30,
            filterAwemeFansCount: '1000', filterAwemeAbnormalActive: true });
        const f = pageFactory(packagePlatform(s));
        const r = await runQc('audience-package-create', ['--spec', file, '--execute'], f);
        assert.equal(r.code, 0, r.err + r.out);
        const d = r.json();
        assert.equal(d.items[0].outcome, 'VERIFIED_SUCCESS');
        assert.ok(d.readBack.normalizations.some((n) => n.startsWith('A:')) && d.readBack.normalizations.some((n) => n.startsWith('B:')));
        assert.ok(d.readBack.normalizations.some((n) => /awemeFanTimeScope/.test(n)));
    });
});

test('a value the platform changed that nothing evidences is NOT verified: ACCEPTED_UNVERIFIED with the field named, exit 1, one write', async () => {
    const spec = pkg(complexAudience());
    for (const [label, change, field] of [
        ['a lookback the request did not ask for', (a) => ({ ...a, actionDays: 30 }), 'actionDays'],
        ['a scene dropped', (a) => ({ ...a, actionScene: [0, 1] }), 'actionScene'],
        ['an id of another JSON type', (a) => ({ ...a, actionCategories: a.actionCategories.map(String) }), 'actionCategories'],
        ['a server default nobody asked for', (a) => ({ ...a, someServerDefault: 1 }), 'someServerDefault'],
        ['a crowd swapped between include and exclude', (a) => ({ ...a, retargetingTags: a.retargetingTagsExclude, retargetingTagsExclude: a.retargetingTags }), 'retargetingTags'],
    ]) {
        await withSpec(spec, async (file) => {
            const s = newState();
            s.represent = (a) => change(represent(a));
            const f = pageFactory(packagePlatform(s));
            const r = await runQc('audience-package-create', ['--spec', file, '--execute'], f);
            assert.equal(r.code, 1, `${label}: ${r.err}`);
            const d = r.json();
            assert.notEqual(d.items[0].outcome, 'VERIFIED_SUCCESS', label);
            assert.equal(d.readBack.equal, false); assert.ok(d.readBack.differences.some((x) => x.field === field), label);
            assert.equal(s.writes.length, 1, `${label}: never re-sent`);
            assert.equal(f.made, f.closed);
        });
    }
});

test('update preview: what differs between the stored package and the spec is listed, nothing is written', async () => {
    const spec = pkg(complexAudience());
    await withSpec(spec, async (file) => {
        const s = newState(); addPackage(s, { audience: basicAudience() });
        const f = pageFactory(packagePlatform(s));
        const r = await runQc('audience-package-update', ['--id', PKG, '--spec', file], f);
        assert.equal(r.code, 0, r.err);
        const d = r.json();
        assert.equal(d.items[0].outcome, 'PREVIEW'); assert.equal(d.platformWrites, 0); assert.equal(s.writes.length, 0);
        const fields = d.changes.map((c) => c.field);
        for (const expected of ['actionDays', 'awemeFanCategories', 'customCrowdEnabled', 'ecomGuestType', 'city']) assert.ok(fields.includes(expected), expected);
        assert.equal(d.request.method, 'POST');
        assert.equal(f.made, f.closed);
    });
});

test('a spec the page would not accept is refused before any transport exists', async () => {
    const good = complexAudience();
    const bads = [
        (a) => { a.actionDays = 31; }, (a) => { a.actionCategories = []; a.actionWords = []; }, (a) => { a.awemeFanTimeScope = 7; }, (a) => { a.filterAwemeFansCount = 500; },
        (a) => { a.ecomGuestType = 5; }, (a) => { a.smartInterestAction = 1; }, (a) => { delete a.customCrowdEnabled; },
        (a) => { a.areaReverse = true; delete a.regionVer; },
    ];
    for (const edit of bads) {
        const a = structuredClone(good); edit(a);
        await withSpec(pkg(a), async (file) => {
            const f = pageFactory(() => assert.fail('no request'));
            const r = await runQc('audience-package-create', ['--spec', file, '--execute'], f);
            assert.equal(r.code, 2, r.err + r.out);
            assert.equal(f.made, 0);
        });
    }
});

test('the platform\'s refusal keeps its own words and code (4037: the targeting equals an existing package); nothing is retried', async () => {
    const spec = pkg(basicAudience());
    await withSpec(spec, async (file) => {
        const s = newState();
        const f = pageFactory(packagePlatform(s, ({ method, url }) => {
            if (method === 'POST' && url.pathname.endsWith('/createAudiencePackage')) { s.writes.push({ refused: true }); return { status_code: 4037, message: 'duplicate targeting', data: { conflictAudiencePackageName: 'other' } }; }
            return undefined;
        }));
        const r = await runQc('audience-package-create', ['--spec', file, '--execute'], f);
        assert.equal(r.code, 1);
        const d = r.json();
        assert.equal(d.items[0].outcome, 'FAILED'); assert.match(d.items[0].detail, /4037/); assert.match(d.items[0].detail, /duplicate targeting/);
        assert.equal(s.writes.length, 1);
        assert.match(d.platformCodes['4037'], /conflictAudiencePackageName/);
    });
});

// ---------------------------------------------------------------------------------------------------------------------
// audience-package-copy (not registered yet: the commands hook)

test('copy: preview reads the source, converts it the page\'s way and shows the request; nothing is written', async () => {
    const s = newState(); addPackage(s, { audience: represent(basicAudience()) });
    const f = pageFactory(packagePlatform(s));
    const r = await runQc('audience-package-copy', ['--source', PKG], f);
    assert.equal(r.code, 0, r.err + r.out);
    const d = r.json();
    assert.equal(d.items[0].outcome, 'PREVIEW'); assert.equal(d.platformWrites, 0); assert.equal(s.writes.length, 0);
    assert.equal(d.requested.name, 'Fixture-pkg-1'); assert.equal(d.requested.desc, 'Synthetic');
    assert.deepEqual(d.requested.audience, { audienceType: 2, district: 'all', qcLimitedRegion: 1, gender: 2, age: [3, 4], autoExtendEnabled: 0 });
    assert.equal(d.copy.sourceId, PKG); assert.ok(d.copy.normalizations.length > 0);
    assert.equal(f.made, f.closed);
});

test('copy: a run creates the copy once and reads it back; the source is untouched and the cleanup line names the copy', async () => {
    const s = newState(); addPackage(s, { audience: represent(basicAudience()) });
    const f = pageFactory(packagePlatform(s));
    const r = await runQc('audience-package-copy', ['--source', PKG, '--name', 'Fixture-copy', '--desc', 'copy', '--execute'], f);
    assert.equal(r.code, 0, r.err + r.out);
    const d = r.json();
    assert.equal(d.items[0].outcome, 'VERIFIED_SUCCESS'); assert.equal(s.writes.length, 1);
    assert.equal(s.writes[0].path.endsWith('/createAudiencePackage'), true);
    assert.equal(s.writes[0].body.name, 'Fixture-copy'); assert.equal(s.writes[0].body.desc, 'copy');
    assert.equal(s.packages.length, 2); assert.equal(s.packages[0].name, 'Fixture-pkg');
    assert.match(d.cleanup, new RegExp(`audience-package-delete --id ${NEW_PKG}`));
    assert.equal(f.made, f.closed);
});

test('copy of a package with every group: the converted audience equals the stored one, the copy verifies', async () => {
    const stored = represent(complexAudience());
    const s = newState(); addPackage(s, { audience: complexAudience() });
    s.represent = represent;
    const f = pageFactory(packagePlatform(s));
    const r = await runQc('audience-package-copy', ['--source', PKG, '--execute'], f);
    assert.equal(r.code, 0, r.err + r.out);
    const sent = JSON.parse(postOf(f).body);
    assert.equal(sent.name, 'Fixture-pkg-1');
    assert.equal(sent.audience.actionDays, stored.actionDays); assert.deepEqual(sent.audience.actionScene, [0, 1, 3]);
    assert.equal(sent.audience.gender, 2, 'the text gender is read as the number the form sends');
    assert.equal(r.json().items[0].outcome, 'VERIFIED_SUCCESS');
});

test('copy is refused, before anything is sent, when the page\'s own conversion would not reproduce the source', async () => {
    const s = newState(); addPackage(s, { audience: complexAudience() });
    s.represent = (a) => ({ ...represent(a), someServerDefault: 7 });
    const f = pageFactory(packagePlatform(s));
    const r = await runQc('audience-package-copy', ['--source', PKG, '--execute'], f);
    assert.equal(r.code, 2, r.err + r.out);
    assert.match(r.err, /someServerDefault/);
    assert.equal(s.writes.length, 0); assert.equal(f.made, f.closed);
});

test('copy: usage errors (the source, a name or description the page refuses) come before any transport', async () => {
    for (const argv of [[], ['--source', '007'], ['--source', PKG, '--name', 'x'.repeat(41)], ['--source', PKG, '--name', ''], ['--source', PKG, '--desc', 'y'.repeat(101)], ['--source', PKG, '--aavid', 'x']]) {
        const f = pageFactory(() => assert.fail('no request'));
        const r = await runQc('audience-package-copy', argv, f);
        assert.equal(r.code, 2, `${argv.join(' ')}: ${r.err}`); assert.equal(f.made, 0);
    }
});

test('copy: a missing source, a default name that is too long, and a name that is taken end without a write', async () => {
    let s = newState();
    let f = pageFactory(packagePlatform(s));
    let r = await runQc('audience-package-copy', ['--source', PKG], f);
    assert.equal(r.code, 2); assert.match(r.err, /not in the complete package list/); assert.equal(f.made, f.closed);
    s = newState(); addPackage(s, { name: 'n'.repeat(40), audience: represent(basicAudience()) });
    f = pageFactory(packagePlatform(s));
    r = await runQc('audience-package-copy', ['--source', PKG], f);
    assert.equal(r.code, 2); assert.match(r.err, /--name/); assert.equal(s.writes.length, 0); assert.equal(f.made, f.closed);
    s = newState(); addPackage(s, { audience: represent(basicAudience()) });
    f = pageFactory(packagePlatform(s));
    r = await runQc('audience-package-copy', ['--source', PKG, '--name', 'Fixture-pkg', '--execute'], f);
    assert.equal(r.code, 1); assert.equal(s.writes.length, 0); assert.equal(r.json().items[0].outcome, 'FAILED');
    assert.match(r.json().items[0].detail, /same-name/);
});

test('copy over HTTP is refused before a transport, like every write', async () => {
    const f = { make: () => assert.fail('no transport') };
    const r = await runQc('audience-package-copy', ['--source', PKG, '--transport', 'http', '--execute'], f);
    assert.equal(r.code, 2, r.err);
});

test('copy: a lost answer is never re-sent and the found copy is only observed', async () => {
    const s = newState(); addPackage(s, { audience: represent(basicAudience()) });
    const f = pageFactory(packagePlatform(s, ({ method, url }) => {
        if (method === 'POST' && url.pathname.endsWith('/createAudiencePackage')) {
            s.packages.push({ id: NEW_PKG, name: 'Fixture-pkg-1', desc: 'Synthetic', audience: represent(basicAudience()), linked: [] });
            s.writes.push({ path: url.pathname, lost: true });
            throw new Error('the page lost the connection');
        }
        return undefined;
    }));
    const r = await runQc('audience-package-copy', ['--source', PKG, '--execute'], f);
    assert.equal(s.writes.length, 1);
    assert.notEqual(r.json().items[0].outcome, 'VERIFIED_SUCCESS');
    assert.equal(r.code, 1);
});

test('ok() answers are the shape the platform\'s answers have: a plain sanity check of the fixture', () => {
    assert.deepEqual(ok({ a: 1 }), { status_code: 0, message: 'success', data: { a: 1 } });
});

test('a result says how sure the tool is of the very spec it ran: the live-verified keys and the page-code-only ones', async () => {
    await withSpec(pkg(basicAudience()), async (file) => {
        const f = pageFactory(packagePlatform(newState()));
        const d = (await runQc('audience-package-create', ['--spec', file], f)).json();
        assert.deepEqual(d.fieldEvidence.liveVerified, ['audienceType', 'district', 'qcLimitedRegion', 'gender', 'age', 'autoExtendEnabled']);
        assert.deepEqual(d.fieldEvidence.pageCodeOnly, []);
    });
    await withSpec(pkg(complexAudience()), async (file) => {
        const f = pageFactory(packagePlatform(newState()));
        const d = (await runQc('audience-package-create', ['--spec', file], f)).json();
        // by KEY AND VALUE: this spec uses the key names of the verified set with values nobody ran (district select, qcLimitedRegion 2, smart extension on, an age code 6)
        assert.deepEqual(d.fieldEvidence.liveVerified.sort(), ['audienceType', 'gender']);
        for (const k of ['district', 'qcLimitedRegion', 'autoExtendEnabled', 'age', 'locationType', 'city', 'ecomGuestType', 'actionDays', 'awemeFanBehaviors', 'customCrowdEnabled', 'filterAwemeFansCount', 'smartInterestAction']) assert.ok(d.fieldEvidence.pageCodeOnly.includes(k), k);
        assert.match(d.fieldEvidence.note, /never answered/);
    });
});

test('copy is refused, before anything is sent, when the stored package is in a shape the page does not read (manual mode without its lists, fans without lists, extension without targets)', async () => {
    const stored = represent(complexAudience());
    const broken = [
        (a) => { delete a.actionWords; }, (a) => { a.interestCategories = 'x'; }, (a) => { delete a.actionScene; delete a.smartInterestAction; a.smartInterestAction = 0; },
        (a) => { delete a.awemeFanAccounts; }, (a) => { a.awemeFanCategories = null; }, (a) => { delete a.autoExtendTargets; },
    ];
    for (const edit of broken) {
        const audience = structuredClone(stored); edit(audience);
        const s = newState(); addPackage(s, { audience });
        s.represent = (a) => a; // the stored package is served as it is
        const f = pageFactory(packagePlatform(s));
        const r = await runQc('audience-package-copy', ['--source', PKG, '--execute'], f);
        assert.notEqual(r.code, 0, JSON.stringify(audience));
        assert.equal(s.writes.length, 0); assert.equal(f.made, f.closed);
    }
});

// the rest of the write matrix of test/write-reference.test.mjs for copy (the shared create flow, reached through a spec read from the source)
const copyState = (extra = {}) => { const s = newState(extra); addPackage(s, { audience: represent(basicAudience()) }); return s; };
const seen = (f) => f.sent.map((x) => `${x.method} ${x.path}`);

test('copy: an empty 200 is not an answer; the copy the platform made is only observed (exit 1, one write, cleanup names it)', async () => {
    const s = copyState({ emptyAnswer: true }); const f = pageFactory(packagePlatform(s));
    const r = await runQc('audience-package-copy', ['--source', PKG, '--execute'], f);
    assert.equal(r.code, 1, r.err); assert.equal(s.writes.length, 1);
    assert.equal(r.json().items[0].outcome, 'OBSERVED_DESIRED_STATE'); assert.match(r.json().items[0].detail, /not JSON|empty body/);
    assert.match(r.json().cleanup, new RegExp(NEW_PKG));
});

test('copy: the platform accepts and creates nothing: never a success, never re-sent, no cleanup line to give', async () => {
    const s = copyState({ noCreate: true }); const f = pageFactory(packagePlatform(s));
    const r = await runQc('audience-package-copy', ['--source', PKG, '--execute'], f);
    assert.equal(s.writes.length, 1); assert.equal(f.sent.filter((x) => x.method === 'POST').length, 1);
    assert.notEqual(r.code, 0, 'no success without a new object'); assert.equal(s.packages.length, 1);
    assert.doesNotMatch(r.out, /"outcome": ?"VERIFIED_SUCCESS"/);
});

test('copy: the platform refuses (its words stay), a wall in the answer stops the run (76), a login answer stops it (77)', async () => {
    let s = copyState();
    let r = await runQc('audience-package-copy', ['--source', PKG, '--execute'], pageFactory(packagePlatform(s, ({ method, url }) => (method === 'POST' && url.pathname.endsWith('/createAudiencePackage')
        ? { status_code: 4037, message: 'same targeting as an existing package', data: { conflictAudiencePackageName: 'Other-pkg' } } : undefined))));
    assert.equal(r.code, 1); assert.equal(r.json().items[0].outcome, 'FAILED'); assert.match(r.json().items[0].detail, /4037/); assert.match(r.json().items[0].detail, /same targeting/);
    s = copyState();
    const wall = pageFactory(packagePlatform(s, ({ method, url }) => (method === 'POST' && url.pathname.endsWith('/createAudiencePackage') ? raw({ sent: true, status: 429, contentType: 'application/json', text: '{}' }) : undefined)));
    r = await runQc('audience-package-copy', ['--source', PKG, '--execute'], wall);
    assert.equal(r.code, 76, r.err); assert.equal(r.json().stop.kind, 'wall'); assert.equal(wall.sent.filter((x) => x.method === 'POST').length, 1); assert.equal(wall.made, wall.closed);
    s = copyState();
    r = await runQc('audience-package-copy', ['--source', PKG, '--execute'], pageFactory(packagePlatform(s, ({ method, url }) => (method === 'POST' && url.pathname.endsWith('/createAudiencePackage')
        ? { status_code: 2100, message: '登录已过期，请重新登录', data: null } : undefined))));
    assert.equal(r.code, 77, r.err);
});

test('copy: the upgraded create needs no native Tools CSRF protection (as the real basic flow showed); the legacy one refuses before the POST without it; another login is 79 and nothing else is sent', async () => {
    const s0 = copyState(); const f0 = pageFactory(packagePlatform(s0), { toolsSdk: false });
    const up = await runQc('audience-package-copy', ['--source', PKG, '--execute'], f0);
    assert.equal(up.code, 0, up.err + up.out); assert.equal(s0.writes.length, 1, 'a path under /ad/api/creation/ is not protected by the Tools CSRF');
    for (const execute of [false, true]) {
        const s = copyState(); const f = pageFactory(packagePlatform(s), { toolsSdk: false });
        const r = await runQc('audience-package-copy', ['--source', PKG, '--api', 'legacy', ...(execute ? ['--execute'] : [])], f);
        assert.equal(s.writes.length, 0);
        if (execute) { assert.equal(r.code, 1); assert.match(r.out + r.err, /native Tools CSRF/); assert.equal(f.sent.filter((x) => x.method === 'POST').length, 0); } else assert.equal(r.code, 0, r.err);
    }
    const s = copyState(); const f = pageFactory(packagePlatform(s));
    const r = await runQc('audience-package-copy', ['--source', PKG, '--execute', '--expect-shop-id', OTHER_SHOP], f);
    assert.equal(r.code, 79, r.err); assert.deepEqual(seen(f), ['GET /ad/api/v1/account/user/info']); assert.equal(s.writes.length, 0);
});

test('copy for real with the identity check: identity first, then the reads, ONE write, the read-back; restore is empty on purpose (a create is undone by deleting it)', async () => {
    const s = copyState(); const f = pageFactory(packagePlatform(s));
    const r = await runQc('audience-package-copy', ['--source', PKG, '--execute', '--expect-shop-id', SHOP, '--expect-aavid', AAVID], f);
    assert.equal(r.code, 0, r.err + r.out);
    assert.equal(seen(f)[0], 'GET /ad/api/v1/account/user/info'); assert.equal(r.json().transport.identity.verdict, 'MATCH');
    assert.equal(f.sent.filter((x) => x.method === 'POST').length, 1); assert.deepEqual(r.json().restore, []);
    assert.ok(seen(f).lastIndexOf('POST /ad/api/creation/v1/targetPkg/createAudiencePackage') < seen(f).lastIndexOf('GET /ad/api/creation/agw/targetPkg/getPkgList'), 'the read-back comes after the write');
});

// ---------------------------------------------------------------------------------------------------------------------
// --as-spec for a package, and the edit loop

test('audience-package-detail --as-spec prints the spec that saves the stored package unchanged, then update changes one field and verifies', async () => {
    const s = newState(); addPackage(s, { audience: complexAudience() }); s.represent = represent;
    const d = await runQc('audience-package-detail', ['--id', PKG, '--as-spec'], pageFactory(packagePlatform(s)));
    assert.equal(d.code, 0, d.err);
    const a = d.json().asSpec;
    assert.deepEqual(a.problems, []); assert.equal(a.conversion.equal, true);
    assert.equal(a.spec.name, 'Fixture-pkg'); assert.equal(a.spec.audience.gender, 2, 'the text the platform stores is the number the form sends');
    assert.deepEqual(a.spec.audience.actionScene, [0, 1, 3]); assert.equal(a.spec.audience.actionDays, 90);
    assert.equal('asSpec' in (await runQc('audience-package-detail', ['--id', PKG], pageFactory(packagePlatform(s)))).json(), false);
    const bad = pageFactory(() => assert.fail('no request'));
    assert.equal((await runQc('audience-package-ads', ['--id', PKG, '--as-spec'], bad)).code, 2); assert.equal(bad.made, 0);
    // the edit loop
    const edited = { ...a.spec, audience: { ...a.spec.audience, gender: 1 } };
    await withSpec(edited, async (file) => {
        const preview = await runQc('audience-package-update', ['--id', PKG, '--spec', file], pageFactory(packagePlatform(s)));
        assert.equal(preview.code, 0, preview.err); assert.deepEqual(preview.json().changes.map((x) => x.field), ['gender']);
        const r = await runQc('audience-package-update', ['--id', PKG, '--spec', file, '--execute'], pageFactory(packagePlatform(s)));
        assert.equal(r.code, 0, r.err + r.out); assert.equal(r.json().items[0].outcome, 'VERIFIED_SUCCESS'); assert.equal(s.writes.length, 1);
        assert.equal(s.writes[0].body.audience.gender, 1); assert.equal(s.writes[0].body.pkgId, PKG);
    });
});

test('--as-spec on a stored package the page\'s conversion would not reproduce says so and still prints what it could', async () => {
    const s = newState(); addPackage(s, { audience: complexAudience() }); s.represent = (a) => ({ ...represent(a), someServerDefault: 7 });
    const d = await runQc('audience-package-detail', ['--id', PKG, '--as-spec'], pageFactory(packagePlatform(s)));
    assert.equal(d.code, 0, d.err);
    assert.equal(d.json().asSpec.conversion.equal, false); assert.match(d.json().asSpec.problems.join(' | '), /someServerDefault/);
    assert.ok(d.json().asSpec.candidate, 'the candidate is given, the problems say why it is not a spec to write');
});

// ---------------------------------------------------------------------------------------------------------------------
// the fix round after the independent reviews

const regionalAudience = () => ({ audienceType: 0, district: 'county', locationType: 4, city: ['110101'], cityDivide: 0, areaReverse: false, qcLimitedRegion: 2, gender: 1, age: [3], autoExtendEnabled: 1, autoExtendTargets: ['region'] });
const LIVE_SCOPE = /standalone basic packages/;

test('the evidence of a definition write follows its spec: the live-verified spec keeps the live evidence byte for byte; any key or value no real write carried makes it grade B and not live-verified (create, update, preview and run)', async () => {
    for (const execute of [false, true]) {
        // the spec of the live runs
        await withSpec(pkg(basicAudience()), async (file) => {
            const d = (await runQc('audience-package-create', ['--spec', file, ...(execute ? ['--execute'] : [])], pageFactory(packagePlatform(newState())))).json();
            assert.deepEqual(d.evidence, { grade: 'A+B', nativeWriteCaptured: true, liveWriteVerified: true, source: 'docs/QIANCHUAN-TOOLS.md',
                scope: '2026-09-30: standalone basic packages; create/update/delete and independent read-back; no linked-plan propagation or legacy API acceptance' });
            assert.deepEqual(d.fieldEvidence.pageCodeOnly, []);
        });
        // a regional spec, a complex spec, and a basic spec with one value nobody ran
        for (const [label, audience] of [['regional', regionalAudience()], ['complex', complexAudience()], ['qcLimitedRegion 2', { ...basicAudience(), qcLimitedRegion: 2 }], ['smart extension', { ...basicAudience(), autoExtendEnabled: 1, autoExtendTargets: ['age'] }],
            ['age code 2', { ...basicAudience(), age: [2] }]]) {
            await withSpec(pkg(audience), async (file) => {
                const create = (await runQc('audience-package-create', ['--spec', file, ...(execute ? ['--execute'] : [])], pageFactory(packagePlatform(newState())))).json();
                assert.deepEqual([create.evidence.grade, create.evidence.nativeWriteCaptured, create.evidence.liveWriteVerified], ['B', false, false], `${label}: create`);
                assert.match(create.evidence.scope, /pageCodeOnly/); assert.ok(create.fieldEvidence.pageCodeOnly.length > 0, label);
                const s = newState(); addPackage(s, { audience: basicAudience() });
                const update = (await runQc('audience-package-update', ['--id', PKG, '--spec', file, ...(execute ? ['--execute'] : [])], pageFactory(packagePlatform(s)))).json();
                assert.deepEqual([update.evidence.grade, update.evidence.nativeWriteCaptured, update.evidence.liveWriteVerified], ['B', false, false], `${label}: update`);
            });
        }
    }
    // the request of a basic spec is untouched by any of this; a delete has no spec and keeps what it had (its request was verified live)
    const s = newState(); addPackage(s, { audience: complexAudience() });
    const del = (await runQc('audience-package-delete', ['--id', PKG], pageFactory(packagePlatform(s)))).json();
    assert.deepEqual([del.evidence.grade, del.evidence.liveWriteVerified], ['A+B', true]); assert.match(del.evidence.scope, LIVE_SCOPE);
});

test('the legacy API was never run for real: its evidence stays grade B whatever the spec', async () => {
    await withSpec(pkg(basicAudience()), async (file) => {
        const d = (await runQc('audience-package-create', ['--spec', file, '--api', 'legacy'], pageFactory(packagePlatform(newState())))).json();
        assert.deepEqual([d.evidence.grade, d.evidence.nativeWriteCaptured, d.evidence.liveWriteVerified], ['B', false, false]);
    });
});

test('a copy is never live-verified (none was ever run against the real platform), whatever its audience; the result says what is and is not known', async () => {
    for (const [label, audience] of [['basic', basicAudience()], ['regional', regionalAudience()], ['complex', complexAudience()]]) {
        for (const execute of [false, true]) {
            const s = newState(); addPackage(s, { audience }); // the fake serves it in the platform's representation (newState's default `represent`)
            const r = await runQc('audience-package-copy', ['--source', PKG, ...(execute ? ['--execute'] : [])], pageFactory(packagePlatform(s)));
            assert.equal(r.code, 0, `${label}: ${r.err}${r.out}`);
            const d = r.json();
            assert.deepEqual([d.evidence.grade, d.evidence.nativeWriteCaptured, d.evidence.liveWriteVerified], ['B', false, false], label);
            assert.match(d.evidence.scope, /audience-package-copy/); assert.match(d.evidence.scope, /refused it/);
            assert.ok(Array.isArray(d.fieldEvidence.liveVerified) && Array.isArray(d.fieldEvidence.pageCodeOnly), 'the per-key evidence of the copied audience is still given');
        }
    }
});

test('the help says the evidence is by value, and that the author-fan window pair is not cross-checked', async () => {
    for (const name of ['audience-package-create', 'audience-package-update']) {
        const out = (await runQc(name, ['--help'], { make: () => assert.fail('help is local') })).out;
        assert.match(out, /audienceType 0/); assert.match(out, /district all/); assert.match(out, /gender 1 or 2/); assert.match(out, /autoExtendEnabled 0/);
        assert.doesNotMatch(out, /Only the keys audienceType, district, qcLimitedRegion, gender, age and autoExtendEnabled were written/, 'the key-level sentence is gone');
        assert.match(out, /grade B/); assert.match(out, /liveWriteVerified false/);
        assert.match(out, /awemeFanTimeScope/); assert.match(out, /warnings/);
    }
});

test('the author-fan pair warning reaches the result of a create, and the spec is still sent', async () => {
    const audience = { ...basicAudience(), awemeFanCategories: [30051], awemeFanAccounts: [], awemeFanBehaviors: [24, 34], awemeFanTimeScope: 1 };
    await withSpec(pkg(audience), async (file) => {
        const s = newState(); const f = pageFactory(packagePlatform(s));
        const r = await runQc('audience-package-create', ['--spec', file, '--execute'], f);
        assert.equal(r.code, 0, r.err + r.out);
        const d = r.json();
        assert.equal(d.fieldEvidence.warnings.length, 1); assert.match(d.fieldEvidence.warnings[0], /60-day/);
        assert.equal(s.writes.length, 1);
    });
});

test('the description\'s emoji rule reaches create, update and copy: each is refused before anything is sent (a copy of a source whose description holds an emoji refuses rather than sends)', async () => {
    const emoji = 'has \u{1F600} in it';
    await withSpec(pkg(basicAudience(), { desc: emoji }), async (file) => {
        for (const argv of [['audience-package-create', '--spec', file, '--execute'], ['audience-package-update', '--id', PKG, '--spec', file, '--execute']]) {
            const f = pageFactory(() => assert.fail('no request'));
            const r = await runQc(argv[0], argv.slice(1), f);
            assert.equal(r.code, 2, `${argv[0]}: ${r.err}`); assert.match(r.err, /desc/); assert.match(r.err, /emoji/); assert.equal(f.made, 0);
        }
    });
    // --desc of a copy
    const bad = pageFactory(() => assert.fail('no request'));
    const usage = await runQc('audience-package-copy', ['--source', PKG, '--desc', emoji, '--execute'], bad);
    assert.equal(usage.code, 2, usage.err); assert.match(usage.err, /--desc/); assert.equal(bad.made, 0);
    // the source's own description
    const s = newState(); addPackage(s, { audience: represent(basicAudience()), desc: emoji });
    const f = pageFactory(packagePlatform(s));
    const r = await runQc('audience-package-copy', ['--source', PKG, '--execute'], f);
    assert.equal(r.code, 2, r.err + r.out); assert.match(r.err, /description/); assert.match(r.err, /--desc/); assert.match(r.err, /emoji/);
    assert.equal(s.writes.length, 0); assert.equal(f.sent.filter((x) => x.method === 'POST').length, 0); assert.equal(f.made, f.closed);
    // with a description of its own, the same source copies
    const again = await runQc('audience-package-copy', ['--source', PKG, '--desc', 'clean text', '--execute'], pageFactory(packagePlatform(s)));
    assert.equal(again.code, 0, again.err + again.out); assert.equal(s.writes.length, 1); assert.equal(s.writes[0].body.desc, 'clean text');
    // --as-spec of such a stored package says so instead of failing
    const d = await runQc('audience-package-detail', ['--id', PKG, '--as-spec'], pageFactory(packagePlatform(s)));
    assert.equal(d.code, 0, d.err); assert.equal(d.json().asSpec.spec, null); assert.match(d.json().asSpec.problems.join(' | '), /emoji/);
});

test('copy of a package whose stored audience carries the platform\'s read-only regionDiffInfo: not refused (the page discards it), and the copy verifies', async () => {
    const stored = { audienceType: 0, district: 'select', locationType: 4, city: ['310000', '440300'], cityDivide: 0, areaReverse: false, qcLimitedRegion: 1, regionVer: 'region-fixture-1', gender: 2, autoExtendEnabled: 0 };
    const s = newState(); addPackage(s, { audience: stored });
    s.represent = (a) => ({ ...represent(a), regionDiffInfo: { hasDiffToLatestVer: true } });
    const f = pageFactory(packagePlatform(s));
    const r = await runQc('audience-package-copy', ['--source', PKG, '--execute'], f);
    assert.equal(r.code, 0, r.err + r.out);
    const d = r.json();
    assert.equal(d.items[0].outcome, 'VERIFIED_SUCCESS'); assert.equal(s.writes.length, 1);
    assert.equal('regionDiffInfo' in JSON.parse(postOf(f).body).audience, false, 'the tip is sent nowhere');
    assert.ok(d.copy.normalizations.some((x) => /regionDiffInfo/.test(x))); assert.ok(d.readBack.normalizations.some((x) => /regionDiffInfo/.test(x)));
    // and --as-spec reports no problem on it
    const det = await runQc('audience-package-detail', ['--id', PKG, '--as-spec'], pageFactory(packagePlatform(s)));
    assert.deepEqual(det.json().asSpec.problems, []); assert.equal(det.json().asSpec.conversion.equal, true);
});

test('copy --source-from pins the source the preview showed: the copy is made only while the source still has that fingerprint (a preview prints it, a drift is refused with nothing sent)', async () => {
    const s = newState(); addPackage(s, { audience: represent(basicAudience()) });
    const preview = (await runQc('audience-package-copy', ['--source', PKG], pageFactory(packagePlatform(s)))).json();
    const pin = preview.copy.sourceFingerprint;
    assert.match(pin, /^[a-f0-9]{64}$/); assert.equal(preview.copy.sourceFingerprintChecked, false);
    // the pin matches: a preview and a run both go through
    let r = await runQc('audience-package-copy', ['--source', PKG, '--source-from', pin], pageFactory(packagePlatform(s)));
    assert.equal(r.code, 0, r.err); assert.equal(r.json().copy.sourceFingerprintChecked, true); assert.equal(r.json().items[0].outcome, 'PREVIEW');
    const f = pageFactory(packagePlatform(s));
    r = await runQc('audience-package-copy', ['--source', PKG, '--source-from', pin, '--execute'], f);
    assert.equal(r.code, 0, r.err + r.out); assert.equal(s.writes.length, 1); assert.equal(r.json().items[0].outcome, 'VERIFIED_SUCCESS');
    // the source is edited by someone else between preview and run: nothing is sent, the message says to preview again
    const s2 = newState(); addPackage(s2, { audience: represent(basicAudience()) });
    const pin2 = (await runQc('audience-package-copy', ['--source', PKG], pageFactory(packagePlatform(s2)))).json().copy.sourceFingerprint;
    s2.packages[0].audience = represent({ ...basicAudience(), gender: 1 });
    for (const execute of [false, true]) {
        const f2 = pageFactory(packagePlatform(s2));
        const out = await runQc('audience-package-copy', ['--source', PKG, '--source-from', pin2, ...(execute ? ['--execute'] : [])], f2);
        assert.equal(out.code, 2, out.err + out.out); assert.match(out.err, /no longer matches/); assert.match(out.err, /preview again/i);
        assert.equal(s2.writes.length, 0); assert.equal(f2.sent.filter((x) => x.method === 'POST').length, 0); assert.equal(f2.made, f2.closed);
    }
    // a value that is not a fingerprint is a usage error before any transport
    for (const bad of ['abc', pin.toUpperCase(), pin.slice(1), '']) {
        const f3 = pageFactory(() => assert.fail('no request'));
        const out = await runQc('audience-package-copy', ['--source', PKG, '--source-from', bad], f3);
        assert.equal(out.code, 2, `"${bad}": ${out.err}`); assert.equal(f3.made, 0);
    }
    assert.match((await runQc('audience-package-copy', ['--help'], { make: () => assert.fail('local') })).out, /--source-from <sha256>/);
});

test('an update\'s result carries the stored package as the spec that would save it unchanged (restoreSpec), so there is something to go back to; the base note\'s currentValue is only a fingerprint', async () => {
    const before = complexAudience();
    const edited = { ...complexAudience(), gender: 1 };
    await withSpec(pkg(edited), async (file) => {
        for (const execute of [false, true]) {
            const s = newState(); addPackage(s, { audience: before }); s.represent = represent;
            const r = await runQc('audience-package-update', ['--id', PKG, '--spec', file, ...(execute ? ['--execute'] : [])], pageFactory(packagePlatform(s)));
            assert.equal(r.code, 0, r.err + r.out);
            const d = r.json();
            assert.ok(d.restoreSpec, 'an update result has restoreSpec'); assert.deepEqual(d.restoreSpec.problems, []);
            // the package as it was, as a spec the update command accepts (the platform stores audienceType 0 as 2 and the page's reader keeps what is stored)
            assert.deepEqual(d.restoreSpec.spec, pkg({ ...before, audienceType: 2 }));
            assert.match(d.restoreNote, /before/); assert.match(d.restoreNote, /not a rollback/); assert.match(d.restoreNote, /fingerprint/);
            assert.deepEqual(d.restore, [], 'the shared engine\'s restore list is unchanged');
            // the before state itself is still printed
            assert.equal(d.before.detail.audience.gender, '2');
            // and the restore spec really is an input the update command takes (a dry run of the way back)
            await withSpec(d.restoreSpec.spec, async (back) => {
                const s2 = newState(); addPackage(s2, { audience: edited }); s2.represent = represent;
                const pv = await runQc('audience-package-update', ['--id', PKG, '--spec', back], pageFactory(packagePlatform(s2)));
                assert.equal(pv.code, 0, pv.err); assert.deepEqual(pv.json().changes.map((c) => c.field), ['gender']);
            });
        }
    });
    // only updates have it
    await withSpec(pkg(basicAudience()), async (file) => {
        const c = (await runQc('audience-package-create', ['--spec', file], pageFactory(packagePlatform(newState())))).json();
        assert.equal('restoreSpec' in c, false);
    });
});

test('restoreSpec is informational: a stored package the page\'s conversion cannot reproduce still updates, and the problems are listed instead of failing the run', async () => {
    const s = newState(); addPackage(s, { audience: complexAudience() }); s.represent = (a) => ({ ...represent(a), someServerDefault: 7 });
    await withSpec(pkg({ ...basicAudience() }), async (file) => {
        const r = await runQc('audience-package-update', ['--id', PKG, '--spec', file], pageFactory(packagePlatform(s)));
        assert.equal(r.code, 0, r.err + r.out);
        const d = r.json();
        assert.equal(d.restoreSpec.conversion.equal, false); assert.match(d.restoreSpec.problems.join(' | '), /someServerDefault/);
        assert.equal(d.items[0].outcome, 'PREVIEW');
    });
});
