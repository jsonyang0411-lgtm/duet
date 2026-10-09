// `buyin promotion-strategies`: the commission strategies of ONE promoted product — the 查看 (strategy) drawer of the 推广管理 page (function BY-04). It is the read that
// the strategy writes of this family need (which strategies a product has, in what state, which operations the platform offers on each) and that no capture holds.
//
// EVIDENCE GRADE B FOR THE REQUEST, NONE FOR THE ANSWER. The request is what the drawer's own code builds; the drawer has never been opened while a capture ran, so
// no answer has been seen: the row fields are not known and the default output is the SHAPE of each row (field names and value types, two levels deep, no value) —
// a strategy row concerns creators (the page reads strategy_id, valid_kol_range, operations[].type and source from it, and lists the creators of a strategy). --raw
// returns the rows exactly as sent. Run once against a test product, the shapes are what a projection and the strategy commands (close, recover, delete, edit) are
// written from.
//
// THE REQUEST (the 推广管理 chunk 1598_ba00bc86b5.js; checked against the bundle store): GET /pc/api/strategy/getStrategyList, query in the code's key order:
//   page (from 1), status 0, product_id (the product's id), pageSize (the drawer asks 50). The drawer adds the keys of its filter form only when they are set
//   (valid_kol_filters, cos_type, cos_range_filter, is_old_exclusive, and any filter with a truthy value): none is sent here, and the form's defaults were not read,
//   so the drawer's own first request may carry keys this one does not. The client's query builder skips undefined values and writes null as an empty value:
// CITE 1598_ba00bc86b5.js @424305 {data:a=[],total:r}=yield g.buyin_plan_api_serviceClient.GetStrategyList((0,o._)((0,l._)({page:t,status:0,product_id:$,pageSize:n},(0,s.pickBy)(eo,e=>!!e)),{valid_kol_filters:Array.isArray(eo.valid_kol_filters)?eo.valid_kol_filters.join(","):eo.valid_kol_filters,cos_type:(null!==(e=eo.cos_type)&
// CITE smallShop_14614dd942.js @2813661 function a(t,n){let r=[];for(let n in t)!function t(n,i){let o=Object.prototype.toString.call(n);if("[object Array]"===o)n.forEach((n,r)=>{t(n,`${i}[${r}]`)});else if("[object Object]"===o)for(let r in n)t(n[r],`${i}[${r}]`);else"[object Date]"===o?r.push(`${i}=${n.toISOString()}`):"[object Null
// CITE smallShop_14614dd942.js @3377548 .uriPrefix}/pc/api/strategy/promotionCreate`;return(0,i.Ro)(r,{method:"POST",headers:X.A,body:t},n)}GetDeliveredProductList(t,n){let r=(0,X.Xl)(t),o=`${this.uriPrefix}/pc/api/promotion/getDeliveredProductList${r}
//
// THE ANSWER (how the drawer reads it): { data: [rows], total } — `data` a list, `total` a count. Anything else is SCHEMA_MISMATCH (a missing list is never "no strategy").
// Rows must be objects with fields and carry no whole number above 2^53. A total BELOW the rows read is not refused (百应 answers 0 next to a non-empty list on several
// endpoints): the listing is reported as not complete. 百应 enforces the page signature on most endpoints; whether this one accepts an unsigned request over HTTP has not
// been tried: an empty 200 is reported as SCHEMA_MISMATCH.
//
// Not verified: everything about the answer, the drawer's default filters, the HTTP form.

import { usageError } from '../../errors.mjs';
import { LIST_OUTPUT_HELP } from '../../list-output.mjs';
import { readJson, readList, LIST_OPTIONS, listOptions } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { parseIdList } from '../../write-command.mjs';
import { ROWS_HELP, looseListPage, rowHash, rowShape, rowsAre } from './plans-common.mjs';

export const options = { id: { type: 'string' }, ...LIST_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy buyin promotion-strategies — the commission strategies of one promoted product, rows as shapes unless --raw (read only)

  --id <id>            the product id (digits), as "buyin delivered-products" prints it (productId)
  --page-size <n>      rows per request (default 50, at most 50: what the drawer asks)
  --limit <n>          stop after this many rows
  --max-pages <n>      stop after this many requests (default 50)
  --raw                return the rows exactly as the platform sends them (the default rows are shapes only, see below)
${LIST_OUTPUT_HELP}  --no-open            do not open a background tab when no 百应 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

${ROWS_HELP}

The request is the 推广管理 strategy drawer's own (GET /pc/api/strategy/getStrategyList: page, status 0, product_id, pageSize) without its filter form; no answer of it
has ever been seen. An empty result means "this product, this request, answered no rows" — not that the product has no strategy. Not verified: the whole answer, the
drawer's default filters, and the HTTP form (百应 enforces the page signature on most endpoints; an empty 200 is reported as SCHEMA_MISMATCH, never as no data).
`;

export async function run(opts, ctx) {
    const site = SITES.buyin;
    if (opts.id === undefined) throw usageError('--id (one product id, as "buyin delivered-products" prints it) is required');
    const [productId] = parseIdList(opts.id, { name: 'id', max: 1 });
    const paging = listOptions(opts, { defaultPageSize: 50, maxPageSize: 50 });
    const t = await makeTransport(site, opts, ctx);
    try {
        const list = await readList({
            name: '百应推广策略', ...paging, firstPage: 1,
            readPage: async (page, pageSize) => {
                const request = buildRequest({ site, path: '/pc/api/strategy/getStrategyList', query: { page: String(page), status: '0', product_id: productId, pageSize: String(pageSize) } });
                const what = `推广策略 page ${page}`;
                return looseListPage(await readJson(t, site, request, { what }), what);
            },
            rowKey: rowHash,
            project: opts.raw ? null : rowShape,
        });
        return { result: { site: site.id, command: 'promotion-strategies', productId, filters: { status: '0' }, rowsAre: rowsAre(opts.raw), ...list } };
    } finally {
        t.close();
    }
}
