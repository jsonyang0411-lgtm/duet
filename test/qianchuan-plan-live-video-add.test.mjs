import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as videoAdd from '../src/commands/qianchuan/plan-live-video-add.mjs';
import { ADD_PATH, USAGE_PATH, VIDEOS_PATH, addBody, videoMaterial } from '../src/commands/qianchuan/plan-live-video-add.mjs';
import { DETAIL_PATH, assertSignedPost, detailOf, plan } from './qianchuan-plan-helpers.mjs';
import { AAVID, OTHER_SHOP, SHOP, identityAnswer, lostConnection, pageFactory, raw, runCommand, seenOf } from './qianchuan-write-helpers.mjs';
import { watch } from './qianchuan-watch-helpers.mjs';

// The write `qianchuan plan-live-video-add`: a fake 千川 platform behind the real page transport that answers in the CAPTURED shapes (the picker's two reads and the add, the page's own,
// 2026-12-02: docs/VALIDATION.md section 85), and the request FIDELITY check — the body equals, key for key, the one the picker's 「确定」 sent. Every id, name and address is made up.

const LIVE = '1000000000000000201';
const PRODUCT = '1000000000000000202';
const UID = '3500000000000000001';
const ITEM = '7700000000000000001';
const ITEM_2 = '7700000000000000002';
const WIDE = '7700000000000000003';
const OLD = '7700000000000000099';
const video = (itemId, over = {}) => ({
    itemId, title: `测试视频${itemId.slice(-2)}`, imageUrl: { uri: `tos-cn-i-test/cover${itemId.slice(-2)}`, urlList: [`https://p3-sign.example.invalid/cover${itemId.slice(-2)}~noop.jpeg?x-expires=1&x-signature=a%3D`, 'https://p5.example.invalid/b.jpeg'] },
    itemOption: { useRankedList: false }, createTime: '1795000000', authorUid: UID, duration: 10.5, width: 1080, height: 1920, videoId: `v0200fg10000madeup${itemId.slice(-4)}`,
    videoUrl: { urlList: [`https://v5-default.example.invalid/aaa/video/${itemId.slice(-2)}/?a=4333&mime_type=video_mp4`, 'https://v26.example.invalid/x/'] }, ...over,
});
const fresh = (over = {}) => ({
    plans: { [LIVE]: plan({ name: '测试直播计划', marGoal: 2, smartBidType: 0, budget: '50000000' }), [PRODUCT]: plan({ name: '测试商品计划', marGoal: 1 }) },
    bound: { [LIVE]: UID },
    pages: [[video(ITEM), video(ITEM_2), video(WIDE, { width: 1920, height: 1080 })], [video(OLD)]],
    inUse: new Set([video(ITEM_2).videoId]), write: 'ok', lists: [], usages: [], bodies: [], ...over,
});
const ok = (data = {}) => ({ status_code: 0, message: 'success', data });
function platform(state) {
    return ({ url, body }) => {
        const p = url.pathname;
        if (p === '/ad/api/v1/account/user/info') return identityAnswer({ shop: SHOP, aavid: url.searchParams.get('aavid') });
        if (p === DETAIL_PATH) {
            const id = url.searchParams.get('adid');
            if (!Object.hasOwn(state.plans, id)) return { status_code: 40004, message: '计划不存在' };
            const out = detailOf(id, state.plans[id]);
            out.data.adDetailInfo.adlabScene = state.scenes?.[id] ?? 0;
            if (state.bound[id]) out.data.boundUser = [{ id: state.bound[id], name: '测试号' }];
            return out;
        }
        if (p === VIDEOS_PATH) {
            const q = Object.fromEntries(url.searchParams);
            state.lists.push(q);
            const i = q.cursor === '' ? 0 : Number(q.cursor);
            const page = state.pages[i] ?? [];
            if (state.stuckCursor) return ok({ hasMore: true, cursor: 'STUCK', videoList: structuredClone(state.pages[Math.min(state.lists.length - 1, state.pages.length - 1)]) });
            return ok({ hasMore: i + 1 < state.pages.length, cursor: String(i + 1), videoList: structuredClone(page) });
        }
        if (p === USAGE_PATH) {
            const q = Object.fromEntries(url.searchParams);
            state.usages.push(q);
            if (state.usageSilent) return ok({ inUseMaterialMap: {} });
            // afterWrite: what the usage reads AFTER the write answer, one entry a read — 'silent' (the map lacks the video) or 'old' (the state before the write); then the truth.
            if (state.bodies.length > 0 && state.afterWrite?.length) {
                const say = state.afterWrite.shift();
                return ok({ inUseMaterialMap: say === 'silent' ? {} : Object.fromEntries(q.materialObjectIds.split(',').map((v) => [v, false])) });
            }
            if (state.bodies.length === 0 && state.silentBefore) return ok({ inUseMaterialMap: {} });
            return ok({ inUseMaterialMap: Object.fromEntries(q.materialObjectIds.split(',').map((v) => [v, state.inUse.has(v)])) });
        }
        if (p === ADD_PATH) {
            state.bodies.push(body);
            if (state.write === 'wall') return raw({ sent: true, status: 429, text: '{}', headerNames: [] });
            if (state.write === 'refuse') return { status_code: 40001, message: `素材不可用 ${SHOP}` };
            if (state.write !== 'ignored') for (const m of body.proceduralCreative.videoMaterial) state.inUse.add(m.videoId);
            if (state.write === 'lost') throw lostConnection();
            return ok({});
        }
        return { status_code: 999, message: `unexpected ${p}` };
    };
}
async function go(argv, state, { expectMade = 1 } = {}) {
    const factory = pageFactory(platform(state));
    const w = watch(factory);
    const r = await runCommand(argv, w.wrap(videoAdd), 'plan-live-video-add', factory, {});
    assert.equal(w.unclosed(), 0, `the command closed every transport it made (${argv.join(' ')})`);
    assert.equal(factory.made, expectMade, `transports made (${argv.join(' ')})`);
    return { ...r, factory, seen: seenOf(factory), state };
}
const item = (r, id = ITEM) => r.json().items.find((it) => it.targetId === id);
const writes = (r) => r.factory.sent.filter((s) => s.path === ADD_PATH);
const ARGS = ['--id', LIVE, '--item', ITEM];
const EXEC = ['--execute', '--expect-shop-id', SHOP, '--expect-aavid', AAVID];
const get = (p) => `GET ${p}`;
const noSecrets = (r) => assert.doesNotMatch(r.out + r.err, new RegExp(`${AAVID}|${SHOP}|${OTHER_SHOP}`));

