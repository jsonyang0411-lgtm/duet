// The SELF-SELECTED materials of a 推商品 plan's creatives (自选素材: library videos and creative titles added to ONE product — a 控成本 product, or a 乘方 (product, 抖音号) pair), the way the uni-creation edit
// form builds them. Pure: no browser, no network. Not a command: it exports no `run`. The commands that use it are plan-edit-materials.mjs (the request) and, for the body it goes into,
// edit-form-body.mjs (控成本) and edit-overall-body.mjs (乘方).
// BUILT OFFLINE from the saved page code (grade B: none of the page's own requests has been captured), and RUN FOR REAL on 2026-10-15 (docs/VALIDATION.md section 62): the platform accepted the requests this file builds and
// saved the materials in the shape described at savedVideoModel.
//
// WHAT THE PAGE DOES (bundle store qianchuan, app `qc/uni-creation`, read 2026-10-14; citations are "chunk @offset (module)", the chunk being index~NN.<hash>.js under `…/qc/uni-creation/static/js/`):
//   - the 素材 field's model per product (控成本: module 36728 `MultiMaterialInfoLoadForUniPromProduct`, index~98) holds { creativeMaterials: [{ type: 'video', videoMaterial: <model> }], creativeTitles: [<model>],
//     selectCreative, isUserEdit, hideInAweme }; a product the plan has no state for starts as { isUserEdit: false, hideInAweme: true, creativeMaterials: [], creativeTitles: [], selectCreative: {} }.
//   - what a library video is as a model: the picker's row converter (index~100 @4650, module for the 视频库 picker `p`): { …row, videoId: row.itemId (for a library video; an 抖音号 homepage video keeps its own),
//     playUrl: row.videoUrl.urlList[0], imageUrl: row.imageUrl.urlList[0], coverImage: { webUrl: imageUrl.urlList[0], webUri: imageUrl.uri, width: imageUrl.width || row.width || 720, height: imageUrl.height ||
//     row.height || 1280 }, imageMode: row.imageMode || (width >= height ? 5 : 15), materialId: row.materialId, aigc, businessType: undefined }.
//   - what a SAVED creative's video is as a model (module 14037 `h` / `f5`, index~99, mode 'edit'): { imageMode: imageMode || (cover width >= height ? 5 : 15), videoId, coverImage, playUrl: playResource.urlList[0] || '',
//     materialId, generateMode (edit only), businessType: itemSource, title, … } — the load of module 8726 `Sk` (index~98) reads every video's analysis flags first (a read this tool does not need: the flags
//     are not sent).
//   - what the update body carries (module 89841 `K8`, index~100 @… : `a` for a video, `d` for a title, `c` for the list): videoMaterial entries { coverImage, videoId, [awemeItemId, itemSource — 抖音号
//     homepage videos only], imageMode, materialID: materialId, [generateMode], [title — cross-account / group / homepage videos only], [productId — a video just picked carries the product the dialog was opened for
//     (the picker's model, module 17874 `e7`); a saved one has none], [unknownMaterialSource], teaParams: { uri: playUrl without its scheme }, [starTraffic] } (`cA` drops the undefined keys); titleMaterial entries { title, isDynamic, usedWordList, [generateMode], [materialID], materialSceneType, [awemeItemId] }.
//   - the entry of a product: module 9741 (index~98 @61550; the 乘方 entry builder `W` of module 14866, index~98 @25166): { productId, isUserEdit, [deleteProductMaterials — only with the whitelist
//     uni_material_unlimited], createCreativeInfo: { creativeType: 2, creativeSetting: { iesCoreUserId, creativeSource, hideInAweme }, proceduralCreative: { videoMaterial, imageMaterial, titleMaterial,
//     blockVideoMaterial, blockImageMaterials } } }. A plan whose material types do not include SelfSelect gets a stub for every product (no materials, deleteProductMaterials true); with SelfSelect every product
//     of the plan goes through `K8`, a product with nothing selected as empty lists.
//   - the form's validator (modules 5319 / 57298 → 98717 `Er`, index~99), run on 保存: it REFUSES to save a product that has a self-selected video that is not an 抖音号 homepage video and no ordinary title
//     ("至少需要包含一个标题"), and one that has an ordinary title and no such video ("至少需要包含一个非抖音主页视频或非抖音主页图文"); a repeated video ("智能创意中包括重复使用的视频素材，请删除相同的素材"); more than 500 materials for a one-product plan or 100 per product for several (no limit with the whitelist
//     uni_material_unlimited); more than 30 titles; a repeated title; a title outside 5 to 55 characters (module 61734: an ordinary title is 5–55, every Chinese character counts 1, other characters 0.5, rounded up
//     — `E_` of module 61111), with an emoji, with `{` `}` or the keyword wildcard `{##}`; and a title that the platform's text check names a dangerous word in (check-text, create-reads.mjs readDangerWords).
//   - THE PAGE'S OWN WORDS are kept in the reasons below, so that a refusal says what the page would have said.
//
// WHAT IS SUPPORTED (everything else is refused before anything is sent, with the reason): library videos (a row of the 视频库 listing: itemId, imageMode, imageUrl, videoUrl, materialId) and ordinary titles
// without dynamic words; a creative whose saved materials are all of that kind. On the 全域 控成本 推商品 form only (`{ homepage: true }`), also 抖音号主页视频 (itemSource 1): a row of the product's
// 挂车视频 list (get-items-by-product) being added, and a saved one carried again — the shape of both is the page's own save of 2026-12-14 (grade A, docs/VALIDATION.md 第九十一节). NOT supported: image or
// 图文 materials, 抖音号 homepage videos on a 乘方 pair, cross-account / group / 星选 videos, titles of the other types (商品卡 / 抖音号 homepage), dynamic words and wildcards, materials that carry a key this
// file does not know.

