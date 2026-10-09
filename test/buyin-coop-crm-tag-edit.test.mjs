import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as rename from '../src/commands/buyin/coop-crm-tag-rename.mjs';
import * as del from '../src/commands/buyin/coop-crm-tag-delete.mjs';
import { SHOP, answered, assertWriteHelp, balanced, item, postCount, run } from './buyin-coop-harness.mjs';
import { TAG_DELETE, TAG_QUERY, TAG_SAVE, crmFake, tag, tagId, tagNumber } from './buyin-coop-crm-fake.mjs';

// The tag rename and tag delete writes against a fake platform that answers the shapes the page's code and the capture show. Every id and name is made up.

const T1 = tagId(1);
const T2 = tagId(2);
const tags = () => [tag(1), tag(2)];
const fake = (over = {}) => crmFake({ tags: tags(), ...over });
const doRename = (argv, p) => run('coop-crm-tag-rename', rename, argv, p);
const doDelete = (argv, p) => run('coop-crm-tag-delete', del, argv, p);
const agreement = (targets) => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dy-crm-')), 'agreement.json');
    fs.writeFileSync(file, JSON.stringify({ targets }));
    return file;
};
const rowOf = (p, id) => p.tags.find((r) => String(r.id) === String(id));
const brokenList = (mutate) => (payload, url) => {
    if (url.pathname !== TAG_QUERY) return undefined;
    const a = { st: 0, code: 0, msg: '', data: { has_more: false, total: 2, tags: [tag(1), tag(2)] } };
    mutate(a);
    return answered(payload, a);
};

// ------------------------------------------------------------------------------------------------------------------ rename

test('rename, a preview: the list is read, the request the drawer would send ({ name, id }) is printed, nothing is written', async () => {
    const p = fake();
    const r = await doRename(['--id', T1, '--name', '新名'], p);
    assert.equal(r.code, 0, r.err);
    assert.equal(postCount(p), 0);
    assert.deepEqual(p.log, [`GET ${TAG_QUERY}`]);
    assert.deepEqual(r.json().request, { method: 'POST', path: TAG_SAVE, body: { tags: [{ name: '新名', id: T1 }] } });
    assert.deepEqual([item(r, T1).currentValue, item(r, T1).desiredValue, item(r, T1).outcome], ['测试标签1', '新名', 'PREVIEW']);
    assert.match(item(r, T1).detail, /it would be renamed to 新名, on every creator that carries it/);
    assert.ok(balanced(r));
});

test('rename, a real write: identity, the list, ONE JSON POST { tags: [{ name, id }] } (in that key order), the list again — VERIFIED_SUCCESS; the restore renames it back', async () => {
    const p = fake();
    const r = await doRename(['--id', T1, '--name', '新名', '--execute', '--expect-shop-id', SHOP], p);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(p.log, ['GET /index/getUser', `GET ${TAG_QUERY}`, `POST ${TAG_SAVE}`, `GET ${TAG_QUERY}`]);
    assert.deepEqual(p.writes[0].body, { tags: [{ name: '新名', id: T1 }] });
    assert.deepEqual(Object.keys(p.writes[0].body.tags[0]), ['name', 'id']);
    assert.deepEqual(p.writes[0].headers, [['Content-Type', 'application/json']]);
    assert.equal(rowOf(p, T1).name, '新名');
    assert.equal(rowOf(p, T2).name, '测试标签2');
    assert.equal(item(r, T1).outcome, 'VERIFIED_SUCCESS');
    assert.match(item(r, T1).detail, /Checked unchanged: tagCount, kept/);
    assert.equal(r.json().transport.identity.verdict, 'MATCH');
    assert.deepEqual(r.json().restore, [{ targetId: T1, to: '测试标签1', from: '新名' }]);
    const back = agreement(r.json().restore.map((x) => ({ id: x.targetId, to: x.to, from: x.from })));
    const undone = await doRename(['--agreement', back, '--execute'], p);
    assert.equal(undone.code, 0, undone.err);
    assert.equal(rowOf(p, T1).name, '测试标签1');
    assert.deepEqual(p.writes[1].body, { tags: [{ name: '测试标签1', id: T1 }] });
    assert.ok(balanced(r) && balanced(undone));
});

