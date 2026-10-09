import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { main, SITE_COMMANDS } from '../src/cli.mjs';
import { pageFactory, raw, lostConnection, AAVID } from './qianchuan-write-helpers.mjs';
import { audiencePaths, audienceMatches, RULE_BASE, AUD_BASE } from '../src/commands/qianchuan/tools-state.mjs';
import { audienceSpec, ruleSpec, readSpec } from '../src/commands/qianchuan/tools-spec.mjs';
import { AVAILABILITY_PATH } from '../src/commands/qianchuan/rule-availability.mjs';

const R = '9300000000000201', A = '9300000000000301', NEW = '9300000000000401';
const ruleFile = path.resolve('docs/examples/qianchuan-rule-spec.json');
const audFile = path.resolve('docs/examples/qianchuan-audience-spec.json');
const rule = () => JSON.parse(fs.readFileSync(ruleFile, 'utf8'));
const audience = () => JSON.parse(fs.readFileSync(audFile, 'utf8'));
const lower = (v) => Object.fromEntries(Object.entries(v).map(([k, x]) => [k[0].toLowerCase() + k.slice(1), x]));
function detail(spec) {
    return { ruleName: spec.Name, objectType: spec.ObjectType, executeLogic: spec.ExecuteLogic,
        conditions: spec.Conditions.map(lower), actions: spec.actions.map(lower), executeTime: lower(spec.ExecuteTime),
        noticeType: spec.NoticeType, noticeTerminals: spec.NoticeTerminals, noticeFrequencyRule: spec.NoticeFrequencyRule };
}
function initial(kind, creating = false) {
    const spec = kind === 'rule' ? rule() : audience();
    if (!creating) spec[kind === 'rule' ? 'Name' : 'name'] = 'Old-example';
    return { kind, id: kind === 'rule' ? R : A, exists: !creating, status: 2, spec, linked: kind === 'rule' ? [...spec.ObjectIds] : [], listReads: 0, writes: 0 };
}
const ok = (data) => ({ status_code: 0, message: 'success', data });
function platform(s, hook = () => undefined) {
    return async (request) => {
        const { url, method } = request, p = url.pathname;
        const { aavid: bodyAccount, ...bodyFields } = request.body ?? {};
        const body = request.body ? bodyFields : null;
        const custom = await hook(request, s); if (custom !== undefined) return custom;
        if (p === AVAILABILITY_PATH) return ok({ isForbid: false, isHitLiveR1GrayList: false, isHitLiveR1UgWhiteList: false, isHitLiveR1AwemeWhiteList: false });
        const isRule = s.kind === 'rule';
        const variants = ['legacy', 'upgraded'].map(audiencePaths);
        if (p === `${RULE_BASE}ruleList` || variants.some((x) => p === x.list)) {
            s.listReads += 1;
            const list = s.exists ? [isRule ? { ruleId: s.id, ruleName: s.spec.Name, status: s.status, bindObjectCount: String(s.linked.length) }
                : { id: s.id, name: s.spec.name }] : [];
            return ok({ [isRule ? 'ruleList' : 'audiencePackageInfos']: list, pagination: { totalNum: String(list.length) }, allowMaxCount: '100', advRuleCount: String(list.length) });
        }
        if (p === `${RULE_BASE}getRuleDetail`) {
            assert.equal(url.searchParams.get('RuleId'), s.id);
            return ok({ ruleInfo: { ruleId: s.id, ...detail(s.spec) } });
        }
        if (p === `${RULE_BASE}getRuleBindObjects`) return ok({ objectList: s.linked.map((objectId) => ({ objectId, objectType: s.spec.ObjectType })) });
        if (variants.some((x) => p === x.detail)) { assert.equal(url.searchParams.get('id'), s.id); return ok({ id: s.id, ...s.spec }); }
        if (p === `${AUD_BASE}adList`) return ok({ audiencePackageRelatedAds: s.linked.map((adId) => ({ adId })), pagination: { totalNum: String(s.linked.length) } });
        if (p === `${RULE_BASE}isRuleNameExist`) return ok({ isExisted: false });
        assert.equal(method, 'POST', p);
        assert.equal(url.searchParams.get('aavid'), AAVID);
        assert.equal(bodyAccount, AAVID, 'native Tools wrapper appends the account to POST data');
        assert.ok(request.headers['qc-auth']);
        assert.equal(++s.writes, 1, 'exactly one platform write');
        if (p.endsWith('deleteRule') || p.endsWith('/del')) s.exists = false;
        else if (p.endsWith('updateRuleStatus')) { assert.deepEqual(body, { ruleId: s.id, status: 1 }); s.status = body.status; }
        else {
            if (isRule) {
                const { RuleId, ...spec } = body;
                if (s.exists) assert.equal(RuleId, s.id); else assert.equal(RuleId, undefined);
                assert.ok(Array.isArray(spec.actions)); assert.equal(spec.Actions, undefined);
                s.spec = spec; s.linked = [...(spec.ObjectIds ?? [])];
            } else {
                const { pkgId, marGoal, campaignType, ...spec } = body;
                if (s.exists) { assert.equal(pkgId, s.id); assert.equal(marGoal, undefined); }
                else { assert.equal(marGoal, 0); assert.equal(campaignType, 1); }
                s.spec = spec;
            }
            if (!s.exists) s.id = NEW;
            s.exists = true;
        }
        if (s.lost) throw lostConnection();
        return ok(isRule ? { objectApplyResult: s.linked.map((objectId) => ({ objectId, applySuccess: true })) } : { audiencePackageId: s.id });
    };
}
async function run(command, argv, factory) {
    let out = '', err = '';
    const code = await main(['qianchuan', command, ...argv], { env: {}, makeTransport: factory.make,
        stdout: { write: (v) => { out += v; } }, stderr: { write: (v) => { err += v; } } });
    return { code, out, err, json: () => JSON.parse(out) };
}
const cases = [
    ['auto-rule-create', 'rule', 'create', ['--spec', ruleFile]],
    ['auto-rule-update', 'rule', 'update', ['--id', R, '--spec', ruleFile]],
    ['auto-rule-switch', 'rule', 'switch', ['--id', R, '--to', 'on']],
    ['auto-rule-delete', 'rule', 'delete', ['--id', R]],
    ['audience-package-create', 'audience', 'create', ['--spec', audFile]],
    ['audience-package-update', 'audience', 'update', ['--id', A, '--spec', audFile]],
    ['audience-package-delete', 'audience', 'delete', ['--id', A]],
];
test('Tools writes carry native CSRF only in the request header, not printed previews/results or ledger', async () => {
    const token = 'TEST-tools-secret', s = initial('audience');
    const f = pageFactory(platform(s, ({ method, headers }) => {
        if (method === 'POST') assert.equal(headers['X-CSRFToken'], token);
    }), { csrf: token });
    const r = await run('audience-package-delete', ['--id', A, '--execute'], f);
    assert.equal(r.code, 0, r.err + r.out);
    assert.doesNotMatch(r.out + r.err + JSON.stringify(f.ledger), /TEST-tools-secret/);
});
test('home tab without the native Tools CSRF SDK refuses before POST; preview remains available', async () => {
    for (const execute of [false, true]) {
        const s = initial('audience'), f = pageFactory(platform(s), { toolsSdk: false });
        const r = await run('audience-package-delete', ['--id', A, ...(execute ? ['--execute'] : [])], f);
        assert.equal(s.writes, 0);
        if (execute) assert.match(r.out + r.err, /native Tools CSRF/);
        else assert.equal(r.code, 0, r.err);
    }
});
for (const [name, kind, operation, args] of cases) {
    test(`${name}: production registry, preview 0 writes, execute 1 signed POST and independent read-back`, async () => {
        for (const execute of [false, true]) {
            const s = initial(kind, operation === 'create'), f = pageFactory(platform(s));
            const r = await run(name, [...args, ...(execute ? ['--execute'] : [])], f);
            assert.equal(r.code, 0, r.err + r.out);
            const d = r.json(); assert.equal(d.items[0].outcome, execute ? 'VERIFIED_SUCCESS' : 'PREVIEW');
            assert.equal(d.platformWrites, execute ? 1 : 0); assert.equal(s.writes, execute ? 1 : 0);
            assert.equal(f.made, f.closed);
            assert.equal(d.evidence.liveWriteVerified, kind === 'audience', 'historical acceptance is scoped to upgraded standalone packages, never rules');
            if (kind === 'audience') assert.match(d.evidence.scope, /no linked-plan propagation/);
            if (execute && operation === 'create') { assert.equal(d.createdId, NEW); assert.match(d.cleanup, new RegExp(NEW)); }
        }
    });
    test(`${name}: HTTP write rejected before transport`, async () => {
        const f = { make: () => assert.fail('no transport') };
        const r = await run(name, [...args, '--transport', 'http', '--execute'], f);
        assert.equal(r.code, 2, r.err);
    });
}
for (const [name, kind, id] of [['auto-rule-detail', 'rule', R], ['audience-package-detail', 'audience', A], ['audience-package-ads', 'audience', A]]) {
    test(`${name}: exposes checked detail/complete associations and approval fingerprint`, async () => {
        assert.ok(SITE_COMMANDS.qianchuan[name]);
        const s = initial(kind); if (kind === 'audience') s.linked = [R];
        const f = pageFactory(platform(s)), r = await run(name, ['--id', id], f);
        assert.equal(r.code, 0, r.err); const d = r.json(); assert.equal(d.found, true);
        assert.match(d.state?.fingerprint ?? d.fingerprint, /^[a-f0-9]{64}$/);
        assert.equal(f.sent.every((x) => x.method === 'GET'), true);
    });
}
test('all ten commands expose local help', async () => {
    for (const name of [...cases.map((c) => c[0]), 'auto-rule-detail', 'audience-package-detail', 'audience-package-ads']) {
        const r = await run(name, ['--help'], { make: () => assert.fail('help is local') });
        assert.equal(r.code, 0, r.err); assert.match(r.out, new RegExp(`dy qianchuan ${name} —`));
    }
});
test('legacy audience variant uses only legacy routes and query casing', async () => {
    const s = initial('audience', true), f = pageFactory(platform(s));
    const r = await run('audience-package-create', ['--spec', audFile, '--api', 'legacy', '--execute'], f);
    assert.equal(r.code, 0, r.err + r.out);
    assert.equal(f.sent.some((x) => x.path.startsWith('/ad/api/creation/')), false);
    assert.equal(f.sent[0].query.needRelatedAdCount, 'true');
    assert.equal(f.sent[0].query.NeedRelatedAdCount, undefined);
});
test('bad specifications reject locally: casing, typo, nested duplicate, unsafe ID, enum, inconsistent action', () => {
    for (const edit of [
        (s) => { s.Actions = s.actions; }, (s) => { s.ObjectIds = [9007199254740993]; },
        (s) => { s.ObjectIds = ['01']; }, (s) => { s.Conditions[0].Value = 300; },
        (s) => { s.Conditions[0].ValueType = 1; }, (s) => { s.actions[0].ActionType = 5; },
        (s) => { s.ExecuteTime.FixedTime = ['12:00']; }, (s) => { s.ExecuteTime.PeriodTime = ['24:00', '24:05']; },
        (s) => { s.NoticeType = 2; }, (s) => { s.Conditions[0].DeepBidType = 1; },
    ]) { const s = rule(); edit(s); assert.throws(() => ruleSpec(s), { code: 'USAGE' }); }
    for (const edit of [
        (s) => { s.advertiserId = AAVID; }, (s) => { s.audience.gender = 0; },
        (s) => { s.audience.city = ['310000']; }, (s) => { s.audience.autoExtendEnabled = 1; },
        (s) => { s.audience.age = [3, 3]; }, (s) => { s.audience.retargetingTags = [R]; },
    ]) { const s = audience(); edit(s); assert.throws(() => audienceSpec(s), { code: 'USAGE' }); }
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-tools-spec-'));
    try {
        const f = path.join(dir, 'spec.json'); fs.writeFileSync(f, '{"name":"a","audience":{"gender":1,"gender":2}}');
        assert.throws(() => readSpec(f, 'audience'), /duplicate keys/);
    } finally { fs.rmSync(dir, { recursive: true }); }
});
test('same-name create is blocked; a new name collision at pre-send never posts', async () => {
    for (const when of ['initial', 'later']) {
        const s = initial('rule', when === 'later'); s.spec = rule();
        const f = pageFactory(platform(s, ({ url }) => { if (url.pathname.endsWith('/ruleList') && when === 'later' && s.listReads) s.exists = true; }));
        const r = await run('auto-rule-create', ['--spec', ruleFile, '--execute'], f);
        assert.equal(r.code, 1); assert.equal(s.writes, 0); assert.notEqual(r.json().items[0].outcome, 'VERIFIED_SUCCESS');
    }
});
test('approved fingerprint mismatch and definition/binding drift both stop before POST', async () => {
    for (const drift of ['from', 'definition', 'bindings']) {
        const s = initial('audience');
        const f = pageFactory(platform(s, ({ url }) => {
            if (s.listReads && url.pathname.endsWith('/getPkgList')) {
                if (drift === 'definition') s.spec.desc = 'concurrent change';
                if (drift === 'bindings') s.linked = [R];
            }
        }));
        const r = await run('audience-package-update', ['--id', A, '--spec', audFile, '--execute', ...(drift === 'from' ? ['--from', '0'.repeat(64)] : [])], f);
        assert.equal(r.code, 1, r.err); assert.equal(r.json().items[0].outcome, 'STATE_CONFLICT'); assert.equal(s.writes, 0);
    }
});
test('partial binding response cannot produce VERIFIED_SUCCESS even if a later read matches', async () => {
    const s = initial('rule', true), normal = platform(s);
    const f = pageFactory(async (req) => { const r = await normal(req); if (req.method === 'POST') r.data.objectApplyResult[0].applySuccess = false; return r; });
    const r = await run('auto-rule-create', ['--spec', ruleFile, '--execute'], f);
    assert.equal(s.writes, 1); assert.notEqual(r.json().items[0].outcome, 'VERIFIED_SUCCESS');
    assert.equal(r.json().createdId, NEW, 'still retain the object needed for cleanup');
});
test('binding read-back must match every explicitly requested object', async () => {
    const s = initial('rule', true), normal = platform(s);
    const f = pageFactory(async (req) => { const r = await normal(req); if (req.method === 'POST') s.linked = []; return r; });
    const r = await run('auto-rule-create', ['--spec', ruleFile, '--execute'], f);
    assert.equal(r.code, 1); assert.notEqual(r.json().items[0].outcome, 'VERIFIED_SUCCESS'); assert.equal(s.writes, 1);
});
test('deleted object is not inferred from an incomplete list', async () => {
    const s = initial('audience'), f = pageFactory(platform(s, ({ url }) => {
        if (s.writes && url.pathname.endsWith('/getPkgList')) return ok({ audiencePackageInfos: [], pagination: { totalNum: '1' } });
    }));
    const r = await run('audience-package-delete', ['--id', A, '--execute'], f);
    assert.equal(r.code, 1); assert.notEqual(r.json().items[0].outcome, 'VERIFIED_SUCCESS'); assert.equal(s.writes, 1);
});
test('unsafe/duplicate list IDs and wrong detail ID fail before a write', async () => {
    for (const mode of ['unsafe', 'duplicate', 'wrong-detail']) {
        const s = initial('rule'), f = pageFactory(platform(s, ({ url }) => {
            if (url.pathname.endsWith('/ruleList') && mode !== 'wrong-detail') {
                const row = { ruleId: mode === 'unsafe' ? 9007199254740993 : R, ruleName: s.spec.Name, status: 2, bindObjectCount: '1' };
                return ok({ ruleList: mode === 'unsafe' ? [row] : [row, row], pagination: { totalNum: mode === 'unsafe' ? '1' : '2' }, allowMaxCount: '100', advRuleCount: '1' });
            }
            if (url.pathname.endsWith('/getRuleDetail') && mode === 'wrong-detail') return ok({ ruleInfo: { ruleId: NEW, ...detail(s.spec) } });
        }));
        const r = await run('auto-rule-delete', ['--id', R, '--execute'], f);
        assert.equal(r.code, 1, r.err); assert.equal(s.writes, 0);
    }
});
test('lost POST response is never retried; later observed desired state is not acknowledged success', async () => {
    const s = initial('audience', true); s.lost = true;
    const f = pageFactory(platform(s)), r = await run('audience-package-create', ['--spec', audFile, '--execute'], f);
    assert.equal(s.writes, 1); assert.equal(r.json().items[0].outcome, 'OBSERVED_DESIRED_STATE'); assert.equal(r.json().createdId, NEW);
});
test('risk response stops the run without follow-up requests', async () => {
    const s = initial('rule'), f = pageFactory(platform(s, ({ method }) => {
        if (method === 'POST') return raw({ sent: true, status: 429, contentType: 'application/json', text: '{}' });
    }));
    const r = await run('auto-rule-delete', ['--id', R, '--execute'], f);
    assert.equal(r.code, 76, r.err + r.out); assert.equal(f.sent.at(-1).method, 'POST');
});
test('switch read-back catches an unrelated definition change', async () => {
    const s = initial('rule'), normal = platform(s), f = pageFactory(async (req) => { const r = await normal(req); if (req.method === 'POST') s.spec.Name = 'unexpected rename'; return r; });
    const r = await run('auto-rule-switch', ['--id', R, '--to', 'on', '--execute'], f);
    assert.equal(r.code, 1); assert.equal(r.json().items[0].outcome, 'CHANGED_WITH_SIDE_EFFECT');
});
test('package preview exposes linked plan IDs and explicitly scopes verification', async () => {
    const s = initial('audience'); s.linked = [R];
    const f = pageFactory(platform(s)), r = await run('audience-package-update', ['--id', A, '--spec', audFile], f);
    assert.equal(r.code, 0, r.err); assert.deepEqual(r.json().impact.linkedPlanIds, [R]);
    assert.equal(r.json().impact.perPlanTargetingVerified, false); assert.equal(s.writes, 0);
});
test('native budget actions keep decimal strings but serialize FrequencyCount as a number', async () => {
    const spec = rule();
    spec.actions = [{ Subject: 1, ActionType: 1, Value: '100', ValueType: 0, LimitType: 1, LimitValue: '1000', FrequencyScope: 1, FrequencyCount: 2 }];
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-tools-budget-'));
    try {
        const file = path.join(dir, 'rule.json'); fs.writeFileSync(file, JSON.stringify(spec));
        const s = initial('rule', true), f = pageFactory(platform(s));
        const r = await run('auto-rule-create', ['--spec', file, '--execute'], f);
        assert.equal(r.code, 0, r.err + r.out);
        assert.deepEqual(JSON.parse(f.sent.find((x) => x.method === 'POST').body).actions, spec.actions);
        spec.actions[0].FrequencyCount = '2'; assert.throws(() => ruleSpec(spec), /FrequencyCount/);
    } finally { fs.rmSync(dir, { recursive: true }); }
});
test('time/region converter limits reject guessed forms before transmission', () => {
    const spec = rule(); spec.ExecuteTime.PeriodTime = ['00:00', '00:01'];
    assert.throws(() => ruleSpec(spec), /frequency\/time-range/);
    const a = audience();
    a.audience = { audienceType: 0, district: 'select', locationType: 4, city: ['310000'], cityDivide: 0, areaReverse: false, qcLimitedRegion: 1, autoExtendEnabled: 0 };
    assert.deepEqual(audienceSpec(a), a);
    a.audience.areaReverse = true; assert.throws(() => audienceSpec(a), /areaReverse/);
});
test('unknown retained conversion filters are not ignored by independent rule verification', async () => {
    const s = initial('rule', true), normal = platform(s), f = pageFactory(async (req) => {
        const response = await normal(req);
        if (s.writes && req.url.pathname.endsWith('/getRuleDetail')) response.data.ruleInfo.conditions[0].externalAction = 96;
        return response;
    });
    const r = await run('auto-rule-create', ['--spec', ruleFile, '--execute'], f);
    assert.equal(r.code, 1); assert.notEqual(r.json().items[0].outcome, 'VERIFIED_SUCCESS');
});
test('package update cannot hide concurrent association changes after submission', async () => {
    const s = initial('audience'), normal = platform(s), f = pageFactory(async (req) => {
        const response = await normal(req); if (req.method === 'POST') s.linked = [R]; return response;
    });
    const r = await run('audience-package-update', ['--id', A, '--spec', audFile, '--execute'], f);
    assert.equal(r.code, 1); assert.equal(r.json().items[0].outcome, 'CHANGED_WITH_SIDE_EFFECT');
});
test('live package representation: only observed inactive defaults and gender representation normalize', () => {
    const spec = audience();
    const state = { detail: { name: spec.name, desc: spec.desc, relatedAd: false,
        audience: { gender: '2', age: [3, 4], district: 'all', locationType: 0, autoExtendEnabled: 0, audienceType: 2 } } };
    assert.equal(audienceMatches(state, spec), true);
    for (const patch of [{ gender: '1' }, { qcLimitedRegion: 2 }, { locationType: 4 }, { unknownTargeting: 1 }, { audienceType: 5 }]) {
        const changed = structuredClone(state); Object.assign(changed.detail.audience, patch);
        assert.equal(audienceMatches(changed, spec), false, JSON.stringify(patch));
    }
});
test('package creation response ID is cross-checked against the independent new object', async () => {
    const s = initial('audience', true), normal = platform(s), f = pageFactory(async (req) => {
        const response = await normal(req); if (req.method === 'POST') response.data.audiencePackageId = R; return response;
    });
    const r = await run('audience-package-create', ['--spec', audFile, '--execute'], f);
    assert.equal(r.code, 1); assert.notEqual(r.json().items[0].outcome, 'VERIFIED_SUCCESS');
    assert.equal(r.json().reportedCreatedId, R); assert.equal(r.json().createdId, null);
});
