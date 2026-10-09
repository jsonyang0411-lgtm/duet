import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as targetingList from '../src/commands/buyin/plan-targeting-list.mjs';
import * as steppedList from '../src/commands/buyin/plan-stepped-list.mjs';
import * as auditList from '../src/commands/buyin/sample-audit-list.mjs';
import { answered, balanced, orderId, planId, productId, run } from './buyin-coop-harness.mjs';
import { STEPPED, TARGETING, group, listAnswer, steppedFake, steppedPlan, targetingFake, targetingPlan } from './buyin-coop-plan-fake.mjs';
import { ADDRESS, LIST_PATH, NICK, PHONE, order, orderFake } from './buyin-coop-sample-audit-fake.mjs';
import { fakeFetch, run as httpRun, sessionAt } from './http-helpers.mjs';

// The three "find the ids" reads of the by-coop loop: plan-targeting-list, plan-stepped-list and sample-audit-list. The requests are the pages' own (the wave-2 reads copy them from captures, the
// answers of those captures EMPTY); the rows are read the way the writes read them (the page's code: no non-empty list was ever captured). The fakes answer only those shapes; every id, name and
// number is made up, and every creator / receiver part a real row may carry is made-up text here so that a test can prove none of it reaches a result.

const listTargeting = (argv, p) => run('plan-targeting-list', targetingList, argv, p);
const listStepped = (argv, p) => run('plan-stepped-list', steppedList, argv, p);
const listOrders = (argv, p) => run('sample-audit-list', auditList, argv, p);

const CREATOR_TEXT = '测试达人名字';
/** A targeting plan whose every code field has its OWN number, so a projection that reads the wrong field is caught. */
const distinctTargeting = (n) => targetingPlan(n, {
    plan_status: 2, plan_sub_status: 11, close_left_time: '', promotion_status: 12, plan_source: 13, migrate_status: 14, plan_from: 15, cos_ratio: 22, new_cos_ratio: 23,
    start_time: '2026/10/01 00:00:00', end_time: '2026/12/31 23:59:59', apply_type: 16, restricted_type: 17, author_level: 18, audit_type: 19, daren_cnt: 99, creator_name: CREATOR_TEXT,
});
const distinctStepped = (n) => steppedPlan(n, {
    plan_status: 1, promotion_status: 12, plan_source: 13, migrate_status: 14, plan_from: 15, cos_ratio: [21, 24], award_bar: [5, 26], start_time: 1790000000123, end_time: 1800000000456,
    apply_type: 16, restricted_type: 17, author_level: 18, audit_type: 19, daren_cnt: 99, creator_name: CREATOR_TEXT,
});

test('the fixtures tell their fields apart: every code of the distinct plans is its own number', () => {
    for (const row of [distinctTargeting(1), distinctStepped(1)]) {
        const codes = ['plan_status', 'promotion_status', 'plan_source', 'migrate_status', 'plan_from', 'apply_type', 'restricted_type', 'author_level', 'audit_type'].map((k) => row[k]);
        assert.equal(new Set(codes).size, codes.length);
    }
});

// ------------------------------------------------------------------------------------------------------------------ plan-targeting-list

test('targeting list: the page\'s own default request, one row per plan with the ids and states the writes take, every field from its own column, no creator', async () => {
    const p = targetingFake({ groups: [group(1, [distinctTargeting(1)]), group(2, [targetingPlan(2, { plan_sub_status: 1, close_left_time: '3小时5分' }), targetingPlan(3)])] });
    const r = await listTargeting([], p);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(p.log, ['GET /api/plan/targeting/getOrienPlanList']);
    assert.deepEqual(Object.entries(p.reads[0]), [
        ['product_info', ''], ['uid', ''], ['expire_time', '3'], ['plan_status', '0'], ['apply_type', '0'], ['product_id', ''], ['cos_ratio_bottom', '0'], ['cos_ratio_top', '100'], ['page', '1'], ['page_size', '10'], ['product_ids', ''],
    ]);
    const res = r.json();
    assert.deepEqual(res.rows[0], {
        planId: planId(1), productId: productId(1), promotionId: null, state: 'stopped', planStatus: 2, planSubStatus: 11, closeLeftTime: null, promotionStatus: 12, planSource: 13, migrateStatus: 14, planFrom: 15,
        cosRatio: 22, newCosRatio: 23, startTime: '2026/10/01 00:00:00', endTime: '2026/12/31 23:59:59', applyType: 16, restrictedType: 17, authorLevel: 18, auditType: 19,
    });
    assert.deepEqual(res.rows.slice(1).map((x) => [x.planId, x.state, x.closeLeftTime]), [[planId(2), 'stopping', '3小时5分'], [planId(3), 'delivering', null]]);
    assert.deepEqual([res.total, res.returned, res.complete, res.pages, res.expansions], [2, 3, true, 1, 0], 'total counts PRODUCTS (the page pages by product), returned counts plans');
    assert.doesNotMatch(r.out, new RegExp(`${CREATOR_TEXT}|daren_cnt|测试商品`), 'nothing but the plan fields is read into a row');
    assert.ok(balanced(r));
});

