import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as crmTags from '../src/commands/buyin/crm-tags.mjs';
import * as create from '../src/commands/buyin/coop-crm-tag-create.mjs';
import { makeTransport } from '../src/commands/request-options.mjs';
import { SHOP, SITE, answered, assertWriteHelp, balanced, envelope, item, postCount, run } from './buyin-coop-harness.mjs';
import { TAG_QUERY, TAG_SAVE, crmFake, tag, tagId, tagNumber } from './buyin-coop-crm-fake.mjs';

// The read of the shop's tags (crm-tags) and the tag create write, against a fake platform that answers the shapes the page's code and the capture show. Every id and name is made up.

const read = (argv, p) => run('crm-tags', crmTags, argv, p);
const doCreate = (argv, p) => run('coop-crm-tag-create', create, argv, p);
const names = (p) => p.tags.map((t) => t.name);
const brokenList = (mutate, base = { has_more: false, total: 2, tags: [tag(1), tag(2)] }) => (payload, url) => {
    if (url.pathname !== TAG_QUERY) return undefined;
    const data = structuredClone(base);
    const a = { st: 0, code: 0, msg: '', data };
    mutate(a);
    return answered(payload, a);
};

// ------------------------------------------------------------------------------------------------------------------ crm-tags (read)

test('crm-tags: the drawer\'s own request (page 1, page_size 200), the rows reduced to id and name, the platform\'s count and completeness', async () => {
    const p = crmFake({ tags: [tag(1), tag(2), tag(3)] });
    const r = await read([], p);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(p.log, [`GET ${TAG_QUERY}`]);
    assert.deepEqual(p.reads[0], { path: TAG_QUERY, query: { page: '1', page_size: '200' } });
    const res = r.json();
    assert.deepEqual(res.tags, [{ id: tagId(1), name: '测试标签1' }, { id: tagId(2), name: '测试标签2' }, { id: tagId(3), name: '测试标签3' }]);
    assert.deepEqual([res.total, res.count, res.hasMore, res.complete], [3, 3, false, true]);
    assert.doesNotMatch(r.out, /"cnt"/, 'a key the command does not read is not passed on');
    assert.ok(balanced(r));
});

test('crm-tags: the empty answer of the capture (no `tags` key, total 0) is the empty list; has_more true is reported as an incomplete list', async () => {
    const empty = await read([], crmFake());
    assert.deepEqual(empty.json().tags, []);
    assert.deepEqual([empty.json().total, empty.json().complete], [0, true]);
    const more = crmFake({ tags: [tag(1)], hasMore: true });
    const r = await read([], more);
    assert.equal(r.json().hasMore, true);
    assert.equal(r.json().complete, false);
    // ids as JSON numbers are read as texts when they are exact
    const numeric = await read([], crmFake({ tags: [tag(1, { id: tagNumber(1) })] }));
    assert.equal(numeric.json().tags[0].id, String(tagNumber(1)));
    for (const x of [empty, r, numeric]) assert.ok(balanced(x));
});

test('crm-tags: an answer that changed shape is SCHEMA_MISMATCH, never an empty list', async () => {
    const broken = [
        ['data missing', (a) => { delete a.data; }],
        ['data null', (a) => { a.data = null; }],
        ['has_more missing', (a) => { delete a.data.has_more; }],
        ['has_more a text', (a) => { a.data.has_more = 'no'; }],
        ['total missing', (a) => { delete a.data.total; }],
        ['total a text', (a) => { a.data.total = '2'; }],
        ['total negative', (a) => { a.data.total = -1; }],
        ['tags missing with a total', (a) => { delete a.data.tags; }],
        ['tags null', (a) => { a.data.tags = null; }],
        ['tags an object', (a) => { a.data.tags = {}; }],
        ['row a text', (a) => { a.data.tags[0] = 'x'; }],
        ['row id missing', (a) => { delete a.data.tags[0].id; }],
        ['row id an object', (a) => { a.data.tags[0].id = {}; }],
        ['row id not exact', (a) => { a.data.tags[0].id = 7000000000000000001; }],
        ['row id negative', (a) => { a.data.tags[0].id = -3; }],
        ['row id twice', (a) => { a.data.tags[1].id = a.data.tags[0].id; }],
        ['row name missing', (a) => { delete a.data.tags[0].name; }],
        ['row name a number', (a) => { a.data.tags[0].name = 5; }],
        ['more rows than the total', (a) => { a.data.total = 1; }],
    ];
    for (const [label, mutate] of broken) {
        const p = crmFake();
        p.override = brokenList(mutate);
        const r = await read([], p);
        assert.equal(r.code, 1, label);
        assert.match(r.err, /SCHEMA_MISMATCH/, label);
        assert.ok(balanced(r), label);
    }
});

