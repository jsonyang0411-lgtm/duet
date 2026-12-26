// `crowd-insight` (the 「生成画像」 button of a 自定义人群 card) against a simulated platform: crowd_v2 lists the two tabs 12 a page, POST crowd_insight {recCrowdId} starts the job (the
// row then reads 画像生成中), GET crowd/insight?recCrowdIds= is the page's progress poll. Asserted: the page's rules for when the button works (a custom crowd, no reason from the
// platform, state 0), the body with the id as the list gave it, the lists read before and the custom list again after, the poll as information, and the outcomes that are not clean.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    STATUS, checkCrowdId, crowdInsightProblem, idAsListed, insightBody, judgeInsight, observedAfter, progressQuery, readProgress, requestedAfter,
} from '../src/ark/crowd-insight-write.mjs';
import { assertWriteRequest, writeEntry } from '../src/write-guard.mjs';
import { isReadRequest } from '../src/read-guard.mjs';
import { decodeXsCommon, profileForPath } from '../src/sign.mjs';
import * as cmd from '../src/commands/crowd-insight.mjs';
import { cli, fakeChrome } from './support/cli.mjs';
import { harness, ok, usage } from './support/http-harness.mjs';

const LIST = '/api/edith/crm/crowd_v2';
const INSIGHT = '/api/edith/crm/crowd_insight';
const POLL = '/api/edith/crm/crowd/insight';
const refused = (e) => e.code === 'WRITE_GUARD' && e.requestNotSent === true;
const mismatch = (e) => e.code === 'SCHEMA_MISMATCH';

/** A crowd as crowd_v2 lists it (invented values). */
const crowd = (id, custom, extra = {}) => ({
    id, name: `crowd ${id}`, custom, crowdDesc: '新客', baseCondition: JSON.stringify({ relation: 'and', children: [{ k: 7000033, v: 1, o: 'EQUAL' }] }), estimateCrowdCounts: 120, crowdInsightStatus: 0, ...extra,
});
const OFFICIAL = [101, 102, 103].map((id) => crowd(id, false, { crowdInsightStatus: 10, forbidInsightReason: '暂时不支持展示用户画像' }));

/** The simulated platform: the two tabs (12 a page), the insight request (the custom row goes to `then`), the progress poll. */
function platform({ custom = [], recommended = OFFICIAL, ignore = false, answer, then = 1, poll, lieCount } = {}) {
    const st = { custom: custom.map((c) => ({ ...c })), writes: [], polls: [], lists: [] };
    const handler = (r) => {
        if (r.method === 'GET' && r.pathname === LIST) {
            st.lists.push(r.query.custom);
            const rows = r.query.custom === 'true' ? st.custom : recommended;
            const size = Number(r.query.pageSize);
            const page = Number(r.query.pageNo);
            return ok({ recCrowdInfoList: rows.slice((page - 1) * size, page * size), count: r.query.custom === 'true' && lieCount !== undefined ? lieCount : rows.length });
        }
        if (r.method === 'POST' && r.pathname === INSIGHT) {
            st.writes.push({ body: r.body, rawBody: r.rawBody, search: r.search });
            if (answer) return answer;
            const hit = st.custom.find((c) => String(c.id) === String(r.body.recCrowdId));
            if (hit && !ignore) hit.crowdInsightStatus = then;
            return ok({});
        }
        if (r.method === 'GET' && r.pathname === POLL) {
            st.polls.push(r.query);
            if (poll) return typeof poll === 'function' ? poll(r) : poll;
            const hit = st.custom.find((c) => String(c.id) === r.query.recCrowdIds);
            return ok({ crowdInsightTaskList: hit && hit.crowdInsightStatus >= 1 && hit.crowdInsightStatus <= 2 ? [{ crowdInsightStatus: hit.crowdInsightStatus, crowdInsightTaskId: 'task-1' }] : [], response: { success: true, msg: '' } });
        }
        throw new Error(`unexpected request ${r.method} ${r.pathname}`);
    };
    return { st, handler };
}
const run = async (opts, cfg) => {
    const p = platform(cfg);
    const h = harness(p.handler);
    const out = await cmd.run(opts, h.ctx);
    return { out, r: out.result, h, st: p.st };
};
const reads = (h) => h.seen.map((s) => `${s.method} ${s.pathname.replace('/api/edith/crm/', '')}${s.method === 'GET' && s.pathname === LIST ? `?custom=${s.query.custom}&pageNo=${s.query.pageNo}` : ''}`);

