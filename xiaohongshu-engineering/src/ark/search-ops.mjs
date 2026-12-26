// 搜索运营 (search-ops), read only: /app-note/hot-word/v2 (menu 内容 / 搜索运营, code Note_HotWord), the frontend `noteark` (md5). Pure: the requests the page sends (captured
// 2026-10-13; the drawer and the second-level category lookups from the page code, noteark chunk 8970) and a strict reading of each answer.
//
// What the platform does that a caller must know (probed with the guarded `xhs probe`, 2026-10-13; observations on one account, not the platform's documentation):
//
//   * the page's four tabs are queryGroup 推荐 5, 热搜词 2, 蓝海词 4, 飙升词 1 (page code: the map Zf of the module that also holds the user-visible names). An UNKNOWN queryGroup
//     (3) is not refused: it answers a list over the whole pool — so only those four are ever sent;
//   * WITHOUT a sort the list is a short list the platform picks for the shop (every row seen relates to the shop's own items); WITH a sort (sortOrders) it is the whole keyword
//     pool for the same filters, sorted: a total of hundreds of thousands. With a sort the tabs 推荐 / 热搜词 / 飙升词 answered the very same list; 蓝海词 a smaller pool.
//     So `total` means something else with and without a sort, and the result says which;
//   * an unknown sort field is DROPPED without a word (the unsorted list comes back); sortOrder is 1 = DESC, 2 = ASC (page code enum qP). The two sortable columns are
//     searchQv7dIndex (搜索热度) and goodsNoteDgmv7dIndex (成交指数); the order is held to the rows;
//   * firstCategoryId / secondCategoryIdList are applied (rows carry firstCategoryId / secondCategoryId, so they are held to the rows); a category the shop has no list for
//     answers ok with an empty list, not an error;
//   * keywordCrowd and keywordIntentGroup are applied (the total shrinks) but a row carries neither, so they cannot be held to a row. An unknown keywordCrowd is silently
//     ignored (the unfiltered list), an unknown keywordIntentGroup is a server error (business code 500 "KeywordIntentEnumV2 not found") — both are checked against the page's dictionary
//     (keyword/filter) BEFORE sending;
//   * onlyRelatedItemOwn is applied: every row of such a list has relatedItemCnt >= 1;
//   * pageNo 0 is read as page 1 (the same rows twice): refused here; any pageSize seen (20, 50, 100) is honoured; `relatedItems` is ABSENT (not []) on a word with no related
//     item of the shop; numbers are sometimes whole numbers, sometimes decimals;
//   * the answers' envelopes differ: list / items / note data answer code 200, the note list code 0; keyword/filter, the first-level categories and the note list also carry
//     data.result {success, code: 200} — read here as an inner verdict (the shared envelope reader does not see it).
//
// Never sent: anything of the same frontend that is not this page's reading — keyword/list_by_item (the item-recommendation page), goods-note/topic/create (creates a topic),
// the publishing, AIGC and note-management endpoints, the 搜索词发笔记 page's search-note/*. Never returned by default: what the content rows of OTHER users carry — a related hot
// note's title, author, avatar, cover and access token; only their number and the names of their fields. --raw returns the rows as sent and marks the result sensitive.

import { isCalendarDate } from '../dates.mjs';
import { usageError, XhsError } from '../errors.mjs';
import { checkFieldFilter, filterEntry, settle, unverifiedFilters, unverifiedRow } from '../filter-report.mjs';

const changed = (message) => new XhsError('SCHEMA_MISMATCH', message, { hint: 'The response shape may have changed — capture the page and compare. Nothing was returned.' });
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const wholeNumber = (v) => typeof v === 'number' && Number.isInteger(v);
const finite = (v) => typeof v === 'number' && Number.isFinite(v);
const text = (v) => typeof v === 'string' && v !== '';

export const SEARCH_APP = 'noteark';
export const PATHS = Object.freeze({
    list: '/api/edith/keyword/list/v2',
    filter: '/api/edith/keyword/filter',
    noteData: '/api/edith/keyword/get_seller_note_data',
    categories: '/api/edith/kairos/get_seller_first_cateinfo',
    children: '/api/edith/category/cascader_find_category',
    notes: '/api/edith/keyword/note/list',
    items: '/api/edith/keyword/item/list',
});

