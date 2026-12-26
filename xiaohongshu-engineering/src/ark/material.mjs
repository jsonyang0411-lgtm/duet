// 商品素材管理 (itemark, /app-item/material/management): request builders, strict readers and row checks for what the page reads. Pure — no browser, no network.
//
// READ ONLY. Not built here, and not in the read guard's registry: POST product/edit_live_replay_switch (the 在商详展示 / 商详自动展示最新 switches), POST product/bind_live_replay
// (set the replay a product detail shows), POST batch_save_featured_note and POST product/batch_delete_featured_note (associate / remove 精选笔记).
//
// The page (itemark chunk 4059, module 17767) has two tabs — 直播切片 and 精选笔记 — and reads, on load (captured 2026-10-13, 5 requests):
//   POST product/get_common_config {}                 → configInfo: the gray switches VIDEO_REPLAY / NOTE_MATERIAL / NOTE_MATERIAL_NORMAL ("true" | "false"); they decide which tabs exist
//   GET  live/commerce/user/live/auth                 → {has_live_auth}; without it the 直播切片 tab shows 「暂无直播切片 / 去申请直播权限」 instead of its list
//   POST product/search_item_v2 {page_size: 1, search_filter: {card_type: 12, exist_featured_note: false}}   → total: 「N 个商品缺少精选笔记」 (diagnosis card)
//   POST product/search_item_v3 {page_size: 1, card_type: 13, search_filter: {has_valid_live_replay: false}}  → total: 「N 个商品缺少回看讲解挂件」 (diagnosis card)
//   the table of the open tab:
//     直播切片  POST product/search_item_v3 {page_no, page_size, card_type: 13, search_filter: {whole_keywords, has_valid_live_replay?}, search_orders: [{sort_field, order}]}
//     精选笔记  POST product/search_item_v2 {page_no, page_size, search_order, search_filter: {whole_keywords, exist_featured_note?, card_type: 12}, search_item_detail_option: {with_featured_note_info: true}}
// and, only when a row's action opens a drawer (page code, not captured):
//     POST product/search_live_replay_list {itemId, replayTypes: [1, 2]}         → {liveReplayNumber, liveReplayList?}   (camelCase on the wire: the page sends it with transform false)
//     POST product/get_featured_notes_by_item_id {item_id}                       → {note_list}
//     POST product/search_note {item_id, note_type: 1 | 2 | 3, search_orders?}   → {note_list, total}                        (the 候选 library of the drawer)
//
// What the real platform did (probed 2026-10-13, an account with a few hundred on-shelf items, no live replay and no featured note):
//   * card types 12 and 13 list the ON-SHELF items: the totals equal search_item_v2 card_type 2 (在售) and barley's on_shelf_item_cnt; the first 100 item ids of the two lists are identical, in the same order;
//   * has_valid_live_replay true → 0 rows, false → all rows; exist_featured_note true → 0, false → all: the filters are applied (an ignored filter would answer all rows for `true` too);
//   * whole_keywords is an item id (exact), a comma-separated list of ids (the union) or a 商家编码 (article_no, exact); page_size 100 is accepted; asc and desc both are;
//   * the rows of search_item_v3 are a lean product record with `live_replay_info`; the rows of search_item_v2 are the product list's record — both carry `seller_id` (an account identifier: never printed);
//   * search_live_replay_list omits `liveReplayList` when `liveReplayNumber` is 0; get_featured_notes_by_item_id and search_note answer `note_list: []` present;
//   * the answer of live/auth carries `has_live_auth`; the page reads `liveAuth` (which is not there) and so always treats the account as permitted — said in the result, not copied.
// No row of this account carries a replay or a featured note, so the fields of those entries (`live_replay_list[]`, `available_live_replay_list[]`, `featured_note_count`, `last_featured_note_time`,
// the note rows) are known from the page code only: they are validated when present, reported as counts, and returned as sent only with --raw.

import { XhsError, usageError } from '../errors.mjs';
import { filterEntry, settle, unverifiedRow } from '../filter-report.mjs';

