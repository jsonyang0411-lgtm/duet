import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pageFactory, AAVID, OTHER_SHOP, SHOP, raw } from './qianchuan-write-helpers.mjs';
import { ADS, PKG, addPackage, newState, ok, packagePlatform, represent, runQc } from './qianchuan-tools2-helpers.mjs';
import { BINDABLE_PATH, packagePaths } from '../src/commands/qianchuan/tools2-audience-reads.mjs';
import { BIND_PATH, MAX_BIND_PER_RUN, MAX_LINKED_PER_PACKAGE, UNBIND_PATH } from '../src/commands/qianchuan/tools2-links.mjs';

// audience-package-bind / -unbind and the reads around them: the whole matrix of test/write-reference.test.mjs for a write that has no per-target
// answer (the page shows none): preview, identity first, conflict, refusal, lost and empty answers, accepted-but-not-applied, wall, the Tools
// CSRF protection, several targets, usage errors, the read-back and its side effects. Every id, name and number is made up.
const basic = () => ({ audienceType: 0, district: 'all', qcLimitedRegion: 1, gender: 2, age: [3, 4], autoExtendEnabled: 0 });
const OTHER_AD = '9300000000000699';
// ids built as text: 93xxxxxxxxxxxxxx is above 2^53, so a number sum would collapse neighbours into one id
const idn = (base, i) => `${base}${String(i).padStart(5, '0')}`;

function fresh(extra = {}, linked = []) {
    const s = newState(extra);
    addPackage(s, { audience: basic(), linked });
    return s;
}
async function go(name, argv, s = fresh(), { hook, factory } = {}) {
    const f = factory ?? pageFactory(packagePlatform(s, hook));
    const r = await runQc(name, argv, f);
    return { r, s, f, d: () => r.json() };
}
const seenOf = (f) => f.sent.map((x) => `${x.method} ${x.path}`);
const posts = (f) => f.sent.filter((x) => x.method === 'POST');
const item = (r, i = 0) => r.json().items[i];
const bind = (ads, extra = []) => ['--id', PKG, '--ads', ads.join(','), ...extra];
const unbind = (ad, extra = []) => ['--id', PKG, '--ad', ad, ...extra];

test('limits are the page\'s own', () => {
    assert.equal(MAX_BIND_PER_RUN, 50); assert.equal(MAX_LINKED_PER_PACKAGE, 1500);
});

test('bind preview: reads the package, its complete links, the plans it may take and its invalidated crowds; writes nothing; shows the request', async () => {
    const { r, s, f, d } = await go('audience-package-bind', bind([ADS[0], ADS[1]]));
    assert.equal(r.code, 0, r.err);
    assert.equal(s.writes.length, 0); assert.equal(posts(f).length, 0);
    const res = d();
    assert.equal(res.executed, false); assert.equal(res.platformWrites, 0);
    assert.deepEqual(res.items.map((x) => [x.targetId, x.currentValue, x.desiredValue, x.outcome]), [[ADS[0], 'unlinked', 'linked', 'PREVIEW'], [ADS[1], 'unlinked', 'linked', 'PREVIEW']]);
    assert.deepEqual(res.request, { method: 'POST', path: BIND_PATH, query: { aavid: '<digits>', gfversion: '1.0.0.1' }, body: { AudiencePackageID: '<digits>', AdIds: [ADS[0], ADS[1]], aavid: '<digits>' } }); // the package is not a target: its id is masked like any id of that length
    assert.deepEqual(res.offered, { seen: 2, wanted: 2, total: 4, complete: false, pagesRead: 1 });
    assert.deepEqual(res.inactiveCrowds, { path: packagePaths('upgraded').inactive, data: { inActiveRetargetingTags: [] } });
    assert.equal(res.evidence.grade, 'B'); assert.equal(res.evidence.liveWriteVerified, false);
    assert.equal(res.impact.planTargetingVerified, false);
    assert.ok(seenOf(f).some((x) => x === `GET ${BINDABLE_PATH}`));
    assert.equal(f.made, f.closed);
    assert.match(res.note, /nothing was written; add --execute/);
});

