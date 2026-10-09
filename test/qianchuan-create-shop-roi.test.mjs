import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { DyError } from '../src/errors.mjs';
import { SITES } from '../src/sites.mjs';
import {
    BASELINE_GOAL_TYPE, SUGGESTION_PATH, graphGoalOverrides, numberLike, overallShopSuggestionInput, productSuggestionInput, productRoiCapProblem, readRoiSuggestion, readShopRoiSuggestion,
    suggestionFromAnswer, suggestionRequest,
} from '../src/commands/qianchuan/create-shop-roi.mjs';
import { AAVID, AWEME, GFVERSION, P, PLAN_ID, pageFactory, raw } from './qianchuan-create-shop-helpers.mjs';

// The account's ROI cap and the platform's suggested goal (create-shop-roi.mjs): the request the page builds for each form, how the answer is read, and the check the page makes with it.
// The request shapes are the page's code (grade B); the ANSWER of roi2-goal/batch-get-suggestion is the page's reading of it (grade C: no capture holds it), so every answer here is
// hand-built and says so. Every id and number is made up.

const ACCOUNT = { aavid: AAVID, gfversion: GFVERSION };
const P1 = '1000000000000000301';
const P2 = '1000000000000000302';
const ok = (data) => ({ status_code: 0, message: 'success', data });
const output = (over = {}) => ({ ecpRoi2Goal: 3.5, roi2UpperBound: 8, whiteListMap: { dualCommissionCreationDeliveryLogic: true }, ...over });
const setup = (handler) => {
    const factory = pageFactory(handler);
    return { factory, t: factory.make(SITES.qianchuan) };
};
const mismatch = (promise, pattern) => assert.rejects(promise, (err) => err instanceof DyError && err.code === 'SCHEMA_MISMATCH' && pattern.test(err.message), String(pattern));

test('the fixture tells its fields apart: the goal, the cap and the two ids of the tests each have their own value', () => {
    const o = output();
    assert.notEqual(o.ecpRoi2Goal, o.roi2UpperBound);
    assert.equal(new Set([AWEME, AAVID, P1, P2, PLAN_ID]).size, 5);
});

test('overallShopSuggestionInput: the input the whole-shop form builds (`B` of SuggestRoi2GoalForOverallShop) — the keys in the page\'s order, filledRoi2Goal only once a goal is typed', () => {
    const input = overallShopSuggestionInput({ userId: AWEME, filled: 2.5, graph: false });
    assert.equal(JSON.stringify(input), JSON.stringify({
        marGoal: 1, authorId: AWEME, isUniPromShop: true, blockProductList: [], overallROICostItems: [3, 4], deepExternalAction: 576, adlabScene: 1,
        whiteListMap: { overallMarketingSuggestRoiGraph: false }, filledRoi2Goal: 2.5,
    }));
    const baseline = overallShopSuggestionInput({ userId: AWEME });
    assert.equal('filledRoi2Goal' in baseline, false, 'the first (baseline) request carries no goal');
    assert.equal(JSON.stringify(baseline), JSON.stringify(overallShopSuggestionInput({ userId: AWEME, filled: undefined })));
    assert.equal(overallShopSuggestionInput({ userId: AWEME, graph: true }).whiteListMap.overallMarketingSuggestRoiGraph, true);
    for (const notTrue of ['yes', 1, 'true', null, undefined, {}]) assert.equal(overallShopSuggestionInput({ userId: AWEME, graph: notTrue }).whiteListMap.overallMarketingSuggestRoiGraph, false, String(notTrue));
    // no 抖音号: the page's authorId is "0"
    for (const none of [undefined, null, '']) assert.equal(overallShopSuggestionInput({ userId: none }).authorId, '0', String(none));
    // a goal of 0 is still a goal the caller typed: it is sent
    assert.equal(overallShopSuggestionInput({ userId: AWEME, filled: 0 }).filledRoi2Goal, 0);
    // the lists are copies
    const excluded = [P1];
    const withExcluded = overallShopSuggestionInput({ userId: AWEME, blockProductList: excluded });
    excluded.push(P2);
    assert.deepEqual(withExcluded.blockProductList, [P1]);
    const a = overallShopSuggestionInput({ userId: AWEME });
    a.overallROICostItems.push(9);
    assert.deepEqual(overallShopSuggestionInput({ userId: AWEME }).overallROICostItems, [3, 4], 'the shared cost items cannot be changed through a result');
});