export const MATERIAL_APP = 'itemark';

export const MATERIAL_PATHS = Object.freeze({
    itemsV2: 'edith:/product/search_item_v2',
    itemsV3: 'edith:/product/search_item_v3',
    config: 'edith:/product/get_common_config',
    liveAuth: 'edith:/live/commerce/user/live/auth',
    replays: 'edith:/product/search_live_replay_list',
    featured: 'edith:/product/get_featured_notes_by_item_id',
    notes: 'edith:/product/search_note',
});

/** card_type of the two tabs: the itemark index bundle's enum next to the product list's tabs ({NOTE: 12, PLAYBACK: 13}). */
export const CARD_TYPE = Object.freeze({ note: 12, playback: 13 });

/** The gray switches the page reads, and what each decides. A missing one is "the page shows it"; this tool reports it as unknown. */
export const GRAY_FLAGS = Object.freeze(['VIDEO_REPLAY', 'NOTE_MATERIAL', 'NOTE_MATERIAL_NORMAL']);

export const TABS = Object.freeze({
    playback: Object.freeze({ key: 'playback', label: '直播切片', cardType: CARD_TYPE.playback, flag: 'VIDEO_REPLAY' }),
    note: Object.freeze({ key: 'note', label: '精选笔记', cardType: CARD_TYPE.note, flag: 'NOTE_MATERIAL' }),
});

/** The page's own page size is 20; 100 was accepted live on both lists, nothing larger was tried. */
export const PAGE_DEFAULT = 20;
export const PAGE_MAX = 100;

/** The filter values of the two tabs: 「有 / 无回看讲解挂件」 → has_valid_live_replay, 「已关联 / 未关联精选笔记」 → exist_featured_note. */
export const REPLAY_FILTER = Object.freeze({ has: true, none: false });
export const RELATED_FILTER = Object.freeze({ yes: true, no: false });

/** The sort fields of the 精选笔记 table: the page's default and the 最近关联时间 column's sorter. The 直播切片 table only has the default. */
export const NOTE_SORTS = Object.freeze({ create_time: 'create_time', 'bind-time': 'latest_feature_note_bind_time' });

export const NOTE_TYPES = Object.freeze({ 1: '商品笔记', 2: '晒单笔记', 3: '普通笔记' });

const changed = (message) => new XhsError('SCHEMA_MISMATCH', message, { hint: 'The response shape may have changed — capture the page and compare. Nothing was returned.' });
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const count = (v) => typeof v === 'number' && Number.isInteger(v) && v >= 0;
const finite = (v) => typeof v === 'number' && Number.isFinite(v);

// ── requests ──

function pageNumbers(page, size) {
    if (!Number.isInteger(page) || page < 1) throw usageError(`a page number is a whole number from 1 (got ${JSON.stringify(page)})`);
    if (!Number.isInteger(size) || size < 1 || size > PAGE_MAX) throw usageError(`a page size is a whole number from 1 to ${PAGE_MAX} (got ${JSON.stringify(size)})`);
}

function orderOf(order) {
    if (order !== 'asc' && order !== 'desc') throw usageError(`the order is asc or desc (the platform silently drops any other direction; got ${JSON.stringify(order)})`);
    return order;
}

/** The 直播切片 table's request, in the page's key order. `replay` is true | false | undefined. */
export function playbackListBody({ page = 1, size = PAGE_DEFAULT, keyword = '', replay, order = 'desc' } = {}) {
    pageNumbers(page, size);
    const filter = { whole_keywords: String(keyword) };
    if (replay !== undefined) filter.has_valid_live_replay = Boolean(replay);
    return { page_no: page, page_size: size, card_type: CARD_TYPE.playback, search_filter: filter, search_orders: [{ sort_field: 'create_time', order: orderOf(order) }] };
}

/** The 直播切片 diagnosis card's request: one row asked for, only the total read. */
export function playbackCountBody({ replay } = {}) {
    const body = { page_size: 1, card_type: CARD_TYPE.playback };
    if (replay !== undefined) body.search_filter = { has_valid_live_replay: Boolean(replay) };
    return body;
}