import { objectField } from '../../read.mjs';
import { mismatch } from './common.mjs';
import { EMOJI } from './create-body.mjs';

/** Title types (module 49568 `b6`): the ordinary title is NORMAL 0. */
export const TITLE_TYPE = Object.freeze({ NORMAL: 0, GOODS: 1, AWEME_VIDEO: 2, AWEME_ATLAS: 3, AWEME_ATLAS_TITLE_NULL: 4 });
/** Video business types (module 49568 `K0`): a library video has none; awemeIndex 1 is an 抖音号 homepage video. */
export const BUSINESS_TYPE_AWEME_INDEX = 1;
/** Image modes (module 49568 `AK`): VIDEO_LARGE 5 (landscape), VIDEO_VERTICAL 15 (portrait). */
export const VIDEO_LANDSCAPE = 5;
export const VIDEO_PORTRAIT = 15;
/** The ordinary title's length range (module 61734: minTitleLen 5, maxTitleLen 55 for NORMAL) and the most titles a product holds (module 98717 `c`). */
export const TITLE_MIN = 5;
export const TITLE_MAX = 55;
export const TITLES_MAX = 30;
/** The most materials: one product alone 500, several products 100 each; the whitelist uni_material_unlimited lifts both (module 98717 `c`). */
export const MATERIALS_MAX_SINGLE = 500;
export const MATERIALS_MAX_MULTI = 100;

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isText = (v) => typeof v === 'string' && v !== '';
/** An id this tool may carry again: text of digits, or a whole number JSON holds exactly (a number above 2^53 has been rounded when it was parsed: it names another material). */
const exactId = (v) => (typeof v === 'string' ? /^\d+$/.test(v) : typeof v === 'number' && Number.isSafeInteger(v) && v >= 0);
const digits = (v) => (typeof v === 'string' && /^\d+$/.test(v) ? v : typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? String(v) : null);

/** The KIND of a value — never the value — for the words of a reason. */
export function kindOf(v) {
    if (v === null) return 'null';
    if (typeof v === 'string') return `text(${v.length})`;
    if (typeof v === 'number') return Number.isInteger(v) ? 'int' : 'number';
    if (Array.isArray(v)) return `list(${v.length})`;
    if (typeof v === 'object') return `object(${Object.keys(v).length} keys)`;
    return typeof v;
}

/** `cA` (module 38462): a shallow copy without the keys whose value is undefined. */
const compact = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));

// ---------------------------------------------------------------------------------------------------------------------
// Titles

/** `E_` (module 61111): the page's length of a text — a Chinese character or one of ！，。；：（）？ counts 1, any other character 0.5, rounded up. */
export function titleLength(text) {
    return Math.ceil(String(text ?? '').replace(/[一-鿿！，。；：（）？]/g, '01').length / 2);
}

const PAGE_EMOJI = new RegExp(`${EMOJI.source}|[\\u261d\\u26f9\\u270c\\u270d\\u{1f3cb}\\u{1f3cc}\\u{1f574}\\u{1f575}\\u{1f590}]`, 'u');

/**
 * What the page's title validator (module 61734 `c`) says to an ordinary title, in its words, before the text check: '' when the title passes. Dynamic words and wildcards are not supported by this
 * tool, so a title with `{` or `}` is refused (the page would accept a balanced `{word}` that names an existing dynamic word, or one `{##}`).
 */
export function titleProblem(title) {
    const text = typeof title === 'string' ? title : '';
    if (text.trim() === '') return `请输入${TITLE_MIN}-${TITLE_MAX}个字的创意标题`;
    if (PAGE_EMOJI.test(text)) return '不支持输入emoji表情';
    if (/[{}]/.test(text)) return '关键词通配符标识{##}和动态词包标识{}不允许作为标题内容出现 (this tool adds no dynamic word or wildcard: the page would accept a balanced one that names an existing word)';
    const length = titleLength(text);
    if (length > TITLE_MAX || length < TITLE_MIN) return `限制${TITLE_MIN}-${TITLE_MAX}个字，请正确输入`;
    return '';
}

