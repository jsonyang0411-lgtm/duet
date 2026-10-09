// `fxg chance-statistics`: the 商机中心 「我的线索」 statistics — the operator's own submissions and their offline results.
//
// Same request the 商机中心 page (/ffa/bu/NewBusinessCenter) sends (captured 2026-09-28): GET
// /api/commop/business_chance_center/clue/my/statistics?terminal_type=0. The page also puts `_lid` in the query; it is not sent.
// terminal_type 0 is the only value seen; fixed here.
//
// Answer contract (seen 2026-09-28): { code: 0, message: "", data: { …20 numbers… }, base_resp: { status_code: 200,
// status_message } } (the answer has no `msg` and its base_resp.status_code is 200, not 0: only the top-level code is judged).
// The 20 fields, with the projection's names (the platform's names in camelCase):
//   counts of submissions: allSubmitRecordLatest30Cnt, allSubmitRecordCnt, allAutoSubmitRecordLatestCnt, hasObtainProfitProductCnt,
//     unObtainProfitProductCnt, hotItemTaskPublishedProductCnt, hotItemTaskNotApprovedCnt;
//   the last 30 days' approved submissions, in three variants — the shop itself, "_peer_excellent" (an excellent-peer benchmark;
//     the fractional ones are floats) and "_previous" (the period before): offlineLatest30SubmitApproved Cnt / Gmv / ExposureCnt /
//     SearchboostExposureCnt + PeerExcellent / Previous;
//   offlineDataStatisticsDate: 10 digits, epoch seconds — in the capture the year is 2026 and the value is exactly Beijing midnight,
//     so it is a date; it is also given as offlineDataDate (YYYY-MM-DD, Beijing).
// The captured figures of the shop itself could not fix a unit, so nothing here proves one: the *Gmv fields (an integer for the shop,
// a float for the benchmark) are the platform's own numbers with no verified unit.
//
// Not seen: a shop figure that fixes a unit, another terminal_type, an answer without one of the 20 fields. A field the answer lacks
// (or sends as null) has no value: it is listed in `missing` and is null in the projection; a field that is there has to be a number
// (a string, boolean, list or object is a changed answer: SCHEMA_MISMATCH, never a value printed as a count); an answer with none of
// the 20 is SCHEMA_MISMATCH.

import { readJson, objectField, beijingTime } from '../../read.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { bizRequest, kindOf, mismatch } from './chance-common.mjs';

const TERMINAL_TYPE = 0;

export const FIELDS = Object.freeze([
    'all_submit_recordLatest30_cnt', 'all_submit_record_cnt', 'all_auto_submit_record_latestCnt', 'has_obtain_profit_product_cnt',
    'un_obtain_profit_product_cnt', 'hot_item_task_published_product_cnt', 'hot_item_task_not_approved_cnt',
    'offline_latest30_submit_approved_cnt', 'offline_latest30_submit_approved_gmv', 'offline_latest30_submit_approved_exposure_cnt',
    'offline_latest30_submit_approved_searchboost_exposure_cnt',
    'offline_latest30_submit_approved_cnt_peer_excellent', 'offline_latest30_submit_approved_gmv_peer_excellent',
    'offline_latest30_submit_approved_exposure_cnt_peer_excellent', 'offline_latest30_submit_approved_searchboost_exposure_cnt_peer_excellent',
    'offline_latest30_submit_approved_cnt_previous', 'offline_latest30_submit_approved_gmv_previous',
    'offline_latest30_submit_approved_exposure_cnt_previous', 'offline_latest30_submit_approved_searchboost_exposure_cnt_previous',
    'Offline_Data_Statistics_Date',
]);

/** The platform's snake_case field name as a camelCase key: all_submit_recordLatest30_cnt → allSubmitRecordLatest30Cnt. */
export function camel(name) {
    return name.split('_').map((part, i) => (i === 0 ? part.charAt(0).toLowerCase() + part.slice(1) : part.charAt(0).toUpperCase() + part.slice(1))).join('');
}

export const options = { raw: { type: 'boolean' }, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy fxg chance-statistics — the 商机中心 「我的线索」 statistics of the operator's own shop (read only)

  --raw                keep the platform's whole answer
  --no-open            do not open a background tab when no 抖店 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

One request. The projection is the answer's 20 numbers under the platform's names in camelCase (offlineLatest30SubmitApproved…
for the shop itself, with …PeerExcellent (a benchmark) and …Previous variants; submission counts), plus offlineDataDate.
Units: counts as sent; …Gmv are the platform's own numbers with no verified unit (the …PeerExcellent figures are floats);
offlineDataDate is the answer's epoch seconds as YYYY-MM-DD, Beijing time.
Empty: a statistic of 0 is the platform's own 0; a field the answer lacks (or sends as null) is null and listed in "missing"; a field that
is there but not a number, or an answer with none of the 20 fields, is SCHEMA_MISMATCH, never a set of zeros (--raw does not insist on
the fields, only on "data").
Not verified: the unit of the …Gmv fields; terminal types other than 0; the HTTP form.
`;

/** The projected numbers of one answer; fields the answer lacks (or sends as null) are null and listed in `missing`. */
export function statisticsRow(json, what = '商机线索统计') {
    const data = objectField(json, 'data', what);
    const missing = FIELDS.filter((f) => data[f] === undefined || data[f] === null);
    if (missing.length === FIELDS.length) throw mismatch(what, 'none of the 20 statistics fields is in "data"');
    for (const f of FIELDS) {
        const v = data[f];
        if (v !== undefined && v !== null && !Number.isFinite(v)) throw mismatch(what, `"${f}" is ${kindOf(v)}, not a number`);
    }
    const row = Object.fromEntries(FIELDS.map((f) => [camel(f), data[f] ?? null]));
    const stamp = typeof data.Offline_Data_Statistics_Date === 'number' ? beijingTime(data.Offline_Data_Statistics_Date) : null;
    return { missing, row: { ...row, offlineDataDate: stamp ? stamp.slice(0, 10) : null } };
}

export async function run(opts, ctx) {
    const site = SITES.fxg;
    const t = await makeTransport(site, opts, ctx);
    try {
        const what = '商机线索统计';
        const request = bizRequest(site, 'clue/my/statistics', { query: { terminal_type: TERMINAL_TYPE } });
        const json = await readJson(t, site, request, { what });
        // --raw is how a changed answer is looked at, so it does not insist on the 20 fields; it still needs `data`.
        if (opts.raw) objectField(json, 'data', what);
        const shaped = opts.raw ? null : statisticsRow(json, what);
        return {
            result: {
                site: site.id, command: 'chance-statistics', request: { terminalType: TERMINAL_TYPE },
                ...(opts.raw ? { response: json } : { ...(shaped.missing.length ? { missing: shaped.missing } : {}), statistics: shaped.row }),
            },
        };
    } finally {
        t.close();
    }
}
