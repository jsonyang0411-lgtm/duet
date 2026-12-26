// `activity-sign` (an activity's agreement, the shop's service guarantees, the 长周期报名 agreement) against a simulated platform with the shapes real reads showed on 2026-10-13
// (protocol_info {has_signed, protocol_info: {protocol_content}}, seller_guarantee {verify, guarantee_requirements[{type, value, up_to_standard, extra_info}], guarantee_desc}, the plan
// detail and its protocol check). Asserted: the bodies are the page's, what is already signed / open is NO_CHANGE_NEEDED and sends nothing, a request is sent once, the state is read
// back, the agreement's text never appears, the wrong sub-activity or a plan the seller cannot join stops the run, and nothing here is undoable (the preview says so).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GUARANTEE_TYPES, delegateSignProblem, guaranteeProblem, parseGuarantee, signProtocolProblem } from '../src/ark/activity-enroll-common.mjs';
import {
    delegateSignBody, guaranteeBody, guaranteeRefusal, judgeDelegateSign, judgeGuaranteeOpen, judgeProtocolSign, parseGuaranteeTypes, signProtocolBody,
} from '../src/ark/activity-sign.mjs';
import { assertWriteRequest, writeEntry } from '../src/write-guard.mjs';
import { isReadRequest } from '../src/read-guard.mjs';
import * as cmd from '../src/commands/activity-sign.mjs';
import { cli, fakeChrome } from './support/cli.mjs';
import { harness, ok, session, usage } from './support/http-harness.mjs';
import { HttpTransport } from '../src/http.mjs';
import { dryExecute } from '../tools/dry-execute.mjs';

const ACT = 'act-000000000000000000001';
const SUB = 'sub-000000000000000000001';
const PLAN = 700123;
const NOW_SEC = Math.floor(new Date('2026-10-08T06:35:50Z').getTime() / 1000);
const PREFIX = '/api/edith/campaign';
const refused = (e) => e.code === 'WRITE_GUARD' && e.requestNotSent === true;
const AGREEMENT = '<h1>PRIVATE-AGREEMENT-TEXT</h1><p>示例正文</p>';

const subDetail = (over = {}) => ({
    activity_id: ACT, activity_type: 34, entry_start_time: NOW_SEC - 1000, entry_end_time: NOW_SEC + 1000, form_config: '{}', id: SUB, limit_amount: 0, lock_stock: false, min_stock: 0,
    name: '示例子活动（价保）', only_item: false, remainder_item_amount: 0, require_note: false, up_to_standard: true, protocol_info: { protocol_content: AGREEMENT }, ...over,
});
const req = (type, value, up, price) => ({ type, value, up_to_standard: up, ...(price !== undefined ? { extra_info: JSON.stringify({ inActivity: false, price }) } : {}) });

/**
 * One sub-activity (with or without an agreement), its agreement state, its guarantee list, and one 长周期 plan with its agreement. Signing / opening flips the state unless the
 * platform "ignores" the write; `failRows` makes the guarantee POST answer a failure row for a type; `lag` shows the old state for that many reads after the write.
 */
function platform({
    sub, signed = false, ignore = false, guarantees = [req(23, 2, false), req(19, 1, false, 150), req(11, 0, false)], verify = true, failRows, plan, planSigned = false, lag = 0, writeAnswer, protocolBody,
    dropAfterWrite = false,
} = {}) {
    const st = { signed, planSigned, open: new Set(guarantees.filter((g) => g.up_to_standard).map((g) => g.type)), writes: [], old: null, stale: 0, protocolReads: 0 };
    const planRow = plan === undefined ? { id: PLAN, planName: '大促长周期报名（示例）', planState: 2, canEnroll: true, requireProtocol: true } : plan;
    const shown = (flag) => (st.stale > 0 ? st.old[flag] : st[flag]);
    const handler = (r) => {
        if (r.pathname === `${PREFIX}/sub_activity/${SUB}`) return ok(sub ?? subDetail());
        if (r.pathname === `${PREFIX}/protocol_info`) {
            st.protocolReads += 1;
            const was = shown('signed');
            if (st.stale > 0) st.stale -= 1;
            return ok(protocolBody ?? { has_signed: was, protocol_info: { protocol_content: AGREEMENT } });
        }
        if (r.pathname === `${PREFIX}/sign_protocol`) {
            st.writes.push({ path: r.pathname, body: r.body, headers: r.headers });
            st.old = { signed: st.signed }; st.stale = lag;
            if (!ignore) st.signed = true;
            return writeAnswer ?? ok({});
        }
        if (r.pathname === `${PREFIX}/sub_activity/${SUB}/seller_guarantee` && r.method === 'GET') {
            const list = guarantees.filter((g) => !(dropAfterWrite && st.writes.length > 0 && st.open.has(g.type)))
                .map((g) => ({ ...g, up_to_standard: (st.stale > 0 && st.oldOpen ? st.oldOpen : st.open).has(g.type) }));
            if (st.stale > 0) st.stale -= 1;
            return ok({ verify, guarantee_requirements: list, guarantee_desc: '报名规则——履约项（示例）' });
        }
        if (r.pathname === `${PREFIX}/sub_activity/${SUB}/seller_guarantee` && r.method === 'POST') {
            st.writes.push({ path: r.pathname, body: r.body, headers: r.headers });
            st.oldOpen = new Set(st.open); st.stale = lag;
            const results = r.body.enable_list.map((t) => ({ type: t, success: !(failRows ?? []).includes(t), message: (failRows ?? []).includes(t) ? '尚未满足开通条件' : '' }));
            if (!ignore) for (const x of results) if (x.success) st.open.add(x.type);
            return writeAnswer ?? ok({ result: results });
        }
        if (r.pathname === `${PREFIX}/delegate/info/detail`) return planRow === null ? { code: 0, success: true, msg: 'ok', data: null } : ok(planRow);
        if (r.pathname === `${PREFIX}/delegate/protocal/sign/check`) { st.protocolReads += 1; return ok({ signed: shown('planSigned'), content: 'https://agree.example/terms/1' }); }
        if (r.pathname === `${PREFIX}/delegate/protocal/sign`) {
            st.writes.push({ path: r.pathname, body: r.body, headers: r.headers });
            st.old = { planSigned: st.planSigned }; st.stale = lag;
            if (!ignore) st.planSigned = true;
            return writeAnswer ?? ok({});
        }
        throw new Error(`unexpected request ${r.method} ${r.pathname}`);
    };
    return { st, handler };
}