test('bind for real, identity first: identity, package, offered plans, invalidated crowds, the re-read, ONE write, the read-back — VERIFIED_SUCCESS per plan', async () => {
    const { r, s, f, d } = await go('audience-package-bind', bind([ADS[0], ADS[1], '--execute'].slice(0, 2), ['--execute', '--expect-shop-id', SHOP, '--expect-aavid', AAVID]));
    assert.equal(r.code, 0, r.err + r.out);
    const seen = seenOf(f);
    assert.equal(seen[0], 'GET /ad/api/v1/account/user/info');
    const order = ['GET /ad/api/creation/agw/targetPkg/getPkgList', 'GET /ad/api/creation/v1/targetPkg/getTargetPkgDetail', `GET /ad/ecom/marketing/api/v1/audience/adList`, `GET ${BINDABLE_PATH}`, `GET ${packagePaths('upgraded').inactive}`, `POST ${BIND_PATH}`];
    let at = 0;
    for (const step of order) { at = seen.indexOf(step, at); assert.ok(at >= 0, `${step} in order: ${seen.join(' | ')}`); }
    assert.equal(seen.filter((x) => x.startsWith('POST')).length, 1);
    assert.ok(seen.lastIndexOf(`POST ${BIND_PATH}`) < seen.lastIndexOf('GET /ad/ecom/marketing/api/v1/audience/adList'), 'the read-back comes after the write');
    assert.equal(posts(f)[0].body, JSON.stringify({ AudiencePackageID: PKG, AdIds: [ADS[0], ADS[1]], aavid: AAVID }));
    const res = d();
    assert.equal(res.overall, 'VERIFIED'); assert.equal(res.platformWrites, 1);
    assert.deepEqual(res.items.map((x) => x.outcome), ['VERIFIED_SUCCESS', 'VERIFIED_SUCCESS']);
    assert.deepEqual(res.after.linkedIds.sort(), [ADS[0], ADS[1]]); assert.deepEqual(res.before.linkedIds, []);
    assert.deepEqual(res.restore, [], 'a link is not undone by writing the other way');
    assert.match(res.notes.join(' '), /restore is empty on purpose/);
    assert.match(res.undo.command, /audience-package-unbind/); assert.equal(res.undo.restoresPlanTargeting, false);
    assert.equal(res.transport.identity.verdict, 'MATCH');
    assert.deepEqual(f.ledger.map((l) => l.purpose).filter((p) => p !== 'request'), ['identity-precheck', 'write']);
    assert.equal(s.packages[0].linked.length, 2);
});

test('a plan that is already linked is NO_CHANGE_NEEDED and is not in the request; the others go', async () => {
    const { r, s, f, d } = await go('audience-package-bind', bind([ADS[0], ADS[1]], ['--execute']), fresh({}, [ADS[0]]));
    assert.equal(r.code, 0, r.err + r.out);
    assert.deepEqual(d().items.map((x) => [x.targetId, x.outcome]), [[ADS[0], 'NO_CHANGE_NEEDED'], [ADS[1], 'VERIFIED_SUCCESS']]);
    assert.deepEqual(JSON.parse(posts(f)[0].body).AdIds, [ADS[1]]);
    assert.equal(s.writes.length, 1);
});

test('every plan already linked: nothing is sent, exit 0', async () => {
    const { r, s, d } = await go('audience-package-bind', bind([ADS[0]], ['--execute']), fresh({}, [ADS[0]]));
    assert.equal(r.code, 0, r.err); assert.equal(s.writes.length, 0); assert.equal(d().platformWrites, 0);
    assert.equal(item(r).outcome, 'NO_CHANGE_NEEDED');
});

test('a plan the platform\'s COMPLETE list does not offer is refused and never sent; the offered one still goes (PARTIAL, exit 1)', async () => {
    const { r, s, d } = await go('audience-package-bind', bind([ADS[0], OTHER_AD], ['--execute']));
    assert.equal(r.code, 1);
    const [a, b] = d().items;
    assert.equal(a.outcome, 'VERIFIED_SUCCESS');
    assert.equal(b.outcome, 'FAILED'); assert.equal(b.notSent, true); assert.match(b.detail, /complete list of plans this package can take/);
    assert.equal(s.writes.length, 1);
});

test('a plan not found within the pages read is not refused (the platform decides); the preview says how far it looked', async () => {
    const s = fresh(); s.candidates = Array.from({ length: 400 }, (_, i) => ({ id: idn('93100000000', i), name: `p${i}` }));
    const { r, d } = await go('audience-package-bind', bind([OTHER_AD]), s);
    assert.equal(r.code, 0, r.err);
    assert.equal(d().offered.complete, false); assert.equal(d().offered.pagesRead, 10);
    assert.equal(item(r).outcome, 'PREVIEW'); assert.match(item(r).detail, /not seen among the first 100 plans/);
});

