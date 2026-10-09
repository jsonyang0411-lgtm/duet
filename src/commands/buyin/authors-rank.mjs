// `buyin authors-rank`: the 达人榜 (creator ranking board) of the 百应 ranking page — BY-06.
//
// Same request the ranking page (/dashboard/ranklist/daren, page "ranklist-daren", and the home page's widget)
// sends, captured 2026-09-28: GET /square_pc_api/rank/author/list?rank_type&date_type=2&rank_date=&page_size&page_no.
// 百应 signs it in the page (a_bogus / fp / verifyFp, added by the page transport); the HTTP form is not verified.
// The home widget also sends indus_cate=0; the ranking page itself does not, and this command follows the ranking page.
//
// Answer contract (seen live 2026-09-28, three answers of 20 rows): { st: 0, code: 0, msg: "", log_id, data: {
// rank_date, update_time, start_time, end_time (YYYY-MM-DD), total_num, list: [row…] } }; a row is { rank, rank_diff,
// rank_freq, rank_score, uid, nickname, avatar, fans_num, indus_cate: [name…], institution, is_bind_plaza }. Only page
// one of a board was seen; the board's total_num was 200 for the rank types seen. An empty board has not been seen (an
// empty list is accepted, a missing list is SCHEMA_MISMATCH). A row whose rank is not a whole number or whose uid is not a
// text (both held in every row seen) is SCHEMA_MISMATCH, and so is a page that holds more rows than total_num: the read stops
// at the total, so a total under the rows would end it at once and still call it complete.
//
// Enumerations, from the page's own front-end code (captured bundle 2026-09-28):
// - rank_type: 1 GOODS (带货能力榜), 2 GROWTH (成长达人榜), 3 LIVEHOT (直播热度榜), 4 FANS (粉丝价值榜), 5 CHECKRATIO
//   (结算率榜). When the shop's feature flag show_settle_gmv is on, the page asks 5 in place of 1 and labels 5 「带货能力榜」.
//   Only 1 and 5 were seen in requests (the home widget and the ranking page), so only those two are offered.
// - date_type: 1 DATE (日榜), 2 WEEK (周榜), 3 MONTH (月榜). Only 2 with rank_date "" (the latest week the platform
//   has) was seen, so that is the only combination sent. The industry filter (indus_cate) is not offered either: the
//   ids a non-zero value takes were never seen in a request.
// Field meanings, from the page's table code: rank_diff > 0 is shown with a red mark (capped at "1000+"), < 0 with a green
// mark, 0 as "-" (the arrow direction is an image, not established here, so the sign is passed on as sent); rank_freq
// is 「上榜次数」: for day and week boards the times on the board in the last 30 days (the answer's start_time..end_time
// spans 30 days), for month boards in the last 3 months; rank_score is the board's index (the page's column title is
// 达人带货指数 for type 1) and has no unit; is_bind_plaza false is shown as 「未入驻」 (not settled in 达人广场).
// uid is a long opaque token, not a number and not a stable id: in two captured answers the same creator (same rank,
// nickname, fans and score at the same position) carried a different uid string (common prefix of 7 characters). A row is
// therefore keyed by its rank (unique in a board, 1..total) — never by uid — and uid is only passed on.

import { readJson, readList, rowsField, objectField, totalField, LIST_OPTIONS } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { usageError } from '../../errors.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { arr, bool, keyKinds, num, pagingHelp, pagingOptions, repeatGuard, str, totalCoversRows } from './authors-common.mjs';

export const RANK_TYPES = Object.freeze({ 1: 'GOODS', 5: 'CHECKRATIO' });

export const options = { ...LIST_OPTIONS, 'rank-type': { type: 'string' }, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy buyin authors-rank — the 达人榜 (creator ranking board), latest week (read only)

  --rank-type <n>      1 (default, the 带货能力榜 tab) | 5 (what the page asks instead of 1 when its show_settle_gmv flag is
                       on; the page labels it 带货能力榜, or 结算率榜 without the flag). Only these two were seen in requests.
${pagingHelp({ pageSize: 20, maxPages: 5 })}  --no-open            do not open a background tab when no 百应 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Always the week board (date_type 2) of the latest week, with no industry filter — the only combination seen. Rows are
ranked as the platform sent them: rank, rankDiff (the page shows a red mark for a positive number, a green one for a
negative, "-" for 0), rankFreq (times on the board in the last 30 days), rankScore (the board's index, no unit),
authorUid (an opaque token that differs from answer to answer for the same creator), nickname, fansNum, industries,
institution, isBindPlaza (false = 未入驻达人广场). --page-size is at most 20 (what the page sends); --max-pages defaults
to 5 here, so a bare run is at most 100 rows; total is the platform's total_num (200 for the boards seen). An empty result
means "the board answered no rows", not that nobody is ranked. Page 2 onward and other rank types were not seen; the HTTP
form was not verified.
`;

/** The rows, total and board dates of one answer, checked against the contract above. */
export function rankPage(json, what = '达人榜') {
    const data = objectField(json, 'data', what);
    rowsField(data, 'list', what, { id: 'rank' }); // every row needs its rank (the row key) ...
    const list = rowsField(data, 'list', what, { id: 'uid' }); // ... and its uid
    keyKinds(list, what, { rank: 'int', uid: 'string' }); // the rank is a whole number, the uid a text: seen in every row
    const total = totalField(data, 'total_num', what);
    totalCoversRows(what, list, total);
    return {
        list, total,
        board: { rankDate: str(data.rank_date), updateTime: str(data.update_time), startTime: str(data.start_time), endTime: str(data.end_time) },
    };
}

export function rankRow(r) {
    return {
        rank: num(r.rank),
        rankDiff: num(r.rank_diff),
        rankFreq: num(r.rank_freq),
        rankScore: num(r.rank_score),
        authorUid: r.uid,
        nickname: str(r.nickname),
        fansNum: num(r.fans_num),
        industries: arr(r.indus_cate),
        institution: str(r.institution),
        isBindPlaza: bool(r.is_bind_plaza),
    };
}

export async function run(opts, ctx) {
    const site = SITES.buyin;
    const rankType = opts['rank-type'] ?? '1';
    if (!Object.hasOwn(RANK_TYPES, rankType)) throw usageError(`--rank-type must be 1 or 5 (only those were seen in requests; got "${rankType}")`);
    const paging = pagingOptions(opts, { pageSize: 20, maxPages: 5 });
    const t = await makeTransport(site, opts, ctx);
    const guard = repeatGuard('百应达人榜', (r) => r.rank);
    let board = null;
    try {
        const list = await readList({
            name: '百应达人榜', ...paging, firstPage: 1,
            readPage: async (page, pageSize) => {
                const request = buildRequest({
                    site, path: '/square_pc_api/rank/author/list',
                    query: { rank_type: rankType, date_type: '2', rank_date: '', page_size: String(pageSize), page_no: String(page) },
                });
                const what = `达人榜 page ${page}`;
                const answer = rankPage(await readJson(t, site, request, { what }), what);
                guard(page, answer.list);
                board ??= answer.board;
                return answer;
            },
            rowKey: (r) => r.rank,
            project: opts.raw ? null : rankRow,
        });
        return { result: { site: site.id, command: 'authors-rank', rankType: Number(rankType), dateType: 2, board, ...list } };
    } finally {
        t.close();
    }
}