/** `d` of module 89841 for an ordinary title (no dynamic word, no 抖音号 video): { title, isDynamic: false, usedWordList: [], materialSceneType: NORMAL }, undefined keys dropped. */
export function titleEntryOf(model) {
    const { title = '', materialId, generateMode } = model;
    return compact({ title, isDynamic: false, usedWordList: [], generateMode, materialID: materialId, materialSceneType: TITLE_TYPE.NORMAL });
}

/** A key that is set the way JavaScript's `&&` reads it (neither absent, null, 0, false nor an empty text): the page's own tests of a saved title (module 14037 `A`: `d &&`). */
const set = (v) => v !== undefined && v !== null && v !== 0 && v !== false && v !== '' && !(Array.isArray(v) && v.length === 0);
/** CrossAdvBoosting (module 49568 `B7`): the unknownMaterialSource the page keeps on a saved video (module 14037 `h`). */
const CROSS_ADV_BOOSTING = 6;
/** StarTrafficCooperator (`W0`): the starTraffic the page turns into isEcpStarMapVideo. */
const STAR_TRAFFIC_COOPERATOR = 1;

/**
 * A SAVED title (an element of proceduralCreative.titleMaterial of the plan's detail) as a model, or { unsupported } when this tool does not carry it unchanged. Supported: an ordinary title
 * (materialSceneType NORMAL 0 or absent), not dynamic (no usedWordList entry), not tied to an 抖音号 video (no awemeItemId). `generateMode` and `materialId` are kept as the page's edit mode keeps them;
 * every other key is left out of what is sent, as the page's own conversion (module 89841 `d`) leaves it out.
 */
export function savedTitleModel(entry) {
    if (!isObject(entry)) return { unsupported: `a title that is ${kindOf(entry)}, not an object` };
    if (typeof entry.title !== 'string') return { unsupported: `a title whose title is ${kindOf(entry.title)}, not text` };
    const scene = entry.materialSceneType ?? entry.titleType ?? TITLE_TYPE.NORMAL;
    if (scene !== TITLE_TYPE.NORMAL) return { unsupported: `a title of type ${scene} (only the ordinary title, type 0, is carried)` };
    if (set(entry.awemeItemId)) return { unsupported: 'a title tied to an 抖音号 video (awemeItemId is set)' };
    if (entry.isDynamic === true || set(entry.usedWordList) || set(entry.dynamicWords)) return { unsupported: 'a title with dynamic words (this tool adds and carries no dynamic word)' };
    const id = entry.materialId ?? entry.materialID;
    if (id !== undefined && id !== null && !exactId(id)) return { unsupported: `a title whose materialId is ${kindOf(id)}, which cannot be read exactly (text of digits, or a whole number JSON holds exactly, is needed)` };
    return { model: { title: entry.title, materialId: id === undefined || id === null ? undefined : String(id), generateMode: Number.isInteger(entry.generateMode) ? entry.generateMode : undefined } };
}

// ---------------------------------------------------------------------------------------------------------------------
// Videos

/**
 * The model of a LIBRARY video — a row of the 视频库 listing (GET video-list; the shape is grade A: qianchuan materials --type video --raw) — as the picker builds it (index~100 @4650).
 * Returns { model } or { unsupported }: a row without the fields the entry needs (itemId text, materialId digits, imageUrl.uri and urlList[0], imageMode a whole number or a size to derive it from).
 */
export function libraryVideoModel(row, { productId } = {}) {
    if (!isObject(row)) return { unsupported: `a library row that is ${kindOf(row)}, not an object` };
    if (!isText(row.itemId)) return { unsupported: `the row's itemId is ${kindOf(row.itemId)}, not text (the video's Vid)` };
    const materialId = digits(row.materialId);
    if (materialId === null) return { unsupported: `the row's materialId is ${kindOf(row.materialId)}, not digits` };
    const img = isObject(row.imageUrl) ? row.imageUrl : null;
    const cover = img !== null && isText(img.uri) && Array.isArray(img.urlList) && isText(img.urlList[0]) ? img : null;
    if (cover === null) return { unsupported: `the row has no cover image the picker can read (imageUrl.uri is ${kindOf(img?.uri)}, imageUrl.urlList[0] is ${kindOf(img?.urlList?.[0])})` };
    const width = Number(row.width);
    const height = Number(row.height);
    const modeOf = () => (Number.isInteger(row.imageMode) && row.imageMode > 0 ? row.imageMode : Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0 ? (width >= height ? VIDEO_LANDSCAPE : VIDEO_PORTRAIT) : null);
    const imageMode = modeOf();
    if (imageMode === null) return { unsupported: `the row has neither an imageMode (${kindOf(row.imageMode)}) nor a width and height to derive it from` };
    const play = isObject(row.videoUrl) && Array.isArray(row.videoUrl.urlList) && isText(row.videoUrl.urlList[0]) ? row.videoUrl.urlList[0] : undefined;
    return {
        model: {
            // `productId`: the product the materials dialog was opened for — the picker's own model carries it (module 17874 `e7`: productId: er.value) and `a` of module 89841 sends it for a video that was just picked;
            // a SAVED video goes through the page's load without it (savedVideoModel)
            videoId: row.itemId, materialId, imageMode, playUrl: play, productId: productId === undefined ? undefined : String(productId), lowEfficiency: row.lowEfficiency === true,
            coverImage: { webUrl: cover.urlList[0], webUri: cover.uri, width: Number(cover.width) > 0 ? cover.width : (Number.isFinite(width) && width > 0 ? width : 720), height: Number(cover.height) > 0 ? cover.height : (Number.isFinite(height) && height > 0 ? height : 1280) },
            generateMode: undefined, title: undefined,
        },
    };
}