// ════════ the pure parts ════════

test('checkCrowdId takes an id as the list shows it; idAsListed sends a whole number as a number (the page sends the row\'s id unchanged); insightBody / progressQuery are the page\'s', () => {
    assert.equal(checkCrowdId(' 73105 '), '73105');
    assert.equal(checkCrowdId('crowd_A-1'), 'crowd_A-1');
    for (const bad of [undefined, '', '   ', 'a b', 'a/b', 'a?b', '1;2']) assert.throws(() => checkCrowdId(bad), usage, String(bad));
    assert.equal(idAsListed('73105'), 73105);
    assert.equal(idAsListed('0123'), '0123', 'leading zeros are a text');
    assert.equal(idAsListed('abc'), 'abc');
    assert.equal(idAsListed('99999999999999999999'), '99999999999999999999', 'not a safe number: kept as text');
    assert.deepEqual(insightBody(73105), { recCrowdId: 73105 });
    assert.deepEqual(progressQuery(73105), { recCrowdIds: '73105' }, 'no date: the page passes it as undefined');
});

test('readProgress is strict about what the page reads: the task list must be there (an empty list is no task), each task a numeric status, the inner verdict not a no', () => {
    assert.deepEqual(readProgress({ crowdInsightTaskList: [], response: { success: true, msg: '' } }), { tasks: [] });
    const r = readProgress({ crowdInsightTaskList: [{ crowdInsightStatus: 1, taskId: 'T', createTime: 5 }, { crowdInsightStatus: 2 }] });
    assert.deepEqual(r.tasks.map((t) => [t.status, t.statusName]), [[1, '画像生成中'], [2, '查看画像']]);
    assert.deepEqual(r.tasks[0].fields, ['createTime', 'taskId'], 'the names of the other fields, not their values');
    for (const bad of [null, [], {}, { crowdInsightTaskList: 'x' }, { crowdInsightTaskList: [null] }, { crowdInsightTaskList: [{}] }, { crowdInsightTaskList: [{ crowdInsightStatus: '2' }] },
        { crowdInsightTaskList: [], response: 'x' }, { crowdInsightTaskList: [], response: {} }]) {
        assert.throws(() => readProgress(bad), mismatch, JSON.stringify(bad));
    }
    assert.throws(() => readProgress({ crowdInsightTaskList: [], response: { success: false, msg: '失败' } }), (e) => e.code === 'PLATFORM_ERROR' && /失败/.test(e.message) && e.platformStated === true && e.responseReceived === true);
});

test('judgeInsight is the page\'s own rule: a custom crowd, no reason from the platform, state 0 → send; 1 or 2 → already there; a reason or 10 → conflict with the words; an official or unknown crowd → conflict', () => {
    const rows = (extra) => [{ id: 7, name: 'n', insightStatus: 0, forbidInsightReason: null, ...extra }];
    assert.deepEqual(judgeInsight({ custom: rows(), recommended: [], id: '7' }).row.id, 7, 'ids are compared as text');
    assert.equal(judgeInsight({ custom: rows(), recommended: [], id: '7' }).conflict, undefined);
    for (const [status, why] of [[1, /being generated/], [2, /there already/]]) {
        const j = judgeInsight({ custom: rows({ insightStatus: status }), recommended: [], id: '7' });
        assert.deepEqual([j.atDesired, j.conflict], [true, undefined]);
        assert.match(j.why, why);
    }
    assert.match(judgeInsight({ custom: rows({ insightStatus: 10, forbidInsightReason: '人数不足20，不支持查看用户画像' }), recommended: [], id: '7' }).conflict, /人数不足20/);
    assert.match(judgeInsight({ custom: rows({ insightStatus: 10 }), recommended: [], id: '7' }).conflict, /crowdInsightStatus 10/);
    assert.match(judgeInsight({ custom: rows({ insightStatus: 0, forbidInsightReason: '平台的话' }), recommended: [], id: '7' }).conflict, /平台的话/, 'a reason blocks even a state 0 (the page disables the button)');
    assert.match(judgeInsight({ custom: rows({ insightStatus: 2, forbidInsightReason: '平台的话' }), recommended: [], id: '7' }).conflict, /平台的话/, 'the page checks the reason first');
    assert.match(judgeInsight({ custom: rows({ insightStatus: null }), recommended: [], id: '7' }).conflict, /has no crowdInsightStatus/);
    assert.match(judgeInsight({ custom: rows({ insightStatus: 5 }), recommended: [], id: '7' }).conflict, /crowdInsightStatus 5/);
    assert.match(judgeInsight({ custom: [], recommended: [{ id: 9 }], id: '9' }).conflict, /official recommended crowd/);
    assert.match(judgeInsight({ custom: [], recommended: [], id: '9' }).conflict, /no crowd 9/);
});

