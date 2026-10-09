import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as del from '../src/commands/buyin/plan-stepped-delete.mjs';
import * as settings from '../src/commands/buyin/plan-stepped-settings.mjs';
import { SHOP, answered, assertWriteHelp, balanced, item, planId, postCount, productId, promotionId, run } from './buyin-coop-harness.mjs';
import { STEPPED, group, listAnswer, steppedFake, steppedPlan } from './buyin-coop-plan-fake.mjs';

// The two stepped-plan writes (delete, settings) against a fake 阶梯计划 list and fake delLadderPlan / editPromotion / checkPromotion. The list answers the shape the page's code reads
// (the captured answers are empty); the write answers carry code 0 and nothing else, as the page reads them. Every id and value is made up.

const S1 = planId(1); // delivering, public with a threshold
const S2 = planId(2); // stopped
const S3 = planId(3); // delivering, migrated to the new version
const S4 = planId(4); // delivering, an exclusive plan
const S5 = planId(5); // delivering, not open to public application
const DEL = '/api/ladder/delLadderPlan';
const EDIT = '/api/ladder/editPromotion';

const groups = () => [
    group(1, [steppedPlan(1)]),
    group(2, [steppedPlan(2, { plan_status: 2 })]),
    group(3, [steppedPlan(3, { migrate_status: 0 })]),
    group(4, [steppedPlan(4, { plan_from: 2 })]),
    group(5, [steppedPlan(5, { apply_type: 1, restricted_type: 1, author_level: 2, audit_type: 1 })]),
];
const fake = (over = {}) => steppedFake({ groups: groups(), ...over });
const rowOf = (p, id) => p.groups.flatMap((g) => g.plans).find((x) => x.plan_id === id);
const doDel = (argv, p) => run('plan-stepped-delete', del, argv, p);
const doSet = (argv, p) => run('plan-stepped-settings', settings, argv, p);

// ------------------------------------------------------------------------------------------------------------------ delete

test('delete, a preview: the list is read (GET only), the request is printed as the page builds it, nothing is written', async () => {
    const p = fake();
    const r = await doDel(['--id', S2], p);
    assert.equal(r.code, 0, r.err);
    assert.equal(postCount(p), 0);
    assert.deepEqual(p.log, ['GET /api/plan/stepped/getSteppedPlanList']);
    assert.deepEqual(p.reads[0], { uid: '', product_info: '', expire_time: '3', plan_status: '0', apply_type: '0', page: '1', page_size: '10' });
    assert.deepEqual(r.json().request, { method: 'POST', path: DEL, body: { plan_id: S2 } });
    assert.deepEqual([item(r, S2).currentValue, item(r, S2).desiredValue, item(r, S2).outcome], ['stopped', 'deleted', 'PREVIEW']);
    assert.match(item(r, S2).detail, /deleting it cannot be undone/);
    assert.ok(balanced(r));
});

