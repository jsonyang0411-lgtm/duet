import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as status from '../src/commands/buyin/coop-exclusive-author-status.mjs';
import * as del from '../src/commands/buyin/coop-exclusive-author-delete.mjs';
import { SHOP, answered, assertWriteHelp, balanced, creatorId, item, postCount, run } from './buyin-coop-harness.mjs';
import { AUTHOR_PATH, DEL_PATH, STATUS_PATH, author, authorFake } from './buyin-coop-exclusive-fake.mjs';

// The two exclusive-plan creator writes (set 可推广 / 不可推广, delete) against a fake creator list and fake forms. The list's shape is the one the page's table reads (the list
// was never captured); the writes are the forms the page's axios helper sends. Every id is made up.

const A1 = creatorId(1); // promotable
const A2 = creatorId(2); // not promotable
const A3 = creatorId(3);
const authors = () => [author(1), author(2, { status: 2 }), author(3)];
const fake = (over = {}) => authorFake({ authors: authors(), ...over });
const rowOf = (p, id) => p.authors.find((a) => a.user_id === id);
const doStatus = (argv, p) => run('coop-exclusive-author-status', status, argv, p);
const doDelete = (argv, p) => run('coop-exclusive-author-delete', del, argv, p);
const agreement = (targets) => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dy-coop-')), 'agreement.json');
    fs.writeFileSync(file, JSON.stringify({ targets }));
    return file;
};

test('status, a preview: the creator list is asked for the uid the way the page\'s search does, the form is printed, nothing is written', async () => {
    const p = fake();
    const r = await doStatus(['--id', A1, '--to', 'not-promotable'], p);
    assert.equal(r.code, 0, r.err);
    assert.equal(postCount(p), 0);
    assert.deepEqual(p.log, [`GET ${AUTHOR_PATH}`]);
    assert.deepEqual(p.reads[0], { page: '1', pageSize: '20', user_id: A1, app_id: '0' });
    const res = r.json();
    assert.deepEqual(res.request, { method: 'POST', path: STATUS_PATH, body: { user_id: A1, app_id: '1128', status: '2' } });
    assert.deepEqual([item(r, A1).currentValue, item(r, A1).desiredValue, item(r, A1).outcome], ['promotable', 'not-promotable', 'PREVIEW']);
    assert.match(item(r, A1).detail, /can no longer see or promote/);
    assert.doesNotMatch(r.out, /测试达人/, 'the creator\'s display name is never read into the result');
    assert.ok(balanced(r));
});

test('status, a real write: identity, the read, ONE form POST (application/x-www-form-urlencoded, qs-style body), the read-back — VERIFIED_SUCCESS; restore sets it back', async () => {
    const p = fake();
    const r = await doStatus(['--id', A1, '--to', 'not-promotable', '--execute', '--expect-shop-id', SHOP], p);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(p.log, ['GET /index/getUser', `GET ${AUTHOR_PATH}`, `POST ${STATUS_PATH}`, `GET ${AUTHOR_PATH}`]);
    assert.equal(p.writes[0].raw, `user_id=${A1}&app_id=1128&status=2`);
    assert.deepEqual(p.writes[0].headers, [['Content-Type', 'application/x-www-form-urlencoded']]);
    assert.equal(rowOf(p, A1).status, 2);
    assert.equal(item(r, A1).outcome, 'VERIFIED_SUCCESS');
    assert.equal(r.json().transport.identity.verdict, 'MATCH');
    assert.deepEqual(r.json().restore, [{ targetId: A1, to: 'promotable', from: 'not-promotable' }]);
    // the way back: the restore, as an agreement for the same command
    const back = agreement(r.json().restore.map((x) => ({ id: x.targetId, to: x.to, from: x.from })));
    const undone = await doStatus(['--agreement', back, '--execute'], p);
    assert.equal(undone.code, 0, undone.err);
    assert.equal(rowOf(p, A1).status, 1);
    assert.equal(p.writes[1].raw, `user_id=${A1}&app_id=1128&status=1`);
    assert.ok(balanced(r) && balanced(undone));
});

