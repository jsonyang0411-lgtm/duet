// `buyer-coop`: 买手合作 — the four pages of /app-distribution/* (商品合作, 买手广场, 合作管理, 买手数据; frontend ark-distribution, src/ark/buyer-coop.mjs). Read only: what each page
// asks when it loads, with the page's own filters. Nothing is opened, created, invited, audited, ended or exported; the third-party buyers of the square and the data report's
// anchors and packages are counted and checked against the filters in memory, and returned only with --raw (the result is then marked sensitive).

import { usageError } from '../errors.mjs';
import { todayInShanghai } from '../dates.mjs';
import { unverifiedFilters } from '../filter-report.mjs';
import { readPlatform } from '../platform.mjs';
import {
    BUYER_APP, BUYER_GRADES, BUYER_PAGE_LIMIT, BUYER_SEED_DEFAULT, BUYER_SORTS, COOPERATION_PERIODS, DATA_PERIODS, GOODS_PAGE_DEFAULT, GOODS_PAGE_SIZES, GOODS_PROMOTION_STATUS,
    GOODS_TABS, GOODS_TAB_LABELS, ORDER_SORTS, PATHS, PLAN_TYPES, SAMPLE_MODES, SAMPLE_STATUSES, UPDATE_KEYS, ANCHOR_SORTS, ITEM_SORTS, TABLE_SORT_DEFAULT,
    buyersBody, buyersFiltersChecked, checksBody, cooperationBody, dataChecks, dataWindow, featuredBody, goodsFiltersChecked, goodsQuery, guideBody, invitationsBody, ordersFiltersChecked,
    ordersQuery, readAccount, readBuyersPage, readCooperationData, readFeatured, readGoodsPage, readGrayFlags, readHighValueMatching, readInvitations, readOrdersPage, readOverview,
    readPendingSellers, readPermissions, readRecommendedRate, readReviewingCounts, readSampleCounts, readSampleGuide, readSampleList, readShopPlan, readTablePage, readTags, readTrend,
    readUpdateTime, sampleChecks, sampleCountQuery, sampleListQuery, statusesOf, tableFiltersChecked, tableQuery, tagsQuery, trendQuery, unitsFor, updateTimeQuery, windowQuery,
} from '../ark/buyer-coop.mjs';
import { PAGE_HELP, PAGE_OPTIONS, PAGING_HELP, PAGING_OPTIONS, noteIncomplete, pagingOptions, rawWarning, readPages, req, withPage } from './named.mjs';

const VIEWS = ['all', 'shell', 'goods', 'square', 'samples', 'data'];
const ALL_VIEWS = ['shell', 'goods', 'square', 'samples', 'data'];

export const options = {
    ...PAGE_OPTIONS, ...PAGING_OPTIONS, view: { type: 'string' }, raw: { type: 'boolean' },
    'goods-tab': { type: 'string' }, keyword: { type: 'string' }, buyable: { type: 'string' }, 'promotion-status': { type: 'string' }, 'coop-period': { type: 'string' },
    nick: { type: 'string' }, 'buyer-sort': { type: 'string' }, 'buyer-asc': { type: 'boolean' }, seed: { type: 'string' }, tags: { type: 'boolean' },
    mode: { type: 'string' }, status: { type: 'string' }, 'sample-order': { type: 'string' }, 'sample-item': { type: 'string' }, grade: { type: 'string' },
    period: { type: 'string' }, from: { type: 'string' }, to: { type: 'string' }, dimension: { type: 'string' }, query: { type: 'string' }, 'table-sort': { type: 'string' },
    'table-asc': { type: 'boolean' }, 'with-unordered': { type: 'boolean' }, trend: { type: 'boolean' },
    'order-id': { type: 'string' }, 'sku-query': { type: 'string' }, 'anchor-query': { type: 'string' }, 'order-status': { type: 'string' }, 'source-type': { type: 'string' },
    'plan-types': { type: 'string' }, 'order-sort': { type: 'string' }, 'order-asc': { type: 'boolean' },
};