test('productSuggestionInput: the input the 商品自选 form builds (module 62383): the 抖音号, marGoal 1, the deep goal, the product ids — no adId on a create', () => {
    const input = productSuggestionInput({ userId: AWEME, productIds: [P1, P2] });
    assert.equal(JSON.stringify(input), JSON.stringify({ authorId: AWEME, marGoal: 1, deepExternalAction: 576, productIds: [P1, P2] }));
    assert.equal(productSuggestionInput({ userId: AWEME, productIds: [P1], deepExternalAction: 326 }).deepExternalAction, 326);
    const ids = [P1];
    const made = productSuggestionInput({ userId: AWEME, productIds: ids });
    ids.push(P2);
    assert.deepEqual(made.productIds, [P1]);
});

test('suggestionRequest: a signed POST of { getSuggestedRoiGoalInputs } to the endpoint the page uses, the account and the version in the query, the signature the page\'s request layer computes', () => {
    const input = overallShopSuggestionInput({ userId: AWEME, filled: 2.5 });
    const request = suggestionRequest(ACCOUNT, [input]);
    assert.equal(request.method, 'POST');
    const url = new URL(request.url);
    assert.equal(url.pathname, SUGGESTION_PATH);
    assert.equal(SUGGESTION_PATH, '/ad/api/creation/v1/roi2-goal/batch-get-suggestion');
    assert.deepEqual(Object.fromEntries(url.searchParams), { aavid: AAVID, gfversion: GFVERSION });
    assert.equal(request.body, JSON.stringify({ getSuggestedRoiGoalInputs: [input] }));
    const header = (name) => request.headers.find(([k]) => k === name)?.[1];
    assert.equal(header('Content-Type'), 'application/json');
    const key = header('qc-key');
    const date = header('qc-date');
    assert.match(key, /^[0-9a-z]{8}$/);
    const text = [key, [request.body, 'POST', SUGGESTION_PATH, date].join('M#N'), key].join('X&Y').toUpperCase();
    assert.equal(header('qc-auth'), crypto.createHash('md5').update(text).digest('hex'), 'qc-auth recomputed with the page\'s formula');
    assert.equal(request.headers.some(([k]) => k === 'X-CSRFToken'), false, 'no token: the write context is not used for a read');
});

test('numberLike: the page coerces with Number(): a number of 0 or more, or text of a plain decimal; absent is null; a real 0 stays 0; anything else is a changed answer', () => {
    for (const [v, expected] of [[8, 8], [0, 0], [3.5, 3.5], ['8', 8], ['8.50', 8.5], ['0', 0], [undefined, null], [null, null]]) assert.equal(numberLike(v, 'x', 'n'), expected, String(v));
    for (const bad of [-1, NaN, Infinity, '', ' 8', '8 ', '-8', '1e3', 'abc', true, {}, [], [8]]) assert.throws(() => numberLike(bad, 'x', 'n'), (e) => e instanceof DyError && e.code === 'SCHEMA_MISMATCH', String(bad));
});

