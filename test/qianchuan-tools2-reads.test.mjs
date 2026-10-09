import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pageFactory, AAVID, raw } from './qianchuan-write-helpers.mjs';
import { ADS, PKG, ok, runQc } from './qianchuan-tools2-helpers.mjs';
import { fakeFetch, run as runHttp, sessionAt } from './http-helpers.mjs';
import { BINDABLE_PATH, DISTRICT_REVERSE_PATH, packagePaths, parseCodeList } from '../src/commands/qianchuan/tools2-audience-reads.mjs';
import { tools2Commands } from '../src/commands/qianchuan/tools2-commands.mjs';

// The district reversal, the page's name check and the HTTP form of one read of the family. Every id, name and number is made up.
const CODES = ['310000', '440300'];
const REVERSED = ['110000', '120000', '130000'];
const go = (name, argv, handler) => { const f = pageFactory(handler); return runQc(name, argv, f).then((r) => ({ r, f })); };

test('district reversal: the page\'s request (codes joined, version, level 0) and the list the platform answers', async () => {
    const { r, f } = await go('audience-districts-reverse', ['--codes', CODES.join(','), '--region-ver', 'region-fixture-1'], () => ok(REVERSED));
    assert.equal(r.code, 0, r.err);
    const sent = f.sent.find((x) => x.path === DISTRICT_REVERSE_PATH);
    assert.equal(sent.method, 'GET');
    assert.deepEqual(sent.query, { codes: '310000,440300', version: 'region-fixture-1', level: '0', aavid: AAVID, gfversion: '1.0.0.1' });
    assert.deepEqual(r.json().reversed, REVERSED); assert.equal(r.json().returned, 3);
    assert.deepEqual(r.json().codes, CODES); assert.equal(r.json().regionVer, 'region-fixture-1');
    assert.equal(f.made, f.closed);
});

test('district reversal: an empty complement is data; numbers that are exact ids are accepted as their text', async () => {
    let out = await go('audience-districts-reverse', ['--codes', '310000', '--region-ver', 'v'], () => ok([]));
    assert.equal(out.r.code, 0); assert.deepEqual(out.r.json().reversed, []);
    out = await go('audience-districts-reverse', ['--codes', '310000', '--region-ver', 'v'], () => ok([110000, '120000']));
    assert.deepEqual(out.r.json().reversed, ['110000', '120000']);
});

test('district reversal: an answer that is not a list of region codes is SCHEMA_MISMATCH (there is no local fallback)', async () => {
    for (const data of [null, {}, { codes: REVERSED }, 'x', 7, [null], [{}], [1.5], ['abc'], ['007'], [9007199254740993], REVERSED.concat(REVERSED[0])]) {
        const { r, f } = await go('audience-districts-reverse', ['--codes', '310000', '--region-ver', 'v'], () => ok(data));
        assert.equal(r.code, 1, JSON.stringify(data)); assert.match(r.err, /SCHEMA_MISMATCH/);
        assert.equal(f.made, f.closed);
    }
    const { r } = await go('audience-districts-reverse', ['--codes', '310000', '--region-ver', 'v'], () => ({ status_code: 0, message: 'ok' }));
    assert.equal(r.code, 1); assert.match(r.err, /SCHEMA_MISMATCH/);
});

test('district reversal: a business error passes through, a login answer is 77, a wall is 76; each closes its transport', async () => {
    let out = await go('audience-districts-reverse', ['--codes', '310000', '--region-ver', 'v'], () => ({ status_code: 4001, message: 'unknown version', data: null }));
    assert.equal(out.r.code, 1); assert.match(out.r.err, /4001/); assert.match(out.r.err, /unknown version/); assert.equal(out.f.made, out.f.closed);
    out = await go('audience-districts-reverse', ['--codes', '310000', '--region-ver', 'v'], () => ({ status_code: 2100, message: '登录已过期，请重新登录', data: null }));
    assert.equal(out.r.code, 77); assert.equal(out.f.made, out.f.closed);
    out = await go('audience-districts-reverse', ['--codes', '310000', '--region-ver', 'v'], () => raw({ sent: true, status: 429, contentType: 'application/json', text: '{}' }));
    assert.equal(out.r.code, 76); assert.equal(out.f.sent.length, 1); assert.equal(out.f.made, out.f.closed);
});

