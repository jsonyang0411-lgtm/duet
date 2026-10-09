import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as stop from '../src/commands/buyin/plan-targeting-stop.mjs';
import * as resume from '../src/commands/buyin/plan-targeting-resume.mjs';
import * as del from '../src/commands/buyin/plan-targeting-delete.mjs';
import * as endTime from '../src/commands/buyin/plan-targeting-end-time.mjs';
import { SHOP, answered, assertWriteHelp, balanced, item, planId, postCount, productId as productIdOf, run } from './buyin-coop-harness.mjs';
import { TARGETING, group, listAnswer, targetingFake, targetingPlan } from './buyin-coop-plan-fake.mjs';

// The four targeting-plan writes (stop, resume, delete, end time) against a fake 定向计划 list and a fake ctrlOrienPlan / editOrienPlan. The list answers the shape the page's
// code reads (the captured answers are empty); the write answers { data: { failed_plan_id } }. Every id and value is made up.

const P1 = planId(1); // delivering
const P2 = planId(2); // stopped
const P3 = planId(3); // waiting to stop
const P4 = planId(4); // migrated to the new version
const P5 = planId(5); // made by a 鹊桥 activity
const CTRL = '/api/orien/v2/ctrlOrienPlan';
const EDIT = '/api/orien/v2/editOrienPlan';

const groups = () => [
    group(1, [targetingPlan(1)]),
    group(2, [targetingPlan(2, { plan_status: 2 })]),
    group(3, [targetingPlan(3, { plan_sub_status: 1, close_left_time: '3小时5分' })]),
    group(4, [targetingPlan(4, { migrate_status: 0 })]),
    group(5, [targetingPlan(5, { plan_source: 3 })]),
];
const fake = (over = {}) => targetingFake({ groups: groups(), ...over });
const statusOf = (p, id) => p.groups.flatMap((g) => g.plans).find((x) => x.plan_id === id);
const NOW = Date.UTC(2026, 9, 10, 4, 0, 0); // 2026-10-10 12:00 Beijing

const doStop = (argv, p, o) => run('plan-targeting-stop', stop, argv, p, o);
const doResume = (argv, p, o) => run('plan-targeting-resume', resume, argv, p, o);
const doDelete = (argv, p, o) => run('plan-targeting-delete', del, argv, p, o);
const doEnd = (argv, p, o = {}) => run('plan-targeting-end-time', endTime, argv, p, { now: () => NOW, ...o });
const agreement = (targets) => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dy-coop-')), 'agreement.json');
    fs.writeFileSync(file, JSON.stringify({ targets }));
    return file;
};

// ------------------------------------------------------------------------------------------------------------------ stop

test('stop, a preview: the list is read (GET only), the request is printed as the page builds it, nothing is written', async () => {
    const p = fake();
    const r = await doStop(['--id', P1], p);
    assert.equal(r.code, 0, r.err);
    assert.equal(postCount(p), 0);
    assert.deepEqual(p.log, ['GET /api/plan/targeting/getOrienPlanList']);
    assert.deepEqual(p.reads[0], {
        product_info: '', uid: '', expire_time: '3', plan_status: '0', apply_type: '0', product_id: '', cos_ratio_bottom: '0', cos_ratio_top: '100', page: '1', page_size: '10', product_ids: '',
    });
    const res = r.json();
    assert.equal(res.executed, false);
    assert.equal(res.overall, 'PREVIEW_ONLY');
    assert.deepEqual([item(r, P1).currentValue, item(r, P1).desiredValue, item(r, P1).outcome], ['delivering', 'stopped', 'PREVIEW']);
    assert.deepEqual(res.request, { method: 'POST', path: CTRL, body: { action: 1, plan_id: P1 } });
    assert.match(item(r, P1).detail, /the stop takes effect at 00:00 of the next day and the platform notifies/);
    assert.ok(balanced(r));
});

test('stop, a real write: identity, the read, ONE write with the JSON header, the read-back — "stopping" is the requested state; the plans joined with ","', async () => {
    const p = fake({ groups: [group(1, [targetingPlan(1)]), group(6, [targetingPlan(6)])] });
    const r = await doStop(['--id', `${P1},${planId(6)}`, '--execute', '--expect-shop-id', SHOP], p);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(p.log, ['GET /index/getUser', 'GET /api/plan/targeting/getOrienPlanList', `POST ${CTRL}`, 'GET /api/plan/targeting/getOrienPlanList']);
    assert.deepEqual(p.writes[0].body, { action: 1, plan_id: `${P1},${planId(6)}` });
    assert.deepEqual(p.writes[0].headers, [['Content-Type', 'application/json']]);
    assert.equal(statusOf(p, P1).plan_sub_status, 1);
    const res = r.json();
    assert.equal(res.overall, 'VERIFIED');
    assert.equal(item(r, P1).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r, P1).observedValue, 'stopping');
    assert.equal(res.transport.identity.verdict, 'MATCH');
    assert.deepEqual(res.restore, [{ targetId: P1, to: 'delivering', from: 'stopped' }, { targetId: planId(6), to: 'delivering', from: 'stopped' }]);
    assert.doesNotMatch(r.err, /no identity check was requested/);
    assert.ok(balanced(r));
});

test('stop that takes effect at once reads "stopped": also VERIFIED_SUCCESS', async () => {
    const p = fake({ stopNow: true });
    const r = await doStop(['--id', P1, '--execute'], p);
    assert.equal(item(r, P1).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r, P1).observedValue, 'stopped');
});

test('the way back: the restore of a stop is an agreement plan-targeting-resume accepts, and it works while the plan waits to stop', async () => {
    const p = fake();
    const first = await doStop(['--id', P1, '--execute'], p);
    const back = agreement(first.json().restore.map((x) => ({ id: x.targetId, to: x.to, from: x.from })));
    const undone = await doResume(['--agreement', back, '--execute'], p);
    assert.equal(undone.code, 0, undone.err);
    assert.equal(item(undone, P1).outcome, 'VERIFIED_SUCCESS');
    assert.equal(statusOf(p, P1).plan_sub_status, 0);
    assert.deepEqual(undone.json().restore, [{ targetId: P1, to: 'stopping', from: 'delivering' }], 'and that can be undone with a stop again');
    // an agreement that a stop wrote out, once the plan has really stopped, is refused: the plan is "stopped", not resumable
    const gone = fake({ stopNow: true });
    const s2 = await doStop(['--id', P1, '--execute'], gone);
    const back2 = agreement(s2.json().restore.map((x) => ({ id: x.targetId, to: x.to, from: x.from })));
    const late = await doResume(['--agreement', back2, '--execute'], gone);
    assert.equal(item(late, P1).outcome, 'FAILED');
    assert.match(item(late, P1).detail, /a stopped plan cannot be resumed/);
});