test('rename, the id goes out as the platform sent it: a text stays a text, a number stays a number', async () => {
    const asText = fake();
    await doRename(['--id', T1, '--name', '新名', '--execute'], asText);
    assert.equal(typeof asText.writes[0].body.tags[0].id, 'string');
    const asNumber = crmFake({ tags: [tag(1, { id: tagNumber(1) }), tag(2, { id: tagNumber(2) })] });
    const r = await doRename(['--id', String(tagNumber(1)), '--name', '新名', '--execute'], asNumber);
    assert.equal(r.code, 0, r.err);
    assert.equal(typeof asNumber.writes[0].body.tags[0].id, 'number');
    assert.equal(asNumber.writes[0].body.tags[0].id, tagNumber(1));
    assert.equal(item(r, String(tagNumber(1))).outcome, 'VERIFIED_SUCCESS');
    assert.ok(balanced(r));
});

test('rename, a tag that already has the name needs no change; a name another tag carries is blocked; an unknown tag is "not found"; an incomplete list settles nothing', async () => {
    const p = fake();
    const same = await doRename(['--id', T1, '--name', '测试标签1', '--execute'], p);
    assert.equal(item(same, T1).outcome, 'NO_CHANGE_NEEDED');
    const clash = await doRename(['--id', T1, '--name', '测试标签2', '--execute'], p);
    assert.equal(item(clash, T1).outcome, 'FAILED');
    assert.equal(item(clash, T1).notSent, true);
    assert.match(item(clash, T1).detail, /another tag \(id <digits>\) already carries the name 测试标签2/);
    const missing = await doRename(['--id', tagId(99), '--name', '新名', '--execute'], p);
    assert.equal(item(missing, tagId(99)).outcome, 'FAILED');
    assert.equal(item(missing, tagId(99)).notSent, true);
    assert.match(item(missing, tagId(99)).detail, /is not in the tag list \(2 tags read\)/);
    const more = fake({ hasMore: true });
    const incomplete = await doRename(['--id', tagId(99), '--name', '新名', '--execute'], more);
    assert.match(item(incomplete, tagId(99)).detail, /the list is not complete \(2 of 2 rows, has_more true\)/);
    assert.equal(postCount(p) + postCount(more), 0);
    for (const x of [same, clash, missing, incomplete]) assert.ok(balanced(x));
});

test('rename, the approved name guards it: --from and an agreement; a tag that no longer reads it is STATE_CONFLICT, also when it changes between the first read and the send', async () => {
    const p = fake();
    const drift = await doRename(['--id', T1, '--name', '新名', '--from', '别的名字', '--execute'], p);
    assert.equal(item(drift, T1).outcome, 'STATE_CONFLICT');
    assert.match(item(drift, T1).detail, /the approved baseline was 别的名字, but this target currently reads 测试标签1/);
    assert.equal(postCount(p), 0);
    const late = fake();
    let reads = 0;
    const original = late.handle;
    late.handle = (payload) => { if (payload.url.includes('tag/query')) { reads += 1; if (reads === 2) rowOf(late, T1).name = '被人改了'; } return original(payload); };
    const r = await doRename(['--id', T1, '--name', '新名', '--from', '测试标签1', '--execute'], late);
    assert.equal(item(r, T1).outcome, 'STATE_CONFLICT');
    assert.match(item(r, T1).detail, /state changed after approval \(approved 测试标签1, now 被人改了\)/);
    assert.equal(postCount(late), 0);
    const ok = await doRename(['--agreement', agreement([{ id: T1, to: '新名', from: '测试标签1' }]), '--execute'], fake());
    assert.equal(item(ok, T1).outcome, 'VERIFIED_SUCCESS');
    assert.ok(balanced(r) && balanced(ok));
});

