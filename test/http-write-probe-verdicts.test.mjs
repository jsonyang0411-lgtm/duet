import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { HttpTransport } from '../src/http-transport.mjs';
import { budgetBody } from '../src/commands/qianchuan/plan-budget.mjs';
import { SITES } from '../src/sites.mjs';
import {
    A, AAVID, BUDGET_PATH, COOKIE_CANARY, CSRFCOOKIE_CANARY, DETAIL_PATH, GFVERSION, IDENTITY_PATH, LIST_PATH, SHOP, TASK_ID, TOKEN_CANARY, TOKEN_PATH, UNITS_300, UNITS_400, USER,
    json, pathsOf, run, scenario, siteCookie, testPlan, writesOf,
} from './http-write-probe-helpers.mjs';

// The write itself and what is made of its answer: the request that leaves, the one-request rule, one verdict per kind of answer of a fake platform, the read after, the token step, the report file,
// the interrupt lines, and — for every outcome — that no cookie, token or id of the session reaches anything the tool prints or writes.

const PAGE_SUCCESS = { status_code: 0, message: 'success', data: { results: [{ flag: true, object: { objectId: A } }], isAsync: false, taskId: '0' } };
const posts = (state) => writesOf(state);

/** The request layer's signature, recomputed from the text that was sent (the formula of the page's own middleware). */
function assertSigned(call) {
    const h = call.headers;
    assert.match(h['qc-date'], /^\d{13}$/);
    assert.match(h['qc-key'], /^[0-9a-z]{8}$/);
    assert.match(h['qc-auth'], /^[0-9a-f]{32}$/);
    const text = [h['qc-key'], [call.text, 'POST', BUDGET_PATH, h['qc-date']].join('M#N'), h['qc-key']].join('X&Y').toUpperCase();
    assert.equal(h['qc-auth'], crypto.createHash('md5').update(text).digest('hex'), 'qc-auth signs the body text and the path that were sent');
}

// ---- the request that leaves

test('the write is the one plan-budget sends — path, query, body text, the four headers, the signature — and the transport adds only its own', async () => {
    const scn = scenario();
    const r = await run(scn.argv(), scn);
    assert.equal(r.code, 0, r.err);
    const [call] = posts(scn.state);
    assert.deepEqual(Object.keys(call.query), ['aavid', 'gfversion']);
    assert.deepEqual([call.query.aavid, call.query.gfversion], [AAVID, GFVERSION]);
    assert.equal(call.text, JSON.stringify(budgetBody([{ id: A, units: 40000000 }])), 'the text that was signed is the text that was sent');
    assert.deepEqual(call.body, { UpdateBudgetInfos: [{ ID: A, AdId: A, Value: 40000000, AdBudget: 40000000, DeliveryExtra: null }], AdsData: [{ ID: A, AdId: A, Value: 40000000, AdBudget: 40000000, DeliveryExtra: null }], ForceAsync: false });
    assertSigned(call);
    assert.equal(call.headers['content-type'], 'application/json', 'the axios default for a POST, without a charset');
    assert.equal(call.headers.origin, SITES.qianchuan.origin);
    assert.equal(call.headers.referer, `${SITES.qianchuan.origin}/`);
    assert.equal(call.headers['x-secsdk-csrf-token'], TOKEN_CANARY, 'the anti-forgery token of the security SDK protocol');
    assert.deepEqual(Object.keys(call.headers).sort(), ['accept', 'accept-language', 'content-type', 'cookie', 'origin', 'qc-auth', 'qc-date', 'qc-key', 'referer', 'user-agent', 'x-secsdk-csrf-token']);
    for (const absent of ['x-csrftoken', 'qc-sid', 'a_bogus', 'verifyfp', 'fp']) assert.equal(Object.hasOwn(call.headers, absent), false, `${absent} is not sent`);
    for (const absent of ['a_bogus', 'verifyFp', 'fp', 'msToken']) assert.equal(Object.hasOwn(call.query, absent), false, `${absent} is not in the query`);
    assert.match(call.headers.cookie, new RegExp(COOKIE_CANARY), 'the session\'s cookies go to the platform');
    assert.equal(call.headers['user-agent'], 'UA-TEST/1', 'the session\'s own user agent');
});

test('the order of the platform requests is fixed: identity, the plan, the token step, THE WRITE, one read after — and the report names the header NAMES that were sent, never a value', async () => {
    const scn = scenario();
    const r = await run(scn.argv(), scn);
    assert.deepEqual(pathsOf(scn.state), [`GET ${IDENTITY_PATH}`, `GET ${DETAIL_PATH}`, `HEAD ${TOKEN_PATH}`, `POST ${BUDGET_PATH}`, `GET ${DETAIL_PATH}`]);
    assert.deepEqual(r.report.platformRequests.map((e) => `${e.method} ${e.path}`), pathsOf(scn.state));
    assert.deepEqual(r.report.platformRequests.map((e) => e.seq), [1, 2, 3, 4, 5]);
    assert.deepEqual(r.report.write.headerNamesSent, ['accept', 'accept-language', 'content-type', 'cookie', 'origin', 'qc-auth', 'qc-date', 'qc-key', 'referer', 'user-agent', 'x-secsdk-csrf-token']);
    assert.deepEqual(r.report.request.headersSetByTheRequest, ['Content-Type', 'qc-date', 'qc-key', 'qc-auth']);
    assert.deepEqual(r.report.request.queryKeys, ['aavid', 'gfversion']);
    assert.deepEqual(r.report.request.signing, { qcHeaders: true, pageSignature: false, csrfHeader: false, note: r.report.request.signing.note });
    const [call] = posts(scn.state);
    for (const value of [call.headers['qc-auth'], call.headers['qc-key'], call.headers['qc-date'], 'UA-TEST/1']) assert.ok(!r.reportText.includes(value), 'no header VALUE is in the report');
    const handshake = scn.state.seen.find((c) => c.path === TOKEN_PATH);
    assert.equal(handshake.method, 'HEAD');
    assert.equal(handshake.headers['x-secsdk-csrf-request'], '1');
    assert.ok(handshake.headers['x-secsdk-csrf-version']);
    assert.deepEqual(r.report.write.csrfHandshake, { performed: true, status: 200, tokenIssued: true });
    assert.equal(r.report.write.http.status, 200);
    assert.equal(r.report.write.http.contentType, 'application/json');
    assert.equal(r.report.write.http.bodyBytes, JSON.stringify(PAGE_SUCCESS).length);
    assert.deepEqual([r.report.write.envelope.codeField, r.report.write.envelope.code, r.report.write.envelope.message], ['status_code', 0, 'success']);
    assert.equal(r.report.write.answerShape.matchesPageSuccess, true);
    assert.deepEqual([r.report.write.answerShape.flagTrue, r.report.write.answerShape.isAsync, r.report.write.answerShape.taskId, r.report.write.answerShape.acknowledgesPlan], [1, false, '0', true]);
});

