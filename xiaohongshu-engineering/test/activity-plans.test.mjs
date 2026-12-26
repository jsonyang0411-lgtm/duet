// 营销活动's 我的待办 / 推荐报名 (activity-todos) and 大促长周期报名 (long-term-signup) against a simulated platform that copies what the
// real one does — including the trap: an UNKNOWN plan is answered ok with no data by the detail and ok with an EMPTY list by pool-item
// (docs/VALIDATION.md §二十三). What is asserted is what the commands send (method, path, body, signing headers) and what they return
// or refuse.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HttpTransport } from '../src/http.mjs';
import { normalizeSession } from '../src/session.mjs';
import { decodeXsCommon } from '../src/sign.mjs';
import { PLAN_PATHS, PLAN_UNITS, assertPlanId, planDetailBody, planFromAnswer, planItemRow, planPoolBody, planRow, protocolCheckBody, protocolRow, recommendedRows, todoBody, todoRows } from '../src/ark/activity-plans.mjs';
import * as activityTodos from '../src/commands/activity-todos.mjs';
import * as longTermSignup from '../src/commands/long-term-signup.mjs';

const session = normalizeSession({ cookie: 'a1=A1VALUE0123456789abc', a1: 'A1VALUE0123456789abc', b1: 'B1FINGERPRINT0123456', accessToken: 'AT-TOKEN0123456789' });
const ok = (data) => ({ code: 0, success: true, msg: '成功', data });
const PLAN = 700123;
const HTML = '<div style="font-size:12px">rules text</div>';

function harness(handler) {
    const seen = [];
    const ctx = {
        env: {},
        note: () => {},
        transportFactory: () => new HttpTransport({
            session,
            send: async (r) => {
                const u = new URL(r.url);
                const rec = { method: r.method, path: u.pathname.replace('/api/edith/', ''), body: r.body ? JSON.parse(r.body) : null, rawBody: r.body ?? null, headers: r.headers };
                seen.push(rec);
                const a = handler(rec);
                return { statusCode: a.status ?? 200, headers: {}, body: JSON.stringify(a) };
            },
        }),
    };
    return { ctx, seen };
}
const signed = (rec) => ['x-s', 'x-t', 'x-s-common', 'authorization'].filter((h) => h in rec.headers);
const x3 = (rec) => decodeXsCommon(rec.headers['x-s-common']).x3;

// ── the simulated platform ──

const plan = (over = {}) => ({
    id: PLAN, planName: 'Long-term signup', planDesc: 'd', planState: 2, requireProtocol: true, canEnroll: true, showPoolId: '1', submitPoolId: '2', itemPoolId: '3',
    protocolContent: 'https://example.invalid/rules/1', detail: HTML,
    timelineConfigs: [{ activityShowName: 'Phase 1', activityShowStartTime: '2026年08月28日', activityShowEndTime: '2026年09月20日', subActivityId: 'b0b0b0b0b0b0b0b0b0b0b001', subActivity: { startTime: 1787846400, endTime: 1789919999, extra: 'x' } }],
    ...over,
});
const item = (n) => ({ itemId: `c0ffee00c0ffee00c0ffee${String(n).padStart(2, '0')}`, image: 'u', itemStatus: 1, stock: 5, firstCategoryName: 'a', secondCategoryName: 'b', price: '129~159', itemName: `item ${n}`,
    skuList: [{ skuName: 'n', skuId: `d0d0d0d0d0d0d0d0d0d0d0${String(n).padStart(2, '0')}`, image: 'u', price: '129', stock: 2, signUp: false }] });

