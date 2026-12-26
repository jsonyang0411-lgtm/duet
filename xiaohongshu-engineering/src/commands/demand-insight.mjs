// `demand-insight`: 内容 / 买点洞察 (/app-seller/product-demand-insight; frontend sellerark, src/ark/demand-insight.mjs). Read only: the gray check the page opens with, the category tree
// (a level at a time, or a search by name), the demands of a leaf category, one demand's detail and the reference notes of the demand. Nothing is created, generated or published; the
// 智能创作笔记 flow, the page's tracking events and anything that touches a product are not part of it. Third-party notes are counted, not shown, without --raw.

import { XhsError, usageError } from '../errors.mjs';
import { filterEntry, settle, unverifiedRow } from '../filter-report.mjs';
import {
    DEFAULT_ORDER, DEMAND_APP, DETAIL_FIELDS, GRAY_SCENARIO, ITEM_PAGE_DEFAULT, ITEM_PAGE_MAX, MAX_CATEGORY_DEPTH, NOTE_PAGE_DEFAULT, NOTE_PAGE_MAX, ORDERS, PATHS, categoryId, categoryPath,
    demandId, demandsQuery, detailQuery, grayQuery, itemsBody, noteOrder, notesQuery, readCategoryChildren, readCategorySearch, readDemandDetail, readDemandList, readGray, readItems, readNotes,
    searchBody, treeBody,
} from '../ark/demand-insight.mjs';
import { readPlatform } from '../platform.mjs';
import { PAGE_HELP, PAGE_OPTIONS, PAGING_HELP, PAGING_OPTIONS, noteIncomplete, pagingOptions, rawWarning, readPages, req, withPage } from './named.mjs';

const VIEWS = ['categories', 'demands', 'detail', 'notes', 'items', 'all'];
export const options = {
    ...PAGE_OPTIONS, ...PAGING_OPTIONS, view: { type: 'string' }, parent: { type: 'string' }, search: { type: 'string' }, leaf: { type: 'string' }, 'category-path': { type: 'string' },
    demand: { type: 'string' }, order: { type: 'string' }, raw: { type: 'boolean' },
};

export const help = `xhs demand-insight — 内容 / 买点洞察 (read only)

  --view <v>             categories (default without --leaf / --category-path) | demands | detail | notes | items | all (default with one)
  --parent <id>          categories: the categories directly under this one (default: the first-level categories of the shop's on-shelf items)
  --search <text>        categories: leaf categories by name, each with its path from the first level
  --leaf <id>            the leaf category whose demands are read. An id the platform does not know, a non-leaf and a leaf with no demands are answered the same way
                         (an empty list), so an empty answer for --leaf proves nothing about the id; a non-empty one is checked row by row
  --category-path <ids>  the ids from a first-level category down to a leaf, comma-separated (the page's ?categoryIds=): each id is looked up in the tree, one request per
                         level, and the last must be a leaf — the one way the id is verified against the tree
  --demand <id>          a demand id of that leaf's list (default: the first listed, as the page selects it); detail, notes, all
  --order <o>            notes: ${Object.keys(ORDERS).join(' | ')}   (${Object.entries(ORDERS).map(([k, v]) => `${k} = ${v}`).join(', ')}; default ${DEFAULT_ORDER}; any other name is
                         answered with an empty list by the platform, so it is refused before sending)
  --raw                  the notes / items as the platform sends them — title, text, image link, author and xsec_token of third-party notes — marks the result sensitive
  paging of the notes (--view notes, all) and of the items (--view items):
${PAGING_HELP.replace('(default 20)', `(default ${NOTE_PAGE_DEFAULT} as the page; notes at most ${NOTE_PAGE_MAX}, items at most ${ITEM_PAGE_MAX})`)}${PAGE_HELP}
The page opens with the gray check (check_seller_is_in_gray, scenario ${GRAY_SCENARIO}) and shows nothing else when the shop is not in it: so does this command. The demand list is the
whole list the page shows (it has no paging and no total); each demand carries the platform's text for how many people have it ("1234万" = 12,340,000, as exact as the shown digits).
The note order is applied by the platform (each order is its own candidate set) but is not visible on a row, so it is reported as unchecked. Notes are other people's: only their id,
platform tag and counts are returned. Nothing is created, generated, published or tracked.
`;

