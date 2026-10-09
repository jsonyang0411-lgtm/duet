// `buyin peer-shops`: the 同行参考 page's 同行店铺 list — peer shops of a category, biggest 30-day settled amount first — BY-08.
//
// Same requests the page (/dashboard/servicehall/peer-reference, page "peer-reference") sends, captured 2026-09-28:
// 1. GET /square_pc_api/peer/commonMainCate?scene=0 — the category tree; the page takes data.shop_cate[0].id (the shop's own
//    main category) as the first list's main_cate, and asks for all categories (main_cate "") when the shop has none.
// 2. GET /square_pc_api/peer/shopPeerList?page_no&page_size&query&log_id&main_cate&first_cate&sort_field&sort_type
//    (the page's infinite scroll asks page_no 1, 2, … until data.has_more is false). Sent here: query "" unless --query,
//    log_id "" (the page's tracking id), first_cate "" unless --first-cate, sort_field sale_settle, sort_type 1.
// 百应 signs both in the page; the HTTP form is not verified. Without --main-cate this command makes request 1 first (one
// extra request), exactly as the page does; with --main-cate it asks the list only.
//
// Answer contract (seen live 2026-09-28, one page): { st: 0, code: 0, msg: "", log_id, data: { shop_list: [row…],
// total_count, has_more, log_id } }; a row is { shop_id, sec_shop_id, name, avatar, main_cate: [name…], is_flag_ship,
// sale: { status, low, high, value }, sale_settle: { status, low, high, value }, author_num, promotion_num,
// collect_status }. commonMainCate answers { data: { main_cate: [{ id, label, value }…], first_cate: { <main id>: [{ id,
// label, value }…] }, shop_cate: [{ id, label, value }] } }. A missing or non-list shop_list / shop_cate, a row whose
// sec_shop_id is not a text, a has_more that is not true/false or a total_count that is not a count is SCHEMA_MISMATCH; an
// empty shop_list is accepted (not seen). total_count is only reported (has_more decides when the read ends), so a total
// under the rows is not refused here.
//
// What the capture showed, and how it was established:
// - The seen page held 19 rows for page_size 20 while has_more was true and total_count (a round number, probably a cap)
//   was far above: a short page does not end the listing; has_more decides.
// - shop_id was 0 in every row (the platform hides the peers' ids); a row is identified by sec_shop_id, an opaque token
//   that (like the creators' uid in the ranking answers) is probably not the same in every answer — not checked with a
//   second answer. Rows are therefore de-duplicated by name + author_num + promotion_num, not by the token.
// - The rows came in non-increasing sale_settle.low order, which is what sort_field sale_settle / sort_type 1 asks for.
// - sale / sale_settle are the page's { status, low, high } bands (see authors-common.mjs): status 0 NORMAL, 1 UNAUTHORIZED,
//   2 NODATA (front-end enum); the page labels sale 「30日销售额」 and sale_settle 「30日结算额」 (tip: 店铺近30日推广商品结算金额);
//   low / high are yuan (the page's money formatter puts ¥ in front and divides by 1e4 / 1e8); high 0 with low > 0 is the
//   open-ended "low+" and both 0 is shown as "0-500". Only status 0 was seen; `value` was 0 everywhere.
// - collect_status is the page's 收藏 state (toggled by its 收藏店铺 / 取消收藏 buttons); the code values are not established
//   (0 in every row seen). Other sort_field values the page offers (author_num, promotion_num) and the 我的收藏 tab were not
//   seen in requests and are not offered.

import { readJson, objectField, rowsField, totalField, LIST_OPTIONS } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { usageError } from '../../errors.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { arr, band, bool, keyKinds, mismatch, num, pagingHelp, pagingOptions, readHasMorePages, str } from './authors-common.mjs';