/** The 精选笔记 table's request, in the page's key order. `related` is true | false | undefined; `sort` a NOTE_SORTS value. */
export function noteListBody({ page = 1, size = PAGE_DEFAULT, keyword = '', related, sort = 'create_time', order = 'desc' } = {}) {
    pageNumbers(page, size);
    if (!Object.values(NOTE_SORTS).includes(sort)) throw usageError(`the 精选笔记 table sorts by ${Object.values(NOTE_SORTS).join(' or ')} (got ${JSON.stringify(sort)})`);
    const filter = { whole_keywords: String(keyword) };
    if (related !== undefined) filter.exist_featured_note = Boolean(related);
    filter.card_type = CARD_TYPE.note;
    return {
        page_no: page, page_size: size, search_order: { sort_field: sort, order: orderOf(order) }, search_filter: filter, search_item_detail_option: { with_featured_note_info: true },
    };
}

/** The 精选笔记 diagnosis card's request. */
export function noteCountBody({ related } = {}) {
    const filter = { card_type: CARD_TYPE.note };
    if (related !== undefined) filter.exist_featured_note = Boolean(related);
    return { page_size: 1, search_filter: filter };
}

const itemIdText = (v, what = 'an item id') => {
    const s = String(v ?? '').trim();
    if (!/^[A-Za-z0-9_-]{6,64}$/.test(s)) throw usageError(`${what} is letters, digits, - and _ (6 to 64 characters), as "xhs items" lists it`);
    return s;
};
export { itemIdText as assertItemId };

/** The three per-item reads, as the page's drawers send them (the replay list in camelCase, the other two in snake_case). */
export const replaysBody = (itemId) => ({ itemId: itemIdText(itemId), replayTypes: [1, 2] });
export const featuredBody = (itemId) => ({ item_id: itemIdText(itemId) });
export function notesBody(itemId, noteType) {
    if (!Object.hasOwn(NOTE_TYPES, noteType)) throw usageError(`a note type is ${Object.keys(NOTE_TYPES).join(', ')} (${Object.values(NOTE_TYPES).join(' / ')})`);
    return { item_id: itemIdText(itemId), note_type: Number(noteType) };
}

// ── page state ──

/**
 * get_common_config → the three switches the material page reads, each true | false | null (null: the answer has none). The answer carries
 * more switches than these (19 on the account read) — they belong to other pages and are not returned. The page reads a missing switch as on;
 * this tool does not guess: a tab with a null switch is read, and said to have no switch.
 */
export function readConfig(data) {
    const info = data?.configInfo;
    if (!isObject(info)) throw changed('get_common_config answer has no configInfo object; a missing table is not "every switch is on"');
    const flags = {};
    for (const k of GRAY_FLAGS) {
        const v = info[k];
        if (v === undefined) flags[k] = null;
        else if (v === 'true') flags[k] = true;
        else if (v === 'false') flags[k] = false;
        else throw changed(`get_common_config ${k} is ${JSON.stringify(v)}; the page compares it with the text "false" (and NOTE_MATERIAL_NORMAL with "true"), no other value has been seen`);
    }
    return { flags, switchesInAnswer: Object.keys(info).length };
}

/** Which tabs the page shows: a tab goes only when its switch is the text "false"; both gone and the page leaves for the item list. */
export function tabsOf(flags) {
    const available = (tab) => flags[TABS[tab].flag] !== false;
    const out = Object.fromEntries(Object.keys(TABS).map((k) => [k, { label: TABS[k].label, switch: TABS[k].flag, switchValue: flags[TABS[k].flag], available: available(k) }]));
    return { tabs: out, pageOpens: out.playback.available || out.note.available };
}

/** live/commerce/user/live/auth → { hasLiveAuth }. */
export function readLiveAuth(data) {
    if (typeof data?.has_live_auth !== 'boolean') throw changed('live/auth answer has no boolean has_live_auth; a missing permission is not "permitted"');
    return { hasLiveAuth: data.has_live_auth };
}

