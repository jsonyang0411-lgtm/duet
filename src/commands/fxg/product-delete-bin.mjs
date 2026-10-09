// `fxg product-recycle-bin`: the products in the shop's recycle bin (商品管理 › 回收站) — what `fxg product-delete` fills, and where `fxg product-recover` and `fxg product-purge` take their
// products from. Read only. MODULE-MAP FX-02 / FX-03.
//
// AVAILABILITY: registered-ready; the request is built from the page's code and has NEVER been seen on the wire — only the on-sale tab of the same list was captured (2026-09-28: 18 complete
// rows recovered from the head of a truncated answer). The first real read of this command is the evidence that settles what the delete commands' read-back assumes.
//
// Request. The 商品管理 page's own list request (async/75102.7c02e520.js `ec` @9553, ffa-goods, read 2026-09-29): GET /product/tproduct/list with, for the 回收站 tab, `tab=deleted, status=2,
// check_status="", is_online=""` (@10185-10283), pages counted from 0, and the form defaults the captured on-sale request shows (draft_status 0, business_type 4, not_for_sale_search_type 1,
// order_field audit_time, sort desc). The captured on-sale request also carried the empty form fields comment_percent, group_id, sku_type, supply_status and the flags
// need_auto_rectify_info, need_pay_no_stock_skus; `fxg products` (sampled live 2026-09-29) leaves them out and is answered, so this command does too. The request class's own `__token` and `_lid`,
// its four X-TT-From-* headers (product-shelf-common.mjs) and the signature are not sent (the list is answered without them: `fxg products` was, live). `--product-id` is the page's product search: the id wrapped as [id] (`l.product_id=[d]`), written by the page's GET encoder as `product_id[]=<id>`.
//
// Answer contract (the captured on-sale rows; NOT seen for this tab): { st, code, msg, data: [row…], total, page, size, … }; each row carries product_id (a digit string), name (text), status and
// check_status (integers), create_time and update_time (text), operations (a list of { name, key, status, reason, … }: `status` "enable" / "disable"). This command REQUIRES all of them on every
// row it shows: a row without one, or with another type, is SCHEMA_MISMATCH — never a null. The answer of an empty recycle bin has never been seen: an empty list with total 0 is read as empty;
// a platform ERROR for "nothing found" (`fxg products` was answered with code 500 「商品查询失败」 for a page past the end) is passed through with its code and words, and is NOT read as empty.
// With --product-id the answer must hold nothing but that product: the filter has never been seen on the wire, and a listing that ignored it would answer the WHOLE bin under a result that names
// the product asked for. A row of any other product is SCHEMA_MISMATCH (the same rule as the lookups the write commands use).
//
// Meaning. status is the platform's own number; the page's enum (async/420.692e619a.js @3219) names it: 0 在线, 1 下线, 2 删除 (the recycle bin), -2 彻底删除; check_status (@2325): 0 初始化,
// 1 未提交, 2 商品审核中, 3 审核通过, 4 商品审核驳回, 5 封禁, 6 商品解封, 7 可直接上架. statusName / checkStatusName carry those names, or null for a number the page has no name for. The request asks
// for status 2 on the deleted tab, so EVERY row of the answer must read status 2: a row of any other status means the tab / status filter was not honoured (neither has been seen on the wire for this
// list), and the answer is SCHEMA_MISMATCH — rows that are not in the recycle bin are never shown as the recycle bin, whatever the header says. operations lists each operation's key and status as the platform sends them: recover and complete_delete are the
// keys the recycle bin's rows are expected to offer (14191.da444526.js @8128); `fxg product-recover` and `fxg product-purge` read them the same way and refuse what the platform marks not enabled
// and what a list that is there does not offer at all (the page draws a row's actions from that list only).
//
// Not verified: the request on the wire (tab, status, empty values, the product filter), the rows of this tab, the answer of an empty bin, the total's scope, HTTP.

import { readJson, readList, rowsField, totalField, LIST_HELP, LIST_OPTIONS, listOptions } from '../../read.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { makeTransport } from '../request-options.mjs';
import { CHECK_STATUS_NAMES, STATUS_NAMES, checkBinRow, nameOrNull, recycleBinRequest } from './product-shelf-common.mjs';
import { mismatch, parseReadIds } from './product-shelf-form.mjs';

