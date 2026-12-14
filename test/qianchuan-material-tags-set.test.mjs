import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { interruptRegistry, runInterruptHooks } from '../src/interrupt.mjs';
import * as materialDelete from '../src/commands/qianchuan/material-delete.mjs';
import * as materialRename from '../src/commands/qianchuan/material-rename.mjs';
import * as tagCreate from '../src/commands/qianchuan/material-tag-create.mjs';
import * as tagDelete from '../src/commands/qianchuan/material-tag-delete.mjs';
import * as tagsSet from '../src/commands/qianchuan/material-tags-set.mjs';
import { READ_BACK_WAITS_MS } from '../src/commands/qianchuan/read-back.mjs';
import {
    AAVID, GFVERSION, OTHER_SHOP, PATHS, SHOP, assertSigned, atlas, freshState, goWith, image, lostConnection, raw, tagRow, video, writesOf,
} from './qianchuan-material-helpers.mjs';

// `qianchuan material-tags-set` against a fake 千川 素材库 and 标签库 behind the real page transport, and its request FIDELITY check: what the command builds equals, literally,
// the request the 「添加标签」 弹窗 builds (tools index~105.4c093340.js @20107): update-video-info { video_update_list: [{ video_id, tags: [names], skip_empty_tags: false }] },
// update-image-info { images_update_list: [{ image_uri, tags, skip_empty_tags: false }] }, update-atlas-info { carousel_update_list: [{ material_id, file_name, tags,
// skip_empty_tags: false }] }. The platform answers only in the shapes the page reads (status_code). Every id, name and number here is made up.

// One scratch directory for the whole file, removed when the file's tests are done (the agreement files below live in it).
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-tags-set-'));
after(() => fs.rmSync(TMP, { recursive: true, force: true }));

const NAME = 'material-tags-set';
const go = (argv, state, o) => goWith(assert, tagsSet, NAME, argv, state, o);
const item = (r, id) => r.json().items.find((it) => it.targetId === id);
const noSecrets = (r) => assert.doesNotMatch(r.out + r.err, new RegExp(`${AAVID}|${SHOP}|${OTHER_SHOP}`));
const V = (n) => video(n).materialId;
const I = (n) => image(n).materialid;
const A = (n) => atlas(n).materialId;
const T = (n) => tagRow(n).tagName;
const LIB = [tagRow(1), tagRow(2), tagRow(3), tagRow(4), tagRow(5)];
/** videos: 1 carries one tag, 2 has no tags key, 3 has an empty list; images / atlases likewise. */
const fresh = (over = {}) => freshState({
    videos: [video(1, { tags: [T(1)] }), video(2), video(3, { tags: [] })],
    images: [image(1, { tags: [T(1), T(2)] }), image(2)],
    atlases: [atlas(1, { tags: [T(3)] }), atlas(2)],
    tags: LIB, ...over,
});
const tagsOfRow = (state, list, id, idField) => state[list].find((r) => String(r[idField]) === id).tags;
// The requests of a one-material video run that writes: the listing, the tag library (a tag is to be added), the write — then one listing per read of the read-back.
const VIDEO_LIST = `GET ${PATHS.list.video}`;
const TAG_LIBRARY = `GET ${PATHS.tags}`;
const VIDEO_WRITE = `POST ${PATHS.update.video}`;
/** What every OTHER command that reads back patiently waits (read-back.mjs READ_BACK_WAITS_MS), and this command's own, longer waits (TAGS_READ_BACK_WAITS_MS): written out on purpose. */
const READ_BACK_WAITS = [2500, 4000, 6000];
const WAITS = [2500, 4000, 6000, 10000, 15000, 20000, 30000, 30000];
/** The listing read N times (the read-back reads only the listing). */
const listings = (n) => Array.from({ length: n }, () => VIDEO_LIST);
/**
 * A platform that APPLIES the write (write 'ok') while its video list shows some materials as they were before it for a while: `rounds[k]` says how the (k+1)-th listing read
 * AFTER the write differs from the fake's own — a map of position in state.videos → the row it shows instead (the row as it was), or null (the row is not in the window). A read
 * beyond the rounds is the fake's own. The first listing read of a run is the one before the write, so this is for runs without --from (no conflict re-read).
 */
function staleAfterWrite(state, rounds) {
    let reads = 0;
    return (type) => {
        if (type !== 'video') return undefined;
        reads += 1;
        const round = reads < 2 ? undefined : rounds[reads - 2];
        if (round === undefined) return undefined;
        const rows = state.videos.flatMap((row, i) => (Object.hasOwn(round, i) ? (round[i] === null ? [] : [round[i]]) : [row]));
        return { status_code: 0, message: 'success', data: { personalVideos: rows, total: String(rows.length), hasMore: false, isHitWhiteList: false } };
    };
}
/** A clock of the test's own (the run's ctx.now): a wait moves it by its own length (onSleep), a request by what the test says (`advance`) — no real time passes. */
function fakeClock() {
    let ms = 0;
    return { now: () => ms, onSleep: (wait) => { ms += wait; }, advance: (by) => { ms += by; } };
}
const UPDATE_LIST = { video: 'video_update_list', image: 'images_update_list', atlas: 'carousel_update_list' };
const ROWS = { video: 'videos', image: 'images', atlas: 'atlases' };
const API_ID = { video: ['video_id', (row) => row.itemId], image: ['image_uri', (row) => row.imageUris[0]], atlas: ['material_id', (row) => row.materialId] };
/**
 * A platform that APPLIES the tag write of `type` but whose listing shows it only from the `firstRead`-th listing read after the write on — the reads before show the rows as they
 * were (the fake's own lag: state.lagReads) — and, on `clock`, takes `writeMs` to answer the write and `readMs` for every listing read.
 */
function shownFromRead(state, type, firstRead, clock, { writeMs = 1000, readMs = 300 } = {}) {
    state.custom = ({ path: p, body }) => {
        if (p !== PATHS.update[type]) return undefined;
        clock.advance(writeMs);
        state.writes.push(p);
        const [key, apiId] = API_ID[type];
        state.pendingApply = () => {
            for (const el of body[UPDATE_LIST[type]]) {
                const row = state[ROWS[type]].find((r) => apiId(r) === el[key]);
                if (row) row.tags = el.tags;
            }
        };
        state.lagReads = firstRead - 1;
        return { status_code: 0, message: 'success', data: {} };
    };
    state.listBroken = () => { clock.advance(readMs); return undefined; };
}

test('the fixture tells its fields apart: the tag names differ, rows differ, and a tag row\'s fields are three values', () => {
    assert.equal(new Set(LIB.map((r) => r.tagName)).size, LIB.length);
    assert.equal(new Set(LIB.map((r) => r.tagId)).size, LIB.length);
    const values = Object.values(tagRow(1)).map((v) => JSON.stringify(v));
    assert.equal(new Set(values).size, values.length);
    assert.notEqual(video(1).title, atlas(1).fileName);
    assert.notEqual(V(1), A(1));
});

test('specOf: the modes, and what is refused before anything is made', () => {
    const spec = (o) => tagsSet.specOf({ type: 'video', id: V(1), ...o });
    assert.deepEqual(spec({ add: 'a,b' }), { type: 'video', ids: [V(1)], mode: 'add', add: ['a', 'b'], remove: [], set: [], from: null });
    assert.deepEqual(spec({ remove: 'a' }), { type: 'video', ids: [V(1)], mode: 'remove', add: [], remove: ['a'], set: [], from: null });
    assert.deepEqual(spec({ add: 'a', remove: 'b' }), { type: 'video', ids: [V(1)], mode: 'add', add: ['a'], remove: ['b'], set: [], from: null });
    assert.deepEqual(spec({ set: 'a,b' }), { type: 'video', ids: [V(1)], mode: 'set', add: [], remove: [], set: ['a', 'b'], from: null });
    assert.deepEqual(spec({ clear: true }), { type: 'video', ids: [V(1)], mode: 'clear', add: [], remove: [], set: [], from: null });
    assert.deepEqual(spec({ clear: true, from: '' }).from, [], '--from "" is "approved to have none"');
    assert.deepEqual(spec({ add: 'a', from: 'b,c' }).from, ['b', 'c']);
    assert.deepEqual(spec({ id: `${V(1)},${V(2)}`, add: 'a' }).ids, [V(1), V(2)], 'a batch: a pure --add on a video');
    assert.deepEqual(tagsSet.specOf({ type: 'image', id: `${I(1)},${I(2)}`, add: 'a' }).ids, [I(1), I(2)]);
    const bad = [
        [{ type: undefined }, '--type must be'], [{ type: 'gif' }, '--type must be'], [{ type: 'constructor' }, '--type must be'], [{ type: '__proto__' }, '--type must be'], [{ type: 'toString' }, '--type must be'],
        [{ id: undefined, add: 'a' }, '--id is required'], [{ id: '', add: 'a' }, '--id is required'], [{ id: 'abc', add: 'a' }, 'is not an id'], [{ id: '007', add: 'a' }, 'no leading zeros'],
        [{}, 'say what to do with the tags'], [{ clear: false }, 'say what to do with the tags'],
        [{ add: 'a', set: 'b' }, 'one mode per run'], [{ add: 'a', clear: true }, 'one mode per run'], [{ set: 'a', clear: true }, 'one mode per run'], [{ remove: 'a', set: 'b' }, 'one mode per run'],
        [{ add: '' }, '--add needs at least one tag name'], [{ remove: '' }, '--remove needs at least one tag name'], [{ set: '' }, '--set needs at least one tag name (use --clear'],
        [{ add: 'a,,b' }, 'an empty entry'], [{ add: ',a' }, 'an empty entry'], [{ add: 'a,a' }, 'names the same tag twice'],
        [{ add: 'a', remove: 'a' }, '--add and --remove both name the tag "a"'],
        [{ set: Array.from({ length: 11 }, (_, i) => `t${i}`).join(',') }, 'at most 10'], [{ add: Array.from({ length: 11 }, (_, i) => `t${i}`).join(',') }, 'at most 10'],
        [{ id: `${V(1)},${V(2)}`, remove: 'a' }, 'several materials in one run are taken only for a pure --add'], [{ id: `${V(1)},${V(2)}`, set: 'a' }, 'several materials'],
        [{ id: `${V(1)},${V(2)}`, clear: true }, 'several materials'], [{ id: `${V(1)},${V(2)}`, add: 'a', remove: 'b' }, 'several materials'],
        [{ type: 'atlas', id: `${A(1)},${A(2)}`, add: 'a' }, 'several materials'],
        [{ id: `${V(1)},${V(2)}`, add: 'a', from: 'b' }, '--from is for one material'],
        [{ id: Array.from({ length: 51 }, (_, i) => String(1000000000000000101n + BigInt(i))).join(','), add: 'a' }, 'at most 50'],
        [{ add: 'a', from: 'x,,y' }, 'an empty entry'],
    ];
    for (const [o, message] of bad) {
        assert.throws(() => tagsSet.specOf({ type: 'video', id: V(1), ...o }), (e) => e.exitCode === 2 && e.message.includes(message), `${JSON.stringify(o)} → ${message}`);
    }
    assert.equal(tagsSet.tagsText(['b', 'a', 'b']), 'a,b', 'the set as sorted text');
    assert.deepEqual(tagsSet.nextTags(['a', 'b'], { mode: 'add', add: ['c', 'a'], remove: [] }), ['a', 'b', 'c']);
    assert.deepEqual(tagsSet.nextTags(['a', 'b', 'c'], { mode: 'add', add: ['d'], remove: ['b'] }), ['a', 'c', 'd']);
    assert.deepEqual(tagsSet.nextTags(['a', 'b'], { mode: 'remove', add: [], remove: ['a', 'zzz'] }), ['b']);
    assert.deepEqual(tagsSet.nextTags(['a', 'b', 'a'], { mode: 'add', add: ['c'], remove: [] }), ['a', 'b', 'c'], 'a name the row carried twice goes back once, as the modal\'s Set does');
    assert.deepEqual(tagsSet.nextTags(['a'], { mode: 'set', set: ['z', 'y'] }), ['z', 'y']);
    assert.deepEqual(tagsSet.nextTags(['a'], { mode: 'clear' }), []);
});

test('a preview reads the listing and the tag library and writes nothing: the tags now and after, and the request — the WHOLE new list, no material_id for a video', async () => {
    const r = await go(['--type', 'video', '--id', V(1), '--add', T(2)], fresh());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, [`GET ${PATHS.list.video}`, `GET ${PATHS.tags}`]);
    assert.deepEqual(writesOf(r), []);
    const res = r.json();
    assert.equal(res.executed, false);
    assert.equal(res.overall, 'PREVIEW_ONLY');
    assert.equal(res.platformWrites, 0);
    assert.deepEqual([item(r, V(1)).currentValue, item(r, V(1)).desiredValue, item(r, V(1)).outcome], [T(1), `${T(1)},${T(2)}`, 'PREVIEW']);
    assert.deepEqual(res.materials, [{ id: V(1), name: '测试视频1', nameField: 'title', tagsKey: 'present', tagsBefore: [T(1)], tagsAfter: [T(1), T(2)] }]);
    assert.deepEqual(res.request, {
        method: 'POST', path: PATHS.update.video, query: { aavid: '<digits>', gfversion: GFVERSION },
        body: { video_update_list: [{ video_id: video(1).itemId, tags: [T(1), T(2)], skip_empty_tags: false }], aavid: '<digits>' },
    });
    assert.deepEqual(res.library, { total: 5, returned: 5, complete: true, pages: 1 });
    assert.deepEqual(res.listing, { found: 1, missing: 0, complete: true, pagesRead: 1, rowsRead: 3 });
    assert.doesNotMatch(r.err, /no identity check was requested/, 'a preview says nothing about identity');
    noSecrets(r);
});

