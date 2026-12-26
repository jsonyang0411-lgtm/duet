// `reviews`: 商品 / 评价管理 (/app-item/comment/analysis; frontend ark-app-item, src/ark/reviews.mjs). Read only: the four pending cards, the counts behind the quick filters, the two data
// blocks the page shows (近90天评价, 近30天晒单) and the review list with the page's filters. Nothing is replied to, appealed, pinned or selected; the review text and images are not
// returned without --raw.

import { XhsError, usageError } from '../errors.mjs';
import { checkDate } from '../dates.mjs';
import { checkFieldFilter, filterEntry, settle, unverifiedRow } from '../filter-report.mjs';
import {
    APPEALS, BLOCKS, CONTENTS, LEVELS, PATHS, REPLIES, REVIEW_APP, REVIEW_PAGE_DEFAULT, REVIEW_PAGE_MAX, STARS, crossChecks, listBody, listOrder, readCounts, readOverview,
    readReviewBlock, readReviewList, reviewWindow,
} from '../ark/reviews.mjs';
import { readPlatform } from '../platform.mjs';
import { readBlocks } from './data-read.mjs';
import { PAGE_HELP, PAGE_OPTIONS, PAGING_HELP, PAGING_OPTIONS, listOption, noteIncomplete, pagingOptions, rawWarning, readPages, req, withPage } from './named.mjs';

const VIEWS = ['overview', 'list', 'all'];
export const options = {
    ...PAGE_OPTIONS, ...PAGING_OPTIONS, view: { type: 'string' }, level: { type: 'list' }, content: { type: 'list' }, reply: { type: 'list' }, appeal: { type: 'list' }, 'sku-score': { type: 'list' },
    'logistics-score': { type: 'list' }, 'service-score': { type: 'list' }, from: { type: 'string' }, to: { type: 'string' }, search: { type: 'string' }, raw: { type: 'boolean' },
};

