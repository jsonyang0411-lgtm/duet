// `qianchuan uni-live-campaigns`: 全域推广 · 推直播间 plans of one advertiser account, one bid-mode view at a time (QC-03: the live plan list).
//
// The plan TABLE's live view sends the same list endpoint as the 推商品 views with mar_goal 2; its row is one plan per 抖音号. The request, its parameters, their
// sources in the page's code, the answer contract and everything that no capture shows are written in live-common.mjs (read its header first). In short:
//   POST /ad/api/pmc/v1/uni-promotion/ad/list-required  { mar_goal: 2, dataSetKey: "site_promotion_list", smartBidType 0 | 7, adlabScene 0, [search], [status], listModules … }
// one listing per bid view (控成本投放 smartBidType 0, 放量投放 smartBidType 7), numbered pages (page / page_size), `pagination.totalNum` as the total.
//
// AVAILABILITY (the four levels): (1) registered-ready and previewable — a read: no preview is needed; (2) offline-verified against a fake platform that answers only in the
// shape the page's code and the captured product rows show — yes; (3)/(4) real execution: the coordinator has not run it yet — "no". Request grade B (page code + the captured
// dataset configuration), NOT A: no live list request or answer has been captured. The answer's live-only parts (`adRoomInfoMap`, the live row's fields) are read from the
// page's code; a row of another shape is SCHEMA_MISMATCH, never an empty list. (The 播前 widget's nested live request, captured twice on the account, answered with no rows
// and the same keys as a product answer: the endpoint, the dataset key and mar_goal 2 are seen on the wire; the table's own request, its filters and any live row are not.)
//
// It also reads the two has-delivery answers the table reads before listing (GET get-uni-prom-has-pc-delivery, the second with AdlabScene=1) and prints them as `availability`.
// The table does not send the list when they say "no delivery"; this command always does (whether the flag counts only plans that are delivering now is not known) and shows the
// flags beside the result. `--no-availability` skips those two GETs. They are information, not a gate: what the platform says against them — a business refusal, an answer of another
// shape, an HTTP error status such as a 5xx — is kept as `availability.error` and the listing goes on; losing the connection (no answer), a wall (76) or a lost login (77) stops the run. The overall (乘方 / adlabScene 1) live table is a different table with other module ids: it is NOT listed here;
// `availability.overallScene.liveDelivery` says whether the platform reports live delivery there.
//
// Not offered: list-optional (diagnosis tags, suggested ROI bounds: no answer of it is captured for a live plan), the overall scene, columns of the statistics (--raw keeps them).

import { usageError } from '../../errors.mjs';
import { LIST_HELP, LIST_OPTIONS, beijingDate, dateOption, listOptions, readJson, readList } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { makeTransport } from '../request-options.mjs';
import { ACCOUNT_HELP, ACCOUNT_OPTIONS, accountQuery, checkAccountOption, qianchuanContext } from './common.mjs';
import { BID_VIEWS, LIST_PATH, SEARCH_TYPES, STATUS_FILTERS, liveBody, livePage, liveRow, rawLiveRow, readAvailability } from './live-common.mjs';

/**
 * The page sizes the plan table's pager offers (qc/uni-pmc: `pageSizeOptions` [10, 20, 50, 100] of the pager component). The platform answered status_code 3001 "pageSize is invalid" to 5
 * (a real read, 2026-09-30); no other size has been tried, so only the sizes the page itself sends are sent.
 */
export const LIVE_PAGE_SIZES = Object.freeze([10, 20, 50, 100]);