/** pageSource: where the list is shown (page code enum yd: HOME_PAGE_PC 1 … KEYWORD_LIST_PC 5, KEYWORD_LIST_APP 6). This page is 5. */
export const PAGE_SOURCE = 5;
/** The page's tabs and their queryGroup (page code: Ri names, Zf values). The order is the page's. */
export const TABS = Object.freeze({
    recommend: Object.freeze({ label: '推荐', queryGroup: 5 }),
    hot: Object.freeze({ label: '热搜词', queryGroup: 2 }),
    'blue-ocean': Object.freeze({ label: '蓝海词', queryGroup: 4 }),
    surge: Object.freeze({ label: '飙升词', queryGroup: 1 }),
});
/** The two sortable columns of the table (dataIndex of the page's columns) and sortOrder DESC 1 / ASC 2 (page code enum qP). */
export const SORTS = Object.freeze({
    'search-heat': Object.freeze({ field: 'searchQv7dIndex', label: '搜索热度' }),
    'deal-index': Object.freeze({ field: 'goodsNoteDgmv7dIndex', label: '成交指数' }),
});
export const ORDERS = Object.freeze({ desc: 1, asc: 2 });
/** The page sizes the page offers: the list 20 / 30 / 50 (default 20), the drawers 30 / 50 (default 30). */
export const WORD_PAGE_DEFAULT = 20;
export const DETAIL_PAGE_DEFAULT = 30;
export const PAGE_SIZE_MAX = 50;
/** The drawer's note groups (enum LN: 商品笔记 key SECOND = 2, 普通笔记 key FIRST = 1; the page opens on 商品笔记) and item groups (enum Bb: 店内商品 FIRST = 1, 同行商品 SECOND = 2). */
export const NOTE_GROUPS = Object.freeze({ goods: Object.freeze({ code: 2, label: '商品笔记' }), normal: Object.freeze({ code: 1, label: '普通笔记' }) });
export const ITEM_GROUPS = Object.freeze({ own: Object.freeze({ code: 1, label: '店内商品' }), peer: Object.freeze({ code: 2, label: '同行商品' }) });
/** The drawer's item sort: 按曝光倒序 `imp`, 按成交倒序 `dgmv` (always DESC). */
export const ITEM_SORTS = Object.freeze({ exposure: Object.freeze({ field: 'imp', label: '按曝光倒序' }), deal: Object.freeze({ field: 'dgmv', label: '按成交倒序' }) });

// ── requests ──

/**
 * The list request, keys in the order the page builds them (pageSource, keywordCrowd, firstCategoryId, secondCategoryIdList, keywordIntentGroup, onlyRelatedItemOwn,
 * queryGroup, pageNo, pageSize, sortOrders); a crowd or an intent group that is not asked is left out as the page's undefined is. `sort` is { by, order } or null.
 */
export function listBody({ tab, page = 1, size = WORD_PAGE_DEFAULT, categoryId = '', subcategoryIds = [], ownItems = false, crowd, intent, sort = null } = {}) {
    const t = TABS[tab];
    if (!t) throw usageError(`the tab must be one of ${Object.keys(TABS).join(', ')} (got ${JSON.stringify(tab)})`);
    if (!Number.isInteger(page) || page < 1) throw usageError(`page must be a whole number from 1 (got ${page}); the platform reads page 0 as page 1, which would repeat rows`);
    if (!Number.isInteger(size) || size < 1 || size > PAGE_SIZE_MAX) throw usageError(`the page size must be a whole number from 1 to ${PAGE_SIZE_MAX} (got ${size}); the page offers 20, 30 and 50`);
    if (sort !== null && (!SORTS[sort.by] || !ORDERS[sort.order])) throw usageError(`the sort must be one of ${Object.keys(SORTS).join(', ')}, asc or desc`);
    return {
        pageSource: PAGE_SOURCE,
        ...(crowd !== undefined ? { keywordCrowd: crowd } : {}),
        firstCategoryId: categoryId,
        secondCategoryIdList: subcategoryIds,
        ...(intent !== undefined ? { keywordIntentGroup: intent } : {}),
        onlyRelatedItemOwn: Boolean(ownItems),
        queryGroup: t.queryGroup,
        pageNo: page,
        pageSize: size,
        sortOrders: sort ? [{ field: SORTS[sort.by].field, sortOrder: ORDERS[sort.order] }] : [],
    };
}

/** The second-level categories of one first-level category (the page's mouseenter): { categoryBizTypes: [1], parentCategoryId }. */
export function childrenBody(parentCategoryId) {
    if (!text(parentCategoryId)) throw usageError('a first-level category id is needed to list its second-level categories');
    return { categoryBizTypes: [1], parentCategoryId };
}

const KEYWORD_ID = /^[A-Za-z0-9_-]{8,64}$/;
function keywordId(id) {
    if (typeof id !== 'string' || !KEYWORD_ID.test(id)) throw usageError(`the keyword id must be 8 to 64 letters, digits, "-" or "_" (got ${JSON.stringify(id)}); take it from a word's keywordId`);
    return id;
}
function pageSizeOf(size) {
    if (!Number.isInteger(size) || size < 1 || size > PAGE_SIZE_MAX) throw usageError(`the page size must be a whole number from 1 to ${PAGE_SIZE_MAX} (got ${size}); the drawers offer 30 and 50`);
    return size;
}

/** The drawer's 笔记灵感 request: { keywordId, noteQueryGroup, isOnlyCurSeller, pageSize, pageNo }. */
export function noteListBody({ keywordId: id, group = 'goods', onlyOwn = false, page = 1, size = DETAIL_PAGE_DEFAULT } = {}) {
    if (!NOTE_GROUPS[group]) throw usageError(`the note group must be one of ${Object.keys(NOTE_GROUPS).join(', ')}`);
    if (!Number.isInteger(page) || page < 1) throw usageError(`page must be a whole number from 1 (got ${page})`);
    return { keywordId: keywordId(id), noteQueryGroup: NOTE_GROUPS[group].code, isOnlyCurSeller: Boolean(onlyOwn), pageSize: pageSizeOf(size), pageNo: page };
}

