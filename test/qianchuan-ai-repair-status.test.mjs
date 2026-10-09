import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as aiRepairStatus from '../src/commands/qianchuan/ai-repair-status.mjs';
import {
    ACTIVE_COUNTS, AUTO_APPROVE, CAPTURED_STATUS, INACTIVE_COUNTS, PATH, autoApproveOf, cardQuery, cardRequest, repairStatusOf,
} from '../src/commands/qianchuan/ai-repair-status.mjs';
import { SITES } from '../src/sites.mjs';
import { CONTEXT, assertClosed, assertRefusedEarly, fakeTransport, pathOf, raw, runWith } from './qianchuan-report-helpers.mjs';
import { fakeFetch, run as httpRun, sessionAt } from './http-helpers.mjs';

// `qianchuan ai-repair-status` (QC-10 / QC-11): POST get-repair-pack-info?gfversion&aavid { NeedShowData: true }, seen on the wire (the plan table header's form):
// data { status: 0, inactiveData { newAddMaterialNum, toApproveMaterialNum, toApproveAdNum } }; another status, activeData and the meaning of the counts come from the
// page's code, which reads inactiveData only when the card is off and activeData only when it is on (a missing block is empty to it). Every number is made up.

const COMMANDS = { qianchuan: { 'ai-repair-status': aiRepairStatus } };
const run = (argv, fake) => runWith(['qianchuan', 'ai-repair-status', ...argv], fake, COMMANDS);
const inactive = (over = {}) => ({ newAddMaterialNum: 3, toApproveMaterialNum: 5, toApproveAdNum: 2, ...over });
const answer = (data) => ({ status_code: 0, message: 'success', data });

test('the request is the plan table header\'s: POST with the account in the query (gfversion first, as captured) and the body {"NeedShowData":true}', async () => {
    const fake = fakeTransport(() => answer({ status: 0, inactiveData: inactive() }));
    const r = await run([], fake);
    assert.equal(r.code, 0, r.err);
    assert.equal(fake.sent.length, 1);
    const req = fake.sent[0];
    assert.equal(req.method, 'POST');
    assert.equal(pathOf(req), PATH);
    assert.equal(PATH, '/ad/api/pmc/v1/audit/get-repair-pack-info');
    assert.deepEqual([...new URL(req.url).searchParams], [['gfversion', CONTEXT.gfversion], ['aavid', CONTEXT.aavid]], 'the plan table header\'s query order (the tools app\'s form is aavid first)');
    assert.equal(req.body, '{"NeedShowData":true}', 'the captured uni-prom form: one key, no aavid in the body');
    assert.deepEqual(req.headers, [['Content-Type', 'application/json']]);
    assertClosed(fake);
    // a tab without a gfversion: the account alone, as everywhere in the module; --aavid names the account
    const bare = fakeTransport(() => answer({ status: 0, inactiveData: inactive() }), { aavid: CONTEXT.aavid });
    assert.equal((await run([], bare)).code, 0);
    assert.deepEqual([...new URL(bare.sent[0].url).searchParams], [['aavid', CONTEXT.aavid]]);
    const named = fakeTransport(() => answer({ status: 0, inactiveData: inactive() }));
    assert.equal((await run(['--aavid', '5550002'], named)).code, 0);
    assert.deepEqual([...new URL(named.sent[0].url).searchParams], [['gfversion', CONTEXT.gfversion], ['aavid', '5550002']]);
    assert.deepEqual(Object.keys(cardQuery({ aavid: '1', gfversion: '2' })), ['gfversion', 'aavid']);
    assert.deepEqual(cardQuery({ aavid: '1', gfversion: null }), { aavid: '1' });
    const built = cardRequest(SITES.qianchuan, { aavid: '1', gfversion: '2' });
    assert.deepEqual([built.method, new URL(built.url).search, built.body], ['POST', '?gfversion=2&aavid=1', '{"NeedShowData":true}']);
});

