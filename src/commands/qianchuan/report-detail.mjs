// `qianchuan report-detail`: report views beyond the 13 of `qianchuan report` (QC-15) — the 人群画像 (audience) charts and the 素材分析 (material) top list of the 数据概览 page, one
// named view per request the page sends. Same answer family and same request layer as `report` (its header explains the stats shape, the cells and the empty forms); this command
// reuses that file's checkers (statsPage / projectRow / metricCell) and only adds the views:
//   audience-eight     人群画像 · 八大人群   crowd_analysis_basic_chart_ad   dimensions eight_audience               (captured: 9 rows)
//   audience-category  人群画像 · 分类       crowd_analysis_basic_chart_ad   dimensions tag_type, audience_category, category_type   (captured: 43 rows)
//   material-video     素材分析 · 视频消耗前 3   material_analyse_live        dimensions material_id / title / video url / cover image   (captured: the EMPTY form only, StatsData {})
// Each is POST /ad/api/data/v1/common/statQuery?reqFrom=<the page's tag>&aavid&gfversion with the captured body MINUS `refer` and `CruxHints` (see "What is NOT sent"; 2026-09-28, the 数据概览
// page, reqFrom overview_big8 / overview_category / overview_video): DataSetKey, Dimensions, Metrics, StartTime / EndTime (the page's default window: the 7 days ending yesterday, EndTime 23:59:59), Filters (IN conditions, Operator 7),
// OrderBy (show_cnt / stat_cost descending), and — material-video only — PageParams { Offset 0, Limit 3 }, then aavid as the last key. The key order INSIDE an OrderBy element is each
// capture's own (checked 2026-09-30 against the three captured bodies): overview_big8 and overview_category carry `{ Field, Type }`, overview_video carries `{ Type, Field }` — the views
// below copy that, view by view (the download-task export is another builder, `{ Type, Field }`: report-common.mjs). What is NOT sent, and why (deliberate differences
// from the captured requests): the page's `refer` log string ("ecp,<frame id>,<module id>,<dataset>": ids of the page's own module configuration, see `report`; --refer passes one
// through verbatim) and, for audience-category, `CruxHints { "planner.padding_fields": … }` — a padding hint listing 76 audience-category ids that makes the platform return empty
// categories as zero rows. Without it the answer may hold fewer rows than the page shows; whether the platform needs `refer` for these datasets is unverified.
// The filter values are the ones captured: pricing_category 2, marketing filter none; audience-category category_type 2 / tag_type 0 (what those codes mean is not shown by any code
// found: they are sent as captured and NOT offered as options); material-video material_type 3.
//
// GRADE, SAID PLAINLY: the ANSWER family of the two audience views is captured with rows (9 and 43), but the REQUEST BODY of this command is not the captured one: it leaves out `refer` (all three
// views) and, for audience-category, `CruxHints` — the capture's 43 rows were padded with zero-impression categories by that hint, and the answer to the body sent here has never been seen. So
// the evidence is 'answer family seen with rows', not 'request identical'; for audience-category `complete` is null (the platform's count is of THIS unpadded request: "complete" would claim
// every category the page shows) and the result's note says categories without impressions may be missing.
// Answer contract (seen 2026-09-28): the stats answer of `report` — data.StatsData { Rows [{ Dimensions { <dim>: { Value, ValueStr } }, Metrics { <metric>: { Value, ValueStr } }, Fields }], Totals,
// TotalCount "<n>" }. Both audience answers: every row unique by its dimensions, every metric cell's Value equal to the number in its ValueStr (a plain count / index, no percent sign, no
// thousands separator), no comparison block, Totals with both metrics. Units: show_cnt is a count of shows; show_convert_tgi is a TGI index (target-group index; 100 is neutral in the usual
// definition — not verified against the page); stat_cost is the platform's number in the unit of its own text (see `report`: no 1/100000 factor in these answers). The dimension text of
// eight_audience / tag_type / category_type is the page's own label (Chinese); the meaning of the codes behind it is not derived. NOT SEEN: material-video with rows, audience answers for an
// account without impressions, a second page. The HTTP form has not been sampled.

import { DyError, usageError } from '../../errors.mjs';
import { beijingDate, dateOption } from '../../read.mjs';
import { readJson } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { makeTransport } from '../request-options.mjs';
import { ACCOUNT_HELP, ACCOUNT_OPTIONS, accountQuery, checkAccountOption, qianchuanContext } from './common.mjs';
import { projectRow, statsPage } from './report.mjs';

const STAT = '/ad/api/data/v1/common/statQuery';
const cond = (Field, ...Values) => ({ Field, Operator: 7, Values });

