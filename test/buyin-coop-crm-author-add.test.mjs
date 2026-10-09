import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as add from '../src/commands/buyin/coop-crm-author-add.mjs';
import { SHOP, answered, assertWriteHelp, balanced, item, postCount, run } from './buyin-coop-harness.mjs';
import { FOLLOWERS, LIST, SAVE, SEEK, TAG_QUERY, authorFake, creator, follower as fw, followerId, pairId, plazaCreator, rowOf, tag, tagId } from './buyin-coop-crm-author-fake.mjs';

// `coop-crm-author-add` against a fake platform: the library list (the captured shape), the creator plaza's search (the shape the wave-1 capture and the page's code show; a search for a typed text
// was never captured) and SavePair (never captured). Every id, name and token is made up. The creator's uid is an opaque token the fake hands out afresh in every search answer.

const NEW = 'dy_test_new';
const T1 = tagId(1);
const T2 = tagId(2);
const F1 = followerId(1);
const F2 = followerId(2);

const fake = (over = {}) => authorFake({
    creators: [creator(1), creator(2, { aweme: 'dy_test_two', tags: [tag(1)], followers: [fw(1)] })], plaza: [plazaCreator(NEW), plazaCreator('dy_test_other')], tags: [tag(1), tag(2)], followers: [fw(1), fw(2)], ...over,
});
const doAdd = (argv, p) => run('coop-crm-author-add', add, argv, p);
const saved = (p) => p.creators.find((c) => c.aweme === NEW);

test('a preview reads the library and the search, prints the request the form would send with the uid hidden, and writes nothing', async () => {
    const p = fake();
    const r = await doAdd(['--aweme-id', NEW], p);
    assert.equal(r.code, 0, r.err);
    assert.equal(postCount(p), 0);
    assert.deepEqual(p.log, [`GET ${LIST}`, `GET ${SEEK}`]);
    assert.deepEqual(p.reads.find((x) => x.path === SEEK).query, { type: '1', page: '1', search_id: '', query: NEW });
    assert.deepEqual(Object.keys(p.reads.find((x) => x.path === SEEK).query), ['type', 'page', 'search_id', 'query']);
    const req = r.json().request;
    assert.equal(req.method, 'POST');
    assert.equal(req.path, SAVE);
    assert.deepEqual(req.body, { pair: { tags: [], author: { uid: '<digits>', aweme_id: NEW }, coop_status: 1, sub_coop_status: 0 }, scene: 2 });
    assert.doesNotMatch(r.out, /opaque-seek-token/, 'the search token is never printed');
    assert.equal(item(r, NEW).outcome, 'PREVIEW');
    assert.deepEqual([item(r, NEW).currentValue, item(r, NEW).desiredValue], ['not in the library', 'added']);
    assert.match(item(r, NEW).detail, /^creator dy_test_new would be added to the 达人库 as 待建联; the request carries no invitation, message or contact field \(what the platform does with a new entry is not known\)$/);
    assert.doesNotMatch(r.out, /测试昵称/, 'the creator\'s nickname is not printed by default');
    assert.deepEqual(r.json().creator, { awemeId: NEW });
    assert.ok(balanced(r));
    // --names prints the nickname the search answered (in the detail and in `creator`)
    const named = await doAdd(['--aweme-id', NEW, '--names'], fake());
    assert.match(item(named, NEW).detail, /^creator dy_test_new \(测试昵称_dy_test_new\) would be added/);
    assert.deepEqual(named.json().creator, { awemeId: NEW, nickname: '测试昵称_dy_test_new' });
    const namedRun = await doAdd(['--aweme-id', NEW, '--names', '--execute'], fake());
    assert.deepEqual(namedRun.json().creator, { awemeId: NEW, nickname: '测试昵称_dy_test_new' });
    assert.doesNotMatch((await doAdd(['--aweme-id', NEW, '--execute'], fake())).out, /测试昵称/, 'nor in a run');
});