/** The delegate API the way the real one answers it, with switches for the ways it can misbehave. */
function planPlatform({ items = Array.from({ length: 3 }, (_, i) => item(i + 1)), planOver = {}, signed: signedFlag = false, replyId, poolTotal, dropItemsList = false, detailError = false } = {}) {
    return (rec) => {
        const id = rec.body?.planId;
        const known = id === PLAN;
        if (rec.path === 'campaign/delegate/info/detail') {
            if (detailError) return { code: -1, success: false, msg: '系统繁忙', data: null };
            return ok(known ? plan({ ...planOver, ...(replyId !== undefined ? { id: replyId } : {}) }) : null);     // unknown: ok, no data
        }
        if (rec.path === 'campaign/delegate/protocal/sign/check') return known ? ok({ signed: signedFlag, content: 'https://example.invalid/rules/1' }) : { code: -1, success: false, msg: '未查询到当前计划', data: null };
        if (rec.path === 'campaign/delegate/plan/pool-item') {
            if (!known) return ok({ total: 0, items: [] });                                    // unknown: ok, EMPTY
            const size = rec.body.perPage;
            const start = (rec.body.page - 1) * size;
            const data = { total: poolTotal ?? items.length, items: items.slice(start, start + size) };
            if (dropItemsList) delete data.items;
            return ok(data);
        }
        throw new Error(`unexpected request ${rec.method} ${rec.path}`);
    };
}

// ════════ pure ════════

test('the bodies are what the pages sent, in the pages\' key order; the plan id is digits only', () => {
    assert.deepEqual(todoBody(), {});
    assert.equal(JSON.stringify(planDetailBody(PLAN)), '{"planId":700123,"needProtocol":true}');
    assert.equal(JSON.stringify(protocolCheckBody(PLAN)), '{"planId":700123}');
    assert.equal(JSON.stringify(planPoolBody({ planId: PLAN, page: 2, perPage: 20 })), '{"planId":700123,"page":2,"perPage":20,"sceneType":1}');
    assert.equal(assertPlanId('700123'), 700123);
    assert.equal(assertPlanId(' 7 '), 7);
    for (const bad of [undefined, '', 'abc', '0', '-1', '1.5', '../x', '1,2', '1234567890123456', 'a1']) assert.throws(() => assertPlanId(bad), (e) => e.code === 'USAGE', String(bad));
    assert.deepEqual(Object.values(PLAN_PATHS).sort(), [
        'edith:/campaign/delegate/info/detail', 'edith:/campaign/delegate/plan/pool-item', 'edith:/campaign/delegate/protocal/sign/check',
        'edith:/campaign/recommend/activitylist/arkmain', 'edith:/campaign/seller/todolist']);
});

test('todo and recommended rows: a list is required, fields are whitelisted, unknown fields are dropped', () => {
    const todo = { activity_id: 'A', activity_name: 'n', pending_enroll_count: 2, enroll_end_time: 1787846400000, sub_activity_ids: 'S1', title: 't', desc: 'd', internal: 'x' };
    assert.deepEqual(todoRows({ response: { success: true }, data: [todo] }), [{ activity_id: 'A', activity_name: 'n', pending_enroll_count: 2, enroll_end_time: 1787846400000, sub_activity_ids: 'S1', title: 't', desc: 'd' }]);
    assert.deepEqual(recommendedRows({ activities: [{ delegate_plan_id: 0, title: 't', desc: '', benefit: 'b', link: 'l', x: 1 }] }), [{ delegate_plan_id: 0, title: 't', desc: '', benefit: 'b', link: 'l' }]);
    for (const bad of [null, undefined, {}, { data: null }, { data: {} }, { data: 'x' }]) assert.throws(() => todoRows(bad), (e) => e.code === 'SCHEMA_MISMATCH', JSON.stringify(bad));
    for (const bad of [null, {}, { activities: null }, { activities: {} }]) assert.throws(() => recommendedRows(bad), (e) => e.code === 'SCHEMA_MISMATCH', JSON.stringify(bad));
    assert.deepEqual(todoRows({ data: [] }), [], 'a present empty list is an empty list');
});