const transportOf = (handler) => () => new HttpTransport({
    session, note: () => {},
    send: async (r) => {
        const u = new URL(r.url);
        const entry = { method: r.method, pathname: u.pathname, search: u.search, rawBody: r.body ?? null, headers: r.headers, body: r.body ? JSON.parse(r.body) : null, query: Object.fromEntries(u.searchParams) };
        return { statusCode: 200, headers: {}, body: JSON.stringify(handler(entry)) };
    },
});

const run = async (opts, cfg) => {
    const p = platform(cfg);
    const h = harness(p.handler);
    const out = await cmd.run(opts, h.ctx);
    return { out, r: out.result, h, st: p.st, it: out.result.items?.[0] };
};
const seq = (h) => h.seen.map((s) => `${s.method} ${s.pathname.replace('/api/edith/campaign/', '')}`);
const PROTOCOL = { what: 'protocol', 'activity-id': ACT, 'sub-activity-id': SUB };
const GUARANTEE = { what: 'guarantee', 'sub-activity-id': SUB, types: '23' };
const DELEGATE = { what: 'delegate-protocol', 'plan-id': String(PLAN) };

// ════════ the pure parts ════════

test('the bodies are the page\'s: sign_protocol {activity_id, sub_activity_id, action: 1}, {enable_list}, and the delegate body in camelCase', () => {
    assert.deepEqual(signProtocolBody({ activityId: ACT, subActivityId: SUB }), { activity_id: ACT, sub_activity_id: SUB, action: 1 });
    assert.deepEqual(Object.keys(signProtocolBody({ activityId: ACT, subActivityId: SUB })), ['activity_id', 'sub_activity_id', 'action']);
    assert.deepEqual(guaranteeBody([11, 23]), { enable_list: [11, 23] });
    assert.deepEqual(delegateSignBody(PLAN), { delegatePlanId: PLAN });
});

test('parseGuaranteeTypes: the page\'s four types, each once, ascending; anything else is a usage error', () => {
    assert.deepEqual(parseGuaranteeTypes('23, 11'), [11, 23]);
    assert.deepEqual(parseGuaranteeTypes('19'), [19]);
    for (const bad of [undefined, '', ' , ', '5', '11,11', 'a', '11,x', '1.5', '-11']) assert.throws(() => parseGuaranteeTypes(bad), usage, String(bad));
});

test('judgeProtocolSign: the activity named, an agreement present, a text present; signed already → at desired', () => {
    const sub = (over = {}) => ({ id: SUB, activityId: ACT, hasProtocol: true, ...over });
    const info = (over = {}) => ({ hasSigned: false, contentLength: 12, contentDigest: 'abc', ...over });
    assert.deepEqual(judgeProtocolSign({ sub: sub(), activityId: ACT, info: info() }), { ok: true });
    assert.deepEqual(judgeProtocolSign({ sub: sub(), activityId: ACT, info: null }), { ok: true, needInfo: true });
    assert.equal(judgeProtocolSign({ sub: sub(), activityId: ACT, info: info({ hasSigned: true }) }).atDesired, true);
    assert.match(judgeProtocolSign({ sub: sub({ activityId: 'other-activity-1' }), activityId: ACT, info: null }).conflict, /belongs to activity other-activity-1/);
    assert.match(judgeProtocolSign({ sub: sub({ hasProtocol: false }), activityId: ACT, info: null }).conflict, /不带协议/);
    assert.match(judgeProtocolSign({ sub: sub(), activityId: ACT, info: info({ contentLength: 0 }) }).conflict, /协议文本是空的/);
});

