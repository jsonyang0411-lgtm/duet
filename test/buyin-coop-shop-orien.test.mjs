import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as status from '../src/commands/buyin/coop-shop-orien-status.mjs';
import * as del from '../src/commands/buyin/coop-shop-orien-delete.mjs';
import * as cosRatio from '../src/commands/buyin/coop-shop-orien-cos-ratio.mjs';
import * as plans from '../src/commands/buyin/shop-orien-plans.mjs';
import { SHOP, answered, assertWriteHelp, balanced, item, postCount, run } from './buyin-coop-harness.mjs';
import { COS, DELETE, LIST, STATUS, coop, coopId, orienFake, rowOf } from './buyin-coop-shop-orien-fake.mjs';
import { fakeFetch, run as httpRun, sessionAt } from './http-helpers.mjs';

// The three writes on the 全店定向合作 (open / close, delete, change the commission) and the list read, against a fake platform that answers ONLY the shape the page's code reads: nothing of this family
// was ever captured. Every id, name and number is made up. A write is sent once; the read-back is the list again.

const C1 = coopId(1);
const C2 = coopId(2);
const C3 = coopId(3);
const FORM = [['Content-Type', 'application/x-www-form-urlencoded']];

const rows = () => [coop(1), coop(2, { open: 0 }), coop(3, { ad: 35 })]; // C1 open, C2 ended, C3 open with an ad commission
const fake = (over = {}) => orienFake({ plans: rows(), ...over });
const many = (n) => Array.from({ length: n }, (_, i) => coop(i + 1, { open: i % 2 }));

const doStatus = (argv, p) => run('coop-shop-orien-status', status, argv, p);
const doDelete = (argv, p) => run('coop-shop-orien-delete', del, argv, p);
const doCos = (argv, p) => run('coop-shop-orien-cos-ratio', cosRatio, argv, p);
const doPlans = (argv, p) => run('shop-orien-plans', plans, argv, p);
const agreement = (targets) => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dy-shop-orien-')), 'agreement.json');
    fs.writeFileSync(file, JSON.stringify({ targets }));
    return file;
};
const planOf = (p, id) => p.plans.find((x) => x.id === id);

/** A list answer built from the fake's state and changed by `mutate`, to test the reader against a changed shape. */
const brokenList = (mutate) => (payload, url, p) => {
    if (url.pathname !== LIST) return undefined;
    const a = { st: 0, code: 0, msg: '', data: p.plans.map(rowOf), total: p.plans.length };
    mutate(a);
    return answered(payload, a);
};

const WRITES = [
    { name: 'status', go: doStatus, args: ['--id', C1, '--to', 'closed'], path: STATUS, applied: (p) => planOf(p, C1).open === 0 },
    { name: 'delete', go: doDelete, args: ['--id', C2], path: DELETE, applied: (p) => planOf(p, C2) === undefined, target: C2 },
    { name: 'cos-ratio', go: doCos, args: ['--id', C1, '--cos-ratio', '30'], path: COS, applied: (p) => planOf(p, C1).cos === 30 },
];

// ------------------------------------------------------------------------------------------------------------------ the list request and its rows

test('the fixture tells its fields apart: the numbers of one list row are all different, and the open and ended rows both occur', () => {
    const numbersOf = (v, at = '') => (typeof v === 'number' ? [[at, v]] : v !== null && typeof v === 'object' ? Object.entries(v).flatMap(([k, x]) => numbersOf(x, `${at}.${k}`)) : []);
    for (const c of rows()) {
        const values = numbersOf(rowOf(c)).map(([, v]) => v);
        assert.equal(new Set(values).size, values.length, `two fields of one row hold the same number (${JSON.stringify(rowOf(c)).slice(0, 0)}${values.join(',')})`);
    }
    assert.deepEqual([...new Set(rows().map((c) => rowOf(c).open_status))].sort(), [0, 1]);
});

test('the list request is the tab\'s own: page, pageSize, page_size, then app_id=0, plan_type=1, an empty user_id, the three constant filters — in that order, and nothing else', async () => {
    const p = fake();
    const r = await doPlans([], p);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(p.reads[0].query, { page: '1', pageSize: '20', page_size: '20', app_id: '0', plan_type: '1', user_id: '', re_open_filter: '0', traction_benefit_filter: '0', rights_status_filter: '0' });
    assert.deepEqual(Object.keys(p.reads[0].query), ['page', 'pageSize', 'page_size', 'app_id', 'plan_type', 'user_id', 're_open_filter', 'traction_benefit_filter', 'rights_status_filter']);
    assert.equal(p.log[0], `GET ${LIST}`);
    assert.ok(balanced(r));
});

test('shop-orien-plans, the default rows carry the creator by its UID text, not its name, logo or numeric user_id; --names and --raw show what they say', async () => {
    const r = await doPlans([], fake());
    assert.equal(r.code, 0, r.err);
    const res = r.json();
    assert.equal(res.command, 'shop-orien-plans');
    assert.deepEqual([res.total, res.returned, res.complete, res.pages], [3, 3, true, 1]);
    assert.deepEqual(res.rows[0], { id: C1, userIdStr: 'uid_test_1', platform: 1128, platformName: '抖音', state: 'open', openStatus: 1, cosRatio: 21, cosRatioAd: null, hasAdCommission: false, lowCosLimit: 5 });
    assert.deepEqual([res.rows[1].state, res.rows[1].openStatus], ['closed', 0]);
    assert.deepEqual([res.rows[2].cosRatio, res.rows[2].cosRatioAd, res.rows[2].hasAdCommission], [23, 35, true]);
    assert.doesNotMatch(r.out, /测试达人|logo-|user_logo|user_name|7000000000/, 'no creator name, logo or numeric user_id by default');
    const named = await doPlans(['--names'], fake());
    assert.equal(named.json().rows[0].userName, '测试达人1');
    const raw = await doPlans(['--raw'], fake());
    assert.deepEqual(raw.json().rows[0], rowOf(coop(1)));
    assert.equal(typeof raw.json().rows[0].user_id, 'number');
    assert.ok([r, named, raw].every(balanced));
});

