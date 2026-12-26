// `live-data`: 数据中心 直播 — 直播场次 (today, real time, by default), 直播分析 and 主播分析 (--anchor: one anchor, its type taken from the anchor list as the page does), with what
// their numbers mean. Read only. The live lists state the days they cover in their answer (extra.startDateDtm…endDateDtm) instead of a statistics date; that window is checked.

import { runDataView, viewHelp, viewOptions } from './data-view.mjs';

export const options = viewOptions('live-data');
export const help = viewHelp('live-data', '数据中心 直播: 直播场次, 直播分析, 主播分析');

export const run = (opts, ctx) => runDataView('live-data', opts, ctx);