test('the request is SENT whole but PRINTED without the names of people: a follower is { id, name: "<name not printed>" }, a tag row is its id and name with every other key of the row a placeholder; the run checks the description against what was sent', async () => {
    const p = fake();
    const args = ['--aweme-id', NEW, '--tag', `${T2},${T1}`, '--follower', `${F2},${F1}`, '--remark', '测试备注'];
    const preview = await doAdd(args, p);
    const pair = preview.json().request.body.pair;
    assert.deepEqual(pair.followers, [{ id: '<digits>', name: '<name not printed>' }, { id: '<digits>', name: '<name not printed>' }]);
    assert.deepEqual(pair.tags, [{ id: '<digits>', name: '测试标签1', cnt: '<not printed>' }, { id: '<digits>', name: '测试标签2', cnt: '<not printed>' }]);
    assert.equal(pair.remark, '测试备注', 'the operator\'s own text is what they typed');
    assert.doesNotMatch(preview.out, /测试跟进人/);
    const r = await doAdd([...args, '--execute'], p);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(p.writes[0].body.pair.followers, [{ id: F2, name: '测试跟进人2' }, { id: F1, name: '测试跟进人1' }], 'the request that is sent carries the names the platform gave');
    assert.deepEqual(p.writes[0].body.pair.tags, [tag(1), tag(2)], 'and the whole tag rows');
    // the framework compared the description with the request that left: a placeholder agrees with what was sent, so the note says "what was sent" and no anomaly is raised
    assert.match(r.json().note, /request: what was sent\./);
    assert.doesNotMatch(r.out + r.err, /测试跟进人|differs from what was handed|is not the request that was sent/);
});

test('a real write: identity, the library, the search, ONE JSON POST { pair, scene }, the library again — VERIFIED_SUCCESS; the new pair is the observed value; nothing to restore', async () => {
    const p = fake();
    const r = await doAdd(['--aweme-id', NEW, '--execute', '--expect-shop-id', SHOP], p);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(p.log, ['GET /index/getUser', `GET ${LIST}`, `GET ${SEEK}`, `POST ${SAVE}`, `GET ${LIST}`]);
    assert.equal(p.writes.length, 1);
    assert.deepEqual(p.writes[0].headers, [['Content-Type', 'application/json']]);
    assert.match(p.writes[0].body.pair.author.uid, /^opaque-seek-token-dy_test_new-\d+$/, 'the uid is the one the search just handed out');
    assert.deepEqual(Object.keys(p.writes[0].body), ['pair', 'scene']);
    assert.deepEqual(Object.keys(p.writes[0].body.pair), ['tags', 'author', 'coop_status', 'sub_coop_status']);
    assert.deepEqual(Object.keys(p.writes[0].body.pair.author), ['uid', 'aweme_id']);
    assert.ok(saved(p), 'the fake added it');
    assert.equal(item(r, NEW).outcome, 'VERIFIED_SUCCESS');
    assert.match(item(r, NEW).observedValue, /^added \(pair \d+\)$/);
    assert.deepEqual(r.json().restore, []);
    assert.match(r.json().notes.join('\n'), /restore is empty on purpose \(restorable: false\)/);
    assert.match(r.json().notes.join('\n'), /coop-crm-author-remove with its pair id/);
    assert.equal(r.json().transport.identity.verdict, 'MATCH');
    assert.doesNotMatch(r.out + r.err, /opaque-seek-token/);
    assert.ok(balanced(r));
});