test('a package that would hold more than 1500 linked plans is refused whole (the page\'s own limit)', async () => {
    const linked = Array.from({ length: 1499 }, (_, i) => idn('94000000000', i));
    const { r, s, d } = await go('audience-package-bind', bind([ADS[0], ADS[1]], ['--execute']), fresh({}, linked));
    assert.equal(r.code, 1);
    assert.deepEqual(d().items.map((x) => [x.outcome, x.notSent]), [['FAILED', true], ['FAILED', true]]);
    assert.match(item(r).detail, /1501 linked plans; the page's limit is 1500/);
    assert.equal(s.writes.length, 0);
    // one more is exactly the limit
    const ok1 = await go('audience-package-bind', bind([ADS[0]], ['--execute']), fresh({}, linked));
    assert.equal(ok1.r.code, 0, ok1.r.err); assert.equal(ok1.s.writes.length, 1);
});

test('--from: the fingerprint of the package as detail printed it; one that no longer matches is refused before anything is sent', async () => {
    const s = fresh();
    const detail = await go('audience-package-detail', ['--id', PKG], s);
    const fingerprint = detail.r.json().state.fingerprint;
    const good = await go('audience-package-bind', bind([ADS[0]], ['--from', fingerprint, '--execute']), s);
    assert.equal(good.r.code, 0, good.r.err); assert.equal(good.s.writes.length, 1);
    const stale = await go('audience-package-bind', bind([ADS[1]], ['--from', fingerprint, '--execute']), s);
    assert.equal(stale.r.code, 1); assert.equal(stale.s.writes.length, 1, 'the earlier write only');
    assert.equal(item(stale.r).outcome, 'FAILED'); assert.match(item(stale.r).detail, /fingerprint no longer matches/);
    const preview = await go('audience-package-bind', bind([ADS[1]], ['--from', '0'.repeat(64)]), s);
    assert.equal(preview.r.code, 0); assert.match(item(preview.r).detail, /fingerprint no longer matches/);
});

test('the package changes between the preview reads and the send: STATE_CONFLICT, nothing sent', async () => {
    let adLists = 0;
    const { r, s } = await go('audience-package-bind', bind([ADS[0]], ['--execute']), fresh(), {
        hook: ({ method, url }, state) => { if (method === 'GET' && url.pathname.endsWith('/audience/adList') && (adLists += 1) === 2) state.packages[0].linked.push(ADS[3]); return undefined; },
    });
    assert.equal(r.code, 1); assert.equal(s.writes.length, 0);
    assert.equal(item(r).outcome, 'STATE_CONFLICT'); assert.match(item(r).detail, /changed after the preview snapshot/);
});

test('an unknown package: every plan is refused, nothing is sent', async () => {
    const s = newState();
    const { r } = await go('audience-package-bind', bind([ADS[0]], ['--execute']), s);
    assert.equal(r.code, 1); assert.equal(s.writes.length, 0);
    assert.equal(item(r).outcome, 'FAILED'); assert.match(item(r).detail, /not in the complete package list/);
});

test('the platform refuses: FAILED with its words, the read-back confirms nothing moved, one write, exit 1, never re-sent', async () => {
    const { r, s, d } = await go('audience-package-bind', bind([ADS[0], ADS[1]], ['--execute']), fresh(), {
        hook: ({ method, url }, state) => { if (method === 'POST' && url.pathname === BIND_PATH) { state.writes.push({ refused: true }); return { status_code: 4038, message: 'too many plans', data: {} }; } return undefined; },
    });
    assert.equal(r.code, 1);
    assert.deepEqual(d().items.map((x) => x.outcome), ['FAILED', 'FAILED']);
    assert.match(item(r).detail, /4038/); assert.match(item(r).detail, /too many plans/); assert.match(item(r).detail, /did not change/);
    assert.equal(s.writes.length, 1); assert.equal(d().platformWrites, 1);
});

test('the answer is lost after the platform applied the write: never re-sent, only OBSERVED_DESIRED_STATE', async () => {
    const s = fresh({ lost: true });
    const { r } = await go('audience-package-bind', bind([ADS[0]], ['--execute']), s);
    assert.equal(s.writes.length, 1);
    assert.equal(item(r).outcome, 'OBSERVED_DESIRED_STATE'); assert.equal(r.code, 1);
});

test('an empty 200 is not an answer: INDETERMINATE, and what the read-back shows is only observed', async () => {
    const s = fresh({ emptyAnswer: true });
    const { r } = await go('audience-package-bind', bind([ADS[0]], ['--execute']), s);
    assert.equal(s.writes.length, 1); assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'OBSERVED_DESIRED_STATE'); assert.match(item(r).detail, /not JSON|empty body/);
});

test('the platform accepts and does not apply: ACCEPTED_UNVERIFIED, exit 1', async () => {
    const s = fresh({ noApply: true });
    const { r } = await go('audience-package-bind', bind([ADS[0], ADS[1]], ['--execute']), s);
    assert.equal(r.code, 1);
    assert.deepEqual(r.json().items.map((x) => x.outcome), ['ACCEPTED_UNVERIFIED', 'ACCEPTED_UNVERIFIED']);
    assert.match(item(r).detail, /still shows the previous value/);
});

test('a wall in the write\'s answer: INDETERMINATE, no read-back, exit 76, the run says the write was sent', async () => {
    const s = fresh(); let readsAtWrite = 0;
    const { r, f } = await go('audience-package-bind', bind([ADS[0]], ['--execute']), s, {
        hook: ({ method, url }, state) => { if (method === 'POST' && url.pathname === BIND_PATH) { readsAtWrite = state.reads.length; return raw({ sent: true, status: 429, contentType: 'application/json', text: '{}' }); } return undefined; },
    });
    assert.equal(r.code, 76, r.err);
    assert.equal(s.reads.length, readsAtWrite, 'nothing is read while the run is stopped');
    assert.equal(item(r).outcome, 'INDETERMINATE'); assert.equal(r.json().stop.kind, 'wall'); assert.equal(r.json().stop.requestSent, true);
    assert.equal(posts(f).length, 1); assert.equal(f.made, f.closed);
});

test('without the native Tools CSRF protection in the tab a preview works and a run refuses before the POST', async () => {
    for (const execute of [false, true]) {
        const s = fresh();
        const f = pageFactory(packagePlatform(s), { toolsSdk: false });
        const { r } = await go('audience-package-bind', bind([ADS[0]], execute ? ['--execute'] : []), s, { factory: f });
        assert.equal(s.writes.length, 0);
        if (execute) { assert.equal(r.code, 1); assert.match(r.out + r.err, /native Tools CSRF/); assert.equal(item(r).outcome, 'STATE_CONFLICT'); } else assert.equal(r.code, 0, r.err);
    }
});