test('the help says what is added, the request, the reads, what blocks and the availability', () => {
    const { help } = videoAdd;
    assert.match(help.split('\n')[0], /^dy qianchuan plan-live-video-add — put one video of the plan's 抖音号 on a 推直播间 plan as a material \(素材 → 视频 → 添加视频\) \(WRITE: a preview unless --execute\)$/);
    assert.match(help, /POST \/ad\/api\/pmc\/v1\/uni-promotion\/material\/add-uni-prom-materials/);
    assert.match(help, /SEEN ON THE WIRE/);
    assert.match(help, /\(3\) real execution authorized: NO; \(4\) really run and read back by this command: NO/);
    assert.match(help, /not taller than wide/);
    for (const flag of ['--id', '--item', '--max-pages', '--execute', '--out', '--aavid', '--expect-shop-id']) assert.ok(help.includes(flag), flag);
});

test('the body is the captured one: its keys in the captured order, the row\'s cover and sizes, the video address without its scheme, the three constants', () => {
    const { material } = videoMaterial(video(ITEM));
    assert.equal(
        JSON.stringify(addBody(LIVE, material)),
        `{"aggregateAID":"${LIVE}","proceduralCreative":{"videoMaterial":[{"coverImage":{"webUrl":"https://p3-sign.example.invalid/cover01~noop.jpeg?x-expires=1&x-signature=a%3D","webUri":"tos-cn-i-test/cover01","width":1080,"height":1920},`
        + `"videoId":"v0200fg10000madeup0001","awemeItemId":"${ITEM}","itemSource":1,"imageMode":15,"title":"测试视频01","productId":"2","teaParams":{"uri":"v5-default.example.invalid/aaa/video/01/?a=4333&mime_type=video_mp4"}}]}}`,
    );
    assert.match(videoMaterial(video(ITEM, { imageUrl: { uri: '', urlList: [] } })).problem, /no cover/);
    assert.match(videoMaterial(video(ITEM, { videoUrl: null })).problem, /no video address/);
    assert.match(videoMaterial(video(ITEM, { title: '' })).problem, /no title/);
    assert.match(videoMaterial(video(ITEM, { width: undefined })).problem, /no width and height/);
});

test('usage errors come first, before anything is made or sent', async () => {
    const cases = [
        [[], /--id is required/],
        [['--id', LIVE], /--item is required/],
        [['--id', LIVE, '--item', `${ITEM},${ITEM_2}`], /at most 1|one/i],
        [[...ARGS, '--max-pages', '0'], /--max-pages must be a whole number from 1 to 99/],
        [[...ARGS, '--transport', 'http'], /--transport http is not available for this write command/],
    ];
    for (const [argv, pattern] of cases) {
        const r = await go(argv, fresh(), { expectMade: 0 });
        assert.equal(r.code, 2, argv.join(' '));
        assert.match(r.err, pattern, argv.join(' '));
        assert.deepEqual(r.seen, []);
    }
});

test('a preview reads only — the plan, the 抖音号\'s videos with the captured query, the usage — and prints the request', async () => {
    const state = fresh();
    const r = await go(ARGS, state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, [get(DETAIL_PATH), get(VIDEOS_PATH), get(USAGE_PATH)]);
    const { aavid, gfversion, ...query } = state.lists[0];
    assert.deepEqual(query, { cursor: '', userId: UID, sortType: '2', orderBy: '2', field: 'create_time', analysisType: '', pageSize: '30' });
    assert.deepEqual([aavid, typeof gfversion], [AAVID, 'string']);
    assert.deepEqual([state.usages[0].adId, state.usages[0].materialObjectIds], [LIVE, 'v0200fg10000madeup0001']);
    const res = r.json();
    assert.deepEqual([res.executed, res.platformWrites, item(r).outcome, item(r).currentValue, item(r).desiredValue], [false, 0, 'PREVIEW', 'not in the plan', 'in the plan']);
    assert.equal(res.request.path, ADD_PATH);
    assert.deepEqual([res.evidence.grade, res.evidence.seenOnTheWire, res.inPlanBefore], ['A', true, false]);
    assert.equal(writes(r).length, 0);
    noSecrets(r);
});

test('REQUEST FIDELITY and a real add: ONE add-uni-prom-materials with the captured body, the usage read back — VERIFIED_SUCCESS', async () => {
    const state = fresh();
    const r = await go([...ARGS, ...EXEC], state);
    assert.equal(r.code, 0, r.err);
    const [write] = writes(r);
    assert.equal(write.body, JSON.stringify(addBody(LIVE, videoMaterial(video(ITEM)).material)));
    assert.deepEqual(Object.keys(JSON.parse(write.body).proceduralCreative.videoMaterial[0]), ['coverImage', 'videoId', 'awemeItemId', 'itemSource', 'imageMode', 'title', 'productId', 'teaParams']);
    assertSignedPost(write);
    assert.deepEqual([item(r).outcome, item(r).observedValue], ['VERIFIED_SUCCESS', 'in the plan']);
    assert.equal(r.json().readBack.inPlan, true);
    assert.equal(writes(r).length, 1);
    noSecrets(r);
});

test('a video on a later page is found with the answer\'s cursor; one the plan already carries needs nothing', async () => {
    const state = fresh();
    const r = await go(['--id', LIVE, '--item', OLD, '--execute'], state);
    assert.equal(item(r, OLD).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(state.lists.map((q) => q.cursor), ['', '1']);
    assert.deepEqual(r.json().search, { pages: 2, videosRead: 4, listEnded: false });
    for (const extra of [[], ['--execute']]) {
        const same = await go(['--id', LIVE, '--item', ITEM_2, ...extra], fresh());
        assert.equal(item(same, ITEM_2).outcome, 'NO_CHANGE_NEEDED');
        assert.equal(writes(same).length, 0);
    }
});

test('BLOCKS — nothing is sent: a video not found, a horizontal one, a plan without a 抖音号; a plan of another kind stops the run', async () => {
    const cases = [
        [['--id', LIVE, '--item', '7700000000000000555'], fresh(), '7700000000000000555', /is not among the 4 videos of the plan's 抖音号 read \(2 page\(s\), newest first; the list ended\)/],
        [['--id', LIVE, '--item', OLD, '--max-pages', '1'], fresh(), OLD, /give a larger --max-pages than 1 to read on/],
        [['--id', LIVE, '--item', WIDE], fresh(), WIDE, /it is 1920 × 1080, not taller than wide: only a vertical video was seen added \(imageMode 15\)/],
        [ARGS, fresh({ bound: {} }), ITEM, /the plan's detail names no 抖音号/],
    ];
    for (const [argv, state, id, pattern] of cases) {
        for (const extra of [[], ['--execute']]) {
            const r = await go([...argv, ...extra], state);
            assert.match(item(r, id).detail, pattern);
            assert.equal(item(r, id).outcome, extra.length ? 'FAILED' : 'PREVIEW');
            assert.equal(writes(r).length, 0);
        }
    }
    const product = await go(['--id', PRODUCT, '--item', ITEM, '--execute'], fresh());
    assert.notEqual(product.code, 0);
    assert.equal(writes(product).length, 0);
});

test('THE MATRIX — refused: FAILED, not waited for; ignored: ACCEPTED_UNVERIFIED after four reads; a lost answer the platform applied: OBSERVED_DESIRED_STATE; a wall: 76; each sent once', async () => {
    const refuse = await go([...ARGS, '--execute'], fresh({ write: 'refuse' }));
    assert.equal(item(refuse).outcome, 'FAILED');
    assert.deepEqual(refuse.waits, []);
    const ignored = await go([...ARGS, '--execute'], fresh({ write: 'ignored' }));
    assert.equal(item(ignored).outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(ignored.waits, [2500, 4000, 6000]);
    assert.equal(writes(ignored).length, 1, 'never sent again');
    assert.match(ignored.json().next, /may or may not have been added\. Nothing was retried/);
    const lost = await go([...ARGS, '--execute'], fresh({ write: 'lost' }));
    assert.equal(item(lost).outcome, 'OBSERVED_DESIRED_STATE');
    assert.equal(writes(lost).length, 1);
    const wall = await go([...ARGS, '--execute'], fresh({ write: 'wall' }));
    assert.equal(wall.code, 76);
});

test('the help points to plan-live-video-remove for the way back, and names a deleted plan among what blocks', () => {
    assert.match(videoAdd.help, /plan-live-video-remove --id <plan> --item <itemId>/);
    assert.doesNotMatch(videoAdd.help, /not built here/);
    assert.match(videoAdd.help, /a deleted plan/);
});

test('a deleted plan is BLOCKED before the picker is read: nothing is sent', async () => {
    for (const extra of [[], ['--execute']]) {
        const state = fresh({ plans: { [LIVE]: plan({ name: '已删计划', marGoal: 2, smartBidType: 0, adDeliveryType: 4 }) } });
        const r = await go([...ARGS, ...extra], state);
        assert.match(item(r).detail, /the plan reads as deleted \(adDeliveryType 4\): nothing is sent/);
        assert.equal(item(r).outcome, extra.length ? 'FAILED' : 'PREVIEW');
        assert.deepEqual(r.seen, [get(DETAIL_PATH)], 'only the plan was read');
        assert.equal(state.lists.length, 0);
        assert.equal(writes(r).length, 0);
        assert.equal(r.json().platformWrites, 0);
    }
});

test('the printed request names the signed cover / video addresses by placeholders — preview and --execute — while the request SENT carries them', async () => {
    const SIGNED = /x-signature|x-expires|mime_type|p3-sign|v5-default/;
    const preview = await go(ARGS, fresh());
    assert.doesNotMatch(preview.out + preview.err, SIGNED);
    const shown = preview.json().request.body.proceduralCreative.videoMaterial[0];
    assert.equal(shown.coverImage.webUrl, videoAdd.COVER_URL_PLACEHOLDER);
    assert.equal(shown.teaParams.uri, videoAdd.VIDEO_URI_PLACEHOLDER);
    for (const text of [shown.coverImage.webUrl, shown.teaParams.uri]) assert.match(text, /^<.*>$/);
    assert.equal(shown.coverImage.webUri, 'tos-cn-i-test/cover01', 'what is not signed is printed as it is');

    const state = fresh();
    const exec = await go([...ARGS, ...EXEC], state);
    assert.equal(exec.code, 0, exec.err);
    assert.doesNotMatch(exec.out + exec.err, SIGNED);
    assert.equal(exec.json().sentAsDescribed, true);
    assert.equal(item(exec).outcome, 'VERIFIED_SUCCESS');
    const sent = state.bodies[0].proceduralCreative.videoMaterial[0];
    assert.equal(sent.coverImage.webUrl, video(ITEM).imageUrl.urlList[0]);
    assert.equal(sent.teaParams.uri, video(ITEM).videoUrl.urlList[0].replace(/^https:\/\//, ''));
});

test('the read-back waits while the usage read does not yet say the plan carries the video — silent or still the old state — reads only, the add sent once', async () => {
    // the first read after the write lacks the video's key: one wait, then VERIFIED_SUCCESS
    const once = await go([...ARGS, '--execute'], fresh({ afterWrite: ['silent'] }));
    assert.equal(item(once).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(once.waits, [2500]);
    assert.equal(once.json().readBack.reads, 2);
    assert.equal(writes(once).length, 1);
    // it never says: every wait is used, ACCEPTED_UNVERIFIED, never sent again
    const never = await go([...ARGS, '--execute'], fresh({ afterWrite: ['silent', 'silent', 'silent', 'silent'] }));
    assert.equal(item(never).outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(never.waits, [2500, 4000, 6000]);
    assert.equal(writes(never).length, 1);
    // unknown before the write, the old state on the first read after it (the listing lags): waited for
    const lag = await go([...ARGS, '--execute'], fresh({ silentBefore: true, afterWrite: ['old'] }));
    assert.match(item(lag).currentValue, /^unknown/);
    assert.equal(item(lag).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(lag.waits, [2500]);
    assert.equal(writes(lag).length, 1);
});

test('a picker whose cursor does not advance is a changed answer: SCHEMA_MISMATCH after two reads, nothing sent', async () => {
    const state = fresh({ stuckCursor: true });
    const r = await go(['--id', LIVE, '--item', '7700000000000000555', '--execute'], state);
    assert.equal(r.code, 1);
    assert.match(r.err, /SCHEMA_MISMATCH/);
    assert.match(r.err, /cursor repeats one already sent/);
    assert.deepEqual(state.lists.map((q) => q.cursor), ['', 'STUCK']);
    assert.equal(writes(r).length, 0);
});

test('乘方推直播间 plan (adlabScene 1): the same body as the 乘方 page\'s own add (captured 2026-12-16, intercepted), evidence A, no INFERRED warning', async () => {
    const r = await go(ARGS, fresh({ scenes: { [LIVE]: 1 } }));
    assert.equal(r.code, 0, r.err);
    assert.equal(writes(r).length, 0, 'a preview sends no write');
    const res = r.json();
    assert.equal(item(r).outcome, 'PREVIEW');
    assert.equal(res.warnings, undefined);
    assert.doesNotMatch(r.err, /INFERRED/);
    assert.equal(res.evidence.grade, 'A');
    assert.match(res.evidence.basis, /2026-12-16.*intercepted/);
    assert.equal(res.request.path, ADD_PATH);
    const shown = res.request.body.proceduralCreative.videoMaterial[0];
    assert.deepEqual(Object.keys(res.request.body), ['aggregateAID', 'proceduralCreative']);
    assert.deepEqual(Object.keys(shown), ['coverImage', 'videoId', 'awemeItemId', 'itemSource', 'imageMode', 'title', 'productId', 'teaParams']);
    assert.deepEqual([shown.awemeItemId, shown.itemSource, shown.imageMode, shown.productId], [ITEM, 1, 15, '2']);
});