test('with tags, followers and a remark: the request carries them as the form does, in its key order, and the read-back checks each; tag rows go back whole', async () => {
    const p = fake();
    const r = await doAdd(['--aweme-id', NEW, '--tag', `${T2},${T1}`, '--follower', `${F2},${F1}`, '--remark', '测试备注', '--execute'], p);
    assert.equal(r.code, 0, r.err);
    const body = p.writes[0].body;
    assert.deepEqual(Object.keys(body.pair), ['tags', 'remark', 'followers', 'author', 'coop_status', 'sub_coop_status']);
    assert.deepEqual(body.pair.tags, [tag(1), tag(2)], 'whole rows, in the tag list\'s order');
    assert.deepEqual(body.pair.followers, [{ id: F2, name: '测试跟进人2' }, { id: F1, name: '测试跟进人1' }]);
    assert.equal(body.pair.remark, '测试备注');
    assert.equal(Object.hasOwn(body.pair, 'is_focus'), false, 'false is dropped, as the form does');
    assert.deepEqual([saved(p).tags.map((x) => x.id), saved(p).followers.map((x) => x.id), saved(p).remark], [[T1, T2], [F2, F1], '测试备注']);
    assert.equal(item(r, NEW).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(p.log.filter((l) => l.startsWith('GET')).map((l) => l.replace(/^GET /, '')).slice(0, 4), [LIST, SEEK, TAG_QUERY, FOLLOWERS]);
    assert.equal(r.json().tags.listComplete, true);
    assert.ok(balanced(r));
});

test('rows that show none of what was asked for cannot confirm it: the creator appears but carries no tag, another follower, another remark — ACCEPTED_UNVERIFIED, never a success', async () => {
    const hidden = fake({ hideTags: true });
    const a = await doAdd(['--aweme-id', NEW, '--tag', T1, '--execute'], hidden);
    assert.equal(item(a, NEW).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(a, NEW).detail, /1 other field\(s\) this request also set read differently — tags: requested \d+, read none/);
    const other = fake({ sideEffect: (sent, p) => { saved(p).followers = [fw(2)]; saved(p).remark = 'x'; } });
    const b = await doAdd(['--aweme-id', NEW, '--follower', F1, '--remark', '测试备注', '--execute'], other);
    assert.equal(item(b, NEW).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(b, NEW).detail, /followers: requested \d+, read \d+; remark: requested the requested text, read a different text/);
    assert.equal(a.code, 1);
    assert.equal(b.code, 1);
    assert.equal(postCount(hidden) + postCount(other), 2);
    assert.ok(balanced(a) && balanced(b));
});

test('a creator already in the library is blocked, as the page refuses it: nothing is searched for or sent; it can be found on a later page', async () => {
    const p = fake();
    const r = await doAdd(['--aweme-id', 'dy_test_two', '--execute'], p);
    assert.equal(item(r, 'dy_test_two').outcome, 'FAILED');
    assert.equal(item(r, 'dy_test_two').notSent, true);
    assert.match(item(r, 'dy_test_two').detail, /the creator is already in the 达人库 \(pair <digits>\): the page refuses to add it twice/);
    assert.doesNotMatch(item(r, 'dy_test_two').detail, /would be added/, 'a creator that is in the library is not described as one that would be added');
    assert.equal(postCount(p), 0);
    assert.ok(!p.log.includes(`GET ${SEEK}`), 'no search for a creator that is in the library');
    const many = authorFake({ creators: Array.from({ length: 25 }, (_, i) => creator(i + 1)), plaza: [plazaCreator('dy_test_25')] });
    const late = await doAdd(['--aweme-id', 'dy_test_25', '--page-size', '10', '--execute'], many);
    assert.equal(item(late, 'dy_test_25').outcome, 'FAILED');
    assert.match(item(late, 'dy_test_25').detail, /already in the 达人库/);
    assert.equal(many.reads.filter((x) => x.path === LIST).length, 1 * 3, 'read to page 3, where it is');
    assert.ok(balanced(r) && balanced(late));
});

test('the library is matched by the whole Douyin id: a look-alike in it does not block, and two rows with the same id are not settled', async () => {
    const alike = fake({ creators: [creator(1, { aweme: 'dy_test_new_2' }), creator(2, { aweme: 'xdy_test_new' })] });
    const r = await doAdd(['--aweme-id', NEW, '--execute'], alike);
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r, NEW).outcome, 'VERIFIED_SUCCESS');
    const twice = fake({ creators: [creator(1, { aweme: NEW }), creator(2, { aweme: NEW })] });
    const t = await doAdd(['--aweme-id', NEW, '--execute'], twice);
    assert.equal(item(t, NEW).outcome, 'FAILED');
    assert.equal(item(t, NEW).notSent, true);
    assert.match(item(t, NEW).detail, /2 rows of the 达人库 carry Douyin id dy_test_new: which one is meant cannot be told/);
    assert.equal(postCount(twice), 0);
    assert.ok(balanced(r) && balanced(t));
});

