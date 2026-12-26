// `crowd-old-customer` (one tier of the 编辑老客 page) against a simulated platform: crowd_v2?custom=false lists the official rows (the page reads page 1 of 12 and turns each into a tier),
// POST crm/crowd with overrideCrowdId overrides one. NO tier row of an account has been seen live — the account checked has the five 用户资产 types instead, which is also tested — so the
// tier rows here are the page code's, with invented amounts. Asserted: the page's reading of the five rows, its rules, the body (key order, JSON text, whole 元, the sentence), one POST
// for the named tier only, the list read before and after with the other four unchanged, and every refusal.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    CYCLES, DIALOG, ERRORS, OLD_CUSTOMER_NAME, TIER_COUNT, TIER_NAMES, checkAmount, checkCycle, checkTier, cycleLabel, describeTier, formatAmount, judgeOldCustomer, observedAfter,
    overrideBody, overrideTierProblem, readOfficialRows, requestedAfter, ruleShape, tierOf, tierRule, tiersText, validateTiers,
} from '../src/ark/crowd-old-customer.mjs';
import { assertWriteRequest, writeEntry } from '../src/write-guard.mjs';
import { isReadRequest } from '../src/read-guard.mjs';
import { decodeXsCommon, profileForPath } from '../src/sign.mjs';
import * as cmd from '../src/commands/crowd-old-customer.mjs';
import { cli, fakeChrome } from './support/cli.mjs';
import { harness, ok, usage } from './support/http-harness.mjs';

const LIST = '/api/edith/crm/crowd_v2';
const CROWD = '/api/edith/crm/crowd';
const refused = (e) => e.code === 'WRITE_GUARD' && e.requestNotSent === true;
const mismatch = (e) => e.code === 'SCHEMA_MISMATCH';
const CYCLE_30 = 7000049;

/** A tier row as the 编辑老客 page reads it (invented amounts). The platform's own rows write k and v as text. */
const ruleText = (min, max, cycle = CYCLE_30) => JSON.stringify({
    relation: 'and', children: [{ k: String(cycle), v: String(min), o: 'GREATER' }, ...(max === null ? [] : [{ k: String(cycle), v: String(max), o: 'LESS_EQUAL' }])],
});
const tierRow = (n, min, max, extra = {}) => ({
    id: 9000 + n, name: '老客', custom: false, ableEdit: true, overrideCrowdId: `OC-${n}`, crowdDesc: max === null ? `历史支付金额 ${min} 元及以上的用户` : `历史支付金额 ${min}~${max} 元的用户`,
    baseCondition: ruleText(min, max), estimateCrowdCounts: 10, crowdInsightStatus: 10, ...extra,
});
/** Five climbing tiers: 0~100, 100~500, 500~1,000, 1,000~5,000, 5,000 and up. */
const TIERS = () => [tierRow(1, 0, 100), tierRow(2, 100, 500), tierRow(3, 500, 1000), tierRow(4, 1000, 5000), tierRow(5, 5000, null)];
/** The account checked: the five 用户资产 types, one EQUAL tag each, no ableEdit, no overrideCrowdId. */
const ASSET_TYPES = () => ['了解', '兴趣', '新客', '老客', '亲密'].map((name, i) => ({
    id: 73100 + i, name, custom: false, crowdDesc: '说明', baseCondition: JSON.stringify({ relation: 'and', children: [{ k: String(7000056 + i), o: 'EQUAL', v: '1' }] }), estimateCrowdCounts: 5, crowdInsightStatus: 10,
}));

