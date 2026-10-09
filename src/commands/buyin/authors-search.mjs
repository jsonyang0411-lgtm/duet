// `buyin authors-search`: the 百应 home page's 找达人 widget — the default creator search, its first batch only — BY-06.
//
// Same request the home page (page "buyin-home") sends once when it opens, captured 2026-09-28:
// GET /api/authorStatData/seekAuthor?type=2&page=1&refresh=true&req_source=0&query=&search_id=&search_source=1&act_id=
// 百应 signs it in the page; the HTTP form is not verified. ONLY that request is sent: no keyword, no page 2, no other type.
// refresh, search_id, req_source, search_source and act_id are search-session parameters this project does not understand
// (what page 2 or a keyword search would send was not captured; the answer carries an event_track_log_id). The platform may keep
// recommendation state or usage counters for a search — whether it does, and whether repeating this request changes what the
// next one returns, was NOT verified. It is the request the page itself makes on every load of the home page.
//
// Answer contract (seen live 2026-09-28, one answer of 20 rows): { st: 0, code: 0, msg: "success", extra: { now, log_id },
// data: { has_more, res_source, list: [row…], total, event_track_log_id } }; a row is { author_base: { uid, nickname, avatar,
// fans_num, gender, city, author_level, avatar_big, aweme_id }, author_tag: { work_cate, main_cate, dark_horse, contact_icon,
// high_reply, invitation_status, invite_status, satisfy_requirement, already_cooperated, is_star, high_settlement,
// cooperation_level? }, author_contact: { phone, wechat, lark, douyin }, author_live: {…}, author_video: {…}, author_conf: {
// sale_requirement }, author_score: {…}, author_sale: {…} }. A missing or non-list list, a row without author_base.aweme_id, a
// has_more that is not true/false or a total that is not a count is SCHEMA_MISMATCH; so is a row whose author_live / author_video
// spells its settled GPM keys the way the OTHER creator feed does (see the next paragraph). total was a round number (2000) with
// has_more true: a cap-like figure, reported as the platform's own and never used to decide completeness.
//
// The two creator feeds (this one and authors-square's search_feed_author) send the same kind of row, but NOT with the same keys.
// Checked on the captured answers (20 rows each); the 达人广场 list's own front-end code reads search_feed_author's spellings:
// - the settled GPM bands of author_live and author_video: seekAuthor GPM_status_settle / GPM_low_settle / GPM_high_settle,
//   search_feed_author gpm_status_settle / gpm_low_settle / gpm_high_settle (lowercase). The unsettled GPM_status / GPM_low / GPM_high
//   and every sales band are spelled the same in both. A projection that read one spelling out of the other's answer returned null
//   for every row's settled GPM band, with no error.
// - author_tag: seekAuthor has work_cate, high_reply and high_settlement; search_feed_author has no work_cate and no
//   high_settlement, keeps a high_reply key that was empty in all 20 rows, and has its own high_response_rate (non-empty in 15
//   rows) and high_settlement_rate (3 rows).
// Across the 12 creators that were in both answers: the settled GPM bands read under the two spellings were equal (12 of 12, live
// and video), high_settlement and high_settlement_rate carried the same text (2 creators had one), while high_reply and
// high_response_rate were different labels (they differed in all 9 creators where both were non-empty). So each command reads its
// own endpoint's spellings, names every tag after the platform's own key, and does not treat two tag names as one.
//
// Personal data: author_contact (phone / WeChat / Lark / Douyin — empty strings in the capture; this command never asks for
// contact information, which spends a quota) and the avatar URLs are not in the default projection; --raw returns them.
//
// Meanings, from the page's own tooltips in the captured 达人广场 bundle (2026-09-28). The tooltips belong to the 达人广场 list; that
// seekAuthor fills author_sale / author_live / author_video by the same rules is inferred from the names and from the equal
// bands above, not from any code of its own:
// - author_sale.sale_d30_* : 近30天达人所有带货来源的总销售额 (total sales, all sources, 30 days); *_settle: the settled amount.
// - author_live.sale_* : 近30天带货直播场次的平均GMV (average GMV per live session, sessions under 25 minutes left out);
//   author_live.GPM_* : 近30天带货直播千次观看产生的GMV; author_live.watching_number: 直播观看次数.
// - author_video.video_sale_* : 近30天达人单个视频带货来源的平均销售额; author_video.GPM_* : 近30天带货视频千次观看产生的GMV.
// - Each sales / GPM figure is the page's { status, low, high } band (see authors-common.mjs): status 0 NORMAL, 1 UNAUTHORIZED
//   (the creator has not authorised showing it), 2 NODATA. Sales bands are in yuan (the page's money formatter puts ¥ in front and
//   divides by 1e4 / 1e8; high 0 with low > 0 is the open-ended "low+"); the GPM formatter is another one, its unit is only the
//   tooltip's "GMV per thousand views". All three statuses were seen in these rows.
// - gender (1 and 2 seen), author_level (1 to 4 seen), invitation_status, invite_status and satisfy_requirement (2 in every row)
//   are codes whose names were not established; they are passed on as numbers. The text tags (dark_horse, high_reply,
//   high_settlement, cooperation_level) are the platform's labels, empty when the tag does not apply.
// - uid is a long opaque token that differs from answer to answer for the same creator (12 creators seen in two answers carried
//   two different uid strings): aweme_id (the creator's Douyin id) is the stable key and the only id checked.