/** The views each option belongs to: an option given for a view that is not read is refused, so that no filter looks applied that was never sent. */
const OPTION_VIEWS = Object.freeze({
    'goods-tab': ['goods'], keyword: ['goods'], buyable: ['goods'], 'promotion-status': ['goods'], 'coop-period': ['goods'], 'page-size': ['goods'],
    nick: ['square'], 'buyer-sort': ['square'], 'buyer-asc': ['square'], seed: ['square'], tags: ['square'],
    mode: ['samples'], status: ['samples'], 'sample-order': ['samples'], 'sample-item': ['samples'], grade: ['samples'],
    period: ['data'], from: ['data'], to: ['data'], dimension: ['data'], query: ['data'], 'table-sort': ['data'], 'table-asc': ['data'], 'with-unordered': ['data'], trend: ['data'],
    'order-id': ['data'], 'sku-query': ['data'], 'anchor-query': ['data'], 'order-status': ['data'], 'source-type': ['data'], 'plan-types': ['data'], 'order-sort': ['data'], 'order-asc': ['data'],
});

export const help = `xhs buyer-coop — 买手合作: 商品合作, 买手广场, 合作管理, 买手数据 (read only)

  --view <v>             all (default) | shell | goods | square | samples | data
                         shell    the standing every page loads: the account's agreements, permission codes, switches, recommended rate, pending activities
                         goods    商品合作: the shop's common plan, the 分销合作数据 card, the 先买后退 suggestion, the goods lists (推广中 / 未推广)
                         square   买手广场: featured buyers, new invitations, the tag dictionary, high-value matching, the buyer list (counts only)
                         samples  合作管理: the sample orders by mode and status
                         data     买手数据: the board's day, overview, trend, buyer / item table, order detail
  --raw                  the rows of the third-party and order lists as the platform sends them — buyers' names, avatars, red ids, telephone numbers, anchors,
                         packages, shop plan — marks the result sensitive. Without it they are counted and checked, never printed.

  goods
    --goods-tab <t>      promoted | unpromoted | both (default both: the page reads 推广中 and 未推广 on load)
    --keyword <text>     商品名称 / ID (the platform may match name tokens: checked as partial)
    --buyable yes|no     商品状态 可售 / 不可售
    --promotion-status <s>   promoted: ${Object.keys(GOODS_PROMOTION_STATUS[1]).join(' | ')}; unpromoted: ${Object.keys(GOODS_PROMOTION_STATUS[2]).join(' | ')} (needs one --goods-tab)
    --coop-period <p>    the 分销合作数据 card: ${Object.keys(COOPERATION_PERIODS).join(' | ')} (default yesterday)
    --page-size <n>      goods list rows per request: ${GOODS_PAGE_SIZES.join(' | ')} (default ${GOODS_PAGE_DEFAULT}, as the page)
  square
    --nick <text>        博主昵称 / ID search
    --buyer-sort <k>     ${Object.keys(BUYER_SORTS).join(' | ')} (--buyer-asc for ascending; the order is checked on the page read)
    --seed <n>           the page's random per-visit seed of the recommended order (default ${BUYER_SEED_DEFAULT}, fixed so a read repeats)
    --tags               list the tag dictionary's names, not only its sizes
  samples
    --mode <m>           ${Object.keys(SAMPLE_MODES).join(' | ')} (default free = 免费样品)
    --status <s>         ${Object.keys(SAMPLE_STATUSES).join(' | ')} (default reviewing; 先买后退 has none; 优惠买样 and 申请购买样品 have no returning)
    --sample-order <id>  订单ID    --sample-item <id>  商品 ID (target_id)    --grade 0|1|2|3  带货等级 (0 = 不限)
  data
    --period <p>         ${Object.keys(DATA_PERIODS).join(' | ')} (default 1d: the board's last day) — custom needs --from and --to (YYYY-MM-DD, at most 31 days, up to the board's day)
    --dimension <d>      anchor (买手维度, default) | item (商品维度)
    --query <text>       买手名称 / 小红书号 (anchor) or 商品名称 / ID (item)
    --table-sort <k>     anchor: ${ANCHOR_SORTS.join(' | ')}; item: ${ITEM_SORTS.join(' | ')} (default ${TABLE_SORT_DEFAULT} desc; --table-asc)
    --with-unordered     展示未出单买手 / 显示未出单商品 (the page's default is only those with orders)
    --trend              the daily trend's rows (30 days ending on the window's end); without it only its size and the check against the overview are given
    --order-id <id> --sku-query <t> --anchor-query <t> --order-status <text> --source-type <text> --plan-types ${Object.keys(PLAN_TYPES).join(' | ')}
    --order-sort <k>     ${ORDER_SORTS.join(' | ')} (default payTime desc; --order-asc)
${PAGING_HELP.replace('(default 20)', '(goods list only; the other lists are 20 a page, as the pages)')}${PAGE_HELP}
One request per read, never retried: --view all sends 23 (shell 5, goods 5, square 5, samples 3, data 5) plus one per extra page. Every list gives its total, how many rows were read and whether that is complete. The pages' own numbers are checked against each other (--view data: the order rows against the
overview, the trend against the overview, 预估支出佣金 = 有效销售金额 × 佣金率; --view samples: the status badge against the list total). The 买手数据 amounts are 元 (the page prints ¥, and the 订单 list agrees); the 分销合作数据 card prints no currency sign (see "units" in the result).
A platform answer of "no data" for a window is said as such, never as zeros. The rows of the sample orders, of the promoted goods and of the item table have never been seen on
the account this was built on; they are withheld and listed by key name only.
`;

