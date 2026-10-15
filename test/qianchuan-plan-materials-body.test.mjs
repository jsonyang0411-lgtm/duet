import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    MATERIALS_MAX_MULTI, MATERIALS_MAX_SINGLE, TITLE_MAX, TITLE_MIN, TITLES_MAX, kindOf, libraryVideoModel, materialsReasons, savedMaterialsOf, savedTitleModel, savedVideoModel, selfSelectedOf,
    titleEntryOf, titleLength, titleProblem, videoEntryOf,
} from '../src/commands/qianchuan/plan-materials-body.mjs';
import { libraryRow, planMaterialId, savedTitleOf, savedVideoOf, titleMaterialId } from './qianchuan-edit-form-helpers.mjs';

// The self-selected materials of a plan's creative (plan-materials-body.mjs): the conversions of the page's modules 89841 `K8`, 14037 `h` and the picker's row converter, and the page's validator
// (module 98717 `Er`) in its words. Every id, name and number here is made up.

const TITLE = '这是一个测试创意标题';
const SOURCE = libraryRow(1);

test('the page\'s title length (module 61111 `E_`): a Chinese character (or ！，。；：（）？) counts 1, any other character 0.5, rounded up; an ordinary title is 5 to 55', () => {
    assert.equal(titleLength('测试标题'), 4);
    assert.equal(titleLength('abcde'), 3);
    assert.equal(titleLength('测试abc'), 4);
    assert.equal(titleLength('测试，。'), 4);
    assert.equal(titleLength(''), 0);
    assert.equal(titleLength(undefined), 0);
    assert.deepEqual([TITLE_MIN, TITLE_MAX, TITLES_MAX], [5, 55, 30]);
    assert.equal(titleProblem(TITLE), '');
    assert.equal(titleProblem('一二三四五'), '', 'five Chinese characters is the least');
    assert.equal(titleProblem('一二三四'), '限制5-55个字，请正确输入');
    assert.equal(titleProblem('一'.repeat(55)), '');
    assert.equal(titleProblem('一'.repeat(56)), '限制5-55个字，请正确输入');
    assert.equal(titleProblem('abcdefghi'), '', 'nine letters count 5');
    assert.equal(titleProblem('abcdefgh'), '限制5-55个字，请正确输入', 'eight letters count 4');
    assert.equal(titleProblem(''), '请输入5-55个字的创意标题');
    assert.equal(titleProblem('   '), '请输入5-55个字的创意标题');
    assert.equal(titleProblem(undefined), '请输入5-55个字的创意标题');
    assert.equal(titleProblem(`${TITLE}😀`), '不支持输入emoji表情');
    assert.match(titleProblem(`${TITLE}{词包}`), /关键词通配符标识\{##\}和动态词包标识\{\}不允许作为标题内容出现/);
    assert.match(titleProblem(`${TITLE}}`), /不允许作为标题内容出现/);
});

test('a library row is the picker\'s model (index~100 @4650): the Vid is itemId, the cover is imageUrl, the file address is videoUrl.urlList[0], the image mode is the row\'s or derived from its size', () => {
    const r = libraryVideoModel(SOURCE);
    assert.deepEqual(r.model, {
        videoId: SOURCE.itemId, materialId: SOURCE.materialId, imageMode: 15, playUrl: SOURCE.videoUrl.urlList[0], productId: undefined, lowEfficiency: false,
        coverImage: { webUrl: SOURCE.imageUrl.urlList[0], webUri: SOURCE.imageUrl.uri, width: 720, height: 1280 }, generateMode: undefined, title: undefined,
    });
    assert.equal(libraryVideoModel(SOURCE, { productId: '3600000000000000011' }).model.productId, '3600000000000000011', 'the product the dialog was opened for (the picker\'s model, module 17874)');
    assert.equal(libraryVideoModel(libraryRow(2, { lowEfficiency: true })).model.lowEfficiency, true);
    assert.equal(libraryVideoModel(libraryRow(2, { imageMode: undefined, width: 1280, height: 720 })).model.imageMode, 5, 'landscape: 5');
    assert.equal(libraryVideoModel(libraryRow(2, { imageMode: undefined, width: 720, height: 1280 })).model.imageMode, 15, 'portrait: 15');
    assert.equal(libraryVideoModel(libraryRow(2, { imageUrl: { ...SOURCE.imageUrl, width: 0, height: undefined } })).model.coverImage.width, 720, 'a cover without its own size takes the row\'s');
    assert.equal(libraryVideoModel(libraryRow(2, { videoUrl: undefined })).model.playUrl, undefined, 'no file address: the entry carries an empty uri');
    for (const [over, words] of [
        [{ itemId: undefined }, /itemId is undefined, not text/], [{ itemId: '' }, /itemId is text\(0\)/], [{ materialId: 'x' }, /materialId is text\(1\), not digits/], [{ materialId: undefined }, /materialId is undefined/],
        [{ imageUrl: undefined }, /no cover image/], [{ imageUrl: { uri: 'x', urlList: [] } }, /urlList\[0\] is undefined/], [{ imageMode: undefined, width: undefined, height: undefined }, /neither an imageMode/],
    ]) assert.match(libraryVideoModel(libraryRow(2, over)).unsupported, words, JSON.stringify(Object.keys(over)));
    assert.match(libraryVideoModel(null).unsupported, /null, not an object/);
    assert.doesNotMatch(JSON.stringify(libraryVideoModel(libraryRow(2, { itemId: undefined }))), /example\.invalid|tos-cn-p/, 'a reason names kinds, never a value');
});

test('the entries are `K8`\'s (module 89841): a video { coverImage, videoId, imageMode, materialID, [productId], teaParams: { uri: the file address without its scheme } }, a title { title, isDynamic false, usedWordList [], materialSceneType 0 }', () => {
    const PRODUCT = '3600000000000000011';
    // written out by hand, in the order of `a` of module 89841 (coverImage, videoId, imageMode, materialID, productId, teaParams): NOT built with the code under test
    const literal = (productId) => `{"coverImage":{"webUrl":"${SOURCE.imageUrl.urlList[0]}","webUri":"${SOURCE.imageUrl.uri}","width":720,"height":1280},"videoId":"${SOURCE.itemId}","imageMode":15,"materialID":"${SOURCE.materialId}"`
        + `${productId ? `,"productId":"${productId}"` : ''},"teaParams":{"uri":"${SOURCE.videoUrl.urlList[0].replace(/^https:\/\//, '')}"}}`;
    assert.equal(JSON.stringify(videoEntryOf(libraryVideoModel(SOURCE, { productId: PRODUCT }).model)), literal(PRODUCT), 'a video just picked carries the product the dialog was opened for');
    assert.equal(JSON.stringify(videoEntryOf(libraryVideoModel(SOURCE).model)), literal(null), 'without a product the key is dropped as an undefined one: generateMode and the other undefined keys gone');
    assert.equal(JSON.stringify(titleEntryOf({ title: TITLE })), JSON.stringify({ title: TITLE, isDynamic: false, usedWordList: [], materialSceneType: 0 }));
    assert.equal(JSON.stringify(titleEntryOf({ title: TITLE, materialId: '77', generateMode: 1 })), JSON.stringify({ title: TITLE, isDynamic: false, usedWordList: [], generateMode: 1, materialID: '77', materialSceneType: 0 }));
    const both = selfSelectedOf({ videos: [libraryVideoModel(SOURCE).model], titles: [{ title: TITLE }] });
    assert.deepEqual(Object.keys(both), ['videoMaterial', 'imageMaterial', 'titleMaterial']);
    assert.deepEqual(both.imageMaterial, []);
    assert.deepEqual(selfSelectedOf({}), { videoMaterial: [], imageMaterial: [], titleMaterial: [] });
});

test('a SAVED video goes back through the page\'s load (module 14037 `h`, mode edit) and K8 as the page sends it: the saved cover as it is, materialID the saved materialId (the platform\'s own id), no productId — the round trip the unchanged form relies on', () => {
    const sent = videoEntryOf(libraryVideoModel(SOURCE).model);
    const saved = savedVideoOf(sent);
    // the saved shape SEEN LIVE (2026-10-15): the platform makes a materialId of its own for the plan's reference and keeps the library's as legoMid; the cover comes back with texts
    assert.equal(saved.legoMid, SOURCE.materialId);
    assert.notEqual(saved.materialId, SOURCE.materialId);
    assert.deepEqual(saved.coverImage, { height: '1280', width: '720', webUri: SOURCE.imageUrl.uri, webUrl: SOURCE.imageUrl.urlList[0] });
    const back = savedVideoModel(saved);
    assert.equal(back.model.legoMid, SOURCE.materialId, 'the library id is the identity of a saved video');
    // written out by hand: NOT built with the code under test
    assert.equal(JSON.stringify(videoEntryOf(back.model)),
        `{"coverImage":{"height":"1280","width":"720","webUri":"${SOURCE.imageUrl.uri}","webUrl":"${SOURCE.imageUrl.urlList[0]}"},"videoId":"${SOURCE.itemId}","imageMode":15,"materialID":"${planMaterialId(SOURCE.materialId)}",`
        + `"teaParams":{"uri":"${SOURCE.videoUrl.urlList[0].replace(/^https:\/\//, '')}"}}`);
    // a video that was sent WITH its product comes back from the platform as the page's own load reads it (module 14037 `h`: no productId for a library video): the carried entry has none
    const sentWithProduct = videoEntryOf(libraryVideoModel(SOURCE, { productId: '3600000000000000011' }).model);
    assert.equal(sentWithProduct.productId, '3600000000000000011');
    assert.equal(Object.hasOwn(videoEntryOf(savedVideoModel(savedVideoOf(sentWithProduct)).model), 'productId'), false);
    // a generateMode the platform kept comes back, as the page's edit mode keeps it
    const withMode = savedVideoModel({ ...saved, generateMode: 0 });
    assert.equal(videoEntryOf(withMode.model).generateMode, 0);
    // no materialId in the saved entry: the video is told by its legoMid, else its Vid
    const noId = savedVideoModel({ ...saved, materialId: undefined });
    assert.equal(noId.model.materialId, undefined);
    assert.equal(noId.model.legoMid, SOURCE.materialId);
    assert.equal(Object.hasOwn(videoEntryOf(noId.model), 'materialID'), false);
    // a legoMid JSON cannot hold exactly (a number above 2^53) or none at all is no identity, and no reason to refuse the video: it is never sent
    assert.equal(savedVideoModel({ ...saved, legoMid: 1000000000000000101 }).model.legoMid, undefined);
    assert.equal(savedVideoModel({ ...saved, legoMid: undefined }).model.legoMid, undefined);
    assert.equal(savedVideoModel({ ...saved, legoMid: 1000000000000000101 }).unsupported, undefined);
    // an image mode the platform did not keep is derived from the cover, as `h` does
    assert.equal(savedVideoModel({ ...saved, imageMode: undefined }).model.imageMode, 15);
    assert.equal(savedVideoModel({ ...saved, imageMode: undefined, coverImage: { ...saved.coverImage, width: 1280, height: 720 } }).model.imageMode, 5);
});

test('a saved video this tool does not carry unchanged is refused by the page\'s OWN tests only (module 14037 `h`): itemSource 1, starTraffic 1, unknownMaterialSource 6, a refAuthorId — with the KEY that says so, never a value', () => {
    const saved = savedVideoOf(videoEntryOf(libraryVideoModel(SOURCE).model));
    for (const [over, words] of [
        [{ itemSource: 1 }, /itemSource 1/], [{ starTraffic: 1 }, /starTraffic 1/], [{ unknownMaterialSource: 6 }, /unknownMaterialSource 6/], [{ refAuthorId: '5' }, /refAuthorId/],
        [{ videoId: undefined }, /videoId is undefined, not text/], [{ coverImage: undefined }, /coverImage is undefined, not an object/],
    ]) {
        const r = savedVideoModel({ ...saved, ...over });
        assert.match(r.unsupported, words, JSON.stringify(over));
        assert.doesNotMatch(r.unsupported, /7700000000000000001/, 'no value');
    }
    // what the page carries as a plain video is carried, whatever else the platform wrote: another itemSource or unknownMaterialSource, an empty userInfo, awemeItemId without itemSource 1, refAuthorId 0
    for (const over of [{ itemSource: 45 }, { itemSource: 0 }, { unknownMaterialSource: 101 }, { unknownMaterialSource: 0 }, { userInfo: {} }, { awemeItemId: '0' }, { awemeItemId: '7700000000000000001' },
        { refAuthorId: '0' }, { refAuthorId: '' }, { starTraffic: 0 }, { starTraffic: null }, { isCrossAccountVideo: false }, { businessType: undefined }]) {
        assert.ok(savedVideoModel({ ...saved, ...over }).model, JSON.stringify(over));
        assert.equal(JSON.stringify(videoEntryOf(savedVideoModel({ ...saved, ...over }).model)), JSON.stringify(videoEntryOf(savedVideoModel(saved).model)), `${JSON.stringify(over)}: the entry is the plain video's`);
    }
    assert.match(savedVideoModel('x').unsupported, /text\(1\), not an object/);
});

test('a saved title is carried when it is an ordinary one; dynamic words, another title type and a title tied to an 抖音号 video are refused', () => {
    // the saved shape SEEN LIVE: { isDynamic false, materialId (the platform's own id), title }
    const saved = savedTitleOf(titleEntryOf({ title: TITLE }));
    assert.deepEqual(Object.keys(saved), ['isDynamic', 'materialId', 'title']);
    assert.deepEqual(savedTitleModel(saved).model, { title: TITLE, materialId: titleMaterialId(TITLE), generateMode: undefined });
    // sent again as the page sends a saved title: with the saved materialId as materialID (written out by hand)
    assert.equal(JSON.stringify(titleEntryOf(savedTitleModel(saved).model)), JSON.stringify({ title: TITLE, isDynamic: false, usedWordList: [], materialID: titleMaterialId(TITLE), materialSceneType: 0 }));
    assert.equal(savedTitleModel({ ...saved, materialId: 88, generateMode: 1 }).model.materialId, '88');
    for (const [over, words] of [
        [{ isDynamic: true }, /dynamic words/], [{ usedWordList: [{ wordId: 1 }] }, /dynamic words/], [{ materialSceneType: 1 }, /type 1/], [{ materialSceneType: 2 }, /type 2/], [{ awemeItemId: '7700000000000000001' }, /抖音号 video/],
        [{ title: undefined }, /title is undefined, not text/],
    ]) assert.match(savedTitleModel({ ...saved, ...over }).unsupported, words, JSON.stringify(over));
    assert.match(savedTitleModel(3).unsupported, /int, not an object/);
});

test('savedMaterialsOf: a creative\'s videos and titles as models, and what it holds that is not carried', () => {
    const sent = videoEntryOf(libraryVideoModel(SOURCE).model);
    const creative = { videoMaterial: [savedVideoOf(sent)], imageMaterial: [], titleMaterial: [savedTitleOf(titleEntryOf({ title: TITLE }))] };
    const held = savedMaterialsOf(creative);
    assert.equal(held.videos.length, 1);
    assert.equal(held.titles.length, 1);
    assert.deepEqual(held.unsupported, []);
    assert.deepEqual(savedMaterialsOf({ videoMaterial: [], imageMaterial: [], titleMaterial: [] }), { videos: [], titles: [], unsupported: [] });
    const odd = savedMaterialsOf({ videoMaterial: [{ ...savedVideoOf(sent), itemSource: 1 }], imageMaterial: [{ imageMode: 3 }], titleMaterial: [{ title: 'x', isDynamic: true }] });
    assert.equal(odd.videos.length + odd.titles.length, 0);
    assert.equal(odd.unsupported.length, 3);
    assert.match(odd.unsupported.join(' | '), /1 image or 图文 material\(s\).*itemSource 1.*dynamic words/);
});

test('materialsReasons is the page\'s validator (module 98717 `Er`) in its words: a title with a video and a video with a title, no repeats, the limits, a title that fits', () => {
    const v = (n) => ({ videoId: `vid${n}`, materialId: String(n) });
    const t = (title) => ({ title });
    const reasons = (videos, titles, limit = MATERIALS_MAX_SINGLE) => materialsReasons({ videos, titles }, { limit });
    assert.deepEqual(reasons([v(1)], [t(TITLE)]), []);
    assert.deepEqual(reasons([], []), [], 'nothing at all is fine: a plan with no self-selected material');
    assert.match(reasons([v(1)], []).join(), /至少需要包含一个标题/);
    assert.match(reasons([], [t(TITLE)]).join(), /至少需要包含一个非抖音主页视频或非抖音主页图文/);
    assert.match(reasons([v(1), v(1)], [t(TITLE)]).join(), /智能创意中包括重复使用的视频素材，请删除相同的素材/);
    assert.match(reasons([v(1), v(2)], [t(TITLE), t(TITLE)]).join(), /有 2 个标题\/商品卡标题重复，请删除重复标题/);
    assert.match(reasons([v(1), v(2), v(3)], [t(TITLE)], 2).join(), /素材个数达到上限2个，请删除多余的素材/);
    assert.deepEqual(reasons([v(1), v(2), v(3)], [t(TITLE)], null), [], 'no limit with the whitelist uni_material_unlimited');
    assert.match(reasons([v(1)], Array.from({ length: 31 }, (_, i) => t(`${TITLE}${i}`))).join(), /标题个数达到上限30个/);
    assert.match(reasons([v(1)], [t('短')]).join(), /创意标题不合格：限制5-55个字，请正确输入/);
    assert.deepEqual([MATERIALS_MAX_SINGLE, MATERIALS_MAX_MULTI], [500, 100]);
    // module 98717 `u`: with the whitelist lowEfficiencyMaterialV2 a product whose videos are ALL flagged low-efficiency is refused; one unflagged video (or a video whose flag is unknown) lifts it
    const low = (n) => ({ ...v(n), lowEfficiency: true });
    assert.match(reasons([low(1)], [t(TITLE)]).join(), /^$/, 'without the whitelist the flag is no reason');
    const withFlag = (videos) => materialsReasons({ videos, titles: [t(TITLE)] }, { limit: MATERIALS_MAX_SINGLE, lowEfficiencyV2: true });
    assert.deepEqual(withFlag([low(1), low(2)]), ['所有视频均为低效素材，系统评估起量困难，请更换素材']);
    assert.deepEqual(withFlag([low(1), v(2)]), []);
    assert.deepEqual(withFlag([low(1), { ...v(2), lowEfficiency: undefined }]), [], 'a carried video\'s flag is unknown: not flagged');
});

test('kindOf says the kind and the length, never the value', () => {
    assert.deepEqual([kindOf(null), kindOf('abc'), kindOf(3), kindOf(0.5), kindOf([1, 2]), kindOf({ a: 1 }), kindOf(undefined), kindOf(true)], ['null', 'text(3)', 'int', 'number', 'list(2)', 'object(1 keys)', 'undefined', 'boolean']);
});
