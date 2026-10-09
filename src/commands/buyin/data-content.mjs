// `buyin data-content`: the 数据 › 内容数据 page (内容资产) — summary cards, seven-day trends, and the author ranking by
// 成交金额 with the cooperation content counts (function BY-13).
//
// Same requests the page (/dashboard/data/content-assets) sends (captured 2026-09-28, both answers non-empty, HTTP 200, code 0):
//   summary  GET /pc/api/operation/getContentAssetData?media_type=0&time_range=2&trend_type=1,2
//   authors  GET /pc/api/operation/getContentAssetList?media_type=0&time_range=2&trend_type=1,2&type=1
// The page SDK adds a_bogus / verifyFp / fp; 百应 enforces the page signature on most endpoints and whether these two accept an
// unsigned request over HTTP has not been tried (an empty 200 is reported as SCHEMA_MISMATCH).
//
// Only the values the captured requests carried are offered: media_type 0 (the page's 全部 option; its radio also has 直播 / 视频 /
// 图文, whose codes were not captured), time_range 2 (the page's default 近7天; no other window's code was captured), trend_type 1,2 (the default: 合作达人总数 and 合作内容总数) and type 1 = the 达人明细 list. The page's
// ContentAssetListType has three lists — Author (answered in author_list), Content (content_list) and Product (product_list),
// tabs 达人明细 / 内容明细 / 商品明细 — of which only the author list was captured, so the other two are not offered.
//
// Answer contract (seen 2026-09-28): the summary answer of data-common.mjs; cards (types 1–6 in the capture: 合作达人总数, 合作内容总数,
// 总种草人数, 总成交金额, 总退款金额, 预计总佣金支出) are display strings with the platform's unit ("万", "元" or none) and are not
// converted. The author ranking is { data: { author_list: [row…] }, total: 0 } with total not a row count. Row: author_info { name,
// avatar, level, category, area, uid }, pay_order_amount ("￥99.99" or "" when hidden), coop_content_cnt (合作内容总数; the page's tooltip
// splits it into 直播场次 / 视频数 / 图文数 = coop_content_extra.coop_content_cnt_live / _video / _artc_video), interested_user_cnt
// (种草人数), estimated_cos_fee (预计佣金支出, "￥9,999"), data_visible_status (1 and 2 seen; the row with 2 carried "" in
// pay_order_amount and values in the other columns; the page passes it to a "verified" flag for the amount only — the codes' meaning
// is not proven). Rows are numbered by position as the page does (成交金额排名).
//
// Row contract (authors; SCHEMA_MISMATCH, never a null, when it is not met): the 3 captured rows carried, on all of them, author_info
// with name, level, category, area and a non-empty uid; the columns pay_order_amount, coop_content_cnt, interested_user_cnt,
// estimated_cos_fee and data_visible_status; and the object coop_content_extra with coop_content_cnt_live, coop_content_cnt_video and
// coop_content_cnt_artc_video. Each column must exist as a key on every row ("" and null are values), the object must be an object.

import { readJson } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { TIME_RANGE, authorOf, authorPage, blankToNull, partOf, rankingResult, sent, summaryOf, viewOption } from './data-common.mjs';

export const VIEWS = Object.freeze(['summary', 'authors', 'all']);

export const SUMMARY = Object.freeze({ path: '/pc/api/operation/getContentAssetData', query: { media_type: '0', time_range: TIME_RANGE.code, trend_type: '1,2' } });
export const AUTHORS = Object.freeze({ path: '/pc/api/operation/getContentAssetList', query: { media_type: '0', time_range: TIME_RANGE.code, trend_type: '1,2', type: '1' } });

/** The columns every captured author row carried (author_info is checked by authorPage). */
const AUTHOR_ROW = Object.freeze({
    keys: ['pay_order_amount', 'coop_content_cnt', 'interested_user_cnt', 'estimated_cos_fee', 'data_visible_status'],
    objects: { coop_content_extra: { keys: ['coop_content_cnt_live', 'coop_content_cnt_video', 'coop_content_cnt_artc_video'] } },
});

export const options = { view: { type: 'string' }, raw: { type: 'boolean' }, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy buyin data-content — 数据 › 内容数据: summary cards, trends and the author ranking by 成交金额 (read only)

  --view <v>           summary | authors | all (default all: two requests, one per endpoint)
  --raw                keep the platform's whole answer for each section
  --no-open            do not open a background tab when no 百应 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

The window is the page's default 近7天 (time_range 2) for the page's 全部 media option (media_type 0); no other window or media
type is offered because no other code was captured. summary: cards { type, name, value, unit, change, rise, hover } — value is the platform's display string, unit
is what it sent next to it ("万", "元" or none), nothing is converted; trends per trend type (the platform sends the last day
first); period is the platform's own (its first end is one day before the first trend day on this endpoint). authors: the 达人明细
ranking as sent (rank = position): payOrderAmount, coopContentCnt with its live / video / artcVideo split, interestedUserCnt,
estimatedCosFee ("￥" strings as the platform sends them); a hidden amount is null with dataVisibleStatus 2. complete is null: the
endpoint takes no paging parameter and its total field is 0 even next to rows, so it is reported as reportedTotal, never as a count.
A row that lacks a column or the coop_content_extra object that every captured row carried is SCHEMA_MISMATCH, never a null.
An empty authors list means "no rows for this window and media type" — not that the shop has no cooperation. Not verified: other
windows and media types, the 内容明细 and 商品明细 lists (their codes were not captured), and the HTTP form (an empty 200 is
reported as SCHEMA_MISMATCH).
`;

/** One row of the 达人明细 ranking, projected (the avatar picture URL is left out; "" values are null). */
export function contentAuthorRow(r) {
    const extra = partOf(r.coop_content_extra);
    return {
        ...authorOf(r.author_info),
        payOrderAmount: blankToNull(r.pay_order_amount),
        coopContentCnt: blankToNull(r.coop_content_cnt),
        coopContent: extra ? { live: sent(extra.coop_content_cnt_live), video: sent(extra.coop_content_cnt_video), artcVideo: sent(extra.coop_content_cnt_artc_video) } : null,
        interestedUserCnt: blankToNull(r.interested_user_cnt),
        estimatedCosFee: blankToNull(r.estimated_cos_fee),
        dataVisibleStatus: sent(r.data_visible_status),
    };
}

export async function run(opts, ctx) {
    const site = SITES.buyin;
    const view = viewOption(opts, VIEWS, 'all');
    const t = await makeTransport(site, opts, ctx);
    try {
        const result = { site: site.id, command: 'data-content', view, timeRange: TIME_RANGE, requests: {} };
        if (view !== 'authors') {
            const what = '内容数据 summary';
            const json = await readJson(t, site, buildRequest({ site, path: SUMMARY.path, query: SUMMARY.query }), { what });
            const { period, ...summary } = summaryOf(json, what);
            result.requests.summary = SUMMARY.query;
            result.period = period;
            result.summary = opts.raw ? { response: json } : summary;
        }
        if (view !== 'summary') {
            const what = '内容数据 authors';
            const json = await readJson(t, site, buildRequest({ site, path: AUTHORS.path, query: AUTHORS.query }), { what });
            const page = authorPage(json, what, AUTHOR_ROW);
            result.requests.authors = AUTHORS.query;
            result.authors = rankingResult(page, contentAuthorRow, opts.raw);
        }
        return { result };
    } finally {
        t.close();
    }
}