test('rename, the read-back: another tag changed, or a tag added, by the save is CHANGED_WITH_SIDE_EFFECT; an accepted save that shows nothing is ACCEPTED_UNVERIFIED', async () => {
    const other = fake({ tagSideEffect: (sent, p) => { p.tags[1].name = '被改了'; } });
    const r1 = await doRename(['--id', T1, '--name', '新名', '--execute'], other);
    assert.equal(item(r1, T1).outcome, 'CHANGED_WITH_SIDE_EFFECT');
    assert.match(item(r1, T1).detail, /kept: 1 -> 0/);
    const added = fake({ tagSideEffect: (sent, p) => { p.tags.push({ id: tagId(50), name: '多出来的', cnt: 0 }); } });
    const r2 = await doRename(['--id', T1, '--name', '新名', '--execute'], added);
    assert.equal(item(r2, T1).outcome, 'CHANGED_WITH_SIDE_EFFECT');
    assert.match(item(r2, T1).detail, /tagCount: 2 -> 3/);
    const ignored = await doRename(['--id', T1, '--name', '新名', '--execute'], fake({ write: 'ignored' }));
    assert.equal(item(ignored, T1).outcome, 'ACCEPTED_UNVERIFIED');
    for (const x of [r1, r2, ignored]) { assert.equal(x.code, 1); assert.ok(balanced(x)); }
});

test('rename, refusal / lost answer / empty 200 / st / strange part / wall / login / cannot-start end as the framework says', async () => {
    const args = ['--id', T1, '--name', '新名', '--execute'];
    const refuse = await doRename(args, fake({ write: 'refuse' }));
    assert.equal(item(refuse, T1).outcome, 'FAILED');
    assert.match(item(refuse, T1).detail, /操作失败 <digits>/);
    assert.doesNotMatch(refuse.out + refuse.err, new RegExp(SHOP));
    const lost = await doRename(args, fake({ write: 'lost' }));
    assert.equal(item(lost, T1).outcome, 'OBSERVED_DESIRED_STATE');
    const empty = await doRename(args, fake({ write: 'empty' }));
    assert.match(item(empty, T1).detail, /the answer is not JSON \(HTTP 200, 0 bytes\)/);
    const st = await doRename(args, fake({ write: 'st' }));
    assert.match(item(st, T1).detail, /st is 2001, not 0/);
    const strange = await doRename(args, fake({ write: 'strange' }));
    assert.match(item(strange, T1).detail, /"error_list"/);
    assert.equal((await doRename(args, fake({ write: 'wall' }))).code, 76);
    assert.equal((await doRename(args, fake({ write: 'login' }))).code, 77);
    const unsent = await doRename(args, fake({ write: 'unsent' }));
    assert.equal(item(unsent, T1).notSent, true);
    assert.equal(unsent.json().platformWrites, 0);
    for (const r of [refuse, lost, empty, st, strange, unsent]) assert.ok(balanced(r));
});

test('rename, a tag list that changed shape stops the run before any write: SCHEMA_MISMATCH, nothing sent', async () => {
    const broken = [
        ['data missing', (a) => { delete a.data; }], ['has_more a text', (a) => { a.data.has_more = 'no'; }], ['total missing', (a) => { delete a.data.total; }],
        ['tags an object', (a) => { a.data.tags = {}; }], ['row without id', (a) => { delete a.data.tags[0].id; }], ['row without name', (a) => { delete a.data.tags[0].name; }],
        ['id twice', (a) => { a.data.tags[1].id = a.data.tags[0].id; }], ['more rows than the total', (a) => { a.data.total = 1; }],
    ];
    for (const [label, mutate] of broken) {
        const p = fake();
        p.override = brokenList(mutate);
        const r = await doRename(['--id', T1, '--name', '新名', '--execute'], p);
        assert.equal(r.code, 1, label);
        assert.match(r.err, /SCHEMA_MISMATCH/, label);
        assert.equal(postCount(p), 0, label);
        assert.ok(balanced(r), label);
    }
});

