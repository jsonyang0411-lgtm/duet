// `qianchuan async-inefficient-plans`: the 低效计划 (inefficient plans) the 全域推广 plan table offers to clean up — plans with no spend and no operation in the last 30 days — exactly
// as that dialog lists them (QC-18). It only READS; `qianchuan async-plan-delete-inefficient` is the delete that dialog's 一键删除 button sends.
//
// THE DIALOG (plan-table app `qc/uni-pmc`, bundle store qianchuan, index~11.bf37012b.js @59500-66800, read 2026-09-30): "发现N条近30天无消耗且无操作的低效计划" — the list it opens is
//   POST /ad/api/pmc/v1/uni-promotion/ad/list-required?aavid&gfversion   (the plan table's request layer `hj`: the account in the QUERY, the body exactly as below, no _origin_ajax_)
//   { mar_goal: 1, page: 1, page_size: 100, order_by_type: 2, order_by_field: "create_time", metrics: ["stat_cost_for_roi2", "total_prepay_and_pay_settle_roi2_1h",
//     "total_prepay_and_pay_settle_overall_roi2_1h"], start_time: "<today − 30 days> 00:00:00", end_time: "<today> 23:59:59", listModules: [10], uniPromShopView: 1,
//     CustomFilterType: 1, ad_cost_status: 2, dataSetKey: "overall_roi_promotion_list_for_product" }                                                  (@61900-62500, `en`)
// The page keeps the FIRST 100 (page_size 100, page 1 only, `slice(0, 100)`, de-duplicated by id) and says so: "因数据加载原因仅为您展示前100条低效计划，全部计划可到列表页筛选“低效计划”查看".
// It reads the answer as data.adInfos (`?? []`), data.adStatsMap (`?? {}`), data.pagination.totalNum (`?? rows`), and per plan { id, name, roi, cost, isOverall }: cost = adStatsMap[id].metrics
// .statCostForRoi2, roi = metrics.totalPrepayAndPaySettleOverallRoi21H for an isOverall plan (综合营销 — `Number(autoManageCmd.adlabScene ?? adlabScene ?? 0) === 1`) else
// metrics.totalPrepayAndPaySettleRoi21H, each cell shown as `valueStr ?? String(value ?? "-")`. THE SAME ENDPOINT AND ANSWER FAMILY as `qianchuan uni-campaigns` (captured 2026-09-28, flat
// body): adInfos, adStatsMap { <plan id>: { metrics { <camelCase metric>: { value, controlType, valueStr } } } }, pagination { page, pageSize, totalPage?, totalNum? } — an EMPTY answer
// was captured without totalNum.
//
// GRADE B: the request is the dialog's own code; no answer to THIS body (its dataSetKey, `CustomFilterType`, `ad_cost_status: 2`) was ever captured — the account had no such plan and never opened
// the dialog. Checked here: `data` is an object; adInfos is a list and adStatsMap an object (both in every captured answer of the endpoint); pagination is an object whose totalNum, when
// there, is a count (absent only with no rows: the captured empty answers carry none; with rows it is SCHEMA_MISMATCH; no rows beside a positive count is SCHEMA_MISMATCH too — the answer
// contradicts itself, and "empty: true" beside "total: 5" would tell the caller there is nothing to clean up); a row is an object with an id (a string of digits or a safe integer; a
// larger JSON number has lost its digits), a `name` that is text when present, an adlabScene that is a whole number when present; two rows with the same id, more rows than totalNum, and a stats
// entry or a metric cell of another shape are SCHEMA_MISMATCH. A plan without a stats entry or a cell shows null (the page shows "-"). Units: the platform's number in the unit of its own
// text (valueStr); not derived. `complete` is true only when every candidate the platform counted is in the list (the page lists at most 100).
// What is NOT known: how the platform defines "inefficient" beyond the dialog's words, whether plans beyond the first 100 are offered to the delete, and the answer itself.
// The HTTP form has not been sampled.

import { beijingDate, objectField, readJson, rowsField, totalField } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { makeTransport } from '../request-options.mjs';
import { ACCOUNT_HELP, ACCOUNT_OPTIONS, accountQuery, checkAccountOption, mismatch, qianchuanContext } from './common.mjs';
import { isObject, kindOf } from './account-common.mjs';
import { idText } from './report-common.mjs';