/** The drawer's 热门商品 request: { keywordId, itemQueryGroup, sortOrders: [{field, sortOrder: 1}], pageSize, pageNo }. */
export function itemListBody({ keywordId: id, group = 'own', sort = 'exposure', page = 1, size = DETAIL_PAGE_DEFAULT } = {}) {
    if (!ITEM_GROUPS[group]) throw usageError(`the item group must be one of ${Object.keys(ITEM_GROUPS).join(', ')}`);
    if (!ITEM_SORTS[sort]) throw usageError(`the item sort must be one of ${Object.keys(ITEM_SORTS).join(', ')}`);
    if (!Number.isInteger(page) || page < 1) throw usageError(`page must be a whole number from 1 (got ${page})`);
    return { keywordId: keywordId(id), itemQueryGroup: ITEM_GROUPS[group].code, sortOrders: [{ field: ITEM_SORTS[sort].field, sortOrder: ORDERS.desc }], pageSize: pageSizeOf(size), pageNo: page };
}

// ── resolving what a person typed ──

/** A tab by its key (`hot`) or its page label (`热搜词`). */
export function resolveTab(value) {
    const v = String(value ?? 'recommend').trim();
    const key = Object.keys(TABS).find((k) => k === v.toLowerCase() || TABS[k].label === v);
    if (!key) throw usageError(`--tab must be one of ${Object.entries(TABS).map(([k, t]) => `${k} (${t.label})`).join(', ')} (got "${v}")`);
    return { key, ...TABS[key] };
}

/** A sort column by its key (`search-heat`) or its page label (搜索热度) with a direction: { by, order, field, label }. */
export function resolveSort(by, order) {
    if (by === undefined) {
        if (order !== undefined) throw usageError('--order needs --sort (search-heat | deal-index)');
        return null;
    }
    const v = String(by).trim();
    const key = Object.keys(SORTS).find((k) => k === v.toLowerCase() || SORTS[k].label === v || SORTS[k].field === v);
    if (!key) throw usageError(`--sort must be one of ${Object.entries(SORTS).map(([k, s]) => `${k} (${s.label})`).join(', ')} (got "${v}")`);
    const o = String(order ?? 'desc').trim().toLowerCase();
    if (!ORDERS[o]) throw usageError(`--order must be desc or asc (got "${order}")`);
    return { by: key, order: o, field: SORTS[key].field, label: SORTS[key].label };
}

/** One option of a dictionary by its value (`1`) or its label (`都市打工人`): { value, label }; anything else is a usage error naming the options. */
export function resolveOption(flag, value, options) {
    const v = String(value).trim();
    const hit = options.find((o) => String(o.value) === v || o.label === v);
    if (!hit) throw usageError(`--${flag} "${v}" is not one of the page's options: ${options.map((o) => `${o.value} ${o.label}`).join(', ')}`);
    return { value: hit.value, label: hit.label };
}

/** A category by its id, its exact name, or a name part that only one category contains: { id, name }. */
export function resolveCategory(flag, value, categories) {
    const v = String(value).trim();
    if (!v) throw usageError(`--${flag} needs a category id or name`);
    const byId = categories.find((c) => c.id === v);
    if (byId) return { id: byId.id, name: byId.name };
    const exact = categories.filter((c) => c.name === v);
    const part = exact.length ? exact : categories.filter((c) => c.name.includes(v));
    if (part.length === 1) return { id: part[0].id, name: part[0].name };
    if (part.length === 0) throw usageError(`--${flag} "${v}" is not a category the page offers: ${categories.map((c) => c.name).join(', ')}`);
    throw usageError(`--${flag} "${v}" matches more than one category: ${part.map((c) => `${c.name} (${c.id})`).join(', ')}`);
}

// ── reading the answers ──

/**
 * Some answers carry their own verdict: data.result { success, code: 200, message } (the dictionary, the first-level categories, the note list). The shared envelope reader
 * does not look there, so this does: a false or non-200 one is the platform saying no, whatever the outer envelope says. Answers that carry none (the list, the items,
 * the note data, the second-level categories) pass.
 */
export function innerVerdict(data, what) {
    if (!isObject(data)) throw changed(`${what}: the answer's data is not an object`);
    const r = data.result;
    if (r === undefined) return;
    if (!isObject(r) || typeof r.success !== 'boolean') throw changed(`${what}: data.result is not { success, code }`);
    if (r.success !== true || (r.code !== undefined && r.code !== 200)) {
        throw new XhsError('PLATFORM_ERROR', `${what}: the platform's inner verdict is not success (success ${r.success}, code ${r.code ?? '-'}${typeof r.message === 'string' && r.message ? `: ${r.message}` : ''})`,
            { platformStated: true, responseReceived: true });
    }
}

const count = (v, what) => {
    if (!wholeNumber(v) || v < 0) throw changed(`${what} is not a count (${JSON.stringify(v)})`);
    return v;
};

/** keyword/filter → the dictionaries of the two filters the page offers (and the tag dictionary the rows' tags come from). */
export function readFilterDictionary(data) {
    innerVerdict(data, 'keyword/filter');
    const map = data.filterMap;
    if (!isObject(map)) throw changed('keyword/filter: the answer has no filterMap');
    const options = (key, required) => {
        const list = map[key];
        if (list === undefined || list === null) {
            if (required) throw changed(`keyword/filter: filterMap has no ${key}; a missing dictionary is not an empty one`);
            return null;
        }
        if (!Array.isArray(list)) throw changed(`keyword/filter: filterMap.${key} is not a list`);
        const seen = new Set();
        return list.map((o, i) => {
            if (!isObject(o) || !wholeNumber(o.value) || !text(o.label)) throw changed(`keyword/filter: filterMap.${key}[${i}] is not { value: whole number, label: text }`);
            if (seen.has(o.value)) throw changed(`keyword/filter: filterMap.${key} lists the value ${o.value} twice`);
            seen.add(o.value);
            return { value: o.value, label: o.label };
        });
    };
    return { crowds: options('KEYWORD_CROWD', true), intents: options('KEYWORD_INTENT_GROUP', true), tags: options('KEYWORD_TAG', false), otherDictionaries: Object.keys(map).filter((k) => !['KEYWORD_CROWD', 'KEYWORD_INTENT_GROUP', 'KEYWORD_TAG'].includes(k)).sort() };
}

