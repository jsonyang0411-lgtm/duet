// `ad-report`: 乘风 推广数据 reports (POST data/report). Read only. One endpoint serves every report page: the page is the `webModule`, the tab is the `dataSource`
// (src/ad/campaigns.mjs REPORT_MODULES holds the pairs the platform answered on 2026-10-15; any other pair is refused here before it is sent). The answer is read strictly (a missing
// list is a changed answer), each figure is typed by the page's own metric dictionary (reference/ad-metrics.json) and named with the page's label and unit.

import { positiveInt } from '../args.mjs';
import { usageError } from '../errors.mjs';
import { addDays, todayInShanghai } from '../dates.mjs';
import { readPlatform } from '../platform.mjs';
import { CAMPAIGN_PATHS, REPORT_MODULES, REPORT_PAGE_NAMES, REPORT_PATTERNS, REPORT_SOURCES, readReport, reportBody, reportFilter } from '../ad/campaigns.mjs';
import { columnInfo, typedObject } from '../ad/metrics.mjs';
import { PAGE_HELP, PAGE_OPTIONS, listOption, readPages, req, withPage } from './named.mjs';

export const options = {
    ...PAGE_OPTIONS,
    report: { type: 'string' }, source: { type: 'string' }, start: { type: 'string' }, end: { type: 'string' }, unit: { type: 'string' },
    pattern: { type: 'string' }, columns: { type: 'list' }, sort: { type: 'string' }, 'web-module': { type: 'string' }, filter: { type: 'list' },
    page: { type: 'string' }, 'page-size': { type: 'string' }, all: { type: 'boolean' }, 'max-pages': { type: 'string' },
};

const PAGES = Object.entries(REPORT_PAGE_NAMES).map(([name, webModule]) => `${name} (${REPORT_MODULES[webModule].label}: ${REPORT_MODULES[webModule].sources.join(', ')})`);

export const help = `xhs ad-report — 乘风 推广数据 report (read only; one request a page)

  --report <r>         ${PAGES.join('\n                       ')}
                       default simple. The home page's cards are "xhs ad-overview".
  --web-module <m>     a report module by its platform name instead of --report (one of ${Object.keys(REPORT_MODULES).join(', ')})
  --source <s>         the tab of the page (default account); a source the page does not answer is refused here — the platform answers 100001 「未知的数据查询组合」
  --start / --end      YYYY-MM-DD (default: the last 7 days, Beijing; the conversion figures are counted to yesterday)
  --unit <u>           DAY | HOUR | SUMMARY (table and line_chart: the page's own choice by default — HOUR for one day, else DAY; SUMMARY is the page's 汇总: one row per
                       item for the whole window; pattern summary: none, as the page)
  --pattern <p>        ${REPORT_PATTERNS.join(' | ')} (default summary)
  --columns <c>        metric keys, repeatable (default fee, impression, click); the page's dictionary names them
  --filter <c=v,v>     the page's 筛选: a column in these values (repeatable; the platform refuses the object form)
  --sort <col[:dir]>   table sort (asc | desc, default desc)
  --page <n> --page-size <n>   one page of a table (the page's own size is 20)
  --all                every page of a table, up to --max-pages (default 50)
${PAGE_HELP}
Every figure is typed by the page's metric dictionary: money is 元 (the report's formatter does not divide), counts are whole numbers, a ratio the platform sends as text stays text,
"-" is no figure (null), never 0. result.columns names each key, with the page's tips and where its unit comes from. Nothing of the 数据 is changed.
The pairs of page and tab come from a probe of an account with no spend: they are "answered by the platform", and no row of them has been seen yet (result.evidence says so).
`;

const daysBefore = (day, n) => addDays(day, -n);

