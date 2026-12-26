// 买点洞察 (demand insight), read only: /app-seller/product-demand-insight, the frontend `sellerark` (md5, launcher 4.1.5-2). Pure: the requests the page sends (captured 2026-10-13; the
// forms and the meaning of the fields read from the page code, sellerark chunks 782 / 8527 / 5697) and a strict reading of each answer. What the platform does that a caller must know
// (probed with the guarded `xhs probe` 2026-10-13, docs/VALIDATION.md):
//
//   * every key is snake_case on the wire (the page's camelCase goes through the client's `transform: true`); the answers are snake_case too;
//   * an unknown, a malformed or a NON-LEAF category id asked for its demands (get_category_demand_list) is answered ok with an empty demand list, exactly like a leaf that has no
//     demands (the non-leaf also carries a buyable_item_count): an empty list proves nothing about the id. A non-empty list echoes leaf_category_id on every row, so that is held to the row;
//   * the category tree (POST get_category_tree_for_buy_point {category_id: ""|<id>}) answers the next level; a LEAF answers an empty category_list, an UNKNOWN id answers ok with data null;
//   * query_note_for_selling_point answers ok at the top and carries its own verdict in data.result = {success, code, message}: a demand that is unknown or is not one of the leaf's is
//     success false / code -802 / "买点需求与叶子类目不匹配" with no note_list, a page past the end is success false / code 999 / "fromIndex(n) > toIndex(total)". An order_field_type the platform
//     does not know (anything but exposure | click | gmv | interaction) is NOT an error: ok, an empty list, total_count 0 — so the order is checked before it is sent;
//   * the four orders answer four different candidate sets (for one demand: four different totals, hundreds of notes each) — the parameter is applied — but a row carries no exposure, click, gmv or
//     interaction figure and its like / comment / collect counts are not in any order a sum or a weighting explains: the sort cannot be held to the rows;
//   * a page size above the page's 10 is honoured (20 and 100 probed); page_no is 1-based and consistent across sizes (page 2 of 10 = rows 11-20 of a page of 20);
//   * an unknown demand id on get_demand_detail is HTTP 200, code 999, success false, msg "ok", data null (a refusal, not an empty answer).
//
// Never sent: anything of the 智能创作笔记 flow (note/*, get_crowdinfo_list_by_inspiration, goods lists, AIGC tasks), the page's tracking events, creating or publishing a note. Never returned by
// default: the notes' title, text, image link, author (name, id, avatar) and xsec_token — third-party content — and the seller's item images; --raw returns the rows as sent.

import { XhsError, usageError } from '../errors.mjs';

const changed = (message) => new XhsError('SCHEMA_MISMATCH', message, { hint: 'The response shape may have changed — capture the page and compare. Nothing was returned.' });
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const wholeNumber = (v) => typeof v === 'number' && Number.isInteger(v);
const text = (v) => typeof v === 'string' && v !== '';

export const DEMAND_APP = 'sellerark';
/** The scenario the page asks the gray list about (page code: check_seller_is_in_gray {scenario: "PRODUCT_DEMAND_INSIGHT"}). */
export const GRAY_SCENARIO = 'PRODUCT_DEMAND_INSIGHT';
export const PATHS = Object.freeze({
    gray: '/edith/api/seller/check_seller_is_in_gray',
    tree: '/edith/api/seller/get_category_tree_for_buy_point',
    search: '/edith/api/seller/search_leaf_category_nodes_for_buy_point',
    demands: '/edith/api/seller/get_category_demand_list',
    detail: '/edith/api/seller/get_demand_detail',
    notes: '/edith/api/seller/query_note_for_selling_point',
    items: '/edith/api/seller/search_items_by_leaf_category',
});

/** The note orders the page offers (NoteList `s`, in the page's order), each with the page's label. */
export const ORDERS = Object.freeze({ exposure: '高曝光', click: '高点击', gmv: '高成交', interaction: '高互动' });
export const DEFAULT_ORDER = 'exposure';
/** The page's note pager: 10 a page. The platform honours more (probed to 100); this tool allows up to 100. The items list was probed at 2, 3 and 20: this tool allows up to 20. */
export const NOTE_PAGE_DEFAULT = 10;
export const NOTE_PAGE_MAX = 100;
export const ITEM_PAGE_DEFAULT = 10;
export const ITEM_PAGE_MAX = 20;
/** The page's own limit on the depth of the category cascader (`limitLevel || 10`). */
export const MAX_CATEGORY_DEPTH = 10;

