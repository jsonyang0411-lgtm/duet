// The reader session of `order-ship --check`: guarded reads (readPlatform, signed as the orders frontend) on a connected transport, for a command that can write — so held to the page
// transport, which a write command's reads are even when they only look (a command that can write is never sent over direct HTTP, not even to look).
//
// A helper of the command, not a command: `order-ship` itself goes through runWriteCommand (src/commands/write-run.mjs), whose session is the plan's. The same pattern as
// withNoteReader (src/commands/item-notes.mjs) for item-note-set --read-current.

import { ORDER_APP } from '../ark/orders.mjs';
import { readPlatform } from '../platform.mjs';
import { req, withPage } from './named.mjs';

/** Run `fn(read)` on a connected transport; `read(path, spec, readOpts)` is a guarded read as fulfillmentorderark. */
export async function withOrderReader(opts, ctx, fn) {
    return withPage(opts, ctx, ({ site, t, timeoutMs }) => fn((path, spec = {}, readOpts = {}) => readPlatform(t, req(site, path, spec), { timeoutMs, app: ORDER_APP, ...readOpts })), { writes: true });
}
