// `fair-data`: 数据中心 市集 — the 市集 figures, the conversion by carrier (each carrier asked alone: the page's one request for all four does not say which answer is which), the item
// list, the shop's admission status and refunds, with what their numbers mean. Read only.

import { runDataView, viewHelp, viewOptions } from './data-view.mjs';

export const options = viewOptions('fair-data');
export const help = viewHelp('fair-data', '数据中心 市集');

export const run = (opts, ctx) => runDataView('fair-data', opts, ctx);
