import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as favoriteSet from '../src/commands/buyin/peer-favorite-set.mjs';
import { SHOP, answered, assertWriteHelp, balanced, item, postCount, run } from './buyin-coop-harness.mjs';
import { COLLECT, LIST, favoritesFake, peer, rowOf, token } from './buyin-peer-favorites-fake.mjs';

// `buyin peer-favorite-set`: the shop card's 收藏店铺 / 取消收藏 (WRITE), through the REAL page transport over a stand-in debugging connection, against a fake that answers
// only the shapes the page's code reads (nothing of this family was ever captured). A write is sent once; the read-back is the whole 我的收藏 list again. Every token,
// name and number is made up.

const NAME = 'peer-favorite-set';
const JSON_HEADERS = [['Content-Type', 'application/json']];
const go = (argv, platform) => run(NAME, favoriteSet, argv, platform);
const has = (p, n) => p.favorites.some((s) => s.token === token(n));
const listReads = (p) => p.log.filter((l) => l === `GET ${LIST}`).length;
// favourites 1 and 2; peer 3 is a shop that is not a favourite yet
const fake = (over = {}) => favoritesFake({ favorites: [peer(1), peer(2)], catalog: [peer(3)], ...over });
const ADD = ['--sec-shop-id', token(3), '--to', 'favorited'];
const REMOVE = ['--sec-shop-id', token(1), '--to', 'unfavorited'];

test('peer-favorite-set, a preview: the whole list is read (every category, no lookup), the JSON body the page would send is printed, nothing is written', async () => {
    const p = fake();
    const r = await go(ADD, p);
    assert.equal(r.code, 0, r.err);
    assert.equal(postCount(p), 0);
    assert.deepEqual(p.log, [`GET ${LIST}`], 'one list read, no category lookup, no write');
    assert.equal(p.reads[0].query.main_cate, '');
    const out = r.json();
    assert.equal(out.executed, false);
    assert.equal(out.platformWrites, 0);
    assert.equal(item(r, token(3)).outcome, 'PREVIEW');
    assert.match(item(r, token(3)).detail, /the token is not in 我的收藏 \(the whole list was read\); it would be ADDED \(收藏店铺\)/);
    assert.deepEqual(out.request, { method: 'POST', path: COLLECT, body: { action: 1, sec_shop_id: token(3) } });
    assert.deepEqual(out.favorites, { pages: 1, rows: 2, complete: true, mainCate: 'all' });
    const rm = await go(REMOVE, fake());
    assert.deepEqual(rm.json().request.body, { action: 0, sec_shop_id: token(1) });
    assert.match(item(rm, token(1)).detail, /peer shop "测试同行店铺1" is in 我的收藏; it would be REMOVED \(取消收藏\)/);
    assert.ok(balanced(r) && balanced(rm));
});

test('peer-favorite-set, a real add: identity first, ONE JSON POST { action: 1, sec_shop_id } in that order, the whole list again — VERIFIED, with the way back', async () => {
    const p = fake();
    const r = await go([...ADD, '--execute', '--expect-shop-id', SHOP], p);
    assert.equal(r.code, 0, r.err);
    assert.equal(p.log[0], 'GET /index/getUser');
    assert.equal(postCount(p), 1);
    assert.equal(p.writes[0].raw, `{"action":1,"sec_shop_id":"${token(3)}"}`);
    assert.deepEqual(p.writes[0].headers, JSON_HEADERS);
    assert.ok(has(p, 3), 'the fake added it');
    assert.equal(item(r, token(3)).outcome, 'VERIFIED_SUCCESS');
    assert.equal(r.json().platformWrites, 1);
    assert.equal(r.json().transport.identity.verdict, 'MATCH');
    assert.deepEqual(r.json().restore, [{ targetId: token(3), to: 'unfavorited', from: 'favorited' }]);
    assert.equal(p.log.at(-1), `GET ${LIST}`, 'the last thing is the read-back');
    // the way back: the same command with the restore's state
    const back = await go(['--sec-shop-id', token(3), '--to', r.json().restore[0].to, '--from', 'favorited', '--execute'], p);
    assert.equal(back.code, 0, back.err);
    assert.equal(p.writes[1].raw, `{"action":0,"sec_shop_id":"${token(3)}"}`);
    assert.ok(!has(p, 3));
    assert.equal(item(back, token(3)).outcome, 'VERIFIED_SUCCESS');
    assert.ok(balanced(r) && balanced(back));
});

