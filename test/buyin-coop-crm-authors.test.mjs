import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as remove from '../src/commands/buyin/coop-crm-author-remove.mjs';
import * as follower from '../src/commands/buyin/coop-crm-author-follower.mjs';
import * as tagsAdd from '../src/commands/buyin/coop-crm-author-tags-add.mjs';
import * as tagsSet from '../src/commands/buyin/coop-crm-author-tags-set.mjs';
import * as crmFollowers from '../src/commands/buyin/crm-followers.mjs';
import { authorRow } from '../src/commands/buyin/coop-crm-author-common.mjs';
import { SHOP, answered, assertWriteHelp, balanced, item, postCount, run } from './buyin-coop-harness.mjs';
import { BATCH, FOLLOWERS, LIST, REMOVE, TAG_QUERY, authorFake, creator, follower as fw, followerId, pairId, rowOf, tag, tagId } from './buyin-coop-crm-author-fake.mjs';
import { fakeFetch, run as httpRun, sessionAt } from './http-helpers.mjs';

// The four writes on the creators of the 达人库 (remove, follower change, tags add / set) and the follower read, against a fake platform that answers the captured shapes (the library list) and
// the page's own reading (a row's tags / follower_list, the follower list). Every id, name and number is made up. A write is sent once; the read-back is the library list again.

const P1 = pairId(1);
const P2 = pairId(2);
const P3 = pairId(3);
const T1 = tagId(1);
const T2 = tagId(2);
const T3 = tagId(3);
const F1 = followerId(1);
const F2 = followerId(2);
const F3 = followerId(3);

const creators = () => [
    creator(1), // nobody follows it, no tags
    creator(2, { tags: [tag(1)], followers: [fw(1)] }),
    creator(3, { tags: [tag(1), tag(2)], followers: [fw(1), fw(2)] }),
];
const fake = (over = {}) => authorFake({ creators: creators(), tags: [tag(1), tag(2), tag(3)], followers: [fw(1), fw(2), fw(3)], ...over });
const many = (n) => Array.from({ length: n }, (_, i) => creator(i + 1));

const doRemove = (argv, p) => run('coop-crm-author-remove', remove, argv, p);
const doFollower = (argv, p) => run('coop-crm-author-follower', follower, argv, p);
const doAdd = (argv, p) => run('coop-crm-author-tags-add', tagsAdd, argv, p);
const doSet = (argv, p) => run('coop-crm-author-tags-set', tagsSet, argv, p);
const agreement = (targets) => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dy-crm-author-')), 'agreement.json');
    fs.writeFileSync(file, JSON.stringify({ targets }));
    return file;
};
const rowOfPair = (p, id) => p.creators.find((c) => c.pair === id);
const tagIdsOf = (p, id) => rowOfPair(p, id).tags.map((x) => String(x.id));
const followerIdsOf = (p, id) => rowOfPair(p, id).followers.map((x) => String(x.id));
const listReads = (p) => p.log.filter((l) => l === `GET ${LIST}`).length;

/** A library list answer built from the fake's creators and changed by `mutate`, to test the reader against a changed shape. */
const brokenList = (mutate) => (payload, url, p) => {
    if (url.pathname !== LIST) return undefined;
    const rows = p.creators.map((c) => rowOf(c, p));
    const a = {
        st: 0, code: 0, msg: '', data: {
            total: rows.length, author_list: rows,
            status_cnt: { all_cnt: rows.length, not_connected_cnt: 0, in_communication_cnt: 0, send_sample_cnt: 0, in_cooperation_cnt: 0, cooperation_finished_cnt: 0, wait_order_cnt: 0, sale_order_cnt: 0 },
        },
    };
    mutate(a);
    return answered(payload, a);
};

// One base run per write, to check the same things of each: the argument line, and what the fake looks like once it has been applied.
const WRITES = [
    { name: 'remove', mod: remove, go: doRemove, args: ['--id', P1], applied: (p) => rowOfPair(p, P1) === undefined },
    { name: 'follower', mod: follower, go: doFollower, args: ['--id', P1, '--follower', F1], applied: (p) => followerIdsOf(p, P1).join() === F1 },
    { name: 'tags-add', mod: tagsAdd, go: doAdd, args: ['--id', P1, '--tag', T1], applied: (p) => tagIdsOf(p, P1).join() === T1 },
    { name: 'tags-set', mod: tagsSet, go: doSet, args: ['--id', P1, '--tag', T1], applied: (p) => tagIdsOf(p, P1).join() === T1 },
];

// ------------------------------------------------------------------------------------------------------------------ the row reader

/** Every number of a value, with the path it sits at (a fixture whose fields hold the same number cannot tell a reader that swapped them from a correct one). */
const numbersOf = (v, at = '') => (typeof v === 'number' ? [[at, v]] : v !== null && typeof v === 'object' ? Object.entries(v).flatMap(([k, x]) => numbersOf(x, `${at}.${k}`)) : []);

test('the fixture tells its fields apart: every number of a library row is different from every other of the same row, and the booleans take both values across the rows', () => {
    const p = authorFake({ creators: creators() });
    for (const c of creators()) {
        const nums = numbersOf(rowOf(c, p)).filter(([at]) => !at.endsWith('.pair_id'));
        const values = nums.map(([, v]) => v);
        assert.equal(new Set(values).size, values.length, `two fields of one row hold the same number: ${nums.filter(([, v], i) => values.indexOf(v) !== i).map(([at]) => at).join(', ')}`);
    }
    const flags = (pick) => creators().map((c) => pick(rowOf(c, p)));
    for (const [name, pick] of [['has_contact', (r) => r.author.tag.has_contact], ['no_order_30d', (r) => r.coop_status_info.no_order_30d]]) {
        assert.deepEqual([...new Set(flags(pick))].sort(), [false, true], `${name} is true on some rows and false on others`);
    }
});

test('a library row is read as the captured shape shows it: the pair, the Douyin id, no tag and no follower when the keys are absent and the follower is "0"', () => {
    const p = authorFake({ creators: creators() });
    const row = authorRow(rowOf(creator(1), p), 'x', 'row 0');
    assert.deepEqual([row.pairId, row.awemeId, row.tagsText, row.followersText, row.hasRemark], [P1, 'dy_test_1', 'none', '(none)', false]);
    assert.equal(Object.hasOwn(rowOf(creator(1), p), 'tags'), false, 'the fixture carries no tags key for a creator without tags, like the capture');
    assert.equal(Object.hasOwn(rowOf(creator(1), p), 'follower_list'), false);
    assert.deepEqual(rowOf(creator(1), p).follower, { id: '0', name: '' });
});

test('a row with tags and followers: tags in numeric order, follower_list read first, else follower; a creator with one follower reads it from `follower`', () => {
    const p = authorFake({ creators: creators() });
    const one = authorRow(rowOf(creators()[1], p), 'x', 'row 1');
    assert.deepEqual([one.tagsText, one.followersText], [T1, F1]);
    const two = authorRow(rowOf(creators()[2], p), 'x', 'row 2');
    assert.deepEqual([two.tagsText, two.followersText], [`${T1},${T2}`, `${F1},${F2}`]);
    const shown = authorFake({ creators: creators(), followerList: true });
    assert.equal(authorRow(rowOf(creators()[1], shown), 'x', 'row 1').followersText, F1);
    // the ids are sorted as numbers, not as text: a shorter id sorts first
    const mixed = rowOf(creator(2, { tags: [{ id: '100000000000000000', name: 'b' }, { id: '99999999999999999', name: 'a' }] }), p);
    assert.equal(authorRow(mixed, 'x', 'row').tagsText, '99999999999999999,100000000000000000');
});

// ------------------------------------------------------------------------------------------------------------------ the four writes, one shape of test each

