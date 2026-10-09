// `compass activity-list`: the platform's promotion activities (大促 / 活动) the shop can see, with the shop's own result in each —
// 罗盘 营销 › 活动分析 (page /shop/activity-analysis; CP-11).
//
// Same request the page sends (captured 2026-09-28): GET /compass_api/shop/mall/activity_analysis/activity_list
//   sort_field project_start_time, is_asc false, page_no, page_size 10, index_selected pay_amt,product_show_pv,gpm,refund_amt,product_click_ratio,
//   with the app's two headers x-e2e-platform: compass and Agw-Js-Conv: str (the captured request carries both; common.mjs APP_HEADERS).
// No date is sent: the list is not windowed by the caller. No filter, no other sort: the answer came ordered by project_start_time,
// newest first (confirmed on the rows of page 1: start times descend), which is the only order offered.
//
// Answer contract (seen 2026-09-28, page 1, which held every row: page_result.total equalled the rows shown, below the page size): { st: 0, msg: "", data: [row…], meta: [column heads…],
//   page_result: { page_no, page_size, total } } — rows at the top level. Each row { cell_info } with
//   project_info: { project_info_children: { cell_type 4, children: [ { cell_info: { id, name, parent_id, status } } ] } } — ONE child on every row,
//     each of id / name / parent_id a text cell (cell_info.<n>.<n>_value.value.value_str; the id is 14 characters, parent_id was empty on all
//     rows) and status a number cell { unit 5, value } (one and the same value on every row captured: its meaning is not established — the page passes it on as
//     activity_status and names no state);
//   project_start_time / project_end_time: nested metric cells (…_index_values.index_values.value) of unit 2 (TIME) holding 10-digit numbers.
//     The page renders them as `moment(1e3*Number(value)).format("YYYY/MM/DD")` (compass/marketing/static/js/async/shop_activity_analysis.
//     0b72ef4e.js @7000): EPOCH SECONDS (start <= end on every row). startDate / endDate here are that read in Beijing time (unverified against the display);
//   pay_amt, gpm, refund_amt (unit 3 in the capture), product_show_pv (unit 5), product_click_ratio (unit 4): nested metric cells; the shop's
//     figures — on most rows every one of them was { unit: 6 } (no figure: the shop took no part, or nothing was counted; not established),
//     on the others they carried numbers. pay_amt and product_show_pv also carry extra_value { promotion_incr_ratio (unit 4), promotion_incr_value (unit 3) }
//     — the platform's own names for the promotion's increment; passed on as cells, meaning not established.
// The page's own column titles: 活动名称, 活动开始时间, 活动结束时间, 累计商品曝光次数, 累计成交订单数, 累计用户支付金额. Units 3 / 4 / 5 are the
// project's (fen, fraction, count); the page's display was not compared. A cell of unit 6 has no number even when one sits next to it.
//
// Every row must carry its project_info child (one, with an id) and the seven nested metric cells (all 9 captured rows did), or it is
// SCHEMA_MISMATCH; so is a first page with no rows while the total counts some.
//
// Not seen: a page after the first, an empty list, a row with more than one child, another status, an activity with a parent_id.
// HTTP form: not yet checked.

import { LIST_OPTIONS, beijingTime, readJson, readList } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { makeTransport } from '../request-options.mjs';
import { APP_HEADERS, mismatch } from './common.mjs';
import { cellValue, firstPageHasRows, flatListPage, nestedIndex, nestedMetric, rankListHelp, rankPaging } from './market-common.mjs';
import { readCell } from './promise-common.mjs';

export const PATH = '/compass_api/shop/mall/activity_analysis/activity_list';
export const PAGE_SIZE = 10;
export const INDEX_SELECTED = 'pay_amt,product_show_pv,gpm,refund_amt,product_click_ratio';
const METRICS = ['pay_amt', 'product_show_pv', 'gpm', 'refund_amt', 'product_click_ratio'];
const TIMES = ['project_start_time', 'project_end_time'];

export const options = { ...LIST_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy compass activity-list — 罗盘 活动分析: the platform's promotion activities and the shop's own result in each (read only)

${rankListHelp(PAGE_SIZE)}  --no-open            do not open a background tab when no 罗盘 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

The page's own request: newest activity first (sort_field project_start_time, descending — the only order offered; no date, no filter is
sent). Each row: activityId, name, parentId (null when empty), statusCode (the platform's number; its meaning is not established), startTimestamp
and endTimestamp (the platform's numbers, unit code 2 = TIME: the page renders them as epoch seconds — 10-digit values, start <= end on
every row) with startDate / endDate (that read in Beijing time; not verified against the display), and metrics — the shop's OWN figures in the
activity: { unit, unitCode, value, extra } for pay_amt (fen = 分, the page shows 元 = / 100), product_show_pv (count), gpm (fen), refund_amt
(fen), product_click_ratio (a fraction). A metric of unit none has no figure: most rows captured had none at all (the shop took no part,
or nothing was counted — not established); the value is then null, never 0. extra (pay_amt, product_show_pv) are the cells the platform sends
in extra_value, promotion_incr_ratio and promotion_incr_value, as { value, unit, unitCode } — meanings not established beyond their names.
total is the platform's own count of the list.
--raw keeps the platform's rows as they are, but every row is still read the same way: a row that cannot be read (an extra_value that is not an object, a cell that
is not a cell …) is SCHEMA_MISMATCH with --raw too, never a quiet success.
Not verified: the page's display, pages after the first, an empty list, the status codes, the HTTP form.
`;

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** The one child of a row's project_info (the page reads children[0]); more than one, or none, is a changed answer. */
function projectChild(row, what) {
    const holder = row?.cell_info?.project_info?.project_info_children;
    if (!isObject(holder) || !Array.isArray(holder.children)) return null;
    if (holder.children.length !== 1) throw mismatch(what, `a row's project_info holds ${holder.children.length} children, not the one every row seen held`);
    const child = holder.children[0];
    return isObject(child) && isObject(child.cell_info) ? child.cell_info : null;
}