/** Everything the caller typed, checked before a request is made. */
export function parsePlan(opts) {
    const wantsLeaf = opts.leaf !== undefined || opts['category-path'] !== undefined;
    if (opts.leaf !== undefined && opts['category-path'] !== undefined) throw usageError('give --leaf or --category-path, not both');
    const view = String(opts.view ?? (wantsLeaf ? 'all' : 'categories'));
    if (!VIEWS.includes(view)) throw usageError(`--view must be one of ${VIEWS.join(' | ')} (got "${view}")`);
    const plan = { view, raw: Boolean(opts.raw) };
    if (view === 'categories') {
        if (wantsLeaf) throw usageError('--leaf and --category-path pick a leaf category for the demand views: use --view demands, detail, notes, items or all');
        if (opts.parent !== undefined && opts.search !== undefined) throw usageError('give --parent or --search, not both');
        if (opts.parent !== undefined) plan.parent = categoryId(opts.parent, '--parent');
        if (opts.search !== undefined) {
            const s = String(opts.search).trim();
            if (!s) throw usageError('--search needs a text');
            plan.search = s;
        }
        for (const f of ['demand', 'order']) if (opts[f] !== undefined) throw usageError(`--${f} belongs to a demand view: use --view detail, notes or all`);
        for (const f of ['page-size', 'pages', 'all', 'max-pages']) if (opts[f] !== undefined) throw usageError(`--${f} pages notes or items: use --view notes, items or all`);
        if (opts.raw) throw usageError('--raw is for notes and items: use --view notes, items or all');
        return plan;
    }
    if (!wantsLeaf) throw usageError(`--view ${view} needs a leaf category: --leaf <id> or --category-path <ids> (find one with --view categories, or --search)`);
    for (const f of ['parent', 'search']) if (opts[f] !== undefined) throw usageError(`--${f} browses the category tree: use --view categories`);
    if (opts.leaf !== undefined) plan.leaf = categoryId(opts.leaf, '--leaf');
    else plan.path = categoryPath(opts['category-path']);
    const usesDemand = ['detail', 'notes', 'all'].includes(view);
    if (opts.demand !== undefined) {
        if (!usesDemand) throw usageError(`--demand picks a demand for detail, notes or all, not for --view ${view}`);
        plan.demand = demandId(opts.demand);
    }
    if (opts.order !== undefined && !['notes', 'all'].includes(view)) throw usageError('--order sorts the notes: use --view notes or all');
    plan.order = noteOrder(opts.order);
    const pages = ['notes', 'all', 'items'].includes(view);
    if (!pages) for (const f of ['page-size', 'pages', 'all', 'max-pages']) if (opts[f] !== undefined) throw usageError(`--${f} pages notes or items: use --view notes, items or all`);
    if (opts.raw && !pages) throw usageError('--raw is for notes and items: use --view notes, items or all');
    if (pages) Object.assign(plan, pagingOptions(opts, view === 'items' ? { defaultSize: ITEM_PAGE_DEFAULT, maxSize: ITEM_PAGE_MAX } : { defaultSize: NOTE_PAGE_DEFAULT, maxSize: NOTE_PAGE_MAX }));
    return plan;
}

const chainRows = (chain) => chain.map((c) => ({ id: c.id, name: c.name, level: c.level, isLeaf: c.isLeaf }));