test('shop-orien-plans, three pages of twenty for 45 rows; --limit and --max-pages cut the read and say it is not complete; an empty list is an answer, not an error', async () => {
    const p = orienFake({ plans: many(45) });
    const r = await doPlans([], p);
    assert.deepEqual([r.json().total, r.json().returned, r.json().complete, r.json().pages], [45, 45, true, 3]);
    assert.deepEqual(p.reads.map((x) => x.query.page), ['1', '2', '3']);
    const limited = await doPlans(['--limit', '25'], orienFake({ plans: many(45) }));
    assert.deepEqual([limited.json().returned, limited.json().complete, limited.json().pages], [25, false, 2]);
    const capped = await doPlans(['--max-pages', '1'], orienFake({ plans: many(45) }));
    assert.deepEqual([capped.json().returned, capped.json().complete], [20, false]);
    const empty = await doPlans([], orienFake({ plans: [] }));
    assert.deepEqual([empty.json().returned, empty.json().complete, empty.json().rows, empty.json().total], [0, true, [], 0]);
    assert.ok([r, limited, capped, empty].every(balanced));
});

test('shop-orien-plans, a list that changed shape is SCHEMA_MISMATCH, never "no cooperation": data, total, ids, open_status, numbers, the page holding what its place in the total calls for', async () => {
    const broken = [
        ['data missing', (a) => { delete a.data; }], ['data an object', (a) => { a.data = {}; }], ['data null', (a) => { a.data = null; }], ['total missing', (a) => { delete a.total; }], ['total a text', (a) => { a.total = 'many'; }],
        ['more rows than the total', (a) => { a.total = 2; }], ['fewer rows than the total says the page holds', (a) => { a.total = 5; }], ['row null', (a) => { a.data[0] = null; }], ['row without id', (a) => { delete a.data[0].id; }],
        ['id "constructor"', (a) => { a.data[0].id = 'constructor'; }], ['id above 2^53', (a) => { a.data[0].id = 9007199254740993; }], ['id twice', (a) => { a.data[1].id = a.data[0].id; }],
        ['open_status missing', (a) => { delete a.data[0].open_status; }], ['open_status a text', (a) => { a.data[0].open_status = 'on'; }], ['open_status a fraction', (a) => { a.data[0].open_status = 0.5; }],
        ['cos_ratio a list', (a) => { a.data[0].cos_ratio = [1]; }], ['cos_ratio "abc"', (a) => { a.data[0].cos_ratio = 'abc'; }], ['cos_ratio_ad an object', (a) => { a.data[0].cos_ratio_ad = {}; }],
        ['user_id_str a number', (a) => { a.data[0].user_id_str = 5; }], ['app_id a text', (a) => { a.data[0].app_id = 'x'; }], ['low_cos_limit a list', (a) => { a.data[0].low_cos_limit = []; }],
    ];
    for (const [label, mutate] of broken) {
        const p = fake();
        p.override = brokenList(mutate);
        const r = await doPlans([], p);
        assert.equal(r.code, 1, label);
        assert.match(r.err, /SCHEMA_MISMATCH/, label);
        assert.ok(balanced(r), label);
        for (const w of WRITES) {
            const q = fake();
            q.override = brokenList(mutate);
            const x = await w.go([...w.args, '--execute'], q);
            assert.equal(x.code, 1, `${w.name}: ${label}`);
            assert.match(x.err, /SCHEMA_MISMATCH/, `${w.name}: ${label}`);
            assert.equal(postCount(q), 0, `${w.name}: ${label}`);
            assert.ok(balanced(x), `${w.name}: ${label}`);
        }
    }
});

test('shop-orien-plans, the platform\'s own error passes through with its code and words, a login answer is 77, usage errors make no transport, and an unknown option is refused', async () => {
    const refuse = fake();
    refuse.override = (payload, url) => (url.pathname === LIST ? answered(payload, { st: 5001, code: 5001, msg: '无权限', data: null }) : undefined);
    const r = await doPlans([], refuse);
    assert.equal(r.code, 1);
    assert.match(r.err, /code 5001 — 无权限/);
    const login = fake();
    login.override = (payload, url) => (url.pathname === LIST ? answered(payload, { st: 10008, code: 10008, msg: '登录信息已失效，请重新登录', data: {} }) : undefined);
    assert.equal((await doPlans([], login)).code, 77);
    for (const argv of [['--limit', '0'], ['--limit', 'x'], ['--max-pages', '0'], ['--page-size', '10'], ['--transport', 'nope'], ['--raw', '--x']]) {
        const p = fake();
        const u = await doPlans(argv, p);
        assert.equal(u.code, 2, argv.join(' '));
        assert.equal(u.made, 0, argv.join(' '));
        assert.deepEqual(p.log, [], argv.join(' '));
    }
    assert.ok(balanced(r));
});

