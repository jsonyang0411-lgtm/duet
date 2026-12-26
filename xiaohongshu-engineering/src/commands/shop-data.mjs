// `shop-data`: 数据中心 总览 — the 经营数据 overall (and trend), the 服务雷达 (the platform answers the page's four asked blocks as ONE merged block) and the service overall and trend;
// or, with --view realtime (or --realtime), today's real-time cards and hourly chart, with what their numbers mean. Read only.
// See src/commands/data-view.mjs (the runner), src/ark/datacenter-views.mjs and src/ark/datacenter-endpoints.mjs (what each view reads).

import { usageError } from '../errors.mjs';
import { runDataView, viewHelp, viewOptions } from './data-view.mjs';

export const options = { ...viewOptions('shop-data'), realtime: { type: 'boolean' } };
export const help = `${viewHelp('shop-data', '数据中心 总览: 经营数据与服务雷达, 实时')}  --realtime           the same as --view realtime
`;

export async function run(opts, ctx) {
    if (opts.realtime && opts.view !== undefined && opts.view !== 'realtime') throw usageError('--realtime is --view realtime: give one of them');
    const { realtime, ...rest } = opts;
    return runDataView('shop-data', realtime ? { ...rest, view: 'realtime' } : rest, ctx);
}