test('stop, states that need no change or are blocked: stopping / stopped are done already; migrated, 鹊桥 and unknown-status plans are blocked with the page\'s reason', async () => {
    const odd = group(7, [targetingPlan(7, { plan_status: 9 })]);
    const p = fake({ groups: [...groups(), odd] });
    const r = await doStop(['--id', [P1, P2, P3, P4, P5, planId(7)].join(','), '--execute'], p);
    assert.equal(item(r, P2).outcome, 'NO_CHANGE_NEEDED');
    assert.equal(item(r, P3).outcome, 'NO_CHANGE_NEEDED');
    assert.equal(item(r, P4).outcome, 'FAILED');
    assert.match(item(r, P4).detail, /migrate_status is 0, not 2/);
    assert.match(item(r, P5).detail, /鹊桥 activity made cannot be stopped/);
    assert.match(item(r, planId(7)).detail, /plan_status is 9, a value this command does not know/);
    for (const id of [P4, P5, planId(7)]) assert.equal(item(r, id).notSent, true);
    assert.equal(p.writes[0].body.plan_id, P1, 'only the plan that can be stopped is in the request');
    assert.equal(r.json().overall, 'PARTIAL');
});

test('stop, migrate_status absent is not 2: blocked, not guessed', async () => {
    const plan = targetingPlan(1);
    delete plan.migrate_status;
    const p = fake({ groups: [group(1, [plan])] });
    const r = await doStop(['--id', P1, '--execute'], p);
    assert.match(item(r, P1).detail, /migrate_status is absent, not 2/);
    assert.equal(postCount(p), 0);
});

test('stop, a plan that is not in the list: FAILED with notSent when the whole list was read; not claimed absent when the page cap ended the read', async () => {
    const many = Array.from({ length: 25 }, (_, i) => group(i + 1, [targetingPlan(i + 1)]));
    const p = targetingFake({ groups: many });
    const absent = await doStop(['--id', `${P1},${planId(99)}`, '--execute'], p);
    assert.equal(item(absent, planId(99)).outcome, 'FAILED');
    assert.equal(item(absent, planId(99)).notSent, true);
    assert.match(item(absent, planId(99)).detail, /is not in the 定向计划 list \(all 3 page\(s\) were read\)/);
    assert.equal(p.reads.length, 6, 'the whole list (three pages of ten products) to plan, and again to verify');
    assert.equal(p.writes[0].body.plan_id, P1);
    const capped = await doStop(['--id', planId(25), '--execute', '--max-pages', '2'], targetingFake({ groups: many }));
    assert.equal(item(capped, planId(25)).outcome, 'FAILED');
    assert.match(item(capped, planId(25)).detail, /was not found in the first 2 page\(s\)[^]*raise --max-pages/);
    assert.equal(postCount(capped.platform), 0);
});

test('stop, a plan the list hides behind "load more" is found by asking for its product; the plan is stopped', async () => {
    const plans = [6, 7, 8, 9].map((n) => targetingPlan(n));
    const p = targetingFake({ groups: [group(6, plans)] });
    const r = await doStop(['--id', planId(9), '--execute'], p);
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r, planId(9)).outcome, 'VERIFIED_SUCCESS');
    assert.equal(p.reads[1].product_ids, group(6, []).product_id, 'the product was asked for again with product_ids');
    assert.equal(p.writes[0].body.plan_id, planId(9));
});

test('stop, a product that hides plans is asked for again only when a wanted plan is still missing: a visible plan needs no extra request', async () => {
    const p = targetingFake({ groups: [group(1, [targetingPlan(1)]), group(6, [6, 7, 8, 9].map((n) => targetingPlan(n)))] });
    const r = await doStop(['--id', P1], p);
    assert.equal(r.code, 0, r.err);
    assert.equal(p.reads.length, 1, 'one page, no expansion');
    assert.equal(p.reads[0].product_ids, '');
    assert.equal(item(r, P1).outcome, 'PREVIEW');
});

test('stop, more products hide plans than the expansion limit: a plan that is not found is NOT claimed absent — the read is not settled, nothing is sent', async () => {
    const many = Array.from({ length: 22 }, (_, i) => group(i + 20, [1, 2, 3, 4].map((k) => targetingPlan(100 + i * 10 + k))));
    const p = targetingFake({ groups: many });
    const r = await doStop(['--id', planId(999), '--execute'], p);
    assert.equal(item(r, planId(999)).outcome, 'FAILED');
    assert.equal(item(r, planId(999)).notSent, true);
    assert.match(item(r, planId(999)).detail, /was not found, and 2 product\(s\) still hide plans behind "load more" that this read did not open/);
    assert.equal(p.reads.filter((q) => q.product_ids !== '').length, 20, 'the expansion stops at its limit');
    assert.equal(postCount(p), 0);
    assert.ok(balanced(r));
});

test('stop, an expansion answer that is not exactly the asked product\'s group (another product, none, two) is SCHEMA_MISMATCH: nothing is concluded, nothing is sent', async () => {
    const plans = [6, 7, 8, 9].map((n) => targetingPlan(n));
    const variants = [
        ['another product', (payload, p) => listAnswer(payload, [group(9, plans.slice(0, 2))], TARGETING)],
        ['no group', (payload, p) => listAnswer(payload, [], TARGETING)],
        ['two groups of it', (payload, p) => listAnswer(payload, [group(6, plans.slice(0, 2)), group(6, plans.slice(2))], TARGETING)],
    ];
    for (const [label, answer] of variants) {
        const p = targetingFake({ groups: [group(6, plans)] });
        p.override = (payload, url, platform) => (url.pathname === TARGETING.path && url.searchParams.get('product_ids') ? answer(payload, platform) : undefined);
        const r = await doStop(['--id', planId(99), '--execute'], p);
        assert.equal(r.code, 1, label);
        assert.match(r.err, /SCHEMA_MISMATCH/, label);
        assert.match(r.err, /holds \d group\(s\) of that product, not one/, label);
        assert.equal(postCount(p), 0, label);
        assert.ok(balanced(r), label);
    }
});