test('shop-orien-plans over HTTP: the same request through fetch, and a 200 with an empty body is SCHEMA_MISMATCH with exactly ONE request (no retry)', async () => {
    const ok = fakeFetch(() => ({ st: 0, code: 0, msg: '', data: rows().map(rowOf), total: 3 }));
    const r = await httpRun(['buyin', 'shop-orien-plans', '--transport', 'http', '--session-file', sessionAt(['buyin'])], { fetch: ok, extra: { commands: { buyin: { 'shop-orien-plans': plans } } } });
    assert.equal(r.code, 0, r.err);
    assert.equal(ok.calls.length, 1);
    const url = new URL(ok.calls[0].url);
    assert.equal(ok.calls[0].method, 'GET');
    assert.equal(url.pathname, LIST);
    assert.deepEqual(Object.fromEntries(url.searchParams), { page: '1', pageSize: '20', page_size: '20', app_id: '0', plan_type: '1', user_id: '', re_open_filter: '0', traction_benefit_filter: '0', rights_status_filter: '0' });
    assert.equal(r.json().rows.length, 3);
    const empty = fakeFetch(() => new Response('', { status: 200, headers: { 'content-type': 'application/json' } }));
    const e = await httpRun(['buyin', 'shop-orien-plans', '--transport', 'http', '--session-file', sessionAt(['buyin'])], { fetch: empty, extra: { commands: { buyin: { 'shop-orien-plans': plans } } } });
    assert.equal(e.code, 1);
    assert.match(e.err, /SCHEMA_MISMATCH/);
    assert.equal(empty.calls.length, 1);
});

// ------------------------------------------------------------------------------------------------------------------ the three writes, one shape of test each

for (const w of WRITES) {
    const id = w.target ?? C1;
    test(`${w.name}, a preview: the list is read, the request the page would send is printed as a form, nothing is written`, async () => {
        const p = fake();
        const r = await w.go(w.args, p);
        assert.equal(r.code, 0, r.err);
        assert.equal(postCount(p), 0);
        assert.equal(r.json().executed, false);
        assert.equal(r.json().platformWrites, 0);
        assert.equal(item(r, id).outcome, 'PREVIEW');
        assert.ok(p.log.every((l) => l.startsWith('GET')), 'only reads');
        assert.equal(r.json().request.method, 'POST');
        assert.equal(r.json().request.path, w.path);
        assert.equal(r.json().request.body.plan_type, '1');
        assert.match(r.json().note, /nothing was written; add --execute/);
        assert.doesNotMatch(r.err, /no identity check was requested/);
        assert.ok(balanced(r));
    });

    test(`${w.name}, a real write: identity first, ONE form POST, the list again — the result is the platform's, every transport made is closed`, async () => {
        const p = fake();
        const r = await w.go([...w.args, '--execute', '--expect-shop-id', SHOP], p);
        assert.equal(r.code, 0, r.err);
        assert.equal(p.log[0], 'GET /index/getUser');
        assert.equal(p.log.filter((l) => l.startsWith('POST')).length, 1);
        assert.deepEqual(p.writes[0].headers, FORM);
        assert.equal(p.writes[0].path, w.path);
        assert.ok(w.applied(p), 'the fake applied it');
        assert.equal(item(r, id).outcome, 'VERIFIED_SUCCESS');
        assert.equal(r.json().platformWrites, 1);
        assert.equal(r.json().transport.identity.verdict, 'MATCH');
        assert.equal(p.log.at(-1), `GET ${LIST}`, 'the last thing is the read-back');
        assert.ok(balanced(r));
    });

    test(`${w.name}, the platform's answers: refusal / lost / empty 200 / st / strange part / wall / login / cannot-start end as the framework says — one write, never retried`, async () => {
        const args = [...w.args, '--execute'];
        const refuse = await w.go(args, fake({ write: 'refuse' }));
        assert.equal(item(refuse, id).outcome, 'FAILED');
        assert.match(item(refuse, id).detail, /操作失败 <digits>/);
        assert.doesNotMatch(refuse.out + refuse.err, new RegExp(SHOP));
        const lost = await w.go(args, fake({ write: 'lost' }));
        assert.equal(item(lost, id).outcome, 'OBSERVED_DESIRED_STATE');
        const empty = await w.go(args, fake({ write: 'empty' }));
        assert.match(item(empty, id).detail, /the answer is not JSON \(HTTP 200, 0 bytes\)/);
        const st = await w.go(args, fake({ write: 'st' }));
        assert.match(item(st, id).detail, /st is 2001, not 0/);
        const strange = await w.go(args, fake({ write: 'strange' }));
        assert.match(item(strange, id).detail, /"error_list"/);
        const wall = await w.go(args, fake({ write: 'wall' }));
        assert.equal(wall.code, 76);
        assert.equal(item(wall, id).outcome, 'INDETERMINATE');
        const login = await w.go(args, fake({ write: 'login' }));
        assert.equal(login.code, 77);
        const unsent = await w.go(args, fake({ write: 'unsent' }));
        assert.equal(item(unsent, id).notSent, true);
        assert.equal(unsent.json().platformWrites, 0);
        for (const x of [refuse, lost, empty, st, strange, wall, login]) assert.equal(postCount(x.platform), 1, 'sent once, never retried');
        for (const x of [refuse, lost, empty, st, strange, wall, login, unsent]) assert.ok(balanced(x));
    });

    test(`${w.name}, another login: exit 79 and nothing else is sent; an accepted write that changes nothing is ACCEPTED_UNVERIFIED`, async () => {
        const p = fake({ shop: '9100000000000002' });
        const r = await w.go([...w.args, '--execute', '--expect-shop-id', SHOP], p);
        assert.equal(r.code, 79);
        assert.deepEqual(p.log, ['GET /index/getUser']);
        const ignored = await w.go([...w.args, '--execute'], fake({ write: 'ignored' }));
        assert.equal(item(ignored, id).outcome, 'ACCEPTED_UNVERIFIED');
        assert.equal(ignored.code, 1);
        assert.ok(balanced(r) && balanced(ignored));
    });
}

