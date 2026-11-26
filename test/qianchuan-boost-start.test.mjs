import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as boostStart from '../src/commands/qianchuan/boost-start.mjs';
import { observeStart, parseCreateAnswer } from '../src/commands/qianchuan/boost-start.mjs';
import { uniBody } from '../src/commands/qianchuan/uni-campaigns.mjs';
import { beijingDate } from '../src/read.mjs';
import {
    A, AAVID, B, C, CREATE_PATH, DELETED, DETAIL_PATH, EXISTS_PATH, LATEST_PATH, LIST_PATH, LIVE, OFF, OP_PATH, OTHER_AAVID, OTHER_SHOP, SHOP, TASK, TASK_2, TEXT_PATH, assertSignedPost, bj,
    freshBoost, historyEntry, item, makeBoostGo, noSecrets, plan, sentTo, taskEntry, writesOf,
} from './qianchuan-boost-helpers.mjs';

// The write `qianchuan boost-start`: the matrix of test/write-reference.test.mjs against a fake 千川 platform behind the real page transport, the exact units at their boundaries, and the request
// FIDELITY check — the request the command builds equals, literally, the one derived from the plan table's own code (uni-pmc index~157 modal `eX` → wrapper index~142 `t6`: POST
// /ad/api/pmc/v1/uni-promotion/ad/create-uni-prom-assist-task with { MarGoal, PrimaryAID, Scene, Budget, Duration, Name }, aavid and gfversion in the QUERY only). The fake answers only in
// shapes that code reads or a capture shows; NOTHING of the detail's assistTaskInfoMap or of the 起量任务 list was ever seen for a plan with a task. Every id, name and number is made up.

const go = makeBoostGo(boostStart, 'boost-start');
const NAME = '测试起量';
const ARGS = ['--id', A, '--budget', '123.45', '--duration', '1.5', '--name', NAME];
const EXPECTED_BODY = { MarGoal: 1, PrimaryAID: A, Scene: 1, Budget: 12345000, Duration: 5400, Name: NAME };
const today = () => beijingDate(0);
const get = (p) => `GET ${p}`;
const post = (p) => `POST ${p}`;
const IDENTITY = get('/ad/api/v1/account/user/info');
const CHECKS = [get(DETAIL_PATH), post(EXISTS_PATH), get(TEXT_PATH), post(LIST_PATH)];
const EXEC = ['--execute', '--expect-shop-id', SHOP, '--expect-aavid', AAVID];