test('planFromAnswer: only an explicit data: null is "no such plan"; a body with no data field, or data of another shape, is a changed answer', () => {
    assert.equal(planFromAnswer({ code: 0, success: true, msg: '成功', data: null }, PLAN), null, 'the platform\'s own way of saying it');
    assert.equal(planFromAnswer({ data: plan() }, PLAN).id, PLAN);
    for (const missing of [{}, { code: 0, success: true, msg: '成功' }, { code: 0, success: true, msg: '成功', data: undefined }, { code: 0, success: true, msg: '成功', plan: plan() }]) {
        assert.throws(() => planFromAnswer(missing, PLAN), (e) => e.code === 'SCHEMA_MISMATCH' && /no "data" field/.test(e.message) && /explicit data: null/.test(e.message), JSON.stringify(missing));
    }
    for (const bad of ['x', 5, true, [], [plan()], '']) assert.throws(() => planFromAnswer({ data: bad }, PLAN), (e) => e.code === 'SCHEMA_MISMATCH', JSON.stringify(bad));
    for (const notABody of [null, undefined, 'x', 5, []]) assert.throws(() => planFromAnswer(notABody, PLAN), (e) => e.code === 'SCHEMA_MISMATCH', String(notABody));
    assert.throws(() => planFromAnswer({ data: plan({ id: 5 }) }, PLAN), (e) => e.code === 'SCHEMA_MISMATCH' && /not the plan asked for/.test(e.message));
    assert.throws(() => planFromAnswer({ data: plan({ id: undefined }) }, PLAN), (e) => e.code === 'SCHEMA_MISMATCH');
    assert.throws(() => planFromAnswer({ data: {} }, PLAN), (e) => e.code === 'SCHEMA_MISMATCH', 'an object with no id is not the plan');
    const row = planRow(planFromAnswer({ data: plan() }, PLAN));
    assert.equal(JSON.stringify(row).includes('rules text'), false, 'the HTML rules are left out');
    assert.deepEqual(row.timelineConfigs, [{ activityShowName: 'Phase 1', activityShowStartTime: '2026年08月28日', activityShowEndTime: '2026年09月20日', subActivityId: 'b0b0b0b0b0b0b0b0b0b0b001', subActivity: { startTime: 1787846400, endTime: 1789919999 } }]);
    assert.deepEqual(planRow({ id: 1 }).timelineConfigs, [], 'no timeline: an empty one');
});

test('protocolRow needs a boolean "signed"; item rows keep their SKUs and drop the images', () => {
    assert.deepEqual(protocolRow({ signed: false, content: 'https://x' }), { signed: false, url: 'https://x' });
    assert.deepEqual(protocolRow({ signed: true }), { signed: true, url: null });
    for (const bad of [null, {}, { signed: 'no' }, { signed: null }, { content: 'x' }]) assert.throws(() => protocolRow(bad), (e) => e.code === 'SCHEMA_MISMATCH', JSON.stringify(bad));
    const r = planItemRow(item(1));
    assert.equal(JSON.stringify(r).includes('"image"'), false);
    assert.deepEqual(Object.keys(r), ['itemId', 'itemName', 'price', 'stock', 'itemStatus', 'firstCategoryName', 'secondCategoryName', 'skuList']);
    assert.deepEqual(Object.keys(r.skuList[0]), ['skuId', 'skuName', 'price', 'stock', 'signUp']);
    assert.equal(r.price, '129~159', 'prices stay the text the platform sends (元)');
    assert.equal(PLAN_UNITS.amounts, '元');
});

// ════════ activity-todos ════════

const todoPlatform = ({ todos = [{ activity_id: 'A1', activity_name: 'n', pending_enroll_count: 1, enroll_end_time: 1787846400000, sub_activity_ids: 'S1', title: 't', desc: 'd', extra: 1 }], recommended = [{ delegate_plan_id: PLAN, title: 't', desc: 'd', benefit: 'b', link: 'https://x/y' }] } = {}) => (rec) => {
    if (rec.path === 'campaign/seller/todolist') return ok({ response: { success: true }, data: todos });
    if (rec.path === 'campaign/recommend/activitylist/arkmain') return ok({ response: { success: true }, activities: recommended });
    throw new Error(`unexpected request ${rec.method} ${rec.path}`);
};

