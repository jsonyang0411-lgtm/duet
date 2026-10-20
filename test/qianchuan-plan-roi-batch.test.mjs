import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as planRoiBatch from '../src/commands/qianchuan/plan-roi-batch.mjs';
import { GROUP_SIZE, MAX_TARGETS, batchBody, groupsOf, targetsOf, waitOf } from '../src/commands/qianchuan/plan-roi-batch.mjs';
import { OVERALL_LIST_FLAG } from '../src/commands/qianchuan/overall-table.mjs';
import { runInterruptHooks } from '../src/interrupt.mjs';
import * as P from './qianchuan-plan-helpers.mjs';

// The write `qianchuan plan-roi-batch` against a fake 千川 platform behind the real page transport: the React 乘方 table's batch dialog body (qc-pmc 27.e82f7d4770.js `ep`:
// { ForceAsync, OptType: 28, UpdateRoi2Infos: [{ value, ID, DeepExternalAction, OverallROICostItems }] }), ten plans to a request, the plans read before and after each request,
// the dialog's filters, and where the batch stops. Every id, name and number here is made up.

const NAME = 'plan-roi-batch';
const go = P.makeGo(planRoiBatch, NAME);
const DETAIL = `GET ${P.DETAIL_PATH}`;
const WHITELIST = `GET ${P.WHITELIST_PATH}`;
const POST = `POST ${P.ROI_PATH}`;

/** n made-up plan ids, in order. */
const ids = (n, base = 1000000000000001000n) => Array.from({ length: n }, (_, i) => String(base + BigInt(i)));
const roiPlan = (over = {}) => P.plan({ smartBidType: 0, ecpRoi2Goal: 2.5, deepExternalAction: 576, overallRoiCostItems: [3, 4], ...over });

/** A platform whose plans `list` are 乘方 plans (adlabScene 1) unless `scenes` says otherwise; the account's 乘方 table is the React page unless `flag` says otherwise. */
function world(list, { scenes = {}, over = {}, flag = true, write = 'ok', broken = null, answer = null } = {}) {
    const plans = Object.fromEntries(list.map((id) => [id, roiPlan(over[id] ?? {})]));
    const state = P.fresh(write, plans, { whitelist: { ...P.DEFAULT_WHITELIST, [OVERALL_LIST_FLAG]: flag } });
    state.readBroken = (id) => {
        if (answer?.(id)) return answer(id);
        if (broken?.(id)) return { status_code: 0, message: 'success', data: { adDetailInfo: { id, adOptType: 'x' } } };
        if (!Object.hasOwn(state.plans, id)) return { status_code: 40004, message: '计划不存在' };
        const detail = P.detailOf(id, state.plans[id]);
        const scene = scenes[id] ?? 'overall';
        if (scene !== 'none') detail.data.adDetailInfo.autoManageCmd = { adlabScene: scene === 'overall' ? 1 : 0 };
        return detail;
    };
    return state;
}
const posts = (r) => P.writesOf(r).map((s) => JSON.parse(s.body));
const itemOf = (r, id) => r.json().items.find((it) => it.targetId === id);

test('batchBody is the dialog\'s: ForceAsync false, OptType 28, then one element per plan — value, ID, DeepExternalAction, the plan\'s own cost items (copied, not re-sorted); 1 to 10 plans', () => {
    const entry = (id) => ({ id, value: 2.6, deepExternalAction: 576, costItems: [4, 3] });
    const body = batchBody([entry('1'), entry('2')]);
    assert.equal(JSON.stringify(body), '{"ForceAsync":false,"OptType":28,"UpdateRoi2Infos":[{"value":2.6,"ID":"1","DeepExternalAction":576,"OverallROICostItems":[4,3]},{"value":2.6,"ID":"2","DeepExternalAction":576,"OverallROICostItems":[4,3]}]}');
    const items = [4, 3];
    const one = batchBody([{ id: '1', value: 3, deepExternalAction: 576, costItems: items }]);
    one.UpdateRoi2Infos[0].OverallROICostItems.push(9);
    assert.deepEqual(items, [4, 3], 'the plan\'s list is copied');
    assert.equal(batchBody(Array.from({ length: GROUP_SIZE }, (_, i) => entry(String(i + 1)))).ForceAsync, false, 'ten plans: still synchronous');
    assert.throws(() => batchBody([]), /1 to 10/);
    assert.throws(() => batchBody(Array.from({ length: 11 }, (_, i) => entry(String(i + 1)))), /1 to 10/);
    for (const bad of [{ id: 1 }, { value: '2.6' }, { value: NaN }, { deepExternalAction: '576' }, { costItems: null }]) {
        assert.throws(() => batchBody([{ ...entry('1'), ...bad }]), /needed/, JSON.stringify(bad));
    }
});