/** 抖音号主页视频的 19 位作品 ID（awemeItemId）：数字文本、非 0。 */
const awemeItemIdOf = (v) => (typeof v === 'string' && /^[1-9]\d{0,31}$/.test(v) ? v : null);

/**
 * 商品「挂车视频」列表（GET get-items-by-product，product-videos 读的同一接口）的一行 → 要加进计划的抖音号主页视频模型。
 * 字段对照 2026-12-14 页面「添加视频」后保存的真实请求（证据等级 A）：coverImage { webUrl: imageUrl.urlList[0], webUri: imageUrl.uri, width, height }、videoId、awemeItemId: itemId、itemSource 1、
 * imageMode（竖版 15）、title（作品标题，页面不让改）、productId（打开对话框时的商品）、teaParams.uri（videoUrl.urlList[0] 去掉协议）；没有 materialID。
 * @returns {{ model } | { unsupported }}
 */
export function homepageVideoModel(row, { productId } = {}) {
    if (!isObject(row)) return { unsupported: `a 挂车视频 row that is ${kindOf(row)}, not an object` };
    const awemeItemId = awemeItemIdOf(row.itemId);
    if (awemeItemId === null) return { unsupported: `the row's itemId is ${kindOf(row.itemId)}, not a digit id` };
    if (!isText(row.videoId)) return { unsupported: `the row's videoId is ${kindOf(row.videoId)}, not text` };
    if (typeof row.title !== 'string') return { unsupported: `the row's title is ${kindOf(row.title)}, not text` };
    const img = isObject(row.imageUrl) ? row.imageUrl : null;
    if (img === null || !isText(img.uri) || !Array.isArray(img.urlList) || !isText(img.urlList[0])) return { unsupported: `the row has no cover image (imageUrl.uri is ${kindOf(img?.uri)}, imageUrl.urlList[0] is ${kindOf(img?.urlList?.[0])})` };
    const width = Number(row.width);
    const height = Number(row.height);
    if (!(Number.isSafeInteger(width) && width > 0 && Number.isSafeInteger(height) && height > 0)) return { unsupported: `the row's width / height are ${kindOf(row.width)} / ${kindOf(row.height)}, not sizes` };
    const play = isObject(row.videoUrl) && Array.isArray(row.videoUrl.urlList) && isText(row.videoUrl.urlList[0]) ? row.videoUrl.urlList[0] : undefined;
    return {
        model: {
            videoId: row.videoId, awemeItemId, itemSource: BUSINESS_TYPE_AWEME_INDEX, materialId: undefined, imageMode: width >= height ? VIDEO_LANDSCAPE : VIDEO_PORTRAIT, playUrl: play,
            productId: productId === undefined ? undefined : String(productId), lowEfficiency: row.lowEfficiency === true,
            coverImage: { webUrl: img.urlList[0], webUri: img.uri, width, height }, generateMode: undefined, title: row.title,
        },
    };
}

/**
 * A SAVED video (an element of proceduralCreative.videoMaterial of the plan's detail) as a model (module 14037 `h`, mode 'edit'), or { unsupported } when this tool does not carry it unchanged.
 * Supported: whatever the page itself carries as a plain video through module 89841 `a`. NOT carried — the only kinds module 14037 `h` marks: an 抖音号 homepage video (itemSource 1: it adds awemeItemId,
 * productId and the title), a 星选 video (starTraffic 1), a cross-advertiser one (unknownMaterialSource 6, or a refAuthorId that names an author); and a video without a videoId or a cover. Every other key
 * is left out of what is sent, as module 89841 `a` leaves it out (the page ignores userInfo unless starTraffic is 1, awemeItemId unless itemSource is 1, and any other itemSource or
 * unknownMaterialSource value).
 * THE SAVED SHAPE SEEN LIVE (2026-10-15, one 控成本 plan, names and kinds only): a library video is saved as { awemeItemId '0' (text), materialId (a NEW id the platform makes for the plan's reference: NOT
 * the library's), videoDuration (text), legoMid (the LIBRARY materialId that was sent as materialID), videoId, itemSource 0, coverImage { height, width (texts), webUri, webUrl }, imageMode, playResource
 * { imageMode 0, uri '', urlList [address] } }; a title as { isDynamic false, materialId (a new id), title }.
 */