/**
 * The views. label; page (the capture the request came from); reqFrom (the page's tag); dataSetKey; dimensions; metrics; filters(aavid) in the captured order; orderBy as captured;
 * pageParams (fixed, as the page sends); keyDims (the dimensions that identify a row, for duplicate detection); evidence 'rows' | 'empty'.
 */
export const VIEWS = Object.freeze({
    'audience-eight': {
        label: '人群画像 · 八大人群（近 7 天）', page: 'data-overview', reqFrom: 'overview_big8', dataSetKey: 'crowd_analysis_basic_chart_ad', dimensions: ['eight_audience'],
        metrics: ['show_cnt', 'show_convert_tgi'], filters: (aavid) => [cond('pricing_category', '2'), cond('advertiser_id', aavid)], orderBy: [{ Field: 'show_cnt', Type: 2 }],
        keyDims: ['eight_audience'], evidence: 'rows', compare: false,
    },
    'audience-category': {
        label: '人群画像 · 分类（近 7 天）', page: 'data-overview', reqFrom: 'overview_category', dataSetKey: 'crowd_analysis_basic_chart_ad', dimensions: ['tag_type', 'audience_category', 'category_type'],
        metrics: ['show_cnt', 'show_convert_tgi'],
        filters: (aavid) => [cond('category_type', '2'), cond('tag_type', '0'), cond('pricing_category', '2'), cond('advertiser_id', aavid)], orderBy: [{ Field: 'show_cnt', Type: 2 }],
        keyDims: ['tag_type', 'audience_category', 'category_type'], evidence: 'rows', compare: false, unpadded: true,
        evidenceText: 'answer family seen with rows 2026-09-28 (the BODY differs from the capture: it leaves out the CruxHints padding and the refer the captured request carried, so the answer to this body has not been seen)',
        note: 'the page also sends CruxHints (a padding list of 76 audience-category ids) so that categories without impressions come back as zero rows; this view does not: it may return fewer rows than the page shows, so complete is null (unknown) — categories without impressions may be missing',
    },
    'material-video': {
        label: '素材分析 · 视频消耗前 3（近 7 天）', page: 'data-overview', reqFrom: 'overview_video', dataSetKey: 'material_analyse_live',
        dimensions: ['material_id', 'material_title', 'material_video_url', 'material_video_cover_image'], metrics: ['stat_cost'],
        filters: (aavid) => [cond('pricing_category', '2'), cond('material_type', '3'), cond('advertiser_id', aavid)], orderBy: [{ Type: 2, Field: 'stat_cost' }],
        pageParams: { Offset: 0, Limit: 3 }, keyDims: ['material_id'], evidence: 'empty', compare: false,
        note: 'only the EMPTY answer (StatsData {}) was ever captured: a row\'s dimension cells are read as the other views\' are, and nothing else about them is known; the top 3 is the page\'s own limit',
    },
});

const EVIDENCE = { rows: 'rows seen 2026-09-28', empty: 'empty answer only (2026-09-28)' };
/** The evidence text of a view: its own when it says something the generic one does not (a body that differs from the capture), else the generic one. */
const evidenceOf = (view) => view.evidenceText ?? EVIDENCE[view.evidence];

