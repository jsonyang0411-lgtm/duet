// `aftersale-tracking`: the return package's tracking of one after-sales order (the detail page's 物流轨迹): the carrier, the current state and the events. Read only.
// The waybill number, the return phone and each event's text (it names the courier, their phone and the delivery address) are not in the default output; --raw returns the
// answer whole, marked sensitive. See src/ark/aftersale-service.mjs for what the platform does that a caller must know.
//
//   the order    GET after-sales/returns/v3?…&keywords=<id>   looked up first: the tracking of an unknown id is a SERVER ERROR, not a "not found"
//   the tracking GET after-sale/tracking/<returns_id>/v2       (fulfillmentaftersaleark)

import { XhsError } from '../errors.mjs';
import { AFTERSALE_APP as APP, RETURN_STATUS, RETURN_TYPE, afterSaleFilters, afterSaleListPath, assertAfterSaleRows, assertReturnsId } from '../ark/aftersales.mjs';
import { NO_TRACKING_MESSAGE, NO_TRACKING_REFUSAL, TRACKING_UNITS, trackingOf, trackingOwner, trackingPath } from '../ark/aftersale-service.mjs';
import { requireOption } from '../args.mjs';
import { readPlatform } from '../platform.mjs';
import { PAGE_HELP, PAGE_OPTIONS, listField, rawWarning, req, withPage } from './named.mjs';

export const options = { ...PAGE_OPTIONS, id: { type: 'string' }, raw: { type: 'boolean' } };

export const help = `xhs aftersale-tracking — one after-sales order's return-package tracking (read only, two requests)

  --id <returns_id>   the return id (售后单号, such as R1234567890123456; "xhs aftersales" lists them) (required)
  --raw               the tracking answer whole — INCLUDING the waybill number, the return phone, the package id and each event's text (courier name and phone, addresses)
${PAGE_HELP}
The order is looked up in the list first (the tracking of an unknown id is answered with a server error). A return with no return shipment (未发货仅退款, a cancelled one) is
answered by the platform "${NO_TRACKING_MESSAGE}": result.tracking is null and result.platformSaid carries its words. Otherwise result.tracking has the carrier, the current
state and the events, newest first (time, city, node ids); result.problems lists what does not add up (events out of order, current_status not the newest event's).
`;

export async function run(opts, ctx) {
    const id = assertReturnsId(requireOption(opts, 'id'));
    return withPage(opts, ctx, async ({ site, t, timeoutMs }) => {
        const read = (path, extra) => readPlatform(t, req(site, path), { timeoutMs, app: APP, ...extra });
        const found = await read(afterSaleListPath(afterSaleFilters({ keyword: id }), { page: 1, pageSize: 20 }));
        const row = assertAfterSaleRows(listField(found.data, 'after_sales', 'the after-sales list')).find((r) => r.returns_id === id);
        if (!row) {
            throw new XhsError('NOT_FOUND', `the after-sales list has no order ${id}; nothing else was asked`,
                { hint: 'Check the id against "xhs aftersales". The tracking of an unknown id is answered with a server error, which is why the list is asked first.' });
        }
        const answer = await read(trackingPath(id), { refusals: [NO_TRACKING_REFUSAL] });
        trackingOwner(answer.data, id, row.package_id);         // whose answer it is, BEFORE what it says: a "no tracking needed" for another return is not this return's
        const context = { returnType: row.return_type, returnTypeName: RETURN_TYPE[row.return_type] ?? null, status: row.status, statusName: RETURN_STATUS[row.status] ?? null };
        if (answer.refusal) {
            return { result: { site: site.id, returnsId: id, ...context, tracking: null, platformSaid: answer.refusal, complete: true, problems: [], units: TRACKING_UNITS }, sensitive: false };
        }
        const tracking = trackingOf(answer.data);
        const problems = [...tracking.problems];
        if (problems.length) ctx.note(`[INCOMPLETE] aftersale-tracking: ${problems.join('; ')}`);
        if (opts.raw) rawWarning(ctx, 'the waybill number, the return phone, the package id and each event\'s text (courier name and phone, addresses)');
        const { problems: _p, ...shown } = tracking;
        return {
            result: { site: site.id, returnsId: id, ...context, tracking: shown, platformSaid: null, complete: problems.length === 0, problems, units: TRACKING_UNITS, ...(opts.raw ? { raw: answer.data } : {}) },
            sensitive: Boolean(opts.raw),
        };
    });
}
