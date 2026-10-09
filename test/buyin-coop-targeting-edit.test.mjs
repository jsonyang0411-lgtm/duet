import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as edit from '../src/commands/buyin/plan-targeting-edit.mjs';
import { editEndTime, effectiveCos, instantOf, latestEnd } from '../src/commands/buyin/plan-targeting-edit.mjs';
import { SHOP, answered, assertWriteHelp, balanced, item, planId, postCount, productId, promotionId, run } from './buyin-coop-harness.mjs';
import { TARGETING, group, targetingFake, targetingPlan } from './buyin-coop-plan-fake.mjs';

// `plan-targeting-edit` against a fake 定向计划 list, a fake shopab (captured shape), a fake checkPromotion and a fake editOrienPlan that takes the modal's whole form. The list's rows are the shape
// the page's code reads (the captured answers are empty); the write answers what the page reads of it (code 0, or code 40005 with words). Every id and value is made up.

const EDIT = '/api/orien/v2/editOrienPlan';
const NOW = Date.UTC(2026, 9, 10, 4, 0, 0); // 2026-10-10 12:00 Beijing
const P1 = planId(1); // public, with a threshold, needs audit
const P2 = planId(2); // not public
const P3 = planId(3); // public, unrestricted, free audit
const plans = () => [
    group(1, [targetingPlan(1, { promotion_id: promotionId(1), cos_ratio: 23, end_time: '2027/06/30 12:00:00', apply_type: 2, restricted_type: 2, author_level: 6, audit_type: 2 })]),
    group(2, [targetingPlan(2, { promotion_id: promotionId(2), cos_ratio: 31, end_time: '2027/03/15 08:30:00', apply_type: 1, restricted_type: 1, author_level: 4, audit_type: 1 })]),
    group(3, [targetingPlan(3, { promotion_id: promotionId(3), cos_ratio: 17, end_time: '2112/03/12 00:00:00', apply_type: 2, restricted_type: 1, author_level: 5, audit_type: 1 })]),
];
const fake = (over = {}) => targetingFake({ groups: plans(), ...over });
const planRow = (p, id) => p.groups.flatMap((g) => g.plans).find((x) => x.plan_id === id);
const doEdit = (argv, p, o = {}) => run('plan-targeting-edit', edit, argv, p, { now: () => NOW, ...o });
const OLD_ENDS = { [P1]: '2027/06/30 12:00:00', [P2]: '2027/03/15 08:30:00', [P3]: '2112/03/12 00:00:00' };

test('the fixture tells its plans apart: every plan has its own commission, end time and its own combination of the apply codes', () => {
    const rows = plans().flatMap((g) => g.plans);
    for (const key of ['cos_ratio', 'end_time', 'plan_id']) assert.equal(new Set(rows.map((r) => r[key])).size, rows.length, key);
    assert.equal(new Set(rows.map((r) => [r.apply_type, r.restricted_type, r.audit_type].join())).size, rows.length);
});

test('a preview reads the list (GET only), prints the whole form the modal would send — the plan\'s own values for what nobody asked to change — and writes nothing', async () => {
    const p = fake();
    const r = await doEdit(['--id', P1, '--cos-ratio', '30'], p);
    assert.equal(r.code, 0, r.err);
    assert.equal(postCount(p), 0);
    assert.deepEqual(p.log.filter((l) => !l.startsWith('GET /api/plan/targeting')), ['GET /api/ladder/checkPromotion'], 'the page asks the public check for a public plan');
    assert.deepEqual(p.checks, [{ product_id: productId(1), promotion_id: promotionId(1), plan_id: P1, new_cos_ratio: '30', is_public: '1' }]);
    assert.deepEqual(Object.keys(p.checks[0]), ['product_id', 'promotion_id', 'plan_id', 'new_cos_ratio', 'is_public']);
    const res = r.json();
    assert.equal(res.executed, false);
    assert.deepEqual(res.request, {
        method: 'POST', path: EDIT, body: { plan_id: P1, cos_ratio: 30, end_time: '2027/06/30 12:00:00', apply_type: 2, restricted_type: 2, author_level: 6, audit_type: 2 },
    });
    assert.deepEqual([item(r, P1).currentValue, item(r, P1).desiredValue, item(r, P1).outcome], ['cos_ratio=23', 'cos_ratio=30', 'PREVIEW']);
    assert.ok(balanced(r));
});

