// The shared runner of the 数据中心 named commands (trade-data, traffic-data, search-data, service-data, goods-data, note-data, live-data, fair-data, store-data, market-data): plan a
// view's requests (src/ark/datacenter-views.mjs), send them one by one through the guarded read path, check every answered block and say what its numbers mean
// (src/ark/datacenter-block.mjs, datacenter-semantics.mjs). Read only: every request is the gateway's block query (POST butterfly/data) or one of the pages' own read endpoints
// (src/ark/datacenter-endpoints.mjs: a GET, or a POST registered in the read guard with its capture).

import { positiveInt } from '../args.mjs';
import { XhsError, usageError } from '../errors.mjs';
import { UNVERIFIABLE, checkFieldFilter, filterEntry, settle, unverifiedRow } from '../filter-report.mjs';
import { DATA_APP, DATA_PATH } from '../ark/datacenter.mjs';
import { analyzeBlock, answerBlocks, classifyDisagreements, compareWithPrevious } from '../ark/datacenter-block.mjs';
import { SEMANTICS, TIMEZONE, previousWindowFilter } from '../ark/datacenter-semantics.mjs';
import { COMMANDS, bindSelected, planRequests, selectsOf, summaryFor, viewOf } from '../ark/datacenter-views.mjs';
import { readHomepageCards, readItemCategories, readRankFilter, readRankSearch, readRankSelf, readRealtimeItems, readRealtimeOverview, readRealtimeTrend } from '../ark/datacenter-endpoints.mjs';
import { DICT_PATHS, batchPage, batchQuery, declaredIds } from '../ark/metric-dictionary.mjs';
import { readPlatform } from '../platform.mjs';
import { PAGE_HELP, PAGE_OPTIONS, listOption, rawWarning, readPages, req, withPage } from './named.mjs';

const ONLY_ROLLING = ['week', 'month'];
/** At most this many all-zero trend days are read one by one per trend (--check-missing). */
export const MISSING_CHECK_MAX = 31;

/** The options a data command takes: the common ones, and the picks that some view of it offers (and the calendar ones only where a view is read by week or month). */
export function viewOptions(command) {
    const views = Object.values(COMMANDS[command].views);
    const options = {
        ...PAGE_OPTIONS,
        view: { type: 'string' }, date: { type: 'string' }, trend: { type: 'boolean' }, sections: { type: 'list' },
        page: { type: 'string' }, 'page-size': { type: 'string' }, all: { type: 'boolean' }, 'max-pages': { type: 'string' }, 'order-by': { type: 'string' },
        'check-comparison': { type: 'boolean' }, 'check-missing': { type: 'boolean' }, full: { type: 'boolean' }, raw: { type: 'boolean' },
    };
    for (const v of views) for (const name of Object.keys(v.params ?? {})) options[name] = { type: 'string' };
    if (views.some((v) => v.dates === 'calendar')) for (const name of ONLY_ROLLING) options[name] = { type: 'string' };
    if (views.every((v) => v.dates === 'calendar')) delete options.date;
    return options;
}

/** The help text of a data command, built from its views (so it cannot drift from them). */
export function viewHelp(command, blurb) {
    const spec = COMMANDS[command];
    const lines = Object.entries(spec.views).map(([name, v]) => {
        const sections = v.sections.map((s) => s.name + (s.optional ? '*' : '') + (s.needs ? '†' : '')).join(', ');
        const picks = Object.entries(v.params ?? {}).map(([k, p]) => `--${k}${p.values ? ` ${p.values.join('|')}` : ' <text>'}`).join(' ');
        const when = v.dates === 'calendar' ? '  (by calendar week / month)' : v.dates === 'now' ? '  (real time: today so far)' : v.dates === 'none' ? '  (no date: the ranking\'s own window)'
            : `  (default ${v.date}${v.dateModes ? `; --date ${v.dateModes.map((m) => (m === 'custom' ? 'START..END' : m)).join(' | ')}` : ''})`;
        return `  ${name.padEnd(11)} ${v.label} — ${v.page}${when}\n              sections: ${sections}${picks ? `\n              picks: ${picks}` : ''}`;
    });
    const calendar = Object.values(spec.views).some((v) => v.dates === 'calendar');
    const rolling = Object.values(spec.views).some((v) => v.dates === 'rolling');
    const needs = [...new Set(Object.values(spec.views).flatMap((v) => v.sections.map((s) => s.needs).filter(Boolean)))];
    const elements = Object.values(spec.views).flatMap((v) => v.sections.flatMap((s) => s.elements));
    const hasTrend = elements.some((e) => e.type === 'time_line');
    const hasSummary = elements.some((e) => e.type === 'single_data');
    return `xhs ${command} — ${blurb} (read only: one request per section)

  --view <name>        ${Object.keys(spec.views).join(' | ')} (default ${spec.default})
${rolling ? `  --date <d>           recent_1 | recent_7 | recent_30 | START..END (YYYY-MM-DD..YYYY-MM-DD, at most 366 days)${Object.values(spec.views).some((v) => v.dateModes?.includes('now')) ? ' | now (where a view says so)' : ''}; default: the page's own\n` : ''}${calendar ? '  --week <YYYY-MM-DD>  the calendar week that holds this day (sent as its Monday); default: the current week   [the customer-service view]\n  --month <YYYY-MM>    a calendar month instead of a week\n' : ''}${hasTrend ? '  --trend              also the trend blocks (a metric × a day: the largest part of an answer; * below)\n' : ''}  --sections <a,b>     only these sections (all of the view's default sections otherwise${needs.length ? `; † needs ${needs.map((n) => `--${n}`).join(' / ')}` : ''})
  --page <n> --page-size <n> --all --max-pages <n>   one list section: its page, its size (the page's own by default; at most 200, or the list's own smaller maximum), or every page
  --order-by <f[:asc|desc]>   one list section: its sort (only for lists the page sorts)