test('peer-favorite-set, a real remove: sent only for a token that is in the list, VERIFIED when a complete list no longer has it', async () => {
    const p = fake();
    const r = await go([...REMOVE, '--execute'], p);
    assert.equal(r.code, 0, r.err);
    assert.equal(p.writes[0].raw, `{"action":0,"sec_shop_id":"${token(1)}"}`);
    assert.ok(!has(p, 1));
    assert.equal(item(r, token(1)).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(r.json().restore, [{ targetId: token(1), to: 'favorited', from: 'unfavorited' }]);
    assert.ok(balanced(r));
});

test('peer-favorite-set: a token already in the list needs no add; a token NOT in the list is never removed and never "no change" — absence proves nothing when tokens may change', async () => {
    const p = fake();
    const same = await go(['--sec-shop-id', token(1), '--to', 'favorited', '--execute'], p);
    assert.equal(item(same, token(1)).outcome, 'NO_CHANGE_NEEDED');
    assert.equal(same.code, 0);
    const absent = await go(['--sec-shop-id', token(3), '--to', 'unfavorited', '--execute'], p);
    assert.equal(item(absent, token(3)).outcome, 'FAILED');
    assert.equal(item(absent, token(3)).notSent, true);
    assert.match(item(absent, token(3)).detail, /not in 我的收藏 .*another token in another answer \(not established\) — nothing would be sent/);
    const preview = await go(['--sec-shop-id', token(3), '--to', 'unfavorited'], p);
    assert.notEqual(item(preview, token(3)).outcome, 'NO_CHANGE_NEEDED');
    assert.equal(postCount(p), 0);
    assert.ok([same, absent, preview].every(balanced));
});

test('peer-favorite-set: a list cut short by --max-pages decides nothing — nothing is sent, and the read-back cannot verify', async () => {
    const big = favoritesFake({ favorites: Array.from({ length: 45 }, (_, i) => peer(i + 10)), catalog: [peer(3)] });
    const cut = await go([...ADD, '--max-pages', '2', '--execute'], big);
    assert.equal(item(cut, token(3)).outcome, 'FAILED');
    assert.equal(item(cut, token(3)).notSent, true);
    assert.match(item(cut, token(3)).detail, /我的收藏 was not read whole — the token was not found in the first 2 page\(s\) and the list goes on: raise --max-pages; nothing would be sent/);
    assert.equal(postCount(big), 0);
    // a list that repeats a row while it is read, or stops answering rows although it says there is more, is not whole either: nothing is sent, and the reason is said
    const pageOf = (q, rows, hasMore) => answered(q, { st: 0, code: 0, msg: '', log_id: 'l', data: { shop_list: rows.map((s) => rowOf(s)), total_count: 21, has_more: hasMore, log_id: 'l' } });
    const first = Array.from({ length: 20 }, (_, i) => peer(i + 10));
    for (const [label, second, hasMore, why] of [
        ['a repeated row', [peer(40), peer(15)], false, /我的收藏 was not read whole — the list repeated rows while it was read \(1 repeated\)/],
        ['an empty page that says there is more', [], true, /我的收藏 was not read whole — the list stopped answering rows although the platform said there is more/],
    ]) {
        const odd = favoritesFake({ favorites: first, catalog: [peer(3)] });
        odd.override = (payload, url) => (url.pathname === LIST ? pageOf(payload, url.searchParams.get('page_no') === '1' ? first : second, url.searchParams.get('page_no') === '1' ? true : hasMore) : undefined);
        const r = await go([...ADD, '--execute'], odd);
        assert.equal(item(r, token(3)).outcome, 'FAILED', label);
        assert.equal(item(r, token(3)).notSent, true, label);
        assert.match(item(r, token(3)).detail, why, label);
        assert.equal(postCount(odd), 0, label);
        assert.ok(balanced(r), label);
    }
    // the whole list (three pages, the later ones with the first answer's log_id) finds a token on page 3
    const deep = favoritesFake({ favorites: Array.from({ length: 45 }, (_, i) => peer(i + 10)) });
    const found = await go(['--sec-shop-id', token(54), '--to', 'favorited'], deep);
    assert.equal(item(found, token(54)).outcome, 'NO_CHANGE_NEEDED');
    assert.deepEqual(deep.reads.map((x) => [x.query.page_no, x.query.log_id]), [['1', ''], ['2', 'log-list-1'], ['3', 'log-list-1']]);
    // an add whose read-back is cut short: acknowledged, not verified (the fake grows past page 1 only after the write)
    const grow = favoritesFake({ favorites: Array.from({ length: 20 }, (_, i) => peer(i + 10)), catalog: [peer(3)] });
    const unverified = await go([...ADD, '--max-pages', '1', '--execute'], grow);
    assert.equal(postCount(grow), 1);
    assert.equal(item(unverified, token(3)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.ok(has(grow, 3), 'it really went');
    assert.match(unverified.json().notes.join(' '), /the read-back did not settle the shop: 我的收藏 was not read whole — .*raise --max-pages; it neither shows the token nor rules it out/);
    assert.ok([cut, found, unverified].every(balanced));
});

test('peer-favorite-set: a REMOVE whose read-back is cut short is not verified — the token missing from part of the list proves nothing', async () => {
    // 25 favourites, the token on page 1: the plan-time read finds it on its one page, the remove goes out, and the read-back (one page of the 24 left) is not whole
    const p = favoritesFake({ favorites: Array.from({ length: 25 }, (_, i) => peer(i + 1)) });
    const r = await go(['--sec-shop-id', token(1), '--to', 'unfavorited', '--max-pages', '1', '--execute'], p);
    assert.equal(postCount(p), 1);
    assert.equal(p.writes[0].raw, `{"action":0,"sec_shop_id":"${token(1)}"}`);
    assert.ok(!has(p, 1), 'it really went');
    assert.equal(item(r, token(1)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.equal(r.code, 1);
    assert.match(r.json().notes.join(' '), /the read-back did not settle the shop: 我的收藏 was not read whole — the token was not found in the first 1 page\(s\) and the list goes on/);
    assert.match(r.json().notes.join(' '), /Look for the shop by name in "buyin peer-favorites" before sending anything again/);
    assert.ok(balanced(r));
});

test('peer-favorite-set: a REMOVE is verified only when the shop\'s NAME is gone too — a token that is gone does not show the shop is gone when tokens may change', async () => {
    // the platform gives every shop a new token after the write and ignores the remove (st 0, data {}): the token is gone, the shop is not
    const ignored = fake({ rotate: 'after-write', write: 'ignored' });
    const r = await go([...REMOVE, '--execute'], ignored);
    assert.equal(postCount(ignored), 1);
    assert.ok(ignored.favorites.some((s) => s.name === '测试同行店铺1'), 'the shop is still a favourite');
    assert.equal(item(r, token(1)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.equal(r.code, 1);
    const notes = r.json().notes.join(' ');
    assert.match(notes, /the token is gone from 我的收藏 \(every category: 1 page\(s\), 2 row\(s\)\), but 1 row\(s\) named "测试同行店铺1" are in it under another token: the shop may still be a favourite under a token the platform gave it since \(not established\), or another shop has that name/);
    assert.match(notes, /Look for the shop by name in "buyin peer-favorites"/);
    assert.deepEqual(r.json().restore, [{ targetId: token(1), to: 'favorited', from: 'unfavorited' }], 'a write that may have applied keeps its way back');
    // the same new tokens after a remove that went through: no row of the name is left — VERIFIED
    const done = fake({ rotate: 'after-write' });
    const ok = await go([...REMOVE, '--execute'], done);
    assert.equal(item(ok, token(1)).outcome, 'VERIFIED_SUCCESS');
    assert.doesNotMatch((ok.json().notes ?? []).join(' '), /did not settle/);
    // another favourite of the same name keeps the remove unverified (it may be this shop under another token): never claimed gone
    const twin = favoritesFake({ favorites: [peer(1), peer(2, { name: '测试同行店铺1' })] });
    const t = await go([...REMOVE, '--execute'], twin);
    assert.equal(postCount(twin), 1);
    assert.ok(!has(twin, 1));
    assert.equal(item(t, token(1)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(t.json().notes.join(' '), /1 row\(s\) named "测试同行店铺1" are in it under another token/);
    // a row without a name gives nothing to look for: the remove cannot be verified that way at all
    const nameless = favoritesFake({ favorites: [peer(1, { name: undefined }), peer(2)] });
    const n = await go([...REMOVE, '--execute'], nameless);
    assert.equal(postCount(nameless), 1);
    assert.ok(!has(nameless, 1));
    assert.equal(item(n, token(1)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(n.json().notes.join(' '), /the shop's row as read before the write has no name to look for, so the shop under another token cannot be ruled out/);
    assert.ok([r, ok, t, n].every(balanced));
});

test('peer-favorite-set: without --max-pages a read takes the 50 pages of the page\'s limit of 1000 favourites, and no more', async () => {
    // 1000 favourites (the page's limit), the token on page 50: found — nothing to add
    const full = favoritesFake({ favorites: Array.from({ length: 1000 }, (_, i) => peer(i + 10)) });
    const last = await go(['--sec-shop-id', token(1009), '--to', 'favorited', '--execute'], full);
    assert.equal(item(last, token(1009)).outcome, 'NO_CHANGE_NEEDED');
    assert.equal(full.reads.length, 50);
    assert.equal(postCount(full), 0);
    // a list longer than that is not read past page 50: not whole, nothing is sent
    const over = favoritesFake({ favorites: Array.from({ length: 1200 }, (_, i) => peer(i + 10)), catalog: [peer(3)] });
    const cut = await go([...ADD, '--execute'], over);
    assert.equal(over.reads.length, 50);
    assert.equal(item(cut, token(3)).outcome, 'FAILED');
    assert.equal(item(cut, token(3)).notSent, true);
    assert.match(item(cut, token(3)).detail, /not found in the first 50 page\(s\) and the list goes on: raise --max-pages/);
    assert.equal(postCount(over), 0);
    assert.ok(balanced(last) && balanced(cut));
});

test('peer-favorite-set: full bookmarks (data.has_limit) are the platform refusing the add — FAILED in the page\'s words, sent once, nothing changed', async () => {
    const p = fake({ limit: true });
    const r = await go([...ADD, '--execute'], p);
    assert.equal(r.code, 1);
    assert.equal(postCount(p), 1);
    assert.equal(item(r, token(3)).outcome, 'FAILED');
    assert.match(item(r, token(3)).detail, /收藏数量已达上限 — the platform says the bookmarks are full/);
    assert.ok(!has(p, 3));
    assert.deepEqual(r.json().restore, []);
    assert.ok(balanced(r));
});

test('peer-favorite-set: when every answer gives a shop another token, an add is ACCEPTED_UNVERIFIED with a note to look by name, and a remove is never sent', async () => {
    const p = fake({ rotate: true });
    const add = await go([...ADD, '--execute'], p);
    assert.equal(postCount(p), 1);
    assert.equal(item(add, token(3)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(add.json().notes.join(' '), /Look for the shop by name in "buyin peer-favorites"/);
    assert.equal(add.code, 1);
    const q = fake({ rotate: true });
    const rm = await go([...REMOVE, '--execute'], q);
    assert.equal(postCount(q), 0);
    assert.equal(item(rm, token(1)).notSent, true);
    assert.ok(balanced(add) && balanced(rm));
});

test('peer-favorite-set: the approved state guards the write — also between the two reads', async () => {
    const p = fake();
    const drift = await go([...REMOVE, '--from', 'unfavorited', '--execute'], p);
    assert.equal(item(drift, token(1)).outcome, 'STATE_CONFLICT');
    assert.match(item(drift, token(1)).detail, /the approved baseline was unfavorited, but this target currently reads favorited/);
    const late = fake();
    late.onList = (n, q) => { if (n === 2) q.favorites = q.favorites.filter((s) => s.token !== token(1)); };
    const conflict = await go([...REMOVE, '--from', 'favorited', '--execute'], late);
    assert.equal(item(conflict, token(1)).outcome, 'STATE_CONFLICT');
    assert.equal(postCount(p) + postCount(late), 0);
    const ok = await go([...REMOVE, '--from', 'favorited', '--execute'], fake());
    assert.equal(item(ok, token(1)).outcome, 'VERIFIED_SUCCESS');
    assert.ok([drift, conflict, ok].every(balanced));
});

test('peer-favorite-set, the platform\'s answers: refusal / lost / empty 200 / st / strange part / wall / login / cannot-start end as the framework says — one write, never retried', async () => {
    const args = [...ADD, '--execute'];
    const refuse = await go(args, fake({ write: 'refuse' }));
    assert.equal(item(refuse, token(3)).outcome, 'FAILED');
    assert.match(item(refuse, token(3)).detail, /操作失败 <digits>/);
    assert.doesNotMatch(refuse.out + refuse.err, new RegExp(SHOP));
    const lost = await go(args, fake({ write: 'lost' }));
    assert.equal(item(lost, token(3)).outcome, 'OBSERVED_DESIRED_STATE');
    const empty = await go(args, fake({ write: 'empty' }));
    assert.match(item(empty, token(3)).detail, /the answer is not JSON \(HTTP 200, 0 bytes\)/);
    const st = await go(args, fake({ write: 'st' }));
    assert.match(item(st, token(3)).detail, /st is 2001, not 0/);
    const strange = await go(args, fake({ write: 'strange' }));
    assert.match(item(strange, token(3)).detail, /"error_list"/);
    const wall = await go(args, fake({ write: 'wall' }));
    assert.equal(wall.code, 76);
    assert.equal(item(wall, token(3)).outcome, 'INDETERMINATE');
    const login = await go(args, fake({ write: 'login' }));
    assert.equal(login.code, 77);
    const unsent = await go(args, fake({ write: 'unsent' }));
    assert.equal(item(unsent, token(3)).notSent, true);
    assert.equal(unsent.json().platformWrites, 0);
    for (const x of [refuse, lost, empty, st, strange, wall, login]) assert.equal(postCount(x.platform), 1, 'sent once, never retried');
    for (const x of [refuse, lost, empty, st, strange, wall, login, unsent]) assert.ok(balanced(x));
});

test('peer-favorite-set: an answer whose data or has_limit is of another kind is not trusted — the read-back decides', async () => {
    for (const data of [{ has_limit: 'yes' }, [1], 'ok']) {
        const p = fake();
        p.override = (payload, url, q) => {
            if (url.pathname !== COLLECT || payload.method !== 'POST') return undefined;
            q.writes.push({ path: url.pathname, raw: payload.body });
            q.favorites.push(peer(3));
            return answered(payload, { st: 0, code: 0, msg: '', data });
        };
        const r = await go([...ADD, '--execute'], p);
        assert.equal(item(r, token(3)).outcome, 'OBSERVED_DESIRED_STATE', JSON.stringify(data));
        assert.ok(balanced(r));
    }
    // has_limit false or absent is a plain success
    for (const data of [{ has_limit: false }, {}, null]) {
        const p = fake();
        p.override = (payload, url, q) => {
            if (url.pathname !== COLLECT || payload.method !== 'POST') return undefined;
            q.writes.push({ path: url.pathname, raw: payload.body });
            q.favorites.push(peer(3));
            return answered(payload, { st: 0, code: 0, msg: '', data });
        };
        const r = await go([...ADD, '--execute'], p);
        assert.equal(item(r, token(3)).outcome, 'VERIFIED_SUCCESS', JSON.stringify(data));
    }
});

test('peer-favorite-set: another login is exit 79 and nothing else is sent; an accepted write that changes nothing is ACCEPTED_UNVERIFIED', async () => {
    const p = fake({ shop: '9100000000000002' });
    const r = await go([...ADD, '--execute', '--expect-shop-id', SHOP], p);
    assert.equal(r.code, 79);
    assert.deepEqual(p.log, ['GET /index/getUser']);
    const ignored = await go([...ADD, '--execute'], fake({ write: 'ignored' }));
    assert.equal(item(ignored, token(3)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.equal(ignored.code, 1);
    const ignoredRemove = await go([...REMOVE, '--execute'], fake({ write: 'ignored' }));
    assert.equal(item(ignoredRemove, token(1)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.ok(balanced(r) && balanced(ignored) && balanced(ignoredRemove));
});

test('peer-favorite-set: a list of another shape stops the run before anything is sent', async () => {
    for (const mutate of [(a) => { delete a.data.has_more; }, (a) => { a.data.shop_list[0].sec_shop_id = 5; }, (a) => { a.data = []; }]) {
        const p = fake();
        p.override = (payload, url, q) => {
            if (url.pathname !== LIST) return undefined;
            const a = { st: 0, code: 0, msg: '', log_id: 'l', data: { shop_list: q.favorites.map((s) => rowOf(s)), total_count: q.favorites.length, has_more: false, log_id: 'l' } };
            mutate(a);
            return answered(payload, a);
        };
        const r = await go([...ADD, '--execute'], p);
        assert.equal(r.code, 1);
        assert.match(r.err, /SCHEMA_MISMATCH/);
        assert.equal(postCount(p), 0);
        assert.ok(balanced(r));
    }
});

test('peer-favorite-set: usage errors are refused before any transport — the token, the state words, the page budget, http and an agreement file', async () => {
    for (const argv of [
        ['--to', 'favorited'], ['--sec-shop-id', 'has space', '--to', 'favorited'], ['--sec-shop-id', 'x'.repeat(257), '--to', 'favorited'], ['--sec-shop-id', token(1)],
        ['--sec-shop-id', token(1), '--to', 'on'], ['--sec-shop-id', token(1), '--to', 'favorited', '--from', 'yes'], ['--sec-shop-id', token(1), '--to', 'favorited', '--max-pages', '0'],
        ['--sec-shop-id', token(1), '--to', 'favorited', '--max-pages', '101'], ['--sec-shop-id', token(1), '--to', 'favorited', '--transport', 'http'],
        ['--sec-shop-id', token(1), '--to', 'favorited', '--agreement', 'a.json'], ['--sec-shop-id', token(1), '--to', 'favorited', '--execute=maybe'],
    ]) {
        const p = fake();
        const r = await go(argv, p);
        assert.equal(r.code, 2, argv.join(' '));
        assert.equal(r.made, 0, argv.join(' '));
        assert.deepEqual(p.log, [], argv.join(' '));
    }
});

test('peer-favorite-set: the help says what it changes, how the token is handled, the evidence and the status', () => {
    assertWriteHelp(favoriteSet.help, NAME);
    const h = favoriteSet.help.replace(/\s+/g, ' ');
    assert.match(h, /^dy buyin peer-favorite-set — .* \(WRITE: a preview unless --execute\)/);
    assert.match(h, /1000 bookmarks/);
    assert.match(h, /same token in every answer is not established/);
    assert.match(h, /WHOLE 我的收藏 list/);
    assert.match(h, /restore; it names the same token, and whether a token stays valid is not established/);
});
