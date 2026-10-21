// The run of a LAYERED create (`buyin promotion-strategy-create-designated`, and `buyin promotion-strategy-create` when it makes circles or a double default): one StrategyCreate for
// several products, judged per product from the 已推广商品 table AND each product's strategy drawer. Function BY-04.09 / BY-04.30. This file is a helper module: it has no `run` and is
// registered nowhere. It is runPromotionWrite (promotion-write-common.mjs) with the two things a layered create needs that it does not have — reads the flow makes before and after the rows
// (the shop's switches, the products of the form, the limits, the creators' check, the filter), and the strategy drawer's list of each product, read before the send and again after it so
// that "the strategy this request made" is a set difference and not a guess. The mechanics (preview, the one send, attribution, outcomes) are runWritePlan's; nothing here weakens one.
// EVIDENCE GRADE B throughout: the requests are what the create page's own code builds, no answer of the reads has ever been seen, and no flow built on this has been run against the platform.
//
// WHAT A FLOW GIVES (`spec`):
//   command, targets [{ id, … }]            the products, in the order of the request
//   prepare?(t, { ids, ctx })               the reads that do not depend on the rows; returns `prepared`
//   inspect?(t, { ids, rows, prepared, ctx }) the reads that do (the creators' check wants only the products that can be sent); returns `inspected` (`ctx.note` says a thing on stderr)
//   evaluate({ state, target, prepared, inspected, list, matchSample }) → { blocked: [texts], previewDetail, desired (a plain text: the state the read-back must show) }
//                                           pure; `state` is the row of the product in 已推广商品, `list` its strategy drawer's rows ({ rows, complete, … })
//   request(accepted, { prepared, inspected }) → the request, from the accepted [{ id, target }] in the order of the targets
//   beforeSend?({ nowMs, prepared, inspected }) → null, or the words (a text that goes after "just before the write ") of a check that depends on the CLOCK and so cannot be made
//                                           when the input is read: every product that is about to be sent and has no refusal of its own is then refused with them, and nothing is sent
//   observe({ t, id, target, row, before, after, prepared, inspected }) → { text, … }   the read-back of one product: `text` equals the plan's `desired` exactly when everything asked for
//                                           is read back, and says what was read when not; the other fields ride along (they are what the result's createdStrategies is made of)
//   watchFields, expectFields               the row fields that must not / may move (promotionId …): a list, or a function of ({ prepared, inspected }) that gives it
//   extra({ read, run, observed, prepared, inspected, lists }) → more fields for the result
// A product is judged by three things the flow cannot loosen: its row exists once in the table; its drawer list was read completely (an incomplete list proves no new strategy); and it is
// still the product it was when the plans were made — the row and the list are read again just before the send, and a product whose text (status, commission, strategies) moved is not sent.

import { sleep } from '../../cdp.mjs';
import { runWritePlan, sendWrite, writeAttempts } from '../../write-plan.mjs';
import { finishWrite, identityAdvice, makeWriteTransport, mapLimit } from '../../write-command.mjs';
import { readStrategyRows } from './promotion-strategy-common.mjs';
import { listRow } from './promotion-layered-common.mjs';
import { MAX_TARGETS, SITE, checkOut, parseAnswer, readPromotionRows } from './promotion-write-common.mjs';


/**
 * How long the read-back waits, between re-reads of a product's drawer, while the list read in full shows NO new strategy yet: the first real create (2026-10-21) was accepted, the drawer read
 * right after it still held only the old strategy, and a read a minute later held the new one with its creator — the list lags. Reads only; the write was sent once and is never sent again.
 */
export const LIST_WAITS_MS = Object.freeze([3000, 6000, 10000, 15000]);
/** The strategy ids of `after` that `before` did not hold. */
const newStrategyIds = (before, after) => (after === null || after === undefined ? [] : after.rows.map((r) => r.strategyId).filter((id) => !(before?.rows ?? []).some((b) => b.strategyId === id)));

