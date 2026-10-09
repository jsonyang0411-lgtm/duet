// `buyin data-user`: the 数据 › 用户数据 page (用户资产) — summary cards (潜客 / 新客 / 老客), seven-day trends, and the author ranking
// by 潜客数 (function BY-13).
//
// Same requests the page (/dashboard/data/user-assets) sends (captured 2026-09-28, both answers non-empty, HTTP 200, code 0):
//   summary  GET /pc/api/operation/getUserAssetData?media_type=0&time_range=2&trend_type=1,2
//   authors  GET /pc/api/operation/getUserAssetList?media_type=0&time_range=2&trend_type=
// The list request carries an EMPTY trend_type: the page builds it from the plain data request (getListReq = getDataReq, trend_type
// ""), the summary request from the trend request (trend_type "1,2"). The page SDK adds a_bogus / verifyFp / fp; 百应 enforces the
// page signature on most endpoints and whether these two accept an unsigned request over HTTP has not been tried (an empty 200
// is reported as SCHEMA_MISMATCH).
//
// Only the values the captured requests carried are offered: media_type 0 (the page's 全部 option; the page's titles also exist per
// 直播 / 视频 / 图文, whose codes were not captured), time_range 2 (the page's default 近7天; no other window's code was captured), trend_type 1,2 (the default trend selection: 潜客数 and 新客数).
//
// Answer contract (seen 2026-09-28): the summary answer of data-common.mjs (cards, types 1–3: 潜客数, 新客数, 老客数, no unit; trends;
// period — on this endpoint the first end was one day before the first trend day); the author ranking { data: { author_list:
// [row…] }, total: 0 } with total not a row count. Row: author_info { name, avatar, level, category, area, uid }, potential_user_cnt,
// new_user_cnt, loyal_user_cnt — the page titles them 潜客数 / 新客数 / 老客数 per media type and numbers the rows by position
// (潜客数排名). They are digit strings, passed on as sent. The rows had no data_visible_status key. Nothing is converted.
//
// Row contract (authors; SCHEMA_MISMATCH, never a null, when it is not met): the 3 captured rows carried, on all of them, author_info
// with name, level, category, area and a non-empty uid, and the columns potential_user_cnt, new_user_cnt and loyal_user_cnt; each
// column must exist as a key on every row ("" and null are values).

import { readJson } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { TIME_RANGE, authorOf, authorPage, blankToNull, rankingResult, summaryOf, viewOption } from './data-common.mjs';

export const VIEWS = Object.freeze(['summary', 'authors', 'all']);

export const SUMMARY = Object.freeze({ path: '/pc/api/operation/getUserAssetData', query: { media_type: '0', time_range: TIME_RANGE.code, trend_type: '1,2' } });
export const AUTHORS = Object.freeze({ path: '/pc/api/operation/getUserAssetList', query: { media_type: '0', time_range: TIME_RANGE.code, trend_type: '' } });

/** The columns every captured author row carried (author_info is checked by authorPage). */
const AUTHOR_ROW = Object.freeze({ keys: ['potential_user_cnt', 'new_user_cnt', 'loyal_user_cnt'] });

export const options = { view: { type: 'string' }, raw: { type: 'boolean' }, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy buyin data-user — 数据 › 用户数据: summary cards, trends and the author ranking by 潜客数 (read only)

  --view <v>           summary | authors | all (default all: two requests, one per endpoint)
  --raw                keep the platform's whole answer for each section
  --no-open            do not open a background tab when no 百应 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

The window is the page's default 近7天 (time_range 2) for the page's 全部 media option (media_type 0); no other window or media
type is offered because no other code was captured. summary: cards { type, name, value, unit, change, rise, hover } (潜客数, 新客数, 老客数 — display strings, not
converted); trends per trend type (the platform sends the last day first); period is the platform's own (its first end is one day
before the first trend day on this endpoint). authors: the ranking as sent (rank = position): potentialUserCnt, newUserCnt,
loyalUserCnt (the platform's digit strings). complete is null: the endpoint takes no paging parameter and its total field is 0
even next to rows, so it is reported as reportedTotal, never as a count.
A row that lacks one of those three columns (or author_info's name / level / category / area) is SCHEMA_MISMATCH, never a null.
An empty authors list means "no rows for this window and media type" — not that the shop has no cooperation. Not verified: other
windows, media types and trend types, and the HTTP form (an empty 200 is reported as SCHEMA_MISMATCH).
`;

/** One row of the 潜客数 ranking, projected (the avatar picture URL is left out). */
export function userAuthorRow(r) {
    return {
        ...authorOf(r.author_info),
        potentialUserCnt: blankToNull(r.potential_user_cnt),
        newUserCnt: blankToNull(r.new_user_cnt),
        loyalUserCnt: blankToNull(r.loyal_user_cnt),
    };
}

export async function run(opts, ctx) {
    const site = SITES.buyin;
    const view = viewOption(opts, VIEWS, 'all');
    const t = await makeTransport(site, opts, ctx);
    try {
        const result = { site: site.id, command: 'data-user', view, timeRange: TIME_RANGE, requests: {} };
        if (view !== 'authors') {
            const what = '用户数据 summary';
            const json = await readJson(t, site, buildRequest({ site, path: SUMMARY.path, query: SUMMARY.query }), { what });
            const { period, ...summary } = summaryOf(json, what);
            result.requests.summary = SUMMARY.query;
            result.period = period;
            result.summary = opts.raw ? { response: json } : summary;
        }
        if (view !== 'summary') {
            const what = '用户数据 authors';
            const json = await readJson(t, site, buildRequest({ site, path: AUTHORS.path, query: AUTHORS.query }), { what });
            const page = authorPage(json, what, AUTHOR_ROW);
            result.requests.authors = AUTHORS.query;
            result.authors = rankingResult(page, userAuthorRow, opts.raw);
        }
        return { result };
    } finally {
        t.close();
    }
}
