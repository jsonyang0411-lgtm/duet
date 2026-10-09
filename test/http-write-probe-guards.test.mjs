import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { NAME_PREFIX, evaluateGuards, isEmptyAnswer, makeSender, stateFromListRow } from '../tools/http-write-probe.mjs';
import { planStateFrom } from '../src/commands/qianchuan/plan-state.mjs';
import { beijingDate } from '../src/read.mjs';
import { DyError } from '../src/errors.mjs';
import {
    A, AAVID, B, BUDGET_PATH, COOKIE_CANARY, DETAIL_PATH, GFVERSION, IDENTITY_PATH, LIST_PATH, NAME, ON, OTHER_AAVID, SHOP, TOKEN_PATH, UNITS_300, detailOf, pathsOf, run, scenario, testPlan, writesOf,
} from './http-write-probe-helpers.mjs';

// Every guard that stands between the command line and the one write: each refuses with NOTHING written (a spy on the platform sees no POST to the budget endpoint), exits with its own code, names the
// guard in the report, and — when the platform was asked anything at all — leaves a report that says so. The platform is a fake behind the real HTTP transport.

const guardNamed = (r, name) => r.report.guards.find((g) => g.name === name);
const refused = (r, ...names) => assert.deepEqual(r.report.guards.filter((g) => !g.ok).map((g) => g.name), names);
const noWrite = (r) => {
    assert.deepEqual(writesOf(r.state), [], 'the business write was never sent');
    assert.equal(r.report.verdict, 'NOT_SENT');
    assert.equal(r.report.businessWritesHandedOver, 0);
    assert.equal(r.report.write, null);
    assert.equal(r.report.restore.needed, 'no');
};

// ---- who the session is

test('identity: another shop than the baseline file\'s → IDENTITY_MISMATCH (79), and the platform was asked that one question only', async () => {
    const scn = scenario({ state: { identity: 'other-shop' } });
    const r = await run(scn.argv(), scn);
    assert.equal(r.code, 79);
    assert.deepEqual(pathsOf(scn.state), [`GET ${IDENTITY_PATH}`]);
    noWrite(r);
    assert.equal(r.report.error.code, 'IDENTITY_MISMATCH');
    assert.equal(r.report.error.stage, 'session+identity');
    assert.match(r.err + r.out, /not the one expected|IDENTITY_MISMATCH/);
    assert.doesNotMatch(r.everything, new RegExp(`${SHOP}|${AAVID}`));
});

test('identity: the platform answering for another advertiser than the account the request carried → 79 as well', async () => {
    const scn = scenario({ state: { identity: 'other-aavid' } });
    const r = await run(scn.argv(), scn);
    assert.equal(r.code, 79);
    assert.deepEqual(pathsOf(scn.state), [`GET ${IDENTITY_PATH}`]);
    noWrite(r);
});

test('identity: the baseline file names another aavid than the session\'s account → MISMATCH (the platform echoes the session\'s), not a pass', async () => {
    const scn = scenario();
    fs.writeFileSync(scn.baselineFile, JSON.stringify({ shopId: SHOP, aavid: OTHER_AAVID }), { mode: 0o600 });
    const r = await run(scn.argv(), scn);
    assert.equal(r.code, 79);
    assert.deepEqual(pathsOf(scn.state), [`GET ${IDENTITY_PATH}`]);
    noWrite(r);
});

test('identity: an answer without the shop id cannot be checked → IDENTITY_UNVERIFIABLE (1), never a pass; an empty answer the same', async () => {
    for (const identity of ['no-shop', 'empty']) {
        const scn = scenario({ state: { identity } });
        const r = await run(scn.argv(), scn);
        assert.equal(r.code, 1, identity);
        assert.equal(r.report.error.code, 'IDENTITY_UNVERIFIABLE', identity);
        assert.deepEqual(pathsOf(scn.state), [`GET ${IDENTITY_PATH}`], identity);
        noWrite(r);
    }
});

