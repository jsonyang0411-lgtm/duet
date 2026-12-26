// What the five after-sales form commands (aftersale-negotiate, -evidence, -freight-claim, -appeal, -assistant-set) do the same way: find the order, read its detail, hold the two to each
// other. A helper of the command layer — it sends nothing by itself (every read goes through the `read` closure of runWriteCommand, which is readPlatform behind the read guard).

import { AFTERSALE_APP, afterSaleDetailPath, afterSaleFilters, afterSaleListPath, assertAfterSaleRows } from '../ark/aftersales.mjs';
import { agreementProblems } from '../ark/aftersale-action-state.mjs';
import { readFormsState } from '../ark/aftersale-forms-write.mjs';
import { readPlatform } from '../platform.mjs';
import { listField, req, withPage } from './named.mjs';

/**
 * The list row of the order and its detail, read as the forms need them. → { row, state, data } | { conflict, state? }. A list without the id is a conflict that says so and asks for
 * nothing else (the detail of an unknown id is a server error); a row and a detail that disagree on the order's state are one too (the order changed between the two reads).
 * The row carries the buyer's id and more: it stays in memory and is never returned by a command.
 */
export async function lookupOrder(read, id) {
    const found = await read(afterSaleListPath(afterSaleFilters({ keyword: id }), { page: 1, pageSize: 20 }));
    const row = assertAfterSaleRows(listField(found.data, 'after_sales', 'the after-sales list')).find((r) => r.returns_id === id);
    if (!row) return { conflict: `the after-sales list has no order ${id} ("xhs aftersales" lists them); nothing else was asked` };
    const d = await read(afterSaleDetailPath(id));
    const state = readFormsState(d.data, id);
    const differing = agreementProblems(row, d.data.after_sale);
    if (differing.length) return { state, conflict: `the list row and the detail disagree on ${differing.join(', ')}: the order changed between the two reads — read again` };
    return { row, state, data: d.data };
}

/** The detail read again (the read-back). */
export async function readDetail(read, id) {
    const d = await read(afterSaleDetailPath(id));
    return { data: d.data, state: readFormsState(d.data, id) };
}

/** The result's request with named body keys replaced by a placeholder (the seller's own address record: contact data and the seller's id). */
export function withhold(out, keys, label) {
    const items = out.result.items.map((it) => {
        if (!it.request?.body || typeof it.request.body !== 'object') return it;
        const body = { ...it.request.body };
        for (const k of keys) if (body[k] !== undefined && body[k] !== null) body[k] = label;
        return { ...it, request: { ...it.request, body } };
    });
    return { ...out, result: { ...out.result, items } };
}

/**
 * A READ-ONLY run for the read face of a command that can also write (aftersale-appeal --list): one transport, and the closure gets nothing but `read` — readPlatform behind the read
 * guard, as the app of the after-sales page signs. A write cannot be made from it: `runWriteCommand` is the only way these commands send a change.
 */
export function readOnlyRun(opts, ctx, site, fn) {
    return withPage(opts, ctx, async ({ t, timeoutMs }) => fn((path, spec = {}, ropts = {}) => readPlatform(t, req(site, path, spec), { timeoutMs, app: AFTERSALE_APP, ...ropts })));
}