// ── the two lists ──

/** The part of an answer both lists share: the total, the rows, the ids — held to each other and to the page size asked. */
function listAnswer(data, { size, name }) {
    if (!isObject(data)) throw changed(`${name} answered without a data object; nothing was returned`);
    if (!count(data.total)) throw changed(`${name} answer has no whole-number "total"; a missing total is not 0`);
    if (!Array.isArray(data.items)) throw changed(`${name} answer has no "items" list; a missing list is not an empty result`);
    if (!Array.isArray(data.item_ids)) throw changed(`${name} answer has no "item_ids" list`);
    if (data.items.length > size) throw changed(`${name} answered ${data.items.length} rows for a page of ${size}; the platform did not honour page_size`);
    data.items.forEach((r, i) => {
        if (!isObject(r)) throw changed(`${name} row ${i + 1} is not an object`);
        if (typeof r.item_id !== 'string' || r.item_id === '') throw changed(`${name} row ${i + 1} has no item_id`);
    });
    const ids = data.items.map((r) => r.item_id);
    if (data.item_ids.length !== ids.length || data.item_ids.some((id, i) => id !== ids[i])) throw changed(`${name} item_ids are not the rows' item ids in order; the answer is not one consistent page`);
    if (new Set(ids).size !== ids.length) throw changed(`${name} answered an item twice on one page`);
    return { total: data.total, items: data.items };
}

/** A page_size-1 count query (the diagnosis cards, the partition checks): its total. */
export function readTotal(data, name) {
    const a = listAnswer(data, { size: 1, name });
    return a.total;
}

const optionalCount = (row, key, name) => {
    const v = row[key];
    if (v === undefined || v === null) return null;
    if (!count(v)) throw changed(`${name}: item ${row.item_id} has ${key} ${JSON.stringify(v)}, not a whole number`);
    return v;
};
const textOrNull = (v) => (typeof v === 'string' ? v : null);

/**
 * The 直播切片 rows. Each carries `live_replay_info` with its six fields — all present on every row read, the zero and false ones too — and the row's own
 * `use_playback` number (0 / 1), which must say the same as live_replay_info.use_playback. A row returns what the page shows: the item, whether the
 * 回看讲解挂件 is on, whether it follows the newest slice, and how many slices there are — never a link, a cover or the platform's media record.
 */
export function readPlaybackList(data, { size }) {
    const name = 'search_item_v3';
    const { total, items } = listAnswer(data, { size, name });
    const problems = [];
    const rows = items.map((r) => {
        const info = r.live_replay_info;
        if (!isObject(info)) throw changed(`${name}: item ${r.item_id} has no live_replay_info object`);
        for (const k of ['use_playback', 'auto_update_replay', 'has_unread_material']) {
            if (typeof info[k] !== 'boolean') throw changed(`${name}: item ${r.item_id} live_replay_info has no boolean ${k}`);
        }
        if (!count(info.available_display_num)) throw changed(`${name}: item ${r.item_id} live_replay_info has no whole-number available_display_num`);
        for (const k of ['live_replay_list', 'available_live_replay_list']) {
            if (!Array.isArray(info[k])) throw changed(`${name}: item ${r.item_id} live_replay_info has no ${k} list; a missing list is not an empty one`);
        }
        if ((r.use_playback === 0 || r.use_playback === 1) && (r.use_playback === 1) !== info.use_playback) {
            problems.push(`item ${r.item_id}: use_playback ${r.use_playback} disagrees with live_replay_info.use_playback ${info.use_playback}`);
        }
        return {
            itemId: r.item_id,
            name: textOrNull(r.name),
            articleNo: textOrNull(r.article_no),
            usePlayback: info.use_playback,
            autoUpdateReplay: info.auto_update_replay,
            availableDisplayNum: info.available_display_num,
            replayCount: info.live_replay_list.length,
            availableReplayCount: info.available_live_replay_list.length,
            hasUnreadMaterial: info.has_unread_material,
            isChannel: typeof r.is_channel === 'boolean' ? r.is_channel : null,
        };
    });
    return { total, rows, raw: items, problems };
}

