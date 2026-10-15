// `qianchuan plan-edit-materials`: put library videos (and the ordinary titles that go with them) on ONE product of a 推商品 plan as SELF-SELECTED materials (自选素材) — the 素材 field of the plan's EDIT form
// (「添加自选素材」), saved with the form's whole-plan request (POST /ad/api/creation/v1/ad/update) — or take them off again. A 控成本 全域 plan takes the 推商品 form's branch (product = a product of the
// plan), a 乘方 plan the multi-抖音号 form's (product, 抖音号 = a pair). The form, its reads and the run are shared (edit-form-body.mjs / edit-overall-body.mjs, edit-form-write.mjs /
// edit-overall-write.mjs); the materials' conversion is plan-materials-body.mjs (modules 89841 `K8`, 9741, 14866, 14037 and the validators 5319 / 57298 / 98717 of the page).
//
// WHY: plan-create-* send 智能优选 only, and every other whole-form edit command REFUSES a plan that carries self-selected materials (saving it as 智能优选 only would delete them), so a video uploaded with
// asset-upload-video could not get into a plan. This command is the one that carries them: its run reads the plan with `reads.selfSelect`, so the unchanged form it builds holds the plan's existing videos and
// titles (library videos and ordinary titles — anything else is refused, with what the creative holds), and the changed form adds or removes the ones asked for.
//
// AVAILABILITY: registered, previewable, and RUN FOR REAL on 2026-10-15 (docs/VALIDATION.md section 62), on tool-made test plans that were paused and dated in the future: a 控成本 plan and a 乘方 plan each took a
// library video and two titles, carried them through a second change (the saved entries sent again) and gave them up again, every step read back by the shared read-back, which compares EVERY field of adDetail
// with the first read. The request is grade B (built from the page's code; none of the page's own was ever captured) but the platform accepted it every time; the saved shape of a self-selected material is
// grade A (seen once, names and kinds: plan-materials-body.mjs savedVideoModel). Not run for real: a plan with two or more products or pairs, --aweme on a product that has several 抖音号, a video that is still
// being audited when the plan is later switched on (the video of the runs read auditStatus 0 and was accepted; whether it is delivered is not known).
// THE PAGE'S RULES, replayed before anything is sent (plan-materials-body.mjs materialsReasons): a product that has a self-selected video must have at least one ordinary title (「至少需要包含一个标题」), and a
// product with a title must have a video (「至少需要包含一个非抖音主页视频或非抖音主页图文」); no video twice; at most 500 materials for a one-product plan, 100 per product for several (no limit with the
// whitelist uni_material_unlimited); at most 30 titles, none twice; a title is 5 to 55 characters as the page counts them (a Chinese character 1, any other 0.5, rounded up), without an emoji, `{` or `}`;
// and the platform's text check (check-text) must name no dangerous word in it.
// WHAT THE REQUEST SENDS: the plan's whole edit form as the page builds it with 自选素材 chosen — uniPromDeleteAllMaterials false (控成本 only) and, for every product (pair), an entry that carries its
// videos ({ coverImage, videoId, imageMode, materialID, teaParams: { uri } }) and titles ({ title, isDynamic false, usedWordList [], materialSceneType 0 }), empty lists for a product with none. The material
// type stays 智能优选 + 自选素材: what the platform delivers beyond the chosen materials (智能优选 still generates its own) is not changed by this command. When the last video and title of the plan are taken off, the
// form goes back to 智能优选 only (uniPromDeleteAllMaterials true) — the page's own unticking of 自选素材.
// NOT SUPPORTED, refused with the reason: image / 图文 materials, 抖音号 homepage videos, cross-advertiser or 星选 videos, titles of another type or with dynamic words, excluded materials, a plan whose saved materials
// carry something this tool does not carry. The way back of an addition is the same command with --remove-video / --remove-title (the result's `restore` is empty on purpose).

