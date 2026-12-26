// `market-data`: 数据中心 市场 — the 直播榜 (live ranking): its total, the shop's own row and the category options. Read only. No row of the ranking was ever seen for the account, and
// each row is another shop's live room: the rows come back only with --raw, as the platform sent them, and the result is then marked sensitive.

import { runDataView, viewHelp, viewOptions } from './data-view.mjs';

export const options = viewOptions('market-data');
export const help = viewHelp('market-data', '数据中心 市场: 直播榜');

export const run = (opts, ctx) => runDataView('market-data', opts, ctx);