test('activity-todos: the page\'s two requests — the todo list with {}, the recommended list with NO body — signed as activityark', async () => {
    const h = harness(todoPlatform());
    const out = await activityTodos.run({}, h.ctx);
    assert.deepEqual(h.seen.map((r) => `${r.method} ${r.path}`), ['POST campaign/seller/todolist', 'POST campaign/recommend/activitylist/arkmain']);
    assert.deepEqual(h.seen[0].body, {});
    assert.equal(h.seen[1].rawBody, null, 'a POST that reads sends no body at all, as the page does');
    for (const r of h.seen) { assert.deepEqual(signed(r).sort(), ['authorization', 'x-s', 'x-s-common', 'x-t']); assert.equal(x3(r), 'activityark'); }
    assert.deepEqual(out.result.todos, [{ activity_id: 'A1', activity_name: 'n', pending_enroll_count: 1, enroll_end_time: 1787846400000, sub_activity_ids: 'S1', title: 't', desc: 'd' }]);
    assert.equal(out.result.recommended[0].delegate_plan_id, PLAN);
    assert.equal(out.result.units.enroll_end_time, 'unix milliseconds');
});

test('activity-todos --only sends one request; a bad --only sends none', async () => {
    const a = harness(todoPlatform());
    const t = await activityTodos.run({ only: 'todo' }, a.ctx);
    assert.deepEqual(a.seen.map((r) => r.path), ['campaign/seller/todolist']);
    assert.equal('recommended' in t.result, false);
    const b = harness(todoPlatform());
    const r = await activityTodos.run({ only: 'recommended' }, b.ctx);
    assert.deepEqual(b.seen.map((x) => x.path), ['campaign/recommend/activitylist/arkmain']);
    assert.equal('todos' in r.result, false);
    const c = harness(todoPlatform());
    await assert.rejects(() => activityTodos.run({ only: 'both' }, c.ctx), (e) => e.code === 'USAGE');
    assert.equal(c.seen.length, 0);
});

test('activity-todos: a missing list or data is a changed answer, an inner failure is the platform\'s words', async () => {
    await assert.rejects(() => activityTodos.run({ only: 'todo' }, harness(() => ok({ response: { success: true } })).ctx), (e) => e.code === 'SCHEMA_MISMATCH' && /"data" list/.test(e.message));
    await assert.rejects(() => activityTodos.run({ only: 'recommended' }, harness(() => ok({ response: { success: true }, activities: null })).ctx), (e) => e.code === 'SCHEMA_MISMATCH');
    await assert.rejects(() => activityTodos.run({ only: 'todo' }, harness(() => ok(null)).ctx), (e) => e.code === 'SCHEMA_MISMATCH');
    await assert.rejects(() => activityTodos.run({}, harness(() => ({ code: -1, success: false, msg: '服务繁忙', data: null })).ctx), (e) => e.code === 'PLATFORM_ERROR' && /服务繁忙/.test(e.message));
    await assert.rejects(() => activityTodos.run({ only: 'todo' }, harness(() => ok({ response: { success: false }, data: [] })).ctx), (e) => e.code === 'PLATFORM_ERROR', 'data.response.success false under an outer success');
    const empty = await activityTodos.run({}, harness(todoPlatform({ todos: [], recommended: [] })).ctx);
    assert.deepEqual([empty.result.todos, empty.result.recommended], [[], []], 'a present empty list is an empty result');
});

// ════════ long-term-signup ════════