test('identity: a wall (76) or a login that is gone (77) stops the run at once — one request, report written, no exit 79 or 1', async () => {
    for (const [identity, code, stop] of [['wall', 76, 'wall'], ['login', 77, 'login']]) {
        const scn = scenario({ state: { identity } });
        const r = await run(scn.argv(), scn);
        assert.equal(r.code, code, identity);
        assert.equal(r.report.stop, stop);
        assert.deepEqual(pathsOf(scn.state), [`GET ${IDENTITY_PATH}`]);
        noWrite(r);
    }
});

test('identity: the baseline file\'s ids are compared with what the platform returned — and only a MATCH for BOTH the shop id and the aavid lets the run go on', async () => {
    const scn = scenario();
    const r = await run(scn.argv(), scn);
    assert.equal(r.code, 0);
    assert.deepEqual(r.report.identity, { verdict: 'MATCH', checked: ['shopId', 'advertiserId'], via: 'http', endpoint: 'GET /ad/api/v1/account/user/info' });
    assert.equal(guardNamed(r, 'identity-match').ok, true);
});

// ---- the session

test('session: no file → exit 2 before any request, and no report (nothing was asked of the platform)', async () => {
    const scn = scenario({ session: false });
    const r = await run(scn.argv(), scn);
    assert.equal(r.code, 2);
    assert.match(r.out + r.err, /NO_SESSION_FILE|no session file/);
    assert.deepEqual(scn.state.seen, []);
    assert.equal(r.report, null);
    assert.match(r.out, /report: none \(nothing was asked of the platform\)/);
});

test('session: a file other users can open is refused (exit 2) before any request', async () => {
    const scn = scenario();
    fs.chmodSync(scn.sessionFile, 0o644);
    const r = await run(scn.argv(), scn);
    assert.equal(r.code, 2);
    assert.match(r.out + r.err, /SESSION_FILE_PERMISSIONS|can be opened by other users/);
    assert.deepEqual(scn.state.seen, []);
    assert.doesNotMatch(r.everything, new RegExp(COOKIE_CANARY));
});

test('session: no cookie for the site → exit 77 (a login that is not there), nothing requested', async () => {
    const scn = scenario({ session: { cookies: [] } });
    const r = await run(scn.argv(), scn);
    assert.equal(r.code, 77);
    assert.deepEqual(scn.state.seen, []);
    assert.equal(r.report, null);
});

test('session: the account is in the session or the run stops with exit 2 (nothing is asked): a session without an aavid names no account', async () => {
    const scn = scenario({ session: { context: { gfversion: GFVERSION } } });
    const r = await run(scn.argv(), scn);
    assert.equal(r.code, 2);
    assert.match(r.out + r.err, /no advertiser account/);
    assert.deepEqual(scn.state.seen, []);
});

test('session: the front-end version (gfversion) is required — the page\'s request always has one — after the identity check, before the plan is read', async () => {
    const scn = scenario({ session: { context: { aavid: AAVID } } });
    const r = await run(scn.argv(), scn);
    assert.equal(r.code, 2);
    assert.deepEqual(pathsOf(scn.state), [`GET ${IDENTITY_PATH}`], 'only the identity read');
    refused(r, 'account-and-version');
    assert.match(guardNamed(r, 'account-and-version').detail, /no gfversion/);
    noWrite(r);
});

test('the session comes from the file only: the page transport and Chrome are not reachable from this tool (no tab, no CDP)', async () => {
    const scn = scenario();
    const r = await run(scn.argv(), scn);
    assert.equal(r.code, 0);
    for (const call of scn.state.seen) assert.ok(call.headers.cookie, `${call.path} carried the session's cookies`);
    // the debugging port named in the environment is a closed port: had the tool tried a tab it would have failed loudly
    assert.equal(scn.env.DY_CDP_ENDPOINT, 'http://127.0.0.1:9');
});

// ---- the plan

const planRun = async (over, { detail } = {}) => {
    const scn = scenario({ plans: { [A]: testPlan(over) }, state: detail === undefined ? {} : { detail } });
    return { scn, r: await run(scn.argv(), scn) };
};

test('the prefix is the one the acceptance runs give their PLANS — DY验收计划 (tools/acceptance-qc-run1.mjs: TEST_PLAN_PREFIX) — spelled out by code point', () => {
    assert.equal(NAME_PREFIX, '\u0044\u0059\u9a8c\u6536\u8ba1\u5212');
    assert.equal(NAME_PREFIX, 'DY验收计划');
});

