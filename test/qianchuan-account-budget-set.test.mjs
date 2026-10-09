import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as accountBudgetSet from '../src/commands/qianchuan/account-budget-set.mjs';
import {
    MODE_INFINITE, MODE_PERDAY, PAGE_MIN_YUAN, PAGE_STEP_YUAN, PATHS, SETTING_ID, budgetBody, pageRules, requestOf, stateOf, targetValue,
} from '../src/commands/qianchuan/account-budget-set.mjs';
import {
    AAVID, GFVERSION, OTHER_AAVID, OTHER_SHOP, SHOP, assertSignedPost, lostConnection, pageFactory, raw, runCommand, seenOf,
} from './qianchuan-plan-helpers.mjs';
import { identityAnswer } from './qianchuan-write-helpers.mjs';

// The write `qianchuan account-budget-set` against a fake 千川 platform behind the REAL page transport (qianchuan-write-helpers.mjs). The fake answers only in
// shapes the page's code reads (the write: status_code and a truthy data = done) or the captures show (get-account-budget: accountBudget { budget, deliveryStatus,
// budgetMode } and ecpWarningNotices; get-remain-update-times: { remainNum }). The request FIDELITY is checked against the header's own code: POST
// update-account-budget, account in the query only, { accountBudget: { budget: <yuan × 100000 as an integer> | "", budgetMode: 0 | -1 } }, the page's qc-* signature.
// Every number here is made up.

const NAME = 'account-budget-set';
const READ = `GET ${PATHS.read}`;
const REMAIN = `GET ${PATHS.remaining}`;
const WRITE = `POST ${PATHS.update}`;

/** The fake platform's state: the account's budget (1/100000 yuan, digits) and mode, the remaining changes, what the write does. */
const fresh = (write = 'ok', over = {}) => ({
    budget: '0', budgetMode: -1, deliveryStatus: '0', remain: '20', write, lag: 0, bodies: [], reads: 0, shop: SHOP, ...over,
});

const budgetAnswer = (s) => ({
    status_code: 0, message: 'success',
    data: {
        accountBudget: { budget: s.budget, deliveryStatus: s.deliveryStatus, budgetMode: s.budgetMode },
        ecpWarningNotices: { 2: { hasConfig: false, hasWarn: false, advBudgetBalanceInsufficientCounts: '0' } },
        ...(s.jobs === undefined ? {} : { budgetJobs: s.jobs }),
    },
});

function platform(s) {
    let pending = null;
    let lagLeft = 0;
    const apply = (body) => {
        const b = body.accountBudget;
        const next = { budgetMode: b.budgetMode, budget: b.budgetMode === -1 ? '0' : String(b.budget) };
        if (s.lag > 0) { pending = next; lagLeft = s.lag; } else Object.assign(s, next);
    };
    return ({ url, body }) => {
        const p = url.pathname;
        if (p === '/ad/api/v1/account/user/info') return identityAnswer({ shop: s.shop, aavid: url.searchParams.get('aavid') });
        if (p === PATHS.read) {
            s.reads += 1;
            if (s.readBroken) return s.readBroken(s.reads);
            if (pending !== null) {
                if (lagLeft > 0) lagLeft -= 1;
                else { Object.assign(s, pending); pending = null; }
            }
            return budgetAnswer(s);
        }
        if (p === PATHS.remaining) return s.remainBroken ?? { status_code: 0, message: 'ok', data: { remainNum: s.remain } };
        if (p === PATHS.update) {
            s.bodies.push(body);
            switch (s.write) {
                case 'wall': return raw({ sent: true, status: 429, text: '{}', headerNames: [] });
                case 'login': return { status_code: 40101, message: '登录信息已失效，请重新登录' };
                case 'refuse': return { status_code: 40001, message: `今日修改次数已用完 ${s.shop}` };
                case 'ignored': return { status_code: 0, message: 'success', data: {} };
                case 'lost': apply(body); throw lostConnection();
                case 'empty': apply(body); return raw({ sent: true, status: 200, text: '', contentType: 'application/json', headerNames: [] });
                case 'nodata': apply(body); return { status_code: 0, message: 'success' };
                case 'falsedata': apply(body); return { status_code: 0, message: 'success', data: false };
                default: apply(body); return { status_code: 0, message: 'success', data: {} };
            }
        }
        return { status_code: 999, message: `unexpected ${p}` };
    };
}

