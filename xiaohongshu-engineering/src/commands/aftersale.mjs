// `aftersale`: one after-sales order's detail — its state, what the seller may do with it (the page's action buttons: read, never pressed), the progress
// nodes, the refund, the audit and the receipt, and its change log by what changed. Read only; the buyer's information is not decrypted. Personal data,
// operator names and texts are not in the default output; --raw returns the answer whole, marked sensitive.
//
//   the order    GET after-sales/returns/v3?…&keywords=<id>     looked up first: an unknown id is a SERVER ERROR in the detail ("用户区域路由失败"), not a "not found"
//   the detail   GET after-sales/returns_v3/<returns_id>        data { after_sale, extra_info }
//
// The list row and the detail are two answers about one order and populate different amount fields (see src/ark/aftersales.mjs); the fields both are
// trusted for are compared and any difference is said.

import { XhsError } from '../errors.mjs';
import {
    AFTERSALE_APP, AFTERSALE_UNITS, AGREEMENT_FIELDS, afterSaleDetail, afterSaleDetailPath, afterSaleAnswer, afterSaleFilters, afterSaleListPath, assertAfterSaleRows, assertReturnsId,
} from '../ark/aftersales.mjs';
import { requireOption } from '../args.mjs';
import { readPlatform } from '../platform.mjs';
import { PAGE_HELP, PAGE_OPTIONS, listField, rawWarning, req, withPage } from './named.mjs';

export const options = { ...PAGE_OPTIONS, id: { type: 'string' }, raw: { type: 'boolean' } };

export const help = `xhs aftersale — one after-sales order's detail (read only, two requests)

  --id <returns_id>   the return id (售后单号, such as R1234567890123456; "xhs aftersales" lists them) (required)
  --raw               the answer whole — INCLUDING the buyer's user id, nickname, phone, address, the buyer's text and photos, operator names, waybill numbers
${PAGE_HELP}
The order is looked up in the list first (an unknown id is answered by the detail with a server error, not a "not found"); an id the list does not know is
NOT_FOUND and nothing more is asked. The detail is then read and compared with the list row on the fields both are trusted for (status, type, amounts, times).
result.availableActions are the page's action buttons for this order (code, text, blocked) — read, never pressed; null when the platform sends none (it sends
none for a finished or cancelled order). Amounts are 元. Nothing is audited, agreed, rejected, negotiated, exported or set; the buyer's information is never decrypted.
`;

export async function run(opts, ctx) {
    const id = assertReturnsId(requireOption(opts, 'id'));
    return withPage(opts, ctx, async ({ site, t, timeoutMs }) => {
        const read = (path) => readPlatform(t, req(site, path), { timeoutMs, app: AFTERSALE_APP });
        const found = await read(afterSaleListPath(afterSaleFilters({ keyword: id }), { page: 1, pageSize: 20 }));
        const row = assertAfterSaleRows(listField(found.data, 'after_sales', 'the after-sales list')).find((r) => r.returns_id === id);
        if (!row) {
            throw new XhsError('NOT_FOUND', `the after-sales list has no order ${id}; nothing else was asked`,
                { hint: 'Check the id against "xhs aftersales". The detail of an unknown id is answered with a server error (用户区域路由失败), which is why the list is asked first.' });
        }
        const data = (await read(afterSaleDetailPath(id))).data;
        const problems = [];
        const { afterSale } = afterSaleAnswer(data, id);
        const differing = AGREEMENT_FIELDS.filter((k) => JSON.stringify(row[k]) !== JSON.stringify(afterSale[k]));
        if (differing.length) problems.push(`the list row and the detail disagree on ${differing.join(', ')}: the order changed between the two reads (read again), or one of them is not what it says`);
        if (problems.length) ctx.note(`[INCOMPLETE] aftersale: ${problems.join('; ')}`);
        const out = opts.raw ? { afterSale: data.after_sale, extraInfo: data.extra_info } : afterSaleDetail(data, id);
        if (opts.raw) rawWarning(ctx, 'the buyer\'s user id, nickname, phone, address, text and photos, operator names and waybill numbers');
        return {
            result: {
                site: site.id, returnsId: id, ...out,
                agreement: { comparedWithList: AGREEMENT_FIELDS, differing },
                complete: problems.length === 0, problems, units: AFTERSALE_UNITS,
            },
            sensitive: Boolean(opts.raw),
        };
    });
}
