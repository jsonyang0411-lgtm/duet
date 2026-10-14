// Shared by the 素材 / 标签 write-command tests (not a test file: no ".test." in the name). A fake 千川 素材库 and 标签库 behind the real page transport (see
// qianchuan-write-helpers.mjs): the three listings, the tag list, and the write endpoints of QC-10 (update-*-info, create / delete-material-tags, unbind-video,
// unbind-image, delete-image-aggregate). It answers only in shapes the page's front-end code reads (status_code; data.existed; failList / successList;
// failUris / successUris; updateResults[].statusCode) or a capture shows (the listings). Every id, name and number here is made up.
import crypto from 'node:crypto';
import { AAVID, GFVERSION, OTHER_SHOP, SHOP, identityAnswer, lostConnection, pageFactory, raw, runCommand, seenOf } from './qianchuan-write-helpers.mjs';

export { AAVID, GFVERSION, OTHER_SHOP, SHOP, identityAnswer, lostConnection, pageFactory, raw, runCommand, seenOf };

export const PATHS = Object.freeze({
    list: { video: '/ad/api/creation/material/video-list', image: '/ad/api/creation/material/image-list', atlas: '/ad/api/creation/v1/material/personal-carousels-list' },
    update: {
        video: '/ad/api/tool/v1/material/update-video-info', image: '/ad/api/tool/v1/material/update-image-info', atlas: '/ad/api/tool/v1/material/update-atlas-info',
    },
    tags: '/ad/api/tool/v1/tag-library/get-material-tags',
    tagCreate: '/ad/api/tool/v1/tag-library/create-material-tags',
    tagDelete: '/ad/api/tool/v1/tag-library/delete-material-tags',
    unbind: { video: '/ad/api/creation/material/unbind-video', image: '/ad/api/creation/material/unbind-image' },
    atlasDelete: '/ad/api/tool/agw/bff/delete-image-aggregate',
});
const LIST_FIELD = { video: 'personalVideos', image: 'personalPictures', atlas: 'personalCarousels' };
const LISTS = { video: 'videos', image: 'images', atlas: 'atlases' };
const ID_FIELD = { video: 'materialId', image: 'materialid', atlas: 'materialId' };
const NAME_FIELD = { video: 'title', image: 'fileName', atlas: 'fileName' };
const UPDATE_KEY = { video: 'video_update_list', image: 'images_update_list', atlas: 'carousel_update_list' };

const pad = (n, width) => String(n).padStart(width, '0');
/** A video: each field its own value; the name is `title`. */
export const video = (n, over = {}) => ({
    itemId: `v0200fg10000cabcdefg${n}hijklmnopqrstuvw${n}`, materialId: String(1000000000000000100n + BigInt(n)), title: `测试视频${n}`, imageMode: 2, duration: 10 + n / 2, width: 700 + n, height: 1200 + n,
    source: 3, createTime: `2026-09-20T10:${pad(n % 60, 2)}:00+08:00`, auditStatus: 1, materialDeliveryStatus: 4, aigc: false, ...over,
});
/** An image: the name is `fileName`; the API id is imageUris[0]. */
export const image = (n, over = {}) => ({
    imageId: String(1000000000000000200n + BigInt(n)), materialid: String(1000000000000000200n + BigInt(n)), fileName: `2026092000${pad(n, 4)}`, imageUris: [`tos-cn-i-test/img${n}`, `tos-cn-i-test/alt${n}`],
    imageUrls: [`https://example.invalid/${n}.png`], imageMode: 3, width: 800 + n, height: 900 + n, source: 4, createTime: `2026-09-19T09:${pad(n % 60, 2)}:00+08:00`, auditStatus: 1,
    materialDeliveryStatus: 2, aigc: false, ...over,
});
/** An atlas (never captured: the shape is what the pages read): materialId, fileName, images, aigc, createTime. */
export const atlas = (n, over = {}) => ({
    materialId: String(1000000000000000400n + BigInt(n)), fileName: `测试图文${n}`, images: [{ webUrl: `https://example.invalid/atlas${n}.png`, webUri: `tos-cn-i-test/atlas${n}`, width: 600 + n, height: 800 + n }],
    aigc: false, createTime: 1758000000 + n, legoMaterialId: String(1000000000000000500n + BigInt(n)), itemId: `lego${n}`, ...over,
});
/** A tag row as the page's code reads one: tagId, tagName, createTime (unix seconds). */
export const tagRow = (n, over = {}) => ({ tagId: String(1000000000000000700n + BigInt(n)), tagName: `测试标签${n}`, createTime: 1758100000 + n, ...over });

