// `qianchuan account-ad-groups`: the account's 计划组 (plan groups; the platform's CAMPAIGN objects) as the creation form's group picker lists them (QC-18).
//
// Same request as the 标准推广 creation page (captured 2026-09-28, /create-feed-live, 1 request): GET /ad/api/creation/v1/ad/search-ad-group with marGoal 2, campaignType 1,
// campaignScene 0, page (from 1), pageSize (the page asks 20), keyword ("" captured) plus aavid / gfversion. Only that combination was seen, so it is the only one offered: marGoal 2 is
// 推直播间, campaignType 1 is FEED (通投广告) in the front end's enums (uni-pmc index~143.0fc3f3f0.js @6369, and the budget-group component's CampaignType FEED 1 / SEARCH 2), campaignScene 0
// is NON_SCENE; 推商品 (marGoal 1), 搜索广告 (campaignType 2) and other scenes were never captured and are not requested.
// The platform's own word for the objects is 计划组 (its batch-task enum names object type CAMPAIGN 2 "计划组"; an automatic rule's ObjectType 2 is 计划组 too), and this endpoint answers
// `campaignInfos` — that pairing is why the list is called 计划组 here; nothing in the capture says the picker's "预算组" (the create dialog, `budget_group/create`) is the same object.
//
// Answer contract (seen 2026-09-28, an EMPTY answer only): { status_code, message, data: { campaignInfos: [], campaignStatsMap: {}, pagination: { page, pageSize, totalPage, totalNum: "<n>" } } }.
// Checked: data is an object, campaignInfos is a list, campaignStatsMap is an object, pagination.totalNum is a count (a string of digits, or a whole number); an EMPTY first page beside a positive
// totalNum contradicts itself and is SCHEMA_MISMATCH (never "no groups" with `empty: true` beside `total: 5`; a later empty page is an honest incomplete read). The account had NO plan group, so
// the row fields (and what campaignStatsMap holds) are unknown: rows are returned exactly as the platform sends them (--raw is the same), the result says rowShape: "unverified" when
// there are any, and the only check on a row is that it is an object with at least one key (an empty object is not a row). Not seen: a row, a second page, other filters. There is no command that creates, edits or deletes a plan group:
// the create dialog's request body is known from the front-end code but not its request layer, and no edit or delete was found (see the handoff). The HTTP form has not been sampled.

import { usageError } from '../../errors.mjs';
import {
    LIST_HELP, LIST_OPTIONS, listOptions, objectField, readJson, readList, rowsField, totalField,
} from '../../read.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { makeTransport } from '../request-options.mjs';
import { ACCOUNT_HELP, ACCOUNT_OPTIONS, accountGet, checkAccountOption, mismatch, qianchuanContext } from './common.mjs';
import { isObject, kindOf } from './account-common.mjs';

export const PATH = '/ad/api/creation/v1/ad/search-ad-group';
/** The one combination ever captured: 推直播间, FEED, no scene. */
export const CAPTURED = Object.freeze({ marGoal: '2', campaignType: '1', campaignScene: '0' });

export const options = { ...LIST_OPTIONS, ...ACCOUNT_OPTIONS, keyword: { type: 'string' }, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy qianchuan account-ad-groups — the account's 计划组 (plan groups) as the creation form's group picker lists them (read only)

  --keyword <text>     the picker's search text (default: empty, as captured)
${ACCOUNT_HELP}${LIST_HELP.replace('rows per request', 'rows per request (default 20, as the page; at most 50 here — larger sizes have not been tried)')}  --no-open            do not open a background tab when no 千川 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Same request as the 标准推广 creation page: GET /ad/api/creation/v1/ad/search-ad-group with marGoal 2 (推直播间), campaignType 1 (通投广告 / FEED), campaignScene 0 — the only combination that
was captured, so the only one offered. Only an EMPTY list has been seen (the account had no plan group): rows are returned exactly as the platform sends them, their fields (and any unit)
are unknown, and a result with rows says rowShape: "unverified". total is the platform's own count; complete is true only when every one of those rows was read. There is no command here
that creates, edits or deletes a plan group (the create dialog's request layer and any edit / delete were not found in the front-end code). An empty first page beside a positive
total is SCHEMA_MISMATCH, not an empty result.
`;

/** One answer's rows and total, checked against the contract above. `page` is the page that was asked for (default 1, the strict case: an empty FIRST page beside a positive total is refused). */
export function groupPage(json, what, { page = 1 } = {}) {
    const data = objectField(json, 'data', what);
    const rows = rowsField(data, 'campaignInfos', what);
    rows.forEach((row, i) => {
        if (!isObject(row)) throw mismatch(what, `row ${i} of "campaignInfos" is ${kindOf(row)}, not an object`);
        if (Object.keys(row).length === 0) throw mismatch(what, `row ${i} of "campaignInfos" is an empty object, which says nothing about a plan group`);
    });
    const stats = data.campaignStatsMap;
    if (!isObject(stats)) throw mismatch(what, `"campaignStatsMap" is ${kindOf(stats)}, not an object`);
    const pagination = objectField(data, 'pagination', what);
    const total = totalField(pagination, 'totalNum', what);
    if (rows.length === 0 && total > 0 && page === 1) throw mismatch(what, `"campaignInfos" is an empty list although totalNum is ${total}`);
    if (rows.length > total) throw mismatch(what, `the page has ${rows.length} rows but totalNum is ${total}`);
    return { list: rows, total, statsEntries: Object.keys(stats).length };
}

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    checkAccountOption(opts);
    const paging = listOptions(opts, { defaultPageSize: 20, maxPageSize: 50 });
    if (opts.keyword !== undefined && opts.keyword.length > 100) throw usageError('--keyword is at most 100 characters');
    const keyword = opts.keyword ?? '';
    const t = await makeTransport(site, opts, ctx);
    try {
        const account = await qianchuanContext(t, opts);
        let statsEntries = 0;
        const list = await readList({
            name: '计划组列表', ...paging, firstPage: 1,
            readPage: async (page, pageSize) => {
                const what = `计划组列表 page ${page}`;
                const answer = groupPage(await readJson(t, site, accountGet(site, account, PATH, { ...CAPTURED, page, pageSize, keyword }), { what }), what, { page });
                statsEntries += answer.statsEntries;
                return { list: answer.list, total: answer.total };
            },
        });
        return {
            result: {
                site: site.id, command: 'account-ad-groups', scope: { goal: 'live (marGoal 2)', campaignType: 'FEED (1)', campaignScene: 0 }, keyword, ...list,
                statsEntries, ...(list.returned > 0 ? { rowShape: 'unverified' } : {}), empty: list.returned === 0,
                evidence: { grade: 'A (one empty answer captured)', rows: 'never seen' },
            },
        };
    } finally {
        t.close();
    }
}