const oneOf = (name, value, allowed) => {
    if (!allowed.includes(value)) throw usageError(`--${name} must be one of ${allowed.join(', ')} (got "${value}")`);
    return value;
};
const textOf = (opts, name) => {
    if (opts[name] === undefined) return undefined;
    const v = String(opts[name]).trim();
    if (v === '') throw usageError(`--${name} needs a text`);
    return v;
};

/** Every option, checked before anything is sent. */
export function parseOptions(opts) {
    const view = oneOf('view', String(opts.view ?? 'all'), VIEWS);
    const views = view === 'all' ? ALL_VIEWS : [view];
    for (const [name, belongs] of Object.entries(OPTION_VIEWS)) {
        if (opts[name] !== undefined && !belongs.some((v) => views.includes(v))) throw usageError(`--${name} belongs to --view ${belongs.join(' | ')} (this run reads ${views.join(', ')}); it would not be sent`);
    }
    const o = { view, views };
    // goods
    o.goodsTab = oneOf('goods-tab', String(opts['goods-tab'] ?? 'both'), ['promoted', 'unpromoted', 'both']);
    o.tabs = o.goodsTab === 'both' ? ['promoted', 'unpromoted'] : [o.goodsTab];
    o.keyword = textOf(opts, 'keyword');
    if (opts.buyable !== undefined) o.buyable = oneOf('buyable', String(opts.buyable), ['yes', 'no']) === 'yes';
    if (opts['promotion-status'] !== undefined) {
        if (o.goodsTab === 'both') throw usageError('--promotion-status needs --goods-tab promoted | unpromoted: the two tabs have different statuses');
        const tab = GOODS_TABS[o.goodsTab];
        o.promotionStatus = GOODS_PROMOTION_STATUS[tab][oneOf('promotion-status', String(opts['promotion-status']), Object.keys(GOODS_PROMOTION_STATUS[tab]))];
    }
    o.coopPeriod = COOPERATION_PERIODS[oneOf('coop-period', String(opts['coop-period'] ?? 'yesterday'), Object.keys(COOPERATION_PERIODS))];
    // square
    o.nick = textOf(opts, 'nick');
    if (opts['buyer-sort'] !== undefined) o.buyerSort = oneOf('buyer-sort', String(opts['buyer-sort']), Object.keys(BUYER_SORTS));
    if (opts['buyer-asc'] && o.buyerSort === undefined) throw usageError('--buyer-asc needs --buyer-sort');
    o.buyerAsc = o.buyerSort === undefined ? undefined : Boolean(opts['buyer-asc']);
    if (opts.seed !== undefined) {
        if (!/^\d+$/.test(String(opts.seed))) throw usageError(`--seed must be a non-negative integer (got "${opts.seed}")`);
        o.seed = Number(opts.seed);
    } else o.seed = BUYER_SEED_DEFAULT;
    o.tags = Boolean(opts.tags);
    // samples
    o.mode = oneOf('mode', String(opts.mode ?? 'free'), Object.keys(SAMPLE_MODES));
    o.status = String(opts.status ?? 'reviewing');
    if (opts.status !== undefined && o.mode === 'after-buy') throw usageError('--status: 先买后退 has no status tabs');
    if (o.mode !== 'after-buy') oneOf('status', o.status, statusesOf(o.mode));
    o.sampleOrder = textOf(opts, 'sample-order');
    o.sampleItem = textOf(opts, 'sample-item');
    if (opts.grade !== undefined) {
        if (!/^\d+$/.test(String(opts.grade)) || !Object.hasOwn(BUYER_GRADES, Number(opts.grade))) throw usageError(`--grade must be one of ${Object.keys(BUYER_GRADES).join(', ')} (got "${opts.grade}")`);
        o.grade = Number(opts.grade);
    } else o.grade = 0;
    // data
    o.period = oneOf('period', String(opts.period ?? '1d'), Object.keys(DATA_PERIODS));
    o.from = textOf(opts, 'from');
    o.to = textOf(opts, 'to');
    if ((o.from !== undefined || o.to !== undefined) && o.period !== 'custom') throw usageError('--from and --to belong to --period custom');
    if (o.period === 'custom' && (o.from === undefined || o.to === undefined)) throw usageError('--period custom needs --from and --to (YYYY-MM-DD)');
    o.dimension = oneOf('dimension', String(opts.dimension ?? 'anchor'), ['anchor', 'item']);
    o.query = textOf(opts, 'query') ?? '';
    o.tableSort = String(opts['table-sort'] ?? TABLE_SORT_DEFAULT);
    oneOf('table-sort', o.tableSort, o.dimension === 'anchor' ? ANCHOR_SORTS : ITEM_SORTS);
    o.tableAsc = Boolean(opts['table-asc']);
    o.onlyPkgAnchor = !opts['with-unordered'];
    o.trend = Boolean(opts.trend);
    o.orderId = textOf(opts, 'order-id') ?? '';
    o.skuQuery = textOf(opts, 'sku-query') ?? '';
    o.anchorQuery = textOf(opts, 'anchor-query') ?? '';
    o.orderStatus = textOf(opts, 'order-status') ?? '';
    o.sourceType = textOf(opts, 'source-type') ?? '';
    o.planTypes = oneOf('plan-types', String(opts['plan-types'] ?? 'all'), Object.keys(PLAN_TYPES));
    o.orderSort = oneOf('order-sort', String(opts['order-sort'] ?? 'payTime'), ORDER_SORTS);
    o.orderAsc = Boolean(opts['order-asc']);
    // paging: the goods list takes the page's sizes; the other lists are 20 a page
    const paging = pagingOptions(opts, { defaultSize: GOODS_PAGE_DEFAULT, maxSize: Math.max(...GOODS_PAGE_SIZES) });
    if (!GOODS_PAGE_SIZES.includes(paging.pageSize)) throw usageError(`--page-size must be one of ${GOODS_PAGE_SIZES.join(', ')} (the page's choices; got ${paging.pageSize})`);
    o.paging = paging;
    o.raw = Boolean(opts.raw);
    return o;
}

