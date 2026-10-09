import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import {
    DOES_NOT_PROVE, REDACTION, answerShape, checkWriteRequest, decideVerdict, effectOf, exitCodeFor, judgeWrite, makeScrubber, provenBy, recordingFetch, restoreAdvice, secretsOf, summaryLines,
} from '../tools/http-write-probe.mjs';
import { BUDGET_PATH, buildPlanWrite, planWriteParts } from '../src/commands/qianchuan/plan-common.mjs';
import { budgetBody } from '../src/commands/qianchuan/plan-budget.mjs';
import { riskStop } from '../src/errors.mjs';
import { A, AAVID, GFVERSION, OTHER_AAVID, OTHER_PLAN, TASK_ID } from './http-write-probe-helpers.mjs';

// The pure parts of tools/http-write-probe.mjs, one at a time: the check of the request against what plan-budget sends, the reading of the write's answer, the verdict, the exit code, the scrubber, the recorder.

const account = { aavid: AAVID, gfversion: GFVERSION };
const NOW = 1789500000000;
const build = () => buildPlanWrite(planWriteParts(account, BUDGET_PATH, budgetBody([{ id: A, units: 40000000 }])), { now: NOW, key: 'abcd1234' });
const check = (request, over = {}) => checkWriteRequest(request, { planId: A, toUnits: 40000000, askedAavid: AAVID, ...over });
const mutate = (fn) => { const r = build(); fn(r); return r; };
const resign = (r) => {
    const h = Object.fromEntries(r.headers);
    const text = [h['qc-key'], [r.body, r.method, new URL(r.url).pathname, h['qc-date']].join('M#N'), h['qc-key']].join('X&Y').toUpperCase();
    r.headers = r.headers.map(([k, v]) => [k, k === 'qc-auth' ? crypto.createHash('md5').update(text).digest('hex') : v]);
};
const problems = (request, over) => (check(request, over) ?? []).join(' | ');

// ---- the request is the one plan-budget sends

test('checkWriteRequest: the request the same functions build is plan-budget\'s — nothing to report', () => {
    assert.equal(check(build()), null);
});

test('checkWriteRequest: the method, the origin and the path are the budget endpoint of the plan table', () => {
    assert.match(problems(mutate((r) => { r.method = 'GET'; })), /method is not POST/);
    assert.match(problems(mutate((r) => { r.url = r.url.replace('https://qianchuan.jinritemai.com', 'https://compass.jinritemai.com'); })), /does not go to the 千川 origin/);
    assert.match(problems(mutate((r) => { r.url = r.url.replace('batch_update_budget', 'batch_update_operation'); })), /path is not the budget endpoint/);
    assert.match(problems({ ...build(), url: 'not a url' }), /no usable URL/);
});

test('checkWriteRequest: the query carries the account the identity check was made for and the front-end version, and nothing else — no a_bogus, no token', () => {
    assert.match(problems(build(), { askedAavid: OTHER_AAVID }), /does not carry the account the identity check was made for/);
    assert.match(problems(build(), { askedAavid: OTHER_AAVID }), /names an advertiser account other than the one checked/);
    assert.match(problems(build(), { askedAavid: undefined }), /does not carry the account/);
    assert.match(problems(mutate((r) => { r.url = r.url.replace(/&gfversion=[^&]*/, ''); })), /carries no gfversion/);
    assert.match(problems(mutate((r) => { r.url += '&a_bogus=x'; })), /something but aavid and gfversion/);
    assert.match(problems(mutate((r) => { r.url += '&msToken=x'; })), /something but aavid and gfversion/);
});

