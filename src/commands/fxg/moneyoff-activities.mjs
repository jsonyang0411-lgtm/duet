// `fxg moneyoff-activities`: the shop's 满减 (full-discount) activities, row by row — name, tiers, time, status — from the 满减 page's own list request. Read only. MODULE-MAP FX-09.
//
// The request is the one captured on the 满减 page (2026-09-28, capture fxg-moneyoff; grade A for the default request): GET /marketing/activity/v1/query_full_discount_activity
// ?activity_status=0&page=1&pageSize=20&_bid=ecom_market_shop&appid=1 — the same request `fxg marketing-moneyoff` sends, whose page and HTTP samples (2026-09-29, once each) were answered.
// What this command adds is the ROWS, read from the page's own code (grade B; moneyoff-common.mjs has the places): the list page reads them from `data.data` (absent in the one answer seen,
// which was empty), keyed by activity_id, with the columns activity_name, discounts (tiers), start_time / end_time (unix seconds), activity_status, has_failed_operation and
// last_operate_failed. `--status` and `--name` are the page's own status filter and 活动名称 search (grade B: only activity_status 0 was ever sent on the wire; the name was never sent).
//
// Answer contract: `data` an object, `data.total` a count, `data.data` absent (no rows) or a list; every row an object with activity_id and a whole-number activity_status, every other field
// of the type the page reads it as when present. Contradictions are SCHEMA_MISMATCH, never an empty listing: total 0 with rows, a FIRST page with no rows and a positive total, a page that
// opens with the first row of an earlier one. Pages count from 1, 20 rows each (the page's size; 10 is the page's other choice).
//
// Not seen: any row on the wire (so every row field, the tier units and the time format are the page's code, not an observation), activity_status other than 0, the name search, other page
// sizes, page 2 onwards, the HTTP form of anything but the default request.

import { usageError } from '../../errors.mjs';
import { LIST_OUTPUT_HELP } from '../../list-output.mjs';
import { LIST_OPTIONS, readJson, readList } from '../../read.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { MARKET_DEFAULT_PAGES, marketPaging } from './marketing-common.mjs';
import { PAGE_SIZE, STATUS_FILTER, activityRow, listPage, listRequest } from './moneyoff-common.mjs';

export const options = {
    status: { type: 'string' }, name: { type: 'string' }, ...LIST_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy fxg moneyoff-activities — the shop's 满减 activities, row by row: name, tiers, time, status (read only)

  --status <s>         ${Object.keys(STATUS_FILTER).join(' | ')} (default all): the page's own status filter
                       (activity_status ${Object.entries(STATUS_FILTER).map(([k, v]) => `${k} ${v}`).join(', ')}); only 0 has been sent on the wire
  --name <text>        the page's 活动名称 search (never sent on the wire; how it matches is not known)
  --page-size <n>      rows per request (default and maximum ${PAGE_SIZE}: the page's own size)
  --limit <n>          stop after this many rows
  --max-pages <n>      stop after this many requests (default ${MARKET_DEFAULT_PAGES}; with --limit as many as it needs, at most 50)
  --raw                keep every field of the platform's rows instead of the projected columns
${LIST_OUTPUT_HELP}  --no-open            do not open a background tab when no 抖店 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

The request is the 满减 page's own list request (GET /marketing/activity/v1/query_full_discount_activity, the request \`fxg marketing-moneyoff\` sends); this command
also reads the ROWS, from data.data, as the page's own code does. Each row: activityId (the id \`fxg moneyoff-detail\` and \`fxg moneyoff-disable\` take), name,
status and statusName (1 未开始, 2 进行中, 3 已结束, 4 已失效, 7 处理中: the page's names), type and typeName (1 满N元优惠, 2 满N件优惠), discountType and its
enum name, tiers (the platform's condition_value and discount, and the page's own text for the tier, e.g. 满2件打9.5折), startTime / endTime (Beijing time),
hasFailedOperation, lastOperateFailed.
Units: a price condition and a 减 amount are in 分 (the page divides them by 100), a 打折 discount in tenths (95 = 9.5折), a 满N件 condition is a count — all from
the page's code, never checked against a page on screen.
Empty: data.total 0 with no data.data (the one answer ever seen) is an empty, complete listing for this request; total 0 with rows, a first page with no rows
and a positive total, or a row without activity_id / activity_status is SCHEMA_MISMATCH. The page notes it lists only activities whose end time is within half a year of now (「仅支持查看结束时间距今半年内的活动」).
Evidence: the default request was captured on the wire (an EMPTY answer); the rows, the filters and the units are grade B (the page's code); no row has ever
been seen. Not verified: any row, other statuses, the name search, page 2 onwards; the HTTP form beyond the empty default request.
`;

/** The options as the request needs them; every usage error is raised here, before a transport exists. */
export function readFilters(opts) {
    const statusName = opts.status ?? 'all';
    if (!Object.hasOwn(STATUS_FILTER, statusName)) throw usageError(`--status must be one of: ${Object.keys(STATUS_FILTER).join(', ')} (got ${JSON.stringify(String(statusName)).slice(0, 40)})`);
    let name = null;
    if (opts.name !== undefined) {
        if (opts.name === '' || opts.name.length > 100 || /[\u0000-\u001f\u007f]/.test(opts.name)) throw usageError('--name must be the text of an activity name (1 to 100 characters, no control characters)');
        name = opts.name;
    }
    return { statusName, status: STATUS_FILTER[statusName], name };
}

export async function run(opts, ctx) {
    const site = SITES.fxg;
    const { statusName, status, name } = readFilters(opts);
    const paging = marketPaging(opts, { pageSize: PAGE_SIZE });
    const t = await makeTransport(site, opts, ctx);
    try {
        const list = await readList({
            name: '满减活动', ...paging, firstPage: 1,
            readPage: async (page, pageSize) => {
                const what = `满减活动 page ${page}`;
                return listPage(await readJson(t, site, listRequest(site, { status, name, page, pageSize }), { what }), what, { page });
            },
            rowKey: (row) => String(row.activity_id),
            project: opts.raw ? null : activityRow,
        });
        const empty = list.total === 0 && list.returned === 0;
        return {
            result: {
                site: site.id, command: 'moneyoff-activities', request: { status: statusName, activityStatus: status, name },
                ...list,
                ...(empty ? { note: `the platform reports no 满减 activity for this request (activity_status ${status}${name === null ? '' : ', the name search'}); activity_status 0 is the page's own "all" (its list's first load), read from the page's code` } : {}),
            },
        };
    } finally {
        t.close();
    }
}
