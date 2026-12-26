// 商品 · 精选笔记 / 讲解笔记 (the two note modules of the 商品详情页, set from the 商品管理 list): the requests, strict readers of the answers and the judgement around a change.
// Pure — no browser, no network. The commands read through a `read(path, spec)` they are given (src/commands/item-notes.mjs).
//
// Which module a shop's 商品管理 offers is the platform's config NOTE_MATERIAL (POST product/get_common_config {configName: [25]} → configInfo; the page: `visibleExplainNote =
// NOTE_MATERIAL !== "true"`, itemark chunk 9403 module 83371, and the note cell of the list, chunk 4306 module 23024):
//
//   NOTE_MATERIAL "true"  →  设置精选笔记: a TABLE of notes the seller links to the item (at most 500, shown on the buyer's 商品详情页). Drawer NoteRelateDrawer (chunk 3922 module 45673; the
//                            素材管理 page's 「管理精选笔记」 opens the same drawer). The drawer sends the WHOLE table on a save — there is no add or delete of one note:
//        POST /api/edith/batch_save_featured_note               {item_id, notes: [{note_id, note_type}]}   transform:true → snake_case on the wire; NO /product/ segment in the path
//        POST /api/edith/product/batch_delete_featured_note     {item_id, delete_all: true}               what the drawer sends instead when the table is emptied; the note_ids form is never used
//        POST /api/edith/product/get_featured_notes_by_item_id  {item_id} → the table (read)               on failure the page shows [] — a display default, not an answer: never copied
//        POST /api/edith/product/search_note                    {item_id, note_type, search_orders} → the 笔记素材库 of the left side (read)
//   otherwise              →  设置讲解笔记 (offered only for an item with productNoteNum > 0): ONE note ("商品讲解笔记") and a switch. Drawer RelevanceExplainNoteDrawer (chunk 2604 module 64534):
//        POST /api/edith/product/relate_note_to_item            {itemId, enable, noteIds}                   transform:false → camelCase; the catalogue marks it read?, it is a WRITE
//        GET  /api/edith/product/list_item_notes?itemId&pageNo&pageSize[&sortBy&asc] → {hasMore, enable, relatedNote, notes[]}   (read; the page asks 10 a page)
//
// `note_type` (1 商品笔记, 2 晒单笔记, 3 普通笔记) is the TAB a note was found under in the 笔记素材库: the drawer stamps each left-hand row with the tab's type and the save sends it back; type 3 is
// offered only when NOTE_MATERIAL_NORMAL is "true". Everything the page does on an empty table, a failed read or a missing flag is a display default (`|| []`, `?? {}`, "absent = off") and is
// not a statement of the platform: this module throws SCHEMA_MISMATCH on those and never fills them in. Order: the drawer says 「具体排序以C端预览为准」, so the order of a table is sent as
// the page would (the current order, new notes last) and is not something a read-back can confirm.
//
// What is never carried by default: a note's title, cover image, xsec token and author (third-party text or the seller's own content); counts and ids are.

import { XhsError, usageError } from '../errors.mjs';

export const NOTES_APP = 'itemark';
export const NOTE_PATHS = Object.freeze({
    featured: 'edith:/product/get_featured_notes_by_item_id',
    material: 'edith:/product/search_note',
    save: 'edith:/batch_save_featured_note',
    clear: 'edith:/product/batch_delete_featured_note',
    explainerList: 'edith:/product/list_item_notes',
    explainerSet: 'edith:/product/relate_note_to_item',
});

export const NOTE_TYPES = Object.freeze({ 1: '商品笔记', 2: '晒单笔记', 3: '普通笔记' });
/** The drawer refuses more than this many linked notes (关联笔记已超上限500个). */
export const FEATURED_MAX = 500;
/** The drawer prints 「最新N篇笔记」 once the material list has this many rows: the list may be cut there. */
export const MATERIAL_CUT = 100;
/** What the explainer drawer asks per page (pageNo from 1, until hasMore is not true). */
export const EXPLAINER_PAGE_SIZE = 10;
/** bindLinkState 2 is what the drawer marks 「笔记或笔记关系失效」: the platform deletes such links on its own schedule. */
export const INVALID_LINK_STATE = 2;