test('targeting list: a product that hides plans behind "load more" is asked for again with product_ids, up to --max-expand; what stays hidden says the list is not complete', async () => {
    const many = [targetingPlan(1), targetingPlan(2), targetingPlan(3), targetingPlan(4), targetingPlan(5)];
    const two = [targetingPlan(6), targetingPlan(7), targetingPlan(8), targetingPlan(9)];
    const p = targetingFake({ groups: [group(1, many), group(2, two)] });
    const all = await listTargeting([], p);
    assert.equal(all.code, 0, all.err);
    assert.equal(all.json().returned, 9);
    assert.deepEqual([all.json().complete, all.json().expansions], [true, 2]);
    assert.deepEqual(p.reads.slice(1).map((q) => q.product_ids).sort(), [productId(1), productId(2)].sort());
    const capped = targetingFake({ groups: [group(1, many), group(2, two)] });
    const c = await listTargeting(['--max-expand', '1'], capped);
    assert.equal(c.code, 0, c.err);
    assert.equal(c.json().complete, false);
    assert.deepEqual(c.json().productsStillHidingPlans, [productId(2)], 'the first product was opened, the second stays hidden');
    assert.equal(c.json().returned, 5 + 3, 'all five plans of the opened product and the three shown of the other');
    assert.equal(c.json().expansions, 1);
    assert.ok(balanced(all) && balanced(c));
});

test('targeting list: the platform\'s empty answer (the list null next to a total of 0) is an empty result that still passed the shape check', async () => {
    const r = await listTargeting([], targetingFake({ groups: [] }));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual([r.json().rows, r.json().total, r.json().returned, r.json().complete], [[], 0, 0, true]);
    assert.ok(balanced(r));
});

const brokenBlock = (kind, groups, mutate) => (payload, url) => {
    if (url.pathname !== kind.path) return undefined;
    const a = { st: 0, code: 0, msg: 'success', data: { [kind.groupsKey]: structuredClone(groups), total: groups.length }, total: groups.length, current: 1 };
    mutate(a);
    return answered(payload, a);
};