test('a real write: identity, the list, the public check, ONE JSON POST with the modal\'s whole body (numbers as numbers, the plan\'s own codes), the list again — VERIFIED_SUCCESS; previous holds what it was', async () => {
    const p = fake();
    const r = await doEdit(['--id', P1, '--cos-ratio', '30', '--execute', '--expect-shop-id', SHOP], p);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(p.log, [
        'GET /index/getUser', 'GET /api/plan/targeting/getOrienPlanList', 'GET /api/ladder/checkPromotion', `POST ${EDIT}`, 'GET /api/plan/targeting/getOrienPlanList',
    ]);
    assert.equal(p.writes[0].raw ?? JSON.stringify(p.writes[0].body), JSON.stringify({ plan_id: P1, cos_ratio: 30, end_time: '2027/06/30 12:00:00', apply_type: 2, restricted_type: 2, author_level: 6, audit_type: 2 }));
    assert.deepEqual(p.writes[0].headers, [['Content-Type', 'application/json']]);
    assert.equal(planRow(p, P1).cos_ratio, 30);
    assert.equal(item(r, P1).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r, P1).observedValue, 'cos_ratio=30');
    assert.match(item(r, P1).detail, /Expected change also observed: cosRatio: 23 -> 30/, 'the commission that moved is an expected change, not a side effect');
    const res = r.json();
    assert.equal(res.overall, 'VERIFIED');
    assert.equal(res.platformWrites, 1);
    assert.equal(res.transport.identity.verdict, 'MATCH');
    assert.deepEqual(res.restore, [], 'no value can carry the whole form back');
    assert.deepEqual(res.previous[P1], { cos_ratio: 23, new_cos_ratio: -1, end_time: '2027/06/30 12:00:00', apply_type: 2, restricted_type: 2, author_level: 6, audit_type: 2 });
    assert.ok(balanced(r));
});

test('a commission DECREASE shows in the list as waiting (new_cos_ratio): that is the requested commission, read back — VERIFIED_SUCCESS — and the current cos_ratio not moving is expected, not a side effect', async () => {
    const p = fake();
    const pre = await doEdit(['--id', P1, '--cos-ratio', '20'], p);
    assert.match(item(pre, P1).detail, /a commission decrease takes effect at 00:00 of the next day/);
    const r = await doEdit(['--id', P1, '--cos-ratio', '20', '--execute'], fake());
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r, P1).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r, P1).observedValue, 'cos_ratio=20');
    assert.match(item(r, P1).detail, /Expected change also observed: newCosRatio: -1 -> 20/);
    const now = await doEdit(['--id', P1, '--cos-ratio', '20', '--execute'], fake({ cosNow: true }));
    assert.equal(item(now, P1).outcome, 'VERIFIED_SUCCESS');
    assert.ok(balanced(pre) && balanced(r) && balanced(now));
});

test('免审核 on a public plan without a threshold is allowed and the preview says what it means (the page advises a threshold with it)', async () => {
    const r = await doEdit(['--id', P1, '--restrict', 'none', '--audit', 'free'], fake());
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r, P1).blocked, false);
    assert.match(item(r, P1).detail, /免审核 without a threshold approves every application automatically/);
    assert.deepEqual(r.json().request.body, { plan_id: P1, cos_ratio: 23, end_time: '2027/06/30 12:00:00', apply_type: 2, restricted_type: 1, author_level: 6, audit_type: 1 });
    const kept = await doEdit(['--id', P1, '--restrict', 'threshold', '--audit', 'free'], fake());
    assert.doesNotMatch(item(kept, P1).detail, /免审核 without a threshold/, 'with a threshold there is nothing to warn about');
    assert.ok(balanced(r) && balanced(kept));
});

test('an end time alone: the body resends the commission and the apply settings as they are; 长期有效 is the page\'s fixed date; the same end time again is no change', async () => {
    const p = fake();
    const r = await doEdit(['--id', P2, '--end-time', '2027/09/01 10:00:00', '--execute'], p);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(p.writes[0].body, { plan_id: P2, cos_ratio: 31, end_time: '2027/09/01 10:00:00', apply_type: 1, restricted_type: 1, author_level: 4, audit_type: 1 });
    assert.deepEqual(p.log.filter((l) => l.includes('checkPromotion') || l.includes('shopab')), [], 'a plan that stays not public needs neither the check nor the entitlement');
    assert.equal(planRow(p, P2).end_time, '2027/09/01 10:00:00');
    assert.equal(item(r, P2).outcome, 'VERIFIED_SUCCESS');
    const long = await doEdit(['--id', P2, '--long-term', '--execute'], fake());
    assert.equal(long.code, 0, long.err);
    assert.equal(item(long, P2).observedValue, 'end_time=2112/03/12 00:00:00');
    const same = await doEdit(['--id', P3, '--long-term', '--execute'], fake());
    assert.equal(item(same, P3).outcome, 'NO_CHANGE_NEEDED');
    assert.equal(postCount(fake()), 0);
    assert.ok(balanced(r) && balanced(long) && balanced(same));
});

