import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as shopPlanExcluded from '../src/commands/qianchuan/shop-plan-excluded.mjs';
import { DETAIL_PATH, KEY, LIST_PATH, MAX_PAGE_SIZE, MAX_PLANS, OPTIONAL_PATH, blockedOf, excludedOf, shopDetail } from '../src/commands/qianchuan/shop-plan-excluded.mjs';
import { BIDS, uniBody } from '../src/commands/qianchuan/uni-campaigns.mjs';
import { CONTEXT, NOW, assertClosed, assertRefusedEarly, fakeTransport, pathOf, queryOf, raw, runWith } from './qianchuan-report-helpers.mjs';

// `qianchuan shop-plan-excluded` (QC-02 / QC-09):the 全店托管 plans from the plan table's 全店托管 view (list-required, both bid types, the bodies of
// uni-campaigns --view shop), each page with rows followed by list-optional (the plan table rebuilds its rows from it), one ad-detail-plus per plan, and only
// `blockedProductIds` projected — the key every page reader takes the excluded products from (grade B: never seen on the wire), read from the detail, the
// list-required row and the list-optional row. The platform here is a stand-in: every id, name and number is made up, and the canaries are values that must
// never reach the terminal (the shop's id and name, product names, budgets, the page's other product lists).

const COMMANDS = { qianchuan: { 'shop-plan-excluded': shopPlanExcluded } };
const run = (argv, fake, extra = {}) => runWith(['qianchuan', 'shop-plan-excluded', ...argv], fake, COMMANDS, { now: NOW, ...extra });

const SHOP_A = '1000000000000000101'; // the 控成本 全店托管 plan
const SHOP_B = '1000000000000000102'; // the 放量 全店托管 plan
const OTHER = '1000000000000000201'; // a 商品自选 plan
const P1 = '3000000000000000001';
const P2 = '3000000000000000002';
const P3 = '3000000000000000003';
const P9 = '3000000000000000009';
const TODAY = '2026-09-30'; // NOW is 2026-09-30 12:00 Beijing time
const CUSTOM = '控成本投放';
const NOBID = '放量投放';

// canaries: never printed, whatever the run ends with
const SHOP_ID_CANARY = '9876500011112222333';
const SHOP_NAME_CANARY = '金丝雀小店';
const PRODUCT_NAME_CANARY = '金丝雀商品名';
const BUDGET_CANARY = '98765400000';
const TOP_PRODUCT_CANARY = '3999999999999999999';
const CANARIES = [SHOP_ID_CANARY, SHOP_NAME_CANARY, PRODUCT_NAME_CANARY, BUDGET_CANARY, TOP_PRODUCT_CANARY];
const noCanary = (r, label = '') => {
    for (const c of CANARIES) assert.ok(!(r.out + r.err).includes(c), `${label} ${c} reached the terminal`.trim());
};

/** The sessionId a list-required answer of the stand-in carries by default: the platform gives each such answer its own (sess-1, sess-2, …). */
const SESSION = 'sess-auto';
const shopRow = (id, over = {}) => ({
    id, name: '测试全店计划', uniPromShopId: SHOP_ID_CANARY, uniPromShopProductNum: '5', smartBidType: 0, adOptType: 0, adDeliveryName: '投放中',
    budget: BUDGET_CANARY, marGoal: 1, ...over,
});
const listAnswer = (rows, { total = rows.length, page = 1, pageSize = 20, sessionId = SESSION } = {}) => ({
    status_code: 0, message: 'success',
    data: {
        adInfos: rows, adStatsMap: {}, adRoomInfoMap: {}, adGoodsMap: Object.fromEntries(rows.map((r) => [r.id, [{ id: TOP_PRODUCT_CANARY, name: PRODUCT_NAME_CANARY }]])),
        moduleErrors: {}, sessionId, pagination: { page, pageSize, totalPage: 1, totalNum: String(total) },
    },
});
/** list-optional's row: the list-required row and keys only list-optional carries (as captured: a superset), two canaries among them. */
const optionalRow = (row) => ({
    ...row, hitPureOrderPayActivity: false, authorPureBlockHitGray: false, compensateStatusInfo: { success: true, compensateStatus: 0, reason: '', url: '' },
    budgetWarnInfo: { budget: BUDGET_CANARY, budgetDanger: '0', budgetMax: '0', budgetMin: '0' }, adCreatorInfo: { id: '1', name: SHOP_NAME_CANARY },
});
const optionalAnswer = (rows) => ({
    status_code: 0, message: 'success',
    data: {
        adInfos: rows, adStatsMap: {}, adRoomInfoMap: {}, adGoodsMap: Object.fromEntries(rows.map((r) => [r.id, [{ id: TOP_PRODUCT_CANARY, name: PRODUCT_NAME_CANARY }]])),
        moduleErrors: {}, sessionId: 'sess-optional', pagination: { page: 1, pageSize: 20, totalPage: 1, totalNum: String(rows.length) },
    },
});
const info = (id, over = {}) => ({
    id, orderId: '2000000000000000001', name: `2026/9/30_乘方全店托管_09:05:0${id.slice(-1)}`, marGoal: 1, smartBidType: 0, budget: BUDGET_CANARY, budgetMode: 0,
    adOptType: 0, adDeliveryType: 0, adDeliveryName: '投放中', uniPromShopId: SHOP_ID_CANARY,
    uniPromShopInfo: { shopId: SHOP_ID_CANARY, shopName: SHOP_NAME_CANARY, shopAvatar: { urlList: ['https://example.invalid/a.png'] } },
    autoManageCmd: { enableAutoManage: true, adlabMode: 1, adlabScene: 1 }, topPotentialProductIds: [TOP_PRODUCT_CANARY], overallRoiCostItems: [3, 4],
    adLimits: [], adDeliveryHints: [], [KEY]: [P1, P2], ...over,
});
const detailAnswer = (adInfo, data = {}) => ({
    status_code: 0, message: 'success',
    data: { adDetailInfo: adInfo, goodsInfos: [{ id: TOP_PRODUCT_CANARY, name: PRODUCT_NAME_CANARY, price: BUDGET_CANARY }], roomInfos: [], boundUser: [], ...data },
});
/** A detail without the key (as every captured detail was). */
const without = (id, over = {}) => {
    const i = info(id, over);
    delete i[KEY];
    return i;
};

/**
 * The stand-in platform. The 全店托管 view answers `lists[smartBidType]` (an array of rows, or a function of the body); an answer carrying SESSION gets its
 * own sessionId, and the rows of every answer are remembered under its sessionId. list-optional answers the rows of the sessionId it is asked with, each
 * as optionalRow merged with `optional[plan id]` (null: no row for that plan), or `optional(rows, body)` when it is a function. A detail answers
 * `details[id]` (an adDetailInfo, or a whole answer as { answer }), else a detail with blockedProductIds [P1, P2].
 */
