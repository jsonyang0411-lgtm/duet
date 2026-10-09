import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as materials from '../src/commands/qianchuan/materials.mjs';
import * as materialRename from '../src/commands/qianchuan/material-rename.mjs';
import { findMaterial, materialFacts } from '../src/commands/qianchuan/material-state.mjs';
import { SITES } from '../src/sites.mjs';
import {
    AAVID, GFVERSION, OTHER_AAVID, OTHER_SHOP, SHOP, identityAnswer, lostConnection, pageFactory, raw, runCommand, seenOf,
} from './qianchuan-write-helpers.mjs';
import { assertSigned } from './qianchuan-material-helpers.mjs';

// The write `qianchuan material-rename` (registration-ready; a preview unless --execute) against a fake 千川 素材库 behind the real page transport, and its
// request FIDELITY check: the request the command builds equals, literally, the one derived from the page's own code (素材页
// index~22 @16595: update-video-info { video_update_list: [{ video_id, file_name, skip_empty_tags: false, tags }] } and update-image-info
// { images_update_list: [{ image_uri, file_name, skip_empty_tags: false, tags }] }). The platform's answers use only what that code
// reads (status_code). Every id, name and number here is made up.

// One scratch directory for the whole file, removed when the file's tests are done (the agreement files below live in it).
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-material-rename-'));
after(() => fs.rmSync(TMP, { recursive: true, force: true }));

const V = '1000000000000000011'; // a video's materialId
const V2 = '1000000000000000012';
const I = '1000000000000000022'; // an image's materialid
const NAME = 'material-rename';
const LIST = { video: '/ad/api/creation/material/video-list', image: '/ad/api/creation/material/image-list' };
const WRITE = { video: '/ad/api/tool/v1/material/update-video-info', image: '/ad/api/tool/v1/material/update-image-info' };

// Each row field has ITS OWN value (the fixture test asserts it): the name of a video is `title`, of an image `fileName`.
const video = (over = {}) => ({
    itemId: 'v0200fg10000cabcdefghijklmnopqrs', materialId: V, title: '测试视频甲', imageMode: 2, duration: 12.5, width: 720, height: 1280, source: 3,
    createTime: '2026-09-20T10:00:00+08:00', auditStatus: 1, materialDeliveryStatus: 4, aigc: false, ...over,
});
const image = (over = {}) => ({
    imageId: '1000000000000000021', materialid: I, fileName: '20260920000001', imageUris: ['tos-cn-i-test/abc123', 'tos-cn-i-test/other'],
    imageUrls: ['https://example.invalid/a.png'], imageMode: 3, width: 800, height: 900, source: 4, createTime: '2026-09-19T09:00:00+08:00',
    auditStatus: 1, materialDeliveryStatus: 2, aigc: false, ...over,
});

/**
 * The listing requests after the write that still show the previous name, per write mode (the page itself waits 2 s before it refreshes its own list): one request per page, so a read
 * that walks one page is one of them, and one that walks three pages is three. A state may say its own number (`lagRequests`): the lag of a listing of several pages.
 */
const LAG_READS = { lag: 1, slowlag: 9, lostlag: 1, sideeffectlag: 1 };
/** The write modes that apply nothing, whatever they answer. */
const NOT_APPLIED = new Set(['ignored', 'lostignored', 'emptyignored', 'http500']);

/**
 * The fake 素材库. `state.videos` / `state.images` are the listings (newest first); `state.write` decides what a rename does:
 *   'ok' applies it and answers status_code 0            'refuse' answers a business refusal, applies nothing
 *   'lost' applies it, then the connection drops         'empty' applies it, answers an empty 200          'wall' answers 429
 *   'ignored' answers ok but does not apply it           'lag' answers ok; the list shows it only from the second read after
 *   'slowlag' answers ok; the list shows it only from the tenth read after (longer than the four reads the read-back makes)
 *   'lostlag' is 'lag' with the connection dropping after the write                'odd' applies another name than the one asked for
 *   'sideeffect' applies the name and clears the tags    'sideeffectlag' is 'sideeffect' with the list lagging      'login' answers the platform's login words
 *   'lostignored' is 'ignored' with the connection dropping after the write          'emptyignored' is 'ignored' with an empty 200
 *   'http500' answers HTTP 500 with a business code in its body and applies nothing
 */
function platform(state) {
    return ({ url, body }) => {
        const p = url.pathname;
        if (p === '/ad/api/v1/account/user/info') return identityAnswer({ shop: state.shop ?? SHOP, aavid: url.searchParams.get('aavid') });
        const type = p === LIST.video ? 'video' : p === LIST.image ? 'image' : null;
        if (type !== null) {
            state.listReads.push({ type, page: Number(url.searchParams.get('page')), pageSize: Number(url.searchParams.get('pageSize')), query: Object.fromEntries(url.searchParams) });
            if (state.listBroken) return state.listBroken(type, url);
            const rows = type === 'video' ? state.videos : state.images;
            const page = Number(url.searchParams.get('page'));
            const size = Number(url.searchParams.get('pageSize'));
            const slice = rows.slice((page - 1) * size, page * size);
            if (state.lagging?.[type] > 0) state.lagging[type] -= 1; else if (state.pending?.[type]) { state.pending[type](); state.pending[type] = null; }
            return {
                status_code: 0, message: 'success',
                data: { [type === 'video' ? 'personalVideos' : 'personalPictures']: slice, total: String(rows.length), hasMore: page * size < rows.length, isHitWhiteList: false },
            };
        }
        const writeType = p === WRITE.video ? 'video' : p === WRITE.image ? 'image' : null;
        if (writeType !== null) {
            state.bodies.push({ type: writeType, body });
            const mode = state.write;
            if (mode === 'wall') return raw({ sent: true, status: 429, text: '{}', headerNames: [] });
            if (mode === 'refuse') return { status_code: 40001, message: `名称不合法 ${state.shop ?? SHOP}` };
            if (mode === 'login') return { status_code: 40101, message: '登录信息已失效，请重新登录' };
            const [entry] = body[writeType === 'video' ? 'video_update_list' : 'images_update_list'];
            const rows = writeType === 'video' ? state.videos : state.images;
            const row = rows.find((r) => (writeType === 'video' ? r.itemId === entry.video_id : r.imageUris[0] === entry.image_uri));
            const apply = () => { row[writeType === 'video' ? 'title' : 'fileName'] = mode === 'odd' ? `${entry.file_name}（已调整）` : entry.file_name; if (mode === 'sideeffect' || mode === 'sideeffectlag') delete row.tags; };
            if (Object.hasOwn(LAG_READS, mode)) { state.lagging = { ...(state.lagging ?? {}), [writeType]: state.lagRequests ?? LAG_READS[mode] }; state.pending = { ...(state.pending ?? {}), [writeType]: apply }; } else if (!NOT_APPLIED.has(mode)) apply();
            if (mode === 'lost' || mode === 'lostlag' || mode === 'lostignored') throw lostConnection();
            if (mode === 'empty' || mode === 'emptyignored') return raw({ sent: true, status: 200, text: '', contentType: 'application/json', headerNames: [] });
            if (mode === 'http500') return raw({ sent: true, status: 500, text: JSON.stringify({ status_code: 50000, message: 'internal error' }), contentType: 'application/json', headerNames: [] });
            return { status_code: 0, message: 'success', data: {} };
        }
        return { status_code: 999, message: `unexpected ${p}` };
    };
}

const fresh = (write = 'ok', extra = {}) => ({ videos: [video(), video({ itemId: 'v0200fg10000czyxwvutsrqponmlkjihg', materialId: V2, title: '测试视频乙' })], images: [image()], write, bodies: [], listReads: [], ...extra });

async function go(argv, state, { env = {}, context, expectMade = 1 } = {}) {
    const factory = pageFactory(platform(state), context === undefined ? {} : { context });
    const r = await runCommand(argv, materialRename, NAME, factory, { env });
    assert.equal(factory.closed, factory.made, `every transport that was made was closed (${argv.join(' ')})`);
    assert.equal(factory.made, expectMade, `transports made (${argv.join(' ')})`);
    return { ...r, factory, seen: seenOf(factory), state };
}
const item = (r, id = V) => r.json().items.find((it) => it.targetId === id);
const writes = (r) => r.factory.sent.filter((s) => s.method === 'POST');
const noSecrets = (r) => assert.doesNotMatch(r.out + r.err, new RegExp(`${AAVID}|${SHOP}|${OTHER_SHOP}`));

test('the fixture tells its fields apart: every field of a row has its own value, and the two videos differ', () => {
    for (const row of [video(), image()]) {
        const values = Object.entries(row).filter(([k]) => !['imageUris', 'imageUrls'].includes(k)).map(([, v]) => JSON.stringify(v));
        assert.equal(new Set(values).size, values.length, values.join(' | '));
    }
    assert.notEqual(video().itemId, fresh().videos[1].itemId);
    assert.notEqual(video().title, fresh().videos[1].title);
    assert.notEqual(image().imageUris[0], image().imageUris[1]);
});

test('material-state: the name of a video is its title, of an image its fileName; the ids the write needs are itemId and imageUris[0]; tags are only carried, never read', () => {
    const v = materialFacts(video(), 'video', 'x');
    assert.deepEqual(v, { type: 'video', materialId: V, name: '测试视频甲', nameField: 'title', apiId: 'v0200fg10000cabcdefghijklmnopqrs', apiIdField: 'itemId', hasTags: false, tags: undefined });
    const i = materialFacts(image(), 'image', 'x');
    assert.deepEqual(i, { type: 'image', materialId: I, name: '20260920000001', nameField: 'fileName', apiId: 'tos-cn-i-test/abc123', apiIdField: 'imageUris[0]', hasTags: false, tags: undefined });
    // a video's fileName (if a row ever had one) is not its name; an image's title is not its name
    assert.equal(materialFacts(video({ fileName: 'other.mp4' }), 'video', 'x').name, '测试视频甲');
    assert.equal(materialFacts(image({ title: 'other' }), 'image', 'x').name, '20260920000001');
    // tags: present in any form is carried as sent
    for (const tags of [[], [{ tagId: '9', tagName: '测试' }], null, ['a']]) {
        const f = materialFacts(video({ tags }), 'video', 'x');
        assert.equal(f.hasTags, true);
        assert.deepEqual(f.tags, tags);
    }
    // a field every captured row had: missing or mistyped is SCHEMA_MISMATCH, never a null
    const bad = [
        ['video', { itemId: undefined }], ['video', { itemId: '' }], ['video', { itemId: 5 }], ['video', { title: undefined }], ['video', { title: 12 }], ['video', { title: null }],
        ['image', { imageUris: undefined }], ['image', { imageUris: [] }], ['image', { imageUris: [''] }], ['image', { imageUris: 'x' }], ['image', { imageUris: [3] }],
        ['image', { fileName: undefined }], ['image', { fileName: 3 }],
    ];
    for (const [type, over] of bad) {
        const row = (type === 'video' ? video : image)(over);
        for (const k of Object.keys(over)) if (over[k] === undefined) delete row[k];
        assert.throws(() => materialFacts(row, type, 'x'), /SCHEMA_MISMATCH/, `${type} ${JSON.stringify(over)}`);
    }
    // an unknown type is not looked up in an object's prototype
    for (const type of ['constructor', '__proto__', 'toString', 'gif', '']) assert.throws(() => materialFacts(video(), type, 'x'), /INTERNAL/, type);
});