test('the captured shape: status 0 is Inactive with the card\'s words, the three counts as sent, no active block, nothing said about the shape', async () => {
    const r = await run([], fakeTransport(() => answer({ status: 0, inactiveData: inactive() })));
    const j = r.json();
    assert.deepEqual(j.autoApprove, { code: 0, name: 'Inactive', words: '未启用自动采纳' });
    assert.deepEqual(j.inactive, { toApproveMaterialNum: 5, toApproveAdNum: 2, newAddMaterialNum: 3 });
    assert.equal(j.active, null);
    assert.deepEqual(j.otherFields, []);
    assert.equal(j.cardShape, undefined, 'the captured shape needs no word about it');
    assert.equal(j.raw, undefined);
    assert.match(j.evidence.answer, /^A for status 0 with its three inactive counts; B for/);
    assert.match(j.evidence.request, /^A \(the plan table header's form, captured 2026-09-28: the body and the query order\)$/, 'the form that was captured: the plan table header\'s');
    assert.deepEqual(AUTO_APPROVE, { 0: 'Inactive', 1: 'Active' });
    assert.equal(CAPTURED_STATUS, 0);
    assert.deepEqual(INACTIVE_COUNTS, ['toApproveMaterialNum', 'toApproveAdNum', 'newAddMaterialNum']);
    assert.deepEqual(ACTIVE_COUNTS, ['todayApproveMaterialNum', 'todaySuccessApproveAdNum', 'todaySuccessApproveMaterialNum', 'todayApproveFailTaskNum', 'newAddMaterialNum']);
});

test('nothing to repair is a card of zeros, not an error: 0 is a count, in the inactive block and in the active one', async () => {
    const r = await run([], fakeTransport(() => answer({ status: 0, inactiveData: { newAddMaterialNum: 0, toApproveMaterialNum: 0, toApproveAdNum: 0 } })));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().inactive, { toApproveMaterialNum: 0, toApproveAdNum: 0, newAddMaterialNum: 0 });
    const on = repairStatusOf(answer({ status: 1, activeData: Object.fromEntries(ACTIVE_COUNTS.map((f) => [f, 0])) }), 'x');
    assert.deepEqual(Object.values(on.active), [0, 0, 0, 0, 0]);
    assert.equal(on.inactive, null);
});