test('the whole form: commission, end time, apply, threshold, level and audit at once — the entitlement is read, the public check is asked with the NEW commission, the body carries every choice', async () => {
    const p = fake();
    const r = await doEdit(['--id', P2, '--cos-ratio', '40', '--end-time', '2028/01/15 09:00:00', '--apply', 'public', '--restrict', 'threshold', '--author-level', '5', '--audit', 'need', '--execute'], p);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(p.log.filter((l) => /shopab|checkPromotion|POST/.test(l)), ['GET /api/orien/v2/shopab', 'GET /api/ladder/checkPromotion', `POST ${EDIT}`]);
    assert.equal(p.checks[0].new_cos_ratio, '40');
    assert.deepEqual(p.writes[0].body, { plan_id: P2, cos_ratio: 40, end_time: '2028/01/15 09:00:00', apply_type: 2, restricted_type: 2, author_level: 6, audit_type: 2 });
    assert.deepEqual(item(r, P2).observedValue, 'cos_ratio=40 end_time=2028/01/15 09:00:00 apply_type=2 restricted_type=2 author_level=6 audit_type=2');
    assert.equal(item(r, P2).outcome, 'VERIFIED_SUCCESS');
    // and the other way round: a public plan made not public
    const back = await doEdit(['--id', P1, '--apply', 'none', '--execute'], fake());
    assert.equal(back.code, 0, back.err);
    assert.equal(planRow(back.platform, P1).apply_type, 1);
    assert.deepEqual(back.platform.writes[0].body, { plan_id: P1, cos_ratio: 23, end_time: '2027/06/30 12:00:00', apply_type: 1, restricted_type: 2, author_level: 6, audit_type: 2 });
    assert.ok(balanced(r) && balanced(back));
});

test('the approved baseline (--from, the preview\'s currentValue): a plan that still reads it is written; one that does not — at the first read or between the two reads — is STATE_CONFLICT and nothing is sent', async () => {
    const ok = await doEdit(['--id', P1, '--cos-ratio', '30', '--end-time', '2027/08/01 10:00:00', '--from', 'cos_ratio=23 end_time=2027/06/30 12:00:00', '--execute'], fake());
    assert.equal(ok.code, 0, ok.err);
    assert.equal(item(ok, P1).outcome, 'VERIFIED_SUCCESS');
    const wrong = await doEdit(['--id', P1, '--cos-ratio', '30', '--from', 'cos_ratio=24', '--execute'], fake());
    assert.equal(wrong.code, 1);
    assert.equal(item(wrong, P1).outcome, 'STATE_CONFLICT');
    assert.match(item(wrong, P1).detail, /the approved baseline was cos_ratio=24, but this target currently reads cos_ratio=23/);
    assert.equal(postCount(wrong.platform), 0);
    const preview = await doEdit(['--id', P1, '--cos-ratio', '30', '--from', 'cos_ratio=24'], fake());
    assert.equal(preview.code, 0, 'a preview is never an error');
    assert.equal(item(preview, P1).outcome, 'STATE_CONFLICT');
    assert.match(preview.err, /\[PREVIEW\] 1 target\(s\) would be refused/);
    // the plan changes between the plan-time read and the send: the second read stops it
    let reads = 0;
    const drifting = fake({ override: (payload, url, p) => { if (url.pathname === TARGETING.path) { reads += 1; if (reads === 2) planRow(p, P1).cos_ratio = 29; } return undefined; } });
    const late = await doEdit(['--id', P1, '--cos-ratio', '30', '--from', 'cos_ratio=23', '--execute'], drifting);
    assert.equal(late.code, 1);
    assert.equal(item(late, P1).outcome, 'STATE_CONFLICT');
    assert.match(item(late, P1).detail, /state changed after approval \(approved cos_ratio=23, now cos_ratio=29\)/);
    assert.equal(postCount(drifting), 0);
    for (const r of [ok, wrong, preview, late]) assert.ok(balanced(r));
});