async function go(argv, s, { env = {}, csrf = null, tabs } = {}) {
    const factory = pageFactory(platform(s), { csrf, ...(tabs === undefined ? {} : { tabs }) });
    const r = await runCommand(argv, accountBudgetSet, NAME, factory, { env });
    assert.equal(factory.closed, factory.made, `every transport that was made was closed (${argv.join(' ')})`);
    return { ...r, factory, seen: seenOf(factory), state: s };
}
const item = (r) => r.json().items[0];
const writes = (r) => r.factory.sent.filter((x) => x.path === PATHS.update);
const noSecrets = (r) => assert.doesNotMatch(r.out + r.err, new RegExp(`${AAVID}|${SHOP}|${OTHER_SHOP}`));

test('targetValue / requestOf: "unlimited" or plain yuan with at most two decimals (five for --from), exact units; everything else is a usage error', () => {
    assert.deepEqual(targetValue('unlimited', { label: 'x' }), { mode: MODE_INFINITE, text: 'unlimited', units: null });
    assert.deepEqual(targetValue('1500.5', { label: 'x' }), { mode: MODE_PERDAY, text: '1500.5', units: 150050000 });
    assert.deepEqual(targetValue('1500.50', { label: 'x' }), { mode: MODE_PERDAY, text: '1500.5', units: 150050000 });
    assert.deepEqual(targetValue('0', { label: 'x', from: true }), { mode: MODE_PERDAY, text: '0', units: 0 });
    assert.equal(targetValue('99.12345', { label: 'x', from: true }).units, 9912345);
    for (const bad of ['0', '-5', '1e3', '12.345', '1000000000', 'Unlimited', 'none', ' 100', '100元', '']) {
        assert.throws(() => targetValue(bad, { label: '--to' }), /usage|must be|decimals|greater than 0|maximum|plain digits/i, JSON.stringify(bad));
    }
    assert.deepEqual(requestOf({ to: '2000', from: 'unlimited' }), { to: targetValue('2000', { label: 'x' }), from: targetValue('unlimited', { label: 'x' }) });
    assert.throws(() => requestOf({}), /--to is required/);
    assert.throws(() => requestOf({ to: '' }), /--to is required/);
});

test('budgetBody is the header\'s literal body: { accountBudget: { budget, budgetMode } } — an integer of 1/100000 yuan with 0, or "" with -1', () => {
    assert.equal(JSON.stringify(budgetBody(targetValue('1500.5', { label: 'x' }))), '{"accountBudget":{"budget":150050000,"budgetMode":0}}');
    assert.equal(JSON.stringify(budgetBody(targetValue('unlimited', { label: 'x' }))), '{"accountBudget":{"budget":"","budgetMode":-1}}');
    for (const [yuan, units] of [['0.07', 7000], ['1.15', 115000], ['1000', 100000000], ['999999999.99', 99999999999000]]) {
        assert.equal(budgetBody(targetValue(yuan, { label: 'x' })).accountBudget.budget, units, yuan);
    }
    assert.throws(() => budgetBody({ mode: MODE_PERDAY, units: null }), /needs its units/);
    // the guard on the units: whole, safe and above 0 — a body for 0 or a fraction of a unit is never built
    for (const units of [0, -5, 1.5, NaN, Number.MAX_SAFE_INTEGER + 2]) assert.throws(() => budgetBody({ mode: MODE_PERDAY, units }), /needs its units/, String(units));
    assert.equal(budgetBody({ mode: MODE_PERDAY, units: 1 }).accountBudget.budget, 1, 'the smallest unit is a budget');
});