function platform({ lists = { 0: [shopRow(SHOP_A)], 7: [shopRow(SHOP_B, { smartBidType: 7 })] }, details = {}, optional = {} } = {}) {
    const sessions = new Map();
    return (req) => {
        const p = pathOf(req);
        if (p === LIST_PATH) {
            const body = JSON.parse(req.body);
            const l = lists[body.smartBidType] ?? [];
            const answer = typeof l === 'function' ? l(body) : listAnswer(l);
            const data = answer?.data;
            if (data?.sessionId === SESSION) data.sessionId = `sess-${sessions.size + 1}`;
            if (typeof data?.sessionId === 'string' && Array.isArray(data.adInfos)) sessions.set(data.sessionId, data.adInfos);
            return answer;
        }
        if (p === OPTIONAL_PATH) {
            const body = JSON.parse(req.body);
            const rows = sessions.get(body.SessionID);
            if (rows === undefined) throw new Error(`list-optional asked with the unknown SessionID ${body.SessionID}`);
            if (typeof optional === 'function') return optional(rows, body);
            return optionalAnswer(rows.filter((r) => optional[r.id] !== null).map((r) => ({ ...optionalRow(r), ...optional[r.id] })));
        }
        if (p === DETAIL_PATH) {
            const id = queryOf(req).adid;
            const d = details[id];
            if (d && Object.hasOwn(d, 'answer')) return d.answer;
            return detailAnswer(d ?? info(id));
        }
        throw new Error(`the stand-in platform has no ${p}`);
    };
}
const sentTo = (fake, path) => fake.sent.filter((q) => pathOf(q) === path);