/** The api id of a row: a video's itemId, an image's imageUris[0], an atlas's materialId. */
const apiIdOf = (type, row) => (type === 'video' ? row.itemId : type === 'image' ? row.imageUris[0] : row.materialId);

/**
 * A fresh state. `write` decides what a write does (for every endpoint):
 *   'ok' applies it and answers success            'refuse' answers a business refusal, applies nothing   'login' answers the platform's login words
 *   'lost' applies it, then the connection drops   'empty' applies it, answers an empty 200             'wall' answers 429
 *   'ignored' answers success but does not apply   'lag' answers success; the listing shows it from the second read after   'slowlag' the same from the tenth read after (longer than a read-back waits)
 *   'sideeffect-name' applies an update and also renames the material     'sideeffect-tags' applies an update and also clears the material's tags
 *   'partial' (deletes) fails the FIRST target by name and applies the rest      'unnamed' (deletes) answers a non-empty / unreadable per-target part
 */
export function freshState(over = {}) {
    return {
        shop: undefined, videos: [video(1), video(2), video(3)], images: [image(1), image(2)], atlases: [atlas(1), atlas(2)], tags: [tagRow(1), tagRow(2)],
        write: 'ok', bodies: [], listReads: [], tagReads: [], writes: [], lagReads: 0, pendingApply: null, listBroken: null, tagBroken: null, custom: null, ...over,
    };
}