const idsText = (list) => (list === null || list === undefined ? 'not read' : list.rows.length === 0 ? 'none' : list.rows.map((r) => r.strategyId).sort().join(','));
/** What a product reads as, as text: what the preview prints, and what the read just before the send is compared with. */
export const currentText = (state, list) => `(status=${state.status}; cos_ratio=${state.cosRatio}; all-creator strategy ${state.strategyId ?? 'none'}; drawer strategies: ${idsText(list)})`;
/** The row fields a read-back carries for the watched fields. */
const rowFields = (s) => ({ promotionId: s.promotionId, strategyId: s.strategyId, cosRatio: s.cosRatio, status: s.status });

/** The strategy drawer's rows of several products, a few at a time: Map(product id → readStrategyRows' answer). */
async function readLists(t, ids) {
    const lists = await mapLimit(ids, (id) => readStrategyRows(t, id, { project: listRow }), { limit: 4 });
    return new Map(ids.map((id, i) => [id, lists[i]]));
}

export async function runCreateFlow(spec, opts, ctx) {
    checkOut(opts);
    const t = await makeWriteTransport(SITE, opts, ctx); // the page transport: a write never obeys DY_TRANSPORT and --transport http is refused here
    try {
        identityAdvice(opts, ctx, t);
        const ids = spec.targets.map((x) => x.id);
        const targetOf = new Map(spec.targets.map((x) => [x.id, x]));
        const prepared = spec.prepare ? await spec.prepare(t, { ids, ctx }) : null;
        const read = await readPromotionRows(t, ids);
        const inspected = spec.inspect ? await spec.inspect(t, { ids, rows: read, prepared, ctx }) : null;
        const single = (answer, id) => { const rows = answer.byProduct.get(id) ?? []; return rows.length === 1 ? rows[0] : null; };
        const lists = await readLists(t, ids.filter((id) => single(read, id) !== null));
        // The read just before the send: the rows and the lists of the products the run is about to send. What the read-back compares with is this list, not the first.
        const fresh = { rows: null, lists: null };
        const lookupNote = read.total > ids.length || read.ignored > 0
            ? `the answer reports a total of ${read.total} and ${read.ignored} row(s) of other products for ${ids.length} product id(s) asked: the product_info filter may not have been applied, and this tool reads no further pages`
            : null;
        const evaluate = (state, target, list, matchSample) => spec.evaluate({ state, target, prepared, inspected, list, matchSample });
        const plans = spec.targets.map((target) => {
            const rows = read.byProduct.get(target.id) ?? [];
            if (rows.length === 0) {
                return { id: target.id, current: null, desired: null, located: false, previewDetail: `no row for product ${target.id} in 已推广商品 (create its promotion first)${lookupNote ? `; ${lookupNote}` : ''}` };
            }
            if (rows.length > 1) return { id: target.id, current: null, desired: null, blocked: [`${rows.length} rows carry product ${target.id}: which promotion is meant cannot be told`] };
            const state = rows[0];
            const list = lists.get(target.id);
            const e = evaluate(state, target, list, read.matchSample.get(target.id) ?? null);
            return {
                id: target.id, current: currentText(state, list), desired: e.desired, noChange: false, blocked: e.blocked, previewDetail: e.previewDetail, watched: rowFields(state),
            };
        });
        const fieldsOf = (x) => (typeof x === 'function' ? x({ prepared, inspected }) : x ?? []);
        const requestOf = (accepted) => spec.request(accepted.map((p) => ({ id: p.id, target: targetOf.get(p.id) })), { prepared, inspected });
        let observedAfter = null;
        const run = await runWritePlan({
            execute: opts.execute, plans, idKind: 'product_id', endpointName: 'strategy/create', attempts: () => writeAttempts(t), platformIdOf: (id) => id,
            maxTargets: MAX_TARGETS, restorable: false, readValue: (o) => o.text, watchFields: fieldsOf(spec.watchFields), expectFields: fieldsOf(spec.expectFields),
            describeRequest: (accepted) => {
                const r = requestOf(accepted);
                const url = new URL(r.url);
                return { method: r.method, path: url.pathname, ...(r.body === null || r.body === undefined ? {} : { body: JSON.parse(r.body) }) };
            },
            preSendCheck: async (accepted) => {
                const acceptedIds = accepted.map((p) => p.id);
                const again = await readPromotionRows(t, acceptedIds);
                const refreshed = await readLists(t, acceptedIds.filter((id) => single(again, id) !== null));
                fresh.rows = again;
                fresh.lists = refreshed;
                const refusals = new Map();
                for (const p of accepted) {
                    const state = single(again, p.id);
                    if (state === null) { refusals.set(p.id, `the target could not be re-read just before the write (no single row for product ${p.id} in the answer); nothing was sent`); continue; }
                    const list = refreshed.get(p.id);
                    const e = evaluate(state, targetOf.get(p.id), list, again.matchSample.get(p.id) ?? null);
                    if (e.blocked.length > 0) refusals.set(p.id, `just before the write the target is no longer offered this action: ${e.blocked.join('; ')}; nothing was sent`);
                    else if (currentText(state, list) !== String(p.current)) refusals.set(p.id, `the target moved between the first read and the write (was ${String(p.current)}, now ${currentText(state, list)}); nothing was sent`);
                }
                // the checks that depend on the clock are made now: the reads above took time, and a request is judged by the platform at the moment it arrives
                const late = spec.beforeSend ? spec.beforeSend({ nowMs: (typeof ctx.now === 'function' ? ctx.now : Date.now)(), prepared, inspected }) : null;
                if (late !== null && late !== undefined) {
                    for (const p of accepted) if (!refusals.has(p.id)) refusals.set(p.id, `just before the write ${late}; nothing was sent`);
                }
                return refusals.size > 0 ? { perTarget: refusals } : null;
            },
            send: (accepted) => sendWrite(t, SITE, requestOf(accepted)),
            parse: (data, o) => parseAnswer('strategy_create', data, { ...o, idKind: 'product_id' }),
            verify: async (asked) => {
                const askedIds = asked.map((p) => p.id);
                const rowsAfter = await readPromotionRows(t, askedIds);
                const listsAfter = await readLists(t, askedIds);
                const beforeOf = (id) => fresh.lists?.get(id) ?? lists.get(id) ?? null;
                // a drawer read in full that shows no new strategy yet is read again after a pause (the list lags), a few times, for those products only
                for (const wait of LIST_WAITS_MS) {
                    const waiting = askedIds.filter((id) => { const after = listsAfter.get(id); return after?.complete === true && newStrategyIds(beforeOf(id), after).length === 0; });
                    if (waiting.length === 0) break;
                    await (ctx.sleep ?? sleep)(wait);
                    const again = await readLists(t, waiting);
                    for (const id of waiting) listsAfter.set(id, again.get(id));
                }
                const observed = new Map();
                for (const p of asked) {
                    const row = single(rowsAfter, p.id);
                    const before = beforeOf(p.id);
                    const after = listsAfter.get(p.id);
                    const seen = await spec.observe({ t, id: p.id, target: targetOf.get(p.id), row, before, after, prepared, inspected });
                    observed.set(p.id, { ...(row === null ? {} : rowFields(row)), ...seen });
                }
                observedAfter = observed;
                return observed;
            },
        });
        return finishWrite({
            site: SITE, command: spec.command, execute: opts.execute, run, ctx,
            extra: {
                lookup: { via: 'GET /pc/api/promotion/getDeliveredProductList (product_info), GET /pc/api/strategy/getStrategyList (product_id)', asked: ids.length, rowsAnswered: read.answered, otherRowsIgnored: read.ignored, ...(lookupNote ? { note: lookupNote } : {}) },
                ...(spec.extra ? spec.extra({ read, run, observed: observedAfter, prepared, inspected, lists }) : {}),
            },
        });
    } finally {
        t.close();
    }
}
