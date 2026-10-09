import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as planRename from '../src/commands/qianchuan/plan-rename.mjs';
import { MAX_NAME_WEIGHT, checkPlanName, nameText, nameWeight, parseRenameAnswer } from '../src/commands/qianchuan/plan-rename.mjs';
import { planStateFrom } from '../src/commands/qianchuan/plan-state.mjs';
import {
    A, AAVID, B, C, assertSignedPost, DELETED, DETAIL_PATH, GFVERSION, NAME_PATH, OTHER_AAVID, OTHER_SHOP, SHOP, detailOf, fresh, item, makeGo, noSecrets, pageFactory,
    plan, platform, raw, runCommand, writesOf,
} from './qianchuan-plan-helpers.mjs';

// The write `qianchuan plan-rename`: the matrix of test/write-reference.test.mjs against a fake 千川 platform behind the real page transport,
// the name rules of the page's create form (weighted length, emoji, trimming) at their boundaries, and the request FIDELITY check — the
// request the command builds equals, literally, the one the plan table app's API wrapper builds (uni-pmc index~162 @80567 `Y`:
// POST /ad/api/pmc/v1/ad/name/update, { ad_id, text }, aavid and gfversion in the QUERY only). Every id, name and number here is made up.

const NAME = 'plan-rename';
const go = makeGo(planRename, NAME);
const writes = writesOf;
const NEW = '测试计划新';

test('nameWeight is the page\'s `nI`: a Chinese character or a full-width ！，。；：（）？ counts 2, everything else 1', () => {
    assert.equal(nameWeight('abc'), 3);
    assert.equal(nameWeight('测试'), 4);
    assert.equal(nameWeight('测试abc'), 7);
    assert.equal(nameWeight('！，。；：（）？'), 16);
    assert.equal(nameWeight('!,.;:()?'), 8, 'the ASCII twins count 1');
    assert.equal(nameWeight(''), 0);
    assert.equal(nameWeight('测'.repeat(50)), 100);
    assert.equal(MAX_NAME_WEIGHT, 100);
    assert.equal(nameWeight('ab 12_'), 6);
});

test('checkPlanName: text, not empty, no leading or trailing spaces, no control characters, weighted length at most 100, no emoji — each at its boundary', () => {
    const ok = (v) => checkPlanName(v, '--to');
    for (const good of ['测试计划新', 'plan', '测'.repeat(50), 'a'.repeat(100), `${'测'.repeat(49)}ab`, '#测试1*', '计划 2', '2024', '（测试）', 'a_b-c.d', '测试 中间']) assert.equal(ok(good), good, JSON.stringify(good));
    for (const [bad, words] of [
        ['', /is empty/], [' 测试', /leading or trailing spaces/], ['测试 ', /leading or trailing spaces/], [' ', /leading or trailing spaces|is empty/], ['\t测试', /leading or trailing spaces/],
        ['测\n试', /control character/], ['测\u0000试', /control character/], ['测\u007f试', /control character/], ['a\tb', /control character/],
        ['测'.repeat(51), /too long: weighted length 102 > 100/], ['a'.repeat(101), /weighted length 101 > 100/], [`${'测'.repeat(50)}a`, /weighted length 101/],
        ['测试😀', /emoji/], ['❤️计划', /emoji/], ['✅ 完成', /emoji/], ['👨‍👩‍👧', /emoji/], ['🇨🇳', /emoji/],
    ]) assert.throws(() => ok(bad), words, JSON.stringify(bad));
    for (const bad of [undefined, null, 12, true, {}, [], ['a']]) assert.throws(() => ok(bad), /--to must be text/, String(JSON.stringify(bad)));
    assert.throws(() => checkPlanName('', 'agreement target 1: "to"'), /agreement target 1: "to" is empty/);
});

test('nameText is the name as text, "(no name)" for a plan without one', () => {
    const s = (name) => planStateFrom(detailOf(A, plan({ name })), A, 'x');
    assert.equal(nameText(s('测试计划Q')), '测试计划Q');
    assert.equal(nameText(s(null)), '(no name)');
    assert.equal(nameText(s(12345)), '12345');
});