test('a definition or another plan\'s link that moves with the write is CHANGED_WITH_SIDE_EFFECT, never a plain success', async () => {
    for (const [effect, field] of [['definition', 'definition'], ['others', 'otherLinks']]) {
        const s = fresh({ sideEffect: effect });
        const { r } = await go('audience-package-bind', bind([ADS[0]], ['--execute']), s);
        assert.equal(r.code, 1, effect);
        assert.equal(item(r).outcome, 'CHANGED_WITH_SIDE_EFFECT', effect); assert.match(item(r).detail, new RegExp(field));
    }
});

test('another login: exit 79 and NOTHING else is sent', async () => {
    const { r, f, s } = await go('audience-package-bind', bind([ADS[0]], ['--execute', '--expect-shop-id', OTHER_SHOP]));
    assert.equal(r.code, 79, r.err);
    assert.deepEqual(seenOf(f), ['GET /ad/api/v1/account/user/info']);
    assert.equal(s.writes.length, 0); assert.equal(f.made, f.closed);
});

test('a write without --expect-* says so once and still goes out', async () => {
    const { r } = await go('audience-package-bind', bind([ADS[0]], ['--execute']));
    assert.equal(r.code, 0); assert.match(r.err, /no identity check was requested/);
});

test('usage errors come before any transport: the plans, the package, the fingerprint, --aavid, HTTP', async () => {
    const tooMany = Array.from({ length: 51 }, (_, i) => idn('95000000000', i));
    const cases = [
        ['audience-package-bind', bind(tooMany)], ['audience-package-bind', bind([ADS[0], ADS[0]])], ['audience-package-bind', ['--id', PKG]], ['audience-package-bind', ['--ads', ADS[0]]],
        ['audience-package-bind', ['--id', '007', '--ads', ADS[0]]], ['audience-package-bind', bind(['12x'])], ['audience-package-bind', bind([ADS[0]], ['--from', 'abc'])],
        ['audience-package-bind', bind([ADS[0]], ['--aavid', 'x'])], ['audience-package-bind', bind([ADS[0]], ['--api', 'other'])], ['audience-package-bind', bind([ADS[0]], ['--transport', 'http', '--execute'])],
        ['audience-package-unbind', unbind(`${ADS[0]},${ADS[1]}`)], ['audience-package-unbind', ['--id', PKG]], ['audience-package-unbind', unbind(ADS[0], ['--transport', 'http'])],
        ['audience-package-unbind', unbind(ADS[0], ['--out', '/nonexistent-dir/x.json'])],
    ];
    for (const [name, argv] of cases) {
        const f = pageFactory(() => assert.fail('no request'));
        const r = await runQc(name, argv, f);
        assert.equal(r.code, 2, `${name} ${argv.join(' ')}: ${r.err}`); assert.equal(f.made, 0);
    }
    assert.equal(MAX_BIND_PER_RUN, 50);
});

test('exactly 50 plans is the page\'s own ceiling and is accepted', async () => {
    const many = Array.from({ length: 50 }, (_, i) => idn('96000000000', i));
    const s = fresh(); s.candidates = many.map((id) => ({ id, name: id }));
    const { r } = await go('audience-package-bind', bind(many), s);
    assert.equal(r.code, 0, r.err); assert.equal(r.json().items.length, 50);
});

// ---------------------------------------------------------------------------------------------------------------------
// unbind

test('unbind preview: one plan, the request the page sends, nothing written', async () => {
    const { r, s, d } = await go('audience-package-unbind', unbind(ADS[0]), fresh({}, [ADS[0], ADS[1]]));
    assert.equal(r.code, 0, r.err); assert.equal(s.writes.length, 0);
    assert.deepEqual(d().request, { method: 'POST', path: UNBIND_PATH, query: { aavid: '<digits>', gfversion: '1.0.0.1' }, body: { adId: ADS[0], pkgId: '<digits>', aavid: '<digits>' } });
    assert.deepEqual([item(r).currentValue, item(r).desiredValue, item(r).outcome], ['linked', 'unlinked', 'PREVIEW']);
});

test('unbind for real: ONE write ({adId, pkgId} + the account), the plan is gone from the complete list, the other links are untouched', async () => {
    const { r, s, f, d } = await go('audience-package-unbind', unbind(ADS[0], ['--execute', '--expect-shop-id', SHOP]), fresh({}, [ADS[0], ADS[1]]));
    assert.equal(r.code, 0, r.err + r.out);
    assert.equal(posts(f)[0].body, JSON.stringify({ adId: ADS[0], pkgId: PKG, aavid: AAVID }));
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(s.packages[0].linked, [ADS[1]]); assert.deepEqual(d().after.linkedIds, [ADS[1]]);
    assert.deepEqual(d().restore, []); assert.equal(d().undo, null);
    assert.match(d().notes.join(' '), /restore is empty on purpose/);
});

test('unbind of a plan that is not linked: NO_CHANGE_NEEDED, nothing sent', async () => {
    const { r, s } = await go('audience-package-unbind', unbind(ADS[2], ['--execute']), fresh({}, [ADS[0]]));
    assert.equal(r.code, 0); assert.equal(s.writes.length, 0); assert.equal(item(r).outcome, 'NO_CHANGE_NEEDED');
});