test('status, a creator that already reads the requested state needs no change; an unknown status code is blocked', async () => {
    const p = fake({ authors: [author(1), author(2, { status: 2 }), author(3, { status: 7 })] });
    const same = await doStatus(['--id', A2, '--to', 'not-promotable', '--execute'], p);
    assert.equal(item(same, A2).outcome, 'NO_CHANGE_NEEDED');
    const odd = await doStatus(['--id', A3, '--to', 'promotable', '--execute'], p);
    assert.match(item(odd, A3).detail, /the creator's status is 7, a code this command does not know/);
    assert.equal(postCount(p), 0);
});

test('status, a creator that is not in the list: FAILED notSent when the list answered to its total without it; the filter ignored and a long list is read on until found', async () => {
    const p = fake();
    const absent = await doStatus(['--id', creatorId(99), '--to', 'promotable', '--execute'], p);
    assert.equal(item(absent, creatorId(99)).outcome, 'FAILED');
    assert.equal(item(absent, creatorId(99)).notSent, true);
    assert.match(item(absent, creatorId(99)).detail, /is not in the exclusive-plan creator list \(1 page\(s\) read to the list's total\)/);
    const many = Array.from({ length: 45 }, (_, i) => author(i + 1, { status: i === 43 ? 1 : 2 }));
    const ignoring = authorFake({ authors: many, honour: false });
    const r = await doStatus(['--id', creatorId(44), '--to', 'not-promotable', '--execute'], ignoring);
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r, creatorId(44)).outcome, 'VERIFIED_SUCCESS');
    assert.equal(ignoring.reads.length > 3, true, 'the pages of the unfiltered list were read until the creator was found');
    const short = authorFake({ authors: many, honour: false });
    const capped = await doStatus(['--id', creatorId(45), '--to', 'promotable', '--execute', '--max-pages', '2'], short);
    assert.equal(item(capped, creatorId(45)).outcome, 'FAILED');
    assert.match(item(capped, creatorId(45)).detail, /was not found in the first 2 page\(s\)/);
    assert.equal(postCount(short), 0);
});

test('status, a uid in two channels needs --app-id; with it the right row is written', async () => {
    const p = fake({ authors: [author(1), author(1, { app_id: 1112, status: 2 })] });
    const both = await doStatus(['--id', A1, '--to', 'not-promotable', '--execute'], p);
    assert.equal(item(both, A1).outcome, 'FAILED');
    assert.match(item(both, A1).detail, /2 rows carry creator .* \(channels 1128, 1112\): give --app-id/);
    assert.equal(postCount(p), 0);
    const one = await doStatus(['--id', A1, '--to', 'not-promotable', '--app-id', '1128', '--execute'], p);
    assert.equal(one.code, 0, one.err);
    assert.equal(p.writes[0].body.app_id, '1128');
    assert.deepEqual(p.authors.map((a) => [a.app_id, a.status]), [[1128, 2], [1112, 2]]);
});

test('status, the approved state guards it: --from / an agreement; a creator that no longer reads it is STATE_CONFLICT, and it is checked again just before the write', async () => {
    const p = fake();
    const drift = await doStatus(['--id', A1, '--to', 'not-promotable', '--from', 'not-promotable', '--execute'], p);
    assert.equal(item(drift, A1).outcome, 'STATE_CONFLICT');
    assert.equal(postCount(p), 0);
    const late = fake();
    let reads = 0;
    const original = late.handle;
    late.handle = (payload) => { if (payload.url.includes('getExclusivePlanAuthorList')) { reads += 1; if (reads === 2) rowOf(late, A1).status = 2; } return original(payload); };
    const r = await doStatus(['--id', A1, '--to', 'not-promotable', '--from', 'promotable', '--execute'], late);
    assert.equal(item(r, A1).outcome, 'STATE_CONFLICT');
    assert.match(item(r, A1).detail, /state changed after approval \(approved promotable, now not-promotable\)/);
    assert.equal(postCount(late), 0);
});

test('status, refusal / lost answer / empty 200 / accepted-not-applied / st / strange part / wall / login / cannot-start end as the framework says', async () => {
    const refuse = await doStatus(['--id', A1, '--to', 'not-promotable', '--execute'], fake({ write: 'refuse' }));
    assert.equal(item(refuse, A1).outcome, 'FAILED');
    assert.match(item(refuse, A1).detail, /操作失败 <digits>/);
    assert.doesNotMatch(refuse.out + refuse.err, new RegExp(SHOP));
    const lost = await doStatus(['--id', A1, '--to', 'not-promotable', '--execute'], fake({ write: 'lost' }));
    assert.equal(item(lost, A1).outcome, 'OBSERVED_DESIRED_STATE');
    const empty = await doStatus(['--id', A1, '--to', 'not-promotable', '--execute'], fake({ write: 'empty' }));
    assert.match(item(empty, A1).detail, /the answer is not JSON \(HTTP 200, 0 bytes\)/);
    const ignored = await doStatus(['--id', A1, '--to', 'not-promotable', '--execute'], fake({ write: 'ignored' }));
    assert.equal(item(ignored, A1).outcome, 'ACCEPTED_UNVERIFIED');
    const st = await doStatus(['--id', A1, '--to', 'not-promotable', '--execute'], fake({ write: 'st' }));
    assert.match(item(st, A1).detail, /st is 2001, not 0/);
    const strange = await doStatus(['--id', A1, '--to', 'not-promotable', '--execute'], fake({ write: 'strange' }));
    assert.match(item(strange, A1).detail, /"error_list"/);
    const wall = await doStatus(['--id', A1, '--to', 'not-promotable', '--execute'], fake({ write: 'wall' }));
    assert.equal(wall.code, 76);
    const login = await doStatus(['--id', A1, '--to', 'not-promotable', '--execute'], fake({ write: 'login' }));
    assert.equal(login.code, 77);
    const unsent = await doStatus(['--id', A1, '--to', 'not-promotable', '--execute'], fake({ write: 'unsent' }));
    assert.equal(item(unsent, A1).notSent, true);
    assert.equal(unsent.json().platformWrites, 0);
    for (const r of [refuse, lost, empty, ignored, st, strange, wall, login, unsent]) assert.ok(balanced(r));
});

test('status, a list that changed shape stops the run before any write: SCHEMA_MISMATCH, nothing sent', async () => {
    const broken = [
        ['no rows', (a) => { delete a.data; }],
        ['rows an object', (a) => { a.data = {}; }],
        ['total missing', (a) => { delete a.total; }],
        ['row without user_id', (a) => { delete a.data[0].user_id; }],
        ['user_id not exact', (a) => { a.data[0].user_id = 6000000000000000001; }],
        ['app_id a word', (a) => { a.data[0].app_id = 'douyin'; }],
        ['status missing', (a) => { delete a.data[0].status; }],
        ['status an object', (a) => { a.data[0].status = {}; }],
        ['more rows than the total', (a) => { a.total = 0; }],
    ];
    for (const [label, mutate] of broken) {
        const p = fake();
        p.override = (payload, url) => {
            if (url.pathname !== AUTHOR_PATH) return undefined;
            const a = { st: 0, code: 0, msg: 'success', data: [author(1)], total: 1 };
            mutate(a);
            return answered(payload, a);
        };
        const r = await doStatus(['--id', A1, '--to', 'not-promotable', '--execute'], p);
        assert.equal(r.code, 1, label);
        assert.match(r.err, /SCHEMA_MISMATCH/, label);
        assert.equal(postCount(p), 0, label);
        assert.ok(balanced(r), label);
    }
});

test('status, usage errors come before any transport is made', async () => {
    const bad = [
        [], ['--id', A1], ['--to', 'promotable'], ['--id', 'abc', '--to', 'promotable'], ['--id', `${A1},${A2}`, '--to', 'promotable'], ['--id', A1, '--to', 'maybe'], ['--id', A1, '--to', 'constructor'],
        ['--id', A1, '--to', 'promotable', '--from', 'stopped'], ['--id', A1, '--to', 'promotable', '--app-id', 'x'], ['--id', A1, '--to', 'promotable', '--app-id', '0'],
        ['--id', A1, '--to', 'promotable', '--max-pages', '0'], ['--id', A1, '--to', 'promotable', '--transport', 'http'], ['--agreement', '/nonexistent.json'],
        ['--agreement', agreement([{ id: A1, to: 'deleted' }])], ['--agreement', agreement([{ id: A1, to: 'promotable' }, { id: A2, to: 'promotable' }])], ['--agreement', agreement([{ id: A1, to: 'promotable' }]), '--to', 'promotable'],
    ];
    for (const argv of bad) {
        const p = fake();
        const r = await doStatus(argv, p);
        assert.equal(r.code, 2, argv.join(' '));
        assert.equal(r.made, 0);
        assert.deepEqual(p.log, []);
    }
});

// ------------------------------------------------------------------------------------------------------------------ delete

test('delete, a not-promotable creator: ONE form POST, the list read to its total without the creator — VERIFIED_SUCCESS; restore is empty on purpose', async () => {
    const p = fake();
    const r = await doDelete(['--id', A2, '--execute', '--expect-shop-id', SHOP], p);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(p.log, ['GET /index/getUser', `GET ${AUTHOR_PATH}`, `POST ${DEL_PATH}`, `GET ${AUTHOR_PATH}`]);
    assert.equal(p.writes[0].raw, `user_id=${A2}&app_id=1128`);
    assert.deepEqual(p.writes[0].headers, [['Content-Type', 'application/x-www-form-urlencoded']]);
    assert.equal(rowOf(p, A2), undefined);
    assert.equal(item(r, A2).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r, A2).observedValue, null);
    assert.deepEqual(r.json().restore, []);
    assert.match(r.json().notes.join(), /restore is empty on purpose \(restorable: false\)/);
    assert.deepEqual(r.json().request, { method: 'POST', path: DEL_PATH, body: { user_id: A2, app_id: '1128' } });
});

