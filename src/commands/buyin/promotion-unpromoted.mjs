// `buyin promotion-unpromoted`: the shop's 未推广商品 — the products the 推广管理 page's 未推广商品 tab lists, the ones `buyin promotion-create` can add to the promotion table
// (function BY-04). It is the read behind "what can I promote".
//
// EVIDENCE GRADE B FOR THE REQUEST, NONE FOR THE ANSWER. The tab's list is GET /api/promotion/batchGetProducts (the table's list function for that tab is GetProductsForPmt);
// that endpoint was captured twice with the query the OTHER pages send (the 新建计划 picker: page, pageSize, sug_type, product_ids; the home page: page, pageSize) and both
// answers were EMPTY, and the tab itself was never opened while a capture ran. The request below is what the table's own code builds for that tab, read offline: no answer of
// it has been seen, so the row fields are unknown and the default output is the SHAPE of each row (field names and value types, two levels deep, no value). --raw returns
// the rows as sent. The page reads is_pass (2 = the product cannot be promoted; unpass_reason says why) from a row.
//
// THE REQUEST (the 推广管理 chunk 1598_ba00bc86b5.js; checked against the bundle store): GET /api/promotion/batchGetProducts. The table assembles one query object for every
// tab — page, pageSize, page_size, the tab's filter, status, re_open_filter 0, traction_benefit_filter 0, rights_status_filter 0, price_level_filter — and the 未推广商品
// tab's default filter is title "" (the search text: a product name or id), is_new_platform true and is_opportunity_product false (true only when the page URL says so).
// The client's query builder skips undefined values and writes the rest as key=value, so the request is, in this key order:
//   page, pageSize, page_size, title, is_new_platform=true, is_opportunity_product=false, re_open_filter=0, traction_benefit_filter=0, rights_status_filter=0
// CITE 1598_ba00bc86b5.js @246236 u=(0,o._)((0,l._)({page:e,pageSize:i,page_size:i},r),{status:s[0],re_open_filter:0,traction_benefit_filter:null!==(p=_[0])&&void 0!==p?p:0,rights_status_filter:null!==(m=_[1])&&void 0!==m?m:0,price_level_filter:-1===e4.price_level_filter?void 0:e4.price_level_filter});if(eH([]),6===s[0]&&[0,1,2]
// CITE 1598_ba00bc86b5.js @349170 [m.jT.UNDELIVERED]:{title:"",is_new_platform:!0,is_opportunity_product:"1"===(0,g.ZP)().is_opportunity_product},[m.jT.EXCLUSIVE]:{app_id:0,plan_type:1,user_id:""}},B={[m.jT.DELIVERED]:{product_info:(0,g.ZP)().productId||"",union_info:(0,g.Z
// CITE 1598_ba00bc86b5.js @242737 ("100392"),Q=t("406621"),X=t("795571"),J=t("568042"),$=t("842870"),ee=t("636262"),ei=t("271118"),et=t("84332"),en=t("818530"),el=t("771935"),eo={[P.jT.DELIVERED]:c.buyin_plan_api_serviceClient.GetDeliveredProductList,[P.jT.UNDELIVERED]:c.buyin_plan_api_serviceClient.GetProductsForPmt
// CITE smallShop_14614dd942.js @2813661 function a(t,n){let r=[];for(let n in t)!function t(n,i){let o=Object.prototype.toString.call(n);if("[object Array]"===o)n.forEach((n,r)=>{t(n,`${i}[${r}]`)});else if("[object Object]"===o)for(let r in n)t(n[r],`${i}[${r}]`);else"[object Date]"===o?r.push(`${i}=${n.toISOString()}`):"[object Null
//   The row's selectability (a product with is_pass 2 cannot be selected, its unpass_reason is shown):
// CITE 1598_ba00bc86b5.js @248801 ig=e=>{var i;return eU.length>=50&&!iv.includes(e[B.Li[ey]])||ey===P.jT.DELIVERED&&(0,d.isEqual)(e4.status,[6,1])&&!(null===(i=e.remove_reason)||void 0===i?void 0:i.can_re_open)||ey===P.jT.UNDELIVERED&&2===e.is_pass};(0,s.useEffect)(()=>{ir.current&&(ir.current=
//
// THE ANSWER (how the table reads it): { data: [rows], total } — `data` a list, `total` a count (the captured empty answers of this endpoint: st, code, msg, data [], total, current,
// page_size, extra). Anything else is SCHEMA_MISMATCH (a missing list is never "no unpromoted product"). Rows must be objects with fields and carry no whole number above
// 2^53. A total BELOW the rows read is not refused (百应 answers 0 next to a non-empty list on several endpoints): the listing is reported as not complete. 百应 enforces
// the page signature on most endpoints; whether this one accepts an unsigned request over HTTP has not been tried: an empty 200 is reported as SCHEMA_MISMATCH.
//
// Not verified: everything about a non-empty answer, whether the tab's request carries anything else, the HTTP form.