test('stop, the platform names a failed plan in data.failed_plan_id: THAT plan is FAILED with the page\'s words, the other is verified — PARTIAL', async () => {
    const p = fake({ groups: [group(1, [targetingPlan(1)]), group(6, [targetingPlan(6)])], write: 'partial' });
    const r = await doStop(['--id', `${P1},${planId(6)}`, '--execute'], p);
    assert.equal(r.code, 1);
    assert.equal(item(r, P1).outcome, 'FAILED');
    assert.match(item(r, P1).detail, /^the platform lists this plan in data\.failed_plan_id/);
    assert.equal(item(r, planId(6)).outcome, 'VERIFIED_SUCCESS');
    assert.equal(r.json().overall, 'PARTIAL');
    assert.equal(postCount(p), 1);
    assert.deepEqual(r.json().restore, [{ targetId: planId(6), to: 'delivering', from: 'stopped' }]);
});

test('stop, a failed list that is not a list of ids is an anomaly: nobody is a success until the read-back decides', async () => {
    const odd = await doStop(['--id', P1, '--execute'], fake({ write: 'partial-odd' }));
    assert.equal(item(odd, P1).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(item(odd, P1).detail, /entry 0 of data\.failed_plan_id is an object with no plan_id, not an id/);
    const notList = fake();
    const original = notList.handle;
    notList.handle = (payload) => {
        const out = original(payload);
        return payload.method === 'POST' ? answered(payload, { st: 0, code: 0, msg: '', data: { failed_plan_id: 'x' } }) : out;
    };
    const r = await doStop(['--id', P1, '--execute'], notList);
    assert.match(item(r, P1).detail, /data\.failed_plan_id is present but is not a list/);
});

test('stop, refusal / lost answer / empty 200 / accepted-not-applied / st / strange part end as the framework says, one write each', async () => {
    const refuse = await doStop(['--id', P1, '--execute'], fake({ write: 'refuse' }));
    assert.equal(item(refuse, P1).outcome, 'FAILED');
    assert.match(item(refuse, P1).detail, /the platform refused this write and said why: code 2001 — 操作失败 <digits>/);
    assert.doesNotMatch(refuse.out + refuse.err, new RegExp(SHOP));
    const lost = await doStop(['--id', P1, '--execute'], fake({ write: 'lost' }));
    assert.equal(item(lost, P1).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(lost.err, /OUTCOME_UNKNOWN/);
    const empty = await doStop(['--id', P1, '--execute'], fake({ write: 'empty' }));
    assert.equal(item(empty, P1).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(item(empty, P1).detail, /the answer is not JSON \(HTTP 200, 0 bytes\)/);
    const ignored = await doStop(['--id', P1, '--execute'], fake({ write: 'ignored' }));
    assert.equal(item(ignored, P1).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(ignored, P1).detail, /a later read still shows the previous value/);
    const st = await doStop(['--id', P1, '--execute'], fake({ write: 'st' }));
    assert.match(item(st, P1).detail, /st is 2001, not 0/);
    const strange = await doStop(['--id', P1, '--execute'], fake({ write: 'strange' }));
    assert.match(item(strange, P1).detail, /"error_list", which this command has no evidence how to read/);
    for (const r of [refuse, lost, empty, ignored, st, strange]) { assert.equal(postCount(r.platform), 1); assert.ok(balanced(r)); }
});

test('stop, a wall: INDETERMINATE, exit 76, nothing read afterwards; a login that is gone: exit 77; the page cannot start the request: FAILED notSent, platformWrites 0', async () => {
    const wall = await doStop(['--id', P1, '--execute'], fake({ write: 'wall' }));
    assert.equal(wall.code, 76);
    assert.equal(item(wall, P1).outcome, 'INDETERMINATE');
    assert.equal(wall.platform.log.at(-1), `POST ${CTRL}`);
    const login = await doStop(['--id', P1, '--execute'], fake({ write: 'login' }));
    assert.equal(login.code, 77);
    const unsent = await doStop(['--id', P1, '--execute'], fake({ write: 'unsent' }));
    assert.equal(unsent.code, 1);
    assert.equal(item(unsent, P1).notSent, true);
    assert.equal(unsent.json().platformWrites, 0);
    for (const r of [wall, login, unsent]) assert.ok(balanced(r));
});

test('stop, the approved state: --from and an agreement guard the write; a plan that no longer reads it is STATE_CONFLICT and nothing is sent for it', async () => {
    const p = fake();
    const ok = await doStop(['--id', P1, '--from', 'delivering', '--execute'], p);
    assert.equal(item(ok, P1).outcome, 'VERIFIED_SUCCESS');
    const p2 = fake();
    const drift = await doStop(['--id', `${P1},${planId(6)}`, '--from', 'stopped', '--execute'], targetingFake({ groups: [group(1, [targetingPlan(1)]), group(6, [targetingPlan(6, { plan_status: 2 })])] }));
    assert.equal(item(drift, P1).outcome, 'STATE_CONFLICT');
    assert.match(item(drift, P1).detail, /approved baseline was stopped, but this target currently reads delivering/);
    assert.equal(item(drift, planId(6)).outcome, 'NO_CHANGE_NEEDED');
    assert.equal(postCount(drift.platform), 0);
    const file = agreement([{ id: P1, to: 'stopped', from: 'delivering' }, { id: planId(6), to: 'stopping', from: 'stopped' }]);
    const both = await doStop(['--agreement', file, '--execute'], targetingFake({ groups: [group(1, [targetingPlan(1)]), group(6, [targetingPlan(6, { plan_sub_status: 1, close_left_time: '1小时' })])] }));
    assert.equal(item(both, P1).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(both, planId(6)).outcome, 'NO_CHANGE_NEEDED', 'a baseline of "stopped" holds for a plan that reads "stopping"');
    assert.ok(p2.log.length === 0);
});

test('stop, the state is checked again just before the write (compare-and-set): a plan that changed after the read is skipped, not stopped', async () => {
    const p = fake();
    let reads = 0;
    const original = p.handle;
    p.handle = (payload) => {
        if (payload.url.includes('getOrienPlanList')) { reads += 1; if (reads === 2) { const plan = statusOf(p, P1); plan.plan_sub_status = 1; plan.close_left_time = '9小时'; } }
        return original(payload);
    };
    const r = await doStop(['--id', P1, '--from', 'delivering', '--execute'], p);
    assert.equal(item(r, P1).outcome, 'STATE_CONFLICT');
    assert.match(item(r, P1).detail, /state changed after approval \(approved delivering, now stopping\)/);
    assert.equal(postCount(p), 0);
});

test('stop, a list that changed shape stops the run before any write: SCHEMA_MISMATCH, nothing sent, every transport closed', async () => {
    const broken = [
        ['no list', (a) => { delete a.data.product_orien_list; }],
        ['list an object', (a) => { a.data.product_orien_list = {}; }],
        ['total a text', (a) => { a.data.total = 'many'; }],
        ['top-level total missing', (a) => { delete a.total; }],
        ['group without plans', (a) => { delete a.data.product_orien_list[0].orien_plan_list; }],
        ['plans an object', (a) => { a.data.product_orien_list[0].orien_plan_list = {}; }],
        ['an empty plan', (a) => { a.data.product_orien_list[0].orien_plan_list = [{}]; }],
        ['plan without an id', (a) => { delete a.data.product_orien_list[0].orien_plan_list[0].plan_id; }],
        ['plan id not exact', (a) => { a.data.product_orien_list[0].orien_plan_list[0].plan_id = 4000000000000000001; }],
        ['plan_status missing', (a) => { delete a.data.product_orien_list[0].orien_plan_list[0].plan_status; }],
        ['plan_status a word', (a) => { a.data.product_orien_list[0].orien_plan_list[0].plan_status = 'running'; }],
        ['more groups than the total', (a) => { a.data.total = 0; }],
        ['the same plan twice', (a) => { const g = a.data.product_orien_list[0]; g.orien_plan_list.push({ ...g.orien_plan_list[0] }); }],
        ['close_left_time an object', (a) => { a.data.product_orien_list[0].orien_plan_list[0].close_left_time = {}; }],
    ];
    for (const [label, mutate] of broken) {
        const p = fake();
        p.override = (payload, url) => {
            if (url.pathname !== TARGETING.path) return undefined;
            const a = JSON.parse(listAnswer(payload, p.groups, TARGETING).text);
            mutate(a);
            return answered(payload, a);
        };
        const r = await doStop(['--id', P1, '--execute'], p);
        assert.equal(r.code, 1, label);
        assert.match(r.err, /SCHEMA_MISMATCH/, label);
        assert.equal(postCount(p), 0, label);
        assert.ok(balanced(r), label);
    }
});

test('stop, a login answer or a platform error on the list read stops the run: nothing is written', async () => {
    const login = fake();
    login.override = (payload, url) => (url.pathname === TARGETING.path ? answered(payload, { st: 10008, code: 10008, msg: '登录信息已失效，请重新登录', data: null }) : undefined);
    const l = await doStop(['--id', P1, '--execute'], login);
    assert.equal(l.code, 77);
    const error = fake();
    error.override = (payload, url) => (url.pathname === TARGETING.path ? answered(payload, { st: 5, code: 5, msg: '系统繁忙', data: null }) : undefined);
    const e = await doStop(['--id', P1, '--execute'], error);
    assert.equal(e.code, 1);
    assert.match(e.err, /系统繁忙/);
    assert.equal(postCount(login) + postCount(error), 0);
    assert.ok(balanced(l) && balanced(e));
});

test('another login: exit 79 and nothing else is sent', async () => {
    const p = fake();
    p.shop = '9100000000000002';
    const r = await doStop(['--id', P1, '--execute', '--expect-shop-id', SHOP], p);
    assert.equal(r.code, 79);
    assert.deepEqual(p.log, ['GET /index/getUser']);
});

test('stop, usage errors come before any transport is made', async () => {
    const hundredOne = Array.from({ length: 101 }, (_, i) => planId(i + 1)).join(',');
    const bad = [
        [], ['--id', 'abc'], ['--id', '007'], ['--id', `${P1},${P1}`], ['--id', hundredOne], ['--id', P1, '--from', 'running'], ['--id', P1, '--from', 'constructor'], ['--id', P1, '--max-pages', '0'],
        ['--id', P1, '--max-pages', 'x'], ['--id', P1, '--transport', 'http'], ['--id', P1, '--agreement', '/nonexistent.json'], ['--agreement', '/nonexistent.json'],
        ['--agreement', agreement([{ id: P1, to: 'deleted' }])], ['--agreement', agreement([{ id: P1, to: 'stopped', from: 'gone' }])], ['--id', P1, '--bogus'],
    ];
    for (const argv of bad) {
        const p = fake();
        const r = await doStop(argv, p);
        assert.equal(r.code, 2, argv.join(' ').slice(0, 80));
        assert.equal(r.made, 0);
        assert.deepEqual(p.log, []);
    }
    const hundred = Array.from({ length: 100 }, (_, i) => planId(i + 1)).join(',');
    const ok = await doStop(['--id', hundred], targetingFake({ groups: Array.from({ length: 100 }, (_, i) => group(i + 1, [targetingPlan(i + 1)])) }));
    assert.equal(ok.code, 0, ok.err.slice(0, 200));
    assert.equal(ok.json().request.body.plan_id.split(',').length, 100, 'a hundred plans in one request: the page\'s own limit');
});

// ------------------------------------------------------------------------------------------------------------------ resume

test('resume, a real write: a plan waiting to stop goes on delivering; VERIFIED_SUCCESS; the request is CancelStop (2)', async () => {
    const p = fake();
    const r = await doResume(['--id', P3, '--execute'], p);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(p.writes[0].body, { action: 2, plan_id: P3 });
    assert.equal(item(r, P3).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r, P3).currentValue, 'stopping');
    assert.equal(statusOf(p, P3).close_left_time, '');
});

test('resume, delivering needs no change; a stopped plan and a migrated plan are blocked with the reason', async () => {
    const p = fake();
    const r = await doResume(['--id', `${P1},${P2},${P4}`, '--execute'], p);
    assert.equal(item(r, P1).outcome, 'NO_CHANGE_NEEDED');
    assert.match(item(r, P2).detail, /a stopped plan cannot be resumed: the page offers only 删除 and 复制计划/);
    assert.match(item(r, P4).detail, /migrate_status is 0/);
    assert.equal(postCount(p), 0);
});

test('resume, the platform does not do it (a stopped plan slips through the read): it names the plan in failed_plan_id — FAILED, exit 1', async () => {
    const p = fake();
    const original = p.handle;
    let first = true;
    p.handle = (payload) => {
        const out = original(payload);
        if (payload.url.includes('getOrienPlanList') && first) { first = false; statusOf(p, P3).plan_status = 2; return out; }
        return out;
    };
    const r = await doResume(['--id', P3, '--execute'], p);
    assert.equal(r.code, 1);
    assert.equal(item(r, P3).outcome, 'FAILED');
});

// ------------------------------------------------------------------------------------------------------------------ delete

test('delete, a stopped plan: ONE write (Del, 3), the whole list read again, the plan is gone — VERIFIED_SUCCESS; restore is empty on purpose', async () => {
    const p = fake();
    const r = await doDelete(['--id', P2, '--execute'], p);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(p.writes[0].body, { action: 3, plan_id: P2 });
    assert.equal(item(r, P2).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r, P2).observedValue, null);
    assert.equal(statusOf(p, P2), undefined);
    const res = r.json();
    assert.deepEqual(res.restore, []);
    assert.match(res.notes.join(), /restore is empty on purpose \(restorable: false\)/);
    assert.match(res.request.body.plan_id, new RegExp(P2));
});

test('delete, only a stopped plan: delivering, waiting-to-stop and migrated plans are blocked, and a stop is not a delete', async () => {
    const p = fake();
    const r = await doDelete(['--id', `${P1},${P3},${P4},${P2}`, '--execute'], p);
    assert.match(item(r, P1).detail, /the page offers 删除 only for a stopped plan \(this one is delivering\)/);
    assert.match(item(r, P3).detail, /this one is stopping/);
    assert.match(item(r, P4).detail, /migrate_status is 0/);
    assert.equal(item(r, P2).outcome, 'VERIFIED_SUCCESS');
    assert.equal(p.writes[0].body.plan_id, P2);
    assert.ok(statusOf(p, P1) && statusOf(p, P3), 'the plans that were not stopped are still there');
});

test('delete, accepted but the plan is still listed: ACCEPTED_UNVERIFIED (never a success); the platform names it as failed: FAILED', async () => {
    const ignored = await doDelete(['--id', P2, '--execute'], fake({ write: 'ignored' }));
    assert.equal(item(ignored, P2).outcome, 'ACCEPTED_UNVERIFIED');
    assert.equal(ignored.code, 1);
    const partial = await doDelete(['--id', P2, '--execute'], fake({ write: 'partial' }));
    assert.equal(item(partial, P2).outcome, 'FAILED');
});

test('delete, the read-back cannot prove absence when the list read was cut short: ACCEPTED_UNVERIFIED with "re-read did not return this target"', async () => {
    const many = [group(2, [targetingPlan(2, { plan_status: 2 })]), ...Array.from({ length: 24 }, (_, i) => group(i + 10, [targetingPlan(i + 10)]))];
    const p = targetingFake({ groups: many });
    const r = await doDelete(['--id', P2, '--execute', '--max-pages', '1'], p);
    assert.equal(item(r, P2).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(r, P2).detail, /re-read did not return this target/);
    assert.equal(statusOf(p, P2), undefined, 'the fake did delete it: the read simply could not show it');
});

test('delete, a lost answer after the platform deleted: INDETERMINATE → the plan is absent → OBSERVED_DESIRED_STATE, never re-sent', async () => {
    const r = await doDelete(['--id', P2, '--execute'], fake({ write: 'lost' }));
    assert.equal(item(r, P2).outcome, 'OBSERVED_DESIRED_STATE');
    assert.equal(postCount(r.platform), 1);
});

test('delete, the agreement: the approved state guards it; "to" must be "deleted"', async () => {
    const p = fake();
    const drift = await doDelete(['--agreement', agreement([{ id: P2, to: 'deleted', from: 'delivering' }]), '--execute'], p);
    assert.equal(item(drift, P2).outcome, 'STATE_CONFLICT');
    assert.equal(postCount(p), 0);
    const ok = await doDelete(['--agreement', agreement([{ id: P2, to: 'deleted', from: 'stopped' }]), '--execute'], fake());
    assert.equal(item(ok, P2).outcome, 'VERIFIED_SUCCESS');
    const bad = await doDelete(['--agreement', agreement([{ id: P2, to: 'stopped' }])], fake());
    assert.equal(bad.code, 2);
});

test('delete, usage errors and cleanup: nothing is made for a usage error, and every transport of every other run is closed', async () => {
    for (const argv of [[], ['--id', 'x'], ['--id', P2, '--from', 'gone'], ['--id', P2, '--transport', 'http']]) {
        const r = await doDelete(argv, fake());
        assert.equal(r.code, 2);
        assert.equal(r.made, 0);
    }
    for (const write of ['ok', 'refuse', 'wall', 'login', 'lost', 'empty']) {
        const r = await doDelete(['--id', P2, '--execute'], fake({ write }));
        assert.equal(r.made, r.closed, write);
    }
});

// ------------------------------------------------------------------------------------------------------------------ end time

test('end time, a preview: the request is what the batch 编辑结束时间 sends; the current end time is what the list shows', async () => {
    const p = fake();
    const r = await doEnd(['--id', `${P1},${P5}`, '--end-time', '2026/12/01 08:30:00'], p);
    assert.equal(r.code, 0, r.err);
    assert.equal(postCount(p), 0);
    assert.deepEqual(r.json().request, { method: 'POST', path: EDIT, body: { end_time: '2026/12/01 08:30:00', plan_id: P1 } });
    assert.equal(item(r, P1).currentValue, '2026/12/31 23:59:59');
    assert.equal(item(r, P1).desiredValue, '2026/12/01 08:30:00');
    assert.match(item(r, P5).detail, /鹊桥 activity made cannot be stopped or edited here/);
});

test('end time, a real write: the plans\' end time is the requested text on the read-back — VERIFIED_SUCCESS; the restore is the same write with the old end time', async () => {
    const p = fake({ groups: [group(1, [targetingPlan(1)]), group(6, [targetingPlan(6, { end_time: '2027/01/15 10:00:00' })])] });
    const r = await doEnd(['--id', `${P1},${planId(6)}`, '--end-time', '2026/12/01 08:30:00', '--execute', '--expect-shop-id', SHOP], p);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(p.writes[0].body, { end_time: '2026/12/01 08:30:00', plan_id: `${P1},${planId(6)}` });
    assert.equal(statusOf(p, P1).end_time, '2026/12/01 08:30:00');
    assert.equal(item(r, P1).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(r.json().restore, [
        { targetId: P1, to: '2026/12/31 23:59:59', from: '2026/12/01 08:30:00' }, { targetId: planId(6), to: '2027/01/15 10:00:00', from: '2026/12/01 08:30:00' },
    ]);
});

test('end time, a plan whose row carries no end time reads "(none)": it can be written, the result offers no restore for it (nothing it could be written back to), and the read-back never calls it the old value', async () => {
    const p = fake({ groups: [group(1, [targetingPlan(1, { end_time: undefined })]), group(6, [targetingPlan(6, { end_time: '2027/01/15 10:00:00' })])] });
    const pre = await doEnd(['--id', `${P1},${planId(6)}`, '--end-time', '2026/12/01 08:30:00'], p);
    assert.equal(pre.code, 0, pre.err);
    assert.equal(item(pre, P1).currentValue, '(none)');
    const r = await doEnd(['--id', `${P1},${planId(6)}`, '--end-time', '2026/12/01 08:30:00', '--execute'], p);
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r, P1).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r, P1).restore, null, 'there is no value the plan could be written back to');
    assert.deepEqual(r.json().restore, [{ targetId: planId(6), to: '2027/01/15 10:00:00', from: '2026/12/01 08:30:00' }], 'only the plan that had an end time keeps its way back');
    // a platform that does not apply the write leaves the plan reading "(none)": never a success
    const ignored = await doEnd(['--id', P1, '--end-time', '2026/12/01 08:30:00', '--execute'], fake({ groups: [group(1, [targetingPlan(1, { end_time: undefined })])], write: 'ignored' }));
    assert.equal(item(ignored, P1).outcome, 'ACCEPTED_UNVERIFIED');
    assert.ok(balanced(pre) && balanced(r) && balanced(ignored));
});

