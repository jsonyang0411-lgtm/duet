// `note-data`: 数据中心 笔记 — 我的笔记 (the 商品笔记 tab), 买手笔记 and 笔记蓝链, with what their numbers mean. Read only.
// See src/commands/data-view.mjs (the runner) and src/ark/datacenter-views.mjs (what each view reads).

import { runDataView, viewHelp, viewOptions } from './data-view.mjs';

export const options = viewOptions('note-data');
export const help = viewHelp('note-data', '数据中心 笔记: 我的笔记, 买手笔记, 笔记蓝链');

export const run = (opts, ctx) => runDataView('note-data', opts, ctx);
