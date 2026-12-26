// The reads every logistics-type and automatic after-sales write (aftersale-exchange, aftersale-auto, aftersale-intercept) begins and ends with: the order's row in the list and its
// detail. `read` is the guarded read of runWriteCommand's hooks (src/commands/write-run.mjs) — nothing here sends by itself.

import { afterSaleDetailPath, afterSaleFilters, afterSaleListPath } from '../ark/aftersales.mjs';
import { lookupOrder, readLogisticsState, rowProblem } from '../ark/aftersale-logistics-write.mjs';

const listPath = (id) => afterSaleListPath(afterSaleFilters({ keyword: id }), { page: 1, pageSize: 20 });

/**
 * The list is asked first (the detail of an unknown id is a server error, and the list row carries two flags the detail lacks), then the detail; the two must agree on what both
 * are trusted for. → { state } | { conflict, state } — a conflict is a fact read (the list has no such order; the two answers disagree), never a guess.
 */
export async function readOrder(read, id) {
    const found = await read(listPath(id));
    const looked = lookupOrder(found.data, id);
    if (looked.conflict !== undefined) return { conflict: looked.conflict, state: null };
    const detail = await read(afterSaleDetailPath(id));
    const state = readLogisticsState(detail.data, id, looked.row);
    const problem = rowProblem(looked.row, detail.data.after_sale);
    return problem === null ? { state } : { conflict: problem, state };
}

/**
 * The order again, after a send. The detail is always read; the list row too when `withRow` (the flags only it carries) — a row that is gone leaves the flags unstated, which the
 * comparison reports as "not found in the read-back", never as off.
 */
export async function readOrderAgain(read, id, { withRow = false } = {}) {
    const detail = await read(afterSaleDetailPath(id));
    let row = null;
    if (withRow) {
        const looked = lookupOrder((await read(listPath(id))).data, id);
        row = looked.row ?? null;
    }
    return readLogisticsState(detail.data, id, row);
}