test('unbind: not applied, side effects, a lost answer and a wall read like the bind ones', async () => {
    let s = fresh({ noApply: true }, [ADS[0]]);
    let out = await go('audience-package-unbind', unbind(ADS[0], ['--execute']), s);
    assert.equal(out.r.code, 1); assert.equal(item(out.r).outcome, 'ACCEPTED_UNVERIFIED');
    s = fresh({ sideEffect: 'definition' }, [ADS[0]]);
    out = await go('audience-package-unbind', unbind(ADS[0], ['--execute']), s);
    assert.equal(item(out.r).outcome, 'CHANGED_WITH_SIDE_EFFECT');
    s = fresh({ lost: true }, [ADS[0]]);
    out = await go('audience-package-unbind', unbind(ADS[0], ['--execute']), s);
    assert.equal(s.writes.length, 1); assert.equal(item(out.r).outcome, 'OBSERVED_DESIRED_STATE');
    s = fresh({}, [ADS[0]]);
    out = await go('audience-package-unbind', unbind(ADS[0], ['--execute']), s, { hook: ({ method, url }) => (method === 'POST' && url.pathname === UNBIND_PATH ? raw({ sent: true, status: 429, contentType: 'application/json', text: '{}' }) : undefined) });
    assert.equal(out.r.code, 76);
});

test('bind and unbind help says which platform function it drives, that unbind is not the way back, and how sure the tool is', async () => {
    for (const name of ['audience-package-bind', 'audience-package-unbind']) {
        const r = await runQc(name, ['--help'], { make: () => assert.fail('help is local') });
        assert.equal(r.code, 0, r.err);
        assert.match(r.out, new RegExp(`^dy qianchuan ${name} — .*\\(WRITE: a preview unless --execute\\)`));
        assert.match(r.out, /restorable is false/); assert.match(r.out, /Grade B/); assert.match(r.out, /NOT verified/);
    }
    assert.match((await runQc('audience-package-unbind', ['--help'], { make: () => assert.fail('local') })).out, /NOT the\s+way back/);
});

// ---------------------------------------------------------------------------------------------------------------------
// the reads

test('bindable-ads: the page\'s request (Page, PageSize, pkgId, Keyword, CampaignScene 0), paged, each row with its adId, complete', async () => {
    const s = fresh(); const f = pageFactory(packagePlatform(s));
    const r = await runQc('audience-package-bindable-ads', ['--id', PKG, '--page-size', '3', '--keyword', 'plan'], f);
    assert.equal(r.code, 0, r.err);
    const d = r.json();
    assert.equal(d.returned, 4); assert.equal(d.complete, true); assert.equal(d.total, 4); assert.equal(d.pages, 2);
    assert.deepEqual(d.rows.map((x) => x.adId), ADS); assert.equal(d.rows[0].name, 'plan-1');
    const asked = f.sent.filter((x) => x.path === BINDABLE_PATH);
    assert.deepEqual(asked[0].query, { Page: '1', PageSize: '3', pkgId: PKG, Keyword: 'plan', CampaignScene: '0', aavid: AAVID, gfversion: '1.0.0.1' });
    assert.equal(f.made, f.closed);
});

test('bindable-ads: an empty answer is data (an account without standard plans); --limit, --max-pages and --raw work', async () => {
    let s = fresh(); s.candidates = [];
    let r = await runQc('audience-package-bindable-ads', ['--id', PKG], pageFactory(packagePlatform(s)));
    assert.equal(r.code, 0); assert.equal(r.json().returned, 0); assert.equal(r.json().complete, true); assert.deepEqual(r.json().rows, []);
    s = fresh();
    r = await runQc('audience-package-bindable-ads', ['--id', PKG, '--page-size', '1', '--limit', '2'], pageFactory(packagePlatform(s)));
    assert.equal(r.json().returned, 2); assert.equal(r.json().complete, false);
    r = await runQc('audience-package-bindable-ads', ['--id', PKG, '--page-size', '1', '--max-pages', '1'], pageFactory(packagePlatform(s)));
    assert.equal(r.json().returned, 1); assert.equal(r.json().complete, false);
    r = await runQc('audience-package-bindable-ads', ['--id', PKG, '--raw'], pageFactory(packagePlatform(s)));
    assert.equal(r.json().rows[0].adId, undefined, '--raw keeps the rows exactly as sent'); assert.equal(r.json().rows[0].id, ADS[0]);
});

test('bindable-ads: a row may carry adId instead of id; both must agree; ids are exact', async () => {
    const answer = (rows, total = String(rows.length)) => () => ok({ audiencePackageNotRelatedAds: rows, pagination: { totalNum: total } });
    let r = await runQc('audience-package-bindable-ads', ['--id', PKG], pageFactory(answer([{ adId: ADS[0] }, { id: ADS[1] }])));
    assert.equal(r.code, 0, r.err); assert.deepEqual(r.json().rows.map((x) => x.adId), [ADS[0], ADS[1]]);
    r = await runQc('audience-package-bindable-ads', ['--id', PKG], pageFactory(answer([{ id: ADS[0], adId: ADS[0] }])));
    assert.equal(r.code, 0);
    for (const rows of [[{ id: ADS[0], adId: ADS[1] }], [{ id: 9007199254740993 }], [{ id: '007' }], [{}], [null], ['x']]) {
        r = await runQc('audience-package-bindable-ads', ['--id', PKG], pageFactory(answer(rows)));
        assert.equal(r.code, 1, JSON.stringify(rows)); assert.match(r.err, /SCHEMA_MISMATCH/);
    }
});