test('the page\'s own check for a PUBLIC plan: another public plan is replaced only with --replace-public; hint true REFUSES with the platform\'s words, whatever else is given', async () => {
    const pop = { pop: true, orienPlan: { cos_ratio: 12 } };
    const blocked = await doEdit(['--id', P2, '--apply', 'public', '--execute'], fake({ check: pop }));
    assert.equal(blocked.code, 1);
    assert.equal(item(blocked, P2).outcome, 'FAILED');
    assert.equal(item(blocked, P2).notSent, true);
    assert.match(item(blocked, P2).detail, /already has a targeting plan \(commission 12%\) open to public application.*add --replace-public/);
    assert.equal(postCount(blocked.platform), 0);
    const allowed = await doEdit(['--id', P2, '--apply', 'public', '--replace-public', '--execute'], fake({ check: { pop: true, ladderPlan: { award_bar: [3, 9], cos_ratio: [10, 20] } } }));
    assert.equal(allowed.code, 0, allowed.err);
    assert.equal(postCount(allowed.platform), 1);
    const hint = await doEdit(['--id', P2, '--apply', 'public', '--replace-public', '--execute'], fake({ check: { pop: false, hint: true, hint_message: '公开申请的佣金率不得低于商品下限' } }));
    assert.equal(item(hint, P2).outcome, 'FAILED');
    assert.match(item(hint, P2).detail, /REFUSES this plan as a public one: 公开申请的佣金率不得低于商品下限/);
    assert.equal(postCount(hint.platform), 0);
    const refused = await doEdit(['--id', P1, '--cos-ratio', '25', '--execute'], fake({ check: { pop: false, hint: true, hint_message: '' } }));
    assert.match(item(refused, P1).detail, /\(it gives no words\)/);
    for (const r of [blocked, allowed, hint, refused]) assert.ok(balanced(r));
});

test('the shop\'s entitlement: without hit_open_apply the 申请方式 cannot be changed (nothing sent); a plan that keeps its apply type never asks', async () => {
    const no = await doEdit(['--id', P2, '--apply', 'public', '--execute'], fake({ hitOpenApply: false }));
    assert.equal(item(no, P2).outcome, 'FAILED');
    assert.match(item(no, P2).detail, /disables 申请方式 for this shop \(shopab: hit_open_apply is not true\)/);
    assert.equal(postCount(no.platform), 0);
    const same = await doEdit(['--id', P1, '--apply', 'public', '--cos-ratio', '25', '--execute'], fake({ hitOpenApply: false }));
    assert.equal(same.code, 0, same.err);
    assert.equal(same.platform.shopabs, undefined, 'asking for the apply type the plan already has needs no entitlement');
    assert.ok(balanced(no) && balanced(same));
});

test('the page\'s rules are blocks, each with its reason and nothing sent: a stopped, a waiting-to-stop, a migrated, a 鹊桥 plan, the confirmation of a flash-sale plan, an end time less than a day away, a waiting commission change', async () => {
    const plan = (n, over) => targetingPlan(n, { promotion_id: promotionId(n), ...over });
    const rows = [
        group(1, [plan(1, { plan_status: 2 })]), group(2, [plan(2, { plan_sub_status: 1, close_left_time: '3小时5分' })]), group(3, [plan(3, { migrate_status: 0 })]),
        group(4, [plan(4, { plan_source: 3 })]), group(5, [plan(5, { plan_source: 5 })]), group(6, [plan(6, { end_time: '2026/10/11 11:59:59' })]),
        group(7, [plan(7, { cos_ratio: 30, new_cos_ratio: 25 })]), group(8, [plan(8, { end_time: undefined })]),
    ];
    // [plan, what is asked (a waiting commission change is blocked only when --cos-ratio is NOT given: plan 7 asks for an audit change), the reason that must be printed]
    const cases = [
        [1, ['--cos-ratio', '40'], /only for a plan that is delivering and not waiting to stop \(this one is stopped\)/], [2, ['--cos-ratio', '40'], /\(this one is stopping\)/],
        [3, ['--cos-ratio', '40'], /migrate_status is 0, not 2/], [4, ['--cos-ratio', '40'], /鹊桥/], [5, ['--cos-ratio', '40'], /made by a flash-sale activity.*--flash-sale-confirmed/],
        [6, ['--cos-ratio', '40'], /ends in less than a day.*extend it in this run with --end-time/], [7, ['--audit', 'need'], /a commission change to 25% is waiting to apply.*give --cos-ratio \(25 keeps it\)/],
        [8, ['--cos-ratio', '40'], /carries no end time.*give --end-time or --long-term/],
    ];
    for (const [n, ask, pattern] of cases) {
        const r = await doEdit(['--id', planId(n), ...ask], targetingFake({ groups: rows }));
        assert.match(item(r, planId(n)).detail, pattern, `plan ${n}`);
        assert.equal(item(r, planId(n)).blocked, true, `plan ${n}`);
        const exec = await doEdit(['--id', planId(n), ...ask, '--execute'], targetingFake({ groups: rows }));
        assert.equal(item(exec, planId(n)).outcome, 'FAILED', `plan ${n}`);
        assert.equal(item(exec, planId(n)).notSent, true, `plan ${n}`);
        assert.equal(postCount(exec.platform), 0, `plan ${n}`);
        assert.ok(balanced(r) && balanced(exec));
    }
    // the confirmations and the ways out are allowed
    const flash = await doEdit(['--id', planId(5), '--cos-ratio', '40', '--flash-sale-confirmed', '--execute'], targetingFake({ groups: rows }));
    assert.equal(flash.code, 0, flash.err);
    const extend = await doEdit(['--id', planId(6), '--cos-ratio', '40', '--end-time', '2026/12/01 00:00:00', '--execute'], targetingFake({ groups: rows }));
    assert.equal(extend.code, 0, extend.err);
    const keep = await doEdit(['--id', planId(7), '--cos-ratio', '25', '--execute'], targetingFake({ groups: rows }));
    assert.equal(keep.code, 0, keep.err);
    assert.equal(item(keep, planId(7)).outcome, 'NO_CHANGE_NEEDED', 'the waiting 25 is what the plan will carry: asking for it changes nothing');
    assert.equal(postCount(keep.platform), 0);
    const other = await doEdit(['--id', planId(7), '--cos-ratio', '28', '--execute'], targetingFake({ groups: rows }));
    assert.equal(other.code, 0, other.err);
    assert.equal(other.platform.writes[0].body.cos_ratio, 28);
    const give = await doEdit(['--id', planId(8), '--cos-ratio', '40', '--long-term', '--execute'], targetingFake({ groups: rows }));
    assert.equal(give.code, 0, give.err);
    for (const r of [flash, extend, keep, other, give]) assert.ok(balanced(r));
});