test('stateOf: unlimited for -1, the yuan text for 0, a block for any other mode; budgetJobs is counted; a wrong shape is SCHEMA_MISMATCH', () => {
    assert.equal(stateOf(budgetAnswer(fresh()), 'x').value, 'unlimited');
    const set = stateOf(budgetAnswer(fresh('ok', { budget: '150050000', budgetMode: 0 })), 'x');
    assert.deepEqual([set.value, set.block, set.budgetUnits, set.scheduledChanges], ['1500.5', null, '150050000', null]);
    const total = stateOf(budgetAnswer(fresh('ok', { budget: '150050000', budgetMode: 1 })), 'x');
    assert.deepEqual([total.value, total.budgetModeName], [null, 'TOTAL']);
    assert.match(total.block, /budget mode is TOTAL \(budgetMode 1\)/);
    assert.match(stateOf(budgetAnswer(fresh('ok', { budgetMode: 7 })), 'x').block, /budget mode is unknown \(budgetMode 7\)/);
    // an unknown NEGATIVE mode is not "unlimited": only -1 is
    const negative = stateOf(budgetAnswer(fresh('ok', { budgetMode: -2 })), 'x');
    assert.deepEqual([negative.value, negative.budgetMode], [null, -2]);
    assert.match(negative.block, /budget mode is unknown \(budgetMode -2\)/);
    assert.equal(stateOf(budgetAnswer(fresh('ok', { jobs: [{}, {}] })), 'x').scheduledChanges, 2);
    assert.throws(() => stateOf(budgetAnswer(fresh('ok', { jobs: {} })), 'x'), /SCHEMA_MISMATCH.*"budgetJobs"/);
    assert.throws(() => stateOf(budgetAnswer(fresh('ok', { budget: 150 })), 'x'), /SCHEMA_MISMATCH.*"budget"/);
    assert.throws(() => stateOf({ status_code: 0, data: {} }, 'x'), /SCHEMA_MISMATCH.*"accountBudget"/);
});

test('pageRules: the header\'s minimum of 1000 yuan and its step of 100 yuan from a current daily budget, computed exactly — advice only', () => {
    const cur = (yuan) => ({ value: yuan, budgetUnits: String(Math.round(Number(yuan) * 1e5)) });
    assert.deepEqual(pageRules(targetValue('1500', { label: 'x' }), { value: 'unlimited' }), { minYuan: 1000, minChangeYuan: 100, belowMinimum: false, changeBelowMinimum: false });
    assert.equal(pageRules(targetValue('999.99', { label: 'x' }), { value: 'unlimited' }).belowMinimum, true);
    assert.equal(pageRules(targetValue('1000', { label: 'x' }), { value: 'unlimited' }).belowMinimum, false);
    assert.equal(pageRules(targetValue('1599.99', { label: 'x' }), cur('1500')).changeBelowMinimum, true);
    assert.equal(pageRules(targetValue('1600', { label: 'x' }), cur('1500')).changeBelowMinimum, false);
    assert.equal(pageRules(targetValue('1400.01', { label: 'x' }), cur('1500')).changeBelowMinimum, true, 'a decrease counts by its size');
    assert.equal(pageRules(targetValue('1500', { label: 'x' }), cur('1500')).changeBelowMinimum, false, 'no change is not a small change');
    assert.equal(pageRules(targetValue('unlimited', { label: 'x' }), cur('1500')).belowMinimum, false);
    assert.deepEqual([PAGE_MIN_YUAN, PAGE_STEP_YUAN], [1000, 100]);
});