test('targets: an agreement of up to 1000 (each its own goal and baseline) or --id with up to 1000 ids and one --to; groups of ten in the order given; --wait-between in seconds', () => {
    const many = ids(25);
    const t = targetsOf({ id: many.join(','), to: '3.1', from: '2.5' });
    assert.equal(t.length, 25);
    assert.deepEqual([t[0].to.text, t[0].from.text, t[24].id], ['3.1', '2.5', many[24]]);
    assert.deepEqual(groupsOf(t).map((g) => g.length), [10, 10, 5]);
    assert.deepEqual(groupsOf(t)[1].map((x) => x.id), many.slice(10, 20));
    assert.throws(() => targetsOf({ id: ids(MAX_TARGETS + 1).join(','), to: '3' }), /at most 1000/);
    assert.throws(() => targetsOf({ id: many[0], to: '0' }), /at least 0\.01/);
    assert.throws(() => targetsOf({ id: many[0] }), /--to is required/);
    assert.throws(() => targetsOf({}), /--id is required/);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'roi-batch-'));
    const file = path.join(dir, 'a.json');
    fs.writeFileSync(file, JSON.stringify({ targets: [{ id: many[0], to: '2.8', from: 2.5 }, { id: many[1], to: 3 }] }));
    const a = targetsOf({ agreement: file });
    assert.deepEqual(a.map((x) => [x.id, x.to.text, x.from?.text ?? null]), [[many[0], '2.8', '2.5'], [many[1], '3', null]]);
    assert.throws(() => targetsOf({ agreement: file, to: '3' }), /not both/);
    fs.writeFileSync(file, JSON.stringify({ targets: ids(MAX_TARGETS + 1).map((id) => ({ id, to: 3 })) }));
    assert.throws(() => targetsOf({ agreement: file }), /at most 1000/);
    fs.rmSync(dir, { recursive: true });
    assert.equal(waitOf({}), 500);
    assert.equal(waitOf({ 'wait-between': '0' }), 0);
    assert.equal(waitOf({ 'wait-between': '2.25' }), 2250);
    for (const bad of ['-1', '61', 'x', '1e3', '0.0001', '']) assert.throws(() => waitOf({ 'wait-between': bad }), /--wait-between/, bad);
});

test('a preview of 23 乘方 plans reads the whitelist once and every plan once, writes nothing, and shows three requests of 10, 10 and 3 plans in the order given', async () => {
    const list = ids(23);
    const r = await go(['--id', list.join(','), '--to', '2.6'], world(list));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(P.writesOf(r), []);
    assert.equal(r.seen.filter((s) => s === WHITELIST).length, 1);
    assert.equal(r.seen.filter((s) => s === DETAIL).length, 23);
    const res = r.json();
    assert.equal(res.overall, 'PREVIEW_ONLY');
    assert.equal(res.platformWrites, 0);
    assert.deepEqual(res.batch.groupsDetail.map((g) => g.request.body.UpdateRoi2Infos.map((e) => e.ID)), [list.slice(0, 10), list.slice(10, 20), list.slice(20)]);
    assert.deepEqual(res.batch.groupsDetail[0].request.body.UpdateRoi2Infos[0], { value: 2.6, ID: list[0], DeepExternalAction: 576, OverallROICostItems: [3, 4] });
    assert.equal(res.batch.groupsDetail[0].request.path, P.ROI_PATH);
    assert.equal(res.items.length, 23);
    assert.ok(res.items.every((it) => it.outcome === 'PREVIEW'));
    assert.deepEqual(res.batch.notAttempted, []);
    assert.equal(res.batch.stopped, null);
    assert.equal(res.overallTable.table, 'react');
    assert.match(r.err, /3 group\(s\) of up to 10; a preview: nothing was sent/);
});