const changed = (message) => new XhsError('SCHEMA_MISMATCH', message, { hint: 'The response shape may have changed — capture the 商品管理 page (设置精选笔记 / 设置讲解笔记) and compare. Nothing was returned.' });
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const idText = /^[A-Za-z0-9_-]+$/;
const whole = (v) => typeof v === 'number' && Number.isInteger(v);
const count = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);

// ════════ ids and options ════════

export function checkItemId(id) {
    if (typeof id !== 'string' || !idText.test(id)) throw usageError('--item-id is required (one item id; "xhs items" lists them)');
    return id;
}

export function checkNoteId(id, flag = 'note id') {
    if (typeof id !== 'string' || !idText.test(id)) throw usageError(`${flag}: "${String(id).slice(0, 40)}" is not a note id (letters, digits, - and _)`);
    return id;
}

/** `--note-type 2` → 2. */
export function checkNoteType(value, flag = '--note-type') {
    const s = String(value ?? '').trim();
    if (!/^[123]$/.test(s)) throw usageError(`${flag} must be 1 (商品笔记), 2 (晒单笔记) or 3 (普通笔记) (got "${s.slice(0, 20)}")`);
    return Number(s);
}

/**
 * `noteId` or `noteId:type` entries (already split on commas) → [{ noteId, noteType | null }]. `typed` says the entries must carry a type (given as :type or by `defaultType`);
 * a note given twice is a usage error.
 */
export function parseEntries(list, { flag, typed, defaultType = null }) {
    const out = [];
    const seen = new Set();
    for (const raw of list) {
        const [id, type, ...rest] = String(raw).split(':');
        if (rest.length) throw usageError(`${flag}: "${String(raw).slice(0, 60)}" is not noteId or noteId:type`);
        const noteId = checkNoteId(id, flag);
        let noteType = null;
        if (type !== undefined) {
            if (!typed) throw usageError(`${flag}: "${noteId}:${String(type).slice(0, 10)}" — a note to take out is given by its id alone`);
            noteType = checkNoteType(type, `${flag} ${noteId}:type`);
        } else if (typed) noteType = defaultType;
        if (typed && noteType === null) throw usageError(`${flag} ${noteId}: its note type is needed — give ${noteId}:1|2|3 or --note-type (the tab of the 笔记素材库 it is found under)`);
        if (seen.has(noteId)) throw usageError(`${flag}: note ${noteId} is given twice`);
        seen.add(noteId);
        out.push({ noteId, noteType });
    }
    if (out.length === 0) throw usageError(`${flag} needs at least one note`);
    return out;
}

// ════════ the requests, as the page builds them ════════

export const featuredBody = (itemId) => ({ item_id: checkItemId(itemId) });

/** The first request of the left-hand list: by 浏览量 then 发布时间, newest first (the drawer's defaults: sortField "views", then release_time with order "desc"). */
export const materialBody = ({ itemId, noteType }) => ({
    item_id: checkItemId(itemId), note_type: noteType,
    search_orders: [{ sort_field: 'views', order: 'desc' }, { sort_field: 'release_time', order: 'desc' }],
});

/** The save body: the WHOLE table, as {note_id, note_type} in order. */
export const saveBody = ({ itemId, notes }) => ({ item_id: checkItemId(itemId), notes: notes.map((n) => ({ note_id: n.noteId, note_type: n.noteType })) });

export const clearBody = (itemId) => ({ item_id: checkItemId(itemId), delete_all: true });

/** The explainer list's query: camelCase, only the keys the page sends (no sortBy / asc unless a sort is chosen). */
export const explainerQuery = ({ itemId, pageNo, pageSize = EXPLAINER_PAGE_SIZE }) => ({ itemId: checkItemId(itemId), pageNo, pageSize });

/** The explainer write body: {itemId, enable, noteIds} — [] for the switch, [id] for 设置为讲解笔记. */
export const explainerBody = ({ itemId, enable, noteIds = [] }) => ({ itemId: checkItemId(itemId), enable, noteIds });

// ════════ readers ════════

/** Both casings of a key (the wire of a transform:true call is snake_case; nobody has seen these answers): the value, undefined when neither, a mismatch when they disagree. */
function either(obj, snake, camel, label) {
    const a = obj[snake];
    const b = obj[camel];
    if (a !== undefined && b !== undefined && JSON.stringify(a) !== JSON.stringify(b)) throw changed(`${label}: ${snake} and ${camel} disagree`);
    return a !== undefined ? a : b;
}