test('a preview reads the account budget and the remaining changes, writes nothing, and shows the request with the exact amount', async () => {
    const r = await go(['--to', '1500.5'], fresh());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, [READ, REMAIN]);
    assert.deepEqual(writes(r), []);
    const res = r.json();
    assert.deepEqual([res.executed, res.overall, res.platformWrites, res.command], [false, 'PREVIEW_ONLY', 0, NAME]);
    assert.deepEqual([item(r).targetId, item(r).currentValue, item(r).desiredValue, item(r).outcome], [SETTING_ID, 'unlimited', '1500.5', 'PREVIEW']);
    assert.deepEqual(res.request, { method: 'POST', path: PATHS.update, query: { aavid: '<digits>', gfversion: GFVERSION }, body: { accountBudget: { budget: 150050000, budgetMode: 0 } } });
    assert.deepEqual([res.to, res.requestedUnits], ['1500.5', 150050000]);
    assert.deepEqual(res.state, { value: 'unlimited', budgetMode: -1, budgetModeName: 'INFINITE', deliveryStatus: 0, deliveryStatusName: 'ENABLE', scheduledChanges: null, remainingUpdates: 20 });
    assert.deepEqual(res.pageRules, { minYuan: 1000, minChangeYuan: 100, belowMinimum: false, changeBelowMinimum: false });
    assert.equal(res.evidence.grade, 'B');
    assert.equal(res.evidence.seenOnTheWire, false);
    assert.doesNotMatch(r.err, /no identity check was requested/, 'a preview says nothing about identity');
    assert.doesNotMatch(r.err, /scheduled budget change/, 'an answer without budgetJobs has no scheduled changes to mention');
    const none = await go(['--to', '1500.5'], fresh('ok', { jobs: [] }));
    assert.equal(none.json().state.scheduledChanges, 0);
    assert.doesNotMatch(none.err, /scheduled budget change/, 'an empty list of scheduled changes is nothing to mention');
    assert.equal(SETTING_ID, 'account-daily-budget');
    noSecrets(r);
});

test('already at the requested value: NO_CHANGE_NEEDED, no request, no write even with --execute — and no warning about the day\'s changes for a run that uses none', async () => {
    const pre = await go(['--to', 'unlimited'], fresh());
    assert.equal(item(pre).outcome, 'NO_CHANGE_NEEDED');
    assert.equal(pre.json().request, undefined);
    const spent = await go(['--to', 'unlimited', '--execute'], fresh('ok', { remain: '0' }));
    assert.equal(spent.code, 0, spent.err);
    assert.equal(item(spent).outcome, 'NO_CHANGE_NEEDED');
    assert.equal(spent.json().state.remainingUpdates, 0);
    assert.doesNotMatch(spent.err, /budget changes left/, 'nothing is sent, so nothing is "likely to be refused"');
    const set = fresh('ok', { budget: '150000000', budgetMode: 0 });
    const real = await go(['--to', '1500.00', '--execute'], set);
    assert.equal(real.code, 0, real.err);
    assert.equal(item(real).outcome, 'NO_CHANGE_NEEDED');
    assert.deepEqual(writes(real), []);
    assert.equal(real.json().platformWrites, 0);
    assert.deepEqual(set.bodies, []);
});

test('set a daily budget for real, with the identity check first: identity, state, remaining, conflict re-read, ONE write, read-back — VERIFIED_SUCCESS and the way back', async () => {
    const s = fresh();
    const r = await go(['--to', '1500.5', '--from', 'unlimited', '--execute', '--expect-shop-id', SHOP, '--expect-aavid', AAVID], s);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, ['GET /ad/api/v1/account/user/info', READ, REMAIN, READ, WRITE, READ]);
    assert.deepEqual(r.factory.ledger.map((l) => l.purpose), ['identity-precheck', 'request', 'request', 'request', 'write', 'request']);
    assert.deepEqual([s.budget, s.budgetMode], ['150050000', 0]);
    const res = r.json();
    assert.deepEqual([res.overall, res.platformWrites, item(r).outcome, item(r).observedValue], ['VERIFIED', 1, 'VERIFIED_SUCCESS', '1500.5']);
    assert.deepEqual(res.restore, [{ targetId: SETTING_ID, to: 'unlimited', from: '1500.5' }]);
    assert.equal(res.transport.identity.verdict, 'MATCH');
    assert.match(res.note, /request: what was sent/);
    assert.equal(res.readBack, undefined, 'one read was enough: nothing about reads is printed');
    assert.deepEqual(r.waits, []);
    noSecrets(r);
});