test('suggestionFromAnswer: the FIRST output as the page reads it — the suggested goal, the cap and the platform\'s dual-commission flag; a missing field is null, a real 0 stays 0', () => {
    assert.deepEqual(suggestionFromAnswer(ok({ getSuggestedRoiGoalOutputs: [output()] }), 'w'), {
        available: true, reason: null, outputs: 1, ecpRoi2Goal: 3.5, roi2UpperBound: 8, dualCommissionCreationDeliveryLogic: true, historySetRoi: null,
    });
    // only the first output counts, however many the platform sends (the page takes [0])
    const two = suggestionFromAnswer(ok({ getSuggestedRoiGoalOutputs: [output(), output({ ecpRoi2Goal: 9, roi2UpperBound: 99 })] }), 'w');
    assert.deepEqual([two.ecpRoi2Goal, two.roi2UpperBound, two.outputs], [3.5, 8, 2]);
    // fields the platform leaves out
    assert.deepEqual(suggestionFromAnswer(ok({ getSuggestedRoiGoalOutputs: [{}] }), 'w'), {
        available: true, reason: null, outputs: 1, ecpRoi2Goal: null, roi2UpperBound: null, dualCommissionCreationDeliveryLogic: null, historySetRoi: null,
    });
    // the goal the shop set last, which the page's graph flow reads from the baseline answer
    const hist = suggestionFromAnswer(ok({ getSuggestedRoiGoalOutputs: [output({ overallRoiHistoryData: { historySetRoi: 4.25 } })] }), 'w');
    assert.equal(hist.historySetRoi, 4.25);
    assert.equal(suggestionFromAnswer(ok({ getSuggestedRoiGoalOutputs: [output({ overallRoiHistoryData: { historySetRoi: 0 } })] }), 'w').historySetRoi, 0, 'a real 0 stays 0');
    assert.equal(suggestionFromAnswer(ok({ getSuggestedRoiGoalOutputs: [output({ overallRoiHistoryData: {} })] }), 'w').historySetRoi, null);
    assert.equal(suggestionFromAnswer(ok({ getSuggestedRoiGoalOutputs: [output({ overallRoiHistoryData: null })] }), 'w').historySetRoi, null);
    const zero = suggestionFromAnswer(ok({ getSuggestedRoiGoalOutputs: [{ ecpRoi2Goal: 0, roi2UpperBound: 0, whiteListMap: {} }] }), 'w');
    assert.deepEqual([zero.ecpRoi2Goal, zero.roi2UpperBound, zero.dualCommissionCreationDeliveryLogic], [0, 0, null]);
    const text = suggestionFromAnswer(ok({ getSuggestedRoiGoalOutputs: [{ ecpRoi2Goal: '3.5', roi2UpperBound: '8.25', whiteListMap: { dualCommissionCreationDeliveryLogic: false } }] }), 'w');
    assert.deepEqual([text.ecpRoi2Goal, text.roi2UpperBound, text.dualCommissionCreationDeliveryLogic], [3.5, 8.25, false]);
    // no usable first output: the page's own read throws inside a try/catch and carries on — reported as "not available", with the reason, never as a suggestion of 0
    for (const [data, reason] of [[{}, /no getSuggestedRoiGoalOutputs/], [{ getSuggestedRoiGoalOutputs: null }, /no getSuggestedRoiGoalOutputs/], [{ getSuggestedRoiGoalOutputs: [] }, /is empty/]]) {
        const r = suggestionFromAnswer(ok(data), 'w');
        assert.equal(r.available, false);
        assert.match(r.reason, reason);
        assert.deepEqual([r.ecpRoi2Goal, r.roi2UpperBound, r.dualCommissionCreationDeliveryLogic], [null, null, null]);
    }
    // a changed shape is SCHEMA_MISMATCH
    const bad = (data, pattern) => assert.throws(() => suggestionFromAnswer(ok(data), 'w'), (e) => e instanceof DyError && e.code === 'SCHEMA_MISMATCH' && pattern.test(e.message), JSON.stringify(data));
    bad({ getSuggestedRoiGoalOutputs: {} }, /"getSuggestedRoiGoalOutputs" is an object, not a list/);
    bad({ getSuggestedRoiGoalOutputs: 'x' }, /is a string, not a list/);
    bad({ getSuggestedRoiGoalOutputs: [null] }, /getSuggestedRoiGoalOutputs\[0\] is null, not an object/);
    bad({ getSuggestedRoiGoalOutputs: [[]] }, /is a list, not an object/);
    bad({ getSuggestedRoiGoalOutputs: [7] }, /is a number, not an object/);
    bad({ getSuggestedRoiGoalOutputs: [{ ecpRoi2Goal: {} }] }, /"ecpRoi2Goal" is an object/);
    bad({ getSuggestedRoiGoalOutputs: [{ roi2UpperBound: 'high' }] }, /"roi2UpperBound" is a string \(not a plain decimal\)/);
    bad({ getSuggestedRoiGoalOutputs: [{ roi2UpperBound: -1 }] }, /negative/);
    bad({ getSuggestedRoiGoalOutputs: [{ whiteListMap: [] }] }, /whiteListMap is a list, not an object/);
    bad({ getSuggestedRoiGoalOutputs: [{ overallRoiHistoryData: [] }] }, /overallRoiHistoryData is a list, not an object/);
    bad({ getSuggestedRoiGoalOutputs: [{ overallRoiHistoryData: 'x' }] }, /overallRoiHistoryData is a string, not an object/);
    bad({ getSuggestedRoiGoalOutputs: [{ overallRoiHistoryData: { historySetRoi: 'high' } }] }, /"overallRoiHistoryData.historySetRoi" is a string \(not a plain decimal\)/);
    bad({ getSuggestedRoiGoalOutputs: [{ overallRoiHistoryData: { historySetRoi: -2 } }] }, /negative/);
    bad({ getSuggestedRoiGoalOutputs: [{ whiteListMap: { dualCommissionCreationDeliveryLogic: 'on' } }] }, /dualCommissionCreationDeliveryLogic is a string, not true\/false/);
    assert.throws(() => suggestionFromAnswer({ status_code: 0 }, 'w'), (e) => e instanceof DyError && e.code === 'SCHEMA_MISMATCH' && /"data" is missing/.test(e.message));
    assert.throws(() => suggestionFromAnswer({ status_code: 0, data: [] }, 'w'), (e) => e instanceof DyError && e.code === 'SCHEMA_MISMATCH');
});

