// `store-data`: 数据中心 店铺 — 店铺主页 (the shop page's figures and sources, the entry funnel and the entrance cards: the page's own endpoints) and 群聊数据, with what their numbers
// mean. Read only. The platform's advice on the shop page is passed through as its own text; nothing here acts on it.

import { runDataView, viewHelp, viewOptions } from './data-view.mjs';

export const options = viewOptions('store-data');
export const help = viewHelp('store-data', '数据中心 店铺: 店铺主页, 群聊数据');

export const run = (opts, ctx) => runDataView('store-data', opts, ctx);