test('rename, usage errors come before any transport is made', async () => {
    const bad = [
        [], ['--id', T1], ['--name', '新名'], ['--id', 'abc', '--name', '新名'], ['--id', `${T1},${T2}`, '--name', '新名'], ['--id', '0', '--name', '新名'], ['--id', T1, '--name', ''],
        ['--id', T1, '--name', ' 新名'], ['--id', T1, '--name', '新名 '], ['--id', T1, '--name', '一二三四五六七八九十一'], ['--id', T1, '--name', 'a\nb'], ['--id', T1, '--name', '新名', '--transport', 'http'],
        ['--agreement', '/nonexistent.json'], ['--agreement', agreement([{ id: T1, to: '' }])], ['--agreement', agreement([{ id: T1, to: '一二三四五六七八九十一' }])], ['--agreement', agreement([{ id: T1, to: true }, { id: T2, to: 'x' }])],
        ['--agreement', agreement([{ id: T1, to: '新名' }, { id: T2, to: '乙' }])], ['--agreement', agreement([{ id: T1, to: '新名' }]), '--name', '新名'], ['--agreement', agreement([{ id: T1, to: '新名' }]), '--id', T1],
        ['--agreement', agreement([{ id: T1, to: { name: 'x' } }])], ['--agreement', agreement([{ id: 'constructor', to: '新名' }])],
        ['--id', T1, '--name', '新名', '--from', ''], ['--agreement', agreement([{ id: T1, to: '新名', from: '' }])], ['--agreement', agreement([{ id: T1, to: '新名', from: true }])],
    ];
    for (const argv of bad) {
        const p = fake();
        const r = await doRename(argv, p);
        assert.equal(r.code, 2, argv.join(' '));
        assert.equal(r.made, 0, argv.join(' '));
        assert.deepEqual(p.log, [], argv.join(' '));
    }
});

// ------------------------------------------------------------------------------------------------------------------ delete

test('delete, a preview: the list is read, the request the page would send ({ tag_ids: [id] }) is printed, nothing is written, and it says it cannot be undone here', async () => {
    const p = fake();
    const r = await doDelete(['--id', T1], p);
    assert.equal(r.code, 0, r.err);
    assert.equal(postCount(p), 0);
    assert.deepEqual(p.log, [`GET ${TAG_QUERY}`]);
    assert.deepEqual(r.json().request, { method: 'POST', path: TAG_DELETE, body: { tag_ids: [T1] } });
    assert.deepEqual([item(r, T1).currentValue, item(r, T1).desiredValue, item(r, T1).outcome], ['测试标签1', 'deleted', 'PREVIEW']);
    assert.match(item(r, T1).detail, /removes it from the shop and from every creator that carries it, and cannot be undone here/);
    assert.ok(balanced(r));
});

test('delete, a real write: identity, the list, ONE JSON POST { tag_ids: [id] }, the list read to its total without the tag — VERIFIED_SUCCESS; restore is empty on purpose', async () => {
    const p = fake();
    const r = await doDelete(['--id', T1, '--execute', '--expect-shop-id', SHOP], p);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(p.log, ['GET /index/getUser', `GET ${TAG_QUERY}`, `POST ${TAG_DELETE}`, `GET ${TAG_QUERY}`]);
    assert.deepEqual(p.writes[0].body, { tag_ids: [T1] });
    assert.deepEqual(p.writes[0].headers, [['Content-Type', 'application/json']]);
    assert.equal(rowOf(p, T1), undefined);
    assert.ok(rowOf(p, T2));
    assert.equal(item(r, T1).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r, T1).observedValue, null);
    assert.match(item(r, T1).detail, /Checked unchanged: kept/);
    assert.deepEqual(r.json().restore, []);
    assert.match(r.json().notes.join(), /restore is empty on purpose \(restorable: false\)/);
    assert.equal(r.json().transport.identity.verdict, 'MATCH');
    assert.ok(balanced(r));
});