test('delete, only a not-promotable creator (the page offers 删除 for no other): a promotable one is blocked, and setting not-promotable is not deleting', async () => {
    const p = fake();
    const r = await doDelete(['--id', A1, '--execute'], p);
    assert.equal(item(r, A1).outcome, 'FAILED');
    assert.equal(item(r, A1).notSent, true);
    assert.match(item(r, A1).detail, /the page offers 删除 only for a creator that is not-promotable \(this one is promotable\)/);
    assert.equal(postCount(p), 0);
    assert.ok(rowOf(p, A1));
});

test('delete, accepted but the creator is still listed: ACCEPTED_UNVERIFIED; a refusal: FAILED; a lost answer after it deleted: OBSERVED; the list cut short: not proven', async () => {
    const ignored = await doDelete(['--id', A2, '--execute'], fake({ write: 'ignored' }));
    assert.equal(item(ignored, A2).outcome, 'ACCEPTED_UNVERIFIED');
    assert.equal(ignored.code, 1);
    const refuse = await doDelete(['--id', A2, '--execute'], fake({ write: 'refuse' }));
    assert.equal(item(refuse, A2).outcome, 'FAILED');
    const lost = await doDelete(['--id', A2, '--execute'], fake({ write: 'lost' }));
    assert.equal(item(lost, A2).outcome, 'OBSERVED_DESIRED_STATE');
    // a platform that ignores the filter and a list longer than the page cap: the read-back cannot show the creator absent
    const many = [author(2, { status: 2 }), ...Array.from({ length: 60 }, (_, i) => author(i + 10))];
    const cut = authorFake({ authors: many, honour: false });
    const r = await doDelete(['--id', A2, '--execute', '--max-pages', '1'], cut);
    assert.equal(item(r, A2).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(r, A2).detail, /re-read did not return this target/);
    assert.equal(rowOf(cut, A2), undefined);
    for (const x of [ignored, refuse, lost, r]) { assert.equal(postCount(x.platform), 1); assert.ok(balanced(x)); }
});