export const help = `xhs reviews — 商品 / 评价管理 (read only)

  --view <v>             overview (cards, counts, data blocks) | list (the reviews) | all (default)
  --level <l,l>          ${Object.keys(LEVELS).join(' | ')}   (差评 / 中评 / 好评)
  --content <c,c>        ${Object.keys(CONTENTS).join(' | ')}   (有图 / 有文; both = the page's 有图有文, counted by the platform as "image or text")
  --reply <r>            ${Object.keys(REPLIES).join(' | ')}
  --appeal <a>           ${Object.keys(APPEALS).join(' | ')}   (未申诉 / 申诉中 / 申诉失败)
  --sku-score / --logistics-score / --service-score <n,n>   stars ${STARS.join(', ')}
  --from / --to          YYYY-MM-DD, whole days in Beijing time (the platform's window is [start, end) in milliseconds)
  --search <text>        an order id or an item id (whole), item-name terms, a variant value
  --raw                  the rows as the platform sends them — the review text and images — marks the result sensitive
${PAGING_HELP.replace('(default 20)', `(default ${REVIEW_PAGE_DEFAULT}, as the page; at most ${REVIEW_PAGE_MAX}, the platform's own cap is not established)`)}${PAGE_HELP}
Scores are stars (1..5); price is 分 (as the platform sends it; the order's 元 × 100); times are Beijing time. The cards, counts and blocks are the page's: each card carries the platform's own
definition of what it counts. Filters are snake_case on the wire — the camelCase the page's code uses is silently ignored — so each filter is held to the rows: a score, a content kind and the
window are checked row by row; a level, a reply state and an appeal state are not on the row, so they are checked against the platform's own count when alone (partial), or unchecked.
Nothing is replied to, appealed, pinned or selected.
`;

/** --sku-score 5,4 → [5, 4], each one of `allowed`. */
function toNumbers(name, values, allowed) {
    const out = [];
    for (const v of values) {
        const n = /^\d+$/.test(v) ? Number(v) : NaN;
        if (!allowed.includes(n)) throw usageError(`--${name} ${v} is not one of ${allowed.join(', ')}`);
        out.push(n);
    }
    return [...new Set(out)];
}
/** --level good,bad → [3, 1] through the page's table. */
function toCodes(name, values, table) {
    const out = [];
    for (const v of values) {
        if (!Object.hasOwn(table, v)) throw usageError(`--${name} ${v} is not one of ${Object.keys(table).join(', ')}`);
        out.push(table[v]);
    }
    return [...new Set(out)];
}

/** The filters from the options, checked before anything is sent. */
export function parseFilters(opts) {
    const f = {
        levels: toCodes('level', listOption(opts.level), LEVELS), contents: toCodes('content', listOption(opts.content), CONTENTS), replies: toCodes('reply', listOption(opts.reply), REPLIES),
        appeals: toCodes('appeal', listOption(opts.appeal), APPEALS), skuScores: toNumbers('sku-score', listOption(opts['sku-score']), STARS),
        logisticsScores: toNumbers('logistics-score', listOption(opts['logistics-score']), STARS), serviceScores: toNumbers('service-score', listOption(opts['service-score']), STARS),
    };
    if (opts.search !== undefined) {
        const text = String(opts.search).trim();
        if (!text) throw usageError('--search needs a text');
        f.search = text;
    }
    if (opts.from !== undefined) checkDate('--from', opts.from);
    if (opts.to !== undefined) checkDate('--to', opts.to);
    if (opts.from && opts.to && opts.to < opts.from) throw usageError('--to is before --from');
    Object.assign(f, reviewWindow(opts.from, opts.to), { from: opts.from, to: opts.to });
    return f;
}
const activeNames = (f) => ['levels', 'contents', 'replies', 'appeals', 'skuScores', 'logisticsScores', 'serviceScores', 'search', 'start', 'end'].filter((k) => (Array.isArray(f[k]) ? f[k].length : f[k] !== undefined));
const CLI_NAMES = { levels: 'level', contents: 'content', replies: 'reply', appeals: 'appeal', skuScores: 'sku-score', logisticsScores: 'logistics-score', serviceScores: 'service-score', search: 'search', start: 'window', end: 'window' };

/**
 * What each filter came to on the rows. Scores, content and the window are on the row and are held to it (a row that does not satisfy one means the platform did not apply it: an error,
 * not a shorter list). The level, reply and appeal states are not on the row: alone, the list's total is held to the platform's own count for them (partial evidence, said so); with
 * other filters, or for the appeal state, there is nothing to hold them to. The search matches by rules this tool can only partly see.
 */
export function reviewFiltersChecked({ rows, filters, total, counts }) {
    const out = [];
    const active = new Set(activeNames(filters).map((k) => CLI_NAMES[k]));
    const alone = active.size === 1;
    for (const [flag, name, field] of [['skuScores', 'sku-score', 'sku'], ['logisticsScores', 'logistics-score', 'logistics'], ['serviceScores', 'service-score', 'service']]) {
        if (!filters[flag]?.length) continue;
        out.push(checkFieldFilter(rows.map((r) => ({ v: r.scores[field] })), {
            filter: name, asked: filters[flag].join(','), rule: `the row's ${field} score is one of those asked`, field: 'v', holds: (v) => filters[flag].includes(v), describe: `${field} score in ${filters[flag].join(',')}`,
        }));
    }
    if (filters.contents?.length) {
        const both = filters.contents.length > 1;
        const wantImage = filters.contents.includes(CONTENTS.image);
        const e = filterEntry('content', filters.contents.join(','), both ? 'the row has an image or a text (the platform counts 有图有文 as "image or text"; whether the filter means "and" is not established)' : wantImage ? 'the row has an image' : 'the row has a text', both ? 'partial' : 'exact');
        for (const r of rows) {
            const has = both ? r.images.count > 0 || r.text.length > 0 : wantImage ? r.images.count > 0 : r.text.length > 0;
            if (!has) throw new XhsError('SCHEMA_MISMATCH', `the review list returned a row without ${both ? 'an image or a text' : wantImage ? 'an image' : 'a text'} for --content ${filters.contents.join(',')}; the platform did not apply that filter`, { hint: 'Nothing was returned.' });
            e.rows_checked += 1;
        }
        out.push(settle(e, rows.length));
    }
    if (filters.start !== undefined || filters.end !== undefined) {
        const e = filterEntry('window', `${filters.from ?? '…'}..${filters.to ?? '…'}`, 'the row\'s time T satisfies start <= T <= end (the platform compares milliseconds in [start, end); T is rounded to the second)');
        for (const r of rows) {
            if ((filters.start !== undefined && r.createdTs < filters.start) || (filters.end !== undefined && r.createdTs > filters.end)) {
                throw new XhsError('SCHEMA_MISMATCH', `the review list returned a review of ${r.createdAt}, outside the window asked: the platform did not apply it`, { hint: 'Nothing was returned.' });
            }
            e.rows_checked += 1;
        }
        out.push(settle(e, rows.length));
    }
    const byCount = (name, asked, rule, expected) => {
        const e = filterEntry(name, asked, rule, 'partial');
        const detail = alone ? 'the row carries no field this filter can be held to' : 'the row carries no field this filter can be held to, and with other filters the platform\'s count for this one alone cannot be compared with the total';
        for (let i = 0; i < rows.length; i += 1) unverifiedRow(e, 'no_row_check', detail);
        settle(e, rows.length);
        if (alone && typeof expected === 'number' && typeof total === 'number') {
            e.totalCheck = { platformCount: expected, listTotal: total, agree: expected === total };
            if (e.totalCheck.agree) e.verdict = 'partial';
        }
        out.push(e);
    };
    if (filters.levels?.length) byCount('level', filters.levels.join(','), 'the list total equals the platform\'s own count for the level(s); the row carries no level', counts ? filters.levels.reduce((a, l) => a + counts.level[{ 1: 'bad', 2: 'middle', 3: 'good' }[l]], 0) : undefined);
    if (filters.replies?.length) byCount('reply', filters.replies.join(','), 'the list total equals the platform\'s own count for the reply state(s); the row carries no reply state', counts ? filters.replies.reduce((a, r) => a + counts.reply[r === REPLIES.replied ? 'replied' : 'unreplied'], 0) : undefined);
    if (filters.appeals?.length) byCount('appeal', filters.appeals.join(','), 'no count and no row field to hold the appeal state to', undefined);
    if (filters.contents?.length && alone) {
        const e = out.find((x) => x.filter === 'content');
        const expected = filters.contents.length > 1 ? counts?.content.imageOrText : filters.contents[0] === CONTENTS.image ? counts?.content.image : counts?.content.text;
        if (e && typeof expected === 'number') { e.totalCheck = { platformCount: expected, listTotal: total, agree: expected === total }; }
    }
    if (filters.search) {
        const needle = filters.search.toLowerCase();
        const e = filterEntry('search', filters.search, 'the text is the row\'s order id or item id, or is in its item name or a variant value (the platform also searches name terms, which this tool cannot reproduce)', 'partial');
        for (const r of rows) {
            const s = r.sku;
            const hit = s.orderId === filters.search || s.itemId === filters.search || s.name.toLowerCase().includes(needle) || (s.variants ?? []).some((v) => String(v.value ?? '').toLowerCase().includes(needle));
            if (hit) e.rows_checked += 1;
            else unverifiedRow(e, 'no_row_check', 'the text is in none of the fields visible here (the platform matches name terms)');
        }
        out.push(settle(e, rows.length));
    }
    return out;
}