${hasSummary ? '  --check-comparison   also read the comparison window of each summary block and check its lastData and ratio against it (one more request per summary section)\n' : ''}${hasTrend ? `  --check-missing      with --trend: read the 1-day summary of each all-zero trend row (one request per day, at most ${MISSING_CHECK_MAX} per trend) to tell a day the platform
                       has no rows for (the summary is null: the 0 is filled in) from a measured zero\n` : ''}  --full               keep nested columns (a profile or item object) that are left out by default
  --raw                the rows of a list that is withheld by default (customer-service cases and staff, order details: personal data; a ranking of other shops never seen in this
                       account) — marks the result sensitive
${PAGE_HELP}
Views:
${lines.join('\n')}

Each block of the result says what its numbers mean: statisticsDate and the window it covers, the time zone (Beijing), each column's unit and where the unit comes from (money 元, ratios
as fractions of 1, a metric no page declares has unit null), the comparison window (较前 N 日), how many cells are missing (null) and that null is not 0. result.semantics states the
rules once. Nothing is created or changed. What a view does not cover is in result.gaps; "xhs data --block <key>" reads any block.
`;
}

/** `--order-by field[:asc|desc]` → {field, dir}. */
export function parseOrderBy(text) {
    if (text === undefined) return undefined;
    const [field, dir = 'desc', ...rest] = String(text).split(':');
    if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(field) || rest.length || !['asc', 'desc'].includes(dir)) throw usageError(`--order-by is field or field:asc / field:desc (got "${text}")`);
    return { field, dir };
}

/** A key with more declared metric ids than this is a generic name across many modules (payGmv: 10): its notes are not read to explain a disagreement. */
export const NOTE_IDS_MAX = 5;

/**
 * Explain a disagreement left after the custom read of the current window by the platform's own metric notes: a column is a distinct count (a rolling window counts each person once,
 * the previous window read as a custom range adds the days up — so its ratio cannot be checked that way) only when EVERY metric id the page code declares for the key has a note that
 * says 去重. One id that does not, or a key with more than NOTE_IDS_MAX ids, explains nothing. (商品点击人数 goodsClickUserNum: ids 190, 1690, 1753 — 直播, 店铺主页, 市集 — all 去重.)
 */
export async function explainByNotes(cmp, readBatch) {
    const candidates = [...new Set(cmp.disagree.map((d) => d.column))].map((column) => ({ column, d: declaredIds(column) })).filter((x) => x.d && x.d.ids.length >= 1 && x.d.ids.length <= NOTE_IDS_MAX);
    if (candidates.length === 0) return cmp;
    const ids = [...new Set(candidates.flatMap((x) => x.d.ids.map((i) => i.metricId)))];
    const notes = new Map();
    for (let i = 0; i < ids.length; i += 10) {
        const chunk = ids.slice(i, i + 10);
        for (const e of batchPage((await readBatch(chunk)).data, chunk, {}).entries) notes.set(e.metricId, e);
    }
    const explained = candidates.filter((x) => x.d.ids.every((i) => notes.get(i.metricId)?.explainText.includes('去重')))
        .map((x) => ({ column: x.column, metricIds: x.d.ids.map((i) => i.metricId), notes: x.d.ids.map((i) => notes.get(i.metricId).explainText) }));
    if (explained.length === 0) return cmp;
    const columns = new Set(explained.map((x) => x.column));
    const evidence = (x) => (x.metricIds.length === 1 ? `the platform's note for metric ${x.metricIds[0]} says 去重 (a distinct count): ${x.notes[0]}` : `the platform's notes for metrics ${x.metricIds.join(', ')} (every id the page code declares for ${x.column}) all say 去重 (a distinct count): ${x.notes.join(' / ')}`);
    return {
        ...cmp,
        disagree: cmp.disagree.filter((x) => !columns.has(x.column)),
        modeSensitive: [...(cmp.modeSensitive ?? []), ...explained.map((x) => ({ column: x.column, what: 'ratio', evidence: evidence(x) }))],
        ratio: { ...cmp.ratio, notComparable: (cmp.ratio.notComparable ?? 0) + cmp.disagree.filter((x) => columns.has(x.column) && x.what === 'ratio').length },
    };
}

/**
 * --check-missing: an all-zero trend row is a measured zero or a day the platform has no rows for, which a trend fills with 0 — and only that day's own summary tells (13 of 13 days
 * before the account's data: trend 0, 1-day summary null). Each such day is read as a 1-day custom window of the trend's summary block, with the trend's own filters; the answer is
 * `filled` when every figure of that summary is null, `measured` when it has figures. At most MISSING_CHECK_MAX days per trend; the rest are listed as not checked.
 */
async function checkMissing(block, section, e, send, { now, raw, full }) {
    if (section.aggregate) return { unavailable: 'the trend comes as one merged block (the page\'s aggregate request): the 1-day summary of a day is not read here' };
    const summaryKey = summaryFor(section, e.spec);
    if (!summaryKey) return { unavailable: 'this trend has no summary block of the shop\'s own figures to read a day of (it is an industry benchmark)' };
    if (block.period?.trendMonths) return { unavailable: 'a monthly trend: its rows are months, and a month is not read here' };
    if (!block.zeroRows) return { summaryBlock: summaryKey, checked: 0, filled: 0, measured: 0, days: [], notChecked: [] };
    const { dateSelectType, dateType, startDate, endDate, date, ...rest } = e.element.filterMap;
    const days = block.zeroRows.days.slice(0, MISSING_CHECK_MAX);
    const checked = [];
    for (const day of days) {
        const filterMap = { dateType: 0, dateSelectType: 'custom', startDate: day, endDate: day, ...rest };
        const answer = await send({ requestBody: { blockElements: [{ blockKey: summaryKey, filterMap }] } }, { type: summaryKey });
        const [summaryBlock] = answerBlocks(answer.data, [summaryKey]);
        const a = analyzeBlock(summaryBlock, { key: summaryKey, type: 'single_data', rowsPolicy: 'shown' }, { filterMap, now, raw, full });
        const numeric = a.columns.filter((c) => c.role === 'metric' && ['money', 'ratio', 'count', 'duration', 'number'].includes(c.kind));
        const figures = numeric.filter((c) => a.rows[0][c.key] !== null).length;
        checked.push({ date: day, verdict: a.allMissing ? 'filled' : 'measured', figures, ofMetrics: numeric.length, ...(a.problems.length ? { problems: a.problems } : {}) });
    }
    const filled = checked.filter((d) => d.verdict === 'filled').length;
    const result = { summaryBlock: summaryKey, checked: checked.length, filled, measured: checked.length - filled, days: checked, notChecked: block.zeroRows.days.slice(MISSING_CHECK_MAX) };
    block.notes.push(`of the ${block.zeroRows.days.length} all-zero trend row(s), ${filled} are days the platform has no rows for (their 1-day summary is null: the 0 is filled in) and ${result.measured} are measured zeros${result.notChecked.length ? `; ${result.notChecked.length} not checked (more than ${MISSING_CHECK_MAX})` : ''}`);
    return result;
}

const intOpt = (opts, name) => (opts[name] === undefined ? undefined : positiveInt(opts, name, undefined));

/** The plan-time options of a run, from the command line: the common ones and the picks some view of the command offers. */
function planOptions(command, opts) {
    const params = {};
    const names = new Set(Object.values(COMMANDS[command].views).flatMap((v) => Object.keys(v.params ?? {})));
    for (const name of names) if (opts[name] !== undefined) params[name] = opts[name];
    if (opts.all && opts.page !== undefined) throw usageError('give --page or --all, not both');
    return {
        date: opts.date, week: opts.week, month: opts.month, trend: Boolean(opts.trend), sections: listOption(opts.sections).length ? listOption(opts.sections) : undefined,
        page: intOpt(opts, 'page'), pageSize: intOpt(opts, 'page-size'), orderBy: parseOrderBy(opts['order-by']), all: Boolean(opts.all), params,
    };
}

const specOf = (element) => ({ key: element.block, type: element.type, rowsPolicy: element.rowsPolicy ?? 'shown', withheldReason: element.withheldReason, peer: element.peer, countBy: element.countBy, statisticsDate: element.statisticsDate });
const clone = (v) => JSON.parse(JSON.stringify(v));

/** Two analyses of the same block's pages, merged: rows in order, null counts and ratio checks added, problems and notes without repeats. */
function mergePages(pages, paging) {
    const [first, ...rest] = pages;
    const merged = { ...first, rows: first.rows === null ? null : pages.flatMap((p) => p.rows), problems: [...first.problems], notes: [...first.notes] };
    merged.nullCells = { total: first.nullCells.total, byColumn: { ...first.nullCells.byColumn } };
    merged.checks = { ratio: first.checks.ratio ? { ...first.checks.ratio, disagree: [...first.checks.ratio.disagree] } : null, order: first.checks.order };
    for (const p of rest) {
        merged.nullCells.total += p.nullCells.total;
        for (const [k, n] of Object.entries(p.nullCells.byColumn)) merged.nullCells.byColumn[k] = (merged.nullCells.byColumn[k] ?? 0) + n;
        if (merged.checks.ratio && p.checks.ratio) {
            merged.checks.ratio.checked += p.checks.ratio.checked;
            merged.checks.ratio.agree += p.checks.ratio.agree;
            merged.checks.ratio.disagree.push(...p.checks.ratio.disagree.slice(0, Math.max(0, 5 - merged.checks.ratio.disagree.length)));
        }
        if (merged.checks.order && p.checks.order) {
            // a page with fewer than two rows shows no order (sorted null): it neither confirms nor breaks the others
            const both = [merged.checks.order.sorted, p.checks.order.sorted];
            const sorted = both.includes(false) ? false : both.includes(true) ? true : null;
            const { unverified, ...kept } = merged.checks.order;
            merged.checks.order = { ...kept, checked: merged.checks.order.checked + p.checks.order.checked, sorted, ...(sorted === null ? { unverified: unverified ?? p.checks.order.unverified } : {}) };
        }
        for (const x of p.problems) if (!merged.problems.includes(x)) merged.problems.push(x);
        for (const x of p.notes) if (!merged.notes.includes(x)) merged.notes.push(x);
    }
    merged.paging = paging;
    return merged;
}

/** A row's signature for the repeat check across pages: the whole flattened row (a list without a declared identity still repeats identically). */
const rowSignature = (row) => JSON.stringify(row);

/** One read of a paged list (a block list or an endpoint list): the page asked, or every page with --all; `readOne(pageNo)` → an analysis with rows and count. */
async function readList({ name, readOne, size, countBy, all, maxPages, withheld, section }) {
    if (all) {
        if (withheld) throw usageError(`the ${section.name} list is withheld by default: --all needs --raw`);
        const analyses = [];
        const r = await readPages({
            name, pageSize: size, maxPages, rowKey: rowSignature,
            readPage: async (pageNo) => { const a = await readOne(pageNo); analyses.push(a); return { list: countBy === 'leaves' ? a.rows.flatMap((x) => x.children ?? [x]) : a.rows, total: a.count }; },
        });
        const merged = mergePages(analyses, { page: 1, pageSize: size, read: r.read, count: r.total, pages: r.pages, complete: r.complete, stop: r.stop, problems: r.problems });
        for (const problem of r.problems) if (!merged.problems.includes(problem)) merged.problems.push(problem);
        return merged;
    }
    return null;
}

/** The paging summary of one page read. */
function onePage(a, { page, size, countBy }) {
    const read = a.rows === null ? (a.rowsWithheld?.count ?? 0) : countBy === 'leaves' ? a.rows.flatMap((r) => r.children ?? [r]).length : a.rows.length;
    const complete = a.count !== null && (size === null ? read === a.count : page === 1 && read === a.count);
    return { ...a, paging: { page, pageSize: size, read, count: a.count, pages: 1, complete, stop: complete ? 'total-reached' : 'page-cap', problems: [] } };
}

/** An endpoint section's answer, read by its reader (src/ark/datacenter-endpoints.mjs) into the shape of a block result: problems, notes, rows, paging, checks. */
async function readEndpoint(planned, sendEndpoint, { now, raw, full, all, maxPages, name, dateFields, prior = [] }) {
    const { section, ask } = planned;
    const base = { blockKey: null, endpoint: planned.endpoint, nullCells: { total: 0, byColumn: {} }, checks: { ratio: null, order: null } };
    switch (planned.endpoint) {
        case 'realtimeItems': {
            let firstCount = 0;
            const readOne = async (pageNo) => {
                const query = { ...planned.query, pageNo, total: pageNo === 1 ? 0 : firstCount };
                const answer = await sendEndpoint(planned, query, undefined);
                const a = { ...base, ...readRealtimeItems(answer.data, { ask: { ...ask, page: pageNo }, now, full }) };
                if (pageNo === 1) firstCount = a.count;
                return a;
            };
            const merged = await readList({ name, readOne, size: ask.size, all, maxPages, withheld: false, section });
            return merged ?? onePage(await readOne(ask.page), { page: ask.page, size: ask.size });
        }
        case 'realtimeOverview': {
            const answer = await sendEndpoint(planned);
            const r = readRealtimeOverview(answer.data, { now });
            return { ...base, ...r, count: null };
        }
        case 'realtimeTrend': {
            const answer = await sendEndpoint(planned);
            const cards = prior.find((b) => b.endpoint === 'realtimeOverview')?.rows ?? null;
            const r = readRealtimeTrend(answer.data, { chart: planned.query.chartType === 1 ? 'hourly' : 'cumulative', metric: planned.query.label, now, cards });
            return { ...base, ...r, count: null };
        }
        case 'pageFlow': case 'sourceAdvice': {
            const answer = await sendEndpoint(planned);
            const r = readHomepageCards(answer.data, planned.endpoint, { filterMap: dateFields, now, full });
            const { cards, ...rest } = r;
            return { ...base, ...rest, count: null, rows: cards, statisticsDate: r.statisticsDate };
        }
        case 'itemCategories': {
            const answer = await sendEndpoint(planned);
            const categories = readItemCategories(answer.data);
            return { ...base, statisticsDate: null, rows: categories, count: categories.length, problems: [], notes: [`${categories.length} first-level categories, ${categories.reduce((n, c) => n + c.children.length, 0)} second-level: the options of the page's category filter (as of ${planned.query.date})`] };
        }
        case 'rankFilter': {
            const answer = await sendEndpoint(planned);
            const categories = readRankFilter(answer.data);
            return { ...base, statisticsDate: null, rows: categories, count: categories.length, problems: [], notes: [`${categories.length} first-level categories, ${categories.reduce((n, c) => n + c.children.length, 0)} second-level: the ranking's category options`] };
        }
        case 'rankSearch': {
            const readOne = async (pageNo) => {
                const answer = await sendEndpoint(planned, undefined, { ...planned.body, page: pageNo });
                const r = readRankSearch(answer.data, { ask: { ...ask, page: pageNo }, raw });
                return { ...base, statisticsDate: null, rows: r.rows, count: r.total, problems: r.problems, notes: r.notes, ...(r.rows === null ? { rowsWithheld: { count: r.read, unit: 'rows', reason: 'no row of this ranking was seen before, and each is another shop\'s live room: --raw returns them as sent and marks the result sensitive' } } : { rawRows: r.rows.length > 0 }) };
            };
            const merged = await readList({ name, readOne, size: ask.size, all, maxPages, withheld: !raw, section });
            return merged ?? onePage(await readOne(ask.page), { page: ask.page, size: ask.size });
        }
        case 'rankSelf': {
            const answer = await sendEndpoint(planned);
            const r = readRankSelf(answer.data, { raw });
            return { ...base, statisticsDate: null, count: null, rows: r.present ? (r.row ? [r.row] : null) : [], present: r.present, ...(r.fields ? { fields: r.fields } : {}), problems: [], notes: r.notes, ...(r.present && !raw ? { rowsWithheld: { count: 1, unit: 'rows', reason: 'the shop\'s row was never seen before: --raw returns it as sent' } } : {}), ...(r.row ? { rawRows: true } : {}) };
        }
        default: throw new Error(`no reader for endpoint ${planned.endpoint}`);
    }
}

