// Shared by the end-to-end tests of the 千川 素材 video / audio upload (not a test file: no ".test." in the name). A fake 千川 API (the token, set-public, play-info, the video and audio
// libraries, the two binds) next to the fake VOD and store of test/media-fakes.mjs, behind the REAL page transport: its debugging connection is a stub that answers a `pageRequest`
// expression from the 千川 handler and a `mediaRequest` expression from the VOD fake, so everything the transport does — its validation, counting, ledger, outcomeUnknown — is the real
// code's. It answers only in shapes the saved page code reads (media-spec-A/B), made up, never seen; every id, name and number is made up.
import assert from 'node:assert/strict';
import { main } from '../src/cli.mjs';
import { QIANCHUAN_CSRF_PROBE, QIANCHUAN_TOOLS_SDK_PROBE } from '../src/qianchuan-account.mjs';
import { PageTransport, mediaRequest, pageRequest } from '../src/transport.mjs';
import { AAVID, GFVERSION, OTHER_SHOP, SHOP, identityAnswer, lostConnection, raw } from './qianchuan-write-helpers.mjs';
import { watch } from './qianchuan-watch-helpers.mjs';
import { FAKE, fakeVodStore } from './media-fakes.mjs';

export { AAVID, FAKE, GFVERSION, OTHER_SHOP, SHOP, identityAnswer, lostConnection, raw };

export const CSRF = 'FAKE-CSRF-COOKIE-VALUE';

export const PATHS = Object.freeze({
    token: '/ad/api/creation/material/auth-key',
    setPublic: '/ad/api/creation/v1/material/set-video-status-to-public',
    playInfo: '/ad/api/creation/v1/material/get-video-play-info',
    coverInfo: '/ad/api/creation/v1/material/MGetPlayInfosV2',
    bindVideo: '/ad/api/creation/material/bind-video-to-owner',
    videoList: '/ad/api/creation/material/video-list',
    bindAudio: '/ad/api/creation/v1/library/bind-audio-to-owner',
    audioList: '/ad/api/creation/v1/library/get-my-audio-list',
});

const pad = (n, width) => String(n).padStart(width, '0');
export const videoRow = (n, over = {}) => ({
    materialId: String(1000000000000000300n + BigInt(n)), itemId: `v0d00fg1000000test${pad(n, 4)}`, title: `测试视频${n}.mp4`, duration: 12.5, width: 1920, height: 1080, imageMode: 5, source: 45,
    auditStatus: 1, materialDeliveryStatus: 0, aigc: false, createTime: `2026-09-19T09:${pad(n % 60, 2)}:00+08:00`, ...over,
});
export const audioRow = (n, over = {}) => ({ audioId: `v0d00fg1000000audio${pad(n, 4)}`, fileName: `测试音频${n}.mp3`, source: 45, duration: '30.00', ...over });

/**
 * A fresh state. The modes decide what each endpoint does (a mode that does not apply to an endpoint is ignored):
 *   creds        the credentials the token answer carries: { AccessKeyId, SecretAccessKey, SessionToken } (default: the FAKE ones), or a function of the number of the call
 *   tokenOn      { N: mode }: the mode of the N-th token request (the others use `token`)
 *   token        'ok' | 'refuse' | 'login' | 'wall' | 'lost' | 'empty' | 'noresult' (data without result) | 'missing-token' (result without SessionToken) | 'extra-keys' (more keys in result)
 *   setPublic    'ok' | 'refuse' | 'lost' | 'login' | 'wall' | 'empty'
 *   playInfo     'ready' | 'late2' (the second read is the first with a url) | 'late3' | 'lateN' (the N-th read is) | 'never' | 'nocover' (video url, no cover url) | 'error1' (the first read answers status_code 50001) | 'login' | 'wall'
 *   cover        'ok' | 'none' | 'uri-only' (PosterUrl empty, PosterUri there) — what MGetPlayInfosV2 answers
 *   bindVideo / bindAudio  'ok' | 'refuse' | 'lag' (the library shows it from the second list read) | 'slowlag' (from the tenth) | 'lost' | 'lostlag' | 'ignored' | 'empty' | 'login' | 'wall'
 *                | 'badmessage' (video: status_code 0, message "fail") | 'othermessage' (audio: status_code 0, a message that is not "success") | 'rename' | 'dup' (two rows with the id)
 *   listBroken(kind, url)  may answer a listing itself (undefined: fall through)
 */