test('readRoiSuggestion: one signed POST for the inputs, the first output read; the platform\'s refusal of the read is "not available" with its words, every other failure stops the run', async () => {
    const seen = [];
    const { t, factory } = setup(async (req) => { seen.push(req); return ok({ getSuggestedRoiGoalOutputs: [output()] }); });
    const input = overallShopSuggestionInput({ userId: AWEME, filled: 2.5 });
    const got = await readRoiSuggestion(t, ACCOUNT, [input], 'x');
    assert.deepEqual([got.available, got.ecpRoi2Goal, got.roi2UpperBound], [true, 3.5, 8]);
    assert.equal(factory.sent.length, 1);
    assert.deepEqual([factory.sent[0].method, factory.sent[0].path, factory.sent[0].query], ['POST', P.suggestion, { aavid: AAVID, gfversion: GFVERSION }]);
    assert.deepEqual(seen[0].body, { getSuggestedRoiGoalInputs: [input] });

    // the platform says no to the read (a business error): the page swallows it; so does this, and says so
    const refused = await readRoiSuggestion(setup(async () => ({ status_code: 40002, message: '建议服务暂不可用' })).t, ACCOUNT, [input]);
    assert.equal(refused.available, false);
    assert.match(refused.reason, /40002.*建议服务暂不可用/);
    assert.deepEqual([refused.ecpRoi2Goal, refused.roi2UpperBound, refused.historySetRoi], [null, null, null]);

    // a changed answer, a login, a wall, an empty 200 and a request that never left all stop the run
    await mismatch(readRoiSuggestion(setup(async () => ok({ getSuggestedRoiGoalOutputs: 'x' })).t, ACCOUNT, [input]), /not a list/);
    await assert.rejects(readRoiSuggestion(setup(async () => ({ status_code: 40101, message: '登录信息已失效，请重新登录' })).t, ACCOUNT, [input]), (e) => e instanceof DyError && e.exitCode === 77);
    await assert.rejects(readRoiSuggestion(setup(async () => raw({ sent: true, status: 429, responseURL: 'https://x', contentType: 'application/json', text: '{}', headerNames: [] })).t, ACCOUNT, [input]), (e) => e instanceof DyError && e.exitCode === 76);
    await mismatch(readRoiSuggestion(setup(async () => raw({ sent: true, status: 200, responseURL: 'https://x', contentType: 'application/json', text: '', headerNames: [] })).t, ACCOUNT, [input]), /not JSON/);
    await assert.rejects(readRoiSuggestion(setup(async () => raw({ sent: false, error: 'no tab' })).t, ACCOUNT, [input]), (e) => e instanceof DyError && e.code === 'NOT_SENT');
});

