// `search-ops`: 内容 / 搜索运营 (/app-note/hot-word/v2; frontend noteark, src/ark/search-ops.mjs). Read only: the shop's 近7日 search block, the page's filter dictionaries and
// categories, the hot-word list with the page's tabs, filters and sort, and the detail drawer of one word (the notes and the items related to it). Nothing is followed,
// published, favourited or exported; what other users' notes say (title, author, cover, access token) is not returned without --raw.

import { usageError } from '../errors.mjs';
import {
    DETAIL_PAGE_DEFAULT, ITEM_GROUPS, ITEM_SORTS, NOTES, NOTE_GROUPS, ORDERS, PAGE_SIZE_MAX, PATHS, SEARCH_APP, SORTS, TABS, UNITS, WORD_PAGE_DEFAULT,
    checkNoteRows, checkWordRows, childrenBody, itemListBody, listBody, noteListBody, readChildCategories, readFilterDictionary, readFirstCategories, readItemList,
    readNoteData, readNoteList, readWordList, resolveCategory, resolveOption, resolveSort, resolveTab, summarizeRows, totalCheck,
} from '../ark/search-ops.mjs';
import { unverifiedFilters } from '../filter-report.mjs';
import { readPlatform } from '../platform.mjs';
import { PAGE_HELP, PAGE_OPTIONS, PAGING_HELP, PAGING_OPTIONS, listOption, noteIncomplete, pagingOptions, rawWarning, readPages, req, withPage } from './named.mjs';

const VIEWS = ['overview', 'filters', 'words', 'detail', 'all'];
export const options = {
    ...PAGE_OPTIONS, ...PAGING_OPTIONS, view: { type: 'string' }, tab: { type: 'string' }, category: { type: 'string' }, subcategory: { type: 'list' }, crowd: { type: 'string' },
    intent: { type: 'string' }, 'own-items': { type: 'boolean' }, sort: { type: 'string' }, order: { type: 'string' }, 'check-filters': { type: 'boolean' },
    'keyword-id': { type: 'string' }, 'note-group': { type: 'string' }, 'own-notes': { type: 'boolean' }, 'item-group': { type: 'string' }, 'item-sort': { type: 'string' }, raw: { type: 'boolean' },
};

export const help = `xhs search-ops — 内容 / 搜索运营: the hot-word page (read only)

  --view <v>             overview (the shop's 近7日 block) | filters (the dictionaries and categories) | words (the list) | detail (one word's drawer) | all (default: the first three)
  --tab <t>              ${Object.entries(TABS).map(([k, t]) => `${k} (${t.label})`).join(' | ')}   (default recommend, the page's own)
  --category <id|name>   a first-level category (the page's 商品类目; an exact name, or a part of a name only one category contains)
  --subcategory <id|name,…>  second-level categories of --category (the page lists them when the category is hovered)
  --crowd <value|label>  搜索人群 — one of the page's dictionary (keyword/filter KEYWORD_CROWD)
  --intent <value|label> 搜索词类型 — one of the page's dictionary (KEYWORD_INTENT_GROUP)
  --own-items            only words related to the shop's own items (the page's 关联店内商品)
  --sort <s>             ${Object.entries(SORTS).map(([k, s]) => `${k} (${s.label})`).join(' | ')}      --order desc (default) | asc
  --check-filters        read the list once more WITHOUT --crowd / --intent and compare the totals (the rows cannot show these two)
  --keyword-id <id>      (detail) the word's keywordId from the list
  --note-group <g>       (detail) ${Object.entries(NOTE_GROUPS).map(([k, g]) => `${k} (${g.label})`).join(' | ')} — default goods, the page's        --own-notes: only the shop's own (我的笔记)
  --item-group <g>       (detail) ${Object.entries(ITEM_GROUPS).map(([k, g]) => `${k} (${g.label})`).join(' | ')} — default: own, then peer when the shop has none, as the page does
  --item-sort <s>        (detail) ${Object.entries(ITEM_SORTS).map(([k, s]) => `${k} (${s.label})`).join(' | ')} — default exposure
  --raw                  the rows as the platform sends them — other users' notes with their titles, authors, covers and tokens — marks the result sensitive
${PAGING_HELP.replace('(default 20)', `(default ${WORD_PAGE_DEFAULT} for the list, ${DETAIL_PAGE_DEFAULT} for a drawer; at most ${PAGE_SIZE_MAX} — the page offers 20 / 30 / 50)`)}${PAGE_HELP}
Without a sort the list is a short one the platform picks for the shop; with a sort it is the whole keyword pool under the same filters, so the totals differ by orders of
magnitude (the result says which). Every filter the rows can show — category, subcategory, own-items, the sort — is held to the rows (a row that disagrees is an error: the
platform did not apply it); the tab, the crowd and the intent group cannot be shown by a row and are reported unverified. An unknown crowd value is ignored by the platform
without a word, so values are checked against its dictionary before anything is sent. The figures are 7-day indices or counts with no unit printed by the page; the result's
units say what each is and where that comes from. Nothing is followed, published or exported.
`;

