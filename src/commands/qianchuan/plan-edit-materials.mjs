// `qianchuan plan-edit-materials`: put library videos (and the ordinary titles that go with them) on ONE product of a 推商品 plan as SELF-SELECTED materials (自选素材) — the 素材 field of the plan's EDIT form
// (「添加自选素材」), saved with the form's whole-plan request (POST /ad/api/creation/v1/ad/update) — or take them off again; AND remove 达人主页视频 (商品卡视频) from a 乘方·商品 plan (marGoal 1,
// adlabScene 1) via the 素材 → 视频 tab's delete flow (POST /ad/api/pmc/v1/uni-promotion/material/set-opt, optType "delete", carrying Vids + LegoMids + UseLegoMid true). A 控成本 全域 plan takes the 推商品
// form's branch (product = a product of the plan), a 乘方 plan the multi-抖音号 form's (product, 抖音号 = a pair). The form, its reads and the run are shared (edit-form-body.mjs / edit-overall-body.mjs,
// edit-form-write.mjs / edit-overall-write.mjs); the materials' conversion and 商品卡 delete request builders live in plan-materials-body.mjs.
//
// WHY: plan-create-* send 智能优选 only, and every other whole-form edit command REFUSES a plan that carries self-selected materials (saving it as 智能优选 only would delete them), so a video uploaded with
// asset-upload-video could not get into a plan. This command is the one that carries them: its run reads the plan with `reads.selfSelect`, so the unchanged form it builds holds the plan's existing videos and
// titles (library videos and ordinary titles — anything else is refused, with what the creative holds), and the changed form adds or removes the ones asked for.
//
// 商品卡删达人主页视频路径（2026-12-07 实抓 `/overall-prom/detail` 素材标签页，证据等级 A）：
//   - 适用范围：乘方·商品计划（marGoal 1、adlabScene 1、未删除）；推直播间（marGoal 2）请用 `plan-live-video-remove`，全域推商品（adlabScene 0）未抓包不误入。
//   - 触发方式：① 显式传 `--card-video --remove-video <legoMid|videoId|itemId>[,…]`；② 省略 `--product` 仅传 `--remove-video`；③ 带 `--product` 仅传 `--remove-video` 且目标乘方·商品计划
//     的创意持有达人主页视频（itemSource 1）且不命中素材库视频时自动路由到该路径（原素材库视频/标题路径 100% 不受影响）。
//   - 请求顺序（严格对齐 2026-12-07 实抓，无 `batch_get_uni_porm_material_delete_notice`，无 `material/send-opt-log`）：
//     1) 读计划状态（`ad-detail-plus` 或已读的 `adDetailSectional`）校验 marGoal 1 + adlabScene 1 + 未删除；
//     2) 读商品卡素材列表 `POST /ad/api/pmc/v1/uni-promotion/material/list-required?reqFrom=uni-prom-creative-tab-list`（`DataSetKey: "overall_roi_promotion_matrial_tab_video_product"`，状态 `"1"` 投放中），定位每条视频的 `legoMid` 与 `videoId`；
//     3) 删前只读校验 `GET /ad/api/creation/uni-prom/is-gen-aigc-material?LegoMid=<legoMid>&AdID=<planId>&MarGoal=1`（预览与执行均执行，`isGenTopAigcMaterial: true` 给警告）；
//     4) `--execute` 逐条严格串行发 `POST /ad/api/pmc/v1/uni-promotion/material/set-opt` `{ optType: "delete", params: { AdID, Vids: [videoId], LegoMids: [legoMid], UseLegoMid: true } }`（单发不重试，遇 76/77/79 立刻停）；
//     5) 写后用同一商品卡素材列表耐心读回（2.5/4/6s）确认视频已从投放中列表移除。
//   - 明确不做：乘方·商品计划「加」达人主页视频尚未录到保存请求体，传 `--card-video --add-video` 或在乘方计划上用 `--add-aweme-video` 均明确拦截。
//
// 全域推商品（控成本，adlabScene 0）加抖音号主页视频（`--add-aweme-video <作品 ID>`，2026-12-14 页面「添加自选素材 → 添加视频」保存实抓，证据等级 A，docs/VALIDATION.md 第九十一节）：
//   - 从商品的挂车视频列表（GET get-items-by-product，与 product-videos 同一请求，userId = 计划的抖音号，originRoi2Goal = 计划 ROI）取该作品的行，按页面的转换做成模型（plan-materials-body.mjs homepageVideoModel）；
//   - 走同一个整表保存 POST /ad/api/creation/v1/ad/update：计划已存的主页视频原样带回（封面加 disabled: true、带 materialID 与作品标题），新视频带 awemeItemId、itemSource 1、作品标题、productId；
//   - 主页视频用作品自带标题，页面不让改：只挂主页视频的商品不要求普通标题；`--remove-video <作品 ID>` 也能按作品 ID 摘下主页视频。
//
// AVAILABILITY:
//   - 全量编辑表单（素材库视频与普通标题）：registered, previewable, and RUN FOR REAL on 2026-10-15 (docs/VALIDATION.md section 62), on tool-made test plans that were paused and dated in the future.
//   - 商品卡删达人主页视频（`set-opt`）：(1) registered and previewable; (2) execution path implemented and verified OFFLINE against a fake platform; (3) real execution authorized — NO;
//     (4) really executed and read back BY THIS COMMAND — NO (2026-12-07 实抓时被拦截未发至平台，响应结构沿用 2026-12-03 同接口实抓).

import { usageError } from '../../errors.mjs';
import { OUTCOME, makeItem } from '../../outcome.mjs';
import { qianchuanWriteContext } from '../../qianchuan-account.mjs';
import { beijingDate, readJson } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_OPTIONS } from '../../transports.mjs';
import { WRITE_HELP, WRITE_OPTIONS, finishWrite, identityAdvice, makeWriteTransport, parseIdList } from '../../write-command.mjs';
import { parseWriteResponse, runWritePlan, sendWrite, summarize, writeAttempts } from '../../write-plan.mjs';
import { ACCOUNT_OPTIONS, ADLAB_SCENE_OVERALL, accountGet, accountQuery, checkAccountOption } from './common.mjs';
import { readDangerWords } from './create-reads.mjs';
import { ANSWER_CODES as ITEMS_ANSWER_CODES, PATH as ITEMS_BY_PRODUCT_PATH, videosFrom, videosQuery } from './product-videos.mjs';
import { HIGHEST_ACCOUNT_AUTH_AND_CREATE, MATERIAL } from './edit-form-body.mjs';
import { FORM_EVIDENCE, FORM_HELP, runFormEdit } from './edit-form-write.mjs';
import { detailPairPath, pairPath, withPairMaterials } from './edit-overall-body.mjs';
import { OVERALL_HELP, withOverall } from './edit-overall-write.mjs';
import { findMaterials } from './material-state.mjs';
import { ID_HINT, OUTCOMES_HELP, RESTORE_HELP, SCOPE_HELP, WRITE_ACCOUNT_HELP, WRITE_TRANSPORT_HELP, buildPlanWrite, planWriteParts } from './plan-common.mjs';
import {
    BUSINESS_TYPE_AWEME_INDEX, CARD_AIGC_CHECK_PATH, CARD_CREATIVE_TAB_REQ_FROM, CARD_MATERIAL_LIST_PAGE_SIZE, CARD_MATERIAL_LIST_PATH, CARD_SET_OPT_PATH, CARD_VIDEO_DATASET_KEY,
    MATERIALS_MAX_MULTI, MATERIALS_MAX_SINGLE, cardAigcCheckQuery, cardVideoDeleteBody, cardVideosListBody, cardVideosPage, homepageVideoModel, libraryVideoModel, materialsReasons, parseAigcCheck,
    savedMaterialsOf, titleProblem,
} from './plan-materials-body.mjs';
import { DELIVERY_DELETED, MAR_GOAL_LIVE, MAR_GOAL_PRODUCT, PLAN_DETAIL_PATH, isOverallPlan, planStateFrom } from './plan-state.mjs';
import { patientVerify, watchRefusal } from './read-back.mjs';

/** The most library videos one run adds, and the most titles: the page's own limits are far above (500 / 30), a run is a small change. */
const MAX_VIDEOS = 50;
const MAX_TITLES = 30;
/** The lists of a creative's proceduralCreative this command writes (the read-back sets aside only these). */
const LISTS = ['videoMaterial', 'imageMaterial', 'titleMaterial'];
/** The listing pages read to find the videos being added (50 rows a page). */
const LIBRARY_PAGES = 10;
/** 商品卡素材列表默认最多翻页数（每页 50 条）。 */
const DEFAULT_CARD_MAX_PAGES = 10;
export const CARD_IN_PLAN = 'in the plan';
export const CARD_NOT_IN_PLAN = 'not in the plan';
export const CARD_NOT_FOUND = '(not listed among the plan\'s active videos)';