test('the plan must be a test plan: a name that does not start with DY验收计划 is refused (exit 2) — also the names the acceptance runs give their other objects — and the name is not repeated anywhere', async () => {
    for (const name of ['测试计划A', ' DY验收计划', 'dy验收计划', `x${NAME_PREFIX}`, '', 'REAL-PLAN-NAME-9999', 'DY验收', 'DY验收包X-1001', 'DY验收图1-1001', 'DY验收图文-1001', 'DY验收计']) {
        const { scn, r } = await planRun({ name });
        assert.equal(r.code, 2, JSON.stringify(name));
        refused(r, 'name-prefix');
        noWrite(r);
        assert.deepEqual(pathsOf(scn.state), [`GET ${IDENTITY_PATH}`, `GET ${DETAIL_PATH}`]);
        // (a name that is a piece of the prefix is in the guard's own sentence, which names the prefix)
        if (name !== '' && !NAME_PREFIX.includes(name.trim())) assert.doesNotMatch(r.everything, new RegExp(name.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), 'the name of a plan that is not a test plan is not repeated');
    }
    const { r } = await planRun({ name: `${NAME_PREFIX}任意后缀` });
    assert.equal(r.code, 0, 'any name that STARTS with the prefix is a test plan');
});

test('the plan must be paused: a plan that is on is refused; so is a switch in a state this tool cannot classify', async () => {
    for (const over of [{ ...ON }, { adOptType: 2 }, { adOptType: 5 }]) {
        const { scn, r } = await planRun(over);
        assert.equal(r.code, 2, JSON.stringify(over));
        refused(r, 'switch-off');
        noWrite(r);
        assert.equal(writesOf(scn.state).length, 0);
    }
});

test('the plan must read the --from budget exactly: another budget, the budget as a number, no budget → refused', async () => {
    for (const budget of ['40000000', '29999999', '30000001', '0', undefined]) {
        const { r } = await planRun({ budget });
        assert.equal(r.code, 2, String(budget));
        assert.ok(r.report.guards.some((g) => !g.ok && g.name === 'budget-is-from'), String(budget));
        noWrite(r);
    }
    const scn = scenario();
    const r = await run(scn.argv([], { from: '300.00' }), scn);
    assert.equal(r.code, 0, '300.00 is the 300 the plan reads');
});

test('the budget must be a daily budget the platform does not lock, on a plan that is not deleted', async () => {
    const cases = [
        [{ budgetMode: 1 }, 'daily-budget', /TOTAL/], [{ budgetMode: -1 }, 'daily-budget', /INFINITE/], [{ budgetModeView: 1001 }, 'daily-budget', /DeliveryPackage7Day/],
        [{ adDeliveryType: 4, adDeliveryName: '已删除' }, 'daily-budget', /deleted/],
        [{ budgetEditable: false, budgetLockMessage: '审核中不可修改' }, 'budget-edit-unlocked', /locks the daily budget edit/],
    ];
    for (const [over, name, pattern] of cases) {
        const { r } = await planRun(over);
        assert.equal(r.code, 2, JSON.stringify(over));
        assert.match(guardNamed(r, name).detail, pattern);
        assert.equal(guardNamed(r, name).ok, false);
        noWrite(r);
    }
});

test('every guard of the plan is evaluated: a plan that is wrong in three ways is refused for all three', async () => {
    const { r } = await planRun({ name: '别人的计划', ...ON, budget: '40000000' });
    assert.equal(r.code, 2);
    refused(r, 'name-prefix', 'switch-off', 'budget-is-from');
    assert.match(r.out, /guard refused: name-prefix/);
    assert.match(r.out, /guard refused: switch-off/);
});

test('the plan must exist: the platform\'s words for an unknown plan are a refusal of the guard, not a crash; no fallback to the list for a business error', async () => {
    const scn = scenario({ plans: { [B]: testPlan() } });
    const r = await run(scn.argv(), scn);
    assert.equal(r.code, 2);
    refused(r, 'plan-exists', 'name-prefix', 'switch-off', 'budget-is-from', 'daily-budget', 'budget-edit-unlocked');
    assert.match(guardNamed(r, 'plan-exists').detail, /计划不存在/);
    assert.deepEqual(pathsOf(scn.state), [`GET ${IDENTITY_PATH}`, `GET ${DETAIL_PATH}`], 'a business error of the detail is not the empty form: the list is not asked');
    noWrite(r);
    assert.equal(r.report.preRead[0].outcome, 'failed');
});

