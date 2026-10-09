import { test } from 'node:test';
import assert from 'node:assert/strict';
import { main } from '../src/cli.mjs';
import * as balance from '../src/commands/qianchuan/balance.mjs';
import * as budget from '../src/commands/qianchuan/budget.mjs';
import { fakeFetch, run as runHttp, sessionAt } from './http-helpers.mjs';

// 千川 account commands: balance and budget. The platform is a stand-in; every id, amount and count here is made up.

// A transport that answers from a handler and records what was asked.
function fakeTransport(handler, pageContext = { aavid: '777', gfversion: '1.0.0.1' }) {
    const sent = [];
    let closed = 0;
    let made = 0;
    return {
        sent,
        get closed() { return closed; },
        get made() { return made; }, // how many transports the command asked for: a usage error must come before the first
        make: () => {
            made += 1;
            return {
                async request(req) {
                    sent.push(req);
                    const out = handler(req, sent.length);
                    const text = typeof out === 'string' ? out : JSON.stringify(out);
                    return { sent: true, status: 200, text, responseURL: req.url, signing: {} };
                },
                async evaluate() { return pageContext; },
                close() { closed += 1; },
            };
        },
    };
}

async function run(argv, fake, extra = {}) {
    const out = [];
    const err = [];
    const code = await main(argv, {
        stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) }, env: {}, makeTransport: fake?.make,
        commands: COMMANDS, ...extra,
    });
    return { code, out: out.join(''), err: err.join(''), json: () => JSON.parse(out.join('')) };
}

const COMMANDS = { qianchuan: { balance, budget } };
const q = (req) => Object.fromEntries(new URL(req.url).searchParams);
const pathOf = (req) => new URL(req.url).pathname;

// ---------------------------------------------------------------------------------------------------------- balance

const BALANCE_PATH = '/ad/api/v1/account/finance/get-adv-balance';
const BALANCE_PATH_UNDERSCORE = '/ad/api/v1/account/finance/get_adv_balance';
const TOTAL_PATH = '/ad/api/v1/account/home/total-balance';

const infos = () => ({
    9: { total: '98765432109876543', valid: '98765432109876543', frozen: '0', advBalanceType: 9 },
    1: { total: '1234567', valid: '1234500', frozen: '67', advBalanceType: 1 },
    12: { total: '0', valid: '0', advBalanceType: 12, balanceDetails: [] },
    17: { valid: '5', advBalanceType: 17 },
    99: { total: '7', valid: '7', frozen: '0', advBalanceType: 99 },
});
const balanceAnswer = (balanceInfos = infos()) => ({ data: { balanceInfos }, status_code: 0, message: 'success' });
const totalAnswer = (over = {}) => ({
    data: {
        totalBalance: '111', totalBalanceValid: '111', totalBalanceFrozen: '0', totalGrantBalance: '0', totalNonGrantBalance: '111',
        totalOrderBalance: '0', totalBrandBalanceValid: '0', totalBrandBalanceFrozen: '0',
        ecpWarningNotices: { 1: { hasConfig: false, hasWarn: true, advBudgetBalanceInsufficientCounts: '3' } }, ...over,
    },
    status_code: 0, message: 'success',
});
const balanceHandler = (req) => (pathOf(req) === TOTAL_PATH ? totalAnswer() : balanceAnswer());