test('THE REQUEST FIDELITY: POST, the account in the query only, Content-Type and the page\'s qc-* signature over the exact body text; X-CSRFToken when the page has the cookie', async () => {
    const r = await go(['--to', '2000', '--execute'], fresh());
    assert.equal(r.code, 0, r.err);
    const [w] = writes(r);
    assert.equal(writes(r).length, 1);
    assert.equal(w.method, 'POST');
    assert.equal(w.path, '/ad/api/v1/account/agw/daily-budget/update-account-budget');
    assert.deepEqual(w.query, { aavid: AAVID, gfversion: GFVERSION });
    assertSignedPost(w);
    assert.equal(w.body, '{"accountBudget":{"budget":200000000,"budgetMode":0}}');
    assert.equal(JSON.parse(w.body).aavid, undefined, 'the account is in the query only');
    const off = await go(['--to', 'unlimited', '--execute'], fresh('ok', { budget: '200000000', budgetMode: 0 }));
    assert.equal(off.code, 0, off.err);
    assert.equal(writes(off)[0].body, '{"accountBudget":{"budget":"","budgetMode":-1}}');
    assert.deepEqual([off.state.budgetMode, off.state.budget], [-1, '0']);
    assert.equal(item(off).outcome, 'VERIFIED_SUCCESS');
    const withCookie = await go(['--to', '2000', '--execute'], fresh(), { csrf: 'fake-csrf-token-1' });
    const h = writes(withCookie)[0].headers;
    assert.deepEqual(h.map(([k]) => k), ['Content-Type', 'qc-date', 'qc-key', 'qc-auth', 'X-CSRFToken']);
    assert.equal(h[4][1], 'fake-csrf-token-1');
    assert.doesNotMatch(withCookie.out + withCookie.err, /fake-csrf-token-1/, 'the token never reaches the output');
    const named = await go(['--to', '2000', '--execute', '--aavid', OTHER_AAVID], fresh());
    assert.deepEqual(writes(named)[0].query, { aavid: OTHER_AAVID, gfversion: GFVERSION });
});

test('another login: exit 79 and NOTHING else is sent; without --expect-* a real write says so once and still goes out', async () => {
    const s = fresh('ok', { shop: OTHER_SHOP });
    const r = await go(['--to', '2000', '--execute', '--expect-shop-id', SHOP], s);
    assert.equal(r.code, 79);
    assert.deepEqual(r.seen, ['GET /ad/api/v1/account/user/info']);
    assert.deepEqual(s.bodies, []);
    const plain = await go(['--to', '2000', '--execute'], fresh());
    assert.equal(plain.code, 0, plain.err);
    assert.match(plain.err, /no identity check was requested for this write/);
    assert.equal(plain.json().transport.identity.verdict, 'NOT_CHECKED');
});

