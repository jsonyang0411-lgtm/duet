// `fxg limitsales-activities`: the shop's 单品直降 / 限时限量购 activities (the 限时限量购 page's list), row by row. Read only. MODULE-MAP FX-11.
//
// EVIDENCE GRADE B: nothing of this request or its answer was captured on the wire — the page was captured (2026-09-28) but, for this shop, its own code showed the new-merchant guide instead of
// the list and sent no list request. The request and the answer's shape are read from the page's own code; limitsales-common.mjs has the places: GET
// /marketing/promotion/v1/listFlashWithTimeLimit with campaign_status and shop_stype ("" on the page's first load: every status, every discount type), page and pageSize (20, from 1), and
// the form's other filters only when filled in (title, product_id, business_code); the rows are `data.flash_list`, the count is the TOP-LEVEL `total`, `data.is_newcome` the page's new-merchant
// flag. Each row is keyed by campaign_id followed by merchant_activity_id (the page's own row key); `activityId` is merchant_activity_id — what `fxg limitsales-disable` takes — and null for a
// legacy activity (merchant_activity_id ""), which the page handles through an older endpoint.
//
// Answer contract: data an object; data.flash_list a list, or absent (no rows) beside a top-level total; total a count when present (missing: null, the read ends on a short page); an
// answer with neither a flash_list nor a total says nothing about how many rows there are and is SCHEMA_MISMATCH; every row an object with a whole-number campaign_status and an id; every
// other field of the type the page reads it as when present. Contradictions (total 0 with rows, a first page with no rows and a positive total, a page that opens with the first row of an
// earlier one) are SCHEMA_MISMATCH, never an empty listing.
//
// Not seen: everything on the wire — the request, any answer, the time format of begin_time / end_time (the page hands them to dayjs: a date text or milliseconds), what campaign_status ""
// selects beyond the page's own label 全部, page 2 onwards, the HTTP form. The page notes it lists only activities whose end time is within half a year of now.

import { usageError } from '../../errors.mjs';
import { LIST_OUTPUT_HELP } from '../../list-output.mjs';
import { LIST_OPTIONS, readJson, readList } from '../../read.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { parseReadIds } from './product-shelf-form.mjs';
import { MARKET_DEFAULT_PAGES, marketPaging } from './marketing-common.mjs';
import { BUSINESS_FILTER, DISCOUNT_FILTER, LIST_PATH, PAGE_SIZE, STATUS_FILTER, activityRow, listPage, listRequest, rowKeyOf } from './limitsales-common.mjs';