import { usageError } from '../../errors.mjs';
import { TRANSPORT_OPTIONS } from '../../transports.mjs';
import { WRITE_HELP, WRITE_OPTIONS, parseIdList } from '../../write-command.mjs';
import { ACCOUNT_OPTIONS, checkAccountOption } from './common.mjs';
import { readDangerWords } from './create-reads.mjs';
import { HIGHEST_ACCOUNT_AUTH_AND_CREATE, MATERIAL } from './edit-form-body.mjs';
import { FORM_EVIDENCE, FORM_HELP, runFormEdit } from './edit-form-write.mjs';
import { detailPairPath, pairPath, withPairMaterials } from './edit-overall-body.mjs';
import { OVERALL_HELP, withOverall } from './edit-overall-write.mjs';
import { findMaterials } from './material-state.mjs';
import { ID_HINT, OUTCOMES_HELP, RESTORE_HELP, SCOPE_HELP, WRITE_ACCOUNT_HELP, WRITE_TRANSPORT_HELP } from './plan-common.mjs';
import { MATERIALS_MAX_MULTI, MATERIALS_MAX_SINGLE, libraryVideoModel, materialsReasons, savedMaterialsOf, titleProblem } from './plan-materials-body.mjs';

/** The most library videos one run adds, and the most titles: the page's own limits are far above (500 / 30), a run is a small change. */
const MAX_VIDEOS = 50;
const MAX_TITLES = 30;
/** The lists of a creative's proceduralCreative this command writes (the read-back sets aside only these). */
const LISTS = ['videoMaterial', 'imageMaterial', 'titleMaterial'];
/** The listing pages read to find the videos being added (50 rows a page). */
const LIBRARY_PAGES = 10;

