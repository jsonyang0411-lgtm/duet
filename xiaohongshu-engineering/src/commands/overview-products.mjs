// `overview-products`: one table for the shop's products — the 商品管理 list rows (state, price, stock, SKUs, published notes, the list's own 销量) joined with the 数据中心
// 商品排行 of a window (支付金额, 订单数, 件数, 访客, 浏览, 加购 …), checked against the 商品总览 of the same window. Read only: it asks the two existing readers (items, item-data), so every
// request is theirs and passes the read guard; it sends nothing of its own. The rule of the join, and what a missing row means, is in src/ark/overview-products.mjs.

import { positiveInt } from '../args.mjs';
import { XhsError, usageError } from '../errors.mjs';
import { CARD_TYPE, CARD_TYPE_LABEL, searchItemsBody } from '../ark/items.mjs';
import { LIST_SORTS, attachAds, buildTable, filterRows, parseSort, sortRows } from '../ark/overview-products.mjs';
import { runDataView } from './data-view.mjs';
import { OVERVIEW_BLOCK, RANK_BLOCK } from './item-data.mjs';
import { run as readAdReport } from './ad-report.mjs';
import { run as readItems } from './items.mjs';
import { PAGE_HELP, PAGE_OPTIONS } from './named.mjs';

export const options = {
    ...PAGE_OPTIONS,
    tab: { type: 'string' }, channel: { type: 'boolean' }, date: { type: 'string' }, sort: { type: 'string' }, notes: { type: 'string' }, sold: { type: 'boolean' },
    limit: { type: 'string' }, 'summary-only': { type: 'boolean' }, 'with-ads': { type: 'boolean' },
};

export const help = `xhs overview-products — one table for the shop's products: the 商品管理 list × the 数据中心 商品排行 of a window (read only)

  --tab <t>          the 商品管理 tab: ${Object.keys(CARD_TYPE).map((k) => `${k} (${CARD_TYPE_LABEL[k]})`).join(' | ')}; default shelf (在售)
  --channel          渠道商品 instead of the self-listed items
  --date <d>         the ranking's window: recent_1 | recent_7 (default) | recent_30 | START..END (YYYY-MM-DD..YYYY-MM-DD, at most 366 days)
  --sort <f[:dir]>   payGmv:desc (default) | any figure column of the ranking (payPkgNum, goodsPv, uv, …) | ${Object.keys(LIST_SORTS).join(' | ')}; asc or desc; a row without a value goes last
  --notes <w>        with | without: only the items that have / have no published note (the list's 商品笔记 column; 全域推广 of goods needs one)
  --sold             only the items with payGmv > 0 in the window
  --limit <n>        show the first n rows after the filters and the sort (the totals and the checks still cover every row)
  --summary-only     no rows: the window, the join, the totals and the checks
  --with-ads         also the 乘风 推广数据 of every product in the same window (简单投 and 标准投 reports, source spu, one row per product): fee 元, impression, click. A product with no
                     report row of a kind spent nothing that the report lists (null, not 0). 4 more requests at least; no row of spend has been seen yet (the account has none)
${PAGE_HELP}
One row per item: the list's facts (state, price in 分, stock, SKU counts, notes, the list's 销量 近 30 日 / 累计 and its update time, category path) and \`sales\`: the item's row of the
商品排行 in the window, every figure column with its name and unit in \`columns\` (money 元, ratios as fractions of 1). \`sales: null\` means the ranking has no row for the item in the
window — no figure was reported, which is not a zero. \`adPrerequisites\` lists what a 全域推广 of the item needs that the list can show (a published note, buyable, not frozen): necessary,
not sufficient — the note must also pass the platform's own check ("xhs ad-notes --check").

Only the columns that add up over items are summed (ADDITIVE: 支付金额, 退款后支付金额, 支付件数, 浏览量, 加购件数, 退款金额): each run adds up the whole ranking and compares it with the
商品总览 of the same window (result.checks.overview). Counts of orders, buyers and visitors are distinct at the shop level and are never summed.
The ranking is read 50 rows a page and the list 100 a page, to their ends; result.complete says whether both got there. The list of the platform is read as the page reads it: the
ranking carries the items that had figures in the window, so most in-sale items have no row.
`;