export function freshMedia(over = {}) {
    return {
        shop: undefined, creds: null, token: 'ok', setPublic: 'ok', playInfo: 'ready', cover: 'ok', bindVideo: 'ok', bindAudio: 'ok',
        videos: [videoRow(3), videoRow(2), videoRow(1)], audios: [audioRow(2), audioRow(1)],
        tokenCalls: 0, publics: [], playInfoReads: [], coverReads: [], binds: [], audioBinds: [], videoReads: [], audioReads: [], uniq: 0, lag: null, listBroken: null, custom: null, timeline: [], ...over,
    };
}

export function mediaPlatform(state) {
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
    const ok = (data = {}, message = 'success') => ({ status_code: 0, message, data });
    return ({ method, url, body }) => {
        const p = url.pathname;
        const hooked = state.custom?.({ path: p, method, url, body });
        if (hooked !== undefined) return hooked;
        state.timeline.push(`qc ${method} ${p.split('/').pop()}`);
        if (p === '/ad/api/v1/account/user/info') return identityAnswer({ shop: state.shop ?? SHOP, aavid: url.searchParams.get('aavid') });
        if (p === PATHS.token) {
            state.tokenCalls += 1;
            const mode = state.tokenOn?.[state.tokenCalls] ?? state.token;
            const blocked = gate(mode);
            if (blocked) return blocked;
            if (mode === 'lost') throw lostConnection();
            if (mode === 'empty') return raw({ sent: true, status: 200, text: '', contentType: 'application/json', headerNames: [] });
            if (mode === 'noresult') return ok({});
            const given = typeof state.creds === 'function' ? state.creds(state.tokenCalls) : state.creds;
            const result = { ...(given ?? { AccessKeyId: FAKE.AK, SecretAccessKey: FAKE.SK, SessionToken: FAKE.TOKEN }), CurrentTime: '2026-10-13T07:15:30+08:00' };
            if (mode === 'missing-token') delete result.SessionToken;
            if (mode === 'extra-keys') Object.assign(result, { ExpiredTime: '2026-10-13T08:15:30+08:00', Extra: 'x' });
            return ok({ result });
        }
        if (p === PATHS.setPublic) {
            state.publics.push(body);
            const blocked = gate(state.setPublic);
            if (blocked) return blocked;
            return finish(state.setPublic, ok());
        }
        if (p === PATHS.playInfo) {
            const query = Object.fromEntries(url.searchParams);
            state.playInfoReads.push(query);
            const n = state.playInfoReads.length;
            const blocked = gate(state.playInfo);
            if (blocked) return blocked;
            if (state.playInfo === 'error1' && n === 1) return { status_code: 50001, message: '服务异常' };
            const late = /^late(\d+)$/.exec(state.playInfo);
            const ready = state.playInfo === 'ready' || state.playInfo === 'nocover' || state.playInfo === 'error1' || (late !== null && n >= Number(late[1]));
            if (!ready) return ok({ video: { videoUrl: { urlList: [] }, imageUrl: { urlList: [] } } });
            const video = { videoUrl: { urlList: ['https://example.invalid/play.mp4'] }, imageMode: 5, width: 1920, height: 1080, duration: 12.5 };
            if (state.playInfo !== 'nocover') video.imageUrl = { urlList: ['https://example.invalid/cover.jpg'], uri: 'tos-cn-i-test/cover' };
            return ok({ video });
        }
        if (p === PATHS.coverInfo) {
            state.coverReads.push(Object.fromEntries(url.searchParams));
            if (state.cover === 'none') return ok({ VideoInfos: {} });
            if (state.cover === 'uri-only') return ok({ VideoInfos: { [url.searchParams.get('vid')]: { PosterUrl: '', PosterUri: 'tos-cn-i-test/poster' } } });
            return ok({ VideoInfos: { [url.searchParams.get('vid')]: { PosterUrl: 'https://example.invalid/poster.jpg', PosterUri: 'tos-cn-i-test/poster' } } });
        }
        if (p === PATHS.videoList) {
            tick();
            const page = Number(url.searchParams.get('page'));
            const size = Number(url.searchParams.get('pageSize'));
            state.videoReads.push({ page, size });
            if (state.listBroken) { const broken = state.listBroken('video', url); if (broken !== undefined) return broken; }
            const rows = state.videos.slice((page - 1) * size, page * size);
            return ok({ personalVideos: rows, total: String(state.videos.length), hasMore: page * size < state.videos.length, isHitWhiteList: false });
        }
        if (p === PATHS.bindVideo) {
            state.binds.push(body);
            const blocked = gate(state.bindVideo);
            if (blocked) return blocked;
            const make = () => {
                for (const v of body.vids) {
                    state.uniq += 1;
                    const row = videoRow(500 + state.uniq, { itemId: v.video_id, title: state.bindVideo === 'rename' ? `${v.file_name}-改` : v.file_name });
                    state.videos.unshift(row);
                    if (state.bindVideo === 'dup') state.videos.unshift({ ...row, materialId: String(BigInt(row.materialId) + 7000n) });
                }
            };
            if (['lag', 'slowlag', 'lostlag'].includes(state.bindVideo)) state.lag = { after: state.bindVideo === 'slowlag' ? 9 : 1, apply: make };
            else if (state.bindVideo !== 'ignored') make();
            const map = Object.fromEntries(body.vids.map((v) => [v.video_id, String(1000000000000000900n + BigInt(state.uniq))]));
            return finish(state.bindVideo, { status_code: 0, message: state.bindVideo === 'badmessage' ? 'fail' : 'success', data: { vidToMidMap: map } });
        }
        if (p === PATHS.audioList) {
            tick();
            const q = Object.fromEntries(url.searchParams);
            state.audioReads.push(q);
            if (state.listBroken) { const broken = state.listBroken('audio', url); if (broken !== undefined) return broken; }
            const page = Number(q.page);
            const limit = Number(q.limit);
            let rows = state.audios;
            if (q.file_name) rows = rows.filter((r) => r.fileName.includes(q.file_name));
            if (q.source) rows = rows.filter((r) => String(r.source) === q.source);
            return ok({ data: rows.slice((page - 1) * limit, page * limit), pageInfo: { hasMore: page * limit < rows.length } });
        }
        if (p === PATHS.bindAudio) {
            state.audioBinds.push(body);
            const blocked = gate(state.bindAudio);
            if (blocked) return blocked;
            const make = () => {
                for (const b of body.audio_info.bind_infos) {
                    state.uniq += 1;
                    const row = audioRow(500 + state.uniq, { audioId: b.audio_id, fileName: state.bindAudio === 'rename' ? `${b.file_name}-改` : b.file_name });
                    state.audios.unshift(row);
                    if (state.bindAudio === 'dup') state.audios.unshift({ ...row });
                }
            };
            if (['lag', 'slowlag', 'lostlag'].includes(state.bindAudio)) state.lag = { after: state.bindAudio === 'slowlag' ? 9 : 1, apply: make };
            else if (state.bindAudio !== 'ignored') make();
            // the audio bind's answer was never seen: the page reads status_code and nothing else, so the fake answers with a message and an empty data (a guess)
            return finish(state.bindAudio, ok({}, state.bindAudio === 'othermessage' ? '完成' : 'success'));
        }
        return { status_code: 999, message: `unexpected ${p}` };
    };
}