test('the card when it is ON, as the page reads it: the active block alone (no inactive block) is a good answer — inactive null, the active counts, cardShape says it is unverified', async () => {
    const activeOnly = answer({ status: 1, activeData: { todayApproveMaterialNum: 4, todaySuccessApproveAdNum: 1, todaySuccessApproveMaterialNum: 3, todayApproveFailTaskNum: 1, newAddMaterialNum: 2 } });
    const r = await run([], fakeTransport(() => activeOnly));
    assert.equal(r.code, 0, r.err);
    const j = r.json();
    assert.deepEqual(j.autoApprove, { code: 1, name: 'Active', words: '已启用自动采纳' });
    assert.equal(j.inactive, null);
    assert.deepEqual(j.active, { todayApproveMaterialNum: 4, todaySuccessApproveAdNum: 1, todaySuccessApproveMaterialNum: 3, todayApproveFailTaskNum: 1, newAddMaterialNum: 2 });
    assert.match(j.cardShape, /^unverified: only status 0 .* blocks are read as the page's code reads them \(grade B\)$/);
    // status 1 with both blocks: both read; the inactive counts are not required there (a missing one is unknown)
    const both = repairStatusOf(answer({ status: 1, inactiveData: { toApproveMaterialNum: 6 }, activeData: { todayApproveMaterialNum: 4, todaySuccessApproveAdNum: 1, showVideoMaterial: { coverImage: { webUrl: 'u' } } }, extra: 1 }), 'x');
    assert.deepEqual(both.inactive, { toApproveMaterialNum: 6, toApproveAdNum: null, newAddMaterialNum: null });
    assert.deepEqual(both.active, { todayApproveMaterialNum: 4, todaySuccessApproveAdNum: 1, todaySuccessApproveMaterialNum: null, todayApproveFailTaskNum: null, newAddMaterialNum: null });
    assert.deepEqual(both.otherFields, ['extra']);
    assert.doesNotMatch(JSON.stringify(both), /webUrl/, 'the cover image is not projected');
    assert.equal(repairStatusOf(answer({ status: 1, inactiveData: null, activeData: null }), 'x').inactive, null, 'null blocks are absent blocks');
});

test('an unknown status keeps its number and needs no block; status 0 with an active block reads it and says the shape is unverified; --raw adds the answer', async () => {
    const odd = repairStatusOf(answer({ status: 7 }), 'x');
    assert.deepEqual([odd.autoApprove, odd.inactive, odd.active], [{ code: 7, name: null, words: null }, null, null]);
    assert.match(odd.cardShape, /unverified/);
    assert.deepEqual(repairStatusOf(answer({ status: 7, inactiveData: inactive() }), 'x').inactive, { toApproveMaterialNum: 5, toApproveAdNum: 2, newAddMaterialNum: 3 });
    const plain = repairStatusOf(answer({ status: 0, inactiveData: inactive(), activeData: null }), 'x');
    assert.deepEqual([plain.active, plain.cardShape], [null, undefined]);
    const offWithActive = repairStatusOf(answer({ status: 0, inactiveData: inactive(), activeData: {} }), 'x');
    assert.deepEqual(offWithActive.active, { todayApproveMaterialNum: null, todaySuccessApproveAdNum: null, todaySuccessApproveMaterialNum: null, todayApproveFailTaskNum: null, newAddMaterialNum: null });
    assert.match(offWithActive.cardShape, /unverified/);
    const body = answer({ status: 0, inactiveData: inactive() });
    const r = await run(['--raw'], fakeTransport(() => body));
    assert.deepEqual(r.json().raw, body);
});

test('autoApproveOf reads the status alone — the switch a write compares: the counts, broken or missing, are not read; data and status are checked', () => {
    assert.deepEqual(autoApproveOf(answer({ status: 1 }), 'x'), { code: 1, name: 'Active', words: '已启用自动采纳' });
    assert.deepEqual(autoApproveOf(answer({ status: 0, inactiveData: 'not an object' }), 'x'), { code: 0, name: 'Inactive', words: '未启用自动采纳' });
    assert.deepEqual(autoApproveOf(answer({ status: 0, inactiveData: { toApproveMaterialNum: -1 } }), 'x').code, 0);
    assert.deepEqual(autoApproveOf(answer({ status: 9 }), 'x'), { code: 9, name: null, words: null });
    for (const bad of [{ status_code: 0 }, answer([]), answer({}), answer({ status: '1' }), answer({ status: 1.5 }), answer({ status: null })]) {
        assert.throws(() => autoApproveOf(bad, 'x'), /SCHEMA_MISMATCH/);
    }
});

test('contract violations are SCHEMA_MISMATCH (exit 1)', async () => {
    const broken = {
        'data missing': { status_code: 0, message: 'ok' },
        'data a list': answer([]),
        'status missing': answer({ inactiveData: inactive() }),
        'status text': answer({ status: '0', inactiveData: inactive() }),
        'status null': answer({ status: null, inactiveData: inactive() }),
        'status 0 without inactive': answer({ status: 0 }),
        'status 0 with inactive null': answer({ status: 0, inactiveData: null }),
        'status 0 with an active block only': answer({ status: 0, activeData: { todayApproveMaterialNum: 1 } }),
        'inactive a list': answer({ status: 0, inactiveData: [] }),
        'a count missing at status 0': answer({ status: 0, inactiveData: { newAddMaterialNum: 1, toApproveMaterialNum: 2 } }),
        'a count null at status 0': answer({ status: 0, inactiveData: inactive({ toApproveAdNum: null }) }),
        'a count text': answer({ status: 0, inactiveData: inactive({ toApproveAdNum: '2' }) }),
        'a count negative': answer({ status: 0, inactiveData: inactive({ toApproveMaterialNum: -1 }) }),
        'a count fraction': answer({ status: 0, inactiveData: inactive({ newAddMaterialNum: 1.5 }) }),
        'status 1 with inactive text': answer({ status: 1, inactiveData: 'x' }),
        'status 1 with inactive a list': answer({ status: 1, inactiveData: [] }),
        'status 1 with an inactive count text': answer({ status: 1, inactiveData: { toApproveMaterialNum: '3' } }),
        'unknown status with an inactive count negative': answer({ status: 7, inactiveData: { toApproveAdNum: -1 } }),
        'active a list': answer({ status: 1, inactiveData: inactive(), activeData: [] }),
        'active text': answer({ status: 1, activeData: 'on' }),
        'active count text': answer({ status: 1, inactiveData: inactive(), activeData: { todayApproveMaterialNum: 'four' } }),
        'active count negative': answer({ status: 1, inactiveData: inactive(), activeData: { todayApproveFailTaskNum: -2 } }),
        'active badge count fraction': answer({ status: 1, activeData: { newAddMaterialNum: 0.5 } }),
        'active count at status 0 negative': answer({ status: 0, inactiveData: inactive(), activeData: { todaySuccessApproveAdNum: -1 } }),
    };
    for (const [label, body] of Object.entries(broken)) {
        const fake = fakeTransport(() => body);
        const r = await run([], fake);
        assert.equal(r.code, 1, `${label}: ${r.err}`);
        assert.match(r.err, /SCHEMA_MISMATCH/, label);
        assert.equal(r.out, '', label);
        assertClosed(fake, label);
    }
});

test('a refusal is the platform\'s own error; login 77; a wall 76 with one request; usage errors before any transport', async () => {
    const refused = fakeTransport(() => ({ status_code: 40003, message: '无权限' }));
    const r = await run([], refused);
    assert.equal(r.code, 1);
    assert.match(r.err, /PLATFORM_ERROR.*40003.*无权限/);
    assertClosed(refused);
    assert.equal((await run([], fakeTransport(() => ({ status_code: 40101, message: '登录信息已失效，请重新登录' })))).code, 77);
    const wall = fakeTransport(() => raw({ sent: true, status: 429, text: '{}', headerNames: [] }));
    assert.equal((await run([], wall)).code, 76);
    assert.equal(wall.sent.length, 1);
    for (const argv of [['--aavid', 'x1'], ['--to', 'on'], ['--bogus']]) {
        const fake = fakeTransport(() => answer({ status: 0, inactiveData: inactive() }));
        assertRefusedEarly(await run(argv, fake), fake, argv.join(' '));
    }
});

test('over HTTP the same POST goes through fetch; an empty 200 is SCHEMA_MISMATCH with exactly one request', async () => {
    const file = sessionAt(['qianchuan'], { qianchuan: { aavid: CONTEXT.aavid, gfversion: CONTEXT.gfversion } });
    const ok = fakeFetch(() => answer({ status: 0, inactiveData: inactive() }));
    const r = await httpRun(['qianchuan', 'ai-repair-status', '--transport', 'http', '--session-file', file], { fetch: ok, extra: { commands: COMMANDS } });
    assert.equal(r.code, 0, r.err);
    const posts = ok.calls.filter((c) => new URL(c.url).pathname === PATH);
    assert.equal(posts.length, 1);
    assert.equal(posts[0].body, '{"NeedShowData":true}');
    assert.deepEqual([...new URL(posts[0].url).searchParams.keys()], ['gfversion', 'aavid'], 'the same query order over HTTP');
    const empty = fakeFetch((c) => (new URL(c.url).pathname === PATH ? new Response('', { status: 200, headers: { 'content-type': 'application/json' } }) : {}));
    const r2 = await httpRun(['qianchuan', 'ai-repair-status', '--transport', 'http', '--session-file', file], { fetch: empty, extra: { commands: COMMANDS } });
    assert.equal(r2.code, 1);
    assert.match(r2.err, /SCHEMA_MISMATCH.*0 bytes/);
    assert.equal(empty.calls.filter((c) => new URL(c.url).pathname === PATH).length, 1);
});

test('--help says what is seen (A), what is the page\'s reading (B), that the blocks go by the status, and that the write compares the status only', async () => {
    const r = await runWith(['qianchuan', 'ai-repair-status', '--help'], null, COMMANDS);
    assert.equal(r.code, 0);
    assert.match(r.out, /^dy qianchuan ai-repair-status — /);
    assert.match(r.out, /\?gfversion&aavid/);
    assert.match(r.out, /grade A/);
    assert.match(r.out, /grade B, said in cardShape/);
    assert.match(r.out, /for status 0 those counts are required/);
    assert.match(r.out, /The page reads the blocks by the status \(inactive when it is off, active when it is on\) and takes a missing one as empty/);
    assert.match(r.out, /compares the status only/);
    assert.match(r.out, /HTTP form has not been sampled/);
});