test('bindable-ads: contract violations are SCHEMA_MISMATCH (list missing or of another type, total malformed, more rows than the total, a repeated first row)', async () => {
    const cases = [
        ok({ pagination: { totalNum: '0' } }), ok({ audiencePackageNotRelatedAds: {}, pagination: { totalNum: '0' } }), ok({ audiencePackageNotRelatedAds: [], pagination: {} }),
        ok({ audiencePackageNotRelatedAds: [], pagination: { totalNum: 'many' } }), ok({ audiencePackageNotRelatedAds: [], pagination: { totalNum: -1 } }),
        ok({ audiencePackageNotRelatedAds: [{ id: ADS[0] }, { id: ADS[1] }], pagination: { totalNum: '1' } }), ok(null), ok([]),
    ];
    for (const c of cases) {
        const r = await runQc('audience-package-bindable-ads', ['--id', PKG], pageFactory(() => c));
        assert.equal(r.code, 1, JSON.stringify(c)); assert.match(r.err, /SCHEMA_MISMATCH/);
    }
    const dup = await runQc('audience-package-bindable-ads', ['--id', PKG, '--page-size', '1'], pageFactory(() => ok({ audiencePackageNotRelatedAds: [{ id: ADS[0] }], pagination: { totalNum: '2' } })));
    assert.equal(dup.code, 1, dup.err); assert.match(dup.err, /same first row|duplicate/);
});

test('bindable-ads: a platform business error passes through with its code and words; a login answer is 77; a wall is 76 with one request', async () => {
    let r = await runQc('audience-package-bindable-ads', ['--id', PKG], pageFactory(() => ({ status_code: 5000, message: 'busy now', data: null })));
    assert.equal(r.code, 1); assert.match(r.err, /5000/); assert.match(r.err, /busy now/);
    r = await runQc('audience-package-bindable-ads', ['--id', PKG], pageFactory(() => ({ status_code: 2100, message: '登录已过期，请重新登录', data: null })));
    assert.equal(r.code, 77, r.err);
    const wall = pageFactory(() => raw({ sent: true, status: 429, contentType: 'application/json', text: '{}' }));
    r = await runQc('audience-package-bindable-ads', ['--id', PKG], wall);
    assert.equal(r.code, 76); assert.equal(wall.sent.length, 1);
});

test('the reads close every transport they made and make none for a usage error', async () => {
    const runs = [
        ['audience-package-bindable-ads', ['--id', PKG], (f) => f],
        ['audience-package-inactive-crowds', ['--id', PKG], (f) => f],
    ];
    for (const [name, argv] of runs) {
        const s = fresh(); const f = pageFactory(packagePlatform(s));
        assert.equal((await runQc(name, argv, f)).code, 0); assert.equal(f.made, 1); assert.equal(f.closed, 1);
        const bad = pageFactory(() => assert.fail('no request'));
        assert.equal((await runQc(name, [...argv, '--aavid', 'z'], bad)).code, 2); assert.equal(bad.made, 0);
        const missing = pageFactory(() => assert.fail('no request'));
        assert.equal((await runQc(name, [], missing)).code, 2); assert.equal(missing.made, 0);
        const failing = pageFactory(() => ({ status_code: 5000, message: 'x', data: null }));
        assert.equal((await runQc(name, argv, failing)).code, 1); assert.equal(failing.made, failing.closed);
    }
    for (const argv of [['--page-size', '0'], ['--page-size', '51'], ['--limit', 'x'], ['--campaign-id', 'x']]) {
        const bad = pageFactory(() => assert.fail('no request'));
        assert.equal((await runQc('audience-package-bindable-ads', ['--id', PKG, ...argv], bad)).code, 2, argv.join(' ')); assert.equal(bad.made, 0);
    }
});

test('inactive-crowds: upgraded asks { AudiencePackageID }, legacy asks { pkgId } on its own path; "data" is returned as sent, anything else is SCHEMA_MISMATCH', async () => {
    const s = fresh(); s.inactive = { inActiveRetargetingTags: [{ retargetingTag: '9300000000000511', name: 'crowd', inActiveType: 1 }] };
    const f = pageFactory(packagePlatform(s));
    let r = await runQc('audience-package-inactive-crowds', ['--id', PKG], f);
    assert.equal(r.code, 0, r.err); assert.deepEqual(r.json().data, s.inactive); assert.equal(r.json().api, 'upgraded');
    assert.deepEqual(f.sent.find((x) => x.path === packagePaths('upgraded').inactive).query, { AudiencePackageID: PKG, aavid: AAVID, gfversion: '1.0.0.1' });
    const legacy = pageFactory(({ url }) => { assert.equal(url.pathname, packagePaths('legacy').inactive); assert.equal(url.searchParams.get('pkgId'), PKG); assert.equal(url.searchParams.has('AudiencePackageID'), false); return ok({}); });
    r = await runQc('audience-package-inactive-crowds', ['--id', PKG, '--api', 'legacy'], legacy);
    assert.equal(r.code, 0, r.err); assert.deepEqual(r.json().data, {});
    // a "data" that is there and is not an object is not an answer (a missing or null one is: see the next test)
    for (const answer of [ok([]), ok('x'), ok(7), ok(false), ok(0), ok(''), ok(true)]) {
        r = await runQc('audience-package-inactive-crowds', ['--id', PKG], pageFactory(() => answer));
        assert.equal(r.code, 1, JSON.stringify(answer)); assert.match(r.err, /SCHEMA_MISMATCH/);
    }
});