test('the help names the platform function, what it spends, the four availability levels and the way back', () => {
    const help = boostStart.help;
    // changed 2026-11-25 (qc-live-raise): the command now covers a 推直播间 plan too (its 一键调速 in raise mode), so its first line no longer says 推商品 only
    assert.match(help.split('\n')[0], /^dy qianchuan boost-start — create a 一键起量 task on a 推商品 or 推直播间 plan \(WRITE: a preview unless --execute\)$/);
    assert.match(help, /Platform function: the plan table's 调控工具 → 一键起量 「创建」/);
    assert.match(help, /This SPENDS MONEY/);
    assert.match(help, /create-uni-prom-assist-task/);
    assert.match(help, /NOT authorized for real execution and never run against the real platform/);
    assert.match(help, /Evidence grade B/);
    assert.match(help, /qianchuan boost-stop \(结束调控, which cannot be undone\); this command's own restore is empty on purpose/);
    assert.match(help, /Do NOT run this command again first|do NOT run this command again first/i);
    assert.match(help, /--execute/);
    assert.match(help, /--expect-shop-id/);
    assert.doesNotMatch(help, /--transport <t>.*\bhttp\b.*verified.*--transport http is accepted/s);
    assert.match(help, /http is refused for this command/);
    for (const flag of ['--id', '--budget', '--duration', '--name', '--out', '--aavid']) assert.ok(help.includes(flag), flag);
    assert.deepEqual(Object.keys(boostStart.options).filter((k) => ['id', 'budget', 'duration', 'name', 'execute', 'out', 'aavid', 'transport'].includes(k)).sort(), ['aavid', 'budget', 'duration', 'execute', 'id', 'name', 'out', 'transport']);
});

test('usage errors come first and before anything is made or sent: the account, the id, the budget, the duration, the name, --out, --transport http, an unknown option', async () => {
    const cases = [
        [[], /--id is required/],
        [['--id', A], /--budget is required/],
        [['--id', A, '--budget', '123.45'], /--duration is required/],
        [['--id', A, '--budget', '123.45', '--duration', '1'], /--name is required/],
        [['--id', 'abc', ...ARGS.slice(2)], /not an id/],
        [['--id', `${A},${B}`, ...ARGS.slice(2)], /at most 1|takes at most 1/],
        [['--id', '0123', ...ARGS.slice(2)], /leading zeros/],
        [['--id', '', ...ARGS.slice(2)], /--id is required/],
        [[...ARGS, '--aavid', 'abc'], /--aavid must be digits/],
        [['--id', A, '--budget', '99.99', '--duration', '1', '--name', NAME], /below 100 yuan/],
        [['--id', A, '--budget', '100.001', '--duration', '1', '--name', NAME], /decimals/],
        [['--id', A, '--budget', '1e3', '--duration', '1', '--name', NAME], /plain digits/],
        [['--id', A, '--budget', ' 12 ', '--duration', '1', '--name', NAME], /plain digits/],
        [['--id', A, '--budget', '', '--duration', '1', '--name', NAME], /--budget is required/],
        [['--id', A, '--budget', '100', '--duration', '0', '--name', NAME], /--duration/],
        [['--id', A, '--budget', '100', '--duration', '25', '--name', NAME], /between 0.5 and 24 hours/],
        [['--id', A, '--budget', '100', '--duration', '0.25', '--name', NAME], /whole or half hours/],
        [['--id', A, '--budget', '100', '--duration', '1e1', '--name', NAME], /whole or half hours/],
        [['--id', A, '--budget', '100', '--duration', '1', '--name', ''], /--name is empty|--name is required/],
        [['--id', A, '--budget', '100', '--duration', '1', '--name', ' x'], /leading or trailing spaces/],
        [['--id', A, '--budget', '100', '--duration', '1', '--name', '起量😀'], /emoji/],
        [['--id', A, '--budget', '100', '--duration', '1', '--name', '中'.repeat(51)], /weighted length 102/],
        [['--id', A, '--budget', '100', '--duration', '1', '--name', 'a\nb'], /control character/],
        [[...ARGS, '--transport', 'http'], /--transport http is not available for this write command/],
        [[...ARGS, '--execute', '--out', '/nonexistent-dir-for-the-result/x/result.json'], /--out/],
        [[...ARGS, '--bogus'], /unknown option --bogus/],
        [[...ARGS, '--agreement', 'x.json'], /unknown option --agreement/],
        [[...ARGS, '--to', '5'], /unknown option --to/],
    ];
    for (const [argv, pattern] of cases) {
        const r = await go(argv, freshBoost(), { expectMade: 0 });
        assert.equal(r.code, 2, argv.join(' '));
        assert.match(r.err, pattern, argv.join(' '));
        assert.deepEqual(r.seen, [], `nothing was asked: ${argv.join(' ')}`);
        assert.equal(r.out, '', 'nothing on stdout');
    }
});

test('a preview reads the plan, its create flag and the two name checks, writes nothing, and prints the full request the page would send', async () => {
    const state = freshBoost();
    const r = await go(ARGS, state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, CHECKS);
    assert.equal(writesOf(r).length, 0);
    assert.equal(sentTo(r, CREATE_PATH).length, 0, 'the create is never sent by a preview');
    const res = r.json();
    assert.equal(res.executed, false);
    assert.equal(res.overall, 'PREVIEW_ONLY');
    assert.equal(res.platformWrites, 0);
    assert.deepEqual(item(r).outcome, 'PREVIEW');
    assert.equal(item(r).currentValue, '(no boost task)');
    assert.equal(item(r).desiredValue, `boost:${NAME}`);
    assert.match(item(r).detail, /will create a 一键起量 task on plan .*extra budget 123\.45 yuan, 1\.5 hour\(s\)/);
    assert.deepEqual(res.request, {
        method: 'POST', path: '/ad/api/pmc/v1/uni-promotion/ad/create-uni-prom-assist-task', query: { aavid: '<digits>', gfversion: '1.0.0.1' }, body: EXPECTED_BODY,
    }, 'the printed request: the account is hidden, the body is the page\'s');
    assert.deepEqual(res.requestedValues, { budgetYuan: '123.45', budgetUnits: 12345000, durationHours: '1.5', durationSeconds: 5400, minBudgetYuan: '100' });
    assert.deepEqual(res.plan, { id: A, marGoal: 1, kind: 'product', adlabScene: null, scene: null, name: '测试计划A', dailyBudgetYuan: '500', deleted: false }, 'the plan block says the scene too (null: this detail names none)');
    assert.deepEqual(res.checks, { nameExists: false, dangerWords: 0, createFlag: { visible: true, editable: true, reason: null, view: 'product' } });
    assert.equal(res.existingTask, null);
    assert.equal(res.evidence.grade, 'B');
    assert.equal(res.evidence.seenOnTheWire, false);
    assert.equal(res.answerShape, undefined);
    assert.match(res.note, /nothing was written; add --execute to write/);
    assert.doesNotMatch(r.err, /no identity check was requested/, 'a preview says nothing about identity');
    assert.equal(res.restore.length, 0);
    noSecrets(r);
    assert.equal(state.bodies.length, 0);
});

test('REQUEST FIDELITY and a real create with the identity check first: identity, the plan, the name checks, the create flag, the newest entry, ONE create, the read-back — VERIFIED_SUCCESS', async () => {
    const state = freshBoost();
    const r = await go([...ARGS, ...EXEC], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, [
        IDENTITY, ...CHECKS, post(LATEST_PATH), post(CREATE_PATH), get(DETAIL_PATH), post(LATEST_PATH),
    ]);
    // the create request, literally the page's
    const [create] = writesOf(r);
    assert.equal(create.method, 'POST');
    assert.equal(create.path, '/ad/api/pmc/v1/uni-promotion/ad/create-uni-prom-assist-task');
    assert.deepEqual(create.query, { aavid: AAVID, gfversion: '1.0.0.1' }, 'the account is in the query');
    assert.deepEqual(JSON.parse(create.body), EXPECTED_BODY);
    assert.equal(create.body, JSON.stringify(EXPECTED_BODY), 'the key order of the page\'s form object');
    assert.ok(!create.body.includes('aavid') && !create.body.includes(AAVID), 'a plan-table POST names the account once, in the query only');
    assertSignedPost(create);
    // the two name checks and the two reads the page makes
    assert.deepEqual(JSON.parse(sentTo(r, EXISTS_PATH)[0].body), { name: NAME });
    assert.deepEqual(sentTo(r, TEXT_PATH)[0].query, { text: NAME, aavid: AAVID, gfversion: '1.0.0.1' });
    assert.deepEqual(JSON.parse(sentTo(r, LIST_PATH)[0].body), uniBody({ aavid: AAVID, view: 'product', bid: 'custom', start: today(), end: today(), page: 1, pageSize: 20 }));
    for (const s of sentTo(r, LATEST_PATH)) {
        assert.deepEqual(JSON.parse(s.body), { AdID: A, InterfereType: 1, OrderBy: { Field: 'start_time', Type: 2 }, PageParams: { Page: 1, PageSize: 1 } });
        assert.ok(!s.headers.some(([k]) => /^qc-/i.test(k)), 'a read carries no request-layer signature');
    }
    const res = r.json();
    assert.equal(res.overall, 'VERIFIED');
    assert.equal(res.platformWrites, 1);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r).observedValue, `boost:${NAME}`);
    assert.equal(res.transport.identity.verdict, 'MATCH');
    assert.equal(res.readBack.source, 'detail');
    assert.deepEqual(res.readBack.compared, ['name', 'budget', 'duration']);
    assert.deepEqual(res.readBack.problems, []);
    assert.equal(res.readBack.task.budgetYuan, '123.45');
    assert.match(res.undo, /^qianchuan boost-stop --id 1000000000000000001 --from 2000000000000000\d{3} \(结束调控 of this task; a separate command, and it cannot be undone\)$/);
    assert.deepEqual(res.restore, [], 'the create has no restore of its own');
    assert.match(res.notes.join(' '), /restore is empty on purpose \(restorable: false\)/);
    assert.deepEqual(res.answerShape, { status_code: 'int', message: 'text(7)', data: {} }, 'the structure of the answer — the first real run shows what the platform answers');
    assert.equal(res.next, undefined, 'a verified run has nothing to say about what to do next');
    assert.doesNotMatch(r.err, /no identity check was requested/);
    noSecrets(r);
    assert.equal(sentTo(r, CREATE_PATH).length, 1, 'sent once');
});

test('a real create without --expect-* says so once on stderr and still goes out (the tool adds no gate)', async () => {
    const r = await go([...ARGS, '--execute'], freshBoost());
    assert.equal(r.code, 0, r.err);
    assert.match(r.err, /no identity check was requested for this write/);
    assert.equal(r.json().transport.identity.verdict, 'NOT_CHECKED');
    assert.equal(sentTo(r, CREATE_PATH).length, 1);
});

test('another login than expected: exit 79 and NOTHING else is sent — not the plan read, not the create', async () => {
    const state = freshBoost('ok', { shop: OTHER_SHOP });
    const r = await go([...ARGS, ...EXEC], state);
    assert.equal(r.code, 79);
    assert.deepEqual(r.seen, [IDENTITY]);
    assert.equal(state.bodies.length, 0);
    assert.equal(Object.keys(state.tasks).length, 0);
});