test('judgeGuaranteeOpen: asked types must be shown by the sub-activity; a MUST that is not open has to be asked for too; already open → at desired; the list is the page\'s (open ones plus asked, ascending)', () => {
    const g = (list) => parseGuarantee({ verify: true, guarantee_requirements: list });
    const list = g([req(11, 2, true), req(19, 1, false, 300), req(23, 2, false), req(28, 0, false)]);
    const j = judgeGuaranteeOpen({ guarantee: list, wanted: [23] });
    assert.deepEqual([j.ok, j.toOpen, j.enableList, j.openNow], [true, [23], [11, 23], [11]]);
    const both = judgeGuaranteeOpen({ guarantee: list, wanted: [19, 23] });
    assert.deepEqual([both.toOpen, both.enableList], [[19, 23], [11, 19, 23]]);
    assert.match(judgeGuaranteeOpen({ guarantee: list, wanted: [19] }).conflict, /必须同时开通 23 假一赔四/);
    assert.match(judgeGuaranteeOpen({ guarantee: list, wanted: [23, 28] }).conflict, /28 假一赔十 在这个子活动里是「不展示」/);
    assert.match(judgeGuaranteeOpen({ guarantee: g([req(11, 1, true)]), wanted: [23] }).conflict, /没有向你要 23 假一赔四/);
    assert.deepEqual(judgeGuaranteeOpen({ guarantee: list, wanted: [11] }), { atDesired: true, openNow: [11] });
    const allOpen = g([req(11, 2, true), req(23, 2, true)]);
    assert.equal(judgeGuaranteeOpen({ guarantee: allOpen, wanted: [11, 23] }).atDesired, true);
});

test('guaranteeRefusal: the platform\'s failure rows for the asked types, in its words; rows of other types and a missing list are not a refusal', () => {
    assert.equal(guaranteeRefusal({ result: [{ type: 23, success: true, message: '' }] }, [23]), null);
    assert.equal(guaranteeRefusal({ result: [{ type: 23, success: false, message: '保证金不足' }] }, [23]), '23 假一赔四: 保证金不足');
    assert.equal(guaranteeRefusal({ result: [{ type: 11, success: false, message: 'x' }] }, [23]), null);
    assert.equal(guaranteeRefusal({ result: [{ type: 19, success: false }, { type: 23, success: false, message: 'y' }] }, [19, 23]), '19 运费宝: (no message); 23 假一赔四: y');
    for (const bad of [undefined, null, {}, { result: 'x' }, { result: [null, 5] }]) assert.equal(guaranteeRefusal(bad, [23]), null, JSON.stringify(bad));
});

test('judgeDelegateSign: an agreement the plan requires and the seller has not signed; a plan with none to sign; a plan that does not say', () => {
    assert.deepEqual(judgeDelegateSign({ plan: { requireProtocol: true }, check: { signed: false } }), { ok: true });
    assert.equal(judgeDelegateSign({ plan: { requireProtocol: true }, check: { signed: true } }).atDesired, true);
    assert.match(judgeDelegateSign({ plan: { requireProtocol: false }, check: { signed: false } }).conflict, /不要求签协议/);
    assert.match(judgeDelegateSign({ plan: {}, check: { signed: false } }).conflict, /没有答 requireProtocol/);
});

// ════════ the write guard ════════

const post = (path, body) => ({ method: 'POST', url: `https://ark.xiaohongshu.com${path}`, body: JSON.stringify(body) });

test('the registry holds sign_protocol to {activity_id, sub_activity_id, action: 1}: ids, the one action, nothing else, no continue flag', () => {
    const good = { activity_id: ACT, sub_activity_id: SUB, action: 1 };
    assert.equal(assertWriteRequest(post(`${PREFIX}/sign_protocol`, good), 'activity.protocol.sign').id, 'activity.protocol.sign');
    for (const [bad, re, why] of [
        [{ ...good, action: 2 }, /action must be 1/, 'another action'], [{ ...good, action: '1' }, /action must be 1/, 'a text action'], [{ ...good, action: undefined }, /action must be 1/, 'no action'],
        [{ ...good, activity_id: 'x' }, /must be ids/, 'a bad id'], [{ ...good, sub_activity_id: undefined }, /must be ids/, 'no sub-activity'], [{ ...good, extra: 1 }, /extra/, 'an extra key'],
        [{ ...good, confirm: true }, /continue anyway|never sends/, 'a continue flag'], [{ ...good, force: true }, /continue anyway|never sends/, 'force'],
    ]) assert.throws(() => assertWriteRequest(post(`${PREFIX}/sign_protocol`, bad), 'activity.protocol.sign'), (e) => refused(e) && re.test(e.message), why);
    assert.equal(signProtocolProblem(good), null);
    const e = writeEntry('activity.protocol.sign');
    assert.deepEqual([e.risk, e.undo, e.read, e.live], ['money', null, 'activity-sign', null]);
    assert.match(e.note, /没有取消签署的接口/);
});