test('district reversal: usage errors come before any transport', async () => {
    const many = Array.from({ length: 801 }, (_, i) => String(100000 + i)).join(',');
    for (const argv of [[], ['--codes', '310000'], ['--region-ver', 'v'], ['--codes', '', '--region-ver', 'v'], ['--codes', '310000,310000', '--region-ver', 'v'], ['--codes', '3100x0', '--region-ver', 'v'],
        ['--codes', '031000', '--region-ver', 'v'], ['--codes', many, '--region-ver', 'v'], ['--codes', '310000', '--region-ver', ' '], ['--codes', '310000', '--region-ver', 'x'.repeat(41)],
        ['--codes', '310000', '--region-ver', ' v'], ['--codes', '310000', '--region-ver', 'v', '--aavid', 'z']]) {
        const f = pageFactory(() => assert.fail('no request'));
        const r = await runQc('audience-districts-reverse', argv, f);
        assert.equal(r.code, 2, argv.join(' ')); assert.equal(f.made, 0);
    }
    assert.deepEqual(parseCodeList('310000, 440300 ,'), ['310000', '440300']);
    assert.equal(parseCodeList(Array.from({ length: 800 }, (_, i) => String(100000 + i)).join(',')).length, 800);
});

test('name check: upgraded asks { Name, campaignType: 1 }, legacy { name, campaignType: 1 } on its own path; isExisted must be true or false', async () => {
    let seen;
    let out = await go('audience-package-name-check', ['--name', 'Fixture-pkg'], ({ url }) => { seen = url; return ok({ isExisted: true }); });
    assert.equal(out.r.code, 0, out.r.err); assert.equal(out.r.json().exists, true); assert.equal(seen.pathname, packagePaths('upgraded').nameCheck);
    assert.equal(seen.searchParams.get('Name'), 'Fixture-pkg'); assert.equal(seen.searchParams.get('campaignType'), '1'); assert.equal(seen.searchParams.has('name'), false);
    out = await go('audience-package-name-check', ['--name', 'Fixture-pkg', '--api', 'legacy'], ({ url }) => { seen = url; return ok({ isExisted: false }); });
    assert.equal(out.r.json().exists, false); assert.equal(seen.pathname, packagePaths('legacy').nameCheck);
    assert.equal(seen.searchParams.get('name'), 'Fixture-pkg'); assert.equal(seen.searchParams.has('Name'), false);
    for (const data of [null, {}, { isExisted: 'true' }, { isExisted: 1 }, [], 'x']) {
        out = await go('audience-package-name-check', ['--name', 'n'], () => ok(data));
        assert.equal(out.r.code, 1, JSON.stringify(data)); assert.match(out.r.err, /SCHEMA_MISMATCH/); assert.equal(out.f.made, out.f.closed);
    }
});

test('name check: the page\'s own name rules are usage errors before any transport (trimmed, 20 by the page\'s count, no emoji)', async () => {
    for (const argv of [[], ['--name', ''], ['--name', ' x'], ['--name', 'x'.repeat(41)], ['--name', '测'.repeat(21)], ['--name', 'a\u{1F600}'], ['--name', 'n', '--api', 'v3'], ['--name', 'n', '--aavid', 'q']]) {
        const f = pageFactory(() => assert.fail('no request'));
        const r = await runQc('audience-package-name-check', argv, f);
        assert.equal(r.code, 2, argv.join(' ')); assert.equal(f.made, 0);
    }
    const okName = await go('audience-package-name-check', ['--name', 'x'.repeat(40)], () => ok({ isExisted: false }));
    assert.equal(okName.r.code, 0, okName.r.err);
});

