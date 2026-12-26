// The reader session of the --check previews of order-ship-virtual / -merge / -online, order-supplement and order-reship: guarded reads (readPlatform, signed as the orders frontend) on a
// connected transport, for a command that can write — so held to the page transport, which a write command's reads are even when they only look (a command that can write is never
// sent over direct HTTP, not even to look). A helper of those commands, not a command: each of them sends through runWriteCommand (src/commands/write-run.mjs), whose session is the plan's.

import { ORDER_APP } from '../ark/orders.mjs';
import { PICKUP_MAX_PAGES, PICKUP_PAGE_SIZE } from '../ark/express-write.mjs';
import { summarize } from '../outcome.mjs';
import { MORE_PATHS, WRAPPER_HEADERS, explainPrompt, maskMoreRequest, maskNumbers, readPickupRows } from '../ark/order-ship-more.mjs';
import { readPlatform } from '../platform.mjs';
import { readPages, req, withPage } from './named.mjs';

/** Run `fn(read)` on a connected transport; `read(path, spec, readOpts)` is a guarded read as fulfillmentorderark. */
export async function withMoreReader(opts, ctx, fn) {
    return withPage(opts, ctx, ({ site, t, timeoutMs }) => fn((path, spec = {}, readOpts = {}) => readPlatform(t, req(site, path, spec), { timeoutMs, app: ORDER_APP, ...readOpts })), { writes: true });
}

/**
 * What every command of the family does with its finished rows: the platform's "ask the seller first" is the caller's decision, in the page (FAILED with its words and code); a way back is
 * offered only where something may have changed (not for a row where nothing was sent or the platform said no); the request and the platform's words show waybill numbers by their last
 * four characters and the sender's contact and place as "***" unless --raw, which marks the result sensitive. `secrets` are account values (the seller id) the platform's words may echo:
 * they are "***" in the words too. Mutates and returns `out`.
 */
export function finishRows(out, { raw = false, numbers = [], secrets = [], codes } = {}) {
    const { result } = out;
    explainPrompt(result.items, codes);
    for (const it of result.items) if (['STATE_CONFLICT', 'NO_CHANGE_NEEDED', 'FAILED'].includes(it.outcome)) delete it.undo;
    result.summary = summarize(result.items);
    if (raw) {
        out.sensitive = true;
        return out;
    }
    // an account value the platform's words may echo (the seller id of a supplement) is "***" there too
    const say = (text) => maskNumbers(typeof text === 'string' ? secrets.filter((x) => typeof x === 'string' && x !== '').reduce((t, x) => t.split(x).join('***'), text) : text, numbers);
    result.items = result.items.map((it) => ({
        ...it,
        ...(it.request ? { request: maskMoreRequest(it.request) } : {}),
        detail: say(it.detail),
        ...(it.answer ? { answer: { ...it.answer, message: say(it.answer.message) } } : {}),
        ...(it.platformPrompt ? { platformPrompt: { ...it.platformPrompt, message: say(it.platformPrompt.message) } } : {}),
    }));
    return out;
}


/**
 * The 在线寄件 pickup orders of a business number (or, with none, of the page's window), every page, as the page asks for them (the window is the page's: 6 months back to the end of today,
 * `windows` of src/ark/shipping.mjs dispatchWindows; the orders wrapper's header). The platform may not apply business_no: every page is read until the list is complete and the caller
 * filters. { rows, read, total, complete, problems, stop } — a list not read in full is said, never silently short.
 */
export async function readPickupList(read, { businessNo, windows, name = 'the 在线寄件 pickup orders' }) {
    return readPages({
        name, pageSize: PICKUP_PAGE_SIZE, maxPages: PICKUP_MAX_PAGES, rowKey: (row) => `${row.businessNo}/${row.orderNo}`,
        readPage: async (page) => {
            const body = {
                page_no: page, page_size: PICKUP_PAGE_SIZE, delivery_start_time: windows.pickupStart, delivery_end_time: windows.pickupEnd, ...(businessNo ? { business_no: businessNo } : {}),
            };
            const data = (await read(MORE_PATHS.pickupList, { body, headers: WRAPPER_HEADERS.map(([k, v]) => [k, v]) })).data;
            return { list: readPickupRows(data, name), total: data.count };
        },
    });
}