// ------------------------------------------------------------------------------------------------------------------ status

test('status, the request is the row button\'s: a form { id, plan_type: 1, status } in that order, status 1 to open and 0 to close; the restore is an agreement that sets it back', async () => {
    const p = fake();
    const r = await doStatus(['--id', C1, '--to', 'closed', '--execute'], p);
    assert.equal(r.code, 0, r.err);
    assert.equal(p.writes[0].raw, `id=${C1}&plan_type=1&status=0`);
    assert.equal(planOf(p, C1).open, 0);
    assert.deepEqual(r.json().restore, [{ targetId: C1, to: 'open', from: 'closed' }]);
    const back = await doStatus(['--agreement', agreement(r.json().restore.map((x) => ({ id: x.targetId, to: x.to, from: x.from }))), '--execute'], p);
    assert.equal(back.code, 0, back.err);
    assert.equal(p.writes[1].raw, `id=${C1}&plan_type=1&status=1`);
    assert.equal(planOf(p, C1).open, 1);
    const preview = await doStatus(['--id', C2, '--to', 'open'], p);
    assert.deepEqual(preview.json().request, { method: 'POST', path: STATUS, body: { id: C2, plan_type: '1', status: '1' } });
    assert.match(item(preview, C2).detail, /it would be OPENED: the creator gets the commission again at once/);
    assert.ok([r, back, preview].every(balanced));
});

test('status, a cooperation that already reads the state needs no change; an unknown open_status is blocked; an unknown row is "not found"; the approved state guards it, also between the two reads', async () => {
    const p = fake();
    const same = await doStatus(['--id', C1, '--to', 'open', '--execute'], p);
    assert.equal(item(same, C1).outcome, 'NO_CHANGE_NEEDED');
    const odd = orienFake({ plans: [coop(1, { open: 7 })] });
    const blocked = await doStatus(['--id', C1, '--to', 'closed', '--execute'], odd);
    assert.equal(item(blocked, C1).outcome, 'FAILED');
    assert.equal(item(blocked, C1).notSent, true);
    assert.match(item(blocked, C1).detail, /open_status is 7, a value this command does not know/);
    const missing = await doStatus(['--id', coopId(99), '--to', 'open', '--execute'], p);
    assert.equal(item(missing, coopId(99)).outcome, 'FAILED');
    assert.match(item(missing, coopId(99)).detail, /is not in the 全店定向合作 list \(all 1 page\(s\) were read, 3 rows\)/);
    const drift = await doStatus(['--id', C1, '--to', 'closed', '--from', 'closed', '--execute'], p);
    assert.equal(item(drift, C1).outcome, 'STATE_CONFLICT');
    assert.match(item(drift, C1).detail, /the approved baseline was closed, but this target currently reads open/);
    const late = fake();
    let reads = 0;
    late.onList = () => { reads += 1; if (reads === 2) planOf(late, C1).open = 0; };
    const conflict = await doStatus(['--id', C1, '--to', 'closed', '--from', 'open', '--execute'], late);
    assert.equal(item(conflict, C1).outcome, 'STATE_CONFLICT');
    assert.match(item(conflict, C1).detail, /state changed after approval \(approved open, now closed\)/);
    assert.equal(postCount(p) + postCount(odd) + postCount(late), 0);
    const ok = await doStatus(['--agreement', agreement([{ id: C1, to: 'closed', from: 'open' }]), '--execute'], fake());
    assert.equal(item(ok, C1).outcome, 'VERIFIED_SUCCESS');
    assert.ok([same, blocked, missing, drift, conflict, ok].every(balanced));
});

test('status, the write also changed the commission or the creator: CHANGED_WITH_SIDE_EFFECT', async () => {
    const cos = await doStatus(['--id', C1, '--to', 'closed', '--execute'], fake({ sideEffect: (form, p) => { planOf(p, C1).cos = 99; } }));
    assert.equal(item(cos, C1).outcome, 'CHANGED_WITH_SIDE_EFFECT');
    assert.match(item(cos, C1).detail, /commission: 21 -> 99/);
    const who = await doStatus(['--id', C1, '--to', 'closed', '--execute'], fake({ sideEffect: (form, p) => { planOf(p, C1).uid = 'other_uid'; } }));
    assert.equal(item(who, C1).outcome, 'CHANGED_WITH_SIDE_EFFECT');
    assert.match(item(who, C1).detail, /creator: uid_test_1 -> other_uid/);
    assert.ok(balanced(cos) && balanced(who));
});

// ------------------------------------------------------------------------------------------------------------------ delete

