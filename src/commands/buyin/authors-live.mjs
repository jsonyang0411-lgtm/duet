// `buyin authors-live`: the 百应 home page's 直播达人 recommendation widget, first batch only — BY-06.
//
// Same request the home page (page "buyin-home") sends once when it opens, captured 2026-09-28:
// GET /api/authorStatData/authorListLive?page=1&pageSize=6&filter_has_live_price=false&source=1 (the widget asks for 6 rows).
// 百应 signs it in the page; the HTTP form is not verified. ONLY that request is sent: no page 2, no filter. The answer is a
// recommendation feed (it carries refresh, auto_feed, search_id and exposure_id, which this project does not understand); whether the
// platform records the batch as shown to the shop or keeps any recommendation state was NOT verified. It is the request the page
// itself makes on every load of the home page.
//
// Answer contract (seen live 2026-09-28, one answer): { st: 0, code: 0, msg: "success", log_id, data: { total, auto_feed, refresh,
// search_id, list: [row…], res_instruction, is_institution, exposure_id } }; a row is { uid (a hex string), nickname,
// avatar, fans_sum, gender, city, level, work_cate, goods_main_cate: [name…], viewer_median, viewer_peak_median, work_day,
// promotion_sum, promotion_main_price_range, video_sum, contact_phone, contact_wechat, special_price, join_price, bargaining,
// duration, in_business, live_count, recommend_reason, live_watching_number, average_online_number, author_level, video_work_cate,
// content_cate, live_sale_status, live_sale_low, live_sale_high, convert_rate, contact_icon, reply_icon, dark_horse_icon,
// sell_requirement, recommend_reasons, phone_permission, wechat_permission, contact_status, bind_status, invitaiton_status }.
// A missing or non-list list, a row without uid (or with a uid that is not a text), or a total that is not a count is SCHEMA_MISMATCH.
// (Its total is only reported, never used to stop a read or to say complete, so a total under the rows is not refused here.)
//
// What the answer showed, and how it was established:
// - The widget asked for 6 rows and 20 came back, and data.total was 0 with 20 rows: neither the page size nor the total is
//   reliable for this feed, so the total is reported as reportedTotal only (total is null) and the batch is never complete.
// - Only uid, nickname, avatar, fans_sum, level (1 to 4) and goods_main_cate were populated: every other field above was 0, an empty
//   string, null or false in all 20 rows (an unpopulated placeholder, not a real zero), so the default projection keeps only those
//   fields; the rest are in --raw. The names of the level codes were not established.
// - uid here is a hex string (32 characters in 19 rows, 64 in one), another kind of id than the long opaque tokens of the other
//   creator answers; whether it is stable across answers was not checked.
// - contact_phone / contact_wechat / phone_permission / wechat_permission / contact_status are contact information state: never in
//   the default projection (they were empty here). This command never asks for contact information (that spends a quota).

import { readJson, rowsField, objectField, totalField } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { positiveInt } from '../../args.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { arr, batchResult, keyKinds, num, str } from './authors-common.mjs';

export const options = { limit: { type: 'string' }, raw: { type: 'boolean' }, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy buyin authors-live — the home page's 直播达人 recommendation widget, first batch only (read only)

  --limit <n>          return only the first n rows of the batch
  --raw                keep every field the platform returned (contact fields included) instead of the projected columns
  --no-open            do not open a background tab when no 百应 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Sends only the request the page makes when it opens (page 1, pageSize 6, no price filter, source 1); there is no paging: the
feed's parameters are not understood. Whether the platform records a batch as shown, or keeps recommendation state, was not
verified. Rows: authorUid (the platform's hex string), nickname, fansSum, level (a code), goodsMainCate. Every other
field of the feed was 0 or empty in all rows seen, so it is left out (it is in --raw); contact fields are never projected and
this command never asks for contact information. The widget asked for 6 rows and got 20, and the platform's total was 0: total is
null, reportedTotal is what the platform said, and complete is false. An empty result means "the feed answered no rows".
The HTTP form was not verified.
`;

/** One feed answer: rows and the platform's own (unreliable) total, checked against the contract above. */
export function livePage(json, what = '直播达人推荐') {
    const data = objectField(json, 'data', what);
    const list = rowsField(data, 'list', what, { id: 'uid' });
    keyKinds(list, what, { uid: 'string' }); // a hex text in every row seen; an object or a number would be passed on as it is
    return { list, reportedTotal: totalField(data, 'total', what) };
}

export function liveRow(r) {
    return { authorUid: r.uid, nickname: str(r.nickname), fansSum: num(r.fans_sum), level: num(r.level), goodsMainCate: arr(r.goods_main_cate) };
}

export async function run(opts, ctx) {
    const site = SITES.buyin;
    const limit = opts.limit === undefined ? null : positiveInt(opts, 'limit');
    const t = await makeTransport(site, opts, ctx);
    try {
        const request = buildRequest({
            site, path: '/api/authorStatData/authorListLive',
            query: { page: '1', pageSize: '6', filter_has_live_price: 'false', source: '1' },
        });
        const answer = livePage(await readJson(t, site, request, { what: '直播达人推荐' }));
        const batch = batchResult({ rows: answer.list, total: null, hasMore: null, limit, raw: opts.raw, project: liveRow, rowId: (r) => r.uid });
        return {
            result: {
                site: site.id, command: 'authors-live', request: { page: 1, pageSize: 6, filterHasLivePrice: false, source: 1 },
                reportedTotal: answer.reportedTotal, ...batch,
            },
        };
    } finally {
        t.close();
    }
}