test('delete, the id goes out as the platform sent it (a number stays a number); the approved name guards it (--from / an agreement)', async () => {
    const asNumber = crmFake({ tags: [tag(1, { id: tagNumber(1) }), tag(2, { id: tagNumber(2) })] });
    const r = await doDelete(['--id', String(tagNumber(1)), '--execute'], asNumber);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(asNumber.writes[0].body, { tag_ids: [tagNumber(1)] });
    const p = fake();
    const drift = await doDelete(['--id', T1, '--from', '别的名字', '--execute'], p);
    assert.equal(item(drift, T1).outcome, 'STATE_CONFLICT');
    assert.equal(postCount(p), 0);
    const late = fake();
    let reads = 0;
    const original = late.handle;
    late.handle = (payload) => { if (payload.url.includes('tag/query')) { reads += 1; if (reads === 2) rowOf(late, T1).name = '被人改了'; } return original(payload); };
    const conflict = await doDelete(['--id', T1, '--from', '测试标签1', '--execute'], late);
    assert.equal(item(conflict, T1).outcome, 'STATE_CONFLICT');
    assert.match(item(conflict, T1).detail, /state changed after approval \(approved 测试标签1, now 被人改了\)/);
    assert.equal(postCount(late), 0);
    const ok = await doDelete(['--agreement', agreement([{ id: T1, to: 'deleted', from: '测试标签1' }]), '--execute'], fake());
    assert.equal(item(ok, T1).outcome, 'VERIFIED_SUCCESS');
    for (const x of [r, drift, conflict, ok]) assert.ok(balanced(x));
});

test('delete, an unknown tag is "not found" and nothing is sent; an incomplete list settles nothing', async () => {
    const p = fake();
    const r = await doDelete(['--id', tagId(99), '--execute'], p);
    assert.equal(item(r, tagId(99)).outcome, 'FAILED');
    assert.equal(item(r, tagId(99)).notSent, true);
    assert.match(item(r, tagId(99)).detail, /is not in the tag list \(2 tags read\)/);
    const more = fake({ hasMore: true });
    const incomplete = await doDelete(['--id', tagId(99), '--execute'], more);
    assert.match(item(incomplete, tagId(99)).detail, /the list is not complete/);
    assert.equal(postCount(p) + postCount(more), 0);
    assert.ok(balanced(r) && balanced(incomplete));
});

test('delete, accepted but the tag is still listed: ACCEPTED_UNVERIFIED; a refusal: FAILED; a lost answer after it deleted: OBSERVED; a list cut short after it: not proven; another tag gone too: CHANGED_WITH_SIDE_EFFECT', async () => {
    const ignored = await doDelete(['--id', T1, '--execute'], fake({ write: 'ignored' }));
    assert.equal(item(ignored, T1).outcome, 'ACCEPTED_UNVERIFIED');
    assert.equal(ignored.code, 1);
    const refuse = await doDelete(['--id', T1, '--execute'], fake({ write: 'refuse' }));
    assert.equal(item(refuse, T1).outcome, 'FAILED');
    const lost = await doDelete(['--id', T1, '--execute'], fake({ write: 'lost' }));
    assert.equal(item(lost, T1).outcome, 'OBSERVED_DESIRED_STATE');
    const cut = fake({ tagSideEffect: (sent, p) => { p.hasMore = true; } });
    const notProven = await doDelete(['--id', T1, '--execute'], cut);
    assert.equal(item(notProven, T1).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(notProven, T1).detail, /re-read did not return this target/);
    assert.equal(rowOf(cut, T1), undefined);
    const both = fake({ tagSideEffect: (sent, p) => { p.tags = []; } });
    const side = await doDelete(['--id', T1, '--execute'], both);
    assert.equal(item(side, T1).outcome, 'CHANGED_WITH_SIDE_EFFECT');
    assert.match(item(side, T1).detail, /kept: 1 -> 0/);
    for (const x of [ignored, refuse, lost, notProven, side]) { assert.equal(postCount(x.platform), 1); assert.ok(balanced(x)); }
});