const LIST_ONLY = ['tab', 'subcategory', 'crowd', 'intent', 'own-items', 'sort', 'order', 'check-filters'];
const DETAIL_ONLY = ['keyword-id', 'note-group', 'own-notes', 'item-group', 'item-sort'];

/** Everything the options mean, checked before anything is sent. */
export function parseSearchOptions(opts) {
    const view = String(opts.view ?? 'all');
    if (!VIEWS.includes(view)) throw usageError(`--view must be one of ${VIEWS.join(' | ')} (got "${view}")`);
    const given = (flag) => opts[flag] !== undefined && opts[flag] !== false;
    const listView = view === 'words' || view === 'all';
    if (!listView) {
        for (const flag of LIST_ONLY) if (given(flag)) throw usageError(`--${flag} belongs to the word list: use --view words or all (--view ${view} was asked)`);
    }
    if (!listView && view !== 'filters' && given('category')) throw usageError(`--category belongs to the word list and to --view filters (--view ${view} was asked)`);
    if (view === 'detail') {
        if (opts['keyword-id'] === undefined || String(opts['keyword-id']).trim() === '') throw usageError('--view detail needs --keyword-id (a word\'s keywordId from the list)');
    } else {
        for (const flag of DETAIL_ONLY) if (given(flag)) throw usageError(`--${flag} belongs to --view detail`);
    }
    const tab = resolveTab(opts.tab);
    const sort = resolveSort(opts.sort, opts.order);
    const subcategories = listOption(opts.subcategory);
    if (subcategories.length > 0 && opts.category === undefined) throw usageError('--subcategory needs --category: the second-level categories are those of one first-level category');
    if (opts['check-filters'] && opts.crowd === undefined && opts.intent === undefined) throw usageError('--check-filters compares the total with and without --crowd / --intent: give one of them');
    const { pageSize, maxPages } = pagingOptions(opts, { defaultSize: view === 'detail' ? DETAIL_PAGE_DEFAULT : WORD_PAGE_DEFAULT, maxSize: PAGE_SIZE_MAX });
    const noteGroup = String(opts['note-group'] ?? 'goods');
    if (!NOTE_GROUPS[noteGroup]) throw usageError(`--note-group must be one of ${Object.keys(NOTE_GROUPS).join(' | ')} (got "${noteGroup}")`);
    const itemGroup = opts['item-group'] === undefined ? null : String(opts['item-group']);
    if (itemGroup !== null && !ITEM_GROUPS[itemGroup]) throw usageError(`--item-group must be one of ${Object.keys(ITEM_GROUPS).join(' | ')} (got "${itemGroup}")`);
    const itemSort = String(opts['item-sort'] ?? 'exposure');
    if (!ITEM_SORTS[itemSort]) throw usageError(`--item-sort must be one of ${Object.keys(ITEM_SORTS).join(' | ')} (got "${itemSort}")`);
    return {
        view, tab, sort, subcategories, category: opts.category === undefined ? null : String(opts.category), crowd: opts.crowd, intent: opts.intent,
        ownItems: Boolean(opts['own-items']), checkFilters: Boolean(opts['check-filters']), pageSize, maxPages, raw: Boolean(opts.raw),
        keywordId: opts['keyword-id'] === undefined ? null : String(opts['keyword-id']).trim(), noteGroup, ownNotes: Boolean(opts['own-notes']), itemGroup, itemSort,
    };
}