test('delete, a real write: identity, ONE POST with the JSON header, the whole list read again without the plan — VERIFIED_SUCCESS; restore is empty on purpose', async () => {
    const p = fake();
    const r = await doDel(['--id', S2, '--execute', '--expect-shop-id', SHOP], p);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(p.log, ['GET /index/getUser', 'GET /api/plan/stepped/getSteppedPlanList', `POST ${DEL}`, 'GET /api/plan/stepped/getSteppedPlanList']);
    assert.deepEqual(p.writes[0].body, { plan_id: S2 });
    assert.deepEqual(p.writes[0].headers, [['Content-Type', 'application/json']]);
    assert.equal(rowOf(p, S2), undefined);
    assert.equal(item(r, S2).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(r.json().restore, []);
    assert.match(r.json().notes.join(), /restore is empty on purpose \(restorable: false\)/);
    assert.equal(r.json().transport.identity.verdict, 'MATCH');
    assert.ok(balanced(r));
});

test('delete, only a stopped plan (a stepped plan has no stop on the page): a delivering plan and a migrated plan are blocked, and nothing is sent', async () => {
    const p = fake();
    const live = await doDel(['--id', S1, '--execute'], p);
    assert.equal(item(live, S1).outcome, 'FAILED');
    assert.equal(item(live, S1).notSent, true);
    assert.match(item(live, S1).detail, /the page offers 删除 only for a stopped plan \(this one is delivering\); a stepped plan has no stop on the page/);
    const migrated = await doDel(['--id', S3, '--execute'], p);
    assert.match(item(migrated, S3).detail, /migrate_status is 0, not 2/);
    assert.equal(postCount(p), 0);
});

test('delete, one plan a run: several ids or an agreement of two are usage errors before anything is made', async () => {
    for (const argv of [['--id', `${S1},${S2}`], ['--id', ''], []]) {
        const p = fake();
        const r = await doDel(argv, p);
        assert.equal(r.code, 2, argv.join(' '));
        assert.equal(r.made, 0);
        assert.deepEqual(p.log, []);
    }
});

test('delete, the platform refuses (the plan is delivering after all): FAILED with its words; accepted but still listed: ACCEPTED_UNVERIFIED; lost answer after it deleted: OBSERVED', async () => {
    const live = groups();
    const p = steppedFake({ groups: live });
    const original = p.handle;
    let first = true;
    p.handle = (payload) => { if (payload.url.includes('getSteppedPlanList') && first) { first = false; const out = original(payload); rowOf(p, S2).plan_status = 1; return out; } return original(payload); };
    const refused = await doDel(['--id', S2, '--execute'], p);
    assert.equal(item(refused, S2).outcome, 'FAILED');
    assert.match(item(refused, S2).detail, /code 2002 — 计划投放中，不能删除/);
    const ignored = await doDel(['--id', S2, '--execute'], fake({ write: 'ignored' }));
    assert.equal(item(ignored, S2).outcome, 'ACCEPTED_UNVERIFIED');
    const lost = await doDel(['--id', S2, '--execute'], fake({ write: 'lost' }));
    assert.equal(item(lost, S2).outcome, 'OBSERVED_DESIRED_STATE');
    for (const r of [refused, ignored, lost]) { assert.equal(postCount(r.platform), 1); assert.ok(balanced(r)); }
});

test('delete, wall / login / cannot-start / empty 200 / a login answer on the list read end as the framework says', async () => {
    assert.equal((await doDel(['--id', S2, '--execute'], fake({ write: 'wall' }))).code, 76);
    assert.equal((await doDel(['--id', S2, '--execute'], fake({ write: 'login' }))).code, 77);
    const unsent = await doDel(['--id', S2, '--execute'], fake({ write: 'unsent' }));
    assert.equal(item(unsent, S2).notSent, true);
    const empty = await doDel(['--id', S2, '--execute'], fake({ write: 'empty' }));
    assert.equal(item(empty, S2).outcome, 'OBSERVED_DESIRED_STATE');
    const gone = fake();
    gone.override = (payload, url) => (url.pathname === STEPPED.path ? answered(payload, { st: 10008, code: 10008, msg: '登录信息已失效，请重新登录', data: null }) : undefined);
    const l = await doDel(['--id', S2, '--execute'], gone);
    assert.equal(l.code, 77);
    assert.equal(postCount(gone), 0);
    assert.ok(balanced(l));
});

test('delete, the approved state: --from and an agreement ("to" must be "deleted") guard it', async () => {
    const p = fake();
    const drift = await doDel(['--id', S2, '--from', 'delivering', '--execute'], p);
    assert.equal(item(drift, S2).outcome, 'STATE_CONFLICT');
    assert.equal(postCount(p), 0);
    const ok = await doDel(['--id', S2, '--from', 'stopped', '--execute'], fake());
    assert.equal(item(ok, S2).outcome, 'VERIFIED_SUCCESS');
    for (const argv of [['--id', S2, '--from', 'gone'], ['--id', S2, '--from', 'stopping']]) assert.equal((await doDel(argv, fake())).code, 2);
});

test('delete, a list that changed shape stops the run before any write: SCHEMA_MISMATCH, nothing sent, every transport closed', async () => {
    const broken = [
        ['no list', (a) => { delete a.data.product_stepped_list; }],
        ['group without plans', (a) => { delete a.data.product_stepped_list[0].stepped_plan_list; }],
        ['plan_status a word', (a) => { a.data.product_stepped_list[1].stepped_plan_list[0].plan_status = 'stop'; }],
        ['cos_ratio a text', (a) => { a.data.product_stepped_list[1].stepped_plan_list[0].cos_ratio = '10'; }],
        ['award_bar a number', (a) => { a.data.product_stepped_list[1].stepped_plan_list[0].award_bar = 5; }],
        ['plan without an id', (a) => { delete a.data.product_stepped_list[1].stepped_plan_list[0].plan_id; }],
        ['total missing', (a) => { delete a.data.total; }],
    ];
    for (const [label, mutate] of broken) {
        const p = fake();
        p.override = (payload, url) => {
            if (url.pathname !== STEPPED.path) return undefined;
            const a = JSON.parse(listAnswer(payload, p.groups, STEPPED).text);
            mutate(a);
            return answered(payload, a);
        };
        const r = await doDel(['--id', S2, '--execute'], p);
        assert.equal(r.code, 1, label);
        assert.match(r.err, /SCHEMA_MISMATCH/, label);
        assert.equal(postCount(p), 0, label);
        assert.ok(balanced(r), label);
    }
});

test('delete, an empty account (the captured answers are empty: data.<groups> null and total 0): the plan is absent for certain, nothing is sent', async () => {
    const p = steppedFake({ groups: [] });
    const r = await doDel(['--id', S2, '--execute'], p);
    assert.equal(item(r, S2).outcome, 'FAILED');
    assert.equal(item(r, S2).notSent, true);
    assert.match(item(r, S2).detail, /is not in the 阶梯计划 list \(all 1 page\(s\) were read\)/);
    assert.equal(postCount(p), 0);
});

// ------------------------------------------------------------------------------------------------------------------ settings

test('settings, a preview: the request is built exactly as the 推广设置 modal builds it (threshold plan: apply 2, restricted 2, the level as code 4 to 7)', async () => {
    const p = fake();
    const r = await doSet(['--id', S1, '--author-level', '6'], p);
    assert.equal(r.code, 0, r.err);
    assert.equal(postCount(p), 0);
    // the preview masks every digit run that is not a target's id (a product or promotion id is not the plan's): what really goes out is asserted in the real-write tests
    assert.deepEqual(r.json().request, {
        method: 'POST', path: EDIT,
        body: { apply_type: 2, restricted_type: 2, author_level: 7, audit_type: 1, promotion_id: '<digits>', product_id: '<digits>', plan_id: S1 },
    });
    assert.deepEqual([item(r, S1).currentValue, item(r, S1).desiredValue], ['apply_type=2 restricted_type=2 author_level=5', 'apply_type=2 restricted_type=2 author_level=7']);
    assert.ok(balanced(r));
});

test('settings, a real write: identity, the read, ONE POST, the read-back — VERIFIED_SUCCESS; "previous" holds the old settings', async () => {
    const p = fake();
    const r = await doSet(['--id', S1, '--author-level', '6', '--execute', '--expect-shop-id', SHOP], p);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(p.log, ['GET /index/getUser', 'GET /api/plan/stepped/getSteppedPlanList', `POST ${EDIT}`, 'GET /api/plan/stepped/getSteppedPlanList']);
    assert.deepEqual(p.writes[0].headers, [['Content-Type', 'application/json']]);
    assert.deepEqual(p.writes[0].body, { apply_type: 2, restricted_type: 2, author_level: 7, audit_type: 1, promotion_id: promotionId(1), product_id: productId(1), plan_id: S1 });
    assert.equal(rowOf(p, S1).author_level, 7);
    assert.equal(item(r, S1).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(r.json().previous[S1], { apply_type: 2, restricted_type: 2, author_level: 5, audit_type: 1 });
    assert.deepEqual(r.json().restore, [], 'no scalar carries the old settings back: they are in previous');
});

test('settings, the three shapes of the modal\'s request: none, public without a threshold, public with a threshold', async () => {
    const p = fake({ groups: [group(1, [steppedPlan(1)]), group(5, [steppedPlan(5, { apply_type: 1, restricted_type: 1, author_level: 2, audit_type: 1 })])] });
    const sent = async (argv) => { const before = p.writes.length; const r = await doSet([...argv, '--execute'], p); assert.equal(r.code, 0, r.err); assert.equal(p.writes.length, before + 1); return p.writes.at(-1).body; };
    assert.deepEqual(await sent(['--id', S1, '--apply', 'none']), { apply_type: 1, author_level: 2, restricted_type: 1, audit_type: 1, promotion_id: promotionId(1), product_id: productId(1), plan_id: S1 });
    assert.deepEqual(await sent(['--id', S5, '--apply', 'public', '--restrict', 'none']), { apply_type: 2, restricted_type: 1, audit_type: 1, author_level: 2, promotion_id: promotionId(5), product_id: productId(5), plan_id: planId(5) });
    assert.deepEqual(await sent(['--id', S1, '--apply', 'public', '--restrict', 'threshold', '--author-level', '3', '--replace-public']), { apply_type: 2, restricted_type: 2, author_level: 4, audit_type: 1, promotion_id: promotionId(1), product_id: productId(1), plan_id: S1 });
});

test('settings, turning a plan public asks the page\'s own question first; another public plan of the product blocks it until --replace-public', async () => {
    const p = fake({ check: { pop: true, ladderPlan: { award_bar: [0, 90], cos_ratio: [12, 25] } } });
    const blocked = await doSet(['--id', S5, '--apply', 'public', '--restrict', 'none', '--execute'], p);
    assert.equal(item(blocked, S5).outcome, 'FAILED');
    assert.equal(item(blocked, S5).notSent, true);
    assert.match(item(blocked, S5).detail, /already has a stepped plan \(threshold 0-90 orders, commission 12% \/ 25%\) open to public application; making this plan public replaces it[^]*add --replace-public/);
    assert.equal(postCount(p), 0);
    assert.deepEqual(p.checks, [{ product_id: productId(5), promotion_id: promotionId(5), plan_id: planId(5) }]);
    const allowed = await doSet(['--id', S5, '--apply', 'public', '--restrict', 'none', '--replace-public', '--execute'], fake({ check: { pop: true, orienPlan: { cos_ratio: 30 } } }));
    assert.equal(allowed.code, 0, allowed.err);
    assert.equal(item(allowed, S5).outcome, 'VERIFIED_SUCCESS');
    assert.match(item(allowed, S5).detail, /making this one public replaces it|the platform acknowledged/);
    const free = await doSet(['--id', S5, '--apply', 'public', '--restrict', 'none', '--execute'], fake({ check: { pop: false } }));
    assert.equal(item(free, S5).outcome, 'VERIFIED_SUCCESS');
});

test('settings, the check\'s answer changed shape or is a login: the run stops before any write', async () => {
    const odd = fake();
    odd.override = (payload, url) => (url.pathname === '/api/ladder/checkPromotion' ? answered(payload, { st: 0, code: 0, msg: '', data: { pop: 'yes' } }) : undefined);
    const a = await doSet(['--id', S5, '--apply', 'public', '--restrict', 'none', '--execute'], odd);
    assert.equal(a.code, 1);
    assert.match(a.err, /SCHEMA_MISMATCH/);
    const none = fake();
    none.override = (payload, url) => (url.pathname === '/api/ladder/checkPromotion' ? answered(payload, { st: 0, code: 0, msg: '', data: null }) : undefined);
    const b = await doSet(['--id', S5, '--apply', 'public', '--restrict', 'none', '--execute'], none);
    assert.equal(b.code, 1);
    assert.equal(postCount(odd) + postCount(none), 0);
    assert.ok(balanced(a) && balanced(b));
});

test('settings, a plan that is already public is not asked and needs no change when nothing differs', async () => {
    const p = fake();
    const r = await doSet(['--id', S1, '--apply', 'public', '--restrict', 'threshold', '--author-level', '4', '--execute'], p);
    assert.equal(item(r, S1).outcome, 'NO_CHANGE_NEEDED', 'the plan reads apply 2, restricted 2, level code 5 (≥LV4)');
    assert.equal(p.checks, undefined);
    assert.equal(postCount(p), 0);
});

test('settings, the page\'s own rules are mirrored as blocks: stopped, migrated and exclusive plans; a threshold on a plan that takes no applications; a level without a threshold', async () => {
    const p = fake();
    const r = await doSet(['--id', S2, '--apply', 'none', '--execute'], p);
    assert.match(item(r, S2).detail, /the page offers 推广设置 only for a delivering plan \(this one is stopped\)/);
    const m = await doSet(['--id', S3, '--apply', 'none', '--execute'], p);
    assert.match(item(m, S3).detail, /migrate_status is 0, not 2/);
    const ex = await doSet(['--id', S4, '--apply', 'none', '--execute'], p);
    assert.match(item(ex, S4).detail, /disables 公开申请 for an exclusive plan \(plan_from 2\)/);
    const plain = await doSet(['--id', S5, '--restrict', 'threshold', '--author-level', '4', '--execute'], p);
    assert.match(item(plain, S5).detail, /the plan is not open to public application, so 申请门槛 do not apply; add --apply public/);
    const open = fake({ groups: [group(1, [steppedPlan(1, { restricted_type: 1, author_level: 2 })])] });
    const lv = await doSet(['--id', S1, '--author-level', '4', '--execute'], open);
    assert.match(item(lv, S1).detail, /the plan has no 申请门槛, so there is no 达人等级 to set; add --restrict threshold/);
    for (const x of [r, m, ex, plain, lv]) assert.equal(item(x, x.json().items[0].targetId).notSent, true);
    assert.equal(postCount(p) + postCount(open), 0);
});

test('settings, a threshold plan whose level is not one the page offers needs --author-level; the ids the page\'s request needs must be in the row', async () => {
    const odd = fake({ groups: [group(1, [steppedPlan(1, { author_level: 1 })])] });
    const a = await doSet(['--id', S1, '--restrict', 'threshold', '--execute'], odd);
    assert.match(item(a, S1).detail, /达人等级 code is 1, not one the page offers \(4 to 7\); give --author-level 3 to 6/);
    const noIds = steppedPlan(1);
    delete noIds.promotion_id;
    const b = await doSet(['--id', S1, '--author-level', '4', '--execute'], fake({ groups: [group(1, [noIds])] }));
    assert.match(item(b, S1).detail, /carries no promotion_id or product_id/);
    const noAudit = await doSet(['--id', S1, '--author-level', '4', '--execute'], fake({ groups: [group(1, [steppedPlan(1, { audit_type: null })])] }));
    assert.match(item(noAudit, S1).detail, /carries no audit_type/);
});

test('settings, the platform accepts and does not apply: ACCEPTED_UNVERIFIED; a refusal: FAILED; a lost answer: OBSERVED; a value it moved beside: reported, not a side effect', async () => {
    const ignored = await doSet(['--id', S1, '--author-level', '6', '--execute'], fake({ write: 'ignored' }));
    assert.equal(item(ignored, S1).outcome, 'ACCEPTED_UNVERIFIED');
    const refuse = await doSet(['--id', S1, '--author-level', '6', '--execute'], fake({ write: 'refuse' }));
    assert.equal(item(refuse, S1).outcome, 'FAILED');
    const lost = await doSet(['--id', S1, '--author-level', '6', '--execute'], fake({ write: 'lost' }));
    assert.equal(item(lost, S1).outcome, 'OBSERVED_DESIRED_STATE');
    const p = fake();
    const original = p.handle;
    p.handle = (payload) => { const out = original(payload); if (payload.method === 'POST') rowOf(p, S1).cos_ratio = [99, 98]; return out; };
    const side = await doSet(['--id', S1, '--author-level', '6', '--execute'], p);
    assert.equal(item(side, S1).outcome, 'CHANGED_WITH_SIDE_EFFECT');
    assert.match(item(side, S1).detail, /cosRatio: 11,21 -> 99,98/);
    // switching a threshold plan to "none" makes the modal write restricted_type 1, author_level 2 and audit_type 1: the plan's own values move with it, and they are expected
    const forced = await doSet(['--id', S5, '--apply', 'none', '--execute'], fake({ groups: [group(5, [steppedPlan(5)])] }));
    assert.equal(item(forced, S5).outcome, 'VERIFIED_SUCCESS');
    assert.match(item(forced, S5).detail, /Expected change also observed: .*restrictedType: 2 -> 1/);
    for (const r of [ignored, refuse, lost, side]) assert.ok(balanced(r));
});

test('settings, a wall, a login, and a page that cannot start the request end as the framework says', async () => {
    assert.equal((await doSet(['--id', S1, '--author-level', '6', '--execute'], fake({ write: 'wall' }))).code, 76);
    assert.equal((await doSet(['--id', S1, '--author-level', '6', '--execute'], fake({ write: 'login' }))).code, 77);
    const unsent = await doSet(['--id', S1, '--author-level', '6', '--execute'], fake({ write: 'unsent' }));
    assert.equal(item(unsent, S1).notSent, true);
    assert.equal(unsent.json().platformWrites, 0);
});

test('settings, usage errors come before any transport is made', async () => {
    const bad = [
        [], ['--id', S1], ['--id', 'x', '--apply', 'none'], ['--id', `${S1},${S2}`, '--apply', 'none'], ['--id', S1, '--apply', 'maybe'], ['--id', S1, '--apply', 'constructor'],
        ['--id', S1, '--apply', 'none', '--restrict', 'none'], ['--id', S1, '--apply', 'none', '--author-level', '4'], ['--id', S1, '--restrict', 'none', '--author-level', '4'],
        ['--id', S1, '--author-level', '2'], ['--id', S1, '--author-level', '7'], ['--id', S1, '--author-level', '3.0'], ['--id', S1, '--author-level', ''], ['--id', S1, '--restrict', 'toString'],
        ['--id', S1, '--apply', 'none', '--transport', 'http'], ['--id', S1, '--apply', 'none', '--max-pages', '0'], ['--id', S1, '--apply', 'none', '--from', 'delivering'],
    ];
    for (const argv of bad) {
        const p = fake();
        const r = await doSet(argv, p);
        assert.equal(r.code, 2, argv.join(' '));
        assert.equal(r.made, 0);
        assert.deepEqual(p.log, []);
    }
});

test('--help states the platform function, what changes, the blocks and what is not verified', () => {
    assert.match(del.help, /^dy buyin plan-stepped-delete — DELETE .*CANNOT BE UNDONE \(WRITE: a preview unless --execute\)/);
    assert.match(del.help, /api_ladder_delLadderPlan/);
    assert.match(del.help, /has no stop for a stepped plan|has no stop/);
    assert.match(settings.help, /^dy buyin plan-stepped-settings — .*\(WRITE: a preview unless --execute\)/);
    assert.match(settings.help, /api_ladder_editPromotion/);
    assert.match(settings.help, /replaces the product's\s+other public plan/);
    for (const m of [del, settings]) assert.match(m.help, /Not verified/);
    assertWriteHelp(del.help, 'plan-stepped-delete');
    assertWriteHelp(settings.help, 'plan-stepped-settings');
});