test('long-term-signup: detail, then the protocol check, then (with --items) the pool — the pages\' requests, signed as activityark', async () => {
    const h = harness(planPlatform());
    const out = await longTermSignup.run({ 'plan-id': String(PLAN), items: true, 'page-size': '20' }, h.ctx);
    assert.deepEqual(h.seen.map((r) => `${r.method} ${r.path}`), ['POST campaign/delegate/info/detail', 'POST campaign/delegate/protocal/sign/check', 'POST campaign/delegate/plan/pool-item']);
    assert.equal(h.seen[0].rawBody, '{"planId":700123,"needProtocol":true}');
    assert.equal(h.seen[1].rawBody, '{"planId":700123}');
    assert.equal(h.seen[2].rawBody, '{"planId":700123,"page":1,"perPage":20,"sceneType":1}');
    for (const r of h.seen) { assert.deepEqual(signed(r).sort(), ['authorization', 'x-s', 'x-s-common', 'x-t']); assert.equal(x3(r), 'activityark'); }
    assert.equal(out.result.plan.id, PLAN);
    assert.equal(out.result.plan.planName, 'Long-term signup');
    assert.equal(JSON.stringify(out.result).includes('rules text'), false);
    assert.deepEqual(out.result.protocol, { required: true, signed: false, url: 'https://example.invalid/rules/1' });
    assert.deepEqual([out.result.items.total, out.result.items.read, out.result.items.complete], [3, 3, true]);
    assert.equal(out.result.items.rows[0].skuList[0].skuId, 'd0d0d0d0d0d0d0d0d0d0d001');
    assert.equal(JSON.stringify(out.result).includes('"image"'), false);
    assert.equal(out.result.units.amounts, '元');
});

test('long-term-signup without --items asks for the plan and the protocol only; --raw returns the plan whole', async () => {
    const h = harness(planPlatform());
    const out = await longTermSignup.run({ 'plan-id': String(PLAN) }, h.ctx);
    assert.deepEqual(h.seen.map((r) => r.path), ['campaign/delegate/info/detail', 'campaign/delegate/protocal/sign/check']);
    assert.equal('items' in out.result, false);
    const raw = await longTermSignup.run({ 'plan-id': String(PLAN), raw: true }, harness(planPlatform()).ctx);
    assert.equal(raw.result.plan.detail, HTML, '--raw keeps the rules text');
    assert.equal(raw.sensitive, undefined);
});

test('long-term-signup: an unknown plan is NOT_FOUND — the detail says ok with no data, and pool-item would say "empty"; only the detail is asked', async () => {
    const h = harness(planPlatform());
    await assert.rejects(() => longTermSignup.run({ 'plan-id': '999', items: true }, h.ctx), (e) => e.code === 'NOT_FOUND' && /data: null for plan 999/.test(e.message) && /nothing was returned/.test(e.message));
    assert.deepEqual(h.seen.map((r) => r.path), ['campaign/delegate/info/detail'], 'the protocol check and the item list were not asked for a plan that does not exist');
    // the trap the order avoids: the item list of an unknown plan is an ok, EMPTY list
    const trap = harness(planPlatform());
    const pool = await trap.ctx.transportFactory().request({ method: 'POST', url: 'https://ark.xiaohongshu.com/api/edith/campaign/delegate/plan/pool-item', headers: [], body: JSON.stringify({ planId: 999, page: 1, perPage: 20, sceneType: 1 }), bodyType: 'json' }, { app: 'activityark' });
    assert.deepEqual(JSON.parse(pool.text).data, { total: 0, items: [] }, 'the simulation reproduces the real platform: ok and empty for a plan nobody has');
});