export async function runDataView(command, opts, ctx) {
    const view = viewOf(command, opts.view);
    const popts = planOptions(command, opts);
    const now = ctx.now ? ctx.now() : new Date();
    const plan = planRequests(view, popts, now);
    const raw = Boolean(opts.raw);
    const full = Boolean(opts.full);
    const maxPages = opts.all ? positiveInt(opts, 'max-pages', 50) : 1;
    if (opts['max-pages'] !== undefined && !opts.all) throw usageError('--max-pages goes with --all');
    return withPage(opts, ctx, async (p) => {
        const send = (body, query) => readPlatform(p.t, req(p.site, DATA_PATH, { query, body }), { timeoutMs: p.timeoutMs, app: DATA_APP });
        const sendEndpoint = (r, query = r.query, body = r.body) => readPlatform(p.t, req(p.site, r.path, { method: r.method, query, body }), { timeoutMs: p.timeoutMs, app: DATA_APP });
        const sections = [];
        const selects = selectsOf(view).filter((x) => popts.params[x.param] !== undefined);
        for (const planned of plan) {
            const { section } = planned;
            const name = `${command} ${view.name} ${section.name}`;
            let blocks;
            if (section.kind === 'endpoint') {
                blocks = [await readEndpoint(planned, sendEndpoint, { now, raw, full, all: Boolean(opts.all), maxPages, name, dateFields: planned.dateFields, prior: sections.flatMap((x) => x.blocks) })];
            } else {
                const specs = planned.elements.map((e) => specOf(e.spec));
                const keys = planned.elements.map((e) => e.element.blockKey);
                const analyse = (block, e, ask) => analyzeBlock(block, specOf(e.spec), { filterMap: e.element.filterMap, now, raw, full, ask });
                if (section.kind === 'table') {
                    const [e] = planned.elements;
                    const withheld = specs[0].rowsPolicy === 'withheld' && !raw;
                    const order = e.element.orderBy ? { field: e.element.orderBy[0].field, dir: e.element.orderBy[0].orderBy ?? e.element.orderBy[0].sort } : undefined;
                    const readOne = async (pageNo) => {
                        const body = clone(planned.body);
                        const el = body.requestBody.blockElements[0];
                        if (e.element.size !== undefined) {
                            el.page = pageNo;
                            if (section.table.pagingInFilter) el.filterMap.pageNo = pageNo;          // the page repeats its page number inside the filter
                        }
                        const answer = await send(body, planned.query);
                        const [block] = answerBlocks(answer.data, keys);
                        return analyzeBlock(block, specs[0], { filterMap: el.filterMap, now, raw, full, ask: e.element.size === undefined ? { order } : { page: pageNo, size: e.element.size, order } });
                    };
                    const merged = await readList({ name, readOne, size: e.element.size, countBy: specs[0].countBy, all: Boolean(opts.all), maxPages, withheld, section });
                    blocks = [merged ?? onePage(await readOne(e.element.page ?? 1), { page: e.element.page ?? 1, size: e.element.size ?? null, countBy: specs[0].countBy })];
                    if (e.spec.fixedDate) blocks[0].fixedDate = true;
                } else if (section.aggregate) {
                    // the page asks several blocks and the platform answers ONE merged block, named in the request's conditions (the 服务雷达)
                    const agg = section.aggregate;
                    const aspec = { key: agg.blockKey, type: agg.type, rowsPolicy: 'shown', statisticsDate: agg.statisticsDate, rowUnits: agg.rowUnits, peer: agg.peer, countless: agg.countless };
                    const filterMap = planned.elements[0].element.filterMap;
                    const readWith = async (f) => {
                        const body = clone(planned.body);
                        for (const element of body.requestBody.blockElements) element.filterMap = { ...f };
                        const answer = await send(body, planned.query);
                        const [b] = answerBlocks(answer.data, [agg.blockKey]);
                        return analyzeBlock(b, aspec, { filterMap: f, now, raw, full });
                    };
                    const answer = await send(planned.body, planned.query);
                    const [block] = answerBlocks(answer.data, [agg.blockKey]);
                    blocks = [{ ...analyzeBlock(block, aspec, { filterMap, now, raw, full }), asked: keys }];
                    if (opts['check-comparison'] && agg.type === 'single_data') await compareBlock(blocks[0], filterMap, readWith, p);
                    if (opts['check-missing'] && agg.type === 'time_line') blocks[0].missingCheck = await checkMissing(blocks[0], section, planned.elements[0], send, { now, raw, full });
                } else {
                    const answer = await send(planned.body, planned.query);
                    blocks = answerBlocks(answer.data, keys).map((block, i) => ({ ...analyse(block, planned.elements[i], {}), ...(planned.elements[i].spec.fixedDate ? { fixedDate: true } : {}) }));
                    if (opts['check-comparison']) await checkComparisons(blocks, planned, send, p, { now, raw, full });
                    if (opts['check-missing']) {
                        for (const [i, e] of planned.elements.entries()) {
                            if (e.spec.type === 'time_line') blocks[i].missingCheck = await checkMissing(blocks[i], section, e, send, { now, raw, full });
                        }
                    }
                }
            }
            if (planned.part !== undefined) for (const b of blocks) b.part = { [section.split]: planned.part };
            const last = sections[sections.length - 1];
            if (last && last.name === section.name) last.blocks.push(...blocks);
            else sections.push({ name: section.name, label: section.label, kind: section.kind, blocks });
            for (const select of selects.filter((x) => x.section === section.name)) {
                // the picked id must be in the list it comes from; the sections that need it come after the list in the view, so an unknown id stops the run before any of them is asked
                const picked = popts.params[select.param];
                const rows = blocks[0].rows ?? [];
                const row = rows.find((r) => r[select.idField] === picked);
                if (!row) {
                    throw new XhsError('NOT_FOUND', `${select.noun} ${picked} is not in the ${select.list} (${rows.length} ${select.noun}(s)${select.scope ? ` ${select.scope}` : ''})`,
                        { hint: `List them with: xhs ${command} --view ${view.name} --sections ${select.section} (the id is the ${select.idField} column). Nothing else was requested for it.` });
                }
                for (const column of Object.values(select.bind ?? {})) {
                    if (row[column] === null || row[column] === undefined) throw new XhsError('SCHEMA_MISMATCH', `the ${select.list} row of ${select.noun} ${picked} has no ${column}: the page takes it from that row, so nothing else was requested for it`);
                }
                if (select.sub && popts.params[select.sub.param] !== undefined && !(row[select.sub.field] ?? []).includes(popts.params[select.sub.param])) {
                    throw new XhsError('NOT_FOUND', `${select.sub.param} ${popts.params[select.sub.param]} is not under ${select.noun} ${picked} (${(row[select.sub.field] ?? []).length} option(s) there)`,
                        { hint: `List them with: xhs ${command} --view ${view.name} --${select.param} ${JSON.stringify(picked)} --sections ${select.section}. Nothing else was requested for it.` });
                }
                bindSelected(plan, select, row);
            }
        }
        return finish({ command, view, popts, opts, plan, sections, p, ctx, raw });
    });
}