/** A text cell of the project child (cell_info.<name>.<name>_value.value.value_str), or null when empty. */
function childText(child, name) {
    const s = child?.[name]?.[`${name}_value`]?.value?.value_str;
    return typeof s === 'string' && s !== '' ? s : null;
}

/** One page of the activity list, checked against the contract above. Exported for tests. */
export function activityPage(json, what = 'activity-list') {
    const page = flatListPage(json, what, (row) => childText(projectChild(row, what), 'id'), 'activity id', [...METRICS, ...TIMES]);
    // What every one of the 9 captured rows carried besides its id: a name (text) and a status (a number cell). Missing either is a changed answer.
    page.list.forEach((row, i) => {
        const child = projectChild(row, what);
        if (childText(child, 'name') === null) throw mismatch(what, `row ${i} of "data" has no activity name`);
        const status = child?.status?.status_value?.value;
        if (!isObject(status) || typeof status.unit !== 'number' || (status.unit !== 6 && typeof status.value !== 'number')) {
            throw mismatch(what, `row ${i} of "data" has no status number cell`);
        }
    });
    return page;
}

/** An epoch-seconds cell as { timestamp, date }: null / null when the cell has no number. */
function timeOf(row, name) {
    const v = cellValue(nestedIndex(row, name)?.value);
    return { timestamp: v, date: v === null ? null : beijingTime(v)?.slice(0, 10) ?? null };
}

function extraOf(row, name, what) {
    const extra = nestedIndex(row, name)?.extra_value;
    if (extra === undefined || extra === null) return {};
    if (!isObject(extra)) throw mismatch(what, `${name}'s "extra_value" is not an object`);
    return Object.fromEntries(Object.entries(extra).map(([k, x]) => {
        if (!isObject(x)) throw mismatch(what, `${name}'s extra_value.${k} is not a cell`);
        return [k, readCell(x, `${what} ${name} extra_value.${k}`)];
    }));
}

/** One activity row as documented in the help. Exported for tests. */
export function activityRow(row) {
    const what = 'activity-list';
    const child = projectChild(row, what);
    const statusCell = child?.status?.status_value?.value;
    const start = timeOf(row, 'project_start_time');
    const end = timeOf(row, 'project_end_time');
    return {
        activityId: childText(child, 'id'),
        name: childText(child, 'name'),
        parentId: childText(child, 'parent_id'),
        statusCode: isObject(statusCell) ? cellValue(statusCell) : null,
        startTimestamp: start.timestamp, startDate: start.date, endTimestamp: end.timestamp, endDate: end.date,
        metrics: Object.fromEntries(METRICS.map((m) => {
            const { lastValue, changeRatio, ...figure } = nestedMetric(row, m);
            return [m, { ...figure, extra: extraOf(row, m, what) }];
        })),
    };
}

export async function run(opts, ctx) {
    const site = SITES.compass;
    const paging = rankPaging(opts, { pageSize: PAGE_SIZE });
    const t = await makeTransport(site, opts, ctx);
    try {
        const list = await readList({
            name: '活动列表', ...paging, firstPage: 1,
            readPage: async (page, pageSize) => {
                const what = `活动列表 page ${page}`;
                const request = buildRequest({
                    site, path: PATH,
                    query: { sort_field: 'project_start_time', is_asc: 'false', page_no: String(page), page_size: String(pageSize), index_selected: INDEX_SELECTED },
                    headers: APP_HEADERS,
                });
                const got = activityPage(await readJson(t, site, request, { what }), what);
                // every row is read once here whatever the mode (runList in analysis-common does the same): a row the projection cannot read is a changed answer in --raw too
                got.list.forEach((row) => activityRow(row));
                return firstPageHasRows(got, page, what);
            },
            rowKey: (row) => childText(projectChild(row, 'activity-list'), 'id'),
            project: opts.raw ? null : activityRow,
        });
        return { result: { site: site.id, command: 'activity-list', ...list } };
    } finally {
        t.close();
    }
}