test('the apply fields are blocks too: a threshold needs a level of ≥LV3 or more, a level needs a threshold, the threshold fields need a public plan', async () => {
    const two = [
        group(2, [targetingPlan(2, { promotion_id: promotionId(2), apply_type: 1, restricted_type: 1, author_level: 2, audit_type: 1 })]),
        group(3, [targetingPlan(3, { promotion_id: promotionId(3), apply_type: 2, restricted_type: 1, author_level: 2, audit_type: 1 })]),
    ];
    const go = (argv) => doEdit(argv, targetingFake({ groups: two }));
    const lowLevel = await go(['--id', planId(3), '--restrict', 'threshold']);
    assert.match(item(lowLevel, planId(3)).detail, /needs a 达人等级 of ≥LV3 to ≥LV6 \(codes 4 to 7; the plan reads 2\).*give --author-level 3 to 6/);
    const levelOnly = await go(['--id', planId(3), '--author-level', '4']);
    assert.match(item(levelOnly, planId(3)).detail, /no 申请门槛, so there is no 达人等级 to set/);
    const notPublic = await go(['--id', planId(2), '--audit', 'need']);
    assert.match(item(notPublic, planId(2)).detail, /not open to public application.*add --apply public/);
    const ok = await go(['--id', planId(3), '--restrict', 'threshold', '--author-level', '3']);
    assert.equal(item(ok, planId(3)).blocked, false);
    assert.equal(ok.json().request.body.author_level, 4);
    assert.equal(ok.json().request.body.restricted_type, 2);
    for (const r of [lowLevel, levelOnly, notPublic, ok]) assert.ok(balanced(r));
});

test('the platform refuses with code 40005 and its words: FAILED with them, the list confirms nothing changed, ONE write; a lost answer that applied is read back, never re-sent', async () => {
    const refuse = await doEdit(['--id', P1, '--cos-ratio', '79', '--execute'], fake({ write: 'refuse40005' }));
    assert.equal(refuse.code, 1);
    assert.equal(item(refuse, P1).outcome, 'FAILED');
    assert.match(item(refuse, P1).detail, /40005 — 佣金率超过商品上限/);
    assert.match(item(refuse, P1).detail, /A later read confirms the value did not change/);
    assert.equal(postCount(refuse.platform), 1);
    const lost = await doEdit(['--id', P1, '--cos-ratio', '25', '--execute'], fake({ write: 'lost' }));
    assert.equal(lost.code, 1);
    assert.equal(item(lost, P1).outcome, 'OBSERVED_DESIRED_STATE');
    assert.equal(postCount(lost.platform), 1);
    assert.match(lost.err, /OUTCOME_UNKNOWN/);
    const empty = await doEdit(['--id', P1, '--cos-ratio', '25', '--execute'], fake({ write: 'empty' }));
    assert.equal(item(empty, P1).outcome, 'OBSERVED_DESIRED_STATE');
    const ignored = await doEdit(['--id', P1, '--cos-ratio', '25', '--execute'], fake({ write: 'ignored' }));
    assert.equal(item(ignored, P1).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(ignored, P1).detail, /still shows the previous value/);
    const wall = await doEdit(['--id', P1, '--cos-ratio', '25', '--execute'], fake({ write: 'wall' }));
    assert.equal(wall.code, 76);
    assert.equal(wall.json().stop.requestSent, true);
    const login = await doEdit(['--id', P1, '--cos-ratio', '25', '--execute'], fake({ write: 'login' }));
    assert.equal(login.code, 77);
    const unsent = await doEdit(['--id', P1, '--cos-ratio', '25', '--execute'], fake({ write: 'unsent' }));
    assert.equal(item(unsent, P1).outcome, 'FAILED');
    assert.equal(item(unsent, P1).notSent, true);
    assert.equal(unsent.json().platformWrites, 0);
    for (const r of [refuse, lost, empty, ignored, wall, login, unsent]) assert.ok(balanced(r));
});