/**
 * --check-comparison for one summary block `cur` (read with `filterMap`): `readWith(filter)` reads the same block with another filterMap and analyses it. The previous window is read and
 * every cell's lastData and ratio held to it (compareWithPrevious); a disagreement is then told apart from a mode difference by reading the current window as a custom range.
 */
async function compareBlock(cur, filterMap, readWith, p) {
    if (!cur.period?.comparedWith) {
        cur.comparisonCheck = { unavailable: cur.period?.mode === 'now' ? 'a real-time block has no comparison window here' : 'the comparison window of a calendar week or month is not defined here (it was not established: the account has no customer-service data), so nothing was checked' };
        return;
    }
    const { dateSelectType, dateType, startDate, endDate, date, ...rest } = filterMap;
    const prev = await readWith({ ...previousWindowFilter(cur.period), ...rest });
    let cmp = compareWithPrevious(cur, prev);
    if (cmp.disagree.length) {
        // the previous window can only be read as a custom range; read the CURRENT window that way too, to tell a real disagreement from a mode-sensitive column
        const sameFilter = { dateType: 0, dateSelectType: 'custom', startDate: cur.period.window.start, endDate: cur.period.window.end, ...rest };
        cmp = classifyDisagreements(cmp, cur, await readWith(sameFilter));
        if (cur.period.mode === 'custom' && cmp.modeSensitive.length) {
            // the run is itself a custom window: the second read was the very same request, so a different value is not a mode difference — the figure changed between two reads
            // (seen live: 店铺页访问人数 of a past custom week, one read apart; the next run agreed)
            cmp = { ...cmp, unstable: cmp.modeSensitive.map((m) => ({ ...m, why: 'the same request answered a different value on a second read: the figure changed between the reads' })), modeSensitive: [] };
        }
    }
    if (cmp.disagree.length) cmp = await explainByNotes(cmp, (ids) => readPlatform(p.t, req(p.site, DICT_PATHS.batch, { query: batchQuery(ids) }), { timeoutMs: p.timeoutMs, app: DATA_APP }));
    cur.comparisonCheck = { against: cur.period.comparedWith, ...cmp, previousProblems: prev.problems };
    for (const x of cur.comparisonCheck.disagree) cur.problems.push(`${x.what} of ${x.column} does not match the previous window read separately`);
}

