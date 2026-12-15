import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import * as cmd from '../src/commands/qianchuan/plan-create-uni-live.mjs';
import {
    DEA_FLAG, LIVE_BUDGET_RANGE, LIVE_NOBID_BUDGET_RANGE, LIVE_ROI_RANGE, cooperatorLiveWarning, liveBudgetCheck, liveBudgetFromAnswer, liveBudgetQuery,
    liveEstimateQuery, liveOrderChannel, liveRoiCheck,
    liveRoiSuggestionFromAnswer, liveRoiSuggestionInputs, pageCents,
} from '../src/commands/qianchuan/create-reads-live.mjs';
import {
    AAVID, AWEME, CREATE, DETAIL, GFVERSION, P, awemeLiveRow, closedAll, fresh, item, makeGo, noSecrets, pageFactory, platform, raw, runCommand, seenOf, writesOf,
} from './qianchuan-create-helpers.mjs';

// `qianchuan plan-create-uni-live` and the two reads the /uni-creation/live page makes whose answers make it refuse a value (create-reads-live.mjs: the ROI suggestion and the
// suggested budget, as uni-creation was served on 2026-11-25), the page's orderChannel rule checked on user/info, and the loud warning for a 合作达人-直播 抖音号 — against the fake 千川
// platform behind the REAL page transport. The body the command sends is NOT changed by any of this (qianchuan-create-live.test.mjs pins it byte for byte). Every id and number is made up.

const go = makeGo(cmd, 'plan-create-uni-live');
const flags = (over = {}) => Object.entries({ '--aweme': AWEME, '--budget': '300.5', '--roi': '2.5', '--qcpx': 'off', ...over }).flatMap(([k, v]) => (v === null ? [] : [k, v]));
const nobidFlags = (over = {}) => flags({ '--mode': 'nobid', '--roi': null, '--daily-hours': '6', ...over });
const nobidState = (over = {}) => fresh({ whitelist: { hitLiveNobidAllowList: true }, ...over });
const RUN = ['--execute'];
const BUDGET_READ = `GET ${P.suggestedBudget}`;
const ROI_READ = `POST ${P.roiSuggestion}`;
/** Every read a preview makes, in its order; a run makes them too, then the risk decision again, the create and the read-back. */
const READS = [`GET ${P.userInfo}`, `GET ${P.whitelist}`, `GET ${P.riskDefense}`, `GET ${P.awemeList}`, BUDGET_READ, ROI_READ];
const ok = (data) => ({ status_code: 0, message: 'success', data });
const outputs = (pure = {}, pay = {}) => [{ ecpRoi2Goal: 2.4, roi2UpperBound: 9.6, ...pay }, { ecpRoi2Goal: 3.1, roi2UpperBound: 12.5, ...pure }];
/** A run whose platform answers `path` with `answer(url)` (a raw transport result or a platform answer) and everything else as the fake does. */
async function goWith(argv, state, path, answer) {
    const inner = platform(state);
    const factory = pageFactory(async (req) => (req.url.pathname === path ? answer(req.url) : inner(req)));
    const r = await runCommand(argv, cmd, 'plan-create-uni-live', factory);
    return Object.assign(r, { factory, state, seen: seenOf(factory) });
}
const wallAt = (url) => raw({ sent: true, status: 429, responseURL: url.href, contentType: 'application/json', text: '{}', headerNames: ['content-type'] });
const sentTo = (r, path) => r.factory.sent.filter((s) => s.path === path);

// -- the two requests, as the page builds them ---------------------------------------------------------------------------------------------------------------------------

test('the two reads are the page\'s requests: GET get-suggested-budget with the page\'s query in its order, and the signed POST roi2-goal/batch-get-suggestion with the two inputs, keys in the page\'s order', async () => {
    const r = await go(flags(), fresh());
    assert.equal(r.code, 0, r.err);
    const [budget] = sentTo(r, P.suggestedBudget);
    assert.equal(budget.method, 'GET');
    assert.deepEqual(Object.entries(budget.query), [
        ['awemeId', AWEME], ['smartBidType', '0'], ['marGoal', '2'], ['externalAction', '169'], ['deepExternalAction', '326'], ['aavid', AAVID], ['gfversion', GFVERSION],
    ]);
    assert.equal(budget.body ?? null, null);
    const [roi] = sentTo(r, P.roiSuggestion);
    assert.equal(roi.method, 'POST');
    assert.equal(roi.body, `{"getSuggestedRoiGoalInputs":[{"marGoal":2,"authorId":"${AWEME}","deepExternalAction":326,"adId":0},{"marGoal":2,"authorId":"${AWEME}","deepExternalAction":576,"adId":0}]}`,
        'the literal wire text: marGoal, authorId (the row\'s userId, text), deepExternalAction 326 then 576, adId 0 on a create');
    assert.deepEqual(roi.query, { aavid: AAVID, gfversion: GFVERSION });
    const headers = Object.fromEntries(roi.headers);
    assert.deepEqual(roi.headers.map(([k]) => k), ['Content-Type', 'qc-date', 'qc-key', 'qc-auth'], 'signed as every POST of the page');
    const signed = [headers['qc-key'], [roi.body, 'POST', P.roiSuggestion, headers['qc-date']].join('M#N'), headers['qc-key']].join('X&Y').toUpperCase();
    assert.equal(headers['qc-auth'], crypto.createHash('md5').update(signed).digest('hex'));
    assert.deepEqual(liveRoiSuggestionInputs(AWEME), JSON.parse(roi.body).getSuggestedRoiGoalInputs);
    assert.deepEqual(liveRoiSuggestionInputs(''), liveRoiSuggestionInputs(undefined), 'no userId is "0", as the page writes it');
    assert.equal(liveRoiSuggestionInputs('')[0].authorId, '0');
    closedAll(r);
});

