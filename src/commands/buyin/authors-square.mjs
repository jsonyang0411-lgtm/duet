// `buyin authors-square`: the 达人广场 page's default creator feed, first batch only — BY-06.
//
// Same request the 达人广场 page (/dashboard/servicehall/daren-square, page "daren-square") sends when it opens, captured 2026-09-28:
// POST /square_pc_api/square/search_feed_author with the JSON body { page: 1, refresh: true, type: 1, search_id: "", filters: {} }.
// 百应 signs it in the page; the HTTP form is not verified (a POST: over HTTP an anti-forgery token step may come first — not seen).
// ONLY that body is sent: no filter, no keyword, no page 2, no other type — refresh, search_id and the filters' vocabulary are not
// understood, and the page's later requests (filter clicks, scrolling) were not captured. The feed may keep recommendation state or
// usage counters for the shop; whether it does was NOT verified. It is the request the page itself makes on every load.
// The page's other requests (write_question_impression, which records impressions) are not touched by this command.
//
// Answer contract (seen live 2026-09-28, one answer of 20 rows, about 114 KB): { st: 0, code: 0, msg: "", log_id, data: { has_more,
// res_source, list: [row…], total, event_track_log_id } }. A row has the shape of a seekAuthor row (see authors-search.mjs) with
// other spellings and more fields: author_base.author_id (0 in every row seen), author_tag.high_response_rate /
// high_settlement_rate / is_open_invoice / author_rec_reasons / author_label_rec_reasons / personalize_rec_reasons,
// author_live.watching_times / all_live_num_30d, author_video.watching_times / all_video_num_30d, author_sale.promotion_num /
// cooperate_content_num / cooperate_product_num, sale_info, author_window, … A missing or non-list list, a row without
// author_base.aweme_id, a has_more that is not true/false or a total that is not a count is SCHEMA_MISMATCH; so is a row whose
// author_live / author_video spells its settled GPM keys the seekAuthor way. total was a round number (2000) with has_more true.
//
// THE KEYS ARE NOT THE SAME AS seekAuthor's (checked on the captured answers, 20 rows each; the details and the evidence are in the
// header of authors-search.mjs). This feed spells the settled GPM bands of author_live and author_video in lowercase:
// gpm_status_settle / gpm_low_settle / gpm_high_settle (the 达人广场 list's own front-end code reads these), and its author_tag has
// no work_cate and no high_settlement: it has high_response_rate and high_settlement_rate instead, next to a high_reply key that
// was empty in all 20 rows. The projection here reads those spellings; it has no workCate, and its tags are named after the
// platform's own keys (highReply as sent, highResponseRate, highSettlementRate). An earlier version shared authors-search's
// projection and returned null for every settled GPM band and every settlement / response-rate tag of this feed.
//
// Meanings, personal data and id stability are otherwise as for `authors-search`: contact fields and avatars are only in --raw; uid
// is an opaque token that differs from answer to answer (12 creators that were in both this answer and the seekAuthor one carried
// different uid strings), aweme_id is the stable key. The fields only this answer has (recommendation reasons, window sales,
// invoice flag, sale_info) are not in the projection; they are in --raw.

import { readJson } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { positiveInt } from '../../args.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { batchResult, str } from './authors-common.mjs';
import { creatorProjection, searchPage } from './authors-search.mjs';

export const options = { limit: { type: 'string' }, raw: { type: 'boolean' }, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy buyin authors-square — the 达人广场 page's default creator feed, first batch only (read only)

  --limit <n>          return only the first n rows of the batch
  --raw                keep every field the platform returned (contact fields included; about 100 KB a batch)
  --no-open            do not open a background tab when no 百应 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Sends only the body the page sends when it opens (page 1, type 1, refresh true, no filter, no search id); there is no filter,
no keyword and no paging, because the feed's session parameters are not understood. Whether the platform keeps recommendation
state or usage counters for it was not verified. Rows: awemeId (the stable id), authorUid (an opaque token that differs from
answer to answer), nickname, fansNum, gender / authorLevel (codes), mainCate, tags (darkHorse, highReply, highResponseRate,
highSettlementRate, cooperationLevel and flags) and the page's bands { status, statusName, low, high } (money in yuan; high 0
with low > 0 = "low or more"; status 1 = the creator has not authorised showing it, 2 = no data, and then low and high are 0
placeholders, not a zero figure). This feed spells some keys differently from authors-search's, and the rows are read under
this feed's own spellings: the settled GPM bands come from its lowercase gpm_*_settle keys; there is no workCate, and the tags
are named after this feed's own keys (highResponseRate and highSettlementRate are its own; highReply is the key it sends,
empty in all rows seen). An answer in authors-search's spelling is SCHEMA_MISMATCH here. Contact fields and avatars are only
in --raw; this command never asks for contact information. total is the platform's own round figure; complete is true only if
the platform said has_more false. An empty result means "the feed answered no rows". Filters, keyword search, page 2 and the
HTTP form were not verified.
`;

/**
 * This feed's spellings (see the header): the settled GPM bands are lowercase gpm_*_settle, the seekAuthor spelling is its twin;
 * the author_tag has no work_cate, and its own tags are high_response_rate and high_settlement_rate.
 */
export const SQUARE_DIALECT = Object.freeze({
    name: 'search_feed_author',
    gpmSettle: Object.freeze(['gpm_status_settle', 'gpm_low_settle', 'gpm_high_settle']),
    twinGpmSettle: Object.freeze(['GPM_status_settle', 'GPM_low_settle', 'GPM_high_settle']),
    workCate: false,
    ownTags: (tag) => ({ highResponseRate: str(tag.high_response_rate), highSettlementRate: str(tag.high_settlement_rate) }),
});

/** A creator row of search_feed_author as a projected summary (no contact fields, no avatars). */
export const squareCreatorRow = creatorProjection(SQUARE_DIALECT);

export async function run(opts, ctx) {
    const site = SITES.buyin;
    const limit = opts.limit === undefined ? null : positiveInt(opts, 'limit');
    const t = await makeTransport(site, opts, ctx);
    try {
        const request = buildRequest({
            site, path: '/square_pc_api/square/search_feed_author', method: 'POST',
            body: { page: 1, refresh: true, type: 1, search_id: '', filters: {} },
        });
        const answer = searchPage(await readJson(t, site, request, { what: '达人广场推荐' }), '达人广场推荐', SQUARE_DIALECT);
        return {
            result: {
                site: site.id, command: 'authors-square', search: { page: 1, type: 1, refresh: true, filters: {} },
                ...batchResult({ rows: answer.list, total: answer.total, hasMore: answer.hasMore, limit, raw: opts.raw, project: squareCreatorRow, rowId: (r) => r.author_base.aweme_id }),
            },
        };
    } finally {
        t.close();
    }
}
