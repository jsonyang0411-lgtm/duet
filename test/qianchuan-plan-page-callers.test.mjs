import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as boostPlans from '../src/commands/qianchuan/boost-plans.mjs';
import * as campaigns from '../src/commands/qianchuan/campaigns.mjs';
import * as shopPlanExcluded from '../src/commands/qianchuan/shop-plan-excluded.mjs';
import { DETAIL_PATH, KEY, LIST_PATH, OPTIONAL_PATH } from '../src/commands/qianchuan/shop-plan-excluded.mjs';
import { findBoostRow } from '../src/commands/qianchuan/boost-common.mjs';
import { planPage } from '../src/commands/qianchuan/common.mjs';
import { objectField, rowsField, totalField } from '../src/read.mjs';
import { CONTEXT, NOW, fakeTransport, pathOf, runWith } from './qianchuan-report-helpers.mjs';

// `planPage` got an option (the plan table's figures, for qianchuan uni-campaigns only). Every other caller — qianchuan campaigns, boost-plans,
// the boost plan lookup behind boost-start / boost-stop, shop-plan-excluded — keeps getting exactly what it got, and the answer's adStatsMap,
// which none of them reads, still cannot change a thing they do. Two differentials: the function itself against a verbatim copy of what it was,
// and each caller run end to end on the same answers with the map empty, with figures, malformed, of another type and missing.

/** planPage as it was before the option (verbatim). */
function legacyPlanPage(json, what, { totalRequired }) {
    const data = objectField(json, 'data', what);
    const ads = rowsField(data, 'adInfos', what, { id: 'id' });
    const pagination = objectField(data, 'pagination', what);
    const total = totalField(pagination, 'totalNum', what, { required: totalRequired });
    const goodsMap = objectField(data, 'adGoodsMap', what);
    const moduleErrors = data.moduleErrors && typeof data.moduleErrors === 'object' && Object.keys(data.moduleErrors).length
        ? data.moduleErrors : null;
    return {
        list: ads.map((ad) => ({ ...ad, goods: Array.isArray(goodsMap[ad.id]) ? goodsMap[ad.id] : null })),
        total,
        sessionId: typeof data.sessionId === 'string' && data.sessionId ? data.sessionId : null,
        moduleErrors,
    };
}

const ABSENT = Symbol('no adStatsMap key');
const FIGURES = (ids) => Object.fromEntries(ids.map((id) => [id, { metrics: { statCostForRoi2: { value: 5, controlType: 1, valueStr: '5.00' }, totalPrepayAndPaySettleRoi21H: { value: 2.5, controlType: 1, valueStr: '2.50' } } }]));
/** The adStatsMap values a caller that does not read it must be indifferent to; the first is the captured shape. */
const MAPS = {
    'an empty map': () => ({}),
    'entries with figures for the listed plans': FIGURES,
    'entries of the wrong type': (ids) => Object.fromEntries(ids.map((id) => [id, 'x'])),
    'metrics and cells of the wrong type': (ids) => ({ [ids[0]]: { metrics: [] }, [ids[1] ?? ids[0]]: { metrics: { statCostForRoi2: 'x' } } }),
    'a cell with a field of the wrong type': (ids) => ({ [ids[0]]: { metrics: { statCostForRoi2: { value: {}, valueStr: 3, controlType: 'a' } } } }),
    'a list': () => [],
    'text': () => 'x',
    'a number': () => 5,
    'null': () => null,
    'no adStatsMap key': () => ABSENT,
};
const withMap = (data, ids, make) => {
    const v = make(ids);
    const { adStatsMap: _gone, ...rest } = data;
    return v === ABSENT ? rest : { ...rest, adStatsMap: v };
};

// ---- the function ----------------------------------------------------------------------------------------------------------------