test('NO_BID reads budget with smartBidType 7 and then the live estimate with numeric yuan/seconds; it skips ROI and sends no adId on a create', async () => {
    const r = await go(nobidFlags(), nobidState());
    assert.equal(r.code, 0, r.err);
    const [budget] = sentTo(r, P.suggestedBudget);
    assert.deepEqual(Object.entries(budget.query), [
        ['awemeId', AWEME], ['smartBidType', '7'], ['marGoal', '2'], ['externalAction', '169'], ['deepExternalAction', '326'], ['aavid', AAVID], ['gfversion', GFVERSION],
    ]);
    const [estimate] = sentTo(r, P.suggestedEstimate);
    assert.deepEqual(Object.entries(estimate.query), [
        ['marGoal', '2'], ['smartBidType', '7'], ['budget', '300.5'], ['dailyDeliverySeconds', '21600'], ['awemeId', AWEME],
        ['deepExternalAction', '326'], ['aavid', AAVID], ['gfversion', GFVERSION],
    ]);
    assert.equal(Object.hasOwn(estimate.query, 'adId'), false);
    assert.equal(sentTo(r, P.roiSuggestion).length, 0);
    assert.deepEqual(liveEstimateQuery({ userId: AWEME, budgetYuan: '300.5', dailyDeliverySeconds: 21600, deepExternalAction: 326 }), {
        marGoal: 2, smartBidType: 7, budget: 300.5, dailyDeliverySeconds: 21600, awemeId: AWEME, deepExternalAction: 326,
    });
    closedAll(r);
});

test('the NO_BID budget fallback is 30 yuan and its suggestion is clamped to 30, while CUSTOM remains 300; the lower-budget warning is CUSTOM-only', () => {
    assert.deepEqual(LIVE_NOBID_BUDGET_RANGE, { min: 30, max: 999999999.99 });
    assert.equal(liveBudgetFromAnswer(ok({ budget: 2 }), 'w', 'nobid').suggestedBudget, 30);
    assert.equal(liveBudgetFromAnswer(ok({ budget: 2 }), 'w').suggestedBudget, 300);
    const unavailable = { available: false, reason: 'not read' };
    assert.match(liveBudgetCheck('2990000', unavailable, 'nobid').blocked, /预算不少于30元/);
    assert.equal(liveBudgetCheck('3000000', unavailable, 'nobid').blocked, null);
    const suggested = { available: true, reason: null, budget: 800, suggestedBudget: 800, budgetMin: 30, budgetMax: 20000, budgetMinText: null };
    assert.equal(liveBudgetCheck('50000000', suggested, 'nobid').warning, null);
    assert.match(liveBudgetCheck('50000000', suggested, 'custom').warning, /预算偏低/);
    assert.equal(liveBudgetQuery(AWEME, 326, 'nobid').smartBidType, 7);
});

test('without hitLiveNobidAllowList the NO_BID target is blocked before its suggestion reads or any write', async () => {
    const r = await go([...nobidFlags(), ...RUN], fresh({ whitelist: { hitLiveNobidAllowList: false } }));
    assert.equal(r.code, 1);
    assert.equal(item(r).notSent, true);
    assert.match(item(r).detail, /hitLiveNobidAllowList/);
    assert.equal(sentTo(r, P.suggestedBudget).length, 0);
    assert.equal(sentTo(r, P.suggestedEstimate).length, 0);
    assert.equal(sentTo(r, P.roiSuggestion).length, 0);
    assert.deepEqual(writesOf(r), []);
});