export const options = {
    id: { type: 'string' }, product: { type: 'string' }, aweme: { type: 'string' },
    'add-video': { type: 'string' }, 'add-aweme-video': { type: 'string' }, 'remove-video': { type: 'string' }, title: { type: 'list' }, 'remove-title': { type: 'list' },
    'card-video': { type: 'boolean' }, 'max-pages': { type: 'string' },
    ...ACCOUNT_OPTIONS, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy qianchuan plan-edit-materials — put library videos and their titles on ONE product of a 推商品 plan as self-selected materials, or take them off (including 商品卡 达人主页视频 removal) (WRITE: a preview unless --execute)

  --id <id>               the plan's id (digits; ONE plan per run) — the "id" of a row of qianchuan uni-campaigns (see Scope below)
  --product <id>          the product the materials belong to (digits): required for library videos / titles; optional when removing 商品卡 达人主页视频 only (--remove-video alone or with --card-video)
  --aweme <id>            乘方 plans only: the 抖音号 of the pair (product, 抖音号) — required when the product has several 抖音号 in the plan, else the one it has
  --add-video <id>[,…]    library videos to ADD: the "materialId" of a row of qianchuan materials --type video (at most ${MAX_VIDEOS}); the row's cover and file address are read from the library listing.
  --add-aweme-video <id>[,…]  全域 控成本 推商品 plans only: 抖音号主页视频 to ADD — the 19-digit itemId of a row of qianchuan product-videos (the product's 挂车视频; at most ${MAX_VIDEOS}); the row's
                          cover, file address and title are read from that list (first page, 30 rows). The video keeps its own title (the page does not let it be changed), so no --title is needed for it.
                          Refused on a 乘方 plan and with --card-video (that save request has not been captured)
  --remove-video <id>[,…] videos to TAKE OFF: a materialId / legoMid, a video's Vid, or (for 达人主页视频) its 19-digit AwemeItemId
  --title <text>          an ordinary creative title to ADD (repeat the flag for several; at most ${MAX_TITLES}); 5 to 55 characters as the page counts them (a Chinese character 1, any other character 0.5,
                          rounded up), no emoji, no { or }; the platform's text check must name no dangerous word in it. THE PAGE REQUIRES A TITLE WITH A VIDEO: a product that ends up with a video
                          and no title is refused (and a title without a video)
  --remove-title <text>   a title to TAKE OFF (repeat for several): the exact text
  --card-video            explicitly use the 商品卡 (乘方·商品, marGoal 1, adlabScene 1) 素材 tab delete flow (${CARD_SET_OPT_PATH}, optType "delete") to remove 达人主页视频 with --remove-video;
                          omitting --product with --remove-video alone also takes this path, as does --product + --remove-video alone when the 乘方·商品 plan holds 达人主页视频 (itemSource 1).
                          Refused with --add-video, --add-aweme-video, --title or --remove-title (乘方·商品计划加达人主页视频尚未录到保存请求，暂未开放)
  --max-pages <n>         商品卡 达人主页视频 delete path only: how many pages of ${CARD_MATERIAL_LIST_PAGE_SIZE} of the plan's 素材 list to scan (1-99, default ${DEFAULT_CARD_MAX_PAGES})
${WRITE_ACCOUNT_HELP}${WRITE_HELP}  --no-open            do not open a background tab when no 千川 tab is open
${WRITE_TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Platform function:
  1) Whole-form self-selected library videos & titles: 「添加自选素材」 of a 全域推广 推商品 plan's edit form (the 素材 field, saved with 保存): the material type gets 自选素材 next to 智能优选, and the product's creative carries the chosen library
     videos and titles. Evidence grade B (run for real on 2026-10-15 on paused test plans, docs/VALIDATION.md section 62).
     With --add-aweme-video (全域 控成本 plans): the same form's 「添加视频」 from the product's 挂车视频 (GET get-items-by-product): the entry carries awemeItemId, itemSource 1, the work's title and productId; saved
     抖音号主页视频 are sent again with their cover (plus disabled: true), materialID and title. Evidence grade A (the page's own save, captured 2026-12-14, docs/VALIDATION.md 第九十一节).
  2) 商品卡 (乘方·商品, marGoal 1, adlabScene 1) 达人主页视频 removal: the plan detail's 素材 → 视频 → 删除 flow (captured on 2026-12-07 on /overall-prom/detail, evidence grade A; set-opt was intercepted before sending, never executed for real by this command):
     - Reads the plan state (GET ${PLAN_DETAIL_PATH}) to verify marGoal 1, adlabScene 1 (乘方·商品) and not deleted;
     - Reads the plan's active video list (POST ${CARD_MATERIAL_LIST_PATH}?reqFrom=${CARD_CREATIVE_TAB_REQ_FROM}, DataSetKey "${CARD_VIDEO_DATASET_KEY}") to resolve each target's LegoMid and Vid;
     - Runs the captured pre-delete check (GET ${CARD_AIGC_CHECK_PATH}?LegoMid=<legoMid>&AdID=<planId>&MarGoal=1) in preview and execute alike (warns if isGenTopAigcMaterial is true; neither delete_notice nor send-opt-log is sent on this page);
     - On --execute, sends POST ${CARD_SET_OPT_PATH} { optType: "delete", params: { AdID, Vids: [videoId], LegoMids: [legoMid], UseLegoMid: true } } strictly serially (one video per request, never retried, stops immediately on exit 76/77/79);
     - Read-back re-reads POST ${CARD_MATERIAL_LIST_PATH} patiently (2.5, 4, 6 s while still listed; skipped on refusal) and requires the list to end without the video before VERIFIED_SUCCESS.
     - Adding 达人主页视频 to a 乘方·商品 plan is NOT implemented (save request not captured yet) and is explicitly refused.
SEEN IN THE REAL RUNS (whole-form library path): the platform accepts a video that is still being audited (a video uploaded just now reads auditStatus 0 — the preview shows each video's auditStatus and materialDeliveryStatus, numbers; whether it
is delivered before the audit passes is NOT known); it saves a video with the library materialId as legoMid and a materialId of its own (a saved video is told by legoMid); it signs the cover's and the file's
addresses anew on every read (the read-back and the freshness check look past them); it sets adDetailInfo.creativeCombineType itself, 0 -> 2 when the plan's first self-selected material is added and back to 0 when
its last is taken off (set aside, and only then); a material left out of the lists is gone from the plan, a saved material sent again keeps its ids.
Refused before anything is sent (FAILED, nothing sent): a product that is not in the plan or a pair that is not; a video that is not in the 视频库 listing; the page's rules above; a plan that already holds
self-selected materials of a kind this tool does not carry (images, cross-advertiser / 星选 videos, titles with dynamic words, or 抖音号 homepage videos on a 乘方 pair); a 抖音号主页视频 that is not in the product's 挂车视频 list; excluded materials; and everything the other whole-form
commands refuse.
${SCOPE_HELP}${FORM_HELP}${OVERALL_HELP}THE EXCEPTION to the two paragraphs above, which list self-selected materials or titles among the plans a whole-form command refuses: THIS command is the one that carries them (a plan's library
videos, 抖音号主页视频 on a 全域 plan and ordinary titles; plus 商品卡 乘方·商品 达人主页视频 removal via ${CARD_SET_OPT_PATH}).
On a 乘方 plan the materials are the multi form's per PAIR (index~98 module 14866, the entry builder \`W\`): the entry of the pair carries them, the plan-level creativeSetting.hideInAweme follows as the page computes it.
${OUTCOMES_HELP}${RESTORE_HELP}The way back of an addition is this command with --remove-video / --remove-title for what it added; \`restore\` in the result is empty on purpose (re-adding a removed 乘方·商品 达人主页视频 must be done in 千川 UI until the add request is captured; on a 全域 plan use --add-aweme-video).`;

const DIGITS = /^[1-9]\d{0,31}$/;
const VID = /^[A-Za-z0-9_-]{8,64}$/;
const list = (v) => (v === undefined ? [] : Array.isArray(v) ? v : [v]);

/** The target: { id, product, aweme, from, change: { addVideo, removeVideo, title, removeTitle }, [cardVideo], [maxPages] }. Usage errors only. */
export function targetsOf(opts) {
    if (opts.id === undefined || opts.id === '') throw usageError('--id is required', ID_HINT);
    const [id] = parseIdList(opts.id, { name: 'id', max: 1 });
    const cardVideo = opts['card-video'] === true;
    let product = null;
    if (opts.product !== undefined) {
        if (opts.product === '') throw usageError('--product is required: the product the materials belong to');
        [product] = parseIdList(opts.product, { name: 'product', max: 1 });
    }
    let aweme = null;
    if (opts.aweme !== undefined) [aweme] = parseIdList(opts.aweme, { name: 'aweme', max: 1 });
    let maxPages;
    if (opts['max-pages'] !== undefined) {
        if (!/^[1-9]\d?$/.test(String(opts['max-pages']))) throw usageError('--max-pages must be a whole number from 1 to 99');
        maxPages = Number(opts['max-pages']);
    }
    const addVideo = opts['add-video'] === undefined ? [] : parseIdList(opts['add-video'], { name: 'add-video', max: MAX_VIDEOS });
    const addAwemeVideo = opts['add-aweme-video'] === undefined ? [] : parseIdList(opts['add-aweme-video'], { name: 'add-aweme-video', max: MAX_VIDEOS });
    const removeVideo = opts['remove-video'] === undefined ? [] : String(opts['remove-video']).split(',').map((s) => s.trim()).filter(Boolean);
    for (const r of removeVideo) if (!DIGITS.test(r) && !VID.test(r)) throw usageError(`--remove-video takes a materialId (digits) or a video's Vid, not ${JSON.stringify(r.slice(0, 40))}`);
    if (removeVideo.length > MAX_VIDEOS) throw usageError(`--remove-video takes at most ${MAX_VIDEOS} videos`);
    const title = list(opts.title).map(String);
    const removeTitle = list(opts['remove-title']).map(String);
    for (const [flag, texts] of [['title', title], ['remove-title', removeTitle]]) {
        if (texts.some((x) => x.trim() === '')) throw usageError(`--${flag} is a text that says something`);
        if (texts.length > MAX_TITLES) throw usageError(`--${flag} takes at most ${MAX_TITLES} titles`);
    }
    if (cardVideo) {
        if (addVideo.length > 0 || addAwemeVideo.length > 0) {
            throw usageError('商品卡添加达人主页视频暂未开放：尚未录到将达人主页视频加入商品卡计划的保存请求，无法构造写请求；--card-video 目前仅支持 --remove-video 删除商品卡计划内的达人主页视频');
        }
        if (title.length > 0 || removeTitle.length > 0) {
            throw usageError('--card-video 走商品卡素材标签页删除路径（material/set-opt），不支持 --title / --remove-title；编辑素材库视频与创意标题请省略 --card-video 并提供 --product');
        }
        if (removeVideo.length === 0) {
            throw usageError('--card-video requires --remove-video <legoMid|videoId|itemId>[,…]（商品卡添加达人主页视频暂未开放，尚未录到保存请求）');
        }
        if (new Set(removeVideo).size !== removeVideo.length) throw usageError('--remove-video names the same id twice');
    } else {
        const standaloneCardRemove = product === null && removeVideo.length > 0 && addVideo.length === 0 && addAwemeVideo.length === 0 && title.length === 0 && removeTitle.length === 0;
        if (!standaloneCardRemove && product === null) {
            throw usageError('--product is required: the product the materials belong to（添加素材库视频与标题必须指定 --product；商品卡添加达人主页视频暂未开放，尚未录到保存请求；删除商品卡达人主页视频可省略 --product 仅传 --remove-video，或加 --card-video）');
        }
        if (standaloneCardRemove && new Set(removeVideo).size !== removeVideo.length) throw usageError('--remove-video names the same id twice');
    }
    if (addVideo.length + addAwemeVideo.length + removeVideo.length + title.length + removeTitle.length === 0) throw usageError('give at least one of --add-video, --add-aweme-video, --remove-video, --title, --remove-title');
    const both = [...addVideo, ...addAwemeVideo].filter((x) => removeVideo.includes(x));
    if (both.length) throw usageError(`${both.join(', ')} is in both --add-video and --remove-video`);
    const bothTitles = title.filter((x) => removeTitle.includes(x));
    if (bothTitles.length) throw usageError('a title is in both --title and --remove-title');
    return {
        id, product, aweme, from: null, change: { addVideo, addAwemeVideo, removeVideo, title, removeTitle },
        ...(cardVideo ? { cardVideo: true } : {}),
        ...(maxPages !== undefined ? { maxPages } : {}),
    };
}

/**
 * The identity of a video in the plan: the LIBRARY materialId. A video just picked is its library row's materialId; a saved one has it as legoMid (the platform makes a new materialId of its own for
 * the plan's reference — seen live 2026-10-15; the page tells them apart by `legoMid || materialId`, module 89028), else its materialId, else its Vid.
 */
const keyOf = (model) => (model.itemSource === BUSINESS_TYPE_AWEME_INDEX ? awemeKey(model.awemeItemId) : model.legoMid ?? model.materialId ?? model.videoId);
/** 抖音号主页视频按作品 ID 认（已存的 legoMid 是平台另做的，和作品 ID 不同）。 */
const awemeKey = (itemId) => `aweme:${itemId}`;
/** Whether an id the operator gave (a library materialId, a Vid, the id the plan's detail shows as materialId, or a homepage video's itemId) names this video. */
const matches = (model, id) => model.legoMid === id || model.materialId === id || model.videoId === id || (model.itemSource === BUSINESS_TYPE_AWEME_INDEX && model.awemeItemId === id);

/**
 * What the change does to a product's materials: held = savedMaterialsOf(creative) ({ videos, titles }). Pure; knows only the ids and texts (the added videos' rows come later).
 * @returns {{ keptVideos: object[], addIds: string[], alreadyIds: string[], addAwemeIds: string[], alreadyAwemeIds: string[], removedVideos: object[], absentRemove: string[], keptTitles: object[], addTitles: string[], alreadyTitles: string[], removedTitles: object[], absentTitles: string[] }}
 */
export function planMaterials(held, change) {
    const removedVideos = held.videos.filter((v) => change.removeVideo.some((id) => matches(v, id)));
    const keptVideos = held.videos.filter((v) => !removedVideos.includes(v));
    const absentRemove = change.removeVideo.filter((id) => !held.videos.some((v) => matches(v, id)));
    const alreadyIds = change.addVideo.filter((id) => keptVideos.some((v) => matches(v, id)));
    const addIds = [...new Set(change.addVideo.filter((id) => !alreadyIds.includes(id)))];
    const addAweme = change.addAwemeVideo ?? [];
    const alreadyAwemeIds = addAweme.filter((id) => keptVideos.some((v) => v.itemSource === BUSINESS_TYPE_AWEME_INDEX && v.awemeItemId === id));
    const addAwemeIds = [...new Set(addAweme.filter((id) => !alreadyAwemeIds.includes(id)))];
    const removedTitles = held.titles.filter((x) => change.removeTitle.includes(x.title));
    const keptTitles = held.titles.filter((x) => !removedTitles.includes(x));
    const absentTitles = change.removeTitle.filter((text) => !held.titles.some((x) => x.title === text));
    const alreadyTitles = change.title.filter((text) => keptTitles.some((x) => x.title === text));
    const addTitles = [...new Set(change.title.filter((text) => !alreadyTitles.includes(text)))];
    return { keptVideos, addIds, alreadyIds, addAwemeIds, alreadyAwemeIds, removedVideos, absentRemove, keptTitles, addTitles, alreadyTitles, removedTitles, absentTitles };
}

/** The value as the command spells it (compared with the read-back): the videos' keys and the titles, sorted, as JSON text. */
export const valueText = (videoKeys, titles) => JSON.stringify({ videos: [...videoKeys].sort(), titles: [...titles].sort() });

// 抖音号主页视频只在全域（控成本）表单上带：乘方 pair 上照旧拒绝
const heldOf = (creative, overall = false) => savedMaterialsOf(creative, { homepage: !overall });
const currentTextOf = (creative, overall = false) => { const h = heldOf(creative, overall); return valueText(h.videos.map(keyOf), h.titles.map((x) => x.title)); };
const desiredTextOf = (creative, change, overall = false) => {
    const d = planMaterials(heldOf(creative, overall), change);
    return valueText([...d.keptVideos.map(keyOf), ...d.addIds, ...d.addAwemeIds.map(awemeKey)], [...d.keptTitles.map((x) => x.title), ...d.addTitles]);
};

/** The creative the change is about: 控成本 — the product's; 乘方 — the pair's (the product's only pair when --aweme is not given). { creative } or { problem }. */
export function creativeOf(facts, target, { overall }) {
    const mine = facts.creatives.filter((c) => c.productId === target.product);
    if (mine.length === 0) return { problem: `product ${target.product} has no creative in the plan (the plan's products: ${[...new Set(facts.creatives.map((c) => c.productId))].join(', ') || 'none'})` };
    if (!overall) return { creative: mine[0] };
    if (target.aweme !== null) {
        const hit = mine.find((c) => c.awemeUid === target.aweme);
        return hit ? { creative: hit } : { problem: `the pair ${target.product}:<抖音号> is not in the plan: product ${target.product} has ${mine.length} 抖音号 and none is the one given` };
    }
    if (mine.length > 1) return { problem: `product ${target.product} has ${mine.length} 抖音号 in the plan: give the one the materials belong to with --aweme` };
    return { creative: mine[0] };
}

/** The most materials one product holds (module 98717 `c`): none with the whitelist uni_material_unlimited; 乘方 — whose limit comes from module 59283 `Ib` / `tr`, not copied — none here (the platform answers). */
const limitOf = (facts, accountFacts, { overall }) => (overall || accountFacts?.uniMaterialUnlimited === true ? null : new Set(facts.creatives.map((c) => c.productId)).size > 1 ? MATERIALS_MAX_MULTI : MATERIALS_MAX_SINGLE);

/**
 * 商品挂车视频列表（GET get-items-by-product，product-videos 的同一请求；页面编辑页「添加视频」读的也是它）里要加的作品行。只读第一页（30 行），没找到且 hasMore 时如实说列表没读完。
 * @returns {{ rows: Map<string, object>, missing: string[], complete: boolean }}
 */
async function readAwemeRows(t, account, { product, aweme, roi, ids }) {
    const site = SITES.qianchuan;
    const what = '商品挂车视频 get-items-by-product';
    const json = await readJson(t, site, accountGet(site, account, ITEMS_BY_PRODUCT_PATH, videosQuery({ product, aweme, roi })), { what, returnCodes: [...ITEMS_ANSWER_CODES] });
    const page = videosFrom(json, what);
    const raw = json.data.videoList;
    const rows = new Map();
    page.videos.forEach((v, i) => { if (ids.includes(v.itemId)) rows.set(v.itemId, raw[i]); });
    return { rows, missing: ids.filter((id) => !rows.has(id)), complete: !page.hasMore };
}

/** What the command reads besides the form's own reads: the library rows of the videos being added, the 挂车视频 rows of the 抖音号主页视频 being added, and the text check of the titles being added. */
async function readMaterialInputs(t, account, target, c, held, awemeRow, { overall = false } = {}) {
    const d = planMaterials(held, target.change);
    const found = d.addIds.length ? await findMaterials(t, account, 'video', d.addIds, { maxPages: LIBRARY_PAGES }) : { rows: new Map(), missing: [], complete: true, pagesRead: 0, rowsRead: 0 };
    const models = new Map();
    const problems = [];
    for (const id of d.addIds) {
        const row = found.rows.get(id);
        if (row === undefined) continue;
        const r = libraryVideoModel(row, { productId: target.product });
        if (r.model) models.set(id, r.model);
        else problems.push(`素材 ${id}: ${r.unsupported}`);
    }
    const dangerous = [];
    for (const text of d.addTitles) {
        // the page's own rules first (titleProblem): a title they refuse is not sent to the platform's text check
        if (titleProblem(text) !== '') continue;
        const words = await readDangerWords(t, account, text);
        if (words.length) dangerous.push({ words });
    }
    // 抖音号主页视频：乘方 pair 上不读（blockReasonsOf 拒绝），全域按计划的抖音号与 ROI 读商品的挂车视频
    let aweme = { rows: new Map(), missing: [], complete: true, asked: false };
    if (d.addAwemeIds.length && !overall) {
        const uid = c.facts.boundUserIds?.[0];
        const roi = Number.isFinite(c.facts.ecpRoi2Goal) ? String(c.facts.ecpRoi2Goal) : null;
        aweme = { ...(await readAwemeRows(t, account, { product: target.product, aweme: uid, roi, ids: d.addAwemeIds })), asked: true };
        for (const id of d.addAwemeIds) {
            const row = aweme.rows.get(id);
            if (row === undefined) continue;
            const r = homepageVideoModel(row, { productId: target.product });
            if (r.model) models.set(awemeKey(id), r.model);
            else problems.push(`抖音号主页视频 ${id}: ${r.unsupported}`);
        }
    }
    const videos = d.addIds.map((id) => {
        const row = found.rows.get(id);
        return row === undefined ? { materialId: id, found: false } : { materialId: id, found: true, auditStatus: row.auditStatus ?? null, deliveryStatus: row.materialDeliveryStatus ?? null, imageMode: row.imageMode ?? null, durationSeconds: typeof row.duration === 'number' ? row.duration : null };
    });
    // the 抖音号's highest authorization decides what the page's edit form keeps: modules 36728 / 14866 drop library videos and every title unless it is 5 (`WM`)
    const highestAuthType = Number.isInteger(awemeRow?.highestAuthType) ? awemeRow.highestAuthType : null;
    return {
        found, models, problems, dangerous, highestAuthType, aweme,
        report: { materials: { videosAsked: d.addIds.length, videos, ...(aweme.asked ? { awemeVideos: d.addAwemeIds.map((id) => ({ itemId: id, found: aweme.rows.has(id) })), awemeList: { complete: aweme.complete } } : {}), library: { pagesRead: found.pagesRead, complete: found.complete }, titlesChecked: d.addTitles.filter((text) => titleProblem(text) === '').length, awemeHighestAuthType: highestAuthType } },
    };
}

/** The reasons the change cannot be made, from what was read. */
function blockReasonsOf(target, c, held, facts, { overall }) {
    const d = planMaterials(held, target.change);
    const reasons = [];
    if (d.addAwemeIds.length && overall) {
        reasons.push('--add-aweme-video is for 全域 控成本 推商品 plans: adding 抖音号主页视频 to a 乘方 pair has not been captured (its save request is another one), so it is not sent');
    } else if (d.addAwemeIds.length && c.extra.aweme.missing.length) {
        reasons.push(`抖音号主页视频 ${c.extra.aweme.missing.join(', ')} 不在商品 ${target.product} 的挂车视频列表里（first page read${c.extra.aweme.complete ? ', the list ended' : ', the list has more pages that are not read'}）：use an itemId of qianchuan product-videos --product ${target.product}`);
    }
    if ((d.addIds.length > 0 || d.addTitles.length > 0) && c.extra.highestAuthType !== HIGHEST_ACCOUNT_AUTH_AND_CREATE) {
        reasons.push(`the 抖音号's highest authorization is ${c.extra.highestAuthType === null ? 'not given' : c.extra.highestAuthType}, not ${HIGHEST_ACCOUNT_AUTH_AND_CREATE} (账号授权并可创建抖音号内容): the page's edit form drops library videos and every title for such a 抖音号 on load `
            + '(modules 36728 / 14866: `WM`), so it cannot carry self-selected library videos for it; what the platform does with them is not known and this tool does not try');
    }
    if (d.addIds.length) {
        if (c.extra.found.missing.length) reasons.push(`素材 ${c.extra.found.missing.join(', ')} 不在视频库的列表里（read ${c.extra.found.pagesRead} page(s)${c.extra.found.complete ? '' : ', the listing was not read to its end'}）：use a materialId of qianchuan materials --type video`);
        reasons.push(...c.extra.problems);
    }
    for (const x of c.extra.dangerous) reasons.push(`请修改“${x.words[0]}”，否则无法进行下一步 (a title: the page's creative-title check, check-text, names ${x.words.length} word(s))`);
    // the requested state: a video whose row is missing still counts (its reason is above), so that the rules about videos and titles judge what was asked for
    const after = { videos: [...d.keptVideos, ...d.addIds.map((id) => c.extra.models.get(id) ?? { videoId: `missing-${id}`, materialId: id }), ...d.addAwemeIds.map((id) => c.extra.models.get(awemeKey(id)) ?? { videoId: `missing-aweme-${id}`, awemeItemId: id, itemSource: BUSINESS_TYPE_AWEME_INDEX })], titles: [...d.keptTitles, ...d.addTitles.map((title) => ({ title }))] };
    reasons.push(...materialsReasons(after, { limit: limitOf(facts, c.accountFacts, { overall }), lowEfficiencyV2: c.startUp?.white?.lowEfficiencyMaterialV2 === true }));
    return reasons;
}

/**
 * Whether the plan holds a self-selected material before the change and after it (any product, any pair). The platform sets the plan-level adDetailInfo.creativeCombineType itself when that flips:
 * 0 -> 2 was seen the first time a video and a title were added (2026-10-15); the way back is expected to be the reverse, and the first real removal will show.
 */
function holdsAny(facts, target, { overall }) {
    const mine = creativeOf(facts, target, { overall }).creative;
    const holds = (creative) => { const h = heldOf(creative, overall); return h.videos.length + h.titles.length > 0; };
    const others = facts.creatives.some((x) => x !== mine && holds(x));
    const d = planMaterials(heldOf(mine, overall), target.change);
    return { before: others || holds(mine), after: others || d.keptVideos.length + d.addIds.length + d.addAwemeIds.length + d.keptTitles.length + d.addTitles.length > 0 };
}
const COMBINE_TYPE = 'adDetailInfo.creativeCombineType';

/** What the page tells the operator, and what this request does beyond it. */
function effectsOf(target, c, held, flips) {
    const d = planMaterials(held, target.change);
    const out = [];
    if (d.addIds.length) {
        out.push('the videos added are used as SELF-SELECTED materials of the product next to 智能优选 (the material type becomes 智能优选 + 自选素材): the platform delivers the chosen materials and, as before, its own; '
            + 'a video whose audit has not finished (auditStatus in reads.materials) may not be delivered until it passes — what this platform does with it is not known');
    }
    if (d.addAwemeIds.length) {
        out.push('the 抖音号主页视频 added are self-selected materials of the product next to 智能优选; each keeps the work\'s own title (the page does not let it be changed) and stays as it is on the 抖音号 (hideInAweme as the creative holds it)');
    }
    if (flips) out.push('the platform sets adDetailInfo.creativeCombineType itself when the plan\'s first self-selected material is added or its last is taken off (0 -> 2 was seen on the first addition); the read-back sets that path aside and says so');
    if (d.removedVideos.length || d.removedTitles.length) {
        out.push('materials taken off stay in the library (a plan\'s material is a reference); nothing is deleted from the 视频库. They are taken off by leaving them out of the lists the request carries, as the page\'s save does; '
            + 'the read-back of the plan\'s detail says whether the platform removed them');
    }
    return out;
}

function notesOf(target, c, held) {
    const d = planMaterials(held, target.change);
    return [
        ...(d.alreadyIds.length ? [`already on the product, nothing to add for video ${d.alreadyIds.join(', ')}`] : []),
        ...(d.alreadyAwemeIds.length ? [`already on the product, nothing to add for 抖音号主页视频 ${d.alreadyAwemeIds.join(', ')}`] : []),
        ...(d.absentRemove.length ? [`not on the product, nothing to remove for video ${d.absentRemove.join(', ')}`] : []),
        ...(d.alreadyTitles.length ? [`${d.alreadyTitles.length} title(s) already on the product, nothing to add`] : []),
        ...(d.absentTitles.length ? [`${d.absentTitles.length} title(s) not on the product, nothing to remove`] : []),
    ];
}

/** The materials of the product after the change, as models the form's builders take. */
function afterOf(target, c, held) {
    const d = planMaterials(held, target.change);
    const added = [...d.addIds.map((id) => c.extra.models.get(id)), ...d.addAwemeIds.map((id) => c.extra.models.get(awemeKey(id)))];
    if (added.some((m) => m === undefined)) throw new Error('plan-edit-materials: a video being added has no model (the reads that make it block the run first)');
    return { videos: [...d.keptVideos, ...added], titles: [...d.keptTitles, ...d.addTitles.map((title) => ({ title, materialId: undefined, generateMode: undefined }))] };
}

/** How the request of THIS command is evidenced: the whole-form evidence of the other commands, with the materials' field said as it is here (the self-selected branch of the page's code). */
const EVIDENCE = Object.freeze({
    ...FORM_EVIDENCE,
    fields: Object.freeze({
        ...FORM_EVIDENCE.fields,
        'orderInfo.createMultiProductsCreative': 'B — module 52809 → 9741: the stub branch for a plan without self-selected materials, and for this command the self-selected branch (module 89841 `K8`: library videos and ordinary titles); none of the page\'s own requests was ever captured; this tool\'s was accepted by the platform in every real run of 2026-10-15 (docs/VALIDATION.md section 62)',
    }),
});

const makeSpec = (target) => {
    const flipsOf = (facts, { overall }) => { const h = holdsAny(facts, target, { overall }); return h.before !== h.after; };
    const baseSpec = {
        command: 'plan-edit-materials',
        selfSelect: true,
        evidence: EVIDENCE,
        targetOf: () => target,
        currentOf: (facts) => { const r = creativeOf(facts, target, { overall: false }); return r.creative ? currentTextOf(r.creative) : '(the product has no creative)'; },
        unsound: (facts) => {
            const r = creativeOf(facts, target, { overall: false });
            return [...(target.aweme !== null ? ['--aweme is for 乘方 plans (the pair of a product and a 抖音号); this plan is a 全域 plan, whose product has one creative'] : []), ...(r.problem ? [r.problem] : [])];
        },
        desiredOf: (tgt, facts) => { const r = creativeOf(facts, target, { overall: false }); return r.creative ? desiredTextOf(r.creative, target.change) : '(the product has no creative)'; },
        extraReads: async (t, account, tgt, c) => readMaterialInputs(t, account, target, c, heldOf(creativeOf(c.facts, target, { overall: false }).creative), c.aweme),
        blockReasons: (tgt, c) => blockReasonsOf(target, c, heldOf(creativeOf(c.facts, target, { overall: false }).creative), c.facts, { overall: false }),
        apply: (model, tgt, c) => {
            const next = afterOf(target, c, heldOf(creativeOf(c.facts, target, { overall: false }).creative));
            // the page marks the product whose materials the operator touched as edited (module 28743 `er`, on every change of its materials: isUserEdit true), and sends it (module 9741: isUserEdit: f.isUserEdit);
            // the other products keep what they hold
            const state = { ...(model.multiProductsCreative[target.product] ?? {}), videos: next.videos, titles: next.titles, isUserEdit: true };
            const multiProductsCreative = { ...model.multiProductsCreative, [target.product]: state };
            const any = Object.values(multiProductsCreative).some((s) => (s.videos?.length ?? 0) > 0 || (s.titles?.length ?? 0) > 0);
            return { ...model, multiProductsCreative, materialTypes: any ? [MATERIAL.SmartSelect, MATERIAL.SelfSelect] : [MATERIAL.SmartSelect] };
        },
        intended: (tgt, c) => {
            const entry = `adDetailInfo.createMultiProductsCreative[productId=${target.product}]`;
            return {
                // every product's entry may change its form (a stub becomes an entry with empty lists when 自选素材 is first chosen, and back), the target product's must carry the change
                body: ['orderInfo.createMultiProductsCreative', 'orderInfo.adUpdateInfo.uniPromDeleteAllMaterials'],
                required: [`orderInfo.createMultiProductsCreative[productId=${target.product}].createCreativeInfo.proceduralCreative`],
                // the read-back sets aside ONLY what this command writes — the product's three lists and its isUserEdit mark; any other change inside the entry (hideInAweme, enableComment, a kind of material
                // this tool does not know …) is reported by the read-back as the platform's doing
                detail: [`${entry}.isUserEdit`, ...LISTS.map((list) => `${entry}.createCreativeInfo.proceduralCreative.${list}`), ...(flipsOf(c.facts, { overall: false }) ? [COMBINE_TYPE] : [])],
                // the container itself: a smart-only creative holds `proceduralCreative: {}`, a leaf that goes when the lists appear under it — a change of that path only, not of the other keys it may hold
                detailExact: [`${entry}.createCreativeInfo.proceduralCreative`],
            };
        },
        effects: (tgt, c) => effectsOf(target, c, heldOf(creativeOf(c.facts, target, { overall: false }).creative), flipsOf(c.facts, { overall: false })),
        notes: (tgt, c) => notesOf(target, c, heldOf(creativeOf(c.facts, target, { overall: false }).creative)),
        restoreAllowed: () => false,
        restoreNote: 'the way back of a materials change is this command with the opposite --add-video / --remove-video / --title / --remove-title',
    };
    // THE 乘方 BRANCH: the same change on the pair's entry (the multi form's materials field, index~98 module 14866; entry builder `W`)
    const pairOf = (facts) => creativeOf(facts, target, { overall: true });
    const overall = {
        selfSelect: true,
        currentOf: (facts) => { const r = pairOf(facts); return r.creative ? currentTextOf(r.creative, true) : '(no such pair)'; },
        unsound: (facts) => { const r = pairOf(facts); return r.problem ? [r.problem] : []; },
        desiredOf: (tgt, facts) => { const r = pairOf(facts); return r.creative ? desiredTextOf(r.creative, target.change, true) : '(no such pair)'; },
        extraReads: async (t, account, tgt, c) => readMaterialInputs(t, account, target, c, heldOf(pairOf(c.facts).creative, true), c.lookup?.rows?.[pairOf(c.facts).creative.awemeUid], { overall: true }),
        blockReasons: (tgt, c) => blockReasonsOf(target, c, heldOf(pairOf(c.facts).creative, true), c.facts, { overall: true }),
        awemeIds: (tgt, c) => { const r = pairOf(c.facts); return r.creative ? [r.creative.awemeUid] : []; },
        apply: (model, tgt, c) => {
            const r = pairOf(c.facts);
            const next = afterOf(target, c, heldOf(r.creative, true));
            return withPairMaterials(model, target.product, r.creative.awemeUid, next);
        },
        intended: (tgt, c) => {
            const r = pairOf(c.facts);
            const entry = detailPairPath(target.product, r.creative.awemeUid);
            return {
                body: [pairPath(target.product, r.creative.awemeUid)], required: [`${pairPath(target.product, r.creative.awemeUid)}.createCreativeInfo.proceduralCreative`],
                detail: [...LISTS.map((list) => `${entry}.createCreativeInfo.proceduralCreative.${list}`), ...(flipsOf(c.facts, { overall: true }) ? [COMBINE_TYPE] : [])], detailExact: [`${entry}.createCreativeInfo.proceduralCreative`],
            };
        },
        effects: (tgt, c) => effectsOf(target, c, heldOf(pairOf(c.facts).creative, true), flipsOf(c.facts, { overall: true })),
        notes: (tgt, c) => notesOf(target, c, heldOf(pairOf(c.facts).creative, true)),
    };
    const wrapped = withOverall(baseSpec, overall);
    return {
        ...wrapped,
        runOverall: async (args) => {
            if (shouldRouteToCardVideoDelete(args.before.facts, target)) {
                return runCardVideoDelete({
                    opts: args.opts,
                    ctx: args.ctx,
                    t: args.t,
                    account: args.account,
                    planId: target.id,
                    removeIds: target.change.removeVideo,
                    productId: target.product,
                    awemeUid: target.aweme,
                    maxPages: target.maxPages ?? DEFAULT_CARD_MAX_PAGES,
                    prefetchedOverallFacts: args.before.facts,
                    today: args.today,
                });
            }
            return wrapped.runOverall(args);
        },
    };
};

// ---------------------------------------------------------------------------------------------------------------------
// 商品卡（乘方·商品，marGoal 1, adlabScene 1）达人主页视频删除路径（POST /ad/api/pmc/v1/uni-promotion/material/set-opt）

/** 判断一条原始 videoMaterial 记录是否命中调用方传入的 ID（支持 legoMid、videoId、awemeItemId、materialId）。 */
function rawVideoMatches(entry, id) {
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) return false;
    const eq = (v) => v !== undefined && v !== null && String(v) === id;
    return eq(entry.legoMid) || eq(entry.videoId) || (eq(entry.awemeItemId) && String(entry.awemeItemId) !== '0') || eq(entry.materialId);
}

/**
 * 在已有 `--product` 且未传 `--card-video` 时，判断该 乘方·商品 计划的纯 `--remove-video` 是否应自动路由至商品卡 `set-opt` 删除路径：
 * 仅当为纯删视频、计划为 乘方·商品（marGoal 1, adlabScene 1）、目标创意持有达人主页视频（itemSource 1）且待删 ID 不命中素材库视频时才路由，
 * 确保原有素材库视频与标题整表更新路径 100% 不被误伤。
 */
export function shouldRouteToCardVideoDelete(facts, target) {
    if (target.change.addVideo.length > 0 || (target.change.addAwemeVideo?.length ?? 0) > 0 || target.change.title.length > 0 || target.change.removeTitle.length > 0) return false;
    if (target.change.removeVideo.length === 0) return false;
    if (facts.marGoal !== MAR_GOAL_PRODUCT || facts.adlabScene !== ADLAB_SCENE_OVERALL) return false;
    const resolved = creativeOf(facts, target, { overall: true });
    if (!resolved.creative) return false;
    const videos = resolved.creative.videoMaterial ?? [];
    const homepageVideos = videos.filter((v) => v?.itemSource === BUSINESS_TYPE_AWEME_INDEX);
    if (homepageVideos.length === 0) return false;
    const libraryVideos = videos.filter((v) => v?.itemSource !== BUSINESS_TYPE_AWEME_INDEX);
    const matchesLibrary = libraryVideos.some((v) => target.change.removeVideo.some((id) => rawVideoMatches(v, id)));
    return !matchesLibrary;
}

/** 解析 `POST /ad/api/pmc/v1/uni-promotion/material/set-opt` 应答（status_code 0 且无 errorCount/errorDetails/failedReason 即视为受理，最终由读回裁定）。 */
export function parseSetOptAnswer(data, parseOptions) {
    const failures = {};
    for (const key of ['errorCount', 'errorDetails']) if (data?.[key] !== undefined && data[key] !== null) failures[key] = data[key];
    const parsed = parseWriteResponse({ list: [{ id: parseOptions.expectedIds[0] }], ...failures }, { ...parseOptions, idKind: 'id' });
    const failed = data?.failedReason;
    if (failed === undefined || failed === null || (typeof failed === 'object' && !Array.isArray(failed) && Object.keys(failed).length === 0)) return parsed;
    return { ...parsed, anomalies: [...parsed.anomalies, 'the answer carries a failedReason although its status_code says success'], trustworthy: false };
}

/** 从 `adDetailInfo.createMultiProductsCreative` 宽松提取视频、商品、组合映射（不强制校验编辑表单字段，避免误拒新计划或极简夹具）。 */
function extractDetailMeta(creativesRaw) {
    const detailVideos = [];
    const detailProducts = new Set();
    const detailAwemes = new Set();
    const detailPairs = new Set();
    for (const c of Array.isArray(creativesRaw) ? creativesRaw : []) {
        if (c === null || typeof c !== 'object' || Array.isArray(c)) continue;
        const pid = c.productId !== undefined && c.productId !== null ? String(c.productId) : null;
        const uid = c.awemeUid !== undefined && c.awemeUid !== null ? String(c.awemeUid) : null;
        if (pid) detailProducts.add(pid);
        if (uid && uid !== '0') detailAwemes.add(uid);
        if (pid && uid) detailPairs.add(`${pid}:${uid}`);
        const vids = Array.isArray(c.videoMaterial) ? c.videoMaterial : c?.createCreativeInfo?.proceduralCreative?.videoMaterial;
        if (!Array.isArray(vids)) continue;
        for (const v of vids) {
            if (v === null || typeof v !== 'object' || Array.isArray(v)) continue;
            detailVideos.push({
                productId: pid,
                awemeUid: uid,
                legoMid: v.legoMid !== undefined && v.legoMid !== null ? String(v.legoMid) : null,
                videoId: typeof v.videoId === 'string' && v.videoId !== '' ? v.videoId : null,
                awemeItemId: v.awemeItemId !== undefined && v.awemeItemId !== null && String(v.awemeItemId) !== '0' ? String(v.awemeItemId) : null,
                materialId: v.materialId !== undefined && v.materialId !== null ? String(v.materialId) : null,
                itemSource: Number.isSafeInteger(v.itemSource) ? v.itemSource : null,
            });
        }
    }
    return { detailVideos, detailProducts, detailAwemes, detailPairs };
}

/** 独立商品卡删视频模式读取计划状态（GET /ad/api/creation/v1/ad/ad-detail-plus，与 `/overall-prom/detail` 实抓一致）。 */
async function readCardPlanState(t, account, planId) {
    const site = SITES.qianchuan;
    const what = `商品卡计划 ${planId} 的状态`;
    const json = await readJson(t, site, accountGet(site, account, PLAN_DETAIL_PATH, { adid: planId }), { what });
    const state = planStateFrom(json, planId, what);
    const meta = extractDetailMeta(json?.data?.adDetailInfo?.createMultiProductsCreative);
    return { state, ...meta };
}

/** 分页拉取商品卡计划投放中的视频素材列表（POST /ad/api/pmc/v1/uni-promotion/material/list-required）。 */
async function readCardVideos(t, account, { planId, day, maxPages = DEFAULT_CARD_MAX_PAGES, stopWhen = null }) {
    const site = SITES.qianchuan;
    const rows = [];
    for (let page = 1; page <= maxPages; page += 1) {
        const what = `商品卡计划视频素材列表 page ${page}`;
        const offset = (page - 1) * CARD_MATERIAL_LIST_PAGE_SIZE;
        const req = buildRequest({
            site, method: 'POST', path: CARD_MATERIAL_LIST_PATH,
            query: { reqFrom: CARD_CREATIVE_TAB_REQ_FROM, ...accountQuery(account) },
            body: cardVideosListBody({ planId, day, limit: CARD_MATERIAL_LIST_PAGE_SIZE, offset }),
        });
        const pageRows = cardVideosPage(await readJson(t, site, req, { what }), what);
        rows.push(...pageRows);
        const lastPage = pageRows.length < CARD_MATERIAL_LIST_PAGE_SIZE;
        if (typeof stopWhen === 'function' && stopWhen(rows)) return { rows, pages: page, read: rows.length, exhausted: lastPage };
        if (lastPage) return { rows, pages: page, read: rows.length, exhausted: true };
    }
    return { rows, pages: maxPages, read: rows.length, exhausted: false };
}

/** 删前只读校验：GET /ad/api/creation/uni-prom/is-gen-aigc-material?LegoMid=<legoMid>&AdID=<planId>&MarGoal=1。 */
async function readCardAigcCheck(t, account, { planId, legoMid }) {
    const site = SITES.qianchuan;
    const what = `商品卡视频删前校验 is-gen-aigc-material ${legoMid}`;
    const query = cardAigcCheckQuery({ legoMid, planId });
    const json = await readJson(t, site, accountGet(site, account, CARD_AIGC_CHECK_PATH, query), { what });
    return { query, isGenTopAigcMaterial: parseAigcCheck(json, what) };
}

/** 根据调用方传入的 ID 在素材列表和计划详情映射中定位唯一视频行。 */
function matchCardVideoRow(rows, detailVideos, rawId) {
    const direct = rows.find((r) => r.legoMid === rawId || r.videoId === rawId || r.awemeItemId === rawId) ?? null;
    const detailDirect = detailVideos.find((v) => rawVideoMatches(v, rawId)) ?? null;
    if (direct !== null) return { row: direct, detailVideo: detailDirect ?? detailVideos.find((v) => v.legoMid === direct.legoMid || (direct.videoId !== null && v.videoId === direct.videoId)) ?? null };
    if (detailDirect !== null) {
        const mapped = rows.find((r) => (detailDirect.legoMid !== null && r.legoMid === detailDirect.legoMid)
            || (detailDirect.videoId !== null && r.videoId === detailDirect.videoId)
            || (detailDirect.awemeItemId !== null && r.awemeItemId === detailDirect.awemeItemId)) ?? null;
        return { row: mapped, detailVideo: detailDirect };
    }
    return { row: null, detailVideo: null };
}

/** 合并多条串行 runWritePlan 结果为一个供 finishWrite 使用的 run 对象。 */
export function combineSerialRuns(runs, { execute, extraItems = [], stopOverride = null }) {
    const items = [...runs.flatMap((r) => r.items), ...extraItems];
    const notes = [...new Set(runs.flatMap((r) => r.notes ?? []))];
    const sent = runs.filter((r) => r.platformWrites > 0).map((r) => r.sentAsDescribed);
    const sentAsDescribed = sent.includes(false) ? false : sent.length > 0 && sent.every((x) => x === true) ? true : undefined;
    const firstReq = runs.find((r) => r.request !== undefined)?.request;
    const stop = stopOverride ?? runs.find((r) => r.stop !== null && r.stop !== undefined)?.stop ?? null;
    return {
        items,
        summary: summarize(items),
        executed: Boolean(execute),
        platformWrites: runs.reduce((sum, r) => sum + r.platformWrites, 0),
        anomalies: runs.flatMap((r) => r.anomalies ?? []),
        restore: runs.flatMap((r) => r.restore ?? []),
        stop,
        ...(firstReq ? { request: firstReq } : {}),
        ...(sentAsDescribed === undefined ? {} : { sentAsDescribed }),
        ...(notes.length ? { notes } : {}),
    };
}

/** 汇总商品卡计划信息（绝不输出 抖音号 uid、aavid 或店铺 ID）。 */
const cardPlanSummary = (state) => ({
    id: state.id,
    name: state.name,
    marGoal: state.marGoal,
    kind: state.kind,
    adlabScene: state.adlabScene,
    scene: state.scene,
    smartBidType: state.smartBidType,
    adDeliveryType: state.adDeliveryType,
    delivery: state.adDeliveryName,
    deleted: state.deleted,
});

/** 执行商品卡（乘方·商品）达人主页视频删除路径（默认预览零写入，--execute 严格串行单发并读回确认）。 */
async function runCardVideoDelete({ opts, ctx, t, account, planId, removeIds, productId = null, awemeUid = null, maxPages = DEFAULT_CARD_MAX_PAGES, prefetchedOverallFacts = null, today }) {
    const site = SITES.qianchuan;
    const planInfo = prefetchedOverallFacts !== null
        ? {
            state: {
                id: prefetchedOverallFacts.id,
                name: prefetchedOverallFacts.name,
                marGoal: prefetchedOverallFacts.marGoal,
                kind: prefetchedOverallFacts.marGoal === MAR_GOAL_PRODUCT ? 'product' : prefetchedOverallFacts.marGoal === MAR_GOAL_LIVE ? 'live' : 'other',
                adlabScene: prefetchedOverallFacts.adlabScene,
                scene: prefetchedOverallFacts.adlabScene === ADLAB_SCENE_OVERALL ? 'overall' : 'uni',
                smartBidType: prefetchedOverallFacts.smartBidType,
                adDeliveryType: prefetchedOverallFacts.adDeliveryType,
                adDeliveryName: prefetchedOverallFacts.adDeliveryName,
                deleted: prefetchedOverallFacts.adDeliveryType === DELIVERY_DELETED,
            },
            ...extractDetailMeta(prefetchedOverallFacts.creatives),
        }
        : await readCardPlanState(t, account, planId);

    const { state, detailVideos, detailProducts, detailAwemes, detailPairs } = planInfo;
    const planBlocked = [];
    if (state.deleted) {
        planBlocked.push(`the plan reads as deleted (adDeliveryType ${state.adDeliveryType}): nothing is sent`);
    } else if (state.marGoal === MAR_GOAL_LIVE) {
        planBlocked.push('the plan is a 推直播间 plan (marGoal 2): use qianchuan plan-live-video-remove instead; nothing is sent');
    } else if (state.marGoal !== MAR_GOAL_PRODUCT) {
        planBlocked.push(`the plan is not a 推商品 plan (marGoal ${state.marGoal}): 商品卡删视频仅支持 乘方·商品（marGoal 1, adlabScene 1）；nothing is sent`);
    } else if (!isOverallPlan(state)) {
        planBlocked.push(`the plan is not a 乘方·商品 plan (adlabScene ${state.adlabScene ?? 'none'}, scene ${state.scene ?? 'unknown'}): 商品卡删达人主页视频（${CARD_VIDEO_DATASET_KEY} + set-opt）仅在 乘方·商品（marGoal 1, adlabScene 1）实抓；全域推商品素材库视频请带 --product 且勿加 --card-video；nothing is sent`);
    } else {
        if (productId !== null && detailProducts.size > 0 && !detailProducts.has(productId)) {
            planBlocked.push(`product ${productId} has no creative in plan ${planId} (the plan's products: ${[...detailProducts].join(', ')}): nothing is sent`);
        }
        if (awemeUid !== null && productId !== null && detailPairs.size > 0 && !detailPairs.has(`${productId}:${awemeUid}`)) {
            planBlocked.push(`the pair ${productId}:<抖音号> is not in plan ${planId}: nothing is sent`);
        } else if (awemeUid !== null && productId === null && detailAwemes.size > 0 && !detailAwemes.has(awemeUid)) {
            planBlocked.push(`the given 抖音号 is not in plan ${planId}: nothing is sent`);
        }
    }

    const warnings = [];
    const warn = (w) => { warnings.push(w); ctx.note?.(`note: ${w}`); };

    let listResult = null;
    if (planBlocked.length === 0) {
        listResult = await readCardVideos(t, account, {
            planId,
            day: today,
            maxPages,
            stopWhen: (rows) => removeIds.every((rawId) => matchCardVideoRow(rows, detailVideos, rawId).row !== null),
        });
    }

    const resolvedTargets = [];
    const seenLegoMids = new Set();
    const aigcChecks = [];

    for (const rawId of removeIds) {
        const blocked = [...planBlocked];
        let row = null;
        let detailVideo = null;
        let isGenTopAigcMaterial = null;

        if (blocked.length === 0) {
            const matched = matchCardVideoRow(listResult.rows, detailVideos, rawId);
            row = matched.row;
            detailVideo = matched.detailVideo;
            if (row === null) {
                blocked.push(`video ${rawId} is not among the ${listResult.read} active video(s) read from plan ${planId}'s 素材 list (${listResult.pages} page(s)${listResult.exhausted ? '; the list ended — it may already be removed or belong to another plan' : `; give a larger --max-pages than ${maxPages}`}): nothing is sent`);
            } else if (row.videoId === null) {
                blocked.push(`video ${row.legoMid}: the plan's 素材 list row carries no videoId, which set-opt requires; nothing is sent`);
            } else if (detailVideo !== null && detailVideo.itemSource !== null && detailVideo.itemSource !== BUSINESS_TYPE_AWEME_INDEX) {
                blocked.push(`video ${rawId} reads itemSource ${detailVideo.itemSource} in plan ${planId}'s detail, not ${BUSINESS_TYPE_AWEME_INDEX} (达人主页视频): to remove a library video use the whole-form path with --product and without --card-video; nothing is sent`);
            } else if (seenLegoMids.has(row.legoMid)) {
                blocked.push(`video ${rawId} resolves to the same legoMid (${row.legoMid}) as an earlier id in --remove-video: nothing is sent twice`);
            } else {
                seenLegoMids.add(row.legoMid);
                if (detailVideo === null && row.awemeItemId === null) {
                    warn(`video ${row.legoMid} has no AwemeItemId in roi2MaterialVideoPlayInfo and was not listed in ad-detail-plus videoMaterial; verify it is a 达人主页视频 before executing`);
                }
                const check = await readCardAigcCheck(t, account, { planId, legoMid: row.legoMid });
                isGenTopAigcMaterial = check.isGenTopAigcMaterial;
                aigcChecks.push({ requestedId: rawId, legoMid: row.legoMid, path: CARD_AIGC_CHECK_PATH, isGenTopAigcMaterial });
                if (isGenTopAigcMaterial === true) {
                    warn(`is-gen-aigc-material returned isGenTopAigcMaterial: true for video ${row.legoMid}: deleting this video may affect generated top AIGC materials; check in 千川 before executing`);
                }
            }
        }

        const legoMid = row?.legoMid ?? null;
        const videoId = row?.videoId ?? null;
        const itemId = row?.awemeItemId ?? detailVideo?.awemeItemId ?? null;
        const title = row?.title ?? null;
        const ready = blocked.length === 0;
        const delPayload = ready ? cardVideoDeleteBody({ planId, videoId, legoMid }) : null;
        const deletePlan = {
            id: rawId,
            current: row === null ? CARD_NOT_FOUND : CARD_IN_PLAN,
            desired: CARD_NOT_IN_PLAN,
            noChange: false,
            ...(ready ? { idInRequest: true } : {}),
            ...(blocked.length ? { blocked } : {
                previewDetail: `will remove 商品卡 达人主页视频 ${rawId} (legoMid ${legoMid}, videoId ${videoId}${title ? `, 「${title.slice(0, 30)}」` : ''}) from plan ${planId} via set-opt delete${warnings.length ? ' — see warnings' : ''}`,
            }),
        };
        resolvedTargets.push({ rawId, row, detailVideo, legoMid, videoId, itemId, title, isGenTopAigcMaterial, ready, delPayload, deletePlan });
    }

    const runs = [];
    const deleteSteps = [];
    const readBackResults = [];
    const extraItems = [];
    let haltedByStop = null;

    for (let i = 0; i < resolvedTargets.length; i += 1) {
        const entry = resolvedTargets[i];
        const describeDelete = () => planWriteParts(account, CARD_SET_OPT_PATH, entry.delPayload);

        if (!opts.execute || !entry.ready) {
            const stepRun = await runWritePlan({
                execute: opts.execute,
                plans: [entry.deletePlan],
                idKind: 'videoId',
                endpointName: 'uni-promotion/material/set-opt',
                platformIdOf: () => entry.legoMid ?? entry.rawId,
                attempts: () => writeAttempts(t),
                describeRequest: describeDelete,
                send: async () => sendWrite(t, site, buildPlanWrite(describeDelete())),
                parse: parseSetOptAnswer,
                restorable: false,
                maxTargets: 1,
            });
            runs.push(stepRun);
            if (entry.ready) {
                deleteSteps.push({ requestedId: entry.rawId, legoMid: entry.legoMid, videoId: entry.videoId, method: 'POST', path: CARD_SET_OPT_PATH, body: entry.delPayload });
            } else {
                deleteSteps.push({ requestedId: entry.rawId, legoMid: entry.legoMid, videoId: entry.videoId, path: CARD_SET_OPT_PATH, sent: false, blocked: entry.deletePlan.blocked });
            }
            continue;
        }

        // --execute: 严格串行，每次只删 1 条视频，不重试；写后以商品卡素材列表耐心读回确认已移除
        let reads = 1;
        let lastCheck = null;
        const readBackOnce = async () => {
            const after = await readCardVideos(t, account, {
                planId,
                day: today,
                maxPages,
                stopWhen: (rows) => rows.some((r) => r.legoMid === entry.legoMid || r.videoId === entry.videoId),
            });
            const stillPresent = after.rows.some((r) => r.legoMid === entry.legoMid || r.videoId === entry.videoId);
            const inPlan = stillPresent ? true : after.exhausted ? false : null;
            lastCheck = { inPlan, pages: after.pages, videosRead: after.read, listEnded: after.exhausted };
            const value = inPlan === true
                ? CARD_IN_PLAN
                : inPlan === false
                    ? CARD_NOT_IN_PLAN
                    : `unknown (material list truncated at ${after.pages} page(s); increase --max-pages)`;
            return new Map([[entry.rawId, { value }]]);
        };
        const { flag: refusal, send: sendDelete } = watchRefusal(async () => sendWrite(t, site, buildPlanWrite(describeDelete())));
        const stepRun = await runWritePlan({
            execute: true,
            plans: [entry.deletePlan],
            idKind: 'videoId',
            endpointName: 'uni-promotion/material/set-opt',
            platformIdOf: () => entry.legoMid,
            attempts: () => writeAttempts(t),
            describeRequest: describeDelete,
            send: sendDelete,
            parse: parseSetOptAnswer,
            verify: patientVerify(readBackOnce, (p, obs) => obs !== undefined && obs.value === p.current, {
                pause: ctx.sleep,
                refused: () => refusal.refused,
                onReads: (n) => { reads = n; },
            }),
            readValue: (o) => o.value,
            restorable: false,
            maxTargets: 1,
        });
        runs.push(stepRun);
        deleteSteps.push({
            requestedId: entry.rawId,
            legoMid: entry.legoMid,
            videoId: entry.videoId,
            path: CARD_SET_OPT_PATH,
            outcome: stepRun.items[0].outcome,
            platformWrites: stepRun.platformWrites,
            ...(stepRun.request ? { request: stepRun.request } : {}),
        });
        if (lastCheck !== null) {
            readBackResults.push({
                requestedId: entry.rawId,
                legoMid: entry.legoMid,
                videoId: entry.videoId,
                inPlan: lastCheck.inPlan,
                reads,
                pages: lastCheck.pages,
                listEnded: lastCheck.listEnded,
            });
        }
        if (stepRun.stop !== null) {
            haltedByStop = stepRun.stop;
            for (const rem of resolvedTargets.slice(i + 1)) {
                extraItems.push(makeItem('videoId', rem.rawId, {
                    currentValue: rem.deletePlan.current,
                    desiredValue: CARD_NOT_IN_PLAN,
                    detail: `stopped by ${haltedByStop.kind} on an earlier video; set-opt was not sent`,
                    outcome: OUTCOME.FAILED,
                    notSent: true,
                    unlocated: false,
                    blocked: false,
                    restore: null,
                }));
                deleteSteps.push({
                    requestedId: rem.rawId,
                    legoMid: rem.legoMid,
                    videoId: rem.videoId,
                    path: CARD_SET_OPT_PATH,
                    sent: false,
                    reason: `stopped by ${haltedByStop.kind} on an earlier video; set-opt was not sent`,
                });
            }
            break;
        }
    }

    const finalRun = combineSerialRuns(runs, { execute: opts.execute, extraItems, stopOverride: haltedByStop });
    const anyReady = resolvedTargets.some((x) => x.ready);
    if (anyReady) {
        finalRun.notes = [
            ...(finalRun.notes ?? []),
            'restore is empty on purpose: adding 达人主页视频 back to a 商品卡 plan is not supported yet (save request has not been captured); re-add in 千川 UI if needed',
        ];
    }
    const wrote = finalRun.platformWrites > 0;
    const unsettled = finalRun.items.some((it) => it.outcome !== OUTCOME.VERIFIED_SUCCESS && it.outcome !== OUTCOME.FAILED && it.outcome !== OUTCOME.NO_CHANGE_NEEDED);

    return finishWrite({
        site,
        command: 'plan-edit-materials',
        execute: opts.execute,
        run: finalRun,
        ctx,
        extra: {
            mode: 'card-video-delete',
            plan: cardPlanSummary(state),
            videos: resolvedTargets.map((x) => ({
                requestedId: x.rawId,
                legoMid: x.legoMid,
                videoId: x.videoId,
                itemId: x.itemId,
                title: x.title,
                videoSelectedType: x.row?.videoSelectedType ?? null,
                itemSource: x.detailVideo?.itemSource ?? null,
                isGenTopAigcMaterial: x.isGenTopAigcMaterial,
            })),
            ...(listResult === null ? {} : { search: { dataset: CARD_VIDEO_DATASET_KEY, pages: listResult.pages, videosRead: listResult.read, listEnded: listResult.exhausted } }),
            ...(warnings.length ? { warnings } : {}),
            steps: {
                ...(aigcChecks.length ? { aigcChecks } : {}),
                deletes: deleteSteps,
            },
            ...(readBackResults.length ? { readBack: { endpoint: CARD_MATERIAL_LIST_PATH, dataset: CARD_VIDEO_DATASET_KEY, results: readBackResults } } : {}),
            evidence: anyReady ? {
                grade: 'A',
                seenOnTheWire: true,
                caller: '/overall-prom/detail 素材 → 视频 → 删除',
                basis: `POST ${CARD_SET_OPT_PATH} (optType "delete", Vids + LegoMids + UseLegoMid true), pre-check GET ${CARD_AIGC_CHECK_PATH} and list POST ${CARD_MATERIAL_LIST_PATH} (${CARD_VIDEO_DATASET_KEY}) were captured on 2026-12-07 (set-opt intercepted before sending; response shape follows 2026-12-03 capture of the same endpoint; never executed for real by this command)`,
            } : null,
            ...(wrote && unsettled ? { next: 'look at the plan\'s 素材 → 视频 tab before anything else: the video may or may not have been removed. Nothing was retried' } : {}),
        },
    });
}

const isStandaloneCardVideoDelete = (target) => target.cardVideo === true
    || (target.product === null && target.change.removeVideo.length > 0
        && target.change.addVideo.length === 0 && target.change.title.length === 0 && target.change.removeTitle.length === 0);

export async function run(opts, ctx) {
    // the account first (a malformed --aavid is the first usage error, as in every 千川 command), then the target: every usage error comes before a transport exists
    checkAccountOption(opts);
    const target = targetsOf(opts);
    if (isStandaloneCardVideoDelete(target)) {
        const site = SITES.qianchuan;
        const nowMs = typeof ctx.now === 'function' ? ctx.now() : Date.now();
        const today = beijingDate(0, nowMs);
        const t = await makeWriteTransport(site, opts, ctx);
        try {
            identityAdvice(opts, ctx, t);
            const account = await qianchuanWriteContext(t, opts);
            return await runCardVideoDelete({
                opts,
                ctx,
                t,
                account,
                planId: target.id,
                removeIds: target.change.removeVideo,
                productId: target.product,
                awemeUid: target.aweme,
                maxPages: target.maxPages ?? DEFAULT_CARD_MAX_PAGES,
                today,
            });
        } finally {
            t.close();
        }
    }
    return runFormEdit(opts, ctx, makeSpec(target));
}