test('a detail read that fails any other way — an HTML page, an error status, a platform error — ends the run at the guard, without asking the list', async () => {
    for (const detail of ['html', 'status403', 'error']) {
        const scn = scenario({ state: { detail } });
        const r = await run(scn.argv(), scn);
        assert.equal(r.code, 2, detail);
        assert.deepEqual(pathsOf(scn.state), [`GET ${IDENTITY_PATH}`, `GET ${DETAIL_PATH}`], detail);
        assert.equal(guardNamed(r, 'plan-exists').ok, false);
        noWrite(r);
    }
});

test('a wall or a login problem in the detail read stops everything at once (76 / 77): the list is not asked, nothing is retried', async () => {
    for (const [detail, code, stop] of [['wall', 76, 'wall'], ['login', 77, 'login']]) {
        const scn = scenario({ state: { detail } });
        const r = await run(scn.argv(), scn);
        assert.equal(r.code, code, detail);
        assert.equal(r.report.stop, stop);
        assert.deepEqual(pathsOf(scn.state), [`GET ${IDENTITY_PATH}`, `GET ${DETAIL_PATH}`]);
        noWrite(r);
    }
});

test('an empty detail answer that carries the platform\'s verification header is a wall, not "the signature being enforced": the list is not asked, exit 76', async () => {
    const scn = scenario({ state: { detail: 'empty-verify' } });
    const r = await run(scn.argv(), scn);
    assert.equal(r.code, 76);
    assert.equal(r.report.stop, 'wall');
    assert.deepEqual(pathsOf(scn.state), [`GET ${IDENTITY_PATH}`, `GET ${DETAIL_PATH}`]);
    noWrite(r);
});

// ---- the plan table's list, when (and only when) the detail answers in the empty form

test('when the detail answers HTTP 200 with no body — how this platform answered it without the page signature — the plan is read from the plan table\'s list instead, and the report says so', async () => {
    const scn = scenario({ state: { detail: 'empty' } });
    const r = await run(scn.argv(), scn);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.report.preRead, [
        { source: 'detail', outcome: 'empty-answer', httpStatus: 200, bodyBytes: 0 },
        { source: 'list', outcome: 'read', view: 'product', bid: 'custom', page: 1 },
    ]);
    assert.equal(r.report.plan.source, 'list');
    assert.equal(r.report.plan.nameStartsWithPrefix, true);
    assert.deepEqual(pathsOf(scn.state), [
        `GET ${IDENTITY_PATH}`, `GET ${DETAIL_PATH}`, `HEAD ${TOKEN_PATH}`, `POST ${LIST_PATH}`, `POST ${BUDGET_PATH}`, `POST ${LIST_PATH}`,
    ]);
    assert.equal(r.report.readAfter.source, 'list');
    assert.equal(r.report.verdict, 'ACCEPTED_AND_APPLIED');
    const [first, second] = scn.state.seen.filter((c) => c.path === LIST_PATH);
    assert.deepEqual(first.body, second.body, 'the read after asks for the same page of the same view as the first read');
    assert.equal(first.body.mar_goal, 1);
    assert.equal(first.body.page_size, 100);
    assert.equal(first.query.aavid, AAVID);
    const today = beijingDate(0);
    assert.deepEqual([first.body.start_time, first.body.end_time], [`${today} 00:00:00`, `${today} 23:59:59`], 'the data window is today, Beijing time, as the page asks');
});

