// The `--show` mode of `promotion-group-state` and `live-flash-state`: a READ of one activity — what the page would offer on it and what --action would do now — that sends nothing.
//
// It is a separate module so that the two write commands themselves never open a transport by hand: everything they send goes through runWriteCommand (src/commands/write-run.mjs).
// Reads only, through readPlatform (the read guard comes first); the app is promotionark (the page's own).

import { readPlatform } from '../platform.mjs';
import { PROMOTION_APP } from '../ark/promotion-state.mjs';
import { req, withPage } from './named.mjs';

/**
 * Run `fn({ site, read })` with a connected transport: `read(path, spec, readOpts)` is a guarded read of the activity's lists. Either transport works (the lists are plain GETs).
 */
export function showState(opts, ctx, fn) {
    return withPage(opts, ctx, async ({ site, t, timeoutMs }) => {
        const read = (path, spec = {}, readOpts = {}) => readPlatform(t, req(site, path, spec), { timeoutMs, app: PROMOTION_APP, ...readOpts });
        return fn({ site, read });
    });
}