test('delete, the request is { id, plan_type: 1 } as a form; the whole list is read without the row; the restore is empty on purpose and the preview says it cannot be undone', async () => {
    const p = fake();
    const preview = await doDelete(['--id', C2], p);
    assert.deepEqual(preview.json().request, { method: 'POST', path: DELETE, body: { id: C2, plan_type: '1' } });
    assert.match(item(preview, C2).detail, /deleting it removes the cooperation's record from the shop's list and cannot be undone here/);
    assert.deepEqual([item(preview, C2).currentValue, item(preview, C2).desiredValue], ['uid_test_2', 'deleted']);
    const r = await doDelete(['--id', C2, '--execute'], p);
    assert.equal(r.code, 0, r.err);
    assert.equal(p.writes[0].raw, `id=${C2}&plan_type=1`);
    assert.deepEqual(p.plans.map((x) => x.id), [C1, C3]);
    assert.equal(item(r, C2).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r, C2).observedValue, null);
    assert.match(item(r, C2).detail, /Checked unchanged: kept/);
    assert.deepEqual(r.json().restore, []);
    assert.match(r.json().notes.join(), /restore is empty on purpose \(restorable: false\)/);
    assert.ok(balanced(preview) && balanced(r));
});

test('delete, a cooperation in effect is blocked as the page blocks it; an unknown open_status too; the approved creator UID guards it; an unknown row is "not found"', async () => {
    const p = fake();
    const open = await doDelete(['--id', C1, '--execute'], p);
    assert.equal(item(open, C1).outcome, 'FAILED');
    assert.equal(item(open, C1).notSent, true);
    assert.match(item(open, C1).detail, /open_status is 1: the page disables .* unless the cooperation has ended/);
    const odd = orienFake({ plans: [coop(2, { open: 7 })] });
    const oddRun = await doDelete(['--id', C2, '--execute'], odd);
    assert.equal(item(oddRun, C2).outcome, 'FAILED');
    const drift = await doDelete(['--id', C2, '--from', 'someone_else', '--execute'], p);
    assert.equal(item(drift, C2).outcome, 'STATE_CONFLICT');
    assert.match(item(drift, C2).detail, /the approved baseline was someone_else, but this target currently reads uid_test_2/);
    const missing = await doDelete(['--id', coopId(99), '--execute'], p);
    assert.equal(item(missing, coopId(99)).outcome, 'FAILED');
    assert.equal(postCount(p) + postCount(odd), 0);
    const ok = await doDelete(['--agreement', agreement([{ id: C2, to: 'deleted', from: 'uid_test_2' }]), '--execute'], fake());
    assert.equal(item(ok, C2).outcome, 'VERIFIED_SUCCESS');
    assert.ok([open, oddRun, drift, missing, ok].every(balanced));
});