/** The simulated platform: page 1 of the official list; an override changes the row with that overrideCrowdId (or not, or another row too, or the sentence). */
function platform({ official = TIERS(), ignore = false, answer, alsoMoves, describeAs, reformat = false, count } = {}) {
    const st = { official: official.map((c) => ({ ...c })), writes: [], lists: [] };
    const handler = (r) => {
        if (r.method === 'GET' && r.pathname === LIST) {
            st.lists.push(r.query);
            assert.equal(r.query.custom, 'false', 'only the official tab is read');
            const size = Number(r.query.pageSize);
            const page = Number(r.query.pageNo);
            return ok({ recCrowdInfoList: st.official.slice((page - 1) * size, page * size), count: count ?? st.official.length });
        }
        if (r.method === 'POST' && r.pathname === CROWD) {
            st.writes.push({ body: r.body, rawBody: r.rawBody, search: r.search });
            if (answer) return answer;
            const info = r.body.recCrowdInfo;
            const hit = st.official.find((c) => String(c.overrideCrowdId) === String(info.overrideCrowdId));
            if (hit && !ignore) {
                const rule = JSON.parse(info.baseCondition);
                hit.baseCondition = reformat ? JSON.stringify({ children: rule.children.map((c) => ({ o: c.o, v: String(c.v), k: String(c.k) })), relation: rule.relation }, null, 1) : info.baseCondition;
                hit.crowdDesc = describeAs ?? info.crowdDesc;
                if (alsoMoves !== undefined) st.official[alsoMoves].baseCondition = ruleText(1, 2);
            }
            return ok({});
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
const rows = (list) => readOfficialRows({ count: list.length, recCrowdInfoList: list });

// ════════ the pure parts ════════

test('the options: a tier 1 to 5, whole 元 of 0 or more, a cycle of the page\'s select', () => {
    assert.deepEqual(['1', '5', ' 3 '].map(checkTier), [1, 5, 3]);
    for (const bad of [undefined, '', '0', '6', '1.5', 'a', '10', '-1']) assert.throws(() => checkTier(bad), usage, String(bad));
    assert.deepEqual(['0', '100', '999999999'].map((v) => checkAmount(v, 'min')), [0, 100, 999999999]);
    for (const bad of [undefined, '', '-1', '1.5', '1e3', '1,000', 'abc', '1'.repeat(16), ' ']) assert.throws(() => checkAmount(bad, 'min'), usage, String(bad));
    assert.deepEqual(['30', '90', '180', '365', 'all'].map(checkCycle), [7000049, 7000050, 7000051, 7000052, 7000053]);
    for (const bad of [undefined, '', '60', 'ALL', '近30天']) assert.throws(() => checkCycle(bad), usage, String(bad));
    assert.deepEqual(CYCLES.map((c) => cycleLabel(c.code)), ['近30天', '近90天', '近180天', '近365天', '历史所有']);
    assert.equal(cycleLabel(1), null);
    assert.deepEqual([TIER_COUNT, TIER_NAMES.length, OLD_CUSTOMER_NAME], [5, 5, '老客']);
});

test('the page\'s sentence, rule and body: thousands separators, the two-leaf form only when the upper bound is truthy, the keys in the page\'s order, k and v numbers, JSON text', () => {
    assert.equal(formatAmount(0), '0');
    assert.equal(formatAmount(999), '999');
    assert.equal(formatAmount(1000), '1,000');
    assert.equal(formatAmount(1234567), '1,234,567');
    assert.equal(describeTier(1000, 5000), '历史支付金额 1,000~5,000 元的用户');
    assert.equal(describeTier(5000, null), '历史支付金额 5,000 元及以上的用户');
    assert.equal(describeTier(0, 100), '历史支付金额 0~100 元的用户');
    assert.deepEqual(tierRule({ cycle: CYCLE_30, min: 100, max: 500 }), { relation: 'and', children: [{ k: CYCLE_30, v: 100, o: 'GREATER' }, { k: CYCLE_30, v: 500, o: 'LESS_EQUAL' }] });
    assert.deepEqual(tierRule({ cycle: CYCLE_30, min: 0, max: null }).children, [{ k: CYCLE_30, v: 0, o: 'GREATER' }], 'a lower bound of 0 is still a leaf (0 === min), the missing upper bound is none');
    const b = overrideBody({ cycle: CYCLE_30, min: 1000, max: 5000, overrideCrowdId: 'OC-4' });
    assert.deepEqual(Object.keys(b), ['recCrowdInfo']);
    assert.deepEqual(Object.keys(b.recCrowdInfo), ['baseCondition', 'overrideCrowdId', 'custom', 'name', 'crowdDesc']);
    assert.equal(b.recCrowdInfo.baseCondition, '{"relation":"and","children":[{"k":7000049,"v":1000,"o":"GREATER"},{"k":7000049,"v":5000,"o":"LESS_EQUAL"}]}');
    assert.deepEqual([b.recCrowdInfo.overrideCrowdId, b.recCrowdInfo.custom, b.recCrowdInfo.name, b.recCrowdInfo.crowdDesc], ['OC-4', true, '老客', '历史支付金额 1,000~5,000 元的用户']);
    assert.match(DIALOG, /对绑定的优惠券也生效/);
});

test('ruleShape reads the page\'s rule (the platform\'s text numbers too) and refuses everything else; in the writing form k and v must be numbers and the leaves exactly k, v, o', () => {
    const leaf = (o, v, k = CYCLE_30) => ({ k, v, o });
    assert.deepEqual(ruleShape({ relation: 'and', children: [leaf('GREATER', 100), leaf('LESS_EQUAL', 500)] }), { cycle: CYCLE_30, min: 100, max: 500 });
    assert.deepEqual(ruleShape({ relation: 'and', children: [leaf('GREATER', 5000)] }), { cycle: CYCLE_30, min: 5000, max: null });
    assert.deepEqual(ruleShape(JSON.parse(ruleText(100, 500))), { cycle: CYCLE_30, min: 100, max: 500 }, 'the platform writes k and v as text; the page applies Number()');
    assert.equal(ruleShape(JSON.parse(ruleText(100, 500)), { numbers: true }), null, 'a request carries numbers');
    assert.deepEqual(ruleShape({ relation: 'and', children: [leaf('GREATER', 100), leaf('LESS_EQUAL', 500)] }, { numbers: true }), { cycle: CYCLE_30, min: 100, max: 500 });
    for (const [bad, why] of [
        [null, 'null'], [{}, 'empty'], [{ relation: 'or', children: [leaf('GREATER', 1)] }, 'or'], [{ relation: 'and', children: [] }, 'no leaf'], [{ relation: 'and', children: 'x' }, 'children not a list'],
        [{ relation: 'and', children: [leaf('GREATER', 1), leaf('LESS_EQUAL', 5), leaf('LESS_EQUAL', 9)] }, 'three leaves'], [{ relation: 'and', children: [leaf('EQUAL', 1)] }, 'an EQUAL tag'],
        [{ relation: 'and', children: [leaf('LESS_EQUAL', 5)] }, 'only an upper bound'], [{ relation: 'and', children: [leaf('GREATER', 1, 7000056)] }, 'a tag that is not a cycle'],
        [{ relation: 'and', children: [leaf('GREATER', 1), leaf('LESS_EQUAL', 5, 7000050)] }, 'two cycles'], [{ relation: 'and', children: [leaf('GREATER', 5), leaf('LESS_EQUAL', 5)] }, 'upper not above lower'],
        [{ relation: 'and', children: [leaf('GREATER', 9), leaf('LESS_EQUAL', 5)] }, 'upper below lower'], [{ relation: 'and', children: [leaf('GREATER', -1)] }, 'negative'],
        [{ relation: 'and', children: [leaf('GREATER', 1.5)] }, 'a fraction'], [{ relation: 'and', children: [leaf('GREATER', 'x')] }, 'text'], [{ relation: 'and', children: [leaf('GREATER', 1), 'x'] }, 'a leaf that is not an object'],
    ]) assert.equal(ruleShape(bad), null, why);
    assert.equal(ruleShape({ relation: 'and', children: [{ k: CYCLE_30, v: 1, o: 'GREATER', extra: 1 }] }, { numbers: true }), null, 'an extra key in a leaf of a request');
    assert.equal(ruleShape({ relation: 'and', children: [leaf('GREATER', 1)], extra: 1 }, { numbers: true }), null, 'an extra key in the rule of a request');
});

test('readOfficialRows: the envelope is strict (count and the list must be there, every row of the tab asked); a row is read as it is — its tier-ness is judged later', () => {
    const r = readOfficialRows({ count: 2, recCrowdInfoList: [tierRow(1, 0, 100), { id: 5, custom: false, name: 'x' }] });
    assert.deepEqual([r.count, r.rows.map((x) => x.position), r.rows[0].overrideCrowdId, r.rows[0].ableEdit, r.rows[1].ableEdit], [2, [1, 2], 'OC-1', true, undefined]);
    for (const bad of [null, [], {}, { count: 1 }, { recCrowdInfoList: [] }, { count: '1', recCrowdInfoList: [] }, { count: -1, recCrowdInfoList: [] }, { count: 1, recCrowdInfoList: 'x' },
        { count: 1, recCrowdInfoList: [null] }, { count: 1, recCrowdInfoList: [{ custom: false }] }, { count: 1, recCrowdInfoList: [{ id: 1, custom: true }] }, { count: 1, recCrowdInfoList: [{ id: 1 }] }]) {
        assert.throws(() => readOfficialRows(bad), mismatch, JSON.stringify(bad));
    }
});

test('tierOf: a row is a tier only with ableEdit true, an overrideCrowdId and the page\'s rule — and, as the page\'s card shows, an upper bound on every tier but the last', () => {
    const t = tierOf(rows(TIERS()).rows[1]);
    assert.deepEqual([t.ok, t.position, t.overrideCrowdId, t.cycle, t.min, t.max], [true, 2, 'OC-2', CYCLE_30, 100, 500]);
    assert.deepEqual(tierOf(rows(TIERS()).rows[4]), { ok: true, position: 5, id: 9005, overrideCrowdId: 'OC-5', cycle: CYCLE_30, min: 5000, max: null, description: '历史支付金额 5000 元及以上的用户' });
    const why = (list, i = 0) => tierOf(rows(list).rows[i]).why;
    assert.deepEqual(why(ASSET_TYPES(), 3).length, 3, 'the account checked: ableEdit, overrideCrowdId and the rule are each missing');
    assert.match(why([tierRow(1, 0, 100, { ableEdit: false })])[0], /ableEdit is not true/);
    assert.match(why([tierRow(1, 0, 100, { ableEdit: 'true' })])[0], /ableEdit is not true/);
    assert.equal(tierOf(rows([tierRow(1, 0, 100, { overrideCrowdId: 1 })]).rows[0]).ok, true, 'a whole-number overrideCrowdId of 1 is an id');
    assert.deepEqual(why([tierRow(1, 0, 100, { overrideCrowdId: 0 })]), ['no overrideCrowdId']);
    assert.deepEqual(why([tierRow(1, 0, 100, { overrideCrowdId: undefined })]), ['no overrideCrowdId']);
    assert.deepEqual(why([tierRow(1, 0, 100, { overrideCrowdId: 'a b' })]), ['no overrideCrowdId']);
    assert.match(why([tierRow(1, 0, 100, { baseCondition: 'not json' })])[0], /the rule is not/);
    assert.match(why([tierRow(1, 0, null)])[0], /a tier before the last has no upper bound/);
    const last = rows([tierRow(1, 0, 100), tierRow(2, 100, 200), tierRow(3, 200, 300), tierRow(4, 300, 400), tierRow(5, 400, 500)]).rows[4];
    assert.match(tierOf(last).why[0], /the last tier has an upper bound/);
});

test('validateTiers is the page\'s validation: lower bounds filled, upper bounds filled but the last\'s, lower < upper, the tiers climbing (equal is fine, a gap is fine)', () => {
    const t = (min, max) => ({ min, max });
    const good = [t(0, 100), t(100, 500), t(500, 1000), t(1000, 5000), t(5000, null)];
    assert.deepEqual(validateTiers(good), ['', '', '', '', '']);
    assert.deepEqual(validateTiers([t(0, 100), t(200, 500), t(600, 1000), t(1500, 5000), t(6000, null)]), ['', '', '', '', ''], '允许金额区间不连续');
    const at = (i, v) => good.map((x, j) => (j === i ? v : x));
    assert.equal(validateTiers(at(1, t(null, 500)))[1], ERRORS.noMin);
    assert.equal(validateTiers(at(1, t(100, null)))[1], ERRORS.noMax);
    assert.equal(validateTiers(at(4, t(5000, null)))[4], '', 'the last tier needs no upper bound');
    assert.equal(validateTiers(at(1, t(500, 500)))[1], ERRORS.order);
    assert.equal(validateTiers(at(1, t(600, 500)))[1], ERRORS.order);
    // a tier's upper bound above the next tier's lower bound: both are told
    const over = validateTiers(at(1, t(100, 600)));
    assert.deepEqual([over[1], over[2]], [ERRORS.over, ERRORS.under]);
    assert.equal(validateTiers(at(0, t(0, 100)))[0], '');
    assert.equal(validateTiers(at(1, t(100, 500)))[1], '');
    assert.equal(validateTiers(at(3, t(1000, 4999)))[3], '', 'a smaller upper bound is fine');
    assert.equal(validateTiers(at(0, t(0, 101)))[0], ERRORS.over);
    assert.deepEqual(validateTiers(at(0, t(0, 0)))[0], ERRORS.order, 'a tier of 0 to 0');
});

test('judgeOldCustomer: five tiers of one cycle that pass the page\'s rules → send; the same range → at desired; anything else → a conflict that names rows and reasons, never values', () => {
    const list = (l, count) => ({ count: count ?? l.length, rows: rows(l).rows });
    const ok3 = judgeOldCustomer({ list: list(TIERS()), tier: 3, min: 500, max: 900 });
    assert.deepEqual([ok3.conflict, ok3.atDesired, ok3.target.overrideCrowdId, ok3.target.min, ok3.target.max, ok3.model.length], [undefined, undefined, 'OC-3', 500, 1000, 5]);
    assert.equal(judgeOldCustomer({ list: list(TIERS()), tier: 3, min: 500, max: 1000 }).atDesired, true);
    assert.equal(judgeOldCustomer({ list: list(TIERS()), tier: 5, min: 5000 }).atDesired, true, 'the last tier: no upper bound');
    assert.equal(judgeOldCustomer({ list: list(TIERS()), tier: 5, min: 6000, max: null }).atDesired, undefined);
    const account = judgeOldCustomer({ list: list(ASSET_TYPES()), tier: 3, min: 1, max: 5 });
    assert.match(account.conflict, /rows 1, 2, 3, 4, 5: ableEdit is not true.*no overrideCrowdId.*the rule is not 历史支付金额/);
    assert.equal(account.target, undefined);
    assert.match(judgeOldCustomer({ list: list([...TIERS(), tierRow(6, 9000, null)]), tier: 3, min: 1, max: 5 }).conflict, /6 crowd\(s\).*exactly 5 tiers/);
    assert.match(judgeOldCustomer({ list: list(TIERS(), 7), tier: 3, min: 1, max: 5 }).conflict, /7 crowd\(s\)/);
    assert.match(judgeOldCustomer({ list: list(TIERS().slice(0, 4)), tier: 3, min: 1, max: 5 }).conflict, /4 crowd\(s\)/);
    const two = TIERS();
    two[1] = tierRow(2, 100, 500, { baseCondition: ruleText(100, 500, 7000050) });
    assert.match(judgeOldCustomer({ list: list(two), tier: 3, min: 500, max: 900 }).conflict, /not over one calculation cycle/);
    assert.match(judgeOldCustomer({ list: list(TIERS()), tier: 3, min: 500, max: 900, cycle: 7000050 }).conflict, /over 近30天 now, not 近90天/);
    assert.equal(judgeOldCustomer({ list: list(TIERS()), tier: 3, min: 500, max: 900, cycle: CYCLE_30 }).conflict, undefined);
    const overlap = judgeOldCustomer({ list: list(TIERS()), tier: 3, min: 500, max: 1500 });
    assert.match(overlap.conflict, /档位三: 低档位的金额上限不得高于更高一级的金额下限; 档位四: 高档位的金额下限不得低于更低一级的金额上限/);
    assert.equal(judgeOldCustomer({ list: list(TIERS()), tier: 3, min: 50, max: 900 }).conflict.includes('档位二'), true, 'a lower bound under the tier below\'s upper bound');
    assert.deepEqual(tiersText(ok3.model), ['档位一: 0~100 元', '档位二: 100~500 元', '档位三: 500~1,000 元', '档位四: 1,000~5,000 元', '档位五: 5,000 元及以上']);
});

test('requestedAfter / observedAfter: the tier is found by its overrideCrowdId and must show the cycle, the range and the sentence; the other four must be as they were', () => {
    const before = judgeOldCustomer({ list: { count: 5, rows: rows(TIERS()).rows }, tier: 3, min: 600, max: 900 });
    assert.deepEqual(requestedAfter({ cycle: CYCLE_30, min: 600, max: 900 }), { cycle: CYCLE_30, min: 600, max: 900, description: '历史支付金额 600~900 元的用户' });
    assert.deepEqual(requestedAfter({ cycle: CYCLE_30, min: 5000, max: null }), { cycle: CYCLE_30, min: 5000, max: null, description: '历史支付金额 5,000 元及以上的用户' });
    const changed = TIERS();
    changed[2] = tierRow(3, 600, 900);
    const done = observedAfter({ after: rows(changed), target: before.target, before: before.model });
    assert.deepEqual([done.id, done.observed.min, done.observed.max, done.observed.cycle, done.moved, done.info.tierFound], ['OC-3', 600, 900, CYCLE_30, [], true]);
    // another tier moved, and the tier is not readable any more
    const moved = changed.map((c) => ({ ...c }));
    moved[0] = tierRow(1, 0, 50);
    assert.deepEqual(observedAfter({ after: rows(moved), target: before.target, before: before.model }).moved, ['档位一: 0~100 元 → 0~50 元']);
    const gone = changed.filter((c) => c.overrideCrowdId !== 'OC-4');
    const lost = observedAfter({ after: { count: 4, rows: rows(gone).rows }, target: before.target, before: before.model });
    assert.deepEqual(lost.moved, ['档位四 is no longer readable as a tier', '档位五 is no longer readable as a tier'], 'the rows after it shift up a position, and the old last tier is then a tier with no upper bound before the last');
    const notThere = observedAfter({ after: rows(ASSET_TYPES()), target: before.target, before: before.model });
    assert.deepEqual([notThere.observed, notThere.info.tierFound], [{}, false]);
    const twice = observedAfter({ after: rows([...changed, tierRow(3, 600, 900)]), target: before.target, before: before.model });
    assert.deepEqual([twice.observed, twice.info.duplicates], [{}, 2], 'two rows with the id: not read as the one');
});

// ════════ the registry ════════

test('the registry: the override body is held to the page\'s five keys, the rule in the page\'s compact form over a cycle of the select, the sentence of that range; the create path still refuses overrideCrowdId and this refuses a create body', () => {
    const post = (info, extra = {}) => ({ method: 'POST', url: `https://ark.xiaohongshu.com${CROWD}`, body: JSON.stringify({ recCrowdInfo: info, ...extra }) });
    const good = overrideBody({ cycle: CYCLE_30, min: 100, max: 500, overrideCrowdId: 'OC-2' }).recCrowdInfo;
    assert.equal(assertWriteRequest(post(good), 'users.crowd.override_tier').id, 'users.crowd.override_tier');
    const last = overrideBody({ cycle: 7000053, min: 5000, max: null, overrideCrowdId: 9005 }).recCrowdInfo;
    assert.equal(assertWriteRequest(post(last), 'users.crowd.override_tier').id, 'users.crowd.override_tier', 'the last tier, a numeric overrideCrowdId, the 历史所有 cycle');
    const without = (k) => Object.fromEntries(Object.entries(good).filter(([key]) => key !== k));
    for (const [bad, why] of [
        [without('overrideCrowdId'), 'no overrideCrowdId — that is a create'], [without('name'), 'no name'], [without('crowdDesc'), 'no sentence'], [{ ...good, extra: 1 }, 'a key the page does not send'],
        [{ ...good, custom: false }, 'custom false'], [{ ...good, name: '新客' }, 'another name'], [{ ...good, overrideCrowdId: '' }, 'an empty overrideCrowdId'], [{ ...good, overrideCrowdId: 'a b' }, 'an id with a space'],
        [{ ...good, overrideCrowdId: 0 }, 'zero'], [{ ...good, baseCondition: 'not json' }, 'a rule that is not JSON'], [{ ...good, baseCondition: JSON.parse(good.baseCondition) }, 'a rule that is not text'],
        [{ ...good, baseCondition: JSON.stringify({ relation: 'or', children: [{ k: CYCLE_30, v: 1, o: 'GREATER' }] }) }, 'or'],
        [{ ...good, baseCondition: JSON.stringify({ relation: 'and', children: [{ k: 7000056, v: 1, o: 'EQUAL' }] }) }, 'an EQUAL tag'],
        [{ ...good, baseCondition: JSON.stringify({ relation: 'and', children: [{ k: '7000049', v: 100, o: 'GREATER' }] }) }, 'k as text'],
        [{ ...good, baseCondition: JSON.stringify({ relation: 'and', children: [{ k: 7000049, v: 500, o: 'GREATER' }, { k: 7000049, v: 100, o: 'LESS_EQUAL' }] }) }, 'upper below lower'],
        [{ ...good, baseCondition: JSON.stringify({ relation: 'and', children: [{ k: 7000049, v: 100, o: 'GREATER' }, { k: 7000049, v: 500.5, o: 'LESS_EQUAL' }] }) }, 'a fraction'],
        [{ ...good, baseCondition: `${good.baseCondition} ` }, 'not the compact text'], [{ ...good, baseCondition: JSON.stringify({ children: JSON.parse(good.baseCondition).children, relation: 'and' }) }, 'another key order'],
        [{ ...good, crowdDesc: '历史支付金额 100~500 元' }, 'another sentence'], [{ ...good, crowdDesc: '历史支付金额 100~600 元的用户' }, 'the sentence of another range'], [{ ...good, crowdDesc: 5 }, 'a sentence that is not text'],
    ]) assert.throws(() => assertWriteRequest(post(bad), 'users.crowd.override_tier'), refused, why);
    assert.throws(() => assertWriteRequest(post(good, { other: 1 }), 'users.crowd.override_tier'), refused, 'a key beside recCrowdInfo');
    assert.throws(() => assertWriteRequest({ method: 'POST', url: `https://ark.xiaohongshu.com${CROWD}`, body: JSON.stringify([good]) }, 'users.crowd.override_tier'), refused);
    assert.throws(() => assertWriteRequest({ method: 'POST', url: `https://ark.xiaohongshu.com${CROWD}?id=1`, body: JSON.stringify({ recCrowdInfo: good }) }, 'users.crowd.override_tier'), refused, 'a query string');
    assert.throws(() => assertWriteRequest(post(good), 'users.crowd.create'), refused, 'the create write refuses a body with overrideCrowdId');
    const create = { name: 'xhs-test', custom: true, crowdDesc: '新客', baseCondition: JSON.stringify({ relation: 'and', children: [{ k: 7000033, v: 1, o: 'EQUAL' }] }) };
    assert.equal(assertWriteRequest(post(create), 'users.crowd.create').id, 'users.crowd.create');
    assert.throws(() => assertWriteRequest(post(create), 'users.crowd.override_tier'), refused, 'and this write refuses a create body');
    assert.equal(isReadRequest('POST', CROWD, JSON.stringify({ recCrowdInfo: good })), false);
    assert.equal(profileForPath(CROWD).appId, 'ark-app-circle');
    const e = writeEntry('users.crowd.override_tier');
    assert.deepEqual([e.risk, e.undo, e.live, e.read, e.method, e.keys], ['config', 'self', null, 'crowds', 'POST', ['recCrowdInfo']]);
    assert.equal(overrideTierProblem({ recCrowdInfo: good }), null);
    // the check on its own: each refusal says what it is
    assert.match(overrideTierProblem({ recCrowdInfo: without('overrideCrowdId') }), /has no overrideCrowdId/);
    assert.match(overrideTierProblem({ recCrowdInfo: { ...good, extra: 1 } }), /carries extra/);
    assert.match(overrideTierProblem({ recCrowdInfo: good, other: 1 }), /beside recCrowdInfo/);
    assert.match(overrideTierProblem({ recCrowdInfo: 'x' }), /must be an object/);
    assert.match(overrideTierProblem({ recCrowdInfo: { ...good, overrideCrowdId: 0 } }), /overrideCrowdId must be/);
    assert.equal(overrideTierProblem({ recCrowdInfo: { ...good, overrideCrowdId: 1 } }), null, 'a whole-number id of 1');
});

test('the page\'s "continue / bypass" flags are never carried: a body (at either level) or a query with one is refused by the guard', () => {
    const url = `https://ark.xiaohongshu.com${CROWD}`;
    const info = overrideBody({ cycle: CYCLE_30, min: 100, max: 500, overrideCrowdId: 'OC-2' }).recCrowdInfo;
    for (const flag of ['confirmDelivery', 'confirm_delivery', 'bypassExpressNoVerification', 'bypass_express_no_verification', 'ignoreWarning', 'ignore_warning', 'ignoreNotice', 'ignore_notice', 'force', 'skipCheck', 'skip_check']) {
        assert.throws(() => assertWriteRequest({ method: 'POST', url, body: JSON.stringify({ recCrowdInfo: info, [flag]: true }) }, 'users.crowd.override_tier'), refused, `body ${flag}`);
        assert.throws(() => assertWriteRequest({ method: 'POST', url, body: JSON.stringify({ recCrowdInfo: { ...info, [flag]: true } }) }, 'users.crowd.override_tier'), refused, `recCrowdInfo ${flag}`);
        assert.throws(() => assertWriteRequest({ method: 'POST', url: `${url}?${flag}=true`, body: JSON.stringify({ recCrowdInfo: info }) }, 'users.crowd.override_tier'), refused, `query ${flag}`);
    }
});

// ════════ the command ════════

test('preview: the page\'s body with the tier row\'s id and the cycle shown as what is read at --execute (or the cycle given); nothing read, nothing sent; units, reach and the page\'s dialog said', async () => {
    const { r, h } = await run({ tier: '3', min: '1000', max: '5000' }, {});
    assert.deepEqual([h.seen.length, r.summary.overall, r.write.id, r.write.risk, r.executed], [0, 'PREVIEW_ONLY', 'users.crowd.override_tier', 'config', false]);
    const info = r.items[0].request.body.recCrowdInfo;
    assert.deepEqual([info.overrideCrowdId, info.custom, info.name, info.crowdDesc], ['<overrideCrowdId of 档位三: read at --execute>', true, '老客', '历史支付金额 1,000~5,000 元的用户']);
    assert.match(info.baseCondition, /<calculation cycle: read at --execute>/);
    assert.deepEqual([r.tier, r.tierName, r.minYuan, r.maxYuan, r.dialog], [3, '档位三', 1000, 5000, DIALOG]);
    assert.match(r.units.minYuan, /whole 元/);
    assert.equal(r.units.maxYuan, '元 (whole 元, above minYuan)');
    assert.match(r.reaches, /coupon/);
    assert.equal('undo' in r.items[0], false);
    const withCycle = await run({ tier: '5', min: '5000', cycle: '90' }, {});
    assert.equal(withCycle.r.items[0].request.body.recCrowdInfo.baseCondition, '{"relation":"and","children":[{"k":7000050,"v":5000,"o":"GREATER"}]}');
    assert.equal(withCycle.r.items[0].request.body.recCrowdInfo.crowdDesc, '历史支付金额 5,000 元及以上的用户');
    assert.equal(withCycle.r.cycle, '近90天');
    assert.deepEqual([withCycle.r.maxYuan, withCycle.r.units.maxYuan], [null, 'none: the last tier is 以上']);
});

test('execute: the official list is read (page 1 of 12), ONE POST for the named tier with the row\'s overrideCrowdId and cycle, the list is read again; the tier at the new range and the other four unchanged → VERIFIED_SUCCESS with the undo', async () => {
    const { r, h, st, out } = await run({ tier: '3', min: '600', max: '900', execute: true }, {});
    assert.deepEqual(h.seen.map((s) => `${s.method} ${s.pathname.replace('/api/edith/crm/', '')}`), ['GET crowd_v2', 'POST crowd', 'GET crowd_v2']);
    assert.deepEqual(h.seen[0].query, { custom: 'false', pageSize: '12', pageNo: '1', version: '10' });
    assert.equal(h.seen[1].rawBody, JSON.stringify({ recCrowdInfo: {
        baseCondition: '{"relation":"and","children":[{"k":7000049,"v":600,"o":"GREATER"},{"k":7000049,"v":900,"o":"LESS_EQUAL"}]}', overrideCrowdId: 'OC-3', custom: true, name: '老客', crowdDesc: '历史支付金额 600~900 元的用户',
    } }));
    assert.equal(st.writes.length, 1, 'one tier, one request (the page posts all five)');
    const it = r.items[0];
    assert.deepEqual([it.outcome, out.exitCode, it.targetId], ['VERIFIED_SUCCESS', 0, 'OC-3']);
    assert.deepEqual(it.readBack.matched, ['cycle', 'min', 'max', 'description']);
    assert.deepEqual(it.state, { 档位三: { before: { min: 500, max: 1000 }, after: { min: 600, max: 900 } }, cycle: '近30天' });
    assert.equal(it.undo, 'xhs crowd-old-customer --tier 3 --min 500 --max 1000 --execute   (puts the range read just before back)');
    assert.equal('sideEffects' in it.readBack, false);
    assert.equal(h.notes.some((n) => /^\[WRITE\]/.test(n)), true);
});

test('execute: the last tier is edited with --min alone (no upper bound, the 「以上」 sentence); the cycle comes from the rows; an expected --cycle that matches is fine', async () => {
    const { r, h, st } = await run({ tier: '5', min: '6000', cycle: '30', execute: true }, {});
    assert.equal(h.seen[1].rawBody, JSON.stringify({ recCrowdInfo: {
        baseCondition: '{"relation":"and","children":[{"k":7000049,"v":6000,"o":"GREATER"}]}', overrideCrowdId: 'OC-5', custom: true, name: '老客', crowdDesc: '历史支付金额 6,000 元及以上的用户',
    } }));
    assert.deepEqual([r.items[0].outcome, st.writes.length], ['VERIFIED_SUCCESS', 1]);
    assert.equal(r.items[0].undo, 'xhs crowd-old-customer --tier 5 --min 5000 --execute   (puts the range read just before back)');
    assert.deepEqual(r.items[0].state[ '档位五'], { before: { min: 5000, max: null }, after: { min: 6000, max: null } });
});

test('execute: the platform writing the rule back as other text (key order, spaces, numbers as text) is the same rule; the same range already there is NO_CHANGE_NEEDED (nothing sent)', async () => {
    const re = await run({ tier: '2', min: '150', max: '450', execute: true }, { reformat: true });
    assert.equal(re.r.items[0].outcome, 'VERIFIED_SUCCESS');
    const same = await run({ tier: '2', min: '100', max: '500', execute: true }, {});
    assert.deepEqual([same.r.items[0].outcome, same.st.writes.length, same.h.seen.length, same.out.exitCode], ['NO_CHANGE_NEEDED', 0, 1, 0]);
});

test('execute: nothing is sent unless the five rows read as tiers — the account checked (the five 用户资产 types), a sixth row, other cycles, a tier that is not editable → STATE_CONFLICT with rows and reasons', async () => {
    const account = await run({ tier: '3', min: '1', max: '5', execute: true }, { official: ASSET_TYPES() });
    assert.equal(account.r.items[0].outcome, 'STATE_CONFLICT');
    assert.match(account.r.items[0].detail, /does not hold the 5 editable 老客 tiers/);
    assert.match(account.r.items[0].detail, /ableEdit is not true/);
    assert.deepEqual([account.st.writes.length, account.out.exitCode, account.h.seen.length], [0, 1, 1]);
    const six = await run({ tier: '3', min: '1', max: '5', execute: true }, { official: [...TIERS(), tierRow(6, 9000, null)] });
    assert.match(six.r.items[0].detail, /6 crowd\(s\)/);
    const one = TIERS();
    one[3] = { ...one[3], ableEdit: false };
    const notEditable = await run({ tier: '3', min: '600', max: '900', execute: true }, { official: one });
    assert.match(notEditable.r.items[0].detail, /row 4: ableEdit is not true/);
    const wrongCycle = await run({ tier: '3', min: '600', max: '900', cycle: '365', execute: true }, {});
    assert.match(wrongCycle.r.items[0].detail, /over 近30天 now, not 近365天/);
    const overlap = await run({ tier: '3', min: '600', max: '1200', execute: true }, {});
    assert.equal(overlap.r.items[0].outcome, 'STATE_CONFLICT');
    assert.match(overlap.r.items[0].detail, /档位三: 低档位的金额上限不得高于更高一级的金额下限; 档位四: 高档位的金额下限不得低于更低一级的金额上限/);
    for (const x of [six, notEditable, wrongCycle, overlap]) assert.equal(x.st.writes.length, 0);
});

test('execute: a platform that says ok without applying it → ACCEPTED_UNVERIFIED (read again, only reads); another tier moved unasked → CHANGED_WITH_SIDE_EFFECT; another sentence → not what was asked; no → FAILED', async () => {
    const ignored = await run({ tier: '3', min: '600', max: '900', execute: true }, { ignore: true });
    assert.equal(ignored.r.items[0].outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(ignored.r.items[0].recheck, /xhs crowds --tab recommended/);
    assert.deepEqual([ignored.h.sleeps, ignored.st.writes.length], [[2000, 2000, 2000], 1], 'only reads are repeated: three times, two seconds apart');
    const side = await run({ tier: '3', min: '600', max: '900', execute: true }, { alsoMoves: 0 });
    assert.equal(side.r.items[0].outcome, 'CHANGED_WITH_SIDE_EFFECT');
    assert.deepEqual(side.r.items[0].readBack.sideEffects, ['档位一: 0~100 元 → 1~2 元']);
    const sentence = await run({ tier: '3', min: '600', max: '900', execute: true }, { describeAs: '另一句话' });
    assert.equal(sentence.r.items[0].outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(sentence.r.items[0].readBack.mismatched.map((m) => m.field), ['description']);
    const no = await run({ tier: '3', min: '600', max: '900', execute: true }, { answer: { code: -1, success: false, msg: '档位不合法' } });
    assert.equal(no.r.items[0].outcome, 'FAILED');
    assert.match(no.r.items[0].detail, /档位不合法/);
    assert.equal(no.st.writes.length, 1);
});

test('the seller and the people of the official rows are in no result', async () => {
    const official = TIERS().map((t) => ({ ...t, sellerId: 'SELLER-MARKER-5', createUser: { userId: 'USER-MARKER-5' }, updateUser: { userId: 'USER-MARKER-5', nickname: 'NICK-MARKER-5' } }));
    for (const cfg of [{ official }, { official: ASSET_TYPES().map((t) => ({ ...t, sellerId: 'SELLER-MARKER-5', createUser: { userId: 'USER-MARKER-5' } })) }]) {
        const { r } = await run({ tier: '3', min: '600', max: '900', execute: true }, cfg);
        const text = JSON.stringify(r);
        for (const marker of ['SELLER-MARKER-5', 'USER-MARKER-5', 'NICK-MARKER-5']) assert.equal(text.includes(marker), false, marker);
    }
});

test('every request of the command (the list reads and the write) is signed as ark-app-circle, the application of the page', async () => {
    const { h } = await run({ tier: '3', min: '600', max: '900', execute: true }, {});
    assert.equal(h.seen.length, 3);
    for (const s of h.seen) assert.equal(decodeXsCommon(s.headers['x-s-common']).x3, 'ark-app-circle', `${s.method} ${s.pathname}`);
});

test('usage is checked before anything is read or sent; a write never goes over direct HTTP', async () => {
    const bad = [
        {}, { tier: '3' }, { tier: '3', min: '1' }, { tier: '3', max: '5' }, { tier: '0', min: '1', max: '5' }, { tier: '6', min: '1', max: '5' }, { tier: '3', min: '-1', max: '5' }, { tier: '3', min: '1.5', max: '5' },
        { tier: '3', min: '5', max: '5' }, { tier: '3', min: '9', max: '5' }, { tier: '3', min: '1', max: 'x' }, { tier: '5', min: '1', max: '5' }, { tier: '3', min: '1', max: '5', cycle: '60' },
        { tier: '5' }, { tier: 'x', min: '1' },
    ];
    for (const opts of bad) {
        const h = harness(() => { throw new Error('nothing should be sent'); });
        await assert.rejects(() => cmd.run({ ...opts, execute: true }, h.ctx), usage, JSON.stringify(opts));
        assert.equal(h.seen.length, 0);
    }
    // each refusal says what is missing (the check of the amount alone would say less)
    for (const [opts, re] of [[{ tier: '3' }, /--min is required/], [{ tier: '3', min: '1' }, /tier 3 needs --max as well/], [{ tier: '5', min: '1', max: '2' }, /last tier \(5\) has no upper bound/],
        [{ tier: '3', min: '5', max: '5' }, /--min must be below --max/], [{ tier: '3', min: '1', max: '5', site: '' }, /unknown site/]]) {
        const hh = harness(() => { throw new Error('nothing should be sent'); });
        await assert.rejects(() => cmd.run({ ...opts, execute: true }, hh.ctx), (e) => usage(e) && re.test(e.message), JSON.stringify(opts));
        assert.equal(hh.seen.length, 0);
    }
    const h = harness(() => { throw new Error('nothing should be sent'); });
    await assert.rejects(() => cmd.run({ tier: '3', min: '1', max: '5', site: '' }, h.ctx), usage, 'a preview names a site too');
    await assert.rejects(() => cmd.run({ tier: '3', min: '1', max: '5', execute: true, transport: 'http' }, h.ctx), usage);
    await assert.rejects(() => cmd.run({ tier: '3', min: '1', max: '5', execute: true }, { ...h.ctx, env: { XHS_TRANSPORT: 'http' } }), usage);
    assert.deepEqual([h.seen.length, h.notes], [0, []]);
});

test('through the CLI: bad options exit 2 without touching the browser; the preview needs no browser; the command is listed', async () => {
    const chrome = await fakeChrome();
    try {
        for (const argv of [['crowd-old-customer'], ['crowd-old-customer', '--tier', '3'], ['crowd-old-customer', '--tier', '3', '--min', '5', '--max', '1'], ['crowd-old-customer', '--tier', '5', '--min', '1', '--max', '2'],
            ['crowd-old-customer', '--tier', '3', '--min', '1', '--max', '5', '--bogus', '1']]) {
            assert.equal((await cli(argv, { XHS_CDP_ENDPOINT: chrome.endpoint })).code, 2, argv.join(' '));
        }
        const pre = await cli(['crowd-old-customer', '--tier', '2', '--min', '100', '--max', '500', '--cycle', '30'], { XHS_CDP_ENDPOINT: chrome.endpoint });
        assert.equal(pre.code, 0);
        const body = JSON.parse(pre.stdout).items[0].request.body.recCrowdInfo;
        assert.equal(body.baseCondition, '{"relation":"and","children":[{"k":7000049,"v":100,"o":"GREATER"},{"k":7000049,"v":500,"o":"LESS_EQUAL"}]}');
        assert.equal(chrome.count(), 0);
        assert.match((await cli(['--help'], {})).stdout, /\n  crowd-old-customer /);
    } finally { await chrome.close(); }
});