const answer = (data) => ({ status_code: 0, message: 'success', data });
const good = (over = {}) => ({
    adInfos: [{ id: '11', name: 'a' }, { id: 12, name: 'b' }], adStatsMap: {}, adGoodsMap: { 11: [{ id: '9' }], 12: 'not a list' }, moduleErrors: {}, sessionId: 's',
    pagination: { page: 1, pageSize: 10, totalNum: '2' }, ...over,
});
const without = (key) => { const d = good(); delete d[key]; return d; };
const BATTERY = {
    'a normal answer': answer(good()),
    'an empty page': answer(good({ adInfos: [], adGoodsMap: {}, pagination: { page: 1, pageSize: 10, totalNum: '0' } })),
    'an empty page without totalNum': answer(good({ adInfos: [], adGoodsMap: {}, pagination: { page: 1, pageSize: 10 } })),
    'a page without totalNum': answer(good({ pagination: { page: 1, pageSize: 10 } })),
    'a totalNum that is not a count': answer(good({ pagination: { page: 1, pageSize: 10, totalNum: 'many' } })),
    'moduleErrors with an entry': answer(good({ moduleErrors: { 10: 'x' } })),
    'moduleErrors that is a list': answer(good({ moduleErrors: ['x'] })),
    'moduleErrors that is text': answer(good({ moduleErrors: 'x' })),
    'no sessionId': answer(without('sessionId')),
    'an empty sessionId': answer(good({ sessionId: '' })),
    'a sessionId that is a number': answer(good({ sessionId: 5 })),
    'no adInfos': answer(without('adInfos')),
    'adInfos that is an object': answer(good({ adInfos: {} })),
    'a row without an id': answer(good({ adInfos: [{ name: 'x' }] })),
    'no adGoodsMap': answer(without('adGoodsMap')),
    'adGoodsMap that is a list': answer(good({ adGoodsMap: [] })),
    'no pagination': answer(without('pagination')),
    'data that is null': answer(null),
    'data that is a list': answer([]),
    'no data': { status_code: 0 },
    'a null answer': null,
    ...Object.fromEntries(Object.entries(MAPS).map(([name, make]) => [`the map: ${name}`, answer(withMap(good(), ['11', '12'], make))])),
};

const outcomeOf = (f) => {
    try { return { value: JSON.stringify(f()) }; } catch (e) { return { error: [e?.name, e?.code, e?.message] }; }
};

test('planPage without the stats option is planPage as it was: same value (same keys in the same order), same refusal, whatever the answer holds — adStatsMap included', () => {
    let compared = 0;
    for (const [name, json] of Object.entries(BATTERY)) {
        for (const totalRequired of [true, false]) {
            const mine = outcomeOf(() => planPage(structuredClone(json), 'what', { totalRequired }));
            const was = outcomeOf(() => legacyPlanPage(structuredClone(json), 'what', { totalRequired }));
            assert.deepEqual(mine, was, `${name} (totalRequired ${totalRequired})`);
            // asking for no figures in so many words is the same as not asking
            for (const stats of [null, undefined]) assert.deepEqual(outcomeOf(() => planPage(structuredClone(json), 'what', { totalRequired, stats })), was, `${name}, stats ${stats}`);
            compared += 1;
        }
    }
    assert.ok(compared >= 40);
    const plain = planPage(structuredClone(BATTERY['a normal answer']), 'what', { totalRequired: true });
    assert.deepEqual(Object.keys(plain), ['list', 'total', 'sessionId', 'moduleErrors']);
    assert.ok(plain.list.every((ad) => !Object.hasOwn(ad, 'stats')), 'no plan got a stats key');
});

test('planPage asked for figures is the legacy value plus stats on each plan and statsMapMissing — and the same refusals for everything it was refused for before', () => {
    const asked = { totalRequired: true, stats: { metrics: ['stat_cost_for_roi2'], raw: false } };
    for (const [name, json] of Object.entries(BATTERY)) {
        const was = outcomeOf(() => legacyPlanPage(structuredClone(json), 'what', { totalRequired: true }));
        const mine = outcomeOf(() => planPage(structuredClone(json), 'what', asked));
        if (was.error) {
            // an answer that was refused before may only be refused (it can never be accepted by the new option)
            assert.deepEqual(mine, was, `${name}: a refused answer stays refused with the same words`);
            continue;
        }
        if (mine.error) {
            assert.equal(mine.error[1], 'SCHEMA_MISMATCH', name);
            assert.match(mine.error[2], /"adStatsMap" is |plan \d+: /, `${name}: only the figures can refuse what was accepted, and they name the map or the plan`);
            continue;
        }
        const legacy = JSON.parse(was.value);
        const now = JSON.parse(mine.value);
        assert.deepEqual(now.list.map(({ stats, ...rest }) => rest), legacy.list, `${name}: the plans are the legacy plans`);
        assert.deepEqual([now.total, now.sessionId, now.moduleErrors], [legacy.total, legacy.sessionId, legacy.moduleErrors], name);
    }
});