const NOTES = ['with', 'without'];

/** The block `key` of a section of the item-data result, or throw: a changed answer is not an empty table. */
export function blockOf(result, section, key) {
    const block = result.sections.find((s) => s.name === section)?.blocks.find((b) => b.blockKey === key);
    if (!block) throw new XhsError('SCHEMA_MISMATCH', `the item-data result has no ${key} block (section ${section}): the table is not built without it`, { hint: 'Read "xhs item-data" and compare.' });
    return block;
}

export async function run(opts, ctx) {
    const tab = opts.tab ?? 'shelf';
    const channel = Boolean(opts.channel);
    searchItemsBody({ tab, channel });                      // the tab is validated before anything is read
    if (opts.notes !== undefined && !NOTES.includes(opts.notes)) throw usageError(`--notes is ${NOTES.join(' or ')} (got "${opts.notes}")`);
    const limit = opts.limit === undefined ? null : positiveInt(opts, 'limit', undefined);
    if (opts['summary-only'] && limit !== null) throw usageError('--limit and --summary-only: give one');
    const base = { site: opts.site, timeout: opts.timeout, transport: opts.transport, 'session-file': opts['session-file'], 'no-open': opts['no-open'] };

    ctx.note('reading the 商品排行 of the window (every page), then the 商品管理 list (every page): read only');
    const view = await runDataView('item-data', { ...base, date: opts.date, all: true, 'page-size': '50', 'max-pages': '100' }, ctx);
    const ranking = blockOf(view.result, 'items', RANK_BLOCK);
    const overviewBlock = blockOf(view.result, 'overall', OVERVIEW_BLOCK);
    const listed = await readItems({ ...base, tab, channel, all: true, 'page-size': '100', 'max-pages': '100', raw: true }, ctx);
    const list = listed.result;

    const rankingComplete = ranking.paging?.complete === true;
    let built = buildTable({
        items: list.items, rankingRows: ranking.rows, columns: ranking.columns, overview: overviewBlock.rows?.[0] ?? null, rankingComplete,
    });
    const problems = [...built.problems];
    let ads = null;
    if (opts['with-ads']) {
        const { start, end } = view.result.date.window;
        ctx.note('reading the 推广数据 of the products (简单投 and 标准投 reports, source spu) for the same window');
        const reports = {};
        for (const kind of ['simple', 'standard']) {
            const r = (await readAdReport({ ...base, report: kind, source: 'spu', pattern: 'table', unit: 'SUMMARY', start, end, all: true, 'page-size': '20' }, ctx)).result;
            if (r.complete !== true) problems.push(`the ${kind} report of the products is not complete: ${r.problems.join('; ') || 'read to its end failed'}`);
            reports[kind] = r.rows;
        }
        const j = attachAds(built.rows, reports);
        built = { ...built, rows: j.rows };
        problems.push(...j.problems);
        ads = { window: { start, end }, kinds: ['simple', 'standard'], source: 'spu', unit: 'SUMMARY', totals: j.totals, rowsNotInTheList: j.strays, evidence: 'row shape from the page code (spuId); no row of spend seen: the account has none' };
    }
    const sort = parseSort(opts.sort, built.columns.map((c) => c.key));
    if (list.complete !== true) problems.push(`the 商品管理 list was read ${list.read} of ${list.total} rows${list.problems.length ? ` (${list.problems.join('; ')})` : ''}: the table has only those`);
    if (!rankingComplete) problems.push(`the 商品排行 was read ${ranking.paging?.read ?? '?'} of ${ranking.paging?.count ?? '?'} rows: items beyond them show no row, which is not "no sales"`);
    for (const x of view.result.problems) problems.push(`item-data: ${x}`);

    // the channel flag is a row field: the platform's is_channel filter is held to it
    const flagged = built.rows.filter((r) => r.state.channel !== null);
    const strayChannel = flagged.filter((r) => r.state.channel !== channel);
    if (strayChannel.length) problems.push(`${strayChannel.length} list row(s) are ${channel ? 'not ' : ''}渠道商品 although ${channel ? '渠道商品' : 'the self-listed items'} were asked: the platform did not apply the filter`);

    const { rows: kept, report } = filterRows(built.rows, { notes: opts.notes, sold: Boolean(opts.sold) });
    const sorted = sortRows(kept, sort);
    const shown = opts['summary-only'] ? [] : (limit === null ? sorted : sorted.slice(0, limit));
    const dateEntry = view.result.filtersChecked.find((x) => x.filter === 'date');
    const filtersChecked = [
        { filter: 'tab', asked: tab, rule: 'the platform applies the 商品管理 tab (card_type)', rows_checked: 0, verdict: 'unverified', why: 'a list row does not say which tab it is on: no field of the row states it' },
        { filter: 'channel', asked: channel, rule: 'every row\'s is_channel equals the flag asked', rows_checked: flagged.length, rows_unverifiable: built.rows.length - flagged.length, verdict: strayChannel.length ? 'failed' : flagged.length === built.rows.length && flagged.length > 0 ? 'verified' : flagged.length === 0 ? 'unverified' : 'partial' },
        ...(dateEntry ? [dateEntry] : []),
        ...report,
        { filter: 'sort', asked: `${sort.field}:${sort.dir}`, rule: 'applied by this tool on the joined rows (the platform\'s own ranking order is payGmv:desc and is checked by item-data)', rows_checked: sorted.length, verdict: 'verified' },
    ];

    return {
        result: {
            site: view.result.site, command: 'overview-products', label: '在售商品一张表: 商品管理 × 数据中心商品排行',
            complete: problems.length === 0 && list.complete === true && rankingComplete, problems,
            window: view.result.date,
            sources: {
                items: { tab, channel, total: list.total, read: list.read, pages: list.pages, complete: list.complete, stop: list.stop, problems: list.problems },
                ranking: {
                    block: ranking.blockKey, statisticsDate: ranking.statisticsDate, count: ranking.count, read: ranking.paging?.read ?? null, pages: ranking.paging?.pages ?? null,
                    complete: rankingComplete, order: ranking.checks?.order ?? null, problems: ranking.problems,
                },
                overview: { block: overviewBlock.blockKey, statisticsDate: overviewBlock.statisticsDate },
            },
            join: built.join,
            ...(ads ? { ads } : {}),
            totals: built.totals,
            checks: built.checks,
            sort,
            filtersChecked,
            shown: { rows: shown.length, of: sorted.length, limit },
            columns: built.columns,
            units: {
                price: '分 (the 商品管理 list)', sales: 'each column carries its unit in `columns`: money 元, ratios fractions of 1, counts as the platform counts them',
                listSales: '件 or orders as the page\'s 销量 column counts (the SKU view\'s column help: 近30天支付成功订单数, one day behind); the item view\'s own help text was not read',
            },
            semantics: [
                '`sales` is the item\'s row of the 数据中心 商品排行 in `window`; `sales: null` = the ranking has no row for it in the window (no figure reported), never 0',
                '`listSales` (the list\'s 销量 near 30 days and cumulative) is another window and another definition than `sales`: the two are shown side by side and never compared or added',
                'only the columns marked additive in `columns` are summed in `totals.sales`; the 商品总览 of the same window is the reference (checks.overview)',
                '`adPrerequisites` is what the list can show of a 全域推广\'s needs: a published note, buyable, not frozen — necessary, not sufficient (ad-notes --check asks the platform about each note)',
            ],
            gaps: [
                'SKU-level figures: "xhs item-skus" has one SKU per row with the 销量 近 30 日 / 累计',
                'the ranking is the page\'s default view (所有载体, 所有经营方式): "xhs item-data --carrier … --manage-type …" reads the others',
                'items beyond the tab asked are not in the table (--tab all, unshelf, …); their window sales are in join.rankingRowsNotInTheList',
            ],
            rows: shown,
        },
    };
}