export function savedVideoModel(entry, { homepage = false } = {}) {
    if (!isObject(entry)) return { unsupported: `a video that is ${kindOf(entry)}, not an object` };
    const marks = [];
    const isHomepage = entry.itemSource === BUSINESS_TYPE_AWEME_INDEX;
    if (isHomepage && !homepage) marks.push('itemSource 1');
    if (entry.starTraffic === STAR_TRAFFIC_COOPERATOR) marks.push('starTraffic 1');
    if (entry.unknownMaterialSource === CROSS_ADV_BOOSTING) marks.push('unknownMaterialSource 6');
    if (set(entry.refAuthorId) && entry.refAuthorId !== '0') marks.push('refAuthorId');
    if (marks.length) {
        const extra = entry.itemSource === BUSINESS_TYPE_AWEME_INDEX
            ? '; 抖音号主页视频 are carried on the 全域 控成本 推商品 form only, not on a 乘方 pair; to remove one from a 乘方·商品 plan, use --remove-video (or --card-video --remove-video)'
            : '';
        return { unsupported: `a video that is not a library video (${marks.join(', ')}: an 抖音号 homepage, 星选 or cross-advertiser video${extra})` };
    }
    if (!isText(entry.videoId)) return { unsupported: `a video whose videoId is ${kindOf(entry.videoId)}, not text` };
    if (!isObject(entry.coverImage)) return { unsupported: `a video whose coverImage is ${kindOf(entry.coverImage)}, not an object` };
    const cover = entry.coverImage;
    const play = isObject(entry.playResource) && Array.isArray(entry.playResource.urlList) && typeof entry.playResource.urlList[0] === 'string' ? entry.playResource.urlList[0] : (typeof entry.playUrl === 'string' ? entry.playUrl : '');
    const modeOf = () => (Number.isInteger(entry.imageMode) && entry.imageMode > 0 ? entry.imageMode : Number(cover.width) >= Number(cover.height) ? VIDEO_LANDSCAPE : VIDEO_PORTRAIT);
    const id = entry.materialId ?? entry.materialID;
    if (id !== undefined && id !== null && !exactId(id)) return { unsupported: `a video whose materialId is ${kindOf(id)}, which cannot be read exactly (text of digits, or a whole number JSON holds exactly, is needed): it would be sent as another material's id` };
    if (isHomepage) {
        // 抖音号主页视频（2026-12-14 页面保存实抓，A 级）：页面原样带回已存的 coverImage 并加 disabled: true，带 awemeItemId、itemSource 1、materialID（计划里的 materialId）和作品标题
        const awemeItemId = awemeItemIdOf(entry.awemeItemId);
        if (awemeItemId === null) return { unsupported: `a 抖音号主页视频 (itemSource 1) whose awemeItemId is ${kindOf(entry.awemeItemId)}, not a digit id` };
        if (typeof entry.title !== 'string') return { unsupported: `a 抖音号主页视频 (itemSource 1) whose title is ${kindOf(entry.title)}, not text` };
        return {
            model: {
                videoId: entry.videoId, awemeItemId, itemSource: BUSINESS_TYPE_AWEME_INDEX, materialId: id === undefined || id === null ? undefined : String(id), imageMode: modeOf(), playUrl: play,
                coverImage: { ...cover, disabled: true }, legoMid: exactId(entry.legoMid) ? String(entry.legoMid) : undefined,
                generateMode: Number.isInteger(entry.generateMode) ? entry.generateMode : undefined, title: entry.title,
            },
        };
    }
    return {
        model: {
            videoId: entry.videoId, materialId: id === undefined || id === null ? undefined : String(id), imageMode: modeOf(), playUrl: play, coverImage: cover,
            // the LIBRARY materialId the video was added with: the platform saves it as legoMid and makes a new materialId of its own for the plan's reference (seen live 2026-10-15); the page itself
            // tells a saved video from a picked one by `legoMid || materialId` (module 89028). Only identity: it is never sent. An id JSON cannot hold exactly is not used.
            legoMid: exactId(entry.legoMid) ? String(entry.legoMid) : undefined,
            generateMode: Number.isInteger(entry.generateMode) ? entry.generateMode : undefined, title: undefined,
        },
    };
}

/**
 * `a` of module 89841: { coverImage, videoId, [awemeItemId, itemSource — 抖音号主页视频], imageMode, materialID, [generateMode], [title — 抖音号主页视频], [productId], teaParams: { uri: playUrl without
 * its scheme } } (`cA` drops the undefined keys; the key order is the page's, checked against its save of 2026-12-14). `playUrl` is the signed address of the video's file: it goes into the request as the
 * page sends it and into no result, record or log.
 */