/** kairos/get_seller_first_cateinfo → the first-level categories the page shows as tags: [{ id, name }] in the platform's order. */
export function readFirstCategories(data) {
    innerVerdict(data, 'kairos/get_seller_first_cateinfo');
    if (!Array.isArray(data.categoryList)) throw changed('kairos/get_seller_first_cateinfo: the answer has no categoryList; a missing list is not an empty one');
    const seen = new Set();
    return data.categoryList.map((c, i) => {
        if (!isObject(c) || !text(c.id) || !text(c.name)) throw changed(`kairos/get_seller_first_cateinfo: categoryList[${i}] has no id / name`);
        if (seen.has(c.id)) throw changed(`kairos/get_seller_first_cateinfo: the category ${c.id} is listed twice`);
        seen.add(c.id);
        return { id: c.id, name: c.name };
    });
}

/** category/cascader_find_category → the second-level categories of `parentId`: [{ id, name, leaf }]; every one must belong to the parent asked. */
export function readChildCategories(data, parentId) {
    innerVerdict(data, 'category/cascader_find_category');
    if (!Array.isArray(data.categories)) throw changed('category/cascader_find_category: the answer has no categories; a missing list is not an empty one');
    const seen = new Set();
    return data.categories.map((c, i) => {
        if (!isObject(c) || !text(c.id) || !text(c.name)) throw changed(`category/cascader_find_category: categories[${i}] has no id / name`);
        if (c.parentId !== parentId) throw changed(`category/cascader_find_category: the category ${c.id} belongs to ${JSON.stringify(c.parentId)}, not to the one asked; the answer is not for this object`);
        if (seen.has(c.id)) throw changed(`category/cascader_find_category: the category ${c.id} is listed twice`);
        seen.add(c.id);
        return { id: c.id, name: c.name, leaf: typeof c.isLeaf === 'boolean' ? c.isLeaf : null };
    });
}

// ── the block above the list: 近7日笔记搜索曝光 and four more ──

/**
 * The page's five cards (component Title, noteark chunk 8970) in its order, each with the page's own label, the comparison label it prints ("较上周"), and the peers'
 * benchmark it prints ("同行商家平均"; the field is named `…Excellent`). A `shownChange: false` change is sent but not printed by the page. The two conversion cards are rates
 * (the page prints value × 100 as a percentage); the others are counts. All of it is the platform's own 7 days, beginDate..endDate.
 */
export const NOTE_DATA_CARDS = Object.freeze([
    Object.freeze({ key: 'searchExposure', label: '近7日笔记搜索曝光', field: 'searchImpUserNum7d', kind: 'count', change: 'searchImpUserNum7dRatio', peers: 'searchImpUserNum7dExcellent', shownChange: true }),
    Object.freeze({ key: 'newNotes', label: '近7日新发笔记', field: 'newPublishNote7d', kind: 'count', change: 'newPublishNote7dRatio', peers: 'newPublishNote7dExcellent', shownChange: false }),
    Object.freeze({ key: 'exposedNotes', label: '近7日曝光笔记', field: 'searchImpNoteNum7d', kind: 'count', change: 'searchImpNoteNum7dRatio', peers: 'searchImpNoteNum7dExcellent', shownChange: false }),
    Object.freeze({ key: 'impressionToClick', label: '笔记搜索曝光-点击转化', field: 'searchGoodsImpClickRatio7d', kind: 'rate', change: 'searchGoodsImpClickRatio7dRatio', peers: null, shownChange: true }),
    Object.freeze({ key: 'clickToPay', label: '笔记搜索点击-支付转化', field: 'searchGoodsClickPayRatio7d', kind: 'rate', change: 'searchGoodsClickPayRatio7dRatio', peers: null, shownChange: true }),
]);

const dayNumber = (d) => Date.parse(`${d}T00:00:00Z`) / 86400000;

/**
 * keyword/get_seller_note_data → { beginDate, endDate, days, slogan, cards, problems }. The answer is { data: {13 numbers}, beginDate, endDate, slogan } (code 200). A number the
 * answer does not carry is missing (null, listed in problems), never 0; a 0 that is sent is a 0.
 */
