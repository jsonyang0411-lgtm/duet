// `goods-data`: 数据中心 商品 — 类目分析 (the category tree) and 实时商品 (today so far, item by item: the page's own endpoint), with what their numbers mean. Read only.
// See src/commands/data-view.mjs (the runner), src/ark/datacenter-views.mjs and src/ark/datacenter-endpoints.mjs (what each view reads).

import { runDataView, viewHelp, viewOptions } from './data-view.mjs';

export const options = viewOptions('goods-data');
export const help = viewHelp('goods-data', '数据中心 商品: 类目分析, 实时商品');

export const run = (opts, ctx) => runDataView('goods-data', opts, ctx);
