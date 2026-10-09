import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as planBrothers from '../src/commands/qianchuan/plan-brothers.mjs';
import { ENTRY_FIELDS, MAX_PLANS, PATH, brotherOf } from '../src/commands/qianchuan/plan-brothers.mjs';
import { CONTEXT, assertClosed, assertRefusedEarly, fakeTransport, pathOf, queryOf, raw, runWith } from './qianchuan-report-helpers.mjs';
import { fakeFetch, run as httpRun, sessionAt } from './http-helpers.mjs';

// `qianchuan plan-brothers` (QC-02 / QC-11): GET batch_get_brother_ad?ids=<id>, seen on the wire on four plan pages, always answering an EMPTY brotherAdIdMap.
// The one field page code reads from an entry of THIS answer is adId (the plan table's 全店托管 store); the entries below also carry the keys the creation app reads
// from a sibling endpoint (adName, smartBidType, adlabScene), which this command names and never interprets. Every id and name here is made up.

const COMMANDS = { qianchuan: { 'plan-brothers': planBrothers } };
const A = '1000000000000000001';
const B = '1000000000000000002';
const SIB = '1000000000000000091';
const run = (argv, fake) => runWith(['qianchuan', 'plan-brothers', ...argv], fake, COMMANDS);
const answer = (map) => ({ status_code: 0, message: 'success', data: { brotherAdIdMap: map } });
const sibling = (over = {}) => ({ adId: SIB, adName: '测试兄弟计划', smartBidType: 7, adlabScene: 0, ...over });

test('the request is the captured one: GET with ids first, then the account — one plan per request, one after the other', async () => {
    const fake = fakeTransport(() => answer({}));
    const r = await run(['--id', `${A},${B}`], fake);
    assert.equal(r.code, 0, r.err);
    assert.equal(fake.sent.length, 2);
    for (const [i, id] of [A, B].entries()) {
        const req = fake.sent[i];
        assert.equal(req.method, 'GET');
        assert.equal(pathOf(req), PATH);
        assert.deepEqual([...new URL(req.url).searchParams], [['ids', id], ['aavid', CONTEXT.aavid], ['gfversion', CONTEXT.gfversion]]);
        assert.equal(req.body, null);
    }
    assert.equal(PATH, '/ad/api/pmc/v1/uni-promotion/ad/batch_get_brother_ad');
    assertClosed(fake);
});

