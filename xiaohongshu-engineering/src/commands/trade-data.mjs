// `trade-data`: 数据中心 交易 — the six pages of the 交易 menu (成交分析, 账号分析, 买手数据, 订单明细, 退款分析 by refund time and by pay time), each with what its numbers mean. Read only.
// See src/commands/data-view.mjs (the runner) and src/ark/datacenter-views.mjs (what each view reads).

import { runDataView, viewHelp, viewOptions } from './data-view.mjs';

export const options = viewOptions('trade-data');
export const help = viewHelp('trade-data', '数据中心 交易: 成交分析, 账号分析, 买手数据, 订单明细, 退款分析');

export const run = (opts, ctx) => runDataView('trade-data', opts, ctx);