test('material-state: findMaterial reads pages until the material appears or the listing ends, and says which of the two it is', async () => {
    const rows = Array.from({ length: 5 }, (_, i) => video({ itemId: `v${String(i).padStart(31, '0')}`, materialId: String(1000000000000000100n + BigInt(i)), title: `测试视频${i}` }));
    const state = fresh('ok', { videos: rows });
    const get = async (id, opts) => {
        const factory = pageFactory(platform(state));
        const t = factory.make(SITES.qianchuan);
        const found = await findMaterial(t, { aavid: AAVID, gfversion: GFVERSION }, 'video', id, opts);
        t.close();
        assert.equal(factory.closed, factory.made);
        return found;
    };
    state.listReads.length = 0;
    const third = await get('1000000000000000102', { pageSize: 2, maxPages: 10 });
    assert.deepEqual([third.found, third.complete, third.pagesRead, third.rowsRead, third.row.title], [true, false, 2, 4, '测试视频2'], 'found on page 2 of 3: the listing has more');
    assert.deepEqual(state.listReads.map((r) => r.page), [1, 2], 'and no page after the one that had it');
    const last = await get('1000000000000000104', { pageSize: 2, maxPages: 10 });
    assert.deepEqual([last.found, last.complete, last.pagesRead], [true, true, 3], 'found on the last page: the listing ended');
    const absent = await get('1000000000000000999', { pageSize: 2, maxPages: 10 });
    assert.deepEqual([absent.found, absent.complete, absent.pagesRead, absent.rowsRead, absent.row], [false, true, 3, 5, null], 'the listing ended without it: not in the account\'s list');
    const bounded = await get('1000000000000000999', { pageSize: 2, maxPages: 2 });
    assert.deepEqual([bounded.found, bounded.complete, bounded.pagesRead, bounded.rowsRead], [false, false, 2, 4], 'not in the pages read: unknown, not "absent"');
    // a listing that shows the material twice, and one that says there is more but has nothing
    state.videos = [...rows, rows[0]];
    await assert.rejects(get(rows[0].materialId, { pageSize: 50, maxPages: 1 }), /SCHEMA_MISMATCH.*2 times/);
    state.videos = rows;
    state.listBroken = () => ({ status_code: 0, message: 'success', data: { personalVideos: [], total: '0', hasMore: true } });
    await assert.rejects(get(V, { pageSize: 50, maxPages: 3 }), /SCHEMA_MISMATCH.*hasMore.*no rows/);
    for (const type of ['constructor', '__proto__', 'toString']) {
        await assert.rejects(findMaterial(null, {}, type, V), /INTERNAL/, type);
    }
    // an id the platform sent as a JSON number above 2^53 was rounded at parse time: it cannot be told from its neighbours, so it is refused
    state.listBroken = () => raw({ sent: true, status: 200, contentType: 'application/json', headerNames: [], text: `{"status_code":0,"message":"success","data":{"personalVideos":[{"itemId":"v0000000000000000000000000000001","materialId":1000000000000000101,"title":"x"}],"total":"1","hasMore":false}}` });
    await assert.rejects(get('1000000000000000101', { pageSize: 50, maxPages: 1 }), /SCHEMA_MISMATCH.*too large to be read exactly/);
    state.listBroken = null;
});

test('material-state reads the listing with the request `qianchuan materials` sends: the same method, path and query, page by page', async () => {
    const both = pageFactory(() => ({ status_code: 0, message: 'success', data: { personalVideos: [video()], total: '1', hasMore: false } }));
    const viaMaterials = await runCommand(['--type', 'video', '--page-size', '50'], materials, 'materials', both);
    assert.equal(viaMaterials.code, 0, viaMaterials.err);
    const mine = pageFactory(() => ({ status_code: 0, message: 'success', data: { personalVideos: [video()], total: '1', hasMore: false } }));
    const t = mine.make(SITES.qianchuan);
    await findMaterial(t, { aavid: AAVID, gfversion: GFVERSION }, 'video', V, { pageSize: 50, maxPages: 1 });
    t.close();
    assert.deepEqual(mine.sent.map((s) => [s.method, s.url, s.body]), both.sent.map((s) => [s.method, s.url, s.body]));
    const images = pageFactory(() => ({ status_code: 0, message: 'success', data: { personalPictures: [image()], total: '1', hasMore: false } }));
    const viaImages = await runCommand(['--type', 'image', '--page-size', '50'], materials, 'materials', images);
    assert.equal(viaImages.code, 0, viaImages.err);
    const mineImages = pageFactory(() => ({ status_code: 0, message: 'success', data: { personalPictures: [image()], total: '1', hasMore: false } }));
    const t2 = mineImages.make(SITES.qianchuan);
    await findMaterial(t2, { aavid: AAVID, gfversion: GFVERSION }, 'image', I, { pageSize: 50, maxPages: 1 });
    t2.close();
    assert.deepEqual(mineImages.sent.map((s) => [s.method, s.url]), images.sent.map((s) => [s.method, s.url]));
});

test('a preview reads the listing and writes nothing: the current name (a video\'s title), the requested one, and the request that would be sent — no tags key when the row had none', async () => {
    const r = await go(['--type', 'video', '--id', V, '--to', '测试改名甲'], fresh());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, [`GET ${LIST.video}`]);
    assert.deepEqual(writes(r), []);
    const res = r.json();
    assert.equal(res.executed, false);
    assert.equal(res.overall, 'PREVIEW_ONLY');
    assert.equal(res.platformWrites, 0);
    assert.deepEqual([item(r).currentValue, item(r).desiredValue, item(r).outcome], ['测试视频甲', '测试改名甲', 'PREVIEW']);
    assert.deepEqual(res.material, { id: V, name: '测试视频甲', nameField: 'title', hasTags: false });
    assert.deepEqual(res.listing, { found: true, complete: true, pagesRead: 1, rowsRead: 2 }, 'the listing has two rows and one page held them all');
    assert.deepEqual(res.request, {
        method: 'POST', path: WRITE.video, query: { aavid: '<digits>', gfversion: GFVERSION },
        body: { video_update_list: [{ video_id: 'v0200fg10000cabcdefghijklmnopqrs', file_name: '测试改名甲', skip_empty_tags: false }], aavid: '<digits>' },
    });
    assert.equal(Object.hasOwn(res.request.body.video_update_list[0], 'tags'), false);
    assert.doesNotMatch(r.err, /no identity check was requested/, 'a preview says nothing about identity');
    noSecrets(r);
});

test('THE REQUEST FIDELITY (video): what is sent equals, literally, the request derived from the page code — method, path, content type, query, body keys in order', async () => {
    const r = await go(['--type', 'video', '--id', V, '--to', '测试改名甲', '--execute'], fresh());
    assert.equal(r.code, 0, r.err);
    const [w] = writes(r);
    assert.equal(writes(r).length, 1);
    assert.equal(w.method, 'POST');
    assert.equal(w.path, '/ad/api/tool/v1/material/update-video-info');
    assert.deepEqual(w.query, { aavid: AAVID, gfversion: GFVERSION });
    assertSigned(assert, w);
    // (0,y.g9)([{video_id:S.value.itemId,file_name:$.value,skip_empty_tags:!1,tags:S.value.tags}]) → { video_update_list: e }, then aavid
    assert.equal(w.body, JSON.stringify({ video_update_list: [{ video_id: 'v0200fg10000cabcdefghijklmnopqrs', file_name: '测试改名甲', skip_empty_tags: false }], aavid: AAVID }));
    assert.deepEqual(Object.keys(JSON.parse(w.body)), ['video_update_list', 'aavid']);
    assert.deepEqual(Object.keys(JSON.parse(w.body).video_update_list[0]), ['video_id', 'file_name', 'skip_empty_tags']);
    assert.equal(JSON.parse(w.body).video_update_list.length, 1, 'one element, like the page');
    assert.equal(r.json().request.body.video_update_list[0].video_id, JSON.parse(w.body).video_update_list[0].video_id, 'what a preview describes is what a run builds');
});

test('THE REQUEST FIDELITY (image): images_update_list, image_uri is the FIRST of imageUris, the name is file_name', async () => {
    const r = await go(['--type', 'image', '--id', I, '--to', '测试图片乙', '--execute'], fresh());
    assert.equal(r.code, 0, r.err);
    const [w] = writes(r);
    assert.equal(w.path, '/ad/api/tool/v1/material/update-image-info');
    assertSigned(assert, w);
    assert.equal(w.body, JSON.stringify({ images_update_list: [{ image_uri: 'tos-cn-i-test/abc123', file_name: '测试图片乙', skip_empty_tags: false }], aavid: AAVID }));
    assert.equal(item(r, I).outcome, 'VERIFIED_SUCCESS');
    assert.equal(r.state.images[0].fileName, '测试图片乙');
    assert.deepEqual(r.json().restore, [{ targetId: I, to: '20260920000001', from: '测试图片乙' }]);
});