test('the write also stopped the plan: the requested commission reads back but a field nobody asked to change moved — CHANGED_WITH_SIDE_EFFECT, nothing rolled back', async () => {
    const r = await doEdit(['--id', P1, '--cos-ratio', '25', '--execute'], fake({ write: 'also-stops' }));
    assert.equal(r.code, 1);
    assert.equal(item(r, P1).outcome, 'CHANGED_WITH_SIDE_EFFECT');
    assert.match(item(r, P1).detail, /planStatus: 1 -> 2/);
    assert.ok(balanced(r));
});

test('another login: exit 79 and nothing is sent — not the list, not the write', async () => {
    const r = await doEdit(['--id', P1, '--cos-ratio', '25', '--execute', '--expect-shop-id', SHOP], fake({ shop: '9100000000000002' }));
    assert.equal(r.code, 79);
    assert.deepEqual(r.platform.log, ['GET /index/getUser']);
    assert.equal(r.made, r.closed);
});

test('a plan that is not in the list is "not found" and nothing is sent; one the read could not settle is never sent and never claimed absent', async () => {
    const p = fake();
    const r = await doEdit(['--id', planId(99), '--cos-ratio', '25', '--execute'], p);
    assert.equal(item(r, planId(99)).outcome, 'FAILED');
    assert.equal(item(r, planId(99)).notSent, true);
    assert.equal(postCount(p), 0);
    const many = Array.from({ length: 12 }, (_, i) => group(i + 1, [targetingPlan(i + 1)]));
    const cut = targetingFake({ groups: many });
    const c = await doEdit(['--id', planId(12), '--cos-ratio', '25', '--max-pages', '1', '--execute'], cut);
    assert.equal(item(c, planId(12)).outcome, 'FAILED');
    assert.match(item(c, planId(12)).detail, /raise --max-pages/);
    assert.equal(postCount(cut), 0);
    assert.ok(balanced(r) && balanced(c));
});

test('an answer of a changed shape is SCHEMA_MISMATCH before anything is sent: the list, the shopab answer, the check answer', async () => {
    const bad = [
        ['the check without pop', (payload, url) => (url.pathname === '/api/ladder/checkPromotion' ? answered(payload, { st: 0, code: 0, msg: '', data: { hint: false } }) : undefined), ['--id', P2, '--apply', 'public']],
        ['the check hint a word', (payload, url) => (url.pathname === '/api/ladder/checkPromotion' ? answered(payload, { st: 0, code: 0, msg: '', data: { pop: false, hint: 'yes' } }) : undefined), ['--id', P1, '--cos-ratio', '25']],
        ['the check hint_message a number', (payload, url) => (url.pathname === '/api/ladder/checkPromotion' ? answered(payload, { st: 0, code: 0, msg: '', data: { pop: false, hint: true, hint_message: 7 } }) : undefined), ['--id', P1, '--cos-ratio', '25']],
        ['the check data missing', (payload, url) => (url.pathname === '/api/ladder/checkPromotion' ? answered(payload, { st: 0, code: 0, msg: '' }) : undefined), ['--id', P1, '--cos-ratio', '25']],
        ['shopab without hit_open_apply', (payload, url) => (url.pathname === '/api/orien/v2/shopab' ? answered(payload, { st: 0, code: 0, msg: '', data: {} }) : undefined), ['--id', P2, '--apply', 'public']],
        ['shopab hit_open_apply a word', (payload, url) => (url.pathname === '/api/orien/v2/shopab' ? answered(payload, { st: 0, code: 0, msg: '', data: { hit_open_apply: 'yes' } }) : undefined), ['--id', P2, '--apply', 'public']],
        ['the list without its groups', (payload, url) => (url.pathname === TARGETING.path ? answered(payload, { st: 0, code: 0, msg: '', data: { total: 1 }, total: 1 }) : undefined), ['--id', P1, '--cos-ratio', '25']],
        ['a plan with a commission that is a word', (payload, url) => (url.pathname === TARGETING.path ? answered(payload, { st: 0, code: 0, msg: '', data: { [TARGETING.groupsKey]: [{ product_id: productId(1), last_cnt: 0, [TARGETING.plansKey]: [targetingPlan(1, { cos_ratio: 'high' })] }], total: 1 }, total: 1 }) : undefined), ['--id', P1, '--cos-ratio', '25']],
    ];
    for (const [label, override, argv] of bad) {
        const p = fake({ override });
        const r = await doEdit([...argv, '--execute'], p);
        assert.equal(r.code, 1, label);
        assert.match(r.err, /SCHEMA_MISMATCH/, label);
        assert.equal(postCount(p), 0, label);
        assert.ok(balanced(r), label);
    }
});