test('long-term-signup: an explicit data: null is NOT_FOUND; an answer with NO data field is SCHEMA_MISMATCH — never "no such plan" — and nothing else is asked either way', async () => {
    // explicit null: the platform's "no such plan"
    const nul = harness(planPlatform());
    await assert.rejects(() => longTermSignup.run({ 'plan-id': '999', items: true }, nul.ctx), (e) => e.code === 'NOT_FOUND' && /data: null/.test(e.message));
    assert.deepEqual(nul.seen.map((r) => r.path), ['campaign/delegate/info/detail']);
    // no `data` field at all: the answer changed, it does not say that the plan is missing
    for (const answer of [{ code: 0, success: true, msg: '成功' }, { code: 0, success: true, msg: '成功', result: plan() }]) {
        const h = harness((rec) => (rec.path === 'campaign/delegate/info/detail' ? answer : planPlatform()(rec)));
        await assert.rejects(() => longTermSignup.run({ 'plan-id': String(PLAN), items: true }, h.ctx), (e) => e.code === 'SCHEMA_MISMATCH' && e.code !== 'NOT_FOUND' && /no "data" field/.test(e.message), JSON.stringify(answer));
        assert.deepEqual(h.seen.map((r) => r.path), ['campaign/delegate/info/detail'], 'the protocol check and the item list were not asked for an answer that cannot be read');
    }
    // data of another shape
    for (const data of ['', 'x', 5, [], {}, plan({ id: 5 })]) {
        const h = harness((rec) => (rec.path === 'campaign/delegate/info/detail' ? ok(data) : planPlatform()(rec)));
        await assert.rejects(() => longTermSignup.run({ 'plan-id': String(PLAN) }, h.ctx), (e) => e.code === 'SCHEMA_MISMATCH', JSON.stringify(data));
    }
    // and the real plan still reads
    const good = await longTermSignup.run({ 'plan-id': String(PLAN) }, harness(planPlatform()).ctx);
    assert.equal(good.result.plan.id, PLAN);
});

test('long-term-signup: an answer for another plan, a protocol check without its flag, a failed check are refused', async () => {
    await assert.rejects(() => longTermSignup.run({ 'plan-id': String(PLAN) }, harness(planPlatform({ replyId: 5 })).ctx), (e) => e.code === 'SCHEMA_MISMATCH' && /not the plan asked for/.test(e.message));
    const noFlag = (rec) => (rec.path === 'campaign/delegate/protocal/sign/check' ? ok({ content: 'x' }) : planPlatform()(rec));
    await assert.rejects(() => longTermSignup.run({ 'plan-id': String(PLAN) }, harness(noFlag).ctx), (e) => e.code === 'SCHEMA_MISMATCH' && /"signed"/.test(e.message));
    const failed = (rec) => (rec.path === 'campaign/delegate/protocal/sign/check' ? { code: -1, success: false, msg: '未查询到当前计划', data: null } : planPlatform()(rec));
    await assert.rejects(() => longTermSignup.run({ 'plan-id': String(PLAN) }, harness(failed).ctx), (e) => e.code === 'PLATFORM_ERROR' && /未查询到当前计划/.test(e.message));
    await assert.rejects(() => longTermSignup.run({ 'plan-id': String(PLAN) }, harness(planPlatform({ detailError: true })).ctx), (e) => e.code === 'PLATFORM_ERROR' && /系统繁忙/.test(e.message));
    const signedPlan = await longTermSignup.run({ 'plan-id': String(PLAN) }, harness(planPlatform({ signed: true })).ctx);
    assert.equal(signedPlan.result.protocol.signed, true);
});