test('the budget read carries the DEA field\'s create default: 576 on an account with uni_net_roi_nobid_adv, else 326; a flag that is not true/false is a changed answer and nothing is sent', async () => {
    const on = await go(flags(), fresh({ whitelist: { [DEA_FLAG]: true } }));
    assert.equal(on.code, 0, on.err);
    assert.equal(sentTo(on, P.suggestedBudget)[0].query.deepExternalAction, '576');
    assert.equal(on.json().reads.budgetSuggestion.deepExternalAction, 576);
    assert.equal(on.json().bodyPreview.deliveryCmds[0].deliveryStrategyCmd.deepExternalAction, 576, 'the body is the same either way: the ROI type field wins');
    const off = await go(flags(), fresh({ whitelist: { [DEA_FLAG]: false } }));
    assert.equal(sentTo(off, P.suggestedBudget)[0].query.deepExternalAction, '326');
    assert.equal(JSON.stringify(off.json().bodyPreview), JSON.stringify(on.json().bodyPreview).replace(/"orderName":"[^"]*"/, `"orderName":"${off.json().plan.name}"`));
    const odd = await go([...flags(), ...RUN], fresh({ whitelist: { [DEA_FLAG]: 'yes' } }));
    assert.equal(odd.code, 1);
    assert.match(odd.err, /SCHEMA_MISMATCH.*uni_net_roi_nobid_adv/);
    assert.deepEqual(writesOf(odd), []);
    assert.equal(liveBudgetQuery(AWEME, 326).smartBidType, 0);
});

test('the order of the reads: a preview makes every read and NO write; a run makes the same reads, then the risk decision again, the ONE create and the read-back', async () => {
    const pre = await go(flags(), fresh());
    assert.equal(pre.code, 0, pre.err);
    assert.deepEqual(pre.seen, READS);
    assert.deepEqual(writesOf(pre), []);
    assert.equal(pre.json().platformWrites, 0);
    assert.equal(pre.json().overall, 'PREVIEW_ONLY');
    const run = await go([...flags(), ...RUN], fresh());
    assert.equal(run.code, 0, run.err);
    assert.deepEqual(run.seen, [...READS, `GET ${P.riskDefense}`, CREATE, DETAIL]);
    assert.equal(item(run).outcome, 'VERIFIED_SUCCESS');
    // the reads, the numbers and the page's verdicts are in the result of both
    for (const r of [pre, run]) {
        const { budgetSuggestion, roiSuggestion, orderChannel } = r.json().reads;
        assert.deepEqual(roiSuggestion, {
            asked: true, available: true, reason: null, outputs: 2, payRoiSuggestion: 2.4, pureRoiSuggestion: 3.1, roi2UpperBound: 12.5,
            check: { min: 0.01, max: 12.5, boundFromPlatform: true, range: '0.01 ~ 12.5', verdict: 'ok' },
        });
        assert.deepEqual(budgetSuggestion, {
            asked: true, deepExternalAction: 326, available: true, reason: null, budget: 300, suggestedBudget: 300, budgetMin: 300, budgetMax: 999999999.99,
            check: { min: 300, max: 999999999.99, minFromPlatform: true, maxFromPlatform: true, range: '300 ~ 999,999,999.99', verdict: 'ok' },
        });
        assert.deepEqual(orderChannel, { sent: 1, pageSends: 1, checked: true, fromBuyin: [] });
        assert.deepEqual(r.json().warnings, []);
        noSecrets(r);
        closedAll(r);
    }
});

test('a 抖音号 that is not found asks neither suggestion (the page asks only once it has one); an account with the 千川星选素材 block asks the budget only — both are blocked anyway', async () => {
    const none = await go(flags(), fresh({ awemesLive: [] }));
    assert.equal(none.code, 0, none.err);
    assert.deepEqual(none.seen, READS.slice(0, 4));
    assert.deepEqual(none.json().reads.roiSuggestion, { asked: false, why: 'the 抖音号 was not found: the page asks only once the 抖音号 has a userId' });
    assert.equal(none.json().reads.budgetSuggestion.asked, false);
    const star = await go(flags(), fresh({ whitelist: { inFrozenStarWhiteList: true } }));
    assert.deepEqual(star.seen, READS.slice(0, 5));
    assert.equal(star.json().reads.roiSuggestion.asked, false);
    assert.match(star.json().reads.roiSuggestion.why, /千川星选素材.*third, 综合营销 input/);
    assert.equal(item(star).blocked, true);
});

// -- the ROI goal: the cap BLOCKS, the suggestion WARNS, a cap that was not read is SAID --------------------------------------------------------------------------------

test('a goal above the platform\'s 净成交ROI cap is BLOCKED with the page\'s words before anything is sent: a preview shows it (exit 0, no request), a run is FAILED notSent, exit 1, no write', async () => {
    const state = () => fresh({ liveRoiOutputs: outputs({ roi2UpperBound: 12 }) });
    const pre = await go(flags({ '--roi': '12.5' }), state());
    assert.equal(pre.code, 0, pre.err);
    assert.equal(item(pre).blocked, true);
    assert.match(item(pre).detail, /ROI目标校验失败：支持范围：0\.01 ~ 12，最多两位小数（上限是平台给这个抖音号的净成交ROI roi2UpperBound/);
    assert.equal(pre.json().request, undefined);
    assert.equal(pre.json().reads.roiSuggestion.check.verdict, 'blocked');
    assert.deepEqual(pre.seen, READS, 'the reads were made: the preview shows the cap it was blocked by');
    const run = await go([...flags({ '--roi': '12.5' }), ...RUN], state());
    assert.equal(run.code, 1);
    assert.equal(item(run).outcome, 'FAILED');
    assert.equal(item(run).notSent, true);
    assert.match(item(run).detail, /支持范围：0\.01 ~ 12，最多两位小数/);
    assert.deepEqual(writesOf(run), []);
    assert.equal(run.json().platformWrites, 0);
    assert.doesNotMatch(run.err, /小店随心推/, 'a blocked run sends nothing, so the page\'s publishing dialog is not repeated');
    // the cap itself is allowed, and the page prints a cap in en-US digits
    const atCap = await go([...flags({ '--roi': '12' }), ...RUN], state());
    assert.equal(atCap.code, 0, atCap.err);
    assert.equal(item(atCap).outcome, 'VERIFIED_SUCCESS');
    const big = await go(flags({ '--roi': '2000' }), fresh({ liveRoiOutputs: outputs({ roi2UpperBound: 1234.5, ecpRoi2Goal: 3000 }) }));
    assert.match(item(big).detail, /支持范围：0\.01 ~ 1,234\.5，最多两位小数/);
    closedAll(run);
});

test('the cap is compared the way the page\'s currency.js holds it (two decimals, half up), and a cap of text is read as a number', async () => {
    assert.equal(pageCents(12.345), 1235, 'currency.js: 1234.4999… is toFixed(4) "1234.5000", rounded up');
    assert.equal(pageCents('7.5'), 750);
    const text = await go(flags({ '--roi': '12.35' }), fresh({ liveRoiOutputs: outputs({ roi2UpperBound: '12.345' }) }));
    assert.equal(text.code, 0, text.err);
    assert.equal(item(text).blocked, false, '12.35 is within a cap the page holds as 12.35');
    assert.equal(text.json().reads.roiSuggestion.roi2UpperBound, 12.345);
    const above = await go(flags({ '--roi': '12.36' }), fresh({ liveRoiOutputs: outputs({ roi2UpperBound: '12.345' }) }));
    assert.equal(item(above).blocked, true);
});

test('a goal above the 净成交ROI suggestion but within the cap is a WARNING in the page\'s words, not a block: in the result and on stderr in a preview, and the run sends once and is VERIFIED', async () => {
    const pre = await go(flags({ '--roi': '5' }), fresh());
    assert.equal(pre.code, 0, pre.err);
    assert.equal(item(pre).blocked, false);
    const [w] = pre.json().warnings;
    assert.match(w, /the ROI goal 5 is above the platform's 净成交ROI suggestion 3\.1: the page only WARNS/);
    assert.match(w, /"超过建议值3\.1，可能会带来净成交金额下降"/);
    assert.match(w, /"从建议值3\.1提高到5，预计净成交金额-X%，请谨慎修改"; this run does not make that read/);
    assert.equal(pre.json().warnings.length, 1);
    assert.match(pre.err, /note: the ROI goal 5 is above the platform's 净成交ROI suggestion 3\.1/);
    assert.equal(pre.json().reads.roiSuggestion.check.verdict, 'warning');
    const run = await go([...flags({ '--roi': '5' }), ...RUN], fresh());
    assert.equal(run.code, 0, run.err);
    assert.equal(writesOf(run).length, 1);
    assert.equal(JSON.parse(writesOf(run)[0].body).deliveryCmds[0].deliveryStrategyCmd.ecpRoi2Goal, 5);
    assert.equal(item(run).outcome, 'VERIFIED_SUCCESS');
    assert.match(run.json().warnings[0], /超过建议值3\.1/);
    // the suggestion itself, a suggestion of 0 and a missing one warn about nothing; the 整体支付ROI suggestion is shown, never used for a 净成交ROI goal
    for (const [roi, over] of [['3.1', {}], ['5', { ecpRoi2Goal: 0 }], ['5', { ecpRoi2Goal: null }]]) {
        const r = await go(flags({ '--roi': roi }), fresh({ liveRoiOutputs: outputs(over) }));
        assert.deepEqual(r.json().warnings, [], `${roi} ${JSON.stringify(over)}`);
    }
    const pay = await go(flags({ '--roi': '3' }), fresh({ liveRoiOutputs: outputs({}, { ecpRoi2Goal: 1.5 }) }));
    assert.deepEqual(pay.json().warnings, [], 'above the 整体支付ROI suggestion only: the 576 validator does not look at it');
    assert.equal(pay.json().reads.roiSuggestion.payRoiSuggestion, 1.5);
});

test('a cap that could not be read is NOT a block — the page then holds only 0.01 ~ 10000 — but the result says the cap was NOT read: a refusal, no data, no outputs, no second entry, no roi2UpperBound', async () => {
    const cases = [
        ['a business refusal', { liveRoiRefuse: true }, /the account's ROI cap was NOT read \(roi2-goal\/batch-get-suggestion: the platform refused the read \(.*status_code 40002 — 建议服务暂不可用\)\)/],
        ['no data', { liveRoiAnswer: { status_code: 0, message: 'success' } }, /ROI cap was NOT read \(roi2-goal\/batch-get-suggestion: the answer carries no data\)/],
        ['no outputs', { liveRoiAnswer: ok({}) }, /ROI cap was NOT read .*carries no getSuggestedRoiGoalOutputs/],
        ['an empty list', { liveRoiOutputs: [] }, /ROI cap was NOT read .*getSuggestedRoiGoalOutputs is empty/],
        ['only the 整体支付ROI entry', { liveRoiOutputs: outputs().slice(0, 1) }, /ROI cap was NOT read .*has no second entry \(the 净成交ROI one/],
        ['no roi2UpperBound', { liveRoiOutputs: outputs({ roi2UpperBound: undefined }) }, /names no roi2UpperBound for 净成交ROI \(576\): the page then holds the goal to 0\.01 ~ 10,000, and so does this run/],
        ['a roi2UpperBound of 0', { liveRoiOutputs: outputs({ roi2UpperBound: 0 }) }, /names no roi2UpperBound/],
    ];
    for (const [why, over, words] of cases) {
        const pre = await go(flags({ '--roi': '20' }), fresh(over));
        assert.equal(pre.code, 0, `${why}: ${pre.err}`);
        assert.equal(item(pre).blocked, false, why);
        assert.ok(pre.json().warnings.some((w) => words.test(w)), `${why}: ${JSON.stringify(pre.json().warnings)}`);
        assert.match(pre.err, words, `${why}: on stderr too`);
        const check = pre.json().reads.roiSuggestion.check;
        assert.deepEqual([check.boundFromPlatform, check.max, check.range], [false, 10000, '0.01 ~ 10,000'], why);
        const run = await go([...flags({ '--roi': '20' }), ...RUN], fresh(over));
        assert.equal(run.code, 0, `${why}: ${run.err}`);
        assert.equal(writesOf(run).length, 1, why);
        assert.ok(run.json().warnings.some((w) => words.test(w)), why);
        closedAll(run);
    }
});

test('an ROI answer of another shape stops the run before the write (SCHEMA_MISMATCH, exit 1, nothing sent), a wall at exit 76, a lost login at 77', async () => {
    const shapes = [
        ['outputs an object', { liveRoiAnswer: ok({ getSuggestedRoiGoalOutputs: {} }) }, /"getSuggestedRoiGoalOutputs" is an object, not a list/],
        ['the second output null', { liveRoiOutputs: [outputs()[0], null] }, /getSuggestedRoiGoalOutputs\[1\] is null, not an object/],
        ['a cap that is not a number', { liveRoiOutputs: outputs({ roi2UpperBound: '十二' }) }, /"getSuggestedRoiGoalOutputs\[1\]\.roi2UpperBound" is a string \(not a plain decimal\)/],
        ['a negative cap', { liveRoiOutputs: outputs({ roi2UpperBound: -1 }) }, /roi2UpperBound" is a number that is negative/],
        ['data a list', { liveRoiAnswer: ok([]) }, /"data" is a list, not an object/],
    ];
    for (const [why, over, words] of shapes) {
        const r = await go([...flags(), ...RUN], fresh(over));
        assert.equal(r.code, 1, why);
        assert.match(r.err, /SCHEMA_MISMATCH/, why);
        assert.match(r.err, words, why);
        assert.deepEqual(writesOf(r), [], why);
        assert.equal(r.seen.at(-1), ROI_READ, `${why}: nothing after the read`);
        closedAll(r);
    }
    const wall = await goWith([...flags(), ...RUN], fresh(), P.roiSuggestion, wallAt);
    assert.equal(wall.code, 76, wall.err);
    assert.deepEqual(writesOf(wall), []);
    assert.equal(wall.seen.at(-1), ROI_READ);
    const login = await goWith([...flags(), ...RUN], fresh(), P.roiSuggestion, () => ({ status_code: 40101, message: '登录信息已失效，请重新登录' }));
    assert.equal(login.code, 77, login.err);
    assert.deepEqual(writesOf(login), []);
});

// -- the budget: the platform's range BLOCKS, the suggestion WARNS, a range that was not read is SAID ------------------------------------------------------------------

test('a budget outside the platform\'s budgetMin ~ budgetMax is BLOCKED with the page\'s words (min as given, max in en-US digits); inside it is not', async () => {
    const low = await go(flags({ '--budget': '400' }), fresh({ liveBudget: { budget: 600, budgetMin: 500, budgetMax: 20000 } }));
    assert.equal(low.code, 0, low.err);
    assert.equal(item(low).blocked, true);
    assert.match(item(low).detail, /日预算校验失败：预算不少于500元，不超过20,000元，请正确输入（范围是平台的 budgetMin \/ budgetMax，get-suggested-budget）/);
    assert.equal(low.json().request, undefined);
    assert.equal(low.json().reads.budgetSuggestion.check.verdict, 'blocked');
    const high = await go([...flags({ '--budget': '20000.01' }), ...RUN], fresh({ liveBudget: { budget: 600, budgetMin: 500, budgetMax: 20000 } }));
    assert.equal(high.code, 1);
    assert.equal(item(high).outcome, 'FAILED');
    assert.equal(item(high).notSent, true);
    assert.match(item(high).detail, /预算不少于500元，不超过20,000元，请正确输入/);
    assert.deepEqual(writesOf(high), []);
    const edge = await go([...flags({ '--budget': '20000' }), ...RUN], fresh({ liveBudget: { budget: 600, budgetMin: '500.50', budgetMax: 20000 } }));
    assert.equal(edge.code, 0, edge.err);
    assert.equal(item(edge).outcome, 'VERIFIED_SUCCESS');
    const textMin = await go(flags({ '--budget': '500.49' }), fresh({ liveBudget: { budget: 600, budgetMin: '500.50', budgetMax: 20000 } }));
    assert.match(item(textMin).detail, /预算不少于500\.50元，不超过20,000元，请正确输入/, 'a min sent as text is printed as the page prints it');
    // the page keeps the platform's range only when the answer names a budget: none, the defaults hold (and the run says the range was not read)
    const noBudget = await go(flags({ '--budget': '400' }), fresh({ liveBudget: { budgetMin: 500, budgetMax: 20000 } }));
    assert.equal(item(noBudget).blocked, false);
    assert.ok(noBudget.json().warnings.some((w) => /budget range was NOT read \(get-suggested-budget: the answer names no budget/.test(w)));
    // a null budget is 0 to the page's Math.min: the suggestion clamps to 300 and the range is kept
    const nullBudget = await go(flags({ '--budget': '400' }), fresh({ liveBudget: { budget: null, budgetMin: 500, budgetMax: 20000 } }));
    assert.equal(item(nullBudget).blocked, true);
    assert.equal(nullBudget.json().reads.budgetSuggestion.suggestedBudget, 300);
});

test('a budget below the suggested budget is a WARNING (预算偏低) in a preview and a run, which sends once; the suggestion is clamped and rounded to the yuan as the page does', async () => {
    const pre = await go(flags({ '--budget': '500' }), fresh({ liveBudget: { budget: 800.4, budgetMin: 300, budgetMax: 999999999.99 } }));
    assert.equal(pre.code, 0, pre.err);
    assert.equal(item(pre).blocked, false);
    assert.deepEqual(pre.json().warnings, ['the budget 500 yuan is below the platform\'s suggested budget 800 yuan: the page only WARNS (it lets the plan be published): "预算偏低，请参考日消耗填写全天预算，系统将根据直播规划均衡调控"']);
    assert.match(pre.err, /note: the budget 500 yuan is below the platform's suggested budget 800 yuan/);
    assert.equal(pre.json().reads.budgetSuggestion.check.verdict, 'warning');
    const run = await go([...flags({ '--budget': '500' }), ...RUN], fresh({ liveBudget: { budget: 800.4, budgetMin: 300, budgetMax: 999999999.99 } }));
    assert.equal(run.code, 0, run.err);
    assert.equal(writesOf(run).length, 1);
    assert.equal(JSON.parse(writesOf(run)[0].body).deliveryCmds[0].deliveryStrategyCmd.budget, '50000000');
    assert.equal(item(run).outcome, 'VERIFIED_SUCCESS');
    for (const [budget, suggested] of [['800', 800.4], ['800', 799.5], ['300.5', 120]]) {
        const r = await go(flags({ '--budget': budget }), fresh({ liveBudget: { budget: suggested, budgetMin: 300, budgetMax: 999999999.99 } }));
        assert.deepEqual(r.json().warnings, [], `${budget} vs ${suggested}`);
    }
    assert.equal(liveBudgetFromAnswer(ok({ budget: 120 }), 'w').suggestedBudget, 300, 'below the page\'s minimum: clamped to 300');
    assert.equal(liveBudgetFromAnswer(ok({ budget: 2e12 }), 'w').suggestedBudget, 1000000000, 'above its maximum: clamped to 999999999.99, then rounded');
    assert.equal(liveBudgetFromAnswer(ok({ budget: '512.5' }), 'w').suggestedBudget, 513);
});

test('a budget range that could not be read is NOT a block (the page keeps 300 ~ 999999999.99) but is SAID; a range named only in part says which side is the page\'s', async () => {
    const cases = [
        ['a business refusal', { liveBudgetAnswer: { status_code: 40003, message: '建议预算暂不可用' } }, /budget range was NOT read \(get-suggested-budget: the platform refused the read \(.*40003 — 建议预算暂不可用\)\)/],
        ['no data', { liveBudgetAnswer: { status_code: 0, message: 'success' } }, /budget range was NOT read \(get-suggested-budget: the answer carries no data\)/],
        ['no budget', { liveBudget: { budgetMin: 100 } }, /budget range was NOT read .*names no budget/],
        ['no min', { liveBudget: { budget: 300, budgetMax: 5000 } }, /^get-suggested-budget names no budgetMin \(the page's 300 holds\): so does this run$/],
        ['no max', { liveBudget: { budget: 300, budgetMin: 0, budgetMax: 0 } }, /names no budgetMin \(the page's 300 holds\) and no budgetMax \(the page's 999,999,999\.99 holds\)/],
    ];
    for (const [why, over, words] of cases) {
        const r = await go([...flags(), ...RUN], fresh(over));
        assert.equal(r.code, 0, `${why}: ${r.err}`);
        assert.equal(writesOf(r).length, 1, why);
        assert.ok(r.json().warnings.some((w) => words.test(w)), `${why}: ${JSON.stringify(r.json().warnings)}`);
        assert.match(r.err, new RegExp(words.source.replace(/^\^|\$$/g, '')), `${why}: on stderr`);
    }
    const shapes = [
        ['budgetMin a word', { liveBudget: { budget: 300, budgetMin: '三百' } }, /"budgetMin" is a string \(not a plain decimal\)/],
        ['budget an object', { liveBudget: { budget: {} } }, /"budget" is an object, not a number/],
        ['data text', { liveBudgetAnswer: ok('x') }, /"data" is a string, not an object|"data" is a string/],
    ];
    for (const [why, over, words] of shapes) {
        const r = await go([...flags(), ...RUN], fresh(over));
        assert.equal(r.code, 1, why);
        assert.match(r.err, /SCHEMA_MISMATCH/, why);
        assert.match(r.err, words, why);
        assert.deepEqual(writesOf(r), [], why);
        assert.equal(r.seen.at(-1), BUDGET_READ, `${why}: nothing after the read (the ROI read is not made)`);
    }
    const wall = await goWith([...flags(), ...RUN], fresh(), P.suggestedBudget, wallAt);
    assert.equal(wall.code, 76, wall.err);
    assert.deepEqual(writesOf(wall), []);
    assert.equal(wall.seen.at(-1), BUDGET_READ);
    const login = await goWith([...flags(), ...RUN], fresh(), P.suggestedBudget, () => ({ status_code: 40101, message: '登录信息已失效，请重新登录' }));
    assert.equal(login.code, 77, login.err);
});

// -- the order channel and the 合作达人-直播 抖音号 -------------------------------------------------------------------------------------------------------------------

test('a session that entered from 百应 (userInfo.enterFrom or loginFrom "buyin") is BLOCKED: the page would send another orderChannel; anything else is checked as Local (1)', async () => {
    for (const field of ['enterFrom', 'loginFrom']) {
        const pre = await go(flags(), fresh({ userInfo: { [field]: 'buyin' } }));
        assert.equal(pre.code, 0, pre.err);
        assert.equal(item(pre).blocked, true, field);
        assert.match(item(pre).detail, new RegExp(`这个登录是从百应进入的（user/info 的 userInfo\\.${field} 是 "buyin"）：页面会发另一个 orderChannel`), field);
        assert.deepEqual(pre.json().reads.orderChannel.fromBuyin, [`userInfo.${field}`]);
        const run = await go([...flags(), ...RUN], fresh({ userInfo: { [field]: 'buyin' } }));
        assert.equal(run.code, 1, field);
        assert.equal(item(run).notSent, true, field);
        assert.deepEqual(writesOf(run), [], field);
    }
    for (const userInfo of [{ enterFrom: 'qianchuan', loginFrom: '' }, { enterFrom: 'BUYIN' }, {}]) {
        const r = await go([...flags(), ...RUN], fresh({ userInfo }));
        assert.equal(r.code, 0, `${JSON.stringify(userInfo)}: ${r.err}`);
        assert.deepEqual(r.json().reads.orderChannel, { sent: 1, pageSends: 1, checked: true, fromBuyin: [] });
        assert.equal(JSON.parse(writesOf(r)[0].body).orderChannel, 1);
    }
    assert.deepEqual(liveOrderChannel({}).fromBuyin, [], 'no userInfo is the page\'s {}');
    assert.deepEqual(liveOrderChannel({ userInfo: null }).pageSends, 1);
    const odd = await go([...flags(), ...RUN], fresh({ userInfo: { enterFrom: 3 } }));
    assert.equal(odd.code, 1);
    assert.match(odd.err, /SCHEMA_MISMATCH.*"userInfo\.enterFrom" is a number, not text/);
    assert.deepEqual(writesOf(odd), []);
});

test('a 合作达人-直播 抖音号 (authTypes contains 5) gets the LOUD warning that its body is unverified on the two block lists — in the result and on stderr before the send — and the body is NOT changed', async () => {
    const pre = await go(flags(), fresh({ awemesLive: [awemeLiveRow({ authTypes: [1, 5] })] }));
    assert.equal(pre.code, 0, pre.err);
    const [w] = pre.json().warnings;
    assert.match(w, /^THE REQUEST IS UNVERIFIED ON ONE POINT for this 抖音号: it is a 合作达人-直播 account \(authTypes contains 5\)/);
    assert.match(w, /blockVideoMaterial: \[\] and blockImageMaterials: \[\]/);
    assert.match(w, /This command does not send the two lists\. Compare this body with the page's own request/);
    assert.match(pre.err, /THE REQUEST IS UNVERIFIED ON ONE POINT/);
    const proc = pre.json().bodyPreview.deliveryCmds[0].createCreativeInfo.proceduralCreative;
    assert.deepEqual(Object.keys(proc), ['videoMaterial', 'imageMaterial', 'titleMaterial', 'roomMaterial'], 'no block lists in the body');
    const goRec = async (argv, state) => {
        const inner = platform(state);
        let atWrite = null;
        const errs = [];
        const factory = pageFactory(async (req) => { if (req.url.pathname === P.create) atWrite = errs.join(''); return inner(req); });
        const { main } = await import('../src/cli.mjs');
        const code = await main(['qianchuan', 'plan-create-uni-live', ...argv], {
            stdout: { write() {} }, stderr: { write: (s) => errs.push(s) }, env: {}, makeTransport: factory.make, commands: { qianchuan: { 'plan-create-uni-live': cmd } },
        });
        return { code, atWrite };
    };
    const run = await goRec([...flags(), ...RUN], fresh({ awemesLive: [awemeLiveRow({ authTypes: [5] })] }));
    assert.equal(run.code, 0);
    assert.match(run.atWrite, /THE REQUEST IS UNVERIFIED ON ONE POINT/, 'said before the create left');
    for (const authTypes of [[1], [3], [], undefined]) assert.equal(cooperatorLiveWarning(authTypes), null, JSON.stringify(authTypes));
    const plain = await go(flags(), fresh({ awemesLive: [awemeLiveRow({ authTypes: [3] })] }));
    assert.deepEqual(plain.json().warnings, []);
});

// -- the pure rules, branch by branch ---------------------------------------------------------------------------------------------------------------------------------------

test('liveRoiCheck and liveBudgetCheck: the page\'s range, its first message, and the unread sentence', () => {
    const s = (over = {}) => ({ available: true, reason: null, outputs: 2, payRoiSuggestion: 2, pureRoiSuggestion: 3, roi2UpperBound: 8, ...over });
    assert.equal(liveRoiCheck(8, s()).verdict, 'warning', 'at the cap: no error, above the suggestion: the warning');
    assert.equal(liveRoiCheck(8.01, s()).blocked, '支持范围：0.01 ~ 8，最多两位小数');
    assert.equal(liveRoiCheck(9, s()).warning, null, 'an error is the first message: no warning with it');
    assert.equal(liveRoiCheck(3, s()).verdict, 'ok');
    assert.equal(liveRoiCheck(9000, s({ roi2UpperBound: null })).verdict, 'warning');
    assert.match(liveRoiCheck(9000, s({ roi2UpperBound: null })).unread, /names no roi2UpperBound/);
    assert.match(liveRoiCheck(2, { available: false, reason: 'r' }).unread, /ROI cap was NOT read \(roi2-goal\/batch-get-suggestion: r\)/);
    assert.equal(liveRoiCheck(2, s()).unread, null);
    assert.deepEqual(LIVE_ROI_RANGE, { min: 0.01, max: 10000 });
    const b = (over = {}) => ({ available: true, reason: null, budget: 800, suggestedBudget: 800, budgetMin: 500, budgetMax: 20000, budgetMinText: null, ...over });
    const units = (yuan) => String(BigInt(Math.round(yuan * 100)) * 1000n);
    assert.equal(liveBudgetCheck(units(499.99), b()).blocked, '预算不少于500元，不超过20,000元，请正确输入');
    assert.equal(liveBudgetCheck(units(500), b()).verdict, 'warning');
    assert.equal(liveBudgetCheck(units(800), b()).verdict, 'ok');
    assert.equal(liveBudgetCheck(units(20000.01), b()).verdict, 'blocked');
    assert.equal(liveBudgetCheck(units(300), b({ budgetMin: 0, budgetMax: null })).blocked, null);
    assert.equal(liveBudgetCheck(units(300), { available: false, reason: 'x' }).warning, null, 'no suggestion, no warning');
    assert.deepEqual(LIVE_BUDGET_RANGE, { min: 300, max: 999999999.99 });
    assert.deepEqual(liveRoiSuggestionFromAnswer(ok({ getSuggestedRoiGoalOutputs: [{ ecpRoi2Goal: '2.40' }, { ecpRoi2Goal: 0, roi2UpperBound: '0' }] }), 'w'), {
        available: true, reason: null, outputs: 2, payRoiSuggestion: 2.4, pureRoiSuggestion: 0, roi2UpperBound: 0,
    });
});

test('the help says what is read before the write, what blocks, what warns and what is not read — and keeps the availability statement (grade B, previewable, verified offline, not really executed)', () => {
    const text = cmd.help.replace(/\s+/g, ' ');
    for (const must of [
        'What is read before the write (a preview makes the same reads and writes nothing), in this order: user/info and get-whitelist',
        `GET ${P.suggestedBudget} awemeId, smartBidType 0, marGoal 2, externalAction 169, deepExternalAction (576 on an account with the whitelist flag uni_net_roi_nobid_adv, else 326)`,
        `POST ${P.roiSuggestion} { getSuggestedRoiGoalInputs: [ { marGoal 2, authorId <the 抖音号>, deepExternalAction 326, adId 0 }, { …, deepExternalAction 576, adId 0 } ] }`,
        'with --execute the risk decision once more right before the create', 'Neither suggestion read changes the request',
        'BLOCKED (FAILED, nothing sent, the page\'s words): a goal above the 净成交ROI roi2UpperBound ("支持范围：0.01 ~ <cap>，最多两位小数")',
        'a budget outside the platform\'s budgetMin ~ budgetMax ("预算不少于<min>元，不超过<max>元，请正确输入")', 'a session that entered from 百应 (user/info userInfo.enterFrom or loginFrom "buyin"',
        'A WARNING only (the page lets the plan be published', 'a budget below the suggested budget ("预算偏低，…")',
        'NOT READ: a suggestion read the platform refuses, or an answer without the entry or the bound, is not a block', 'the warnings say that the bound was NOT read',
        'An answer of another shape stops the run (SCHEMA_MISMATCH, nothing sent), a wall stops it at exit 76 and a lost login at 77',
        'A 合作达人-直播 抖音号 (authTypes contains 5) gets a LOUD WARNING: the request for it is UNVERIFIED on one point',
        'Evidence: grade B', 'Availability: previewable, execution path verified offline against a fake platform; not really executed',
        'reads.budgetSuggestion, reads.roiSuggestion',
    ]) assert.ok(text.includes(must), `the help says: ${must}`);
});