test('--detail-only: the empty detail answer is a refusal of the guard — campaign-detail\'s request or nothing — and the list is never asked; a detail that answers is read as usual', async () => {
    const scn = scenario({ state: { detail: 'empty' } });
    const r = await run(scn.argv(['--detail-only']), scn);
    assert.equal(r.code, 2);
    assert.deepEqual(pathsOf(scn.state), [`GET ${IDENTITY_PATH}`, `GET ${DETAIL_PATH}`], 'no token step, no list request');
    assert.deepEqual(r.report.preRead, [{ source: 'detail', outcome: 'empty-answer', httpStatus: 200, bodyBytes: 0 }]);
    assert.equal(guardNamed(r, 'plan-exists').ok, false);
    assert.match(guardNamed(r, 'plan-exists').detail, /not JSON \(HTTP 200, 0 bytes\)/);
    assert.deepEqual(r.report.answers.map((a) => [a.request, a.status, a.bodyBytes]), [[`GET ${DETAIL_PATH}`, 200, 0]], 'the empty body is on the record');
    noWrite(r);
    const fine = scenario();
    const f = await run(fine.argv(['--detail-only']), fine);
    assert.equal(f.code, 0, f.err);
    assert.equal(f.report.plan.source, 'detail');
});

test('the list is searched view by view until the plan is found: a plan in the 全店托管 放量 view takes four list requests, the read after only the one', async () => {
    const scn = scenario({ plans: { [A]: testPlan({ view: 'shop', smartBidType: 7 }) }, state: { detail: 'empty' } });
    const r = await run(scn.argv(), scn);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.report.preRead.at(-1), { source: 'list', outcome: 'read', view: 'shop', bid: 'nobid', page: 1 });
    const lists = scn.state.seen.filter((c) => c.path === LIST_PATH);
    assert.deepEqual(lists.map((c) => [c.body.uniPromShopView, c.body.smartBidType]), [[1, 0], [1, 7], [2, 0], [2, 7], [2, 7]]);
    assert.equal(r.report.plan.kind, 'product');
    assert.equal(r.report.verdict, 'ACCEPTED_AND_APPLIED');
});

test('a plan the list does not hold either is not found: the guards refuse, nothing is written', async () => {
    const scn = scenario({ state: { detail: 'empty', list: 'norow' } });
    const r = await run(scn.argv(), scn);
    assert.equal(r.code, 2);
    assert.equal(guardNamed(r, 'plan-exists').ok, false);
    assert.match(guardNamed(r, 'plan-exists').detail, /not found over HTTP/);
    assert.equal(scn.state.seen.filter((c) => c.path === LIST_PATH).length, 4, 'all four views were asked');
    assert.deepEqual(r.report.preRead.at(-1), { source: 'list', outcome: 'not-found' });
    noWrite(r);
});

test('a wall in the list read stops everything (76); a broken list answer is a refusal of the guard; nothing is written either way', async () => {
    const wall = scenario({ state: { detail: 'empty', list: 'wall' } });
    const w = await run(wall.argv(), wall);
    assert.equal(w.code, 76);
    assert.equal(w.report.stop, 'wall');
    assert.equal(wall.state.seen.filter((c) => c.path === LIST_PATH).length, 1, 'one list request, then nothing');
    noWrite(w);
    const broken = scenario({ state: { detail: 'empty', list: 'broken' } });
    const b = await run(broken.argv(), broken);
    assert.equal(b.code, 2);
    assert.equal(guardNamed(b, 'plan-exists').ok, false);
    noWrite(b);
});

test('a plan found through the list is judged by the same guards: wrong name, on, another budget, locked → refused', async () => {
    for (const [over, name] of [[{ name: '别人的计划' }, 'name-prefix'], [{ ...ON }, 'switch-off'], [{ budget: '40000000' }, 'budget-is-from'], [{ budgetEditable: false, budgetLockMessage: '锁定' }, 'budget-edit-unlocked'], [{ budgetMode: 1 }, 'daily-budget']]) {
        const scn = scenario({ plans: { [A]: testPlan(over) }, state: { detail: 'empty' } });
        const r = await run(scn.argv(), scn);
        assert.equal(r.code, 2, JSON.stringify(over));
        assert.equal(guardNamed(r, name).ok, false, name);
        noWrite(r);
    }
});

// ---- the guards as functions

const detailState = (over = {}) => planStateFrom(detailOf(A, testPlan(over)), A, 'x');
const ok = (g) => g.map((x) => [x.name, x.ok]);