export function readNoteData(data) {
    innerVerdict(data, 'keyword/get_seller_note_data');
    const m = data.data;
    if (!isObject(m)) throw changed('keyword/get_seller_note_data: the answer has no data.data (the shop\'s numbers)');
    for (const f of ['beginDate', 'endDate']) if (!isCalendarDate(data[f])) throw changed(`keyword/get_seller_note_data: ${f} is not a YYYY-MM-DD calendar day (${JSON.stringify(data[f])})`);
    const problems = [];
    const days = dayNumber(data.endDate) - dayNumber(data.beginDate) + 1;
    if (days !== 7) problems.push(`the block says ${days} days (${data.beginDate}..${data.endDate}); every label of the page says 近7日`);
    const num = (field) => {
        const v = m[field];
        if (v === undefined || v === null) { problems.push(`${field} is not in the answer (missing, not 0)`); return null; }
        if (!finite(v)) throw changed(`keyword/get_seller_note_data: ${field} is not a number (${JSON.stringify(v)})`);
        return v;
    };
    const cards = NOTE_DATA_CARDS.map((c) => ({
        key: c.key, label: c.label, field: c.field, kind: c.kind, value: num(c.field),
        change: num(c.change), changeLabel: c.shownChange ? '较上周' : null, changeShownOnPage: c.shownChange,
        peerAverage: c.peers ? num(c.peers) : null, peerField: c.peers, peerLabel: c.peers ? '同行商家平均' : null, peerShownOnPage: c.peers ? true : null,
    }));
    const known = new Set(NOTE_DATA_CARDS.flatMap((c) => [c.field, c.change, c.peers].filter(Boolean)));
    const extra = Object.keys(m).filter((k) => !known.has(k)).sort();
    return {
        beginDate: data.beginDate, endDate: data.endDate, days, slogan: typeof data.slogan === 'string' ? data.slogan : null, cards,
        ...(extra.length ? { extraFields: extra } : {}), problems,
    };
}

// ── the word list ──

const ROW_NUMBERS = Object.freeze([
    'searchQv7dIndex', 'searchQv7dIndexRatio', 'searchQv7d', 'searchQv7dRatio', 'goodsNoteDgmv7dIndex', 'goodsNoteDgmv7dIndexRatio', 'goodsNoteDgmv7d',
    'dgmv7dRank', 'dgmv7dRankDiff', 'impNum7dRank', 'impNum7dRankDiff', 'impSellerNum7d', 'impSellerNum7dRatio', 'searchKeywordOw', 'searchKeywordOwRatio',
]);
const ROW_TEXTS = Object.freeze(['keywordId', 'keyword', 'firstCategoryId']);               // must be a non-empty text
const ROW_NAMES = Object.freeze(['firstCategoryName', 'secondCategoryId', 'secondCategoryName']);   // must be a text (a word may sit in a first-level category only)
const ROW_KNOWN = new Set([...ROW_NUMBERS, ...ROW_TEXTS, ...ROW_NAMES, 'keywordTags', 'isIndustryHotKeyword', 'hint', 'relatedItemCnt', 'relatedItems', 'relatedHotNotes']);
const ITEM_NUMBERS = Object.freeze(['minPrice', 'maxPrice', 'impUserNum7d', 'goodsNoteNum']);

/** One related item of the shop as the list row carries it (the shop's own item; its name is the shop's own text). */
function ownItem(i, word, it) {
    if (!isObject(it)) throw changed(`热词 ${word} relatedItems[${i}] is not an object`);
    if (!text(it.id)) throw changed(`热词 ${word} relatedItems[${i}] has no id`);
    for (const f of ITEM_NUMBERS) if (!finite(it[f])) throw changed(`热词 ${word} relatedItems[${i}].${f} is not a number (${JSON.stringify(it[f])})`);
    for (const f of ['name', 'targetSkuId', 'targetSkuName']) if (typeof it[f] !== 'string') throw changed(`热词 ${word} relatedItems[${i}].${f} is not a text`);
    return { itemId: it.id, name: it.name, skuId: it.targetSkuId, skuName: it.targetSkuName, minPrice: it.minPrice, maxPrice: it.maxPrice, exposure: it.impUserNum7d, goodsNotes: it.goodsNoteNum };
}

/** What a list of other users' notes says about itself without saying what they wrote: how many, and which fields each row carries. */
function describeNotes(list) {
    const fields = [...new Set(list.flatMap((n) => (isObject(n) ? Object.keys(n) : [])))].sort();
    return { count: list.length, fields };
}

/**
 * One page of keyword/list/v2 → { total, slogan, rows, extraFields, withheld }. Strict: dataList is a list (present and empty for no match), total a count; a row is read for
 * every field the 263 words seen so far all carried (a missing one is a changed answer), relatedItems is required exactly when relatedItemCnt says there are some and may not
 * list more than that count. The related hot notes are other users' content: their number and the names of their fields are returned, never what they say (unless `raw`).
 */