/** get_common_config → which note module the page shows, and whether type 3 is offered. NOTE_MATERIAL missing or not "true" / "false" is SCHEMA_MISMATCH: the page's reading of absent is a default. */
export function readNoteConfig(data) {
    if (!isObject(data)) throw changed('get_common_config: the answer\'s data is not an object');
    const inner = data.response;
    if (!isObject(inner) || typeof inner.success !== 'boolean') throw changed('get_common_config: the answer has no response.success verdict');
    if (inner.success !== true) {
        throw new XhsError('PLATFORM_ERROR', `get_common_config answered ok but its inner response says failure (code ${inner.code ?? '-'}): ${inner.msg || inner.message || '(no message)'}`, { platformStated: true, responseReceived: true });
    }
    const info = data.configInfo;
    if (!isObject(info)) throw changed('get_common_config: the answer has no configInfo object');
    const m = info.NOTE_MATERIAL;
    if (m !== 'true' && m !== 'false') {
        throw changed(`get_common_config: NOTE_MATERIAL is ${m === undefined ? 'missing' : JSON.stringify(m)}, not "true" or "false"; which note module the page offers is not known (the page would read it as 讲解笔记 — a default, not an answer)`);
    }
    const n = info.NOTE_MATERIAL_NORMAL;
    if (n !== undefined && n !== 'true' && n !== 'false') throw changed(`get_common_config: NOTE_MATERIAL_NORMAL is ${JSON.stringify(n)}, not "true" or "false"`);
    return {
        noteMaterial: m, noteMaterialNormal: n ?? null,
        featured: m === 'true',
        page: m === 'true' ? 'featured' : 'explainer',
        normalNotes: n === 'true',
        typesOffered: n === 'true' ? [1, 2, 3] : [1, 2],
    };
}

/** The list rows' field of one answer: `note_list` or `noteList`, exactly one of them present as a list. */
function listOf(data, label) {
    if (!isObject(data)) throw changed(`${label}: the answer's data is not an object`);
    const snake = data.note_list;
    const camel = data.noteList;
    if (snake !== undefined && snake !== null && camel !== undefined && camel !== null) throw changed(`${label}: the answer has both note_list and noteList`);
    const field = snake !== undefined && snake !== null ? 'note_list' : 'noteList';
    const v = field === 'note_list' ? snake : camel;
    if (v === undefined || v === null) throw changed(`${label}: the answer has no note_list; a missing list is not an empty list`);
    if (!Array.isArray(v)) throw changed(`${label}: ${field} is not a list`);
    return { list: v, field };
}

function engagementOf(r, label) {
    const e = r.engagement;
    if (e === undefined || e === null) return null;
    if (!isObject(e)) throw changed(`${label}: engagement is not an object`);
    return { views: count(e.views), likes: count(e.likes), favorites: count(e.favorites), comments: count(e.comments), shares: count(e.shares) };
}

/** A time the page feeds to dayjs: a number is milliseconds, text is kept as it is. Shown as given plus Beijing time for a number. */
function timeOf(v) {
    if (v === undefined || v === null || v === '') return null;
    if (typeof v === 'number' && Number.isFinite(v) && v > 1e11) return { value: v, beijing: new Date(v + 8 * 3600 * 1000).toISOString().replace('T', ' ').slice(0, 19) };
    return { value: v, beijing: null };
}

/**
 * One row of a note list (the table, or the material). Identity must be there; what the page only displays may be missing and is then null. `typeFromRow` says the row carries its own
 * type (the table: it is sent back on a save) — a missing or unknown one is listed in `problems`, not guessed (the page shows it as 商品笔记, a default).
 */