export const CANDIDATES_PATH = '/ad/api/pmc/v1/uni-promotion/ad/list-required';
/** The dialog's own page size and the only page it reads. */
export const CANDIDATE_LIMIT = 100;
/** The dialog's look-back: 30 days, today included at the end. */
export const LOOKBACK_DAYS = 30;
export const COST_METRIC = 'statCostForRoi2';
export const ROI_METRIC = 'totalPrepayAndPaySettleRoi21H';
export const ROI_OVERALL_METRIC = 'totalPrepayAndPaySettleOverallRoi21H';

export const options = { raw: { type: 'boolean' }, ...ACCOUNT_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy qianchuan async-inefficient-plans — the 低效计划 the plan table offers to delete: no spend and no operation in 30 days (read only)

${ACCOUNT_HELP}  --raw                keep the platform's rows, stats and pagination as sent instead of the projection
  --no-open            do not open a background tab when no 千川 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

One request: POST ${CANDIDATES_PATH} with the body of the 一键删除低效计划 dialog (推商品 plans; ad_cost_status 2, CustomFilterType 1, the last ${LOOKBACK_DAYS} days, page 1 of ${CANDIDATE_LIMIT} — the
page shows the first ${CANDIDATE_LIMIT} and so does this). Per plan: id, name, isOverall (综合营销 plan), cost and roi (the last ${LOOKBACK_DAYS} days: { value, text }; units are the platform's own). total is the platform's
own count of inefficient plans; complete is true only when all of them are in the list. An empty list means "the platform counted no inefficient plan" (an empty list beside a positive count is SCHEMA_MISMATCH). The delete this list feeds is
qianchuan async-plan-delete-inefficient (it deletes only plans this list shows). Evidence: grade B (the dialog's front-end code); no answer to this request body has been captured. The HTTP form has not been sampled.
`;

/** The dialog's request body, key for key (the page's `en`): the window is the last 30 days ending today, Beijing time. */
export function candidatesBody(nowMs) {
    return {
        mar_goal: 1, page: 1, page_size: CANDIDATE_LIMIT, order_by_type: 2, order_by_field: 'create_time',
        metrics: ['stat_cost_for_roi2', 'total_prepay_and_pay_settle_roi2_1h', 'total_prepay_and_pay_settle_overall_roi2_1h'],
        start_time: `${beijingDate(-LOOKBACK_DAYS, nowMs)} 00:00:00`, end_time: `${beijingDate(0, nowMs)} 23:59:59`,
        listModules: [10], uniPromShopView: 1, CustomFilterType: 1, ad_cost_status: 2, dataSetKey: 'overall_roi_promotion_list_for_product',
    };
}

export const candidatesRequest = (account, nowMs) => buildRequest({
    site: SITES.qianchuan, path: CANDIDATES_PATH, method: 'POST', query: accountQuery(account), body: candidatesBody(nowMs),
});

/** A stats cell as the dialog shows it: `valueStr ?? String(value ?? "-")`; null for a plan without one. A cell of another shape is SCHEMA_MISMATCH. */
function cell(metrics, key, what, id) {
    if (metrics === null || !Object.hasOwn(metrics, key)) return null;
    const c = metrics[key];
    if (c === undefined || c === null) return null;
    if (!isObject(c)) throw mismatch(what, `plan ${id}: metric ${key} is ${kindOf(c)}, not a cell`);
    if (c.valueStr !== undefined && c.valueStr !== null && typeof c.valueStr !== 'string') throw mismatch(what, `plan ${id}: ${key}.valueStr is ${kindOf(c.valueStr)}, not text`);
    if (c.value !== undefined && c.value !== null && typeof c.value !== 'number' && typeof c.value !== 'string') throw mismatch(what, `plan ${id}: ${key}.value is ${kindOf(c.value)}, not a number or text`);
    const value = c.value === undefined ? null : c.value;
    return { value, text: typeof c.valueStr === 'string' ? c.valueStr : value === null ? '-' : String(value) };
}

/** A whole number the page reads with Number(): absent is null; a number or a string of digits is itself; anything else is SCHEMA_MISMATCH. */
function wholeOrNull(v, what, field) {
    if (v === undefined || v === null) return null;
    if (typeof v === 'number' && Number.isSafeInteger(v)) return v;
    if (typeof v === 'string' && /^-?\d{1,9}$/.test(v)) return Number(v);
    throw mismatch(what, `"${field}" is ${kindOf(v)}, not a whole number`);
}

/** One candidate row, checked and projected (`stats` is the answer's adStatsMap). */
export function candidateRow(raw, stats, what) {
    if (!isObject(raw)) throw mismatch(what, `a row is ${kindOf(raw)}, not an object`);
    const id = idText(raw.id, what, 'id');
    if (raw.name !== undefined && raw.name !== null && typeof raw.name !== 'string') throw mismatch(what, `plan ${id}: "name" is ${kindOf(raw.name)}, not text`);
    const manage = raw.autoManageCmd;
    if (manage !== undefined && manage !== null && !isObject(manage)) throw mismatch(what, `plan ${id}: "autoManageCmd" is ${kindOf(manage)}, not an object`);
    // the page's test: Number(autoManageCmd?.adlabScene ?? adlabScene ?? 0) === 1
    const scene = wholeOrNull(manage?.adlabScene, what, 'autoManageCmd.adlabScene') ?? wholeOrNull(raw.adlabScene, what, 'adlabScene') ?? 0;
    const isOverall = scene === 1;
    const entry = Object.hasOwn(stats, id) ? stats[id] : undefined;
    if (entry !== undefined && entry !== null && !isObject(entry)) throw mismatch(what, `plan ${id}: its adStatsMap entry is ${kindOf(entry)}, not an object`);
    const metrics = entry?.metrics;
    if (metrics !== undefined && metrics !== null && !isObject(metrics)) throw mismatch(what, `plan ${id}: its stats "metrics" is ${kindOf(metrics)}, not an object`);
    const m = isObject(metrics) ? metrics : null;
    return {
        id, name: typeof raw.name === 'string' && raw.name !== '' ? raw.name : null, isOverall,
        cost: cell(m, COST_METRIC, what, id), roi: cell(m, isOverall ? ROI_OVERALL_METRIC : ROI_METRIC, what, id),
    };
}

/**
 * The candidates of one answer, checked: { rows (the platform's own adInfos), stats, total (a count, or null when the platform sent none — only with no rows) }. See the header.
 */
export function candidatePage(json, what) {
    const data = objectField(json, 'data', what);
    const rows = rowsField(data, 'adInfos', what);
    const stats = objectField(data, 'adStatsMap', what);
    const pagination = objectField(data, 'pagination', what);
    const total = totalField(pagination, 'totalNum', what, { required: false });
    if (total === null && rows.length > 0) throw mismatch(what, `${rows.length} plan(s) came without pagination.totalNum, which the platform sends whenever there are rows`);
    if (rows.length === 0 && total !== null && total > 0) throw mismatch(what, `"adInfos" is an empty list although totalNum is ${total}`);
    if (total !== null && rows.length > total) throw mismatch(what, `the answer has ${rows.length} rows but totalNum is ${total}`);
    // every row is checked whether or not it is projected afterwards (--raw changes what is returned, never whether the answer is checked)
    const ids = rows.map((row) => candidateRow(row, stats, what).id);
    if (new Set(ids).size !== ids.length) throw mismatch(what, 'two rows carry the same plan id (the page de-duplicates them: a listing that shifted while it was read)');
    return { rows, stats, total };
}

/** Read the dialog's list: ONE request. The projection and the platform's own count come with it. */
export async function readCandidates(t, account, nowMs) {
    const what = '低效计划列表 list-required (一键删除低效计划)';
    const page = candidatePage(await readJson(t, SITES.qianchuan, candidatesRequest(account, nowMs), { what }), what);
    const candidates = page.rows.map((row) => candidateRow(row, page.stats, what));
    return {
        page, candidates, total: page.total, returned: candidates.length,
        complete: page.total === null ? candidates.length === 0 : candidates.length === page.total,
    };
}

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    checkAccountOption(opts);
    const nowMs = (ctx.now ?? Date.now)();
    const t = await makeTransport(site, opts, ctx);
    try {
        const account = await qianchuanContext(t, opts);
        const { page, candidates, total, returned, complete } = await readCandidates(t, account, nowMs);
        const body = candidatesBody(nowMs);
        return {
            result: {
                site: site.id, command: 'async-inefficient-plans', endpoint: `POST ${CANDIDATES_PATH}`,
                window: { start: body.start_time.slice(0, 10), end: body.end_time.slice(0, 10) }, pageSize: CANDIDATE_LIMIT,
                total, returned, complete, empty: returned === 0,
                ...(opts.raw ? { raw: { adInfos: page.rows, adStatsMap: page.stats } } : { candidates }),
                evidence: { grade: 'B', basis: 'the 一键删除低效计划 dialog\'s code (uni-pmc index~11 @61900); no answer to this request body captured' },
                note: 'the list the plan table offers to delete (the first 100); qianchuan async-plan-delete-inefficient deletes only plans listed here',
            },
        };
    } finally {
        t.close();
    }
}