test('requestedAfter / observedAfter: the crowd must read 画像生成中 (1) or 查看画像 (2) in the custom list; a crowd that is not in it, or still 0, is not', () => {
    assert.deepEqual(requestedAfter(), { insightRequested: true });
    const row = (s, extra) => ({ id: 7, insightStatus: s, insightStatusName: { 0: '生成画像', 1: '画像生成中', 2: '查看画像', 10: '不可洞察' }[s], ...extra });
    assert.equal(observedAfter({ after: [row(1)], id: '7' }).observed.insightRequested, true);
    assert.equal(observedAfter({ after: [row(2)], id: '7' }).observed.insightRequested, true);
    assert.equal(observedAfter({ after: [row(0)], id: '7' }).observed.insightRequested, false);
    assert.equal(observedAfter({ after: [row(10, { forbidInsightReason: '人数不足' })], id: '7' }).observed.insightRequested, false);
    const gone = observedAfter({ after: [], id: '7' });
    assert.deepEqual([gone.observed.insightRequested, gone.info.crowdInList], [undefined, false]);
    assert.deepEqual(observedAfter({ after: [row(1)], id: 7 }).info, { insightStatus: 1, insightStatusName: '画像生成中' });
    assert.equal(STATUS.FORBIDDEN, 10);
});

// ════════ the registry ════════

test('the registry: the body is {recCrowdId} and nothing else, the id a whole number or a text; neither the POST nor the poll\'s path is a registered read of a POST; the poll is a plain GET read; signed as ark-app-circle', () => {
    const post = (body) => ({ method: 'POST', url: `https://ark.xiaohongshu.com${INSIGHT}`, body: JSON.stringify(body) });
    assert.equal(assertWriteRequest(post({ recCrowdId: 73105 }), 'users.crowd.insight').id, 'users.crowd.insight');
    assert.equal(assertWriteRequest(post({ recCrowdId: 'crowd_A-1' }), 'users.crowd.insight').id, 'users.crowd.insight');
    for (const bad of [{}, { recCrowdId: 0 }, { recCrowdId: -1 }, { recCrowdId: 1.5 }, { recCrowdId: '' }, { recCrowdId: 'a b' }, { recCrowdId: null }, { recCrowdId: ['1'] }, { recCrowdId: 1, extra: true },
        { recCrowdIds: '1' }, { recCrowdId: 1, date: '20261013' }]) {
        assert.throws(() => assertWriteRequest(post(bad), 'users.crowd.insight'), refused, JSON.stringify(bad));
    }
    assert.throws(() => assertWriteRequest({ method: 'POST', url: `https://ark.xiaohongshu.com${INSIGHT}?x=1`, body: '{"recCrowdId":1}' }, 'users.crowd.insight'), refused, 'a query string');
    assert.throws(() => assertWriteRequest({ method: 'PUT', url: `https://ark.xiaohongshu.com${INSIGHT}`, body: '{"recCrowdId":1}' }, 'users.crowd.insight'), refused);
    assert.equal(isReadRequest('POST', INSIGHT, '{"recCrowdId":1}'), false, 'a read command cannot send it');
    assert.equal(isReadRequest('GET', POLL), true, 'the progress poll is a GET');
    assert.equal(profileForPath(INSIGHT).appId, 'ark-app-circle');
    assert.equal(profileForPath(POLL).appId, 'ark-app-circle');
    const e = writeEntry('users.crowd.insight');
    assert.deepEqual([e.risk, e.undo, e.live, e.read, e.method, e.keys], ['internal', null, null, 'crowds', 'POST', ['recCrowdId']]);
    assert.equal(crowdInsightProblem({ recCrowdId: 5 }), null);
    assert.equal(crowdInsightProblem({ recCrowdId: 1 }), null, 'a whole number of 1 is an id');
    assert.match(crowdInsightProblem({ recCrowdId: 5, extra: 1 }), /carries extra/);
    assert.match(crowdInsightProblem({}), /recCrowdId must be/);
});

