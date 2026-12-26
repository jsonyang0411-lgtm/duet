// `item-data`: 数据中心 商品总览 — the 商品总览 figures (and trend) and the 商品排行 (per item, paged and sorted as the page does, --item searches by id or name), with what their
// numbers mean. Read only. See src/commands/data-view.mjs (the runner) and src/ark/datacenter-views.mjs (what the view reads).

import { runDataView, viewHelp, viewOptions } from './data-view.mjs';

export const RANK_BLOCK = 'goodsOverallSellerNItemRankListV3';
/** The 商品总览 figures block of the same page (one row: the window's totals). */
export const OVERVIEW_BLOCK = 'arkSellerOverallSumData';

export const options = viewOptions('item-data');
export const help = viewHelp('item-data', '数据中心 商品总览: 总览与商品排行');

export const run = (opts, ctx) => runDataView('item-data', opts, ctx);