test('qianchuan balance: the page\'s two GET requests, rows by code with the front end\'s names, amounts kept as strings', async () => {
    const fake = fakeTransport(balanceHandler);
    const r = await run(['qianchuan', 'balance'], fake);
    assert.equal(r.code, 0, r.err);
    assert.equal(fake.sent.length, 2);
    for (const req of fake.sent) {
        assert.equal(req.method, 'GET');
        assert.equal(req.body, null);
        assert.deepEqual(q(req), { aavid: '777', gfversion: '1.0.0.1' }, 'only the account query; nothing the page SDK adds');
    }
    assert.deepEqual(fake.sent.map(pathOf), [BALANCE_PATH, TOTAL_PATH]);
    const res = r.json();
    assert.equal(res.command, 'balance');
    assert.equal(res.form, 'dash');
    assert.deepEqual(res.sections, ['types', 'summary']);
    assert.deepEqual(res.types.map((x) => [x.advBalanceType, x.name]), [
        [1, 'AccountGeneral'], [9, 'BiddingPromotionTotal'], [12, 'Commission'], [17, 'RecentExpiringCommission'], [99, null],
    ]);
    const byCode = Object.fromEntries(res.types.map((x) => [x.advBalanceType, x]));
    assert.deepEqual(byCode[1], { advBalanceType: 1, name: 'AccountGeneral', total: '1234567', valid: '1234500', frozen: '67', balanceDetails: null });
    assert.equal(byCode[9].total, '98765432109876543', 'an amount above 2^53 is not squeezed through a double');
    assert.equal(typeof byCode[9].total, 'string');
    assert.deepEqual(byCode[12].balanceDetails, [], 'the platform\'s own (empty) list is kept, not dropped');
    assert.equal(byCode[17].total, null, 'a missing amount is null, not "0"');
    assert.equal(byCode[17].frozen, null);
    assert.equal(byCode[12].total, '0', 'a real zero stays "0"');
    assert.equal(res.summary.totalBalance, '111');
    assert.equal(res.summary.totalGrantBalance, '0');
    assert.deepEqual(res.summary.warnings, [{ configType: 1, configTypeName: 'AdvertiserBalance', hasConfig: false, hasWarn: true, insufficientCount: 3 }]);
    assert.match(res.amounts, /unit not verified/);
    assert.equal(fake.closed, 1, 'the transport is always closed');
});

