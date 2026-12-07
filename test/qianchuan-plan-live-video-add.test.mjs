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
            out.data.adDetailInfo.adlabScene = 0;
            if (state.bound[id]) out.data.boundUser = [{ id: state.bound[id], name: '测试号' }];
            return out;
        }
        if (p === VIDEOS_PATH) {
            const q = Object.fromEntries(url.searchParams);
            state.lists.push(q);
            const i = q.cursor === '' ? 0 : Number(q.cursor);
            const page = state.pages[i] ?? [];
            return ok({ hasMore: i + 1 < state.pages.length, cursor: String(i + 1), videoList: structuredClone(page) });
        }
        if (p === USAGE_PATH) {
            const q = Object.fromEntries(url.searchParams);
            state.usages.push(q);
            if (state.usageSilent) return ok({ inUseMaterialMap: {} });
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