for (const w of WRITES) {
    test(`${w.name}, a preview: the list is read, the request the page would send is printed, nothing is written, no identity advice`, async () => {
        const p = fake();
        const r = await w.go(w.args, p);
        assert.equal(r.code, 0, r.err);
        assert.equal(postCount(p), 0);
        assert.equal(r.json().executed, false);
        assert.equal(r.json().platformWrites, 0);
        assert.equal(item(r, P1).outcome, 'PREVIEW');
        assert.ok(p.log.every((l) => l.startsWith('GET')), 'only reads');
        assert.ok(r.json().request, 'the request is printed');
        assert.equal(r.json().request.method, 'POST');
        assert.match(r.json().note, /nothing was written; add --execute/);
        assert.doesNotMatch(r.err, /no identity check was requested/);
        assert.ok(balanced(r));
    });

    test(`${w.name}, a real write: identity first, ONE JSON POST, the list again — the result is the platform's, and every transport made is closed`, async () => {
        const p = fake();
        const r = await w.go([...w.args, '--execute', '--expect-shop-id', SHOP], p);
        assert.equal(r.code, 0, r.err);
        assert.equal(p.log[0], 'GET /index/getUser');
        assert.equal(p.log.filter((l) => l.startsWith('POST')).length, 1);
        assert.equal(p.writes.length, 1);
        assert.deepEqual(p.writes[0].headers, [['Content-Type', 'application/json']]);
        assert.ok(w.applied(p), 'the fake applied it');
        assert.equal(item(r, P1).outcome, 'VERIFIED_SUCCESS');
        assert.equal(r.json().platformWrites, 1);
        assert.equal(r.json().transport.identity.verdict, 'MATCH');
        assert.doesNotMatch(r.err, /no identity check was requested/);
        assert.equal(p.log.at(-1), `GET ${LIST}`, 'the last thing is the read-back');
        assert.ok(balanced(r));
    });
}

// ------------------------------------------------------------------------------------------------------------------ remove

test('remove, the request is { pair_ids } and the preview says what it clears; the read-back reads the whole list; the restore is empty on purpose', async () => {
    const p = fake();
    const preview = await doRemove(['--id', `${P1},${P3}`], p);
    assert.deepEqual(preview.json().request, { method: 'POST', path: REMOVE, body: { pair_ids: [P1, P3] } });
    assert.match(item(preview, P1).detail, /creator dy_test_1 \(pair \d+\): cooperation status 2; 0 tag\(s\); 0 follower\(s\); removing it clears what the library holds/);
    assert.match(item(preview, P1).detail, /cannot be undone here/);
    assert.deepEqual([item(preview, P1).currentValue, item(preview, P1).desiredValue], ['dy_test_1', 'deleted']);
    const r = await doRemove(['--id', `${P1},${P3}`, '--execute'], p);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(p.writes[0].body, { pair_ids: [P1, P3] });
    assert.deepEqual(p.creators.map((c) => c.pair), [P2]);
    assert.equal(item(r, P1).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r, P3).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r, P1).observedValue, null);
    assert.match(item(r, P1).detail, /Checked unchanged: kept/);
    assert.deepEqual(r.json().restore, []);
    assert.match(r.json().notes.join(), /restore is empty on purpose \(restorable: false\)/);
    assert.equal(r.json().library.complete, true);
    assert.ok(balanced(preview) && balanced(r));
});

test('remove, a pair that is not in the list is "not found" and nothing is sent; the approved Douyin id guards it (--from and an agreement), also between the two reads', async () => {
    const p = fake();
    const missing = await doRemove(['--id', pairId(99), '--execute'], p);
    assert.equal(item(missing, pairId(99)).outcome, 'FAILED');
    assert.equal(item(missing, pairId(99)).notSent, true);
    assert.match(item(missing, pairId(99)).detail, /is not in the 达人库 list \(all 1 page\(s\) were read, 3 creators\)/);
    assert.equal(postCount(p), 0);
    const drift = await doRemove(['--id', P1, '--from', 'someone_else', '--execute'], p);
    assert.equal(item(drift, P1).outcome, 'STATE_CONFLICT');
    assert.match(item(drift, P1).detail, /the approved baseline was someone_else, but this target currently reads dy_test_1/);
    assert.equal(postCount(p), 0);
    const late = fake();
    let reads = 0;
    late.onList = () => { reads += 1; if (reads === 2) rowOfPair(late, P1).aweme = 'renamed_test'; };
    const conflict = await doRemove(['--id', P1, '--from', 'dy_test_1', '--execute'], late);
    assert.equal(item(conflict, P1).outcome, 'STATE_CONFLICT');
    assert.match(item(conflict, P1).detail, /state changed after approval \(approved dy_test_1, now renamed_test\)/);
    assert.equal(postCount(late), 0);
    const ok = await doRemove(['--agreement', agreement([{ id: P1, to: 'removed', from: 'dy_test_1' }, { id: P2, to: 'removed', from: 'dy_test_2' }]), '--execute'], fake());
    assert.equal(ok.code, 0, ok.err);
    assert.equal(item(ok, P1).outcome, 'VERIFIED_SUCCESS');
    assert.ok([missing, drift, conflict, ok].every(balanced));
});

test('remove, a creator that is still listed after an accepted write: ACCEPTED_UNVERIFIED; a lost answer after it went: OBSERVED_DESIRED_STATE; another creator gone too: CHANGED_WITH_SIDE_EFFECT', async () => {
    const ignored = await doRemove(['--id', P1, '--execute'], fake({ write: 'ignored' }));
    assert.equal(item(ignored, P1).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(ignored, P1).detail, /a later read still shows the previous value/);
    assert.equal(ignored.code, 1);
    const lost = await doRemove(['--id', P1, '--execute'], fake({ write: 'lost' }));
    assert.equal(item(lost, P1).outcome, 'OBSERVED_DESIRED_STATE');
    assert.equal(lost.code, 1);
    const side = await doRemove(['--id', P1, '--execute'], fake({ sideEffect: (sent, p) => { p.creators = p.creators.filter((c) => c.pair !== P3); } }));
    assert.equal(item(side, P1).outcome, 'CHANGED_WITH_SIDE_EFFECT');
    assert.match(item(side, P1).detail, /kept: 2 -> 1/);
    for (const x of [ignored, lost, side]) { assert.equal(postCount(x.platform), 1); assert.ok(balanced(x)); }
});