test('delete, the platform refuses a promotable creator that slipped through the read: FAILED with its words', async () => {
    const p = fake();
    let first = true;
    const original = p.handle;
    p.handle = (payload) => { const out = original(payload); if (payload.url.includes('getExclusivePlanAuthorList') && first) { first = false; rowOf(p, A2).status = 1; } return out; };
    const r = await doDelete(['--id', A2, '--execute'], p);
    assert.equal(r.code, 1);
    assert.equal(item(r, A2).outcome, 'FAILED');
    assert.match(item(r, A2).detail, /code 2003 — 可推广的达人不能删除/);
});

test('delete, the agreement guards it ("to" must be "deleted"; "from" a state word); wall / login / cannot-start; usage errors make no transport', async () => {
    const p = fake();
    const drift = await doDelete(['--agreement', agreement([{ id: A2, to: 'deleted', from: 'promotable' }]), '--execute'], p);
    assert.equal(item(drift, A2).outcome, 'STATE_CONFLICT');
    assert.equal(postCount(p), 0);
    const ok = await doDelete(['--agreement', agreement([{ id: A2, to: 'deleted', from: 'not-promotable' }]), '--execute'], fake());
    assert.equal(item(ok, A2).outcome, 'VERIFIED_SUCCESS');
    assert.equal((await doDelete(['--id', A2, '--execute'], fake({ write: 'wall' }))).code, 76);
    assert.equal((await doDelete(['--id', A2, '--execute'], fake({ write: 'login' }))).code, 77);
    const unsent = await doDelete(['--id', A2, '--execute'], fake({ write: 'unsent' }));
    assert.equal(item(unsent, A2).notSent, true);
    for (const argv of [[], ['--id', 'x'], ['--id', `${A2},${A1}`], ['--id', A2, '--from', 'gone'], ['--id', A2, '--transport', 'http'], ['--agreement', agreement([{ id: A2, to: 'promotable' }])]]) {
        const r = await doDelete(argv, fake());
        assert.equal(r.code, 2, argv.join(' '));
        assert.equal(r.made, 0);
    }
});

