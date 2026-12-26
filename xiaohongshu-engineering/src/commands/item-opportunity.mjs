// `item-opportunity`: 商品 / 商品机会 (/app-item/opportunity/center and its 我的商机 sub-page; frontend itemark, XYS; src/ark/item-opportunity.mjs). Read only: the overview (the page's
// gray flags, the 我的商机 / 经营效果 figures, the 榜单竞赛 banner), the 热门趋势 and 热门款 lists, the legacy 商机列表, 我的报名 and the category options. Nothing is registered, favourited,
// related to an item or claimed; the other shops' notes, items and pictures that the rows carry are not returned without --raw.

import { XhsError, usageError } from '../errors.mjs';
import { filterEntry, settle, unverifiedFilters, unverifiedRow } from '../filter-report.mjs';
import {
    DOUBLE_FLOW_TAG, IMPROVE_TASKS, INCENTIVE_STATES, ITEM_MAX_DEPTH, ITEM_SORTS, LIST_PAGE_DEFAULT, LIST_PAGE_SIZES, LIST_SORTS, LIST_SOURCES, LIST_TYPES, OPPORTUNITY_APP, PATHS,
    REGISTERED_PAGE_DEFAULT, REGISTERED_STATUSES, TREND_PAGE_DEFAULT, TREND_PAGE_SIZES, TREND_RANKS, descendingOrder, hotItemsBody, impliedOnlineItems, listBody, pickCategory, productCategoryBody,
    readActivityConfig, readHitGray, readHotItems, readList, readNewGray, readOpportunityCategories, readOverview, readProductCategories, readRegistered, readRelativeItem, readTrends,
    registeredBody, trendsBody,
} from '../ark/item-opportunity.mjs';
import { readPlatform } from '../platform.mjs';
import { PAGE_HELP, PAGE_OPTIONS, PAGING_HELP, PAGING_OPTIONS, noteIncomplete, pagingOptions, rawWarning, readPages, req, withPage } from './named.mjs';

const VIEWS = ['overview', 'trends', 'hot-items', 'list', 'registered', 'categories', 'all'];
const ON_OFF = ['on', 'off'];

export const options = {
    ...PAGE_OPTIONS, ...PAGING_OPTIONS, view: { type: 'string' }, rank: { type: 'string' }, recommend: { type: 'string' }, sort: { type: 'string' }, category: { type: 'string' }, tree: { type: 'string' },
    keyword: { type: 'string' }, 'only-related': { type: 'boolean' }, source: { type: 'string' }, type: { type: 'string' }, 'double-flow': { type: 'boolean' }, 'only-can-relate': { type: 'boolean' },
    status: { type: 'string' }, item: { type: 'string' }, opportunity: { type: 'string' }, 'incentive-state': { type: 'string' }, 'to-improve-task': { type: 'string' }, 'expire-soon': { type: 'boolean' },
    raw: { type: 'boolean' },
};

export const help = `xhs item-opportunity — 商品 / 商品机会 (read only)

  --view <v>             overview (default) | trends | hot-items | list | registered | categories | all (every view with its defaults; no filter options)
  overview               the page's gray flags and which version / ranks it shows, the 我的商机 / 经营效果 figures with the page's definitions, the 店铺有同款 check, the 榜单竞赛 banner
  trends (热门趋势)      --rank ${Object.keys(TREND_RANKS).join(' | ')}  (default hot-score; the page shows an account only the ranks "overview" lists, the platform answers the others too)
                         --recommend on | off  (为你推荐 = the shop's own; default on, and off when --category is given: the page never sends both. Off without a category is the shop's 主营类目)
                         --category <id[,id]>  a path of the 机会类目 (two levels; for --rank hot-search a path of the product category tree, up to ${ITEM_MAX_DEPTH}) — read against the platform's options first
                         --keyword <text>  --only-related (只看店铺有同款)
  hot-items (热门款)     --sort ${Object.keys(ITEM_SORTS).join(' | ')}  (default recommend)  --category <id,id,…> (product category path, up to ${ITEM_MAX_DEPTH}; an unfinished path answers an empty list)  --keyword  --only-related
  list (商机列表, the old page version's)
                         --type ${Object.keys(LIST_TYPES).join(' | ')}  (机会类目 | 潜力商品 | 热门款式; default category)  --source ${Object.keys(LIST_SOURCES).join(' | ')}  (为你推荐 | the market, sorted | 我的收藏; default recommend)
                         --sort ${Object.keys(LIST_SORTS).join(' | ')}  (not with --source recommend; growth-rate for --type category only)  --category <id,id,…>  --keyword  --double-flow  --only-can-relate
  registered (我的报名)   --status ${Object.keys(REGISTERED_STATUSES).join(' | ')}  --item <text>  --opportunity <id>  --category <id,id,…>  --incentive-state ${Object.keys(INCENTIVE_STATES).join(' | ')} (improved)
                         --to-improve-task ${Object.keys(IMPROVE_TASKS).join(' | ')} (to-improve)  --expire-soon (to-improve)  — no row of it has been seen; rows only with --raw
  categories             --tree opportunity (default; the 机会类目 level 1 with the level 2 it lists) | product (the product category tree)  --category <parent path> (its children)
  --raw                  the rows as the platform sends them — other shops' notes, items, titles, brands and pictures — marks the result sensitive
${PAGING_HELP.replace('(default 20)', '(default 10 for trends / hot-items / registered, 15 for list; only the sizes the page offers)')}${PAGE_HELP}
Ratios are 1 = 100% (the page prints ×100 and a %); demandHot is the people asking in the last 7 days (the page's tooltips), shown by the page as "1k" / "Nw+" buckets. Filters are
held to the rows where a row has the field (keyword, 只看店铺有同款, tags, a listed opportunity's category, the order of a market-wide rank); the shop's 为你推荐 and the category of a
trend have no row field and say so. The platform ignores an unknown sort value and answers an unknown or too shallow category with an empty list, so those are checked before sending.
`;