test('end time, --long-term writes the page\'s fixed 长期有效 date; a plan already there needs no change', async () => {
    const p = fake({ groups: [group(1, [targetingPlan(1)]), group(6, [targetingPlan(6, { end_time: '2112/03/12 00:00:00' })])] });
    const r = await doEnd(['--id', `${P1},${planId(6)}`, '--long-term', '--execute'], p);
    assert.equal(p.writes[0].body.end_time, '2112/03/12 00:00:00');
    assert.equal(item(r, planId(6)).outcome, 'NO_CHANGE_NEEDED');
    assert.equal(item(r, P1).outcome, 'VERIFIED_SUCCESS');
});

test('end time, only delivering plans: stopped, waiting-to-stop and migrated plans are blocked', async () => {
    const p = fake();
    const r = await doEnd(['--id', `${P2},${P3},${P4},${P1}`, '--end-time', '2026/12/01 08:30:00', '--execute'], p);
    assert.match(item(r, P2).detail, /the page offers 编辑 only for a plan that is delivering \(this one is stopped\)/);
    assert.match(item(r, P3).detail, /this one is stopping/);
    assert.match(item(r, P4).detail, /migrate_status is 0/);
    assert.equal(p.writes[0].body.plan_id, P1);
});

test('end time, the platform shows the end time in another form: ACCEPTED_UNVERIFIED (never a success); a platform that does not apply it: ACCEPTED_UNVERIFIED', async () => {
    const p = fake();
    const original = p.handle;
    p.handle = (payload) => { const out = original(payload); if (payload.method === 'POST') statusOf(p, P1).end_time = '2026-12-01 08:30:00'; return out; };
    const other = await doEnd(['--id', P1, '--end-time', '2026/12/01 08:30:00', '--execute'], p);
    assert.equal(item(other, P1).outcome, 'ACCEPTED_UNVERIFIED');
    const ignored = await doEnd(['--id', P1, '--end-time', '2026/12/01 08:30:00', '--execute'], fake({ write: 'ignored' }));
    assert.equal(item(ignored, P1).outcome, 'ACCEPTED_UNVERIFIED');
});