export const options = {
    status: { type: 'string' }, 'discount-type': { type: 'string' }, title: { type: 'string' }, 'product-id': { type: 'string' }, 'business-code': { type: 'string' },
    ...LIST_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

const pairs = (table) => Object.entries(table).map(([k, v]) => `${k} ${v === '' ? '""' : v}`).join(', ');

export const help = `dy fxg limitsales-activities — the shop's 单品直降 / 限时限量购 activities, row by row (read only)

  --status <s>         ${Object.keys(STATUS_FILTER).join(' | ')} (default all): the page's 活动状态 filter (campaign_status ${pairs(STATUS_FILTER)})
  --discount-type <t>  ${Object.keys(DISCOUNT_FILTER).join(' | ')} (default all): the page's 优惠类型 filter (shop_stype ${pairs(DISCOUNT_FILTER)})
  --title <text>       the page's 活动名称 search
  --product-id <id>    the page's 商品ID search (one product)
  --business-code <c>  ${Object.keys(BUSINESS_FILTER).join(' | ')}: the page's 活动类型 filter (business_code ${pairs(BUSINESS_FILTER)}); not sent when not given
  --page-size <n>      rows per request (default and maximum ${PAGE_SIZE}: the page's own size)
  --limit <n>          stop after this many rows
  --max-pages <n>      stop after this many requests (default ${MARKET_DEFAULT_PAGES}; with --limit as many as it needs, at most 50)
  --raw                keep every field of the platform's rows instead of the projected columns
${LIST_OUTPUT_HELP}  --no-open            do not open a background tab when no 抖店 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

The 限时限量购 page's own list request: GET ${LIST_PATH}, pages from 1. Each row: activityId (merchant_activity_id: what
\`fxg limitsales-disable\` takes; null for a legacy activity, legacy true), campaignId, title, status and statusName (1 未开始, 2 进行中, 3 已失效, 4 已结束,
6 处理中, 40 失效中, …: the page's names), discountType and its name (1 一口价, 2 直降, 3 打折), businessCode and its name (限时抢购 / 限量抢购 / 普通降价促销 /
抖极专属价), configScope (0 规格维度, 1 商品维度), preBeginTime / beginTime / endTime AS THE PLATFORM SENDS THEM (the page hands them to dayjs; their format was
never seen), products (productId, name; no image) and productTotal, hasRiskBlock, disablingDescription, hasFailedOperation, autoRenew. isNewcome is the
page's own new-merchant flag (data.is_newcome of the first page).
Empty: an empty data.flash_list, or none beside a total of 0, is an empty listing for this request; an answer with neither a data.flash_list nor a total
(nothing in it says how many there are), total 0 with rows, a first page with no rows and a positive total, or a row without campaign_status or an id is
SCHEMA_MISMATCH. The page lists only activities whose end time is within half a year of now (its own note).
Evidence grade B: the request and the answer's shape are read from the page's code; the page was captured but, for this shop, sent no list request (its
code showed the new-merchant guide instead). Not verified: everything on the wire, the time format, page 2 onwards, the HTTP form.
`;

function choose(opts, name, table) {
    const v = opts[name];
    if (v === undefined) return { name: null, value: null };
    if (!Object.hasOwn(table, v)) throw usageError(`--${name} must be one of: ${Object.keys(table).join(', ')} (got ${JSON.stringify(String(v)).slice(0, 40)})`);
    return { name: v, value: table[v] };
}

/** The options as the request needs them; every usage error is raised here, before a transport exists. */
export function readFilters(opts) {
    const status = choose(opts, 'status', STATUS_FILTER);
    const discount = choose(opts, 'discount-type', DISCOUNT_FILTER);
    const business = choose(opts, 'business-code', BUSINESS_FILTER);
    let title = null;
    if (opts.title !== undefined) {
        if (opts.title === '' || opts.title.length > 100 || /[\u0000-\u001f\u007f]/.test(opts.title)) throw usageError('--title must be the text of an activity name (1 to 100 characters, no control characters)');
        title = opts.title;
    }
    const productId = opts['product-id'] === undefined ? null : parseReadIds(opts['product-id'], { name: 'product-id', max: 1 })[0];
    return {
        status: status.name ?? 'all', campaignStatus: status.value ?? '', discountType: discount.name ?? 'all', shopStype: discount.value ?? '',
        title, productId, businessCode: business.value,
    };
}

export async function run(opts, ctx) {
    const site = SITES.fxg;
    const f = readFilters(opts);
    const paging = marketPaging(opts, { pageSize: PAGE_SIZE });
    const t = await makeTransport(site, opts, ctx);
    try {
        let isNewcome = null;
        const list = await readList({
            name: '限时限量购活动', ...paging, firstPage: 1,
            readPage: async (page, pageSize) => {
                const what = `限时限量购活动 page ${page}`;
                const request = listRequest(site, { status: f.campaignStatus, discount: f.shopStype, title: f.title, productId: f.productId, businessCode: f.businessCode, page, pageSize });
                const answer = listPage(await readJson(t, site, request, { what }), what, { page });
                if (page === 1) isNewcome = answer.isNewcome;
                return answer;
            },
            rowKey: rowKeyOf,
            project: opts.raw ? null : activityRow,
        });
        return {
            result: {
                site: site.id, command: 'limitsales-activities',
                request: { status: f.status, campaignStatus: f.campaignStatus, discountType: f.discountType, shopStype: f.shopStype, title: f.title, productId: f.productId, businessCode: f.businessCode },
                isNewcome, ...list,
            },
        };
    } finally {
        t.close();
    }
}