const splitIds = (name, v) => {
    const ids = String(v).split(',').map((s) => s.trim()).filter(Boolean);
    if (!ids.length) throw usageError(`--${name} needs at least one category id`);
    if (new Set(ids).size !== ids.length) throw usageError(`--${name} repeats an id`);
    return ids;
};
const oneOf = (name, v, allowed) => {
    if (!allowed.includes(v)) throw usageError(`--${name} must be one of ${allowed.join(' | ')} (got "${v}")`);
    return v;
};

/** Which options belong to which views. An option given to a view it does not belong to is refused before anything is sent. */
const APPLIES = Object.freeze({
    rank: ['trends'], recommend: ['trends'], sort: ['hot-items', 'list'], category: ['trends', 'hot-items', 'list', 'registered', 'categories'], tree: ['categories'], keyword: ['trends', 'hot-items', 'list'],
    'only-related': ['trends', 'hot-items'], source: ['list'], type: ['list'], 'double-flow': ['list'], 'only-can-relate': ['list'],
    status: ['registered'], item: ['registered'], opportunity: ['registered'], 'incentive-state': ['registered'], 'to-improve-task': ['registered'], 'expire-soon': ['registered'],
});
const PAGED = ['trends', 'hot-items', 'list', 'registered', 'all'];
const ALL_VIEWS = ['overview', 'trends', 'hot-items', 'list', 'registered', 'categories'];

