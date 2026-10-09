// Shared by the 千川 素材 upload tests (not a test file: no ".test." in the name). A fake 图片库 / 图文库 behind the page transport, and a transport that CAN send a file
// body (the page transport of the repository cannot yet: shared change SC-1 — see asset-common.mjs). It answers only in shapes the front-end code of the tools app reads
// (upload-image-by-mode: originRatio / originWidth / originHeight / images[…]; bind-image-to-owner: message "success"; bind-carousel-to-owners: data.carousel.materialId)
// or a capture shows (the image list). Every id, name, number and file here is made up.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { main } from '../src/cli.mjs';
import { QIANCHUAN_CSRF_PROBE, QIANCHUAN_TOOLS_SDK_PROBE } from '../src/qianchuan-account.mjs';
import { PageTransport, pageRequest } from '../src/transport.mjs';
import { IMAGE_MODES, imageInfo } from '../src/commands/qianchuan/asset-common.mjs';
import { AAVID, GFVERSION, OTHER_SHOP, SHOP, identityAnswer, lostConnection, raw } from './qianchuan-write-helpers.mjs';
import { watch } from './qianchuan-watch-helpers.mjs';

export { AAVID, GFVERSION, OTHER_SHOP, SHOP, identityAnswer, lostConnection, raw };

export const CSRF = 'FAKE-CSRF-COOKIE-VALUE';
export const SIGNED_URL_SECRET = 'x-signature=SECRET-SIGNATURE-VALUE';

export const PATHS = Object.freeze({
    imageList: '/ad/api/creation/material/image-list',
    atlasList: '/ad/api/creation/v1/material/personal-carousels-list',
    upload: '/ad/api/creation/v1/material/upload-image-by-mode',
    bind: '/ad/api/creation/material/bind-image-to-owner',
    carousel: '/ad/api/creation/v1/material/bind-carousel-to-owners',
});

// ---------------------------------------------------------------------------------------------------------------------------------
// Files (header-only images: the tool reads only the header)

const crc = (buf) => { const b = Buffer.alloc(4); b.writeUInt32BE(zlib.crc32(buf) >>> 0); return b; };
const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const body = Buffer.concat([Buffer.from(type, 'latin1'), data]); return Buffer.concat([len, body, crc(body)]); };

/** A PNG with the given size in its header (and no pixel data: nothing here decodes it). `pad` extra bytes are appended after IEND. */
export function pngBytes(width, height, pad = 0) {
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 2;
    return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IEND', Buffer.alloc(0)), Buffer.alloc(pad, 7)]);
}

/** A JPEG with the given size in its start-of-frame header (after a JFIF segment); `pad` extra bytes before the end marker. */
export function jpegBytes(width, height, pad = 0) {
    const jfif = Buffer.from([0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00]);
    const sof = Buffer.alloc(19);
    sof.set([0xff, 0xc0, 0x00, 0x11, 0x08], 0);
    sof.writeUInt16BE(height, 5); sof.writeUInt16BE(width, 7);
    sof.set([0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01], 9);
    return Buffer.concat([Buffer.from([0xff, 0xd8]), jfif, sof, Buffer.alloc(pad, 9), Buffer.from([0xff, 0xd9])]);
}

/** A temp directory for one test file's images; the caller removes it in an `after` hook. */
export function tempRoot(prefix = 'dy-asset-') {
    return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}