/**
 * The 精选笔记 rows: the product list's record asked with with_featured_note_info. The row shows the item, when it was created (ms) and the counts of
 * its notes; featured_note_count and last_featured_note_time are the fields the page's two columns read — no row of the account carries them (every
 * item is unrelated), so they are validated when present and null when not (the page shows 「未关联笔记」 for a missing count).
 */
export function readNoteList(data, { size }) {
    const name = 'search_item_v2 (card_type 12)';
    const { total, items } = listAnswer(data, { size, name });
    const rows = items.map((r) => {
        if (r.create_time !== undefined && !finite(r.create_time)) throw changed(`${name}: item ${r.item_id} has a create_time that is not a number`);
        const featured = optionalCount(r, 'featured_note_count', name);
        const last = r.last_featured_note_time;
        if (last !== undefined && last !== null && !finite(last)) throw changed(`${name}: item ${r.item_id} has a last_featured_note_time that is not a number`);
        return {
            itemId: r.item_id,
            name: textOrNull(r.item_name),
            articleNo: textOrNull(r.article_no),
            createTime: finite(r.create_time) ? r.create_time : null,
            productNoteNum: optionalCount(r, 'product_note_num', name),
            orderNoteNum: optionalCount(r, 'order_note_num', name),
            featuredNoteCount: featured,
            lastFeaturedNoteTime: finite(last) ? last : null,
            isChannel: typeof r.is_channel === 'boolean' ? r.is_channel : null,
        };
    });
    return { total, rows, raw: items, problems: [] };
}

/** Column names the rows of the two tabs return, and what a name is in the platform's row. */
export const ROW_FIELDS = Object.freeze({
    playback: 'itemId (item_id), name (name), articleNo (article_no, 商家编码), usePlayback / autoUpdateReplay / availableDisplayNum / hasUnreadMaterial (live_replay_info.*), replayCount (live_replay_info.live_replay_list.length), availableReplayCount (….available_live_replay_list.length), isChannel',
    note: 'itemId (item_id), name (item_name), articleNo (article_no), createTime (create_time, ms), productNoteNum (product_note_num), orderNoteNum (order_note_num), featuredNoteCount (featured_note_count), lastFeaturedNoteTime (last_featured_note_time), isChannel',
});

// ── one item's material ──

/** search_live_replay_list → { total, listed, rows }. The platform leaves liveReplayList out when liveReplayNumber is 0; a missing list with a number above 0 is a changed answer. */
export function readReplays(data) {
    if (!isObject(data)) throw changed('search_live_replay_list answered without a data object; nothing was returned');
    const n = data.liveReplayNumber;
    if (!count(n)) throw changed('search_live_replay_list answer has no whole-number liveReplayNumber; a missing count is not 0');
    const list = data.liveReplayList;
    if (list === undefined || list === null) {
        if (n !== 0) throw changed(`search_live_replay_list says ${n} replay(s) and carries no liveReplayList`);
        return { total: 0, listed: 0, rows: [], listPresent: false, problems: [] };
    }
    if (!Array.isArray(list)) throw changed('search_live_replay_list "liveReplayList" is not a list');
    const problems = [];
    if (list.length > n) problems.push(`liveReplayList has ${list.length} entries but liveReplayNumber says ${n}`);
    return { total: n, listed: list.length, rows: list, listPresent: true, problems };
}

/** get_featured_notes_by_item_id → { count, rows }. */
export function readFeatured(data) {
    if (!isObject(data)) throw changed('get_featured_notes_by_item_id answered without a data object; nothing was returned');
    if (!Array.isArray(data.note_list)) throw changed('get_featured_notes_by_item_id answer has no note_list; a missing list is not "no featured note"');
    return { count: data.note_list.length, rows: data.note_list };
}