/** The options as a plan: which views to run, each with its request parameters. Pure; usage errors are raised here, before a transport exists. */
export function parseOptions(opts) {
    const view = String(opts.view ?? 'overview');
    if (!VIEWS.includes(view)) throw usageError(`--view must be one of ${VIEWS.join(' | ')} (got "${view}")`);
    for (const [name, views] of Object.entries(APPLIES)) {
        if (opts[name] === undefined || opts[name] === false) continue;
        if (view === 'all') throw usageError(`--${name} is a filter: --view all runs every view with its defaults, give a view (${views.join(' | ')})`);
        if (!views.includes(view)) throw usageError(`--${name} is for ${views.map((v) => `--view ${v}`).join(' or ')}, not --view ${view}`);
    }
    const paging = opts.pages !== undefined || opts.all || opts['page-size'] !== undefined || opts['max-pages'] !== undefined;
    if (paging && !PAGED.includes(view)) throw usageError(`${view} is not a paged view: --page-size, --pages, --all and --max-pages are for ${PAGED.join(' | ')}`);
    if (view === 'all' && opts['page-size'] !== undefined) throw usageError('--page-size is per view (the page offers different sizes for each list): give a view');
    const plan = { view, raw: Boolean(opts.raw), views: view === 'all' ? ALL_VIEWS : [view] };
    const keyword = opts.keyword !== undefined ? String(opts.keyword).trim() : undefined;
    if (opts.keyword !== undefined && !keyword) throw usageError('--keyword needs a text');
    const sizeFor = (allowed, fallback, what) => {
        const { pageSize, maxPages } = pagingOptions(opts, { defaultSize: fallback, maxSize: Math.max(...allowed) });
        if (!allowed.includes(pageSize)) throw usageError(`--page-size ${pageSize} is not a size the ${what} page offers (${allowed.join(', ')})`);
        return { pageSize, maxPages };
    };
    const catIds = opts.category !== undefined ? splitIds('category', opts.category) : [];

    if (plan.views.includes('trends')) {
        const t = view === 'trends';
        const rank = oneOf('rank', String(t ? (opts.rank ?? 'hot-score') : 'hot-score'), Object.keys(TREND_RANKS));
        const asked = t && opts.recommend !== undefined ? oneOf('recommend', String(opts.recommend), ON_OFF) : null;
        if (asked === 'on' && catIds.length) throw usageError('--recommend on and --category are never sent together by the page (a category switches 为你推荐 off): give one');
        const spec = TREND_RANKS[rank];
        if (t && catIds.length > spec.maxDepth) throw usageError(`--category has at most ${spec.maxDepth} level(s) for --rank ${rank}`);
        plan.trends = {
            rank, recommend: asked === null ? !(t && catIds.length) : asked === 'on', relatedOnly: Boolean(t && opts['only-related']), keyword: t ? keyword : undefined,
            categoryIds: t ? catIds : [], ...sizeFor(TREND_PAGE_SIZES, TREND_PAGE_DEFAULT, 'trend'),
        };
    }
    if (plan.views.includes('hot-items')) {
        const h = view === 'hot-items';
        const sort = oneOf('sort', String(h ? (opts.sort ?? 'recommend') : 'recommend'), Object.keys(ITEM_SORTS));
        if (h && catIds.length > ITEM_MAX_DEPTH) throw usageError(`--category has at most ${ITEM_MAX_DEPTH} levels`);
        plan.hotItems = { sort, relatedOnly: Boolean(h && opts['only-related']), keyword: h ? keyword : undefined, categoryIds: h ? catIds : [], ...sizeFor(TREND_PAGE_SIZES, TREND_PAGE_DEFAULT, 'hot-item') };
    }
    if (plan.views.includes('list')) {
        const l = view === 'list';
        const type = oneOf('type', String(l ? (opts.type ?? 'category') : 'category'), Object.keys(LIST_TYPES));
        const source = oneOf('source', String(l ? (opts.source ?? 'recommend') : 'recommend'), Object.keys(LIST_SOURCES));
        if (l && opts.sort !== undefined && source === 'recommend') throw usageError('--sort is not for --source recommend: the page sends 为你推荐 with its two fixed fields');
        const sort = oneOf('sort', String(l ? (opts.sort ?? 'hot-score') : 'hot-score'), Object.keys(LIST_SORTS));
        plan.list = {
            type, source, sort, keyword: l ? keyword : undefined, categoryIds: l ? catIds : [], doubleFlow: Boolean(l && opts['double-flow']), onlyCanRelate: Boolean(l && opts['only-can-relate']),
            ...sizeFor(LIST_PAGE_SIZES, LIST_PAGE_DEFAULT, 'list'),
        };
        // the page's own conditions are refused here, before the platform is asked
        listBody({ type, source, sort, doubleFlow: plan.list.doubleFlow, onlyCanRelate: plan.list.onlyCanRelate, size: plan.list.pageSize });
    }
    if (plan.views.includes('registered')) {
        const r = view === 'registered';
        const status = oneOf('status', String(r ? (opts.status ?? 'all') : 'all'), Object.keys(REGISTERED_STATUSES));
        const incentive = r && opts['incentive-state'] !== undefined ? oneOf('incentive-state', String(opts['incentive-state']), Object.keys(INCENTIVE_STATES)) : undefined;
        const toImprove = r && opts['to-improve-task'] !== undefined ? oneOf('to-improve-task', String(opts['to-improve-task']), Object.keys(IMPROVE_TASKS)) : undefined;
        const text = (v) => (r && v !== undefined ? String(v).trim() || undefined : undefined);
        plan.registered = {
            status, item: text(opts.item), opportunity: text(opts.opportunity), categoryIds: r ? catIds : [], incentive, toImprove, expireSoon: Boolean(r && opts['expire-soon']),
            ...sizeFor([REGISTERED_PAGE_DEFAULT], REGISTERED_PAGE_DEFAULT, '我的报名'),
        };
        registeredBody({ status, incentive, toImprove, expireSoon: plan.registered.expireSoon });
    }
    if (plan.views.includes('categories')) {
        const c = view === 'categories';
        const tree = oneOf('tree', String(c ? (opts.tree ?? 'opportunity') : 'opportunity'), ['opportunity', 'product']);
        if (c && tree === 'opportunity' && catIds.length > 1) throw usageError('--tree opportunity lists the level 1 and the level 2 of one of them: --category takes one id (use --tree product for deeper levels)');
        plan.categories = { tree, categoryIds: c ? catIds : [] };
    }
    return plan;
}

// ── category paths ──

/**
 * A category path read against the platform's own options, one level at a time (the page's cascader does the same): level 1 of the 机会类目 comes from itemopportunity/category, every other
 * level — and the whole product tree — from cascader_find_category. An id that is not among the options is NOT_FOUND and nothing else is asked. Returns [{id, name, level, isLeaf}].
 */
