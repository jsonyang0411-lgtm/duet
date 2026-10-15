import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as materialDelete from '../src/commands/qianchuan/material-delete.mjs';
import { shapeOf } from '../src/commands/qianchuan/material-write-common.mjs';
import { READ_BACK_WAITS_MS } from '../src/commands/qianchuan/read-back.mjs';
import {
    AAVID, GFVERSION, OTHER_SHOP, PATHS, SHOP, assertSigned, atlas, freshState, goWith, image, lostConnection, raw, video, writesOf,
} from './qianchuan-material-helpers.mjs';

// `qianchuan material-delete` against a fake 千川 素材库 behind the real page transport, and its request FIDELITY check: what the command builds equals, literally,
// the request derived from the page's own code (index~100.a8a2bbe6.js @4140 / @31072 / @33943 / @34386 and the library pages): video GET unbind-video?video_id_list=<itemId,…>,
// image GET unbind-image?image_id_list=<imageUris[0],…>, 图文 POST delete-image-aggregate { materialIds }. The platform answers only in the shapes the page reads.
// Every id, name and number here is made up.

// One scratch directory for the whole file, removed when the file's tests are done (the agreement and --out files below live in it).
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-material-delete-'));
after(() => fs.rmSync(TMP, { recursive: true, force: true }));

const NAME = 'material-delete';
const go = (argv, state, o) => goWith(assert, materialDelete, NAME, argv, state, o);
const item = (r, id) => r.json().items.find((it) => it.targetId === id);
const noSecrets = (r) => assert.doesNotMatch(r.out + r.err, new RegExp(`${AAVID}|${SHOP}|${OTHER_SHOP}`));
const V = (n) => video(n).materialId;
const I = (n) => image(n).materialid;
const A = (n) => atlas(n).materialId;
const LIST = PATHS.list;

test('the fixture tells its fields apart: every field of a row has its own value, and the rows of a listing differ', () => {
    for (const row of [video(1), image(1), atlas(1)]) {
        const values = Object.entries(row).filter(([k]) => !['imageUris', 'imageUrls', 'images'].includes(k)).map(([, v]) => JSON.stringify(v));
        // imageId and materialid are one value on every captured image row (the fixture keeps that): the only pair allowed to be equal
        const distinct = new Set(values).size;
        assert.ok(distinct === values.length || (row.imageId !== undefined && distinct === values.length - 1), values.join(' | '));
    }
    assert.notEqual(video(1).itemId, video(2).itemId);
    assert.notEqual(image(1).imageUris[0], image(1).imageUris[1]);
    assert.notEqual(image(1).imageUris[0], image(2).imageUris[0]);
    assert.notEqual(atlas(1).materialId, atlas(2).materialId);
    assert.notEqual(video(1).itemId, video(1).materialId);
    assert.notEqual(V(1), I(1));
});

test('a preview reads the listing and writes nothing: the material and its name, the request that would be sent — a GET with the itemId in video_id_list, no body, no header of ours', async () => {
    const r = await go(['--type', 'video', '--id', V(1)], freshState());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, [`GET ${LIST.video}`]);
    assert.deepEqual(writesOf(r), []);
    assert.deepEqual(r.waits, [], 'a preview reads nothing back, so it waits for nothing');
    const res = r.json();
    assert.equal(res.executed, false);
    assert.equal(res.overall, 'PREVIEW_ONLY');
    assert.equal(res.platformWrites, 0);
    assert.deepEqual([item(r, V(1)).currentValue, item(r, V(1)).desiredValue, item(r, V(1)).outcome], ['测试视频1', 'deleted', 'PREVIEW']);
    assert.match(item(r, V(1)).detail, /will delete the video "测试视频1" \(materialId 1000000000000000101\) from the 素材库/);
    assert.deepEqual(res.materials, [{ id: V(1), name: '测试视频1', nameField: 'title', apiIdField: 'itemId', apiId: video(1).itemId }]);
    assert.deepEqual(res.request, { method: 'GET', path: PATHS.unbind.video, query: { video_id_list: video(1).itemId, aavid: '<digits>', gfversion: GFVERSION } });
    assert.equal(res.request.body, undefined);
    assert.match(res.note, /nothing was written; add --execute/);
    assert.match(res.undo, /^none:/);
    assert.doesNotMatch(r.err, /no identity check was requested/, 'a preview says nothing about identity');
    noSecrets(r);
});

test('THE REQUEST FIDELITY (video): one GET, the query is video_id_list then aavid then gfversion, several ids comma-joined in the order given, no body and no content type', async () => {
    const r = await go(['--type', 'video', '--id', `${V(2)},${V(1)}`, '--execute'], freshState());
    assert.equal(r.code, 0, r.err);
    const [w, ...more] = writesOf(r);
    assert.equal(more.length, 0, 'ONE write request');
    assert.equal(w.method, 'GET');
    assert.equal(w.path, '/ad/api/creation/material/unbind-video');
    // the page's axios sends the comma raw, buildRequest percent-encodes it: the same value once decoded (an intentional, harmless difference)
    assert.equal(w.url, `https://qianchuan.jinritemai.com/ad/api/creation/material/unbind-video?video_id_list=${encodeURIComponent(`${video(2).itemId},${video(1).itemId}`)}&aavid=${AAVID}&gfversion=${GFVERSION}`);
    assert.deepEqual(Object.keys(w.query), ['video_id_list', 'aavid', 'gfversion']);
    assert.equal(w.query.video_id_list, `${video(2).itemId},${video(1).itemId}`);
    assert.equal(w.body, null);
    assertSigned(assert, w);
    assert.equal(w.headers.some(([k]) => /content-type/i.test(k)), false, 'a GET carries no content type');
    assert.deepEqual(r.json().request.query, { video_id_list: `${video(2).itemId},${video(1).itemId}`, aavid: '<digits>', gfversion: GFVERSION }, 'what a preview describes is what a run builds');
});

test('THE REQUEST FIDELITY (image): the id the request names is the FIRST of imageUris, not the materialid; the query key is image_id_list', async () => {
    const r = await go(['--type', 'image', '--id', I(1), '--execute'], freshState());
    assert.equal(r.code, 0, r.err);
    const [w] = writesOf(r);
    assert.equal(w.method, 'GET');
    assert.equal(w.path, '/ad/api/creation/material/unbind-image');
    assert.deepEqual(w.query, { image_id_list: 'tos-cn-i-test/img1', aavid: AAVID, gfversion: GFVERSION });
    assert.deepEqual(Object.keys(w.query), ['image_id_list', 'aavid', 'gfversion']);
    assert.equal(w.body, null);
    assert.equal(item(r, I(1)).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(r.state.images.map((x) => x.materialid), [I(2)], 'the other image is untouched');
});

test('THE REQUEST FIDELITY (图文): POST delete-image-aggregate { materialIds: [materialId], aavid } as JSON, the account in the query too', async () => {
    const r = await go(['--type', 'atlas', '--id', A(1), '--execute'], freshState());
    assert.equal(r.code, 0, r.err);
    const [w] = writesOf(r);
    assert.equal(w.method, 'POST');
    assert.equal(w.path, '/ad/api/tool/agw/bff/delete-image-aggregate');
    assert.deepEqual(w.query, { aavid: AAVID, gfversion: GFVERSION });
    assertSigned(assert, w);
    assert.equal(w.body, JSON.stringify({ materialIds: [A(1)], aavid: AAVID }));
    assert.deepEqual(Object.keys(JSON.parse(w.body)), ['materialIds', 'aavid']);
    assert.equal(item(r, A(1)).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(r.state.atlases.map((x) => x.materialId), [A(2)]);
});

test('a real delete with the identity check first: identity, listing, ONE write, the listing read again — VERIFIED_SUCCESS, and there is no way back', async () => {
    const r = await go(['--type', 'video', '--id', V(1), '--execute', '--expect-shop-id', SHOP, '--expect-aavid', AAVID], freshState());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, ['GET /ad/api/v1/account/user/info', `GET ${LIST.video}`, `GET ${PATHS.unbind.video}`, `GET ${LIST.video}`]);
    assert.deepEqual(r.factory.ledger.map((l) => l.purpose), ['identity-precheck', 'request', 'write', 'request']);
    assert.deepEqual(r.state.videos.map((x) => x.materialId), [V(2), V(3)]);
    const res = r.json();
    assert.equal(res.overall, 'VERIFIED');
    assert.equal(res.platformWrites, 1);
    assert.equal(item(r, V(1)).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r, V(1)).observedValue, null, 'the read-back shows the material gone');
    assert.deepEqual(res.restore, [], 'a delete cannot be undone by writing the other way');
    assert.match(res.notes.join(' '), /restore is empty on purpose/);
    assert.equal(res.transport.identity.verdict, 'MATCH');
    assert.equal(res.transport.platformRequests, 4);
    // the delete shows at the first read-back: nothing is waited for, and the result carries exactly what it carried before the read-back became patient (no `reads`)
    assert.deepEqual(r.waits, []);
    assert.deepEqual(res.readBack, { complete: true, pagesRead: 1, rowsRead: 2, maxPages: 10, notReturned: 0, cut: false });
    // what the first real answer looked like, as structure only: key names, types and list lengths — no id, no name
    // (the shape the real platform's answer had on 2026-10-14: successList a list of one object holding a list of one element — the key is the advertiser id, a number as text, shown as <key>)
    assert.deepEqual(res.answerShape, { status_code: 'int', message: 'text(7)', data: { failList: 'list(0)', successList: { list: 1, of: { '<key>': { list: 1, of: `text(${video(1).itemId.length})` } } } } });
    assert.doesNotMatch(JSON.stringify(res.answerShape), new RegExp(video(1).itemId));
    noSecrets(r);
});

test('the image delete, as the platform really answers it (wire, 2026-10-01): successUris is keyed by the ADVERTISER id and lists the uris, failUris is empty — attributed, VERIFIED; keyed by the uri with a text value (what the page\'s code suggested) it is not', async () => {
    const real = freshState();
    real.custom = ({ path: p, url }) => {
        if (p !== PATHS.unbind.image) return undefined;
        real.writes.push(p);
        const uri = url.searchParams.get('image_id_list');
        real.images = real.images.filter((row) => row.imageUris[0] !== uri);
        return { status_code: 0, message: 'success', data: { failUris: {}, successUris: { [AAVID]: [uri] } } };
    };
    const r = await go(['--type', 'image', '--id', I(1), '--execute'], real);
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r, I(1)).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(r.json().anomalies ?? [], [], 'nothing in the answer is unexplained');
    // the answer the page's code suggested (keyed by the uri, a text as the value) is not the real one: an entry that is no list of uris names nobody, the answer is untrustworthy, the read-back only observes
    const uriKeyed = freshState();
    uriKeyed.custom = ({ path: p, url }) => {
        if (p !== PATHS.unbind.image) return undefined;
        uriKeyed.writes.push(p);
        const uri = url.searchParams.get('image_id_list');
        uriKeyed.images = uriKeyed.images.filter((row) => row.imageUris[0] !== uri);
        return { status_code: 0, message: 'success', data: { failUris: {}, successUris: { [uri]: '' } } };
    };
    const u = await go(['--type', 'image', '--id', I(1), '--execute'], uriKeyed);
    assert.equal(u.code, 1);
    assert.equal(item(u, I(1)).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(item(u, I(1)).detail, /successUris has an entry that is not a list of uris/);
});