test('targeting list: an answer that changed shape is SCHEMA_MISMATCH, never an empty list and never rows', async () => {
    const groupsOf = () => [{ ...group(1, []), plans: undefined, orien_plan_list: [targetingPlan(1)], last_cnt: 0 }, { ...group(2, []), plans: undefined, orien_plan_list: [targetingPlan(2)], last_cnt: 0 }].map(({ plans, ...rest }) => rest);
    const broken = [
        ['data missing', (a) => { delete a.data; }], ['data a list', (a) => { a.data = []; }], ['the groups missing', (a) => { delete a.data.product_orien_list; }], ['the groups an object', (a) => { a.data.product_orien_list = {}; }],
        ['the groups null next to a total', (a) => { a.data.product_orien_list = null; }], ['total missing', (a) => { delete a.data.total; }], ['total a word', (a) => { a.data.total = 'x'; }], ['total below the groups', (a) => { a.data.total = 1; }],
        ['a group\'s plans missing', (a) => { delete a.data.product_orien_list[0].orien_plan_list; }], ['a group\'s plans an object', (a) => { a.data.product_orien_list[0].orien_plan_list = {}; }],
        ['a plan null', (a) => { a.data.product_orien_list[0].orien_plan_list[0] = null; }], ['a plan empty', (a) => { a.data.product_orien_list[0].orien_plan_list[0] = {}; }],
        ['plan_id missing', (a) => { delete a.data.product_orien_list[0].orien_plan_list[0].plan_id; }], ['plan_id above 2^53', (a) => { a.data.product_orien_list[0].orien_plan_list[0].plan_id = 9007199254740993; }],
        ['plan_id an object', (a) => { a.data.product_orien_list[0].orien_plan_list[0].plan_id = {}; }], ['plan_status missing', (a) => { delete a.data.product_orien_list[0].orien_plan_list[0].plan_status; }],
        ['plan_status a word', (a) => { a.data.product_orien_list[0].orien_plan_list[0].plan_status = 'constructor'; }], ['cos_ratio a word', (a) => { a.data.product_orien_list[0].orien_plan_list[0].cos_ratio = 'high'; }],
        ['apply_type fractional', (a) => { a.data.product_orien_list[0].orien_plan_list[0].apply_type = 1.5; }], ['the same plan twice', (a) => { a.data.product_orien_list[1].orien_plan_list[0].plan_id = a.data.product_orien_list[0].orien_plan_list[0].plan_id; }],
        ['last_cnt a word', (a) => { a.data.product_orien_list[0].last_cnt = 'many'; }],
    ];
    for (const [label, mutate] of broken) {
        const p = targetingFake({ groups: [], override: brokenBlock(TARGETING, groupsOf(), mutate) });
        const r = await listTargeting([], p);
        assert.equal(r.code, 1, label);
        assert.match(r.err, /SCHEMA_MISMATCH/, label);
        assert.equal(r.out, '', `${label}: nothing is printed for an answer that cannot be trusted`);
        assert.ok(balanced(r), label);
    }
});

test('targeting list: the platform\'s own error passes through with its code and words; a login answer is 77; a wall is 76; every transport is closed', async () => {
    const mk = (reply) => targetingFake({ groups: [], override: (payload, url) => (url.pathname === TARGETING.path ? reply(payload) : undefined) });
    const refuse = await listTargeting([], mk((payload) => answered(payload, { st: 2001, code: 2001, msg: '无权限访问定向计划', data: null })));
    assert.equal(refuse.code, 1);
    assert.match(refuse.err, /2001/);
    assert.match(refuse.err, /无权限访问定向计划/);
    const login = await listTargeting([], mk((payload) => answered(payload, { st: 10008, code: 10008, msg: '登录信息已失效，请重新登录', data: {} })));
    assert.equal(login.code, 77);
    const wall = await listTargeting([], mk((payload) => answered(payload, {}, { status: 429 })));
    assert.equal(wall.code, 76);
    for (const r of [refuse, login, wall]) assert.ok(balanced(r));
});

test('targeting list: 25 products are three requests of ten (10, 10, 5); --max-pages and --limit end the read and say it is not complete', async () => {
    const groups = Array.from({ length: 25 }, (_, i) => group(i + 1, [targetingPlan(i + 1)]));
    const p = targetingFake({ groups });
    const all = await listTargeting([], p);
    assert.equal(all.code, 0, all.err);
    assert.deepEqual(p.reads.map((q) => q.page), ['1', '2', '3']);
    assert.deepEqual([all.json().returned, all.json().total, all.json().complete, all.json().pages], [25, 25, true, 3]);
    const capped = await listTargeting(['--max-pages', '2'], targetingFake({ groups }));
    assert.deepEqual([capped.json().returned, capped.json().complete, capped.json().pages], [20, false, 2]);
    const limited = await listTargeting(['--limit', '12'], targetingFake({ groups }));
    assert.deepEqual([limited.json().returned, limited.json().complete], [12, false]);
    assert.deepEqual(limited.json().rows.map((x) => x.planId), groups.slice(0, 12).map((g) => g.plans[0].plan_id));
    for (const r of [all, capped, limited]) assert.ok(balanced(r));
});