export async function run(opts, ctx) {
    const p = parseSearchOptions(opts);
    const wantOverview = p.view === 'overview' || p.view === 'all';
    const wantWords = p.view === 'words' || p.view === 'all';
    const wantDetail = p.view === 'detail';
    const needDictionary = p.view === 'filters' || p.view === 'all' || p.crowd !== undefined || p.intent !== undefined;
    const needCategories = p.view === 'filters' || p.view === 'all' || p.category !== null;
    return withPage(opts, ctx, async ({ site, t, timeoutMs }) => {
        const post = async (path, body) => (await readPlatform(t, req(site, path, { method: 'POST', body }), { timeoutMs, app: SEARCH_APP })).data;
        const result = { site: site.id, view: p.view };
        const problems = [];
        let complete = true;
        let sensitive = false;

        if (wantOverview) {
            const n = readNoteData(await post(PATHS.noteData, {}));
            problems.push(...n.problems);
            result.overview = { window: { beginDate: n.beginDate, endDate: n.endDate, days: n.days }, slogan: n.slogan, cards: n.cards, ...(n.extraFields ? { extraFields: n.extraFields } : {}) };
        }

        // the page's dictionaries, read the way the page reads them; the options are resolved against them before the list is asked for
        const dictionary = needDictionary ? readFilterDictionary(await post(PATHS.filter, {})) : null;
        const categories = needCategories ? readFirstCategories(await post(PATHS.categories, {})) : null;
        const category = p.category === null ? null : resolveCategory('category', p.category, categories);
        const children = category !== null && (p.subcategories.length > 0 || p.view === 'filters') ? readChildCategories(await post(PATHS.children, childrenBody(category.id)), category.id) : null;
        if (p.view === 'filters' || p.view === 'all') {
            result.filters = {
                crowds: dictionary.crowds, intents: dictionary.intents, tags: dictionary.tags, categories,
                ...(children ? { subcategories: { of: category, list: children } } : {}),
            };
        }
        const crowd = p.crowd === undefined ? undefined : resolveOption('crowd', p.crowd, dictionary.crowds);
        const intent = p.intent === undefined ? undefined : resolveOption('intent', p.intent, dictionary.intents);
        const subs = p.subcategories.map((s) => resolveCategory('subcategory', s, children));
        const subIds = [...new Set(subs.map((s) => s.id))];

        if (wantWords) {
            const body = (page, extra = {}) => listBody({
                tab: p.tab.key, page, size: p.pageSize, categoryId: category === null ? '' : category.id, subcategoryIds: subIds, ownItems: p.ownItems,
                crowd: crowd?.value, intent: intent?.value, sort: p.sort, ...extra,
            });
            const pages = [];
            const r = await readPages({
                name: '热词', pageSize: p.pageSize, maxPages: p.maxPages, rowKey: (row) => row.keywordId,
                readPage: async (page) => { const x = readWordList(await post(PATHS.list, body(page)), { raw: p.raw }); pages.push(x); return { list: x.rows, total: x.total }; },
            });
            noteIncomplete(ctx, '热词', r);
            const filtersChecked = checkWordRows(r.rows, { tab: p.tab, categoryId: category === null ? null : category.id, subcategoryIds: subIds, ownItems: p.ownItems, sort: p.sort, crowd, intent });
            const wordProblems = [...r.problems];
            if (p.checkFilters) {
                // the rows cannot show a crowd or an intent group; the total with and without it is the only evidence there is
                const base = readWordList(await post(PATHS.list, body(1, { crowd: undefined, intent: undefined })));
                const check = totalCheck(r.total, base.total);
                for (const e of filtersChecked.filter((x) => x.filter === 'crowd' || x.filter === 'intent')) {
                    e.totalCheck = { ...check, scope: crowd !== undefined && intent !== undefined ? 'both filters together (the rows cannot be split between them)' : e.filter };
                }
                if (r.total > base.total) wordProblems.push(`the total with the crowd / intent (${r.total}) is larger than without it (${base.total})`);
            }
            const extra = [...new Set(pages.flatMap((x) => x.extraFields))].sort();
            const withheld = [...new Set(pages.flatMap((x) => x.withheld))].sort();
            result.words = {
                tab: { key: p.tab.key, label: p.tab.label, queryGroup: p.tab.queryGroup },
                asked: {
                    category, subcategories: subs, ownItems: p.ownItems, crowd: crowd === undefined ? null : crowd, intent: intent === undefined ? null : intent,
                    sort: p.sort ? { by: p.sort.by, field: p.sort.field, label: p.sort.label, order: p.sort.order, sortOrder: ORDERS[p.sort.order] } : null,
                },
                sorted: p.sort !== null,
                totalMeans: p.sort ? 'the whole keyword pool under these filters, sorted (observed)' : 'a short list the platform picks for the shop under these filters (observed)',
                pageSize: p.pageSize, total: r.total, read: r.read, pages: r.pages, complete: r.complete && wordProblems.length === 0, stop: r.stop, problems: wordProblems,
                slogan: pages[0].slogan, filtersChecked, summary: summarizeRows(r.rows),
                ...(extra.length ? { extraFields: extra } : {}), ...(withheld.length ? { withheld } : {}),
                rows: r.rows,
            };
            if (extra.length) problems.push(`the list rows carry fields this tool does not know: ${extra.join(', ')} (returned only under --raw)`);
            if (!r.complete || wordProblems.length) complete = false;
            if (p.raw && r.rows.length) {
                sensitive = true;
                rawWarning(ctx, 'the word rows as the platform sends them, with other users\' notes (titles, authors, covers, access tokens)');
            }
        }

        if (wantDetail) {
            const id = p.keywordId;
            const notePages = [];
            const noteResult = await readPages({
                name: '笔记灵感', pageSize: p.pageSize, maxPages: p.maxPages, rowKey: (n) => n.id,
                readPage: async (page) => {
                    const x = readNoteList(await post(PATHS.notes, noteListBody({ keywordId: id, group: p.noteGroup, onlyOwn: p.ownNotes, page, size: p.pageSize })), { raw: p.raw });
                    notePages.push(x);
                    return { list: x.rows, total: x.total };
                },
            });
            noteIncomplete(ctx, '笔记灵感', noteResult);
            const noteCheck = checkNoteRows(noteResult.rows, p.noteGroup);
            const noteFilters = [noteCheck.entry];
            if (p.ownNotes) {
                noteFilters.push(...unverifiedFilters([{ filter: 'own-notes', asked: true }], noteResult.rows.length,
                    'a row carries its author\'s id but the shop\'s own user id is not looked up by this tool: nothing to hold the rows to'));
            }
            const types = {};
            for (const x of notePages) for (const [k, v] of Object.entries(x.types)) types[k] = Object.hasOwn(types, k) ? types[k] + v : v;
            const noteProblems = [...noteResult.problems, ...noteCheck.problems];

            const readItems = async (group) => {
                const pagesOf = [];
                const r = await readPages({
                    name: '热门商品', pageSize: p.pageSize, maxPages: p.maxPages,
                    readPage: async (page) => {
                        const x = readItemList(await post(PATHS.items, itemListBody({ keywordId: id, group, sort: p.itemSort, page, size: p.pageSize })));
                        pagesOf.push(x);
                        return { list: x.rows, total: x.total };
                    },
                });
                noteIncomplete(ctx, '热门商品', r);
                return {
                    group: { key: group, label: ITEM_GROUPS[group].label, code: ITEM_GROUPS[group].code },
                    sort: { key: p.itemSort, label: ITEM_SORTS[p.itemSort].label, field: ITEM_SORTS[p.itemSort].field },
                    total: r.total, read: r.read, pages: r.pages, complete: r.complete, stop: r.stop, problems: r.problems,
                    fields: [...new Set(pagesOf.flatMap((x) => x.fields))].sort(), rowStructureSeen: r.read > 0, rows: r.rows,
                };
            };
            let items = await readItems(p.itemGroup === null ? 'own' : p.itemGroup);
            let fellBack = false;
            if (p.itemGroup === null && items.total === 0) {
                // the page opens on 店内商品 and, when the shop has none for the word, shows 同行商品 instead
                items = await readItems('peer');
                fellBack = true;
            }
            const { rows: itemRows, ...itemRest } = items;
            result.detail = {
                keywordId: id,
                notes: {
                    group: { key: p.noteGroup, label: NOTE_GROUPS[p.noteGroup].label, code: NOTE_GROUPS[p.noteGroup].code }, onlyOwn: p.ownNotes,
                    total: noteResult.total, read: noteResult.read, pages: noteResult.pages, complete: noteResult.complete && noteProblems.length === 0, stop: noteResult.stop,
                    problems: noteProblems, types, withGoodsSeller: notePages.reduce((a, x) => a + x.withGoodsSeller, 0), fields: [...new Set(notePages.flatMap((x) => x.fields))].sort(),
                    filtersChecked: noteFilters, ...(p.raw ? { rows: noteResult.rows } : { withheld: [...new Set(notePages.flatMap((x) => x.withheld))].sort() }),
                },
                items: {
                    ...itemRest, fellBackToPeers: fellBack,
                    note: 'no row of this list has been seen on the checked account (it answered an empty list for every word asked): rows are counted and their fields named, not interpreted; '
                        + 'the page code reads id, name, image, impUserNum7d, minPrice, maxPrice, goodsNoteNum, targetSkuId and targetSkuName of each',
                    ...(p.raw ? { rows: itemRows } : {}),
                },
                note: 'an id the platform does not know answers an empty list, which cannot be told from a word without notes or items',
            };
            if (!noteResult.complete || noteProblems.length || !items.complete || items.problems.length) complete = false;
            if (p.raw && (noteResult.rows.length || itemRows.length)) {
                sensitive = true;
                rawWarning(ctx, 'the notes and items as the platform sends them (other users\' titles, authors, covers, access tokens)');
            }
        }

        result.problems = problems;
        result.complete = complete && problems.length === 0;
        result.units = UNITS;
        if (wantWords || wantDetail) result.notes = NOTES;
        return { result, sensitive };
    });
}