test('the answer\'s structure is reported only when a write was sent and answered: a preview, a refusal to send and a request that never left carry none — the image answer is keyed by the materialId, which is not shown', async () => {
    const preview = await go(['--type', 'video', '--id', V(1)], freshState());
    assert.equal(preview.json().answerShape, undefined);
    const notSent = await go(['--type', 'video', '--id', V(1), '--execute'], freshState({ custom: ({ path: p }) => (p === PATHS.unbind.video ? raw({ sent: false, error: 'refused by the page' }) : undefined) }));
    assert.equal(notSent.json().answerShape, undefined);
    const image = await go(['--type', 'image', '--id', I(1), '--execute'], freshState());
    // the shape of the real answer (wire, 2026-10-01): successUris { "<advertiser id>": ["<uri>"] }, failUris {}
    assert.deepEqual(image.json().answerShape.data, { failUris: {}, successUris: { '<key>': { list: 1, of: `text(${image.json().materials[0].apiId.length})` } } });
    const atlasRun = await go(['--type', 'atlas', '--id', A(1), '--execute'], freshState());
    assert.deepEqual(atlasRun.json().answerShape.data, { updateResults: { list: 1, of: { materialId: `text(${A(1).length})`, statusCode: 'int' } } });
});

test('another login: exit 79 and NOTHING else is sent — not the listing, not the delete; without --expect-* a real delete says so once and still goes out', async () => {
    const state = freshState({ shop: OTHER_SHOP });
    const r = await go(['--type', 'video', '--id', V(1), '--execute', '--expect-shop-id', SHOP], state);
    assert.equal(r.code, 79);
    assert.deepEqual(r.seen, ['GET /ad/api/v1/account/user/info']);
    assert.equal(state.videos.length, 3);
    assert.deepEqual(state.writes, []);
    const plain = await go(['--type', 'video', '--id', V(1), '--execute'], freshState());
    assert.equal(plain.code, 0, plain.err);
    assert.match(plain.err, /no identity check was requested for this write/);
    assert.equal(plain.json().transport.identity.verdict, 'NOT_CHECKED');
});

test('several materials in one request, each judged on its own; one that is not in the listing is not sent (FAILED, notSent, unlocated) and the rest go — PARTIAL', async () => {
    const r = await go(['--type', 'video', '--id', `${V(1)},1000000000000000999,${V(3)}`, '--execute'], freshState());
    assert.equal(r.code, 1);
    assert.equal(item(r, V(1)).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r, V(3)).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r, '1000000000000000999').outcome, 'FAILED');
    assert.equal(item(r, '1000000000000000999').notSent, true);
    assert.deepEqual([item(r, '1000000000000000999').unlocated, item(r, '1000000000000000999').blocked], [true, false]);
    assert.match(item(r, '1000000000000000999').detail, /is not in the account's video list \(3 rows read\); nothing is sent for it/);
    assert.equal(r.json().overall, 'PARTIAL');
    assert.equal(writesOf(r).length, 1);
    assert.equal(writesOf(r)[0].query.video_id_list, `${video(1).itemId},${video(3).itemId}`, 'only the found ones are in the request, in the order given');
    assert.deepEqual(r.state.videos.map((x) => x.materialId), [V(2)]);
});

test('material lookups are EXACT: an id that is a prefix, a suffix or a neighbour of another is not that one; the write names the row whose id equals', async () => {
    const a = video(1, { materialId: '1000000000000000112', itemId: 'v0000000000000000000000000000112' });
    const b = video(2, { materialId: '1000000000000000011', itemId: 'v0000000000000000000000000000011' });
    const c = video(3, { materialId: '1000000000000000110', itemId: 'v0000000000000000000000000000110' });
    const r = await go(['--type', 'video', '--id', '1000000000000000011', '--execute'], freshState({ videos: [a, b, c] }));
    assert.equal(r.code, 0, r.err);
    assert.equal(writesOf(r)[0].query.video_id_list, b.itemId, 'the row whose id equals, not the one that merely contains it');
    assert.deepEqual(r.state.videos.map((x) => x.materialId), [a.materialId, c.materialId]);
    for (const wrong of ['100000000000000001', '1000000000000000', '10000000000000000112', '112', '1000000000000000113']) {
        const miss = await go(['--type', 'video', '--id', wrong, '--execute'], freshState({ videos: [a, b, c] }));
        assert.equal(miss.code, 1, wrong);
        assert.equal(item(miss, wrong).outcome, 'FAILED', wrong);
        assert.equal(item(miss, wrong).notSent, true, wrong);
        assert.deepEqual(writesOf(miss), [], wrong);
    }
});

test('an approved --from name that no longer holds: STATE_CONFLICT and nothing is sent; one that holds adds the conflict re-read before the write', async () => {
    const drift = await go(['--type', 'video', '--id', V(1), '--from', '别的名字', '--execute'], freshState());
    assert.equal(drift.code, 1);
    assert.equal(item(drift, V(1)).outcome, 'STATE_CONFLICT');
    assert.match(item(drift, V(1)).detail, /approved baseline was 别的名字, but this target currently reads 测试视频1/);
    assert.deepEqual(writesOf(drift), []);
    const preview = await go(['--type', 'video', '--id', V(1), '--from', '别的名字'], freshState());
    assert.equal(preview.code, 0, preview.err);
    assert.equal(item(preview, V(1)).outcome, 'STATE_CONFLICT');
    assert.match(preview.err, /\[PREVIEW\] 1 target\(s\) would be refused/);
    const ok = await go(['--type', 'video', '--id', V(1), '--from', '测试视频1', '--execute'], freshState());
    assert.equal(ok.code, 0, ok.err);
    assert.deepEqual(ok.seen, [`GET ${LIST.video}`, `GET ${LIST.video}`, `GET ${PATHS.unbind.video}`, `GET ${LIST.video}`], 'listing, the compare-and-set re-read, the write, the read-back');
});

test('the material is renamed or gone between the read and the write (the compare-and-set re-read): STATE_CONFLICT, nothing sent', async () => {
    const state = freshState();
    let reads = 0;
    state.listBroken = (type) => {
        reads += 1;
        if (reads < 2) return undefined;
        return { status_code: 0, message: 'success', data: { personalVideos: [video(1, { title: '被别人改过' })], total: '1', hasMore: false } };
    };
    const renamed = await go(['--type', 'video', '--id', V(1), '--from', '测试视频1', '--execute'], state);
    assert.equal(renamed.code, 1);
    assert.equal(item(renamed, V(1)).outcome, 'STATE_CONFLICT');
    assert.match(item(renamed, V(1)).detail, /state changed after approval \(approved 测试视频1, now 被别人改过\)/);
    assert.deepEqual(writesOf(renamed), []);
    const gone = freshState();
    let n = 0;
    gone.listBroken = () => { n += 1; return n < 2 ? undefined : { status_code: 0, message: 'success', data: { personalVideos: [], total: '0', hasMore: false } }; };
    const vanished = await go(['--type', 'video', '--id', V(1), '--from', '测试视频1', '--execute'], gone);
    assert.equal(item(vanished, V(1)).outcome, 'STATE_CONFLICT');
    assert.match(item(vanished, V(1)).detail, /could not be re-read immediately before writing; nothing was sent/);
    assert.deepEqual(writesOf(vanished), []);
});

