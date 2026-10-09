// `buyin plan-stepped-list`: the shop's 阶梯计划 (the tiered-plan page, /dashboard/activity/tiered-plan; function BY-03), one row per plan, WITHOUT the creators — the ids and states that
// `plan-stepped-settings` and `plan-stepped-delete` take (read only).
//
// The request is the page's own default list request (captured 2026-09-28, the answer EMPTY; the wave-2 read `stepped-plans` copies it), read the way the writes read it — plan-lists.mjs has the
// request, the answer contract, the flattening of a product's plans and the citations of the page's code; plan-list-command.mjs says what the rows are and what is not known (every field of a row:
// no non-empty list was ever captured). A stepped plan's commission is a pair [before the threshold, after it] in percent and its threshold a pair whose second number is an order count (awardBar).

import { planListCommand } from './plan-list-command.mjs';
import { STEPPED_LIST } from './plan-lists.mjs';

export const { options, help, run } = planListCommand({
    kind: STEPPED_LIST, command: 'plan-stepped-list', title: '阶梯计划', writes: 'plan-stepped-* writes',
    rowNote: 'cosRatio (the pair [commission before the threshold, after it] in %) and awardBar (the threshold pair; its second number counts orders)',
});