test('evaluateGuards: all six at once, in a fixed order, with a reason for each', () => {
    const g = evaluateGuards(detailState(), { planId: A, fromUnits: 30000000 });
    assert.deepEqual(ok(g), [['plan-exists', true], ['name-prefix', true], ['switch-off', true], ['budget-is-from', true], ['daily-budget', true], ['budget-edit-unlocked', true]]);
    assert.ok(g.every((x) => typeof x.detail === 'string' && x.detail !== ''));
    assert.deepEqual(ok(evaluateGuards(detailState({ ...ON }), { planId: A, fromUnits: 30000000 })).filter(([, v]) => !v), [['switch-off', false]]);
    assert.deepEqual(ok(evaluateGuards(null, { planId: A, fromUnits: 30000000, why: 'because' })).map(([, v]) => v), [false, false, false, false, false, false]);
    assert.equal(evaluateGuards(null, { planId: A, fromUnits: 1, why: 'because' })[0].detail, 'because');
    assert.deepEqual(ok(evaluateGuards(undefined, { planId: A, fromUnits: 1 })).map(([, v]) => v), [false, false, false, false, false, false]);
});

test('evaluateGuards: the state must be for the plan asked about; the prefix is the exact prefix; the budget compares units, not text', () => {
    assert.equal(evaluateGuards(detailState(), { planId: B, fromUnits: 30000000 })[0].ok, false);
    assert.equal(evaluateGuards(detailState({ name: 'DY验' }), { planId: A, fromUnits: 30000000 })[1].ok, false);
    assert.equal(evaluateGuards(detailState({ name: 'DY验收' }), { planId: A, fromUnits: 30000000 })[1].ok, false, 'the prefix of the other objects of the acceptance runs is not a plan\'s');
    assert.equal(evaluateGuards(detailState({ name: 'DY验收计划' }), { planId: A, fromUnits: 30000000 })[1].ok, true);
    assert.equal(evaluateGuards(detailState({ name: null }), { planId: A, fromUnits: 30000000 })[1].ok, false);
    assert.equal(evaluateGuards(detailState({ budget: '0030000000' }), { planId: A, fromUnits: 30000000 })[3].ok, true, 'leading zeros are not a different budget');
    assert.equal(evaluateGuards(detailState(), { planId: A, fromUnits: 30000001 })[3].ok, false);
    assert.match(evaluateGuards(detailState({ budget: 30000000 }), { planId: A, fromUnits: 30000000 })[3].detail, /not a string of digits|"budget"/);
});

test('stateFromListRow reads a row of the plan table strictly: what is missing or odd is null, and the guard that needs it fails', () => {
    const row = { id: A, name: NAME, marGoal: 1, smartBidType: 0, adOptType: 1, adDeliveryType: 5, budget: UNITS_300, budgetMode: 0, budgetModeView: 0, operation: { budgetEditOperation: { editable: true, msg: '' } } };
    const s = stateFromListRow(row);
    assert.deepEqual([s.id, s.switch, s.budget, s.budgetMode, s.deleted, s.budgetEditable, s.kind], [A, 'off', UNITS_300, 0, false, true, 'product']);
    assert.deepEqual(ok(evaluateGuards(s, { planId: A, fromUnits: 30000000 })).every(([, v]) => v), true);
    const bare = stateFromListRow({ id: A });
    assert.deepEqual([bare.name, bare.adOptType, bare.budget, bare.budgetEditable, bare.deleted], [null, null, null, null, false]);
    assert.match(bare.switch, /unknown/);
    const failing = ok(evaluateGuards(bare, { planId: A, fromUnits: 30000000 })).filter(([, v]) => !v).map(([n]) => n);
    assert.deepEqual(failing, ['name-prefix', 'switch-off', 'budget-is-from', 'daily-budget'], 'a row without a budget, a name, a switch or a mode passes none of them');
    assert.equal(stateFromListRow({ ...row, budget: 30000000 }).budget, null, 'a budget that is not a string of digits is no budget');
    assert.equal(stateFromListRow({ ...row, budget: '0030000000' }).budget, '30000000');
    assert.equal(stateFromListRow({ ...row, adDeliveryType: 4 }).deleted, true);
    const locked = stateFromListRow({ ...row, operation: { budgetEditOperation: { editable: false, msg: `账号 ${AAVID} 被锁` } } });
    assert.equal(locked.budgetEditable, false);
    assert.doesNotMatch(locked.budgetLockedBecause, new RegExp(AAVID), 'the platform\'s words are masked, as the detail\'s are');
});

