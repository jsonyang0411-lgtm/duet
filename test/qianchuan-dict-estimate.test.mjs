import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as estimate from '../src/commands/qianchuan/dict-audience-estimate.mjs';
import { fakeFetch, run as runHttp, sessionAt } from './http-helpers.mjs';
import { AAVID, GFVERSION, lostConnection, pageFactory, raw, runCommand } from './qianchuan-write-helpers.mjs';
import { watch } from './qianchuan-watch-helpers.mjs';
import { qcAuthOf, tempRoot, writeFile } from './qianchuan-asset-helpers.mjs';

// `qianchuan dict-audience-estimate` (QC-13, read only): the 覆盖预估 POST of the creation pages, answered by a stand-in behind the real page transport. The request is the one captured
// 2026-09-28 (POST /ad/api/creation/agw/audience-estimate with { MarGoal, ExternalAction, Audience }, the account in the query only); the answer has the captured structure
// (data.crowdCoverTotal and data.showCntTotal, strings of digits). Every id and number here is made up.

const NAME = 'dict-audience-estimate';
const PATH = '/ad/api/creation/agw/audience-estimate';
const CSRF = 'FAKE-CSRF-COOKIE-VALUE';
const root = tempRoot('dy-dict-estimate-');
after(() => fs.rmSync(root, { recursive: true, force: true }));

async function go(argv, handler, { expectMade = 1, csrf = CSRF } = {}) {
    const factory = pageFactory(handler, { csrf });
    const w = watch(factory);
    const r = await runCommand(argv, w.wrap(estimate), NAME, factory);
    assert.equal(w.unclosed(), 0, `the command closed every transport it made (${argv.join(' ')})`);
    assert.equal(factory.closed, factory.made, `every transport that was made was closed (${argv.join(' ')})`);
    assert.equal(factory.made, expectMade, `transports made (${argv.join(' ')})`);
    return { ...r, factory };
}
const dead = () => { throw new Error('must not send'); };
const answer = (over = {}) => ({ status_code: 0, message: 'ok', data: { crowdCoverTotal: '1234567890', showCntTotal: '98765432101', ...over } });
const ARGS = ['--mar-goal', '2', '--external-action', '167'];
const CAPTURED_BODY = '{"MarGoal":2,"ExternalAction":167,"Audience":{"name":"","ecomGuestType":0,"searchAudienceExtend":1,"audienceType":3,"autoExtendEnabled":0,"district":"all","qcLimitedRegion":1}}';

test('the request is the captured one: POST, the account in the query only, the body in the page\'s key order, signed over the body text, X-CSRFToken from the tab — and nothing else', async () => {
    const r = await go(ARGS, () => answer());
    assert.equal(r.code, 0, r.err);
    assert.equal(r.factory.sent.length, 1);
    const s = r.factory.sent[0];
    assert.equal(s.method, 'POST');
    assert.equal(s.path, PATH);
    assert.deepEqual(s.query, { aavid: AAVID, gfversion: GFVERSION }, 'the account in the query, and not in the body (the captured body has none)');
    assert.equal(s.body, CAPTURED_BODY, 'the captured body, byte for byte');
    assert.equal('aavid' in JSON.parse(s.body), false);
    assert.deepEqual(s.headers.map(([k]) => k), ['Content-Type', 'qc-date', 'qc-key', 'qc-auth', 'X-CSRFToken']);
    const h = Object.fromEntries(s.headers);
    assert.equal(h['Content-Type'], 'application/json');
    assert.equal(h['X-CSRFToken'], CSRF);
    assert.match(h['qc-date'], /^\d{13}$/);
    assert.match(h['qc-key'], /^[0-9a-z]{8}$/);
    assert.equal(h['qc-auth'], qcAuthOf({ key: h['qc-key'], date: h['qc-date'], method: 'POST', path: PATH, data: s.body }), 'the signature covers the text that was sent');
    // the tab holds no csrftoken cookie: the header is left out, the request is otherwise the same
    const bare = await go(ARGS, () => answer(), { csrf: null });
    assert.deepEqual(bare.factory.sent[0].headers.map(([k]) => k), ['Content-Type', 'qc-date', 'qc-key', 'qc-auth']);
    assert.equal(bare.factory.sent[0].body, CAPTURED_BODY);
    assert.doesNotMatch(r.out + r.err, new RegExp(`${AAVID}|${CSRF}`), 'no account and no token in the output');
});

test('the result: the two counts as the platform sent them (strings), a number beside each only when the digits fit exactly, and the units said to be unverified', async () => {
    const r = await go(ARGS, () => answer());
    const res = r.json();
    assert.deepEqual(res.estimate, { crowdCoverTotal: '1234567890', crowdCoverTotalNumber: 1234567890, showCntTotal: '98765432101', showCntTotalNumber: 98765432101 });
    assert.equal(res.seenCombination, true);
    assert.deepEqual(res.request, { marGoal: 2, externalAction: 167, audienceKeys: ['name', 'ecomGuestType', 'searchAudienceExtend', 'audienceType', 'autoExtendEnabled', 'district', 'qcLimitedRegion'] });
    assert.match(res.units, /unverified/);
    assert.equal(res.raw, undefined);
    const big = await go(ARGS, () => answer({ crowdCoverTotal: '9007199254740993', showCntTotal: '0' }));
    assert.deepEqual(big.json().estimate, { crowdCoverTotal: '9007199254740993', crowdCoverTotalNumber: null, showCntTotal: '0', showCntTotalNumber: 0 }, 'above 2^53 the number is null, never a rounded one; a real zero is 0');
    assert.deepEqual((await go(ARGS.concat('--raw'), () => answer())).json().raw, answer());
});