// ---------------------------------------------------------------------------------------------------------------------------------
// The transports

const PAGE_PREFIX = `(${pageRequest.toString()})(`;
const MEDIA_PREFIX = `(${mediaRequest.toString()})(`;

/** The media request a `mediaRequest` payload stands for, as the fake VOD takes it. */
const mediaOf = (payload) => ({
    method: payload.method, url: payload.url, headers: payload.headers,
    body: payload.base64 !== null ? { kind: 'bytes', bytes: Buffer.from(payload.base64, 'base64') } : payload.emptyForm ? { kind: 'empty-form' } : payload.text !== null ? { kind: 'text', text: payload.text } : { kind: 'none' },
});

/**
 * The transports of one run: the REAL page transport with a stub for its debugging connection. `binary: false` is a transport that cannot send raw bytes (supportsBinary false), `frameNative` what the page function says of the frame's XHR (true, false or null: not said), `csrf: null`
 * a tab with no csrftoken cookie, `context` what the 千川 tab URL and page global say. `sent` holds the 千川 requests, `media` the media payloads (without the bytes), `timeline` every request in order.
 */
export function mediaFactory(handler, vod, { context = { aavid: AAVID, gfversion: GFVERSION }, csrf = CSRF, toolsSdk = true, binary = true, onMedia = null, onQc = null, frameNative = null, timeline = [], ledger = null } = {}) {
    const state = { made: 0, closed: 0, transports: [], ledger: [], sent: [], media: [], timeline, evaluations: [] };
    const make = (site) => {
        state.made += 1;
        const t = new PageTransport({ site, endpoint: 'http://127.0.0.1:9', openIfMissing: false, ledger: ledger ?? ((l) => state.ledger.push(l)), note() {} });
        if (!binary) Object.defineProperty(t, 'supportsBinary', { get: () => false });
        t.conn = {
            closed: false,
            on: () => () => {},
            close() {},
            async send(method, params) {
                if (method !== 'Runtime.evaluate') return {};
                const expression = String(params.expression);
                state.evaluations.push(expression.length);
                if (expression === QIANCHUAN_CSRF_PROBE) return { result: { value: csrf } };
                if (expression === QIANCHUAN_TOOLS_SDK_PROBE) return { result: { value: toolsSdk } };
                if (expression.startsWith(MEDIA_PREFIX)) {
                    const payload = JSON.parse(expression.slice(MEDIA_PREFIX.length, -1));
                    const { base64, ...shown } = payload;
                    state.media.push({ ...shown, bytes: base64 === null ? null : Buffer.from(base64, 'base64').length });
                    const request = mediaOf(payload);
                    state.timeline.push(`vod ${request.method} ${new URL(request.url).searchParams.get('Action') ?? new URL(request.url).searchParams.get('phase') ?? 'upload'}`);
                    if (onMedia) { const early = await onMedia(request); if (early !== undefined) return { result: { value: early } }; }
                    return { result: { value: { iframeXhrNative: frameNative, ...vod.handle(request) } } };
                }
                if (!expression.startsWith(PAGE_PREFIX)) return { result: { value: context } };
                const payload = JSON.parse(expression.slice(PAGE_PREFIX.length, -1));
                const url = new URL(payload.url);
                state.sent.push({ method: payload.method, url: payload.url, path: url.pathname, query: Object.fromEntries(url.searchParams), headers: payload.headers, body: payload.body, timeoutMs: payload.timeoutMs });
                if (onQc) await onQc({ method: payload.method, url, path: url.pathname });
                const out = await handler({ method: payload.method, url, body: payload.body === null || payload.body === undefined ? null : JSON.parse(payload.body), headers: Object.fromEntries(payload.headers) });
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
export async function runMedia(argv, module, name, factory, { env = {}, onSleep = null, now = null } = {}) {
    const out = [];
    const err = [];
    const w = watch(factory);
    const waits = [];
    const code = await main(['qianchuan', name, ...argv], {
        stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) }, env, sleep: async (ms) => { waits.push(ms); if (onSleep) await onSleep(ms, waits.length); }, ...(now === null ? {} : { now }),
        makeTransport: factory.make, commands: { qianchuan: { [name]: w.wrap(module) } },
    });
    return { code, out: out.join(''), err: err.join(''), json: () => JSON.parse(out.join('')), unclosed: w.unclosed(), waits };
}

/**
 * One run of `module` as `name` against `state` (the 千川 side) and `vodOptions` (the VOD side); every run asserts its cleanup: as many transports closed as made, and `expectMade` made.
 * Returns the run and the platform's records: `qc` (the 千川 requests as `METHOD path`), `vod` (the stages the VOD fake saw), `violations`.
 */
export async function goMedia(module, name, argv, state, vodOptions = {}, { expectMade = 1, env = {}, onSleep = null, now = null, ...factoryOptions } = {}) {
    const vod = fakeVodStore({ user: AAVID, ...vodOptions });
    const factory = mediaFactory(mediaPlatform(state), vod, { timeline: state.timeline, ...factoryOptions });
    const r = await runMedia(argv, module, name, factory, { env, onSleep, now });
    assert.equal(r.unclosed, 0, `the command closed every transport it made (${argv.join(' ')})`);
    assert.equal(factory.closed, factory.made, `every transport that was made was closed (${argv.join(' ')})`);
    assert.equal(factory.made, expectMade, `transports made (${argv.join(' ')})`);
    return {
        ...r, factory, vod, state, violations: vod.violations, qc: factory.sent.map((s) => `${s.method} ${s.path}`),
        stages: vod.state.requests.map((q) => q.stage + (q.partNumber ? `:${q.partNumber}` : '')), timeline: factory.timeline,
    };
}