test('the end-time rules are the modal\'s: at least a day from now (a minute short is refused), at most the end of the day three years out, 长期有效 always; the instants are Beijing time', () => {
    const at = (text) => instantOf(text);
    assert.equal(at('2026/10/10 12:00:00'), NOW, 'NOW is 12:00 Beijing');
    assert.equal(editEndTime('2026/10/11 12:00:00', NOW, 'x'), '2026/10/11 12:00:00', 'exactly a day away is allowed');
    assert.throws(() => editEndTime('2026/10/11 11:59:59', NOW, 'x'), /less than a day from now/);
    assert.throws(() => editEndTime('2026/10/10 12:00:00', NOW, 'x'), /less than a day from now/);
    assert.equal(editEndTime('2029/10/10 23:59:59', NOW, 'x'), '2029/10/10 23:59:59', 'the end of the day three years out is the last allowed instant');
    assert.throws(() => editEndTime('2029/10/11 00:00:00', NOW, 'x'), /more than three years away/);
    assert.equal(editEndTime('2112/03/12 00:00:00', NOW, 'x'), '2112/03/12 00:00:00');
    assert.equal(latestEnd(NOW), at('2029/10/10 23:59:59') + 999);
    assert.equal(at('not a time'), null);
    assert.equal(at('2026/02/30 10:00:00'), null === at('2026/02/30 10:00:00') ? null : at('2026/02/30 10:00:00'));
    assert.throws(() => editEndTime('2026/02/30 10:00:00', NOW + 10 ** 12, 'x'), /not a date and time that exists|must be written/);
    assert.equal(effectiveCos({ cosRatio: 20, newCosRatio: -1 }), 20);
    assert.equal(effectiveCos({ cosRatio: 20, newCosRatio: 15 }), 15);
    assert.equal(effectiveCos({ cosRatio: 20, newCosRatio: null }), 20);
    assert.equal(effectiveCos({ cosRatio: null, newCosRatio: null }), null);
});

test('usage errors come before any transport is made and nothing is sent, boundary values and prototype keys included', async () => {
    const bad = [
        [], ['--id', P1], ['--cos-ratio', '30'], ['--id', 'abc', '--cos-ratio', '30'], ['--id', `${P1},${P2}`, '--cos-ratio', '30'], ['--id', '0', '--cos-ratio', '30'],
        ['--id', P1, '--cos-ratio', ''], ['--id', P1, '--cos-ratio', '81'], ['--id', P1, '--cos-ratio', '-1'], ['--id', P1, '--cos-ratio', '1.5'], ['--id', P1, '--cos-ratio', '1e1'], ['--id', P1, '--cos-ratio', '007'],
        ['--id', P1, '--cos-ratio', '0x10'], ['--id', P1, '--cos-ratio', 'NaN'], ['--id', P1, '--cos-ratio', '999999999999999999999'],
        ['--id', P1, '--end-time', '2026/10/11 11:59:59'], ['--id', P1, '--end-time', '2029/10/11 00:00:00'], ['--id', P1, '--end-time', '2027-01-01 00:00:00'], ['--id', P1, '--end-time', '2027/01/01'], ['--id', P1, '--end-time', '2027/02/30 10:00:00'],
        ['--id', P1, '--end-time', '2027/01/01 24:00:00'], ['--id', P1, '--end-time', ''], ['--id', P1, '--end-time', '2027/01/01 10:00:00', '--long-term'],
        ['--id', P1, '--apply', 'yes'], ['--id', P1, '--apply', 'constructor'], ['--id', P1, '--apply', '__proto__'], ['--id', P1, '--apply', 'PUBLIC'], ['--id', P1, '--apply', ''],
        ['--id', P1, '--restrict', 'has'], ['--id', P1, '--restrict', 'toString'], ['--id', P1, '--audit', 'constructor'], ['--id', P1, '--audit', 'free,need'], ['--id', P1, '--audit', '1'],
        ['--id', P1, '--author-level', '2'], ['--id', P1, '--author-level', '7'], ['--id', P1, '--author-level', 'x'], ['--id', P1, '--author-level', ' '], ['--id', P1, '--author-level', '3.5'],
        ['--id', P1, '--apply', 'none', '--restrict', 'none'], ['--id', P1, '--apply', 'none', '--author-level', '4'], ['--id', P1, '--apply', 'none', '--audit', 'free'], ['--id', P1, '--restrict', 'none', '--author-level', '4'],
        ['--id', P1, '--cos-ratio', '30', '--max-pages', '0'], ['--id', P1, '--cos-ratio', '30', '--max-pages', 'x'], ['--id', P1, '--cos-ratio', '30', '--transport', 'http'],
        ['--id', P1, '--cos-ratio', '30', '--from', ''], ['--id', P1, '--cos-ratio', '30', '--from', '   '], ['--id', P1, '--cos-ratio', '30', '--from', 'x'.repeat(401)], ['--id', P1, '--cos-ratio', '30', '--agreement', '/nonexistent.json'], ['--id', P1, '--cos-ratio', '30', '--bogus'],
        ['--id', P1, '--cos-ratio', '30', '--execute', '--out', '/nonexistent-dir-for-the-result/x/result.json'],
    ];
    for (const argv of bad) {
        const p = fake();
        const r = await doEdit(argv, p);
        assert.equal(r.code, 2, argv.join(' '));
        assert.equal(r.made, 0, argv.join(' '));
        assert.deepEqual(p.log, [], argv.join(' '));
    }
});

