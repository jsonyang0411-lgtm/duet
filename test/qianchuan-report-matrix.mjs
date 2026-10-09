// The rows of test/write-reference.test.mjs that every write command of this package has to show, in one place (not a test file: no ".test." in the name):
//   - the request ledger tells the write from the reads (identity-precheck / request / write) and its write count is the run's;
//   - the advertiser account is the same in every place the requests name it, and the identity check asked about that one (also with --aavid);
//   - DY_TRANSPORT never turns a write into an HTTP write;
//   - identity advice: none when the check matched, one line when no check was asked for.
// The caller hands over its own runner (`go`), a way to make a fresh fake platform state and what its write looks like.
import assert from 'node:assert/strict';
import { fakeFetch, run as httpRun, sessionAt } from './http-helpers.mjs';

const IDENTITY_PATH = '/ad/api/v1/account/user/info';

/**
 * @param {object} p
 * @param {function} p.go            async (argv, state, { env }) => run result (factory, code, err, json) — the command's runner with the REAL page transport and a fake connection
 * @param {string[]} p.argv          arguments of one valid run, without --execute
 * @param {function} p.fresh         () => a fresh fake-platform state
 * @param {string}   p.writePath     the path of the write request
 * @param {string}   p.method        GET or POST
 * @param {boolean}  p.bodyAccount   true when the write's JSON body carries the account as well (the tools layer), false when the query alone does (the plan table's layer)
 * @param {string}   p.shop          the shop id the fake identity answer returns
 * @param {string}   p.name          the command's name (for the HTTP run)
 * @param {object}   p.module        the command's module (for the HTTP run through the `commands` hook)
 */
export async function assertWriteMatrixExtras({ go, argv, fresh, writePath, method, bodyAccount, shop, name, module }) {
    // --- the ledger
    const r = await go([...argv, '--execute', '--expect-shop-id', shop], fresh());
    assert.equal(r.code, 0, r.err);
    const lines = r.factory.ledger.filter((l) => !l.event);
    assert.deepEqual([lines[0].method, new URL(lines[0].url).pathname, lines[0].purpose], ['GET', IDENTITY_PATH, 'identity-precheck'], 'the identity check comes first and is labelled');
    const writes = lines.filter((l) => l.purpose === 'write');
    assert.deepEqual(writes.map((l) => [l.method, new URL(l.url).pathname]), [[method, writePath]], 'exactly one request is labelled as the write');
    assert.equal(writes.length, r.json().platformWrites, 'the run\'s write count is the ledger\'s');
    assert.ok(lines.every((l) => ['identity-precheck', 'request', 'write'].includes(l.purpose)), 'no other label (there is no token step over the page transport)');
    assert.ok(lines.filter((l) => l.purpose === 'request').length >= 1, 'the reads are labelled as plain requests');
    // --- the account: the same in every place, and the one the identity check asked about
    const identity = r.factory.sent.find((s) => s.path === IDENTITY_PATH);
    const sent = r.factory.sent.find((s) => s.path === writePath && s.method === method);
    assert.ok(identity && sent);
    assert.equal(sent.query.aavid, identity.query.aavid, 'the query of the write names the account the identity check asked about');
    if (bodyAccount) assert.equal(JSON.parse(sent.body).aavid, identity.query.aavid, 'and so does its body');
    else if (sent.body) assert.equal(Object.hasOwn(JSON.parse(sent.body), 'aavid'), false, 'the plan table\'s layer puts the account in the query only');
    const OTHER = '9300000000000002';
    const other = await go([...argv, '--execute', '--expect-shop-id', shop, '--aavid', OTHER], fresh());
    assert.equal(other.code, 0, other.err);
    const idOther = other.factory.sent.find((s) => s.path === IDENTITY_PATH);
    const sentOther = other.factory.sent.find((s) => s.path === writePath && s.method === method);
    assert.deepEqual([idOther.query.aavid, sentOther.query.aavid], [OTHER, OTHER], '--aavid moves the check and the write together');
    if (bodyAccount) assert.equal(JSON.parse(sentOther.body).aavid, OTHER);
    // --- identity advice
    assert.doesNotMatch(r.err, /no identity check/, 'a matched check needs no advice');
    const unchecked = await go([...argv, '--execute'], fresh());
    assert.equal((unchecked.err.match(/no identity check was requested for this write/g) ?? []).length, 1, 'one line when no check was asked for');
    assert.equal(unchecked.json().transport.identity.verdict, 'NOT_CHECKED');
    // --- DY_TRANSPORT never turns a write into an HTTP write
    const fetch = fakeFetch(() => ({ status_code: 0, data: {} }));
    const env = { DY_TRANSPORT: 'http', DY_SESSION_FILE: sessionAt(['qianchuan'], { qianchuan: { aavid: '9300000000000001', gfversion: '1.0.0.1' } }) };
    const viaEnv = await httpRun(['qianchuan', name, ...argv, '--execute'], { fetch, env, extra: { commands: { qianchuan: { [name]: module } } } });
    assert.equal(viaEnv.code, 1, viaEnv.out + viaEnv.err);
    assert.match(viaEnv.err, /CDP_UNREACHABLE/, 'the write went looking for a page, not for the network');
    assert.equal(fetch.calls.length, 0, 'no request went through the HTTP transport');
    const explicit = await go([...argv, '--execute'], fresh(), { env });
    assert.equal(explicit.code, 0, explicit.err);
}