async function walkCategory({ call, tree, ids }) {
    const path = [];
    let parent = null;
    for (let i = 0; i < ids.length; i += 1) {
        const level = i + 1;
        let options;
        if (level === 1 && tree === 'opportunity') {
            options = readOpportunityCategories(await call(PATHS.categories, { method: 'POST', body: {} })).map((c) => ({ id: c.id, name: c.name, level: 1, isLeaf: c.children === null ? null : c.children.length === 0 }));
        } else {
            options = readProductCategories(await call(PATHS.productCategories, { method: 'POST', body: productCategoryBody(parent ? { parentId: parent.id, parentLevel: parent.level } : {}) }), { level });
        }
        const hit = pickCategory(options, ids[i], { level, tree });
        path.push({ id: hit.id, name: hit.name, level, isLeaf: hit.isLeaf });
        parent = { id: hit.id, level };
    }
    return path;
}

// ── filter reports ──

const lower = (v) => String(v ?? '').toLowerCase();

/**
 * Rows held to a condition, one verdict for the filter. `test(row, i)` is true (held), null (this row cannot show it: counted as unchecked, with `lacking`) or false (the row breaks an
 * exact condition: the platform did not apply the filter — an error, not a shorter list).
 */
function rowFilter({ name, asked, rule, rows, test, strength = 'exact', lacking }) {
    const e = filterEntry(name, asked, rule, strength);
    for (const [i, r] of rows.entries()) {
        const verdict = test(r, i);
        if (verdict === true) e.rows_checked += 1;
        else if (verdict === null) unverifiedRow(e, 'no_row_check', lacking);
        else throw new XhsError('SCHEMA_MISMATCH', `a row does not satisfy ${name} ${asked}: the platform did not apply that filter`, { hint: 'Nothing was returned.' });
    }
    return settle(e, rows.length);
}

/** The order of a column across the rows read; a break is a problem, fewer than two numbers is "not checked" with the reason. */
function orderReport({ field, rows, unverified, problems, what }) {
    if (!field) return { field: null, dir: 'desc', checked: 0, sorted: null, unverified };
    const o = descendingOrder(rows.map((r) => r[field]));
    const report = { field, dir: 'desc', checked: o.checked, sorted: o.sorted, ...(o.unverified ? { unverified: o.unverified } : {}), ...(o.firstBreak !== undefined ? { firstBreak: o.firstBreak } : {}) };
    if (o.sorted === false) problems.push(`${what}: the rows are not in descending order of ${field} (row ${o.firstBreak} is above row ${o.firstBreak - 1}) — the platform did not apply the order`);
    return report;
}
const orderEntry = (filter, asked, order) => ({
    ...filterEntry(filter, asked, order.field ? `the rows are in descending ${order.field}` : 'no row field shows the order', order.field ? 'exact' : 'partial'),
    rows_checked: order.sorted === null ? 0 : order.checked, verdict: order.sorted === true ? 'verified' : order.sorted === false ? 'violated' : 'unverified', order,
});

const countBy = (xs, f) => xs.reduce((m, x) => { const k = String(f(x)); m[k] = (m[k] ?? 0) + 1; return m; }, {});
const span = (rows, f) => {
    const v = rows.map(f).filter((x) => typeof x === 'number');
    return v.length ? { min: Math.min(...v), max: Math.max(...v) } : null;
};
const union = (lists) => [...new Set(lists.flat())].sort();