/** The platform. `state.custom({ path, method, url, body })` may answer any request itself (return undefined to fall through). */
export function materialPlatform(state) {
    const tick = () => {
        if (!state.pendingApply) return;
        if (state.lagReads > 0) state.lagReads -= 1;
        else { state.pendingApply(); state.pendingApply = null; }
    };
    /** Apply now, or (mode 'lag') after one more read; nothing at all for 'ignored'. */
    const applying = (apply) => {
        if (state.write === 'ignored') return;
        if (state.write === 'lag' || state.write === 'slowlag') { state.pendingApply = apply; state.lagReads = state.write === 'slowlag' ? 9 : 1; return; }
        apply();
    };
    const finish = (answer) => {
        if (state.write === 'lost') throw lostConnection();
        if (state.write === 'empty') return raw({ sent: true, status: 200, text: '', contentType: 'application/json', headerNames: [] });
        return answer;
    };
    const gate = () => {
        if (state.write === 'wall') return raw({ sent: true, status: 429, text: '{}', headerNames: [] });
        if (state.write === 'refuse') return { status_code: 40001, message: `操作失败 ${state.shop ?? SHOP}` };
        if (state.write === 'login') return { status_code: 40101, message: '登录信息已失效，请重新登录' };
        return null;
    };
    return ({ method, url, body }) => {
        const p = url.pathname;
        const hooked = state.custom?.({ path: p, method, url, body });
        if (hooked !== undefined) return hooked;
        if (p === '/ad/api/v1/account/user/info') return identityAnswer({ shop: state.shop ?? SHOP, aavid: url.searchParams.get('aavid') });
        // --- listings ---
        const listType = Object.keys(PATHS.list).find((k) => PATHS.list[k] === p);
        if (listType) {
            tick();
            const page = Number(url.searchParams.get('page'));
            const size = Number(url.searchParams.get('pageSize'));
            state.listReads.push({ type: listType, page, size, query: Object.fromEntries(url.searchParams) });
            if (state.listBroken) { const broken = state.listBroken(listType, url); if (broken !== undefined) return broken; }
            const rows = state[LISTS[listType]];
            const data = { [LIST_FIELD[listType]]: rows.slice((page - 1) * size, page * size), total: String(rows.length), hasMore: page * size < rows.length };
            if (listType !== 'atlas') data.isHitWhiteList = false;
            return { status_code: 0, message: 'success', data };
        }
        if (p === PATHS.tags) {
            tick();
            const page = Number(url.searchParams.get('page'));
            const size = Number(url.searchParams.get('pageSize'));
            state.tagReads.push({ page, size, query: Object.fromEntries(url.searchParams) });
            if (state.tagBroken) { const broken = state.tagBroken(url); if (broken !== undefined) return broken; }
            return { status_code: 0, message: 'success', data: { tags: state.tags.slice((page - 1) * size, page * size), total: String(state.tags.length) } };
        }
        // --- writes ---
        const updateType = Object.keys(PATHS.update).find((k) => PATHS.update[k] === p);
        if (updateType) {
            state.bodies.push({ kind: 'update', type: updateType, body });
            state.writes.push(p);
            const blocked = gate();
            if (blocked) return blocked;
            const rows = state[LISTS[updateType]];
            applying(() => {
                for (const el of body[UPDATE_KEY[updateType]]) {
                    const row = rows.find((r) => apiIdOf(updateType, r) === (updateType === 'video' ? el.video_id : updateType === 'image' ? el.image_uri : el.material_id));
                    if (!row) continue;
                    if (Object.hasOwn(el, 'file_name')) row[NAME_FIELD[updateType]] = el.file_name;
                    if (Object.hasOwn(el, 'tags')) row.tags = el.tags;
                    if (state.write === 'sideeffect-name') row[NAME_FIELD[updateType]] = `${row[NAME_FIELD[updateType]]}（被动过）`;
                    if (state.write === 'sideeffect-tags') delete row.tags;
                }
            });
            return finish({ status_code: 0, message: 'success', data: {} });
        }
        if (p === PATHS.tagCreate) {
            state.bodies.push({ kind: 'tagCreate', body });
            state.writes.push(p);
            const blocked = gate();
            if (blocked) return blocked;
            const existed = state.tags.some((r) => r.tagName === body.tagName);
            if (!existed) applying(() => { state.tags.push(tagRow(state.tags.length + 10, { tagName: body.tagName })); });
            return finish({ status_code: 0, message: 'success', data: { existed } });
        }
        if (p === PATHS.tagDelete) {
            state.bodies.push({ kind: 'tagDelete', body });
            state.writes.push(p);
            const blocked = gate();
            if (blocked) return blocked;
            const failing = state.write === 'partial' ? [body.tagIDs[0]] : [];
            applying(() => { state.tags = state.tags.filter((r) => !body.tagIDs.includes(r.tagId) || failing.includes(r.tagId)); });
            // the page calls a delete a success when data is empty: a failure answers something in it (its shape is unknown; this is only "something")
            return finish({ status_code: 0, message: 'success', data: state.write === 'partial' || state.write === 'unnamed' ? { failedTagIDs: failing.length ? failing : body.tagIDs } : {} });
        }
        const unbindType = Object.keys(PATHS.unbind).find((k) => PATHS.unbind[k] === p);
        if (unbindType) {
            state.bodies.push({ kind: 'unbind', type: unbindType, query: Object.fromEntries(url.searchParams), body });
            state.writes.push(p);
            const blocked = gate();
            if (blocked) return blocked;
            const ids = url.searchParams.get(unbindType === 'video' ? 'video_id_list' : 'image_id_list').split(',');
            const failing = state.write === 'partial' ? [ids[0]] : [];
            const rows = state[LISTS[unbindType]];
            applying(() => { state[LISTS[unbindType]] = rows.filter((r) => !ids.includes(apiIdOf(unbindType, r)) || failing.includes(apiIdOf(unbindType, r))); });
            const ok = ids.filter((id) => !failing.includes(id));
            if (state.write === 'unnamed') return finish({ status_code: 0, message: 'success', data: unbindType === 'video' ? { failList: [{ reason: 'x' }], successList: [] } : { failUris: [], successUris: {} } });
            // An image answer as the platform really gives it (the wire, 2026-10-01): successUris is keyed by the ADVERTISER id (the owner) and holds the LIST of the uris it unbound (failUris is {} when nothing failed;
            // a failure has never been seen, the same shape is assumed for it). A video answer as the platform really gave it (2026-10-14): failList an empty list and successList a LIST OF ONE OBJECT with one key
            // holding a list of one element — only the kinds were recorded, so what the key and the element were is ASSUMED here to be what the image answer has (the advertiser id and the ids unbound).
            const owner = url.searchParams.get('aavid');
            return finish({
                status_code: 0, message: 'success',
                data: unbindType === 'video'
                    ? { failList: failing, successList: ok.length ? [{ [owner]: ok }] : [] }
                    : { failUris: failing.length ? { [owner]: failing } : {}, successUris: ok.length ? { [owner]: ok } : {} },
            });
        }
        if (p === PATHS.atlasDelete) {
            state.bodies.push({ kind: 'atlasDelete', body });
            state.writes.push(p);
            const blocked = gate();
            if (blocked) return blocked;
            const failing = state.write === 'partial' ? [body.materialIds[0]] : [];
            applying(() => { state.atlases = state.atlases.filter((r) => !body.materialIds.includes(r.materialId) || failing.includes(r.materialId)); });
            if (state.write === 'unnamed') return finish({ status_code: 0, message: 'success', data: { updateResults: body.materialIds.map((id) => ({ statusCode: 0 })) } });
            return finish({ status_code: 0, message: 'success', data: { updateResults: body.materialIds.map((id) => ({ materialId: id, statusCode: failing.includes(id) ? 4001 : 0 })) } });
        }
        return { status_code: 999, message: `unexpected ${p}` };
    };
}