export function writeFile(root, name, content) {
    const file = path.join(root, name);
    fs.writeFileSync(file, content);
    return file;
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Rows

const pad = (n, width) => String(n).padStart(width, '0');
/** An image row as the capture shows one (each field its own value); the api id is imageUris[0]. */
export const image = (n, over = {}) => ({
    imageId: String(1000000000000000200n + BigInt(n)), materialid: String(1000000000000000200n + BigInt(n)), fileName: `测试图${n}.png`, imageUris: [`tos-cn-i-test/img${n}`],
    imageUrls: [`https://example.invalid/img${n}.png`], imageMode: 155, width: 800 + n, height: 900 + n, ratio: 1, size: String(200000 + n), source: 45,
    createTime: `2026-09-19T09:${pad(n % 60, 2)}:00+08:00`, auditStatus: 0, materialDeliveryStatus: 0, aigc: false, ...over,
});
/** An atlas row (never captured: what the page's code reads): materialId, fileName, images[{ webUrl, webUri }], aigc, createTime. */
export const atlas = (n, over = {}) => ({
    materialId: String(1000000000000000400n + BigInt(n)), fileName: `测试图文${n}`, images: [{ webUrl: `https://example.invalid/atlas${n}.png`, webUri: `tos-cn-i-test/atlas${n}`, width: 600 + n, height: 800 + n }, { webUrl: `https://example.invalid/atlas${n}b.png`, webUri: `tos-cn-i-test/atlas${n}b`, width: 600 + n, height: 800 + n }],
    aigc: false, createTime: 1758000000 + n, legoMaterialId: String(1000000000000000500n + BigInt(n)), itemId: `lego${n}`, ...over,
});

// ---------------------------------------------------------------------------------------------------------------------------------
// The upload answer

const sha8 = (buf) => crypto.createHash('sha256').update(buf).digest('hex').slice(0, 8);

/** The data of an upload-image-by-mode answer for a file: five variants, one per image mode, each with its OWN uri, size and signed url. */
export function uploadData(bytes, { unique = 0 } = {}) {
    const info = imageInfo(bytes);
    const tag = `${sha8(bytes)}${unique ? `-u${unique}` : ''}`;
    return {
        originRatio: Math.round((info.width / info.height) * 100) / 100, originWidth: info.width, originHeight: info.height,
        images: IMAGE_MODES.map((m, i) => ({
            imageWebUri: `tos-cn-i-test/${tag}-m${m.value}`, imageWebUrl: `https://example.invalid/${tag}-m${m.value}.png`, size: String(bytes.length + i), usedImageMode: m.value,
            width: 1000 + i, height: 2000 + i, signUrl: { mainUrl: `https://example.invalid/sig/${tag}-m${m.value}?${SIGNED_URL_SECRET}` },
        })),
    };
}

/** The answers that break what the page reads: each mutates the data of a good answer. */
export const UPLOAD_BREAKS = Object.freeze({
    noMode: (d) => { d.originRatio = 1.3; },
    ratioText: (d) => { d.originRatio = String(d.originRatio); },
    noimages: (d) => { delete d.images; },
    emptyImages: (d) => { d.images = []; },
    nodims: (d) => { delete d.originWidth; },
    zeroHeight: (d) => { d.originHeight = 0; },
    noRatio: (d) => { delete d.originRatio; },
    bigFirst: (d) => { d.images[0].size = String(11 * 1024 * 1024); },
    novariant: (d) => { d.images = d.images.filter((x) => x.usedImageMode === 999); d.images.push({ usedImageMode: 999, size: '1' }); },
    nouri: (d) => { for (const x of d.images) delete x.imageWebUri; },
    nosign: (d) => { for (const x of d.images) delete x.signUrl; },
    imageNotObject: (d) => { d.images.push('x'); },
});

// ---------------------------------------------------------------------------------------------------------------------------------
// The platform

/**
 * A fresh state. `upload`, `bind` and `carousel` decide what each write endpoint does:
 *   'ok' applies it and answers success       'refuse' answers a business refusal (applies nothing)   'login' the platform's login words   'wall' HTTP 429
 *   'lost' applies it, then the connection drops     'empty' applies it, answers an empty 200     'ignored' answers success and applies nothing
 *   'lag' (bind, carousel) answers success; the listing shows it from the second read after      'badmessage' (bind) applies it and answers status_code 0 with message "fail"
 *   'slowlag' (bind, carousel) the same, but the listing shows it only from the tenth read after: longer than the read-back waits for     'lostlag' (bind) 'lost' and 'lag' together
 *   'dup' (bind) applies it twice     'rename' (bind) applies it under another name      'resize' (bind) applies it with another width     'nocarousel' (carousel) answers success without data.carousel
 *   'refuse-perm' (upload) answers status_code 40002     'reorder' / 'fewer' (carousel) the atlas row shows its images in the reverse order / without the first
 * `uploadBreak` names an UPLOAD_BREAKS entry that damages a good upload answer. `dedupe`: the same file always gets the same uris.
 * `listBroken(kind, url)` may answer a listing itself (return undefined to fall through).
 */
export function freshAssets(over = {}) {
    return {
        shop: undefined, images: [image(3), image(2), image(1)], atlases: [atlas(2), atlas(1)], upload: 'ok', bind: 'ok', carousel: 'ok', uploadBreak: null, dedupe: false,
        uploads: [], binds: [], carousels: [], listReads: [], atlasReads: [], uniq: 0, known: new Map(), lag: null, listBroken: null, custom: null, ...over,
    };
}

export function assetPlatform(state) {
    let counter = 0;
    const tick = () => {
        if (!state.lag) return;
        if (state.lag.after > 0) state.lag.after -= 1;
        else { state.lag.apply(); state.lag = null; }
    };
    const gate = (mode) => {
        if (mode === 'wall') return raw({ sent: true, status: 429, text: '{}', headerNames: [] });
        if (mode === 'login') return { status_code: 40101, message: '登录信息已失效，请重新登录' };
        if (mode === 'refuse') return { status_code: 40001, message: `操作失败 ${state.shop ?? SHOP}` };
        return null;
    };
    const finish = (mode, answer) => {
        if (mode === 'lost' || mode === 'lostlag') throw lostConnection();
        if (mode === 'empty') return raw({ sent: true, status: 200, text: '', contentType: 'application/json', headerNames: [] });
        return answer;
    };
    const newImageRow = (vid, extra) => {
        counter += 1;
        const known = state.known.get(vid.web_uri) ?? { width: 800, height: 800, imageMode: 155 };
        return image(500 + state.images.length + counter, {
            fileName: vid.file_name, imageUris: [vid.web_uri], imageUrls: [`https://example.invalid/${counter}.png`], width: known.width, height: known.height, imageMode: known.imageMode, ...extra,
        });
    };
    return ({ method, url, body, multipart }) => {
        const p = url.pathname;
        const hooked = state.custom?.({ path: p, method, url, body, multipart });
        if (hooked !== undefined) return hooked;
        if (p === '/ad/api/v1/account/user/info') return identityAnswer({ shop: state.shop ?? SHOP, aavid: url.searchParams.get('aavid') });
        if (p === PATHS.imageList || p === PATHS.atlasList) {
            tick();
            const atlasList = p === PATHS.atlasList;
            const page = Number(url.searchParams.get('page'));
            const size = Number(url.searchParams.get('pageSize'));
            (atlasList ? state.atlasReads : state.listReads).push({ page, size, query: Object.fromEntries(url.searchParams) });
            if (state.listBroken) { const broken = state.listBroken(atlasList ? 'atlas' : 'image', url); if (broken !== undefined) return broken; }
            const rows = atlasList ? state.atlases : state.images;
            const data = { [atlasList ? 'personalCarousels' : 'personalPictures']: rows.slice((page - 1) * size, page * size), total: String(rows.length), hasMore: page * size < rows.length };
            if (!atlasList) data.isHitWhiteList = false;
            return { status_code: 0, message: 'success', data };
        }
        if (p === PATHS.upload) {
            state.uploads.push(multipart);
            const blocked = gate(state.upload);
            if (blocked) return blocked;
            if (state.upload === 'refuse-perm') return { status_code: 40002, message: '当前无上传权限' };
            const filePart = multipart.parts.find((x) => x.file);
            const bytes = Buffer.from(filePart.file.base64, 'base64');
            state.uniq += 1;
            const data = uploadData(bytes, { unique: state.dedupe ? 0 : state.uniq });
            for (const v of data.images) state.known.set(v.imageWebUri, { width: v.width, height: v.height, imageMode: v.usedImageMode });
            if (state.uploadBreak === 'nodata') return finish(state.upload, { status_code: 0, message: 'success' });
            if (state.uploadBreak) UPLOAD_BREAKS[state.uploadBreak](data);
            return finish(state.upload, { status_code: 0, message: 'success', data });
        }
        if (p === PATHS.bind) {
            state.binds.push(body);
            const blocked = gate(state.bind);
            if (blocked) return blocked;
            const make = () => {
                for (const vid of body.vids) {
                    const extra = state.bind === 'rename' ? { fileName: `${vid.file_name}-改` } : state.bind === 'resize' ? { width: 1 } : {};
                    state.images.unshift(newImageRow(vid, extra));
                    if (state.bind === 'dup') state.images.unshift(newImageRow(vid, extra));
                }
            };
            if (state.bind === 'lag' || state.bind === 'slowlag' || state.bind === 'lostlag') state.lag = { after: state.bind === 'slowlag' ? 9 : 1, apply: make };
            else if (state.bind !== 'ignored') make();
            return finish(state.bind, { status_code: 0, message: state.bind === 'badmessage' ? 'fail' : 'success', data: {} });
        }
        if (p === PATHS.carousel) {
            state.carousels.push(body);
            const blocked = gate(state.carousel);
            if (blocked) return blocked;
            const id = String(1000000000000000700n + BigInt(state.atlases.length));
            const make = () => {
                state.atlases.unshift(atlas(90 + state.atlases.length, {
                    materialId: id, fileName: state.carousel === 'rename' ? `${body.fileName}-改` : body.fileName,
                    images: (state.carousel === 'fewer' ? body.images.slice(1) : state.carousel === 'reorder' ? [...body.images].reverse() : body.images).map((im) => ({ webUri: im.uri, webUrl: `https://example.invalid/${im.uri}` })),
                }));
            };
            if (state.carousel === 'lag' || state.carousel === 'slowlag') state.lag = { after: state.carousel === 'slowlag' ? 9 : 1, apply: make };
            else if (state.carousel !== 'ignored') make();
            const data = state.carousel === 'nocarousel' ? {} : { carousel: { materialId: state.carousel === 'otherid' ? '1000000000000000999' : id, audio: null } };
            return finish(state.carousel, { status_code: 0, message: 'success', data });
        }
        return { status_code: 999, message: `unexpected ${p}` };
    };
}

// ---------------------------------------------------------------------------------------------------------------------------------
// The transport that can send a file

const REQUEST_PREFIX = `(${pageRequest.toString()})(`;

/** The real page transport, except that it takes a request with `multipart`: it counts it, labels it in its ledger and answers it from the fake platform, as the transport does for a request that left. */
class AssetTransport extends PageTransport {
    constructor(opts, factory) {
        super(opts);
        this.factory = factory;
    }

    get supportsMultipart() {
        return this.factory.multipart;
    }

    async request(req, o = {}) {
        if (!req.multipart) return super.request(req, o);
        const url = new URL(req.url);
        this.factory.sent.push({
            method: req.method, url: req.url, path: url.pathname, query: Object.fromEntries(url.searchParams), headers: req.headers, body: req.body, multipart: req.multipart, timeoutMs: o.timeoutMs,
        });
        let out;
        try {
            out = await this.factory.handler({ method: req.method, url, body: null, headers: Object.fromEntries(req.headers), multipart: req.multipart });
        } catch (err) {
            this.requests += 1;
            this.ledger?.({ transport: 'page', site: this.site.id, method: req.method, url: req.url, status: null, answered: false, purpose: o.purpose ?? 'request' });
            err.outcomeUnknown = true;
            throw err;
        }
        const result = out !== null && typeof out === 'object' && Object.hasOwn(out, '__raw')
            ? { iframeXhrNative: null, ...out.__raw }
            : { sent: true, status: 200, responseURL: req.url, contentType: 'application/json', text: JSON.stringify(out), headerNames: ['content-type'], iframeXhrNative: null };
        if (result.sent !== false) {
            this.requests += 1;
            this.ledger?.({ transport: 'page', site: this.site.id, method: req.method, url: req.url, status: result.status ?? null, answered: Boolean(result.sent && !result.networkError && !result.timedOut && !result.aborted), purpose: o.purpose ?? 'request' });
        }
        return result;
    }
}

/**
 * The transports of one run. `multipart: false` is a transport like the repository's, which cannot send a file. `csrf: null` is a tab with no csrftoken cookie.
 * `context` is what the 千川 tab URL and page global say. Every other request goes through the real transport's own path (its counting, its ledger labels).
 */
export function assetFactory(handler, { context = { aavid: AAVID, gfversion: GFVERSION }, csrf = CSRF, toolsSdk = true, multipart = true, real = false } = {}) {
    const state = { made: 0, closed: 0, transports: [], ledger: [], sent: [], handler, multipart };
    const make = (site) => {
        state.made += 1;
        // real: the repository's own page transport, whatever it can or cannot send (before the shared change SC-1 it cannot send a file; after it, it can)
        const opts = { site, endpoint: 'http://127.0.0.1:9', openIfMissing: false, ledger: (l) => state.ledger.push(l), note() {} };
        const t = real ? new PageTransport(opts) : new AssetTransport(opts, state);
        t.conn = {
            on: () => () => {},
            close() {},
            async send(method, params) {
                if (method !== 'Runtime.evaluate') return {};
                const expression = String(params.expression);
                if (expression === QIANCHUAN_CSRF_PROBE) return { result: { value: csrf } };
                if (expression === QIANCHUAN_TOOLS_SDK_PROBE) return { result: { value: toolsSdk } };
                if (!expression.startsWith(REQUEST_PREFIX)) return { result: { value: context } };
                const payload = JSON.parse(expression.slice(REQUEST_PREFIX.length, -1));
                const url = new URL(payload.url);
                const multipartPart = payload.multipart ?? null;
                state.sent.push({ method: payload.method, url: payload.url, path: url.pathname, query: Object.fromEntries(url.searchParams), headers: payload.headers, body: payload.body, multipart: multipartPart, timeoutMs: payload.timeoutMs });
                const out = await handler({
                    method: payload.method, url, body: payload.body === null || payload.body === undefined ? null : JSON.parse(payload.body), headers: Object.fromEntries(payload.headers), multipart: multipartPart,
                });
                if (out !== null && typeof out === 'object' && Object.hasOwn(out, '__raw')) return { result: { value: { iframeXhrNative: null, ...out.__raw } } };
                return { result: { value: { sent: true, status: 200, responseURL: payload.url, contentType: 'application/json', text: JSON.stringify(out), headerNames: ['content-type'], iframeXhrNative: null } } };
            },
        };
        const close = t.close.bind(t);
        t.close = () => { state.closed += 1; close(); };
        state.transports.push(t);
        return t;
    };
    return Object.assign(state, { make });
}

/** `dy qianchuan <name> …argv` through the real dispatch with `module` standing in for the unregistered command. */
export async function runAsset(argv, module, name, factory, { env = {} } = {}) {
    const out = [];
    const err = [];
    // The dispatcher closes every page connection a command left open, so the command's own cleanup is watched (qianchuan-watch-helpers.mjs): `unclosed` is how many transports it made and did not close itself.
    const w = watch(factory);
    // the waits a command asks for between its reads (ctx.sleep) are recorded, never really waited
    const waits = [];
    const code = await main(['qianchuan', name, ...argv], {
        stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) }, env, sleep: async (ms) => { waits.push(ms); },
        makeTransport: factory.make, commands: { qianchuan: { [name]: w.wrap(module) } },
    });
    return { code, out: out.join(''), err: err.join(''), json: () => JSON.parse(out.join('')), unclosed: w.unclosed(), waits };
}

