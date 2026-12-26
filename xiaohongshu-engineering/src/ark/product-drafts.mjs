// 商品 · 草稿箱 (商品管理 → 草稿箱, /app-item/list/draft, and the 发布商品 page's 「保存草稿」): the list, and the requests that create, save and delete a draft. Pure — no browser,
// no network.
//
// A draft is a server-side snapshot of the 发布商品 form that the seller keeps: not an item, it has no SKU ids of its own, no buyer sees it and no money is involved. Page code (itemark;
// read from the public bundles for this module — offsets are into ~/Desktop/xiaohongshu-engineering-evidence/bundles/itemark/all/, files 8091.759bc431.js, 8591.80981179.js, 8810.bcdc252c.js),
// `transform:false`, so the keys of the code are the keys on the wire (camelCase):
//
//   POST product/query_product_draft_list_v3   {pageNo, pageSize, searchParam?, sortField?, order?}
//        → data {total, productDrafts: [{id, name, image: {link}, productUnionType, status, createTime, updateTime}], draftIds}          8591.80981179.js@5101 (the draft box's fetchList)
//        An account WITHOUT drafts answers {draftIds: [], total: 0} and no productDrafts (probe 2026-10-13); the page reads productDrafts and total only.
//        The list is an Elasticsearch search (the service's own words when asked to sort by name: "Fielddata is disabled on text fields", HTTP 500 — probe 2026-10-13): only the page's two
//        sortable columns are sort fields, `keyword` is a full-text match on the name (not a substring test), and a write shows in the list after the index has caught up.
//   POST product/create_product_drafts          {draft}                                   → data {productDraftId}                       8091.759bc431.js@905913 (wrapper V; caller itemFormMain.onSaveDraft @1423833)
//   POST product/save_product_drafts            {draft: {itemId: <draftId>, …}}           → (nothing is read)                           @906080 (wrapper z; same caller, once a draftId is known)
//   POST product/batch_delete_draft             {productDraftIds: [id], channel: 2}       → (not inspected; errors toast)               8591.80981179.js@7283, productDraftIds @7354, channel @7372
//
// What the page sends as `draft` is `itemFormMain.getFormData({isSaveDraft: true})` (8091.759bc431.js@1418346; the flag is read @1419062): the merge of the getFormData() of ~37 stores, in the order below, with
// itemId = the draftId. The only front-end rule for a draft is a non-empty title (`draftFeValidate`, @1396035); the 保存草稿 button is disabled until a LEAF category is chosen
// (8810.bcdc252c.js@22459, `!leafCategoryId`), so the page never sends a draft without categoryId. For a SINGLE good (productUnionType, sourceId, spuId, opportunityId and isChannel are all
// undefined, i.e. not in the JSON) whose stores are all in their initial state — nothing filled but the category and the title — the keys that are NOT undefined are:
//
//   categoryId            itemFormCategory.getFormData                 = the leaf category id (the operator's choice)
//   isGeneralSettings     @1418346 literal                              {deliveryTime: true, whcode: true, imageBindSpu: imageBindItem (true), imagesDesc: descBindItem (true), imagesDescV2: false, logisticsPlanId: !isLogisticsPlanByVariant (true)}
//   name                  itemFormItemName.getFormData                 the title with CR / LF removed (`|| ""`)
//   nutritionFacts        itemFormNutritionFacts.getFormData           null while the category has no nutrition rule (hasRule false)
//   attributes            itemFormProperties.getFormData               [] (nothing selected)             (articleNo undefined)
//   stockType             itemFormStockTypeStore.getFormData           1 (SHARE_STOCK)
//   qualifications        itemFormQualifications.getFormData           [] (pc build; the app build's key is `qualification`)
//   usePlayback           itemFormLivePlayback.getFormData             1 (s6.enabled)                    (not a channel item)
//   deliveryMode          itemFormLogisticsType.getFormData            0 (x8.logistics)                  (physical category)
//   variantIds            itemFormSingleSkuStore.getFormData           []
//   mainSpecEnable        itemFormSingleSkuStore.getFormData           2 (IQ.unEnabled)
//   skuData               itemFormSingleSkuStore.getFormData           ONE row for the default SKU (below)
//   source                @1418346                                      2 (pc; the app is 13)
//   enableMultiWarehouse  itemFormMultiWarehouse.getFormData           false (a single good of a physical category)
//   images                itemFormMainImages.getFormData               [] (imageBindItem; isUseOldImageLogic)
//   imageDescriptions     itemFormDescImages.getFormData               []
//
// and the default SKU row (SkuModel defaults + the store's row mapper, @1257115 / @1470368): {ipq: 1, price: {includeTax: false, priceInfo: {}}, deliveryTime: {type: 4} (RELATIVE_NEW,
// the delivery store's itemDelivery {type: notPresale} with no time), variants: [], available: true (!isOffShelf; a draft is not on any shelf), images: [], imageDescriptions: [],
// stockChange: 0, stock: 0}. No price, no stock, no images, no description, no brand, no shipping template, no logistics plan.
//
// What the page would ALSO send, because its stores take a default from the render data once a category is chosen, is NOT built here — that data (publish_render / publish_async) is not
// read by this tool:
//   * logisticsPlanId (top level and per SKU): itemFormLogisticsPlanStore.initField sets itemLogisticsPlanId to the FIRST plan of fulfillmentInfo.logisticsPlanList (8091.759bc431.js, module 39393);
//   * the SKU's deliveryTime.time: checkDeliveryTime → resetDeliveryByRule(rule, itemDelivery, {setDefault: true}) gives it the delivery-time rule's default (module 60668);
//   * shippingTemplateId / shippingGrossWeight, the after-sale defaults (freeReturn, certificate …), the category's nutrition rule and the size-table keys
//     (`standardSizeTableInfo` "{}" when render data says enableStandardSizeTable, else sizeTableType / recommendSizeTableType / modelTryOnSizeTableType = 1).
// Whether the platform accepts a draft without them is only known by sending one (docs/VALIDATION.md; the writes are registered with `live: null` until then). The write guard
// (src/write-guard.mjs, product.draft.*) holds the body to exactly the form above.
//
// The list shows only id, name, image, type, status and the two times: the category and the rest of the form cannot be read back from it, so a created or saved draft is judged on
// its presence, its name, its type and its status — and says what it could not verify.