test('the account of the request is the one the identity check asked about: --aavid changes the query and only the query', async () => {
    const r = await go([...ARGS, '--aavid', OTHER_AAVID, '--execute', '--expect-shop-id', SHOP, '--expect-aavid', OTHER_AAVID], freshBoost());
    assert.equal(r.code, 0, r.err);
    const [create] = writesOf(r);
    assert.equal(create.query.aavid, OTHER_AAVID);
    assert.ok(!create.body.includes(OTHER_AAVID) && !create.body.includes(AAVID));
    for (const s of r.factory.sent) assert.equal(s.query.aavid, OTHER_AAVID, `${s.path} acts as the same account`);
});

test('exact units at the boundaries: yuan × 100000 and hours × 3600 are integers; the plan\'s own daily budget is the upper limit (500 yuan passes, 500.01 is blocked)', async () => {
    for (const [budget, duration, units, seconds] of [['100', '0.5', 10000000, 1800], ['100.01', '24', 10001000, 86400], ['499.99', '12.5', 49999000, 45000], ['500', '2', 50000000, 7200], ['123.4', '1', 12340000, 3600]]) {
        const r = await go(['--id', A, '--budget', budget, '--duration', duration, '--name', NAME], freshBoost());
        assert.equal(r.code, 0, `${budget} ${duration}: ${r.err}`);
        assert.deepEqual([r.json().request.body.Budget, r.json().request.body.Duration], [units, seconds], `${budget} yuan, ${duration} h`);
        assert.ok(Number.isSafeInteger(r.json().request.body.Budget));
    }
    const over = await go(['--id', A, '--budget', '500.01', '--duration', '1', '--name', NAME], freshBoost());
    assert.equal(over.code, 0, 'a preview never fails');
    assert.equal(item(over).blocked, true);
    assert.match(item(over).detail, /blocked .*调控预算 500\.01 yuan is above the plan's own daily budget 500 yuan.*不得超出全域投放预算/s);
    assert.equal(over.json().request, undefined, 'a blocked plan has no request to show');
    assert.deepEqual(over.seen, [get(DETAIL_PATH)], 'a plan-level block needs no name check or flag read');
});

// Changed 2026-11-25 (qc-live-raise): a 推直播间 plan is no longer blocked (qianchuan-boost-live.test.mjs covers it); the kind block is kept, shown with a plan of a third kind (marGoal 3).
test('blocks: a plan of another kind (neither 推商品 nor 推直播间), a deleted plan and a budget above the plan\'s own are refused (nothing sent, FAILED notSent), and each says why', async () => {
    const OTHER = '1000000000000000005';
    const cases = [
        [OTHER, freshBoost('ok', { plans: { [OTHER]: plan({ marGoal: 3, smartBidType: 0, budget: '50000000', view: 1 }) } }), /a plan of another kind \(marGoal 3\).*a 推商品 plan \(marGoal 1\) and of a 推直播间 plan \(marGoal 2\) only/s],
        [A, freshBoost('ok', { plans: { [A]: plan({ smartBidType: 0, budget: '50000000', ...DELETED }) } }), /reads as deleted \(adDeliveryType 4\)/],
        [C, freshBoost(), /调控预算 123\.45 yuan is above the plan's own daily budget 80 yuan/],
    ];
    for (const [id, state, pattern] of cases) {
        const preview = await go(['--id', id, ...ARGS.slice(2)], state);
        assert.equal(preview.code, 0, preview.err);
        assert.equal(item(preview, id).blocked, true, id);
        assert.match(item(preview, id).detail, pattern);
        const r = await go(['--id', id, ...ARGS.slice(2), '--execute'], state);
        assert.equal(r.code, 1, id);
        assert.equal(item(r, id).outcome, 'FAILED');
        assert.equal(item(r, id).notSent, true);
        assert.match(item(r, id).detail, pattern);
        assert.equal(r.json().platformWrites, 0);
        assert.equal(sentTo(r, CREATE_PATH).length, 0);
        assert.deepEqual(r.seen, [get(DETAIL_PATH)], 'the plan\'s detail only: nothing else is asked about a plan that is refused anyway');
    }
});

test('the platform\'s own create flag is a WARNING, not a block: read false it is said (stderr, warnings, the preview\'s detail) and the create is still sent ONCE — the platform, which enforces it, refuses with its words; a flag that is true or not stated says nothing', async () => {
    const reasons = {
        disabled: [{ visible: true, editable: false, reason: '无法再创建' }, /reads disabled for this plan.*visible true, editable false.*the platform's reason: 无法再创建.*will most likely refuse the create\. This is a warning, not a block/s],
        hidden: [{ visible: false, editable: true, reason: '' }, /reads hidden for this plan.*visible false/s],
    };
    for (const [kind, [flag, pattern]] of Object.entries(reasons)) {
        const state = freshBoost('ok', { gate: { [A]: flag } });
        const preview = await go(ARGS, state);
        assert.equal(preview.code, 0, `${kind}: ${preview.err}`);
        assert.equal(item(preview).blocked, false, `${kind}: nothing is blocked`);
        assert.equal(item(preview).outcome, 'PREVIEW');
        assert.match(item(preview).detail, /WARNING: see warnings \(the platform will most likely refuse\)/, kind);
        assert.match(preview.json().warnings.join(' '), pattern, kind);
        assert.match(preview.err, /note: the plan table's 一键起量 create control reads/, `${kind}: said on stderr too`);
        assert.equal(preview.json().checks.createFlag.editable, flag.editable);
        assert.deepEqual(preview.json().request.body, EXPECTED_BODY, `${kind}: the request to be sent is the same`);
        // a run sends the create once; the platform refuses with its own words and nothing is created
        const r = await go([...ARGS, '--execute'], state);
        assert.equal(r.code, 1, kind);
        assert.equal(item(r).outcome, 'FAILED', kind);
        assert.match(item(r).detail, /the platform refused this write and said why: status_code 40012 — /, kind);
        assert.equal(sentTo(r, CREATE_PATH).length, 1, `${kind}: sent once, not retried`);
        assert.equal(r.json().platformWrites, 1);
        assert.equal(Object.keys(state.tasks).length, 0);
        assert.deepEqual(r.json().warnings, preview.json().warnings);
        // a platform that does not enforce it lets the create through: nothing was blocked on this side
        const lenient = await go([...ARGS, '--execute'], freshBoost('ok', { gate: { [A]: flag }, enforceGate: false }));
        assert.equal(lenient.code, 0, `${kind}: ${lenient.err}`);
        assert.equal(item(lenient).outcome, 'VERIFIED_SUCCESS');
    }
    // a true flag and a flag stated with no flags say nothing
    const open = await go(ARGS, freshBoost('ok', { gate: { [A]: { visible: true, editable: true, reason: '' } } }));
    assert.equal(open.json().warnings, undefined);
    assert.doesNotMatch(open.err, /create control reads/);
    const partial = await go(ARGS, freshBoost('ok', { gate: { [A]: { reason: '' } } }));
    assert.equal(partial.json().warnings, undefined, 'flags that are not stated warn of nothing');
    assert.deepEqual(partial.json().checks.createFlag, { visible: null, editable: null, reason: null, view: 'product' });
});

test('a plan whose own switch reads off is WARNED of (the page\'s words for a plan that is not delivering), never blocked: the run still sends, the platform decides', async () => {
    const off = freshBoost('ok', { plans: { [A]: plan({ ...OFF, smartBidType: 0, budget: '50000000', view: 1 }) } });
    const preview = await go(ARGS, off);
    assert.equal(preview.code, 0, preview.err);
    assert.equal(item(preview).blocked, false);
    assert.match(preview.json().warnings.join(' '), /the plan's own switch reads off \(adOptType 1\).*仅在投放中状态下支持开启一键起量.*This is a warning, not a block/s);
    assert.match(preview.err, /note: the plan's own switch reads off/);
    assert.match(item(preview).detail, /WARNING: see warnings/);
    const run = await go([...ARGS, '--execute'], off);
    assert.equal(run.code, 0, run.err);
    assert.equal(sentTo(run, CREATE_PATH).length, 1, 'nothing was blocked on this side');
    // a plan that is on carries no such warning
    const on = await go(ARGS, freshBoost());
    assert.equal(on.json().warnings, undefined);
    assert.doesNotMatch(on.err, /switch reads/);
});

test('a 放量 plan of the 全店托管 view is found on the second list (each view asked with the plan\'s bid type), and a plan the lists do not hold leaves the flag unknown — the platform decides, and stderr says so', async () => {
    const b = await go(['--id', B, ...ARGS.slice(2)], freshBoost());
    assert.equal(b.code, 0, b.err);
    assert.deepEqual(b.seen, [get(DETAIL_PATH), post(EXISTS_PATH), get(TEXT_PATH), post(LIST_PATH), post(LIST_PATH)]);
    assert.equal(b.json().checks.createFlag.view, 'shop');
    const bodies = sentTo(b, LIST_PATH).map((s) => JSON.parse(s.body));
    assert.deepEqual(bodies.map((x) => [x.uniPromShopView, x.smartBidType]), [[1, 7], [2, 7]], 'the bid type of the plan, both views');
    // a plan in no view
    const lost = freshBoost('ok', { plans: { [A]: plan({ smartBidType: 0, budget: '50000000', view: 3 }) } });
    const r = await go(ARGS, lost);
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r).blocked, false);
    assert.match(r.err, /the plan was not found in the first five pages of the plan table's lists, so the platform's create flag could not be read; the platform decides/);
    assert.match(r.json().checks.createFlag, /not found/);
    assert.equal(sentTo(r, LIST_PATH).length, 2, 'one page per view: a short page is the end of a view');
});

test('the lists are read page after page (20 rows, the size real runs used) until the row is found or the fifth page is read', async () => {
    const many = Object.fromEntries(Array.from({ length: 60 }, (_, i) => [String(3000000000000000000n + BigInt(i)), plan({ smartBidType: 0, budget: '50000000', view: 1 })]));
    const found = await go(['--id', String(3000000000000000059n), ...ARGS.slice(2)], freshBoost('ok', { plans: many }));
    assert.equal(found.code, 0, found.err);
    assert.equal(sentTo(found, LIST_PATH).length, 3);
    assert.deepEqual(sentTo(found, LIST_PATH).map((s) => JSON.parse(s.body).page), [1, 2, 3]);
    assert.deepEqual(sentTo(found, LIST_PATH).map((s) => JSON.parse(s.body).page_size), [20, 20, 20]);
    assert.equal(found.json().checks.createFlag.view, 'product');
    const beyond = Object.fromEntries(Array.from({ length: 130 }, (_, i) => [String(3000000000000000000n + BigInt(i)), plan({ smartBidType: 0, budget: '50000000', view: 1 })]));
    const notFound = await go(['--id', String(3000000000000000129n), ...ARGS.slice(2)], freshBoost('ok', { plans: beyond }));
    assert.equal(sentTo(notFound, LIST_PATH).filter((s) => JSON.parse(s.body).uniPromShopView === 1).length, 5, 'five pages of the first view, no more');
    assert.match(notFound.err, /not found in the first five pages/);
});

test('the page\'s two name checks block: a name that exists (isOrderNameExist) and words the platform flags (check-text); the words are in the result', async () => {
    const taken = await go(ARGS, freshBoost('ok', { taken: new Set([NAME]) }));
    assert.equal(item(taken).blocked, true);
    assert.match(item(taken).detail, /the name already exists.*isOrderNameExist.*任务名称重复，请修改/s);
    assert.equal(taken.json().checks.nameExists, true);
    assert.equal(taken.json().checks.dangerWords, 0, 'the text check is made too: every problem is shown at once');
    const flagged = await go(ARGS, freshBoost('ok', { flagged: ['词甲', '词乙'] }));
    assert.equal(item(flagged).blocked, true);
    assert.match(item(flagged).detail, /flags 2 word\(s\) of the name.*请修改/s);
    assert.deepEqual(flagged.json().checks.flaggedWords, ['词甲', '词乙']);
    for (const r of [taken, flagged]) {
        const run = await go([...ARGS, '--execute'], r === taken ? freshBoost('ok', { taken: new Set([NAME]) }) : freshBoost('ok', { flagged: ['词甲'] }));
        assert.equal(run.code, 1);
        assert.equal(item(run).outcome, 'FAILED');
        assert.equal(item(run).notSent, true);
        assert.equal(sentTo(run, CREATE_PATH).length, 0);
    }
    // a check that does not carry the field says null (the page treats absence as "no problem"); it blocks nothing
    const unsure = await go(ARGS, freshBoost('ok', { existsBroken: () => ({ status_code: 0, message: 'success', data: {} }), textBroken: () => ({ status_code: 0, message: 'success', data: {} }) }));
    assert.equal(unsure.code, 0, unsure.err);
    assert.equal(item(unsure).blocked, false);
    assert.deepEqual([unsure.json().checks.nameExists, unsure.json().checks.dangerWords], [null, null]);
});

test('a task already listed on the plan is shown, not refused: the platform decides whether a second may exist', async () => {
    const state = freshBoost('ok', { tasks: { [A]: taskEntry() } });
    const r = await go(ARGS, state);
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r).blocked, false);
    assert.equal(item(r).currentValue, `task ${TASK}`);
    assert.deepEqual(r.json().existingTask, { id: TASK, name: '测试起量任务', budgetYuan: '234.5', startTime: '1790000000', endTime: '1790005400', showStatus: 2 });
    assert.equal(r.json().detailShape.raise.id, true);
    // after a real create the NEW task is the one read back, not the old one
    const run = await go([...ARGS, '--execute'], freshBoost('ok', { tasks: { [A]: taskEntry() } }));
    assert.equal(run.code, 0, run.err);
    assert.equal(item(run).outcome, 'VERIFIED_SUCCESS');
    assert.notEqual(run.json().readBack.task.id, TASK);
});

test('the platform refuses the create: FAILED with its own words (an account id it repeats is masked), the read-back confirms nothing was created, ONE create, exit 1', async () => {
    const state = freshBoost('refuse');
    const r = await go([...ARGS, '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'FAILED');
    assert.match(item(r).detail, /the platform refused this write and said why: status_code 40001 — 操作失败 <digits>/);
    assert.match(item(r).detail, /A later read confirms the value did not change/);
    assert.equal(sentTo(r, CREATE_PATH).length, 1, 'never retried');
    assert.deepEqual(r.json().restore, []);
    assert.equal(r.json().undo, undefined, 'nothing was created: no way back to name');
    assert.equal(Object.keys(state.tasks).length, 0);
    noSecrets(r);
});

test('the answer is lost after the platform applied the create: INDETERMINATE → the read-back shows the task → OBSERVED_DESIRED_STATE, never a success, never re-sent', async () => {
    for (const write of ['lost', 'empty']) {
        const state = freshBoost(write);
        const r = await go([...ARGS, '--execute'], state);
        assert.equal(Object.keys(state.tasks).length, 1, `${write}: the fake platform did apply it`);
        assert.equal(r.code, 1, write);
        assert.equal(item(r).outcome, 'OBSERVED_DESIRED_STATE', write);
        assert.match(r.err, /OUTCOME_UNKNOWN/);
        assert.equal(sentTo(r, CREATE_PATH).length, 1, write);
        assert.equal(r.json().platformWrites, 1);
        assert.match(r.json().undo, /^qianchuan boost-stop --id/, 'the task exists, so its way back is named');
        assert.match(r.json().next, /Do NOT run this command again first/);
    }
});

test('the platform accepts and does not apply: ACCEPTED_UNVERIFIED (no new task in the detail or the 起量任务 list), exit 1, and the result says not to run it again first', async () => {
    const state = freshBoost('ignored');
    const r = await go([...ARGS, '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(r).detail, /a later read shows \(no new task in the plan's detail and no new entry in the plan's 起量任务 list\)/);
    assert.match(r.json().next, /read the plan's detail .* and qianchuan boost-tasks before anything else\. Do NOT run this command again first: a second run creates a second task/s);
    assert.match(r.json().undo, /once the detail lists it; a separate command, and it cannot be undone/, 'the outcome is open, so the way back is named conditionally');
});

test('a wall in the create\'s answer: INDETERMINATE, nothing read after it, exit 76, and the run says the write was sent; the platform\'s login words are 77', async () => {
    const wall = await go([...ARGS, '--execute'], freshBoost('wall'));
    assert.equal(wall.code, 76);
    assert.equal(item(wall).outcome, 'INDETERMINATE');
    assert.equal(wall.json().stop.kind, 'wall');
    assert.equal(wall.json().stop.requestSent, true);
    assert.match(wall.err, /RISK_CONTROL.*The write was sent/);
    assert.equal(wall.seen.at(-1), post(CREATE_PATH), 'nothing was read after the wall');
    const login = await go([...ARGS, '--execute'], freshBoost('login'));
    assert.equal(login.code, 77);
    assert.equal(login.json().stop.kind, 'login');
    assert.equal(login.seen.at(-1), post(CREATE_PATH));
    assert.equal(sentTo(login, CREATE_PATH).length, 1);
});

test('a create the platform accepted but answered with a failedReason (the page reads it only for a failed create of another tool) is not trusted: INDETERMINATE → the read-back decides', async () => {
    const state = freshBoost('failedreason');
    const r = await go([...ARGS, '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'OBSERVED_DESIRED_STATE', 'the read-back shows the task, but the answer was not clean');
    assert.match(r.json().anomalies.join(' '), /failedReason/);
    assert.equal(sentTo(r, CREATE_PATH).length, 1);
    assert.deepEqual(parseCreateAnswer({ failedReason: {} }, { expectedIds: [A], idKind: 'id' }).anomalies, [], 'an empty failedReason is nothing');
    assert.deepEqual(parseCreateAnswer({ failedReason: null }, { expectedIds: [A], idKind: 'id' }).anomalies, []);
    assert.deepEqual(parseCreateAnswer(undefined, { expectedIds: [A], idKind: 'id' }).anomalies, [], 'an answer without data is an answer: the status_code said success');
    assert.equal(parseCreateAnswer({ failedReason: { 1: {} } }, { expectedIds: [A], idKind: 'id' }).trustworthy, false);
});

test('an answer whose data carries errorCount / errorDetails is not a clean acknowledgement (the base\'s own failure vocabulary is passed on): one that says something failed without saying which is INDETERMINATE, one that names the plan fails it — never VERIFIED_SUCCESS on a read-back alone', async () => {
    const opts = { expectedIds: [A], idKind: 'id' };
    const clean = parseCreateAnswer({ errorCount: 0, errorDetails: [] }, opts);
    assert.deepEqual(clean.anomalies, []);
    assert.equal(clean.trustworthy, true);
    assert.equal(clean.hasExplicitFailure, false);
    const unattributed = parseCreateAnswer({ errorCount: 1, errorDetails: [{ msg: '某个失败' }] }, opts);
    assert.equal(unattributed.hasUnattributedError, true);
    assert.equal(unattributed.trustworthy, false);
    assert.equal(parseCreateAnswer({ errorCount: 2 }, opts).hasUnattributedError, true, 'a count of errors with no detail at all');
    const named = parseCreateAnswer({ errorCount: 1, errorDetails: [{ id: A, msg: '创建失败' }] }, opts);
    assert.equal(named.failuresById.get(A), '创建失败', 'an error that names the plan fails it');
    assert.match(parseCreateAnswer({ errorCount: 'x' }, opts).anomalies.join(' '), /errorCount is present but is not a number of errors/);
    assert.match(parseCreateAnswer({ errorCount: 1, errorDetails: 'x' }, opts).anomalies.join(' '), /errorDetails is present but is not a list/);
    assert.deepEqual(parseCreateAnswer({ list: [{ id: '5' }], other: 1 }, opts).anomalies, [], 'what the page does not read is not read here: a list in data is not an acknowledgement of another id');
    assert.deepEqual(parseCreateAnswer({ errorCount: null, errorDetails: null }, opts).anomalies, []);
    assert.deepEqual(parseCreateAnswer({}, opts).anomalies, []);
    // a run: the platform applied the create (the read-back shows the task) but answered status_code 0 WITH an error it did not attribute
    const unsure = freshBoost('ok', { createData: () => ({ errorCount: 1, errorDetails: [{ msg: '某个失败' }] }) });
    const r = await go([...ARGS, '--execute'], unsure);
    assert.equal(Object.keys(unsure.tasks).length, 1, 'the task exists');
    assert.equal(item(r).outcome, 'OBSERVED_DESIRED_STATE', 'the read-back shows the task, but the answer said something failed and not what');
    assert.notEqual(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.equal(r.code, 1);
    assert.match(r.err, /OUTCOME_UNKNOWN/);
    assert.match(r.json().notes.join(' '), /the platform reported 1 error\(s\) it did not tie to any target/);
    assert.equal(sentTo(r, CREATE_PATH).length, 1, 'sent once');
    assert.match(r.json().undo, /^qianchuan boost-stop --id/, 'the task exists, so its way back is named');
    // an error that names the plan: the platform said FAILED for it; the read-back that contradicts it leaves the run in doubt, not a success
    const named2 = freshBoost('ok', { createData: () => ({ errorCount: 1, errorDetails: [{ id: A, msg: '创建失败' }] }) });
    const r2 = await go([...ARGS, '--execute'], named2);
    assert.notEqual(item(r2).outcome, 'VERIFIED_SUCCESS');
    assert.equal(r2.code, 1);
    // a clean errorCount 0 is still a clean acknowledgement: the read-back decides
    const fine = await go([...ARGS, '--execute'], freshBoost('ok', { createData: () => ({ errorCount: 0, errorDetails: [] }) }));
    assert.equal(fine.code, 0, fine.err);
    assert.equal(item(fine).outcome, 'VERIFIED_SUCCESS');
});

test('the read-back has two sources: a detail that never shows the map is confirmed by a NEW entry of the 起量任务 list (same budget, same duration); neither source showing the task is ACCEPTED_UNVERIFIED', async () => {
    const viaList = await go([...ARGS, '--execute'], freshBoost('ok', { detail: 'nomap' }));
    assert.equal(viaList.code, 0, viaList.err);
    assert.equal(item(viaList).outcome, 'VERIFIED_SUCCESS');
    assert.equal(viaList.json().readBack.source, 'interfere-list');
    assert.deepEqual(viaList.json().readBack.compared, ['budget', 'duration']);
    assert.equal(viaList.json().readBack.entry.budgetYuan, '123.45');
    assert.match(viaList.json().undo, /^qianchuan boost-stop --id 1000000000000000001 \(结束调控 of the plan's task once the detail lists it/, 'no task id was seen: the undo says what to do');
    const neither = await go([...ARGS, '--execute'], freshBoost('ok', { detail: 'nomap', latest: 'empty' }));
    assert.equal(neither.code, 1);
    assert.equal(item(neither).outcome, 'ACCEPTED_UNVERIFIED');
    assert.equal(neither.json().readBack.source, null);
    // the list could not be read before the write: said, not fatal; the detail still confirms
    const noBefore = await go([...ARGS, '--execute'], freshBoost('ok', { latest: 'error' }));
    assert.equal(noBefore.code, 0, noBefore.err);
    assert.equal(item(noBefore).outcome, 'VERIFIED_SUCCESS');
    assert.match(noBefore.json().newestBoostEntryBefore.unavailable, /data service busy|数据服务繁忙|40002/);
    // and with the list unreadable on both sides and the detail silent, nothing is claimed
    const none = await go([...ARGS, '--execute'], freshBoost('ok', { detail: 'nomap', latest: 'error' }));
    assert.equal(item(none).outcome, 'ACCEPTED_UNVERIFIED');
});

test('the 起量任务 list confirms only against a BASELINE that was read: when it could not be read before the write, an entry that was there all along is NOT the new task — ACCEPTED_UNVERIFIED, never VERIFIED_SUCCESS (the review finding: any newest entry was taken as new)', async () => {
    const oldEntry = () => { const t = Math.floor(Date.now() / 1000) - 86400 * 3; return historyEntry({ StartTime: bj(t), EndTime: bj(t + 5400), Budget: 12345000 }); };
    // the first read of the list (the baseline, before the write) fails; every later one is the fake's own list
    const brokenOnce = (state) => {
        let calls = 0;
        return () => {
            calls += 1;
            if (calls === 1) return { status_code: 40002, message: '数据服务繁忙' };
            return { status_code: 0, message: 'success', data: { InterfereInfos: state.history[A] ?? [], Pagination: { TotalPage: Math.min(1, (state.history[A] ?? []).length) } } };
        };
    };
    // 1. the platform accepted and made NO task; an old finished entry has the same budget (123.45) and duration (1.5 h) — the false claim of the finding
    const ignored = freshBoost('ignored', { detail: 'nomap', history: { [A]: [oldEntry()] } });
    ignored.latestBroken = brokenOnce(ignored);
    const stale = await go([...ARGS, '--execute'], ignored);
    assert.equal(Object.keys(ignored.tasks).length, 0, 'the platform made no task');
    assert.equal(sentTo(stale, CREATE_PATH).length, 1);
    assert.equal(item(stale).outcome, 'ACCEPTED_UNVERIFIED');
    assert.equal(stale.code, 1);
    assert.match(item(stale).detail, /a later read shows \(no new task in the plan's detail; the plan's 起量任务 list could not be read before the write, so a new entry cannot be told apart from one that was there already — it shows an entry now\)/);
    assert.equal(stale.json().readBack.source, null);
    assert.equal(stale.json().readBack.baseline, 'unavailable');
    assert.deepEqual(stale.json().readBack.compared, []);
    assert.match(stale.json().newestBoostEntryBefore.unavailable, /40002/);
    assert.match(stale.json().next, /Do NOT run this command again first: a second run creates a second task/);
    // 2. the platform DID make the task: without a baseline it cannot be told from an old entry either — nothing is claimed (the honest, conservative answer)
    const applied = freshBoost('ok', { detail: 'nomap' });
    applied.latestBroken = brokenOnce(applied);
    const fresh = await go([...ARGS, '--execute'], applied);
    assert.equal(Object.keys(applied.tasks).length, 1);
    assert.equal(item(fresh).outcome, 'ACCEPTED_UNVERIFIED');
    assert.equal(fresh.json().readBack.source, null);
    // 3. the detail still confirms a task without the list (its own evidence), baseline or not
    const viaDetail = freshBoost('ok');
    viaDetail.latestBroken = brokenOnce(viaDetail);
    const confirmed = await go([...ARGS, '--execute'], viaDetail);
    assert.equal(item(confirmed).outcome, 'VERIFIED_SUCCESS');
    assert.equal(confirmed.json().readBack.source, 'detail');
    // 4. with a baseline that WAS read — empty, or an older entry — the list path works as before
    const empty = await go([...ARGS, '--execute'], freshBoost('ok', { detail: 'nomap' }));
    assert.equal(item(empty).outcome, 'VERIFIED_SUCCESS');
    assert.equal(empty.json().readBack.source, 'interfere-list');
    assert.equal(empty.json().readBack.baseline, undefined);
    const older = await go([...ARGS, '--execute'], freshBoost('ok', { detail: 'nomap', history: { [A]: [oldEntry()] } }));
    assert.equal(item(older).outcome, 'VERIFIED_SUCCESS', 'an older entry in the baseline: the new one is a different entry');
    const sameOld = freshBoost('ignored', { detail: 'nomap', history: { [A]: [oldEntry()] } });
    const unchanged = await go([...ARGS, '--execute'], sameOld);
    assert.equal(item(unchanged).outcome, 'ACCEPTED_UNVERIFIED', 'baseline read, the newest entry did not change: nothing new');
});

test('a read-back that differs from the request is never a success: another name, another budget, another duration, an entry with no field to compare, a list entry that disagrees', async () => {
    const differ = async (tamper, pattern, label, extra = {}) => {
        const r = await go([...ARGS, '--execute'], freshBoost('ok', { tamper, ...extra }));
        assert.equal(r.code, 1, label);
        assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED', label);
        assert.match(item(r).detail, pattern, label);
        assert.notEqual(item(r).outcome, 'VERIFIED_SUCCESS');
    };
    await differ((e) => ({ ...e, name: '另一个名字' }), /its name is not the requested one/, 'name');
    await differ((e) => ({ ...e, budget: '99999' }), /its budget is not the requested one/, 'budget');
    await differ((e) => ({ ...e, endTime: String(Number(e.endTime) + 60) }), /its duration is not the requested one/, 'duration');
    await differ((e) => ({ id: e.id }), /a new task .* is listed, but its entry carries none of the requested fields to compare/, 'an entry of nothing but an id');
    await differ((e) => e, /the new 起量任务 entry: its budget is not the requested one/, 'the list disagrees', { detail: 'nomap', historyTamper: (h) => ({ ...h, Budget: 1 }) });
    await differ((e) => e, /the new 起量任务 entry: its duration is not the requested one/, 'the list disagrees on the duration', { detail: 'nomap', historyTamper: (h) => ({ ...h, EndTime: bj(Math.floor(Date.now() / 1000) + 9999) }) });
    await differ((e) => e, /start and end times are not in a form that gives a duration/, 'the list times are not readable', { detail: 'nomap', historyTamper: (h) => ({ ...h, StartTime: 'soon' }) });
});

test('the read-back that cannot be made keeps the write\'s outcome: the detail failing after the create leaves ACCEPTED_UNVERIFIED with the reason, and the run still exits 1', async () => {
    const state = freshBoost('ok', { detailBreak: 2 });
    const r = await go([...ARGS, '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(r).detail, /verification read failed: .*计划读取失败/);
    assert.equal(sentTo(r, CREATE_PATH).length, 1, 'the create was sent once and is not repeated');
    assert.equal(Object.keys(state.tasks).length, 1, 'the fake platform did create it');
});

test('an answer of another shape stops the run BEFORE any write (SCHEMA_MISMATCH, nothing created): the detail\'s map, the name check, the text check, the row\'s flag', async () => {
    const cases = [
        ['a map that is not an object', { mapOverride: [] }, /assistTaskInfoMap" is not an object/],
        ['an entry that is not an object', { mapOverride: { 1: 'x' } }, /not an object/],
        ['isExisted that is not true/false', { existsBroken: () => ({ status_code: 0, message: 'success', data: { isExisted: 'no' } }) }, /"isExisted" is not true\/false/],
        ['an isOrderNameExist answer without data', { existsBroken: () => ({ status_code: 0, message: 'success' }) }, /"data" is missing or not an object/],
        ['dangerWords that is not a list', { textBroken: () => ({ status_code: 0, message: 'success', data: { dangerWords: 'x' } }) }, /"dangerWords" is not a list of text/],
        ['dangerWords holding a non-text', { textBroken: () => ({ status_code: 0, message: 'success', data: { dangerWords: [1] } }) }, /"dangerWords" is not a list of text/],
        ['a row flag that is not true/false', { listBroken: () => ({ status_code: 0, message: 'success', data: { adInfos: [{ id: A, assistTaskAggInfo: { create: { visible: 'yes', editable: true, reason: '' }, assistTaskAggShowStatusMap: {} } }], adGoodsMap: {}, pagination: { page: 1, pageSize: 100, totalNum: '1' } } }) }, /create\.visible" is not true\/false/],
        ['a list answer without rows', { listBroken: () => ({ status_code: 0, message: 'success', data: { adGoodsMap: {}, pagination: { totalNum: '1' } } }) }, /"adInfos" is missing, not a list/],
    ];
    for (const [label, over, pattern] of cases) {
        const r = await go([...ARGS, '--execute'], freshBoost('ok', over));
        assert.equal(r.code, 1, label);
        assert.match(r.err, /SCHEMA_MISMATCH/, label);
        assert.match(r.err, pattern, label);
        assert.equal(sentTo(r, CREATE_PATH).length, 0, `${label}: nothing was created`);
        assert.equal(r.out, '', `${label}: nothing on stdout`);
    }
});

test('a platform error in a read before the write passes through with its words and code; nothing is created (a plan the platform does not know, a busy name check)', async () => {
    const unknown = await go(['--id', '1000000000000000777', ...ARGS.slice(2), '--execute'], freshBoost());
    assert.equal(unknown.code, 1);
    assert.match(unknown.err, /PLATFORM_ERROR.*40004.*计划不存在/s);
    assert.equal(sentTo(unknown, CREATE_PATH).length, 0);
    const busy = await go([...ARGS, '--execute'], freshBoost('ok', { existsBroken: () => ({ status_code: 50001, message: '名称服务繁忙' }) }));
    assert.equal(busy.code, 1);
    assert.match(busy.err, /50001.*名称服务繁忙/s);
    assert.equal(sentTo(busy, CREATE_PATH).length, 0, 'a check that could not be made is not a check that passed');
});

test('prototype keys in the platform\'s answer are data, not lookups: a detail map with __proto__ / constructor keys reads as no task', async () => {
    const state = freshBoost('ok', { mapOverride: JSON.parse('{"__proto__":{"id":"9"},"constructor":{"id":"8"},"toString":{"id":"7"}}') });
    const r = await go(ARGS, state);
    assert.equal(r.code, 0, r.err);
    assert.equal(r.json().existingTask, null);
    assert.deepEqual(r.json().detailShape.scenes, []);
});

test('a name with a run of six or more digits is masked in the printed request and the result says so; the request that is SENT carries the name as given', async () => {
    const name = '20260930起量';
    const r = await go(['--id', A, '--budget', '123.45', '--duration', '1.5', '--name', name, '--execute'], freshBoost());
    assert.equal(r.code, 0, r.err);
    assert.equal(r.json().request.body.Name, '<digits>起量');
    assert.match(r.json().requestMasking, /digit runs of six or more in the printed request are shown as <digits>/);
    assert.equal(JSON.parse(writesOf(r)[0].body).Name, name);
});

test('--out writes the result of a real create, and only what the stdout result says', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-boost-'));
    const file = path.join(dir, 'result.json');
    const r = await go([...ARGS, '--execute', '--out', file], freshBoost());
    assert.equal(r.code, 0, r.err);
    const written = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.equal(written.command, 'boost-start');
    assert.equal(written.platformWrites, 1);
    assert.equal(written.items[0].outcome, 'VERIFIED_SUCCESS');
    assert.doesNotMatch(fs.readFileSync(file, 'utf8'), new RegExp(`${AAVID}|${SHOP}`));
});

test('observeStart: a NEW task of the detail is compared field by field (only the fields it carries); else a NEW newest entry of the list by budget and duration; an unchanged newest entry is nothing new', () => {
    const before = { assist: { raise: null } };
    const afterWith = (task) => ({ assist: { raise: task } });
    const task = (over = {}) => ({ id: TASK, name: NAME, budgetUnits: '12345000', startTime: '1790000000', endTime: '1790005400', showStatus: null, operation: {}, ...over });
    const args = { budgetUnits: 12345000, durationSeconds: 5400, name: NAME };
    const ok = observeStart({ before, after: afterWith(task()), ...args });
    assert.equal(ok.value, `boost:${NAME}`);
    assert.deepEqual(ok.compared, ['name', 'budget', 'duration']);
    assert.equal(ok.source, 'detail');
    // only the fields the entry carries are compared
    const nameOnly = observeStart({ before, after: afterWith(task({ budgetUnits: null, startTime: null, endTime: null })), ...args });
    assert.deepEqual(nameOnly.compared, ['name']);
    assert.equal(nameOnly.value, `boost:${NAME}`);
    // the same task id as before is not new: the list decides
    const same = observeStart({ before: { assist: { raise: task() } }, after: afterWith(task()), latestBefore: { latest: null }, latestAfter: { latest: null }, ...args });
    assert.match(same.value, /^\(no new task/);
    // a big budget as digits compares as text, not as a float
    const big = observeStart({ before, after: afterWith(task({ budgetUnits: '99999999999000' })), ...args, budgetUnits: 99999999999000 });
    assert.match(big.value, /^boost:/);
    // the list: a new newest entry
    const entry = { startTime: '2026-09-30 10:00:00', endTime: '2026-09-30 11:30:00', budgetUnits: '12345000', raiseTarget: 0 };
    const viaList = observeStart({ before, after: afterWith(null), latestBefore: { latest: null }, latestAfter: { latest: entry }, ...args });
    assert.equal(viaList.value, `boost:${NAME}`);
    assert.equal(viaList.source, 'interfere-list');
    assert.equal(viaList.entry.budgetYuan, '123.45');
    // the newest entry did not change: nothing new
    const stale = observeStart({ before, after: afterWith(null), latestBefore: { latest: entry }, latestAfter: { latest: entry }, ...args });
    assert.match(stale.value, /^\(no new task/);
    // an entry that changed in any one of start, end, budget is new
    for (const change of [{ startTime: '2026-09-30 10:00:01' }, { endTime: '2026-09-30 11:30:01' }, { budgetUnits: '1' }]) {
        const r = observeStart({ before, after: afterWith(null), latestBefore: { latest: entry }, latestAfter: { latest: { ...entry, ...change } }, ...args });
        assert.notEqual(r.source, null, JSON.stringify(change));
    }
    // a list that could not be read before the write is said
    const unavailable = observeStart({ before, after: afterWith(null), latestBefore: { unavailable: 'x' }, latestAfter: { latest: null }, ...args });
    assert.match(unavailable.value, /could not be read before the write/);
    // and it is NO baseline: whatever the list shows afterwards — an entry that matches the request in budget and duration included — confirms nothing (the review finding)
    for (const latestBefore of [{ unavailable: 'x' }, null, undefined]) {
        const blind = observeStart({ before, after: afterWith(null), latestBefore, latestAfter: { latest: entry }, ...args });
        assert.equal(blind.source, null, JSON.stringify(latestBefore));
        assert.notEqual(blind.value, `boost:${NAME}`, JSON.stringify(latestBefore));
        assert.match(blind.value, /^\(no new task in the plan's detail; the plan's 起量任务 list could not be read before the write, so a new entry cannot be told apart from one that was there already — it shows an entry now\)$/);
        assert.deepEqual([blind.compared, blind.problems, blind.baseline], [[], [], 'unavailable']);
    }
    assert.match(observeStart({ before, after: afterWith(null), latestBefore: { unavailable: 'x' }, latestAfter: null, ...args }).value, /it shows nothing \(it could not be read after the write either\) now\)$/);
    assert.match(observeStart({ before, after: afterWith(null), latestBefore: { unavailable: 'x' }, latestAfter: { latest: null }, ...args }).value, /it shows no entry now\)$/);
    // a baseline that WAS read — with no entry in it (null), or an older one — makes the list usable
    assert.equal(observeStart({ before, after: afterWith(null), latestBefore: { latest: null, totalPage: 0 }, latestAfter: { latest: entry }, ...args }).value, `boost:${NAME}`);
    assert.equal(observeStart({ before, after: afterWith(null), latestBefore: { latest: { ...entry, startTime: '2026-09-01 10:00:00' } }, latestAfter: { latest: entry }, ...args }).value, `boost:${NAME}`);
    // the detail's own task does not need the list at all
    assert.equal(observeStart({ before, after: afterWith(task()), latestBefore: { unavailable: 'x' }, latestAfter: null, ...args }).value, `boost:${NAME}`);
    const never = observeStart({ before, after: afterWith(null), latestBefore: null, latestAfter: null, ...args });
    assert.match(never.value, /^\(no new task/);
    assert.equal(never.compared.length, 0);
});

test('the cleanup is observed: every run — preview, real, refused, blocked, wall, login, schema mismatch, usage error — closed as many transports as it made (makeBoostGo asserts it on each); none is made for a usage error', async () => {
    let made = 0;
    for (const [argv, state, expectMade] of [
        [ARGS, freshBoost(), 1], [[...ARGS, '--execute'], freshBoost('refuse'), 1], [[...ARGS, '--execute'], freshBoost('wall'), 1], [[...ARGS, '--execute'], freshBoost('login'), 1],
        [[...ARGS, '--execute'], freshBoost('ok', { mapOverride: [] }), 1], [['--id', LIVE, ...ARGS.slice(2), '--execute'], freshBoost(), 1], [['--id', 'x'], freshBoost(), 0],
    ]) {
        const r = await go(argv, state, { expectMade });
        made += r.factory.made;
        assert.equal(r.factory.closed, r.factory.made);
    }
    assert.equal(made, 6);
});