export function readWordList(data, { raw = false } = {}) {
    innerVerdict(data, 'keyword/list/v2');
    const total = count(data.total, '热词列表.total');
    if (!Array.isArray(data.dataList)) throw changed('热词列表: the answer has no dataList; a missing list is not an empty result');
    if (data.slogan !== undefined && typeof data.slogan !== 'string') throw changed('热词列表: slogan is not a text');
    const extra = new Set();
    const noteFields = new Set();
    const rows = data.dataList.map((r, i) => {
        if (!isObject(r)) throw changed(`热词 ${i} is not an object`);
        const id = text(r.keywordId) ? r.keywordId : `#${i}`;
        for (const f of ROW_TEXTS) if (!text(r[f])) throw changed(`热词 ${id}: ${f} is not a text (${JSON.stringify(r[f])})`);
        for (const f of ROW_NAMES) if (typeof r[f] !== 'string') throw changed(`热词 ${id}: ${f} is not a text (${JSON.stringify(r[f])})`);
        for (const f of ROW_NUMBERS) if (!finite(r[f])) throw changed(`热词 ${id}: ${f} is not a number (${JSON.stringify(r[f])}); a missing figure is not 0`);
        if (!Array.isArray(r.keywordTags) || r.keywordTags.some((t) => typeof t !== 'string')) throw changed(`热词 ${id}: keywordTags is not a list of texts`);
        if (typeof r.isIndustryHotKeyword !== 'boolean') throw changed(`热词 ${id}: isIndustryHotKeyword is not a boolean`);
        if (typeof r.hint !== 'string') throw changed(`热词 ${id}: hint is not a text`);
        const itemCount = count(r.relatedItemCnt, `热词 ${id}.relatedItemCnt`);
        if (!Array.isArray(r.relatedHotNotes)) throw changed(`热词 ${id}: relatedHotNotes is not a list`);
        let shown = [];
        if (r.relatedItems === undefined) {
            if (itemCount > 0) throw changed(`热词 ${id}: relatedItemCnt is ${itemCount} but there is no relatedItems`);
        } else {
            if (!Array.isArray(r.relatedItems)) throw changed(`热词 ${id}: relatedItems is not a list`);
            if (r.relatedItems.length > itemCount) throw changed(`热词 ${id}: relatedItems lists ${r.relatedItems.length} items for a relatedItemCnt of ${itemCount}`);
            if (itemCount > 0 && r.relatedItems.length === 0) throw changed(`热词 ${id}: relatedItemCnt is ${itemCount} but relatedItems is empty`);
            shown = r.relatedItems.map((it, k) => ownItem(k, id, it));
        }
        for (const k of Object.keys(r)) if (!ROW_KNOWN.has(k)) extra.add(k);
        const notes = describeNotes(r.relatedHotNotes);
        for (const f of notes.fields) noteFields.add(f);
        const out = {
            keywordId: id, keyword: r.keyword, tags: r.keywordTags,
            industryHot: { flag: r.isIndustryHotKeyword, hint: r.hint },
            category: { firstId: r.firstCategoryId, firstName: r.firstCategoryName, secondId: r.secondCategoryId, secondName: r.secondCategoryName },
            searchHeat: { index: r.searchQv7dIndex, change: r.searchQv7dIndexRatio, volume: r.searchQv7d, volumeChange: r.searchQv7dRatio },
            dealIndex: { index: r.goodsNoteDgmv7dIndex, change: r.goodsNoteDgmv7dIndexRatio, gmv: r.goodsNoteDgmv7d },
            ranks: { deal: r.dgmv7dRank, dealChange: r.dgmv7dRankDiff, exposure: r.impNum7dRank, exposureChange: r.impNum7dRankDiff },
            sellers: { exposed: r.impSellerNum7d, change: r.impSellerNum7dRatio },
            keywordOw: { value: r.searchKeywordOw, change: r.searchKeywordOwRatio },
            ownItems: { count: itemCount, shown },
            hotNotes: { count: notes.count },
        };
        if (raw) out.raw = r;
        return out;
    });
    return {
        total, slogan: typeof data.slogan === 'string' ? data.slogan : null, rows,
        extraFields: [...extra].sort(), withheld: raw ? [] : [...noteFields].sort().map((f) => `relatedHotNotes[].${f}`),
    };
}

/**
 * Rows read against what was asked. `ask` is { categoryId, subcategoryIds, ownItems, sort: {by, order} | null, crowd, intent, tab }. A row that cannot satisfy a filter
 * the platform is known to apply means it did not apply it: an error (SCHEMA_MISMATCH), not a smaller list. What no row can show — the tab, the crowd, the intent group —
 * is reported unverified with the reason. Returns the filtersChecked entries.
 */