function noteRow(r, i, label, { typeFromRow, problems }) {
    if (!isObject(r)) throw changed(`${label}: row ${i + 1} is not an object`);
    const noteId = either(r, 'note_id', 'noteId', `${label} row ${i + 1}`);
    if (typeof noteId !== 'string' || !idText.test(noteId)) throw changed(`${label}: row ${i + 1} has no note id`);
    const type = either(r, 'note_type', 'noteType', `${label} row ${noteId}`);
    let noteType = null;
    if (type !== undefined && type !== null) {
        if (whole(type) && Object.hasOwn(NOTE_TYPES, type)) noteType = type;
        else if (typeFromRow) problems.push(`${noteId}: note_type ${JSON.stringify(type)} is not 1, 2 or 3`);
    } else if (typeFromRow) problems.push(`${noteId}: the row states no note_type`);
    const link = either(r, 'bind_link_state', 'bindLinkState', `${label} row ${noteId}`);
    const linkState = whole(link) ? link : null;
    const material = either(r, 'note_material_type', 'noteMaterialType', `${label} row ${noteId}`);
    return {
        noteId, noteType, typeName: noteType === null ? null : NOTE_TYPES[noteType],
        linkState, invalid: linkState === INVALID_LINK_STATE, materialType: whole(material) ? material : null,
        engagement: engagementOf(r, `${label} row ${noteId}`),
        releaseTime: timeOf(either(r, 'release_time', 'releaseTime', `${label} row ${noteId}`)),
    };
}

function rows(list, label, opts) {
    const problems = [];
    const seen = new Set();
    const notes = list.map((r, i) => {
        const n = noteRow(r, i, label, { ...opts, problems });
        if (seen.has(n.noteId)) throw changed(`${label}: note ${n.noteId} appears twice`);
        seen.add(n.noteId);
        return n;
    });
    return { notes, problems };
}

/** get_featured_notes_by_item_id → the item's table: [{ noteId, noteType, linkState, invalid, … }] in the order the platform gave, and what in it is not usable. */
export function readFeaturedNotes(data) {
    const { list, field } = listOf(data, '精选笔记');
    const { notes, problems } = rows(list, '精选笔记', { typeFromRow: true });
    return { field, notes, count: notes.length, invalidCount: notes.filter((n) => n.invalid).length, problems };
}

/** search_note → the 笔记素材库 of one note type (rows carry no type of their own: the tab gives it). */
export function readMaterialNotes(data) {
    const { list, field } = listOf(data, '笔记素材库');
    const { notes } = rows(list, '笔记素材库', { typeFromRow: false });
    return { field, notes, count: notes.length, cut: notes.length >= MATERIAL_CUT, ids: new Set(notes.map((n) => n.noteId)) };
}

/**
 * One page of list_item_notes (transform:false: the wire is what the page reads — hasMore, enable, relatedNote, notes[]; a row is {id, title, image, xsec_token, readNum, likedNum,
 * collectedNum, commentedNum, type, publishTime}). `enable` and `hasMore` the platform does not state are null here, never false: the page reads absent as off / done.
 */
/**
 * What the platform answers for an item that has no notes (seen 2026-10-13): {code: 200, success: true, msg, data: {response: {success: true, msg, code: 200}}} with the words
 * 没有搜索到笔记 — and NO notes, enable, hasMore or relatedNote key at all. Only these exact words, from a success, make a missing list "none".
 */
export const NO_NOTES_WORDS = '没有搜索到笔记';

export function readExplainerPage(data) {
    if (!isObject(data)) throw changed('讲解笔记: the answer\'s data is not an object');
    const { hasMore, enable, relatedNote } = data;
    let { notes } = data;
    if (hasMore !== undefined && typeof hasMore !== 'boolean') throw changed('讲解笔记: hasMore is not true or false');
    if (enable !== undefined && typeof enable !== 'boolean') throw changed('讲解笔记: enable is not true or false');
    let saidNone = false;
    if (!Array.isArray(notes)) {
        saidNone = notes === undefined && isObject(data.response) && data.response.success === true && data.response.msg === NO_NOTES_WORDS;
        if (!saidNone) throw changed('讲解笔记: the answer has no notes list; a missing list is not "no note" unless the platform says 没有搜索到笔记');
        notes = [];
    }
    const one = (r, label) => {
        if (!isObject(r)) throw changed(`讲解笔记: ${label} is not an object`);
        if (typeof r.id !== 'string' || !idText.test(r.id)) throw changed(`讲解笔记: ${label} has no id`);
        return {
            noteId: r.id, type: whole(r.type) ? r.type : null,
            engagement: { reads: count(r.readNum), likes: count(r.likedNum), collects: count(r.collectedNum), comments: count(r.commentedNum) },
            publishTime: timeOf(r.publishTime),
        };
    };
    let related = null;
    if (relatedNote !== undefined && relatedNote !== null) related = one(relatedNote, 'relatedNote');
    const seen = new Set();
    const rowsOut = notes.map((r, i) => {
        const n = one(r, `notes[${i}]`);
        if (seen.has(n.noteId)) throw changed(`讲解笔记: note ${n.noteId} appears twice in one page`);
        seen.add(n.noteId);
        return n;
    });
    return { hasMore: saidNone ? false : (hasMore ?? null), enable: enable ?? null, relatedNote: related, notes: rowsOut };   // 没有搜索到笔记 is the platform's own "that is all"
}

