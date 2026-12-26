// `metric-notes`: 数据中心 指标注释 — the platform's dictionary of metrics (title, modules, definition text), by keyword, by module, by id, or for the metric KEYS of a data block. Read only.
// The definition text (explainText) carries the caliber the platform states for a metric; it is returned as written. See src/ark/metric-dictionary.mjs.
//
//   GET business_data/metric_dictionary/datamodules | search?metricDictionary=…&page=&size= | batchsearch?ids=[…]

import { positiveInt } from '../args.mjs';
import { usageError } from '../errors.mjs';
import { DATA_APP } from '../ark/datacenter.mjs';
import { BATCH_SIZE, DICT_PATHS, batchPage, batchQuery, declaredIds, moduleInTree, moduleTree, parseIds, parseModule, searchPage, searchQuery } from '../ark/metric-dictionary.mjs';
import { UNVERIFIABLE, filterEntry, settle, unverifiedRow } from '../filter-report.mjs';
import { readPlatform } from '../platform.mjs';
import { PAGE_HELP, PAGE_OPTIONS, PAGING_HELP, PAGING_OPTIONS, listOption, noteIncomplete, pagingOptions, readPages, req, withPage } from './named.mjs';

export const options = { ...PAGE_OPTIONS, ...PAGING_OPTIONS, page: { type: 'string' }, modules: { type: 'boolean' }, title: { type: 'string' }, module: { type: 'string' }, id: { type: 'string' }, metric: { type: 'list' }, full: { type: 'boolean' } };

export const help = `xhs metric-notes — 数据中心 指标注释: the platform's metric dictionary (read only, one request per page)

  --modules            the module tree only (数据总览, 交易数据/成交分析, …)
  --title <text>       metrics whose title contains this text (the page's search box)
  --module <a[/b]>     metrics of a module, or of a sub-module (checked against the module tree first)
  --id <n,n,…>         the notes of these metric ids (at most ${BATCH_SIZE})
  --metric <key,…>     the metric KEYS of a data block's columns (payGmv): the ids the page code declares for each key — with how many declarations each has — and their notes
  --page <n>           one page of a search (default 1)
${PAGING_HELP}  --full               also the signed-in user's own "helpful" mark
${PAGE_HELP}
Each note: metricId, title, modules, explainText (the platform's definition, as written: the time a metric counts by, whether refunds are taken out, how far back a refund is followed),
online. A search reports its count; --title and --module are checked on the rows (result.filtersChecked). A key is declared with several ids across the pages (payGmv: 20 on most, others
on carrier-specific cards), so --metric lists them all with their counts and does not decide which one a given block's column is.
`;