test('with DY_REQUEST_LOG set the ledger holds one line per platform request — the write labelled "write", the token step "csrf-handshake" — a count that does not rest on the report', async () => {
    const scn = scenario();
    const ledger = path.join(scn.dir, 'ledger.jsonl');
    const r = await run(scn.argv(), scn, { env: { ...scn.env, DY_REQUEST_LOG: ledger } });
    assert.equal(r.code, 0, r.err);
    const lines = fs.readFileSync(ledger, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.deepEqual(lines.map((l) => [l.method, new URL(l.path).pathname, l.purpose, l.command, l.answered]), [
        ['GET', IDENTITY_PATH, 'identity-precheck', 'http-write-probe', true], ['GET', DETAIL_PATH, 'request', 'http-write-probe', true], ['HEAD', TOKEN_PATH, 'csrf-handshake', 'http-write-probe', true],
        ['POST', BUDGET_PATH, 'write', 'http-write-probe', true], ['GET', DETAIL_PATH, 'request', 'http-write-probe', true],
    ]);
    assert.equal(lines.filter((l) => l.purpose === 'write').length, 1, 'one write on the ledger');
    assert.ok(lines.every((l) => !l.path.includes('?')), 'no query (no account id) on the ledger');
});

test('the report lists what each plan read and the write were answered with — status and number of bytes — so an empty body is seen where it came back', async () => {
    const scn = scenario();
    const r = await run(scn.argv(), scn);
    assert.deepEqual(r.report.answers.map((a) => [a.request, a.status, a.bodyBytes > 0, a.redirect, a.incomplete]), [
        [`GET ${DETAIL_PATH}`, 200, true, false, false], [`POST ${BUDGET_PATH}`, 200, true, false, false], [`GET ${DETAIL_PATH}`, 200, true, false, false],
    ]);
    const empty = scenario({ state: { detail: 'empty', write: 'empty' } });
    const e = await run(empty.argv(), empty);
    assert.deepEqual(e.report.answers.map((a) => [a.request, a.status, a.bodyBytes]).filter(([, , bytes]) => bytes === 0), [[`GET ${DETAIL_PATH}`, 200, 0], [`POST ${BUDGET_PATH}`, 200, 0]], 'the detail and the write both answered without a byte');
    const none = scenario({ state: { identity: 'wall' } });
    const n = await run(none.argv(), none);
    assert.deepEqual(n.report.answers, [], 'nothing went through the sender yet');
});

test('the report states the options of the run', async () => {
    const scn = scenario();
    const r = await run(scn.argv(['--detail-only'], { settle: '1500' }), scn);
    assert.deepEqual(r.report.options, { settleMs: 1500, detailOnly: true });
    const plain = scenario();
    const p = await run(plain.argv(), plain);
    assert.deepEqual(p.report.options, { settleMs: 0, detailOnly: false });
});

test('the clock is the injected one: qc-date and the report\'s times come from it', async () => {
    const scn = scenario();
    const now = Date.now();
    const r = await run(scn.argv(), scn, { now: () => now });
    assert.equal(posts(scn.state)[0].headers['qc-date'], String(now));
    assert.equal(r.report.startedAt, new Date(now).toISOString());
    assert.equal(r.report.finishedAt, new Date(now).toISOString());
});

// ---- exactly one write, whatever the answer

const MODES = [
    // write mode, verdict, exit, effect, read after made, stop
    ['ok', 'ACCEPTED_AND_APPLIED', 0, 'applied', true, null],
    ['noresults', 'ACCEPTED_AND_APPLIED', 0, 'applied', true, null],
    ['ignored', 'ACCEPTED_NOT_APPLIED', 0, 'not-applied', true, null],
    ['lag', 'ACCEPTED_NOT_APPLIED', 0, 'not-applied', true, null],
    ['async', 'ACCEPTED_NOT_APPLIED', 0, 'not-applied', true, null],
    ['refuse', 'REFUSED', 0, 'not-applied', true, null],
    ['rowfalse', 'REFUSED', 0, 'not-applied', true, null],
    ['status403', 'REFUSED', 0, 'not-applied', true, null],
    ['empty', 'EMPTY_ANSWER', 0, 'not-applied', true, null],
    ['empty-applied', 'EMPTY_ANSWER', 0, 'applied', true, null],
    ['wall', 'WALL', 76, 'not-read', false, 'wall'],
    ['riskwords', 'WALL', 76, 'not-read', false, 'wall'],
    ['login', 'LOGIN', 77, 'not-read', false, 'login'],
    ['html', 'OUTCOME_UNKNOWN', 1, 'not-applied', true, null],
    ['status500', 'OUTCOME_UNKNOWN', 1, 'not-applied', true, null],
    ['lost', 'OUTCOME_UNKNOWN', 1, 'applied', true, null],
    ['timeout', 'OUTCOME_UNKNOWN', 1, 'not-applied', true, null],
    ['refused-connection', 'NOT_SENT', 1, 'not-read', false, null],
];

for (const [write, verdict, code, effect, readAfter, stop] of MODES) {
    test(`write answer "${write}": verdict ${verdict}, exit ${code}, ONE write request, never retried${readAfter ? ', one read after' : ', no read after'}`, async () => {
        const scn = scenario({ state: { write } });
        const r = await run(scn.argv(), scn);
        assert.equal(r.report.verdict, verdict, r.out);
        assert.equal(r.code, code, r.out);
        assert.equal(r.report.exitCode, code);
        assert.equal(r.report.effect, effect);
        assert.equal(r.report.stop, stop);
        assert.equal(posts(scn.state).length, 1, 'exactly one request to the budget endpoint, whatever the answer');
        const at = scn.state.seen.findIndex((c) => c.path === BUDGET_PATH);
        assert.equal(scn.state.seen.length - at - 1, readAfter ? 1 : 0, 'after the write: one read, or nothing at all');
        assert.equal(r.report.readAfter.performed, readAfter);
        assert.equal(r.report.businessWritesHandedOver, verdict === 'NOT_SENT' ? 0 : 1);
        assert.equal(r.report.write.handedToNetwork, verdict !== 'NOT_SENT');
        assert.ok(r.out.startsWith(`http-write-probe: ${verdict}`), 'the terminal says the verdict first');
        assert.ok(r.report.verdictExplanation.length > 20);
        assert.ok(r.report.proves.length >= 1);
        assert.equal(r.report.doesNotProve.length, 4);
        const mode = fs.statSync(scn.out).mode & 0o777;
        assert.equal(mode, 0o600, 'the report is private');
    });
}

test('ACCEPTED_AND_APPLIED: the platform\'s success, the plan reads the new budget, and the way back is a plan-budget command with --from and --to exchanged', async () => {
    const scn = scenario();
    const r = await run(scn.argv(), scn);
    assert.equal(r.report.readAfter.budgetYuan, '400');
    assert.equal(r.report.readAfter.source, 'detail');
    assert.equal(r.report.restore.needed, 'yes');
    assert.ok(r.report.restore.command.includes(`qianchuan plan-budget --id ${A} --from 400 --to 300 --execute`));
    assert.match(r.report.restore.command, /with-identity\.mjs --baseline <your baseline file>/);
    assert.equal(scn.state.plans[A].budget, UNITS_400);
    assert.match(r.out, /restore: yes/);
});

test('ACCEPTED_NOT_APPLIED: an accepted write that the one read after does not show is NOT called applied — it says to read the plan over the page, and the restore is unknown', async () => {
    for (const write of ['ignored', 'lag', 'async']) {
        const scn = scenario({ state: { write } });
        const r = await run(scn.argv(), scn);
        assert.equal(r.report.verdict, 'ACCEPTED_NOT_APPLIED', write);
        assert.match(r.report.verdictExplanation, /Read the plan over the page before concluding/);
        assert.equal(r.report.restore.needed, 'unknown');
        assert.ok(r.report.restore.why.includes(`qianchuan campaign-detail --id ${A}`));
        assert.equal(r.report.restore.command, null);
        assert.equal(r.report.readAfter.budgetYuan, '300');
    }
});

test('an async answer is accepted but is not the page\'s success shape (isAsync true); an answer without result rows is accepted without the shape either', async () => {
    const scn = scenario({ state: { write: 'async' } });
    const r = await run(scn.argv(), scn);
    assert.equal(r.report.write.answerShape.isAsync, true);
    assert.equal(r.report.write.answerShape.matchesPageSuccess, false);
    assert.equal(r.report.write.answerShape.taskId, TASK_ID);
    const none = scenario({ state: { write: 'noresults' } });
    const n = await run(none.argv(), none);
    assert.equal(n.report.verdict, 'ACCEPTED_AND_APPLIED');
    assert.equal(n.report.write.answerShape.resultsRows, null);
    assert.equal(n.report.write.answerShape.matchesPageSuccess, false);
});

test('an answer that names the plan by a number above 2^53 (JSON rounded it) is accepted but cannot be attributed: an anomaly of the answer, not a crash — and the read after still decides', async () => {
    const scn = scenario({ state: { write: 'bignum' } });
    const r = await run(scn.argv(), scn);
    assert.equal(r.code, 0, r.err);
    assert.equal(r.report.verdict, 'ACCEPTED_AND_APPLIED');
    assert.equal(r.report.write.answerShape.matchesPageSuccess, false);
    assert.equal(r.report.write.answerShape.acknowledgesPlan, false);
    assert.match(r.report.write.answerShape.anomalies[0], /cannot be attributed to the plan \(ID_PRECISION_LOST\)/);
    assert.equal(r.report.readAfter.performed, true);
});

test('the report names the header NAMES of the platform\'s answer too — which gateway answered is worth knowing, a value never is', async () => {
    const scn = scenario();
    const r = await run(scn.argv(), scn);
    assert.deepEqual(r.report.write.http.headerNames, ['content-type']);
    const empty = scenario({ state: { write: 'empty' } });
    const e = await run(empty.argv(), empty);
    assert.deepEqual(e.report.write.http.headerNames, ['content-type']);
});

test('REFUSED carries the platform\'s own words — a business code, a failed row, an error status — and says which; the read after shows the old budget', async () => {
    const business = await (async () => { const s = scenario({ state: { write: 'refuse' } }); return run(s.argv(), s); })();
    assert.equal(business.report.write.classification, 'REFUSED');
    assert.match(business.report.write.detail, /code 40001/);
    assert.match(business.report.write.detail, /预算调整幅度过小/);
    assert.match(business.report.verdictExplanation, /\(business-code\)/);
    assert.deepEqual([business.report.write.envelope.codeField, business.report.write.envelope.code, business.report.write.envelope.message], ['status_code', 40001, '预算调整幅度过小']);
    assert.equal(business.report.readAfter.budgetYuan, '300');
    const row = await (async () => { const s = scenario({ state: { write: 'rowfalse' } }); return run(s.argv(), s); })();
    assert.equal(row.report.write.detail, '预算调整幅度过小');
    assert.match(row.report.verdictExplanation, /\(result-row\)/);
    assert.equal(row.report.write.answerShape.flagFalse, 1);
    assert.equal(row.report.write.answerShape.matchesPageSuccess, false);
    const status = await (async () => { const s = scenario({ state: { write: 'status403' } }); return run(s.argv(), s); })();
    assert.match(status.report.write.detail, /HTTP 403/);
    assert.match(status.report.write.detail, /Forbidden/);
    assert.match(status.report.verdictExplanation, /\(http-status\)/);
    assert.equal(status.report.write.http.status, 403);
    assert.deepEqual([business.report.write.refusal, row.report.write.refusal, status.report.write.refusal], ['business-code', 'result-row', 'http-status'], 'the report says which kind of refusal it was');
});

test('a bare HTTP error status with no business code (a 403 from a gateway) is REFUSED, exit 0 — but it is NOT said to be the platform parsing and judging the request, and it does NOT show whether the page signature is the reason', async () => {
    const bare = scenario({ state: { write: 'status403' } });
    const b = await run(bare.argv(), bare);
    assert.equal(b.report.verdict, 'REFUSED');
    assert.equal(b.code, 0, 'the exit code is kept: the platform did give a clear answer');
    assert.match(b.report.verdictExplanation, /an HTTP error status/);
    assert.match(b.report.proves.join(' '), /an HTTP error status with no business code/);
    for (const text of [b.report.verdictExplanation, b.report.proves.join(' ')]) {
        assert.match(text, /refused at a gateway or by a server rule/);
        assert.match(text, /does NOT show whether the page signature is the reason/);
    }
    assert.doesNotMatch(b.report.proves.join(' '), /parsed and judged/, 'a bare status is not a judgement of the request');
    assert.match(b.report.proves.join(' '), /csrfHandshake/, 'and it points at the other evidence the report holds');
    // the other two kinds keep their claim: the business layer read the request and answered in its own words
    for (const write of ['refuse', 'rowfalse']) {
        const scn = scenario({ state: { write } });
        const r = await run(scn.argv(), scn);
        assert.equal(r.report.verdict, 'REFUSED', write);
        assert.match(r.report.proves.join(' '), /parsed and judged an unsigned budget write and said no in its own words/, write);
        assert.doesNotMatch(r.report.proves.join(' '), /does NOT show whether the page signature/, write);
    }
});

test('EMPTY_ANSWER is HTTP 200 and not one byte — the form in which the signature is enforced on other endpoints — and "effect" says whether the plan changed anyway', async () => {
    const scn = scenario({ state: { write: 'empty' } });
    const r = await run(scn.argv(), scn);
    assert.equal(r.report.verdict, 'EMPTY_ANSWER');
    assert.deepEqual([r.report.write.http.status, r.report.write.http.bodyBytes, r.report.write.envelope], [200, 0, null]);
    assert.match(r.report.verdictExplanation, /no byte of body/);
    assert.match(r.report.verdictExplanation, /Whether it was applied is in "effect"/);
    assert.equal(r.report.restore.needed, 'unknown');
    const applied = scenario({ state: { write: 'empty-applied' } });
    const a = await run(applied.argv(), applied);
    assert.equal(a.report.verdict, 'EMPTY_ANSWER');
    assert.equal(a.report.effect, 'applied');
    assert.match(a.report.verdictExplanation, /the write WAS applied/);
    assert.equal(a.report.restore.needed, 'yes');
    assert.ok(a.report.proves.some((p) => /it WAS applied/.test(p)));
});

test('a wall (429, or the platform\'s risk words) is WALL: exit 76, no read after, nothing more is sent; a login that is gone is LOGIN: exit 77', async () => {
    for (const [write, verdict, code] of [['wall', 'WALL', 76], ['riskwords', 'WALL', 76], ['login', 'LOGIN', 77]]) {
        const scn = scenario({ state: { write } });
        const r = await run(scn.argv(), scn);
        assert.equal(r.code, code, write);
        assert.equal(r.report.verdict, verdict);
        assert.equal(pathsOf(scn.state).at(-1), `POST ${BUDGET_PATH}`, `${write}: the POST was the last request of the run`);
        assert.match(r.out, new RegExp(`stop: ${r.report.stop}`));
        assert.equal(r.report.restore.needed, 'unknown', 'whether the platform processed it is not known');
        assert.match(r.report.restore.why, /read the plan over the page/);
    }
});

test('an answer that cannot be read is OUTCOME_UNKNOWN: an HTML page, a server error, a connection lost after the request left, a timeout — read the plan over the page', async () => {
    for (const write of ['html', 'status500', 'lost', 'timeout']) {
        const scn = scenario({ state: { write } });
        const r = await run(scn.argv(), scn);
        assert.equal(r.report.verdict, 'OUTCOME_UNKNOWN', write);
        assert.equal(r.code, 1);
        assert.equal(r.report.write.handedToNetwork, true);
        assert.equal(posts(scn.state).length, 1);
    }
    const lost = scenario({ state: { write: 'lost' } });
    const l = await run(lost.argv(), lost);
    assert.equal(l.report.effect, 'applied', 'the connection was lost but the plan reads the new budget');
    assert.match(l.report.verdictExplanation, /the write WAS applied/);
    assert.equal(l.report.restore.needed, 'yes');
});

test('a connection that could not be made is NOT_SENT — proven by the transport — and nothing is read afterwards', async () => {
    const scn = scenario({ state: { write: 'refused-connection' } });
    const r = await run(scn.argv(), scn);
    assert.equal(r.report.verdict, 'NOT_SENT');
    assert.equal(r.report.write.handedToNetwork, false);
    assert.equal(r.report.businessWritesHandedOver, 0);
    assert.equal(r.report.write.stage, 'transport');
    assert.equal(r.report.restore.needed, 'no');
    assert.equal(r.code, 1);
});

test('a transport that fails AFTER the platform answered the write (the answer is no Response): the request was handed to the network, so it is OUTCOME_UNKNOWN and counted — never NOT_SENT — and the read after still tells what happened', async () => {
    const scn = scenario();
    const inner = scn.platform;
    const fetch = async (url, init) => {
        const answer = await inner(url, init);
        return new URL(url).pathname === BUDGET_PATH ? { status: 200 } : answer;
    };
    const r = await run(scn.argv(), scn, { fetch });
    assert.equal(r.report.verdict, 'OUTCOME_UNKNOWN');
    assert.equal(r.code, 1);
    assert.equal(r.report.write.classification, 'UNKNOWN');
    assert.equal(r.report.write.handedToNetwork, true);
    assert.equal(r.report.businessWritesHandedOver, 1);
    assert.match(r.report.write.detail, /failed after the request was handed to the network/);
    assert.equal(posts(scn.state).length, 1);
    assert.equal(r.report.effect, 'applied', 'the plan reads the new budget although the answer was lost');
    assert.equal(r.report.restore.needed, 'yes');
});

// ---- the anti-forgery step

test('a wall at the anti-forgery step: the write itself was not sent (NOT_SENT, stage csrf-handshake), exit 76, and the POST never goes', async () => {
    const scn = scenario({ state: { token: 'wall' } });
    const r = await run(scn.argv(), scn);
    assert.equal(r.code, 76);
    assert.equal(r.report.verdict, 'NOT_SENT');
    assert.equal(r.report.write.stage, 'csrf-handshake');
    assert.equal(r.report.stop, 'wall');
    assert.deepEqual(writesOf(scn.state), []);
    assert.deepEqual(r.report.write.csrfHandshake, { performed: true, status: 429, tokenIssued: false });
    assert.equal(r.report.businessWritesHandedOver, 0);
});

test('a token request whose answer is lost: the write is NOT_SENT (exit 1), the POST never goes, and the token request is not retried', async () => {
    const scn = scenario({ state: { token: 'lost' } });
    const r = await run(scn.argv(), scn);
    assert.equal(r.code, 1);
    assert.equal(r.report.verdict, 'NOT_SENT');
    assert.equal(r.report.write.stage, 'csrf-handshake');
    assert.deepEqual(writesOf(scn.state), []);
    assert.equal(scn.state.seen.filter((c) => c.path === TOKEN_PATH).length, 1);
});

test('a site that issues no token: the POST goes without the token header, and the report says no token was issued', async () => {
    const scn = scenario({ state: { token: 'none' } });
    const r = await run(scn.argv(), scn);
    assert.equal(r.report.verdict, 'ACCEPTED_AND_APPLIED');
    assert.equal(Object.hasOwn(posts(scn.state)[0].headers, 'x-secsdk-csrf-token'), false);
    assert.deepEqual(r.report.write.csrfHandshake, { performed: true, status: 404, tokenIssued: false });
    assert.equal(r.report.write.headerNamesSent.includes('x-secsdk-csrf-token'), false);
    assert.ok(r.report.transportNotes.some((n) => /no anti-forgery token was issued \(HTTP 404\)/.test(n)));
});

test('a token step that answers 200 and issues no token (as 千川 did on 2026-09-29): the POST goes without the token header, and the report, the summary and the claim all say that no token was issued', async () => {
    const scn = scenario({ state: { token: 'noheader' } });
    const r = await run(scn.argv(), scn);
    assert.equal(r.report.verdict, 'ACCEPTED_AND_APPLIED');
    assert.equal(Object.hasOwn(posts(scn.state)[0].headers, 'x-secsdk-csrf-token'), false);
    assert.deepEqual(r.report.write.csrfHandshake, { performed: true, status: 200, tokenIssued: false });
    assert.equal(r.report.write.headerNamesSent.includes('x-secsdk-csrf-token'), false);
    assert.match(r.out, /anti-forgery step HTTP 200, no token/);
    assert.ok(r.report.transportNotes.some((n) => /no anti-forgery token was issued \(HTTP 200\)/.test(n)));
    assert.match(r.report.proves.join(' '), /and NO anti-forgery token \(the token step issued none\)/, 'what the success shows is stated for a write that carried no token');
    assert.doesNotMatch(r.report.proves.join(' '), /cookies of the session, the anti-forgery token and/);
});

test('a token step whose ERROR answer carries the token header all the same issues no token: the transport takes none from an error status, and neither does the report', async () => {
    const scn = scenario({ state: { token: 'header-on-error' } });
    const r = await run(scn.argv(), scn);
    assert.equal(r.report.verdict, 'ACCEPTED_AND_APPLIED');
    assert.equal(Object.hasOwn(posts(scn.state)[0].headers, 'x-secsdk-csrf-token'), false);
    assert.deepEqual(r.report.write.csrfHandshake, { performed: true, status: 404, tokenIssued: false });
    assert.match(r.out, /anti-forgery step HTTP 404, no token/);
});

test('a token that was issued is what the success claim says the write carried', async () => {
    const scn = scenario();
    const r = await run(scn.argv(), scn);
    assert.equal(r.report.write.csrfHandshake.tokenIssued, true);
    assert.match(r.report.proves.join(' '), /when it carries the cookies of the session, the anti-forgery token and qc-date \/ qc-key \/ qc-auth/);
    const stopped = scenario({ state: { token: 'wall' } });
    const s = await run(stopped.argv(), stopped);
    assert.equal(s.report.verdict, 'NOT_SENT');
    assert.doesNotMatch(s.report.proves.join(' '), /anti-forgery token/, 'a write that never left claims nothing about its token');
});

// ---- the read after

test('exactly one read after the write, from the same source, after the wait the command line asked for — and a wait of 0 does not sleep', async () => {
    const scn = scenario();
    const r = await run(scn.argv([], { settle: '1234' }), scn);
    assert.deepEqual(r.sleeps, [1234]);
    assert.deepEqual(r.sleepAt, [4], 'slept after the write (the fourth request), before the read');
    assert.equal(scn.state.seen.length, 5);
    const none = scenario();
    const z = await run(none.argv([], { settle: '0' }), none);
    assert.deepEqual(z.sleeps, []);
    const dflt = scenario();
    const d = await run(dflt.argv([], { settle: null }), dflt);
    assert.deepEqual(d.sleeps, [3000], 'the default wait is three seconds');
});

test('a wall or a login problem at the read after: the verdict stays what the write\'s answer was, nothing can be confirmed (OUTCOME_UNKNOWN), and the exit code is 76 / 77', async () => {
    for (const [afterWrite, code, stop] of [['wall', 76, 'wall'], ['login', 77, 'login']]) {
        const scn = scenario({ state: { afterWrite } });
        const r = await run(scn.argv(), scn);
        assert.equal(r.code, code, afterWrite);
        assert.equal(r.report.stop, stop);
        assert.equal(r.report.verdict, 'OUTCOME_UNKNOWN');
        assert.equal(r.report.write.classification, 'ACCEPTED', 'the write\'s own answer is kept');
        assert.equal(r.report.effect, 'not-read');
        assert.equal(posts(scn.state).length, 1);
        assert.equal(r.report.restore.needed, 'unknown');
    }
});

test('a read after that cannot be read (an empty detail, a detail without the plan) leaves an accepted write OUTCOME_UNKNOWN, exit 1', async () => {
    for (const afterWrite of ['broken', 'empty']) {
        const scn = scenario({ state: { afterWrite } });
        const r = await run(scn.argv(), scn);
        assert.equal(r.report.verdict, 'OUTCOME_UNKNOWN', afterWrite);
        assert.equal(r.code, 1);
        assert.ok(r.report.readAfter.error);
        assert.equal(r.report.stop, null);
    }
});

test('a read after that shows a third budget is not "applied" and not "not applied": OUTCOME_UNKNOWN with a restore from what the plan reads', async () => {
    const scn = scenario();
    const platform = scn.platform;
    const tamper = async (url, init) => {
        if (new URL(url).pathname === DETAIL_PATH && scn.state.written) scn.state.plans[A].budget = '45000000';
        return platform(url, init);
    };
    const r = await run(scn.argv(), scn, { fetch: tamper });
    assert.equal(r.report.effect, 'other');
    assert.equal(r.report.verdict, 'OUTCOME_UNKNOWN');
    assert.equal(r.report.restore.needed, 'yes');
    assert.match(r.report.restore.command, /--from <the budget the plan reads now> --to 300/);
    assert.equal(r.report.readAfter.budgetYuan, '450');
});

// ---- the plan read through the list: the same, with the list for the read after

test('through the list: the write and the verdicts are the same, the read after is the one list page', async () => {
    for (const [write, verdict, effect] of [['ok', 'ACCEPTED_AND_APPLIED', 'applied'], ['ignored', 'ACCEPTED_NOT_APPLIED', 'not-applied'], ['empty', 'EMPTY_ANSWER', 'not-applied']]) {
        const scn = scenario({ state: { detail: 'empty', write } });
        const r = await run(scn.argv(), scn);
        assert.equal(r.report.verdict, verdict, write);
        assert.equal(r.report.readAfter.source, 'list');
        assert.equal(r.report.effect, effect);
        assert.equal(posts(scn.state).filter((c) => c.path === BUDGET_PATH).length, 1);
        assert.equal(scn.state.seen.filter((c) => c.path === TOKEN_PATH).length, 1, 'one token request for the run');
    }
    const lost = scenario({ state: { detail: 'empty', afterWrite: 'broken' } });
    const l = await run(lost.argv(), lost);
    assert.equal(l.report.verdict, 'OUTCOME_UNKNOWN');
    assert.ok(l.report.readAfter.error);
});

// ---- nothing of the session reaches anything printed or written

const secrets = [COOKIE_CANARY, CSRFCOOKIE_CANARY, TOKEN_CANARY, SHOP, AAVID, USER];

test('no cookie, token or id of the session or the baseline file reaches stdout, stderr or the report — for every kind of answer', async () => {
    for (const write of [...MODES.map(([m]) => m), 'echo']) {
        const scn = scenario({ state: { write } });
        const r = await run(scn.argv(), scn);
        for (const secret of secrets) assert.ok(!r.everything.includes(secret), `${write}: ${secret.slice(0, 12)}… is not in the output`);
        assert.ok(r.report !== null, write);
    }
});

test('a platform that repeats the cookie, the token and the ids in its refusal is quoted with each of them removed — and a long number that is not the plan\'s id is masked', async () => {
    const scn = scenario({ state: { write: 'echo' } });
    const r = await run(scn.argv(), scn);
    assert.equal(r.report.verdict, 'REFUSED');
    const said = r.report.write.envelope.message;
    assert.ok(said.includes(`cookie=<redacted> token=<redacted> csrf=<redacted> shop=<redacted> aavid=<redacted> plan=${A} other=<digits>`));
    for (const secret of secrets) assert.ok(!r.everything.includes(secret), secret.slice(0, 12));
    assert.ok(r.everything.includes(A), 'the plan\'s own id is kept: it is what the report is about');
});

test('the platform\'s words are cut at 300 characters and carry no control character — a terminal is not handed escape sequences by a platform', async () => {
    const long = scenario({ state: { write: 'longwords' } });
    const l = await run(long.argv(), long);
    assert.equal(l.report.verdict, 'REFUSED');
    assert.match(l.report.write.envelope.message, /… \(\d+ more characters cut\)$/);
    assert.ok(l.report.write.envelope.message.length < 340);
    assert.ok(l.report.write.detail.length < 360);
    const ctrl = scenario({ state: { write: 'ctrlwords' } });
    const c = await run(ctrl.argv(), ctrl);
    assert.equal(c.report.write.envelope.message, '拒绝 [2J第一行 第二行 结束', 'control and format characters become one space');
    assert.doesNotMatch(c.out + c.err + c.reportText, /[\u0000-\u0008\u000b-\u001f\u202e]/);
});

test('the words of a failed result row are cleaned in the report as every other word of the platform is: a long number masked, control characters flattened, cut at 300 characters, a cookie removed', async () => {
    const scn = scenario({ state: { write: 'rowfalse-words' } });
    const r = await run(scn.argv(), scn);
    assert.equal(r.report.verdict, 'REFUSED');
    assert.equal(r.report.write.refusal, 'result-row');
    assert.equal(r.report.write.answerShape.flagFalse, 1);
    const [said] = r.report.write.answerShape.failureWords;
    assert.equal(r.report.write.answerShape.failureWords.length, 1);
    assert.ok(said.startsWith('不行 [2J 单号 <digits> <redacted> 很长的话'), said.slice(0, 60));
    assert.match(said, /… \(\d+ more characters cut\)$/);
    assert.ok(said.length < 340);
    assert.equal(r.report.write.detail, said, 'the detail and the shape say the same words');
    assert.doesNotMatch(r.reportText, /\\u001b|123456789012/);
    assert.ok(!r.everything.includes(COOKIE_CANARY));
});

// ---- a platform that quotes the request back, before the write

const lowerHeaders = (init) => Object.fromEntries(Object.entries(init.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
/** What a gateway that echoes the headers of the request in its error message would say. */
const quotedBack = (init) => `request had cookie: ${lowerHeaders(init).cookie ?? '-'} token: ${lowerHeaders(init)['x-secsdk-csrf-token'] ?? '-'}`;

const STAGES = [
    // [what is answered with the quote, which request, the fake platform's state, what the client had sent by then (the quote holds exactly that)]
    ['the identity read', (url) => new URL(url).pathname === IDENTITY_PATH, {}, [COOKIE_CANARY, CSRFCOOKIE_CANARY]],
    ['the plan read', (url) => new URL(url).pathname === DETAIL_PATH, {}, [COOKIE_CANARY, CSRFCOOKIE_CANARY]],
    ['the plan table\'s list read, the first POST (it carries the anti-forgery token)', (url) => new URL(url).pathname === LIST_PATH, { detail: 'empty' }, [COOKIE_CANARY, CSRFCOOKIE_CANARY, TOKEN_CANARY]],
    ['the plan read after the write (a GET: no token goes with it)', (url, state) => state.written && new URL(url).pathname === DETAIL_PATH, {}, [COOKIE_CANARY, CSRFCOOKIE_CANARY]],
    ['the list read after the write (a POST again)', (url, state) => state.written && new URL(url).pathname === LIST_PATH, { detail: 'empty' }, [COOKIE_CANARY, CSRFCOOKIE_CANARY, TOKEN_CANARY]],
];
for (const [label, when, state, held] of STAGES) {
    test(`a platform that quotes the cookies and the anti-forgery token it was sent in its answer to ${label}: none of them is printed or stored`, async () => {
        const scn = scenario({ state });
        const inner = scn.platform;
        const quotes = [];
        const fetch = async (url, init) => {
            if (!when(url, scn.state)) return inner(url, init);
            const message = quotedBack(init);
            quotes.push(message);
            return json({ status_code: 40001, message });
        };
        const r = await run(scn.argv(), scn, { fetch });
        assert.ok(quotes.length >= 1, 'the platform did quote');
        for (const secret of held) assert.ok(quotes.some((q) => q.includes(secret)), `the quote held ${secret.slice(0, 12)}… (the test is not vacuous)`);
        assert.ok(r.report !== null, 'the platform was asked, so there is a report');
        for (const secret of held) assert.ok(!r.everything.includes(secret), `${label}: ${secret.slice(0, 12)}… is in what was printed or stored`);
        if (!/after the write/.test(label)) assert.deepEqual(writesOf(scn.state), [], 'nothing was written');
    });
}

test('a stand-in transport whose requests do not pass the recorder: the cookies and the token it HOLDS are scrubbed from a platform\'s quote all the same (the second layer)', async () => {
    const scn = scenario({ session: false, state: { write: 'echo' } });
    const entry = { source: 'file', exportedAt: new Date().toISOString(), browser: null, userAgent: 'UA-TEST/1', context: { aavid: AAVID, gfversion: GFVERSION }, cookies: [siteCookie('sid', COOKIE_CANARY), siteCookie('csrftoken', CSRFCOOKIE_CANARY)] };
    const r = await run(scn.argv(), scn, {
        env: { DY_HTTP_MIN_INTERVAL_MS: '0' }, makeTransport: (site) => new HttpTransport({ site, entry, source: 'file', fetchImpl: scn.platform, minIntervalMs: 0 }),
    });
    assert.equal(r.report.verdict, 'REFUSED');
    assert.ok(r.report.write.envelope.message.includes('cookie=<redacted> token=<redacted> csrf=<redacted>'));
    for (const secret of [COOKIE_CANARY, CSRFCOOKIE_CANARY, TOKEN_CANARY, SHOP, AAVID]) assert.ok(!r.everything.includes(secret), secret.slice(0, 12));
});

test('text of the platform that the report copies as it is (a guard quotes the odd value it read) is still cleaned of every known secret at the end', async () => {
    const scn = scenario({ plans: { [A]: testPlan({ budget: `x${SHOP}` }) } });
    const r = await run(scn.argv(), scn);
    assert.equal(r.code, 2);
    const g = r.report.guards.find((x) => x.name === 'budget-is-from');
    assert.equal(g.ok, false);
    assert.ok(g.detail.includes('<redacted>'), g.detail);
    assert.match(r.out, /guard refused: budget-is-from — .*<redacted>/);
    assert.ok(!r.everything.includes(SHOP));
});

test('the failure messages of the identity step, the plan read and the guards hold no id either', async () => {
    for (const state of [{ identity: 'other-shop' }, { detail: 'error' }, { detail: 'status403' }, { identity: 'login' }]) {
        const scn = scenario({ state });
        const r = await run(scn.argv(), scn);
        for (const secret of secrets) assert.ok(!r.everything.includes(secret), `${JSON.stringify(state)}: ${secret.slice(0, 12)}`);
    }
});

// ---- the report file

test('the report is private (0600), outside every git working tree, never overwritten: a second run with the same --out is refused before anything is asked', async () => {
    const scn = scenario();
    const first = await run(scn.argv(), scn);
    assert.equal(first.code, 0);
    assert.equal(fs.statSync(scn.out).mode & 0o777, 0o600);
    assert.equal(Object.hasOwn(first.report, 'reportFile'), false, 'the report does not name itself');
    assert.deepEqual(Object.keys(first.report.session).sort(), ['ageMinutes', 'cookies', 'expired', 'exportedAt', 'origin', 'source'], 'the session is described by counts and times, never by a value or a path');
    const before = scn.state.seen.length;
    const second = await run(scn.argv(), scn);
    assert.equal(second.code, 2);
    assert.match(second.err, /already exists/);
    assert.equal(scn.state.seen.length, before, 'not one request more');
    assert.equal(fs.readFileSync(scn.out, 'utf8'), first.reportText, 'the first report is untouched');
});

test('the terminal gets a short summary: the verdict first, the write, the read after, the restore, the counts and the report path — no more than a dozen lines', async () => {
    const scn = scenario();
    const r = await run(scn.argv(), scn);
    const lines = r.out.trimEnd().split('\n');
    assert.ok(lines.length <= 12, `${lines.length} lines`);
    assert.match(lines[0], /^http-write-probe: ACCEPTED_AND_APPLIED$/);
    assert.ok(lines.some((l) => /business write requests handed to the network: 1; platform requests: 5/.test(l)));
    assert.equal(lines.at(-1), `  report: ${path.join(fs.realpathSync(path.dirname(scn.out)), 'report.json')}`);
});

test('a report that cannot be written (the destination appeared during the run) is printed on stdout instead of being lost — and the file that appeared is not overwritten', async () => {
    const scn = scenario();
    const platform = scn.platform;
    const racing = async (url, init) => {
        if (new URL(url).pathname === BUDGET_PATH) fs.writeFileSync(scn.out, 'raced', { mode: 0o600 });
        return platform(url, init);
    };
    const r = await run(scn.argv(), scn, { fetch: racing });
    assert.equal(r.code, 0, 'the verdict decides the exit code, not the report');
    assert.match(r.err, /the report could not be written/);
    assert.equal(fs.readFileSync(scn.out, 'utf8'), 'raced');
    assert.match(r.out, /"verdict": "ACCEPTED_AND_APPLIED"/);
    assert.match(r.out, /report: NOT WRITTEN/);
});

// ---- the interrupt line says what was in flight

test('an interrupt before the write was handed over says nothing was changed; during it, that it was IN FLIGHT and must not be repeated; after it, that it was answered — for each of the four signals — and the listeners are gone afterwards', async () => {
    const phases = [
        ['before', (url, state) => new URL(url).pathname === IDENTITY_PATH, /was handed to the network; nothing was changed/],
        ['in flight', (url) => new URL(url).pathname === BUDGET_PATH, /IN FLIGHT and may or may not have been applied.*Do NOT run it again.*campaign-detail --id \d{19}/s],
        ['after', (url, state) => state.written && new URL(url).pathname === DETAIL_PATH, /had already been sent and answered; the report was not written/],
    ];
    const SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGQUIT'];
    for (const signal of SIGNALS) {
        for (const [phase, when, pattern] of phases) {
            const name = `${signal} ${phase}`;
            const scn = scenario();
            const signals = new EventEmitter();
            const exits = [];
            const listening = [];
            const platform = scn.platform;
            let fired = false;
            const fetch = async (url, init) => {
                listening.push(SIGNALS.map((s) => signals.listenerCount(s)));
                if (!fired && when(url, scn.state)) { fired = true; signals.emit(signal); }
                return platform(url, init);
            };
            const r = await run(scn.argv(), scn, { signals, exit: (c) => exits.push(c), fetch });
            assert.deepEqual(exits, [130], name);
            assert.match(r.err, pattern, name);
            assert.ok(listening.every((n) => n.every((count) => count === 1)), `${name}: one listener for each of the four signals while the run is under way`);
            for (const s of SIGNALS) assert.equal(signals.listenerCount(s), 0, `${name}: ${s} is not listened to any more`);
            assert.doesNotMatch(r.err, new RegExp(`${SHOP}|${AAVID}`));
        }
    }
});

// ---- a stand-in transport, and what the source of the tool does not contain

test('a transport handed over by a test must still be the HTTP transport: one that is the page is refused after the identity read, with nothing written', async () => {
    const scn = scenario();
    const page = {
        kind: 'page', requests: 0, async evaluate() { return { aavid: AAVID, gfversion: GFVERSION }; }, close() {},
        async request() {
            this.requests += 1;
            return { sent: true, status: 200, text: JSON.stringify({ status_code: 0, data: { shopInfo: { shopId: SHOP }, accountInfo: { advId: AAVID }, userInfo: { userId: USER } } }), headerNames: [], contentType: 'application/json' };
        },
    };
    const r = await run(scn.argv(), scn, { makeTransport: () => page });
    assert.equal(r.code, 2);
    assert.equal(r.report.guards.find((g) => g.name === 'transport-is-http').ok, false);
    assert.match(r.out, /guard refused: transport-is-http/);
    assert.equal(page.requests, 1, 'only the identity precheck went through it');
    assert.equal(r.report.verdict, 'NOT_SENT');
});

test('a stand-in HTTP transport handed over by a test is used as it is (no session file needed)', async () => {
    const scn = scenario({ session: false });
    const entry = { source: 'file', exportedAt: new Date().toISOString(), browser: null, userAgent: 'UA-TEST/1', context: { aavid: AAVID, gfversion: GFVERSION }, cookies: [{ name: 'sid', value: COOKIE_CANARY, domain: 'jinritemai.com', path: '/', hostOnly: false, secure: true, httpOnly: true, sameSite: null, expires: null }] };
    const env = { DY_HTTP_MIN_INTERVAL_MS: '0' };
    const r = await run(scn.argv(), scn, {
        env, makeTransport: (site) => new HttpTransport({ site, entry, source: 'file', fetchImpl: scn.platform, minIntervalMs: 0 }),
    });
    assert.equal(r.code, 0, r.err);
    assert.equal(posts(scn.state).length, 1);
    assert.ok(!r.everything.includes(COOKIE_CANARY), 'the cookie of a stand-in transport is scrubbed as well');
    // its requests did not pass the recorder, so the report cannot say what the token step did — and the claim does not say that a token went with the write
    assert.deepEqual(r.report.write.csrfHandshake, { performed: false });
    assert.match(r.report.proves.join(' '), /the report says whether an anti-forgery token went with it/);
    assert.doesNotMatch(r.report.proves.join(' '), /cookies of the session, the anti-forgery token and|NO anti-forgery token/);
});

test('the tool never reaches for the page, the write base or the write transports: its source names none of them', () => {
    const source = fs.readFileSync(new URL('../tools/http-write-probe.mjs', import.meta.url), 'utf8');
    const code = source.split('\n').filter((l) => !l.trimStart().startsWith('//')).join('\n');
    for (const forbidden of [/PageTransport/, /\.\.\/src\/transport\.mjs/, /markWriteTransport/, /declareInvocation/, /\bsendWrite\b/, /\brunWritePlan\b/, /makeWriteTransport/, /write-command\.mjs/, /allowHttp/, /session-chrome/, /--session-from/]) {
        assert.doesNotMatch(code, forbidden, String(forbidden));
    }
    assert.match(code, /makeTransport\(SITES\.qianchuan/);
    assert.equal((code.match(/sender\.request\(request,/g) ?? []).length, 1, 'one place sends the write');
});

test('the budget in the plan\'s own units: 300 yuan is 30000000 and 400 yuan is 40000000 (1/100000 yuan)', () => {
    assert.equal(UNITS_300, '30000000');
    assert.equal(UNITS_400, '40000000');
    assert.equal(testPlan().budget, UNITS_300);
    assert.equal(LIST_PATH, '/ad/api/pmc/v1/uni-promotion/ad/list-required');
});

test('a request that is not the one plan-budget would send is refused before it goes: a clock that gives qc-date another form leaves nothing sent (exit 2), and the guard says why', async () => {
    const scn = scenario();
    const r = await run(scn.argv(), scn, { now: () => 1 });
    assert.equal(r.code, 2);
    assert.deepEqual(writesOf(scn.state), []);
    const g = r.report.guards.find((x) => x.name === 'request-equals-plan-budget');
    assert.equal(g.ok, false);
    assert.match(g.detail, /qc-date \/ qc-key are not in the page's form/);
    assert.equal(r.report.verdict, 'NOT_SENT');
    assert.equal(r.report.request.endpoint, `POST ${BUDGET_PATH}`);
    assert.equal(pathsOf(scn.state).at(-1), `GET ${DETAIL_PATH}`, 'the plan had been read, then nothing');
});

test('an unexpected failure of the tool itself says plainly that a write may or may not have been sent and what to do — and exits 1', async () => {
    const scn = scenario();
    const r = await run(scn.argv(), scn, { now: () => NaN });
    assert.equal(r.code, 1);
    assert.match(r.err, /unexpected failure \(RangeError\)/);
    assert.ok(r.err.includes(`campaign-detail --id ${A}`));
    assert.deepEqual(scn.state.seen, [], 'it failed before anything was asked');
});

test('the notes of the run — a session that is a day old — are on stderr and in the report, and describe the session by counts and times only', async () => {
    const scn = scenario({ session: { exportedAt: new Date(Date.now() - 30 * 3600e3).toISOString() } });
    const r = await run(scn.argv(), scn);
    assert.equal(r.code, 0, r.err);
    assert.match(r.err, /note: the qianchuan session was taken 30 hours ago/);
    assert.ok(r.report.notes.some((n) => /taken 30 hours ago/.test(n)));
    assert.equal(r.report.session.source, 'file');
    assert.equal(r.report.session.origin, 'chrome-cdp');
    assert.equal(r.report.session.cookies, 2);
    assert.ok(r.report.session.ageMinutes >= 1799);
    assert.doesNotMatch(r.reportText, /session\.json/, 'the path of the session file is not in the report');
});