import { XhsError, usageError } from '../errors.mjs';
import { beijingDayEnd, beijingDayStart, checkDate } from '../dates.mjs';
import { filterEntry, settle, unverifiedFilters, unverifiedRow } from '../filter-report.mjs';

export const DRAFT_APP = 'itemark';
export const DRAFT_PATHS = Object.freeze({
    list: 'edith:/product/query_product_draft_list_v3',
    create: 'edith:/product/create_product_drafts',
    save: 'edith:/product/save_product_drafts',
    delete: 'edith:/product/batch_delete_draft',
});
/** The page sizes of the page's Pagination (delight default pageSizeOptions); the draft box starts at 20. */
export const DRAFT_PAGE_SIZES = Object.freeze([10, 20, 30, 40, 50]);
/** The page's own state of a deleted draft (a row with status "-1" has its edit and delete buttons disabled and shows 已删除; any other status shows 待提交). */
export const DRAFT_DELETED_STATUS = '-1';
/** Only drafts whose name starts with this are touched by the write: the standing authorization covers objects this tool made itself, named so. */
export const TEST_PREFIX = 'xhs-test';
/** The page's default title rule (itemFormItemName: maxLength 60 counted with a Chinese character as 2, before the category's own rule is loaded). */
export const TITLE_MAX_UNITS = 60;
export const DRAFT_SORT_FIELDS = Object.freeze({ create_time: 'createTime', update_time: 'updateTime' });

const changed = (message) => new XhsError('SCHEMA_MISMATCH', message, { hint: 'The response shape may have changed — capture the 草稿箱 page and compare. Nothing was returned.' });
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const idText = /^[A-Za-z0-9_-]+$/;
/** A draft id as the platform gives it: a text, or a whole number — and sent back exactly as it came. */
export const validDraftId = (v) => (typeof v === 'string' && idText.test(v)) || Number.isSafeInteger(v);

// ───────────────────────────── titles, ids, categories ─────────────────────────────