test('THE REQUEST FIDELITY (video): keys and their order — video_id, tags, skip_empty_tags; then aavid; JSON; the account in the query too; ONE element for one material', async () => {
    const r = await go(['--type', 'video', '--id', V(2), '--add', `${T(2)},${T(3)}`, '--execute'], fresh());
    assert.equal(r.code, 0, r.err);
    const [w, ...more] = writesOf(r);
    assert.equal(more.length, 0, 'ONE write request');
    assert.equal(w.method, 'POST');
    assert.equal(w.path, '/ad/api/tool/v1/material/update-video-info');
    assert.deepEqual(w.query, { aavid: AAVID, gfversion: GFVERSION });
    assertSigned(assert, w);
    // the modal, one row: {video_id:e.videoMaterial.videoId,material_id:e.materialId (undefined here),tags:v.value} + skip_empty_tags:!1, then tk's aavid
    assert.equal(w.body, JSON.stringify({ video_update_list: [{ video_id: video(2).itemId, tags: [T(2), T(3)], skip_empty_tags: false }], aavid: AAVID }));
    assert.deepEqual(Object.keys(JSON.parse(w.body)), ['video_update_list', 'aavid']);
    assert.deepEqual(Object.keys(JSON.parse(w.body).video_update_list[0]), ['video_id', 'tags', 'skip_empty_tags']);
    assert.equal(Object.hasOwn(JSON.parse(w.body).video_update_list[0], 'material_id'), false, 'the library page gives the modal no materialId, so the page sends none');
    assert.equal(Object.hasOwn(JSON.parse(w.body).video_update_list[0], 'file_name'), false, 'a tag write does not carry a name for a video');
    assert.equal(item(r, V(2)).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(tagsOfRow(r.state, 'videos', V(2), 'materialId'), [T(2), T(3)]);
});

test('THE REQUEST FIDELITY (image): images_update_list, image_uri is the FIRST of imageUris, no file_name', async () => {
    const r = await go(['--type', 'image', '--id', I(2), '--add', T(4), '--execute'], fresh());
    assert.equal(r.code, 0, r.err);
    const [w] = writesOf(r);
    assert.equal(w.path, '/ad/api/tool/v1/material/update-image-info');
    assert.equal(w.body, JSON.stringify({ images_update_list: [{ image_uri: 'tos-cn-i-test/img2', tags: [T(4)], skip_empty_tags: false }], aavid: AAVID }));
    assert.deepEqual(Object.keys(JSON.parse(w.body).images_update_list[0]), ['image_uri', 'tags', 'skip_empty_tags']);
    assert.equal(item(r, I(2)).outcome, 'VERIFIED_SUCCESS');
});

test('THE REQUEST FIDELITY (图文): carousel_update_list, material_id is the materialId, file_name is the CURRENT name (the row\'s title), tags, skip_empty_tags — in that order', async () => {
    const r = await go(['--type', 'atlas', '--id', A(1), '--add', T(5), '--execute'], fresh());
    assert.equal(r.code, 0, r.err);
    const [w] = writesOf(r);
    assert.equal(w.path, '/ad/api/tool/v1/material/update-atlas-info');
    assert.equal(w.body, JSON.stringify({ carousel_update_list: [{ material_id: A(1), file_name: '测试图文1', tags: [T(3), T(5)], skip_empty_tags: false }], aavid: AAVID }));
    assert.deepEqual(Object.keys(JSON.parse(w.body).carousel_update_list[0]), ['material_id', 'file_name', 'tags', 'skip_empty_tags']);
    assert.equal(item(r, A(1)).outcome, 'VERIFIED_SUCCESS');
    assert.equal(r.state.atlases[0].fileName, '测试图文1', 'the name is unchanged');
});

test('add keeps the others in the order they were; remove takes only what is named (a tag that is not on it changes nothing); add + remove and set and clear each send the whole new list', async () => {
    const run = async (argv, type = 'video', id = V(1)) => {
        const r = await go(['--type', type, '--id', id, ...argv, '--execute'], fresh());
        assert.equal(r.code, 0, `${argv.join(' ')}: ${r.err}`);
        return JSON.parse(writesOf(r)[0].body);
    };
    assert.deepEqual((await run(['--add', `${T(3)},${T(2)}`])).video_update_list[0].tags, [T(1), T(3), T(2)]);
    assert.deepEqual((await run(['--remove', T(1)])).video_update_list[0].tags, [], 'removing the last tag sends an EMPTY list with skip_empty_tags false, as the page does');
    assert.deepEqual((await run(['--add', T(4), '--remove', T(1)])).video_update_list[0].tags, [T(4)]);
    assert.deepEqual((await run(['--set', `${T(5)},${T(4)}`])).video_update_list[0].tags, [T(5), T(4)]);
    assert.deepEqual((await run(['--clear'])).video_update_list[0].tags, []);
    assert.deepEqual((await run(['--remove', T(2)], 'image', I(1))).images_update_list[0].tags, [T(1)]);
    const cleared = await go(['--type', 'video', '--id', V(1), '--clear', '--execute'], fresh());
    assert.equal(item(cleared, V(1)).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(item(cleared, V(1)).desiredValue, '');
    assert.deepEqual(cleared.state.videos[0].tags, []);
    assert.deepEqual(cleared.json().restore, [{ targetId: V(1), to: T(1), from: '' }]);
});

test('nothing to change: a tag already on it, a tag that is not on it to remove, the same set in another order — NO_CHANGE_NEEDED, nothing sent, nothing read but the listing (and the library only when a tag would be added)', async () => {
    const same = await go(['--type', 'video', '--id', V(1), '--add', T(1), '--execute'], fresh());
    assert.equal(same.code, 0, same.err);
    assert.equal(item(same, V(1)).outcome, 'NO_CHANGE_NEEDED');
    assert.deepEqual(writesOf(same), []);
    assert.deepEqual(same.seen, [`GET ${PATHS.list.video}`], 'no tag is added, so the library is not read');
    assert.equal(same.json().request, undefined);
    const gone = await go(['--type', 'video', '--id', V(1), '--remove', T(4), '--execute'], fresh());
    assert.equal(item(gone, V(1)).outcome, 'NO_CHANGE_NEEDED');
    const order = await go(['--type', 'image', '--id', I(1), '--set', `${T(2)},${T(1)}`, '--execute'], fresh());
    assert.equal(item(order, I(1)).outcome, 'NO_CHANGE_NEEDED', 'a set: the order is not a change');
    assert.deepEqual(writesOf(order), []);
    const none = await go(['--type', 'video', '--id', V(3), '--clear', '--execute'], fresh());
    assert.equal(item(none, V(3)).outcome, 'NO_CHANGE_NEEDED', 'an empty tags list (the key is there) is "no tags": nothing to take off');
    const empty = await go(['--type', 'video', '--id', V(3), '--remove', T(1), '--execute'], fresh());
    assert.equal(item(empty, V(3)).outcome, 'NO_CHANGE_NEEDED');
});

test('a row with NO tags key does not say what the material carries: --remove and --clear are REFUSED there (blocked, not "already at the requested value", exit 1 when run), in a preview too — unless --from says what it has', async () => {
    // V(2), I(2) and A(2) carry no tags key in fresh(); only an image row has been seen with tags (2026-10-01: it carried the key), nothing is known for video and atlas rows, and the
    // command does not take a missing key for the listing's word — so "no key" is not read as "no tags" here
    for (const [type, id] of [['video', V(2)], ['image', I(2)], ['atlas', A(2)]]) {
        for (const argv of [['--clear'], ['--remove', T(1)], ['--remove', `${T(1)},${T(2)}`]]) {
            for (const execute of [[], ['--execute']]) {
                const label = `${type} ${argv.join(' ')} ${execute.join('')}`;
                const r = await go(['--type', type, '--id', id, ...argv, ...execute], fresh());
                const it = item(r, id);
                assert.notEqual(it.outcome, 'NO_CHANGE_NEEDED', label);
                assert.doesNotMatch(it.detail, /already at the requested value/, label);
                assert.match(it.detail, /blocked \(the listing row carries no "tags" key, so the material's current tags are not known/, label);
                // what has been seen is said as it is: one image row with tags, which carried the key — not "never seen"
                assert.match(it.detail, /\(an image row with tags was seen on 2026-10-01, carrying tags: \[names\]; nothing is known for video and atlas rows\)/, label);
                assert.doesNotMatch(it.detail, /no listing answer has (ever )?been seen with tags/, label);
                assert.equal(it.blocked, true, label);
                assert.deepEqual(writesOf(r), [], label);
                if (execute.length) {
                    assert.equal(r.code, 1, label);
                    assert.equal(it.outcome, 'FAILED', label);
                    assert.equal(it.notSent, true, label);
                    assert.equal(r.json().platformWrites, 0, label);
                } else {
                    assert.equal(r.code, 0, `${label}: ${r.err}`);
                    assert.equal(it.outcome, 'PREVIEW', label);
                }
            }
        }
    }
    // the reason names the way out
    const why = item(await go(['--type', 'video', '--id', V(2), '--clear'], fresh()), V(2)).detail;
    assert.match(why, /give --from with the tags it has now \(""? for none\)/);
    // the caller vouches for "no tags": then there really is nothing to take off
    const vouched = await go(['--type', 'video', '--id', V(2), '--clear', '--from', '', '--execute'], fresh());
    assert.equal(vouched.code, 0, vouched.err);
    assert.equal(item(vouched, V(2)).outcome, 'NO_CHANGE_NEEDED');
    assert.deepEqual(writesOf(vouched), []);
    assert.doesNotMatch(vouched.err, /carry no "tags" key/, 'the caller said what it has: nothing to warn about');
    // the caller vouches for tags the listing does not show: that is a conflict, not "already at the requested value"
    const drift = await go(['--type', 'video', '--id', V(2), '--remove', T(1), '--from', T(1), '--execute'], fresh());
    assert.equal(drift.code, 1);
    assert.equal(item(drift, V(2)).outcome, 'STATE_CONFLICT');
    assert.match(item(drift, V(2)).detail, new RegExp(`approved baseline was ${T(1)}, but this target currently reads`));
    assert.deepEqual(writesOf(drift), []);
    // a row that carries the key is what it says
    const keyed = await go(['--type', 'video', '--id', V(3), '--clear', '--execute'], fresh());
    assert.equal(item(keyed, V(3)).outcome, 'NO_CHANGE_NEEDED');
    // --add and --set on a keyless row are still written (the whole list is what the caller asked for), and say so
    const add = await go(['--type', 'video', '--id', V(2), '--add', T(2), '--execute'], fresh());
    assert.equal(item(add, V(2)).outcome, 'VERIFIED_SUCCESS');
    const set = await go(['--type', 'image', '--id', I(2), '--set', `${T(2)},${T(3)}`, '--execute'], fresh());
    assert.equal(item(set, I(2)).outcome, 'VERIFIED_SUCCESS');
    // in a batch only the keyless row is refused
    const batch = await go(['--type', 'video', '--id', `${V(1)},${V(2)}`, '--add', T(4), '--execute'], fresh());
    assert.equal(item(batch, V(1)).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(batch, V(2)).outcome, 'VERIFIED_SUCCESS');
});

test('a tag that is not in the library is not attached: blocked with the reason (create it first), nothing sent — also when the library was read only in part; adding a tag that is in it is fine', async () => {
    const r = await go(['--type', 'video', '--id', V(2), '--add', `${T(2)},没有这个标签`, '--execute'], fresh());
    assert.equal(r.code, 1);
    assert.equal(item(r, V(2)).outcome, 'FAILED');
    assert.equal(item(r, V(2)).notSent, true);
    assert.equal(item(r, V(2)).blocked, true);
    assert.match(item(r, V(2)).detail, /blocked \(the tag\(s\) "没有这个标签" are not in the library: the page attaches only library tags — create it first with qianchuan material-tag-create\)/);
    assert.deepEqual(writesOf(r), []);
    const many = Array.from({ length: 1005 }, (_, i) => tagRow(i + 1));
    const partial = await go(['--type', 'video', '--id', V(2), '--add', '没有这个标签', '--execute'], fresh({ tags: many }));
    assert.match(item(partial, V(2)).detail, /are not in the library \(1000 of 1005 tags read, 10 page\(s\)\)/);
    assert.deepEqual(writesOf(partial), []);
    // removing a tag that is no longer in the library needs no library entry
    const gone = await go(['--type', 'video', '--id', V(1), '--remove', T(1), '--execute'], fresh({ tags: [tagRow(2)] }));
    assert.equal(gone.code, 0, gone.err);
    assert.equal(item(gone, V(1)).outcome, 'VERIFIED_SUCCESS');
    const preview = await go(['--type', 'video', '--id', V(2), '--add', '没有这个标签'], fresh());
    assert.equal(preview.code, 0, preview.err);
    assert.match(item(preview, V(2)).detail, /blocked \(the tag\(s\)/);
});

test('a tag name with a run of six or more digits is hidden as <digits> in the PRINTED request only (the write base treats it like an account id); the result says so, and what is sent carries the name as given', async () => {
    const lib = [tagRow(1, { tagName: '促销20260930' })];
    const r = await go(['--type', 'video', '--id', V(2), '--add', '促销20260930', '--execute'], fresh({ tags: lib }));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(JSON.parse(writesOf(r)[0].body).video_update_list[0].tags, ['促销20260930']);
    assert.deepEqual(r.json().request.body.video_update_list[0].tags, ['促销<digits>']);
    assert.match(r.json().requestMasking, /digit runs of six or more in the printed request are shown as <digits>/);
    const plain = await go(['--type', 'video', '--id', V(2), '--add', T(2), '--execute'], fresh());
    assert.equal(plain.json().requestMasking, undefined);
});

test('the page allows at most 10 tags on a material: a result with more is blocked, ten is fine', async () => {
    const lib = Array.from({ length: 12 }, (_, i) => tagRow(i + 1));
    const nine = Array.from({ length: 9 }, (_, i) => `测试标签${i + 1}`);
    const state = () => fresh({ tags: lib, videos: [video(1, { tags: nine })] });
    const ten = await go(['--type', 'video', '--id', V(1), '--add', '测试标签10', '--execute'], state());
    assert.equal(ten.code, 0, ten.err);
    assert.equal(JSON.parse(writesOf(ten)[0].body).video_update_list[0].tags.length, 10);
    const eleven = await go(['--type', 'video', '--id', V(1), '--add', '测试标签10,测试标签11', '--execute'], state());
    assert.equal(eleven.code, 1);
    assert.match(item(eleven, V(1)).detail, /it would carry 11 tags; the page allows at most 10 on a material/);
    assert.deepEqual(writesOf(eleven), []);
});

test('a tag name with a comma (in the material\'s own tags) cannot be carried by the comma-separated lists: blocked, not sent; an atlas without a name is not tagged (the page would send "-")', async () => {
    const comma = await go(['--type', 'video', '--id', V(1), '--add', T(2), '--execute'], fresh({ videos: [video(1, { tags: ['甲,乙'] })] }));
    assert.equal(comma.code, 1);
    assert.match(item(comma, V(1)).detail, /a tag name here has a comma/);
    assert.deepEqual(writesOf(comma), []);
    const nameless = await go(['--type', 'atlas', '--id', A(1), '--add', T(2), '--execute'], fresh({ atlases: [atlas(1, { fileName: '' })] }));
    assert.equal(nameless.code, 1);
    assert.match(item(nameless, A(1)).detail, /the atlas has no name \(fileName is empty\): the page would send "-" as its name/);
    assert.deepEqual(writesOf(nameless), []);
});

test('a batch (a pure --add on videos or images): ONE request with one element per material, each carrying its own union; a material that has the tag already is not in it; every one is read back on its own', async () => {
    const state = fresh();
    const r = await go(['--type', 'video', '--id', `${V(1)},${V(2)},${V(3)}`, '--add', T(1), '--execute'], state);
    assert.equal(r.code, 0, r.err);
    assert.equal(writesOf(r).length, 1);
    const list = JSON.parse(writesOf(r)[0].body).video_update_list;
    assert.deepEqual(list, [{ video_id: video(2).itemId, tags: [T(1)], skip_empty_tags: false }, { video_id: video(3).itemId, tags: [T(1)], skip_empty_tags: false }], 'video 1 has it already');
    assert.equal(item(r, V(1)).outcome, 'NO_CHANGE_NEEDED');
    assert.equal(item(r, V(2)).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r, V(3)).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(state.videos.map((x) => x.tags), [[T(1)], [T(1)], [T(1)]]);
    // the elements union the row's tags with the selection, like the page's batch: video 1 keeps its own
    const two = await go(['--type', 'image', '--id', `${I(1)},${I(2)}`, '--add', `${T(3)}`, '--execute'], fresh());
    assert.deepEqual(JSON.parse(writesOf(two)[0].body).images_update_list.map((e) => e.tags), [[T(1), T(2), T(3)], [T(3)]]);
    // one material of the batch that is not in the listing does not stop the others
    const partial = await go(['--type', 'video', '--id', `${V(2)},1000000000000000999`, '--add', T(1), '--execute'], fresh());
    assert.equal(partial.code, 1);
    assert.equal(item(partial, V(2)).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(partial, '1000000000000000999').outcome, 'FAILED');
    assert.equal(item(partial, '1000000000000000999').notSent, true);
});

test('the write is refused per material: a blocked one (a tag not in the library, ...) is not in the request while the rest go', async () => {
    const state = fresh({ videos: [video(1, { tags: ['甲,乙'] }), video(2), video(3)] });
    const r = await go(['--type', 'video', '--id', `${V(1)},${V(2)},${V(3)}`, '--add', T(2), '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(item(r, V(1)).outcome, 'FAILED');
    assert.deepEqual(JSON.parse(writesOf(r)[0].body).video_update_list.map((e) => e.video_id), [video(2).itemId, video(3).itemId]);
    assert.equal(r.json().overall, 'PARTIAL');
});

test('a tag write for real with the identity check first: identity, listing, library, conflict re-read, ONE write, read-back — VERIFIED_SUCCESS, the name checked unchanged, and the way back', async () => {
    const r = await go(['--type', 'video', '--id', V(1), '--add', T(2), '--from', T(1), '--execute', '--expect-shop-id', SHOP, '--expect-aavid', AAVID], fresh());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, ['GET /ad/api/v1/account/user/info', `GET ${PATHS.list.video}`, `GET ${PATHS.tags}`, `GET ${PATHS.list.video}`, `POST ${PATHS.update.video}`, `GET ${PATHS.list.video}`]);
    assert.deepEqual(r.factory.ledger.map((l) => l.purpose), ['identity-precheck', 'request', 'request', 'request', 'write', 'request']);
    const res = r.json();
    assert.equal(res.overall, 'VERIFIED');
    assert.equal(res.platformWrites, 1);
    assert.equal(item(r, V(1)).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r, V(1)).observedValue, `${T(1)},${T(2)}`);
    assert.match(item(r, V(1)).detail, /Checked unchanged: name/);
    assert.deepEqual(res.restore, [{ targetId: V(1), to: T(1), from: `${T(1)},${T(2)}` }]);
    assert.equal(res.transport.identity.verdict, 'MATCH');
    // the change shows at once: one read-back, no wait, and the readBack a single read always printed — no `reads`
    assert.deepEqual(r.waits, []);
    assert.deepEqual(res.readBack, { complete: true, pagesRead: 1, rowsRead: 3, maxPages: 10, notReturned: 0, cut: false });
    noSecrets(r);
});

test('another login: exit 79 and NOTHING else is sent; without --expect-* a real write says so once and still goes out', async () => {
    const state = fresh({ shop: OTHER_SHOP });
    const r = await go(['--type', 'video', '--id', V(2), '--add', T(2), '--execute', '--expect-shop-id', SHOP], state);
    assert.equal(r.code, 79);
    assert.deepEqual(r.seen, ['GET /ad/api/v1/account/user/info']);
    assert.deepEqual(state.writes, []);
    const plain = await go(['--type', 'video', '--id', V(2), '--add', T(2), '--execute'], fresh());
    assert.equal(plain.code, 0, plain.err);
    assert.match(plain.err, /no identity check was requested for this write/);
});

test('the approved --from tags: compared as a SET (order and repeats do not matter); one that no longer holds is STATE_CONFLICT with nothing sent, in a preview a warning', async () => {
    const order = await go(['--type', 'image', '--id', I(1), '--add', T(3), '--from', `${T(2)},${T(1)}`, '--execute'], fresh());
    assert.equal(order.code, 0, order.err);
    assert.equal(item(order, I(1)).outcome, 'VERIFIED_SUCCESS');
    const drift = await go(['--type', 'video', '--id', V(1), '--add', T(2), '--from', T(4), '--execute'], fresh());
    assert.equal(drift.code, 1);
    assert.equal(item(drift, V(1)).outcome, 'STATE_CONFLICT');
    assert.match(item(drift, V(1)).detail, new RegExp(`approved baseline was ${T(4)}, but this target currently reads ${T(1)}`));
    assert.deepEqual(writesOf(drift), []);
    const preview = await go(['--type', 'video', '--id', V(1), '--add', T(2), '--from', T(4)], fresh());
    assert.equal(preview.code, 0, preview.err);
    assert.match(preview.err, /\[PREVIEW\] 1 target\(s\) would be refused/);
    const none = await go(['--type', 'video', '--id', V(2), '--add', T(2), '--from', '', '--execute'], fresh());
    assert.equal(none.code, 0, none.err);
    assert.equal(item(none, V(2)).outcome, 'VERIFIED_SUCCESS', '"" approves "no tags"');
    const has = await go(['--type', 'video', '--id', V(1), '--add', T(2), '--from', '', '--execute'], fresh());
    assert.equal(item(has, V(1)).outcome, 'STATE_CONFLICT');
});

test('the tags move between the read and the write (the compare-and-set re-read): STATE_CONFLICT, nothing sent', async () => {
    const state = fresh();
    let reads = 0;
    state.listBroken = (type) => {
        if (type !== 'video') return undefined;
        reads += 1;
        return reads < 2 ? undefined : { status_code: 0, message: 'success', data: { personalVideos: [video(1, { tags: [T(1), T(4)] })], total: '1', hasMore: false } };
    };
    const r = await go(['--type', 'video', '--id', V(1), '--add', T(2), '--from', T(1), '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(item(r, V(1)).outcome, 'STATE_CONFLICT');
    assert.match(item(r, V(1)).detail, new RegExp(`state changed after approval \\(approved ${T(1)}, now ${T(1)},${T(4)}\\)`));
    assert.deepEqual(writesOf(r), []);
});

test('a write that also renames the material is CHANGED_WITH_SIDE_EFFECT (the name is watched); one that drops the tags it was asked to write is not a success', async () => {
    const r = await go(['--type', 'video', '--id', V(2), '--add', T(2), '--execute'], fresh({ write: 'sideeffect-name' }));
    assert.equal(r.code, 1);
    assert.equal(item(r, V(2)).outcome, 'CHANGED_WITH_SIDE_EFFECT');
    assert.match(item(r, V(2)).detail, /name: 测试视频2 -> 测试视频2（被动过）/);
    const dropped = await go(['--type', 'video', '--id', V(2), '--add', T(2), '--execute'], fresh({ write: 'sideeffect-tags' }));
    assert.equal(dropped.code, 1);
    assert.notEqual(item(dropped, V(2)).outcome, 'VERIFIED_SUCCESS');
});

test('the platform refuses: FAILED with its own words (an account id it repeats is masked), the read-back confirms nothing moved, ONE write, exit 1 — for all three libraries', async () => {
    for (const [type, id] of [['video', V(2)], ['image', I(2)], ['atlas', A(2)]]) {
        const r = await go(['--type', type, '--id', id, '--add', T(2), '--execute'], fresh({ write: 'refuse' }));
        assert.equal(r.code, 1, type);
        assert.equal(item(r, id).outcome, 'FAILED', type);
        assert.match(item(r, id).detail, /the platform refused this write and said why: status_code 40001 — 操作失败 <digits>/, type);
        assert.match(item(r, id).detail, /A later read confirms the value did not change/, type);
        assert.equal(writesOf(r).length, 1, `${type}: never retried`);
        // a refusal applied nothing, and the read-back shows the state from before: there is nothing to wait for — ONE read, no wait
        assert.deepEqual(r.waits, [], `${type}: a refused write is not waited for`);
        assert.equal(r.seen.filter((s) => s === `GET ${PATHS.list[type]}`).length, 2, `${type}: the listing before the write and one read-back`);
        assert.equal(Object.hasOwn(r.json().readBack, 'reads'), false, type);
        noSecrets(r);
    }
    // a batch the platform refuses as a whole is not waited for either
    const batch = await go(['--type', 'video', '--id', `${V(2)},${V(3)}`, '--add', T(2), '--execute'], fresh({ write: 'refuse' }));
    assert.equal(batch.code, 1);
    assert.equal(item(batch, V(2)).outcome, 'FAILED');
    assert.equal(item(batch, V(3)).outcome, 'FAILED');
    assert.deepEqual(batch.waits, []);
    assert.equal(writesOf(batch).length, 1);
});

test('the answer is lost after the platform applied the write: INDETERMINATE → read back → OBSERVED_DESIRED_STATE, never a success, never re-sent; an empty 200 the same; the restore is kept (for a baseline that was read: video 3 carries an empty list, so its row says "no tags" itself)', async () => {
    for (const write of ['lost', 'empty']) {
        const state = fresh({ write });
        const r = await go(['--type', 'video', '--id', V(3), '--add', T(2), '--execute'], state);
        assert.deepEqual(state.videos[2].tags, [T(2)], `${write}: the fake platform did apply it`);
        assert.equal(r.code, 1, write);
        assert.equal(item(r, V(3)).outcome, 'OBSERVED_DESIRED_STATE', write);
        assert.match(r.err, /OUTCOME_UNKNOWN/, write);
        assert.deepEqual(r.waits, [], `${write}: the platform applied it, the read-back shows it at once`);
        assert.equal(writesOf(r).length, 1, write);
        assert.equal(r.json().platformWrites, 1, write);
        assert.deepEqual(r.json().restore, [{ targetId: V(3), to: '', from: T(2) }], write);
        // a row with no tags key is written on an assumption: its way back is not offered (see the test on restore entries below)
        const bare = await go(['--type', 'video', '--id', V(2), '--add', T(2), '--execute'], fresh({ write }));
        assert.equal(item(bare, V(2)).outcome, 'OBSERVED_DESIRED_STATE', write);
        assert.deepEqual(bare.json().restore, [], write);
    }
});

test('the platform accepts and never shows it (ignored): the read-back is repeated after every one of this command\'s waits — 2.5, 4, 6, 10, 15, 20, 30, 30 s — and the verdict stays ACCEPTED_UNVERIFIED; the write is sent ONCE and nothing but the listing is read again', async () => {
    // video 3 carries the tags key (an empty list): its baseline was read, so a read-back that shows the same is "still the previous value"
    const ignored = await go(['--type', 'video', '--id', V(3), '--add', T(2), '--execute'], fresh({ write: 'ignored' }));
    assert.equal(ignored.code, 1);
    assert.equal(item(ignored, V(3)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(ignored, V(3)).detail, /a later read still shows the previous value/);
    assert.deepEqual(ignored.waits, WAITS, 'it never shows: every wait is used, and no ninth is invented');
    assert.deepEqual(ignored.seen, [VIDEO_LIST, TAG_LIBRARY, VIDEO_WRITE, ...listings(9)], 'one write; the read-back is the listing, nine times — nothing else');
    assert.equal(ignored.json().readBack.reads, 9, 'one read more than there are waits');
    assert.equal(ignored.json().platformWrites, 1);
    assert.deepEqual(ignored.json().tagsSeen.materials, [{ id: V(3), read: null, afterSeconds: null }], 'no read showed the requested tags');
    assert.equal(ignored.json().tagsSeen.readsAfterSeconds.length, 9, 'every read is timed');
    // video 2 has no tags key: its baseline was assumed, so the read-back cannot say "the previous value" — it says the write base could not compare, and why; the row still shows "no tags",
    // which is what the listing showed before, so that is waited for as well
    const bare = await go(['--type', 'video', '--id', V(2), '--add', T(2), '--execute'], fresh({ write: 'ignored' }));
    assert.equal(bare.code, 1);
    assert.equal(item(bare, V(2)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(bare, V(2)).detail, /before the write the target reported \(unknown: the listing row has no "tags" key\)/);
    assert.deepEqual(bare.waits, WAITS);
    assert.equal(writesOf(bare).length, 1);
    assert.equal(bare.json().readBack.reads, 9);
    // the other two libraries read back the same way
    for (const [type, id, tags] of [['image', I(2), T(2)], ['atlas', A(2), T(2)]]) {
        const r = await go(['--type', type, '--id', id, '--add', tags, '--execute'], fresh({ write: 'ignored' }));
        assert.equal(item(r, id).outcome, 'ACCEPTED_UNVERIFIED', type);
        assert.deepEqual(r.waits, WAITS, type);
        assert.equal(writesOf(r).length, 1, type);
        assert.equal(r.json().readBack.reads, 9, type);
    }
});

test('the list lags behind the write (the page itself waits 2 s before it refreshes its own): the read-back that still shows the tags from before is repeated after 2.5 s — reads only — and the run ends as if the change had been visible at once; the result says it took two reads', async () => {
    // video 2 has no tags key (the state from before is "no tags"); video 3 carries an empty list; both are waited for
    for (const id of [V(2), V(3)]) {
        const state = fresh({ write: 'lag' });
        const lag = await go(['--type', 'video', '--id', id, '--add', T(2), '--execute'], state);
        assert.equal(lag.code, 0, lag.err);
        assert.equal(item(lag, id).outcome, 'VERIFIED_SUCCESS', id);
        assert.equal(item(lag, id).observedValue, T(2), id);
        assert.match(item(lag, id).detail, /Checked unchanged: name/, id);
        assert.deepEqual(lag.waits, [2500], `${id}: one wait of 2.5 s between the two reads`);
        assert.equal(lag.json().readBack.reads, 2, `${id}: the result says how many reads it took`);
        assert.deepEqual(lag.json().readBack, { complete: true, pagesRead: 1, rowsRead: 3, maxPages: 10, notReturned: 0, cut: false, reads: 2 }, id);
        assert.equal(lag.json().overall, 'VERIFIED', id);
        assert.deepEqual(lag.seen, [VIDEO_LIST, TAG_LIBRARY, VIDEO_WRITE, VIDEO_LIST, VIDEO_LIST], `${id}: the write once, then the listing twice`);
        assert.equal(lag.json().platformWrites, 1, id);
        assert.deepEqual(tagsOfRow(state, 'videos', id, 'materialId'), [T(2)], id);
    }
    // the tags are compared as a SET: a row that lists them in another order, or twice, still shows "the same as before" until the change shows
    const unordered = fresh({ write: 'lag', videos: [video(1, { tags: [T(2), T(1), T(2)] })] });
    const order = await go(['--type', 'video', '--id', V(1), '--add', T(3), '--execute'], unordered);
    assert.equal(order.code, 0, order.err);
    assert.equal(item(order, V(1)).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(order.waits, [2500]);
    assert.equal(order.json().readBack.reads, 2);
    // the same for an image and an atlas, and for --remove, --set and --clear (each needs a change to wait for)
    for (const [argv, type, id, expected] of [
        [['--add', T(4)], 'image', I(2), [T(4)]], [['--add', T(5)], 'atlas', A(1), [T(3), T(5)]], [['--remove', T(1)], 'video', V(1), []], [['--set', `${T(3)},${T(4)}`], 'image', I(1), [T(3), T(4)]],
        [['--clear'], 'atlas', A(1), []],
    ]) {
        const state = fresh({ write: 'lag' });
        const r = await go(['--type', type, '--id', id, ...argv, '--execute'], state);
        assert.equal(r.code, 0, `${type} ${argv.join(' ')}: ${r.err}`);
        assert.equal(item(r, id).outcome, 'VERIFIED_SUCCESS', `${type} ${argv.join(' ')}`);
        assert.deepEqual(r.waits, [2500], `${type} ${argv.join(' ')}`);
        assert.equal(r.json().readBack.reads, 2, `${type} ${argv.join(' ')}`);
        assert.equal(writesOf(r).length, 1, `${type} ${argv.join(' ')}`);
    }
});

test('a list that lags for longer than the waits cover (slowlag: from the tenth read after the write): nine reads in all, every wait used, and the run ends as it always ended — ACCEPTED_UNVERIFIED — with the write sent ONCE; a later read shows the tags', async () => {
    const state = fresh({ write: 'slowlag' });
    const slow = await go(['--type', 'video', '--id', V(2), '--add', T(2), '--execute'], state);
    assert.equal(slow.code, 1);
    assert.equal(item(slow, V(2)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(slow.waits, WAITS);
    assert.equal(slow.json().readBack.reads, 9);
    assert.equal(writesOf(slow).length, 1, 'never a second write, however long the wait');
    assert.deepEqual(slow.seen, [VIDEO_LIST, TAG_LIBRARY, VIDEO_WRITE, ...listings(9)]);
    assert.deepEqual(slow.json().tagsSeen.materials, [{ id: V(2), read: null, afterSeconds: null }]);
    assert.equal(slow.json().platformWrites, 1);
    assert.match(slow.err, /OUTCOME_UNKNOWN/);
    // the platform did apply it, only later than the waits reached: once it has caught up, a read shows the tag
    state.lagReads = 0;
    const later = await go(['--type', 'video', '--id', V(2), '--add', T(2)], state);
    assert.equal(item(later, V(2)).outcome, 'NO_CHANGE_NEEDED', 'a later read: it has the tag');
    assert.deepEqual(later.waits, [], 'a preview has no read-back to wait for');
});

test('the schedule: this command\'s own waits are frozen, begin with the shared ones (READ_BACK_WAITS_MS, unchanged: 2.5, 4 and 6 s), each later wait is at most the time already waited, and they come to 117.5 s — about two minutes, nine reads at most', () => {
    assert.deepEqual([...tagsSet.TAGS_READ_BACK_WAITS_MS], WAITS);
    assert.ok(Object.isFrozen(tagsSet.TAGS_READ_BACK_WAITS_MS));
    assert.deepEqual([...READ_BACK_WAITS_MS], READ_BACK_WAITS, 'every other command waits what it always waited');
    assert.ok(Object.isFrozen(READ_BACK_WAITS_MS));
    assert.deepEqual(tagsSet.TAGS_READ_BACK_WAITS_MS.slice(0, READ_BACK_WAITS_MS.length), [...READ_BACK_WAITS_MS], 'a tag shown within 12.5 s is seen at the same read as before');
    let waited = 0;
    for (const [i, ms] of tagsSet.TAGS_READ_BACK_WAITS_MS.entries()) {
        if (i >= READ_BACK_WAITS_MS.length) assert.ok(ms <= waited, `wait ${i + 1} (${ms} ms) is at most the ${waited} ms already waited: a first sighting is dated to within a factor of two`);
        waited += ms;
    }
    assert.equal(waited, 117500);
});

test('a tag the listing shows later than the shared waits cover (the real run: not within 12.5 s) but within this command\'s own: VERIFIED_SUCCESS at the read that shows it, the write sent ONCE — and tagsSeen says at which read and how many seconds after the write was answered (a fake clock: the write takes 1 s, a listing read 0.333 s — 0.3 s in the later runs — a wait its own length; no real time passes)', async () => {
    // an image with no tags key and one tag added, as in the real run; the listing shows it from the sixth read after the write. A listing read takes 0.333 s, so the seconds are not
    // whole tenths and their rounding shows: to the NEAREST tenth (3.166 → 3.2, 7.499 → 7.5, 13.832 → 13.8, 24.165 → 24.2, 39.498 → 39.5), never kept finer
    const clock = fakeClock();
    const state = fresh();
    shownFromRead(state, 'image', 6, clock, { readMs: 333 });
    const r = await go(['--type', 'image', '--id', I(2), '--add', T(2), '--execute'], state, clock);
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r, I(2)).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r, I(2)).observedValue, T(2));
    assert.deepEqual(r.waits, WAITS.slice(0, 5));
    assert.equal(r.json().readBack.reads, 6, 'two reads more than the shared waits allow (four): what the longer waits are for');
    assert.deepEqual(r.json().tagsSeen, {
        waitsMs: WAITS, readsAfterSeconds: [0.3, 3.2, 7.5, 13.8, 24.2, 39.5], materials: [{ id: I(2), read: 6, afterSeconds: 39.5 }],
    }, 'per read: the seconds since the answer, the listing in hand, to the nearest tenth; the image first showed its tag at the sixth read, 39.5 s after the answer');
    assert.deepEqual(r.json().answerShape, { status_code: 'int', message: 'text(7)', data: {} }, 'the structure of the write\'s answer (never its values) is in the result');
    assert.equal(writesOf(r).length, 1);
    assert.equal(r.json().platformWrites, 1);
    assert.deepEqual(r.seen, [`GET ${PATHS.list.image}`, TAG_LIBRARY, `POST ${PATHS.update.image}`, ...Array.from({ length: 6 }, () => `GET ${PATHS.list.image}`)], 'reads only after the write');
    assert.deepEqual(state.images[1].tags, [T(2)]);
    // shown at the LAST read (the ninth): every wait is used and it is still verified, about two minutes after the answer
    const lastClock = fakeClock();
    const last = fresh();
    shownFromRead(last, 'video', 9, lastClock);
    const l = await go(['--type', 'video', '--id', V(3), '--add', T(2), '--execute'], last, lastClock);
    assert.equal(l.code, 0, l.err);
    assert.equal(item(l, V(3)).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(l.waits, WAITS);
    assert.deepEqual(l.json().tagsSeen.readsAfterSeconds, [0.3, 3.1, 7.4, 13.7, 24, 39.3, 59.6, 89.9, 120.2]);
    assert.deepEqual(l.json().tagsSeen.materials, [{ id: V(3), read: 9, afterSeconds: 120.2 }]);
    // shown from the tenth: not within the reads — ACCEPTED_UNVERIFIED as before, never a second write; the read after that (a preview) finds it there
    const lateClock = fakeClock();
    const late = fresh();
    shownFromRead(late, 'video', 10, lateClock);
    const n = await go(['--type', 'video', '--id', V(3), '--add', T(2), '--execute'], late, lateClock);
    assert.equal(n.code, 1);
    assert.equal(item(n, V(3)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.equal(n.json().readBack.reads, 9);
    assert.deepEqual(n.json().tagsSeen.materials, [{ id: V(3), read: null, afterSeconds: null }]);
    assert.equal(n.json().tagsSeen.readsAfterSeconds.at(-1), 120.2);
    assert.equal(writesOf(n).length, 1);
    const after = await go(['--type', 'video', '--id', V(3), '--add', T(2)], late);
    assert.equal(item(after, V(3)).outcome, 'NO_CHANGE_NEEDED');
});

test('tagsSeen counts from the moment the write\'s answer was in hand — the time the write request took is not counted — and, for an answer that was lost, from the error that ended the wait for it; a tag shown at once is seen at read 1; a refused write is read back once and never shows its tags; no read-back, no tagsSeen', async () => {
    // the write takes 5 s and the tag shows at once: one read, 0.2 s after the answer — not 5.2 s
    const clock = fakeClock();
    const state = fresh();
    state.custom = ({ path: p }) => { if (p === PATHS.update.video) clock.advance(5000); return undefined; };
    state.listBroken = () => { clock.advance(200); return undefined; };
    const now = await go(['--type', 'video', '--id', V(3), '--add', T(2), '--execute'], state, clock);
    assert.equal(now.code, 0, now.err);
    assert.equal(item(now, V(3)).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(now.json().tagsSeen, { waitsMs: WAITS, readsAfterSeconds: [0.2], materials: [{ id: V(3), read: 1, afterSeconds: 0.2 }] });
    assert.equal(Object.hasOwn(now.json().readBack, 'reads'), false, 'one read: the readBack is what it always was');
    // the platform applies the write and the answer is lost 4 s after the hand-over: the clock starts when that error came
    const lostClock = fakeClock();
    const lost = fresh({ videos: [video(1), video(2), video(3, { tags: [] })] });
    lost.custom = ({ path: p, body }) => {
        if (p !== PATHS.update.video) return undefined;
        lost.writes.push(p);
        lostClock.advance(4000);
        lost.videos[2].tags = body.video_update_list[0].tags;
        throw lostConnection();
    };
    lost.listBroken = () => { lostClock.advance(200); return undefined; };
    const l = await go(['--type', 'video', '--id', V(3), '--add', T(2), '--execute'], lost, lostClock);
    assert.equal(item(l, V(3)).outcome, 'OBSERVED_DESIRED_STATE');
    assert.deepEqual(l.json().tagsSeen.materials, [{ id: V(3), read: 1, afterSeconds: 0.2 }]);
    assert.deepEqual(l.json().tagsSeen.readsAfterSeconds, [0.2]);
    assert.equal(Object.hasOwn(l.json(), 'answerShape'), false, 'a lost answer has no shape to report');
    // refused: nothing applied, one read-back, the tags never show
    const refusedClock = fakeClock();
    const refused = fresh({ write: 'refuse' });
    refused.listBroken = () => { refusedClock.advance(200); return undefined; };
    const f = await go(['--type', 'video', '--id', V(3), '--add', T(2), '--execute'], refused, refusedClock);
    assert.equal(item(f, V(3)).outcome, 'FAILED');
    assert.deepEqual(f.json().tagsSeen, { waitsMs: WAITS, readsAfterSeconds: [0.2], materials: [{ id: V(3), read: null, afterSeconds: null }] });
    // no read-back at all: a preview, a wall in the write's answer, nothing to change
    const preview = await go(['--type', 'video', '--id', V(3), '--add', T(2)], fresh());
    assert.equal(preview.json().tagsSeen, undefined);
    const wall = await go(['--type', 'video', '--id', V(3), '--add', T(2), '--execute'], fresh({ write: 'wall' }));
    assert.equal(wall.code, 76);
    assert.equal(wall.json().tagsSeen, undefined);
    const same = await go(['--type', 'video', '--id', V(1), '--add', T(1), '--execute'], fresh());
    assert.equal(item(same, V(1)).outcome, 'NO_CHANGE_NEEDED');
    assert.equal(same.json().tagsSeen, undefined);
    // without a clock of the test's own the command times its reads itself (a monotonic clock): numbers, not null, in the order of the reads
    const own = await go(['--type', 'video', '--id', V(2), '--add', T(2), '--execute'], fresh({ write: 'lag' }));
    assert.equal(own.code, 0, own.err);
    const [first, second] = own.json().tagsSeen.readsAfterSeconds;
    assert.ok(Number.isFinite(first) && Number.isFinite(second) && first >= 0 && second >= first, `${first}, ${second}`);
    assert.equal(own.json().tagsSeen.materials[0].read, 2);
    assert.equal(own.json().tagsSeen.materials[0].afterSeconds, second);
});

test('a batch: tagsSeen gives each material the FIRST read that showed its requested tags — the one shown at once read 1, the slower ones later, the slowest deciding how long the read-back goes on; one that never shows has null; an empty requested set (--clear) is seen when the row shows no tags', async () => {
    const was = () => [video(1, { tags: [T(1)] }), video(2, { tags: [] }), video(3, { tags: [] })];
    const batch = ['--type', 'video', '--id', `${V(1)},${V(2)},${V(3)}`, '--add', T(4), '--execute'];
    // every listing read takes 0.2 s; rounds[k] says which materials the (k+1)-th read-back still shows as they were
    const timed = (state, rounds, clock) => {
        const stale = staleAfterWrite(state, rounds);
        state.listBroken = (type, url) => { clock.advance(200); return stale(type, url); };
    };
    // video 1 at once, video 2 from the third read, video 3 from the seventh
    const clock = fakeClock();
    const state = fresh({ videos: was() });
    timed(state, Array.from({ length: 6 }, (_, k) => ({ ...(k < 2 ? { 1: was()[1] } : {}), 2: was()[2] })), clock);
    const r = await go(batch, state, clock);
    assert.equal(r.code, 0, r.err);
    for (const id of [V(1), V(2), V(3)]) assert.equal(item(r, id).outcome, 'VERIFIED_SUCCESS', id);
    assert.deepEqual(r.waits, WAITS.slice(0, 6));
    assert.equal(writesOf(r).length, 1, 'ONE request for the batch');
    assert.deepEqual(r.json().tagsSeen, {
        waitsMs: WAITS, readsAfterSeconds: [0.2, 2.9, 7.1, 13.3, 23.5, 38.7, 58.9],
        materials: [{ id: V(1), read: 1, afterSeconds: 0.2 }, { id: V(2), read: 3, afterSeconds: 7.1 }, { id: V(3), read: 7, afterSeconds: 58.9 }],
    });
    // video 3 never shows within the nine reads: null for it; the others keep the read that first showed them
    const neverClock = fakeClock();
    const never = fresh({ videos: was() });
    timed(never, Array.from({ length: 9 }, (_, k) => ({ ...(k < 2 ? { 1: was()[1] } : {}), 2: was()[2] })), neverClock);
    const n = await go(batch, never, neverClock);
    assert.equal(n.code, 1);
    assert.equal(item(n, V(3)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(n.json().tagsSeen.readsAfterSeconds, [0.2, 2.9, 7.1, 13.3, 23.5, 38.7, 58.9, 89.1, 119.3]);
    assert.deepEqual(n.json().tagsSeen.materials, [{ id: V(1), read: 1, afterSeconds: 0.2 }, { id: V(2), read: 3, afterSeconds: 7.1 }, { id: V(3), read: null, afterSeconds: null }]);
    // --clear: the requested set is "no tags", seen at the read that shows the row without any (a listing one read late)
    const clearClock = fakeClock();
    const cleared = fresh({ write: 'lag' });
    cleared.listBroken = () => { clearClock.advance(200); return undefined; };
    const c = await go(['--type', 'atlas', '--id', A(1), '--clear', '--execute'], cleared, clearClock);
    assert.equal(c.code, 0, c.err);
    assert.deepEqual(c.json().tagsSeen.materials, [{ id: A(1), read: 2, afterSeconds: 2.9 }]);
});

/** The note a read-back says when it goes on past the shared waits (its first words: each run is counted by them). */
const LONG_WAIT_SAID = /note: the write was answered, but after 4 reads of the listing \(12\.5 s of waiting\) it still shows, for at least one material, the tags from before/g;
const longWaitNotes = (text) => (text.match(LONG_WAIT_SAID) ?? []).length;

test('a read-back that goes on past the shared waits says so ONCE on stderr, as its fourth wait begins: the write was answered, how many more reads and seconds may follow, and that a run stopped then ends with no result (read the material, do not send the write again) — not when the tags show by the fourth read, not for a lag of one read, a preview or a refusal; a hint that ends nothing', async () => {
    // never shown: said once, before the fourth wait, and not again at the four waits after it (what the run had said on stderr is looked at as each wait begins)
    const saidAtWaits = [];
    const ignored = await go(['--type', 'video', '--id', V(3), '--add', T(2), '--execute'], fresh({ write: 'ignored' }), { onSleep: (ms, err) => { saidAtWaits.push(longWaitNotes(err)); } });
    assert.equal(ignored.code, 1);
    assert.equal(item(ignored, V(3)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(saidAtWaits, [0, 0, 0, 1, 1, 1, 1, 1], 'said as the fourth wait begins, and once');
    assert.equal(longWaitNotes(ignored.err), 1);
    assert.deepEqual(ignored.waits, WAITS, 'the reads go on: the note ends nothing');
    assert.equal(ignored.json().tagsSeen.readsAfterSeconds.length, 9);
    const flat = ignored.err.replace(/\s+/g, ' ');
    assert.match(flat, /it still shows, for at least one material, the tags from before \(the listing lags behind a write\)\. Reading on — reads only, the write is not sent again: at most 5 more reads and 105 s more of waiting, 117\.5 s in all\. Stopped now \(Ctrl-C\), the run ends with no result: read the material \(qianchuan material-detail\) before acting, and do not send the write again\./);
    assert.doesNotMatch(ignored.err, /INTERRUPTED/, 'it is no interrupt line');
    // the numbers are the schedules' own: reads and seconds before the fourth wait, and what may follow it
    const shared = READ_BACK_WAITS_MS.reduce((a, b) => a + b, 0) / 1000;
    const all = tagsSet.TAGS_READ_BACK_WAITS_MS.reduce((a, b) => a + b, 0) / 1000;
    assert.ok(flat.includes(`after ${READ_BACK_WAITS_MS.length + 1} reads of the listing (${shared} s of waiting)`) && flat.includes(`at most ${tagsSet.TAGS_READ_BACK_WAITS_MS.length - READ_BACK_WAITS_MS.length} more reads and ${all - shared} s more of waiting, ${all} s in all`));
    // the tags show at read N: said only when the fourth wait was begun, that is from N = 5 on
    for (const [firstRead, said] of [[1, 0], [2, 0], [4, 0], [5, 1], [9, 1]]) {
        const clock = fakeClock();
        const state = fresh();
        shownFromRead(state, 'video', firstRead, clock);
        const r = await go(['--type', 'video', '--id', V(3), '--add', T(2), '--execute'], state, clock);
        assert.equal(r.code, 0, r.err);
        assert.equal(item(r, V(3)).outcome, 'VERIFIED_SUCCESS', `shown at read ${firstRead}`);
        assert.equal(r.json().tagsSeen.readsAfterSeconds.length, firstRead);
        assert.equal(longWaitNotes(r.err), said, `shown at read ${firstRead}`);
    }
    // a batch whose materials never show: said once, not once per material
    const batch = await go(['--type', 'video', '--id', `${V(1)},${V(2)},${V(3)}`, '--add', T(4), '--execute'], fresh({ write: 'ignored' }));
    assert.equal(batch.json().readBack.reads, 9);
    assert.equal(longWaitNotes(batch.err), 1);
    // a lag of one read, a preview, a refused write, a lost answer the listing shows at once: no long wait, nothing said
    for (const [argv, over] of [[['--execute'], { write: 'lag' }], [[], {}], [['--execute'], { write: 'refuse' }], [['--execute'], { write: 'lost' }]]) {
        const r = await go(['--type', 'video', '--id', V(3), '--add', T(2), ...argv], fresh(over));
        assert.equal(longWaitNotes(r.err), 0, `${argv.join(' ')} ${JSON.stringify(over)}`);
        assert.doesNotMatch(r.err, /the write was answered, but after/);
    }
});

test('readBackPause, the read-back\'s pause: every wait goes to ctx.sleep where a test gives one, and is a REAL wait where none is (a real run: bin/dy.mjs gives no ctx.sleep); LONG_WAIT_NOTE goes through ctx.note once, before the fourth wait; one pause per run counts its own waits; no ctx.note breaks nothing', async () => {
    const notes = [];
    const slept = [];
    const pause = tagsSet.readBackPause({ note: (m) => notes.push(m), sleep: async (ms) => { slept.push([ms, notes.length]); } });
    for (const ms of WAITS) await pause(ms);
    assert.deepEqual(slept, WAITS.map((ms, i) => [ms, i < 3 ? 0 : 1]), 'each wait is ctx.sleep\'s, and the note is said before the fourth begins');
    assert.deepEqual(notes, [`note: ${tagsSet.LONG_WAIT_NOTE}`], 'once');
    assert.doesNotMatch(tagsSet.LONG_WAIT_NOTE, /\n/, 'one line');
    // another run's pause counts its own waits: nothing at its first three, the note again at its fourth
    const second = [];
    const again = tagsSet.readBackPause({ note: (m) => second.push(m), sleep: async () => {} });
    for (const ms of WAITS.slice(0, 3)) await again(ms);
    assert.deepEqual(second, [], 'three waits: nothing said');
    await again(WAITS[3]);
    assert.deepEqual(second, [`note: ${tagsSet.LONG_WAIT_NOTE}`], 'its own fourth wait: said for this run too');
    // no ctx.sleep: the wait is a real one (a few milliseconds of the real clock here; the schedule's own waits are seconds)
    const real = tagsSet.readBackPause({ note: () => {} });
    const started = performance.now();
    await real(40);
    assert.ok(performance.now() - started >= 35, `a real wait of 40 ms took ${performance.now() - started} ms`);
    // no ctx.note at all: the fourth wait still waits, and nothing throws
    const quiet = tagsSet.readBackPause({ sleep: async (ms) => { slept.push(ms); } });
    for (const ms of WAITS) await quiet(ms);
    assert.deepEqual(slept.slice(-WAITS.length), WAITS);
});

test('an interrupt during the waits is what it is in every patient read-back: no hook of the run is registered while it waits (the write\'s window closed when its answer came), so bin/dy.mjs\'s generic line is all an interrupt says then — checked at each of the eight waits; while the write is in flight its hook IS there and names the write', async () => {
    const base = interruptRegistry().hooks.length;
    const state = fresh({ write: 'ignored' });
    let inFlight = null;
    state.custom = ({ path: p }) => {
        if (p !== PATHS.update.video) return undefined;
        // what an interrupt that came now would call: the hooks registered since the run began (each says its line synchronously)
        const hooks = interruptRegistry().hooks.slice(base);
        const lines = [];
        for (const hook of hooks) hook({ write: (text) => lines.push(text) });
        inFlight = { hooks: hooks.length, lines };
        return undefined; // and the fake answers as 'ignored' does
    };
    const atWaits = [];
    const onSleep = async (ms) => {
        const lines = [];
        await runInterruptHooks(50, (text) => lines.push(text)); // what bin/dy.mjs runs on a signal, after its generic line
        atWaits.push({ ms, hooks: interruptRegistry().hooks.length - base, lines });
    };
    const r = await go(['--type', 'video', '--id', V(3), '--add', T(2), '--execute'], state, { onSleep });
    assert.equal(r.code, 1);
    assert.equal(item(r, V(3)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(atWaits, WAITS.map((ms) => ({ ms, hooks: 0, lines: [] })), 'at every wait: no hook, nothing said');
    assert.equal(inFlight.hooks, 1, 'the write\'s own window, while it was in flight');
    assert.equal(inFlight.lines.length, 1);
    assert.match(inFlight.lines[0], /^\[INTERRUPTED\] a write request of this run was in flight \(endpoint: update-video-info\)/);
    assert.match(inFlight.lines[0], new RegExp(`it covers 1 target\\(s\\): ${V(3)}\\. This tool made no retry`));
    assert.equal(interruptRegistry().hooks.length, base, 'nothing is left registered after the run');
});

test('READ_BACK_WAITS_MS is unchanged for every other command: material-rename, material-delete, material-tag-create and material-tag-delete, on the same fake 素材库 with a change that never shows, still wait 2.5, 4 and 6 s — no hook of theirs is registered while they wait either, and none of them says the long-wait note', async () => {
    for (const [module, name, argv] of [
        [materialRename, 'material-rename', ['--type', 'video', '--id', V(1), '--to', '测试改名', '--execute']],
        [materialDelete, 'material-delete', ['--type', 'image', '--id', I(1), '--execute']],
        [tagCreate, 'material-tag-create', ['--name', '测试新标签', '--execute']],
        [tagDelete, 'material-tag-delete', ['--name', T(1), '--execute']],
    ]) {
        const base = interruptRegistry().hooks.length;
        const hooksAtWaits = [];
        const r = await goWith(assert, module, name, argv, fresh({ write: 'ignored' }), { onSleep: () => { hooksAtWaits.push(interruptRegistry().hooks.length - base); } });
        assert.equal(r.code, 1, `${name}: ${r.err}`);
        assert.deepEqual(r.waits, READ_BACK_WAITS, `${name}: the shared waits, all of them`);
        assert.deepEqual(hooksAtWaits, [0, 0, 0], name);
        assert.equal(writesOf(r).length, 1, name);
        assert.equal(r.json().tagsSeen, undefined, `${name}: tagsSeen is this command's only`);
        assert.doesNotMatch(r.err, /the write was answered, but after|Reading on — reads only/, `${name}: the long-wait note is this command's only`);
    }
});

test('what is NOT waited for: a change that shows at once (the result carries no reads), a preview, a wall or a login that ends the run, a material the read-back could not find, a tag set that is something else than the one from before', async () => {
    // a change that is visible at once: one read, no wait, and exactly the readBack a single read always printed
    const now = await go(['--type', 'video', '--id', V(2), '--add', T(2), '--execute'], fresh());
    assert.equal(now.code, 0, now.err);
    assert.deepEqual(now.waits, []);
    assert.deepEqual(now.seen, [VIDEO_LIST, TAG_LIBRARY, VIDEO_WRITE, VIDEO_LIST]);
    assert.deepEqual(now.json().readBack, { complete: true, pagesRead: 1, rowsRead: 3, maxPages: 10, notReturned: 0, cut: false });
    assert.equal(Object.hasOwn(now.json().readBack, 'reads'), false);
    // a preview reads before the write only, waits for nothing and has no read-back
    const preview = await go(['--type', 'video', '--id', V(2), '--add', T(2)], fresh({ write: 'lag' }));
    assert.deepEqual(preview.waits, []);
    assert.equal(preview.json().readBack, undefined);
    // a wall and a login in the write's answer end the run with no read-back at all
    const wall = await go(['--type', 'video', '--id', V(2), '--add', T(2), '--execute'], fresh({ write: 'wall' }));
    assert.deepEqual(wall.waits, []);
    assert.equal(wall.json().readBack, undefined);
    const login = await go(['--type', 'video', '--id', V(2), '--add', T(2), '--execute'], fresh({ write: 'login' }));
    assert.deepEqual(login.waits, []);
    // a set that is neither the one from before nor the requested one is an answer: the read-back ends at once — a partial apply, and a write that also dropped the tags
    const partialState = fresh();
    partialState.listBroken = staleAfterWrite(partialState, [{ 0: video(1, { tags: [T(1), T(2)] }) }]);
    const partial = await go(['--type', 'video', '--id', V(1), '--add', `${T(2)},${T(3)}`, '--execute'], partialState);
    assert.equal(partial.code, 1);
    assert.equal(item(partial, V(1)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(partial, V(1)).detail, new RegExp(`a later read shows ${T(1)},${T(2)}, which is neither the previous value \\(${T(1)}\\) nor the requested ${T(1)},${T(2)},${T(3)}`));
    assert.deepEqual(partial.waits, []);
    assert.equal(Object.hasOwn(partial.json().readBack, 'reads'), false);
    assert.deepEqual(partial.json().tagsSeen.materials, [{ id: V(1), read: null, afterSeconds: null }], 'a set other than the requested one is not "the tags seen"');
    const dropped = await go(['--type', 'video', '--id', V(1), '--add', T(2), '--execute'], fresh({ write: 'sideeffect-tags' }));
    assert.notEqual(item(dropped, V(1)).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(dropped.waits, [], 'the row shows no tags, which is not the set it had before (video 1 had one): an answer, not a lag');
    // a material the read-back cannot find is not judged, so it is not waited for — video 3 is not in the window, video 2 shows its new tags
    const goneState = fresh({ videos: [video(1), video(2, { tags: [] }), video(3, { tags: [] })] });
    goneState.listBroken = staleAfterWrite(goneState, [{ 2: null }]);
    const gone = await go(['--type', 'video', '--id', `${V(2)},${V(3)}`, '--add', T(4), '--execute'], goneState);
    assert.equal(gone.code, 1);
    assert.equal(item(gone, V(2)).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(gone, V(3)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(gone, V(3)).detail, /re-read did not return this target/);
    assert.deepEqual(gone.waits, []);
    assert.equal(gone.json().readBack.notReturned, 1);
    assert.equal(Object.hasOwn(gone.json().readBack, 'reads'), false);
});

test('a batch waits while ANY of its materials still shows the tags from before: the one that is visible at once does not end the wait, the slowest decides, and the verdicts stay per material', async () => {
    const was = () => [video(1, { tags: [T(1)] }), video(2, { tags: [] }), video(3, { tags: [] })];
    const batch = ['--type', 'video', '--id', `${V(1)},${V(2)},${V(3)}`, '--add', T(4), '--execute'];
    // whichever material lags, one wait is enough when the next read shows it — the first, a middle one, the last
    for (const lagging of [0, 1, 2]) {
        const state = fresh({ videos: was() });
        state.listBroken = staleAfterWrite(state, [{ [lagging]: was()[lagging] }]);
        const r = await go(batch, state);
        assert.equal(r.code, 0, `material ${lagging + 1} lags: ${r.err}`);
        assert.deepEqual(r.waits, [2500], `material ${lagging + 1} lags`);
        for (const id of [V(1), V(2), V(3)]) assert.equal(item(r, id).outcome, 'VERIFIED_SUCCESS', `${id}, material ${lagging + 1} lags`);
        assert.equal(r.json().readBack.reads, 2, `material ${lagging + 1} lags`);
        assert.equal(writesOf(r).length, 1, 'ONE request for the batch, however many reads it was read back');
        assert.deepEqual(r.seen, [VIDEO_LIST, TAG_LIBRARY, VIDEO_WRITE, VIDEO_LIST, VIDEO_LIST]);
        assert.deepEqual(state.videos.map((x) => x.tags), [[T(1), T(4)], [T(4)], [T(4)]]);
    }
    // the slowest decides: materials 2 and 3 lag, material 3 for one read longer
    const slowest = fresh({ videos: was() });
    slowest.listBroken = staleAfterWrite(slowest, [{ 1: was()[1], 2: was()[2] }, { 2: was()[2] }]);
    const r3 = await go(batch, slowest);
    assert.equal(r3.code, 0, r3.err);
    assert.deepEqual(r3.waits, [2500, 4000]);
    assert.equal(r3.json().readBack.reads, 3);
    // one material that never shows: the others are settled, and the wait for it still goes on to the end — the verdicts differ per material
    const never = fresh({ videos: was() });
    never.listBroken = staleAfterWrite(never, Array.from({ length: 9 }, () => ({ 2: was()[2] })));
    const r4 = await go(batch, never);
    assert.equal(r4.code, 1);
    assert.deepEqual(r4.waits, WAITS);
    assert.equal(r4.json().readBack.reads, 9);
    assert.equal(item(r4, V(1)).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r4, V(2)).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r4, V(3)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.equal(r4.json().platformWrites, 1);
    assert.equal(writesOf(r4).length, 1);
    // a material the read-back cannot find does not end the wait for one that is still pending: video 2 lags for two reads, video 3 is not in the window at all
    const mixed = fresh({ videos: was() });
    mixed.listBroken = staleAfterWrite(mixed, [{ 1: was()[1], 2: null }, { 1: was()[1], 2: null }, { 2: null }]);
    const r5 = await go(batch, mixed);
    assert.deepEqual(r5.waits, [2500, 4000]);
    assert.equal(item(r5, V(2)).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r5, V(3)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(r5, V(3)).detail, /re-read did not return this target/);
    assert.equal(r5.json().readBack.reads, 3);
    assert.equal(r5.json().readBack.notReturned, 1);
});

test('every read of the read-back asks about the targets that were SENT only — a material that needed no change is not looked for again, so the listing is read as far as the last target, not to its end — and a wait changes nothing about that', async () => {
    // page size 1: video 2, video 3, then video 1, which has the tag already (nothing is written for it)
    const order = (over = {}) => fresh({ videos: [video(2, { tags: [] }), video(3, { tags: [] }), video(1, { tags: [T(1)] })], ...over });
    const argv = ['--type', 'video', '--id', `${V(1)},${V(2)},${V(3)}`, '--add', T(1), '--page-size', '1', '--execute'];
    const now = await go(argv, order());
    assert.equal(now.code, 0, now.err);
    assert.equal(item(now, V(1)).outcome, 'NO_CHANGE_NEEDED');
    assert.equal(item(now, V(2)).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(now, V(3)).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(now.json().listing, { found: 3, missing: 0, complete: true, pagesRead: 3, rowsRead: 3 }, 'before the write every id of the run is looked for');
    assert.deepEqual(now.json().readBack, { complete: false, pagesRead: 2, rowsRead: 2, maxPages: 10, notReturned: 0, cut: false }, 'the read-back stops after the two that were sent');
    assert.equal(now.seen.filter((s) => s === VIDEO_LIST).length, 3 + 2);
    assert.deepEqual(now.waits, [], 'the material that needed no change shows the tags it always had: that is no lag, and it is not in the read-back');
    // the same when the write is never shown: nine read-backs, each of two pages
    const never = await go(argv, order({ write: 'ignored' }));
    assert.deepEqual(never.waits, WAITS);
    assert.equal(never.seen.filter((s) => s === VIDEO_LIST).length, 3 + 9 * 2);
    assert.deepEqual(never.json().readBack, { complete: false, pagesRead: 2, rowsRead: 2, maxPages: 10, notReturned: 0, cut: false, reads: 9 });
    assert.deepEqual(never.json().tagsSeen.materials.map((m) => m.id), [V(2), V(3)], 'tagsSeen names the materials the read-back asked about: the two that were sent');
});

test('the readBack of the result is about the LAST read, and says how many reads it took; a read that fails on the way keeps the verdict the write had and the window of the last read that worked', async () => {
    // the list lags, and by the second read-back a fourth material has appeared in it: the window reported is the second read's
    const state = fresh({ videos: [video(1), video(2, { tags: [] }), video(3)] });
    let reads = 0;
    state.listBroken = (type) => {
        if (type !== 'video') return undefined;
        reads += 1;
        if (reads === 2) return { status_code: 0, message: 'success', data: { personalVideos: [video(1), video(2, { tags: [] }), video(3)], total: '3', hasMore: false, isHitWhiteList: false } };
        if (reads === 3) state.videos.push(video(4));
        return undefined;
    };
    const r = await go(['--type', 'video', '--id', V(2), '--add', T(2), '--execute'], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.waits, [2500]);
    assert.deepEqual(r.json().readBack, { complete: true, pagesRead: 1, rowsRead: 4, maxPages: 10, notReturned: 0, cut: false, reads: 2 }, 'four rows: what the second read saw');
    // a material the first read-back could not find (and another that lagged, so the wait went on) is found by the second: what the result counts as not returned is the LAST read's
    const late = fresh({ videos: [video(1), video(2, { tags: [] }), video(3, { tags: [] })] });
    late.listBroken = staleAfterWrite(late, [{ 1: video(2, { tags: [] }), 2: null }]);
    const l = await go(['--type', 'video', '--id', `${V(2)},${V(3)}`, '--add', T(4), '--execute'], late);
    assert.equal(l.code, 0, l.err);
    assert.deepEqual(l.waits, [2500]);
    assert.equal(item(l, V(2)).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(l, V(3)).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(l.json().readBack, { complete: true, pagesRead: 1, rowsRead: 3, maxPages: 10, notReturned: 0, cut: false, reads: 2 });
    // the second read fails (the listing changed shape): the run keeps ACCEPTED_UNVERIFIED and says why; the wait happened, the window is the first read's
    const broken = fresh({ videos: [video(1), video(2, { tags: [] }), video(3)] });
    let n = 0;
    broken.listBroken = (type) => {
        if (type !== 'video') return undefined;
        n += 1;
        if (n === 2) return { status_code: 0, message: 'success', data: { personalVideos: [video(1), video(2, { tags: [] }), video(3)], total: '3', hasMore: false, isHitWhiteList: false } };
        return n === 3 ? { status_code: 0, message: 'success', data: {} } : undefined;
    };
    const b = await go(['--type', 'video', '--id', V(2), '--add', T(2), '--execute'], broken);
    assert.equal(b.code, 1);
    assert.equal(item(b, V(2)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(b, V(2)).detail, /verification read failed: .*SCHEMA_MISMATCH/);
    assert.deepEqual(b.waits, [2500], 'the wait happened, then the read that failed: nothing is read or waited for after it');
    assert.equal(b.json().platformWrites, 1);
    assert.equal(Object.hasOwn(b.json().readBack, 'reads'), false, 'one read worked');
});

test('a write whose answer was lost is not a refusal: the platform may have applied it and shows it a moment later, so it IS waited for — and what the read finds is the verdict (observed, never a success); one write', async () => {
    const state = fresh({ videos: [video(1), video(2), video(3, { tags: [] })] });
    state.custom = ({ path: p, body }) => {
        if (p !== PATHS.update.video) return undefined;
        state.writes.push(p);
        // the platform applies it one read later, and the answer is lost on the way back
        state.pendingApply = () => { state.videos[2].tags = body.video_update_list[0].tags; };
        state.lagReads = 1;
        throw lostConnection();
    };
    const r = await go(['--type', 'video', '--id', V(3), '--add', T(2), '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(item(r, V(3)).outcome, 'OBSERVED_DESIRED_STATE');
    assert.deepEqual(r.waits, [2500]);
    assert.equal(r.json().readBack.reads, 2);
    assert.equal(writesOf(r).length, 1);
    assert.match(r.err, /OUTCOME_UNKNOWN/);
    // a lost answer whose change shows at once is not waited for
    for (const write of ['lost', 'empty']) {
        const now = await go(['--type', 'video', '--id', V(3), '--add', T(2), '--execute'], fresh({ write }));
        assert.equal(item(now, V(3)).outcome, 'OBSERVED_DESIRED_STATE', write);
        assert.deepEqual(now.waits, [], write);
        assert.equal(Object.hasOwn(now.json().readBack, 'reads'), false, write);
    }
});

test('a wall (76) or a login that is gone (77) met by a REPEATED read ends the run there: the verdict the write had is kept, nothing is read or waited for after it, and the write is not repeated', async () => {
    for (const [answer, code, kind] of [[raw({ sent: true, status: 429, text: '{}', headerNames: [] }), 76, 'wall'], [{ status_code: 40101, message: '登录信息已失效，请重新登录' }, 77, 'login']]) {
        const state = fresh({ write: 'ignored' });
        let reads = 0;
        // read 1 is before the write, read 2 the first read-back (still the old tags: it waits), read 3 the second read-back: the wall, the login
        state.listBroken = () => { reads += 1; return reads === 3 ? answer : undefined; };
        const r = await go(['--type', 'video', '--id', V(3), '--add', T(2), '--execute'], state);
        assert.equal(r.code, code, kind);
        assert.equal(r.json().stop.kind, kind);
        assert.equal(item(r, V(3)).outcome, 'ACCEPTED_UNVERIFIED', kind);
        assert.match(item(r, V(3)).detail, /verification read stopped/, kind);
        assert.deepEqual(r.waits, [2500], `${kind}: one wait, then the read that met it — nothing after`);
        assert.equal(writesOf(r).length, 1, kind);
        assert.equal(r.json().platformWrites, 1, kind);
        assert.equal(r.seen.filter((s) => s === VIDEO_LIST).length, 3, `${kind}: the listing before the write and two read-backs`);
        assert.equal(r.seen.at(-1), VIDEO_LIST, kind);
    }
});

test('stillBefore: a read-back is "still before" only when it shows the set the listing showed before the write — not another set, not the requested one, not a material the read could not judge', () => {
    const plan = { id: 'x', tagsTextBefore: 'a', desired: 'a,b' };
    assert.equal(tagsSet.stillBefore(plan, { tagsText: 'a', name: 'n' }), true);
    assert.equal(tagsSet.stillBefore(plan, { tagsText: 'a,b', name: 'n' }), false, 'the requested set: the change shows');
    assert.equal(tagsSet.stillBefore(plan, { tagsText: 'b', name: 'n' }), false, 'something else than the state from before: an answer');
    assert.equal(tagsSet.stillBefore(plan, { tagsText: '', name: 'n' }), false, 'no tags at all is something else than "a"');
    assert.equal(tagsSet.stillBefore(plan, undefined), false, 'a material the read could not judge: waiting does not help it');
    // "no tags" before (a row with no tags key reads so): a read-back that still shows none is the state from before
    assert.equal(tagsSet.stillBefore({ id: 'x', tagsTextBefore: '', desired: 'a' }, { tagsText: '' }), true);
    assert.equal(tagsSet.stillBefore({ id: 'x', tagsTextBefore: '', desired: 'a' }, { tagsText: 'a' }), false);
    // the requested set IS the one from before: nothing to wait for (the command sends no such plan; the predicate does not wait for it either)
    assert.equal(tagsSet.stillBefore({ id: 'x', tagsTextBefore: 'a', desired: 'a' }, { tagsText: 'a' }), false);
    assert.equal(tagsSet.stillBefore({ id: 'x', tagsTextBefore: '', desired: '' }, { tagsText: '' }), false);
    // a plan with no state from before (a material that was not found) is never "still before"
    assert.equal(tagsSet.stillBefore({ id: 'x', desired: 'a' }, { tagsText: 'a' }), false);
    assert.equal(tagsSet.stillBefore({ id: 'x', tagsTextBefore: undefined, desired: 'a' }, { tagsText: '' }), false);
});

test('a wall (76) and a login that is gone (77) in the write\'s answer: INDETERMINATE, no read-back, the run says the write was sent; a request the page could not start is FAILED, notSent', async () => {
    const wall = await go(['--type', 'video', '--id', V(2), '--add', T(2), '--execute'], fresh({ write: 'wall' }));
    assert.equal(wall.code, 76);
    assert.equal(item(wall, V(2)).outcome, 'INDETERMINATE');
    assert.equal(wall.json().stop.requestSent, true);
    assert.equal(wall.factory.sent.at(-1).path, PATHS.update.video, 'nothing was read after the wall');
    const login = await go(['--type', 'atlas', '--id', A(2), '--add', T(2), '--execute'], fresh({ write: 'login' }));
    assert.equal(login.code, 77);
    assert.equal(login.json().stop.kind, 'login');
    const state = fresh({ custom: ({ path: p }) => (p === PATHS.update.video ? raw({ sent: false, error: 'could not create the request: refused by the page' }) : undefined) });
    const notSent = await go(['--type', 'video', '--id', V(2), '--add', T(2), '--execute'], state);
    assert.equal(notSent.code, 1);
    assert.equal(item(notSent, V(2)).outcome, 'FAILED');
    assert.equal(item(notSent, V(2)).notSent, true);
    assert.equal(notSent.json().platformWrites, 0);
});

test('an agreement names ONE material and its final tags, with the approved current tags; the run\'s restore, written as an agreement, is accepted and undoes it — and guards like any other', async () => {
    const file = (targets) => {
        const f = path.join(fs.mkdtempSync(path.join(TMP, 'agreement-')), 'a.json');
        fs.writeFileSync(f, JSON.stringify({ targets }));
        return f;
    };
    const state = fresh();
    const first = await go(['--type', 'video', '--id', V(1), '--add', T(2), '--from', T(1), '--execute'], state);
    assert.equal(first.code, 0, first.err);
    const back = file(first.json().restore.map((x) => ({ id: x.targetId, to: x.to, from: x.from })));
    const undone = await go(['--type', 'video', '--agreement', back, '--execute'], state);
    assert.equal(undone.code, 0, undone.err);
    assert.deepEqual(state.videos[0].tags, [T(1)], 'restored');
    assert.equal(item(undone, V(1)).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(undone.json().restore, [{ targetId: V(1), to: `${T(1)},${T(2)}`, from: T(1) }], 'and that write can be undone the same way');
    const already = await go(['--type', 'video', '--agreement', back, '--execute'], state);
    assert.equal(item(already, V(1)).outcome, 'NO_CHANGE_NEEDED', 'it is already at the requested tags');
    state.videos[0].tags = [T(1), T(4)];
    const stale = await go(['--type', 'video', '--agreement', back, '--execute'], state);
    assert.equal(item(stale, V(1)).outcome, 'STATE_CONFLICT', 'the tags moved meanwhile: not overwritten');
    assert.deepEqual(state.videos[0].tags, [T(1), T(4)]);
    // restoring to "no tags" needs the approved current tags; an agreement with "to": "" and no "from" is a usage error
    const clear = file([{ id: V(2), to: '', from: T(2) }]);
    const cleared = await go(['--type', 'video', '--agreement', clear], fresh({ videos: [video(1), video(2, { tags: [T(2)] })] }));
    assert.equal(cleared.code, 0, cleared.err);
    assert.equal(item(cleared, V(2)).desiredValue, '');
    const bare = await go(['--type', 'video', '--agreement', file([{ id: V(1), to: '' }])], fresh(), { expectMade: 0 });
    assert.equal(bare.code, 2);
    assert.match(bare.err, /an empty "to" \(no tags at all\) is accepted only with the approved current tags/);
    const two = await go(['--type', 'video', '--agreement', file([{ id: V(1), to: 'a' }, { id: V(2), to: 'b' }])], fresh(), { expectMade: 0 });
    assert.equal(two.code, 2);
    const numeric = await go(['--type', 'video', '--agreement', file([{ id: V(1), to: 5 }])], fresh(), { expectMade: 0 });
    assert.match(numeric.err, /"to" must be text/);
    const withFlags = await go(['--type', 'video', '--agreement', back, '--add', T(1)], fresh(), { expectMade: 0 });
    assert.equal(withFlags.code, 2);
    assert.match(withFlags.err, /give --agreement or --id with --add\/--remove\/--set\/--clear\/--from, not both \(--add was given with it\)/);
});

test('a material that is not in the listing is not written: a listing read to its end → not found (FAILED, notSent, unlocated); a bounded scan that did not reach it → blocked', async () => {
    const absent = await go(['--type', 'image', '--id', '1000000000000000999', '--add', T(2), '--execute'], fresh());
    assert.equal(absent.code, 1);
    assert.deepEqual([item(absent, '1000000000000000999').outcome, item(absent, '1000000000000000999').notSent, item(absent, '1000000000000000999').unlocated, item(absent, '1000000000000000999').blocked], ['FAILED', true, true, false]);
    assert.match(item(absent, '1000000000000000999').detail, /is not in the account's image list \(2 rows read\); nothing is sent for it/);
    assert.deepEqual(absent.seen, [`GET ${PATHS.list.image}`], 'no library read for a material that is not there');
    const many = Array.from({ length: 5 }, (_, i) => video(i + 1));
    const bounded = await go(['--type', 'video', '--id', '1000000000000000999', '--add', T(2), '--page-size', '2', '--max-pages', '1', '--execute'], fresh({ videos: many }));
    assert.match(item(bounded, '1000000000000000999').detail, /was not among the 2 rows of the 1 listing page\(s\) read \(the listing has more: raise --max-pages\)/);
    assert.deepEqual([item(bounded, '1000000000000000999').unlocated, item(bounded, '1000000000000000999').blocked], [false, true]);
});

test('material lookups are EXACT: ids that are a prefix, a suffix or a neighbour of another are not that material', async () => {
    const a = video(1, { materialId: '1000000000000000112', itemId: 'vaaaa112' });
    const b = video(2, { materialId: '1000000000000000011', itemId: 'vbbbb011' });
    const c = video(3, { materialId: '1000000000000000110', itemId: 'vcccc110' });
    const r = await go(['--type', 'video', '--id', '1000000000000000011', '--add', T(1), '--execute'], fresh({ videos: [a, b, c] }));
    assert.equal(r.code, 0, r.err);
    assert.equal(JSON.parse(writesOf(r)[0].body).video_update_list[0].video_id, 'vbbbb011');
    for (const wrong of ['100000000000000001', '10000000000000000112', '112', '1000000000000000113']) {
        const miss = await go(['--type', 'video', '--id', wrong, '--add', T(1), '--execute'], fresh({ videos: [a, b, c] }));
        assert.equal(item(miss, wrong).outcome, 'FAILED', wrong);
        assert.deepEqual(writesOf(miss), [], wrong);
    }
});

test('a row whose tags are not what the page shows (a list of names) ends the run before any write: SCHEMA_MISMATCH — null and a missing key are "no tags"', async () => {
    for (const tags of ['x', 5, {}, [1], [''], [null], [{ tagId: '9', tagName: '测试' }], ['甲', 7]]) {
        const state = fresh({ videos: [video(1, { tags })] });
        const r = await go(['--type', 'video', '--id', V(1), '--add', T(2), '--execute'], state);
        assert.equal(r.code, 1, JSON.stringify(tags));
        assert.match(r.err, /SCHEMA_MISMATCH/, JSON.stringify(tags));
        assert.deepEqual(state.writes, [], JSON.stringify(tags));
    }
    const nul = await go(['--type', 'video', '--id', V(1), '--add', T(2), '--execute'], fresh({ videos: [video(1, { tags: null })] }));
    assert.equal(nul.code, 0, nul.err);
    assert.equal(item(nul, V(1)).outcome, 'VERIFIED_SUCCESS');
});

test('a read-back that cannot read the tags (the row changed shape after the write) leaves the outcome the send gave it, and says why', async () => {
    const state = fresh();
    let reads = 0;
    state.listBroken = (type) => {
        if (type !== 'video') return undefined;
        reads += 1;
        return reads < 2 ? undefined : { status_code: 0, message: 'success', data: { personalVideos: [video(2, { tags: 'oops' })], total: '1', hasMore: false } };
    };
    const r = await go(['--type', 'video', '--id', V(2), '--add', T(2), '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(item(r, V(2)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(r, V(2)).detail, /verification read failed: .*SCHEMA_MISMATCH/);
    assert.equal(r.json().platformWrites, 1);
    assert.deepEqual(r.waits, [], 'the very first read-back failed: no wait');
});

test('a listing that changed shape ends the run before any write — in a preview too: exit 1, transport closed, nothing sent', async () => {
    for (const type of ['video', 'image', 'atlas']) {
        for (const execute of [[], ['--execute']]) {
            const state = fresh({ listBroken: () => ({ status_code: 0, message: 'success', data: {} }) });
            const r = await go(['--type', type, '--id', type === 'video' ? V(2) : type === 'image' ? I(2) : A(2), '--add', T(2), ...execute], state);
            assert.equal(r.code, 1, `${type} ${execute.join('')}`);
            assert.match(r.err, /SCHEMA_MISMATCH/, type);
            assert.deepEqual(state.writes, [], type);
        }
    }
    const badLib = fresh({ tagBroken: () => ({ status_code: 0, message: 'success', data: { tags: [{ tagId: '1' }], total: '1' } }) });
    const r = await go(['--type', 'video', '--id', V(2), '--add', T(2), '--execute'], badLib);
    assert.equal(r.code, 1);
    assert.match(r.err, /tags row 0: "tagName" is missing or not text/);
    assert.deepEqual(badLib.writes, []);
});

test('usage errors come before anything is made or sent: no transport, no request — every one exits 2 (--aavid is checked first)', async () => {
    const f = path.join(fs.mkdtempSync(path.join(TMP, 'agreement-')), 'a.json');
    fs.writeFileSync(f, JSON.stringify({ targets: [{ id: V(1), to: 'a' }] }));
    const cases = [
        [['--id', V(1), '--add', 'a'], '--type must be video, image or atlas'], [['--type', 'video', '--add', 'a'], '--id is required'], [['--type', 'video', '--id', V(1)], 'say what to do with the tags'],
        [['--type', 'video', '--id', V(1), '--add', 'a', '--set', 'b'], 'one mode per run'],
        [['--type', 'video', '--id', `${V(1)},${V(2)}`, '--set', 'a'], 'several materials'],
        [['--type', 'video', '--agreement', '/nonexistent.json'], 'cannot read --agreement'],
        [['--type', 'video', '--id', V(1), '--add', 'a', '--page-size', '51'], '--page-size must be at most 50'], [['--type', 'video', '--id', V(1), '--add', 'a', '--max-pages', '0'], 'positive integer'],
        [['--type', 'video', '--id', V(1), '--add', 'a', '--out', '/nonexistent-dir-for-test/out.json'], 'the directory /nonexistent-dir-for-test does not exist'],
        [['--type', 'video', '--id', V(1), '--add', 'a', '--transport', 'http'], '--transport http is not available for this write command'],
        [['--type', 'video', '--id', V(1), '--add', 'a', '--aavid', 'abc'], '--aavid must be digits'], [['--aavid', 'abc'], '--aavid must be digits'],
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

test('--help says what the command is: the modal\'s request, the whole-list semantics, the 10-tag limit, the modes, and where what has really been run is told', () => {
    assert.match(tagsSet.help, /^dy qianchuan material-tags-set — .*\(WRITE: a preview unless --execute\)/);
    for (const text of [/update-video-info/, /update-atlas-info/, /skip_empty_tags: false/, /tags is the material's WHOLE new/, /at most 10/, /--add/, /--remove/, /--set/, /--clear/, /--from/, /--agreement/,
        /evidence grade B/, /source header and in\s+docs\/VALIDATION\.md/, /--transport http is refused/, /The 图文 listing this reads answered on the real account on 2026-10-01/, /Restore: each entry of the run's/]) {
        assert.match(tagsSet.help, text);
    }
    assert.doesNotMatch(tagsSet.help, /STAGED/);
    // the transport block of a write names only what a write has: page, http refused — no http session options that mean nothing here
    assert.match(tagsSet.help, /--transport <t>\s+page \(the only one a write has\)/);
    assert.match(tagsSet.help, /http is refused for this command/);
    assert.doesNotMatch(tagsSet.help, /--session-file|--session-from|http — sent by this process/);
    assert.match(tagsSet.help, /--expect-shop-id/, 'the identity precheck options are still documented');
});

test('--help says what the read-back does: the list lags, so it is read again after this command\'s own waits (2.5, 4, 6, 10, 15, 20, 30, 30 s) while a material still shows its old tags — reads only, the write is never repeated, a refused write is not waited for — the result says how many reads it took and when the tags were seen, an interrupt in the waits is the generic one, the 12.5 s of the real run is told as history; nothing of "an immediate read-back" is left', () => {
    const flat = tagsSet.help.replace(/\s+/g, ' ');
    assert.match(flat, /The lists lag behind a write \(the page itself waits 2 s before it refreshes its own\), so while the read-back still shows, for any of the materials, the tags it had before the write/);
    assert.match(flat, /the listing is read again after each of this command's own waits, 2\.5, 4, 6, 10, 15, 20, 30 and 30 s \(at most 9 reads, 117\.5 s of waiting: a tag that shows within about two minutes is verified; the other commands that read back this way wait 2\.5, 4 and 6 s\) — reads only: the write is never repeated, and a write the platform refused is not waited for/);
    assert.match(flat, /A material that still shows its old tags after that is ACCEPTED_UNVERIFIED: read it again with qianchuan material-detail \(the same listing: no fresher read of one material is known\) before acting, and do not send the write again/);
    assert.match(flat, /and, when it took more than one read, how many \(reads\); tagsSeen says when the reads were made — readsAfterSeconds: per read, the seconds from the end of the write request \(its answer, or the end of the wait for a lost one\) to that read's listing/);
    assert.match(flat, /per material, at which read and after how many seconds its requested tags were first seen \(read, afterSeconds; null: not seen\)/);
    assert.match(flat, /\(read, afterSeconds; null: not seen\); waitsMs repeats this command's waits \(ms\)/, 'every field of tagsSeen is named');
    assert.match(flat, /An interrupt \(Ctrl-C\) during the waits ends the run as in any read-back: the generic \[INTERRUPTED\] line, exit 130, no result/);
    assert.match(flat, /When the read-back goes on past the first three waits, it says so once on stderr as the fourth begins: the write was answered, how many more reads and seconds may follow, and what to do if the run is stopped then/);
    assert.match(flat, /The one real tag write \(2026-10-01\) was read back with the 2\.5, 4 and 6 s waits and ended ACCEPTED_UNVERIFIED: the listing did not show its tag within those 4 reads \(12\.5 s in all; a raw read minutes after it did\)\. The longer waits came after that run and have not been run against the platform yet/);
    assert.match(flat, /because the listing did not show the tag within the 2\.5, 4 and 6 s waits it had then/);
    assert.doesNotMatch(flat, /immediate read-back|does not sleep|refreshes its own list 2 s after/);
    assert.doesNotMatch(flat, /read again after 2\.5 s, 4 s and 6 s|later than these waits cover|within the waits above/, 'the old schedule is not offered as this command\'s');
    // the numbers the help gives are the schedule's own
    const waits = tagsSet.TAGS_READ_BACK_WAITS_MS.map((ms) => ms / 1000);
    assert.ok(flat.includes(`${waits.slice(0, -1).join(', ')} and ${waits.at(-1)} s (at most ${waits.length + 1} reads, ${waits.reduce((a, b) => a + b, 0)} s of waiting`), 'the help\'s schedule, read count and total are the constant\'s');
});

test('tag names that are prototype keys are just names: constructor, __proto__ and toString are added, read and removed like any other', async () => {
    const names = ['constructor', '__proto__', 'toString'];
    const lib = names.map((tagName, i) => tagRow(i + 1, { tagName }));
    const state = fresh({ tags: lib, videos: [video(1), video(2, { tags: ['constructor'] })] });
    const r = await go(['--type', 'video', '--id', V(1), '--add', names.join(','), '--execute'], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(JSON.parse(writesOf(r)[0].body).video_update_list[0].tags, names);
    assert.equal(item(r, V(1)).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(state.videos[0].tags, names);
    const rm = await go(['--type', 'video', '--id', V(2), '--remove', 'constructor', '--execute'], state);
    assert.equal(item(rm, V(2)).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(state.videos[1].tags, []);
    const stranger = await go(['--type', 'video', '--id', V(1), '--add', 'hasOwnProperty', '--execute'], freshState({ tags: lib, videos: [video(1)] }));
    assert.equal(item(stranger, V(1)).outcome, 'FAILED', 'an inherited property name is not a library tag: blocked');
    assert.match(item(stranger, V(1)).detail, /not in the library/);
});

test('a material whose listing row has NO tags key is read as "no tags" for an --add or --set — and the run says, in a preview as well as when it writes, what has been seen of tags in a listing (one image row, 2026-10-01; nothing for video and atlas rows), so that a write would REPLACE what the material really has if the listing leaves its tags out; a row with the key, and a caller who vouches with --from, are not told', async () => {
    const bare = await go(['--type', 'video', '--id', V(2), '--add', T(2), '--execute'], fresh());
    assert.equal(bare.code, 0, bare.err);
    assert.match(bare.err, /note: 1 material\(s\) carry no "tags" key in the listing, which is read as "no tags"/);
    assert.match(bare.err, /this write REPLACES the tags the material really has/);
    // what has been seen is said as it is (an image row with tags, which carried the key), not "never seen" — on stderr and in the result
    assert.match(bare.err, /which is read as "no tags" — an image row with tags was seen on 2026-10-01 \(tags: \[names\]\); nothing is known for video and atlas rows — so if this listing leaves them out this write REPLACES/);
    assert.match(bare.json().tagsKeyNote, /an image row with tags was seen on 2026-10-01 \(tags: \[names\]\); nothing is known for video and atlas rows/);
    assert.doesNotMatch(bare.err + bare.out, /no listing answer has (ever )?been seen with tags/);
    assert.equal(bare.json().materials[0].tagsKey, 'absent');
    assert.match(bare.json().tagsKeyNote, /carry no "tags" key in the listing/, 'the result carries the note too: stderr is not always read');
    const keyed = await go(['--type', 'video', '--id', V(3), '--add', T(2), '--execute'], fresh());
    assert.doesNotMatch(keyed.err, /carry no "tags" key/);
    assert.equal(keyed.json().materials[0].tagsKey, 'present');
    assert.equal(keyed.json().tagsKeyNote, undefined);
    // a preview says it too: the risk is known before --execute
    const preview = await go(['--type', 'video', '--id', V(2), '--add', T(2)], fresh());
    assert.equal(preview.code, 0, preview.err);
    assert.match(preview.err, /note: 1 material\(s\) carry no "tags" key in the listing, which is read as "no tags"/);
    assert.match(preview.err, /if this listing leaves them out this write REPLACES the tags the material really has/);
    assert.equal(preview.json().materials[0].tagsKey, 'absent');
    assert.match(preview.json().tagsKeyNote, /carry no "tags" key in the listing/);
    assert.equal(preview.json().platformWrites, 0);
    const setPreview = await go(['--type', 'image', '--id', I(2), '--set', T(2)], fresh());
    assert.match(setPreview.err, /carry no "tags" key/);
    const batch = await go(['--type', 'video', '--id', `${V(1)},${V(2)},${V(3)}`, '--add', T(4), '--execute'], fresh());
    assert.match(batch.err, /note: 1 material\(s\) carry no "tags" key/, 'counted over the batch: only video 2 has no key');
    // the caller said what the material has ("" = none): nothing to warn about
    const vouched = await go(['--type', 'video', '--id', V(2), '--add', T(2), '--from', '', '--execute'], fresh());
    assert.equal(vouched.code, 0, vouched.err);
    assert.doesNotMatch(vouched.err, /carry no "tags" key/);
    assert.equal(vouched.json().tagsKeyNote, undefined);
    // a keyless row that a --remove would have to read is refused with its own reason, not warned about
    const nothing = await go(['--type', 'video', '--id', V(2), '--remove', T(4), '--execute'], fresh());
    assert.equal(item(nothing, V(2)).outcome, 'FAILED');
    assert.equal(item(nothing, V(2)).blocked, true);
    assert.equal(nothing.json().tagsKeyNote, undefined, 'the block carries the reason; the note is for a write that goes out');
});

test('a read-back listing that is cut at --max-pages before it finds the material says so: readBack in the result (cut: true) and a note — "re-read did not return this target" alone reads as a failed write', async () => {
    const many = () => Array.from({ length: 6 }, (_, i) => video(i + 1)); // fresh rows for every run: the fake platform edits the row objects it holds
    const state = fresh({ videos: many() });
    let reads = 0;
    state.listBroken = (type) => {
        if (type !== 'video') return undefined;
        reads += 1;
        // the first read (before the write) is the fake's own; the read-back is a page without the material that says there is more
        return reads < 2 ? undefined : { status_code: 0, message: 'success', data: { personalVideos: [video(5), video(6)], total: '6', hasMore: true, isHitWhiteList: false } };
    };
    const r = await go(['--type', 'video', '--id', V(1), '--add', T(2), '--page-size', '2', '--max-pages', '1', '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(item(r, V(1)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(r, V(1)).detail, /re-read did not return this target/);
    assert.deepEqual(r.waits, [], 'a material the read-back did not reach cannot be judged: waiting does not help it');
    assert.deepEqual(r.json().readBack, { complete: false, pagesRead: 1, rowsRead: 2, maxPages: 1, notReturned: 1, cut: true });
    assert.match(r.json().readBackNote, /the read-back listing was cut at --max-pages \(1 page, 2 rows\) without reaching its end/);
    assert.match(r.json().readBackNote, /raise --max-pages/);
    assert.match(r.err, /the read-back listing was cut at --max-pages/);
    // a read-back that finds the material is not "cut", whatever else the listing holds; a preview has no read-back
    const ok = await go(['--type', 'video', '--id', V(1), '--add', T(2), '--page-size', '2', '--max-pages', '1', '--execute'], fresh({ videos: many() }));
    assert.equal(ok.code, 0, ok.err);
    assert.deepEqual(ok.json().readBack, { complete: false, pagesRead: 1, rowsRead: 2, maxPages: 1, notReturned: 0, cut: false });
    assert.equal(ok.json().readBackNote, undefined);
    const preview = await go(['--type', 'video', '--id', V(1), '--add', T(2), '--page-size', '2', '--max-pages', '1'], fresh({ videos: many() }));
    assert.equal(preview.json().readBack, undefined);
});

test('a batch write keeps ONE restore entry per material whose tags were read, and the run says a batch cannot be undone in one request: the agreement of this command names one material, so the way back is one run per entry', async () => {
    // every row of this batch carries the tags key (video 2 an empty list), so every baseline was READ
    const state = fresh({ videos: [video(1, { tags: [T(1)] }), video(2, { tags: [] }), video(3, { tags: [] })] });
    const r = await go(['--type', 'video', '--id', `${V(1)},${V(2)},${V(3)}`, '--add', T(4), '--execute'], state);
    assert.equal(r.code, 0, r.err);
    assert.equal(r.json().restore.length, 3, 'all three were written: none of them had the tag');
    assert.match(r.json().restoreNote, /one material per run/);
    assert.match(r.json().restoreNote, /agreement of this command names ONE material/);
    // and that is what really happens: an agreement with two entries is a usage error, one entry undoes one material
    const file = (targets) => {
        const f = path.join(fs.mkdtempSync(path.join(TMP, 'agreement-')), 'a.json');
        fs.writeFileSync(f, JSON.stringify({ targets }));
        return f;
    };
    const entries = r.json().restore.map((x) => ({ id: x.targetId, to: x.to, from: x.from }));
    const two = await go(['--type', 'video', '--agreement', file(entries)], fresh(), { expectMade: 0 });
    assert.equal(two.code, 2);
    assert.match(two.err, /the agreement lists 3 targets; this write takes at most 1/);
    for (const entry of entries) {
        const back = await go(['--type', 'video', '--agreement', file([entry]), '--execute'], state);
        assert.equal(back.code, 0, back.err);
        assert.equal(item(back, entry.id).outcome, 'VERIFIED_SUCCESS');
    }
    assert.deepEqual(state.videos.map((x) => x.tags), [[T(1)], [], []], 'all restored, one run each');
    // a single material has nothing to explain
    const single = await go(['--type', 'video', '--id', V(3), '--add', T(4), '--execute'], fresh());
    assert.equal(single.json().restoreNote, undefined);
    assert.match(tagsSet.help, /one run per material/i);
});

test('a restore entry is offered only for a baseline that was READ or that the caller approved (--from): a row with no tags key and no --from is written on an assumption ("no tags" is the listing\'s silence, not its word), so it keeps no entry — the entry would clear tags nobody read — and the run says which materials have none, and why', async () => {
    const UNKNOWN = '(unknown: the listing row has no "tags" key)';
    // V(2), I(2) and A(2) have no tags key in fresh(); V(3) has an empty list (the key is there)
    for (const [type, id, argv] of [['video', V(2), ['--add', T(2)]], ['image', I(2), ['--set', `${T(2)},${T(3)}`]], ['atlas', A(2), ['--add', T(4)]], ['video', V(2), ['--add', T(2), '--remove', T(1)]]]) {
        const label = `${type} ${argv.join(' ')}`;
        const r = await go(['--type', type, '--id', id, ...argv, '--execute'], fresh());
        assert.equal(r.code, 0, `${label}: ${r.err}`);
        assert.equal(item(r, id).outcome, 'VERIFIED_SUCCESS', label);
        assert.deepEqual(r.json().restore, [], `${label}: no entry that would clear tags the run never read`);
        assert.equal(item(r, id).restore, null, `${label}: the base's "no way back known"`);
        assert.equal(item(r, id).currentValue, UNKNOWN, `${label}: the item says what it read: nothing that was a value`);
        assert.match(r.json().restoreNote, new RegExp(`no restore entry is offered for ${id}: its listing row carried no "tags" key, so what the material had before the write was not read`), label);
        assert.match(r.json().restoreNote, /--clear with --from "<the tags this run wrote>" takes the new ones off/, label);
        assert.match(r.err, /no restore entry is offered for them/, `${label}: the note before the write says so too`);
        assert.equal(r.json().platformWrites, 1, label);
    }
    // a preview says it as well, in the same note (there is no restore to print before a write)
    const preview = await go(['--type', 'video', '--id', V(2), '--add', T(2)], fresh());
    assert.match(preview.err, /no restore entry is offered for them/);
    assert.match(preview.json().tagsKeyNote, /no restore entry is offered for them/);
    assert.equal(preview.json().restoreNote, undefined, 'nothing was written, so nothing is said about a restore');
    // the row says what it has (the key is there, even an empty list): the baseline was read, the entry is offered and undoes the write
    for (const [type, id, argv, to] of [['video', V(3), ['--add', T(2)], ''], ['video', V(1), ['--add', T(2)], T(1)], ['image', I(1), ['--remove', T(1)], `${T(1)},${T(2)}`]]) {
        const state = fresh();
        const r = await go(['--type', type, '--id', id, ...argv, '--execute'], state);
        assert.equal(r.code, 0, r.err);
        assert.equal(r.json().restore.length, 1, `${type} ${id}`);
        assert.equal(r.json().restore[0].to, to, `${type} ${id}`);
        assert.equal(r.json().restoreNote, undefined, `${type} ${id}: nothing to explain`);
        assert.equal(r.json().tagsKeyNote, undefined);
        assert.notEqual(item(r, id).currentValue, UNKNOWN);
    }
    // the caller approves the baseline with --from: "" is "it has none" — the entry is offered, and the run does not warn
    const vouched = await go(['--type', 'video', '--id', V(2), '--add', T(2), '--from', '', '--execute'], fresh());
    assert.equal(vouched.code, 0, vouched.err);
    assert.deepEqual(vouched.json().restore, [{ targetId: V(2), to: '', from: T(2) }]);
    assert.equal(vouched.json().restoreNote, undefined);
    assert.doesNotMatch(vouched.err, /no restore entry/);
    // and that entry, written as an agreement, is the way back (the material had none: "to" is empty and needs the approved tags)
    const dir = fs.mkdtempSync(path.join(TMP, 'agreement-'));
    const back = path.join(dir, 'a.json');
    fs.writeFileSync(back, JSON.stringify({ targets: vouched.json().restore.map((x) => ({ id: x.targetId, to: x.to, from: x.from })) }));
    const state = fresh();
    await go(['--type', 'video', '--id', V(2), '--add', T(2), '--from', '', '--execute'], state);
    const undone = await go(['--type', 'video', '--agreement', back, '--execute'], state);
    assert.equal(undone.code, 0, undone.err);
    assert.deepEqual(state.videos[1].tags, [], 'the way back');
    // a batch: only the rows whose baseline was read have an entry; the note names the rows that have none, together with the batch note
    const batch = await go(['--type', 'video', '--id', `${V(1)},${V(2)},${V(3)}`, '--add', T(4), '--execute'], fresh());
    assert.equal(batch.code, 0, batch.err);
    assert.deepEqual(batch.json().restore.map((x) => x.targetId), [V(1), V(3)]);
    assert.equal(item(batch, V(2)).restore, null);
    assert.match(batch.json().restoreNote, /one material per run/);
    assert.match(batch.json().restoreNote, new RegExp(`no restore entry is offered for ${V(2)}: `));
    assert.doesNotMatch(batch.json().restoreNote, new RegExp(`${V(1)}|${V(3)}`), 'the rows that have an entry are not named');
    // a keyless row that is not written (--remove / --clear are refused for it) has nothing to restore and nothing to explain
    const refused = await go(['--type', 'video', '--id', V(2), '--clear', '--execute'], fresh());
    assert.equal(refused.json().restoreNote, undefined);
    assert.deepEqual(refused.json().restore, []);
    // a write that fails has no restore either way; the base does not offer one for a refused write
    const failed = await go(['--type', 'video', '--id', V(2), '--add', T(2), '--execute'], fresh({ write: 'refuse' }));
    assert.equal(failed.json().restoreNote, undefined, 'nothing was written, so nothing is said');
    // the help says it where it says what a row without a tags key does
    assert.match(tagsSet.help.replace(/\s+/g, ' '), /a write to it has NO restore entry \(restoreNote names it\) unless --from approved a baseline: an entry that says "no tags" would clear tags nobody read/);
});

// =====================================================================================================================
// 计划内达人主页视频打标签（--plan 模式）与严格写后读回校验测试（全部 ID、标题、标签名均为编造数据）

const PLAN_DETAIL_PATH = '/ad/api/creation/v1/ad/ad-detail-plus';
const PLAN_LIST_PATH = tagsSet.PLAN_MATERIAL_LIST_PATH;
const LIVE_PLAN_ID = '7000000000000000001';
const PROD_PLAN_ID = '7000000000000000002';
const AWEME_UID = '9000000000000000001';
const PM = (n) => String(7100000000000000100n + BigInt(n));
const PV = (n) => `v0300fg10000tplan${n}abcdefghijklm`;
const PITEM = (n) => String(7200000000000000100n + BigInt(n));
const planWritesOf = (r) => r.factory.sent.filter((s) => s.path === PATHS.update.video);

/** 构造一条编造的计划内达人主页视频行状态（用于模拟 POST material/list-required）。 */
function planVideoFixture(n, over = {}) {
    return {
        materialId: PM(n),
        videoId: PV(n),
        awemeItemId: PITEM(n),
        title: `测试达人主页视频${n}`,
        tags: [],
        hasTagsDim: true,
        ...over,
    };
}

/** 将内部视频状态序列化为真实抓取形态的 SophonX dimensions 行。 */
function toPlanListRow(v) {
    const playObj = {
        ...(v.videoId === null ? {} : { VideoId: v.videoId }),
        AwemeItemId: Number(v.awemeItemId),
        Title: v.title,
        VideoDuration: 15.5,
        CreateTime: '2026-12-01 12:00:00',
    };
    const playStr = JSON.stringify(playObj).replace(/"AwemeItemId":\d+/, `"AwemeItemId":${v.awemeItemId}`);
    const dimensions = {
        materialId: { value: v.materialId, valueStr: v.materialId },
        roi2MaterialStatus: { value: '1', valueStr: '投放中' },
        roi2MaterialVideoType: { value: '2', valueStr: '自选投放视频' },
        roi2MaterialVideoName: { value: v.title, valueStr: v.title },
        roi2MaterialVideoPlayInfo: { value: playStr, valueStr: '' },
        roi2MaterialShowStatus: { value: '1', valueStr: '正常' },
        roi2MaterialShowStatusReason: { value: 'null', valueStr: '' },
        roi2MaterialUploadTime: { value: '2026-12-01 12:00:00', valueStr: '2026-12-01 12:00:00' },
        ...(v.hasTagsDim ? {
            materialTagList: v.rawTagDim !== undefined
                ? v.rawTagDim
                : { value: JSON.stringify(v.tags), valueStr: v.tags.length ? v.tags.join('、') : '[]' },
        } : {}),
    };
    return { dimensions, metrics: { statCostForRoi2: { value: 0, valueStr: '0.00' } } };
}

/** 构造模拟的 ad-detail-plus 计划详情响应（编造字段）。 */
function planDetailAnswer({
    id = LIVE_PLAN_ID,
    marGoal = 2,
    smartBidType = 0,
    awemeId = AWEME_UID,
    adDeliveryType = 1,
    adlabScene = 0,
    name = '测试全域计划',
} = {}) {
    return {
        status_code: 0,
        message: 'success',
        data: {
            adDetailInfo: {
                id,
                name,
                adOptType: 0,
                marGoal,
                smartBidType,
                adDeliveryType,
                adDeliveryName: adDeliveryType === 4 ? '已删除' : '投放中',
                adlabScene,
                overallRoiCostItems: [],
            },
            boundUser: awemeId === null ? [] : [{ id: awemeId, name: '测试达人账号' }],
        },
    };
}

/**
 * 构造计划模式测试状态：素材库 videos 置空（证明不依赖素材库），所有计划视频仅存在于
 * `ad-detail-plus` + `POST /ad/api/pmc/v1/uni-promotion/material/list-required`。
 * `planWriteMode` 支持：'ok' | 'ignored' | 'lag' | 'partial-ignored' | 'wrong-tags' | 'sideeffect-name' | 'refuse' | 'lost' | 'wall' | 'login'。
 */
function freshPlanState({
    plan = {},
    planVideos = [planVideoFixture(1, { tags: [] }), planVideoFixture(2, { tags: [T(1)] })],
    tags = LIB,
    planWriteMode = 'ok',
    planListOverride = null,
    shop = undefined,
} = {}) {
    const planInfo = { id: LIVE_PLAN_ID, marGoal: 2, smartBidType: 0, awemeId: AWEME_UID, ...plan };
    const state = freshState({ videos: [], images: [], atlases: [], tags, shop });
    state.planVideos = planVideos;
    state.planListCalls = [];
    state.planDetailCalls = [];
    let pendingApply = null;
    let lagReads = 0;
    const tick = () => {
        if (!pendingApply) return;
        if (lagReads > 0) lagReads -= 1;
        else { pendingApply(); pendingApply = null; }
    };
    state.custom = ({ path: p, method, url, body }) => {
        if (p === PLAN_DETAIL_PATH) {
            state.planDetailCalls.push({ method, query: Object.fromEntries(url.searchParams) });
            return planDetailAnswer({ ...planInfo, id: url.searchParams.get('adid') });
        }
        if (p === PLAN_LIST_PATH) {
            tick();
            const callIndex = state.planListCalls.length + 1;
            state.planListCalls.push({ method, query: Object.fromEntries(url.searchParams), body });
            if (planListOverride) {
                const custom = planListOverride({ callIndex, url, body, planVideos: state.planVideos });
                if (custom !== undefined) return custom;
            }
            const limit = body?.PageParams?.Limit ?? 50;
            const offset = body?.PageParams?.Offset ?? 0;
            const slice = state.planVideos.slice(offset, offset + limit).map(toPlanListRow);
            return {
                status_code: 0,
                message: 'success',
                data: { statsData: { rows: slice, totals: {}, totalCount: state.planVideos.length } },
            };
        }
        if (p === PATHS.update.video) {
            state.bodies.push({ kind: 'update', type: 'video', body });
            state.writes.push(p);
            if (planWriteMode === 'wall') return raw({ sent: true, status: 429, text: '{}', headerNames: [] });
            if (planWriteMode === 'login') return { status_code: 40101, message: '登录信息已失效，请重新登录' };
            if (planWriteMode === 'refuse') return { status_code: 40001, message: `操作失败 ${state.shop ?? SHOP}` };
            const apply = () => {
                for (const el of body.video_update_list) {
                    const row = state.planVideos.find((v) => v.materialId === el.material_id && v.videoId === el.video_id);
                    if (!row) continue;
                    if (planWriteMode === 'ignored') continue;
                    if (planWriteMode === 'partial-ignored' && el.material_id === PM(2)) continue;
                    if (planWriteMode === 'wrong-tags') {
                        row.tags = [T(5)];
                        continue;
                    }
                    row.tags = [...el.tags];
                    if (planWriteMode === 'sideeffect-name') row.title = `${row.title}（被动过）`;
                }
            };
            if (planWriteMode === 'lag') {
                pendingApply = apply;
                lagReads = 1;
            } else {
                apply();
            }
            if (planWriteMode === 'lost') throw lostConnection();
            return { status_code: 0, message: 'success', data: {} };
        }
        return undefined;
    };
    return state;
}

test('plan mode specOf: supports --plan with --id / --material-id / --video-id / --agreement, and explicitly rejects missing --plan or invalid combinations (exit 2)', () => {
    // 缺 --type 时，有 --plan 自动默认 video
    assert.deepEqual(
        tagsSet.specOf({ plan: LIVE_PLAN_ID, id: PM(1), add: 'a' }),
        { type: 'video', planId: LIVE_PLAN_ID, ids: [PM(1)], mode: 'add', add: ['a'], remove: [], set: [], from: null },
    );
    assert.deepEqual(
        tagsSet.specOf({ plan: LIVE_PLAN_ID, type: 'video', 'material-id': PM(1), 'video-id': PV(1), set: 'a,b' }),
        { type: 'video', planId: LIVE_PLAN_ID, ids: [PM(1)], videoId: PV(1), mode: 'set', add: [], remove: [], set: ['a', 'b'], from: null },
    );
    assert.deepEqual(
        tagsSet.specOf({ plan: LIVE_PLAN_ID, 'video-id': PV(1), clear: true }),
        { type: 'video', planId: LIVE_PLAN_ID, ids: [], videoId: PV(1), mode: 'clear', add: [], remove: [], set: [], from: null },
    );
    // 缺少 --plan 时显式拒绝 --video-id / --material-id（无法定位写后读回源）
    for (const [opts, expected] of [
        [{ 'video-id': PV(1), add: 'a' }, '--video-id requires --plan <planId>'],
        [{ 'material-id': PM(1), add: 'a' }, '--material-id requires --plan <planId>'],
        [{ 'video-id': PV(1), 'material-id': PM(1), add: 'a' }, '--video-id requires --plan <planId>'],
        [{ type: 'video', 'video-id': PV(1), 'material-id': PM(1), add: 'a' }, '--video-id requires --plan <planId>'],
        [{ plan: '', id: PM(1), add: 'a' }, '--plan needs a plan id'],
        [{ plan: 'abc', id: PM(1), add: 'a' }, '--plan: "abc" is not an id'],
        [{ plan: '007', id: PM(1), add: 'a' }, 'no leading zeros'],
        [{ plan: `${LIVE_PLAN_ID},${PROD_PLAN_ID}`, id: PM(1), add: 'a' }, 'at most 1'],
        [{ plan: LIVE_PLAN_ID, type: 'image', id: PM(1), add: 'a' }, '--plan is only supported for video materials'],
        [{ plan: LIVE_PLAN_ID, type: 'atlas', id: PM(1), add: 'a' }, '--plan is only supported for video materials'],
        [{ plan: LIVE_PLAN_ID, id: PM(1), 'material-id': PM(1), add: 'a' }, 'give --id or --material-id, not both'],
        [{ plan: LIVE_PLAN_ID, add: 'a' }, '--id / --material-id or --video-id is required'],
        [{ plan: LIVE_PLAN_ID, 'material-id': '', add: 'a' }, '--material-id needs at least one material id'],
        [{ plan: LIVE_PLAN_ID, 'video-id': '', add: 'a' }, '--video-id must be a single video id'],
        [{ plan: LIVE_PLAN_ID, 'video-id': 'v1', add: 'a' }, '--video-id must be a single video id'],
        [{ plan: LIVE_PLAN_ID, 'video-id': `${PV(1)},${PV(2)}`, add: 'a' }, '--video-id must be a single video id'],
        [{ plan: LIVE_PLAN_ID, 'video-id': 'bad video id', add: 'a' }, '--video-id must be a single video id'],
        [{ plan: LIVE_PLAN_ID, id: `${PM(1)},${PM(2)}`, 'video-id': PV(1), add: 'a' }, '--video-id can only be used with a single material'],
    ]) {
        assert.throws(() => tagsSet.specOf(opts), (e) => e.exitCode === 2 && e.message.includes(expected), `${JSON.stringify(opts)} → ${expected}`);
    }
    // 即使带 --plan，--type audio 依然首先走 audioTypeRefusal
    assert.throws(() => tagsSet.specOf({ plan: LIVE_PLAN_ID, type: 'audio', id: PM(1), add: 'a' }), (e) => e.exitCode === 2 && /audio|音频/.test(e.message));
});

test('plan mode missing --plan exits 2 before making any transport (fail-closed when read-back source is absent)', async () => {
    const state = freshPlanState();
    const r = await go(['--video-id', PV(1), '--material-id', PM(1), '--add', T(1), '--execute'], state, { expectMade: 0 });
    assert.equal(r.code, 2);
    assert.match(r.err, /--video-id requires --plan <planId>/);
    assert.deepEqual(r.factory.sent, []);
});

test('plan mode preview (推直播间达人主页视频，不在素材库): reads plan detail + list-required + tag library, writes nothing, previews video_id + material_id payload', async () => {
    const state = freshPlanState();
    const r = await go(['--plan', LIVE_PLAN_ID, '--id', PM(1), '--add', T(2)], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, [`GET ${PLAN_DETAIL_PATH}`, `POST ${PLAN_LIST_PATH}`, `GET ${PATHS.tags}`]);
    assert.deepEqual(planWritesOf(r), []);
    // 校验 list-required 请求体精确对齐推直播间抓包
    assert.equal(state.planListCalls.length, 1);
    const listCall = state.planListCalls[0];
    assert.equal(listCall.query.reqFrom, 'uni-prom-creative-tab-list');
    assert.equal(listCall.body.DataSetKey, 'site_promotion_post_data_video');
    assert.equal(listCall.body.reqFrom, 'uni-prom-creative-tab-list');
    assert.deepEqual(listCall.body.Filters.Conditions, [
        { Field: 'query_type', Operator: 7, Values: ['all'] },
        { Field: 'roi2_material_type_v3', Operator: 7, Values: ['1001'] },
        { Field: 'marketing_goal', Operator: 7, Values: ['2'] },
        { Field: 'aggregate_smart_bid_type', Operator: 7, Values: ['0'] },
        { Field: 'roi2_material_status', Operator: 7, Values: ['1'] },
        { Field: 'anchor_id', Operator: 7, Values: [AWEME_UID] },
        { Field: 'roi2_material_video_type', Operator: 7, Values: ['11'] },
    ]);
    assert.ok(listCall.body.Dimensions.includes('material_tag_list'));
    assert.ok(listCall.body.Dimensions.includes('roi2_material_video_play_info'));
    const res = r.json();
    assert.equal(res.executed, false);
    assert.equal(res.overall, 'PREVIEW_ONLY');
    assert.equal(res.platformWrites, 0);
    assert.equal(res.plan.id, LIVE_PLAN_ID);
    assert.equal(res.plan.marGoal, 2);
    assert.deepEqual(res.materials, [{
        id: PM(1), videoId: PV(1), name: '测试达人主页视频1', nameField: 'roi2MaterialVideoName',
        tagsKey: 'present', tagsBefore: [], tagsAfter: [T(2)],
    }]);
    assert.deepEqual(res.request, {
        method: 'POST',
        path: PATHS.update.video,
        query: { aavid: '<digits>', gfversion: GFVERSION },
        body: {
            video_update_list: [{ video_id: PV(1), material_id: PM(1), tags: [T(2)], skip_empty_tags: false }],
            aavid: '<digits>',
        },
    });
    noSecrets(r);
});

test('plan mode REQUEST FIDELITY & verified read-back success (推直播间): sends exact { video_id, material_id, tags, skip_empty_tags } + aavid, reads back via list-required, supports --material-id / --video-id / lag / --agreement restore', async () => {
    // 1. 直接用 --plan --id 执行并立即读回成功
    const state = freshPlanState();
    const r = await go(['--plan', LIVE_PLAN_ID, '--id', PM(1), '--add', T(2), '--execute', '--expect-shop-id', SHOP, '--expect-aavid', AAVID], state);
    assert.equal(r.code, 0, r.err);
    const [w, ...more] = planWritesOf(r);
    assert.equal(more.length, 0, '只发一次写请求，绝不重试');
    assert.equal(w.method, 'POST');
    assert.equal(w.path, '/ad/api/tool/v1/material/update-video-info');
    assert.deepEqual(w.query, { aavid: AAVID, gfversion: GFVERSION });
    assertSigned(assert, w);
    // 精确校验请求体键名、键序和类型（video_id + material_id + tags + skip_empty_tags，外层末尾 aavid）
    assert.equal(w.body, JSON.stringify({
        video_update_list: [{ video_id: PV(1), material_id: PM(1), tags: [T(2)], skip_empty_tags: false }],
        aavid: AAVID,
    }));
    const parsedBody = JSON.parse(w.body);
    assert.deepEqual(Object.keys(parsedBody), ['video_update_list', 'aavid']);
    assert.deepEqual(Object.keys(parsedBody.video_update_list[0]), ['video_id', 'material_id', 'tags', 'skip_empty_tags']);
    assert.equal(typeof parsedBody.video_update_list[0].material_id, 'string');
    const res = r.json();
    assert.equal(res.overall, 'VERIFIED');
    assert.equal(res.platformWrites, 1);
    assert.equal(item(r, PM(1)).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r, PM(1)).observedValue, T(2));
    assert.deepEqual(res.restore, [{ targetId: PM(1), to: '', from: T(2) }]);
    assert.deepEqual(state.planVideos[0].tags, [T(2)]);
    assert.deepEqual(r.waits, []);
    noSecrets(r);

    // 2. 用上一步的 restore 构造 --agreement 配合 --plan 回滚清空标签
    const agFile = path.join(fs.mkdtempSync(path.join(TMP, 'plan-agreement-')), 'restore.json');
    fs.writeFileSync(agFile, JSON.stringify({ targets: res.restore.map((x) => ({ id: x.targetId, to: x.to, from: x.from })) }));
    const undo = await go(['--plan', LIVE_PLAN_ID, '--agreement', agFile, '--execute'], state);
    assert.equal(undo.code, 0, undo.err);
    assert.equal(item(undo, PM(1)).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(state.planVideos[0].tags, []);

    // 3. 仅用 --plan --video-id 反查定位并写入（自动解析出 material_id 并随请求体提交）
    const byVidState = freshPlanState();
    const byVid = await go(['--plan', LIVE_PLAN_ID, '--video-id', PV(2), '--add', T(3), '--execute'], byVidState);
    assert.equal(byVid.code, 0, byVid.err);
    assert.equal(item(byVid, PM(2)).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(JSON.parse(planWritesOf(byVid)[0].body).video_update_list, [
        { video_id: PV(2), material_id: PM(2), tags: [T(1), T(3)], skip_empty_tags: false },
    ]);

    // 4. 用 --plan --material-id --video-id 同时交叉校验并允许读回滞后 1 轮后匹配成功
    const lagState = freshPlanState({ planWriteMode: 'lag' });
    const lag = await go(['--plan', LIVE_PLAN_ID, '--material-id', PM(1), '--video-id', PV(1), '--add', T(4), '--execute'], lagState);
    assert.equal(lag.code, 0, lag.err);
    assert.equal(item(lag, PM(1)).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(lag.waits, [2500]);
    assert.equal(lag.json().readBack.reads, 2);
    assert.equal(planWritesOf(lag).length, 1);
});

test('plan mode (推商品 marGoal 1): uses product dataset + ad_id filter in list-required, sends video_id + material_id, verifies read-back', async () => {
    const state = freshPlanState({ plan: { id: PROD_PLAN_ID, marGoal: 1, awemeId: null, smartBidType: 0 } });
    const r = await go(['--plan', PROD_PLAN_ID, '--id', PM(1), '--add', T(1), '--execute'], state);
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r, PM(1)).outcome, 'VERIFIED_SUCCESS');
    assert.equal(r.json().plan.marGoal, 1);
    assert.equal(state.planListCalls[0].body.DataSetKey, 'overall_roi_promotion_matrial_tab_video_product');
    assert.deepEqual(state.planListCalls[0].body.Filters.Conditions, [
        { Field: 'query_type', Operator: 7, Values: ['all'] },
        { Field: 'roi2_material_type_v3', Operator: 7, Values: ['1001'] },
        { Field: 'marketing_goal', Operator: 7, Values: ['1'] },
        { Field: 'roi2_material_status', Operator: 7, Values: ['1'] },
        { Field: 'ad_id', Operator: 7, Values: [PROD_PLAN_ID] },
        { Field: 'roi2_material_video_type', Operator: 7, Values: ['11'] },
    ]);
    assert.deepEqual(JSON.parse(planWritesOf(r)[0].body).video_update_list, [
        { video_id: PV(1), material_id: PM(1), tags: [T(1)], skip_empty_tags: false },
    ]);
});

test('STRICT PLAN READ-BACK: when update-video-info returns status_code 0 (no error) but read-back shows tags were NOT saved (empty / old / mismatched), MUST report FAILED — NEVER VERIFIED_SUCCESS, exit 1, clear restore, never retry', async () => {
    // 场景 A：刚加进计划的无标签视频（materialTagList: "[]"），平台返回 status_code 0 但静默未存上
    const emptyIgnored = await go(['--plan', LIVE_PLAN_ID, '--id', PM(1), '--add', T(2), '--execute'], freshPlanState({ planWriteMode: 'ignored' }));
    assert.equal(emptyIgnored.code, 1);
    assert.equal(planWritesOf(emptyIgnored).length, 1, '绝不重试写请求');
    const itEmpty = item(emptyIgnored, PM(1));
    assert.equal(itEmpty.outcome, 'FAILED', '写成功但读回仍是空，必须如实判 FAILED，绝不能判 VERIFIED_SUCCESS 或含糊放过');
    assert.equal(itEmpty.observedValue, '');
    assert.equal(itEmpty.desiredValue, T(2));
    assert.equal(itEmpty.restore, null, '未落库不提供错误回滚条目');
    assert.match(itEmpty.detail, /write request returned no error, but strict read-back from plan .* confirmed the tags were NOT saved \(read back: \(none\); expected: 测试标签2\)/);
    assert.equal(emptyIgnored.json().overall, 'FAILED');
    assert.equal(emptyIgnored.json().platformWrites, 1);
    assert.equal(emptyIgnored.json().summary.wroteToPlatform, true);
    assert.deepEqual(emptyIgnored.json().restore, []);
    assert.deepEqual(emptyIgnored.waits, WAITS);
    assert.equal(emptyIgnored.json().readBack.reads, 9);
    assert.match(emptyIgnored.err, /qianchuan plan-live-videos/, '计划模式长等待提示指向计划素材列表而非素材库 material-detail');
    assert.doesNotMatch(emptyIgnored.err, /qianchuan material-detail/);
    assert.match(emptyIgnored.err, /\[WRITE_FAILED\]/);

    // 场景 B：已有旧标签的视频，--set / --remove / --clear 返回成功但读回仍是旧标签 → 同样如实判 FAILED
    for (const argv of [['--set', T(3)], ['--remove', T(1)], ['--clear']]) {
        const stale = await go(['--plan', LIVE_PLAN_ID, '--id', PM(2), ...argv, '--execute'], freshPlanState({ planWriteMode: 'ignored' }));
        assert.equal(stale.code, 1, argv.join(' '));
        assert.equal(item(stale, PM(2)).outcome, 'FAILED', argv.join(' '));
        assert.equal(item(stale, PM(2)).observedValue, T(1), argv.join(' '));
        assert.deepEqual(stale.json().restore, [], argv.join(' '));
        assert.equal(planWritesOf(stale).length, 1, argv.join(' '));
    }

    // 场景 C：平台未报错，但读回落成了错误/不匹配的标签集合 → 立刻结束等待（1 次读回）并如实判 FAILED
    const wrong = await go(['--plan', LIVE_PLAN_ID, '--id', PM(1), '--add', T(2), '--execute'], freshPlanState({ planWriteMode: 'wrong-tags' }));
    assert.equal(wrong.code, 1);
    assert.deepEqual(wrong.waits, [], '读回值既非旧值也非期望值，无需继续等');
    assert.equal(item(wrong, PM(1)).outcome, 'FAILED');
    assert.equal(item(wrong, PM(1)).observedValue, T(5));
    assert.match(item(wrong, PM(1)).detail, /confirmed the tags were NOT saved \(read back: 测试标签5; expected: 测试标签2\)/);
    assert.deepEqual(wrong.json().restore, []);

    // 场景 D：批量打标 2 条计划内视频，其中第 1 条落库成功、第 2 条静默未落库 → 各自如实判定（VERIFIED_SUCCESS vs FAILED），汇总 PARTIAL，仅保留第 1 条 restore
    const partial = await go(['--plan', LIVE_PLAN_ID, '--id', `${PM(1)},${PM(2)}`, '--add', T(4), '--execute'], freshPlanState({ planWriteMode: 'partial-ignored' }));
    assert.equal(partial.code, 1);
    assert.equal(partial.json().overall, 'PARTIAL');
    assert.equal(item(partial, PM(1)).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(partial, PM(2)).outcome, 'FAILED');
    assert.equal(item(partial, PM(2)).restore, null);
    assert.deepEqual(partial.json().restore, [{ targetId: PM(1), to: '', from: T(4) }]);
    assert.equal(planWritesOf(partial).length, 1);
});

test('plan mode non-silent failures & read-back edge cases: refusal, lost connection, side-effect rename, cut read-back, read-back error, wall/login', async () => {
    // 平台直接业务拒绝 → FAILED，不等待
    const refused = await go(['--plan', LIVE_PLAN_ID, '--id', PM(1), '--add', T(2), '--execute'], freshPlanState({ planWriteMode: 'refuse' }));
    assert.equal(refused.code, 1);
    assert.equal(item(refused, PM(1)).outcome, 'FAILED');
    assert.deepEqual(refused.waits, []);
    noSecrets(refused);

    // 写请求断连（但平台已应用）→ OBSERVED_DESIRED_STATE，绝非 VERIFIED_SUCCESS
    const lost = await go(['--plan', LIVE_PLAN_ID, '--id', PM(1), '--add', T(2), '--execute'], freshPlanState({ planWriteMode: 'lost' }));
    assert.equal(lost.code, 1);
    assert.equal(item(lost, PM(1)).outcome, 'OBSERVED_DESIRED_STATE');

    // 写后读回标签存上但视频名意外变动 → CHANGED_WITH_SIDE_EFFECT
    const renamed = await go(['--plan', LIVE_PLAN_ID, '--id', PM(1), '--add', T(2), '--execute'], freshPlanState({ planWriteMode: 'sideeffect-name' }));
    assert.equal(renamed.code, 1);
    assert.equal(item(renamed, PM(1)).outcome, 'CHANGED_WITH_SIDE_EFFECT');

    // 写后读回列表被 --max-pages 截断未找到该视频 → 保持 ACCEPTED_UNVERIFIED（不误报成功，也不假称读回确认未存），readBack.cut=true，提示查计划列表
    const cutState = freshPlanState({
        planVideos: [planVideoFixture(1), planVideoFixture(2), planVideoFixture(3)],
        planListOverride: ({ callIndex }) => (callIndex === 2
            ? { status_code: 0, message: 'success', data: { statsData: { rows: [toPlanListRow(planVideoFixture(2))], totals: {}, totalCount: 3 } } }
            : undefined),
    });
    const cut = await go(['--plan', LIVE_PLAN_ID, '--id', PM(1), '--add', T(2), '--page-size', '1', '--max-pages', '1', '--execute'], cutState);
    assert.equal(cut.code, 1);
    assert.equal(item(cut, PM(1)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.equal(cut.json().readBack.cut, true);
    assert.match(cut.json().readBackNote, /qianchuan plan-live-videos/);
    assert.doesNotMatch(cut.json().readBackNote, /material-detail/);

    // 写后读回遇到 SCHEMA_MISMATCH → 保持 ACCEPTED_UNVERIFIED，不崩溃
    const badReadState = freshPlanState({
        planListOverride: ({ callIndex }) => (callIndex === 2 ? { status_code: 0, message: 'success', data: {} } : undefined),
    });
    const badRead = await go(['--plan', LIVE_PLAN_ID, '--id', PM(1), '--add', T(2), '--execute'], badReadState);
    assert.equal(badRead.code, 1);
    assert.equal(item(badRead, PM(1)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(badRead, PM(1)).detail, /verification read failed: .*SCHEMA_MISMATCH/);

    // 写请求遇风控墙（76）或登录过期（77）→ 立即停且不发读回
    const wall = await go(['--plan', LIVE_PLAN_ID, '--id', PM(1), '--add', T(2), '--execute'], freshPlanState({ planWriteMode: 'wall' }));
    assert.equal(wall.code, 76);
    assert.equal(wall.json().stop.kind, 'wall');
    const login = await go(['--plan', LIVE_PLAN_ID, '--id', PM(1), '--add', T(2), '--execute'], freshPlanState({ planWriteMode: 'login' }));
    assert.equal(login.code, 77);
    assert.equal(login.json().stop.kind, 'login');

    // 身份守卫不符 → 79，零计划查询、零写入
    const wrongShop = await go(['--plan', LIVE_PLAN_ID, '--id', PM(1), '--add', T(2), '--execute', '--expect-shop-id', SHOP], freshPlanState({ shop: OTHER_SHOP }));
    assert.equal(wrongShop.code, 79);
    assert.deepEqual(wrongShop.seen, ['GET /ad/api/v1/account/user/info']);
    assert.deepEqual(planWritesOf(wrongShop), []);
});

test('plan mode guards, cross-checks, paging, compare-and-set drift, and SCHEMA_MISMATCH boundaries', async () => {
    // 1. --material-id 与 --video-id 不匹配 → blocked，0 写入
    const mismatchVid = await go(['--plan', LIVE_PLAN_ID, '--material-id', PM(1), '--video-id', PV(2), '--add', T(2), '--execute'], freshPlanState());
    assert.equal(mismatchVid.code, 1);
    assert.equal(item(mismatchVid, PM(1)).outcome, 'FAILED');
    assert.equal(item(mismatchVid, PM(1)).notSent, true);
    assert.match(item(mismatchVid, PM(1)).detail, /does not match plan .* VideoId/);
    assert.deepEqual(planWritesOf(mismatchVid), []);

    // 2. 仅传 --video-id 但匹配到计划内多条 materialId → blocked 提示指定 --material-id
    const dupVidState = freshPlanState({
        planVideos: [planVideoFixture(1, { videoId: PV(1) }), planVideoFixture(2, { videoId: PV(1) })],
    });
    const dupVid = await go(['--plan', LIVE_PLAN_ID, '--video-id', PV(1), '--add', T(2), '--execute'], dupVidState);
    assert.equal(dupVid.code, 1);
    assert.equal(item(dupVid, PV(1)).outcome, 'FAILED');
    assert.equal(item(dupVid, PV(1)).notSent, true);
    assert.match(item(dupVid, PV(1)).detail, /matched 2 rows.*pass --material-id/);
    assert.deepEqual(planWritesOf(dupVid), []);

    // 3. 计划列表行缺少 VideoId → blocked，0 写入
    const noVid = await go(['--plan', LIVE_PLAN_ID, '--id', PM(1), '--add', T(2), '--execute'], freshPlanState({
        planVideos: [planVideoFixture(1, { videoId: null })],
    }));
    assert.equal(noVid.code, 1);
    assert.equal(item(noVid, PM(1)).notSent, true);
    assert.match(item(noVid, PM(1)).detail, /carries no VideoId/);
    assert.deepEqual(planWritesOf(noVid), []);

    // 4. 计划状态不可用（已删除 / 直播缺抖音号 / smartBidType 非整数 / 不支持的 marGoal）→ blocked，且不发 list-required
    for (const [planOver, pattern] of [
        [{ adDeliveryType: 4 }, /reads as deleted/],
        [{ marGoal: 2, awemeId: null }, /names no 抖音号/],
        [{ marGoal: 2, smartBidType: null }, /smartBidType reads/],
        [{ marGoal: 3 }, /marGoal 3/],
    ]) {
        const st = freshPlanState({ plan: planOver });
        const res = await go(['--plan', LIVE_PLAN_ID, '--id', PM(1), '--add', T(2), '--execute'], st);
        assert.equal(res.code, 1);
        assert.equal(item(res, PM(1)).notSent, true);
        assert.match(item(res, PM(1)).detail, pattern);
        assert.equal(st.planListCalls.length, 0, '计划已被阻断时不发 list-required');
        assert.deepEqual(planWritesOf(res), []);
    }

    // 5. 视频不在计划列表中（扫完 → unlocated；截断 → blocked）
    const absent = await go(['--plan', LIVE_PLAN_ID, '--id', PM(9), '--add', T(2), '--execute'], freshPlanState());
    assert.equal(absent.code, 1);
    assert.equal(item(absent, PM(9)).unlocated, true);
    assert.match(item(absent, PM(9)).detail, /is not in plan .* video list/);
    assert.deepEqual(planWritesOf(absent), []);

    const cutAbsent = await go(['--plan', LIVE_PLAN_ID, '--id', PM(9), '--add', T(2), '--page-size', '1', '--max-pages', '1', '--execute'], freshPlanState());
    assert.equal(cutAbsent.code, 1);
    assert.equal(item(cutAbsent, PM(9)).blocked, true);
    assert.match(item(cutAbsent, PM(9)).detail, /raise --max-pages/);

    // 6. 翻页读取第 2 页命中并写后跨页读回成功
    const pagedState = freshPlanState({ planVideos: [planVideoFixture(1), planVideoFixture(2)] });
    const paged = await go(['--plan', LIVE_PLAN_ID, '--id', PM(2), '--add', T(3), '--page-size', '1', '--execute'], pagedState);
    assert.equal(paged.code, 0, paged.err);
    assert.equal(item(paged, PM(2)).outcome, 'VERIFIED_SUCCESS');
    assert.equal(paged.json().listing.pagesRead, 2);

    // 7. --from 写前复读发现标签漂移 → STATE_CONFLICT，0 写入
    const driftState = freshPlanState({
        planListOverride: ({ callIndex }) => (callIndex === 2
            ? { status_code: 0, message: 'success', data: { statsData: { rows: [toPlanListRow(planVideoFixture(2, { tags: [T(1), T(4)] }))], totals: {}, totalCount: 1 } } }
            : undefined),
    });
    const drift = await go(['--plan', LIVE_PLAN_ID, '--id', PM(2), '--add', T(2), '--from', T(1), '--execute'], driftState);
    assert.equal(drift.code, 1);
    assert.equal(item(drift, PM(2)).outcome, 'STATE_CONFLICT');
    assert.deepEqual(planWritesOf(drift), []);

    // 8. 标签不在标签库 → blocked，0 写入
    const notInLib = await go(['--plan', LIVE_PLAN_ID, '--id', PM(1), '--add', '不存在的测试标签', '--execute'], freshPlanState());
    assert.equal(notInLib.code, 1);
    assert.equal(item(notInLib, PM(1)).blocked, true);
    assert.match(item(notInLib, PM(1)).detail, /not in the library/);
    assert.deepEqual(planWritesOf(notInLib), []);

    // 9. materialTagList / playInfo / materialId 畸形数据 → SCHEMA_MISMATCH，0 写入
    for (const rawTagDim of [
        { value: 'not-json' },
        { value: '{"a":1}' },
        { value: '[1]' },
        { value: '[""]' },
        { value: 123 },
        'bad-dim',
    ]) {
        const bad = await go(['--plan', LIVE_PLAN_ID, '--id', PM(1), '--add', T(2), '--execute'], freshPlanState({
            planVideos: [planVideoFixture(1, { rawTagDim })],
        }));
        assert.equal(bad.code, 1, JSON.stringify(rawTagDim));
        assert.match(bad.err, /SCHEMA_MISMATCH/, JSON.stringify(rawTagDim));
        assert.deepEqual(planWritesOf(bad), [], JSON.stringify(rawTagDim));
    }
    assert.throws(
        () => tagsSet.planVideoFacts({ dimensions: { materialId: { value: 1000000000000000401 } } }, 'test'),
        (e) => e.code === 'SCHEMA_MISMATCH' && /above 2\^53/.test(e.message),
    );
    assert.throws(
        () => tagsSet.parsePlanVideoPlayInfo('not-json', 'test'),
        (e) => e.code === 'SCHEMA_MISMATCH',
    );
});

// -- audit P1-D8 / P2-8: 乘方 live plans, the advice of a 推商品 plan, the restore of a plan-mode run, the list's fixed filter ---------------------------------------------

test('plan mode: a 乘方 推直播间 plan (marGoal 2, adlabScene 1) is BLOCKED — the list request of the 全域 plan is not sent for it, nor the write; adlabScene 0 is read as ever', async () => {
    assert.match(tagsSet.planStateBlockReason({ id: LIVE_PLAN_ID, deleted: false, marGoal: 2, adlabScene: 1, scene: 'overall', awemeId: AWEME_UID, smartBidType: 0 }),
        /is a 乘方 plan \(adlabScene 1\): its 素材 → 视频 tab uses module overallPromLiveMaterialVideo, whose request\/answer was never captured; nothing is sent/);
    assert.equal(tagsSet.planStateBlockReason({ id: LIVE_PLAN_ID, deleted: false, marGoal: 2, adlabScene: 0, scene: 'uni', awemeId: AWEME_UID, smartBidType: 0 }), null);
    for (const flags of [[], ['--execute']]) {
        const state = freshPlanState({ plan: { adlabScene: 1 } });
        const r = await go(['--plan', LIVE_PLAN_ID, '--id', PM(1), '--add', T(2), ...flags], state);
        assert.equal(r.code, flags.length ? 1 : 0, r.err);
        assert.match(item(r, PM(1)).detail, /is a 乘方 plan \(adlabScene 1\)/);
        if (flags.length) {
            assert.equal(item(r, PM(1)).outcome, 'FAILED');
            assert.equal(item(r, PM(1)).notSent, true);
        } else {
            assert.equal(item(r, PM(1)).blocked, true);
        }
        assert.deepEqual(state.planListCalls, [], 'material/list-required is not asked for a 乘方 plan');
        assert.deepEqual(planWritesOf(r), []);
        assert.deepEqual(state.planVideos[0].tags, []);
    }
    const uni = await go(['--plan', LIVE_PLAN_ID, '--id', PM(1), '--add', T(2), '--execute'], freshPlanState({ plan: { adlabScene: 0 } }));
    assert.equal(item(uni, PM(1)).outcome, 'VERIFIED_SUCCESS');
});

test('plan mode: a 推商品 plan is never told to read `plan-live-videos` (it refuses such a plan) — the cut read-back and the long wait point at this command\'s preview; a 推直播间 plan keeps the pointer', async () => {
    const product = { id: PROD_PLAN_ID, marGoal: 1, awemeId: null, smartBidType: 0 };
    const cutOf = (plan) => freshPlanState({
        plan,
        planVideos: [planVideoFixture(1), planVideoFixture(2), planVideoFixture(3)],
        planListOverride: ({ callIndex }) => (callIndex === 2
            ? { status_code: 0, message: 'success', data: { statsData: { rows: [toPlanListRow(planVideoFixture(2))], totals: {}, totalCount: 3 } } }
            : undefined),
    });
    const cut = await go(['--plan', PROD_PLAN_ID, '--id', PM(1), '--add', T(2), '--page-size', '1', '--max-pages', '1', '--execute'], cutOf(product));
    assert.equal(cut.json().readBack.cut, true);
    assert.match(cut.json().readBackNote, new RegExp(`run this command again for plan ${PROD_PLAN_ID} without --execute`));
    assert.doesNotMatch(cut.json().readBackNote, /read qianchuan plan-live-videos/);
    const liveCut = await go(['--plan', LIVE_PLAN_ID, '--id', PM(1), '--add', T(2), '--page-size', '1', '--max-pages', '1', '--execute'], cutOf({}));
    assert.match(liveCut.json().readBackNote, new RegExp(`read qianchuan plan-live-videos --id ${LIVE_PLAN_ID}`));
    // the long wait of a write the list never shows
    const ignored = await go(['--plan', PROD_PLAN_ID, '--id', PM(1), '--add', T(2), '--execute'], freshPlanState({ plan: product, planWriteMode: 'ignored' }));
    assert.equal(item(ignored, PM(1)).outcome, 'FAILED');
    assert.match(ignored.err, /this command again without --execute, a preview: materials\[\]\.tagsBefore; qianchuan plan-live-videos reads 推直播间 plans only/);
    assert.doesNotMatch(ignored.err, /video list \(qianchuan plan-live-videos\)/);
    assert.notEqual(tagsSet.PLAN_PRODUCT_LONG_WAIT_NOTE, tagsSet.PLAN_LONG_WAIT_NOTE);
    // the usage hint, given before any plan is read, names both ways
    const bare = await go(['--plan', PROD_PLAN_ID, '--add', T(1)], freshPlanState({ plan: product }), { expectMade: 0 });
    assert.equal(bare.code, 2);
    assert.match(bare.err, /plan-live-videos reads 推直播间 plans only/);
});

test('plan mode: the restore of a written plan video says to apply it with --plan (and that way back works); a 素材库 run\'s restoreNote is as ever', async () => {
    const state = freshPlanState();
    const r = await go(['--plan', LIVE_PLAN_ID, '--id', PM(1), '--add', T(2), '--execute'], state);
    assert.equal(r.code, 0, r.err);
    assert.match(r.json().restoreNote, new RegExp(`of plan ${LIVE_PLAN_ID}: apply it with --plan ${LIVE_PLAN_ID} --agreement <file>`));
    const agFile = path.join(fs.mkdtempSync(path.join(TMP, 'plan-restore-')), 'restore.json');
    fs.writeFileSync(agFile, JSON.stringify({ targets: r.json().restore.map((x) => ({ id: x.targetId, to: x.to, from: x.from })) }));
    const undo = await go(['--plan', LIVE_PLAN_ID, '--agreement', agFile, '--execute'], state);
    assert.equal(item(undo, PM(1)).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(state.planVideos[0].tags, []);
    // a batch: the per-material note and the plan one
    const batch = await go(['--plan', LIVE_PLAN_ID, '--id', `${PM(1)},${PM(2)}`, '--add', T(4), '--execute'], freshPlanState());
    assert.match(batch.json().restoreNote, /one material per run/);
    assert.match(batch.json().restoreNote, new RegExp(`apply each with --plan ${LIVE_PLAN_ID} --agreement <file>`));
    // nothing written, nothing said; and the library mode does not speak of a plan
    const preview = await go(['--plan', LIVE_PLAN_ID, '--id', PM(1), '--add', T(2)], freshPlanState());
    assert.equal(preview.json().restoreNote, undefined);
    const library = await go(['--type', 'video', '--id', V(2), '--add', T(1), '--execute'], fresh({ videos: [video(1), video(2, { tags: [T(2)] })] }));
    assert.equal(library.json().restoreNote, undefined);
});

test('plan mode: a video that is not in the plan\'s list is told what that list leaves out — it is read with the page\'s one captured filter (投放中, video type 11)', async () => {
    const absent = await go(['--plan', LIVE_PLAN_ID, '--id', PM(9), '--add', T(2), '--execute'], freshPlanState());
    assert.deepEqual(planWritesOf(absent), []);
    assert.match(item(absent, PM(9)).detail, /is not in plan \S+'s video list \(2 rows read; the plan's list is read with the one filter the page was captured sending — 投放中 \(roi2_material_status 1\), video type 11 — so a video in another state is not found here\)/);
    assert.match(tagsSet.help.replace(/\s+/g, ' '), /read with the page's one captured filter \(投放中: roi2_material_status 1, video type 11\)/);
    assert.match(tagsSet.help.replace(/\s+/g, ' '), /applied with --plan <planId> --agreement <file>/);
});