test('end time, the agreement carries one end time for all; two different ones are refused; the flags and the agreement are not mixed', async () => {
    const one = await doEnd(['--agreement', agreement([{ id: P1, to: '2026/12/01 08:30:00', from: '2026/12/31 23:59:59' }])], fake());
    assert.equal(one.code, 0, one.err);
    assert.equal(one.json().request.body.end_time, '2026/12/01 08:30:00');
    const two = await doEnd(['--agreement', agreement([{ id: P1, to: '2026/12/01 08:30:00' }, { id: planId(2), to: '2026/12/02 08:30:00' }])], fake());
    assert.equal(two.code, 2);
    const mixed = await doEnd(['--agreement', agreement([{ id: P1, to: '2026/12/01 08:30:00' }]), '--end-time', '2026/12/01 08:30:00'], fake());
    assert.equal(mixed.code, 2);
    const drift = await doEnd(['--agreement', agreement([{ id: P1, to: '2026/12/01 08:30:00', from: '2027/01/01 00:00:00' }]), '--execute'], fake());
    assert.equal(item(drift, P1).outcome, 'STATE_CONFLICT');
});

test('end time, the time is checked against the page\'s rule in Beijing time before anything is made: not before 00:00:01 of the next day; the date must exist; the form is exact', async () => {
    // now = 2026-10-10 12:00 Beijing, so the earliest end is 2026/10/11 00:00:01
    const refuse = ['2026/10/10 23:59:59', '2026/10/11 00:00:00', '2026/13/01 00:00:00', '2026/02/30 00:00:00', '2026/10/12 24:00:00', '2026/10/12 12:60:00', '2026-10-12 12:00:00', '2026/10/12', '2026/10/12 12:00', ' 2026/10/12 12:00:00', '', '2026/10/12 12:00:00 '];
    for (const t of refuse) {
        const p = fake();
        const r = await doEnd(['--id', P1, '--end-time', t], p);
        assert.equal(r.code, 2, JSON.stringify(t));
        assert.equal(r.made, 0);
    }
    for (const t of ['2026/10/11 00:00:01', '2026/10/12 12:00:00', '2030/02/28 23:59:59']) {
        const r = await doEnd(['--id', P1, '--end-time', t], fake());
        assert.equal(r.code, 0, `${t}: ${r.err}`);
    }
    for (const argv of [['--id', P1], ['--id', P1, '--end-time', '2026/12/01 08:30:00', '--long-term'], ['--long-term'], ['--end-time', '2026/12/01 08:30:00']]) {
        const r = await doEnd(argv, fake());
        assert.equal(r.code, 2, argv.join(' '));
        assert.equal(r.made, 0);
    }
});