test('crm-tags: a platform business error and a login page are reported as they are; an empty 200 is not an answer; usage errors make no transport', async () => {
    const err = crmFake();
    err.override = (payload, url) => (url.pathname === TAG_QUERY ? answered(payload, { st: 5, code: 5, msg: '系统繁忙', data: null }) : undefined);
    const r1 = await read([], err);
    assert.match(r1.err, /PLATFORM_ERROR/);
    const gone = crmFake();
    gone.override = (payload, url) => (url.pathname === TAG_QUERY ? answered(payload, envelope({}, { st: 10008, code: 10008, msg: '登录信息已失效，请重新登录' })) : undefined);
    const r2 = await read([], gone);
    assert.equal(r2.code, 77);
    const blank = crmFake();
    blank.override = (payload, url) => (url.pathname === TAG_QUERY ? answered(payload, null, { text: '' }) : undefined);
    const r3 = await read([], blank);
    assert.match(r3.err, /SCHEMA_MISMATCH/);
    for (const x of [r1, r2, r3]) assert.ok(balanced(x));
    for (const argv of [['--nope'], ['--transport', 'ftp']]) {
        const p = crmFake();
        const r = await read(argv, p);
        assert.equal(r.code, 2, argv.join(' '));
        assert.equal(r.made, 0);
    }
});

// ------------------------------------------------------------------------------------------------------------------ create

test('create, a preview: the tag list is read, the request the drawer would send is printed, nothing is written', async () => {
    const p = crmFake({ tags: [tag(1)] });
    const r = await doCreate(['--name', '新标签'], p);
    assert.equal(r.code, 0, r.err);
    assert.equal(postCount(p), 0);
    assert.deepEqual(p.log, [`GET ${TAG_QUERY}`]);
    assert.deepEqual(r.json().request, { method: 'POST', path: TAG_SAVE, body: { tags: [{ name: '新标签' }] } });
    assert.deepEqual([item(r, '新标签').currentValue, item(r, '新标签').desiredValue, item(r, '新标签').outcome], ['absent', 'present', 'PREVIEW']);
    assert.match(item(r, '新标签').detail, /no tag carries this name; it would be created, on no creator/);
    assert.ok(balanced(r));
});

test('create, a real write: identity, the list, ONE JSON POST { tags: [{ name }] }, the list again — VERIFIED_SUCCESS; no restore, and it says so', async () => {
    const p = crmFake({ tags: [tag(1)] });
    const r = await doCreate(['--name', '新标签', '--execute', '--expect-shop-id', SHOP], p);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(p.log, ['GET /index/getUser', `GET ${TAG_QUERY}`, `POST ${TAG_SAVE}`, `GET ${TAG_QUERY}`]);
    assert.deepEqual(p.writes[0].body, { tags: [{ name: '新标签' }] });
    assert.deepEqual(p.writes[0].headers, [['Content-Type', 'application/json']]);
    assert.deepEqual(names(p), ['测试标签1', '新标签']);
    assert.equal(item(r, '新标签').outcome, 'VERIFIED_SUCCESS');
    assert.match(item(r, '新标签').detail, /Checked unchanged: kept/);
    assert.equal(r.json().transport.identity.verdict, 'MATCH');
    assert.deepEqual(r.json().restore, []);
    assert.match(r.json().notes.join(), /restore is empty on purpose \(restorable: false\)/);
    assert.ok(balanced(r));
});

test('create, several names: one request with the names in the order given; a name that already exists is not sent; run twice, the second run changes nothing', async () => {
    const p = crmFake({ tags: [tag(1)] });
    const r = await doCreate(['--name', '甲', '--name', '测试标签1', '--name', '乙', '--execute'], p);
    assert.equal(r.code, 0, r.err);
    assert.equal(postCount(p), 1);
    assert.deepEqual(p.writes[0].body.tags, [{ name: '甲' }, { name: '乙' }]);
    assert.deepEqual([item(r, '甲').outcome, item(r, '测试标签1').outcome, item(r, '乙').outcome], ['VERIFIED_SUCCESS', 'NO_CHANGE_NEEDED', 'VERIFIED_SUCCESS']);
    assert.equal(item(r, '测试标签1').detail, 'already at the requested value');
    const again = await doCreate(['--name', '甲', '--name', '乙', '--execute'], p);
    assert.equal(again.code, 0, again.err);
    assert.equal(postCount(p), 1, 'the second run wrote nothing');
    assert.deepEqual([item(again, '甲').outcome, item(again, '乙').outcome], ['NO_CHANGE_NEEDED', 'NO_CHANGE_NEEDED']);
    assert.ok(balanced(r) && balanced(again));
});