export const CATEGORY_ID = /^[0-9a-f]{24}$/;
const DEMAND_ID = /^[1-9]\d{0,14}$/;

// ── what the caller types, checked before anything is sent ──

/** A category id as the platform spells it (24 lowercase hex characters, every id seen): a typo is otherwise answered with an empty list, not an error. */
export function categoryId(value, what = 'a category id') {
    const s = String(value ?? '').trim();
    if (!CATEGORY_ID.test(s)) throw usageError(`${what} must be 24 lowercase hex characters like the ids of "xhs demand-insight --view categories" (got "${s}"); the platform answers an id it does not know with an empty list, so a mistyped one would look like "no demands"`);
    return s;
}

/** --category-path a,b,c → ["a", "b", "c"]: the ids from a first-level category down to a leaf, as the page's ?categoryIds= carries them. */
export function categoryPath(value) {
    const ids = String(value ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    if (ids.length === 0) throw usageError('--category-path needs the ids from a first-level category down to a leaf, comma-separated');
    if (ids.length > MAX_CATEGORY_DEPTH) throw usageError(`--category-path is at most ${MAX_CATEGORY_DEPTH} levels deep (the page's own limit)`);
    ids.forEach((id) => categoryId(id, '--category-path'));
    if (new Set(ids).size !== ids.length) throw usageError('--category-path repeats an id');
    return ids;
}

export function demandId(value) {
    const s = String(value ?? '').trim();
    if (!DEMAND_ID.test(s)) throw usageError(`--demand must be a demand id from the demand list: digits only (got "${s}")`);
    return Number(s);
}

export function noteOrder(value) {
    const s = String(value ?? DEFAULT_ORDER).trim();
    if (!Object.hasOwn(ORDERS, s)) {
        throw usageError(`--order must be one of ${Object.keys(ORDERS).join(' | ')} (got "${s}"); the platform answers any other name with an empty list and a total of 0, which looks like "no notes"`);
    }
    return s;
}

// ── the requests, with the page's keys (snake_case on the wire) ──

export const grayQuery = () => ({ scenario: GRAY_SCENARIO });
/** The tree request: the root is the empty id (the page's first call). */
export const treeBody = (parentId = '') => ({ category_id: parentId });
export const searchBody = (searchKey) => ({ search_key: searchKey });
export const demandsQuery = (leafId) => ({ leaf_category_id: leafId });
export const detailQuery = (demand) => ({ demand_id: demand });
/** The notes request: the page's keys in the page's order; `demand` is the demand id as TEXT (the page sends String(demandId)). */
export function notesQuery({ leafId, demand, order = DEFAULT_ORDER, page = 1, size = NOTE_PAGE_DEFAULT }) {
    if (!Number.isInteger(page) || page < 1) throw usageError(`the note page must be a whole number from 1 (got ${page}); the platform counts from 1`);
    if (!Number.isInteger(size) || size < 1) throw usageError(`the note page size must be a positive whole number (got ${size})`);
    return { leaf_category_id: leafId, demand: String(demand), order_field_type: order, page_no: page, page_size: size };
}
export function itemsBody({ leafId, page = 1, size = ITEM_PAGE_DEFAULT }) {
    if (!Number.isInteger(page) || page < 1) throw usageError(`the item page must be a whole number from 1 (got ${page})`);
    if (!Number.isInteger(size) || size < 1) throw usageError(`the item page size must be a positive whole number (got ${size})`);
    return { leaf_category_id: leafId, page_no: page, page_size: size };
}

// ── the gray list ──

/** check_seller_is_in_gray → { inGray }. The page shows its content only for true and "您暂无该功能的使用权限" otherwise. */
export function readGray(data) {
    if (!isObject(data)) throw changed('买点洞察 灰度: the answer\'s data is not an object');
    if (typeof data.is_in_gray !== 'boolean') throw changed(`买点洞察 灰度: is_in_gray is not a boolean (${JSON.stringify(data.is_in_gray)})`);
    return { inGray: data.is_in_gray };
}

// ── the category tree ──

function categoryNode(c, at) {
    if (!isObject(c)) throw changed(`${at} is not an object`);
    if (!text(c.category_id)) throw changed(`${at} has no category_id`);
    if (!text(c.category_name)) throw changed(`${at} (${c.category_id}) has no category_name`);
    if (typeof c.is_leaf !== 'boolean') throw changed(`${at} (${c.category_id}) has no is_leaf flag`);
    if (!wholeNumber(c.level) || c.level < 1) throw changed(`${at} (${c.category_id}) has no level (got ${JSON.stringify(c.level)})`);
    return { id: c.category_id, name: c.category_name, level: c.level, isLeaf: c.is_leaf };
}

/**
 * get_category_tree_for_buy_point's `data` → { children }: the categories directly under `parentId` ("" is the root: the first-level categories of the shop's on-shelf items).
 * A leaf answers an empty list; an id the platform does not know answers `data: null` — NOT_FOUND here, never an empty list. `parentLevel` (the parent's level, when known) makes
 * the children's level checkable: one more than the parent's (the root's children are level 1).
 */
export function readCategoryChildren(data, { parentId = '', parentLevel = null } = {}) {
    if (data === null) {
        throw new XhsError('NOT_FOUND', `the platform answered ok with data: null for category ${parentId || '(root)'}, which is how it says it does not know that id (a leaf answers an empty list); nothing was returned`,
            { hint: 'List the categories with "xhs demand-insight --view categories", or search by name with --search.' });
    }
    if (!isObject(data)) throw changed('类目树: the answer\'s data is not an object');
    if (!Array.isArray(data.category_list)) throw changed('类目树: the answer has no category_list; a missing list is not "no children"');
    const expected = parentId === '' ? 1 : parentLevel === null ? null : parentLevel + 1;
    const seen = new Set();
    const children = data.category_list.map((c, i) => {
        const n = categoryNode(c, `类目树: category ${i + 1}`);
        if (seen.has(n.id)) throw changed(`类目树: category ${n.id} appears twice under ${parentId || 'the root'}`);
        seen.add(n.id);
        if (expected !== null && n.level !== expected) throw changed(`类目树: category ${n.id} is level ${n.level} under ${parentId || 'the root'}; one level below it is ${expected}`);
        return n;
    });
    return { children };
}

/**
 * search_leaf_category_nodes_for_buy_point's `data` → { matches, orphanPaths }: leaf categories matching the text, each with its path from the first level (data.paths[id], the
 * chain of {id, name, level, isLeaf}) — the chain must end at the category itself, run level 1, 2, 3 … and its names must be the row's category_path joined by " > ". A search with
 * no match is { category_list: [], paths: {} }. `containsSearch` says whether the row's path contains the text asked (case-insensitive): the platform's matching rules are not
 * stated, so a row that does not is reported as one the search could not be held to, not refused. `orphanPaths` are paths entries that no match owns.
 */
export function readCategorySearch(data, { search } = {}) {
    if (!isObject(data)) throw changed('类目搜索: the answer\'s data is not an object');
    if (!Array.isArray(data.category_list)) throw changed('类目搜索: the answer has no category_list; a missing list is not "no match"');
    if (!isObject(data.paths)) throw changed('类目搜索: the answer has no paths object');
    const needle = typeof search === 'string' ? search.toLowerCase() : null;
    const seen = new Set();
    const matches = data.category_list.map((c, i) => {
        const at = `类目搜索: match ${i + 1}`;
        const n = categoryNode(c, at);
        if (!text(c.category_path)) throw changed(`${at} (${n.id}) has no category_path`);
        if (seen.has(n.id)) throw changed(`${at}: category ${n.id} appears twice`);
        seen.add(n.id);
        const chainWire = data.paths[n.id];
        if (!Array.isArray(chainWire) || chainWire.length === 0) throw changed(`${at} (${n.id}) has no entry in paths; a match without its path is a changed answer`);
        const chain = chainWire.map((p, j) => categoryNode(p, `${at}: path step ${j + 1}`));
        if (chain[chain.length - 1].id !== n.id) throw changed(`${at}: the path of ${n.id} ends at ${chain[chain.length - 1].id}, not at the category itself`);
        chain.forEach((p, j) => { if (p.level !== j + 1) throw changed(`${at}: path step ${j + 1} of ${n.id} is level ${p.level}`); });
        const joined = chain.map((p) => p.name).join(' > ');
        if (joined !== c.category_path) throw changed(`${at}: the path steps of ${n.id} read "${joined}" but category_path says "${c.category_path}"`);
        return { ...n, path: c.category_path, chain, containsSearch: needle === null ? null : c.category_path.toLowerCase().includes(needle) };
    });
    return { matches, orphanPaths: Object.keys(data.paths).filter((id) => !seen.has(id)).sort() };
}

// ── the demand list ──

/**
 * "1234万" / "1.5亿" / "980" → { text, people }: the platform's own spelling and its value in people (the page prints it as "N人有需求"). The number is only as exact as the text:
 * the platform rounds to the shown digits. A text in no form this reads keeps `people: null` — never a guess.
 */
export function crowdScale(value) {
    if (typeof value !== 'string' || value.trim() === '') return null;
    const t = value.trim();
    const m = /^(\d+(?:\.\d+)?)(万|亿)?$/.exec(t);
    if (!m) return { text: t, people: null };
    const unit = m[2] === '万' ? 10000 : m[2] === '亿' ? 100000000 : 1;
    return { text: t, people: Math.round(Number(m[1]) * unit) };
}

/**
 * get_category_demand_list's `data` → { rows, buyableItemCount, leaf }. Strict: demand_info_list must be a list (present and empty for a leaf without demands) and
 * buyable_item_count a count; every row must be the asked leaf's (leaf_category_id echoes the request — the platform's way of answering an id it does not know is an empty list, so
 * a row of another category means the answer is not for this id), have a numeric demand_id (once) and a demand_title. crowd_scale is optional (some rows have none — the page then shows
 * no "人有需求"). `leaf` is the one name the rows carry, or null for an empty list.
 */
export function readDemandList(data, { leafId }) {
    if (!isObject(data)) throw changed('需求列表: the answer\'s data is not an object');
    if (!Array.isArray(data.demand_info_list)) throw changed('需求列表: the answer has no demand_info_list; a missing list is not "no demands"');
    if (!wholeNumber(data.buyable_item_count) || data.buyable_item_count < 0) throw changed(`需求列表: buyable_item_count is not a count (${JSON.stringify(data.buyable_item_count)})`);
    const seen = new Set();
    let name = null;
    const rows = data.demand_info_list.map((d, i) => {
        const at = `需求列表: demand ${i + 1}`;
        if (!isObject(d)) throw changed(`${at} is not an object`);
        if (!wholeNumber(d.demand_id) || d.demand_id < 1) throw changed(`${at} has no numeric demand_id (${JSON.stringify(d.demand_id)})`);
        if (seen.has(d.demand_id)) throw changed(`${at}: demand ${d.demand_id} appears twice`);
        seen.add(d.demand_id);
        if (!text(d.demand_title)) throw changed(`${at} (${d.demand_id}) has no demand_title`);
        if (d.leaf_category_id !== leafId) throw changed(`${at} (${d.demand_id}) belongs to category ${JSON.stringify(d.leaf_category_id)}, not to the asked ${leafId}; the platform did not answer the category that was asked`);
        if (!text(d.leaf_category_name)) throw changed(`${at} (${d.demand_id}) has no leaf_category_name`);
        if (name !== null && d.leaf_category_name !== name) throw changed(`${at}: category name ${JSON.stringify(d.leaf_category_name)} differs from ${JSON.stringify(name)} on an earlier row of the same leaf`);
        name = d.leaf_category_name;
        if (typeof d.is_risk_word !== 'boolean') throw changed(`${at} (${d.demand_id}) has no is_risk_word flag`);
        if (!wholeNumber(d.crowd_id)) throw changed(`${at} (${d.demand_id}) has no numeric crowd_id`);
        if (d.crowd_scale !== undefined && d.crowd_scale !== null && typeof d.crowd_scale !== 'string') throw changed(`${at} (${d.demand_id}): crowd_scale is not text`);
        return { demandId: d.demand_id, title: d.demand_title, crowdScale: crowdScale(d.crowd_scale), isRiskWord: d.is_risk_word, crowdId: d.crowd_id };
    });
    return { rows, buyableItemCount: data.buyable_item_count, leaf: name === null ? null : { id: leafId, name } };
}

// ── the demand detail ──

/** crow_status as the page types it (enum K in sellerark chunk 782 module 24817/55239): 1 ACTIVE, 0 INACTIVE — an inactive crowd's 去了解 link is disabled: "人群详情建设中，请耐心等待". */
export const CROWD_STATUS = Object.freeze({ 0: 'inactive', 1: 'active' });

/** What each field of demand_detail is for, from the page code — the platform's own explanation does not exist. */
export const DETAIL_FIELDS = Object.freeze({
    demand_scene: '具体场景 — shown on the page (买点解读)',
    crowd_profile_list: '人群画像 — shown on the page: the crowds with this demand; crow_status 0 = the crowd detail is still being built ("人群详情建设中"), 1 = it can be opened',
    related_selling_point_list: '关联卖点 — shown on the page; is_risk_word marks a selling point the page shows as a risk word (its tooltip is risk_description)',
    creative_inspiration_list: 'not shown on this page: the scenes (场景) the 智能创作笔记 page offers for this demand',
    deductive_direction_list: 'not shown on this page: the 演绎方向 texts the 智能创作笔记 page passes to the note generator',
    inspiration_crowd_list: 'not shown on this page: a score per (creative inspiration, crowd) pair; the page code does not say what the score measures (read as a relevance score: inferred)',
});

function listOf(detail, field, absent, rowReader) {
    const v = detail[field];
    if (v === undefined) { absent.push(field); return null; }
    if (!Array.isArray(v)) throw changed(`需求详情: ${field} is not a list (got ${v === null ? 'null' : typeof v})`);
    return v.map((x, i) => rowReader(x, `需求详情: ${field}[${i + 1}]`));
}

/**
 * get_demand_detail's `data` → { detail, absent, extraFields, problems }. `data.demand_detail` must be an object (an explicit null is NOT_FOUND). Each list is read strictly when it is
 * there; a list that is not there at all is reported in `absent` and is null — not an empty list — because the page shows "-" for it either way and that is not the platform's word.
 * All six fields were present on the four details read (2026-10-13).
 */
export function readDemandDetail(data, { demand }) {
    if (!isObject(data)) throw changed('需求详情: the answer\'s data is not an object');
    if (data.demand_detail === null) {
        throw new XhsError('NOT_FOUND', `the platform answered ok with no demand_detail for demand ${demand}; nothing was returned`, { hint: 'Demand ids come from the demand list of a leaf category.' });
    }
    const d = data.demand_detail;
    if (!isObject(d)) throw changed('需求详情: the answer has no demand_detail object');
    const absent = [];
    const crowds = listOf(d, 'crowd_profile_list', absent, (c, at) => {
        if (!isObject(c)) throw changed(`${at} is not an object`);
        if (!wholeNumber(c.crowd_id)) throw changed(`${at} has no numeric crowd_id`);
        if (!text(c.crowd_name)) throw changed(`${at} (${c.crowd_id}) has no crowd_name`);
        if (!wholeNumber(c.crow_status)) throw changed(`${at} (${c.crowd_id}) has no numeric crow_status (the platform's spelling)`);
        if (c.crowd_tag !== undefined && c.crowd_tag !== null && typeof c.crowd_tag !== 'string') throw changed(`${at} (${c.crowd_id}): crowd_tag is not text`);
        return {
            crowdId: c.crowd_id, name: c.crowd_name, tag: c.crowd_tag ?? null, crowStatus: c.crow_status, status: Object.hasOwn(CROWD_STATUS, c.crow_status) ? CROWD_STATUS[c.crow_status] : 'unknown',
            detailAvailable: c.crow_status !== 0,
        };
    });
    const sellingPoints = listOf(d, 'related_selling_point_list', absent, (s, at) => {
        if (!isObject(s)) throw changed(`${at} is not an object`);
        if (!text(s.selling_point_name)) throw changed(`${at} has no selling_point_name`);
        if (typeof s.is_risk_word !== 'boolean') throw changed(`${at} has no is_risk_word flag`);
        return { name: s.selling_point_name, isRiskWord: s.is_risk_word, riskDescription: typeof s.risk_description === 'string' && s.risk_description !== '' ? s.risk_description : null };
    });
    const inspirations = listOf(d, 'creative_inspiration_list', absent, (s, at) => {
        if (!isObject(s)) throw changed(`${at} is not an object`);
        if (!text(s.name)) throw changed(`${at} has no name`);
        if (typeof s.is_risk_word !== 'boolean') throw changed(`${at} has no is_risk_word flag`);
        return { name: s.name, isRiskWord: s.is_risk_word };
    });
    const directions = listOf(d, 'deductive_direction_list', absent, (s, at) => {
        if (!isObject(s)) throw changed(`${at} is not an object`);
        if (!text(s.name)) throw changed(`${at} has no name`);
        return { text: s.name };
    });
    const inspirationCrowds = listOf(d, 'inspiration_crowd_list', absent, (s, at) => {
        if (!isObject(s)) throw changed(`${at} is not an object`);
        if (!text(s.inspiration_name) || !text(s.crowd_name)) throw changed(`${at} has no inspiration_name / crowd_name`);
        if (typeof s.score !== 'number' || !Number.isFinite(s.score)) throw changed(`${at} has no numeric score`);
        return { inspiration: s.inspiration_name, crowd: s.crowd_name, score: s.score };
    });
    let scene = null;
    if (d.demand_scene === undefined) absent.push('demand_scene');
    else if (typeof d.demand_scene !== 'string') throw changed(`需求详情: demand_scene is not text (got ${d.demand_scene === null ? 'null' : typeof d.demand_scene})`);
    else scene = d.demand_scene;
    const extraFields = Object.keys(d).filter((k) => !(k in DETAIL_FIELDS)).sort();
    const problems = (crowds === null ? [] : crowds).filter((c) => c.status === 'unknown').map((c) => `crowd ${c.crowdId}: crow_status ${c.crowStatus} is neither 0 (inactive) nor 1 (active), the two values the page knows`);
    return {
        detail: {
            demandId: demand, scene, crowds, sellingPoints, creativeInspirations: inspirations, deductiveDirections: directions, inspirationCrowds,
        },
        absent: absent.sort(),
        extraFields,
        problems,
    };
}

// ── the notes ──

/** The note row's fields that are third-party content, an author, or a token that opens the note: counted or withheld, returned only with --raw. */
export const NOTE_WITHHELD = Object.freeze(['note_title', 'note_content', 'note_image_link', 'user_id', 'user_nick_name', 'user_avatar_link', 'xsec_token']);

const count = (v) => wholeNumber(v) && v >= 0;

/**
 * query_note_for_selling_point's `data` → { total, rows, noMoreNotes }. The verdict is data.result.success (the outer envelope says ok for a demand that does not belong to the
 * leaf and for a page past the end): false is PLATFORM_ERROR with the platform's own words. Then note_list must be a list and total_count a count; a note needs a note_id and its
 * three counts. A row is the note's id, the platform's inspiration tag for it, its counts and the LENGTH of its title and text; the title, the text, the image link, the author and
 * the token are withheld (--raw returns the row as sent).
 */
export function readNotes(data, { raw = false } = {}) {
    if (!isObject(data)) throw changed('关联笔记: the answer\'s data is not an object');
    const r = data.result;
    if (!isObject(r) || typeof r.success !== 'boolean') throw changed('关联笔记: the answer has no data.result verdict (success); the outer ok is not enough for this call');
    if (r.success !== true) {
        throw new XhsError('PLATFORM_ERROR', `query_note_for_selling_point answered ok but its inner result says failure (code ${r.code ?? '-'}): ${r.message || '(no message)'}`,
            { platformStated: true, responseReceived: true });
    }
    if (!Array.isArray(data.note_list)) throw changed('关联笔记: the answer has no note_list; a missing list is not "no notes"');
    if (!count(data.total_count)) throw changed(`关联笔记: total_count is not a count (${JSON.stringify(data.total_count)})`);
    if (data.no_more_notes !== undefined && typeof data.no_more_notes !== 'boolean') throw changed('关联笔记: no_more_notes is not a boolean');
    const withheld = new Set();
    const rows = data.note_list.map((n, i) => {
        const at = `关联笔记: note ${i + 1}`;
        if (!isObject(n)) throw changed(`${at} is not an object`);
        if (!text(n.note_id)) throw changed(`${at} has no note_id`);
        for (const f of ['like_count', 'comment_count', 'collect_count']) if (!count(n[f])) throw changed(`${at} (${n.note_id}) has no ${f} count (got ${JSON.stringify(n[f])})`);
        if (n.inspiration !== undefined && n.inspiration !== null && typeof n.inspiration !== 'string') throw changed(`${at} (${n.note_id}): inspiration is not text`);
        const out = {
            noteId: n.note_id, inspiration: n.inspiration ?? null, likeCount: n.like_count, commentCount: n.comment_count, collectCount: n.collect_count,
            titleLength: typeof n.note_title === 'string' ? [...n.note_title].length : null, contentLength: typeof n.note_content === 'string' ? [...n.note_content].length : null,
            hasImage: text(n.note_image_link),
        };
        if (raw) out.raw = n;
        else for (const f of NOTE_WITHHELD) if (n[f] !== undefined) withheld.add(f);
        return out;
    });
    return { total: data.total_count, rows, withheld: [...withheld].sort(), noMoreNotes: data.no_more_notes ?? null };
}

// ── the shop's own items under a leaf (the page's 「本店有 N 个在架商品」 drawer) ──

/**
 * search_items_by_leaf_category's `data` → { total, buyableItemCount, rows }. The list is the shop's own on-shelf items of the category; prices are 分 (the page prints
 * value / 100 as ¥ and they equal the item list's min_price / max_price, 2 of 2), stock is the item list's total_stock (2 of 2). `total` and `buyable_item_count` were one number on every read.
 * The image link is withheld without --raw.
 */
export function readItems(data, { raw = false } = {}) {
    if (!isObject(data)) throw changed('本店商品: the answer\'s data is not an object');
    if (!Array.isArray(data.items)) throw changed('本店商品: the answer has no items; a missing list is not "no items"');
    if (!count(data.total)) throw changed(`本店商品: total is not a count (${JSON.stringify(data.total)})`);
    if (!count(data.buyable_item_count)) throw changed(`本店商品: buyable_item_count is not a count (${JSON.stringify(data.buyable_item_count)})`);
    const problems = [];
    const seen = new Set();
    const rows = data.items.map((it, i) => {
        const at = `本店商品: item ${i + 1}`;
        if (!isObject(it)) throw changed(`${at} is not an object`);
        if (!text(it.item_id)) throw changed(`${at} has no item_id`);
        if (seen.has(it.item_id)) throw changed(`${at}: item ${it.item_id} appears twice`);
        seen.add(it.item_id);
        for (const f of ['min_price', 'max_price', 'stock', 'month_sales']) if (!count(it[f])) throw changed(`${at} (${it.item_id}) has no ${f} count (got ${JSON.stringify(it[f])})`);
        if (it.min_price > it.max_price) problems.push(`item ${it.item_id}: min_price ${it.min_price} is above max_price ${it.max_price}`);
        const out = {
            itemId: it.item_id, firstSkuId: typeof it.first_sku_id === 'string' && it.first_sku_id !== '' ? it.first_sku_id : null, name: typeof it.item_name === 'string' ? it.item_name : null,
            minPrice: it.min_price, maxPrice: it.max_price, stock: it.stock, monthSales: it.month_sales,
        };
        if (raw) out.raw = it;
        return out;
    });
    if (data.total !== data.buyable_item_count) problems.push(`total (${data.total}) is not buyable_item_count (${data.buyable_item_count}): the two were one number on every read`);
    return { total: data.total, buyableItemCount: data.buyable_item_count, rows, withheld: raw ? [] : ['item_image'], problems };
}