/** --check-comparison for the summary blocks of one request: each one alone, in the single-block form. */
async function checkComparisons(blocks, planned, send, p, { now, raw, full }) {
    for (const [i, e] of planned.elements.entries()) {
        if (e.spec.type !== 'single_data') continue;
        await compareBlock(blocks[i], e.element.filterMap, async (filterMap) => {
            const answer = await send({ requestBody: { blockElements: [{ blockKey: e.element.blockKey, filterMap }] } }, { type: e.element.blockKey });
            const [b] = answerBlocks(answer.data, [e.element.blockKey]);
            return analyzeBlock(b, specOf(e.spec), { filterMap, now, raw, full });
        }, p);
    }
}

/**
 * What each pick (--carrier, --word …) was checked against. A block answers figures, not the filter it was given, so a pick is unverified — except one whose value shows in the rows
 * (the search word): a row that contains it is checked, one that does not is listed as not checkable (the platform's search may match otherwise; that was not established).
 */
function paramReports(view, popts, blocks) {
    const out = [];
    const cells = blocks.length;
    for (const [name, value] of Object.entries(popts.params)) {
        if (selectsOf(view).some((x) => x.param === name)) continue;                        // a pick checked against its list is reported by selectReport
        const pick = view.params[name];
        if (pick.rowEquals) {
            // the rows echo the value they were asked for (the 商品排行's carrier and business mode): a row with another value means the platform did not apply it — refused
            const rows = blocks.filter(({ block }) => block.columns?.some((c) => c.key === pick.rowEquals)).flatMap(({ block }) => block.rows ?? []);
            out.push(checkFieldFilter(rows, { filter: name, asked: value, rule: `the row's ${pick.rowEquals} is the value asked (the rows echo it)`, field: pick.rowEquals, holds: (v) => v === value, describe: `${pick.rowEquals} = ${value}` }));
            continue;
        }
        const fields = pick.rowFields ?? (pick.rowField ? [pick.rowField] : null);
        const entry = filterEntry(name, value, fields ? `the row's ${fields.join(' or ')} contains the text (case-insensitive)` : null, fields ? 'exact' : null);
        const rows = fields ? blocks.flatMap(({ block }) => (block.rows ?? []).filter((r) => fields.some((f) => f in r))) : [];
        if (!fields) {
            entry.rows_unverifiable = cells;
            entry.unverifiable.push({ reason: 'no_row_check', detail: `${UNVERIFIABLE.no_row_check} (a block answers figures, not the filter it was given)`, rows: cells });
            entry.verdict = 'unverified';
        } else {
            for (const row of rows) {
                if (fields.some((f) => String(row[f]).toLowerCase().includes(String(value).toLowerCase()))) entry.rows_checked += 1;
                else unverifiedRow(entry, 'no_row_check', 'the row does not contain the text literally; the platform\'s search may match otherwise (not established)');
            }
            settle(entry, rows.length);
        }
        out.push(entry);
    }
    return out;
}