export const options = { 'product-id': { type: 'string' }, ...LIST_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy fxg product-recycle-bin — the products in the recycle bin (read only)

  --product-id <id>    only this product (the page's product search); one id
${LIST_HELP}  --no-open            do not open a background tab when no 抖店 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

The 商品管理 page's own list request for the 回收站 tab (GET /product/tproduct/list, tab deleted, status 2), pages counted from 0. status and checkStatus are the platform's numbers and
statusName / checkStatusName the page's own names for them (null for a number it has no name for); operations lists each operation's key and status as the platform sends it (recover /
complete_delete for these rows: the two commands refuse a row whose list does not offer their operation). These are the products \`fxg product-recover\` takes out (to the 草稿箱) and \`fxg product-purge\` deletes for good. An empty result means the list answered
with no rows; a platform error is reported as it is and is never read as an empty bin. With --product-id, a row of any other product in the answer is SCHEMA_MISMATCH (the filter may not
have been honoured; nothing is concluded from such an answer); likewise a row whose status is not 2 is SCHEMA_MISMATCH (the request asks for status 2 on the deleted tab, so a row of another
status means the tab was not honoured, and it must not be shown as the recycle bin). Not verified: the request on the wire (only the on-sale tab of this list was ever captured), the rows
of this tab, the answer of an empty bin, HTTP.
`;

/**
 * The rows and total of one 回收站 answer, checked against the contract above: every field a captured row has is required on every row. With `productId` (the product the caller asked
 * for), every row must be that product: a row of another one means the product_id filter was not honoured, which is SCHEMA_MISMATCH — never an answer for the product asked for. And every
 * row must read status 2, which the request asks for (with tab deleted): a row of another status means the tab / status filter was not honoured — SCHEMA_MISMATCH too, never a product
 * listed as being in the recycle bin.
 */
export function binPage(json, what = '回收站', { productId = null } = {}) {
    const list = rowsField(json, 'data', what, { id: 'product_id' });
    const total = totalField(json, 'total', what);
    list.forEach((row, i) => {
        const at = `${what} row ${i}`;
        checkBinRow(row, at);
        if (typeof row.name !== 'string') throw mismatch(at, '"name" is missing or not text (every captured row has it as text)');
        for (const field of ['create_time', 'update_time']) {
            if (typeof row[field] !== 'string') throw mismatch(at, `"${field}" is missing or not text (every captured row has it as text)`);
        }
        if (!Array.isArray(row.operations)) throw mismatch(at, '"operations" is missing (every captured row has it as a list)');
        row.operations.forEach((op, j) => {
            if (op === null || typeof op !== 'object' || Array.isArray(op)) throw mismatch(at, `operations[${j}] is not an object`);
            if (typeof op.key !== 'string' || op.key === '') throw mismatch(at, `operations[${j}] has no key text (every captured operation has one)`);
            if (typeof op.status !== 'string') throw mismatch(at, `operations[${j}] has no status text (every captured operation has "enable" or "disable")`);
        });
    });
    // after the shape checks (a row whose id is not text is reported as that, not as another product)
    if (productId !== null) {
        const others = list.filter((row) => row.product_id !== productId).length;
        if (others > 0) {
            throw mismatch(what, `the answer lists ${others} row(s) of other products than the one asked for (${list.length} row(s), total ${total}); the product_id filter may not have been honoured`);
        }
    }
    const outside = list.filter((row) => row.status !== 2);
    if (outside.length > 0) {
        const seen = new Map();
        for (const row of outside) seen.set(row.status, (seen.get(row.status) ?? 0) + 1);
        const summary = [...seen].slice(0, 5).map(([status, n]) => `status ${status}${nameOrNull(STATUS_NAMES, status) === null ? '' : ` ${nameOrNull(STATUS_NAMES, status)}`} ×${n}`).join(', ');
        throw mismatch(what, `the answer lists ${outside.length} of ${list.length} row(s) whose status is not 2 (${summary}) although the request asked for the recycle bin (tab deleted, status 2); `
            + 'the tab / status filter may not have been honoured, so nothing here is shown as the recycle bin');
    }
    return { list, total };
}

/** What the command shows for a row. */
export function binRowProjection(row) {
    return {
        productId: row.product_id,
        name: row.name,
        status: row.status,
        statusName: nameOrNull(STATUS_NAMES, row.status),
        checkStatus: row.check_status,
        checkStatusName: nameOrNull(CHECK_STATUS_NAMES, row.check_status),
        createTime: row.create_time,
        updateTime: row.update_time,
        operations: row.operations.map((op) => ({ key: op.key, status: op.status })),
    };
}

export async function run(opts, ctx) {
    const site = SITES.fxg;
    const paging = listOptions(opts, { defaultPageSize: 20, maxPageSize: 100 });
    const productId = opts['product-id'] === undefined ? null : parseReadIds(opts['product-id'], { name: 'product-id', max: 1 })[0];
    const t = await makeTransport(site, opts, ctx);
    try {
        const list = await readList({
            name: '抖店回收站商品', ...paging, firstPage: 0,
            readPage: async (page, pageSize) => {
                const what = `回收站 page ${page}`;
                return binPage(await readJson(t, site, recycleBinRequest(site, productId, { page, pageSize }), { what }), what, { productId });
            },
            rowKey: (p) => p.product_id,
            project: opts.raw ? null : binRowProjection,
        });
        return { result: { site: site.id, command: 'product-recycle-bin', tab: 'deleted', ...(productId === null ? {} : { productId }), ...list } };
    } finally {
        t.close();
    }
}