export function checkWordRows(rows, ask) {
    const out = [];
    const tagsOnEveryRow = rows.length >= 2 ? rows.map((r) => r.tags).reduce((a, b) => a.filter((t) => b.includes(t))) : [];
    const tab = unverifiedFilters([{ filter: 'tab', asked: `${ask.tab.key} (${ask.tab.label}, queryGroup ${ask.tab.queryGroup})` }], rows.length,
        'a row carries no field that says which tab it belongs to, and the page does not say what a tab selects: nothing to hold the rows to (the platform answers a different list per tab, observed)')[0];
    if (tagsOnEveryRow.length) tab.observation = `every one of the ${rows.length} rows carries the tag${tagsOnEveryRow.length > 1 ? 's' : ''} ${tagsOnEveryRow.join(', ')} (an observation, not a rule the page states)`;
    out.push(tab);
    if (ask.categoryId) {
        out.push(checkFieldFilter(rows.map((r) => ({ firstCategoryId: r.category.firstId })), {
            filter: 'category', asked: ask.categoryId, rule: 'the row\'s firstCategoryId is the asked first-level category', field: 'firstCategoryId', holds: (v) => v === ask.categoryId,
            describe: `--category ${ask.categoryId}`,
        }));
    }
    if (ask.subcategoryIds?.length) {
        out.push(checkFieldFilter(rows.map((r) => ({ secondCategoryId: r.category.secondId })), {
            filter: 'subcategory', asked: ask.subcategoryIds, rule: 'the row\'s secondCategoryId is one of the asked second-level categories', field: 'secondCategoryId',
            holds: (v) => ask.subcategoryIds.includes(v), describe: `--subcategory ${ask.subcategoryIds.join(',')}`,
        }));
    }
    if (ask.ownItems) {
        out.push(checkFieldFilter(rows.map((r) => ({ relatedItemCnt: r.ownItems.count })), {
            filter: 'own-items', asked: true, rule: 'the row relates to at least one item of the shop (relatedItemCnt >= 1)', field: 'relatedItemCnt', holds: (v) => v >= 1, describe: '--own-items',
        }));
    }
    for (const [flag, value] of [['crowd', ask.crowd], ['intent', ask.intent]]) {
        if (value === undefined) continue;
        out.push(unverifiedFilters([{ filter: flag, asked: `${value.value} (${value.label})` }], rows.length,
            `a row carries no ${flag === 'crowd' ? '搜索人群' : '搜索词类型'} field: nothing to hold the rows to. The platform applies it (the total shrinks, observed) and ignores an unknown crowd value without a word, which is why the value is checked against the page's dictionary before sending`)[0]);
    }
    if (ask.sort) {
        const field = ask.sort.by === 'search-heat' ? (r) => r.searchHeat.index : (r) => r.dealIndex.index;
        const desc = ask.sort.order === 'desc';
        const e = filterEntry('sort', `${ask.sort.by}:${ask.sort.order}`, `the ${ask.sort.label} index is ${desc ? 'non-increasing' : 'non-decreasing'} in the order returned (ties allowed)`);
        let prev = null;
        for (const r of rows) {
            const v = field(r);
            if (prev !== null && (desc ? v > prev : v < prev)) {
                throw new XhsError('SCHEMA_MISMATCH', `the word list is not sorted by ${ask.sort.label} ${ask.sort.order}: ${JSON.stringify(r.keywordId)} follows a word with a ${desc ? 'lower' : 'higher'} value; the platform did not apply the sort (it drops a field it does not know without an error)`,
                    { hint: 'Nothing was returned.' });
            }
            prev = v;
        }
        e.rows_checked = rows.length >= 2 ? rows.length : 0;
        if (rows.length === 1) e.unverifiable.push({ reason: 'too_few_rows', detail: 'one row has no order to check', rows: 1 });
        out.push(settle(e, rows.length));
    }
    return out;
}

/**
 * The platform's total with a filter that no row can show against its total without it (one extra read of the same list): narrower means the filter was applied (still
 * only partial evidence — the rows cannot be held to it), equal means nothing is shown (every word may match, or the value was ignored), wider is a contradiction.
 */
export function totalCheck(filteredTotal, baselineTotal) {
    const narrowed = filteredTotal < baselineTotal;
    return {
        baselineTotal, filteredTotal, narrowed,
        verdict: narrowed ? 'applied (the total shrank)' : filteredTotal === baselineTotal ? 'no effect shown (every word may match, or the platform ignored it)' : 'contradiction (the filtered total is larger)',
    };
}

/** The tags the rows carry, counted, and how many rows relate to the shop's own items. */
export function summarizeRows(rows) {
    const tagCounts = {};
    for (const r of rows) for (const t of r.tags) tagCounts[t] = Object.hasOwn(tagCounts, t) ? tagCounts[t] + 1 : 1;
    return { tagCounts: Object.fromEntries(Object.keys(tagCounts).sort().map((k) => [k, tagCounts[k]])), rowsWithOwnItems: rows.filter((r) => r.ownItems.count > 0).length };
}

// ── the detail drawers ──

const NOTE_TYPES = Object.freeze({ 1: 'normal', 2: 'video', 3: 'multi' });

/**
 * One page of keyword/note/list → { total, rows, read, fields, types, withGoodsSeller, withheld }. Rows are other users' notes (title, author, avatar, cover, access token): what
 * a caller gets by default is their number, the names of their fields, how many are of each type and how many carry a goods seller — the caller keeps `rows` for itself and
 * returns them only under `raw`.
 */
export function readNoteList(data, { raw = false } = {}) {
    innerVerdict(data, 'keyword/note/list');
    const total = count(data.total, '笔记灵感.total');
    if (!Array.isArray(data.dataList)) throw changed('笔记灵感: the answer has no dataList; a missing list is not an empty result');
    const fields = new Set();
    const types = {};
    let withGoodsSeller = 0;
    const rows = data.dataList.map((n, i) => {
        if (!isObject(n) || !text(n.id)) throw changed(`笔记灵感 ${i} has no id`);
        if (!wholeNumber(n.type)) throw changed(`笔记 ${n.id}: type is not a whole number`);
        if (typeof n.haveGoodsSeller !== 'boolean') throw changed(`笔记 ${n.id}: haveGoodsSeller is not a boolean`);
        if (!finite(n.likeCount)) throw changed(`笔记 ${n.id}: likeCount is not a number`);
        for (const k of Object.keys(n)) fields.add(k);
        const name = Object.hasOwn(NOTE_TYPES, n.type) ? NOTE_TYPES[n.type] : `type ${n.type}`;
        types[name] = Object.hasOwn(types, name) ? types[name] + 1 : 1;
        if (n.haveGoodsSeller) withGoodsSeller += 1;
        return n;
    });
    return { total, read: rows.length, rows, fields: [...fields].sort(), types, withGoodsSeller, withheld: raw ? [] : [...fields].sort() };
}

/**
 * The notes of a drawer against the group asked. The page names the groups 商品笔记 (noteQueryGroup 2) and 普通笔记 (1) and a row says whether it has a goods seller
 * (haveGoodsSeller): on the one word read, every row of group 2 had it true (25 of 25) and every row of group 1 false (30 of 30). That is an observation, so the entry is
 * `partial` and a row that disagrees is a problem — not an error.
 */