/**
 * What --check-comparison did, in the terms of filtersChecked: how many summary blocks it could check, how many cells agreed, how many it could not compare (with why) and how many
 * disagreed. `verified` only when every comparable cell agreed; `partial` when some were set aside; `failed` on a real disagreement; `unverified` when nothing could be checked.
 */
function comparisonReport(blocks) {
    const checks = blocks.map(({ block }) => block.comparisonCheck).filter(Boolean);
    const done = checks.filter((c) => !c.unavailable);
    const sum = (f) => done.reduce((a, c) => a + f(c), 0);
    const checked = sum((c) => c.ratio.checked + c.lastData.checked);
    const agree = sum((c) => c.ratio.agree + c.lastData.agree);
    const setAside = sum((c) => (c.modeSensitive ?? []).length);
    const unstable = sum((c) => (c.unstable ?? []).length);
    const disagree = sum((c) => c.disagree.length);
    return {
        filter: 'check-comparison', asked: 'the previous window read separately', rule: 'each cell\'s lastData is the previous window\'s value and its ratio is value / previous − 1',
        blocks_checked: done.length, blocks_unavailable: checks.length - done.length, rows_checked: checked, cells_agree: agree, cells_set_aside: setAside, cells_unstable: unstable, cells_disagree: disagree,
        verdict: disagree > 0 ? 'failed' : checked === 0 ? 'unverified' : setAside + unstable > 0 ? 'partial' : 'verified',
        ...(checks.length === 0 ? { why: 'this run has no summary block to check' } : {}),
    };
}

