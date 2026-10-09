// `compass talent-search`: the search the shop's cooperating talents bring, over the last 7 days — the three search indicators (search_pay_amt, search_exp_ucnt,
// search_pay_exp_rate; the platform's names) with their split by channel, and the two top-keyword figures — 罗盘 达人 › 合作达人 › 搜索分析 (page /shop/talent-core; CP-09). Read
// only. Two GETs the page makes (--part picks one).
//
// The requests, as the page sends them (captured 2026-09-28): GET /compass_api/shop/author/cooperate/search_analysis/…
//   cards     card_list     date_type 21, end_date (yesterday, "YYYY/MM/DD 00:00:00")
//   keywords  top_keyword   date_type 21, end_date
// with the header `Agw-Js-Conv: str` (talent-common.mjs has the answer contracts and the evidence for the window and the header). The page's third request of this section,
// top_keyword/author_list, carries a query_word the page takes from somewhere the captures do not show (a keyword the operator picked): it is not read.
//
// Not verified: the page's display, an empty card list, what the two keyword figures are beyond the platform's own labels, the HTTP form.

import { CONV_HEADERS, READ_HELP, READ_OPTIONS, runParts } from './analysis-common.mjs';
import { TALENT_WINDOW, keywordCards, searchCards, talentQuery } from './talent-common.mjs';

const BASE = '/compass_api/shop/author/cooperate/search_analysis';
export const PATHS = Object.freeze({ cards: `${BASE}/card_list`, keywords: `${BASE}/top_keyword` });

export const options = { part: { type: 'string' }, ...READ_OPTIONS };

export const help = `dy compass talent-search — 罗盘 合作达人 搜索分析: the search the cooperating talents bring over the last 7 days (read only)

  --part <p>           read only one of the two: cards | keywords (default: both, two requests)
${READ_HELP}
Window: the last 7 days as the page sends it (date_type 21, end_date = yesterday; no begin_date).
Result (only the parts read):
  window    { dateType, dateTypeName, begin, end } (begin is the 7 days' first day as date_type 21 reads on the other pages; the request carries end_date only)
  cards     [{ indicator, label, tip, level, value { value, unit, unitCode }, benchmark { value, unit, unitCode },
              breakdown: [{ channel (live | video | product_card), label, value }] }] — search_pay_amt (fen), search_exp_ucnt (count), search_pay_exp_rate (a fraction);
              the breakdown values are fractions (the channels' shares); "benchmark" is not established
  keywords  [{ label, tip, value { value, unit, unitCode } }] — the page's two top-keyword figures (fractions), by the platform's own labels
Units: the platform's strings price / number / ratio, named fen / count / ratio (price = 分, the page shows 元 = / 100). Not compared with the page's display.
Not verified: the page's display, an empty card list, what the keyword figures are beyond their labels, the HTTP form.
`;

export async function run(opts, ctx) {
    return runParts(opts, ctx, {
        command: 'talent-search', window: TALENT_WINDOW, headers: CONV_HEADERS,
        parts: {
            cards: { label: '罗盘合作达人搜索分析指标卡', path: PATHS.cards, query: (w) => talentQuery(w), read: (json, w, label) => searchCards(json, label).cards },
            keywords: { label: '罗盘合作达人搜索关键词', path: PATHS.keywords, query: (w) => talentQuery(w), read: (json, w, label) => keywordCards(json, label).cards },
        },
    });
}