/** The page's pH(text, 2): the title's length where every character outside Latin-1 counts twice (per UTF-16 unit, as the page's regexp does). */
export const titleUnits = (text) => String(text).replace(/[^\x00-\xFF]/g, '**').length;

export const isTestName = (name) => typeof name === 'string' && name.startsWith(TEST_PREFIX);

/** A title this tool may write: starts with xhs-test, one line, within the page's default length rule. */
export function checkTitle(title) {
    if (typeof title !== 'string' || title === '') throw usageError('--title is required');
    if (/[\r\n]/.test(title)) throw usageError('--title must be one line: the page removes line breaks from the title');
    if (!title.startsWith(TEST_PREFIX)) {
        throw usageError(`--title must start with "${TEST_PREFIX}": this command only creates and changes drafts of its own, and the name is how they are told from the seller's real drafts`);
    }
    const units = titleUnits(title);
    if (units > TITLE_MAX_UNITS) throw usageError(`--title is ${units} units long (a Chinese character counts 2); the page's default title rule is at most ${TITLE_MAX_UNITS}`);
    return title;
}

export function checkCategoryId(id) {
    if (typeof id !== 'string' || !idText.test(id)) {
        throw usageError('--category is required: the LEAF category id of the draft ("xhs items" shows an item\'s category_id); the page cannot save a draft before a leaf category is chosen');
    }
    return id;
}

export function checkDraftId(id) {
    if (!validDraftId(id)) throw usageError('--id is required (the draft\'s id, as "xhs product-drafts" lists it)');
    return id;
}

// ───────────────────────────── the list ─────────────────────────────

/** `--sort create_time:desc` → { field: 'create_time', order: 'desc' }. The page's two sortable columns and the two directions its table gives (asc, desc). */
export function parseSort(text) {
    const m = /^(create_time|update_time):(asc|desc)$/.exec(String(text));
    if (!m) throw usageError(`--sort takes ${Object.keys(DRAFT_SORT_FIELDS).map((k) => `${k}:asc | ${k}:desc`).join(' | ')} (the two sortable columns of the draft box)`);
    return { field: m[1], order: m[2] };
}

/** `--category 3:<id>` → { depth: 3, id }. The page sends a selected category under `lvl<depth>CategoryIds` (depth 1 is renamed `topCategoryIds`). */
export function parseCategory(text) {
    const m = /^([1-5]):([A-Za-z0-9_-]+)$/.exec(String(text));
    if (!m) throw usageError('--category takes <depth>:<category id>, depth 1 to 5 (the level of the selected category in the tree: 1 is a top-level category), e.g. 3:abc123');
    return { depth: Number(m[1]), id: m[2] };
}

const dayOption = (name, value) => (value === undefined ? null : checkDate(name, String(value)));

/**
 * The filters of the draft box from the command's options, validated: keyword, the created / updated windows (Beijing days, both ends optional), categories, sort. An empty
 * keyword is refused (the page sends the keyword only when it is not empty).
 */
export function draftFilters(opts = {}) {
    const f = { keyword: null, createdFrom: null, createdTo: null, updatedFrom: null, updatedTo: null, categories: [], sort: null };
    if (opts.keyword !== undefined) {
        if (typeof opts.keyword !== 'string' || opts.keyword === '') throw usageError('--keyword must not be empty');
        f.keyword = opts.keyword;
    }
    f.createdFrom = dayOption('created-from', opts['created-from']);
    f.createdTo = dayOption('created-to', opts['created-to']);
    f.updatedFrom = dayOption('updated-from', opts['updated-from']);
    f.updatedTo = dayOption('updated-to', opts['updated-to']);
    if (f.createdFrom && f.createdTo && f.createdFrom > f.createdTo) throw usageError('--created-from is after --created-to');
    if (f.updatedFrom && f.updatedTo && f.updatedFrom > f.updatedTo) throw usageError('--updated-from is after --updated-to');
    f.categories = (opts.category ?? []).map(parseCategory);
    if (opts.sort !== undefined) f.sort = parseSort(opts.sort);
    return f;
}

