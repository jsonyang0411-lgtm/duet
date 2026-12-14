import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as planEditMaterials from '../src/commands/qianchuan/plan-edit-materials.mjs';
import { targetsOf } from '../src/commands/qianchuan/plan-edit-materials.mjs';
import { homepageVideoModel, materialsReasons, savedVideoModel, videoEntryOf } from '../src/commands/qianchuan/plan-materials-body.mjs';
import {
    AWEME, NICK, ORDER, P1, PLAN, awemeItemRow, bj, fresh, noSecrets, pageFactory, platform, runAt, savedVideoOf, seenOf, updatesOf, withItems, withLibrary,
} from './qianchuan-edit-form-helpers.mjs';
import * as O from './qianchuan-edit-overall-helpers.mjs';

// 全域推商品（控成本）计划加抖音号主页视频（--add-aweme-video）：请求体逐键对照 2026-12-14 页面「添加自选素材 → 添加视频」保存的真实请求（证据等级 A，docs/VALIDATION.md 第九十一节）。
// 假平台：整表编辑的共用假接口 + 视频库 + 商品挂车视频列表；主页视频按真实计划详情的形状保存（qianchuan-edit-form-helpers.mjs savedVideoOf）。所有 ID、名字、数字都是编的。

const NAME = 'plan-edit-materials';
const A1 = awemeItemRow(1);
const A2 = awemeItemRow(2);
const START = String(bj('2026-10-10'));
const END = String(bj('2026-10-30', '23:59:59'));