test('inactive-crowds: an answer without data is what the page reads as "no invalidated crowds" (`if (!r.data) return`): an explicit empty result, flagged; the fields the page reads are projected and type-checked', async () => {
    for (const answer of [ok(null), { status_code: 0, message: 'ok' }, { status_code: 0, message: 'ok', data: undefined }]) {
        const f = pageFactory(() => answer);
        const r = await runQc('audience-package-inactive-crowds', ['--id', PKG], f);
        assert.equal(r.code, 0, `${JSON.stringify(answer)}: ${r.err}`);
        const d = r.json();
        assert.deepEqual(d.data, { existInActiveCrowd: false, inActiveRetargetingTags: [] }); assert.equal(d.answeredWithoutData, true);
        assert.equal(d.exists, false); assert.deepEqual(d.crowds, []); assert.match(d.note, /no invalidated crowds/);
        assert.equal(f.made, f.closed);
    }
    // the page's shape: existInActiveCrowd and the rows { retargetingTag, name, inActiveType }
    const rows = [{ retargetingTag: '9300000000000511', name: 'crowd-a', inActiveType: 1 }, { retargetingTag: 930000000000512, name: 'crowd-b', inActiveType: 2 }, { retargetingTag: 'x', inActiveType: null }, { name: 5 }];
    let r = await runQc('audience-package-inactive-crowds', ['--id', PKG], pageFactory(() => ok({ existInActiveCrowd: true, inActiveRetargetingTags: rows })));
    assert.equal(r.code, 0, r.err);
    let d = r.json();
    assert.equal(d.exists, true); assert.equal(d.answeredWithoutData, undefined); assert.deepEqual(d.data.inActiveRetargetingTags, rows, 'data stays as the platform sent it');
    assert.deepEqual(d.crowds, [{ id: '9300000000000511', name: 'crowd-a', type: 1 }, { id: '930000000000512', name: 'crowd-b', type: 2 }, { id: null, name: null, type: null }, { id: null, name: null, type: null }]);
    // an empty object and a null list are accepted (the page tolerates them), and say nothing is known about existence
    r = await runQc('audience-package-inactive-crowds', ['--id', PKG], pageFactory(() => ok({})));
    assert.equal(r.code, 0); assert.equal(r.json().exists, null); assert.deepEqual(r.json().crowds, []);
    r = await runQc('audience-package-inactive-crowds', ['--id', PKG], pageFactory(() => ok({ existInActiveCrowd: false, inActiveRetargetingTags: null })));
    assert.equal(r.code, 0); assert.equal(r.json().exists, false); assert.deepEqual(r.json().crowds, []);
    // present and of the wrong type: SCHEMA_MISMATCH, never read as "none"
    for (const data of [{ existInActiveCrowd: 'yes' }, { existInActiveCrowd: 1 }, { existInActiveCrowd: null }, { inActiveRetargetingTags: {} }, { inActiveRetargetingTags: 'x' }, { inActiveRetargetingTags: [1] },
        { inActiveRetargetingTags: [null] }, { inActiveRetargetingTags: [[]] }, { existInActiveCrowd: true, inActiveRetargetingTags: [{}, 'x'] }]) {
        r = await runQc('audience-package-inactive-crowds', ['--id', PKG], pageFactory(() => ok(data)));
        assert.equal(r.code, 1, JSON.stringify(data)); assert.match(r.err, /SCHEMA_MISMATCH/, JSON.stringify(data));
    }
    // the legacy route reads the same way
    r = await runQc('audience-package-inactive-crowds', ['--id', PKG, '--api', 'legacy'], pageFactory(({ url }) => { assert.equal(url.pathname, packagePaths('legacy').inactive); return ok(null); }));
    assert.equal(r.code, 0, r.err); assert.equal(r.json().answeredWithoutData, true);
    const help = (await runQc('audience-package-inactive-crowds', ['--help'], { make: () => assert.fail('local') })).out;
    assert.match(help, /without data/); assert.match(help, /existInActiveCrowd/); assert.match(help, /retargetingTag/);
});

test('a bind preview on a package whose invalidated-crowd read answers without data reports "none" (flagged), not "unavailable"', async () => {
    const { r, d } = await go('audience-package-bind', bind([ADS[0]]), fresh(), {
        hook: ({ method, url }) => (method === 'GET' && url.pathname === packagePaths('upgraded').inactive ? { status_code: 0, message: 'ok' } : undefined),
    });
    assert.equal(r.code, 0, r.err);
    const inactive = d().inactiveCrowds;
    assert.equal(inactive.unavailable, undefined); assert.equal(inactive.answeredWithoutData, true);
    assert.deepEqual(inactive.data, { existInActiveCrowd: false, inActiveRetargetingTags: [] }); assert.equal(item(r).outcome, 'PREVIEW');
});