/**
 * Pages of list_item_notes merged: `enable` and the related note come from the FIRST page (as the page takes them), notes are de-duplicated by id (the related note is listed
 * once). `complete` is true only when the last page said hasMore false.
 */
export function mergeExplainerPages(pages) {
    if (!pages.length) throw changed('讲解笔记: no page was read');
    const first = pages[0];
    const relatedId = first.relatedNote ? first.relatedNote.noteId : null;
    const notes = new Map();
    const repeated = new Set();
    if (first.relatedNote) notes.set(relatedId, first.relatedNote);
    for (const p of pages) {
        for (const n of p.notes) {
            if (n.noteId === relatedId) continue;                      // the related note comes with every page (the drawer drops it from `notes`): expected again
            if (notes.has(n.noteId)) repeated.add(n.noteId);            // any other note met twice: the paging is not stable, the read is not complete
            else notes.set(n.noteId, n);
        }
    }
    const last = pages[pages.length - 1];
    return {
        enable: first.enable, relatedNoteId: relatedId, relatedNote: first.relatedNote,
        notes: [...notes.values()], pagesRead: pages.length, hasMore: last.hasMore, repeated: [...repeated], complete: last.hasMore === false && repeated.size === 0,
    };
}

/** The list row's note count (the cell's productNoteNum): a whole number, null when the row does not state one. */
export function readProductNoteNum(row) {
    const v = row?.product_note_num ?? row?.productNoteNum;
    if (v === undefined || v === null) return null;
    if (!whole(v) || v < 0) throw changed(`商品列表: product_note_num ${JSON.stringify(v)} is not a count`);
    return v;
}

/**
 * The one item's row of the 商品管理 list (search_item_v2 filtered by item_ids) as far as the note drawers need it: whether the item is listed, deleted, frozen and its note count.
 * A row that was not asked for means the filter was ignored (the platform ignores a misspelt filter silently): nothing is judged then.
 */
export function readNoteItem(rows, itemId) {
    if (!Array.isArray(rows)) throw changed('商品列表: the items answer is not a list');
    const asked = String(itemId);
    if (rows.some((r) => String(r?.item_id) !== asked)) throw changed('商品列表: the list answered an item that was not asked for; the item_ids filter was not applied');
    const row = rows[0];
    if (!row) return { itemId: asked, found: false, deleted: false, frozen: null, productNoteNum: null };
    if (typeof row.deleted !== 'boolean') throw changed(`商品列表: item ${asked} has no "deleted" flag`);
    if (row.item_freeze !== undefined && typeof row.item_freeze !== 'boolean') throw changed(`商品列表: item ${asked}: item_freeze is not true or false`);
    return { itemId: asked, found: true, deleted: row.deleted, frozen: row.item_freeze ?? null, productNoteNum: readProductNoteNum(row) };
}

// ════════ the judgement before a send ════════

/** Which 笔记素材库 types a featured change has to look in: the types of the notes it adds (notes already in the table are not looked up: the drawer keeps them as they are; type 3 only where the page offers it). */
export function materialNeeded({ want, current, config }) {
    if (want.action !== 'add' && want.action !== 'replace') return [];
    const have = new Set(current.notes.map((n) => n.noteId));
    return [...new Set(want.entries.filter((e) => !have.has(e.noteId) && config.typesOffered.includes(e.noteType)).map((e) => e.noteType))].sort();
}

const entryText = (n) => (n.noteType === null ? n.noteId : `${n.noteId}:${n.noteType}`);

