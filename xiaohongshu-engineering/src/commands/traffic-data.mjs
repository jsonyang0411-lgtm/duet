// `traffic-data`: 数据中心 流量 — the 流量总览 page (visitors, views, the channel split of the payment amount, the carrier list), with what its numbers mean. Read only.

import { runDataView, viewHelp, viewOptions } from './data-view.mjs';

export const options = viewOptions('traffic-data');
export const help = viewHelp('traffic-data', '数据中心 流量: 流量总览');

export const run = (opts, ctx) => runDataView('traffic-data', opts, ctx);