export const options = {
    id: { type: 'string' }, product: { type: 'string' }, aweme: { type: 'string' },
    'add-video': { type: 'string' }, 'remove-video': { type: 'string' }, title: { type: 'list' }, 'remove-title': { type: 'list' },
    ...ACCOUNT_OPTIONS, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy qianchuan plan-edit-materials — put library videos and their titles on ONE product of a 推商品 plan as self-selected materials, or take them off (WRITE: a preview unless --execute)

  --id <id>               the plan's id (digits; ONE plan per run) — the "id" of a row of qianchuan uni-campaigns (see Scope below)
  --product <id>          the product the materials belong to (digits): a product of the plan
  --aweme <id>            乘方 plans only: the 抖音号 of the pair (product, 抖音号) — required when the product has several 抖音号 in the plan, else the one it has
  --add-video <id>[,…]    library videos to ADD: the "materialId" of a row of qianchuan materials --type video (at most ${MAX_VIDEOS}); the row's cover and file address are read from the library listing
  --remove-video <id>[,…] videos to TAKE OFF: a materialId (or the video's Vid) of a video the product holds
  --title <text>          an ordinary creative title to ADD (repeat the flag for several; at most ${MAX_TITLES}); 5 to 55 characters as the page counts them (a Chinese character 1, any other character 0.5,
                          rounded up), no emoji, no { or }; the platform's text check must name no dangerous word in it. THE PAGE REQUIRES A TITLE WITH A VIDEO: a product that ends up with a video
                          and no title is refused (and a title without a video)
  --remove-title <text>   a title to TAKE OFF (repeat for several): the exact text
${WRITE_ACCOUNT_HELP}${WRITE_HELP}  --no-open            do not open a background tab when no 千川 tab is open
${WRITE_TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Platform function: 「添加自选素材」 of a 全域推广 推商品 plan's edit form (the 素材 field, saved with 保存): the material type gets 自选素材 next to 智能优选, and the product's creative carries the chosen library
videos and titles. The body differs from the unchanged form only at the product's creative (and uniPromDeleteAllMaterials on a 控成本 plan the first time a material is added, or the last is taken off); the
plan's other products carry the videos and titles they already hold (empty lists for a product that holds none), as the page sends them. Evidence grade B: built from the page's code, none of the page's own requests captured — run for real on 2026-10-15 on paused test plans (a 控成本 plan and a 乘方 plan, docs/VALIDATION.md section 62), the platform
accepted every update and the read-back confirmed each. A new real run is a written agreement and a plan this tool made (or one you chose).
SEEN IN THE REAL RUNS: the platform accepts a video that is still being audited (a video uploaded just now reads auditStatus 0 — the preview shows each video's auditStatus and materialDeliveryStatus, numbers; whether it
is delivered before the audit passes is NOT known); it saves a video with the library materialId as legoMid and a materialId of its own (a saved video is told by legoMid); it signs the cover's and the file's
addresses anew on every read (the read-back and the freshness check look past them); it sets adDetailInfo.creativeCombineType itself, 0 -> 2 when the plan's first self-selected material is added and back to 0 when
its last is taken off (set aside, and only then); a material left out of the lists is gone from the plan, a saved material sent again keeps its ids.
Refused before anything is sent (FAILED, nothing sent): a product that is not in the plan or a pair that is not; a video that is not in the 视频库 listing; the page's rules above; a plan that already holds
self-selected materials of a kind this tool does not carry (images, 抖音号 homepage / cross-advertiser / 星选 videos, titles with dynamic words); excluded materials; and everything the other whole-form
commands refuse.
${SCOPE_HELP}${FORM_HELP}${OVERALL_HELP}THE EXCEPTION to the two paragraphs above, which list self-selected materials or titles among the plans a whole-form command refuses: THIS command is the one that carries them (a plan's library
videos and ordinary titles; the kinds it does not carry are refused with what the creative holds).
On a 乘方 plan the materials are the multi form's per PAIR (index~98 module 14866, the entry builder \`W\`): the entry of the pair carries them, the plan-level creativeSetting.hideInAweme follows as the page computes it.
${OUTCOMES_HELP}${RESTORE_HELP}The way back of an addition is this command with --remove-video / --remove-title for what it added; \`restore\` in the result is empty on purpose.`;

const DIGITS = /^[1-9]\d{0,31}$/;
const VID = /^[A-Za-z0-9_-]{8,64}$/;
const list = (v) => (v === undefined ? [] : Array.isArray(v) ? v : [v]);

/** The target: { id, product, aweme, change: { addVideo, removeVideo, title, removeTitle } }. Usage errors only. */
export function targetsOf(opts) {
    if (opts.id === undefined || opts.id === '') throw usageError('--id is required', ID_HINT);
    if (opts.product === undefined || opts.product === '') throw usageError('--product is required: the product the materials belong to');
    const [id] = parseIdList(opts.id, { name: 'id', max: 1 });
    const [product] = parseIdList(opts.product, { name: 'product', max: 1 });
    let aweme = null;
    if (opts.aweme !== undefined) [aweme] = parseIdList(opts.aweme, { name: 'aweme', max: 1 });
    const addVideo = opts['add-video'] === undefined ? [] : parseIdList(opts['add-video'], { name: 'add-video', max: MAX_VIDEOS });
    const removeVideo = opts['remove-video'] === undefined ? [] : String(opts['remove-video']).split(',').map((s) => s.trim()).filter(Boolean);
    for (const r of removeVideo) if (!DIGITS.test(r) && !VID.test(r)) throw usageError(`--remove-video takes a materialId (digits) or a video's Vid, not ${JSON.stringify(r.slice(0, 40))}`);
    if (removeVideo.length > MAX_VIDEOS) throw usageError(`--remove-video takes at most ${MAX_VIDEOS} videos`);
    const title = list(opts.title).map(String);
    const removeTitle = list(opts['remove-title']).map(String);
    for (const [flag, texts] of [['title', title], ['remove-title', removeTitle]]) {
        if (texts.some((x) => x.trim() === '')) throw usageError(`--${flag} is a text that says something`);
        if (texts.length > MAX_TITLES) throw usageError(`--${flag} takes at most ${MAX_TITLES} titles`);
    }
    if (addVideo.length + removeVideo.length + title.length + removeTitle.length === 0) throw usageError('give at least one of --add-video, --remove-video, --title, --remove-title');
    const both = addVideo.filter((x) => removeVideo.includes(x));
    if (both.length) throw usageError(`${both.join(', ')} is in both --add-video and --remove-video`);
    const bothTitles = title.filter((x) => removeTitle.includes(x));
    if (bothTitles.length) throw usageError('a title is in both --title and --remove-title');
    return { id, product, aweme, from: null, change: { addVideo, removeVideo, title, removeTitle } };
}

/**
 * The identity of a video in the plan: the LIBRARY materialId. A video just picked is its library row's materialId; a saved one has it as legoMid (the platform makes a new materialId of its own for
 * the plan's reference — seen live 2026-10-15; the page tells them apart by `legoMid || materialId`, module 89028), else its materialId, else its Vid.
 */
const keyOf = (model) => model.legoMid ?? model.materialId ?? model.videoId;
/** Whether an id the operator gave (a library materialId, a Vid, or the id the plan's detail shows as materialId) names this video. */
const matches = (model, id) => model.legoMid === id || model.materialId === id || model.videoId === id;

/**
 * What the change does to a product's materials: held = savedMaterialsOf(creative) ({ videos, titles }). Pure; knows only the ids and texts (the added videos' rows come later).
 * @returns {{ keptVideos: object[], addIds: string[], alreadyIds: string[], removedVideos: object[], absentRemove: string[], keptTitles: object[], addTitles: string[], alreadyTitles: string[], removedTitles: object[], absentTitles: string[] }}
 */
export function planMaterials(held, change) {
    const removedVideos = held.videos.filter((v) => change.removeVideo.some((id) => matches(v, id)));
    const keptVideos = held.videos.filter((v) => !removedVideos.includes(v));
    const absentRemove = change.removeVideo.filter((id) => !held.videos.some((v) => matches(v, id)));
    const alreadyIds = change.addVideo.filter((id) => keptVideos.some((v) => matches(v, id)));
    const addIds = [...new Set(change.addVideo.filter((id) => !alreadyIds.includes(id)))];
    const removedTitles = held.titles.filter((x) => change.removeTitle.includes(x.title));
    const keptTitles = held.titles.filter((x) => !removedTitles.includes(x));
    const absentTitles = change.removeTitle.filter((text) => !held.titles.some((x) => x.title === text));
    const alreadyTitles = change.title.filter((text) => keptTitles.some((x) => x.title === text));
    const addTitles = [...new Set(change.title.filter((text) => !alreadyTitles.includes(text)))];
    return { keptVideos, addIds, alreadyIds, removedVideos, absentRemove, keptTitles, addTitles, alreadyTitles, removedTitles, absentTitles };
}

/** The value as the command spells it (compared with the read-back): the videos' keys and the titles, sorted, as JSON text. */
export const valueText = (videoKeys, titles) => JSON.stringify({ videos: [...videoKeys].sort(), titles: [...titles].sort() });

const heldOf = (creative) => savedMaterialsOf(creative);
const currentTextOf = (creative) => { const h = heldOf(creative); return valueText(h.videos.map(keyOf), h.titles.map((x) => x.title)); };
const desiredTextOf = (creative, change) => {
    const d = planMaterials(heldOf(creative), change);
    return valueText([...d.keptVideos.map(keyOf), ...d.addIds], [...d.keptTitles.map((x) => x.title), ...d.addTitles]);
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

/** What the command reads besides the form's own reads: the library rows of the videos being added, and the text check of the titles being added. */
async function readMaterialInputs(t, account, target, c, held, awemeRow) {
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
    const videos = d.addIds.map((id) => {
        const row = found.rows.get(id);
        return row === undefined ? { materialId: id, found: false } : { materialId: id, found: true, auditStatus: row.auditStatus ?? null, deliveryStatus: row.materialDeliveryStatus ?? null, imageMode: row.imageMode ?? null, durationSeconds: typeof row.duration === 'number' ? row.duration : null };
    });
    // the 抖音号's highest authorization decides what the page's edit form keeps: modules 36728 / 14866 drop library videos and every title unless it is 5 (`WM`)
    const highestAuthType = Number.isInteger(awemeRow?.highestAuthType) ? awemeRow.highestAuthType : null;
    return {
        found, models, problems, dangerous, highestAuthType,
        report: { materials: { videosAsked: d.addIds.length, videos, library: { pagesRead: found.pagesRead, complete: found.complete }, titlesChecked: d.addTitles.filter((text) => titleProblem(text) === '').length, awemeHighestAuthType: highestAuthType } },
    };
}

/** The reasons the change cannot be made, from what was read. */
function blockReasonsOf(target, c, held, facts, { overall }) {
    const d = planMaterials(held, target.change);
    const reasons = [];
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
    const after = { videos: [...d.keptVideos, ...d.addIds.map((id) => c.extra.models.get(id) ?? { videoId: `missing-${id}`, materialId: id })], titles: [...d.keptTitles, ...d.addTitles.map((title) => ({ title }))] };
    reasons.push(...materialsReasons(after, { limit: limitOf(facts, c.accountFacts, { overall }), lowEfficiencyV2: c.startUp?.white?.lowEfficiencyMaterialV2 === true }));
    return reasons;
}

/**
 * Whether the plan holds a self-selected material before the change and after it (any product, any pair). The platform sets the plan-level adDetailInfo.creativeCombineType itself when that flips:
 * 0 -> 2 was seen the first time a video and a title were added (2026-10-15); the way back is expected to be the reverse, and the first real removal will show.
 */
function holdsAny(facts, target, { overall }) {
    const mine = creativeOf(facts, target, { overall }).creative;
    const holds = (creative) => { const h = heldOf(creative); return h.videos.length + h.titles.length > 0; };
    const others = facts.creatives.some((x) => x !== mine && holds(x));
    const d = planMaterials(heldOf(mine), target.change);
    return { before: others || holds(mine), after: others || d.keptVideos.length + d.addIds.length + d.keptTitles.length + d.addTitles.length > 0 };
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
        ...(d.absentRemove.length ? [`not on the product, nothing to remove for video ${d.absentRemove.join(', ')}`] : []),
        ...(d.alreadyTitles.length ? [`${d.alreadyTitles.length} title(s) already on the product, nothing to add`] : []),
        ...(d.absentTitles.length ? [`${d.absentTitles.length} title(s) not on the product, nothing to remove`] : []),
    ];
}

/** The materials of the product after the change, as models the form's builders take. */
function afterOf(target, c, held) {
    const d = planMaterials(held, target.change);
    const added = d.addIds.map((id) => c.extra.models.get(id));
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
        currentOf: (facts) => { const r = pairOf(facts); return r.creative ? currentTextOf(r.creative) : '(no such pair)'; },
        unsound: (facts) => { const r = pairOf(facts); return r.problem ? [r.problem] : []; },
        desiredOf: (tgt, facts) => { const r = pairOf(facts); return r.creative ? desiredTextOf(r.creative, target.change) : '(no such pair)'; },
        extraReads: async (t, account, tgt, c) => readMaterialInputs(t, account, target, c, heldOf(pairOf(c.facts).creative), c.lookup?.rows?.[pairOf(c.facts).creative.awemeUid]),
        blockReasons: (tgt, c) => blockReasonsOf(target, c, heldOf(pairOf(c.facts).creative), c.facts, { overall: true }),
        awemeIds: (tgt, c) => { const r = pairOf(c.facts); return r.creative ? [r.creative.awemeUid] : []; },
        apply: (model, tgt, c) => {
            const r = pairOf(c.facts);
            const next = afterOf(target, c, heldOf(r.creative));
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
        effects: (tgt, c) => effectsOf(target, c, heldOf(pairOf(c.facts).creative), flipsOf(c.facts, { overall: true })),
        notes: (tgt, c) => notesOf(target, c, heldOf(pairOf(c.facts).creative)),
    };
    return withOverall(baseSpec, overall);
};

export async function run(opts, ctx) {
    // the account first (a malformed --aavid is the first usage error, as in every 千川 command), then the target: every usage error comes before a transport exists
    checkAccountOption(opts);
    const target = targetsOf(opts);
    return runFormEdit(opts, ctx, makeSpec(target));
}