test('the page\'s "continue / bypass" flags are never carried: a body or a query with one is refused by the guard', () => {
    const url = `https://ark.xiaohongshu.com${INSIGHT}`;
    for (const flag of ['confirmDelivery', 'confirm_delivery', 'bypassExpressNoVerification', 'bypass_express_no_verification', 'ignoreWarning', 'ignore_warning', 'ignoreNotice', 'ignore_notice', 'force', 'skipCheck', 'skip_check']) {
        assert.throws(() => assertWriteRequest({ method: 'POST', url, body: JSON.stringify({ recCrowdId: 5, [flag]: true }) }, 'users.crowd.insight'), refused, `body ${flag}`);
        assert.throws(() => assertWriteRequest({ method: 'POST', url: `${url}?${flag}=true`, body: '{"recCrowdId":5}' }, 'users.crowd.insight'), refused, `query ${flag}`);
    }
});

// ════════ the command ════════

test('preview: the exact body ({recCrowdId} with the id as a number when it is one); nothing read, nothing sent', async () => {
    const { r, h } = await run({ id: '73105' }, {});
    assert.deepEqual([h.seen.length, r.summary.overall, r.write.id, r.executed], [0, 'PREVIEW_ONLY', 'users.crowd.insight', false]);
    assert.deepEqual(r.items[0].request.body, { recCrowdId: 73105 });
    assert.equal(r.items[0].request.url, `https://ark.xiaohongshu.com${INSIGHT}`);
    assert.match(r.reaches, /nobody/);
    assert.equal('undo' in r.items[0], false);
});

test('execute: the custom list is read (12 a page, two pages), ONE POST with the id as the list gave it (a number), the custom list again, the poll once → VERIFIED_SUCCESS; no official list is read for a custom id', async () => {
    const custom = Array.from({ length: 13 }, (_, i) => crowd(500 + i, true, { crowdInsightStatus: i === 12 ? 0 : 2 }));
    const { r, h, st, out } = await run({ id: '512', execute: true }, { custom });
    assert.deepEqual(reads(h), [
        'GET crowd_v2?custom=true&pageNo=1', 'GET crowd_v2?custom=true&pageNo=2', 'POST crowd_insight', 'GET crowd_v2?custom=true&pageNo=1', 'GET crowd_v2?custom=true&pageNo=2', 'GET crowd/insight',
    ]);
    assert.deepEqual(h.seen[0].query, { custom: 'true', pageSize: '12', pageNo: '1', version: '10' });
    assert.equal(h.seen[2].rawBody, '{"recCrowdId":512}');
    assert.deepEqual(h.seen[5].query, { recCrowdIds: '512' });
    const it = r.items[0];
    assert.deepEqual([it.outcome, out.exitCode, st.custom[12].crowdInsightStatus], ['VERIFIED_SUCCESS', 0, 1]);
    assert.deepEqual(it.readBack.matched, ['insightRequested']);
    assert.deepEqual(it.state, { insightStatus: { before: 0, after: 1 } });
    assert.deepEqual(it.readBack.info.progress.tasks.map((t) => t.status), [1]);
    assert.equal('undo' in it, false, 'a 画像 job cannot be cancelled');
    assert.match(it.recheck ?? 'none', /none|xhs crowds/);
});