test('--execute on 23 乘方 plans: three requests, each read before and read back after, every plan VERIFIED_SUCCESS at its goal, a restore entry each, a pause between requests', async () => {
    const list = ids(23);
    const state = world(list);
    const r = await go(['--id', list.join(','), '--to', '2.6', '--execute'], state);
    assert.equal(r.code, 0, r.err);
    const sent = posts(r);
    assert.equal(sent.length, 3);
    assert.deepEqual(sent.map((b) => b.UpdateRoi2Infos.length), [10, 10, 3]);
    assert.deepEqual(sent.map((b) => [b.ForceAsync, b.OptType]), [[false, 28], [false, 28], [false, 28]]);
    assert.equal(P.writesOf(r)[0].body, JSON.stringify({ ForceAsync: false, OptType: 28, UpdateRoi2Infos: list.slice(0, 10).map((id) => ({ value: 2.6, ID: id, DeepExternalAction: 576, OverallROICostItems: [3, 4] })) }));
    for (const w of P.writesOf(r)) P.assertSignedPost(w);
    // whitelist, then per group: the plans, the request, the plans again
    const shape = r.seen.map((s) => (s === DETAIL ? 'D' : s === POST ? 'W' : s === WHITELIST ? 'L' : s));
    assert.equal(shape.join(''), `L${'D'.repeat(10)}W${'D'.repeat(10)}${'D'.repeat(10)}W${'D'.repeat(10)}DDDWDDD`);
    const res = r.json();
    assert.equal(res.overall, 'VERIFIED');
    assert.equal(res.platformWrites, 3);
    assert.equal(res.summary.counts.VERIFIED_SUCCESS, 23);
    assert.ok(list.every((id) => state.plans[id].ecpRoi2Goal === 2.6));
    assert.equal(res.restore.length, 23);
    assert.deepEqual(res.batch.groupsDetail.map((g) => g.platformWrites), [1, 1, 1]);
    assert.equal(res.batch.requestsSent, 3);
});

test('the dialog\'s filters and plan-roi\'s rules: a 全域 plan, an unstated lock, deepExternalAction 606, a locked plan and a 放量 plan are blocked and left out of the request; a plan at the goal needs no change; a moved baseline is a conflict', async () => {
    const list = ids(8);
    const [uni, unstated, d606, locked, nobid, same, moved, ok] = list;
    const state = world(list, {
        scenes: { [uni]: 'uni' },
        over: {
            [unstated]: { roiEditable: undefined }, [d606]: { deepExternalAction: 606 }, [locked]: { roiEditable: false, roiLockMessage: '计划审核中' },
            [nobid]: { smartBidType: 7 }, [same]: { ecpRoi2Goal: 2.6 }, [moved]: { ecpRoi2Goal: 2.4 },
        },
    });
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'roi-batch-'));
    const file = path.join(dir, 'a.json');
    fs.writeFileSync(file, JSON.stringify({ targets: list.map((id) => ({ id, to: '2.6', from: id === same ? '2.6' : '2.5' })) }));
    const r = await go(['--agreement', file, '--execute', '--wait-between', '0'], state);
    fs.rmSync(dir, { recursive: true });
    const sent = posts(r);
    assert.equal(sent.length, 1);
    assert.deepEqual(sent[0].UpdateRoi2Infos.map((e) => e.ID), [ok], 'only the plan nothing stops');
    assert.match(itemOf(r, uni).detail, /not a 商品乘方 plan.*plan-roi/);
    assert.match(itemOf(r, unstated).detail, /does not state operation\.roi2GoalOperation\.editable/);
    assert.match(itemOf(r, d606).detail, /deepExternalAction is 606/);
    assert.match(itemOf(r, locked).detail, /locks the ROI goal edit.*计划审核中/);
    assert.match(itemOf(r, nobid).detail, /not a 控成本 plan/);
    for (const id of [uni, unstated, d606, locked, nobid]) assert.deepEqual([itemOf(r, id).outcome, itemOf(r, id).notSent], ['FAILED', true], id);
    assert.equal(itemOf(r, same).outcome, 'NO_CHANGE_NEEDED');
    assert.equal(itemOf(r, moved).outcome, 'STATE_CONFLICT');
    assert.equal(itemOf(r, ok).outcome, 'VERIFIED_SUCCESS');
    assert.equal(state.plans[moved].ecpRoi2Goal, 2.4, 'the plan whose goal moved is not written');
    assert.equal(r.code, 1, 'not every target was written');
    assert.equal(r.json().batch.stopped, null, 'blocked plans do not stop the batch');
});