test('a failing invalidated-crowd read does not stop a preview of a bind: it is reported, the run goes on', async () => {
    const { r, d } = await go('audience-package-bind', bind([ADS[0]]), fresh(), {
        hook: ({ method, url }) => (method === 'GET' && url.pathname === packagePaths('upgraded').inactive ? { status_code: 5000, message: 'no answer', data: null } : undefined),
    });
    assert.equal(r.code, 0, r.err);
    assert.match(d().inactiveCrowds.unavailable, /5000|no answer/);
    assert.equal(item(r).outcome, 'PREVIEW');
});

test('a wall met by the invalidated-crowd read still stops the run (76)', async () => {
    const { r, s } = await go('audience-package-bind', bind([ADS[0]], ['--execute']), fresh(), {
        hook: ({ method, url }) => (method === 'GET' && url.pathname === packagePaths('upgraded').inactive ? raw({ sent: true, status: 429, contentType: 'application/json', text: '{}' }) : undefined),
    });
    assert.equal(r.code, 76, r.err); assert.equal(s.writes.length, 0);
});

test('the fake package keeps its definition when only links change (sanity of the fixture)', async () => {
    const s = fresh();
    await go('audience-package-bind', bind([ADS[0]], ['--execute']), s);
    assert.deepEqual(s.packages[0].audience, basic());
    assert.deepEqual(represent(basic()).gender, '2');
});

test('the write acts as ONE account: --aavid goes into the query and the body alike (and a request that named another would be refused by the base)', async () => {
    const seen = [];
    const other = '9300000000000777';
    const { r } = await go('audience-package-bind', bind([ADS[0]], ['--execute', '--aavid', other]), fresh(), {
        hook: ({ method, url, body }) => { if (method === 'POST') { seen.push([url.searchParams.get('aavid'), body.aavid]); return ok({}); } return undefined; },
    });
    assert.deepEqual(seen, [[other, other]]);
    assert.equal(r.code, 1, 'nothing was linked by this fake answer, so the read-back does not call it a success'); assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED');
});

test('--out that cannot be written is a usage error before anything is made, for every write command', async () => {
    for (const [name, argv] of [['audience-package-bind', bind([ADS[0]])], ['audience-package-unbind', unbind(ADS[0])], ['audience-package-copy', ['--source', PKG]]]) {
        const f = pageFactory(() => assert.fail('no request'));
        const r = await runQc(name, [...argv, '--execute', '--out', '/nonexistent-dir/x.json'], f);
        assert.equal(r.code, 2, `${name}: ${r.err}`); assert.equal(f.made, 0);
    }
});

test('--api legacy reads the package on the legacy routes and writes the same link requests (no fallback between the two)', async () => {
    const s = fresh(); const f = pageFactory(packagePlatform(s));
    const r = await runQc('audience-package-bind', bind([ADS[0]], ['--execute', '--api', 'legacy']), f);
    assert.equal(r.code, 0, r.err + r.out);
    const seen = seenOf(f);
    assert.ok(seen.includes('GET /ad/ecom/marketing/api/v1/targetPkg/list') && seen.includes('GET /ad/ecom/marketing/api/v1/targetPkg/detail'));
    assert.ok(!seen.some((x) => x.includes('/ad/api/creation/')), `no upgraded route: ${seen.join(' | ')}`);
    assert.equal(posts(f).length, 1); assert.equal(posts(f)[0].path, BIND_PATH);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.equal(f.sent.find((x) => x.path.endsWith('/targetPkg/list')).query.needRelatedAdCount, 'true');
    assert.deepEqual(r.json().inactiveCrowds, { path: packagePaths('legacy').inactive, data: { inActiveRetargetingTags: [] } });
    assert.equal(f.sent.find((x) => x.path === packagePaths('legacy').inactive).query.pkgId, PKG);
});

test('a package with the 抖音号粉丝 exclusion: the bind result carries the page\'s warning; a plain package carries none, and unbind has no such field', async () => {
    const withFans = newState();
    addPackage(withFans, { audience: { audienceType: 0, district: 'all', qcLimitedRegion: 1, customCrowdEnabled: 1, ownAwemeNumber: '9300000000000513', filterOwnAwemeFansVTwo: 1, retargetingTags: [], retargetingTagsExclude: [], autoExtendEnabled: 0 } });
    const a = await go('audience-package-bind', bind([ADS[0]]), withFans);
    assert.equal(a.r.code, 0, a.r.err); assert.equal(a.d().impact.warnings.length, 1); assert.match(a.d().impact.warnings[0], /抖音号粉丝/);
    const plain = await go('audience-package-bind', bind([ADS[0]]));
    assert.deepEqual(plain.d().impact.warnings, []);
    const off = newState(); addPackage(off, { audience: { audienceType: 0, district: 'all', qcLimitedRegion: 1, customCrowdEnabled: 1, filterAwemeFansCount: 1000, retargetingTags: [], retargetingTagsExclude: [], autoExtendEnabled: 0 } });
    assert.deepEqual((await go('audience-package-bind', bind([ADS[0]]), off)).d().impact.warnings, []);
    const un = await go('audience-package-unbind', unbind(ADS[0]), (() => { const s = newState(); addPackage(s, { audience: basic(), linked: [ADS[0]] }); return s; })());
    assert.equal('warnings' in un.d().impact, false);
});