test('qianchuan balance: --form underscore sends the other spelling of the same request; --only narrows to one request', async () => {
    const fake = fakeTransport(balanceHandler);
    const r = await run(['qianchuan', 'balance', '--form', 'underscore', '--only', 'types'], fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(fake.sent.map(pathOf), [BALANCE_PATH_UNDERSCORE]);
    assert.deepEqual(r.json().sections, ['types']);
    assert.equal(r.json().summary, undefined);
    const only = fakeTransport(balanceHandler);
    const t = await run(['qianchuan', 'balance', '--only', 'summary'], only);
    assert.equal(t.code, 0, t.err);
    assert.deepEqual(only.sent.map(pathOf), [TOTAL_PATH]);
    assert.equal(t.json().types, undefined);
});

test('qianchuan balance: --aavid overrides the tab; no gfversion is invented when the page has none', async () => {
    const fake = fakeTransport(balanceHandler, { aavid: '777', gfversion: null });
    const r = await run(['qianchuan', 'balance', '--only', 'types', '--aavid', '888'], fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(q(fake.sent[0]), { aavid: '888' }, 'no gfversion when the page has none: nothing invented');
});

test('qianchuan balance: an EMPTY balanceInfos map is SCHEMA_MISMATCH — every captured answer listed the account\'s types, so it must never read as "no balance"', async () => {
    for (const argv of [
        ['qianchuan', 'balance', '--only', 'types'],
        ['qianchuan', 'balance', '--only', 'types', '--raw'],
        ['qianchuan', 'balance', '--only', 'types', '--form', 'underscore'],
        ['qianchuan', 'balance'],
    ]) {
        const fake = fakeTransport(() => balanceAnswer({}));
        const r = await run(argv, fake);
        assert.equal(r.code, 1, argv.join(' '));
        assert.match(r.err, /SCHEMA_MISMATCH.*"balanceInfos" is an empty object, but every captured answer listed the account's balance types/, argv.join(' '));
        assert.equal(r.out, '', `${argv.join(' ')}: nothing is printed as a result`);
        assert.equal(fake.sent.length, 1, `${argv.join(' ')}: the run stops at the refused section`);
        assert.equal(fake.closed, 1, `${argv.join(' ')}: the transport is closed after a refusal too`);
    }
    // one type row is enough: the refusal is about the empty map only, not a demand for particular codes
    const one = await run(['qianchuan', 'balance', '--only', 'types'], fakeTransport(() => balanceAnswer({ 9: { valid: '0', advBalanceType: 9 } })));
    assert.equal(one.code, 0, one.err);
    assert.deepEqual(one.json().types.map((x) => x.advBalanceType), [9]);
});

test('qianchuan balance: every enum name is the front end\'s (captured bundle), and the 11 codes of the captured account each come back with theirs', async () => {
    assert.deepEqual({ ...balance.ADV_BALANCE_TYPES }, {
        1: 'AccountGeneral', 2: 'AccountBidding', 3: 'AccountBrand', 4: 'SharedGrantBidding', 5: 'SharedWalletGeneral',
        6: 'SharedWalletBidding', 7: 'SharedWalletBrand', 8: 'SharedWalletTotal', 9: 'BiddingPromotionTotal',
        10: 'BiddingGeneralAccountTotal', 11: 'AccountTotal', 12: 'Commission', 13: 'RefundFeeSubsidy', 14: 'UserPlanCoupons',
        15: 'SharedWalletBiddingPromotionTotal', 16: 'GoodDirectPay', 17: 'RecentExpiringCommission', 18: 'RecentExpiringRefundFeeSubsidy',
    });
    const captured = [1, 2, 3, 9, 10, 11, 12, 13, 16, 17, 18];
    const answer = balanceAnswer(Object.fromEntries(captured.map((c) => [c, { valid: '0', total: '0', advBalanceType: c }])));
    const r = await run(['qianchuan', 'balance', '--only', 'types'], fakeTransport(() => answer));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().types.map((x) => [x.advBalanceType, x.name]), captured.map((c) => [c, balance.ADV_BALANCE_TYPES[c]]));
    assert.equal(r.json().types.some((x) => x.name === null), false, 'no captured code is left without a name');
});

test('qianchuan balance: an answer that is not the seen shape is SCHEMA_MISMATCH (exit 1), never a balance of nothing', async () => {
    const cases = [
        ['balanceInfos missing', () => ({ data: {}, status_code: 0, message: 'success' }), /"balanceInfos" is missing/],
        ['balanceInfos is a list', () => balanceAnswer([]), /"balanceInfos" is a list, not an object/],
        ['data missing', () => ({ status_code: 0, message: 'success' }), /"data" is missing/],
        ['advBalanceType disagrees with its key', () => balanceAnswer({ 9: { valid: '1', advBalanceType: 10 } }), /balanceInfos\.9\.advBalanceType is 10, not 9/],
        ['key is not a code', () => balanceAnswer({ total: { valid: '1', advBalanceType: 1 } }), /not a balance type code/],
        ['entry is not an object', () => balanceAnswer({ 1: 'x' }), /balanceInfos\.1 is not an object/],
        ['amount is a number, not a digit string', () => balanceAnswer({ 1: { valid: 12, advBalanceType: 1 } }), /"valid" is a number, not a string of digits/],
        ['amount has a decimal point', () => balanceAnswer({ 1: { valid: '12.5', advBalanceType: 1 } }), /"valid" is "12\.5", not a string of digits/],
        ['valid missing', () => balanceAnswer({ 1: { total: '1', advBalanceType: 1 } }), /"valid" is missing/],
        ['balanceDetails is not a list', () => balanceAnswer({ 12: { valid: '1', advBalanceType: 12, balanceDetails: {} } }), /balanceDetails is not a list/],
    ];
    for (const [name, answer, message] of cases) {
        const r = await run(['qianchuan', 'balance', '--only', 'types'], fakeTransport(answer));
        assert.equal(r.code, 1, name);
        assert.match(r.err, /SCHEMA_MISMATCH/, name);
        assert.match(r.err, message, name);
        assert.equal(r.out, '', `${name}: nothing is printed as a result`);
    }
    const totals = [
        ['totalBalance missing', () => ({ data: { totalBalanceValid: '1' }, status_code: 0, message: 'success' }), /"totalBalance" is missing/],
        ['totalBalance not digits', () => totalAnswer({ totalBalance: '1e5' }), /"totalBalance" is "1e5"/],
        ['ecpWarningNotices is a list', () => totalAnswer({ ecpWarningNotices: [] }), /"ecpWarningNotices" is a list/],
        ['a warning entry is not an object', () => totalAnswer({ ecpWarningNotices: { 1: 3 } }), /ecpWarningNotices\.1 is not an object/],
        ['hasWarn is not a boolean', () => totalAnswer({ ecpWarningNotices: { 1: { hasWarn: 'yes' } } }), /"hasWarn" is "yes", not true\/false/],
        ['a warning count no double holds exactly', () => totalAnswer({ ecpWarningNotices: { 1: { hasConfig: false, hasWarn: false, advBudgetBalanceInsufficientCounts: '9007199254740993' } } }), /"advBudgetBalanceInsufficientCounts" \(9007199254740993\) is not a count this tool can hold exactly/],
    ];
    for (const [name, answer, message] of totals) {
        const r = await run(['qianchuan', 'balance', '--only', 'summary'], fakeTransport(answer));
        assert.equal(r.code, 1, name);
        assert.match(r.err, message, name);
    }
});

test('qianchuan balance: a missing warning block is unknown (null), not "no warnings"', async () => {
    const answer = totalAnswer();
    delete answer.data.ecpWarningNotices;
    const r = await run(['qianchuan', 'balance', '--only', 'summary'], fakeTransport(() => answer));
    assert.equal(r.code, 0, r.err);
    assert.equal(r.json().summary.warnings, null);
    const none = await run(['qianchuan', 'balance', '--only', 'summary'], fakeTransport(() => totalAnswer({ ecpWarningNotices: {} })));
    assert.equal(none.code, 0, none.err);
    assert.equal(none.json().summary.warnings, null, 'an EMPTY map says nothing (every captured answer had an entry): unknown, not an empty list that reads as "no warning"');
    const budgetNone = await run(['qianchuan', 'budget', '--only', 'account'], fakeTransport(() => accountBudgetAnswer({}, { ecpWarningNotices: {} })));
    assert.equal(budgetNone.code, 0, budgetNone.err);
    assert.equal(budgetNone.json().account.warnings, null, 'the same for the account budget answer');
    const one = await run(['qianchuan', 'balance', '--only', 'summary'], fakeTransport(() => totalAnswer({ ecpWarningNotices: { 1: { hasConfig: true, hasWarn: false, advBudgetBalanceInsufficientCounts: '0' } } })));
    assert.deepEqual(one.json().summary.warnings, [{ configType: 1, configTypeName: 'AdvertiserBalance', hasConfig: true, hasWarn: false, insufficientCount: 0 }], 'one entry is still a list, hasConfig as the platform sent it');
});

test('qianchuan balance: a platform business error keeps its code and words (exit 1); a login answer is 77; the run stops at the first failure', async () => {
    const fake = fakeTransport(() => ({ status_code: 3001, message: '会话缓存信息已失效', data: {} }));
    const r = await run(['qianchuan', 'balance'], fake);
    assert.equal(r.code, 1);
    assert.match(r.err, /PLATFORM_ERROR.*status_code 3001 — 会话缓存信息已失效/);
    assert.equal(fake.sent.length, 1, 'the second section is not tried after the first failed');
    const login = await run(['qianchuan', 'balance'], fakeTransport(() => ({ status_code: 401, message: '请先登录' })));
    assert.equal(login.code, 77);
    assert.match(login.err, /SESSION_EXPIRED/);
});

test('qianchuan balance: usage errors happen before any request — and before a transport is even made', async () => {
    for (const argv of [
        ['qianchuan', 'balance', '--form', 'both'],
        // --form names its own two spellings only: the keys every object inherits are not spellings
        ['qianchuan', 'balance', '--form', 'constructor'],
        ['qianchuan', 'balance', '--form', 'toString'],
        ['qianchuan', 'balance', '--form', '__proto__'],
        ['qianchuan', 'balance', '--form', 'hasOwnProperty'],
        ['qianchuan', 'balance', '--only', 'nothing'],
        ['qianchuan', 'balance', '--only', ''],
        ['qianchuan', 'balance', '--aavid', 'abc'],
        ['qianchuan', 'balance', '--transport', 'carrier-pigeon'],
    ]) {
        const fake = fakeTransport(() => { throw new Error('must not send'); });
        const r = await run(argv, fake);
        assert.equal(r.code, 2, argv.join(' '));
        assert.equal(fake.sent.length, 0, `${argv.join(' ')}: nothing sent`);
        assert.equal(fake.made, 0, `${argv.join(' ')}: no transport was made — no tab opened, no session read`);
    }
    const proto = await run(['qianchuan', 'balance', '--form', 'constructor'], fakeTransport(() => { throw new Error('must not send'); }));
    assert.match(proto.err, /--form must be dash or underscore/, 'the message names the two spellings, not a function');
    const fake = fakeTransport(() => { throw new Error('must not send'); }, { aavid: null });
    const none = await run(['qianchuan', 'balance'], fake);
    assert.equal(none.code, 2);
    assert.match(none.err, /no advertiser account/);
    assert.equal(fake.sent.length, 0);
    const help = await run(['qianchuan', 'balance', '--help']);
    assert.equal(help.code, 0);
    assert.match(help.out, /^dy qianchuan balance — .*\(read only\)/);
    assert.match(help.out, /--transport <t>/);
    assert.match(help.out, /UNIT is not verified/);
});

test('qianchuan balance --raw: the platform\'s whole answer of each section, untouched (and still checked)', async () => {
    const answer = balanceAnswer();
    answer.data.extraField = { kept: true };
    const fake = fakeTransport((req) => (pathOf(req) === TOTAL_PATH ? totalAnswer() : answer));
    const r = await run(['qianchuan', 'balance', '--raw'], fake);
    assert.equal(r.code, 0, r.err);
    const res = r.json();
    assert.deepEqual(res.raw.types, answer);
    assert.equal(res.raw.summary.data.totalBalance, '111');
    assert.equal(res.types, undefined);
    const bad = await run(['qianchuan', 'balance', '--raw', '--only', 'types'], fakeTransport(() => ({ data: {}, status_code: 0, message: 'success' })));
    assert.equal(bad.code, 1, '--raw does not switch the answer check off');
});

test('qianchuan balance over HTTP: the same GET through fetch; an empty 200 is SCHEMA_MISMATCH and exactly one request went out', async () => {
    const file = sessionAt(['qianchuan'], { qianchuan: { aavid: '5550001', gfversion: '9.9.9.1' } });
    const fetch = fakeFetch(({ url }) => (url.pathname === TOTAL_PATH ? totalAnswer() : balanceAnswer()));
    const ok = await runHttp(['qianchuan', 'balance', '--transport', 'http', '--session-file', file], { fetch, extra: { commands: COMMANDS } });
    assert.equal(ok.code, 0, ok.err);
    assert.deepEqual(fetch.calls.map((c) => `${c.method} ${new URL(c.url).pathname}`), [`GET ${BALANCE_PATH}`, `GET ${TOTAL_PATH}`]);
    const first = new URL(fetch.calls[0].url);
    assert.deepEqual(Object.fromEntries(first.searchParams), { aavid: '5550001', gfversion: '9.9.9.1' });
    assert.equal(fetch.calls[0].body, undefined);
    assert.equal(ok.json().transport.kind, 'http');
    assert.equal(ok.json().transport.platformRequests, 2);
    assert.equal(ok.json().types.length, 5);

    const empty = fakeFetch(() => new Response('', { status: 200 }));
    const r = await runHttp(['qianchuan', 'balance', '--transport', 'http', '--session-file', file], { fetch: empty, extra: { commands: COMMANDS } });
    assert.equal(r.code, 1);
    assert.match(r.err, /SCHEMA_MISMATCH.*not JSON \(HTTP 200, 0 bytes\)/);
    assert.match(r.err, /--transport page/, 'the note tells the operator how to compare with the page');
    assert.equal(empty.calls.length, 1, 'one request, no retry, and the second section was not tried');
    assert.equal(r.out, '');
});

// ----------------------------------------------------------------------------------------------------------- budget

const ACCOUNT_BUDGET_PATH = '/ad/api/v1/account/daily-budget/get-account-budget';
const SHARED_BUDGET_PATH = '/ad/api/v1/account/finance/get-shared-budget';
const REMAINING_PATH = '/ad/api/v1/account/agw/daily-budget/get-remain-update-times';

const accountBudgetAnswer = (over = {}, data = {}) => ({
    data: {
        accountBudget: { budget: '0', deliveryStatus: '0', budgetMode: -1, ...over },
        ecpWarningNotices: { 2: { hasConfig: false, hasWarn: false, advBudgetBalanceInsufficientCounts: '0' } }, ...data,
    },
    status_code: 0, message: 'success',
});
const sharedAnswer = (over = {}) => ({ data: { AvailableBudget: '9223372036854775807', SharedBudgetDetail: {}, ...over }, status_code: 0, message: 'success' });
const remainingAnswer = (over = {}) => ({ data: { remainNum: '20', ...over }, status_code: 0, message: 'ok' });
const budgetHandler = (req) => {
    if (pathOf(req) === ACCOUNT_BUDGET_PATH) return accountBudgetAnswer();
    if (pathOf(req) === SHARED_BUDGET_PATH) return sharedAnswer();
    return remainingAnswer();
};

test('qianchuan budget: the page\'s three GET requests and the projection of each answer', async () => {
    const fake = fakeTransport(budgetHandler);
    const r = await run(['qianchuan', 'budget'], fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(fake.sent.map((x) => `${x.method} ${pathOf(x)}`), [`GET ${ACCOUNT_BUDGET_PATH}`, `GET ${SHARED_BUDGET_PATH}`, `GET ${REMAINING_PATH}`]);
    for (const req of fake.sent) assert.deepEqual(q(req), { aavid: '777', gfversion: '1.0.0.1' });
    const res = r.json();
    assert.deepEqual(res.sections, ['account', 'shared', 'remaining']);
    assert.deepEqual(res.account, {
        budget: '0', budgetMode: -1, budgetModeName: 'INFINITE', deliveryStatus: 0, deliveryStatusName: 'ENABLE',
        warnings: [{ configType: 2, configTypeName: 'AdvertiserBudget', hasConfig: false, hasWarn: false, insufficientCount: 0 }],
    });
    assert.deepEqual(res.shared, { availableBudget: '9223372036854775807', availableBudgetIsInt64Max: true, detail: {} });
    assert.equal(typeof res.shared.availableBudget, 'string', 'the 64-bit maximum is not squeezed through a double');
    assert.deepEqual(res.remaining, { remainingUpdates: 20 });
    assert.match(res.amounts, /unit not verified/);
    assert.equal(fake.closed, 1);
});

test('qianchuan budget: codes keep their number, names only where the front end has them; a set budget and a real zero survive', async () => {
    const fake = fakeTransport((req) => (pathOf(req) === ACCOUNT_BUDGET_PATH
        ? accountBudgetAnswer({ budget: '12300000', budgetMode: 0, deliveryStatus: '1' }, { ecpWarningNotices: { 4: { hasConfig: true, hasWarn: true, advBudgetBalanceInsufficientCounts: '2' }, 9: { hasConfig: false, hasWarn: false, advBudgetBalanceInsufficientCounts: '0' } } })
        : sharedAnswer({ AvailableBudget: '4500000', SharedBudgetDetail: { anything: 1 } })));
    const r = await run(['qianchuan', 'budget', '--only', 'account,shared'], fake);
    assert.equal(r.code, 0, r.err);
    const res = r.json();
    assert.equal(res.account.budget, '12300000');
    assert.equal(res.account.budgetModeName, 'PERDAY');
    assert.equal(res.account.deliveryStatus, 1);
    assert.equal(res.account.deliveryStatusName, 'OFFLINE_BUDGET');
    assert.deepEqual(res.account.warnings.map((w) => [w.configType, w.configTypeName, w.hasConfig, w.hasWarn, w.insufficientCount]),
        [[4, 'AdNewBrandBudget', true, true, 2], [9, null, false, false, 0]], 'hasConfig and hasWarn each as the platform sent them');
    assert.equal(res.shared.availableBudgetIsInt64Max, false);
    assert.deepEqual(res.shared.detail, { anything: 1 }, 'a detail object the platform sent is passed through, not summarised');
    const unknown = await run(['qianchuan', 'budget', '--only', 'account'], fakeTransport(() => accountBudgetAnswer({ budgetMode: 7, deliveryStatus: '9' })));
    assert.equal(unknown.json().account.budgetMode, 7);
    assert.equal(unknown.json().account.budgetModeName, null, 'an unknown code is never given an invented name');
    assert.equal(unknown.json().account.deliveryStatusName, null);
});

test('qianchuan budget: the front end\'s enum names of budgetMode and deliveryStatus, code by code; a missing SharedBudgetDetail is null, not an empty object', async () => {
    assert.deepEqual({ ...budget.ADVERTISER_DELIVERY_STATUS }, { 0: 'ENABLE', 1: 'OFFLINE_BUDGET', 2: 'PRE_OFFLINE_BUDGET' });
    for (const [code, name] of [['0', 'ENABLE'], ['1', 'OFFLINE_BUDGET'], ['2', 'PRE_OFFLINE_BUDGET']]) {
        const r = await run(['qianchuan', 'budget', '--only', 'account'], fakeTransport(() => accountBudgetAnswer({ deliveryStatus: code })));
        assert.equal(r.json().account.deliveryStatusName, name, `deliveryStatus ${code}`);
    }
    for (const [mode, name] of [[-1, 'INFINITE'], [0, 'PERDAY'], [1, 'TOTAL']]) {
        const r = await run(['qianchuan', 'budget', '--only', 'account'], fakeTransport(() => accountBudgetAnswer({ budgetMode: mode })));
        assert.equal(r.json().account.budgetModeName, name, `budgetMode ${mode}`);
    }
    const missing = sharedAnswer();
    delete missing.data.SharedBudgetDetail;
    const noDetail = await run(['qianchuan', 'budget', '--only', 'shared'], fakeTransport(() => missing));
    assert.equal(noDetail.code, 0, noDetail.err);
    assert.equal(noDetail.json().shared.detail, null, 'no detail sent is unknown (null) — never an invented empty object');
    const nullDetail = await run(['qianchuan', 'budget', '--only', 'shared'], fakeTransport(() => sharedAnswer({ SharedBudgetDetail: null })));
    assert.equal(nullDetail.json().shared.detail, null);
});

test('qianchuan budget: --only picks sections in the command\'s order, one request each', async () => {
    const fake = fakeTransport(budgetHandler);
    const r = await run(['qianchuan', 'budget', '--only', 'remaining,account'], fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(fake.sent.map(pathOf), [ACCOUNT_BUDGET_PATH, REMAINING_PATH]);
    assert.deepEqual(r.json().sections, ['account', 'remaining']);
    assert.equal(r.json().shared, undefined);
});

test('qianchuan budget: an answer that is not the seen shape is SCHEMA_MISMATCH, never a budget of nothing', async () => {
    const cases = [
        ['account', 'accountBudget missing', () => ({ data: {}, status_code: 0, message: 'success' }), /"accountBudget" is missing/],
        ['account', 'accountBudget is a list', () => accountBudgetAnswer({}, { accountBudget: [] }), /"accountBudget" is a list/],
        ['account', 'budget missing', () => ({ data: { accountBudget: { budgetMode: -1 } }, status_code: 0, message: 'success' }), /"budget" is missing/],
        ['account', 'budget is a number', () => accountBudgetAnswer({ budget: 0 }), /"budget" is a number/],
        ['account', 'budgetMode is a string', () => accountBudgetAnswer({ budgetMode: '-1' }), /"budgetMode" is "-1", not an integer/],
        ['account', 'deliveryStatus not digits', () => accountBudgetAnswer({ deliveryStatus: 'ok' }), /"deliveryStatus" is "ok"/],
        ['account', 'warning block is a string', () => accountBudgetAnswer({}, { ecpWarningNotices: 'none' }), /"ecpWarningNotices" is "none", not an object/],
        ['shared', 'AvailableBudget missing', () => ({ data: {}, status_code: 0, message: 'success' }), /"AvailableBudget" is missing/],
        ['shared', 'AvailableBudget negative', () => sharedAnswer({ AvailableBudget: '-1' }), /"AvailableBudget" is "-1"/],
        ['shared', 'detail is a list', () => sharedAnswer({ SharedBudgetDetail: [] }), /"SharedBudgetDetail" is a list, not an object/],
        ['remaining', 'remainNum missing', () => ({ data: {}, status_code: 0, message: 'ok' }), /"remainNum" is missing/],
        ['remaining', 'remainNum is a number', () => remainingAnswer({ remainNum: 20 }), /"remainNum" is a number/],
        ['remaining', 'remainNum is a count no double holds exactly', () => remainingAnswer({ remainNum: '9007199254740993' }), /"remainNum" \(9007199254740993\) is not a count this tool can hold exactly/],
        ['remaining', 'data is a list', () => ({ data: [], status_code: 0, message: 'ok' }), /"data" is a list, not an object/],
    ];
    for (const [section, name, answer, message] of cases) {
        const r = await run(['qianchuan', 'budget', '--only', section], fakeTransport(answer));
        assert.equal(r.code, 1, `${section}: ${name}`);
        assert.match(r.err, /SCHEMA_MISMATCH/, `${section}: ${name}`);
        assert.match(r.err, message, `${section}: ${name}`);
        assert.equal(r.out, '', `${section}: ${name}: nothing is printed as a result`);
    }
});

test('qianchuan budget: a platform error keeps its code and words; a login answer is 77; the run stops at the failed section', async () => {
    const fake = fakeTransport((req) => (pathOf(req) === SHARED_BUDGET_PATH ? { status_code: 2001, message: '服务器开小差', data: {} } : budgetHandler(req)));
    const r = await run(['qianchuan', 'budget'], fake);
    assert.equal(r.code, 1);
    assert.match(r.err, /PLATFORM_ERROR.*status_code 2001 — 服务器开小差/);
    assert.equal(r.out, '', 'the account section that did answer is not printed as if the command had succeeded');
    assert.deepEqual(fake.sent.map(pathOf), [ACCOUNT_BUDGET_PATH, SHARED_BUDGET_PATH], 'the third section is not tried');
    const login = await run(['qianchuan', 'budget'], fakeTransport(() => ({ status_code: 401, message: '登录失效，请重新登录' })));
    assert.equal(login.code, 77);
});

test('qianchuan budget: usage errors happen before any request and before a transport is made; help states the units', async () => {
    for (const argv of [['qianchuan', 'budget', '--only', 'account,unknown'], ['qianchuan', 'budget', '--only', ''], ['qianchuan', 'budget', '--aavid', '12x'], ['qianchuan', 'budget', '--session-file', '/x/s.json']]) {
        const fake = fakeTransport(() => { throw new Error('must not send'); });
        const r = await run(argv, fake);
        assert.equal(r.code, 2, argv.join(' '));
        assert.equal(fake.sent.length, 0);
        assert.equal(fake.made, 0, `${argv.join(' ')}: no transport was made`);
    }
    const help = await run(['qianchuan', 'budget', '--help']);
    assert.match(help.out, /^dy qianchuan budget — .*\(read only\)/);
    assert.match(help.out, /UNIT is not verified/);
    assert.match(help.out, /--transport <t>/);
});

test('qianchuan budget --raw: the whole answer of each section', async () => {
    const fake = fakeTransport(budgetHandler);
    const r = await run(['qianchuan', 'budget', '--raw'], fake);
    assert.equal(r.code, 0, r.err);
    const res = r.json();
    assert.deepEqual(Object.keys(res.raw), ['account', 'shared', 'remaining']);
    assert.deepEqual(res.raw.remaining, remainingAnswer());
    assert.equal(res.account, undefined);
});

test('qianchuan budget over HTTP: the same GETs through fetch; an empty 200 is SCHEMA_MISMATCH with exactly one request', async () => {
    const file = sessionAt(['qianchuan'], { qianchuan: { aavid: '5550001', gfversion: '9.9.9.1' } });
    const fetch = fakeFetch(({ url }) => budgetHandler({ url: url.href }));
    const ok = await runHttp(['qianchuan', 'budget', '--transport', 'http', '--session-file', file], { fetch, extra: { commands: COMMANDS } });
    assert.equal(ok.code, 0, ok.err);
    assert.deepEqual(fetch.calls.map((c) => `${c.method} ${new URL(c.url).pathname}`), [`GET ${ACCOUNT_BUDGET_PATH}`, `GET ${SHARED_BUDGET_PATH}`, `GET ${REMAINING_PATH}`]);
    assert.equal(new URL(fetch.calls[2].url).searchParams.get('aavid'), '5550001');
    const empty = fakeFetch(() => new Response('', { status: 200 }));
    const r = await runHttp(['qianchuan', 'budget', '--transport', 'http', '--session-file', file], { fetch: empty, extra: { commands: COMMANDS } });
    assert.equal(r.code, 1);
    assert.match(r.err, /SCHEMA_MISMATCH.*not JSON \(HTTP 200, 0 bytes\)/);
    assert.equal(empty.calls.length, 1, 'one request, no retry');
});