/**
 * One run of `module` as `name` against `state`; every run asserts its cleanup: as many transports closed as made, and `expectMade` made (a usage error makes none).
 * `options`: `multipart`, `csrf`, `context`, `env`, `expectMade`.
 */
export async function goAsset(module, name, argv, state, { expectMade = 1, env = {}, ...factoryOptions } = {}) {
    const factory = assetFactory(assetPlatform(state), factoryOptions);
    const r = await runAsset(argv, module, name, factory, { env });
    assert.equal(r.unclosed, 0, `the command closed every transport it made (${argv.join(' ')})`);
    assert.equal(factory.closed, factory.made, `every transport that was made was closed (${argv.join(' ')})`);
    assert.equal(factory.made, expectMade, `transports made (${argv.join(' ')})`);
    return { ...r, factory, seen: factory.sent.map((s) => `${s.method} ${s.path}`), state };
}

/** The requests the platform saw that are writes: everything but the image / atlas listings and the identity read. */
export const writesOf = (r) => r.factory.sent.filter((s) => s.method === 'POST');

// ---------------------------------------------------------------------------------------------------------------------------------
// The request layer's signature, written out again on purpose

/** qc-auth as the page computes it: md5 of upper(key X&Y data M#N METHOD M#N path M#N date X&Y key). */
export function qcAuthOf({ key, date, method, path: p, data }) {
    const text = [key, [data, method, p, date].join('M#N'), key].join('X&Y').toUpperCase();
    return crypto.createHash('md5').update(text).digest('hex');
}