/** What the page itself refuses before a note drawer can be reached: the module the shop is offered, an item the list does not show, a deleted item. Returns a reason or null. */
function gateOf({ config, item, module }) {
    if (module === 'featured' && !config.featured) return `NOTE_MATERIAL is "${config.noteMaterial}": the page offers 设置讲解笔记 for this shop, not 设置精选笔记 (xhs item-note-set --kind explainer)`;
    if (module === 'explainer' && config.featured) return 'NOTE_MATERIAL is "true": the page offers 设置精选笔记 for this shop, not 设置讲解笔记 (xhs item-note-set --kind featured)';
    if (!item.found) return `item ${item.itemId} is not in the 商品管理 list (a wrong id, or a channel item: those are another view)`;
    if (item.deleted) return `item ${item.itemId} is deleted`;
    return null;
}

export const featuredGate = ({ config, item }) => gateOf({ config, item, module: 'featured' });

/** The explainer's gate adds the page's own condition for showing 设置讲解笔记: the item has published notes. A row that does not state the count is SCHEMA_MISMATCH (absent is not 0). */
export function explainerGate({ config, item }) {
    const why = gateOf({ config, item, module: 'explainer' });
    if (why) return why;
    if (item.productNoteNum === null) throw changed('商品列表: the row states no product_note_num; whether the page offers 设置讲解笔记 (productNoteNum > 0) for this item is not known');
    if (item.productNoteNum === 0) return 'the item has no published note (productNoteNum 0): the page offers 设置讲解笔记 only for an item with published notes';
    return null;
}

/**
 * The judgement of a featured-note change before anything is sent (after featuredGate). `want` = { action: add | remove | replace | clear, entries }, `config` from readNoteConfig,
 * `current` from readFeaturedNotes, `material` = { [type]: readMaterialNotes() } for materialNeeded().
 * Returns { conflict } (a reason, nothing is sent), { atDesired } or { table, added, removed, kept, notes } — `table` is what the save sends, whole.
 */
export function judgeFeatured({ want, config, current, material = {} }) {
    const have = new Map(current.notes.map((n) => [n.noteId, n]));
    const notes = [];
    let table;
    const added = [];
    const removed = [];

    if (want.action === 'clear') {
        if (current.notes.length === 0) return { atDesired: true, table: [], added, removed, notes: ['the item has no 精选笔记 already'] };
        return { table: [], added, removed: current.notes.map((n) => n.noteId), kept: 0, notes };
    }

    // a note that is new to the table must be one the 笔记素材库 offers under that type (the drawer can add nothing else), and type 3 only where the page offers it
    const addable = (e) => {
        if (e.noteType === 3 && !config.normalNotes) return `note ${e.noteId} is type 3 (普通笔记): the page offers that tab only when NOTE_MATERIAL_NORMAL is "true" (it is ${config.noteMaterialNormal === null ? 'not stated' : `"${config.noteMaterialNormal}"`})`;
        const m = material[e.noteType];
        if (!m) throw new Error(`the 笔记素材库 of type ${e.noteType} was not read`);        // a caller bug, not a platform answer
        if (!m.ids.has(e.noteId)) {
            return `note ${e.noteId} is not in the item's 笔记素材库 under type ${e.noteType} (${NOTE_TYPES[e.noteType]}; ${m.count} note(s) listed${m.cut ? `, a list the page cuts at ${MATERIAL_CUT}` : ''}): the page cannot add it either`;
        }
        return null;
    };

    if (want.action === 'add') {
        table = current.notes.map((n) => ({ ...n }));
        for (const e of want.entries) {
            const mine = have.get(e.noteId);
            if (mine) {
                notes.push(`note ${e.noteId} is already in the table${mine.noteType !== e.noteType ? ` as type ${mine.noteType} (kept: the page keeps a linked note as it is)` : ''}`);
                continue;
            }
            const why = addable(e);
            if (why) return { conflict: why };
            table.push({ noteId: e.noteId, noteType: e.noteType });
            added.push(e.noteId);
        }
        if (added.length === 0) return { atDesired: true, table, added, removed, notes };
    } else if (want.action === 'remove') {
        const drop = new Set(want.entries.map((e) => e.noteId));
        for (const e of want.entries) if (!have.has(e.noteId)) notes.push(`note ${e.noteId} is not in the table already`);
        table = current.notes.filter((n) => !drop.has(n.noteId)).map((n) => ({ ...n }));
        for (const n of current.notes) if (drop.has(n.noteId)) removed.push(n.noteId);
        if (removed.length === 0) return { atDesired: true, table, added, removed, notes };
        if (table.length === 0) return { conflict: 'this would leave the table empty: the page then sends the unbind form (batch_delete_featured_note), which is --clear' };
    } else {                                                                      // replace: the table is exactly these entries, in this order
        table = [];
        for (const e of want.entries) {
            const mine = have.get(e.noteId);
            if (mine) {
                if (mine.noteType === null) throw changed(`精选笔记: note ${e.noteId} is in the table without a usable note_type; it cannot be sent back as it is`);
                if (mine.noteType !== e.noteType) return { conflict: `note ${e.noteId} is in the table as type ${mine.noteType} but --replace gives type ${e.noteType}: the page keeps a linked note's type; remove it first, then add it` };
                table.push({ ...mine });
                continue;
            }
            const why = addable(e);
            if (why) return { conflict: why };
            table.push({ noteId: e.noteId, noteType: e.noteType });
            added.push(e.noteId);
        }
        const keep = new Set(want.entries.map((e) => e.noteId));
        for (const n of current.notes) if (!keep.has(n.noteId)) removed.push(n.noteId);
        if (added.length === 0 && removed.length === 0 && table.length === current.notes.length && table.every((n, i) => n.noteId === current.notes[i].noteId)) {
            return { atDesired: true, table, added, removed, notes };
        }
    }
    const untyped = table.filter((n) => n.noteType === null).map((n) => n.noteId);
    if (untyped.length) throw changed(`精选笔记: ${untyped.length} note(s) of the table have no usable note_type (${untyped.slice(0, 3).join(', ')}${untyped.length > 3 ? ', …' : ''}); a save would send a type the platform did not state`);
    if (table.length > FEATURED_MAX) return { conflict: `the table would have ${table.length} notes; the page refuses more than ${FEATURED_MAX} (关联笔记已超上限${FEATURED_MAX}个)` };
    return { table, added, removed, kept: table.length - added.length, notes };
}