test('an account whose 乘方 table is the Vue page is refused before any plan is read: exit 2, nothing written', async () => {
    const list = ids(3);
    const r = await go(['--id', list.join(','), '--to', '2.6', '--execute'], world(list, { flag: false }));
    assert.equal(r.code, 2, r.err);
    assert.match(r.err, /Vue page.*nothing was read per plan and nothing was sent/s);
    assert.equal(r.seen.filter((s) => s === DETAIL).length, 0);
    assert.deepEqual(P.writesOf(r), []);
});

test('a plan refused by name next to plans accepted does not stop the batch: every group is sent, the refused plan of each is FAILED with the platform\'s words, the run is PARTIAL (exit 1)', async () => {
    const list = ids(15);
    const r = await go(['--id', list.join(','), '--to', '2.6', '--execute', '--wait-between', '0'], world(list, { write: 'partial' }));
    assert.equal(r.code, 1);
    assert.equal(posts(r).length, 2);
    const res = r.json();
    assert.equal(res.overall, 'PARTIAL');
    assert.deepEqual([itemOf(r, list[0]).outcome, itemOf(r, list[10]).outcome], ['FAILED', 'FAILED']);
    assert.match(itemOf(r, list[0]).detail, /计划状态不允许操作/);
    assert.equal(res.summary.counts.VERIFIED_SUCCESS, 13);
    assert.equal(res.batch.stopped, null);
    assert.deepEqual(res.batch.notAttempted, []);
});

test('the batch stops after a group in which every plan was refused, a wall, a lost login, an accepted change the read-back does not show, or a side effect: the groups after it are not sent', async () => {
    const list = ids(25);
    for (const [write, code, why] of [
        ['refuse', 1, /every plan of the request was refused/], ['wall', 76, /wall/], ['login', 77, /lost login/], ['ignored', 1, /not confirmed \(ACCEPTED_UNVERIFIED\)/], ['sideeffect', 1, /not confirmed \(CHANGED_WITH_SIDE_EFFECT\)/],
    ]) {
        const r = await go(['--id', list.join(','), '--to', '2.6', '--execute', '--wait-between', '0'], world(list, { write }));
        assert.equal(r.code, code, `${write}: ${r.err}`);
        assert.equal(posts(r).length, 1, `${write}: one request, then the stop`);
        const res = r.json();
        assert.equal(res.batch.stopped.group, 1, write);
        assert.match(res.batch.stopped.why, why, write);
        assert.deepEqual(res.batch.notAttempted, list.slice(10), write);
        assert.equal(res.items.length, 10, write);
        assert.match(r.err, /\[BATCH_STOPPED\] after group 1 of 3/, write);
    }
});

test('a plan of a later group that cannot be read stops the batch before that group\'s request: the groups before it keep their results, exit 1; one in the first group is the error as it is', async () => {
    const list = ids(25);
    const late = await go(['--id', list.join(','), '--to', '2.6', '--execute', '--wait-between', '0'], world(list, { broken: (id) => id === list[13] }));
    assert.equal(late.code, 1, late.err);
    assert.equal(posts(late).length, 1);
    const res = late.json();
    assert.equal(res.summary.counts.VERIFIED_SUCCESS, 10);
    assert.equal(res.overall, 'PARTIAL', 'a batch that stopped does not read VERIFIED, whatever its rows say');
    assert.match(late.err, /\[WRITE_PARTIAL\]/);
    assert.match(res.batch.stopped.why, /^reading the plans of group 2 failed, nothing of it was sent: \[SCHEMA_MISMATCH\]/);
    assert.deepEqual(res.batch.notAttempted, list.slice(10));
    const early = await go(['--id', list.join(','), '--to', '2.6', '--execute', '--wait-between', '0'], world(list, { broken: (id) => id === list[3] }));
    assert.equal(early.code, 1);
    assert.deepEqual(P.writesOf(early), []);
    assert.match(early.err, /SCHEMA_MISMATCH/);
});