export function videoEntryOf(model) {
    const homepage = model.itemSource === BUSINESS_TYPE_AWEME_INDEX;
    return compact({
        coverImage: model.coverImage, videoId: model.videoId, awemeItemId: homepage ? model.awemeItemId : undefined, itemSource: homepage ? BUSINESS_TYPE_AWEME_INDEX : undefined,
        imageMode: model.imageMode, materialID: model.materialId, generateMode: model.generateMode, title: homepage ? model.title : undefined, productId: model.productId || undefined,
        teaParams: { uri: typeof model.playUrl === 'string' ? model.playUrl.replace(/^https?:\/\//, '') : undefined, ...(model.teaParams ?? {}) },
    });
}

/** `c` (K8) of module 89841 for videos and titles: { videoMaterial, imageMaterial: [], titleMaterial }. */
export function selfSelectedOf({ videos = [], titles = [] }) {
    return { videoMaterial: videos.map(videoEntryOf), imageMaterial: [], titleMaterial: titles.map(titleEntryOf) };
}

// ---------------------------------------------------------------------------------------------------------------------
// What a creative of a plan holds

/**
 * The self-selected materials of ONE saved creative (facts.creatives[i]: its videoMaterial, imageMaterial and titleMaterial lists) as models, and why it cannot be carried when it cannot.
 * @returns {{ videos: object[], titles: object[], unsupported: string[] }}
 */
export function savedMaterialsOf(creative, { homepage = false } = {}) {
    const out = { videos: [], titles: [], unsupported: [] };
    // a kind of material this tool does not know (a promotion card, an atlas …): it would be dropped by the whole-form request, so the creative is refused (the names of the keys, never what they hold)
    if (Array.isArray(creative.proceduralOther) && creative.proceduralOther.length > 0) out.unsupported.push(`material of a kind this tool does not know (${creative.proceduralOther.join(', ')})`);
    if (Array.isArray(creative.imageMaterial) && creative.imageMaterial.length > 0) out.unsupported.push(`${creative.imageMaterial.length} image or 图文 material(s) (this tool carries videos and ordinary titles only)`);
    for (const entry of creative.videoMaterial ?? []) {
        const r = savedVideoModel(entry, { homepage });
        if (r.model) out.videos.push(r.model);
        else out.unsupported.push(r.unsupported);
    }
    for (const entry of creative.titleMaterial ?? []) {
        const r = savedTitleModel(entry);
        if (r.model) out.titles.push(r.model);
        else out.unsupported.push(r.unsupported);
    }
    return out;
}

/**
 * The page's validator over one product's materials after a change (module 98717 `Er`), in its words, for what this tool carries (library videos, ordinary titles): the reasons the form would
 * refuse to save the product. `limit`: the most materials (MATERIALS_MAX_SINGLE or MATERIALS_MAX_MULTI; null with the whitelist uni_material_unlimited, and for a 乘方 pair, whose limit comes from
 * module 59283 `Ib` / `tr` and is not copied: the platform answers if it is exceeded). `lowEfficiencyV2`: the whitelist lowEfficiencyMaterialV2.
 */
export function materialsReasons({ videos, titles }, { limit, lowEfficiencyV2 = false }) {
    const reasons = [];
    // 两条标题规则只看「非抖音主页视频」：抖音号主页视频用作品自带标题（页面「抖音主页视频 & 抖音主页图文标题不支持更改」），只挂主页视频不要求普通标题
    const plain = videos.filter((v) => v.itemSource !== BUSINESS_TYPE_AWEME_INDEX);
    if (plain.length > 0 && titles.length === 0) reasons.push('至少需要包含一个标题 (the form refuses to save a product that has a self-selected video and no ordinary title: add one with --title)');
    if (titles.length > 0 && plain.length === 0) reasons.push('至少需要包含一个非抖音主页视频或非抖音主页图文 (the form refuses to save a product that has an ordinary title and no video that is not an 抖音号 homepage video: a title goes with a video)');
    const ids = videos.map((v) => v.videoId);
    if (new Set(ids).size !== ids.length) reasons.push('智能创意中包括重复使用的视频素材，请删除相同的素材');
    if (limit !== null && videos.length > limit) reasons.push(`素材个数达到上限${limit}个，请删除多余的素材`);
    if (titles.length > TITLES_MAX) reasons.push('标题个数达到上限30个，请删除多余的标题');
    // module 98717 `u`: with the whitelist lowEfficiencyMaterialV2 the page refuses to save a product whose videos are ALL flagged low-efficiency (the flag of a video being added is its library row's; a video the plan
    // already holds has its flag from an analysis read this tool does not make, so it counts as not flagged)
    if (lowEfficiencyV2 === true && videos.length > 0 && videos.every((v) => v.lowEfficiency === true)) reasons.push('所有视频均为低效素材，系统评估起量困难，请更换素材');
    const texts = titles.map((t) => t.title.trim());
    const repeated = texts.length - new Set(texts).size;
    if (repeated > 0) reasons.push(`有 ${repeated + 1} 个标题/商品卡标题重复，请删除重复标题`);
    for (const t of titles) {
        const problem = titleProblem(t.title);
        if (problem) reasons.push(`创意标题不合格：${problem}`);
    }
    return reasons;
}

// ---------------------------------------------------------------------------------------------------------------------
// 商品卡（乘方·商品，marGoal 1, adlabScene 1）达人主页视频删除路径（证据等级 A：2026-12-07 /overall-prom/detail 素材标签页实抓）
// 实抓流程：
//   1. 素材列表读与写后读回：POST /ad/api/pmc/v1/uni-promotion/material/list-required?reqFrom=uni-prom-creative-tab-list
//      （DataSetKey: "overall_roi_promotion_matrial_tab_video_product"，按 ad_id + marketing_goal=["1"] + roi2_material_status=["1"] 过滤）
//   2. 删除前只读检查：GET /ad/api/creation/uni-prom/is-gen-aigc-material?LegoMid=<legoMid>&AdID=<planId>&MarGoal=1
//      （不含 batch_get_uni_porm_material_delete_notice，不含 material/send-opt-log）
//   3. 删除写入：POST /ad/api/pmc/v1/uni-promotion/material/set-opt
//      { "optType": "delete", "params": { "AdID": "<planId>", "Vids": ["<videoId>"], "LegoMids": ["<legoMid>"], "UseLegoMid": true } }

export const CARD_MATERIAL_LIST_PATH = '/ad/api/pmc/v1/uni-promotion/material/list-required';
export const CARD_AIGC_CHECK_PATH = '/ad/api/creation/uni-prom/is-gen-aigc-material';
export const CARD_SET_OPT_PATH = '/ad/api/pmc/v1/uni-promotion/material/set-opt';
export const CARD_CREATIVE_TAB_REQ_FROM = 'uni-prom-creative-tab-list';
export const CARD_VIDEO_DATASET_KEY = 'overall_roi_promotion_matrial_tab_video_product';
export const CARD_MATERIAL_LIST_PAGE_SIZE = 50;
export const CARD_VIDEO_DIMENSIONS = Object.freeze([
    'material_id',
    'roi2_material_status',
    'roi2_material_video_type',
    'roi2_material_video_name',
    'roi2_material_video_play_info',
    'material_tag_list',
    'roi2_material_show_status',
    'roi2_material_show_status_reason',
    'roi2_material_upload_time',
]);

const POSITIVE_ID = /^[1-9]\d{0,31}$/;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * 解析 `roi2MaterialVideoPlayInfo.value`：在 JSON.parse 之前先用正则提取 19 位 `AwemeItemId`，
 * 避免超出 Number.MAX_SAFE_INTEGER 被 IEEE-754 舍入；不输出带签名的封面或播放 URL。
 */
export function parseCardPlayInfo(rawText, what) {
    if (rawText === undefined || rawText === null || (typeof rawText === 'string' && rawText.trim() === '')) {
        return { videoId: null, awemeItemId: null, title: null };
    }
    if (typeof rawText !== 'string') throw mismatch(what, `"roi2MaterialVideoPlayInfo.value" is ${kindOf(rawText)}, not text`);
    const idMatch = /"AwemeItemId"\s*:\s*"?([1-9]\d{0,31})"?/.exec(rawText);
    const awemeItemId = idMatch ? idMatch[1] : null;
    let parsed;
    try {
        parsed = JSON.parse(rawText);
    } catch {
        throw mismatch(what, '"roi2MaterialVideoPlayInfo.value" is not valid JSON');
    }
    if (!isObject(parsed)) throw mismatch(what, '"roi2MaterialVideoPlayInfo.value" is not a JSON object');
    const videoId = typeof parsed.VideoId === 'string' && parsed.VideoId !== '' ? parsed.VideoId : null;
    const title = typeof parsed.Title === 'string' && parsed.Title !== '' ? parsed.Title : null;
    return { videoId, awemeItemId, title };
}

/** 构造商品卡（乘方·商品）素材列表 `material/list-required` 请求体（键序严格对齐 2026-12-07 实抓）。 */
export function cardVideosListBody({ planId, day, limit = CARD_MATERIAL_LIST_PAGE_SIZE, offset = 0 }) {
    if (typeof planId !== 'string' || !POSITIVE_ID.test(planId)) throw new TypeError('cardVideosListBody: planId must be a digit id');
    if (typeof day !== 'string' || !DAY_RE.test(day)) throw new TypeError('cardVideosListBody: day must be YYYY-MM-DD');
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new TypeError('cardVideosListBody: limit must be an integer from 1 to 100');
    if (!Number.isSafeInteger(offset) || offset < 0) throw new TypeError('cardVideosListBody: offset must be a non-negative integer');
    return {
        DataSetKey: CARD_VIDEO_DATASET_KEY,
        Metrics: ['stat_cost_for_overall_roi2'],
        Filters: {
            ConditionRelationshipType: 1,
            Conditions: [
                { Field: 'query_type', Operator: 7, Values: ['all'] },
                { Field: 'roi2_material_type_v3', Operator: 7, Values: ['1001'] },
                { Field: 'marketing_goal', Operator: 7, Values: ['1'] },
                { Field: 'roi2_material_status', Operator: 7, Values: ['1'] },
                { Field: 'ad_id', Operator: 7, Values: [planId] },
                { Field: 'roi2_material_video_type', Operator: 7, Values: ['11'] },
            ],
        },
        StartTime: `${day} 00:00:00`,
        EndTime: `${day} 23:59:59`,
        PageParams: { Limit: limit, Offset: offset },
        OrderBy: [{ Type: 2, Field: 'stat_cost_for_overall_roi2' }],
        Dimensions: [...CARD_VIDEO_DIMENSIONS],
        reqFrom: CARD_CREATIVE_TAB_REQ_FROM,
    };
}

/** 解析单页商品卡素材列表 `material/list-required` 响应为归一化行。 */
export function cardVideosPage(json, what) {
    const data = objectField(json, 'data', what);
    const statsData = objectField(data, 'statsData', what);
    const list = statsData.rows;
    if (list !== undefined && list !== null && !Array.isArray(list)) throw mismatch(what, '"data.statsData.rows" is not a list');
    return (list ?? []).map((entry, i) => {
        if (!isObject(entry) || !isObject(entry.dimensions)) throw mismatch(what, `row ${i}: missing "dimensions" object`);
        const d = entry.dimensions;
        const legoMid = d.materialId?.value;
        if (typeof legoMid !== 'string' || !POSITIVE_ID.test(legoMid)) throw mismatch(what, `row ${i}: "dimensions.materialId.value" is not a digit id`);
        const play = parseCardPlayInfo(d.roi2MaterialVideoPlayInfo?.value, `${what} row ${i}`);
        const typeRaw = d.roi2MaterialVideoType?.value;
        const videoSelectedType = typeof typeRaw === 'string' && /^\d+$/.test(typeRaw) ? Number(typeRaw) : Number.isSafeInteger(typeRaw) ? typeRaw : null;
        const statusRaw = d.roi2MaterialStatus?.value;
        const status = typeof statusRaw === 'string' && statusRaw !== '' ? statusRaw : Number.isSafeInteger(statusRaw) ? String(statusRaw) : null;
        const title = (typeof d.roi2MaterialVideoName?.value === 'string' && d.roi2MaterialVideoName.value !== '' ? d.roi2MaterialVideoName.value : play.title) ?? null;
        return { legoMid, videoId: play.videoId, awemeItemId: play.awemeItemId, status, videoSelectedType, title };
    });
}

/** 构造删除前只读校验 `GET /ad/api/creation/uni-prom/is-gen-aigc-material` 的查询参数（键序对齐 2026-12-07 实抓）。 */
export function cardAigcCheckQuery({ legoMid, planId }) {
    if (typeof legoMid !== 'string' || !POSITIVE_ID.test(legoMid)) throw new TypeError('cardAigcCheckQuery: legoMid must be a digit id');
    if (typeof planId !== 'string' || !POSITIVE_ID.test(planId)) throw new TypeError('cardAigcCheckQuery: planId must be a digit id');
    return { LegoMid: legoMid, AdID: planId, MarGoal: '1' };
}

/** 解析 `is-gen-aigc-material` 响应，返回 isGenTopAigcMaterial 布尔值或 null。 */
export function parseAigcCheck(json, what) {
    const data = objectField(json, 'data', what);
    const flag = data.isGenTopAigcMaterial;
    if (flag === undefined || flag === null) return null;
    if (typeof flag !== 'boolean') throw mismatch(what, `"data.isGenTopAigcMaterial" is ${kindOf(flag)}, not true/false`);
    return flag;
}

/** 构造商品卡删视频 `POST /ad/api/pmc/v1/uni-promotion/material/set-opt` 请求体（键序严格对齐 2026-12-07 blockedRaw 实抓）。 */
export function cardVideoDeleteBody({ planId, videoId, legoMid }) {
    if (typeof planId !== 'string' || !POSITIVE_ID.test(planId)) throw new TypeError('cardVideoDeleteBody: planId must be a digit id');
    if (typeof videoId !== 'string' || videoId === '') throw new TypeError('cardVideoDeleteBody: videoId must be non-empty text');
    if (typeof legoMid !== 'string' || !POSITIVE_ID.test(legoMid)) throw new TypeError('cardVideoDeleteBody: legoMid must be a digit id');
    return { optType: 'delete', params: { AdID: planId, Vids: [videoId], LegoMids: [legoMid], UseLegoMid: true } };
}