test('a material that is not in the listing is not sent: a listing read to its end → not found (FAILED, notSent, unlocated); a bounded scan that did not reach it → blocked with the reason', async () => {
    const absent = await go(['--type', 'image', '--id', '1000000000000000999', '--execute'], freshState());
    assert.equal(absent.code, 1);
    assert.deepEqual([item(absent, '1000000000000000999').outcome, item(absent, '1000000000000000999').notSent, item(absent, '1000000000000000999').unlocated, item(absent, '1000000000000000999').blocked], ['FAILED', true, true, false]);
    assert.match(item(absent, '1000000000000000999').detail, /is not in the account's image list \(2 rows read\); nothing is sent for it/);
    assert.deepEqual(writesOf(absent), []);
    const many = Array.from({ length: 5 }, (_, i) => video(i + 1));
    const bounded = await go(['--type', 'video', '--id', '1000000000000000999', '--page-size', '2', '--max-pages', '1', '--execute'], freshState({ videos: many }));
    assert.equal(bounded.code, 1);
    assert.match(item(bounded, '1000000000000000999').detail, /was not among the 2 rows of the 1 listing page\(s\) read \(the listing has more: raise --max-pages\)/);
    assert.deepEqual([item(bounded, '1000000000000000999').unlocated, item(bounded, '1000000000000000999').blocked], [false, true]);
    assert.deepEqual(writesOf(bounded), []);
});

test('the platform refuses: FAILED with its own words (an account id it repeats is masked), the read-back confirms nothing moved, ONE write, exit 1 — for all three libraries', async () => {
    for (const [type, id] of [['video', V(1)], ['image', I(1)], ['atlas', A(1)]]) {
        const state = freshState({ write: 'refuse' });
        const r = await go(['--type', type, '--id', id, '--execute'], state);
        assert.equal(r.code, 1, type);
        assert.equal(item(r, id).outcome, 'FAILED', type);
        assert.match(item(r, id).detail, /the platform refused this write and said why: status_code 40001 — 操作失败 <digits>/, type);
        assert.match(item(r, id).detail, /A later read confirms the value did not change/, type);
        assert.equal(writesOf(r).length, 1, `${type}: never retried`);
        assert.deepEqual(r.json().restore, [], type);
        // the platform said no, so nothing was applied: the material that is still listed is no lag, and the read-back is ONE read that waits for nothing
        assert.deepEqual(r.waits, [], type);
        assert.equal(state.listReads.length, 2, `${type}: the listing before the write, and one read-back`);
        assert.equal(r.json().readBack.reads, undefined, type);
        noSecrets(r);
    }
});

test('the answer is lost after the platform applied the delete: INDETERMINATE → read back → OBSERVED_DESIRED_STATE, never a success, never re-sent; an empty 200 the same', async () => {
    for (const write of ['lost', 'empty']) {
        const state = freshState({ write });
        const r = await go(['--type', 'video', '--id', V(1), '--execute'], state);
        assert.deepEqual(state.videos.map((x) => x.materialId), [V(2), V(3)], `${write}: the fake platform did apply it`);
        assert.equal(r.code, 1, write);
        assert.equal(item(r, V(1)).outcome, 'OBSERVED_DESIRED_STATE', write);
        assert.match(r.err, /OUTCOME_UNKNOWN/, write);
        assert.equal(writesOf(r).length, 1, `${write}: sent once`);
        assert.equal(r.json().platformWrites, 1, write);
        assert.deepEqual(r.json().restore, [], write);
        assert.deepEqual(r.waits, [], `${write}: the delete shows at the first read-back, so there is nothing to wait for`);
    }
});

/** The write request each library's delete sends, as the platform sees it ("METHOD /path"). */
const DELETE_SEEN = { video: `GET ${PATHS.unbind.video}`, image: `GET ${PATHS.unbind.image}`, atlas: `POST ${PATHS.atlasDelete}` };
/** The path of each library's delete. */
const DELETE_PATH = { video: PATHS.unbind.video, image: PATHS.unbind.image, atlas: PATHS.atlasDelete };

/**
 * A platform that acknowledges the delete of every video it is asked for and applies it AT ONCE for all of them except those of `keep` (itemIds): those it acknowledges and never applies.
 * (`state.custom` answers the delete itself; everything else is the ordinary fake.)
 */
function acknowledgeAllApplyExcept(state, keep = []) {
    state.custom = ({ path: p, url }) => {
        if (p !== PATHS.unbind.video) return undefined;
        state.writes.push(p);
        const ids = url.searchParams.get('video_id_list').split(',');
        state.videos = state.videos.filter((row) => !ids.includes(row.itemId) || keep.includes(row.itemId));
        return { status_code: 0, message: 'success', data: { failList: [], successList: ids } };
    };
    return state;
}

/**
 * A platform that acknowledges the delete of the video `gone` and shows it in the listing only after `stale` listing REQUESTS that still show the video: the fake ticks once per listing
 * REQUEST, not per read, so a listing of three pages spends three of them in one read.
 */
function deleteShowingLate(state, { gone, stale }) {
    state.custom = ({ path: p }) => {
        if (p !== PATHS.unbind.video) return undefined;
        state.writes.push(p);
        state.pendingApply = () => { state.videos = state.videos.filter((row) => row.itemId !== gone.itemId); };
        state.lagReads = stale;
        return { status_code: 0, message: 'success', data: { failList: [], successList: [gone.itemId] } };
    };
    return state;
}

test('the listing lags behind the delete (the page itself waits 2 s before it refreshes its own): while the material is still listed the read-back is read again after a wait — a lag the first wait covers ends exactly as a delete that showed at once, and the delete is sent once', async () => {
    for (const [type, id] of [['video', V(1)], ['image', I(1)], ['atlas', A(1)]]) {
        const atOnce = await go(['--type', type, '--id', id, '--execute'], freshState());
        const state = freshState({ write: 'lag' });
        const lag = await go(['--type', type, '--id', id, '--execute'], state);
        assert.equal(lag.code, 0, `${type}: ${lag.err}`);
        assert.equal(item(lag, id).outcome, 'VERIFIED_SUCCESS', type);
        assert.equal(item(lag, id).observedValue, null, `${type}: the read-back that settled it shows the material gone`);
        assert.deepEqual(lag.json().items, atOnce.json().items, `${type}: the verdict is the one a delete that showed at once gets, word for word`);
        assert.equal(lag.json().overall, 'VERIFIED', type);
        assert.equal(lag.json().platformWrites, 1, type);
        assert.deepEqual(lag.waits, [2500], `${type}: ONE wait of 2.5 s, between the first read-back and the second`);
        // reads only: the listing before the write, the write, then the listing twice — and nothing else
        assert.deepEqual(lag.seen, [`GET ${PATHS.list[type]}`, DELETE_SEEN[type], `GET ${PATHS.list[type]}`, `GET ${PATHS.list[type]}`], type);
        assert.equal(writesOf(lag).length, 1, `${type}: the delete is never repeated`);
        // the result says how many reads it took; everything else in readBack is what a read that needed no second one reports
        assert.equal(lag.json().readBack.reads, 2, type);
        assert.deepEqual(lag.json().readBack, { ...atOnce.json().readBack, reads: 2 }, type);
        assert.deepEqual(Object.keys(lag.json().readBack), [...Object.keys(atOnce.json().readBack), 'reads'], `${type}: the key is appended to what a run that needed one read prints`);
        assert.equal(atOnce.json().readBack.reads, undefined, `${type}: a run that needed one read says nothing about reads`);
        assert.deepEqual(atOnce.waits, [], type);
    }
});

test('a listing that lags for longer than the waits cover, or a delete that was accepted and never applied: every wait is used, the delete is still sent ONCE, and the run ends as it always ended — ACCEPTED_UNVERIFIED', async () => {
    // accepted and never applied (the image stays listed for ever)
    const ignored = await go(['--type', 'image', '--id', I(1), '--execute'], freshState({ write: 'ignored' }));
    assert.equal(ignored.code, 1);
    assert.equal(item(ignored, I(1)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(ignored, I(1)).detail, /a later read still shows the previous value/);
    assert.equal(ignored.json().overall, 'UNCERTAIN');
    assert.equal(ignored.json().platformWrites, 1);
    assert.deepEqual(ignored.waits, [2500, 4000, 6000], 'all three waits are used, and no fourth is invented');
    assert.equal(ignored.json().readBack.reads, 4, 'one read more than there are waits');
    assert.deepEqual(ignored.seen, [`GET ${LIST.image}`, DELETE_SEEN.image, ...Array.from({ length: 4 }, () => `GET ${LIST.image}`)], 'reads only after the write');
    assert.equal(writesOf(ignored).length, 1);
    // a list that shows the delete from the tenth read after the write on: longer than the four reads the waits allow
    const state = freshState({ write: 'slowlag' });
    const slow = await go(['--type', 'video', '--id', V(1), '--execute'], state);
    assert.equal(slow.code, 1);
    assert.equal(item(slow, V(1)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(slow, V(1)).detail, /a later read still shows the previous value/);
    assert.deepEqual(slow.waits, [2500, 4000, 6000]);
    assert.equal(slow.json().readBack.reads, 4);
    assert.deepEqual(slow.seen, [`GET ${LIST.video}`, DELETE_SEEN.video, ...Array.from({ length: 4 }, () => `GET ${LIST.video}`)]);
    assert.equal(writesOf(slow).length, 1, 'never a second delete, however long the wait');
    assert.equal(slow.json().platformWrites, 1);
    assert.deepEqual(state.videos.map((x) => x.materialId), [V(1), V(2), V(3)], 'the fake platform has not shown the delete yet');
    // the delete did happen, only later than the tool was willing to wait: a read far enough behind shows the material gone
    let later;
    for (let n = 1; n <= 6; n += 1) {
        later = await go(['--type', 'video', '--id', V(1)], state);
        assert.equal(item(later, V(1)).unlocated, n === 6, `read ${n} after the run`);
    }
    assert.match(item(later, V(1)).detail, /is not in the account's video list/);
    assert.deepEqual(state.videos.map((x) => x.materialId), [V(2), V(3)]);
});

test('the answer is lost and the list lags: INDETERMINATE is waited for like any material that is still listed, and what the later read finds is the verdict — OBSERVED_DESIRED_STATE, never a success; the delete is sent once', async () => {
    const state = freshState();
    // the platform applies the delete from the second read on, and the connection drops before the answer arrives
    state.custom = ({ path: p }) => {
        if (p !== PATHS.unbind.video) return undefined;
        state.writes.push(p);
        state.pendingApply = () => { state.videos = state.videos.filter((row) => row.itemId !== video(1).itemId); };
        state.lagReads = 1;
        throw lostConnection();
    };
    const r = await go(['--type', 'video', '--id', V(1), '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(item(r, V(1)).outcome, 'OBSERVED_DESIRED_STATE', 'the material is gone, the answer was lost: observed, not verified');
    assert.match(r.err, /OUTCOME_UNKNOWN/);
    assert.deepEqual(r.waits, [2500]);
    assert.equal(r.json().readBack.reads, 2);
    assert.equal(writesOf(r).length, 1);
    assert.equal(r.json().platformWrites, 1);
});

test('a batch where some materials are gone at the first read-back and one never shows, WHEREVER that one stands in the batch: the read-back waits for the one that is still listed, and what was already gone stays gone in the verdict', async () => {
    for (const staying of [1, 2, 3]) {
        // the platform acknowledges all three and applies the delete of the other two
        const state = acknowledgeAllApplyExcept(freshState(), [video(staying).itemId]);
        const r = await go(['--type', 'video', '--id', `${V(1)},${V(2)},${V(3)}`, '--execute'], state);
        assert.equal(r.code, 1, `video ${staying} stays`);
        for (const n of [1, 2, 3]) {
            assert.equal(item(r, V(n)).outcome, n === staying ? 'ACCEPTED_UNVERIFIED' : 'VERIFIED_SUCCESS', `video ${n} of the batch, video ${staying} stays`);
            if (n !== staying) assert.equal(item(r, V(n)).observedValue, null, `video ${n}`);
        }
        assert.equal(r.json().overall, 'UNCERTAIN', `video ${staying} stays`);
        assert.deepEqual(r.waits, [2500, 4000, 6000], `video ${staying} stays: any material still listed keeps the read-back going, to the end of the waits — the first, the middle or the last of the batch`);
        assert.equal(r.json().readBack.reads, 4, `video ${staying} stays`);
        assert.equal(writesOf(r).length, 1, `video ${staying} stays`);
        assert.deepEqual(state.videos.map((x) => x.materialId), [V(staying)]);
    }
});

test('a material that is still listed is waited for whatever name it reads now: a delete changes the listing, not the name — a row renamed in the meantime is not a change this read-back was waiting for, and a name that is empty is a name', async () => {
    const state = freshState();
    // the platform acknowledges the delete, applies nothing, and someone renames the video in the meantime
    state.custom = ({ path: p }) => {
        if (p !== PATHS.unbind.video) return undefined;
        state.writes.push(p);
        state.videos[0].title = '被别人改过';
        return { status_code: 0, message: 'success', data: { failList: [], successList: [video(1).itemId] } };
    };
    const r = await go(['--type', 'video', '--id', V(1), '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(item(r, V(1)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.equal(item(r, V(1)).observedValue, '被别人改过', 'the read-back reports the name it read: the material is still there');
    assert.deepEqual(r.waits, [2500, 4000, 6000]);
    assert.equal(r.json().readBack.reads, 4);
    // a video whose name is the empty text is still a video that is listed: its delete showing from the second read on is waited for, and never read as "nothing to wait for"
    const unnamed = await go(['--type', 'video', '--id', V(1), '--execute'], freshState({ videos: [video(1, { title: '' }), video(2), video(3)], write: 'lag' }));
    assert.equal(unnamed.code, 0, unnamed.err);
    assert.equal(item(unnamed, V(1)).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(unnamed.waits, [2500]);
    assert.equal(unnamed.json().readBack.reads, 2);
});

test('the result describes the LAST read of the read-back, however many there were: a delete that shows from the third read on, and one that shows only at the fourth and last, end VERIFIED_SUCCESS with the block of that read', async () => {
    for (const [stale, waits] of [[2, [2500, 4000]], [3, [2500, 4000, 6000]]]) {
        // a listing of one page, so a read is one request: `stale` reads still show the video, the next one shows the library without it
        const state = deleteShowingLate(freshState(), { gone: video(1), stale });
        const r = await go(['--type', 'video', '--id', V(1), '--execute'], state);
        assert.equal(r.code, 0, `${stale} stale reads: ${r.err}`);
        assert.equal(item(r, V(1)).outcome, 'VERIFIED_SUCCESS', `${stale} stale reads`);
        assert.equal(item(r, V(1)).observedValue, null, `${stale} stale reads: the read that settled it shows the material gone`);
        assert.deepEqual(r.waits, waits, `${stale} stale reads: one wait for each read that was not enough`);
        // the last read saw the library WITHOUT the video (two rows); every read before it saw three
        assert.deepEqual(r.json().readBack, { complete: true, pagesRead: 1, rowsRead: 2, maxPages: 10, notReturned: 0, cut: false, reads: stale + 1 }, `${stale} stale reads`);
        assert.deepEqual(r.seen, [`GET ${LIST.video}`, DELETE_SEEN.video, ...Array.from({ length: stale + 1 }, () => `GET ${LIST.video}`)], `${stale} stale reads: reads only after the write`);
        assert.equal(writesOf(r).length, 1, `${stale} stale reads: the delete is never repeated`);
    }
});

test('a wall met by a later read of the read-back ends the run there (76): no further read, the delete was sent once, and the result describes the last read that completed', async () => {
    for (const [wallAt, waits, reads] of [[3, [2500], undefined], [4, [2500, 4000], 2]]) {
        const state = freshState({ write: 'ignored' });
        let scans = 0;
        // scan 1 is the listing before the write, scan 2 the first read-back
        state.listBroken = () => { scans += 1; return scans === wallAt ? raw({ sent: true, status: 429, text: '{}', headerNames: [] }) : undefined; };
        const r = await go(['--type', 'video', '--id', V(1), '--execute'], state);
        assert.equal(r.code, 76, `wall at scan ${wallAt}`);
        assert.equal(scans, wallAt, 'no request after the one that met the wall');
        assert.deepEqual(r.waits, waits, 'one wait for each read that completed and was not enough');
        assert.equal(item(r, V(1)).outcome, 'ACCEPTED_UNVERIFIED');
        assert.match(item(r, V(1)).detail, /verification read stopped/);
        assert.equal(r.json().stop.kind, 'wall');
        assert.equal(r.json().stop.requestSent, false, 'the wall met the read, not the write');
        assert.equal(r.json().platformWrites, 1);
        assert.equal(writesOf(r).length, 1, 'the delete is never repeated');
        // the block is the last read that COMPLETED; `reads` counts the ones that did (and is absent for one)
        assert.deepEqual(r.json().readBack, { complete: true, pagesRead: 1, rowsRead: 3, maxPages: 10, notReturned: 0, cut: false, ...(reads === undefined ? {} : { reads }) }, `wall at scan ${wallAt}`);
    }
});

test('a read of the read-back that FAILS leaves every material at what the delete\'s answer gave it, also one that an earlier read had shown gone: a wall ends the run (76), a listing that changed shape fails the read (1); the delete was sent once and nothing is read further', async () => {
    const failures = [
        { what: 'a wall', code: 76, answer: () => raw({ sent: true, status: 429, text: '{}', headerNames: [] }), detail: /verification read stopped \(\[RISK_CONTROL\]/ },
        { what: 'a listing that changed shape', code: 1, answer: () => ({ status_code: 0, message: 'success', data: { wrong: true } }), detail: /verification read failed: \[SCHEMA_MISMATCH\]/ },
    ];
    for (const { what, code, answer, detail } of failures) {
        // the platform acknowledges both videos and applies the delete of the first only: the first read-back shows video 1 gone and video 2 still listed, so the read-back goes on — and its second read fails
        const state = acknowledgeAllApplyExcept(freshState(), [video(2).itemId]);
        let scans = 0;
        // scan 1 is the listing before the write, scan 2 the first read-back, scan 3 the second
        state.listBroken = () => { scans += 1; return scans === 3 ? answer() : undefined; };
        const r = await go(['--type', 'video', '--id', `${V(1)},${V(2)}`, '--execute'], state);
        assert.equal(r.code, code, what);
        assert.equal(scans, 3, `${what}: no request after the read that failed`);
        assert.deepEqual(r.waits, [2500], `${what}: one wait, for the first read that was not enough`);
        // video 1 was shown gone by the first read-back, and is not VERIFIED_SUCCESS: the read that failed hands no result back, so what the first one showed is kept for no material — never kinder than the
        // evidence kept. This pins the limitation the command's header and help state; a write base that keeps the last completed result together with the stop changes it, and this test with it, on purpose.
        for (const n of [1, 2]) {
            assert.equal(item(r, V(n)).outcome, 'ACCEPTED_UNVERIFIED', `${what}: video ${n}`);
            assert.match(item(r, V(n)).detail, /^accepted by the platform; not yet re-read — /, `${what}: video ${n}: the words the delete's answer gave it`);
            assert.match(item(r, V(n)).detail, detail, `${what}: video ${n}`);
        }
        assert.equal(r.json().overall, 'UNCERTAIN', what);
        assert.equal(writesOf(r).length, 1, `${what}: the delete is never repeated`);
        assert.equal(r.json().platformWrites, 1, what);
        assert.deepEqual(state.videos.map((x) => x.materialId), [V(2), V(3)], `${what}: the fake platform did delete video 1`);
        // the block describes the last read that COMPLETED (the first: the library without video 1, which no item uses), and `reads` counts the ones that did — one, so it is absent
        assert.deepEqual(r.json().readBack, { complete: true, pagesRead: 1, rowsRead: 2, maxPages: 10, notReturned: 0, cut: false }, what);
        assert.equal(r.json().stop?.kind, code === 76 ? 'wall' : undefined, what);
    }
});

test('a wall (76) and a login that is gone (77) in the write\'s answer: INDETERMINATE, no read-back, the run says the write was sent; a request the page could not start is FAILED, notSent', async () => {
    const wall = await go(['--type', 'video', '--id', V(1), '--execute'], freshState({ write: 'wall' }));
    assert.equal(wall.code, 76);
    assert.equal(item(wall, V(1)).outcome, 'INDETERMINATE');
    assert.equal(wall.json().stop.requestSent, true);
    assert.match(wall.err, /RISK_CONTROL.*The write was sent/);
    assert.equal(wall.factory.sent.at(-1).path, PATHS.unbind.video, 'nothing was read after the wall');
    assert.deepEqual(wall.waits, [], 'no read-back, so no wait');
    const login = await go(['--type', 'atlas', '--id', A(1), '--execute'], freshState({ write: 'login' }));
    assert.equal(login.code, 77);
    assert.equal(item(login, A(1)).outcome, 'INDETERMINATE');
    assert.equal(login.json().stop.kind, 'login');
    assert.deepEqual(login.waits, []);
    const state = freshState({ custom: ({ path: p }) => (p === PATHS.unbind.video ? raw({ sent: false, error: 'could not create the request: refused by the page' }) : undefined) });
    const notSent = await go(['--type', 'video', '--id', V(1), '--execute'], state);
    assert.equal(notSent.code, 1);
    assert.equal(item(notSent, V(1)).outcome, 'FAILED');
    assert.equal(item(notSent, V(1)).notSent, true);
    assert.equal(notSent.json().platformWrites, 0);
    assert.deepEqual(state.videos.length, 3);
    assert.deepEqual(notSent.waits, [], 'a request that never left has nothing to be read back');
});

test('a batch where the platform fails ONE material by name: that one is FAILED (the fact that it was listed for an image and a video, its statusCode for a 图文) and the read-back confirms it stayed; the others are VERIFIED — PARTIAL', async () => {
    const video2 = await go(['--type', 'video', '--id', `${V(1)},${V(2)}`, '--execute'], freshState({ write: 'partial' }));
    assert.equal(video2.code, 1);
    assert.equal(item(video2, V(1)).outcome, 'FAILED');
    assert.ok(item(video2, V(1)).detail.startsWith(`the platform listed ${video(1).itemId} in failList`), item(video2, V(1)).detail);
    assert.match(item(video2, V(1)).detail, /A later read confirms the value did not change/);
    assert.equal(item(video2, V(2)).outcome, 'VERIFIED_SUCCESS');
    assert.equal(video2.json().overall, 'PARTIAL');
    assert.deepEqual(video2.state.videos.map((x) => x.materialId), [V(1), V(3)]);
    const images = await go(['--type', 'image', '--id', `${I(1)},${I(2)}`, '--execute'], freshState({ write: 'partial' }));
    assert.equal(item(images, I(1)).outcome, 'FAILED');
    assert.match(item(images, I(1)).detail, /^the platform listed tos-cn-i-test\/img1 in failUris\./, 'a failure lists the uri and gives no words (none has been seen)');
    assert.equal(item(images, I(2)).outcome, 'VERIFIED_SUCCESS');
    const atlases = await go(['--type', 'atlas', '--id', `${A(1)},${A(2)}`, '--execute'], freshState({ write: 'partial' }));
    assert.equal(item(atlases, A(1)).outcome, 'FAILED');
    assert.match(item(atlases, A(1)).detail, /^the platform answered statusCode 4001 for it/);
    assert.equal(item(atlases, A(2)).outcome, 'VERIFIED_SUCCESS');
    for (const r of [video2, images, atlases]) assert.equal(writesOf(r).length, 1, 'one request for the batch');
    // the material the platform named as failed is listed because the platform said no, not because the list is slow: it is not waited for (the other one was gone at the first read-back)
    for (const r of [video2, images, atlases]) {
        assert.deepEqual(r.waits, []);
        assert.equal(r.json().readBack.reads, undefined);
    }
});

test('a batch where the platform names SOME materials as failed while the list lags for another: the read-back waits for that one and never for those that were refused — they are FAILED, it is VERIFIED', async () => {
    // the first TWO materials of the batch are named in failList / failUris / updateResults; the delete of the third shows from the second read on
    const partialLag = (type) => {
        const state = freshState({ images: [image(1), image(2), image(3)], atlases: [atlas(1), atlas(2), atlas(3)] });
        state.custom = ({ path: p, url, body }) => {
            if (p !== PATHS.unbind.video && p !== PATHS.unbind.image && p !== PATHS.atlasDelete) return undefined;
            state.writes.push(p);
            const ids = type === 'atlas' ? body.materialIds : url.searchParams.get(type === 'video' ? 'video_id_list' : 'image_id_list').split(',');
            const failing = ids.slice(0, 2);
            const rest = ids.slice(2);
            const key = { video: 'videos', image: 'images', atlas: 'atlases' }[type];
            const idOf = (row) => (type === 'video' ? row.itemId : type === 'image' ? row.imageUris[0] : row.materialId);
            state.pendingApply = () => { state[key] = state[key].filter((row) => !rest.includes(idOf(row))); };
            state.lagReads = 1;
            if (type === 'video') return { status_code: 0, message: 'success', data: { failList: failing, successList: rest } };
            if (type === 'image') return { status_code: 0, message: 'success', data: { failUris: { [AAVID]: failing }, successUris: { [AAVID]: rest } } };
            return { status_code: 0, message: 'success', data: { updateResults: [...failing.map((id) => ({ materialId: id, statusCode: 4001 })), ...rest.map((id) => ({ materialId: id, statusCode: 0 }))] } };
        };
        return state;
    };
    for (const [type, ids] of [['video', [V(1), V(2), V(3)]], ['image', [I(1), I(2), I(3)]], ['atlas', [A(1), A(2), A(3)]]]) {
        const r = await go(['--type', type, '--id', ids.join(','), '--execute'], partialLag(type));
        assert.equal(r.code, 1, type);
        for (const refused of ids.slice(0, 2)) {
            assert.equal(item(r, refused).outcome, 'FAILED', `${type} ${refused}`);
            assert.match(item(r, refused).detail, /A later read confirms the value did not change/, `${type} ${refused}`);
        }
        assert.equal(item(r, ids[2]).outcome, 'VERIFIED_SUCCESS', `${type}: its delete showed from the second read on`);
        assert.equal(r.json().overall, 'PARTIAL', type);
        assert.deepEqual(r.waits, [2500], `${type}: ONE wait, for the material whose delete was accepted — not three, for the ones that were refused`);
        assert.equal(r.json().readBack.reads, 2, type);
        assert.equal(writesOf(r).length, 1, `${type}: one request for the batch, never repeated`);
    }
});

test('a material the answer NAMES as failed is FAILED and is not waited for, also when the same answer carries something that cannot be read: the answer is untrustworthy for everything else, not for what it names', async () => {
    // each answer names the material as failed and carries one more thing that is no id text / no object / no list
    const answers = {
        video: { failList: [video(1).itemId, { reason: 'x' }], successList: [] },
        image: { failUris: { [AAVID]: [image(1).imageUris[0]] }, successUris: [] },
        atlas: { updateResults: [{ materialId: A(1), statusCode: 4001 }, null] },
    };
    const anomaly = { video: /failList carries an element that is not an id text/, image: /successUris is present but is not an object/, atlas: /updateResults element 1 is not an object/ };
    for (const [type, id] of [['video', V(1)], ['image', I(1)], ['atlas', A(1)]]) {
        const state = freshState();
        state.custom = ({ path: p }) => {
            if (p !== DELETE_PATH[type]) return undefined;
            state.writes.push(p);
            return { status_code: 0, message: 'success', data: answers[type] };
        };
        const r = await go(['--type', type, '--id', id, '--execute'], state);
        assert.equal(r.code, 1, type);
        // the answer really is untrustworthy, and still names the material
        assert.match(r.json().anomalies.join(' | '), anomaly[type], type);
        assert.equal(item(r, id).outcome, 'FAILED', type);
        assert.match(item(r, id).detail, /A later read confirms the value did not change/, type);
        // it is still listed because the platform said no, not because the list is slow: ONE read, no wait
        assert.deepEqual(r.waits, [], `${type}: what the answer names is not waited for, whatever else the answer carries`);
        assert.equal(state.listReads.length, 2, `${type}: the listing before the write, and one read-back`);
        assert.equal(r.json().readBack.reads, undefined, type);
        assert.equal(writesOf(r).length, 1, `${type}: never retried`);
    }
});

test('an answer whose elements are not the id text cannot be tied to a material: every target is INDETERMINATE until the read-back shows it gone — OBSERVED_DESIRED_STATE, never VERIFIED_SUCCESS', async () => {
    for (const [type, id] of [['video', V(1)], ['image', I(1)], ['atlas', A(1)]]) {
        const state = freshState({ write: 'unnamed' });
        // the atlas answer of the fake carries { statusCode: 0 } elements with no materialId: with ONE target and ONE element that one element is about the target (fine),
        // so the unattributable case for it is two targets
        const ids = type === 'atlas' ? `${A(1)},${A(2)}` : id;
        const r = await go(['--type', type, '--id', ids, '--execute'], state);
        if (type === 'atlas') {
            assert.equal(item(r, A(1)).outcome, 'OBSERVED_DESIRED_STATE', type);
            assert.match(item(r, A(1)).detail, /the write answer was structurally inconsistent, so it cannot be attributed per target: updateResults element 0 names no material/, type);
        } else {
            assert.equal(item(r, id).outcome, 'OBSERVED_DESIRED_STATE', type);
            assert.match(item(r, id).detail, type === 'video' ? /carries an element that is not an id text/ : /failUris is present but is not an object/, type);
        }
        assert.equal(r.code, 1, type);
        assert.equal(r.json().platformWrites, 1, type);
        assert.deepEqual(r.waits, [], `${type}: the delete showed at the first read-back`);
    }
});

test('parseDeleteAnswer: what is attributed from each library\'s answer, and what makes it untrustworthy', () => {
    const opts = (ids, idKind = 'materialId') => ({ expectedIds: ids, idKind, endpointName: 'x', contract: undefined, knownNotices: [], envelope: null });
    const parse = (type, data, ids) => materialDelete.parseDeleteAnswer(type)(data, opts(ids));
    // video: failList a list (required), successList a list
    let p = parse('video', { failList: [], successList: ['a', 'b'] }, ['a', 'b']);
    assert.deepEqual([...p.acknowledgedIds].sort(), ['a', 'b']);
    assert.deepEqual([p.trustworthy, p.hasExplicitFailure, p.anomalies], [true, false, []]);
    p = parse('video', { failList: ['a'], successList: ['b'] }, ['a', 'b']);
    assert.deepEqual([...p.failuresById.keys()], ['a']);
    assert.match(p.failuresById.get('a'), /listed a in failList/);
    assert.equal(p.trustworthy, true);
    assert.equal(parse('video', { failList: [] }, ['a']).acknowledgedIds.size, 0, 'no list of successes: only acceptance (the read-back decides)');
    // the real answer's form (2026-10-14): successList is a LIST OF OBJECTS, each keyed (the advertiser id) and holding a list; the ids in the lists are the acknowledgements, the keys are not
    p = parse('video', { failList: [], successList: [{ acct: ['a'] }] }, ['a']);
    assert.deepEqual([...p.acknowledgedIds], ['a']);
    assert.deepEqual([p.trustworthy, p.hasExplicitFailure, p.anomalies], [true, false, []]);
    p = parse('video', { failList: [], successList: [{ acct: ['a', 'b'] }, { other: ['c'] }] }, ['a', 'b', 'c']);
    assert.deepEqual([...p.acknowledgedIds].sort(), ['a', 'b', 'c'], 'every entry of every element is read');
    p = parse('video', { failList: [], successList: ['a', { acct: ['b'] }] }, ['a', 'b']);
    assert.deepEqual([...p.acknowledgedIds].sort(), ['a', 'b'], 'the two forms may be mixed');
    p = parse('video', { failList: ['a'], successList: [{ acct: ['b'] }] }, ['a', 'b']);
    assert.deepEqual([...p.acknowledgedIds], ['b']);
    assert.ok(p.failuresById.has('a'));
    assert.equal(parse('video', { failList: [], successList: [{}] }, ['a']).acknowledgedIds.size, 0, 'an element that holds nothing acknowledges nobody');
    assert.equal(parse('video', { failList: [], successList: [{ acct: ['a'] }] }, ['a']).acknowledgedIds.has('acct'), false, 'the key is not an id');
    for (const bad of [{ acct: 'a' }, { acct: [7] }, { acct: [''] }, { acct: [null] }, { acct: [['a']] }, { acct: { a: 1 } }, [['a']]]) {
        const q = parse('video', { failList: [], successList: [bad] }, ['a']);
        assert.equal(q.trustworthy, false, JSON.stringify(bad));
        assert.match(q.anomalies.join(' '), /cannot be tied to a material/, JSON.stringify(bad));
    }
    assert.match(parse('video', { failList: [], successList: [{ acct: 'a' }] }, ['a']).anomalies.join(' '), /not a list of ids \(it is text\(1\)\)/, 'the words say ids, not uris, and the KIND of what was there');
    assert.match(parse('video', { failList: [], successList: [{ acct: [7] }] }, ['a']).anomalies.join(' '), /not an id text \(it is int\)/, 'a number in the list: the words say so (and "an id", not "a id")');
    assert.match(parse('video', { failList: [], successList: [{ acct: [['a', 3]] }] }, ['a']).anomalies.join(' '), /\(it is list\(2\) of text\(1\) \| int\)/, 'a list in the list: its length and the kinds of its first elements');
    assert.match(parse('video', { failList: [], successList: [{ acct: [{ k: 1 }] }] }, ['a']).anomalies.join(' '), /\(it is object\(1 keys: k\)\)/, 'the NAMES of the keys, when they are ordinary field names');
    assert.doesNotMatch(parse('video', { failList: [], successList: [{ acct: ['SECRET-ID-TEXT', 5.5] }] }, ['SECRET-ID-TEXT']).anomalies.join(' '), /SECRET-ID-TEXT|5\.5/, 'a kind never carries a value');
    assert.equal(parse('video', { failList: [], successList: [{ acct: ['a', 'stranger'] }] }, ['a']).trustworthy, false, 'an id that was not a target, inside the keyed form');
    assert.equal(parse('video', { failList: [], successList: [{ acct: ['a'] }, { acct: ['a'] }] }, ['a']).trustworthy, false, 'the same id twice, inside the keyed form');
    assert.equal(parse('video', { failList: [], successList: [{ acct: ['a'] }] }, ['a', 'b']).trustworthy, false, 'an enumerating list that never mentions a target, inside the keyed form');
    for (const bad of [{}, { failList: null }, { failList: {} }, { failList: 'a' }, { failList: [], successList: {} }, { failList: [3] }, { failList: [{ id: 'a' }] }, { failList: [''] }, { failList: [], successList: [null] }]) {
        assert.equal(parse('video', bad, ['a']).trustworthy, false, JSON.stringify(bad));
    }
    assert.equal(parse('video', { failList: [], successList: ['a', 'stranger'] }, ['a']).trustworthy, false, 'an id that was not a target');
    assert.equal(parse('video', { failList: [], successList: ['a', 'a'] }, ['a']).trustworthy, false, 'the same id twice');
    assert.equal(parse('video', { failList: [], successList: ['a'] }, ['a', 'b']).trustworthy, false, 'an enumerating list that never mentions a target');
    // image: failUris / successUris are objects keyed by the ADVERTISER id whose values list the uris (the real answer); the uris are the ids, the keys are not
    p = parse('image', { failUris: {}, successUris: { acct: ['u1'] } }, ['u1']);
    assert.deepEqual([...p.acknowledgedIds], ['u1']);
    assert.equal(p.trustworthy, true);
    p = parse('image', { failUris: {}, successUris: { acct: ['u1', 'u2'], other: ['u3'] } }, ['u1', 'u2', 'u3']);
    assert.deepEqual([...p.acknowledgedIds].sort(), ['u1', 'u2', 'u3'], 'every owner entry is read');
    p = parse('image', { failUris: { acct: ['u1'] }, successUris: {} }, ['u1']);
    assert.match(p.failuresById.get('u1'), /listed u1 in failUris/, 'a failure names no words: only that it was listed');
    p = parse('image', { failUris: { acct: ['u1'] }, successUris: { acct: ['u2'] } }, ['u1', 'u2']);
    assert.deepEqual([...p.acknowledgedIds], ['u2']);
    assert.ok(p.failuresById.has('u1'));
    assert.equal(parse('image', {}, ['u1']).trustworthy, true, 'the page counts a missing failUris as none');
    assert.equal(parse('image', {}, ['u1']).acknowledgedIds.size, 0);
    assert.equal(parse('image', { failUris: {}, successUris: {} }, ['u1']).acknowledgedIds.size, 0, 'an answer that lists no uri acknowledges nobody');
    for (const bad of [{ failUris: [] }, { failUris: 'x' }, { failUris: {}, successUris: [] }, { failUris: { acct: 7 } }, { failUris: { acct: '正在使用' } }, { failUris: {}, successUris: { acct: '' } },
        { failUris: {}, successUris: { acct: [''] } }, { failUris: {}, successUris: { acct: [7] } }, { failUris: { acct: ['stranger'] } }, { failUris: {}, successUris: { acct: ['stranger'] } }, { failUris: {}, successUris: { u1: '' } }]) {
        assert.equal(parse('image', bad, ['u1']).trustworthy, false, JSON.stringify(bad));
    }
    // atlas: updateResults [{ statusCode, materialId? }]
    p = parse('atlas', { updateResults: [{ materialId: 'm1', statusCode: 0 }, { materialId: 'm2', statusCode: 7, message: '不可删' }] }, ['m1', 'm2']);
    assert.deepEqual([...p.acknowledgedIds], ['m1']);
    assert.match(p.failuresById.get('m2'), /statusCode 7 for it — 不可删/);
    p = parse('atlas', { updateResults: [{ materialId: 401, statusCode: 0 }] }, ['401']);
    assert.deepEqual([...p.acknowledgedIds], ['401'], 'a whole-number materialId is the same id as text');
    p = parse('atlas', { updateResults: [{ statusCode: 0 }] }, ['m1']);
    assert.deepEqual([...p.acknowledgedIds], ['m1'], 'ONE target and ONE element without an id: that element is about it');
    p = parse('atlas', { updateResults: [{ statusCode: 5 }] }, ['m1']);
    assert.deepEqual([...p.failuresById.keys()], ['m1']);
    for (const bad of [{}, { updateResults: {} }, { updateResults: [null] }, { updateResults: [{ materialId: 'm1' }] }, { updateResults: [{ materialId: 'm1', statusCode: '0' }] }, { updateResults: [{ materialId: 'm1', statusCode: 1.5 }] },
        { updateResults: [{ statusCode: 0 }, { statusCode: 0 }] }, { updateResults: [{ materialId: 'stranger', statusCode: 0 }] }, { updateResults: [{ materialId: 1000000000000000401.5, statusCode: 0 }] }]) {
        assert.equal(parse('atlas', bad, ['m1', 'm2'].slice(0, 'updateResults' in bad && Array.isArray(bad.updateResults) && bad.updateResults.length === 2 ? 2 : 1)).trustworthy, false, JSON.stringify(bad));
    }
    // an unknown type is not looked up in an object's prototype
    for (const type of ['constructor', '__proto__', 'toString', '', 'hasOwnProperty']) assert.throws(() => materialDelete.parseDeleteAnswer(type), /no delete for type/, type);
});

test('a material is shown GONE only by a listing that ENDED without it: one that a bounded scan cannot reach proves nothing — "re-read did not return this target", never VERIFIED_SUCCESS', async () => {
    const many = Array.from({ length: 6 }, (_, i) => video(i + 1));
    const r = await go(['--type', 'video', '--id', V(1), '--page-size', '2', '--max-pages', '1', '--execute'], freshState({ videos: many }));
    assert.equal(r.code, 1);
    assert.equal(item(r, V(1)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(r, V(1)).detail, /re-read did not return this target/);
    assert.deepEqual(r.state.videos.map((x) => x.materialId), many.slice(1).map((x) => x.materialId), 'the fake platform did delete it');
    // the result says the read-back was cut, so that the generic "re-read did not return this target" is not read as a delete that did not happen
    assert.deepEqual(r.json().readBack, { complete: false, pagesRead: 1, rowsRead: 2, maxPages: 1, notReturned: 1, cut: true });
    // a material the read could not judge is not waited for: waiting does not make a listing that was cut reach its end
    assert.deepEqual(r.waits, []);
    assert.equal(r.state.listReads.length, 2, 'the listing before the write, and ONE read-back');
    assert.match(r.json().readBackNote, /the read-back listing was cut at --max-pages \(1 page, 2 rows\) without reaching its end, so a material missing from it is not proven gone/);
    assert.match(r.json().readBackNote, /raise --max-pages/);
    assert.match(r.err, /the read-back listing was cut at --max-pages/);
    assert.equal(r.json().listing.complete, false, 'the listing block is the read BEFORE the write; the read-back has its own block');
    // a listing that ends inside the bound proves it (page size 2, 3 rows, bound 5: the read-back reaches the end)
    const wide = await go(['--type', 'video', '--id', V(1), '--page-size', '2', '--max-pages', '5', '--execute'], freshState({ videos: [video(1), video(2), video(3)] }));
    assert.equal(item(wide, V(1)).outcome, 'VERIFIED_SUCCESS');
    assert.equal(wide.state.videos.length, 2);
    assert.deepEqual(wide.json().readBack, { complete: true, pagesRead: 1, rowsRead: 2, maxPages: 5, notReturned: 0, cut: false });
    assert.equal(wide.json().readBackNote, undefined);
    // a big library with the default bound (10 pages of 50): the delete goes through, the read-back cannot reach the end — the same words, the way out is --max-pages
    const big = Array.from({ length: 600 }, (_, i) => video(i + 1));
    const long = await go(['--type', 'video', '--id', V(1), '--execute'], freshState({ videos: big }));
    assert.equal(item(long, V(1)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.equal(long.json().readBack.cut, true);
    assert.equal(long.json().readBack.pagesRead, 10);
    assert.deepEqual(long.waits, [], 'ten pages read and the end not reached: nothing is waited for');
    assert.equal(long.json().readBack.reads, undefined);
    const raised = await go(['--type', 'video', '--id', V(1), '--max-pages', '13', '--execute'], freshState({ videos: big }));
    assert.equal(item(raised, V(1)).outcome, 'VERIFIED_SUCCESS');
    assert.equal(raised.json().readBack.cut, false);
    assert.equal(raised.json().readBack.complete, true);
    // a preview and a run that sent nothing have no read-back
    const preview = await go(['--type', 'video', '--id', V(1)], freshState());
    assert.equal(preview.json().readBack, undefined);
    assert.match(materialDelete.help, /raise --max-pages so that the read-back can reach the end/);
});

test('every read of the read-back looks through the same pages: a material deep in a library is found again by the second read, and a --max-pages that cuts the first read cuts every read', async () => {
    const deep = video(120); // page 3 of 50
    // 130 videos: the listing before the write is three pages, and so is each read-back. The first read-back (requests 4-6) still shows the video, the second (7-9) shows it gone.
    const state = deleteShowingLate(freshState({ videos: Array.from({ length: 130 }, (_, n) => video(n + 1)) }), { gone: deep, stale: 3 });
    const r = await go(['--type', 'video', '--id', deep.materialId, '--execute'], state);
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r, deep.materialId).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r, deep.materialId).observedValue, null);
    assert.deepEqual(r.waits, [2500]);
    assert.deepEqual(r.json().readBack, { complete: true, pagesRead: 3, rowsRead: 129, maxPages: 10, notReturned: 0, cut: false, reads: 2 });
    assert.deepEqual(state.listReads.map((x) => x.page), [1, 2, 3, 1, 2, 3, 1, 2, 3], 'the listing before the write and each of the two read-backs: the same three pages');
    assert.equal(writesOf(r).length, 1);
    // the bound is the run's, for every read: 160 videos and --max-pages 3. The first read-back still shows the video (page 3) and does not reach the end of the listing; the second reads the
    // same three pages, does not find the video and does not reach the end either — a read that is given more pages than the run allows would judge it gone
    const bounded = deleteShowingLate(freshState({ videos: Array.from({ length: 160 }, (_, n) => video(n + 1)) }), { gone: deep, stale: 3 });
    const cut = await go(['--type', 'video', '--id', deep.materialId, '--max-pages', '3', '--execute'], bounded);
    assert.equal(cut.code, 1);
    assert.equal(item(cut, deep.materialId).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(cut, deep.materialId).detail, /re-read did not return this target/);
    assert.deepEqual(cut.waits, [2500]);
    assert.deepEqual(cut.json().readBack, { complete: false, pagesRead: 3, rowsRead: 150, maxPages: 3, notReturned: 1, cut: true, reads: 2 });
    assert.match(cut.json().readBackNote, /cut at --max-pages \(3 pages, 150 rows\)/);
    assert.deepEqual(bounded.listReads.map((x) => x.page), [1, 2, 3, 1, 2, 3, 1, 2, 3], 'never a fourth page, in any read');
    assert.equal(writesOf(cut).length, 1);
});

test('a material the read-back could not judge is not waited FOR, but it does not end the waiting for another: video 1 stays listed and video 4 was deleted beyond the pages the read looks through — every wait is used and video 4 stays unproven', async () => {
    const seven = () => Array.from({ length: 7 }, (_, n) => video(n + 1));
    // 7 videos read 2 to a page, at most 2 pages: the four rows the read sees. The platform acknowledges both and applies the delete of video 4 only.
    const state = acknowledgeAllApplyExcept(freshState({ videos: seven() }), [video(1).itemId]);
    const r = await go(['--type', 'video', '--id', `${V(1)},${V(4)}`, '--page-size', '2', '--max-pages', '2', '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(item(r, V(1)).outcome, 'ACCEPTED_UNVERIFIED', 'still listed: waited for to the end');
    assert.match(item(r, V(1)).detail, /a later read still shows the previous value/);
    assert.equal(item(r, V(4)).outcome, 'ACCEPTED_UNVERIFIED', 'deleted, but beyond what the read looks through: not proven');
    assert.match(item(r, V(4)).detail, /re-read did not return this target/);
    assert.deepEqual(r.waits, [2500, 4000, 6000], 'the material that is still listed keeps the read-back going, although the other one cannot be judged by any read');
    assert.deepEqual(r.json().readBack, { complete: false, pagesRead: 2, rowsRead: 4, maxPages: 2, notReturned: 1, cut: true, reads: 4 });
    assert.equal(writesOf(r).length, 1);
    // the same run with the delete of video 1 applied too: no material is listed any more and the cut listing can judge none, so nothing is waited for
    const applied = acknowledgeAllApplyExcept(freshState({ videos: seven() }), []);
    const none = await go(['--type', 'video', '--id', `${V(1)},${V(4)}`, '--page-size', '2', '--max-pages', '2', '--execute'], applied);
    assert.equal(item(none, V(1)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.equal(item(none, V(4)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(none.waits, [], 'nothing is listed and nothing can be judged: nothing is waited for');
    assert.equal(none.json().readBack.reads, undefined);
    assert.equal(none.json().readBack.notReturned, 2);
});

test('the read-back asks only about the materials that were SENT: a target that is nowhere in the listing (and was not sent) does not make every read look through the whole library for it', async () => {
    // 130 videos, 50 to a page. The batch names video 1 (page 1) and an id that is nowhere: the listing before the write reads to its end to prove that id absent (pages 1-3); the delete is
    // acknowledged and never applied, so each of the four read-backs needs page 1 only — video 1 is found there and is the only material asked about
    const state = freshState({ videos: Array.from({ length: 130 }, (_, n) => video(n + 1)), write: 'ignored' });
    const r = await go(['--type', 'video', '--id', `${V(1)},1000000000000000999`, '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(item(r, V(1)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.equal(item(r, '1000000000000000999').outcome, 'FAILED');
    assert.equal(item(r, '1000000000000000999').notSent, true);
    assert.deepEqual(r.waits, [2500, 4000, 6000]);
    assert.deepEqual(state.listReads.map((x) => x.page), [1, 2, 3, 1, 1, 1, 1], 'the listing before the write, then page 1 for each of the four read-backs');
    assert.deepEqual(r.json().readBack, { complete: false, pagesRead: 1, rowsRead: 50, maxPages: 10, notReturned: 0, cut: false, reads: 4 });
    assert.equal(writesOf(r).length, 1);
});

test('a listing that repeats rows (an order that is not stable) did not reach its end whatever its hasMore says: a material missing from it is not proven gone — never VERIFIED_SUCCESS from absence alone', async () => {
    const videos = Array.from({ length: 80 }, (_, i) => video(i + 1));
    const state = freshState({ videos, write: 'ignored' });
    // after the write the second page repeats rows of the first (rows 2..31 again) and says there is nothing more: 80 rows in all, the target (row 80) among none of them
    state.listBroken = (type, url) => {
        if (state.writes.length === 0 || Number(url.searchParams.get('page')) !== 2) return undefined;
        return { status_code: 0, message: 'success', data: { personalVideos: videos.slice(1, 31), total: '80', hasMore: false, isHitWhiteList: false } };
    };
    const r = await go(['--type', 'video', '--id', V(80), '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(item(r, V(80)).outcome, 'ACCEPTED_UNVERIFIED', 'the delete was ignored and the read-back lists other rows twice: not gone');
    assert.match(item(r, V(80)).detail, /re-read did not return this target/);
    assert.equal(r.json().readBack.complete, false);
    assert.equal(r.json().readBack.repeatedRows, 30);
    assert.match(r.json().readBackNote, /repeated 30 row\(s\)/);
    assert.equal(state.videos.length, 80, 'the fake platform ignored the delete');
    // the delete was ignored, yet nothing is waited for: a listing that repeats rows cannot show the material either way, and reading it again does not change what it is
    assert.deepEqual(r.waits, []);
    assert.equal(r.json().readBack.reads, undefined);
    // the same before the write: a target the pages did not show is not "not in the account's list" when the pages repeated rows
    const before = freshState({ videos });
    before.listBroken = (type, url) => (Number(url.searchParams.get('page')) === 2
        ? { status_code: 0, message: 'success', data: { personalVideos: videos.slice(0, 30), total: '80', hasMore: false, isHitWhiteList: false } } : undefined);
    const absent = await go(['--type', 'video', '--id', V(80)], before);
    assert.equal(item(absent, V(80)).unlocated, false, 'not proven absent');
    assert.equal(item(absent, V(80)).blocked, true);
    assert.match(item(absent, V(80)).detail, /listing repeated 30 row\(s\) .*it shifted while it was read/);
    assert.doesNotMatch(item(absent, V(80)).detail, /raise --max-pages/, 'raising the bound is not the way out of a listing that repeats rows');
    // the material that is found is found: repeats elsewhere do not stop the run
    const found = await go(['--type', 'video', '--id', V(1)], before);
    assert.equal(item(found, V(1)).outcome, 'PREVIEW');
    assert.equal(item(found, V(1)).blocked, false);
});

test('an agreement: several materials, each with its approved name; the one that drifted is refused, the other is deleted — and a "to" that is not "deleted" is a usage error', async () => {
    const file = (targets) => {
        const f = path.join(fs.mkdtempSync(path.join(TMP, 'agreement-')), 'a.json');
        fs.writeFileSync(f, JSON.stringify({ targets }));
        return f;
    };
    const state = freshState();
    const r = await go(['--type', 'video', '--agreement', file([{ id: V(1), to: 'deleted', from: '测试视频1' }, { id: V(2), to: 'deleted', from: '不是这个名字' }]), '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(item(r, V(1)).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r, V(2)).outcome, 'STATE_CONFLICT');
    assert.equal(r.json().overall, 'PARTIAL');
    assert.deepEqual(state.videos.map((x) => x.materialId), [V(2), V(3)]);
    assert.equal(writesOf(r)[0].query.video_id_list, video(1).itemId, 'only the agreed, still-matching material is in the request');
    const bad = await go(['--type', 'video', '--agreement', file([{ id: V(1), to: 'renamed' }])], freshState(), { expectMade: 0 });
    assert.equal(bad.code, 2);
    assert.match(bad.err, /"to" must be "deleted" for a delete/);
    const numeric = await go(['--type', 'video', '--agreement', file([{ id: V(1), to: 'deleted', from: 5 }])], freshState(), { expectMade: 0 });
    assert.equal(numeric.code, 2);
    assert.match(numeric.err, /"from" must be text/);
});

const agreementOf = (targets) => {
    const f = path.join(fs.mkdtempSync(path.join(TMP, 'agreement-')), 'a.json');
    fs.writeFileSync(f, JSON.stringify({ targets }));
    return f;
};

test('every target that carries an approved name is compared with the SAME re-read of the listing just before the write: the requests of an agreement of six do not multiply by six — read before, ONE re-read, read-back', async () => {
    // twelve videos, four to a page, and the six OLDEST deleted: they sit on pages 2 and 3, the worst case for a re-read that starts from page 1 for every target
    const videos = () => Array.from({ length: 12 }, (_, i) => video(i + 1));
    const oldest = (n) => videos().slice(-n);
    const run = async (n) => {
        const state = freshState({ videos: videos() });
        const r = await go(['--type', 'video', '--agreement', agreementOf(oldest(n).map((v) => ({ id: v.materialId, to: 'deleted', from: v.title }))), '--page-size', '4', '--execute'], state);
        assert.equal(r.code, 0, `${n} targets: ${r.err}`);
        assert.deepEqual(r.json().items.map((it) => it.outcome), Array.from({ length: n }, () => 'VERIFIED_SUCCESS'), `${n} targets`);
        assert.equal(writesOf(r).length, 1, `${n} targets: one request for the batch`);
        assert.equal(r.json().platformWrites, 1);
        return state.listReads.map((x) => x.page);
    };
    // six targets: the read before finds them all on page 3; the re-read is one more scan of pages 1-3 for all six; the read-back (six rows are left) ends on page 2
    assert.deepEqual(await run(6), [1, 2, 3, 1, 2, 3, 1, 2]);
    // two targets: the same first six requests — the re-read costs one scan however many targets carry a name — and the read-back has ten rows left, three pages
    assert.deepEqual(await run(2), [1, 2, 3, 1, 2, 3, 1, 2, 3]);
    // only a target that carries a name is looked for again: video 1 (approved, on page 1) and video 12 (not approved, on page 3) — the re-read stops on page 1
    const mixedState = freshState({ videos: videos() });
    const mixed = await go(['--type', 'video', '--agreement', agreementOf([{ id: V(1), to: 'deleted', from: video(1).title }, { id: V(12), to: 'deleted' }]), '--page-size', '4', '--execute'], mixedState);
    assert.equal(mixed.code, 0, mixed.err);
    assert.deepEqual(mixedState.listReads.map((x) => x.page), [1, 2, 3, 1, 1, 2, 3]);
    // the largest agreement (50 targets, each with its name) in a library of 500 videos read 50 to a page: three scans of at most ten pages, not fifty
    const big = Array.from({ length: 500 }, (_, i) => video(i + 1));
    const fifty = big.slice(-50);
    const state = freshState({ videos: big.map((v) => ({ ...v })) });
    const r = await go(['--type', 'video', '--agreement', agreementOf(fifty.map((v) => ({ id: v.materialId, to: 'deleted', from: v.title }))), '--execute'], state);
    assert.equal(r.code, 0, r.err);
    assert.equal(r.json().summary.counts.VERIFIED_SUCCESS, 50);
    assert.ok(state.listReads.length <= 30, `at most three scans of ten pages (${state.listReads.length} listing requests were sent)`);
    assert.equal(state.writes.length, 1);
});

test('the shared re-read still judges each target on its own: one renamed and one gone between the read and the write are STATE_CONFLICT (nothing sent for them), the third is deleted — PARTIAL, the request names only it', async () => {
    const state = freshState();
    let scans = 0;
    // page size 50 and three videos: every scan is ONE request; the second scan is the re-read before the write
    state.listBroken = () => {
        scans += 1;
        if (scans !== 2) return undefined;
        return { status_code: 0, message: 'success', data: { personalVideos: [video(1), video(2, { title: '被别人改过' })], total: '2', hasMore: false, isHitWhiteList: false } };
    };
    const r = await go(['--type', 'video', '--agreement', agreementOf([1, 2, 3].map((n) => ({ id: V(n), to: 'deleted', from: video(n).title }))), '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(item(r, V(1)).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r, V(2)).outcome, 'STATE_CONFLICT');
    assert.match(item(r, V(2)).detail, /state changed after approval \(approved 测试视频2, now 被别人改过\)/);
    assert.equal(item(r, V(3)).outcome, 'STATE_CONFLICT');
    assert.match(item(r, V(3)).detail, /could not be re-read immediately before writing; nothing was sent/);
    assert.equal(r.json().overall, 'PARTIAL');
    assert.equal(scans, 3, 'read before, ONE re-read, read-back');
    assert.equal(writesOf(r).length, 1);
    assert.equal(writesOf(r)[0].query.video_id_list, video(1).itemId, 'only the target that still matched is in the request');
    assert.deepEqual(state.videos.map((x) => x.materialId), [V(2), V(3)]);
});

test('a wall met by the shared re-read stops the run at once (76): nothing is written and no further listing request is sent, however many targets wait; a listing that shows a wanted material twice makes the re-read fail for the targets that need it — STATE_CONFLICT, nothing sent', async () => {
    const wallState = freshState();
    let scans = 0;
    wallState.listBroken = () => { scans += 1; return scans === 2 ? raw({ sent: true, status: 429, text: '{}', headerNames: [] }) : undefined; };
    const wall = await go(['--type', 'video', '--agreement', agreementOf([1, 2, 3].map((n) => ({ id: V(n), to: 'deleted', from: video(n).title }))), '--execute'], wallState);
    assert.equal(wall.code, 76);
    assert.deepEqual(writesOf(wall), []);
    assert.equal(wallState.listReads.length, 2, 'the read before, and the re-read that met the wall: no third request');
    assert.equal(wall.json().stop.kind, 'wall');
    assert.equal(wall.json().stop.requestSent, false);
    // the re-read shows video 2 twice: a changed answer — the run cannot re-confirm what it was approved for, and sends nothing
    const twice = freshState();
    let n = 0;
    twice.listBroken = () => { n += 1; return n === 2 ? { status_code: 0, message: 'success', data: { personalVideos: [video(1), video(2), video(2)], total: '3', hasMore: false, isHitWhiteList: false } } : undefined; };
    const r = await go(['--type', 'video', '--agreement', agreementOf([1, 2].map((k) => ({ id: V(k), to: 'deleted', from: video(k).title }))), '--execute'], twice);
    assert.equal(r.code, 1);
    for (const k of [1, 2]) {
        assert.equal(item(r, V(k)).outcome, 'STATE_CONFLICT', `video ${k}`);
        assert.match(item(r, V(k)).detail, /could not re-confirm current state: .*shows material 1000000000000000102 2 times/, `video ${k}`);
    }
    assert.deepEqual(writesOf(r), []);
});

test('an atlas answer whose updateResults is an EMPTY list says nothing about any material — the page itself reads it as a failed delete for a row (updateResults[0].statusCode) — so it is no acknowledgement: every target is INDETERMINATE until the read-back speaks (gone: OBSERVED_DESIRED_STATE, still there: INDETERMINATE), never ACCEPTED_UNVERIFIED or VERIFIED_SUCCESS', async () => {
    // the fake applies the delete (or ignores it) and answers `updateResults: []` either way
    const empty = ({ apply }) => {
        const state = freshState();
        state.custom = ({ path: p, body }) => {
            if (p !== PATHS.atlasDelete) return undefined;
            state.writes.push(p);
            if (apply) state.atlases = state.atlases.filter((row) => !body.materialIds.includes(row.materialId));
            return { status_code: 0, message: 'success', data: { updateResults: [] } };
        };
        return state;
    };
    for (const ids of [A(1), `${A(1)},${A(2)}`]) {
        const applied = await go(['--type', 'atlas', '--id', ids, '--execute'], empty({ apply: true }));
        assert.equal(applied.code, 1, ids);
        for (const id of ids.split(',')) {
            assert.equal(item(applied, id).outcome, 'OBSERVED_DESIRED_STATE', `${id}: the read-back shows it gone, the answer did not say so`);
            assert.match(item(applied, id).detail, /the write answer was structurally inconsistent, so it cannot be attributed per target: updateResults is an empty list/, id);
        }
        assert.equal(applied.state.atlases.length, ids.split(',').length === 2 ? 0 : 1);
        assert.deepEqual(applied.waits, [], `${ids}: gone at the first read-back`);
        const ignored = await go(['--type', 'atlas', '--id', ids, '--execute'], empty({ apply: false }));
        assert.equal(ignored.code, 1, ids);
        for (const id of ids.split(',')) {
            assert.equal(item(ignored, id).outcome, 'INDETERMINATE', `${id}: an answer that says nothing, and the material is still there`);
            assert.doesNotMatch(item(ignored, id).detail, /the platform reported no error for this target/, id);
        }
        assert.equal(ignored.json().platformWrites, 1, 'one write, never retried');
        // INDETERMINATE is waited for like ACCEPTED_UNVERIFIED: the answer says nothing, so a list that is slow is as likely as a delete that did not happen — the verdict does not change
        assert.deepEqual(ignored.waits, [2500, 4000, 6000], ids);
        assert.equal(ignored.json().readBack.reads, 4, ids);
        assert.equal(ignored.state.writes.length, 1, `${ids}: the delete is never repeated`);
    }
    // the parser: an empty list is an anomaly for ONE target and for several; a non-empty list is judged element by element as before
    const opts = (ids) => ({ expectedIds: ids, idKind: 'materialId', endpointName: 'x', contract: undefined, knownNotices: [], envelope: null });
    for (const ids of [['m1'], ['m1', 'm2']]) {
        const p = materialDelete.parseDeleteAnswer('atlas')({ updateResults: [] }, opts(ids));
        assert.equal(p.trustworthy, false, ids.join());
        assert.deepEqual(p.anomalies, ['updateResults is an empty list (no element says anything about the material asked for; the page reads updateResults[0].statusCode of the row it deletes)'], ids.join());
    }
    assert.equal(materialDelete.parseDeleteAnswer('atlas')({ updateResults: [{ materialId: 'm1', statusCode: 0 }] }, opts(['m1'])).trustworthy, true);
});

test('a listing that changed shape ends the run before any write — in a preview too: exit 1, transport closed, nothing sent; an id above 2^53 is refused, not compared', async () => {
    for (const type of ['video', 'image', 'atlas']) {
        for (const execute of [[], ['--execute']]) {
            const state = freshState({ listBroken: () => ({ status_code: 0, message: 'success', data: {} }) });
            const r = await go(['--type', type, '--id', type === 'video' ? V(1) : type === 'image' ? I(1) : A(1), ...execute], state);
            assert.equal(r.code, 1, `${type} ${execute.join('')}`);
            assert.match(r.err, /SCHEMA_MISMATCH/, type);
            assert.deepEqual(state.writes, [], type);
        }
    }
    const big = freshState({
        listBroken: () => raw({ sent: true, status: 200, contentType: 'application/json', headerNames: [], text: '{"status_code":0,"message":"success","data":{"personalCarousels":[{"materialId":1000000000000000401,"fileName":"x"}],"total":"1","hasMore":false}}' }),
    });
    const r = await go(['--type', 'atlas', '--id', '1000000000000000401', '--execute'], big);
    assert.equal(r.code, 1);
    assert.match(r.err, /SCHEMA_MISMATCH.*too large to be read exactly/);
    assert.deepEqual(big.writes, []);
});

test('an image whose imageUris is missing or a video without an itemId cannot be named in the request: SCHEMA_MISMATCH before anything is sent', async () => {
    const noUri = freshState({ images: [image(1, { imageUris: [] })] });
    const a = await go(['--type', 'image', '--id', I(1), '--execute'], noUri);
    assert.equal(a.code, 1);
    assert.match(a.err, /SCHEMA_MISMATCH.*imageUris/);
    assert.deepEqual(noUri.writes, []);
    const noItem = freshState({ videos: [video(1, { itemId: '' })] });
    const b = await go(['--type', 'video', '--id', V(1), '--execute'], noItem);
    assert.equal(b.code, 1);
    assert.match(b.err, /SCHEMA_MISMATCH.*itemId/);
    assert.deepEqual(noItem.writes, []);
    // an api id with a comma cannot travel in a comma-separated list: blocked, not sent
    const comma = freshState({ images: [image(1, { imageUris: ['tos/a,b'] })] });
    const c = await go(['--type', 'image', '--id', I(1), '--execute'], comma);
    assert.equal(c.code, 1);
    assert.equal(item(c, I(1)).outcome, 'FAILED');
    assert.match(item(c, I(1)).detail, /blocked \(its imageUris\[0\] contains a comma/);
    assert.deepEqual(comma.writes, []);
});

test('usage errors come before anything is made or sent: no transport, no request — every one exits 2 (a prototype key is not a type; ids are canonical digits; --aavid is checked first)', async () => {
    const f = path.join(fs.mkdtempSync(path.join(TMP, 'agreement-')), 'a.json');
    fs.writeFileSync(f, JSON.stringify({ targets: [{ id: V(1), to: 'deleted' }] }));
    const cases = [
        [['--id', V(1)], '--type must be video, image or atlas'], [['--type', 'gif', '--id', V(1)], '--type must be video, image or atlas'],
        [['--type', 'constructor', '--id', V(1)], '--type must be'], [['--type', '__proto__', '--id', V(1)], '--type must be'], [['--type', 'toString', '--id', V(1)], '--type must be'],
        [['--type', 'video'], '--id is required'], [['--type', 'video', '--id', ''], '--id is required'],
        [['--type', 'video', '--id', 'abc'], 'is not an id'], [['--type', 'video', '--id', '007'], 'no leading zeros'], [['--type', 'video', '--id', '0'], 'no leading zeros'],
        [['--type', 'video', '--id', `${V(1)},${V(1)}`], 'the same id twice'],
        [['--type', 'video', '--id', Array.from({ length: 51 }, (_, i) => String(1000000000000000101n + BigInt(i))).join(',')], 'at most 50'],
        [['--type', 'video', '--id', `${V(1)},${V(2)}`, '--from', '甲'], '--from is for one material'],
        [['--type', 'video', '--id', V(1), '--agreement', f], 'give --agreement or --id/--from, not both'],
        [['--type', 'video', '--agreement', '/nonexistent.json'], 'cannot read --agreement'],
        [['--type', 'video', '--id', V(1), '--page-size', '51'], '--page-size must be at most 50'], [['--type', 'video', '--id', V(1), '--page-size', '0'], 'positive integer'],
        [['--type', 'video', '--id', V(1), '--max-pages', 'x'], 'positive integer'],
        [['--type', 'video', '--id', V(1), '--out', '/nonexistent-dir-for-test/out.json'], 'the directory /nonexistent-dir-for-test does not exist'],
        [['--type', 'video', '--id', V(1), '--transport', 'http'], '--transport http is not available for this write command'],
        [['--type', 'video', '--id', V(1), '--aavid', 'abc'], '--aavid must be digits'], [['--aavid', 'abc'], '--aavid must be digits'],
    ];
    for (const [argv, message] of cases) {
        const state = freshState();
        const r = await go(argv, state, { expectMade: 0 });
        assert.equal(r.code, 2, argv.join(' '));
        assert.ok(r.err.includes(message), `${argv.join(' ')}: ${r.err.split('\n')[0]}`);
        assert.deepEqual(r.factory.sent, [], argv.join(' '));
        assert.deepEqual(state.writes, [], argv.join(' '));
    }
});

test('--out: the result is also written to the file, and a path that could not be written is refused before anything is made — an executed delete must not lose its outcome', async () => {
    const dir = fs.mkdtempSync(path.join(TMP, 'out-'));
    const file = path.join(dir, 'result.json');
    const r = await go(['--type', 'video', '--id', V(1), '--execute', '--out', file], freshState());
    assert.equal(r.code, 0, r.err);
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).overall, 'VERIFIED');
    assert.match(r.err, /wrote /);
    fs.mkdirSync(path.join(dir, 'a-directory'));
    const dirTarget = await go(['--type', 'video', '--id', V(1), '--execute', '--out', path.join(dir, 'a-directory')], freshState(), { expectMade: 0 });
    assert.equal(dirTarget.code, 2);
    assert.match(dirTarget.err, /exists and is not a regular file/);
    const notDir = await go(['--type', 'video', '--id', V(1), '--execute', '--out', path.join(file, 'x.json')], freshState(), { expectMade: 0 });
    assert.equal(notDir.code, 2);
    assert.match(notDir.err, /is not a directory/);
});

test('--help says what the command is: the platform\'s own wording, the three requests, the ids, that it cannot be undone, and where what has really been run is told', () => {
    assert.match(materialDelete.help, /^dy qianchuan material-delete — .*\(WRITE: a preview unless --execute\)/);
    for (const text of [/unbind-video/, /unbind-image/, /delete-image-aggregate/, /THIS CANNOT BE UNDONE/, /删除后不影响已使用该素材的在投创意和计划/, /video_id_list=<itemId/, /imageUris\[0\]/,
        /evidence grade B/, /source header and in\s+docs\/VALIDATION\.md/, /--transport http is refused/, /The 图文 listing this reads answered on the real account on 2026-10-01/]) {
        assert.match(materialDelete.help, text);
    }
    assert.doesNotMatch(materialDelete.help, /STAGED/);
    // the read-back is patient: the help says so, with the waits, that only reads are repeated, and what is not waited for — and no longer says that an immediate read-back is all there is
    assert.match(materialDelete.help, /after 2\.5 s, 4 s and 6 s \(at most four reads in all\)/);
    assert.match(materialDelete.help, /Reads only: the delete is final and is never repeated/);
    assert.match(materialDelete.help, /nothing is waited for after a delete the platform refused or for a\s+material its answer names as failed/);
    assert.match(materialDelete.help, /readBack\.reads/);
    // what is not waited for, and that one material that is still listed keeps the reading going for the batch
    assert.match(materialDelete.help, /nor for one the read could not judge \(a listing cut before its end\); another material that is\s+still listed keeps the reading going/);
    // a read that fails keeps nothing of the reads before it
    assert.match(materialDelete.help, /A read that fails \(a wall or a login ends the run there, 76 \/ 77\) leaves every material at what the delete's answer\s+gave it, also one that an earlier read had shown gone: no earlier read is kept, and readBack describes the last read that completed/);
    assert.match(materialDelete.help, /--max-pages <n>\s+look through at most this many listing pages \(default 10\), before the delete and in each read-back/);
    assert.doesNotMatch(materialDelete.help, /an immediate read-back may still show/);
    // the waits the help names are the ones the read-back uses
    assert.deepEqual([...READ_BACK_WAITS_MS], [2500, 4000, 6000]);
    // the transport block of a write names only what a write has
    assert.match(materialDelete.help, /--transport <t>\s+page \(the only one a write has\)/);
    assert.match(materialDelete.help, /http is refused for this command/);
    assert.doesNotMatch(materialDelete.help, /--session-file|--session-from|http — sent by this process/);
});

test('a library delete\'s answer shape shows the ordinary field names (never an id, a uri or a text), and an untied element says which keys it has — the first real video delete (2026-10-15) had a successList element with an object(2 keys) entry next to a list, and the shape hid its keys behind <key>', () => {
    const answer = { data: { successList: [{ '1000000000000000001': ['x'], note: { a: 1, b: 'y' } }], failList: [], failUris: {} }, status_code: 0, message: 'success' };
    assert.deepEqual(shapeOf(answer, 0, { plainKeys: true, maxDepth: 7 }), {
        data: { failList: 'list(0)', failUris: {}, successList: { list: 1, of: { '<key>': { list: 1, of: 'text(1)' }, note: { a: 'int', b: 'text(1)' } } } }, message: 'text(7)', status_code: 'int',
    });
    // by default the shape stops at depth 4, where the real answer's object(2 keys) entry sat
    assert.equal(shapeOf(answer, 0, { plainKeys: true }).data.successList.of.note, 'object(2 keys)');
    // a key that is an id, a uri or any text that is not a plain name stays hidden; the default (no option) shows only the names the shared list knows
    assert.deepEqual(shapeOf({ '1000000000000000001': 1, 'tos-cn-v/abc': 2, 'a b': 3, ok: 4 }, 0, { plainKeys: true }), { '<key>': 'int', ok: 'int' });
    assert.deepEqual(shapeOf({ ok: 4, status_code: 0 }), { '<key>': 'int', status_code: 'int' });
    const parse = (data) => materialDelete.parseDeleteAnswer('video')(data, { expectedIds: ['x'], idKind: 'materialId', endpointName: 'x', contract: undefined, knownNotices: [], envelope: null });
    assert.match(parse(answer.data).anomalies.join(' '), /has an entry that is not a list of ids \(it is object\(2 keys: a, b\)\)/);
});