test('the tags are handed back exactly as the row carried them (any value, null included) and never invented; a rename that clears them is CHANGED_WITH_SIDE_EFFECT', async () => {
    for (const tags of [[{ tagId: '9', tagName: '测试' }], [], null, 'x']) {
        const r = await go(['--type', 'video', '--id', V, '--to', '测试改名甲', '--execute'], fresh('ok', { videos: [video({ tags })] }));
        assert.equal(r.code, 0, `${JSON.stringify(tags)}: ${r.err}`);
        const [entry] = JSON.parse(writes(r)[0].body).video_update_list;
        assert.equal(Object.hasOwn(entry, 'tags'), true);
        assert.deepEqual(entry.tags, tags);
        assert.deepEqual(Object.keys(entry), ['video_id', 'file_name', 'skip_empty_tags', 'tags']);
        assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
        assert.match(item(r).detail, /Checked unchanged: tags/);
    }
    const cleared = await go(['--type', 'video', '--id', V, '--to', '测试改名甲', '--execute'], fresh('sideeffect', { videos: [video({ tags: [{ tagId: '9' }] })] }));
    assert.equal(cleared.code, 1);
    assert.equal(item(cleared).outcome, 'CHANGED_WITH_SIDE_EFFECT');
    assert.match(item(cleared).detail, /tags: .* -> null/);
});

test('rename for real with the identity check first: identity, listing, conflict re-read, ONE write, read-back — VERIFIED_SUCCESS, and the way back', async () => {
    const r = await go(['--type', 'video', '--id', V, '--to', '测试改名甲', '--from', '测试视频甲', '--execute', '--expect-shop-id', SHOP, '--expect-aavid', AAVID], fresh());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, ['GET /ad/api/v1/account/user/info', `GET ${LIST.video}`, `GET ${LIST.video}`, `POST ${WRITE.video}`, `GET ${LIST.video}`]);
    assert.deepEqual(r.factory.ledger.map((l) => l.purpose), ['identity-precheck', 'request', 'request', 'write', 'request']);
    assert.equal(r.state.videos[0].title, '测试改名甲');
    assert.equal(r.state.videos[1].title, '测试视频乙', 'the other video is untouched');
    const res = r.json();
    assert.equal(res.overall, 'VERIFIED');
    assert.equal(res.platformWrites, 1);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r).observedValue, '测试改名甲');
    assert.deepEqual(res.restore, [{ targetId: V, to: '测试视频甲', from: '测试改名甲' }]);
    assert.equal(res.transport.identity.verdict, 'MATCH');
    noSecrets(r);
});