test('execute: a crowd already generating (1) or ready (2) is NO_CHANGE_NEEDED; an official crowd, an unknown id, a crowd the platform will not analyse, a row with no state → STATE_CONFLICT — nothing is sent for any', async () => {
    for (const status of [1, 2]) {
        const x = await run({ id: '501', execute: true }, { custom: [crowd(501, true, { crowdInsightStatus: status })] });
        assert.deepEqual([x.r.items[0].outcome, x.st.writes.length, x.out.exitCode], ['NO_CHANGE_NEEDED', 0, 0], `status ${status}`);
        assert.equal(x.h.seen.filter((s) => s.method === 'POST').length, 0);
    }
    const official = await run({ id: '102', execute: true }, { custom: [crowd(501, true)] });
    assert.equal(official.r.items[0].outcome, 'STATE_CONFLICT');
    assert.match(official.r.items[0].detail, /official recommended crowd/);
    assert.deepEqual(reads(official.h), ['GET crowd_v2?custom=true&pageNo=1', 'GET crowd_v2?custom=false&pageNo=1'], 'the official list is read only for an id that is not custom');
    const unknown = await run({ id: '999', execute: true }, { custom: [crowd(501, true)] });
    assert.equal(unknown.r.items[0].outcome, 'STATE_CONFLICT');
    assert.match(unknown.r.items[0].detail, /no crowd 999/);
    const small = await run({ id: '501', execute: true }, { custom: [crowd(501, true, { crowdInsightStatus: 10, forbidInsightReason: '人数不足20，不支持查看用户画像' })] });
    assert.equal(small.r.items[0].outcome, 'STATE_CONFLICT');
    assert.match(small.r.items[0].detail, /人数不足20，不支持查看用户画像/);
    const blank = await run({ id: '501', execute: true }, { custom: [crowd(501, true, { crowdInsightStatus: undefined })] });
    assert.equal(blank.r.items[0].outcome, 'STATE_CONFLICT');
    assert.match(blank.r.items[0].detail, /no crowdInsightStatus/);
    for (const x of [official, unknown, small, blank]) assert.deepEqual([x.st.writes.length, x.out.exitCode], [0, 1]);
});

test('execute: a platform that says ok without starting a job → ACCEPTED_UNVERIFIED with the recheck (the list is read again, only reads); one that says no → FAILED with its words', async () => {
    const ignored = await run({ id: '501', execute: true }, { custom: [crowd(501, true)], ignore: true });
    assert.equal(ignored.r.items[0].outcome, 'ACCEPTED_UNVERIFIED');
    assert.equal(ignored.out.exitCode, 1);
    assert.match(ignored.r.items[0].recheck, /xhs crowds --tab custom/);
    assert.deepEqual(ignored.h.sleeps, [2000, 2000, 2000], 'only reads are repeated: three times, two seconds apart');
    assert.deepEqual(ignored.r.items[0].state, { insightStatus: { before: 0, after: 0 } }, 'the crowd is still at 生成画像: 0, not "unknown"');
    assert.equal(ignored.st.writes.length, 1, 'the write is never repeated');
    assert.equal(ignored.st.polls.length, 0, 'the poll is asked only once the crowd shows a job');
    const no = await run({ id: '501', execute: true }, { custom: [crowd(501, true)], answer: { code: -1, success: false, msg: '人群不存在' } });
    assert.equal(no.r.items[0].outcome, 'FAILED');
    assert.match(no.r.items[0].detail, /人群不存在/);
    assert.equal(no.st.writes.length, 1);
});

test('execute: the poll is information — a poll the platform refuses or that has an unexpected shape does not undo a verified read-back; a login stop on it does stop the run', async () => {
    const custom = [crowd(501, true)];
    const refusedPoll = await run({ id: '501', execute: true }, { custom, poll: { code: -1, success: false, msg: '查询失败' } });
    assert.equal(refusedPoll.r.items[0].outcome, 'VERIFIED_SUCCESS');
    assert.match(refusedPoll.r.items[0].readBack.info.progress.unreadable, /查询失败|answered/);
    const strange = await run({ id: '501', execute: true }, { custom, poll: ok({ crowdInsightTaskList: 'x' }) });
    assert.equal(strange.r.items[0].outcome, 'VERIFIED_SUCCESS');
    assert.match(strange.r.items[0].readBack.info.progress.unreadable, /crowdInsightTaskList/);
    const p = platform({ custom });
    const h = harness((r) => {
        if (r.pathname === POLL) return { code: 401, success: false, msg: '未登录' };
        return p.handler(r);
    });
    const out = await cmd.run({ id: '501', execute: true }, h.ctx);
    assert.equal(out.result.items[0].outcome, 'ACCEPTED_UNVERIFIED', 'sent and accepted, but the read-back could not finish');
    assert.deepEqual([out.exitCode, out.result.stopped?.code, p.st.writes.length], [77, 'SESSION_EXPIRED', 1], 'a login stop is never swallowed as "information"');
});