test('the pause between requests is --wait-between (0.5 s by default), never before the first request and never in a preview', async () => {
    const list = ids(25);
    const run = await go(['--id', list.join(','), '--to', '2.6', '--execute'], world(list));
    assert.equal(run.code, 0, run.err);
    assert.deepEqual(run.waits, [500, 500], 'one pause before each request after the first');
    assert.equal(run.json().batch.waitBetweenMs, 500);
    const set = await go(['--id', list.join(','), '--to', '2.6', '--execute', '--wait-between', '1.5'], world(list));
    assert.deepEqual(set.waits, [1500, 1500]);
    const preview = await go(['--id', list.join(','), '--to', '2.6'], world(list));
    assert.deepEqual(preview.waits, []);
});

test('a wall met by the reads of a later group ends the batch with exit 76 and the stop in the result; the groups before it keep their results', async () => {
    const list = ids(25);
    const r = await go(['--id', list.join(','), '--to', '2.6', '--execute', '--wait-between', '0'], world(list, { answer: (id) => (id === list[12] ? P.raw({ sent: true, status: 429, text: '{}', headerNames: [] }) : null) }));
    assert.equal(r.code, 76, r.err);
    assert.equal(posts(r).length, 1);
    const res = r.json();
    assert.equal(res.stop.kind, 'wall');
    assert.equal(res.stop.requestSent, false);
    assert.equal(res.summary.counts.VERIFIED_SUCCESS, 10);
    assert.deepEqual(res.batch.notAttempted, list.slice(10));
    assert.match(r.err, /\[RISK_CONTROL\]/);
});

test('an interrupt says which group the batch was in and how many requests had left; the hook is gone when the run ends', async () => {
    const list = ids(25);
    const lines = [];
    const factory = P.pageFactory(P.platform(world(list)));
    const r = await P.runCommand(['--id', list.join(','), '--to', '2.6', '--execute'], planRoiBatch, NAME, factory, {
        onSleep: async () => { await runInterruptHooks(1000, (text) => lines.push(text)); },
    });
    assert.equal(r.code, 0, r.err);
    assert.equal(lines.length, 2, 'one line at each of the two pauses');
    assert.match(lines[0], /^\[BATCH_INTERRUPTED\] plan-roi-batch: group 2 of 3: its plans were being read, or the run was waiting before it; 1 write request\(s\) handed over in this run so far; the plans of later groups were not sent/);
    assert.match(lines[1], /group 3 of 3: .*2 write request\(s\) handed over/);
    const after = [];
    await runInterruptHooks(1000, (text) => after.push(text));
    assert.deepEqual(after, [], 'no hook of the run is left');
});

test('Ctrl-C while a group\'s plans are read back says that its request has left (the write base\'s own window is closed by then)', async () => {
    const list = ids(15);
    const lines = [];
    const state = world(list);
    const inner = state.readBroken;
    let posted = false;
    let said = false;
    // the first read after the first request is a read-back: interrupt there
    state.readBroken = (id) => {
        if (posted && !said) { said = true; runInterruptHooks(1000, (text) => lines.push(text)); }
        return inner(id);
    };
    const factory = P.pageFactory((req) => {
        const answer = P.platform(state)(req);
        if (req.url.pathname === P.ROI_PATH) posted = true;
        return answer;
    });
    const r = await P.runCommand(['--id', list.join(','), '--to', '2.6', '--execute', '--wait-between', '0'], planRoiBatch, NAME, factory);
    assert.equal(r.code, 0, r.err);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(lines.length, 1);
    assert.match(lines[0], /group 1 of 2: its request had left and its plans were being read back; 1 write request\(s\) handed over/);
});

test('a plan whose goal cannot be read stops the batch before its group sends anything: that group is not attempted (not unknown), the headline is PARTIAL', async () => {
    const list = ids(25);
    const r = await go(['--id', list.join(','), '--to', '2.6', '--execute', '--wait-between', '0'], world(list, { over: { [list[14]]: { ecpRoi2Goal: 'abc' } } }));
    assert.equal(r.code, 1, r.err);
    assert.equal(posts(r).length, 1);
    const res = r.json();
    assert.equal(res.batch.unknown, undefined);
    assert.deepEqual(res.batch.notAttempted, list.slice(10));
    assert.match(res.batch.stopped.why, /^reading the plans of group 2 failed, nothing of it was sent: \[SCHEMA_MISMATCH\].*"ecpRoi2Goal" is "abc"/);
    assert.equal(res.overall, 'PARTIAL');
});