test('the requests: the 全店托管 view for both bid types (the bodies of uni-campaigns --view shop), each page with rows followed by list-optional (its sessionId, the bid type\'s modules), then one detail GET per listed plan, nothing else', async () => {
    const fake = fakeTransport(platform());
    const r = await run([], fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(fake.sent.map((q) => pathOf(q)), [LIST_PATH, OPTIONAL_PATH, LIST_PATH, OPTIONAL_PATH, DETAIL_PATH, DETAIL_PATH],
        'each listing page, then its list-optional; then the details — nothing else');
    for (const [i, bid, smartBidType, session] of [[0, 'custom', 0, 'sess-1'], [2, 'nobid', 7, 'sess-2']]) {
        const req = fake.sent[i];
        assert.equal(req.method, 'POST');
        assert.deepEqual([...new URL(req.url).searchParams], [['aavid', CONTEXT.aavid], ['gfversion', CONTEXT.gfversion]]);
        const body = JSON.parse(req.body);
        assert.deepEqual(body, uniBody({ aavid: CONTEXT.aavid, view: 'shop', bid, start: TODAY, end: TODAY, page: 1, pageSize: 20 }), `the ${bid} view's body is uni-campaigns'`);
        assert.deepEqual([body.uniPromShopView, body.smartBidType, body.dataSetKey, body.ad_status_filter_type, body.needRequestOptional], [2, smartBidType, 'site_promotion_allshop_list', 0, true]);
        assert.deepEqual([body.start_time, body.end_time], [`${TODAY} 00:00:00`, `${TODAY} 23:59:59`]);
        const opt = fake.sent[i + 1];
        assert.equal(opt.method, 'POST');
        assert.deepEqual([...new URL(opt.url).searchParams], [['aavid', CONTEXT.aavid], ['gfversion', CONTEXT.gfversion]]);
        const optBody = JSON.parse(opt.body);
        assert.deepEqual(Object.keys(optBody), ['_origin_ajax_', 'SessionID', 'ListAdsModules', 'aavid'], 'the captured keys, in the captured order');
        assert.deepEqual(optBody, { _origin_ajax_: 1, SessionID: session, ListAdsModules: BIDS[bid].optionalModules, aavid: CONTEXT.aavid }, `the ${bid} list-optional is asked with that answer's sessionId`);
    }
    for (const [i, id] of [[4, SHOP_A], [5, SHOP_B]]) {
        const req = fake.sent[i];
        assert.equal(req.method, 'GET');
        assert.equal(req.body, null);
        assert.deepEqual([...new URL(req.url).searchParams], [['adid', id], ['aavid', CONTEXT.aavid], ['gfversion', CONTEXT.gfversion]], 'the captured query: adid, then the account');
    }
    assert.equal(LIST_PATH, '/ad/api/pmc/v1/uni-promotion/ad/list-required');
    assert.equal(OPTIONAL_PATH, '/ad/api/pmc/v1/uni-promotion/ad/list-optional');
    assert.equal(DETAIL_PATH, '/ad/api/creation/v1/ad/ad-detail-plus');
    assert.equal(KEY, 'blockedProductIds');
    assertClosed(fake);
    noCanary(r);
});

test('the projection: per 全店托管 plan its excluded ids and count, the objects that carried them and the ones read without them; the union of all plans; complete', async () => {
    const fake = fakeTransport(platform({ details: { [SHOP_B]: info(SHOP_B, { smartBidType: 7, adOptType: 1, adDeliveryName: '已暂停', [KEY]: [P2, P3] }) } }));
    const r = await run([], fake);
    assert.equal(r.code, 0, r.err);
    const j = r.json();
    assert.equal(j.command, 'shop-plan-excluded');
    assert.equal(j.found, 'table');
    assert.deepEqual(j.window, { start: TODAY, end: TODAY });
    assert.deepEqual(j.listings.map((l) => [l.view, l.bid, l.request, l.total, l.returned, l.complete, l.pages, l.notes]), [
        ['全店托管', CUSTOM, { mar_goal: 1, uniPromShopView: 2, smartBidType: 0 }, 1, 1, true, 1, undefined],
        ['全店托管', NOBID, { mar_goal: 1, uniPromShopView: 2, smartBidType: 7 }, 1, 1, true, 1, undefined],
    ]);
    assert.equal(j.listings[0].rows, undefined, 'the rows themselves are not printed');
    assert.deepEqual(j.plans, [
        {
            id: SHOP_A, name: '2026/9/30_乘方全店托管_09:05:01', smartBidType: 0, adlabScene: 1, switch: 'on', delivery: '投放中', shopPlan: true,
            excluded: { ids: [P1, P2], count: 2 }, source: 'detail', keyMissingIn: ['list-required', 'list-optional'],
        },
        {
            id: SHOP_B, name: '2026/9/30_乘方全店托管_09:05:02', smartBidType: 7, adlabScene: 1, switch: 'off', delivery: '已暂停', shopPlan: true,
            excluded: { ids: [P2, P3], count: 2 }, source: 'detail', keyMissingIn: ['list-required', 'list-optional'],
        },
    ]);
    assert.equal(j.shopPlans, 2);
    assert.equal(j.complete, true);
    assert.deepEqual(j.excludedUnion, { ids: [P1, P2, P3], count: 3 }, 'every plan\'s set together, each id once');
    assert.equal(j.unreadPlans, undefined);
    assert.equal(j.note, undefined, 'the --id note is for --id only');
    assert.match(j.evidence.listing, /^A /);
    assert.match(j.evidence.listOptional, /^A .*rebuilds its rows from it/);
    assert.match(j.evidence.detail, /^A /);
    assert.match(j.evidence.blockedProductIds, /^B .*never seen on the wire/);
    assert.match(j.evidence.shopPlanTest, /A for uniPromShopId being there.*B for its meaning/);
    noCanary(r);
});

test('an empty list is "nothing excluded" (the only way the command says so); a plan with no switch code reads unknown', async () => {
    const r = await run([], fakeTransport(platform({ details: { [SHOP_A]: info(SHOP_A, { [KEY]: [], adOptType: undefined }), [SHOP_B]: info(SHOP_B, { [KEY]: [] }) } })));
    assert.equal(r.code, 0, r.err);
    const j = r.json();
    assert.deepEqual(j.plans.map((p) => p.excluded), [{ ids: [], count: 0 }, { ids: [], count: 0 }]);
    assert.deepEqual(j.excludedUnion, { ids: [], count: 0 });
    assert.equal(j.complete, true);
    assert.equal(j.plans[0].switch, 'unknown');
    // a switch code the table does not name stays a code
    assert.equal(shopDetail(detailAnswer(info(SHOP_A, { adOptType: 5 })), SHOP_A, 'x').switch, 'adOptType 5');
});

test('ids: text of digits as sent; a safe whole number becomes text (the page\'s String(e)); anything else is SCHEMA_MISMATCH naming the element, and text is described, never quoted', async () => {
    const ok = blockedOf({ [KEY]: [12345, P1] }, 'x', 'adDetailInfo');
    assert.deepEqual(ok, { present: true, ids: ['12345', P1], duplicates: [] });
    const broken = {
        'above 2^53': [2 ** 60], negative: [-1], zero: [0], 'a fraction': [1.5], 'leading zero': ['0123'], 'zero text': ['0'], empty: [''], 'not digits': ['12a'],
        'full-width digits': ['１２３'], spaces: [' 123'], null: [null], true: [true], 'an object': [{ id: P1 }], 'a list': [[P1]], 'too long': ['1'.repeat(33)],
    };
    for (const [label, list] of Object.entries(broken)) {
        assert.throws(() => blockedOf({ [KEY]: [P1, ...list] }, 'x', 'adDetailInfo'), (e) => e.code === 'SCHEMA_MISMATCH' && /blockedProductIds\[1\]/.test(e.message), label);
        const fake = fakeTransport(platform({ details: { [SHOP_A]: info(SHOP_A, { [KEY]: [P1, ...list] }) } }));
        const r = await run([], fake);
        assert.equal(r.code, 1, `${label}: ${r.err}`);
        assert.match(r.err, /SCHEMA_MISMATCH.*blockedProductIds\[1\]/, label);
        assert.equal(r.out, '', label);
        assertClosed(fake, label);
        noCanary(r, label);
    }
    assert.deepEqual(blockedOf({ [KEY]: ['1'.repeat(32)] }, 'x', 'w').ids, ['1'.repeat(32)], 'thirty-two digits are still an id');
    // an element (or the whole value) that is text but not an id could be a product's title: only its length is said
    const title = `${PRODUCT_NAME_CANARY}加长的标题文字`;
    const element = await run([], fakeTransport(platform({ details: { [SHOP_A]: info(SHOP_A, { [KEY]: [P1, title] }) } })));
    assert.equal(element.code, 1);
    assert.match(element.err, new RegExp(`adDetailInfo blockedProductIds\\[1\\] is text of ${title.length} characters, not a product id`));
    noCanary(element, 'a title-like element');
    const whole = await run([], fakeTransport(platform({ lists: { 0: [shopRow(SHOP_A, { [KEY]: title })] } })));
    assert.equal(whole.code, 1);
    assert.match(whole.err, new RegExp(`"blockedProductIds" is text of ${title.length} characters, not a list`));
    noCanary(whole, 'a title-like value');
    assert.deepEqual(blockedOf({ [KEY]: ['7'] }, 'x', 'w').ids, ['7'], 'one digit is an id');
    assert.throws(() => blockedOf({ [KEY]: ['a'] }, 'x', 'w'), /is text of 1 character, not a product id/);
});

test('missing or null in every object read: SCHEMA_MISMATCH naming them, never "nothing excluded" — and nothing more is asked', async () => {
    for (const [label, detail] of [['missing', without(SHOP_A)], ['null', info(SHOP_A, { [KEY]: null })]]) {
        const fake = fakeTransport(platform({ details: { [SHOP_A]: detail } }));
        const r = await run([], fake);
        assert.equal(r.code, 1, `${label}: ${r.err}`);
        assert.match(r.err, /\[SCHEMA_MISMATCH\] .*no object read for plan 1000000000000000101 carries "blockedProductIds" \(missing or null in the plan's detail \(adDetailInfo\), its list-required row in the 全店托管 view, its list-optional row \(the row the plan table holds once list-optional answers\)\)/, label);
        assert.match(r.err, /The page reads a missing key as "nothing excluded"; this command does not/, label);
        assert.match(r.err, /never been seen on the wire/, label);
        assert.match(r.err, /hint: Nothing was concluded: treat this plan's exclusions as unknown, never as none/, label);
        assert.equal(r.out, '', `${label}: no result, no empty list`);
        assert.equal(fake.sent.length, 5, `${label}: the run stops at the first plan it cannot read`);
        assertClosed(fake, label);
        noCanary(r, label);
    }
    // null in the rows is missing too
    const nulls = await run([], fakeTransport(platform({ lists: { 0: [shopRow(SHOP_A, { [KEY]: null })] }, details: { [SHOP_A]: without(SHOP_A) } })));
    assert.equal(nulls.code, 1);
    assert.match(nulls.err, /no object read for plan 1000000000000000101 carries "blockedProductIds"/);
    // the same, as a function
    assert.throws(() => excludedOf(SHOP_A, [{ from: 'detail', present: false }], 'x'), (e) => e.code === 'SCHEMA_MISMATCH' && /with --id its rows in the 全店托管 view are not read/.test(e.message));
    assert.throws(() => excludedOf(SHOP_A, [{ from: 'detail', present: false }, { from: 'list-required', listing: CUSTOM, present: false }, { from: 'list-optional', listing: CUSTOM, present: false }], 'x'),
        (e) => e.code === 'SCHEMA_MISMATCH' && !/with --id/.test(e.message));
});

test('every object the page holds counts: the list-required row alone, the list-optional row alone (the table\'s row), all three the same set; any two different — a disagreement, excluded null, not complete, no union', async () => {
    const rq = await run([], fakeTransport(platform({ lists: { 0: [shopRow(SHOP_A, { [KEY]: [P3] })] }, optional: { [SHOP_A]: { [KEY]: undefined } }, details: { [SHOP_A]: without(SHOP_A) } })));
    assert.equal(rq.code, 0, rq.err);
    assert.deepEqual([rq.json().plans[0].excluded, rq.json().plans[0].source, rq.json().plans[0].keyMissingIn], [{ ids: [P3], count: 1 }, 'list-required', ['detail', 'list-optional']]);
    assert.deepEqual(rq.json().excludedUnion, { ids: [P3], count: 1 });

    // the key only on the table's own row: reading list-required alone would have answered SCHEMA_MISMATCH while the page holds the list
    const ro = await run([], fakeTransport(platform({ optional: { [SHOP_A]: { [KEY]: [P3] } }, details: { [SHOP_A]: without(SHOP_A) } })));
    assert.equal(ro.code, 0, ro.err);
    assert.deepEqual([ro.json().plans[0].excluded, ro.json().plans[0].source, ro.json().plans[0].keyMissingIn], [{ ids: [P3], count: 1 }, 'list-optional', ['detail', 'list-required']]);
    assert.deepEqual([ro.json().complete, ro.json().excludedUnion], [true, { ids: [P3, P1, P2], count: 3 }]);

    const same = await run([], fakeTransport(platform({ lists: { 0: [shopRow(SHOP_A, { [KEY]: [P2, P1] })] }, optional: { [SHOP_A]: { [KEY]: [P2, P1] } } })));
    assert.equal(same.code, 0, same.err);
    assert.deepEqual(same.json().plans[0].excluded, { ids: [P1, P2], count: 2 }, 'the same set in other orders agrees; the detail\'s order is kept');
    assert.equal(same.json().plans[0].source, 'detail+list-required+list-optional');
    assert.equal(same.json().plans[0].keyMissingIn, undefined);
    assert.equal(same.json().complete, true);

    const differ = await run([], fakeTransport(platform({ optional: { [SHOP_A]: { [KEY]: [P1] } } })));
    assert.equal(differ.code, 0, differ.err);
    const j = differ.json();
    assert.deepEqual(j.plans[0], {
        id: SHOP_A, name: '2026/9/30_乘方全店托管_09:05:01', smartBidType: 0, adlabScene: 1, switch: 'on', delivery: '投放中', shopPlan: true,
        excluded: null, source: 'detail+list-optional', keyMissingIn: ['list-required'],
        disagreement: [{ from: 'detail', ids: [P1, P2], count: 2 }, { from: 'list-optional', listing: CUSTOM, ids: [P1], count: 1 }],
    });
    assert.deepEqual(j.plans[1].excluded, { ids: [P1, P2], count: 2 }, 'the other plan is still read');
    assert.equal(j.complete, false);
    assert.equal(j.excludedUnion, null, 'no union from a set that is not known');

    // the two rows disagree while the detail says nothing
    const rows = await run([], fakeTransport(platform({ lists: { 0: [shopRow(SHOP_A, { [KEY]: [P1] })] }, optional: { [SHOP_A]: { [KEY]: [P3] } }, details: { [SHOP_A]: without(SHOP_A) } })));
    assert.equal(rows.code, 0, rows.err);
    assert.deepEqual(rows.json().plans[0].disagreement, [{ from: 'list-required', listing: CUSTOM, ids: [P1], count: 1 }, { from: 'list-optional', listing: CUSTOM, ids: [P3], count: 1 }]);
    assert.deepEqual([rows.json().plans[0].excluded, rows.json().plans[0].source, rows.json().complete], [null, 'list-required+list-optional', false]);

    // an empty row list against a non-empty detail list disagrees too ([] is a claim, not silence)
    const emptyRow = await run([], fakeTransport(platform({ lists: { 0: [shopRow(SHOP_A, { [KEY]: [] })] } })));
    assert.equal(emptyRow.json().plans[0].excluded, null);
    assert.deepEqual(emptyRow.json().plans[0].disagreement.find((d) => d.from === 'list-required'), { from: 'list-required', listing: CUSTOM, ids: [], count: 0 });

    // list-optional answering two rows for one plan (the table would show both): each is a reading, and they are compared
    const twoRows = (rows) => optionalAnswer(rows.flatMap((x) => (x.id === SHOP_A ? [{ ...optionalRow(x), [KEY]: [P1, P2] }, { ...optionalRow(x), [KEY]: [P3] }] : [optionalRow(x)])));
    const doubled = await run([], fakeTransport(platform({ optional: twoRows })));
    assert.equal(doubled.code, 0, doubled.err);
    assert.deepEqual(doubled.json().plans[0].disagreement, [
        { from: 'detail', ids: [P1, P2], count: 2 }, { from: 'list-optional', listing: CUSTOM, ids: [P1, P2], count: 2 }, { from: 'list-optional', listing: CUSTOM, ids: [P3], count: 1 },
    ]);
    assert.deepEqual([doubled.json().complete, doubled.json().excludedUnion], [false, null]);
});

test('a list that is not a list — in the detail, the list-required row or the list-optional row — is SCHEMA_MISMATCH', async () => {
    for (const v of [{}, P1, 5, true, { 0: P1 }]) {
        const inDetail = fakeTransport(platform({ details: { [SHOP_A]: info(SHOP_A, { [KEY]: v }) } }));
        const a = await run([], inDetail);
        assert.equal(a.code, 1, a.err);
        assert.match(a.err, /SCHEMA_MISMATCH.*adDetailInfo "blockedProductIds" is .*not a list/);
        assertClosed(inDetail);
        const inRow = fakeTransport(platform({ lists: { 0: [shopRow(SHOP_A, { [KEY]: v })] } }));
        const b = await run([], inRow);
        assert.equal(b.code, 1, b.err);
        assert.match(b.err, /\[SCHEMA_MISMATCH\] 推商品 › 全店托管 › 控成本投放 page 1: row 0 \(plan 1000000000000000101\) "blockedProductIds" is .*not a list/, 'the message names the view, the page and the row');
        assert.equal(inRow.sent.length, 1, 'a row that breaks the contract stops the listing: neither list-optional nor a detail is read');
        assertClosed(inRow);
        const inOptional = fakeTransport(platform({ optional: { [SHOP_A]: { [KEY]: v } } }));
        const c = await run([], inOptional);
        assert.equal(c.code, 1, c.err);
        assert.match(c.err, /\[SCHEMA_MISMATCH\] 推商品 › 全店托管 › 控成本投放 page 1 list-optional: the list-optional row of plan 1000000000000000101 "blockedProductIds" is .*not a list/);
        assert.deepEqual(inOptional.sent.map((q) => pathOf(q)), [LIST_PATH, OPTIONAL_PATH], 'a broken list-optional row stops the run');
        assertClosed(inOptional);
        noCanary(c);
    }
    const element = await run([], fakeTransport(platform({ optional: { [SHOP_A]: { [KEY]: [P1, '0123'] } } })));
    assert.equal(element.code, 1);
    assert.match(element.err, /the list-optional row of plan 1000000000000000101 blockedProductIds\[1\] is text of 4 characters, not a product id/);
});

test('an id that comes twice in one list — the detail\'s or a row\'s — is named once in duplicateIds and counted once', async () => {
    const r = await run([], fakeTransport(platform({ details: { [SHOP_A]: info(SHOP_A, { [KEY]: [P1, P1, P2, P1] }) } })));
    assert.equal(r.code, 0, r.err);
    const p = r.json().plans[0];
    assert.deepEqual(p.excluded, { ids: [P1, P2], count: 2 });
    assert.deepEqual(p.duplicateIds, [P1]);
    assert.equal(r.json().complete, true, 'a repeat does not make the set unknown');
    assert.equal(r.json().plans[1].duplicateIds, undefined);

    const inRow = await run([], fakeTransport(platform({ lists: { 0: [shopRow(SHOP_A, { [KEY]: [P2, P1, P2] })] }, optional: { [SHOP_A]: { [KEY]: [P1, P2] } } })));
    assert.equal(inRow.code, 0, inRow.err);
    const q = inRow.json().plans[0];
    assert.deepEqual([q.excluded, q.duplicateIds, q.source], [{ ids: [P1, P2], count: 2 }, [P2], 'detail+list-required+list-optional'], 'the list-required row\'s repeat is named');
    const inOptional = await run([], fakeTransport(platform({ optional: { [SHOP_A]: { [KEY]: [P1, P2, P1] } } })));
    assert.deepEqual(inOptional.json().plans[0].duplicateIds, [P1], 'the list-optional row\'s repeat is named');
});

test('no 全店托管 plan in either view (total "0"): neither list-optional nor a detail is asked, no plans, and the union is empty because the listing is complete', async () => {
    const fake = fakeTransport(platform({ lists: { 0: [], 7: [] } }));
    const r = await run([], fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(fake.sent.map((q) => pathOf(q)), [LIST_PATH, LIST_PATH], 'no list-optional for a page without rows');
    const j = r.json();
    assert.deepEqual([j.shopPlans, j.plans, j.complete, j.excludedUnion], [0, [], true, { ids: [], count: 0 }]);
    assert.deepEqual(j.listings.map((l) => [l.total, l.returned, l.complete]), [[0, 0, true], [0, 0, true]]);
});

test('the listing pages as the page pages it (list-optional per page); a capped or shifted listing is not complete and gives no union; a plan in both views is read once and every row reading of it compared', async () => {
    const A2 = '1000000000000000103';
    const A3 = '1000000000000000104';
    const paged = (body) => (body.page === 1 ? listAnswer([shopRow(SHOP_A), shopRow(A2)], { total: 3, pageSize: 2 }) : listAnswer([shopRow(A3)], { total: 3, page: 2, pageSize: 2 }));
    const fake = fakeTransport(platform({ lists: { 0: paged, 7: [] } }));
    const r = await run(['--page-size', '2'], fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(sentTo(fake, LIST_PATH).map((q) => JSON.parse(q.body)).map((b) => [b.smartBidType, b.page, b.page_size]), [[0, 1, 2], [0, 2, 2], [7, 1, 2]]);
    assert.deepEqual(fake.sent.slice(0, 5).map((q) => pathOf(q)), [LIST_PATH, OPTIONAL_PATH, LIST_PATH, OPTIONAL_PATH, LIST_PATH], 'each page with rows is followed by its list-optional');
    assert.deepEqual(sentTo(fake, OPTIONAL_PATH).map((q) => JSON.parse(q.body).SessionID), ['sess-1', 'sess-2'], 'asked with each page\'s own sessionId');
    assert.deepEqual(r.json().plans.map((p) => p.id), [SHOP_A, A2, A3]);
    assert.equal(r.json().complete, true);

    const capped = await run(['--page-size', '2', '--max-pages', '1'], fakeTransport(platform({ lists: { 0: paged, 7: [] } })));
    assert.equal(capped.code, 0, capped.err);
    assert.equal(capped.json().listings[0].complete, false);
    assert.deepEqual(capped.json().plans.map((p) => p.id), [SHOP_A, A2], 'what was listed is still read');
    assert.equal(capped.json().complete, false);
    assert.equal(capped.json().excludedUnion, null);

    // a plan repeated inside ONE listing (a shifted page) is that listing's duplicate, not a plan "in both views"; both of its readings are compared
    const shifted = (body) => (body.page === 1 ? listAnswer([shopRow(SHOP_A), shopRow(A2)], { total: 3, pageSize: 2 })
        : listAnswer([shopRow(A2, { name: 'x', [KEY]: [P3] })], { total: 3, page: 2, pageSize: 2 }));
    const s = await run(['--page-size', '2'], fakeTransport(platform({ lists: { 0: shifted, 7: [] }, details: { [A2]: without(A2) } })));
    assert.equal(s.code, 0, s.err);
    assert.deepEqual(s.json().listings[0].duplicateIds, [A2]);
    assert.equal(s.json().crossListingDuplicateIds, undefined, 'not reported as a plan in both views');
    assert.deepEqual(s.json().plans.map((p) => p.id), [SHOP_A, A2], 'read once');
    const a2 = s.json().plans[1];
    assert.deepEqual([a2.excluded, a2.source, a2.keyMissingIn], [{ ids: [P3], count: 1 }, 'list-required+list-optional', ['detail', 'list-required', 'list-optional']], 'the second page\'s readings are kept');
    assert.equal(s.json().complete, false);
    assert.equal(s.json().excludedUnion, null);

    const both = fakeTransport(platform({ lists: { 0: [shopRow(SHOP_A)], 7: [shopRow(SHOP_A, { smartBidType: 7 })] } }));
    const b = await run([], both);
    assert.equal(b.code, 0, b.err);
    assert.deepEqual(b.json().crossListingDuplicateIds, [SHOP_A]);
    assert.equal(sentTo(both, DETAIL_PATH).length, 1, 'one detail for the plan');
    assert.equal(b.json().complete, false);
    assert.equal(b.json().excludedUnion, null);

    // the plan in both views with different row lists: neither is dropped, they disagree
    const twice = await run([], fakeTransport(platform({ lists: { 0: [shopRow(SHOP_A, { [KEY]: [P1] })], 7: [shopRow(SHOP_A, { smartBidType: 7, [KEY]: [P9] })] }, details: { [SHOP_A]: info(SHOP_A, { [KEY]: [P1] }) } })));
    assert.equal(twice.code, 0, twice.err);
    assert.deepEqual(twice.json().plans[0].disagreement, [
        { from: 'detail', ids: [P1], count: 1 },
        { from: 'list-required', listing: CUSTOM, ids: [P1], count: 1 }, { from: 'list-optional', listing: CUSTOM, ids: [P1], count: 1 },
        { from: 'list-required', listing: NOBID, ids: [P9], count: 1 }, { from: 'list-optional', listing: NOBID, ids: [P9], count: 1 },
    ]);
    assert.equal(twice.json().plans[0].excluded, null);
    assert.deepEqual(twice.json().crossListingDuplicateIds, [SHOP_A]);
});

test('the 全店托管 test and the detail: a row (list-required or list-optional) without uniPromShopId, a listed plan whose detail has none, uniPromShopId not text, another plan\'s detail, no detail: SCHEMA_MISMATCH', async () => {
    const cases = {
        'row without uniPromShopId': { lists: { 0: [shopRow(SHOP_A, { uniPromShopId: undefined })] } },
        'row uniPromShopId ""': { lists: { 0: [shopRow(SHOP_A, { uniPromShopId: '' })] } },
        'row uniPromShopId null': { lists: { 0: [shopRow(SHOP_A, { uniPromShopId: null })] } },
        'row uniPromShopId a number': { lists: { 0: [shopRow(SHOP_A, { uniPromShopId: 98765 })] } },
        'list-optional row without uniPromShopId': { optional: { [SHOP_A]: { uniPromShopId: undefined } } },
        'list-optional row uniPromShopId ""': { optional: { [SHOP_A]: { uniPromShopId: '' } } },
        'list-optional row uniPromShopId a number': { optional: { [SHOP_A]: { uniPromShopId: 98765 } } },
        'row without id': { lists: { 0: [shopRow(undefined)] } },
        'row id not digits': { lists: { 0: [shopRow('ad-1')] } },
        'row id with a leading zero': { lists: { 0: [shopRow('0101')] } },
        'row id a number past 2^53': { lists: { 0: [shopRow(2 ** 60)] } },
        'row id an object': { lists: { 0: [shopRow({ id: SHOP_A })] } },
        'listed plan, detail without uniPromShopId': { details: { [SHOP_A]: info(SHOP_A, { uniPromShopId: undefined }) } },
        'detail uniPromShopId a number': { details: { [SHOP_A]: info(SHOP_A, { uniPromShopId: 98765 }) } },
        'another plan\'s detail': { details: { [SHOP_A]: info(SHOP_B) } },
        'detail id missing': { details: { [SHOP_A]: info(SHOP_A, { id: undefined }) } },
        'detail id an object': { details: { [SHOP_A]: info(SHOP_A, { id: { v: SHOP_A } }) } },
        'empty adDetailInfo': { details: { [SHOP_A]: {} } },
        'adDetailInfo a list': { details: { [SHOP_A]: { answer: { status_code: 0, message: 'ok', data: { adDetailInfo: [] } } } } },
        'no data': { details: { [SHOP_A]: { answer: { status_code: 0, message: 'ok' } } } },
        'name a number': { details: { [SHOP_A]: info(SHOP_A, { name: 5 }) } },
        'smartBidType text': { details: { [SHOP_A]: info(SHOP_A, { smartBidType: '0' }) } },
        'adOptType text': { details: { [SHOP_A]: info(SHOP_A, { adOptType: 'on' }) } },
        'adDeliveryName a number': { details: { [SHOP_A]: info(SHOP_A, { adDeliveryName: 0 }) } },
        'autoManageCmd a list': { details: { [SHOP_A]: info(SHOP_A, { autoManageCmd: [] }) } },
        'adlabScene text': { details: { [SHOP_A]: info(SHOP_A, { autoManageCmd: { adlabScene: '1' } }) } },
        'listing without pagination': { lists: { 0: () => ({ status_code: 0, message: 'ok', data: { adInfos: [], adGoodsMap: {} } }) } },
        'listing pagination without totalNum': {
            lists: { 0: () => ({ status_code: 0, message: 'ok', data: { adInfos: [shopRow(SHOP_A)], adGoodsMap: {}, sessionId: SESSION, pagination: { page: 1, pageSize: 20 } } }) },
        },
        'listing adInfos not a list': { lists: { 0: () => ({ status_code: 0, message: 'ok', data: { adInfos: {}, adGoodsMap: {}, pagination: { totalNum: '0' } } }) } },
    };
    for (const [label, spec] of Object.entries(cases)) {
        const fake = fakeTransport(platform(spec));
        const r = await run([], fake);
        assert.equal(r.code, 1, `${label}: ${r.err}`);
        assert.match(r.err, /SCHEMA_MISMATCH/, label);
        assert.equal(r.out, '', label);
        assertClosed(fake, label);
        noCanary(r, label);
    }
    const noShop = await run([], fakeTransport(platform({ optional: { [SHOP_A]: { uniPromShopId: undefined } } })));
    assert.match(noShop.err, /page 1 list-optional: the list-optional row of plan 1000000000000000101 has no uniPromShopId: the page would not read it as a 全店托管 plan/);
    // the list-required row is tested on its own, before list-optional is asked
    const rowNoShop = fakeTransport(platform({ lists: { 0: [shopRow(SHOP_A, { uniPromShopId: undefined })] }, optional: { [SHOP_A]: { uniPromShopId: SHOP_ID_CANARY } } }));
    const rns = await run([], rowNoShop);
    assert.match(rns.err, /控成本投放 page 1: row 0 \(plan 1000000000000000101\) of the 全店托管 view has no uniPromShopId: the page would not read it as a 全店托管 plan/);
    assert.deepEqual(rowNoShop.sent.map((q) => pathOf(q)), [LIST_PATH], 'nothing more is asked');
    noCanary(rns);
    const noTotal = await run([], fakeTransport(platform(cases['listing pagination without totalNum'])));
    assert.match(noTotal.err, /"totalNum" is missing, not a row count/, 'a page without its total is refused, not read to the end of a short page');
    // the platform's own words are quoted when it says success without a detail
    const e = await run([], fakeTransport(platform({ details: { [SHOP_A]: { answer: { status_code: 0, message: '计划不存在', data: { adDetailInfo: {} } } } } })));
    assert.match(e.err, /no plan detail \(adDetailInfo is empty\); the platform said status_code 0 — 计划不存在/);
    // a row id the platform sent as a safe whole number is the plan's id as text: the detail asks for it and its detail must name it
    const numeric = fakeTransport(platform({ lists: { 0: [shopRow(77)] }, details: { 77: info('77') } }));
    const n = await run([], numeric);
    assert.equal(n.code, 0, n.err);
    assert.equal(queryOf(sentTo(numeric, DETAIL_PATH)[0]).adid, '77');
    assert.equal(n.json().plans[0].id, '77');
    assert.equal(n.json().plans[0].unread, undefined, 'its list-optional row (id 77 as a number) is matched to it');
});

test('a list-optional that does not answer usably leaves the table\'s row unread: the listing notes why, the plan names it in unread, the run goes on, the result is not complete', async () => {
    const failures = {
        'a refusal': [() => ({ status_code: 40003, message: '无权限' }), /status_code 40003 — 无权限/],
        'no data': [() => ({ status_code: 0, message: 'ok' }), /"data" is missing, not an object/],
        'adInfos not a list': [() => ({ status_code: 0, message: 'ok', data: { adInfos: {} } }), /"adInfos" is an object, not a list/],
        'a row without id': [(rows) => optionalAnswer(rows.map((x) => ({ ...optionalRow(x), id: undefined }))), /row 0 of "adInfos" has no id/],
        'a row id that is not a plan id': [(rows) => optionalAnswer(rows.map((x) => ({ ...optionalRow(x), id: 'ad-1' }))), /row 0 has the id "ad-1", not a plan id/],
        'an empty 200': [() => raw({ sent: true, status: 200, text: '', headerNames: [] }), /not JSON \(HTTP 200, 0 bytes\)/],
    };
    for (const [label, [optional, why]] of Object.entries(failures)) {
        const fake = fakeTransport(platform({ optional }));
        const r = await run([], fake);
        assert.equal(r.code, 0, `${label}: ${r.err}`);
        assert.deepEqual(fake.sent.map((q) => pathOf(q)), [LIST_PATH, OPTIONAL_PATH, LIST_PATH, OPTIONAL_PATH, DETAIL_PATH, DETAIL_PATH], `${label}: the run goes on`);
        const j = r.json();
        assert.deepEqual(j.listings[0].notes.map((n) => n.page), [1], label);
        assert.match(j.listings[0].notes[0].optionalError, why, label);
        assert.match(j.listings[0].notes[0].optionalError, /^\[(PLATFORM_ERROR|SCHEMA_MISMATCH)\] 推商品 › 全店托管 › 控成本投放 page 1 list-optional: /, label);
        assert.deepEqual(j.plans[0].unread, [{ from: 'list-optional', listing: CUSTOM, reason: 'list-optional of page 1 did not answer usably (listings[].notes)' }], label);
        assert.deepEqual([j.plans[0].excluded, j.plans[0].source], [{ ids: [P1, P2], count: 2 }, 'detail'], `${label}: what was read is still given`);
        assert.deepEqual([j.complete, j.excludedUnion], [false, null], `${label}: a disagreement with the table's row cannot be ruled out`);
        assertClosed(fake, label);
        noCanary(r, label);
    }

    // no sessionId: list-optional (asked with it) is not asked for that page
    const noSession = fakeTransport(platform({ lists: { 0: () => listAnswer([shopRow(SHOP_A)], { sessionId: null }), 7: [shopRow(SHOP_B, { smartBidType: 7 })] } }));
    const ns = await run([], noSession);
    assert.equal(ns.code, 0, ns.err);
    assert.deepEqual(noSession.sent.map((q) => pathOf(q)), [LIST_PATH, LIST_PATH, OPTIONAL_PATH, DETAIL_PATH, DETAIL_PATH]);
    assert.deepEqual(ns.json().listings[0].notes, [{ page: 1, optionalError: 'list-required answered no sessionId, so list-optional (asked with it) was not asked' }]);
    assert.equal(ns.json().plans[0].unread.length, 1);
    assert.equal(ns.json().plans[1].unread, undefined, 'the other listing\'s plan was read whole');
    assert.equal(ns.json().complete, false);

    // an answer without a row for the plan: that plan's row is unread, the listing has no error to note
    const noRow = await run([], fakeTransport(platform({ optional: { [SHOP_A]: null } })));
    assert.equal(noRow.code, 0, noRow.err);
    assert.deepEqual(noRow.json().plans[0].unread, [{ from: 'list-optional', listing: CUSTOM, reason: 'list-optional answered no row for this plan' }]);
    assert.equal(noRow.json().listings[0].notes, undefined);
    assert.deepEqual([noRow.json().complete, noRow.json().excludedUnion], [false, null]);

    // nothing read carries the key and the table's row is unread: unknown (excluded null), not SCHEMA_MISMATCH and never []
    const unknown = await run([], fakeTransport(platform({ optional: () => ({ status_code: 40003, message: '无权限' }), details: { [SHOP_A]: without(SHOP_A) } })));
    assert.equal(unknown.code, 0, unknown.err);
    const u = unknown.json().plans[0];
    assert.deepEqual([u.excluded, u.source, u.keyMissingIn, u.unread.map((x) => x.from)], [null, null, ['detail', 'list-required'], ['list-optional']]);
    assert.deepEqual([unknown.json().complete, unknown.json().excludedUnion], [false, null]);
    assert.deepEqual(excludedOf(SHOP_A, [{ from: 'detail', present: false }, { from: 'list-optional', listing: CUSTOM, unread: 'why' }], 'x'),
        { excluded: null, source: null, keyMissingIn: ['detail'], unread: [{ from: 'list-optional', listing: CUSTOM, reason: 'why' }] });
});

test('list-optional rows of plans that list-required did not answer are named in the listing\'s notes and the result is not complete', async () => {
    const STRAY = '1000000000000000109';
    const fake = fakeTransport(platform({ optional: (rows) => optionalAnswer([...rows.map(optionalRow), ...(rows.some((x) => x.id === SHOP_A) ? [optionalRow(shopRow(STRAY))] : [])]) }));
    const r = await run([], fake);
    assert.equal(r.code, 0, r.err);
    const j = r.json();
    assert.deepEqual(j.listings[0].notes, [{ page: 1, optionalOnlyIds: [STRAY] }]);
    assert.equal(j.listings[1].notes, undefined);
    assert.deepEqual(j.plans.map((p) => p.id), [SHOP_A, SHOP_B], 'only the listed plans are read');
    assert.equal(sentTo(fake, DETAIL_PATH).length, 2);
    assert.deepEqual([j.complete, j.excludedUnion], [false, null]);
});

test('losing the page, the login or the answer at list-optional stops the run: 77, 76, NO_ANSWER — nothing more is asked', async () => {
    for (const [label, optional, code, err] of [
        ['login', () => ({ status_code: 40101, message: '登录信息已失效，请重新登录' }), 77, /SESSION_EXPIRED/],
        ['wall', () => raw({ sent: true, status: 429, text: '{}', headerNames: [] }), 76, /RISK_CONTROL|429/],
        ['no answer', () => raw({ sent: true, networkError: true, headerNames: [] }), 1, /\[NO_ANSWER\] 推商品 › 全店托管 › 控成本投放 page 1 list-optional: no answer/],
    ]) {
        const fake = fakeTransport(platform({ optional }));
        const r = await run([], fake);
        assert.equal(r.code, code, `${label}: ${r.err}`);
        assert.match(r.err, err, label);
        assert.deepEqual(fake.sent.map((q) => pathOf(q)), [LIST_PATH, OPTIONAL_PATH], label);
        assert.equal(r.out, '', label);
        assertClosed(fake, label);
    }
});

test('--id reads only the details: a 全店托管 plan from its detail alone, and the union covers only the plans named; a plan that is not one is reported (shopPlan false) and the result is not complete', async () => {
    const fake = fakeTransport(platform());
    const r = await run(['--id', SHOP_A], fake);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(fake.sent.map((q) => pathOf(q)), [DETAIL_PATH], 'nothing is listed, no list-optional');
    const j = r.json();
    assert.equal(j.found, 'ids');
    assert.equal(j.listings, undefined);
    assert.equal(j.window, undefined);
    assert.deepEqual(j.plans[0].excluded, { ids: [P1, P2], count: 2 });
    assert.equal(j.plans[0].source, 'detail');
    assert.equal(j.plans[0].keyMissingIn, undefined, 'no row was read, so none is named');
    assert.deepEqual([j.complete, j.excludedUnion], [true, { ids: [P1, P2], count: 2 }]);
    assert.equal(j.note, 'with --id only the plans named are read: excludedUnion covers them, not necessarily every 全店托管 plan of the shop (run without --id for that)');

    const mixed = await run(['--id', `${SHOP_A},${OTHER}`], fakeTransport(platform({ details: { [OTHER]: info(OTHER, { uniPromShopId: undefined, uniPromShopInfo: undefined, [KEY]: [P3] }) } })));
    assert.equal(mixed.code, 0, mixed.err);
    const m = mixed.json();
    assert.deepEqual(m.plans[1], {
        id: OTHER, name: '2026/9/30_乘方全店托管_09:05:01', smartBidType: 0, adlabScene: 1, switch: 'on', delivery: '投放中', shopPlan: false, excluded: null,
        note: 'not a 全店托管 plan: its detail has no uniPromShopId (the page reads excluded products only for a 全店托管 plan)',
    });
    assert.equal(m.shopPlans, 1);
    assert.deepEqual([m.complete, m.excludedUnion], [false, null]);

    const missing = fakeTransport(platform({ details: { [SHOP_A]: without(SHOP_A) } }));
    const x = await run(['--id', SHOP_A], missing);
    assert.equal(x.code, 1);
    assert.match(x.err, /SCHEMA_MISMATCH.*carries "blockedProductIds" \(missing or null in the plan's detail \(adDetailInfo\); with --id its rows in the 全店托管 view are not read\)/);
    assertClosed(missing);
});

test('more than ten 全店托管 plans: ten details are read, the rest named as unread, and the result is not complete', async () => {
    const rows = Array.from({ length: MAX_PLANS + 1 }, (_, i) => shopRow(String(1000000000000000301n + BigInt(i))));
    const fake = fakeTransport(platform({ lists: { 0: rows, 7: [] } }));
    const r = await run([], fake);
    assert.equal(r.code, 0, r.err);
    assert.equal(sentTo(fake, DETAIL_PATH).length, MAX_PLANS);
    assert.equal(sentTo(fake, OPTIONAL_PATH).length, 1, 'one page, one list-optional');
    assert.deepEqual(r.json().unreadPlans, [rows[MAX_PLANS].id]);
    assert.equal(r.json().plans.length, MAX_PLANS);
    assert.deepEqual([r.json().complete, r.json().excludedUnion], [false, null]);
    assert.equal(MAX_PLANS, 10);
});

test('refusals are the platform\'s own errors; login 77; a wall stops the run at once (76); an empty answer is SCHEMA_MISMATCH', async () => {
    const listRefused = fakeTransport((req) => (pathOf(req) === LIST_PATH ? { status_code: 40003, message: '无权限' } : detailAnswer(info(queryOf(req).adid))));
    const a = await run([], listRefused);
    assert.equal(a.code, 1);
    assert.match(a.err, /PLATFORM_ERROR.*40003.*无权限/);
    assert.equal(listRefused.sent.length, 1);
    assertClosed(listRefused);

    const detailRefused = fakeTransport(platform({ details: { [SHOP_A]: { answer: { status_code: 40004, message: '计划不可查看' } } } }));
    const b = await run([], detailRefused);
    assert.equal(b.code, 1);
    assert.match(b.err, /PLATFORM_ERROR.*40004.*计划不可查看/);
    assertClosed(detailRefused);

    assert.equal((await run([], fakeTransport(() => ({ status_code: 40101, message: '登录信息已失效，请重新登录' })))).code, 77);

    const pf = platform();
    const wall = fakeTransport((req) => (pathOf(req) === DETAIL_PATH ? raw({ sent: true, status: 429, text: '{}', headerNames: [] }) : pf(req)));
    assert.equal((await run([], wall)).code, 76);
    assert.equal(wall.sent.length, 5, 'nothing more is asked after a wall');
    assertClosed(wall);

    const pe = platform();
    const empty = fakeTransport((req) => (pathOf(req) === DETAIL_PATH ? raw({ sent: true, status: 200, text: '', headerNames: [] }) : pe(req)));
    const e = await run([], empty);
    assert.equal(e.code, 1);
    assert.match(e.err, /SCHEMA_MISMATCH.*not JSON.*0 bytes/);
    assertClosed(empty);
});

test('usage errors come before any transport — the --aavid check first; --transport http and DY_TRANSPORT=http are refused (no HTTP form), and the hint says how to pass the page', async () => {
    const eleven = Array.from({ length: MAX_PLANS + 1 }, (_, i) => String(1000000000000000001n + BigInt(i))).join(',');
    const cases = [
        ['--aavid', 'x1'], ['--aavid', 'x1', '--id', 'abc'], ['--id', ''], ['--id', 'abc'], ['--id', '007'], ['--id', `${SHOP_A},${SHOP_A}`], ['--id', eleven],
        ['--page-size', String(MAX_PAGE_SIZE + 1)], ['--page-size', '0'], ['--max-pages', 'x'], ['--id', SHOP_A, '--page-size', '5'], ['--id', SHOP_A, '--max-pages', '2'],
        ['--transport', 'http'], ['--transport', 'http', '--session-file', '/nonexistent/s.json'], ['--transport', 'ftp'], ['--session-file', '/nonexistent/s.json'], ['--bogus'],
    ];
    for (const argv of cases) {
        const fake = fakeTransport(platform());
        assertRefusedEarly(await run(argv, fake), fake, argv.join(' '));
    }
    const first = await run(['--aavid', 'x1', '--id', 'abc'], fakeTransport(platform()));
    assert.match(first.err, /--aavid must be digits/, 'the account option is checked before everything else');
    const http = await run(['--transport', 'http'], fakeTransport(platform()));
    assert.match(http.err, /no HTTP form: the plan detail \(ad-detail-plus\) and list-optional answered an empty 200/);
    assert.match(http.err, /hint: Run it with --transport page/);
    const envHttp = fakeTransport(platform());
    const viaEnv = await run([], envHttp, { env: { DY_TRANSPORT: 'http' } });
    assertRefusedEarly(viaEnv, envHttp, 'DY_TRANSPORT=http');
    assert.match(viaEnv.err, /no HTTP form/);
    assert.match(viaEnv.err, /hint: Run it with --transport page \(the default when DY_TRANSPORT is not set; with DY_TRANSPORT=http, pass --transport page explicitly\)\./);
    // as the hint says: --transport page wins over DY_TRANSPORT=http
    const pageOverEnv = fakeTransport(platform());
    assert.equal((await run(['--transport', 'page'], pageOverEnv, { env: { DY_TRANSPORT: 'http' } })).code, 0);
    assert.equal(pageOverEnv.sent.length, 6);
    // ten ids are fine, and so is the largest page size
    const ten = Array.from({ length: MAX_PLANS }, (_, i) => String(1000000000000000001n + BigInt(i))).join(',');
    const fake = fakeTransport(platform());
    assert.equal((await run(['--id', ten], fake)).code, 0);
    assert.equal(fake.sent.length, MAX_PLANS);
    const hundred = fakeTransport(platform());
    const h = await run(['--page-size', String(MAX_PAGE_SIZE)], hundred);
    assert.equal(h.code, 0, h.err);
    assert.deepEqual(sentTo(hundred, LIST_PATH).map((q) => JSON.parse(q.body).page_size), [MAX_PAGE_SIZE, MAX_PAGE_SIZE]);
    assert.equal(MAX_PAGE_SIZE, 100);
});

test('an identity expectation is checked first: another login is exit 79 and neither the listing, list-optional nor a detail is sent', async () => {
    const seen = [];
    const pf = platform();
    const fake = fakeTransport((req) => {
        seen.push(pathOf(req));
        if (pathOf(req) === '/ad/api/v1/account/user/info') {
            return { status_code: 0, message: 'success', data: { shopInfo: { shopId: '7770000000000000002' }, accountInfo: { advId: CONTEXT.aavid }, userInfo: { userId: '1' } } };
        }
        return pf(req);
    });
    const r = await run(['--expect-shop-id', '7770000000000000001'], fake);
    assert.equal(r.code, 79, r.err);
    assert.deepEqual(seen, ['/ad/api/v1/account/user/info']);
    assertClosed(fake);
});

test('--help: what is read and from where, the evidence grades, missing is SCHEMA_MISMATCH, an unread list-optional, no HTTP form, the page\'s words about excluded products', async () => {
    const r = await runWith(['qianchuan', 'shop-plan-excluded', '--help'], null, COMMANDS);
    assert.equal(r.code, 0);
    assert.match(r.out, /^dy qianchuan shop-plan-excluded — the products excluded from the shop's 全店托管 plans \(排除商品\), as the plan pages read them \(read only\)\n/);
    assert.match(r.out, /全店托管 view of the plan table/);
    assert.match(r.out, /grade A/);
    assert.match(r.out, /Every page of rows\nis followed by list-optional, as the page does \(grade A\): the plan table rebuilds its rows from that answer/);
    assert.match(r.out, /grade B, the page's code; the key has NEVER been seen on the wire/);
    assert.match(r.out, /nor in its list-required or list-optional row, nor in get-config-v2/);
    assert.match(r.out, /missing or null in all of them is SCHEMA_MISMATCH, never "nothing excluded"/);
    assert.match(r.out, /leaves that row unread: the plan names it in unread and the result is not complete/);
    assert.match(r.out, /excludedUnion is the sets of all the plans read together, given only when the result is complete; a shop with no 全店托管\nplan in either view \(a complete listing\) reads no detail and gets \[\]/);
    assert.match(r.out, /More than 10 plans: the rest are named in\nunreadPlans/);
    assert.match(r.out, /With --id, only the details are read and excludedUnion covers only the plans\nnamed/);
    assert.match(r.out, /http is refused/);
    assert.match(r.out, /the plan detail \(ad-detail-plus\) and list-optional\n\s+answered an empty 200/);
    assert.match(r.out, /已排除的商品不会自动加入/);
    assert.match(r.out, /--expect-shop-id/);
    assert.match(r.out, /Not sampled on the platform/);
});