test('help of every read says what it does, is local, and starts like a read command', async () => {
    for (const name of ['audience-districts-reverse', 'audience-package-name-check', 'audience-package-bindable-ads', 'audience-package-inactive-crowds']) {
        const r = await runQc(name, ['--help'], { make: () => assert.fail('help is local') });
        assert.equal(r.code, 0, r.err);
        assert.match(r.out, new RegExp(`^dy qianchuan ${name} — .*\\(read only\\)`));
    }
});

// ---------------------------------------------------------------------------------------------------------------------
// the HTTP form of one read of the family: the same request through fetch, and an empty 200 is not "no data"

test('over HTTP: audience-package-bindable-ads sends the same request through fetch, and an empty 200 is SCHEMA_MISMATCH with exactly ONE request', async () => {
    const file = sessionAt(['qianchuan'], { qianchuan: { aavid: '5550001', gfversion: '9.9.9.1' } });
    const answer = { data: { audiencePackageNotRelatedAds: [{ id: ADS[0], name: 'plan-1' }], pagination: { totalNum: '1' } }, status_code: 0, message: 'success' };
    const fetch = fakeFetch(() => answer);
    const r = await runHttp(['qianchuan', 'audience-package-bindable-ads', '--id', PKG, '--transport', 'http', '--session-file', file], { fetch, extra: { commands: { qianchuan: tools2Commands } } });
    assert.equal(r.code, 0, r.err);
    assert.equal(fetch.calls.length, 1);
    const url = new URL(fetch.calls[0].url);
    assert.equal(fetch.calls[0].method, 'GET'); assert.equal(url.pathname, BINDABLE_PATH);
    assert.deepEqual(Object.fromEntries(url.searchParams), { Page: '1', PageSize: '10', pkgId: PKG, Keyword: '', CampaignScene: '0', aavid: '5550001', gfversion: '9.9.9.1' });
    assert.deepEqual(r.json().rows.map((x) => x.adId), [ADS[0]]);

    const empty = fakeFetch(() => new Response('', { status: 200, headers: { 'content-type': 'application/json' } }));
    const bad = await runHttp(['qianchuan', 'audience-package-bindable-ads', '--id', PKG, '--transport', 'http', '--session-file', file], { fetch: empty, extra: { commands: { qianchuan: tools2Commands } } });
    assert.equal(bad.code, 1, bad.err); assert.match(bad.err, /SCHEMA_MISMATCH/);
    assert.equal(empty.calls.length, 1, 'no retry');
});

test('over HTTP: the district reversal and the name check take the same path (an empty 200 is SCHEMA_MISMATCH, one request)', async () => {
    const file = sessionAt(['qianchuan'], { qianchuan: { aavid: '5550001', gfversion: '9.9.9.1' } });
    const cases = [
        [['audience-districts-reverse', '--codes', '310000', '--region-ver', 'v'], DISTRICT_REVERSE_PATH, { data: REVERSED, status_code: 0, message: 'ok' }],
        [['audience-package-name-check', '--name', 'n'], packagePaths('upgraded').nameCheck, { data: { isExisted: false }, status_code: 0, message: 'ok' }],
        [['audience-package-inactive-crowds', '--id', PKG], packagePaths('upgraded').inactive, { data: {}, status_code: 0, message: 'ok' }],
    ];
    for (const [argv, path, answer] of cases) {
        const fetch = fakeFetch(() => answer);
        const good = await runHttp(['qianchuan', ...argv, '--transport', 'http', '--session-file', file], { fetch, extra: { commands: { qianchuan: tools2Commands } } });
        assert.equal(good.code, 0, `${argv[0]}: ${good.err}`); assert.equal(new URL(fetch.calls[0].url).pathname, path); assert.equal(fetch.calls.length, 1);
        const empty = fakeFetch(() => new Response('', { status: 200, headers: { 'content-type': 'application/json' } }));
        const bad = await runHttp(['qianchuan', ...argv, '--transport', 'http', '--session-file', file], { fetch: empty, extra: { commands: { qianchuan: tools2Commands } } });
        assert.equal(bad.code, 1, argv[0]); assert.match(bad.err, /SCHEMA_MISMATCH/); assert.equal(empty.calls.length, 1);
    }
});