test('create, names that are also property names of an object are ordinary names', async () => {
    const p = crmFake({ tags: [tag(1, { name: 'valueOf' })] });
    const r = await doCreate(['--name', '__proto__', '--name', 'valueOf', '--name', 'toString', '--execute'], p);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(p.writes[0].body.tags, [{ name: '__proto__' }, { name: 'toString' }]);
    assert.deepEqual(['__proto__', 'valueOf', 'toString'].map((n) => item(r, n).outcome), ['VERIFIED_SUCCESS', 'NO_CHANGE_NEEDED', 'VERIFIED_SUCCESS']);
    assert.ok(balanced(r));
});

test('create, the page\'s limit of 200 tags: a create that would pass it is blocked for every new name, one that fits is sent', async () => {
    const many = Array.from({ length: 199 }, (_, i) => tag(i + 1));
    const over = crmFake({ tags: many });
    const r = await doCreate(['--name', '甲', '--name', '乙', '--execute'], over);
    for (const n of ['甲', '乙']) {
        assert.equal(item(r, n).outcome, 'FAILED');
        assert.equal(item(r, n).notSent, true);
        assert.match(item(r, n).detail, /more than 200 tags/);
    }
    assert.equal(postCount(over), 0);
    const fits = crmFake({ tags: many });
    const ok = await doCreate(['--name', '甲', '--execute'], fits);
    assert.equal(item(ok, '甲').outcome, 'VERIFIED_SUCCESS');
    assert.equal(fits.tags.length, 200);
    for (const x of [r, ok]) assert.ok(balanced(x));
});

test('create, an incomplete tag list cannot show that a name is unused: nothing is sent for it; a name that is in the rows needs no change', async () => {
    const p = crmFake({ tags: [tag(1)], hasMore: true });
    const r = await doCreate(['--name', '甲', '--name', '测试标签1', '--execute'], p);
    assert.equal(item(r, '甲').outcome, 'FAILED');
    assert.equal(item(r, '甲').notSent, true);
    assert.match(item(r, '甲').detail, /the tag list is not complete \(1 of 1 rows, has_more true\)/);
    assert.equal(item(r, '测试标签1').outcome, 'NO_CHANGE_NEEDED');
    assert.equal(postCount(p), 0);
    assert.ok(balanced(r));
});