test('graphGoalOverrides: the page\'s `ho` for the create page — two inputs carrying the goal; a goal NOT above the suggested one also carries the history baseline in the first', () => {
    assert.deepEqual(BASELINE_GOAL_TYPE, { adGoal: 1, suggestGoal: 2, history: 3 });
    // not above the suggested goal (equal included): the history baseline in the first input, the second is the goal alone
    assert.deepEqual(graphGoalOverrides({ roi: 2.5, suggestedGoal: 3.5, historySetRoi: 4 }), [{ filledRoi2Goal: 2.5, baseLineRoi2Goal: 4, baseLineRoi2GoalType: 3 }, { filledRoi2Goal: 2.5 }]);
    assert.deepEqual(graphGoalOverrides({ roi: 3.5, suggestedGoal: 3.5, historySetRoi: 4 })[0], { filledRoi2Goal: 3.5, baseLineRoi2Goal: 4, baseLineRoi2GoalType: 3 }, 'equal is "not above"');
    // no history: the baseline goal is 0, as the page reads it
    assert.deepEqual(graphGoalOverrides({ roi: 2.5, suggestedGoal: 3.5 })[0], { filledRoi2Goal: 2.5, baseLineRoi2Goal: 0, baseLineRoi2GoalType: 3 });
    assert.deepEqual(graphGoalOverrides({ roi: 2.5, suggestedGoal: 3.5, historySetRoi: 0 })[0].baseLineRoi2Goal, 0);
    // above the suggested goal, or no suggested goal at all: the default scenario, the goal twice
    assert.deepEqual(graphGoalOverrides({ roi: 3.51, suggestedGoal: 3.5, historySetRoi: 4 }), [{ filledRoi2Goal: 3.51 }, { filledRoi2Goal: 3.51 }]);
    assert.deepEqual(graphGoalOverrides({ roi: 2.5, suggestedGoal: 0, historySetRoi: 4 }), [{ filledRoi2Goal: 2.5 }, { filledRoi2Goal: 2.5 }]);
    assert.deepEqual(graphGoalOverrides({ roi: 2.5 }), [{ filledRoi2Goal: 2.5 }, { filledRoi2Goal: 2.5 }]);
    // a goal the page's own validators refuse (none; 10000 and above) is not tried with a baseline
    for (const roi of [undefined, 0, 1e4, 12345]) assert.deepEqual(graphGoalOverrides({ roi, suggestedGoal: 3.5, historySetRoi: 4 }), [{ filledRoi2Goal: roi }, { filledRoi2Goal: roi }], String(roi));
    assert.deepEqual(graphGoalOverrides({ roi: 9999.99, suggestedGoal: 3.5 }), [{ filledRoi2Goal: 9999.99 }, { filledRoi2Goal: 9999.99 }], 'just under the page\'s 10000');
    // 10000 is illegal for the page whatever the suggested goal is (`t >= 1e4`); 9999.99 is not
    assert.deepEqual(graphGoalOverrides({ roi: 1e4, suggestedGoal: 20000, historySetRoi: 4 }), [{ filledRoi2Goal: 1e4 }, { filledRoi2Goal: 1e4 }]);
    assert.deepEqual(graphGoalOverrides({ roi: 9999.99, suggestedGoal: 20000, historySetRoi: 4 })[0], { filledRoi2Goal: 9999.99, baseLineRoi2Goal: 4, baseLineRoi2GoalType: 3 });
});