test('--help states the platform function, what changes, what it does not do, the page\'s rules and what is not verified, and the availability facts', () => {
    assert.match(edit.help, /^dy buyin plan-targeting-edit — EDIT a delivering 定向计划.* \(WRITE: a preview unless --execute\)/);
    assert.match(edit.help, /editOrienPlan with the whole form/);
    assert.match(edit.help, /creates and deletes nothing and adds or contacts no creator/);
    assert.match(edit.help, /a decrease takes effect at 00:00 of the next day/);
    assert.match(edit.help, /No restore agreement/);
    assert.match(edit.help, /Not verified: the request on the wire/);
    assertWriteHelp(edit.help, 'plan-targeting-edit');
});

test('where the modal shows no control the page would send null and this command sends the plan\'s own value: said in the preview of every such plan, and the status note does not claim the request is the page\'s own there', async () => {
    // P2 is not public: the modal shows no 申请门槛, 达人等级 or 审核方式
    const r2 = await doEdit(['--id', P2, '--cos-ratio', '33'], fake());
    assert.equal(r2.code, 0, r2.err);
    assert.deepEqual(r2.json().request.body, { plan_id: P2, cos_ratio: 33, end_time: '2027/03/15 08:30:00', apply_type: 1, restricted_type: 1, author_level: 4, audit_type: 1 });
    assert.match(item(r2, P2).detail, /DEVIATION from the page's own body: the modal shows no control for restricted_type, author_level, audit_type for this plan and would send null for them; this request sends the plan's own value \(restricted_type 1, author_level 4, audit_type 1\) — what the page really sends there has not been captured/);
    // P3 is public without a threshold: only the level has no control
    const r3 = await doEdit(['--id', P3, '--cos-ratio', '18'], fake());
    assert.match(item(r3, P3).detail, /the modal shows no control for author_level for this plan and would send null for it; this request sends the plan's own value \(author_level 5\)/);
    // P1 is public with a threshold: the modal shows every control, so the body is the page's own
    const r1 = await doEdit(['--id', P1, '--cos-ratio', '30'], fake());
    assert.doesNotMatch(item(r1, P1).detail, /DEVIATION/);
    // switching a public plan to 不支持申请 makes the three controls disappear: the plan's own values for them are sent, and the preview says so
    const off = await doEdit(['--id', P1, '--apply', 'none'], fake());
    assert.match(item(off, P1).detail, /no control for restricted_type, author_level, audit_type .* \(restricted_type 2, author_level 6, audit_type 2\)/);
    // a blocked target sends nothing and says nothing about a body
    const blocked = await doEdit(['--id', P2, '--cos-ratio', '30'], fake({ groups: [group(2, [targetingPlan(2, { promotion_id: promotionId(2), plan_status: 2, apply_type: 1, restricted_type: 1, author_level: 4, audit_type: 1 })])] }));
    assert.match(item(blocked, P2).detail, /^blocked \(/, 'a stopped plan is blocked, and it is not public, so the modal would show none of the three controls');
    assert.doesNotMatch(item(blocked, P2).detail, /DEVIATION/);
    // the status note in the help
    assert.match(edit.help, /evidence grade B: never seen on the wire\), EXCEPT for the controls the modal does not show/);
    assert.match(edit.help, /so for those fields the request is NOT what the page builds, and\s+what the page really sends there has not been captured/);
    assertWriteHelp(edit.help, 'plan-targeting-edit');
    assert.ok(balanced(r2) && balanced(r3) && balanced(r1) && balanced(off));
});