test('remove, a list that cannot be read to its end proves no absence: the creator is ACCEPTED_UNVERIFIED after the write, and a list that changed while it was read is unstable', async () => {
    // 25 creators at 10 a page: three pages. With --max-pages 2 the plan-time read finds pair 1 (page 1) but the verify read cannot reach the end.
    const p = authorFake({ creators: many(25) });
    const r = await doRemove(['--id', pairId(1), '--page-size', '10', '--max-pages', '2', '--execute'], p);
    assert.equal(postCount(p), 1);
    assert.equal(item(r, pairId(1)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(r, pairId(1)).detail, /re-read did not return this target/);
    assert.equal(rowOfPair(p, pairId(1)), undefined, 'it really went');
    // a list that shifts under the read: the total changes after the first page
    const shifting = authorFake({ creators: many(25), onList: (n, q) => { if (n === 2) q.creators = q.creators.filter((c) => c.pair !== pairId(25)); } });
    const s = await doRemove(['--id', pairId(99), '--page-size', '10', '--execute'], shifting);
    assert.equal(item(s, pairId(99)).outcome, 'FAILED');
    assert.equal(item(s, pairId(99)).notSent, true);
    assert.match(item(s, pairId(99)).detail, /the list changed while it was read \(the total changed from 25 to 24 while the list was read\)/);
    assert.equal(postCount(shifting), 0);
    assert.ok(balanced(r) && balanced(s));
});

test('remove, a read-back that stopped at the creator it found cannot count what was kept: no side-effect claim from a partial list', async () => {
    // 25 creators, the target on page 2. The write is ignored, and while the read-back runs another creator (one the first read saw) is gone: a full count would say "kept 19 -> 18",
    // but the read-back stopped at page 2, so it counts nothing and says nothing about the others.
    const p = authorFake({ creators: many(25), write: 'ignored', onList: (n, q) => { if (n === 3) q.creators = q.creators.filter((c) => c.pair !== pairId(5)); } });
    const r = await doRemove(['--id', pairId(12), '--page-size', '10', '--execute'], p);
    assert.equal(postCount(p), 1);
    assert.notEqual(rowOfPair(p, pairId(12)), undefined, 'the write was not applied: the fake keeps the pair');
    assert.equal(item(r, pairId(12)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.doesNotMatch(item(r, pairId(12)).detail, /kept/);
    assert.equal(r.code, 1);
    assert.ok(balanced(r));
});

// ------------------------------------------------------------------------------------------------------------------ follower

test('follower, the request carries the whole selection as the dialog builds it: keys in the page\'s order, { id, name } from the follower list, the pair ids; the preview names the replacement', async () => {
    const p = fake();
    const preview = await doFollower(['--id', `${P1},${P2}`, '--follower', `${F3},${F2}`], p);
    assert.deepEqual(preview.json().request, {
        method: 'POST', path: BATCH, body: { is_cover_tag: false, is_cover_follower: true, pair_ids: [P1, P2], followers: [{ id: '<digits>', name: '<name not printed>' }, { id: '<digits>', name: '<name not printed>' }] },
    });
    assert.doesNotMatch(preview.out, /测试跟进人/, 'the names of the shop\'s staff are sent, not printed');
    assert.match(item(preview, P2).detail, /its followers would be REPLACED by the 2 follower\(s\) of desiredValue \(the page: only administrators and followers can then see and edit the creator\)/);
    assert.equal(item(preview, P2).desiredValue, `${F2},${F3}`);
    assert.equal(item(preview, P2).currentValue, F1);
    const r = await doFollower(['--id', `${P1},${P2}`, '--follower', `${F3},${F2}`, '--execute'], p);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(p.writes[0].body, { is_cover_tag: false, is_cover_follower: true, pair_ids: [P1, P2], followers: [{ id: F3, name: '测试跟进人3' }, { id: F2, name: '测试跟进人2' }] });
    assert.deepEqual(Object.keys(p.writes[0].body), ['is_cover_tag', 'is_cover_follower', 'pair_ids', 'followers']);
    assert.deepEqual(Object.keys(p.writes[0].body.followers[0]), ['id', 'name']);
    assert.deepEqual([followerIdsOf(p, P1), followerIdsOf(p, P2)].map((x) => x.join()), [`${F3},${F2}`, `${F3},${F2}`]);
    assert.equal(item(r, P1).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r, P2).outcome, 'VERIFIED_SUCCESS');
    assert.match(item(r, P1).detail, /Checked unchanged: tags, coopStatus, hasRemark/);
    assert.match(r.json().note, /request: what was sent\./, 'the description (names hidden) does not contradict the request that left');
    assert.doesNotMatch(r.out + r.err, /测试跟进人/);
    assert.deepEqual(p.log.slice(2).filter((l) => l.startsWith('GET')).map((l) => l.replace(/^GET /, '')), [LIST, FOLLOWERS, LIST], 'the preview read the list and the followers; the run reads them, then the list again');
    assert.ok(balanced(preview) && balanced(r));
});

test('follower, an id the follower list sends as a JSON number goes back as a number, and the library shows it as a text: both read as the same follower', async () => {
    const p = authorFake({ creators: creators(), tags: [tag(1)], followers: [fw(1, { id: 700001 }), fw(2, { id: 700002 })] });
    const r = await doFollower(['--id', P1, '--follower', '700002', '--execute'], p);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(p.writes[0].body.followers, [{ id: 700002, name: '测试跟进人2' }]);
    assert.equal(typeof p.writes[0].body.followers[0].id, 'number');
    assert.equal(item(r, P1).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r, P1).observedValue, '700002');
    assert.ok(balanced(r));
});

test('follower, the way back: the restore of a creator that had followers is an agreement the same command executes; one nobody followed has no restore (the page cannot clear a follower)', async () => {
    const p = fake();
    const r = await doFollower(['--id', `${P1},${P2}`, '--follower', F3, '--execute'], p);
    assert.equal(r.code, 0, r.err);
    const restore = r.json().restore;
    assert.deepEqual(restore, [{ targetId: P2, to: F1, from: F3 }], 'only the creator that had a follower has a way back');
    assert.equal(item(r, P1).restore, null);
    const back = await doFollower(['--agreement', agreement(restore.map((x) => ({ id: x.targetId, to: x.to, from: x.from }))), '--execute'], p);
    assert.equal(back.code, 0, back.err);
    assert.deepEqual(followerIdsOf(p, P2), [F1]);
    assert.deepEqual(p.writes[1].body.followers, [{ id: F1, name: '测试跟进人1' }]);
    assert.ok(balanced(r) && balanced(back));
});

test('follower, blocks and no-ops: a follower that is not in the follower list is blocked; an incomplete follower list settles nothing; a creator that already reads the set needs no change', async () => {
    const unknown = fake();
    const r = await doFollower(['--id', P1, '--follower', followerId(99), '--execute'], unknown);
    assert.equal(item(r, P1).outcome, 'FAILED');
    assert.equal(item(r, P1).notSent, true);
    assert.match(item(r, P1).detail, /follower <digits> is not one of the shop's followers \(the follower list, 1 page\(s\), does not have it\)/);
    const long = authorFake({ creators: creators(), tags: [tag(1)], followers: Array.from({ length: 30 }, (_, i) => fw(i + 1)), followerPageSize: 5 });
    const found = await doFollower(['--id', P1, '--follower', followerId(2), '--execute'], long);
    assert.equal(item(found, P1).outcome, 'VERIFIED_SUCCESS', 'read only as far as the follower was found');
    assert.equal(long.reads.filter((x) => x.path === FOLLOWERS).length, 1);
    const tooFar = await doFollower(['--id', P1, '--follower', followerId(29), '--execute'], authorFake({ creators: creators(), followers: Array.from({ length: 30 }, (_, i) => fw(i + 1)), followerPageSize: 5 }));
    assert.equal(item(tooFar, P1).outcome, 'VERIFIED_SUCCESS', 'found on page 6, within the 10 pages a read takes');
    const beyond = authorFake({ creators: creators(), followers: Array.from({ length: 80 }, (_, i) => fw(i + 1)), followerPageSize: 5 });
    const notReached = await doFollower(['--id', P1, '--follower', followerId(80), '--execute'], beyond);
    assert.equal(item(notReached, P1).outcome, 'FAILED');
    assert.match(item(notReached, P1).detail, /was not found in the first 10 page\(s\) of the follower list, and the list has more/);
    assert.equal(postCount(beyond), 0);
    const same = await doFollower(['--id', P2, '--follower', F1, '--execute'], fake());
    assert.equal(item(same, P2).outcome, 'NO_CHANGE_NEEDED');
    assert.equal(postCount(same.platform), 0);
    for (const x of [r, found, tooFar, notReached, same]) assert.ok(balanced(x));
});

test('follower, a follower list that says there is more and shows nothing stops the run: SCHEMA_MISMATCH, nothing sent', async () => {
    const p = fake();
    p.override = (payload, url) => (url.pathname === FOLLOWERS ? answered(payload, { st: 0, code: 0, msg: '', data: { followers: [], page: 1, has_more: true } }) : undefined);
    const r = await doFollower(['--id', P1, '--follower', F1, '--execute'], p);
    assert.equal(r.code, 1);
    assert.match(r.err, /SCHEMA_MISMATCH.*the page holds no follower although has_more is true/);
    assert.equal(postCount(p), 0);
    assert.ok(balanced(r));
});

test('follower and tags, a target that already reads the requested set but is blocked still reads as blocked (a follower or tag the shop no longer has)', async () => {
    // P2 has follower F1 and tag T1, but the directory / tag list no longer holds them
    const gone = authorFake({ creators: creators(), tags: [tag(2)], followers: [fw(2)] });
    const f = await doFollower(['--id', P2, '--follower', F1, '--execute'], gone);
    assert.equal(item(f, P2).outcome, 'FAILED');
    assert.equal(item(f, P2).notSent, true);
    const t = await doAdd(['--id', P2, '--tag', T1, '--execute'], gone);
    assert.equal(item(t, P2).outcome, 'FAILED');
    assert.equal(item(t, P2).notSent, true);
    assert.equal(postCount(gone), 0);
    assert.ok(balanced(f) && balanced(t));
});

test('follower, a creator that shows its follower in follower_list, or in `follower` alone, reads the same; the approved set guards it, in any order', async () => {
    for (const followerList of [false, true]) {
        const p = fake({ followerList });
        const r = await doFollower(['--id', P2, '--follower', F2, '--from', F1, '--execute'], p);
        assert.equal(item(r, P2).outcome, 'VERIFIED_SUCCESS', `followerList ${followerList}`);
        assert.ok(balanced(r));
    }
    const p = fake();
    const drift = await doFollower(['--id', P3, '--follower', F3, '--from', `${F2},${F1}`, '--execute'], p);
    assert.equal(item(drift, P3).outcome, 'VERIFIED_SUCCESS', 'an approved set is a set: F2,F1 is F1,F2');
    const wrong = await doFollower(['--id', P3, '--follower', F3, '--from', F1, '--execute'], fake());
    assert.equal(item(wrong, P3).outcome, 'STATE_CONFLICT');
    assert.match(item(wrong, P3).detail, /the approved baseline was \d+, but this target currently reads \d+,\d+/);
    const none = await doFollower(['--id', P1, '--follower', F3, '--from', 'none', '--execute'], fake());
    assert.equal(item(none, P1).outcome, 'VERIFIED_SUCCESS', '"none" is the approved state of a creator nobody follows');
    assert.ok([drift, wrong, none].every(balanced));
});

test('follower, the write also touched the tags: CHANGED_WITH_SIDE_EFFECT; the platform applies nothing: ACCEPTED_UNVERIFIED', async () => {
    const side = await doFollower(['--id', P2, '--follower', F2, '--execute'], fake({ sideEffect: (sent, p) => { rowOfPair(p, P2).tags = []; } }));
    assert.equal(item(side, P2).outcome, 'CHANGED_WITH_SIDE_EFFECT');
    assert.match(item(side, P2).detail, /tags: \d+ -> none/);
    const ignored = await doFollower(['--id', P2, '--follower', F2, '--execute'], fake({ write: 'ignored' }));
    assert.equal(item(ignored, P2).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(ignored, P2).detail, /a later read still shows the previous value/);
    assert.ok(balanced(side) && balanced(ignored));
});

// ------------------------------------------------------------------------------------------------------------------ tags

test('tags-add, the request is the editor\'s: pair ids, the WHOLE tag rows as the tag list gave them (in the list\'s order), is_cover_tag false, is_cover_follower false, in the page\'s key order', async () => {
    const p = fake();
    const r = await doAdd(['--id', `${P1},${P2}`, '--tag', `${T3},${T1}`, '--execute'], p);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(p.writes[0].body, { pair_ids: [P1, P2], tags: [tag(1), tag(3)], is_cover_tag: false, is_cover_follower: false });
    assert.deepEqual(Object.keys(p.writes[0].body), ['pair_ids', 'tags', 'is_cover_tag', 'is_cover_follower']);
    assert.ok(Object.hasOwn(p.writes[0].body.tags[0], 'cnt'), 'the whole row goes back, including the key the command never reads');
    assert.deepEqual(tagIdsOf(p, P1), [T1, T3]);
    assert.deepEqual(tagIdsOf(p, P2), [T1, T3], 'its own tag stays and the new one is added');
    assert.equal(item(r, P1).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r, P2).outcome, 'VERIFIED_SUCCESS');
    assert.match(item(r, P1).detail, /Checked unchanged: followers, coopStatus, hasRemark, ownTagsKept/);
    assert.deepEqual(r.json().restore, []);
    assert.match(r.json().notes.join('\n'), /restore is empty on purpose \(restorable: false\)/);
    assert.match(r.json().notes.join('\n'), /previous tags are in "previous"/);
    assert.deepEqual(r.json().previous, { [P1]: 'none', [P2]: T1 });
    assert.ok(balanced(r));
});

test('tags-add, the preview prints each tag row as its id and name — every other key of the row the platform sent (a count) is a placeholder — and the request that is sent keeps the whole row', async () => {
    const p = fake();
    const preview = await doAdd(['--id', P1, '--tag', `${T3},${T1}`], p);
    assert.deepEqual(preview.json().request.body.tags, [{ id: '<digits>', name: '测试标签1', cnt: '<not printed>' }, { id: '<digits>', name: '测试标签3', cnt: '<not printed>' }]);
    assert.doesNotMatch(preview.out, /"cnt":\d/);
    const r = await doAdd(['--id', P1, '--tag', `${T3},${T1}`, '--execute'], p);
    assert.deepEqual(p.writes[0].body.tags, [tag(1), tag(3)], 'the whole rows went out');
    assert.match(r.json().note, /request: what was sent\./);
    // the same for the single-creator edit
    const set = await doSet(['--id', P2, '--tag', T3], fake());
    assert.deepEqual(set.json().request.body.tags, [{ id: '<digits>', name: '测试标签3', cnt: '<not printed>' }]);
    assert.ok(balanced(preview) && balanced(r) && balanced(set));
});

test('tags-add, the creator\'s OWN tags must stay: a platform that replaces instead of adds (or drops one) leaves the requested tag in place and loses one — CHANGED_WITH_SIDE_EFFECT for that creator, a clean success for the one that kept its tags', async () => {
    // P2 has T1. The platform keeps only the tags of the request for every creator it is asked about.
    const replaces = (sent, pl) => { for (const c of pl.creators) if (sent.pair_ids.includes(c.pair)) c.tags = c.tags.filter((x) => sent.tags.some((t) => t.id === x.id)); };
    const p = fake({ sideEffect: replaces });
    const r = await doAdd(['--id', `${P1},${P2}`, '--tag', T3, '--execute'], p);
    assert.equal(tagIdsOf(p, P2).join(), T3, 'the platform really dropped the creator\'s own tag');
    assert.equal(item(r, P1).outcome, 'VERIFIED_SUCCESS', 'P1 had none: nothing to lose');
    assert.equal(item(r, P2).outcome, 'CHANGED_WITH_SIDE_EFFECT');
    assert.match(item(r, P2).detail, /this write ALSO changed 1 field\(s\) that were not part of it — ownTagsKept: \d+ -> none/);
    assert.equal(r.code, 1);
    assert.equal(r.json().overall, 'UNCERTAIN');
    // dropping only ONE of several own tags is seen too, and a tag that stays is not
    const two = fake({ creators: [creator(1, { tags: [tag(1), tag(2)] })], sideEffect: (sent, pl) => { pl.creators[0].tags = pl.creators[0].tags.filter((x) => x.id !== T1); } });
    const d = await doAdd(['--id', P1, '--tag', T3, '--execute'], two);
    assert.equal(item(d, P1).outcome, 'CHANGED_WITH_SIDE_EFFECT');
    assert.ok(item(d, P1).detail.includes(`ownTagsKept: ${T1},${T2} -> ${T2}`), item(d, P1).detail);
    // a platform that adds, as the page says, is a success and the detail lists what was checked
    const fine = await doAdd(['--id', P2, '--tag', T3, '--execute'], fake());
    assert.equal(item(fine, P2).outcome, 'VERIFIED_SUCCESS');
    assert.match(item(fine, P2).detail, /Checked unchanged: .*ownTagsKept/);
    // the tag it was asked to add not being there is still the old story: not applied, ACCEPTED_UNVERIFIED
    const ignored = await doAdd(['--id', P2, '--tag', T3, '--execute'], fake({ write: 'ignored' }));
    assert.equal(item(ignored, P2).outcome, 'ACCEPTED_UNVERIFIED');
    // the single-creator edit REPLACES on purpose: its own tags going is the request, not a side effect
    const set = await doSet(['--id', P2, '--tag', T3, '--execute'], fake());
    assert.equal(item(set, P2).outcome, 'VERIFIED_SUCCESS');
    assert.doesNotMatch(item(set, P2).detail, /ownTagsKept/);
    assert.match(tagsAdd.help, /every tag it had before is still there/);
    assert.ok(balanced(r) && balanced(d) && balanced(fine) && balanced(ignored) && balanced(set));
});

test('tags-add, a creator that already has every requested tag needs no change; an unknown tag is blocked; an incomplete tag list settles nothing', async () => {
    const same = await doAdd(['--id', P2, '--tag', T1, '--execute'], fake());
    assert.equal(item(same, P2).outcome, 'NO_CHANGE_NEEDED');
    assert.equal(postCount(same.platform), 0);
    const unknown = fake();
    const r = await doAdd(['--id', `${P1},${P2}`, '--tag', `${T1},${tagId(99)}`, '--execute'], unknown);
    for (const id of [P1, P2]) {
        assert.equal(item(r, id).outcome, 'FAILED');
        assert.equal(item(r, id).notSent, true);
        assert.match(item(r, id).detail, /tag <digits> is not one of the shop's tags \(buyin crm-tags lists them\)/);
    }
    assert.equal(postCount(unknown), 0);
    const more = fake();
    more.override = (payload, url, q) => (url.pathname === TAG_QUERY ? answered(payload, { st: 0, code: 0, msg: '', data: { has_more: true, total: 5, tags: q.tags } }) : undefined);
    const incomplete = await doAdd(['--id', P1, '--tag', tagId(99), '--execute'], more);
    assert.match(item(incomplete, P1).detail, /was not found in the tag list, and the list is not complete \(3 of 5 rows\)/);
    assert.equal(postCount(more), 0);
    for (const x of [same, r, incomplete]) assert.ok(balanced(x));
});

test('tags-add, a creator that has some of the tags is written (the request adds them all) and reads back with all of them', async () => {
    const p = fake();
    const r = await doAdd(['--id', P3, '--tag', `${T1},${T3}`, '--execute'], p);
    assert.equal(item(r, P3).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(tagIdsOf(p, P3), [T1, T2, T3]);
    assert.ok(balanced(r));
});

test('tags-add, rows that never show their tags cannot confirm the write: ACCEPTED_UNVERIFIED, never a success; the write also moved a follower: CHANGED_WITH_SIDE_EFFECT', async () => {
    const hidden = fake({ hideTags: true });
    const r = await doAdd(['--id', P1, '--tag', T1, '--execute'], hidden);
    assert.equal(postCount(hidden), 1);
    assert.equal(item(r, P1).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(r, P1).detail, /a later read still shows the previous value/);
    assert.equal(r.code, 1);
    const side = await doAdd(['--id', P1, '--tag', T1, '--execute'], fake({ sideEffect: (sent, p) => { rowOfPair(p, P1).followers = [fw(3)]; } }));
    assert.equal(item(side, P1).outcome, 'CHANGED_WITH_SIDE_EFFECT');
    assert.match(item(side, P1).detail, /followers: \(none\) -> \d+/);
    assert.ok(balanced(r) && balanced(side));
});

test('tags-add, the approved set guards each creator (--from, and an agreement with the same tags for everyone)', async () => {
    const p = fake();
    const drift = await doAdd(['--id', P1, '--tag', T1, '--from', T2, '--execute'], p);
    assert.equal(item(drift, P1).outcome, 'STATE_CONFLICT');
    assert.equal(postCount(p), 0);
    const ok = await doAdd(['--agreement', agreement([{ id: P1, to: T3, from: 'none' }, { id: P2, to: T3, from: T1 }]), '--execute'], fake());
    assert.equal(ok.code, 0, ok.err);
    assert.equal(item(ok, P1).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(ok, P2).outcome, 'VERIFIED_SUCCESS');
    const mixed = await doAdd(['--agreement', agreement([{ id: P1, to: T3 }, { id: P2, to: T2 }]), '--execute'], fake());
    assert.equal(mixed.code, 2);
    assert.equal(mixed.made, 0);
    assert.match(mixed.err, /one request carries one set of tags for all its creators/);
    assert.ok(balanced(drift) && balanced(ok));
});

test('tags-set, ONE creator: the ticked tags REPLACE its tags (is_cover_tag true); the restore is an agreement that sets them back; "none" clears them', async () => {
    const p = fake();
    const r = await doSet(['--id', P3, '--tag', T3, '--execute'], p);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(p.writes[0].body, { pair_ids: [P3], tags: [tag(3)], is_cover_tag: true, is_cover_follower: false });
    assert.deepEqual(tagIdsOf(p, P3), [T3]);
    assert.equal(item(r, P3).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(r.json().restore, [{ targetId: P3, to: `${T1},${T2}`, from: T3 }]);
    const back = await doSet(['--agreement', agreement(r.json().restore.map((x) => ({ id: x.targetId, to: x.to, from: x.from }))), '--execute'], p);
    assert.equal(back.code, 0, back.err);
    assert.deepEqual(tagIdsOf(p, P3), [T1, T2]);
    const clear = await doSet(['--id', P3, '--tag', 'none', '--execute'], p);
    assert.equal(clear.code, 0, clear.err);
    assert.deepEqual(p.writes[2].body, { pair_ids: [P3], tags: [], is_cover_tag: true, is_cover_follower: false });
    assert.deepEqual(tagIdsOf(p, P3), []);
    assert.deepEqual(clear.json().restore, [{ targetId: P3, to: `${T1},${T2}`, from: 'none' }]);
    const undoClear = await doSet(['--agreement', agreement([{ id: P3, to: 'none', from: `${T1},${T2}` }]), '--execute'], fake());
    assert.equal(undoClear.code, 0, undoClear.err);
    assert.deepEqual(undoClear.platform.writes[0].body.tags, []);
    assert.ok([r, back, clear, undoClear].every(balanced));
});

test('tags-set, the same set is no change; the creator\'s followers and status are watched; ACCEPTED_UNVERIFIED when the rows do not show the tags', async () => {
    const same = await doSet(['--id', P2, '--tag', T1, '--execute'], fake());
    assert.equal(item(same, P2).outcome, 'NO_CHANGE_NEEDED');
    const hidden = await doSet(['--id', P1, '--tag', T1, '--execute'], fake({ hideTags: true }));
    assert.equal(item(hidden, P1).outcome, 'ACCEPTED_UNVERIFIED');
    const side = await doSet(['--id', P2, '--tag', T2, '--execute'], fake({ sideEffect: (sent, p) => { rowOfPair(p, P2).coop = 6; } }));
    assert.equal(item(side, P2).outcome, 'CHANGED_WITH_SIDE_EFFECT');
    assert.match(item(side, P2).detail, /coopStatus: 3 -> 6/);
    assert.ok([same, hidden, side].every(balanced));
});

// ------------------------------------------------------------------------------------------------------------------ what the framework decides, for every write

for (const w of WRITES) {
    test(`${w.name}, the platform's answers: refusal / lost / empty 200 / st / strange part / wall / login / cannot-start end as the framework says — one write, never retried`, async () => {
        const args = [...w.args, '--execute'];
        const refuse = await w.go(args, fake({ write: 'refuse' }));
        assert.equal(item(refuse, P1).outcome, 'FAILED');
        assert.match(item(refuse, P1).detail, /操作失败 <digits>/);
        assert.doesNotMatch(refuse.out + refuse.err, new RegExp(SHOP));
        assert.equal(refuse.code, 1);
        const lost = await w.go(args, fake({ write: 'lost' }));
        assert.equal(item(lost, P1).outcome, 'OBSERVED_DESIRED_STATE');
        assert.match(lost.err, /OUTCOME_UNKNOWN/);
        const empty = await w.go(args, fake({ write: 'empty' }));
        assert.equal(item(empty, P1).outcome, 'OBSERVED_DESIRED_STATE');
        assert.match(item(empty, P1).detail, /the answer is not JSON \(HTTP 200, 0 bytes\)/);
        const st = await w.go(args, fake({ write: 'st' }));
        assert.match(item(st, P1).detail, /st is 2001, not 0/);
        const strange = await w.go(args, fake({ write: 'strange' }));
        assert.match(item(strange, P1).detail, /"error_list"/);
        const wall = await w.go(args, fake({ write: 'wall' }));
        assert.equal(wall.code, 76);
        assert.equal(wall.json().stop.requestSent, true);
        assert.equal(item(wall, P1).outcome, 'INDETERMINATE');
        const login = await w.go(args, fake({ write: 'login' }));
        assert.equal(login.code, 77);
        const unsent = await w.go(args, fake({ write: 'unsent' }));
        assert.equal(item(unsent, P1).notSent, true);
        assert.equal(unsent.json().platformWrites, 0);
        for (const x of [refuse, lost, empty, st, strange, wall, login]) assert.equal(postCount(x.platform), 1, 'sent once, never retried');
        for (const x of [refuse, lost, empty, st, strange, wall, login, unsent]) assert.ok(balanced(x));
    });

    test(`${w.name}, another login: exit 79 and nothing else is sent`, async () => {
        const p = fake({ shop: '9100000000000002' });
        const r = await w.go([...w.args, '--execute', '--expect-shop-id', SHOP], p);
        assert.equal(r.code, 79);
        assert.deepEqual(p.log, ['GET /index/getUser']);
        assert.ok(balanced(r));
    });

    test(`${w.name}, the platform's refusal words are shown as they are, and the run needs --execute: without it no POST is ever made, with any options`, async () => {
        const p = fake();
        p.override = (payload, url) => ((url.pathname === REMOVE || url.pathname === BATCH) ? answered(payload, { st: 3001, code: 3001, msg: '达人不存在', data: null }) : undefined);
        const r = await w.go([...w.args, '--execute'], p);
        assert.equal(r.code, 1);
        assert.match(item(r, P1).detail, /code 3001 — 达人不存在/);
        const preview = await w.go([...w.args, '--from', 'x', '--page-size', '20', '--max-pages', '3'], fake());
        assert.equal(postCount(preview.platform), 0);
        assert.ok(balanced(r) && balanced(preview));
    });
}

// ------------------------------------------------------------------------------------------------------------------ the list read

test('the library list is read page after page at the size asked for, until its total: three pages of ten for 25 creators, or two of twenty; a target on page 1 stops the read there', async () => {
    const p = authorFake({ creators: many(25), tags: [tag(1)] });
    const r = await doAdd(['--id', pairId(25), '--tag', T1, '--page-size', '10', '--execute'], p);
    assert.equal(item(r, pairId(25)).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(p.reads.filter((x) => x.path === LIST).map((x) => x.query), [
        { page: '1', page_size: '10' }, { page: '2', page_size: '10' }, { page: '3', page_size: '10' }, { page: '1', page_size: '10' }, { page: '2', page_size: '10' }, { page: '3', page_size: '10' },
    ]);
    assert.deepEqual(r.json().library, { pages: 3, total: 25, complete: true, stable: true, pageSize: 10 });
    const first = authorFake({ creators: many(25), tags: [tag(1)] });
    const one = await doAdd(['--id', pairId(1), '--tag', T1, '--execute'], first);
    assert.equal(listReads(first), 2, 'one page to plan, one to read back: a creator on page 1 needs no more');
    assert.equal(one.json().library.complete, false, 'the read stopped before the end, and says so');
    const twenty = authorFake({ creators: many(25), tags: [tag(1)] });
    const t = await doAdd(['--id', pairId(25), '--tag', T1, '--page-size', '20', '--execute'], twenty);
    assert.equal(item(t, pairId(25)).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(twenty.reads.filter((x) => x.path === LIST).map((x) => x.query.page_size), ['20', '20', '20', '20']);
    assert.ok([r, one, t].every(balanced));
});

test('the default request is exactly what the capture shows (page=1&page_size=10), nothing else on the query', async () => {
    const p = fake();
    await doAdd(['--id', P1, '--tag', T1], p);
    assert.deepEqual(p.reads.find((x) => x.path === LIST).query, { page: '1', page_size: '10' });
    assert.deepEqual(Object.keys(p.reads.find((x) => x.path === LIST).query), ['page', 'page_size']);
});

test('a platform that does not honour the page size is not read on: SCHEMA_MISMATCH, nothing sent — and the hint names the size seen on the wire', async () => {
    const capped = authorFake({ creators: many(25), tags: [tag(1)], cap: 10 });
    const r = await doAdd(['--id', pairId(25), '--tag', T1, '--page-size', '50', '--execute'], capped);
    assert.equal(r.code, 1);
    assert.match(r.err, /SCHEMA_MISMATCH/);
    assert.match(r.err, /the page holds 10 rows, but page 1 of 25 at 50 a page should hold 25: the platform did not honour the page size \(try --page-size 10/);
    assert.equal(postCount(capped), 0);
    assert.ok(balanced(r));
});

test('a creator not found within --max-pages is not claimed absent and not sent; a pair that came on two pages makes the read unstable', async () => {
    const p = authorFake({ creators: many(25), tags: [tag(1)] });
    const r = await doAdd(['--id', pairId(25), '--tag', T1, '--page-size', '10', '--max-pages', '2', '--execute'], p);
    assert.equal(item(r, pairId(25)).outcome, 'FAILED');
    assert.equal(item(r, pairId(25)).notSent, true);
    assert.match(item(r, pairId(25)).detail, /was not found in the first 2 page\(s\) of the 达人库 list \(total 25\): raise --max-pages or --page-size/);
    assert.equal(postCount(p), 0);
    const twice = authorFake({ creators: many(25), tags: [tag(1)] });
    twice.override = (payload, url, q) => {
        if (url.pathname !== LIST || url.searchParams.get('page') !== '2') return undefined;
        const rows = q.creators.slice(9, 19).map((c) => rowOf(c, q)); // page 2 starts with page 1's last row
        return answered(payload, { st: 0, code: 0, msg: '', data: { total: 25, author_list: rows, status_cnt: {} } });
    };
    const dup = await doAdd(['--id', pairId(99), '--tag', T1, '--page-size', '10', '--execute'], twice);
    assert.equal(item(dup, pairId(99)).outcome, 'FAILED');
    assert.match(item(dup, pairId(99)).detail, /the list changed while it was read \(pair <digits> came on two pages\)/);
    assert.equal(postCount(twice), 0);
    assert.ok(balanced(r) && balanced(dup));
});

test('a library list that changed shape stops the run before any write: SCHEMA_MISMATCH, nothing sent, every transport closed', async () => {
    const broken = [
        ['data missing', (a) => { delete a.data; }], ['author_list an object', (a) => { a.data.author_list = {}; }], ['author_list missing', (a) => { delete a.data.author_list; }],
        ['row without pair_id', (a) => { delete a.data.author_list[0].pair_id; }], ['a pair twice on one page', (a) => { a.data.author_list[1].pair_id = a.data.author_list[0].pair_id; }], ['pair_id a number', (a) => { a.data.author_list[0].pair_id = 12345; }], ['pair_id an empty text', (a) => { a.data.author_list[0].pair_id = ''; }],
        ['pair_id not digits', (a) => { a.data.author_list[0].pair_id = '__proto__'; }], ['pair_id "constructor"', (a) => { a.data.author_list[0].pair_id = 'constructor'; }],
        ['total missing', (a) => { delete a.data.total; }], ['total a text', (a) => { a.data.total = 'many'; }], ['more rows than the total', (a) => { a.data.total = 2; }],
        ['status_cnt missing', (a) => { delete a.data.status_cnt; }], ['row not an object', (a) => { a.data.author_list[0] = null; }],
        ['author missing', (a) => { delete a.data.author_list[0].author; }], ['author.aweme_id missing', (a) => { delete a.data.author_list[0].author.aweme_id; }], ['author.aweme_id a number', (a) => { a.data.author_list[0].author.aweme_id = 7; }],
        ['follower missing', (a) => { delete a.data.author_list[0].follower; }], ['follower.id not an id', (a) => { a.data.author_list[0].follower.id = 'abc'; }], ['follower.id missing', (a) => { delete a.data.author_list[0].follower.id; }],
        ['follower.name missing', (a) => { delete a.data.author_list[0].follower.name; }],
        ['coop_status_info missing', (a) => { delete a.data.author_list[0].coop_status_info; }], ['coop_status a text', (a) => { a.data.author_list[0].coop_status_info.coop_status = 'x'; }],
        ['sub_coop_status a text', (a) => { a.data.author_list[0].coop_status_info.sub_coop_status = 'x'; }],
        ['remark missing', (a) => { delete a.data.author_list[0].remark; }], ['remark.str a number', (a) => { a.data.author_list[0].remark.str = 1; }],
        ['tags an object', (a) => { a.data.author_list[1].tags = {}; }], ['tags null', (a) => { a.data.author_list[1].tags = null; }], ['tag without an id', (a) => { delete a.data.author_list[1].tags[0].id; }],
        ['tag id "constructor"', (a) => { a.data.author_list[1].tags[0].id = 'constructor'; }], ['tag without a name', (a) => { delete a.data.author_list[1].tags[0].name; }],
        ['a tag twice', (a) => { a.data.author_list[2].tags[1].id = a.data.author_list[2].tags[0].id; }], ['a tag entry that is a text', (a) => { a.data.author_list[1].tags = ['x']; }],
        ['follower_list an object', (a) => { a.data.author_list[2].follower_list = {}; }], ['follower_list entry without id', (a) => { delete a.data.author_list[2].follower_list[0].id; }],
        ['follower_list entry without name', (a) => { delete a.data.author_list[2].follower_list[0].name; }], ['a follower twice', (a) => { a.data.author_list[2].follower_list[1].id = a.data.author_list[2].follower_list[0].id; }],
    ];
    for (const [label, mutate] of broken) {
        for (const w of [WRITES[0], WRITES[2]]) {
            const p = fake();
            p.override = brokenList(mutate);
            const r = await w.go([...w.args, '--execute'], p);
            assert.equal(r.code, 1, `${w.name}: ${label}`);
            assert.match(r.err, /SCHEMA_MISMATCH/, `${w.name}: ${label}`);
            assert.equal(postCount(p), 0, `${w.name}: ${label}`);
            assert.ok(balanced(r), `${w.name}: ${label}`);
        }
    }
});

test('a number that names a creator or a tag is read as the platform sent it: a JSON number id is taken when exact, never above 2^53', async () => {
    const p = authorFake({ creators: creators(), tags: [tag(1, { id: 700001 }), tag(2, { id: 700002 })], followers: [fw(1)] });
    p.override = (payload, url, q) => {
        if (url.pathname !== LIST) return undefined;
        const rows = q.creators.map((c) => rowOf(c, q));
        rows[0].tags = [{ id: 700001, name: 'x' }];
        return answered(payload, { st: 0, code: 0, msg: '', data: { total: rows.length, author_list: rows, status_cnt: {} } });
    };
    const r = await doAdd(['--id', P1, '--tag', '700002', '--execute'], p);
    assert.equal(r.code, 1, 'the fake never applies to what the override shows; the point here is only that numbers are read');
    assert.deepEqual(p.writes[0].body.tags, [{ id: 700002, name: '测试标签2', cnt: 32 }], 'a number id goes back as a number');
    const big = fake();
    big.override = brokenList((a) => { a.data.author_list[0].tags = [{ id: 9007199254740993, name: 'x' }]; });
    const b = await doAdd(['--id', P1, '--tag', T1, '--execute'], big);
    assert.match(b.err, /SCHEMA_MISMATCH/);
    assert.equal(postCount(big), 0);
    assert.ok(balanced(r) && balanced(b));
});

// ------------------------------------------------------------------------------------------------------------------ usage errors

test('usage errors come before any transport is made, for every write and every reader option', async () => {
    const bad = {
        remove: [
            [], ['--id', 'abc'], ['--id', '0'], ['--id', P1, '--id2', 'x'], ['--id', `${P1},${P1}`], ['--id', P1, '--transport', 'http'], ['--id', P1, '--from', ''], ['--id', P1, '--page-size', '15'], ['--id', P1, '--page-size', '0'],
            ['--id', P1, '--max-pages', '0'], ['--id', P1, '--max-pages', '201'], ['--id', P1, '--max-pages', 'x'], ['--agreement', '/nonexistent.json'],
            ['--agreement', agreement([{ id: P1, to: 'deleted' }])], ['--agreement', agreement([{ id: P1, to: 'removed', from: '' }])], ['--agreement', agreement([{ id: 'constructor', to: 'removed' }])],
            ['--agreement', agreement([{ id: P1, to: 'removed' }]), '--id', P1], ['--id', Array.from({ length: 101 }, (_, i) => pairId(i + 1)).join(',')],
        ],
        follower: [
            [], ['--id', P1], ['--follower', F1], ['--id', P1, '--follower', 'x'], ['--id', P1, '--follower', ''], ['--id', P1, '--follower', `${F1},${F1}`], ['--id', P1, '--follower', 'none'],
            ['--id', P1, '--follower', Array.from({ length: 6 }, (_, i) => followerId(i + 1)).join(',')], ['--id', P1, '--follower', F1, '--from', ''], ['--id', P1, '--follower', F1, '--from', 'x'],
            ['--id', P1, '--follower', F1, '--transport', 'http'], ['--id', P1, '--follower', F1, '--page-size', '5'], ['--agreement', agreement([{ id: P1, to: F1 }]), '--follower', F1],
            ['--agreement', agreement([{ id: P1, to: F1 }, { id: P2, to: F2 }])], ['--agreement', agreement([{ id: P1, to: 'none' }])], ['--agreement', agreement([{ id: P1, to: true }])],
            ['--agreement', agreement([{ id: P1, to: '' }])], ['--agreement', agreement([{ id: 'constructor', to: F1 }])], ['--id', P1, '--follower', '__proto__'], ['--id', P1, '--follower', '01'],
        ],
        add: [
            [], ['--id', P1], ['--tag', T1], ['--id', P1, '--tag', 'x'], ['--id', P1, '--tag', 'none'], ['--id', P1, '--tag', ''], ['--id', P1, '--tag', `${T1},${T1}`],
            ['--id', P1, '--tag', Array.from({ length: 21 }, (_, i) => tagId(i + 1)).join(',')], ['--id', P1, '--tag', T1, '--from', ''], ['--id', P1, '--tag', T1, '--from', 'x'],
            ['--id', P1, '--tag', T1, '--transport', 'http'], ['--agreement', agreement([{ id: P1, to: T1 }]), '--tag', T1], ['--agreement', agreement([{ id: P1, to: T1 }, { id: P2, to: T2 }])],
            ['--agreement', agreement([{ id: P1, to: 'none' }])], ['--agreement', agreement([{ id: P1, to: '__proto__' }])], ['--id', P1, '--tag', 'constructor'],
        ],
        set: [
            [], ['--id', P1], ['--tag', T1], ['--id', `${P1},${P2}`, '--tag', T1], ['--id', P1, '--tag', 'x'], ['--id', P1, '--tag', ''], ['--id', P1, '--tag', `${T1},${T1}`],
            ['--id', P1, '--tag', Array.from({ length: 21 }, (_, i) => tagId(i + 1)).join(',')], ['--id', P1, '--tag', T1, '--from', ''], ['--id', P1, '--tag', T1, '--transport', 'http'],
            ['--agreement', agreement([{ id: P1, to: T1 }, { id: P2, to: T1 }])], ['--agreement', agreement([{ id: P1, to: T1 }]), '--tag', T1], ['--agreement', agreement([{ id: P1, to: {} }])],
        ],
    };
    const goOf = { remove: doRemove, follower: doFollower, add: doAdd, set: doSet };
    for (const [name, list] of Object.entries(bad)) {
        for (const argv of list) {
            const p = fake();
            const r = await goOf[name](argv, p);
            assert.equal(r.code, 2, `${name}: ${argv.join(' ').slice(0, 120)}`);
            assert.equal(r.made, 0, `${name}: ${argv.join(' ').slice(0, 120)}`);
            assert.deepEqual(p.log, [], `${name}: ${argv.join(' ').slice(0, 120)}`);
        }
    }
});

test('a result that cannot be written is refused before anything is made: --out in a directory that does not exist is a usage error for every write', async () => {
    const out = ['--out', '/nonexistent-dir-for-the-result/x/result.json'];
    const cases = [[doRemove, ['--id', P1]], [doFollower, ['--id', P1, '--follower', F1]], [doAdd, ['--id', P1, '--tag', T1]], [doSet, ['--id', P1, '--tag', T1]]];
    for (const [go, args] of cases) {
        const p = fake();
        const r = await go([...args, '--execute', ...out], p);
        assert.equal(r.code, 2);
        assert.equal(r.made, 0);
        assert.deepEqual(p.log, []);
    }
});

test('the largest runs the page allows go through: 100 creators, 20 tags, 5 followers', async () => {
    const p = authorFake({ creators: many(100), tags: Array.from({ length: 20 }, (_, i) => tag(i + 1)), followers: Array.from({ length: 5 }, (_, i) => fw(i + 1)) });
    const ids = many(100).map((c) => c.pair).join(',');
    const add = await doAdd(['--id', ids, '--tag', Array.from({ length: 20 }, (_, i) => tagId(i + 1)).join(','), '--page-size', '100', '--execute'], p);
    assert.equal(add.code, 0, add.err);
    assert.equal(p.writes[0].body.pair_ids.length, 100);
    assert.equal(p.writes[0].body.tags.length, 20);
    assert.equal(add.json().items.filter((x) => x.outcome === 'VERIFIED_SUCCESS').length, 100);
    const f = await doFollower(['--id', ids, '--follower', Array.from({ length: 5 }, (_, i) => followerId(i + 1)).join(','), '--page-size', '100', '--execute'], p);
    assert.equal(f.code, 0, f.err);
    assert.equal(p.writes[1].body.followers.length, 5);
    const rm = await doRemove(['--id', ids, '--page-size', '100', '--execute'], p);
    assert.equal(rm.code, 0, rm.err);
    assert.equal(p.creators.length, 0);
    assert.ok([add, f, rm].every(balanced));
});

// ------------------------------------------------------------------------------------------------------------------ crm-followers (read)

const fdir = (n) => Array.from({ length: n }, (_, i) => fw(i + 1));
const doFollowers = (argv, p) => run('crm-followers', crmFollowers, argv, p);

test('crm-followers, two pages: rows { id, jobTitle } without the names, the platform\'s order, no total, complete when has_more says so; --names and --raw show what they say', async () => {
    const p = authorFake({ followers: fdir(3), followerPageSize: 2 });
    const r = await doFollowers([], p);
    assert.equal(r.code, 0, r.err);
    const res = r.json();
    assert.equal(res.command, 'crm-followers');
    assert.deepEqual([res.total, res.returned, res.complete, res.pages], [null, 3, true, 2]);
    assert.deepEqual(res.rows, [{ id: F1, jobTitle: '测试岗位1' }, { id: F2, jobTitle: '测试岗位2' }, { id: F3, jobTitle: '测试岗位3' }]);
    assert.doesNotMatch(r.out, /测试跟进人/, 'no staff name by default');
    assert.deepEqual(p.reads.map((x) => x.query), [{ page: '1', page_size: '50' }, { page: '2', page_size: '50' }]);
    const named = await doFollowers(['--names'], authorFake({ followers: fdir(3) }));
    assert.deepEqual(named.json().rows[0], { id: F1, jobTitle: '测试岗位1', name: '测试跟进人1' });
    const raw = await doFollowers(['--raw'], authorFake({ followers: fdir(3) }));
    assert.deepEqual(raw.json().rows[0], fw(1));
    assert.ok([r, named, raw].every(balanced));
});

test('crm-followers, limits: --limit cuts the read and says it is not complete; --max-pages too; an empty follower list is an answer, not an error', async () => {
    const limited = await doFollowers(['--limit', '1'], authorFake({ followers: fdir(3), followerPageSize: 2 }));
    assert.deepEqual([limited.json().returned, limited.json().complete, limited.json().pages], [1, false, 1]);
    const capped = await doFollowers(['--max-pages', '1'], authorFake({ followers: fdir(3), followerPageSize: 2 }));
    assert.deepEqual([capped.json().returned, capped.json().complete], [2, false]);
    const empty = await doFollowers([], authorFake({ followers: [] }));
    assert.deepEqual([empty.json().returned, empty.json().complete, empty.json().rows], [0, true, []]);
    assert.ok([limited, capped, empty].every(balanced));
});

test('crm-followers, an answer that changed shape is SCHEMA_MISMATCH (never "no followers"): data, followers, ids, names, has_more, page, job_title, duplicates', async () => {
    const answer = (mutate) => (payload, url) => {
        if (url.pathname !== FOLLOWERS) return undefined;
        const a = { st: 0, code: 0, msg: '', data: { followers: fdir(2), page: 1, has_more: false } };
        mutate(a);
        return answered(payload, a);
    };
    const broken = [
        ['data missing', (a) => { delete a.data; }], ['followers an object', (a) => { a.data.followers = {}; }], ['followers missing', (a) => { delete a.data.followers; }], ['row null', (a) => { a.data.followers[0] = null; }],
        ['id missing', (a) => { delete a.data.followers[0].id; }], ['id not an id', (a) => { a.data.followers[0].id = 'constructor'; }], ['id above 2^53', (a) => { a.data.followers[0].id = 9007199254740993; }],
        ['name missing', (a) => { delete a.data.followers[0].name; }], ['name a number', (a) => { a.data.followers[0].name = 5; }], ['job_title a number', (a) => { a.data.followers[0].job_title = 5; }],
        ['id twice', (a) => { a.data.followers[1].id = a.data.followers[0].id; }], ['has_more a text', (a) => { a.data.has_more = 'no'; }], ['has_more missing', (a) => { delete a.data.has_more; }],
        ['page missing', (a) => { delete a.data.page; }], ['page not the one asked', (a) => { a.data.page = 2; }],
    ];
    for (const [label, mutate] of broken) {
        const p = authorFake({ followers: fdir(2) });
        p.override = answer(mutate);
        const r = await doFollowers([], p);
        assert.equal(r.code, 1, label);
        assert.match(r.err, /SCHEMA_MISMATCH/, label);
        assert.ok(balanced(r), label);
    }
    // has_more true with no rows: the read stops and says why, it does not loop
    const stuck = authorFake({ followers: fdir(2) });
    stuck.override = answer((a) => { a.data.followers = []; a.data.has_more = true; });
    const s = await doFollowers([], stuck);
    assert.equal(s.json().complete, false);
    assert.match(s.json().stopped, /was empty although the platform said there is more/);
    assert.ok(balanced(s));
});

test('crm-followers, the platform\'s own error passes through with its code and words, a login answer is 77, and usage errors make no transport', async () => {
    const refuse = authorFake({ followers: fdir(1) });
    refuse.override = (payload, url) => (url.pathname === FOLLOWERS ? answered(payload, { st: 4001, code: 4001, msg: '无权限查看', data: null }) : undefined);
    const r = await doFollowers([], refuse);
    assert.equal(r.code, 1);
    assert.match(r.err, /code 4001 — 无权限查看/);
    const login = authorFake({ followers: fdir(1) });
    login.override = (payload, url) => (url.pathname === FOLLOWERS ? answered(payload, { st: 10008, code: 10008, msg: '登录信息已失效，请重新登录', data: {} }) : undefined);
    const l = await doFollowers([], login);
    assert.equal(l.code, 77);
    for (const argv of [['--limit', '0'], ['--limit', 'x'], ['--max-pages', '0'], ['--raw', '--names'], ['--page-size', '10'], ['--transport', 'nope']]) {
        const p = authorFake({ followers: fdir(1) });
        const u = await doFollowers(argv, p);
        assert.equal(u.code, 2, argv.join(' '));
        assert.equal(u.made, 0, argv.join(' '));
        assert.deepEqual(p.log, [], argv.join(' '));
    }
    assert.ok(balanced(r) && balanced(l));
});

test('crm-followers over HTTP: the same request through fetch, and a 200 with an empty body is SCHEMA_MISMATCH with exactly ONE request (no retry)', async () => {
    const ok = fakeFetch(() => ({ st: 0, code: 0, msg: '', data: { followers: fdir(2), page: 1, has_more: false } }));
    const r = await httpRun(['buyin', 'crm-followers', '--transport', 'http', '--session-file', sessionAt(['buyin'])], { fetch: ok, extra: { commands: { buyin: { 'crm-followers': crmFollowers } } } });
    assert.equal(r.code, 0, r.err);
    assert.equal(ok.calls.length, 1);
    const url = new URL(ok.calls[0].url);
    assert.equal(ok.calls[0].method, 'GET');
    assert.equal(url.pathname, FOLLOWERS);
    assert.deepEqual(Object.fromEntries(url.searchParams), { page: '1', page_size: '50' });
    assert.equal(r.json().rows.length, 2);
    const empty = fakeFetch(() => new Response('', { status: 200, headers: { 'content-type': 'application/json' } }));
    const e = await httpRun(['buyin', 'crm-followers', '--transport', 'http', '--session-file', sessionAt(['buyin'])], { fetch: empty, extra: { commands: { buyin: { 'crm-followers': crmFollowers } } } });
    assert.equal(e.code, 1);
    assert.match(e.err, /SCHEMA_MISMATCH/);
    assert.equal(empty.calls.length, 1);
});

// ------------------------------------------------------------------------------------------------------------------ help

test('--help states the platform function, what each write changes, what cannot be undone, what is not verified, and the four availability facts', () => {
    assert.match(remove.help, /^dy buyin coop-crm-author-remove — REMOVE creators .*CANNOT BE UNDONE here \(WRITE: a preview unless --execute\)/);
    assert.match(remove.help, /MRemovePair/);
    assert.match(remove.help, /never contacts a creator/);
    assert.match(follower.help, /^dy buyin coop-crm-author-follower — REPLACE the followers .*\(WRITE: a preview unless --execute\)/);
    assert.match(follower.help, /BatchUpdatePairs with is_cover_follower true/);
    assert.match(follower.help, /a creator\s+nobody followed before cannot be set back to none/);
    assert.match(tagsAdd.help, /^dy buyin coop-crm-author-tags-add — ADD tags .*\(WRITE: a preview unless --execute\)/);
    assert.match(tagsAdd.help, /is_cover_tag false/);
    assert.match(tagsAdd.help, /This tool cannot take tags off in one step/);
    assert.match(tagsSet.help, /^dy buyin coop-crm-author-tags-set — SET \(replace\) the tags of ONE creator .*\(WRITE: a preview unless --execute\)/);
    assert.match(tagsSet.help, /is_cover_tag true/);
    for (const [name, m] of [['remove', remove], ['follower', follower], ['tags-add', tagsAdd], ['tags-set', tagsSet]]) {
        assert.match(m.help, /Not verified/, name);
        assertWriteHelp(m.help, `coop-crm-author-${name}`);
    }
    assert.match(crmFollowers.help, /^dy buyin crm-followers — .*\(read only\)/);
    assert.match(crmFollowers.help, /never captured|was never captured/);
    assert.match(crmFollowers.help, /--names/);
});