test('readShopRoiSuggestion: without the graph flag ONE input with the goal; with it the baseline first, then the page\'s list of two — the first output is the one read, the baseline\'s numbers come along', async () => {
    const out = (over) => ok({ getSuggestedRoiGoalOutputs: [output(over), output({ ecpRoi2Goal: 9, roi2UpperBound: 99 })] });
    // no graph
    const plain = setup(async () => out());
    const a = await readShopRoiSuggestion(plain.t, ACCOUNT, { userId: AWEME, filled: 2.5, graph: false });
    assert.deepEqual(plain.factory.sent.map((s) => JSON.parse(s.body)), [{ getSuggestedRoiGoalInputs: [overallShopSuggestionInput({ userId: AWEME, filled: 2.5, graph: false })] }]);
    assert.deepEqual([a.available, a.ecpRoi2Goal, a.roi2UpperBound, a.baseline], [true, 3.5, 8, undefined]);
    // anything but exactly true is no graph (the flag is a boolean by the time it gets here)
    const not = setup(async () => out());
    await readShopRoiSuggestion(not.t, ACCOUNT, { userId: AWEME, filled: 2.5, graph: undefined });
    assert.equal(not.factory.sent.length, 1);
    // graph, a goal below the suggested one: the baseline (no goal), then two inputs, the first with the history baseline
    const seq = [];
    const g = setup(async (req) => {
        seq.push(req.body);
        return seq.length === 1 ? out({ ecpRoi2Goal: 3.5, roi2UpperBound: 6, overallRoiHistoryData: { historySetRoi: 4.25 } }) : out({ ecpRoi2Goal: 3.5, roi2UpperBound: 7 });
    });
    const b = await readShopRoiSuggestion(g.t, ACCOUNT, { userId: AWEME, filled: 2.5, graph: true });
    const base = overallShopSuggestionInput({ userId: AWEME, graph: true });
    assert.deepEqual(seq, [
        { getSuggestedRoiGoalInputs: [base] },
        { getSuggestedRoiGoalInputs: [{ ...base, filledRoi2Goal: 2.5, baseLineRoi2Goal: 4.25, baseLineRoi2GoalType: 3 }, { ...base, filledRoi2Goal: 2.5 }] },
    ]);
    assert.equal(JSON.stringify(Object.keys(JSON.parse(g.factory.sent[1].body).getSuggestedRoiGoalInputs[0])), JSON.stringify([...Object.keys(base), 'filledRoi2Goal', 'baseLineRoi2Goal', 'baseLineRoi2GoalType']), 'the page\'s key order');
    assert.deepEqual([b.available, b.roi2UpperBound, b.ecpRoi2Goal], [true, 7, 3.5], 'the cap is the one of the request that carries the goal');
    assert.deepEqual(b.baseline, { ecpRoi2Goal: 3.5, historySetRoi: 4.25 });
    // graph, a goal above the suggested one: the goal twice, no baseline fields
    seq.length = 0;
    await readShopRoiSuggestion(g.t, ACCOUNT, { userId: AWEME, filled: 4, graph: true });
    assert.deepEqual(seq[1].getSuggestedRoiGoalInputs, [{ ...base, filledRoi2Goal: 4 }, { ...base, filledRoi2Goal: 4 }]);
    // graph, no goal typed: the baseline's own answer is the first output, asked once
    const once = setup(async () => out({ ecpRoi2Goal: 3.5, roi2UpperBound: 6 }));
    const c = await readShopRoiSuggestion(once.t, ACCOUNT, { userId: AWEME, filled: undefined, graph: true });
    assert.equal(once.factory.sent.length, 1);
    assert.deepEqual([c.available, c.ecpRoi2Goal, c.roi2UpperBound], [true, 3.5, 6]);
    // a baseline that names no history goal and no suggested goal: the page's zero rule — the history baseline is 0, and no suggested goal means the goal is not "below" it
    const bare = setup(async () => ok({ getSuggestedRoiGoalOutputs: [{ roi2UpperBound: 6 }, output()] }));
    await readShopRoiSuggestion(bare.t, ACCOUNT, { userId: AWEME, filled: 0.5, graph: true });
    assert.deepEqual(JSON.parse(bare.factory.sent[1].body).getSuggestedRoiGoalInputs, [{ ...base, filledRoi2Goal: 0.5 }, { ...base, filledRoi2Goal: 0.5 }], 'no suggested goal: the default scenario, no baseline fields');
    const noHistory = setup(async () => ok({ getSuggestedRoiGoalOutputs: [{ ecpRoi2Goal: 3.5 }, output()] }));
    await readShopRoiSuggestion(noHistory.t, ACCOUNT, { userId: AWEME, filled: 2.5, graph: true });
    assert.deepEqual(JSON.parse(noHistory.factory.sent[1].body).getSuggestedRoiGoalInputs[0], { ...base, filledRoi2Goal: 2.5, baseLineRoi2Goal: 0, baseLineRoi2GoalType: 3 }, 'no history goal: 0, as the page reads it');
    // a refused baseline is no suggestion and asks nothing more; a refused main read is none either — both with the platform's words
    const noBase = setup(async () => ({ status_code: 40002, message: '建议服务暂不可用' }));
    const d = await readShopRoiSuggestion(noBase.t, ACCOUNT, { userId: AWEME, filled: 2.5, graph: true });
    assert.equal(d.available, false);
    assert.match(d.reason, /建议服务暂不可用/);
    assert.equal(noBase.factory.sent.length, 1);
    let n = 0;
    const noMain = setup(async () => (++n === 1 ? out() : { status_code: 40003, message: '主建议不可用' }));
    const e = await readShopRoiSuggestion(noMain.t, ACCOUNT, { userId: AWEME, filled: 2.5, graph: true });
    assert.equal(e.available, false);
    assert.match(e.reason, /主建议不可用/);
    assert.deepEqual(e.baseline, { ecpRoi2Goal: 3.5, historySetRoi: null });
    // a changed answer, a login or a wall in EITHER read stops the run
    await mismatch(readShopRoiSuggestion(setup(async () => ok({ getSuggestedRoiGoalOutputs: 'x' })).t, ACCOUNT, { userId: AWEME, filled: 2.5, graph: true }), /not a list/);
    let m = 0;
    await mismatch(readShopRoiSuggestion(setup(async () => (++m === 1 ? out() : ok({ getSuggestedRoiGoalOutputs: 'x' }))).t, ACCOUNT, { userId: AWEME, filled: 2.5, graph: true }), /not a list/);
    await assert.rejects(readShopRoiSuggestion(setup(async () => ({ status_code: 40101, message: '登录信息已失效，请重新登录' })).t, ACCOUNT, { userId: AWEME, filled: 2.5, graph: true }), (err) => err instanceof DyError && err.exitCode === 77);
});