export const options = {
    ...LIST_OPTIONS, 'main-cate': { type: 'string' }, 'first-cate': { type: 'string' }, query: { type: 'string' },
    ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy buyin peer-shops — 同行参考 peer shops of a category, biggest 30-day settled amount first (read only)

  --main-cate <id>     the page's main-category id, or "all" for every category (default: the shop's own category, read
                       from the page's own category lookup — one extra request; if the shop has none, all categories)
  --first-cate <id>    the page's sub-category id inside the main category (default: none)
  --query <text>       search keyword (default: none; a non-empty keyword was not seen in a captured request)
${pagingHelp({ pageSize: 20, maxPages: 5 })}  --no-open            do not open a background tab when no 百应 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Rows are sorted by the platform on sale_settle, descending (the only sort seen). saleSettle30d / sale30d are the page's
bands { status, statusName, low, high }: money in yuan, high 0 with low > 0 means "low or more"; only status 0 was seen on
peer shops (1 UNAUTHORIZED and 2 NODATA are the page's other values; on creators their low and high were 0 placeholders).
shopId is 0 for every peer seen (hidden); secShopId is the platform's opaque token. The read ends when the platform says has_more false (a short page does not end it); total is
the platform's total_count, a round number that looks like a cap. --page-size is at most 20 (what the page sends);
--max-pages defaults to 5 here, so a bare run is at most 100 shops. An empty result means "this category and keyword
answered no shops". Sorting by other fields, the 我的收藏 tab and the HTTP form were not verified.
`;

/** The shop's own main-category id from a commonMainCate answer, or null when the shop has none (an empty shop_cate). */
export function shopCategory(json, what = '同行店铺类目') {
    const data = objectField(json, 'data', what);
    const list = rowsField(data, 'shop_cate', what);
    if (list.length === 0) return null;
    const id = list[0]?.id;
    const text = typeof id === 'number' ? String(id) : id;
    if (typeof text !== 'string' || !/^\d+$/.test(text)) throw mismatch(what, `shop_cate[0].id is ${JSON.stringify(id)}, not a category id`);
    return text;
}

/** One 同行店铺 answer: rows, has_more and the platform's total_count, checked against the contract above. */
export function peerPage(json, what = '同行店铺') {
    const data = objectField(json, 'data', what);
    const list = rowsField(data, 'shop_list', what, { id: 'sec_shop_id' });
    keyKinds(list, what, { sec_shop_id: 'string' }); // an opaque text in every row seen
    if (typeof data.has_more !== 'boolean') throw mismatch(what, '"has_more" is not true/false');
    return { list, hasMore: data.has_more, total: totalField(data, 'total_count', what) };
}

export function peerRow(r) {
    return {
        secShopId: r.sec_shop_id,
        shopId: num(r.shop_id),
        name: str(r.name),
        mainCate: arr(r.main_cate),
        isFlagShip: bool(r.is_flag_ship),
        sale30d: band(r.sale, 'status', 'low', 'high'),
        saleSettle30d: band(r.sale_settle, 'status', 'low', 'high'),
        authorNum: num(r.author_num),
        promotionNum: num(r.promotion_num),
        collectStatus: num(r.collect_status),
    };
}

const idOption = (opts, name) => {
    const v = opts[name];
    if (v === undefined) return undefined;
    if (!/^\d+$/.test(v)) throw usageError(`--${name} must be a category id (digits)`);
    return v;
};

export async function run(opts, ctx) {
    const site = SITES.buyin;
    const main = opts['main-cate'];
    if (main !== undefined && main !== 'all' && !/^\d+$/.test(main)) throw usageError(`--main-cate must be a category id (digits) or "all" (got "${main}")`);
    const firstCate = idOption(opts, 'first-cate') ?? '';
    const query = opts.query ?? '';
    const paging = pagingOptions(opts, { pageSize: 20, maxPages: 5 });
    const t = await makeTransport(site, opts, ctx);
    try {
        let mainCate;
        if (main === undefined) {
            const request = buildRequest({ site, path: '/square_pc_api/peer/commonMainCate', query: { scene: '0' } });
            const own = shopCategory(await readJson(t, site, request, { what: '同行店铺类目' }));
            mainCate = own === null ? { value: '', source: 'none (the shop has no own category: all categories)' } : { value: own, source: 'shop category' };
        } else {
            mainCate = { value: main === 'all' ? '' : main, source: 'option' };
        }
        const list = await readHasMorePages({
            name: '百应同行店铺', ...paging, firstPage: 1,
            readPage: async (page, pageSize) => {
                const request = buildRequest({
                    site, path: '/square_pc_api/peer/shopPeerList',
                    query: {
                        page_no: String(page), page_size: String(pageSize), query, log_id: '', main_cate: mainCate.value, first_cate: firstCate,
                        sort_field: 'sale_settle', sort_type: '1',
                    },
                });
                const what = `同行店铺 page ${page}`;
                return peerPage(await readJson(t, site, request, { what }), what);
            },
            rowKey: (r) => [r.name, r.author_num, r.promotion_num].join('|'),
            project: opts.raw ? null : peerRow,
        });
        return {
            result: {
                site: site.id, command: 'peer-shops', mainCate, firstCate, query, sort: { field: 'sale_settle', type: 1, order: 'descending' }, ...list,
            },
        };
    } finally {
        t.close();
    }
}