/** Unix seconds as the page computes them: dayjs(start).unix() is the start of the day, dayjs(end).endOf("d").unix() is its last whole second (Beijing). */
export const unixStart = (day) => Math.floor(beijingDayStart(day) / 1000);
export const unixEnd = (day) => Math.floor(beijingDayEnd(day) / 1000);

/**
 * One page of the list, as the draft box sends it (key order and all): pageNo, pageSize, searchParam (only when it has a key), sortField, order. Inside searchParam the order is
 * the page's: keyword, createTimeFrom, createTimeTo, updateTimeFrom, updateTimeTo, the lvl<depth>CategoryIds in the order the categories were chosen, then topCategoryIds (the page
 * renames lvl1CategoryIds and so appends it last).
 */
export function listBody(f = draftFilters(), { pageNo = 1, pageSize = 20 } = {}) {
    if (!Number.isSafeInteger(pageNo) || pageNo < 1) throw usageError('pageNo must be a positive whole number');
    if (!DRAFT_PAGE_SIZES.includes(pageSize)) throw usageError(`--page-size must be one of ${DRAFT_PAGE_SIZES.join(', ')} (the page sizes of the draft box)`);
    const search = {};
    if (f.keyword) search.keyword = f.keyword;
    if (f.createdFrom || f.createdTo) {
        search.createTimeFrom = f.createdFrom ? unixStart(f.createdFrom) : undefined;
        search.createTimeTo = f.createdTo ? unixEnd(f.createdTo) : undefined;
    }
    if (f.updatedFrom || f.updatedTo) {
        search.updateTimeFrom = f.updatedFrom ? unixStart(f.updatedFrom) : undefined;
        search.updateTimeTo = f.updatedTo ? unixEnd(f.updatedTo) : undefined;
    }
    if (f.categories.length) {
        const byDepth = new Map();
        for (const c of f.categories) byDepth.set(c.depth, [...(byDepth.get(c.depth) ?? []), c.id]);
        for (const [depth, ids] of byDepth) if (depth !== 1) search[`lvl${depth}CategoryIds`] = ids;
        search.topCategoryIds = byDepth.get(1);
    }
    const hasSearch = Object.keys(search).length > 0;
    return {
        pageNo,
        pageSize,
        ...(hasSearch ? { searchParam: search } : {}),
        ...(f.sort ? { sortField: f.sort.field, order: f.sort.order } : {}),
    };
}

const RESPONSE_FIELDS = new Set(['total', 'productDrafts', 'draftIds']);

/**
 * One row of productDrafts, strictly: an object with a usable id; a name that is a text (or absent — the page then shows an empty title); status a text or a whole number (or absent);
 * createTime / updateTime numbers of ms (or absent); productUnionType a whole number (or absent); image an object (or absent). The row's other fields are reported by NAME.
 * Nothing about the platform's rows has been seen on this account (no draft yet): this is the page's own shape.
 */
export function draftRow(row, i = 0) {
    const label = `草稿 ${i + 1}`;
    if (!isObject(row)) throw changed(`${label} is not an object`);
    if (!validDraftId(row.id)) throw changed(`${label} has no usable id (a text or a whole number)`);
    if (row.name !== undefined && row.name !== null && typeof row.name !== 'string') throw changed(`${label} (${row.id}) has a name that is not a text`);
    if (row.status !== undefined && row.status !== null && typeof row.status !== 'string' && !Number.isSafeInteger(row.status)) throw changed(`${label} (${row.id}) has a status that is not a text or a whole number`);
    for (const k of ['createTime', 'updateTime']) {
        if (row[k] !== undefined && row[k] !== null && (typeof row[k] !== 'number' || !Number.isFinite(row[k]) || row[k] < 0)) throw changed(`${label} (${row.id}) has a ${k} that is not a number of milliseconds`);
    }
    if (row.productUnionType !== undefined && row.productUnionType !== null && !Number.isSafeInteger(row.productUnionType)) throw changed(`${label} (${row.id}) has a productUnionType that is not a whole number`);
    if (row.image !== undefined && row.image !== null && !isObject(row.image)) throw changed(`${label} (${row.id}) has an image that is not an object`);
    const status = row.status === undefined || row.status === null ? null : String(row.status);
    return {
        id: row.id,
        name: typeof row.name === 'string' ? row.name : null,
        status,
        deleted: status === null ? null : status === DRAFT_DELETED_STATUS,
        productUnionType: row.productUnionType ?? null,
        createTime: row.createTime ?? null,
        updateTime: row.updateTime ?? null,
        hasImage: isObject(row.image) && typeof row.image.link === 'string' && row.image.link !== '',
    };
}

