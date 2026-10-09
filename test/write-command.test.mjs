import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { DyError, EXIT } from '../src/errors.mjs';
import { SITES } from '../src/sites.mjs';
import {
    AGREEMENT_HELP, AGREEMENT_OPTIONS, WRITE_HELP, WRITE_OPTIONS, finishWrite, identityAdvice, makeWriteTransport, mapLimit, parseIdList, readAgreement,
} from '../src/write-command.mjs';
import { buildRequest } from '../src/request.mjs';
import { OUTCOME, WriteSendError, runWritePlan, sendWrite } from '../src/write-plan.mjs';
import { main } from '../src/cli.mjs';
import { stripComments } from './scan-helpers.mjs';
import { fakeFetch, sessionAt } from './http-helpers.mjs';
import { dispatched, platformAnswer } from './write-helpers.mjs';

// Ids, values and file contents here are made up.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-write-command-'));
const file = (name, content) => { const p = path.join(dir, name); fs.writeFileSync(p, typeof content === 'string' ? content : JSON.stringify(content)); return p; };
const usage = (fn, pattern) => assert.throws(fn, (err) => err.exitCode === EXIT.USAGE && pattern.test(err.message), String(pattern));

test('parseIdList: ids stay strings, digits only, unique, bounded', () => {
    assert.deepEqual(parseIdList('1000000000000000001, 1000000000000000002'), ['1000000000000000001', '1000000000000000002']);
    usage(() => parseIdList(''), /needs at least one id/);
    usage(() => parseIdList(' , '), /needs at least one id/);
    usage(() => parseIdList('12,abc'), /"abc" is not an id \(digits only\)/);
    usage(() => parseIdList('12,-3'), /not an id/);
    usage(() => parseIdList('12,12'), /names the same id twice/);
    usage(() => parseIdList('1,2,3', { max: 2 }), /names 3 ids; this write takes at most 2/);
    usage(() => parseIdList('x'.repeat(80), { name: 'plan-ids' }), /--plan-ids: "x{40}" is not an id/);
    assert.equal(parseIdList('7', { name: 'id', max: 1 }).length, 1);
});

test('parseIdList: ids are canonical — no leading zeros, not zero — so "7" and "007" cannot both pass as different targets', () => {
    usage(() => parseIdList('007'), /--ids: "007" is not an id \(no leading zeros, and not zero\)/);
    usage(() => parseIdList('7,007'), /"007" is not an id/);
    usage(() => parseIdList('0'), /"0" is not an id/);
    usage(() => parseIdList('00'), /not an id/);
    assert.deepEqual(parseIdList('10,7,1000000000000000001'), ['10', '7', '1000000000000000001']);
    usage(() => parseIdList('١٢٣'), /not an id \(digits only\)/);
    usage(() => parseIdList('1e3'), /not an id \(digits only\)/);
});

test('readAgreement: the written agreement as a file — objects, requested values, approved current values', () => {
    const object = readAgreement(file('a.json', { targets: [{ id: '1000000000000000001', to: 25, from: 10, note: 'test object' }, { id: '2', to: 'off' }] }));
    assert.deepEqual(object, [
        { id: '1000000000000000001', to: 25, from: 10, note: 'test object' },
        { id: '2', to: 'off', from: null, note: null },
    ]);
    assert.deepEqual(readAgreement(file('b.json', [{ id: 5, to: true, from: null }])), [{ id: '5', to: true, from: null, note: null }], 'a bare array works; a small numeric id becomes a string');
    assert.equal(readAgreement(file('c.json', { note: 'about the whole thing', targets: [{ id: '1', to: 0 }] }))[0].to, 0, 'a requested 0 is a value, not a missing one');
});

test('readAgreement is strict: a typo must not silently drop a guard, and the file\'s content is never echoed', () => {
    const bad = (content, pattern) => usage(() => readAgreement(file(`bad-${Math.random()}.json`, content)), pattern);
    bad('{ not json', /is not valid JSON/);
    bad({}, /lists no targets/);
    bad({ targets: [] }, /lists no targets/);
    bad({ targets: [{ id: '1', to: 1 }], extra: 1 }, /unknown top-level key\(s\): extra/);
    bad({ targets: [{ id: '1', to: 1, frm: 5 }] }, /agreement target 0 has unknown key\(s\): frm/);
    bad({ targets: [{ id: 'abc', to: 1 }] }, /"id" must be an id/);
    bad({ targets: [{ id: 2 ** 60, to: 1 }] }, /"id" must be an id/);
    bad({ targets: [{ id: '1', to: 1 }, { id: '1', to: 2 }] }, /names id 1 twice/);
    bad({ targets: [{ id: '1' }] }, /"to" \(the requested value\) is required/);
    bad({ targets: [{ id: '1', to: { a: 1 } }] }, /"to".*must be a string, number or boolean/);
    bad({ targets: [{ id: '1', to: 1, from: [1] }] }, /"from" must be a string, number or boolean/);
    bad({ targets: [{ id: '1', to: 1, note: 7 }] }, /"note" must be text/);
    bad({ targets: ['1'] }, /agreement target 0 is not an object/);
    usage(() => readAgreement(file('many.json', { targets: [{ id: '1', to: 1 }, { id: '2', to: 1 }] }), { max: 1 }), /lists 2 targets; this write takes at most 1/);
    usage(() => readAgreement(path.join(dir, 'missing.json')), /cannot read --agreement .*ENOENT/);
    usage(() => readAgreement(dir), /not a regular file/);
    usage(() => readAgreement(file('huge.json', ' '.repeat(1_000_100))), /at most 1 MB/);
    try { readAgreement(file('secret.json', '{"targets":[{"id":"1","to":"SECRET-VALUE","from":"x"}], "oops": 1}')); } catch (err) { assert.doesNotMatch(err.message, /SECRET-VALUE/); }
});