export function checkNoteRows(rows, group) {
    const want = group === 'goods';
    const e = filterEntry('note-group', group, `haveGoodsSeller is ${want} (observed on one word: every row of the ${NOTE_GROUPS[group].label} group; the page does not state the rule)`, 'partial');
    const problems = [];
    for (const n of rows) {
        if (n.haveGoodsSeller === want) e.rows_checked += 1;
        else {
            unverifiedRow(e, 'row_disagrees', `a row of the ${NOTE_GROUPS[group].label} group has haveGoodsSeller ${n.haveGoodsSeller}: the observed rule does not hold for it`);
            problems.push(`a note of the ${NOTE_GROUPS[group].label} group has haveGoodsSeller ${n.haveGoodsSeller}`);
        }
    }
    return { entry: settle(e, rows.length), problems: [...new Set(problems)] };
}

/**
 * One page of keyword/item/list → { total, read, rows, fields, rowStructureSeen }. NO row of it has been seen (the shop's words answered an empty list in both groups), so the
 * rows are not interpreted: their number and the names of their fields; the caller returns the rows themselves only under `raw`. The page code reads id, name, image,
 * impUserNum7d, minPrice, maxPrice, goodsNoteNum, targetSkuId and targetSkuName of each.
 */
export function readItemList(data) {
    innerVerdict(data, 'keyword/item/list');
    const total = count(data.total, '热门商品.total');
    if (!Array.isArray(data.dataList)) throw changed('热门商品: the answer has no dataList; a missing list is not an empty result');
    const rows = data.dataList;
    if (rows.some((r) => !isObject(r))) throw changed('热门商品: a row is not an object');
    return { total, read: rows.length, rows, fields: [...new Set(rows.flatMap((r) => Object.keys(r)))].sort(), rowStructureSeen: rows.length > 0 };
}

// ── what the numbers mean ──

/** Units and meanings, each with where it comes from (page code / field name / observation). The page prints no unit anywhere on this page. */
export const UNITS = Object.freeze({
    searchHeat: '搜索热度 (searchQv7dIndex): an index with no unit; the page prints it as the number below 10,000 and as x.xx万+ from there. It is a monotone function of searchQv7d across the 263 words seen (the transform is not given). Window: 7 days (field name 7d); the list does not state its dates, the page says the list is refreshed daily at 15:00. Source: page code + field name',
    searchHeatChange: 'searchQv7dIndexRatio: a fraction (0.05 = 5 %; the page multiplies by 100 and prints a percentage, and prints 持平 for a change under 5 %). The base period is not stated for the list; the shop block says 较上周. The platform sends the same number as searchQv7dRatio (equal in every row seen). Source: page code',
    searchVolume: 'searchQv7d: a count of searches in 7 days by its field name (Qv = query volume); the page does not print it. Source: field name only',
    dealIndex: '成交指数 (goodsNoteDgmv7dIndex): an index with no unit, printed like the search heat; 0 where the word has no deal (sent as 0: whether that is "none" or "not computed" is not stated). Field name: goods-note deal GMV, 7 days. Source: page code + field name',
    dealGmv: 'goodsNoteDgmv7d: the raw deal figure behind the deal index by its field name; 0 in every row seen, so its unit is unknown. Source: field name only',
    ranks: 'dgmv7dRank / impNum7dRank (+Diff): by their names the word\'s rank by deal and by exposure and its change; the page does not print them and every row seen sent 0. Source: field names only',
    sellers: 'impSellerNum7d (+Ratio): by its name the number of shops with exposure for the word; not printed, 0 in every row seen. Source: field name only',
    keywordOw: 'searchKeywordOw (+Ratio): meaning not known (a decimal of 16..200 in the rows seen); not printed by the page. Source: field name only',
    prices: 'ownItems.shown[].minPrice / maxPrice: the drawer\'s item card prints them after a ￥ exactly as sent, so 元 by the page\'s rendering; 0 in every related item of the list rows seen. Source: page code',
    shopBlock: 'The five cards above the list are the shop\'s own 7 days: counts by their field names (users with a search impression, notes, notes with a search impression) and two rates (fractions: the page multiplies by 100). The peers\' figure is printed as 同行商家平均 and is sent in a field named …Excellent. Dates are as sent (no zone given; the page is Beijing time). Source: page code + field names',
});

export const NOTES = Object.freeze([
    'total means something else with and without a sort: without one it is the size of a short list the platform picks for the shop, with one it is the size of the whole keyword pool under the same filters (observed 2026-10-13 on one account; the platform does not document it)',
    'the page\'s default order (no sort) is the platform\'s own and cannot be checked; a sort is held to the rows',
    'other users\' notes (the hot notes of a word, the notes of a drawer) are reported as a number and the names of their fields; their text, authors, covers and access tokens only with --raw',
    'a word\'s tags are strings from the platform\'s tag dictionary (keyword/filter KEYWORD_TAG); the tab does not map to a tag by any rule the page states',
    'with a sort the tabs recommend, hot and surge answered the very same list and blue-ocean a smaller pool (observed 2026-10-13 on one account): the tab then selects little or nothing',
    'a category the shop has no words for answers an empty list when no sort is asked (not an error); add --sort to read that category\'s whole pool',
]);