test('--help of the four commands states the platform function, what changes and what is not verified', () => {
    assert.match(stop.help, /^dy buyin plan-targeting-stop — .*\(WRITE: a preview unless --execute\)/);
    assert.match(stop.help, /ctrlOrienPlan, action Stop/);
    assert.match(stop.help, /It is not a delete/);
    assert.match(resume.help, /^dy buyin plan-targeting-resume — .*\(WRITE: a preview unless --execute\)/);
    assert.match(resume.help, /ctrlOrienPlan, action CancelStop/);
    assert.match(del.help, /^dy buyin plan-targeting-delete — DELETE .*CANNOT BE UNDONE \(WRITE: a preview unless --execute\)/);
    assert.match(del.help, /Pausing is not deleting/);
    assert.match(endTime.help, /^dy buyin plan-targeting-end-time — .*\(WRITE: a preview unless --execute\)/);
    assert.match(endTime.help, /editOrienPlan/);
    for (const m of [stop, resume, del, endTime]) assert.match(m.help, /Not verified/);
    assertWriteHelp(stop.help, 'plan-targeting-stop');
    assertWriteHelp(resume.help, 'plan-targeting-resume');
    assertWriteHelp(del.help, 'plan-targeting-delete');
    assertWriteHelp(endTime.help, 'plan-targeting-end-time');
});