export async function run(opts, ctx) {
    const plan = parseOptions(opts);
    return withPage(opts, ctx, async ({ site, t, timeoutMs, transport }) => {
        const callFull = async (path, spec = {}) => {
            try {
                return await readPlatform(t, req(site, path, spec), { timeoutMs, app: OPPORTUNITY_APP });
            } catch (err) {
                // POST itemopportunity/list answered code -1 with no words to an UNSIGNED request over HTTP (2026-10-13; the other views of this command were accepted unsigned),
                // as the endpoints that enforce the XYS signature do
                if (transport === 'http' && err instanceof XhsError && err.code === 'PLATFORM_ERROR' && /answered code -1/.test(err.message) && !err.hint) {
                    err.hint = 'code -1 with no message is the platform refusing an UNSIGNED request to an endpoint that enforces the XYS signature (itemopportunity/list does so over --transport http): read this view with the default page transport';
                }
                throw err;
            }
        };
        const call = async (path, spec = {}) => (await callFull(path, spec)).data;
        const post = (body) => ({ method: 'POST', body });
        const problems = [];
        const notes = [];
        const result = { site: site.id, view: plan.view };
        let sensitive = false;
        const complete = [];

        // ── overview ──
        if (plan.views.includes('overview')) {
            const hit = readHitGray(await call(PATHS.hitgray));
            const gray = readNewGray(await call(PATHS.newHitgray, post({})));
            const related = readRelativeItem(await call(PATHS.relativeItem, post({})));
            const config = readActivityConfig(await call(PATHS.activityConfig, post({})));
            const figures = readOverview(await call(PATHS.overview));
            result.overview = {
                page: gray.page, gray: { legacyHit: hit.hit, ...Object.fromEntries(Object.entries(gray).filter(([k]) => k !== 'page')) }, hasSameItem: related,
                figures: figures.cards, ...(figures.extraFields.length ? { extraFields: figures.extraFields } : {}), rankCompete: config,
            };
        }

        // ── 热门趋势 ──
        if (plan.views.includes('trends')) {
            const p = plan.trends;
            const spec = TREND_RANKS[p.rank];
            const path = p.categoryIds.length ? await walkCategory({ call, tree: spec.tree, ids: p.categoryIds }) : [];
            const pages = [];
            const r = await readPages({
                name: '热门趋势', pageSize: p.pageSize, maxPages: p.maxPages, rowKey: (row) => row.opportunityId,
                readPage: async (page) => {
                    const body = trendsBody({ page, size: p.pageSize, rank: p.rank, recommend: p.recommend, relatedOnly: p.relatedOnly, keyword: p.keyword, categoryPath: path.map((c) => c.id) });
                    const x = readTrends(await call(PATHS.trends, post(body)), { page, size: p.pageSize, raw: plan.raw });
                    pages.push(x);
                    return { list: x.rows, total: x.total };
                },
            });
            noteIncomplete(ctx, '热门趋势', r);
            const rows = r.rows;
            const filters = [];
            if (p.keyword) {
                filters.push(rowFilter({
                    name: 'keyword', asked: p.keyword, rule: 'the row\'s trend word or its feature word contains the keyword (case-insensitive; the platform may match more loosely)', rows, strength: 'partial',
                    lacking: 'neither the trend word nor the feature word contains the keyword (the platform\'s matching rules are only partly visible)',
                    test: (row) => (lower(row.name).includes(lower(p.keyword)) || lower(row.feature?.name).includes(lower(p.keyword)) ? true : null),
                }));
            }
            if (p.relatedOnly) filters.push(rowFilter({ name: 'only-related', asked: 'on', rule: 'every row has hasRelativeItem true', rows, test: (row) => row.hasRelativeItem === true }));
            filters.push(...unverifiedFilters([{ filter: 'recommend', asked: p.recommend ? 'on' : 'off' }], rows.length,
                p.recommend ? '为你推荐 is the platform\'s own selection for the shop: no row field shows it' : 'without 为你推荐 and a category the platform answers for the shop\'s 主营类目: no row field shows it'));
            if (path.length) {
                filters.push(...unverifiedFilters([{ filter: 'category', asked: path.map((c) => c.id).join(',') }], rows.length,
                    'a trend row carries no category: the ids were read against the platform\'s own options before the list was asked (category.path); an unknown or too shallow category answers an empty list'));
            }
            const order = orderReport({
                field: p.recommend ? null : spec.orderedBy, rows, problems, what: `热门趋势 ${spec.label}`,
                unverified: p.recommend ? 'the 为你推荐 list is in the platform\'s own order (a HOT_SCORE one was seen not in demandHot order)' : `no row field shows the order of ${spec.label}`,
            });
            filters.push(orderEntry('rank', spec.sortType, order));
            problems.push(...pages.flatMap((x) => x.problems));
            const withheld = union(pages.map((x) => x.withheld));
            const unknown = union(pages.map((x) => x.unknownFields));
            if (unknown.length) notes.push(`热门趋势 rows carry fields this tool has not seen before: ${unknown.join(', ')} (withheld; --raw returns them)`);
            if (plan.raw && rows.length) { rawWarning(ctx, 'other shops\' notes and items (the trends\' reference notes and items)'); sensitive = true; }
            result.trends = {
                rank: { name: p.rank, sortType: spec.sortType, label: spec.label, definition: spec.definition }, recommend: p.recommend,
                ...(path.length ? { category: { tree: spec.tree, path } } : {}), total: r.total, read: r.read, complete: r.complete, rows, ...(withheld.length ? { withheld } : {}),
                filtersChecked: filters,
                summary: { gap: countBy(rows, (x) => x.supplyAndDemandGap), withRelatedItem: rows.filter((x) => x.hasRelativeItem).length, demandHot: span(rows, (x) => x.demandHot), kinds: countBy(rows.flatMap((x) => x.types), (x) => x) },
            };
            complete.push(r.complete);
        }

        // ── 热门款 ──
        if (plan.views.includes('hot-items')) {
            const p = plan.hotItems;
            const spec = ITEM_SORTS[p.sort];
            const path = p.categoryIds.length ? await walkCategory({ call, tree: 'product', ids: p.categoryIds }) : [];
            const pages = [];
            const keys = new WeakMap();
            const r = await readPages({
                name: '热门款', pageSize: p.pageSize, maxPages: p.maxPages, rowKey: (row) => keys.get(row),
                readPage: async (page) => {
                    const body = hotItemsBody({ page, size: p.pageSize, sort: p.sort, relatedOnly: p.relatedOnly, keyword: p.keyword, categoryPath: path.map((c) => c.id) });
                    const x = readHotItems(await call(PATHS.hotItems, post(body)), { page, size: p.pageSize, raw: plan.raw });
                    x.rows.forEach((row, i) => keys.set(row, x.hidden[i].key));
                    pages.push(x);
                    return { list: x.rows, total: x.total };
                },
            });
            noteIncomplete(ctx, '热门款', r);
            const rows = r.rows;
            const hidden = pages.flatMap((x) => x.hidden);
            const filters = [];
            if (p.keyword) {
                filters.push(rowFilter({
                    name: 'keyword', asked: p.keyword, rule: 'the row\'s opportunityName (the hot item\'s title, withheld) contains the keyword (live: the platform matches that field, not the reference item\'s name)',
                    rows, strength: 'partial', lacking: 'the title does not contain the keyword (the platform\'s matching rules are only partly visible)',
                    test: (_row, i) => (lower(hidden[i].name).includes(lower(p.keyword)) ? true : null),
                }));
            }
            if (p.relatedOnly) filters.push(rowFilter({ name: 'only-related', asked: 'on', rule: 'every row has hasRelativeItem true', rows, test: (row) => row.hasRelativeItem === true }));
            if (path.length) {
                filters.push(...unverifiedFilters([{ filter: 'category', asked: path.map((c) => c.id).join(',') }], rows.length,
                    'a hot-item row carries no category: the ids were read against the platform\'s own options first; an unfinished path answers an empty list'));
            }
            const order = orderReport({ field: spec.orderedBy, rows, problems, what: `热门款 ${spec.label}`, unverified: `no row field shows the order of ${spec.label}` });
            filters.push(orderEntry('sort', spec.sortType, order));
            problems.push(...pages.flatMap((x) => x.problems));
            const withheld = union(pages.map((x) => x.withheld));
            if (plan.raw && rows.length) { rawWarning(ctx, 'other shops\' product titles, ids, links and pictures (the hot items)'); sensitive = true; }
            result.hotItems = {
                sort: { name: p.sort, sortType: spec.sortType, label: spec.label, definition: spec.definition }, ...(path.length ? { category: { tree: 'product', path } } : {}),
                total: r.total, read: r.read, complete: r.complete, rows, ...(withheld.length ? { withheld } : {}), filtersChecked: filters,
                summary: { gap: countBy(rows, (x) => x.supplyAndDemandGap), withRelatedItem: rows.filter((x) => x.hasRelativeItem).length, demandHot: span(rows, (x) => x.demandHot), gmvGrowthRate: span(rows, (x) => x.gmvGrowthRate) },
            };
            complete.push(r.complete);
        }

        // ── 商机列表 (the old version's) ──
        if (plan.views.includes('list')) {
            const p = plan.list;
            const typeCode = LIST_TYPES[p.type].code;
            const path = p.categoryIds.length ? await walkCategory({ call, tree: 'product', ids: p.categoryIds }) : [];
            const pages = [];
            const messages = [];
            const r = await readPages({
                name: '商机列表', pageSize: p.pageSize, maxPages: p.maxPages, rowKey: (row) => row.opportunityId,
                readPage: async (page) => {
                    const body = listBody({ page, size: p.pageSize, type: p.type, source: p.source, sort: p.sort, keyword: p.keyword, categoryPath: path.map((c) => c.id), doubleFlow: p.doubleFlow, onlyCanRelate: p.onlyCanRelate });
                    const out = await callFull(PATHS.list, post(body));
                    const x = readList(out.data, { type: p.type, raw: plan.raw });
                    pages.push(x);
                    messages.push(out.env.message);
                    return { list: x.rows, total: x.total };
                },
            });
            noteIncomplete(ctx, '商机列表', r);
            const rows = r.rows;
            const hidden = pages.flatMap((x) => x.hidden);
            const filters = [];
            filters.push(rowFilter({
                name: 'type', asked: `${p.type} (${typeCode})`, rule: `the row's type list contains ${typeCode}`, rows, strength: 'partial', lacking: `the row's type list does not contain ${typeCode}`,
                test: (row) => (row.types.includes(typeCode) ? true : null),
            }));
            if (p.keyword) {
                const needle = lower(p.keyword);
                filters.push(rowFilter({
                    name: 'keyword', asked: p.keyword, rule: 'the row\'s name, brand or category name contains the keyword (case-insensitive; the platform may match more loosely)', rows, strength: 'partial',
                    lacking: 'none of the name, brand and category names contains the keyword (the platform\'s matching rules are only partly visible)',
                    test: (row, i) => ([hidden[i].name, hidden[i].brand, row.categoryName, ...Object.values(row.category ?? {})].some((s) => lower(s).includes(needle)) ? true : null),
                }));
            }
            if (path.length) {
                const wanted = path.at(-1).id;
                filters.push(rowFilter({
                    name: 'category', asked: path.map((c) => c.id).join(','), rule: 'the last id is the row\'s opportunity id or one of its category ids', rows, strength: 'partial',
                    lacking: 'the id is neither the opportunity\'s id nor in its category object (the platform may match a category above or below the ones named there)',
                    test: (row) => (row.opportunityId === wanted || Object.values(row.category ?? {}).includes(wanted) ? true : null),
                }));
            }
            if (p.doubleFlow) filters.push(rowFilter({ name: 'double-flow', asked: DOUBLE_FLOW_TAG, rule: `every row's tags contain ${DOUBLE_FLOW_TAG}`, rows, test: (row) => row.tags.includes(DOUBLE_FLOW_TAG) }));
            if (p.source === 'favorite') filters.push(rowFilter({ name: 'favorite', asked: 'on', rule: 'every row has is_favorite true', rows, test: (row) => row.favorite === true }));
            if (p.onlyCanRelate) filters.push(...unverifiedFilters([{ filter: 'only-can-relate', asked: 'on' }], rows.length, 'a row carries no field that says whether items can be related to its category'));
            const sortSpec = LIST_SORTS[p.sort];
            const fieldOf = { community_hot_score: 'communityHotScore', supply_demand_ratio: 'supplyDemandRatio', gmv_growth_rate: 'gmvGrowthRate' };
            const order = p.source === 'recommend'
                ? { field: null, dir: 'desc', checked: 0, sorted: null, unverified: 'the 为你推荐 list is in the platform\'s own order (live: community_hot_score is not monotone in it)' }
                : orderReport({ field: fieldOf[sortSpec.field], rows, problems, what: `商机列表 ${sortSpec.label}`, unverified: 'no field' });
            filters.push(orderEntry('sort', p.source === 'recommend' ? 'recommend' : sortSpec.field, order));
            // the page's tooltip defines supply_demand_ratio as 社区热度 / 在线商品数. Whether that quotient is a whole number of items was seen on 4 of 4 潜力商品 rows and NOT on the
            // 机会类目 rows (15 of 15 on 2026-10-13), so it is reported here as a count and never judged: a row that is not a whole quotient is not a platform error.
            const ratioRows = rows.filter((x) => typeof x.supplyDemandRatio === 'number');
            const notWhole = ratioRows.filter((x) => impliedOnlineItems(x) === false);
            problems.push(...pages.flatMap((x) => x.problems));
            const withheld = union(pages.map((x) => x.withheld));
            if (plan.raw && rows.length) { rawWarning(ctx, 'other shops\' product titles, brands and pictures (the listed opportunities)'); sensitive = true; }
            const first = pages[0];
            result.list = {
                type: { name: p.type, code: typeCode, label: LIST_TYPES[p.type].label }, source: { name: p.source, code: LIST_SOURCES[p.source] }, ...(path.length ? { category: { tree: 'product', path } } : {}),
                total: r.total, read: r.read, complete: r.complete, rows, ...(withheld.length ? { withheld } : {}), show: first?.show ?? null,
                ...(first?.hint ? { hint: first.hint, hintText: first.hintText } : {}), ...(messages[0] && !/^(成功|ok|success)$/i.test(messages[0]) ? { platformMessage: messages[0] } : {}),
                filtersChecked: filters, checks: { wholeOnlineItems: { checked: ratioRows.length, whole: ratioRows.length - notWhole.length } },
                summary: { tags: countBy(rows.flatMap((x) => x.tags), (x) => x), communityHotScore: span(rows, (x) => x.communityHotScore) },
            };
            if (r.total >= 10000) notes.push('商机列表: the platform reports a total of 10000 — its search depth cap, not a count of what exists');
            complete.push(r.complete);
        }

        // ── 我的报名 ──
        if (plan.views.includes('registered')) {
            const p = plan.registered;
            const path = p.categoryIds.length ? await walkCategory({ call, tree: 'product', ids: p.categoryIds }) : [];
            const pages = [];
            const r = await readPages({
                name: '我的报名', pageSize: p.pageSize, maxPages: p.maxPages,
                readPage: async (page) => {
                    const body = registeredBody({
                        page, size: p.pageSize, status: p.status, item: p.item, opportunity: p.opportunity, categoryPath: path.map((c) => c.id), incentive: p.incentive, toImprove: p.toImprove, expireSoon: p.expireSoon,
                    });
                    const x = readRegistered(await call(PATHS.registered, post(body)), { raw: plan.raw });
                    pages.push(x);
                    return { list: x.list, total: x.total };
                },
            });
            noteIncomplete(ctx, '我的报名', r);
            const asked = [
                { filter: 'status', asked: p.status },
                ...(p.item ? [{ filter: 'item', asked: p.item }] : []), ...(p.opportunity ? [{ filter: 'opportunity', asked: p.opportunity }] : []),
                ...(path.length ? [{ filter: 'category', asked: path.map((c) => c.id).join(',') }] : []), ...(p.incentive ? [{ filter: 'incentive-state', asked: p.incentive }] : []),
                ...(p.toImprove ? [{ filter: 'to-improve-task', asked: p.toImprove }] : []), ...(p.expireSoon ? [{ filter: 'expire-soon', asked: 'on' }] : []),
            ];
            if (plan.raw && r.read) { rawWarning(ctx, 'the registered items as the platform sends them (no row of this list has been seen before)'); sensitive = true; }
            result.registered = {
                status: p.status, ...(path.length ? { category: { tree: 'product', path } } : {}), total: r.total, read: r.read, complete: r.complete,
                rows: plan.raw ? r.rows : null, ...(!plan.raw && r.read ? { withheld: r.read, fieldNames: union(pages.map((x) => x.fieldNames)) } : {}),
                filtersChecked: unverifiedFilters(asked, r.read, 'no row of this list has ever been seen (the account has registered nothing), so no filter can be held to a row'),
                notes: [r.read ? '我的报名: no row of it was seen before — its rows are withheld (--raw returns them as sent and marks the result sensitive)' : '我的报名: no record'],
            };
            complete.push(r.complete);
        }

        // ── categories ──
        if (plan.views.includes('categories')) {
            const p = plan.categories;
            let out;
            if (p.tree === 'opportunity') {
                const all = readOpportunityCategories(await call(PATHS.categories, post({})));
                if (!p.categoryIds.length) {
                    out = { tree: 'opportunity', level: 1, categories: all.map((c) => ({ id: c.id, name: c.name, children: c.children })) };
                } else {
                    const hit = pickCategory(all.map((c) => ({ id: c.id, name: c.name })), p.categoryIds[0], { level: 1, tree: 'opportunity' });
                    const kids = readProductCategories(await call(PATHS.productCategories, post(productCategoryBody({ parentId: hit.id, parentLevel: 1 }))), { level: 2 });
                    out = { tree: 'opportunity', level: 2, parent: { id: hit.id, name: hit.name, level: 1 }, categories: kids.map((c) => ({ id: c.id, name: c.name, isLeaf: c.isLeaf })) };
                }
            } else if (!p.categoryIds.length) {
                const roots = readProductCategories(await call(PATHS.productCategories, post(productCategoryBody())), { level: 1 });
                out = { tree: 'product', level: 1, categories: roots.map((c) => ({ id: c.id, name: c.name, isLeaf: c.isLeaf })) };
            } else {
                const path = await walkCategory({ call, tree: 'product', ids: p.categoryIds });
                const parent = path.at(-1);
                const kids = readProductCategories(await call(PATHS.productCategories, post(productCategoryBody({ parentId: parent.id, parentLevel: parent.level }))), { level: parent.level + 1 });
                out = { tree: 'product', level: parent.level + 1, parent: { path }, categories: kids.map((c) => ({ id: c.id, name: c.name, isLeaf: c.isLeaf })) };
            }
            result.categories = { ...out, count: out.categories.length };
        }

        result.problems = problems;
        result.complete = problems.length === 0 && complete.every(Boolean);
        result.units = {
            demandHot: 'people asking in the last 7 days (the page\'s tooltips of 求购热度: 社区搜索、评论求链接、点击加购的求购用户数); the page shows it as a "1k" / "Nw+" bucket, the number here is the platform\'s',
            ratios: 'gmvGrowthRate, demandHotRate and the overview ratios are 1 = 100% (the page prints ×100 and a %); a negative value is a fall; a value of exactly 3 was seen — whether the platform caps at 300% is not established',
            money: 'dgmv_total and dgmv30d are 元 by the page (a ¥ prefix and no conversion — the only source); recommendPrice of a listed opportunity has no source (the page does not show it; 分 by its size, not established)',
            times: 'Beijing time as the platform writes it (updateTime, windows); periodCountDown has no stated unit',
        };
        result.notes = [
            ...notes,
            'opportunityType is a list of names ("HOT_TREND_FIRST_CATE" / "…SECOND_CATE" / "…SEARCH_WORD", "HOT_ITEM"); supplyAndDemandGap is the platform\'s tag (超级紧缺 / 紧缺 / 机会 on the page)',
            'the other shops\' reference notes and items (trends) and the hot items\' titles, ids, links and pictures are not returned without --raw',
        ];
        return { result, sensitive };
    });
}