test('the search must answer exactly one row with exactly this Douyin id: none, only look-alikes, or two rows with it block the target and nothing is sent', async () => {
    const cases = [
        ['nobody', fake({ plaza: [] }), /the creator search answered 0 row\(s\) and none carries exactly the Douyin id dy_test_new/],
        ['look-alikes only', fake({ plaza: [plazaCreator('dy_test_new_2'), plazaCreator('xdy_test_new')] }), /answered 2 row\(s\) and none carries exactly/],
        ['two exact rows', fake({ plaza: [plazaCreator(NEW), plazaCreator(NEW)] }), /2 rows of the creator search carry exactly the Douyin id dy_test_new: which one is meant cannot be told/],
    ];
    for (const [label, p, pattern] of cases) {
        const r = await doAdd(['--aweme-id', NEW, '--execute'], p);
        assert.equal(item(r, NEW).outcome, 'FAILED', label);
        assert.equal(item(r, NEW).notSent, true, label);
        assert.match(item(r, NEW).detail, pattern, label);
        assert.equal(postCount(p), 0, label);
        assert.ok(balanced(r), label);
    }
});

test('a tag or follower the shop does not have, or a list that is not complete, blocks the target; the tag rows are read only when tags are asked for', async () => {
    const t = await doAdd(['--aweme-id', NEW, '--tag', tagId(99), '--execute'], fake());
    assert.match(item(t, NEW).detail, /tag <digits> is not one of the shop's tags \(buyin crm-tags lists them\)/);
    const f = await doAdd(['--aweme-id', NEW, '--follower', followerId(99), '--execute'], fake());
    assert.match(item(f, NEW).detail, /follower <digits> is not one of the shop's followers/);
    const more = fake();
    more.override = (payload, url, q) => (url.pathname === TAG_QUERY ? answered(payload, { st: 0, code: 0, msg: '', data: { has_more: true, total: 5, tags: q.tags } }) : undefined);
    const incomplete = await doAdd(['--aweme-id', NEW, '--tag', tagId(99), '--execute'], more);
    assert.match(item(incomplete, NEW).detail, /was not found in the tag list, and the list is not complete \(2 of 5 rows\)/);
    const plain = fake();
    await doAdd(['--aweme-id', NEW], plain);
    assert.ok(!plain.log.includes(`GET ${TAG_QUERY}`) && !plain.log.includes(`GET ${FOLLOWERS}`), 'no tag or follower read without --tag / --follower');
    for (const x of [t, f, incomplete]) { assert.equal(item(x, NEW).outcome, 'FAILED'); assert.equal(x.platform.writes.length, 0); assert.ok(balanced(x)); }
});

test('the platform\'s answers: refusal / lost / empty 200 / st / strange part / wall / login / cannot-start end as the framework says — one write, never retried; accepted but not added: ACCEPTED_UNVERIFIED', async () => {
    const args = ['--aweme-id', NEW, '--execute'];
    const refuse = await doAdd(args, fake({ write: 'refuse' }));
    assert.equal(item(refuse, NEW).outcome, 'FAILED');
    assert.match(item(refuse, NEW).detail, /操作失败 <digits>/);
    assert.doesNotMatch(refuse.out + refuse.err, new RegExp(SHOP));
    const lost = await doAdd(args, fake({ write: 'lost' }));
    assert.equal(item(lost, NEW).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(lost.err, /OUTCOME_UNKNOWN/);
    const empty = await doAdd(args, fake({ write: 'empty' }));
    assert.match(item(empty, NEW).detail, /the answer is not JSON \(HTTP 200, 0 bytes\)/);
    const st = await doAdd(args, fake({ write: 'st' }));
    assert.match(item(st, NEW).detail, /st is 2001, not 0/);
    const strange = await doAdd(args, fake({ write: 'strange' }));
    assert.match(item(strange, NEW).detail, /"error_list"/);
    const wall = await doAdd(args, fake({ write: 'wall' }));
    assert.equal(wall.code, 76);
    assert.equal(item(wall, NEW).outcome, 'INDETERMINATE');
    const login = await doAdd(args, fake({ write: 'login' }));
    assert.equal(login.code, 77);
    const unsent = await doAdd(args, fake({ write: 'unsent' }));
    assert.equal(item(unsent, NEW).notSent, true);
    assert.equal(unsent.json().platformWrites, 0);
    const ignored = await doAdd(args, fake({ write: 'ignored' }));
    assert.equal(item(ignored, NEW).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(ignored, NEW).detail, /a later read reported no value for the field this write changed/);
    for (const x of [refuse, lost, empty, st, strange, wall, login, ignored]) assert.equal(postCount(x.platform), 1, 'sent once, never retried');
    for (const x of [refuse, lost, empty, st, strange, wall, login, unsent, ignored]) assert.ok(balanced(x));
});

test('another login: exit 79 and nothing else is sent', async () => {
    const p = fake({ shop: '9100000000000002' });
    const r = await doAdd(['--aweme-id', NEW, '--execute', '--expect-shop-id', SHOP], p);
    assert.equal(r.code, 79);
    assert.deepEqual(p.log, ['GET /index/getUser']);
    assert.ok(balanced(r));
});

test('a library or search answer that changed shape stops the run before any write: SCHEMA_MISMATCH, nothing sent, every transport closed', async () => {
    const libraryBroken = [
        ['data missing', (a) => { delete a.data; }], ['author_list an object', (a) => { a.data.author_list = {}; }], ['row without pair_id', (a) => { delete a.data.author_list[0].pair_id; }],
        ['author.aweme_id missing', (a) => { delete a.data.author_list[0].author.aweme_id; }], ['total a text', (a) => { a.data.total = 'x'; }],
    ];
    for (const [label, mutate] of libraryBroken) {
        const p = fake();
        p.override = (payload, url, q) => {
            if (url.pathname !== LIST) return undefined;
            const rows = q.creators.map((c) => rowOf(c, q));
            const a = { st: 0, code: 0, msg: '', data: { total: rows.length, author_list: rows, status_cnt: {} } };
            mutate(a);
            return answered(payload, a);
        };
        const r = await doAdd(['--aweme-id', NEW, '--execute'], p);
        assert.equal(r.code, 1, label);
        assert.match(r.err, /SCHEMA_MISMATCH/, label);
        assert.equal(postCount(p), 0, label);
        assert.ok(balanced(r), label);
    }
    const seekBroken = [
        ['data missing', (a) => { delete a.data; }], ['list an object', (a) => { a.data.list = {}; }], ['list missing', (a) => { delete a.data.list; }], ['row null', (a) => { a.data.list[0] = null; }],
        ['author_base missing', (a) => { delete a.data.list[0].author_base; }], ['uid missing', (a) => { delete a.data.list[0].author_base.uid; }], ['uid a number', (a) => { a.data.list[0].author_base.uid = 5; }],
        ['uid empty', (a) => { a.data.list[0].author_base.uid = ''; }], ['aweme_id missing', (a) => { delete a.data.list[0].author_base.aweme_id; }], ['aweme_id a number', (a) => { a.data.list[0].author_base.aweme_id = 7; }],
        ['nickname a number', (a) => { a.data.list[0].author_base.nickname = 7; }],
    ];
    for (const [label, mutate] of seekBroken) {
        const p = fake();
        p.override = (payload, url) => {
            if (url.pathname !== SEEK) return undefined;
            const a = { st: 0, code: 0, msg: 'success', data: { has_more: false, list: [{ author_base: { uid: 'tok', nickname: '测试昵称', aweme_id: NEW } }], total: 1 } };
            mutate(a);
            return answered(payload, a);
        };
        const r = await doAdd(['--aweme-id', NEW, '--execute'], p);
        assert.equal(r.code, 1, `seek ${label}`);
        assert.match(r.err, /SCHEMA_MISMATCH/, `seek ${label}`);
        assert.equal(postCount(p), 0, `seek ${label}`);
        assert.ok(balanced(r), `seek ${label}`);
    }
});

test('a library that cannot be read to its end proves nothing: the creator is not sent, and a list that shifts is unstable', async () => {
    const many = authorFake({ creators: Array.from({ length: 25 }, (_, i) => creator(i + 1)), plaza: [plazaCreator(NEW)] });
    const r = await doAdd(['--aweme-id', NEW, '--page-size', '10', '--max-pages', '2', '--execute'], many);
    assert.equal(item(r, NEW).outcome, 'FAILED');
    assert.equal(item(r, NEW).notSent, true);
    assert.match(item(r, NEW).detail, /was not found in the first 2 page\(s\) of the 达人库 list \(total 25\), so it cannot be told whether it is in it/);
    assert.equal(postCount(many), 0);
    const shifting = authorFake({ creators: Array.from({ length: 25 }, (_, i) => creator(i + 1)), plaza: [plazaCreator(NEW)], onList: (n, q) => { if (n === 2) q.creators = q.creators.filter((c) => c.pair !== pairId(25)); } });
    const s = await doAdd(['--aweme-id', NEW, '--page-size', '10', '--execute'], shifting);
    assert.equal(item(s, NEW).outcome, 'FAILED');
    assert.match(item(s, NEW).detail, /the 达人库 list changed while it was read \(the total changed from 25 to 24 while the list was read\)/);
    assert.equal(postCount(shifting), 0);
    assert.ok(balanced(r) && balanced(s));
});

test('usage errors come before any transport is made', async () => {
    const long = 'x'.repeat(101);
    const bad = [
        [], ['--tag', T1], ['--aweme-id', ''], ['--aweme-id', 'x'], ['--aweme-id', 'has space'], ['--aweme-id', 'a/b'], ['--aweme-id', `${'a'.repeat(65)}`], ['--aweme-id', '测试'],
        ['--aweme-id', NEW, '--tag', 'x'], ['--aweme-id', NEW, '--tag', 'none'], ['--aweme-id', NEW, '--tag', ''], ['--aweme-id', NEW, '--tag', `${T1},${T1}`],
        ['--aweme-id', NEW, '--tag', Array.from({ length: 21 }, (_, i) => tagId(i + 1)).join(',')],
        ['--aweme-id', NEW, '--follower', 'x'], ['--aweme-id', NEW, '--follower', 'none'], ['--aweme-id', NEW, '--follower', Array.from({ length: 6 }, (_, i) => followerId(i + 1)).join(',')],
        ['--aweme-id', NEW, '--remark', ''], ['--aweme-id', NEW, '--remark', ' x'], ['--aweme-id', NEW, '--remark', 'x '], ['--aweme-id', NEW, '--remark', long], ['--aweme-id', NEW, '--remark', 'a\nb'],
        ['--aweme-id', NEW, '--transport', 'http'], ['--aweme-id', NEW, '--page-size', '15'], ['--aweme-id', NEW, '--max-pages', '0'], ['--aweme-id', NEW, '--max-pages', '201'],
        ['--aweme-id', NEW, '--from', 'x'], ['--aweme-id', NEW, '--agreement', '/x.json'], ['--aweme-id', NEW, '--id', pairId(1)],
    ];
    for (const argv of bad) {
        const p = fake();
        const r = await doAdd(argv, p);
        assert.equal(r.code, 2, argv.join(' ').slice(0, 100));
        assert.equal(r.made, 0, argv.join(' ').slice(0, 100));
        assert.deepEqual(p.log, [], argv.join(' ').slice(0, 100));
    }
    const ok100 = fake();
    const r = await doAdd(['--aweme-id', NEW, '--remark', 'x'.repeat(100), '--execute'], ok100);
    assert.equal(r.code, 0, r.err);
    assert.equal(ok100.writes[0].body.pair.remark.length, 100);
});

test('a result that cannot be written is refused before anything is made: --out in a directory that does not exist is a usage error', async () => {
    const p = fake();
    const r = await doAdd(['--aweme-id', NEW, '--execute', '--out', '/nonexistent-dir-for-the-result/x/result.json'], p);
    assert.equal(r.code, 2);
    assert.equal(r.made, 0);
    assert.deepEqual(p.log, []);
});

test('--help states the platform function, what it changes, that it contacts no creator, how the creator is found, what is not verified, and the four availability facts', () => {
    assert.match(add.help, /^dy buyin coop-crm-author-add — ADD a creator to the shop's 达人库 by its Douyin id.* \(WRITE: a preview unless --execute\)/);
    assert.match(add.help, /SavePair/);
    assert.doesNotMatch(add.help, /no invitation, no IM, no contact request/, 'a fact about the platform that nothing shows');
    assert.match(add.help, /The request carries no invitation, IM or contact-request field \(the page's own form for it\); whether the platform tells the creator about the new entry is not known/);
    assert.match(add.help, /whether the platform\s+notifies the creator \(or opens a cooperation record\) after SavePair/);
    assert.match(add.help, /--focus .*\n?.*cannot be read back:\s+ACCEPTED_UNVERIFIED/);
    assert.match(add.help, /--names .*nickname/);
    assert.match(add.help, /exactly ONE row with exactly this aweme_id/);
    assert.match(add.help, /never sends the creator's phone, WeChat id or address/);
    assert.match(add.help, /Not verified/);
    assertWriteHelp(add.help, 'coop-crm-author-add');
});

test('--focus is SENT (is_focus true, before the followers as the form orders it) but the library list shows no such flag: the creator appears, everything asked for that can be read matches, and still the target is ACCEPTED_UNVERIFIED with the reason — a row that does carry the flag decides', async () => {
    const preview = await doAdd(['--aweme-id', NEW, '--focus'], fake());
    assert.match(item(preview, NEW).detail, /marked 重点关注 \(the library list does not show the flag, so this can only end ACCEPTED_UNVERIFIED\)/);
    const p = fake();
    const r = await doAdd(['--aweme-id', NEW, '--focus', '--execute'], p);
    assert.equal(p.writes[0].body.pair.is_focus, true);
    assert.equal(item(r, NEW).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(r, NEW).detail, /1 other field\(s\) this request also set read differently — focus: requested true, read not shown by the library list/);
    assert.equal(r.code, 1);
    assert.equal(r.json().overall, 'UNCERTAIN');
    assert.match(r.json().notes.join('\n'), /重点关注 was sent \(is_focus true\) and is not read back: the library list does not show the flag, so this run cannot end VERIFIED_SUCCESS unless a row carries it/);
    // tags, followers and a remark that read back do not make up for it
    const all = await doAdd(['--aweme-id', NEW, '--focus', '--tag', T1, '--remark', 'x', '--execute'], fake());
    assert.equal(item(all, NEW).outcome, 'ACCEPTED_UNVERIFIED');
    // a row that carries the flag (none captured does) says what it is: true verifies, false does not
    const shows = await doAdd(['--aweme-id', NEW, '--focus', '--execute'], fake({ showFocus: true }));
    assert.equal(item(shows, NEW).outcome, 'VERIFIED_SUCCESS');
    const dropped = fake({ showFocus: true, sideEffect: (sent, pl) => { saved(pl).focus = false; } });
    const lost = await doAdd(['--aweme-id', NEW, '--focus', '--execute'], dropped);
    assert.equal(item(lost, NEW).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(lost, NEW).detail, /focus: requested true, read false/);
    // without --focus nothing about it is said
    const none = await doAdd(['--aweme-id', NEW, '--execute'], fake());
    assert.equal(item(none, NEW).outcome, 'VERIFIED_SUCCESS');
    assert.doesNotMatch(none.json().notes.join('\n'), /重点关注/);
    assert.ok(balanced(r) && balanced(all) && balanced(shows) && balanced(lost));
});