test('the approved current value: --from that still holds is written (an exact amount: 1500.00 is 1500); one that no longer holds is STATE_CONFLICT and nothing is sent', async () => {
    const ok = await go(['--to', '2000', '--from', '1500.00', '--execute'], fresh('ok', { budget: '150000000', budgetMode: 0 }));
    assert.equal(ok.code, 0, ok.err);
    assert.equal(item(ok).outcome, 'VERIFIED_SUCCESS');
    for (const from of ['1500.00001', 'unlimited', '1400']) {
        const s = fresh('ok', { budget: '150000000', budgetMode: 0 });
        const r = await go(['--to', '2000', '--from', from, '--execute'], s);
        assert.equal(r.code, 1, from);
        assert.equal(item(r).outcome, 'STATE_CONFLICT', from);
        assert.deepEqual(s.bodies, [], from);
        assert.deepEqual(writes(r), [], from);
    }
    // the value changes between the first read and the re-read just before sending: STATE_CONFLICT, nothing sent
    const s = fresh('ok', { readBroken: (n) => (n === 1 ? budgetAnswer({ ...fresh(), budget: '150000000', budgetMode: 0 }) : budgetAnswer({ ...fresh(), budget: '160000000', budgetMode: 0 })) });
    const raced = await go(['--to', '2000', '--from', '1500', '--execute'], s);
    assert.equal(item(raced).outcome, 'STATE_CONFLICT');
    assert.deepEqual(s.bodies, []);
});

test('the platform refuses: FAILED with its own words (an id it repeats is masked), the read-back confirms nothing moved, ONE write, no way back and no waiting', async () => {
    const r = await go(['--to', '2000', '--execute'], fresh('refuse'));
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'FAILED');
    assert.match(item(r).detail, /the platform refused this write and said why: status_code 40001 — 今日修改次数已用完 <digits>/);
    assert.equal(writes(r).length, 1);
    assert.deepEqual(r.json().restore, []);
    assert.deepEqual(r.waits, [], 'a refused write is not waited for');
    noSecrets(r);
});