test('another combination or an audience of your own is sent as given and the result says it was never seen answered; the audience file is checked strictly', async () => {
    const audience = writeFile(root, 'aud.json', JSON.stringify({ audienceType: 2, district: 'select', city: ['110000'], gender: 1, age: [3, 4], autoExtendEnabled: 0, name: '' }));
    const r = await go(['--mar-goal', '1', '--external-action', '169', '--audience', audience], () => answer());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(JSON.parse(r.factory.sent[0].body), { MarGoal: 1, ExternalAction: 169, Audience: { audienceType: 2, district: 'select', city: ['110000'], gender: 1, age: [3, 4], autoExtendEnabled: 0, name: '' } });
    assert.equal(r.json().seenCombination, false);
    assert.equal((await go(['--mar-goal', '1', '--external-action', '167'], () => answer())).json().seenCombination, false, 'another goal, the captured conversion');
    assert.equal((await go(['--mar-goal', '2', '--external-action', '168'], () => answer())).json().seenCombination, false);
    assert.equal((await go([...ARGS, '--audience', writeFile(root, 'same.json', JSON.stringify({ name: '', ecomGuestType: 0, searchAudienceExtend: 1, audienceType: 3, autoExtendEnabled: 0, district: 'all', qcLimitedRegion: 1 }))], () => answer())).json().seenCombination, false, 'an audience file is a combination nobody saw, even when it holds the same values');
});

test('an answer that is not the captured structure is SCHEMA_MISMATCH (one request, nothing on stdout) — a count that is missing is never a zero', async () => {
    const answers = {
        'data missing': { status_code: 0, message: 'ok' }, 'data is a list': { status_code: 0, message: 'ok', data: [] }, 'data null': { status_code: 0, message: 'ok', data: null },
        'crowdCoverTotal missing': answer({ crowdCoverTotal: undefined }), 'showCntTotal missing': answer({ showCntTotal: undefined }),
        'crowdCoverTotal a number': answer({ crowdCoverTotal: 1234567890 }), 'showCntTotal a number': answer({ showCntTotal: 5 }),
        'crowdCoverTotal null': answer({ crowdCoverTotal: null }), 'crowdCoverTotal empty': answer({ crowdCoverTotal: '' }),
        'showCntTotal not digits': answer({ showCntTotal: '12a' }), 'showCntTotal negative': answer({ showCntTotal: '-5' }), 'showCntTotal decimal': answer({ showCntTotal: '1.5' }),
        'crowdCoverTotal a list': answer({ crowdCoverTotal: ['1'] }),
    };
    for (const [name, a] of Object.entries(answers)) {
        const r = await go(ARGS, () => a);
        assert.equal(r.code, 1, name);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/, name);
        assert.equal(r.out, '', name);
        assert.equal(r.factory.sent.length, 1, name);
    }
    const empty = await go(ARGS, () => raw({ sent: true, status: 200, text: '', contentType: 'application/json', headerNames: [] }));
    assert.equal(empty.code, 1);
    assert.match(empty.err, /the answer is not JSON \(HTTP 200, 0 bytes\)/);
});

test('a platform business error passes through with its code and words; login words are 77; a wall is 76; a lost connection is one failed request', async () => {
    const business = await go(ARGS, () => ({ status_code: 2001, message: '参数错误' }));
    assert.equal(business.code, 1);
    assert.match(business.err, /\[PLATFORM_ERROR\].*status_code 2001 — 参数错误/);
    assert.equal(business.out, '');
    const login = await go(ARGS, () => ({ status_code: 40101, message: '登录信息已失效，请重新登录' }));
    assert.equal(login.code, 77);
    assert.equal((await go(ARGS, () => raw({ sent: true, status: 429, text: '{}', headerNames: [] }))).code, 76);
    const lost = await go(ARGS, () => { throw lostConnection(); });
    assert.equal(lost.code, 1);
    assert.equal(lost.factory.sent.length, 1, 'never retried');
});