test('create, the read-back: a save that changed a tag it was not about is CHANGED_WITH_SIDE_EFFECT; an accepted save that shows nothing is ACCEPTED_UNVERIFIED; a malformed tag_ids leaves the read-back to decide', async () => {
    const side = crmFake({ tags: [tag(1), tag(2)], tagSideEffect: (sent, p) => { p.tags[0].name = '被改了'; } });
    const r = await doCreate(['--name', '甲', '--execute'], side);
    assert.equal(item(r, '甲').outcome, 'CHANGED_WITH_SIDE_EFFECT');
    assert.match(item(r, '甲').detail, /kept: 2 -> 1/);
    assert.equal(r.code, 1);
    const ignored = await doCreate(['--name', '甲', '--execute'], crmFake({ tags: [tag(1)], write: 'ignored' }));
    assert.equal(item(ignored, '甲').outcome, 'ACCEPTED_UNVERIFIED');
    const bad = await doCreate(['--name', '甲', '--execute'], crmFake({ tags: [tag(1)], badTagIds: true }));
    assert.equal(item(bad, '甲').outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(item(bad, '甲').detail, /"tag_ids" is an object, not a list/);
    for (const x of [r, ignored, bad]) assert.ok(balanced(x));
});

test('create, refusal / lost answer / empty 200 / st / strange part / wall / login / cannot-start end as the framework says', async () => {
    const args = ['--name', '甲', '--execute'];
    const refuse = await doCreate(args, crmFake({ write: 'refuse' }));
    assert.equal(item(refuse, '甲').outcome, 'FAILED');
    assert.match(item(refuse, '甲').detail, /操作失败 <digits>/);
    assert.doesNotMatch(refuse.out + refuse.err, new RegExp(SHOP));
    const lost = await doCreate(args, crmFake({ write: 'lost' }));
    assert.equal(item(lost, '甲').outcome, 'OBSERVED_DESIRED_STATE');
    const empty = await doCreate(args, crmFake({ write: 'empty' }));
    assert.match(item(empty, '甲').detail, /the answer is not JSON \(HTTP 200, 0 bytes\)/);
    const st = await doCreate(args, crmFake({ write: 'st' }));
    assert.match(item(st, '甲').detail, /st is 2001, not 0/);
    const strange = await doCreate(args, crmFake({ write: 'strange' }));
    assert.match(item(strange, '甲').detail, /"error_list"/);
    const wall = await doCreate(args, crmFake({ write: 'wall' }));
    assert.equal(wall.code, 76);
    const login = await doCreate(args, crmFake({ write: 'login' }));
    assert.equal(login.code, 77);
    const unsent = await doCreate(args, crmFake({ write: 'unsent' }));
    assert.equal(item(unsent, '甲').notSent, true);
    assert.equal(unsent.json().platformWrites, 0);
    for (const r of [refuse, lost, empty, st, strange, wall, login, unsent]) assert.ok(balanced(r));
});

test('create, a tag list that changed shape stops the run before any write: SCHEMA_MISMATCH, nothing sent', async () => {
    const broken = [
        ['data missing', (a) => { delete a.data; }], ['has_more missing', (a) => { delete a.data.has_more; }], ['total missing', (a) => { delete a.data.total; }],
        ['tags an object', (a) => { a.data.tags = {}; }], ['row without id', (a) => { delete a.data.tags[0].id; }], ['row without name', (a) => { delete a.data.tags[0].name; }],
        ['id twice', (a) => { a.data.tags[1].id = a.data.tags[0].id; }],
    ];
    for (const [label, mutate] of broken) {
        const p = crmFake();
        p.override = brokenList(mutate);
        const r = await doCreate(['--name', '甲', '--execute'], p);
        assert.equal(r.code, 1, label);
        assert.match(r.err, /SCHEMA_MISMATCH/, label);
        assert.equal(postCount(p), 0, label);
        assert.ok(balanced(r), label);
    }
});

test('create, usage errors come before any transport is made', async () => {
    const bad = [
        [], ['--name'], ['--name', ''], ['--name', ' '], ['--name', ' 甲'], ['--name', '甲 '], ['--name', '一二三四五六七八九十一'], ['--name', 'a\nb'], ['--name', 'a\u0000b'],
        ['--name', '甲', '--name', '甲'], ['--name', '甲', '--from', '乙'], ['--name', '甲', '--agreement', '/x.json'], ['--name', '甲', '--transport', 'http'],
        ...[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map((n) => Array.from({ length: n }, (_, i) => ['--name', `名${i}`]).flat()).filter((argv) => argv.length > 20),
    ];
    for (const argv of bad) {
        const p = crmFake();
        const r = await doCreate(argv, p);
        assert.equal(r.code, 2, argv.join(' '));
        assert.equal(r.made, 0, argv.join(' '));
        assert.deepEqual(p.log, [], argv.join(' '));
    }
    // ten characters exactly is allowed (counted as characters, not bytes); ten names are allowed
    const ten = crmFake();
    const ok = await doCreate(['--name', '一二三四五六七八九十'], ten);
    assert.equal(ok.code, 0, ok.err);
    const tenNames = await doCreate(Array.from({ length: 10 }, (_, i) => ['--name', `名${i}`]).flat(), crmFake());
    assert.equal(tenNames.code, 0, tenNames.err);
});

test('--help states the platform function, that a new tag sits on no creator, and what is not verified; crm-tags says it is read only', () => {
    assert.match(create.help, /^dy buyin coop-crm-tag-create — .*\(WRITE: a preview unless --execute\)/);
    assert.match(create.help, /BatchSaveTag/);
    assert.match(create.help, /sits on no creator/);
    assert.match(create.help, /Not verified/);
    assert.match(crmTags.help, /^dy buyin crm-tags — .*\(read only\)/);
    assertWriteHelp(create.help, 'coop-crm-tag-create');
});

// ------------------------------------------------------------------------------------------------------------------ the harness itself

test('the harness can tell a command that forgets to close its transport: main() closes it afterwards (so a count of closes always equals the count made), and only `leaked` and balanced() see it', async () => {
    const tidy = { options: {}, help: 'tidy', async run(opts, ctx) { const t = await makeTransport(SITE, opts, ctx); try { return { result: { site: 'buyin', command: 'tidy' } }; } finally { t.close(); } } };
    const leaky = { options: {}, help: 'leaky', async run(opts, ctx) { await makeTransport(SITE, opts, ctx); return { result: { site: 'buyin', command: 'leaky' } }; } };
    const leakyThrows = { options: {}, help: 'leaky', async run(opts, ctx) { await makeTransport(SITE, opts, ctx); throw new Error('a command that fails after it opened its transport'); } };
    const ok = await run('tidy', tidy, [], crmFake());
    assert.deepEqual([ok.code, ok.made, ok.closed, ok.leaked, balanced(ok)], [0, 1, 1, 0, true]);
    for (const [name, mod] of [['leaky', leaky], ['leaky', leakyThrows]]) {
        const r = await run(name, mod, [], crmFake());
        assert.deepEqual([r.made, r.closed], [1, 1], 'main() closed it afterwards, so the counts alone agree');
        assert.equal(r.leaked, 1, 'but the command had not');
        assert.equal(balanced(r), false);
    }
    const none = await run('tidy', tidy, ['--help'], crmFake());
    assert.deepEqual([none.made, none.leaked, balanced(none)], [0, 0, true], '--help makes no transport');
});