/**
 * What a pick checked against a list (select) came to: found in its list — and, where the rows of the sections that need it echo the pick (`rowEquals`: the anchor's id), held to it on
 * every such row (a row with another id is refused). Without an echo it is `partial`: the blocks answer figures without saying whose.
 */
function selectReport(select, view, popts, blocks) {
    const asked = popts.params[select.param];
    const paramEcho = view.params[select.param]?.rowEquals;
    if (!select.rowEquals && !paramEcho) return { filter: select.param, asked: `(an ${select.noun} id)`, rule: select.rule, rows_checked: 1, verdict: 'partial' };
    // the rows that echo the pick: of the sections asked WITH it (select.rowEquals — the all-anchor sections beside them list every anchor), or of every list that carries the
    // column the pick names (the param's rowEquals — the category names of the 商品排行 rows)
    const needing = new Set(view.sections.filter((x) => x.needs === select.param).map((x) => x.name));
    const field = select.rowEquals ?? paramEcho;
    const rows = blocks.filter(({ section, block }) => section !== select.section && (select.rowEquals ? needing.has(section) : true) && block.columns?.some((c) => c.key === field)).flatMap(({ block }) => block.rows ?? []);
    return checkFieldFilter(rows, { filter: select.param, asked: select.rowEquals ? `(an ${select.noun} id)` : asked, rule: `${select.rule}; every row that carries ${field} holds the one asked`, field, holds: (v) => v === asked, describe: `${field} = the ${select.noun} asked` });
}

/** Why --check-missing read no day: no checkable trend had an all-zero row — and, when some trends could not be checked at all, which and why (their zero rows stay open). */
function missingWhy(checks) {
    const unavailable = [...new Set(checks.filter((c) => c.unavailable).map((c) => c.unavailable))];
    return unavailable.length ? `no checkable trend row is all zeros; ${checks.filter((c) => c.unavailable).length} trend(s) could not be checked: ${unavailable.join('; ')}` : 'no trend row of this run is all zeros';
}