test('productRoiCapProblem: the 商品自选 page\'s cap — an error only for the deep goal 净成交ROI, with the dual-commission flag and a cap set, when the goal is above it', () => {
    const s = (over = {}) => ({ available: true, roi2UpperBound: 8, dualCommissionCreationDeliveryLogic: true, ...over });
    const MESSAGE = (cap) => `当前设置过高，为保障基本的跑量能力，最大不超过${cap}`;
    assert.equal(productRoiCapProblem(8.01, s()), MESSAGE(8));
    assert.equal(productRoiCapProblem(8, s()), null, 'a goal equal to the cap is allowed');
    assert.equal(productRoiCapProblem(2, s()), null);
    assert.equal(productRoiCapProblem(9, s({ roi2UpperBound: 8.5 })), MESSAGE(8.5));
    // the flag decides: without it the page makes no cap error on this form
    for (const flag of [false, null, undefined]) assert.equal(productRoiCapProblem(9, s({ dualCommissionCreationDeliveryLogic: flag })), null, String(flag));
    // no cap, a zero cap: no error
    for (const cap of [null, 0]) assert.equal(productRoiCapProblem(9999, s({ roi2UpperBound: cap })), null, String(cap));
    // the other deep goal (326) has its own rule, not modelled: no verdict
    assert.equal(productRoiCapProblem(9, s(), 326), null);
    assert.equal(productRoiCapProblem(9, s(), 576), MESSAGE(8));
    // nothing read, or nothing available: nothing is concluded
    assert.equal(productRoiCapProblem(9, null), null);
    assert.equal(productRoiCapProblem(9, undefined), null);
    assert.equal(productRoiCapProblem(9, s({ available: false })), null);
    assert.equal(productRoiCapProblem(9, s({ available: undefined })), null);
});