/**
 * The answer of the list → { total, rows, draftIds, listOmitted, otherFields }. Strict: `data` an object; `total` a whole number (a missing total is not 0); `productDrafts` a list —
 * absent only when total is 0 (the platform's own answer for an empty box, which also carries `draftIds: []`); `draftIds`, when there, a list of ids; no id twice. A field the page
 * does not read is reported by name, its meaning is not guessed.
 */
export function readDraftList(data) {
    if (!isObject(data)) throw changed('草稿箱: the answer\'s data is not an object');
    const total = data.total;
    if (!Number.isSafeInteger(total) || total < 0) throw changed('草稿箱: the answer has no usable total (a whole number); a missing total is not zero');
    const list = data.productDrafts;
    let rows;
    let listOmitted = false;
    if (list === undefined || list === null) {
        if (total !== 0) throw changed(`草稿箱: the answer reports ${total} drafts but has no productDrafts list; a missing list is not an empty result`);
        rows = [];
        listOmitted = true;
    } else if (!Array.isArray(list)) {
        throw changed('草稿箱: productDrafts is not a list');
    } else {
        rows = list.map((r, i) => ({ ...draftRow(r, i), _raw: r }));
        const seen = new Set();
        for (const r of rows) {
            if (seen.has(String(r.id))) throw changed(`草稿箱: draft id ${r.id} appears twice in one answer`);
            seen.add(String(r.id));
        }
    }
    let draftIds = null;
    if (data.draftIds !== undefined && data.draftIds !== null) {
        if (!Array.isArray(data.draftIds) || !data.draftIds.every(validDraftId)) throw changed('草稿箱: draftIds is not a list of ids');
        draftIds = data.draftIds;
    }
    const otherFields = Object.keys(data).filter((k) => !RESPONSE_FIELDS.has(k)).sort();
    return { total, rows, draftIds, listOmitted, otherFields };
}

/** The row as printed by default: the id, the state and the times; the name only for a draft of this tool (xhs-test), never the image link. */
export function publicRow(r) {
    const test = isTestName(r.name);
    return {
        id: r.id,
        ...(test ? { name: r.name } : {}),
        isTestDraft: test,
        named: r.name !== null && r.name !== '',
        status: r.status,
        statusName: r.deleted === null ? null : r.deleted ? '已删除' : '待提交',
        kind: r.productUnionType === 1 ? 'union' : 'single',
        productUnionType: r.productUnionType,
        createTime: r.createTime,
        updateTime: r.updateTime,
        createdAt: formatBeijing(r.createTime),
        updatedAt: formatBeijing(r.updateTime),
        hasImage: r.hasImage,
    };
}