test('the registry holds the guarantee POST to {enable_list} of the four types, the sub-activity id in the path checked, no continue flag', () => {
    const path = (id) => `${PREFIX}/sub_activity/${id}/seller_guarantee`;
    assert.equal(assertWriteRequest(post(path(SUB), { enable_list: [11, 23] }), 'activity.guarantee.open').id, 'activity.guarantee.open');
    assert.equal(assertWriteRequest(post(path(SUB), { enable_list: GUARANTEE_TYPES }), 'activity.guarantee.open').id, 'activity.guarantee.open');
    for (const [id, body, re, why] of [
        [SUB, { enable_list: [] }, /1 to 4/, 'empty'], [SUB, { enable_list: [5] }, /guarantee types/, 'an unknown type'], [SUB, { enable_list: [11, 11] }, /twice/, 'twice'], [SUB, { enable_list: '11' }, /1 to 4/, 'text'],
        [SUB, { enable_list: ['11'] }, /guarantee types/, 'text entries'], [SUB, { enable_list: [11], extra: 1 }, /extra/, 'an extra key'], [SUB, {}, /1 to 4|enable_list/, 'no list'],
        ['a%20b', { enable_list: [11] }, /sub-activity id in the path/, 'a bad id in the path'], ['ab', { enable_list: [11] }, /sub-activity id in the path/, 'a short id'],
        [SUB, { enable_list: [11], ignore_notice: true }, /continue anyway|never sends/, 'a flag'],
    ]) assert.throws(() => assertWriteRequest(post(path(id), body), 'activity.guarantee.open'), (e) => refused(e) && re.test(e.message), why);
    assert.equal(guaranteeProblem({ enable_list: [11] }, {}, path(SUB)), null);
    assert.match(guaranteeProblem({ enable_list: [11] }, {}, `${PREFIX}/sub_activity/${SUB}/other`), /sub-activity id in the path/);
    assert.equal(isReadRequest('GET', path(SUB)), true);
    assert.equal(isReadRequest('POST', path(SUB), '{}'), false);
    assert.equal(writeEntry('activity.guarantee.open').risk, 'money');
});

test('the registry holds the 长周期 agreement to {delegatePlanId: a number}', () => {
    const p = `${PREFIX}/delegate/protocal/sign`;
    assert.equal(assertWriteRequest(post(p, { delegatePlanId: PLAN }), 'activity.delegate.protocol.sign').id, 'activity.delegate.protocol.sign');
    for (const [bad, why] of [[{ delegatePlanId: '700123' }, 'a text'], [{ delegatePlanId: 0 }, 'zero'], [{ delegatePlanId: -1 }, 'negative'], [{ delegatePlanId: 1.5 }, 'a fraction'], [{}, 'none'],
        [{ delegatePlanId: PLAN, planId: PLAN }, 'another key'], [{ delegatePlanId: PLAN, force: true }, 'a flag']]) {
        assert.throws(() => assertWriteRequest(post(p, bad), 'activity.delegate.protocol.sign'), refused, why);
    }
    assert.equal(isReadRequest('POST', p, JSON.stringify({ delegatePlanId: PLAN })), false, 'the signing path is not a read; the check path is');
    assert.equal(isReadRequest('POST', `${PREFIX}/delegate/protocal/sign/check`, '{}'), true);
});

// ════════ the command ════════

test('preview: each form says what it signs or opens and that it cannot be undone; nothing is read or sent', async () => {
    const proto = await run({ ...PROTOCOL }, {});
    assert.deepEqual([proto.h.seen.length, proto.r.executed, proto.r.write.id, proto.r.write.risk, proto.r.write.undo], [0, false, 'activity.protocol.sign', 'money', null]);
    assert.deepEqual(proto.it.request.body, { activity_id: ACT, sub_activity_id: SUB, action: 1 });
    assert.match(proto.r.effects.undo, /不可撤销/);
    assert.equal('undo' in proto.it, false, 'there is no way back to name');
    const g = await run({ ...GUARANTEE, types: '19,23' }, {});
    assert.deepEqual([g.h.seen.length, g.r.write.id, g.it.request.method, g.it.request.url], [0, 'activity.guarantee.open', 'POST', `https://ark.xiaohongshu.com${PREFIX}/sub_activity/${SUB}/seller_guarantee`]);
    assert.deepEqual(g.it.request.body, { enable_list: [19, 23] });
    assert.match(g.r.effects.money, /运费宝/);
    const d = await run({ ...DELEGATE }, {});
    assert.deepEqual([d.h.seen.length, d.r.write.id, d.it.request.body], [0, 'activity.delegate.protocol.sign', { delegatePlanId: PLAN }]);
    assert.match(d.r.effects.commits, /预设价自动参加之后的每一场大促/);
    for (const x of [proto, g, d]) {
        assert.equal(assertWriteRequest({ method: x.it.request.method, url: x.it.request.url, body: JSON.stringify(x.it.request.body) }, x.r.write.id).id, x.r.write.id, 'the preview is what the guard accepts');
    }
});