// ------------------------------------------------------------------------------------------------------------------ the plans the page's words say an action reaches
// The confirm of the BATCH stop (「即将停止所选商品的所有定向计划」) and of the batch end-time edit (「结束时间将对所选商品全部「投放中」的佣金策略…」) speaks of the selected PRODUCTS' plans, while the request
// names plan ids only. So the two commands read the product's other plans (the ones --id does not name), print them and watch them.

const FA = planId(21);
const FB = planId(22);
const FC = planId(23);
const FD = planId(24);
const family = (over = {}, plans = [targetingPlan(21), targetingPlan(22), targetingPlan(23, { plan_status: 2 })]) => targetingFake({ groups: [group(21, plans)], ...over });
const planOfFamily = (p, id) => p.groups[0].plans.find((x) => x.plan_id === id);
const ACTIONS = [
    ['stop', doStop, [], /即将停止所选商品的所有定向计划/],
    ['end time', doEnd, ['--end-time', '2026/12/01 10:00:00'], /结束时间将对所选商品全部「投放中」的佣金策略…/],
];

test('stop and end time, a preview: the product\'s other plans are read and listed (counts and the page\'s words; their ids in `siblings`), the request names only the plan given, nothing is written', async () => {
    for (const [name, doIt, more, words] of ACTIONS) {
        const p = family();
        const r = await doIt(['--id', FA, ...more], p);
        assert.equal(r.code, 0, `${name}: ${r.err}`);
        assert.equal(postCount(p), 0, name);
        assert.deepEqual(p.log, ['GET /api/plan/targeting/getOrienPlanList'], name);
        const res = r.json();
        assert.match(item(r, FA).detail, words, name);
        assert.match(item(r, FA).detail, /but the request names only this plan; the product has 2 other plan\(s\) not named here \(1 delivering, 1 stopped; their ids are in "siblings" of this result\)/, name);
        assert.match(item(r, FA).detail, /a change on them is reported as CHANGED_WITH_SIDE_EFFECT \(name them with --id if they are meant too\)/, name);
        assert.deepEqual(res.siblings, {
            [FA]: { plans: [{ planId: FB, state: 'delivering', endTime: '2026/12/31 23:59:59' }, { planId: FC, state: 'stopped', endTime: '2026/12/31 23:59:59' }], hidden: false, productUnknown: false },
        }, name);
        assert.match(res.readNotes.join('\n'), /sibling plans \(the other plans of the named plans' products\): 2 watched/, name);
        assert.match(res.request.body.plan_id, new RegExp(`^${FA}$`), 'the request names the plan given and no other');
        assert.ok(balanced(r), name);
    }
});

test('a target that nothing would be sent for (already stopped; not delivering, so blocked) says nothing about what the write could reach', async () => {
    for (const [name, doIt, more] of ACTIONS) {
        const gone = family({}, [targetingPlan(21, { plan_status: 2 }), targetingPlan(22)]);
        const r = await doIt(['--id', FA, ...more], gone);
        assert.doesNotMatch(item(r, FA).detail, /the page's confirm for this batch action/, name);
        assert.equal(postCount(gone), 0, name);
    }
});

test('stop and end time, a platform that applies the action to EVERY delivering plan of the product: the plan named is done, but the sibling moved — CHANGED_WITH_SIDE_EFFECT, exit 1, never a clean success', async () => {
    for (const [name, doIt, more] of ACTIONS) {
        const p = family({ productWide: true });
        const r = await doIt(['--id', FA, ...more, '--execute'], p);
        assert.equal(r.code, 1, `${name}: ${r.err}`);
        assert.equal(r.json().overall, 'UNCERTAIN', name);
        assert.equal(item(r, FA).outcome, 'CHANGED_WITH_SIDE_EFFECT', name);
        assert.match(item(r, FA).detail, /this write ALSO changed 1 field\(s\) that were not part of it — siblings: /, name);
        assert.ok(item(r, FA).detail.includes(`${FB}=`), `${name}: the moved sibling is named`);
        assert.equal(postCount(p), 1, name);
        if (name === 'stop') assert.equal(planOfFamily(p, FB).plan_sub_status, 1, 'the sibling really was stopped by the platform');
        else assert.equal(planOfFamily(p, FB).end_time, '2026/12/01 10:00:00', 'the sibling really got the end time');
        assert.equal(planOfFamily(p, FC).plan_status, 2, 'a stopped plan stays stopped');
        assert.ok(balanced(r), name);
    }
});

test('stop and end time, a platform that applies the action to the plans named only: VERIFIED_SUCCESS, and the detail says the siblings were checked unchanged', async () => {
    for (const [name, doIt, more] of ACTIONS) {
        const p = family();
        const r = await doIt(['--id', FA, ...more, '--execute'], p);
        assert.equal(r.code, 0, `${name}: ${r.err}`);
        assert.equal(item(r, FA).outcome, 'VERIFIED_SUCCESS', name);
        assert.match(item(r, FA).detail, /Checked unchanged: .*siblings/, name);
        assert.equal(planOfFamily(p, FB).end_time, '2026/12/31 23:59:59', 'the sibling was not touched');
        assert.ok(balanced(r), name);
    }
});

test('the siblings include the plans a product hides behind "load more": the product of a named plan is opened (one more list request) and the hidden plan is watched like the others', async () => {
    for (const [name, doIt, more] of ACTIONS) {
        const plans = [targetingPlan(21), targetingPlan(22), targetingPlan(23), targetingPlan(24)]; // the list shows three of the four
        const p = family({ productWide: true }, plans);
        const r = await doIt(['--id', FA, ...more, '--execute'], p);
        assert.equal(p.reads.filter((q) => q.product_ids === productIdOf(21)).length, 2, `${name}: the product was asked for with product_ids, at the plan-time read and again at the read-back`);
        const sibs = r.json().siblings[FA];
        assert.deepEqual(sibs.plans.map((x) => x.planId), [FB, FC, FD], `${name}: the hidden fourth plan is one of the siblings`);
        assert.equal(sibs.hidden, false, name);
        assert.equal(item(r, FA).outcome, 'CHANGED_WITH_SIDE_EFFECT', name);
        assert.ok(item(r, FA).detail.includes(`${FD}=`), `${name}: the hidden plan's move is named`);
        assert.ok(balanced(r), name);
    }
});

test('the plans a run names are not siblings — a run that names both plans of a product is not a side effect, a third plan that moves is one for each, and a named plan that is blocked stays out of the watch', async () => {
    for (const [name, doIt, more] of ACTIONS) {
        const both = family({ productWide: true }, [targetingPlan(21), targetingPlan(22)]);
        const r = await doIt(['--id', `${FA},${FB}`, ...more, '--execute'], both);
        assert.equal(r.code, 0, `${name}: ${r.err}`);
        assert.deepEqual([item(r, FA).outcome, item(r, FB).outcome], ['VERIFIED_SUCCESS', 'VERIFIED_SUCCESS'], name);
        assert.deepEqual(r.json().siblings[FA].plans, [], name);
        // a third delivering plan that is not named moves with them: each named plan reports it
        const third = family({ productWide: true }, [targetingPlan(21), targetingPlan(22), targetingPlan(24)]);
        const t = await doIt(['--id', `${FA},${FB}`, ...more, '--execute'], third);
        assert.deepEqual([item(t, FA).outcome, item(t, FB).outcome], ['CHANGED_WITH_SIDE_EFFECT', 'CHANGED_WITH_SIDE_EFFECT'], name);
        // a named plan that is blocked (stopped: the end-time edit is offered for a delivering plan only; the stop has nothing to do for it) is named, so never a sibling:
        // the read-back (which asks only for the plan that was sent) and the plan-time read see the same siblings
        const blocked = family({}, [targetingPlan(21), targetingPlan(23, { plan_status: 2 })]);
        const b = await doIt(['--id', `${FA},${FC}`, ...more, '--execute'], blocked);
        assert.equal(item(b, FA).outcome, 'VERIFIED_SUCCESS', `${name}: no false alarm from the plan that was named but not sent`);
        assert.ok(balanced(t) && balanced(b), name);
    }
});

test('the siblings a read could not settle are said so: a product that still hides plans after the expansion limit, and a row with no product id', async () => {
    // 21 products of four plans, the first plan of each named: the list is opened for 20 products at most, so the 21st keeps its hidden plan
    const groups = Array.from({ length: 21 }, (_, i) => group(100 + i, [0, 1, 2, 3].map((k) => targetingPlan(1000 + i * 4 + k))));
    const ids = groups.map((g) => g.plans[0].plan_id);
    const p = targetingFake({ groups });
    const r = await doStop(['--id', ids.join(',')], p);
    assert.equal(r.code, 0, r.err);
    const res = r.json();
    assert.equal(res.siblings[ids[0]].hidden, false);
    assert.equal(res.siblings[ids[19]].hidden, false);
    assert.equal(res.siblings[ids[20]].hidden, true, 'the 21st product could not be opened');
    assert.match(item(r, ids[20]).detail, /the list still hides some plans of this product behind "load more" that could not be opened, so a change on them would not be seen/);
    assert.doesNotMatch(item(r, ids[0]).detail, /still hides/);
    assert.match(res.readNotes.join('\n'), /1 product\(s\) still hide plans behind "load more" that this read did not open/);
    // a row that carries no product id: its product cannot be looked for
    const noProduct = targetingFake({ groups: [group(21, [targetingPlan(21), targetingPlan(22)], { product_id: undefined })] });
    const u = await doStop(['--id', FA], noProduct);
    assert.equal(u.code, 0, u.err);
    assert.equal(u.json().siblings[FA].productUnknown, true);
    assert.match(item(u, FA).detail, /the plan's row carries no product_id, so the product's other plans cannot be looked for and a change on them would not be seen/);
});

test('resume, delete and the single-plan edit do not go looking for siblings: their confirm names the plan, and no `siblings` appears in their results', async () => {
    const gone = family({}, [targetingPlan(21, { plan_status: 2 }), targetingPlan(22)]);
    const d = await doDelete(['--id', FA], gone);
    assert.equal(d.code, 0, d.err);
    assert.equal(Object.hasOwn(d.json(), 'siblings'), false);
    const waiting = family({}, [targetingPlan(21, { plan_sub_status: 1, close_left_time: '3小时5分' }), targetingPlan(22)]);
    const re = await doResume(['--id', FA], waiting);
    assert.equal(Object.hasOwn(re.json(), 'siblings'), false);
    assert.deepEqual(waiting.log, ['GET /api/plan/targeting/getOrienPlanList']);
});

test('--help of stop and end time quotes the page\'s own words about the selected PRODUCTS and says the siblings are watched', () => {
    assert.match(stop.help, /Scope: the page's own confirm for the BATCH stop says 「即将停止所选商品的所有定向计划」/);
    assert.match(endTime.help, /Scope: the page's own confirm for this batch action says 「结束时间将对所选商品全部「投放中」的佣金策略…」/);
    for (const m of [stop, endTime]) {
        assert.match(m.help, /not known whether\s+the\s+platform\s+(applies|stops)/);
        assert.match(m.help, /CHANGED_WITH_SIDE_EFFECT\s+\(name them with --id if they are meant too\)/);
    }
    for (const m of [resume, del]) assert.doesNotMatch(m.help, /Scope: the page's own confirm/);
});