test('long-term-signup --items: paging with the reported total; a missing or wrong total, a missing list, repeated rows are not "complete"', async () => {
    const many = Array.from({ length: 25 }, (_, i) => item(i + 1));
    const h = harness(planPlatform({ items: many }));
    const all = await longTermSignup.run({ 'plan-id': String(PLAN), items: true, 'page-size': '10', all: true }, h.ctx);
    assert.deepEqual([all.result.items.total, all.result.items.read, all.result.items.pages, all.result.items.complete, all.result.items.stop], [25, 25, 3, true, 'total-reached']);
    assert.deepEqual(h.seen.filter((r) => r.path.endsWith('pool-item')).map((r) => r.body.page), [1, 2, 3]);
    const capped = await longTermSignup.run({ 'plan-id': String(PLAN), items: true, 'page-size': '10', pages: '2' }, harness(planPlatform({ items: many })).ctx);
    assert.deepEqual([capped.result.items.read, capped.result.items.complete, capped.result.items.stop], [20, false, 'page-cap']);
    // a total that is missing / not a number
    for (const total of [null, 'many', -1]) {
        await assert.rejects(() => longTermSignup.run({ 'plan-id': String(PLAN), items: true }, harness((rec) => (rec.path.endsWith('pool-item') ? ok({ total, items: [] }) : planPlatform()(rec))).ctx), (e) => e.code === 'SCHEMA_MISMATCH', String(total));
    }
    await assert.rejects(() => longTermSignup.run({ 'plan-id': String(PLAN), items: true }, harness((rec) => (rec.path.endsWith('pool-item') ? ok({ items: [] }) : planPlatform()(rec))).ctx), (e) => e.code === 'SCHEMA_MISMATCH');
    // the list left out: empty only next to a total of 0
    await assert.rejects(() => longTermSignup.run({ 'plan-id': String(PLAN), items: true }, harness(planPlatform({ dropItemsList: true })).ctx), (e) => e.code === 'SCHEMA_MISMATCH' && /total is 3/.test(e.message));
    const none = await longTermSignup.run({ 'plan-id': String(PLAN), items: true }, harness(planPlatform({ items: [], dropItemsList: true })).ctx);
    assert.deepEqual([none.result.items.total, none.result.items.read, none.result.items.complete], [0, 0, true]);
    // rows that repeat across pages: the listing shifted while it was read
    const dup = await longTermSignup.run({ 'plan-id': String(PLAN), items: true, 'page-size': '2', all: true }, harness(planPlatform({ items: [item(1), item(2), item(2), item(3)] })).ctx);
    assert.equal(dup.result.items.complete, false);
    assert.match(dup.result.items.problems.join(' '), /repeated/);
    // more rows than the total says
    const over = await longTermSignup.run({ 'plan-id': String(PLAN), items: true, 'page-size': '10' }, harness(planPlatform({ items: many.slice(0, 5), poolTotal: 3 })).ctx);
    assert.equal(over.result.items.complete, false);
});

test('long-term-signup: usage is checked before anything is sent', async () => {
    for (const opts of [{}, { 'plan-id': '' }, { 'plan-id': 'abc' }, { 'plan-id': '0' }, { 'plan-id': '../x' }, { 'plan-id': '1,2' }, { 'plan-id': String(PLAN), pages: '2' }, { 'plan-id': String(PLAN), all: true }, { 'plan-id': String(PLAN), 'page-size': '5' },
        { 'plan-id': String(PLAN), items: true, 'page-size': '21' }, { 'plan-id': String(PLAN), items: true, 'page-size': '500' }, { 'plan-id': String(PLAN), items: true, all: true, pages: '2' }]) {
        const h = harness(planPlatform());
        await assert.rejects(() => longTermSignup.run(opts, h.ctx), (e) => e.code === 'USAGE', JSON.stringify(opts));
        assert.equal(h.seen.length, 0, JSON.stringify(opts));
    }
});

test('every request these commands send is a registered read POST (the read guard would refuse anything else)', async () => {
    const { isReadRequest } = await import('../src/read-guard.mjs');
    const h = harness((rec) => (rec.path.startsWith('campaign/delegate') ? planPlatform()(rec) : todoPlatform()(rec)));
    await activityTodos.run({}, h.ctx);
    await longTermSignup.run({ 'plan-id': String(PLAN), items: true }, h.ctx);
    assert.ok(h.seen.length >= 5);
    for (const r of h.seen) assert.equal(isReadRequest(r.method, `/api/edith/${r.path}`), true, `${r.method} ${r.path}`);
});