test('--check says what an execution would do for each form and sends nothing; the agreement text is not in the result, its digest is', async () => {
    const p = await run({ ...PROTOCOL, check: true }, {});
    assert.deepEqual(seq(p.h), [`GET sub_activity/${SUB}`, 'POST protocol_info']);
    assert.deepEqual([p.r.verdict, p.r.executed, p.out.exitCode, p.st.writes.length], ['WOULD_SEND', false, 0, 0]);
    assert.deepEqual([p.r.protocol.signed, p.r.protocol.contentLength > 0, p.r.protocol.contentDigest.length], [false, true, 12]);
    assert.equal(JSON.stringify(p.r).includes('PRIVATE-AGREEMENT-TEXT'), false);
    assert.deepEqual(p.h.seen[1].body, { activity_id: ACT, sub_activity_id: SUB });
    const signed = await run({ ...PROTOCOL, check: true }, { signed: true });
    assert.deepEqual([signed.r.verdict, signed.r.request], ['NO_CHANGE_NEEDED', null]);
    const g = await run({ ...GUARANTEE, check: true }, {});
    assert.deepEqual([g.r.verdict, g.r.request.body, g.r.verify], ['WOULD_SEND', { enable_list: [23] }, true]);
    assert.deepEqual(g.r.guarantee.map((x) => [x.type, x.value, x.shown, x.required, x.upToStandard, x.feeFen ?? null]), [[23, 2, true, true, false, null], [19, 1, true, false, false, 150], [11, 0, false, false, false, null]]);
    assert.equal(g.r.guarantee.find((x) => x.type === 19).feeYuan, '1.5');
    const d = await run({ ...DELEGATE, check: true }, {});
    assert.deepEqual([d.r.verdict, d.r.request.body, d.r.plan.canEnroll], ['WOULD_SEND', { delegatePlanId: PLAN }, true]);
    await assert.rejects(() => cmd.run({ ...PROTOCOL, check: true, execute: true }, harness(() => ok({})).ctx), usage);
});

test('execute protocol: read, ONE sign_protocol as the page sends it, read again → VERIFIED_SUCCESS; no undo; the text never appears', async () => {
    const x = await run({ ...PROTOCOL, execute: true }, {});
    assert.deepEqual(seq(x.h), [`GET sub_activity/${SUB}`, 'POST protocol_info', 'POST sign_protocol', 'POST protocol_info']);
    assert.deepEqual(x.st.writes[0].body, { activity_id: ACT, sub_activity_id: SUB, action: 1 });
    assert.deepEqual([x.it.outcome, x.out.exitCode, x.st.writes.length, x.it.readBack.matched], ['VERIFIED_SUCCESS', 0, 1, ['signed']]);
    assert.deepEqual(x.it.state.protocol, { before: { signed: false }, after: { signed: true }, contentDigest: x.it.state.protocol.contentDigest });
    assert.equal('undo' in x.it, false);
    assert.equal(JSON.stringify(x.r).includes('PRIVATE-AGREEMENT-TEXT'), false);
});

test('protocol: already signed → NO_CHANGE_NEEDED, nothing sent; the wrong activity, no agreement, an empty text → STATE_CONFLICT, nothing sent', async () => {
    const done = await run({ ...PROTOCOL, execute: true }, { signed: true });
    assert.deepEqual([done.it.outcome, done.st.writes.length, done.out.exitCode], ['NO_CHANGE_NEEDED', 0, 0]);
    const wrong = await run({ ...PROTOCOL, 'activity-id': 'other-activity-1', execute: true }, {});
    assert.deepEqual([wrong.it.outcome, wrong.st.writes.length, seq(wrong.h)], ['STATE_CONFLICT', 0, [`GET sub_activity/${SUB}`]]);
    assert.match(wrong.it.detail, /belongs to activity act-000000000000000000001/);
    const none = await run({ ...PROTOCOL, execute: true }, { sub: subDetail({ protocol_info: undefined }) });
    assert.match(none.it.detail, /不带协议/);
    const empty = await run({ ...PROTOCOL, execute: true }, { protocolBody: { has_signed: false, protocol_info: { protocol_content: '' } } });
    assert.deepEqual([empty.it.outcome, empty.st.writes.length], ['STATE_CONFLICT', 0]);
    assert.match(empty.it.detail, /协议文本是空的/);
});

test('protocol: a platform that answers ok without signing → ACCEPTED_UNVERIFIED with the recheck read; one that says no → FAILED; a lagging read is read again', async () => {
    const ignored = await run({ ...PROTOCOL, execute: true }, { ignore: true });
    assert.deepEqual([ignored.it.outcome, ignored.st.writes.length, ignored.out.exitCode], ['ACCEPTED_UNVERIFIED', 1, 1]);
    assert.deepEqual(ignored.it.readBack.mismatched.map((m) => m.field), ['signed']);
    assert.match(ignored.it.recheck, /activity-sign --what protocol .* --check/);
    const no = await run({ ...PROTOCOL, execute: true }, { writeAnswer: { code: 1001, success: false, msg: '协议已失效' } });
    assert.equal(no.it.outcome, 'FAILED');
    assert.match(no.it.detail, /the platform said no: 协议已失效/);
    const lag = await run({ ...PROTOCOL, execute: true }, { lag: 2 });
    assert.deepEqual([lag.it.outcome, lag.it.readBack.reads, lag.h.sleeps], ['VERIFIED_SUCCESS', 3, [2000, 2000]]);
});