test('a custom list that cannot be read whole stops the run before anything is sent', async () => {
    const custom = Array.from({ length: 13 }, (_, i) => crowd(500 + i, true));
    const { r, st, out } = await run({ id: '501', execute: true }, { custom, lieCount: 40 });
    assert.deepEqual([r.items[0].outcome, r.items[0].notSent, st.writes.length, out.exitCode], ['FAILED', true, 0, 1]);
    assert.match(r.items[0].detail, /not read whole/);
});

test('the custom list is read up to 50 pages of 12: a longer list is not read whole, and nothing is sent', async () => {
    const custom = Array.from({ length: 601 }, (_, i) => crowd(1000 + i, true, { crowdInsightStatus: 2 }));
    const { r, st, out } = await run({ id: '1000', execute: true }, { custom });
    assert.deepEqual([r.items[0].outcome, r.items[0].notSent, st.writes.length, st.lists.length, out.exitCode], ['FAILED', true, 0, 50, 1]);
    assert.match(r.items[0].detail, /not read whole/);
});

test('the creator, the updater and the seller of a crowd, and the crowd\'s members, are in no result', async () => {
    const t = crowd(501, true, { sellerId: 'SELLER-MARKER-3', createUser: { userId: 'USER-MARKER-3' }, updateUser: { userId: 'USER-MARKER-3', nickname: 'NICK-MARKER-3' } });
    const { r } = await run({ id: '501', execute: true }, { custom: [t] });
    assert.equal(r.items[0].outcome, 'VERIFIED_SUCCESS');
    const text = JSON.stringify(r);
    for (const marker of ['SELLER-MARKER-3', 'USER-MARKER-3', 'NICK-MARKER-3']) assert.equal(text.includes(marker), false, marker);
});

test('every request of the command (the list reads, the write and the poll) is signed as ark-app-circle, the application of the page', async () => {
    const { h } = await run({ id: '501', execute: true }, { custom: [crowd(501, true)] });
    assert.ok(h.seen.length >= 4);
    for (const s of h.seen) assert.equal(decodeXsCommon(s.headers['x-s-common']).x3, 'ark-app-circle', `${s.method} ${s.pathname}`);
});

test('usage is checked before anything is read or sent; a write never goes over direct HTTP', async () => {
    for (const opts of [{}, { id: '' }, { id: 'a b' }, { id: '1/2' }, { id: '5;6' }, { id: '501', site: '' }]) {
        const h = harness(() => { throw new Error('nothing should be sent'); });
        await assert.rejects(() => cmd.run({ ...opts, execute: true }, h.ctx), usage, JSON.stringify(opts));
        assert.equal(h.seen.length, 0);
    }
    const h = harness(() => { throw new Error('nothing should be sent'); });
    await assert.rejects(() => cmd.run({ id: '501', site: '' }, h.ctx), usage, 'a preview names a site too');
    await assert.rejects(() => cmd.run({ id: '501', execute: true, transport: 'http' }, h.ctx), usage);
    await assert.rejects(() => cmd.run({ id: '501', execute: true }, { ...h.ctx, env: { XHS_TRANSPORT: 'http' } }), usage);
    assert.deepEqual([h.seen.length, h.notes], [0, []]);
});

test('through the CLI: bad options exit 2 without touching the browser; the preview needs no browser; the command is listed', async () => {
    const chrome = await fakeChrome();
    try {
        for (const argv of [['crowd-insight'], ['crowd-insight', '--id', 'a b'], ['crowd-insight', '--id', '5', '--bogus', '1']]) {
            assert.equal((await cli(argv, { XHS_CDP_ENDPOINT: chrome.endpoint })).code, 2, argv.join(' '));
        }
        const pre = await cli(['crowd-insight', '--id', '73105'], { XHS_CDP_ENDPOINT: chrome.endpoint });
        assert.equal(pre.code, 0);
        assert.deepEqual(JSON.parse(pre.stdout).items[0].request.body, { recCrowdId: 73105 });
        assert.equal(chrome.count(), 0);
        assert.match((await cli(['--help'], {})).stdout, /\n  crowd-insight /);
    } finally { await chrome.close(); }
});