test('a preview reads the plan and writes nothing: one GET, the current name and the requested one, the request with the digits of the name hidden and the exact name beside it', async () => {
    const r = await go(['--id', A, '--to', '测试20260929'], fresh());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, [`GET ${DETAIL_PATH}`]);
    assert.deepEqual(writes(r), []);
    assert.deepEqual(r.state.bodies, []);
    const res = r.json();
    assert.equal(res.executed, false);
    assert.equal(res.overall, 'PREVIEW_ONLY');
    assert.equal(res.platformWrites, 0);
    assert.deepEqual([item(r).currentValue, item(r).desiredValue, item(r).outcome], ['测试计划A', '测试20260929', 'PREVIEW']);
    assert.equal(res.command, 'plan-rename');
    assert.deepEqual(res.request, {
        method: 'POST', path: NAME_PATH, query: { aavid: '<digits>', gfversion: GFVERSION }, body: { ad_id: A, text: '测试<digits>' },
    }, 'the printed request hides the digits of the name (they look like an account id); requested carries the name');
    assert.deepEqual(res.requested, [{ id: A, name: '测试20260929', weight: 12 }]);
    assert.equal(res.evidence.grade, 'B', 'the plan detail\'s header builds exactly this request in both builds of the page (read in the saved page code, 2026-10-09): a request the page\'s code builds, no native capture');
    assert.equal(res.evidence.callSiteInStore, true);
    assert.equal(res.evidence.seenOnTheWire, false);
    assert.deepEqual(res.state.map((s) => [s.id, s.name, s.switch, s.delivery, s.deleted]), [[A, '测试计划A', 'on', '投放中', false]]);
    assert.doesNotMatch(r.err, /no identity check was requested/);
    noSecrets(r);
});

test('a preview of a plan that already has the requested name says so and shows no request', async () => {
    const r = await go(['--id', A, '--to', '测试计划A'], fresh());
    assert.equal(item(r).outcome, 'NO_CHANGE_NEEDED');
    assert.equal(r.json().request, undefined);
    assert.equal(r.json().evidence, null);
    assert.deepEqual(r.json().requested, []);
    const real = await go(['--id', A, '--to', '测试计划A', '--execute'], fresh());
    assert.equal(real.code, 0, real.err);
    assert.deepEqual(writes(real), []);
    assert.equal(real.json().platformWrites, 0);
});

test('rename a plan for real, with the identity check first: identity, state, conflict re-read, ONE write, read-back — VERIFIED_SUCCESS, and the way back', async () => {
    const state = fresh();
    const r = await go(['--id', A, '--to', NEW, '--from', '测试计划A', '--execute', '--expect-shop-id', SHOP, '--expect-aavid', AAVID], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, [
        'GET /ad/api/v1/account/user/info', `GET ${DETAIL_PATH}`, `GET ${DETAIL_PATH}`, `POST ${NAME_PATH}`, `GET ${DETAIL_PATH}`,
    ]);
    assert.deepEqual(r.factory.ledger.map((l) => l.purpose), ['identity-precheck', 'request', 'request', 'write', 'request']);
    assert.equal(state.plans[A].name, NEW);
    assert.equal(state.plans[B].name, '测试计划B', 'the other plan is untouched');
    const res = r.json();
    assert.equal(res.overall, 'VERIFIED');
    assert.equal(res.platformWrites, 1);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r).observedValue, NEW);
    assert.match(item(r).detail, /Checked unchanged: budget, budgetMode, budgetModeView, smartBidType, ecpRoi2Goal, adOptType/);
    assert.match(item(r).detail, /Expected change also observed: modifyTime: 1789500000 -> 1789500999/);
    assert.deepEqual(res.restore, [{ targetId: A, to: '测试计划A', from: NEW }]);
    assert.equal(res.transport.identity.verdict, 'MATCH');
    assert.match(res.note, /request: what was sent/);
    noSecrets(r);
});

test('THE REQUEST FIDELITY: what is sent equals, literally, the request derived from the page code — method, path, content type, query, body { ad_id, text } in that order, the name exactly as given', async () => {
    const r = await go(['--id', A, '--to', '测试20260929 甲', '--execute'], fresh());
    assert.equal(r.code, 0, r.err);
    const [w] = writes(r);
    assert.equal(writes(r).length, 1);
    assert.equal(w.method, 'POST');
    assert.equal(w.path, NAME_PATH);
    assert.equal(NAME_PATH, '/ad/api/pmc/v1/ad/name/update', 'bL "/ad/api/pmc/v1" + "/ad/name/update" (updateNamePmc)');
    assert.deepEqual(w.query, { aavid: AAVID, gfversion: GFVERSION }, 'the request layer writes params.aavid and params.gfversion, nothing else');
    assertSignedPost(w);
    assert.equal(w.body, JSON.stringify({ ad_id: A, text: '测试20260929 甲' }));
    assert.deepEqual(Object.keys(JSON.parse(w.body)), ['ad_id', 'text']);
    assert.equal(typeof JSON.parse(w.body).ad_id, 'string');
    assert.equal(JSON.parse(w.body).aavid, undefined, 'the account is in the query only');
    assert.equal(r.state.plans[A].name, '测试20260929 甲', 'the name the platform got is the one given, digits and all (only the printed request hides them)');
    const named = await go(['--id', A, '--to', NEW, '--execute', '--aavid', OTHER_AAVID], fresh());
    assert.deepEqual(writes(named)[0].query, { aavid: OTHER_AAVID, gfversion: GFVERSION });
    assert.equal(writes(named)[0].body.includes(OTHER_AAVID), false);
    // names with quotes, backslashes and non-BMP characters that are not emoji travel as JSON text
    const odd = await go(['--id', A, '--to', 'a"b\\c\'d', '--execute'], fresh());
    assert.equal(JSON.parse(writes(odd)[0].body).text, 'a"b\\c\'d');
});