/** search_note → { total, listed, rows }: the candidate library of one note type. */
export function readNoteLibrary(data) {
    if (!isObject(data)) throw changed('search_note answered without a data object; nothing was returned');
    if (!Array.isArray(data.note_list)) throw changed('search_note answer has no note_list; a missing list is not "no note"');
    if (!count(data.total)) throw changed('search_note answer has no whole-number total; a missing count is not 0');
    const problems = data.note_list.length > data.total ? [`note_list has ${data.note_list.length} entries but total says ${data.total}`] : [];
    return { total: data.total, listed: data.note_list.length, rows: data.note_list, problems };
}

/** The field names a list of rows uses (union, sorted) — what is said about a row structure nobody has seen the values of. */
export function fieldNames(rows) {
    const names = new Set();
    for (const r of rows) if (isObject(r)) for (const k of Object.keys(r)) names.add(k);
    return [...names].sort();
}

// ── row checks ──

/** The comma-separated terms of a whole_keywords text (the page says 「多条用逗号隔开」; the full-width comma is treated the same). */
export const keywordTerms = (text) => String(text ?? '').split(/[,，]/).map((s) => s.trim()).filter(Boolean);

/**
 * The keyword held to the rows. The platform matches an item id and a 商家编码 exactly and a name by terms of its own; a row is "checked" when one
 * term is its item id or 商家编码 or is inside its name. A row that matches none of these is not an error — the platform may have matched more than this
 * can see — it is reported as not checked, so the filter is never more than `partial`.
 */
export function checkKeyword(rows, keyword) {
    const terms = keywordTerms(keyword);
    const e = filterEntry('keyword', keyword, 'a term is the row\'s item id or 商家编码, or is inside its name (the platform also matches other ways)', 'partial');
    for (const r of rows) {
        const name = (r.name ?? '').toLowerCase();
        const hit = terms.some((t) => r.itemId === t || r.articleNo === t || (name !== '' && name.includes(t.toLowerCase())));
        if (hit) e.rows_checked += 1;
        else unverifiedRow(e, 'no_row_check', 'no term is this row\'s item id, 商家编码 or a part of its name (the platform matches more than these three)');
    }
    return settle(e, rows.length);
}

/**
 * The order held to the rows: `field` of each row must not break the order asked. A row without the field is not checked on it (the 直播切片 rows carry no
 * create_time at all); fewer than two rows with it show no order. A break means the platform did not sort as asked — an error, not a different list.
 */
export function checkOrder(rows, { field, order, label }) {
    const e = filterEntry('order', `${label}:${order}`, `${field} is ${order === 'asc' ? 'non-decreasing' : 'non-increasing'} in the order returned`);
    const values = [];
    for (const r of rows) {
        const v = r[field];
        if (typeof v === 'number') values.push(v);
        else unverifiedRow(e, 'field_missing', `the row carries no ${field}`);
    }
    for (let i = 1; i < values.length; i += 1) {
        if (order === 'asc' ? values[i] < values[i - 1] : values[i] > values[i - 1]) {
            throw changed(`the list is not in ${order} order of ${field}: the platform did not sort as asked`);
        }
    }
    if (values.length >= 2) e.rows_checked = values.length;
    else if (values.length === 1) unverifiedRow(e, 'no_row_check', 'one row shows no order');
    return settle(e, rows.length);
}

/**
 * A boolean filter that no row field can be held to (has_valid_live_replay, exist_featured_note): the platform applied it when the filtered total and the
 * complementary total add up to the unfiltered total — an ignored filter answers the unfiltered total for both and breaks the sum (unless nothing exists).
 * `partial`: it shows the platform partitioned the items, not that the rows are on the right side.
 */
export function partitionEntry({ filter, asked, rule, filtered, complement, all, rows }) {
    const e = filterEntry(filter, asked, rule, 'partial');
    for (let i = 0; i < rows; i += 1) unverifiedRow(e, 'no_row_check', 'the row carries no field this filter can be held to; the totals below are the evidence');
    settle(e, rows);
    e.totalCheck = { filteredTotal: filtered, complementTotal: complement, unfilteredTotal: all, agree: filtered + complement === all };
    if (e.totalCheck.agree) e.verdict = 'partial';
    return e;
}