test('the captured empty map is "no brother" for each plan; an entry is the brother\'s id, its other keys named; entries for other ids are counted, not read', async () => {
    const empty = await run(['--id', A], fakeTransport(() => answer({})));
    assert.deepEqual(empty.json().rows, [{ id: A, brother: null }]);
    assert.deepEqual([empty.json().returned, empty.json().withBrother, empty.json().entryShape, empty.json().unaskedEntries], [1, 0, undefined, undefined]);
    const r = await run(['--id', `${A},${B}`], fakeTransport((req) => (queryOf(req).ids === A ? answer({ [A]: sibling(), [B]: sibling({ adId: '1000000000000000092' }) }) : answer({}))));
    assert.equal(r.code, 0, r.err);
    const j = r.json();
    assert.deepEqual(j.rows[0], { id: A, brother: { adId: SIB, sameAsAsked: false, otherFields: ['adName', 'smartBidType', 'adlabScene'] } });
    assert.doesNotMatch(r.out, /测试兄弟计划/, 'the keys no page code reads from this answer are named, never shown as read');
    assert.deepEqual(j.rows[1], { id: B, brother: null }, 'the map of plan A\'s answer is not read for plan B');
    assert.equal(j.unaskedEntries, 1);
    assert.equal(j.withBrother, 1);
    assert.match(j.entryShape, /unverified/);
    assert.match(j.evidence.answer, /B for an entry's adId .*any other key of an entry is named, not read/);
    assert.deepEqual(ENTRY_FIELDS, ['adId']);
});

test('an entry with only an id, a numeric id, keys of any kind beside it, and the plan named as its own brother: what the page would read, nothing invented', () => {
    const only = brotherOf(answer({ [A]: { adId: SIB } }), A, 'x').brother;
    assert.deepEqual(only, { adId: SIB, sameAsAsked: false, otherFields: [] });
    assert.equal(brotherOf(answer({ [A]: { adId: 77 } }), A, 'x').brother.adId, '77', 'a safe whole number is an id');
    assert.equal(brotherOf(answer({ [A]: { adId: 1 } }), A, 'x').brother.adId, '1', '1 is the smallest id');
    assert.equal(brotherOf(answer({ [A]: { adId: '7' } }), A, 'x').brother.adId, '7', 'a one-digit text is an id');
    assert.equal(brotherOf(answer({ [A]: { adId: '9'.repeat(32) } }), A, 'x').brother.adId, '9'.repeat(32), 'a text of 32 digits is the longest id');
    assert.throws(() => brotherOf(answer({ [A]: { adId: '9'.repeat(33) } }), A, 'x'), /SCHEMA_MISMATCH.*not digits/);
    assert.throws(() => brotherOf(answer({ [A]: { adId: '0123' } }), A, 'x'), /SCHEMA_MISMATCH.*not digits/, 'an id has no leading zero');
    // keys beside adId are not read, so no kind of theirs is a contract: a text bid type, a fractional scene, a numeric name are named like any other key
    const odd = brotherOf(answer({ [A]: sibling({ smartBidType: '7', adlabScene: 0.5, adName: 12, extra: [] }) }), A, 'x').brother;
    assert.deepEqual(odd, { adId: SIB, sameAsAsked: false, otherFields: ['adName', 'smartBidType', 'adlabScene', 'extra'] });
    assert.equal(brotherOf(answer({ [A]: sibling({ adId: A }) }), A, 'x').brother.sameAsAsked, true);
    // only the asked plan's entry: nothing unasked; two unasked entries are two
    assert.equal(brotherOf(answer({ [A]: sibling() }), A, 'x').unaskedEntries, 0);
    assert.equal(brotherOf(answer({ [B]: sibling(), '1000000000000000093': sibling() }), A, 'x').unaskedEntries, 2);
    assert.equal(brotherOf(answer({ [B]: sibling() }), A, 'x').brother, null, 'an entry for another plan is not this plan\'s brother');
});

test('contract violations are SCHEMA_MISMATCH (exit 1), never "no brother"', async () => {
    const broken = {
        'data missing': { status_code: 0, message: 'ok' },
        'data a list': { status_code: 0, message: 'ok', data: [] },
        'map missing': { status_code: 0, message: 'ok', data: {} },
        'map null': answer(null),
        'map a list': answer([]),
        'entry null': answer({ [A]: null }),
        'entry text': answer({ [A]: SIB }),
        'entry without adId': answer({ [A]: { adName: 'x' } }),
        'adId empty': answer({ [A]: sibling({ adId: '' }) }),
        'adId not digits': answer({ [A]: sibling({ adId: 'ad-1' }) }),
        'adId zero': answer({ [A]: sibling({ adId: 0 }) }),
        'adId above 2^53': answer({ [A]: sibling({ adId: 2 ** 60 }) }),
        'adId negative': answer({ [A]: sibling({ adId: -5 }) }),
        'adId a fraction': answer({ [A]: sibling({ adId: 1.5 }) }),
        'adId true': answer({ [A]: sibling({ adId: true }) }),
        'adId null': answer({ [A]: sibling({ adId: null }) }),
        'entry a list': answer({ [A]: [SIB] }),
    };
    for (const [label, body] of Object.entries(broken)) {
        const fake = fakeTransport(() => body);
        const r = await run(['--id', A], fake);
        assert.equal(r.code, 1, `${label}: ${r.err}`);
        assert.match(r.err, /SCHEMA_MISMATCH/, label);
        assert.equal(r.out, '', label);
        assertClosed(fake, label);
    }
});

test('--raw adds each answer\'s map as sent', async () => {
    const map = { [A]: sibling() };
    const r = await run(['--id', A, '--raw'], fakeTransport(() => answer(map)));
    assert.deepEqual(r.json().raw, [{ id: A, brotherAdIdMap: map }]);
});

test('a refusal is the platform\'s own error (never "no brother", unlike the page\'s wrapper); login 77; a wall stops the run (76) at the first plan', async () => {
    const refused = fakeTransport(() => ({ status_code: 40003, message: '无权限' }));
    const r = await run(['--id', A], refused);
    assert.equal(r.code, 1);
    assert.match(r.err, /PLATFORM_ERROR.*40003.*无权限/);
    assertClosed(refused);
    assert.equal((await run(['--id', A], fakeTransport(() => ({ status_code: 40101, message: '登录信息已失效，请重新登录' })))).code, 77);
    const wall = fakeTransport(() => raw({ sent: true, status: 429, text: '{}', headerNames: [] }));
    assert.equal((await run(['--id', `${A},${B}`], wall)).code, 76);
    assert.equal(wall.sent.length, 1, 'nothing more is asked after a wall');
    assertClosed(wall);
});

test('usage errors come before any transport: no --id, a bad id, a repeated id, more than ten plans, a bad --aavid', async () => {
    const eleven = Array.from({ length: MAX_PLANS + 1 }, (_, i) => String(1000000000000000001n + BigInt(i))).join(',');
    for (const argv of [[], ['--id', ''], ['--id', 'abc'], ['--id', '007'], ['--id', `${A},${A}`], ['--id', eleven], ['--id', A, '--aavid', 'x1'], ['--id', A, '--bogus']]) {
        const fake = fakeTransport(() => answer({}));
        assertRefusedEarly(await run(argv, fake), fake, argv.join(' '));
    }
    for (const argv of [[], ['--id', '']]) {
        assert.match((await run(argv, fakeTransport(() => answer({})))).err, /--id is required: the plan\(s\) whose brother plan to read/, `${argv.join(' ')}: the missing id is named`);
    }
    assert.equal(MAX_PLANS, 10, 'ten plans a run, as the help says');
    const ten = Array.from({ length: MAX_PLANS }, (_, i) => String(1000000000000000001n + BigInt(i))).join(',');
    const fake = fakeTransport(() => answer({}));
    assert.equal((await run(['--id', ten], fake)).code, 0);
    assert.equal(fake.sent.length, MAX_PLANS);
});

test('over HTTP the same GET goes through fetch; an empty 200 is SCHEMA_MISMATCH with exactly one request', async () => {
    const file = sessionAt(['qianchuan'], { qianchuan: { aavid: CONTEXT.aavid, gfversion: CONTEXT.gfversion } });
    const ok = fakeFetch(() => answer({}));
    const r = await httpRun(['qianchuan', 'plan-brothers', '--id', A, '--transport', 'http', '--session-file', file], { fetch: ok, extra: { commands: COMMANDS } });
    assert.equal(r.code, 0, r.err);
    assert.equal(ok.calls.length, 1);
    assert.equal(new URL(ok.calls[0].url).pathname, PATH);
    assert.equal(new URL(ok.calls[0].url).searchParams.get('ids'), A);
    const empty = fakeFetch(() => new Response('', { status: 200, headers: { 'content-type': 'application/json' } }));
    const r2 = await httpRun(['qianchuan', 'plan-brothers', '--id', A, '--transport', 'http', '--session-file', file], { fetch: empty, extra: { commands: COMMANDS } });
    assert.equal(r2.code, 1);
    assert.match(r2.err, /SCHEMA_MISMATCH.*0 bytes/);
    assert.equal(empty.calls.length, 1);
});

test('--help says what a brother plan is, that only empty maps were seen, that adId is the one field read and the rest is named, and one plan per request', async () => {
    const r = await runWith(['qianchuan', 'plan-brothers', '--help'], null, COMMANDS);
    assert.equal(r.code, 0);
    assert.match(r.out, /^dy qianchuan plan-brothers — /);
    assert.match(r.out, /grade A/);
    assert.match(r.out, /Only EMPTY maps have been seen/);
    assert.match(r.out, /adId is the one field page code\s+reads from this answer/);
    assert.match(r.out, /only named in otherFields/);
    assert.match(r.out, /are likely, as a\s+sibling endpoint of the creation app answers them/, 'whose reader adName / smartBidType / adlabScene belong to: a sibling endpoint\'s, not this answer\'s');
    assert.match(r.out, /one plan per request/);
    assert.match(r.out, /HTTP form has not been sampled/);
});