export async function run(opts, ctx) {
    const plan = parsePlan(opts);
    return withPage(opts, ctx, async ({ site, t, timeoutMs }) => {
        const send = async (path, spec) => (await readPlatform(t, req(site, path, spec), { timeoutMs, app: DEMAND_APP })).data;
        const get = (path, query) => send(path, { query });
        const post = (path, body) => send(path, { method: 'POST', body });
        const problems = [];
        const remarks = [];
        const result = { site: site.id, view: plan.view };

        // the page asks the gray list first and shows nothing else when the shop is not on it
        const gray = readGray(await get(PATHS.gray, grayQuery()));
        result.gray = { scenario: GRAY_SCENARIO, inGray: gray.inGray };
        if (!gray.inGray) {
            result.available = false;
            result.problems = ['the shop is not in the gray list for 买点洞察 (the page then shows "您暂无该功能的使用权限" and nothing else): no other request was sent'];
            result.complete = false;
            return { result, sensitive: false };
        }

        if (plan.view === 'categories') {
            if (plan.search !== undefined) {
                const r = readCategorySearch(await post(PATHS.search, searchBody(plan.search)), { search: plan.search });
                const entry = filterEntry('search', plan.search, 'the row\'s category path contains the text (the platform\'s own matching rules are not stated: a name it matches some other way is listed as unchecked)', 'exact');
                for (const m of r.matches) {
                    if (m.containsSearch) entry.rows_checked += 1;
                    else unverifiedRow(entry, 'no_row_check', 'the path does not contain the text as written: the platform matched it some other way, which this tool cannot see');
                }
                settle(entry, r.matches.length);
                if (r.orphanPaths.length) problems.push(`the answer's paths name ${r.orphanPaths.length} categor${r.orphanPaths.length === 1 ? 'y' : 'ies'} that are not among its matches`);
                result.categories = {
                    search: plan.search, count: r.matches.length, matches: r.matches.map((m) => ({ id: m.id, name: m.name, level: m.level, isLeaf: m.isLeaf, path: m.path, chain: chainRows(m.chain) })),
                    filtersChecked: [entry],
                };
                remarks.push('the search answers leaf categories (the ones demands are asked of), each with its path; the answer has no total, so it is not known whether the platform caps the list');
            } else {
                const parentId = plan.parent === undefined ? '' : plan.parent;
                const r = readCategoryChildren(await post(PATHS.tree, treeBody(parentId)), { parentId });
                result.categories = {
                    parentId: parentId === '' ? null : parentId, count: r.children.length, children: r.children,
                    ...(parentId !== '' && r.children.length === 0 ? { note: 'no children: a leaf answers an empty list (an id the platform does not know would have been answered with no data at all)' } : {}),
                };
                remarks.push('the first level is the shop\'s own: the page says only the first-level categories of its on-shelf items are shown, with all the categories beneath them');
            }
            result.problems = problems;
            result.complete = problems.length === 0;
            result.notes = remarks;
            return { result, sensitive: false };
        }

        // a leaf: through the tree when a path was given (the only way it is verified), else as typed
        let leafId = plan.leaf;
        let leaf = { id: leafId, via: 'option', verified: 'unverified' };
        if (plan.path) {
            const chain = [];
            let parentId = '';
            let parentLevel = null;
            for (const id of plan.path) {
                const r = readCategoryChildren(await post(PATHS.tree, treeBody(parentId)), { parentId, parentLevel });
                const hit = r.children.find((c) => c.id === id);
                if (!hit) {
                    throw new XhsError('NOT_FOUND', `category ${id} is not among the ${r.children.length} categories under ${parentId || 'the root'}${r.children.length === 0 ? ' (a leaf: nothing is under it)' : ''}; nothing else was asked`,
                        { hint: 'List the level with "xhs demand-insight --view categories --parent <id>" (no --parent lists the first level).' });
                }
                chain.push(hit);
                parentId = hit.id;
                parentLevel = hit.level;
            }
            const last = chain[chain.length - 1];
            if (!last.isLeaf) {
                throw usageError(`category ${last.id} (${last.name}) is not a leaf; demands are asked of leaf categories — list what is under it with --view categories --parent ${last.id}`);
            }
            leafId = last.id;
            leaf = { id: leafId, name: last.name, via: 'category-path', verified: 'tree', path: chainRows(chain) };
        }
        result.leaf = leaf;

        const wantsList = plan.view !== 'items';
        let list = null;
        let selected = null;
        if (wantsList) {
            list = readDemandList(await get(PATHS.demands, demandsQuery(leafId)), { leafId });
            const entry = filterEntry('leaf', leafId, 'every row\'s leaf_category_id is the asked id (an unknown id is answered with an empty list, which cannot be told from a leaf without demands)', 'exact');
            entry.rows_checked = list.rows.length;
            settle(entry, list.rows.length);
            if (leaf.verified === 'unverified' && list.rows.length > 0) {
                leaf = { ...leaf, name: list.leaf.name, verified: 'rows-echo' };
                result.leaf = leaf;
            } else if (list.rows.length === 0 && leaf.verified === 'unverified') {
                remarks.push('the demand list is empty: that is how the platform answers a leaf without demands, a non-leaf and an id it does not know alike — use --category-path to verify the id against the tree');
            }
            result.demands = {
                total: list.rows.length, buyableItemCount: list.buyableItemCount, rows: list.rows, complete: true,
                completeness: 'the page asks once and shows exactly this list: the answer has no paging and no total (every list read so far had 10 demands, so a cap of 10 on the platform\'s side is possible; the page shows no more either)',
                filtersChecked: [entry],
            };
            if (plan.view !== 'demands') {
                if (plan.demand !== undefined) {
                    selected = list.rows.find((r) => r.demandId === plan.demand);
                    if (selected === undefined) {
                        throw new XhsError('NOT_FOUND', `demand ${plan.demand} is not one of the ${list.rows.length} demand(s) listed for category ${leafId}; nothing else was asked`,
                            { hint: 'The page offers only the listed demands. The platform answers a demand that is not the leaf\'s with code -802 on the notes and an unknown demand id with code 999 on the detail.' });
                    }
                    result.selected = { demandId: selected.demandId, title: selected.title, by: 'option' };
                } else if (list.rows.length > 0) {
                    selected = list.rows[0];
                    result.selected = { demandId: selected.demandId, title: selected.title, by: 'first listed (the page selects the first demand when the list loads)' };
                } else {
                    result.selected = null;
                    remarks.push('no demand is listed for this category: there is no detail and no note list to read');
                }
            }
        }

        if (selected && ['detail', 'all'].includes(plan.view)) {
            const d = readDemandDetail(await get(PATHS.detail, detailQuery(selected.demandId)), { demand: selected.demandId });
            problems.push(...d.problems);
            result.detail = {
                ...d.detail, ...(d.absent.length ? { absent: d.absent } : {}), ...(d.extraFields.length ? { extraFields: d.extraFields } : {}),
                fields: DETAIL_FIELDS,
            };
            if (d.extraFields.length) problems.push(`demand_detail carries fields this tool does not know: ${d.extraFields.join(', ')}`);
        }

        let incomplete = false;
        if (selected && ['notes', 'all'].includes(plan.view)) {
            const withheld = new Set();
            const noMore = [];
            const r = await readPages({
                name: '关联笔记', pageSize: plan.pageSize, maxPages: plan.maxPages, rowKey: (row) => row.noteId,
                readPage: async (page) => {
                    const x = readNotes(await get(PATHS.notes, notesQuery({ leafId, demand: selected.demandId, order: plan.order, page, size: plan.pageSize })), { raw: plan.raw });
                    x.withheld.forEach((f) => withheld.add(f));
                    if (x.noMoreNotes === true) noMore.push(page);
                    return { list: x.rows, total: x.total };
                },
            });
            noteIncomplete(ctx, '关联笔记', r);
            incomplete = !r.complete;
            problems.push(...r.problems);
            const order = filterEntry('order', plan.order, `the platform sorts the ${ORDERS[plan.order]} candidates by exposure / click / gmv / interaction; a row carries none of those figures (and its like / comment / collect counts are not in any order of theirs)`, 'partial');
            for (let i = 0; i < r.rows.length; i += 1) unverifiedRow(order, 'no_row_check', 'the row carries no exposure, click, gmv or interaction figure to hold the order to');
            settle(order, r.rows.length);
            const demandEntry = filterEntry('demand', String(selected.demandId), 'the demand is one of the leaf\'s listed demands (held to the list before sending; the platform refuses any other pair with code -802)', 'partial');
            for (let i = 0; i < r.rows.length; i += 1) unverifiedRow(demandEntry, 'no_row_check', 'a note row carries no demand id');
            settle(demandEntry, r.rows.length);
            result.referenceNotes = {
                order: plan.order, orderLabel: ORDERS[plan.order], total: r.total, read: r.read, pages: r.pages, complete: r.complete, stop: r.stop, rows: r.rows,
                ...(withheld.size ? { withheld: [...withheld].sort() } : {}), ...(noMore.length ? { noMoreNotesOnPages: noMore } : {}),
                filtersChecked: [demandEntry, order],
            };
            if (plan.raw && r.rows.length) rawWarning(ctx, 'other people\'s notes as the platform sends them: title, text, image link, author and xsec_token');
        }

        let itemsRows = 0;
        if (plan.view === 'items') {
            const pages = [];
            const r = await readPages({
                name: '本店在架商品', pageSize: plan.pageSize, maxPages: plan.maxPages, rowKey: (row) => row.itemId,
                readPage: async (page) => {
                    const x = readItems(await post(PATHS.items, itemsBody({ leafId, page, size: plan.pageSize })), { raw: plan.raw });
                    pages.push(x);
                    return { list: x.rows, total: x.total };
                },
            });
            noteIncomplete(ctx, '本店在架商品', r);
            incomplete = !r.complete;
            itemsRows = r.rows.length;
            problems.push(...r.problems, ...pages.flatMap((p) => p.problems));
            const counts = [...new Set(pages.map((p) => p.buyableItemCount))];
            const leafEntry = filterEntry('leaf', leafId, 'the row carries no category: the answer is held to nothing beyond the platform\'s own total', 'partial');
            for (let i = 0; i < r.rows.length; i += 1) unverifiedRow(leafEntry, 'no_row_check', 'an item row of this list carries no category id');
            settle(leafEntry, r.rows.length);
            result.items = {
                total: r.total, buyableItemCount: counts.length === 1 ? counts[0] : null, read: r.read, pages: r.pages, complete: r.complete, stop: r.stop, rows: r.rows,
                ...(pages[0]?.withheld.length ? { withheld: pages[0].withheld } : {}), filtersChecked: [leafEntry],
            };
            if (plan.raw && r.rows.length) rawWarning(ctx, 'the shop\'s items as the platform sends them (with the image link)');
        }

        result.problems = problems;
        result.complete = problems.length === 0 && !incomplete;
        const units = {};
        if (list && list.buyableItemCount > 0) remarks.push(`the shop has ${list.buyableItemCount} on-shelf item(s) in this category: --view items lists them (the page's 「本店有 N 个在架商品」 drawer)`);
        if (list) units.crowdScale = 'people (人): the platform\'s text, "N万" is N × 10,000, as exact as the shown digits; the page prints it as "N人有需求" (single source: not reconciled with another figure)';
        if (list || plan.view === 'items') units.buyableItemCount = 'items: the shop\'s on-shelf (buyable) items in the category — equal to the items view\'s total on every read, and consistent with the shop\'s item list (on the checked account the categories\' counts added up to its 在售 total)';
        if (result.referenceNotes) units.noteCounts = 'likes, comments and collects of each note, as counts; the inspiration is the platform\'s tag for the note under this demand (the same note carried different tags under different orders)';
        if (result.items) units.items = 'minPrice / maxPrice in 分 (the page prints value / 100 as ¥; equal to the item list\'s min_price / max_price, 2 of 2), stock in 件 (equal to the item list\'s total_stock, 2 of 2), monthSales as the page labels it (月销; its window is not stated)';
        result.units = units;
        result.notes = [
            ...remarks,
            ...(list ? [
                'isRiskWord marks a word the platform flags as a risk word (the page shows such a selling point with its risk_description as a tooltip); crowdId is -1 on every demand read and is not used by the page; the page shows one figure per demand, the number of people (no heat or growth figure exists in the answer)',
                'the demand list is "本周的热门需求,每周刷新" by the page\'s own tooltip: it is refreshed weekly; no request carries or answers a statistics date',
                'no figure of this page is a platform benchmark or a recommendation of this tool: the demands, crowds and selling points are the platform\'s own text',
            ] : []),
        ];
        const returned = (result.referenceNotes ? result.referenceNotes.rows.length : 0) + itemsRows;
        return { result, sensitive: plan.raw && returned > 0 };
    });
}