// ---- the sender: the only way a request of the probe reaches the transport

const fakeInner = (answers = []) => {
    const seen = [];
    return { seen, async request(req) { seen.push(req); return answers.shift() ?? { sent: true, status: 200, text: '{}' }; } };
};
const req = (method, path) => ({ method, url: `https://qianchuan.jinritemai.com${path}?aavid=1` });

test('the sender passes the plan read, the list read and ONE write; anything else is refused before the transport is asked', async () => {
    const inner = fakeInner();
    const sender = makeSender(inner);
    await sender.request(req('GET', DETAIL_PATH));
    await sender.request(req('POST', LIST_PATH));
    assert.equal(sender.writes, 0);
    await sender.request(req('POST', BUDGET_PATH));
    assert.equal(sender.writes, 1);
    assert.equal(inner.seen.length, 3);
    for (const [method, path] of [['POST', '/ad/api/pmc/v1/batch_update_operation'], ['POST', '/ad/api/pmc/v1/ad/name/update'], ['GET', BUDGET_PATH], ['DELETE', DETAIL_PATH], ['POST', DETAIL_PATH], ['GET', LIST_PATH], ['POST', '/ad/api/v1/account/user/info']]) {
        await assert.rejects(sender.request(req(method, path)), (e) => e.code === 'PROBE_REFUSED_REQUEST' && e.exitCode === 2, `${method} ${path}`);
    }
    assert.equal(inner.seen.length, 3, 'the transport was asked three times and no more');
});

test('the sender refuses a SECOND write before the transport is asked — also when the first one failed or never answered', async () => {
    const inner = fakeInner();
    inner.request = async (r) => { inner.seen.push(r); throw new DyError('BOOM', 'the first write threw'); };
    const sender = makeSender(inner);
    await assert.rejects(sender.request(req('POST', BUDGET_PATH)), /the first write threw/);
    await assert.rejects(sender.request(req('POST', BUDGET_PATH)), (e) => e.code === 'PROBE_SECOND_WRITE');
    assert.equal(inner.seen.length, 1);
    assert.equal(sender.writes, 1);
});

test('a halted sender sends nothing more, whatever it is asked (a wall or a login problem was met)', async () => {
    const inner = fakeInner();
    const sender = makeSender(inner);
    sender.halt('a wall was met');
    sender.halt('a second reason is ignored');
    await assert.rejects(sender.request(req('GET', DETAIL_PATH)), (e) => e.code === 'PROBE_HALTED' && /a wall was met/.test(e.message));
    await assert.rejects(sender.request(req('POST', BUDGET_PATH)), (e) => e.code === 'PROBE_HALTED');
    assert.equal(inner.seen.length, 0);
    assert.equal(sender.writes, 0);
});

test('the sender keeps what each answer looked like, and isEmptyAnswer knows the form of the signature being enforced: 2xx, sent, not one byte', async () => {
    const inner = fakeInner([{ sent: true, status: 200, text: '' }, { sent: true, status: 200, text: '{"a":1}' }]);
    const sender = makeSender(inner);
    await sender.request(req('GET', DETAIL_PATH));
    assert.equal(isEmptyAnswer(sender.raw[0]), true);
    await sender.request(req('GET', DETAIL_PATH));
    assert.equal(isEmptyAnswer(sender.raw[1]), false);
    assert.equal(sender.raw[1].bytes, 7);
    const base = { sent: true, status: 200, bytes: 0, redirect: false, incomplete: false };
    assert.equal(isEmptyAnswer(base), true);
    assert.equal(isEmptyAnswer({ ...base, status: 204 }), true);
    for (const bad of [{ status: 199 }, { status: 300 }, { status: 403 }, { status: 500 }, { bytes: 1 }, { bytes: null }, { sent: false }, { redirect: true }, { incomplete: true }]) assert.equal(isEmptyAnswer({ ...base, ...bad }), false, JSON.stringify(bad));
    assert.equal(isEmptyAnswer(null), false);
    assert.equal(isEmptyAnswer(undefined), false);
});