/** The other lists are 20 a page, whatever --page-size says (it is the goods list's): a page of 20 is a full page. */
const SERVER_PAGE_SIZE = 20;

export async function run(opts, ctx) {
    const o = parseOptions(opts);
    const { raw } = o;
    const nowMs = (ctx.now ? ctx.now() : new Date()).getTime();
    return withPage(opts, ctx, async ({ site, t, timeoutMs }) => {
        const call = async (path, { query, body, method } = {}) => (await readPlatform(t, req(site, path, { method, query, body }), { timeoutMs, app: BUYER_APP })).data;
        const problems = [];
        const incomplete = [];
        let sensitive = false;
        const result = { site: site.id, view: o.view };

        /** A paged list: its rows, how it ended, and what the pages said. `read(page)` returns { list, total }. */
        const paged = async (name, read, rowKey = null, pageSize = SERVER_PAGE_SIZE) => {
            const r = await readPages({ name, pageSize, maxPages: o.paging.maxPages, readPage: read, rowKey });
            noteIncomplete(ctx, name, r);
            if (!r.complete) incomplete.push(name);
            problems.push(...r.problems.map((p) => `${name}: ${p}`));
            return r;
        };
        const give = (rows, what) => {
            if (raw && rows.length) { rawWarning(ctx, what); sensitive = true; }
        };

        // ── the shell ──
        if (o.views.includes('shell')) {
            const account = readAccount(await call(PATHS.account));
            const permissions = account.pageRule.isOpenPermission
                ? readPermissions(await call(PATHS.permissions, { method: 'POST' }))
                : { skipped: true, reason: 'the page asks for the permission codes only when the seller has the permission (seller.has_permission)' };
            const gray = readGrayFlags(await call(PATHS.checks, { body: checksBody() }));
            const rate = readRecommendedRate(await call(PATHS.rate, { method: 'POST' }));
            const pending = readPendingSellers(await call(PATHS.pending));
            problems.push(...gray.problems.map((p) => `switches: ${p}`));
            result.shell = { account, permissions, switches: gray, recommendedRate: rate, pendingActivities: pending };
        }

        // ── 商品合作 ──
        if (o.views.includes('goods')) {
            const plan = readShopPlan(await call(PATHS.shopPlan, { method: 'POST', body: {} }), { raw });
            if (raw && plan.plan) { rawWarning(ctx, 'the shop plan row as the platform sends it'); sensitive = true; }
            const cooperation = readCooperationData(await call(PATHS.cooperation, { body: cooperationBody(o.coopPeriod) }), { period: o.coopPeriod });
            problems.push(...cooperation.problems.map((p) => `分销合作数据: ${p}`));
            const guide = readSampleGuide(await call(PATHS.guide, { body: guideBody() }));
            const lists = {};
            const firstIds = {};
            for (const tabName of o.tabs) {
                const tab = GOODS_TABS[tabName];
                const parsed = [];
                const r = await paged(`商品合作 ${GOODS_TAB_LABELS[tab]}`, async (page) => {
                    const g = readGoodsPage(await call(PATHS.goods, { query: goodsQuery({ page, limit: o.paging.pageSize, tab, keyword: o.keyword, promotionStatus: o.promotionStatus, buyable: o.buyable }) }));
                    parsed.push(g);
                    return { list: raw ? g.rawRows : g.rows, total: g.total };
                }, (row) => (raw ? row.item_info?.item_id : row.item.item_id), o.paging.pageSize);
                const rows = parsed.flatMap((g) => g.rows);
                firstIds[tabName] = rows[0]?.item?.item_id ?? null;
                const filtersChecked = goodsFiltersChecked({ rows, filters: { keyword: o.keyword, promotionStatus: o.promotionStatus, buyable: o.buyable } });
                give(r.rows, 'the goods rows as the platform sends them (with the seller id)');
                const otherFields = [...new Set(parsed.flatMap((g) => g.otherFields))].sort();
                problems.push(...parsed.flatMap((g) => g.problems).map((p) => `商品合作 ${GOODS_TAB_LABELS[tab]}: ${p}`));
                lists[tabName] = {
                    tab, label: GOODS_TAB_LABELS[tab], total: r.total, read: r.read, complete: r.complete, rows: r.rows,
                    ...(raw ? {} : { withheld: [...new Set(parsed.flatMap((g) => g.withheld))].sort(), ...(otherFields.length ? { otherFields } : {}) }),
                    filtersChecked,
                    ...(tab === GOODS_TABS.promoted ? { note: 'a row of the promoted tab has never been seen (the account has none): its fields beyond the ones listed are returned by name' } : {}),
                };
            }
            if (o.tabs.length === 2 && lists.promoted.total > 0 && lists.promoted.total === lists.unpromoted.total && firstIds.promoted !== null && firstIds.promoted === firstIds.unpromoted) {
                problems.push('商品合作: the promoted and the unpromoted tab answered the same list; the platform did not apply tab');
            }
            result.goods = {
                shopPlan: plan, cooperationData: cooperation,
                openSampleGuide: { total: guide.total, rows: guide.rows, note: 'goods the page suggests opening 先买后退 for; the page shows only the total (no row has been seen)' },
                lists,
            };
        }

        // ── 买手广场 ──
        if (o.views.includes('square')) {
            const featured = readFeatured(await call(PATHS.featured, { method: 'POST', body: featuredBody() }), { raw });
            give(featured.rows ?? [], 'the featured buyers (third-party individuals) as the platform sends them');
            const invitations = readInvitations(await call(PATHS.invitations, { body: invitationsBody(nowMs) }));
            const tags = readTags(await call(PATHS.tags, { query: tagsQuery() }), { names: o.tags });
            const matching = readHighValueMatching(await call(PATHS.matching, { method: 'POST', body: {} }));
            const pages = [];
            const r = await paged('买手广场 买手', async (page) => {
                const b = readBuyersPage(await call(PATHS.buyers, { body: buyersBody({ page, nick: o.nick, sort: o.buyerSort, asc: o.buyerAsc, seed: o.seed }) }), { seed: o.seed });
                pages.push(b);
                return { list: b.rows, total: b.total };
            }, (row) => row.distributor_data_info.distributor_id);
            const filtersChecked = buyersFiltersChecked({ rows: pages.flatMap((b) => b.rows).slice(0, BUYER_PAGE_LIMIT), nick: o.nick, sort: o.buyerSort, asc: o.buyerAsc });
            give(r.rows, 'the buyers (third-party individuals: name, avatar, red id, fans, contact telephone) as the platform sends them');
            problems.push(...pages.flatMap((b) => b.problems).map((p) => `买手广场 买手: ${p}`));
            result.square = {
                featured,
                invitations: { ...invitations, note: 'asked with the current time, as the page does (its stored visit time is never written in this frontend): the count since this moment' },
                tags,
                highValueMatching: matching,
                buyers: {
                    total: r.total, pageTotal: pages[0]?.pageTotal ?? null, seed: o.seed, read: r.read, complete: r.complete, fields: [...new Set(pages.flatMap((b) => b.fields))].sort(),
                    ...(pages[0]?.pageTotal != null && pages[0].pageTotal * BUYER_PAGE_LIMIT < r.total
                        ? { reachableRows: pages[0].pageTotal * BUYER_PAGE_LIMIT, reachableNote: `the answer's page_total (${pages[0].pageTotal} pages of ${BUYER_PAGE_LIMIT}) is all the platform offers to page to: the rest of the total is beyond it (the pages after it were not tried)` }
                        : {}),
                    stars: pages.reduce((n, b) => n + b.stars, 0), withContactTelephone: pages.reduce((n, b) => n + b.withContact, 0),
                    ...(raw ? { rows: r.rows } : { withheld: r.read }), filtersChecked,
                    note: 'third-party individuals: counted, never printed (--raw)',
                },
            };
        }

        // ── 合作管理 ──
        if (o.views.includes('samples')) {
            const counts = readSampleCounts(await call(PATHS.sampleCount, { query: sampleCountQuery(o.mode) }), { mode: o.mode });
            const reviewing = readReviewingCounts(await call(PATHS.sampleReviewing));
            const pages = [];
            const r = await paged(`合作管理 ${SAMPLE_MODES[o.mode].label}`, async (page) => {
                const l = readSampleList(await call(PATHS.sampleList, { query: sampleListQuery({ mode: o.mode, status: o.status, orderId: o.sampleOrder ?? '', targetId: o.sampleItem ?? '', grade: o.grade, page }) }));
                pages.push(l);
                return { list: l.rows, total: l.total };
            });
            const unfiltered = o.sampleOrder === undefined && o.sampleItem === undefined && o.grade === 0;
            const { checks, problems: p } = sampleChecks({ mode: o.mode, status: o.status, counts, reviewing, listTotal: r.total, unfiltered });
            problems.push(...p, ...pages.flatMap((l) => l.problems).map((x) => `合作管理: ${x}`));
            give(r.rows, 'the sample orders as the platform sends them (never seen before)');
            const asked = [
                ...(o.sampleOrder !== undefined ? [{ filter: 'sample-order', asked: o.sampleOrder }] : []),
                ...(o.sampleItem !== undefined ? [{ filter: 'sample-item', asked: o.sampleItem }] : []),
                ...(o.grade !== 0 ? [{ filter: 'grade', asked: o.grade }] : []),
            ];
            result.samples = {
                mode: o.mode, modeLabel: SAMPLE_MODES[o.mode].label, ...(o.mode === 'after-buy' ? {} : { status: o.status, statusLabel: SAMPLE_STATUSES[o.status].label }),
                counts: counts.counts, ...(counts.notAnswered.length ? { countsNotAnswered: counts.notAnswered } : {}), ...(counts.unknown.length ? { otherCountFields: counts.unknown } : {}),
                reviewingByMode: { 申请购买样品: reviewing.apply, 免费样品: reviewing.free, 优惠买样: reviewing.discount },
                list: {
                    total: r.total, read: r.read, complete: r.complete, listOmitted: pages.every((l) => l.listOmitted), fields: [...new Set(pages.flatMap((l) => l.fields))].sort(),
                    ...(raw ? { rows: r.rows } : r.read ? { withheld: r.read } : {}),
                    filtersChecked: unverifiedFilters(asked, r.read, 'no sample order has ever been seen: no row to hold the filter to'),
                    ...(r.read ? { note: 'no sample order has been seen before: the rows are withheld (--raw returns them as sent and marks the result sensitive)' } : {}),
                },
                checks,
            };
        }

        // ── 买手数据 ──
        if (o.views.includes('data')) {
            const board = readUpdateTime(await call(PATHS.updateTime, { query: updateTimeQuery(UPDATE_KEYS.promote) }), UPDATE_KEYS.promote);
            const window = dataWindow({ period: o.period, from: o.from, to: o.to, dataDay: board.day, today: todayInShanghai(new Date(nowMs)) });
            const overview = readOverview(await call(PATHS.summary, { query: windowQuery(window) }));
            const trend = readTrend(await call(PATHS.byDate, { query: trendQuery(window) }), window);
            problems.push(...trend.problems.map((p) => `买手数据趋势: ${p}`));
            // the buyer / item table
            const tablePages = [];
            const tableName = o.dimension === 'anchor' ? '买手数据 买手维度' : '买手数据 商品维度';
            const table = await paged(tableName, async (page) => {
                const x = readTablePage(await call(o.dimension === 'anchor' ? PATHS.anchors : PATHS.items, {
                    query: tableQuery({ window, query: o.query, page, sort: o.tableSort, asc: o.tableAsc, onlyPkgAnchor: o.onlyPkgAnchor, dimension: o.dimension }),
                }), { dimension: o.dimension });
                tablePages.push(x);
                return { list: x.rows, total: x.total };
            });
            const tableFilters = tableFiltersChecked({ rows: tablePages[0]?.rows ?? [], dimension: o.dimension, query: o.query, sort: o.tableSort, asc: o.tableAsc, onlyPkgAnchor: o.onlyPkgAnchor });
            problems.push(...tablePages.flatMap((x) => x.problems).map((p) => `${tableName}: ${p}`));
            give(table.rows, 'the buyer / item table (third-party anchors) as the platform sends it');
            // the order list
            const orderPages = [];
            const orders = await paged('买手数据 订单明细', async (page) => {
                const x = readOrdersPage(await call(PATHS.orders, {
                    query: ordersQuery({
                        window, status: o.orderStatus, sourceType: o.sourceType, planTypes: o.planTypes, skuQuery: o.skuQuery, anchorQuery: o.anchorQuery, orderId: o.orderId, page, sort: o.orderSort, asc: o.orderAsc,
                    }),
                }));
                orderPages.push(x);
                return { list: x.rows, total: x.total };
            }, (row) => `${row.package_id}/${row.sku_id}`);       // a row carries SKU fields: a package may be several rows with one package_id (not seen: the package read had one line)
            const orderFilters = ordersFiltersChecked({
                rows: orderPages[0]?.rows ?? [],
                filters: { status: o.orderStatus, sourceType: o.sourceType, orderId: o.orderId, planTypes: o.planTypes, skuQuery: o.skuQuery, anchorQuery: o.anchorQuery, sort: o.orderSort, asc: o.orderAsc },
            });
            problems.push(...orderPages.flatMap((x) => x.problems).map((p) => `买手数据 订单明细: ${p}`));
            give(orders.rows, 'the order rows (packages, SKU lines, third-party anchors) as the platform sends them');
            const ordersFiltered = [o.orderStatus, o.sourceType, o.orderId, o.skuQuery, o.anchorQuery].some((v) => v !== '') || o.planTypes !== 'all';
            const verdict = dataChecks({
                overview, orders: { answered: orderPages.some((x) => x.answered), rows: orders.rows, total: orders.total }, ordersComplete: orders.complete && orders.read === orders.total, ordersFiltered, trend, window,
            });
            problems.push(...verdict.problems);
            result.data = {
                board: { key: board.key, day: board.day, note: 'the last day the board has (update-time); the page notes that data is updated by 14:00 each day at the latest' },
                window: { period: window.period, label: window.label, startDate: window.startDate, endDate: window.endDate, days: window.days, trendStart: window.trendStart, trendEnd: window.trendEnd, timezone: 'Asia/Shanghai' },
                overview,
                trend: {
                    answered: trend.answered, days: trend.days.length, from: trend.days[0]?.date ?? null, to: trend.days.at(-1)?.date ?? null,
                    daysWithPaidOrders: trend.days.filter((x) => x.values.deal_pkg_cnt > 0).length,
                    ...(o.trend ? { rows: trend.days } : {}),
                    note: 'the platform fills the days with no data with zeros (also the days before the account had any): a zero here is not a measured zero for such a day',
                },
                table: {
                    dimension: o.dimension, answered: tablePages.some((x) => x.answered), total: table.total, read: table.read, complete: table.complete,
                    fields: [...new Set(tablePages.flatMap((x) => x.fields))].sort(), ...(raw ? { rows: table.rows } : { withheld: table.read }), filtersChecked: tableFilters,
                    ...(o.dimension === 'item' ? { note: 'a row of the item table has never been seen: its fields are listed by name' } : {}),
                },
                orders: {
                    answered: orderPages.some((x) => x.answered), total: orders.total, read: orders.read, complete: orders.complete, fields: [...new Set(orderPages.flatMap((x) => x.fields))].sort(),
                    ...(raw ? { rows: orders.rows } : { withheld: orders.read }), filtersChecked: orderFilters,
                },
                checks: verdict.checks,
            };
        }

        result.problems = problems;
        result.complete = problems.length === 0 && incomplete.length === 0;
        result.units = unitsFor(o.views);
        result.notes = [
            'read only: nothing was opened, created, invited, audited, ended or exported; the popup, assistant, contact-lookup and report calls of these pages are never sent',
            'third-party individuals (the buyers of the square, the anchors and packages of the data report) are counted and held to the filters in memory; their fields are returned only with --raw',
            ...(o.views.includes('data') ? ['the order list and the trend are the page\'s own reads of the same window; the overview is asked first and the checks compare them'] : []),
        ];
        return { result, sensitive };
    });
}
