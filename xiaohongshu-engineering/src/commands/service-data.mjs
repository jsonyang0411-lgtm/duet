// `service-data`: 数据中心 服务 — 评价数据, 售后数据, 物流数据 and 客服数据 (by calendar week or month), with what their numbers mean. Read only. The customer-service view withholds the
// rows of its case and staff lists (a buyer's rating text, an agent's name) unless --raw.

import { runDataView, viewHelp, viewOptions } from './data-view.mjs';

export const options = viewOptions('service-data');
export const help = viewHelp('service-data', '数据中心 服务: 评价数据, 售后数据, 物流数据, 客服数据');

export const run = (opts, ctx) => runDataView('service-data', opts, ctx);
