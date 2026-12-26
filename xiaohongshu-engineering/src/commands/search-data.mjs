// `search-data`: 数据中心 搜索 — the 搜索总览 page and its 搜索词 list, with what their numbers mean. Read only.

import { runDataView, viewHelp, viewOptions } from './data-view.mjs';

export const options = viewOptions('search-data');
export const help = viewHelp('search-data', '数据中心 搜索: 搜索总览, 搜索词');

export const run = (opts, ctx) => runDataView('search-data', opts, ctx);