/** What --check-missing did: how many all-zero trend days it read, and what they were. */
function missingReport(blocks) {
    const checks = blocks.map(({ block }) => block.missingCheck).filter(Boolean);
    const done = checks.filter((c) => !c.unavailable);
    const sum = (f) => done.reduce((a, c) => a + f(c), 0);
    const checked = sum((c) => c.checked);
    return {
        filter: 'check-missing', asked: 'each all-zero trend row\'s own 1-day summary', rule: 'a day whose 1-day summary has no figure (all null) is a filled 0, one with figures a measured 0',
        trends_checked: done.length, trends_unavailable: checks.length - done.length, rows_checked: checked, filled: sum((c) => c.filled), measured: sum((c) => c.measured),
        not_checked: sum((c) => c.notChecked.length),
        verdict: checked === 0 ? 'unverified' : sum((c) => c.notChecked.length) > 0 ? 'partial' : 'verified',
        ...(checks.length === 0 ? { why: 'this run has no trend (add --trend)' } : checked === 0 ? { why: missingWhy(checks) } : {}),
    };
}

/** The result of a run: the sections with their blocks, the semantics once, what was asked and how much of it could be checked. */
function finish({ command, view, popts, opts, plan, sections, p, ctx, raw }) {
    const blocks = sections.flatMap((s) => s.blocks.map((b) => ({ section: s.name, block: b })));
    const label = (block) => block.blockKey ?? block.endpoint;
    const problems = blocks.flatMap(({ section, block }) => block.problems.map((x) => `${section}/${label(block)}: ${x}`));
    const incomplete = blocks.filter(({ block }) => block.paging && !block.paging.complete)
        .map(({ section, block }) => `${section}/${label(block)}: read ${block.paging.read} of ${block.paging.count}${block.paging.problems.length ? ` (${block.paging.problems.join('; ')})` : ''}`);
    for (const x of problems) ctx.note(`[PROBLEM] ${command} ${view.name}: ${x}`);
    for (const x of incomplete) ctx.note(`[INCOMPLETE] ${command} ${view.name}: ${x}${opts.all ? '' : ' — use --all or --page'}`);
    const withheld = blocks.filter(({ block }) => block.rowsWithheld);
    const returned = raw && blocks.some(({ block }) => block.rawRows === true || (block.rows && block.rows.length > 0 && plan.some((r) => r.elements.some((e) => e.spec.block === block.blockKey && e.spec.rowsPolicy === 'withheld'))));
    if (returned) rawWarning(ctx, 'rows of lists that are withheld by default (customer-service cases and staff, order details: personal data; a ranking of other shops: never seen in this account)');
    const windows = blocks.filter(({ block }) => block.period?.window);
    // the run's own period: of a block that follows the run's date (a fixed-date block keeps the page's own: the 30-day account list, the 1-day admission status)
    const period = (windows.find(({ block }) => !block.fixedDate) ?? windows[0])?.block.period ?? null;
    const dates = [...new Set(blocks.filter(({ block }) => !block.fixedDate).map(({ block }) => block.statisticsDate).filter((d) => d !== null && d !== undefined))];
    const dateProblems = blocks.filter(({ block }) => block.period && block.period.problems.length);
    const date = view.dates === 'none' ? { asked: null, why: 'this page has no date of its own: the ranking covers its own window (--window, days)', timezone: TIMEZONE } : {
        asked: view.dates === 'calendar' ? (popts.month !== undefined ? `month ${popts.month}` : `week of ${popts.week ?? 'today'}`) : view.dates === 'now' ? 'now' : view.dates === 'none' ? null : (popts.date ?? view.date),
        mode: period?.mode ?? null, window: period?.window ?? null, days: period?.days ?? null, statisticsDates: dates, timezone: TIMEZONE,
        comparedWith: period?.comparedWith ?? null, notYetAvailable: period?.notYetAvailable ?? [],
        checked: { blocks: windows.length, mismatches: dateProblems.map(({ section, block }) => `${section}/${block.blockKey}`) },
    };
    const filtersChecked = [
        ...(view.dates === 'none' ? [] : [{ filter: 'date', asked: date.asked, rule: 'the statistics date is the end of the window (or the last day with data) and a trend has exactly the window\'s days', rows_checked: windows.length, verdict: dateProblems.length ? 'failed' : windows.length ? 'verified' : 'unverified' }]),
        ...paramReports(view, popts, blocks),
        ...selectsOf(view).filter((x) => popts.params[x.param] !== undefined).map((x) => selectReport(x, view, popts, blocks)),
        ...(opts['check-comparison'] ? [comparisonReport(blocks)] : []),
        ...(opts['check-missing'] ? [missingReport(blocks)] : []),
        ...blocks.filter(({ block }) => block.checks.order).map(({ block }) => ({
            filter: 'order-by', asked: `${block.checks.order.field}:${block.checks.order.dir}`, rule: 'returned rows are in that order', rows_checked: block.checks.order.checked,
            verdict: block.checks.order.sorted === true ? 'verified' : block.checks.order.sorted === false ? 'failed' : 'unverified', ...(block.checks.order.unverified ? { why: block.checks.order.unverified } : {}),
        })),
    ];
    return {
        result: {
            site: p.site.id, command, view: view.name, label: view.label, page: view.page, date, filtersChecked,
            complete: problems.length === 0 && incomplete.length === 0, problems, incomplete,
            semantics: SEMANTICS,
            sections,
            withheld: withheld.map(({ section, block }) => ({ section, ...(block.blockKey ? { blockKey: block.blockKey } : { endpoint: block.endpoint }), count: block.rowsWithheld.count })),
            gaps: view.gaps,
        },
        sensitive: returned,
    };
}