/** Epoch ms → "YYYY-MM-DD HH:mm:ss" in Beijing time (what the page prints with dayjs), or null. */
export function formatBeijing(ms) {
    if (typeof ms !== 'number' || !Number.isFinite(ms)) return null;
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
        .formatToParts(new Date(ms)).reduce((o, p) => ({ ...o, [p.type]: p.value }), {});
    return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}:${parts.second}`;
}

const bad = (what, row, why) => new XhsError('SCHEMA_MISMATCH', `the draft list returned a row that does not satisfy ${what}; ${why}`, { hint: `draft ${row?.id ?? '?'}. Nothing was returned.` });

/**
 * The rows read against the filters that were sent, and a report of what could and could not be checked (src/filter-report.mjs). The platform silently drops what it does not
 * understand, so a result is never "checked" because it has no error:
 *   keyword   the name contains it (case-insensitive) — a row that does not is reported, not an error: how the platform matches is not established;
 *   created / updated   the row's time is inside the window, both ends inclusive (the page sends seconds; the end is the last second of the day, so up to .999 of it is inside);
 *   category  the rows carry no category, so nothing can be checked;
 *   sort      the rows are in the asked order (ties allowed) on the sorted time — a row out of order is an error; fewer than two rows with the time check nothing.
 */
export function checkDraftRows(rows, f) {
    const entries = [];
    const push = (e) => { entries.push(e); return e; };
    if (f.keyword) {
        const e = filterEntry('keyword', f.keyword, 'the draft name contains the keyword (case-insensitive)');
        const needle = f.keyword.toLowerCase();
        for (const r of rows) {
            if (r.name === null) unverifiedRow(e, 'field_missing', 'the row has no name');
            else if (r.name.toLowerCase().includes(needle)) e.rows_checked += 1;
            else unverifiedRow(e, 'matched_on_unseen_field', 'the name does not contain the keyword: the platform may match another way (word, prefix, pinyin) — or have ignored the keyword');
        }
        push(settle(e, rows.length));
    }
    for (const [label, field, from, to] of [['created window', 'createTime', f.createdFrom, f.createdTo], ['updated window', 'updateTime', f.updatedFrom, f.updatedTo]]) {
        if (!from && !to) continue;
        const lo = from ? unixStart(from) * 1000 : null;
        const hi = to ? unixEnd(to) * 1000 + 999 : null;
        const e = filterEntry(label, { from, to }, `${field} (ms) is inside [${from ?? '…'} 00:00:00, ${to ?? '…'} 23:59:59.999] Beijing time, both ends inclusive`);
        for (const r of rows) {
            const t = r[field];
            if (t === null) { unverifiedRow(e, 'field_missing', `${field} is absent`); continue; }
            if ((lo !== null && t < lo) || (hi !== null && t > hi)) throw bad(`the ${label}`, r, `the platform did not apply that window (${field} ${t} is outside it)`);
            e.rows_checked += 1;
        }
        push(settle(e, rows.length));
    }
    if (f.categories.length) {
        entries.push(...unverifiedFilters([{ filter: 'category', asked: f.categories.map((c) => `${c.depth}:${c.id}`) }], rows.length,
            'the rows of the draft list carry no category: what the platform did with the category filter cannot be told from them'));
    }
    if (f.sort) {
        const field = DRAFT_SORT_FIELDS[f.sort.field];
        const asc = f.sort.order === 'asc';
        const e = filterEntry('sort', `${f.sort.field}:${f.sort.order}`, `${field} is ${asc ? 'non-decreasing' : 'non-increasing'} in the order returned`);
        let prev = null;
        let known = 0;
        for (const r of rows) {
            const t = r[field];
            if (t === null) { unverifiedRow(e, 'field_missing', `${field} is absent`); continue; }
            if (prev !== null && (asc ? t < prev : t > prev)) throw bad(`--sort ${f.sort.field}:${f.sort.order}`, r, 'the platform did not sort as asked');
            prev = t;
            known += 1;
        }
        e.rows_checked = known >= 2 ? known : 0;
        if (known === 1) e.unverifiable.push({ reason: 'too_few_rows', detail: 'one row has no order to check', rows: 1 });
        push(settle(e, rows.length));
    }
    return entries;
}

export const DRAFT_UNITS = Object.freeze({
    createTime: 'ms since the epoch (the page prints it with dayjs(ms).format("YYYY-MM-DD HH:mm:ss"), Beijing time); source: page code only (8591.80981179.js) — not yet confirmed against a row of the platform',
    updateTime: 'ms since the epoch, as createTime',
    searchWindows: 'unix SECONDS in the request (createTimeFrom/To, updateTimeFrom/To: dayjs(start).unix(), dayjs(end).endOf("d").unix()); the rows are in ms',
    status: '"-1" is 已删除 (a deleted draft), any other status is 待提交 — the page\'s own labelling (the page names no other status)',
});

// ───────────────────────────── the form of a draft ─────────────────────────────

/** The keys the title-only form carries (see the top of the file); `itemId` only when a draft is saved. The write guard holds a body to these. */
export const DRAFT_FORM_KEYS = Object.freeze([
    'itemId', 'categoryId', 'isGeneralSettings', 'name', 'nutritionFacts', 'attributes', 'stockType', 'qualifications', 'usePlayback', 'deliveryMode', 'variantIds', 'mainSpecEnable',
    'skuData', 'source', 'enableMultiWarehouse', 'images', 'imageDescriptions',
]);
export const DRAFT_SKU_KEYS = Object.freeze(['ipq', 'price', 'deliveryTime', 'variants', 'available', 'images', 'imageDescriptions', 'stockChange', 'stock']);

/**
 * `getFormData({isSaveDraft: true})` of a single good with only a category and a title: see the top of the file for where each value comes from. `draftId` is the id the platform gave
 * the draft (the page sends it as `itemId`, first), absent for a new draft. A new object every call.
 */
export function draftFormData({ categoryId, title, draftId }) {
    checkCategoryId(categoryId);
    checkTitle(title);
    return {
        ...(draftId !== undefined ? { itemId: checkDraftId(draftId) } : {}),
        categoryId,
        isGeneralSettings: { deliveryTime: true, whcode: true, imageBindSpu: true, imagesDesc: true, imagesDescV2: false, logisticsPlanId: true },
        name: title,
        nutritionFacts: null,
        attributes: [],
        stockType: 1,
        qualifications: [],
        usePlayback: 1,
        deliveryMode: 0,
        variantIds: [],
        mainSpecEnable: 2,
        skuData: [{
            ipq: 1,
            price: { includeTax: false, priceInfo: {} },
            deliveryTime: { type: 4 },
            variants: [],
            available: true,
            images: [],
            imageDescriptions: [],
            stockChange: 0,
            stock: 0,
        }],
        source: 2,
        enableMultiWarehouse: false,
        images: [],
        imageDescriptions: [],
    };
}

export const createBody = ({ categoryId, title }) => ({ draft: draftFormData({ categoryId, title }) });
export const saveBody = ({ categoryId, title, draftId }) => ({ draft: draftFormData({ categoryId, title, draftId: checkDraftId(draftId) }) });
/** The draft box's delete: one id, channel 2 (hard-coded by the page). The batch form is not built. */
export const deleteBody = ({ draftId }) => ({ productDraftIds: [checkDraftId(draftId)], channel: 2 });

/** What the form of a draft cannot say, for the rows of a write: sent, and not readable from the list. */
export const CONTENT_UNVERIFIABLE = Object.freeze([
    { field: 'draft.categoryId', reason: 'the draft list rows carry id, name, image, type, status and times only — not the category' },
    { field: 'draft form content', reason: 'the rest of the form (the single default SKU, the empty lists, the shop-wide defaults) is not in the list rows; only the draft page itself (publish_render, not read here) shows it' },
]);

// ───────────────────────────── judging a write ─────────────────────────────

const sameId = (a, b) => String(a) === String(b);
export const findDraft = (rows, id) => rows.find((r) => sameId(r.id, id)) ?? null;

/** The page's own refusals while the shop is frozen: the draft box greys out edit and delete ("您的店铺被冻结，解冻后可编辑、删除草稿"), and the publish form does not open (checkSeller). */
export const FREEZE_TEXT = '店铺被冻结（sellerFreeze）：草稿箱在冻结期间不能编辑、删除草稿，发布表单也打不开（店铺因冻结被禁止操作商品）；解冻后再试';

/**
 * Before anything is sent. `rows` are the drafts read (see the command: by keyword first, else the whole box); `title` the new title, `id` the draft, `complete` whether the read
 * covered the whole box (for a keyword read: whether it was read to its end); `sellerFreeze` whether the shop is frozen (check_freeze), which stops every action the page offers.
 *   create  a live (not deleted) draft with exactly this name → at desired (a second one would be a duplicate);
 *   update  the id must be there, named xhs-test…, not deleted, a single good; the same name already → at desired;
 *   delete  the id must be there and named xhs-test…; already deleted (status -1) → at desired; not in the (complete) read → at desired ("gone").
 * A frozen shop turns "go ahead" into a conflict; it does not turn an "already so" into one (nothing would have been sent either way).
 */
export function judgeDraft(action, { rows, title, id, complete = true, sellerFreeze = false }) {
    const j = judgeRows(action, { rows, title, id, complete });
    if (sellerFreeze === true && !j.atDesired && !j.conflict) return { conflict: FREEZE_TEXT, ...(j.row ? { row: j.row } : {}) };
    return j;
}

function judgeRows(action, { rows, title, id, complete }) {
    if (action === 'create') {
        const same = rows.find((r) => r.name === title && r.deleted !== true);
        return same ? { atDesired: true, row: same } : {};
    }
    const row = findDraft(rows, id);
    if (!row) {
        if (action === 'delete' && complete) return { atDesired: true, absent: true };
        return { conflict: `no draft with the id ${id} was found in the draft box${complete ? '' : ' (the read of the box was not complete)'}: "xhs product-drafts" lists them` };
    }
    if (!isTestName(row.name)) {
        return { conflict: `draft ${row.id} is not an ${TEST_PREFIX} draft (its name does not start with "${TEST_PREFIX}"): this command only changes drafts of its own` };
    }
    if (row.deleted === null) return { conflict: `draft ${row.id} has no status in the list: whether it is deleted is not known` };
    if (action === 'delete') return row.deleted ? { atDesired: true, row, alreadyDeleted: true } : { row };
    if (action === 'update') {
        if (row.deleted) return { conflict: `draft ${row.id} is deleted (status ${row.status}): the page offers no edit for it` };
        if (row.productUnionType === 1) return { conflict: `draft ${row.id} is a 组合品 draft: the form this command saves is a single good` };
        return row.name === title ? { atDesired: true, row } : { row };
    }
    throw usageError(`--action must be create, update or delete (got "${action}")`);
}

/** What the write asks of the list afterwards (fields of the read-back, see observedAfter). */
export function requestedAfter(action, { title }) {
    if (action === 'create') return { present: true, name: title, singleGood: true, deleted: false };
    if (action === 'update') return { present: true, name: title, deleted: false, savedAfter: true };
    return { deleted: true };
}

/**
 * What the list after the write says. create: the row of the id the answer gave (else the one new row with the name); update: the row of the id, and whether its update time moved on from
 * `before.updateTime`; delete: the row gone, or kept with status -1 (both are "deleted"; `info` says which).
 */
export function observedAfter(action, { rows, id = null, beforeIds = new Set(), title, before = null }) {
    if (action === 'create') {
        let row = id === null ? null : findDraft(rows, id);
        let how = 'by the id the answer gave';
        if (!row && id === null) {
            const fresh = rows.filter((r) => !beforeIds.has(String(r.id)) && r.name === title && r.deleted !== true);
            if (fresh.length === 1) { [row] = fresh; how = 'the answer had no productDraftId: the one new draft with this name'; }
        }
        return {
            id: row ? row.id : null,
            observed: {
                present: Boolean(row),
                name: row ? row.name : undefined,
                singleGood: row ? row.productUnionType !== 1 : undefined,
                deleted: row && row.deleted !== null ? row.deleted : undefined,
            },
            ...(row ? { info: { found: how, status: row.status, createdAt: formatBeijing(row.createTime) } } : {}),
        };
    }
    const row = findDraft(rows, id);
    if (action === 'update') {
        const t0 = before?.updateTime;
        return {
            id: row ? row.id : id,
            observed: {
                present: Boolean(row),
                name: row ? row.name : undefined,
                deleted: row && row.deleted !== null ? row.deleted : undefined,
                savedAfter: row && typeof row.updateTime === 'number' && typeof t0 === 'number' ? row.updateTime > t0 : undefined,
            },
            ...(row ? { info: { updatedAt: formatBeijing(row.updateTime), status: row.status } } : {}),
        };
    }
    const gone = !row;
    const softDeleted = Boolean(row) && row.deleted === true;
    return {
        id,
        observed: { deleted: gone || softDeleted },
        info: gone ? { how: 'the draft is no longer in the draft box' } : { how: `the draft is still listed with status ${row.status} (已删除): the platform deletes softly` },
    };
}

/** `data.productDraftId` of a create's answer: a usable id, or null when the answer has none (the caller then reads the list). */
export function createdDraftId(data) {
    const id = data?.productDraftId;
    return validDraftId(id) ? id : null;
}