test('targeting list: the default stays conservative — ten pages of ten products, then it says the list is not complete; --max-pages raises it', async () => {
    const groups = Array.from({ length: 105 }, (_, i) => group(i + 1, [targetingPlan(i + 1)]));
    const p = targetingFake({ groups });
    const r = await listTargeting([], p);
    assert.equal(r.code, 0, r.err);
    assert.equal(p.reads.length, 10);
    assert.deepEqual([r.json().pages, r.json().returned, r.json().total, r.json().complete], [10, 100, 105, false]);
    const more = targetingFake({ groups });
    const all = await listTargeting(['--max-pages', '11'], more);
    assert.deepEqual([all.json().pages, all.json().returned, all.json().complete], [11, 105, true]);
    assert.ok(balanced(r) && balanced(all));
});

test('targeting list: a platform that ignores the page number (the same first group again) is SCHEMA_MISMATCH', async () => {
    const groups = Array.from({ length: 25 }, (_, i) => group(i + 1, [targetingPlan(i + 1)]));
    const p = targetingFake({ groups, override: (payload, url) => (url.pathname === TARGETING.path ? listAnswer({ ...payload, url: payload.url.replace(/page=\d+/, 'page=1') }, groups, TARGETING) : undefined) });
    const r = await listTargeting([], p);
    assert.equal(r.code, 1);
    assert.match(r.err, /SCHEMA_MISMATCH/);
    assert.ok(balanced(r));
});

test('targeting list: usage errors come before any transport is made and nothing is sent', async () => {
    for (const argv of [['--limit', '0'], ['--limit', 'x'], ['--limit', '-1'], ['--max-pages', '0'], ['--max-pages', 'x'], ['--max-expand', '0'], ['--max-expand', '1.5'], ['--page-size', '5'], ['--raw'], ['--bogus'], ['--transport', 'nope'], ['--id', planId(1)]]) {
        const p = targetingFake({ groups: [group(1, [targetingPlan(1)])] });
        const r = await listTargeting(argv, p);
        assert.equal(r.code, 2, argv.join(' '));
        assert.equal(r.made, 0, argv.join(' '));
        assert.deepEqual(p.log, [], argv.join(' '));
    }
});

// ------------------------------------------------------------------------------------------------------------------ plan-stepped-list

test('stepped list: the page\'s own default request, a pair for the commission and for the threshold, no "stopping" word, no newCosRatio, no creator', async () => {
    const p = steppedFake({ groups: [group(1, [distinctStepped(1)]), group(2, [steppedPlan(2, { plan_status: 2 })])] });
    const r = await listStepped([], p);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(p.log, ['GET /api/plan/stepped/getSteppedPlanList']);
    assert.ok(Object.keys(p.reads[0]).includes('page') && Object.keys(p.reads[0]).includes('page_size'));
    const res = r.json();
    assert.deepEqual(res.rows[0], {
        planId: planId(1), productId: productId(1), promotionId: promotionIdOf(1), state: 'delivering', planStatus: 1, planSubStatus: null, closeLeftTime: null, promotionStatus: 12, planSource: 13, migrateStatus: 14,
        planFrom: 15, cosRatio: [21, 24], awardBar: [5, 26], startTime: '1790000000123', endTime: '1800000000456', applyType: 16, restrictedType: 17, authorLevel: 18, auditType: 19,
    });
    assert.equal(res.rows[1].state, 'stopped');
    assert.equal(Object.hasOwn(res.rows[0], 'newCosRatio'), false);
    assert.deepEqual([res.total, res.returned, res.complete], [2, 2, true]);
    assert.doesNotMatch(r.out, new RegExp(`${CREATOR_TEXT}|daren_cnt`));
    assert.ok(balanced(r));
});