test('readAgreement: numbers must be finite and exact, ids canonical, and a key written twice is refused (JSON would keep only the last one)', () => {
    const bad = (raw, pattern) => usage(() => readAgreement(file(`bad-${Math.random()}.json`, raw)), pattern);
    // finite, and exact: a JSON number above 2^53 has already been rounded when it is parsed
    bad('{"targets":[{"id":"1","to":1e999}]}', /agreement target 1: "to" is not a finite number \(write large numbers as strings\)/);
    bad('{"targets":[{"id":"1","to":-1e999}]}', /"to" is not a finite number/);
    bad('{"targets":[{"id":"1","to":12345678901234567890}]}', /"to" is a number too large to be read exactly \(write large numbers as strings\)/);
    bad('{"targets":[{"id":"1","to":5,"from":9007199254740993}]}', /"from" is a number too large to be read exactly \(write large numbers as strings\)/);
    bad('{"targets":[{"id":"1","to":1e21}]}', /too large to be read exactly/);
    const exact = readAgreement(file('exact.json', '{"targets":[{"id":"1","to":9007199254740991,"from":-9007199254740991},{"id":"2","to":12.5},{"id":"3","to":"12345678901234567890"}]}'));
    assert.deepEqual(exact.map((t) => [t.to, t.from]), [[9007199254740991, -9007199254740991], [12.5, null], ['12345678901234567890', null]]);
    // a repeated key: the last one would win silently, and a repeated "from" would switch the approved-value guard off
    bad('{"targets":[{"id":"1","to":5,"from":10,"from":null}]}', /names the same key twice in target 0 \(JSON keeps only the last one/);
    bad('{"targets":[{"id":"1","to":5},{"id":"2","to":5,"to":6}]}', /twice in target 1/);
    bad('{"targets":[{"id":"1","id":"2","to":5}]}', /twice in target 0/);
    bad('{"targets":[{"id":"1","to":5}],"targets":[{"id":"2","to":5}]}', /twice in the top level/);
    bad('[{"id":"1","to":5,"note":"a","note":"b"}]', /twice in target 0/);
    bad('{"targets":[{"id":"1","to":5,"\\u0066rom":1,"from":2}]}', /twice in target 0/);
    bad('{"targets":[{"id":"1","to":5,"note":"x"}],"note":"a","note":"b"}', /twice in the top level/);
    // the same key in DIFFERENT objects is fine; a quote or a brace inside a string is not structure
    const fine = readAgreement(file('fine.json', '{"note":"a \\"quoted\\" } , { text","targets":[{"id":"1","to":"x\\"y","note":"{\\"a\\":1,\\"a\\":2}"},{"id":"2","to":5,"note":"n"}]}'));
    assert.deepEqual(fine.map((t) => t.id), ['1', '2']);
    // canonical ids
    bad('{"targets":[{"id":"007","to":5}]}', /"id" must be an id \(digits without leading zeros/);
    bad('{"targets":[{"id":"7","to":5},{"id":"007","to":6}]}', /agreement target 1: "id" must be an id/);
    bad('{"targets":[{"id":0,"to":5}]}', /"id" must be an id/);
    bad('{"targets":[{"id":"0","to":5}]}', /"id" must be an id/);
    assert.equal(readAgreement(file('n7.json', '{"targets":[{"id":7,"to":5}]}'))[0].id, '7');
    bad('{"targets":[{"id":"1","to":5}] deeply', /is not valid JSON/);
    const deep = `${'['.repeat(20)}${']'.repeat(20)}`;
    bad(`{"targets":[{"id":"1","to":5,"note":"x"}],"x":${deep}}`, /nested more deeply than an agreement can be/);
});

test('readAgreement names at most three unknown keys, each cut short, and says how many there were — a hostile file cannot make a big error', () => {
    const bad = (raw, pattern) => usage(() => readAgreement(file(`bad-${Math.random()}.json`, raw)), pattern);
    // as before for a few keys
    bad({ targets: [{ id: '1', to: 1 }], extra: 1 }, /the agreement has unknown top-level key\(s\): extra$/);
    bad({ targets: [{ id: '1', to: 1, frm: 5 }] }, /agreement target 0 has unknown key\(s\): frm \(allowed: id, to, from, note\)$/);
    bad({ targets: [{ id: '1', to: 1 }], a: 1, b: 1, c: 1 }, /unknown top-level key\(s\): a, b, c$/);
    // more than three: the first three and the count
    bad({ targets: [{ id: '1', to: 1 }], a: 1, b: 1, c: 1, d: 1, e: 1 }, /unknown top-level key\(s\): a, b, c \(and 2 more\)$/);
    bad({ targets: [{ id: '1', to: 1, w: 1, x: 1, y: 1, z: 1 }] }, /agreement target 0 has unknown key\(s\): w, x, y \(and 1 more\) \(allowed: id, to, from, note\)$/);
    // each key is cut to 40 characters
    const long = 'k'.repeat(900_000);
    usage(() => readAgreement(file('longkey.json', `{"targets":[{"id":"1","to":1}],"${long}":1}`)), new RegExp(`^\\[USAGE\\] the agreement has unknown top-level key\\(s\\): k{40}…$`));
    usage(() => readAgreement(file('longkey2.json', `{"targets":[{"id":"1","to":1,"${long}":1}]}`)), /agreement target 0 has unknown key\(s\): k{40}… \(allowed/);
    // 60 000 keys: the message stays small
    const many = Object.fromEntries(Array.from({ length: 60_000 }, (_, i) => [`k${i}`, 1]));
    try {
        readAgreement(file('many-keys.json', { targets: [{ id: '1', to: 1 }], ...many }));
        assert.fail('refused');
    } catch (err) {
        assert.equal(err.exitCode, EXIT.USAGE);
        assert.ok(err.message.length < 200, `the message is ${err.message.length} characters`);
        assert.match(err.message, /unknown top-level key\(s\): k0, k1, k2 \(and 59997 more\)/);
    }
    // the first three are the first three in the file's order, and a key is never echoed whole when it is long, whatever the target
    try {
        readAgreement(file('many-target-keys.json', { targets: [{ id: '1', to: 1, ...many }] }));
        assert.fail('refused');
    } catch (err) {
        assert.ok(err.message.length < 200);
        assert.match(err.message, /agreement target 0 has unknown key\(s\): k0, k1, k2 \(and 59997 more\)/);
    }
});

test('readAgreement accepts what a run gives back as its way back: restore -> { targets: [{ id, to, from }] } is a valid agreement', async () => {
    const plans = [{ id: '1000000000000000001', current: '10', desired: '25' }, { id: '2', current: '5', desired: 'off' }, { id: '3', current: '7', desired: '7', noChange: true }];
    const run = await runWritePlan({ execute: true, plans, send: () => platformAnswer(), verify: async () => new Map([['1000000000000000001', '25'], ['2', 'off']]) });
    assert.equal(run.restore.length, 2);
    const back = readAgreement(file('restore.json', { targets: run.restore.map((r) => ({ id: r.targetId, to: r.to, from: r.from })) }));
    assert.deepEqual(back, [
        { id: '1000000000000000001', to: '10', from: '25', note: null },
        { id: '2', to: '5', from: 'off', note: null },
    ]);
    // ... and a restore whose "from" is empty (the write asked for no value) is still one
    const none = await runWritePlan({ execute: true, plans: [{ id: '9', current: '4', desired: null }], send: () => platformAnswer() });
    assert.deepEqual(readAgreement(file('restore2.json', { targets: none.restore.map((r) => ({ id: r.targetId, to: r.to, from: r.from })) })), [{ id: '9', to: '4', from: null, note: null }]);
});

test('identityAdvice: one line when a real write is about to run without an identity check that ran and matched — not a gate, nothing for a preview', () => {
    const notes = [];
    const ctx = { env: {}, note: (m) => notes.push(m) };
    const matched = { identityCheck: { verdict: 'MATCH', checked: ['shopId'] } };
    assert.equal(identityAdvice({}, ctx, {}), false, 'a preview says nothing');
    assert.equal(identityAdvice({ execute: true }, ctx, {}), true);
    assert.match(notes[0], /no identity check was requested for this write \(--expect-shop-id/);
    assert.equal(identityAdvice({ execute: true, 'expect-shop-id': '1' }, ctx, matched), false, 'asked, and the check ran and matched');
    assert.equal(identityAdvice({ execute: true }, { ...ctx, env: { DY_EXPECT_SHOP_ID: '1' } }, matched), false, 'an environment expectation that was checked counts');
    assert.equal(notes.length, 1);
    // An expectation was given but nothing was checked (this site cannot check that field, so it was left out): the write is unchecked and says so.
    assert.equal(identityAdvice({ execute: true }, { ...ctx, env: { DY_EXPECT_USER_ID: '1' } }, {}), true);
    assert.match(notes[1], /an identity expectation was given, but no identity check of it ran for this write/);
    assert.doesNotMatch(notes[1], /no identity check was requested/);
    // A check that is not a MATCH, a transport that says nothing, and no transport at all are all "not checked".
    for (const t of [{ identityCheck: { verdict: 'OBSERVED' } }, { identityCheck: null }, undefined, null]) {
        assert.equal(identityAdvice({ execute: true, 'expect-shop-id': '1' }, ctx, t), true, JSON.stringify(t));
    }
    assert.equal(notes.length, 6);
    // A MATCH that only compared the account the request itself carried (千川 with --expect-aavid alone: the platform echoes it) did not
    // show who the session is: it carries the check's own `caveat`, and does not count.
    const echo = { identityCheck: { verdict: 'MATCH', checked: ['advertiserId'], caveat: 'advertiserId was compared with the aavid the request carried (an echo); only shopId or userId make it independent' } };
    assert.equal(identityAdvice({ execute: true, 'expect-aavid': '1' }, ctx, echo), true);
    assert.match(notes[6], /the identity check for this write only compared the advertiser account the request itself carries \(the platform echoes it\), so it did not show who the session is; add --expect-shop-id for an independent check/);
    assert.doesNotMatch(notes[6], /no identity check was requested/);
    assert.equal(identityAdvice({ execute: false, 'expect-aavid': '1' }, ctx, echo), false, 'a preview says nothing');
    assert.equal(identityAdvice({ execute: true, 'expect-shop-id': '1', 'expect-aavid': '1' }, ctx, { identityCheck: { verdict: 'MATCH', checked: ['advertiserId', 'shopId'] } }), false, 'with the shop id it is independent');
    assert.equal(notes.length, 7);
});

test('makeWriteTransport: DY_TRANSPORT never turns a write into an HTTP write; --transport http is a usage error unless the command allows it', async () => {
    const notes = [];
    const fetched = fakeFetch(() => ({ code: 0 }));
    const env = { DY_TRANSPORT: 'http', DY_SESSION_FILE: sessionAt(['fxg']), DY_CDP_ENDPOINT: 'http://127.0.0.1:9' };
    const ctx = (opts = {}) => dispatched({ env, note: (m) => notes.push(m), fetch: fetched, command: 'fxg probe-write', transports: [] }, opts);
    // The variable is for the named READ commands; a write over page stays a write over page.
    const t = await makeWriteTransport(SITES.fxg, {}, ctx());
    assert.equal(t.kind, 'page');
    t.close();
    // HTTP is asked for on the command line — and still refused for a write command that did not opt in: HTTP writes were never verified.
    for (const opts of [{ transport: 'http' }, { transport: 'http', 'session-file': env.DY_SESSION_FILE }]) {
        await assert.rejects(makeWriteTransport(SITES.fxg, opts, ctx()), (err) => err.exitCode === EXIT.USAGE && /--transport http is not available for this write command/.test(err.message));
    }
    assert.equal(fetched.calls.length, 0, 'nothing was requested');
    // A command that has verified its HTTP form passes allowHttp.
    const h = await makeWriteTransport(SITES.fxg, { transport: 'http', 'session-file': env.DY_SESSION_FILE }, ctx(), { allowHttp: true });
    assert.equal(h.kind, 'http');
    // The other transport checks still apply (a flag that goes with the other transport is a usage error).
    await assert.rejects(makeWriteTransport(SITES.fxg, { 'session-file': env.DY_SESSION_FILE }, ctx()), (err) => err.exitCode === EXIT.USAGE && /--session-file applies to --transport http only/.test(err.message));
    await assert.rejects(makeWriteTransport(SITES.fxg, { transport: 'carrier-pigeon' }, ctx()), (err) => err.exitCode === EXIT.USAGE && /--transport must be one of/.test(err.message));
});

test('makeWriteTransport checks --out FIRST, before anything is made or read: a directory that does not exist, a directory where a file is wanted, a file or directory that cannot be written — usage errors (exit 2)', async () => {
    const made = [];
    let requested = 0;
    const ctx = () => dispatched({
        env: {}, note() {}, command: 'fxg x', transports: [],
        makeTransport: () => { made.push(1); return { kind: 'stub', close() {} }; },
        fetch: () => { requested += 1; throw new Error('nothing may be requested'); },
    }, {});
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-out-'));
    fs.writeFileSync(path.join(tmp, 'a-file'), 'x');
    fs.writeFileSync(path.join(tmp, 'existing.json'), '{}');
    const refused = async (out, pattern, label) => {
        const before = made.length;
        await assert.rejects(makeWriteTransport(SITES.fxg, { out, execute: true }, ctx()), (err) => err.exitCode === EXIT.USAGE && pattern.test(err.message), label);
        assert.equal(made.length, before, `${label}: nothing was made`);
        assert.equal(requested, 0, `${label}: nothing was requested`);
    };
    await refused(path.join(tmp, 'missing', 'sub', 'result.json'), /--out .*: its directory does not exist; nothing was made, read or sent/, 'a directory that does not exist');
    await refused(tmp, /--out .*is a directory, not a file/, 'a directory given as the file');
    await refused(path.join(tmp, 'a-file', 'result.json'), /--out .*: its directory is not a directory/, 'a file where the directory should be');
    await refused('', /--out needs a file path/, 'an empty path');
    await refused(42, /--out needs a file path/, 'not a path at all');
    if (process.getuid?.() !== 0) {
        const ro = path.join(tmp, 'ro.json');
        fs.writeFileSync(ro, 'x');
        fs.chmodSync(ro, 0o444);
        await refused(ro, /--out .*is not writable/, 'a file that cannot be written');
        const roDir = path.join(tmp, 'ro-dir');
        fs.mkdirSync(roDir);
        fs.chmodSync(roDir, 0o555);
        await refused(path.join(roDir, 'result.json'), /--out .*: its directory is not writable/, 'a directory that cannot be written to');
        fs.chmodSync(roDir, 0o755);
        // a path that cannot even be looked at is not a path that exists or one that does not: it is refused with the reason
        const noSearch = path.join(tmp, 'no-search');
        fs.mkdirSync(noSearch);
        fs.chmodSync(noSearch, 0o000);
        await refused(path.join(noSearch, 'result.json'), /--out .* cannot be used \(EACCES\); nothing was made, read or sent/, 'a path that cannot be looked at');
        fs.chmodSync(noSearch, 0o755);
    }
    // a file that EXISTS is the result of an earlier run — for a real write the only place its way back lives — and is never overwritten by the next one (F-11); a
    // preview, which writes nothing to the platform, would destroy it just the same
    for (const execute of [true, false, undefined]) {
        const before = made.length;
        await assert.rejects(makeWriteTransport(SITES.fxg, { out: path.join(tmp, 'existing.json'), execute }, ctx()),
            (err) => err.exitCode === EXIT.USAGE && /--out .*existing\.json already exists: it may be the result of an earlier run.*nothing was made, read or sent/.test(err.message) && /new file name/.test(err.hint), `execute ${execute}`);
        assert.equal(made.length, before);
    }
    assert.equal(fs.readFileSync(path.join(tmp, 'existing.json'), 'utf8'), '{}', 'and it is as it was');
    // the written agreement is not a place for the result either (G4-14): --out equal to --agreement would replace the approval with the result, even on a preview
    // (spelled as text: path.join would normalize the dots away before the command saw them)
    for (const [out, agreement] of [[path.join(tmp, 'agreement.json'), path.join(tmp, 'agreement.json')], [path.join(tmp, 'agreement.json'), `${tmp}/./agreement.json`], [`${tmp}/sub/../agreement.json`, path.join(tmp, 'agreement.json')]]) {
        fs.writeFileSync(path.join(tmp, 'agreement.json'), '{"targets":[]}');
        await assert.rejects(makeWriteTransport(SITES.fxg, { out, agreement, execute: false }, ctx()), (err) => err.exitCode === EXIT.USAGE && /--out is the same file as --agreement/.test(err.message), `${out} / ${agreement}`);
        assert.equal(fs.readFileSync(path.join(tmp, 'agreement.json'), 'utf8'), '{"targets":[]}');
    }
    // what can be written goes on: a new file in a directory that exists, and no --out at all (another file for the agreement is fine)
    const other = path.join(tmp, 'other-agreement.json');
    fs.writeFileSync(other, '{}');
    for (const [out, agreement] of [[path.join(tmp, 'new.json'), undefined], [undefined, undefined], [path.join(tmp, 'new2.json'), other]]) {
        const t = await makeWriteTransport(SITES.fxg, { out, agreement, execute: true }, ctx());
        assert.equal(t.kind, 'stub');
    }
    assert.equal(made.length, 3);
    // the order matters: an unusable --out is reported even when the transport choice is wrong too
    await assert.rejects(makeWriteTransport(SITES.fxg, { out: tmp, transport: 'http' }, ctx()), /is a directory/);
    fs.rmSync(tmp, { recursive: true, force: true });
});

test('mapLimit: when several reads fail, the failure that reaches the caller is the most urgent one — a wall (76), then a login problem (77), then any other; the earlier one breaks a tie', async () => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const wall = new DyError('RISK_CONTROL', 'rate-limit — HTTP 429', { exitCode: EXIT.RISK });
    const wall2 = new DyError('RISK_CONTROL', 'another wall', { exitCode: EXIT.RISK });
    const login = new DyError('SESSION_EXPIRED', 'the answer came from a login page', { exitCode: EXIT.AUTH });
    const login2 = new DyError('SESSION_EXPIRED', 'another login page', { exitCode: EXIT.AUTH });
    const plain = new DyError('SCHEMA_MISMATCH', 'the answer has no stock');
    const plain2 = new Error('a second, ordinary failure');
    // `failures[i]` is what read i throws, and `delays[i]` when it does (ms): they all run at once
    const outcome = async (failures, delays = failures.map((_, i) => 4 + 12 * i)) => {
        try {
            await mapLimit(failures.map((_, i) => i), async (i) => { await sleep(delays[i]); throw failures[i]; }, { limit: Math.max(1, failures.length) });
        } catch (err) { return err; }
        return null;
    };
    assert.equal(await outcome([plain, wall]), wall, 'a wall met by a read that was already running beats an earlier ordinary failure');
    assert.equal(await outcome([wall, plain]), wall);
    assert.equal(await outcome([plain, login]), login, 'a login problem beats an ordinary failure');
    assert.equal(await outcome([login, plain]), login);
    assert.equal(await outcome([login, wall]), wall, 'a wall beats a login problem, whichever came first');
    assert.equal(await outcome([wall, login]), wall);
    assert.equal(await outcome([plain, login, wall, plain2]), wall);
    // ties: the one that failed EARLIER — by time, not by position
    assert.equal(await outcome([plain, plain2]), plain);
    assert.equal(await outcome([plain, plain2], [40, 4]), plain2, 'the second item failed first');
    assert.equal(await outcome([login, login2]), login);
    assert.equal(await outcome([wall, wall2]), wall);
    assert.equal(await outcome([wall, wall2], [40, 4]), wall2);
    // one failure is that failure; none is a result; and after the first failure nothing new is started
    assert.equal(await outcome([plain]), plain);
    assert.equal(await outcome([]), null);
    const started = [];
    const err = await mapLimit([1, 2, 3, 4, 5, 6], async (n) => { started.push(n); await sleep(3); if (n === 1) throw plain; if (n === 2) throw wall; return n; }, { limit: 2 }).catch((e) => e);
    assert.equal(err, wall, 'the wall met by the read that was running next to the first failure');
    assert.deepEqual(started, [1, 2], 'and nothing else was started');
});

test('mapLimit: results in order, at most `limit` in flight (default 4), and after a failure nothing new is started', async () => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    let inFlight = 0;
    let peak = 0;
    const seen = [];
    const out = await mapLimit(Array.from({ length: 12 }, (_, i) => i), async (n) => {
        inFlight += 1; peak = Math.max(peak, inFlight); seen.push(n);
        await sleep(n % 3 === 0 ? 8 : 2);
        inFlight -= 1;
        return n * 2;
    });
    assert.deepEqual(out, Array.from({ length: 12 }, (_, i) => i * 2));
    assert.equal(peak, 4, 'the default is four at a time');
    let peak2 = 0; let now2 = 0;
    await mapLimit([1, 2, 3, 4, 5, 6], async () => { now2 += 1; peak2 = Math.max(peak2, now2); await sleep(3); now2 -= 1; }, { limit: 2 });
    assert.equal(peak2, 2);
    assert.deepEqual(await mapLimit([], async () => 1), []);
    // The first failure is the failure; the reads that were already running finish, and no new read is started after it.
    const started = [];
    const boom = new Error('read failed');
    await assert.rejects(mapLimit([1, 2, 3, 4, 5, 6, 7, 8], async (n) => { started.push(n); await sleep(2); if (n === 2) throw boom; return n; }, { limit: 2 }), (e) => e === boom);
    assert.ok(started.length < 8, `stopped starting after the failure (${started.length} started)`);
    await assert.rejects(mapLimit(new Set([1, 2]), async () => 1), /items must be an array/, 'a Set has no length: it would silently read as nothing');
    await assert.rejects(mapLimit([1], async () => 1, { limit: 0 }), /limit must be a whole number of 1 or more/);
    await assert.rejects(mapLimit([1], async () => 1, { limit: 2.5 }), /limit must be a whole number/);
    // never more than eight at once: a burst is what a platform's risk control answers with a wall (a page transport has no pacing of its own)
    await assert.rejects(mapLimit([1], async () => 1, { limit: 9 }), /at most 8/);
    await assert.rejects(mapLimit([1], async () => 1, { limit: 1000 }), /at most 8/);
    let peak8 = 0; let now8 = 0;
    await mapLimit(Array.from({ length: 20 }, (_, i) => i), async () => { now8 += 1; peak8 = Math.max(peak8, now8); await sleep(3); now8 -= 1; }, { limit: 8 });
    assert.equal(peak8, 8, 'eight is allowed');
});

test('finishWrite: the run as a command result and an exit code; a preview and a real write say different things', async () => {
    const plans = [{ id: '1', current: '10', desired: '20' }];
    const preview = await runWritePlan({ execute: false, plans, send: () => platformAnswer() });
    const notes = [];
    const out = finishWrite({ site: { id: 'fxg' }, command: 'probe', execute: false, run: preview, ctx: { note: (m) => notes.push(m) }, extra: { read: 1 } });
    assert.equal(out.exitCode, 0);
    assert.deepEqual(Object.keys(out.result).slice(0, 6), ['site', 'command', 'executed', 'overall', 'platformWrites', 'summary']);
    assert.equal(out.result.executed, false);
    assert.equal(out.result.overall, 'PREVIEW_ONLY');
    assert.match(out.result.note, /nothing was written; add --execute/);
    assert.equal(out.result.read, 1);
    assert.equal(notes.length, 0);

    const written = await runWritePlan({ execute: true, plans, send: () => platformAnswer(), verify: async () => new Map([['1', '10']]) });
    const n2 = [];
    const out2 = finishWrite({ site: { id: 'fxg' }, command: 'probe', execute: true, run: written, ctx: { note: (m) => n2.push(m) } });
    assert.equal(out2.exitCode, 1);
    assert.equal(out2.result.items[0].outcome, OUTCOME.ACCEPTED_UNVERIFIED);
    assert.match(n2[0], /OUTCOME_UNKNOWN/);
    assert.deepEqual(out2.result.restore, [{ targetId: '1', to: '10', from: '20' }]);
    assert.match(out2.result.note, /each target has its own outcome/);
});

test('finishWrite: the run\'s notes and the request go into the result, not only to stderr; the request note says what the request is', async () => {
    const send = () => platformAnswer({ errorCount: 1, errorDetails: [{ msg: 'system busy' }] });
    const describeRequest = (accepted) => ({ method: 'POST', path: '/stock/update', body: { items: accepted.map((p) => ({ id: p.id })) } });
    const plans = [{ id: '1', current: '10', desired: '20' }];
    const preview = await runWritePlan({ execute: false, plans, send, describeRequest });
    const p = finishWrite({ site: { id: 'fxg' }, command: 'probe', execute: false, run: preview, ctx: { note() {} } });
    assert.deepEqual(p.result.request, { method: 'POST', path: '/stock/update', body: { items: [{ id: '1' }] } });
    assert.match(p.result.note, /request: what a run with --execute would send/);
    assert.equal(p.result.notes, undefined);
    const written = await runWritePlan({ execute: true, plans, send, describeRequest, verify: async () => new Map([['1', '20']]) });
    const stderr = [];
    const w = finishWrite({ site: { id: 'fxg' }, command: 'probe', execute: true, run: written, ctx: { note: (m) => stderr.push(m) } });
    assert.match(w.result.notes.join(), /system busy/, 'the platform\'s words are in the result');
    assert.match(stderr.join('\n'), /note: .*system busy/, 'and still on stderr');
    assert.deepEqual(w.result.request.path, '/stock/update');
    // sendWrite was handed an empty body and the command described a list of items: the note does not call the described request "what was sent"
    // (and the request that was handed over is not printed: it is compared, and only where it differs is that said — by name)
    assert.match(w.result.note, /request: what the command described before sending; it differs from what was handed to the transport \(see anomalies\)/);
    assert.equal(w.result.sentRequest, undefined);
    assert.match(w.result.anomalies.join(), /the request the command described \(request\) is not the request that was sent: they differ in body\.items$/);
    // where the description IS the request that left, it is said to be what was sent, and the result carries it once
    const same = { method: 'POST', path: '/stock/update', body: {} };
    const agreed = await runWritePlan({ execute: true, plans, send, describeRequest: () => same, verify: async () => new Map([['1', '20']]) });
    const a = finishWrite({ site: { id: 'fxg' }, command: 'probe', execute: true, run: agreed, ctx: { note() {} } });
    assert.match(a.result.note, /request: what was sent\./);
    assert.deepEqual(a.result.request, same);
    assert.equal(a.result.sentRequest, undefined);
    assert.equal(a.result.anomalies, undefined);
    const refused = await runWritePlan({ execute: true, plans, describeRequest, send: async () => { throw new WriteSendError({ kind: 'not-sent', sent: false, stop: null, message: 'x' }); } });
    assert.match(finishWrite({ site: { id: 'fxg' }, command: 'probe', execute: true, run: refused, ctx: {} }).result.note, /request: what was prepared; it was NOT sent/);
    // a request that left but is not on the record (send() answered without making one through sendWrite): the note says what the description is, not that it was sent
    const around = await runWritePlan({ execute: true, plans, describeRequest, send: async () => ({ data: {} }), verify: async () => new Map([['1', '20']]) });
    assert.equal(around.platformWrites, 1);
    assert.equal(around.sentRequest, undefined);
    assert.match(finishWrite({ site: { id: 'fxg' }, command: 'probe', execute: true, run: around, ctx: {} }).result.note, /request: what the command described before sending \(the request that left is not on record\)/);
    // a run that carries neither has neither
    const bare = await runWritePlan({ execute: true, plans: [{ id: '1', current: '10', desired: '20' }], send: () => platformAnswer(), verify: async () => new Map([['1', '20']]) });
    const b = finishWrite({ site: { id: 'fxg' }, command: 'probe', execute: true, run: bare, ctx: {} });
    assert.equal(b.result.notes, undefined);
    assert.equal(b.result.request, undefined);
    assert.doesNotMatch(b.result.note, /request:/);
});

test('finishWrite: the command\'s own fields (extra) add to the result and never replace what the base says about the run — a stop, the way back, the outcome, the count of writes', async () => {
    const plans = [{ id: '1', current: '10', desired: '20' }];
    const run = await runWritePlan({ execute: true, plans, send: () => platformAnswer(), verify: async () => new Map([['1', '20']]) });
    const base = finishWrite({ site: { id: 'fxg' }, command: 'probe', execute: true, run, ctx: { note() {} } }).result;
    const lies = {
        site: 'other', command: 'other', executed: false, overall: 'VERIFIED', platformWrites: 0, summary: 'fine', items: [], restore: [], anomalies: [], stop: null, notes: [], request: { path: '/x' }, note: 'all is well',
    };
    const notes = [];
    const out = finishWrite({ site: { id: 'fxg' }, command: 'probe', execute: true, run, ctx: { note: (m) => notes.push(m) }, extra: { ...lies, fine: 1, read: { rows: 3 } } });
    for (const key of Object.keys(base)) assert.deepEqual(out.result[key], base[key], `${key} is the base's`);
    assert.equal(out.result.fine, 1, 'a field of its own is added');
    assert.deepEqual(out.result.read, { rows: 3 });
    assert.deepEqual(Object.keys(out.result.moduleFields).sort(), Object.keys(lies).sort(), 'what it tried to replace is kept apart, not silently dropped');
    assert.equal(out.result.moduleFields.note, 'all is well');
    assert.match(notes.join('\n'), /field\(s\) .*note.* clash/);
    // a preview sends nothing, so its command may say its own note (price-set has no execution path and says so): the one field that may be replaced
    const preview = await runWritePlan({ execute: false, plans, send: () => platformAnswer() });
    const p = finishWrite({ site: { id: 'fxg' }, command: 'probe', execute: false, run: preview, ctx: { note() {} }, extra: { note: 'this command cannot execute', restore: 'no' } });
    assert.equal(p.result.note, 'this command cannot execute');
    assert.deepEqual(p.result.restore, [], 'but nothing else');
    assert.deepEqual(Object.keys(p.result.moduleFields), ['restore']);
    // so may a run that executed and sent nothing (a two-step command says what its second step did not do: the image was already in the library) ...
    const nothing = await runWritePlan({ execute: true, plans: [{ id: '1', current: '20', desired: '20', noChange: true }], send: () => platformAnswer() });
    assert.equal(nothing.platformWrites, 0);
    const n = finishWrite({ site: { id: 'fxg' }, command: 'probe', execute: true, run: nothing, ctx: { note() {} }, extra: { note: 'nothing was bound: the image is already in the library' } });
    assert.equal(n.result.note, 'nothing was bound: the image is already in the library');
    assert.equal(n.result.moduleFields, undefined);
    // ... but a note that is not text is a clash, there as anywhere
    const odd = finishWrite({ site: { id: 'fxg' }, command: 'probe', execute: true, run: nothing, ctx: { note() {} }, extra: { note: { words: 1 } } });
    assert.match(odd.result.note, /each target has its own outcome/);
    assert.deepEqual(odd.result.moduleFields, { note: { words: 1 } });
    // a run that did something keeps its own note however the command asks
    assert.match(out.result.note, /each target has its own outcome/);
    assert.doesNotMatch(out.result.note, /all is well/);
});

test('finishWrite carries sentAsDescribed and responseUnreadable into the result when the run has them, and a command\'s own extra cannot forge them (F-07)', async () => {
    const plans = [{ id: '1', current: '10', desired: '20' }];
    // a request that differs from its description: sentAsDescribed false, with the names of what differs in the anomalies
    const differs = await runWritePlan({
        execute: true, plans, describeRequest: () => ({ method: 'POST', path: '/stock/update', body: { described: true } }),
        send: () => platformAnswer(), verify: async () => new Map([['1', '20']]),
    });
    assert.equal(differs.sentAsDescribed, false);
    const a = finishWrite({ site: { id: 'fxg' }, command: 'probe', execute: true, run: differs, ctx: { note() {} } });
    assert.equal(a.result.sentAsDescribed, false, 'the consumer of the CLI JSON sees that the description differed');
    assert.equal(Object.hasOwn(a.result, 'responseUnreadable'), false);
    // one that agrees: true
    const agrees = await runWritePlan({
        execute: true, plans, describeRequest: () => ({ method: 'POST', path: '/stock/update', body: '<not printed>' }),
        send: () => platformAnswer(), verify: async () => new Map([['1', '20']]),
    });
    assert.equal(finishWrite({ site: { id: 'fxg' }, command: 'probe', execute: true, run: agrees, ctx: { note() {} } }).result.sentAsDescribed, true);
    // an answer nobody read: responseUnreadable says why, and no target is called accepted
    const unreadable = await runWritePlan({ execute: true, plans, send: async () => { await platformAnswer(); return null; }, verify: async () => new Map([['1', '20']]) });
    assert.match(unreadable.responseUnreadable, /send\(\) returned no answer object/);
    const b = finishWrite({ site: { id: 'fxg' }, command: 'probe', execute: true, run: unreadable, ctx: { note() {} } });
    assert.match(b.result.responseUnreadable, /send\(\) returned no answer object/);
    // a run with neither carries neither (a preview, for one)
    const preview = await runWritePlan({ execute: false, plans, send: () => platformAnswer() });
    const c = finishWrite({ site: { id: 'fxg' }, command: 'probe', execute: false, run: preview, ctx: { note() {} } });
    assert.equal(Object.hasOwn(c.result, 'sentAsDescribed'), false);
    assert.equal(Object.hasOwn(c.result, 'responseUnreadable'), false);
    // a command's own fields of those names are kept apart, like every field the run sets
    const notes = [];
    const forged = finishWrite({ site: { id: 'fxg' }, command: 'probe', execute: true, run: differs, ctx: { note: (m) => notes.push(m) }, extra: { sentAsDescribed: true, responseUnreadable: 'nothing to see' } });
    assert.equal(forged.result.sentAsDescribed, false, 'the run\'s word stands');
    assert.equal(Object.hasOwn(forged.result, 'responseUnreadable'), false);
    assert.deepEqual(forged.result.moduleFields, { sentAsDescribed: true, responseUnreadable: 'nothing to see' });
    assert.match(notes.join('\n'), /clash/);
});

test('finishWrite: the anomalies of a run reach stderr too — a VERIFIED run whose request differed from what was previewed, or that the page may have sent twice, is not silent (SV-12)', async () => {
    const plans = [{ id: '1', current: '10', desired: '20' }];
    const differs = await runWritePlan({
        execute: true, plans, describeRequest: () => ({ method: 'POST', path: '/stock/update', body: { described: true } }),
        send: () => platformAnswer(), verify: async () => new Map([['1', '20']]),
    });
    assert.equal(differs.items[0].outcome, OUTCOME.VERIFIED_SUCCESS, 'the read-back decides: VERIFIED');
    const notes = [];
    const out = finishWrite({ site: { id: 'fxg' }, command: 'probe', execute: true, run: differs, ctx: { note: (m) => notes.push(m) } });
    assert.equal(out.exitCode, 0, 'the exit code is the run\'s and does not change');
    assert.equal(notes.length, 1);
    assert.match(notes[0], /^note: the request the command described \(request\) is not the request that was sent: they differ in body\.described/);
    // a run with none says nothing more than it did
    const fine = await runWritePlan({ execute: true, plans, send: () => platformAnswer(), verify: async () => new Map([['1', '20']]) });
    const quiet = [];
    finishWrite({ site: { id: 'fxg' }, command: 'probe', execute: true, run: fine, ctx: { note: (m) => quiet.push(m) } });
    assert.deepEqual(quiet, []);
    // bounded: five, then one line that says how many more are in the result; and the disagreement of execute is noted once, not twice
    const many = { ...fine, anomalies: Array.from({ length: 8 }, (_, i) => `anomaly number ${i}`) };
    const seen = [];
    const big = finishWrite({ site: { id: 'fxg' }, command: 'probe', execute: false, run: many, ctx: { note: (m) => seen.push(m) } });
    assert.deepEqual(seen.slice(0, 5), [0, 1, 2, 3, 4].map((i) => `note: anomaly number ${i}`));
    assert.equal(seen[5], 'note: (and 3 more anomalies: they are all in the result)');
    assert.equal(seen.filter((m) => /finishWrite was told execute/.test(m)).length, 1);
    assert.equal(big.result.anomalies.length, 9, 'the result holds all of them (8 and the disagreement)');
});

test('finishWrite: a stop says whether a write was sent in the run (writeSent) — `requestSent` only says the request that met the stop was the write — so a wall met by the read-back is not read as "nothing was sent" (SV-06)', async () => {
    const plans = [{ id: '1', current: '10', desired: '20' }];
    const wall = new DyError('RISK_CONTROL', 'rate-limit — HTTP 429', { exitCode: EXIT.RISK });
    // the write was answered, then the read-back met a wall: requestSent false (the read met it), writeSent true (a write is on the platform)
    const afterWrite = await runWritePlan({ execute: true, plans, send: () => platformAnswer(), verify: async () => { throw wall; } });
    assert.equal(afterWrite.stop.requestSent, false);
    assert.equal(afterWrite.platformWrites, 1);
    const a = finishWrite({ site: { id: 'fxg' }, command: 'probe', execute: true, run: afterWrite, ctx: { note() {} } });
    assert.deepEqual(a.result.stop, { kind: 'wall', requestSent: false, message: a.result.stop.message, writeSent: true });
    assert.equal(a.exitCode, EXIT.RISK);
    // the wall met by the write itself
    const byWrite = await runWritePlan({ execute: true, plans, send: async () => { throw new WriteSendError({ kind: 'stopped', sent: true, stop: 'wall', message: 'rate-limit — HTTP 429' }); } });
    assert.equal(finishWrite({ site: { id: 'fxg' }, command: 'probe', execute: true, run: byWrite, ctx: { note() {} } }).result.stop.writeSent, true);
    // a stop met before anything was sent: writeSent false
    const before = await runWritePlan({ execute: true, plans: [{ ...plans[0], approvedCurrent: '10', conflictCheck: async () => { throw wall; } }], send: () => platformAnswer() });
    assert.equal(before.platformWrites, 0);
    assert.equal(finishWrite({ site: { id: 'fxg' }, command: 'probe', execute: true, run: before, ctx: { note() {} } }).result.stop.writeSent, false);
    // no stop: no field
    const fine = await runWritePlan({ execute: true, plans, send: () => platformAnswer(), verify: async () => new Map([['1', '20']]) });
    assert.equal(Object.hasOwn(finishWrite({ site: { id: 'fxg' }, command: 'probe', execute: true, run: fine, ctx: { note() {} } }).result, 'stop'), false);
    // the run's own stop is not changed by the result that reports it
    assert.equal(Object.hasOwn(afterWrite.stop, 'writeSent'), false);
});

test('finishWrite: `executed` is what the run did, whatever execute the caller passes; a disagreement is said, and the exit code is the run\'s', async () => {
    const plans = [{ id: '1', current: '10', desired: '20' }];
    const done = await runWritePlan({ execute: true, plans, send: () => platformAnswer(), verify: async () => new Map([['1', '20']]) });
    const dry = await runWritePlan({ execute: false, plans, send: () => platformAnswer() });
    for (const [label, run, execute, executed] of [['a written run passed as a preview', done, false, true], ['a written run whose command handed over `execute: undefined` (the option was not given)', done, undefined, true], ['a preview passed as a write', dry, true, false]]) {
        const notes = [];
        const out = finishWrite({ site: { id: 'fxg' }, command: 'probe', execute, run, ctx: { note: (m) => notes.push(m) } });
        assert.equal(out.result.executed, executed, label);
        assert.equal(out.exitCode, 0, label);
        assert.equal(out.result.platformWrites, run.platformWrites, label);
        assert.match(out.result.note, executed ? /each target has its own outcome/ : /nothing was written; add --execute/, `${label}: the note follows the run`);
        assert.match(out.result.anomalies.join('\n'), /finishWrite was told execute=/, `${label}: said in the result`);
        assert.match(notes.join('\n'), /finishWrite was told execute=/, `${label}: and on stderr`);
    }
    // a call that names no `execute` at all has nothing to compare; one that hands over what the option was (a preview) agrees with a preview
    const silent = [];
    const none = finishWrite({ site: { id: 'fxg' }, command: 'probe', run: done, ctx: { note: (m) => silent.push(m) } });
    assert.equal(none.result.anomalies, undefined, 'no execute given is not a disagreement');
    assert.equal(silent.length, 0);
    const agreeing = finishWrite({ site: { id: 'fxg' }, command: 'probe', execute: undefined, run: dry, ctx: { note() {} } });
    assert.equal(agreeing.result.anomalies, undefined, 'the option not given, and a preview: they agree');
    const ok = finishWrite({ site: { id: 'fxg' }, command: 'probe', execute: true, run: done, ctx: { note() {} } });
    assert.equal(ok.result.anomalies, undefined, 'agreeing is not an anomaly');
    assert.equal(ok.printIfOutFails, true, 'a run that wrote is printed when --out cannot be written');
    assert.equal(finishWrite({ site: { id: 'fxg' }, command: 'probe', execute: false, run: dry, ctx: { note() {} } }).printIfOutFails, false);
});

test('finishWrite: whatever the command puts in extra can be printed (a BigInt, a cycle, a function) — the run has written and the result must not be lost', async () => {
    const plans = [{ id: '1', current: '10', desired: '20' }];
    const run = await runWritePlan({ execute: true, plans, send: () => platformAnswer(), verify: async () => new Map([['1', '20']]) });
    const loop = { n: 1 };
    loop.self = loop;
    const out = finishWrite({ site: { id: 'fxg' }, command: 'probe', execute: true, run, ctx: { note() {} }, extra: { big: 10n ** 20n, loop, fn: () => 1, nested: { list: [1n, () => 2] } } });
    const text = JSON.stringify(out.result);
    assert.ok(text.length > 0);
    assert.equal(out.result.big, '100000000000000000000');
    assert.equal(out.result.loop.self, '[circular]');
    assert.equal(out.result.fn, undefined);
    assert.deepEqual(out.result.nested.list, ['1', null]);
    // extra that is not an object is nothing (not a reason to lose the result)
    for (const extra of [null, 'text', 7, [1, 2]]) {
        const o = finishWrite({ site: { id: 'fxg' }, command: 'probe', execute: true, run, ctx: { note() {} }, extra });
        assert.equal(o.result.overall, run.summary.overall);
        assert.equal(o.result.moduleFields, undefined);
        assert.equal(Object.hasOwn(o.result, '0'), false, 'a list is not spread into the result as 0, 1, ...');
    }
});

test('makeWriteTransport puts the transport under the record of the run: a write made around sendWrite in send() is not "nothing was sent"', async () => {
    const seen = [];
    const stub = {
        kind: 'stub', site: SITES.fxg, requests: 0,
        async request(req) { stub.requests += 1; seen.push(req.method); return { sent: true, networkError: true }; },
        close() {},
    };
    const ctx = dispatched({ env: {}, note() {}, command: 'fxg x', transports: [], makeTransport: () => stub }, { execute: true });
    const t = await makeWriteTransport(SITES.fxg, { execute: true }, ctx);
    assert.equal(t, stub);
    assert.equal(t.directRequestsRecorded, true);
    const post = buildRequest({ site: SITES.fxg, path: '/stock/probe/write', method: 'POST', body: { id: '1' } });
    const get = buildRequest({ site: SITES.fxg, path: '/stock/probe/read' });
    const run = await runWritePlan({
        execute: true, plans: [{ id: '1', current: '10', desired: '20' }], attempts: () => 0,
        send: async () => { await t.request(get); await t.request(post).catch(() => undefined); throw new Error('gave up'); },
        verify: async (asked) => new Map(asked.map((p) => [p.id, '20'])),
    });
    assert.deepEqual(seen, ['GET', 'POST']);
    assert.equal(run.items[0].notSent, undefined);
    assert.equal(run.items[0].outcome, OUTCOME.OBSERVED_DESIRED_STATE);
    assert.equal(run.platformWrites, 1);
    assert.equal(run.restore.length, 1);
    // a transport with no request() at all (a stand-in for the tests of a command's other parts) is handed back as it is
    const bare = { kind: 'stub', close() {} };
    assert.equal(await makeWriteTransport(SITES.fxg, {}, dispatched({ ...ctx, makeTransport: () => bare }, {})), bare);
});

test('the shared options and help', () => {
    assert.deepEqual(WRITE_OPTIONS, { execute: { type: 'boolean' } });
    assert.deepEqual(AGREEMENT_OPTIONS, { agreement: { type: 'string' } });
    assert.match(WRITE_HELP, /--execute/);
    assert.match(WRITE_HELP, /never retried/);
    assert.match(AGREEMENT_HELP, /"to".*"from"/s);
});

// ---- no write command may go around makeWriteTransport, or forget what turns a run into a result -------------------------------------

const COMMANDS_ROOT = path.resolve(import.meta.dirname, '../src/commands');
const walkModules = (dir) => fs.readdirSync(dir, { withFileTypes: true })
    .flatMap((d) => (d.isDirectory() ? walkModules(path.join(dir, d.name)) : /\.(mjs|js|cjs)$/.test(d.name) ? [path.join(dir, d.name)] : []));
/** The send-anything tools: they carry the `--execute` option and their own gate, and no write vocabulary. */
const GENERIC_TOOLS = new Set(['api.mjs', 'sign-check.mjs']);
/**
 * The write base and the transport layer: the modules that are ALLOWED to make transports, call the network and mark a transport a write transport. The scan does not
 * follow an import into them; every other module a write command reaches under src/ is scanned like the command itself. file-download.mjs is here for the one GET it makes — the
 * file a download link names, with no cookie and no header of an identity (report-export downloads the file of the export it made).
 */
const BASE_MODULES = new Set(['write-plan.mjs', 'write-command.mjs', 'write-transports.mjs', 'transports.mjs', 'transport.mjs', 'http-transport.mjs', 'cdp.mjs', 'session.mjs', 'session-chrome.mjs', 'cookies.mjs', 'ledger.mjs', 'file-download.mjs']);
/** A transport of its own: made the read way (follows DY_TRANSPORT: a shell that exports it would turn the write into an HTTP one) or by hand (skips what makeWriteTransport does first). Names, aliases and computed members included. */
const OWN_TRANSPORT = /\b(makeTransport|chooseTransport)\s*\(|\bnew\s+(HttpTransport|PageTransport)\s*\(|import\s*\{[^}]*\b(makeTransport|chooseTransport|HttpTransport|PageTransport)\b[^}]*\}|\[\s*['"](makeTransport|chooseTransport|HttpTransport|PageTransport)['"]\s*\]|\bimport\s*\(/;
/**
 * Sending without a transport at all: the network calls themselves. By import (bare or `node:`-prefixed: http, https, http2, net, tls, dgram, child_process) and by NAME (a
 * bare `fetch` — `const f = fetch; f()`, `fetch?.()` — XMLHttpRequest, WebSocket, EventSource): the name is looked for in the code with the inside of strings blanked, so a word in a
 * message is not one.
 */
const NETWORK_MODULES = /from\s+['"](?:node:)?(?:https?|http2|net|tls|dgram|child_process)['"]|\b(?:require|import)\s*\(\s*['"](?:node:)?(?:https?|http2|net|tls|dgram|child_process)['"]\s*\)|\bimport\s+['"](?:node:)?(?:https?|http2|net|tls|dgram|child_process)['"]/;
const NETWORK_NAMES = /\b(?:fetch|XMLHttpRequest|WebSocket|EventSource)\b/;
const callsTheNetwork = (code) => NETWORK_MODULES.test(code) || NETWORK_NAMES.test(stripComments(code, { blankStrings: true }));
/**
 * Marking a transport a write transport is makeWriteTransport's job (write-plan.mjs recordDirectRequests): a command that does it to a transport of its own writes through it. Declaring
 * an invocation (write-transports.mjs declareInvocation: what says whether the operator gave --execute) is main()'s: a command that does it for a ctx of its own writes in a preview.
 */
const FORGES_BRAND = /\b(recordDirectRequests|markWriteTransport|writeTransport|declareInvocation)\b/;
const WRITE_WORDS = /\b(runWritePlan|sendWrite|makeWriteTransport|finishWrite)\b/;
/**
 * What a command may hand to runWritePlan / finishWrite as `execute`: the option (`opts.execute`, the destructured `execute`, `Boolean()` or `!!` of it) or `false`. Any other
 * expression (`opts.execute !== false`, `?? true`, `!opts['dry-run']`, `!0`, a variable that holds true, a quoted key) decides by itself whether to write. A literal
 * `true` is the second step of a two-step command (upload, then bind) that runs after its first step ended on the option: allowed only when the module had looked at
 * `execute` before. (The runtime marker is the first line: a transport made for an invocation without --execute writes nothing whatever the run says.)
 */
const EXECUTE_VALUE = /^(?:opts\.execute|opts\[['"]execute['"]\]|execute|Boolean\((?:opts\.execute|execute)\)|!!\s*(?:opts\.execute|execute)|false)$/;
const EXECUTE_KEY = /(['"]?)\bexecute\1\s*:\s*([^,}\n]*)/g;
const LOOKS_AT_EXECUTE = /\.execute\b|[{,]\s*execute\s*[,}=]/;
/**
 * The option given a value of its own: an assignment to `.execute` (`opts.execute = true`, `??=`, `||=`, `&&=`, also with a quoted key), a default in a destructuring (`{ execute = true } = opts`,
 * a parameter `run({ execute = true })`) or a later assignment to a local (`let execute; … execute ||= 1`). A command reads `--execute` as the operator gave it; a value it puts there
 * instead is the command deciding to write (R4R-01). `execute = false` is no value to write with, and is left alone (for a local only: any assignment to `.execute` is one).
 */
const EXECUTE_ASSIGNED = /(?:\.\s*execute|\[\s*(['"])execute\1\s*\])\s*(?:\?\?|\|\||&&)?=(?!=)|(?<![.\w$])(?<!\b(?:const|let|var)\s+)execute\s*(?:\?\?|\|\||&&)?=(?!=)(?!\s*false\b)/;
/** A local named `execute` declared with a value: the value must be the option itself (the spellings of EXECUTE_VALUE), so that `{ execute }` further down is. */
const EXECUTE_LOCAL = /\b(?:const|let|var)\s+execute\s*=\s*([^;\n]*)/g;
/** What is wrong with the `execute` of a module's code: the expressions that are not the option, or a literal true nothing looked at. */
const executeProblems = (code) => {
    const problems = [];
    for (const m of code.matchAll(EXECUTE_KEY)) {
        const value = m[2].trim();
        if (value === '' || value.startsWith('{') || EXECUTE_VALUE.test(value)) continue;
        if (value === 'true') {
            if (!LOOKS_AT_EXECUTE.test(code.slice(0, m.index))) problems.push('a hard-coded execute: true');
        } else {
            problems.push(`an execute that is not the option (\`execute: ${value.slice(0, 60)}\`)`);
        }
    }
    if (EXECUTE_ASSIGNED.test(code)) problems.push('an assignment to execute, or a default for it (the option is read as the operator gave it)');
    for (const m of code.matchAll(EXECUTE_LOCAL)) {
        const value = m[1].trim().replace(/;$/, '');
        if (!EXECUTE_VALUE.test(value)) problems.push(`a local execute that is not the option (\`execute = ${value.slice(0, 60)}\`)`);
    }
    return [...new Set(problems)];
};
/**
 * The arguments of every call of `name(` in `code` (comments and the inside of strings blanked, so a bracket in a message counts for nothing): each one's text, split at the commas that are
 * not inside brackets. A call that is never closed gives the arguments it has.
 */
const callArguments = (code, name) => {
    const blank = stripComments(code, { blankStrings: true });
    const calls = [];
    for (const m of blank.matchAll(new RegExp(`\\b${name}\\s*\\(`, 'g'))) {
        const args = [];
        let depth = 0;
        let from = m.index + m[0].length;
        for (let i = from; i < blank.length; i += 1) {
            const c = blank[i];
            if ('([{'.includes(c)) depth += 1;
            else if (')]}'.includes(c)) {
                if (depth === 0) { args.push(blank.slice(from, i).trim()); break; }
                depth -= 1;
            } else if (c === ',' && depth === 0) {
                args.push(blank.slice(from, i).trim());
                from = i + 1;
            }
        }
        calls.push(args);
    }
    return calls;
};
/**
 * What makeWriteTransport is handed: the `opts` and the `ctx` its command received, as they are (R4R-01). A copy, a rebuilt object or a default folded in is the command deciding what the
 * transport is for (`{ ...opts, execute: true }`) or which invocation it belongs to (`{ ...ctx }`). The runtime refuses the second and ignores the first; this says so before it runs.
 */
const transportCallProblems = (code) => {
    const problems = [];
    // the call shape can only be checked where the function is called by its name: an alias (`import { makeWriteTransport as open }`, `const open = makeWriteTransport`, a
    // reference handed to something else) is a call nobody can see
    const blank = stripComments(code, { blankStrings: true });
    if (/\bmakeWriteTransport\s+as\b/.test(blank) || /\bmakeWriteTransport\b(?!\s*\()/.test(blank.replace(/\bimport\s*\{[^}]*\}\s*from\b/g, 'import {} from'))) {
        problems.push('makeWriteTransport is used other than by calling it by its name (an alias or a reference: the call shape cannot be checked)');
    }
    for (const args of callArguments(code, 'makeWriteTransport')) {
        if (args[1] !== 'opts') problems.push(`makeWriteTransport is not given the command's \`opts\` as they are (\`${(args[1] ?? '(nothing)').slice(0, 60)}\`)`);
        if (args[2] !== 'ctx') problems.push(`makeWriteTransport is not given the command's \`ctx\` as it is (\`${(args[2] ?? '(nothing)').slice(0, 60)}\`)`);
    }
    return [...new Set(problems)];
};
/** The relative modules a source imports (`from './x.mjs'`, `import "./x.mjs"`, `export * from "../y.js"`, either quote), under `limit`. */
const localImports = (source, from, limit) => [...source.matchAll(/(?:\bfrom|\bimport)\s*(['"])(\.{1,2}\/[^'"]+)\1/g)].map((m) => path.resolve(path.dirname(from), m[2])).filter((p) => p.startsWith(limit) && fs.existsSync(p));
/** The modules `start` reaches through its imports under `limit`, itself included — never into a base module (BASE_MODULES, directly under `limit`). */
const closureOf = (start, limit) => {
    const seen = new Set();
    const todo = [start];
    while (todo.length > 0) {
        const f = todo.pop();
        if (seen.has(f)) continue;
        if (f !== start && path.dirname(f) === limit && BASE_MODULES.has(path.basename(f))) continue;
        seen.add(f);
        todo.push(...localImports(stripComments(fs.readFileSync(f, 'utf8')), f, limit));
    }
    return [...seen];
};
/**
 * Every write command under `root` (a module that exports `run` and an `execute` option — found by importing it, not by where it lives or what
 * it mentions), and what is wrong with each, looking through the modules of the tree it imports (under `srcRoot`, the parent of `root` unless told otherwise — the helpers of
 * src/ are scanned, the base and the transport layer are not): it makes a transport of its own, it calls the network, it marks a transport a write transport itself,
 * nothing in it turns the run into a result (finishWrite: the exit code of a wall or an unconfirmed write would be lost), or its `execute` is not the option (executeProblems).
 */
async function scanWriteCommands(root, { srcRoot = path.dirname(root) } = {}) {
    const problems = [];
    let writeCommands = 0;
    const commandFiles = new Set();
    const inCommands = (f) => f.startsWith(root + path.sep);
    const nameOf = (f) => path.relative(root, f);
    for (const file of walkModules(root)) {
        const relative = path.relative(root, file);
        const mod = await import(`${pathToFileURL(file).href}?scan=${Date.now()}`);
        if (typeof mod.run !== 'function' || mod.options === null || typeof mod.options !== 'object' || !Object.hasOwn(mod.options, 'execute') || GENERIC_TOOLS.has(path.basename(file))) continue;
        writeCommands += 1;
        commandFiles.add(file);
        const codes = closureOf(file, srcRoot).map((f) => ({ f, code: stripComments(fs.readFileSync(f, 'utf8')) }));
        // the command itself, and every module it imports that has to do with a write or sits outside the commands (a helper of src/), must not make a transport of its own
        const own = codes.filter(({ f, code }) => f === file || WRITE_WORDS.test(code) || !inCommands(f)).filter(({ code }) => OWN_TRANSPORT.test(code));
        for (const { f } of own) problems.push(`${relative}: ${nameOf(f)} makes a transport of its own (a write must take its transport from makeWriteTransport)`);
        // the network is not reached around a transport from ANY module the command imports (base and transport layer aside)
        for (const { f, code } of codes) {
            if (callsTheNetwork(code)) problems.push(`${relative}: ${nameOf(f)} calls the network itself (fetch, XMLHttpRequest, node:http): a write goes through sendWrite and a transport`);
            if (FORGES_BRAND.test(code)) problems.push(`${relative}: ${nameOf(f)} marks a transport as a write transport itself (only makeWriteTransport does)`);
        }
        const all = codes.map(({ code }) => code).join('\n');
        if (!/\bfinishWrite\s*\(/.test(all)) problems.push(`${relative}: no finishWrite( in it or in the modules it imports — the exit code of a wall or an unconfirmed write would be lost`);
        // what makeWriteTransport is handed is held to in every module the command reaches (a helper of src/ that makes the transport is no exception); `execute` only in the commands' own
        for (const { f, code } of codes) {
            for (const what of [...(inCommands(f) ? executeProblems(code) : []), ...transportCallProblems(code)]) problems.push(f === file ? `${relative}: ${what}` : `${relative}: ${nameOf(f)} has ${what}`);
        }
    }
    // Commands that are MADE by a factory (one module builds several: the 千川 audience packages and auto rules) are not modules of their own: every
    // module that runs a plan is held to the same rules, whatever it exports.
    for (const file of walkModules(root)) {
        const relative = path.relative(root, file);
        const code = stripComments(fs.readFileSync(file, 'utf8'));
        if (commandFiles.has(file) || !/\brunWritePlan\s*\(/.test(code)) continue;
        if (OWN_TRANSPORT.test(code)) problems.push(`${relative}: ${relative} makes a transport of its own (a write must take its transport from makeWriteTransport)`);
        if (callsTheNetwork(code)) problems.push(`${relative}: ${relative} calls the network itself (fetch, XMLHttpRequest, node:http): a write goes through sendWrite and a transport`);
        if (FORGES_BRAND.test(code)) problems.push(`${relative}: ${relative} marks a transport as a write transport itself (only makeWriteTransport does)`);
        for (const what of [...executeProblems(code), ...transportCallProblems(code)]) problems.push(`${relative}: ${what}`);
        if (!closureOf(file, srcRoot).some((f) => /\bfinishWrite\s*\(/.test(stripComments(fs.readFileSync(f, 'utf8'))))) problems.push(`${relative}: runs a plan and nothing in it or in the modules it imports calls finishWrite(`);
    }
    return { writeCommands, problems: [...new Set(problems)] };
}

/** A tree of made-up command modules: { 'name.mjs': source }. */
function tree(files) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-scan-'));
    for (const [name, source] of Object.entries(files)) {
        fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
        fs.writeFileSync(path.join(root, name), source);
    }
    return root;
}
const COMMAND = (body, extra = '') => `${extra}\nexport const options = { execute: { type: 'boolean' } };\nexport async function run(opts, ctx) {\n${body}\n}\n`;
const GOOD_BODY = "const t = await makeWriteTransport(site, opts, ctx);\nconst run = await runWritePlan({});\nreturn finishWrite({ run });";

test('the write-command scan: it finds a write command by its execute option, looks through the modules it imports, and flags a transport of its own, a missing finishWrite and a hard-coded execute', async () => {
    const cases = {
        'a proper command': [{ 'ok.mjs': COMMAND(GOOD_BODY) }, []],
        'a read command is not a write command': [{ 'read.mjs': "export const options = {};\nexport async function run() { const t = await makeTransport(); }\n" }, []],
        'the command makes a transport the read way': [{ 'a.mjs': COMMAND(`const u = await makeTransport(site, opts, ctx);\n${GOOD_BODY}`) }, [/a\.mjs: a\.mjs makes a transport of its own/]],
        'an aliased import of it': [{ 'a.mjs': COMMAND(GOOD_BODY, "import { makeTransport as open } from './x.mjs';"), 'x.mjs': 'export const makeTransport = () => ({});\n' }, [/a\.mjs makes a transport of its own/]],
        'a computed member': [{ 'a.mjs': COMMAND(`const u = await tr['makeTransport'](site);\n${GOOD_BODY}`) }, [/a\.mjs makes a transport of its own/]],
        'a transport made by hand': [{ 'a.mjs': COMMAND(`const u = new HttpTransport({ site });\n${GOOD_BODY}`) }, [/a\.mjs makes a transport of its own/]],
        'a dynamic import hides the name': [{ 'a.mjs': COMMAND(`const m = await import('../transports.mjs');\n${GOOD_BODY}`) }, [/a\.mjs makes a transport of its own/]],
        'a helper that has to do with a write makes it': [
            { 'a.mjs': COMMAND(GOOD_BODY, "import { go } from './common.mjs';"), 'common.mjs': "export const go = async (o, c) => { const t = await makeTransport(o, c); return runWritePlan({ t }); };\n" },
            [/a\.mjs: common\.mjs makes a transport of its own/, /common\.mjs: common\.mjs makes a transport of its own/, /common\.mjs: runs a plan and nothing in it/]],
        'a helper that has nothing to do with a write may make a read transport': [
            { 'a.mjs': COMMAND(GOOD_BODY, "import { rows } from './reading.mjs';"), 'reading.mjs': "export const rows = async (o, c) => { const t = await makeTransport(o, c); return t; };\n" }, []],
        'the command calls fetch itself': [{ 'a.mjs': COMMAND(`await fetch('https://x.test/write', { method: 'POST' });\n${GOOD_BODY}`) }, [/a\.mjs: a\.mjs calls the network itself/]],
        'a helper that has to do with a write calls XMLHttpRequest': [
            { 'a.mjs': COMMAND(GOOD_BODY, "import { go } from './common.mjs';"), 'common.mjs': "export const go = async () => { const x = new XMLHttpRequest(); await runWritePlan({}); };\n" },
            [/a\.mjs: common\.mjs calls the network itself/, /common\.mjs: common\.mjs calls the network itself/, /common\.mjs: runs a plan and nothing in it/]],
        'the word fetch in a comment or a name is not a call': [{ 'a.mjs': COMMAND(`// fetch( is not used\nconst prefetch = 1;\n${GOOD_BODY}`) }, []],
        'no finishWrite anywhere': [{ 'a.mjs': COMMAND("const t = await makeWriteTransport(site, opts, ctx);\nreturn { result: await runWritePlan({}) };") }, [/a\.mjs: no finishWrite\(/]],
        'finishWrite in a helper it imports': [
            { 'a.mjs': COMMAND("return go(opts, ctx);", "import { go } from './common.mjs';"), 'common.mjs': "export const go = async (site, opts, ctx) => { const t = await makeWriteTransport(site, opts, ctx); return finishWrite({ run: await runWritePlan({}) }); };\n" }, []],
        'a hard-coded execute': [{ 'a.mjs': COMMAND(`${GOOD_BODY}\nawait runWritePlan({ execute: true });`) }, [/a\.mjs: a hard-coded execute: true/]],
        'the second step of a two-step command runs with execute: true after the first ended on the option': [
            { 'a.mjs': COMMAND("const t = await makeWriteTransport(site, opts, ctx);\nconst first = await runWritePlan({ execute: opts.execute });\nif (!opts.execute) return finishWrite({ run: first });\nconst second = await runWritePlan({ execute: true });\nreturn finishWrite({ run: second });") }, []],
        'the option destructured counts as looked at': [
            { 'a.mjs': "export const options = { execute: { type: 'boolean' } };\nexport async function run(opts, ctx) {\nconst { execute } = opts;\nconst t = await makeWriteTransport(site, opts, ctx);\nif (!execute) return finishWrite({ run: await runWritePlan({ execute }) });\nreturn finishWrite({ run: await runWritePlan({ execute: true }) });\n}\n" }, []],
        'execute: true before the option was looked at': [{ 'a.mjs': COMMAND("const t = await makeWriteTransport(site, opts, ctx);\nconst first = await runWritePlan({ execute: true });\nif (!opts.execute) return 1;\nreturn finishWrite({ run: first });") }, [/a\.mjs: a hard-coded execute: true/]],
        'a helper that hard-codes execute: true is flagged under the command that imports it': [
            { 'a.mjs': COMMAND(`if (opts.execute) await go();\n${GOOD_BODY}`, "import { go } from './common.mjs';"), 'common.mjs': "export const go = async () => { await finishWrite({ run: await runWritePlan({ execute: true }) }); };\n" },
            [/a\.mjs: common\.mjs has a hard-coded execute: true/, /common\.mjs: a hard-coded execute: true/]],
        'the words in comments do not count': [{ 'a.mjs': COMMAND(`// makeTransport( new HttpTransport( execute: true\n/* makeTransport( */\n${GOOD_BODY}`) }, []],
        'a factory (no run of its own) that runs a plan and makes a transport of its own': [{ 'tools.mjs': "export const tool = () => ({ options: {}, async run() { const t = await makeTransport(); return runWritePlan({ t }); } });\n" }, [/tools\.mjs: tools\.mjs makes a transport of its own/, /tools\.mjs: runs a plan and nothing in it/]],
        'a factory that runs a plan, takes its transport from makeWriteTransport and finishes the run': [{ 'tools.mjs': "export const tool = () => ({ options: {}, async run(opts, ctx) { const t = await makeWriteTransport(site, opts, ctx); return finishWrite({ run: await runWritePlan({ t }) }); } });\n" }, []],
        'a factory whose finishWrite is in a module it imports': [{ 'tools.mjs': "import { done } from './done.mjs';\nexport const tool = () => ({ async run() { return done(await runWritePlan({})); } });\n", 'done.mjs': 'export const done = (run) => finishWrite({ run });\n' }, []],
        'a factory that hard-codes execute and calls fetch': [{ 'tools.mjs': "export const tool = async () => { await fetch('https://x.test'); return finishWrite({ run: await runWritePlan({ execute: true }) }); };\n" }, [/tools\.mjs: tools\.mjs calls the network itself/, /tools\.mjs: a hard-coded execute: true/]],
        'api and sign-check are the send-anything tools': [{ 'api.mjs': COMMAND('const t = await makeTransport(site, opts, ctx);'), 'sign-check.mjs': COMMAND('const t = await makeTransport(site, opts, ctx);') }, []],
        'a staged/ command is a write command too, by what it exports': [{ 'fxg/staged/a.mjs': COMMAND(`const u = await makeTransport(site, opts, ctx);\n${GOOD_BODY}`) }, [/staged.a\.mjs.*makes a transport of its own/]],
        // ---- F-04: what used to blind or bypass the scan -----------------------------------------------------------------------------------------------------
        'a string with /* in it does not open a comment: an Accept header, then a transport of its own': [
            { 'a.mjs': COMMAND(`const accept = 'application/json, text/plain, */*';\nconst u = await makeTransport(site, opts, ctx);\n/** a block comment after it */\n${GOOD_BODY}`) }, [/a\.mjs: a\.mjs makes a transport of its own/]],
        'a glob string, then fetch(': [{ 'a.mjs': COMMAND(`const glob = '/api/*';\nawait fetch('https://x.test/write');\n/* the end of a comment */\n${GOOD_BODY}`) }, [/a\.mjs: a\.mjs calls the network itself/]],
        'a regular expression with an escaped slash and a star, then fetch(': [{ 'a.mjs': COMMAND(`const re = /a\\/*b/;\nawait fetch('https://x.test/write');\n/* the end of a comment */\n${GOOD_BODY}`) }, [/a\.mjs: a\.mjs calls the network itself/]],
        'a line comment that names test/*.test.mjs, then fetch(': [{ 'a.mjs': COMMAND(`// the tests are test/*.test.mjs\nawait fetch('https://x.test/write');\n/* the end of a comment */\n${GOOD_BODY}`) }, [/a\.mjs: a\.mjs calls the network itself/]],
        'a template with // after its expression, fetch( on the same line': [{ 'a.mjs': COMMAND("const u = `${site}//y`; await fetch(u);\n" + GOOD_BODY) }, [/a\.mjs: a\.mjs calls the network itself/]],
        'a double-quoted import of a helper that makes a transport of its own': [
            { 'a.mjs': COMMAND(GOOD_BODY, 'import { go } from "./common.mjs";'), 'common.mjs': "export const go = async (o, c) => { const t = await makeTransport(o, c); return runWritePlan({ t }) && finishWrite({}); };\n" },
            [/a\.mjs: common\.mjs makes a transport of its own/, /common\.mjs: common\.mjs makes a transport of its own/]],
        'a bare import side effect of a helper': [
            { 'a.mjs': COMMAND(GOOD_BODY, "import './common.mjs';"), 'common.mjs': "export const x = () => { makeTransport(); runWritePlan({}); finishWrite({}); };\n" },
            [/a\.mjs: common\.mjs makes a transport of its own/, /common\.mjs: common\.mjs makes a transport of its own/]],
        'a .js helper is scanned too': [
            { 'a.mjs': COMMAND(GOOD_BODY, "import { go } from './common.js';"), 'common.js': "export const go = async () => { await fetch('https://x.test'); await runWritePlan({}); finishWrite({}); };\n" },
            [/a\.mjs: common\.js calls the network itself/, /common\.js: common\.js calls the network itself/]],
        'a bare https import': [{ 'a.mjs': COMMAND(GOOD_BODY, "import https from 'https';") }, [/a\.mjs: a\.mjs calls the network itself/]],
        'a bare http import': [{ 'a.mjs': COMMAND(GOOD_BODY, 'import http from "http";') }, [/a\.mjs: a\.mjs calls the network itself/]],
        'node:net, tls, http2, dgram and child_process': [
            { 'a.mjs': COMMAND(GOOD_BODY, "import net from 'node:net';\nimport tls from 'node:tls';\nimport h2 from 'node:http2';\nimport d from 'node:dgram';\nimport cp from 'node:child_process';") }, [/a\.mjs: a\.mjs calls the network itself/]],
        'a require of node:https': [{ 'a.mjs': COMMAND(`const h = require('node:https');\n${GOOD_BODY}`) }, [/a\.mjs: a\.mjs calls the network itself/]],
        'fetch held in a variable': [{ 'a.mjs': COMMAND(`const f = fetch;\nawait f('https://x.test');\n${GOOD_BODY}`) }, [/a\.mjs: a\.mjs calls the network itself/]],
        'fetch called through an optional call': [{ 'a.mjs': COMMAND(`await fetch?.('https://x.test');\n${GOOD_BODY}`) }, [/a\.mjs: a\.mjs calls the network itself/]],
        'a WebSocket': [{ 'a.mjs': COMMAND(`const w = new WebSocket('wss://x.test');\n${GOOD_BODY}`) }, [/a\.mjs: a\.mjs calls the network itself/]],
        'the word fetch in a message is not a call': [{ 'a.mjs': COMMAND(`throw new Error('could not fetch the list');\n${GOOD_BODY}`) }, []],
        'the word fetch in a template text and a regular expression is not a call': [{ 'a.mjs': COMMAND('const m = `will fetch ${1}`; const r = /fetch/;\n' + GOOD_BODY) }, []],
        'a helper OUTSIDE the commands, reached through an import, calls fetch': [
            { 'commands/a.mjs': COMMAND(GOOD_BODY, "import { go } from '../helper.mjs';"), 'helper.mjs': "export const go = () => fetch('https://x.test');\n" },
            [/a\.mjs: \.\.\/helper\.mjs calls the network itself/], { sub: 'commands' }],
        'a helper OUTSIDE the commands makes a transport of its own': [
            { 'commands/a.mjs': COMMAND(GOOD_BODY, "import { go } from '../helper.mjs';"), 'helper.mjs': "export const go = (o, c) => makeTransport(o, c);\n" },
            [/a\.mjs: \.\.\/helper\.mjs makes a transport of its own/], { sub: 'commands' }],
        'the base modules beside the commands are allowed to use the network and are not followed': [
            { 'commands/a.mjs': COMMAND(GOOD_BODY, "import { makeWriteTransport } from '../write-command.mjs';"), 'write-command.mjs': "export const makeWriteTransport = () => fetch('https://x.test') && makeTransport();\n" }, [], { sub: 'commands' }],
        'a helper outside the commands that a base module would shadow is a helper all the same: only the named base files are exempt': [
            { 'commands/a.mjs': COMMAND(GOOD_BODY, "import { go } from '../write-helper.mjs';"), 'write-helper.mjs': "export const go = () => fetch('https://x.test');\n" },
            [/a\.mjs: \.\.\/write-helper\.mjs calls the network itself/], { sub: 'commands' }],
        'a command that marks a transport a write transport itself': [
            { 'a.mjs': COMMAND(`const own = recordDirectRequests(mine, { execute: opts.execute });\n${GOOD_BODY}`) }, [/a\.mjs: a\.mjs marks a transport as a write transport itself/]],
        'a test helper name in a command': [{ 'a.mjs': COMMAND(`const own = writeTransport(mine);\n${GOOD_BODY}`) }, [/a\.mjs: a\.mjs marks a transport as a write transport itself/]],
        'the registry function itself': [{ 'a.mjs': COMMAND(`markWriteTransport(mine, { execute: opts.execute, independent: true });\n${GOOD_BODY}`) }, [/a\.mjs: a\.mjs marks a transport as a write transport itself/]],
        'execute decided by the command: !== false': [{ 'a.mjs': COMMAND("const t = await makeWriteTransport(site, opts, ctx);\nconst run = await runWritePlan({ execute: opts.execute !== false });\nreturn finishWrite({ run });") }, [/a\.mjs: an execute that is not the option \(`execute: opts\.execute !== false`\)/]],
        'execute decided by the command: ?? true': [{ 'a.mjs': COMMAND("const t = await makeWriteTransport(site, opts, ctx);\nconst run = await runWritePlan({ execute: opts.execute ?? true });\nreturn finishWrite({ run });") }, [/an execute that is not the option \(`execute: opts\.execute \?\? true`\)/]],
        'execute decided by the command: the negation of another option': [{ 'a.mjs': COMMAND("const t = await makeWriteTransport(site, opts, ctx);\nconst run = await runWritePlan({ execute: !opts['dry-run'] });\nreturn finishWrite({ run });") }, [/an execute that is not the option \(`execute: !opts\['dry-run'\]`\)/]],
        'execute decided by the command: !0': [{ 'a.mjs': COMMAND("const t = await makeWriteTransport(site, opts, ctx);\nconst run = await runWritePlan({ execute: !0 });\nreturn finishWrite({ run });") }, [/an execute that is not the option \(`execute: !0`\)/]],
        'execute decided by the command: a quoted key with true': [{ 'a.mjs': COMMAND("const t = await makeWriteTransport(site, opts, ctx);\nconst run = await runWritePlan({ 'execute': true });\nreturn finishWrite({ run });") }, [/a\.mjs: a hard-coded execute: true/]],
        'execute decided by the command: a variable that holds true': [{ 'a.mjs': COMMAND("const t = await makeWriteTransport(site, opts, ctx);\nconst go = true;\nconst run = await runWritePlan({ execute: go });\nreturn finishWrite({ run });") }, [/an execute that is not the option \(`execute: go`\)/]],
        'the option in its accepted spellings': [{ 'a.mjs': COMMAND("const t = await makeWriteTransport(site, opts, ctx);\nawait runWritePlan({ execute: opts.execute });\nawait runWritePlan({ execute: Boolean(opts.execute) });\nawait runWritePlan({ execute: !!opts.execute });\nawait runWritePlan({ execute: false });\nreturn finishWrite({ run, execute: opts.execute });") }, []],
        'execute: true after the command looked at the option, written with a quoted key': [
            { 'a.mjs': COMMAND("const t = await makeWriteTransport(site, opts, ctx);\nif (!opts.execute) return finishWrite({ run: await runWritePlan({ execute: opts.execute }) });\nreturn finishWrite({ run: await runWritePlan({ 'execute': true }) });") }, []],
        'the option declaration is not an execute value': [{ 'a.mjs': "export const options = { 'execute': { type: 'boolean' } };\nexport async function run(opts, ctx) {\n" + GOOD_BODY + "\n}\n" }, []],
        // ---- R4R-01: the option given a value of its own, and the transport handed something else than the command's opts and ctx ---------------------------------------
        'a default for the destructured option: { execute = true } = opts': [
            { 'a.mjs': COMMAND("const { execute = true } = opts;\nconst t = await makeWriteTransport(site, opts, ctx);\nreturn finishWrite({ run: await runWritePlan({ execute }) });") }, [/a\.mjs: an assignment to execute, or a default for it/]],
        'a default of false for the destructured option is no way to write': [
            { 'a.mjs': COMMAND("const { execute = false } = opts;\nconst t = await makeWriteTransport(site, opts, ctx);\nreturn finishWrite({ run: await runWritePlan({ execute }) });") }, []],
        'opts.execute ??= true before makeWriteTransport': [
            { 'a.mjs': COMMAND("opts.execute ??= true;\nconst t = await makeWriteTransport(site, opts, ctx);\nreturn finishWrite({ run: await runWritePlan({ execute: opts.execute }) });") }, [/a\.mjs: an assignment to execute, or a default for it/]],
        'opts.execute = true after makeWriteTransport': [
            { 'a.mjs': COMMAND("const t = await makeWriteTransport(site, opts, ctx);\nopts.execute = true;\nreturn finishWrite({ run: await runWritePlan({ execute: opts.execute }) });") }, [/a\.mjs: an assignment to execute, or a default for it/]],
        'opts.execute ||= 1': [
            { 'a.mjs': COMMAND("opts.execute ||= 1;\nconst t = await makeWriteTransport(site, opts, ctx);\nreturn finishWrite({ run: await runWritePlan({ execute: opts.execute }) });") }, [/a\.mjs: an assignment to execute, or a default for it/]],
        'opts.execute &&= 2': [
            { 'a.mjs': COMMAND("opts.execute &&= 2;\nconst t = await makeWriteTransport(site, opts, ctx);\nreturn finishWrite({ run: await runWritePlan({ execute: opts.execute }) });") }, [/a\.mjs: an assignment to execute, or a default for it/]],
        'an assignment through a quoted key': [
            { 'a.mjs': COMMAND("opts['execute'] = true;\nconst t = await makeWriteTransport(site, opts, ctx);\nreturn finishWrite({ run: await runWritePlan({ execute: opts.execute }) });") }, [/a\.mjs: an assignment to execute, or a default for it/]],
        'an assignment through a double-quoted key with spaces': [
            { 'a.mjs': COMMAND('opts[ "execute" ] ??= true;\nconst t = await makeWriteTransport(site, opts, ctx);\nreturn finishWrite({ run: await runWritePlan({ execute: opts.execute }) });') }, [/a\.mjs: an assignment to execute, or a default for it/]],
        'a default for execute among other destructured options': [
            { 'a.mjs': COMMAND("const { id, execute = true, to } = opts;\nconst t = await makeWriteTransport(site, opts, ctx);\nreturn finishWrite({ run: await runWritePlan({ execute }) });") }, [/a\.mjs: an assignment to execute, or a default for it/]],
        'a local execute declared with let and a value of its own': [
            { 'a.mjs': COMMAND("let execute = opts.execute ?? true;\nconst t = await makeWriteTransport(site, opts, ctx);\nreturn finishWrite({ run: await runWritePlan({ execute }) });") }, [/a\.mjs: a local execute that is not the option \(`execute = opts\.execute \?\? true`\)/]],
        'a local execute declared with var and a value of its own': [
            { 'a.mjs': COMMAND("var execute = !opts['dry-run'];\nconst t = await makeWriteTransport(site, opts, ctx);\nreturn finishWrite({ run: await runWritePlan({ execute }) });") }, [/a\.mjs: a local execute that is not the option \(`execute = !opts\['dry-run'\]`\)/]],
        'a local execute assigned later': [
            { 'a.mjs': COMMAND("let execute;\nif (opts.id) execute = true;\nconst t = await makeWriteTransport(site, opts, ctx);\nreturn finishWrite({ run: await runWritePlan({ execute }) });") }, [/a\.mjs: an assignment to execute, or a default for it/]],
        'a local execute assigned later with a logical assignment': [
            { 'a.mjs': COMMAND("let execute = opts.execute;\nexecute ||= opts.id === '1';\nconst t = await makeWriteTransport(site, opts, ctx);\nreturn finishWrite({ run: await runWritePlan({ execute }) });") }, [/a\.mjs: an assignment to execute, or a default for it/]],
        'a local execute assigned later with &&= can only lower it, and is flagged like every other logical assignment': [
            { 'a.mjs': COMMAND("let execute = opts.execute;\nexecute &&= opts.id === '1';\nconst t = await makeWriteTransport(site, opts, ctx);\nreturn finishWrite({ run: await runWritePlan({ execute }) });") }, [/a\.mjs: an assignment to execute, or a default for it/]],
        'comparing a local execute is no assignment': [
            { 'a.mjs': COMMAND("const { execute } = opts;\nif (execute === true || execute == 1 || execute !== 2) ctx.note?.('x');\nconst t = await makeWriteTransport(site, opts, ctx);\nreturn finishWrite({ run: await runWritePlan({ execute }) });") }, []],
        'a local execute set to false later is no way to write': [
            { 'a.mjs': COMMAND("let execute = opts.execute;\nif (opts.id) execute = false;\nconst t = await makeWriteTransport(site, opts, ctx);\nreturn finishWrite({ run: await runWritePlan({ execute }) });") }, []],
        'other names that contain the word are not the option': [
            { 'a.mjs': COMMAND("let executed = true;\nlet preexecute = 1;\nconst canExecute = 2;\nthis.execute2 = 3;\nconst t = await makeWriteTransport(site, opts, ctx);\nreturn finishWrite({ run: await runWritePlan({ execute: opts.execute }) });") }, []],
        'a default for execute in the parameter list of run()': [
            { 'a.mjs': "export const options = { execute: { type: 'boolean' } };\nexport async function run({ execute = true }, ctx) {\nconst t = await makeWriteTransport(site, opts, ctx);\nreturn finishWrite({ run: await runWritePlan({ execute }) });\n}\n" }, [/a\.mjs: an assignment to execute, or a default for it/]],
        'comparing the option is no assignment': [
            { 'a.mjs': COMMAND("if (opts.execute === true || opts.execute == 1 || opts.execute !== 2) ctx.note?.('x');\nconst t = await makeWriteTransport(site, opts, ctx);\nreturn finishWrite({ run: await runWritePlan({ execute: opts.execute }) });") }, []],
        'a local execute that defaults to true, handed on in a rebuilt opts': [
            { 'a.mjs': COMMAND("const execute = opts.execute ?? true;\nconst t = await makeWriteTransport(site, { ...opts, execute }, ctx);\nreturn finishWrite({ run: await runWritePlan({ execute }) });") },
            [/a\.mjs: a local execute that is not the option \(`execute = opts\.execute \?\? true`\)/, /a\.mjs: makeWriteTransport is not given the command's `opts` as they are \(`\{ \.\.\.opts, execute \}`\)/]],
        'a local execute that is the option, in its accepted spellings': [
            { 'a.mjs': COMMAND("const execute = opts.execute;\nconst also = Boolean(opts.execute);\nlet again = !!execute;\nconst t = await makeWriteTransport(site, opts, ctx);\nreturn finishWrite({ run: await runWritePlan({ execute }) });") }, []],
        'a rebuilt opts with execute: true (after the option was looked at)': [
            { 'a.mjs': COMMAND("if (opts.execute && !opts.id) throw new Error('usage');\nconst t = await makeWriteTransport(site, { ...opts, execute: true }, ctx);\nreturn finishWrite({ run: await runWritePlan({ execute: opts.execute }) });") },
            [/a\.mjs: makeWriteTransport is not given the command's `opts` as they are \(`\{ \.\.\.opts, execute: true \}`\)/]],
        'opts normalised by a helper': [
            { 'a.mjs': COMMAND("const o = withDefaults(opts);\nconst t = await makeWriteTransport(site, o, ctx);\nreturn finishWrite({ run: await runWritePlan({ execute: o.execute }) });") },
            [/an execute that is not the option \(`execute: o\.execute`\)/, /a\.mjs: makeWriteTransport is not given the command's `opts` as they are \(`o`\)/]],
        'opts merged with Object.assign': [
            { 'a.mjs': COMMAND("const t = await makeWriteTransport(site, Object.assign({}, opts, { execute: 1 }), ctx);\nreturn finishWrite({ run: await runWritePlan({ execute: opts.execute }) });") },
            [/a\.mjs: an execute that is not the option \(`execute: 1`\)/, /a\.mjs: makeWriteTransport is not given the command's `opts` as they are \(`Object\.assign\(\{\}, opts, \{ execute: 1 \}\)`\)/]],
        'a copy of the ctx': [
            { 'a.mjs': COMMAND("const t = await makeWriteTransport(site, opts, { ...ctx, note() {} });\nreturn finishWrite({ run: await runWritePlan({ execute: opts.execute }) });") }, [/a\.mjs: makeWriteTransport is not given the command's `ctx` as it is \(`\{ \.\.\.ctx, note\(\) \{\} \}`\)/]],
        'makeWriteTransport with one argument': [
            { 'a.mjs': COMMAND("const t = await makeWriteTransport(site);\nreturn finishWrite({ run: await runWritePlan({ execute: opts.execute }) });") },
            [/a\.mjs: makeWriteTransport is not given the command's `opts` as they are \(`\(nothing\)`\)/, /a\.mjs: makeWriteTransport is not given the command's `ctx` as it is \(`\(nothing\)`\)/]],
        'makeWriteTransport with two arguments': [
            { 'a.mjs': COMMAND("const t = await makeWriteTransport(site, opts);\nreturn finishWrite({ run: await runWritePlan({ execute: opts.execute }) });") }, [/a\.mjs: makeWriteTransport is not given the command's `ctx` as it is \(`\(nothing\)`\)/]],
        'makeWriteTransport with its options as a fourth argument, nested calls and commas in strings in the first': [
            { 'a.mjs': COMMAND("const t = await makeWriteTransport(pick(site, 'a,b', [1, 2]), opts, ctx, { allowHttp: true });\nreturn finishWrite({ run: await runWritePlan({ execute: opts.execute }) });") }, []],
        'makeWriteTransport imported under another name': [
            { 'commands/a.mjs': COMMAND("const t = await open(site, { ...opts }, ctx);\nreturn finishWrite({ run: await runWritePlan({ execute: opts.execute }) });", "import { makeWriteTransport as open } from '../write-command.mjs';"), 'write-command.mjs': "export const makeWriteTransport = () => ({});\nexport const WRITE_OPTIONS = {};\nexport const finishWrite = () => ({});\n" },
            [/a\.mjs: makeWriteTransport is used other than by calling it by its name/], { sub: 'commands' }],
        'makeWriteTransport held in a variable': [
            { 'a.mjs': COMMAND("const open = makeWriteTransport;\nconst t = await open(site, opts, ctx);\nreturn finishWrite({ run: await runWritePlan({ execute: opts.execute }) });") },
            [/a\.mjs: makeWriteTransport is used other than by calling it by its name/]],
        'makeWriteTransport handed to something else, and called through call()': [
            { 'a.mjs': COMMAND("const t = await lift(makeWriteTransport)(site, opts, ctx);\nconst u = await makeWriteTransport.call(null, site, opts, ctx);\nreturn finishWrite({ run: await runWritePlan({ execute: opts.execute }) });") },
            [/a\.mjs: makeWriteTransport is used other than by calling it by its name/]],
        'makeWriteTransport renamed in a destructuring': [
            { 'a.mjs': COMMAND("const { makeWriteTransport: open } = await import('../write-command.mjs');\nreturn finishWrite({ run: await runWritePlan({ execute: opts.execute }) });") },
            [/a\.mjs: a\.mjs makes a transport of its own/, /a\.mjs: makeWriteTransport is used other than by calling it by its name/]],
        'makeWriteTransport imported by name, multi-line, and called: fine': [
            { 'commands/a.mjs': COMMAND(GOOD_BODY, "import {\n    WRITE_OPTIONS,\n    makeWriteTransport,\n    finishWrite,\n} from '../write-command.mjs';"), 'write-command.mjs': "export const makeWriteTransport = () => ({});\nexport const WRITE_OPTIONS = {};\nexport const finishWrite = () => ({});\n" }, [], { sub: 'commands' }],
        'makeWriteTransport called through a namespace: fine': [
            { 'commands/a.mjs': COMMAND("const t = await wc.makeWriteTransport(site, opts, ctx);\nreturn finishWrite({ run: await runWritePlan({ execute: opts.execute }) });", "import * as wc from '../write-command.mjs';"), 'write-command.mjs': "export const makeWriteTransport = () => ({});\nexport const WRITE_OPTIONS = {};\nexport const finishWrite = () => ({});\n" }, [], { sub: 'commands' }],
        'a name that only starts with it is another name': [
            { 'a.mjs': COMMAND("const makeWriteTransportLater = 1;\nconst t = await makeWriteTransport(site, opts, ctx);\nreturn finishWrite({ run: await runWritePlan({ execute: opts.execute }) });") }, []],
        'the name in a comment or a message is no call': [
            { 'a.mjs': COMMAND("// makeWriteTransport(site, { ...opts, execute: true }, ctx)\nconst m = 'makeWriteTransport(a, b)';\n" + GOOD_BODY) }, []],
        'the invocation declared by a command': [
            { 'a.mjs': COMMAND(`const own = declareInvocation({ ...ctx }, { execute: opts.execute });\n${GOOD_BODY}`) }, [/a\.mjs: a\.mjs marks a transport as a write transport itself/]],
        'a helper OUTSIDE the commands hands makeWriteTransport a copy of the ctx': [
            { 'commands/a.mjs': COMMAND(GOOD_BODY, "import { open } from '../helper.mjs';"), 'helper.mjs': "export const open = (site, opts, ctx) => makeWriteTransport(site, opts, { ...ctx });\n" },
            [/a\.mjs: \.\.\/helper\.mjs has makeWriteTransport is not given the command's `ctx` as it is/], { sub: 'commands' }],
        'a helper that has nothing to do with a write does not make the transport, and a helper that passes its own opts and ctx on is fine': [
            { 'commands/a.mjs': COMMAND(GOOD_BODY, "import { open } from '../helper.mjs';"), 'helper.mjs': "export const open = (site, opts, ctx) => makeWriteTransport(site, opts, ctx);\n" }, [], { sub: 'commands' }],
        'a factory that hands makeWriteTransport a rebuilt opts': [
            { 'tools.mjs': "export const tool = () => ({ options: {}, async run(opts, ctx) { const t = await makeWriteTransport(site, { ...opts }, ctx); return finishWrite({ run: await runWritePlan({ t }) }); } });\n" },
            [/tools\.mjs: makeWriteTransport is not given the command's `opts` as they are/]],
    };
    for (const [label, [files, expected, how]] of Object.entries(cases)) {
        const root = tree(files);
        try {
            // `how.sub`: the commands live in a folder of the tree, and the rest of it is src/ (what they import from there is scanned too)
            const found = how?.sub ? await scanWriteCommands(path.join(root, how.sub)) : await scanWriteCommands(root);
            assert.equal(found.problems.length, expected.length, `${label}: ${found.problems.join(' | ')}`);
            expected.forEach((pattern, i) => assert.match(found.problems[i], pattern, label));
        } finally {
            fs.rmSync(root, { recursive: true, force: true });
        }
    }
    // several commands, counted
    const root = tree({ 'one.mjs': COMMAND(GOOD_BODY), 'two/x.mjs': COMMAND(GOOD_BODY), 'read.mjs': 'export const options = {};\nexport const run = async () => 1;\n' });
    try {
        assert.equal((await scanWriteCommands(root)).writeCommands, 2);
    } finally {
        fs.rmSync(root, { recursive: true, force: true });
    }
});

test('every write command of the tree takes its transport from makeWriteTransport, hands its run to finishWrite and never hard-codes execute (staged/ included)', async () => {
    const files = walkModules(COMMANDS_ROOT);
    assert.ok(files.length >= 15, `the command modules were found (${files.length})`);
    const found = await scanWriteCommands(COMMANDS_ROOT);
    // and it looks into the helpers of src/ that a command imports (only the write base and the transport layer are left alone)
    const someCommand = walkModules(COMMANDS_ROOT).find((f) => path.basename(f) === 'stock-set.mjs');
    const reached = closureOf(someCommand, path.dirname(COMMANDS_ROOT)).map((f) => path.relative(path.dirname(COMMANDS_ROOT), f));
    assert.ok(reached.includes('read.mjs') && reached.includes('request.mjs'), `the closure reaches the helpers of src/ (${reached.filter((f) => !f.startsWith('commands')).join(', ')})`);
    assert.ok(!reached.some((f) => BASE_MODULES.has(f)), 'and does not go into the base');
    // the scan must not silently miss any: every module that takes the shared option itself is one it found by what it exports
    const declared = files.filter((f) => !GENERIC_TOOLS.has(path.basename(f)) && /\bWRITE_OPTIONS\b/.test(stripComments(fs.readFileSync(f, 'utf8')))).length;
    assert.ok(found.writeCommands >= declared, `found ${found.writeCommands} write commands, but ${declared} modules take WRITE_OPTIONS`);
    assert.deepEqual(found.problems, []);
});

// ---- a crash after the write says a write may have been sent (SV-03) -------------------------------------------------------------------------------------

/** A write command on the real dispatcher whose run throws `after` once the write has been (or not been) made: the fake platform is the transport of the command. */
function crashingWriteCommand({ after, send = true, direct = false, describes = true }) {
    const platform = { writes: 0 };
    const stub = {
        kind: 'stub', site: SITES.fxg, requests: 0,
        async request(req) { stub.requests += 1; if (req.method === 'POST') platform.writes += 1; return { sent: true, status: 200, text: '{"code":0,"msg":"","data":{}}', responseURL: req.url, headerNames: [], redirect: null }; },
        ...(describes ? { describe() { return { kind: 'stub', platformRequests: stub.requests }; } } : {}),
        close() {},
    };
    const module = {
        options: { execute: { type: 'boolean' } },
        help: 'dy fxg crash-probe — test only',
        async run(opts, ctx) {
            const t = await makeWriteTransport(SITES.fxg, opts, ctx);
            const request = buildRequest({ site: SITES.fxg, path: '/stock/update', method: 'POST', body: { id: '1' } });
            await runWritePlan({
                execute: opts.execute, plans: [{ id: '1', current: '10', desired: '20' }],
                // a send() that never calls sendWrite: nothing is made (what a command does when a guard of its own stops it)
                send: !send ? async () => { throw new Error('the command gave up before sending'); }
                    // a write made AROUND sendWrite, through the transport of the command (the record sees it): it may have left all the same
                    : direct ? async () => { await t.request(request).catch(() => undefined); throw new Error('the command went around sendWrite'); }
                        : () => sendWrite(t, SITES.fxg, request),
                verify: async (asked) => new Map(asked.map((p) => [p.id, '20'])),
            });
            throw after;
        },
    };
    return { module, platform, stub };
}
async function runCrash(argv, fake) {
    const out = [];
    const err = [];
    const code = await main(['fxg', 'crash-probe', ...argv], {
        stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) }, env: {}, makeTransport: () => fake.stub, commands: { fxg: { 'crash-probe': fake.module } },
    });
    return { code, out: out.join(''), err: err.join('') };
}

test('a crash (not a DyError) or an error of the command AFTER a write may have been sent says so on stderr, with the request count — never just [INTERNAL], exit 1 that looks like "nothing was sent"', async () => {
    const note = /note: a write request of this run may have reached the platform before it stopped; read the object back before acting or running it again — nothing was retried/;
    for (const [label, after] of [['a crash', new TypeError('module bug after the write')], ['a typed error', new DyError('SCHEMA_MISMATCH', 'the command could not shape its result')]]) {
        const fake = crashingWriteCommand({ after });
        const r = await runCrash(['--execute'], fake);
        assert.equal(r.code, 1, label);
        assert.equal(fake.platform.writes, 1, `${label}: the write WAS sent`);
        assert.match(r.err, note, label);
        assert.match(r.err, /this run had sent \d+ platform requests? when it stopped/, `${label}: and the count of requests`);
        if (after instanceof TypeError) assert.match(r.err, /\[INTERNAL\] TypeError: module bug after the write/, 'the crash is still said');
    }
    // a write made around sendWrite through the command's transport is a write that may have left too
    const around = crashingWriteCommand({ after: new TypeError('module bug after the write'), direct: true });
    const c = await runCrash(['--execute'], around);
    assert.equal(around.platform.writes, 1);
    assert.match(c.err, note);
    // and a transport that cannot describe itself (a stand-in) is not a reason to say nothing: the note is about the write, the count line needs describe()
    const plain = crashingWriteCommand({ after: new TypeError('module bug after the write'), describes: false });
    const d = await runCrash(['--execute'], plain);
    assert.equal(plain.platform.writes, 1);
    assert.match(d.err, note);
    assert.doesNotMatch(d.err, /platform requests? when it stopped/);
    // nothing was sent (the command gave up before sendWrite; or a preview): no such note
    const gaveUp = crashingWriteCommand({ after: new TypeError('module bug'), send: false });
    const a = await runCrash(['--execute'], gaveUp);
    assert.doesNotMatch(a.err, /a write request of this run may have reached the platform/);
    assert.equal(gaveUp.platform.writes, 0);
    const preview = crashingWriteCommand({ after: new TypeError('module bug') });
    const b = await runCrash([], preview);
    assert.doesNotMatch(b.err, /a write request of this run may have reached the platform/);
    assert.equal(preview.platform.writes, 0);
    // a command that is not a write never has it
    const read = { options: {}, help: 'x', run: async () => { throw new TypeError('read bug'); } };
    const err = [];
    const code = await main(['fxg', 'crash-read'], { stdout: { write() {} }, stderr: { write: (s) => err.push(s) }, env: {}, commands: { fxg: { 'crash-read': read } } });
    assert.equal(code, 1);
    assert.match(err.join(''), /\[INTERNAL\]/);
    assert.doesNotMatch(err.join(''), /write request/);
});
