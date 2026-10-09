import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as tagDelete from '../src/commands/qianchuan/material-tag-delete.mjs';
import {
    AAVID, GFVERSION, OTHER_SHOP, PATHS, SHOP, assertSigned, freshState, goWith, lostConnection, materialPlatform, pageFactory, raw, runCommand, tagRow, writesOf,
} from './qianchuan-material-helpers.mjs';

// `qianchuan material-tag-delete` against a fake 千川 标签库 behind the real page transport, and its request FIDELITY check: what the command builds equals, literally,
// the request derived from the 标签管理 page's own code (index~19.38bc54e1.js @16616 / @18585, wrapper index~100.a8a2bbe6.js @38401):
// POST /ad/api/tool/v1/tag-library/delete-material-tags { tagIDs: [tagId, …], aavid }. The platform answers only in the shapes the page reads (status_code; `data` empty on
// success). Every id, name and number here is made up.

// One scratch directory for the whole file, removed when the file's tests are done (the --out file below lives in it).
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-tag-delete-'));
after(() => fs.rmSync(TMP, { recursive: true, force: true }));

const NAME = 'material-tag-delete';
const go = (argv, state, o) => goWith(assert, tagDelete, NAME, argv, state, o);
const item = (r, name) => r.json().items.find((it) => it.targetId === name);
const noSecrets = (r) => assert.doesNotMatch(r.out + r.err, new RegExp(`${AAVID}|${SHOP}|${OTHER_SHOP}`));
const T = (n) => tagRow(n).tagName;
const ID = (n) => tagRow(n).tagId;
const fresh = (over = {}) => freshState({ tags: [tagRow(1), tagRow(2), tagRow(3)], ...over });

test('the fixture tells its fields apart: a tag row\'s tagId, tagName and createTime are three different values, and the rows differ', () => {
    const values = Object.values(tagRow(1)).map((v) => JSON.stringify(v));
    assert.equal(new Set(values).size, values.length);
    assert.notEqual(tagRow(1).tagId, tagRow(2).tagId);
    assert.notEqual(tagRow(1).tagName, tagRow(2).tagName);
});

test('a preview reads the library and writes nothing: the tag and its tagId, and the request that would be sent — tagIDs is a LIST, the id as the platform sent it', async () => {
    const r = await go(['--name', T(1)], fresh());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, [`GET ${PATHS.tags}`]);
    assert.deepEqual(writesOf(r), []);
    const res = r.json();
    assert.equal(res.executed, false);
    assert.equal(res.overall, 'PREVIEW_ONLY');
    assert.equal(res.platformWrites, 0);
    assert.deepEqual([item(r, T(1)).currentValue, item(r, T(1)).desiredValue, item(r, T(1)).outcome], [ID(1), 'deleted', 'PREVIEW']);
    assert.equal(item(r, T(1)).detail, `will delete the tag "${T(1)}" (tagId ${ID(1)})`);
    assert.deepEqual(res.tags, [{ name: T(1), tagId: ID(1), found: true }]);
    assert.deepEqual(res.request, { method: 'POST', path: PATHS.tagDelete, query: { aavid: '<digits>', gfversion: GFVERSION }, body: { tagIDs: [ID(1)], aavid: '<digits>' } });
    assert.deepEqual(res.library, { total: 3, returned: 3, complete: true, pages: 1 });
    assert.match(res.note, /nothing was written; add --execute/);
    assert.match(res.undo, /^none:/);
    assert.doesNotMatch(r.err, /no identity check was requested/, 'a preview says nothing about identity');
    noSecrets(r);
});

test('THE REQUEST FIDELITY: one POST, JSON, { tagIDs: [ids in the order given], aavid } — the query carries the account too; an id that was a number stays a number', async () => {
    const r = await go(['--name', `${T(3)},${T(1)}`, '--execute'], fresh());
    assert.equal(r.code, 0, r.err);
    const [w, ...more] = writesOf(r);
    assert.equal(more.length, 0, 'ONE write request');
    assert.equal(w.method, 'POST');
    assert.equal(w.path, '/ad/api/tool/v1/tag-library/delete-material-tags');
    assert.deepEqual(w.query, { aavid: AAVID, gfversion: GFVERSION });
    assertSigned(assert, w);
    assert.equal(w.body, JSON.stringify({ tagIDs: [ID(3), ID(1)], aavid: AAVID }));
    assert.deepEqual(Object.keys(JSON.parse(w.body)), ['tagIDs', 'aavid']);
    const numeric = fresh({ tags: [tagRow(1, { tagId: 701 }), tagRow(2)] });
    const n = await go(['--name', T(1), '--execute'], numeric);
    assert.equal(n.code, 0, n.err);
    assert.equal(writesOf(n)[0].body, JSON.stringify({ tagIDs: [701], aavid: AAVID }), 'the id goes back exactly as the platform sent it');
    assert.equal(item(n, T(1)).currentValue, '701');
});

test('a real delete with the identity check first: identity, library, ONE write, the library read again — VERIFIED_SUCCESS, and there is no restore (the way back is a NEW tag)', async () => {
    const state = fresh();
    const r = await go(['--name', T(2), '--execute', '--expect-shop-id', SHOP, '--expect-aavid', AAVID], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, ['GET /ad/api/v1/account/user/info', `GET ${PATHS.tags}`, `POST ${PATHS.tagDelete}`, `GET ${PATHS.tags}`]);
    assert.deepEqual(r.factory.ledger.map((l) => l.purpose), ['identity-precheck', 'request', 'write', 'request']);
    assert.deepEqual(state.tags.map((x) => x.tagName), [T(1), T(3)]);
    const res = r.json();
    assert.equal(res.overall, 'VERIFIED');
    assert.equal(res.platformWrites, 1);
    assert.equal(item(r, T(2)).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r, T(2)).observedValue, null, 'the read-back shows the tag gone');
    assert.deepEqual(res.restore, []);
    assert.match(res.notes.join(' '), /restore is empty on purpose/);
    assert.equal(res.transport.identity.verdict, 'MATCH');
    assert.deepEqual(r.waits, [], 'the tag was gone at the first read-back: no wait');
    noSecrets(r);
});

