import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as planEditMaterials from '../src/commands/qianchuan/plan-edit-materials.mjs';
import * as planEditQcpx from '../src/commands/qianchuan/plan-edit-qcpx.mjs';
import { creativeOf, planMaterials, targetsOf, valueText } from '../src/commands/qianchuan/plan-edit-materials.mjs';
import {
    AAVID, AWEME, NICK, ORDER, P, P1, P2, PLAN, awemeInfo, bj, creative, formPlan, fresh, libraryRow, noSecrets, pageFactory, planMaterialId, platform, runAt, savedTitleOf, savedVideoOf, seenOf, titleMaterialId, updatesOf, withLibrary,
} from './qianchuan-edit-form-helpers.mjs';
import * as O from './qianchuan-edit-overall-helpers.mjs';

// The write `qianchuan plan-edit-materials` against a fake 千川 platform behind the real page transport: the library listing (video-list), the plan's edit form (the shared fakes of the
// whole-form commands) and an update endpoint that KEEPS the self-selected materials it is sent in the saved shape the tests ASSUME (qianchuan-edit-form-helpers.mjs savedProceduralOf: grade B,
// never seen). Every id, name and number here is made up.

const NAME = 'plan-edit-materials';
const TITLE = '这是一个测试创意标题';
const TITLE2 = '这是另一个测试创意标题';
const V1 = libraryRow(1);
const V2 = libraryRow(2);
const START = String(bj('2026-10-10'));
const END = String(bj('2026-10-30', '23:59:59'));
/** The entry `a` of module 89841 makes of a library video, written out by hand in its key order (NOT built with the code under test). A video just picked carries the product the dialog was opened for; a saved one that is sent again has none. */
const literalVideo = (row, productId) => ({
    coverImage: { webUrl: row.imageUrl.urlList[0], webUri: row.imageUrl.uri, width: 720, height: 1280 }, videoId: row.itemId, imageMode: 15, materialID: row.materialId,
    ...(productId ? { productId } : {}), teaParams: { uri: row.videoUrl.urlList[0].replace(/^https:\/\//, '') },
});
const addedVideo = (row, product = P1) => literalVideo(row, product);
/**
 * A video the plan already holds, sent again as the page's load and K8 send a saved video: the saved cover as it is (texts, in the platform's key order), materialID the SAVED materialId — the id the
 * platform made for the plan's reference, not the library's (seen live 2026-10-15) —, no productId. Written out by hand.
 */
const carriedVideo = (row) => ({
    coverImage: { height: '1280', width: '720', webUri: row.imageUrl.uri, webUrl: row.imageUrl.urlList[0] }, videoId: row.itemId, imageMode: 15, materialID: planMaterialId(row.materialId),
    teaParams: { uri: row.videoUrl.urlList[0].replace(/^https:\/\//, '') },
});
/** A title being added, and a title the plan already holds (sent again with its saved materialId as materialID), written out by hand in K8's key order. */
const addedTitle = (title) => ({ title, isDynamic: false, usedWordList: [], materialSceneType: 0 });
const carriedTitle = (title) => ({ title, isDynamic: false, usedWordList: [], materialID: titleMaterialId(title), materialSceneType: 0 });

/** Run the command on a fake whose library is `state.library` (the rows of the 视频库 listing). */
async function go(argv, state, { wrap } = {}) {
    const handler = withLibrary(platform(state), state);
    const factory = pageFactory(wrap === undefined ? handler : wrap(handler));
    const r = await runAt(argv, planEditMaterials, NAME, factory, {});
    assert.equal(factory.closed, factory.made, 'every transport that was made was closed');
    return { ...r, factory, seen: seenOf(factory), state };
}
const stateOf = (over = {}) => { const s = fresh(over); s.library = [V1, V2]; return s; };
const item = (r, id = PLAN) => r.json().items.find((it) => it.targetId === id);
const args = (...more) => ['--id', PLAN, '--product', P1, ...more];

/** The body the command must send for a plan of ONE product holding these videos and titles (as sent entries), literally. `unlimited`: deleteProductMaterials too. */
const bodyFor = ({ videos = [], titles = [], selfSelect = videos.length + titles.length > 0, userEdit = selfSelect } = {}) => JSON.stringify({
    adId: PLAN, orderId: ORDER,
    orderInfo: {
        creativeSetting: { iesCoreUserId: AWEME }, productChannelMap: {}, productTagsMap: { [P1]: [101, 102] },
        adUpdateInfo: {
            deepExternalAction: 576, overallROICostItems: [], budget: '30000000', ecpRoi2Goal: 2.5, scheduleType: 2, startTime: START, endTime: END,
            QCPXMode: 2, uniPromDeleteAllMaterials: !selfSelect, enableAigcCreative: true, enableStarCreative: false,
        },
        createMultiProductsCreative: [{
            productId: P1, isUserEdit: userEdit,
            createCreativeInfo: {
                creativeType: 2, creativeSetting: { iesCoreUserId: AWEME, creativeSource: NICK, hideInAweme: true },
                proceduralCreative: selfSelect
                    ? { videoMaterial: videos, imageMaterial: [], titleMaterial: titles, blockVideoMaterial: [], blockImageMaterials: [] }
                    : { blockVideoMaterial: [], blockImageMaterials: [] },
            },
        }],
    },
    boundUserID: AWEME, adName: '测试计划A',
});

test('targetsOf: the plan, the product, and at least one change; ids are digits, a title says something, nothing in both lists', () => {
    assert.deepEqual(targetsOf({ id: PLAN, product: P1, 'add-video': `${V1.materialId},${V2.materialId}`, title: [TITLE] }), {
        id: PLAN, product: P1, aweme: null, from: null, change: { addVideo: [V1.materialId, V2.materialId], addAwemeVideo: [], removeVideo: [], title: [TITLE], removeTitle: [] },
    });
    assert.deepEqual(targetsOf({ id: PLAN, product: P1, 'remove-video': `${V1.materialId},v0200fg10000cabcdefg1hijklmnopqrstuv1`, 'remove-title': TITLE, aweme: AWEME }).change.removeVideo, [V1.materialId, 'v0200fg10000cabcdefg1hijklmnopqrstuv1']);
    assert.equal(targetsOf({ id: PLAN, product: P1, title: TITLE }).change.title.length, 1, 'one --title is a text, not a list');
    for (const [opts, words] of [
        [{ product: P1, title: [TITLE] }, /--id is required/], [{ id: PLAN, title: [TITLE] }, /--product is required/], [{ id: PLAN, product: P1 }, /give at least one of --add-video/],
        [{ id: PLAN, product: 'x', title: [TITLE] }, /not an id/], [{ id: `${PLAN},${P2}`, product: P1, title: [TITLE] }, /at most 1/], [{ id: PLAN, product: P1, aweme: 'x', title: [TITLE] }, /not an id/],
        [{ id: PLAN, product: P1, 'add-video': 'x' }, /not an id/], [{ id: PLAN, product: P1, 'add-video': `${V1.materialId},${V1.materialId}` }, /names the same id twice/],
        [{ id: PLAN, product: P1, 'remove-video': '!!' }, /takes a materialId \(digits\) or a video's Vid/], [{ id: PLAN, product: P1, title: ['  '] }, /--title is a text that says something/],
        [{ id: PLAN, product: P1, 'add-video': V1.materialId, 'remove-video': V1.materialId }, /in both --add-video and --remove-video/], [{ id: PLAN, product: P1, title: [TITLE], 'remove-title': [TITLE] }, /both --title and --remove-title/],
        [{ id: PLAN, product: P1, title: Array.from({ length: 31 }, (_, i) => `${TITLE}${i}`) }, /at most 30 titles/],
        [{ id: PLAN, product: P1, 'add-video': Array.from({ length: 51 }, (_, i) => String(1000 + i)).join(',') }, /at most 50/],
    ]) assert.throws(() => targetsOf(opts), words, JSON.stringify(Object.keys(opts)));
});

test('planMaterials: what a change does to a product\'s materials — the ids and texts only (the added videos\' rows come later)', () => {
    const held = {
        videos: [{ videoId: 'vidA', materialId: '11' }, { videoId: 'vidB', materialId: undefined }],
        titles: [{ title: TITLE }, { title: TITLE2 }],
    };
    const d = planMaterials(held, { addVideo: ['11', '22', '22'.replace('22', '33')], removeVideo: ['vidB', '99'], title: [TITLE, '新的创意标题一二三'], removeTitle: [TITLE2, '没有的标题一二三四'] });
    assert.deepEqual(d.keptVideos.map((v) => v.videoId), ['vidA']);
    assert.deepEqual(d.removedVideos.map((v) => v.videoId), ['vidB'], 'a video without materialId is told by its Vid');
    assert.deepEqual([d.addIds, d.alreadyIds, d.absentRemove], [['22', '33'], ['11'], ['99']]);
    assert.deepEqual(d.keptTitles.map((x) => x.title), [TITLE]);
    assert.deepEqual([d.addTitles, d.alreadyTitles, d.removedTitles.map((x) => x.title), d.absentTitles], [['新的创意标题一二三'], [TITLE], [TITLE2], ['没有的标题一二三四']]);
    assert.equal(valueText(['b', 'a'], ['y', 'x']), '{"videos":["a","b"],"titles":["x","y"]}', 'the value is sorted');
});

test('creativeOf: 控成本 — the product\'s creative; 乘方 — the pair\'s, the product\'s only pair when --aweme is not given', () => {
    const facts = { creatives: [{ productId: P1, awemeUid: AWEME }, { productId: P1, awemeUid: O.AWEME2 }, { productId: P2, awemeUid: AWEME }] };
    assert.equal(creativeOf(facts, { product: P2, aweme: null }, { overall: true }).creative.awemeUid, AWEME);
    assert.match(creativeOf(facts, { product: P1, aweme: null }, { overall: true }).problem, /has 2 抖音号 in the plan: give the one the materials belong to with --aweme/);
    assert.equal(creativeOf(facts, { product: P1, aweme: O.AWEME2 }, { overall: true }).creative.awemeUid, O.AWEME2);
    assert.match(creativeOf(facts, { product: P1, aweme: '5' }, { overall: true }).problem, /the pair .* is not in the plan/);
    assert.match(creativeOf(facts, { product: '7', aweme: null }, { overall: false }).problem, /product 7 has no creative in the plan/);
    assert.doesNotMatch(creativeOf(facts, { product: P1, aweme: '5' }, { overall: true }).problem, new RegExp(AWEME), 'no 抖音号 id in a reason');
});

test('a preview reads the plan, the library row and the title check, and sends nothing: the body would differ from the unchanged form only at the product\'s creative and uniPromDeleteAllMaterials', async () => {
    const r = await go(args('--add-video', V1.materialId, '--title', TITLE), stateOf());
    assert.equal(r.code, 0);
    const j = r.json();
    assert.equal(j.executed, false);
    assert.equal(j.platformWrites, 0);
    assert.equal(updatesOf(r).length, 0, 'no update was sent');
    assert.deepEqual(j.bodyDiff.changed, ['orderInfo.createMultiProductsCreative', 'orderInfo.adUpdateInfo.uniPromDeleteAllMaterials']);
    assert.match(item(r).detail, /would send the whole edit form; it differs from the unchanged form only at orderInfo\.createMultiProductsCreative, orderInfo\.adUpdateInfo\.uniPromDeleteAllMaterials/);
    assert.deepEqual(j.reads.materials.videos, [{ materialId: V1.materialId, found: true, auditStatus: 1, deliveryStatus: 2, imageMode: 15, durationSeconds: 12.5 }]);
    assert.equal(j.reads.materials.titlesChecked, 1);
    assert.deepEqual(j.reads.materials.library, { pagesRead: 1, complete: true });
    assert.equal(r.state.libraryReads, 1);
    assert.equal(item(r).currentValue, '{"videos":[],"titles":[]}');
    assert.equal(item(r).desiredValue, `{"videos":["${V1.materialId}"],"titles":["${TITLE}"]}`);
    assert.doesNotMatch(r.out, /example\.invalid|sign=abc|tos-cn-p/, 'no address of the library row is printed');
    noSecrets(r);
});

test('--execute sends ONE whole-form update with uniPromDeleteAllMaterials false and the product\'s video and title entries, and the read-back shows the requested value', async () => {
    const r = await go(args('--add-video', V1.materialId, '--title', TITLE, '--execute'), stateOf());
    assert.equal(r.code, 0, r.err);
    assert.equal(updatesOf(r).length, 1, 'exactly one update');
    assert.equal(JSON.stringify(r.state.bodies[0]), bodyFor({ videos: [addedVideo(V1)], titles: [addedTitle(TITLE)] }), 'the edited product is marked edited (module 28743 `er`: isUserEdit true) and the video carries its product');
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.equal(r.json().overall, 'VERIFIED');
    assert.equal(r.json().platformWrites, 1);
    assert.deepEqual(r.json().restore, [], 'the result\'s restore is empty on purpose');
    assert.match(r.json().notes.join(' '), /no restore entry for .*the way back of a materials change is this command/);
    // the plan now holds them in the saved shape the platform keeps
    const held = r.state.plans[PLAN].creatives[P1].createCreativeInfo.proceduralCreative;
    assert.equal(held.videoMaterial.length, 1);
    assert.equal(held.videoMaterial[0].videoId, V1.itemId);
    assert.equal(held.titleMaterial[0].title, TITLE);
    // the page-signed request carries aavid in the query only and what the read-back needs
    assert.equal(r.factory.sent.filter((s) => s.path === P.update)[0].query.aavid, AAVID);
    assert.equal(r.json().readBack.unexpectedCount, 0);
    assert.match(r.err, /uniPromDeleteAllMaterials false and, for every product, a creative that carries the product's self-selected videos and titles/);
    assert.match(r.err, /auditStatus in reads\.materials/);
    noSecrets(r);
});

test('a second change on a plan that holds the first: the saved video and title go back through the page\'s load and K8 to the SAME entries, the new video is appended, uniPromDeleteAllMaterials stays false', async () => {
    const state = stateOf();
    const first = await go(args('--add-video', V1.materialId, '--title', TITLE, '--execute'), state);
    assert.equal(item(first).outcome, 'VERIFIED_SUCCESS');
    // whatever else the platform wrote on the saved video, the page carries it as a plain video (module 14037 `h`): another itemSource, an empty userInfo, awemeItemId without itemSource 1, unknownMaterialSource 101
    Object.assign(state.plans[PLAN].creatives[P1].createCreativeInfo.proceduralCreative.videoMaterial[0], { itemSource: 45, userInfo: {}, awemeItemId: '0', unknownMaterialSource: 101 });
    const second = await go(args('--add-video', V2.materialId, '--title', TITLE2, '--execute'), state);
    assert.equal(second.code, 0, second.err);
    assert.equal(item(second).outcome, 'VERIFIED_SUCCESS');
    assert.equal(JSON.stringify(state.bodies[1]), bodyFor({ videos: [carriedVideo(V1), addedVideo(V2)], titles: [carriedTitle(TITLE), addedTitle(TITLE2)] }),
        'the first video (no productId: a saved video goes back through the page\'s load) and the first title are what was sent the first time; the new video carries its product');
    assert.equal(state.plans[PLAN].creatives[P1].createCreativeInfo.proceduralCreative.videoMaterial.length, 2);
});

test('taking everything off sends the form back to 智能优选 only (uniPromDeleteAllMaterials true, the stub entry), and the plan reads as it did before', async () => {
    const state = stateOf();
    await go(args('--add-video', `${V1.materialId},${V2.materialId}`, '--title', TITLE, '--execute'), state);
    const r = await go(args('--remove-video', `${V1.materialId},${V2.itemId}`, '--remove-title', TITLE, '--execute'), state);
    assert.equal(r.code, 0, r.err);
    assert.equal(JSON.stringify(state.bodies[1]), bodyFor({ videos: [], titles: [] }));
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(state.plans[PLAN].creatives[P1].createCreativeInfo.proceduralCreative, {});
    assert.equal(item(r).currentValue, valueText([V1.materialId, V2.materialId], [TITLE]));
    assert.equal(item(r).desiredValue, valueText([], []));
});

test('a change that leaves the plan as it is sends nothing: already at the requested value, and the run reads only the plan', async () => {
    const state = stateOf();
    await go(args('--add-video', V1.materialId, '--title', TITLE, '--execute'), state);
    const r = await go(args('--add-video', V1.materialId, '--title', TITLE, '--remove-video', '99', '--remove-title', '没有的标题一二三四'), state);
    assert.equal(r.code, 0);
    assert.equal(updatesOf(r).length, 0);
    assert.match(item(r).detail, /already at the requested value/);
    assert.equal(r.factory.sent.length, 1, 'only the plan was read');
});

test('every refusal is a FAILED target and sends nothing: not in the library, no title, a title alone, a short title, a dangerous title, an unlisted product, a row without a cover', async () => {
    const cases = [
        [args('--add-video', '1000000000000999999', '--title', TITLE), stateOf(), /素材 <digits> 不在视频库的列表里/, undefined],
        [args('--add-video', V1.materialId), stateOf(), /至少需要包含一个标题/, undefined],
        [args('--title', TITLE), stateOf(), /至少需要包含一个非抖音主页视频或非抖音主页图文/, undefined],
        [args('--add-video', V1.materialId, '--title', '短'), stateOf(), /创意标题不合格：限制5-55个字/, undefined],
        [args('--add-video', V1.materialId, '--title', `${TITLE}违禁`), stateOf(), /请修改“违禁词”，否则无法进行下一步/, (h) => (req) => (req.url.pathname === P.checkText && req.url.searchParams.get('text').includes('违禁') ? { status_code: 0, message: 'success', data: { dangerWords: ['违禁词'] } } : h(req))],
        [['--id', PLAN, '--product', P2, '--add-video', V1.materialId, '--title', TITLE], stateOf(), /product <digits> has no creative in the plan/, undefined],
        [args('--add-video', V2.materialId, '--title', TITLE), (() => { const s = stateOf(); s.library = [V1, libraryRow(2, { imageUrl: undefined })]; return s; })(), /no cover image the picker can read/, undefined],
    ];
    for (const [argv, state, words, wrap] of cases) {
        const r = await go([...argv, '--execute'], state, { wrap });
        assert.equal(r.code, 1, r.err);
        assert.match(item(r).detail ?? JSON.stringify(item(r)), words);
        assert.equal(updatesOf(r).length, 0, `${words}: no update`);
        assert.equal(item(r).outcome, 'FAILED');
        assert.equal(r.json().platformWrites, 0);
    }
});

test('a plan that already holds self-selected materials this tool does not carry is refused, naming what they are (kinds, never values); the other whole-form commands still refuse any such plan', async () => {
    const odd = () => {
        const c = creative(P1);
        c.createCreativeInfo.proceduralCreative = { videoMaterial: [{ ...savedVideoOf(addedVideo(V1)), itemSource: 1 }], imageMaterial: [{ imageMode: 3 }], titleMaterial: [savedTitleOf(addedTitle(TITLE))] };
        return fresh({ plans: { [PLAN]: formPlan({ creatives: { [P1]: c } }) } });
    };
    const r = await go(args('--add-video', V1.materialId, '--title', TITLE, '--execute'), Object.assign(odd(), { library: [V1] }));
    assert.equal(r.code, 1);
    assert.match(item(r).detail, /the creative of product <digits> holds self-selected materials this tool does not carry: .*1 image or 图文 material\(s\).*itemSource 1/);
    assert.equal(updatesOf(r).length, 0);
    // plan-edit-qcpx (no self-selected carry) still refuses a plan with materials: saving it as 智能优选 only would delete them
    const state = stateOf();
    await go(args('--add-video', V1.materialId, '--title', TITLE, '--execute'), state);
    const q = await runAt(['--id', PLAN, '--to', 'off', '--execute'], planEditQcpx, 'plan-edit-qcpx', pageFactory(platform(state)), {});
    assert.equal(q.code, 1);
    assert.match(q.out, /carry self-selected materials or titles/);
    assert.equal(state.bodies.length, 1, 'plan-edit-qcpx sent nothing');
});

// ---------------------------------------------------------------------------------------------------------------------
// 乘方

const EMPTY_LISTS = '"proceduralCreative":{"videoMaterial":[],"imageMaterial":[],"titleMaterial":[],"blockVideoMaterial":[],"blockImageMaterials":[]}';
const listsOf = (videos, titles) => `"proceduralCreative":${JSON.stringify({ videoMaterial: videos, imageMaterial: [], titleMaterial: titles, blockVideoMaterial: [], blockImageMaterials: [] })}`;

async function goO(argv, state, { wrap } = {}) {
    const handler = withLibrary(O.platform(state), state);
    const factory = pageFactory(wrap === undefined ? handler : wrap(handler));
    const r = await runAt(argv, planEditMaterials, NAME, factory, {});
    assert.equal(factory.closed, factory.made, 'every transport that was made was closed');
    return { ...r, factory, state };
}
const overallState = (over = {}) => { const s = O.fresh(over); s.library = [V1, V2]; return s; };

test('乘方: the pair\'s entry carries the videos and titles (the multi form\'s `W` over K8), the plan-level body is the unchanged form\'s, and the read-back shows the pair\'s value', async () => {
    const state = overallState();
    const r = await goO(['--id', O.PLAN, '--product', P1, '--add-video', V1.materialId, '--title', TITLE, '--execute'], state);
    assert.equal(r.code, 0, r.err);
    assert.equal(r.factory.sent.filter((s) => s.path === O.P.update).length, 1);
    const want = O.bodyText({ entries: [O.entryText(P1, AWEME).replace(EMPTY_LISTS, listsOf([addedVideo(V1)], [addedTitle(TITLE)]))] });
    assert.equal(JSON.stringify(state.bodies[0]), want);
    assert.equal(r.json().items[0].outcome, 'VERIFIED_SUCCESS');
    assert.equal(r.json().items[0].desiredValue, `{"videos":["${V1.materialId}"],"titles":["${TITLE}"]}`);
    assert.equal(state.plans[O.PLAN].pairs[0].proceduralCreative.videoMaterial[0].videoId, V1.itemId);
    assert.doesNotMatch(r.out + r.err, new RegExp(AWEME), 'no 抖音号 id is printed');
    assert.match(r.err, /the pair's self-selected videos and titles/);
});

test('乘方: a product with several 抖音号 needs --aweme; with it the one pair changes and the others keep empty lists', async () => {
    const plan = () => O.overallPlan({ pairs: [O.pair(P1, AWEME), O.pair(P1, O.AWEME2)] });
    const none = await goO(['--id', O.PLAN, '--product', P1, '--add-video', V1.materialId, '--title', TITLE, '--execute'], overallState({ plans: { [O.PLAN]: plan() } }));
    assert.equal(none.code, 1);
    assert.match(none.json().items[0].detail, /product .* has 2 抖音号 in the plan: give the one the materials belong to with --aweme/);
    assert.equal(none.factory.sent.filter((s) => s.path === O.P.update).length, 0);
    const state = overallState({ plans: { [O.PLAN]: plan() } });
    const r = await goO(['--id', O.PLAN, '--product', P1, '--aweme', O.AWEME2, '--add-video', V1.materialId, '--title', TITLE, '--execute'], state);
    assert.equal(r.code, 0, r.err);
    assert.equal(r.json().items[0].outcome, 'VERIFIED_SUCCESS');
    const entries = state.bodies[0].orderInfo.createMultiProductsCreative;
    assert.deepEqual(entries.map((e) => e.createCreativeInfo.proceduralCreative.videoMaterial.length), [0, 1]);
    assert.equal(state.plans[O.PLAN].pairs[0].proceduralCreative.videoMaterial, undefined, 'the other pair holds nothing');
    assert.equal(state.plans[O.PLAN].pairs[1].proceduralCreative.videoMaterial.length, 1);
});

// ---------------------------------------------------------------------------------------------------------------------
// what the page's edit form keeps, and what its validator refuses beyond the title rules (the fidelity review of 2026-10-14)

test('a 抖音号 whose highest authorization is not 5 is refused for ADDING videos or titles (the page\'s loaders drop them: modules 36728 / 14866 `WM`), but taking materials off still works', async () => {
    const state = stateOf();
    const first = await go(args('--add-video', V1.materialId, '--title', TITLE, '--execute'), state);
    assert.equal(item(first).outcome, 'VERIFIED_SUCCESS');
    state.aweme = awemeInfo({ highestAuthType: 3 });
    const add = await go(args('--add-video', V2.materialId, '--title', TITLE2, '--execute'), state);
    assert.equal(add.code, 1);
    assert.match(item(add).detail, /the 抖音号's highest authorization is 3, not 5 .*the page's edit form drops library videos and every title for such a 抖音号 on load/);
    assert.equal(updatesOf(add).length, 0);
    assert.equal(add.json().reads.materials.awemeHighestAuthType, 3);
    const off = await go(args('--remove-video', V1.materialId, '--remove-title', TITLE, '--execute'), state);
    assert.equal(off.code, 0, off.err);
    assert.equal(item(off).outcome, 'VERIFIED_SUCCESS');
    // (a 抖音号 row without the key is a SCHEMA_MISMATCH of the shared by-id read, before this command's rule is reached)
    // 乘方: the pair's own 抖音号 row decides
    const oState = overallState();
    oState.awemes[AWEME] = O.awemeRow(AWEME, { highestAuthType: 3 });
    const o = await goO(['--id', O.PLAN, '--product', P1, '--add-video', V1.materialId, '--title', TITLE, '--execute'], oState);
    assert.equal(o.code, 1);
    assert.match(o.json().items[0].detail, /highest authorization is 3, not 5/);
    assert.equal(o.factory.sent.filter((s) => s.path === O.P.update).length, 0);
    assert.doesNotMatch(o.out + o.err, new RegExp(AWEME), 'no 抖音号 id is printed');
});

test('with the whitelist lowEfficiencyMaterialV2 the page refuses a product whose videos are ALL flagged low-efficiency (module 98717 `u`): the flag of a video being added is its library row\'s', async () => {
    const state = stateOf();
    state.library = [libraryRow(1, { lowEfficiency: true }), V2];
    const plain = await go(args('--add-video', libraryRow(1).materialId, '--title', TITLE, '--execute'), state);
    assert.equal(item(plain).outcome, 'VERIFIED_SUCCESS', 'without the whitelist the flag is no reason');
    const flagged = stateOf();
    flagged.library = [libraryRow(1, { lowEfficiency: true }), V2];
    flagged.whitelist.lowEfficiencyMaterialV2 = true;
    const r = await go(args('--add-video', libraryRow(1).materialId, '--title', TITLE, '--execute'), flagged);
    assert.equal(r.code, 1);
    assert.match(item(r).detail, /所有视频均为低效素材，系统评估起量困难，请更换素材/);
    assert.equal(updatesOf(r).length, 0);
    const mixed = await go(args('--add-video', `${libraryRow(1).materialId},${V2.materialId}`, '--title', TITLE, '--execute'), Object.assign(flagged, { bodies: [] }));
    assert.equal(item(mixed).outcome, 'VERIFIED_SUCCESS', 'one unflagged video lifts it');
});

test('the edited 控成本 product is marked edited and the others keep what they hold: on a plan of two products only the target\'s entry says isUserEdit true', async () => {
    const state = stateOf({ plans: { [PLAN]: formPlan({ products: [P1, P2], creatives: { [P1]: creative(P1), [P2]: creative(P2) } }) } });
    const r = await go(args('--add-video', V1.materialId, '--title', TITLE, '--execute'), state);
    assert.equal(r.code, 0, r.err);
    const entries = state.bodies[0].orderInfo.createMultiProductsCreative;
    assert.deepEqual(entries.map((e) => [e.productId, e.isUserEdit, e.createCreativeInfo.proceduralCreative.videoMaterial.length]), [[P1, true, 1], [P2, false, 0]],
        'the other product goes through K8 with empty lists, as the page sends it in 自选素材 mode');
    assert.equal(state.bodies[0].orderInfo.adUpdateInfo.uniPromDeleteAllMaterials, false);
    assert.equal(entries[0].createCreativeInfo.proceduralCreative.videoMaterial[0].productId, P1);
});

// ---------------------------------------------------------------------------------------------------------------------
// what the safety review found nothing pinned (2026-10-14): the other products' and pairs' materials, the second change on 乘方, unknown kinds, addresses of carried videos, the read-back's reach

/** A creative that already holds a video and a title in the saved shape (the materials of the earlier run of this command). */
const holding = (productId, row = V1, title = TITLE) => {
    const c = creative(productId);
    c.createCreativeInfo.proceduralCreative = { videoMaterial: [savedVideoOf(addedVideo(row, productId))], titleMaterial: [savedTitleOf(addedTitle(title))] };
    return c;
};
// a plan that holds a self-selected material reads creativeCombineType 2 (the platform sets it: seen live 2026-10-15)
const twoProducts = (creatives) => stateOf({ plans: { [PLAN]: formPlan({ products: [P1, P2], creatives, creativeCombineType: 2 }) } });
const entriesOf = (state) => Object.fromEntries(state.bodies[0].orderInfo.createMultiProductsCreative.map((e) => [e.productId, e]));

test('控成本, two products: the change goes to the TARGET product only, and the other product\'s existing video and title are sent again unchanged (both directions)', async () => {
    // A holds materials, the change is on B
    const state = twoProducts({ [P1]: holding(P1), [P2]: creative(P2) });
    const r = await go(['--id', PLAN, '--product', P2, '--add-video', V2.materialId, '--title', TITLE2, '--execute'], state);
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    const e = entriesOf(state);
    assert.deepEqual(e[P1].createCreativeInfo.proceduralCreative.videoMaterial, [carriedVideo(V1)], 'the other product keeps its video, as a saved video is sent again (no productId)');
    assert.deepEqual(e[P1].createCreativeInfo.proceduralCreative.titleMaterial, [carriedTitle(TITLE)]);
    assert.equal(e[P1].isUserEdit, false, 'and it is not marked edited');
    assert.deepEqual(e[P2].createCreativeInfo.proceduralCreative.videoMaterial, [addedVideo(V2, P2)]);
    assert.equal(e[P2].isUserEdit, true);
    assert.equal(state.bodies[0].orderInfo.adUpdateInfo.uniPromDeleteAllMaterials, false);
    assert.equal(state.plans[PLAN].creatives[P1].createCreativeInfo.proceduralCreative.videoMaterial.length, 1, 'the platform still holds A\'s video');
    // the reverse: the target holds materials, the other product is empty and stays empty
    const back = twoProducts({ [P1]: holding(P1), [P2]: creative(P2) });
    const r2 = await go(args('--add-video', V2.materialId, '--title', TITLE2, '--execute'), back);
    assert.equal(r2.code, 0, r2.err);
    const e2 = entriesOf(back);
    assert.deepEqual(e2[P1].createCreativeInfo.proceduralCreative.videoMaterial, [carriedVideo(V1), addedVideo(V2)]);
    assert.deepEqual(e2[P2].createCreativeInfo.proceduralCreative.videoMaterial, [], 'the other product goes through K8 with empty lists');
    // taking the target\'s materials off while the other product keeps its own: the form stays in 自选素材 mode
    const keep = twoProducts({ [P1]: holding(P1), [P2]: holding(P2, V2, TITLE2) });
    const r3 = await go(args('--remove-video', V1.materialId, '--remove-title', TITLE, '--execute'), keep);
    assert.equal(r3.code, 0, r3.err);
    assert.equal(keep.bodies[0].orderInfo.adUpdateInfo.uniPromDeleteAllMaterials, false, 'one product still holds materials: the type stays 自选素材');
    assert.equal(entriesOf(keep)[P2].createCreativeInfo.proceduralCreative.videoMaterial.length, 1);
    assert.equal(keep.plans[PLAN].creatives[P2].createCreativeInfo.proceduralCreative.videoMaterial.length, 1);
});

test('乘方: a second change carries the pair\'s saved video and title, and another pair\'s materials are sent again unchanged', async () => {
    const plan = () => O.overallPlan({ pairs: [O.pair(P1, AWEME), O.pair(P1, O.AWEME2)] });
    const state = overallState({ plans: { [O.PLAN]: plan() } });
    const first = await goO(['--id', O.PLAN, '--product', P1, '--aweme', AWEME, '--add-video', V1.materialId, '--title', TITLE, '--execute'], state);
    assert.equal(first.json().items[0].outcome, 'VERIFIED_SUCCESS');
    const second = await goO(['--id', O.PLAN, '--product', P1, '--aweme', O.AWEME2, '--add-video', V2.materialId, '--title', TITLE2, '--execute'], state);
    assert.equal(second.code, 0, second.err);
    assert.equal(second.json().items[0].outcome, 'VERIFIED_SUCCESS');
    const [a, b] = state.bodies[1].orderInfo.createMultiProductsCreative;
    assert.deepEqual(a.createCreativeInfo.proceduralCreative.videoMaterial, [carriedVideo(V1)], 'the first pair keeps its video, sent again as a saved one');
    assert.deepEqual(a.createCreativeInfo.proceduralCreative.titleMaterial, [carriedTitle(TITLE)]);
    assert.deepEqual(b.createCreativeInfo.proceduralCreative.videoMaterial, [addedVideo(V2)]);
    // a third change on the first pair: the video it holds and the one it gets are both there, in that order
    const third = await goO(['--id', O.PLAN, '--product', P1, '--aweme', AWEME, '--add-video', V2.materialId, '--execute'], state);
    assert.equal(third.code, 0, third.err);
    assert.deepEqual(state.bodies[2].orderInfo.createMultiProductsCreative[0].createCreativeInfo.proceduralCreative.videoMaterial, [carriedVideo(V1), addedVideo(V2)]);
    // and taking the video off the pair: its title goes with it only when asked
    const off = await goO(['--id', O.PLAN, '--product', P1, '--aweme', AWEME, '--remove-video', `${V1.materialId},${V2.materialId}`, '--remove-title', TITLE, '--execute'], state);
    assert.equal(off.code, 0, off.err);
    assert.deepEqual(state.bodies[3].orderInfo.createMultiProductsCreative[0].createCreativeInfo.proceduralCreative.videoMaterial, []);
    assert.deepEqual(state.bodies[3].orderInfo.createMultiProductsCreative[1].createCreativeInfo.proceduralCreative.videoMaterial, [carriedVideo(V2)], 'the other pair is untouched');
});

test('a creative that holds a kind of material this tool does not know (a promotion card, an atlas) is refused on both forms: the whole-form request would drop it', async () => {
    const odd = () => { const c = creative(P1); c.createCreativeInfo.proceduralCreative = { promotionCardMaterial: { materialId: '7' }, atlasMaterial: ['x'], videoMaterial: [], imageMaterial: [], titleMaterial: [] }; return c; };
    const r = await go(args('--add-video', V1.materialId, '--title', TITLE, '--execute'), Object.assign(fresh({ plans: { [PLAN]: formPlan({ creatives: { [P1]: odd() } }) } }), { library: [V1] }));
    assert.equal(r.code, 1);
    assert.match(item(r).detail, /material of a kind this tool does not know \(atlasMaterial, promotionCardMaterial\)/);
    assert.equal(updatesOf(r).length, 0);
    // an EMPTY unknown key is no material
    const empty = () => { const c = creative(P1); c.createCreativeInfo.proceduralCreative = { promotionCardMaterial: null, atlasMaterial: [], extra: {} }; return c; };
    const ok = await go(args('--add-video', V1.materialId, '--title', TITLE, '--execute'), Object.assign(fresh({ plans: { [PLAN]: formPlan({ creatives: { [P1]: empty() } }) } }), { library: [V1] }));
    assert.equal(updatesOf(ok).length, 1, 'an empty unknown key is no material: the update is sent (what the fake\'s platform keeps of the empty keys is not this test\'s question)');
    assert.doesNotMatch(item(ok).detail ?? '', /does not know/);
    // 乘方: the pair's entry
    const oPlan = O.overallPlan({ pairs: [O.pair(P1, AWEME, { proceduralCreative: { promotionCardMaterial: { materialId: '7' } } })] });
    const o = await goO(['--id', O.PLAN, '--product', P1, '--add-video', V1.materialId, '--title', TITLE, '--execute'], overallState({ plans: { [O.PLAN]: oPlan } }));
    assert.equal(o.code, 1);
    assert.match(o.json().items[0].detail, /material of a kind this tool does not know \(promotionCardMaterial\)/);
    assert.equal(o.factory.sent.filter((s) => s.path === O.P.update).length, 0);
    assert.doesNotMatch(o.out + o.err, new RegExp(AWEME));
});

test('a 乘方 pair that holds images, homepage videos, 星选 videos or dynamic titles is refused too — nothing is silently dropped', async () => {
    for (const [proc, words] of [
        [{ imageMaterial: [{ imageMode: 3 }] }, /1 image or 图文 material\(s\)/],
        [{ videoMaterial: [{ ...savedVideoOf(addedVideo(V1)), itemSource: 1 }] }, /itemSource 1/],
        [{ videoMaterial: [{ ...savedVideoOf(addedVideo(V1)), starTraffic: 1 }] }, /starTraffic 1/],
        [{ titleMaterial: [{ title: TITLE, isDynamic: true }] }, /dynamic words/],
    ]) {
        const oPlan = O.overallPlan({ pairs: [O.pair(P1, AWEME, { proceduralCreative: proc })] });
        const o = await goO(['--id', O.PLAN, '--product', P1, '--add-video', V1.materialId, '--title', TITLE, '--execute'], overallState({ plans: { [O.PLAN]: oPlan } }));
        assert.equal(o.code, 1, JSON.stringify(Object.keys(proc)));
        assert.match(o.json().items[0].detail, words);
        assert.match(o.json().items[0].detail, /the creative entry of pair <digits>:<digits> holds self-selected materials this tool does not carry/);
        assert.equal(o.factory.sent.filter((s) => s.path === O.P.update).length, 0);
    }
});

test('a carried video\'s saved cover is printed with no address whatever keys the platform kept in it, and a materialId JSON cannot hold exactly is refused instead of being rounded', async () => {
    const state = stateOf();
    await go(args('--add-video', V1.materialId, '--title', TITLE, '--execute'), state);
    const held = state.plans[PLAN].creatives[P1].createCreativeInfo.proceduralCreative.videoMaterial[0];
    Object.assign(held.coverImage, { url: 'https://example.invalid/SIGNEDSECRET/cover.jpg', uri: 'tos-cn-p-0000/SIGNEDSECRET', urlList: ['https://example.invalid/SIGNEDSECRET/a.jpg'], extra: { deeper: 'SIGNEDSECRET' } });
    const preview = await go(args('--add-video', V2.materialId, '--title', TITLE2), state);
    assert.equal(preview.code, 0, preview.err);
    assert.doesNotMatch(preview.out + preview.err, /SIGNEDSECRET|example\.invalid|tos-cn-p/, 'no address in the preview');
    assert.match(preview.out, /<not printed: an address>/);
    assert.match(preview.out, /"width": 720/, 'the numbers of the cover stay');
    const run = await go(args('--add-video', V2.materialId, '--title', TITLE2, '--execute'), state);
    assert.doesNotMatch(run.out + run.err, /SIGNEDSECRET|example\.invalid|tos-cn-p/, 'no address in the executed result either');
    // an id above 2^53 that arrived as a JSON number has been rounded: the video is not carried
    const rounded = stateOf();
    await go(args('--add-video', V1.materialId, '--title', TITLE, '--execute'), rounded);
    rounded.plans[PLAN].creatives[P1].createCreativeInfo.proceduralCreative.videoMaterial[0].materialId = 1000000000000000101;
    const r = await go(args('--add-video', V2.materialId, '--execute'), rounded);
    assert.equal(r.code, 1);
    assert.match(item(r).detail, /a video whose materialId is int, which cannot be read exactly/);
    assert.equal(updatesOf(r).length, 0, 'the refused run sent no update');
});

test('the read-back sets aside ONLY what the command writes: a platform that also turns hideInAweme off on the target creative is reported as a side effect, not as success', async () => {
    const r = await go(args('--add-video', V1.materialId, '--title', TITLE, '--execute'), Object.assign(stateOf(), { write: 'normalize' }));
    assert.equal(item(r).outcome, 'CHANGED_WITH_SIDE_EFFECT');
    assert.ok(r.json().readBack.unexpected.some((p) => p.endsWith('creativeSetting.hideInAweme')), JSON.stringify(r.json().readBack.unexpected));
    // and the effect note follows what was sent: taking the last materials off sends uniPromDeleteAllMaterials TRUE, and says so
    const state = stateOf();
    await go(args('--add-video', V1.materialId, '--title', TITLE, '--execute'), state);
    const off = await go(args('--remove-video', V1.materialId, '--remove-title', TITLE, '--execute'), state);
    assert.match(off.err, /this request also sends uniPromDeleteAllMaterials true/);
    assert.doesNotMatch(off.err, /uniPromDeleteAllMaterials false/);
});

test('--aweme is refused on a 全域 plan, and a title the page\'s own rules refuse never reaches the platform\'s text check', async () => {
    const r = await go(args('--aweme', AWEME, '--add-video', V1.materialId, '--title', TITLE, '--execute'), stateOf());
    assert.equal(r.code, 1);
    assert.match(item(r).detail, /--aweme is for 乘方 plans/);
    assert.equal(updatesOf(r).length, 0);
    const state = stateOf();
    const checks = [];
    const wrapped = await go(args('--add-video', V1.materialId, '--title', '短', '--title', TITLE, '--execute'), state, { wrap: (h) => (req) => { if (req.url.pathname === P.checkText) checks.push(req.url.searchParams.get('text')); return h(req); } });
    assert.equal(wrapped.code, 1);
    // the plan's own name is checked once, and only the title that passes the page's rules is checked after it
    assert.deepEqual(checks.filter((x) => x !== '测试计划A'), [TITLE]);
});

// ---------------------------------------------------------------------------------------------------------------------
// what the first real run showed (2026-10-15): the platform's own consequences of a self-selected material

test('the platform sets adDetailInfo.creativeCombineType itself when the plan\'s first self-selected material is added and its last is taken off: that path — and only then — is set aside by the read-back', async () => {
    const state = stateOf();
    const first = await go(args('--add-video', V1.materialId, '--title', TITLE, '--execute'), state);
    assert.equal(first.code, 0, first.err);
    assert.equal(item(first).outcome, 'VERIFIED_SUCCESS');
    assert.equal(state.plans[PLAN].creativeCombineType, 2, '0 -> 2, as seen live');
    assert.ok(first.json().readBack.intended.includes('adDetailInfo.creativeCombineType'), JSON.stringify(first.json().readBack.intended));
    assert.equal(first.json().readBack.unexpectedCount, 0);
    assert.match(first.err, /sets adDetailInfo\.creativeCombineType itself/);
    // a change that keeps the plan holding materials does not flip it: the path is not intended, and a platform that moves it anyway has a side effect
    const second = await go(args('--title', TITLE2, '--execute'), state);
    assert.equal(item(second).outcome, 'VERIFIED_SUCCESS');
    assert.equal(second.json().readBack.intended.includes('adDetailInfo.creativeCombineType'), false);
    assert.doesNotMatch(second.err, /sets adDetailInfo\.creativeCombineType itself/);
    const third = await go(args('--title', '这是第三个测试创意标题', '--execute'), Object.assign(state, { detailPatch: (data) => { data.adDetailInfo.creativeCombineType = 7; } }));
    assert.equal(third.code, 1);
    assert.equal(item(third).outcome, 'CHANGED_WITH_SIDE_EFFECT');
    assert.deepEqual(third.json().readBack.unexpected, ['adDetailInfo.creativeCombineType']);
});

test('taking the last materials off flips creativeCombineType back (an ASSUMPTION: only 0 -> 2 was seen) and that, too, is the platform\'s own and set aside', async () => {
    const state = stateOf();
    await go(args('--add-video', V1.materialId, '--title', TITLE, '--execute'), state);
    const r = await go(args('--remove-video', V1.materialId, '--remove-title', TITLE, '--execute'), state);
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.equal(state.plans[PLAN].creativeCombineType, 0);
    assert.ok(r.json().readBack.intended.includes('adDetailInfo.creativeCombineType'));
    assert.match(r.err, /sets adDetailInfo\.creativeCombineType itself/);
});

test('a saved video is told by the LIBRARY id the platform keeps as legoMid, not by the materialId it makes for the plan\'s reference: the value, "already there" and the removal all go by it (and by the Vid or the saved materialId)', async () => {
    const state = stateOf();
    await go(args('--add-video', V1.materialId, '--title', TITLE, '--execute'), state);
    const saved = state.plans[PLAN].creatives[P1].createCreativeInfo.proceduralCreative.videoMaterial[0];
    assert.equal(saved.legoMid, V1.materialId);
    assert.notEqual(saved.materialId, V1.materialId, 'the platform made an id of its own');
    const preview = await go(args('--add-video', V1.materialId, '--title', TITLE2), state);
    assert.equal(item(preview).currentValue, valueText([V1.materialId], [TITLE]));
    assert.equal(item(preview).desiredValue, valueText([V1.materialId], [TITLE, TITLE2]));
    assert.match(preview.json().notes.join(' '), /already on the product, nothing to add for video/);
    // every name of the saved video takes it off
    for (const id of [V1.materialId, V1.itemId, saved.materialId]) {
        const held = stateOf({ plans: { [PLAN]: formPlan({ creatives: { [P1]: holding(P1) }, creativeCombineType: 2 }) } });
        const r = await go(args('--remove-video', id, '--remove-title', TITLE, '--execute'), held);
        assert.equal(r.code, 0, `${id}: ${r.err}`);
        assert.equal(item(r).outcome, 'VERIFIED_SUCCESS', id);
        assert.deepEqual(held.plans[PLAN].creatives[P1].createCreativeInfo.proceduralCreative, {}, id);
    }
});

test('乘方: the same — the first addition flips creativeCombineType and the read-back sets it aside; the pair\'s saved video is told by its legoMid', async () => {
    const state = overallState({ plans: { [O.PLAN]: O.overallPlan({ pairs: [O.pair(P1, AWEME)] }) } });
    const first = await goO(['--id', O.PLAN, '--product', P1, '--add-video', V1.materialId, '--title', TITLE, '--execute'], state);
    assert.equal(first.code, 0, first.err);
    assert.equal(first.json().items[0].outcome, 'VERIFIED_SUCCESS');
    assert.equal(state.plans[O.PLAN].creativeCombineType, 2);
    assert.ok(first.json().readBack.intended.includes('adDetailInfo.creativeCombineType'), JSON.stringify(first.json().readBack.intended));
    const second = await goO(['--id', O.PLAN, '--product', P1, '--remove-video', V1.materialId, '--remove-title', TITLE, '--execute'], state);
    assert.equal(second.code, 0, second.err);
    assert.equal(second.json().items[0].outcome, 'VERIFIED_SUCCESS');
    assert.equal(state.plans[O.PLAN].creativeCombineType, 0);
});

/**
 * A platform that signs the addresses of a saved video anew on every read of the plan — the cover's webUrl and the file's address (playResource.urlList[0]) — as the live one does (2026-10-15: two reads
 * of one plan differed in these two paths and nowhere else). One counter for the whole test, so no two reads agree.
 */
const resigning = () => {
    let n = 0;
    return (h) => async (req) => {
        const out = await h(req);
        if (![P.adDetail, O.P.sectional].includes(req.url.pathname) || out === null || typeof out !== 'object' || out.data === undefined) return out;
        const copy = structuredClone(out);
        n += 1;
        for (const c of copy.data?.adDetailInfo?.createMultiProductsCreative ?? []) {
            for (const v of c.createCreativeInfo?.proceduralCreative?.videoMaterial ?? []) {
                v.coverImage.webUrl = `${v.coverImage.webUrl}?sig=${n}`;
                v.playResource.urlList[0] = `${v.playResource.urlList[0]}?sig=${n}`;
            }
        }
        return copy;
    };
};

test('the platform signs the addresses of a saved video anew on every read: the freshness check before the send and the read-back look past them (the second change of the first real run was refused as "the plan changed after it was read")', async () => {
    const state = stateOf();
    const wrap = resigning();
    const first = await go(args('--add-video', V1.materialId, '--title', TITLE, '--execute'), state, { wrap });
    assert.equal(item(first).outcome, 'VERIFIED_SUCCESS');
    const second = await go(args('--title', TITLE2, '--execute'), state, { wrap });
    assert.equal(second.code, 0, second.err);
    assert.equal(item(second).outcome, 'VERIFIED_SUCCESS');
    assert.equal(updatesOf(second).length, 1, 'the update was sent');
    assert.equal(second.json().readBack.unexpectedCount, 0);
    // the entry sent carries the saved video as the page's load gives it (the address of THIS read), nothing else of it changes
    const sent = state.bodies[1].orderInfo.createMultiProductsCreative[0].createCreativeInfo.proceduralCreative;
    assert.equal(sent.videoMaterial.length, 1);
    assert.equal(sent.videoMaterial[0].videoId, V1.itemId);
    assert.deepEqual(sent.titleMaterial.map((t) => t.title), [TITLE, TITLE2]);
    // what a platform that really moves a setting between the reads does is still refused: another writer changed the budget
    const moved = stateOf();
    await go(args('--add-video', V1.materialId, '--title', TITLE, '--execute'), moved, { wrap });
    const r = await go(args('--title', TITLE2, '--execute'), Object.assign(moved, { onDetail: (id, n) => { if (n === 2) moved.plans[id].budget = '40000000'; } }), { wrap });
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'STATE_CONFLICT');
    assert.equal(updatesOf(r).length, 0);
});

test('乘方: the same — a saved video\'s signed addresses change on every read of the plan and the second change is neither refused nor called a side effect', async () => {
    const state = overallState({ plans: { [O.PLAN]: O.overallPlan({ pairs: [O.pair(P1, AWEME)] }) } });
    const wrap = resigning();
    const first = await goO(['--id', O.PLAN, '--product', P1, '--add-video', V1.materialId, '--title', TITLE, '--execute'], state, { wrap });
    assert.equal(first.json().items[0].outcome, 'VERIFIED_SUCCESS');
    const second = await goO(['--id', O.PLAN, '--product', P1, '--title', TITLE2, '--execute'], state, { wrap });
    assert.equal(second.code, 0, second.err);
    assert.equal(second.json().items[0].outcome, 'VERIFIED_SUCCESS');
    assert.equal(second.factory.sent.filter((x) => x.path === O.P.update).length, 1);
    assert.equal(second.json().readBack.unexpectedCount, 0);
});