test('the name is the platform\'s to judge except for the one limit the page enforces: at most 50 characters', async () => {
    const fifty = '测'.repeat(50);
    const ok = await go(['--type', 'video', '--id', V, '--to', fifty], fresh());
    assert.equal(ok.code, 0, ok.err);
    const tooLong = await go(['--type', 'video', '--id', V, '--to', `${fifty}测`], fresh(), { expectMade: 0 });
    assert.equal(tooLong.code, 2);
    assert.match(tooLong.err, /the new name is 51 characters; the page's rename input takes at most 50/);
});

test('a material that already has the requested name: NO_CHANGE_NEEDED and nothing sent; an approved --from that no longer holds: STATE_CONFLICT, nothing sent', async () => {
    const same = await go(['--type', 'video', '--id', V, '--to', '测试视频甲', '--execute'], fresh());
    assert.equal(same.code, 0, same.err);
    assert.equal(item(same).outcome, 'NO_CHANGE_NEEDED');
    assert.deepEqual(writes(same), []);
    assert.equal(same.json().request, undefined);
    const drift = await go(['--type', 'video', '--id', V, '--to', '测试改名甲', '--from', '别的名字', '--execute'], fresh());
    assert.equal(drift.code, 1);
    assert.equal(item(drift).outcome, 'STATE_CONFLICT');
    assert.match(item(drift).detail, /approved baseline was 别的名字, but this target currently reads 测试视频甲/);
    assert.deepEqual(writes(drift), []);
    const preview = await go(['--type', 'video', '--id', V, '--to', '测试改名甲', '--from', '别的名字'], fresh());
    assert.equal(preview.code, 0, preview.err);
    assert.equal(item(preview).outcome, 'STATE_CONFLICT');
    assert.match(preview.err, /\[PREVIEW\] 1 target\(s\) would be refused/);
});

test('the name moves between the read and the write (the compare-and-set re-read): STATE_CONFLICT, nothing sent', async () => {
    const state = fresh();
    let reads = 0;
    state.listBroken = (type) => {
        reads += 1;
        return { status_code: 0, message: 'success', data: { personalVideos: [video({ title: reads >= 2 ? '被别人改过' : '测试视频甲' })], total: '1', hasMore: false } };
    };
    const r = await go(['--type', 'video', '--id', V, '--to', '测试改名甲', '--from', '测试视频甲', '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'STATE_CONFLICT');
    assert.match(item(r).detail, /state changed after approval \(approved 测试视频甲, now 被别人改过\)/);
    assert.deepEqual(writes(r), []);
});

test('a material that is not in the listing is not written: complete listing → not found (FAILED, notSent); a bounded scan that did not reach it → blocked with the reason', async () => {
    const absent = await go(['--type', 'video', '--id', '1000000000000000999', '--to', '测试改名甲', '--execute'], fresh());
    assert.equal(absent.code, 1);
    assert.equal(item(absent, '1000000000000000999').outcome, 'FAILED');
    assert.equal(item(absent, '1000000000000000999').notSent, true);
    assert.match(item(absent, '1000000000000000999').detail, /is not in the account's video list \(2 rows read\); nothing is sent for it/);
    assert.deepEqual(writes(absent), []);
    assert.equal(absent.json().material, null);
    // "not in the account's list" (a complete listing) is UNLOCATED, not blocked; "not in the pages read" is blocked, not unlocated
    assert.deepEqual([item(absent, '1000000000000000999').unlocated, item(absent, '1000000000000000999').blocked], [true, false]);
    const many = Array.from({ length: 4 }, (_, i) => video({ itemId: `v${String(i).padStart(31, '0')}`, materialId: String(1000000000000000300n + BigInt(i)), title: `测试视频${i}` }));
    const bounded = await go(['--type', 'video', '--id', '1000000000000000999', '--to', '测试改名甲', '--page-size', '2', '--max-pages', '1', '--execute'], fresh('ok', { videos: many }));
    assert.equal(bounded.code, 1);
    assert.match(item(bounded, '1000000000000000999').detail, /was not among the 2 rows of the 1 listing page\(s\) read \(the listing has more: raise --max-pages\)/);
    assert.deepEqual(writes(bounded), []);
    assert.deepEqual([item(bounded, '1000000000000000999').unlocated, item(bounded, '1000000000000000999').blocked], [false, true]);
    const preview = await go(['--type', 'video', '--id', '1000000000000000999', '--to', '测试改名甲'], fresh());
    assert.equal(preview.code, 0, preview.err);
    assert.equal(preview.json().request, undefined, 'nothing would be sent');
    assert.deepEqual([item(preview, '1000000000000000999').unlocated, item(preview, '1000000000000000999').blocked], [true, false], 'a preview says the same');
});

test('the material is found by an id that EQUALS the row\'s id — never by one it is a prefix, suffix or part of: a neighbour whose id has the same digits at one end is not the target, and a truncated id finds nothing', async () => {
    const ASKED = V; // '1000000000000000011'
    // Fresh rows for every run (the fake platform renames the row objects it holds).
    const longer = () => video({ itemId: 'v0200fg10000cneighbourlongerid000000', materialId: `${ASKED}0`, title: '测试邻居一' }); // the asked id is its PREFIX
    const prefixed = () => video({ itemId: 'v0200fg10000cneighbourprefixid00000', materialId: `9${ASKED}`, title: '测试邻居二' }); // the asked id is its SUFFIX
    const target = () => video({ itemId: 'v0200fg10000ctargetitemid000000000000', materialId: ASKED, title: '测试目标' });
    const state = fresh('ok', { videos: [longer(), prefixed(), target()] });
    const r = await go(['--type', 'video', '--id', ASKED, '--to', '测试改名甲', '--execute'], state);
    assert.equal(r.code, 0, r.err);
    assert.equal(JSON.parse(writes(r)[0].body).video_update_list[0].video_id, target().itemId, 'the request names the row whose id IS the id asked for');
    assert.deepEqual(state.videos.map((v) => v.title), ['测试邻居一', '测试邻居二', '测试改名甲'], 'and only that row was renamed');
    // the asked id is only a PART of a neighbour's id (its prefix, its suffix): that neighbour is not the target — nothing is found, nothing is written
    for (const [neighbour, name] of [[longer(), '测试邻居一'], [prefixed(), '测试邻居二']]) {
        const alone = fresh('ok', { videos: [neighbour] });
        const none = await go(['--type', 'video', '--id', ASKED, '--to', '测试改名甲', '--execute'], alone);
        assert.equal(none.code, 1);
        assert.equal(item(none).outcome, 'FAILED');
        assert.equal(item(none).unlocated, true);
        assert.deepEqual(writes(none), [], `no write for ${neighbour.materialId}`);
        assert.equal(alone.videos[0].title, name, 'the neighbour keeps its name');
    }
    // a truncated id (a prefix of the target's and of the longer neighbour's) and a fragment contained in all three: not found either
    for (const part of [ASKED.slice(0, -1), ASKED.slice(0, 9), '11']) {
        const s = fresh('ok', { videos: [longer(), prefixed(), target()] });
        const none = await go(['--type', 'video', '--id', part, '--to', '测试改名甲', '--execute'], s);
        assert.equal(none.code, 1, part);
        assert.equal(item(none, part).outcome, 'FAILED', part);
        assert.equal(item(none, part).unlocated, true, part);
        assert.deepEqual(writes(none), [], `no write for the fragment ${part}`);
        assert.deepEqual(s.videos.map((v) => v.title), ['测试邻居一', '测试邻居二', '测试目标'], 'nothing was renamed');
    }
    // an image is found the same way (by its own id field, materialid)
    const imageState = fresh('ok', { images: [image({ materialid: `${I}0`, imageId: '1000000000000000210', imageUris: ['tos-cn-i-test/neighbour'], fileName: '20260920000009' })] });
    const noImage = await go(['--type', 'image', '--id', I, '--to', '测试图片乙', '--execute'], imageState);
    assert.equal(noImage.code, 1);
    assert.equal(item(noImage, I).unlocated, true);
    assert.deepEqual(writes(noImage), []);
    assert.equal(imageState.images[0].fileName, '20260920000009');
});

test('the way back for a name the page\'s own input could not take: an original name of 60 characters, or none at all, is written back by the same command through an agreement — the 50-character limit is the rename input\'s, for what the operator types with --to', async () => {
    const dir = fs.mkdtempSync(path.join(TMP, 'agreement-'));
    const write = (name, data) => { const f = path.join(dir, name); fs.writeFileSync(f, JSON.stringify(data)); return f; };
    const original = '测'.repeat(60);
    const state = fresh('ok', { videos: [video({ title: original })] });
    const first = await go(['--type', 'video', '--id', V, '--to', '测试改名甲', '--execute'], state);
    assert.equal(first.code, 0, first.err);
    assert.deepEqual(first.json().restore, [{ targetId: V, to: original, from: '测试改名甲' }], 'the run promises a way back to the 60-character name');
    const back = write('back.json', { targets: first.json().restore.map((x) => ({ id: x.targetId, to: x.to, from: x.from })) });
    const undone = await go(['--type', 'video', '--agreement', back, '--execute'], state);
    assert.equal(undone.code, 0, undone.err);
    assert.equal(item(undone).outcome, 'VERIFIED_SUCCESS');
    assert.equal(state.videos[0].title, original, 'restored to the 60-character name');
    assert.equal(JSON.parse(writes(undone)[0].body).video_update_list[0].file_name, original);
    // an agreement is not limited (a forward one is the caller's own written approval); what is typed with --to still is
    const forward = write('forward.json', { targets: [{ id: V, to: '测'.repeat(51) }] });
    const long = await go(['--type', 'video', '--agreement', forward, '--execute'], fresh());
    assert.equal(long.code, 0, long.err);
    const typed = await go(['--type', 'video', '--id', V, '--to', original], fresh(), { expectMade: 0 });
    assert.equal(typed.code, 2);
    assert.match(typed.err, /the new name is 60 characters; the page's rename input takes at most 50/);
    // a material that had no name at all: the way back is an empty name (the page's own handler sends whatever the input holds, empty too)
    const nameless = fresh('ok', { videos: [video({ title: '' })] });
    const namedNow = await go(['--type', 'video', '--id', V, '--to', '测试改名甲', '--execute'], nameless);
    assert.equal(namedNow.code, 0, namedNow.err);
    assert.deepEqual(namedNow.json().restore, [{ targetId: V, to: '', from: '测试改名甲' }]);
    const backNameless = write('back-nameless.json', { targets: namedNow.json().restore.map((x) => ({ id: x.targetId, to: x.to, from: x.from })) });
    const emptied = await go(['--type', 'video', '--agreement', backNameless, '--execute'], nameless);
    assert.equal(emptied.code, 0, emptied.err);
    assert.equal(nameless.videos[0].title, '');
    assert.equal(JSON.parse(writes(emptied)[0].body).video_update_list[0].file_name, '');
    // …but nothing types an empty name by accident: the flag still needs a name, and an agreement's "to" must still be text
    const noName = await go(['--type', 'video', '--id', V, '--to', ''], fresh(), { expectMade: 0 });
    assert.equal(noName.code, 2);
    assert.match(noName.err, /--to is required/);
});

test('a name written in parentheses is read by the write base as "no value" (its spelling of an unknown state), so the run offers no restore entry for it — and says so, before and after the write, instead of dropping it silently', async () => {
    const state = fresh('ok', { videos: [video({ title: '(草稿)' })] });
    const preview = await go(['--type', 'video', '--id', V, '--to', '测试改名甲'], state);
    assert.equal(preview.code, 0, preview.err);
    assert.match(preview.json().restoreNote, /written in parentheses/);
    assert.match(preview.err, /note: .*written in parentheses/);
    const r = await go(['--type', 'video', '--id', V, '--to', '测试改名甲', '--execute'], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().restore, []);
    assert.equal(item(r).restore ?? null, null);
    assert.match(r.json().restoreNote, /no restore entry is offered for it/);
    assert.equal(item(r).currentValue, '(草稿)', 'the name it read before is in currentValue');
    // an ordinary name has no such note
    const plain = await go(['--type', 'video', '--id', V, '--to', '测试改名甲'], fresh());
    assert.equal(plain.json().restoreNote, undefined);
});

test('the printed request hides a run of six or more digits in a name (the write base treats it like an account id); the result says so, and what is sent carries the name as given', async () => {
    const r = await go(['--type', 'video', '--id', V, '--to', '20260929', '--execute'], fresh());
    assert.equal(r.code, 0, r.err);
    assert.equal(JSON.parse(writes(r)[0].body).video_update_list[0].file_name, '20260929', 'the request that is sent carries the name as given');
    assert.match(r.json().requestMasking, /digit runs of six or more in the printed request are shown as <digits>.*the request that is sent carries the name as given/);
    const plain = await go(['--type', 'video', '--id', V, '--to', '测试改名甲'], fresh());
    assert.equal(plain.json().requestMasking, undefined, 'no long digit run in the name: nothing to say');
    // the base masks six digits and not five: the note says so for the same names
    const six = await go(['--type', 'video', '--id', V, '--to', '测试123456'], fresh());
    assert.match(six.json().requestMasking, /digit runs of six or more/);
    const five = await go(['--type', 'video', '--id', V, '--to', '测试12345'], fresh());
    assert.equal(five.json().requestMasking, undefined);
    assert.equal(five.json().request.body.video_update_list[0].file_name, '测试12345', 'five digits are not hidden');
});

test('the platform refuses: FAILED with its own words (an account id it repeats is masked), the read-back confirms nothing moved, ONE write, exit 1', async () => {
    const r = await go(['--type', 'video', '--id', V, '--to', '测试改名甲', '--execute'], fresh('refuse'));
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'FAILED');
    assert.match(item(r).detail, /the platform refused this write and said why: status_code 40001 — 名称不合法 <digits>/);
    assert.match(item(r).detail, /A later read confirms the value did not change/);
    assert.equal(writes(r).length, 1, 'never retried');
    assert.deepEqual(r.json().restore, []);
    noSecrets(r);
});

test('the answer is lost after the platform applied the rename: INDETERMINATE → read back → OBSERVED_DESIRED_STATE, never a success, never re-sent; an empty 200 the same', async () => {
    const lost = await go(['--type', 'video', '--id', V, '--to', '测试改名甲', '--execute'], fresh('lost'));
    assert.equal(lost.state.videos[0].title, '测试改名甲');
    assert.equal(lost.code, 1);
    assert.equal(item(lost).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(lost.err, /OUTCOME_UNKNOWN/);
    assert.equal(writes(lost).length, 1);
    assert.equal(lost.json().platformWrites, 1);
    assert.deepEqual(lost.json().restore, [{ targetId: V, to: '测试视频甲', from: '测试改名甲' }]);
    const empty = await go(['--type', 'video', '--id', V, '--to', '测试改名甲', '--execute'], fresh('empty'));
    assert.equal(item(empty).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(item(empty).detail, /the answer is not JSON \(HTTP 200, 0 bytes\)/);
});

test('the platform accepts and the listing does not show it yet: the read-back is read again after a wait (the page itself waits 2 s before it refreshes its own list) — a lag of one read ends VERIFIED_SUCCESS, a rename that was never applied ends ACCEPTED_UNVERIFIED after every wait; reads only, ONE write', async () => {
    const ignored = await go(['--type', 'video', '--id', V, '--to', '测试改名甲', '--execute'], fresh('ignored'));
    assert.equal(ignored.code, 1);
    assert.equal(item(ignored).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(ignored).detail, /a later read still shows the previous value/);
    assert.deepEqual(ignored.waits, [2500, 4000, 6000], 'accepted and never applied: every wait is used, and the verdict stands as it always stood');
    assert.equal(ignored.json().readBack.reads, 4, 'the result says how many times the listing was read back');
    assert.equal(writes(ignored).length, 1, 'and the rename was sent once');
    const lag = await go(['--type', 'video', '--id', V, '--to', '测试改名甲', '--execute'], fresh('lag'));
    assert.equal(lag.code, 0, lag.err);
    assert.equal(item(lag).outcome, 'VERIFIED_SUCCESS', 'the second read shows the name: judged as if the change had been visible at once');
    assert.equal(item(lag).observedValue, '测试改名甲');
    assert.deepEqual(lag.waits, [2500], 'one wait of 2.5 s between the two reads');
    assert.equal(lag.json().readBack.reads, 2, 'the result says it took two reads');
    assert.equal(writes(lag).length, 1, 'the rename was sent once: only the listing is read again');
    assert.deepEqual(lag.seen, [`GET ${LIST.video}`, `POST ${WRITE.video}`, `GET ${LIST.video}`, `GET ${LIST.video}`], 'the listing, the write, the read-back twice — nothing else');
    assert.deepEqual(lag.json().restore, [{ targetId: V, to: '测试视频甲', from: '测试改名甲' }], 'the way back is the one it always was');
    assert.equal(lag.state.videos[0].title, '测试改名甲');
    // the listing shows it afterwards: the same command, as a preview, finds nothing left to change
    const later = await go(['--type', 'video', '--id', V, '--to', '测试改名甲'], lag.state);
    assert.equal(item(later).outcome, 'NO_CHANGE_NEEDED');
    // an image too (the first real rename was one): its name is the fileName, and the tags are still checked after the wait
    const img = await go(['--type', 'image', '--id', I, '--to', '测试图片乙', '--execute'], fresh('lag', { images: [image({ tags: [] })] }));
    assert.equal(img.code, 0, img.err);
    assert.equal(item(img, I).outcome, 'VERIFIED_SUCCESS');
    assert.match(item(img, I).detail, /Checked unchanged: tags/);
    assert.deepEqual(img.waits, [2500]);
    assert.deepEqual(img.seen, [`GET ${LIST.image}`, `POST ${WRITE.image}`, `GET ${LIST.image}`, `GET ${LIST.image}`]);
    assert.equal(img.json().readBack.reads, 2);
    // the verdict comes from the read that ends the waiting, as it would from a read that came first: a field that was only watched and moved with the name is a side effect, found after the wait
    const effect = await go(['--type', 'video', '--id', V, '--to', '测试改名甲', '--execute'], fresh('sideeffectlag', { videos: [video({ tags: [{ tagId: '9' }] })] }));
    assert.equal(effect.code, 1);
    assert.equal(item(effect).outcome, 'CHANGED_WITH_SIDE_EFFECT');
    assert.match(item(effect).detail, /tags: .* -> null/);
    assert.deepEqual(effect.waits, [2500]);
    assert.equal(effect.json().readBack.reads, 2);
    // a name written in parentheses is still the name from before while it reads so (the base's "no value" is a matter of the restore entry, not of the wait): waited for, and still no restore entry
    const parens = await go(['--type', 'video', '--id', V, '--to', '测试改名甲', '--execute'], fresh('lag', { videos: [video({ title: '(草稿)' })] }));
    assert.equal(item(parens).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(parens.waits, [2500]);
    assert.deepEqual(parens.json().restore, []);
});

test('the read-back waits only where waiting can help: a lag longer than the waits ends as it always ended (ACCEPTED_UNVERIFIED, four reads, every wait, ONE write); a refused rename, a name that shows at once, another name and a material the listing does not show are not waited for, and print no reads', async () => {
    const asked = ['--type', 'video', '--id', V, '--to', '测试改名甲', '--execute'];
    const list = `GET ${LIST.video}`;
    const post = `POST ${WRITE.video}`;
    // a list that lags for longer than the waits cover
    const slow = await go(asked, fresh('slowlag'));
    assert.equal(slow.code, 1);
    assert.equal(item(slow).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(slow).detail, /a later read still shows the previous value/);
    assert.deepEqual(slow.waits, [2500, 4000, 6000]);
    assert.equal(slow.json().readBack.reads, 4);
    assert.equal(writes(slow).length, 1, 'never a second write, however long the wait');
    assert.deepEqual(slow.seen, [list, post, list, list, list, list], 'the listing, the write, then four reads of the read-back');
    assert.deepEqual(slow.json().restore, [{ targetId: V, to: '测试视频甲', from: '测试改名甲' }]);
    assert.equal(slow.state.videos[0].title, '测试视频甲', 'the listing still showed the previous name in those four reads');
    // a rename the platform REFUSED applied nothing: the previous name that the listing still shows is the truth, not a lag
    const refused = await go(asked, fresh('refuse'));
    assert.equal(item(refused).outcome, 'FAILED');
    assert.deepEqual(refused.waits, []);
    assert.deepEqual(refused.seen, [list, post, list]);
    assert.equal(Object.hasOwn(refused.json().readBack, 'reads'), false);
    // a name that shows at once: one read, no wait, and the result carries nothing new
    const fine = await go(asked, fresh());
    assert.equal(fine.code, 0, fine.err);
    assert.deepEqual(fine.waits, []);
    assert.deepEqual(fine.seen, [list, post, list]);
    assert.equal(Object.hasOwn(fine.json().readBack, 'reads'), false, 'a single read-back says nothing about reads');
    assert.deepEqual(fine.json().readBack, { complete: true, pagesRead: 1, rowsRead: 2, maxPages: 10, notReturned: 0, cut: false });
    assert.deepEqual(fine.json().answerShape, { status_code: 'int', message: 'text(7)', data: {} }, 'the structure of the answer is still reported: the send that watches for a refusal changes nothing else');
    assert.equal(refused.json().answerShape, undefined, 'a refusal is an error, not an answer');
    // an answer that was lost (the outcome unknown, not a refusal): a name that shows at once is not waited for; one that shows a moment later is, and what the read finds is the verdict
    const lost = await go(asked, fresh('lost'));
    assert.deepEqual(lost.waits, []);
    assert.equal(item(lost).outcome, 'OBSERVED_DESIRED_STATE');
    const lostLag = await go(asked, fresh('lostlag'));
    assert.deepEqual(lostLag.waits, [2500]);
    assert.equal(item(lostLag).outcome, 'OBSERVED_DESIRED_STATE', 'the name is there and the answer was lost: observed, not verified');
    assert.equal(lostLag.json().readBack.reads, 2);
    assert.equal(writes(lostLag).length, 1);
    // another name than the previous one and the requested one is not the state from before: the listing is showing something, so there is nothing to wait for
    const odd = await go(asked, fresh('odd'));
    assert.equal(odd.code, 1);
    assert.equal(item(odd).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(odd).detail, /a later read shows 测试改名甲（已调整）, which is neither the previous value \(测试视频甲\) nor the requested 测试改名甲/);
    assert.deepEqual(odd.waits, []);
    assert.equal(Object.hasOwn(odd.json().readBack, 'reads'), false);
    // a material the read-back could not judge — the listing ended without it, or the pages read did not reach it — is not waited for either
    let gone = 0;
    const vanished = fresh();
    vanished.listBroken = () => { gone += 1; return { status_code: 0, message: 'success', data: { personalVideos: gone === 1 ? [video()] : [], total: gone === 1 ? '1' : '0', hasMore: false, isHitWhiteList: false } }; };
    const missing = await go(asked, vanished);
    assert.equal(item(missing).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(missing).detail, /re-read did not return this target/);
    assert.deepEqual(missing.waits, []);
    assert.equal(gone, 2, 'the listing before the write and one read-back');
    assert.deepEqual(missing.json().readBack, { complete: true, pagesRead: 1, rowsRead: 0, maxPages: 10, notReturned: 1, cut: false });
    const many = Array.from({ length: 4 }, (_, i) => video({ itemId: `v${String(i).padStart(31, '0')}`, materialId: String(1000000000000000300n + BigInt(i)), title: `测试视频${i}` }));
    let cutReads = 0;
    const cutOff = fresh('ok', { videos: many });
    cutOff.listBroken = () => { cutReads += 1; return { status_code: 0, message: 'success', data: { personalVideos: cutReads === 1 ? many.slice(0, 2) : many.slice(2, 4), total: '4', hasMore: true, isHitWhiteList: false } }; };
    const cut = await go(['--type', 'video', '--id', many[0].materialId, '--to', '测试改名甲', '--page-size', '2', '--max-pages', '1', '--execute'], cutOff);
    assert.equal(item(cut, many[0].materialId).outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(cut.waits, []);
    assert.equal(cutReads, 2);
    assert.equal(cut.json().readBack.cut, true);
    assert.equal(Object.hasOwn(cut.json().readBack, 'reads'), false);
    // the material shows in the first read-back with the previous name and is gone from the second: that read judges nothing, so it ends the waiting, and it is the read the result reports
    let flickers = 0;
    const flicker = fresh();
    flicker.listBroken = () => { flickers += 1; const there = flickers <= 2; return { status_code: 0, message: 'success', data: { personalVideos: there ? [video()] : [], total: there ? '1' : '0', hasMore: false, isHitWhiteList: false } }; };
    const gone2 = await go(asked, flicker);
    assert.equal(item(gone2).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(gone2).detail, /re-read did not return this target/);
    assert.deepEqual(gone2.waits, [2500]);
    assert.equal(flickers, 3, 'the listing before the write and two read-backs');
    assert.deepEqual(gone2.json().readBack, { complete: true, pagesRead: 1, rowsRead: 0, maxPages: 10, notReturned: 1, cut: false, reads: 2 });
    // a read-back that shows the asked name ends it at once even when a field that was only watched moved with it: the verdict is the one it always was
    const cleared = await go(asked, fresh('sideeffect', { videos: [video({ tags: [{ tagId: '9' }] })] }));
    assert.equal(item(cleared).outcome, 'CHANGED_WITH_SIDE_EFFECT');
    assert.deepEqual(cleared.waits, []);
    assert.equal(Object.hasOwn(cleared.json().readBack, 'reads'), false);
});

test('a library of several pages — the usual one: the walk stops at the page that holds the material, so the read-back window does not reach the end of the listing (complete: false) — is waited for like a short one: a lag is read again, a rename that was never applied uses every wait, a name that shows at once is not waited for', async () => {
    const row = (n, title) => video({ itemId: `v${String(n).padStart(31, '0')}`, materialId: String(1000000000000000300n + BigInt(n)), title });
    const list = `GET ${LIST.video}`;
    const post = `POST ${WRITE.video}`;
    // three videos, two to a page, the material on page 1: every read, before the write and after it, stops there and never sees the end of the listing
    const library = () => [video(), row(1, '测试视频乙'), row(2, '测试视频丙')];
    const asked = ['--type', 'video', '--id', V, '--to', '测试改名甲', '--page-size', '2', '--execute'];
    const lag = await go(asked, fresh('lag', { videos: library() }));
    assert.equal(lag.code, 0, lag.err);
    assert.equal(item(lag).outcome, 'VERIFIED_SUCCESS', 'the second read shows the name: judged as if the change had been visible at once');
    assert.equal(item(lag).observedValue, '测试改名甲');
    assert.deepEqual(lag.waits, [2500], 'a window that did not reach the end is waited for all the same: the material IS in it');
    assert.deepEqual(lag.json().listing, { found: true, complete: false, pagesRead: 1, rowsRead: 2 }, 'the read before the write stopped at the material');
    assert.deepEqual(lag.json().readBack, { complete: false, pagesRead: 1, rowsRead: 2, maxPages: 10, notReturned: 0, cut: false, reads: 2 }, 'so did the last read-back: the material found (not cut), the end of the listing not reached');
    assert.equal(writes(lag).length, 1, 'the rename was sent once');
    assert.deepEqual(lag.seen, [list, post, list, list], 'one page per read: the listing, the write, the read-back twice');
    assert.deepEqual(lag.state.videos.map((v) => v.title), ['测试改名甲', '测试视频乙', '测试视频丙'], 'and only the material was renamed');
    // a rename that was never applied: every wait, and the verdict it always had
    const ignored = await go(asked, fresh('ignored', { videos: library() }));
    assert.equal(ignored.code, 1);
    assert.equal(item(ignored).outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(ignored.waits, [2500, 4000, 6000]);
    assert.deepEqual(ignored.json().readBack, { complete: false, pagesRead: 1, rowsRead: 2, maxPages: 10, notReturned: 0, cut: false, reads: 4 });
    assert.equal(writes(ignored).length, 1);
    assert.deepEqual(ignored.seen, [list, post, list, list, list, list]);
    // a name that shows at once: one read, no wait, and the result carries nothing new
    const fine = await go(asked, fresh('ok', { videos: library() }));
    assert.equal(fine.code, 0, fine.err);
    assert.equal(item(fine).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(fine.waits, []);
    assert.deepEqual(fine.json().readBack, { complete: false, pagesRead: 1, rowsRead: 2, maxPages: 10, notReturned: 0, cut: false });
    // the material further down, on page 3 of 4: each read of the read-back walks three pages, and `reads` counts these walks — not the pages, not the requests
    const seven = () => Array.from({ length: 7 }, (_, n) => row(n + 1, `测试视频${n + 1}`));
    const deepId = seven()[4].materialId;
    const deep = await go(['--type', 'video', '--id', deepId, '--to', '测试改名甲', '--page-size', '2', '--execute'], fresh('lag', { videos: seven(), lagRequests: 3 }));
    assert.equal(deep.code, 0, deep.err);
    assert.equal(item(deep, deepId).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(deep.waits, [2500]);
    assert.deepEqual(deep.json().listing, { found: true, complete: false, pagesRead: 3, rowsRead: 6 });
    assert.deepEqual(deep.json().readBack, { complete: false, pagesRead: 3, rowsRead: 6, maxPages: 10, notReturned: 0, cut: false, reads: 2 }, 'two reads of three pages each');
    assert.equal(deep.seen.filter((s) => s === list).length, 9, 'three pages before the write and three for each of the two read-backs');
    assert.equal(deep.state.videos[4].title, '测试改名甲');
    assert.equal(writes(deep).length, 1);
});

test('the wait does not depend on how the old name and the asked one lie next to each other: a rename that SHORTENS the name (the old one contains the new one) and one that APPENDS to it (the new one contains the old one) are waited for while the listing still shows the old name — and not when the platform made something else of it', async () => {
    const list = `GET ${LIST.video}`;
    const post = `POST ${WRITE.video}`;
    const shorten = ['--type', 'video', '--id', V, '--to', '测试视频甲', '--execute'];
    const append = ['--type', 'video', '--id', V, '--to', '测试视频甲_终', '--execute'];
    const dropped = () => [video({ title: '测试视频甲_副本' })];
    const lagShort = await go(shorten, fresh('lag', { videos: dropped() }));
    assert.equal(lagShort.code, 0, lagShort.err);
    assert.equal(item(lagShort).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(lagShort).currentValue, '测试视频甲_副本');
    assert.equal(item(lagShort).observedValue, '测试视频甲');
    assert.deepEqual(lagShort.waits, [2500], 'the listing still shows 测试视频甲_副本, which contains the asked name: still the name from before');
    assert.equal(lagShort.json().readBack.reads, 2);
    assert.deepEqual(lagShort.seen, [list, post, list, list]);
    assert.equal(writes(lagShort).length, 1);
    const lagLong = await go(append, fresh('lag'));
    assert.equal(lagLong.code, 0, lagLong.err);
    assert.equal(item(lagLong).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(lagLong).observedValue, '测试视频甲_终');
    assert.deepEqual(lagLong.waits, [2500], 'the listing still shows 测试视频甲, which the asked name contains: still the name from before');
    assert.equal(lagLong.json().readBack.reads, 2);
    // never applied: every wait, in both spellings
    for (const [argv, rows] of [[shorten, dropped()], [append, [video()]]]) {
        const r = await go(argv, fresh('ignored', { videos: rows }));
        assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED', argv[4]);
        assert.deepEqual(r.waits, [2500, 4000, 6000], argv[4]);
        assert.equal(r.json().readBack.reads, 4, argv[4]);
    }
    // applied at once: no wait, in both spellings
    for (const [argv, rows] of [[shorten, dropped()], [append, [video()]]]) {
        const r = await go(argv, fresh('ok', { videos: rows }));
        assert.equal(item(r).outcome, 'VERIFIED_SUCCESS', argv[4]);
        assert.deepEqual(r.waits, [], argv[4]);
        assert.equal(Object.hasOwn(r.json().readBack, 'reads'), false, argv[4]);
    }
    // the platform made another name of it — one that extends the asked name, which itself extends the old one: neither the old name nor the asked one, so nothing to wait for
    const odd = await go(append, fresh('odd'));
    assert.equal(item(odd).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(odd).detail, /a later read shows 测试视频甲_终（已调整）, which is neither the previous value \(测试视频甲\) nor the requested 测试视频甲_终/);
    assert.deepEqual(odd.waits, []);
    assert.equal(Object.hasOwn(odd.json().readBack, 'reads'), false);
});

test('the answer is lost, empty or a server error AND the rename was never applied: the read-back uses every wait and the name still reads as before — INDETERMINATE ("the write may not have applied"), not ACCEPTED_UNVERIFIED (nothing acknowledged it); ONE write, exit 1', async () => {
    const asked = ['--type', 'video', '--id', V, '--to', '测试改名甲', '--execute'];
    const answers = {
        lostignored: /the write was sent but there is no usable answer/,
        emptyignored: /the answer is not JSON \(HTTP 200, 0 bytes\)/,
        http500: /HTTP 500/,
    };
    for (const [write, words] of Object.entries(answers)) {
        const r = await go(asked, fresh(write));
        assert.equal(r.code, 1, write);
        assert.equal(item(r).outcome, 'INDETERMINATE', write);
        assert.match(item(r).detail, words, write);
        assert.match(item(r).detail, /a later read still shows the previous value; the write may not have applied/, write);
        assert.doesNotMatch(item(r).detail, /the platform reported no error/, `${write}: nothing acknowledged the rename`);
        assert.deepEqual(r.waits, [2500, 4000, 6000], `${write}: every wait is used`);
        assert.equal(r.json().readBack.reads, 4, write);
        assert.equal(writes(r).length, 1, `${write}: sent once`);
        assert.equal(r.json().platformWrites, 1, write);
        assert.equal(r.state.videos[0].title, '测试视频甲', `${write}: the listing showed the previous name in every read, and nothing was applied`);
        assert.deepEqual(r.seen, [`GET ${LIST.video}`, `POST ${WRITE.video}`, ...Array(4).fill(`GET ${LIST.video}`)], write);
    }
    // the same answers with the rename applied and shown at once: the name is there, the answer was not clean — observed, and nothing to wait for
    for (const write of ['lost', 'empty']) {
        const r = await go(asked, fresh(write));
        assert.equal(item(r).outcome, 'OBSERVED_DESIRED_STATE', write);
        assert.deepEqual(r.waits, [], write);
    }
});

test('a wall met by a later read of the read-back ends the run (76) at once: one wait, no read after it, no second write — and the rename is still said to have been sent', async () => {
    let reads = 0;
    const state = fresh();
    state.listBroken = () => {
        reads += 1;
        if (reads === 3) return raw({ sent: true, status: 429, text: '{}', headerNames: [] }); // the before-read, the first read-back (old name), the second read-back (the wall)
        return { status_code: 0, message: 'success', data: { personalVideos: [video()], total: '1', hasMore: false, isHitWhiteList: false } };
    };
    const r = await go(['--type', 'video', '--id', V, '--to', '测试改名甲', '--execute'], state);
    assert.equal(r.code, 76);
    assert.equal(r.json().stop.kind, 'wall');
    assert.equal(reads, 3, 'nothing is read after the wall');
    assert.deepEqual(r.waits, [2500], 'one wait, then the read that met the wall');
    assert.equal(writes(r).length, 1);
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED', 'the rename was acknowledged; the read that would have shown it could not be made');
    assert.match(item(r).detail, /verification read stopped/);
    assert.equal(r.json().platformWrites, 1);
    assert.match(r.err, /RISK_CONTROL/);
    // the readBack is that of the last read that was made to its end (the first one); the count of reads is told only when the waiting ended, and this one ended in a wall
    assert.deepEqual(r.json().readBack, { complete: true, pagesRead: 1, rowsRead: 1, maxPages: 10, notReturned: 0, cut: false });
});

test('the readBack of the result speaks for the LAST read of the listing: between two reads the listing grew by a row in front of the material', async () => {
    const row = (n, title) => video({ itemId: `v${String(n).padStart(31, '0')}`, materialId: String(1000000000000000300n + BigInt(n)), title });
    const [a, b, added] = [row(1, '测试视频一'), row(2, '测试视频二'), row(3, '测试视频三')];
    const target = row(0, '测试视频甲');
    const older = [a, b, target];
    const newer = [added, a, b, { ...target, title: '测试改名甲' }];
    let sinceWrite = 0;
    const state = fresh('ok', { videos: older.map((x) => ({ ...x })) });
    state.listBroken = (type, url) => {
        const page = Number(url.searchParams.get('page'));
        if (state.bodies.length > 0) sinceWrite += 1;
        // page size 2: the read before the write and the first read-back (requests 1 and 2 after the write) see the old listing, the second read-back (3 and 4) the new one
        const rows = state.bodies.length > 0 && sinceWrite > 2 ? newer : older;
        return { status_code: 0, message: 'success', data: { personalVideos: rows.slice((page - 1) * 2, page * 2), total: String(rows.length), hasMore: page * 2 < rows.length, isHitWhiteList: false } };
    };
    const r = await go(['--type', 'video', '--id', target.materialId, '--to', '测试改名甲', '--page-size', '2', '--execute'], state);
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r, target.materialId).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(r.waits, [2500]);
    assert.deepEqual(r.json().listing, { found: true, complete: true, pagesRead: 2, rowsRead: 3 }, 'the read before the write: three rows');
    assert.deepEqual(r.json().readBack, { complete: true, pagesRead: 2, rowsRead: 4, maxPages: 10, notReturned: 0, cut: false, reads: 2 }, 'the read-back: the last read, four rows');
});

test('stillBefore: a name that reads as the one before the write, and is not the one asked for, is "still before" — another name, the asked one, a material the read could not judge and the tags are not; the names are compared as whole texts, however the old one and the asked one lie next to each other', () => {
    const plan = { id: V, current: '测试视频甲', desired: '测试改名甲', watched: { name: '测试视频甲', tags: '[1]' } };
    assert.equal(materialRename.stillBefore(plan, { name: '测试视频甲', tags: '[1]' }), true);
    assert.equal(materialRename.stillBefore(plan, { name: '测试视频甲', tags: null }), true, 'the tags are a watched field, not what tells a lag from a state');
    assert.equal(materialRename.stillBefore(plan, { name: '测试改名甲', tags: '[1]' }), false, 'the asked name');
    assert.equal(materialRename.stillBefore(plan, { name: '别的名字', tags: '[1]' }), false, 'another name');
    assert.equal(materialRename.stillBefore(plan, { name: '测试视频乙', tags: '[1]' }), false, 'a name that differs from the one before in its last character only is another name');
    assert.equal(materialRename.stillBefore(plan, { name: '测试视频', tags: '[1]' }), false, 'and so is a prefix of it');
    // the names are compared as whole texts, from both sides: nothing that only resembles the name from before is that name
    assert.equal(materialRename.stillBefore(plan, { name: '视频甲', tags: '[1]' }), false, 'a suffix of it');
    assert.equal(materialRename.stillBefore(plan, { name: '', tags: '[1]' }), false, 'an empty name (the platform cleared it) is another name, not one that is part of the old one');
    assert.equal(materialRename.stillBefore(plan, { name: '测试视频甲（改）', tags: '[1]' }), false, 'a name that EXTENDS the old one is another name');
    assert.equal(materialRename.stillBefore(plan, { name: '新测试视频甲', tags: '[1]' }), false, 'and so is one that CONTAINS it');
    assert.equal(materialRename.stillBefore(plan, { name: '测试视频甲 ', tags: '[1]' }), false, 'a trailing space makes another name');
    assert.equal(materialRename.stillBefore({ ...plan, current: 'Video-A', desired: 'Video-B' }, { name: 'video-a' }), false, 'and so does a change of case');
    assert.equal(materialRename.stillBefore({ ...plan, current: 'Video-A', desired: 'Video-B' }, { name: 'Video-A' }), true);
    assert.equal(materialRename.stillBefore({ ...plan, current: 'Video-A', desired: 'video-a' }, { name: 'video-a' }), false, 'a rename of the case alone that shows: the asked name');
    assert.equal(materialRename.stillBefore({ ...plan, current: 'Video-A', desired: 'video-a' }, { name: 'Video-A' }), true, 'and one that does not show yet: the old name');
    // how the old name and the asked one lie next to each other does not matter: a rename that SHORTENS the name (the old one contains the asked one), drops both ends of it, or APPENDS to it
    const shortening = { ...plan, current: '测试视频甲_副本', desired: '测试视频甲' };
    assert.equal(materialRename.stillBefore(shortening, { name: '测试视频甲_副本' }), true, 'shortening: the old name that still shows contains the asked one');
    assert.equal(materialRename.stillBefore(shortening, { name: '测试视频甲' }), false, 'shortening: the asked name');
    assert.equal(materialRename.stillBefore({ ...plan, current: '旧_测试视频甲_副本', desired: '测试视频甲' }, { name: '旧_测试视频甲_副本' }), true, 'both ends dropped');
    const appending = { ...plan, current: '测试视频甲', desired: '测试视频甲_终' };
    assert.equal(materialRename.stillBefore(appending, { name: '测试视频甲' }), true, 'appending: the old name that still shows is a part of the asked one');
    assert.equal(materialRename.stillBefore(appending, { name: '测试视频甲_终' }), false, 'appending: the asked name');
    assert.equal(materialRename.stillBefore(appending, { name: '测试视频甲_终（已调整）' }), false, 'appending: another name that extends both');
    assert.equal(materialRename.stillBefore(plan, undefined), false, 'a material the read could not judge: waiting does not help it');
    assert.equal(materialRename.stillBefore({ ...plan, desired: '测试视频甲' }, { name: '测试视频甲' }), false, 'the asked name is the one from before: nothing to wait for');
    assert.equal(materialRename.stillBefore({ ...plan, current: '' }, { name: '' }), true, 'a nameless material that still reads nameless');
    assert.equal(materialRename.stillBefore({ ...plan, current: '(草稿)' }, { name: '(草稿)' }), true, 'a name in parentheses is still the name from before');
});

test('a wall (76) and a login that is gone (77) in the write\'s answer: INDETERMINATE, no read-back, the run says the write was sent', async () => {
    const wall = await go(['--type', 'video', '--id', V, '--to', '测试改名甲', '--execute'], fresh('wall'));
    assert.equal(wall.code, 76);
    assert.equal(item(wall).outcome, 'INDETERMINATE');
    assert.equal(wall.json().stop.requestSent, true);
    assert.match(wall.err, /RISK_CONTROL.*The write was sent/);
    assert.equal(wall.seen.at(-1), `POST ${WRITE.video}`);
    const login = await go(['--type', 'video', '--id', V, '--to', '测试改名甲', '--execute'], fresh('login'));
    assert.equal(login.code, 77);
    assert.equal(login.json().stop.kind, 'login');
    assert.equal(login.seen.at(-1), `POST ${WRITE.video}`);
});

test('the page could not even start the request (sent:false): FAILED, notSent, no write counted', async () => {
    const state = fresh();
    const inner = platform(state);
    const factory = pageFactory((req) => (req.url.pathname === WRITE.video ? raw({ sent: false, error: 'could not create the request' }) : inner(req)));
    const r = await runCommand(['--type', 'video', '--id', V, '--to', '测试改名甲', '--execute'], materialRename, NAME, factory);
    assert.equal(r.code, 1);
    assert.equal(r.json().items[0].outcome, 'FAILED');
    assert.equal(r.json().items[0].notSent, true);
    assert.equal(r.json().platformWrites, 0);
    assert.equal(factory.closed, factory.made);
});

test('another login: exit 79 and NOTHING else is sent; without --expect-* a real write says so once and still goes out', async () => {
    const state = fresh('ok', { shop: OTHER_SHOP });
    const wrong = await go(['--type', 'video', '--id', V, '--to', '测试改名甲', '--execute', '--expect-shop-id', SHOP], state);
    assert.equal(wrong.code, 79);
    assert.deepEqual(wrong.seen, ['GET /ad/api/v1/account/user/info']);
    assert.equal(state.videos[0].title, '测试视频甲');
    const plain = await go(['--type', 'video', '--id', V, '--to', '测试改名甲', '--execute'], fresh());
    assert.equal(plain.code, 0, plain.err);
    assert.match(plain.err, /no identity check was requested for this write/);
    assert.equal(plain.json().transport.identity.verdict, 'NOT_CHECKED');
});

test('an agreement carries one target; its restore is an agreement for the way back, executed by the same command', async () => {
    const dir = fs.mkdtempSync(path.join(TMP, 'agreement-'));
    const write = (name, data) => { const f = path.join(dir, name); fs.writeFileSync(f, JSON.stringify(data)); return f; };
    const state = fresh();
    const first = await go(['--type', 'video', '--agreement', write('a.json', { targets: [{ id: V, to: '测试改名甲', from: '测试视频甲' }] }), '--execute'], state);
    assert.equal(first.code, 0, first.err);
    assert.equal(state.videos[0].title, '测试改名甲');
    const back = write('back.json', { targets: first.json().restore.map((x) => ({ id: x.targetId, to: x.to, from: x.from })) });
    const undone = await go(['--type', 'video', '--agreement', back, '--execute'], state);
    assert.equal(undone.code, 0, undone.err);
    assert.equal(state.videos[0].title, '测试视频甲', 'restored');
    assert.deepEqual(undone.json().restore, [{ targetId: V, to: '测试改名甲', from: '测试视频甲' }]);
    state.videos[0].title = '被别人改过';
    const stale = await go(['--type', 'video', '--agreement', back, '--execute'], state);
    assert.equal(stale.code, 1);
    assert.equal(item(stale).outcome, 'STATE_CONFLICT');
    assert.equal(state.videos[0].title, '被别人改过');
});

test('a listing that changed shape ends the run before any write: exit 1, transport closed, nothing sent — in a preview too', async () => {
    const state = fresh();
    state.listBroken = () => ({ status_code: 0, message: 'success', data: { total: '1', hasMore: false } });
    for (const argv of [['--type', 'video', '--id', V, '--to', '测试改名甲'], ['--type', 'video', '--id', V, '--to', '测试改名甲', '--execute']]) {
        const r = await go(argv, state);
        assert.equal(r.code, 1, argv.join(' '));
        assert.match(r.err, /SCHEMA_MISMATCH.*personalVideos/);
        assert.deepEqual(writes(r), []);
    }
    const noItem = fresh('ok', { videos: [video({ itemId: undefined })] });
    delete noItem.videos[0].itemId;
    const r = await go(['--type', 'video', '--id', V, '--to', '测试改名甲', '--execute'], noItem);
    assert.equal(r.code, 1);
    assert.match(r.err, /SCHEMA_MISMATCH.*itemId/);
    assert.deepEqual(writes(r), []);
});

test('usage errors come before anything is made or sent: no transport, no request — every one exits 2', async () => {
    const dir = fs.mkdtempSync(path.join(TMP, 'agreement-'));
    const write = (name, data) => { const f = path.join(dir, name); fs.writeFileSync(f, JSON.stringify(data)); return f; };
    const two = write('two.json', { targets: [{ id: V, to: '甲' }, { id: V2, to: '乙' }] });
    const numeric = write('numeric.json', { targets: [{ id: V, to: 12345 }] });
    const numericFrom = write('numericfrom.json', { targets: [{ id: V, to: '甲', from: 7 }] });
    const emptyTo = write('emptyto.json', { targets: [{ id: V, to: '' }] });
    const cases = [
        [['--id', V, '--to', '甲'], '--type must be video, image or atlas'], [['--type', 'gif', '--id', V, '--to', '甲'], '--type must be video, image or atlas'],
        [['--type', 'constructor', '--id', V, '--to', '甲'], '--type must be video, image or atlas'], [['--type', '__proto__', '--id', V, '--to', '甲'], '--type must be video, image or atlas'],
        [['--type', 'toString', '--id', V, '--to', '甲'], '--type must be video, image or atlas'],
        [['--type', 'video', '--id', V, '--to', '甲', '--out', '/nonexistent-dir-for-test/out.json'], 'the directory /nonexistent-dir-for-test does not exist'],
        [['--type', 'video', '--to', '甲'], '--id is required'], [['--type', 'video', '--id', V], '--to is required'], [['--type', 'video', '--id', V, '--to', ''], '--to is required'],
        [['--type', 'video', '--id', 'abc', '--to', '甲'], 'not an id'], [['--type', 'video', '--id', `${V},${V2}`, '--to', '甲'], 'at most 1'],
        [['--type', 'video', '--id', V, '--to', '甲', '--aavid', 'abc'], '--aavid must be digits'],
        [['--type', 'video', '--id', V, '--to', '甲', '--transport', 'http'], '--transport http is not available for this write command'],
        [['--type', 'video', '--id', V, '--to', '甲', '--page-size', '51'], '--page-size must be at most 50'], [['--type', 'video', '--id', V, '--to', '甲', '--page-size', '0'], 'positive integer'],
        [['--type', 'video', '--id', V, '--to', '甲', '--max-pages', 'x'], 'positive integer'],
        [['--type', 'video', '--id', V, '--to', '甲', '--bogus'], 'unknown option'],
        [['--type', 'video', '--agreement', two], 'at most 1'], [['--type', 'video', '--agreement', numeric], 'must be text'], [['--type', 'video', '--agreement', numericFrom], 'must be text'],
        [['--type', 'video', '--agreement', emptyTo], 'an empty new name ("to": "") is accepted only with the approved current name ("from")'],
        [['--type', 'video', '--agreement', '/nonexistent/agreement.json'], 'cannot read --agreement'],
        [['--type', 'video', '--agreement', two, '--id', V], 'not both'], [['--type', 'video', '--agreement', two, '--to', '甲'], 'not both'],
    ];
    for (const [argv, words] of cases) {
        const r = await go(argv, fresh(), { expectMade: 0 });
        assert.equal(r.code, 2, `${argv.join(' ')} → ${r.err}`);
        assert.ok(r.err.includes(words) || new RegExp(words).test(r.err), `${argv.join(' ')}: ${r.err}`);
        assert.deepEqual(r.factory.sent, [], `nothing was sent (${argv.join(' ')})`);
    }
    const first = await go(['--aavid', 'abc'], fresh(), { expectMade: 0 });
    assert.match(first.err, /--aavid must be digits/, 'the account option is checked first, like every 千川 command');
});

test('--help says what the command is: a write (preview unless --execute), one element per request, what the name is for a video, an image and an atlas, the 2 s wait, no HTTP, evidence grade B', async () => {
    const r = await go(['--help'], fresh(), { expectMade: 0 });
    assert.equal(r.code, 0);
    assert.match(r.out, /^dy qianchuan material-rename — .*\(WRITE: a preview unless --execute\)/);
    assert.doesNotMatch(r.out, /STAGED/);
    assert.match(r.out, /update-video-info/);
    assert.match(r.out, /update-atlas-info/);
    assert.match(r.out, /evidence grade B/);
    assert.match(r.out.replace(/\s+/g, ' '), /a video shows is its "title"/);
    assert.match(r.out.replace(/\s+/g, ' '), /refreshes its own list 2 s after a rename/);
    assert.match(r.out, /HTTP writes have never been verified/);
    const flat = r.out.replace(/\s+/g, ' ');
    // the 50-character limit belongs to what is typed with --to; an agreement (a restore of a longer original name) is not limited
    assert.match(flat, /the new name \(at most 50 characters, the limit of the page's rename input, for a name typed with --to; an agreement is not limited/);
    // the restore list is written as an agreement with "id", and a name in parentheses has no restore entry
    assert.match(flat, /an agreement names the target "id"/);
    assert.match(flat, /[Aa] name written in parentheses has no restore entry/);
    // the transport block of a write names only what a write has
    assert.match(r.out, /--transport <t>\s+page \(the only one a write has\)/);
    assert.match(r.out, /http is refused for this command/);
    assert.doesNotMatch(r.out, /--session-file|--session-from|http — sent by this process/);
});

test('--help says what the read-back does now: a name that still reads as before is read again after 2.5 s, 4 s and 6 s — reads only, the rename is never repeated, a refused one is not waited for — and the result counts the reads; it no longer says that an immediate read-back may show the old name', async () => {
    const r = await go(['--help'], fresh(), { expectMade: 0 });
    assert.equal(r.code, 0);
    const flat = r.out.replace(/\s+/g, ' ');
    assert.match(flat, /read-back that still shows the previous name is read again after 2\.5 s, 4 s and 6 s \(reads only: the rename is never repeated, and a rename the platform refused is not waited for\)/);
    assert.match(flat, /one that shows the new name, or any other name, ends at once, and the result's readBack says how many reads it took \("reads", when more than one\)/);
    assert.match(flat, /A name that still reads as before after the last wait ends ACCEPTED_UNVERIFIED when the platform acknowledged the rename, INDETERMINATE when its answer was lost or unreadable \(the write may not have applied\): read it again with qianchuan material-detail/);
    assert.doesNotMatch(flat, /after the last wait ends ACCEPTED_UNVERIFIED: read it again/, 'the verdict of a rename nobody acknowledged is not ACCEPTED_UNVERIFIED');
    assert.match(flat, /before the rename and again for every read of the read-back/);
    assert.doesNotMatch(flat, /immediate read-back may/);
    assert.doesNotMatch(flat, /does not sleep|never waits/);
});

test('a row with NO tags key: a rename that goes out says once — in a preview too, and in the result — that the request then carries no tags, and what has been seen of tags in a listing (one image row, 2026-10-01; nothing for video and atlas rows); a row with the key, a rename that changes nothing, and a preview of neither say nothing', async () => {
    const bare = await go(['--type', 'video', '--id', V, '--to', '测试改名甲', '--execute'], fresh());
    assert.equal(bare.code, 0, bare.err);
    assert.match(bare.err, /note: the listing row carries no "tags" key \(an image row with tags was seen on 2026-10-01, carrying tags: \[names\]; nothing is known for video and atlas rows\)/);
    assert.match(bare.json().tagsKeyNote, /an image row with tags was seen on 2026-10-01, carrying tags: \[names\]; nothing is known for video and atlas rows/);
    assert.doesNotMatch(bare.err + bare.out, /no listing answer has (ever )?been seen with tags/, 'what has been seen is said as it is, not "never seen"');
    assert.match(bare.err, /the rename request carries no tags either/);
    assert.match(bare.json().tagsKeyNote, /the listing row carries no "tags" key/);
    const preview = await go(['--type', 'video', '--id', V, '--to', '测试改名甲'], fresh());
    assert.equal(preview.code, 0, preview.err);
    assert.match(preview.err, /note: the listing row carries no "tags" key/);
    assert.match(preview.json().tagsKeyNote, /the listing row carries no "tags" key/);
    assert.equal(preview.json().platformWrites, 0);
    const image = await go(['--type', 'image', '--id', I, '--to', '测试图片乙'], fresh());
    assert.match(image.err, /note: the listing row carries no "tags" key/);
    // the row has the key: the request hands the tags back, nothing to say
    const keyed = await go(['--type', 'video', '--id', V, '--to', '测试改名甲', '--execute'], fresh('ok', { videos: [video({ tags: [] })] }));
    assert.equal(keyed.code, 0, keyed.err);
    assert.doesNotMatch(keyed.err, /carries no "tags" key/);
    assert.equal(keyed.json().tagsKeyNote, undefined);
    // no request would go out (the name is the asked one): nothing to warn about
    const same = await go(['--type', 'video', '--id', V, '--to', '测试视频甲'], fresh());
    assert.doesNotMatch(same.err, /carries no "tags" key/);
    assert.equal(same.json().tagsKeyNote, undefined);
    // an approved name that no longer holds: nothing goes out (STATE_CONFLICT), so nothing to warn about; one that holds is written and warned about
    const drift = await go(['--type', 'video', '--id', V, '--to', '测试改名甲', '--from', '别的名字', '--execute'], fresh());
    assert.equal(item(drift).outcome, 'STATE_CONFLICT');
    assert.doesNotMatch(drift.err, /carries no "tags" key/);
    assert.equal(drift.json().tagsKeyNote, undefined);
    const held = await go(['--type', 'video', '--id', V, '--to', '测试改名甲', '--from', '测试视频甲', '--execute'], fresh());
    assert.match(held.json().tagsKeyNote, /the listing row carries no "tags" key/);
    // a material that is not there has no row to be keyless
    const absent = await go(['--type', 'video', '--id', '1000000000000000999', '--to', '甲'], fresh());
    assert.equal(absent.json().tagsKeyNote, undefined);
});

test('a read-back listing that is cut at --max-pages before it finds the material says so: readBack in the result (cut: true) and a note — "re-read did not return this target" alone reads as a failed rename', async () => {
    const many = Array.from({ length: 4 }, (_, i) => video({ itemId: `v${String(i).padStart(31, '0')}`, materialId: String(1000000000000000300n + BigInt(i)), title: `测试视频${i}` }));
    const state = fresh('ok', { videos: many });
    let reads = 0;
    state.listBroken = (type) => {
        reads += 1;
        // the first read (before the write) is the fake's own list; the read-back is a page without the material that says there is more
        if (reads < 2) {
            return { status_code: 0, message: 'success', data: { personalVideos: many.slice(0, 2), total: '4', hasMore: true, isHitWhiteList: false } };
        }
        return { status_code: 0, message: 'success', data: { personalVideos: many.slice(2, 4), total: '4', hasMore: true, isHitWhiteList: false } };
    };
    const r = await go(['--type', 'video', '--id', many[0].materialId, '--to', '测试改名甲', '--page-size', '2', '--max-pages', '1', '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(item(r, many[0].materialId).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(r, many[0].materialId).detail, /re-read did not return this target/);
    assert.deepEqual(r.json().readBack, { complete: false, pagesRead: 1, rowsRead: 2, maxPages: 1, notReturned: 1, cut: true });
    assert.match(r.json().readBackNote, /the read-back listing was cut at --max-pages \(1 page, 2 rows\) without reaching its end/);
    assert.match(r.err, /the read-back listing was cut at --max-pages/);
    // one that finds the material is not "cut"
    const ok = await go(['--type', 'video', '--id', V, '--to', '测试改名甲', '--execute'], fresh());
    assert.deepEqual(ok.json().readBack, { complete: true, pagesRead: 1, rowsRead: 2, maxPages: 10, notReturned: 0, cut: false });
    assert.equal(ok.json().readBackNote, undefined);
    const preview = await go(['--type', 'video', '--id', V, '--to', '测试改名甲'], fresh());
    assert.equal(preview.json().readBack, undefined);
});
