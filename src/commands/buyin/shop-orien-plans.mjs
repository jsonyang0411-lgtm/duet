// `buyin shop-orien-plans`: the shop's 全店定向合作 — the creators it has a shop-wide directed cooperation with (推广管理 › 全店定向合作; function BY-03; read only; the ids that
// `coop-shop-orien-status`, `coop-shop-orien-delete` and `coop-shop-orien-cos-ratio` take).
//
// The request is the one the tab makes (grade B: read from the page's own code; it was NEVER captured on the wire — the captured 推广管理 page showed only its default tab): GET
// /api/orien/getOrienPlanList with page, pageSize and page_size (20 to a page, pages counted from 1) and the tab's filters app_id=0, plan_type=1, user_id= (empty), re_open_filter=0,
// traction_benefit_filter=0, rights_status_filter=0 — coop-shop-orien-common.mjs has the code and the citations. 百应 signs its requests in the page; the HTTP form was not verified.
//
// Answer contract (from the page's code, unseen): { st, code, msg, data: [row…], total } — the page reads `data` as the list of rows and `total` beside it. So: data must be a list of objects with an
// id (a text of digits, or an exact number: a number above 2^53 is refused), total a count, no id twice, no more rows than the total, and — because the table pages by its total — every page
// exactly the rows its place in the total calls for. Each row must carry open_status (a whole number); cos_ratio / cos_ratio_ad / low_cos_limit are numbers when present (cos_ratio_ad -1
// says the row has none, and ONLY -1 does: the page tests `-1 !== cos_ratio_ad`), user_id_str and app_id when present a text and a whole number. Anything else is SCHEMA_MISMATCH (an answer without its list is not "no cooperation").
//
// Meanings, and how they were established: open_status 1 is what the page's 策略状态 column calls 「生效中」 (in effect) and 0 「已结束」 (ended); app_id 1128 / 13 / 1112 are the page's own names for
// 抖音 / 头条 / 火山 (the page's column code). Units: cos_ratio and cos_ratio_ad are percentages of the sale, shown as `cos_ratio ?? 0` followed by %. Nothing else about a row is established.
// The creator's name and logo are not in the default rows; the creator is identified by its UID text (userIdStr), the way the page's own column does.

import { LIST_OPTIONS, listOptions, readJson, readList } from '../../read.mjs';
import { LIST_OUTPUT_HELP, LIST_OUTPUT_OPTIONS } from '../../list-output.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { PAGE_SIZE, listRequest, planPage, planRow, platformName } from './coop-shop-orien-common.mjs';

export const options = { limit: LIST_OPTIONS.limit, 'max-pages': LIST_OPTIONS['max-pages'], raw: LIST_OPTIONS.raw, ...LIST_OUTPUT_OPTIONS, names: { type: 'boolean' }, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy buyin shop-orien-plans — the shop's 全店定向合作 (read only)

  --limit <n>          stop after this many rows
  --max-pages <n>      stop after this many requests (default 50; ${PAGE_SIZE} rows a request: what the page sends)
  --names              also show each creator's name (as the platform sends it)
  --raw                return the rows exactly as the platform sends them
${LIST_OUTPUT_HELP}  --no-open            do not open a background tab when no 百应 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

The list of the 全店定向合作 tab of 推广管理, in the platform's order: rows { id, userIdStr, platform, platformName, state (open | closed), openStatus, cosRatio, cosRatioAd, hasAdCommission, lowCosLimit } — id is
what coop-shop-orien-status / -delete / -cos-ratio take; state open is what the page calls 生效中 and closed 已结束; cosRatio is the daily commission in %, cosRatioAd the ad commission in % (null when
the row gives none) and hasAdCommission the page's own reading of it: true unless cos_ratio_ad is -1 (a row with no cos_ratio_ad counts as having one, number unknown). An empty result means "the platform answered no rows" for the tab's default filter (all platforms, no creator UID). Not verified: EVERYTHING about the answer — the request was never
captured and no row has ever been seen (the page's own reading is used); paging past the first page; the HTTP form (百应 refuses most requests without the page signature).
`;

/** A row as the default projection shows it. */
export function project(s, { names = false } = {}) {
    return {
        id: s.id, userIdStr: s.userIdStr, platform: s.appId, platformName: s.appId === null ? null : platformName(s.appId), state: s.word, openStatus: s.openStatus,
        cosRatio: s.cosRatio, cosRatioAd: s.cosRatioAd, hasAdCommission: s.hasAd, lowCosLimit: s.lowCosLimit, ...(names ? { userName: typeof s.raw.user_name === 'string' ? s.raw.user_name : null } : {}),
    };
}

export async function run(opts, ctx) {
    const site = SITES.buyin;
    const paging = listOptions(opts, { defaultPageSize: PAGE_SIZE, maxPageSize: PAGE_SIZE });
    const t = await makeTransport(site, opts, ctx);
    try {
        const list = await readList({
            name: '百应全店定向合作', ...paging, firstPage: 1,
            readPage: async (page) => {
                const what = `全店定向合作 page ${page}`;
                const answer = planPage(await readJson(t, site, listRequest(page), { what }), what, { page });
                return { list: answer.rows.map((raw, i) => planRow(raw, what, `row ${i}`)), total: answer.total };
            },
            rowKey: (s) => s.id,
            project: (s) => (opts.raw ? s.raw : project(s, { names: opts.names })),
        });
        return { result: { site: site.id, command: 'shop-orien-plans', filters: { app_id: '0', plan_type: '1', user_id: '' }, ...list } };
    } finally {
        t.close();
    }
}
