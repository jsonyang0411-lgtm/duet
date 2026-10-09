// `compass talent-audience`: the audience the shop's cooperating talents bring, over the last 7 days — the three user indicators (potential, new and old users) with their daily
// trend, the split by channel and the children, and the top talents of the leading indicator — 罗盘 达人 › 合作达人 › 用户分析 (page /shop/talent-core; CP-09). Read only.
// Aggregate counts, never individual users. Two GETs the page makes (--part picks one).
//
// The requests, as the page sends them (captured 2026-09-28): GET /compass_api/shop/author/cooperate/user_analysis/…
//   cards  card_list  date_type 21, end_date (yesterday, "YYYY/MM/DD 00:00:00")
//   top    top_list   date_type 21, end_date, index_name author_potential_ucnt, channel_type live, content_type author
// with the header `Agw-Js-Conv: str` (talent-common.mjs has the answer contracts and the evidence for the window and the header). The top list's three extra fields are the page's
// default selection; the other cards' indicators (author_new_ucnt, author_old_ucnt) are the values the page would send after a click on them — not captured, so not offered.
//
// Not verified: the page's display, an empty card list, another index_name / channel_type / content_type, the HTTP form.

import { CONV_HEADERS, READ_HELP, READ_OPTIONS, runParts } from './analysis-common.mjs';
import { TALENT_WINDOW, talentCards, talentQuery, talentTop } from './talent-common.mjs';

const BASE = '/compass_api/shop/author/cooperate/user_analysis';
export const PATHS = Object.freeze({ cards: `${BASE}/card_list`, top: `${BASE}/top_list` });
/** The top list's selection as the page sends it. */
export const TOP_SELECTION = Object.freeze({ index_name: 'author_potential_ucnt', channel_type: 'live', content_type: 'author' });

export const options = { part: { type: 'string' }, ...READ_OPTIONS };

export const help = `dy compass talent-audience — 罗盘 合作达人 用户分析: the audience the cooperating talents bring over the last 7 days (read only)

Aggregate counts, never individual users.
  --part <p>           read only one of the two: cards | top (default: both, two requests)
${READ_HELP}
Window: the last 7 days as the page sends it (date_type 21, end_date = yesterday; no begin_date). The top list is the page's default selection (index_name
author_potential_ucnt, channel_type live, content_type author): no other selection has been seen sent, so none is offered.
Result (only the parts read):
  window   { dateType, dateTypeName, begin, end } (begin is the 7 days' first day as date_type 21 reads on the other pages; the request carries end_date only)
  cards    [{ indicator, label, tip, value { value, unit, unitCode }, benchmark { value, unit, unitCode }, trend: [{ label (MM/DD), value }] (one point per window day),
             channels: [{ channel (product_card | video | live | other_content), label, points: [{ label, value }] }],
             children: [{ channel (live | video | product_card), label, tip, level, value, benchmark }] }] — the platform's names (author_potential_ucnt, author_new_ucnt,
             author_old_ucnt; their definitions are the platform's, in tip); "benchmark" is not established; nothing is asserted to add up (a distinct-user count does not)
  top      { indicator, heads: [{ indicator, label }], rows: [{ rank, authorId, name, shortId, value { value, unit, unitCode }, share (a fraction) }] } — the top talents of
             author_potential_ucnt on the live channel, as many as the platform lists
Units: the platform's strings number / ratio, named count / ratio. Not compared with the page's display.
Not verified: the page's display, an empty card list, other selections, the HTTP form.
`;

export async function run(opts, ctx) {
    return runParts(opts, ctx, {
        command: 'talent-audience', window: TALENT_WINDOW, headers: CONV_HEADERS,
        parts: {
            cards: { label: '罗盘合作达人用户分析指标卡', path: PATHS.cards, query: (w) => talentQuery(w), read: (json, w, label) => talentCards(json, label, w).cards },
            top: {
                label: '罗盘合作达人用户分析榜单', path: PATHS.top, query: (w) => ({ ...talentQuery(w), ...TOP_SELECTION }),
                read: (json, w, label) => talentTop(json, label, TOP_SELECTION.index_name),
            },
        },
    });
}