/** A file upload as SENT: the headers (App, X-CSRFToken, qc-date, qc-key, qc-auth — and NO Content-Type), their formats, and that qc-auth covers "{}". */
export function assertSignedUpload(sent) {
    assert.deepEqual(sent.headers.map(([k]) => k), ['App', 'X-CSRFToken', 'qc-date', 'qc-key', 'qc-auth']);
    const h = Object.fromEntries(sent.headers);
    assert.equal(h.App, 'ef06410935c24ec387a926f34b3a70f3');
    assert.equal(h['X-CSRFToken'], CSRF);
    assert.match(h['qc-date'], /^\d{13}$/);
    assert.match(h['qc-key'], /^[0-9a-z]{8}$/);
    assert.match(h['qc-auth'], /^[0-9a-f]{32}$/);
    assert.ok(Math.abs(Number(h['qc-date']) - Date.now()) < 120000, 'qc-date is the moment of the request');
    assert.equal(sent.body, null);
    assert.equal(h['qc-auth'], qcAuthOf({ key: h['qc-key'], date: h['qc-date'], method: 'POST', path: new URL(sent.url).pathname, data: '{}' }), 'a FormData signs as "{}"');
}

/** A JSON POST as SENT: Content-Type, X-CSRFToken, qc-date, qc-key, qc-auth, and qc-auth over the body text that was sent. */
export function assertSignedJson(sent, { csrf = true } = {}) {
    assert.deepEqual(sent.headers.map(([k]) => k), csrf ? ['Content-Type', 'X-CSRFToken', 'qc-date', 'qc-key', 'qc-auth'] : ['Content-Type', 'qc-date', 'qc-key', 'qc-auth']);
    const h = Object.fromEntries(sent.headers);
    assert.equal(h['Content-Type'], 'application/json');
    if (csrf) assert.equal(h['X-CSRFToken'], CSRF);
    assert.match(h['qc-date'], /^\d{13}$/);
    assert.match(h['qc-key'], /^[0-9a-z]{8}$/);
    assert.equal(h['qc-auth'], qcAuthOf({ key: h['qc-key'], date: h['qc-date'], method: 'POST', path: new URL(sent.url).pathname, data: sent.body }), 'qc-auth covers the text that was sent');
}