test('execute guarantee: the list is the page\'s (open ones + asked, ascending), ONE POST, read again → VERIFIED_SUCCESS', async () => {
    const x = await run({ ...GUARANTEE, types: '19,23', execute: true }, { guarantees: [req(11, 2, true), req(19, 1, false, 150), req(23, 2, false), req(28, 0, false)] });
    assert.deepEqual(seq(x.h), [`GET sub_activity/${SUB}`, `GET sub_activity/${SUB}/seller_guarantee`, `POST sub_activity/${SUB}/seller_guarantee`, `GET sub_activity/${SUB}/seller_guarantee`]);
    assert.deepEqual(x.st.writes[0].body, { enable_list: [11, 19, 23] });
    assert.deepEqual([x.it.outcome, x.out.exitCode, x.it.readBack.matched.sort()], ['VERIFIED_SUCCESS', 0, ['type19', 'type23']]);
    assert.deepEqual(x.it.answer.dataKeys, ['result']);
    assert.deepEqual(x.it.state.guarantee.before, [{ type: 19, upToStandard: false }, { type: 23, upToStandard: false }]);
    assert.deepEqual(x.it.state.guarantee.after, [{ type: 19, upToStandard: true }, { type: 23, upToStandard: true }]);
    assert.equal('undo' in x.it, false);
});

test('guarantee: all asked ones already open → NO_CHANGE_NEEDED; a type the sub-activity does not show, or a MUST left out → STATE_CONFLICT, nothing sent', async () => {
    const done = await run({ ...GUARANTEE, execute: true }, { guarantees: [req(23, 2, true)] });
    assert.deepEqual([done.it.outcome, done.st.writes.length], ['NO_CHANGE_NEEDED', 0]);
    const hidden = await run({ ...GUARANTEE, types: '11', execute: true }, {});
    assert.deepEqual([hidden.it.outcome, hidden.st.writes.length], ['STATE_CONFLICT', 0]);
    assert.match(hidden.it.detail, /不展示/);
    const must = await run({ ...GUARANTEE, types: '19', execute: true }, {});
    assert.match(must.it.detail, /必须同时开通 23 假一赔四/);
    assert.equal(must.st.writes.length, 0);
});

test('guarantee: a failure row for an asked type is read back all the same — not opened → FAILED with the platform\'s words, opened → OBSERVED_DESIRED_STATE', async () => {
    const failed = await run({ ...GUARANTEE, execute: true }, { failRows: [23] });
    assert.equal(failed.it.outcome, 'FAILED');
    assert.match(failed.it.detail, /refused the object: 23 假一赔四: 尚未满足开通条件; the read-back shows the requested state was not reached/);
    assert.equal(failed.st.writes.length, 1);
    const odd = await run({ ...GUARANTEE, execute: true }, { writeAnswer: ok({ result: [{ type: 23, success: false, message: '处理中' }] }) });
    assert.equal(odd.it.outcome, 'OBSERVED_DESIRED_STATE', 'the platform opened it although a row said no');
});

test('execute delegate-protocol: plan, check, ONE protocal/sign {delegatePlanId}, check again → VERIFIED_SUCCESS; a plan the seller cannot join, no such plan, nothing to sign stop the run', async () => {
    const x = await run({ ...DELEGATE, execute: true }, {});
    assert.deepEqual(seq(x.h), ['POST delegate/info/detail', 'POST delegate/protocal/sign/check', 'POST delegate/protocal/sign', 'POST delegate/protocal/sign/check']);
    assert.deepEqual(x.h.seen[0].body, { planId: PLAN, needProtocol: true });
    assert.deepEqual(x.st.writes[0].body, { delegatePlanId: PLAN });
    assert.deepEqual([x.it.outcome, x.it.readBack.matched, x.it.targetId], ['VERIFIED_SUCCESS', ['signed'], String(PLAN)]);
    const signed = await run({ ...DELEGATE, execute: true }, { planSigned: true });
    assert.deepEqual([signed.it.outcome, signed.st.writes.length], ['NO_CHANGE_NEEDED', 0]);
    const cannot = await run({ ...DELEGATE, execute: true }, { plan: { id: PLAN, planState: 2, canEnroll: false, requireProtocol: true } });
    assert.deepEqual([cannot.it.outcome, cannot.st.writes.length], ['STATE_CONFLICT', 0]);
    assert.match(cannot.it.detail, /canEnroll 不是 true/);
    const none = await run({ ...DELEGATE, execute: true }, { plan: null });
    assert.match(none.it.detail, /has no 长周期计划 700123/);
    assert.deepEqual(seq(none.h), ['POST delegate/info/detail']);
    const nothing = await run({ ...DELEGATE, execute: true }, { plan: { id: PLAN, planState: 2, canEnroll: true, requireProtocol: false } });
    assert.match(nothing.it.detail, /不要求签协议/);
    const ignored = await run({ ...DELEGATE, execute: true }, { ignore: true });
    assert.deepEqual([ignored.it.outcome, ignored.st.writes.length], ['ACCEPTED_UNVERIFIED', 1]);
});