import { readJson, rowsField, objectField, totalField } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { positiveInt } from '../../args.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { arr, band, batchResult, bool, mismatch, num, str } from './authors-common.mjs';

export const options = { limit: { type: 'string' }, raw: { type: 'boolean' }, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy buyin authors-search — the home page's default creator search, first batch only (read only)

  --limit <n>          return only the first n rows of the batch
  --raw                keep every field the platform returned (contact fields included) instead of the projected columns
  --no-open            do not open a background tab when no 百应 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Sends only the request the page makes when it opens (type 2, no keyword, no filter, refresh true); there is no keyword, no
paging and no other search type, because the search-session parameters are not understood. Whether the platform keeps
recommendation state or usage counters for a search was not verified. Rows: awemeId (the stable id), authorUid (an opaque
token that differs from answer to answer), nickname, fansNum, gender / authorLevel (codes), mainCate, workCate, tags (the
platform's text tags darkHorse / highReply / highSettlement / cooperationLevel and flags), and the page's
bands { status, statusName, low, high } for 30-day sales (sale30d, settled: settle), live (per-session average sales, GPM,
views) and video (per-video average sales, GPM). Money bands are in yuan; high 0 with low > 0 means "low or more"; status 1 =
the creator has not authorised showing it, 2 = no data, and then low and high are 0 placeholders, not a zero figure. Contact
fields and avatars are only in --raw; this command never asks for contact information. total is the platform's own figure
(a round number, cap-like); complete is true only if the platform itself said has_more false (hasMore is what it said). An
empty result means "this search answered no rows". authors-square's feed spells some of these keys differently (its rows are
read under its own spellings; see its help), and an answer in that other spelling is SCHEMA_MISMATCH here. Keyword search,
page 2 and the HTTP form were not verified.
`;

const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : null);

/**
 * How one creator feed spells the keys the two feeds do not share (see the header). gpmSettle: the settled GPM band's
 * [status, low, high] keys in author_live and author_video; twinGpmSettle: the other feed's spelling of the same keys (present
 * while these are absent = the feed answered in the other feed's dialect); workCate: whether author_tag carries work_cate;
 * ownTags(tag): the author_tag fields only this feed has, each named after the platform's own key; name: for messages.
 */
export const SEEK_DIALECT = Object.freeze({
    name: 'seekAuthor',
    gpmSettle: Object.freeze(['GPM_status_settle', 'GPM_low_settle', 'GPM_high_settle']),
    twinGpmSettle: Object.freeze(['gpm_status_settle', 'gpm_low_settle', 'gpm_high_settle']),
    workCate: true,
    ownTags: (tag) => ({ highSettlement: str(tag.high_settlement) }),
});

/** One search answer: rows, has_more and the platform's total, checked against the contract above. */
export function searchPage(json, what = '找达人搜索', dialect = SEEK_DIALECT) {
    const data = objectField(json, 'data', what);
    const list = rowsField(data, 'list', what);
    list.forEach((row, i) => {
        const id = row && typeof row === 'object' ? row.author_base?.aweme_id : undefined;
        if (typeof id !== 'string' || id === '') throw mismatch(what, `row ${i} of "list" has no author_base.aweme_id`);
        // The other feed's spelling of the settled GPM keys, with this feed's own absent: the answer is not this endpoint's
        // shape, and reading it would give null for numbers the platform did send.
        for (const block of ['author_live', 'author_video']) {
            const o = obj(row[block]);
            if (!o) continue;
            const has = (keys) => keys.some((k) => Object.hasOwn(o, k));
            if (!has(dialect.gpmSettle) && has(dialect.twinGpmSettle)) {
                throw mismatch(what, `row ${i} spells the settled GPM keys of "${block}" as ${dialect.twinGpmSettle[0]}…, but ${dialect.name} sends ${dialect.gpmSettle[0]}…`);
            }
        }
    });
    if (typeof data.has_more !== 'boolean') throw mismatch(what, '"has_more" is not true/false');
    return { list, hasMore: data.has_more, total: totalField(data, 'total', what) };
}

/** The author_tag fields both feeds send under the same key, with the feed's own tags among them (this order is the output's). */
const tagBlock = (tag, own) => ({
    darkHorse: str(tag.dark_horse), highReply: str(tag.high_reply), ...own,
    cooperationLevel: str(tag.cooperation_level), alreadyCooperated: bool(tag.already_cooperated), isStar: bool(tag.is_star),
    invitationStatus: num(tag.invitation_status), inviteStatus: num(tag.invite_status), satisfyRequirement: num(tag.satisfy_requirement),
});

/**
 * The projection of one creator feed's rows (no contact fields, no avatars), reading that feed's own spellings (`dialect`).
 * A key the feed does not send is not invented: the seekAuthor projection has workCate, the search_feed_author one does not.
 */
export function creatorProjection(dialect) {
    const [gpmStatus, gpmLow, gpmHigh] = dialect.gpmSettle;
    return (r) => {
        const base = obj(r.author_base);
        const of = (key, pick) => (base ? pick(base[key]) : null);
        const tag = obj(r.author_tag);
        const sale = obj(r.author_sale);
        const live = obj(r.author_live);
        const video = obj(r.author_video);
        return {
            awemeId: of('aweme_id', str),
            authorUid: of('uid', str),
            nickname: of('nickname', str),
            fansNum: of('fans_num', num),
            gender: of('gender', num),
            city: of('city', str),
            authorLevel: of('author_level', num),
            mainCate: tag ? arr(tag.main_cate) : null,
            ...(dialect.workCate ? { workCate: tag ? arr(tag.work_cate) : null } : {}),
            tags: tag ? tagBlock(tag, dialect.ownTags(tag)) : null,
            sale30d: sale ? {
                sale: band(sale, 'sale_status', 'sale_d30_low', 'sale_d30_high'),
                settle: band(sale, 'sale_status_settle', 'sale_d30_low_settle', 'sale_d30_high_settle'),
                mainSaleType: str(sale.main_sale_type),
            } : null,
            live: live ? {
                watchingNumber: num(live.watching_number),
                sale: band(live, 'sale_status', 'sale_low', 'sale_high'),
                saleSettle: band(live, 'sale_status_settle', 'sale_low_settle', 'sale_high_settle'),
                gpm: band(live, 'GPM_status', 'GPM_low', 'GPM_high'),
                gpmSettle: band(live, gpmStatus, gpmLow, gpmHigh),
            } : null,
            video: video ? {
                playMedian: num(video.play_median),
                sale: band(video, 'video_sale_status', 'video_sale_low', 'video_sale_high'),
                saleSettle: band(video, 'video_sale_status_settle', 'video_sale_low_settle', 'video_sale_high_settle'),
                gpm: band(video, 'GPM_status', 'GPM_low', 'GPM_high'),
                gpmSettle: band(video, gpmStatus, gpmLow, gpmHigh),
            } : null,
        };
    };
}

/** A creator row of seekAuthor as a projected summary. */
export const creatorRow = creatorProjection(SEEK_DIALECT);

export async function run(opts, ctx) {
    const site = SITES.buyin;
    const limit = opts.limit === undefined ? null : positiveInt(opts, 'limit');
    const t = await makeTransport(site, opts, ctx);
    try {
        const request = buildRequest({
            site, path: '/api/authorStatData/seekAuthor',
            query: { type: '2', page: '1', refresh: 'true', req_source: '0', query: '', search_id: '', search_source: '1', act_id: '' },
        });
        const answer = searchPage(await readJson(t, site, request, { what: '找达人搜索' }));
        return {
            result: {
                site: site.id, command: 'authors-search', search: { type: 2, query: '', refresh: true, reqSource: 0, searchSource: 1 },
                ...batchResult({ rows: answer.list, total: answer.total, hasMore: answer.hasMore, limit, raw: opts.raw, project: creatorRow, rowId: (r) => r.author_base.aweme_id }),
            },
        };
    } finally {
        t.close();
    }
}