import { usageError } from '../../errors.mjs';
import { LIST_OUTPUT_HELP } from '../../list-output.mjs';
import { readJson, readList, LIST_OPTIONS, listOptions } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { ROWS_HELP, looseListPage, rowHash, rowShape, rowsAre } from './plans-common.mjs';

export const options = { title: { type: 'string' }, ...LIST_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

/** The tab's query, in the key order of the table's own query object. */
export const query = (page, pageSize, title) => ({
    page: String(page), pageSize: String(pageSize), page_size: String(pageSize), title, is_new_platform: 'true', is_opportunity_product: 'false',
    re_open_filter: '0', traction_benefit_filter: '0', rights_status_filter: '0',
});

/** The page sizes the table sends (10, 20 and 50 — the same table component as 已推广商品). */
const PAGE_SIZES = Object.freeze([10, 20, 50]);

export const help = `dy buyin promotion-unpromoted — the shop's 未推广商品 (what "buyin promotion-create" can add), rows as shapes unless --raw (read only)

  --title <text>       the tab's search text: a product name, or product ids joined by commas (default: none)
  --page-size <n>      rows per request: 10, 20 (default) or 50 — the sizes the table sends
  --limit <n>          stop after this many rows
  --max-pages <n>      stop after this many requests (default 50)
  --raw                return the rows exactly as the platform sends them (the default rows are shapes only, see below)
${LIST_OUTPUT_HELP}  --no-open            do not open a background tab when no 百应 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

${ROWS_HELP}

The request is what the 推广管理 table builds for its 未推广商品 tab (GET /api/promotion/batchGetProducts: page, pageSize, page_size, title, is_new_platform true,
is_opportunity_product false, and three filters at 0); the tab was never opened while a capture ran, and the two captured answers of the endpoint (other pages' queries) were
empty. The page marks a product it cannot promote with is_pass 2 and an unpass_reason. An empty result means "this request answered no rows" — not that every product is
promoted. Not verified: the whole answer, whether the tab sends anything else, and the HTTP form (百应 enforces the page signature on most endpoints; an empty 200 is reported
as SCHEMA_MISMATCH, never as no data).
`;

export async function run(opts, ctx) {
    const site = SITES.buyin;
    const title = opts.title === undefined ? '' : opts.title;
    if (opts.title !== undefined && opts.title.trim() === '') throw usageError('--title needs a text (a product name, or product ids joined by commas)');
    const paging = listOptions(opts, { defaultPageSize: 20, maxPageSize: 50 });
    if (!PAGE_SIZES.includes(paging.pageSize)) throw usageError(`--page-size must be ${PAGE_SIZES.join(', ')} (the sizes the table sends)`);
    const t = await makeTransport(site, opts, ctx);
    try {
        const list = await readList({
            name: '百应未推广商品', ...paging, firstPage: 1,
            readPage: async (page, pageSize) => {
                const request = buildRequest({ site, path: '/api/promotion/batchGetProducts', query: query(page, pageSize, title.trim()) });
                const what = `未推广商品 page ${page}`;
                return looseListPage(await readJson(t, site, request, { what }), what);
            },
            rowKey: rowHash,
            project: opts.raw ? null : rowShape,
        });
        const { page, pageSize, page_size: pageSizeToo, ...filters } = query(1, paging.pageSize, title.trim());
        return { result: { site: site.id, command: 'promotion-unpromoted', filters, rowsAre: rowsAre(opts.raw), ...list } };
    } finally {
        t.close();
    }
}