test('checkWriteRequest: the body names exactly this plan with exactly the requested budget, in the page\'s key order, ForceAsync false', () => {
    const body = () => JSON.parse(build().body);
    const withBody = (edit) => mutate((r) => { const b = body(); edit(b); r.body = JSON.stringify(b); resign(r); });
    assert.equal(check(withBody(() => {})), null, 'the helper itself changes nothing');
    assert.match(problems(withBody((b) => { b.UpdateBudgetInfos[0].ID = '7'; })), /exactly this plan/);
    assert.match(problems(withBody((b) => { b.AdsData[0].AdId = '7'; })), /exactly this plan/);
    assert.match(problems(withBody((b) => { b.UpdateBudgetInfos[0].Value = 40000001; })), /exactly this plan/);
    assert.match(problems(withBody((b) => { b.AdsData[0].AdBudget = 1; })), /exactly this plan/);
    assert.match(problems(withBody((b) => { b.UpdateBudgetInfos[0].DeliveryExtra = {}; })), /exactly this plan/);
    assert.match(problems(withBody((b) => { b.UpdateBudgetInfos.push(b.UpdateBudgetInfos[0]); })), /exactly this plan/);
    assert.match(problems(withBody((b) => { b.AdsData = []; })), /exactly this plan/);
    assert.match(problems(withBody((b) => { b.ForceAsync = true; })), /ForceAsync is not false/);
    assert.match(problems(withBody((b) => { b.extra = 1; })), /keys of the page's request/);
    assert.match(problems(mutate((r) => { const b = body(); r.body = JSON.stringify({ AdsData: b.AdsData, UpdateBudgetInfos: b.UpdateBudgetInfos, ForceAsync: false }); resign(r); })), /keys of the page's request/);
    assert.match(problems(mutate((r) => { r.body = 'not json'; })), /body is not JSON/);
    assert.match(problems(build(), { toUnits: 40000001 }), /exactly this plan/);
    assert.match(problems(build(), { planId: OTHER_PLAN }), /exactly this plan/);
});

test('checkWriteRequest: the four headers of plan-budget\'s request in their order, the content type the axios default, and qc-auth the digest of the body text and the path that will be sent', () => {
    assert.match(problems(mutate((r) => { r.headers.push(['X-CSRFToken', 'x']); })), /four of plan-budget's request/);
    assert.match(problems(mutate((r) => { r.headers = r.headers.filter(([k]) => k !== 'qc-auth'); })), /four of plan-budget's request/);
    assert.match(problems(mutate((r) => { r.headers = [...r.headers].reverse(); })), /four of plan-budget's request/);
    assert.match(problems(mutate((r) => { r.headers[0] = ['Content-Type', 'application/json;charset=UTF-8']; })), /content type is not application\/json/);
    assert.match(problems(mutate((r) => { r.headers = r.headers.map(([k, v]) => (k === 'qc-auth' ? [k, '0'.repeat(32)] : [k, v])); })), /qc-auth does not sign/);
    assert.match(problems(mutate((r) => { r.body = `${r.body} `; })), /qc-auth does not sign/);
    assert.match(problems(mutate((r) => { r.headers = r.headers.map(([k, v]) => (k === 'qc-date' ? [k, '178950000000'] : [k, v])); })), /qc-date \/ qc-key are not in the page's form/);
    assert.match(problems(mutate((r) => { r.headers = r.headers.map(([k, v]) => (k === 'qc-key' ? [k, 'ABCD1234'] : [k, v])); })), /qc-date \/ qc-key are not in the page's form/);
    assert.equal(check(mutate((r) => { r.headers = r.headers.map(([k, v]) => (k === 'qc-date' ? [k, String(NOW + 1)] : [k, v])); resign(r); })), null, 'a signature made over another date is fine when it signs what is sent');
});

// ---- the answer of the write

const words = (t) => `W(${t})`;
const judge = (result, extra = {}) => judgeWrite({ result, thrown: null, handedToFetch: true, ...extra }, { planId: A, requestUrl: `https://qianchuan.jinritemai.com${BUDGET_PATH}?aavid=1`, words });
const answer = (body, status = 200, extra = {}) => ({ sent: true, status, contentType: 'application/json', text: typeof body === 'string' ? body : JSON.stringify(body), headerNames: ['content-type'], redirect: null, ...extra });
const OK = { status_code: 0, message: 'success', data: { results: [{ flag: true, object: { objectId: A } }], isAsync: false, taskId: '0' } };

test('judgeWrite: a request that never left — the anti-forgery step stopped it, the transport said so, a connection that was not made — is NOT_SENT, with its stage and the stop it met', () => {
    const stage = judge({ sent: false, stage: 'csrf-handshake', handshake: { sent: true, status: 429, headerNames: [], redirect: null }, error: 'x' });
    assert.deepEqual([stage.kind, stage.stage, stage.stop], ['NOT_SENT', 'csrf-handshake', 'wall']);
    assert.match(stage.detail, /^W\(/);
    const plain = judge({ sent: false, error: 'ECONNREFUSED: the connection could not be made' });
    assert.deepEqual([plain.kind, plain.stage, plain.stop], ['NOT_SENT', 'transport', null]);
    const lost = judge({ sent: false, stage: 'csrf-handshake', handshake: { sent: true, networkError: true, networkFailure: { errorText: 'ECONNRESET' } }, error: 'x' });
    assert.deepEqual([lost.kind, lost.stage, lost.stop], ['NOT_SENT', 'csrf-handshake', null]);
});

test('judgeWrite: when the transport threw, the request is NOT_SENT only if it was never handed to the network; a wall or a login thrown is the stop', () => {
    const before = judgeWrite({ result: null, thrown: new Error('no cookies'), handedToFetch: false }, { planId: A, requestUrl: 'x', words });
    assert.deepEqual([before.kind, before.stage, before.stop], ['NOT_SENT', 'transport', null]);
    const after = judgeWrite({ result: null, thrown: new Error('boom'), handedToFetch: true }, { planId: A, requestUrl: 'x', words });
    assert.equal(after.kind, 'UNKNOWN');
    assert.match(after.detail, /may have been applied/);
    const wall = judgeWrite({ result: null, thrown: riskStop('wall'), handedToFetch: true }, { planId: A, requestUrl: 'x', words });
    assert.deepEqual([wall.kind, wall.stop], ['UNKNOWN', 'wall']);
    const none = judgeWrite({ result: undefined, thrown: null, handedToFetch: false }, { planId: A, requestUrl: 'x', words });
    assert.equal(none.kind, 'NOT_SENT');
    assert.match(none.detail, /returned no result/);
});

test('judgeWrite: a wall and a login that is gone stop the run; the words are the platform\'s, through `words`', () => {
    assert.equal(judge(answer('{}', 429)).kind, 'WALL');
    assert.equal(judge(answer('{}', 429)).stop, 'wall');
    assert.equal(judge(answer({ status_code: 11001, message: '当前环境存在风险，请稍后重试' })).kind, 'WALL');
    const login = judge(answer({ status_code: 40101, message: '登录信息已失效，请重新登录' }));
    assert.deepEqual([login.kind, login.stop], ['LOGIN', 'login']);
    assert.match(login.detail, /^W\(/);
    assert.equal(judge(answer('', 200, { headerNames: ['x-vc-bdturing-parameters'] })).kind, 'WALL', 'the platform\'s verification header is a wall whatever the body');
});

test('judgeWrite: HTTP 2xx and not one byte is EMPTY_ANSWER; a redirect, a cut body or a body of a single space is not', () => {
    for (const status of [200, 201, 204]) assert.equal(judge(answer('', status)).kind, 'EMPTY_ANSWER', String(status));
    assert.deepEqual(judge(answer('', 200)).http, { status: 200, contentType: 'application/json', bodyBytes: 0, headerNames: ['content-type'] });
    assert.equal(judge(answer('', 200)).envelope, null);
    assert.equal(judge(answer(' ', 200)).kind, 'UNKNOWN');
    assert.equal(judge(answer('', 302, { redirect: { status: 302, to: 'https://qianchuan.jinritemai.com/x', location: 'https://qianchuan.jinritemai.com/x' } })).kind, 'UNKNOWN');
    assert.equal(judge({ sent: true, status: 200, incomplete: { reason: 'connection-lost', bytesRead: 0 }, headerNames: [], redirect: null }).kind, 'UNKNOWN');
    assert.equal(judge(answer('', 500)).kind, 'UNKNOWN');
    assert.equal(judge(answer('', 403)).kind, 'REFUSED', 'an error status with nothing in it is a refusal at the gateway, not an empty answer');
});

test('judgeWrite: a business code that is not success, a failed result row and an error status are REFUSED, each with its words and its kind', () => {
    const code = judge(answer({ status_code: 40001, message: '预算调整幅度过小' }));
    assert.deepEqual([code.kind, code.refusal], ['REFUSED', 'business-code']);
    assert.match(code.detail, /code 40001/);
    assert.match(code.detail, /预算调整幅度过小/);
    assert.deepEqual([code.envelope.codeField, code.envelope.code, code.envelope.parsedAsJson], ['status_code', 40001, true]);
    const row = judge(answer({ status_code: 0, message: 'success', data: { results: [{ flag: false, object: { objectId: A }, error: { errorMessage: '计划状态不允许操作' } }] } }));
    assert.deepEqual([row.kind, row.refusal, row.detail], ['REFUSED', 'result-row', 'W(计划状态不允许操作)']);
    assert.deepEqual(row.shape.failureWords, ['W(计划状态不允许操作)'], 'the words kept in the shape are the cleaned ones, not the platform\'s raw text');
    const silent = judge(answer({ status_code: 0, message: 'success', data: { results: [{ flag: false, object: { objectId: A } }] } }));
    assert.equal(silent.detail, 'the platform marked the plan as failed without a word');
    const status = judge(answer('Forbidden', 403, { contentType: 'text/plain' }));
    assert.deepEqual([status.kind, status.refusal], ['REFUSED', 'http-status']);
    assert.equal(status.detail, 'W(HTTP 403 — "Forbidden" with no business code in the answer)');
    assert.equal(judge(answer('<html>x</html>', 403)).detail, 'W(HTTP 403 with no business code in the answer)', 'markup is not quoted');
    assert.equal(judge(answer('x'.repeat(121), 400)).detail, 'W(HTTP 400 with no business code in the answer)', 'a long body is not quoted');
    assert.equal(judge(answer('x'.repeat(120), 400)).detail.includes('xxxx'), true, 'one of 120 characters is');
});

test('judgeWrite: a server error, an HTML page and a connection that was lost are UNKNOWN — the request may have been applied', () => {
    assert.equal(judge(answer({ status_code: 50001, message: '系统繁忙' }, 500)).kind, 'UNKNOWN');
    assert.equal(judge(answer('<html>blocked</html>', 200, { contentType: 'text/html' })).kind, 'UNKNOWN');
    assert.equal(judge({ sent: true, networkError: true, networkFailure: { errorText: 'ECONNRESET' }, headerNames: [] }).kind, 'UNKNOWN');
    assert.equal(judge({ sent: true, timedOut: true, headerNames: [] }).kind, 'UNKNOWN');
    assert.equal(judge(answer({ foo: 1 })).kind, 'UNKNOWN', 'JSON without a business code is neither a success nor a refusal');
});

test('judgeWrite: a business success is ACCEPTED, with the shape of the page\'s success or without it', () => {
    const ok = judge(answer(OK));
    assert.equal(ok.kind, 'ACCEPTED');
    assert.equal(ok.shape.matchesPageSuccess, true);
    assert.equal(ok.http.bodyBytes, JSON.stringify(OK).length);
    assert.equal(ok.envelope.message, 'W(success)');
    const bare = judge(answer({ status_code: 0, message: 'success', data: {} }));
    assert.equal(bare.kind, 'ACCEPTED');
    assert.equal(bare.shape.matchesPageSuccess, false);
});

test('answerShape: the page\'s success is one row with flag true for THIS plan, isAsync not true, and nothing the answer cannot account for', () => {
    const shape = (data) => answerShape({ status_code: 0, data }, A);
    assert.equal(shape(OK.data).matchesPageSuccess, true);
    assert.equal(shape({ results: [{ flag: true, object: { objectId: A } }] }).matchesPageSuccess, true, 'no isAsync at all');
    assert.equal(shape({ results: [{ flag: true, object: { objectId: A } }], isAsync: true }).matchesPageSuccess, false);
    assert.equal(shape({ results: [{ flag: true, object: { objectId: '7' } }] }).matchesPageSuccess, false, 'another plan\'s success is not this plan\'s');
    assert.equal(shape({ results: [{ flag: true, object: { objectId: '7' } }] }).acknowledgesPlan, false);
    assert.equal(shape({ results: [{ flag: true }] }).matchesPageSuccess, true, 'a sole row without an id can only be about the sole plan');
    assert.equal(shape({ results: [] }).matchesPageSuccess, false);
    assert.equal(shape({ results: {} }).resultsRows, null);
    assert.equal(shape({ results: [{ flag: true, object: { objectId: A } }, { flag: true, object: { objectId: A } }] }).matchesPageSuccess, false, 'two rows for one plan are an anomaly');
    assert.equal(shape({ results: [{ flag: 'yes', object: { objectId: A } }] }).flagOther, 1);
    assert.equal(shape({ results: [{ flag: 'yes', object: { objectId: A } }] }).matchesPageSuccess, false);
    assert.equal(shape({ results: [{ flag: true, object: { objectId: A }, error: { errorMessage: 'x' } }] }).matchesPageSuccess, false, 'a success row that also carries an error');
    const failed = shape({ results: [{ flag: false, object: { objectId: A }, error: { errorMessage: '不行' } }] });
    assert.deepEqual([failed.flagFalse, failed.failureWords, failed.matchesPageSuccess], [1, ['不行'], false]);
    assert.deepEqual(shape({ isAsync: true, taskId: TASK_ID }).taskId, TASK_ID);
    assert.equal(shape({ taskId: 5 }).taskId, '5');
    assert.equal(shape({ taskId: 'abc' }).taskId, null);
    assert.equal(shape({ isAsync: 'yes' }).isAsync, null);
    assert.equal(answerShape(null, A).resultsRows, null);
    assert.equal(judge(answer({ status_code: 0, data: { results: [] } }, 200, { headerNames: ['X-Tt-Logid', 'Content-Type'] })).http.headerNames.join(), 'content-type,x-tt-logid', 'header names, lower-cased and sorted');
    assert.equal(answerShape({ data: [] }, A).flagTrue, 0);
});

// ---- the verdict and the way out

test('effectOf: what the read after showed — the requested budget, the old one, a third, or nothing', () => {
    const opts = { fromUnits: 30000000, toUnits: 40000000 };
    assert.equal(effectOf({ performed: true, units: '40000000' }, opts), 'applied');
    assert.equal(effectOf({ performed: true, units: '30000000' }, opts), 'not-applied');
    assert.equal(effectOf({ performed: true, units: '45000000' }, opts), 'other');
    assert.equal(effectOf({ performed: true, units: '0040000000' }, opts), 'applied');
    for (const none of [{ performed: false }, { performed: true }, { performed: true, units: null }, null, undefined]) assert.equal(effectOf(none, opts), 'not-read');
});

test('decideVerdict: one verdict per kind of answer; an accepted write needs the read after to be called applied or not applied', () => {
    const v = (kind, effect, extra = {}) => decideVerdict({ kind, detail: 'D', stage: 'S', refusal: 'business-code', ...extra }, effect).verdict;
    assert.equal(v('ACCEPTED', 'applied'), 'ACCEPTED_AND_APPLIED');
    assert.equal(v('ACCEPTED', 'not-applied'), 'ACCEPTED_NOT_APPLIED');
    assert.equal(v('ACCEPTED', 'other'), 'OUTCOME_UNKNOWN');
    assert.equal(v('ACCEPTED', 'not-read'), 'OUTCOME_UNKNOWN');
    for (const effect of ['applied', 'not-applied', 'other', 'not-read']) {
        assert.equal(v('EMPTY_ANSWER', effect), 'EMPTY_ANSWER');
        assert.equal(v('REFUSED', effect), 'REFUSED');
        assert.equal(v('WALL', effect), 'WALL');
        assert.equal(v('LOGIN', effect), 'LOGIN');
        assert.equal(v('NOT_SENT', effect), 'NOT_SENT');
        assert.equal(v('UNKNOWN', effect), 'OUTCOME_UNKNOWN');
        assert.equal(v('anything-else', effect), 'OUTCOME_UNKNOWN');
    }
    const said = (kind, effect) => decideVerdict({ kind, detail: 'D', stage: 'S', refusal: 'result-row' }, effect).explanation;
    assert.match(said('NOT_SENT', 'not-read'), /never left \(S\): D/);
    assert.match(said('REFUSED', 'not-applied'), /refused \(result-row\): D/);
    const bare = (effect) => decideVerdict({ kind: 'REFUSED', detail: 'D', refusal: 'http-status' }, effect).explanation;
    assert.match(bare('not-applied'), /an HTTP error status and refused at a gateway or by a server rule \(http-status\): D\./);
    assert.match(bare('not-applied'), /does NOT show whether the page signature is the reason/);
    assert.match(bare('applied'), /the write WAS applied/);
    assert.doesNotMatch(said('REFUSED', 'not-applied'), /gateway/, 'a refusal in the platform\'s own words is not called a gateway\'s');
    assert.match(said('REFUSED', 'applied'), /the write WAS applied/);
    assert.doesNotMatch(said('REFUSED', 'not-applied'), /WAS applied/);
    assert.match(said('WALL', 'not-read'), /Nothing was retried and nothing more was sent/);
    assert.match(said('LOGIN', 'not-read'), /login is gone/);
    assert.match(said('EMPTY_ANSWER', 'not-applied'), /Whether it was applied is in "effect"/);
    assert.doesNotMatch(said('EMPTY_ANSWER', 'applied'), /Whether it was applied is in "effect"/);
    assert.match(said('ACCEPTED', 'other'), /neither the old nor the requested/);
    assert.match(said('ACCEPTED', 'not-read'), /could not be made/);
    assert.match(said('UNKNOWN', 'applied'), /WAS applied/);
    assert.equal(decideVerdict({ kind: 'NOT_SENT', detail: 'D' }, 'not-read').explanation, 'the write never left (a guard): D');
});

test('exitCodeFor: a stop decides first (76 over 77), then a refusal\'s own code (2, 79, 1), then the verdict', () => {
    assert.equal(exitCodeFor({ verdict: 'ACCEPTED_AND_APPLIED', stop: 'wall', errorExit: null }), 76);
    assert.equal(exitCodeFor({ verdict: 'ACCEPTED_AND_APPLIED', stop: 'login', errorExit: null }), 77);
    assert.equal(exitCodeFor({ verdict: 'NOT_SENT', stop: 'wall', errorExit: 2 }), 76);
    assert.equal(exitCodeFor({ verdict: 'NOT_SENT', stop: null, errorExit: 79 }), 79);
    assert.equal(exitCodeFor({ verdict: 'NOT_SENT', stop: null, errorExit: 2 }), 2);
    assert.equal(exitCodeFor({ verdict: 'NOT_SENT', stop: null, errorExit: 1 }), 1);
    assert.equal(exitCodeFor({ verdict: 'NOT_SENT', stop: null, errorExit: null }), 1);
    for (const verdict of ['ACCEPTED_AND_APPLIED', 'ACCEPTED_NOT_APPLIED', 'REFUSED', 'EMPTY_ANSWER']) assert.equal(exitCodeFor({ verdict, stop: null, errorExit: null }), 0, verdict);
    assert.equal(exitCodeFor({ verdict: 'WALL', stop: null, errorExit: null }), 76);
    assert.equal(exitCodeFor({ verdict: 'LOGIN', stop: null, errorExit: null }), 77);
    assert.equal(exitCodeFor({ verdict: 'OUTCOME_UNKNOWN', stop: null, errorExit: null }), 1);
});

test('provenBy and DOES_NOT_PROVE: a verdict says what one probe shows; a write that was applied despite its answer says so whatever the verdict was', () => {
    assert.match(provenBy('ACCEPTED_AND_APPLIED', 'applied')[0], /accepted AND applied by 千川 without a_bogus/);
    assert.equal(provenBy('ACCEPTED_AND_APPLIED', 'applied').length, 1);
    assert.match(provenBy('EMPTY_ANSWER', 'not-applied')[0], /empty 2xx/);
    assert.equal(provenBy('EMPTY_ANSWER', 'not-applied').length, 1);
    assert.equal(provenBy('EMPTY_ANSWER', 'applied').length, 2);
    assert.match(provenBy('EMPTY_ANSWER', 'applied')[1], /it WAS applied/);
    assert.match(provenBy('REFUSED', 'not-applied')[0], /said no in its own words/);
    for (const refusal of ['business-code', 'result-row', undefined]) assert.match(provenBy('REFUSED', 'not-applied', { refusal })[0], /parsed and judged an unsigned budget write and said no in its own words/, String(refusal));
    const bare = provenBy('REFUSED', 'not-applied', { refusal: 'http-status' });
    assert.equal(bare.length, 1);
    assert.match(bare[0], /an HTTP error status with no business code: the unsigned budget write was refused at a gateway or by a server rule/);
    assert.match(bare[0], /does NOT show whether the page signature is the reason/);
    assert.match(bare[0], /csrfHandshake/);
    assert.doesNotMatch(bare[0], /parsed and judged/);
    assert.equal(provenBy('REFUSED', 'applied', { refusal: 'http-status' }).length, 2, 'and a write that was applied says so');
    const carried = (tokenIssued) => provenBy('ACCEPTED_AND_APPLIED', 'applied', { tokenIssued })[0];
    assert.match(carried(true), /when it carries the cookies of the session, the anti-forgery token and qc-date \/ qc-key \/ qc-auth$/);
    assert.match(carried(false), /when it carries the cookies of the session and qc-date \/ qc-key \/ qc-auth, and NO anti-forgery token \(the token step issued none\)$/);
    assert.match(carried(null), /when it carries the cookies of the session and qc-date \/ qc-key \/ qc-auth \(the report says whether an anti-forgery token went with it\)$/);
    assert.match(carried(undefined), /the report says whether an anti-forgery token went with it/);
    assert.match(provenBy('NOT_SENT', 'not-read')[0], /never left/);
    assert.deepEqual(provenBy('nothing', 'not-read'), []);
    assert.equal(DOES_NOT_PROVE.length, 4);
    assert.ok(DOES_NOT_PROVE.some((x) => /one endpoint, one account, one moment/.test(x)));
});

test('restoreAdvice: back with the same command the other way round when the plan changed; "unknown" with a page read when it cannot be told; never a command that would be a guess', () => {
    const base = { planId: A, fromText: '300', toText: '400', source: 'detail' };
    const applied = restoreAdvice({ ...base, effect: 'applied' });
    assert.equal(applied.needed, 'yes');
    assert.match(applied.command, new RegExp(`qianchuan plan-budget --id ${A} --from 400 --to 300 --execute`));
    const other = restoreAdvice({ ...base, effect: 'other' });
    assert.equal(other.needed, 'yes');
    assert.match(other.command, /--from <the budget the plan reads now> --to 300/);
    for (const effect of ['not-applied', 'not-read']) {
        const r = restoreAdvice({ ...base, effect });
        assert.equal(r.needed, 'unknown', effect);
        assert.equal(r.command, null);
        assert.match(r.why, new RegExp(`campaign-detail --id ${A}`));
    }
    assert.match(restoreAdvice({ ...base, effect: 'not-applied' }).why, /\(detail\) still shows the old budget/);
});

test('summaryLines: the verdict, the write, the envelope, the read after, the refusals, the restore, the counts, the report — in that order, nothing else', () => {
    const report = {
        verdict: 'REFUSED', stop: null, verdictExplanation: 'EXPLAIN', businessWritesHandedOver: 1, platformRequests: [{}, {}, {}],
        write: { handedToNetwork: true, http: { status: 200, contentType: 'application/json', bodyBytes: 45 }, csrfHandshake: { performed: true, status: 200, tokenIssued: true }, envelope: { codeField: 'status_code', code: 40001, message: 'WORDS' } },
        readAfter: { performed: true, source: 'detail', effect: 'not-applied' }, refusals: [], error: null, restore: { needed: 'unknown', why: 'WHY' }, reportFile: '/x/r.json', reportNote: null,
    };
    assert.deepEqual(summaryLines(report), [
        'http-write-probe: REFUSED', '  EXPLAIN', '  the write: handed to the network; HTTP 200, application/json, 45 bytes; anti-forgery step HTTP 200, token issued',
        '  the platform\'s envelope: status_code 40001 — WORDS', '  the read after (detail): not-applied', '  restore: unknown — WHY',
        '  business write requests handed to the network: 1; platform requests: 3', '  report: /x/r.json',
    ]);
    const stopped = summaryLines({ ...report, verdict: 'NOT_SENT', stop: 'wall', write: null, readAfter: { performed: false }, refusals: [{ name: 'g', detail: 'd' }], restore: { needed: 'no' }, reportFile: null, reportNote: 'report: none' });
    assert.equal(stopped[0], 'http-write-probe: NOT_SENT (stop: wall)');
    assert.ok(stopped.includes('  guard refused: g — d'));
    assert.ok(stopped.includes('  restore: not needed'));
    assert.equal(stopped.at(-1), '  report: none');
    const failed = summaryLines({ ...report, write: null, readAfter: { performed: false }, error: { stage: 'plan-read', code: 'X', message: 'M' }, reportFile: null, reportNote: null });
    assert.ok(failed.includes('  stopped at plan-read: X — M'));
    assert.equal(failed.at(-1), '  report: NOT WRITTEN');
});

// ---- the scrubber and the recorder

test('makeScrubber: every occurrence of a known secret goes, the longest first, in text and in every string and key of a tree; short values and non-strings are left alone', () => {
    const scrub = makeScrubber(['ABCDEF123456', 'ABCDEF', 123456789, null, 'short']);
    assert.equal(REDACTION, '<redacted>');
    assert.equal(scrub('x ABCDEF123456 y ABCDEF z'), `x ${REDACTION} y ${REDACTION} z`, 'the longer secret is replaced as a whole, not left as a tail of the shorter');
    assert.equal(scrub('short and 123456789'), 'short and 123456789', '5 characters and a number are not secrets');
    scrub.add('LATER-SECRET');
    scrub.add(7);
    assert.equal(scrub('a LATER-SECRET b'), `a ${REDACTION} b`);
    assert.equal(scrub(undefined), '');
    assert.deepEqual(scrub.deep({ a: 'ABCDEF', 'LATER-SECRET': [1, 'x LATER-SECRET', { b: 'ABCDEF123456' }], n: 5, z: null, t: true }), { a: REDACTION, [REDACTION]: [1, `x ${REDACTION}`, { b: REDACTION }], n: 5, z: null, t: true });
    assert.equal(scrub.deep('ABCDEF'), REDACTION);
    assert.equal(scrub.deep(5), 5);
});

test('recordingFetch: one entry per call the moment it is made — method, path without its query, header NAMES, the answer\'s status — and the call goes on unchanged', async () => {
    const log = [];
    const calls = [];
    const inner = async (url, init) => { calls.push([url, init]); return new Response(null, { status: 200, headers: { 'x-ware-csrf-token': '0,SECRET,1' } }); };
    const fetch = recordingFetch(inner, log);
    const res = await fetch('https://qianchuan.jinritemai.com/getSecsdkCsrfToken?aavid=1', { method: 'head', headers: { Cookie: 'sid=SECRET', 'X-Secsdk-Csrf-Request': '1' } });
    assert.equal(res.status, 200);
    assert.deepEqual(log, [{
        seq: 1, method: 'HEAD', path: '/getSecsdkCsrfToken', headerNames: ['cookie', 'x-secsdk-csrf-request'], bodyBytes: 0, status: 200, answered: true, tokenHeader: true,
    }]);
    assert.doesNotMatch(JSON.stringify(log), /SECRET|aavid/);
    await fetch('https://qianchuan.jinritemai.com/x', { method: 'POST', headers: new Headers({ 'Content-Type': 'application/json' }), body: '{"a":"é"}' });
    await fetch('https://qianchuan.jinritemai.com/y', { headers: [['B', '1'], ['A', '2']] });
    await fetch('https://qianchuan.jinritemai.com/z');
    assert.deepEqual(log.map((e) => [e.seq, e.method, e.path, e.headerNames, e.bodyBytes, e.tokenHeader]), [
        [1, 'HEAD', '/getSecsdkCsrfToken', ['cookie', 'x-secsdk-csrf-request'], 0, true], [2, 'POST', '/x', ['content-type'], 10, true],
        [3, 'GET', '/y', ['a', 'b'], 0, true], [4, 'GET', '/z', [], 0, true],
    ]);
    assert.equal(calls.length, 4);
});

test('recordingFetch: every secret the client is about to send — each value of the Cookie header and the anti-forgery token — is handed over BEFORE the call goes on, in any spelling of the headers', async () => {
    const seen = [];
    const order = [];
    const inner = async () => { order.push('call'); return new Response(null, { status: 200 }); };
    const fetch = recordingFetch(inner, [], (value) => { seen.push(value); order.push('secret'); });
    const cookie = 'sid=AAAAAA1; csrftoken=BBBBBB==2;lang=zh-CN-long; empty=; novalue; =nameless';
    await fetch('https://qianchuan.jinritemai.com/x', { method: 'POST', headers: { Cookie: cookie, 'X-Secsdk-Csrf-Token': '0,TTTTTTT,86400' }, body: '{}' });
    assert.deepEqual(seen, ['AAAAAA1', 'BBBBBB==2', 'zh-CN-long', 'nameless', '0,TTTTTTT,86400'], 'the values — everything after the first "=" of a pair, whatever its name — and the token; not the names, not an empty value, not a pair without "="');
    assert.deepEqual(order, ['secret', 'secret', 'secret', 'secret', 'secret', 'call'], 'the scrubber knows them before the request leaves');
    seen.length = 0;
    await fetch('https://qianchuan.jinritemai.com/x', { headers: new Headers({ cookie: 'a=CCCCCC3', 'x-secsdk-csrf-token': 'UUUUUUU' }) });
    await fetch('https://qianchuan.jinritemai.com/x', { headers: [['COOKIE', 'a=DDDDDD4'], ['X-SECSDK-CSRF-TOKEN', 'VVVVVVV']] });
    assert.deepEqual(seen, ['CCCCCC3', 'UUUUUUU', 'DDDDDD4', 'VVVVVVV'], 'a Headers object and a list of pairs are read as well, whatever the case of the names');
    seen.length = 0;
    await fetch('https://qianchuan.jinritemai.com/x', { headers: { accept: 'text/plain', 'x-secsdk-csrf-token': 7 } });
    await fetch('https://qianchuan.jinritemai.com/x');
    assert.deepEqual(seen, [], 'no cookie and no (string) token: nothing to hand over');
    await recordingFetch(inner, [])('https://qianchuan.jinritemai.com/x', { headers: { cookie: 'a=EEEEEE5' } });
});

test('secretsOf: the values of the Cookie header and the token, in any spelling of the headers; nothing else', () => {
    assert.deepEqual(secretsOf({ cookie: 'a=1; b = two words ;c==', 'x-secsdk-csrf-token': 'T' }), ['1', 'two words', '=', 'T']);
    assert.deepEqual(secretsOf(new Headers({ Cookie: 'k=v' })), ['v']);
    assert.deepEqual(secretsOf([['Cookie', 'k=v'], ['X-Secsdk-Csrf-Token', 'T']]), ['v', 'T']);
    assert.deepEqual(secretsOf({ cookie: '', 'x-secsdk-csrf-token': '' }), []);
    assert.deepEqual(secretsOf({ authorization: 'Bearer X', 'x-other': 'y' }), []);
    assert.deepEqual(secretsOf(undefined), []);
    assert.deepEqual(secretsOf(null), []);
});

test('recordingFetch: a call that fails is on the record before it fails and stays unanswered; the failure goes on to the caller', async () => {
    const log = [];
    const fetch = recordingFetch(async () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } }); }, log);
    await assert.rejects(fetch('https://qianchuan.jinritemai.com/x', { method: 'POST', body: '{}' }), /fetch failed/);
    assert.deepEqual(log.map((e) => [e.method, e.path, e.status, e.answered, e.bodyBytes]), [['POST', '/x', null, false, 2]]);
});

test('the header of the tool says that it was run once against the real platform (VALIDATION section 38) and that this was the only time — not that it never was, and not that nothing had been tested when it was written', () => {
    const header = fs.readFileSync(new URL('../tools/http-write-probe.mjs', import.meta.url), 'utf8').split('\n').slice(0, 64).join('\n').replace(/\n\/\/ ?/g, ' ');
    assert.match(header, /It was run once against the real platform, on 2026-10-09 \(docs\/VALIDATION\.md section 38, which has what it showed\); apart from that run it was tested against a fake one/);
    assert.doesNotMatch(header, /Nothing here has ever been run against a real platform/);
    assert.match(header, /HTTP writes had never been verified when this tool was written/);
    assert.match(header, /What had not been tested when it was written is whether the platform answers an UNSIGNED write/);
});