export const options = { view: { type: 'string' }, start: { type: 'string' }, end: { type: 'string' }, refer: { type: 'string' }, raw: { type: 'boolean' }, ...ACCOUNT_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

const viewLines = Object.entries(VIEWS).map(([name, v]) => `    ${name.padEnd(19)}${v.label}  [${evidenceOf(v)}${v.note ? ', see the note below' : ''}]`).join('\n');
const noteLines = Object.entries(VIEWS).filter(([, v]) => v.note).map(([name, v]) => `  ${name}: ${v.note}`).join('\n');

export const help = `dy qianchuan report-detail — audience and material views of the 数据概览 page, beyond the 13 of qianchuan report (read only)

  --view <v>           required; one of:
${viewLines}
  --start <date>       window start, YYYY-MM-DD (default: 6 days before --end)
  --end <date>         window end (default: yesterday, Beijing time, as the page's 近 7 天; not after today); the request ends at 23:59:59
  --refer <s>          the page's own "refer" log string (ecp,<frame id>,<module id>,<dataset>), passed through verbatim; not sent by default (as in qianchuan report)
${ACCOUNT_HELP}  --raw                keep the platform's rows and Totals row as sent instead of the projection
  --no-open            do not open a background tab when no 千川 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

One request per run: POST /ad/api/data/v1/common/statQuery with the page's body (its own filters and ordering; the page's refer and CruxHints are not sent). Every row carries its dimensions
(value + the page's text) and metrics ({ value, text }; a "-" is null, a real zero stays 0); totals is the platform's Totals row; total is its TotalCount and complete is true only when the
platform reported it and every one of those rows is here (material-video is the page's top 3: total may be larger); complete is null for audience-category (its body lacks the page's
CruxHints padding, so the count is of an unpadded request and categories without impressions may be missing). StatsData {} (no keys) counts nothing: no rows, total null, complete
false. show_cnt is a count, show_convert_tgi an index; the meaning of the codes behind the dimension texts is not derived.

Notes on single views:
${noteLines}
`;

/** The window of one request: "<start> 00:00:00" to "<end> 23:59:59" (the page's 近 7 天 ends yesterday). */
export function detailWindow(opts, nowMs) {
    const today = beijingDate(0, nowMs);
    const yesterday = beijingDate(-1, nowMs);
    const end = dateOption(opts, 'end', yesterday);
    if (end > today) throw usageError(`--end ${end} is after today (${today}, Beijing time)`);
    const shift = (date, days) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86400e3).toISOString().slice(0, 10);
    const start = dateOption(opts, 'start', shift(end, -6));
    if (start > end) throw usageError(`--start ${start} is after --end ${end}`);
    return { start: `${start} 00:00:00`, end: `${end} 23:59:59` };
}

/** The statQuery body of one view, in the captured key order (the page's `refer`, when passed, sits after EndTime as it does in the page's own body). */
export function detailBody(view, { aavid, window, refer = null }) {
    return {
        DataSetKey: view.dataSetKey, Dimensions: [...view.dimensions], Metrics: [...view.metrics], StartTime: window.start, EndTime: window.end,
        ...(refer ? { refer } : {}),
        Filters: { ConditionRelationshipType: 1, Conditions: view.filters(aavid) },
        OrderBy: view.orderBy.map((o) => ({ ...o })),
        ...(view.pageParams ? { PageParams: { ...view.pageParams } } : {}),
        aavid,
    };
}

function validateOptions(opts) {
    checkAccountOption(opts);
    if (opts.view === undefined || opts.view === '') throw usageError('--view is required', `Views: ${Object.keys(VIEWS).join(', ')}.`);
    if (!Object.hasOwn(VIEWS, opts.view)) throw usageError(`unknown --view "${String(opts.view).slice(0, 40)}"`, `Views: ${Object.keys(VIEWS).join(', ')}.`);
    if (opts.refer !== undefined && !/^[\x21-\x7e]{1,200}$/.test(opts.refer)) throw usageError('--refer must be a string of printable characters without spaces (at most 200), as the page builds it');
    return VIEWS[opts.view];
}

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    const view = validateOptions(opts);
    const window = detailWindow(opts, (ctx.now ?? Date.now)());
    const t = await makeTransport(site, opts, ctx);
    try {
        const account = await qianchuanContext(t, opts);
        const what = view.label;
        const request = buildRequest({
            site, path: STAT, method: 'POST', query: { reqFrom: view.reqFrom, ...accountQuery(account) },
            body: detailBody(view, { aavid: account.aavid, window, refer: opts.refer ?? null }),
        });
        const answer = statsPage(await readJson(t, site, request, { what }), view, what);
        // Two rows with the same dimensions would mean the listing shifted or the answer is not a set: never a "complete" one.
        const keys = answer.rows.map((row) => view.keyDims.map((d) => row.Dimensions[d].Value).join('\u0000'));
        if (new Set(keys).size !== keys.length) throw new DyError('SCHEMA_MISMATCH', `${what}: two rows carry the same ${view.keyDims.join(' / ')}; the answer's shape is not the one this command was built on`);
        const rows = opts.raw ? answer.rows : answer.rows.map((row) => projectRow(row, view, what));
        return {
            result: {
                site: site.id, command: 'report-detail', view: opts.view, label: view.label, endpoint: `POST ${STAT}`, reqFrom: view.reqFrom, dataSetKey: view.dataSetKey,
                dimensions: view.dimensions, metrics: view.metrics, window, evidence: evidenceOf(view), note: view.note ?? null,
                // null (unknown) for a view whose request lacks the page's padding: the count says what THIS request counted, not that every category the page shows is here
                total: answer.total, returned: rows.length, pages: 1, complete: view.unpadded ? null : answer.total !== null && answer.total === rows.length, empty: rows.length === 0,
                rows, totals: opts.raw ? answer.totalsRaw : answer.totals,
            },
        };
    } finally {
        t.close();
    }
}