/**
 * One run of `module` as `name` against `state`, every run asserting its cleanup: as many transports closed as made, and `expectMade` made (a usage error makes none).
 * `assert` is the test's own node:assert; `now` and `onSleep` go to runCommand (a fake clock for the run).
 */
export async function goWith(assert, module, name, argv, state, { env = {}, context, expectMade = 1, now, onSleep } = {}) {
    const factory = pageFactory(materialPlatform(state), context === undefined ? {} : { context });
    const r = await runCommand(argv, module, name, factory, { env, now, onSleep });
    assert.equal(factory.closed, factory.made, `every transport that was made was closed (${argv.join(' ')})`);
    assert.equal(factory.made, expectMade, `transports made (${argv.join(' ')})`);
    return { ...r, factory, seen: seenOf(factory), state };
}

/** The write requests the platform saw (everything that is not a listing, the tag list or the identity read), as sent: { method, path, query, headers, body }. */
export const writesOf = (r) => r.factory.sent.filter((s) => ![...Object.values(PATHS.list), PATHS.tags, '/ad/api/v1/account/user/info'].includes(s.path));

/**
 * The request layer's signature on a write, checked on the request AS SENT: the headers in the page's order (a POST: Content-Type, qc-date, qc-key, qc-auth; a GET: the
 * three qc-* only), their formats, and that qc-auth is the md5 of exactly what was sent — a POST's body text, a GET's query object as JSON in URL order with every double
 * quote removed — with the path, the method, the date and the key (the formula of the page's validatorFeMiddleware, written out again here on purpose).
 */
export function assertSigned(assert, sent) {
    const post = sent.method === 'POST';
    assert.deepEqual(sent.headers.map(([k]) => k), post ? ['Content-Type', 'qc-date', 'qc-key', 'qc-auth'] : ['qc-date', 'qc-key', 'qc-auth']);
    const h = Object.fromEntries(sent.headers);
    if (post) assert.equal(h['Content-Type'], 'application/json');
    assert.match(h['qc-date'], /^\d{13}$/);
    assert.match(h['qc-key'], /^[0-9a-z]{8}$/);
    assert.match(h['qc-auth'], /^[0-9a-f]{32}$/);
    assert.ok(Math.abs(Number(h['qc-date']) - Date.now()) < 120000, 'qc-date is the moment of the request');
    const u = new URL(sent.url);
    const data = post ? sent.body : JSON.stringify(Object.fromEntries(u.searchParams)).replace(/"/g, '');
    const text = [h['qc-key'], [data, sent.method, u.pathname, h['qc-date']].join('M#N'), h['qc-key']].join('X&Y').toUpperCase();
    assert.equal(crypto.createHash('md5').update(text).digest('hex'), h['qc-auth'], 'qc-auth covers the text that was sent');
}