// ---- the callers --------------------------------------------------------------------------------------------------------------------

const ad = (id, over = {}) => ({
    id, name: `plan ${id}`, marGoal: 1, smartBidType: 7, budget: '1230000', budgetMode: 0, ecpRoi2Goal: 2, adOptType: 0, adDeliveryType: 0, adDeliveryName: '投放中',
    frozenReasonType: 0, operation: { optStatusOperation: { editable: true, code: 0, msg: '' } }, createTime: '1700000', modifyTime: '1700001', ...over,
});
const requestsOf = (fake) => fake.sent.map((r) => [r.method, pathOf(r), r.body ?? null]);

/** Runs one scenario once per adStatsMap value and demands the identical outcome every time; returns the outcome of the first (the captured shape). */
async function indifferent(label, once) {
    const outcomes = {};
    for (const [name, make] of Object.entries(MAPS)) outcomes[name] = await once((data, ids) => withMap(data, ids, make));
    const [first, ...rest] = Object.entries(outcomes);
    for (const [name, outcome] of rest) assert.deepEqual(outcome, first[1], `${label}: the map is ${name}`);
    return first[1];
}

test('qianchuan campaigns (标准推广) is indifferent to adStatsMap: same exit, same output, same requests, no stats column', async () => {
    const outcome = await indifferent('campaigns', async (shape) => {
        const data = shape({ adInfos: [ad('11'), ad('12')], adGoodsMap: { 11: [{ id: '901', name: 'g' }] }, moduleErrors: {}, sessionId: 's', pagination: { page: 1, pageSize: 20 } }, ['11', '12']);
        const fake = fakeTransport(() => answer(data));
        const r = await runWith(['qianchuan', 'campaigns', '--date', '2026-09-01'], fake, { qianchuan: { campaigns } });
        return { code: r.code, out: r.out, err: r.err, requests: requestsOf(fake) };
    });
    assert.equal(outcome.code, 0, outcome.err);
    const res = JSON.parse(outcome.out);
    assert.deepEqual(res.rows.map((x) => x.id), ['11', '12']);
    assert.ok(res.rows.every((row) => !Object.hasOwn(row, 'stats')));
    assert.deepEqual(res.rows[0].products, [{ id: '901', name: 'g', promotionId: null }]);
    assert.ok(!outcome.out.includes('adStats') && !outcome.out.includes('statsWindow'));
    // --raw is the platform's row plus goods, and still no stats
    const raw = await indifferent('campaigns --raw', async (shape) => {
        const data = shape({ adInfos: [ad('11')], adGoodsMap: {}, moduleErrors: {}, sessionId: 's', pagination: { page: 1, pageSize: 20 } }, ['11']);
        const fake = fakeTransport(() => answer(data));
        const r = await runWith(['qianchuan', 'campaigns', '--date', '2026-09-01', '--raw'], fake, { qianchuan: { campaigns } });
        return { code: r.code, out: r.out, err: r.err, requests: requestsOf(fake) };
    });
    assert.deepEqual(Object.keys(JSON.parse(raw.out).rows[0]), [...Object.keys(ad('11')), 'goods']);
});

test('qianchuan boost-plans is indifferent to adStatsMap (the same requests as uni-campaigns, none of its figures)', async () => {
    const interfere = { enableRaise: true, interfereToolStatusForShow: 3, interfereToolStatusForStrategy: 4 };
    const assist = { create: { visible: true, editable: false, reason: 'r' }, assistTaskAggShowStatusMap: { 1: { status: 9 } } };
    for (const extra of [[], ['--raw']]) {
        const outcome = await indifferent(`boost-plans ${extra.join(' ')}`, async (shape) => {
            const fake = fakeTransport((req) => {
                const rows = [ad('101')];
                if (pathOf(req) === '/ad/api/pmc/v1/uni-promotion/ad/list-required') {
                    return answer(shape({ adInfos: rows, adGoodsMap: {}, moduleErrors: {}, sessionId: 'sess-1', pagination: { page: 1, pageSize: 20, totalNum: '1' } }, ['101']));
                }
                return answer(shape({ adInfos: [ad('101', { interfereToolInfo: interfere, assistTaskAggInfo: assist })], adGoodsMap: {}, moduleErrors: {}, sessionId: 'sess-2', pagination: { page: 1, pageSize: 20, totalNum: '1' } }, ['101']));
            });
            const r = await runWith(['qianchuan', 'boost-plans', '--view', 'product', '--bid', 'nobid', '--start', '2026-09-01', '--end', '2026-09-01', ...extra], fake, { qianchuan: { 'boost-plans': boostPlans } });
            return { code: r.code, out: r.out, err: r.err, requests: requestsOf(fake) };
        });
        assert.equal(outcome.code, 0, outcome.err);
        assert.ok(!/"stats"|statsWindow|statsMissing/.test(outcome.out), `boost-plans ${extra.join(' ')}: no figures in its output`);
    }
});