test('delete, a row still listed after an accepted write: ACCEPTED_UNVERIFIED; another row gone too: CHANGED_WITH_SIDE_EFFECT; a list cut short proves nothing; a list that shifts is unstable', async () => {
    const side = await doDelete(['--id', C2, '--execute'], fake({ sideEffect: (form, p) => { p.plans = p.plans.filter((x) => x.id !== C3); } }));
    assert.equal(item(side, C2).outcome, 'CHANGED_WITH_SIDE_EFFECT');
    assert.match(item(side, C2).detail, /kept: 2 -> 1/);
    const lost = await doDelete(['--id', C2, '--execute'], fake({ write: 'lost' }));
    assert.equal(item(lost, C2).outcome, 'OBSERVED_DESIRED_STATE');
    // 45 rows at 20 a page: three pages. Row 2 (ended) is on page 1; with --max-pages 2 the read-back cannot reach the end.
    const p = orienFake({ plans: many(45) });
    const cut = await doDelete(['--id', coopId(1), '--max-pages', '2', '--execute'], p);
    assert.equal(postCount(p), 1);
    assert.equal(item(cut, coopId(1)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(cut, coopId(1)).detail, /re-read did not return this target/);
    assert.equal(planOf(p, coopId(1)), undefined, 'it really went');
    assert.equal(p.reads.length, 3, 'one page to find the row, two to look for it afterwards: a row on page 1 needs no more to be found');
    const shifting = orienFake({ plans: many(45), onList: (n, q) => { if (n === 2) q.plans = q.plans.filter((x) => x.id !== coopId(45)); } });
    const s = await doDelete(['--id', coopId(99), '--execute'], shifting);
    assert.equal(item(s, coopId(99)).outcome, 'FAILED');
    assert.match(item(s, coopId(99)).detail, /the list changed while it was read \(the total changed from 45 to 44 while the list was read\)/);
    assert.equal(postCount(shifting), 0);
    assert.ok([side, lost, cut, s].every(balanced));
});

test('delete, a read-back that stopped at the row it found cannot count what was kept: no side-effect claim from a partial list', async () => {
    // 45 rows, the target (an ended one) on page 1, the write ignored: the read-back stops at page 1. Another row is gone by then; a full count would say "kept 19 -> 18".
    const p = orienFake({ plans: many(45), write: 'ignored', onList: (n, q) => { if (n === 2) q.plans = q.plans.filter((x) => x.id !== coopId(5)); } });
    const r = await doDelete(['--id', coopId(1), '--execute'], p);
    assert.equal(postCount(p), 1);
    assert.notEqual(planOf(p, coopId(1)), undefined, 'the write was not applied: the fake keeps the row');
    assert.equal(item(r, coopId(1)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.doesNotMatch(item(r, coopId(1)).detail, /kept/);
    assert.ok(balanced(r));
});

test('delete, a creator not found within --max-pages is not claimed absent; a row that came on two pages makes the read unstable', async () => {
    const p = orienFake({ plans: many(45) });
    const r = await doDelete(['--id', coopId(45), '--max-pages', '2', '--execute'], p);
    assert.equal(item(r, coopId(45)).outcome, 'FAILED');
    assert.match(item(r, coopId(45)).detail, /was not found in the first 2 page\(s\) of the 全店定向合作 list \(total 45\): raise --max-pages/);
    assert.equal(postCount(p), 0);
    const twice = orienFake({ plans: many(45) });
    twice.override = (payload, url, q) => {
        if (url.pathname !== LIST || url.searchParams.get('page') !== '2') return undefined;
        return answered(payload, { st: 0, code: 0, msg: '', data: q.plans.slice(19, 39).map(rowOf), total: 45 }); // page 2 starts with page 1's last row
    };
    const dup = await doDelete(['--id', coopId(99), '--execute'], twice);
    assert.match(item(dup, coopId(99)).detail, /the list changed while it was read \(row <digits> came on two pages\)/);
    assert.equal(postCount(twice), 0);
    assert.ok(balanced(r) && balanced(dup));
});

// ------------------------------------------------------------------------------------------------------------------ cos-ratio

test('cos-ratio, the request is { id, cos_ratio, plan_type: 1 } as a form in that order; a row with an ad commission also sends cos_ratio_ad, before plan_type; the restore writes the old commission back', async () => {
    const p = fake();
    const r = await doCos(['--id', C1, '--cos-ratio', '30', '--execute'], p);
    assert.equal(r.code, 0, r.err);
    assert.equal(p.writes[0].raw, `id=${C1}&cos_ratio=30&plan_type=1`);
    assert.equal(planOf(p, C1).cos, 30);
    assert.deepEqual(r.json().restore, [{ targetId: C1, to: '21', from: '30' }]);
    const back = await doCos(['--agreement', agreement(r.json().restore.map((x) => ({ id: x.targetId, to: x.to, from: x.from }))), '--execute'], p);
    assert.equal(back.code, 0, back.err);
    assert.equal(planOf(p, C1).cos, 21);
    const ad = await doCos(['--id', C3, '--cos-ratio', '31', '--cos-ratio-ad', '41', '--execute'], p);
    assert.equal(ad.code, 0, ad.err);
    assert.equal(p.writes[2].raw, `id=${C3}&cos_ratio=31&cos_ratio_ad=41&plan_type=1`);
    assert.deepEqual([planOf(p, C3).cos, planOf(p, C3).ad], [31, 41]);
    assert.deepEqual(ad.json().restore, [{ targetId: C3, to: '23/35', from: '31/41' }]);
    const undo = await doCos(['--agreement', agreement([{ id: C3, to: '23/35', from: '31/41' }]), '--execute'], p);
    assert.equal(undo.code, 0, undo.err);
    assert.deepEqual([planOf(p, C3).cos, planOf(p, C3).ad], [23, 35]);
    assert.ok([r, back, ad, undo].every(balanced));
});

test('cos-ratio, the page says "no ad commission" only for cos_ratio_ad -1: a row with no such key (or null) has one, the editor asks for both numbers, and the tool reads it so', async () => {
    const missing = coop(4, { ad: undefined }); // the key is left out of the row (JSON drops undefined)
    const nulled = coop(5, { ad: null });
    const p = orienFake({ plans: [coop(1), missing, nulled] });
    const list = await doPlans([], p);
    const [none, gone, nul] = list.json().rows;
    assert.deepEqual([none.hasAdCommission, none.cosRatioAd], [false, null], '-1 is the only "none"');
    assert.deepEqual([gone.hasAdCommission, gone.cosRatioAd, nul.hasAdCommission, nul.cosRatioAd], [true, null, true, null], 'a missing or null cos_ratio_ad is "has one", its number unknown');
    // one number for such a row is blocked with the page's reason; the preview reads the commissions as not a value a restore could write
    const one = await doCos(['--id', coopId(4), '--cos-ratio', '30'], p);
    assert.equal(item(one, coopId(4)).blocked, true);
    assert.match(item(one, coopId(4)).detail, /the row has an ad commission \(the row carries no cos_ratio_ad, and the page reads anything but -1 as having one\): the editor asks for both, so give --cos-ratio-ad \(or "N\/M"\)/);
    assert.equal(item(one, coopId(4)).currentValue, '(24/unknown)', 'the current commission is in parentheses: not a value');
    // two numbers go through, as the page's two-number editor sends them, and the row then shows the ad commission it was given: VERIFIED_SUCCESS
    const both = await doCos(['--id', coopId(4), '--cos-ratio', '30', '--cos-ratio-ad', '40', '--execute'], p);
    assert.equal(both.code, 0, both.err);
    assert.equal(p.writes[0].raw, `id=${coopId(4)}&cos_ratio=30&cos_ratio_ad=40&plan_type=1`);
    assert.equal(item(both, coopId(4)).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(both, coopId(4)).observedValue, '30/40');
    assert.deepEqual(both.json().restore, [], 'what it read before was not a value: no restore is offered');
    // null counts the same; and a row whose cos_ratio_ad is -1 still refuses the second number, now with its reason
    const nullOne = await doCos(['--id', coopId(5), '--cos-ratio', '30'], p);
    assert.match(item(nullOne, coopId(5)).detail, /the row has an ad commission/);
    const refused = await doCos(['--id', coopId(1), '--cos-ratio', '30', '--cos-ratio-ad', '10'], p);
    assert.match(item(refused, coopId(1)).detail, /the row has no ad commission: the editor offers a second number only for a row that has one, so --cos-ratio-ad is refused for it \(its cos_ratio_ad is -1\)/);
    assert.match(cosRatio.help, /the page says "none" only for cos_ratio_ad -1: a row without that key has one/);
});

test('cos-ratio, the editor\'s rules are blocks: a closed cooperation, a row with an ad commission asked for one number, a row without one asked for two; the same commission is no change', async () => {
    const p = fake();
    const closed = await doCos(['--id', C2, '--cos-ratio', '30', '--execute'], p);
    assert.equal(item(closed, C2).outcome, 'FAILED');
    assert.equal(item(closed, C2).notSent, true);
    assert.match(item(closed, C2).detail, /the page shows the edit icon only while the cooperation is in effect/);
    const one = await doCos(['--id', C3, '--cos-ratio', '30', '--execute'], p);
    assert.match(item(one, C3).detail, /the row has an ad commission \(35%\): the editor asks for both/);
    const two = await doCos(['--id', C1, '--cos-ratio', '30', '--cos-ratio-ad', '10', '--execute'], p);
    assert.match(item(two, C1).detail, /the row has no ad commission: the editor offers a second number only for a row that has one/);
    const same = await doCos(['--id', C1, '--cos-ratio', '21', '--execute'], p);
    assert.equal(item(same, C1).outcome, 'NO_CHANGE_NEEDED');
    const sameAd = await doCos(['--id', C3, '--cos-ratio', '23', '--cos-ratio-ad', '35', '--execute'], p);
    assert.equal(item(sameAd, C3).outcome, 'NO_CHANGE_NEEDED');
    assert.equal(postCount(p), 0);
    assert.ok([closed, one, two, same, sameAd].every(balanced));
});

test('cos-ratio, the approved commission guards it (--from, an agreement, "N" or "N/M"), also between the two reads; boundary values 0 and 80 go out as they are', async () => {
    const p = fake();
    const drift = await doCos(['--id', C1, '--cos-ratio', '30', '--from', '25', '--execute'], p);
    assert.equal(item(drift, C1).outcome, 'STATE_CONFLICT');
    assert.match(item(drift, C1).detail, /the approved baseline was 25, but this target currently reads 21/);
    const late = fake();
    let reads = 0;
    late.onList = () => { reads += 1; if (reads === 2) planOf(late, C1).cos = 44; };
    const conflict = await doCos(['--id', C1, '--cos-ratio', '30', '--from', '21', '--execute'], late);
    assert.match(item(conflict, C1).detail, /state changed after approval \(approved 21, now 44\)/);
    assert.equal(postCount(p) + postCount(late), 0);
    const zero = await doCos(['--id', C1, '--cos-ratio', '0', '--execute'], fake());
    assert.equal(zero.platform.writes[0].raw, `id=${C1}&cos_ratio=0&plan_type=1`);
    assert.equal(item(zero, C1).outcome, 'VERIFIED_SUCCESS');
    const top = await doCos(['--agreement', agreement([{ id: C3, to: '80/80', from: '23/35' }]), '--execute'], fake());
    assert.equal(top.platform.writes[0].raw, `id=${C3}&cos_ratio=80&cos_ratio_ad=80&plan_type=1`);
    const numeric = await doCos(['--agreement', agreement([{ id: C1, to: 30, from: 21 }]), '--execute'], fake());
    assert.equal(item(numeric, C1).outcome, 'VERIFIED_SUCCESS');
    assert.ok([drift, conflict, zero, top, numeric].every(balanced));
});

test('cos-ratio, the write also closed the cooperation or moved the creator: CHANGED_WITH_SIDE_EFFECT', async () => {
    const closed = await doCos(['--id', C1, '--cos-ratio', '30', '--execute'], fake({ sideEffect: (form, p) => { planOf(p, C1).open = 0; } }));
    assert.equal(item(closed, C1).outcome, 'CHANGED_WITH_SIDE_EFFECT');
    assert.match(item(closed, C1).detail, /word: open -> closed/);
    assert.ok(balanced(closed));
});

// ------------------------------------------------------------------------------------------------------------------ usage errors and help

test('usage errors come before any transport is made, for every write', async () => {
    const bad = {
        status: [
            [], ['--id', C1], ['--to', 'open'], ['--id', C1, '--to', 'on'], ['--id', C1, '--to', ''], ['--id', C1, '--to', 'OPEN'], ['--id', `${C1},${C2}`, '--to', 'open'], ['--id', 'abc', '--to', 'open'], ['--id', '0', '--to', 'open'],
            ['--id', C1, '--to', 'open', '--from', 'x'], ['--id', C1, '--to', 'open', '--from', ''], ['--id', C1, '--to', 'open', '--transport', 'http'], ['--id', C1, '--to', 'open', '--max-pages', '0'],
            ['--id', C1, '--to', 'open', '--max-pages', '201'], ['--id', C1, '--to', 'open', '--page-size', '5'], ['--agreement', '/nonexistent.json'], ['--agreement', agreement([{ id: C1, to: 'on' }])],
            ['--agreement', agreement([{ id: C1, to: 'open' }, { id: C2, to: 'open' }])], ['--agreement', agreement([{ id: C1, to: 'open' }]), '--to', 'open'], ['--agreement', agreement([{ id: C1, to: 'open' }]), '--id', C1],
            ['--agreement', agreement([{ id: 'constructor', to: 'open' }])], ['--agreement', agreement([{ id: C1, to: 'open', from: 'both' }])],
        ],
        delete: [
            [], ['--id', 'abc'], ['--id', `${C1},${C2}`], ['--id', C2, '--from', ''], ['--id', C2, '--transport', 'http'], ['--id', C2, '--to', 'deleted'], ['--agreement', '/nonexistent.json'],
            ['--agreement', agreement([{ id: C2, to: 'removed' }])], ['--agreement', agreement([{ id: C2, to: 'deleted', from: '' }])], ['--agreement', agreement([{ id: C2, to: 'deleted' }, { id: C1, to: 'deleted' }])],
            ['--agreement', agreement([{ id: C2, to: 'deleted' }]), '--id', C2], ['--id', C2, '--max-pages', 'x'],
        ],
        cos: [
            [], ['--id', C1], ['--cos-ratio', '30'], ['--id', C1, '--cos-ratio', ''], ['--id', C1, '--cos-ratio', '81'], ['--id', C1, '--cos-ratio', '-1'], ['--id', C1, '--cos-ratio', '12.5'], ['--id', C1, '--cos-ratio', ' 12 '],
            ['--id', C1, '--cos-ratio', '1e3'], ['--id', C1, '--cos-ratio', '0x10'], ['--id', C1, '--cos-ratio', '9999'], ['--id', C1, '--cos-ratio', '007'], ['--id', C1, '--cos-ratio', '00'], ['--id', C1, '--cos-ratio', '030'],
            ['--id', C1, '--cos-ratio', '30', '--cos-ratio-ad', '05'], ['--id', C1, '--cos-ratio', '30', '--from', '030/5'], ['--id', C1, '--cos-ratio', '30', '--cos-ratio-ad', '81'], ['--id', C1, '--cos-ratio', '30', '--cos-ratio-ad', ''],
            ['--id', C1, '--cos-ratio', '30', '--cos-ratio-ad', '-5'], ['--id', C1, '--cos-ratio', '30', '--from', '30/'], ['--id', C1, '--cos-ratio', '30', '--from', '1/2/3'], ['--id', C1, '--cos-ratio', '30', '--from', 'x'],
            ['--id', C1, '--cos-ratio', '30', '--transport', 'http'], ['--id', `${C1},${C3}`, '--cos-ratio', '30'], ['--agreement', agreement([{ id: C1, to: '30/' }])], ['--agreement', agreement([{ id: C1, to: '81' }])],
            ['--agreement', agreement([{ id: C1, to: true }])], ['--agreement', agreement([{ id: C1, to: '30' }]), '--cos-ratio', '30'], ['--agreement', agreement([{ id: C1, to: '30' }, { id: C3, to: '30' }])],
            ['--agreement', agreement([{ id: C1, to: '30', from: '' }])], ['--agreement', agreement([{ id: 'constructor', to: '30' }])], ['--agreement', agreement([{ id: C1, to: '030' }])], ['--agreement', agreement([{ id: C1, to: 12.5 }])],
        ],
    };
    const goOf = { status: doStatus, delete: doDelete, cos: doCos };
    for (const [name, list] of Object.entries(bad)) {
        for (const argv of list) {
            const p = fake();
            const r = await goOf[name](argv, p);
            assert.equal(r.code, 2, `${name}: ${argv.join(' ')}`);
            assert.equal(r.made, 0, `${name}: ${argv.join(' ')}`);
            assert.deepEqual(p.log, [], `${name}: ${argv.join(' ')}`);
        }
    }
});

test('a result that cannot be written is refused before anything is made: --out in a directory that does not exist is a usage error for every write', async () => {
    const out = ['--out', '/nonexistent-dir-for-the-result/x/result.json'];
    const cases = [[doStatus, ['--id', C1, '--to', 'closed']], [doDelete, ['--id', C2]], [doCos, ['--id', C1, '--cos-ratio', '30']]];
    for (const [go, args] of cases) {
        const p = fake();
        const r = await go([...args, '--execute', ...out], p);
        assert.equal(r.code, 2);
        assert.equal(r.made, 0);
        assert.deepEqual(p.log, []);
    }
});

test('--help states the platform function, what each write changes, what cannot be undone, what is not verified, and the four availability facts', () => {
    assert.match(status.help, /^dy buyin coop-shop-orien-status — OPEN or CLOSE a 全店定向合作.* \(WRITE: a preview unless --execute\)/);
    assert.match(status.help, /updateOrienPlanStatus/);
    assert.match(status.help, /Closing is not deleting/);
    assert.match(del.help, /^dy buyin coop-shop-orien-delete — DELETE an ended 全店定向合作 — CANNOT BE UNDONE here \(WRITE: a preview unless --execute\)/);
    assert.match(del.help, /delOrienPlan/);
    assert.match(del.help, /It is not a close/);
    assert.match(cosRatio.help, /^dy buyin coop-shop-orien-cos-ratio — CHANGE the commission of an open 全店定向合作.* \(WRITE: a preview unless --execute\)/);
    assert.match(cosRatio.help, /setOrienPlanCosRatio/);
    for (const [name, m] of [['status', status], ['delete', del], ['cos-ratio', cosRatio]]) {
        assert.match(m.help, /Not verified: ANY request of this family on the wire/, name);
        assertWriteHelp(m.help, `coop-shop-orien-${name}`);
    }
    assert.match(plans.help, /^dy buyin shop-orien-plans — .*\(read only\)/);
    assert.match(plans.help, /request was never\s+captured/);
});