test('--help states the platform function, what changes, that delete cannot be undone here, and what is not verified', () => {
    assert.match(status.help, /^dy buyin coop-exclusive-author-status — .*\(WRITE: a preview unless --execute\)/);
    assert.match(status.help, /updateExclusivePlanAuthorStatus/);
    assert.match(status.help, /nothing is deleted/);
    assert.match(del.help, /^dy buyin coop-exclusive-author-delete — DELETE .*CANNOT BE UNDONE here \(WRITE: a preview unless --execute\)/);
    assert.match(del.help, /delExclusivePlanAuthor/);
    assert.match(del.help, /Setting a creator 不可推广 is not deleting it/);
    for (const m of [status, del]) assert.match(m.help, /Not verified/);
    // both act on a named creator's cooperation and say so, as plan-targeting-stop says that its creators are notified
    for (const m of [status, del]) assert.match(m.help, /It acts on a NAMED creator's cooperation with the shop/);
    assert.match(status.help, /the creator is affected \(the page's own words are in the\s+preview\), although this tool sends it no message/);
    assert.match(del.help, /the creator loses its place in the exclusive plans — whether to do that to this creator is the operator's call/);
    assertWriteHelp(status.help, 'coop-exclusive-author-status');
    assertWriteHelp(del.help, 'coop-exclusive-author-delete');
});