test('another login: exit 79 and NOTHING else is sent; without --expect-* a real write says so once, and still goes out', async () => {
    const state = fresh('ok', undefined, { shop: OTHER_SHOP });
    const r = await go(['--id', A, '--to', NEW, '--execute', '--expect-shop-id', SHOP], state);
    assert.equal(r.code, 79);
    assert.deepEqual(r.seen, ['GET /ad/api/v1/account/user/info']);
    assert.equal(state.plans[A].name, '测试计划A');
    const plain = await go(['--id', A, '--to', NEW, '--execute'], fresh());
    assert.equal(plain.code, 0, plain.err);
    assert.match(plain.err, /no identity check was requested for this write/);
});

test('the approved current name (--from): a plan that no longer has it is STATE_CONFLICT and nothing is sent; a name that moves between the read and the write is caught too', async () => {
    const state = fresh();
    const r = await go(['--id', A, '--to', NEW, '--from', '别的名字', '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'STATE_CONFLICT');
    assert.match(item(r).detail, /approved baseline was 别的名字, but this target currently reads 测试计划A/);
    assert.deepEqual(writes(r), []);
    assert.equal(r.json().overall, 'REFUSED');
    const preview = await go(['--id', A, '--to', NEW, '--from', '别的名字'], fresh());
    assert.equal(preview.code, 0, preview.err);
    assert.equal(item(preview).outcome, 'STATE_CONFLICT');
    assert.match(preview.err, /\[PREVIEW\] 1 target\(s\) would be refused by a run with --execute/);
    const moved = fresh();
    let reads = 0;
    moved.readBroken = (id) => { reads += 1; return detailOf(id, plan({ name: reads >= 2 ? '测试计划Y' : '测试计划A' })); };
    const late = await go(['--id', A, '--to', NEW, '--from', '测试计划A', '--execute'], moved);
    assert.equal(late.code, 1);
    assert.match(item(late).detail, /state changed after approval \(approved 测试计划A, now 测试计划Y\)/);
    assert.deepEqual(writes(late), []);
});

test('a plan that reads as deleted is BLOCKED for a rename: FAILED, nothing sent — also when its name already is the requested one (a deleted plan is not "already at the requested value")', async () => {
    const state = fresh('ok', { [A]: plan(DELETED), [B]: plan() });
    const preview = await go(['--id', A, '--to', NEW], state);
    assert.equal(item(preview).blocked, true);
    assert.match(item(preview).detail, /blocked \(the plan reads as deleted \(adDeliveryType 4\); a deleted plan cannot be renamed\)/);
    assert.equal(preview.json().request, undefined);
    const r = await go(['--id', A, '--to', NEW, '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'FAILED');
    assert.equal(item(r).notSent, true);
    assert.deepEqual(writes(r), []);
    assert.equal(r.json().platformWrites, 0);
    // the name is the requested one: the block still wins over "already at the requested value"
    const same = await go(['--id', A, '--to', '测试计划A'], fresh('ok', { [A]: plan(DELETED) }));
    assert.equal(item(same).blocked, true);
    assert.notEqual(item(same).outcome, 'NO_CHANGE_NEEDED');
    assert.match(item(same).detail, /blocked \(the plan reads as deleted/);
    assert.doesNotMatch(item(same).detail, /already at the requested value/);
    const sameRun = await go(['--id', A, '--to', '测试计划A', '--execute'], fresh('ok', { [A]: plan(DELETED) }));
    assert.equal(sameRun.code, 1);
    assert.equal(item(sameRun).outcome, 'FAILED');
    assert.equal(item(sameRun).notSent, true);
    assert.deepEqual(writes(sameRun), []);
    // a plan that is not deleted and already has the name IS no change
    const plain = await go(['--id', A, '--to', '测试计划A', '--execute'], fresh());
    assert.equal(plain.code, 0, plain.err);
    assert.equal(item(plain).outcome, 'NO_CHANGE_NEEDED');
});

test('the platform refuses: FAILED with its own words (an account id it repeats is masked), the read-back confirms the name did not change, ONE write', async () => {
    const state = fresh('refuse');
    const r = await go(['--id', A, '--to', NEW, '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'FAILED');
    assert.match(item(r).detail, /the platform refused this write and said why: status_code 40001 — 操作失败 <digits>/);
    assert.match(item(r).detail, /A later read confirms the value did not change/);
    assert.equal(writes(r).length, 1, 'never retried');
    assert.equal(state.plans[A].name, '测试计划A');
    assert.deepEqual(r.json().restore, []);
    noSecrets(r);
});

test('a lost answer, an empty 200, an accepted-but-ignored rename: each is the outcome the evidence earns, never a success without the name reading back', async () => {
    const lost = await go(['--id', A, '--to', NEW, '--execute'], fresh('lost'));
    assert.equal(lost.state.plans[A].name, NEW);
    assert.equal(item(lost).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(lost.err, /OUTCOME_UNKNOWN/);
    assert.equal(writes(lost).length, 1, 'never re-sent');
    assert.deepEqual(lost.json().restore, [{ targetId: A, to: '测试计划A', from: NEW }]);
    const empty = await go(['--id', A, '--to', NEW, '--execute'], fresh('empty'));
    assert.equal(item(empty).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(item(empty).detail, /the answer is not JSON \(HTTP 200, 0 bytes\)/);
    const ignored = await go(['--id', A, '--to', NEW, '--execute'], fresh('ignored'));
    assert.equal(item(ignored).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(ignored).detail, /a later read still shows the previous value/);
    assert.equal(ignored.code, 1);
});

test('data.result.flag (the historical tool\'s answer shape): true is fine, false or a non-boolean makes the answer untrustworthy — with the name applied the read-back only OBSERVES it, without it the target stays INDETERMINATE', async () => {
    const yes = await go(['--id', A, '--to', NEW, '--execute'], fresh('ok', undefined, { nameData: { result: { flag: true } } }));
    assert.equal(yes.code, 0, yes.err);
    assert.equal(item(yes).outcome, 'VERIFIED_SUCCESS');
    const no = await go(['--id', A, '--to', NEW, '--execute'], fresh('ok', undefined, { nameData: { result: { flag: false } } }));
    assert.equal(no.code, 1);
    assert.equal(item(no).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(no.json().anomalies.join('; '), /data\.result\.flag false/);
    const noIgnored = await go(['--id', A, '--to', NEW, '--execute'], fresh('ignored', undefined, { nameData: { result: { flag: false } } }));
    assert.equal(item(noIgnored).outcome, 'INDETERMINATE');
    assert.match(item(noIgnored).detail, /structurally inconsistent/);
    const odd = await go(['--id', A, '--to', NEW, '--execute'], fresh('ok', undefined, { nameData: { result: { flag: 'yes' } } }));
    assert.match(odd.json().anomalies.join('; '), /neither true nor false/);
    assert.equal(item(odd).outcome, 'OBSERVED_DESIRED_STATE');
    // the pure function, whichever way
    const opts = { expectedIds: [A], idKind: 'adId', endpointName: 'x', contract: { successList: 'unknown', counters: 'unknown' }, knownNotices: [], envelope: null };
    for (const data of [{}, undefined, null, { result: null }, { result: {} }, { result: { flag: true } }, { result: { flag: null } }]) {
        const p = parseRenameAnswer(data, opts);
        assert.equal(p.anomalies.length, 0, JSON.stringify(data));
        assert.equal(p.acknowledgedIds.size, 0, 'the answer itself acknowledges nobody');
    }
    assert.equal(parseRenameAnswer({ result: { flag: false } }, opts).trustworthy, false);
});

test('a wall in the write\'s answer: exit 76, INDETERMINATE, the write was sent; the login words: exit 77; the page could not start the request: FAILED notSent', async () => {
    const wall = await go(['--id', A, '--to', NEW, '--execute'], fresh('wall'));
    assert.equal(wall.code, 76);
    assert.equal(item(wall).outcome, 'INDETERMINATE');
    assert.equal(wall.json().stop.requestSent, true);
    assert.equal(wall.seen.at(-1), `POST ${NAME_PATH}`);
    const login = await go(['--id', A, '--to', NEW, '--execute'], fresh('login'));
    assert.equal(login.code, 77);
    assert.equal(login.json().stop.kind, 'login');
    const state = fresh();
    const factory = pageFactory((req) => (req.url.pathname === NAME_PATH ? raw({ sent: false, error: 'could not create the request' }) : platform(state)(req)));
    const r = await runCommand(['--id', A, '--to', NEW, '--execute'], planRename, NAME, factory);
    assert.equal(r.code, 1);
    assert.equal(r.json().items[0].outcome, 'FAILED');
    assert.equal(r.json().items[0].notSent, true);
    assert.equal(r.json().platformWrites, 0);
    assert.equal(factory.closed, factory.made);
});

test('the write changes something it was not asked to (the ROI goal): CHANGED_WITH_SIDE_EFFECT, exit 1', async () => {
    const r = await go(['--id', A, '--to', NEW, '--execute'], fresh('sideeffect'));
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'CHANGED_WITH_SIDE_EFFECT');
    assert.match(item(r).detail, /ecpRoi2Goal: 2.5 -> 3.5/);
});

test('the way back: a run\'s restore, written as an agreement, is accepted and executed by the same command; a name in parentheses has no restore entry', async () => {
    const state = fresh();
    const first = await go(['--id', A, '--to', NEW, '--from', '测试计划A', '--execute'], state);
    assert.equal(first.code, 0, first.err);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-agreement-'));
    const back = path.join(dir, 'back.json');
    fs.writeFileSync(back, JSON.stringify({ targets: first.json().restore.map((x) => ({ id: x.targetId, to: x.to, from: x.from })) }));
    const undone = await go(['--agreement', back, '--execute'], state);
    assert.equal(undone.code, 0, undone.err);
    assert.equal(state.plans[A].name, '测试计划A', 'restored');
    assert.deepEqual(undone.json().restore, [{ targetId: A, to: NEW, from: '测试计划A' }]);
    const already = await go(['--agreement', back, '--execute'], state);
    assert.equal(item(already).outcome, 'NO_CHANGE_NEEDED');
    state.plans[A].name = '测试计划Z';
    const stale = await go(['--agreement', back, '--execute'], state);
    assert.equal(item(stale).outcome, 'STATE_CONFLICT');
    assert.deepEqual(writes(stale), []);
    // a name in parentheses reads as "no value" to the write base: no restore entry (documented in the help)
    const paren = fresh('ok', { [A]: plan({ name: '(草稿)' }), [B]: plan() });
    const r = await go(['--id', A, '--to', NEW, '--execute'], paren);
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r).currentValue, '(草稿)');
    assert.deepEqual(r.json().restore, []);
    assert.equal(item(r).restore, null);
    // the restore of a name with spaces and punctuation inside is exact
    const inner = fresh('ok', { [A]: plan({ name: '计划 A，第2版' }), [B]: plan() });
    const two = await go(['--id', A, '--to', NEW, '--execute'], inner);
    assert.deepEqual(two.json().restore, [{ targetId: A, to: '计划 A，第2版', from: NEW }]);
});

test('a restore entry this command would itself refuse is not offered: a previous name with a trailing / leading space, an emoji, a control character or a weighted length over 100 has NO restore entry and a note says why — currentValue keeps what the name was; an ordinary name keeps its way back', async () => {
    const refused = [
        ['旧名 ', /leading or trailing spaces/],
        [' 旧名', /leading or trailing spaces/],
        ['旧名😀', /holds an emoji/],
        ['旧\t名', /holds a control character/],
        ['甲'.repeat(60), /too long: weighted length 120 > 100/],
    ];
    for (const [old, why] of refused) {
        const shown = JSON.stringify(old);
        const state = fresh('ok', { [A]: plan({ name: old }) });
        const r = await go(['--id', A, '--to', NEW, '--execute'], state);
        assert.equal(r.code, 0, `${shown}: ${r.err}`);
        assert.equal(item(r).outcome, 'VERIFIED_SUCCESS', shown);
        assert.equal(item(r).currentValue, old, `${shown}: what the name was is kept`);
        assert.deepEqual(r.json().restore, [], shown);
        assert.equal(item(r).restore, null, shown);
        const note = r.json().notes.join(' ');
        assert.match(note, new RegExp(`no restore entry for ${A}: the name it read before is one this command would refuse`), shown);
        assert.match(note, why, shown);
        assert.match(r.err, /note: no restore entry for/, shown);
        // the entry the run would have printed is not executable: this command refuses that name as --to
        const back = await go(['--id', A, '--to', old, '--execute'], fresh('ok', { [A]: plan({ name: NEW }) }), { expectMade: 0 });
        assert.equal(back.code, 2, shown);
    }
    // an ordinary name: the way back stays, and there is no such note
    const ordinary = await go(['--id', A, '--to', NEW, '--execute'], fresh());
    assert.deepEqual(ordinary.json().restore, [{ targetId: A, to: '测试计划A', from: NEW }]);
    assert.equal(ordinary.json().notes ?? null, null);
    // a name at the limit (weighted 100) and one with inner spaces are accepted by the command, so their way back stays
    const edge = '甲'.repeat(50);
    const atLimit = await go(['--id', A, '--to', NEW, '--execute'], fresh('ok', { [A]: plan({ name: edge }) }));
    assert.deepEqual(atLimit.json().restore, [{ targetId: A, to: edge, from: NEW }]);
    // one plan per run, so the note names one id; a plan that was not written has no restore entry and no note
    const refusedWrite = await go(['--id', A, '--to', NEW, '--execute'], fresh('refuse', { [A]: plan({ name: '旧名 ' }) }));
    assert.equal(refusedWrite.json().notes ?? null, null);
});

test('the emoji check is an approximation that refuses MORE than the page\'s emoji library may — the text-presentation symbols © ® ™ are refused as emoji: the help says so, and a previous name holding one has no restore entry (a note says why) while its way back is not executable', async () => {
    for (const sym of ['©', '®', '™']) {
        assert.throws(() => checkPlanName(`计划${sym}`, '--to'), /holds an emoji/, sym);
        const state = fresh('ok', { [A]: plan({ name: `旧名${sym}` }) });
        const r = await go(['--id', A, '--to', NEW, '--execute'], state);
        assert.equal(r.code, 0, `${sym}: ${r.err}`);
        assert.deepEqual(r.json().restore, [], sym);
        assert.match(r.json().notes.join(' '), /no restore entry for .*holds an emoji/, sym);
        assert.equal(item(r).currentValue, `旧名${sym}`, `${sym}: what the name was is kept`);
    }
    const help = await go(['--help'], fresh(), { expectMade: 0 });
    assert.match(help.out.replace(/\s+/g, ' '), /it also refuses the text-presentation symbols such as ©, ® and ™/);
});

test('the grade says how strong the evidence is: B — the plan detail\'s header (both builds of the detail page) builds exactly this request through the table app\'s wrapper, no native UI request capture; the plan TABLES have no rename entry; tool renames have independent real read-back evidence (2026-09-30, 2026-10-08, 2026-10-10)', async () => {
    const r = await go(['--id', A, '--to', NEW], fresh());
    const evidence = r.json().evidence;
    assert.deepEqual([evidence.grade, evidence.seenOnTheWire, evidence.callSiteInStore], ['B', false, true]);
    assert.match(evidence.basis, /the plan DETAIL header's rename builds exactly this request in both builds of the page \(Vue: AdDetailTabs~16\.f832b241\.js module 787579 `edit-name` @26803 → uni-pmc index~162 @80567 `Y`; React: qc-pmc 601\.72eee48d6d\.js `es` @21711 → K\$t @21961\), read in the saved page code on 2026-10-09/);
    assert.match(evidence.basis, /the plan TABLES have no rename entry/);
    assert.match(evidence.basis, /the page's other rename path is the plan edit form: the name rides on the whole-plan update \(uni-creation index~95 @19404 OrderNameUpdateOrder \/ UpdateSubmitFn, \{ adName \}\)/);
    assert.match(evidence.basis, /tool renames were accepted and independently read back on 2026-09-30 and 2026-10-08 \(全域 控成本 test plans\) and on 2026-10-10 \(a 乘方 test plan; docs\/VALIDATION\.md sections 21, 33, 44\)/);
    assert.doesNotMatch(evidence.basis, /one authorized tool rename/);
    assert.match(evidence.basis, /no native UI request capture of the header's rename exists/);
    assert.doesNotMatch(evidence.basis, /nothing in the store calls that wrapper|native UI call-site evidence remains absent/);
    const real = await go(['--id', A, '--to', NEW, '--execute'], fresh());
    assert.equal(real.json().evidence.grade, 'B');
    // nothing described, nothing graded
    const same = await go(['--id', A, '--to', '测试计划A'], fresh());
    assert.equal(same.json().evidence, null);
});

test('DY_TRANSPORT never turns this write into an HTTP write: a real run with DY_TRANSPORT=http goes over the page transport (one made, one closed); --transport http is refused before anything is made', async () => {
    const state = fresh();
    const r = await go(['--id', A, '--to', NEW, '--execute'], state, { env: { DY_TRANSPORT: 'http' } });
    assert.equal(r.code, 0, r.err);
    assert.equal(r.json().transport.kind, 'page');
    assert.equal(r.factory.made, 1);
    assert.equal(writes(r).length, 1);
    assert.equal(state.plans[A].name, NEW);
    const refused = await go(['--id', A, '--to', NEW, '--execute', '--transport', 'http'], fresh(), { env: { DY_TRANSPORT: 'http' }, expectMade: 0 });
    assert.equal(refused.code, 2);
    assert.match(refused.err, /--transport http is not available for this write command/);
    assert.deepEqual(refused.factory.sent, []);
});

test('the scope is said where the id is asked for: the 全域推广 table\'s id (qianchuan uni-campaigns); 标准推广 plans (qianchuan campaigns) are NOT covered — in the help and in the usage hint', async () => {
    const help = await go(['--help'], fresh(), { expectMade: 0 });
    const flat = help.out.replace(/\s+/g, ' ');
    assert.doesNotMatch(flat, /uni-campaigns \/ campaigns/, 'campaigns lists 标准推广 plans, whose own table requests were not read');
    assert.match(flat, /--id <id> the plan's id \(digits; ONE plan per run, as the page renames one\) — the "id" of a row of qianchuan uni-campaigns/);
    assert.match(flat, /Scope: the requests are the 全域推广 plan table's own\. Plans of the 标准推广 table \(qianchuan campaigns\) are NOT covered/);
    const hint = await go(['--to', NEW], fresh(), { expectMade: 0 });
    assert.equal(hint.code, 2);
    assert.match(hint.err, /uni-campaigns \(全域推广 plans; 标准推广 plans are not covered\)/);
    assert.doesNotMatch(hint.err, /uni-campaigns \/ campaigns/);
});

test('an answer that is ANOTHER plan\'s detail is SCHEMA_MISMATCH before any write, and in the read-back it leaves the write as sent and never verified', async () => {
    const other = fresh();
    other.readBroken = () => detailOf(B, plan({ name: '测试计划B' }));
    for (const argv of [['--id', A, '--to', NEW], ['--id', A, '--to', NEW, '--execute']]) {
        const r = await go(argv, other);
        assert.equal(r.code, 1);
        assert.match(r.err, /SCHEMA_MISMATCH.*not the plan asked for/);
        assert.deepEqual(writes(r), []);
    }
    const later = fresh();
    let reads = 0;
    later.readBroken = (id) => { reads += 1; return reads === 1 ? detailOf(id, plan()) : detailOf(B, plan({ name: NEW })); };
    const r = await go(['--id', A, '--to', NEW, '--execute'], later);
    assert.equal(writes(r).length, 1);
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED', 'B having that name is not A having it');
    assert.match(item(r).detail, /verification read failed: .*not the plan asked for/);
    const unknown = await go(['--id', C, '--to', NEW, '--execute'], fresh());
    assert.equal(unknown.code, 1);
    assert.match(unknown.err, /PLATFORM_ERROR.*计划不存在/);
    assert.deepEqual(writes(unknown), []);
});

test('usage errors come before anything is made or sent: no transport, no request — every one exits 2', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-agreement-'));
    const write = (name, data) => { const f = path.join(dir, name); fs.writeFileSync(f, typeof data === 'string' ? data : JSON.stringify(data)); return f; };
    const two = write('two.json', { targets: [{ id: A, to: 'x' }, { id: B, to: 'y' }] });
    const numeric = write('numeric.json', { targets: [{ id: A, to: 2024 }] });
    const emoji = write('emoji.json', { targets: [{ id: A, to: '测试😀' }] });
    const badFrom = write('badfrom.json', { targets: [{ id: A, to: 'x', from: 12 }] });
    const emptyFrom = write('emptyfrom.json', { targets: [{ id: A, to: 'x', from: '' }] });
    const ok = write('ok.json', { targets: [{ id: A, to: '新名字' }] });
    const cases = [
        [[], '--id is required'], [['--id', A], '--to is required'], [['--to', 'x'], '--id is required'],
        [['--id', 'abc', '--to', 'x'], 'not an id'], [['--id', `${A},${B}`, '--to', 'x'], 'at most 1'], [['--id', 'constructor', '--to', 'x'], 'not an id'],
        [['--id', A, '--to', ''], '--to is empty'], [['--id', A, '--to', ' x'], 'leading or trailing spaces'], [['--id', A, '--to', 'x\ny'], 'control character'],
        [['--id', A, '--to', '测'.repeat(51)], 'too long'], [['--id', A, '--to', '测试😀'], 'emoji'], [['--id', A, '--to', 'x', '--from', ''], 'cannot be empty'],
        [['--id', A, '--to', 'x', '--aavid', 'abc'], '--aavid must be digits'], [['--id', A, '--to', 'x', '--transport', 'http'], '--transport http is not available for this write command'],
        [['--id', A, '--to', 'x', '--expect-shop-id', 'abc'], 'digits'], [['--id', A, '--to', 'x', '--bogus'], 'unknown option'],
        [['--id', A, '--to', 'x', '--out', '/nonexistent-dy-dir/result.json'], '--out /nonexistent-dy-dir/result.json: its directory does not exist'],
        [['--agreement', two], 'at most 1'], [['--agreement', numeric], '"to" must be text'], [['--agreement', emoji], 'emoji'],
        [['--agreement', badFrom], '"from" must be text'], [['--agreement', emptyFrom], '"from" cannot be empty'], [['--agreement', '/nonexistent/agreement.json'], 'cannot read --agreement'],
        [['--agreement', ok, '--id', A], 'not both'], [['--agreement', ok, '--to', 'x'], 'not both'], [['--agreement', ok, '--from', 'x'], 'not both'],
    ];
    for (const [argv, words] of cases) {
        const r = await go(argv, fresh(), { expectMade: 0 });
        assert.equal(r.code, 2, `${argv.join(' ')} → ${r.err}`);
        assert.ok(r.err.includes(words) || new RegExp(words).test(r.err), `${argv.join(' ')}: ${r.err}`);
        assert.deepEqual(r.factory.sent, [], `nothing was sent (${argv.join(' ')})`);
    }
    const first = await go(['--aavid', 'abc'], fresh(), { expectMade: 0 });
    assert.match(first.err, /--aavid must be digits/);
});

test('a tab that holds no account is a usage error after the transport is made — closed, nothing sent; --aavid supplies one', async () => {
    const r = await go(['--id', A, '--to', NEW], fresh(), { context: { aavid: null, gfversion: GFVERSION } });
    assert.equal(r.code, 2);
    assert.match(r.err, /no advertiser account/);
    assert.deepEqual(r.factory.sent, [], 'nothing was sent');
    const given = await go(['--id', A, '--to', NEW, '--aavid', AAVID], fresh(), { context: { aavid: null, gfversion: GFVERSION } });
    assert.equal(given.code, 0, given.err);
});

test('--help says what the command is: one plan, the platform function and the request, what is weaker about its evidence, the name rules, the availability levels, no HTTP', async () => {
    const r = await go(['--help'], fresh(), { expectMade: 0 });
    assert.equal(r.code, 0);
    assert.match(r.out, /^dy qianchuan plan-rename — rename ONE plan \(WRITE: a preview unless --execute\)/);
    assert.match(r.out, /POST \/ad\/api\/pmc\/v1\/ad\/name\/update \{ ad_id, text \}/);
    const flat = r.out.replace(/\s+/g, ' ');
    assert.match(flat, /Platform function: the name of a plan, edited in the plan DETAIL's header \(an info-bar item of the Vue detail page, a pencil of the React one; the plan tables have no rename entry\)/);
    assert.match(flat, /The header's rename checks the name first \(its weighted length, emoji, isOrderNameExist\); the tool has verified accepted renames \(sections 21, 33, 44\), but duplicate-name and dangerous-word refusals remain unverified/);
    assert.doesNotMatch(flat, /The table's own rename UI is NOT in the bundle store/);
    assert.match(flat, /at most 100 in weighted length \(a Chinese character or full-width punctuation counts 2/);
    assert.match(flat, /Availability: registered and previewable; execution path implemented and verified OFFLINE .* Run for real \(authorized runs, each on test objects this tool had made itself and each read back; the section of docs\/VALIDATION\.md that records an item is named after it\): renaming one future-scheduled 控成本 test plan \(sections 21, 33\) and one 乘方 test plan \(section 44\), each VERIFIED_SUCCESS\. Not run for real: a 放量 plan, a duplicate name or a name with dangerous words \(the platform's refusals have not been seen\), a plan with spend; a 推直播间 plan is refused by this command\. See docs\/QIANCHUAN-CRUD\.md\./);
    assert.doesNotMatch(flat, /Other variants remain unverified|An authorized real test on 2026-09-30 independently verified/, 'the 2026-09-30 sentence was overtaken by the runs of sections 21 to 44');
    assert.match(flat, /Request-source evidence: the request is grade B \(the plan detail's header builds exactly this request in both builds of the page: Vue AdDetailTabs~16 `edit-name` → the table app's wrapper `Y` \(uni-pmc index~162 @80567\), React qc-pmc 601 `es` @21711; no native UI request capture\)/);
    assert.doesNotMatch(flat, /an API wrapper in the table app that nothing in the store calls|grade C/);
    assert.match(flat, /Its native request-source evidence is grade B: the header's rename posts it/);
    assert.match(flat, /A name that starts with "\(" and ends with "\)" has no restore entry/);
    assert.match(flat, /A previous name this command would itself refuse .* has no restore entry either/);
    // the emoji check is an approximation that refuses more than the page's own library may: it says so
    assert.match(flat, /The emoji check is an approximation that errs on the side of refusing: it also refuses the text-presentation symbols such as ©, ® and ™, which the page's own emoji check may accept/);
    assert.match(flat, /a previous name holding one has no restore entry/);
    assert.match(flat, /--transport <t> page \(the only one a write has\)/);
    assert.doesNotMatch(r.out, /--session-file|--session-from|sent by this process with the cookies|with --transport http/);
    assert.match(flat, /HTTP writes have never been verified/);
    assert.doesNotMatch(flat, /STAGED|not registered/i);
});