test('stepped list: an empty answer is empty and complete; a changed shape is SCHEMA_MISMATCH (a commission that is not a list of numbers, a plan without an id); the usage errors are the same', async () => {
    const empty = await listStepped([], steppedFake({ groups: [] }));
    assert.deepEqual([empty.json().rows, empty.json().complete], [[], true]);
    const groupsOf = () => [{ product_id: productId(1), last_cnt: 0, stepped_plan_list: [steppedPlan(1)] }];
    for (const [label, mutate] of [
        ['cos_ratio a number', (a) => { a.data.product_stepped_list[0].stepped_plan_list[0].cos_ratio = 12; }], ['cos_ratio with a word', (a) => { a.data.product_stepped_list[0].stepped_plan_list[0].cos_ratio = [1, 'x']; }],
        ['award_bar an object', (a) => { a.data.product_stepped_list[0].stepped_plan_list[0].award_bar = { a: 1 }; }], ['plan_id missing', (a) => { delete a.data.product_stepped_list[0].stepped_plan_list[0].plan_id; }],
        ['the list of plans missing', (a) => { delete a.data.product_stepped_list[0].stepped_plan_list; }],
    ]) {
        const r = await listStepped([], steppedFake({ groups: [], override: brokenBlock(STEPPED, groupsOf(), mutate) }));
        assert.equal(r.code, 1, label);
        assert.match(r.err, /SCHEMA_MISMATCH/, label);
        assert.equal(r.out, '', label);
        assert.ok(balanced(r), label);
    }
    for (const argv of [['--limit', '0'], ['--max-pages', 'x'], ['--max-expand', '0'], ['--raw'], ['--page-size', '5']]) {
        const p = steppedFake({ groups: [group(1, [steppedPlan(1)])] });
        const u = await listStepped(argv, p);
        assert.equal(u.code, 2, argv.join(' '));
        assert.equal(u.made, 0, argv.join(' '));
        assert.deepEqual(p.log, [], argv.join(' '));
    }
    assert.ok(balanced(empty));
});

const promotionIdOf = (n) => String(BigInt(2) * 1000000000000000000n + BigInt(n));

// ------------------------------------------------------------------------------------------------------------------ sample-audit-list

// Four orders that tell their fields apart: pending audit (auditable), shipped, pending audit but a 视频商家订单 (free_reason 1: not auditable), and a status the table does not name.
const orders = () => [
    order(1, { free_reason: 7 }, { order_type: 3, biz_type: 1, jsls_expected_receipt_time: 1790111111 }),
    order(2, { free_reason: 6 }, { status_info: { status: 3 }, order_type: 1, biz_type: 2, jsls_expected_receipt_time: 1790222222 }),
    order(3, { free_reason: 1 }, { order_type: 2, biz_type: 3, jsls_expected_receipt_time: 1790333333 }),
    order(4, { free_reason: 8 }, { status_info: { status: 99 }, order_type: 0, biz_type: 4, jsls_expected_receipt_time: 1790444444 }),
];

test('audit list: the page\'s captured request (page 1 of 10, all statuses, order_type 3), one row per order with the ids and states the audit commands take, and nothing of the creator or the receiver', async () => {
    const p = orderFake({ orders: orders() });
    const r = await listOrders([], p);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(p.log, [`GET ${LIST_PATH}`]);
    assert.deepEqual(Object.entries(p.reads[0]), [['page', '1'], ['pageSize', '10'], ['user_level', '-1'], ['status', '0'], ['order_type', '3']]);
    const res = r.json();
    assert.deepEqual(res.rows, [
        { orderId: orderId(1), status: 1, state: 'pending-audit', orderType: 3, bizType: 1, freeReason: 7, expectedReceipt: 1790111111, auditable: true },
        { orderId: orderId(2), status: 3, state: 'shipped', orderType: 1, bizType: 2, freeReason: 6, expectedReceipt: 1790222222, auditable: false },
        { orderId: orderId(3), status: 1, state: 'pending-audit', orderType: 2, bizType: 3, freeReason: 1, expectedReceipt: 1790333333, auditable: false },
        { orderId: orderId(4), status: 99, state: 'status-99', orderType: 0, bizType: 4, freeReason: 8, expectedReceipt: 1790444444, auditable: false },
    ]);
    assert.deepEqual([res.total, res.returned, res.complete, res.pages], [4, 4, true, 1]);
    assert.deepEqual(res.scope, { orderType: 3, status: 0, userLevel: -1 });
    assert.doesNotMatch(r.out + r.err, new RegExp(`${NICK}|${PHONE}|${ADDRESS}|测试昵称|测试商品`));
    assert.ok(balanced(r));
});