/**
 * The explainer module's judgement (after explainerGate). `state` from mergeExplainerPages. Returns { conflict } | { atDesired } | { send: {enable, noteIds} }.
 * `enable` the platform does not state is SCHEMA_MISMATCH: the page reads absent as off, which is a default and not an answer.
 */
export function judgeExplainer({ want, state }) {
    if (state.enable === null) throw changed('讲解笔记: the answer does not state whether 展示讲解笔记 is on (the page would read that as off — a default, not an answer); nothing is judged on it');
    if (want.action === 'enable') return state.enable === true ? { atDesired: true } : { send: { enable: true, noteIds: [] } };
    if (want.action === 'disable') return state.enable === false ? { atDesired: true } : { send: { enable: false, noteIds: [] } };
    // 设置为讲解笔记
    if (state.enable !== true) return { conflict: 'the switch 展示讲解笔记 is off: the page disables 设置为讲解笔记 until it is on (xhs item-note-set --kind explainer --enable first)' };
    if (state.relatedNoteId === want.noteId) return { atDesired: true };
    if (!state.notes.some((n) => n.noteId === want.noteId)) {
        return { conflict: state.complete
            ? `note ${want.noteId} is not one of the item's public approved notes (${state.notes.length} listed): the page offers only those`
            : `note ${want.noteId} was not found in the ${state.notes.length} note(s) read (${state.pagesRead} page(s)); the list has more or does not say — raise --max-pages` };
    }
    return { send: { enable: true, noteIds: [want.noteId] } };
}

/** The command line that writes a table back (the undo of a save or a clear): --replace with every old note, or --clear for an empty table. Null when a note's type is not known. */
export function replaceCommand(itemId, notes) {
    if (notes.length === 0) return `xhs item-note-set --item-id ${itemId} --kind featured --clear --execute`;
    if (notes.some((n) => n.noteType === null)) return null;
    return `xhs item-note-set --item-id ${itemId} --kind featured --replace ${notes.map(entryText).join(',')} --execute`;
}

/** Stated in the read command's result until an answer of these endpoints has been recorded live (docs/VALIDATION.md): the rows are the page code's fields, not a seen answer. */
export const UNSEEN_NOTE = 'no live answer of these note endpoints has been recorded yet: the row fields are the ones the page code reads (itemark chunks 3922 and 2604), in either casing; check them against what the platform sends';