export const options = {
    ...LIST_OPTIONS, ...ACCOUNT_OPTIONS,
    bid: { type: 'string' }, status: { type: 'string' }, search: { type: 'string' }, 'search-type': { type: 'string' },
    start: { type: 'string' }, end: { type: 'string' }, 'no-availability': { type: 'boolean' },
    ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

/** Read by the CLI (list-output.mjs listOutputOf): the lines of --format ndjson carry `listing`, so --fields cannot ask for a field of that name. */
export const namesListings = true;

export const help = `dy qianchuan uni-live-campaigns — 全域推广 · 推直播间 plans of an advertiser account, per bid view (read only)

  --bid <b>            custom (控成本投放) | nobid (放量投放) | all (default: both)
  --status <s>         the table's status filter: ${Object.keys(STATUS_FILTERS).join(' | ')} (default: all — the filter is not sent)
  --search <text>      the table's search box: a plan id (--search-type ad, default: the page's own single-plan lookup sends an id here; whether a plan name matches too is not
                       verified) or a 抖音号 name / id (--search-type aweme)
  --search-type <k>    ad | aweme (with --search)
  --start <date>       data window start, YYYY-MM-DD (default: today, Beijing time, as the page)
  --end <date>         data window end (default: today)
  --no-availability    skip the two has-delivery reads the table makes before it lists (see below)
${ACCOUNT_HELP}${LIST_HELP}  --no-open            do not open a background tab when no 千川 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

One listing per bid view, each read with the request the plan table sends for its live view (POST /ad/api/pmc/v1/uni-promotion/ad/list-required with mar_goal 2 and
dataSetKey "site_promotion_list"; the request is printed in each listing). A row is one plan and its 抖音号: status.switch is the plan's own on/off switch (adOptType),
status.delivery the platform's delivery state (计划状态), budgetYuan the daily budget (the platform's number is 1/100000 yuan), roi2Goal the ROI goal (控成本 only),
aweme / room the 抖音号 and the live room (from the answer's adRoomInfoMap; an id sent as empty text — a 抖音号 with no unique id, a room not open yet — reads as null), dailyDeliverySeconds / dailyDeliveryHours the 每日投放时长 (放量 plans; seconds is the
platform's number), livePlan the 直播规划 flags, and operations what the platform says may be done to the plan (each flag with its reason where it is false) — the table
takes the availability of its switch, budget, ROI and daily-delivery-time cells from these. unknown stays unknown: a code with no name in the front end has name null.
availability is what the table reads before it lists: defaultScene.custom / nobid (get-uni-prom-has-pc-delivery, marGoal 2 × smartBidType 0 / 7) and
overallScene.liveDelivery (the same read with AdlabScene=1: live delivery in the 乘方 / overall scene, which this command does not list). The table sends no list request when
those say "no delivery"; this command always asks, because what the flag counts is not known. The availability is information, not a gate: a refusal, an answer of another shape or an HTTP error
status on those two reads is kept as availability.error and the listing goes on; losing the connection, a wall (exit 76) or a lost login (exit 77) stops the run. An empty listing means the platform answered an empty list for that view,
not that the account has no live plan anywhere: the overall scene and plans this filter leaves out are not in it.
Availability of this command: registered; verified OFFLINE against a fake platform that answers only in shapes the page's code and the captured product rows show. NOT verified
against the platform: no live list request or answer has been captured (request grade B: the page's code); the live row's fields, adRoomInfoMap and the search / status
filters are read from that code. HTTP form: not sampled. Sorting: newest first (create_time). list-optional is not asked.
--page-size must be ${LIVE_PAGE_SIZES.join(', ')} (default 20): the sizes the page's pager offers; the platform answered status_code 3001 "pageSize is invalid" to 5 (a real read, 2026-09-30), so another size is not sent.
With --format ndjson every line carries \`listing\` — the name of the listing its row belongs to (e.g. 推直播间 › 控成本投放) — and the summary's \`listings[i]\` carries the same name. So a field called \`listing\` cannot be asked for with --fields in that format (it is refused before any request).
`;

/** The bid views asked for, in the table's order; anything but custom, nobid or all is a usage error. */
function bidsOf(opts) {
    const v = opts.bid ?? 'all';
    if (v === 'all') return Object.keys(BID_VIEWS);
    if (!Object.hasOwn(BID_VIEWS, v)) throw usageError(`--bid must be ${Object.keys(BID_VIEWS).join(', ')} or all`);
    return [v];
}

function statusOf(opts) {
    if (opts.status === undefined) return { name: 'all', code: 0 };
    if (!Object.hasOwn(STATUS_FILTERS, opts.status)) throw usageError(`--status must be one of: ${Object.keys(STATUS_FILTERS).join(', ')}`);
    return { name: opts.status, code: STATUS_FILTERS[opts.status] };
}

/** The search box as the table sends it: text and its kind; a kind without text, or text that is empty / only spaces, is a usage error (an empty box sends nothing). */
function searchOf(opts) {
    if (opts['search-type'] !== undefined && opts.search === undefined) throw usageError('--search-type needs --search');
    if (opts.search === undefined) return { text: undefined, type: SEARCH_TYPES.ad, kind: null };
    if (typeof opts.search !== 'string' || opts.search.trim() === '') throw usageError('--search needs text (an empty search box sends nothing)');
    if (opts.search !== opts.search.trim()) throw usageError('--search has leading or trailing spaces: give the text as it should be searched');
    if (opts.search.length > 100) throw usageError('--search is at most 100 characters');
    const kind = opts['search-type'] ?? 'ad';
    if (!Object.hasOwn(SEARCH_TYPES, kind)) throw usageError(`--search-type must be ${Object.keys(SEARCH_TYPES).join(' or ')}`);
    return { text: opts.search, type: SEARCH_TYPES[kind], kind };
}

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    const bids = bidsOf(opts);
    const status = statusOf(opts);
    const search = searchOf(opts);
    const end = dateOption(opts, 'end', beijingDate(0));
    const start = dateOption(opts, 'start', end);
    if (start > end) throw usageError('--start is after --end');
    const paging = listOptions(opts, { defaultPageSize: 20, maxPageSize: 100 });
    if (!LIVE_PAGE_SIZES.includes(paging.pageSize)) throw usageError(`--page-size must be one of ${LIVE_PAGE_SIZES.join(', ')}: the sizes the page's pager offers (the platform answered "pageSize is invalid" to 5; no other size has been tried)`);
    // A malformed --aavid is refused before any transport exists (qianchuanContext checks it again, but only afterwards).
    checkAccountOption(opts);
    const t = await makeTransport(site, opts, ctx);
    try {
        const account = await qianchuanContext(t, opts);
        const availability = opts['no-availability'] ? null : await readAvailability(t, account);
        const listings = [];
        for (const bid of bids) {
            const view = BID_VIEWS[bid];
            const label = `推直播间 › ${view.label}`;
            const notes = [];
            const list = await readList({
                name: label, listing: label, ...paging, firstPage: 1,
                readPage: async (page, pageSize) => {
                    const what = `${label} page ${page}`;
                    const request = buildRequest({
                        site, path: LIST_PATH, method: 'POST', query: accountQuery(account),
                        body: liveBody({ aavid: account.aavid, smartBidType: view.smartBidType, start, end, page, pageSize, search: search.text, searchType: search.type, statusFilter: status.code }),
                    });
                    const answer = livePage(await readJson(t, site, request, { what }), what, { smartBidType: view.smartBidType });
                    if (answer.moduleErrors) notes.push({ page, moduleErrors: answer.moduleErrors });
                    return { list: answer.rows, total: answer.total };
                },
                rowKey: (row) => row.ad.id,
                project: opts.raw ? rawLiveRow : (row) => liveRow(row, `${label} 计划 ${row.ad.id}`),
            });
            listings.push({
                view: view.label, bid,
                request: {
                    mar_goal: 2, smartBidType: view.smartBidType, adlabScene: 0, dataSetKey: 'site_promotion_list',
                    ...(search.text !== undefined ? { search_type: search.type } : {}), ...(status.code !== 0 ? { ad_status_filter_type: status.code } : {}),
                },
                ...list, ...(notes.length ? { notes } : {}),
            });
        }
        return {
            result: {
                site: site.id, command: 'uni-live-campaigns', goal: 'live', scene: 'default (adlabScene 0)', window: { start, end },
                filters: { status: status.name, search: search.text === undefined ? null : { kind: search.kind } },
                availability, complete: listings.every((l) => l.complete), listings,
            },
        };
    } finally {
        t.close();
    }
}