test('usage is checked before anything is read or sent; no form of it goes over direct HTTP; a form takes only its own options', async () => {
    const bad = [{}, { what: 'sign' }, { ...PROTOCOL, 'activity-id': undefined }, { ...PROTOCOL, 'sub-activity-id': 'x' }, { ...PROTOCOL, types: '11' }, { ...PROTOCOL, 'plan-id': '7' },
        { what: 'guarantee', 'sub-activity-id': SUB }, { ...GUARANTEE, types: '5' }, { ...GUARANTEE, types: '11,11' }, { ...GUARANTEE, 'activity-id': ACT }, { ...GUARANTEE, 'plan-id': '7' },
        { what: 'delegate-protocol' }, { ...DELEGATE, 'plan-id': '0' }, { ...DELEGATE, 'plan-id': 'x' }, { ...DELEGATE, 'sub-activity-id': SUB }, { ...DELEGATE, types: '11' }];
    for (const opts of bad) {
        const h = harness(() => { throw new Error('nothing should be sent'); });
        const merged = Object.fromEntries(Object.entries({ ...opts, execute: true }).filter(([, v]) => v !== undefined));
        await assert.rejects(() => cmd.run(merged, h.ctx), usage, JSON.stringify(opts));
        assert.equal(h.seen.length, 0);
    }
    for (const opts of [PROTOCOL, GUARANTEE, DELEGATE]) {
        const h = harness(() => { throw new Error('nothing should be sent'); });
        await assert.rejects(() => cmd.run({ ...opts, execute: true, transport: 'http' }, h.ctx), usage);
        await assert.rejects(() => cmd.run({ ...opts, execute: true }, { ...h.ctx, env: { XHS_TRANSPORT: 'http' } }), usage);
        assert.deepEqual([h.seen.length, h.notes], [0, []]);
    }
});

test('every request of the command is made as activityark', async () => {
    for (const opts of [PROTOCOL, GUARANTEE, DELEGATE]) {
        const p = platform();
        const h = harness(p.handler);
        const apps = [];
        const make = h.ctx.transportFactory;
        h.ctx.transportFactory = (...a) => {
            const t = make(...a);
            const request = t.request.bind(t);
            t.request = (r, o) => { apps.push(o?.app); return request(r, o); };
            return t;
        };
        await cmd.run({ ...opts, execute: true }, h.ctx);
        assert.equal(apps.length, 4);
        assert.deepEqual([...new Set(apps)], ['activityark']);
    }
});

test('through the CLI: bad options exit 2 without touching the browser; the preview needs no browser; the command is listed', async () => {
    const chrome = await fakeChrome();
    try {
        for (const argv of [['activity-sign'], ['activity-sign', '--what', 'protocol'], ['activity-sign', '--what', 'guarantee', '--sub-activity-id', SUB, '--types', '5']]) {
            assert.equal((await cli(argv, { XHS_CDP_ENDPOINT: chrome.endpoint })).code, 2, argv.join(' '));
        }
        const pre = await cli(['activity-sign', '--what', 'delegate-protocol', '--plan-id', String(PLAN)], { XHS_CDP_ENDPOINT: chrome.endpoint });
        assert.equal(pre.code, 0);
        assert.deepEqual(JSON.parse(pre.stdout).items[0].request.body, { delegatePlanId: PLAN });
        assert.equal(chrome.count(), 0);
        assert.match((await cli(['--help'], {})).stdout, /\n  activity-sign /);
        assert.match((await cli(['activity-sign', '--help'], {})).stdout, /NO un-sign/);
    } finally { await chrome.close(); }
});

// ════════ added after the first mutation run (tools/mutate.mjs, 2026-10-13): the cases the tests above did not tell apart ════════

test('judgeGuaranteeOpen: the list that goes in the request is ascending whatever order the open ones and the asked ones come in', () => {
    const g = parseGuarantee({ verify: true, guarantee_requirements: [req(28, 1, true), req(23, 2, true), req(11, 1, false), req(19, 1, false)] });
    const j = judgeGuaranteeOpen({ guarantee: g, wanted: [11, 19] });
    assert.deepEqual([j.ok, j.openNow, j.toOpen, j.enableList], [true, [28, 23], [11, 19], [11, 19, 23, 28]]);
});

test('usage edges: an unknown --what never falls through to another form, and an empty --site is refused', async () => {
    for (const opts of [{ what: 'sign', 'plan-id': String(PLAN) }, { what: 'sign', 'sub-activity-id': SUB, types: '23' }, { what: 'Protocol', 'activity-id': ACT, 'sub-activity-id': SUB }]) {
        const h = harness(() => { throw new Error('nothing should be sent'); });
        await assert.rejects(() => cmd.run({ ...opts, execute: true }, h.ctx), (e) => usage(e) && /--what must be one of protocol, guarantee, delegate-protocol/.test(e.message), JSON.stringify(opts));
        assert.equal(h.seen.length, 0);
    }
    const h = harness(() => { throw new Error('nothing should be sent'); });
    await assert.rejects(() => cmd.run({ ...PROTOCOL, site: '', execute: true }, h.ctx), (e) => usage(e) && /unknown site/.test(e.message));
    assert.equal(h.seen.length, 0);
});