test('a lost answer, an empty 200, an answer without data, a false data and an accepted-but-ignored write: each the outcome its evidence earns, never VERIFIED_SUCCESS where it is not', async () => {
    const lost = await go(['--to', '2000', '--execute'], fresh('lost'));
    assert.equal(item(lost).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(lost.err, /OUTCOME_UNKNOWN/);
    assert.equal(writes(lost).length, 1);
    assert.deepEqual(lost.json().restore, [{ targetId: SETTING_ID, to: 'unlimited', from: '2000' }]);
    const empty = await go(['--to', '2000', '--execute'], fresh('empty'));
    assert.equal(item(empty).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(item(empty).detail, /the answer is not JSON \(HTTP 200, 0 bytes\)/);
    for (const mode of ['nodata', 'falsedata']) {
        const r = await go(['--to', '2000', '--execute'], fresh(mode));
        assert.equal(item(r).outcome, 'OBSERVED_DESIRED_STATE', mode);
        assert.match(r.json().anomalies.join('; '), /data is empty/, mode);
        assert.notEqual(r.json().overall, 'VERIFIED', mode);
    }
    const ignored = await go(['--to', '2000', '--execute'], fresh('ignored'));
    assert.equal(item(ignored).outcome, 'ACCEPTED_UNVERIFIED');
    assert.equal(ignored.code, 1);
    assert.deepEqual(ignored.waits, [2500, 4000, 6000], 'the read-back waited for a change that never came — reads only');
    assert.equal(writes(ignored).length, 1, 'the write is never repeated');
    assert.equal(ignored.json().readBack.reads, 4);
});

test('a read-back that lags: the account still shows the old value at first; read again after 2.5 s and then shows it — VERIFIED_SUCCESS after two reads, ONE write', async () => {
    const s = fresh('ok', { lag: 1 });
    const r = await go(['--to', '2000', '--execute'], s);
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(r.waits, [2500]);
    assert.deepEqual(r.json().readBack, { reads: 2 });
    assert.equal(writes(r).length, 1);
    assert.deepEqual(r.seen, [READ, REMAIN, WRITE, READ, READ], 'no --from: no re-read before the write; two reads after it');
});

test('a wall in the write\'s answer: exit 76, INDETERMINATE, the write was sent; the login words: exit 77; a request the page could not start: FAILED notSent', async () => {
    const wall = await go(['--to', '2000', '--execute'], fresh('wall'));
    assert.equal(wall.code, 76);
    assert.equal(item(wall).outcome, 'INDETERMINATE');
    assert.equal(wall.json().stop.requestSent, true);
    assert.equal(wall.seen.at(-1), WRITE);
    const login = await go(['--to', '2000', '--execute'], fresh('login'));
    assert.equal(login.code, 77);
    assert.equal(login.json().stop.kind, 'login');
    const s = fresh();
    const factory = pageFactory((req) => (req.url.pathname === PATHS.update ? raw({ sent: false, error: 'could not create the request' }) : platform(s)(req)));
    const r = await runCommand(['--to', '2000', '--execute'], accountBudgetSet, NAME, factory);
    assert.equal(r.code, 1);
    assert.equal(r.json().items[0].outcome, 'FAILED');
    assert.equal(r.json().items[0].notSent, true);
    assert.equal(r.json().platformWrites, 0);
    assert.equal(factory.closed, factory.made);
});

test('a mode other than daily or unlimited BLOCKS the run: FAILED, nothing sent — even when the number equals the request, and for an unknown negative mode', async () => {
    for (const [mode, budget] of [[1, '200000000'], [7, '0'], [-2, '0']]) {
        const s = fresh('ok', { budget, budgetMode: mode });
        const r = await go(['--to', '2000', '--execute'], s);
        assert.equal(r.code, 1, `mode ${mode}`);
        assert.equal(item(r).outcome, 'FAILED', `mode ${mode}`);
        assert.match(item(r).detail, /blocked \(the account's budget mode is/, `mode ${mode}`);
        assert.deepEqual(s.bodies, [], `mode ${mode}`);
        const pre = await go(['--to', '2000'], fresh('ok', { budget, budgetMode: mode }));
        assert.match(pre.err, /no target would be written|nothing would be sent|blocked/i, `mode ${mode} preview`);
    }
});

test('the page\'s rules are advice: an amount under 1000 yuan and a change under 100 yuan are SENT, with the advice in the result; 0 changes left and scheduled changes are said', async () => {
    const small = await go(['--to', '999', '--execute'], fresh());
    assert.equal(small.code, 0, small.err);
    assert.equal(writes(small).length, 1);
    assert.equal(small.json().pageRules.belowMinimum, true);
    const step = await go(['--to', '1550', '--execute'], fresh('ok', { budget: '150000000', budgetMode: 0 }));
    assert.equal(writes(step).length, 1);
    assert.equal(step.json().pageRules.changeBelowMinimum, true);
    const none = await go(['--to', '2000'], fresh('ok', { remain: '0' }));
    assert.equal(none.json().state.remainingUpdates, 0);
    assert.match(none.err, /0 budget changes left for today/);
    const jobs = await go(['--to', '2000'], fresh('ok', { jobs: [{ id: 'x' }] }));
    assert.equal(jobs.json().state.scheduledChanges, 1);
    assert.match(jobs.err, /1 scheduled budget change\(s\)/);
});

test('the way back: the run\'s restore entry, given back as --to / --from, is executed by the same command and verified', async () => {
    const s = fresh('ok', { budget: '150000000', budgetMode: 0 });
    const first = await go(['--to', 'unlimited', '--execute'], s);
    assert.equal(item(first).outcome, 'VERIFIED_SUCCESS');
    const [back] = first.json().restore;
    assert.deepEqual(back, { targetId: SETTING_ID, to: '1500', from: 'unlimited' });
    const again = await go(['--to', back.to, '--from', back.from, '--execute'], s);
    assert.equal(again.code, 0, again.err);
    assert.equal(item(again).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual([s.budget, s.budgetMode], ['150000000', 0]);
});

test('a read that is not the captured shape is SCHEMA_MISMATCH before any write; after the write it leaves the write sent and never verified', async () => {
    const before = fresh('ok', { readBroken: () => ({ status_code: 0, message: 'ok', data: { accountBudget: { budget: 'lots', budgetMode: 0 } } }) });
    const r = await go(['--to', '2000', '--execute'], before);
    assert.equal(r.code, 1);
    assert.match(r.err, /SCHEMA_MISMATCH/);
    assert.deepEqual(before.bodies, []);
    const remain = fresh('ok', { remainBroken: { status_code: 0, message: 'ok', data: {} } });
    const r2 = await go(['--to', '2000', '--execute'], remain);
    assert.equal(r2.code, 1);
    assert.match(r2.err, /SCHEMA_MISMATCH.*remainNum/);
    assert.deepEqual(remain.bodies, []);
    const after = fresh('ok', { readBroken: (n) => (n >= 3 ? { status_code: 0, message: 'ok', data: [] } : budgetAnswer(fresh())) });
    const r3 = await go(['--to', '2000', '--execute'], after);
    assert.equal(after.bodies.length, 1, 'the write went out once');
    assert.notEqual(item(r3).outcome, 'VERIFIED_SUCCESS');
    assert.equal(r3.json().platformWrites, 1);
});

test('usage errors come before anything is made or sent: no transport, no request — every one exits 2', async () => {
    for (const argv of [
        [], ['--to', ''], ['--to', '0'], ['--to', '-100'], ['--to', '1e4'], ['--to', '1000.001'], ['--to', '1000000000'], ['--to', 'none'],
        ['--to', '2000', '--from', 'x'], ['--to', '2000', '--from', '-1'], ['--to', '2000', '--id', '1'], ['--to', '2000', '--agreement', 'a.json'],
        ['--to', '2000', '--aavid', 'x1'], ['--to', '2000', '--transport', 'http'], ['--to', '2000', '--bogus'],
    ]) {
        const s = fresh();
        const factory = pageFactory(platform(s));
        const r = await runCommand(argv, accountBudgetSet, NAME, factory);
        assert.equal(r.code, 2, `${argv.join(' ')}: ${r.err.slice(0, 200)}`);
        if (argv.includes('--id') || argv.includes('--agreement')) assert.match(r.err, /unknown option --(id|agreement)/, 'no target id and no agreement file: the one target is the account');
        assert.equal(factory.made, 0, `${argv.join(' ')}: no transport`);
        assert.deepEqual(factory.sent, [], `${argv.join(' ')}: nothing sent`);
    }
});

test('DY_TRANSPORT=http never turns this write into an HTTP write; two tabs on two accounts without --aavid are refused before anything is sent', async () => {
    const r = await go(['--to', '2000', '--execute'], fresh(), { env: { DY_TRANSPORT: 'http' } });
    assert.equal(r.code, 0, r.err);
    assert.equal(r.factory.made, 1);
    const s = fresh();
    const two = await go(['--to', '2000', '--execute'], s, { tabs: { candidates: 2, accounts: 2 } });
    assert.equal(two.code, 2);
    assert.match(two.err, /different advertiser accounts/);
    assert.deepEqual(two.factory.sent, []);
    const named = await go(['--to', '2000', '--execute', '--aavid', AAVID], fresh(), { tabs: { candidates: 2, accounts: 2 } });
    assert.equal(named.code, 0, named.err);
});

test('--help says what the command changes, the request and its units, the page\'s rules as advice, the limits, the availability, no HTTP and the way back', async () => {
    const r = await runCommand(['--help'], accountBudgetSet, NAME, pageFactory(platform(fresh())));
    assert.equal(r.code, 0);
    assert.match(r.out, /^dy qianchuan account-budget-set — /);
    assert.match(r.out, /WRITE: a preview unless --execute/);
    assert.match(r.out, /caps what ALL of the account's\s+bidding plans/);
    assert.match(r.out, /1\/100000 yuan/);
    assert.match(r.out, /「次日生效」.*not offered/s);
    assert.match(r.out, /advice, not\s+a gate/);
    assert.match(r.out, /今日剩余修改次数/);
    assert.match(r.out, /real execution NOT authorized/);
    assert.match(r.out, /http is refused/);
    assert.match(r.out, /Restore:/);
});