test('the boost plan lookup (findBoostRow, behind boost-start / boost-stop) is indifferent to adStatsMap: same row found, same requests', async () => {
    const account = { aavid: CONTEXT.aavid, gfversion: CONTEXT.gfversion };
    const assist = { create: { visible: false, editable: false, reason: 'r' }, assistTaskAggShowStatusMap: { 1: { status: 9 } } };
    const outcome = await indifferent('findBoostRow', async (shape) => {
        const fake = fakeTransport(() => answer(shape({
            adInfos: [ad('101'), ad('102', { assistTaskAggInfo: assist })], adGoodsMap: {}, moduleErrors: {}, sessionId: 's', pagination: { page: 1, pageSize: 20, totalNum: '2' },
        }, ['101', '102'])));
        const t = fake.make();
        let value;
        let error = null;
        try { value = await findBoostRow(t, account, '102', 7, { maxPages: 2, pageSize: 20 }); } catch (e) { error = [e.code, e.message]; }
        return { value, error, requests: requestsOf(fake) };
    });
    assert.equal(outcome.error, null);
    assert.equal(outcome.value.found, true);
    assert.deepEqual(outcome.value.create, { visible: false, editable: false, reason: 'r' });
    assert.equal(outcome.value.pages, 1, 'found on the first page of the first view it looked in');
});

const P1 = '3001';
const shopRow = (id, over = {}) => ({ id, name: 'shop plan', uniPromShopId: '9100', smartBidType: 0, adOptType: 0, adDeliveryName: '投放中', budget: '1230000', marGoal: 1, ...over });
const shopInfo = (id) => ({
    id, name: `shop plan ${id.slice(-1)}`, marGoal: 1, smartBidType: 0, budget: '1230000', budgetMode: 0, adOptType: 0, adDeliveryType: 0, adDeliveryName: '投放中',
    uniPromShopId: '9100', adLimits: [], adDeliveryHints: [], [KEY]: [P1],
});

test('qianchuan shop-plan-excluded is indifferent to adStatsMap in the list-required and list-optional answers: same exit, same output, same requests', async () => {
    const outcome = await indifferent('shop-plan-excluded', async (shape) => {
        const rows = [shopRow('101')];
        const ids = rows.map((r) => r.id);
        const page = (sessionId) => shape({ adInfos: rows, adGoodsMap: Object.fromEntries(ids.map((id) => [id, [{ id: P1, name: 'g' }]])), moduleErrors: {}, sessionId, pagination: { page: 1, pageSize: 20, totalPage: 1, totalNum: '1' } }, ids);
        const fake = fakeTransport((req) => {
            const p = pathOf(req);
            if (p === LIST_PATH) return answer(JSON.parse(req.body).smartBidType === 0 ? page('sess-1') : { adInfos: [], adStatsMap: {}, adGoodsMap: {}, moduleErrors: {}, sessionId: 'sess-2', pagination: { page: 1, pageSize: 20, totalNum: '0' } });
            if (p === OPTIONAL_PATH) return answer(page('sess-optional'));
            if (p === DETAIL_PATH) return answer({ adDetailInfo: shopInfo(new URL(req.url).searchParams.get('adid')), goodsInfos: [], roomInfos: [], boundUser: [] });
            throw new Error(`the stand-in platform has no ${p}`);
        });
        const r = await runWith(['qianchuan', 'shop-plan-excluded'], fake, { qianchuan: { 'shop-plan-excluded': shopPlanExcluded } }, { now: NOW });
        return { code: r.code, out: r.out, err: r.err, requests: requestsOf(fake) };
    });
    assert.equal(outcome.code, 0, outcome.err);
    assert.ok(!/"stats"|statsWindow|statsMissing/.test(outcome.out));
});