export async function run(opts, ctx) {
    if (opts.report !== undefined && opts['web-module'] !== undefined) throw usageError('give --report or --web-module, not both');
    let webModule = 'roi2_report_page';
    if (opts.report !== undefined) {
        webModule = REPORT_PAGE_NAMES[opts.report];
        if (!webModule) throw usageError(`--report must be one of ${Object.keys(REPORT_PAGE_NAMES).join(', ')} (got "${opts.report}")`);
    } else if (opts['web-module'] !== undefined) webModule = opts['web-module'];
    const today = todayInShanghai(ctx.now ? ctx.now() : new Date());
    const start = opts.start ?? daysBefore(today, 7);
    const end = opts.end ?? daysBefore(today, 1);
    const pattern = opts.pattern ?? 'summary';
    if (opts.all && pattern !== 'table') throw usageError('--all pages a table: give --pattern table');
    if (opts.all && opts.page !== undefined) throw usageError('give --page or --all, not both');
    const pageSize = positiveInt(opts, 'page-size', 20);
    const columns = listOption(opts.columns).length ? listOption(opts.columns) : ['fee', 'impression', 'click'];
    // the page's own request: a summary carries no timeUnit; a time series asks HOUR for one day and DAY for more, and "time" among its columns
    const series = pattern === 'table' || pattern === 'line_chart';
    const unit = opts.unit ?? (series ? (start === end ? 'HOUR' : 'DAY') : undefined);
    const asked = series && !columns.includes('time') ? ['time', ...columns] : columns;
    // a filter's values are comma separated inside the one option (column=v1,v2): the option is repeated for several filters, never split on commas
    const filters = (Array.isArray(opts.filter) ? opts.filter : opts.filter === undefined ? [] : [opts.filter]).map(reportFilter);
    const base = reportBody({
        source: opts.source ?? 'account', start, end, unit: unit ?? 'DAY', pattern, columns: asked, sort: opts.sort, webModule, pageNo: positiveInt(opts, 'page', 1), pageSize, filters,
    });
    if (unit === undefined) delete base.timeUnit;
    const maxPages = opts.all ? positiveInt(opts, 'max-pages', 50) : null;      // validated before anything is connected; only --all reads on
    const known = REPORT_MODULES[webModule] ?? null;

    return withPage(opts, ctx, async ({ site, t, timeoutMs }) => {
        const readOne = async (pageNo) => {
            const body = { ...base, pageNum: pageNo };
            return readReport((await readPlatform(t, req(site, CAMPAIGN_PATHS.report, { body }), { timeoutMs, app: 'ads-cf' })).data);
        };
        let first;
        let rows;
        let paging;
        const problems = [];
        if (opts.all) {
            const reads = [];
            const r = await readPages({
                name: 'ad-report', pageSize, maxPages, rowKey: (row) => JSON.stringify(row),
                readPage: async (pageNo) => { const a = await readOne(pageNo); reads.push(a); return { list: a.rows, total: a.rowCount }; },
            });
            first = reads[0];
            rows = reads.flatMap((a) => a.rows);
            paging = { pageSize, read: r.read, totalCount: r.total, pages: r.pages, complete: r.complete, stop: r.stop };
            problems.push(...r.problems, ...reads.flatMap((a) => a.problems));
        } else {
            first = await readOne(base.pageNum);
            rows = first.rows;
            problems.push(...first.problems);
            const total = first.rowCount;
            paging = pattern === 'table'
                ? { pageNo: base.pageNum, pageSize, read: rows.length, totalCount: total, complete: total !== null && (base.pageNum - 1) * pageSize + rows.length >= total }
                : { read: rows.length, totalCount: total, complete: null };
        }
        const infoFor = (() => { const m = new Map(); return (k) => { if (!m.has(k)) m.set(k, columnInfo(k)); return m.get(k); }; })();
        const odd = new Set();
        const typedTotals = typedObject(first.totals, infoFor);
        typedTotals.odd.forEach((k) => odd.add(k));
        const typedRows = rows.map((row) => { const r = typedObject(row, infoFor); r.odd.forEach((k) => odd.add(k)); return r.object; });
        if (odd.size) problems.push(`column(s) ${[...odd].join(', ')} are money or counts by the page's dictionary but held text that is not a number: kept as sent`);
        const keys = [...new Set([...Object.keys(first.totals ?? {}), ...typedRows.flatMap((r) => Object.keys(r ?? {})), ...asked])];
        if (paging.complete === false) problems.push(`the table was read ${paging.read} of ${paging.totalCount ?? '?'} rows: ${opts.all ? 'the read stopped early' : 'add --all or --page'}`);
        return {
            result: {
                site: site.id,
                report: { webModule, label: known?.label ?? null, page: known?.page ?? null, source: base.dataSource, tab: known?.tabs?.[base.dataSource] ?? null },
                request: base,
                window: { start, end, dataUpdateTime: first.dataUpdateTime, note: 'the platform counts conversion figures to yesterday; today\'s are filled in the next day (the page says so)' },
                paging,
                totals: typedTotals.object,
                rows: typedRows,
                columns: keys.map((k) => infoFor(k)),
                evidence: known
                    ? { pair: 'answered by the platform (code 0) on 2026-10-15 to a summary query of an account with no spend', rowsSeen: false, sourcesOfThePage: known.sources }
                    : { pair: 'not in the registered matrix: the platform decides (an unknown pair answers 100001)', rowsSeen: false },
                filtersChecked: [
                    { filter: 'source', asked: base.dataSource, rule: 'the platform applies the tab (dataSource); a row does not echo it', rows_checked: 0, verdict: 'unverified', why: 'no row of any report was seen: the account has no spend' },
                    ...filters.map((f) => ({ filter: f.column, asked: f.values, rule: 'applied by the platform', rows_checked: 0, verdict: 'unverified', why: 'rows were not seen' })),
                ],
                units: { money: '元 (page code: the report\'s money formatter does not divide)', counts: 'as the platform counts them', ratio: 'text as sent ("12.5%"); "-" is no figure (null)' },
                complete: problems.length === 0 && paging.complete !== false,
                problems,
            },
        };
    });
}

export { REPORT_SOURCES };
