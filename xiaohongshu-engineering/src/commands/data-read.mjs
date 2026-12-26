// Shared reading of the 数据中心 block gateway for the data commands.

import { XhsError } from '../errors.mjs';
import { DATA_APP, DATA_PATH, blockBody, blockQuery, blocksFromAnswer } from '../ark/datacenter.mjs';
import { readPlatform } from '../platform.mjs';
import { req } from './named.mjs';

/**
 * One gateway request for `elements` ([{blockKey, filterMap, …}]); every asked block must come back. The gateway path is shared by frontends (the 数据中心's own, and the
 * blocks the after-sales page asks for its service indicators, and the 评价管理 page's two): `app` names whose signing the request gets (default the 数据中心's).
 */
export async function readBlocks({ site, t, timeoutMs }, elements, { app = DATA_APP, typed = true } = {}) {
    // `typed: false` leaves the `type` query out, as the 评价管理 page's own requests do (the 数据中心 pages and the after-sales page send it)
    const r = await readPlatform(t, req(site, DATA_PATH, { query: typed ? blockQuery(elements) : {}, body: blockBody(elements) }), { timeoutMs, app });
    const keys = elements.map((e) => e.blockKey);
    const { blocks, missing } = blocksFromAnswer(r.data, keys);
    if (missing.length) {
        throw new XhsError('SCHEMA_MISMATCH', `数据中心 answered without block(s) ${missing.join(', ')}`,
            { hint: 'The block key may be wrong or retired: list the valid ones with "xhs data-blocks".' });
    }
    return blocks;
}