test('usage errors come before a transport exists — the account option first, then the goal, the conversion, the audience file — and nothing is sent', async () => {
    const good = writeFile(root, 'good.json', '{"district":"all"}');
    const cases = [
        [['--aavid', 'abc'], '--aavid must be digits'], [['--aavid', 'abc', ...ARGS], '--aavid must be digits'],
        [[], '--mar-goal is required'], [['--mar-goal', '2'], '--external-action is required'], [['--external-action', '167'], '--mar-goal is required'],
        [['--mar-goal', '0', '--external-action', '167'], '--mar-goal must be a whole number'], [['--mar-goal', '3', '--external-action', '167'], '--mar-goal must be 1 or 2'],
        [['--mar-goal', 'x', '--external-action', '167'], '--mar-goal must be a whole number'], [['--mar-goal', '02', '--external-action', '167'], '--mar-goal must be a whole number'],
        [['--mar-goal', '2', '--external-action', '0'], '--external-action must be a whole number'], [['--mar-goal', '2', '--external-action', '1234567'], '--external-action must be a whole number'],
        [['--mar-goal', '2', '--external-action', '1e3'], '--external-action must be a whole number'], [['--mar-goal', '2', '--external-action', ''], '--external-action is required'],
        [[...ARGS, '--audience', `${root}/missing.json`], '--audience needs a regular JSON file'], [[...ARGS, '--audience', root], '--audience needs a regular JSON file'],
        [[...ARGS, '--audience', writeFile(root, 'nojson.json', '{ not json')], '--audience needs a regular JSON file'],
        [[...ARGS, '--audience', writeFile(root, 'twice.json', '{"district":"all","district":"select"}')], '--audience needs a regular JSON file'],
        [[...ARGS, '--audience', writeFile(root, 'list.json', '[1]')], '--audience must hold a JSON object'],
        [[...ARGS, '--audience', writeFile(root, 'unknown.json', '{"district":"all","constructor":1}')], '--audience has key(s) the audience forms do not send: constructor'],
        [[...ARGS, '--audience', writeFile(root, 'proto.json', '{"__proto__":{"a":1}}')], 'the audience forms do not send'],
        [[...ARGS, '--audience', writeFile(root, 'nested.json', '{"district":{"a":1}}')], '"district" must be text, a number, true / false or a list of those'],
        [[...ARGS, '--audience', writeFile(root, 'nullv.json', '{"district":null}')], '"district" must be text'],
        [[...ARGS, '--audience', writeFile(root, 'listobj.json', '{"city":[{"a":1}]}')], '"city" must be text'],
        [[...ARGS, '--audience', writeFile(root, 'big.json', `{"city":[${Array.from({ length: 501 }, () => '"1"').join(',')}]}`)], '"city" must be text'],
        [[...ARGS, '--audience', writeFile(root, 'huge.json', `{"name":"${'x'.repeat(100_001)}"}`)], '--audience needs a regular JSON file'],
        [[...ARGS, '--limit', '5'], 'unknown option'], [[...ARGS, '--bogus'], 'unknown option'],
    ];
    for (const [argv, words] of cases) {
        const r = await go(argv, dead, { expectMade: 0 });
        assert.equal(r.code, 2, `${argv.join(' ')} → ${r.err}`);
        assert.ok(r.err.includes(words), `${argv.join(' ')}: ${r.err}`);
        assert.deepEqual(r.factory.sent, []);
    }
    assert.equal((await go([...ARGS, '--audience', good], () => answer())).code, 0);
    // the account option is checked before the audience file is even opened
    assert.match((await go(['--aavid', 'abc', '--mar-goal', '9'], dead, { expectMade: 0 })).err, /--aavid must be digits/);
});

test('over HTTP: the same POST through fetch after the anti-forgery token step — the same body, and an empty 200 is SCHEMA_MISMATCH after exactly ONE POST', async () => {
    const file = sessionAt(['qianchuan'], { qianchuan: { aavid: AAVID, gfversion: GFVERSION } });
    const extra = { commands: { qianchuan: { [NAME]: estimate } } };
    const seen = [];
    const handler = (body) => ({ url, init }) => {
        seen.push(`${init.method} ${url.pathname}`);
        if (url.pathname === '/getSecsdkCsrfToken') return new Response(null, { status: 204, headers: { 'x-ware-csrf-token': '0,FAKE-TOKEN,86400' } });
        return body(init);
    };
    const ok = await runHttp(['qianchuan', NAME, ...ARGS, '--transport', 'http', '--session-file', file], { fetch: fakeFetch(handler(() => answer())), extra });
    assert.equal(ok.code, 0, ok.err);
    assert.deepEqual(seen, ['HEAD /getSecsdkCsrfToken', `POST ${PATH}`]);
    assert.deepEqual(ok.json().estimate.crowdCoverTotal, '1234567890');
    seen.length = 0;
    const bodies = [];
    const empty = await runHttp(['qianchuan', NAME, ...ARGS, '--transport', 'http', '--session-file', file], {
        fetch: fakeFetch(handler((init) => { bodies.push(init.body); return new Response('', { status: 200, headers: { 'content-type': 'application/json' } }); })), extra,
    });
    assert.equal(empty.code, 1);
    assert.match(empty.err, /\[SCHEMA_MISMATCH\].*the answer is not JSON \(HTTP 200, 0 bytes\)/);
    assert.equal(seen.filter((x) => x.startsWith('POST')).length, 1, 'exactly one request, no retry');
    assert.deepEqual(bodies, [CAPTURED_BODY]);
    assert.equal(empty.out, '');
});