test('audit list: an empty answer is an empty result; an answer that changed shape is SCHEMA_MISMATCH and prints nothing', async () => {
    const empty = await listOrders([], orderFake({ orders: [] }));
    assert.equal(empty.code, 0, empty.err);
    assert.deepEqual([empty.json().rows, empty.json().total, empty.json().complete], [[], 0, true]);
    const two = () => [order(1), order(2)];
    const answer = (mutate) => (payload, url) => {
        if (url.pathname !== LIST_PATH) return undefined;
        const a = { st: 0, code: 0, msg: 'success', data: { orders: structuredClone(two()), total: 2 } };
        mutate(a);
        return answered(payload, a);
    };
    const broken = [
        ['data missing', (a) => { delete a.data; }], ['orders missing', (a) => { delete a.data.orders; }], ['orders null', (a) => { a.data.orders = null; }], ['orders an object', (a) => { a.data.orders = {}; }],
        ['total missing', (a) => { delete a.data.total; }], ['total a word', (a) => { a.data.total = 'two'; }], ['total below the rows', (a) => { a.data.total = 1; }],
        ['a row null', (a) => { a.data.orders[1] = null; }], ['a row a text', (a) => { a.data.orders[1] = 'x'; }], ['order_info missing', (a) => { delete a.data.orders[0].order_info; }],
        ['status_info missing', (a) => { delete a.data.orders[0].order_info.status_info; }], ['status a word', (a) => { a.data.orders[0].order_info.status_info.status = 'constructor'; }],
        ['status missing', (a) => { delete a.data.orders[0].order_info.status_info.status; }], ['order_id missing', (a) => { delete a.data.orders[0].order_info.order_id; }],
        ['order_id above 2^53', (a) => { a.data.orders[0].order_info.order_id = 9007199254740993; }], ['order_type a word', (a) => { a.data.orders[0].order_info.order_type = 'free'; }],
        ['free_reason an object', (a) => { a.data.orders[0].free_reason = {}; }],
    ];
    for (const [label, mutate] of broken) {
        const r = await listOrders([], orderFake({ orders: [], override: answer(mutate) }));
        assert.equal(r.code, 1, label);
        assert.match(r.err, /SCHEMA_MISMATCH/, label);
        assert.equal(r.out, '', label);
        assert.ok(balanced(r), label);
    }
    assert.ok(balanced(empty));
});

test('audit list: the platform\'s own error passes through; a login answer is 77; a wall is 76', async () => {
    const mk = (reply) => orderFake({ orders: [], override: (payload, url) => (url.pathname === LIST_PATH ? reply(payload) : undefined) });
    const refuse = await listOrders([], mk((payload) => answered(payload, { st: 2001, code: 2001, msg: '无权限访问样品管理', data: null })));
    assert.equal(refuse.code, 1);
    assert.match(refuse.err, /2001/);
    assert.match(refuse.err, /无权限访问样品管理/);
    assert.equal((await listOrders([], mk((payload) => answered(payload, { st: 10008, code: 10008, msg: '登录信息已失效，请重新登录', data: {} })))).code, 77);
    assert.equal((await listOrders([], mk((payload) => answered(payload, {}, { status: 429 })))).code, 76);
    assert.ok(balanced(refuse));
});

test('audit list: 25 orders are three requests of ten; --max-pages and --limit end the read and say it is not complete; an order that comes on two pages makes it incomplete', async () => {
    const many = Array.from({ length: 25 }, (_, i) => order(i + 1));
    const paged = (rows, tweak = (x) => x) => orderFake({
        orders: [], override: (payload, url) => {
            if (url.pathname !== LIST_PATH) return undefined;
            const page = Number(url.searchParams.get('page'));
            return answered(payload, { st: 0, code: 0, msg: 'success', data: { orders: structuredClone(tweak(rows.slice((page - 1) * 10, page * 10), page)), total: rows.length } });
        },
    });
    const p = paged(many);
    const all = await listOrders(['--max-pages', '5'], p);
    assert.equal(all.code, 0, all.err);
    assert.deepEqual([all.json().returned, all.json().total, all.json().complete, all.json().pages], [25, 25, true, 3]);
    const capped = await listOrders(['--max-pages', '2'], paged(many));
    assert.deepEqual([capped.json().returned, capped.json().complete], [20, false]);
    const limited = await listOrders(['--limit', '12'], paged(many));
    assert.deepEqual([limited.json().returned, limited.json().complete], [12, false]);
    const twice = await listOrders(['--max-pages', '5'], paged(many, (rows, page) => (page === 2 ? rows.map((row, i) => (i === 5 ? many[2] : row)) : rows)));
    assert.equal(twice.code, 0, twice.err);
    assert.equal(twice.json().complete, false);
    assert.deepEqual(twice.json().duplicateIds, [orderId(3)]);
    for (const r of [all, capped, limited, twice]) assert.ok(balanced(r));
});