test('another login: exit 79 and NOTHING else is sent; without --expect-* a real delete says so once and still goes out', async () => {
    const state = fresh({ shop: OTHER_SHOP });
    const r = await go(['--name', T(1), '--execute', '--expect-shop-id', SHOP], state);
    assert.equal(r.code, 79);
    assert.deepEqual(r.seen, ['GET /ad/api/v1/account/user/info']);
    assert.equal(state.tags.length, 3);
    const plain = await go(['--name', T(1), '--execute'], fresh());
    assert.equal(plain.code, 0, plain.err);
    assert.match(plain.err, /no identity check was requested for this write/);
});

test('several tags in one request, each judged on its own; one that is not in the library is not sent (FAILED, notSent, unlocated) and the rest go — PARTIAL', async () => {
    const state = fresh();
    const r = await go(['--name', `${T(1)},没有这个标签,${T(3)}`, '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(item(r, T(1)).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r, T(3)).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual([item(r, '没有这个标签').outcome, item(r, '没有这个标签').notSent, item(r, '没有这个标签').unlocated, item(r, '没有这个标签').blocked], ['FAILED', true, true, false]);
    assert.match(item(r, '没有这个标签').detail, /tag "没有这个标签" is not in the library \(3 tags read\); nothing is sent for it/);
    assert.equal(r.json().overall, 'PARTIAL');
    assert.equal(writesOf(r).length, 1);
    assert.deepEqual(JSON.parse(writesOf(r)[0].body).tagIDs, [ID(1), ID(3)], 'only the found tags, in the order given');
    assert.deepEqual(state.tags.map((x) => x.tagName), [T(2)]);
});

test('tag lookups are EXACT: a name that is a prefix or suffix of another is not that tag; the write names the tag whose name equals', async () => {
    const tags = [tagRow(1, { tagName: '测试标签10' }), tagRow(2, { tagName: '测试标签1' }), tagRow(3, { tagName: '试标签1' })];
    const r = await go(['--name', '测试标签1', '--execute'], freshState({ tags }));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(JSON.parse(writesOf(r)[0].body).tagIDs, [tags[1].tagId], 'the tag whose name equals, not the one that merely contains it');
    for (const wrong of ['测试标签', '标签1', '测试标签100', '测试标签1 ', ' 测试标签1']) {
        const miss = await go(['--name', wrong, '--execute'], freshState({ tags }));
        assert.equal(item(miss, wrong).outcome, 'FAILED', JSON.stringify(wrong));
        assert.equal(item(miss, wrong).notSent, true, JSON.stringify(wrong));
        assert.deepEqual(writesOf(miss), [], JSON.stringify(wrong));
    }
});

test('a name with a comma cannot be given, and this command does not guess: when the library holds a tag whose NAME is the comma-joined text of consecutive entries, those entries are blocked (nothing is sent for them, in a preview too) — deleting "a" and "b" when "a,b" was meant cannot be undone; the entries outside that run, and runs that are no tag\'s name, go on', async () => {
    const lib = () => freshState({ tags: [tagRow(1, { tagName: 'a' }), tagRow(2, { tagName: 'b' }), tagRow(3, { tagName: 'a,b' }), tagRow(4, { tagName: 'c' }), tagRow(5, { tagName: 'b,c,d' })] });
    const names = (state) => state.tags.map((x) => x.tagName);
    for (const execute of [[], ['--execute']]) {
        const state = lib();
        const r = await go(['--name', 'a,b', ...execute], state);
        for (const n of ['a', 'b']) {
            const it = item(r, n);
            assert.equal(it.blocked, true, `${n} ${execute.join('')}`);
            assert.match(it.detail, /the library also holds a tag NAMED "a,b" \(--name reads a comma as a separator, so this run cannot tell whether that one tag or the tags "a" and "b" were meant\); a delete cannot be undone/, `${n}: ${it.detail}`);
            assert.doesNotMatch(it.detail, /will delete the tag/, n);
        }
        assert.deepEqual(writesOf(r), [], `nothing is sent ${execute.join('')}`);
        assert.deepEqual(names(state), ['a', 'b', 'a,b', 'c', 'b,c,d']);
        if (execute.length) {
            assert.equal(r.code, 1);
            for (const n of ['a', 'b']) assert.deepEqual([item(r, n).outcome, item(r, n).notSent], ['FAILED', true]);
        } else {
            assert.equal(r.code, 0, r.err);
            assert.deepEqual([item(r, 'a').outcome, item(r, 'b').outcome], ['PREVIEW', 'PREVIEW']);
        }
    }
    // the entries outside the run go on: "c" is not part of "a,b" (only the run "c,a,b" contains it, and no tag is named that)
    const mixed = lib();
    const r = await go(['--name', 'c,a,b', '--execute'], mixed);
    assert.equal(item(r, 'c').outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual([item(r, 'a').outcome, item(r, 'b').outcome], ['FAILED', 'FAILED']);
    assert.deepEqual(JSON.parse(writesOf(r)[0].body).tagIDs, [ID(4)], 'only "c" is in the request');
    assert.deepEqual(names(mixed), ['a', 'b', 'a,b', 'b,c,d']);
    // a run of three: "b,c,d" is the name of a tag — b, c and d are all part of it (d is not in the library: it is not found, which is all it needs to say)
    const three = await go(['--name', 'b,c,d'], lib());
    for (const n of ['b', 'c']) assert.equal(item(three, n).blocked, true, n);
    assert.equal(item(three, 'd').blocked, false, 'not in the library: nothing to hold back');
    // one tag at a time is never ambiguous: "a" alone deletes the tag "a", whatever else is named with a comma
    const single = lib();
    const one = await go(['--name', 'a', '--execute'], single);
    assert.equal(one.code, 0, one.err);
    assert.deepEqual(names(single), ['b', 'a,b', 'c', 'b,c,d']);
    // a run that is no tag's name — "a,c" — is two tags, as the documentation says
    const two = lib();
    const ac = await go(['--name', 'a,c', '--execute'], two);
    assert.equal(ac.code, 0, ac.err);
    assert.deepEqual(names(two), ['b', 'a,b', 'b,c,d']);
    // no library tag carries a comma: nothing is held back, the list works as before
    const plain = fresh();
    const p = await go(['--name', `${T(1)},${T(2)}`, '--execute'], plain);
    assert.equal(p.code, 0, p.err);
    assert.deepEqual(plain.tags.map((x) => x.tagName), [T(3)]);
    // the helper on its own: index → the comma-named tag the run spells; nothing when no library tag has a comma, or the run is not a tag's name
    const rows = [{ tagName: 'a,b' }, { tagName: 'x' }];
    assert.deepEqual([...tagDelete.ambiguousEntries(['c', 'a', 'b'], { rows })].map(([i, v]) => [i, v.joined, v.run]), [[1, 'a,b', ['a', 'b']], [2, 'a,b', ['a', 'b']]]);
    assert.equal(tagDelete.ambiguousEntries(['a', 'b'], { rows: [{ tagName: 'a' }, { tagName: 'b' }] }).size, 0);
    assert.equal(tagDelete.ambiguousEntries(['b', 'a'], { rows }).size, 0, 'the order of the entries is the order of the name: "b,a" is not "a,b"');
    assert.equal(tagDelete.ambiguousEntries(['a,b'], { rows }).size, 0, 'a single entry never spells a comma-named tag (the option cannot carry one)');
});

test('an approved --tag-id that no longer holds: STATE_CONFLICT and nothing is sent; one that holds adds ONE library re-read before the write, for the whole batch', async () => {
    const drift = await go(['--name', T(1), '--tag-id', '999', '--execute'], fresh());
    assert.equal(drift.code, 1);
    assert.equal(item(drift, T(1)).outcome, 'STATE_CONFLICT');
    assert.match(item(drift, T(1)).detail, new RegExp(`approved baseline was 999, but this target currently reads ${ID(1)}`));
    assert.deepEqual(writesOf(drift), []);
    const preview = await go(['--name', T(1), '--tag-id', '999'], fresh());
    assert.equal(preview.code, 0, preview.err);
    assert.match(preview.err, /\[PREVIEW\] 1 target\(s\) would be refused/);
    const ok = await go(['--name', `${T(1)},${T(2)}`, '--tag-id', `${ID(1)},${ID(2)}`, '--execute'], fresh());
    assert.equal(ok.code, 0, ok.err);
    assert.deepEqual(ok.seen, [`GET ${PATHS.tags}`, `GET ${PATHS.tags}`, `POST ${PATHS.tagDelete}`, `GET ${PATHS.tags}`], 'library, ONE compare-and-set re-read for both, the write, the read-back');
    // a tag that was deleted and made again between the preview and the run has another id: refused
    const state = fresh();
    let reads = 0;
    state.tagBroken = () => {
        reads += 1;
        return reads < 2 ? undefined : { status_code: 0, message: 'success', data: { tags: [tagRow(1, { tagId: '1000000000000000999' })], total: '1' } };
    };
    const recreated = await go(['--name', T(1), '--tag-id', ID(1), '--execute'], state);
    assert.equal(item(recreated, T(1)).outcome, 'STATE_CONFLICT');
    assert.match(item(recreated, T(1)).detail, /state changed after approval/);
    assert.deepEqual(writesOf(recreated), []);
});

test('a library that could not be read to its end cannot say a tag is absent: blocked with the reason, nothing sent; a tag found in the part that was read is deleted, but its absence afterwards proves nothing', async () => {
    const many = Array.from({ length: 1005 }, (_, i) => tagRow(i + 1));
    const blocked = await go(['--name', '没有这个标签', '--execute'], freshState({ tags: many }));
    assert.equal(blocked.code, 1);
    assert.deepEqual([item(blocked, '没有这个标签').blocked, item(blocked, '没有这个标签').unlocated], [true, false]);
    assert.match(item(blocked, '没有这个标签').detail, /was not among the 1000 of 1005 tags read \(10 page\(s\)\); the library was not read to its end/);
    assert.deepEqual(writesOf(blocked), []);
    const found = await go(['--name', T(2), '--execute'], freshState({ tags: many }));
    assert.equal(found.code, 1);
    assert.equal(item(found, T(2)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(found, T(2)).detail, /re-read did not return this target/);
    assert.equal(writesOf(found).length, 1);
    assert.deepEqual(found.waits, [], 'a tag the cut read-back could not judge is not waited for');
    // the result says the read-back was cut, so that the generic "re-read did not return this target" is not read as a delete that did not happen
    assert.deepEqual(found.json().readBack, { complete: false, returned: 1000, total: 1004, pages: 10, notReturned: 1, cut: true });
    assert.match(found.json().readBackNote, /the read-back library was cut \(1000 of 1004 tags, 10 pages\) without reaching its end, so a tag missing from it is not proven gone/);
    assert.match(found.json().readBackNote, /qianchuan material-tags/);
    assert.match(found.err, /the read-back library was cut/);
});

test('the read-back of a delete says how far it read: a library read to its end shows the tag gone (cut: false); a preview has no read-back', async () => {
    const r = await go(['--name', T(2), '--execute'], fresh());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().readBack, { complete: true, returned: 2, total: 2, pages: 1, notReturned: 0, cut: false }, 'one read: no `reads` key');
    assert.deepEqual(r.waits, []);
    assert.equal(r.json().readBackNote, undefined);
    const preview = await go(['--name', T(2)], fresh());
    assert.equal(preview.json().readBack, undefined);
});

test('a library whose pages repeat rows (an order that is not stable) was not read to its end whatever its total says: a tag missing from it is not proven gone — ACCEPTED_UNVERIFIED, never VERIFIED_SUCCESS from absence alone', async () => {
    const tags = Array.from({ length: 150 }, (_, i) => tagRow(i + 1));
    const state = freshState({ tags, write: 'ignored' });
    // after the write page 2 answers rows 2..51 (repeats of page 1), the total still says 150: 150 rows are read in all, and the target (row 150) is in none of them
    state.tagBroken = (url) => (state.writes.length > 0 && Number(url.searchParams.get('page')) === 2
        ? { status_code: 0, message: 'success', data: { tags: tags.slice(1, 51), total: '150' } } : undefined);
    const r = await go(['--name', T(150), '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(item(r, T(150)).outcome, 'ACCEPTED_UNVERIFIED', 'the delete was ignored and the read-back lists other tags twice: not gone');
    assert.match(item(r, T(150)).detail, /re-read did not return this target/);
    assert.equal(state.tags.length, 150, 'the fake platform ignored the delete');
    assert.deepEqual(r.json().readBack, { complete: false, returned: 150, total: 150, pages: 2, repeatedRows: 50, notReturned: 1, cut: true });
    assert.match(r.json().readBackNote, /the read-back library repeated 50 row\(s\)/);
    assert.equal(writesOf(r).length, 1);
    assert.deepEqual(r.waits, [], 'the target is in none of the rows read, so the read-back could not judge it: nothing to wait for (and the write was ignored)');
    // the same before the write: a tag the pages did not show is not "not in the library" when the pages repeated rows
    const before = freshState({ tags });
    before.tagBroken = (url) => (Number(url.searchParams.get('page')) === 2 ? { status_code: 0, message: 'success', data: { tags: tags.slice(1, 51), total: '150' } } : undefined);
    const absent = await go(['--name', T(150)], before);
    assert.equal(item(absent, T(150)).unlocated, false, 'not proven absent');
    assert.equal(item(absent, T(150)).blocked, true);
    assert.match(item(absent, T(150)).detail, /the library repeated 50 row\(s\) \(its pages shifted while they were read\)/);
    // a tag that is found is found: repeats elsewhere do not stop the run
    const found = await go(['--name', T(1)], before);
    assert.equal(item(found, T(1)).blocked, false);
    assert.equal(item(found, T(1)).outcome, 'PREVIEW');
    // an honest library (no repeats) still proves a tag gone
    const honest = await go(['--name', T(150), '--execute'], freshState({ tags }));
    assert.equal(item(honest, T(150)).outcome, 'VERIFIED_SUCCESS');
});

test('the platform refuses: FAILED with its own words (an account id it repeats is masked), the read-back confirms nothing moved, ONE write, exit 1', async () => {
    const state = fresh({ write: 'refuse' });
    const r = await go(['--name', T(1), '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(item(r, T(1)).outcome, 'FAILED');
    assert.match(item(r, T(1)).detail, /the platform refused this write and said why: status_code 40001 — 操作失败 <digits>/);
    assert.match(item(r, T(1)).detail, /A later read confirms the value did not change/);
    assert.equal(writesOf(r).length, 1, 'never retried');
    assert.equal(state.tags.length, 3);
    assert.deepEqual(r.waits, [], 'a refused write is not waited for: the fake applied nothing, the tag is still there at the read-back, and the run reads back once');
    assert.deepEqual(r.seen, [`GET ${PATHS.tags}`, `POST ${PATHS.tagDelete}`, `GET ${PATHS.tags}`], 'the library, the write, ONE read-back');
    noSecrets(r);
});

test('the answer is lost after the platform applied the delete: INDETERMINATE → read back → OBSERVED_DESIRED_STATE, never a success, never re-sent; an empty 200 the same', async () => {
    for (const write of ['lost', 'empty']) {
        const state = fresh({ write });
        const r = await go(['--name', T(1), '--execute'], state);
        assert.deepEqual(state.tags.map((x) => x.tagName), [T(2), T(3)], `${write}: the fake platform did apply it`);
        assert.equal(r.code, 1, write);
        assert.equal(item(r, T(1)).outcome, 'OBSERVED_DESIRED_STATE', write);
        assert.match(r.err, /OUTCOME_UNKNOWN/, write);
        assert.equal(writesOf(r).length, 1, write);
        assert.equal(r.json().platformWrites, 1, write);
        assert.deepEqual(r.waits, [], `${write}: the delete shows at the first read-back`);
    }
});

test('the platform accepts and the library does not (yet) show it — the page itself waits 2 s before it refreshes: the library is read again after 2.5 s, 4 s and 6 s (reads only, ONE write); a delete shown late ends as if it had been shown at once, one never shown within the waits ends as it would after one read-back (ACCEPTED_UNVERIFIED after a clean answer)', async () => {
    const UNVERIFIED_TAIL = [`GET ${PATHS.tags}`, `POST ${PATHS.tagDelete}`, `GET ${PATHS.tags}`, `GET ${PATHS.tags}`, `GET ${PATHS.tags}`, `GET ${PATHS.tags}`];
    // accepted and never applied: every wait is used, and the verdict is the one it always was
    const ignored = await go(['--name', T(1), '--execute'], fresh({ write: 'ignored' }));
    assert.equal(ignored.code, 1);
    assert.equal(item(ignored, T(1)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(ignored, T(1)).detail, /a later read still shows the previous value/);
    assert.deepEqual(ignored.waits, [2500, 4000, 6000]);
    assert.deepEqual(ignored.seen, UNVERIFIED_TAIL, 'the library, the write once, then four read-backs: one more read than there are waits');
    assert.deepEqual(ignored.json().readBack, { complete: true, returned: 3, total: 3, pages: 1, notReturned: 0, cut: false, reads: 4 }, 'the result speaks for the last read and says how many it took');
    assert.equal(writesOf(ignored).length, 1, 'never a second delete, however long the wait');
    assert.equal(ignored.json().platformWrites, 1);
    // the list shows the delete from the second read after it: ONE wait, and the verdict is what it would have been at once
    const lag = await go(['--name', T(1), '--execute'], fresh({ write: 'lag' }));
    assert.equal(lag.code, 0, lag.err);
    assert.equal(item(lag, T(1)).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(lag, T(1)).observedValue, null, 'the read-back shows the tag gone');
    assert.equal(lag.json().overall, 'VERIFIED');
    assert.deepEqual(lag.waits, [2500], 'one wait of 2.5 s between the two read-backs');
    assert.deepEqual(lag.seen, [`GET ${PATHS.tags}`, `POST ${PATHS.tagDelete}`, `GET ${PATHS.tags}`, `GET ${PATHS.tags}`], 'nothing else was sent: one write, two read-backs');
    assert.deepEqual(lag.json().readBack, { complete: true, returned: 2, total: 2, pages: 1, notReturned: 0, cut: false, reads: 2 }, 'the last read, and how many it took');
    assert.equal(writesOf(lag).length, 1);
    // a list that lags for longer than the waits cover: four reads in all, every wait used, and the run ends as the lagging run always ended — unverified, ONE write
    const slowState = fresh({ write: 'slowlag' });
    const slow = await go(['--name', T(1), '--execute'], slowState);
    assert.equal(slow.code, 1);
    assert.equal(item(slow, T(1)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(slow, T(1)).detail, /a later read still shows the previous value/);
    assert.deepEqual(slow.waits, [2500, 4000, 6000]);
    assert.deepEqual(slow.seen, UNVERIFIED_TAIL);
    assert.equal(slow.json().readBack.reads, 4);
    assert.equal(writesOf(slow).length, 1, 'never a second delete, however long the wait');
    // the delete was only late, and ACCEPTED_UNVERIFIED said no more than that: the tenth read after the write (six more) shows the tag gone
    let later;
    for (let i = 0; i < 6; i += 1) later = await go(['--name', T(1)], slowState);
    assert.equal(item(later, T(1)).unlocated, true, 'the tenth read after the write: the tag is gone');
    assert.equal(slowState.writes.length, 1, 'and nothing was written by the reads that came after');
});

test('a tag that is still there after the last read is not confirmed gone, and the run ends as the answer says — ACCEPTED_UNVERIFIED after a clean answer, INDETERMINATE when the answer was lost or unusable or its data is not empty, FAILED after a refusal (the help and the header say so)', async () => {
    const asked = ['--name', T(1), '--execute'];
    // the tag is in the library at every read: all three waits are used, four reads, ONE write, and the verdict is the answer's
    const stays = (label, r, outcome) => {
        assert.equal(r.code, 1, label);
        assert.equal(item(r, T(1)).outcome, outcome, label);
        assert.equal(item(r, T(1)).observedValue, ID(1), `${label}: the read-back shows the tag under the id it had`);
        assert.deepEqual(r.waits, [2500, 4000, 6000], `${label}: the tag is still there at every read, so every wait is used`);
        assert.equal(r.json().readBack.reads, 4, label);
        assert.equal(r.json().platformWrites, 1, label);
        assert.equal(writesOf(r).length, 1, `${label}: ONE write`);
    };
    stays('a clean answer, nothing applied', await go(asked, fresh({ write: 'ignored' })), 'ACCEPTED_UNVERIFIED');
    stays('a data that is not empty, nothing applied', await go(asked, fresh({ write: 'partial' })), 'INDETERMINATE');
    // the fake applies nothing ('ignored'), and the answer to the delete is replaced: lost (the connection drops) or an empty 200
    const lostAnswer = fresh({ write: 'ignored', custom: ({ path: p }) => { if (p === PATHS.tagDelete) throw lostConnection(); return undefined; } });
    const lost = await go(asked, lostAnswer);
    assert.match(lost.err, /OUTCOME_UNKNOWN/);
    stays('the answer was lost, nothing applied', lost, 'INDETERMINATE');
    const emptyAnswer = fresh({ write: 'ignored', custom: ({ path: p }) => (p === PATHS.tagDelete ? raw({ sent: true, status: 200, text: '', contentType: 'application/json', headerNames: [] }) : undefined) });
    stays('an empty 200, nothing applied', await go(asked, emptyAnswer), 'INDETERMINATE');
    // a lost answer for a delete that the library shows only after the waits: INDETERMINATE (not ACCEPTED_UNVERIFIED), ONE write, and a later read shows the tag gone
    const slowState = fresh({ write: 'slowlag' });
    const inner = materialPlatform(slowState);
    const factory = pageFactory((req) => { const out = inner(req); if (req.url.pathname === PATHS.tagDelete) throw lostConnection(); return out; });
    const slow = await runCommand(asked, tagDelete, NAME, factory);
    assert.equal(factory.closed, factory.made);
    assert.equal(slow.code, 1);
    assert.equal(slow.json().items.find((x) => x.targetId === T(1)).outcome, 'INDETERMINATE');
    assert.deepEqual(slow.waits, [2500, 4000, 6000]);
    assert.equal(slow.json().readBack.reads, 4);
    assert.equal(writesOf({ factory }).length, 1);
    let later;
    for (let i = 0; i < 6; i += 1) later = await go(['--name', T(1)], slowState);
    assert.equal(item(later, T(1)).unlocated, true, 'the tenth read after the write: the tag is gone');
    assert.equal(slowState.writes.length, 1, 'and nothing was written by the reads that came after');
    // a refusal ends FAILED, and is not waited for
    const refused = await go(asked, fresh({ write: 'refuse' }));
    assert.equal(item(refused, T(1)).outcome, 'FAILED');
    assert.deepEqual(refused.waits, []);
    assert.equal(refused.json().readBack.reads, undefined);
});

test('a read-back that shows the delete at once, or a write the platform refused, is not waited for; a run that needed one read prints exactly what it always printed (no `reads`)', async () => {
    const plain = await go(['--name', T(2), '--execute'], fresh());
    assert.deepEqual(plain.waits, [], 'gone at once: no wait');
    assert.deepEqual(plain.seen, [`GET ${PATHS.tags}`, `POST ${PATHS.tagDelete}`, `GET ${PATHS.tags}`]);
    assert.deepEqual(plain.json().readBack, { complete: true, returned: 2, total: 2, pages: 1, notReturned: 0, cut: false });
    // a refused write is not waited for: the fake applied nothing, so the tag is still there at the read-back, and the run reads back once (the waits would be 12.5 s)
    const refused = await go(['--name', T(2), '--execute'], fresh({ write: 'refuse' }));
    assert.equal(item(refused, T(2)).outcome, 'FAILED');
    assert.deepEqual(refused.waits, []);
    assert.deepEqual(refused.seen, [`GET ${PATHS.tags}`, `POST ${PATHS.tagDelete}`, `GET ${PATHS.tags}`], 'the library, the write, one read-back');
    assert.deepEqual(refused.json().readBack, { complete: true, returned: 3, total: 3, pages: 1, notReturned: 0, cut: false });
    // a preview reads and waits for nothing
    const preview = await go(['--name', T(2)], fresh({ write: 'lag' }));
    assert.deepEqual(preview.waits, []);
    // the only difference between the run that waited and the run that did not is the count of reads
    const lag = await go(['--name', T(2), '--execute'], fresh({ write: 'lag' }));
    assert.deepEqual(Object.keys(lag.json()).sort(), Object.keys(plain.json()).sort(), 'the same keys of the result');
    assert.deepEqual(Object.keys(lag.json().readBack).filter((k) => !(k in plain.json().readBack)), ['reads']);
    assert.deepEqual(Object.keys(plain.json().readBack).filter((k) => !(k in lag.json().readBack)), []);
});

test('an answer that was LOST, for a delete the library shows late, is waited for too (the outcome was unknown, not refused): OBSERVED_DESIRED_STATE after one wait — never a success, never re-sent', async () => {
    const state = fresh({ write: 'lag' });
    const inner = materialPlatform(state);
    // the platform applied the delete (late, as write 'lag' says) and the connection dropped before the answer came
    const factory = pageFactory((req) => { const out = inner(req); if (req.url.pathname === PATHS.tagDelete) throw lostConnection(); return out; });
    const r = await runCommand(['--name', T(1), '--execute'], tagDelete, NAME, factory);
    assert.equal(factory.closed, factory.made);
    assert.equal(r.code, 1);
    assert.match(r.err, /OUTCOME_UNKNOWN/);
    const it = r.json().items.find((x) => x.targetId === T(1));
    assert.equal(it.outcome, 'OBSERVED_DESIRED_STATE');
    assert.deepEqual(r.waits, [2500]);
    assert.equal(r.json().readBack.reads, 2);
    assert.equal(writesOf({ factory }).length, 1);
    assert.deepEqual(state.tags.map((x) => x.tagName), [T(2), T(3)]);
});

test('a batch is waited for until its SLOWEST tag shows: one tag gone at once and one still there is one more read, and both are judged by the last', async () => {
    const state = fresh();
    let after = 0;
    // the write applies at once; the first read after it still lists the second tag (the list is late for that one only)
    state.tagBroken = () => {
        if (state.writes.length === 0) return undefined;
        after += 1;
        return after === 1 ? { status_code: 0, message: 'success', data: { tags: [tagRow(2), tagRow(3)], total: '2' } } : undefined;
    };
    const r = await go(['--name', `${T(1)},${T(2)}`, '--execute'], state);
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r, T(1)).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r, T(2)).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(r.waits, [2500]);
    assert.deepEqual(r.json().readBack, { complete: true, returned: 1, total: 1, pages: 1, notReturned: 0, cut: false, reads: 2 });
    assert.equal(writesOf(r).length, 1);
});

test('only "still there under the id it had" is waited for: a tag that reads ANOTHER id now is not the state from before, and ends the wait at once', async () => {
    const state = fresh();
    state.tagBroken = () => (state.writes.length === 0 ? undefined : { status_code: 0, message: 'success', data: { tags: [tagRow(1, { tagId: '1000000000000000999' }), tagRow(2), tagRow(3)], total: '3' } });
    const r = await go(['--name', T(1), '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(item(r, T(1)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.equal(item(r, T(1)).observedValue, '1000000000000000999', 'the read-back says what it saw');
    assert.deepEqual(r.waits, []);
    assert.equal(r.json().readBack.reads, undefined);
    assert.equal(writesOf(r).length, 1);
});

test('a tag the read-back could not judge is not waited for — a library that repeats rows or was cut without the tag in it cannot show the tag gone; one that DOES show the tag, still there, in a cut library is waited for', async () => {
    // not seen, library cut: the target has no entry in the read-back (see the test of readBack.cut above), so it is not waited for
    const many = Array.from({ length: 1005 }, (_, i) => tagRow(i + 1));
    const cutGone = await go(['--name', T(2), '--execute'], freshState({ tags: many }));
    assert.equal(item(cutGone, T(2)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(cutGone.waits, []);
    assert.equal(cutGone.json().readBack.cut, true);
    assert.equal(cutGone.json().readBack.reads, undefined);
    // seen in the part that was read, and still there (the delete was ignored): that is "still before" — every wait is used
    const cutThere = await go(['--name', T(2), '--execute'], freshState({ tags: many, write: 'ignored' }));
    assert.equal(item(cutThere, T(2)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(cutThere.waits, [2500, 4000, 6000]);
    assert.deepEqual(cutThere.json().readBack, { complete: false, returned: 1000, total: 1005, pages: 10, notReturned: 0, cut: false, reads: 4 });
});

test('a wall (76) and a login that is gone (77) in the write\'s answer: INDETERMINATE, no read-back, the run says the write was sent; a request the page could not start is FAILED, notSent', async () => {
    const wall = await go(['--name', T(1), '--execute'], fresh({ write: 'wall' }));
    assert.equal(wall.code, 76);
    assert.equal(item(wall, T(1)).outcome, 'INDETERMINATE');
    assert.equal(wall.json().stop.requestSent, true);
    assert.equal(wall.factory.sent.at(-1).path, PATHS.tagDelete, 'nothing was read after the wall');
    assert.deepEqual(wall.waits, []);
    const login = await go(['--name', T(1), '--execute'], fresh({ write: 'login' }));
    assert.equal(login.code, 77);
    assert.equal(item(login, T(1)).outcome, 'INDETERMINATE');
    assert.deepEqual(login.waits, []);
    const state = fresh({ custom: ({ path: p }) => (p === PATHS.tagDelete ? raw({ sent: false, error: 'could not create the request: refused by the page' }) : undefined) });
    const notSent = await go(['--name', T(1), '--execute'], state);
    assert.equal(notSent.code, 1);
    assert.equal(item(notSent, T(1)).outcome, 'FAILED');
    assert.equal(item(notSent, T(1)).notSent, true);
    assert.equal(notSent.json().platformWrites, 0);
    assert.equal(state.tags.length, 3);
});

test('an answer whose data is NOT empty (the page reads that as a failed delete, and nothing in it names a tag): every target is INDETERMINATE until the read-back shows it — gone: OBSERVED_DESIRED_STATE, still there: stays INDETERMINATE', async () => {
    const partial = await go(['--name', `${T(1)},${T(2)}`, '--execute'], fresh({ write: 'partial' }));
    assert.equal(partial.code, 1);
    assert.equal(item(partial, T(1)).outcome, 'INDETERMINATE', 'still there after a non-empty answer: the write may not have applied');
    assert.match(item(partial, T(1)).detail, /the write answer was structurally inconsistent, so it cannot be attributed per target: the answer's data is not empty/);
    assert.equal(item(partial, T(2)).outcome, 'OBSERVED_DESIRED_STATE');
    assert.equal(partial.json().overall, 'UNCERTAIN');
    assert.deepEqual(partial.waits, [2500, 4000, 6000], 'the first tag is still there after every read (the platform did not delete it): all the waits are used, and the verdicts are the same');
    const unnamed = await go(['--name', T(3), '--execute'], fresh({ write: 'unnamed' }));
    assert.equal(item(unnamed, T(3)).outcome, 'OBSERVED_DESIRED_STATE');
    assert.equal(unnamed.code, 1);
    assert.deepEqual(unnamed.waits, [], 'gone at the first read-back');
});

test('parseDeleteTagsAnswer: the page calls a delete a success when data is empty — nothing, {} or [] is an acknowledgement of the batch; anything else is not', () => {
    const parse = (envelope) => tagDelete.parseDeleteTagsAnswer({}, { expectedIds: ['t1'], idKind: 'tagName', endpointName: 'x', contract: undefined, knownNotices: [], envelope });
    for (const data of [undefined, null, {}, []]) {
        const p = parse({ status_code: 0, data });
        assert.deepEqual([p.trustworthy, p.anomalies], [true, []], JSON.stringify(data));
    }
    for (const data of [{ failed: [1] }, [1], 'x', 0, true]) {
        const p = parse({ status_code: 0, data });
        assert.equal(p.trustworthy, false, JSON.stringify(data));
        assert.match(p.anomalies.join(), /data is not empty/);
    }
});

test('a library that changed shape ends the run before any write — in a preview too: a row without a text tagName, a matched row without a tagId, an id above 2^53, the same name twice', async () => {
    const broken = [
        [{ tags: [{ tagId: '1', tagName: 5 }], total: '1' }, /tags row 0: "tagName" is missing or not text/],
        [{ tags: [{ tagId: '1' }], total: '1' }, /tags row 0: "tagName" is missing or not text/],
        [{ tags: [{ tagName: T(1) }], total: '1' }, /"tagId" is missing or is neither text nor a whole number/],
        [{ tags: [{ tagName: T(1), tagId: '' }], total: '1' }, /"tagId" is missing or is neither text nor a whole number/],
        [{ tags: [{ tagName: T(1), tagId: {} }], total: '1' }, /"tagId" is missing or is neither text nor a whole number/],
        [{ tags: [{ tagName: T(1), tagId: 1.5 }], total: '1' }, /"tagId" is missing or is neither text nor a whole number/],
        [{ tags: [tagRow(1), tagRow(2, { tagName: T(1) })], total: '2' }, /the library shows the tag ".*" 2 times/],
        [{ total: '0' }, /SCHEMA_MISMATCH/],
    ];
    for (const [data, message] of broken) {
        for (const execute of [[], ['--execute']]) {
            const state = fresh({ tagBroken: () => ({ status_code: 0, message: 'success', data }) });
            const r = await go(['--name', T(1), ...execute], state);
            assert.equal(r.code, 1, JSON.stringify(data));
            assert.match(r.err, message, JSON.stringify(data));
            assert.deepEqual(state.writes, [], JSON.stringify(data));
        }
    }
    const big = fresh({
        tagBroken: () => raw({ sent: true, status: 200, contentType: 'application/json', headerNames: [], text: `{"status_code":0,"message":"success","data":{"tags":[{"tagName":"${T(1)}","tagId":1000000000000000701}],"total":"1"}}` }),
    });
    const r = await go(['--name', T(1), '--execute'], big);
    assert.equal(r.code, 1);
    assert.match(r.err, /"tagId" is a number too large to be read exactly/);
    assert.deepEqual(big.writes, []);
});

test('usage errors come before anything is made or sent: no transport, no request — every one exits 2 (--aavid is checked first)', async () => {
    const cases = [
        [[], '--name is required'], [['--name', ''], '--name is required'], [['--name', 'a,,b'], 'an empty entry'], [['--name', ',a'], 'an empty entry'], [['--name', 'a,'], 'an empty entry'],
        [['--name', 'a,a'], '--name names the same entry twice'],
        [['--name', Array.from({ length: 51 }, (_, i) => `标签${i}`).join(',')], 'at most 50'],
        [['--name', 'a', '--tag-id', ''], '--tag-id is required'], [['--name', 'a,b', '--tag-id', '1'], 'names 1 ids for 2 names'], [['--name', 'a', '--tag-id', '1,2'], 'names 2 ids for 1 names'],
        [['--name', 'a', '--tag-id', 'x y'], 'is not a tag id'], [['--name', 'a', '--tag-id', '1,1'], 'names the same entry twice'],
        [['--name', 'a', '--out', '/nonexistent-dir-for-test/out.json'], 'the directory /nonexistent-dir-for-test does not exist'],
        [['--name', 'a', '--transport', 'http'], '--transport http is not available for this write command'],
        [['--name', 'a', '--aavid', 'abc'], '--aavid must be digits'], [['--aavid', 'abc'], '--aavid must be digits'],
    ];
    for (const [argv, message] of cases) {
        const state = fresh();
        const r = await go(argv, state, { expectMade: 0 });
        assert.equal(r.code, 2, argv.join(' '));
        assert.ok(r.err.includes(message), `${argv.join(' ')}: ${r.err.split('\n')[0]}`);
        assert.deepEqual(r.factory.sent, [], argv.join(' '));
        assert.deepEqual(state.writes, [], argv.join(' '));
    }
});

test('--out: the result is also written to the file; a directory or a path under a file is refused before anything is made', async () => {
    const dir = fs.mkdtempSync(path.join(TMP, 'out-'));
    const file = path.join(dir, 'result.json');
    const r = await go(['--name', T(1), '--execute', '--out', file], fresh());
    assert.equal(r.code, 0, r.err);
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).overall, 'VERIFIED');
    const notDir = await go(['--name', T(1), '--execute', '--out', path.join(file, 'x.json')], fresh(), { expectMade: 0 });
    assert.equal(notDir.code, 2);
});

test('--help says what the command is: the page\'s words, the request, that it cannot be undone, and where what has really been run is told', () => {
    assert.match(tagDelete.help, /^dy qianchuan material-tag-delete — .*\(WRITE: a preview unless --execute\)/);
    for (const text of [/delete-material-tags/, /THIS CANNOT BE UNDONE/, /已使用该标签的素材不会被删除，仅删除该标签/, /tagIDs: \[tagId/, /evidence grade B/, /source header and in\s+docs\/VALIDATION\.md/, /--transport http is refused/, /a name with a comma cannot be given/]) {
        assert.match(tagDelete.help, text);
    }
    assert.doesNotMatch(tagDelete.help, /STAGED/);
    // the transport block of a write names only what a write has
    assert.match(tagDelete.help, /--transport <t>\s+page \(the only one a write has\)/);
    assert.match(tagDelete.help, /http is refused for this command/);
    assert.doesNotMatch(tagDelete.help, /--session-file|--session-from|http — sent by this process/);
});

test('a read-back that fails after a wait ends the wait with its own error: the write was sent once, the failure is the run\'s (a wall is 76, nothing is read after it), and the result carries no read-back of the failed read', async () => {
    // the delete is ignored (the tag stays), so the first read-back waits; the second read comes back malformed
    const broken = fresh({ write: 'ignored' });
    let after = 0;
    broken.tagBroken = () => {
        if (broken.writes.length === 0) return undefined;
        after += 1;
        return after === 2 ? { status_code: 0, message: 'success', data: { total: '0' } } : undefined;
    };
    const r = await go(['--name', T(1), '--execute'], broken);
    assert.equal(r.code, 1);
    assert.equal(item(r, T(1)).outcome, 'ACCEPTED_UNVERIFIED', 'the outcome the send gave is kept');
    assert.match(item(r, T(1)).detail, /verification read failed: .*tags/);
    assert.deepEqual(r.waits, [2500], 'one wait, then the read that failed');
    assert.equal(r.json().readBack, undefined, 'the first read of the two was not the last, and the last one failed: the result claims no read-back');
    assert.equal(writesOf(r).length, 1);
    // a wall on the second read: 76, and nothing is read after it
    const walled = fresh({ write: 'ignored' });
    let n = 0;
    walled.tagBroken = () => {
        if (walled.writes.length === 0) return undefined;
        n += 1;
        return n === 2 ? raw({ sent: true, status: 429, text: '{}', headerNames: [] }) : undefined;
    };
    const w = await go(['--name', T(1), '--execute'], walled);
    assert.equal(w.code, 76);
    assert.equal(w.json().stop.kind, 'wall');
    assert.deepEqual(w.waits, [2500]);
    assert.deepEqual(w.seen, [`GET ${PATHS.tags}`, `POST ${PATHS.tagDelete}`, `GET ${PATHS.tags}`, `GET ${PATHS.tags}`], 'the library, the write, the read-back, the read-back that met the wall: no more');
    assert.equal(w.json().readBack, undefined);
});

test('stillThere: "still before" for a delete is a tag seen under the id it had — not one gone, not one under another id, not one the read could not judge', () => {
    const plan = { id: 'n', current: '701', desired: 'deleted' };
    assert.equal(tagDelete.stillThere(plan, { tagId: '701' }), true);
    assert.equal(tagDelete.stillThere(plan, { tagId: '702' }), false, 'another id: not the state from before');
    assert.equal(tagDelete.stillThere(plan, null), false, 'gone: that is the change');
    assert.equal(tagDelete.stillThere(plan, undefined), false, 'not judged (no entry in the read-back): not waited for');
    assert.equal(tagDelete.stillThere({ ...plan, current: null }, null), false, 'a tag that is gone is never still there, whatever the plan read before (the guard does not lean on the comparison)');
    assert.equal(tagDelete.stillThere({ ...plan, current: 'deleted' }, { tagId: 'deleted' }), true, 'an id that happens to spell the label is still a tag that is there');
});

test('the help and the header say what the read-back does now: it is repeated after 2.5 s, 4 s and 6 s while a tag is still there (reads only, the delete never repeated, a refusal not waited for, how many reads in readBack.reads) — not that an immediate read-back may show the tag', () => {
    const flat = tagDelete.help.replace(/\s+/g, ' ');
    assert.match(flat, /while any tag is still there under the id read before the write, the library is read again after 2\.5 s, 4 s and 6 s: reads only, the delete is never repeated, and a delete the platform refused is not waited for/);
    assert.match(flat, /When more than one read was needed the result says how many \(readBack\.reads\)/);
    assert.match(flat, /A tag that is still there after the last read may be gone a moment later: read qianchuan material-tags again before acting/);
    assert.doesNotMatch(flat, /immediate read-back/);
    // what a tag that is still there at the end is: said per answer, not as one verdict (see the test of that); the verdicts are the ones that test pins
    assert.match(flat, /still there = ACCEPTED_UNVERIFIED after a clean answer, INDETERMINATE when the answer was lost or unusable \(a non-empty data is one\), FAILED after a refusal/);
    assert.doesNotMatch(flat, /still there = ACCEPTED_UNVERIFIED\. /, 'not one verdict for every answer');
    assert.doesNotMatch(flat, /waiting does not|made better by waiting|would settle/, 'the help says what the command does, and predicts nothing about what another read would show');
    const source = fs.readFileSync(new URL('../src/commands/qianchuan/material-tag-delete.mjs', import.meta.url), 'utf8').replace(/\s*\n\/\/\s*/g, ' ');
    assert.match(source, /the library is read again after 2\.5 s, 4 s and 6 s \(read-back\.mjs, patientVerify\)/);
    assert.match(source, /READS ONLY: the delete is never repeated and nothing else is sent/);
    assert.match(source, /That library is not waited for either \(it cannot show the tag gone\); a tag that IS seen in it, still there, is waited for like any other/);
    assert.match(source, /A tag that is still there after the last read is not confirmed gone, and the run ends as it would after one read-back that showed it there: ACCEPTED_UNVERIFIED after a clean answer, INDETERMINATE when the answer was lost or unusable \(an empty body, or a `data` that is not empty\), FAILED after a refusal/);
    assert.doesNotMatch(source, /immediate read-back/);
    assert.doesNotMatch(source, /still there after the last read is ACCEPTED_UNVERIFIED/, 'not one verdict for every answer');
    assert.doesNotMatch(source, /= ACCEPTED_UNVERIFIED, the write did not show/, 'not one verdict for every answer');
    assert.doesNotMatch(source, /waiting does not|made better by waiting|would settle/, 'the header and the comments say what the command does, and predict nothing about what another read would show');
});

test('tag names that are prototype keys are just names: constructor, __proto__ and toString are looked up, sent and read back like any other', async () => {
    const names = ['constructor', '__proto__', 'toString'];
    const tags = names.map((tagName, i) => tagRow(i + 1, { tagName }));
    const state = freshState({ tags: [...tags, tagRow(9)] });
    const r = await go(['--name', names.join(','), '--execute'], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(JSON.parse(writesOf(r)[0].body).tagIDs, tags.map((x) => x.tagId));
    for (const name of names) assert.equal(item(r, name).outcome, 'VERIFIED_SUCCESS', name);
    assert.deepEqual(state.tags.map((x) => x.tagName), [T(9)]);
    const absent = await go(['--name', 'hasOwnProperty,valueOf'], freshState({ tags: [tagRow(1)] }));
    assert.deepEqual(absent.json().items.map((x) => [x.targetId, x.unlocated]), [['hasOwnProperty', true], ['valueOf', true]], 'an inherited property name is not a library tag');
});