test('the read-back is repeated three times, two seconds apart, when the state does not show: each form', async () => {
    for (const opts of [PROTOCOL, GUARANTEE, DELEGATE]) {
        const x = await run({ ...opts, execute: true }, { ignore: true });
        assert.deepEqual([x.it.outcome, x.it.readBack.reads, x.h.sleeps, x.st.writes.length], ['ACCEPTED_UNVERIFIED', 4, [2000, 2000, 2000], 1], opts.what);
    }
});

test('--check results say executed: false for every form, and the plan\'s fields as the platform gave them (false and 0 are values, absent is unknown)', async () => {
    for (const opts of [PROTOCOL, GUARANTEE, DELEGATE]) assert.equal((await run({ ...opts, check: true }, {})).r.executed, false, opts.what);
    const cannot = await run({ ...DELEGATE, check: true }, { plan: { id: PLAN, planState: 0, canEnroll: false, requireProtocol: false } });
    assert.deepEqual([cannot.r.verdict, cannot.r.plan], ['STATE_CONFLICT', { planState: 0, canEnroll: false, requireProtocol: false }]);
    const nothing = await run({ ...DELEGATE, check: true }, { plan: { id: PLAN, planState: 2, canEnroll: true, requireProtocol: false } });
    assert.deepEqual([nothing.r.verdict, nothing.r.plan], ['STATE_CONFLICT', { planState: 2, canEnroll: true, requireProtocol: false }]);
    const bare = await run({ ...DELEGATE, check: true }, { plan: { id: PLAN } });
    assert.deepEqual(bare.r.plan, { planState: null, canEnroll: null, requireProtocol: null });
});

test('guarantee: a type the sub-activity does not list after the write is not read as opened', async () => {
    const x = await run({ ...GUARANTEE, execute: true }, { dropAfterWrite: true });
    assert.equal(x.it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(x.it.readBack.mismatched.map((m) => [m.field, m.observed]), [['type23', false]]);
    assert.equal(x.st.writes.length, 1);
});

test('the agreement and guarantee checks on their own (not through the registry\'s key list): a stray key, a continue flag, an id, the plan number', () => {
    const good = { activity_id: ACT, sub_activity_id: SUB, action: 1 };
    assert.match(signProtocolProblem({ ...good, extra: 1 }), /extra/);
    assert.match(signProtocolProblem({ ...good, force: true }), /continue anyway/);
    assert.match(signProtocolProblem({ ...good, activity_id: 'x' }), /must be ids/);
    const path = `${PREFIX}/sub_activity/${SUB}/seller_guarantee`;
    assert.match(guaranteeProblem({ enable_list: [11], extra: 1 }, {}, path), /extra/);
    assert.match(guaranteeProblem({ enable_list: [11], ignore_notice: true }, {}, path), /continue anyway/);
    assert.match(delegateSignProblem({ delegatePlanId: PLAN, planId: PLAN }), /planId/);
    assert.match(delegateSignProblem({ delegatePlanId: PLAN, force: true }), /continue anyway/);
    assert.equal(delegateSignProblem({ delegatePlanId: PLAN }), null);
});

test('dry-execute (tools/dry-execute.mjs): each form runs its whole execution path through a transport that lets only reads through — the signing request is refused and reported, nothing reaches the platform', async () => {
    const cases = [
        [['--what', 'protocol', '--activity-id', ACT, '--sub-activity-id', SUB], `POST ${PREFIX}/sign_protocol`, { activity_id: ACT, sub_activity_id: SUB, action: 1 }],
        [['--what', 'guarantee', '--sub-activity-id', SUB, '--types', '23'], `POST ${PREFIX}/sub_activity/${SUB}/seller_guarantee`, { enable_list: [23] }],
        [['--what', 'delegate-protocol', '--plan-id', String(PLAN)], `POST ${PREFIX}/delegate/protocal/sign`, { delegatePlanId: PLAN }],
    ];
    for (const [argv, refusedRequest, body] of cases) {
        const p = platform();
        const r = await dryExecute({ mod: cmd, argv, env: {}, note: () => {}, makeTransport: transportOf(p.handler) });
        assert.equal(r.error, null, argv.join(' '));
        assert.deepEqual(r.refused, [refusedRequest], argv.join(' '));
        assert.equal(p.st.writes.length, 0, 'nothing reached the platform');
        assert.equal(r.result.items[0].outcome, 'INDETERMINATE');
        assert.deepEqual(r.result.items[0].request.body, body);
    }
    // already signed: the command's own verdict, no send attempted
    const done = platform({ signed: true });
    const r = await dryExecute({ mod: cmd, argv: ['--what', 'protocol', '--activity-id', ACT, '--sub-activity-id', SUB], env: {}, note: () => {}, makeTransport: transportOf(done.handler) });
    assert.deepEqual([r.refused, r.result.items[0].outcome], [[], 'NO_CHANGE_NEEDED']);
});