/** 页面给「刚选的」主页视频的条目，照 2026-12-14 实抓的键序手写（不用被测代码生成）。 */
const addedAweme = (row, productId = P1) => ({
    coverImage: { webUrl: row.imageUrl.urlList[0], webUri: row.imageUrl.uri, width: 1080, height: 1920 }, videoId: row.videoId, awemeItemId: row.itemId, itemSource: 1, imageMode: 15,
    title: row.title, productId, teaParams: { uri: row.videoUrl.urlList[0].replace(/^https:\/\//, '') },
});
/** 页面把「已存的」主页视频再带回去的条目：已存封面原样（文本宽高，平台的键序）加 disabled: true，materialID 是计划里的 materialId，有作品标题、没有 productId。手写。 */
const carriedAweme = (saved) => ({
    coverImage: { ...saved.coverImage, disabled: true }, videoId: saved.videoId, awemeItemId: saved.awemeItemId, itemSource: 1, imageMode: saved.imageMode, materialID: saved.materialId,
    title: saved.title, teaParams: { uri: saved.playResource.urlList[0].replace(/^https:\/\//, '') },
});

const bodyFor = (videos) => JSON.stringify({
    adId: PLAN, orderId: ORDER,
    orderInfo: {
        creativeSetting: { iesCoreUserId: AWEME }, productChannelMap: {}, productTagsMap: { [P1]: [101, 102] },
        adUpdateInfo: {
            deepExternalAction: 576, overallROICostItems: [], budget: '30000000', ecpRoi2Goal: 2.5, scheduleType: 2, startTime: START, endTime: END,
            QCPXMode: 2, uniPromDeleteAllMaterials: false, enableAigcCreative: true, enableStarCreative: false,
        },
        createMultiProductsCreative: [{
            productId: P1, isUserEdit: true,
            createCreativeInfo: {
                creativeType: 2, creativeSetting: { iesCoreUserId: AWEME, creativeSource: NICK, hideInAweme: true },
                proceduralCreative: { videoMaterial: videos, imageMaterial: [], titleMaterial: [], blockVideoMaterial: [], blockImageMaterials: [] },
            },
        }],
    },
    boundUserID: AWEME, adName: '测试计划A',
});

async function go(argv, state) {
    const factory = pageFactory(withItems(withLibrary(platform(state), state), state));
    const r = await runAt(argv, planEditMaterials, NAME, factory, {});
    assert.equal(factory.closed, factory.made, 'every transport that was made was closed');
    return { ...r, factory, seen: seenOf(factory), state };
}
const stateOf = (over = {}) => { const s = fresh(over); s.library = []; s.items = [A2, A1]; return s; };
const item = (r) => r.json().items.find((it) => it.targetId === PLAN);
const args = (...more) => ['--id', PLAN, '--product', P1, ...more];
const held = (state) => state.plans[PLAN].creatives[P1].createCreativeInfo.proceduralCreative;

test('targetsOf: --add-aweme-video 是作品 ID 列表、要 --product，和 --card-video 不能同用', () => {
    assert.deepEqual(targetsOf({ id: PLAN, product: P1, 'add-aweme-video': `${A1.itemId},${A2.itemId}` }).change, { addVideo: [], addAwemeVideo: [A1.itemId, A2.itemId], removeVideo: [], title: [], removeTitle: [] });
    assert.throws(() => targetsOf({ id: PLAN, 'add-aweme-video': A1.itemId }), /--product is required/);
    assert.throws(() => targetsOf({ id: PLAN, product: P1, 'card-video': true, 'add-aweme-video': A1.itemId }), /商品卡添加达人主页视频暂未开放/);
    assert.throws(() => targetsOf({ id: PLAN, product: P1, 'add-aweme-video': A1.itemId, 'remove-video': A1.itemId }), /in both --add-video and --remove-video/);
});

test('条目构造与 2026-12-14 实抓逐键一致：新选的主页视频、已存的主页视频（封面加 disabled: true）；只挂主页视频不要求普通标题', () => {
    const fresh1 = homepageVideoModel(A1, { productId: P1 }).model;
    assert.equal(JSON.stringify(videoEntryOf(fresh1)), JSON.stringify(addedAweme(A1)));
    const saved = savedVideoOf(addedAweme(A1));
    assert.match(savedVideoModel(saved).unsupported, /itemSource 1/, '默认（乘方 pair）照旧不带主页视频');
    const carried = savedVideoModel(saved, { homepage: true }).model;
    assert.equal(JSON.stringify(videoEntryOf(carried)), JSON.stringify(carriedAweme(saved)));
    assert.match(savedVideoModel({ ...saved, awemeItemId: '0' }, { homepage: true }).unsupported, /awemeItemId/);
    assert.deepEqual(materialsReasons({ videos: [homepageVideoModel(A2, { productId: P1 }).model, carried], titles: [] }, { limit: 500 }), []);
    assert.match(materialsReasons({ videos: [fresh1, carried], titles: [] }, { limit: 500 }).join(' '), /重复使用的视频素材/, '同一条视频新旧各一份是重复');
    assert.match(materialsReasons({ videos: [fresh1], titles: [{ title: '这是一个测试创意标题' }] }, { limit: 500 }).join(' '), /至少需要包含一个非抖音主页视频/);
    for (const [row, words] of [[{ ...A1, itemId: 'x' }, /itemId/], [{ ...A1, imageUrl: null }, /cover/], [{ ...A1, width: null }, /width/], [{ ...A1, title: 3 }, /title/]]) {
        assert.match(homepageVideoModel(row).unsupported, words);
    }
});

test('预览：读挂车视频列表（计划的抖音号与 ROI），不发写；值按作品 ID 记', async () => {
    const r = await go(args('--add-aweme-video', A1.itemId), stateOf());
    assert.equal(r.code, 0, r.err);
    assert.equal(updatesOf(r).length, 0);
    assert.equal(r.state.itemsQueries.length, 1);
    assert.equal(r.state.itemsQueries[0].productId, P1);
    assert.equal(r.state.itemsQueries[0].userId, AWEME);
    assert.equal(r.state.itemsQueries[0].originRoi2Goal, '2.5');
    assert.deepEqual(r.json().reads.materials.awemeVideos, [{ itemId: A1.itemId, found: true }]);
    assert.equal(item(r).desiredValue, `{"videos":["aweme:${A1.itemId}"],"titles":[]}`);
    assert.doesNotMatch(r.out, /example\.invalid|x-signature|sign=p/, '封面与文件地址不打印');
    noSecrets(r);
});

test('--execute：一次整表更新，新主页视频按页面的条目发；再加一条时已存的那条原样带回（disabled、materialID、作品标题），读回 VERIFIED', async () => {
    const state = stateOf();
    const first = await go(args('--add-aweme-video', A1.itemId, '--execute'), state);
    assert.equal(first.code, 0, first.err);
    assert.equal(JSON.stringify(state.bodies[0]), bodyFor([addedAweme(A1)]));
    assert.equal(item(first).outcome, 'VERIFIED_SUCCESS');
    const saved = held(state).videoMaterial[0];
    assert.equal(saved.itemSource, 1);

    const second = await go(args('--add-aweme-video', A2.itemId, '--execute'), state);
    assert.equal(second.code, 0, second.err);
    assert.equal(JSON.stringify(state.bodies[1]), bodyFor([carriedAweme(saved), addedAweme(A2)]));
    assert.equal(item(second).outcome, 'VERIFIED_SUCCESS');
    assert.equal(held(state).videoMaterial.length, 2);

    // 已经在计划里：什么都不发；按作品 ID 摘下也走同一个整表保存
    const again = await go(args('--add-aweme-video', A1.itemId, '--execute'), state);
    assert.equal(updatesOf(again).length, 0);
    const off = await go(args('--remove-video', A1.itemId, '--execute'), state);
    assert.equal(off.code, 0, off.err);
    assert.equal(item(off).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(held(state).videoMaterial.map((v) => v.awemeItemId), [A2.itemId]);
});

test('拒绝且不发写：作品不在挂车视频列表里（列表没读完时如实说）；乘方计划上用 --add-aweme-video', async () => {
    const missing = String(7719000000000000099n);
    const r = await go(args('--add-aweme-video', missing, '--execute'), stateOf());
    assert.equal(r.code, 1);
    assert.equal(updatesOf(r).length, 0);
    assert.match(item(r).detail, /不在商品 <digits> 的挂车视频列表里（first page read, the list ended）/);
    const more = stateOf(); more.itemsHasMore = true;
    const r2 = await go(args('--add-aweme-video', missing), more);
    assert.match(item(r2).detail, /the list has more pages that are not read/);

    const oPlan = O.overallPlan({ pairs: [O.pair(P1, AWEME)] });
    const state = O.fresh({ plans: { [O.PLAN]: oPlan } });
    state.items = [A1];
    const factory = pageFactory(withItems(O.platform(state), state));
    const o = await runAt(['--id', O.PLAN, '--product', P1, '--add-aweme-video', A1.itemId, '--execute'], planEditMaterials, NAME, factory, {});
    assert.equal(o.code, 1);
    assert.match(o.json().items[0].detail, /--add-aweme-video is for 全域 控成本 推商品 plans/);
    assert.equal(factory.sent.filter((s) => s.path === O.P.update).length, 0);
    assert.equal(state.itemsQueries, undefined, '乘方上不读挂车视频');
});