export async function run(opts, ctx) {
    const view = String(opts.view ?? 'all');
    if (!VIEWS.includes(view)) throw usageError(`--view must be one of ${VIEWS.join(' | ')} (got "${view}")`);
    const filters = parseFilters(opts);
    const filtered = activeNames(filters).length > 0;
    if (view === 'overview' && filtered) throw usageError('the filters are for the list: use --view list or all');
    const { pageSize, maxPages } = pagingOptions(opts, { defaultSize: REVIEW_PAGE_DEFAULT, maxSize: REVIEW_PAGE_MAX });
    const raw = Boolean(opts.raw);
    const wantOverview = view !== 'list';
    const wantList = view !== 'overview';
    return withPage(opts, ctx, async ({ site, t, timeoutMs }) => {
        const post = async (path, body) => (await readPlatform(t, req(site, path, { method: 'POST', body }), { timeoutMs, app: REVIEW_APP })).data;
        const problems = [];
        const result = { site: site.id, view };
        let counts = null;
        let overview = null;
        let comments = null;
        let share = null;
        // the platform's own counts are what a level, a reply state or a content filter can be held to: read them for the list too when one of those is asked
        const needCounts = wantOverview || Boolean(filters.levels?.length || filters.replies?.length || filters.contents?.length);
        if (wantOverview) overview = readOverview(await post(PATHS.overview, {}));
        if (needCounts) counts = readCounts(await post(PATHS.counts, { source: 0 }));
        if (wantOverview) {
            const read = async (spec) => readReviewBlock((await readBlocks({ site, t, timeoutMs }, [{ blockKey: spec.blockKey, filterMap: { dateType: spec.dateType } }], { app: REVIEW_APP, typed: false }))[0], spec);
            comments = await read(BLOCKS.comments);
            share = await read(BLOCKS.share);
            problems.push(...overview.problems);
            result.overview = {
                pending: overview.cards, ...(overview.extraCards.length ? { extraCards: overview.extraCards } : {}), counts, blocks: { comments, share },
            };
        }
        let rows = [];
        let listTotal = null;
        let listComplete = false;
        if (wantList) {
            const pages = [];
            const r = await readPages({
                name: '评价', pageSize, maxPages, rowKey: (row) => row.reviewId,
                readPage: async (page) => { const x = readReviewList(await post(PATHS.list, listBody({ page, size: pageSize, filters })), { raw }); pages.push(x); return { list: x.rows, total: x.total }; },
            });
            noteIncomplete(ctx, '评价', r);
            rows = r.rows;
            listTotal = r.total;
            listComplete = r.complete && !filtered;
            problems.push(...pages.flatMap((x) => x.problems), ...listOrder(rows));
            const withheld = [...new Set(pages.flatMap((x) => x.withheld))].sort();
            result.reviews = {
                total: r.total, read: r.read, complete: r.complete, rows, ...(withheld.length ? { withheld } : {}),
                filtersChecked: reviewFiltersChecked({ rows, filters, total: r.total, counts }),
                ...(counts && !wantOverview ? { platformCounts: counts } : {}),
            };
            if (raw && rows.length) rawWarning(ctx, 'the reviews as the platform sends them, with their text and images');
        }
        const crosses = crossChecks({
            counts, listTotal: wantList && !filtered ? listTotal : null, rows, complete: listComplete, comments, share, overview, statisticsDate: comments?.statisticsDate ?? null,
        });
        problems.push(...crosses.problems);
        for (const e of result.reviews?.filtersChecked ?? []) if (e.totalCheck && !e.totalCheck.agree) problems.push(`--${e.filter}: the list total (${e.totalCheck.listTotal}) is not the platform's own count (${e.totalCheck.platformCount})`);
        result.window = wantList && (filters.start !== undefined || filters.end !== undefined) ? { startTs: filters.start ?? null, endTs: filters.end ?? null, from: filters.from ?? null, to: filters.to ?? null, timezone: 'Asia/Shanghai', end: 'exclusive' } : null;
        result.checks = crosses.checks;
        result.problems = problems;
        result.complete = problems.length === 0 && (wantList ? result.reviews.complete : true);
        result.units = {
            scores: 'stars, 1..5', price: '分 (sku.price as the platform sends it: 100 × the order line\'s 元 price, 2 of 2 checked)', times: 'Beijing time (the platform sends Unix seconds)',
            counts: 'reviews; the share block\'s noteRate / otherRate values are COUNTS of order lines with / without a note (shares + non-shares = payCnt) although their names say rate',
        };
        result.notes = [
            'the cards are per the platform\'s own definitions (carried on each card); the quick-filter counts are over the whole list, the comment block over 90 days, the share block over 30 days',
            'the row carries no reviewer identity; the review text and images are not returned without --raw',
        ];
        return { result, sensitive: raw && rows.length > 0 };
    });
}