test('audit list: the default stays conservative — five pages of ten orders, then it says the list is not complete', async () => {
    const many = Array.from({ length: 60 }, (_, i) => order(i + 1));
    const p = orderFake({
        orders: [], override: (payload, url) => {
            if (url.pathname !== LIST_PATH) return undefined;
            const page = Number(url.searchParams.get('page'));
            return answered(payload, { st: 0, code: 0, msg: 'success', data: { orders: structuredClone(many.slice((page - 1) * 10, page * 10)), total: many.length } });
        },
    });
    const r = await listOrders([], p);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual([r.json().pages, r.json().returned, r.json().total, r.json().complete], [5, 50, 60, false]);
    assert.ok(balanced(r));
});

test('audit list: usage errors come before any transport is made and nothing is sent', async () => {
    for (const argv of [['--limit', '0'], ['--limit', 'x'], ['--max-pages', '0'], ['--max-pages', 'x'], ['--page-size', '5'], ['--raw'], ['--audit-first', 'true'], ['--bogus'], ['--transport', 'nope']]) {
        const p = orderFake({ orders: orders() });
        const r = await listOrders(argv, p);
        assert.equal(r.code, 2, argv.join(' '));
        assert.equal(r.made, 0, argv.join(' '));
        assert.deepEqual(p.log, [], argv.join(' '));
    }
});

// ------------------------------------------------------------------------------------------------------------------ over HTTP and help

test('over HTTP: each list makes the same request through fetch, and a 200 with an empty body is SCHEMA_MISMATCH with exactly ONE request (no retry)', async () => {
    const cases = [
        ['plan-targeting-list', targetingList, { st: 0, code: 0, msg: 'success', data: { product_orien_list: null, total: 0 }, total: 0, current: 1 }, '/api/plan/targeting/getOrienPlanList'],
        ['plan-stepped-list', steppedList, { st: 0, code: 0, msg: 'success', data: { product_stepped_list: null, total: 0 }, total: 0, current: 1 }, '/api/plan/stepped/getSteppedPlanList'],
        ['sample-audit-list', auditList, { st: 0, code: 0, msg: 'success', data: { orders: [order(1)], total: 1 } }, '/apply_sample_pc_api/order/list'],
    ];
    for (const [name, module, body, pathname] of cases) {
        const ok = fakeFetch(() => body);
        const r = await httpRun(['buyin', name, '--transport', 'http', '--session-file', sessionAt(['buyin'])], { fetch: ok, extra: { commands: { buyin: { [name]: module } } } });
        assert.equal(r.code, 0, `${name}: ${r.err}`);
        assert.equal(ok.calls.length, 1, name);
        assert.equal(ok.calls[0].method, 'GET', name);
        assert.equal(new URL(ok.calls[0].url).pathname, pathname, name);
        const empty = fakeFetch(() => new Response('', { status: 200, headers: { 'content-type': 'application/json' } }));
        const e = await httpRun(['buyin', name, '--transport', 'http', '--session-file', sessionAt(['buyin'])], { fetch: empty, extra: { commands: { buyin: { [name]: module } } } });
        assert.equal(e.code, 1, name);
        assert.match(e.err, /SCHEMA_MISMATCH/, name);
        assert.equal(empty.calls.length, 1, name);
    }
});

test('--help says what the rows are, what is not read, and what is not verified (no non-empty list was ever captured)', () => {
    for (const [name, m, writes] of [['plan-targeting-list', targetingList, 'plan-targeting-'], ['plan-stepped-list', steppedList, 'plan-stepped-'], ['sample-audit-list', auditList, 'sample-audit-']]) {
        assert.match(m.help, new RegExp(`^dy buyin ${name} — .*\\(read only\\)`), name);
        assert.match(m.help, new RegExp(writes), name);
        assert.match(m.help, /no non-empty list was ever captured/, name);
        assert.match(m.help, /EVERY field of a row/, name);
        assert.match(m.help, /(creator|receiver)/, name);
        assert.doesNotMatch(m.help, /--raw\s+return/, `${name}: there is no --raw here (the wave-2 read has it)`);
    }
});