test('delete, the platform refusal words are shown as they are; wall / login / cannot-start end as the framework says', async () => {
    const p = fake();
    p.override = (payload, url) => (url.pathname === TAG_DELETE ? answered(payload, { st: 3001, code: 3001, msg: '标签不存在', data: null }) : undefined);
    const r = await doDelete(['--id', T1, '--execute'], p);
    assert.equal(r.code, 1);
    assert.equal(item(r, T1).outcome, 'FAILED');
    assert.match(item(r, T1).detail, /code 3001 — 标签不存在/);
    assert.equal((await doDelete(['--id', T1, '--execute'], fake({ write: 'wall' }))).code, 76);
    assert.equal((await doDelete(['--id', T1, '--execute'], fake({ write: 'login' }))).code, 77);
    const unsent = await doDelete(['--id', T1, '--execute'], fake({ write: 'unsent' }));
    assert.equal(item(unsent, T1).notSent, true);
    assert.equal(unsent.json().platformWrites, 0);
    assert.ok(balanced(r) && balanced(unsent));
});

test('delete, a tag list that changed shape stops the run before any write: SCHEMA_MISMATCH, nothing sent; usage errors make no transport', async () => {
    for (const [label, mutate] of [['data missing', (a) => { delete a.data; }], ['tags an object', (a) => { a.data.tags = {}; }], ['row without id', (a) => { delete a.data.tags[0].id; }], ['id twice', (a) => { a.data.tags[1].id = a.data.tags[0].id; }]]) {
        const p = fake();
        p.override = brokenList(mutate);
        const r = await doDelete(['--id', T1, '--execute'], p);
        assert.equal(r.code, 1, label);
        assert.match(r.err, /SCHEMA_MISMATCH/, label);
        assert.equal(postCount(p), 0, label);
        assert.ok(balanced(r), label);
    }
    const bad = [
        [], ['--id', 'x'], ['--id', `${T1},${T2}`], ['--id', '0'], ['--id', T1, '--to', 'x'], ['--id', T1, '--from', ''], ['--id', T1, '--transport', 'http'], ['--agreement', '/nonexistent.json'],
        ['--agreement', agreement([{ id: T1, to: 'renamed' }])], ['--agreement', agreement([{ id: T1, to: 'deleted' }, { id: T2, to: 'deleted' }])], ['--agreement', agreement([{ id: T1, to: 'deleted' }]), '--id', T1],
        ['--agreement', agreement([{ id: T1, to: 'deleted', from: '' }])],
    ];
    for (const argv of bad) {
        const p = fake();
        const r = await doDelete(argv, p);
        assert.equal(r.code, 2, argv.join(' '));
        assert.equal(r.made, 0, argv.join(' '));
        assert.deepEqual(p.log, [], argv.join(' '));
    }
});

test('--help states the platform function, the reach of a rename / delete on the creators, that delete cannot be undone here, and what is not verified', () => {
    assert.match(rename.help, /^dy buyin coop-crm-tag-rename — .*\(WRITE: a preview unless --execute\)/);
    assert.match(rename.help, /BatchSaveTag/);
    assert.match(rename.help, /every creator that carries it/);
    assert.match(del.help, /^dy buyin coop-crm-tag-delete — DELETE .*CANNOT BE UNDONE here \(WRITE: a preview unless --execute\)/);
    assert.match(del.help, /DeleteTag/);
    assert.match(del.help, /is not a rename|It is not a rename/);
    for (const m of [rename, del]) assert.match(m.help, /Not verified/);
    assertWriteHelp(rename.help, 'coop-crm-tag-rename');
    assertWriteHelp(del.help, 'coop-crm-tag-delete');
});