export async function run(opts, ctx) {
    const modes = [opts.modules ? 'modules' : null, opts.id !== undefined ? 'id' : null, listOption(opts.metric).length ? 'metric' : null].filter(Boolean);
    if (modes.length > 1) throw usageError(`give one of --modules, --id, --metric (got ${modes.map((m) => `--${m}`).join(' and ')})`);
    const searching = modes.length === 0;
    if (!searching && (opts.title !== undefined || opts.module !== undefined || opts.page !== undefined || opts.all || opts.pages !== undefined || opts['page-size'] !== undefined)) {
        throw usageError('--title, --module and paging belong to a search; they cannot be combined with --modules, --id or --metric');
    }
    if (opts.page !== undefined && (opts.all || opts.pages !== undefined)) throw usageError('give --page, or --pages / --all, not both');
    if (opts.title !== undefined && opts.title.trim() === '') throw usageError('--title needs text');
    const full = Boolean(opts.full);
    const send = (p, path, query) => readPlatform(p.t, req(p.site, path, { query }), { timeoutMs: p.timeoutMs, app: DATA_APP });
    const ids = opts.id !== undefined ? parseIds(opts.id) : null;
    if (ids && ids.length > BATCH_SIZE) throw usageError(`--id: at most ${BATCH_SIZE} ids at a time`);
    const keys = listOption(opts.metric);
    const module = parseModule(opts.module);
    const { pageSize, maxPages } = searching ? pagingOptions(opts, { defaultSize: 10, maxSize: 100 }) : { pageSize: 10, maxPages: 1 };
    const first = opts.page === undefined ? 1 : positiveInt(opts, 'page', 1);

    return withPage(opts, ctx, async (p) => {
        if (modes[0] === 'modules') {
            const tree = moduleTree((await send(p, DICT_PATHS.modules, {})).data);
            return { result: { site: p.site.id, modules: tree.map((m) => ({ module: m.name, subModules: m.children })), total: tree.length } };
        }
        if (modes[0] === 'id') {
            const { entries, missing } = batchPage((await send(p, DICT_PATHS.batch, batchQuery(ids))).data, ids, { full });
            return { result: { site: p.site.id, asked: ids, found: entries.length, missing, notes: entries } };
        }
        if (modes[0] === 'metric') {
            const out = [];
            for (const key of keys) {
                const d = declaredIds(key);
                if (!d) { out.push({ key, declared: null, note: 'no page of the 数据中心 frontend declares this key with a metric id or a display type (reference/datacenter-metrics.json)', notes: [] }); continue; }
                const asked = d.ids.slice(0, BATCH_SIZE).map((x) => x.metricId);
                const got = asked.length ? batchPage((await send(p, DICT_PATHS.batch, batchQuery(asked))).data, asked, { full }) : { entries: [], missing: [] };
                out.push({ key, declared: { names: d.names, ids: d.ids }, ...(d.ids.length > BATCH_SIZE ? { truncated: `${d.ids.length - BATCH_SIZE} less-declared id(s) not read` } : {}), missing: got.missing, notes: got.entries });
            }
            return { result: { site: p.site.id, keys: out } };
        }
        // a search
        let tree = null;
        if (module) {
            tree = moduleTree((await send(p, DICT_PATHS.modules, {})).data);
            if (!moduleInTree(tree, module)) {
                throw usageError(`--module ${opts.module}: no such module (the tree has ${tree.map((m) => m.name).join(', ')})`, 'List them with: xhs metric-notes --modules');
            }
        }
        let title = opts.title ?? '';
        const r = await readPages({
            name: 'metric-notes', pageSize, maxPages, firstPage: first, rowKey: (m) => m.metricId,
            readPage: async (pageNo) => { const page = searchPage((await send(p, DICT_PATHS.search, searchQuery({ title, module, page: pageNo, size: pageSize }))).data, { full }); return { list: page.metrics, total: page.count }; },
        });
        noteIncomplete(ctx, 'metric-notes', r);
        const filtersChecked = [];
        if (opts.title !== undefined) {
            const e = filterEntry('title', opts.title, 'the metric\'s title contains the text');
            for (const m of r.rows) { if (m.title.includes(opts.title)) e.rows_checked += 1; else unverifiedRow(e, 'no_row_check', 'the title does not contain the text: the platform may also match its definition or another field (not established)'); }
            filtersChecked.push(settle(e, r.rows.length));
        }
        if (module) {
            const label = module.moduleSecond === '' ? module.moduleFirst : `${module.moduleFirst}/${module.moduleSecond}`;
            const e = filterEntry('module', label, module.moduleSecond === '' ? 'the metric belongs to the module or one of its sub-modules' : 'the metric belongs to the sub-module');
            for (const m of r.rows) {
                const inModule = m.modules.some((x) => (module.moduleSecond === '' ? x === module.moduleFirst || x.startsWith(`${module.moduleFirst}/`) : x === label));
                if (inModule) e.rows_checked += 1; else unverifiedRow(e, 'no_row_check', `${UNVERIFIABLE.no_row_check}: the metric's modules do not include it`);
            }
            filtersChecked.push(settle(e, r.rows.length));
        }
        return {
            result: {
                site: p.site.id, filters: { title: opts.title ?? null, module: opts.module ?? null }, filtersChecked,
                count: r.total, read: r.read, pages: r.pages, complete: r.complete, stop: r.stop, problems: r.problems, notes: r.rows,
            },
        };
    });
}
